pub mod practice;

use std::collections::{BTreeMap, BTreeSet, HashMap};

use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior, params, params_from_iter};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

use crate::db::DbError;
use crate::db::sync_outbox::enqueue_completed_session_by_id;
use crate::knowledge::{KnowledgeIndex, MatchedTermSpan};
use crate::qbank::preview::{QBankPreviewMedia, load_revision_media, load_revision_options};
use crate::srs::advisor::RatingAdvisorInput;
use crate::srs::{
    FsrsEngine, RatingIntervalPreview, RatingSource, RecordSrsReviewInput, SrsCardRecord,
    SrsCardStateKind, SrsError, SrsRating, advise_qbank_rating, clamp_active_focus_ms,
    ensure_qbank_srs_card, get_srs_card, preview_srs_rerate_intervals, qbank_card_id,
    record_srs_review_in_tx,
};
use crate::time::format_epoch_ms_utc;

const MAX_LIST_SESSIONS_LIMIT: u32 = 200;

const PRED_MASTERED: &str = "(
    SELECT SUM(recent.is_correct) FROM (
        SELECT aa.is_correct FROM answer_attempts AS aa
        WHERE aa.question_id = qh.question_id
          AND aa.question_revision_id = qh.active_revision_id
        ORDER BY aa.submitted_epoch_ms DESC, aa.id DESC LIMIT 2
    ) AS recent
) = 2";

const PRED_UNANSWERED: &str = "NOT EXISTS (
    SELECT 1 FROM answer_attempts AS aa
    WHERE aa.question_id = qh.question_id
      AND aa.is_unanswered = 0
)";

const PRED_DUE_SRS: &str = "EXISTS (
    SELECT 1 FROM srs_cards AS sc
    WHERE sc.question_id = qh.question_id
      AND sc.card_kind = 'qbank'
      AND sc.is_suspended = 0
      AND sc.due_epoch_ms <= ?1
)";

const PRED_INCORRECT: &str = "EXISTS (
    SELECT 1 FROM answer_attempts AS aa
    WHERE aa.question_id = qh.question_id
      AND aa.id = (
          SELECT aa2.id FROM answer_attempts AS aa2
          WHERE aa2.question_id = qh.question_id
          ORDER BY aa2.submitted_epoch_ms DESC, aa2.id DESC
          LIMIT 1
      )
      AND aa.is_correct = 0
)";

const PRED_FLAGGED: &str = "(
    EXISTS (
        SELECT 1 FROM study_session_items AS ssi
        JOIN study_sessions AS ss ON ss.id = ssi.session_id
        WHERE ssi.question_id = qh.question_id
          AND ss.status IN ('in_progress', 'paused')
          AND ssi.is_flagged = 1
    )
    OR EXISTS (
        SELECT 1 FROM answer_attempts AS aa
        WHERE aa.question_id = qh.question_id
          AND aa.id = (
              SELECT aa2.id FROM answer_attempts AS aa2
              WHERE aa2.question_id = qh.question_id
              ORDER BY aa2.submitted_epoch_ms DESC, aa2.id DESC
              LIMIT 1
          )
          AND aa.was_flagged = 1
    )
)";

const SESSION_SELECT_COLS: &str = "
    id, mode, status, title, keep_case_order, total_items, current_item_ordinal,
    time_limit_seconds, started_epoch_ms, deadline_epoch_ms, last_observed_epoch_ms,
    paused_epoch_ms, submitted_epoch_ms, abandoned_epoch_ms, submission_reason,
    answered_count, correct_count, incorrect_count, unanswered_count,
    created_at_utc, updated_at_utc, filter_snapshot_json
";

/// Errors produced by persistent Tutor/Exam study session operations.
#[derive(Debug, Error)]
pub enum StudySessionError {
    #[error("invalid study session input: {0}")]
    InvalidInput(&'static str),
    #[error("no active questions matched the selected filters")]
    NoMatchingQuestions,
    #[error("study session not found: {0}")]
    SessionNotFound(String),
    #[error("study session is not active: {0}")]
    SessionNotActive(String),
    #[error("exam sessions cannot be paused")]
    ExamCannotPause,
    #[error("study session item {0} not found")]
    ItemNotFound(i32),
    #[error("study session item {0} is locked until the prior clinical case step is submitted")]
    ItemLocked(i32),
    #[error("study session item {0} has already been submitted")]
    ItemAlreadySubmitted(i32),
    #[error("invalid option ordinal {0}; expected 1..=4")]
    InvalidOption(i32),
    #[error("session observed clock {observed_ms} precedes session start")]
    ClockMovedBackward {
        observed_ms: i64,
        last_observed_ms: i64,
    },
    #[error("SRS error: {0}")]
    Srs(#[from] SrsError),
    #[error("database error: {0}")]
    Db(#[from] DbError),
}

impl From<rusqlite::Error> for StudySessionError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Db(DbError::Sqlite(err))
    }
}

/// Study session mode persisted in `study_sessions.mode`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StudyMode {
    Tutor,
    Exam,
}

impl StudyMode {
    pub const fn as_db_str(self) -> &'static str {
        match self {
            Self::Tutor => "tutor",
            Self::Exam => "exam",
        }
    }

    pub fn from_db_str(raw: &str) -> Option<Self> {
        match raw {
            "tutor" => Some(Self::Tutor),
            "exam" => Some(Self::Exam),
            _ => None,
        }
    }
}

/// Lifecycle state persisted in `study_sessions.status`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StudySessionStatus {
    InProgress,
    Paused,
    Submitted,
    Abandoned,
}

impl StudySessionStatus {
    pub const fn as_db_str(self) -> &'static str {
        match self {
            Self::InProgress => "in_progress",
            Self::Paused => "paused",
            Self::Submitted => "submitted",
            Self::Abandoned => "abandoned",
        }
    }

    pub fn from_db_str(raw: &str) -> Option<Self> {
        match raw {
            "in_progress" => Some(Self::InProgress),
            "paused" => Some(Self::Paused),
            "submitted" => Some(Self::Submitted),
            "abandoned" => Some(Self::Abandoned),
            _ => None,
        }
    }
}

/// Question pool selector used when creating a study session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum QuestionPoolFilter {
    #[default]
    All,
    Unanswered,
    DueSrs,
    Incorrect,
    Flagged,
    Mastered,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QBankFilterLessonDto {
    pub external_id: String,
    pub module_external_id: String,
    pub name: String,
    pub order_index: i64,
    pub question_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QBankFilterModuleDto {
    pub external_id: String,
    pub code: i64,
    pub name: String,
    pub order_index: i64,
    pub question_count: i64,
    pub lessons: Vec<QBankFilterLessonDto>,
}

/// Counts and curriculum taxonomy available for launching a Tutor or Exam session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QBankFilterCatalog {
    pub total_questions: i64,
    pub unanswered_count: i64,
    pub due_srs_count: i64,
    pub incorrect_count: i64,
    pub flagged_count: i64,
    pub mastered_count: i64,
    pub modules: Vec<QBankFilterModuleDto>,
}

const fn default_true() -> bool {
    true
}

/// Module-scoped lesson identifier avoiding collisions when multiple modules share a lesson ID.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QBankLessonKey {
    pub module_external_id: String,
    pub lesson_external_id: String,
}

/// Filter and timing configuration for creating a new persistent study session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateStudySessionInput {
    pub mode: StudyMode,
    pub title: Option<String>,
    #[serde(default)]
    pub pool: QuestionPoolFilter,
    #[serde(default)]
    pub module_external_ids: Vec<String>,
    #[serde(default)]
    pub lesson_external_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lesson_keys: Vec<QBankLessonKey>,
    #[serde(default)]
    pub difficulties: Vec<i32>,
    pub question_limit: Option<u32>,
    #[serde(default = "default_true")]
    pub keep_case_order: bool,
    #[serde(default)]
    pub shuffle: bool,
    pub time_limit_seconds: Option<i64>,
    #[serde(default)]
    pub question_ids: Vec<i64>,
    #[serde(default)]
    pub quick_mode: bool,
}

/// Source-supplied ABG or lab value row inside [`BedsideVitals`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VitalsLabRow {
    pub flag: String,
    pub label: String,
    pub value: String,
}

/// Faithful bedside vitals strip parsed from `question_revisions.vitals_json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BedsideVitals {
    pub enabled: bool,
    pub rr: Option<String>,
    pub bp: Option<String>,
    pub temp: Option<String>,
    pub hr: Option<String>,
    pub spo2: Option<String>,
    pub etco2: Option<String>,
    #[serde(default)]
    pub abg_or_labs: Vec<VitalsLabRow>,
}

/// Sequential clinical case context for an item belonging to a `clinical_case_revision`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClinicalCaseStepContext {
    pub case_revision_id: i64,
    pub case_external_id: String,
    pub scenario_base: String,
    pub step_ordinal: i32,
    pub total_steps: i32,
    pub step_new_info: Option<String>,
    pub previous_step_item_ordinal: Option<i32>,
}

/// Single answer option DTO; `is_correct` and `rationale` are stripped until revealed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudySessionOptionDto {
    pub ordinal: i32,
    pub option_label: String,
    pub option_text: String,
    pub is_correct: Option<bool>,
    pub rationale: Option<String>,
}

/// FSRS-5 card and review log state returned for a revealed/reviewed session item.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudySessionSrsStateDto {
    pub card_id: String,
    pub state: SrsCardStateKind,
    pub stability: f64,
    pub difficulty: f64,
    pub scheduled_days: i64,
    pub due_epoch_ms: i64,
    pub last_review_epoch_ms: Option<i64>,
    pub reps: i64,
    pub lapses: i64,
    pub is_suspended: bool,
    pub last_log_id: Option<String>,
    pub current_rating: Option<SrsRating>,
    pub rating_source: Option<RatingSource>,
    pub advised_rating: SrsRating,
    pub advised_reason_code: String,
    pub interval_previews: [RatingIntervalPreview; 4],
    /// `false` when the previews cannot be presented as the card's next schedule (the attempt's
    /// review is not the card's latest, or shares its timestamp with another review): the UI
    /// then hides interval numbers (02-B) instead of showing a misleading value (ASH-UX-004).
    #[serde(default = "default_previews_exact")]
    pub interval_previews_exact: bool,
}

fn default_previews_exact() -> bool {
    true
}

/// Chỉ có sau khi nộp Thi thử, theo bản câu hỏi được ghim trong phiên.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExamTopic {
    pub module_external_id: String,
    pub module_name: String,
    pub active_focus_ms: Option<i64>,
}

/// Lightweight item entry for the session navigator strip.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudySessionItemNavDto {
    pub session_item_id: i64,
    pub item_ordinal: i32,
    pub question_id: i64,
    pub external_id: String,
    pub is_locked: bool,
    pub is_flagged: bool,
    pub is_submitted: bool,
    pub has_draft: bool,
    pub draft_option_ordinal: Option<i32>,
    pub is_correct: Option<bool>,
    pub is_unanswered: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exam_topic: Option<ExamTopic>,
    pub case_step_ordinal: Option<i32>,
    pub case_total_steps: Option<i32>,
}

/// Most recent prior persisted attempt on the same question revision before the current item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviousAttemptDto {
    pub selected_option_ordinal: Option<i32>,
    pub is_correct: bool,
    pub submitted_epoch_ms: i64,
    pub mode: StudyMode,
}

/// Full active question DTO honoring Strict Exam Isolation and sequential case locks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudySessionItemDetailDto {
    pub session_item_id: i64,
    pub item_ordinal: i32,
    pub question_id: i64,
    pub question_revision_id: i64,
    pub external_id: String,
    pub module_external_id: String,
    pub module_name: String,
    pub lesson_external_id: String,
    pub lesson_name: String,
    pub difficulty: i32,
    pub is_locked: bool,
    pub is_flagged: bool,
    pub is_submitted: bool,
    pub draft_option_ordinal: Option<i32>,
    pub selected_option_ordinal: Option<i32>,
    pub is_correct: Option<bool>,
    pub is_unanswered: Option<bool>,
    pub active_focus_ms: Option<i64>,
    pub stem: String,
    pub key_info_phrases: Vec<String>,
    pub stem_term_spans: Vec<MatchedTermSpan>,
    pub vitals: Option<BedsideVitals>,
    pub media: Vec<QBankPreviewMedia>,
    pub options: Vec<StudySessionOptionDto>,
    pub attending_tip: Option<String>,
    pub key_learning_point: Option<String>,
    pub key_learning_term_spans: Vec<MatchedTermSpan>,
    pub reference_source: Option<String>,
    pub case_context: Option<ClinicalCaseStepContext>,
    pub srs: Option<StudySessionSrsStateDto>,
    pub previous_attempt: Option<PreviousAttemptDto>,
}

/// Summary metadata and counters for one persistent study session.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudySessionSummaryDto {
    pub id: String,
    pub mode: StudyMode,
    pub status: StudySessionStatus,
    pub title: String,
    pub keep_case_order: bool,
    pub total_items: i32,
    pub current_item_ordinal: i32,
    pub time_limit_seconds: Option<i64>,
    pub started_epoch_ms: i64,
    pub deadline_epoch_ms: Option<i64>,
    pub last_observed_epoch_ms: i64,
    pub remaining_ms: Option<i64>,
    pub paused_epoch_ms: Option<i64>,
    pub submitted_epoch_ms: Option<i64>,
    pub abandoned_epoch_ms: Option<i64>,
    pub submission_reason: Option<String>,
    pub answered_count: i32,
    pub correct_count: i32,
    pub incorrect_count: i32,
    pub unanswered_count: i32,
    pub score_percent: Option<f64>,
    pub created_at_utc: String,
    pub updated_at_utc: String,
}

/// Complete session snapshot returned to the workbench UI.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudySessionStateDto {
    pub session: StudySessionSummaryDto,
    pub active_item: StudySessionItemDetailDto,
    pub nav_items: Vec<StudySessionItemNavDto>,
}

#[derive(Debug, Clone)]
struct SessionRow {
    id: String,
    mode: StudyMode,
    status: StudySessionStatus,
    title: String,
    keep_case_order: bool,
    total_items: i32,
    current_item_ordinal: i32,
    time_limit_seconds: Option<i64>,
    started_epoch_ms: i64,
    deadline_epoch_ms: Option<i64>,
    last_observed_epoch_ms: i64,
    paused_epoch_ms: Option<i64>,
    submitted_epoch_ms: Option<i64>,
    abandoned_epoch_ms: Option<i64>,
    submission_reason: Option<String>,
    answered_count: i32,
    correct_count: i32,
    incorrect_count: i32,
    unanswered_count: i32,
    created_at_utc: String,
    updated_at_utc: String,
}

impl SessionRow {
    fn to_summary_dto(&self) -> StudySessionSummaryDto {
        let remaining_ms = match (self.mode, self.status, self.deadline_epoch_ms) {
            (StudyMode::Exam, StudySessionStatus::InProgress, Some(deadline)) => {
                Some((deadline - self.last_observed_epoch_ms).max(0))
            }
            _ => None,
        };
        let score_percent = match self.mode {
            StudyMode::Exam => {
                if self.status == StudySessionStatus::Submitted && self.total_items > 0 {
                    Some((f64::from(self.correct_count) / f64::from(self.total_items)) * 100.0)
                } else {
                    None
                }
            }
            StudyMode::Tutor => {
                if self.answered_count > 0 {
                    Some((f64::from(self.correct_count) / f64::from(self.answered_count)) * 100.0)
                } else {
                    None
                }
            }
        };

        StudySessionSummaryDto {
            id: self.id.clone(),
            mode: self.mode,
            status: self.status,
            title: self.title.clone(),
            keep_case_order: self.keep_case_order,
            total_items: self.total_items,
            current_item_ordinal: self.current_item_ordinal,
            time_limit_seconds: self.time_limit_seconds,
            started_epoch_ms: self.started_epoch_ms,
            deadline_epoch_ms: self.deadline_epoch_ms,
            last_observed_epoch_ms: self.last_observed_epoch_ms,
            remaining_ms,
            paused_epoch_ms: self.paused_epoch_ms,
            submitted_epoch_ms: self.submitted_epoch_ms,
            abandoned_epoch_ms: self.abandoned_epoch_ms,
            submission_reason: self.submission_reason.clone(),
            answered_count: self.answered_count,
            correct_count: self.correct_count,
            incorrect_count: self.incorrect_count,
            unanswered_count: self.unanswered_count,
            score_percent,
            created_at_utc: self.created_at_utc.clone(),
            updated_at_utc: self.updated_at_utc.clone(),
        }
    }

    fn is_expired_at(&self, effective_now: i64) -> bool {
        self.mode == StudyMode::Exam
            && self.status == StudySessionStatus::InProgress
            && self
                .deadline_epoch_ms
                .is_some_and(|deadline| effective_now >= deadline)
    }
}

#[derive(Debug, Clone)]
struct SessionItemRow {
    id: i64,
    item_ordinal: i32,
    question_id: i64,
    question_revision_id: i64,
    external_id: String,
    clinical_case_revision_id: Option<i64>,
    clinical_case_member_ordinal: Option<i32>,
    case_total_steps: Option<i32>,
    draft_option_ordinal: Option<i32>,
    is_flagged: bool,
    is_submitted: bool,
}

#[derive(Debug, Clone)]
struct AttemptRow {
    id: i64,
    selected_option_ordinal: Option<i32>,
    is_correct: bool,
    is_unanswered: bool,
    active_focus_ms: i64,
    was_flagged: bool,
    submitted_epoch_ms: Option<i64>,
    same_ms_id_exclusive_upper: i64,
}

struct CandidateQuestion {
    question_id: i64,
    revision_id: i64,
    case_revision_id: Option<i64>,
    case_step_ordinal: Option<i32>,
    curriculum_rank: usize,
}

/// Queries live QBank pool counts and curriculum taxonomy for session creation.
pub fn get_qbank_filter_catalog(
    conn: &Connection,
    now_ms: i64,
) -> Result<QBankFilterCatalog, StudySessionError> {
    if now_ms < 0 {
        return Err(StudySessionError::InvalidInput(
            "now_ms must be non-negative",
        ));
    }

    let counts_sql = format!(
        "SELECT
            COUNT(*),
            COALESCE(SUM(CASE WHEN {PRED_UNANSWERED} THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN {PRED_DUE_SRS} THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN {PRED_INCORRECT} THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN {PRED_FLAGGED} THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN {PRED_MASTERED} THEN 1 ELSE 0 END), 0)
         FROM question_heads AS qh
         WHERE qh.availability = 'active'"
    );

    let (
        total_questions,
        unanswered_count,
        due_srs_count,
        incorrect_count,
        flagged_count,
        mastered_count,
    ) = conn.query_row(&counts_sql, [now_ms], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, i64>(1)?,
            row.get::<_, i64>(2)?,
            row.get::<_, i64>(3)?,
            row.get::<_, i64>(4)?,
            row.get::<_, i64>(5)?,
        ))
    })?;

    struct ModuleAcc {
        external_id: String,
        latest_release_id: i64,
        code: i64,
        name: String,
        order_index: i64,
        question_count: i64,
        lessons: BTreeMap<String, LessonAcc>,
    }

    struct LessonAcc {
        external_id: String,
        module_external_id: String,
        latest_release_id: i64,
        name: String,
        order_index: i64,
        question_count: i64,
    }

    let mut modules_map: BTreeMap<String, ModuleAcc> = BTreeMap::new();
    let mut stmt = conn.prepare(
        "SELECT
            r.origin_release_id,
            m.external_id,
            m.code,
            m.name,
            m.order_index,
            l.external_id,
            l.name,
            l.order_index
         FROM question_heads AS qh
         JOIN question_revisions AS r
           ON r.id = qh.active_revision_id
          AND r.question_id = qh.question_id
         JOIN qbank_modules AS m
           ON m.release_id = r.origin_release_id
          AND m.external_id = r.module_external_id
         LEFT JOIN qbank_lessons AS l
           ON l.release_id = r.origin_release_id
          AND l.module_external_id = r.module_external_id
          AND l.external_id = r.lesson_external_id
         WHERE qh.availability = 'active'",
    )?;

    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let release_id: i64 = row.get(0)?;
        let mod_ext: String = row.get(1)?;
        let mod_code: i64 = row.get(2)?;
        let mod_name: String = row.get(3)?;
        let mod_order: i64 = row.get(4)?;
        let les_ext: Option<String> = row.get(5)?;
        let les_name: Option<String> = row.get(6)?;
        let les_order: Option<i64> = row.get(7)?;

        let mod_acc = modules_map
            .entry(mod_ext.clone())
            .or_insert_with(|| ModuleAcc {
                external_id: mod_ext.clone(),
                latest_release_id: release_id,
                code: mod_code,
                name: mod_name.clone(),
                order_index: mod_order,
                question_count: 0,
                lessons: BTreeMap::new(),
            });
        mod_acc.question_count += 1;
        if release_id >= mod_acc.latest_release_id {
            mod_acc.latest_release_id = release_id;
            mod_acc.code = mod_code;
            mod_acc.name = mod_name;
            mod_acc.order_index = mod_order;
        }

        if let (Some(les_ext), Some(les_name), Some(les_order)) = (les_ext, les_name, les_order) {
            let les_acc = mod_acc
                .lessons
                .entry(les_ext.clone())
                .or_insert_with(|| LessonAcc {
                    external_id: les_ext,
                    module_external_id: mod_ext,
                    latest_release_id: release_id,
                    name: les_name.clone(),
                    order_index: les_order,
                    question_count: 0,
                });
            les_acc.question_count += 1;
            if release_id >= les_acc.latest_release_id {
                les_acc.latest_release_id = release_id;
                les_acc.name = les_name;
                les_acc.order_index = les_order;
            }
        }
    }

    let mut modules: Vec<QBankFilterModuleDto> = modules_map
        .into_values()
        .map(|m| {
            let mut lessons: Vec<QBankFilterLessonDto> = m
                .lessons
                .into_values()
                .map(|l| QBankFilterLessonDto {
                    external_id: l.external_id,
                    module_external_id: l.module_external_id,
                    name: l.name,
                    order_index: l.order_index,
                    question_count: l.question_count,
                })
                .collect();
            lessons.sort_by(|a, b| {
                a.order_index
                    .cmp(&b.order_index)
                    .then_with(|| a.external_id.cmp(&b.external_id))
            });
            QBankFilterModuleDto {
                external_id: m.external_id,
                code: m.code,
                name: m.name,
                order_index: m.order_index,
                question_count: m.question_count,
                lessons,
            }
        })
        .collect();

    modules.sort_by(|a, b| {
        a.order_index
            .cmp(&b.order_index)
            .then_with(|| a.external_id.cmp(&b.external_id))
    });

    Ok(QBankFilterCatalog {
        total_questions,
        unanswered_count,
        due_srs_count,
        incorrect_count,
        flagged_count,
        mastered_count,
        modules,
    })
}

/// Lists recent study sessions ordered by latest observed activity descending.
pub fn list_study_sessions(
    conn: &Connection,
    limit: u32,
) -> Result<Vec<StudySessionSummaryDto>, StudySessionError> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let clamped = i64::from(limit.min(MAX_LIST_SESSIONS_LIMIT));
    let sql = format!(
        "SELECT {SESSION_SELECT_COLS}
         FROM study_sessions
         ORDER BY CASE WHEN mode = 'exam' AND status = 'in_progress' THEN 0 ELSE 1 END ASC,
                  last_observed_epoch_ms DESC,
                  started_epoch_ms DESC,
                  id DESC
         LIMIT ?1"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([clamped], map_session_row)?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?.to_summary_dto());
    }
    Ok(out)
}

/// Auto-submits any in-progress Exam sessions whose UTC `deadline_epoch_ms` has passed.
pub fn sweep_expired_exam_sessions(
    conn: &mut Connection,
    now_ms: i64,
) -> Result<Vec<String>, StudySessionError> {
    if now_ms <= 0 {
        return Err(StudySessionError::InvalidInput("now_ms must be positive"));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let expired_ids: Vec<(String, i64)> = {
        let mut stmt = tx.prepare(
            "SELECT id, last_observed_epoch_ms
             FROM study_sessions
             WHERE mode = 'exam'
               AND status = 'in_progress'
               AND deadline_epoch_ms IS NOT NULL
               AND (deadline_epoch_ms <= ?1 OR last_observed_epoch_ms >= deadline_epoch_ms)
             ORDER BY started_epoch_ms ASC, id ASC",
        )?;
        stmt.query_map([now_ms], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?
    };

    let mut swept = Vec::with_capacity(expired_ids.len());
    for (session_id, last_observed) in expired_ids {
        let effective_now = now_ms.max(last_observed);
        finalize_session_in_tx(
            &tx,
            &session_id,
            false,
            true,
            &BTreeMap::new(),
            effective_now,
        )?;
        swept.push(session_id);
    }

    tx.commit()?;
    Ok(swept)
}

/// Pure read-only check for an unexpired in-progress Exam session. Never mutates DB state.
pub fn has_unexpired_active_exam_readonly(
    conn: &Connection,
    now_ms: i64,
) -> Result<bool, StudySessionError> {
    if now_ms <= 0 {
        return Err(StudySessionError::InvalidInput("now_ms must be positive"));
    }
    let exists: i64 = conn.query_row(
        "SELECT EXISTS(
            SELECT 1
            FROM study_sessions
            WHERE mode = 'exam'
              AND status = 'in_progress'
              AND (
                  deadline_epoch_ms IS NULL
                  OR (deadline_epoch_ms > ?1 AND last_observed_epoch_ms < deadline_epoch_ms)
              )
        )",
        [now_ms],
        |row| row.get(0),
    )?;
    Ok(exists != 0)
}

/// Direct query (without LIMIT 200 truncation) returning the latest in-progress Exam session ID,
/// intended for post-restore verification after `sweep_expired_exam_sessions`.
pub fn find_active_in_progress_exam_id(
    conn: &Connection,
) -> Result<Option<String>, StudySessionError> {
    conn.query_row(
        "SELECT id
         FROM study_sessions
         WHERE mode = 'exam' AND status = 'in_progress'
         ORDER BY last_observed_epoch_ms DESC, started_epoch_ms DESC, id DESC
         LIMIT 1",
        [],
        |row| row.get(0),
    )
    .optional()
    .map_err(StudySessionError::from)
}

/// Sweeps any expired Exam sessions and reports whether an active Exam is still in progress.
pub fn has_active_in_progress_exam(
    conn: &mut Connection,
    now_ms: i64,
) -> Result<bool, StudySessionError> {
    sweep_expired_exam_sessions(conn, now_ms)?;
    let exists: i64 = conn.query_row(
        "SELECT EXISTS(
            SELECT 1
            FROM study_sessions
            WHERE mode = 'exam' AND status = 'in_progress'
        )",
        [],
        |row| row.get(0),
    )?;
    Ok(exists != 0)
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct QuestionFilters {
    pub pool: QuestionPoolFilter,
    pub module_external_ids: Vec<String>,
    pub lesson_external_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lesson_keys: Vec<QBankLessonKey>,
    pub difficulties: Vec<i32>,
    pub question_ids: Vec<i64>,
    pub quick_mode: bool,
}

impl From<&CreateStudySessionInput> for QuestionFilters {
    fn from(value: &CreateStudySessionInput) -> Self {
        Self {
            pool: value.pool,
            module_external_ids: value.module_external_ids.clone(),
            lesson_external_ids: value.lesson_external_ids.clone(),
            lesson_keys: value.lesson_keys.clone(),
            difficulties: value.difficulties.clone(),
            question_ids: value.question_ids.clone(),
            quick_mode: value.quick_mode,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchingCount {
    pub matched_count: i64,
    pub as_of_epoch_ms: i64,
}

fn filter_sql(
    input: &QuestionFilters,
    now_ms: i64,
) -> Result<(String, Vec<SqlValue>), StudySessionError> {
    if now_ms <= 0 || input.difficulties.iter().any(|d| !(1..=5).contains(d)) {
        return Err(StudySessionError::InvalidInput(
            "invalid time or difficulty",
        ));
    }
    let modules = normalize_external_filter_ids(&input.module_external_ids, "module_external_ids")?;
    let lessons = normalize_external_filter_ids(&input.lesson_external_ids, "lesson_external_ids")?;
    let lesson_keys = normalize_lesson_keys(&input.lesson_keys)?;
    let difficulties: Vec<i32> = input
        .difficulties
        .iter()
        .copied()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let question_ids = normalize_question_ids(&input.question_ids);

    let lesson_join = if lessons.is_empty() && lesson_keys.is_empty() {
        "LEFT JOIN"
    } else {
        "JOIN"
    };

    let mut sql = format!(
        " FROM question_heads AS qh
         JOIN questions AS q ON q.id = qh.question_id
         JOIN question_revisions AS r
           ON r.id = qh.active_revision_id
          AND r.question_id = qh.question_id
         JOIN qbank_modules AS m
           ON m.release_id = r.origin_release_id
          AND m.external_id = r.module_external_id
         {lesson_join} qbank_lessons AS l
           ON l.release_id = r.origin_release_id
          AND l.module_external_id = r.module_external_id
          AND l.external_id = r.lesson_external_id
         LEFT JOIN clinical_case_members AS ccm
           ON ccm.case_revision_id = r.case_revision_id
          AND ccm.question_id = qh.question_id
         WHERE qh.availability = 'active'"
    );

    let mut bind_params: Vec<SqlValue> = Vec::new();
    let skip_pool_for_quick_mode = input.quick_mode
        && matches!(
            input.pool,
            QuestionPoolFilter::All | QuestionPoolFilter::DueSrs
        );
    if !skip_pool_for_quick_mode {
        match input.pool {
            QuestionPoolFilter::All => {}
            QuestionPoolFilter::Mastered => {
                sql.push_str(" AND ");
                sql.push_str(PRED_MASTERED);
            }
            QuestionPoolFilter::Unanswered => {
                sql.push_str(" AND ");
                sql.push_str(PRED_UNANSWERED);
            }
            QuestionPoolFilter::DueSrs => {
                bind_params.push(SqlValue::Integer(now_ms));
                sql.push_str(&format!(" AND {}", pred_due_srs_at(bind_params.len())));
            }
            QuestionPoolFilter::Incorrect => {
                sql.push_str(" AND ");
                sql.push_str(PRED_INCORRECT);
            }
            QuestionPoolFilter::Flagged => {
                sql.push_str(" AND ");
                sql.push_str(PRED_FLAGGED);
            }
        }
    }

    append_text_in_clause(&mut sql, "r.module_external_id", &modules, &mut bind_params);
    if !lesson_keys.is_empty() {
        append_lesson_keys_in_clause(&mut sql, &lesson_keys, &mut bind_params);
    } else {
        append_text_in_clause(&mut sql, "r.lesson_external_id", &lessons, &mut bind_params);
    }
    append_int_in_clause(&mut sql, "r.difficulty", &difficulties, &mut bind_params);
    append_i64_in_clause(&mut sql, "qh.question_id", &question_ids, &mut bind_params);
    Ok((sql, bind_params))
}

pub fn count_matching_questions(
    conn: &Connection,
    input: &QuestionFilters,
    now_ms: i64,
) -> Result<MatchingCount, StudySessionError> {
    let (sql, args) = filter_sql(input, now_ms)?;
    let matched_count = conn.query_row(
        &format!("SELECT COUNT(*){sql}"),
        params_from_iter(args),
        |row| row.get(0),
    )?;
    Ok(MatchingCount {
        matched_count,
        as_of_epoch_ms: now_ms,
    })
}

fn load_candidates(
    tx: &Connection,
    input: &CreateStudySessionInput,
    now_ms: i64,
) -> Result<Vec<CandidateQuestion>, StudySessionError> {
    let (filter, mut bind_params) = filter_sql(&QuestionFilters::from(input), now_ms)?;
    let order_by = if input.quick_mode {
        bind_params.push(SqlValue::Integer(now_ms));
        let due_pred = pred_due_srs_at(bind_params.len());
        format!(
            "ORDER BY CASE
                WHEN {due_pred} THEN 0
                WHEN {PRED_INCORRECT} THEN 1
                WHEN {PRED_UNANSWERED} THEN 2
                ELSE 3
             END ASC, m.order_index ASC, CASE WHEN l.order_index IS NULL THEN 1 ELSE 0 END ASC, l.order_index ASC, q.external_id ASC, q.id ASC"
        )
    } else {
        "ORDER BY m.order_index ASC, CASE WHEN l.order_index IS NULL THEN 1 ELSE 0 END ASC, l.order_index ASC, q.external_id ASC, q.id ASC".to_string()
    };
    let sql = format!(
        "SELECT qh.question_id, qh.active_revision_id, r.case_revision_id, ccm.step_ordinal
        {filter} {order_by}"
    );
    let candidates: Vec<CandidateQuestion> = {
        let mut stmt = tx.prepare(&sql)?;
        let rows = stmt.query_map(params_from_iter(bind_params), |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, Option<i64>>(2)?,
                row.get::<_, Option<i32>>(3)?,
            ))
        })?;

        let mut list = Vec::new();
        for (idx, row_res) in rows.enumerate() {
            let (question_id, revision_id, case_revision_id, case_step_ordinal) = row_res?;
            list.push(CandidateQuestion {
                question_id,
                revision_id,
                case_revision_id,
                case_step_ordinal,
                curriculum_rank: idx,
            });
        }
        list
    };

    Ok(candidates)
}

fn session_deadline(
    input: &CreateStudySessionInput,
    now_ms: i64,
) -> Result<Option<i64>, StudySessionError> {
    if now_ms <= 0 {
        return Err(StudySessionError::InvalidInput("now_ms must be positive"));
    }
    if input.question_limit == Some(0) {
        return Err(StudySessionError::InvalidInput(
            "question_limit must be positive",
        ));
    }
    for &diff in &input.difficulties {
        if !(1..=5).contains(&diff) {
            return Err(StudySessionError::InvalidInput(
                "difficulties must be between 1 and 5",
            ));
        }
    }

    let deadline_epoch_ms = match input.mode {
        StudyMode::Tutor => {
            if input.time_limit_seconds.is_some() {
                return Err(StudySessionError::InvalidInput(
                    "tutor sessions do not support time_limit_seconds",
                ));
            }
            None
        }
        StudyMode::Exam => {
            let secs = input
                .time_limit_seconds
                .ok_or(StudySessionError::InvalidInput(
                    "exam sessions require positive time_limit_seconds",
                ))?;
            if secs <= 0 {
                return Err(StudySessionError::InvalidInput(
                    "time_limit_seconds must be positive",
                ));
            }
            let duration_ms = secs
                .checked_mul(1000)
                .ok_or(StudySessionError::InvalidInput(
                    "time_limit_seconds overflow",
                ))?;
            let deadline =
                now_ms
                    .checked_add(duration_ms)
                    .ok_or(StudySessionError::InvalidInput(
                        "deadline_epoch_ms overflow",
                    ))?;
            Some(deadline)
        }
    };

    Ok(deadline_epoch_ms)
}

fn choose_questions(
    tx: &Connection,
    input: &CreateStudySessionInput,
    now_ms: i64,
) -> Result<(Vec<CandidateQuestion>, i32), StudySessionError> {
    let candidates = load_candidates(tx, input, now_ms)?;
    if candidates.is_empty() {
        if !input.question_ids.is_empty() {
            return Err(StudySessionError::InvalidInput(
                "Không tìm thấy câu hỏi hợp lệ hoặc đang hoạt động trong danh sách đã chọn.",
            ));
        }
        return Err(StudySessionError::NoMatchingQuestions);
    }

    let effective_keep_case_order =
        input.keep_case_order && !input.quick_mode && input.question_ids.is_empty();
    let effective_shuffle = input.shuffle && !input.quick_mode;
    let selected = select_session_items(
        candidates,
        effective_keep_case_order,
        effective_shuffle,
        input.question_limit,
    );
    let total_items = i32::try_from(selected.len())
        .map_err(|_| StudySessionError::InvalidInput("too many questions selected"))?;
    if total_items <= 0 {
        return Err(StudySessionError::NoMatchingQuestions);
    }

    Ok((selected, total_items))
}

/// Creates a persistent Tutor or Exam session pinning active immutable question revisions.
pub fn create_study_session(
    conn: &mut Connection,
    mut input: CreateStudySessionInput,
    knowledge: &KnowledgeIndex,
    now_ms: i64,
) -> Result<StudySessionStateDto, StudySessionError> {
    if input.quick_mode || !input.question_ids.is_empty() {
        input.keep_case_order = false;
    }
    let deadline_epoch_ms = session_deadline(&input, now_ms)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let (selected, total_items) = choose_questions(&tx, &input, now_ms)?;
    let session_id = Uuid::new_v4().to_string();
    let title = input
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            let mode_label = match input.mode {
                StudyMode::Tutor => "Tutor",
                StudyMode::Exam => "Exam",
            };
            format!("{mode_label} · {total_items} câu")
        });

    let filter_snapshot_json = serde_json::to_string(&input)
        .map_err(|_| StudySessionError::InvalidInput("failed to serialize filter snapshot"))?;
    let now_utc = format_epoch_ms_utc(now_ms);

    tx.execute(
        "INSERT INTO study_sessions (
            id, mode, status, title, filter_snapshot_json, keep_case_order,
            total_items, current_item_ordinal, time_limit_seconds, started_epoch_ms,
            deadline_epoch_ms, last_observed_epoch_ms, paused_epoch_ms, submitted_epoch_ms,
            abandoned_epoch_ms, submission_reason, scoring_rule_version,
            answered_count, correct_count, incorrect_count, unanswered_count,
            created_at_utc, updated_at_utc
         ) VALUES (
            ?1, ?2, 'in_progress', ?3, ?4, ?5,
            ?6, 1, ?7, ?8,
            ?9, ?8, NULL, NULL,
            NULL, NULL, 1,
            0, 0, 0, ?6,
            ?10, ?10
         )",
        params![
            session_id,
            input.mode.as_db_str(),
            title,
            filter_snapshot_json,
            i64::from(input.keep_case_order),
            total_items,
            input.time_limit_seconds,
            now_ms,
            deadline_epoch_ms,
            now_utc,
        ],
    )?;

    {
        let mut item_stmt = tx.prepare(
            "INSERT INTO study_session_items (
                session_id, mode, item_ordinal, question_id, question_revision_id,
                clinical_case_revision_id, clinical_case_member_ordinal,
                draft_option_ordinal, is_flagged, is_submitted, updated_at_utc
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, 0, 0, ?8)",
        )?;
        for (idx, cand) in selected.iter().enumerate() {
            let item_ordinal = i32::try_from(idx + 1)
                .map_err(|_| StudySessionError::InvalidInput("item ordinal overflow"))?;
            let (case_rev_id, case_step_ord) = match (cand.case_revision_id, cand.case_step_ordinal)
            {
                (Some(crid), Some(step)) => (Some(crid), Some(step)),
                _ => (None, None),
            };
            item_stmt.execute(params![
                session_id,
                input.mode.as_db_str(),
                item_ordinal,
                cand.question_id,
                cand.revision_id,
                case_rev_id,
                case_step_ord,
                now_utc,
            ])?;
        }
    }

    if input.mode == StudyMode::Exam {
        tx.execute("INSERT INTO exam_item_insights(item_id,tracking_complete,change_count,updated_ms)
                    SELECT id,1,0,?1 FROM study_session_items WHERE session_id=?2", params![now_ms, session_id])?;
    }
    let dto = load_session_state_in_tx(&tx, &session_id, Some(1), knowledge, now_ms)?;
    tx.commit()?;
    Ok(dto)
}

/// Fetches the current session state and active question detail, enforcing UTC exam deadlines.
pub fn get_study_session_state(
    conn: &mut Connection,
    session_id: &str,
    item_ordinal: Option<i32>,
    knowledge: &KnowledgeIndex,
    now_ms: i64,
) -> Result<StudySessionStateDto, StudySessionError> {
    let sid = require_non_empty_id(session_id, "session_id")?;
    if now_ms < 0 {
        return Err(StudySessionError::InvalidInput(
            "now_ms must be non-negative",
        ));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut session = load_session_row(&tx, sid)?;

    let effective_now = if matches!(
        session.status,
        StudySessionStatus::InProgress | StudySessionStatus::Paused
    ) {
        ensure_clock_not_before_start(&session, now_ms)?
    } else {
        now_ms.max(session.last_observed_epoch_ms)
    };

    if session.is_expired_at(effective_now) {
        finalize_session_in_tx(&tx, sid, false, true, &BTreeMap::new(), effective_now)?;
        session = load_session_row(&tx, sid)?;
    } else if session.mode == StudyMode::Exam
        && session.status == StudySessionStatus::InProgress
        && effective_now > session.last_observed_epoch_ms
    {
        let now_utc = format_epoch_ms_utc(effective_now);
        tx.execute(
            "UPDATE study_sessions
             SET last_observed_epoch_ms = ?1, updated_at_utc = ?2
             WHERE id = ?3",
            params![effective_now, now_utc, sid],
        )?;
        session.last_observed_epoch_ms = effective_now;
        session.updated_at_utc = now_utc;
    }

    let target_ordinal = item_ordinal.unwrap_or(session.current_item_ordinal);
    if target_ordinal < 1 || target_ordinal > session.total_items {
        return Err(StudySessionError::ItemNotFound(target_ordinal));
    }

    if item_ordinal.is_some()
        && session.status == StudySessionStatus::InProgress
        && target_ordinal != session.current_item_ordinal
    {
        let now_utc = format_epoch_ms_utc(effective_now);
        tx.execute(
            "UPDATE study_sessions
             SET current_item_ordinal = ?1, last_observed_epoch_ms = ?2, updated_at_utc = ?3
             WHERE id = ?4",
            params![target_ordinal, effective_now, now_utc, sid],
        )?;
    }

    let dto = load_session_state_in_tx(&tx, sid, Some(target_ordinal), knowledge, effective_now)?;
    tx.commit()?;
    Ok(dto)
}

/// Advances the monotonic `last_observed_epoch_ms` clock and auto-submits expired Exams.
pub fn observe_session_clock(
    conn: &mut Connection,
    session_id: &str,
    knowledge: &KnowledgeIndex,
    now_ms: i64,
) -> Result<StudySessionStateDto, StudySessionError> {
    let sid = require_non_empty_id(session_id, "session_id")?;
    if now_ms < 0 {
        return Err(StudySessionError::InvalidInput(
            "now_ms must be non-negative",
        ));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let session = load_session_row(&tx, sid)?;

    if matches!(
        session.status,
        StudySessionStatus::Submitted | StudySessionStatus::Abandoned
    ) {
        let effective_now = now_ms.max(session.last_observed_epoch_ms);
        let dto = load_session_state_in_tx(&tx, sid, None, knowledge, effective_now)?;
        tx.commit()?;
        return Ok(dto);
    }

    let effective_now = ensure_clock_not_before_start(&session, now_ms)?;
    if session.is_expired_at(effective_now) {
        finalize_session_in_tx(&tx, sid, false, true, &BTreeMap::new(), effective_now)?;
    } else if session.status == StudySessionStatus::InProgress
        && effective_now > session.last_observed_epoch_ms
    {
        let now_utc = format_epoch_ms_utc(effective_now);
        tx.execute(
            "UPDATE study_sessions
             SET last_observed_epoch_ms = ?1, updated_at_utc = ?2
             WHERE id = ?3",
            params![effective_now, now_utc, sid],
        )?;
    }

    let dto = load_session_state_in_tx(&tx, sid, None, knowledge, effective_now)?;
    tx.commit()?;
    Ok(dto)
}

/// Persists a draft answer choice and/or flag state on an active, unlocked, unsubmitted item.
pub fn update_session_item_draft(
    conn: &mut Connection,
    session_id: &str,
    item_ordinal: i32,
    draft_option_ordinal: Option<i32>,
    is_flagged: Option<bool>,
    now_ms: i64,
) -> Result<(), StudySessionError> {
    let sid = require_non_empty_id(session_id, "session_id")?;
    if now_ms < 0 {
        return Err(StudySessionError::InvalidInput(
            "now_ms must be non-negative",
        ));
    }
    if let Some(opt) = draft_option_ordinal
        && !(1..=4).contains(&opt)
    {
        return Err(StudySessionError::InvalidOption(opt));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let session = load_session_row(&tx, sid)?;
    if session.status != StudySessionStatus::InProgress {
        return Err(StudySessionError::SessionNotActive(sid.to_string()));
    }

    let effective_now = ensure_clock_not_before_start(&session, now_ms)?;
    if session.is_expired_at(effective_now) {
        finalize_session_in_tx(&tx, sid, false, true, &BTreeMap::new(), effective_now)?;
        tx.commit()?;
        return Err(StudySessionError::SessionNotActive(sid.to_string()));
    }

    let items = load_session_items(&tx, sid)?;
    let item = items
        .iter()
        .find(|it| it.item_ordinal == item_ordinal)
        .ok_or(StudySessionError::ItemNotFound(item_ordinal))?;

    if item.is_submitted {
        return Err(StudySessionError::ItemAlreadySubmitted(item_ordinal));
    }
    if is_item_locked(&session, &items, item) {
        return Err(StudySessionError::ItemLocked(item_ordinal));
    }

    let next_draft = draft_option_ordinal.or(item.draft_option_ordinal);
    let next_flagged = is_flagged.unwrap_or(item.is_flagged);
    let now_utc = format_epoch_ms_utc(effective_now);

    tx.execute(
        "UPDATE study_session_items
         SET draft_option_ordinal = ?1, is_flagged = ?2, updated_at_utc = ?3
         WHERE id = ?4",
        params![next_draft, i64::from(next_flagged), now_utc, item.id],
    )?;
    if session.mode == StudyMode::Exam {
        crate::insights::track(&tx, item.id, draft_option_ordinal, effective_now)?;
    }

    if effective_now > session.last_observed_epoch_ms {
        tx.execute(
            "UPDATE study_sessions
             SET last_observed_epoch_ms = ?1, updated_at_utc = ?2
             WHERE id = ?3",
            params![effective_now, now_utc, sid],
        )?;
    }

    tx.commit()?;
    Ok(())
}

/// Locks a sequential clinical case step in an active Exam without grading or revealing answers.
pub fn lock_exam_case_step(
    conn: &mut Connection,
    session_id: &str,
    item_ordinal: i32,
    selected_option_ordinal: i32,
    knowledge: &KnowledgeIndex,
    now_ms: i64,
) -> Result<StudySessionStateDto, StudySessionError> {
    let sid = require_non_empty_id(session_id, "session_id")?;
    if now_ms < 0 {
        return Err(StudySessionError::InvalidInput(
            "now_ms must be non-negative",
        ));
    }
    if !(1..=4).contains(&selected_option_ordinal) {
        return Err(StudySessionError::InvalidOption(selected_option_ordinal));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let session = load_session_row(&tx, sid)?;
    if session.mode != StudyMode::Exam {
        return Err(StudySessionError::InvalidInput(
            "lock_exam_case_step is only valid for exam sessions",
        ));
    }
    if session.status != StudySessionStatus::InProgress {
        return Err(StudySessionError::SessionNotActive(sid.to_string()));
    }

    let effective_now = ensure_clock_not_before_start(&session, now_ms)?;
    if session.is_expired_at(effective_now) {
        finalize_session_in_tx(&tx, sid, false, true, &BTreeMap::new(), effective_now)?;
        tx.commit()?;
        return Err(StudySessionError::SessionNotActive(sid.to_string()));
    }

    let items = load_session_items(&tx, sid)?;
    let item = items
        .iter()
        .find(|it| it.item_ordinal == item_ordinal)
        .ok_or(StudySessionError::ItemNotFound(item_ordinal))?;

    if item.clinical_case_revision_id.is_none() {
        return Err(StudySessionError::InvalidInput(
            "lock_exam_case_step requires a clinical case item",
        ));
    }
    if item.is_submitted {
        return Err(StudySessionError::ItemAlreadySubmitted(item_ordinal));
    }
    if is_item_locked(&session, &items, item) {
        return Err(StudySessionError::ItemLocked(item_ordinal));
    }

    let now_utc = format_epoch_ms_utc(effective_now);
    tx.execute(
        "UPDATE study_session_items
         SET draft_option_ordinal = ?1, is_submitted = 1, updated_at_utc = ?2
         WHERE id = ?3",
        params![selected_option_ordinal, now_utc, item.id],
    )?;
    crate::insights::track(&tx, item.id, Some(selected_option_ordinal), effective_now)?;

    let next_ordinal = if item_ordinal < session.total_items {
        item_ordinal + 1
    } else {
        item_ordinal
    };
    tx.execute(
        "UPDATE study_sessions
         SET current_item_ordinal = ?1, last_observed_epoch_ms = ?2, updated_at_utc = ?3
         WHERE id = ?4",
        params![next_ordinal, effective_now, now_utc, sid],
    )?;

    let dto = load_session_state_in_tx(&tx, sid, Some(next_ordinal), knowledge, effective_now)?;
    tx.commit()?;
    Ok(dto)
}

/// Submits and grades one Tutor item immediately, running RatingAdvisor + FSRS-5, and auto-completes on last item.
pub fn submit_tutor_item(
    conn: &mut Connection,
    session_id: &str,
    item_ordinal: i32,
    selected_option_ordinal: i32,
    active_focus_ms: i64,
    knowledge: &KnowledgeIndex,
    now_ms: i64,
) -> Result<StudySessionStateDto, StudySessionError> {
    let sid = require_non_empty_id(session_id, "session_id")?;
    if now_ms < 0 {
        return Err(StudySessionError::InvalidInput(
            "now_ms must be non-negative",
        ));
    }
    if !(1..=4).contains(&selected_option_ordinal) {
        return Err(StudySessionError::InvalidOption(selected_option_ordinal));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let session = load_session_row(&tx, sid)?;
    if session.mode != StudyMode::Tutor {
        return Err(StudySessionError::InvalidInput(
            "submit_tutor_item is only valid for tutor sessions",
        ));
    }
    if session.status != StudySessionStatus::InProgress {
        return Err(StudySessionError::SessionNotActive(sid.to_string()));
    }

    let effective_now = ensure_clock_not_before_start(&session, now_ms)?;
    let items = load_session_items(&tx, sid)?;
    let item = items
        .iter()
        .find(|it| it.item_ordinal == item_ordinal)
        .ok_or(StudySessionError::ItemNotFound(item_ordinal))?;

    if item.is_submitted {
        return Err(StudySessionError::ItemAlreadySubmitted(item_ordinal));
    }
    if is_item_locked(&session, &items, item) {
        return Err(StudySessionError::ItemLocked(item_ordinal));
    }

    grade_and_record_attempt_in_tx(
        &tx,
        &session,
        item,
        Some(selected_option_ordinal),
        active_focus_ms,
        effective_now,
    )?;

    let (answered_count, correct_count, incorrect_count, unanswered_count, remaining_unsubmitted) =
        tally_session_progress_in_tx(&tx, sid, session.total_items)?;
    let now_utc = format_epoch_ms_utc(effective_now);

    if remaining_unsubmitted == 0 {
        tx.execute(
            "UPDATE study_sessions
             SET status = 'submitted',
                 current_item_ordinal = ?1,
                 last_observed_epoch_ms = ?2,
                 paused_epoch_ms = NULL,
                 submitted_epoch_ms = ?2,
                 submission_reason = 'completed',
                 answered_count = ?3,
                 correct_count = ?4,
                 incorrect_count = ?5,
                 unanswered_count = ?6,
                 updated_at_utc = ?7
             WHERE id = ?8",
            params![
                item_ordinal,
                effective_now,
                answered_count,
                correct_count,
                incorrect_count,
                unanswered_count,
                now_utc,
                sid,
            ],
        )?;
        enqueue_completed_session_by_id(&tx, sid, effective_now)?;
    } else {
        tx.execute(
            "UPDATE study_sessions
             SET current_item_ordinal = ?1,
                 last_observed_epoch_ms = ?2,
                 answered_count = ?3,
                 correct_count = ?4,
                 incorrect_count = ?5,
                 unanswered_count = ?6,
                 updated_at_utc = ?7
             WHERE id = ?8",
            params![
                item_ordinal,
                effective_now,
                answered_count,
                correct_count,
                incorrect_count,
                unanswered_count,
                now_utc,
                sid,
            ],
        )?;
    }

    let dto = load_session_state_in_tx(&tx, sid, Some(item_ordinal), knowledge, effective_now)?;
    tx.commit()?;
    Ok(dto)
}

/// Pauses an active Tutor session. Exam sessions strictly reject pausing with `ExamCannotPause`.
pub fn pause_tutor_session(
    conn: &mut Connection,
    session_id: &str,
    now_ms: i64,
) -> Result<StudySessionSummaryDto, StudySessionError> {
    let sid = require_non_empty_id(session_id, "session_id")?;
    if now_ms < 0 {
        return Err(StudySessionError::InvalidInput(
            "now_ms must be non-negative",
        ));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let session = load_session_row(&tx, sid)?;
    if session.mode == StudyMode::Exam {
        return Err(StudySessionError::ExamCannotPause);
    }
    if session.status != StudySessionStatus::InProgress {
        return Err(StudySessionError::SessionNotActive(sid.to_string()));
    }

    let effective_now = ensure_clock_not_before_start(&session, now_ms)?;
    let now_utc = format_epoch_ms_utc(effective_now);
    tx.execute(
        "UPDATE study_sessions
         SET status = 'paused',
             paused_epoch_ms = ?1,
             last_observed_epoch_ms = ?1,
             updated_at_utc = ?2
         WHERE id = ?3",
        params![effective_now, now_utc, sid],
    )?;

    let summary = load_session_row(&tx, sid)?.to_summary_dto();
    tx.commit()?;
    Ok(summary)
}

/// Resumes a paused Tutor session back to `InProgress`.
pub fn resume_tutor_session(
    conn: &mut Connection,
    session_id: &str,
    knowledge: &KnowledgeIndex,
    now_ms: i64,
) -> Result<StudySessionStateDto, StudySessionError> {
    let sid = require_non_empty_id(session_id, "session_id")?;
    if now_ms < 0 {
        return Err(StudySessionError::InvalidInput(
            "now_ms must be non-negative",
        ));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let session = load_session_row(&tx, sid)?;
    if session.mode == StudyMode::Exam {
        return Err(StudySessionError::ExamCannotPause);
    }
    if !matches!(
        session.status,
        StudySessionStatus::Paused | StudySessionStatus::InProgress
    ) {
        return Err(StudySessionError::SessionNotActive(sid.to_string()));
    }

    let effective_now = ensure_clock_not_before_start(&session, now_ms)?;
    let now_utc = format_epoch_ms_utc(effective_now);
    tx.execute(
        "UPDATE study_sessions
         SET status = 'in_progress',
             paused_epoch_ms = NULL,
             last_observed_epoch_ms = ?1,
             updated_at_utc = ?2
         WHERE id = ?3",
        params![effective_now, now_utc, sid],
    )?;

    let dto = load_session_state_in_tx(&tx, sid, None, knowledge, effective_now)?;
    tx.commit()?;
    Ok(dto)
}

/// Finishes (submits) or abandons an active/paused session.
/// For Exam submissions, grades all ungraded items by `draft_option_ordinal` and logs FSRS-5 reviews in one transaction.
pub fn finish_or_abandon_session(
    conn: &mut Connection,
    session_id: &str,
    abandon: bool,
    focus_ms_by_item: &BTreeMap<i32, i64>,
    knowledge: &KnowledgeIndex,
    now_ms: i64,
) -> Result<StudySessionStateDto, StudySessionError> {
    let sid = require_non_empty_id(session_id, "session_id")?;
    if now_ms < 0 {
        return Err(StudySessionError::InvalidInput(
            "now_ms must be non-negative",
        ));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let session = load_session_row(&tx, sid)?;
    if matches!(
        session.status,
        StudySessionStatus::Submitted | StudySessionStatus::Abandoned
    ) {
        return Err(StudySessionError::SessionNotActive(sid.to_string()));
    }

    let effective_now = ensure_clock_not_before_start(&session, now_ms)?;
    let is_timeout = session.is_expired_at(effective_now);
    let effective_abandon = if is_timeout { false } else { abandon };

    finalize_session_in_tx(
        &tx,
        sid,
        effective_abandon,
        is_timeout,
        focus_ms_by_item,
        effective_now,
    )?;

    let dto = load_session_state_in_tx(&tx, sid, None, knowledge, effective_now)?;
    tx.commit()?;
    Ok(dto)
}

fn require_non_empty_id<'a>(
    raw: &'a str,
    label: &'static str,
) -> Result<&'a str, StudySessionError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(StudySessionError::InvalidInput(label));
    }
    Ok(trimmed)
}

fn ensure_clock_not_before_start(
    session: &SessionRow,
    now_ms: i64,
) -> Result<i64, StudySessionError> {
    if now_ms < session.started_epoch_ms {
        return Err(StudySessionError::ClockMovedBackward {
            observed_ms: now_ms,
            last_observed_ms: session.last_observed_epoch_ms,
        });
    }
    Ok(now_ms.max(session.last_observed_epoch_ms))
}

fn normalize_external_filter_ids(
    raw: &[String],
    _field: &'static str,
) -> Result<Vec<String>, StudySessionError> {
    let mut set = BTreeSet::new();
    for entry in raw {
        let trimmed = entry.trim();
        if trimmed.is_empty() {
            return Err(StudySessionError::InvalidInput(
                "filter identifiers must not be empty",
            ));
        }
        set.insert(trimmed.to_string());
    }
    Ok(set.into_iter().collect())
}

fn normalize_lesson_keys(
    raw: &[QBankLessonKey],
) -> Result<Vec<(String, String)>, StudySessionError> {
    let mut set = BTreeSet::new();
    for entry in raw {
        let module_id = entry.module_external_id.trim();
        let lesson_id = entry.lesson_external_id.trim();
        if module_id.is_empty() || lesson_id.is_empty() {
            return Err(StudySessionError::InvalidInput(
                "filter identifiers must not be empty",
            ));
        }
        set.insert((module_id.to_string(), lesson_id.to_string()));
    }
    Ok(set.into_iter().collect())
}

fn append_lesson_keys_in_clause(
    sql: &mut String,
    keys: &[(String, String)],
    bind_params: &mut Vec<SqlValue>,
) {
    if keys.is_empty() {
        return;
    }
    sql.push_str(" AND (r.module_external_id, r.lesson_external_id) IN (VALUES ");
    for (idx, (module_id, lesson_id)) in keys.iter().enumerate() {
        if idx > 0 {
            sql.push_str(", ");
        }
        bind_params.push(SqlValue::Text(module_id.clone()));
        let mod_param = bind_params.len();
        bind_params.push(SqlValue::Text(lesson_id.clone()));
        let les_param = bind_params.len();
        sql.push_str(&format!("(?{mod_param}, ?{les_param})"));
    }
    sql.push(')');
}

fn append_text_in_clause(
    sql: &mut String,
    col: &str,
    values: &[String],
    bind_params: &mut Vec<SqlValue>,
) {
    if values.is_empty() {
        return;
    }
    sql.push_str(" AND ");
    sql.push_str(col);
    sql.push_str(" IN (");
    for (idx, val) in values.iter().enumerate() {
        if idx > 0 {
            sql.push_str(", ");
        }
        bind_params.push(SqlValue::Text(val.clone()));
        sql.push_str(&format!("?{}", bind_params.len()));
    }
    sql.push(')');
}

fn pred_due_srs_at(param_idx: usize) -> String {
    format!(
        "EXISTS (
            SELECT 1 FROM srs_cards AS sc
            WHERE sc.question_id = qh.question_id
              AND sc.card_kind = 'qbank'
              AND sc.is_suspended = 0
              AND sc.due_epoch_ms <= ?{param_idx}
        )"
    )
}

fn normalize_question_ids(raw: &[i64]) -> Vec<i64> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::with_capacity(raw.len());
    for &id in raw {
        if seen.insert(id) {
            out.push(id);
        }
    }
    out
}

fn append_i64_in_clause(
    sql: &mut String,
    col: &str,
    values: &[i64],
    bind_params: &mut Vec<SqlValue>,
) {
    if values.is_empty() {
        return;
    }
    sql.push_str(" AND ");
    sql.push_str(col);
    sql.push_str(" IN (");
    for (idx, val) in values.iter().enumerate() {
        if idx > 0 {
            sql.push_str(", ");
        }
        bind_params.push(SqlValue::Integer(*val));
        sql.push_str(&format!("?{}", bind_params.len()));
    }
    sql.push(')');
}

fn append_int_in_clause(
    sql: &mut String,
    col: &str,
    values: &[i32],
    bind_params: &mut Vec<SqlValue>,
) {
    if values.is_empty() {
        return;
    }
    sql.push_str(" AND ");
    sql.push_str(col);
    sql.push_str(" IN (");
    for (idx, val) in values.iter().enumerate() {
        if idx > 0 {
            sql.push_str(", ");
        }
        bind_params.push(SqlValue::Integer(i64::from(*val)));
        sql.push_str(&format!("?{}", bind_params.len()));
    }
    sql.push(')');
}

fn select_session_items(
    candidates: Vec<CandidateQuestion>,
    keep_case_order: bool,
    shuffle: bool,
    question_limit: Option<u32>,
) -> Vec<CandidateQuestion> {
    let mut units: Vec<Vec<CandidateQuestion>> = if keep_case_order {
        let mut case_groups: BTreeMap<i64, Vec<CandidateQuestion>> = BTreeMap::new();
        let mut standalone: Vec<Vec<CandidateQuestion>> = Vec::new();
        for cand in candidates {
            if let Some(case_rev_id) = cand.case_revision_id {
                case_groups.entry(case_rev_id).or_default().push(cand);
            } else {
                standalone.push(vec![cand]);
            }
        }
        let mut combined: Vec<Vec<CandidateQuestion>> =
            Vec::with_capacity(case_groups.len() + standalone.len());
        for (_, mut members) in case_groups {
            members.sort_by_key(|m| (m.case_step_ordinal.unwrap_or(i32::MAX), m.curriculum_rank));
            combined.push(members);
        }
        combined.extend(standalone);
        combined.sort_by_key(|u| {
            u.iter()
                .map(|m| m.curriculum_rank)
                .min()
                .unwrap_or(usize::MAX)
        });
        combined
    } else {
        candidates.into_iter().map(|c| vec![c]).collect()
    };

    if shuffle && units.len() > 1 {
        let raw = Uuid::new_v4().as_u128();
        let mut rng = ((raw >> 64) as u64) ^ (raw as u64) ^ 0x9e37_79b9_7f4a_7c15;
        for i in (1..units.len()).rev() {
            rng = splitmix64(rng);
            let j = (rng % ((i + 1) as u64)) as usize;
            units.swap(i, j);
        }
    }

    let Some(limit) = question_limit else {
        return units.into_iter().flatten().collect();
    };
    let limit_usize = limit as usize;

    if !keep_case_order {
        return units.into_iter().flatten().take(limit_usize).collect();
    }

    let mut selected = Vec::new();
    for unit in units {
        if selected.is_empty() || selected.len() + unit.len() <= limit_usize {
            selected.extend(unit);
            if selected.len() >= limit_usize {
                break;
            }
        }
    }
    selected
}

fn splitmix64(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9e37_79b9_7f4a_7c15);
    let mut z = x;
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

fn finalize_session_in_tx(
    tx: &Connection,
    session_id: &str,
    abandon: bool,
    is_timeout: bool,
    focus_ms_by_item: &BTreeMap<i32, i64>,
    effective_now: i64,
) -> Result<(), StudySessionError> {
    let session = load_session_row(tx, session_id)?;
    if matches!(
        session.status,
        StudySessionStatus::Submitted | StudySessionStatus::Abandoned
    ) {
        return Ok(());
    }

    let now_utc = format_epoch_ms_utc(effective_now);
    if abandon {
        tx.execute(
            "UPDATE study_sessions
             SET status = 'abandoned',
                 abandoned_epoch_ms = ?1,
                 paused_epoch_ms = NULL,
                 last_observed_epoch_ms = ?1,
                 updated_at_utc = ?2
             WHERE id = ?3",
            params![effective_now, now_utc, session_id],
        )?;
        enqueue_completed_session_by_id(tx, session_id, effective_now)?;
        return Ok(());
    }

    if session.mode == StudyMode::Exam {
        let items = load_session_items(tx, session_id)?;
        let existing_attempts = load_attempts_by_item_id(tx, session_id)?;
        for item in &items {
            if existing_attempts.contains_key(&item.id) {
                continue;
            }
            let raw_focus = focus_ms_by_item
                .get(&item.item_ordinal)
                .copied()
                .unwrap_or(0);
            grade_and_record_attempt_in_tx(
                tx,
                &session,
                item,
                item.draft_option_ordinal,
                raw_focus,
                effective_now,
            )?;
        }
    }

    let (answered_count, correct_count, incorrect_count, unanswered_count, _) =
        tally_session_progress_in_tx(tx, session_id, session.total_items)?;
    let reason = if is_timeout {
        "timeout"
    } else if unanswered_count == 0 {
        "completed"
    } else {
        "manual"
    };

    tx.execute(
        "UPDATE study_sessions
         SET status = 'submitted',
             submitted_epoch_ms = ?1,
             submission_reason = ?2,
             paused_epoch_ms = NULL,
             last_observed_epoch_ms = ?1,
             answered_count = ?3,
             correct_count = ?4,
             incorrect_count = ?5,
             unanswered_count = ?6,
             updated_at_utc = ?7
         WHERE id = ?8",
        params![
            effective_now,
            reason,
            answered_count,
            correct_count,
            incorrect_count,
            unanswered_count,
            now_utc,
            session_id,
        ],
    )?;
    enqueue_completed_session_by_id(tx, session_id, effective_now)?;

    Ok(())
}

fn grade_and_record_attempt_in_tx(
    tx: &Connection,
    session: &SessionRow,
    item: &SessionItemRow,
    selected_option_ordinal: Option<i32>,
    raw_active_focus_ms: i64,
    effective_now: i64,
) -> Result<(), StudySessionError> {
    let (correct_option_ordinal, stem): (i32, String) = tx.query_row(
        "SELECT
            (SELECT ao.ordinal
             FROM answer_options AS ao
             WHERE ao.revision_id = qr.id AND ao.is_correct = 1),
            qr.stem
         FROM question_revisions AS qr
         WHERE qr.id = ?1",
        [item.question_revision_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    let is_unanswered = selected_option_ordinal.is_none();
    let is_correct = selected_option_ordinal.is_some_and(|opt| opt == correct_option_ordinal);
    let clamped_focus = clamp_active_focus_ms(raw_active_focus_ms);
    let now_utc = format_epoch_ms_utc(effective_now);

    if session.mode == StudyMode::Tutor {
        let selected = selected_option_ordinal.ok_or(StudySessionError::InvalidInput(
            "tutor attempt requires a selected option",
        ))?;
        tx.execute(
            "UPDATE study_session_items
             SET draft_option_ordinal = ?1, is_submitted = 1, updated_at_utc = ?2
             WHERE id = ?3",
            params![selected, now_utc, item.id],
        )?;
    } else if !item.is_submitted {
        tx.execute(
            "UPDATE study_session_items
             SET is_submitted = 1, updated_at_utc = ?1
             WHERE id = ?2",
            params![now_utc, item.id],
        )?;
    }

    tx.execute(
        "INSERT INTO answer_attempts (
            session_id, session_item_id, mode, question_id, question_revision_id,
            selected_option_ordinal, correct_option_ordinal, is_correct, is_unanswered,
            active_focus_ms, was_flagged, scoring_rule_version,
            submitted_epoch_ms, submitted_at_utc
         ) VALUES (
            ?1, ?2, ?3, ?4, ?5,
            ?6, ?7, ?8, ?9,
            ?10, ?11, 1,
            ?12, ?13
         )",
        params![
            session.id,
            item.id,
            session.mode.as_db_str(),
            item.question_id,
            item.question_revision_id,
            selected_option_ordinal,
            correct_option_ordinal,
            i64::from(is_correct),
            i64::from(is_unanswered),
            clamped_focus,
            i64::from(item.is_flagged),
            effective_now,
            now_utc,
        ],
    )?;
    let attempt_id = tx.last_insert_rowid();

    let card = ensure_qbank_srs_card(
        tx,
        item.question_id,
        item.question_revision_id,
        effective_now,
    )?;
    let advice = advise_qbank_rating(RatingAdvisorInput {
        is_correct,
        is_unanswered,
        was_flagged: item.is_flagged,
        active_focus_ms: clamped_focus,
        stem_char_len: stem.chars().count(),
    });

    record_srs_review_in_tx(
        tx,
        RecordSrsReviewInput {
            card_id: card.card_id,
            rating: advice.rating,
            rating_source: RatingSource::Auto,
            idempotency_key: format!("qbank-attempt:{attempt_id}"),
            attempt_id: Some(attempt_id),
            active_focus_ms: Some(clamped_focus),
            review_epoch_ms: effective_now,
        },
    )?;

    Ok(())
}

fn tally_session_progress_in_tx(
    tx: &Connection,
    session_id: &str,
    total_items: i32,
) -> Result<(i32, i32, i32, i32, i32), StudySessionError> {
    let (answered_count, correct_count, incorrect_count): (i32, i32, i32) = tx.query_row(
        "SELECT
            COALESCE(SUM(CASE WHEN is_unanswered = 0 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN is_unanswered = 0 AND is_correct = 0 THEN 1 ELSE 0 END), 0)
         FROM answer_attempts
         WHERE session_id = ?1",
        [session_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    let remaining_unsubmitted: i32 = tx.query_row(
        "SELECT COUNT(*)
         FROM study_session_items
         WHERE session_id = ?1 AND is_submitted = 0",
        [session_id],
        |row| row.get(0),
    )?;
    let unanswered_count = (total_items - answered_count).max(0);
    Ok((
        answered_count,
        correct_count,
        incorrect_count,
        unanswered_count,
        remaining_unsubmitted,
    ))
}

fn load_session_row(conn: &Connection, session_id: &str) -> Result<SessionRow, StudySessionError> {
    let sql = format!("SELECT {SESSION_SELECT_COLS} FROM study_sessions WHERE id = ?1");
    conn.query_row(&sql, [session_id], map_session_row)
        .optional()?
        .ok_or_else(|| StudySessionError::SessionNotFound(session_id.to_string()))
}

/// Chỉ dịch tên tự sinh khi cấu hình gốc xác nhận người học không đặt tên.
/// Giữ nguyên dữ liệu SQLite, kể cả khi đọc phiên từ bản cũ hoặc bản sao lưu.
pub(crate) fn display_session_title(
    title: String,
    mode: &str,
    total: i64,
    snapshot: &str,
) -> String {
    let (legacy, label) = match mode {
        "tutor" => ("Tutor", "Gia sư"),
        "exam" => ("Exam", "Thi thử"),
        _ => return title,
    };
    if title != format!("{legacy} · {total} câu") {
        return title;
    }
    let Ok(config) = serde_json::from_str::<serde_json::Value>(snapshot) else {
        return title;
    };
    match config.get("title") {
        Some(serde_json::Value::Null) => format!("{label} · {total} câu"),
        Some(serde_json::Value::String(s)) if s.trim().is_empty() => {
            format!("{label} · {total} câu")
        }
        _ => title,
    }
}

fn map_session_row(row: &Row<'_>) -> rusqlite::Result<SessionRow> {
    let mode_raw: String = row.get(1)?;
    let mode = StudyMode::from_db_str(&mode_raw).ok_or_else(|| {
        rusqlite::Error::InvalidColumnType(1, "mode".into(), rusqlite::types::Type::Text)
    })?;
    let status_raw: String = row.get(2)?;
    let status = StudySessionStatus::from_db_str(&status_raw).ok_or_else(|| {
        rusqlite::Error::InvalidColumnType(2, "status".into(), rusqlite::types::Type::Text)
    })?;
    let keep_case_flag: i64 = row.get(4)?;
    let total_items = row.get(5)?;

    Ok(SessionRow {
        id: row.get(0)?,
        mode,
        status,
        title: display_session_title(
            row.get(3)?,
            &mode_raw,
            i64::from(total_items),
            &row.get::<_, String>(21)?,
        ),
        keep_case_order: keep_case_flag != 0,
        total_items,
        current_item_ordinal: row.get(6)?,
        time_limit_seconds: row.get(7)?,
        started_epoch_ms: row.get(8)?,
        deadline_epoch_ms: row.get(9)?,
        last_observed_epoch_ms: row.get(10)?,
        paused_epoch_ms: row.get(11)?,
        submitted_epoch_ms: row.get(12)?,
        abandoned_epoch_ms: row.get(13)?,
        submission_reason: row.get(14)?,
        answered_count: row.get(15)?,
        correct_count: row.get(16)?,
        incorrect_count: row.get(17)?,
        unanswered_count: row.get(18)?,
        created_at_utc: row.get(19)?,
        updated_at_utc: row.get(20)?,
    })
}

fn load_session_items(
    conn: &Connection,
    session_id: &str,
) -> Result<Vec<SessionItemRow>, StudySessionError> {
    let mut stmt = conn.prepare(
        "SELECT
            ssi.id,
            ssi.item_ordinal,
            ssi.question_id,
            ssi.question_revision_id,
            q.external_id,
            ssi.clinical_case_revision_id,
            ssi.clinical_case_member_ordinal,
            ccr.step_count,
            ssi.draft_option_ordinal,
            ssi.is_flagged,
            ssi.is_submitted
         FROM study_session_items AS ssi
         JOIN questions AS q ON q.id = ssi.question_id
         LEFT JOIN clinical_case_revisions AS ccr ON ccr.id = ssi.clinical_case_revision_id
         WHERE ssi.session_id = ?1
         ORDER BY ssi.item_ordinal ASC",
    )?;
    let rows = stmt.query_map([session_id], |row| {
        let is_flagged_flag: i64 = row.get(9)?;
        let is_submitted_flag: i64 = row.get(10)?;
        Ok(SessionItemRow {
            id: row.get(0)?,
            item_ordinal: row.get(1)?,
            question_id: row.get(2)?,
            question_revision_id: row.get(3)?,
            external_id: row.get(4)?,
            clinical_case_revision_id: row.get(5)?,
            clinical_case_member_ordinal: row.get(6)?,
            case_total_steps: row.get(7)?,
            draft_option_ordinal: row.get(8)?,
            is_flagged: is_flagged_flag != 0,
            is_submitted: is_submitted_flag != 0,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(StudySessionError::from)
}

fn load_attempts_by_item_id(
    conn: &Connection,
    session_id: &str,
) -> Result<HashMap<i64, AttemptRow>, StudySessionError> {
    let mut stmt = conn.prepare(
        "SELECT
            id,
            session_item_id,
            selected_option_ordinal,
            is_correct,
            is_unanswered,
            active_focus_ms,
            was_flagged,
            submitted_epoch_ms
         FROM answer_attempts
         WHERE session_id = ?1",
    )?;
    let mut map = HashMap::new();
    let mut rows = stmt.query([session_id])?;
    while let Some(row) = rows.next()? {
        let id: i64 = row.get(0)?;
        let item_id: i64 = row.get(1)?;
        let is_correct_flag: i64 = row.get(3)?;
        let is_unanswered_flag: i64 = row.get(4)?;
        let was_flagged_flag: i64 = row.get(6)?;
        map.insert(
            item_id,
            AttemptRow {
                id,
                selected_option_ordinal: row.get(2)?,
                is_correct: is_correct_flag != 0,
                is_unanswered: is_unanswered_flag != 0,
                active_focus_ms: row.get(5)?,
                was_flagged: was_flagged_flag != 0,
                submitted_epoch_ms: Some(row.get(7)?),
                same_ms_id_exclusive_upper: id,
            },
        );
    }
    Ok(map)
}

fn min_unsubmitted_case_steps(session: &SessionRow, items: &[SessionItemRow]) -> HashMap<i64, i32> {
    let mut min_steps: HashMap<i64, i32> = HashMap::new();
    if !session.keep_case_order || session.status == StudySessionStatus::Submitted {
        return min_steps;
    }
    for item in items {
        if !item.is_submitted
            && let (Some(case_rev_id), Some(step_ord)) = (
                item.clinical_case_revision_id,
                item.clinical_case_member_ordinal,
            )
        {
            min_steps
                .entry(case_rev_id)
                .and_modify(|cur| *cur = (*cur).min(step_ord))
                .or_insert(step_ord);
        }
    }
    min_steps
}

fn is_item_locked_with_map(
    session: &SessionRow,
    min_unsubmitted_steps: &HashMap<i64, i32>,
    item: &SessionItemRow,
) -> bool {
    if !session.keep_case_order || session.status == StudySessionStatus::Submitted {
        return false;
    }
    if let (Some(case_rev_id), Some(step_ord)) = (
        item.clinical_case_revision_id,
        item.clinical_case_member_ordinal,
    ) {
        return min_unsubmitted_steps
            .get(&case_rev_id)
            .is_some_and(|&min_unsub| step_ord > min_unsub);
    }
    false
}

fn is_item_locked(session: &SessionRow, items: &[SessionItemRow], item: &SessionItemRow) -> bool {
    let min_steps = min_unsubmitted_case_steps(session, items);
    is_item_locked_with_map(session, &min_steps, item)
}

fn item_reveals_answers(session: &SessionRow, item: &SessionItemRow, is_locked: bool) -> bool {
    if is_locked {
        return false;
    }
    match session.mode {
        StudyMode::Tutor => item.is_submitted,
        StudyMode::Exam => session.status == StudySessionStatus::Submitted,
    }
}

fn load_session_state_in_tx(
    conn: &Connection,
    session_id: &str,
    target_ordinal_override: Option<i32>,
    knowledge: &KnowledgeIndex,
    effective_now: i64,
) -> Result<StudySessionStateDto, StudySessionError> {
    let session = load_session_row(conn, session_id)?;
    let items = load_session_items(conn, session_id)?;
    let attempts = load_attempts_by_item_id(conn, session_id)?;
    render_state(
        conn,
        &session,
        &items,
        &attempts,
        target_ordinal_override,
        knowledge,
        effective_now,
    )
}

// Đọc theo lô cả với phiên nháp trong bộ nhớ. Không mở lần lượt từng câu
// và không dùng bản QBank hiện hành thay cho bản đã thi.
// Cố ý dùng INNER JOIN vào qbank_modules theo đúng origin_release_id: nếu câu
// thiếu bản ghi chuyên đề ở bản phát hành gốc thì không xuất hiện trong map
// nên exam_topic = None, để UI (topicScores trong ExamResults) ẩn toàn bộ bảng
// chuyên đề theo nguyên tắc Truth-telling UI thay vì công bố tỷ lệ thiếu phần.
fn exam_modules(
    conn: &Connection,
    items: &[SessionItemRow],
) -> rusqlite::Result<HashMap<i64, (String, String)>> {
    let mut modules = HashMap::new();
    for batch in items.chunks(500) {
        let ids: Vec<_> = batch.iter().map(|item| item.question_revision_id).collect();
        let mut sql = String::from(
            "SELECT r.id, r.module_external_id, m.name FROM question_revisions r
             JOIN qbank_modules m ON m.release_id = r.origin_release_id
               AND m.external_id = r.module_external_id WHERE 1",
        );
        let mut args = Vec::new();
        append_i64_in_clause(&mut sql, "r.id", &ids, &mut args);
        let mut stmt = conn.prepare_cached(&sql)?;
        let mut rows = stmt.query(params_from_iter(args))?;
        while let Some(row) = rows.next()? {
            modules.insert(row.get(0)?, (row.get(1)?, row.get(2)?));
        }
    }
    Ok(modules)
}

fn render_state(
    conn: &Connection,
    session: &SessionRow,
    items: &[SessionItemRow],
    attempts: &HashMap<i64, AttemptRow>,
    target_ordinal_override: Option<i32>,
    knowledge: &KnowledgeIndex,
    effective_now: i64,
) -> Result<StudySessionStateDto, StudySessionError> {
    let min_unsubmitted_steps = min_unsubmitted_case_steps(session, items);

    let active_ordinal = target_ordinal_override.unwrap_or(session.current_item_ordinal);
    let active_row = items
        .iter()
        .find(|it| it.item_ordinal == active_ordinal)
        .ok_or(StudySessionError::ItemNotFound(active_ordinal))?;

    let modules = if session.mode == StudyMode::Exam && session.status == StudySessionStatus::Submitted {
        exam_modules(conn, items)?
    } else {
        HashMap::new()
    };
    let nav_items: Vec<StudySessionItemNavDto> = items
        .iter()
        .map(|it| {
            let locked = is_item_locked_with_map(session, &min_unsubmitted_steps, it);
            let reveal = item_reveals_answers(session, it, locked);
            let attempt = attempts.get(&it.id);
            StudySessionItemNavDto {
                session_item_id: it.id,
                item_ordinal: it.item_ordinal,
                question_id: it.question_id,
                external_id: it.external_id.clone(),
                is_locked: locked,
                is_flagged: it.is_flagged,
                is_submitted: it.is_submitted,
                has_draft: it.draft_option_ordinal.is_some(),
                draft_option_ordinal: if locked {
                    None
                } else {
                    it.draft_option_ordinal
                },
                is_correct: if reveal {
                    attempt.map(|a| a.is_correct)
                } else {
                    None
                },
                is_unanswered: if reveal {
                    attempt.map(|a| a.is_unanswered)
                } else {
                    None
                },
                exam_topic: modules.get(&it.question_revision_id).map(|(id, name)| ExamTopic {
                    module_external_id: id.clone(),
                    module_name: name.clone(),
                    active_focus_ms: attempt.map(|a| a.active_focus_ms).filter(|&ms| ms > 0),
                }),
                case_step_ordinal: it.clinical_case_member_ordinal,
                case_total_steps: it.case_total_steps,
            }
        })
        .collect();

    let active_locked = is_item_locked_with_map(session, &min_unsubmitted_steps, active_row);
    let active_item = build_item_detail_dto(
        conn,
        session,
        items,
        active_row,
        attempts.get(&active_row.id),
        active_locked,
        knowledge,
        effective_now,
    )?;

    Ok(StudySessionStateDto {
        session: session.to_summary_dto(),
        active_item,
        nav_items,
    })
}

#[allow(clippy::too_many_arguments)]
fn build_item_detail_dto(
    conn: &Connection,
    session: &SessionRow,
    all_items: &[SessionItemRow],
    item: &SessionItemRow,
    attempt: Option<&AttemptRow>,
    is_locked: bool,
    knowledge: &KnowledgeIndex,
    effective_now: i64,
) -> Result<StudySessionItemDetailDto, StudySessionError> {
    struct RevisionDetailRow {
        source_id: i64,
        module_external_id: String,
        module_name: String,
        lesson_external_id: String,
        lesson_name: String,
        difficulty: i32,
        stem: String,
        key_info_phrases_json: String,
        vitals_json: Option<String>,
        attending_tip: String,
        key_learning_point: String,
        reference_source: String,
    }

    let rev: RevisionDetailRow = conn.query_row(
        "SELECT
            qr.source_id,
            qr.module_external_id,
            m.name,
            qr.lesson_external_id,
            COALESCE(l.name, ''),
            qr.difficulty,
            qr.stem,
            qr.key_info_phrases_json,
            qr.vitals_json,
            qr.attending_tip,
            qr.key_learning_point,
            qr.reference_source
         FROM question_revisions AS qr
         JOIN qbank_modules AS m
           ON m.release_id = qr.origin_release_id
          AND m.external_id = qr.module_external_id
         LEFT JOIN qbank_lessons AS l
           ON l.release_id = qr.origin_release_id
          AND l.module_external_id = qr.module_external_id
          AND l.external_id = qr.lesson_external_id
         WHERE qr.id = ?1",
        [item.question_revision_id],
        |row| {
            Ok(RevisionDetailRow {
                source_id: row.get(0)?,
                module_external_id: row.get(1)?,
                module_name: row.get(2)?,
                lesson_external_id: row.get(3)?,
                lesson_name: row.get(4)?,
                difficulty: row.get(5)?,
                stem: row.get(6)?,
                key_info_phrases_json: row.get(7)?,
                vitals_json: row.get(8)?,
                attending_tip: row.get(9)?,
                key_learning_point: row.get(10)?,
                reference_source: row.get(11)?,
            })
        },
    )?;

    let case_context = if let (Some(case_rev_id), Some(step_ord)) = (
        item.clinical_case_revision_id,
        item.clinical_case_member_ordinal,
    ) {
        let (case_external_id, scenario_base, total_steps, step_new_info): (
            String,
            String,
            i32,
            String,
        ) = conn.query_row(
            "SELECT cc.external_id, ccr.scenario_base, ccr.step_count, ccm.step_new_info
             FROM clinical_case_revisions AS ccr
             JOIN clinical_cases AS cc ON cc.id = ccr.case_id
             JOIN clinical_case_members AS ccm
               ON ccm.case_revision_id = ccr.id
              AND ccm.question_id = ?2
             WHERE ccr.id = ?1",
            params![case_rev_id, item.question_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )?;

        let previous_step_item_ordinal = all_items
            .iter()
            .filter(|other| {
                other.clinical_case_revision_id == Some(case_rev_id)
                    && other
                        .clinical_case_member_ordinal
                        .is_some_and(|o| o < step_ord)
            })
            .max_by_key(|other| other.clinical_case_member_ordinal.unwrap_or(0))
            .map(|other| other.item_ordinal);

        Some(ClinicalCaseStepContext {
            case_revision_id: case_rev_id,
            case_external_id,
            scenario_base,
            step_ordinal: step_ord,
            total_steps,
            step_new_info: if is_locked { None } else { Some(step_new_info) },
            previous_step_item_ordinal,
        })
    } else {
        None
    };

    if is_locked {
        return Ok(StudySessionItemDetailDto {
            session_item_id: item.id,
            item_ordinal: item.item_ordinal,
            question_id: item.question_id,
            question_revision_id: item.question_revision_id,
            external_id: item.external_id.clone(),
            module_external_id: rev.module_external_id,
            module_name: rev.module_name,
            lesson_external_id: rev.lesson_external_id,
            lesson_name: rev.lesson_name,
            difficulty: rev.difficulty,
            is_locked: true,
            is_flagged: item.is_flagged,
            is_submitted: item.is_submitted,
            draft_option_ordinal: None,
            selected_option_ordinal: None,
            is_correct: None,
            is_unanswered: None,
            active_focus_ms: None,
            stem: String::new(),
            key_info_phrases: Vec::new(),
            stem_term_spans: Vec::new(),
            vitals: None,
            media: Vec::new(),
            options: Vec::new(),
            attending_tip: None,
            key_learning_point: None,
            key_learning_term_spans: Vec::new(),
            reference_source: None,
            case_context,
            srs: None,
            previous_attempt: None,
        });
    }

    // Strict Exam Isolation: strip clues, term spans, answers, rationales, explanations, and SRS while Exam is not Submitted.
    let exam_isolated =
        session.mode == StudyMode::Exam && session.status != StudySessionStatus::Submitted;
    let reveal_answers = item_reveals_answers(session, item, false);

    let key_info_phrases = if exam_isolated {
        Vec::new()
    } else {
        serde_json::from_str::<Vec<String>>(&rev.key_info_phrases_json).map_err(|_| {
            StudySessionError::InvalidInput("corrupt key_info_phrases_json in question revision")
        })?
    };
    let stem_term_spans = if exam_isolated {
        Vec::new()
    } else {
        knowledge.scan_text(&rev.stem)
    };
    let vitals = parse_vitals_json(rev.vitals_json.as_deref())?;
    let media = load_revision_media(conn, item.question_revision_id)?;
    let raw_options = load_revision_options(conn, item.question_revision_id)?;
    let options: Vec<StudySessionOptionDto> = raw_options
        .into_iter()
        .map(|opt| StudySessionOptionDto {
            ordinal: opt.ordinal,
            option_label: opt.option_label,
            option_text: opt.option_text,
            is_correct: if reveal_answers {
                Some(opt.is_correct)
            } else {
                None
            },
            rationale: if reveal_answers {
                Some(opt.rationale)
            } else {
                None
            },
        })
        .collect();

    let (attending_tip, key_learning_point, key_learning_term_spans, reference_source) =
        if reveal_answers {
            (
                Some(rev.attending_tip),
                Some(rev.key_learning_point.clone()),
                knowledge.scan_text(&rev.key_learning_point),
                Some(rev.reference_source),
            )
        } else {
            (None, None, Vec::new(), None)
        };

    let srs = if reveal_answers
        && !session.id.starts_with("practice:")
        && let Some(att) = attempt
    {
        let card_id = qbank_card_id(rev.source_id, &item.external_id);
        load_item_srs_dto(conn, &card_id, att, rev.stem.chars().count(), effective_now)?
    } else {
        None
    };

    let previous_attempt = if reveal_answers {
        load_previous_attempt_dto(conn, item, attempt)?
    } else {
        None
    };

    let selected_option_ordinal = if let Some(att) = attempt {
        att.selected_option_ordinal
    } else if item.is_submitted {
        item.draft_option_ordinal
    } else {
        None
    };

    Ok(StudySessionItemDetailDto {
        session_item_id: item.id,
        item_ordinal: item.item_ordinal,
        question_id: item.question_id,
        question_revision_id: item.question_revision_id,
        external_id: item.external_id.clone(),
        module_external_id: rev.module_external_id,
        module_name: rev.module_name,
        lesson_external_id: rev.lesson_external_id,
        lesson_name: rev.lesson_name,
        difficulty: rev.difficulty,
        is_locked: false,
        is_flagged: item.is_flagged,
        is_submitted: item.is_submitted,
        draft_option_ordinal: item.draft_option_ordinal,
        selected_option_ordinal,
        is_correct: if reveal_answers {
            attempt.map(|a| a.is_correct)
        } else {
            None
        },
        is_unanswered: if reveal_answers {
            attempt.map(|a| a.is_unanswered)
        } else {
            None
        },
        active_focus_ms: if reveal_answers {
            attempt.map(|a| a.active_focus_ms)
        } else {
            None
        },
        stem: rev.stem,
        key_info_phrases,
        stem_term_spans,
        vitals,
        media,
        options,
        attending_tip,
        key_learning_point,
        key_learning_term_spans,
        reference_source,
        case_context,
        srs,
        previous_attempt,
    })
}

fn load_previous_attempt_dto(
    conn: &Connection,
    item: &SessionItemRow,
    attempt: Option<&AttemptRow>,
) -> Result<Option<PreviousAttemptDto>, StudySessionError> {
    let Some((before_ms, before_id_exclusive)) = attempt.and_then(|att| {
        att.submitted_epoch_ms
            .map(|ts| (ts, att.same_ms_id_exclusive_upper))
    }) else {
        return Ok(None);
    };
    let mut stmt = conn.prepare_cached(
        "SELECT
            selected_option_ordinal,
            is_correct,
            submitted_epoch_ms,
            mode
         FROM answer_attempts
         WHERE question_id = ?1
           AND question_revision_id = ?2
           AND session_item_id <> ?3
           AND (submitted_epoch_ms < ?4 OR (submitted_epoch_ms = ?4 AND id < ?5))
         ORDER BY submitted_epoch_ms DESC, id DESC
         LIMIT 1",
    )?;
    stmt.query_row(
        params![
            item.question_id,
            item.question_revision_id,
            item.id,
            before_ms,
            before_id_exclusive
        ],
        |row| {
            let mode_raw: String = row.get(3)?;
            let mode = StudyMode::from_db_str(&mode_raw).ok_or_else(|| {
                rusqlite::Error::InvalidColumnType(3, "mode".into(), rusqlite::types::Type::Text)
            })?;
            Ok(PreviousAttemptDto {
                selected_option_ordinal: row.get(0)?,
                is_correct: row.get::<_, i64>(1)? != 0,
                submitted_epoch_ms: row.get(2)?,
                mode,
            })
        },
    )
    .optional()
    .map_err(StudySessionError::from)
}

fn load_item_srs_dto(
    conn: &Connection,
    card_id: &str,
    attempt: &AttemptRow,
    stem_char_len: usize,
    effective_now: i64,
) -> Result<Option<StudySessionSrsStateDto>, StudySessionError> {
    let Some(card): Option<SrsCardRecord> = get_srs_card(conn, card_id)? else {
        return Ok(None);
    };

    let active_log_by_attempt: Option<(String, SrsRating, RatingSource)> = conn
        .query_row(
            "SELECT l.id, l.rating, l.rating_source
             FROM srs_review_logs AS l
             WHERE l.attempt_id = ?1
               AND NOT EXISTS (
                   SELECT 1 FROM srs_review_logs AS child
                   WHERE child.supersedes_log_id = l.id
               )
             ORDER BY l.created_ms DESC, l.id DESC
             LIMIT 1",
            [attempt.id],
            |row| {
                let rating_raw: i32 = row.get(1)?;
                let source_raw: String = row.get(2)?;
                let rating = SrsRating::from_i32(rating_raw).ok_or_else(|| {
                    rusqlite::Error::InvalidColumnType(
                        1,
                        "rating".into(),
                        rusqlite::types::Type::Integer,
                    )
                })?;
                let source = RatingSource::from_db_str(&source_raw).ok_or_else(|| {
                    rusqlite::Error::InvalidColumnType(
                        2,
                        "rating_source".into(),
                        rusqlite::types::Type::Text,
                    )
                })?;
                Ok((row.get(0)?, rating, source))
            },
        )
        .optional()?;

    let active_log = if active_log_by_attempt.is_some() {
        active_log_by_attempt
    } else {
        conn.query_row(
            "SELECT l.id, l.rating, l.rating_source
             FROM srs_review_logs AS l
             JOIN answer_attempts AS aa ON aa.id = ?2
             WHERE l.card_id = ?1
               AND l.attempt_id IS NULL
               AND l.review_epoch_ms = aa.submitted_epoch_ms
               AND NOT EXISTS (
                   SELECT 1 FROM srs_review_logs AS child
                   WHERE child.supersedes_log_id = l.id
               )
             ORDER BY l.created_ms DESC, l.id DESC
             LIMIT 1",
            params![card_id, attempt.id],
            |row| {
                let rating_raw: i32 = row.get(1)?;
                let source_raw: String = row.get(2)?;
                let rating = SrsRating::from_i32(rating_raw).ok_or_else(|| {
                    rusqlite::Error::InvalidColumnType(
                        1,
                        "rating".into(),
                        rusqlite::types::Type::Integer,
                    )
                })?;
                let source = RatingSource::from_db_str(&source_raw).ok_or_else(|| {
                    rusqlite::Error::InvalidColumnType(
                        2,
                        "rating_source".into(),
                        rusqlite::types::Type::Text,
                    )
                })?;
                Ok((row.get(0)?, rating, source))
            },
        )
        .optional()?
    };

    let advice = advise_qbank_rating(RatingAdvisorInput {
        is_correct: attempt.is_correct,
        is_unanswered: attempt.is_unanswered,
        was_flagged: attempt.was_flagged,
        active_focus_ms: attempt.active_focus_ms,
        stem_char_len,
    });
    // Truth-telling (ASH-UX-004): once this attempt has an active review log, the rating buttons
    // re-rate *that* review, so previews must start from the state before it (what an override
    // would persist), not from the post-review card state.
    let (interval_previews, interval_previews_exact) = match active_log.as_ref() {
        Some((log_id, _, _)) => {
            let rerate = preview_srs_rerate_intervals(conn, log_id)?;
            (rerate.interval_previews, rerate.is_exact)
        }
        None => {
            let preview_at = effective_now.max(card.last_review_epoch_ms.unwrap_or(effective_now));
            (
                FsrsEngine::default_v5().preview_intervals(&card.to_fsrs_state(), preview_at),
                true,
            )
        }
    };

    Ok(Some(StudySessionSrsStateDto {
        card_id: card.card_id,
        state: card.state,
        stability: card.stability,
        difficulty: card.difficulty,
        scheduled_days: card.scheduled_days,
        due_epoch_ms: card.due_epoch_ms,
        last_review_epoch_ms: card.last_review_epoch_ms,
        reps: card.reps,
        lapses: card.lapses,
        is_suspended: card.is_suspended,
        last_log_id: active_log.as_ref().map(|(id, _, _)| id.clone()),
        current_rating: active_log.as_ref().map(|(_, rating, _)| *rating),
        rating_source: active_log.as_ref().map(|(_, _, src)| *src),
        advised_rating: advice.rating,
        advised_reason_code: advice.reason_code.to_string(),
        interval_previews,
        interval_previews_exact,
    }))
}

fn parse_vitals_json(raw: Option<&str>) -> Result<Option<BedsideVitals>, StudySessionError> {
    let Some(json_str) = raw else {
        return Ok(None);
    };
    let parsed: BedsideVitals = serde_json::from_str(json_str)
        .map_err(|_| StudySessionError::InvalidInput("corrupt vitals_json in question revision"))?;
    if !parsed.enabled {
        return Ok(None);
    }
    Ok(Some(parsed))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_vitals_json_treats_disabled_or_null_as_none() {
        assert_eq!(parse_vitals_json(None).unwrap(), None);
        assert_eq!(
            parse_vitals_json(Some(r#"{"enabled":false}"#)).unwrap(),
            None
        );
        let enabled = parse_vitals_json(Some(
            r#"{"enabled":true,"hr":"88 bpm","abgOrLabs":[{"flag":"high","label":"K+","value":"5.8"}]}"#,
        ))
        .unwrap()
        .unwrap();
        assert_eq!(enabled.hr.as_deref(), Some("88 bpm"));
        assert_eq!(enabled.abg_or_labs.len(), 1);
        assert_eq!(enabled.abg_or_labs[0].flag, "high");
    }

    #[test]
    fn load_previous_attempt_dto_returns_none_without_attempt_or_timestamp() {
        let mut conn = crate::db::open_in_memory_database().unwrap();
        let hex = "0".repeat(64);
        {
            let tx = conn.transaction().unwrap();
            tx.execute(
                "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
                 VALUES (1, 't', 'C', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_releases (
                    id, source_id, catalog_version, package_version, declared_scope,
                    source_exported_at, source_archive_sha256, content_sha256,
                    taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                    is_published, publication_requirement
                 ) VALUES (
                    1, 1, 1, '1.0.0', 'active-only',
                    '2026-01-01T00:00:00Z', ?1, ?1, ?1, ?1,
                    '2026-01-01T00:00:00Z', '{}', 0, 1
                 )",
                [&hex],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_modules (
                    release_id, external_id, code, name, is_system_seed, order_index,
                    source_created_at, source_updated_at
                 ) VALUES (1, 'M1', 1, 'M', 0, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_lessons (
                    release_id, module_external_id, external_id, name, order_index,
                    source_created_at, source_updated_at
                 ) VALUES (1, 'M1', 'L1', 'L', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            tx.execute("INSERT INTO questions (id, source_id, external_id) VALUES (1, 1, 'Q1')", [])
                .unwrap();
            tx.execute(
                "INSERT INTO question_revisions (
                    id, question_id, source_id, origin_release_id, revision_number,
                    origin_kind, predecessor_id, case_revision_id,
                    module_external_id, lesson_external_id, difficulty,
                    stem, attending_tip, key_learning_point, reference_source, presentation_sha256
                 ) VALUES (
                    1, 1, 1, 1, 1, 'original_import', NULL, NULL,
                    'M1', 'L1', 3, 'Stem', 'Tip', 'Key', 'Ref', ?1
                 )",
                [&hex],
            )
            .unwrap();
            for (ord, lbl) in [(1, "A"), (2, "B"), (3, "C"), (4, "D")] {
                tx.execute(
                    "INSERT INTO answer_options (
                        revision_id, ordinal, source_option_id, option_text, is_correct, rationale
                     ) VALUES (1, ?1, ?2, 'Opt', ?3, 'Rat')",
                    params![ord, lbl, i64::from(ord == 1)],
                )
                .unwrap();
            }
            tx.execute(
                "INSERT INTO qbank_release_questions (
                    release_id, source_id, question_id, revision_id, source_ordinal,
                    source_record_sha256, source_revision_external_id, live_revision_external_id,
                    academic_lifecycle, source_created_at, source_updated_at
                 ) VALUES (
                    1, 1, 1, 1, 1, ?1, 'orig', 'live', 'official',
                    '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                 )",
                [&hex],
            )
            .unwrap();
            tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
                .unwrap();
            tx.execute(
                "INSERT INTO study_sessions (
                    id, mode, status, title, filter_snapshot_json, keep_case_order,
                    total_items, current_item_ordinal, started_epoch_ms, last_observed_epoch_ms,
                    submitted_epoch_ms, submission_reason, answered_count, correct_count,
                    incorrect_count, unanswered_count, created_at_utc, updated_at_utc
                 ) VALUES (
                    's-prior', 'tutor', 'submitted', 'T', '{}', 0, 1, 1, 1000, 2000, 2000,
                    'completed', 1, 1, 0, 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                 )",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO study_session_items (
                    id, session_id, mode, item_ordinal, question_id, question_revision_id,
                    draft_option_ordinal, is_flagged, is_submitted, updated_at_utc
                 ) VALUES (10, 's-prior', 'tutor', 1, 1, 1, 1, 0, 1, '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO answer_attempts (
                    id, session_id, session_item_id, mode, question_id, question_revision_id,
                    selected_option_ordinal, correct_option_ordinal, is_correct, is_unanswered,
                    active_focus_ms, was_flagged, scoring_rule_version,
                    submitted_epoch_ms, submitted_at_utc
                 ) VALUES (
                    10, 's-prior', 10, 'tutor', 1, 1, 1, 1, 1, 0, 3000, 0, 1, 2000,
                    '2026-01-01T00:00:00Z'
                 )",
                [],
            )
            .unwrap();
            tx.commit().unwrap();
        }

        let item = SessionItemRow {
            id: -1,
            item_ordinal: 1,
            question_id: 1,
            question_revision_id: 1,
            external_id: "Q1".into(),
            clinical_case_revision_id: None,
            clinical_case_member_ordinal: None,
            case_total_steps: None,
            draft_option_ordinal: Some(1),
            is_flagged: false,
            is_submitted: true,
        };
        assert_eq!(load_previous_attempt_dto(&conn, &item, None).unwrap(), None);
        let no_ts_attempt = AttemptRow {
            id: -1,
            selected_option_ordinal: Some(1),
            is_correct: true,
            is_unanswered: false,
            active_focus_ms: 0,
            was_flagged: false,
            submitted_epoch_ms: None,
            same_ms_id_exclusive_upper: 100,
        };
        assert_eq!(
            load_previous_attempt_dto(&conn, &item, Some(&no_ts_attempt)).unwrap(),
            None
        );
    }

    #[test]
    fn unassigned_lesson_questions_match_dashboard_and_preserve_filtered_behavior() {
        let mut conn = crate::db::open_in_memory_database().unwrap();
        let knowledge = crate::knowledge::term_index::KnowledgeIndex::empty();
        let hex = "b".repeat(64);
        let now_ms: i64 = 1_760_000_000_000;

        {
            let tx = conn.transaction().unwrap();
            tx.execute(
                "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
                 VALUES (1, 'gmhs', 'cat-unassigned', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_releases (
                    id, source_id, catalog_version, package_version, declared_scope,
                    source_exported_at, source_archive_sha256, content_sha256,
                    taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                    is_published, publication_requirement
                 ) VALUES (
                    1, 1, 1, '1.0.0', 'active-only',
                    '2026-01-01T00:00:00Z', ?1, ?1, ?1, ?1,
                    '2026-01-01T00:00:00Z', '{}', 0, 1
                 )",
                [&hex],
            )
            .unwrap();
            for (ext, code, name, ord) in [("M1", 1, "Học phần 1", 1), ("M2", 2, "Học phần 2", 2)] {
                tx.execute(
                    "INSERT INTO qbank_modules (
                        release_id, external_id, code, name, is_system_seed, order_index,
                        source_created_at, source_updated_at
                     ) VALUES (1, ?1, ?2, ?3, 0, ?4, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                    params![ext, code, name, ord],
                )
                .unwrap();
            }
            for (mod_ext, les_ext, name, ord) in [
                ("M1", "L1", "Bài 1", 1),
                ("M2", "L2", "Bài 2", 1),
            ] {
                tx.execute(
                    "INSERT INTO qbank_lessons (
                        release_id, module_external_id, external_id, name, order_index,
                        source_created_at, source_updated_at
                     ) VALUES (1, ?1, ?2, ?3, ?4, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                    params![mod_ext, les_ext, name, ord],
                )
                .unwrap();
            }
            for (qid, ext, mod_ext, les_ext) in [
                (1_i64, "Q1", "M1", "L1"),
                (2_i64, "Q2", "M2", "L2"),
            ] {
                tx.execute(
                    "INSERT INTO questions (id, source_id, external_id) VALUES (?1, 1, ?2)",
                    params![qid, ext],
                )
                .unwrap();
                tx.execute(
                    "INSERT INTO question_revisions (
                        id, question_id, source_id, origin_release_id, revision_number,
                        origin_kind, predecessor_id, case_revision_id,
                        module_external_id, lesson_external_id, difficulty,
                        stem, attending_tip, key_learning_point, reference_source, presentation_sha256
                     ) VALUES (
                        ?1, ?1, 1, 1, 1, 'original_import', NULL, NULL,
                        ?2, ?3, 3, 'Stem', 'Tip', 'Key', 'Ref', ?4
                     )",
                    params![qid, mod_ext, les_ext, &hex],
                )
                .unwrap();
                for (ord, lbl) in [(1, "A"), (2, "B"), (3, "C"), (4, "D")] {
                    tx.execute(
                        "INSERT INTO answer_options (
                            revision_id, ordinal, source_option_id, option_text, is_correct, rationale
                         ) VALUES (?1, ?2, ?3, 'Opt', ?4, 'Rat')",
                        params![qid, ord, lbl, i64::from(ord == 1)],
                    )
                    .unwrap();
                }
                tx.execute(
                    "INSERT INTO qbank_release_questions (
                        release_id, source_id, question_id, revision_id, source_ordinal,
                        source_record_sha256, source_revision_external_id, live_revision_external_id,
                        academic_lifecycle, source_created_at, source_updated_at
                     ) VALUES (
                        1, 1, ?1, ?1, ?1, ?2, 'orig', 'live', 'official',
                        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                     )",
                    params![qid, &hex],
                )
                .unwrap();
                tx.execute(
                    "INSERT INTO srs_cards (
                        card_id, card_kind, question_id, state, due_epoch_ms, is_suspended,
                        created_ms, updated_ms
                     ) VALUES (?1, 'qbank', ?2, 'review', ?3, 0, ?3, ?3)",
                    params![format!("qbank:{qid}"), qid, now_ms - 1_000],
                )
                .unwrap();
            }
            tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
                .unwrap();
            for qid in [1_i64, 2_i64] {
                tx.execute(
                    "INSERT INTO question_heads (
                        question_id, active_revision_id, upstream_revision_id, availability
                     ) VALUES (?1, ?1, ?1, 'active')",
                    [qid],
                )
                .unwrap();
            }
            tx.commit().unwrap();
        }

        // 1. Kho không có câu thiếu bài: số đếm & thứ tự giáo trình khớp tuyệt đối với dashboard.
        let snap_clean =
            crate::analytics::dashboard::query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
        assert_eq!(snap_clean.queue.qbank_due_count, 2);
        let cnt_clean = count_matching_questions(
            &conn,
            &QuestionFilters {
                pool: QuestionPoolFilter::DueSrs,
                ..Default::default()
            },
            now_ms,
        )
        .unwrap();
        assert_eq!(cnt_clean.matched_count, snap_clean.queue.qbank_due_count);
        let sess_clean = create_study_session(
            &mut conn,
            CreateStudySessionInput {
                mode: StudyMode::Tutor,
                title: None,
                pool: QuestionPoolFilter::DueSrs,
                module_external_ids: vec![],
                lesson_external_ids: vec![],
                lesson_keys: vec![],
                difficulties: vec![],
                question_limit: None,
                keep_case_order: false,
                shuffle: false,
                time_limit_seconds: None,
                question_ids: vec![],
                quick_mode: false,
            },
            &knowledge,
            now_ms,
        )
        .unwrap();
        let clean_ids: Vec<i64> = sess_clean.nav_items.iter().map(|i| i.question_id).collect();
        assert_eq!(clean_ids, vec![1, 2]);

        // 2. Thêm câu không gắn bài (thiếu hàng tương ứng trong qbank_lessons) vào M1 và đến hạn FSRS.
        conn.pragma_update(None, "foreign_keys", "OFF").unwrap();
        {
            let tx = conn.transaction().unwrap();
            tx.execute(
                "INSERT INTO qbank_releases (
                    id, source_id, catalog_version, package_version, declared_scope,
                    source_exported_at, source_archive_sha256, content_sha256,
                    taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                    is_published, publication_requirement
                 ) VALUES (
                    2, 1, 2, '1.0.1', 'active-only',
                    '2026-01-02T00:00:00Z', ?1, ?1, ?1, ?1,
                    '2026-01-02T00:00:00Z', '{}', 0, 1
                 )",
                [&hex],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO qbank_modules (
                    release_id, external_id, code, name, is_system_seed, order_index,
                    source_created_at, source_updated_at
                 ) VALUES (2, 'M1', 1, 'Học phần 1', 0, 1, '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO questions (id, source_id, external_id) VALUES (3, 1, 'Q3-ORPHAN')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO question_revisions (
                    id, question_id, source_id, origin_release_id, revision_number,
                    origin_kind, predecessor_id, case_revision_id,
                    module_external_id, lesson_external_id, difficulty,
                    stem, attending_tip, key_learning_point, reference_source, presentation_sha256
                 ) VALUES (
                    3, 3, 1, 2, 1, 'original_import', NULL, NULL,
                    'M1', 'L-MISSING', 3, 'Stem không gắn bài', 'Tip', 'Key', 'Ref', ?1
                 )",
                [&hex],
            )
            .unwrap();
            for (ord, lbl) in [(1, "A"), (2, "B"), (3, "C"), (4, "D")] {
                tx.execute(
                    "INSERT INTO answer_options (
                        revision_id, ordinal, source_option_id, option_text, is_correct, rationale
                     ) VALUES (3, ?1, ?2, 'Opt', ?3, 'Rat')",
                    params![ord, lbl, i64::from(ord == 1)],
                )
                .unwrap();
            }
            tx.execute(
                "INSERT INTO qbank_release_questions (
                    release_id, source_id, question_id, revision_id, source_ordinal,
                    source_record_sha256, source_revision_external_id, live_revision_external_id,
                    academic_lifecycle, source_created_at, source_updated_at
                 ) VALUES (
                    2, 1, 3, 3, 1, ?1, 'orig', 'live', 'official',
                    '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z'
                 )",
                [&hex],
            )
            .unwrap();
            tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 2", [])
                .unwrap();
            tx.execute(
                "INSERT INTO question_heads (
                    question_id, active_revision_id, upstream_revision_id, availability
                 ) VALUES (3, 3, 3, 'active')",
                [],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO srs_cards (
                    card_id, card_kind, question_id, state, due_epoch_ms, is_suspended,
                    created_ms, updated_ms
                 ) VALUES ('qbank:3', 'qbank', 3, 'review', ?1, 0, ?1, ?1)",
                [now_ms - 1_000],
            )
            .unwrap();
            tx.commit().unwrap();
        }
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();

        let snap =
            crate::analytics::dashboard::query_dashboard_snapshot(&mut conn, now_ms, 420).unwrap();
        assert_eq!(snap.queue.qbank_due_count, 3);
        let m1_dash = snap.modules.iter().find(|m| m.external_id == "M1").unwrap();
        let m2_dash = snap.modules.iter().find(|m| m.external_id == "M2").unwrap();
        let l1_dash = snap.lessons.iter().find(|l| l.external_id == "L1").unwrap();
        assert_eq!(m1_dash.due_srs_count, 2);
        assert_eq!(m2_dash.due_srs_count, 1);
        assert_eq!(l1_dash.due_srs_count, 1);

        // Không lọc: count_matching_questions, quick_mode và phiên mở ra đều khớp dashboard = 3 (gồm Q3).
        let cnt_all_due = count_matching_questions(
            &conn,
            &QuestionFilters {
                pool: QuestionPoolFilter::DueSrs,
                ..Default::default()
            },
            now_ms,
        )
        .unwrap();
        assert_eq!(cnt_all_due.matched_count, snap.queue.qbank_due_count);

        let cnt_quick = count_matching_questions(
            &conn,
            &QuestionFilters {
                pool: QuestionPoolFilter::DueSrs,
                quick_mode: true,
                ..Default::default()
            },
            now_ms,
        )
        .unwrap();
        assert_eq!(cnt_quick.matched_count, 3);

        let sess_all = create_study_session(
            &mut conn,
            CreateStudySessionInput {
                mode: StudyMode::Tutor,
                title: None,
                pool: QuestionPoolFilter::DueSrs,
                module_external_ids: vec![],
                lesson_external_ids: vec![],
                lesson_keys: vec![],
                difficulties: vec![],
                question_limit: None,
                keep_case_order: false,
                shuffle: false,
                time_limit_seconds: None,
                question_ids: vec![],
                quick_mode: false,
            },
            &knowledge,
            now_ms,
        )
        .unwrap();
        let all_ids: Vec<i64> = sess_all.nav_items.iter().map(|i| i.question_id).collect();
        assert_eq!(all_ids, vec![1, 3, 2]);
        // Đọc chi tiết câu không gắn bài (vị trí 2 trong phiên) không lỗi QueryReturnedNoRows.
        let orphan_state = get_study_session_state(
            &mut conn,
            &sess_all.session.id,
            Some(2),
            &knowledge,
            now_ms,
        )
        .unwrap();
        assert_eq!(orphan_state.active_item.question_id, 3);
        assert_eq!(orphan_state.active_item.lesson_name, "");

        // Có lọc theo học phần: M1 lấy cả 2 câu của M1 (khớp dashboard M1), M2 giữ đúng 1 câu của M2.
        let cnt_m1 = count_matching_questions(
            &conn,
            &QuestionFilters {
                pool: QuestionPoolFilter::DueSrs,
                module_external_ids: vec!["M1".into()],
                ..Default::default()
            },
            now_ms,
        )
        .unwrap();
        assert_eq!(cnt_m1.matched_count, m1_dash.due_srs_count);

        let cnt_m2 = count_matching_questions(
            &conn,
            &QuestionFilters {
                pool: QuestionPoolFilter::DueSrs,
                module_external_ids: vec!["M2".into()],
                ..Default::default()
            },
            now_ms,
        )
        .unwrap();
        assert_eq!(cnt_m2.matched_count, m2_dash.due_srs_count);

        // Có lọc theo bài: L1 chỉ lấy đúng 1 câu gắn L1; L-MISSING (không có trong qbank_lessons) trả 0.
        let cnt_l1 = count_matching_questions(
            &conn,
            &QuestionFilters {
                pool: QuestionPoolFilter::DueSrs,
                module_external_ids: vec!["M1".into()],
                lesson_external_ids: vec!["L1".into()],
                ..Default::default()
            },
            now_ms,
        )
        .unwrap();
        assert_eq!(cnt_l1.matched_count, l1_dash.due_srs_count);

        let cnt_missing_lesson = count_matching_questions(
            &conn,
            &QuestionFilters {
                pool: QuestionPoolFilter::DueSrs,
                lesson_external_ids: vec!["L-MISSING".into()],
                ..Default::default()
            },
            now_ms,
        )
        .unwrap();
        assert_eq!(cnt_missing_lesson.matched_count, 0);

        // Filter catalog cũng đếm đủ 2 câu cho M1 và không crash vì thiếu qbank_lessons.
        let catalog = get_qbank_filter_catalog(&conn, now_ms).unwrap();
        assert_eq!(catalog.due_srs_count, 3);
        let cat_m1 = catalog.modules.iter().find(|m| m.external_id == "M1").unwrap();
        assert_eq!(cat_m1.question_count, 2);
        assert_eq!(cat_m1.lessons.len(), 1);
    }
}
