use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::sync::{LazyLock, Mutex};

use ash_storage::atomic::atomic_write_bytes;
use serde::{Deserialize, Deserializer, Serialize};
use tauri::{Emitter, State};

use super::spike::AppState;

const FILE_NAME: &str = "ui-prefs.json";
const VERSION: u8 = 1;

// Một gốc dữ liệu cho mỗi tiến trình. Không ghi thứ tự IPC vào ui-prefs.json.
#[derive(Clone, Copy, Default, PartialEq)]
struct WriteOrder {
    revision: u64,
    color_scheme: u64,
    surface_mode: u64,
    reading_serif: u64,
    daily_review_goal: u64,
}

impl WriteOrder {
    // Hai thao tác trên các trường khác nhau có thể cùng latest() dù tệp đã đổi.
    // Đánh số snapshot ngay dưới WRITE_LOCK, trước khi trả IPC hoặc phát sự kiện.
    fn snapshot(&mut self, prefs: UiPrefsDto) -> UiPrefsSnapshot {
        self.revision += 1;
        UiPrefsSnapshot { revision: self.revision, sequence: self.latest(), prefs }
    }

    fn latest(self) -> u64 {
        self.color_scheme
            .max(self.surface_mode)
            .max(self.reading_serif)
            .max(self.daily_review_goal)
    }
}

static WRITE_LOCK: LazyLock<Mutex<WriteOrder>> = LazyLock::new(Mutex::default);

// Trường vắng mặt giữ nguyên giá trị. Chỉ dailyReviewGoal nhận null để bỏ mục tiêu.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UiPrefsPatch {
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    color_scheme: Option<String>,
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    surface_mode: Option<String>,
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    reading_serif: Option<bool>,
    #[serde(deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    daily_review_goal: Option<Option<u64>>,
}

impl UiPrefsPatch {
    fn valid(&self) -> bool {
        matches!(self.color_scheme.as_deref(), None | Some("light" | "dark"))
            && matches!(self.surface_mode.as_deref(), None | Some("hybrid" | "uniform"))
            && self.daily_review_goal.flatten().is_none_or(|n| (1..=9_007_199_254_740_991).contains(&n))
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
    #[serde(flatten)]
    prefs: UiPrefsDto,
}

fn read(root: &Path) -> Result<UiPrefsDto, String> {
    let path = root.join(FILE_NAME);
    super::validate_output_file_path(path.to_str().ok_or("invalid prefs path")?, Some(root))?;
    let mut dto = UiPrefsDto {
        exists: false,
        corrupt: false,
        file: PrefsFile { version: VERSION, prefs: UiPrefsPatch::default() },
    };
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(dto),
        Err(err) => return Err(err.to_string()),
    };
    dto.exists = true;
    match serde_json::from_slice::<PrefsFile>(&bytes) {
        Ok(file) if file.version == VERSION
            && file.prefs.valid()
            && file.prefs.daily_review_goal != Some(None) => dto.file = file,
        _ => dto.corrupt = true,
    }
    Ok(dto)
}

fn write(
    root: &Path,
    patch: UiPrefsPatch,
    initial: Option<UiPrefsPatch>,
    sequence: u64,
    order: &mut WriteOrder,
) -> Result<UiPrefsDto, String> {
    if !(1..=9_007_199_254_740_991).contains(&sequence)
        || !patch.valid()
        || initial.as_ref().is_some_and(|p| !p.valid() || p.daily_review_goal == Some(None))
    {
        return Err("invalid UI preferences".into());
    }
    let mut dto = read(root)?;
    // GET có thể đã bị một SET từ WebView khác vượt qua. Kiểm tra lại dưới WRITE_LOCK.
    // initial không nâng mốc thứ tự của bất kỳ trường nào, kể cả khi tạo tệp.
    if !dto.exists && let Some(seed) = initial {
        dto.file.prefs = seed;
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
    if let Some(goal) = patch.daily_review_goal && sequence > order.daily_review_goal {
        prefs.daily_review_goal = goal.map(Some);
        next.daily_review_goal = sequence;
    }
    // Di trú thuần (patch rỗng) không được thay cả tệp hỏng vừa xuất hiện.
    if next == *order && dto.exists {
        return Ok(dto);
    }
    let bytes = serde_json::to_vec(&dto.file).map_err(|e| e.to_string())?;
    atomic_write_bytes(&root.join(FILE_NAME), &bytes).map_err(|e| e.to_string())?;
    // Chỉ nâng mốc sau khi thay tệp thành công, kể cả khi bỏ mục tiêu.
    *order = next;
    dto.exists = true;
    dto.corrupt = false;
    Ok(dto)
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
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    patch: UiPrefsPatch,
    initial: Option<UiPrefsPatch>,
    sequence: u64,
) -> Result<UiPrefsSnapshot, String> {
    let root = state.storage_layout.root.clone();
    let snapshot = tokio::task::spawn_blocking(move || {
        let mut order = WRITE_LOCK.lock().map_err(|_| "ui prefs lock poisoned")?;
        let prefs = write(&root, patch, initial, sequence, &mut order)?;
        Ok::<_, String>(order.snapshot(prefs))
    })
    .await
    .map_err(|e| e.to_string())??;
    // Phiên gửi SET có thể đã đóng. Phiên đang mở vẫn cần nhận kết quả ghi của nó.
    let _ = app.emit("ui-prefs-changed", &snapshot);
    Ok(snapshot)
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
            json!({"dailyReviewGoal":0}), json!({"dailyReviewGoal":-1}),
            json!({"dailyReviewGoal":2.5}), json!({"dailyReviewGoal":9007199254740992_u64}),
        ] {
            assert!(set(root, bad).is_err());
        }
        assert_eq!(fs::read(root.join(FILE_NAME)).unwrap(), before);
    }

    #[test]
    fn corrupt_file_survives_get_until_explicit_set() {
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
        set(dir.path(), json!({"colorScheme":"dark"})).unwrap();
        assert!(!read(dir.path()).unwrap().corrupt);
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
}
