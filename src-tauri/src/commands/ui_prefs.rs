use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::sync::Mutex;

use ash_storage::atomic::atomic_write_bytes;
use serde::{Deserialize, Deserializer, Serialize};
use tauri::State;

use super::spike::AppState;

const FILE_NAME: &str = "ui-prefs.json";
const VERSION: u8 = 1;
static WRITE_LOCK: Mutex<()> = Mutex::new(());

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

fn write(root: &Path, patch: UiPrefsPatch) -> Result<UiPrefsDto, String> {
    if !patch.valid() {
        return Err("invalid UI preferences".into());
    }
    // Khóa cả chu kỳ đọc–sửa–ghi để hai patch khác trường không làm mất nhau.
    let _guard = WRITE_LOCK.lock().map_err(|_| "ui prefs lock poisoned")?;
    let mut dto = read(root)?;
    let prefs = &mut dto.file.prefs;
    if patch.color_scheme.is_some() {
        prefs.color_scheme = patch.color_scheme;
    }
    if patch.surface_mode.is_some() {
        prefs.surface_mode = patch.surface_mode;
    }
    prefs.reading_serif = patch.reading_serif.or(prefs.reading_serif);
    if let Some(goal) = patch.daily_review_goal {
        prefs.daily_review_goal = goal.map(Some);
    }
    let bytes = serde_json::to_vec(&dto.file).map_err(|e| e.to_string())?;
    atomic_write_bytes(&root.join(FILE_NAME), &bytes).map_err(|e| e.to_string())?;
    dto.exists = true;
    dto.corrupt = false;
    Ok(dto)
}

#[tauri::command]
pub async fn ui_prefs_get(state: State<'_, AppState>) -> Result<UiPrefsDto, String> {
    let root = state.storage_layout.root.clone();
    tokio::task::spawn_blocking(move || read(&root)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ui_prefs_set(
    state: State<'_, AppState>,
    patch: UiPrefsPatch,
) -> Result<UiPrefsDto, String> {
    let root = state.storage_layout.root.clone();
    tokio::task::spawn_blocking(move || write(&root, patch)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn set(root: &Path, value: Value) -> Result<UiPrefsDto, String> {
        write(root, serde_json::from_value(value).map_err(|e| e.to_string())?)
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
