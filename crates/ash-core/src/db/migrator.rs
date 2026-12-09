use crate::db::schema_v1::schema_v1_statements;
use crate::db::{CURRENT_SCHEMA_VERSION, DbError};
use rusqlite::{Connection, TransactionBehavior};
use std::fs;
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

fn apply_connection_pragmas(conn: &Connection, is_disk_db: bool) -> Result<(), DbError> {
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA recursive_triggers = ON;
         PRAGMA temp_store = MEMORY;
         PRAGMA busy_timeout = 5000;",
    )?;

    if is_disk_db {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;",
        )?;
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

fn check_supported_version(version: i32) -> Result<(), DbError> {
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

    let tx = conn.transaction_with_behavior(TransactionBehavior::Exclusive)?;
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
    verify_database_integrity(&conn)?;
    Ok(conn)
}

/// Opens an isolated in-memory SQLite database initialized with Schema v1.
pub fn open_in_memory_database() -> Result<Connection, DbError> {
    let mut conn = Connection::open_in_memory()?;
    apply_connection_pragmas(&conn, false)?;
    migrate_if_needed(&mut conn, None)?;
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
}
