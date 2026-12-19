use super::*;

const DESIRED: (f64, f64) = (1280.0, 820.0);

fn rect(x: i32, y: i32, width: i32, height: i32) -> Rect {
    Rect { x, y, width, height }
}

fn area(width: i32, height: i32, scale: f64) -> WorkArea {
    WorkArea { rect: rect(0, 0, width, height), scale }
}

fn first(monitor: WorkArea) -> WindowState {
    placement(monitor, monitor, &[monitor], DESIRED, None)
}

#[test]
fn config_keeps_logical_client_minimum_and_desired_size() {
    let config: tauri::Config = serde_json::from_str(include_str!("../../../tauri.conf.json")).unwrap();
    let main = crate::main_window_config(&config).unwrap();
    assert_eq!((main.width, main.height), DESIRED);
    assert_eq!((main.min_width, main.min_height), (Some(640.0), Some(480.0)));
    assert!(!main.create);
}

#[test]
fn first_launch_centers_outer_frame_in_physical_work_area() {
    // Trừ thanh tác vụ 40, 60 và 50 px khỏi chiều cao 768, 1080 và 1440.
    for (monitor, normal, maximized) in [
        (area(1366, 728, 1.0), rect(43, 0, 1280, 728), false),
        (area(1920, 1020, 1.5), rect(0, 0, 1920, 1020), true),
        (area(2560, 1390, 1.25), rect(480, 182, 1600, 1025), false),
        (area(1650, 1050, 1.5), rect(0, 0, 1650, 1050), false),
        (area(1649, 1100, 1.5), rect(0, 0, 1649, 1100), true),
    ] {
        assert_eq!(first(monitor), WindowState {
            normal,
            maximized,
            work_area: Some(monitor.rect),
        });
    }
}

#[test]
fn first_launch_uses_current_monitor_and_restore_preserves_negative_coordinates() {
    let primary = area(1366, 728, 1.0);
    let left = WorkArea { rect: rect(-1920, 48, 1920, 1032), scale: 1.0 };
    let both = [primary, left];
    let initial = placement(left, primary, &both, DESIRED, None);
    assert_eq!(initial.normal, rect(-1600, 154, 1280, 820));
    for maximized in [false, true] {
        let saved = WindowState {
            normal: rect(-1789, 92, 990, 800),
            maximized,
            work_area: Some(left.rect),
        };
        assert_eq!(placement(primary, primary, &both, DESIRED, Some(saved)), saved);
    }
}

#[test]
fn missing_monitor_or_thin_overlap_recenters_and_clamps_on_primary() {
    let primary = WorkArea { rect: rect(40, 0, 1326, 768), scale: 1.0 };
    let other = WorkArea { rect: rect(1366, 0, 1920, 1020), scale: 1.5 };
    for x in [-3000, -949, i32::MIN, i32::MAX] {
        let saved = WindowState {
            normal: rect(x, 100, 1000, 990),
            maximized: false,
            work_area: None,
        };
        let result = placement(other, primary, &[primary, other], DESIRED, Some(saved));
        assert_eq!(result.normal, rect(203, 0, 1000, 768));
    }
}

#[test]
fn restored_normal_on_small_screen_wins_over_first_launch_maximize() {
    let small = area(1920, 1020, 1.5);
    let saved = WindowState {
        normal: rect(80, 70, 1300, 860),
        maximized: false,
        work_area: Some(small.rect),
    };
    assert!(first(small).maximized);
    assert_eq!(placement(small, small, &[small], DESIRED, Some(saved)), saved);
}

#[test]
fn snap_keeps_invisible_borders_until_work_area_changes() {
    let desktop = area(1920, 1040, 1.0);
    let saved = WindowState {
        normal: rect(-7, 0, 974, 1047),
        maximized: false,
        work_area: Some(desktop.rect),
    };
    assert_eq!(placement(desktop, desktop, &[desktop], DESIRED, Some(saved)), saved);
    let smaller = area(1366, 728, 1.0);
    let adjusted = placement(smaller, smaller, &[smaller], DESIRED, Some(saved));
    assert_eq!(adjusted.normal, rect(0, 0, 974, 728));
}

#[test]
fn atomic_replacement_keeps_open_reader_and_leaves_no_temporary_file() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    assert_eq!(load(root).unwrap(), None);
    let before = first(area(1366, 728, 1.0));
    let after = first(area(1920, 1020, 1.5));
    save(root, before).unwrap();
    let old = fs::File::open(root.join(FILE_NAME)).unwrap();
    save(root, after).unwrap();
    assert_eq!(serde_json::from_reader::<_, WindowState>(old).unwrap(), before);
    assert_eq!(load(root).unwrap(), Some(after));
    assert_eq!(fs::read_dir(root).unwrap().count(), 1);
}

#[test]
fn corrupt_state_falls_back_and_is_preserved_even_if_corrupted_again() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let path = root.join(FILE_NAME);
    let monitor = area(1366, 728, 1.0);
    fs::write(&path, b"{").unwrap();
    let restored = placement(monitor, monitor, &[monitor], DESIRED, load(root).unwrap());
    assert_eq!(restored, first(monitor));
    assert!(!path.exists());
    let invalid = br#"{"x":0,"y":0,"width":0,"height":650,"maximized":true}"#;
    fs::write(&path, invalid).unwrap();
    save(root, restored).unwrap();
    assert_eq!(load(root).unwrap(), Some(restored));
    assert_eq!(fs::read(root.join("window-state.json.corrupt")).unwrap(), b"{");
    assert!(fs::read_dir(root).unwrap().any(|entry| {
        fs::read(entry.unwrap().path()).unwrap() == invalid
    }));
}

#[test]
fn close_flushes_latest_change_without_waiting_for_debounce() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let (tx, rx) = mpsc::channel();
    let (done, wait) = mpsc::sync_channel(0);
    let last = first(area(1920, 1020, 1.5));
    tx.send(Update::Changed(first(area(1366, 728, 1.0)))).unwrap();
    tx.send(Update::Changed(last)).unwrap();
    tx.send(Update::Flush(done)).unwrap();
    std::thread::scope(|scope| {
        scope.spawn(|| write_loop(root, rx));
        wait.recv_timeout(Duration::from_secs(5)).unwrap();
        drop(tx);
        assert_eq!(load(root).unwrap(), Some(last));
    });
}
