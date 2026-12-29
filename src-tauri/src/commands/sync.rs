use std::sync::Arc;

use ash_core::library::BookImportResult;
use ash_sync::{
    DEFAULT_DRIVE_FOLDER_NAME, GoogleDriveClient, LocalSyncExportResult, OAuthBuildConfig,
    RemoteBookEntry, SyncApplyReport, SyncDeviceStatusDto, SyncError, SyncRunReport,
    export_sync_zip, import_sync_zip,
};
#[cfg(not(windows))]
use ash_sync::OAuthTokenStore;
use tauri::{Manager, State};
#[cfg(target_os = "android")]
use {
    ash_storage::StorageLayout,
    ash_sync::{
        DRIVE_FILE_SCOPE, HttpBody, HttpRequest, HttpResponse, OAUTH_SECRET_ALIAS,
        SealedOAuthToken, SyncHttpClient, fetch_drive_account_info, validate_google_https_url,
    },
    base64::Engine as _,
    base64::engine::general_purpose::STANDARD as BASE64_STANDARD,
    std::fs,
    std::path::Path,
};

use crate::commands::ScopedDirFileCleanupGuard;
use crate::commands::knowledge::refresh_knowledge_index;
use crate::commands::spike::{AppState, DbManager};

pub(crate) fn oauth_build_config() -> OAuthBuildConfig {
    let desktop_client_id = option_env!("ASH_GOOGLE_DESKTOP_CLIENT_ID")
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

    #[cfg(target_os = "android")]
    let client_id = if desktop_client_id.is_empty() {
        "android-play-services".to_string()
    } else {
        desktop_client_id
    };

    #[cfg(not(target_os = "android"))]
    let client_id = desktop_client_id;

    OAuthBuildConfig {
        client_id,
        client_secret,
        drive_folder_name,
    }
}

#[cfg(target_os = "android")]
struct AndroidKeySealerTokenStore {
    app: tauri::AppHandle,
    layout: StorageLayout,
}

#[cfg(target_os = "android")]
impl AndroidKeySealerTokenStore {
    fn new(app: tauri::AppHandle, layout: StorageLayout) -> Self {
        Self { app, layout }
    }

    fn sealed_path(&self) -> std::path::PathBuf {
        self.layout
            .secrets_dir
            .join(format!("{OAUTH_SECRET_ALIAS}.sealed"))
    }
}

// Các IPC dùng chung tệp. Chỉ khóa thao tác tệp sau khi bridge đã trả về.
#[cfg(any(target_os = "android", test))]
static ANDROID_SEALED_FILE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(any(target_os = "android", test))]
fn write_sealed_secret(path: &std::path::Path, sealed: &[u8]) -> Result<(), SyncError> {
    let _guard = ANDROID_SEALED_FILE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    ash_storage::atomic::atomic_write_bytes(path, sealed)?;
    Ok(())
}

#[cfg(any(target_os = "android", test))]
fn discard_invalid_secret(
    path: &std::path::Path,
    original: &[u8],
    error: ash_android_bridge::BridgeError,
) -> Result<(), SyncError> {
    if !matches!(error, ash_android_bridge::BridgeError::InvalidSealedSecret) {
        return Err(SyncError::AuthRequired);
    }
    let _guard = ANDROID_SEALED_FILE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if std::fs::read(path).is_ok_and(|current| current == original) {
        let _ = std::fs::remove_file(path);
    }
    Ok(())
}

#[cfg(target_os = "android")]
impl OAuthTokenStore for AndroidKeySealerTokenStore {
    fn load(&self) -> Result<Option<SealedOAuthToken>, SyncError> {
        let path = self.sealed_path();
        let envelope = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(err) => return Err(SyncError::Io(err)),
        };
        if envelope.trim().is_empty() {
            return Ok(None);
        }

        let plaintext = match tauri::async_runtime::block_on(ash_android_bridge::unseal_secret(
            &self.app,
            OAUTH_SECRET_ALIAS,
            envelope.trim(),
        )) {
            Ok(p) => p,
            Err(error) => {
                discard_invalid_secret(&path, envelope.as_bytes(), error)?;
                return Ok(None);
            }
        };
        let parsed: SealedOAuthToken = serde_json::from_str(&plaintext)?;
        Ok(Some(parsed))
    }

    fn save(&self, token: &SealedOAuthToken) -> Result<(), SyncError> {
        let json_str = serde_json::to_string(token)?;
        let sealed = tauri::async_runtime::block_on(ash_android_bridge::seal_secret(
            &self.app,
            OAUTH_SECRET_ALIAS,
            &json_str,
        ))
        .map_err(|e| SyncError::OAuthFailed(e.to_string()))?;
        write_sealed_secret(&self.sealed_path(), sealed.as_bytes())
    }

    fn delete(&self) -> Result<(), SyncError> {
        match fs::remove_file(self.sealed_path()) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(SyncError::Io(err)),
        }
    }
}

#[cfg(target_os = "android")]
struct AndroidBridgeHttpClient {
    app: tauri::AppHandle,
}

#[cfg(target_os = "android")]
impl AndroidBridgeHttpClient {
    fn new(app: tauri::AppHandle) -> Self {
        Self { app }
    }

    fn run_bridge_request(
        &self,
        request: HttpRequest,
        dest_file_path: Option<String>,
        max_bytes: Option<u64>,
        on_progress: Option<&mut dyn FnMut(u64, Option<u64>)>,
    ) -> Result<HttpResponse, SyncError> {
        validate_google_https_url(&request.url)?;
        let header_objects: Vec<serde_json::Value> = request
            .headers
            .iter()
            .map(|(k, v)| serde_json::json!({ "name": k, "value": v }))
            .collect();
        let headers_json = Some(serde_json::to_string(&header_objects)?);

        let (body_base64, body_file_path, body_offset, body_length) = match request.body {
            HttpBody::Empty => (None, None, None, None),
            HttpBody::Bytes(bytes) => (Some(BASE64_STANDARD.encode(bytes)), None, None, None),
            HttpBody::FileSlice { path, offset, len } =>
                (None, Some(path.display().to_string()), Some(offset), Some(len)),
        };

        let progress_request_id = if on_progress.is_some() {
            Some(uuid::Uuid::new_v4().to_string())
        } else {
            None
        };

        let bridge_req = ash_android_bridge::GoogleApiHttpRequest {
            method: request.method.as_str().to_string(),
            url: request.url,
            headers_json,
            body_base64,
            body_file_path,
            body_offset,
            body_length,
            dest_file_path,
            max_bytes,
            progress_request_id,
        };

        let resp = match on_progress {
            Some(cb) => tauri::async_runtime::block_on(
                ash_android_bridge::google_api_request_with_progress(&self.app, bridge_req, cb),
            ),
            None => tauri::async_runtime::block_on(ash_android_bridge::google_api_request(
                &self.app, bridge_req,
            )),
        }
        .map_err(|e| SyncError::DriveError(e.to_string()))?;

        let headers = resp
            .headers
            .into_iter()
            .map(|h| (h.name, h.value))
            .collect();
        let body = if resp.body_base64.is_empty() {
            Vec::new()
        } else {
            BASE64_STANDARD
                .decode(resp.body_base64.trim())
                .map_err(|e| SyncError::DriveError(format!("invalid base64 HTTP body: {e}")))?
        };
        Ok(HttpResponse {
            status: resp.status,
            headers,
            body,
        })
    }
}

#[cfg(target_os = "android")]
impl SyncHttpClient for AndroidBridgeHttpClient {
    fn execute(&self, request: HttpRequest) -> Result<HttpResponse, SyncError> {
        self.run_bridge_request(request, None, None, None)
    }

    fn execute_to_file(
        &self,
        request: HttpRequest,
        dest_path: &Path,
        max_bytes: u64,
    ) -> Result<HttpResponse, SyncError> {
        self.run_bridge_request(
            request,
            Some(dest_path.display().to_string()),
            Some(max_bytes),
            None,
        )
    }

    fn execute_to_file_with_progress(
        &self,
        request: HttpRequest,
        dest_path: &Path,
        max_bytes: u64,
        on_progress: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<HttpResponse, SyncError> {
        self.run_bridge_request(
            request,
            Some(dest_path.display().to_string()),
            Some(max_bytes),
            Some(on_progress),
        )
    }
}

#[cfg(target_os = "android")]
fn ensure_android_fresh_token_unlocked(
    webview: &tauri::Webview,
    db_manager: &DbManager,
    expected_gen: u64,
    http: &AndroidBridgeHttpClient,
    store: &AndroidKeySealerTokenStore,
    force_refresh: bool,
    reject_paused: bool,
    now_ms: i64,
) -> Result<(), SyncError> {
    let sync_status = db_manager
        .with_conn(|conn| {
            if db_manager.store_generation() != expected_gen {
                return Err("stale_store_generation".into());
            }
            let raw: String = conn
                .query_row(
                    "SELECT sync_status FROM sync_device_state WHERE singleton_id = 1",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or_else(|_| "disabled".to_string());
            Ok(raw)
        })
        .map_err(SyncError::DriveError)?;

    if reject_paused && sync_status == "paused_after_restore" {
        return Err(SyncError::PausedAfterRestore);
    }

    let existing = if force_refresh { None } else { store.load()? };
    if sync_status == "disabled" && existing.is_none() {
        return Err(SyncError::AuthRequired);
    }

    let needs_silent_refresh = match &existing {
        None => true,
        Some(tok) => tok.expires_at_ms <= now_ms + 60_000 && tok.refresh_token.is_none(),
    };
    if !needs_silent_refresh {
        return Ok(());
    }

    match tauri::async_runtime::block_on(ash_android_bridge::authorize_drive(webview, false)) {
        Ok(auth) => {
            if db_manager.store_generation() != expected_gen {
                return Err(SyncError::DriveError("stale_store_generation".into()));
            }
            let mut email = auth
                .account_email
                .or_else(|| existing.as_ref().and_then(|t| t.account_email.clone()));
            let mut display_name = existing.as_ref().and_then(|t| t.account_name.clone());
            if email.is_none()
                && let Ok(info) = fetch_drive_account_info(http, &auth.access_token)
            {
                email = info.email;
                display_name = info.display_name;
            }
            let updated = SealedOAuthToken {
                access_token: auth.access_token,
                refresh_token: None,
                expires_at_ms: auth.expires_at_ms,
                scope: if auth.scope.trim().is_empty() {
                    existing
                        .as_ref()
                        .map(|t| t.scope.clone())
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or_else(|| DRIVE_FILE_SCOPE.to_string())
                } else {
                    auth.scope
                },
                account_email: email,
                account_name: display_name,
                updated_ms: now_ms,
            };
            store.save(&updated)?;
            Ok(())
        }
        Err(_) => {
            let _ = db_manager.with_conn(|conn| {
                if db_manager.store_generation() != expected_gen {
                    return Ok(());
                }
                mark_android_auth_required(conn, now_ms);
                Ok(())
            });
            Err(SyncError::AuthRequired)
        }
    }
}

#[cfg(any(target_os = "android", test))]
fn mark_android_auth_required(conn: &ash_core::db::Connection, now_ms: i64) {
    let _ = conn.execute(
        "UPDATE sync_device_state
         SET sync_status = CASE
                 WHEN sync_status = 'paused_after_restore' THEN 'paused_after_restore'
                 ELSE 'auth_required'
             END,
             last_error_code = 'auth_required',
             updated_ms = MAX(updated_ms, ?1)
         WHERE singleton_id = 1",
        [now_ms],
    );
}

#[cfg(target_os = "android")]
fn run_drive_http_phase<T, F>(
    webview: &tauri::Webview,
    db_manager: &DbManager,
    expected_gen: u64,
    http: &AndroidBridgeHttpClient,
    store: &AndroidKeySealerTokenStore,
    reject_paused: bool,
    now_ms: i64,
    mut op: F,
) -> Result<T, SyncError>
where
    F: FnMut() -> Result<T, SyncError>,
{
    let had_cached = store.load()?.is_some();
    ensure_android_fresh_token_unlocked(
        webview,
        db_manager,
        expected_gen,
        http,
        store,
        false,
        reject_paused,
        now_ms,
    )?;
    match op() {
        Err(SyncError::AuthRequired) if had_cached => {
            // Bỏ qua bản cũ khi thử lại. Chỉ ghi đè sau khi làm mới thành công.
            ensure_android_fresh_token_unlocked(
                webview,
                db_manager,
                expected_gen,
                http,
                store,
                true,
                reject_paused,
                now_ms,
            )?;
            op()
        }
        other => other,
    }
}

#[cfg(not(target_os = "android"))]
#[allow(clippy::too_many_arguments)]
fn run_drive_http_phase<T, F>(
    _webview: &tauri::Webview,
    _db_manager: &DbManager,
    _expected_gen: u64,
    _http: &PlatformHttpClient,
    _store: &PlatformTokenStore,
    _reject_paused: bool,
    _now_ms: i64,
    mut op: F,
) -> Result<T, SyncError>
where
    F: FnMut() -> Result<T, SyncError>,
{
    op()
}

#[cfg(all(not(windows), not(target_os = "android")))]
struct UnsupportedHttpClient;

#[cfg(all(not(windows), not(target_os = "android")))]
impl ash_sync::SyncHttpClient for UnsupportedHttpClient {
    fn execute(&self, _request: ash_sync::HttpRequest) -> Result<ash_sync::HttpResponse, SyncError> {
        Err(SyncError::OAuthNotConfigured)
    }

    fn execute_to_file(
        &self,
        _request: ash_sync::HttpRequest,
        _dest_path: &std::path::Path,
        _max_bytes: u64,
    ) -> Result<ash_sync::HttpResponse, SyncError> {
        Err(SyncError::OAuthNotConfigured)
    }
}

#[cfg(all(not(windows), not(target_os = "android")))]
struct NoopTokenStore;

#[cfg(all(not(windows), not(target_os = "android")))]
impl OAuthTokenStore for NoopTokenStore {
    fn load(&self) -> Result<Option<ash_sync::SealedOAuthToken>, SyncError> {
        Ok(None)
    }

    fn save(&self, _token: &ash_sync::SealedOAuthToken) -> Result<(), SyncError> {
        Err(SyncError::OAuthNotConfigured)
    }

    fn delete(&self) -> Result<(), SyncError> {
        Ok(())
    }
}

fn with_drive_client<T, F>(
    _app: &tauri::AppHandle,
    layout: &ash_storage::StorageLayout,
    f: F,
) -> Result<T, String>
where
    F: FnOnce(
        &GoogleDriveClient<'_, PlatformHttpClient, PlatformTokenStore>,
        &PlatformHttpClient,
        &PlatformTokenStore,
    ) -> Result<T, String>,
{
    let cfg = oauth_build_config();
    #[cfg(windows)]
    {
        let http = ash_sync::WinHttpClient::new();
        let store = ash_sync::WindowsDpapiTokenStore::new(layout.clone());
        let client = GoogleDriveClient::new(&http, &store, cfg);
        f(&client, &http, &store)
    }
    #[cfg(target_os = "android")]
    {
        let http = AndroidBridgeHttpClient::new(_app.clone());
        let store = AndroidKeySealerTokenStore::new(_app.clone(), layout.clone());
        let client = GoogleDriveClient::new(&http, &store, cfg);
        f(&client, &http, &store)
    }
    #[cfg(all(not(windows), not(target_os = "android")))]
    {
        let _ = layout;
        let http = UnsupportedHttpClient;
        let store = NoopTokenStore;
        let client = GoogleDriveClient::new(&http, &store, cfg);
        f(&client, &http, &store)
    }
}

#[cfg(windows)]
type PlatformHttpClient = ash_sync::WinHttpClient;
#[cfg(windows)]
type PlatformTokenStore = ash_sync::WindowsDpapiTokenStore;

#[cfg(target_os = "android")]
type PlatformHttpClient = AndroidBridgeHttpClient;
#[cfg(target_os = "android")]
type PlatformTokenStore = AndroidKeySealerTokenStore;

#[cfg(all(not(windows), not(target_os = "android")))]
type PlatformHttpClient = UnsupportedHttpClient;
#[cfg(all(not(windows), not(target_os = "android")))]
type PlatformTokenStore = NoopTokenStore;

fn check_sync_write_preconditions(db_manager: &DbManager, now_ms: i64) -> Result<u64, String> {
    db_manager.check_ready()?;
    if db_manager.has_unexpired_active_exam_readonly(now_ms)? {
        return Err("exam_active".into());
    }
    Ok(db_manager.store_generation())
}

#[tauri::command]
pub async fn sync_get_status(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncDeviceStatusDto, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();

    // Pure read-only status query (`5.4`, `9.1`, `AC-4`): zero DB writes even if singleton is absent!
    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| {
            with_drive_client(&app, &layout, |client, _, _| {
                client.get_sync_status(conn).map_err(|e| e.to_string())
            })
        })
    })
    .await
    .map_err(|e| format!("join sync_get_status failed: {e}"))?
}

#[tauri::command]
pub async fn sync_export_local_zip(
    webview: tauri::Webview,
    state: State<'_, AppState>,
    dest_path: Option<String>,
) -> Result<Option<LocalSyncExportResult>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    {
        let db_check = Arc::clone(&db_manager);
        tokio::task::spawn_blocking(move || check_sync_write_preconditions(&db_check, now_ms))
            .await
            .map_err(|e| format!("join sync_export_local_zip gate failed: {e}"))??;
    }

    #[cfg(target_os = "android")]
    {
        let _ = dest_path;
        let staged_zip = layout
            .tmp_dir
            .join(format!("ash_sync_export_{}.zip", uuid::Uuid::new_v4()));
        let mut guard =
            ScopedDirFileCleanupGuard::new(&staged_zip.display().to_string(), &layout.tmp_dir);
        let export_path = staged_zip.clone();

        let mut export_res = tokio::task::spawn_blocking(move || {
            db_manager.with_conn_mut(|conn| {
                export_sync_zip(conn, &layout, &export_path, now_ms).map_err(|e| e.to_string())
            })
        })
        .await
        .map_err(|e| format!("join sync_export_local_zip failed: {e}"))??;

        let saf_res = match ash_android_bridge::export_zip_to_saf(
            &webview,
            &staged_zip.display().to_string(),
            "ash_sync_v1.zip",
            "sync_export",
        )
        .await
        {
            Ok(r) => r,
            Err(err) => {
                let msg = err.to_string();
                if msg.contains("hủy") {
                    drop(guard);
                    return Ok(None);
                }
                return Err(msg);
            }
        };
        guard.disarm();
        let _ = std::fs::remove_file(&staged_zip);
        export_res.archive_bytes = saf_res.byte_length;
        return Ok(Some(export_res));
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = webview;
        let target = match dest_path {
            Some(raw) => super::validate_output_file_path(&raw, Some(&state.storage_layout.root))?,
            None => {
                #[cfg(windows)]
                {
                    let picked = tokio::task::spawn_blocking(|| {
                        crate::platform::win_dialog::pick_zip_save_dialog("ash_sync_v1.zip")
                    })
                    .await
                    .map_err(|e| format!("join pick_zip_save_dialog failed: {e}"))??;
                    let Some(picked) = picked else {
                        return Ok(None);
                    };
                    super::validate_output_file_path(&picked.display().to_string(), None)?
                }
                #[cfg(not(windows))]
                {
                    return Err("Chưa hỗ trợ hộp thoại lưu tệp trên nền tảng này".into());
                }
            }
        };

        let res = tokio::task::spawn_blocking(move || {
            db_manager.with_conn_mut(|conn| {
                export_sync_zip(conn, &layout, &target, now_ms).map_err(|e| e.to_string())
            })
        })
        .await
        .map_err(|e| format!("join sync_export_local_zip failed: {e}"))??;
        Ok(Some(res))
    }
}

#[tauri::command]
pub async fn sync_import_local_zip(
    webview: tauri::Webview,
    state: State<'_, AppState>,
    zip_path: Option<String>,
) -> Result<Option<SyncApplyReport>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    let gen_before = {
        let db_check = Arc::clone(&db_manager);
        tokio::task::spawn_blocking(move || check_sync_write_preconditions(&db_check, now_ms))
            .await
            .map_err(|e| format!("join sync_import_local_zip gate failed: {e}"))??
    };

    #[cfg(target_os = "android")]
    let (_cleanup_guard, target_zip) = {
        let _ = zip_path;
        let picked = match ash_android_bridge::pick_and_import_zip(&webview, "sync_import").await {
            Ok(p) => p,
            Err(err) => {
                let msg = err.to_string();
                if msg.contains("hủy") {
                    return Ok(None);
                }
                return Err(msg);
            }
        };
        let guard = ScopedDirFileCleanupGuard::new(&picked.dest_path, &layout.tmp_dir);
        let validated = super::validate_input_file_path(&picked.dest_path, Some(&layout.tmp_dir))?;
        (guard, validated)
    };

    #[cfg(not(target_os = "android"))]
    let (_cleanup_guard, target_zip) = {
        let _ = webview;
        let path = match zip_path {
            Some(raw) => super::validate_input_file_path(&raw, Some(&layout.root))?,
            None => {
                #[cfg(windows)]
                {
                    let picked = tokio::task::spawn_blocking(|| {
                        crate::platform::win_dialog::pick_zip_open_dialog()
                    })
                    .await
                    .map_err(|e| format!("join pick_zip_open_dialog failed: {e}"))??;
                    let Some(picked) = picked else {
                        return Ok(None);
                    };
                    super::validate_input_file_path(&picked.display().to_string(), None)?
                }
                #[cfg(not(windows))]
                {
                    return Err("Chưa hỗ trợ hộp thoại chọn tệp trên nền tảng này".into());
                }
            }
        };
        let unused_guard = ScopedDirFileCleanupGuard::new("", &layout.tmp_dir);
        (unused_guard, path)
    };

    let report = tokio::task::spawn_blocking(move || {
        let _hold = _cleanup_guard;
        let res = db_manager.with_practice(|conn, practice| {
            if db_manager.store_generation() != gen_before {
                return Err("stale_store_generation".into());
            }
            if practice.has_unexpired_exam_readonly(now_ms)
                || ash_core::qbank::has_unexpired_active_exam_readonly(conn, now_ms)
                    .map_err(|e| e.to_string())?
            {
                return Err("exam_active".into());
            }
            import_sync_zip(conn, &layout, &target_zip, now_ms).map_err(|e| e.to_string())
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok::<SyncApplyReport, String>(res)
    })
    .await
    .map_err(|e| format!("join sync_import_local_zip failed: {e}"))??;

    Ok(Some(report))
}

#[cfg(windows)]
#[derive(PartialEq)]
enum LoginPhase { Waiting, Cancelled, Exchanging }

#[cfg(windows)]
static DESKTOP_LOGIN: std::sync::Mutex<Option<(String, LoginPhase)>> = std::sync::Mutex::new(None);

#[tauri::command]
pub fn sync_google_cancel_sign_in(attempt: String) -> Result<bool, String> {
    #[cfg(windows)]
    if let Some((id, phase)) = DESKTOP_LOGIN.lock().map_err(|e| e.to_string())?.as_mut()
        && *id == attempt && *phase == LoginPhase::Waiting
    {
        *phase = LoginPhase::Cancelled;
        return Ok(true);
    }
    let _ = attempt;
    Ok(false)
}

#[tauri::command]
pub async fn sync_google_sign_in(
    webview: tauri::Webview,
    attempt: Option<String>,
    state: State<'_, AppState>,
) -> Result<SyncDeviceStatusDto, String> {
    #[cfg(not(windows))]
    let _ = attempt;
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    let gen_before = {
        let db_check = Arc::clone(&db_manager);
        tokio::task::spawn_blocking(move || check_sync_write_preconditions(&db_check, now_ms))
            .await
            .map_err(|e| format!("join sync_google_sign_in gate failed: {e}"))??
    };

    #[cfg(windows)]
    {
        let _ = webview;
        tokio::task::spawn_blocking(move || {
            let cfg = oauth_build_config();
            let http = ash_sync::WinHttpClient::new();
            let store = ash_sync::WindowsDpapiTokenStore::new(layout.clone());
            {
                let mut active = DESKTOP_LOGIN.lock().map_err(|e| e.to_string())?;
                if active.is_some() { return Err("Đang chờ một lần đăng nhập khác.".into()); }
                *active = Some((attempt.unwrap_or_default(), LoginPhase::Waiting));
            }
            let result = ash_sync::sign_in_desktop_cancelable(&http, &cfg, &store, |exchange| {
                let Ok(mut active) = DESKTOP_LOGIN.lock() else { return false };
                let Some((_, phase)) = active.as_mut() else { return false };
                if *phase != LoginPhase::Waiting { return false; }
                if exchange { *phase = LoginPhase::Exchanging; }
                true
            });
            *DESKTOP_LOGIN.lock().map_err(|e| e.to_string())? = None;
            let token = result.map_err(|e| match e {
                ash_sync::SyncError::OAuthCancelled => "Đã hủy đăng nhập Google.".to_string(),
                other => other.to_string(),
            })?;
            db_manager.with_conn(|conn| {
                if db_manager.store_generation() != gen_before {
                    return Err("stale_store_generation".into());
                }
                ash_core::db::ensure_sync_device_state(conn, now_ms).map_err(|e| e.to_string())?;
                ash_sync::persist_signed_in_device_state(conn, &token, now_ms)
                    .map_err(|e| e.to_string())?;
                let client = GoogleDriveClient::new(&http, &store, cfg);
                client.get_sync_status(conn).map_err(|e| e.to_string())
            })
        })
        .await
        .map_err(|e| format!("join sync_google_sign_in failed: {e}"))?
    }

    #[cfg(target_os = "android")]
    {
        let auth = ash_android_bridge::authorize_drive(&webview, true)
            .await
            .map_err(|e| e.to_string())?;
        tokio::task::spawn_blocking(move || {
            let cfg = oauth_build_config();
            let app = webview.app_handle().clone();
            let http = AndroidBridgeHttpClient::new(app.clone());
            let store = AndroidKeySealerTokenStore::new(app, layout.clone());
            let mut account_email = auth.account_email;
            let mut account_name = None;
            if account_email.is_none()
                && let Ok(info) = fetch_drive_account_info(&http, &auth.access_token)
            {
                account_email = info.email;
                account_name = info.display_name;
            }
            let token = SealedOAuthToken {
                access_token: auth.access_token,
                refresh_token: None,
                expires_at_ms: auth.expires_at_ms,
                scope: if auth.scope.trim().is_empty() {
                    DRIVE_FILE_SCOPE.to_string()
                } else {
                    auth.scope
                },
                account_email,
                account_name,
                updated_ms: now_ms,
            };
            store.save(&token).map_err(|e| e.to_string())?;

            db_manager.with_conn(|conn| {
                if db_manager.store_generation() != gen_before {
                    return Err("stale_store_generation".into());
                }
                ash_core::db::ensure_sync_device_state(conn, now_ms).map_err(|e| e.to_string())?;
                ash_sync::persist_signed_in_device_state(conn, &token, now_ms)
                    .map_err(|e| e.to_string())?;
                let client = GoogleDriveClient::new(&http, &store, cfg);
                client.get_sync_status(conn).map_err(|e| e.to_string())
            })
        })
        .await
        .map_err(|e| format!("join sync_google_sign_in failed: {e}"))?
    }

    #[cfg(all(not(windows), not(target_os = "android")))]
    {
        let _ = (webview, db_manager, layout, now_ms, gen_before);
        Err("Đăng nhập Google Drive chỉ hỗ trợ trên Windows và Android".into())
    }
}

#[tauri::command]
pub async fn sync_google_sign_out(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncDeviceStatusDto, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        let gen_before = check_sync_write_preconditions(&db_manager, now_ms)?;
        with_drive_client(&app, &layout, |_, http, store| {
            ash_sync::revoke_and_delete_sealed_token(http, store).map_err(|e| e.to_string())
        })?;
        db_manager.with_conn(|conn| {
            if db_manager.store_generation() != gen_before {
                // OAuth token was already revoked externally; do not mutate the newly restored DB (5.5).
                return Err(
                    "stale_store_generation: Phiên đăng nhập Google đã được thu hồi ngoài DB nhưng kho dữ liệu đã đổi."
                        .into(),
                );
            }
            ash_core::db::ensure_sync_device_state(conn, now_ms).map_err(|e| e.to_string())?;
            ash_sync::persist_signed_out_device_state(conn, now_ms)
                .map_err(|e| e.to_string())?;
            with_drive_client(&app, &layout, |client, _, _| {
                client.get_sync_status(conn).map_err(|e| e.to_string())
            })
        })
    })
    .await
    .map_err(|e| format!("join sync_google_sign_out failed: {e}"))?
}

#[tauri::command]
pub async fn sync_google_run_now(
    webview: tauri::Webview,
    state: State<'_, AppState>,
) -> Result<SyncRunReport, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        let report = with_drive_client(webview.app_handle(), &layout, |client, http, store| {
            let gen_before = check_sync_write_preconditions(&db_manager, now_ms)?;
            let prepared = db_manager.with_conn_mut(|conn| {
                if db_manager.store_generation() != gen_before {
                    return Err("stale_store_generation".into());
                }
                client
                    .prepare_sync_snapshot(conn, &layout, now_ms)
                    .map_err(|e| e.to_string())
            })?;

            let http_res = run_drive_http_phase(
                &webview,
                &db_manager,
                gen_before,
                http,
                store,
                true,
                now_ms,
                || client.execute_sync_http(&prepared, now_ms),
            );

            match http_res {
                Ok(output) => db_manager.with_conn_mut(|conn| {
                    if db_manager.store_generation() != gen_before {
                        return Err("stale_store_generation".into());
                    }
                    client
                        .commit_sync_results(conn, &layout, &output, now_ms)
                        .map_err(|e| e.to_string())
                }),
                Err(err) => {
                    let _ = db_manager.with_conn(|conn| {
                        if db_manager.store_generation() != gen_before {
                            return Ok::<(), String>(());
                        }
                        let _ = client.record_sync_failure(conn, &err, now_ms);
                        Ok::<(), String>(())
                    });
                    Err(err.to_string())
                }
            }
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok(report)
    })
    .await
    .map_err(|e| format!("join sync_google_run_now failed: {e}"))?
}

#[tauri::command]
pub async fn sync_resume_after_restore(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncDeviceStatusDto, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        let _gen = check_sync_write_preconditions(&db_manager, now_ms)?;
        db_manager.with_conn(|conn| {
            with_drive_client(&app, &layout, |client, _, _| {
                client
                    .resume_after_restore(conn, now_ms)
                    .map_err(|e| e.to_string())?;
                client.get_sync_status(conn).map_err(|e| e.to_string())
            })
        })
    })
    .await
    .map_err(|e| format!("join sync_resume_after_restore failed: {e}"))?
}

#[tauri::command]
pub async fn sync_reset_from_drive(
    webview: tauri::Webview,
    state: State<'_, AppState>,
) -> Result<SyncApplyReport, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        let rep = with_drive_client(webview.app_handle(), &layout, |client, http, store| {
            let gen_before = check_sync_write_preconditions(&db_manager, now_ms)?;
            let prepared = db_manager.with_conn(|conn| {
                if db_manager.store_generation() != gen_before {
                    return Err("stale_store_generation".into());
                }
                client
                    .prepare_reset_snapshot(conn, now_ms)
                    .map_err(|e| e.to_string())
            })?;

            let http_res = run_drive_http_phase(
                &webview,
                &db_manager,
                gen_before,
                http,
                store,
                false,
                now_ms,
                || client.execute_reset_http(&prepared, now_ms),
            );

            match http_res {
                Ok(output) => db_manager.with_conn_mut(|conn| {
                    if db_manager.store_generation() != gen_before {
                        return Err("stale_store_generation".into());
                    }
                    client
                        .commit_reset_results(conn, &layout, &prepared, &output, now_ms)
                        .map_err(|e| e.to_string())
                }),
                Err(err) => {
                    if matches!(err, SyncError::AuthRequired) {
                        let _ = db_manager.with_conn(|conn| {
                            if db_manager.store_generation() != gen_before {
                                return Ok::<(), String>(());
                            }
                            let _ = client.record_sync_failure(conn, &err, now_ms);
                            Ok::<(), String>(())
                        });
                    }
                    Err(err.to_string())
                }
            }
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok(rep)
    })
    .await
    .map_err(|e| format!("join sync_reset_from_drive failed: {e}"))?
}

#[tauri::command]
pub async fn sync_drive_list_books(
    webview: tauri::Webview,
    state: State<'_, AppState>,
) -> Result<Vec<RemoteBookEntry>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        with_drive_client(webview.app_handle(), &layout, |client, http, store| {
            let gen_before = check_sync_write_preconditions(&db_manager, now_ms)?;
            let prepared = db_manager.with_conn(|conn| {
                if db_manager.store_generation() != gen_before {
                    return Err("stale_store_generation".into());
                }
                client
                    .prepare_books_list_in_layout(conn, &layout, now_ms)
                    .map_err(|e| e.to_string())
            })?;
            let output = run_drive_http_phase(
                &webview,
                &db_manager,
                gen_before,
                http,
                store,
                true,
                now_ms,
                || client.execute_list_books_http(&prepared, now_ms),
            )
            .map_err(|e| e.to_string())?;
            db_manager.with_conn(|conn| {
                if db_manager.store_generation() != gen_before {
                    return Err("stale_store_generation".into());
                }
                client
                    .persist_drive_folder_id(conn, &output.root_folder_id, now_ms)
                    .map_err(|e| e.to_string())
            })?;
            Ok(output.entries)
        })
    })
    .await
    .map_err(|e| format!("join sync_drive_list_books failed: {e}"))?
}

#[tauri::command]
pub async fn sync_drive_upload_book(
    webview: tauri::Webview,
    state: State<'_, AppState>,
    book_id: String,
    progress: tauri::ipc::Channel<u8>,
) -> Result<RemoteBookEntry, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        let _writer_lease = db_manager.activity_gate.try_acquire_writer()?;
        with_drive_client(webview.app_handle(), &layout, |client, http, store| {
            let gen_before = check_sync_write_preconditions(&db_manager, now_ms)?;
            let prepared = db_manager.with_conn(|conn| {
                if db_manager.store_generation() != gen_before {
                    return Err("stale_store_generation".into());
                }
                client
                    .prepare_book_upload(conn, &layout, &book_id, now_ms)
                    .map_err(|e| e.to_string())
            })?;
            let output = run_drive_http_phase(
                &webview,
                &db_manager,
                gen_before,
                http,
                store,
                true,
                now_ms,
                || {
                    client.execute_book_upload_with_progress(&prepared, now_ms, |percent| {
                        let _ = progress.send(percent);
                    })
                },
            )
            .map_err(|e| e.to_string())?;
            db_manager.with_conn(|conn| {
                if db_manager.store_generation() != gen_before {
                    return Err("stale_store_generation".into());
                }
                client
                    .commit_book_upload(conn, &prepared, &output, now_ms)
                    .map_err(|e| e.to_string())
            })?;
            Ok(output.entry)
        })
    })
    .await
    .map_err(|e| format!("join sync_drive_upload_book failed: {e}"))?
}

#[tauri::command]
pub async fn sync_drive_download_book(
    webview: tauri::Webview,
    state: State<'_, AppState>,
    drive_file_id: String,
    progress: tauri::ipc::Channel<u8>,
) -> Result<BookImportResult, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let pdf_engine = Arc::clone(&state.pdf_engine);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        let _writer_lease = db_manager.activity_gate.try_acquire_writer()?;
        let imported = with_drive_client(webview.app_handle(), &layout, |client, http, store| {
            let gen_before = check_sync_write_preconditions(&db_manager, now_ms)?;
            db_manager.with_conn(|conn| {
                if db_manager.store_generation() != gen_before {
                    return Err("stale_store_generation".into());
                }
                client
                    .check_books_not_paused(conn, now_ms)
                    .map_err(|e| e.to_string())
            })?;
            let staged = run_drive_http_phase(
                &webview,
                &db_manager,
                gen_before,
                http,
                store,
                true,
                now_ms,
                || {
                    client.execute_download_book_pdf_to_staged_with_progress(
                        &layout,
                        &drive_file_id,
                        now_ms,
                        |percent| {
                            let _ = progress.send(percent);
                        },
                    )
                },
            )
            .map_err(|e| e.to_string())?;
            db_manager.with_conn_mut(|conn| {
                if db_manager.store_generation() != gen_before {
                    return Err("stale_store_generation".into());
                }
                client
                    .commit_downloaded_book_pdf(conn, &layout, &pdf_engine, &staged, now_ms)
                    .map_err(|e| e.to_string())
            })
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok(imported)
    })
    .await
    .map_err(|e| format!("join sync_drive_download_book failed: {e}"))?
}

#[test]
fn android_relogin_after_refresh_failure_clears_auth_error_but_keeps_pause() {
    let conn = ash_core::db::open_in_memory_database().unwrap();
    ash_core::db::ensure_sync_device_state(&conn, 1).unwrap();
    let token = ash_sync::SealedOAuthToken {
        access_token: "mock".into(),
        refresh_token: None,
        expires_at_ms: 3_600_000,
        scope: ash_sync::DRIVE_FILE_SCOPE.into(),
        account_email: None,
        account_name: None,
        updated_ms: 1,
    };
    let status = || {
        conn.query_row(
            "SELECT sync_status, last_error_code FROM sync_device_state WHERE singleton_id = 1",
            [],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?)),
        )
        .unwrap()
    };
    ash_sync::persist_signed_in_device_state(&conn, &token, 1).unwrap();
    assert!(ash_core::db::mark_sync_paused_after_restore(&conn, 2).unwrap());
    mark_android_auth_required(&conn, 3);
    assert_eq!(
        status(),
        ("paused_after_restore".into(), Some("auth_required".into()))
    );
    ash_sync::persist_signed_in_device_state(&conn, &token, 4).unwrap();
    assert_eq!(status(), ("paused_after_restore".into(), None));
}

#[test]
fn android_unseal_only_removes_confirmed_invalid_secrets() {
    use ash_android_bridge::BridgeError;
    let path = tempfile::NamedTempFile::new().unwrap().into_temp_path();
    write_sealed_secret(&path, b"fixture\n").unwrap();
    let original = std::fs::read(&path).unwrap();
    let lost = BridgeError::InvokeFailed("no Activity".into());
    assert!(matches!(
        discard_invalid_secret(&path, &original, lost),
        Err(SyncError::AuthRequired)
    ));
    assert!(std::fs::read(&path).unwrap() == original);
    discard_invalid_secret(&path, &original, BridgeError::InvalidSealedSecret).unwrap();
    assert!(!path.exists());
}

#[test]
fn android_stale_unseal_failure_preserves_new_sign_in() {
    use ash_android_bridge::BridgeError;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("fixture.sealed");
    write_sealed_secret(&path, b"fixture-A").unwrap();

    // A chờ unseal sau khi đọc. B đăng nhập xong trước khi A nhận lỗi.
    let original = std::fs::read(&path).unwrap();
    write_sealed_secret(&path, b"fixture-B").unwrap();
    discard_invalid_secret(&path, &original, BridgeError::InvalidSealedSecret).unwrap();

    assert!(std::fs::read(&path).unwrap() == b"fixture-B");
}

#[cfg(all(test, windows))]
#[test]
fn desktop_cancellation_is_scoped_to_the_waiting_attempt() {
    *DESKTOP_LOGIN.lock().unwrap() = Some(("current".into(), LoginPhase::Waiting));
    assert!(!sync_google_cancel_sign_in("old".into()).unwrap());
    assert!(sync_google_cancel_sign_in("current".into()).unwrap());
    assert!(!sync_google_cancel_sign_in("current".into()).unwrap());
    *DESKTOP_LOGIN.lock().unwrap() = Some(("next".into(), LoginPhase::Exchanging));
    assert!(!sync_google_cancel_sign_in("next".into()).unwrap());
    *DESKTOP_LOGIN.lock().unwrap() = None;
}
