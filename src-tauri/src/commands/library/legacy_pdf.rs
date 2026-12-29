//! Các lệnh Tauri PDF kế thừa từ Slice 0 (giữ nguyên tên IPC cũ để tương thích).

use crate::commands::spike::AppState;
use ash_core::library::{PdfMemoryStats, PdfPageTextLayout};
use ash_storage::StorageLayout;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;
use tauri::State;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpikeOpenPdfResult {
    pub book_id: String,
    pub page_count: u32,
    pub first_page_width_pt: f32,
    pub first_page_height_pt: f32,
    pub open_ms: f64,
}

fn validate_open_pdf_path(raw: &str, layout: &StorageLayout) -> Result<PathBuf, String> {
    crate::commands::validate_input_file_path(raw, Some(&layout.library_books_dir))
}

#[tauri::command]
pub async fn spike_open_pdf_path(
    state: State<'_, AppState>,
    path: String,
) -> Result<SpikeOpenPdfResult, String> {
    let pdf_path = validate_open_pdf_path(&path, &state.storage_layout)?;
    let book_id = pdf_path
        .file_stem()
        .and_then(|s| s.to_str())
        .and_then(|s| ash_storage::validate_book_uuid(s).ok())
        .unwrap_or_else(Uuid::new_v4);

    let engine = Arc::clone(&state.pdf_engine);
    let started = Instant::now();
    let meta = tokio::task::spawn_blocking(move || engine.open_book(book_id, pdf_path))
        .await
        .map_err(|e| format!("join open_book failed: {e}"))?
        .map_err(|e| e.to_string())?;
    let open_ms = started.elapsed().as_secs_f64() * 1000.0;

    Ok(SpikeOpenPdfResult {
        book_id: meta.book_id.to_string(),
        page_count: meta.page_count,
        first_page_width_pt: meta.first_page_width_pt,
        first_page_height_pt: meta.first_page_height_pt,
        open_ms,
    })
}

#[tauri::command]
pub async fn spike_get_page_text_layout(
    state: State<'_, AppState>,
    book_id: String,
    page_index: u32,
) -> Result<PdfPageTextLayout, String> {
    let parsed_id = ash_storage::validate_book_uuid(&book_id).map_err(|e| e.to_string())?;
    let engine = Arc::clone(&state.pdf_engine);
    tokio::task::spawn_blocking(move || engine.extract_page_text_layout(parsed_id, page_index))
        .await
        .map_err(|e| format!("join text layout failed: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn spike_get_pdf_metrics(state: State<'_, AppState>) -> PdfMemoryStats {
    state.pdf_engine.memory_stats()
}

#[tauri::command]
pub async fn spike_close_book(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<(), String> {
    let parsed_id = ash_storage::validate_book_uuid(&book_id).map_err(|e| e.to_string())?;
    let engine = Arc::clone(&state.pdf_engine);
    tokio::task::spawn_blocking(move || engine.close_book(parsed_id))
        .await
        .map_err(|e| format!("join close_book failed: {e}"))?
        .map_err(|e| e.to_string())
}
