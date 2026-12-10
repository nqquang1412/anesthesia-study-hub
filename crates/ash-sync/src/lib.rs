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
pub use drive::GoogleDriveClient;
pub use error::SyncError;
pub use http::{
    ALLOWED_GOOGLE_HOSTS, HttpBody, HttpMethod, HttpRequest, HttpResponse, ParsedGoogleUrl,
    SyncHttpClient, build_multipart_related, encode_form_body, escape_drive_query_literal,
    percent_encode, validate_google_https_url,
};
pub use local_zip::{export_sync_zip, import_sync_zip};
pub use merge::apply_sync_envelope;
pub use model::{
    DEFAULT_DRIVE_FOLDER_NAME, LocalSyncExportResult, RemoteBookEntry, SYNC_FORMAT_V1,
    SYNC_MANIFEST_PATH, SyncApplyReport, SyncArchiveManifest, SyncDeviceStatusDto, SyncEnvelope,
    SyncEventRecord, SyncRunReport, SyncStatusKind, validate_safe_sync_entry_name,
};
#[cfg(windows)]
pub use oauth::WindowsDpapiTokenStore;
#[cfg(windows)]
pub use oauth::sign_in_desktop_loopback;
pub use oauth::{
    DRIVE_FILE_SCOPE, GOOGLE_REVOKE_ENDPOINT, GOOGLE_TOKEN_ENDPOINT, GoogleAccountInfo,
    OAuthBuildConfig, OAUTH_SECRET_ALIAS, OAuthTokenStore, SealedOAuthToken,
    ensure_valid_access_token, exchange_code_and_persist, fetch_drive_account_info,
    generate_csrf_state, generate_pkce_verifier, pkce_challenge_s256, refresh_access_token,
    sign_out,
};
#[cfg(windows)]
pub use winhttp::WinHttpClient;
