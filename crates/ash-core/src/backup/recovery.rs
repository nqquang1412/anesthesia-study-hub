use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, ErrorKind, Seek, Write};
use std::path::{Path, PathBuf};

use ash_storage::{StorageError, StorageLayout, query_available_disk_bytes};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use zip::ZipArchive;

use crate::backup::service::{
    DB_ARCHIVE_PATH, DB_FILENAME, MIN_ARCHIVE_BYTES, SQLITE_SIDECARS, STREAM_BUFFER_BYTES,
    TempDirGuard, check_existing_not_symlink, clear_dir_contents, extract_and_verify_payloads,
    format_sha256, install_db_file, is_symlink_or_reparse, map_zip_err, remove_file_if_exists,
    scan_and_verify_manifest, stream_copy_and_hash, stream_copy_file, stream_file_sha256,
    sync_dir_contents, validate_layout_dirs,
};
use crate::backup::sqlite_verify::verify_staged_sqlite_file;
use crate::backup::{BackupError, BackupManifest, BackupManifestFile};
use crate::db::{CURRENT_SCHEMA_VERSION, DbError, open_existing_database};

pub const RECOVERY_RESERVE_BYTES: u64 = 128 * 1024 * 1024;
pub const ROLLBACK_DIR_PREFIX: &str = "pre_restore_rollback_";
pub const RESCUE_ACTIVE_DIR_NAME: &str = "rescue_active";
pub const RESCUE_ARCHIVE_PREFIX: &str = "rescue_archive_";
const SNAPSHOT_INCOMPLETE_MARKER: &str = "SNAPSHOT_INCOMPLETE";
const COMMIT_PENDING_MARKER: &str = "COMMIT_PENDING.json";
const COMMITTED_MARKER: &str = "COMMITTED.marker";
const RECOVERED_MARKER: &str = "RECOVERED.marker";
const RESCUE_RECEIPT_FILE: &str = "RESCUE_RECEIPT.json";
const RESCUE_INVENTORY_FILE: &str = "ORIGINAL_INVENTORY.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotFileEntry {
    pub relative_path: String,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitPendingMarker {
    pub version: u32,
    pub uuid: String,
    pub kind: String,
    pub includes_pdfs: bool,
    pub created_at_utc: String,
    pub db_size_bytes: u64,
    pub db_sha256: String,
    pub scoped_trees: Vec<String>,
    pub entries: Vec<SnapshotFileEntry>,
    pub inventory_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalMarker {
    pub version: u32,
    pub uuid: String,
    pub inventory_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RescueInventory {
    pub version: u32,
    pub attempt_id: String,
    pub created_at_utc: String,
    pub includes_pdfs: bool,
    pub originally_missing: Vec<String>,
    pub entries: Vec<SnapshotFileEntry>,
    pub inventory_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RescueReceipt {
    pub version: u32,
    pub attempt_id: String,
    pub archive_sha256: String,
    pub created_at_utc: String,
    pub quarantined_dirs: Vec<String>,
    pub inventory_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StartupRecoveryOutcome {
    CleanFirstInstall,
    HealthyExisting,
    RecoveredRollback {
        recovered_uuid: String,
    },
    UnsupportedFutureSchema {
        found: i32,
        supported: i32,
    },
    RecoveryRequired {
        reason_code: String,
        rescue_dir: Option<String>,
        detail: String,
    },
}

/// Stage callback for deterministic fault injection or subprocess crash points.
#[doc(hidden)]
pub type StageFaultCallback = Box<dyn FnMut(&str) -> io::Result<()> + Send>;

/// Deterministic fault injection hooks for integration and subprocess crash tests.
#[doc(hidden)]
#[derive(Default)]
pub struct RestoreFaultInjector {
    pub fail_during_snapshot: Option<ErrorKind>,
    pub fail_after_db_swap: Option<ErrorKind>,
    pub fail_during_rollback: Option<ErrorKind>,
    pub fail_commit_write_marker: Option<ErrorKind>,
    pub fail_commit_delete_pending: Option<ErrorKind>,
    pub fail_cleanup_after_commit: Option<ErrorKind>,
    pub fail_rescue_quarantine_after_n: Option<usize>,
    pub fail_rescue_copy: Option<ErrorKind>,
    pub fail_rescue_commit_rename: Option<ErrorKind>,
    pub override_available_disk_bytes: Option<u64>,
    pub on_stage: Option<StageFaultCallback>,
}

impl RestoreFaultInjector {
    fn trigger_stage(&mut self, stage: &str) -> io::Result<()> {
        if let Some(cb) = self.on_stage.as_mut() {
            cb(stage)?;
        }
        Ok(())
    }

    fn available_disk_bytes(&self, dir: &Path) -> Result<u64, BackupError> {
        if let Some(v) = self.override_available_disk_bytes {
            return Ok(v);
        }
        query_available_disk_bytes(dir).map_err(BackupError::Storage)
    }
}

#[derive(Debug)]
pub struct StagedRestoreArchive {
    stage_guard: TempDirGuard,
    pub stage_dir: PathBuf,
    pub staged_db_path: PathBuf,
    pub manifest: BackupManifest,
    pub archive_sha256: String,
    pub archive_bytes: u64,
    pub restored_pdfs: usize,
    pub expanded_bytes: u64,
}

impl StagedRestoreArchive {
    pub fn cleanup_now(mut self) -> Result<(), io::Error> {
        self.stage_guard.disarm();
        if self.stage_dir.exists() {
            fs::remove_dir_all(&self.stage_dir)?;
        }
        Ok(())
    }
}

/// Syncs directory metadata on platforms that support directory `fsync` (Unix/Android).
pub(crate) fn sync_dir_if_supported(dir: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        let dir_file = File::open(dir)?;
        dir_file.sync_all()?;
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
    }
    Ok(())
}

pub(crate) fn atomic_write_synced_file(
    dir: &Path,
    final_name: &str,
    bytes: &[u8],
) -> io::Result<()> {
    let tmp_name = format!(".ash_marker_{}.tmp", Uuid::new_v4());
    let tmp_path = dir.join(&tmp_name);
    let final_path = dir.join(final_name);

    let write_res = (|| -> io::Result<()> {
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    if let Err(err) = fs::rename(&tmp_path, &final_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }
    sync_dir_if_supported(dir)?;
    Ok(())
}

pub(crate) fn remove_file_and_sync_dir(path: &Path) -> io::Result<()> {
    fs::remove_file(path)?;
    if let Some(parent) = path.parent() {
        sync_dir_if_supported(parent)?;
    }
    Ok(())
}

pub(crate) fn open_single_handle_readonly(path: &Path) -> Result<File, BackupError> {
    let pre_md = fs::symlink_metadata(path)?;
    if is_symlink_or_reparse(&pre_md) {
        return Err(BackupError::Storage(StorageError::SymlinkDetected(
            path.to_path_buf(),
        )));
    }
    if !pre_md.is_file() {
        return Err(BackupError::InvalidArchive(format!(
            "backup archive is not a regular file: {}",
            path.display()
        )));
    }
    if pre_md.len() < MIN_ARCHIVE_BYTES {
        return Err(BackupError::InvalidArchive(
            "backup archive smaller than minimum zip size".into(),
        ));
    }

    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_SHARE_READ (0x1): deny concurrent writers/deleters while we hash and read.
        opts.share_mode(0x1);
    }
    let file = opts.open(path)?;
    let handle_md = file.metadata()?;
    if is_symlink_or_reparse(&handle_md) || !handle_md.is_file() {
        return Err(BackupError::InvalidArchive(
            "backup archive handle is not a regular file".into(),
        ));
    }
    Ok(file)
}

/// Opens `zip_path` with a single read-only handle (`FILE_SHARE_READ` on Windows), verifies
/// `expected_identity` `(sha256, bytes)` from byte 0, rewinds the SAME handle, extracts and
/// verifies every archive payload with streaming caps, and runs `verify_staged_sqlite_file`.
pub fn stage_verified_restore_archive(
    layout: &StorageLayout,
    zip_path: &Path,
    expected_identity: Option<(&str, u64)>,
) -> Result<StagedRestoreArchive, BackupError> {
    validate_layout_dirs(layout)?;
    let mut file = open_single_handle_readonly(zip_path)?;
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
    let mut sink = io::sink();
    let (archive_bytes, archive_sha256) = stream_copy_and_hash(&mut file, &mut sink, &mut buf)?;

    if let Some((expected_sha, expected_bytes)) = expected_identity
        && (archive_bytes != expected_bytes || !archive_sha256.eq_ignore_ascii_case(expected_sha))
    {
        return Err(BackupError::ArchiveChangedSincePreflight);
    }

    file.rewind()?;
    let mut archive = ZipArchive::new(BufReader::new(file)).map_err(map_zip_err)?;
    let (manifest, scanned_entries) = scan_and_verify_manifest(&mut archive)?;
    crate::backup::service::validate_entry_sizes_and_caps(&manifest, &scanned_entries)?;

    let stage_dir = layout
        .tmp_dir
        .join(format!("restore_stage_{}", Uuid::new_v4()));
    fs::create_dir(&stage_dir)?;
    let stage_guard = TempDirGuard::new(stage_dir.clone());

    let expected_by_path: BTreeMap<&str, &BackupManifestFile> = manifest
        .files
        .iter()
        .map(|f| (f.path.as_str(), f))
        .collect();

    let expanded_bytes = extract_and_verify_payloads(
        &mut archive,
        &scanned_entries,
        &expected_by_path,
        &stage_dir,
    )?;

    let staged_db_path = stage_dir.join("db").join(DB_FILENAME);
    let pdf_digests: Option<BTreeMap<String, String>> = manifest.includes_pdfs.then(|| {
        manifest
            .files
            .iter()
            .filter(|f| f.path.starts_with("library/books/"))
            .map(|f| (f.path.clone(), f.sha256.clone()))
            .collect()
    });
    verify_staged_sqlite_file(
        &staged_db_path,
        Some(manifest.schema_version),
        pdf_digests.as_ref(),
    )?;

    let restored_pdfs = manifest
        .files
        .iter()
        .filter(|f| f.path.starts_with("library/books/"))
        .count();

    Ok(StagedRestoreArchive {
        stage_guard,
        stage_dir,
        staged_db_path,
        manifest,
        archive_sha256,
        archive_bytes,
        restored_pdfs,
        expanded_bytes,
    })
}

/// Runs `PRAGMA wal_checkpoint(TRUNCATE)` on an active connection and fails closed if any reader
/// or writer keeps WAL busy or leaves uncheckpointed frames (`5.1`, `T46`).
pub fn quiesce_and_verify_wal_before_close(conn: &Connection) -> Result<(), BackupError> {
    let (busy, log_frames, checkpointed_frames): (i64, i64, i64) =
        conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })?;
    if busy != 0 {
        return Err(BackupError::WalBusyOrUncheckpointed(format!(
            "wal_checkpoint busy={busy} log={log_frames} checkpointed={checkpointed_frames}"
        )));
    }
    if log_frames > 0 && checkpointed_frames < log_frames {
        return Err(BackupError::WalBusyOrUncheckpointed(format!(
            "uncheckpointed WAL frames remain: log={log_frames} checkpointed={checkpointed_frames}"
        )));
    }
    Ok(())
}

/// Verifies after closing the live DB connection that no hot journal or non-empty WAL remains.
/// Never force-deletes `-wal` (`5.1`, `T46`).
pub fn verify_closed_db_has_no_unmerged_wal(db_dir: &Path) -> Result<(), BackupError> {
    let db_path = db_dir.join(DB_FILENAME);
    let db_md = fs::symlink_metadata(&db_path)?;
    if is_symlink_or_reparse(&db_md) || !db_md.is_file() {
        return Err(BackupError::CorruptDatabase(
            "live database missing or not a regular file".into(),
        ));
    }

    let journal_path = db_dir.join("anesthesia.sqlite-journal");
    match fs::symlink_metadata(&journal_path) {
        Ok(_) => {
            return Err(BackupError::WalBusyOrUncheckpointed(
                "hot rollback journal present after closing database".into(),
            ));
        }
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(BackupError::Io(e)),
    }

    let wal_path = db_dir.join("anesthesia.sqlite-wal");
    match fs::symlink_metadata(&wal_path) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) || !md.is_file() {
                return Err(BackupError::WalBusyOrUncheckpointed(
                    "invalid WAL entry present in db dir".into(),
                ));
            }
            if md.len() > 0 {
                return Err(BackupError::WalBusyOrUncheckpointed(format!(
                    "non-empty WAL file ({} bytes) remains after closing database",
                    md.len()
                )));
            }
        }
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(BackupError::Io(e)),
    }

    // Confirm file is readable and not exclusively locked by another process.
    let _ = File::open(&db_path)?;
    Ok(())
}

pub fn check_disk_headroom_bytes(
    dir: &Path,
    required_bytes: u64,
    faults: Option<&RestoreFaultInjector>,
) -> Result<u64, BackupError> {
    let available = match faults {
        Some(f) => f.available_disk_bytes(dir)?,
        None => query_available_disk_bytes(dir).map_err(BackupError::Storage)?,
    };
    if available < required_bytes {
        return Err(BackupError::InsufficientDiskSpace {
            required: required_bytes,
            available,
        });
    }
    Ok(available)
}

pub(crate) fn compute_inventory_digest(
    scoped_trees: &[String],
    entries: &[SnapshotFileEntry],
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"ASH_INVENTORY_V1\0");
    hasher.update((scoped_trees.len() as u64).to_le_bytes());
    for tree in scoped_trees {
        hasher.update((tree.len() as u64).to_le_bytes());
        hasher.update(tree.as_bytes());
    }
    hasher.update((entries.len() as u64).to_le_bytes());
    for entry in entries {
        hasher.update((entry.relative_path.len() as u64).to_le_bytes());
        hasher.update(entry.relative_path.as_bytes());
        hasher.update(entry.bytes.to_le_bytes());
        hasher.update(entry.sha256.as_bytes());
    }
    format_sha256(&hasher.finalize())
}

fn copy_and_hash_file(
    src: &Path,
    dst: &Path,
    buf: &mut [u8],
) -> Result<(u64, String), BackupError> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    let src_md = fs::symlink_metadata(src)?;
    if is_symlink_or_reparse(&src_md) {
        return Err(BackupError::Storage(StorageError::SymlinkDetected(
            src.to_path_buf(),
        )));
    }
    if !src_md.is_file() {
        return Err(BackupError::InvalidArchive(format!(
            "expected regular file at {}",
            src.display()
        )));
    }
    let mut src_file = File::open(src)?;
    let mut dst_file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dst)?;
    let (bytes, sha256) = stream_copy_and_hash(&mut src_file, &mut dst_file, buf)?;
    dst_file.sync_all()?;
    Ok((bytes, sha256))
}

fn copy_tree_recording_inventory(
    src_dir: &Path,
    dst_dir: &Path,
    rel_prefix: &str,
    buf: &mut [u8],
    entries: &mut Vec<SnapshotFileEntry>,
    seen_lower: &mut HashSet<String>,
) -> Result<(), BackupError> {
    fs::create_dir_all(dst_dir)?;
    let md = match fs::symlink_metadata(src_dir) {
        Ok(md) => md,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(BackupError::Io(e)),
    };
    if is_symlink_or_reparse(&md) {
        return Err(BackupError::Storage(StorageError::SymlinkDetected(
            src_dir.to_path_buf(),
        )));
    }
    if !md.is_dir() {
        return Err(BackupError::Storage(StorageError::ForbiddenRoot(format!(
            "expected directory at {}",
            src_dir.display()
        ))));
    }

    let mut dir_entries: Vec<_> = fs::read_dir(src_dir)?.collect::<Result<Vec<_>, _>>()?;
    dir_entries.sort_by_key(|e| e.file_name());

    for entry in dir_entries {
        let src_path = entry.path();
        let entry_md = fs::symlink_metadata(&src_path)?;
        if is_symlink_or_reparse(&entry_md) {
            return Err(BackupError::Storage(StorageError::SymlinkDetected(src_path)));
        }
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            return Err(BackupError::InvalidArchive(format!(
                "non-utf8 entry name in {}",
                src_dir.display()
            )));
        };
        if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', '\0']) {
            return Err(BackupError::InvalidArchive(format!(
                "invalid filename in {}",
                src_dir.display()
            )));
        }
        let rel_path = format!("{rel_prefix}/{name}");
        let dst_path = dst_dir.join(name);
        if entry_md.is_dir() {
            copy_tree_recording_inventory(
                &src_path,
                &dst_path,
                &rel_path,
                buf,
                entries,
                seen_lower,
            )?;
        } else if entry_md.is_file() {
            if !seen_lower.insert(rel_path.to_ascii_lowercase()) {
                return Err(BackupError::InvalidArchive(format!(
                    "case-insensitive duplicate path in snapshot: {rel_path}"
                )));
            }
            let (bytes, sha256) = copy_and_hash_file(&src_path, &dst_path, buf)?;
            entries.push(SnapshotFileEntry {
                relative_path: rel_path,
                bytes,
                sha256,
            });
        } else {
            return Err(BackupError::InvalidArchive(format!(
                "special non-regular file in snapshot tree: {}",
                src_path.display()
            )));
        }
    }
    Ok(())
}

fn scan_tree_for_inventory_check(
    base_dir: &Path,
    rel_prefix: &str,
    buf: &mut [u8],
    actual: &mut BTreeMap<String, (u64, String)>,
    seen_lower: &mut HashSet<String>,
) -> Result<(), BackupError> {
    let md = fs::symlink_metadata(base_dir)?;
    if is_symlink_or_reparse(&md) {
        return Err(BackupError::Storage(StorageError::SymlinkDetected(
            base_dir.to_path_buf(),
        )));
    }
    if !md.is_dir() {
        return Err(BackupError::CorruptDatabase(format!(
            "missing snapshot directory {}",
            base_dir.display()
        )));
    }

    let mut dir_entries: Vec<_> = fs::read_dir(base_dir)?.collect::<Result<Vec<_>, _>>()?;
    dir_entries.sort_by_key(|e| e.file_name());
    for entry in dir_entries {
        let p = entry.path();
        let entry_md = fs::symlink_metadata(&p)?;
        if is_symlink_or_reparse(&entry_md) {
            return Err(BackupError::Storage(StorageError::SymlinkDetected(p)));
        }
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            return Err(BackupError::CorruptDatabase(
                "non-utf8 filename in snapshot".into(),
            ));
        };
        let rel = format!("{rel_prefix}/{name}");
        if entry_md.is_dir() {
            scan_tree_for_inventory_check(&p, &rel, buf, actual, seen_lower)?;
        } else if entry_md.is_file() {
            if !seen_lower.insert(rel.to_ascii_lowercase()) {
                return Err(BackupError::CorruptDatabase(format!(
                    "duplicate normalized path in snapshot: {rel}"
                )));
            }
            let (bytes, sha) = stream_file_sha256(&p, buf)?;
            actual.insert(rel, (bytes, sha));
        } else {
            return Err(BackupError::CorruptDatabase(format!(
                "special file in snapshot: {rel}"
            )));
        }
    }
    Ok(())
}

fn verify_dir_matches_inventory(
    root_dir: &Path,
    scoped_trees: &[String],
    expected_entries: &[SnapshotFileEntry],
    expected_inventory_sha256: &str,
) -> Result<(), BackupError> {
    let recomputed_inv_sha = compute_inventory_digest(scoped_trees, expected_entries);
    if !recomputed_inv_sha.eq_ignore_ascii_case(expected_inventory_sha256) {
        return Err(BackupError::CorruptDatabase(
            "snapshot inventory digest mismatch".into(),
        ));
    }

    let mut actual: BTreeMap<String, (u64, String)> = BTreeMap::new();
    let mut seen_lower = HashSet::new();
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];

    for tree in scoped_trees {
        let tree_path = root_dir.join(tree);
        scan_tree_for_inventory_check(&tree_path, tree, &mut buf, &mut actual, &mut seen_lower)?;
    }

    if actual.len() != expected_entries.len() {
        return Err(BackupError::CorruptDatabase(format!(
            "snapshot file count mismatch: expected {}, found {}",
            expected_entries.len(),
            actual.len()
        )));
    }

    for expected in expected_entries {
        let Some((actual_bytes, actual_sha)) = actual.get(&expected.relative_path) else {
            return Err(BackupError::CorruptDatabase(format!(
                "snapshot missing expected file '{}'",
                expected.relative_path
            )));
        };
        if *actual_bytes != expected.bytes || !actual_sha.eq_ignore_ascii_case(&expected.sha256) {
            return Err(BackupError::DigestMismatch {
                path: expected.relative_path.clone(),
            });
        }
    }

    Ok(())
}

/// Fully verifies a normal rollback snapshot directory:
/// 1. Marker version, UUID matching dir name, and inventory digest;
/// 2. Full file-by-file size + SHA-256 verification across all scoped trees (rejects missing,
///    extra, symlink, or tampered same-size/same-mtime files);
/// 3. Copies `db/anesthesia.sqlite` into a private `tmp/recovery_verify_<uuid>/` scratch dir,
///    runs `verify_staged_sqlite_file` (magic, version, 51 triggers, integrity & foreign keys),
///    and removes the scratch dir before returning (`5.1`, `T20`, `T47`).
pub fn verify_rollback_snapshot(
    layout: &StorageLayout,
    rollback_dir: &Path,
    marker: &CommitPendingMarker,
) -> Result<(), BackupError> {
    if marker.version != 1 || marker.kind != "normal" {
        return Err(BackupError::CorruptDatabase(
            "invalid rollback marker version or kind".into(),
        ));
    }
    if Uuid::parse_str(&marker.uuid).is_err() {
        return Err(BackupError::CorruptDatabase(
            "invalid rollback marker UUID".into(),
        ));
    }
    let expected_dir_name = format!("{ROLLBACK_DIR_PREFIX}{}", marker.uuid);
    let actual_dir_name = rollback_dir
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    if actual_dir_name != expected_dir_name {
        return Err(BackupError::CorruptDatabase(
            "rollback marker UUID does not match directory name".into(),
        ));
    }

    let db_entry = marker
        .entries
        .iter()
        .find(|e| e.relative_path == DB_ARCHIVE_PATH)
        .ok_or_else(|| {
            BackupError::CorruptDatabase("rollback inventory missing db/anesthesia.sqlite".into())
        })?;
    if db_entry.bytes != marker.db_size_bytes
        || !db_entry.sha256.eq_ignore_ascii_case(&marker.db_sha256)
    {
        return Err(BackupError::CorruptDatabase(
            "rollback marker db metadata mismatches inventory entry".into(),
        ));
    }

    verify_dir_matches_inventory(
        rollback_dir,
        &marker.scoped_trees,
        &marker.entries,
        &marker.inventory_sha256,
    )?;

    // Copy snapshot DB to isolated verification scratch dir so SQLite cannot mutate snapshot.
    let verify_dir = layout
        .tmp_dir
        .join(format!("recovery_verify_{}", Uuid::new_v4()));
    fs::create_dir(&verify_dir)?;
    let _verify_guard = TempDirGuard::new(verify_dir.clone());
    let verify_db_path = verify_dir.join(DB_FILENAME);
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
    stream_copy_file(
        &rollback_dir.join("db").join(DB_FILENAME),
        &verify_db_path,
        &mut buf,
    )?;
    verify_staged_sqlite_file(&verify_db_path, Some(CURRENT_SCHEMA_VERSION), None)?;
    // `_verify_guard` cleans up `recovery_verify_<uuid>/` before returning!
    Ok(())
}

/// Returned after crossing the normal Commit Point (`COMMITTED.marker` + unlinked `COMMIT_PENDING.json`).
/// Calling `cleanup()` removes the finished rollback directory and reports non-fatal warnings.
pub struct CompletedRollbackCleanup {
    pub rollback_dir: PathBuf,
}

impl CompletedRollbackCleanup {
    pub fn cleanup(self, faults: Option<&mut RestoreFaultInjector>) -> Option<String> {
        if let Some(f) = faults
            && let Some(kind) = f.fail_cleanup_after_commit
        {
            return Some(format!(
                "Dọn thư mục tạm sau khi khôi phục gặp lỗi ({kind:?}); dữ liệu mới vẫn an toàn."
            ));
        }
        match fs::remove_dir_all(&self.rollback_dir) {
            Ok(()) => {
                if let Some(parent) = self.rollback_dir.parent() {
                    let _ = sync_dir_if_supported(parent);
                }
                None
            }
            Err(err) => Some(format!(
                "Không thể dọn thư mục tạm sau khi khôi phục ({}); dữ liệu mới vẫn an toàn.",
                err.kind()
            )),
        }
    }
}

/// Normal restore transaction (`N1–N5`, Revision 4 §6.1).
///
/// Once armed (`COMMIT_PENDING.json` published), `Drop` NEVER deletes `rollback_dir`.
pub struct RollbackTransaction {
    pub uuid: String,
    pub rollback_dir: PathBuf,
    pub marker: CommitPendingMarker,
    armed: bool,
    disarmed: bool,
}

impl Drop for RollbackTransaction {
    fn drop(&mut self) {
        // NEVER delete an armed or indeterminate rollback directory on drop!
        if !self.armed && !self.disarmed {
            let _ = fs::remove_dir_all(&self.rollback_dir);
        }
    }
}

impl RollbackTransaction {
    pub fn rescue_dir_name(&self) -> String {
        format!("{ROLLBACK_DIR_PREFIX}{}", self.uuid)
    }

    pub fn disarm(&mut self) {
        self.disarmed = true;
    }

    /// `N2`: Creates `pre_restore_rollback_<uuid>/SNAPSHOT_INCOMPLETE`, byte-copies self-contained
    /// DB + scoped media/PDFs, runs full `verify_rollback_snapshot`, then atomically publishes
    /// `COMMIT_PENDING.json` and removes `SNAPSHOT_INCOMPLETE`.
    pub fn prepare_and_arm(
        layout: &StorageLayout,
        includes_pdfs: bool,
        now_rfc3339: &str,
        faults: &mut RestoreFaultInjector,
    ) -> Result<Self, BackupError> {
        validate_layout_dirs(layout)?;
        verify_closed_db_has_no_unmerged_wal(&layout.db_dir)?;

        let uuid = Uuid::new_v4().to_string();
        let rollback_dir = layout.tmp_dir.join(format!("{ROLLBACK_DIR_PREFIX}{uuid}"));
        fs::create_dir(&rollback_dir)?;
        sync_dir_if_supported(&layout.tmp_dir)?;

        let mut tx = Self {
            uuid: uuid.clone(),
            rollback_dir: rollback_dir.clone(),
            marker: CommitPendingMarker {
                version: 1,
                uuid: uuid.clone(),
                kind: "normal".into(),
                includes_pdfs,
                created_at_utc: now_rfc3339.to_string(),
                db_size_bytes: 0,
                db_sha256: String::new(),
                scoped_trees: Vec::new(),
                entries: Vec::new(),
                inventory_sha256: String::new(),
            },
            armed: false,
            disarmed: false,
        };

        // Mark incomplete before writing any snapshot bytes.
        atomic_write_synced_file(&rollback_dir, SNAPSHOT_INCOMPLETE_MARKER, uuid.as_bytes())?;

        let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
        let mut entries = Vec::new();
        let mut seen_lower = HashSet::new();

        let rb_db_dir = rollback_dir.join("db");
        fs::create_dir_all(&rb_db_dir)?;
        let (db_size_bytes, db_sha256) = copy_and_hash_file(
            &layout.db_dir.join(DB_FILENAME),
            &rb_db_dir.join(DB_FILENAME),
            &mut buf,
        )?;
        seen_lower.insert(DB_ARCHIVE_PATH.to_ascii_lowercase());
        entries.push(SnapshotFileEntry {
            relative_path: DB_ARCHIVE_PATH.to_string(),
            bytes: db_size_bytes,
            sha256: db_sha256.clone(),
        });

        if let Some(kind) = faults.fail_during_snapshot {
            // Keep SNAPSHOT_INCOMPLETE on disk for T02 verification of interrupted snapshot!
            tx.disarmed = true;
            return Err(BackupError::Io(io::Error::new(
                kind,
                "injected snapshot failure",
            )));
        }

        let mut scoped_trees = vec![
            "db".to_string(),
            "media/svg".to_string(),
            "media/flashcards".to_string(),
        ];
        copy_tree_recording_inventory(
            &layout.media_svg_dir,
            &rollback_dir.join("media").join("svg"),
            "media/svg",
            &mut buf,
            &mut entries,
            &mut seen_lower,
        )?;
        copy_tree_recording_inventory(
            &layout.media_flashcards_dir,
            &rollback_dir.join("media").join("flashcards"),
            "media/flashcards",
            &mut buf,
            &mut entries,
            &mut seen_lower,
        )?;
        if includes_pdfs {
            scoped_trees.push("library/books".to_string());
            copy_tree_recording_inventory(
                &layout.library_books_dir,
                &rollback_dir.join("library").join("books"),
                "library/books",
                &mut buf,
                &mut entries,
                &mut seen_lower,
            )?;
        }

        entries.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
        let inventory_sha256 = compute_inventory_digest(&scoped_trees, &entries);
        tx.marker = CommitPendingMarker {
            version: 1,
            uuid,
            kind: "normal".into(),
            includes_pdfs,
            created_at_utc: now_rfc3339.to_string(),
            db_size_bytes,
            db_sha256,
            scoped_trees,
            entries,
            inventory_sha256,
        };

        // Verify complete rollback snapshot (including standalone DB integrity) BEFORE arming!
        verify_rollback_snapshot(layout, &rollback_dir, &tx.marker)?;

        faults.trigger_stage("before_arm")?;

        // Arm: atomically publish COMMIT_PENDING.json, then remove SNAPSHOT_INCOMPLETE.
        let marker_bytes = serde_json::to_vec_pretty(&tx.marker)?;
        atomic_write_synced_file(&rollback_dir, COMMIT_PENDING_MARKER, &marker_bytes)?;
        tx.armed = true;
        let incomplete_path = rollback_dir.join(SNAPSHOT_INCOMPLETE_MARKER);
        if incomplete_path.exists() {
            remove_file_and_sync_dir(&incomplete_path)?;
        }

        faults.trigger_stage("after_arm")?;
        Ok(tx)
    }

    /// `N3`: Installs staged files into live storage (called only after `prepare_and_arm`).
    pub fn install_staged(
        &self,
        layout: &StorageLayout,
        staged: &StagedRestoreArchive,
        faults: &mut RestoreFaultInjector,
    ) -> Result<(), BackupError> {
        install_staged_files_into_live(layout, staged, faults)
    }

    /// `N4`: Writes `COMMITTED.marker` then deletes `COMMIT_PENDING.json`.
    /// **Normal Commit Point = deletion of `COMMIT_PENDING.json` after valid `COMMITTED.marker`.**
    /// Takes `&mut self` so if commit fails before deleting `COMMIT_PENDING.json` (`T22`), the
    /// caller still retains `self` to immediately execute `rollback_live` (`N5`).
    pub fn commit_normal(
        &mut self,
        faults: &mut RestoreFaultInjector,
    ) -> Result<CompletedRollbackCleanup, BackupError> {
        let terminal = TerminalMarker {
            version: 1,
            uuid: self.uuid.clone(),
            inventory_sha256: self.marker.inventory_sha256.clone(),
        };
        if let Some(kind) = faults.fail_commit_write_marker {
            return Err(BackupError::Io(io::Error::new(
                kind,
                "injected COMMITTED.marker write failure",
            )));
        }
        let terminal_bytes = serde_json::to_vec_pretty(&terminal)?;
        atomic_write_synced_file(&self.rollback_dir, COMMITTED_MARKER, &terminal_bytes)?;
        faults.trigger_stage("after_committed_marker")?;

        if let Some(kind) = faults.fail_commit_delete_pending {
            return Err(BackupError::Io(io::Error::new(
                kind,
                "injected COMMIT_PENDING.json delete failure",
            )));
        }
        remove_file_and_sync_dir(&self.rollback_dir.join(COMMIT_PENDING_MARKER))?;
        faults.trigger_stage("after_delete_pending")?;

        self.disarmed = true;
        Ok(CompletedRollbackCleanup {
            rollback_dir: self.rollback_dir.clone(),
        })
    }

    /// `N5`: Verifies disk headroom and full `verify_rollback_snapshot` BEFORE deleting any live
    /// file, then restores live files with `move_files = false` (idempotent) and verifies digests.
    pub fn rollback_live(
        &self,
        layout: &StorageLayout,
        faults: &mut RestoreFaultInjector,
    ) -> Result<(), BackupError> {
        rollback_live_from_verified_snapshot(layout, &self.rollback_dir, &self.marker, faults)
    }

    /// Finalizes a successful `N5` rollback after the caller has reopened and verified the old DB.
    pub fn mark_recovered_and_cleanup(
        &mut self,
        faults: &mut RestoreFaultInjector,
    ) -> Result<Option<String>, BackupError> {
        let terminal = TerminalMarker {
            version: 1,
            uuid: self.uuid.clone(),
            inventory_sha256: self.marker.inventory_sha256.clone(),
        };
        let terminal_bytes = serde_json::to_vec_pretty(&terminal)?;
        atomic_write_synced_file(&self.rollback_dir, RECOVERED_MARKER, &terminal_bytes)?;
        remove_file_and_sync_dir(&self.rollback_dir.join(COMMIT_PENDING_MARKER))?;
        self.disarmed = true;
        let cleaner = CompletedRollbackCleanup {
            rollback_dir: self.rollback_dir.clone(),
        };
        Ok(cleaner.cleanup(Some(faults)))
    }
}

fn install_staged_files_into_live(
    layout: &StorageLayout,
    staged: &StagedRestoreArchive,
    faults: &mut RestoreFaultInjector,
) -> Result<(), BackupError> {
    for sidecar in &SQLITE_SIDECARS[1..] {
        remove_file_if_exists(&layout.db_dir.join(sidecar))?;
    }
    let live_db_path = layout.db_dir.join(DB_FILENAME);
    install_db_file(&staged.staged_db_path, &live_db_path)?;
    sync_dir_if_supported(&layout.db_dir)?;

    if let Some(kind) = faults.fail_after_db_swap {
        return Err(BackupError::Io(io::Error::new(
            kind,
            "injected post-db-swap fault",
        )));
    }

    sync_dir_contents(
        &staged.stage_dir.join("media").join("svg"),
        &layout.media_svg_dir,
        true,
    )?;
    sync_dir_contents(
        &staged.stage_dir.join("media").join("flashcards"),
        &layout.media_flashcards_dir,
        true,
    )?;
    if staged.manifest.includes_pdfs {
        sync_dir_contents(
            &staged.stage_dir.join("library").join("books"),
            &layout.library_books_dir,
            true,
        )?;
    }
    // Always clear derived cover thumbnails so stale covers from prior store cannot survive.
    let _ = clear_dir_contents(&layout.library_covers_dir);

    faults.trigger_stage("after_swap")?;
    Ok(())
}

fn has_uncleaned_recovery_verify_scratch(layout: &StorageLayout) -> bool {
    let Ok(entries) = fs::read_dir(&layout.tmp_dir) else {
        return false;
    };
    entries.flatten().any(|entry| {
        let name = entry.file_name();
        name.to_str()
            .and_then(|s| s.strip_prefix("recovery_verify_"))
            .is_some_and(|rest| Uuid::parse_str(rest).is_ok())
    })
}

fn rollback_live_from_verified_snapshot(
    layout: &StorageLayout,
    rollback_dir: &Path,
    marker: &CommitPendingMarker,
    faults: &mut RestoreFaultInjector,
) -> Result<(), BackupError> {
    // 1. Check disk headroom (using shared 5.9 calculator) and verify full snapshot BEFORE
    //    deleting ANY live file (T20, T47, T49)!
    let overlap_scratch = has_uncleaned_recovery_verify_scratch(layout);
    let required =
        crate::backup::retention::compute_rollback_disk_requirement(marker, overlap_scratch)?;
    check_disk_headroom_bytes(&layout.root, required, Some(faults))?;
    verify_rollback_snapshot(layout, rollback_dir, marker)?;

    if let Some(kind) = faults.fail_during_rollback {
        return Err(BackupError::Io(io::Error::new(
            kind,
            "injected rollback I/O failure",
        )));
    }

    // 2. Restore self-contained DB (leaving SQLite to recreate fresh WAL/SHM on reopen) and trees
    //    using move_files = false so the snapshot remains intact for idempotent retry.
    for sidecar in SQLITE_SIDECARS {
        remove_file_if_exists(&layout.db_dir.join(sidecar))?;
    }
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
    stream_copy_file(
        &rollback_dir.join("db").join(DB_FILENAME),
        &layout.db_dir.join(DB_FILENAME),
        &mut buf,
    )?;
    sync_dir_if_supported(&layout.db_dir)?;

    sync_dir_contents(
        &rollback_dir.join("media").join("svg"),
        &layout.media_svg_dir,
        false,
    )?;
    sync_dir_contents(
        &rollback_dir.join("media").join("flashcards"),
        &layout.media_flashcards_dir,
        false,
    )?;
    if marker.includes_pdfs {
        sync_dir_contents(
            &rollback_dir.join("library").join("books"),
            &layout.library_books_dir,
            false,
        )?;
    }
    let _ = clear_dir_contents(&layout.library_covers_dir);

    // 3. Verify every restored live file matches the snapshot inventory digests!
    for expected in &marker.entries {
        let live_path = layout.root.join(&expected.relative_path);
        let (actual_bytes, actual_sha) = stream_file_sha256(&live_path, &mut buf)?;
        if actual_bytes != expected.bytes || !actual_sha.eq_ignore_ascii_case(&expected.sha256) {
            return Err(BackupError::DigestMismatch {
                path: expected.relative_path.clone(),
            });
        }
    }

    Ok(())
}

/// Rescue restore transaction for locked/corrupt/missing-DB stores (`E1–E7`, Revision 4 §6.2).
pub struct RescueTransaction {
    pub attempt_id: String,
    pub rescue_active_dir: PathBuf,
    pub attempt_dir: PathBuf,
    pub quarantined_dirs: Vec<String>,
    pub inventory: RescueInventory,
}

fn list_direct_rollback_dirs(tmp_dir: &Path) -> Result<Vec<(String, PathBuf)>, BackupError> {
    let mut out = Vec::new();
    for entry_res in fs::read_dir(tmp_dir)? {
        let entry = entry_res?;
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            continue;
        };
        if name.starts_with(ROLLBACK_DIR_PREFIX) {
            out.push((name.to_string(), entry.path()));
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

impl RescueTransaction {
    /// `E2`–`E4`: Creates/reuses `tmp/rescue_active/`, atomically quarantines all direct-child
    /// `pre_restore_rollback_*` directories into `<attemptId>/prior/`, copies and read-back
    /// verifies all live files that may be overwritten/deleted into `<attemptId>/original/`.
    pub fn prepare_and_quarantine(
        layout: &StorageLayout,
        includes_pdfs: bool,
        now_rfc3339: &str,
        faults: &mut RestoreFaultInjector,
    ) -> Result<Self, BackupError> {
        validate_layout_dirs(layout)?;
        faults.trigger_stage("rescue_before_active")?;

        let rescue_active_dir = layout.tmp_dir.join(RESCUE_ACTIVE_DIR_NAME);
        match fs::symlink_metadata(&rescue_active_dir) {
            Ok(md) => {
                if is_symlink_or_reparse(&md) || !md.is_dir() {
                    return Err(BackupError::RescueCopyFailed(
                        "rescue_active path is not a real directory".into(),
                    ));
                }
            }
            Err(e) if e.kind() == ErrorKind::NotFound => {
                fs::create_dir(&rescue_active_dir)
                    .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
                sync_dir_if_supported(&layout.tmp_dir)
                    .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
            }
            Err(e) => return Err(BackupError::RescueCopyFailed(e.to_string())),
        }
        faults.trigger_stage("rescue_after_active")?;

        let attempt_id = Uuid::new_v4().to_string();
        let attempt_dir = rescue_active_dir.join(&attempt_id);
        let prior_dir = attempt_dir.join("prior");
        let original_dir = attempt_dir.join("original");
        fs::create_dir(&attempt_dir)
            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
        fs::create_dir(&prior_dir)
            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
        fs::create_dir(&original_dir)
            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
        sync_dir_if_supported(&rescue_active_dir)
            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;

        // E3: Quarantine every direct-child pre_restore_rollback_* via atomic same-volume rename.
        let pending_dirs = list_direct_rollback_dirs(&layout.tmp_dir)
            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
        let mut quarantined_dirs = Vec::with_capacity(pending_dirs.len());
        for (idx, (dir_name, src_path)) in pending_dirs.into_iter().enumerate() {
            if let Some(limit) = faults.fail_rescue_quarantine_after_n
                && idx >= limit
            {
                return Err(BackupError::RescueCopyFailed(
                    "injected partial quarantine failure".into(),
                ));
            }
            let md = fs::symlink_metadata(&src_path)
                .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
            if is_symlink_or_reparse(&md) || !md.is_dir() {
                return Err(BackupError::RescueCopyFailed(format!(
                    "rollback entry '{dir_name}' is not a regular directory"
                )));
            }
            let dest_path = prior_dir.join(&dir_name);
            if dest_path.exists() {
                return Err(BackupError::RescueCopyFailed(format!(
                    "quarantine destination already exists for '{dir_name}'"
                )));
            }
            fs::rename(&src_path, &dest_path)
                .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
            quarantined_dirs.push(dir_name);
        }
        sync_dir_if_supported(&prior_dir)
            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
        sync_dir_if_supported(&layout.tmp_dir)
            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
        faults.trigger_stage("rescue_after_quarantine")?;

        if let Some(kind) = faults.fail_rescue_copy {
            return Err(BackupError::RescueCopyFailed(format!(
                "injected rescue copy failure: {kind:?}"
            )));
        }

        // E4: Copy all crime-scene files that may be replaced/deleted (including corrupt DB & sidecars).
        let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
        let mut entries = Vec::new();
        let mut seen_lower = HashSet::new();
        let mut originally_missing = Vec::new();

        let orig_db_dir = original_dir.join("db");
        fs::create_dir_all(&orig_db_dir)
            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
        let mut any_db_file = false;
        for sidecar in SQLITE_SIDECARS {
            let live_path = layout.db_dir.join(sidecar);
            match fs::symlink_metadata(&live_path) {
                Ok(md) => {
                    if is_symlink_or_reparse(&md) || !md.is_file() {
                        return Err(BackupError::RescueCopyFailed(format!(
                            "invalid db file '{sidecar}'"
                        )));
                    }
                    let (bytes, sha256) =
                        copy_and_hash_file(&live_path, &orig_db_dir.join(sidecar), &mut buf)
                            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
                    let rel = format!("db/{sidecar}");
                    seen_lower.insert(rel.to_ascii_lowercase());
                    entries.push(SnapshotFileEntry {
                        relative_path: rel,
                        bytes,
                        sha256,
                    });
                    if sidecar == DB_FILENAME {
                        any_db_file = true;
                    }
                }
                Err(e) if e.kind() == ErrorKind::NotFound => {}
                Err(e) => return Err(BackupError::RescueCopyFailed(e.to_string())),
            }
        }
        if !any_db_file {
            originally_missing.push(DB_ARCHIVE_PATH.to_string());
        }

        let mut scoped_trees = vec![
            "db".to_string(),
            "media/svg".to_string(),
            "media/flashcards".to_string(),
        ];
        copy_tree_recording_inventory(
            &layout.media_svg_dir,
            &original_dir.join("media").join("svg"),
            "media/svg",
            &mut buf,
            &mut entries,
            &mut seen_lower,
        )
        .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
        copy_tree_recording_inventory(
            &layout.media_flashcards_dir,
            &original_dir.join("media").join("flashcards"),
            "media/flashcards",
            &mut buf,
            &mut entries,
            &mut seen_lower,
        )
        .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
        if includes_pdfs {
            scoped_trees.push("library/books".to_string());
            copy_tree_recording_inventory(
                &layout.library_books_dir,
                &original_dir.join("library").join("books"),
                "library/books",
                &mut buf,
                &mut entries,
                &mut seen_lower,
            )
            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
        }

        entries.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
        let inventory_sha256 = compute_inventory_digest(&scoped_trees, &entries);

        // Read-back verify every copied crime-scene file (no SQLite integrity_check required!).
        verify_dir_matches_inventory(&original_dir, &scoped_trees, &entries, &inventory_sha256)
            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;

        // Ensure zero active pre_restore_rollback_* remain at direct child level of tmp/.
        if !list_direct_rollback_dirs(&layout.tmp_dir)
            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?
            .is_empty()
        {
            return Err(BackupError::RescueCopyFailed(
                "unquarantined rollback directories still exist in tmp/".into(),
            ));
        }

        let inventory = RescueInventory {
            version: 1,
            attempt_id: attempt_id.clone(),
            created_at_utc: now_rfc3339.to_string(),
            includes_pdfs,
            originally_missing,
            entries,
            inventory_sha256,
        };
        let inv_bytes = serde_json::to_vec_pretty(&inventory)?;
        atomic_write_synced_file(&attempt_dir, RESCUE_INVENTORY_FILE, &inv_bytes)
            .map_err(|err| BackupError::RescueCopyFailed(err.to_string()))?;
        faults.trigger_stage("rescue_after_copy")?;

        Ok(Self {
            attempt_id,
            rescue_active_dir,
            attempt_dir,
            quarantined_dirs,
            inventory,
        })
    }

    /// `E5`: Installs staged files into live storage.
    pub fn install_staged(
        &self,
        layout: &StorageLayout,
        staged: &StagedRestoreArchive,
        faults: &mut RestoreFaultInjector,
    ) -> Result<(), BackupError> {
        install_staged_files_into_live(layout, staged, faults)?;
        faults.trigger_stage("rescue_after_swap")?;
        Ok(())
    }

    /// `E6`: Verifies no active rollback dirs exist outside quarantine, writes & syncs
    /// `RESCUE_RECEIPT.json`, then atomically renames `tmp/rescue_active` ->
    /// `tmp/rescue_archive_<attemptId>`. **This atomic rename is the Rescue Commit Point.**
    pub fn commit_rescue(
        self,
        layout: &StorageLayout,
        archive_sha256: &str,
        now_rfc3339: &str,
        faults: &mut RestoreFaultInjector,
    ) -> Result<String, BackupError> {
        if !list_direct_rollback_dirs(&layout.tmp_dir)
            .map_err(|err| BackupError::RescueCommitFailed(err.to_string()))?
            .is_empty()
        {
            return Err(BackupError::RescueCommitFailed(
                "unquarantined rollback directories exist before rescue commit".into(),
            ));
        }

        let receipt = RescueReceipt {
            version: 1,
            attempt_id: self.attempt_id.clone(),
            archive_sha256: archive_sha256.to_string(),
            created_at_utc: now_rfc3339.to_string(),
            quarantined_dirs: self.quarantined_dirs.clone(),
            inventory_sha256: self.inventory.inventory_sha256.clone(),
        };
        let receipt_bytes = serde_json::to_vec_pretty(&receipt)?;
        atomic_write_synced_file(&self.attempt_dir, RESCUE_RECEIPT_FILE, &receipt_bytes)
            .map_err(|err| BackupError::RescueCommitFailed(err.to_string()))?;
        faults.trigger_stage("rescue_after_receipt")?;

        if let Some(kind) = faults.fail_rescue_commit_rename {
            return Err(BackupError::RescueCommitFailed(format!(
                "injected rescue rename failure: {kind:?}"
            )));
        }

        let archive_name = format!("{RESCUE_ARCHIVE_PREFIX}{}", self.attempt_id);
        let archive_dest = layout.tmp_dir.join(&archive_name);
        if archive_dest.exists() {
            return Err(BackupError::RescueCommitFailed(
                "rescue archive destination already exists".into(),
            ));
        }
        fs::rename(&self.rescue_active_dir, &archive_dest)
            .map_err(|err| BackupError::RescueCommitFailed(err.to_string()))?;
        sync_dir_if_supported(&layout.tmp_dir)
            .map_err(|err| BackupError::RescueCommitFailed(err.to_string()))?;
        faults.trigger_stage("rescue_after_commit_rename")?;

        Ok(archive_name)
    }
}

fn dir_has_any_entries(dir: &Path) -> Result<bool, BackupError> {
    match fs::symlink_metadata(dir) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) {
                return Err(BackupError::Storage(StorageError::SymlinkDetected(
                    dir.to_path_buf(),
                )));
            }
            if !md.is_dir() {
                return Ok(true);
            }
            let mut rd = fs::read_dir(dir)?;
            Ok(rd.next().transpose()?.is_some())
        }
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(BackupError::Io(e)),
    }
}

/// Returns `true` ONLY when no DB, sidecars, backups, managed receipts, rescue dirs/archives,
/// rollback dirs, media, books, covers, or unrecognized business files exist (never reads
/// `secrets/` and never treats I/O errors as empty — `6.3`, `T55`).
pub fn is_clean_first_install(layout: &StorageLayout) -> Result<bool, BackupError> {
    for dir in [
        &layout.db_dir,
        &layout.backups_dir,
        &layout.media_svg_dir,
        &layout.media_flashcards_dir,
        &layout.library_books_dir,
        &layout.library_covers_dir,
    ] {
        if dir_has_any_entries(dir)? {
            return Ok(false);
        }
    }

    // In tmp_dir, any rescue_active, rescue_archive_*, or pre_restore_rollback_* proves prior store!
    match fs::symlink_metadata(&layout.tmp_dir) {
        Ok(md) if is_symlink_or_reparse(&md) => {
            return Err(BackupError::Storage(StorageError::SymlinkDetected(
                layout.tmp_dir.clone(),
            )));
        }
        Ok(md) if md.is_dir() => {
            for entry_res in fs::read_dir(&layout.tmp_dir)? {
                let entry = entry_res?;
                let name = entry.file_name();
                let name_str = name.to_string_lossy();
                if name_str == RESCUE_ACTIVE_DIR_NAME
                    || name_str.starts_with(RESCUE_ARCHIVE_PREFIX)
                    || name_str.starts_with(ROLLBACK_DIR_PREFIX)
                {
                    return Ok(false);
                }
            }
        }
        Ok(_) => return Ok(false),
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(BackupError::Io(e)),
    }

    Ok(true)
}

fn is_disposable_tmp_entry_name(name: &str) -> bool {
    if name.starts_with("pending_restore") {
        return false;
    }
    let is_prefixed_uuid = |prefix: &str, suffix: &str| -> bool {
        name.strip_prefix(prefix)
            .and_then(|rest| rest.strip_suffix(suffix))
            .is_some_and(|mid| Uuid::parse_str(mid).is_ok())
    };
    is_prefixed_uuid("backup_stage_", "")
        || is_prefixed_uuid("restore_stage_", "")
        || is_prefixed_uuid("recovery_verify_", "")
        || is_prefixed_uuid("pre_restore_verify_", "")
        || is_prefixed_uuid("preflight_db_", "")
        || is_prefixed_uuid("ash_backup_export_", ".zip")
        || is_prefixed_uuid("ash_sync_export_", ".zip")
        || is_prefixed_uuid("backup_saf_", ".zip")
        || is_prefixed_uuid("backup_saf_", ".zip.tmp")
        || is_prefixed_uuid("drive_book_", ".pdf")
        || is_prefixed_uuid("drive_book_", ".pdf.part")
        || is_prefixed_uuid("media_stage_", ".png")
        || is_prefixed_uuid("media_stage_", ".jpg")
        || is_prefixed_uuid("media_stage_", ".webp")
        || is_prefixed_uuid("media_stage_", ".part")
        || is_prefixed_uuid("media_stage_", ".jpg.part")
        || is_prefixed_uuid("", ".png")
        || is_prefixed_uuid("", ".jpg")
        || is_prefixed_uuid("", ".webp")
        || is_prefixed_uuid("", ".part")
        || is_prefixed_uuid("", ".jpg.part")
        || is_prefixed_uuid("", ".zip")
        || is_prefixed_uuid("", ".zip.tmp")
        || is_prefixed_uuid(".part_", "")
}

/// Removes ONLY direct-child app-owned disposable temp entries inside `layout.tmp_dir`.
/// NEVER sweeps all of `tmp/`, NEVER globs `*.tmp`, and NEVER touches `rescue_active`,
/// `rescue_archive_*`, or `pre_restore_rollback_*` (`5.1`, `6.3`, `T18`).
pub fn clean_disposable_tmp_entries(layout: &StorageLayout) -> Result<usize, BackupError> {
    check_existing_not_symlink(&layout.tmp_dir, true)?;
    let mut removed = 0usize;
    let rd = match fs::read_dir(&layout.tmp_dir) {
        Ok(rd) => rd,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(0),
        Err(e) => return Err(BackupError::Io(e)),
    };
    for entry_res in rd {
        let entry = entry_res?;
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            continue;
        };
        if !is_disposable_tmp_entry_name(name) {
            continue;
        }
        let path = entry.path();
        let md = match fs::symlink_metadata(&path) {
            Ok(md) => md,
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(e) => return Err(BackupError::Io(e)),
        };
        if is_symlink_or_reparse(&md) {
            continue;
        }
        if md.is_dir() {
            if fs::remove_dir_all(&path).is_ok() {
                removed += 1;
            }
        } else if md.is_file() && fs::remove_file(&path).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

enum RollbackDirClass {
    Pending {
        dir: PathBuf,
        marker: CommitPendingMarker,
    },
    CleanableTerminal {
        dir: PathBuf,
    },
    CleanableIncomplete {
        dir: PathBuf,
    },
    LegacyMarkerless {
        dir_name: String,
    },
    Corrupt {
        dir_name: String,
        detail: String,
    },
}

fn classify_rollback_dir(dir_name: &str, dir_path: &Path) -> RollbackDirClass {
    let md = match fs::symlink_metadata(dir_path) {
        Ok(md) => md,
        Err(e) => {
            return RollbackDirClass::Corrupt {
                dir_name: dir_name.to_string(),
                detail: format!("cannot stat rollback dir: {e}"),
            };
        }
    };
    if is_symlink_or_reparse(&md) || !md.is_dir() {
        return RollbackDirClass::Corrupt {
            dir_name: dir_name.to_string(),
            detail: "rollback entry is a symlink or non-directory".into(),
        };
    }
    let Some(dir_uuid) = dir_name.strip_prefix(ROLLBACK_DIR_PREFIX) else {
        return RollbackDirClass::Corrupt {
            dir_name: dir_name.to_string(),
            detail: "invalid rollback dir prefix".into(),
        };
    };

    let pending_path = dir_path.join(COMMIT_PENDING_MARKER);
    let committed_path = dir_path.join(COMMITTED_MARKER);
    let recovered_path = dir_path.join(RECOVERED_MARKER);
    let incomplete_path = dir_path.join(SNAPSHOT_INCOMPLETE_MARKER);

    // Priority within a single dir: COMMIT_PENDING.json wins over same-UUID incomplete/terminal markers (6.3 #3).
    if let Ok(pmd) = fs::symlink_metadata(&pending_path) {
        if is_symlink_or_reparse(&pmd) || !pmd.is_file() {
            return RollbackDirClass::Corrupt {
                dir_name: dir_name.to_string(),
                detail: "COMMIT_PENDING.json is not a regular file".into(),
            };
        }
        let raw = match fs::read(&pending_path) {
            Ok(b) => b,
            Err(e) => {
                return RollbackDirClass::Corrupt {
                    dir_name: dir_name.to_string(),
                    detail: format!("cannot read COMMIT_PENDING.json: {e}"),
                };
            }
        };
        let marker: CommitPendingMarker = match serde_json::from_slice(&raw) {
            Ok(m) => m,
            Err(e) => {
                return RollbackDirClass::Corrupt {
                    dir_name: dir_name.to_string(),
                    detail: format!("malformed COMMIT_PENDING.json: {e}"),
                };
            }
        };
        if marker.version != 1
            || marker.kind != "normal"
            || marker.uuid != dir_uuid
            || Uuid::parse_str(&marker.uuid).is_err()
        {
            return RollbackDirClass::Corrupt {
                dir_name: dir_name.to_string(),
                detail: "COMMIT_PENDING.json metadata or UUID mismatch".into(),
            };
        }
        let recomputed = compute_inventory_digest(&marker.scoped_trees, &marker.entries);
        if !recomputed.eq_ignore_ascii_case(&marker.inventory_sha256) {
            return RollbackDirClass::Corrupt {
                dir_name: dir_name.to_string(),
                detail: "COMMIT_PENDING.json inventory digest mismatch".into(),
            };
        }
        return RollbackDirClass::Pending {
            dir: dir_path.to_path_buf(),
            marker,
        };
    }

    let validate_terminal = |path: &Path| -> Result<bool, String> {
        match fs::symlink_metadata(path) {
            Ok(tmd) => {
                if is_symlink_or_reparse(&tmd) || !tmd.is_file() {
                    return Err("terminal marker is not a regular file".into());
                }
                let raw = fs::read(path).map_err(|e| format!("read terminal marker: {e}"))?;
                let term: TerminalMarker = serde_json::from_slice(&raw)
                    .map_err(|e| format!("malformed terminal marker: {e}"))?;
                if term.version != 1 || term.uuid != dir_uuid || Uuid::parse_str(&term.uuid).is_err()
                {
                    return Err("terminal marker UUID/version mismatch".into());
                }
                Ok(true)
            }
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
            Err(e) => Err(format!("stat terminal marker: {e}")),
        }
    };

    let has_committed = match validate_terminal(&committed_path) {
        Ok(b) => b,
        Err(detail) => {
            return RollbackDirClass::Corrupt {
                dir_name: dir_name.to_string(),
                detail,
            };
        }
    };
    let has_recovered = match validate_terminal(&recovered_path) {
        Ok(b) => b,
        Err(detail) => {
            return RollbackDirClass::Corrupt {
                dir_name: dir_name.to_string(),
                detail,
            };
        }
    };
    if has_committed || has_recovered {
        return RollbackDirClass::CleanableTerminal {
            dir: dir_path.to_path_buf(),
        };
    }

    match fs::symlink_metadata(&incomplete_path) {
        Ok(imd) => {
            if is_symlink_or_reparse(&imd) || !imd.is_file() {
                return RollbackDirClass::Corrupt {
                    dir_name: dir_name.to_string(),
                    detail: "SNAPSHOT_INCOMPLETE is not a regular file".into(),
                };
            }
            let content = fs::read_to_string(&incomplete_path).unwrap_or_default();
            if content.trim() != dir_uuid {
                return RollbackDirClass::Corrupt {
                    dir_name: dir_name.to_string(),
                    detail: "SNAPSHOT_INCOMPLETE UUID mismatch".into(),
                };
            }
            RollbackDirClass::CleanableIncomplete {
                dir: dir_path.to_path_buf(),
            }
        }
        Err(e) if e.kind() == ErrorKind::NotFound => {
            // No recognized markers -> legacy v0.2.1 rescue dir; MUST NEVER be auto-deleted! (T18)
            RollbackDirClass::LegacyMarkerless {
                dir_name: dir_name.to_string(),
            }
        }
        Err(e) => RollbackDirClass::Corrupt {
            dir_name: dir_name.to_string(),
            detail: format!("stat SNAPSHOT_INCOMPLETE: {e}"),
        },
    }
}

/// Runs the 6-priority startup recovery classifier (Revision 4 §6.3) directly on `layout.tmp_dir`
/// BEFORE `DbManager::open` and BEFORE any cleanup.
pub fn inspect_startup_recovery_and_clean_disposable_tmp(
    layout: &StorageLayout,
) -> StartupRecoveryOutcome {
    inspect_startup_recovery_with_faults(layout, &mut RestoreFaultInjector::default())
}

#[doc(hidden)]
pub fn inspect_startup_recovery_with_faults(
    layout: &StorageLayout,
    faults: &mut RestoreFaultInjector,
) -> StartupRecoveryOutcome {
    if let Err(err) = validate_layout_dirs(layout) {
        return StartupRecoveryOutcome::RecoveryRequired {
            reason_code: "invalid_storage_layout".into(),
            rescue_dir: None,
            detail: err.to_string(),
        };
    }

    let entries = match fs::read_dir(&layout.tmp_dir) {
        Ok(rd) => match rd.collect::<Result<Vec<_>, _>>() {
            Ok(v) => v,
            Err(e) => {
                return StartupRecoveryOutcome::RecoveryRequired {
                    reason_code: "unreadable_tmp_dir".into(),
                    rescue_dir: None,
                    detail: e.to_string(),
                };
            }
        },
        Err(e) => {
            return StartupRecoveryOutcome::RecoveryRequired {
                reason_code: "unreadable_tmp_dir".into(),
                rescue_dir: None,
                detail: e.to_string(),
            };
        }
    };

    let mut has_rescue_active = false;
    let mut pending_list = Vec::new();
    let mut cleanable_list = Vec::new();
    let mut legacy_list = Vec::new();
    let mut corrupt_list = Vec::new();

    for entry in entries {
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            continue;
        };
        let path = entry.path();
        if name == RESCUE_ACTIVE_DIR_NAME {
            has_rescue_active = true;
            continue;
        }
        if name.starts_with(RESCUE_ARCHIVE_PREFIX) {
            // Preserved permanently; never recursively scanned or replayed!
            continue;
        }
        if name.starts_with(ROLLBACK_DIR_PREFIX) {
            match classify_rollback_dir(name, &path) {
                RollbackDirClass::Pending { dir, marker } => pending_list.push((dir, marker)),
                RollbackDirClass::CleanableTerminal { dir }
                | RollbackDirClass::CleanableIncomplete { dir } => cleanable_list.push(dir),
                RollbackDirClass::LegacyMarkerless { dir_name } => legacy_list.push(dir_name),
                RollbackDirClass::Corrupt { dir_name, detail } => {
                    corrupt_list.push((dir_name, detail))
                }
            }
        }
    }

    // Priority 1: `rescue_active` (even if empty) ALWAYS locks store before any pending replay!
    if has_rescue_active {
        return StartupRecoveryOutcome::RecoveryRequired {
            reason_code: "interrupted_rescue".into(),
            rescue_dir: Some(RESCUE_ACTIVE_DIR_NAME.into()),
            detail: "Phát hiện quá trình cứu hộ kho bị gián đoạn; cần tiếp tục cứu hộ.".into(),
        };
    }

    // Priority 2: Corrupt markers, multiple pending markers, or pending alongside legacy/ambiguous!
    if let Some((dir_name, detail)) = corrupt_list.into_iter().next() {
        return StartupRecoveryOutcome::RecoveryRequired {
            reason_code: "corrupt_recovery_marker".into(),
            rescue_dir: Some(dir_name),
            detail,
        };
    }
    if pending_list.len() >= 2 {
        let first = pending_list[0]
            .0
            .file_name()
            .and_then(|s| s.to_str())
            .map(ToString::to_string);
        return StartupRecoveryOutcome::RecoveryRequired {
            reason_code: "ambiguous_recovery_markers".into(),
            rescue_dir: first,
            detail: "Phát hiện nhiều giao dịch khôi phục đang dang dở; không tự chọn.".into(),
        };
    }
    if pending_list.len() == 1 && !legacy_list.is_empty() {
        let first = pending_list[0]
            .0
            .file_name()
            .and_then(|s| s.to_str())
            .map(ToString::to_string);
        return StartupRecoveryOutcome::RecoveryRequired {
            reason_code: "ambiguous_recovery_markers".into(),
            rescue_dir: first,
            detail: "Phát hiện giao dịch dang dở đi cùng thư mục cứu hộ đời cũ; khóa kho để bảo toàn."
                .into(),
        };
    }

    // Priority 3: Exactly one valid COMMIT_PENDING.json -> verify snapshot & run idempotent N5!
    if let Some((rb_dir, marker)) = pending_list.into_iter().next() {
        let dir_name = rb_dir
            .file_name()
            .and_then(|s| s.to_str())
            .map(ToString::to_string);
        if let Err(err) = rollback_live_from_verified_snapshot(layout, &rb_dir, &marker, faults) {
            let reason = match err {
                BackupError::InsufficientDiskSpace { .. } => "insufficient_disk_for_recovery",
                _ => "incomplete_rollback_snapshot",
            };
            return StartupRecoveryOutcome::RecoveryRequired {
                reason_code: reason.into(),
                rescue_dir: dir_name,
                detail: err.to_string(),
            };
        }
        let live_db = layout.db_dir.join(DB_FILENAME);
        if let Err(err) = open_existing_database(&live_db) {
            return StartupRecoveryOutcome::RecoveryRequired {
                reason_code: "rollback_reopen_failed".into(),
                rescue_dir: dir_name,
                detail: err.to_string(),
            };
        }
        let terminal = TerminalMarker {
            version: 1,
            uuid: marker.uuid.clone(),
            inventory_sha256: marker.inventory_sha256.clone(),
        };
        if let Ok(term_bytes) = serde_json::to_vec_pretty(&terminal)
            && atomic_write_synced_file(&rb_dir, RECOVERED_MARKER, &term_bytes).is_ok()
            && remove_file_and_sync_dir(&rb_dir.join(COMMIT_PENDING_MARKER)).is_ok()
        {
            let _ = fs::remove_dir_all(&rb_dir);
            let _ = sync_dir_if_supported(&layout.tmp_dir);
        }
        for dir in cleanable_list {
            let _ = fs::remove_dir_all(dir);
        }
        let _ = clean_disposable_tmp_entries(layout);
        return StartupRecoveryOutcome::RecoveredRollback {
            recovered_uuid: marker.uuid,
        };
    }

    let live_db = layout.db_dir.join(DB_FILENAME);

    // Priority 4 & 5: Verify existing live DB before cleaning any terminal/incomplete dirs (preserving legacy!).
    match fs::symlink_metadata(&live_db) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) || !md.is_file() {
                return StartupRecoveryOutcome::RecoveryRequired {
                    reason_code: "corrupt_live_database".into(),
                    rescue_dir: legacy_list.into_iter().next(),
                    detail: "anesthesia.sqlite is not a regular file".into(),
                };
            }
            match open_existing_database(&live_db) {
                Ok(_conn) => {
                    // Live DB verified healthy -> safe to delete ONLY proven terminal/incomplete dirs;
                    // NEVER delete legacy markerless `pre_restore_rollback_*`! (T18)
                    for dir in cleanable_list {
                        let _ = fs::remove_dir_all(dir);
                    }
                    let _ = clean_disposable_tmp_entries(layout);
                    StartupRecoveryOutcome::HealthyExisting
                }
                Err(DbError::UnsupportedFutureSchema { found, supported }) => {
                    StartupRecoveryOutcome::UnsupportedFutureSchema { found, supported }
                }
                Err(err) => StartupRecoveryOutcome::RecoveryRequired {
                    reason_code: "corrupt_live_database".into(),
                    rescue_dir: legacy_list.into_iter().next(),
                    detail: err.to_string(),
                },
            }
        }
        Err(e) if e.kind() == ErrorKind::NotFound => {
            // Priority 6: DB missing -> ONLY allow CleanFirstInstall when zero prior-store traces exist! (T55)
            if !cleanable_list.is_empty() || !legacy_list.is_empty() {
                return StartupRecoveryOutcome::RecoveryRequired {
                    reason_code: "missing_live_database".into(),
                    rescue_dir: legacy_list.into_iter().next(),
                    detail: "Thiếu cơ sở dữ liệu chính nhưng còn dấu vết giao dịch/cứu hộ trước đó."
                        .into(),
                };
            }
            match is_clean_first_install(layout) {
                Ok(true) => {
                    let _ = clean_disposable_tmp_entries(layout);
                    StartupRecoveryOutcome::CleanFirstInstall
                }
                Ok(false) => StartupRecoveryOutcome::RecoveryRequired {
                    reason_code: "missing_live_database".into(),
                    rescue_dir: None,
                    detail: "Thiếu cơ sở dữ liệu chính trong khi kho vẫn còn tệp dữ liệu cũ.".into(),
                },
                Err(err) => StartupRecoveryOutcome::RecoveryRequired {
                    reason_code: "unreadable_store_layout".into(),
                    rescue_dir: None,
                    detail: err.to_string(),
                },
            }
        }
        Err(err) => StartupRecoveryOutcome::RecoveryRequired {
            reason_code: "unreadable_live_database".into(),
            rescue_dir: legacy_list.into_iter().next(),
            detail: err.to_string(),
        },
    }
}
