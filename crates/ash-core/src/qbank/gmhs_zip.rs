use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::{Cursor, ErrorKind, Read};
use std::path::Path;

use zip::{CompressionMethod, ZipArchive};

use crate::qbank::QBankImportError;
use crate::qbank::canonical_json::{
    DEFAULT_MAX_JSON_NODES, StrictJsonValue, parse_strict_json_object_with_budget, sha256_bytes_hex,
};
use crate::qbank::gmhs_payload::{
    GmhsV1RolePaths, GmhsV1Roles, ValidatedGmhsPayload, is_valid_archive_segment, resolve_roles,
    validate_gmhs_payload,
};
use crate::svg::{AshSvgRenderer, StrictSvgLimits, validate_strict_svg_profile};

const MAX_ARCHIVE_BYTES: usize = 64 * 1024 * 1024;
const MIN_ARCHIVE_BYTES: usize = 22;
const MIN_ENTRIES: usize = 8;
const MAX_ENTRIES: usize = 512;
const MAX_ENTRY_NAME_LEN: usize = 64;
const MAX_TOTAL_EXPANDED: usize = 128 * 1024 * 1024;
const MAX_TOTAL_MEDIA: usize = 32 * 1024 * 1024;
const MAX_JSON_BYTES: u64 = 40 * 1024 * 1024;
const MAX_SVG_BYTES: u64 = 128 * 1024;
const MAX_DOC_BYTES: u64 = 1024 * 1024;
const MAX_COMPRESSION_RATIO: u64 = 30;

#[cfg(windows)]
use std::os::windows::fs::MetadataExt;

#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

/// Verified GMHS v1 archive snapshot ready for atomic SQLite + SVG persistence.
#[derive(Debug, Clone)]
pub struct VerifiedGmhsArchive {
    pub archive_sha256: String,
    pub payload: ValidatedGmhsPayload,
    pub svg_bytes_by_asset_id: BTreeMap<String, Vec<u8>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MemberKind {
    Json,
    Markdown,
    Text,
    Svg,
}

impl MemberKind {
    fn mime_type(self) -> &'static str {
        match self {
            Self::Json => "application/json",
            Self::Markdown => "text/markdown",
            Self::Text => "text/plain",
            Self::Svg => "image/svg+xml",
        }
    }

    fn max_bytes(self) -> u64 {
        match self {
            Self::Json => MAX_JSON_BYTES,
            Self::Svg => MAX_SVG_BYTES,
            Self::Markdown | Self::Text => MAX_DOC_BYTES,
        }
    }
}

struct VerifiedMemberMeta {
    size: usize,
    digest: String,
    mime: &'static str,
}

/// Reads and verifies an untrusted `GMHS_MASTER_QBANK_PACKAGE_V1` `.zip` archive offline:
/// bounds archive/entry sizes and compression ratios via `Read::take(limit + 1)`, rejects
/// Zip-Slip / Windows device names / symlinks / case-insensitive duplicates, checks strict JSON,
/// validates all 6 structural GMHS roles & digests, and verifies + renders every SVG via `resvg`.
pub fn read_and_verify_gmhs_zip(
    zip_path: &Path,
    renderer: &AshSvgRenderer,
) -> Result<VerifiedGmhsArchive, QBankImportError> {
    let meta = fs::symlink_metadata(zip_path)?;
    if is_symlink_or_reparse(&meta) {
        return Err(QBankImportError::InvalidArchive("symlink_archive"));
    }
    if !meta.is_file() {
        return Err(QBankImportError::InvalidArchive("not_regular_file"));
    }
    if meta.len() < MIN_ARCHIVE_BYTES as u64 || meta.len() > MAX_ARCHIVE_BYTES as u64 {
        return Err(QBankImportError::InvalidArchive("archive_size"));
    }

    let file = File::open(zip_path)?;
    let handle_meta = file.metadata()?;
    if is_symlink_or_reparse(&handle_meta) || !handle_meta.is_file() {
        return Err(QBankImportError::InvalidArchive("not_regular_file"));
    }

    let mut archive_bytes = Vec::with_capacity(
        (handle_meta.len() as usize).min(MAX_ARCHIVE_BYTES),
    );
    (&file)
        .take((MAX_ARCHIVE_BYTES + 1) as u64)
        .read_to_end(&mut archive_bytes)?;
    verify_gmhs_bytes(&archive_bytes, renderer)
}

/// The same bounded parser for disk files and immutable, application-owned bytes.
pub(super) fn verify_gmhs_bytes(
    archive_bytes: &[u8],
    renderer: &AshSvgRenderer,
) -> Result<VerifiedGmhsArchive, QBankImportError> {
    if archive_bytes.len() < MIN_ARCHIVE_BYTES || archive_bytes.len() > MAX_ARCHIVE_BYTES {
        return Err(QBankImportError::InvalidArchive("archive_size"));
    }

    let archive_sha256 = sha256_bytes_hex(archive_bytes);
    let mut archive = ZipArchive::new(Cursor::new(archive_bytes))
        .map_err(|_| QBankImportError::InvalidArchive("invalid_zip"))?;
    if !archive.comment().is_empty() {
        return Err(QBankImportError::InvalidArchive("archive_comment"));
    }
    if !(MIN_ENTRIES..=MAX_ENTRIES).contains(&archive.len()) {
        return Err(QBankImportError::InvalidArchive("entry_count"));
    }

    let mut seen_names_lower = HashSet::new();
    let mut total_expanded = 0usize;
    let mut total_media = 0usize;
    let mut remaining_json_nodes = DEFAULT_MAX_JSON_NODES;

    let mut members_meta: BTreeMap<String, VerifiedMemberMeta> = BTreeMap::new();
    let mut json_objects: BTreeMap<String, BTreeMap<String, StrictJsonValue>> = BTreeMap::new();
    let mut svg_blobs: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut json_count = 0usize;
    let mut md_count = 0usize;
    let mut txt_count = 0usize;

    for idx in 0..archive.len() {
        let mut entry = archive
            .by_index(idx)
            .map_err(|_| QBankImportError::InvalidArchive("invalid_zip_entry"))?;

        let raw_name = entry.name_raw().to_vec();
        let name = std::str::from_utf8(&raw_name)
            .map_err(|_| QBankImportError::InvalidArchive("invalid_member_name"))?;
        let kind = validate_and_classify_member_name(name)?;

        if entry.encrypted() {
            return Err(QBankImportError::InvalidArchive("encrypted_entry"));
        }
        if entry.is_symlink() {
            return Err(QBankImportError::InvalidArchive("symlink_entry"));
        }
        if entry.is_dir() {
            return Err(QBankImportError::InvalidArchive("directory_entry"));
        }
        if let Some(mode) = entry.unix_mode() {
            let file_type = mode >> 12;
            if file_type != 0 && file_type != 8 {
                return Err(QBankImportError::InvalidArchive("non_regular_member"));
            }
        }
        if !matches!(
            entry.compression(),
            CompressionMethod::Stored | CompressionMethod::Deflated
        ) {
            return Err(QBankImportError::InvalidArchive("unsupported_compression"));
        }

        if !seen_names_lower.insert(name.to_ascii_lowercase()) {
            return Err(QBankImportError::InvalidArchive("duplicate_member"));
        }

        let compressed_size = entry.compressed_size();
        let declared_size = entry.size();
        let remaining_total = (MAX_TOTAL_EXPANDED - total_expanded) as u64;
        let remaining_media = if kind == MemberKind::Svg {
            (MAX_TOTAL_MEDIA - total_media) as u64
        } else {
            u64::MAX
        };
        let hard_cap = kind.max_bytes().min(remaining_total).min(remaining_media);
        let ratio_cap = compressed_size.saturating_mul(MAX_COMPRESSION_RATIO);
        let take_cap = hard_cap.min(ratio_cap);

        // Read bounded with `take(take_cap + 1)` BEFORE checking declared sizes so deceptive
        // headers cannot trigger unbounded allocation or decompression bombs.
        let mut buf = Vec::with_capacity((declared_size.min(take_cap).min(64 * 1024)) as usize);
        (&mut entry)
            .take(take_cap.saturating_add(1))
            .read_to_end(&mut buf)
            .map_err(|err| match err.kind() {
                ErrorKind::InvalidData | ErrorKind::UnexpectedEof => {
                    QBankImportError::InvalidArchive("corrupt_entry")
                }
                _ => QBankImportError::Io(err),
            })?;

        if (buf.len() as u64) > take_cap || declared_size > take_cap {
            return Err(QBankImportError::InvalidArchive("decompression_bomb"));
        }
        if buf.is_empty() || declared_size == 0 {
            return Err(QBankImportError::InvalidArchive("empty_member"));
        }
        if (buf.len() as u64) != declared_size {
            return Err(QBankImportError::InvalidArchive("size_mismatch"));
        }
        if entry.compression() == CompressionMethod::Stored && declared_size != compressed_size {
            return Err(QBankImportError::InvalidArchive("stored_size_mismatch"));
        }

        total_expanded += buf.len();
        if kind == MemberKind::Svg {
            total_media += buf.len();
        }

        members_meta.insert(
            name.to_owned(),
            VerifiedMemberMeta {
                size: buf.len(),
                digest: sha256_bytes_hex(&buf),
                mime: kind.mime_type(),
            },
        );

        match kind {
            MemberKind::Json => {
                if buf.starts_with(&[0xEF, 0xBB, 0xBF]) {
                    return Err(QBankImportError::InvalidJson("utf8_bom"));
                }
                let text = std::str::from_utf8(&buf)
                    .map_err(|_| QBankImportError::InvalidJson("utf8"))?;
                let obj = parse_strict_json_object_with_budget(text, &mut remaining_json_nodes)?;
                json_objects.insert(name.to_owned(), obj);
                json_count += 1;
            }
            MemberKind::Markdown | MemberKind::Text => {
                if buf.starts_with(&[0xEF, 0xBB, 0xBF]) {
                    return Err(QBankImportError::InvalidArchive("document_utf8"));
                }
                let text = std::str::from_utf8(&buf)
                    .map_err(|_| QBankImportError::InvalidArchive("document_utf8"))?;
                if has_document_control_chars(text) {
                    return Err(QBankImportError::InvalidArchive("document_text"));
                }
                if kind == MemberKind::Markdown {
                    md_count += 1;
                } else {
                    txt_count += 1;
                }
            }
            MemberKind::Svg => {
                svg_blobs.insert(name.to_owned(), buf);
            }
        }
    }

    if json_count != 6 || md_count != 1 || txt_count != 1 {
        return Err(QBankImportError::InvalidArchive("archive_role_set"));
    }

    let role_paths = resolve_roles(&json_objects)?;
    let manifest_obj = &json_objects[&role_paths.manifest];
    verify_manifest_members(manifest_obj, &role_paths, &members_meta)?;

    let roles = GmhsV1Roles {
        manifest: manifest_obj,
        sync_bundle: &json_objects[&role_paths.sync_bundle],
        case_registry: &json_objects[&role_paths.case_registry],
        media_manifest: &json_objects[&role_paths.media_manifest],
        revisions_index: &json_objects[&role_paths.revisions_index],
        taxonomy: &json_objects[&role_paths.taxonomy],
    };
    let payload = validate_gmhs_payload(roles)?;

    let mut svg_bytes_by_asset_id = BTreeMap::new();
    let svg_limits = StrictSvgLimits::default();
    for asset in payload.assets.values() {
        let bytes = svg_blobs
            .remove(&asset.path)
            .ok_or(QBankImportError::InvalidArchive("asset_coverage"))?;
        let validated = validate_strict_svg_profile(&bytes, &svg_limits)?;
        if i64::from(validated.width) != asset.width || i64::from(validated.height) != asset.height
        {
            return Err(QBankImportError::InvalidArchive("svg_dimensions_mismatch"));
        }
        let _rendered = renderer.render_svg_to_png(&bytes, 1000)?;
        svg_bytes_by_asset_id.insert(asset.id.clone(), bytes);
    }
    if !svg_blobs.is_empty() {
        return Err(QBankImportError::InvalidArchive("asset_coverage"));
    }

    Ok(VerifiedGmhsArchive {
        archive_sha256,
        payload,
        svg_bytes_by_asset_id,
    })
}

fn is_symlink_or_reparse(md: &fs::Metadata) -> bool {
    #[cfg(windows)]
    if (md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
        return true;
    }
    md.file_type().is_symlink()
}

fn validate_and_classify_member_name(name: &str) -> Result<MemberKind, QBankImportError> {
    if name.is_empty()
        || name.contains('\0')
        || name.contains('\\')
        || name.contains(':')
        || name.starts_with('/')
        || name.ends_with('/')
        || name.contains("//")
        || name.split('/').any(|seg| seg == "." || seg == "..")
    {
        return Err(QBankImportError::InvalidArchive("zip_slip"));
    }
    if name.len() > MAX_ENTRY_NAME_LEN {
        return Err(QBankImportError::InvalidArchive("invalid_member_name"));
    }

    let parts: Vec<&str> = name.split('/').collect();
    if parts.is_empty() || parts.iter().any(|part| !is_valid_archive_segment(part)) {
        return Err(QBankImportError::InvalidArchive("invalid_member_name"));
    }

    match parts.as_slice() {
        [single] => {
            if single.ends_with(".json") {
                Ok(MemberKind::Json)
            } else if single.ends_with(".md") {
                Ok(MemberKind::Markdown)
            } else if single.ends_with(".txt") {
                Ok(MemberKind::Text)
            } else {
                Err(QBankImportError::InvalidArchive("unsupported_member_role"))
            }
        }
        ["images", file] if file.ends_with(".svg") => Ok(MemberKind::Svg),
        _ => Err(QBankImportError::InvalidArchive("unsupported_member_role")),
    }
}

fn has_document_control_chars(text: &str) -> bool {
    text.chars().any(|ch| {
        let cp = ch as u32;
        matches!(cp, 0x00..=0x08 | 0x0B | 0x0C | 0x0E..=0x1F | 0x7F)
    })
}

fn verify_manifest_members(
    manifest: &BTreeMap<String, StrictJsonValue>,
    roles: &GmhsV1RolePaths,
    members: &BTreeMap<String, VerifiedMemberMeta>,
) -> Result<(), QBankImportError> {
    let Some(StrictJsonValue::Object(digests)) = manifest.get("digests") else {
        return Err(QBankImportError::InvalidArchive("manifest_digest_mismatch"));
    };

    let digest_checks = [
        ("syncBundleSha256", &roles.sync_bundle),
        ("mediaManifestSha256", &roles.media_manifest),
        ("revisionsIndexSha256", &roles.revisions_index),
    ];
    for (key, path) in digest_checks {
        let Some(StrictJsonValue::String(claimed)) = digests.get(key) else {
            return Err(QBankImportError::InvalidArchive("manifest_digest_mismatch"));
        };
        let actual = &members[path].digest;
        if claimed != actual {
            return Err(QBankImportError::InvalidArchive("manifest_digest_mismatch"));
        }
    }

    let Some(StrictJsonValue::Array(files)) = manifest.get("files") else {
        return Err(QBankImportError::InvalidArchive("manifest_coverage"));
    };
    if files.len() != members.len().saturating_sub(2) {
        return Err(QBankImportError::InvalidArchive("manifest_coverage"));
    }

    let mut seen = HashSet::new();
    for raw in files {
        let StrictJsonValue::Object(row) = raw else {
            return Err(QBankImportError::InvalidArchive("manifest_member_mismatch"));
        };
        if row.len() != 4 {
            return Err(QBankImportError::InvalidArchive("manifest_member_mismatch"));
        }
        let Some(StrictJsonValue::String(path)) = row.get("path") else {
            return Err(QBankImportError::InvalidArchive("manifest_member_mismatch"));
        };
        let Some(StrictJsonValue::Int(size)) = row.get("sizeBytes") else {
            return Err(QBankImportError::InvalidArchive("manifest_member_mismatch"));
        };
        let Some(StrictJsonValue::String(digest)) = row.get("sha256") else {
            return Err(QBankImportError::InvalidArchive("manifest_member_mismatch"));
        };
        let Some(StrictJsonValue::String(mime)) = row.get("mimeType") else {
            return Err(QBankImportError::InvalidArchive("manifest_member_mismatch"));
        };

        if path == &roles.manifest || mime == "text/plain" || !seen.insert(path.clone()) {
            return Err(QBankImportError::InvalidArchive("manifest_member_mismatch"));
        }
        let Some(member) = members.get(path) else {
            return Err(QBankImportError::InvalidArchive("manifest_coverage"));
        };
        if member.mime != mime {
            return Err(QBankImportError::InvalidArchive("manifest_member_mismatch"));
        }
        if *size != (member.size as i64) || digest != &member.digest {
            return Err(QBankImportError::InvalidArchive("manifest_digest_mismatch"));
        }
    }

    for (path, meta) in members {
        if path != &roles.manifest && meta.mime != "text/plain" && !seen.contains(path) {
            return Err(QBankImportError::InvalidArchive("manifest_coverage"));
        }
    }

    Ok(())
}
