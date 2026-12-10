use std::sync::Arc;

use ash_core::analytics::{DashboardSnapshot, query_dashboard_snapshot};
use tauri::State;

use crate::commands::spike::AppState;

#[tauri::command]
pub async fn dashboard_get_snapshot(
    state: State<'_, AppState>,
    tz_offset_minutes: i32,
) -> Result<DashboardSnapshot, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        db_manager.with_conn_mut(|conn| {
            let _ = ash_core::qbank::session::sweep_expired_exam_sessions(conn, now_ms);
            query_dashboard_snapshot(conn, now_ms, tz_offset_minutes).map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join dashboard_get_snapshot failed: {e}"))?
}
