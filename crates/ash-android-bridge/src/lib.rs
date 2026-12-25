use serde::{Deserialize, Serialize};
#[cfg(target_os = "android")]
use tauri::Manager;
use tauri::{
    AppHandle, Runtime,
    plugin::{Builder, TauriPlugin},
};
use thiserror::Error;

#[cfg(target_os = "android")]
const BRIDGE_PACKAGE: &str = "app.anesthesiastudyhub.bridge";

#[derive(Debug, Error)]
pub enum BridgeError {
    #[error("Android bridge unavailable on this platform")]
    UnsupportedPlatform,
    #[error("Thông tin niêm phong không hợp lệ.")]
    InvalidSealedSecret,
    #[error("plugin invoke failed: {0}")]
    InvokeFailed(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickAndImportResult {
    pub book_id: String,
    pub dest_path: String,
    pub byte_length: u64,
    #[serde(default)]
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedPdfBatchItem {
    pub book_id: String,
    pub dest_path: String,
    pub byte_length: u64,
    #[serde(default)]
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedPdfBatchError {
    #[serde(default)]
    pub display_name: Option<String>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickAndImportPdfsResult {
    #[serde(default)]
    pub items: Vec<PickedPdfBatchItem>,
    #[serde(default)]
    pub errors: Vec<PickedPdfBatchError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickZipResult {
    pub dest_path: String,
    pub byte_length: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickBackupZipResult {
    pub dest_path: String,
    pub byte_length: u64,
    #[serde(default)]
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportZipResult {
    pub byte_length: u64,
    #[serde(default)]
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedImageResult {
    pub dest_path: String,
    pub mime_type: String,
    pub byte_length: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthorizeDriveResult {
    pub access_token: String,
    pub expires_at_ms: i64,
    pub scope: String,
    pub account_email: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleApiHttpHeader {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleApiHttpRequest {
    pub method: String,
    pub url: String,
    pub headers_json: Option<String>,
    pub body_base64: Option<String>,
    pub body_file_path: Option<String>,
    pub body_offset: Option<u64>,
    pub body_length: Option<u32>,
    pub dest_file_path: Option<String>,
    pub max_bytes: Option<u64>,
    #[serde(default, rename = "progressRequestId")]
    pub progress_request_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleApiHttpResponse {
    pub status: u16,
    pub headers: Vec<GoogleApiHttpHeader>,
    pub body_base64: String,
}

#[cfg(target_os = "android")]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PickZipArgs<'a> {
    purpose: &'a str,
}

#[cfg(target_os = "android")]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportZipArgs<'a> {
    source_path: &'a str,
    suggested_filename: &'a str,
    purpose: &'a str,
}

#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PendingSafNoticeResponse {
    #[serde(default)]
    kind: Option<String>,
}

#[cfg(target_os = "android")]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenExternalUrlArgs<'a> {
    url: &'a str,
}

#[cfg(target_os = "android")]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AuthorizeDriveArgs {
    interactive: bool,
}

#[cfg(target_os = "android")]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SealRequest<'a> {
    alias: &'a str,
    plaintext: &'a str,
}

#[cfg(target_os = "android")]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SealResponse {
    envelope: String,
}

#[cfg(target_os = "android")]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UnsealRequest<'a> {
    alias: &'a str,
    envelope: &'a str,
}

#[cfg(target_os = "android")]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UnsealResponse {
    plaintext: String,
}

#[cfg(target_os = "android")]
struct SafBridgeHandle<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[cfg(target_os = "android")]
struct KeySealerHandle<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[cfg(target_os = "android")]
struct MediaCaptureHandle<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[cfg(target_os = "android")]
struct GoogleAuthHandle<R: Runtime> {
    plugin: tauri::plugin::PluginHandle<R>,
    progress_bridge_registered: tauri::async_runtime::Mutex<bool>,
}

pub fn init_saf<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ash-saf-storage")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                let handle = api.register_android_plugin(BRIDGE_PACKAGE, "AshSafStoragePlugin")?;
                app.manage(SafBridgeHandle(handle));
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, api);
            }
            Ok(())
        })
        .build()
}

pub fn init_key_sealer<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ash-key-sealer")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                let handle = api.register_android_plugin(BRIDGE_PACKAGE, "AshKeySealerPlugin")?;
                app.manage(KeySealerHandle(handle));
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, api);
            }
            Ok(())
        })
        .build()
}

pub fn init_media_capture<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ash-media-capture")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                let handle = api.register_android_plugin(BRIDGE_PACKAGE, "AshMediaCapturePlugin")?;
                app.manage(MediaCaptureHandle(handle));
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, api);
            }
            Ok(())
        })
        .build()
}

pub fn init_google_auth<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ash-google-auth")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                let handle = api.register_android_plugin(BRIDGE_PACKAGE, "AshGoogleAuthPlugin")?;
                app.manage(GoogleAuthHandle {
                    plugin: handle,
                    progress_bridge_registered: tauri::async_runtime::Mutex::new(false),
                });
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, api);
            }
            Ok(())
        })
        .build()
}

#[cfg(target_os = "android")]
async fn run_saf_plugin_async<R: Runtime, T: serde::de::DeserializeOwned>(
    webview: &tauri::Webview<R>,
    method: &str,
) -> Result<T, BridgeError> {
    let handle = webview.state::<SafBridgeHandle<R>>();
    handle
        .0
        .run_mobile_plugin_with_webview_async::<T>(webview, method, serde_json::json!({}))
        .await
        .map_err(|e| BridgeError::InvokeFailed(e.to_string()))
}

#[cfg(target_os = "android")]
async fn run_media_capture_async<R: Runtime, T: serde::de::DeserializeOwned>(
    webview: &tauri::Webview<R>,
    method: &str,
) -> Result<T, BridgeError> {
    let handle = webview.state::<MediaCaptureHandle<R>>();
    handle
        .0
        .run_mobile_plugin_with_webview_async::<T>(webview, method, serde_json::json!({}))
        .await
        .map_err(|e| BridgeError::InvokeFailed(e.to_string()))
}

pub async fn pick_and_import_pdf<R: Runtime>(
    webview: &tauri::Webview<R>,
) -> Result<PickAndImportResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        run_saf_plugin_async(webview, "pickAndImportPdf").await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = webview;
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn pick_and_import_pdfs<R: Runtime>(
    webview: &tauri::Webview<R>,
) -> Result<PickAndImportPdfsResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        run_saf_plugin_async(webview, "pickAndImportPdfs").await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = webview;
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn set_system_bar_theme<R: Runtime>(
    app: &AppHandle<R>,
    theme: &str,
) -> Result<(), BridgeError> {
    #[cfg(target_os = "android")]
    {
        app.state::<SafBridgeHandle<R>>()
            .0
            .run_mobile_plugin_async::<serde_json::Value>(
                "setSystemBarTheme",
                serde_json::json!({ "theme": theme }),
            )
            .await
            .map(|_| ())
            .map_err(|e| BridgeError::InvokeFailed(e.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, theme);
        Ok(())
    }
}

pub async fn open_external_url<R: Runtime>(
    app: &AppHandle<R>,
    url: &str,
) -> Result<(), BridgeError> {
    #[cfg(target_os = "android")]
    {
        let handle = app.state::<SafBridgeHandle<R>>();
        handle
            .0
            .run_mobile_plugin_async::<serde_json::Value>(
                "openExternalUrl",
                OpenExternalUrlArgs { url },
            )
            .await
            .map(|_| ())
            .map_err(|e| BridgeError::InvokeFailed(e.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, url);
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn pick_and_import_zip<R: Runtime>(
    webview: &tauri::Webview<R>,
    purpose: &str,
) -> Result<PickZipResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        let handle = webview.state::<SafBridgeHandle<R>>();
        handle
            .0
            .run_mobile_plugin_with_webview_async::<PickZipResult>(
                webview,
                "pickAndImportZip",
                PickZipArgs { purpose },
            )
            .await
            .map_err(|e| BridgeError::InvokeFailed(e.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (webview, purpose);
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn pick_and_import_backup_zip<R: Runtime>(
    webview: &tauri::Webview<R>,
) -> Result<PickBackupZipResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        run_saf_plugin_async(webview, "pickAndImportBackupZip").await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = webview;
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn take_pending_saf_picker_notice<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Option<String>, BridgeError> {
    #[cfg(target_os = "android")]
    {
        let handle = app.state::<SafBridgeHandle<R>>();
        let res = handle
            .0
            .run_mobile_plugin_async::<PendingSafNoticeResponse>(
                "takePendingPickerNotice",
                serde_json::json!({}),
            )
            .await
            .map_err(|e| BridgeError::InvokeFailed(e.to_string()))?;
        Ok(res.kind)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(None)
    }
}

pub async fn export_zip_to_saf<R: Runtime>(
    webview: &tauri::Webview<R>,
    source_path: &str,
    suggested_filename: &str,
    purpose: &str,
) -> Result<ExportZipResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        let handle = webview.state::<SafBridgeHandle<R>>();
        handle
            .0
            .run_mobile_plugin_with_webview_async::<ExportZipResult>(
                webview,
                "exportZipToSaf",
                ExportZipArgs {
                    source_path,
                    suggested_filename,
                    purpose,
                },
            )
            .await
            .map_err(|e| BridgeError::InvokeFailed(e.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (webview, source_path, suggested_filename, purpose);
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn pick_flashcard_image<R: Runtime>(
    webview: &tauri::Webview<R>,
) -> Result<PickedImageResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        run_media_capture_async(webview, "pickImage").await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = webview;
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn capture_flashcard_image<R: Runtime>(
    webview: &tauri::Webview<R>,
) -> Result<PickedImageResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        run_media_capture_async(webview, "captureImage").await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = webview;
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn seal_secret<R: Runtime>(
    app: &AppHandle<R>,
    alias: &str,
    plaintext: &str,
) -> Result<String, BridgeError> {
    #[cfg(target_os = "android")]
    {
        let handle = app.state::<KeySealerHandle<R>>();
        let res = handle
            .0
            .run_mobile_plugin_async::<SealResponse>(
                "sealSecret",
                SealRequest { alias, plaintext },
            )
            .await
            .map_err(|e| BridgeError::InvokeFailed(e.to_string()))?;
        Ok(res.envelope)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, alias, plaintext);
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn unseal_secret<R: Runtime>(
    app: &AppHandle<R>,
    alias: &str,
    envelope: &str,
) -> Result<String, BridgeError> {
    #[cfg(target_os = "android")]
    {
        let handle = app.state::<KeySealerHandle<R>>();
        let res = handle
            .0
            .run_mobile_plugin_async::<UnsealResponse>(
                "unsealSecret",
                UnsealRequest { alias, envelope },
            )
            .await
            .map_err(|e| match e {
                tauri::plugin::mobile::PluginInvokeError::InvokeRejected(ref response)
                    if response.code.as_deref() == Some("SECRET_INVALID") => BridgeError::InvalidSealedSecret,
                _ => BridgeError::InvokeFailed("Chưa thể giải niêm phong.".into()),
            })?;
        Ok(res.plaintext)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, alias, envelope);
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn authorize_drive<R: Runtime>(
    webview: &tauri::Webview<R>,
    interactive: bool,
) -> Result<AuthorizeDriveResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        let handle = webview.state::<GoogleAuthHandle<R>>();
        handle
            .plugin
            .run_mobile_plugin_with_webview_async::<AuthorizeDriveResult>(
                webview,
                "authorizeDrive",
                AuthorizeDriveArgs { interactive },
            )
            .await
            .map_err(|e| BridgeError::InvokeFailed(e.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (webview, interactive);
        Err(BridgeError::UnsupportedPlatform)
    }
}

#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
fn parse_drive_download_progress_payload(
    payload: &str,
    expected_request_id: &str,
) -> Option<(u64, Option<u64>)> {
    let val: serde_json::Value = serde_json::from_str(payload).ok()?;
    let req_id = val.get("requestId").and_then(|v| v.as_str())?;
    if req_id != expected_request_id {
        return None;
    }
    let bytes = val.get("bytes").and_then(|v| v.as_u64())?;
    let total_bytes = val
        .get("totalBytes")
        .and_then(|v| v.as_u64())
        .filter(|&n| n > 0);
    Some((bytes, total_bytes))
}

#[cfg(target_os = "android")]
fn next_progress_request_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static SEQ: AtomicU64 = AtomicU64::new(1);
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("dl-{nanos}-{seq}")
}

#[cfg(target_os = "android")]
struct UnlistenGuard<'a, R: Runtime>(&'a AppHandle<R>, Option<tauri::EventId>);

#[cfg(target_os = "android")]
impl<R: Runtime> Drop for UnlistenGuard<'_, R> {
    fn drop(&mut self) {
        if let Some(id) = self.1.take() {
            use tauri::Listener as _;
            self.0.unlisten(id);
        }
    }
}

#[cfg(target_os = "android")]
async fn ensure_drive_download_progress_bridge<R: Runtime>(app: &AppHandle<R>) {
    use tauri::Emitter as _;

    let handle = app.state::<GoogleAuthHandle<R>>();
    let mut registered = handle.progress_bridge_registered.lock().await;
    if *registered {
        return;
    }
    let app_for_emit = app.clone();
    let channel = tauri::ipc::Channel::<serde_json::Value>::new(move |body| {
        if let tauri::ipc::InvokeResponseBody::Json(raw_json) = body
            && let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw_json)
        {
            let _ = app_for_emit.emit("driveDownloadProgress", val);
        }
        Ok(())
    });
    if handle
        .plugin
        .run_mobile_plugin_async::<serde_json::Value>(
            "registerListener",
            serde_json::json!({
                "event": "driveDownloadProgress",
                "handler": channel,
            }),
        )
        .await
        .is_ok()
    {
        *registered = true;
    }
}

pub async fn google_api_request<R: Runtime>(
    app: &AppHandle<R>,
    request: GoogleApiHttpRequest,
) -> Result<GoogleApiHttpResponse, BridgeError> {
    #[cfg(target_os = "android")]
    {
        let handle = app.state::<GoogleAuthHandle<R>>();
        handle
            .plugin
            .run_mobile_plugin_async::<GoogleApiHttpResponse>("googleApiRequest", request)
            .await
            .map_err(|e| BridgeError::InvokeFailed(e.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, request);
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn google_api_request_with_progress<R: Runtime, F>(
    app: &AppHandle<R>,
    #[cfg_attr(not(target_os = "android"), allow(unused_mut))] mut request: GoogleApiHttpRequest,
    mut on_progress: F,
) -> Result<GoogleApiHttpResponse, BridgeError>
where
    F: FnMut(u64, Option<u64>),
{
    #[cfg(target_os = "android")]
    {
        use std::future::Future as _;
        use std::task::Poll;
        use tauri::Listener as _;

        ensure_drive_download_progress_bridge(app).await;

        let req_id = match request
            .progress_request_id
            .take()
            .filter(|s| !s.trim().is_empty())
        {
            Some(id) => id,
            None => next_progress_request_id(),
        };
        request.progress_request_id = Some(req_id.clone());

        let (tx, mut rx) = tauri::async_runtime::channel::<(u64, Option<u64>)>(256);
        let req_id_match = req_id;
        let listener_id = app.listen("driveDownloadProgress", move |event| {
            if let Some((bytes, total_bytes)) =
                parse_drive_download_progress_payload(event.payload(), &req_id_match)
            {
                let _ = tx.try_send((bytes, total_bytes));
            }
        });
        let _unlisten_guard = UnlistenGuard(app, Some(listener_id));

        let handle = app.state::<GoogleAuthHandle<R>>();
        let mut req_fut = std::pin::pin!(
            handle
                .plugin
                .run_mobile_plugin_async::<GoogleApiHttpResponse>("googleApiRequest", request)
        );

        enum Step<T> {
            Progress(Option<(u64, Option<u64>)>),
            Done(T),
        }

        let response = loop {
            let step = std::future::poll_fn(|cx| {
                if let Poll::Ready(item) = rx.poll_recv(cx)
                    && item.is_some()
                {
                    return Poll::Ready(Step::Progress(item));
                }
                if let Poll::Ready(res) = req_fut.as_mut().poll(cx) {
                    return Poll::Ready(Step::Done(res));
                }
                Poll::Pending
            })
            .await;

            match step {
                Step::Progress(Some((bytes, total_bytes))) => {
                    on_progress(bytes, total_bytes);
                }
                Step::Progress(None) => {}
                Step::Done(res) => {
                    while let Ok((bytes, total_bytes)) = rx.try_recv() {
                        on_progress(bytes, total_bytes);
                    }
                    break res;
                }
            }
        };

        response.map_err(|e| BridgeError::InvokeFailed(e.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, request, &mut on_progress);
        Err(BridgeError::UnsupportedPlatform)
    }
}

#[cfg(test)]
mod tests {
    use super::{ExportZipResult, PendingSafNoticeResponse, parse_drive_download_progress_payload};

    #[test]
    fn pending_saf_notice_response_deserializes_with_and_without_kind() {
        let with_kind: PendingSafNoticeResponse =
            serde_json::from_str(r#"{"kind":"backup_restore"}"#).unwrap();
        assert_eq!(
            with_kind,
            PendingSafNoticeResponse {
                kind: Some("backup_restore".to_string()),
            }
        );

        let empty: PendingSafNoticeResponse = serde_json::from_str(r#"{}"#).unwrap();
        assert_eq!(empty, PendingSafNoticeResponse { kind: None });

        let null_kind: PendingSafNoticeResponse = serde_json::from_str(r#"{"kind":null}"#).unwrap();
        assert_eq!(null_kind, PendingSafNoticeResponse { kind: None });
    }

    #[test]
    fn export_zip_result_deserializes_with_and_without_display_name() {
        let with_name: ExportZipResult =
            serde_json::from_str(r#"{"byteLength":65536,"displayName":"gmhs_backup_custom.zip"}"#)
                .expect("with displayName must deserialize");
        assert_eq!(
            with_name,
            ExportZipResult {
                byte_length: 65_536,
                display_name: Some("gmhs_backup_custom.zip".to_string()),
            }
        );

        let without_name: ExportZipResult =
            serde_json::from_str(r#"{"byteLength":4096}"#)
                .expect("without displayName must stay backwards-compatible");
        assert_eq!(
            without_name,
            ExportZipResult {
                byte_length: 4_096,
                display_name: None,
            }
        );

        let null_name: ExportZipResult =
            serde_json::from_str(r#"{"byteLength":1024,"displayName":null}"#)
                .expect("null displayName must deserialize to None");
        assert_eq!(
            null_name,
            ExportZipResult {
                byte_length: 1_024,
                display_name: None,
            }
        );
    }

    #[test]
    fn parses_drive_download_progress_payload_scoped_to_request_id() {
        assert_eq!(
            parse_drive_download_progress_payload(
                r#"{"requestId":"req-1","bytes":524288,"totalBytes":1048576}"#,
                "req-1"
            ),
            Some((524_288, Some(1_048_576)))
        );
        assert_eq!(
            parse_drive_download_progress_payload(
                r#"{"requestId":"req-1","bytes":1024}"#,
                "req-1"
            ),
            Some((1024, None))
        );
        assert_eq!(
            parse_drive_download_progress_payload(
                r#"{"requestId":"req-1","bytes":1024,"totalBytes":0}"#,
                "req-1"
            ),
            Some((1024, None))
        );
        assert_eq!(
            parse_drive_download_progress_payload(
                r#"{"requestId":"req-other","bytes":1024,"totalBytes":2048}"#,
                "req-1"
            ),
            None
        );
        assert_eq!(
            parse_drive_download_progress_payload("not-json", "req-1"),
            None
        );
    }
}
