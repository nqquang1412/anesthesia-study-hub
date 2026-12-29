//! Các lệnh Tauri quản lý vòng đời phiên học QBank (Gia sư và Thi thử).

use super::StudyCreateSessionInput;
use crate::commands::spike::{AppState, DbManager};
use ash_core::knowledge::KnowledgeIndex;
use ash_core::qbank::{
    StudyMode, StudySessionStateDto, StudySessionSummaryDto, create_study_session,
    finish_or_abandon_session, get_study_session_state, list_study_sessions, lock_exam_case_step,
    observe_session_clock, pause_tutor_session, resume_tutor_session, submit_tutor_item,
    sweep_expired_exam_sessions, update_session_item_draft,
};
use std::collections::BTreeMap;
use std::sync::{Arc, RwLock};
use tauri::State;

pub(crate) fn sweep_expired_exam_sessions_blocking(
    db_manager: &DbManager,
    now_ms: i64,
) -> Result<Vec<String>, String> {
    db_manager.with_conn_mut(|conn| {
        sweep_expired_exam_sessions(conn, now_ms).map_err(|e| e.to_string())
    })
}

pub(crate) fn create_study_session_blocking(
    db_manager: &DbManager,
    knowledge_index: &RwLock<KnowledgeIndex>,
    input: StudyCreateSessionInput,
    now_ms: i64,
) -> Result<StudySessionStateDto, String> {
    let knowledge = knowledge_index
        .read()
        .unwrap_or_else(|e| e.into_inner());
    db_manager.with_practice(|conn, practice| {
        if practice
            .exam_active(conn, now_ms)
            .map_err(|e| e.to_string())?
            || ash_core::qbank::has_active_in_progress_exam(conn, now_ms)
                .map_err(|e| e.to_string())?
        {
            return Err("exam_active".into());
        }
        if input.mode == StudyMode::Exam && practice.is_open() {
            return Err("Hãy kết thúc hoặc đóng phiên luyện nháp trước.".into());
        }
        if input.mode == StudyMode::Exam {
            db_manager.invalidate_images()?;
            ash_core::resources::pause_all(conn)?;
        }
        create_study_session(conn, input.into(), &knowledge, now_ms).map_err(|e| e.to_string())
    })
}

pub(crate) fn get_study_session_state_blocking(
    db_manager: &DbManager,
    knowledge_index: &RwLock<KnowledgeIndex>,
    session_id: &str,
    item_ordinal: Option<i32>,
    now_ms: i64,
) -> Result<StudySessionStateDto, String> {
    let knowledge = knowledge_index
        .read()
        .unwrap_or_else(|e| e.into_inner());
    db_manager.with_study(now_ms, |conn| {
        get_study_session_state(conn, session_id, item_ordinal, &knowledge, now_ms)
            .map_err(|e| e.to_string())
    })
}

#[tauri::command]
pub async fn study_list_sessions(
    state: State<'_, AppState>,
    limit: Option<u32>,
) -> Result<Vec<StudySessionSummaryDto>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let effective_limit = limit.unwrap_or(50);
    tokio::task::spawn_blocking(move || {
        db_manager
            .with_conn(|conn| list_study_sessions(conn, effective_limit).map_err(|e| e.to_string()))
    })
    .await
    .map_err(|e| format!("join study_list_sessions failed: {e}"))?
}

#[tauri::command]
pub async fn study_create_session(
    state: State<'_, AppState>,
    input: StudyCreateSessionInput,
) -> Result<StudySessionStateDto, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    tokio::task::spawn_blocking(move || {
        create_study_session_blocking(&db_manager, &knowledge_index, input, now_ms)
    })
    .await
    .map_err(|e| format!("join study_create_session failed: {e}"))?
}

#[tauri::command]
pub async fn study_get_session_state(
    state: State<'_, AppState>,
    session_id: String,
    item_ordinal: Option<i32>,
) -> Result<StudySessionStateDto, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    tokio::task::spawn_blocking(move || {
        get_study_session_state_blocking(
            &db_manager,
            &knowledge_index,
            &session_id,
            item_ordinal,
            now_ms,
        )
    })
    .await
    .map_err(|e| format!("join study_get_session_state failed: {e}"))?
}

#[tauri::command]
pub async fn study_observe_clock(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<StudySessionStateDto, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    tokio::task::spawn_blocking(move || {
        let knowledge = knowledge_index
            .read()
            .unwrap_or_else(|e| e.into_inner());
        db_manager.with_study(now_ms, |conn| {
            observe_session_clock(conn, &session_id, &knowledge, now_ms).map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join study_observe_clock failed: {e}"))?
}

#[tauri::command]
pub async fn study_update_item_draft(
    state: State<'_, AppState>,
    session_id: String,
    item_ordinal: i32,
    draft_option_ordinal: Option<i32>,
    is_flagged: Option<bool>,
) -> Result<(), String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_study(now_ms, |conn| {
            update_session_item_draft(
                conn,
                &session_id,
                item_ordinal,
                draft_option_ordinal,
                is_flagged,
                now_ms,
            )
            .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join study_update_item_draft failed: {e}"))?
}

#[tauri::command]
pub async fn study_lock_exam_case_step(
    state: State<'_, AppState>,
    session_id: String,
    item_ordinal: i32,
    selected_option_ordinal: i32,
) -> Result<StudySessionStateDto, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    tokio::task::spawn_blocking(move || {
        let knowledge = knowledge_index
            .read()
            .unwrap_or_else(|e| e.into_inner());
        db_manager.with_study(now_ms, |conn| {
            lock_exam_case_step(
                conn,
                &session_id,
                item_ordinal,
                selected_option_ordinal,
                &knowledge,
                now_ms,
            )
            .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join study_lock_exam_case_step failed: {e}"))?
}

#[tauri::command]
pub async fn study_submit_tutor_item(
    state: State<'_, AppState>,
    session_id: String,
    item_ordinal: i32,
    selected_option_ordinal: i32,
    active_focus_ms: i64,
) -> Result<StudySessionStateDto, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    tokio::task::spawn_blocking(move || {
        let knowledge = knowledge_index
            .read()
            .unwrap_or_else(|e| e.into_inner());
        db_manager.with_study(now_ms, |conn| {
            submit_tutor_item(
                conn,
                &session_id,
                item_ordinal,
                selected_option_ordinal,
                active_focus_ms,
                &knowledge,
                now_ms,
            )
            .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join study_submit_tutor_item failed: {e}"))?
}

#[tauri::command]
pub async fn study_pause_tutor_session(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<StudySessionSummaryDto, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_study(now_ms, |conn| {
            pause_tutor_session(conn, &session_id, now_ms).map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join study_pause_tutor_session failed: {e}"))?
}

#[tauri::command]
pub async fn study_resume_tutor_session(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<StudySessionStateDto, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    tokio::task::spawn_blocking(move || {
        let knowledge = knowledge_index
            .read()
            .unwrap_or_else(|e| e.into_inner());
        db_manager.with_study(now_ms, |conn| {
            resume_tutor_session(conn, &session_id, &knowledge, now_ms).map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join study_resume_tutor_session failed: {e}"))?
}

#[tauri::command]
pub async fn study_finish_or_abandon_session(
    state: State<'_, AppState>,
    session_id: String,
    abandon: bool,
    focus_ms_by_item: Option<BTreeMap<i32, i64>>,
) -> Result<StudySessionStateDto, String> {
    let now_ms = crate::commands::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let focus_map = focus_ms_by_item.unwrap_or_default();
    tokio::task::spawn_blocking(move || {
        let knowledge = knowledge_index
            .read()
            .unwrap_or_else(|e| e.into_inner());
        db_manager.with_study(now_ms, |conn| {
            finish_or_abandon_session(conn, &session_id, abandon, &focus_map, &knowledge, now_ms)
                .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join study_finish_or_abandon_session failed: {e}"))?
}
