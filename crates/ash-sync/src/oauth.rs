use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::SyncError;
use crate::http::{HttpBody, HttpMethod, HttpRequest, SyncHttpClient, encode_form_body};
use crate::model::DEFAULT_DRIVE_FOLDER_NAME;

pub const DRIVE_FILE_SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
pub const GOOGLE_TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
pub const GOOGLE_REVOKE_ENDPOINT: &str = "https://oauth2.googleapis.com/revoke";
pub const OAUTH_SECRET_ALIAS: &str = "google_drive_oauth_v1";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthBuildConfig {
    pub client_id: String,
    pub client_secret: Option<String>,
    pub drive_folder_name: String,
}

impl OAuthBuildConfig {
    pub fn from_compile_env() -> Self {
        let client_id = option_env!("ASH_GOOGLE_DESKTOP_CLIENT_ID")
            .map(str::trim)
            .unwrap_or_default()
            .to_string();
        let client_secret = option_env!("ASH_GOOGLE_DESKTOP_CLIENT_SECRET")
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let drive_folder_name = option_env!("ASH_GOOGLE_DRIVE_FOLDER_NAME")
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(DEFAULT_DRIVE_FOLDER_NAME)
            .to_string();
        Self {
            client_id,
            client_secret,
            drive_folder_name,
        }
    }

    pub fn is_configured(&self) -> bool {
        !self.client_id.trim().is_empty()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleAccountInfo {
    pub email: Option<String>,
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SealedOAuthToken {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at_ms: i64,
    pub scope: String,
    pub account_email: Option<String>,
    pub account_name: Option<String>,
    pub updated_ms: i64,
}

pub trait OAuthTokenStore: Send + Sync {
    fn load(&self) -> Result<Option<SealedOAuthToken>, SyncError>;
    fn save(&self, token: &SealedOAuthToken) -> Result<(), SyncError>;
    fn delete(&self) -> Result<(), SyncError>;
}

#[cfg(windows)]
pub struct WindowsDpapiTokenStore {
    layout: ash_storage::StorageLayout,
}

#[cfg(windows)]
impl WindowsDpapiTokenStore {
    pub fn new(layout: ash_storage::StorageLayout) -> Self {
        Self { layout }
    }
}

#[cfg(windows)]
impl OAuthTokenStore for WindowsDpapiTokenStore {
    fn load(&self) -> Result<Option<SealedOAuthToken>, SyncError> {
        match ash_storage::secrets::read_sealed_secret(&self.layout, OAUTH_SECRET_ALIAS) {
            Ok(bytes) => {
                let parsed: SealedOAuthToken = serde_json::from_slice(&bytes)?;
                Ok(Some(parsed))
            }
            Err(ash_storage::StorageError::Io(io_err))
                if io_err.kind() == std::io::ErrorKind::NotFound =>
            {
                Ok(None)
            }
            Err(err) => Err(SyncError::Storage(err)),
        }
    }

    fn save(&self, token: &SealedOAuthToken) -> Result<(), SyncError> {
        let json_bytes = serde_json::to_vec(token)?;
        ash_storage::secrets::write_sealed_secret(&self.layout, OAUTH_SECRET_ALIAS, &json_bytes)?;
        Ok(())
    }

    fn delete(&self) -> Result<(), SyncError> {
        ash_storage::secrets::delete_sealed_secret(&self.layout, OAUTH_SECRET_ALIAS)?;
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
struct GoogleTokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    expires_in: i64,
    #[serde(default)]
    scope: Option<String>,
}

#[derive(Debug, Deserialize)]
struct DriveAboutResponse {
    #[serde(default)]
    user: Option<DriveAboutUser>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DriveAboutUser {
    #[serde(default)]
    email_address: Option<String>,
    #[serde(default)]
    display_name: Option<String>,
}

/// Generates an RFC 7636 PKCE code verifier (43..=128 unreserved URL-safe characters).
pub fn generate_pkce_verifier() -> String {
    let mut raw = [0u8; 48];
    let a = Uuid::new_v4();
    let b = Uuid::new_v4();
    let c = Uuid::new_v4();
    raw[0..16].copy_from_slice(a.as_bytes());
    raw[16..32].copy_from_slice(b.as_bytes());
    raw[32..48].copy_from_slice(c.as_bytes());
    URL_SAFE_NO_PAD.encode(raw)
}

/// Computes the RFC 7636 `S256` PKCE code challenge from `verifier`.
pub fn pkce_challenge_s256(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

pub fn generate_csrf_state() -> String {
    URL_SAFE_NO_PAD.encode(Uuid::new_v4().as_bytes())
}

/// Ensures an active, non-expired OAuth access token is available, refreshing via Google
/// `oauth2.googleapis.com/token` when necessary without touching local study data on failure.
pub fn ensure_valid_access_token(
    http: &dyn SyncHttpClient,
    config: &OAuthBuildConfig,
    token_store: &dyn OAuthTokenStore,
    now_ms: i64,
) -> Result<SealedOAuthToken, SyncError> {
    let existing = token_store.load()?.ok_or(SyncError::AuthRequired)?;
    if existing.expires_at_ms > now_ms + 60_000 && !existing.access_token.trim().is_empty() {
        return Ok(existing);
    }

    refresh_access_token(http, config, token_store, &existing, now_ms)
}

/// Refreshes the stored OAuth access token using the persisted refresh token (or returns
/// `SyncError::AuthRequired` if missing or rejected by Google).
pub fn refresh_access_token(
    http: &dyn SyncHttpClient,
    config: &OAuthBuildConfig,
    token_store: &dyn OAuthTokenStore,
    existing: &SealedOAuthToken,
    now_ms: i64,
) -> Result<SealedOAuthToken, SyncError> {
    let Some(refresh_token) = existing
        .refresh_token
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Err(SyncError::AuthRequired);
    };

    if !config.is_configured() {
        return Err(SyncError::OAuthNotConfigured);
    }

    let mut form_pairs: Vec<(&str, &str)> = vec![
        ("grant_type", "refresh_token"),
        ("client_id", config.client_id.trim()),
        ("refresh_token", refresh_token),
    ];
    if let Some(secret) = config.client_secret.as_deref() {
        form_pairs.push(("client_secret", secret));
    }

    let resp = http.execute(HttpRequest {
        method: HttpMethod::Post,
        url: GOOGLE_TOKEN_ENDPOINT.to_string(),
        headers: vec![(
            "Content-Type".to_string(),
            "application/x-www-form-urlencoded".to_string(),
        )],
        body: HttpBody::Bytes(encode_form_body(&form_pairs)),
    })?;

    if matches!(resp.status, 400 | 401 | 403) {
        return Err(SyncError::AuthRequired);
    }
    if !(200..300).contains(&resp.status) {
        return Err(SyncError::HttpError {
            status: resp.status,
            message: resp.body_text(),
        });
    }

    let parsed: GoogleTokenResponse = serde_json::from_slice(&resp.body)?;
    let expires_in_ms = parsed.expires_in.clamp(60, 86_400) * 1000;
    let updated = SealedOAuthToken {
        access_token: parsed.access_token,
        refresh_token: parsed
            .refresh_token
            .or_else(|| Some(refresh_token.to_string())),
        expires_at_ms: now_ms + expires_in_ms,
        scope: parsed.scope.unwrap_or_else(|| existing.scope.clone()),
        account_email: existing.account_email.clone(),
        account_name: existing.account_name.clone(),
        updated_ms: now_ms,
    };
    token_store.save(&updated)?;
    Ok(updated)
}

/// Fetches the signed-in Google account email/display name via Drive `about.get` under `drive.file`.
pub fn fetch_drive_account_info(
    http: &dyn SyncHttpClient,
    access_token: &str,
) -> Result<GoogleAccountInfo, SyncError> {
    let resp = http.execute(HttpRequest {
        method: HttpMethod::Get,
        url: "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)"
            .to_string(),
        headers: vec![("Authorization".to_string(), format!("Bearer {access_token}"))],
        body: HttpBody::Empty,
    })?;
    if resp.status == 401 {
        return Err(SyncError::AuthRequired);
    }
    if !(200..300).contains(&resp.status) {
        return Err(SyncError::HttpError {
            status: resp.status,
            message: resp.body_text(),
        });
    }
    let about: DriveAboutResponse = serde_json::from_slice(&resp.body)?;
    Ok(GoogleAccountInfo {
        email: about.user.as_ref().and_then(|u| u.email_address.clone()),
        display_name: about.user.and_then(|u| u.display_name),
    })
}

/// Exchanges a Google authorization code using PKCE `code_verifier`, fetches account info,
/// and persists the sealed token without touching SQLite.
pub fn exchange_code_for_sealed_token(
    http: &dyn SyncHttpClient,
    config: &OAuthBuildConfig,
    token_store: &dyn OAuthTokenStore,
    code: &str,
    code_verifier: &str,
    redirect_uri: &str,
    now_ms: i64,
) -> Result<SealedOAuthToken, SyncError> {
    if !config.is_configured() {
        return Err(SyncError::OAuthNotConfigured);
    }

    let mut form_pairs: Vec<(&str, &str)> = vec![
        ("grant_type", "authorization_code"),
        ("code", code),
        ("client_id", config.client_id.trim()),
        ("redirect_uri", redirect_uri),
        ("code_verifier", code_verifier),
    ];
    if let Some(secret) = config.client_secret.as_deref() {
        form_pairs.push(("client_secret", secret));
    }

    let resp = http.execute(HttpRequest {
        method: HttpMethod::Post,
        url: GOOGLE_TOKEN_ENDPOINT.to_string(),
        headers: vec![(
            "Content-Type".to_string(),
            "application/x-www-form-urlencoded".to_string(),
        )],
        body: HttpBody::Bytes(encode_form_body(&form_pairs)),
    })?;

    if !(200..300).contains(&resp.status) {
        return Err(SyncError::OAuthFailed(format!(
            "token exchange HTTP {}: {}",
            resp.status,
            resp.body_text()
        )));
    }

    let parsed: GoogleTokenResponse = serde_json::from_slice(&resp.body)?;
    let info = fetch_drive_account_info(http, &parsed.access_token).ok();
    let account_email = info.as_ref().and_then(|i| i.email.clone());
    let account_name = info.and_then(|i| i.display_name);
    let expires_in_ms = parsed.expires_in.clamp(60, 86_400) * 1000;

    let token = SealedOAuthToken {
        access_token: parsed.access_token,
        refresh_token: parsed.refresh_token,
        expires_at_ms: now_ms + expires_in_ms,
        scope: parsed.scope.unwrap_or_else(|| DRIVE_FILE_SCOPE.to_string()),
        account_email,
        account_name,
        updated_ms: now_ms,
    };
    token_store.save(&token)?;
    Ok(token)
}

/// Updates `sync_device_state` after OAuth sign-in while preserving any `paused_after_restore` lock.
pub fn persist_signed_in_device_state(
    conn: &Connection,
    token: &SealedOAuthToken,
    now_ms: i64,
) -> Result<(), SyncError> {
    let label = token.account_email.as_deref().or(token.account_name.as_deref());
    conn.execute(
        "UPDATE sync_device_state
         SET sync_status = CASE
                 WHEN sync_status = 'paused_after_restore' THEN 'paused_after_restore'
                 ELSE 'ready'
             END,
             account_label = COALESCE(?1, account_label),
             last_error_code = CASE
                 WHEN sync_status = 'paused_after_restore'
                      AND last_error_code NOT IN ('http_401', 'auth_required') THEN last_error_code
                 ELSE NULL
             END,
             updated_ms = MAX(updated_ms, ?2)
         WHERE singleton_id = 1",
        params![label, now_ms],
    )?;
    Ok(())
}

/// Exchanges a Google authorization code using PKCE `code_verifier` and persists the sealed token
/// and `sync_device_state` status.
#[allow(clippy::too_many_arguments)]
pub fn exchange_code_and_persist(
    http: &dyn SyncHttpClient,
    config: &OAuthBuildConfig,
    token_store: &dyn OAuthTokenStore,
    conn: &Connection,
    code: &str,
    code_verifier: &str,
    redirect_uri: &str,
    now_ms: i64,
) -> Result<SealedOAuthToken, SyncError> {
    let token = exchange_code_for_sealed_token(
        http,
        config,
        token_store,
        code,
        code_verifier,
        redirect_uri,
        now_ms,
    )?;
    persist_signed_in_device_state(conn, &token, now_ms)?;
    Ok(token)
}

/// Revokes any stored OAuth token (best effort) and clears sealed storage without holding a DB lock.
pub fn revoke_and_delete_sealed_token(
    http: &dyn SyncHttpClient,
    token_store: &dyn OAuthTokenStore,
) -> Result<(), SyncError> {
    let token = match token_store.load() {
        Err(err) if cfg!(target_os = "android") => return Err(err),
        result => result.unwrap_or_default(),
    };
    if let Some(token) = token
        && let Some(revoke_tok) = token
            .refresh_token
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or(Some(token.access_token.as_str()).filter(|s| !s.trim().is_empty()))
    {
        let _ = http.execute(HttpRequest {
            method: HttpMethod::Post,
            url: GOOGLE_REVOKE_ENDPOINT.to_string(),
            headers: vec![(
                "Content-Type".to_string(),
                "application/x-www-form-urlencoded".to_string(),
            )],
            body: HttpBody::Bytes(encode_form_body(&[("token", revoke_tok)])),
        });
    }

    token_store.delete()?;
    Ok(())
}

/// Resets `sync_device_state` to `disabled` after signing out without deleting local study data.
pub fn persist_signed_out_device_state(
    conn: &Connection,
    now_ms: i64,
) -> Result<(), SyncError> {
    conn.execute(
        "UPDATE sync_device_state
         SET sync_status = 'disabled',
             drive_folder_id = NULL,
             account_label = NULL,
             last_error_code = NULL,
             updated_ms = MAX(updated_ms, ?1)
         WHERE singleton_id = 1",
        params![now_ms],
    )?;
    Ok(())
}

/// Revokes the stored token (best effort), clears sealed storage, and resets `sync_device_state`
/// to `disabled` without deleting local study data.
pub fn sign_out(
    http: &dyn SyncHttpClient,
    token_store: &dyn OAuthTokenStore,
    conn: &Connection,
    now_ms: i64,
) -> Result<(), SyncError> {
    revoke_and_delete_sealed_token(http, token_store)?;
    persist_signed_out_device_state(conn, now_ms)
}

/// Performs interactive Windows Desktop OAuth 2.0 PKCE sign-in via a loopback TCP listener
/// on `127.0.0.1:0` and `ShellExecuteW`, returning the sealed token without holding any SQLite lock.
#[cfg(windows)]
pub fn sign_in_desktop_loopback_http_only(
    http: &dyn SyncHttpClient,
    config: &OAuthBuildConfig,
    token_store: &dyn OAuthTokenStore,
) -> Result<SealedOAuthToken, SyncError> {
    sign_in_desktop_cancelable(http, config, token_store, |_| true)
}

/// The last check atomically closes the cancellation window before exchanging the code.
#[cfg(windows)]
pub fn sign_in_desktop_cancelable(
    http: &dyn SyncHttpClient,
    config: &OAuthBuildConfig,
    token_store: &dyn OAuthTokenStore,
    allow: impl Fn(bool) -> bool,
) -> Result<SealedOAuthToken, SyncError> {
    use std::ptr::null;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    sign_in_desktop_cancelable_with_launcher(
        http,
        config,
        token_store,
        |auth_url| {
            let mut op_w: Vec<u16> = "open\0".encode_utf16().collect();
            let mut url_w: Vec<u16> = auth_url.encode_utf16().collect();
            url_w.push(0);
            let launch_res = unsafe {
                ShellExecuteW(
                    std::ptr::null_mut(),
                    op_w.as_mut_ptr(),
                    url_w.as_ptr(),
                    null(),
                    null(),
                    SW_SHOWNORMAL,
                )
            };
            if (launch_res as isize) <= 32 {
                return Err(SyncError::OAuthFailed(
                    "failed to open default web browser for Google sign-in".into(),
                ));
            }
            Ok(())
        },
        allow,
    )
}

#[doc(hidden)]
#[cfg(windows)]
pub fn sign_in_desktop_cancelable_with_launcher(
    http: &dyn SyncHttpClient,
    config: &OAuthBuildConfig,
    token_store: &dyn OAuthTokenStore,
    launch_browser: impl FnOnce(&str) -> Result<(), SyncError>,
    allow: impl Fn(bool) -> bool,
) -> Result<SealedOAuthToken, SyncError> {
    if !allow(false) {
        return Err(SyncError::OAuthCancelled);
    }
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

    use crate::http::percent_encode;

    if !config.is_configured() {
        return Err(SyncError::OAuthNotConfigured);
    }

    let listener = TcpListener::bind("127.0.0.1:0")?;
    listener.set_nonblocking(true)?;
    let port = listener.local_addr()?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}/oauth2/callback");

    let verifier = generate_pkce_verifier();
    let challenge = pkce_challenge_s256(&verifier);
    let state = generate_csrf_state();

    let auth_url = format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=consent",
        percent_encode(config.client_id.trim()),
        percent_encode(&redirect_uri),
        percent_encode(DRIVE_FILE_SCOPE),
        percent_encode(&challenge),
        percent_encode(&state),
    );

    launch_browser(&auth_url)?;

    let deadline = Instant::now() + Duration::from_secs(180);
    let mut bad_attempts = 0usize;
    loop {
        if !allow(false) { return Err(SyncError::OAuthCancelled); }
        if Instant::now() >= deadline {
            return Err(SyncError::OAuthFailed(
                "timed out waiting for Google sign-in callback".into(),
            ));
        }

        match listener.accept() {
            Ok((mut stream, _)) => {
                // Inherit blocking semantics explicitly on Windows sockets after accept().
                stream.set_nonblocking(false)?;
                stream.set_read_timeout(Some(Duration::from_millis(150)))?;
                let conn_deadline = Instant::now() + Duration::from_secs(5);
                let mut buf = Vec::with_capacity(4096);
                let mut chunk = [0u8; 1024];
                while buf.len() < 8192 && Instant::now() < conn_deadline {
                    if !allow(false) { return Err(SyncError::OAuthCancelled); }
                    match stream.read(&mut chunk) {
                        Ok(0) => break,
                        Ok(n) => {
                            let take = n.min(8192 - buf.len());
                            buf.extend_from_slice(&chunk[..take]);
                            if buf.windows(4).any(|w| w == b"\r\n\r\n")
                                || buf.windows(2).any(|w| w == b"\r\n")
                            {
                                break;
                            }
                        }
                        Err(err)
                            if matches!(
                                err.kind(),
                                std::io::ErrorKind::WouldBlock
                                    | std::io::ErrorKind::TimedOut
                                    | std::io::ErrorKind::Interrupted
                            ) =>
                        {
                            continue;
                        }
                        Err(_) => break,
                    }
                }

                let req_str = String::from_utf8_lossy(&buf);
                let first_line = req_str.lines().next().unwrap_or_default();
                let mut parts = first_line.split_whitespace();
                let method = parts.next().unwrap_or_default();
                let target = parts.next().unwrap_or_default();

                // Ignore unrelated browser requests (e.g. favicon.ico) cleanly while keeping listener open.
                let is_callback = method == "GET"
                    && (target == "/oauth2/callback" || target.starts_with("/oauth2/callback?"));
                if !is_callback {
                    let _ = stream.write_all(
                        b"HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                    );
                    continue;
                }

                let query = target.split_once('?').map(|(_, q)| q).unwrap_or_default();
                let params = parse_query_params(query);
                let ret_state = params
                    .iter()
                    .find(|(k, _)| k == "state")
                    .map(|(_, v)| v.as_str())
                    .unwrap_or_default();

                if ret_state != state {
                    send_browser_html(
                        &mut stream,
                        400,
                        "Phiên đăng nhập không hợp lệ — vui lòng thử lại từ ứng dụng.",
                    );
                    bad_attempts += 1;
                    if bad_attempts >= 16 {
                        return Err(SyncError::OAuthFailed("repeated CSRF state mismatch".into()));
                    }
                    continue;
                }

                if let Some(err_val) = params.iter().find(|(k, _)| k == "error").map(|(_, v)| v) {
                    send_browser_html(
                        &mut stream,
                        200,
                        "Đăng nhập Google Drive đã bị hủy. Bạn có thể đóng thẻ trình duyệt này.",
                    );
                    if err_val == "access_denied" {
                        return Err(SyncError::OAuthCancelled);
                    }
                    return Err(SyncError::OAuthFailed(format!("OAuth error: {err_val}")));
                }

                let Some(code) = params
                    .iter()
                    .find(|(k, _)| k == "code")
                    .map(|(_, v)| v.clone())
                    .filter(|c| !c.is_empty())
                else {
                    send_browser_html(
                        &mut stream,
                        400,
                        "Thiếu mã xác thực từ Google — vui lòng thử lại từ ứng dụng.",
                    );
                    return Err(SyncError::OAuthFailed("missing authorization code".into()));
                };

                if !allow(true) { return Err(SyncError::OAuthCancelled); }
                let exchange_now_ms = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
                    .unwrap_or(0);

                match exchange_code_for_sealed_token(
                    http,
                    config,
                    token_store,
                    &code,
                    &verifier,
                    &redirect_uri,
                    exchange_now_ms,
                ) {
                    Ok(token) => {
                        send_browser_html(
                            &mut stream,
                            200,
                            "Đã kết nối Google Drive thành công. Bạn có thể đóng thẻ trình duyệt này và quay lại ứng dụng.",
                        );
                        return Ok(token);
                    }
                    Err(err) => {
                        send_browser_html(
                            &mut stream,
                            500,
                            "Không thể hoàn tất xác thực Google Drive. Vui lòng quay lại ứng dụng để xem chi tiết.",
                        );
                        return Err(err);
                    }
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(err) => return Err(SyncError::Io(err)),
        }
    }
}

/// Interactive loopback sign-in convenience wrapper that also updates `sync_device_state`.
#[cfg(windows)]
pub fn sign_in_desktop_loopback(
    http: &dyn SyncHttpClient,
    config: &OAuthBuildConfig,
    token_store: &dyn OAuthTokenStore,
    conn: &Connection,
    now_ms: i64,
) -> Result<SealedOAuthToken, SyncError> {
    let token = sign_in_desktop_loopback_http_only(http, config, token_store)?;
    persist_signed_in_device_state(conn, &token, now_ms)?;
    Ok(token)
}

#[cfg(windows)]
fn send_browser_html(stream: &mut std::net::TcpStream, status: u16, message: &str) {
    use std::io::Write;
    let body = format!(
        "<!doctype html><html lang=\"vi\"><head><meta charset=\"utf-8\"><title>Anesthesia Study Hub</title></head><body style=\"font-family:system-ui,sans-serif;padding:40px;color:#111\"><p>{message}</p></body></html>"
    );
    let status_text = match status {
        200 => "OK",
        500 => "Internal Server Error",
        _ => "Bad Request",
    };
    let header = format!(
        "HTTP/1.1 {status} {status_text}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body.as_bytes());
}

#[cfg(windows)]
fn parse_query_params(query: &str) -> Vec<(String, String)> {
    query
        .split('&')
        .filter(|pair| !pair.is_empty())
        .map(|pair| {
            let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
            (percent_decode(k), percent_decode(v))
        })
        .collect()
}

#[cfg(windows)]
fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                    out.push((hi << 4) | lo);
                    i += 3;
                } else {
                    out.push(b'%');
                    i += 1;
                }
            }
            other => {
                out.push(other);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(windows)]
fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}
