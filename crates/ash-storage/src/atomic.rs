use std::fmt::Write as _;
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write as _};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{StorageError, StorageLayout, check_existing_not_symlink, is_symlink_or_reparse};

struct TempFileGuard {
    path: PathBuf,
    armed: bool,
}

impl TempFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

pub fn validate_sha256_hex(raw: &str) -> Result<String, StorageError> {
    if raw.len() == 64
        && raw
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        Ok(raw.to_string())
    } else {
        Err(StorageError::InvalidSha256(raw.to_string()))
    }
}

pub fn atomic_write_bytes(dest: &Path, bytes: &[u8]) -> Result<(), StorageError> {
    let parent = match dest.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => {
            return Err(StorageError::InvalidRelativePath(
                dest.display().to_string(),
            ));
        }
    };

    match fs::symlink_metadata(parent) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) {
                return Err(StorageError::SymlinkDetected(parent.to_path_buf()));
            }
            if !md.is_dir() {
                return Err(StorageError::ForbiddenRoot(format!(
                    "expected directory at {}",
                    parent.display()
                )));
            }
        }
        Err(err) => return Err(StorageError::Io(err)),
    }

    check_existing_not_symlink(dest, false)?;

    let tmp_path = parent.join(format!(".ash_tmp_{}", Uuid::new_v4()));
    let mut guard = TempFileGuard::new(tmp_path.clone());

    {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }

    check_existing_not_symlink(dest, false)?;
    fs::rename(&tmp_path, dest)?;
    guard.disarm();
    Ok(())
}

fn write_verified_blob(
    dir: &Path,
    expected_sha256: &str,
    file_ext: &str,
    bytes: &[u8],
) -> Result<PathBuf, StorageError> {
    let expected = validate_sha256_hex(expected_sha256)?;
    let actual = sha256_hex(bytes);
    if actual != expected {
        return Err(StorageError::DigestMismatch { expected, actual });
    }

    check_existing_not_symlink(dir, true)?;
    let dest = dir.join(format!("{expected}.{file_ext}"));

    match fs::symlink_metadata(&dest) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) {
                return Err(StorageError::SymlinkDetected(dest));
            }
            if md.is_file() {
                let existing = fs::read(&dest)?;
                if sha256_hex(&existing) == expected {
                    return Ok(dest);
                }
            }
            atomic_write_bytes(&dest, bytes)?;
        }
        Err(err) if err.kind() == ErrorKind::NotFound => {
            atomic_write_bytes(&dest, bytes)?;
        }
        Err(err) => return Err(StorageError::Io(err)),
    }

    Ok(dest)
}

pub fn write_svg_blob(
    layout: &StorageLayout,
    expected_sha256: &str,
    svg_bytes: &[u8],
) -> Result<PathBuf, StorageError> {
    write_verified_blob(&layout.media_svg_dir, expected_sha256, "svg", svg_bytes)
}

pub fn write_flashcard_blob(
    layout: &StorageLayout,
    expected_sha256: &str,
    file_ext: &str,
    bytes: &[u8],
) -> Result<PathBuf, StorageError> {
    if !matches!(file_ext, "png" | "jpg" | "webp") {
        return Err(StorageError::InvalidRelativePath(format!(
            "unsupported flashcard blob extension: {file_ext}"
        )));
    }
    write_verified_blob(
        &layout.media_flashcards_dir,
        expected_sha256,
        file_ext,
        bytes,
    )
}
