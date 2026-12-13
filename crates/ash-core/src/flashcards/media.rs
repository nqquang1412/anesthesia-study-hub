use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use ash_storage::{StorageError, StorageLayout, atomic::write_flashcard_blob};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};

use crate::flashcards::FlashcardError;
use crate::qbank::canonical_json::sha256_bytes_hex;

/// Maximum permitted flashcard image payload size (`5 MiB`).
pub const MAX_FLASHCARD_IMAGE_BYTES: usize = 5 * 1024 * 1024;

/// Maximum permitted pixel width or height for flashcard images.
pub const MAX_IMAGE_DIMENSION: u32 = 8192;

const PNG_MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

#[cfg(windows)]
use std::os::windows::fs::MetadataExt;

#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

/// Validated binary image metadata extracted purely from header bytes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidatedImageHeader {
    pub mime_type: &'static str,
    pub file_ext: &'static str,
    pub byte_length: usize,
    pub width: u32,
    pub height: u32,
}

/// Stored `flashcard_media_blobs` row and content-addressed file path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardMediaBlobRecord {
    pub sha256: String,
    pub mime_type: String,
    pub file_ext: String,
    pub byte_length: u64,
    pub width: u32,
    pub height: u32,
    pub created_ms: i64,
    pub disk_path: PathBuf,
    pub deduplicated: bool,
}

pub(super) fn is_symlink_or_reparse(md: &fs::Metadata) -> bool {
    #[cfg(windows)]
    if (md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
        return true;
    }
    md.file_type().is_symlink()
}

fn validate_dimensions(width: u32, height: u32) -> Result<(u32, u32), FlashcardError> {
    if (1..=MAX_IMAGE_DIMENSION).contains(&width) && (1..=MAX_IMAGE_DIMENSION).contains(&height) {
        Ok((width, height))
    } else {
        Err(FlashcardError::ImageDimensionsOutOfRange { width, height })
    }
}

fn parse_png_dimensions(bytes: &[u8]) -> Result<(u32, u32), FlashcardError> {
    // 8-byte PNG signature + 4-byte length + 4-byte "IHDR" + 13-byte payload + 4-byte CRC = 33 bytes
    if bytes.len() < 33 {
        return Err(FlashcardError::InvalidImage("truncated PNG IHDR header"));
    }
    let chunk_len = u32::from_be_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]);
    if chunk_len != 13 || &bytes[12..16] != b"IHDR" {
        return Err(FlashcardError::InvalidImage(
            "PNG image must start with 13-byte IHDR chunk",
        ));
    }
    let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    validate_dimensions(width, height)
}

fn parse_jpeg_dimensions(bytes: &[u8]) -> Result<(u32, u32), FlashcardError> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return Err(FlashcardError::InvalidImage("invalid JPEG SOI header"));
    }

    let mut pos = 2usize;
    while pos < bytes.len() {
        if bytes[pos] != 0xFF {
            return Err(FlashcardError::InvalidImage("corrupt JPEG marker stream"));
        }
        while pos < bytes.len() && bytes[pos] == 0xFF {
            pos += 1;
        }
        if pos >= bytes.len() {
            return Err(FlashcardError::InvalidImage("truncated JPEG marker"));
        }
        let marker = bytes[pos];
        pos += 1;

        match marker {
            // Byte stuffing (invalid outside entropy-coded scan) or EOI/SOS before SOF
            0x00 | 0xD9 | 0xDA => {
                return Err(FlashcardError::InvalidImage(
                    "JPEG image missing SOF frame before scan/EOI",
                ));
            }
            // Standalone restart/TEM/SOI markers without length payload
            0x01 | 0xD0..=0xD8 => continue,
            // SOF0..SOF15 excluding DHT (0xC4), JPG (0xC8), DAC (0xCC)
            0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF => {
                if pos + 2 > bytes.len() {
                    return Err(FlashcardError::InvalidImage("truncated JPEG SOF length"));
                }
                let seg_len = usize::from(u16::from_be_bytes([bytes[pos], bytes[pos + 1]]));
                if seg_len < 8 || pos.checked_add(seg_len).is_none_or(|end| end > bytes.len()) {
                    return Err(FlashcardError::InvalidImage("truncated JPEG SOF segment"));
                }
                let height = u32::from(u16::from_be_bytes([bytes[pos + 3], bytes[pos + 4]]));
                let width = u32::from(u16::from_be_bytes([bytes[pos + 5], bytes[pos + 6]]));
                return validate_dimensions(width, height);
            }
            // Any other length-prefixed marker (APPn, DQT, DHT 0xC4, JPG 0xC8, DAC 0xCC, DRI, COM)
            _ => {
                if pos + 2 > bytes.len() {
                    return Err(FlashcardError::InvalidImage(
                        "truncated JPEG segment length",
                    ));
                }
                let seg_len = usize::from(u16::from_be_bytes([bytes[pos], bytes[pos + 1]]));
                if seg_len < 2 || pos.checked_add(seg_len).is_none_or(|end| end > bytes.len()) {
                    return Err(FlashcardError::InvalidImage("truncated JPEG segment"));
                }
                pos += seg_len;
            }
        }
    }

    Err(FlashcardError::InvalidImage(
        "JPEG image missing SOF dimensions",
    ))
}

fn parse_webp_dimensions(bytes: &[u8]) -> Result<(u32, u32), FlashcardError> {
    if bytes.len() < 20 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        return Err(FlashcardError::InvalidImage("truncated or invalid WebP RIFF header"));
    }
    let riff_size = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]) as usize;
    if riff_size < 12 || 8usize.checked_add(riff_size).is_none_or(|end| end > bytes.len()) {
        return Err(FlashcardError::InvalidImage("truncated WebP RIFF payload"));
    }

    let fourcc = &bytes[12..16];
    let chunk_size = u32::from_le_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]) as usize;
    if 20usize.checked_add(chunk_size).is_none_or(|end| end > bytes.len()) {
        return Err(FlashcardError::InvalidImage("truncated WebP chunk payload"));
    }

    match fourcc {
        b"VP8 " => {
            if chunk_size < 10 || bytes.len() < 30 {
                return Err(FlashcardError::InvalidImage("truncated WebP VP8 header"));
            }
            if (bytes[20] & 0x01) != 0 || bytes[23..26] != [0x9D, 0x01, 0x2A] {
                return Err(FlashcardError::InvalidImage(
                    "invalid WebP VP8 keyframe signature",
                ));
            }
            let width = u32::from(u16::from_le_bytes([bytes[26], bytes[27]]) & 0x3FFF);
            let height = u32::from(u16::from_le_bytes([bytes[28], bytes[29]]) & 0x3FFF);
            validate_dimensions(width, height)
        }
        b"VP8L" => {
            if chunk_size < 5 || bytes.len() < 25 {
                return Err(FlashcardError::InvalidImage("truncated WebP VP8L header"));
            }
            if bytes[20] != 0x2F {
                return Err(FlashcardError::InvalidImage(
                    "invalid WebP VP8L signature byte",
                ));
            }
            let bits = u32::from_le_bytes([bytes[21], bytes[22], bytes[23], bytes[24]]);
            let width = (bits & 0x3FFF) + 1;
            let height = ((bits >> 14) & 0x3FFF) + 1;
            validate_dimensions(width, height)
        }
        b"VP8X" => {
            if chunk_size != 10 || bytes.len() < 30 {
                return Err(FlashcardError::InvalidImage("truncated or invalid WebP VP8X header"));
            }
            let width = u32::from_le_bytes([bytes[24], bytes[25], bytes[26], 0]) + 1;
            let height = u32::from_le_bytes([bytes[27], bytes[28], bytes[29], 0]) + 1;
            validate_dimensions(width, height)
        }
        _ => Err(FlashcardError::InvalidImage(
            "unsupported WebP chunk type; expected VP8, VP8L, or VP8X",
        )),
    }
}

/// Validates flashcard image magic bytes, size limit (`<= 5 MiB`), and pixel dimensions (`1..=8192`).
pub fn inspect_and_validate_image_bytes(
    bytes: &[u8],
) -> Result<ValidatedImageHeader, FlashcardError> {
    if bytes.is_empty() {
        return Err(FlashcardError::InvalidImage("image payload must not be empty"));
    }
    if bytes.len() > MAX_FLASHCARD_IMAGE_BYTES {
        return Err(FlashcardError::ImageTooLarge);
    }

    if bytes.starts_with(&PNG_MAGIC) {
        let (width, height) = parse_png_dimensions(bytes)?;
        return Ok(ValidatedImageHeader {
            mime_type: "image/png",
            file_ext: "png",
            byte_length: bytes.len(),
            width,
            height,
        });
    }

    if bytes.starts_with(&[0xFF, 0xD8]) {
        let (width, height) = parse_jpeg_dimensions(bytes)?;
        return Ok(ValidatedImageHeader {
            mime_type: "image/jpeg",
            file_ext: "jpg",
            byte_length: bytes.len(),
            width,
            height,
        });
    }

    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        let (width, height) = parse_webp_dimensions(bytes)?;
        return Ok(ValidatedImageHeader {
            mime_type: "image/webp",
            file_ext: "webp",
            byte_length: bytes.len(),
            width,
            height,
        });
    }

    Err(FlashcardError::InvalidImage(
        "unsupported image format; expected PNG, JPEG, or WebP",
    ))
}

/// Validates, deduplicates, stores on disk under `media/flashcards/<sha256>.<ext>`,
/// and registers a flashcard image blob in `flashcard_media_blobs`.
pub fn ingest_flashcard_image_bytes(
    conn: &mut Connection,
    layout: &StorageLayout,
    bytes: &[u8],
    now_ms: i64,
) -> Result<FlashcardMediaBlobRecord, FlashcardError> {
    if now_ms < 0 {
        return Err(FlashcardError::InvalidInput("timestamp must be non-negative"));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let result = ingest_in_tx(&tx, layout, bytes, now_ms)?;
    tx.commit()?;
    Ok(result)
}

pub(super) fn ingest_in_tx(tx: &rusqlite::Transaction<'_>, layout: &StorageLayout, bytes: &[u8], now_ms: i64)
    -> Result<FlashcardMediaBlobRecord, FlashcardError> {
    let header = inspect_and_validate_image_bytes(bytes)?;
    let sha256 = sha256_bytes_hex(bytes);

    let existing: Option<(String, String, i64, i64, i64, i64)> = tx
        .query_row(
            "SELECT mime_type, file_ext, byte_length, width, height, created_ms
             FROM flashcard_media_blobs
             WHERE sha256 = ?1",
            params![&sha256],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                ))
            },
        )
        .optional()?;

    let record = if let Some((mime_type, file_ext, byte_length, width, height, created_ms)) =
        existing
    {
        let disk_path = write_flashcard_blob(layout, &sha256, &file_ext, bytes)?;
        FlashcardMediaBlobRecord {
            sha256,
            mime_type,
            file_ext,
            byte_length: u64::try_from(byte_length.max(0)).unwrap_or(0),
            width: u32::try_from(width.max(1)).unwrap_or(1),
            height: u32::try_from(height.max(1)).unwrap_or(1),
            created_ms,
            disk_path,
            deduplicated: true,
        }
    } else {
        let byte_length_i64 =
            i64::try_from(header.byte_length).map_err(|_| FlashcardError::ImageTooLarge)?;
        tx.execute(
            "INSERT INTO flashcard_media_blobs (
                sha256, mime_type, file_ext, byte_length, width, height, created_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                &sha256,
                header.mime_type,
                header.file_ext,
                byte_length_i64,
                i64::from(header.width),
                i64::from(header.height),
                now_ms,
            ],
        )?;
        let disk_path = write_flashcard_blob(layout, &sha256, header.file_ext, bytes)?;
        FlashcardMediaBlobRecord {
            sha256,
            mime_type: header.mime_type.to_string(),
            file_ext: header.file_ext.to_string(),
            byte_length: header.byte_length as u64,
            width: header.width,
            height: header.height,
            created_ms: now_ms,
            disk_path,
            deduplicated: false,
        }
    };

    Ok(record)
}

/// Reads an image file safely (rejecting symlinks and `> 5 MiB` files) and ingests it.
pub fn ingest_flashcard_image_from_path(
    conn: &mut Connection,
    layout: &StorageLayout,
    source_path: &Path,
    now_ms: i64,
) -> Result<FlashcardMediaBlobRecord, FlashcardError> {
    if now_ms < 0 {
        return Err(FlashcardError::InvalidInput("timestamp must be non-negative"));
    }

    let md = fs::symlink_metadata(source_path)?;
    if is_symlink_or_reparse(&md) {
        return Err(StorageError::SymlinkDetected(source_path.to_path_buf()).into());
    }
    if !md.is_file() {
        return Err(FlashcardError::InvalidInput(
            "image source path must point to a regular file",
        ));
    }
    if md.len() > MAX_FLASHCARD_IMAGE_BYTES as u64 {
        return Err(FlashcardError::ImageTooLarge);
    }

    let file = File::open(source_path)?;
    let cap = usize::try_from(md.len()).unwrap_or(0).min(MAX_FLASHCARD_IMAGE_BYTES);
    let mut bytes = Vec::with_capacity(cap);
    file.take((MAX_FLASHCARD_IMAGE_BYTES as u64) + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > MAX_FLASHCARD_IMAGE_BYTES {
        return Err(FlashcardError::ImageTooLarge);
    }

    ingest_flashcard_image_bytes(conn, layout, &bytes, now_ms)
}
