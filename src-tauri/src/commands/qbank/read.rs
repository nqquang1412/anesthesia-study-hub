//! Các lệnh Tauri chỉ đọc cho QBank (thống kê và tìm kiếm FTS5).

use crate::commands::spike::{AppState, DbManager};
use ash_core::db::FtsSearchHit;
use ash_core::qbank::{QBankStats, query_qbank_stats};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn qbank_get_stats(state: State<'_, AppState>) -> Result<QBankStats, String> {
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| query_qbank_stats(conn).map_err(|e| e.to_string()))
    })
    .await
    .map_err(|e| format!("join qbank_get_stats failed: {e}"))?
}

pub(crate) fn search_fts_blocking(
    db_manager: &DbManager,
    query: &str,
    entity_kind: Option<&str>,
    limit: Option<u32>,
    now_ms: i64,
) -> Result<Vec<FtsSearchHit>, String> {
    let normalized_kind = entity_kind.map(str::trim).filter(|s| !s.is_empty());
    let effective_limit = limit.unwrap_or(20);
    db_manager.with_practice(|conn, practice| {
        let exam_active = practice
            .exam_active(conn, now_ms)
            .map_err(|e| e.to_string())?
            || ash_core::qbank::has_active_in_progress_exam(conn, now_ms)
                .map_err(|e| e.to_string())?;
        if exam_active && normalized_kind == Some("qbank_question") {
            return Ok(Vec::new());
        }
        let hits = ash_core::db::fts::search_fts(conn, query, normalized_kind, effective_limit)
            .map_err(|e| e.to_string())?;
        if exam_active {
            Ok(hits
                .into_iter()
                .filter(|hit| hit.entity_kind != "qbank_question")
                .collect())
        } else {
            Ok(hits)
        }
    })
}

#[tauri::command]
pub async fn qbank_search_fts(
    state: State<'_, AppState>,
    query: String,
    entity_kind: Option<String>,
    limit: Option<u32>,
) -> Result<Vec<FtsSearchHit>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        let now_ms = crate::commands::current_epoch_ms()?;
        search_fts_blocking(&db_manager, &query, entity_kind.as_deref(), limit, now_ms)
    })
    .await
    .map_err(|e| format!("join qbank_search_fts failed: {e}"))?
}
