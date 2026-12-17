pub mod fts;
pub mod migrator;
pub mod schema_v1;
pub mod sync_outbox;

pub use migrator::{
    open_database, open_existing_database, open_in_memory_database, verify_database_integrity,
};
pub use sync_outbox::{
    ASH_SYNC_UUID_NAMESPACE, canonical_json_and_sha256, deterministic_sync_event_id,
    enqueue_outbox_event_if_initialized, ensure_sync_device_state, mark_sync_paused_after_restore,
    sha256_hex_bytes, sort_json_value_keys,
};
use rusqlite::{OptionalExtension, params};
pub use rusqlite::{Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const CURRENT_SCHEMA_VERSION: i32 = 1;
pub const TOMBSTONE_TTL_MS: i64 = 180 * 24 * 60 * 60 * 1000;

#[derive(Debug, Error)]
pub enum DbError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("invalid database input: {0}")]
    InvalidInput(&'static str),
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

pub(crate) fn resolve_local_device_id(conn: &Connection) -> Result<String, DbError> {
    let device_id: Option<String> = conn
        .query_row(
            "SELECT device_id FROM sync_device_state WHERE singleton_id = 1",
            [],
            |row| row.get(0),
        )
        .optional()?;
    Ok(device_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "local-device".to_string()))
}

pub(crate) fn write_sync_tombstone(
    conn: &Connection,
    entity_kind: &str,
    entity_id: &str,
    deleted_at_ms: i64,
    source_device_id: &str,
) -> Result<(), DbError> {
    if deleted_at_ms < 0 {
        return Err(DbError::InvalidInput("deleted_at_ms must be non-negative"));
    }
    let expires_at_ms = deleted_at_ms
        .checked_add(TOMBSTONE_TTL_MS)
        .ok_or(DbError::InvalidInput("tombstone expiry overflow"))?;
    conn.execute(
        "INSERT INTO sync_tombstones (
            entity_kind, entity_id, deleted_at_ms, expires_at_ms, source_device_id
         ) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(entity_kind, entity_id) DO UPDATE SET
            deleted_at_ms = excluded.deleted_at_ms,
            expires_at_ms = excluded.expires_at_ms,
            source_device_id = excluded.source_device_id",
        params![
            entity_kind,
            entity_id,
            deleted_at_ms,
            expires_at_ms,
            source_device_id
        ],
    )?;
    Ok(())
}
