use crate::commands::ScopedDirFileCleanupGuard;
use crate::commands::spike::{AppState, DbManager};
use ash_core::knowledge::{
    KnowledgeIndex, KnowledgeIndexStats, MatchedTermSpan, ResolvedCitation, TermEvidenceItem,
    resolve_citation_against_books,
};
use ash_core::library::{
    BookImportResult, CreateHighlightInput, LibraryBookRecord, LibraryBookmarkRecord,
    LibraryHighlightRecord, LibraryStoreError, PdfEngine, PdfPageMetrics, PdfPageTextLayout,
    PdfSearchBatchResult, PdfTocItem, ReadingPositionRecord, UpdateBookMetadataInput,
    UpdateHighlightInput, create_bookmark, create_highlight, delete_bookmark, delete_highlight,
    delete_library_book, get_library_book, get_reading_position, import_pdf_book_from_path,
    list_bookmarks, list_highlights, list_library_books, register_imported_pdf_in_library,
    sanitize_pdf_external_url, suggest_highlight_term_tags, update_bookmark, update_highlight,
    update_library_book_metadata, upsert_reading_position,
};
use ash_core::qbank::has_active_in_progress_exam;
use ash_core::qbank::preview::{
    QBankPreviewDetail, QBankPreviewListItem, get_active_question_preview,
    list_active_questions_preview,
};
use ash_storage::StorageLayout;
use serde::Serialize;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, RwLock};
use std::time::Instant;
use tauri::State;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryOpenBookMetadataDto {
    pub book_id: String,
    pub page_count: u32,
    pub first_page_width_pt: f32,
    pub first_page_height_pt: f32,
    pub title: Option<String>,
    pub author: Option<String>,
    pub open_ms: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryOpenBookDto {
    pub book: LibraryBookRecord,
    pub metadata: LibraryOpenBookMetadataDto,
    pub position: Option<ReadingPositionRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryBatchImportFailureDto {
    pub display_name: Option<String>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryBatchImportResultDto {
    pub imported: Vec<BookImportResult>,
    pub deduplicated: Vec<BookImportResult>,
    pub failed: Vec<LibraryBatchImportFailureDto>,
}

pub(crate) fn refresh_knowledge_index(
    db_manager: &DbManager,
    knowledge_index: &RwLock<KnowledgeIndex>,
    refresh_lock: &Mutex<()>,
) -> Result<(), String> {
    // Serialize rebuilds outside db_manager so stale snapshots never overwrite newer commits.
    let _refresh_guard = refresh_lock
        .lock()
        .map_err(|_| "knowledge refresh mutex poisoned".to_string())?;
    let rebuilt = db_manager
        .with_conn(|conn| KnowledgeIndex::rebuild_from_db(conn).map_err(|e| e.to_string()))?;
    let mut guard = knowledge_index
        .write()
        .unwrap_or_else(|e| e.into_inner());
    *guard = rebuilt;
    Ok(())
}

fn populate_book_file_size(layout: &StorageLayout, book: &mut LibraryBookRecord) {
    if book.file_size_bytes != 0 {
        return;
    }
    if let Ok(safe_rel) = ash_storage::validate_safe_rel_path(&book.file_rel_path) {
        let abs = layout.root.join(safe_rel);
        if let Ok(md) = std::fs::symlink_metadata(&abs)
            && !crate::is_symlink_or_reparse(&md)
            && md.is_file()
        {
            book.file_size_bytes = md.len();
        }
    }
}

fn is_file_owned_by_registered_book(
    conn: &ash_core::db::Connection,
    dest_path_raw: &str,
    books_dir: &std::path::Path,
) -> Result<bool, String> {
    let Ok(abs_file) = super::reject_unsafe_path_syntax(dest_path_raw) else {
        return Ok(false);
    };
    let Ok(abs_books_dir) = std::path::absolute(books_dir) else {
        return Ok(false);
    };
    if !super::path_is_strictly_inside_dir(&abs_file, &abs_books_dir) {
        return Ok(false);
    }
    let Some(file_name) = abs_file.file_name().and_then(|s| s.to_str()) else {
        return Ok(false);
    };
    let rel = format!("library/books/{file_name}");
    let books = list_library_books(conn).map_err(|e| e.to_string())?;
    Ok(books.iter().any(|b| b.file_rel_path == rel))
}

pub(crate) fn register_android_picked_pdf_with_name_blocking(
    db_manager: &DbManager,
    layout: &StorageLayout,
    pdf_engine: &PdfEngine,
    book_id_raw: &str,
    dest_path_raw: &str,
    display_name: Option<&str>,
    now_ms: i64,
) -> Result<BookImportResult, String> {
    let already_owned = db_manager.with_conn(|conn| {
        is_file_owned_by_registered_book(conn, dest_path_raw, &layout.library_books_dir)
    })?;
    let mut cleanup_guard = if already_owned {
        ScopedDirFileCleanupGuard::new("", &layout.library_books_dir)
    } else {
        ScopedDirFileCleanupGuard::new(dest_path_raw, &layout.library_books_dir)
    };

    let staged_pdf_path =
        super::validate_input_file_path(dest_path_raw, Some(&layout.library_books_dir))?;
    let abs_books_dir = std::path::absolute(&layout.library_books_dir)
        .map_err(|e| format!("resolve library_books_dir failed: {e}"))?;
    if !super::path_is_strictly_inside_dir(&staged_pdf_path, &abs_books_dir) {
        return Err(format!(
            "picked PDF must reside strictly inside {}",
            abs_books_dir.display()
        ));
    }

    let parsed_book_id =
        ash_storage::validate_book_uuid(book_id_raw).map_err(|e| e.to_string())?;

    let result = db_manager.with_conn_mut(|conn| {
        register_imported_pdf_in_library(
            conn,
            layout,
            pdf_engine,
            parsed_book_id,
            &staged_pdf_path,
            display_name,
            now_ms,
        )
        .map_err(|e| e.to_string())
    })?;

    if !result.deduplicated {
        cleanup_guard.disarm();
    }
    Ok(result)
}

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn register_android_picked_pdf_blocking(
    db_manager: &DbManager,
    layout: &StorageLayout,
    pdf_engine: &PdfEngine,
    book_id_raw: &str,
    dest_path_raw: &str,
    now_ms: i64,
) -> Result<BookImportResult, String> {
    register_android_picked_pdf_with_name_blocking(
        db_manager,
        layout,
        pdf_engine,
        book_id_raw,
        dest_path_raw,
        None,
        now_ms,
    )
}

pub(crate) fn register_android_picked_batch_blocking(
    db_manager: &DbManager,
    layout: &StorageLayout,
    pdf_engine: &PdfEngine,
    picked: ash_android_bridge::PickAndImportPdfsResult,
    now_ms: i64,
) -> LibraryBatchImportResultDto {
    let mut imported = Vec::new();
    let mut deduplicated = Vec::new();
    let mut failed: Vec<LibraryBatchImportFailureDto> = picked
        .errors
        .into_iter()
        .map(|err| LibraryBatchImportFailureDto {
            display_name: err.display_name,
            reason: err.reason,
        })
        .collect();

    for item in picked.items {
        match register_android_picked_pdf_with_name_blocking(
            db_manager,
            layout,
            pdf_engine,
            &item.book_id,
            &item.dest_path,
            item.display_name.as_deref(),
            now_ms,
        ) {
            Ok(res) if res.deduplicated => deduplicated.push(res),
            Ok(res) => imported.push(res),
            Err(reason) => failed.push(LibraryBatchImportFailureDto {
                display_name: item.display_name,
                reason,
            }),
        }
    }

    LibraryBatchImportResultDto {
        imported,
        deduplicated,
        failed,
    }
}

pub(crate) fn open_library_book_blocking(
    db_manager: &DbManager,
    layout: &StorageLayout,
    pdf_engine: &PdfEngine,
    book_id: &str,
    now_ms: i64,
) -> Result<LibraryOpenBookDto, String> {
    let parsed_uuid = ash_storage::validate_book_uuid(book_id).map_err(|e| e.to_string())?;
    let _pdf_lease = db_manager.activity_gate.try_acquire_pdf_open()?;

    let (gen_before, mut book, position) = db_manager.with_conn(|conn| {
        let gen_now = db_manager.store_generation();
        let book = get_library_book(conn, book_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| LibraryStoreError::BookNotFound(book_id.to_string()).to_string())?;
        let position = get_reading_position(conn, book_id).map_err(|e| e.to_string())?;
        Ok((gen_now, book, position))
    })?;

    let safe_rel =
        ash_storage::validate_safe_rel_path(&book.file_rel_path).map_err(|e| e.to_string())?;
    let pdf_path = layout.root.join(safe_rel);
    if pdf_path.parent() != Some(layout.library_books_dir.as_path()) {
        return Err("book_pdf_mismatch".into());
    }

    // Open single handle (`FILE_SHARE_READ` on Windows), verify full SHA-256 against
    // `library_books.file_sha256`, and load the exact verified handle into PDFium (`5.3`, `T52`, `AC-10`).
    let (verified_file, byte_len) =
        ash_core::library::open_and_verify_pdf_file(&pdf_path, &book.file_sha256).map_err(
            |err| match err {
                ash_core::library::PdfError::FileNotFound(_) => "book_pdf_missing".to_string(),
                ash_core::library::PdfError::DigestMismatch => "book_pdf_mismatch".to_string(),
                other => other.to_string(),
            },
        )?;
    book.file_size_bytes = byte_len;

    let started = Instant::now();
    let meta = pdf_engine
        .open_book_verified(
            parsed_uuid,
            verified_file,
            gen_before,
            book.file_sha256.clone(),
        )
        .map_err(|e| e.to_string())?;
    let open_ms = started.elapsed().as_secs_f64() * 1000.0;

    let update_res = db_manager.with_conn(|conn| {
        if db_manager.store_generation() != gen_before {
            return Err("stale_store_generation".into());
        }
        conn.execute(
            "UPDATE library_books SET last_opened_ms = ?1 WHERE id = ?2",
            (now_ms, book_id),
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
    });
    if let Err(err) = update_res {
        let _ = pdf_engine.close_book(parsed_uuid);
        return Err(err);
    }
    book.last_opened_ms = Some(now_ms);

    Ok(LibraryOpenBookDto {
        book,
        metadata: LibraryOpenBookMetadataDto {
            book_id: meta.book_id.to_string(),
            page_count: meta.page_count,
            first_page_width_pt: meta.first_page_width_pt,
            first_page_height_pt: meta.first_page_height_pt,
            title: meta.title,
            author: meta.author,
            open_ms,
        },
        position,
    })
}

#[tauri::command]
pub async fn library_pick_pdf_file() -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        tokio::task::spawn_blocking(crate::platform::win_dialog::pick_pdf_file_dialog)
            .await
            .map_err(|e| format!("join library_pick_pdf_file failed: {e}"))?
            .map(|opt| opt.map(|p| p.to_string_lossy().into_owned()))
    }
    #[cfg(not(windows))]
    {
        Err("Desktop PDF picker is only supported on Windows".into())
    }
}

#[tauri::command]
pub async fn library_pick_pdf_files() -> Result<Vec<String>, String> {
    #[cfg(windows)]
    {
        tokio::task::spawn_blocking(crate::platform::win_dialog::pick_pdf_files_dialog)
            .await
            .map_err(|e| format!("join library_pick_pdf_files failed: {e}"))?
            .map(|paths| {
                paths
                    .into_iter()
                    .map(|p| p.to_string_lossy().into_owned())
                    .collect()
            })
    }
    #[cfg(not(windows))]
    {
        Err("Desktop PDF picker is only supported on Windows".into())
    }
}

pub(crate) fn import_pdf_paths_blocking(
    db_manager: &DbManager,
    layout: &StorageLayout,
    pdf_engine: &PdfEngine,
    paths: Vec<String>,
    now_ms: i64,
) -> LibraryBatchImportResultDto {
    let mut imported = Vec::new();
    let mut deduplicated = Vec::new();
    let mut failed = Vec::new();

    for raw in paths {
        let display_name = std::path::Path::new(raw.trim())
            .file_name()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        let pdf_path = match super::validate_input_file_path(&raw, Some(&layout.root)) {
            Ok(path) => path,
            Err(reason) => {
                failed.push(LibraryBatchImportFailureDto {
                    display_name,
                    reason,
                });
                continue;
            }
        };

        match db_manager.with_conn_mut(|conn| {
            import_pdf_book_from_path(conn, layout, pdf_engine, &pdf_path, now_ms)
                .map_err(|e| e.to_string())
        }) {
            Ok(res) if res.deduplicated => deduplicated.push(res),
            Ok(res) => imported.push(res),
            Err(reason) => failed.push(LibraryBatchImportFailureDto {
                display_name,
                reason,
            }),
        }
    }

    LibraryBatchImportResultDto {
        imported,
        deduplicated,
        failed,
    }
}

#[tauri::command]
pub async fn library_import_pdf_paths(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<LibraryBatchImportResultDto, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let pdf_engine = Arc::clone(&state.pdf_engine);
    let layout = state.storage_layout.clone();

    tokio::task::spawn_blocking(move || {
        import_pdf_paths_blocking(&db_manager, &layout, &pdf_engine, paths, now_ms)
    })
    .await
    .map_err(|e| format!("join library_import_pdf_paths failed: {e}"))
}

#[tauri::command]
pub async fn library_import_pdf_path(
    state: State<'_, AppState>,
    path: String,
) -> Result<BookImportResult, String> {
    let pdf_path = super::validate_input_file_path(&path, Some(&state.storage_layout.root))?;
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let pdf_engine = Arc::clone(&state.pdf_engine);
    let layout = state.storage_layout.clone();

    tokio::task::spawn_blocking(move || {
        db_manager.with_conn_mut(|conn| {
            import_pdf_book_from_path(conn, &layout, &pdf_engine, &pdf_path, now_ms)
                .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join library_import_pdf_path failed: {e}"))?
}

#[tauri::command]
pub async fn library_pick_and_import_pdf_android(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<BookImportResult, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let writer_lease = {
        let db_gate = Arc::clone(&db_manager);
        tokio::task::spawn_blocking(move || {
            crate::commands::spike::check_native_pdf_writer_gate(&db_gate, now_ms)
        })
        .await
        .map_err(|e| format!("join library_pick_and_import_pdf_android gate failed: {e}"))??
    };

    let picked = ash_android_bridge::pick_and_import_pdf(&app)
        .await
        .map_err(|e| e.to_string())?;
    let pdf_engine = Arc::clone(&state.pdf_engine);
    let layout = state.storage_layout.clone();

    tokio::task::spawn_blocking(move || {
        let _hold_lease = writer_lease;
        register_android_picked_pdf_with_name_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            &picked.book_id,
            &picked.dest_path,
            picked.display_name.as_deref(),
            now_ms,
        )
    })
    .await
    .map_err(|e| format!("join library_pick_and_import_pdf_android failed: {e}"))?
}

#[tauri::command]
pub async fn library_pick_and_import_pdfs_android(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<LibraryBatchImportResultDto, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let writer_lease = {
        let db_gate = Arc::clone(&db_manager);
        tokio::task::spawn_blocking(move || {
            crate::commands::spike::check_native_pdf_writer_gate(&db_gate, now_ms)
        })
        .await
        .map_err(|e| format!("join library_pick_and_import_pdfs_android gate failed: {e}"))??
    };

    let picked = ash_android_bridge::pick_and_import_pdfs(&app)
        .await
        .map_err(|e| e.to_string())?;
    let pdf_engine = Arc::clone(&state.pdf_engine);
    let layout = state.storage_layout.clone();

    tokio::task::spawn_blocking(move || {
        let _hold_lease = writer_lease;
        register_android_picked_batch_blocking(&db_manager, &layout, &pdf_engine, picked, now_ms)
    })
    .await
    .map_err(|e| format!("join library_pick_and_import_pdfs_android failed: {e}"))
}

#[tauri::command]
pub async fn library_list_books(
    state: State<'_, AppState>,
) -> Result<Vec<LibraryBookRecord>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();

    tokio::task::spawn_blocking(move || {
        let mut books =
            db_manager.with_conn(|conn| list_library_books(conn).map_err(|e| e.to_string()))?;
        for book in &mut books {
            populate_book_file_size(&layout, book);
        }
        Ok(books)
    })
    .await
    .map_err(|e| format!("join library_list_books failed: {e}"))?
}

#[tauri::command]
pub async fn library_get_book(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<Option<LibraryBookRecord>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();

    tokio::task::spawn_blocking(move || {
        let mut maybe_book = db_manager
            .with_conn(|conn| get_library_book(conn, &book_id).map_err(|e| e.to_string()))?;
        if let Some(ref mut book) = maybe_book {
            populate_book_file_size(&layout, book);
        }
        Ok(maybe_book)
    })
    .await
    .map_err(|e| format!("join library_get_book failed: {e}"))?
}

#[tauri::command]
pub async fn library_update_book_metadata(
    state: State<'_, AppState>,
    book_id: String,
    input: UpdateBookMetadataInput,
) -> Result<LibraryBookRecord, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    let layout = state.storage_layout.clone();

    tokio::task::spawn_blocking(move || {
        let mut updated = db_manager.with_conn_mut(|conn| {
            update_library_book_metadata(conn, &book_id, input, now_ms).map_err(|e| e.to_string())
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        populate_book_file_size(&layout, &mut updated);
        Ok(updated)
    })
    .await
    .map_err(|e| format!("join library_update_book_metadata failed: {e}"))?
}

#[tauri::command]
pub async fn library_delete_book(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<(), String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let pdf_engine = Arc::clone(&state.pdf_engine);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    let layout = state.storage_layout.clone();

    tokio::task::spawn_blocking(move || {
        let _index_guard = db_manager.cross_book.changing()?;
        db_manager.with_conn_mut(|conn| {
            delete_library_book(conn, &layout, &pdf_engine, &book_id, now_ms)
                .map_err(|e| e.to_string())
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok(())
    })
    .await
    .map_err(|e| format!("join library_delete_book failed: {e}"))?
}

#[tauri::command]
pub async fn library_open_book(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<LibraryOpenBookDto, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let pdf_engine = Arc::clone(&state.pdf_engine);
    let layout = state.storage_layout.clone();

    tokio::task::spawn_blocking(move || {
        open_library_book_blocking(&db_manager, &layout, &pdf_engine, &book_id, now_ms)
    })
    .await
    .map_err(|e| format!("join library_open_book failed: {e}"))?
}

#[tauri::command]
pub async fn library_close_book(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<(), String> {
    let parsed_id = ash_storage::validate_book_uuid(&book_id).map_err(|e| e.to_string())?;
    let engine = Arc::clone(&state.pdf_engine);
    tokio::task::spawn_blocking(move || engine.close_book(parsed_id))
        .await
        .map_err(|e| format!("join library_close_book failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn library_get_page_metrics_window(
    state: State<'_, AppState>,
    book_id: String,
    start_page: u32,
    count: u32,
) -> Result<Vec<PdfPageMetrics>, String> {
    let parsed_id = ash_storage::validate_book_uuid(&book_id).map_err(|e| e.to_string())?;
    let engine = Arc::clone(&state.pdf_engine);
    tokio::task::spawn_blocking(move || engine.get_page_metrics_window(parsed_id, start_page, count))
        .await
        .map_err(|e| format!("join library_get_page_metrics_window failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn library_get_page_text_layout(
    state: State<'_, AppState>,
    book_id: String,
    page_index: u32,
) -> Result<PdfPageTextLayout, String> {
    let parsed_id = ash_storage::validate_book_uuid(&book_id).map_err(|e| e.to_string())?;
    let engine = Arc::clone(&state.pdf_engine);
    tokio::task::spawn_blocking(move || engine.extract_page_text_layout(parsed_id, page_index))
        .await
        .map_err(|e| format!("join library_get_page_text_layout failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn library_get_toc(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<Vec<PdfTocItem>, String> {
    let parsed_id = ash_storage::validate_book_uuid(&book_id).map_err(|e| e.to_string())?;
    let engine = Arc::clone(&state.pdf_engine);
    tokio::task::spawn_blocking(move || engine.extract_toc(parsed_id))
        .await
        .map_err(|e| format!("join library_get_toc failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn library_resolve_printed_page(
    state: State<'_, AppState>,
    book_id: String,
    printed_label: String,
) -> Result<Option<u32>, String> {
    let parsed_id = ash_storage::validate_book_uuid(&book_id).map_err(|e| e.to_string())?;
    let db_manager = Arc::clone(&state.db_manager);
    let engine = Arc::clone(&state.pdf_engine);

    tokio::task::spawn_blocking(move || {
        let offset = db_manager.with_conn(|conn| {
            get_library_book(conn, &book_id)
                .map(|opt| opt.map(|b| b.page_label_offset).unwrap_or(0))
                .map_err(|e| e.to_string())
        })?;
        engine
            .resolve_printed_page_label(parsed_id, &printed_label, offset)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("join library_resolve_printed_page failed: {e}"))?
}

#[tauri::command]
pub fn library_prefetch_pages(
    state: State<'_, AppState>,
    book_id: String,
    center_page: u32,
    scale_permille: u32,
) -> Result<(), String> {
    let parsed_id = ash_storage::validate_book_uuid(&book_id).map_err(|e| e.to_string())?;
    state
        .pdf_engine
        .prefetch_adjacent_pages(parsed_id, center_page, scale_permille);
    Ok(())
}

#[tauri::command]
pub fn library_begin_book_search(state: State<'_, AppState>) -> u64 {
    state.pdf_search_seq.fetch_add(1, Ordering::AcqRel) + 1
}

#[tauri::command]
pub fn library_cancel_book_search(state: State<'_, AppState>) -> u64 {
    state.pdf_search_seq.fetch_add(1, Ordering::AcqRel) + 1
}

#[tauri::command]
pub async fn library_search_book_batch(
    state: State<'_, AppState>,
    book_id: String,
    query: String,
    start_page: u32,
    max_pages: u32,
    search_seq: u64,
) -> Result<PdfSearchBatchResult, String> {
    let parsed_id = ash_storage::validate_book_uuid(&book_id).map_err(|e| e.to_string())?;
    let engine = Arc::clone(&state.pdf_engine);
    let seq_counter = Arc::clone(&state.pdf_search_seq);

    tokio::task::spawn_blocking(move || {
        engine
            .search_book_batch(
                parsed_id,
                &query,
                start_page,
                max_pages,
                &seq_counter,
                search_seq,
            )
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("join library_search_book_batch failed: {e}"))?
}

#[tauri::command]
pub async fn library_get_reading_position(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<Option<ReadingPositionRecord>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| get_reading_position(conn, &book_id).map_err(|e| e.to_string()))
    })
    .await
    .map_err(|e| format!("join library_get_reading_position failed: {e}"))?
}

#[tauri::command]
pub async fn library_save_reading_position(
    state: State<'_, AppState>,
    book_id: String,
    page_index: u32,
    scroll_offset_permille: i32,
    zoom_permille: i32,
) -> Result<ReadingPositionRecord, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| {
            upsert_reading_position(
                conn,
                &book_id,
                page_index,
                scroll_offset_permille,
                zoom_permille,
                now_ms,
            )
            .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join library_save_reading_position failed: {e}"))?
}

#[tauri::command]
pub async fn library_list_bookmarks(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<Vec<LibraryBookmarkRecord>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| list_bookmarks(conn, &book_id).map_err(|e| e.to_string()))
    })
    .await
    .map_err(|e| format!("join library_list_bookmarks failed: {e}"))?
}

#[tauri::command]
pub async fn library_create_bookmark(
    state: State<'_, AppState>,
    book_id: String,
    page_index: u32,
    label: String,
) -> Result<LibraryBookmarkRecord, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);

    tokio::task::spawn_blocking(move || {
        let bookmark = db_manager.with_conn_mut(|conn| {
            create_bookmark(conn, &book_id, page_index, &label, now_ms).map_err(|e| e.to_string())
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok(bookmark)
    })
    .await
    .map_err(|e| format!("join library_create_bookmark failed: {e}"))?
}

#[tauri::command]
pub async fn library_update_bookmark(
    state: State<'_, AppState>,
    bookmark_id: String,
    label: String,
) -> Result<LibraryBookmarkRecord, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);

    tokio::task::spawn_blocking(move || {
        let bookmark = db_manager.with_conn_mut(|conn| {
            update_bookmark(conn, &bookmark_id, &label, now_ms).map_err(|e| e.to_string())
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok(bookmark)
    })
    .await
    .map_err(|e| format!("join library_update_bookmark failed: {e}"))?
}

#[tauri::command]
pub async fn library_delete_bookmark(
    state: State<'_, AppState>,
    bookmark_id: String,
) -> Result<(), String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);

    tokio::task::spawn_blocking(move || {
        db_manager.with_conn_mut(|conn| {
            delete_bookmark(conn, &bookmark_id, now_ms).map_err(|e| e.to_string())
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok(())
    })
    .await
    .map_err(|e| format!("join library_delete_bookmark failed: {e}"))?
}

#[tauri::command]
pub async fn library_list_highlights(
    state: State<'_, AppState>,
    book_id: String,
    page_index: Option<u32>,
) -> Result<Vec<LibraryHighlightRecord>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager
            .with_conn(|conn| list_highlights(conn, &book_id, page_index).map_err(|e| e.to_string()))
    })
    .await
    .map_err(|e| format!("join library_list_highlights failed: {e}"))?
}

#[tauri::command]
pub async fn library_create_highlight(
    state: State<'_, AppState>,
    input: CreateHighlightInput,
) -> Result<LibraryHighlightRecord, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);

    tokio::task::spawn_blocking(move || {
        let highlight = db_manager.with_conn_mut(|conn| {
            create_highlight(conn, input, now_ms).map_err(|e| e.to_string())
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok(highlight)
    })
    .await
    .map_err(|e| format!("join library_create_highlight failed: {e}"))?
}

#[tauri::command]
pub async fn library_update_highlight(
    state: State<'_, AppState>,
    highlight_id: String,
    input: UpdateHighlightInput,
) -> Result<LibraryHighlightRecord, String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);

    tokio::task::spawn_blocking(move || {
        let highlight = db_manager.with_conn_mut(|conn| {
            update_highlight(conn, &highlight_id, input, now_ms).map_err(|e| e.to_string())
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok(highlight)
    })
    .await
    .map_err(|e| format!("join library_update_highlight failed: {e}"))?
}

#[tauri::command]
pub async fn library_delete_highlight(
    state: State<'_, AppState>,
    highlight_id: String,
) -> Result<(), String> {
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);

    tokio::task::spawn_blocking(move || {
        db_manager.with_conn_mut(|conn| {
            delete_highlight(conn, &highlight_id, now_ms).map_err(|e| e.to_string())
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok(())
    })
    .await
    .map_err(|e| format!("join library_delete_highlight failed: {e}"))?
}

#[tauri::command]
pub fn library_suggest_term_tags(quoted_text: String) -> Vec<String> {
    suggest_highlight_term_tags(&quoted_text)
}

#[tauri::command]
pub async fn library_open_external_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let safe_url = sanitize_pdf_external_url(&url)
        .ok_or_else(|| "Liên kết ngoài không hợp lệ hoặc không được phép mở.".to_string())?;

    #[cfg(windows)]
    {
        let _ = app;
        tokio::task::spawn_blocking(move || {
            use windows_sys::Win32::UI::Shell::ShellExecuteW;
            use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

            let op_w: Vec<u16> = "open\0".encode_utf16().collect();
            let url_w: Vec<u16> = format!("{safe_url}\0").encode_utf16().collect();
            let launch_res = unsafe {
                ShellExecuteW(
                    std::ptr::null_mut(),
                    op_w.as_ptr(),
                    url_w.as_ptr(),
                    std::ptr::null(),
                    std::ptr::null(),
                    SW_SHOWNORMAL,
                )
            };
            if (launch_res as isize) <= 32 {
                return Err("Không thể mở liên kết ngoài trong trình duyệt mặc định.".to_string());
            }
            Ok(())
        })
        .await
        .map_err(|e| format!("join library_open_external_url failed: {e}"))?
    }

    #[cfg(target_os = "android")]
    {
        ash_android_bridge::open_external_url(&app, &safe_url)
            .await
            .map_err(|e| e.to_string())
    }

    #[cfg(not(any(windows, target_os = "android")))]
    {
        let _ = (app, safe_url);
        Err("Mở liên kết ngoài trực tiếp hiện hỗ trợ trên Windows và Android.".to_string())
    }
}

#[tauri::command]
pub fn knowledge_get_stats(state: State<'_, AppState>) -> Result<KnowledgeIndexStats, String> {
    state.db_manager.check_ready()?;
    let guard = state
        .knowledge_index
        .read()
        .unwrap_or_else(|e| e.into_inner());
    Ok(guard.stats())
}

#[tauri::command]
pub fn knowledge_scan_text(
    state: State<'_, AppState>,
    text: String,
) -> Result<Vec<MatchedTermSpan>, String> {
    state.db_manager.check_ready()?;
    let guard = state
        .knowledge_index
        .read()
        .unwrap_or_else(|e| e.into_inner());
    Ok(guard.scan_text(&text))
}

#[tauri::command]
pub fn knowledge_lookup_term(
    state: State<'_, AppState>,
    term: String,
) -> Result<Vec<TermEvidenceItem>, String> {
    state.db_manager.check_ready()?;
    let guard = state
        .knowledge_index
        .read()
        .unwrap_or_else(|e| e.into_inner());
    Ok(guard.lookup_term(&term))
}

#[tauri::command]
pub async fn knowledge_resolve_citation(
    state: State<'_, AppState>,
    reference_source: String,
) -> Result<Option<ResolvedCitation>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let pdf_engine = Arc::clone(&state.pdf_engine);

    tokio::task::spawn_blocking(move || {
        let books =
            db_manager.with_conn(|conn| list_library_books(conn).map_err(|e| e.to_string()))?;
        Ok(resolve_citation_against_books(
            &reference_source,
            &books,
            Some(&pdf_engine),
        ))
    })
    .await
    .map_err(|e| format!("join knowledge_resolve_citation failed: {e}"))?
}

#[tauri::command]
pub async fn qbank_list_preview_questions(
    state: State<'_, AppState>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<QBankPreviewListItem>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let effective_limit = limit.unwrap_or(50);
    let effective_offset = offset.unwrap_or(0);

    tokio::task::spawn_blocking(move || {
        db_manager.with_practice(|conn, practice| {
            let now = super::current_epoch_ms()?;
            if practice.exam_active(conn, now).map_err(|e| e.to_string())?
                || has_active_in_progress_exam(conn, now).map_err(|e| e.to_string())?
            {
                return Ok(Vec::new());
            }
            list_active_questions_preview(conn, effective_limit, effective_offset)
                .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join qbank_list_preview_questions failed: {e}"))?
}

pub(crate) fn get_preview_question_blocking(
    db_manager: &DbManager,
    knowledge_index: &RwLock<KnowledgeIndex>,
    question_id: i64,
    now_ms: i64,
) -> Result<Option<QBankPreviewDetail>, String> {
    let knowledge = knowledge_index
        .read()
        .unwrap_or_else(|e| e.into_inner());
    db_manager.with_study(now_ms, |conn| {
        if has_active_in_progress_exam(conn, now_ms).map_err(|e| e.to_string())? {
            return Err(
                "Đang thi thử, không thể xem trước đáp án QBank.".to_string(),
            );
        }
        get_active_question_preview(conn, question_id, &knowledge).map_err(|e| e.to_string())
    })
}

#[tauri::command]
pub async fn qbank_get_preview_question(
    state: State<'_, AppState>,
    question_id: i64,
) -> Result<Option<QBankPreviewDetail>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);

    tokio::task::spawn_blocking(move || {
        let now_ms = crate::commands::current_epoch_ms()?;
        get_preview_question_blocking(&db_manager, &knowledge_index, question_id, now_ms)
    })
    .await
    .map_err(|e| format!("join qbank_get_preview_question failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::slice1::execute_backup_restore;
    use crate::commands::spike::DbManager;
    use crate::protocols::ashmedia::{DEFAULT_MEDIA_CACHE_MAX_BYTES, MediaTileCache};
    use crate::test_support::{acquire_test_pdf_engine, build_single_page_pdf};
    use ash_core::backup::{BackupOptions, create_backup_zip};
    use ash_core::library::NormalizedHighlightRect;
    use ash_storage::resolve_windows_data_root;
    use std::sync::Mutex;
    use std::sync::atomic::AtomicU64;
    use uuid::Uuid;

    #[test]
    fn backup_restore_closes_open_pdfs_and_rebuilds_knowledge_index() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());
        let media_cache = Arc::new(Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES)));
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let knowledge_refresh_lock = Arc::new(Mutex::new(()));

        let src_pdf = tmp.path().join("Airway_Guide.pdf");
        std::fs::write(&src_pdf, build_single_page_pdf("Succinylcholine airway")).unwrap();

        let imported = db_manager
            .with_conn_mut(|conn| {
                import_pdf_book_from_path(conn, &layout, &pdf_engine, &src_pdf, 1000)
                    .map_err(|e| e.to_string())
            })
            .unwrap();

        let hl_before = db_manager
            .with_conn_mut(|conn| {
                create_highlight(
                    conn,
                    CreateHighlightInput {
                        book_id: imported.book.id.clone(),
                        page_index: 0,
                        rects: vec![NormalizedHighlightRect {
                            x: 0.1,
                            y: 0.2,
                            w: 0.3,
                            h: 0.04,
                        }],
                        color_key: "amber".to_string(),
                        quoted_text: "Succinylcholine onset is rapid".to_string(),
                        note_text: "RSI agent".to_string(),
                        term_tags: vec!["Succinylcholine".to_string()],
                    },
                    1100,
                )
                .map_err(|e| e.to_string())
            })
            .unwrap();

        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock).unwrap();
        assert_eq!(
            knowledge_index
                .read()
                .unwrap()
                .lookup_term("Succinylcholine")
                .len(),
            1
        );

        let backup_zip = layout.backups_dir.join("slice2_restore_test.zip");
        db_manager
            .with_conn(|conn| {
                create_backup_zip(
                    conn,
                    &layout,
                    &backup_zip,
                    BackupOptions { include_pdfs: true },
                    "2026-12-10T10:00:00Z",
                )
                .map(|_| ())
                .map_err(|e| e.to_string())
            })
            .unwrap();

        db_manager
            .with_conn_mut(|conn| {
                delete_highlight(conn, &hl_before.id, 2000).map_err(|e| e.to_string())?;
                create_highlight(
                    conn,
                    CreateHighlightInput {
                        book_id: imported.book.id.clone(),
                        page_index: 0,
                        rects: vec![NormalizedHighlightRect {
                            x: 0.1,
                            y: 0.3,
                            w: 0.3,
                            h: 0.04,
                        }],
                        color_key: "teal".to_string(),
                        quoted_text: "Rocuronium reversal".to_string(),
                        note_text: "Post backup".to_string(),
                        term_tags: vec!["Rocuronium".to_string()],
                    },
                    2100,
                )
                .map(|_| ())
                .map_err(|e| e.to_string())
            })
            .unwrap();
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock).unwrap();
        assert!(
            knowledge_index
                .read()
                .unwrap()
                .lookup_term("Succinylcholine")
                .is_empty()
        );
        assert_eq!(
            knowledge_index
                .read()
                .unwrap()
                .lookup_term("Rocuronium")
                .len(),
            1
        );

        let book_uuid = Uuid::parse_str(&imported.book.id).unwrap();
        let disk_pdf = layout.root.join(&imported.book.file_rel_path);
        pdf_engine.open_book(book_uuid, disk_pdf).unwrap();
        assert_eq!(pdf_engine.memory_stats().open_doc_count, 1);

        let restored = execute_backup_restore(
            &db_manager,
            &pdf_engine,
            &media_cache,
            &knowledge_index,
            &knowledge_refresh_lock,
            &layout,
            &backup_zip,
        )
        .expect("restore helper must succeed");
        assert_eq!(restored.schema_version, 1);
        assert_eq!(pdf_engine.memory_stats().open_doc_count, 0);

        let idx = knowledge_index.read().unwrap();
        assert_eq!(idx.lookup_term("Succinylcholine").len(), 1);
        assert!(idx.lookup_term("Rocuronium").is_empty());
    }

    #[test]
    fn open_book_populates_file_size_and_dto_camel_case_and_bookmark_refreshes_index() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let knowledge_refresh_lock = Arc::new(Mutex::new(()));

        let src_pdf = tmp.path().join("Miller_Airway.pdf");
        let pdf_bytes = build_single_page_pdf("Propofol induction");
        std::fs::write(&src_pdf, &pdf_bytes).unwrap();

        let imported = db_manager
            .with_conn_mut(|conn| {
                import_pdf_book_from_path(conn, &layout, &pdf_engine, &src_pdf, 1000)
                    .map_err(|e| e.to_string())
            })
            .unwrap();

        let mut listed = db_manager
            .with_conn(|conn| list_library_books(conn).map_err(|e| e.to_string()))
            .unwrap();
        assert_eq!(listed[0].file_size_bytes, 0);
        populate_book_file_size(&layout, &mut listed[0]);
        assert_eq!(listed[0].file_size_bytes, pdf_bytes.len() as u64);

        let opened = open_library_book_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            &imported.book.id,
            5000,
        )
        .unwrap();
        assert_eq!(opened.book.file_size_bytes, pdf_bytes.len() as u64);
        assert_eq!(opened.book.last_opened_ms, Some(5000));
        assert_eq!(opened.metadata.book_id, imported.book.id);
        assert_eq!(opened.metadata.page_count, 1);
        assert!(opened.position.is_none());

        let dto_json = serde_json::to_value(&opened).unwrap();
        assert!(dto_json.get("book").is_some());
        assert!(dto_json["metadata"].get("firstPageWidthPt").is_some());
        assert!(dto_json["metadata"].get("openMs").is_some());

        // Create bookmark -> refresh_knowledge_index -> scan_text finds it
        db_manager
            .with_conn_mut(|conn| {
                create_bookmark(conn, &imported.book.id, 0, "Phản vệ chu phẫu", 6000)
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            })
            .unwrap();
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock).unwrap();
        let spans = knowledge_index
            .read()
            .unwrap()
            .scan_text("Xử trí Phản vệ chu phẫu trong phòng mổ.");
        assert_eq!(spans.len(), 1);
        assert_eq!(spans[0].matched_text, "Phản vệ chu phẫu");

        // Search batch sequence check
        let seq = AtomicU64::new(1);
        let book_uuid = Uuid::parse_str(&imported.book.id).unwrap();
        let batch_ok = pdf_engine
            .search_book_batch(book_uuid, "Propofol", 0, 5, &seq, 1)
            .unwrap();
        assert!(batch_ok.done);
        assert!(!batch_ok.cancelled);
        assert_eq!(batch_ok.hits.len(), 1);

        seq.store(2, Ordering::Release);
        let batch_cancelled = pdf_engine
            .search_book_batch(book_uuid, "Propofol", 0, 5, &seq, 1)
            .unwrap();
        assert!(batch_cancelled.cancelled);

        let _ = pdf_engine.close_all_books();
    }

    #[test]
    fn android_registration_helper_enforces_books_dir_and_cleans_invalid_or_duplicate_files() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());

        // Reject path outside library_books_dir
        let outside_pdf = layout.tmp_dir.join("outside.pdf");
        std::fs::write(&outside_pdf, build_single_page_pdf("Outside")).unwrap();
        let outside_id = Uuid::new_v4().to_string();
        assert!(
            register_android_picked_pdf_blocking(
                &db_manager,
                &layout,
                &pdf_engine,
                &outside_id,
                &outside_pdf.display().to_string(),
                1000,
            )
            .is_err()
        );
        assert!(outside_pdf.is_file(), "outside file must not be deleted");

        // Reject non-PDF inside library_books_dir and clean it up
        let bad_id = Uuid::new_v4().to_string();
        let bad_dest = layout.library_books_dir.join(format!("{bad_id}.pdf"));
        std::fs::write(&bad_dest, b"NOT_A_PDF_HEADER").unwrap();
        assert!(
            register_android_picked_pdf_blocking(
                &db_manager,
                &layout,
                &pdf_engine,
                &bad_id,
                &bad_dest.display().to_string(),
                1000,
            )
            .is_err()
        );
        assert!(!bad_dest.exists(), "invalid staged PDF must be cleaned up");

        // Register first valid PDF in library_books_dir
        let first_id = Uuid::new_v4().to_string();
        let first_dest = layout.library_books_dir.join(format!("{first_id}.pdf"));
        let pdf_bytes = build_single_page_pdf("Sevoflurane MAC");
        std::fs::write(&first_dest, &pdf_bytes).unwrap();
        let res1 = register_android_picked_pdf_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            &first_id,
            &first_dest.display().to_string(),
            2000,
        )
        .unwrap();
        assert!(!res1.deduplicated);
        assert!(first_dest.is_file());

        // Duplicate content with a new UUID cleans up the duplicate file
        let dup_id = Uuid::new_v4().to_string();
        let dup_dest = layout.library_books_dir.join(format!("{dup_id}.pdf"));
        std::fs::write(&dup_dest, &pdf_bytes).unwrap();
        let res2 = register_android_picked_pdf_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            &dup_id,
            &dup_dest.display().to_string(),
            3000,
        )
        .unwrap();
        assert!(res2.deduplicated);
        assert_eq!(res2.book.id, first_id);
        assert!(!dup_dest.exists(), "duplicate staged PDF must be cleaned up");
        assert!(first_dest.is_file(), "original registered PDF must stay");

        // Re-attempting with an already-registered path fails WITHOUT deleting first_dest
        assert!(
            register_android_picked_pdf_blocking(
                &db_manager,
                &layout,
                &pdf_engine,
                &first_id,
                &first_dest.display().to_string(),
                4000,
            )
            .is_err()
        );
        assert!(
            first_dest.is_file(),
            "owned registered PDF must NEVER be deleted on collision"
        );
    }

    #[test]
    fn refresh_knowledge_index_serializes_concurrent_rebuilds() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let knowledge_refresh_lock = Arc::new(Mutex::new(()));

        let src_pdf = tmp.path().join("Airway.pdf");
        std::fs::write(&src_pdf, build_single_page_pdf("Rocuronium")).unwrap();
        let imported = db_manager
            .with_conn_mut(|conn| {
                import_pdf_book_from_path(conn, &layout, &pdf_engine, &src_pdf, 1000)
                    .map_err(|e| e.to_string())
            })
            .unwrap();

        db_manager
            .with_conn_mut(|conn| {
                create_bookmark(conn, &imported.book.id, 0, "Sugammadex reversal", 1500)
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            })
            .unwrap();

        std::thread::scope(|s| {
            for _ in 0..4 {
                let db = Arc::clone(&db_manager);
                let idx = Arc::clone(&knowledge_index);
                let lock = Arc::clone(&knowledge_refresh_lock);
                s.spawn(move || {
                    refresh_knowledge_index(&db, &idx, &lock).unwrap();
                });
            }
        });

        let guard = knowledge_index.read().unwrap();
        assert_eq!(guard.lookup_term("Sugammadex reversal").len(), 1);
    }

    #[test]
    fn strict_exam_blocks_qbank_fts_and_preview_ipc_until_exam_expires_or_submits() {
        use crate::commands::slice1::search_fts_blocking;
        use ash_core::db::fts::upsert_search_document;

        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());
        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let t0 = 1_750_000_000_000i64;
        let sha = "a".repeat(64);

        let question_id: i64 = db_manager
            .with_conn_mut(|conn| {
                let tx = conn.transaction().map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
                     VALUES (1, 'gmhs', 'cat-1', '2026-12-09T00:00:00Z')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO qbank_releases (
                        id, source_id, catalog_version, package_version, declared_scope,
                        source_exported_at, source_archive_sha256, content_sha256,
                        taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json, is_published
                     ) VALUES (1, 1, 1, '1.0', 'all', '2026-12-09T00:00:00Z', ?1, ?1, ?1, ?1,
                               '2026-12-09T00:00:00Z', '{}', 0)",
                    [&sha],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO qbank_modules (
                        release_id, external_id, code, name, order_index, source_created_at, source_updated_at
                     ) VALUES (1, 'mod-1', 1, 'Airway', 1, '2026-12-09T00:00:00Z', '2026-12-09T00:00:00Z')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO qbank_lessons (
                        release_id, module_external_id, external_id, name, order_index,
                        source_created_at, source_updated_at
                     ) VALUES (1, 'mod-1', 'les-1', 'RSI', 1, '2026-12-09T00:00:00Z', '2026-12-09T00:00:00Z')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO questions (id, source_id, external_id) VALUES (101, 1, 'Q-101')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO question_revisions (
                        id, question_id, source_id, origin_release_id, revision_number, origin_kind,
                        module_external_id, lesson_external_id, difficulty, stem,
                        attending_tip, key_learning_point, reference_source, presentation_sha256
                     ) VALUES (
                        1001, 101, 1, 1, 1, 'original_import', 'mod-1', 'les-1', 3,
                        'Succinylcholine rapid sequence induction',
                        'Check potassium before induction', 'Succinylcholine releases K+',
                        'Miller 9th Ch.34', ?1
                     )",
                    [&sha],
                )
                .map_err(|e| e.to_string())?;
                for (ord, lbl, ok) in [(1, "A", 1), (2, "B", 0), (3, "C", 0), (4, "D", 0)] {
                    tx.execute(
                        "INSERT INTO answer_options (
                            revision_id, ordinal, source_option_id, option_text, is_correct, rationale
                         ) VALUES (1001, ?1, ?2, 'Option text', ?3, 'Detailed rationale')",
                        (ord, lbl, ok),
                    )
                    .map_err(|e| e.to_string())?;
                }
                tx.execute(
                    "INSERT INTO qbank_release_questions (
                        release_id, source_id, question_id, revision_id, source_ordinal,
                        source_record_sha256, source_revision_external_id, live_revision_external_id,
                        academic_lifecycle, source_created_at, source_updated_at
                     ) VALUES (
                        1, 1, 101, 1001, 1, ?1, 'rev-1', 'rev-1', 'published',
                        '2026-12-09T00:00:00Z', '2026-12-09T00:00:00Z'
                     )",
                    [&sha],
                )
                .map_err(|e| e.to_string())?;
                tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
                    .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO question_heads (question_id, active_revision_id, upstream_revision_id, availability)
                     VALUES (101, 1001, 1001, 'active')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                upsert_search_document(
                    &tx,
                    "qbank_question",
                    "101",
                    "Succinylcholine RSI",
                    "Succinylcholine releases K+ during burn",
                )
                .map_err(|e| e.to_string())?;
                upsert_search_document(
                    &tx,
                    "library_book",
                    "book-1",
                    "Miller Succinylcholine Chapter",
                    "Textbook reference on neuromuscular blockers",
                )
                .map_err(|e| e.to_string())?;

                // Start an active Exam session with 600s deadline.
                tx.execute(
                    "INSERT INTO study_sessions (
                        id, mode, status, title, filter_snapshot_json, keep_case_order, total_items,
                        current_item_ordinal, time_limit_seconds, started_epoch_ms, deadline_epoch_ms,
                        last_observed_epoch_ms, created_at_utc, updated_at_utc
                     ) VALUES (
                        'exam-active', 'exam', 'in_progress', 'Mock Exam', '{}', 1, 1,
                        1, 600, ?1, ?2, ?1, '2026-12-09T00:00:00Z', '2026-12-09T00:00:00Z'
                     )",
                    (t0, t0 + 600_000),
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO study_session_items (
                        session_id, mode, item_ordinal, question_id, question_revision_id, updated_at_utc
                     ) VALUES ('exam-active', 'exam', 1, 101, 1001, '2026-12-09T00:00:00Z')",
                    [],
                )
                .map_err(|e| e.to_string())?;
                tx.commit().map_err(|e| e.to_string())?;
                Ok(101)
            })
            .unwrap();

        // While Exam is active: QBank FTS hits are stripped, library_book remains, and preview is rejected.
        let hits_during_exam =
            search_fts_blocking(&db_manager, "Succinylcholine", None, Some(20), t0 + 5_000).unwrap();
        assert_eq!(hits_during_exam.len(), 1);
        assert_eq!(hits_during_exam[0].entity_kind, "library_book");
        assert!(
            search_fts_blocking(
                &db_manager,
                "Succinylcholine",
                Some("qbank_question"),
                Some(20),
                t0 + 5_000
            )
            .unwrap()
            .is_empty()
        );
        let preview_err =
            get_preview_question_blocking(&db_manager, &knowledge_index, question_id, t0 + 5_000)
                .unwrap_err();
        assert!(preview_err.contains("Đang thi thử"));

        // Once Exam deadline passes, sweep_expired_exam_sessions auto-submits and unlocks both endpoints.
        let hits_after_expiry =
            search_fts_blocking(&db_manager, "Succinylcholine", None, Some(20), t0 + 605_000)
                .unwrap();
        assert!(
            hits_after_expiry
                .iter()
                .any(|hit| hit.entity_kind == "qbank_question" && hit.entity_id == "101")
        );
        let preview_after_expiry =
            get_preview_question_blocking(&db_manager, &knowledge_index, question_id, t0 + 605_000)
                .unwrap();
        assert_eq!(preview_after_expiry.unwrap().question_id, question_id);
    }

    #[test]
    fn register_android_picked_batch_handles_valid_duplicate_and_invalid_without_leaking_files() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());

        let pdf_bytes = build_single_page_pdf("Propofol induction");
        let valid_id = Uuid::new_v4().to_string();
        let valid_dest = layout.library_books_dir.join(format!("{valid_id}.pdf"));
        std::fs::write(&valid_dest, &pdf_bytes).unwrap();

        let dup_id = Uuid::new_v4().to_string();
        let dup_dest = layout.library_books_dir.join(format!("{dup_id}.pdf"));
        std::fs::write(&dup_dest, &pdf_bytes).unwrap();

        let bad_id = Uuid::new_v4().to_string();
        let bad_dest = layout.library_books_dir.join(format!("{bad_id}.pdf"));
        std::fs::write(&bad_dest, b"NOT_A_PDF").unwrap();

        let picked = ash_android_bridge::PickAndImportPdfsResult {
            items: vec![
                ash_android_bridge::PickedPdfBatchItem {
                    book_id: valid_id.clone(),
                    dest_path: valid_dest.display().to_string(),
                    byte_length: pdf_bytes.len() as u64,
                    display_name: Some("Miller_9e.pdf".to_string()),
                },
                ash_android_bridge::PickedPdfBatchItem {
                    book_id: dup_id,
                    dest_path: dup_dest.display().to_string(),
                    byte_length: pdf_bytes.len() as u64,
                    display_name: Some("Miller_9e_copy.pdf".to_string()),
                },
                ash_android_bridge::PickedPdfBatchItem {
                    book_id: bad_id,
                    dest_path: bad_dest.display().to_string(),
                    byte_length: 9,
                    display_name: Some("broken.pdf".to_string()),
                },
            ],
            errors: vec![ash_android_bridge::PickedPdfBatchError {
                display_name: Some("cloud.pdf".to_string()),
                reason: "remote uri rejected".to_string(),
            }],
        };

        let result = register_android_picked_batch_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            picked,
            5000,
        );

        assert_eq!(result.imported.len(), 1);
        assert!(result.imported[0].book.title.contains("Miller_9e"));
        assert_eq!(result.deduplicated.len(), 1);
        assert_eq!(result.deduplicated[0].book.id, valid_id);
        assert_eq!(result.failed.len(), 2);
        assert!(valid_dest.is_file());
        assert!(!dup_dest.exists());
        assert!(!bad_dest.exists());
        assert_eq!(
            std::fs::read_dir(&layout.library_books_dir).unwrap().count(),
            1,
            "duplicate and invalid staged PDFs must be cleaned up"
        );
    }

    #[test]
    fn import_pdf_paths_batch_imports_deduplicates_preserving_reading_position_and_isolates_failures() {
        let engine_guard = acquire_test_pdf_engine();
        let pdf_engine = Arc::clone(&engine_guard.engine);
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());

        let existing_src = tmp.path().join("Miller_Existing.pdf");
        let existing_bytes = build_single_page_pdf("Existing Miller chapter");
        std::fs::write(&existing_src, &existing_bytes).unwrap();
        let existing = db_manager
            .with_conn_mut(|conn| {
                import_pdf_book_from_path(conn, &layout, &pdf_engine, &existing_src, 1000)
                    .map_err(|e| e.to_string())
            })
            .unwrap();
        db_manager
            .with_conn(|conn| {
                upsert_reading_position(conn, &existing.book.id, 0, 420, 1250, 1500)
                    .map_err(|e| e.to_string())
            })
            .unwrap();

        let dup_src = tmp.path().join("Miller_Copy.pdf");
        std::fs::write(&dup_src, &existing_bytes).unwrap();

        let new_src = tmp.path().join("Barash_New.pdf");
        std::fs::write(&new_src, build_single_page_pdf("New Barash chapter")).unwrap();

        let bad_src = tmp.path().join("Corrupt.pdf");
        std::fs::write(&bad_src, b"NOT_A_VALID_PDF").unwrap();

        let missing_or_traversal = tmp.path().join("..").join("escape.pdf");

        let result = import_pdf_paths_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            vec![
                missing_or_traversal.display().to_string(),
                dup_src.display().to_string(),
                bad_src.display().to_string(),
                new_src.display().to_string(),
            ],
            2000,
        );

        assert_eq!(result.imported.len(), 1);
        assert!(result.imported[0].book.title.contains("Barash_New"));
        assert_eq!(result.deduplicated.len(), 1);
        assert_eq!(result.deduplicated[0].book.id, existing.book.id);
        assert_eq!(result.failed.len(), 2);
        assert_eq!(result.failed[0].display_name.as_deref(), Some("escape.pdf"));
        assert_eq!(result.failed[1].display_name.as_deref(), Some("Corrupt.pdf"));

        let pos = db_manager
            .with_conn(|conn| get_reading_position(conn, &existing.book.id).map_err(|e| e.to_string()))
            .unwrap()
            .expect("reading position must be preserved on deduplicated batch import");
        assert_eq!(pos.scroll_offset_permille, 420);
        assert_eq!(pos.zoom_permille, 1250);
        assert_eq!(pos.updated_ms, 1500);

        let empty_res = import_pdf_paths_blocking(
            &db_manager,
            &layout,
            &pdf_engine,
            Vec::new(),
            2100,
        );
        assert!(empty_res.imported.is_empty());
        assert!(empty_res.deduplicated.is_empty());
        assert!(empty_res.failed.is_empty());
    }
}
