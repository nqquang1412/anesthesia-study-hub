//! Các lệnh Tauri thông tin runtime và tự kiểm tra chẩn đoán (vẽ SVG Arimo, niêm phong bí mật nền tảng).

use crate::commands::spike::AppState;
use ash_core::library::{DEFAULT_TILE_CACHE_MAX_BYTES, MAX_OPEN_DOCUMENTS};
use ash_core::svg::AshSvgRenderer;
use ash_storage::StorageLayout;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fmt::Write as _;
use std::sync::Arc;
use std::time::Instant;
use tauri::State;

const SELF_CHECK_SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120" viewBox="0 0 320 120" role="img" aria-label="Kiểm tra vẽ SVG Arimo">
  <rect x="0" y="0" width="320" height="120" rx="8" fill="#0f2532"/>
  <rect x="8" y="8" width="304" height="10" rx="4" fill="#147d73"/>
  <text x="16" y="54" fill="#f1f5f9" font-family="Arial" font-size="19" font-weight="700">Gây mê hồi sức — GMHS v1</text>
  <text x="16" y="88" fill="#94a3b8" font-family="Arial" font-size="15" font-weight="400">Đường thở khó · EtCO2 35 mmHg</text>
</svg>"##;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpikeRuntimeInfo {
    pub platform: String,
    pub data_root: String,
    pub books_dir: String,
    pub max_cache_bytes: usize,
    pub max_open_docs: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SvgSelfCheckResult {
    pub sha256: String,
    pub width: u32,
    pub height: u32,
    pub png_bytes: usize,
    pub render_ms: f64,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn run_svg_render_self_check(
    layout: &StorageLayout,
    renderer: &AshSvgRenderer,
) -> Result<SvgSelfCheckResult, String> {
    let svg_bytes = SELF_CHECK_SVG.as_bytes();
    let sha256 = sha256_hex(svg_bytes);
    ash_storage::atomic::write_svg_blob(layout, &sha256, svg_bytes).map_err(|e| e.to_string())?;

    let started = Instant::now();
    let rendered = renderer
        .render_svg_to_png(svg_bytes, 1500)
        .map_err(|e| e.to_string())?;
    let render_ms = started.elapsed().as_secs_f64() * 1000.0;

    Ok(SvgSelfCheckResult {
        sha256,
        width: rendered.width,
        height: rendered.height,
        png_bytes: rendered.png_bytes.len(),
        render_ms,
    })
}

#[cfg(windows)]
fn run_windows_dpapi_self_check(layout: &StorageLayout) -> Result<String, String> {
    let alias = format!("ash_slice1_probe_{}", uuid::Uuid::new_v4().simple());
    let secret = b"ash_slice1_dpapi_roundtrip_probe";
    let sealed_path = ash_storage::secrets::write_sealed_secret(layout, &alias, secret)
        .map_err(|e| e.to_string())?;

    let check_res = (|| -> Result<String, String> {
        let envelope = std::fs::read_to_string(&sealed_path)
            .map_err(|e| format!("read sealed DPAPI file failed: {e}"))?;
        if !envelope.starts_with(ash_storage::secrets::DPAPI_ENVELOPE_PREFIX) {
            return Err("DPAPI envelope prefix mismatch".into());
        }
        let unsealed =
            ash_storage::secrets::read_sealed_secret(layout, &alias).map_err(|e| e.to_string())?;
        if unsealed == secret {
            Ok("PASS (Windows DPAPI CRYPTPROTECT_UI_FORBIDDEN round-trip)".into())
        } else {
            Err("Windows DPAPI round-trip mismatch".into())
        }
    })();

    let cleanup_res = ash_storage::secrets::delete_sealed_secret(layout, &alias)
        .map_err(|e| format!("cleanup sealed secret failed: {e}"));

    match (check_res, cleanup_res) {
        (Ok(status), Ok(())) => Ok(status),
        (Ok(_), Err(cleanup_err)) => Err(cleanup_err),
        (Err(err), Ok(())) => Err(err),
        (Err(err), Err(cleanup_err)) => Err(format!("{err}; {cleanup_err}")),
    }
}

#[tauri::command]
pub fn spike_get_runtime_info(state: State<'_, AppState>) -> Result<SpikeRuntimeInfo, String> {
    Ok(SpikeRuntimeInfo {
        platform: state.platform.to_string(),
        data_root: state.storage_layout.root.display().to_string(),
        books_dir: state.storage_layout.library_books_dir.display().to_string(),
        max_cache_bytes: DEFAULT_TILE_CACHE_MAX_BYTES,
        max_open_docs: MAX_OPEN_DOCUMENTS,
    })
}

#[tauri::command]
pub async fn spike_seal_unseal_self_check(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        let alias = "ash_spike_keystore_v1";
        let probe_payload = "ash_slice0_roundtrip_probe";
        let envelope = ash_android_bridge::seal_secret(&app, alias, probe_payload)
            .await
            .map_err(|e| e.to_string())?;
        let unsealed = ash_android_bridge::unseal_secret(&app, alias, &envelope)
            .await
            .map_err(|e| e.to_string())?;
        if unsealed == probe_payload && envelope.starts_with("v1:") {
            Ok("PASS (AES-256-GCM round-trip)".into())
        } else {
            Err("Keystore round-trip mismatch".into())
        }
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok("Chỉ chạy trên Android (Windows dùng DPAPI ở Slice 1)".into())
    }
}

#[tauri::command]
pub async fn svg_render_self_check(
    state: State<'_, AppState>,
) -> Result<SvgSelfCheckResult, String> {
    let layout = state.storage_layout.clone();
    let renderer = Arc::clone(&state.svg_renderer);
    tokio::task::spawn_blocking(move || run_svg_render_self_check(&layout, &renderer))
        .await
        .map_err(|e| format!("join svg_render_self_check failed: {e}"))?
}

#[tauri::command]
pub async fn secret_sealer_self_check(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    #[cfg(windows)]
    {
        let _ = app;
        let layout = state.storage_layout.clone();
        tokio::task::spawn_blocking(move || run_windows_dpapi_self_check(&layout))
            .await
            .map_err(|e| format!("join secret_sealer_self_check failed: {e}"))?
    }

    #[cfg(target_os = "android")]
    {
        let _ = state;
        let alias = "ash_slice1_keystore_v1";
        let secret = "ash_slice1_keystore_roundtrip_probe";
        let envelope = ash_android_bridge::seal_secret(&app, alias, secret)
            .await
            .map_err(|e| e.to_string())?;
        let unsealed = ash_android_bridge::unseal_secret(&app, alias, &envelope)
            .await
            .map_err(|e| e.to_string())?;
        if unsealed == secret && envelope.starts_with("v1:") {
            Ok("PASS (AndroidKeyStore AES-256-GCM round-trip)".into())
        } else {
            Err("AndroidKeyStore round-trip mismatch".into())
        }
    }

    #[cfg(all(not(windows), not(target_os = "android")))]
    {
        let _ = (app, state);
        Err("secret_sealer_self_check is only supported on Windows and Android".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ash_core::svg::AshSvgRenderer;
    use ash_storage::resolve_windows_data_root;

    #[test]
    fn svg_render_self_check_produces_valid_arimo_png_metrics() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

        let res = run_svg_render_self_check(&layout, &renderer)
            .expect("svg render self check must succeed");
        assert_eq!(res.sha256.len(), 64);
        assert!(
            res.sha256
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        );
        assert!(res.width > 0);
        assert!(res.height > 0);
        assert!(res.png_bytes > 0);
        assert!(res.render_ms >= 0.0);
        assert!(
            layout
                .media_svg_dir
                .join(format!("{}.svg", res.sha256))
                .is_file()
        );
    }

    #[cfg(windows)]
    #[test]
    fn windows_dpapi_self_check_round_trips_in_secrets_dir() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();

        let status =
            run_windows_dpapi_self_check(&layout).expect("Windows DPAPI self check must succeed");
        assert_eq!(
            status,
            "PASS (Windows DPAPI CRYPTPROTECT_UI_FORBIDDEN round-trip)"
        );

        let remaining: Vec<_> = std::fs::read_dir(&layout.secrets_dir)
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        assert!(
            remaining.is_empty(),
            "self-check must clean up probe secret"
        );
    }
}
