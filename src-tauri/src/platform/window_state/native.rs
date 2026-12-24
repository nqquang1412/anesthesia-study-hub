use std::io;
use std::mem::size_of;

use tauri::WebviewWindow;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows_sys::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetWindowPlacement, GetWindowRect, IsIconic, IsZoomed, MINMAXINFO, SWP_NOACTIVATE,
    SWP_NOSIZE, SWP_NOZORDER, SendMessageW, SetWindowPos, WINDOWPLACEMENT, WINDOWPOS,
    WM_GETMINMAXINFO, WM_NCDESTROY, WM_WINDOWPOSCHANGING,
};

use super::{Rect, WindowState, WorkArea};

fn minimum(hwnd: HWND) -> POINT {
    let mut info = MINMAXINFO::default();
    // An toàn: SendMessageW đồng bộ, bộ đệm còn sống đến khi Tao trả lời.
    unsafe { SendMessageW(hwnd, WM_GETMINMAXINFO, 0, (&raw mut info) as LPARAM) };
    info.ptMinTrackSize
}

// Tao 0.38 tự xử lý WM_WINDOWPOSCHANGING. Áp dụng cùng ptMinTrackSize như lúc
// kéo cạnh cho cả SetWindowPos từ bên ngoài. Tao đã tính DPI, viền và tiêu đề.
unsafe extern "system" fn enforce_minimum(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    _data: usize,
) -> LRESULT {
    // An toàn: Windows cung cấp WINDOWPOS cho đúng thời gian xử lý thông điệp.
    unsafe {
        if msg == WM_WINDOWPOSCHANGING && lparam != 0 {
            let pos = &mut *(lparam as *mut WINDOWPOS);
            if pos.flags & SWP_NOSIZE == 0 && IsIconic(hwnd) == 0 && IsZoomed(hwnd) == 0 {
                let min = minimum(hwnd);
                pos.cx = pos.cx.max(min.x);
                pos.cy = pos.cy.max(min.y);
            }
        } else if msg == WM_NCDESTROY {
            RemoveWindowSubclass(hwnd, Some(enforce_minimum), id);
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }
}

pub(super) fn prepare(window: &WebviewWindow, state: Option<WindowState>) -> tauri::Result<()> {
    let hwnd = window.hwnd()?.0;
    // An toàn: chạy trên luồng sở hữu main, callback tĩnh không giữ dữ liệu mượn.
    if unsafe { SetWindowSubclass(hwnd, Some(enforce_minimum), 1, 0) } == 0 {
        eprintln!("Không thể gắn giới hạn kích thước cửa sổ");
    }
    let Some(state) = state else { return Ok(()) };
    let place = |frame: Rect| -> io::Result<()> {
        // An toàn: HWND của main còn sống. SWP_NOZORDER bỏ qua hWndInsertAfter.
        let ok = unsafe {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                frame.x,
                frame.y,
                frame.width,
                frame.height,
                SWP_NOACTIVATE | SWP_NOZORDER,
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    };
    let scale = window.scale_factor()?;
    place(state.normal)?;
    // WM_DPICHANGED có thể đổi cả khung. Đọc lại giới hạn trên màn hình đích
    // để khung cũ nhỏ hơn mức tối thiểu mới vẫn nằm giữa vùng làm việc.
    let min = minimum(hwnd);
    let mut frame = state.normal;
    if let Some(area) = state.work_area {
        if frame.width < min.x {
            frame.width = min.x;
            frame.x = area.x + (area.width - min.x).max(0) / 2;
        }
        if frame.height < min.y {
            frame.height = min.y;
            frame.y = area.y + (area.height - min.y).max(0) / 2;
        }
    }
    if frame != state.normal || scale != window.scale_factor()? {
        place(frame)?;
    }
    Ok(())
}

/// Quy đổi `rcNormalPosition` (workspace coordinates từ `GetWindowPlacement`) hoặc
/// `GetWindowRect` (screen coordinates) sang `WindowState` theo pixel vật lý.
///
/// Tài liệu Microsoft `WINDOWPLACEMENT` nêu `rcNormalPosition` dùng workspace coordinates
/// (tính cả thanh tác vụ) nhưng không quy định công thức đổi riêng cho đa màn hình.
/// WPF và Chromium cũng cộng `rcWork - rcMonitor` của màn chứa cửa sổ; giữ nguyên phép tính
/// theo màn hình hiện tại (`work_area - monitor_origin`), chưa đo hai màn hình thật
/// (`NOT_TESTED`).
fn window_state_from_native_rect(
    maximized: bool,
    rect: RECT,
    monitor_origin: (i32, i32),
    work_area: Rect,
) -> Option<WindowState> {
    let (dx, dy) = if maximized {
        (work_area.x - monitor_origin.0, work_area.y - monitor_origin.1)
    } else {
        (0, 0)
    };
    let normal = Rect {
        x: rect.left + dx,
        y: rect.top + dy,
        width: rect.right - rect.left,
        height: rect.bottom - rect.top,
    };
    (normal.width > 0 && normal.height > 0).then_some(WindowState {
        normal,
        maximized,
        work_area: Some(work_area),
    })
}

pub(super) fn snapshot(window: &WebviewWindow) -> Option<WindowState> {
    let hwnd = window.hwnd().ok()?.0;
    // An toàn: chỉ đọc HWND của main khi xử lý sự kiện, dùng bộ đệm trên ngăn xếp.
    if unsafe { IsIconic(hwnd) } != 0 {
        return None;
    }
    let maximized = unsafe { IsZoomed(hwnd) } != 0;
    let monitor = window.current_monitor().ok()??;
    let monitor_origin = (monitor.position().x, monitor.position().y);
    let work_area = WorkArea::from(&monitor).rect;
    let rect = if maximized {
        let mut placement = WINDOWPLACEMENT {
            length: size_of::<WINDOWPLACEMENT>() as u32,
            ..Default::default()
        };
        if unsafe { GetWindowPlacement(hwnd, &mut placement) } == 0 {
            return None;
        }
        placement.rcNormalPosition
    } else {
        let mut rect = RECT::default();
        if unsafe { GetWindowRect(hwnd, &mut rect) } == 0 {
            return None;
        }
        rect
    };
    window_state_from_native_rect(maximized, rect, monitor_origin, work_area)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, SWP_NOMOVE, WS_OVERLAPPEDWINDOW,
    };

    // Mô phỏng cách Tao trả giới hạn khung ngoài và tự xử lý WM_WINDOWPOSCHANGING.
    unsafe extern "system" fn constraints(
        hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM, id: usize, _: usize,
    ) -> LRESULT {
        // An toàn: chỉ gắn vào cửa sổ ẩn của bài thử trên cùng luồng.
        unsafe {
            match msg {
                WM_GETMINMAXINFO => {
                    (*(l as *mut MINMAXINFO)).ptMinTrackSize = POINT { x: 656, y: 519 };
                    return 0;
                }
                WM_WINDOWPOSCHANGING => return 0,
                WM_NCDESTROY => { RemoveWindowSubclass(hwnd, Some(constraints), id); }
                _ => {}
            }
            DefSubclassProc(hwnd, msg, w, l)
        }
    }

    #[test]
    fn set_window_pos_respects_track_size_on_hidden_hwnd() {
        // An toàn: tạo và hủy HWND riêng trên luồng thử, không hiện lên màn hình.
        unsafe {
            let hwnd = CreateWindowExW(
                0, windows_sys::w!("STATIC"), null(), WS_OVERLAPPEDWINDOW,
                0, 0, 900, 700, null_mut(), null_mut(), null_mut(), null(),
            );
            assert!(!hwnd.is_null());
            let simulated = SetWindowSubclass(hwnd, Some(constraints), 2, 0);
            let installed = SetWindowSubclass(hwnd, Some(enforce_minimum), 1, 0);
            let resized = SetWindowPos(
                hwnd, null_mut(), 0, 0, 300, 200, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE,
            );
            let mut rect = RECT::default();
            let measured = GetWindowRect(hwnd, &mut rect);
            DestroyWindow(hwnd);
            assert!(simulated != 0 && installed != 0 && resized != 0 && measured != 0);
            assert_eq!((rect.right - rect.left, rect.bottom - rect.top), (656, 519));
        }
    }

    #[test]
    fn window_state_from_native_rect_table_for_monitor_and_taskbar_layouts() {
        struct Case {
            label: &'static str,
            maximized: bool,
            raw: RECT,
            monitor_origin: (i32, i32),
            work_area: Rect,
            expected: Option<Rect>,
        }
        let mk_rect = |l, t, r, b| RECT { left: l, top: t, right: r, bottom: b };
        let cases = [
            Case {
                label: "primary_bottom_taskbar",
                maximized: true,
                raw: mk_rect(100, 80, 1100, 800),
                monitor_origin: (0, 0),
                work_area: Rect { x: 0, y: 0, width: 1920, height: 1040 },
                expected: Some(Rect { x: 100, y: 80, width: 1000, height: 720 }),
            },
            Case {
                label: "primary_top_taskbar",
                maximized: true,
                raw: mk_rect(100, 80, 1100, 800),
                monitor_origin: (0, 0),
                work_area: Rect { x: 0, y: 48, width: 1920, height: 1032 },
                expected: Some(Rect { x: 100, y: 128, width: 1000, height: 720 }),
            },
            Case {
                label: "primary_left_taskbar",
                maximized: true,
                raw: mk_rect(100, 80, 1100, 800),
                monitor_origin: (0, 0),
                work_area: Rect { x: 64, y: 0, width: 1856, height: 1080 },
                expected: Some(Rect { x: 164, y: 80, width: 1000, height: 720 }),
            },
            Case {
                label: "secondary_right_bottom_taskbar",
                maximized: true,
                raw: mk_rect(2020, 100, 3020, 820),
                monitor_origin: (1920, 0),
                work_area: Rect { x: 1920, y: 0, width: 1920, height: 1040 },
                expected: Some(Rect { x: 2020, y: 100, width: 1000, height: 720 }),
            },
            Case {
                label: "secondary_right_top_taskbar",
                maximized: true,
                raw: mk_rect(2020, 100, 3020, 820),
                monitor_origin: (1920, 0),
                work_area: Rect { x: 1920, y: 40, width: 1920, height: 1040 },
                expected: Some(Rect { x: 2020, y: 140, width: 1000, height: 720 }),
            },
            Case {
                label: "secondary_right_left_taskbar",
                maximized: true,
                raw: mk_rect(2020, 100, 3020, 820),
                monitor_origin: (1920, 0),
                work_area: Rect { x: 1980, y: 0, width: 1860, height: 1080 },
                expected: Some(Rect { x: 2080, y: 100, width: 1000, height: 720 }),
            },
            Case {
                label: "secondary_left_negative_coords_bottom_taskbar",
                maximized: true,
                raw: mk_rect(-1800, 90, -800, 810),
                monitor_origin: (-1920, 0),
                work_area: Rect { x: -1920, y: 0, width: 1920, height: 1040 },
                expected: Some(Rect { x: -1800, y: 90, width: 1000, height: 720 }),
            },
            Case {
                label: "secondary_left_negative_coords_top_taskbar",
                maximized: true,
                raw: mk_rect(-1800, 90, -800, 810),
                monitor_origin: (-1920, 0),
                work_area: Rect { x: -1920, y: 48, width: 1920, height: 1032 },
                expected: Some(Rect { x: -1800, y: 138, width: 1000, height: 720 }),
            },
            Case {
                label: "secondary_left_negative_coords_left_taskbar",
                maximized: true,
                raw: mk_rect(-1800, 90, -800, 810),
                monitor_origin: (-1920, 0),
                work_area: Rect { x: -1856, y: 0, width: 1856, height: 1080 },
                expected: Some(Rect { x: -1736, y: 90, width: 1000, height: 720 }),
            },
            Case {
                label: "secondary_above_negative_y_top_and_left_insets",
                maximized: true,
                raw: mk_rect(120, -980, 1120, -260),
                monitor_origin: (0, -1080),
                work_area: Rect { x: 40, y: -1032, width: 1880, height: 1032 },
                expected: Some(Rect { x: 160, y: -932, width: 1000, height: 720 }),
            },
            Case {
                label: "normal_state_does_not_apply_work_area_offset",
                maximized: false,
                raw: mk_rect(2020, 140, 3020, 860),
                monitor_origin: (1920, 0),
                work_area: Rect { x: 1980, y: 48, width: 1860, height: 1032 },
                expected: Some(Rect { x: 2020, y: 140, width: 1000, height: 720 }),
            },
            Case {
                label: "non_positive_size_returns_none",
                maximized: true,
                raw: mk_rect(100, 100, 100, 500),
                monitor_origin: (0, 0),
                work_area: Rect { x: 0, y: 48, width: 1920, height: 1032 },
                expected: None,
            },
        ];

        for case in cases {
            let actual = window_state_from_native_rect(
                case.maximized,
                case.raw,
                case.monitor_origin,
                case.work_area,
            );
            let expected = case.expected.map(|normal| WindowState {
                normal,
                maximized: case.maximized,
                work_area: Some(case.work_area),
            });
            assert_eq!(actual, expected, "case {}", case.label);
        }
    }
}
