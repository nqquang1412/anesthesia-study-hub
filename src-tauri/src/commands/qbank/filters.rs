//! Các lệnh Tauri truy vấn danh mục và số lượng câu hỏi theo bộ lọc QBank.

use crate::commands::spike::AppState;
use ash_core::qbank::{QBankFilterCatalog, get_qbank_filter_catalog};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn qbank_get_filter_catalog(
    state: State<'_, AppState>,
) -> Result<QBankFilterCatalog, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| get_qbank_filter_catalog(conn, now_ms).map_err(|e| e.to_string()))
    })
    .await
    .map_err(|e| format!("join qbank_get_filter_catalog failed: {e}"))?
}

#[tauri::command]
pub async fn qbank_count_matching_questions(
    state: State<'_, AppState>,
    input: ash_core::qbank::session::QuestionFilters,
) -> Result<ash_core::qbank::session::MatchingCount, String> {
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| {
            ash_core::qbank::session::count_matching_questions(
                conn,
                &input,
                crate::commands::current_epoch_ms()?,
            )
            .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join qbank_count_matching_questions failed: {e}"))?
}
