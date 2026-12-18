use ash_core::db::DbError;
use ash_core::flashcards::FlashcardError;
use ash_core::library::LibraryStoreError;
use ash_core::srs::SrsError;
use ash_storage::StorageError;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum SyncError {
    #[error("invalid sync input: {0}")]
    InvalidInput(&'static str),
    #[error("invalid sync envelope or archive: {0}")]
    InvalidEnvelope(String),
    #[error("forbidden sync content rejected: {0}")]
    ForbiddenContent(String),
    #[error("sync digest mismatch for {path}")]
    DigestMismatch { path: String },
    #[error("missing required flashcard blob: {0}")]
    MissingBlob(String),
    #[error("sync is paused after backup restore until confirmed by user")]
    PausedAfterRestore,
    #[error("Google Drive sign-in or re-authorization is required")]
    AuthRequired,
    #[error("Android tạm thời không thể kết nối với Google Drive. Vui lòng thử lại.")]
    BridgeUnavailable,
    #[error("Google OAuth client is not configured at build time (.env.local)")]
    OAuthNotConfigured,
    #[error("Google sign-in was cancelled")]
    OAuthCancelled,
    #[error("Google OAuth failed: {0}")]
    OAuthFailed(String),
    #[error("unsafe sync URL rejected: {0}")]
    UnsafeUrl(String),
    #[error("HTTP request failed (status={status}): {message}")]
    HttpError { status: u16, message: String },
    #[error("Google Drive API error: {0}")]
    DriveError(String),
    #[error("database error: {0}")]
    Db(#[from] DbError),
    #[error("storage error: {0}")]
    Storage(#[from] StorageError),
    #[error("flashcard error: {0}")]
    Flashcard(#[from] FlashcardError),
    #[error("library error: {0}")]
    Library(#[from] LibraryStoreError),
    #[error("SRS error: {0}")]
    Srs(#[from] SrsError),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
}

impl From<rusqlite::Error> for SyncError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Db(DbError::Sqlite(err))
    }
}
