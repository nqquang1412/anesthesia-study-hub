pub mod builtin;
pub mod canonical_json;
pub mod gmhs_payload;
pub mod gmhs_zip;
pub mod importer;
pub mod preview;
pub mod session;

pub use canonical_json::{
    DEFAULT_MAX_JSON_NODES, StrictJsonValue, canonical_import_json, parse_strict_json_object,
    sha256_import_text,
};
pub use gmhs_payload::{
    IMPORT_COMPARISON_VERSION, ImportCase, ImportCaseMember, ImportLesson, ImportMediaAsset,
    ImportMediaBinding, ImportModule, ImportOption, ImportQuestion, ImportQuestionClaims,
    ImportRelease, ValidatedGmhsPayload,
};
pub use gmhs_zip::{VerifiedGmhsArchive, read_and_verify_gmhs_zip};
pub use importer::{ImportSummary, QBankStats, import_gmhs_zip, query_qbank_stats};
pub use preview::{
    QBankPreviewDetail, QBankPreviewListItem, QBankPreviewMedia, QBankPreviewOption,
    get_active_question_preview, list_active_questions_preview,
};
pub use session::{
    BedsideVitals, ClinicalCaseStepContext, CreateStudySessionInput, PreviousAttemptDto,
    QBankFilterCatalog, QBankFilterLessonDto, QBankFilterModuleDto, QBankLessonKey,
    QuestionPoolFilter, StudyMode,
    StudySessionError, StudySessionItemDetailDto, StudySessionItemNavDto, StudySessionOptionDto,
    StudySessionSrsStateDto, StudySessionStateDto, StudySessionStatus, StudySessionSummaryDto,
    VitalsLabRow, create_study_session, finish_or_abandon_session, get_qbank_filter_catalog,
    get_study_session_state, find_active_in_progress_exam_id, has_active_in_progress_exam,
    has_unexpired_active_exam_readonly, list_study_sessions,
    lock_exam_case_step, observe_session_clock, pause_tutor_session, resume_tutor_session,
    submit_tutor_item, sweep_expired_exam_sessions, update_session_item_draft,
};

use thiserror::Error;

#[derive(Debug, Error)]
pub enum QBankImportError {
    #[error("invalid GMHS archive: {0}")]
    InvalidArchive(&'static str),
    #[error("invalid JSON in GMHS archive: {0}")]
    InvalidJson(&'static str),
    #[error("invalid GMHS payload: {0}")]
    InvalidPayload(&'static str),
    #[error("invalid SVG asset in GMHS archive: {0}")]
    InvalidSvg(String),
    #[error("GMHS package is already installed")]
    AlreadyInstalled,
    #[error("GMHS catalog edition conflict: {0}")]
    EditionConflict(String),
    #[error("GMHS catalog edition downgrade: latest {latest}, candidate {candidate}")]
    EditionDowngrade { latest: i64, candidate: i64 },
    #[error("database error: {0}")]
    Db(#[from] crate::db::DbError),
    #[error("storage error: {0}")]
    Storage(#[from] ash_storage::StorageError),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

impl From<crate::svg::SvgError> for QBankImportError {
    fn from(err: crate::svg::SvgError) -> Self {
        Self::InvalidSvg(err.to_string())
    }
}

impl From<rusqlite::Error> for QBankImportError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Db(crate::db::DbError::from(err))
    }
}
