use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;
use std::sync::OnceLock;

use ash_storage::atomic::validate_sha256_hex;
use ash_storage::validate_safe_rel_path;
use rusqlite::{Connection, OpenFlags};

use crate::backup::BackupError;
use crate::db::schema_v1::{SCHEMA_V1_CORE_TABLES, schema_v1_statements};
use crate::db::{CURRENT_SCHEMA_VERSION, DbError, verify_database_integrity};

const SQLITE_HEADER_MAGIC: &[u8; 16] = b"SQLite format 3\0";

#[derive(Debug, Clone, PartialEq, Eq)]
enum SqlToken {
    Word(String),
    Literal(String),
    QuotedIdent(String),
    Punct(char),
}

fn tokenize_sql_canonical(sql: &str) -> Vec<SqlToken> {
    let mut tokens = Vec::new();
    let chars: Vec<char> = sql.chars().collect();
    let mut i = 0usize;

    while i < chars.len() {
        let ch = chars[i];
        if ch.is_whitespace() {
            i += 1;
            continue;
        }
        // Line comment -- ...
        if ch == '-' && i + 1 < chars.len() && chars[i + 1] == '-' {
            i += 2;
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
            continue;
        }
        // Block comment /* ... */
        if ch == '/' && i + 1 < chars.len() && chars[i + 1] == '*' {
            i += 2;
            while i + 1 < chars.len() && !(chars[i] == '*' && chars[i + 1] == '/') {
                i += 1;
            }
            i = (i + 2).min(chars.len());
            continue;
        }
        // Single-quoted SQL string literal (verbatim, including '' escapes)
        if ch == '\'' {
            let mut lit = String::from("'");
            i += 1;
            while i < chars.len() {
                lit.push(chars[i]);
                if chars[i] == '\'' {
                    if i + 1 < chars.len() && chars[i + 1] == '\'' {
                        lit.push('\'');
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                i += 1;
            }
            tokens.push(SqlToken::Literal(lit));
            continue;
        }
        // Quoted identifiers: "...", `...`, [...]
        if ch == '"' || ch == '`' || ch == '[' {
            let close = if ch == '[' { ']' } else { ch };
            let mut ident = String::new();
            ident.push(ch);
            i += 1;
            while i < chars.len() {
                ident.push(chars[i]);
                if chars[i] == close {
                    if close != ']' && i + 1 < chars.len() && chars[i + 1] == close {
                        ident.push(close);
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                i += 1;
            }
            tokens.push(SqlToken::QuotedIdent(ident));
            continue;
        }
        // Unquoted identifier, keyword, or numeric token
        if ch.is_ascii_alphanumeric() || ch == '_' {
            let mut word = String::new();
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || chars[i] == '_') {
                word.push(chars[i].to_ascii_lowercase());
                i += 1;
            }
            tokens.push(SqlToken::Word(word));
            continue;
        }
        // Punctuation/operator
        tokens.push(SqlToken::Punct(ch));
        i += 1;
    }

    // Strip optional trailing semicolons from stored DDL
    while matches!(tokens.last(), Some(SqlToken::Punct(';'))) {
        tokens.pop();
    }
    tokens
}

pub(crate) fn sql_ddl_equivalent(a: &str, b: &str) -> bool {
    tokenize_sql_canonical(a) == tokenize_sql_canonical(b)
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SchemaObjectRef {
    tbl_name: String,
    tokens: Vec<SqlToken>,
}

type SchemaObjectMap = BTreeMap<(String, String), SchemaObjectRef>;

struct ReferenceCatalog {
    base: SchemaObjectMap,
    with_insights: SchemaObjectMap,
    with_resources: SchemaObjectMap,
    full: SchemaObjectMap,
    optional_analyze_objects: SchemaObjectMap,
    sqlite_sequence: Option<SchemaObjectRef>,
}

fn read_schema_objects(conn: &Connection) -> Result<SchemaObjectMap, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT type, name, tbl_name, COALESCE(sql, '')
         FROM sqlite_master
         ORDER BY type, name",
    )?;
    let rows = stmt.query_map([], |row| {
        let obj_type: String = row.get(0)?;
        let name: String = row.get(1)?;
        let tbl_name: String = row.get(2)?;
        let sql: String = row.get(3)?;
        Ok((
            (obj_type, name),
            SchemaObjectRef {
                tbl_name,
                tokens: tokenize_sql_canonical(&sql),
            },
        ))
    })?;
    let mut map = BTreeMap::new();
    for row in rows {
        let (key, val) = row?;
        map.insert(key, val);
    }
    Ok(map)
}

fn build_reference_connection(
    with_insights: bool,
    with_resources: bool,
) -> Result<Connection, DbError> {
    let mut conn = Connection::open_in_memory()?;
    conn.execute_batch(
        "PRAGMA trusted_schema = OFF;
         PRAGMA foreign_keys = ON;
         PRAGMA recursive_triggers = ON;",
    )?;
    for stmt in schema_v1_statements() {
        conn.execute_batch(&stmt)?;
    }
    conn.pragma_update(None, "user_version", CURRENT_SCHEMA_VERSION)?;
    if with_insights {
        crate::insights::ensure(&mut conn)?;
    }
    if with_resources {
        crate::resources::ensure(&mut conn)?;
    }
    Ok(conn)
}

fn reference_catalog() -> &'static ReferenceCatalog {
    static CATALOG: OnceLock<ReferenceCatalog> = OnceLock::new();
    CATALOG.get_or_init(|| {
        let base_conn = build_reference_connection(false, false)
            .expect("reference Schema v1 base must build");
        let base = read_schema_objects(&base_conn).expect("read base sqlite_master");

        let ins_conn = build_reference_connection(true, false)
            .expect("reference Schema v1 + insights must build");
        let with_insights = read_schema_objects(&ins_conn).expect("read insights sqlite_master");

        let res_conn = build_reference_connection(false, true)
            .expect("reference Schema v1 + resources must build");
        let with_resources = read_schema_objects(&res_conn).expect("read resources sqlite_master");

        let full_conn = build_reference_connection(true, true)
            .expect("reference Schema v1 full must build");
        let full = read_schema_objects(&full_conn).expect("read full sqlite_master");

        let sqlite_sequence = with_resources
            .get(&("table".to_string(), "sqlite_sequence".to_string()))
            .cloned();

        // Populate at least one row so ANALYZE materializes sqlite_stat1 (and sqlite_stat4 if built).
        let _ = full_conn.execute_batch(
            "INSERT INTO sync_device_state (singleton_id, device_id, sync_status, updated_ms)
             VALUES (1, 'ref-device', 'disabled', 1);
             ANALYZE;",
        );
        let after_analyze =
            read_schema_objects(&full_conn).expect("read sqlite_master after ANALYZE");
        let mut optional_analyze_objects = BTreeMap::new();
        for (key, val) in after_analyze {
            if key.0 == "table" && (key.1 == "sqlite_stat1" || key.1 == "sqlite_stat4") {
                optional_analyze_objects.insert(key, val);
            }
        }

        let trigger_count = base.keys().filter(|(t, _)| t == "trigger").count();
        debug_assert_eq!(
            trigger_count, 51,
            "Schema v1 must define exactly 51 canonical triggers"
        );
        for core_table in SCHEMA_V1_CORE_TABLES {
            debug_assert!(
                base.contains_key(&("table".to_string(), (*core_table).to_string())),
                "reference Schema v1 missing core table {core_table}"
            );
        }

        ReferenceCatalog {
            base,
            with_insights,
            with_resources,
            full,
            optional_analyze_objects,
            sqlite_sequence,
        }
    })
}

pub(crate) fn check_sqlite_magic_header(path: &Path) -> Result<(), BackupError> {
    let md = fs::symlink_metadata(path)
        .map_err(|e| BackupError::CorruptDatabase(format!("cannot stat db: {e}")))?;
    if super::service::is_symlink_or_reparse(&md) || !md.is_file() {
        return Err(BackupError::CorruptDatabase(
            "database path is not a regular non-symlink file".into(),
        ));
    }
    let mut header = [0u8; 16];
    let mut f = File::open(path)
        .map_err(|e| BackupError::CorruptDatabase(format!("cannot open db: {e}")))?;
    let read = f
        .read(&mut header)
        .map_err(|e| BackupError::CorruptDatabase(format!("cannot read sqlite header: {e}")))?;
    if read != SQLITE_HEADER_MAGIC.len() || &header != SQLITE_HEADER_MAGIC {
        return Err(BackupError::CorruptDatabase(
            "database lacks valid SQLite magic header".into(),
        ));
    }
    Ok(())
}

/// Opens a staged/snapshot SQLite database strictly read-only (`trusted_schema = OFF`,
/// `query_only = ON`), validates `user_version`, compares every schema object (tables, FTS5
/// shadow tables, indexes, and all 51 triggers + supported extensions/metadata) against the
/// compiled `:memory:` reference schema, runs `integrity_check` and `foreign_key_check`, and
/// validates `library_books` relative paths and PDF digest bindings.
pub(crate) fn verify_staged_sqlite_file(
    staged_db_path: &Path,
    expected_schema_version: Option<i32>,
    expected_pdf_digests: Option<&BTreeMap<String, String>>,
) -> Result<i32, BackupError> {
    check_sqlite_magic_header(staged_db_path)?;

    let conn = Connection::open_with_flags(
        staged_db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;

    conn.execute_batch(
        "PRAGMA trusted_schema = OFF;
         PRAGMA query_only = ON;
         PRAGMA foreign_keys = ON;",
    )
    .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;

    let version: i32 = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;
    if version <= 0 {
        return Err(BackupError::CorruptDatabase(format!(
            "invalid staged database schema version: {version}"
        )));
    }
    if version > CURRENT_SCHEMA_VERSION {
        return Err(BackupError::UnsupportedSchemaVersion(version));
    }
    if let Some(expected_ver) = expected_schema_version
        && version != expected_ver
    {
        return Err(BackupError::CorruptDatabase(format!(
            "staged database schema version {version} mismatches manifest {expected_ver}"
        )));
    }

    let has_insights = crate::insights::verify_readonly(&conn)
        .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;
    let has_resources = crate::resources::verify_readonly(&conn)
        .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;

    let catalog = reference_catalog();
    let expected_map = match (has_insights, has_resources) {
        (false, false) => &catalog.base,
        (true, false) => &catalog.with_insights,
        (false, true) => &catalog.with_resources,
        (true, true) => &catalog.full,
    };

    let actual_map =
        read_schema_objects(&conn).map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;

    // 1. Every object present in the inspected DB must match the reference set (or exact optional
    //    ANALYZE/sqlite_sequence metadata). Unknown tables, views, triggers, or shadow tables fail.
    for (key, actual_obj) in &actual_map {
        if let Some(expected_obj) = expected_map.get(key) {
            if actual_obj != expected_obj {
                return Err(BackupError::CorruptDatabase(format!(
                    "schema mismatch for {} '{}'",
                    key.0, key.1
                )));
            }
            continue;
        }
        if let Some(stat_obj) = catalog.optional_analyze_objects.get(key) {
            if actual_obj != stat_obj {
                return Err(BackupError::CorruptDatabase(format!(
                    "malformed SQLite stats metadata table '{}'",
                    key.1
                )));
            }
            continue;
        }
        if has_resources
            && key.0 == "table"
            && key.1 == "sqlite_sequence"
            && let Some(seq_obj) = catalog.sqlite_sequence.as_ref()
        {
            if actual_obj != seq_obj {
                return Err(BackupError::CorruptDatabase(
                    "malformed sqlite_sequence metadata table".into(),
                ));
            }
            continue;
        }
        return Err(BackupError::CorruptDatabase(format!(
            "unsupported or unexpected schema object {} '{}'",
            key.0, key.1
        )));
    }

    // 2. Every required object in the reference set must exist in the inspected DB (except
    //    sqlite_sequence which SQLite may omit until AUTOINCREMENT is populated).
    for key in expected_map.keys() {
        if key.0 == "table" && key.1 == "sqlite_sequence" {
            continue;
        }
        if !actual_map.contains_key(key) {
            return Err(BackupError::CorruptDatabase(format!(
                "missing required Schema v1 {} '{}'",
                key.0, key.1
            )));
        }
    }

    match verify_database_integrity(&conn) {
        Ok(()) => {}
        Err(DbError::UnsupportedFutureSchema { found, .. }) => {
            return Err(BackupError::UnsupportedSchemaVersion(found));
        }
        Err(err) => return Err(BackupError::CorruptDatabase(err.to_string())),
    }

    verify_library_book_rows(&conn, expected_pdf_digests)?;

    Ok(version)
}

fn verify_library_book_rows(
    conn: &Connection,
    expected_pdf_digests: Option<&BTreeMap<String, String>>,
) -> Result<(), BackupError> {
    let mut stmt = conn
        .prepare("SELECT id, file_rel_path, file_sha256 FROM library_books")
        .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;

    for row_res in rows {
        let (book_id, rel_path, file_sha256) =
            row_res.map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;
        super::service::check_forbidden_path_syntax(&rel_path, false).map_err(|_| {
            BackupError::CorruptDatabase(format!(
                "invalid library_books.file_rel_path for book '{book_id}'"
            ))
        })?;
        validate_safe_rel_path(&rel_path).map_err(|_| {
            BackupError::CorruptDatabase(format!(
                "unsafe library_books.file_rel_path for book '{book_id}'"
            ))
        })?;
        let Some(file_name) = rel_path.strip_prefix("library/books/") else {
            return Err(BackupError::CorruptDatabase(format!(
                "library_books.file_rel_path outside library/books/ for book '{book_id}'"
            )));
        };
        if file_name.is_empty() || file_name.contains('/') || file_name.contains('\\') {
            return Err(BackupError::CorruptDatabase(format!(
                "library_books.file_rel_path must be a single file under library/books/ for book '{book_id}'"
            )));
        }
        validate_sha256_hex(&file_sha256).map_err(|_| {
            BackupError::CorruptDatabase(format!(
                "invalid library_books.file_sha256 for book '{book_id}'"
            ))
        })?;
        if let Some(pdf_map) = expected_pdf_digests
            && let Some(manifest_sha) = pdf_map.get(&rel_path)
            && !manifest_sha.eq_ignore_ascii_case(&file_sha256)
        {
            return Err(BackupError::CorruptDatabase(format!(
                "backup PDF payload hash mismatches library_books.file_sha256 for '{rel_path}'"
            )));
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_sql_tokenizer_preserves_literals_and_rejects_semantic_changes() {
        assert!(sql_ddl_equivalent(
            "CREATE TRIGGER t BEFORE UPDATE ON q BEGIN SELECT RAISE(ABORT, 'QBank immutable history'); END;",
            "create   trigger t\n  before update on q\nbegin\n  select raise(abort,'QBank immutable history');\nend"
        ));
        assert!(!sql_ddl_equivalent(
            "CREATE TRIGGER t BEFORE UPDATE ON q BEGIN SELECT RAISE(ABORT, 'QBank immutable history'); END",
            "CREATE TRIGGER t BEFORE UPDATE ON q BEGIN SELECT RAISE(ABORT, 'qbank immutable history'); END"
        ));
        assert!(!sql_ddl_equivalent(
            "CREATE TRIGGER t BEFORE UPDATE ON q BEGIN SELECT RAISE(ABORT, 'QBank immutable history'); END",
            "CREATE TRIGGER t BEFORE UPDATE ON q BEGIN SELECT 1; END"
        ));
    }

    #[test]
    fn reference_catalog_builds_all_51_triggers_and_metadata() {
        let cat = reference_catalog();
        assert_eq!(cat.base.keys().filter(|(t, _)| t == "trigger").count(), 51);
        assert!(cat.sqlite_sequence.is_some());
        assert!(cat
            .optional_analyze_objects
            .contains_key(&("table".to_string(), "sqlite_stat1".to_string())));
    }
}
