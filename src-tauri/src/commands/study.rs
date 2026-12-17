use crate::commands::SrsRatingParam;
use crate::commands::spike::{AppState, DbManager};
use ash_core::knowledge::KnowledgeIndex;
use ash_core::qbank::{
    CreateStudySessionInput, QBankFilterCatalog, QuestionPoolFilter, StudyMode,
    StudySessionStateDto, StudySessionSummaryDto, create_study_session,
    finish_or_abandon_session, get_qbank_filter_catalog, get_study_session_state,
    list_study_sessions, lock_exam_case_step, observe_session_clock, pause_tutor_session,
    resume_tutor_session, submit_tutor_item, sweep_expired_exam_sessions,
    update_session_item_draft,
};
use ash_core::srs::{
    SrsQueueCounts, SrsReviewOutcome, override_srs_review, query_srs_queue_counts,
};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::sync::{Arc, RwLock};
use tauri::State;

const fn default_true() -> bool {
    true
}

/// CamelCase IPC payload for creating a study session with safe defaults for omitted fields.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudyCreateSessionInput {
    pub mode: StudyMode,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub pool: QuestionPoolFilter,
    #[serde(default)]
    pub module_external_ids: Vec<String>,
    #[serde(default)]
    pub lesson_external_ids: Vec<String>,
    #[serde(default)]
    pub difficulties: Vec<i32>,
    #[serde(default)]
    pub question_limit: Option<u32>,
    #[serde(default = "default_true")]
    pub keep_case_order: bool,
    #[serde(default)]
    pub shuffle: bool,
    #[serde(default)]
    pub time_limit_seconds: Option<i64>,
    #[serde(default)]
    pub question_ids: Vec<i64>,
    #[serde(default)]
    pub quick_mode: bool,
}

impl From<StudyCreateSessionInput> for CreateStudySessionInput {
    fn from(value: StudyCreateSessionInput) -> Self {
        Self {
            mode: value.mode,
            title: value.title,
            pool: value.pool,
            module_external_ids: value.module_external_ids,
            lesson_external_ids: value.lesson_external_ids,
            difficulties: value.difficulties,
            question_limit: value.question_limit,
            keep_case_order: value.keep_case_order,
            shuffle: value.shuffle,
            time_limit_seconds: value.time_limit_seconds,
            question_ids: value.question_ids,
            quick_mode: value.quick_mode,
        }
    }
}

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

use ash_core::qbank::session::practice::PracticeAction;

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
            let now = super::current_epoch_ms()?;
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

#[tauri::command]
pub async fn qbank_get_filter_catalog(
    state: State<'_, AppState>,
) -> Result<QBankFilterCatalog, String> {
    let now_ms = super::current_epoch_ms()?;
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
                super::current_epoch_ms()?,
            )
            .map_err(|e| e.to_string())
        })
    })
    .await
    .map_err(|e| format!("join qbank_count_matching_questions failed: {e}"))?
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
    let now_ms = super::current_epoch_ms()?;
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
    let now_ms = super::current_epoch_ms()?;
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
    let now_ms = super::current_epoch_ms()?;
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
    let now_ms = super::current_epoch_ms()?;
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
    let now_ms = super::current_epoch_ms()?;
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
    let now_ms = super::current_epoch_ms()?;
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
    let now_ms = super::current_epoch_ms()?;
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
    let now_ms = super::current_epoch_ms()?;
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
    let now_ms = super::current_epoch_ms()?;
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

#[tauri::command]
pub async fn srs_override_review(
    state: State<'_, AppState>,
    target_log_id: String,
    new_rating: SrsRatingParam,
    idempotency_key: String,
) -> Result<SrsReviewOutcome, String> {
    let now_ms = super::current_epoch_ms()?;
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
    let now_ms = super::current_epoch_ms()?;
    let db_manager = Arc::clone(&state.db_manager);
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| query_srs_queue_counts(conn, now_ms).map_err(|e| e.to_string()))
    })
    .await
    .map_err(|e| format!("join srs_get_queue_counts failed: {e}"))?
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::commands::library::refresh_knowledge_index;
    use crate::commands::spike::DbManager;
    use ash_core::flashcards::{CreateFlashcardInput, FlashcardCardType, create_flashcard};
    use ash_core::knowledge::KnowledgeIndex;
    use ash_core::qbank::{StudyMode, StudySessionStatus};
    use ash_core::srs::SrsRating;
    use ash_storage::resolve_windows_data_root;
    use std::sync::{Arc, Mutex, RwLock};

    pub(crate) fn seed_published_qbank_with_clinical_case(db_manager: &DbManager) {
        let zero_sha = "0".repeat(64);
        let one_sha = "1".repeat(64);
        let two_sha = "2".repeat(64);
        let three_sha = "3".repeat(64);
        let four_sha = "4".repeat(64);
        let case_sha = "5".repeat(64);

        db_manager
            .with_conn_mut(|conn| {
                let tx = conn.transaction().map_err(|e| e.to_string())?;
                tx.execute_batch(&format!(
                    "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
                     VALUES (1, 'gmhs', 'TEST-CAT', '2026-01-01T00:00:00Z');

                     INSERT INTO qbank_releases (
                        id, source_id, catalog_version, package_version, declared_scope,
                        effective_semantics, source_exported_at, source_archive_sha256,
                        content_sha256, taxonomy_sha256, case_sha256, evidence_json,
                        mapping_version, accepted_at_utc, logical_projection_json,
                        is_published, publication_requirement
                     ) VALUES (
                        1, 1, 1, '1.0.0', 'active-only',
                        'active_only_non_archiving', '2026-01-01T00:00:00Z', '{zero_sha}',
                        '{zero_sha}', '{zero_sha}', '{zero_sha}', '{{}}',
                        1, '2026-01-01T00:00:00Z', '{{}}', 0, 1
                     );

                     INSERT INTO qbank_modules (
                        release_id, external_id, code, name, is_system_seed, order_index,
                        source_created_at, source_updated_at
                     ) VALUES (
                        1, 'MOD-1', 1, 'Dược lý Gây mê', 0, 1,
                        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                     );

                     INSERT INTO qbank_lessons (
                        release_id, module_external_id, external_id, name, order_index,
                        source_created_at, source_updated_at
                     ) VALUES (
                        1, 'MOD-1', 'LES-1', 'Thuốc mê tĩnh mạch', 1,
                        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                     );

                     INSERT INTO clinical_cases (id, source_id, external_id)
                     VALUES (1, 1, 'CASE-1');

                     INSERT INTO clinical_case_revisions (
                        id, case_id, source_id, origin_release_id, scenario_base,
                        step_count, presentation_sha256
                     ) VALUES (
                        1, 1, 1, 1, 'Bệnh nhân nam 58 tuổi chuẩn bị khởi mê bằng Propofol.',
                        3, '{case_sha}'
                     );

                     INSERT INTO questions (id, source_id, external_id) VALUES
                        (1, 1, 'Q-01'),
                        (2, 1, 'Q-02'),
                        (3, 1, 'Q-03'),
                        (4, 1, 'Q-04');

                     INSERT INTO clinical_case_members (
                        case_revision_id, source_id, question_id, step_ordinal, step_new_info
                     ) VALUES
                        (1, 1, 2, 1, 'Bước 1: Huyết áp nền 125/75 mmHg.'),
                        (1, 1, 3, 2, 'Bước 2: Sau tiêm Propofol huyết áp tụt còn 82/48 mmHg.'),
                        (1, 1, 4, 3, 'Bước 3: Sau truyền dịch và Phenylephrine mạch ổn định.');

                     INSERT INTO question_revisions (
                        id, question_id, source_id, origin_release_id, revision_number,
                        origin_kind, predecessor_id, case_revision_id, module_external_id,
                        lesson_external_id, difficulty, stem, tags_json, key_info_phrases_json,
                        vitals_json, attending_tip, key_learning_point, reference_source,
                        presentation_sha256
                     ) VALUES
                        (1, 1, 1, 1, 1, 'original_import', NULL, NULL, 'MOD-1', 'LES-1', 2,
                         'Propofol làm giảm sức cản mạch hệ thống.', '[]', '[\"Propofol\"]',
                         NULL, 'Theo dõi sát huyết áp sau khởi mê.', 'Propofol gây giãn mạch.',
                         'Miller Chap 26 p.772', '{one_sha}'),
                        (2, 2, 1, 1, 1, 'original_import', NULL, 1, 'MOD-1', 'LES-1', 3,
                         'Lựa chọn thuốc khởi mê đầu tay cho ca ổn định là Propofol.', '[]', '[\"Propofol\"]',
                         NULL, 'Chuẩn bị sẵn vận mạch.', 'Propofol khởi phát nhanh.',
                         'Miller Chap 26 p.773', '{two_sha}'),
                        (3, 3, 1, 1, 1, 'original_import', NULL, 1, 'MOD-1', 'LES-1', 3,
                         'Xử trí tụt huyết áp do Propofol.', '[]', '[\"Propofol\"]',
                         NULL, 'Dùng Phenylephrine khi tụt áp.', 'Giãn mạch là cơ chế chính.',
                         'Miller Chap 26 p.774', '{three_sha}'),
                        (4, 4, 1, 1, 1, 'original_import', NULL, 1, 'MOD-1', 'LES-1', 3,
                         'Theo dõi hồi tỉnh sau khởi mê Propofol.', '[]', '[\"Propofol\"]',
                         NULL, 'Đảm bảo đường thở thông thoáng.', 'Thanh thải gan nhanh.',
                         'Miller Chap 26 p.775', '{four_sha}');

                     INSERT INTO answer_options (revision_id, ordinal, source_option_id, option_text, is_correct, rationale) VALUES
                        (1, 1, 'A', 'Tăng kháng lực mạch', 0, 'Sai'),
                        (1, 2, 'B', 'Giảm sức cản mạch hệ thống', 1, 'Đúng'),
                        (1, 3, 'C', 'Co mạch mạnh', 0, 'Sai'),
                        (1, 4, 'D', 'Tăng nhịp tim phản xạ mạnh', 0, 'Sai'),
                        (2, 1, 'A', 'Ketamine liều cao', 0, 'Sai'),
                        (2, 2, 'B', 'Propofol chuẩn liều', 1, 'Đúng'),
                        (2, 3, 'C', 'Thiopental liều độc', 0, 'Sai'),
                        (2, 4, 'D', 'Halothane', 0, 'Sai'),
                        (3, 1, 'A', 'Ngưng oxy', 0, 'Sai'),
                        (3, 2, 'B', 'Truyền dịch + Phenylephrine', 1, 'Đúng'),
                        (3, 3, 'C', 'Tăng liều Propofol', 0, 'Sai'),
                        (3, 4, 'D', 'Rút nội khí quản', 0, 'Sai'),
                        (4, 1, 'A', 'Không cần theo dõi', 0, 'Sai'),
                        (4, 2, 'B', 'Theo dõi SpO2 và EtCO2', 1, 'Đúng'),
                        (4, 3, 'C', 'Tắt máy thở', 0, 'Sai'),
                        (4, 4, 'D', 'Tiêm thêm giãn cơ', 0, 'Sai');

                     INSERT INTO qbank_release_questions (
                        release_id, source_id, question_id, revision_id, source_ordinal,
                        source_record_sha256, source_revision_external_id, live_revision_external_id,
                        academic_lifecycle, source_created_at, source_updated_at
                     ) VALUES
                        (1, 1, 1, 1, 1, '{one_sha}', 'rev-1', 'rev-1', 'published', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                        (1, 1, 2, 2, 2, '{two_sha}', 'rev-2', 'rev-2', 'published', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                        (1, 1, 3, 3, 3, '{three_sha}', 'rev-3', 'rev-3', 'published', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                        (1, 1, 4, 4, 4, '{four_sha}', 'rev-4', 'rev-4', 'published', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');

                     UPDATE qbank_releases SET is_published = 1 WHERE id = 1;

                     INSERT INTO question_heads (question_id, active_revision_id, upstream_revision_id, availability) VALUES
                        (1, 1, 1, 'active'),
                        (2, 2, 2, 'active'),
                        (3, 3, 3, 'active'),
                        (4, 4, 4, 'active');"
                ))
                .map_err(|e| e.to_string())?;
                tx.commit().map_err(|e| e.to_string())
            })
            .unwrap();
    }

    #[test]
    fn startup_sweep_submits_expired_exam_and_enforces_strict_exam_isolation_via_ipc() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let db_path = layout.db_dir.join("anesthesia.sqlite");
        let db_manager = Arc::new(DbManager::open(&db_path, &layout.backups_dir).unwrap());
        seed_published_qbank_with_clinical_case(&db_manager);

        let t0 = 1_750_000_000_000i64;
        db_manager
            .with_conn_mut(|conn| {
                create_flashcard(
                    conn,
                    CreateFlashcardInput {
                        deck_id: None,
                        card_type: FlashcardCardType::Basic,
                        front: "Propofol".to_string(),
                        back: "Thuốc mê tĩnh mạch tác dụng ngắn".to_string(),
                        cloze_template: None,
                        extra_note: None,
                        image_refs: Vec::new(),
                        source_kind: Default::default(),
                        source_ref: None,
                        source_question_id: None,
                        source_highlight_id: None,
                    },
                    t0,
                )
                .map(|_| ())
                .map_err(|e| e.to_string())
            })
            .unwrap();

        let knowledge_index = Arc::new(RwLock::new(KnowledgeIndex::empty()));
        let knowledge_refresh_lock = Arc::new(Mutex::new(()));
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock).unwrap();
        assert!(
            !knowledge_index
                .read()
                .unwrap()
                .scan_text("Khởi mê bằng Propofol")
                .is_empty()
        );

        let input: StudyCreateSessionInput = serde_json::from_str(
            r#"{
                "mode": "exam",
                "title": "Kiểm tra Phòng thi IPC",
                "timeLimitSeconds": 600
            }"#,
        )
        .unwrap();

        let created = create_study_session_blocking(
            &db_manager,
            &knowledge_index,
            input,
            t0 + 100,
        )
        .unwrap();
        assert_eq!(created.session.mode, StudyMode::Exam);
        assert_eq!(created.session.status, StudySessionStatus::InProgress);
        assert_eq!(created.session.total_items, 4);
        assert!(created.active_item.key_info_phrases.is_empty());
        assert!(created.active_item.stem_term_spans.is_empty());
        assert!(created.active_item.key_learning_term_spans.is_empty());
        assert!(created.active_item.attending_tip.is_none());
        assert!(created.active_item.key_learning_point.is_none());
        assert!(created.active_item.reference_source.is_none());
        assert!(created.active_item.srs.is_none());
        assert!(
            created
                .active_item
                .options
                .iter()
                .all(|opt| opt.is_correct.is_none() && opt.rationale.is_none())
        );

        // Sequential case step 2 (ordinal 3) must be locked until step 1 (ordinal 2) is locked
        let step2_locked = get_study_session_state_blocking(
            &db_manager,
            &knowledge_index,
            &created.session.id,
            Some(3),
            t0 + 200,
        )
        .unwrap();
        assert!(step2_locked.active_item.is_locked);
        assert!(step2_locked.active_item.options.is_empty());

        // Exam cannot be paused
        assert!(
            db_manager
                .with_conn_mut(|conn| {
                    pause_tutor_session(conn, &created.session.id, t0 + 300)
                        .map_err(|e| e.to_string())
                })
                .is_err()
        );

        // Startup sweep after deadline auto-submits exam and reveals full review + KnowledgeIndex spans
        let swept = sweep_expired_exam_sessions_blocking(&db_manager, t0 + 601_000).unwrap();
        assert_eq!(swept, vec![created.session.id.clone()]);

        let reviewed = get_study_session_state_blocking(
            &db_manager,
            &knowledge_index,
            &created.session.id,
            Some(1),
            t0 + 602_000,
        )
        .unwrap();
        assert_eq!(reviewed.session.status, StudySessionStatus::Submitted);
        assert_eq!(
            reviewed.session.submission_reason.as_deref(),
            Some("timeout")
        );
        assert!(!reviewed.active_item.key_info_phrases.is_empty());
        assert!(!reviewed.active_item.stem_term_spans.is_empty());
        assert!(reviewed.active_item.attending_tip.is_some());
        assert!(reviewed.active_item.key_learning_point.is_some());
        assert!(reviewed.active_item.reference_source.is_some());
        assert!(reviewed.active_item.srs.is_some());
        assert!(
            reviewed
                .active_item
                .options
                .iter()
                .all(|opt| opt.is_correct.is_some() && opt.rationale.is_some())
        );
    }

    #[test]
    fn practice_exam_blocks_real_sessions_and_preview_until_timeout_and_is_reset_on_restore() {
        let dir = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(dir.path()).unwrap();
        let db = DbManager::open(
            &layout.db_dir.join("anesthesia.sqlite"),
            &layout.backups_dir,
        )
        .unwrap();
        seed_published_qbank_with_clinical_case(&db);
        let index = RwLock::new(KnowledgeIndex::empty());
        let now = 1_750_000_000_000;
        let input = serde_json::from_str(r#"{"mode":"exam","timeLimitSeconds":5}"#).unwrap();
        let question_id = db
            .with_practice(|conn, p| {
                let state = p.create(conn, input, &index.read().unwrap(), now).unwrap();
                Ok(state.active_item.question_id)
            })
            .unwrap();
        let tutor = serde_json::from_str(r#"{"mode":"tutor"}"#).unwrap();
        assert!(create_study_session_blocking(&db, &index, tutor, now + 10).is_err());
        assert!(
            crate::commands::library::get_preview_question_blocking(
                &db,
                &index,
                question_id,
                now + 20
            )
            .is_err()
        );
        assert!(
            crate::commands::slice1::search_fts_blocking(
                &db,
                "Propofol",
                Some("qbank_question"),
                None,
                now + 20
            )
            .unwrap()
            .is_empty()
        );
        assert!(
            crate::commands::library::get_preview_question_blocking(
                &db,
                &index,
                question_id,
                now + 5000
            )
            .unwrap()
            .is_some()
        );
        db.run_with_closed_db(|| Ok(())).unwrap();
        assert!(!db.with_practice(|_, p| Ok(p.is_open())).unwrap());
    }

    #[test]
    fn parses_srs_rating_param_from_integers_and_camel_case_strings() {
        assert_eq!(
            serde_json::from_str::<SrsRatingParam>("1").unwrap().0,
            SrsRating::Again
        );
        assert_eq!(
            serde_json::from_str::<SrsRatingParam>("4").unwrap().0,
            SrsRating::Easy
        );
        assert_eq!(
            serde_json::from_str::<SrsRatingParam>(r#""good""#).unwrap().0,
            SrsRating::Good
        );
        assert_eq!(
            serde_json::from_str::<SrsRatingParam>(r#""Hard""#).unwrap().0,
            SrsRating::Hard
        );
        assert!(serde_json::from_str::<SrsRatingParam>("0").is_err());
        assert!(serde_json::from_str::<SrsRatingParam>("5").is_err());
        assert!(serde_json::from_str::<SrsRatingParam>(r#""invalid""#).is_err());

        let focus_map: Option<BTreeMap<i32, i64>> =
            serde_json::from_str(r#"{"1": 12000, "2": 4500}"#).unwrap();
        assert_eq!(focus_map.unwrap().get(&1), Some(&12000));
    }

    #[test]
    fn study_create_session_input_deserializes_with_backward_compatible_defaults() {
        let minimal: StudyCreateSessionInput =
            serde_json::from_str(r#"{"mode":"tutor"}"#).unwrap();
        assert!(minimal.question_ids.is_empty());
        assert!(!minimal.quick_mode);
        assert!(minimal.keep_case_order);

        let full: StudyCreateSessionInput = serde_json::from_str(
            r#"{"mode":"tutor","pool":"dueSrs","questionIds":[10,20],"quickMode":true,"questionLimit":5}"#,
        )
        .unwrap();
        assert_eq!(full.question_ids, vec![10, 20]);
        assert!(full.quick_mode);
        assert_eq!(full.question_limit, Some(5));
    }

    #[test]
    fn persistent_strict_exam_blocks_create_study_session_and_practice_cram_with_exam_active() {
        let dir = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(dir.path()).unwrap();
        let db = DbManager::open(
            &layout.db_dir.join("anesthesia.sqlite"),
            &layout.backups_dir,
        )
        .unwrap();
        seed_published_qbank_with_clinical_case(&db);
        let index = RwLock::new(KnowledgeIndex::empty());
        let now = 1_750_000_000_000;

        let exam_input: StudyCreateSessionInput =
            serde_json::from_str(r#"{"mode":"exam","timeLimitSeconds":600}"#).unwrap();
        let exam = create_study_session_blocking(&db, &index, exam_input, now).unwrap();
        assert_eq!(exam.session.mode, StudyMode::Exam);

        let quick_input: StudyCreateSessionInput = serde_json::from_str(
            r#"{"mode":"tutor","pool":"dueSrs","quickMode":true,"questionLimit":5}"#,
        )
        .unwrap();
        let err = create_study_session_blocking(&db, &index, quick_input, now + 100).unwrap_err();
        assert_eq!(err, "exam_active");

        let cram_err = db
            .with_practice(|conn, store| {
                if store.exam_active(conn, now + 100).map_err(|e| e.to_string())?
                    || ash_core::qbank::has_active_in_progress_exam(conn, now + 100)
                        .map_err(|e| e.to_string())?
                {
                    return Err("exam_active".into());
                }
                store
                    .cram_question_ids(conn, vec![1], &index.read().unwrap(), now + 100)
                    .map_err(|e| e.to_string())
            })
            .unwrap_err();
        assert_eq!(cram_err, "exam_active");
    }
}
