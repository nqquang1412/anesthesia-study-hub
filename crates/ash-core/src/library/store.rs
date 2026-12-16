use std::collections::BTreeSet;
use std::fmt::Write as _;
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};

use ash_storage::{StorageError, StorageLayout, validate_book_uuid, validate_safe_rel_path};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;
use unicode_normalization::char::is_combining_mark;
use uuid::Uuid;

use crate::db::fts::{fold_vietnamese_search_text, normalize_vietnamese_nfc};
use crate::db::sync_outbox::{
    enqueue_book_metadata_by_id, enqueue_bookmark_upsert_by_id, enqueue_highlight_upsert_by_id,
    enqueue_reading_position_by_book_id, enqueue_tombstone_event,
};
use crate::db::{DbError, fts, resolve_local_device_id, write_sync_tombstone};
use crate::library::pdf_engine::{PdfBookMetadata, PdfEngine, PdfError};
use crate::library::search::NormalizedRect;

pub const LIBRARY_BOOK_FTS_ENTITY_KIND: &str = "library_book";
pub const LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND: &str = "library_highlight";
pub const LIBRARY_BOOKMARK_FTS_ENTITY_KIND: &str = "library_bookmark";
pub const TOMBSTONE_TTL_MS: i64 = crate::db::TOMBSTONE_TTL_MS;
pub const HIGHLIGHT_COLORS: &[&str] = &["amber", "teal", "emerald", "cobalt", "rose"];

const PDF_STREAM_BUFFER_BYTES: usize = 64 * 1024;
const PDF_HEADER_SEARCH_WINDOW: usize = 1024;
const PDF_MAGIC_PREFIX: &[u8; 5] = b"%PDF-";
const MIN_ZOOM_PERMILLE: i32 = 250;
const MAX_ZOOM_PERMILLE: i32 = 5000;
const MAX_SCROLL_OFFSET_PERMILLE: i32 = 1000;
const MAX_SUGGESTED_TERM_TAGS: usize = 6;
const MIN_TERM_TAG_CHARS: usize = 3;
const MAX_TERM_TAG_CHARS: usize = 48;

#[cfg(windows)]
use std::os::windows::fs::MetadataExt;

#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

pub type NormalizedHighlightRect = NormalizedRect;

#[derive(Debug, Error)]
pub enum LibraryStoreError {
    #[error("invalid input: {0}")]
    InvalidInput(&'static str),
    #[error("invalid PDF file: missing %PDF- header")]
    InvalidPdfHeader,
    #[error("library book not found: {0}")]
    BookNotFound(String),
    #[error("library highlight not found: {0}")]
    HighlightNotFound(String),
    #[error("library bookmark not found: {0}")]
    BookmarkNotFound(String),
    #[error("book has {0} active flashcard(s) referencing its highlights")]
    BookReferencedByFlashcards(usize),
    #[error("database error: {0}")]
    Db(#[from] DbError),
    #[error("storage error: {0}")]
    Storage(#[from] StorageError),
    #[error("pdf engine error: {0}")]
    Pdf(#[from] PdfError),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

impl From<rusqlite::Error> for LibraryStoreError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Db(DbError::Sqlite(err))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryBookRecord {
    pub id: String,
    pub title: String,
    pub authors: String,
    pub citation_aliases: Vec<String>,
    pub page_label_offset: i32,
    pub file_rel_path: String,
    pub file_sha256: String,
    pub page_count: u32,
    pub file_size_bytes: u64,
    pub last_opened_ms: Option<i64>,
    pub created_ms: i64,
    pub updated_ms: i64,
    #[serde(default)]
    pub last_read_page_index: Option<u32>,
    #[serde(default)]
    pub highlight_count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookImportResult {
    pub book: LibraryBookRecord,
    pub deduplicated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingPositionRecord {
    pub book_id: String,
    pub page_index: u32,
    pub scroll_offset_permille: i32,
    pub zoom_permille: i32,
    pub updated_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryBookmarkRecord {
    pub id: String,
    pub book_id: String,
    pub page_index: u32,
    pub label: String,
    pub created_ms: i64,
    pub updated_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryHighlightRecord {
    pub id: String,
    pub book_id: String,
    pub page_index: u32,
    pub rects: Vec<NormalizedHighlightRect>,
    pub color_key: String,
    pub quoted_text: String,
    pub note_text: String,
    pub term_tags: Vec<String>,
    pub created_ms: i64,
    pub updated_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateBookMetadataInput {
    pub title: String,
    pub authors: String,
    pub citation_aliases: Vec<String>,
    pub page_label_offset: i32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateHighlightInput {
    pub book_id: String,
    pub page_index: u32,
    pub rects: Vec<NormalizedHighlightRect>,
    pub color_key: String,
    pub quoted_text: String,
    pub note_text: String,
    pub term_tags: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateHighlightInput {
    pub color_key: String,
    pub note_text: String,
    pub term_tags: Vec<String>,
}

struct FileCleanupGuard {
    path: PathBuf,
    armed: bool,
}

impl FileCleanupGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for FileCleanupGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn is_symlink_or_reparse(md: &fs::Metadata) -> bool {
    #[cfg(windows)]
    if (md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
        return true;
    }
    md.file_type().is_symlink()
}

fn ensure_safe_dir(dir: &Path) -> Result<(), LibraryStoreError> {
    let md = fs::symlink_metadata(dir)?;
    if is_symlink_or_reparse(&md) {
        return Err(StorageError::SymlinkDetected(dir.to_path_buf()).into());
    }
    if !md.is_dir() {
        return Err(StorageError::ForbiddenRoot(format!(
            "expected directory at {}",
            dir.display()
        ))
        .into());
    }
    Ok(())
}

fn ensure_safe_regular_file(path: &Path) -> Result<(), LibraryStoreError> {
    let md = fs::symlink_metadata(path)?;
    if is_symlink_or_reparse(&md) {
        return Err(StorageError::SymlinkDetected(path.to_path_buf()).into());
    }
    if !md.is_file() {
        return Err(LibraryStoreError::InvalidInput(
            "path must point to a regular file",
        ));
    }
    Ok(())
}

fn ensure_path_not_symlink(path: &Path) -> Result<(), LibraryStoreError> {
    match fs::symlink_metadata(path) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) {
                return Err(StorageError::SymlinkDetected(path.to_path_buf()).into());
            }
            if md.is_dir() {
                return Err(LibraryStoreError::InvalidInput(
                    "destination path is a directory",
                ));
            }
            Ok(())
        }
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
        Err(err) => Err(LibraryStoreError::Io(err)),
    }
}

fn validate_non_negative_timestamp(ts_ms: i64) -> Result<(), LibraryStoreError> {
    if ts_ms < 0 {
        return Err(LibraryStoreError::InvalidInput(
            "timestamp must be non-negative",
        ));
    }
    Ok(())
}

fn validate_non_empty_id(id: &str, err_msg: &'static str) -> Result<(), LibraryStoreError> {
    if id.trim().is_empty() {
        return Err(LibraryStoreError::InvalidInput(err_msg));
    }
    Ok(())
}

fn encode_sha256_hex(hasher: Sha256) -> String {
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for byte in digest {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn read_header_window(file: &mut File, buf: &mut [u8; PDF_HEADER_SEARCH_WINDOW]) -> Result<usize, LibraryStoreError> {
    let mut total = 0usize;
    while total < buf.len() {
        let n = file.read(&mut buf[total..])?;
        if n == 0 {
            break;
        }
        total += n;
    }
    Ok(total)
}

fn has_pdf_magic_header(window: &[u8]) -> bool {
    window
        .windows(PDF_MAGIC_PREFIX.len())
        .any(|w| w == PDF_MAGIC_PREFIX)
}

fn stream_hash_existing_pdf(path: &Path) -> Result<(String, u64), LibraryStoreError> {
    let mut file = File::open(path)?;
    let mut header = [0u8; PDF_HEADER_SEARCH_WINDOW];
    let header_len = read_header_window(&mut file, &mut header)?;
    if !has_pdf_magic_header(&header[..header_len]) {
        return Err(LibraryStoreError::InvalidPdfHeader);
    }

    let mut hasher = Sha256::new();
    hasher.update(&header[..header_len]);
    let mut total_bytes = header_len as u64;

    let mut buf = vec![0u8; PDF_STREAM_BUFFER_BYTES];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total_bytes = total_bytes.saturating_add(n as u64);
    }

    Ok((encode_sha256_hex(hasher), total_bytes))
}

fn stream_copy_pdf_to_temp(
    source_path: &Path,
    tmp_path: &Path,
) -> Result<(String, u64), LibraryStoreError> {
    let mut src_file = File::open(source_path)?;
    let mut header = [0u8; PDF_HEADER_SEARCH_WINDOW];
    let header_len = read_header_window(&mut src_file, &mut header)?;
    if !has_pdf_magic_header(&header[..header_len]) {
        return Err(LibraryStoreError::InvalidPdfHeader);
    }

    let mut tmp_file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(tmp_path)?;

    let mut hasher = Sha256::new();
    tmp_file.write_all(&header[..header_len])?;
    hasher.update(&header[..header_len]);
    let mut total_bytes = header_len as u64;

    let mut buf = vec![0u8; PDF_STREAM_BUFFER_BYTES];
    loop {
        let n = src_file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        tmp_file.write_all(&buf[..n])?;
        hasher.update(&buf[..n]);
        total_bytes = total_bytes.saturating_add(n as u64);
    }

    tmp_file.sync_all()?;
    Ok((encode_sha256_hex(hasher), total_bytes))
}

fn resolve_file_size_on_disk(layout: &StorageLayout, rel_path: &str) -> u64 {
    let Ok(safe_rel) = validate_safe_rel_path(rel_path) else {
        return 0;
    };
    let abs = layout.root.join(safe_rel);
    fs::symlink_metadata(&abs)
        .ok()
        .filter(|md| !is_symlink_or_reparse(md) && md.is_file())
        .map(|md| md.len())
        .unwrap_or(0)
}

fn restore_existing_book_file_if_missing_or_corrupt(
    layout: &StorageLayout,
    existing_rel_path: &str,
    candidate_path: &Path,
    expected_bytes: u64,
) -> Result<bool, LibraryStoreError> {
    let safe_rel = validate_safe_rel_path(existing_rel_path)?;
    let existing_dest = layout.root.join(safe_rel);
    ensure_path_not_symlink(&existing_dest)?;

    let needs_restore = match fs::symlink_metadata(&existing_dest) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) {
                return Err(LibraryStoreError::Storage(StorageError::SymlinkDetected(
                    existing_dest,
                )));
            }
            if !md.is_file() {
                return Err(LibraryStoreError::InvalidInput(
                    "existing book path is not a regular file",
                ));
            }
            md.len() == 0 || md.len() != expected_bytes
        }
        Err(err) if err.kind() == ErrorKind::NotFound => true,
        Err(err) => return Err(LibraryStoreError::Io(err)),
    };

    if !needs_restore || is_same_destination_path(candidate_path, &existing_dest) {
        return Ok(false);
    }

    if let Some(parent) = existing_dest.parent() {
        ensure_safe_dir(parent)?;
    }
    ensure_path_not_symlink(&existing_dest)?;
    fs::rename(candidate_path, &existing_dest)?;
    Ok(true)
}

fn is_same_destination_path(staged: &Path, dest: &Path) -> bool {
    let (Some(staged_parent), Some(dest_parent)) = (staged.parent(), dest.parent()) else {
        return false;
    };
    let (Some(staged_name), Some(dest_name)) = (staged.file_name(), dest.file_name()) else {
        return false;
    };
    let Ok(canon_staged_parent) = fs::canonicalize(staged_parent) else {
        return false;
    };
    let Ok(canon_dest_parent) = fs::canonicalize(dest_parent) else {
        return false;
    };
    if canon_staged_parent != canon_dest_parent {
        return false;
    }
    #[cfg(windows)]
    {
        staged_name
            .to_string_lossy()
            .eq_ignore_ascii_case(&dest_name.to_string_lossy())
    }
    #[cfg(not(windows))]
    {
        staged_name == dest_name
    }
}

fn is_inside_dir(candidate: &Path, dir: &Path) -> bool {
    let Some(parent) = candidate.parent() else {
        return false;
    };
    let (Ok(canon_parent), Ok(canon_dir)) = (fs::canonicalize(parent), fs::canonicalize(dir))
    else {
        return false;
    };
    canon_parent == canon_dir
}

fn normalize_string_list_nfc(items: &[String]) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for raw in items {
        let trimmed = normalize_vietnamese_nfc(raw.trim());
        if trimmed.is_empty() {
            continue;
        }
        let key = trimmed.to_lowercase();
        if seen.insert(key) {
            out.push(trimmed);
        }
    }
    out
}

fn resolve_imported_title(
    pdf_title: Option<&str>,
    fallback_filename: Option<&str>,
) -> String {
    if let Some(title) = pdf_title {
        let cleaned = normalize_vietnamese_nfc(title.trim());
        if !cleaned.is_empty() {
            return cleaned;
        }
    }
    if let Some(raw_name) = fallback_filename {
        let stem = Path::new(raw_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(raw_name);
        let cleaned = normalize_vietnamese_nfc(stem.trim());
        if !cleaned.is_empty() {
            return cleaned;
        }
    }
    "Untitled PDF".to_string()
}

fn row_to_book_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<LibraryBookRecord> {
    let aliases_json: String = row.get(3)?;
    let citation_aliases: Vec<String> = serde_json::from_str(&aliases_json).unwrap_or_default();
    let page_count_raw: i64 = row.get(7)?;
    let page_count = u32::try_from(page_count_raw.max(1)).unwrap_or(u32::MAX);
    let last_read_raw: Option<i64> = row.get(11)?;
    let last_read_page_index = last_read_raw
        .and_then(|v| u32::try_from(v.max(0)).ok())
        .map(|v| v.min(page_count.saturating_sub(1)));
    let highlight_count_raw: i64 = row.get(12)?;
    let highlight_count = u32::try_from(highlight_count_raw.max(0)).unwrap_or(u32::MAX);

    Ok(LibraryBookRecord {
        id: row.get(0)?,
        title: row.get(1)?,
        authors: row.get(2)?,
        citation_aliases,
        page_label_offset: row.get(4)?,
        file_rel_path: row.get(5)?,
        file_sha256: row.get(6)?,
        page_count,
        file_size_bytes: 0,
        last_opened_ms: row.get(8)?,
        created_ms: row.get(9)?,
        updated_ms: row.get(10)?,
        last_read_page_index,
        highlight_count,
    })
}

fn find_book_by_sha256(
    conn: &Connection,
    sha256: &str,
) -> Result<Option<LibraryBookRecord>, LibraryStoreError> {
    let record = conn
        .query_row(
            "SELECT lb.id, lb.title, lb.authors, lb.citation_aliases_json, lb.page_label_offset,
                    lb.file_rel_path, lb.file_sha256, lb.page_count, lb.last_opened_ms, lb.created_ms, lb.updated_ms,
                    rp.page_index,
                    (SELECT COUNT(*) FROM library_highlights AS lh
                     WHERE lh.book_id = lb.id AND lh.deleted_at_ms IS NULL) AS highlight_count
             FROM library_books AS lb
             LEFT JOIN reading_positions AS rp ON rp.book_id = lb.id
             WHERE lb.file_sha256 = ?1
             LIMIT 1",
            params![sha256],
            row_to_book_record,
        )
        .optional()?;
    Ok(record)
}

pub fn upsert_book_fts(conn: &Connection, book: &LibraryBookRecord) -> Result<(), LibraryStoreError> {
    let mut body_parts = Vec::new();
    if !book.authors.trim().is_empty() {
        body_parts.push(book.authors.as_str());
    }
    let aliases_joined = book.citation_aliases.join(" ");
    if !aliases_joined.trim().is_empty() {
        body_parts.push(aliases_joined.as_str());
    }
    let body = body_parts.join("\n");
    fts::upsert_search_document(
        conn,
        LIBRARY_BOOK_FTS_ENTITY_KIND,
        &book.id,
        &book.title,
        &body,
    )?;
    Ok(())
}

pub fn upsert_bookmark_fts(
    conn: &Connection,
    bookmark: &LibraryBookmarkRecord,
    book_title: &str,
) -> Result<(), LibraryStoreError> {
    let title = if bookmark.label.is_empty() {
        format!("{book_title} p.{}", bookmark.page_index + 1)
    } else {
        bookmark.label.clone()
    };
    let body = format!("{book_title}\np.{}", bookmark.page_index + 1);
    fts::upsert_search_document(
        conn,
        LIBRARY_BOOKMARK_FTS_ENTITY_KIND,
        &bookmark.id,
        &title,
        &body,
    )?;
    Ok(())
}

pub fn upsert_highlight_fts(
    conn: &Connection,
    highlight: &LibraryHighlightRecord,
    book_title: &str,
) -> Result<(), LibraryStoreError> {
    let mut body_parts = Vec::new();
    if !highlight.quoted_text.trim().is_empty() {
        body_parts.push(highlight.quoted_text.as_str());
    }
    if !highlight.note_text.trim().is_empty() {
        body_parts.push(highlight.note_text.as_str());
    }
    let tags_joined = highlight.term_tags.join(" ");
    if !tags_joined.trim().is_empty() {
        body_parts.push(tags_joined.as_str());
    }
    let body = body_parts.join("\n");
    fts::upsert_search_document(
        conn,
        LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND,
        &highlight.id,
        book_title,
        &body,
    )?;
    Ok(())
}

fn inspect_pdf_metadata_and_close(
    pdf_engine: &PdfEngine,
    book_id: Uuid,
    pdf_path: &Path,
) -> Result<PdfBookMetadata, LibraryStoreError> {
    let open_res = pdf_engine.open_book(book_id, pdf_path.to_path_buf());
    let _ = pdf_engine.close_book(book_id);
    Ok(open_res?)
}

struct PreparedImport {
    book_id: Uuid,
    file_rel_path: String,
    file_sha256: String,
    file_size_bytes: u64,
    title: String,
    authors: String,
    page_count: u32,
}

fn persist_imported_book(
    conn: &mut Connection,
    layout: &StorageLayout,
    prepared: PreparedImport,
    now_ms: i64,
) -> Result<BookImportResult, LibraryStoreError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if let Some(mut existing) = find_book_by_sha256(&tx, &prepared.file_sha256)? {
        existing.file_size_bytes = resolve_file_size_on_disk(layout, &existing.file_rel_path);
        return Ok(BookImportResult {
            book: existing,
            deduplicated: true,
        });
    }

    let id = prepared.book_id.to_string();
    let citation_aliases: Vec<String> = Vec::new();
    let citation_aliases_json = "[]";
    tx.execute(
        "INSERT INTO library_books (
            id, title, authors, citation_aliases_json, page_label_offset,
            file_rel_path, file_sha256, page_count, drive_file_id,
            last_opened_ms, created_ms, updated_ms
         ) VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6, ?7, NULL, NULL, ?8, 0)",
        params![
            &id,
            &prepared.title,
            &prepared.authors,
            citation_aliases_json,
            &prepared.file_rel_path,
            &prepared.file_sha256,
            i64::from(prepared.page_count),
            now_ms,
        ],
    )?;

    let book = LibraryBookRecord {
        id,
        title: prepared.title,
        authors: prepared.authors,
        citation_aliases,
        page_label_offset: 0,
        file_rel_path: prepared.file_rel_path,
        file_sha256: prepared.file_sha256,
        page_count: prepared.page_count,
        file_size_bytes: prepared.file_size_bytes,
        last_opened_ms: None,
        created_ms: now_ms,
        updated_ms: 0,
        last_read_page_index: None,
        highlight_count: 0,
    };
    upsert_book_fts(&tx, &book)?;
    tx.commit()?;

    Ok(BookImportResult {
        book,
        deduplicated: false,
    })
}

struct StagedDestPdf<'a> {
    book_id: Uuid,
    dest_path: &'a Path,
    sha256: String,
    total_bytes: u64,
    fallback_filename: Option<&'a str>,
    now_ms: i64,
}

struct CopyImportSpec<'a> {
    book_id: Uuid,
    source_path: &'a Path,
    fallback_filename: Option<&'a str>,
    now_ms: i64,
}

fn finalize_import_from_dest_file(
    conn: &mut Connection,
    layout: &StorageLayout,
    pdf_engine: &PdfEngine,
    staged: StagedDestPdf<'_>,
    dest_guard: &mut FileCleanupGuard,
) -> Result<BookImportResult, LibraryStoreError> {
    if let Some(mut existing) = find_book_by_sha256(conn, &staged.sha256)? {
        if restore_existing_book_file_if_missing_or_corrupt(
            layout,
            &existing.file_rel_path,
            staged.dest_path,
            staged.total_bytes,
        )? {
            dest_guard.disarm();
        }
        existing.file_size_bytes = resolve_file_size_on_disk(layout, &existing.file_rel_path);
        return Ok(BookImportResult {
            book: existing,
            deduplicated: true,
        });
    }

    let pdf_meta = inspect_pdf_metadata_and_close(pdf_engine, staged.book_id, staged.dest_path)?;
    let book_id_str = staged.book_id.to_string();
    let file_rel_path = format!("library/books/{book_id_str}.pdf");
    let title = resolve_imported_title(pdf_meta.title.as_deref(), staged.fallback_filename);
    let authors = pdf_meta
        .author
        .as_deref()
        .map(|a| normalize_vietnamese_nfc(a.trim()))
        .unwrap_or_default();

    let result = persist_imported_book(
        conn,
        layout,
        PreparedImport {
            book_id: staged.book_id,
            file_rel_path,
            file_sha256: staged.sha256,
            file_size_bytes: staged.total_bytes,
            title,
            authors,
            page_count: pdf_meta.page_count,
        },
        staged.now_ms,
    )?;

    if !result.deduplicated {
        dest_guard.disarm();
    }
    Ok(result)
}

fn copy_and_finalize_import(
    conn: &mut Connection,
    layout: &StorageLayout,
    pdf_engine: &PdfEngine,
    spec: CopyImportSpec<'_>,
    mut staged_guard: Option<FileCleanupGuard>,
) -> Result<BookImportResult, LibraryStoreError> {
    let book_id_str = spec.book_id.to_string();
    let tmp_path = layout
        .library_books_dir
        .join(format!(".tmp.{book_id_str}"));
    let dest_path = layout
        .library_books_dir
        .join(format!("{book_id_str}.pdf"));
    ensure_path_not_symlink(&dest_path)?;

    let mut tmp_guard = FileCleanupGuard::new(tmp_path.clone());
    let (sha256, total_bytes) = stream_copy_pdf_to_temp(spec.source_path, &tmp_path)?;

    if let Some(mut existing) = find_book_by_sha256(conn, &sha256)? {
        if restore_existing_book_file_if_missing_or_corrupt(
            layout,
            &existing.file_rel_path,
            &tmp_path,
            total_bytes,
        )? {
            tmp_guard.disarm();
            if let Some(mut guard) = staged_guard.take() {
                let _ = fs::remove_file(&guard.path);
                guard.disarm();
            }
        }
        existing.file_size_bytes = resolve_file_size_on_disk(layout, &existing.file_rel_path);
        return Ok(BookImportResult {
            book: existing,
            deduplicated: true,
        });
    }

    ensure_path_not_symlink(&dest_path)?;
    fs::rename(&tmp_path, &dest_path)?;
    tmp_guard.disarm();
    if let Some(mut guard) = staged_guard.take() {
        let _ = fs::remove_file(&guard.path);
        guard.disarm();
    }

    let mut dest_guard = FileCleanupGuard::new(dest_path.clone());
    finalize_import_from_dest_file(
        conn,
        layout,
        pdf_engine,
        StagedDestPdf {
            book_id: spec.book_id,
            dest_path: &dest_path,
            sha256,
            total_bytes,
            fallback_filename: spec.fallback_filename,
            now_ms: spec.now_ms,
        },
        &mut dest_guard,
    )
}

pub fn import_pdf_book_from_path(
    conn: &mut Connection,
    layout: &StorageLayout,
    pdf_engine: &PdfEngine,
    source_path: &Path,
    now_ms: i64,
) -> Result<BookImportResult, LibraryStoreError> {
    validate_non_negative_timestamp(now_ms)?;
    ensure_safe_dir(&layout.library_books_dir)?;
    ensure_safe_regular_file(source_path)?;

    let book_id = Uuid::new_v4();
    let fallback_name = source_path.file_name().and_then(|s| s.to_str());
    copy_and_finalize_import(
        conn,
        layout,
        pdf_engine,
        CopyImportSpec {
            book_id,
            source_path,
            fallback_filename: fallback_name,
            now_ms,
        },
        None,
    )
}

pub fn register_imported_pdf_in_library(
    conn: &mut Connection,
    layout: &StorageLayout,
    pdf_engine: &PdfEngine,
    book_id: Uuid,
    staged_pdf_path: &Path,
    display_filename: Option<&str>,
    now_ms: i64,
) -> Result<BookImportResult, LibraryStoreError> {
    validate_non_negative_timestamp(now_ms)?;
    ensure_safe_dir(&layout.library_books_dir)?;
    ensure_safe_regular_file(staged_pdf_path)?;

    let book_id_str = book_id.to_string();
    validate_book_uuid(&book_id_str)?;
    let file_rel_path = format!("library/books/{book_id_str}.pdf");
    let dest_path = layout
        .library_books_dir
        .join(format!("{book_id_str}.pdf"));

    let already_exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM library_books WHERE id = ?1 OR file_rel_path = ?2 LIMIT 1",
            params![&book_id_str, &file_rel_path],
            |row| row.get(0),
        )
        .optional()?;
    if already_exists.is_some() {
        return Err(LibraryStoreError::InvalidInput(
            "book_id is already registered in library",
        ));
    }

    let fallback_name =
        display_filename.or_else(|| staged_pdf_path.file_name().and_then(|s| s.to_str()));

    if is_same_destination_path(staged_pdf_path, &dest_path) {
        let mut dest_guard = FileCleanupGuard::new(dest_path.clone());
        let (sha256, total_bytes) = stream_hash_existing_pdf(&dest_path)?;
        return finalize_import_from_dest_file(
            conn,
            layout,
            pdf_engine,
            StagedDestPdf {
                book_id,
                dest_path: &dest_path,
                sha256,
                total_bytes,
                fallback_filename: fallback_name,
                now_ms,
            },
            &mut dest_guard,
        );
    }

    let staged_inside_books_dir = is_inside_dir(staged_pdf_path, &layout.library_books_dir);
    let staged_owned_by_existing = if staged_inside_books_dir {
        staged_pdf_path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|name| format!("library/books/{name}"))
            .map(|rel| {
                conn.query_row(
                    "SELECT 1 FROM library_books WHERE file_rel_path = ?1 LIMIT 1",
                    params![rel],
                    |row| row.get::<_, i64>(0),
                )
                .optional()
            })
            .transpose()?
            .flatten()
            .is_some()
    } else {
        false
    };
    let staged_guard = if staged_inside_books_dir && !staged_owned_by_existing {
        Some(FileCleanupGuard::new(staged_pdf_path.to_path_buf()))
    } else {
        None
    };

    copy_and_finalize_import(
        conn,
        layout,
        pdf_engine,
        CopyImportSpec {
            book_id,
            source_path: staged_pdf_path,
            fallback_filename: fallback_name,
            now_ms,
        },
        staged_guard,
    )
}

pub fn list_library_books(conn: &Connection) -> Result<Vec<LibraryBookRecord>, LibraryStoreError> {
    let mut stmt = conn.prepare(
        "SELECT lb.id, lb.title, lb.authors, lb.citation_aliases_json, lb.page_label_offset,
                lb.file_rel_path, lb.file_sha256, lb.page_count, lb.last_opened_ms, lb.created_ms, lb.updated_ms,
                rp.page_index,
                (SELECT COUNT(*) FROM library_highlights AS lh
                 WHERE lh.book_id = lb.id AND lh.deleted_at_ms IS NULL) AS highlight_count
         FROM library_books AS lb
         LEFT JOIN reading_positions AS rp ON rp.book_id = lb.id
         ORDER BY
             CASE WHEN lb.last_opened_ms IS NOT NULL THEN 0 ELSE 1 END ASC,
             COALESCE(lb.last_opened_ms, lb.created_ms) DESC,
             lb.updated_ms DESC,
             lb.id ASC",
    )?;
    let rows = stmt
        .query_map([], row_to_book_record)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn get_library_book(
    conn: &Connection,
    book_id: &str,
) -> Result<Option<LibraryBookRecord>, LibraryStoreError> {
    if book_id.trim().is_empty() {
        return Ok(None);
    }
    let record = conn
        .query_row(
            "SELECT lb.id, lb.title, lb.authors, lb.citation_aliases_json, lb.page_label_offset,
                    lb.file_rel_path, lb.file_sha256, lb.page_count, lb.last_opened_ms, lb.created_ms, lb.updated_ms,
                    rp.page_index,
                    (SELECT COUNT(*) FROM library_highlights AS lh
                     WHERE lh.book_id = lb.id AND lh.deleted_at_ms IS NULL) AS highlight_count
             FROM library_books AS lb
             LEFT JOIN reading_positions AS rp ON rp.book_id = lb.id
             WHERE lb.id = ?1",
            params![book_id],
            row_to_book_record,
        )
        .optional()?;
    Ok(record)
}

pub fn update_library_book_metadata(
    conn: &mut Connection,
    book_id: &str,
    input: UpdateBookMetadataInput,
    now_ms: i64,
) -> Result<LibraryBookRecord, LibraryStoreError> {
    validate_non_negative_timestamp(now_ms)?;
    validate_non_empty_id(book_id, "book_id cannot be empty")?;

    let title = normalize_vietnamese_nfc(input.title.trim());
    if title.is_empty() {
        return Err(LibraryStoreError::InvalidInput("book title cannot be empty"));
    }
    let authors = normalize_vietnamese_nfc(input.authors.trim());
    let citation_aliases = normalize_string_list_nfc(&input.citation_aliases);
    let aliases_json = serde_json::to_string(&citation_aliases)
        .map_err(|_| LibraryStoreError::InvalidInput("failed to serialize citation_aliases"))?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let changed = tx.execute(
        "UPDATE library_books
         SET title = ?1, authors = ?2, citation_aliases_json = ?3,
             page_label_offset = ?4, updated_ms = ?5
         WHERE id = ?6",
        params![
            &title,
            &authors,
            &aliases_json,
            input.page_label_offset,
            now_ms,
            book_id
        ],
    )?;
    if changed == 0 {
        return Err(LibraryStoreError::BookNotFound(book_id.to_string()));
    }

    let updated = get_library_book(&tx, book_id)?
        .ok_or_else(|| LibraryStoreError::BookNotFound(book_id.to_string()))?;
    upsert_book_fts(&tx, &updated)?;

    let mut bm_stmt = tx.prepare(
        "SELECT id, book_id, page_index, label, created_ms, updated_ms
         FROM library_bookmarks
         WHERE book_id = ?1 AND deleted_at_ms IS NULL",
    )?;
    let active_bookmarks: Vec<LibraryBookmarkRecord> = bm_stmt
        .query_map(params![book_id], |row| {
            let page_raw: i64 = row.get(2)?;
            Ok(LibraryBookmarkRecord {
                id: row.get(0)?,
                book_id: row.get(1)?,
                page_index: u32::try_from(page_raw.max(0)).unwrap_or(0),
                label: row.get(3)?,
                created_ms: row.get(4)?,
                updated_ms: row.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(bm_stmt);
    for bm in &active_bookmarks {
        upsert_bookmark_fts(&tx, bm, &updated.title)?;
    }

    let mut hl_stmt = tx.prepare(
        "SELECT id, book_id, page_index, rects_json, color_key, quoted_text,
                note_text, term_tags_json, created_ms, updated_ms
         FROM library_highlights
         WHERE book_id = ?1 AND deleted_at_ms IS NULL",
    )?;
    let active_highlights: Vec<LibraryHighlightRecord> = hl_stmt
        .query_map(params![book_id], row_to_highlight_record)?
        .collect::<Result<Vec<_>, _>>()?;
    drop(hl_stmt);
    for hl in &active_highlights {
        upsert_highlight_fts(&tx, hl, &updated.title)?;
    }

    enqueue_book_metadata_by_id(&tx, book_id, now_ms)?;
    tx.commit()?;
    Ok(updated)
}

pub fn delete_library_book(
    conn: &mut Connection,
    layout: &StorageLayout,
    pdf_engine: &PdfEngine,
    book_id: &str,
    now_ms: i64,
) -> Result<(), LibraryStoreError> {
    validate_non_negative_timestamp(now_ms)?;
    validate_non_empty_id(book_id, "book_id cannot be empty")?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let file_rel_path: String = tx
        .query_row(
            "SELECT file_rel_path FROM library_books WHERE id = ?1",
            params![book_id],
            |row| row.get(0),
        )
        .optional()?
        .ok_or_else(|| LibraryStoreError::BookNotFound(book_id.to_string()))?;

    let safe_rel = validate_safe_rel_path(&file_rel_path)?;
    let disk_path = layout.root.join(safe_rel);
    ensure_path_not_symlink(&disk_path)?;

    let active_flashcard_refs: i64 = tx.query_row(
        "SELECT COUNT(*)
         FROM flashcards f
         INNER JOIN library_highlights h ON h.id = f.source_highlight_id
         WHERE h.book_id = ?1 AND f.deleted_at_ms IS NULL",
        params![book_id],
        |row| row.get(0),
    )?;
    if active_flashcard_refs > 0 {
        let count = usize::try_from(active_flashcard_refs).unwrap_or(usize::MAX);
        return Err(LibraryStoreError::BookReferencedByFlashcards(count));
    }

    let source_device_id = resolve_local_device_id(&tx)?;

    let mut bm_stmt =
        tx.prepare("SELECT id, deleted_at_ms FROM library_bookmarks WHERE book_id = ?1")?;
    let bookmark_rows: Vec<(String, Option<i64>)> = bm_stmt
        .query_map(params![book_id], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(bm_stmt);

    for (bm_id, deleted_at) in &bookmark_rows {
        if deleted_at.is_none() {
            write_sync_tombstone(&tx, "library_bookmark", bm_id, now_ms, &source_device_id)?;
            enqueue_tombstone_event(&tx, "library_bookmark", bm_id, now_ms, &source_device_id)?;
        }
        fts::delete_search_document(&tx, LIBRARY_BOOKMARK_FTS_ENTITY_KIND, bm_id)?;
    }

    let mut hl_stmt =
        tx.prepare("SELECT id, deleted_at_ms FROM library_highlights WHERE book_id = ?1")?;
    let highlight_rows: Vec<(String, Option<i64>)> = hl_stmt
        .query_map(params![book_id], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(hl_stmt);

    for (hl_id, deleted_at) in &highlight_rows {
        if deleted_at.is_none() {
            write_sync_tombstone(&tx, "library_highlight", hl_id, now_ms, &source_device_id)?;
            enqueue_tombstone_event(&tx, "library_highlight", hl_id, now_ms, &source_device_id)?;
        }
        fts::delete_search_document(&tx, LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND, hl_id)?;
    }

    // Detach any soft-deleted flashcards referencing this book's highlights before hard deletion.
    tx.execute(
        "UPDATE flashcards
         SET source_highlight_id = NULL
         WHERE deleted_at_ms IS NOT NULL
           AND source_highlight_id IN (SELECT id FROM library_highlights WHERE book_id = ?1)",
        params![book_id],
    )?;

    fts::delete_search_document(&tx, LIBRARY_BOOK_FTS_ENTITY_KIND, book_id)?;

    tx.execute(
        "DELETE FROM reading_positions WHERE book_id = ?1",
        params![book_id],
    )?;
    tx.execute(
        "DELETE FROM library_bookmarks WHERE book_id = ?1",
        params![book_id],
    )?;
    tx.execute(
        "DELETE FROM library_highlights WHERE book_id = ?1",
        params![book_id],
    )?;
    tx.execute("DELETE FROM library_books WHERE id = ?1", params![book_id])?;

    tx.commit()?;

    if let Ok(book_uuid) = Uuid::parse_str(book_id) {
        let _ = pdf_engine.close_book(book_uuid);
    }

    match fs::symlink_metadata(&disk_path) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) {
                return Err(StorageError::SymlinkDetected(disk_path).into());
            }
            if md.is_file() {
                fs::remove_file(&disk_path)?;
            }
        }
        Err(err) if err.kind() == ErrorKind::NotFound => {}
        Err(err) => return Err(LibraryStoreError::Io(err)),
    }

    let cover_path = layout.library_covers_dir.join(format!("{book_id}.png"));
    if let Ok(md) = fs::symlink_metadata(&cover_path)
        && !is_symlink_or_reparse(&md)
        && md.is_file()
    {
        let _ = fs::remove_file(&cover_path);
    }

    Ok(())
}

pub fn upsert_reading_position(
    conn: &Connection,
    book_id: &str,
    page_index: u32,
    scroll_offset_permille: i32,
    zoom_permille: i32,
    now_ms: i64,
) -> Result<ReadingPositionRecord, LibraryStoreError> {
    validate_non_negative_timestamp(now_ms)?;
    validate_non_empty_id(book_id, "book_id cannot be empty")?;

    conn.execute_batch("SAVEPOINT ash_reading_pos_upsert")?;
    let res = (|| -> Result<ReadingPositionRecord, LibraryStoreError> {
        let page_count_raw: Option<i64> = conn
            .query_row(
                "SELECT page_count FROM library_books WHERE id = ?1",
                params![book_id],
                |row| row.get(0),
            )
            .optional()?;
        let page_count = page_count_raw
            .and_then(|c| u32::try_from(c).ok())
            .filter(|&c| c > 0)
            .ok_or_else(|| LibraryStoreError::BookNotFound(book_id.to_string()))?;

        let clamped_page = page_index.min(page_count.saturating_sub(1));
        let clamped_scroll = scroll_offset_permille.clamp(0, MAX_SCROLL_OFFSET_PERMILLE);
        let clamped_zoom = zoom_permille.clamp(MIN_ZOOM_PERMILLE, MAX_ZOOM_PERMILLE);

        conn.execute(
            "INSERT INTO reading_positions (
                book_id, page_index, scroll_offset_permille, zoom_permille, updated_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(book_id) DO UPDATE SET
                page_index = excluded.page_index,
                scroll_offset_permille = excluded.scroll_offset_permille,
                zoom_permille = excluded.zoom_permille,
                updated_ms = excluded.updated_ms",
            params![
                book_id,
                i64::from(clamped_page),
                clamped_scroll,
                clamped_zoom,
                now_ms
            ],
        )?;

        conn.execute(
            "UPDATE library_books SET last_opened_ms = ?1 WHERE id = ?2",
            params![now_ms, book_id],
        )?;
        enqueue_reading_position_by_book_id(conn, book_id, now_ms)?;

        Ok(ReadingPositionRecord {
            book_id: book_id.to_string(),
            page_index: clamped_page,
            scroll_offset_permille: clamped_scroll,
            zoom_permille: clamped_zoom,
            updated_ms: now_ms,
        })
    })();

    match res {
        Ok(record) => {
            conn.execute_batch("RELEASE SAVEPOINT ash_reading_pos_upsert")?;
            Ok(record)
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT ash_reading_pos_upsert; RELEASE SAVEPOINT ash_reading_pos_upsert;",
            );
            Err(err)
        }
    }
}

pub fn get_reading_position(
    conn: &Connection,
    book_id: &str,
) -> Result<Option<ReadingPositionRecord>, LibraryStoreError> {
    if book_id.trim().is_empty() {
        return Ok(None);
    }
    let record = conn
        .query_row(
            "SELECT book_id, page_index, scroll_offset_permille, zoom_permille, updated_ms
             FROM reading_positions
             WHERE book_id = ?1",
            params![book_id],
            |row| {
                let page_raw: i64 = row.get(1)?;
                let page_index = u32::try_from(page_raw.max(0)).unwrap_or(0);
                Ok(ReadingPositionRecord {
                    book_id: row.get(0)?,
                    page_index,
                    scroll_offset_permille: row.get(2)?,
                    zoom_permille: row.get(3)?,
                    updated_ms: row.get(4)?,
                })
            },
        )
        .optional()?;
    Ok(record)
}

fn fetch_book_title_and_page_count(
    conn: &Connection,
    book_id: &str,
) -> Result<(String, u32), LibraryStoreError> {
    let row: Option<(String, i64)> = conn
        .query_row(
            "SELECT title, page_count FROM library_books WHERE id = ?1",
            params![book_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let (title, raw_pages) = row.ok_or_else(|| LibraryStoreError::BookNotFound(book_id.to_string()))?;
    let page_count = u32::try_from(raw_pages.max(1)).unwrap_or(u32::MAX);
    Ok((title, page_count))
}

pub fn create_bookmark(
    conn: &mut Connection,
    book_id: &str,
    page_index: u32,
    label: &str,
    now_ms: i64,
) -> Result<LibraryBookmarkRecord, LibraryStoreError> {
    validate_non_negative_timestamp(now_ms)?;
    validate_non_empty_id(book_id, "book_id cannot be empty")?;

    let cleaned_label = normalize_vietnamese_nfc(label.trim());
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let (book_title, page_count) = fetch_book_title_and_page_count(&tx, book_id)?;
    if page_index >= page_count {
        return Err(LibraryStoreError::InvalidInput(
            "bookmark page_index out of bounds",
        ));
    }

    let id = Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO library_bookmarks (
            id, book_id, page_index, label, created_ms, updated_ms, deleted_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?5, NULL)",
        params![&id, book_id, i64::from(page_index), &cleaned_label, now_ms],
    )?;

    let bookmark = LibraryBookmarkRecord {
        id,
        book_id: book_id.to_string(),
        page_index,
        label: cleaned_label,
        created_ms: now_ms,
        updated_ms: now_ms,
    };
    upsert_bookmark_fts(&tx, &bookmark, &book_title)?;
    enqueue_bookmark_upsert_by_id(&tx, &bookmark.id, now_ms)?;
    tx.commit()?;
    Ok(bookmark)
}

pub fn list_bookmarks(
    conn: &Connection,
    book_id: &str,
) -> Result<Vec<LibraryBookmarkRecord>, LibraryStoreError> {
    if book_id.trim().is_empty() {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare(
        "SELECT id, book_id, page_index, label, created_ms, updated_ms
         FROM library_bookmarks
         WHERE book_id = ?1 AND deleted_at_ms IS NULL
         ORDER BY page_index ASC, created_ms ASC, id ASC",
    )?;
    let rows = stmt
        .query_map(params![book_id], |row| {
            let page_raw: i64 = row.get(2)?;
            Ok(LibraryBookmarkRecord {
                id: row.get(0)?,
                book_id: row.get(1)?,
                page_index: u32::try_from(page_raw.max(0)).unwrap_or(0),
                label: row.get(3)?,
                created_ms: row.get(4)?,
                updated_ms: row.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn update_bookmark(
    conn: &mut Connection,
    bookmark_id: &str,
    label: &str,
    now_ms: i64,
) -> Result<LibraryBookmarkRecord, LibraryStoreError> {
    validate_non_negative_timestamp(now_ms)?;
    validate_non_empty_id(bookmark_id, "bookmark_id cannot be empty")?;
    let cleaned_label = normalize_vietnamese_nfc(label.trim());

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing: Option<(String, u32, i64, String)> = tx
        .query_row(
            "SELECT bm.book_id, bm.page_index, bm.created_ms, b.title
             FROM library_bookmarks bm
             INNER JOIN library_books b ON b.id = bm.book_id
             WHERE bm.id = ?1 AND bm.deleted_at_ms IS NULL",
            params![bookmark_id],
            |row| {
                let page_raw: i64 = row.get(1)?;
                Ok((
                    row.get(0)?,
                    u32::try_from(page_raw.max(0)).unwrap_or(0),
                    row.get(2)?,
                    row.get(3)?,
                ))
            },
        )
        .optional()?;
    let (book_id, page_index, created_ms, book_title) =
        existing.ok_or_else(|| LibraryStoreError::BookmarkNotFound(bookmark_id.to_string()))?;

    tx.execute(
        "UPDATE library_bookmarks
         SET label = ?1, updated_ms = ?2
         WHERE id = ?3 AND deleted_at_ms IS NULL",
        params![&cleaned_label, now_ms, bookmark_id],
    )?;

    let bookmark = LibraryBookmarkRecord {
        id: bookmark_id.to_string(),
        book_id,
        page_index,
        label: cleaned_label,
        created_ms,
        updated_ms: now_ms,
    };
    upsert_bookmark_fts(&tx, &bookmark, &book_title)?;
    enqueue_bookmark_upsert_by_id(&tx, &bookmark.id, now_ms)?;
    tx.commit()?;
    Ok(bookmark)
}

pub fn delete_bookmark(
    conn: &mut Connection,
    bookmark_id: &str,
    now_ms: i64,
) -> Result<(), LibraryStoreError> {
    validate_non_negative_timestamp(now_ms)?;
    validate_non_empty_id(bookmark_id, "bookmark_id cannot be empty")?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let changed = tx.execute(
        "UPDATE library_bookmarks
         SET deleted_at_ms = ?1, updated_ms = ?1
         WHERE id = ?2 AND deleted_at_ms IS NULL",
        params![now_ms, bookmark_id],
    )?;
    if changed == 0 {
        return Err(LibraryStoreError::BookmarkNotFound(bookmark_id.to_string()));
    }

    let source_device_id = resolve_local_device_id(&tx)?;
    fts::delete_search_document(&tx, LIBRARY_BOOKMARK_FTS_ENTITY_KIND, bookmark_id)?;
    write_sync_tombstone(&tx, "library_bookmark", bookmark_id, now_ms, &source_device_id)?;
    enqueue_tombstone_event(&tx, "library_bookmark", bookmark_id, now_ms, &source_device_id)?;
    tx.commit()?;
    Ok(())
}

fn normalize_highlight_color(raw: &str) -> Result<String, LibraryStoreError> {
    let lower = raw.trim().to_ascii_lowercase();
    if HIGHLIGHT_COLORS.contains(&lower.as_str()) {
        Ok(lower)
    } else {
        Err(LibraryStoreError::InvalidInput(
            "unsupported highlight color_key",
        ))
    }
}

fn validate_and_normalize_rects(
    rects: &[NormalizedHighlightRect],
) -> Result<Vec<NormalizedHighlightRect>, LibraryStoreError> {
    if rects.is_empty() {
        return Err(LibraryStoreError::InvalidInput(
            "highlight rects cannot be empty",
        ));
    }
    let mut normalized = Vec::with_capacity(rects.len());
    for rect in rects {
        if !rect.x.is_finite()
            || !rect.y.is_finite()
            || !rect.w.is_finite()
            || !rect.h.is_finite()
        {
            return Err(LibraryStoreError::InvalidInput(
                "highlight rect coordinates must be finite",
            ));
        }
        if !(0.0..=1.0).contains(&rect.x)
            || !(0.0..=1.0).contains(&rect.y)
            || rect.w <= 0.0
            || rect.h <= 0.0
            || rect.w > 1.0
            || rect.h > 1.0
            || rect.x + rect.w > 1.001
            || rect.y + rect.h > 1.001
        {
            return Err(LibraryStoreError::InvalidInput(
                "highlight rect coordinates must be within [0.0..=1.0] with positive size",
            ));
        }
        normalized.push(NormalizedHighlightRect {
            x: rect.x,
            y: rect.y,
            w: rect.w.min(1.0 - rect.x),
            h: rect.h.min(1.0 - rect.y),
        });
    }
    Ok(normalized)
}

pub fn create_highlight(
    conn: &mut Connection,
    input: CreateHighlightInput,
    now_ms: i64,
) -> Result<LibraryHighlightRecord, LibraryStoreError> {
    validate_non_negative_timestamp(now_ms)?;
    validate_non_empty_id(&input.book_id, "book_id cannot be empty")?;

    let rects = validate_and_normalize_rects(&input.rects)?;
    let color_key = normalize_highlight_color(&input.color_key)?;
    let quoted_text = normalize_vietnamese_nfc(input.quoted_text.trim());
    let note_text = normalize_vietnamese_nfc(input.note_text.trim());
    let term_tags = normalize_string_list_nfc(&input.term_tags);

    let rects_json = serde_json::to_string(&rects)
        .map_err(|_| LibraryStoreError::InvalidInput("failed to serialize rects"))?;
    let term_tags_json = serde_json::to_string(&term_tags)
        .map_err(|_| LibraryStoreError::InvalidInput("failed to serialize term_tags"))?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let (book_title, page_count) = fetch_book_title_and_page_count(&tx, &input.book_id)?;
    if input.page_index >= page_count {
        return Err(LibraryStoreError::InvalidInput(
            "highlight page_index out of bounds",
        ));
    }

    let id = Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO library_highlights (
            id, book_id, page_index, rects_json, color_key, quoted_text,
            note_text, term_tags_json, created_ms, updated_ms, deleted_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, NULL)",
        params![
            &id,
            &input.book_id,
            i64::from(input.page_index),
            &rects_json,
            &color_key,
            &quoted_text,
            &note_text,
            &term_tags_json,
            now_ms,
        ],
    )?;

    let highlight = LibraryHighlightRecord {
        id,
        book_id: input.book_id,
        page_index: input.page_index,
        rects,
        color_key,
        quoted_text,
        note_text,
        term_tags,
        created_ms: now_ms,
        updated_ms: now_ms,
    };
    upsert_highlight_fts(&tx, &highlight, &book_title)?;
    enqueue_highlight_upsert_by_id(&tx, &highlight.id, now_ms)?;
    tx.commit()?;
    Ok(highlight)
}

fn row_to_highlight_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<LibraryHighlightRecord> {
    let page_raw: i64 = row.get(2)?;
    let rects_json: String = row.get(3)?;
    let tags_json: String = row.get(7)?;
    let rects: Vec<NormalizedHighlightRect> = serde_json::from_str(&rects_json).unwrap_or_default();
    let term_tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();

    Ok(LibraryHighlightRecord {
        id: row.get(0)?,
        book_id: row.get(1)?,
        page_index: u32::try_from(page_raw.max(0)).unwrap_or(0),
        rects,
        color_key: row.get(4)?,
        quoted_text: row.get(5)?,
        note_text: row.get(6)?,
        term_tags,
        created_ms: row.get(8)?,
        updated_ms: row.get(9)?,
    })
}

pub fn list_highlights(
    conn: &Connection,
    book_id: &str,
    page_index: Option<u32>,
) -> Result<Vec<LibraryHighlightRecord>, LibraryStoreError> {
    if book_id.trim().is_empty() {
        return Ok(Vec::new());
    }
    match page_index {
        Some(page) => {
            let mut stmt = conn.prepare(
                "SELECT id, book_id, page_index, rects_json, color_key, quoted_text,
                        note_text, term_tags_json, created_ms, updated_ms
                 FROM library_highlights
                 WHERE book_id = ?1 AND page_index = ?2 AND deleted_at_ms IS NULL
                 ORDER BY page_index ASC, created_ms ASC, id ASC",
            )?;
            let rows = stmt
                .query_map(params![book_id, i64::from(page)], row_to_highlight_record)?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }
        None => {
            let mut stmt = conn.prepare(
                "SELECT id, book_id, page_index, rects_json, color_key, quoted_text,
                        note_text, term_tags_json, created_ms, updated_ms
                 FROM library_highlights
                 WHERE book_id = ?1 AND deleted_at_ms IS NULL
                 ORDER BY page_index ASC, created_ms ASC, id ASC",
            )?;
            let rows = stmt
                .query_map(params![book_id], row_to_highlight_record)?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }
    }
}

pub fn update_highlight(
    conn: &mut Connection,
    highlight_id: &str,
    input: UpdateHighlightInput,
    now_ms: i64,
) -> Result<LibraryHighlightRecord, LibraryStoreError> {
    validate_non_negative_timestamp(now_ms)?;
    validate_non_empty_id(highlight_id, "highlight_id cannot be empty")?;

    let color_key = normalize_highlight_color(&input.color_key)?;
    let note_text = normalize_vietnamese_nfc(input.note_text.trim());
    let term_tags = normalize_string_list_nfc(&input.term_tags);
    let term_tags_json = serde_json::to_string(&term_tags)
        .map_err(|_| LibraryStoreError::InvalidInput("failed to serialize term_tags"))?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing: Option<(String, u32, String, String, i64, String)> = tx
        .query_row(
            "SELECT h.book_id, h.page_index, h.rects_json, h.quoted_text, h.created_ms, b.title
             FROM library_highlights h
             INNER JOIN library_books b ON b.id = h.book_id
             WHERE h.id = ?1 AND h.deleted_at_ms IS NULL",
            params![highlight_id],
            |row| {
                let page_raw: i64 = row.get(1)?;
                Ok((
                    row.get(0)?,
                    u32::try_from(page_raw.max(0)).unwrap_or(0),
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                ))
            },
        )
        .optional()?;
    let (book_id, page_index, rects_json, quoted_text, created_ms, book_title) =
        existing.ok_or_else(|| LibraryStoreError::HighlightNotFound(highlight_id.to_string()))?;

    tx.execute(
        "UPDATE library_highlights
         SET color_key = ?1, note_text = ?2, term_tags_json = ?3, updated_ms = ?4
         WHERE id = ?5 AND deleted_at_ms IS NULL",
        params![&color_key, &note_text, &term_tags_json, now_ms, highlight_id],
    )?;

    let rects: Vec<NormalizedHighlightRect> = serde_json::from_str(&rects_json).unwrap_or_default();
    let highlight = LibraryHighlightRecord {
        id: highlight_id.to_string(),
        book_id,
        page_index,
        rects,
        color_key,
        quoted_text,
        note_text,
        term_tags,
        created_ms,
        updated_ms: now_ms,
    };
    upsert_highlight_fts(&tx, &highlight, &book_title)?;
    enqueue_highlight_upsert_by_id(&tx, &highlight.id, now_ms)?;
    tx.commit()?;
    Ok(highlight)
}

pub fn delete_highlight(
    conn: &mut Connection,
    highlight_id: &str,
    now_ms: i64,
) -> Result<(), LibraryStoreError> {
    validate_non_negative_timestamp(now_ms)?;
    validate_non_empty_id(highlight_id, "highlight_id cannot be empty")?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let changed = tx.execute(
        "UPDATE library_highlights
         SET deleted_at_ms = ?1, updated_ms = ?1
         WHERE id = ?2 AND deleted_at_ms IS NULL",
        params![now_ms, highlight_id],
    )?;
    if changed == 0 {
        return Err(LibraryStoreError::HighlightNotFound(
            highlight_id.to_string(),
        ));
    }

    let source_device_id = resolve_local_device_id(&tx)?;
    fts::delete_search_document(&tx, LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND, highlight_id)?;
    write_sync_tombstone(
        &tx,
        "library_highlight",
        highlight_id,
        now_ms,
        &source_device_id,
    )?;
    enqueue_tombstone_event(
        &tx,
        "library_highlight",
        highlight_id,
        now_ms,
        &source_device_id,
    )?;
    tx.commit()?;
    Ok(())
}

fn is_term_stopword(folded_token: &str) -> bool {
    matches!(
        folded_token,
        // Vietnamese common connecting words, prepositions, pronouns, auxiliaries
        "va" | "hoac" | "hay" | "nhung" | "ma" | "vi" | "do" | "nen" | "neu" | "thi" | "khi"
            | "sau" | "truoc" | "trong" | "ngoai" | "tren" | "duoi" | "giua" | "cua" | "cho"
            | "voi" | "bang" | "qua" | "tu" | "den" | "tai" | "o" | "la" | "duoc" | "bi"
            | "phai" | "can" | "co" | "khong" | "chua" | "da" | "dang" | "se" | "rat" | "hon"
            | "nhat" | "cac" | "moi" | "mot" | "hai" | "ba" | "nay" | "kia" | "day" | "cung"
            | "deu" | "chi" | "nhu" | "theo" | "ve" | "de" | "nham" | "gom" | "bao" | "su"
            | "viec" | "cach" | "loai" | "muc" | "phan" | "tuy" | "nhien" | "tuc" | "boi"
            | "vao" | "ra" | "len" | "xuong" | "lai" | "nua" | "ca" | "nhieu" | "it" | "kem"
            | "benh" | "nhan" | "nguoi"
            // English common function words
            | "the" | "and" | "or" | "nor" | "but" | "for" | "yet" | "so" | "with" | "from"
            | "into" | "onto" | "upon" | "about" | "above" | "below" | "after" | "before"
            | "during" | "within" | "without" | "between" | "among" | "through" | "under"
            | "over" | "this" | "that" | "these" | "those" | "such" | "same" | "other"
            | "some" | "any" | "all" | "each" | "every" | "both" | "more" | "most" | "less"
            | "very" | "only" | "also" | "not" | "are" | "was" | "were" | "been" | "being"
            | "have" | "has" | "had" | "could" | "may" | "might" | "must" | "shall"
            | "should" | "will" | "would" | "use" | "used" | "using" | "when" | "where"
            | "while" | "which" | "who" | "whom" | "whose" | "then" | "than" | "per" | "via"
            | "out" | "off" | "patient" | "patients"
    )
}

#[derive(Clone, Copy)]
struct TokenSpan {
    start: usize,
    end: usize,
    is_content: bool,
}

fn is_word_connector(ch: char, next: Option<char>) -> bool {
    matches!(ch, '-' | '\'') && next.is_some_and(char::is_alphanumeric)
}

fn scan_quote_tokens(nfc_quote: &str) -> Vec<TokenSpan> {
    let mut tokens = Vec::new();
    let mut iter = nfc_quote.char_indices().peekable();
    let mut current_start: Option<usize> = None;
    let mut current_end: usize = 0;
    let mut has_alpha = false;

    while let Some((idx, ch)) = iter.next() {
        let next_ch = iter.peek().map(|&(_, c)| c);
        let in_word = ch.is_alphanumeric()
            || (current_start.is_some()
                && (is_combining_mark(ch) || is_word_connector(ch, next_ch)));

        if in_word {
            if current_start.is_none() {
                current_start = Some(idx);
                has_alpha = false;
            }
            if ch.is_alphabetic() {
                has_alpha = true;
            }
            current_end = idx + ch.len_utf8();
        } else if let Some(start) = current_start.take() {
            let slice = &nfc_quote[start..current_end];
            let folded = fold_vietnamese_search_text(slice);
            let is_content = has_alpha && !folded.is_empty() && !is_term_stopword(&folded);
            tokens.push(TokenSpan {
                start,
                end: current_end,
                is_content,
            });
            has_alpha = false;
        }
    }

    if let Some(start) = current_start {
        let slice = &nfc_quote[start..current_end];
        let folded = fold_vietnamese_search_text(slice);
        let is_content = has_alpha && !folded.is_empty() && !is_term_stopword(&folded);
        tokens.push(TokenSpan {
            start,
            end: current_end,
            is_content,
        });
    }

    tokens
}

fn has_only_whitespace_between(nfc_quote: &str, left_end: usize, right_start: usize) -> bool {
    left_end <= right_start
        && nfc_quote[left_end..right_start]
            .chars()
            .all(char::is_whitespace)
}

fn push_candidate(
    candidate: &str,
    seen_folded: &mut BTreeSet<String>,
    out: &mut Vec<String>,
) {
    if out.len() >= MAX_SUGGESTED_TERM_TAGS {
        return;
    }
    let char_count = candidate.chars().count();
    if !(MIN_TERM_TAG_CHARS..=MAX_TERM_TAG_CHARS).contains(&char_count) {
        return;
    }
    let key = fold_vietnamese_search_text(candidate);
    if key.is_empty() || is_term_stopword(&key) {
        return;
    }
    if seen_folded.insert(key) {
        out.push(candidate.to_string());
    }
}

pub fn suggest_highlight_term_tags(quoted_text: &str) -> Vec<String> {
    let nfc_quote = normalize_vietnamese_nfc(quoted_text);
    if nfc_quote.trim().is_empty() {
        return Vec::new();
    }

    let tokens = scan_quote_tokens(&nfc_quote);
    let mut runs: Vec<Vec<TokenSpan>> = Vec::new();
    let mut current_run: Vec<TokenSpan> = Vec::new();

    for tok in tokens {
        if !tok.is_content {
            if !current_run.is_empty() {
                runs.push(std::mem::take(&mut current_run));
            }
            continue;
        }
        if let Some(prev) = current_run.last()
            && !has_only_whitespace_between(&nfc_quote, prev.end, tok.start)
        {
            runs.push(std::mem::take(&mut current_run));
        }
        current_run.push(tok);
    }
    if !current_run.is_empty() {
        runs.push(current_run);
    }

    let mut suggestions = Vec::new();
    let mut seen_folded = BTreeSet::new();

    for run in runs {
        if suggestions.len() >= MAX_SUGGESTED_TERM_TAGS {
            break;
        }
        let mut cursor = 0usize;
        while cursor < run.len() && suggestions.len() < MAX_SUGGESTED_TERM_TAGS {
            let max_end = (cursor + 6).min(run.len());
            let mut chosen_end = None;
            for end in (cursor + 1..=max_end).rev() {
                let slice = &nfc_quote[run[cursor].start..run[end - 1].end];
                if slice.chars().count() <= MAX_TERM_TAG_CHARS {
                    chosen_end = Some(end);
                    break;
                }
            }
            if let Some(end) = chosen_end {
                let slice = &nfc_quote[run[cursor].start..run[end - 1].end];
                push_candidate(slice, &mut seen_folded, &mut suggestions);
                cursor = end;
            } else {
                cursor += 1;
            }
        }
    }

    suggestions
}

#[cfg(test)]
mod tests {
    use super::{resolve_file_size_on_disk, restore_existing_book_file_if_missing_or_corrupt};
    use ash_storage::resolve_windows_data_root;
    use std::fs;

    #[test]
    fn resolve_file_size_returns_zero_when_missing_and_restore_recovers_missing_or_zero_byte_pdf() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let rel = "library/books/restored.pdf";
        let dest = layout.root.join("library").join("books").join("restored.pdf");

        assert_eq!(resolve_file_size_on_disk(&layout, rel), 0);

        let cand1 = layout.library_books_dir.join(".tmp.1");
        fs::write(&cand1, b"%PDF-1.4\nhello").unwrap();
        assert!(restore_existing_book_file_if_missing_or_corrupt(&layout, rel, &cand1, 14).unwrap());
        assert!(!cand1.exists());
        assert_eq!(resolve_file_size_on_disk(&layout, rel), 14);

        // Existing valid file with matching byte count does not overwrite
        let cand2 = layout.library_books_dir.join(".tmp.2");
        fs::write(&cand2, b"%PDF-1.4\nhello").unwrap();
        assert!(!restore_existing_book_file_if_missing_or_corrupt(&layout, rel, &cand2, 14).unwrap());
        assert!(cand2.exists());
        fs::remove_file(&cand2).unwrap();

        // Zero-byte or size-mismatched file is replaced
        fs::write(&dest, b"").unwrap();
        assert_eq!(resolve_file_size_on_disk(&layout, rel), 0);
        let cand3 = layout.library_books_dir.join(".tmp.3");
        fs::write(&cand3, b"%PDF-1.4\nhello").unwrap();
        assert!(restore_existing_book_file_if_missing_or_corrupt(&layout, rel, &cand3, 14).unwrap());
        assert!(!cand3.exists());
        assert_eq!(resolve_file_size_on_disk(&layout, rel), 14);
    }
}
