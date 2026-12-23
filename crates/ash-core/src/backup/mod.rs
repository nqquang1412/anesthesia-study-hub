pub mod preflight;
pub mod recovery;
pub mod retention;
pub mod service;
pub(crate) mod sqlite_verify;

pub use preflight::{
    LiveStoreFingerprintResult, PreflightInspectionResult, RestoreSourceKind, StoreCountsSummary,
    compute_live_store_fingerprint, inspect_backup_for_preflight, is_live_store_empty,
    read_store_counts_summary,
};
pub use recovery::{
    CommitPendingMarker, CompletedRollbackCleanup, RECOVERY_RESERVE_BYTES, RescueTransaction,
    RestoreFaultInjector, RollbackTransaction, SnapshotFileEntry, StagedRestoreArchive,
    StartupRecoveryOutcome, TerminalMarker, check_disk_headroom_bytes,
    clean_disposable_tmp_entries, inspect_startup_recovery_and_clean_disposable_tmp,
    is_clean_first_install, quiesce_and_verify_wal_before_close, stage_verified_restore_archive,
    verify_closed_db_has_no_unmerged_wal, verify_rollback_snapshot,
};
pub use retention::{
    AUTO_BACKUP_KEEP_COUNT, AUTO_BACKUP_PREFIX, MANAGED_RECEIPTS_DIR_NAME,
    PRE_RESTORE_BACKUP_KEEP_COUNT, PRE_RESTORE_BACKUP_PREFIX, LiveDiskFootprint,
    ManagedBackupReceipt, PreRestoreBackupOutcome, PruneOutcome, RestoreDiskBudget,
    RestoreDiskPhaseInput, collect_strict_live_assets, compute_restore_disk_budget,
    compute_rollback_disk_requirement, create_and_verify_pre_restore_backup,
    create_and_verify_pre_restore_backup_with_fault, estimate_phase_a_saf_bytes,
    estimate_zip_archive_bytes, is_reserved_managed_backup_name, measure_live_store_disk_footprint,
    prune_backups_by_kind, read_managed_receipt, validate_manual_backup_destination,
    canonical_or_lexical, path_starts_with_platform, paths_equal_platform,
    verify_safety_backup_recoverable, write_managed_receipt,
};
pub use service::{
    DailySnapshot, create_backup_zip, ensure_daily_auto_backup,
    ensure_daily_auto_backup_with_snapshot, ensure_daily_auto_backup_with_snapshot_and_pins,
    inspect_backup_zip, list_verified_backups, prune_verified_backups, restore_backup_zip,
    snapshot_database_for_backup,
};

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const BACKUP_FORMAT_V1: &str = "ASH_BACKUP_V1";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupOptions {
    pub include_pdfs: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifestFile {
    pub path: String,
    pub sha256: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifest {
    pub format: String,
    pub schema_version: i32,
    pub created_at_utc: String,
    pub includes_pdfs: bool,
    pub files: Vec<BackupManifestFile>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub archive_path: PathBuf,
    pub archive_sha256: String,
    pub archive_bytes: u64,
    pub file_count: usize,
    pub includes_pdfs: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BackupKind {
    Auto,
    PreRestore,
    Manual,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntrySummary {
    pub file_name: String,
    pub archive_path: PathBuf,
    pub created_at_utc: String,
    pub schema_version: i32,
    pub file_count: usize,
    pub includes_pdfs: bool,
    pub archive_bytes: u64,
    pub backup_kind: BackupKind,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoBackupOutcome {
    pub created: bool,
    pub backup: Option<BackupResult>,
    pub existing_today_path: Option<PathBuf>,
    pub pruned_count: usize,
    pub verified_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub schema_version: i32,
    pub restored_files: usize,
    pub restored_pdfs: usize,
}

#[derive(Debug, Error)]
pub enum BackupError {
    #[error("not_backup_qbank_zip")]
    NotBackupQbankZip,
    #[error("not_backup_sync_zip")]
    NotBackupSyncZip,
    #[error("invalid backup archive: {0}")]
    InvalidArchive(String),
    #[error("forbidden backup entry: {0}")]
    ForbiddenEntry(String),
    #[error("backup digest mismatch for {path}")]
    DigestMismatch { path: String },
    #[error("corrupt backup database: {0}")]
    CorruptDatabase(String),
    #[error("unsupported backup schema version: {0}")]
    UnsupportedSchemaVersion(i32),
    #[error("archive_changed_since_preflight")]
    ArchiveChangedSincePreflight,
    #[error("database WAL busy or uncheckpointed: {0}")]
    WalBusyOrUncheckpointed(String),
    #[error("insufficient_disk_space:{required}:{available}")]
    InsufficientDiskSpace { required: u64, available: u64 },
    #[error("pre_restore_backup_failed: {0}")]
    PreRestoreBackupFailed(String),
    #[error("rescue_copy_failed: {0}")]
    RescueCopyFailed(String),
    #[error("rescue_commit_failed: {0}")]
    RescueCommitFailed(String),
    #[error("reserved_backup_name: {0}")]
    ReservedBackupName(String),
    #[error("restore swap failed and was rolled back: {0}")]
    SwapFailedRolledBack(String),
    #[error("rollback_failed_rescue_preserved:{rescue_dir_name}")]
    RollbackFailed {
        swap_err: String,
        rollback_err: String,
        rescue_dir_name: String,
    },
    #[error("database error: {0}")]
    Db(#[from] crate::db::DbError),
    #[error("storage error: {0}")]
    Storage(#[from] ash_storage::StorageError),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

impl From<serde_json::Error> for BackupError {
    fn from(err: serde_json::Error) -> Self {
        Self::InvalidArchive(format!("invalid manifest json: {err}"))
    }
}

impl From<rusqlite::Error> for BackupError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Db(crate::db::DbError::from(err))
    }
}

fn is_forbidden_display_name_char(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            '\u{061C}'
                | '\u{200E}'
                | '\u{200F}'
                | '\u{202A}'..='\u{202E}'
                | '\u{2066}'..='\u{2069}'
        )
}

/// Sanitizes a backup display filename for DTO/UI output:
/// - rejects URI schemes (`://`) before and after stripping
/// - strips C0/C1 control characters and Unicode bidi control characters
/// - returns only the basename without truncating length
/// - returns `None` when empty, `.`, `..`, trailing separator, or bare drive letter.
pub fn sanitize_backup_display_name(raw: Option<&str>) -> Option<String> {
    let raw = raw?;
    if raw.contains("://") {
        return None;
    }
    let stripped: String = raw
        .chars()
        .filter(|c| !is_forbidden_display_name_char(*c))
        .collect();
    let trimmed = stripped.trim();
    if trimmed.is_empty()
        || trimmed.contains("://")
        || trimmed.ends_with('/')
        || trimmed.ends_with('\\')
        || (trimmed.len() == 2
            && trimmed.as_bytes()[0].is_ascii_alphabetic()
            && trimmed.as_bytes()[1] == b':')
    {
        return None;
    }
    let base = trimmed
        .rsplit(['/', '\\'])
        .next()
        .map(str::trim)
        .unwrap_or("");
    if base.is_empty() || base == "." || base == ".." {
        return None;
    }
    Some(base.to_string())
}

#[cfg(test)]
mod display_name_tests {
    use super::sanitize_backup_display_name;

    #[test]
    fn sanitize_backup_display_name_strips_controls_and_bidi_without_truncating() {
        assert_eq!(
            sanitize_backup_display_name(Some("ash_backup_20261223.zip")),
            Some("ash_backup_20261223.zip".into())
        );
        assert_eq!(
            sanitize_backup_display_name(Some(r"D:\Users\dr\Backups\gmhs_custom.zip")),
            Some("gmhs_custom.zip".into())
        );
        // C0 (\x00, \n, \x1F), DEL (\x7F), C1 (\u{0080}, \u{0085}, \u{009F}) and all bidi controls stripped
        assert_eq!(
            sanitize_backup_display_name(Some(
                "sao\u{0000}\n\u{001F}\u{007F}\u{0080}\u{0085}\u{009F}_luu\u{061C}\u{200E}\u{200F}\u{202A}\u{202B}\u{202C}\u{202D}\u{202E}\u{2066}\u{2067}\u{2068}\u{2069}.zip"
            )),
            Some("sao_luu.zip".into())
        );
        // Long filenames are never truncated in data
        let long_name = format!("{}.zip", "ban_sao_rat_dai_".repeat(20));
        assert_eq!(
            sanitize_backup_display_name(Some(&long_name)).as_deref(),
            Some(long_name.as_str())
        );
        for bad in [
            None,
            Some(""),
            Some("   "),
            Some("\u{200E}\u{202E}\u{0085}\u{0007}  "),
            Some("."),
            Some(".."),
            Some("C:"),
            Some("dir/"),
            Some(r"dir\"),
            Some("content://com.android.externalstorage.documents/document/primary:backup.zip"),
            Some("content\u{200E}://com.android.externalstorage/backup.zip"),
            Some("file:///storage/emulated/0/backup.zip"),
        ] {
            assert_eq!(
                sanitize_backup_display_name(bad),
                None,
                "expected None for {bad:?}"
            );
        }
    }
}
