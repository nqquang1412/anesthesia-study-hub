use ash_core::library::{
    DEFAULT_TILE_CACHE_MAX_BYTES, MAX_OPEN_DOCUMENTS, PdfEngine, PdfMemoryStats, PdfPageTextLayout,
};
use ash_storage::StorageLayout;
use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;
use tauri::State;
use uuid::Uuid;

pub struct AppState {
    pub pdf_engine: Arc<PdfEngine>,
    pub storage_layout: StorageLayout,
    pub platform: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpikeRuntimeInfo {
    pub platform: String,
    pub data_root: String,
    pub books_dir: String,
    pub max_cache_bytes: usize,
    pub max_open_docs: usize,
}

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
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("empty or invalid PDF path".into());
    }
    if trimmed.starts_with(r"\\") {
        return Err("UNC paths are not permitted".into());
    }

    let path = Path::new(trimmed);
    for comp in path.components() {
        if matches!(comp, Component::ParentDir) {
            return Err("parent path traversal (..) is not permitted".into());
        }
    }

    let abs = std::path::absolute(path).map_err(|e| format!("resolve path failed: {e}"))?;
    let md = std::fs::symlink_metadata(&abs)
        .map_err(|e| format!("cannot inspect PDF file {}: {e}", abs.display()))?;
    if md.file_type().is_symlink() || !md.is_file() {
        return Err("target must be a regular non-symlink PDF file".into());
    }

    #[cfg(target_os = "android")]
    {
        let books_abs = std::path::absolute(&layout.library_books_dir)
            .map_err(|e| format!("resolve books dir failed: {e}"))?;
        if !abs.starts_with(&books_abs) {
            return Err("Android PDF paths must reside inside ash_data/library/books".into());
        }
    }
    #[cfg(not(target_os = "android"))]
    let _ = layout;

    Ok(abs)
}

#[tauri::command]
pub fn spike_get_runtime_info(state: State<'_, AppState>) -> Result<SpikeRuntimeInfo, String> {
    Ok(SpikeRuntimeInfo {
        platform: state.platform.to_string(),
        data_root: state.storage_layout.root.display().to_string(),
        books_dir: state.storage_layout.library_books_dir.display().to_string(),
        max_cache_bytes: DEFAULT_TILE_CACHE_MAX_BYTES,
        max_open_docs: MAX_OPEN_DOCUMENTS,
    })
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

#[tauri::command]
pub async fn spike_pick_and_import_pdf(
    app: tauri::AppHandle,
) -> Result<ash_android_bridge::PickAndImportResult, String> {
    ash_android_bridge::pick_and_import_pdf(&app)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn spike_seal_unseal_self_check(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        let alias = "ash_spike_keystore_v1";
        let secret = "ash_slice0_roundtrip_probe";
        let envelope = ash_android_bridge::seal_secret(&app, alias, secret)
            .await
            .map_err(|e| e.to_string())?;
        let unsealed = ash_android_bridge::unseal_secret(&app, alias, &envelope)
            .await
            .map_err(|e| e.to_string())?;
        if unsealed == secret && envelope.starts_with("v1:") {
            Ok("PASS (AES-256-GCM round-trip)".into())
        } else {
            Err("Keystore round-trip mismatch".into())
        }
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok("Chỉ chạy trên Android (Windows dùng DPAPI ở Slice 1)".into())
    }
}
