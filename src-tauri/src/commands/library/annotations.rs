//! Các lệnh Tauri quản lý dấu trang, highlight và gợi ý thẻ thuật ngữ trong sách PDF.

use crate::commands::knowledge::refresh_knowledge_index;
use crate::commands::spike::AppState;
use ash_core::library::{
    CreateHighlightInput, LibraryBookmarkRecord, LibraryHighlightRecord, UpdateHighlightInput,
    create_bookmark, create_highlight, delete_bookmark, delete_highlight, list_bookmarks,
    list_highlights, suggest_highlight_term_tags, update_bookmark, update_highlight,
};
use std::sync::Arc;
use tauri::State;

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
    let now_ms = crate::commands::current_epoch_ms()?;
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
    let now_ms = crate::commands::current_epoch_ms()?;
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
    let now_ms = crate::commands::current_epoch_ms()?;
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
    let now_ms = crate::commands::current_epoch_ms()?;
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
    let now_ms = crate::commands::current_epoch_ms()?;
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
    let now_ms = crate::commands::current_epoch_ms()?;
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
