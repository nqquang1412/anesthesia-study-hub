//! Các lệnh Tauri cho vòng đời trình đọc PDF, vị trí đọc và liên kết ngoài.

use crate::commands::spike::{AppState, DbManager};
use ash_core::library::{
    LibraryBookRecord, LibraryStoreError, PdfEngine, PdfPageMetrics, PdfPageTextLayout, PdfTocItem,
    ReadingPositionRecord, get_library_book, get_reading_position, sanitize_pdf_external_url,
    upsert_reading_position,
};
use ash_storage::StorageLayout;
use serde::Serialize;
use std::sync::Arc;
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
pub async fn library_open_book(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<LibraryOpenBookDto, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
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
    let now_ms = crate::commands::current_epoch_ms()?;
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
