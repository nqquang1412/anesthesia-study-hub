//! Các lệnh Tauri quản lý danh mục và siêu dữ liệu sách trong Thư viện PDF.

use crate::commands::knowledge::refresh_knowledge_index;
use crate::commands::spike::AppState;
use ash_core::library::{
    LibraryBookRecord, UpdateBookMetadataInput, delete_library_book, get_library_book,
    list_library_books, update_library_book_metadata,
};
use ash_storage::StorageLayout;
use std::sync::Arc;
use tauri::State;

pub(super) fn populate_book_file_size(layout: &StorageLayout, book: &mut LibraryBookRecord) {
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
    let now_ms = crate::commands::current_epoch_ms()?;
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
    let now_ms = crate::commands::current_epoch_ms()?;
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
