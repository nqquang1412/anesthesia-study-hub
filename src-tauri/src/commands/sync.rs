use std::sync::Arc;

use ash_core::library::BookImportResult;
use ash_sync::{
    DEFAULT_DRIVE_FOLDER_NAME, GoogleDriveClient, LocalSyncExportResult, OAuthBuildConfig,
    RemoteBookEntry, SyncApplyReport, SyncDeviceStatusDto, SyncRunReport, export_sync_zip,
    import_sync_zip,
};
#[cfg(not(windows))]
use ash_sync::OAuthTokenStore;
use tauri::State;
#[cfg(target_os = "android")]
use {
    ash_storage::StorageLayout,
    ash_sync::{
        DRIVE_FILE_SCOPE, HttpBody, HttpRequest, HttpResponse, OAUTH_SECRET_ALIAS,
        SealedOAuthToken, SyncError, SyncHttpClient, fetch_drive_account_info,
        validate_google_https_url,
    },
    base64::Engine as _,
    base64::engine::general_purpose::STANDARD as BASE64_STANDARD,
    rusqlite::{Connection, params},
    std::fs,
    std::path::Path,
};

use crate::commands::ScopedDirFileCleanupGuard;
use crate::commands::library::refresh_knowledge_index;
use crate::commands::spike::AppState;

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
            Err(_) => {
                // Missing Keystore key (e.g. restored backup across installs): force clean re-auth.
                let _ = fs::remove_file(&path);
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
        ash_storage::atomic::atomic_write_bytes(&self.sealed_path(), sealed.as_bytes())?;
        Ok(())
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
    ) -> Result<HttpResponse, SyncError> {
        validate_google_https_url(&request.url)?;
        let header_objects: Vec<serde_json::Value> = request
            .headers
            .iter()
            .map(|(k, v)| serde_json::json!({ "name": k, "value": v }))
            .collect();
        let headers_json = Some(serde_json::to_string(&header_objects)?);

        let (body_base64, body_file_path) = match request.body {
            HttpBody::Empty => (None, None),
            HttpBody::Bytes(bytes) => (Some(BASE64_STANDARD.encode(bytes)), None),
            HttpBody::FilePath(path) => (None, Some(path.display().to_string())),
        };

        let bridge_req = ash_android_bridge::GoogleApiHttpRequest {
            method: request.method.as_str().to_string(),
            url: request.url,
            headers_json,
            body_base64,
            body_file_path,
            dest_file_path,
            max_bytes,
        };

        let resp = tauri::async_runtime::block_on(ash_android_bridge::google_api_request(
            &self.app, bridge_req,
        ))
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
        self.run_bridge_request(request, None, None)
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
        )
    }
}

#[cfg(target_os = "android")]
fn ensure_android_fresh_token(
    app: &tauri::AppHandle,
    http: &AndroidBridgeHttpClient,
    store: &AndroidKeySealerTokenStore,
    conn: &Connection,
    now_ms: i64,
) -> Result<(), SyncError> {
    let existing = store.load()?;
    let needs_silent_refresh = match &existing {
        None => true,
        Some(tok) => tok.expires_at_ms <= now_ms + 60_000 && tok.refresh_token.is_none(),
    };
    if !needs_silent_refresh {
        return Ok(());
    }

    match tauri::async_runtime::block_on(ash_android_bridge::authorize_drive(app, false)) {
        Ok(auth) => {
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
                scope: auth.scope,
                account_email: email.clone(),
                account_name: display_name,
                updated_ms: now_ms,
            };
            store.save(&updated)?;
            Ok(())
        }
        Err(_) => {
            let _ = conn.execute(
                "UPDATE sync_device_state
                 SET sync_status = 'auth_required',
                     last_error_code = 'auth_required',
                     updated_ms = MAX(updated_ms, ?1)
                 WHERE singleton_id = 1",
                params![now_ms],
            );
            Err(SyncError::AuthRequired)
        }
    }
}

#[cfg(all(not(windows), not(target_os = "android")))]
struct UnsupportedHttpClient;

#[cfg(all(not(windows), not(target_os = "android")))]
impl ash_sync::SyncHttpClient for UnsupportedHttpClient {
    fn execute(&self, _request: ash_sync::HttpRequest) -> Result<ash_sync::HttpResponse, ash_sync::SyncError> {
        Err(ash_sync::SyncError::OAuthNotConfigured)
    }

    fn execute_to_file(
        &self,
        _request: ash_sync::HttpRequest,
        _dest_path: &std::path::Path,
        _max_bytes: u64,
    ) -> Result<ash_sync::HttpResponse, ash_sync::SyncError> {
        Err(ash_sync::SyncError::OAuthNotConfigured)
    }
}

#[cfg(all(not(windows), not(target_os = "android")))]
struct NoopTokenStore;

#[cfg(all(not(windows), not(target_os = "android")))]
impl OAuthTokenStore for NoopTokenStore {
    fn load(&self) -> Result<Option<ash_sync::SealedOAuthToken>, ash_sync::SyncError> {
        Ok(None)
    }

    fn save(&self, _token: &ash_sync::SealedOAuthToken) -> Result<(), ash_sync::SyncError> {
        Err(ash_sync::SyncError::OAuthNotConfigured)
    }

    fn delete(&self) -> Result<(), ash_sync::SyncError> {
        Ok(())
    }
}

fn with_drive_client<T, F>(_app: &tauri::AppHandle, layout: &ash_storage::StorageLayout, f: F) -> Result<T, String>
where
    F: FnOnce(&GoogleDriveClient<'_, crate::commands::sync::PlatformHttpClient, crate::commands::sync::PlatformTokenStore>, &PlatformHttpClient, &PlatformTokenStore) -> Result<T, String>,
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

#[tauri::command]
pub async fn sync_get_status(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncDeviceStatusDto, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| {
            ash_core::db::ensure_sync_device_state(conn, now_ms).map_err(|e| e.to_string())?;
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
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    dest_path: Option<String>,
) -> Result<Option<LocalSyncExportResult>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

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
            &app,
            &staged_zip.display().to_string(),
            "ash_sync_v1.zip",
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
        let _ = app;
        let target = match dest_path {
            Some(raw) => super::validate_output_file_path(&raw, Some(&state.storage_layout.root))?,
            None => {
                #[cfg(windows)]
                {
                    let Some(picked) = crate::platform::win_dialog::pick_zip_save_dialog("ash_sync_v1.zip")? else {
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
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    zip_path: Option<String>,
) -> Result<Option<SyncApplyReport>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    #[cfg(target_os = "android")]
    let (_cleanup_guard, target_zip) = {
        let _ = zip_path;
        let picked = match ash_android_bridge::pick_and_import_zip(&app).await {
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
        let _ = app;
        let path = match zip_path {
            Some(raw) => super::validate_input_file_path(&raw, Some(&layout.root))?,
            None => {
                #[cfg(windows)]
                {
                    let Some(picked) = crate::platform::win_dialog::pick_zip_open_dialog()? else {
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
        let res = db_manager.with_conn_mut(|conn| {
            import_sync_zip(conn, &layout, &target_zip, now_ms).map_err(|e| e.to_string())
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok::<SyncApplyReport, String>(res)
    })
    .await
    .map_err(|e| format!("join sync_import_local_zip failed: {e}"))??;

    Ok(Some(report))
}

#[tauri::command]
pub async fn sync_google_sign_in(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncDeviceStatusDto, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    #[cfg(windows)]
    {
        let _ = app;
        tokio::task::spawn_blocking(move || {
            let cfg = oauth_build_config();
            let http = ash_sync::WinHttpClient::new();
            let store = ash_sync::WindowsDpapiTokenStore::new(layout.clone());
            db_manager.with_conn(|conn| {
                ash_core::db::ensure_sync_device_state(conn, now_ms).map_err(|e| e.to_string())?;
                ash_sync::sign_in_desktop_loopback(&http, &cfg, &store, conn, now_ms)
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
        let auth = ash_android_bridge::authorize_drive(&app, true)
            .await
            .map_err(|e| e.to_string())?;
        tokio::task::spawn_blocking(move || {
            let cfg = oauth_build_config();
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
                account_email: account_email.clone(),
                account_name: account_name.clone(),
                updated_ms: now_ms,
            };
            store.save(&token).map_err(|e| e.to_string())?;

            let label = account_email.or(account_name);
            db_manager.with_conn(|conn| {
                ash_core::db::ensure_sync_device_state(conn, now_ms).map_err(|e| e.to_string())?;
                conn.execute(
                    "UPDATE sync_device_state
                     SET sync_status = CASE
                             WHEN sync_status = 'paused_after_restore' THEN 'paused_after_restore'
                             ELSE 'ready'
                         END,
                         account_label = COALESCE(?1, account_label),
                         last_error_code = NULL,
                         updated_ms = MAX(updated_ms, ?2)
                     WHERE singleton_id = 1",
                    params![label, now_ms],
                )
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
        let _ = (app, db_manager, layout, now_ms);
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
        db_manager.with_conn(|conn| {
            ash_core::db::ensure_sync_device_state(conn, now_ms).map_err(|e| e.to_string())?;
            with_drive_client(&app, &layout, |client, http, store| {
                ash_sync::sign_out(http, store, conn, now_ms).map_err(|e| e.to_string())?;
                client.get_sync_status(conn).map_err(|e| e.to_string())
            })
        })
    })
    .await
    .map_err(|e| format!("join sync_google_sign_out failed: {e}"))?
}

#[tauri::command]
pub async fn sync_google_run_now(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncRunReport, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        let report = db_manager.with_conn_mut(|conn| {
            ash_core::db::ensure_sync_device_state(conn, now_ms).map_err(|e| e.to_string())?;
            with_drive_client(&app, &layout, |client, _http, _store| {
                #[cfg(target_os = "android")]
                {
                    let status_raw: String = conn
                        .query_row(
                            "SELECT sync_status FROM sync_device_state WHERE singleton_id = 1",
                            [],
                            |r| r.get(0),
                        )
                        .unwrap_or_else(|_| "disabled".to_string());
                    if status_raw == "paused_after_restore" {
                        return Err(SyncError::PausedAfterRestore.to_string());
                    }
                    ensure_android_fresh_token(&app, _http, _store, conn, now_ms)
                        .map_err(|e| e.to_string())?;
                }
                client
                    .sync_now(conn, &layout, now_ms)
                    .map_err(|e| e.to_string())
            })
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
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncApplyReport, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        let rep = db_manager.with_conn_mut(|conn| {
            with_drive_client(&app, &layout, |client, _http, _store| {
                #[cfg(target_os = "android")]
                ensure_android_fresh_token(&app, _http, _store, conn, now_ms)
                    .map_err(|e| e.to_string())?;
                client
                    .reset_from_drive(conn, &layout, now_ms)
                    .map_err(|e| e.to_string())
            })
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok(rep)
    })
    .await
    .map_err(|e| format!("join sync_reset_from_drive failed: {e}"))?
}

#[tauri::command]
pub async fn sync_drive_list_books(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<RemoteBookEntry>, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| {
            with_drive_client(&app, &layout, |client, _http, _store| {
                #[cfg(target_os = "android")]
                ensure_android_fresh_token(&app, _http, _store, conn, now_ms)
                    .map_err(|e| e.to_string())?;
                client
                    .list_remote_books(conn, now_ms)
                    .map_err(|e| e.to_string())
            })
        })
    })
    .await
    .map_err(|e| format!("join sync_drive_list_books failed: {e}"))?
}

#[tauri::command]
pub async fn sync_drive_upload_book(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    book_id: String,
) -> Result<RemoteBookEntry, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        db_manager.with_conn(|conn| {
            with_drive_client(&app, &layout, |client, _http, _store| {
                #[cfg(target_os = "android")]
                ensure_android_fresh_token(&app, _http, _store, conn, now_ms)
                    .map_err(|e| e.to_string())?;
                client
                    .upload_book_pdf(conn, &layout, &book_id, now_ms)
                    .map_err(|e| e.to_string())
            })
        })
    })
    .await
    .map_err(|e| format!("join sync_drive_upload_book failed: {e}"))?
}

#[tauri::command]
pub async fn sync_drive_download_book(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    drive_file_id: String,
) -> Result<BookImportResult, String> {
    let db_manager = Arc::clone(&state.db_manager);
    let pdf_engine = Arc::clone(&state.pdf_engine);
    let knowledge_index = Arc::clone(&state.knowledge_index);
    let knowledge_refresh_lock = Arc::clone(&state.knowledge_refresh_lock);
    let layout = state.storage_layout.clone();
    let now_ms = super::current_epoch_ms()?;

    tokio::task::spawn_blocking(move || {
        let imported = db_manager.with_conn_mut(|conn| {
            with_drive_client(&app, &layout, |client, _http, _store| {
                #[cfg(target_os = "android")]
                ensure_android_fresh_token(&app, _http, _store, conn, now_ms)
                    .map_err(|e| e.to_string())?;
                client
                    .download_book_pdf(conn, &layout, &pdf_engine, &drive_file_id, now_ms)
                    .map_err(|e| e.to_string())
            })
        })?;
        refresh_knowledge_index(&db_manager, &knowledge_index, &knowledge_refresh_lock)?;
        Ok(imported)
    })
    .await
    .map_err(|e| format!("join sync_drive_download_book failed: {e}"))?
}
