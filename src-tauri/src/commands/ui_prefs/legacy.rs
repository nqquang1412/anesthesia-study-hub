//! Chỉ Windows. Mỗi gốc portable nhập tùy chọn từ hồ sơ WebView2 mặc định một lần.
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use super::{AppState, UiPrefsPatch, WRITE_LOCK, persist, read};

pub(crate) const LABEL: &str = "legacy-prefs";
pub(crate) const WINDOW_TITLE: &str = "ash-legacy-prefs";
const TIMEOUT: Duration = Duration::from_secs(8);

pub(crate) fn allows(label: &str, command: &str) -> bool {
    label != LABEL || command == "ui_prefs_set"
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Migration {
    Done,
    Empty,
    Failed,
}

#[derive(Debug, PartialEq)]
enum Action {
    Skip,
    Empty,
    Export,
    Failed,
}

fn legacy_profile(local_data: &Path, identifier: &str) -> PathBuf {
    local_data.join(identifier).join("EBWebView")
}

fn decide(root: &Path, profile: impl FnOnce() -> Option<PathBuf>) -> Action {
    let Ok(dto) = read(root) else {
        // GET của main sẽ báo lỗi đọc. Không thay tệp không đọc được.
        return Action::Skip;
    };
    if dto.corrupt || dto.file.prefs.webview2_legacy_migration.is_some() {
        return Action::Skip;
    }
    if !dto.exists
        && crate::platform::corrupt_backup::has_corrupt_backup(root, super::FILE_NAME)
    {
        return Action::Skip;
    }
    let Some(path) = profile() else { return Action::Failed };
    match fs::symlink_metadata(path) {
        Ok(md) if md.is_dir() && !crate::is_symlink_or_reparse(&md) => Action::Export,
        Err(e) if e.kind() == ErrorKind::NotFound => Action::Empty,
        _ => Action::Failed,
    }
}

fn status(migration: Migration) -> UiPrefsPatch {
    UiPrefsPatch { webview2_legacy_migration: Some(migration), ..Default::default() }
}

// Chỉ luồng chờ được ghi tệp. Sau timeout, IPC tới muộn không còn nơi nhận.
pub(super) fn submit(webview: &tauri::Webview, patch: UiPrefsPatch) -> Result<(), String> {
    webview.try_state::<SyncSender<UiPrefsPatch>>()
        .ok_or("Không có lượt di trú")?
        .try_send(patch)
        .map_err(|_| "Lượt di trú đã kết thúc".into())
}

fn receive(rx: Receiver<UiPrefsPatch>, timeout: Duration) -> UiPrefsPatch {
    let Ok(mut patch) = rx.recv_timeout(timeout) else { return status(Migration::Failed) };
    let marker = patch.webview2_legacy_migration.take();
    let expected = if patch == UiPrefsPatch::default() { Migration::Empty } else { Migration::Done };
    if marker != Some(expected) || !patch.valid() || patch.daily_review_goal == Some(None) {
        return status(Migration::Failed);
    }
    patch.webview2_legacy_migration = marker;
    patch
}

fn save_export(root: &Path, export: UiPrefsPatch) -> Result<bool, String> {
    // Đọc lại ngay trước khi ghi. Tệp portable có thể đã xuất hiện trong lúc chờ.
    let mut dto = read(root)?;
    let prefs = &mut dto.file.prefs;
    if prefs.webview2_legacy_migration.is_some() {
        return Ok(false);
    }
    prefs.color_scheme = prefs.color_scheme.take().or(export.color_scheme);
    prefs.surface_mode = prefs.surface_mode.take().or(export.surface_mode);
    prefs.reading_serif = prefs.reading_serif.or(export.reading_serif);
    prefs.daily_review_goal = prefs.daily_review_goal.or(export.daily_review_goal);
    prefs.pdf_reading_tone = prefs.pdf_reading_tone.take().or(export.pdf_reading_tone);
    prefs.osce_view_mode = prefs.osce_view_mode.take().or(export.osce_view_mode);
    prefs.custom_study_presets = prefs.custom_study_presets.take().or(export.custom_study_presets);
    prefs.webview2_legacy_migration = export.webview2_legacy_migration;
    persist(root, &dto)?;
    Ok(export.webview2_legacy_migration == Some(Migration::Failed))
}

fn finish(root: &Path, export: UiPrefsPatch) {
    let Ok(mut order) = WRITE_LOCK.lock() else { return };
    // Nếu chính thao tác ghi lỗi, thử lưu riêng cờ failed. Vẫn phải báo khi ổ đĩa đầy.
    order.migration_failed = save_export(root, export)
        .or_else(|_| save_export(root, status(Migration::Failed)))
        .unwrap_or(true);
}

fn startup_window_theme(startup: Option<super::StartupTheme>) -> tauri::Theme {
    startup.map_or(tauri::Theme::Dark, super::StartupTheme::window_theme)
}

const fn main_browser_accelerator_keys_enabled() -> bool {
    cfg!(debug_assertions)
}

fn open_main(app: &AppHandle, directory: PathBuf) -> tauri::Result<()> {
    let config = crate::main_window_config(app.config()).map_err(std::io::Error::other)?;
    let root = app.state::<AppState>().storage_layout.root.clone();
    let startup = super::startup_theme(&root);
    let font_scale = super::startup_font_scale(&root);
    let mut builder = WebviewWindowBuilder::from_config(app, config)?
        .data_directory(directory)
        .background_color(startup.map_or(super::STARTUP_BG_DARK, super::StartupTheme::background_color))
        .theme(Some(startup_window_theme(startup)))
        .browser_accelerator_keys(main_browser_accelerator_keys_enabled())
        .initialization_script(super::startup_font_scale_script(font_scale))
        .visible(false);
    if let Some(theme) = startup {
        builder = builder.initialization_script(theme.initialization_script());
    }
    let window = builder.build()?;
    crate::platform::window_state::show(window, root, (config.width, config.height))
}

pub(crate) fn start(app: &AppHandle, directory: PathBuf) -> tauri::Result<()> {
    let root = app.state::<AppState>().storage_layout.root.clone();
    let action = decide(&root, || {
        let local = app.path().local_data_dir().ok()?;
        Some(legacy_profile(&local, &app.config().identifier))
    });
    match action {
        Action::Skip => return open_main(app, directory),
        Action::Empty => finish(&root, status(Migration::Empty)),
        Action::Failed => finish(&root, status(Migration::Failed)),
        Action::Export => {
            let main = crate::main_window_config(app.config()).map_err(std::io::Error::other)?;
            let (tx, rx) = mpsc::sync_channel::<UiPrefsPatch>(1);
            app.manage(tx);
            // Cùng origin HTTPS với bản cũ. Không đặt data_directory cho cửa sổ này.
            // Tiêu đề riêng + gắn cờ HWND để single-instance không bao giờ khớp hay hiện cửa sổ di trú.
            let url = WebviewUrl::App("index.html?ashLegacyPrefsExport=1".into());
            let legacy = WebviewWindowBuilder::new(app, LABEL, url)
                .title(WINDOW_TITLE)
                .use_https_scheme(main.use_https_scheme)
                .visible(false)
                .focused(false)
                .skip_taskbar(true)
                .build();
            if let Ok(legacy) = legacy {
                if let Ok(hwnd) = legacy.hwnd() {
                    crate::platform::win_single_instance::mark_ignored_window(hwnd.0);
                }
                let app = app.clone();
                // Không chặn vòng lặp WebView2 trong setup hoặc khi nhận IPC.
                tauri::async_runtime::spawn_blocking(move || {
                    finish(&root, receive(rx, TIMEOUT));
                    // Dựng main trước khi hủy cửa sổ cuối để Tauri không thoát giữa chừng.
                    let result = open_main(&app, directory);
                    if let Ok(hwnd) = legacy.hwnd() {
                        crate::platform::win_single_instance::unmark_ignored_window(hwnd.0);
                    }
                    if legacy.destroy().is_err() {
                        let _ = legacy.close();
                    }
                    if let Err(error) = result {
                        eprintln!("Không thể tạo cửa sổ chính: {error}");
                        app.exit(1);
                    }
                });
                return Ok(());
            }
            finish(&root, status(Migration::Failed));
        }
    }
    open_main(app, directory)
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::{FILE_NAME, WriteOrder, write};
    use serde_json::{Value, json};

    fn export(value: Value) -> UiPrefsPatch {
        let (tx, rx) = mpsc::sync_channel(1);
        tx.send(serde_json::from_value(value).unwrap()).unwrap();
        receive(rx, Duration::ZERO)
    }

    #[test]
    fn profile_follows_tauri_identifier_and_absence_never_creates_it() {
        let tmp = tempfile::tempdir().unwrap();
        let config: tauri::Config = serde_json::from_str(include_str!("../../../tauri.conf.json")).unwrap();
        let profile = legacy_profile(tmp.path(), &config.identifier);
        assert_eq!(profile, tmp.path().join("app.anesthesiastudyhub.rs/EBWebView"));
        assert_ne!(profile, legacy_profile(tmp.path(), "org.example.qa"));
        let check = || decide(tmp.path(), || Some(profile.clone()));
        assert_eq!(check(), Action::Empty);
        assert!(!profile.exists());
        assert_eq!(decide(tmp.path(), || None), Action::Failed);
        fs::create_dir_all(&profile).unwrap();
        assert_eq!(check(), Action::Export);
        for flag in ["done", "empty", "failed"] {
            let data = json!({"version":1, "webview2LegacyMigration":flag});
            fs::write(tmp.path().join(FILE_NAME), data.to_string()).unwrap();
            assert_eq!(decide(tmp.path(), || panic!("đã có cờ")), Action::Skip);
        }
    }

    #[test]
    fn upgrade_imports_only_missing_fields_once_and_retains_marker_on_edit() {
        for existing in [None, Some(json!({"version":1})), Some(json!({
            "version":1, "colorScheme":"dark", "dailyReviewGoal":19, "readingSerif":false,
            "webview2MigrationChecked":true
        }))] {
            let tmp = tempfile::tempdir().unwrap();
            let root = tmp.path();
            let path = root.join(FILE_NAME);
            if let Some(data) = &existing {
                fs::write(&path, data.to_string()).unwrap();
            }
            assert_eq!(decide(root, || Some(root.to_owned())), Action::Export);
            let patch = export(json!({
                "webview2LegacyMigration":"done", "colorScheme":"light", "readingSerif":true,
                "dailyReviewGoal":25, "surfaceMode":"uniform", "answers":[1]
            }));
            assert!(!save_export(root, patch).unwrap());
            let had_values = existing.as_ref().is_some_and(|v| v.get("colorScheme").is_some());
            let expected = json!({
                "version":1, "webview2LegacyMigration":"done", "surfaceMode":"uniform",
                "colorScheme":if had_values {"dark"} else {"light"},
                "readingSerif":!had_values, "dailyReviewGoal":if had_values {19} else {25}
            });
            assert_eq!(serde_json::from_slice::<Value>(&fs::read(path).unwrap()).unwrap(), expected);
            let clear = serde_json::from_value(json!({"dailyReviewGoal":null})).unwrap();
            write(root, clear, None, 1, &mut WriteOrder::default()).unwrap();
            save_export(root, export(json!({"webview2LegacyMigration":"done","dailyReviewGoal":30}))).unwrap();
            let prefs = read(root).unwrap().file.prefs;
            assert_eq!(prefs.daily_review_goal, None);
            assert_eq!(prefs.webview2_legacy_migration, Some(Migration::Done));
        }
    }

    #[test]
    fn empty_and_invalid_exports_do_not_install_defaults_or_overwrite_corrupt_files() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let empty = export(json!({"webview2LegacyMigration":"empty"}));
        assert_eq!(empty, status(Migration::Empty));
        assert!(!save_export(root, empty).unwrap());
        assert_eq!(read(root).unwrap().file.prefs, status(Migration::Empty));
        for data in [
            json!({"webview2LegacyMigration":"done"}),
            json!({"webview2LegacyMigration":"done","colorScheme":"invalid"}),
            json!({"webview2LegacyMigration":"done","dailyReviewGoal":null}),
            json!({"webview2LegacyMigration":"failed","readingSerif":true}),
            json!({"webview2LegacyMigration":"empty","surfaceMode":"uniform"}),
            json!({"dailyReviewGoal":1}),
        ] {
            assert_eq!(export(data), status(Migration::Failed));
        }
        let path = root.join(FILE_NAME);
        fs::write(&path, "{").unwrap();
        assert_eq!(decide(root, || panic!("tệp hỏng")), Action::Skip);
        assert!(save_export(root, status(Migration::Failed)).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "{");
    }

    #[test]
    fn timeout_closes_channel_keeps_existing_values_and_notifies_only_once() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fs::write(root.join(FILE_NAME), r#"{"version":1,"dailyReviewGoal":7}"#).unwrap();
        let (tx, rx) = mpsc::sync_channel(1);
        let timed_out = receive(rx, Duration::ZERO);
        assert_eq!(timed_out, status(Migration::Failed));
        assert!(tx.try_send(status(Migration::Empty)).is_err());
        finish(root, timed_out);
        let mut order = WRITE_LOCK.lock().unwrap();
        let snapshot = order.snapshot(read(root).unwrap());
        assert!(snapshot.migration_failed);
        assert_eq!(snapshot.prefs.file.prefs.daily_review_goal, Some(Some(7)));
        assert_eq!(snapshot.prefs.file.prefs.webview2_legacy_migration, Some(Migration::Failed));
        assert!(!order.snapshot(read(root).unwrap()).migration_failed);
        assert_eq!(decide(root, || panic!("không được thử lại")), Action::Skip);
    }

    #[test]
    fn legacy_window_only_accepts_set_and_main_cannot_change_the_marker() {
        let config: Value = serde_json::from_str(include_str!("../../../tauri.conf.json")).unwrap();
        let capabilities = &config["app"]["security"]["capabilities"];
        assert_eq!(capabilities[0], "default");
        assert_eq!(capabilities[1]["windows"], json!([LABEL]));
        assert_eq!(capabilities[1]["platforms"], json!(["windows"]));
        assert_eq!(capabilities[1]["permissions"], json!([]));
        let default: Value = serde_json::from_str(include_str!("../../../capabilities/default.json")).unwrap();
        assert_eq!(default["windows"], json!(["main"]));
        assert!(allows(LABEL, "ui_prefs_set"));
        for command in ["ui_prefs_get", "ui_prefs_reset", "set_window_title", "sync_google_run_now", "other"] {
            assert!(!allows(LABEL, command));
            assert!(allows("main", command));
        }
        assert_eq!(startup_window_theme(None), tauri::Theme::Dark);
        assert_eq!(startup_window_theme(Some(super::super::StartupTheme::Dark)), tauri::Theme::Dark);
        assert_eq!(startup_window_theme(Some(super::super::StartupTheme::Light)), tauri::Theme::Light);
        assert_eq!(main_browser_accelerator_keys_enabled(), cfg!(debug_assertions));
        assert!(!crate::platform::win_single_instance::matches_app_window_title(
            WINDOW_TITLE,
            "Anesthesia Study Hub"
        ));
        let tmp = tempfile::tempdir().unwrap();
        let mut order = WriteOrder::default();
        assert!(write(tmp.path(), status(Migration::Done), None, 1, &mut order).is_err());
        assert!(!read(tmp.path()).unwrap().exists);
    }

    #[test]
    fn reset_prevents_legacy_migration_from_reimporting_old_prefs_on_next_launch() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("data");
        let legacy_dir = tmp.path().join("legacy").join("EBWebView");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&legacy_dir).unwrap();

        fs::write(root.join(FILE_NAME), b"{corrupt").unwrap();
        let mut order = WriteOrder::default();
        let (dto, changed) = super::super::reset(&root, Some(1), &mut order).unwrap();
        assert!(changed);
        assert!(!dto.corrupt);
        assert_eq!(dto.file.prefs.webview2_legacy_migration, Some(Migration::Empty));
        assert_eq!(decide(&root, || Some(legacy_dir.clone())), Action::Skip);

        // Chỉnh tùy chọn sau khi đặt lại vẫn giữ cờ ngăn di trú lại ở lần mở sau.
        let patch = serde_json::from_value(json!({"colorScheme": "light"})).unwrap();
        write(&root, patch, None, 2, &mut order).unwrap();
        assert_eq!(decide(&root, || Some(legacy_dir.clone())), Action::Skip);

        // Kể cả khi người dùng xóa tay bản .corrupt, cờ trong ui-prefs.json vẫn chặn di trú lại.
        for entry in fs::read_dir(&root).unwrap().flatten() {
            if let Some(name) = entry.file_name().to_str()
                && crate::platform::corrupt_backup::is_corrupt_backup_name(FILE_NAME, name)
            {
                fs::remove_file(entry.path()).unwrap();
            }
        }
        assert_eq!(decide(&root, || Some(legacy_dir.clone())), Action::Skip);

        // Phòng vệ tầng hai: nếu ui-prefs.json vắng mặt nhưng còn bản .corrupt trong data/, vẫn không kéo tùy chọn cũ.
        fs::remove_file(root.join(FILE_NAME)).unwrap();
        let backup = root.join(format!("ui-prefs.json.{}.corrupt", uuid::Uuid::new_v4()));
        fs::write(&backup, b"{old").unwrap();
        assert_eq!(decide(&root, || Some(legacy_dir)), Action::Skip);
    }

    #[test]
    fn reset_and_write_recover_missing_file_with_corrupt_backup_without_reimporting_legacy() {
        // 1) Trường hợp đã đổi tên sang .corrupt nhưng persist lỗi/tắt app, sau đó người dùng bấm Đặt lại lần nữa.
        {
            let tmp = tempfile::tempdir().unwrap();
            let root = tmp.path().join("data");
            let legacy_dir = tmp.path().join("legacy").join("EBWebView");
            fs::create_dir_all(&root).unwrap();
            fs::create_dir_all(&legacy_dir).unwrap();
            let backup = root.join(format!("ui-prefs.json.{}.corrupt", uuid::Uuid::new_v4()));
            fs::write(&backup, b"{corrupt").unwrap();

            let mut order = WriteOrder::default();
            let (dto, changed) = super::super::reset(&root, Some(7), &mut order).unwrap();
            assert!(changed);
            assert_eq!(order.latest(), 7);
            assert!(dto.exists && !dto.corrupt);
            assert_eq!(dto.file.prefs.webview2_legacy_migration, Some(Migration::Empty));

            let patch = serde_json::from_value(json!({"colorScheme": "light"})).unwrap();
            write(&root, patch, None, 8, &mut order).unwrap();
            assert_eq!(decide(&root, || Some(legacy_dir)), Action::Skip);
        }

        // 2) Trường hợp tắt app giữa hai bước rồi người dùng KHÔNG bấm Đặt lại mà lưu tùy chọn ngay.
        {
            let tmp = tempfile::tempdir().unwrap();
            let root = tmp.path().join("data");
            let legacy_dir = tmp.path().join("legacy").join("EBWebView");
            fs::create_dir_all(&root).unwrap();
            fs::create_dir_all(&legacy_dir).unwrap();
            let backup = root.join(format!("ui-prefs.json.{}.corrupt", uuid::Uuid::new_v4()));
            fs::write(&backup, b"{corrupt").unwrap();

            let mut order = WriteOrder::default();
            // Giao diện vẫn không được phép tự gửi cờ di trú.
            assert!(write(&root, status(Migration::Empty), None, 1, &mut order).is_err());

            let patch = serde_json::from_value(json!({"colorScheme": "light"})).unwrap();
            let saved = write(&root, patch, None, 1, &mut order).unwrap();
            assert_eq!(saved.file.prefs.webview2_legacy_migration, Some(Migration::Empty));
            assert_eq!(decide(&root, || Some(legacy_dir)), Action::Skip);
        }
    }
}
