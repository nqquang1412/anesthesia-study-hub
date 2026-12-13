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
pub struct ExportZipResult {
    pub byte_length: u64,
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
struct ExportZipArgs<'a> {
    source_path: &'a str,
    suggested_filename: &'a str,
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
struct GoogleAuthHandle<R: Runtime>(tauri::plugin::PluginHandle<R>);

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
                app.manage(GoogleAuthHandle(handle));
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
    app: &AppHandle<R>,
    method: &str,
) -> Result<T, BridgeError> {
    let handle = app.state::<SafBridgeHandle<R>>();
    handle
        .0
        .run_mobile_plugin_async::<T>(method, serde_json::json!({}))
        .await
        .map_err(|e| BridgeError::InvokeFailed(e.to_string()))
}

#[cfg(target_os = "android")]
async fn run_media_capture_async<R: Runtime, T: serde::de::DeserializeOwned>(
    app: &AppHandle<R>,
    method: &str,
) -> Result<T, BridgeError> {
    let handle = app.state::<MediaCaptureHandle<R>>();
    handle
        .0
        .run_mobile_plugin_async::<T>(method, serde_json::json!({}))
        .await
        .map_err(|e| BridgeError::InvokeFailed(e.to_string()))
}

pub async fn pick_and_import_pdf<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<PickAndImportResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        run_saf_plugin_async(app, "pickAndImportPdf").await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn pick_and_import_pdfs<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<PickAndImportPdfsResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        run_saf_plugin_async(app, "pickAndImportPdfs").await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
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
    app: &AppHandle<R>,
) -> Result<PickZipResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        run_saf_plugin_async(app, "pickAndImportZip").await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn export_zip_to_saf<R: Runtime>(
    app: &AppHandle<R>,
    source_path: &str,
    suggested_filename: &str,
) -> Result<ExportZipResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        let handle = app.state::<SafBridgeHandle<R>>();
        handle
            .0
            .run_mobile_plugin_async::<ExportZipResult>(
                "exportZipToSaf",
                ExportZipArgs {
                    source_path,
                    suggested_filename,
                },
            )
            .await
            .map_err(|e| BridgeError::InvokeFailed(e.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, source_path, suggested_filename);
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn pick_flashcard_image<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<PickedImageResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        run_media_capture_async(app, "pickImage").await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn capture_flashcard_image<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<PickedImageResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        run_media_capture_async(app, "captureImage").await
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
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
            .map_err(|e| BridgeError::InvokeFailed(e.to_string()))?;
        Ok(res.plaintext)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, alias, envelope);
        Err(BridgeError::UnsupportedPlatform)
    }
}

pub async fn authorize_drive<R: Runtime>(
    app: &AppHandle<R>,
    interactive: bool,
) -> Result<AuthorizeDriveResult, BridgeError> {
    #[cfg(target_os = "android")]
    {
        let handle = app.state::<GoogleAuthHandle<R>>();
        handle
            .0
            .run_mobile_plugin_async::<AuthorizeDriveResult>(
                "authorizeDrive",
                AuthorizeDriveArgs { interactive },
            )
            .await
            .map_err(|e| BridgeError::InvokeFailed(e.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, interactive);
        Err(BridgeError::UnsupportedPlatform)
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
            .0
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
