pub mod backfill;
pub mod drive;
pub mod error;
pub mod http;
pub mod local_zip;
pub mod merge;
pub mod model;
pub mod oauth;
#[cfg(windows)]
pub mod winhttp;

pub use backfill::backfill_local_state_to_outbox;
pub use drive::{
    BookUploadHttpOutput, BooksListHttpOutput, GoogleDriveClient, PreparedBookUpload,
    PreparedBooksList, PreparedResetSnapshot, PreparedSyncBlob, PreparedSyncSnapshot,
    ResetHttpOutput, StagedDriveBookDownload, SyncHttpOutput,
};
pub use error::SyncError;
pub use http::{
    ALLOWED_GOOGLE_HOSTS, HttpBody, HttpMethod, HttpRequest, HttpResponse, ParsedGoogleUrl,
    SyncHttpClient, build_multipart_related, encode_form_body, escape_drive_query_literal,
    percent_encode, validate_google_https_url,
};
pub use local_zip::{export_sync_zip, import_sync_zip};
pub use merge::{apply_sync_envelope, merge_apply_report};
pub use model::{
    DEFAULT_DRIVE_FOLDER_NAME, DeferredSyncSourceDto, LocalSyncExportResult, RemoteBookEntry,
    SYNC_FORMAT_V1, SYNC_MANIFEST_PATH, SyncApplyReport, SyncArchiveManifest, SyncDeviceStatusDto,
    SyncEnvelope, SyncEventRecord, SyncRunReport, SyncStatusKind, validate_safe_sync_entry_name,
};
#[cfg(windows)]
pub use oauth::WindowsDpapiTokenStore;
#[cfg(windows)]
pub use oauth::{sign_in_desktop_cancelable, sign_in_desktop_loopback, sign_in_desktop_loopback_http_only};
#[doc(hidden)]
#[cfg(windows)]
pub use oauth::sign_in_desktop_cancelable_with_launcher;
pub use oauth::{
    DRIVE_FILE_SCOPE, GOOGLE_REVOKE_ENDPOINT, GOOGLE_TOKEN_ENDPOINT, GoogleAccountInfo,
    OAuthBuildConfig, OAUTH_SECRET_ALIAS, OAuthTokenStore, SealedOAuthToken,
    ensure_valid_access_token, exchange_code_and_persist, exchange_code_for_sealed_token,
    fetch_drive_account_info, generate_csrf_state, generate_pkce_verifier,
    persist_signed_in_device_state, persist_signed_out_device_state, pkce_challenge_s256,
    refresh_access_token, revoke_and_delete_sealed_token, sign_out,
};
#[cfg(windows)]
pub use winhttp::WinHttpClient;
