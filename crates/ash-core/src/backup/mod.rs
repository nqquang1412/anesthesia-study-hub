pub mod service;

pub use service::{
    DailySnapshot, create_backup_zip, ensure_daily_auto_backup, ensure_daily_auto_backup_with_snapshot,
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
    #[error("restore swap failed and was rolled back: {0}")]
    SwapFailedRolledBack(String),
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
