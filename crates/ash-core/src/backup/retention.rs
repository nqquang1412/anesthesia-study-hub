use std::collections::{BTreeMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{self, BufReader, ErrorKind, Read};
use std::path::{Component, Path, PathBuf};

use ash_storage::{StorageError, StorageLayout};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use zip::ZipArchive;

use crate::backup::recovery::{
    CommitPendingMarker, RECOVERY_RESERVE_BYTES, atomic_write_synced_file,
    open_single_handle_readonly, remove_file_and_sync_dir, sync_dir_if_supported,
};
use crate::backup::service::{
    DB_ARCHIVE_PATH, DB_FILENAME, EntryKind, MAX_TOTAL_EXPANDED_BYTES, SQLITE_SIDECARS,
    STREAM_BUFFER_BYTES, TempDirGuard, check_existing_not_symlink, classify_backup_entry_name,
    create_consistent_db_snapshot, ensure_safe_dest_parent, entry_take_cap, format_sha256,
    is_sqlite_sidecar_suffix, is_symlink_or_reparse, map_zip_err, prepare_backup_zip_with_entries,
    scan_and_verify_manifest, scan_verified_backup_candidates, stream_file_sha256,
    validate_layout_dirs,
};
use crate::backup::sqlite_verify::verify_staged_sqlite_file;
use crate::backup::{BackupError, BackupKind, BackupManifest, BackupOptions, BackupResult};
use crate::time::{format_epoch_ms_utc, format_utc_file_stamp};

pub const AUTO_BACKUP_PREFIX: &str = "ash_backup_auto_";
pub const PRE_RESTORE_BACKUP_PREFIX: &str = "ash_backup_pre_restore_";
pub const MANAGED_RECEIPTS_DIR_NAME: &str = ".managed";
pub const AUTO_BACKUP_KEEP_COUNT: usize = 7;
pub const PRE_RESTORE_BACKUP_KEEP_COUNT: usize = 3;

pub const ALLOCATION_UNIT_BYTES: u64 = 4096;
pub const DIR_ENTRY_OVERHEAD_BYTES: u64 = 4096;
pub const MIN_ZIP_OVERHEAD_BYTES: u64 = 16 * 1024 * 1024;
pub const SQLITE_SCRATCH_OVERHEAD_BYTES: u64 = 16 * 1024 * 1024;
pub const MARKER_METADATA_OVERHEAD_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedBackupReceipt {
    pub version: u32,
    pub kind: BackupKind,
    pub file_name: String,
    pub sha256: String,
    pub archive_bytes: u64,
    pub created_at_utc: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PruneOutcome {
    pub deleted_count: usize,
    pub remaining_verified_count: usize,
    pub skipped_pinned_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreRestoreBackupOutcome {
    pub backup: BackupResult,
    pub receipt_written: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct LiveDiskFootprint {
    pub db_bytes: u64,
    pub sidecars_bytes: u64,
    pub media_bytes: u64,
    pub media_file_count: usize,
    pub media_path_bytes: u64,
    pub pdf_bytes: u64,
    pub pdf_file_count: usize,
    pub pdf_path_bytes: u64,
}

impl LiveDiskFootprint {
    pub fn safety_raw_bytes(&self, include_pdfs: bool) -> Option<u64> {
        let base = self.db_bytes.checked_add(self.media_bytes)?;
        if include_pdfs {
            base.checked_add(self.pdf_bytes)
        } else {
            Some(base)
        }
    }

    pub fn safety_file_count(&self, include_pdfs: bool) -> usize {
        let base = 1usize.saturating_add(self.media_file_count);
        if include_pdfs {
            base.saturating_add(self.pdf_file_count)
        } else {
            base
        }
    }

    pub fn safety_path_bytes(&self, include_pdfs: bool) -> Option<u64> {
        let base = (DB_ARCHIVE_PATH.len() as u64).checked_add(self.media_path_bytes)?;
        if include_pdfs {
            base.checked_add(self.pdf_path_bytes)
        } else {
            Some(base)
        }
    }

    pub fn scoped_rollback_bytes(&self, include_pdfs: bool) -> Option<u64> {
        let base = self
            .db_bytes
            .checked_add(self.sidecars_bytes)?
            .checked_add(self.media_bytes)?;
        if include_pdfs {
            base.checked_add(self.pdf_bytes)
        } else {
            Some(base)
        }
    }

    pub fn scoped_file_count(&self, include_pdfs: bool) -> usize {
        let base = 4usize.saturating_add(self.media_file_count);
        if include_pdfs {
            base.saturating_add(self.pdf_file_count)
        } else {
            base
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RestoreDiskPhaseInput {
    pub staged_expanded_bytes: u64,
    pub staged_file_count: usize,
    pub staged_db_bytes: u64,
    pub staged_non_db_bytes: u64,
    pub needs_pre_restore_zip: bool,
    pub pre_restore_include_pdfs: bool,
    pub restore_includes_pdfs: bool,
    pub rescue_mode: bool,
    pub live_footprint: LiveDiskFootprint,
    /// Set `true` only if an uncleaned verification DB scratch co-exists with swap/rollback work.
    pub verify_scratch_overlaps_work: bool,
    /// Set `true` only if the online DB snapshot and safety-ZIP verify DB overlap on disk.
    pub safety_db_overlaps_verify: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RestoreDiskBudget {
    pub s_bytes: u64,
    pub z_bytes: u64,
    pub p_bytes: u64,
    pub r_bytes: u64,
    pub v_bytes: u64,
    pub w_bytes: u64,
    pub h_bytes: u64,
    pub phase_b_before_staging: u64,
    pub phase_c_before_safety_zip: u64,
    pub phase_d_before_snapshot: u64,
    pub rollback_on_disk: u64,
}

/// Returns `true` if `file_name` (case-insensitive) uses an app-reserved managed backup prefix
/// or the internal `.managed` receipts directory name (`5.3`, `5.8`, `T51`).
pub fn is_reserved_managed_backup_name(file_name: &str) -> bool {
    let lower = file_name.to_ascii_lowercase();
    lower.starts_with(AUTO_BACKUP_PREFIX)
        || lower.starts_with(PRE_RESTORE_BACKUP_PREFIX)
        || lower == MANAGED_RECEIPTS_DIR_NAME
}

/// Normalizes lexical `.` and `..` components without touching the filesystem.
fn lexical_normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if !out.pop() {
                    out.push(comp);
                }
            }
            other => out.push(other),
        }
    }
    out
}

pub fn canonical_or_lexical(path: &Path) -> PathBuf {
    let norm = lexical_normalize(path);
    if let Ok(canon) = fs::canonicalize(&norm) {
        return canon;
    }
    // Walk up to the deepest existing ancestor and canonicalize it so Windows `\\?\` verbatim
    // prefixes and 8.3 short paths match even when leaf subdirs (like `.managed`) don't exist yet.
    let mut missing_tail = Vec::new();
    let mut cursor = norm.as_path();
    while let Some(name) = cursor.file_name() {
        missing_tail.push(name.to_os_string());
        let Some(parent) = cursor.parent() else {
            return norm;
        };
        if let Ok(mut canon) = fs::canonicalize(parent) {
            for seg in missing_tail.into_iter().rev() {
                canon.push(seg);
            }
            return canon;
        }
        cursor = parent;
    }
    norm
}

pub fn paths_equal_platform(a: &Path, b: &Path) -> bool {
    #[cfg(windows)]
    {
        a.to_string_lossy()
            .eq_ignore_ascii_case(&b.to_string_lossy())
    }
    #[cfg(not(windows))]
    {
        a == b
    }
}

pub fn path_starts_with_platform(path: &Path, base: &Path) -> bool {
    let mut p_iter = path.components();
    for b_comp in base.components() {
        let Some(p_comp) = p_iter.next() else {
            return false;
        };
        #[cfg(windows)]
        {
            if !p_comp
                .as_os_str()
                .to_string_lossy()
                .eq_ignore_ascii_case(&b_comp.as_os_str().to_string_lossy())
            {
                return false;
            }
        }
        #[cfg(not(windows))]
        {
            if p_comp != b_comp {
                return false;
            }
        }
    }
    true
}

/// Rejects Manual backup/export paths targeting `backups/.managed/**` or reserved
/// `ash_backup_auto_*` / `ash_backup_pre_restore_*` names inside `backups_dir` (including
/// case variations and equivalent relative/canonical paths, `5.3`, `5.8`, `T51`).
pub fn validate_manual_backup_destination(
    backups_dir: &Path,
    dest_zip: &Path,
) -> Result<(), BackupError> {
    let backups_norm = canonical_or_lexical(backups_dir);
    let dest_parent = dest_zip
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| BackupError::ReservedBackupName("missing destination directory".into()))?;
    let parent_norm = canonical_or_lexical(dest_parent);

    let managed_norm = backups_norm.join(MANAGED_RECEIPTS_DIR_NAME);
    if path_starts_with_platform(&parent_norm, &managed_norm) {
        return Err(BackupError::ReservedBackupName(
            "backups/.managed is reserved for internal ownership receipts".into(),
        ));
    }

    let file_name = dest_zip
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| BackupError::ReservedBackupName("non-utf8 backup filename".into()))?;

    let dest_norm = parent_norm.join(file_name);
    if paths_equal_platform(&dest_norm, &managed_norm) {
        return Err(BackupError::ReservedBackupName(
            "backups/.managed is reserved".into(),
        ));
    }

    if (paths_equal_platform(&parent_norm, &backups_norm)
        || path_starts_with_platform(&parent_norm, &backups_norm))
        && is_reserved_managed_backup_name(file_name)
    {
        return Err(BackupError::ReservedBackupName(file_name.to_string()));
    }

    Ok(())
}

pub(crate) fn managed_receipts_dir(backups_dir: &Path) -> PathBuf {
    backups_dir.join(MANAGED_RECEIPTS_DIR_NAME)
}

pub(crate) fn managed_receipt_path(backups_dir: &Path, zip_file_name: &str) -> PathBuf {
    managed_receipts_dir(backups_dir).join(format!("{zip_file_name}.json"))
}

/// Atomically writes a signed ownership receipt in `backups/.managed/<file_name>.json`
/// without mutating `backup-manifest.json` (`5.3.1`).
pub fn write_managed_receipt(
    backups_dir: &Path,
    kind: BackupKind,
    result: &BackupResult,
    created_at_utc: &str,
) -> Result<(), BackupError> {
    if kind == BackupKind::Manual {
        return Err(BackupError::ReservedBackupName(
            "manual backups must not receive managed auto-prune receipts".into(),
        ));
    }
    let file_name = result
        .archive_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| BackupError::InvalidArchive("invalid managed backup filename".into()))?;
    if file_name.contains('/') || file_name.contains('\\') || file_name.is_empty() {
        return Err(BackupError::InvalidArchive(
            "managed receipt filename must be single-segment".into(),
        ));
    }

    let receipts_dir = managed_receipts_dir(backups_dir);
    check_existing_not_symlink(&receipts_dir, true)?;
    fs::create_dir_all(&receipts_dir)?;
    check_existing_not_symlink(&receipts_dir, true)?;

    let receipt = ManagedBackupReceipt {
        version: 1,
        kind,
        file_name: file_name.to_string(),
        sha256: result.archive_sha256.clone(),
        archive_bytes: result.archive_bytes,
        created_at_utc: created_at_utc.to_string(),
    };
    let bytes = serde_json::to_vec_pretty(&receipt)?;
    let receipt_file_name = format!("{file_name}.json");
    atomic_write_synced_file(&receipts_dir, &receipt_file_name, &bytes)?;
    Ok(())
}

/// Reads and validates the structure of `backups/.managed/<file_name>.json` if present.
/// Does NOT hash the `.zip` itself (callers authorizing deletion MUST verify actual ZIP SHA-256).
pub fn read_managed_receipt(
    backups_dir: &Path,
    file_name: &str,
) -> Result<Option<ManagedBackupReceipt>, BackupError> {
    if file_name.is_empty() || file_name.contains('/') || file_name.contains('\\') {
        return Ok(None);
    }
    let receipts_dir = managed_receipts_dir(backups_dir);
    match fs::symlink_metadata(&receipts_dir) {
        Ok(md) if !is_symlink_or_reparse(&md) && md.is_dir() => {}
        Ok(_) => return Ok(None),
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(BackupError::Io(err)),
    }

    let path = managed_receipt_path(backups_dir, file_name);
    let md = match fs::symlink_metadata(&path) {
        Ok(md) => md,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(BackupError::Io(err)),
    };
    if is_symlink_or_reparse(&md) || !md.is_file() || md.len() > 64 * 1024 {
        return Ok(None);
    }
    let raw = fs::read(&path)?;
    let Ok(receipt) = serde_json::from_slice::<ManagedBackupReceipt>(&raw) else {
        return Ok(None);
    };
    if receipt.version != 1
        || receipt.kind == BackupKind::Manual
        || receipt.file_name != file_name
        || receipt.sha256.len() != 64
        || !receipt
            .sha256
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Ok(None);
    }
    Ok(Some(receipt))
}

/// Determines display `BackupKind` for `BackupEntrySummary`.
/// Display classification NEVER grants deletion ownership on its own (`5.3.2`).
pub(crate) fn classify_display_backup_kind(
    backups_dir: &Path,
    file_name: &str,
    archive_bytes: u64,
) -> BackupKind {
    if let Ok(Some(receipt)) = read_managed_receipt(backups_dir, file_name)
        && receipt.archive_bytes == archive_bytes
    {
        return receipt.kind;
    }
    let lower = file_name.to_ascii_lowercase();
    if lower.starts_with(AUTO_BACKUP_PREFIX) {
        BackupKind::Auto
    } else if lower.starts_with(PRE_RESTORE_BACKUP_PREFIX) {
        BackupKind::PreRestore
    } else {
        BackupKind::Manual
    }
}

/// Ownership-verified per-kind retention (`5.3.2`, `5.3.3`, `T07`, `T28`, `T51`).
///
/// Rules enforced:
/// 1. `BackupKind::Manual` is NEVER auto-pruned.
/// 2. Only verified `ASH_BACKUP_V1` ZIPs inside `backups_dir` that have a valid `.managed/`
///    receipt of `kind` AND whose actual on-disk SHA-256 matches `receipt.sha256` are eligible.
///    Legacy unreceipted files and post-publish modified files are NEVER deleted.
/// 3. Candidates in `protected_file_names` (pinned restore source or freshly created safety backup
///    against clock rollback) are skipped if they fall into the oldest excess slice, WITHOUT
///    deleting newer backups to compensate.
pub fn prune_backups_by_kind(
    backups_dir: &Path,
    kind: BackupKind,
    keep_count: usize,
    protected_file_names: &HashSet<String>,
) -> Result<PruneOutcome, BackupError> {
    let all_candidates = scan_verified_backup_candidates(backups_dir)?;
    let total_verified = all_candidates.len();
    if kind == BackupKind::Manual {
        return Ok(PruneOutcome {
            deleted_count: 0,
            remaining_verified_count: total_verified,
            skipped_pinned_count: 0,
        });
    }

    let protected_lower: HashSet<String> = protected_file_names
        .iter()
        .map(|s| s.to_ascii_lowercase())
        .collect();

    let mut owned = Vec::new();
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
    for candidate in all_candidates {
        let Some(receipt) = read_managed_receipt(backups_dir, &candidate.file_name)? else {
            continue;
        };
        if receipt.kind != kind || receipt.archive_bytes != candidate.archive_bytes {
            continue;
        }
        let Ok((actual_bytes, actual_sha)) = stream_file_sha256(&candidate.path, &mut buf) else {
            continue;
        };
        if actual_bytes == receipt.archive_bytes && actual_sha == receipt.sha256 {
            owned.push(candidate);
        }
    }

    if owned.len() <= keep_count {
        return Ok(PruneOutcome {
            deleted_count: 0,
            remaining_verified_count: total_verified,
            skipped_pinned_count: 0,
        });
    }

    let excess_count = owned.len() - keep_count;
    let mut deleted = 0usize;
    let mut skipped_pinned = 0usize;

    for candidate in owned.into_iter().take(excess_count) {
        if protected_file_names.contains(&candidate.file_name)
            || protected_lower.contains(&candidate.file_name.to_ascii_lowercase())
        {
            skipped_pinned += 1;
            continue;
        }
        check_existing_not_symlink(&candidate.path, false)?;
        remove_file_and_sync_dir(&candidate.path)?;
        let receipt_path = managed_receipt_path(backups_dir, &candidate.file_name);
        let _ = fs::remove_file(receipt_path);
        deleted += 1;
    }

    Ok(PruneOutcome {
        deleted_count: deleted,
        remaining_verified_count: total_verified.saturating_sub(deleted),
        skipped_pinned_count: skipped_pinned,
    })
}

fn collect_tree_strict(
    dir: &Path,
    archive_prefix: &str,
    out: &mut Vec<(String, PathBuf)>,
) -> Result<(), BackupError> {
    let md = match fs::symlink_metadata(dir) {
        Ok(md) => md,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(BackupError::PreRestoreBackupFailed(err.to_string())),
    };
    if is_symlink_or_reparse(&md) || !md.is_dir() {
        return Err(BackupError::PreRestoreBackupFailed(format!(
            "asset root is not a real directory: {archive_prefix}"
        )));
    }

    let mut entries: Vec<_> = fs::read_dir(dir)
        .map_err(|e| BackupError::PreRestoreBackupFailed(e.to_string()))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| BackupError::PreRestoreBackupFailed(e.to_string()))?;
    entries.sort_by_key(|e| e.file_name());

    for entry in entries {
        let path = entry.path();
        let entry_md = fs::symlink_metadata(&path)
            .map_err(|e| BackupError::PreRestoreBackupFailed(e.to_string()))?;
        if is_symlink_or_reparse(&entry_md) {
            return Err(BackupError::PreRestoreBackupFailed(format!(
                "unrepresentable symlink/reparse asset under {archive_prefix}"
            )));
        }
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            return Err(BackupError::PreRestoreBackupFailed(format!(
                "non-utf8 asset filename under {archive_prefix}"
            )));
        };
        if name.starts_with(".ash_tmp_") || name.starts_with(".tmp_") {
            continue;
        }
        let archive_path = format!("{archive_prefix}/{name}");
        if entry_md.is_dir() {
            collect_tree_strict(&path, &archive_path, out)?;
        } else if entry_md.is_file() {
            if is_sqlite_sidecar_suffix(&archive_path.to_ascii_lowercase()) {
                return Err(BackupError::PreRestoreBackupFailed(format!(
                    "unrepresentable sidecar-named file under {archive_prefix}"
                )));
            }
            classify_backup_entry_name(&archive_path).map_err(|e| {
                BackupError::PreRestoreBackupFailed(format!(
                    "asset '{archive_path}' cannot be represented in ASH_BACKUP_V1: {e}"
                ))
            })?;
            out.push((archive_path, path));
        } else {
            return Err(BackupError::PreRestoreBackupFailed(format!(
                "special non-regular file under {archive_prefix}"
            )));
        }
    }
    Ok(())
}

/// Strictly enumerates every live asset (including physical orphan PDFs when `include_pdfs` is
/// `true`) that must be preserved in a `pre_restore` safety ZIP. Fails closed if any asset cannot
/// be represented cleanly in `ASH_BACKUP_V1` (`5.3`).
pub fn collect_strict_live_assets(
    layout: &StorageLayout,
    include_pdfs: bool,
) -> Result<Vec<(String, PathBuf)>, BackupError> {
    let mut entries = Vec::new();
    collect_tree_strict(&layout.media_svg_dir, "media/svg", &mut entries)?;
    collect_tree_strict(
        &layout.media_flashcards_dir,
        "media/flashcards",
        &mut entries,
    )?;
    if include_pdfs {
        collect_tree_strict(&layout.library_books_dir, "library/books", &mut entries)?;
    }
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(entries)
}

/// Deeply verifies an unpublished `.ash_tmp_<uuid>.zip` safety backup BEFORE `publish()` (`5.3`,
/// `T24`, `T33`, `T43`):
/// - Opens with single read-only handle (`FILE_SHARE_READ` on Windows),
/// - Runs `scan_and_verify_manifest`,
/// - Stream-decompresses 100% of entries with bounded caps (DB extracted to
///   `tmp/pre_restore_verify_<uuid>/`, media & PDFs hashed via `io::sink()`),
/// - Verifies declared sizes, manifest SHA-256 digests, and exact coverage of
///   `expected_live_assets`,
/// - Runs `verify_staged_sqlite_file` (same reference Schema v1 validator as Preflight/Staging),
/// - Cleans `tmp/pre_restore_verify_<uuid>/` before returning.
pub fn verify_safety_backup_recoverable(
    layout: &StorageLayout,
    candidate_zip_path: &Path,
    expected_includes_pdfs: bool,
    expected_live_assets: &BTreeMap<String, (u64, String)>,
) -> Result<BackupManifest, BackupError> {
    let file = open_single_handle_readonly(candidate_zip_path)?;
    let mut archive = ZipArchive::new(BufReader::new(file)).map_err(map_zip_err)?;
    let (manifest, scanned) = scan_and_verify_manifest(&mut archive)?;
    crate::backup::service::validate_entry_sizes_and_caps(&manifest, &scanned)?;

    if manifest.includes_pdfs != expected_includes_pdfs {
        return Err(BackupError::InvalidArchive(format!(
            "safety backup includes_pdfs={} mismatches expected={expected_includes_pdfs}",
            manifest.includes_pdfs
        )));
    }

    let expected_by_path: BTreeMap<&str, &crate::backup::BackupManifestFile> = manifest
        .files
        .iter()
        .map(|f| (f.path.as_str(), f))
        .collect();

    let verify_dir = layout
        .tmp_dir
        .join(format!("pre_restore_verify_{}", Uuid::new_v4()));
    fs::create_dir(&verify_dir)?;
    let _verify_guard = TempDirGuard::new(verify_dir.clone());
    let verify_db_path = verify_dir.join(DB_FILENAME);

    let mut total_expanded = 0u64;
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
    let mut verified_assets: BTreeMap<String, (u64, String)> = BTreeMap::new();
    let mut saw_db = false;

    for meta in &scanned {
        if meta.kind == EntryKind::Manifest {
            continue;
        }
        let expected = expected_by_path.get(meta.name.as_str()).ok_or_else(|| {
            BackupError::InvalidArchive(format!("unlisted safety archive entry: {}", meta.name))
        })?;

        let remaining = MAX_TOTAL_EXPANDED_BYTES.saturating_sub(total_expanded);
        let take_cap = entry_take_cap(meta, remaining);
        if meta.declared_size > take_cap {
            return Err(BackupError::InvalidArchive(format!(
                "safety entry '{}' exceeds decompression limit",
                meta.name
            )));
        }

        let mut entry = archive.by_index(meta.index).map_err(map_zip_err)?;
        let mut limited = (&mut entry).take(take_cap.saturating_add(1));
        let mut hasher = Sha256::new();
        let mut written = 0u64;

        if meta.kind == EntryKind::Database {
            let mut out_file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&verify_db_path)?;
            loop {
                let n = limited.read(&mut buf).map_err(|err| match err.kind() {
                    ErrorKind::InvalidData | ErrorKind::UnexpectedEof => {
                        BackupError::CorruptDatabase(format!("corrupt safety db stream: {err}"))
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
                    return Err(BackupError::InvalidArchive(
                        "safety db entry exceeds decompression cap".into(),
                    ));
                }
                hasher.update(&buf[..n]);
                io::Write::write_all(&mut out_file, &buf[..n])?;
            }
            out_file.sync_all()?;
            saw_db = true;
        } else {
            // Stream media/PDF entries directly into SHA-256 hasher (io::sink semantics — zero disk copy).
            loop {
                let n = limited.read(&mut buf).map_err(|err| match err.kind() {
                    ErrorKind::InvalidData | ErrorKind::UnexpectedEof => {
                        BackupError::InvalidArchive(format!(
                            "corrupt safety asset stream '{}': {err}",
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
                        "safety asset '{}' exceeds decompression cap",
                        meta.name
                    )));
                }
                hasher.update(&buf[..n]);
            }
        }

        let actual_sha = format_sha256(&hasher.finalize());
        if written != meta.declared_size {
            return Err(BackupError::InvalidArchive(format!(
                "safety zip header size mismatch for '{}'",
                meta.name
            )));
        }
        if actual_sha != expected.sha256 {
            return Err(BackupError::DigestMismatch {
                path: meta.name.clone(),
            });
        }
        if written != expected.size_bytes {
            return Err(BackupError::InvalidArchive(format!(
                "safety manifest size mismatch for '{}'",
                meta.name
            )));
        }

        if meta.kind != EntryKind::Database {
            verified_assets.insert(meta.name.clone(), (written, actual_sha));
        }

        total_expanded = total_expanded
            .checked_add(written)
            .ok_or_else(|| BackupError::InvalidArchive("expanded safety archive overflow".into()))?;
    }

    if !saw_db {
        return Err(BackupError::CorruptDatabase(
            "safety backup missing db/anesthesia.sqlite".into(),
        ));
    }

    for (expected_path, (expected_bytes, expected_sha)) in expected_live_assets {
        match verified_assets.get(expected_path) {
            Some((actual_bytes, actual_sha))
                if actual_bytes == expected_bytes && actual_sha == expected_sha => {}
            Some(_) => {
                return Err(BackupError::DigestMismatch {
                    path: expected_path.clone(),
                });
            }
            None => {
                return Err(BackupError::InvalidArchive(format!(
                    "safety backup omitted live asset '{expected_path}'"
                )));
            }
        }
    }

    let pdf_digests: Option<BTreeMap<String, String>> = manifest.includes_pdfs.then(|| {
        manifest
            .files
            .iter()
            .filter(|f| f.path.starts_with("library/books/"))
            .map(|f| (f.path.clone(), f.sha256.clone()))
            .collect()
    });
    verify_staged_sqlite_file(
        &verify_db_path,
        Some(manifest.schema_version),
        pdf_digests.as_ref(),
    )?;

    Ok(manifest)
}

/// Creates, deeply verifies on `.ash_tmp_<uuid>.zip`, atomically publishes without overwrite, and
/// records a `.managed/` ownership receipt for a `pre_restore` safety backup (`5.3`, `T06`, `T24`).
pub fn create_and_verify_pre_restore_backup(
    conn: &Connection,
    layout: &StorageLayout,
    include_pdfs: bool,
    now_epoch_ms: i64,
) -> Result<PreRestoreBackupOutcome, BackupError> {
    create_and_verify_pre_restore_backup_with_fault(conn, layout, include_pdfs, now_epoch_ms, |_| {
        Ok(())
    })
}

/// Internal helper exposing a pre-verification fault hook on the unpublished `.ash_tmp_*.zip`
/// for `T24` fault injection tests.
#[doc(hidden)]
pub fn create_and_verify_pre_restore_backup_with_fault<F>(
    conn: &Connection,
    layout: &StorageLayout,
    include_pdfs: bool,
    now_epoch_ms: i64,
    before_verify_temp_zip: F,
) -> Result<PreRestoreBackupOutcome, BackupError>
where
    F: FnOnce(&Path) -> io::Result<()>,
{
    if now_epoch_ms < 0 {
        return Err(BackupError::PreRestoreBackupFailed(
            "now_epoch_ms must be non-negative".into(),
        ));
    }
    validate_layout_dirs(layout)
        .map_err(|e| BackupError::PreRestoreBackupFailed(e.to_string()))?;

    let strict_assets = collect_strict_live_assets(layout, include_pdfs)?;

    // Hash every live asset directly from disk upfront so we verify exact disk coverage even if
    // anything mismatches size/mtime.
    let mut expected_live_assets = BTreeMap::new();
    let mut hash_buf = vec![0u8; STREAM_BUFFER_BYTES];
    for (archive_path, disk_path) in &strict_assets {
        let (bytes, sha) = stream_file_sha256(disk_path, &mut hash_buf)
            .map_err(|e| BackupError::PreRestoreBackupFailed(format!("read '{archive_path}': {e}")))?;
        expected_live_assets.insert(archive_path.clone(), (bytes, sha));
    }

    let now_rfc3339 = format_epoch_ms_utc(now_epoch_ms);
    let file_stamp = format_utc_file_stamp(now_epoch_ms);
    let dest_zip = layout.backups_dir.join(format!(
        "{PRE_RESTORE_BACKUP_PREFIX}{file_stamp}_{}.zip",
        Uuid::new_v4().simple()
    ));
    let dest_parent = ensure_safe_dest_parent(&dest_zip)
        .map_err(|e| BackupError::PreRestoreBackupFailed(e.to_string()))?;
    check_existing_not_symlink(&dest_zip, false)
        .map_err(|e| BackupError::PreRestoreBackupFailed(e.to_string()))?;

    // 1. Online SQLite snapshot -> package `.ash_tmp_<uuid>.zip`, then IMMEDIATELY drop
    //    `backup_stage_<uuid>/` before verification DB extraction so peak DB scratch stays `max` (5.9).
    let pending = {
        let stage_dir = layout
            .tmp_dir
            .join(format!("backup_stage_{}", Uuid::new_v4()));
        fs::create_dir(&stage_dir)
            .map_err(|e| BackupError::PreRestoreBackupFailed(e.to_string()))?;
        let _stage_guard = TempDirGuard::new(stage_dir.clone());
        let snap_db_path = stage_dir.join(DB_FILENAME);
        let schema_version = create_consistent_db_snapshot(conn, &snap_db_path, None)
            .map_err(|e| BackupError::PreRestoreBackupFailed(e.to_string()))?;

        prepare_backup_zip_with_entries(
            dest_parent,
            &snap_db_path,
            schema_version,
            &dest_zip,
            BackupOptions { include_pdfs },
            &now_rfc3339,
            &strict_assets,
            false,
        )
        .map_err(|e| BackupError::PreRestoreBackupFailed(e.to_string()))?
    };

    // Optional T24 fault injection before verification reads the unpublished temp ZIP.
    before_verify_temp_zip(pending.temp_path())
        .map_err(|e| BackupError::PreRestoreBackupFailed(e.to_string()))?;

    // 2. Deeply verify the unpublished `.ash_tmp_<uuid>.zip` BEFORE publish!
    //    On ANY error, `pending` drops and `TempFileGuard` removes `.ash_tmp_<uuid>.zip`.
    verify_safety_backup_recoverable(layout, pending.temp_path(), include_pdfs, &expected_live_assets)
        .map_err(|e| BackupError::PreRestoreBackupFailed(e.to_string()))?;

    // 3. Publish non-overwriting and write ownership receipt (receipt error never rolls back ZIP).
    let backup = pending
        .publish_exclusive()
        .map_err(|e| BackupError::PreRestoreBackupFailed(e.to_string()))?;
    let _ = sync_dir_if_supported(&layout.backups_dir);
    let receipt_written =
        write_managed_receipt(&layout.backups_dir, BackupKind::PreRestore, &backup, &now_rfc3339)
            .is_ok();

    Ok(PreRestoreBackupOutcome {
        backup,
        receipt_written,
    })
}

// ---------------------------------------------------------------------------
// 5.9 — 4-Phase Co-Existing Peak Disk Space Calculator (shared by Preflight, Confirm, Recovery)
// ---------------------------------------------------------------------------

pub fn round_up_alloc(bytes: u64) -> Option<u64> {
    if bytes == 0 {
        return Some(0);
    }
    let rem = bytes % ALLOCATION_UNIT_BYTES;
    if rem == 0 {
        Some(bytes)
    } else {
        bytes.checked_add(ALLOCATION_UNIT_BYTES - rem)
    }
}

/// Phase A (`5.9`): Minimum free bytes required before copying an Android SAF archive whose size is known.
pub fn estimate_phase_a_saf_bytes(archive_bytes: u64) -> Option<u64> {
    round_up_alloc(archive_bytes)?.checked_add(RECOVERY_RESERVE_BYTES)
}

/// Safety ZIP estimate `Z` (`5.9`):
/// `raw + ceil(raw / 1024) + 1024 * n + 2 * total_path_bytes + 64 * n + 16 MiB`
pub fn estimate_zip_archive_bytes(
    raw_bytes: u64,
    file_count: usize,
    total_path_bytes: u64,
) -> Option<u64> {
    let n = u64::try_from(file_count).ok()?;
    let deflate_worst = raw_bytes.div_ceil(1024);
    let per_entry = n.checked_mul(1024)?;
    let path_headers = total_path_bytes.checked_mul(2)?;
    let zip64_headers = n.checked_mul(64)?;
    raw_bytes
        .checked_add(deflate_worst)?
        .checked_add(per_entry)?
        .checked_add(path_headers)?
        .checked_add(zip64_headers)?
        .checked_add(MIN_ZIP_OVERHEAD_BYTES)
}

/// Computes checked `u64` co-existing disk headroom across Phases B, C, D, and on-disk Rollback (`5.9`, `T01`, `T49`).
pub fn compute_restore_disk_budget(input: &RestoreDiskPhaseInput) -> Option<RestoreDiskBudget> {
    let h = RECOVERY_RESERVE_BYTES;

    // S: expanded stage payload + per-file allocation/directory metadata
    let stage_meta = u64::try_from(input.staged_file_count)
        .ok()?
        .checked_mul(DIR_ENTRY_OVERHEAD_BYTES)?
        .checked_add(DIR_ENTRY_OVERHEAD_BYTES)?;
    let s = round_up_alloc(input.staged_expanded_bytes)?.checked_add(stage_meta)?;

    // Z and P: safety ZIP and peak DB snapshot/verify scratch (0 when no safety ZIP is created)
    let (z, p) = if input.needs_pre_restore_zip && !input.rescue_mode {
        let raw = input
            .live_footprint
            .safety_raw_bytes(input.pre_restore_include_pdfs)?;
        let n = input
            .live_footprint
            .safety_file_count(input.pre_restore_include_pdfs);
        let path_bytes = input
            .live_footprint
            .safety_path_bytes(input.pre_restore_include_pdfs)?;
        let z_est = estimate_zip_archive_bytes(raw, n, path_bytes)?;
        let single_db_peak = round_up_alloc(input.live_footprint.db_bytes)?
            .checked_add(SQLITE_SCRATCH_OVERHEAD_BYTES)?;
        let p_est = if input.safety_db_overlaps_verify {
            single_db_peak.checked_add(single_db_peak)?
        } else {
            single_db_peak
        };
        (z_est, p_est)
    } else {
        (0u64, 0u64)
    };

    // R: rollback snapshot (normal) or crime-scene original copy (rescue)
    let r_include_pdfs = input.restore_includes_pdfs || input.rescue_mode;
    let r_raw = input.live_footprint.scoped_rollback_bytes(r_include_pdfs)?;
    let r_files = u64::try_from(input.live_footprint.scoped_file_count(r_include_pdfs)).ok()?;
    let r = round_up_alloc(r_raw)?
        .checked_add(r_files.checked_mul(DIR_ENTRY_OVERHEAD_BYTES)?)?
        .checked_add(MARKER_METADATA_OVERHEAD_BYTES)?;

    // V: verification DB copy scratch (normal rollback) or 0 (streaming rescue verification)
    let v = if input.rescue_mode {
        0u64
    } else {
        round_up_alloc(input.live_footprint.db_bytes)?
            .checked_add(SQLITE_SCRATCH_OVERHEAD_BYTES)?
    };

    // W: worst-case additional space during swap copy-fallback/WAL/post-check OR full rollback copy
    //    without assuming destination files free space before copy finishes (`5.9`, `T49`).
    let swap_fallback = round_up_alloc(input.staged_db_bytes)?
        .checked_add(round_up_alloc(input.staged_non_db_bytes)?)?
        .checked_add(SQLITE_SCRATCH_OVERHEAD_BYTES)?;
    let rollback_copy = if input.rescue_mode {
        0u64
    } else {
        round_up_alloc(r_raw)?.checked_add(SQLITE_SCRATCH_OVERHEAD_BYTES)?
    };
    let w = swap_fallback.max(rollback_copy);

    let vw = if input.verify_scratch_overlaps_work {
        v.checked_add(w)?
    } else {
        v.max(w)
    };

    let d_body = r.checked_add(vw)?;
    let max_p_d = p.max(d_body);

    let rollback_on_disk = vw.checked_add(h)?;
    let phase_d = d_body.checked_add(h)?;
    let phase_c = z.checked_add(max_p_d)?.checked_add(h)?;
    let phase_b = s.checked_add(z)?.checked_add(max_p_d)?.checked_add(h)?;

    Some(RestoreDiskBudget {
        s_bytes: s,
        z_bytes: z,
        p_bytes: p,
        r_bytes: r,
        v_bytes: v,
        w_bytes: w,
        h_bytes: h,
        phase_b_before_staging: phase_b,
        phase_c_before_safety_zip: phase_c,
        phase_d_before_snapshot: phase_d,
        rollback_on_disk,
    })
}

/// Shared on-disk rollback headroom calculation (`max(V, W) + H`, or `V + W + H` when an uncleaned
/// `recovery_verify_*` scratch overlaps) used by both runtime N5 and startup 6.3 (`5.9`, `T49`).
pub fn compute_rollback_disk_requirement(
    marker: &CommitPendingMarker,
    has_uncleaned_verify_scratch: bool,
) -> Result<u64, BackupError> {
    let total_entries: u64 = marker
        .entries
        .iter()
        .try_fold(0u64, |acc, e| acc.checked_add(e.bytes))
        .ok_or_else(|| BackupError::InvalidArchive("rollback size overflow".into()))?;
    let v = round_up_alloc(marker.db_size_bytes)
        .and_then(|b| b.checked_add(SQLITE_SCRATCH_OVERHEAD_BYTES))
        .ok_or_else(|| BackupError::InvalidArchive("rollback verify size overflow".into()))?;
    let w = round_up_alloc(total_entries)
        .and_then(|b| b.checked_add(SQLITE_SCRATCH_OVERHEAD_BYTES))
        .ok_or_else(|| BackupError::InvalidArchive("rollback work size overflow".into()))?;
    let vw = if has_uncleaned_verify_scratch {
        v.checked_add(w)
    } else {
        Some(v.max(w))
    }
    .ok_or_else(|| BackupError::InvalidArchive("rollback headroom overflow".into()))?;
    vw.checked_add(RECOVERY_RESERVE_BYTES)
        .ok_or_else(|| BackupError::InvalidArchive("rollback reserve overflow".into()))
}

fn measure_tree_bytes(
    dir: &Path,
    prefix: &str,
    rescue_mode: bool,
) -> Result<(u64, usize, u64), BackupError> {
    let md = match fs::symlink_metadata(dir) {
        Ok(md) => md,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok((0, 0, 0)),
        Err(err) => return Err(BackupError::Io(err)),
    };
    if is_symlink_or_reparse(&md) {
        return Err(BackupError::Storage(StorageError::SymlinkDetected(
            dir.to_path_buf(),
        )));
    }
    if !md.is_dir() {
        return Ok((0, 0, 0));
    }

    let mut total_bytes = 0u64;
    let mut file_count = 0usize;
    let mut path_bytes = 0u64;

    for entry_res in fs::read_dir(dir)? {
        let entry = entry_res?;
        let path = entry.path();
        let entry_md = fs::symlink_metadata(&path)?;
        if is_symlink_or_reparse(&entry_md) {
            return Err(BackupError::Storage(StorageError::SymlinkDetected(path)));
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if !rescue_mode && (name.starts_with(".ash_tmp_") || name.starts_with(".tmp_")) {
            continue;
        }
        let rel = format!("{prefix}/{name}");
        if entry_md.is_dir() {
            let (b, c, p) = measure_tree_bytes(&path, &rel, rescue_mode)?;
            total_bytes = total_bytes
                .checked_add(b)
                .ok_or_else(|| BackupError::InvalidArchive("live disk size overflow".into()))?;
            file_count = file_count.saturating_add(c);
            path_bytes = path_bytes
                .checked_add(p)
                .ok_or_else(|| BackupError::InvalidArchive("live path bytes overflow".into()))?;
        } else if entry_md.is_file() {
            total_bytes = total_bytes
                .checked_add(entry_md.len())
                .ok_or_else(|| BackupError::InvalidArchive("live disk size overflow".into()))?;
            file_count = file_count.saturating_add(1);
            path_bytes = path_bytes
                .checked_add(rel.len() as u64)
                .ok_or_else(|| BackupError::InvalidArchive("live path bytes overflow".into()))?;
        }
    }
    Ok((total_bytes, file_count, path_bytes))
}

/// Measures actual live store byte footprint on disk for `5.9` disk budgeting.
pub fn measure_live_store_disk_footprint(
    layout: &StorageLayout,
    include_pdfs: bool,
    rescue_mode: bool,
) -> Result<LiveDiskFootprint, BackupError> {
    let mut fp = LiveDiskFootprint::default();

    for (idx, sidecar) in SQLITE_SIDECARS.iter().enumerate() {
        let p = layout.db_dir.join(sidecar);
        match fs::symlink_metadata(&p) {
            Ok(md) => {
                if is_symlink_or_reparse(&md) {
                    return Err(BackupError::Storage(StorageError::SymlinkDetected(p)));
                }
                if md.is_file() {
                    if idx == 0 {
                        fp.db_bytes = md.len();
                    } else {
                        fp.sidecars_bytes = fp
                            .sidecars_bytes
                            .checked_add(md.len())
                            .ok_or_else(|| BackupError::InvalidArchive("sidecar size overflow".into()))?;
                    }
                }
            }
            Err(err) if err.kind() == ErrorKind::NotFound => {}
            Err(err) => return Err(BackupError::Io(err)),
        }
    }

    let (svg_b, svg_c, svg_p) = measure_tree_bytes(&layout.media_svg_dir, "media/svg", rescue_mode)?;
    let (fc_b, fc_c, fc_p) =
        measure_tree_bytes(&layout.media_flashcards_dir, "media/flashcards", rescue_mode)?;
    fp.media_bytes = svg_b
        .checked_add(fc_b)
        .ok_or_else(|| BackupError::InvalidArchive("media size overflow".into()))?;
    fp.media_file_count = svg_c.saturating_add(fc_c);
    fp.media_path_bytes = svg_p
        .checked_add(fc_p)
        .ok_or_else(|| BackupError::InvalidArchive("media path overflow".into()))?;

    if include_pdfs || rescue_mode {
        let (pdf_b, pdf_c, pdf_p) =
            measure_tree_bytes(&layout.library_books_dir, "library/books", rescue_mode)?;
        fp.pdf_bytes = pdf_b;
        fp.pdf_file_count = pdf_c;
        fp.pdf_path_bytes = pdf_p;
    }

    Ok(fp)
}
