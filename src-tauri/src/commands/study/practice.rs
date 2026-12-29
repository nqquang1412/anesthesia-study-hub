//! Các lệnh Tauri quản lý phiên luyện nháp RAM và ôn cấp tốc QBank.

use super::StudyCreateSessionInput;
use crate::commands::spike::AppState;
use ash_core::qbank::session::practice::PracticeAction;
use ash_core::qbank::{StudyMode, StudySessionStateDto};
use std::sync::Arc;
use tauri::State;

#[derive(serde::Serialize)]
pub struct PracticeResponse {
    kind: &'static str,
    state: StudySessionStateDto,
}

enum PracticeRequest {
    Create(StudyCreateSessionInput),
    CramQuestions(Vec<i64>),
    Get,
    Apply(String, PracticeAction),
}

async fn run_practice(
    state: State<'_, AppState>,
    request: PracticeRequest,
) -> Result<Option<PracticeResponse>, String> {
    let db = Arc::clone(&state.db_manager);
    let index = Arc::clone(&state.knowledge_index);
    tokio::task::spawn_blocking(move || {
        let knowledge = index.read().unwrap_or_else(|e| e.into_inner());
        db.with_practice(|conn, store| {
            let now = crate::commands::current_epoch_ms()?;
            let value = match request {
                PracticeRequest::Create(input) => {
                    if store.exam_active(conn, now).map_err(|e| e.to_string())?
                        || ash_core::qbank::has_active_in_progress_exam(conn, now)
                            .map_err(|e| e.to_string())?
                    {
                        return Err("Hãy nộp bài thi thử trước khi luyện nháp.".into());
                    }
                    if input.mode == StudyMode::Exam {
                        db.invalidate_images()?;
                        ash_core::resources::pause_all(conn)?;
                    }
                    store.create(conn, input.into(), &knowledge, now).map(Some)
                }
                PracticeRequest::CramQuestions(question_ids) => {
                    if store.exam_active(conn, now).map_err(|e| e.to_string())?
                        || ash_core::qbank::has_active_in_progress_exam(conn, now)
                            .map_err(|e| e.to_string())?
                    {
                        return Err("exam_active".into());
                    }
                    store
                        .cram_question_ids(conn, question_ids, &knowledge, now)
                        .map(Some)
                }
                PracticeRequest::Get => store.get(conn, &knowledge, now),
                PracticeRequest::Apply(id, action) => {
                    store.apply(conn, &id, action, &knowledge, now)
                }
            }
            .map_err(|e| e.to_string())?;
            Ok(value.map(|state| PracticeResponse {
                kind: "practice",
                state,
            }))
        })
    })
    .await
    .map_err(|e| format!("join practice failed: {e}"))?
}

#[tauri::command]
pub async fn practice_create_session(
    state: State<'_, AppState>,
    input: StudyCreateSessionInput,
) -> Result<PracticeResponse, String> {
    run_practice(state, PracticeRequest::Create(input))
        .await?
        .ok_or_else(|| "Không thể tạo phiên nháp.".into())
}

#[tauri::command]
pub async fn practice_cram_questions(
    state: State<'_, AppState>,
    question_ids: Vec<i64>,
) -> Result<PracticeResponse, String> {
    run_practice(state, PracticeRequest::CramQuestions(question_ids))
        .await?
        .ok_or_else(|| "Không thể tạo phiên ôn cấp tốc.".into())
}

#[tauri::command]
pub async fn practice_get_session(
    state: State<'_, AppState>,
) -> Result<Option<PracticeResponse>, String> {
    run_practice(state, PracticeRequest::Get).await
}

#[tauri::command]
pub async fn practice_apply(
    state: State<'_, AppState>,
    session_id: String,
    action: PracticeAction,
) -> Result<Option<PracticeResponse>, String> {
    run_practice(state, PracticeRequest::Apply(session_id, action)).await
}
