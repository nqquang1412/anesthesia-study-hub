//! Các lệnh Tauri xem trước câu hỏi QBank.

use crate::commands::spike::{AppState, DbManager};
use ash_core::knowledge::KnowledgeIndex;
use ash_core::qbank::has_active_in_progress_exam;
use ash_core::qbank::preview::{
    QBankPreviewDetail, QBankPreviewListItem, get_active_question_preview,
    list_active_questions_preview,
};
use std::sync::{Arc, RwLock};
use tauri::State;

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
            let now = crate::commands::current_epoch_ms()?;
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
