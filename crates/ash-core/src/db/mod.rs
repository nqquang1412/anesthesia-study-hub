pub mod fts;
pub mod migrator;
pub mod schema_v1;

pub use migrator::{open_database, open_in_memory_database, verify_database_integrity};
pub use rusqlite::{Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const CURRENT_SCHEMA_VERSION: i32 = 1;

#[derive(Debug, Error)]
pub enum DbError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("unsupported future schema version {found} (max supported: {supported})")]
    UnsupportedFutureSchema { found: i32, supported: i32 },
    #[error("database integrity check failed: {0}")]
    IntegrityFailed(String),
    #[error("foreign key violation: {0}")]
    ForeignKeyViolation(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FtsSearchHit {
    pub entity_kind: String,
    pub entity_id: String,
    pub title_nfc: String,
    pub snippet: String,
    pub rank: f64,
}
