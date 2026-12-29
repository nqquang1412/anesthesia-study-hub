//! Các lệnh Tauri tìm kiếm nội dung trong một sách PDF đang mở.

use crate::commands::spike::AppState;
use ash_core::library::PdfSearchBatchResult;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use tauri::State;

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
