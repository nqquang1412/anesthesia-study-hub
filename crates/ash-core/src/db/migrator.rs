use crate::db::schema_v1::schema_v1_statements;
use crate::db::{CURRENT_SCHEMA_VERSION, DbError};
use rusqlite::{Connection, OpenFlags, TransactionBehavior};
use std::fs;
use std::io::Read;
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

const MAX_BUSY_RETRIES: u32 = 25;
const SQLITE_HEADER_MAGIC: &[u8; 16] = b"SQLite format 3\0";

fn is_sqlite_busy_or_locked(err: &rusqlite::Error) -> bool {
    matches!(
        err,
        rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error {
                code: rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked,
                ..
            },
            _,
        )
    )
}

fn handle_busy_retry(err: rusqlite::Error, attempt: u32) -> Result<(), rusqlite::Error> {
    if is_sqlite_busy_or_locked(&err) && attempt < MAX_BUSY_RETRIES {
        let delay_ms = u64::from((10 + attempt * 2).min(40));
        std::thread::sleep(Duration::from_millis(delay_ms));
        Ok(())
    } else {
        Err(err)
    }
}

fn retry_on_busy<T, F>(mut op: F) -> Result<T, rusqlite::Error>
where
    F: FnMut() -> Result<T, rusqlite::Error>,
{
    for attempt in 0..=MAX_BUSY_RETRIES {
        match op() {
            Ok(value) => return Ok(value),
            Err(err) => handle_busy_retry(err, attempt)?,
        }
    }
    unreachable!("retry loop returns on Ok or final Err")
}

fn apply_connection_pragmas(conn: &Connection, is_disk_db: bool) -> Result<(), DbError> {
    conn.execute_batch(
        "PRAGMA trusted_schema = OFF;
         PRAGMA foreign_keys = ON;
         PRAGMA recursive_triggers = ON;
         PRAGMA temp_store = MEMORY;
         PRAGMA busy_timeout = 5000;",
    )?;

    if is_disk_db {
        retry_on_busy(|| {
            conn.execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA synchronous = NORMAL;",
            )
        })?;
    }

    Ok(())
}

fn create_pre_migration_backup(
    conn: &Connection,
    backup_dir: &Path,
    from_version: i32,
) -> Result<(), DbError> {
    fs::create_dir_all(backup_dir)?;
    let file_name = format!(
        "pre_migrate_v{from_version}_to_v{CURRENT_SCHEMA_VERSION}_{}.sqlite",
        Uuid::new_v4()
    );
    let tmp_name = format!(".tmp_{file_name}");
    let tmp_path = backup_dir.join(tmp_name);
    let dest_path = backup_dir.join(file_name);

    {
        let mut dest_conn = Connection::open(&tmp_path)?;
        let backup = rusqlite::backup::Backup::new(conn, &mut dest_conn)?;
        backup.run_to_completion(100, Duration::from_millis(5), None)?;
    }

    fs::rename(&tmp_path, &dest_path)?;
    Ok(())
}

pub(crate) fn check_supported_version(version: i32) -> Result<(), DbError> {
    if version < 0 {
        return Err(DbError::IntegrityFailed(format!(
            "invalid negative schema user_version: {version}"
        )));
    }
    if version > CURRENT_SCHEMA_VERSION {
        return Err(DbError::UnsupportedFutureSchema {
            found: version,
            supported: CURRENT_SCHEMA_VERSION,
        });
    }
    Ok(())
}

fn apply_migration_tx(
    tx: rusqlite::Transaction<'_>,
    backup_dir: Option<&Path>,
) -> Result<(), DbError> {
    let locked_version: i32 =
        tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
    check_supported_version(locked_version)?;

    if locked_version < CURRENT_SCHEMA_VERSION {
        if locked_version > 0
            && let Some(dir) = backup_dir
        {
            create_pre_migration_backup(&tx, dir, locked_version)?;
        }

        if locked_version == 0 {
            for stmt in schema_v1_statements() {
                tx.execute_batch(&stmt)?;
            }
        }
        tx.pragma_update(None, "user_version", CURRENT_SCHEMA_VERSION)?;
    }

    tx.commit()?;
    Ok(())
}

fn migrate_if_needed(
    conn: &mut Connection,
    backup_dir: Option<&Path>,
) -> Result<(), DbError> {
    let initial_version: i32 =
        conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    check_supported_version(initial_version)?;
    if initial_version == CURRENT_SCHEMA_VERSION {
        return Ok(());
    }

    for attempt in 0..=MAX_BUSY_RETRIES {
        match conn.transaction_with_behavior(TransactionBehavior::Exclusive) {
            Ok(tx) => return apply_migration_tx(tx, backup_dir),
            Err(err) => handle_busy_retry(err, attempt)?,
        }
    }

    unreachable!("exclusive transaction retry loop returns on Ok or final Err")
}

/// Opens an existing `anesthesia.sqlite` database strictly WITHOUT `SQLITE_OPEN_CREATE`.
///
/// Validates regular non-symlink file + 16-byte SQLite header, opens read-write without creating,
/// checks `PRAGMA user_version == CURRENT_SCHEMA_VERSION` BEFORE running any mutating PRAGMAs
/// (`journal_mode = WAL`) or extension `ensure()` statements, then applies pragmas and verifies
/// structural and foreign-key integrity.
pub fn open_existing_database(db_path: &Path) -> Result<Connection, DbError> {
    let md = fs::symlink_metadata(db_path)?;
    if crate::backup::service::is_symlink_or_reparse(&md) || !md.is_file() {
        return Err(DbError::IntegrityFailed(
            "database path is not a regular non-symlink file".into(),
        ));
    }
    let mut header = [0u8; 16];
    {
        let mut f = fs::File::open(db_path)?;
        let read = f.read(&mut header)?;
        if read != SQLITE_HEADER_MAGIC.len() || &header != SQLITE_HEADER_MAGIC {
            return Err(DbError::IntegrityFailed(
                "database file lacks valid SQLite magic header".into(),
            ));
        }
    }

    let mut conn = Connection::open_with_flags(
        db_path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.execute_batch(
        "PRAGMA trusted_schema = OFF;
         PRAGMA busy_timeout = 5000;",
    )?;

    let version: i32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    check_supported_version(version)?;
    if version == 0 {
        return Err(DbError::IntegrityFailed(
            "existing database has uninitialized schema user_version 0".into(),
        ));
    }

    apply_connection_pragmas(&conn, true)?;
    crate::insights::ensure(&mut conn)?;
    crate::resources::ensure(&mut conn)?;
    verify_database_integrity(&conn)?;
    Ok(conn)
}

/// Opens (or initializes) the unified `anesthesia.sqlite` database on disk with
/// `STRICT` tables, `WAL` journaling, `PRAGMA foreign_keys = ON`, and `FTS5`.
pub fn open_database(db_path: &Path, backup_dir: &Path) -> Result<Connection, DbError> {
    if let Some(parent) = db_path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)?;
    }

    let mut conn = Connection::open(db_path)?;
    apply_connection_pragmas(&conn, true)?;
    migrate_if_needed(&mut conn, Some(backup_dir))?;
    crate::insights::ensure(&mut conn)?;
    crate::resources::ensure(&mut conn)?;
    verify_database_integrity(&conn)?;
    Ok(conn)
}

/// Opens an isolated in-memory SQLite database initialized with Schema v1.
pub fn open_in_memory_database() -> Result<Connection, DbError> {
    let mut conn = Connection::open_in_memory()?;
    apply_connection_pragmas(&conn, false)?;
    migrate_if_needed(&mut conn, None)?;
    crate::insights::ensure(&mut conn)?;
    crate::resources::ensure(&mut conn)?;
    verify_database_integrity(&conn)?;
    Ok(conn)
}

/// Test helper creating a genuine pre-Wave-4 Schema v1 database without optional Wave 4 extensions.
#[doc(hidden)]
pub fn create_pre_wave4_schema_v1_database(db_path: &Path) -> Result<Connection, DbError> {
    if let Some(parent) = db_path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)?;
    }
    let mut conn = Connection::open(db_path)?;
    apply_connection_pragmas(&conn, true)?;
    migrate_if_needed(&mut conn, None)?;
    conn.execute_batch("PRAGMA journal_mode = DELETE;")?;
    verify_database_integrity(&conn)?;
    Ok(conn)
}

/// Verifies structural integrity (`PRAGMA integrity_check`) and foreign key
/// consistency (`PRAGMA foreign_key_check`).
pub fn verify_database_integrity(conn: &Connection) -> Result<(), DbError> {
    let mut integrity_stmt = conn.prepare("PRAGMA integrity_check")?;
    let integrity_rows: Vec<String> = integrity_stmt
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    if integrity_rows.len() != 1 || !integrity_rows[0].eq_ignore_ascii_case("ok") {
        return Err(DbError::IntegrityFailed(integrity_rows.join("; ")));
    }

    let mut fk_stmt = conn.prepare("PRAGMA foreign_key_check")?;
    let fk_rows: Vec<String> = fk_stmt
        .query_map([], |row| {
            let table: String = row.get(0)?;
            let rowid: Option<i64> = row.get(1)?;
            let parent: String = row.get(2)?;
            let fkid: i64 = row.get(3)?;
            Ok(format!(
                "{table}(rowid={}) -> {parent} [fkid={fkid}]",
                rowid.unwrap_or(-1)
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    if !fk_rows.is_empty() {
        return Err(DbError::ForeignKeyViolation(fk_rows.join("; ")));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pre_migration_backup_creates_self_contained_verified_snapshot() {
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("anesthesia.sqlite");
        let backup_dir = tmp.path().join("backups");

        let conn = open_database(&db_path, &backup_dir).unwrap();
        create_pre_migration_backup(&conn, &backup_dir, 1).unwrap();

        let entries: Vec<_> = fs::read_dir(&backup_dir)
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        assert_eq!(entries.len(), 1);
        let snap_path = entries[0].path();
        let snap_name = snap_path.file_name().unwrap().to_string_lossy();
        assert!(snap_name.starts_with("pre_migrate_v1_to_v1_"));
        assert!(snap_name.ends_with(".sqlite"));

        let snap_conn = Connection::open(&snap_path).unwrap();
        verify_database_integrity(&snap_conn).unwrap();
        let version: i32 = snap_conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, CURRENT_SCHEMA_VERSION);
    }

    #[test]
    fn concurrent_open_database_initializes_schema_once_without_toctou_race() {
        use std::sync::{Arc, Barrier};

        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("concurrent.sqlite");
        let backup_dir = tmp.path().join("backups");

        let thread_count = 6;
        let barrier = Arc::new(Barrier::new(thread_count));
        let mut handles = Vec::with_capacity(thread_count);

        for _ in 0..thread_count {
            let b = Arc::clone(&barrier);
            let db = db_path.clone();
            let bak = backup_dir.clone();
            handles.push(std::thread::spawn(move || {
                b.wait();
                let conn = open_database(&db, &bak).unwrap();
                let version: i32 = conn
                    .pragma_query_value(None, "user_version", |r| r.get(0))
                    .unwrap();
                assert_eq!(version, CURRENT_SCHEMA_VERSION);
                verify_database_integrity(&conn).unwrap();
            }));
        }

        for h in handles {
            h.join().unwrap();
        }
    }

    #[test]
    fn retry_on_busy_retries_busy_and_locked_then_succeeds() {
        let mut attempts = 0;
        let result = retry_on_busy(|| {
            attempts += 1;
            match attempts {
                1 => Err(rusqlite::Error::SqliteFailure(
                    rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_BUSY),
                    Some("database is locked".to_string()),
                )),
                2 => Err(rusqlite::Error::SqliteFailure(
                    rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_LOCKED),
                    Some("database table is locked".to_string()),
                )),
                _ => Ok(42),
            }
        });

        assert_eq!(result.unwrap(), 42);
        assert_eq!(attempts, 3);
    }

    #[test]
    fn retry_on_busy_propagates_non_busy_error_immediately() {
        let mut attempts = 0;
        let result: Result<(), rusqlite::Error> = retry_on_busy(|| {
            attempts += 1;
            Err(rusqlite::Error::SqliteFailure(
                rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CONSTRAINT),
                Some("constraint failed".to_string()),
            ))
        });

        assert!(result.is_err());
        assert_eq!(attempts, 1);
    }
}
