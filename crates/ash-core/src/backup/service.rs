use std::collections::{BTreeMap, HashSet};
use std::fmt::Write as _;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, BufWriter, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use ash_storage::atomic::validate_sha256_hex;
use ash_storage::{StorageError, StorageLayout, validate_safe_rel_path};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::backup::recovery::sync_dir_if_supported;
use crate::backup::retention::{
    AUTO_BACKUP_PREFIX, classify_display_backup_kind, prune_backups_by_kind,
    validate_manual_backup_destination, write_managed_receipt,
};
use crate::backup::sqlite_verify::verify_staged_sqlite_file;
use crate::backup::{
    AutoBackupOutcome, BACKUP_FORMAT_V1, BackupEntrySummary, BackupError, BackupKind,
    BackupManifest, BackupManifestFile, BackupOptions, BackupResult, RestoreResult,
};
use crate::db::{CURRENT_SCHEMA_VERSION, verify_database_integrity};
use crate::time::{
    UtcInstant, format_epoch_ms_utc, format_utc_file_stamp, parse_rfc3339_utc, utc_date_ymd,
};

pub(crate) const STREAM_BUFFER_BYTES: usize = 64 * 1024;
pub(crate) const MIN_ARCHIVE_BYTES: u64 = 22;
const MAX_ARCHIVE_ENTRIES: usize = 100_000;
const MAX_ENTRY_NAME_BYTES: usize = 256;
pub(crate) const MAX_MANIFEST_BYTES: u64 = 16 * 1024 * 1024;
const MAX_DB_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_SVG_BYTES: u64 = 1024 * 1024;
const MAX_FLASHCARD_BYTES: u64 = 16 * 1024 * 1024;
const MAX_PDF_BYTES: u64 = 2 * 1024 * 1024 * 1024;
pub(crate) const MAX_TOTAL_EXPANDED_BYTES: u64 = 16 * 1024 * 1024 * 1024;
const MAX_COMPRESSION_RATIO: u64 = 200;

pub(crate) const DB_FILENAME: &str = "anesthesia.sqlite";
pub(crate) const DB_ARCHIVE_PATH: &str = "db/anesthesia.sqlite";
pub(crate) const MANIFEST_ARCHIVE_PATH: &str = "backup-manifest.json";
const SYNC_MANIFEST_ARCHIVE_PATH: &str = "sync-manifest.json";
const GMHS_MANIFEST_ARCHIVE_PATH: &str = "manifest.json";
const GMHS_COMPANION_FILES: [&str; 5] = [
    "case-registry.json",
    "media-manifest.json",
    "revisions-index.json",
    "sync-bundle.json",
    "taxonomy.json",
];
pub(crate) const SQLITE_SIDECARS: [&str; 4] = [
    "anesthesia.sqlite",
    "anesthesia.sqlite-wal",
    "anesthesia.sqlite-shm",
    "anesthesia.sqlite-journal",
];

#[cfg(windows)]
use std::os::windows::fs::MetadataExt;

#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

#[derive(Debug)]
pub(crate) struct TempDirGuard {
    pub(crate) path: PathBuf,
    armed: bool,
}

impl TempDirGuard {
    pub(crate) fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    pub(crate) fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum EntryKind {
    Manifest,
    Database,
    Svg,
    Flashcard,
    PdfBook,
}

impl EntryKind {
    pub(crate) fn max_bytes(self) -> u64 {
        match self {
            Self::Manifest => MAX_MANIFEST_BYTES,
            Self::Database => MAX_DB_BYTES,
            Self::Svg => MAX_SVG_BYTES,
            Self::Flashcard => MAX_FLASHCARD_BYTES,
            Self::PdfBook => MAX_PDF_BYTES,
        }
    }
}

pub(crate) struct ScannedEntry {
    pub(crate) index: usize,
    pub(crate) name: String,
    pub(crate) kind: EntryKind,
    pub(crate) compressed_size: u64,
    pub(crate) declared_size: u64,
}

/// Creates a streaming `ASH_BACKUP_V1` `.zip` archive from a consistent online SQLite
/// snapshot and live media assets, excluding `secrets/` and WAL/SHM journals, and
/// omitting `library/books/` PDFs unless `options.include_pdfs` is `true`.
pub fn create_backup_zip(
    conn: &Connection,
    layout: &StorageLayout,
    dest_zip: &Path,
    options: BackupOptions,
    now_rfc3339: &str,
) -> Result<BackupResult, BackupError> {
    if parse_rfc3339_utc(now_rfc3339).is_none() {
        return Err(BackupError::InvalidArchive(
            "created_at_utc timestamp must be a valid RFC3339 UTC or offset timestamp".into(),
        ));
    }

    validate_layout_dirs(layout)?;
    validate_manual_backup_destination(&layout.backups_dir, dest_zip)?;
    verify_database_integrity(conn)?;

    let dest_parent = ensure_safe_dest_parent(dest_zip)?;
    check_existing_not_symlink(dest_zip, false)?;
    if let Ok(md) = fs::symlink_metadata(dest_zip)
        && md.is_dir()
    {
        return Err(BackupError::InvalidArchive(format!(
            "backup destination is a directory: {}",
            dest_zip.display()
        )));
    }

    let stage_dir = layout
        .tmp_dir
        .join(format!("backup_stage_{}", Uuid::new_v4()));
    fs::create_dir(&stage_dir)?;
    let _stage_guard = TempDirGuard::new(stage_dir.clone());

    let snap_db_path = stage_dir.join(DB_FILENAME);
    let schema_version = create_consistent_db_snapshot(conn, &snap_db_path, None)?;

    prepare_backup_zip(
        layout,
        dest_parent,
        &snap_db_path,
        schema_version,
        dest_zip,
        options,
        now_rfc3339,
        false,
    )?
    .publish()
}

/// Single-use staging destination. The DB owner keeps its lock only for the
/// snapshot and integrity checks, never for the remainder of ZIP compression.
pub struct DailySnapshot<'a> {
    path: &'a Path,
    ready: std::sync::mpsc::Sender<i32>,
}

pub fn snapshot_database_for_backup(
    conn: &Connection,
    snapshot: DailySnapshot<'_>,
) -> Result<i32, BackupError> {
    // While the app owns the source connection, both copies can be checked independently.
    // Restore its previous mapping limit even if validation fails. In-memory DBs omit this pragma.
    use rusqlite::OptionalExtension;
    let previous = conn.query_row("PRAGMA mmap_size", [], |row| row.get::<_, i64>(0)).optional()?;
    if previous.is_some() {
        conn.execute_batch("PRAGMA mmap_size=134217728;")?;
    }
    let result = create_consistent_db_snapshot(conn, snapshot.path, Some(snapshot.ready));
    if let Some(limit) = previous {
        conn.pragma_update(None, "mmap_size", limit)?;
    }
    result
}

pub(crate) struct PendingBackup {
    temp: TempFileGuard,
    result: BackupResult,
}

impl PendingBackup {
    pub(crate) fn temp_path(&self) -> &Path {
        &self.temp.path
    }

    pub(crate) fn publish(mut self) -> Result<BackupResult, BackupError> {
        let dest = &self.result.archive_path;
        check_existing_not_symlink(dest, false)?;
        fs::rename(&self.temp.path, dest)?;
        self.temp.disarm();
        if let Some(parent) = dest.parent() {
            let _ = sync_dir_if_supported(parent);
        }
        Ok(self.result)
    }

    /// Publishes without overwriting an existing destination file (`5.3.1`, `5.8`).
    pub(crate) fn publish_exclusive(mut self) -> Result<BackupResult, BackupError> {
        let dest = &self.result.archive_path;
        check_existing_not_symlink(dest, false)?;
        match fs::hard_link(&self.temp.path, dest) {
            Ok(()) => {
                let _ = fs::remove_file(&self.temp.path);
                self.temp.disarm();
                if let Some(parent) = dest.parent() {
                    let _ = sync_dir_if_supported(parent);
                }
                Ok(self.result)
            }
            Err(err) if err.kind() == ErrorKind::AlreadyExists => {
                Err(BackupError::Io(err))
            }
            Err(_) => {
                // Fallback for filesystems without hard links (e.g. FAT/FUSE): verify absent then rename.
                match fs::symlink_metadata(dest) {
                    Ok(_) => {
                        return Err(BackupError::Io(io::Error::new(
                            ErrorKind::AlreadyExists,
                            "backup destination already exists",
                        )));
                    }
                    Err(e) if e.kind() == ErrorKind::NotFound => {}
                    Err(e) => return Err(BackupError::Io(e)),
                }
                fs::rename(&self.temp.path, dest)?;
                self.temp.disarm();
                if let Some(parent) = dest.parent() {
                    let _ = sync_dir_if_supported(parent);
                }
                Ok(self.result)
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn prepare_backup_zip(
    layout: &StorageLayout,
    dest_parent: &Path,
    snap_db_path: &Path,
    schema_version: i32,
    dest_zip: &Path,
    options: BackupOptions,
    now_rfc3339: &str,
    fast_daily_db: bool,
) -> Result<PendingBackup, BackupError> {
    let mut asset_entries: Vec<(String, PathBuf)> = Vec::new();
    collect_dir_files(&layout.media_svg_dir, "media/svg", &mut asset_entries)?;
    collect_dir_files(
        &layout.media_flashcards_dir,
        "media/flashcards",
        &mut asset_entries,
    )?;
    if options.include_pdfs {
        collect_dir_files(
            &layout.library_books_dir,
            "library/books",
            &mut asset_entries,
        )?;
    }
    asset_entries.sort_by(|a, b| a.0.cmp(&b.0));

    prepare_backup_zip_with_entries(
        dest_parent,
        snap_db_path,
        schema_version,
        dest_zip,
        options,
        now_rfc3339,
        &asset_entries,
        fast_daily_db,
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn prepare_backup_zip_with_entries(
    dest_parent: &Path,
    snap_db_path: &Path,
    schema_version: i32,
    dest_zip: &Path,
    options: BackupOptions,
    now_rfc3339: &str,
    asset_entries: &[(String, PathBuf)],
    fast_daily_db: bool,
) -> Result<PendingBackup, BackupError> {
    let mut source_entries: Vec<(String, PathBuf)> = Vec::with_capacity(asset_entries.len() + 1);
    source_entries.push((DB_ARCHIVE_PATH.to_string(), snap_db_path.to_path_buf()));
    source_entries.extend(asset_entries.iter().cloned());
    source_entries.sort_by(|a, b| a.0.cmp(&b.0));

    let tmp_zip_path = dest_parent.join(format!(".ash_tmp_{}.zip", Uuid::new_v4()));
    let tmp_zip_guard = TempFileGuard::new(tmp_zip_path.clone());

    let mut manifest_files = Vec::with_capacity(source_entries.len());
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];

    {
        let out_file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_zip_path)?;
        let mut zip_writer =
            ZipWriter::new(BufWriter::with_capacity(4 * STREAM_BUFFER_BYTES, out_file));
        let zip_opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        for (archive_path, disk_path) in &source_entries {
            let mut src_file = File::open(disk_path)?;
            // Daily snapshots favor fast DEFLATE while retaining the v1 ZIP format.
            let daily_db = fast_daily_db && archive_path == DB_ARCHIVE_PATH;
            let entry_opts = if daily_db {
                zip_opts.compression_level(Some(1))
            } else {
                zip_opts
            };
            zip_writer
                .start_file(archive_path, entry_opts)
                .map_err(map_zip_err)?;
            let (size_bytes, sha256) = if daily_db && src_file.metadata()?.len() >= 1024 * 1024 {
                stream_daily_snapshot(src_file, &mut zip_writer)?
            } else {
                stream_copy_and_hash(&mut src_file, &mut zip_writer, &mut buf)?
            };
            manifest_files.push(BackupManifestFile {
                path: archive_path.clone(),
                sha256,
                size_bytes,
            });
        }

        let manifest = BackupManifest {
            format: BACKUP_FORMAT_V1.to_string(),
            schema_version,
            created_at_utc: now_rfc3339.to_string(),
            includes_pdfs: options.include_pdfs,
            files: manifest_files,
        };
        let manifest_bytes = serde_json::to_vec_pretty(&manifest)?;
        zip_writer
            .start_file(MANIFEST_ARCHIVE_PATH, zip_opts)
            .map_err(map_zip_err)?;
        zip_writer.write_all(&manifest_bytes)?;

        let mut finished_file = zip_writer.finish().map_err(map_zip_err)?;
        finished_file.flush()?;
        finished_file.get_ref().sync_all()?;
        manifest_files = manifest.files;
    }

    let (archive_bytes, archive_sha256) = stream_file_sha256(&tmp_zip_path, &mut buf)?;
    Ok(PendingBackup {
        temp: tmp_zip_guard,
        result: BackupResult {
            archive_path: dest_zip.to_path_buf(),
            archive_sha256,
            archive_bytes,
            file_count: manifest_files.len(),
            includes_pdfs: options.include_pdfs,
        },
    })
}

/// Validates structure and reads `backup-manifest.json` from an `ASH_BACKUP_V1` `.zip`
/// archive without extracting payload files or modifying live storage.
pub fn inspect_backup_zip(zip_path: &Path) -> Result<BackupManifest, BackupError> {
    let mut archive = open_verified_zip_reader(zip_path)?;
    let (manifest, _) = scan_and_verify_manifest(&mut archive)?;
    Ok(manifest)
}

/// Verifies an `ASH_BACKUP_V1` `.zip` archive in staging (SHA-256, size, SQLite
/// schema version, integrity, and foreign keys) and atomically swaps it into live
/// storage with automatic rollback from `pre_restore_rollback_<uuid>` on swap error.
pub fn restore_backup_zip(
    layout: &StorageLayout,
    zip_path: &Path,
) -> Result<RestoreResult, BackupError> {
    restore_backup_zip_with_fault(layout, zip_path, || Ok(()))
}

/// Internal restore helper allowing deterministic post-DB-swap I/O fault injection in
/// integration tests without enabling `#[cfg(test)]` on `ash-core`.
#[doc(hidden)]
pub fn restore_backup_zip_with_fault<F>(
    layout: &StorageLayout,
    zip_path: &Path,
    after_db_swap_fault: F,
) -> Result<RestoreResult, BackupError>
where
    F: FnOnce() -> io::Result<()>,
{
    validate_layout_dirs(layout)?;
    let mut archive = open_verified_zip_reader(zip_path)?;
    let (manifest, scanned_entries) = scan_and_verify_manifest(&mut archive)?;

    let stage_dir = layout
        .tmp_dir
        .join(format!("restore_stage_{}", Uuid::new_v4()));
    fs::create_dir(&stage_dir)?;
    let _stage_guard = TempDirGuard::new(stage_dir.clone());

    let expected_by_path: BTreeMap<&str, &BackupManifestFile> = manifest
        .files
        .iter()
        .map(|f| (f.path.as_str(), f))
        .collect();

    let _expanded =
        extract_and_verify_payloads(&mut archive, &scanned_entries, &expected_by_path, &stage_dir)?;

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

    let rollback_dir = layout
        .tmp_dir
        .join(format!("pre_restore_rollback_{}", Uuid::new_v4()));
    fs::create_dir(&rollback_dir)?;
    let mut rollback_guard = TempDirGuard::new(rollback_dir.clone());

    snapshot_live_for_rollback(layout, &rollback_dir, manifest.includes_pdfs)?;

    if let Err(swap_err) = execute_live_swap(
        layout,
        &stage_dir,
        &staged_db_path,
        manifest.includes_pdfs,
        after_db_swap_fault,
    ) {
        if let Err(rb_err) = rollback_from_snapshot(&rollback_dir, layout, manifest.includes_pdfs) {
            rollback_guard.disarm();
            return Err(BackupError::SwapFailedRolledBack(format!(
                "{swap_err}; rollback also failed: {rb_err}"
            )));
        }
        return Err(BackupError::SwapFailedRolledBack(swap_err.to_string()));
    }

    let restored_pdfs = manifest
        .files
        .iter()
        .filter(|f| f.path.starts_with("library/books/"))
        .count();

    Ok(RestoreResult {
        schema_version: manifest.schema_version,
        restored_files: manifest.files.len(),
        restored_pdfs,
    })
}

pub(crate) struct VerifiedBackupCandidate {
    pub(crate) created_at: UtcInstant,
    pub(crate) created_at_utc: String,
    pub(crate) schema_version: i32,
    pub(crate) file_count: usize,
    pub(crate) includes_pdfs: bool,
    pub(crate) archive_bytes: u64,
    pub(crate) modified_nanos: u128,
    pub(crate) file_name: String,
    pub(crate) path: PathBuf,
    pub(crate) backup_kind: BackupKind,
}

pub(crate) fn scan_verified_backup_candidates(
    backups_dir: &Path,
) -> Result<Vec<VerifiedBackupCandidate>, BackupError> {
    match fs::symlink_metadata(backups_dir) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) {
                return Err(BackupError::Storage(StorageError::SymlinkDetected(
                    backups_dir.to_path_buf(),
                )));
            }
            if !md.is_dir() {
                return Err(BackupError::Storage(StorageError::ForbiddenRoot(format!(
                    "expected backups directory at {}",
                    backups_dir.display()
                ))));
            }
        }
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(BackupError::Io(err)),
    }

    let mut candidates = Vec::new();
    for entry_res in fs::read_dir(backups_dir)? {
        let entry = entry_res?;
        let path = entry.path();
        let md = fs::symlink_metadata(&path)?;
        if is_symlink_or_reparse(&md) || !md.is_file() {
            continue;
        }
        let Some(file_name_os) = path.file_name() else {
            continue;
        };
        let file_name = file_name_os.to_string_lossy().into_owned();
        if file_name.starts_with(".ash_tmp_")
            || file_name.starts_with(".tmp_")
            || !file_name.to_ascii_lowercase().ends_with(".zip")
        {
            continue;
        }
        let Ok(manifest) = inspect_backup_zip(&path) else {
            continue;
        };
        let Some(created_at) = parse_rfc3339_utc(&manifest.created_at_utc) else {
            continue;
        };
        let modified_nanos = md
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_nanos());
        let backup_kind = classify_display_backup_kind(backups_dir, &file_name, md.len());
        candidates.push(VerifiedBackupCandidate {
            created_at,
            created_at_utc: manifest.created_at_utc,
            schema_version: manifest.schema_version,
            file_count: manifest.files.len(),
            includes_pdfs: manifest.includes_pdfs,
            archive_bytes: md.len(),
            modified_nanos,
            file_name,
            path,
            backup_kind,
        });
    }

    candidates.sort_by(|a, b| {
        a.created_at
            .cmp(&b.created_at)
            .then_with(|| a.modified_nanos.cmp(&b.modified_nanos))
            .then_with(|| a.file_name.cmp(&b.file_name))
    });

    Ok(candidates)
}

/// Lists all verified `ASH_BACKUP_V1` `.zip` archives in `backups_dir`, sorted newest-first.
pub fn list_verified_backups(backups_dir: &Path) -> Result<Vec<BackupEntrySummary>, BackupError> {
    let mut candidates = scan_verified_backup_candidates(backups_dir)?;
    candidates.reverse();
    Ok(candidates
        .into_iter()
        .map(|c| BackupEntrySummary {
            file_name: c.file_name,
            archive_path: c.path,
            created_at_utc: c.created_at_utc,
            schema_version: c.schema_version,
            file_count: c.file_count,
            includes_pdfs: c.includes_pdfs,
            archive_bytes: c.archive_bytes,
            backup_kind: c.backup_kind,
        })
        .collect())
}

fn prune_verified_backups_with_count(
    backups_dir: &Path,
    keep_count: usize,
) -> Result<(usize, usize), BackupError> {
    let candidates = scan_verified_backup_candidates(backups_dir)?;
    let total = candidates.len();
    if total <= keep_count {
        return Ok((0, total));
    }

    let delete_count = total - keep_count;
    let mut deleted = 0usize;
    for candidate in candidates.into_iter().take(delete_count) {
        fs::remove_file(&candidate.path)?;
        deleted += 1;
    }

    Ok((deleted, total - deleted))
}

/// Retains the `keep_count` newest verified `ASH_BACKUP_V1` `.zip` archives in
/// `backups_dir` and deletes older verified `.zip` archives, leaving non-backup files
/// (such as `pre_migrate_*.sqlite`) untouched.
pub fn prune_verified_backups(backups_dir: &Path, keep_count: usize) -> Result<usize, BackupError> {
    prune_verified_backups_with_count(backups_dir, keep_count).map(|(deleted, _)| deleted)
}

/// Runs `ensure_daily_auto_backup` while holding a DB lock only during `snapshot_fn` (avoiding
/// blocking UI/study queries across backup folder scans, ZIP compression, and pruning).
pub fn ensure_daily_auto_backup_with_snapshot<F>(
    layout: &StorageLayout,
    now_epoch_ms: i64,
    keep_count: usize,
    snapshot_fn: F,
) -> Result<AutoBackupOutcome, BackupError>
where
    F: FnOnce(DailySnapshot<'_>) -> Result<i32, BackupError>,
{
    let empty_pins = HashSet::new();
    ensure_daily_auto_backup_with_snapshot_and_pins(
        layout,
        now_epoch_ms,
        keep_count,
        &empty_pins,
        snapshot_fn,
    )
}

/// Variant of `ensure_daily_auto_backup_with_snapshot` that respects pinned internal backup
/// filenames (skipping them during ownership-verified `Auto` retention without compensating
/// by deleting newer copies, `5.3.3`, `T07`, `T51`).
pub fn ensure_daily_auto_backup_with_snapshot_and_pins<F>(
    layout: &StorageLayout,
    now_epoch_ms: i64,
    keep_count: usize,
    protected_file_names: &HashSet<String>,
    snapshot_fn: F,
) -> Result<AutoBackupOutcome, BackupError>
where
    F: FnOnce(DailySnapshot<'_>) -> Result<i32, BackupError>,
{
    if now_epoch_ms < 0 {
        return Err(BackupError::InvalidArchive(
            "now_epoch_ms must be non-negative".into(),
        ));
    }

    let today_ymd = utc_date_ymd(now_epoch_ms);
    let existing_candidates = scan_verified_backup_candidates(&layout.backups_dir)?;
    // Same-day dedup checks both owned Auto receipts and historical legacy `ash_backup_auto_*`
    // files (without granting delete permission over legacy files, 5.3.2).
    if let Some(existing_today) = existing_candidates
        .iter()
        .rev()
        .find(|c| c.backup_kind == BackupKind::Auto && c.created_at.utc_date_ymd() == today_ymd)
    {
        return Ok(AutoBackupOutcome {
            created: false,
            backup: None,
            existing_today_path: Some(existing_today.path.clone()),
            pruned_count: 0,
            verified_count: existing_candidates.len(),
        });
    }

    validate_layout_dirs(layout)?;
    let now_rfc3339 = format_epoch_ms_utc(now_epoch_ms);
    let file_stamp = format_utc_file_stamp(now_epoch_ms);
    let file_name = format!(
        "{AUTO_BACKUP_PREFIX}{file_stamp}_{}.zip",
        Uuid::new_v4().simple()
    );
    let dest_zip = layout.backups_dir.join(&file_name);

    let dest_parent = ensure_safe_dest_parent(&dest_zip)?;
    check_existing_not_symlink(&dest_zip, false)?;
    let stage_dir = layout
        .tmp_dir
        .join(format!("backup_stage_{}", Uuid::new_v4()));
    fs::create_dir(&stage_dir)?;
    let _stage_guard = TempDirGuard::new(stage_dir.clone());
    let snap_db_path = stage_dir.join(DB_FILENAME);

    // Compress only the immutable snapshot. Keep the ZIP private until the
    // source, snapshot, connection settings and archive have all succeeded.
    let pending = std::thread::scope(|scope| -> Result<PendingBackup, BackupError> {
        let (ready, receiver) = std::sync::mpsc::channel();
        let package = std::thread::Builder::new()
            .name("ash-daily-zip".into())
            .spawn_scoped(scope, || {
                let version = receiver.into_iter().next().ok_or_else(|| {
                    BackupError::CorruptDatabase("snapshot unavailable".into())
                })?;
                prepare_backup_zip(
                    layout,
                    dest_parent,
                    &snap_db_path,
                    version,
                    &dest_zip,
                    BackupOptions {
                        include_pdfs: false,
                    },
                    &now_rfc3339,
                    true,
                )
            })?;
        let checked = snapshot_fn(DailySnapshot {
            path: &snap_db_path,
            ready,
        });
        let archive = package
            .join()
            .map_err(|_| BackupError::InvalidArchive("backup compression interrupted".into()))?;
        checked?;
        archive
    })?;
    let backup = pending.publish_exclusive()?;
    // Receipt failure only forfeits auto-prune ownership for this archive (5.3.1).
    let _ = write_managed_receipt(&layout.backups_dir, BackupKind::Auto, &backup, &now_rfc3339);

    let mut effective_protected = protected_file_names.clone();
    effective_protected.insert(file_name);
    let prune = prune_backups_by_kind(
        &layout.backups_dir,
        BackupKind::Auto,
        keep_count.max(1),
        &effective_protected,
    )?;

    Ok(AutoBackupOutcome {
        created: true,
        backup: Some(backup),
        existing_today_path: Some(dest_zip),
        pruned_count: prune.deleted_count,
        verified_count: prune.remaining_verified_count,
    })
}

/// Ensures one verified non-PDF backup exists for today's UTC date (`YYYY-MM-DD`) and retains
/// up to `keep_count` owned `Auto` backups in `layout.backups_dir`.
pub fn ensure_daily_auto_backup(
    conn: &Connection,
    layout: &StorageLayout,
    now_epoch_ms: i64,
    keep_count: usize,
) -> Result<AutoBackupOutcome, BackupError> {
    ensure_daily_auto_backup_with_snapshot(layout, now_epoch_ms, keep_count, |snap| {
        snapshot_database_for_backup(conn, snap)
    })
}

pub(crate) fn is_symlink_or_reparse(md: &fs::Metadata) -> bool {
    #[cfg(windows)]
    if (md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
        return true;
    }
    md.file_type().is_symlink()
}

pub(crate) fn check_existing_not_symlink(path: &Path, must_be_dir: bool) -> Result<(), BackupError> {
    match fs::symlink_metadata(path) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) {
                return Err(BackupError::Storage(StorageError::SymlinkDetected(
                    path.to_path_buf(),
                )));
            }
            if must_be_dir && !md.is_dir() {
                return Err(BackupError::Storage(StorageError::ForbiddenRoot(format!(
                    "expected directory at {}",
                    path.display()
                ))));
            }
            Ok(())
        }
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
        Err(err) => Err(BackupError::Io(err)),
    }
}

pub(crate) fn validate_layout_dirs(layout: &StorageLayout) -> Result<(), BackupError> {
    let dirs = [
        layout.root.as_path(),
        layout.db_dir.as_path(),
        layout.media_svg_dir.as_path(),
        layout.media_flashcards_dir.as_path(),
        layout.library_books_dir.as_path(),
        layout.tmp_dir.as_path(),
    ];
    for dir in dirs {
        check_existing_not_symlink(dir, true)?;
        let md = fs::symlink_metadata(dir)?;
        if !md.is_dir() {
            return Err(BackupError::Storage(StorageError::ForbiddenRoot(format!(
                "missing directory at {}",
                dir.display()
            ))));
        }
    }
    Ok(())
}

pub(crate) fn ensure_safe_dest_parent(dest_zip: &Path) -> Result<&Path, BackupError> {
    let parent = match dest_zip.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => {
            return Err(BackupError::Storage(StorageError::InvalidRelativePath(
                dest_zip.display().to_string(),
            )));
        }
    };

    check_existing_not_symlink(parent, true)?;
    fs::create_dir_all(parent)?;
    check_existing_not_symlink(parent, true)?;
    Ok(parent)
}

pub(crate) fn create_consistent_db_snapshot(
    conn: &Connection,
    snap_db_path: &Path,
    ready: Option<std::sync::mpsc::Sender<i32>>,
) -> Result<i32, BackupError> {
    let mut snap_conn = Connection::open(snap_db_path)?;
    if ready.is_some() {
        // This private, disposable copy is never reopened for recovery. Flush its
        // single file explicitly alongside compression, before publishing the ZIP.
        // The source database and manual backups keep their own durability settings.
        snap_conn.execute_batch("PRAGMA journal_mode=MEMORY; PRAGMA synchronous=OFF;")?;
    }
    {
        let backup = rusqlite::backup::Backup::new(conn, &mut snap_conn)?;
        // Keep backoff for a busy source without sleeping after each 100-page chunk.
        loop {
            use rusqlite::backup::StepResult;
            match backup.step(1024)? {
                StepResult::Done => break,
                StepResult::More => std::thread::yield_now(),
                _ => std::thread::sleep(Duration::from_millis(5)),
            }
        }
    }

    snap_conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA journal_mode = DELETE;
         PRAGMA wal_checkpoint(TRUNCATE);",
    )?;
    let schema_version: i32 =
        snap_conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if schema_version <= 0 {
        return Err(BackupError::CorruptDatabase(format!(
            "invalid schema user_version: {schema_version}"
        )));
    }
    if schema_version > CURRENT_SCHEMA_VERSION {
        return Err(BackupError::UnsupportedSchemaVersion(schema_version));
    }

    if let Some(ready) = ready {
        ready.send(schema_version).map_err(|_| {
            BackupError::InvalidArchive("backup worker unavailable".into())
        })?;
        snap_conn.execute_batch("PRAGMA mmap_size=134217728;")?;
        std::thread::scope(|scope| -> Result<(), BackupError> {
            let check = std::thread::Builder::new().name("ash-snapshot-check".into())
                .spawn_scoped(scope, move || -> Result<(), BackupError> {
                    OpenOptions::new().write(true).open(snap_db_path)?.sync_all()?;
                    verify_database_integrity(&snap_conn)?;
                    Ok(())
                })?;
            let live = verify_database_integrity(conn);
            let staged = check.join().map_err(|_| {
                BackupError::CorruptDatabase("snapshot integrity check interrupted".into())
            })?;
            live?;
            staged?;
            Ok(())
        })?;
    } else {
        verify_database_integrity(&snap_conn)?;
    }
    Ok(schema_version)
}

pub(crate) fn is_sqlite_sidecar_suffix(lower_name: &str) -> bool {
    lower_name.ends_with("-wal")
        || lower_name.ends_with("-shm")
        || lower_name.ends_with("-journal")
}

fn is_windows_reserved_name(segment: &str) -> bool {
    let stem = segment.split('.').next().unwrap_or(segment);
    let upper = stem.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

pub(crate) fn check_forbidden_path_syntax(
    raw_name: &str,
    allow_trailing_slash: bool,
) -> Result<(), BackupError> {
    let trimmed = if allow_trailing_slash {
        raw_name.trim_end_matches('/')
    } else {
        raw_name
    };
    let lower = trimmed.to_ascii_lowercase();

    if lower == "secrets"
        || lower.starts_with("secrets/")
        || is_sqlite_sidecar_suffix(&lower)
    {
        return Err(BackupError::ForbiddenEntry(raw_name.to_string()));
    }

    if raw_name.is_empty()
        || raw_name.len() > MAX_ENTRY_NAME_BYTES
        || raw_name.contains('\0')
        || raw_name.contains('\\')
        || raw_name.contains(':')
        || raw_name.starts_with('/')
        || (!allow_trailing_slash && raw_name.ends_with('/'))
        || trimmed.contains("//")
        || raw_name.chars().any(char::is_control)
    {
        return Err(BackupError::ForbiddenEntry(raw_name.to_string()));
    }

    for seg in trimmed.split('/') {
        if seg.is_empty()
            || seg == "."
            || seg == ".."
            || seg.ends_with(' ')
            || seg.ends_with('.')
            || is_windows_reserved_name(seg)
        {
            return Err(BackupError::ForbiddenEntry(raw_name.to_string()));
        }
    }

    Ok(())
}

pub(crate) fn classify_backup_entry_name(name: &str) -> Result<EntryKind, BackupError> {
    check_forbidden_path_syntax(name, false)?;
    validate_safe_rel_path(name).map_err(|_| BackupError::ForbiddenEntry(name.to_string()))?;

    if name == MANIFEST_ARCHIVE_PATH {
        Ok(EntryKind::Manifest)
    } else if name == DB_ARCHIVE_PATH {
        Ok(EntryKind::Database)
    } else if name.starts_with("media/svg/") {
        Ok(EntryKind::Svg)
    } else if name.starts_with("media/flashcards/") {
        Ok(EntryKind::Flashcard)
    } else if name.starts_with("library/books/") {
        Ok(EntryKind::PdfBook)
    } else {
        Err(BackupError::ForbiddenEntry(name.to_string()))
    }
}

fn collect_dir_files(
    dir: &Path,
    archive_prefix: &str,
    out: &mut Vec<(String, PathBuf)>,
) -> Result<(), BackupError> {
    let md = match fs::symlink_metadata(dir) {
        Ok(md) => md,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(BackupError::Io(err)),
    };
    if is_symlink_or_reparse(&md) || !md.is_dir() {
        return Ok(());
    }

    let mut entries: Vec<_> = fs::read_dir(dir)?.collect::<Result<Vec<_>, _>>()?;
    entries.sort_by_key(|e| e.file_name());

    for entry in entries {
        let path = entry.path();
        let entry_md = fs::symlink_metadata(&path)?;
        if is_symlink_or_reparse(&entry_md) {
            continue;
        }
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            return Err(BackupError::InvalidArchive(format!(
                "non-utf8 filename in {}",
                dir.display()
            )));
        };
        if name.starts_with(".ash_tmp_") || name.starts_with(".tmp_") {
            continue;
        }
        let archive_path = format!("{archive_prefix}/{name}");
        if entry_md.is_dir() {
            collect_dir_files(&path, &archive_path, out)?;
        } else if entry_md.is_file() {
            if is_sqlite_sidecar_suffix(&archive_path.to_ascii_lowercase()) {
                continue;
            }
            classify_backup_entry_name(&archive_path)?;
            out.push((archive_path, path));
        }
    }

    Ok(())
}

pub(crate) fn format_sha256(digest: &[u8]) -> String {
    let mut out = String::with_capacity(64);
    for byte in digest {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

pub(crate) fn stream_copy_and_hash<R: Read, W: Write>(
    reader: &mut R,
    writer: &mut W,
    buf: &mut [u8],
) -> Result<(u64, String), BackupError> {
    let mut hasher = Sha256::new();
    let mut total = 0u64;
    loop {
        let n = reader.read(buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        writer.write_all(&buf[..n])?;
        total = total
            .checked_add(n as u64)
            .ok_or_else(|| BackupError::InvalidArchive("byte count overflow".into()))?;
    }
    Ok((total, format_sha256(&hasher.finalize())))
}

/// Hash the exact bytes sent to DEFLATE while reusing two 256 KiB buffers and
/// keeping at most one filled block queued. Dropping both channel endpoints
/// before joining guarantees the producer cannot deadlock on read/write faults.
fn stream_daily_snapshot(
    mut reader: impl Read + Send,
    writer: &mut impl Write,
) -> Result<(u64, String), BackupError> {
    std::thread::scope(|scope| {
        let (data_tx, data_rx) = std::sync::mpsc::sync_channel::<(Vec<u8>, usize)>(1);
        let (free_tx, free_rx) = std::sync::mpsc::sync_channel::<Vec<u8>>(2);
        let _ = free_tx.send(vec![0u8; 4 * STREAM_BUFFER_BYTES]);
        let _ = free_tx.send(vec![0u8; 4 * STREAM_BUFFER_BYTES]);
        let hash = std::thread::Builder::new()
            .name("ash-snapshot-hash".into())
            .spawn_scoped(scope, move || -> io::Result<_> {
                let mut hasher = Sha256::new();
                let mut total = 0u64;
                while let Ok(mut block) = free_rx.recv() {
                    let n = reader.read(&mut block)?;
                    if n == 0 {
                        break;
                    }
                    hasher.update(&block[..n]);
                    total = total
                        .checked_add(n as u64)
                        .ok_or_else(|| io::Error::other("byte count overflow"))?;
                    if data_tx.send((block, n)).is_err() {
                        return Err(ErrorKind::BrokenPipe.into());
                    }
                }
                Ok((total, format_sha256(&hasher.finalize())))
            })?;
        let write_res: io::Result<()> = (|| {
            for (block, n) in &data_rx {
                writer.write_all(&block[..n])?;
                let _ = free_tx.send(block);
            }
            Ok(())
        })();
        drop(data_rx);
        drop(free_tx);
        let hash_res = hash
            .join()
            .map_err(|_| io::Error::other("snapshot hash interrupted"))?;
        write_res?;
        Ok(hash_res?)
    })
}

pub(crate) fn stream_file_sha256(path: &Path, buf: &mut [u8]) -> Result<(u64, String), BackupError> {
    let mut file = File::open(path)?;
    let mut sink = io::sink();
    stream_copy_and_hash(&mut file, &mut sink, buf)
}

pub(crate) fn map_zip_err(err: zip::result::ZipError) -> BackupError {
    match err {
        zip::result::ZipError::Io(io_err) => BackupError::Io(io_err),
        other => BackupError::InvalidArchive(other.to_string()),
    }
}

fn open_verified_zip_reader(zip_path: &Path) -> Result<ZipArchive<BufReader<File>>, BackupError> {
    let meta = fs::symlink_metadata(zip_path)?;
    if is_symlink_or_reparse(&meta) {
        return Err(BackupError::Storage(StorageError::SymlinkDetected(
            zip_path.to_path_buf(),
        )));
    }
    if !meta.is_file() {
        return Err(BackupError::InvalidArchive(format!(
            "backup archive is not a regular file: {}",
            zip_path.display()
        )));
    }
    if meta.len() < MIN_ARCHIVE_BYTES {
        return Err(BackupError::InvalidArchive(
            "backup archive smaller than minimum zip size".into(),
        ));
    }

    let file = File::open(zip_path)?;
    let handle_meta = file.metadata()?;
    if is_symlink_or_reparse(&handle_meta) || !handle_meta.is_file() {
        return Err(BackupError::InvalidArchive(
            "backup archive handle is not a regular file".into(),
        ));
    }

    ZipArchive::new(BufReader::new(file)).map_err(map_zip_err)
}

fn read_bounded_json_entry(
    archive: &mut ZipArchive<BufReader<File>>,
    index: usize,
    compressed_size: u64,
    declared_size: u64,
) -> Result<serde_json::Value, BackupError> {
    let ratio_cap = compressed_size
        .max(64)
        .saturating_mul(MAX_COMPRESSION_RATIO);
    let take_cap = MAX_MANIFEST_BYTES.min(ratio_cap);
    if declared_size == 0 || declared_size > take_cap {
        return Err(BackupError::InvalidArchive(
            "archive manifest entry exceeds size or compression limit".into(),
        ));
    }
    let mut entry = archive.by_index(index).map_err(map_zip_err)?;
    let mut bytes = Vec::with_capacity((declared_size.min(64 * 1024)) as usize);
    (&mut entry)
        .take(take_cap.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|err| match err.kind() {
            ErrorKind::InvalidData | ErrorKind::UnexpectedEof => {
                BackupError::InvalidArchive(format!("corrupt archive manifest: {err}"))
            }
            _ => BackupError::Io(err),
        })?;
    if (bytes.len() as u64) > take_cap || (bytes.len() as u64) != declared_size {
        return Err(BackupError::InvalidArchive(
            "archive manifest size mismatch".into(),
        ));
    }
    serde_json::from_slice(&bytes).map_err(BackupError::from)
}

pub(crate) fn scan_and_verify_manifest(
    archive: &mut ZipArchive<BufReader<File>>,
) -> Result<(BackupManifest, Vec<ScannedEntry>), BackupError> {
    if archive.is_empty() || archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(BackupError::InvalidArchive(format!(
            "invalid backup entry count: {}",
            archive.len()
        )));
    }

    struct RawMeta {
        index: usize,
        name: String,
        compressed_size: u64,
        declared_size: u64,
    }

    let mut seen_lower = HashSet::with_capacity(archive.len());
    let mut raw_entries = Vec::with_capacity(archive.len());
    let mut backup_manifest_meta: Option<(usize, u64, u64)> = None;
    let mut sync_manifest_meta: Option<(usize, u64, u64)> = None;
    let mut gmhs_manifest_meta: Option<(usize, u64, u64)> = None;
    let mut exact_names: HashSet<String> = HashSet::with_capacity(archive.len());

    for idx in 0..archive.len() {
        let entry = archive.by_index(idx).map_err(map_zip_err)?;
        let raw_name = entry.name_raw().to_vec();
        let name = std::str::from_utf8(&raw_name)
            .map_err(|_| BackupError::InvalidArchive("non-utf8 entry name in zip".into()))?;

        check_forbidden_path_syntax(name, entry.is_dir())?;
        if entry.is_symlink() {
            return Err(BackupError::ForbiddenEntry(name.to_string()));
        }
        if let Some(mode) = entry.unix_mode() {
            let file_type = mode >> 12;
            if file_type != 0 && file_type != 8 {
                return Err(BackupError::ForbiddenEntry(name.to_string()));
            }
        }
        if entry.is_dir() {
            return Err(BackupError::InvalidArchive(format!(
                "unexpected directory entry: {name}"
            )));
        }
        if entry.encrypted() {
            return Err(BackupError::InvalidArchive(format!(
                "encrypted entry is not supported: {name}"
            )));
        }
        if !matches!(
            entry.compression(),
            CompressionMethod::Stored | CompressionMethod::Deflated
        ) {
            return Err(BackupError::InvalidArchive(format!(
                "unsupported compression method for {name}"
            )));
        }
        if !seen_lower.insert(name.to_ascii_lowercase()) {
            return Err(BackupError::InvalidArchive(format!(
                "case-insensitive duplicate zip entry: {name}"
            )));
        }

        let compressed_size = entry.compressed_size();
        let declared_size = entry.size();
        if entry.compression() == CompressionMethod::Stored && declared_size != compressed_size {
            return Err(BackupError::InvalidArchive(format!(
                "stored entry size mismatch for {name}"
            )));
        }

        match name {
            MANIFEST_ARCHIVE_PATH => backup_manifest_meta = Some((idx, compressed_size, declared_size)),
            SYNC_MANIFEST_ARCHIVE_PATH => sync_manifest_meta = Some((idx, compressed_size, declared_size)),
            GMHS_MANIFEST_ARCHIVE_PATH => gmhs_manifest_meta = Some((idx, compressed_size, declared_size)),
            _ => {}
        }
        exact_names.insert(name.to_string());
        raw_entries.push(RawMeta {
            index: idx,
            name: name.to_string(),
            compressed_size,
            declared_size,
        });
    }

    let sig_count = usize::from(backup_manifest_meta.is_some())
        + usize::from(sync_manifest_meta.is_some())
        + usize::from(gmhs_manifest_meta.is_some());
    if sig_count > 1 {
        return Err(BackupError::InvalidArchive(
            "ambiguous archive containing mixed package manifests".into(),
        ));
    }

    if let Some((idx, comp, decl)) = sync_manifest_meta {
        let json = read_bounded_json_entry(archive, idx, comp, decl)?;
        if json.get("format").and_then(|v| v.as_str()) == Some("ASH_SYNC_V1") {
            return Err(BackupError::NotBackupSyncZip);
        }
        return Err(BackupError::InvalidArchive(
            "unrecognized sync-manifest.json format".into(),
        ));
    }

    if let Some((idx, comp, decl)) = gmhs_manifest_meta {
        let has_all_companions = GMHS_COMPANION_FILES
            .iter()
            .all(|required| exact_names.contains(*required));
        if has_all_companions {
            let json = read_bounded_json_entry(archive, idx, comp, decl)?;
            if json.get("format").and_then(|v| v.as_str()) == Some("GMHS_MASTER_QBANK_PACKAGE_V1")
            {
                return Err(BackupError::NotBackupQbankZip);
            }
        }
        return Err(BackupError::InvalidArchive(
            "unrecognized manifest.json package format".into(),
        ));
    }

    if backup_manifest_meta.is_none() {
        return Err(BackupError::InvalidArchive(
            "missing backup-manifest.json".into(),
        ));
    }

    let mut scanned = Vec::with_capacity(raw_entries.len());
    let mut manifest_idx = None;
    for raw in raw_entries {
        let kind = classify_backup_entry_name(&raw.name)?;
        if kind == EntryKind::Manifest {
            manifest_idx = Some(scanned.len());
        }
        scanned.push(ScannedEntry {
            index: raw.index,
            name: raw.name,
            kind,
            compressed_size: raw.compressed_size,
            declared_size: raw.declared_size,
        });
    }

    let manifest_entry_idx = manifest_idx
        .ok_or_else(|| BackupError::InvalidArchive("missing backup-manifest.json".into()))?;
    let manifest = read_manifest_entry(archive, &scanned[manifest_entry_idx])?;
    validate_manifest_against_entries(&manifest, &scanned)?;

    Ok((manifest, scanned))
}

pub(crate) fn entry_take_cap(scanned: &ScannedEntry, remaining_total: u64) -> u64 {
    let base_cap = scanned.kind.max_bytes().min(remaining_total);
    match scanned.kind {
        // Sparse zero-filled SQLite freelist pages and large PDFs legitimately compress >250:1;
        // they remain bounded by MAX_DB_BYTES / MAX_PDF_BYTES (2 GiB), MAX_TOTAL_EXPANDED_BYTES
        // (16 GiB), streaming 64 KiB extraction, declared size checks, and SHA-256 verification.
        EntryKind::Database | EntryKind::PdfBook => base_cap,
        EntryKind::Manifest | EntryKind::Svg | EntryKind::Flashcard => {
            let ratio_cap = scanned
                .compressed_size
                .max(64)
                .saturating_mul(MAX_COMPRESSION_RATIO);
            base_cap.min(ratio_cap)
        }
    }
}

fn read_manifest_entry(
    archive: &mut ZipArchive<BufReader<File>>,
    meta: &ScannedEntry,
) -> Result<BackupManifest, BackupError> {
    let take_cap = entry_take_cap(meta, MAX_MANIFEST_BYTES);
    if meta.declared_size == 0 || meta.declared_size > take_cap {
        return Err(BackupError::InvalidArchive(
            "backup-manifest.json exceeds size or compression limit".into(),
        ));
    }

    let mut entry = archive.by_index(meta.index).map_err(map_zip_err)?;
    let mut bytes = Vec::with_capacity((meta.declared_size.min(64 * 1024)) as usize);
    (&mut entry)
        .take(take_cap.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|err| match err.kind() {
            ErrorKind::InvalidData | ErrorKind::UnexpectedEof => {
                BackupError::InvalidArchive(format!("corrupt backup-manifest.json: {err}"))
            }
            _ => BackupError::Io(err),
        })?;

    if (bytes.len() as u64) > take_cap || (bytes.len() as u64) != meta.declared_size {
        return Err(BackupError::InvalidArchive(
            "backup-manifest.json size mismatch".into(),
        ));
    }

    let manifest: BackupManifest = serde_json::from_slice(&bytes)?;
    Ok(manifest)
}

fn validate_manifest_against_entries(
    manifest: &BackupManifest,
    scanned: &[ScannedEntry],
) -> Result<(), BackupError> {
    if manifest.format != BACKUP_FORMAT_V1 {
        return Err(BackupError::InvalidArchive(format!(
            "unsupported backup format '{}'",
            manifest.format
        )));
    }
    if manifest.schema_version <= 0 {
        return Err(BackupError::CorruptDatabase(format!(
            "invalid manifest schema version: {}",
            manifest.schema_version
        )));
    }
    if manifest.schema_version > CURRENT_SCHEMA_VERSION {
        return Err(BackupError::UnsupportedSchemaVersion(
            manifest.schema_version,
        ));
    }
    if parse_rfc3339_utc(&manifest.created_at_utc).is_none() {
        return Err(BackupError::InvalidArchive(
            "manifest created_at_utc must be a valid RFC3339 UTC or offset timestamp".into(),
        ));
    }

    let archive_paths: HashSet<&str> = scanned
        .iter()
        .filter(|e| e.kind != EntryKind::Manifest)
        .map(|e| e.name.as_str())
        .collect();

    let mut manifest_paths = HashSet::with_capacity(manifest.files.len());
    let mut manifest_lower = HashSet::with_capacity(manifest.files.len());
    let mut has_db = false;

    for file in &manifest.files {
        let kind = classify_backup_entry_name(&file.path)?;
        if kind == EntryKind::Manifest {
            return Err(BackupError::InvalidArchive(
                "manifest must not list backup-manifest.json".into(),
            ));
        }
        if kind == EntryKind::PdfBook && !manifest.includes_pdfs {
            return Err(BackupError::InvalidArchive(format!(
                "manifest marks includes_pdfs=false but lists {}",
                file.path
            )));
        }
        if kind == EntryKind::Database {
            has_db = true;
        }
        validate_sha256_hex(&file.sha256)
            .map_err(|e| BackupError::InvalidArchive(e.to_string()))?;

        if !manifest_lower.insert(file.path.to_ascii_lowercase()) {
            return Err(BackupError::InvalidArchive(format!(
                "duplicate manifest entry: {}",
                file.path
            )));
        }
        if !archive_paths.contains(file.path.as_str()) {
            return Err(BackupError::InvalidArchive(format!(
                "manifest entry missing from archive: {}",
                file.path
            )));
        }
        manifest_paths.insert(file.path.as_str());
    }

    if !has_db {
        return Err(BackupError::InvalidArchive(
            "manifest missing db/anesthesia.sqlite".into(),
        ));
    }
    if manifest_paths.len() != archive_paths.len() {
        return Err(BackupError::InvalidArchive(
            "archive contains unlisted entries".into(),
        ));
    }

    Ok(())
}

pub(crate) fn validate_entry_sizes_and_caps(
    manifest: &BackupManifest,
    scanned: &[ScannedEntry],
) -> Result<u64, BackupError> {
    let expected_by_path: BTreeMap<&str, &BackupManifestFile> = manifest
        .files
        .iter()
        .map(|f| (f.path.as_str(), f))
        .collect();
    let mut total_expanded = 0u64;
    for meta in scanned {
        if meta.kind == EntryKind::Manifest {
            continue;
        }
        let expected = expected_by_path.get(meta.name.as_str()).ok_or_else(|| {
            BackupError::InvalidArchive(format!("unlisted archive entry: {}", meta.name))
        })?;
        if meta.declared_size != expected.size_bytes {
            return Err(BackupError::InvalidArchive(format!(
                "manifest size mismatch for '{}'",
                meta.name
            )));
        }
        let remaining = MAX_TOTAL_EXPANDED_BYTES
            .checked_sub(total_expanded)
            .ok_or_else(|| BackupError::InvalidArchive("expanded archive overflow".into()))?;
        let take_cap = entry_take_cap(meta, remaining);
        if meta.declared_size > take_cap {
            return Err(BackupError::InvalidArchive(format!(
                "entry '{}' exceeds size or compression limit",
                meta.name
            )));
        }
        total_expanded = total_expanded
            .checked_add(meta.declared_size)
            .ok_or_else(|| BackupError::InvalidArchive("expanded archive overflow".into()))?;
        if total_expanded > MAX_TOTAL_EXPANDED_BYTES {
            return Err(BackupError::InvalidArchive(
                "expanded archive exceeds 16 GiB cap".into(),
            ));
        }
    }
    Ok(total_expanded)
}

pub(crate) fn extract_verified_entry_to_path(
    archive: &mut ZipArchive<BufReader<File>>,
    meta: &ScannedEntry,
    expected: &BackupManifestFile,
    dest_path: &Path,
    remaining_total: u64,
    buf: &mut [u8],
) -> Result<u64, BackupError> {
    let take_cap = entry_take_cap(meta, remaining_total);
    if meta.declared_size > take_cap {
        return Err(BackupError::InvalidArchive(format!(
            "entry '{}' exceeds size or compression limit",
            meta.name
        )));
    }
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)?;
    }

    let mut entry = archive.by_index(meta.index).map_err(map_zip_err)?;
    let (written_bytes, actual_sha256) = {
        let mut out_file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dest_path)?;
        let mut hasher = Sha256::new();
        let mut written = 0u64;
        let mut limited = (&mut entry).take(take_cap.saturating_add(1));

        loop {
            let n = limited.read(buf).map_err(|err| match err.kind() {
                ErrorKind::InvalidData | ErrorKind::UnexpectedEof => {
                    BackupError::InvalidArchive(format!(
                        "corrupt zip stream for '{}': {err}",
                        meta.name
                    ))
                }
                _ => BackupError::Io(err),
            })?;
            if n == 0 {
                break;
            }
            written = written
                .checked_add(n as u64)
                .ok_or_else(|| BackupError::InvalidArchive("entry size overflow".into()))?;
            if written > take_cap {
                return Err(BackupError::InvalidArchive(format!(
                    "entry '{}' exceeds decompression limit",
                    meta.name
                )));
            }
            hasher.update(&buf[..n]);
            out_file.write_all(&buf[..n])?;
        }
        out_file.sync_all()?;
        (written, format_sha256(&hasher.finalize()))
    };

    if written_bytes != meta.declared_size {
        return Err(BackupError::InvalidArchive(format!(
            "zip header size mismatch for '{}'",
            meta.name
        )));
    }
    if actual_sha256 != expected.sha256 {
        return Err(BackupError::DigestMismatch {
            path: meta.name.clone(),
        });
    }
    if written_bytes != expected.size_bytes {
        return Err(BackupError::InvalidArchive(format!(
            "manifest size mismatch for '{}'",
            meta.name
        )));
    }
    Ok(written_bytes)
}

pub(crate) fn extract_and_verify_payloads(
    archive: &mut ZipArchive<BufReader<File>>,
    scanned: &[ScannedEntry],
    expected_by_path: &BTreeMap<&str, &BackupManifestFile>,
    stage_dir: &Path,
) -> Result<u64, BackupError> {
    let mut total_expanded = 0u64;
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];

    for meta in scanned {
        if meta.kind == EntryKind::Manifest {
            continue;
        }
        let expected = expected_by_path.get(meta.name.as_str()).ok_or_else(|| {
            BackupError::InvalidArchive(format!("unlisted archive entry: {}", meta.name))
        })?;
        let remaining = MAX_TOTAL_EXPANDED_BYTES.saturating_sub(total_expanded);
        let rel_path = validate_safe_rel_path(&meta.name)?;
        let dest_path = stage_dir.join(rel_path);
        let written_bytes =
            extract_verified_entry_to_path(archive, meta, expected, &dest_path, remaining, &mut buf)?;
        total_expanded = total_expanded
            .checked_add(written_bytes)
            .ok_or_else(|| BackupError::InvalidArchive("expanded archive overflow".into()))?;
    }

    Ok(total_expanded)
}

pub(crate) fn stream_copy_file(src: &Path, dst: &Path, buf: &mut [u8]) -> Result<(), BackupError> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut src_file = File::open(src)?;
    let mut dst_file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dst)?;
    loop {
        let n = src_file.read(buf)?;
        if n == 0 {
            break;
        }
        dst_file.write_all(&buf[..n])?;
    }
    dst_file.sync_all()?;
    Ok(())
}

fn copy_dir_tree(src_dir: &Path, dst_dir: &Path, buf: &mut [u8]) -> Result<(), BackupError> {
    fs::create_dir_all(dst_dir)?;
    let md = match fs::symlink_metadata(src_dir) {
        Ok(md) => md,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(BackupError::Io(err)),
    };
    if is_symlink_or_reparse(&md) || !md.is_dir() {
        return Ok(());
    }

    for entry_res in fs::read_dir(src_dir)? {
        let entry = entry_res?;
        let src_path = entry.path();
        let entry_md = fs::symlink_metadata(&src_path)?;
        if is_symlink_or_reparse(&entry_md) {
            continue;
        }
        let dst_path = dst_dir.join(entry.file_name());
        if entry_md.is_dir() {
            copy_dir_tree(&src_path, &dst_path, buf)?;
        } else if entry_md.is_file() {
            stream_copy_file(&src_path, &dst_path, buf)?;
        }
    }
    Ok(())
}

pub(crate) fn clear_dir_contents(dir: &Path) -> Result<(), BackupError> {
    let md = match fs::symlink_metadata(dir) {
        Ok(md) => md,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(BackupError::Io(err)),
    };
    if is_symlink_or_reparse(&md) {
        return Err(BackupError::Storage(StorageError::SymlinkDetected(
            dir.to_path_buf(),
        )));
    }
    if !md.is_dir() {
        return Err(BackupError::Storage(StorageError::ForbiddenRoot(format!(
            "expected directory at {}",
            dir.display()
        ))));
    }

    for entry_res in fs::read_dir(dir)? {
        let entry = entry_res?;
        let path = entry.path();
        let entry_md = fs::symlink_metadata(&path)?;
        if is_symlink_or_reparse(&entry_md) {
            if entry_md.is_dir() {
                fs::remove_dir(&path)?;
            } else {
                fs::remove_file(&path)?;
            }
        } else if entry_md.is_dir() {
            fs::remove_dir_all(&path)?;
        } else {
            fs::remove_file(&path)?;
        }
    }
    Ok(())
}

pub(crate) fn sync_dir_contents(
    src_dir: &Path,
    dst_dir: &Path,
    move_files: bool,
) -> Result<(), BackupError> {
    clear_dir_contents(dst_dir)?;
    let src_md = match fs::symlink_metadata(src_dir) {
        Ok(md) => md,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(BackupError::Io(err)),
    };
    if !src_md.is_dir() {
        return Ok(());
    }

    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
    install_dir_tree(src_dir, dst_dir, move_files, &mut buf)
}

fn install_dir_tree(
    src_dir: &Path,
    dst_dir: &Path,
    move_files: bool,
    buf: &mut [u8],
) -> Result<(), BackupError> {
    fs::create_dir_all(dst_dir)?;
    for entry_res in fs::read_dir(src_dir)? {
        let entry = entry_res?;
        let src_path = entry.path();
        let entry_md = fs::symlink_metadata(&src_path)?;
        if is_symlink_or_reparse(&entry_md) {
            continue;
        }
        let dst_path = dst_dir.join(entry.file_name());
        if entry_md.is_dir() {
            install_dir_tree(&src_path, &dst_path, move_files, buf)?;
        } else if entry_md.is_file() {
            if move_files {
                if fs::rename(&src_path, &dst_path).is_err() {
                    stream_copy_file(&src_path, &dst_path, buf)?;
                    let _ = fs::remove_file(&src_path);
                }
            } else {
                stream_copy_file(&src_path, &dst_path, buf)?;
            }
        }
    }
    Ok(())
}

fn snapshot_live_for_rollback(
    layout: &StorageLayout,
    rollback_dir: &Path,
    include_pdfs: bool,
) -> Result<(), BackupError> {
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
    let rb_db_dir = rollback_dir.join("db");
    fs::create_dir_all(&rb_db_dir)?;

    for sidecar in SQLITE_SIDECARS {
        let live_path = layout.db_dir.join(sidecar);
        match fs::symlink_metadata(&live_path) {
            Ok(md) => {
                if is_symlink_or_reparse(&md) {
                    return Err(BackupError::Storage(StorageError::SymlinkDetected(
                        live_path,
                    )));
                }
                if md.is_file() {
                    stream_copy_file(&live_path, &rb_db_dir.join(sidecar), &mut buf)?;
                }
            }
            Err(err) if err.kind() == ErrorKind::NotFound => {}
            Err(err) => return Err(BackupError::Io(err)),
        }
    }

    copy_dir_tree(
        &layout.media_svg_dir,
        &rollback_dir.join("media").join("svg"),
        &mut buf,
    )?;
    copy_dir_tree(
        &layout.media_flashcards_dir,
        &rollback_dir.join("media").join("flashcards"),
        &mut buf,
    )?;
    if include_pdfs {
        copy_dir_tree(
            &layout.library_books_dir,
            &rollback_dir.join("library").join("books"),
            &mut buf,
        )?;
    }

    Ok(())
}

pub(crate) fn remove_file_if_exists(path: &Path) -> Result<(), BackupError> {
    match fs::symlink_metadata(path) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) {
                return Err(BackupError::Storage(StorageError::SymlinkDetected(
                    path.to_path_buf(),
                )));
            }
            fs::remove_file(path)?;
            Ok(())
        }
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
        Err(err) => Err(BackupError::Io(err)),
    }
}

pub(crate) fn install_db_file(src_db: &Path, dst_db: &Path) -> Result<(), BackupError> {
    check_existing_not_symlink(dst_db, false)?;
    if fs::rename(src_db, dst_db).is_ok() {
        return Ok(());
    }
    let parent = dst_db.parent().ok_or_else(|| {
        BackupError::Storage(StorageError::InvalidRelativePath(
            dst_db.display().to_string(),
        ))
    })?;
    let tmp_db = parent.join(format!(".ash_tmp_{}.sqlite", Uuid::new_v4()));
    let mut tmp_guard = TempFileGuard::new(tmp_db.clone());
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
    stream_copy_file(src_db, &tmp_db, &mut buf)?;
    fs::rename(&tmp_db, dst_db)?;
    tmp_guard.disarm();
    Ok(())
}

fn execute_live_swap<F>(
    layout: &StorageLayout,
    stage_dir: &Path,
    staged_db_path: &Path,
    include_pdfs: bool,
    after_db_swap_fault: F,
) -> Result<(), BackupError>
where
    F: FnOnce() -> io::Result<()>,
{
    for sidecar in &SQLITE_SIDECARS[1..] {
        remove_file_if_exists(&layout.db_dir.join(sidecar))?;
    }

    let live_db_path = layout.db_dir.join(DB_FILENAME);
    install_db_file(staged_db_path, &live_db_path)?;

    after_db_swap_fault()?;

    sync_dir_contents(
        &stage_dir.join("media").join("svg"),
        &layout.media_svg_dir,
        true,
    )?;
    sync_dir_contents(
        &stage_dir.join("media").join("flashcards"),
        &layout.media_flashcards_dir,
        true,
    )?;
    if include_pdfs {
        sync_dir_contents(
            &stage_dir.join("library").join("books"),
            &layout.library_books_dir,
            true,
        )?;
    }

    Ok(())
}

fn rollback_from_snapshot(
    rollback_dir: &Path,
    layout: &StorageLayout,
    include_pdfs: bool,
) -> Result<(), BackupError> {
    for sidecar in SQLITE_SIDECARS {
        remove_file_if_exists(&layout.db_dir.join(sidecar))?;
    }

    let rb_db_dir = rollback_dir.join("db");
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
    for sidecar in SQLITE_SIDECARS {
        let src = rb_db_dir.join(sidecar);
        if src.is_file() {
            stream_copy_file(&src, &layout.db_dir.join(sidecar), &mut buf)?;
        }
    }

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
    if include_pdfs {
        sync_dir_contents(
            &rollback_dir.join("library").join("books"),
            &layout.library_books_dir,
            false,
        )?;
    }

    Ok(())
}

#[cfg(test)]
mod daily_stream_tests {
    use super::*;

    #[test]
    fn short_reads_and_final_partial_block_preserve_the_exact_digest() {
        let bytes = (0..=254).cycle().take(1_234_567).collect::<Vec<u8>>();
        let (a, b) = bytes.split_at(17);
        let mut copy = Vec::new();
        let (n, digest) = stream_daily_snapshot(a.chain(b), &mut copy).unwrap();
        assert_eq!(copy, bytes);
        assert_eq!(n, bytes.len() as u64);
        assert_eq!(digest, format_sha256(&Sha256::digest(&bytes)));
    }

    #[test]
    fn interrupted_input_and_failed_writer_cannot_publish_a_partial_stream() {
        struct Failed;
        impl Read for Failed {
            fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
                Err(ErrorKind::UnexpectedEof.into())
            }
        }
        let input = io::repeat(42).take(500_000).chain(Failed);
        let failure = stream_daily_snapshot(input, &mut io::sink()).unwrap_err();
        assert!(matches!(failure, BackupError::Io(e) if e.kind() == ErrorKind::UnexpectedEof));
        let failure = stream_daily_snapshot(io::repeat(42), &mut &mut [0u8; 7][..]).unwrap_err();
        assert!(matches!(failure, BackupError::Io(e) if e.kind() == ErrorKind::WriteZero));
    }
}
