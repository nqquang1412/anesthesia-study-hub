use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_ALREADY_EXISTS, FALSE, GetLastError, HANDLE, HWND, LPARAM, TRUE,
};
use windows_sys::Win32::System::Threading::CreateMutexW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    AllowSetForegroundWindow, EnumWindows, GetClassNameW, GetWindowTextLengthW, GetWindowTextW,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, SW_RESTORE, SW_SHOW, SetForegroundWindow,
    ShowWindow,
};
use windows_sys::core::BOOL;

const APP_MUTEX_NAME: &str = "Local\\app.anesthesiastudyhub.rs.SingleInstance";
const MAIN_WINDOW_TITLE: &str = "Anesthesia Study Hub";
const MAIN_WINDOW_TITLE_SEPARATOR: &str = " — ";
const MAIN_WINDOW_CLASS: &str = "Tauri Window";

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
) -> bool {
    pid != 0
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

    // SAFETY: `GetWindowTextLengthW` queries window title length safely for `hwnd`.
    let text_len = unsafe { GetWindowTextLengthW(hwnd) };
    if text_len <= 0 {
        return TRUE;
    }

    let mut buf = vec![0u16; (text_len as usize) + 1];
    // SAFETY: `buf` holds `text_len + 1` UTF-16 code units matching `buf.len() as i32`.
    let copied = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
    if copied <= 0 {
        return TRUE;
    }

    let title = String::from_utf16_lossy(&buf[..copied as usize]);
    if matches_app_window_title(&title, ctx.expected_title) {
        // A hidden main window can still own the mutex. Never target Tao's
        // event window or an unrelated application showing the same title.
        let mut class = [0u16; 64];
        // SAFETY: class is writable for the supplied number of UTF-16 units.
        let len = unsafe { GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32) };
        if len <= 0 {
            return TRUE;
        }
        let class_name = String::from_utf16_lossy(&class[..len as usize]);
        if !matches_main_window(&title, ctx.expected_title, &class_name, pid, ctx.current_pid) {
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
            100
        ));
        assert!(matches_main_window(
            "Hôm nay — Anesthesia Study Hub",
            MAIN_WINDOW_TITLE,
            MAIN_WINDOW_CLASS,
            200,
            100
        ));
        assert!(!matches_main_window(
            "Anesthesia Study Hub",
            MAIN_WINDOW_TITLE,
            "Notepad",
            200,
            100
        ));
        assert!(!matches_main_window(
            "Miller — Anesthesia Study Hub",
            MAIN_WINDOW_TITLE,
            "Chrome_WidgetWin_1",
            200,
            100
        ));
        assert!(!matches_main_window(
            "Miller — Anesthesia Study Hub",
            MAIN_WINDOW_TITLE,
            MAIN_WINDOW_CLASS,
            100,
            100
        ));
        assert!(!matches_main_window(
            "Miller — Anesthesia Study Hub",
            MAIN_WINDOW_TITLE,
            MAIN_WINDOW_CLASS,
            0,
            100
        ));
    }
}
