//! Các lệnh Tauri tìm kiếm toàn văn xuyên sách PDF (ủy quyền dịch vụ nền cho `runtime::cross_book`).

use crate::runtime::{
    cross_book::{self as svc, HitTarget, Store, cache_error},
    state::AppState,
};
use ash_core::library::{PdfEngine, cross_book as index};
use serde::{Deserialize, Serialize};
use tauri::State;

type Reply<T> = Result<T, String>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    generation: String,
    books: Vec<index::Progress>,
    blocked: Vec<String>,
    missing: Vec<String>,
}

async fn guarded<T: Send + 'static>(
    state: State<'_, AppState>,
    op: impl FnOnce(&Store, &PdfEngine) -> Reply<T> + Send + 'static,
) -> Reply<T> {
    let db = state.db_manager.clone();
    let layout = state.storage_layout.clone();
    let engine = state.pdf_engine.clone();
    tokio::task::spawn_blocking(move || db.cross_book.guarded_blocking(&db, &layout, &engine, op))
        .await
        .map_err(cache_error)?
}

#[tauri::command]
pub async fn library_pdf_index_status(state: State<'_, AppState>) -> Reply<Status> {
    guarded(state, |s, _| {
        let snap = svc::status(s)?;
        Ok(Status {
            generation: snap.generation,
            books: snap.books,
            blocked: snap.blocked,
            missing: snap.missing,
        })
    })
    .await
}

#[tauri::command]
pub fn library_pdf_index_visibility(state: State<'_, AppState>, visible: bool) {
    state.db_manager.cross_book.set_paused(!visible);
}

#[tauri::command]
pub async fn library_retry_pdf_index(
    state: State<'_, AppState>,
    book_id: Option<String>,
) -> Reply<()> {
    let db = state.db_manager.clone();
    let layout = state.storage_layout.clone();
    tokio::task::spawn_blocking(move || db.cross_book.retry_index(&db, &layout, book_id))
        .await
        .map_err(cache_error)?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Output {
    elapsed_us: u64,
    request_id: u32,
    generation: String,
    partial: bool,
    #[serde(flatten)]
    results: index::Results,
}

#[tauri::command]
pub async fn library_search_pdf_pages(
    state: State<'_, AppState>,
    query: String,
    book_id: Option<String>,
    cursor: Option<index::Cursor>,
    request_id: u32,
) -> Reply<Output> {
    let start = std::time::Instant::now();
    let mut output = guarded(state, move |s, _| {
        let found = svc::search_pages(s, &query, book_id.as_deref(), cursor)?;
        Ok(Output {
            results: found.results,
            generation: found.generation,
            request_id,
            partial: found.partial,
            elapsed_us: 0,
        })
    })
    .await?;
    output.elapsed_us = start.elapsed().as_micros() as u64;
    Ok(output)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    generation: String,
    book_id: String,
    version: String,
    page_index: u32,
    query: String,
    request_id: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    request_id: u32,
    book_id: String,
    page_index: u32,
    rects: Vec<ash_core::library::NormalizedRect>,
}

fn resolve_target(
    s: &Store,
    engine: &PdfEngine,
    target: Target,
    render: bool,
) -> Reply<(Location, Vec<u8>)> {
    let hit = HitTarget {
        generation: target.generation,
        book_id: target.book_id,
        version: target.version,
        page_index: target.page_index,
        query: target.query,
    };
    let (rects, png) = svc::resolve_hit(s, engine, &hit, render)?;
    Ok((
        Location {
            request_id: target.request_id,
            book_id: hit.book_id,
            page_index: hit.page_index,
            rects,
        },
        png,
    ))
}

#[tauri::command]
pub async fn library_resolve_pdf_hit(
    state: State<'_, AppState>,
    target: Target,
) -> Reply<Location> {
    guarded(state, move |s, e| {
        resolve_target(s, e, target, false).map(|x| x.0)
    })
    .await
}

#[tauri::command]
pub async fn library_preview_pdf_hit(
    state: State<'_, AppState>,
    target: Target,
) -> Reply<tauri::ipc::Response> {
    guarded(state, move |s, e| {
        let (loc, png) = resolve_target(s, e, target, true)?;
        let header = serde_json::to_vec(&loc).map_err(cache_error)?;
        let mut bytes = (header.len() as u32).to_le_bytes().to_vec();
        bytes.extend(header);
        bytes.extend(png);
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
}
