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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickZipResult {
    pub dest_path: String,
    pub byte_length: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedImageResult {
    pub dest_path: String,
    pub mime_type: String,
    pub byte_length: u64,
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
