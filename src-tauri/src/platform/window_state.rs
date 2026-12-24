//! Khung ngoài của main theo pixel vật lý, kể cả khi màn hình phụ có tọa độ âm.
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::time::{Duration, SystemTime};

use ash_storage::atomic::atomic_write_bytes;
use serde::{Deserialize, Serialize};
use tauri::{Monitor, WebviewWindow, WindowEvent};

mod native;

const FILE_NAME: &str = "window-state.json";
const CORRUPT_NAME: &str = "window-state.json.corrupt";
const CORRUPT_PREFIX: &str = "window-state.json.";
const CORRUPT_SUFFIX: &str = ".corrupt";
const MAX_CORRUPT_BACKUPS: usize = 3;
const MAX_BYTES: usize = 4096;
const DEBOUNCE: Duration = Duration::from_millis(300);

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
struct Rect {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
struct WindowState {
    #[serde(flatten)]
    normal: Rect,
    maximized: bool,
    #[serde(default, rename = "workArea")]
    work_area: Option<Rect>,
}

#[derive(Clone, Copy)]
struct WorkArea {
    rect: Rect,
    scale: f64,
}

impl From<&Monitor> for WorkArea {
    fn from(monitor: &Monitor) -> Self {
        let area = monitor.work_area();
        Self {
            rect: Rect {
                x: area.position.x,
                y: area.position.y,
                width: area.size.width as i32,
                height: area.size.height as i32,
            },
            scale: monitor.scale_factor(),
        }
    }
}

impl WorkArea {
    fn pixels(self, logical: f64) -> i32 {
        (logical * self.scale).round() as i32
    }

    fn overlap(self, frame: Rect) -> i64 {
        let area = self.rect;
        let width = (area.x + area.width)
            .min(frame.x.saturating_add(frame.width))
            .saturating_sub(area.x.max(frame.x));
        let height = (area.y + area.height)
            .min(frame.y.saturating_add(frame.height))
            .saturating_sub(area.y.max(frame.y));
        // Một dải viền trên màn hình kế bên không đủ để kéo cửa sổ trở lại.
        if width < self.pixels(64.0) || height < self.pixels(32.0) {
            return 0;
        }
        i64::from(width) * i64::from(height)
    }
}

fn placement(
    current: WorkArea,
    primary: WorkArea,
    monitors: &[WorkArea],
    desired: (f64, f64),
    saved: Option<WindowState>,
) -> WindowState {
    let target = saved.and_then(|state| {
        monitors.iter().copied()
            .max_by_key(|m| m.overlap(state.normal))
            .filter(|m| m.overlap(state.normal) > 0)
    });
    // Windows Snap đặt viền vô hình ra ngoài vùng làm việc. Kẹp lại khi vùng
    // này không đổi sẽ làm lệch khung, kể cả khi người dùng kéo qua hai màn hình.
    if let (Some(state), Some(target)) = (saved, target)
        && state.work_area == Some(target.rect)
    {
        return state;
    }
    let monitor = target.unwrap_or(if saved.is_some() { primary } else { current });
    let area = monitor.rect;
    let (width, height) = saved.map_or_else(
        || (monitor.pixels(desired.0), monitor.pixels(desired.1)),
        |s| (s.normal.width, s.normal.height),
    );
    let width = width.min(area.width);
    let height = height.min(area.height);
    let (x, y) = match saved {
        Some(s) if target.is_some() => (
            s.normal.x.clamp(area.x, area.x + area.width - width),
            s.normal.y.clamp(area.y, area.y + area.height - height),
        ),
        _ => (area.x + (area.width - width) / 2, area.y + (area.height - height) / 2),
    };
    // Sau lần đầu, ưu tiên trạng thái người dùng đã chọn, kể cả trên màn hình nhỏ.
    let maximized = saved.map_or_else(
        || area.width < monitor.pixels(1100.0) || area.height < monitor.pixels(700.0),
        |s| s.maximized,
    );
    WindowState {
        normal: Rect { x, y, width, height },
        maximized,
        work_area: Some(area),
    }
}

fn load(root: &Path) -> io::Result<Option<WindowState>> {
    let path = root.join(FILE_NAME);
    crate::commands::validate_output_file_path(
        path.to_str().ok_or_else(|| io::Error::other("Đường dẫn không hợp lệ"))?,
        Some(root),
    )
    .map_err(io::Error::other)?;
    let file = match fs::File::open(&path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        result => result?,
    };
    let mut bytes = Vec::new();
    file.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() <= MAX_BYTES
        && let Ok(state) = serde_json::from_slice::<WindowState>(&bytes)
        && state.normal.width > 0
        && state.normal.height > 0
        && state.normal.x.checked_add(state.normal.width).is_some()
        && state.normal.y.checked_add(state.normal.height).is_some()
    {
        return Ok(Some(state));
    }
    let backup = next_corrupt_backup_path(root)?;
    fs::rename(path, &backup)?;
    prune_corrupt_backups(root, &backup);
    Ok(None)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CorruptKind {
    Legacy,
    Sequenced(u64),
}

struct CorruptBackup {
    path: PathBuf,
    name: String,
    kind: CorruptKind,
    is_newest: bool,
    modified: Option<SystemTime>,
    created: Option<SystemTime>,
}

fn parse_corrupt_backup_name(name: &str) -> Option<CorruptKind> {
    if name == CORRUPT_NAME {
        return Some(CorruptKind::Legacy);
    }
    let id = name
        .strip_prefix(CORRUPT_PREFIX)
        .and_then(|rest| rest.strip_suffix(CORRUPT_SUFFIX))?;
    if let Ok(seq) = id.parse::<u64>()
        && seq >= 1
        && seq.to_string() == id
    {
        return Some(CorruptKind::Sequenced(seq));
    }
    if uuid::Uuid::try_parse(id).is_ok_and(|u| {
        u.get_version() == Some(uuid::Version::Random)
            && u.get_variant() == uuid::Variant::RFC4122
            && u.hyphenated().to_string() == id
    }) {
        return Some(CorruptKind::Legacy);
    }
    None
}

fn next_corrupt_backup_path(root: &Path) -> io::Result<PathBuf> {
    let mut max_seq: u64 = 0;
    for entry in fs::read_dir(root)?.flatten() {
        if let Some(name) = entry.file_name().to_str()
            && let Some(CorruptKind::Sequenced(seq)) = parse_corrupt_backup_name(name)
        {
            max_seq = max_seq.max(seq);
        }
    }
    let mut next = max_seq.checked_add(1);
    for _ in 0..64 {
        let Some(seq) = next else {
            break;
        };
        let candidate = root.join(format!("{CORRUPT_PREFIX}{seq}{CORRUPT_SUFFIX}"));
        match fs::symlink_metadata(&candidate) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(candidate),
            Err(e) => return Err(e),
            Ok(_) => next = seq.checked_add(1),
        }
    }
    for _ in 0..8 {
        let candidate = root.join(format!(
            "{CORRUPT_PREFIX}{}{CORRUPT_SUFFIX}",
            uuid::Uuid::new_v4()
        ));
        match fs::symlink_metadata(&candidate) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(candidate),
            Err(e) => return Err(e),
            Ok(_) => {}
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "Không tìm được tên bản sao lưu trạng thái cửa sổ hỏng chưa tồn tại",
    ))
}

fn prune_corrupt_backups(root: &Path, newest: &Path) {
    let Ok(root_md) = fs::symlink_metadata(root) else {
        return;
    };
    if crate::is_symlink_or_reparse(&root_md) || !root_md.is_dir() {
        return;
    }
    let Ok(read_dir) = fs::read_dir(root) else {
        return;
    };
    let newest_name = newest.file_name().and_then(|n| n.to_str());
    let mut entries = Vec::new();
    for entry in read_dir.flatten() {
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        let Some(kind) = parse_corrupt_backup_name(&name) else {
            continue;
        };
        let path = entry.path();
        let Ok(md) = fs::symlink_metadata(&path) else {
            continue;
        };
        if crate::is_symlink_or_reparse(&md) || !md.is_file() {
            continue;
        }
        entries.push(CorruptBackup {
            is_newest: newest_name == Some(name.as_str()),
            path,
            name,
            kind,
            modified: md.modified().ok(),
            created: md.created().ok(),
        });
    }

    if entries.len() <= MAX_CORRUPT_BACKUPS {
        return;
    }
    entries.sort_by(|a, b| {
        b.is_newest.cmp(&a.is_newest).then_with(|| match (a.kind, b.kind) {
            (CorruptKind::Sequenced(sa), CorruptKind::Sequenced(sb)) => sb.cmp(&sa),
            (CorruptKind::Sequenced(_), CorruptKind::Legacy) => std::cmp::Ordering::Less,
            (CorruptKind::Legacy, CorruptKind::Sequenced(_)) => std::cmp::Ordering::Greater,
            (CorruptKind::Legacy, CorruptKind::Legacy) => b
                .modified
                .cmp(&a.modified)
                .then_with(|| b.created.cmp(&a.created))
                .then_with(|| b.name.cmp(&a.name)),
        })
    });
    for old in &entries[MAX_CORRUPT_BACKUPS..] {
        let Ok(md) = fs::symlink_metadata(&old.path) else {
            continue;
        };
        if crate::is_symlink_or_reparse(&md) || !md.is_file() {
            continue;
        }
        if let Err(error) = fs::remove_file(&old.path) {
            eprintln!("Không thể xóa bản trạng thái cửa sổ hỏng cũ: {error}");
        }
    }
}

fn save(root: &Path, state: WindowState) -> io::Result<()> {
    // Kiểm tra lại nếu tệp bị thay trong lúc ứng dụng đang chạy.
    if load(root)? != Some(state) {
        atomic_write_bytes(&root.join(FILE_NAME), &serde_json::to_vec(&state)?)
            .map_err(io::Error::other)?;
    }
    Ok(())
}

enum Update {
    Changed(WindowState),
    Flush(SyncSender<()>),
}

// Chỉ một luồng ghi. Khi đóng, đợi cả lần ghi đang chạy và khung cuối cùng.
fn write_loop(root: &Path, rx: Receiver<Update>) {
    let mut pending = None;
    loop {
        let message = if pending.is_some() {
            rx.recv_timeout(DEBOUNCE)
        } else {
            rx.recv().map_err(|_| mpsc::RecvTimeoutError::Disconnected)
        };
        if let Ok(Update::Changed(state)) = message {
            pending = Some(state);
            continue;
        }
        if let Some(state) = pending.take()
            && let Err(error) = save(root, state)
        {
            eprintln!("Không thể lưu trạng thái cửa sổ: {error}");
        }
        match message {
            Ok(Update::Flush(done)) => {
                let _ = done.send(());
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            _ => {}
        }
    }
}

fn listen(window: &WebviewWindow, root: PathBuf) -> io::Result<()> {
    let (tx, rx) = mpsc::channel();
    std::thread::Builder::new()
        .name("window-state".into())
        .spawn(move || write_loop(&root, rx))?;
    let main = window.clone();
    window.on_window_event(move |event| {
        let close = matches!(event, WindowEvent::CloseRequested { .. });
        let changed = matches!(
            event,
            WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
        );
        if (close || changed) && let Some(state) = native::snapshot(&main) {
            let _ = tx.send(Update::Changed(state));
        }
        if close || matches!(event, WindowEvent::Destroyed) {
            let (done, wait) = mpsc::sync_channel(0);
            if tx.send(Update::Flush(done)).is_ok() {
                let _ = wait.recv();
            }
        }
    });
    Ok(())
}

pub(crate) fn show(window: WebviewWindow, root: PathBuf, desired: (f64, f64)) -> tauri::Result<()> {
    let saved = load(&root).unwrap_or_else(|error| {
        eprintln!("Không thể đọc trạng thái cửa sổ: {error}");
        None
    });
    let monitors: Vec<_> = window.available_monitors().unwrap_or_default()
        .iter()
        .map(WorkArea::from)
        .collect();
    let current = window.current_monitor().ok().flatten().as_ref().map(WorkArea::from);
    let primary = window.primary_monitor().ok().flatten().as_ref().map(WorkArea::from);
    let state = current.or(primary).or_else(|| monitors.first().copied()).map(|here| {
        placement(here, primary.unwrap_or(here), &monitors, desired, saved)
    });
    // Sau di trú, open_main có thể chạy trong spawn_blocking.
    // Chỉ luồng sở hữu HWND được gắn subclass.
    let main = window.clone();
    window.run_on_main_thread(move || {
        if let Err(error) = native::prepare(&main, state) {
            eprintln!("Không thể đặt khung cửa sổ: {error}");
        }
    })?;
    // Lỗi phóng to không được làm cửa sổ (đang ẩn) ẩn vĩnh viễn: luôn show().
    if state.is_some_and(|s| s.maximized)
        && let Err(error) = window.maximize()
    {
        eprintln!("Không thể phóng to cửa sổ: {error}");
    }
    window.show()?;
    if let Err(error) = listen(&window, root) {
        eprintln!("Không thể theo dõi trạng thái cửa sổ: {error}");
    }
    Ok(())
}

#[cfg(test)]
mod tests;
