//! Các lệnh Tauri điều chỉnh lịch ôn FSRS-5 và đếm hàng đợi SRS.

use crate::commands::SrsRatingParam;
use crate::commands::spike::AppState;
use ash_core::srs::{
    SrsQueueCounts, SrsReviewOutcome, override_srs_review, query_srs_queue_counts,
};
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn srs_override_review(
    state: State<'_, AppState>,
    target_log_id: String,
    new_rating: SrsRatingParam,
    idempotency_key: String,
) -> Result<SrsReviewOutcome, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn_mut(|conn| {
            override_srs_review(conn, &target_log_id, new_rating.0, &idempotency_key, now_ms)
                .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join srs_override_review failed: {e}"))?
}

#[tauri::command]
pub async fn srs_get_queue_counts(state: State<'_, AppState>) -> Result<SrsQueueCounts, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| query_srs_queue_counts(conn, now_ms).map_err(|e| e.to_string()))
    })
    .await
    .map_err(|e| format!("join srs_get_queue_counts failed: {e}"))?
}
