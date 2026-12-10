use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{BufReader, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};

use ash_core::db::{ensure_sync_device_state, sha256_hex_bytes};
use ash_core::time::format_epoch_ms_utc;
use ash_storage::{StorageError, StorageLayout};
use rusqlite::Connection;
use serde_json::Value;
use sha2::{Digest, Sha256};
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::SyncError;
use crate::backfill::backfill_local_state_to_outbox;
use crate::merge::apply_sync_envelope;
use crate::model::{
    LocalSyncExportResult, MAX_SYNC_ENVELOPE_BYTES, SYNC_FORMAT_V1, SYNC_MANIFEST_PATH,
    SYNC_SCHEMA_VERSION, SyncApplyReport, SyncArchiveManifest, SyncArchiveManifestFile,
    SyncEntryKind, SyncEnvelope, SyncEventRecord, validate_safe_sync_entry_name,
};

const MIN_ARCHIVE_BYTES: u64 = 22;
const MAX_ARCHIVE_ENTRIES: usize = 50_000;
const MAX_MANIFEST_BYTES: u64 = 16 * 1024 * 1024;
const MAX_BLOB_BYTES: u64 = 8 * 1024 * 1024;
const MAX_TOTAL_EXPANDED_BYTES: u64 = 256 * 1024 * 1024;
const MAX_COMPRESSION_RATIO: u64 = 200;

#[cfg(windows)]
use std::os::windows::fs::MetadataExt;

#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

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

pub(crate) fn is_symlink_or_reparse(md: &fs::Metadata) -> bool {
    #[cfg(windows)]
    if (md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
        return true;
    }
    md.file_type().is_symlink()
}

fn check_existing_not_symlink(path: &Path, must_be_dir: bool) -> Result<(), SyncError> {
    match fs::symlink_metadata(path) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) {
                return Err(SyncError::Storage(StorageError::SymlinkDetected(
                    path.to_path_buf(),
                )));
            }
            if must_be_dir && !md.is_dir() {
                return Err(SyncError::Storage(StorageError::ForbiddenRoot(format!(
                    "expected directory at {}",
                    path.display()
                ))));
            }
            Ok(())
        }
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
        Err(err) => Err(SyncError::Io(err)),
    }
}

/// Exports a self-contained offline sync archive (`ash_sync_v1.zip`) containing the local
/// device's full outbox event snapshot and referenced flashcard media blobs (never SQLite or secrets).
pub fn export_sync_zip(
    conn: &mut Connection,
    layout: &StorageLayout,
    dest_zip: &Path,
    now_ms: i64,
) -> Result<LocalSyncExportResult, SyncError> {
    if now_ms < 0 {
        return Err(SyncError::InvalidInput("now_ms must be non-negative"));
    }

    check_existing_not_symlink(dest_zip, false)?;
    if let Ok(md) = fs::symlink_metadata(dest_zip)
        && md.is_dir()
    {
        return Err(SyncError::InvalidEnvelope(format!(
            "sync destination is a directory: {}",
            dest_zip.display()
        )));
    }
    let parent = dest_zip
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or(SyncError::InvalidInput("destination zip path must have a parent"))?;
    check_existing_not_symlink(parent, true)?;
    fs::create_dir_all(parent)?;
    check_existing_not_symlink(parent, true)?;

    backfill_local_state_to_outbox(conn, now_ms)?;
    let device_id = ensure_sync_device_state(conn, now_ms)?;
    let events = load_all_outbox_events(conn)?;

    let mut needed_blobs = BTreeSet::new();
    for event in &events {
        for sha in &event.required_blob_sha256s {
            needed_blobs.insert(sha.clone());
        }
    }

    let mut blob_entries: Vec<(String, PathBuf)> = Vec::new();
    for sha in &needed_blobs {
        let ext: Option<String> = conn
            .query_row(
                "SELECT file_ext FROM flashcard_media_blobs WHERE sha256 = ?1",
                [sha],
                |r| r.get(0),
            )
            .ok();
        if let Some(ext) = ext {
            let disk_path = layout.media_flashcards_dir.join(format!("{sha}.{ext}"));
            check_existing_not_symlink(&disk_path, false)?;
            if disk_path.is_file() {
                let archive_path = format!("blobs/{sha}.{ext}");
                validate_safe_sync_entry_name(&archive_path)?;
                blob_entries.push((archive_path, disk_path));
            }
        }
    }

    let envelope = SyncEnvelope {
        format: SYNC_FORMAT_V1.to_string(),
        schema_version: SYNC_SCHEMA_VERSION,
        source_device_id: device_id.clone(),
        generated_at_ms: now_ms,
        events,
    };
    let envelope_bytes = serde_json::to_vec(&envelope)?;
    if envelope_bytes.len() > MAX_SYNC_ENVELOPE_BYTES {
        return Err(SyncError::InvalidEnvelope(
            "sync envelope exceeds maximum size".into(),
        ));
    }

    let envelope_archive_path = format!("envelopes/{device_id}.json");
    validate_safe_sync_entry_name(&envelope_archive_path)?;

    let tmp_zip_path = parent.join(format!(".ash_sync_tmp_{}.zip", Uuid::new_v4()));
    let mut tmp_guard = TempFileGuard::new(tmp_zip_path.clone());

    let mut manifest_files = Vec::with_capacity(blob_entries.len() + 1);
    {
        let out_file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_zip_path)?;
        let mut writer = ZipWriter::new(out_file);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        writer
            .start_file(&envelope_archive_path, opts)
            .map_err(map_zip_err)?;
        writer.write_all(&envelope_bytes)?;
        manifest_files.push(SyncArchiveManifestFile {
            path: envelope_archive_path,
            sha256: sha256_hex_bytes(&envelope_bytes),
            size_bytes: envelope_bytes.len() as u64,
        });

        for (archive_path, disk_path) in &blob_entries {
            let blob_md = fs::symlink_metadata(disk_path)?;
            if is_symlink_or_reparse(&blob_md) || !blob_md.is_file() {
                return Err(SyncError::Storage(StorageError::SymlinkDetected(
                    disk_path.clone(),
                )));
            }
            let blob_bytes = fs::read(disk_path)?;
            writer.start_file(archive_path, opts).map_err(map_zip_err)?;
            writer.write_all(&blob_bytes)?;
            manifest_files.push(SyncArchiveManifestFile {
                path: archive_path.clone(),
                sha256: sha256_hex_bytes(&blob_bytes),
                size_bytes: blob_bytes.len() as u64,
            });
        }

        manifest_files.sort_by(|a, b| a.path.cmp(&b.path));
        let manifest = SyncArchiveManifest {
            format: SYNC_FORMAT_V1.to_string(),
            schema_version: SYNC_SCHEMA_VERSION,
            source_device_id: device_id,
            created_at_utc: format_epoch_ms_utc(now_ms),
            files: manifest_files,
        };
        let manifest_bytes = serde_json::to_vec_pretty(&manifest)?;
        writer
            .start_file(SYNC_MANIFEST_PATH, opts)
            .map_err(map_zip_err)?;
        writer.write_all(&manifest_bytes)?;
        let finished = writer.finish().map_err(map_zip_err)?;
        finished.sync_all()?;
    }

    let (archive_sha256, archive_bytes) = stream_file_sha256(&tmp_zip_path)?;
    check_existing_not_symlink(dest_zip, false)?;
    fs::rename(&tmp_zip_path, dest_zip)?;
    tmp_guard.disarm();

    Ok(LocalSyncExportResult {
        archive_path: dest_zip.to_path_buf(),
        archive_sha256,
        archive_bytes,
        event_count: envelope.events.len(),
        blob_count: blob_entries.len(),
    })
}

/// Validates and merges a local `ash_sync_v1.zip` archive into SQLite + flashcard blobs.
pub fn import_sync_zip(
    conn: &mut Connection,
    layout: &StorageLayout,
    zip_path: &Path,
    now_ms: i64,
) -> Result<SyncApplyReport, SyncError> {
    if now_ms < 0 {
        return Err(SyncError::InvalidInput("now_ms must be non-negative"));
    }

    let md = fs::symlink_metadata(zip_path)?;
    if is_symlink_or_reparse(&md) {
        return Err(SyncError::Storage(StorageError::SymlinkDetected(
            zip_path.to_path_buf(),
        )));
    }
    if !md.is_file() || md.len() < MIN_ARCHIVE_BYTES {
        return Err(SyncError::InvalidEnvelope(
            "sync zip archive is missing or invalid".into(),
        ));
    }

    let file = File::open(zip_path)?;
    let mut archive = ZipArchive::new(BufReader::new(file)).map_err(map_zip_err)?;
    if archive.is_empty() || archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(SyncError::InvalidEnvelope(format!(
            "invalid sync archive entry count: {}",
            archive.len()
        )));
    }

    struct EntryInfo {
        index: usize,
        name: String,
        kind: SyncEntryKind,
        declared_size: u64,
    }

    let mut seen_lower = HashSet::with_capacity(archive.len());
    let mut entries = Vec::with_capacity(archive.len());
    let mut manifest_idx = None;
    let mut total_declared = 0u64;

    for idx in 0..archive.len() {
        let entry = archive.by_index(idx).map_err(map_zip_err)?;
        let raw_name = entry.name_raw().to_vec();
        let name = std::str::from_utf8(&raw_name)
            .map_err(|_| SyncError::InvalidEnvelope("non-utf8 entry name".into()))?;
        if entry.is_symlink() || entry.is_dir() || entry.encrypted() {
            return Err(SyncError::ForbiddenContent(name.to_string()));
        }
        if let Some(mode) = entry.unix_mode() {
            let file_type = mode >> 12;
            if file_type != 0 && file_type != 8 {
                return Err(SyncError::ForbiddenContent(name.to_string()));
            }
        }
        if !matches!(
            entry.compression(),
            CompressionMethod::Stored | CompressionMethod::Deflated
        ) {
            return Err(SyncError::InvalidEnvelope(format!(
                "unsupported compression for {name}"
            )));
        }

        let kind = validate_safe_sync_entry_name(name)?;
        if !seen_lower.insert(name.to_ascii_lowercase()) {
            return Err(SyncError::InvalidEnvelope(format!(
                "duplicate case-insensitive entry: {name}"
            )));
        }

        let declared = entry.size();
        let compressed = entry.compressed_size();
        let max_entry = match kind {
            SyncEntryKind::Manifest => MAX_MANIFEST_BYTES,
            SyncEntryKind::Envelope => MAX_SYNC_ENVELOPE_BYTES as u64,
            SyncEntryKind::Blob => MAX_BLOB_BYTES,
        };
        if declared > max_entry {
            return Err(SyncError::InvalidEnvelope(format!(
                "sync entry exceeds max size: {name}"
            )));
        }
        if entry.compression() == CompressionMethod::Stored && declared != compressed {
            return Err(SyncError::InvalidEnvelope(format!(
                "stored size mismatch for {name}"
            )));
        }
        if declared > compressed.max(64).saturating_mul(MAX_COMPRESSION_RATIO) {
            return Err(SyncError::InvalidEnvelope(format!(
                "suspicious compression ratio for {name}"
            )));
        }
        total_declared = total_declared
            .checked_add(declared)
            .ok_or_else(|| SyncError::InvalidEnvelope("expanded archive size overflow".into()))?;
        if total_declared > MAX_TOTAL_EXPANDED_BYTES {
            return Err(SyncError::InvalidEnvelope(
                "expanded archive exceeds budget".into(),
            ));
        }

        if kind == SyncEntryKind::Manifest {
            manifest_idx = Some(idx);
        }
        entries.push(EntryInfo {
            index: idx,
            name: name.to_string(),
            kind,
            declared_size: declared,
        });
    }

    let m_idx = manifest_idx.ok_or_else(|| {
        SyncError::InvalidEnvelope("sync archive missing sync-manifest.json".into())
    })?;
    let manifest_declared = entries[m_idx].declared_size;
    let manifest_bytes = read_bounded_zip_entry(&mut archive, m_idx, manifest_declared)?;
    let manifest: SyncArchiveManifest = serde_json::from_slice(&manifest_bytes)?;
    if manifest.format != SYNC_FORMAT_V1 || manifest.schema_version != SYNC_SCHEMA_VERSION {
        return Err(SyncError::InvalidEnvelope(
            "unsupported sync manifest format or schema version".into(),
        ));
    }

    let expected_by_path: BTreeMap<&str, &SyncArchiveManifestFile> = manifest
        .files
        .iter()
        .map(|f| (f.path.as_str(), f))
        .collect();
    let payload_entry_count = entries
        .iter()
        .filter(|e| e.kind != SyncEntryKind::Manifest)
        .count();
    if expected_by_path.len() != manifest.files.len() || expected_by_path.len() != payload_entry_count
    {
        return Err(SyncError::InvalidEnvelope(
            "sync manifest file list does not match archive entries".into(),
        ));
    }

    let mut blob_index_by_sha: BTreeMap<String, (usize, u64, String)> = BTreeMap::new();
    let mut envelope_indices: Vec<(String, usize, u64, String)> = Vec::new();

    for info in entries {
        if info.kind == SyncEntryKind::Manifest {
            continue;
        }
        let claim = expected_by_path.get(info.name.as_str()).ok_or_else(|| {
            SyncError::InvalidEnvelope(format!("unlisted archive entry: {}", info.name))
        })?;
        if claim.size_bytes != info.declared_size {
            return Err(SyncError::InvalidEnvelope(format!(
                "manifest size mismatch for {}",
                info.name
            )));
        }

        match info.kind {
            SyncEntryKind::Blob => {
                let sha = info.name["blobs/".len()..]
                    .split('.')
                    .next()
                    .unwrap_or_default()
                    .to_string();
                blob_index_by_sha.insert(
                    sha,
                    (info.index, claim.size_bytes, claim.sha256.clone()),
                );
            }
            SyncEntryKind::Envelope => {
                envelope_indices.push((
                    info.name,
                    info.index,
                    claim.size_bytes,
                    claim.sha256.clone(),
                ));
            }
            SyncEntryKind::Manifest => {}
        }
    }

    // Verify all blobs' SHA-256 upfront against manifest before applying any envelope.
    for (sha, (idx, size_limit, expected_sha)) in &blob_index_by_sha {
        let bytes = read_bounded_zip_entry(&mut archive, *idx, *size_limit)?;
        let actual_sha = sha256_hex_bytes(&bytes);
        if &actual_sha != expected_sha || &actual_sha != sha {
            return Err(SyncError::DigestMismatch {
                path: format!("blobs/{sha}"),
            });
        }
    }

    let mut total_report = SyncApplyReport::default();
    for (name, idx, size_limit, expected_sha) in envelope_indices {
        let bytes = read_bounded_zip_entry(&mut archive, idx, size_limit)?;
        if sha256_hex_bytes(&bytes) != expected_sha {
            return Err(SyncError::DigestMismatch { path: name });
        }
        let envelope: SyncEnvelope = serde_json::from_slice(&bytes)?;
        let report = apply_sync_envelope(
            conn,
            layout,
            &envelope,
            |req_sha| {
                let Some((blob_idx, blob_limit, _)) = blob_index_by_sha.get(req_sha) else {
                    return Ok(None);
                };
                let blob_bytes = read_bounded_zip_entry(&mut archive, *blob_idx, *blob_limit)?;
                Ok(Some(blob_bytes))
            },
            now_ms,
        )?;
        total_report.envelopes_processed += report.envelopes_processed;
        total_report.events_applied += report.events_applied;
        total_report.events_skipped += report.events_skipped;
        total_report.events_deferred += report.events_deferred;
        total_report.blobs_imported += report.blobs_imported;
        total_report.fsrs_cards_replayed += report.fsrs_cards_replayed;
        total_report.sessions_imported += report.sessions_imported;
    }

    Ok(total_report)
}

pub(crate) fn load_all_outbox_events(conn: &Connection) -> Result<Vec<SyncEventRecord>, SyncError> {
    let mut stmt = conn.prepare(
        "SELECT event_id, device_seq, namespace, event_type, entity_key,
                payload_json, payload_sha256, required_blob_sha256s_json, created_ms
         FROM sync_outbox
         ORDER BY device_seq ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        let payload_json: String = r.get(5)?;
        let blobs_json: String = r.get(7)?;
        let payload: Value = serde_json::from_str(&payload_json).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(5, rusqlite::types::Type::Text, Box::new(e))
        })?;
        let required_blob_sha256s: Vec<String> =
            serde_json::from_str(&blobs_json).unwrap_or_default();
        Ok(SyncEventRecord {
            event_id: r.get(0)?,
            device_seq: r.get(1)?,
            namespace: r.get(2)?,
            event_type: r.get(3)?,
            entity_key: r.get(4)?,
            payload,
            payload_sha256: r.get(6)?,
            required_blob_sha256s,
            created_ms: r.get(8)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(SyncError::from)
}

pub(crate) fn stream_file_sha256(path: &Path) -> Result<(String, u64), SyncError> {
    use std::fmt::Write as _;

    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65_536];
    let mut total = 0u64;
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total = total
            .checked_add(n as u64)
            .ok_or_else(|| SyncError::InvalidEnvelope("archive byte count overflow".into()))?;
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok((hex, total))
}

fn read_bounded_zip_entry(
    archive: &mut ZipArchive<BufReader<File>>,
    index: usize,
    limit: u64,
) -> Result<Vec<u8>, SyncError> {
    let entry = archive.by_index(index).map_err(map_zip_err)?;
    let declared_size = entry.size();
    if declared_size > limit {
        return Err(SyncError::InvalidEnvelope(
            "zip entry declared size exceeds limit".into(),
        ));
    }
    let mut buf = Vec::with_capacity(usize::try_from(declared_size).unwrap_or(0));
    entry.take(limit + 1).read_to_end(&mut buf)?;
    if buf.len() as u64 > limit || buf.len() as u64 != declared_size {
        return Err(SyncError::InvalidEnvelope(
            "zip entry expanded size mismatch or limit exceeded".into(),
        ));
    }
    Ok(buf)
}

fn map_zip_err(err: zip::result::ZipError) -> SyncError {
    match err {
        zip::result::ZipError::Io(io_err) => SyncError::Io(io_err),
        other => SyncError::InvalidEnvelope(other.to_string()),
    }
}
