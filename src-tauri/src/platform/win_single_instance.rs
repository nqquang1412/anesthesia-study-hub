use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_ALREADY_EXISTS, FALSE, GetLastError, HANDLE, HWND, LPARAM, TRUE,
};
use windows_sys::Win32::System::Threading::CreateMutexW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    AllowSetForegroundWindow, EnumWindows, GetClassNameW, GetPropW, GetWindowTextLengthW,
    GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, RemovePropW, SW_RESTORE,
    SW_SHOW, SetForegroundWindow, SetPropW, ShowWindow,
};
use windows_sys::core::BOOL;

const APP_MUTEX_NAME: &str = "Local\\app.anesthesiastudyhub.rs.SingleInstance";
const MAIN_WINDOW_TITLE: &str = "Anesthesia Study Hub";
const MAIN_WINDOW_TITLE_SEPARATOR: &str = " — ";
const MAIN_WINDOW_CLASS: &str = "Tauri Window";
const IGNORED_WINDOW_PROP: &str = "app.anesthesiastudyhub.rs.IgnoreSingleInstance";
// Dự phòng vượt giới hạn tiêu đề ứng dụng (80 ký tự ngữ cảnh * 2 UTF-16 + hậu tố 23 + NUL).
const MIN_TITLE_BUF_UTF16: usize = 256;
const MAX_TITLE_BUF_UTF16: usize = 4096;
const MAX_TITLE_READ_ATTEMPTS: usize = 4;

pub(crate) fn mark_ignored_window(hwnd: HWND) {
    let prop = encode_wide_nul(IGNORED_WINDOW_PROP);
    // SAFETY: `prop` là chuỗi UTF-16 kết thúc NUL hợp lệ trong thời gian gọi `SetPropW`.
    unsafe {
        SetPropW(hwnd, prop.as_ptr(), 1usize as HANDLE);
    }
}

pub(crate) fn unmark_ignored_window(hwnd: HWND) {
    let prop = encode_wide_nul(IGNORED_WINDOW_PROP);
    // SAFETY: `prop` là chuỗi UTF-16 kết thúc NUL hợp lệ trong thời gian gọi `RemovePropW`.
    unsafe {
        RemovePropW(hwnd, prop.as_ptr());
    }
}

fn is_ignored_window(hwnd: HWND) -> bool {
    let prop = encode_wide_nul(IGNORED_WINDOW_PROP);
    // SAFETY: `prop` là chuỗi UTF-16 kết thúc NUL hợp lệ trong thời gian gọi `GetPropW`.
    unsafe { !GetPropW(hwnd, prop.as_ptr()).is_null() }
}

fn read_window_title_with<FLen, FRead>(mut get_len: FLen, mut read_into: FRead) -> Option<String>
where
    FLen: FnMut() -> i32,
    FRead: FnMut(&mut [u16]) -> i32,
{
    let initial_len = get_len();
    if initial_len <= 0 {
        return None;
    }
    let mut cap = ((initial_len as usize).saturating_add(1))
        .clamp(MIN_TITLE_BUF_UTF16, MAX_TITLE_BUF_UTF16);

    for _ in 0..MAX_TITLE_READ_ATTEMPTS {
        let mut buf = vec![0u16; cap];
        let copied = read_into(&mut buf);
        if copied <= 0 {
            return None;
        }
        let copied_usize = (copied as usize).min(buf.len().saturating_sub(1));
        if copied_usize + 1 < buf.len() || cap >= MAX_TITLE_BUF_UTF16 {
            return Some(String::from_utf16_lossy(&buf[..copied_usize]));
        }
        let next_len = get_len().max(0) as usize;
        cap = cap
            .saturating_mul(2)
            .max(next_len.saturating_add(MIN_TITLE_BUF_UTF16))
            .min(MAX_TITLE_BUF_UTF16);
    }
    None
}

fn read_hwnd_title(hwnd: HWND) -> Option<String> {
    read_window_title_with(
        // SAFETY: `GetWindowTextLengthW` đọc độ dài tiêu đề an toàn cho `hwnd`.
        || unsafe { GetWindowTextLengthW(hwnd) },
        // SAFETY: `buf` có đủ `buf.len() as i32` đơn vị UTF-16 để ghi tiêu đề kèm NUL.
        |buf| unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) },
    )
}

pub(crate) fn matches_app_window_title(title: &str, base_title: &str) -> bool {
    if title == base_title {
        return true;
    }
    let Some(prefix) = title.strip_suffix(base_title) else {
        return false;
    };
    let Some(context) = prefix.strip_suffix(MAIN_WINDOW_TITLE_SEPARATOR) else {
        return false;
    };
    !context.trim().is_empty()
}

fn matches_main_window(
    title: &str,
    base_title: &str,
    class_name: &str,
    pid: u32,
    current_pid: u32,
    ignored: bool,
) -> bool {
    !ignored
        && pid != 0
        && pid != current_pid
        && class_name == MAIN_WINDOW_CLASS
        && matches_app_window_title(title, base_title)
}

#[derive(Debug)]
pub struct SingleInstanceGuard {
    handle: HANDLE,
}

// SAFETY: The Win32 named mutex handle is an opaque kernel object handle without thread-affinity
// requirements when closed via `CloseHandle` on drop.
unsafe impl Send for SingleInstanceGuard {}
// SAFETY: `SingleInstanceGuard` exposes no shared mutable access to `handle` and only consumes it
// exclusively in `Drop`.
unsafe impl Sync for SingleInstanceGuard {}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            // SAFETY: `self.handle` is a non-null handle created by `CreateMutexW` and closed once.
            unsafe {
                CloseHandle(self.handle);
            }
            self.handle = std::ptr::null_mut();
        }
    }
}

#[derive(Debug)]
pub enum AcquireResult {
    Acquired(SingleInstanceGuard),
    AlreadyRunning,
    Unavailable,
}

fn encode_wide_nul(text: &str) -> Vec<u16> {
    let mut wide: Vec<u16> = text.encode_utf16().collect();
    wide.push(0);
    wide
}

pub fn try_acquire_named(mutex_name: &str) -> AcquireResult {
    let wide = encode_wide_nul(mutex_name);
    // SAFETY: `wide` is a valid NUL-terminated UTF-16 string for the duration of `CreateMutexW`;
    // security attributes are null and `bInitialOwner` is `FALSE`.
    let handle = unsafe { CreateMutexW(std::ptr::null(), FALSE, wide.as_ptr()) };
    if handle.is_null() {
        return AcquireResult::Unavailable;
    }

    // SAFETY: `GetLastError` reads the thread-local error immediately after `CreateMutexW`.
    let last_err = unsafe { GetLastError() };
    if last_err == ERROR_ALREADY_EXISTS {
        // SAFETY: `handle` is non-null from `CreateMutexW` and not wrapped in `SingleInstanceGuard`.
        unsafe {
            CloseHandle(handle);
        }
        return AcquireResult::AlreadyRunning;
    }

    AcquireResult::Acquired(SingleInstanceGuard { handle })
}

struct WindowSearchContext<'a> {
    expected_title: &'a str,
    current_pid: u32,
    found: Option<(HWND, u32)>,
}

unsafe extern "system" fn enum_window_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    if lparam == 0 {
        return TRUE;
    }
    // SAFETY: `lparam` points to the live stack-allocated `WindowSearchContext` during `EnumWindows`.
    let ctx = unsafe { &mut *(lparam as *mut WindowSearchContext<'_>) };

    let mut pid: u32 = 0;
    // SAFETY: `pid` is a valid stack pointer for `GetWindowThreadProcessId`.
    unsafe {
        GetWindowThreadProcessId(hwnd, &mut pid);
    }
    if pid == 0 || pid == ctx.current_pid {
        return TRUE;
    }

    if is_ignored_window(hwnd) {
        return TRUE;
    }

    let Some(title) = read_hwnd_title(hwnd) else {
        return TRUE;
    };
    if matches_app_window_title(&title, ctx.expected_title) {
        // A hidden main window can still own the mutex. Never target Tao's
        // event window, the hidden legacy-prefs window, or an unrelated application.
        let mut class = [0u16; 64];
        // SAFETY: class is writable for the supplied number of UTF-16 units.
        let len = unsafe { GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32) };
        if len <= 0 {
            return TRUE;
        }
        let class_name = String::from_utf16_lossy(&class[..len as usize]);
        if !matches_main_window(
            &title,
            ctx.expected_title,
            &class_name,
            pid,
            ctx.current_pid,
            is_ignored_window(hwnd),
        ) {
            return TRUE;
        }
        ctx.found = Some((hwnd, pid));
        return FALSE;
    }

    TRUE
}

fn show_command(minimized: bool, visible: bool) -> Option<i32> {
    match (minimized, visible) {
        (true, _) => Some(SW_RESTORE),
        (false, false) => Some(SW_SHOW),
        (false, true) => None,
    }
}

pub fn focus_existing_window(expected_title: &str) -> bool {
    let mut ctx = WindowSearchContext {
        expected_title,
        current_pid: std::process::id(),
        found: None,
    };
    let lparam = (&mut ctx as *mut WindowSearchContext<'_>) as isize as LPARAM;

    // SAFETY: `EnumWindows` executes synchronously while `ctx` stays alive and unaliased.
    unsafe {
        EnumWindows(Some(enum_window_proc), lparam);
    }

    let Some((hwnd, pid)) = ctx.found else {
        return false;
    };

    // SAFETY: `hwnd` and `pid` were obtained from `EnumWindows` for the running instance.
    unsafe {
        AllowSetForegroundWindow(pid);
        // A launcher's STARTUPINFO may override its first ShowWindow call
        // with SW_HIDE. Leave an already visible window alone. Retry once
        // only if the requested restore or show did not take effect.
        if let Some(cmd) = show_command(IsIconic(hwnd) != FALSE, IsWindowVisible(hwnd) != FALSE) {
            ShowWindow(hwnd, cmd);
            if IsWindowVisible(hwnd) == FALSE || IsIconic(hwnd) != FALSE {
                ShowWindow(hwnd, cmd);
            }
        }
        SetForegroundWindow(hwnd);
        IsWindowVisible(hwnd) != FALSE && IsIconic(hwnd) == FALSE
    }
}

pub fn try_acquire_single_instance() -> AcquireResult {
    let result = try_acquire_named(APP_MUTEX_NAME);
    if matches!(result, AcquireResult::AlreadyRunning) {
        let _ = focus_existing_window(MAIN_WINDOW_TITLE);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn relaunch_preserves_visible_windows_and_recovers_hidden_or_minimized_ones() {
        assert_eq!(show_command(false, true), None);
        assert_eq!(show_command(false, false), Some(SW_SHOW));
        assert_eq!(show_command(true, true), Some(SW_RESTORE));
        assert_eq!(show_command(true, false), Some(SW_RESTORE));
    }

    #[test]
    fn encodes_single_nul_terminated_wide_string() {
        let wide = encode_wide_nul("Local\\ash-test");
        assert_eq!(wide.last().copied(), Some(0));
        assert_eq!(wide.iter().filter(|&&u| u == 0).count(), 1);
    }

    #[test]
    fn named_mutex_allows_reacquire_only_after_guard_drop() {
        let name = format!("Local\\ash-test-{}", Uuid::new_v4());

        let guard = match try_acquire_named(&name) {
            AcquireResult::Acquired(g) => g,
            other => panic!("expected first acquire to succeed, got {other:?}"),
        };

        assert!(
            matches!(try_acquire_named(&name), AcquireResult::AlreadyRunning),
            "second acquire while guard is held must report AlreadyRunning"
        );

        drop(guard);

        let reacquired = try_acquire_named(&name);
        assert!(
            matches!(reacquired, AcquireResult::Acquired(_)),
            "reacquire after guard drop must succeed, got {reacquired:?}"
        );
    }

    #[test]
    fn window_title_matching_accepts_base_and_dynamic_titles_only_for_tauri_other_pid() {
        assert!(matches_app_window_title("Anesthesia Study Hub", MAIN_WINDOW_TITLE));
        assert!(matches_app_window_title(
            "Miller's Anesthesia — Anesthesia Study Hub",
            MAIN_WINDOW_TITLE
        ));
        assert!(matches_app_window_title(
            "Thi thử — Anesthesia Study Hub",
            MAIN_WINDOW_TITLE
        ));

        for invalid in [
            "",
            " — Anesthesia Study Hub",
            "   — Anesthesia Study Hub",
            "Miller - Anesthesia Study Hub",
            "FakeAnesthesia Study Hub",
            "Anesthesia Study Hub — Notepad",
            "Anesthesia Study Hub 2",
            "Notepad",
        ] {
            assert!(
                !matches_app_window_title(invalid, MAIN_WINDOW_TITLE),
                "unexpected match for title: {invalid:?}"
            );
        }

        assert!(matches_main_window(
            "Anesthesia Study Hub",
            MAIN_WINDOW_TITLE,
            MAIN_WINDOW_CLASS,
            200,
            100,
            false
        ));
        assert!(matches_main_window(
            "Miller's Anesthesia — Anesthesia Study Hub",
            MAIN_WINDOW_TITLE,
            MAIN_WINDOW_CLASS,
            200,
            100,
            false
        ));
        assert!(!matches_main_window(
            "Anesthesia Study Hub",
            MAIN_WINDOW_TITLE,
            MAIN_WINDOW_CLASS,
            200,
            100,
            true
        ));
        assert!(!matches_main_window(
            crate::commands::ui_prefs::legacy::WINDOW_TITLE,
            MAIN_WINDOW_TITLE,
            MAIN_WINDOW_CLASS,
            200,
            100,
            false
        ));
        assert!(!matches_main_window(
            "Anesthesia Study Hub",
            MAIN_WINDOW_TITLE,
            "Notepad",
            200,
            100,
            false
        ));
        assert!(!matches_main_window(
            "Miller — Anesthesia Study Hub",
            MAIN_WINDOW_TITLE,
            "Chrome_WidgetWin_1",
            200,
            100,
            false
        ));
        assert!(!matches_main_window(
            "Miller — Anesthesia Study Hub",
            MAIN_WINDOW_TITLE,
            MAIN_WINDOW_CLASS,
            100,
            100,
            false
        ));
        assert!(!matches_main_window(
            "Miller — Anesthesia Study Hub",
            MAIN_WINDOW_TITLE,
            MAIN_WINDOW_CLASS,
            0,
            100,
            false
        ));
    }

    #[test]
    fn read_window_title_retries_without_truncation_when_title_grows_between_calls() {
        // Trường hợp 1: tiêu đề dài ra từ 20 lên 65 ký tự giữa GetWindowTextLengthW và GetWindowTextW.
        let grown_app_title = "Miller's Anesthesia (9th Ed) — Anesthesia Study Hub";
        let grown_u16: Vec<u16> = grown_app_title.encode_utf16().collect();
        let mut read_calls = 0usize;
        let read_once = read_window_title_with(
            || MAIN_WINDOW_TITLE.encode_utf16().count() as i32,
            |buf| {
                read_calls += 1;
                let n = grown_u16.len().min(buf.len().saturating_sub(1));
                buf[..n].copy_from_slice(&grown_u16[..n]);
                buf[n] = 0;
                n as i32
            },
        );
        assert_eq!(read_once.as_deref(), Some(grown_app_title));
        assert_eq!(read_calls, 1, "bộ đệm dự phòng 256 UTF-16 đọc trọn tiêu đề ứng dụng trong 1 lần");

        // Trường hợp 2: tiêu đề dài hơn 256 UTF-16 giữa hai lời gọi -> đọc lại với bộ đệm lớn hơn.
        let very_long = format!("{} — {MAIN_WINDOW_TITLE}", "Chương dài ".repeat(35));
        let long_u16: Vec<u16> = very_long.encode_utf16().collect();
        assert!(long_u16.len() > MIN_TITLE_BUF_UTF16);
        let mut len_calls = 0usize;
        let mut retry_calls = 0usize;
        let read_retried = read_window_title_with(
            || {
                len_calls += 1;
                if len_calls == 1 {
                    MAIN_WINDOW_TITLE.encode_utf16().count() as i32
                } else {
                    long_u16.len() as i32
                }
            },
            |buf| {
                retry_calls += 1;
                let n = long_u16.len().min(buf.len().saturating_sub(1));
                buf[..n].copy_from_slice(&long_u16[..n]);
                buf[n] = 0;
                n as i32
            },
        );
        assert_eq!(read_retried.as_deref(), Some(very_long.as_str()));
        assert_eq!(retry_calls, 2, "phải đọc lại khi bộ đệm bị lấp đầy");
    }

    #[test]
    fn ignored_hidden_window_property_marks_and_clears_real_hwnd() {
        use std::ptr::{null, null_mut};
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, WS_OVERLAPPEDWINDOW,
        };

        let title = encode_wide_nul(MAIN_WINDOW_TITLE);
        // SAFETY: tạo và hủy cửa sổ ẩn dùng riêng trong bài test trên cùng luồng.
        unsafe {
            let hwnd = CreateWindowExW(
                0,
                windows_sys::w!("STATIC"),
                title.as_ptr(),
                WS_OVERLAPPEDWINDOW,
                0,
                0,
                100,
                100,
                null_mut(),
                null_mut(),
                null_mut(),
                null(),
            );
            assert!(!hwnd.is_null());
            assert_eq!(read_hwnd_title(hwnd).as_deref(), Some(MAIN_WINDOW_TITLE));
            assert!(!is_ignored_window(hwnd));
            mark_ignored_window(hwnd);
            assert!(is_ignored_window(hwnd));
            assert!(!matches_main_window(
                MAIN_WINDOW_TITLE,
                MAIN_WINDOW_TITLE,
                MAIN_WINDOW_CLASS,
                200,
                100,
                is_ignored_window(hwnd)
            ));
            unmark_ignored_window(hwnd);
            assert!(!is_ignored_window(hwnd));
            DestroyWindow(hwnd);
        }
    }
}
