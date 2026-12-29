use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::sync::{LazyLock, Mutex};

use ash_storage::atomic::atomic_write_bytes;
use serde::{Deserialize, Deserializer, Serialize};
use tauri::{Emitter, Manager, State};

use crate::runtime::state::AppState;

#[cfg(windows)]
pub(crate) mod legacy;

const FILE_NAME: &str = "ui-prefs.json";
const VERSION: u8 = 1;
pub(crate) const UI_FONT_SCALE_MIN: u16 = 100;
pub(crate) const UI_FONT_SCALE_MAX: u16 = 200;
pub(crate) const UI_FONT_SCALE_DEFAULT: u16 = 100;
pub(crate) const STARTUP_BG_LIGHT: tauri::window::Color = tauri::window::Color(0xFB, 0xFC, 0xFD, 255);
pub(crate) const STARTUP_BG_DARK: tauri::window::Color = tauri::window::Color(0x10, 0x15, 0x1C, 255);
pub(crate) const STARTUP_SCRIPT_LIGHT: &str = "window.__ASH_STARTUP_THEME__='light';";
pub(crate) const STARTUP_SCRIPT_DARK: &str = "window.__ASH_STARTUP_THEME__='dark';";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum StartupTheme {
    Light,
    Dark,
}

impl StartupTheme {
    pub(crate) const fn background_color(self) -> tauri::window::Color {
        match self {
            Self::Light => STARTUP_BG_LIGHT,
            Self::Dark => STARTUP_BG_DARK,
        }
    }

    pub(crate) const fn initialization_script(self) -> &'static str {
        match self {
            Self::Light => STARTUP_SCRIPT_LIGHT,
            Self::Dark => STARTUP_SCRIPT_DARK,
        }
    }

    #[cfg(any(windows, test))]
    pub(crate) const fn window_theme(self) -> tauri::Theme {
        match self {
            Self::Light => tauri::Theme::Light,
            Self::Dark => tauri::Theme::Dark,
        }
    }
}

pub(crate) fn startup_theme(root: &Path) -> Option<StartupTheme> {
    match read(root) {
        Ok(dto) if !dto.exists => None,
        Ok(dto) if !dto.corrupt && dto.file.prefs.color_scheme.as_deref() == Some("light") => {
            Some(StartupTheme::Light)
        }
        _ => Some(StartupTheme::Dark),
    }
}

#[cfg(any(windows, test))]
pub(crate) fn startup_font_scale(root: &Path) -> u16 {
    match read(root) {
        Ok(dto) if !dto.corrupt => dto
            .file
            .prefs
            .ui_font_scale
            .map_or(UI_FONT_SCALE_DEFAULT, |n| n.clamp(UI_FONT_SCALE_MIN, UI_FONT_SCALE_MAX)),
        _ => UI_FONT_SCALE_DEFAULT,
    }
}

#[cfg(any(windows, test))]
pub(crate) fn startup_font_scale_script(scale: u16) -> String {
    let clamped = scale.clamp(UI_FONT_SCALE_MIN, UI_FONT_SCALE_MAX);
    format!("window.__ASH_STARTUP_FONT_SCALE__={clamped};")
}

// Một gốc dữ liệu cho mỗi tiến trình. Không ghi thứ tự IPC vào ui-prefs.json.
#[derive(Clone, Copy, Default, PartialEq)]
struct WriteOrder {
    revision: u64,
    color_scheme: u64,
    surface_mode: u64,
    reading_serif: u64,
    single_key_shortcuts: u64,
    ui_font_scale: u64,
    daily_review_goal: u64,
    pdf_reading_tone: u64,
    osce_view_mode: u64,
    custom_study_presets: u64,
    #[cfg(windows)]
    migration_failed: bool,
}

impl WriteOrder {
    // Hai thao tác trên các trường khác nhau có thể cùng latest() dù tệp đã đổi.
    // Đánh số snapshot ngay dưới WRITE_LOCK, trước khi trả IPC hoặc phát sự kiện.
    fn snapshot(&mut self, prefs: UiPrefsDto) -> UiPrefsSnapshot {
        self.revision += 1;
        UiPrefsSnapshot {
            revision: self.revision,
            sequence: self.latest(),
            #[cfg(windows)]
            migration_failed: std::mem::take(&mut self.migration_failed),
            prefs,
        }
    }

    fn latest(self) -> u64 {
        self.color_scheme
            .max(self.surface_mode)
            .max(self.reading_serif)
            .max(self.single_key_shortcuts)
            .max(self.ui_font_scale)
            .max(self.daily_review_goal)
            .max(self.pdf_reading_tone)
            .max(self.osce_view_mode)
            .max(self.custom_study_presets)
    }

    fn advance_all(&mut self, sequence: u64) {
        self.color_scheme = self.color_scheme.max(sequence);
        self.surface_mode = self.surface_mode.max(sequence);
        self.reading_serif = self.reading_serif.max(sequence);
        self.single_key_shortcuts = self.single_key_shortcuts.max(sequence);
        self.ui_font_scale = self.ui_font_scale.max(sequence);
        self.daily_review_goal = self.daily_review_goal.max(sequence);
        self.pdf_reading_tone = self.pdf_reading_tone.max(sequence);
        self.osce_view_mode = self.osce_view_mode.max(sequence);
        self.custom_study_presets = self.custom_study_presets.max(sequence);
    }
}

static WRITE_LOCK: LazyLock<Mutex<WriteOrder>> = LazyLock::new(Mutex::default);

// Trường vắng mặt giữ nguyên giá trị. Chỉ dailyReviewGoal nhận null để bỏ mục tiêu.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

fn deserialize_patch_font_scale<'de, D: Deserializer<'de>>(d: D) -> Result<Option<u16>, D::Error> {
    struct Visitor;
    impl serde::de::Visitor<'_> for Visitor {
        type Value = u16;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("an integer UI font scale percentage")
        }
        fn visit_i64<E: serde::de::Error>(self, v: i64) -> Result<u16, E> {
            Ok(v.clamp(i64::from(UI_FONT_SCALE_MIN), i64::from(UI_FONT_SCALE_MAX)) as u16)
        }
        fn visit_u64<E: serde::de::Error>(self, v: u64) -> Result<u16, E> {
            Ok(v.clamp(u64::from(UI_FONT_SCALE_MIN), u64::from(UI_FONT_SCALE_MAX)) as u16)
        }
    }
    d.deserialize_any(Visitor).map(Some)
}

fn sanitize_disk_ui_font_scale(value: &serde_json::Value) -> u16 {
    if let Some(n) = value.as_i64() {
        n.clamp(i64::from(UI_FONT_SCALE_MIN), i64::from(UI_FONT_SCALE_MAX)) as u16
    } else if let Some(n) = value.as_u64() {
        n.clamp(u64::from(UI_FONT_SCALE_MIN), u64::from(UI_FONT_SCALE_MAX)) as u16
    } else {
        UI_FONT_SCALE_DEFAULT
    }
}

// Chỉ nhận cấu hình tạo phiên. Không chuyển nội dung câu hỏi, đáp án hay tiến độ.
#[derive(Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CustomStudyPreset {
    id: String,
    category: String,
    name: String,
    subtitle: String,
    // Giữ tương thích ngược đọc ui-prefs.json v1 có trường badge cũ; không ghi lại khi lưu.
    #[serde(rename = "badge", default, skip_serializing)]
    _badge: Option<String>,
    mode: String,
    pool: String,
    module_external_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    lesson_external_ids: Option<Vec<String>>,
    difficulties: Vec<u8>,
    question_limit: Option<u32>,
    exam_minutes: u16,
    keep_case_order: bool,
    shuffle: bool,
}

impl CustomStudyPreset {
    fn valid(&self) -> bool {
        self.category == "custom"
            && !self.id.trim().is_empty()
            && !self.name.trim().is_empty()
            && matches!(self.mode.as_str(), "tutor" | "exam")
            && matches!(
                self.pool.as_str(),
                "all" | "unanswered" | "dueSrs" | "incorrect" | "flagged" | "mastered"
            )
            && self.difficulties.iter().all(|n| (1..=5).contains(n))
            && self.question_limit != Some(0)
            && (1..=240).contains(&self.exam_minutes)
    }
}

#[derive(Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UiPrefsPatch {
    #[cfg(windows)]
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    webview2_legacy_migration: Option<legacy::Migration>,
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    color_scheme: Option<String>,
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    surface_mode: Option<String>,
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    reading_serif: Option<bool>,
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    single_key_shortcuts: Option<bool>,
    #[serde(deserialize_with = "deserialize_patch_font_scale", skip_serializing_if = "Option::is_none")]
    ui_font_scale: Option<u16>,
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    daily_review_goal: Option<Option<u64>>,
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pdf_reading_tone: Option<String>,
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    osce_view_mode: Option<String>,
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    custom_study_presets: Option<Vec<CustomStudyPreset>>,
}

impl UiPrefsPatch {
    fn valid(&self) -> bool {
        matches!(self.color_scheme.as_deref(), None | Some("light" | "dark"))
            && matches!(self.surface_mode.as_deref(), None | Some("hybrid" | "uniform"))
            && self.ui_font_scale.is_none_or(|n| (UI_FONT_SCALE_MIN..=UI_FONT_SCALE_MAX).contains(&n))
            && self.daily_review_goal.flatten().is_none_or(|n| (1..=9_007_199_254_740_991).contains(&n))
            && matches!(self.pdf_reading_tone.as_deref(), None | Some("original" | "sepia" | "night"))
            && matches!(self.osce_view_mode.as_deref(), None | Some("flow" | "rubric"))
            && self.custom_study_presets.as_ref().is_none_or(|items| items.iter().all(CustomStudyPreset::valid))
    }
}

#[derive(Debug, Deserialize, Serialize)]
struct PrefsFile {
    version: u8,
    #[serde(flatten)]
    prefs: UiPrefsPatch,
}

#[derive(Debug, Serialize)]
pub struct UiPrefsDto {
    exists: bool,
    corrupt: bool,
    #[serde(flatten)]
    file: PrefsFile,
}

#[derive(Serialize)]
pub struct UiPrefsSnapshot {
    revision: u64,
    sequence: u64,
    // Chỉ báo trong lần khởi động gặp lỗi. Cờ trên đĩa vẫn là failed sau khi báo.
    #[cfg(windows)]
    #[serde(rename = "migrationFailed", skip_serializing_if = "std::ops::Not::not")]
    migration_failed: bool,
    #[serde(flatten)]
    prefs: UiPrefsDto,
}

fn read(root: &Path) -> Result<UiPrefsDto, String> {
    let path = root.join(FILE_NAME);
    super::validate_output_file_path(path.to_str().ok_or("invalid prefs path")?, Some(root))?;
    let mut dto = UiPrefsDto {
        exists: false,
        corrupt: false,
        file: PrefsFile {
            version: VERSION,
            prefs: UiPrefsPatch::default(),
        },
    };
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(dto),
        Err(err) => return Err(err.to_string()),
    };
    dto.exists = true;
    let Ok(mut value) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        dto.corrupt = true;
        return Ok(dto);
    };
    if let Some(obj) = value.as_object_mut()
        && let Some(raw_scale) = obj.get_mut("uiFontScale")
    {
        *raw_scale = serde_json::Value::from(sanitize_disk_ui_font_scale(raw_scale));
    }
    match serde_json::from_value::<PrefsFile>(value) {
        Ok(file) if file.version == VERSION
            && file.prefs.valid()
            && file.prefs.daily_review_goal != Some(None) => dto.file = file,
        _ => dto.corrupt = true,
    }
    Ok(dto)
}

fn persist(root: &Path, dto: &UiPrefsDto) -> Result<(), String> {
    #[cfg(windows)]
    if dto.corrupt {
        return Err("Tệp tùy chọn giao diện bị hỏng hoặc không tương thích".into());
    }
    let bytes = serde_json::to_vec(&dto.file).map_err(|e| e.to_string())?;
    atomic_write_bytes(&root.join(FILE_NAME), &bytes).map_err(|e| e.to_string())
}

fn write(
    root: &Path,
    patch: UiPrefsPatch,
    initial: Option<UiPrefsPatch>,
    sequence: u64,
    order: &mut WriteOrder,
) -> Result<UiPrefsDto, String> {
    #[cfg(windows)]
    if patch.webview2_legacy_migration.is_some()
        || initial.as_ref().is_some_and(|p| p.webview2_legacy_migration.is_some())
    {
        return Err("Chỉ cửa sổ di trú được gửi trạng thái di trú".into());
    }
    if !(1..=9_007_199_254_740_991).contains(&sequence)
        || !patch.valid()
        || initial.as_ref().is_some_and(|p| !p.valid() || p.daily_review_goal == Some(None))
    {
        return Err("invalid UI preferences".into());
    }
    let mut dto = read(root)?;
    // GET có thể đã bị một SET từ WebView khác vượt qua. Kiểm tra lại dưới WRITE_LOCK.
    // initial không nâng mốc thứ tự của bất kỳ trường nào, kể cả khi tạo tệp.
    if let Some(seed) = initial.filter(|_| !dto.exists) {
        dto.file.prefs = seed;
    }
    #[cfg(windows)]
    if !dto.exists
        && crate::platform::corrupt_backup::has_corrupt_backup(root, FILE_NAME)
    {
        dto.file.prefs.webview2_legacy_migration = Some(legacy::Migration::Empty);
    }
    let prefs = &mut dto.file.prefs;
    let mut next = *order;
    if patch.color_scheme.is_some() && sequence > order.color_scheme {
        prefs.color_scheme = patch.color_scheme;
        next.color_scheme = sequence;
    }
    if patch.surface_mode.is_some() && sequence > order.surface_mode {
        prefs.surface_mode = patch.surface_mode;
        next.surface_mode = sequence;
    }
    if patch.reading_serif.is_some() && sequence > order.reading_serif {
        prefs.reading_serif = patch.reading_serif;
        next.reading_serif = sequence;
    }
    if patch.single_key_shortcuts.is_some() && sequence > order.single_key_shortcuts {
        prefs.single_key_shortcuts = patch.single_key_shortcuts;
        next.single_key_shortcuts = sequence;
    }
    if patch.ui_font_scale.is_some() && sequence > order.ui_font_scale {
        prefs.ui_font_scale = patch.ui_font_scale;
        next.ui_font_scale = sequence;
    }
    if let Some(goal) = patch.daily_review_goal && sequence > order.daily_review_goal {
        prefs.daily_review_goal = goal.map(Some);
        next.daily_review_goal = sequence;
    }
    if patch.pdf_reading_tone.is_some() && sequence > order.pdf_reading_tone {
        prefs.pdf_reading_tone = patch.pdf_reading_tone;
        next.pdf_reading_tone = sequence;
    }
    if patch.osce_view_mode.is_some() && sequence > order.osce_view_mode {
        prefs.osce_view_mode = patch.osce_view_mode;
        next.osce_view_mode = sequence;
    }
    if patch.custom_study_presets.is_some() && sequence > order.custom_study_presets {
        prefs.custom_study_presets = patch.custom_study_presets;
        next.custom_study_presets = sequence;
    }
    // Di trú thuần (patch rỗng) không được thay cả tệp hỏng vừa xuất hiện.
    if next == *order && dto.exists {
        return Ok(dto);
    }
    persist(root, &dto)?;
    // Chỉ nâng mốc sau khi thay tệp thành công, kể cả khi bỏ mục tiêu.
    *order = next;
    dto.exists = true;
    dto.corrupt = false;
    Ok(dto)
}

fn reset(
    root: &Path,
    sequence: Option<u64>,
    order: &mut WriteOrder,
) -> Result<(UiPrefsDto, bool), String> {
    if let Some(seq) = sequence
        && !(1..=9_007_199_254_740_991).contains(&seq)
    {
        return Err("invalid UI preferences sequence".into());
    }
    let dto = read(root)?;
    #[cfg(windows)]
    let recover_missing = !dto.exists
        && crate::platform::corrupt_backup::has_corrupt_backup(root, FILE_NAME);
    #[cfg(not(windows))]
    let recover_missing = false;
    if !dto.corrupt && !recover_missing {
        return Ok((dto, false));
    }
    if dto.corrupt {
        crate::platform::corrupt_backup::rotate_corrupt_file(
            root,
            FILE_NAME,
            "tùy chọn giao diện",
        )
        .map_err(|err| {
            eprintln!("Không thể đổi tên tệp tùy chọn giao diện hỏng: {}", err.kind());
            "Không thể đặt lại tệp tùy chọn giao diện. Tệp hiện tại được giữ nguyên.".to_string()
        })?;
    }

    #[cfg(windows)]
    let clean = {
        let dto = UiPrefsDto {
            exists: true,
            corrupt: false,
            file: PrefsFile {
                version: VERSION,
                prefs: UiPrefsPatch {
                    webview2_legacy_migration: Some(legacy::Migration::Empty),
                    ..Default::default()
                },
            },
        };
        persist(root, &dto).map_err(|_| {
            "Không thể lưu tệp tùy chọn giao diện mặc định. Bản hỏng đã được giữ lại.".to_string()
        })?;
        dto
    };

    #[cfg(not(windows))]
    let clean = UiPrefsDto {
        exists: false,
        corrupt: false,
        file: PrefsFile {
            version: VERSION,
            prefs: UiPrefsPatch::default(),
        },
    };

    let floor = sequence.unwrap_or_else(|| order.latest().saturating_add(1));
    order.advance_all(floor);
    Ok((clean, true))
}

fn reset_locked(root: &Path, sequence: Option<u64>) -> Result<(UiPrefsSnapshot, bool), String> {
    let mut order = WRITE_LOCK.lock().map_err(|_| "ui prefs lock poisoned")?;
    let (prefs, changed) = reset(root, sequence, &mut order)?;
    Ok((order.snapshot(prefs), changed))
}

#[tauri::command]
pub async fn ui_prefs_reset(
    webview: tauri::Webview,
    state: State<'_, AppState>,
    sequence: Option<u64>,
) -> Result<UiPrefsSnapshot, String> {
    let root = state.storage_layout.root.clone();
    let (snapshot, changed) = tokio::task::spawn_blocking(move || reset_locked(&root, sequence))
        .await
        .map_err(|e| e.to_string())??;
    if changed {
        let _ = webview.app_handle().emit("ui-prefs-changed", &snapshot);
    }
    Ok(snapshot)
}

#[tauri::command]
pub async fn ui_prefs_get(state: State<'_, AppState>) -> Result<UiPrefsSnapshot, String> {
    let root = state.storage_layout.root.clone();
    tokio::task::spawn_blocking(move || {
        let mut order = WRITE_LOCK.lock().map_err(|_| "ui prefs lock poisoned")?;
        Ok(order.snapshot(read(&root)?))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ui_prefs_set(
    webview: tauri::Webview,
    state: State<'_, AppState>,
    patch: UiPrefsPatch,
    initial: Option<UiPrefsPatch>,
    sequence: u64,
) -> Result<Option<UiPrefsSnapshot>, String> {
    #[cfg(windows)]
    if webview.label() == legacy::LABEL {
        // SET cũng là tín hiệu hoàn tất. Không trả dữ liệu hồ sơ mới cho WebView cũ.
        return legacy::submit(&webview, patch).map(|()| None);
    }
    let root = state.storage_layout.root.clone();
    let snapshot = tokio::task::spawn_blocking(move || {
        let mut order = WRITE_LOCK.lock().map_err(|_| "ui prefs lock poisoned")?;
        let prefs = write(&root, patch, initial, sequence, &mut order)?;
        Ok::<_, String>(order.snapshot(prefs))
    })
    .await
    .map_err(|e| e.to_string())??;
    // Phiên gửi SET có thể đã đóng. Phiên đang mở vẫn cần nhận kết quả ghi của nó.
    let _ = webview.app_handle().emit("ui-prefs-changed", &snapshot);
    Ok(Some(snapshot))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn set(root: &Path, value: Value) -> Result<UiPrefsDto, String> {
        let patch = serde_json::from_value(value).map_err(|e| e.to_string())?;
        write(root, patch, None, 1, &mut WriteOrder::default())
    }

    #[test]
    fn single_key_shortcuts_round_trip_v1_and_ignore_stale_writes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let old = set(root, json!({"readingSerif":true})).unwrap();
        assert_eq!(old.file.prefs.single_key_shortcuts, None);
        let mut order = WriteOrder::default();
        let patch = |value| serde_json::from_value(value).unwrap();
        write(root, patch(json!({"singleKeyShortcuts":false})), None, 3, &mut order).unwrap();
        write(root, patch(json!({"singleKeyShortcuts":true,"colorScheme":"dark"})),
            None, 2, &mut order).unwrap();
        assert_eq!(order.latest(), 3);
        assert_eq!(serde_json::to_value(read(root).unwrap().file).unwrap(), json!({
            "version":1, "readingSerif":true, "singleKeyShortcuts":false, "colorScheme":"dark"
        }));
        set(root, json!({"singleKeyShortcuts":true})).unwrap();
        assert_eq!(read(root).unwrap().file.prefs.single_key_shortcuts, Some(true));
    }

    #[cfg(windows)]
    #[test]
    fn windows_preserves_existing_v1_and_round_trips_only_preset_settings() {
        let dir = tempfile::tempdir().unwrap();
        let root = ash_storage::resolve_windows_data_root(dir.path()).unwrap().root;
        let path = root.join(FILE_NAME);
        let old = r#"{"version":1,"colorScheme":"light","dailyReviewGoal":19}"#;
        fs::write(&path, old).unwrap();
        let seed = serde_json::from_value(json!({"colorScheme":"dark"})).unwrap();
        write(&root, UiPrefsPatch::default(), Some(seed), 1, &mut WriteOrder::default()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), old);
        let mut preset = json!({
            "id":"p", "category":"custom", "name":"Mẫu 1", "subtitle":"",
            "mode":"tutor", "pool":"mastered", "moduleExternalIds":[], "lessonExternalIds":["L1"],
            "difficulties":[1,5], "questionLimit":5, "examMinutes":15, "keepCaseOrder":true, "shuffle":false
        });
        let legacy_preset = json!({
            "id":"p", "category":"custom", "name":"Mẫu 1", "subtitle":"", "badge":"5c",
            "mode":"tutor", "pool":"mastered", "moduleExternalIds":[], "lessonExternalIds":["L1"],
            "difficulties":[1,5], "questionLimit":5, "examMinutes":15, "keepCaseOrder":true, "shuffle":false
        });
        set(&root, json!({
            "pdfReadingTone":"sepia", "osceViewMode":"rubric", "customStudyPresets":[legacy_preset]
        })).unwrap();
        let saved = serde_json::to_value(read(&root).unwrap()).unwrap();
        assert_eq!(saved["colorScheme"], "light");
        assert_eq!(saved["dailyReviewGoal"], 19);
        assert_eq!(saved["pdfReadingTone"], "sepia");
        assert_eq!(saved["osceViewMode"], "rubric");
        assert_eq!(saved["customStudyPresets"][0], preset);
        set(&root, json!({"customStudyPresets":[preset]})).unwrap();
        assert_eq!(serde_json::to_value(read(&root).unwrap()).unwrap()["customStudyPresets"][0], preset);
        preset["answers"] = json!([]);
        assert!(set(&root, json!({"customStudyPresets":[preset]})).is_err());
        assert_eq!(saved, serde_json::to_value(read(&root).unwrap()).unwrap());
        set(&root, json!({"customStudyPresets":[]})).unwrap();
        assert_eq!(read(&root).unwrap().file.prefs.custom_study_presets, Some(vec![]));
    }

    #[cfg(windows)]
    #[test]
    fn windows_io_error_is_not_an_empty_profile() {
        let dir = tempfile::tempdir().unwrap();
        let root = ash_storage::resolve_windows_data_root(dir.path()).unwrap().root;
        let path = root.join(FILE_NAME);
        fs::create_dir(&path).unwrap();
        assert!(read(&root).is_err());
        assert!(write(&root, UiPrefsPatch::default(), Some(UiPrefsPatch::default()),
            1, &mut WriteOrder::default()).is_err());
        assert!(path.is_dir());
    }

    #[cfg(windows)]
    #[test]
    fn windows_portable_profiles_keep_independent_preferences() {
        let tmp = tempfile::tempdir().unwrap();
        let mut roots = Vec::new();
        for (name, goal) in [("A", 11), ("B", 23)] {
            let project = tmp.path().join(name);
            fs::create_dir(&project).unwrap();
            let root = ash_storage::resolve_windows_data_root(&project).unwrap().root;
            assert!(!read(&root).unwrap().exists);
            let seed = serde_json::from_value(json!({"dailyReviewGoal": goal})).unwrap();
            write(&root, UiPrefsPatch::default(), Some(seed), 1, &mut WriteOrder::default()).unwrap();
            roots.push(root);
        }
        assert_eq!(read(&roots[0]).unwrap().file.prefs.daily_review_goal, Some(Some(11)));
        assert_eq!(read(&roots[1]).unwrap().file.prefs.daily_review_goal, Some(Some(23)));
    }

    #[test]
    fn missing_file_is_not_created_by_get() {
        let dir = tempfile::tempdir().unwrap();
        let dto = read(dir.path()).unwrap();
        assert_eq!(serde_json::to_value(dto).unwrap(), json!({
            "version": 1, "exists": false, "corrupt": false
        }));
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn patches_merge_and_clear_goal_only_inside_data_root() {
        for resolve in [ash_storage::resolve_android_data_root, ash_storage::resolve_windows_data_root] {
            let dir = tempfile::tempdir().unwrap();
            let root = resolve(dir.path()).unwrap().root;
            let before = fs::read_dir(&root).unwrap().count();
            set(&root, json!({
                "colorScheme": "light", "readingSerif": true,
                "dailyReviewGoal": 9007199254740991_u64, "other": "ignored"
            })).unwrap();
            let saved = set(&root, json!({"surfaceMode":"uniform", "readingSerif":false})).unwrap();
            let loaded = serde_json::to_value(read(&root).unwrap()).unwrap();
            assert_eq!(loaded, serde_json::to_value(saved).unwrap());
            assert_eq!(loaded["dailyReviewGoal"], 9007199254740991_u64);
            set(&root, json!({"dailyReviewGoal":null})).unwrap();
            let file = fs::read(root.join(FILE_NAME)).unwrap();
            assert_eq!(serde_json::from_slice::<Value>(&file).unwrap(), json!({
                "version":1, "colorScheme":"light", "surfaceMode":"uniform", "readingSerif":false
            }));
            assert_eq!(fs::read_dir(&root).unwrap().count(), before + 1);
            assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        }
    }

    #[test]
    fn late_patch_applies_only_fields_without_a_newer_write() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut order = WriteOrder::default();
        let patch = |value| serde_json::from_value(value).unwrap();
        write(root, patch(json!({"colorScheme":"dark","dailyReviewGoal":null})), None, 3, &mut order).unwrap();
        write(root, patch(json!({"readingSerif":true})), None, 2, &mut order).unwrap();
        write(root, patch(json!({
            "colorScheme":"light","readingSerif":false,"surfaceMode":"uniform","dailyReviewGoal":20
        })), None, 1, &mut order).unwrap();
        let file = fs::read(root.join(FILE_NAME)).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&file).unwrap(), json!({
            "version":1, "colorScheme":"dark", "readingSerif":true, "surfaceMode":"uniform"
        }));
        assert_eq!(order.latest(), 3);
    }

    #[test]
    fn snapshot_revision_follows_file_even_when_latest_edit_sequence_is_unchanged() {
        let dir = tempfile::tempdir().unwrap();
        let mut order = WriteOrder::default();
        let patch = |value| serde_json::from_value(value).unwrap();
        let a = write(dir.path(), patch(json!({"colorScheme":"light"})),
            Some(patch(json!({"dailyReviewGoal":20}))), 2, &mut order).unwrap();
        let before = order.snapshot(a);
        let b = write(dir.path(), patch(json!({"dailyReviewGoal":null})), None, 1, &mut order).unwrap();
        let after = order.snapshot(b);
        assert_eq!(before.sequence, after.sequence);
        assert!(before.revision < after.revision);
        assert_eq!(before.prefs.file.prefs.daily_review_goal, Some(Some(20)));
        assert_eq!(after.prefs.file.prefs.daily_review_goal, None);
    }

    #[test]
    fn migration_cannot_restore_a_goal_cleared_by_another_webview() {
        for migrate_first in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path();
            let mut order = WriteOrder::default();
            let seed = || serde_json::from_value(json!({"dailyReviewGoal":20})).unwrap();
            let clear = || serde_json::from_value(json!({"dailyReviewGoal":null})).unwrap();
            // A đã gửi SET(1) rồi Back. GET của B vượt SET và đọc cache 20.
            assert!(!read(root).unwrap().exists);
            if migrate_first {
                write(root, UiPrefsPatch::default(), Some(seed()), 2, &mut order).unwrap();
                assert_eq!(order.latest(), 0);
            }
            let mut saved = write(root, clear(), Some(seed()), 1, &mut order).unwrap();
            if !migrate_first {
                saved = write(root, UiPrefsPatch::default(), Some(seed()), 2, &mut order).unwrap();
            }
            assert_eq!(order.latest(), 1);
            assert!(saved.exists && !saved.corrupt);
            assert_eq!(saved.file.prefs.daily_review_goal, None);
            assert_eq!(read(root).unwrap().file.prefs.daily_review_goal, None);
        }
    }

    #[test]
    fn edits_before_get_seed_only_a_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut order = WriteOrder::default();
        for (sequence, local_goal) in [(1, 20), (2, 7)] {
            let seed = serde_json::from_value(json!({"dailyReviewGoal":local_goal})).unwrap();
            let patch = serde_json::from_value(json!({"readingSerif":true})).unwrap();
            let dto = write(root, patch, Some(seed), sequence, &mut order).unwrap();
            assert_eq!(dto.file.prefs.daily_review_goal, Some(Some(20)));
        }
    }

    #[test]
    fn invalid_patch_cannot_replace_valid_file() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        set(root, json!({"dailyReviewGoal": 1})).unwrap();
        let before = fs::read(root.join(FILE_NAME)).unwrap();
        for bad in [
            json!({"colorScheme":"system"}), json!({"surfaceMode":"dark"}),
            json!({"colorScheme":{"dark":null}}), json!({"surfaceMode":null}),
            json!({"readingSerif":"true"}), json!({"readingSerif":null}),
            json!({"singleKeyShortcuts":"false"}), json!({"singleKeyShortcuts":null}),
            json!({"dailyReviewGoal":0}), json!({"dailyReviewGoal":-1}),
            json!({"dailyReviewGoal":2.5}), json!({"dailyReviewGoal":9007199254740992_u64}),
            json!({"pdfReadingTone":"black"}), json!({"osceViewMode":"invalid"}),
            json!({"customStudyPresets":[{}]}), json!({"customStudyPresets":null}),
        ] {
            assert!(set(root, bad).is_err());
        }
        assert_eq!(fs::read(root.join(FILE_NAME)).unwrap(), before);
    }

    #[test]
    fn corrupt_file_survives_get_and_migration() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        for data in [
            "{", "{}", r#"{"version":2}"#, r#"{"version":1,"colorScheme":"system"}"#,
            r#"{"version":1,"dailyReviewGoal":0}"#, r#"{"version":1,"dailyReviewGoal":null}"#,
        ] {
            fs::write(&path, data).unwrap();
            assert_eq!(serde_json::to_value(read(dir.path()).unwrap()).unwrap(), json!({
                "version": 1, "exists": true, "corrupt": true
            }));
            assert_eq!(fs::read_to_string(&path).unwrap(), data);
            let dto = write(dir.path(), UiPrefsPatch::default(), Some(UiPrefsPatch::default()),
                1, &mut WriteOrder::default()).unwrap();
            assert!(dto.corrupt);
            assert_eq!(fs::read_to_string(&path).unwrap(), data);
        }
        let result = set(dir.path(), json!({"colorScheme":"dark"}));
        assert_eq!(result.is_err(), cfg!(windows));
        assert_eq!(read(dir.path()).unwrap().corrupt, cfg!(windows));
    }

    #[test]
    fn startup_theme_and_initialization_script_match_po06_surfaces_and_allowlist() {
        let dir = tempfile::tempdir().unwrap();
        let assert_dark = || {
            let theme = startup_theme(dir.path()).expect("expected dark startup theme");
            assert_eq!(theme, StartupTheme::Dark);
            assert_eq!(theme.background_color(), STARTUP_BG_DARK);
            assert_eq!(theme.initialization_script(), STARTUP_SCRIPT_DARK);
            assert_eq!(theme.window_theme(), tauri::Theme::Dark);
        };
        let assert_light = || {
            let theme = startup_theme(dir.path()).expect("expected light startup theme");
            assert_eq!(theme, StartupTheme::Light);
            assert_eq!(theme.background_color(), STARTUP_BG_LIGHT);
            assert_eq!(theme.initialization_script(), STARTUP_SCRIPT_LIGHT);
            assert_eq!(theme.window_theme(), tauri::Theme::Light);
        };
        // Thiếu tệp → không truyền giá trị khởi động để giữ đường nâng cấp cũ (localStorage/SharedPreferences).
        assert_eq!(startup_theme(dir.path()), None);
        // Có tệp hợp lệ nhưng chưa có colorScheme → dark mặc định.
        fs::write(dir.path().join(FILE_NAME), r#"{"version":1}"#).unwrap();
        assert_dark();
        // Lưu sáng → light (#FBFCFD) + script tĩnh cho phép.
        set(dir.path(), json!({"colorScheme":"light"})).unwrap();
        assert_light();
        // Lưu tối → dark (#10151C).
        set(dir.path(), json!({"colorScheme":"dark"})).unwrap();
        assert_dark();
        // Các biến thể tệp hỏng đều rơi về dark, không nội suy chuỗi từ tệp.
        for bad in [
            "{",
            "{}",
            r#"{"version":2,"colorScheme":"light"}"#,
            r#"{"version":1,"colorScheme":"light';alert(1);//"}"#,
            r#"{"version":1,"colorScheme":"light","surfaceMode":"bad"}"#,
            r#"{"version":1,"colorScheme":"light","dailyReviewGoal":null}"#,
        ] {
            fs::write(dir.path().join(FILE_NAME), bad).unwrap();
            assert_dark();
        }
        // Lỗi I/O (thư mục trùng tên tệp) → rơi về dark an toàn.
        fs::remove_file(dir.path().join(FILE_NAME)).unwrap();
        fs::create_dir(dir.path().join(FILE_NAME)).unwrap();
        assert_dark();
    }

    #[test]
    fn ui_font_scale_round_trips_clamps_and_recovers_corrupt_values_to_100() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = root.join(FILE_NAME);

        // Thiếu tệp hoặc tệp v1 cũ chưa có uiFontScale → giữ nguyên tương thích ngược, mặc định 100.
        assert_eq!(startup_font_scale(root), 100);
        assert_eq!(startup_font_scale_script(100), "window.__ASH_STARTUP_FONT_SCALE__=100;");
        fs::write(&path, r#"{"version":1,"colorScheme":"light","dailyReviewGoal":19}"#).unwrap();
        let legacy_dto = read(root).unwrap();
        assert!(!legacy_dto.corrupt);
        assert_eq!(legacy_dto.file.prefs.ui_font_scale, None);
        assert_eq!(startup_font_scale(root), 100);

        // Ghi vòng khép kín + tôn trọng thứ tự sequence (bỏ qua ghi trễ).
        let mut order = WriteOrder::default();
        let patch = |value| serde_json::from_value(value).unwrap();
        write(root, patch(json!({"uiFontScale": 175})), None, 3, &mut order).unwrap();
        write(root, patch(json!({"uiFontScale": 125})), None, 2, &mut order).unwrap();
        assert_eq!(read(root).unwrap().file.prefs.ui_font_scale, Some(175));
        assert_eq!(startup_font_scale(root), 175);
        assert_eq!(startup_font_scale_script(175), "window.__ASH_STARTUP_FONT_SCALE__=175;");

        // Kẹp 100..200 khi ghi qua IPC.
        set(root, json!({"uiFontScale": 50})).unwrap();
        assert_eq!(read(root).unwrap().file.prefs.ui_font_scale, Some(100));
        set(root, json!({"uiFontScale": -25})).unwrap();
        assert_eq!(read(root).unwrap().file.prefs.ui_font_scale, Some(100));
        set(root, json!({"uiFontScale": 320})).unwrap();
        assert_eq!(read(root).unwrap().file.prefs.ui_font_scale, Some(200));
        set(root, json!({"uiFontScale": u64::MAX})).unwrap();
        assert_eq!(read(root).unwrap().file.prefs.ui_font_scale, Some(200));

        // Patch IPC sai kiểu bị từ chối, không ghi đè giá trị hợp lệ (200).
        for bad in [
            json!({"uiFontScale": "150"}),
            json!({"uiFontScale": null}),
            json!({"uiFontScale": 125.5}),
            json!({"uiFontScale": true}),
            json!({"uiFontScale": []}),
        ] {
            assert!(set(root, bad).is_err());
        }
        assert_eq!(read(root).unwrap().file.prefs.ui_font_scale, Some(200));

        // Đọc tệp trên đĩa có uiFontScale vượt biên hoặc hỏng: kẹp / rơi về 100, vẫn giữ các trường khác.
        for (raw, expected) in [
            (json!(50), 100),
            (json!(-10), 100),
            (json!(135), 135),
            (json!(250), 200),
            (json!("bad"), 100),
            (json!(null), 100),
            (json!(125.5), 100),
            (json!(true), 100),
            (json!({"scale": 150}), 100),
        ] {
            let file = json!({"version": 1, "colorScheme": "light", "dailyReviewGoal": 19, "uiFontScale": raw});
            fs::write(&path, file.to_string()).unwrap();
            let dto = read(root).unwrap();
            assert!(!dto.corrupt, "raw={raw}");
            assert_eq!(dto.file.prefs.ui_font_scale, Some(expected), "raw={raw}");
            assert_eq!(dto.file.prefs.color_scheme.as_deref(), Some("light"));
            assert_eq!(dto.file.prefs.daily_review_goal, Some(Some(19)));
            assert_eq!(startup_font_scale(root), expected);
        }

        // Tệp hỏng hoàn toàn hoặc lỗi I/O → startup_font_scale về 100 an toàn.
        fs::write(&path, "{").unwrap();
        assert_eq!(startup_font_scale(root), 100);
        fs::write(&path, r#"{"version":2,"uiFontScale":175}"#).unwrap();
        assert_eq!(startup_font_scale(root), 100);
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        assert_eq!(startup_font_scale(root), 100);
        assert_eq!(startup_font_scale_script(50), "window.__ASH_STARTUP_FONT_SCALE__=100;");
        assert_eq!(startup_font_scale_script(999), "window.__ASH_STARTUP_FONT_SCALE__=200;");
    }

    #[cfg(windows)]
    #[test]
    fn failed_atomic_rename_preserves_previous_file_and_removes_temp() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        set(dir.path(), json!({"readingSerif":true})).unwrap();
        let before = fs::read(&path).unwrap();
        // FILE_SHARE_READ cho phép đọc nhưng chặn thay thế tệp khi handle còn mở.
        let _handle = fs::OpenOptions::new().read(true).share_mode(1).open(&path).unwrap();
        assert!(set(dir.path(), json!({"readingSerif":false})).is_err());
        assert_eq!(fs::read(path).unwrap(), before);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    fn collect_ui_prefs_corrupt_contents(root: &Path) -> Vec<Vec<u8>> {
        let mut contents = Vec::new();
        for entry in fs::read_dir(root).unwrap() {
            let entry = entry.unwrap();
            let path = entry.path();
            let md = fs::symlink_metadata(&path).unwrap();
            if crate::is_symlink_or_reparse(&md) || !md.is_file() {
                continue;
            }
            let file_name = entry.file_name();
            let Some(name) = file_name.to_str() else {
                continue;
            };
            if crate::platform::corrupt_backup::is_corrupt_backup_name(FILE_NAME, name) {
                contents.push(fs::read(&path).unwrap());
            }
        }
        contents.sort();
        contents
    }

    fn set_mtime(path: &Path, time: std::time::SystemTime) {
        fs::OpenOptions::new()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(time)
            .unwrap();
    }

    #[test]
    fn reset_handles_truncated_wrong_version_and_invalid_values_and_unlocks_writes() {
        for bad in [
            "{",
            "{}",
            r#"{"version":2}"#,
            r#"{"version":1,"colorScheme":"system"}"#,
            r#"{"version":1,"surfaceMode":"bad"}"#,
            r#"{"version":1,"dailyReviewGoal":0}"#,
            r#"{"version":1,"dailyReviewGoal":null}"#,
            r#"{"version":1,"pdfReadingTone":"black"}"#,
            r#"{"version":1,"osceViewMode":"bad"}"#,
            r#"{"version":1,"customStudyPresets":[{}]}"#,
        ] {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path();
            let path = root.join(FILE_NAME);
            fs::write(&path, bad).unwrap();
            let mut order = WriteOrder::default();
            let (dto, changed) = reset(root, Some(10), &mut order).unwrap();
            assert!(changed, "payload={bad}");
            assert!(!dto.corrupt, "payload={bad}");
            assert_eq!(order.latest(), 10);
            assert_eq!(collect_ui_prefs_corrupt_contents(root), vec![bad.as_bytes().to_vec()]);
            #[cfg(windows)]
            {
                assert!(dto.exists);
                assert_eq!(dto.file.prefs.webview2_legacy_migration, Some(legacy::Migration::Empty));
            }
            // Đặt lại xong phải ghi được ngay.
            let patch = serde_json::from_value(json!({"colorScheme":"light","uiFontScale":150})).unwrap();
            let saved = write(root, patch, None, 11, &mut order).unwrap();
            assert!(!saved.corrupt);
            assert_eq!(saved.file.prefs.color_scheme.as_deref(), Some("light"));
            assert_eq!(saved.file.prefs.ui_font_scale, Some(150));
            #[cfg(windows)]
            assert_eq!(
                read(root).unwrap().file.prefs.webview2_legacy_migration,
                Some(legacy::Migration::Empty)
            );
        }
    }

    #[test]
    fn reset_is_noop_when_file_is_healthy_or_missing() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut order = WriteOrder::default();

        // Tệp vắng mặt: không đổi gì, không tạo tệp.
        let (missing, changed) = reset(root, Some(5), &mut order).unwrap();
        assert!(!changed);
        assert!(!missing.exists && !missing.corrupt);
        assert_eq!(order.latest(), 0);
        assert_eq!(fs::read_dir(root).unwrap().count(), 0);

        // Tệp hợp lệ: giữ nguyên nguyên vẹn, không sinh .corrupt, không đẩy WriteOrder.
        set(root, json!({"colorScheme":"light","dailyReviewGoal":19})).unwrap();
        let before = fs::read(root.join(FILE_NAME)).unwrap();
        let (healthy, changed) = reset(root, Some(5), &mut order).unwrap();
        assert!(!changed);
        assert!(healthy.exists && !healthy.corrupt);
        assert_eq!(healthy.file.prefs.color_scheme.as_deref(), Some("light"));
        assert_eq!(healthy.file.prefs.daily_review_goal, Some(Some(19)));
        assert_eq!(order.latest(), 0);
        assert_eq!(fs::read(root.join(FILE_NAME)).unwrap(), before);
        assert!(collect_ui_prefs_corrupt_contents(root).is_empty());
    }

    #[test]
    fn reset_concurrent_calls_rotate_corrupt_file_only_once() {
        use std::sync::{Arc, Barrier};

        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        fs::write(root.join(FILE_NAME), b"{corrupt-race").unwrap();
        let barrier = Arc::new(Barrier::new(2));

        let results: Vec<(UiPrefsSnapshot, bool)> = std::thread::scope(|scope| {
            let mut handles = Vec::new();
            for seq in [101_u64, 102_u64] {
                let root = root.clone();
                let barrier = Arc::clone(&barrier);
                handles.push(scope.spawn(move || {
                    barrier.wait();
                    reset_locked(&root, Some(seq)).unwrap()
                }));
            }
            handles.into_iter().map(|h| h.join().unwrap()).collect()
        });

        let changed_count = results.iter().filter(|(_, changed)| *changed).count();
        assert_eq!(changed_count, 1);
        assert!(results.iter().all(|(snap, _)| !snap.prefs.corrupt));
        assert_ne!(results[0].0.revision, results[1].0.revision);
        assert_eq!(
            collect_ui_prefs_corrupt_contents(&root),
            vec![b"{corrupt-race".to_vec()]
        );
    }

    #[cfg(windows)]
    #[test]
    fn reset_failed_rename_returns_error_without_path_and_preserves_corrupt_file() {
        use std::os::windows::fs::OpenOptionsExt;

        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = root.join(FILE_NAME);
        fs::write(&path, b"{locked-corrupt").unwrap();
        // FILE_SHARE_READ cho phép đọc nhưng chặn đổi tên khi handle còn mở.
        let _handle = fs::OpenOptions::new().read(true).share_mode(1).open(&path).unwrap();
        let mut order = WriteOrder::default();
        let err = reset(root, Some(10), &mut order).unwrap_err();
        assert!(err.contains("Không thể đặt lại"));
        assert!(!err.contains(&root.display().to_string()));
        assert_eq!(order.latest(), 0);
        assert_eq!(fs::read(&path).unwrap(), b"{locked-corrupt");
        assert!(collect_ui_prefs_corrupt_contents(root).is_empty());
    }

    #[test]
    fn reset_keeps_at_most_three_newest_backups_and_ignores_window_state() {
        use std::time::{Duration, SystemTime};

        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = root.join(FILE_NAME);
        let ws_main = root.join("window-state.json");
        let ws_legacy = root.join("window-state.json.corrupt");
        let ws_uuid = root.join(format!("window-state.json.{}.corrupt", uuid::Uuid::new_v4()));
        let manual = root.join("ui-prefs.json.manual.corrupt");
        fs::write(&ws_main, b"ws-main").unwrap();
        fs::write(&ws_legacy, b"ws-legacy").unwrap();
        fs::write(&ws_uuid, b"ws-uuid").unwrap();
        fs::write(&manual, b"manual").unwrap();

        let base = SystemTime::now() - Duration::from_secs(200);
        let mut order = WriteOrder::default();
        for (idx, payload) in [b"{u1", b"{u2", b"{u3", b"{u4", b"{u5"].into_iter().enumerate() {
            fs::write(&path, payload).unwrap();
            set_mtime(&path, base + Duration::from_secs(idx as u64 * 10));
            let (_, changed) = reset(root, Some(idx as u64 + 1), &mut order).unwrap();
            assert!(changed);
        }
        assert_eq!(
            collect_ui_prefs_corrupt_contents(root),
            vec![b"{u3".to_vec(), b"{u4".to_vec(), b"{u5".to_vec()]
        );

        // Bản vừa tạo có mtime cũ hơn hẳn 3 bản đang có vẫn luôn được giữ lại.
        fs::write(&path, b"{u6-old-mtime").unwrap();
        set_mtime(&path, base - Duration::from_secs(3600));
        let (_, changed) = reset(root, Some(10), &mut order).unwrap();
        assert!(changed);
        assert_eq!(
            collect_ui_prefs_corrupt_contents(root),
            vec![b"{u4".to_vec(), b"{u5".to_vec(), b"{u6-old-mtime".to_vec()]
        );

        // Không được đụng tới window-state hoặc tệp thủ công.
        assert_eq!(fs::read(&ws_main).unwrap(), b"ws-main");
        assert_eq!(fs::read(&ws_legacy).unwrap(), b"ws-legacy");
        assert_eq!(fs::read(&ws_uuid).unwrap(), b"ws-uuid");
        assert_eq!(fs::read(&manual).unwrap(), b"manual");
    }

    #[test]
    fn inflight_set_cannot_overwrite_after_reset_but_newer_set_succeeds() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join(FILE_NAME), b"{").unwrap();

        let mut order = WriteOrder::default();
        let (_, changed) = reset(root, Some(50), &mut order).unwrap();
        assert!(changed);

        // ui_prefs_set gửi trước khi đặt lại (sequence <= 50) tới muộn không được ghi đè.
        let stale_patch: UiPrefsPatch = serde_json::from_value(json!({
            "colorScheme": "light",
            "surfaceMode": "uniform",
            "readingSerif": true,
            "singleKeyShortcuts": false,
            "uiFontScale": 175,
            "dailyReviewGoal": 25,
            "pdfReadingTone": "sepia",
            "osceViewMode": "rubric",
            "customStudyPresets": []
        }))
        .unwrap();
        let stale_seed: UiPrefsPatch = serde_json::from_value(json!({"dailyReviewGoal": 19})).unwrap();
        let after_stale = write(root, stale_patch, Some(stale_seed), 50, &mut order).unwrap();
        assert_eq!(after_stale.file.prefs.color_scheme, None);
        assert_eq!(after_stale.file.prefs.surface_mode, None);
        assert_eq!(after_stale.file.prefs.reading_serif, None);
        assert_eq!(after_stale.file.prefs.single_key_shortcuts, None);
        assert_eq!(after_stale.file.prefs.ui_font_scale, None);
        assert_eq!(after_stale.file.prefs.daily_review_goal, None);
        assert_eq!(after_stale.file.prefs.pdf_reading_tone, None);
        assert_eq!(after_stale.file.prefs.osce_view_mode, None);
        assert_eq!(after_stale.file.prefs.custom_study_presets, None);

        // Thao tác mới (sequence > 50) lưu được ngay.
        let fresh_patch: UiPrefsPatch = serde_json::from_value(json!({"colorScheme": "light"})).unwrap();
        let after_fresh = write(root, fresh_patch, None, 51, &mut order).unwrap();
        assert_eq!(after_fresh.file.prefs.color_scheme.as_deref(), Some("light"));
    }
}
