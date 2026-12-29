//! Các lệnh Tauri chọn và nhập sách PDF vào Thư viện (Windows & Android SAF).

use crate::commands::ScopedDirFileCleanupGuard;
use crate::commands::android::pick_pdf_with_lease;
use crate::commands::spike::{AppState, DbManager};
use ash_core::library::{
    BookImportResult, PdfEngine, import_pdf_book_from_path, list_library_books,
    register_imported_pdf_in_library,
};
use ash_storage::StorageLayout;
use serde::Serialize;
use std::sync::Arc;
use tauri::State;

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

fn is_file_owned_by_registered_book(
    conn: &ash_core::db::Connection,
    dest_path_raw: &str,
    books_dir: &std::path::Path,
) -> Result<bool, String> {
    let Ok(abs_file) = crate::commands::reject_unsafe_path_syntax(dest_path_raw) else {
        return Ok(false);
    };
    let Ok(abs_books_dir) = std::path::absolute(books_dir) else {
        return Ok(false);
    };
    if !crate::commands::path_is_strictly_inside_dir(&abs_file, &abs_books_dir) {
        return Ok(false);
    }
    let Some(file_name) = abs_file.file_name().and_then(|s| s.to_str()) else {
        return Ok(false);
    };
    let rel = format!("library/books/{file_name}");
    let books = list_library_books(conn).map_err(|e| e.to_string())?;
    Ok(books.iter().any(|b| b.file_rel_path == rel))
}

fn register_android_picked_pdf_with_name_blocking(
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
        crate::commands::validate_input_file_path(dest_path_raw, Some(&layout.library_books_dir))?;
    let abs_books_dir = std::path::absolute(&layout.library_books_dir)
        .map_err(|e| format!("resolve library_books_dir failed: {e}"))?;
    if !crate::commands::path_is_strictly_inside_dir(&staged_pdf_path, &abs_books_dir) {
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
pub(super) fn register_android_picked_pdf_blocking(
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

pub(super) fn register_android_picked_batch_blocking(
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

pub(super) fn import_pdf_paths_blocking(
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

        let pdf_path = match crate::commands::validate_input_file_path(&raw, Some(&layout.root)) {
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
    let now_ms = crate::commands::current_epoch_ms()?;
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
    let pdf_path =
        crate::commands::validate_input_file_path(&path, Some(&state.storage_layout.root))?;
    let now_ms = crate::commands::current_epoch_ms()?;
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
    webview: tauri::Webview,
    state: State<'_, AppState>,
) -> Result<BookImportResult, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let (picked, writer_lease) = pick_pdf_with_lease(
        Arc::clone(&db_manager),
        now_ms,
        ash_android_bridge::pick_and_import_pdf(&webview),
    )
    .await?;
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
    webview: tauri::Webview,
    state: State<'_, AppState>,
) -> Result<LibraryBatchImportResultDto, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let (picked, writer_lease) = pick_pdf_with_lease(
        Arc::clone(&db_manager),
        now_ms,
        ash_android_bridge::pick_and_import_pdfs(&webview),
    )
    .await?;
    let pdf_engine = Arc::clone(&state.pdf_engine);
    let layout = state.storage_layout.clone();

    tokio::task::spawn_blocking(move || {
        let _hold_lease = writer_lease;
        register_android_picked_batch_blocking(&db_manager, &layout, &pdf_engine, picked, now_ms)
    })
    .await
    .map_err(|e| format!("join library_pick_and_import_pdfs_android failed: {e}"))
}
