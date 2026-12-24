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
    assert_eq!(fs::read(root.join("window-state.json.1.corrupt")).unwrap(), b"{");
    assert_eq!(fs::read(root.join("window-state.json.2.corrupt")).unwrap(), invalid);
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

fn collect_generated_corrupt_contents(root: &Path) -> Vec<Vec<u8>> {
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
        if parse_corrupt_backup_name(name).is_some() {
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
fn corrupt_backups_keep_at_most_three_newest_across_repeated_failures() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let path = root.join(FILE_NAME);
    for payload in [b"{v1", b"{v2", b"{v3", b"{v4", b"{v5"] {
        fs::write(&path, payload).unwrap();
        assert_eq!(load(root).unwrap(), None);
        assert!(!path.exists());
    }
    assert!(!root.join("window-state.json.1.corrupt").exists());
    assert!(!root.join("window-state.json.2.corrupt").exists());
    assert_eq!(fs::read(root.join("window-state.json.3.corrupt")).unwrap(), b"{v3");
    assert_eq!(fs::read(root.join("window-state.json.4.corrupt")).unwrap(), b"{v4");
    assert_eq!(fs::read(root.join("window-state.json.5.corrupt")).unwrap(), b"{v5");
    assert_eq!(
        collect_generated_corrupt_contents(root),
        vec![b"{v3".to_vec(), b"{v4".to_vec(), b"{v5".to_vec()]
    );
}

#[test]
fn corrupt_backups_preserve_newest_when_mtime_ties_or_clock_rolls_back() {
    use std::time::SystemTime;

    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let now = SystemTime::now();

    // Mô phỏng đồng hồ từng chạy trước 1 giờ rồi bị lùi lại.
    let f1 = root.join("window-state.json.corrupt");
    let f2 = root.join(format!("window-state.json.{}.corrupt", uuid::Uuid::new_v4()));
    let f3 = root.join(format!("window-state.json.{}.corrupt", uuid::Uuid::new_v4()));
    fs::write(&f1, b"old1").unwrap();
    fs::write(&f2, b"old2").unwrap();
    fs::write(&f3, b"old3").unwrap();
    set_mtime(&f1, now + Duration::from_secs(3600));
    set_mtime(&f2, now + Duration::from_secs(3605));
    set_mtime(&f3, now + Duration::from_secs(3610));

    // Bản hỏng mới 4 có mtime cũ hơn nhiều so với 3 bản đang có.
    let path = root.join(FILE_NAME);
    fs::write(&path, b"new4").unwrap();
    set_mtime(&path, now - Duration::from_secs(3600));
    assert_eq!(load(root).unwrap(), None);
    assert_eq!(
        collect_generated_corrupt_contents(root),
        vec![b"new4".to_vec(), b"old2".to_vec(), b"old3".to_vec()]
    );

    // Lần hỏng thứ 5 khi đồng hồ vẫn lùi: new4 phải sống sót, old2 bị xóa.
    fs::write(&path, b"new5").unwrap();
    set_mtime(&path, now - Duration::from_secs(3500));
    assert_eq!(load(root).unwrap(), None);
    assert_eq!(
        collect_generated_corrupt_contents(root),
        vec![b"new4".to_vec(), b"new5".to_vec(), b"old3".to_vec()]
    );

    // Trường hợp 4 tệp trùng tuyệt đối mtime + 1 tệp mới cùng mtime đó.
    let tmp_tied = tempfile::tempdir().unwrap();
    let tied_root = tmp_tied.path();
    let same = now - Duration::from_secs(60);
    for (idx, payload) in [b"t1", b"t2", b"t3", b"t4"].into_iter().enumerate() {
        let p = if idx == 0 {
            tied_root.join("window-state.json.corrupt")
        } else {
            tied_root.join(format!("window-state.json.{}.corrupt", uuid::Uuid::new_v4()))
        };
        fs::write(&p, payload).unwrap();
        set_mtime(&p, same);
    }
    let tied_state = tied_root.join(FILE_NAME);
    fs::write(&tied_state, b"t5-newest").unwrap();
    set_mtime(&tied_state, same);
    assert_eq!(load(tied_root).unwrap(), None);
    let kept = collect_generated_corrupt_contents(tied_root);
    assert_eq!(kept.len(), 3);
    assert!(kept.contains(&b"t5-newest".to_vec()));
}

#[test]
fn corrupt_pruning_ignores_unrelated_files_ui_prefs_subdirs_and_junctions() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("data");
    let outside = tmp.path().join("outside");
    let subdir = root.join("sub");
    fs::create_dir_all(&subdir).unwrap();
    fs::create_dir_all(&outside).unwrap();

    let outside_file = outside.join("keep.txt");
    fs::write(&outside_file, b"outside-keep").unwrap();

    let ui_prefs_1 = root.join("ui-prefs.json.corrupt");
    let ui_prefs_2 = root.join(format!("ui-prefs.json.{}.corrupt", uuid::Uuid::new_v4()));
    let ui_prefs_3 = root.join("ui-prefs.json.1.corrupt");
    let manual = root.join("window-state.json.manual.corrupt");
    let zero_seq = root.join("window-state.json.0.corrupt");
    let leading_zero = root.join("window-state.json.01.corrupt");
    let overflow_seq = root.join("window-state.json.18446744073709551616.corrupt");
    let non_rfc_uuid =
        root.join("window-state.json.00000000-0000-4000-0000-000000000000.corrupt");
    let empty_id = root.join("window-state.json..corrupt");
    let upper_uuid = root.join(format!(
        "window-state.json.{}.corrupt",
        uuid::Uuid::new_v4().hyphenated().to_string().to_ascii_uppercase()
    ));
    let sub_corrupt = subdir.join("window-state.json.1.corrupt");
    let dir_named_corrupt = root.join("window-state.json.999.corrupt");
    let dir_child = dir_named_corrupt.join("inside.txt");

    fs::write(&ui_prefs_1, b"ui-prefs-1").unwrap();
    fs::write(&ui_prefs_2, b"ui-prefs-2").unwrap();
    fs::write(&ui_prefs_3, b"ui-prefs-3").unwrap();
    fs::write(&manual, b"manual").unwrap();
    fs::write(&zero_seq, b"zero").unwrap();
    fs::write(&leading_zero, b"leading-zero").unwrap();
    fs::write(&overflow_seq, b"overflow").unwrap();
    fs::write(&non_rfc_uuid, b"non-rfc4122").unwrap();
    fs::write(&empty_id, b"empty").unwrap();
    fs::write(&upper_uuid, b"upper").unwrap();
    fs::write(&sub_corrupt, b"sub").unwrap();
    fs::create_dir_all(&dir_named_corrupt).unwrap();
    fs::write(&dir_child, b"inside").unwrap();

    // Tạo directory junction trên Windows mang đúng mẫu tên để chắc chắn không theo/không xóa.
    struct JunctionGuard(PathBuf);
    impl Drop for JunctionGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir(&self.0);
        }
    }
    let junction_path = root.join("window-state.json.1000.corrupt");
    let status = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&junction_path)
        .arg(&outside)
        .output()
        .unwrap();
    assert!(status.status.success(), "mklink /J failed");
    let _junction_guard = JunctionGuard(junction_path.clone());
    assert!(crate::is_symlink_or_reparse(
        &fs::symlink_metadata(&junction_path).unwrap()
    ));

    // Nếu thư mục gốc chính là junction, prune_corrupt_backups tuyệt đối không xóa tệp bên trong.
    let root_junction = tmp.path().join("data-junction");
    let status_root = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&root_junction)
        .arg(&root)
        .output()
        .unwrap();
    assert!(status_root.status.success(), "mklink /J root failed");
    let _root_junction_guard = JunctionGuard(root_junction.clone());

    // Nếu số đầu window-state.json.1.corrupt là junction, load() phải né sang số 2 mà không ghi đè.
    let default_junc_dir = tmp.path().join("default-junc");
    fs::create_dir_all(&default_junc_dir).unwrap();
    let seq1_junc = default_junc_dir.join("window-state.json.1.corrupt");
    let status_default = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&seq1_junc)
        .arg(&outside)
        .output()
        .unwrap();
    assert!(status_default.status.success(), "mklink /J seq1 failed");
    let _default_junc_guard = JunctionGuard(seq1_junc.clone());
    fs::write(default_junc_dir.join(FILE_NAME), b"{fallback").unwrap();
    assert_eq!(load(&default_junc_dir).unwrap(), None);
    assert_eq!(
        fs::read(default_junc_dir.join("window-state.json.2.corrupt")).unwrap(),
        b"{fallback"
    );
    assert!(fs::symlink_metadata(&seq1_junc).is_ok());

    let state_path = root.join(FILE_NAME);
    for payload in [b"{c1", b"{c2", b"{c3", b"{c4"] {
        fs::write(&state_path, payload).unwrap();
        assert_eq!(load(&root).unwrap(), None);
    }

    assert_eq!(
        collect_generated_corrupt_contents(&root),
        vec![b"{c2".to_vec(), b"{c3".to_vec(), b"{c4".to_vec()]
    );
    // Tạo thêm 1 bản hỏng hợp lệ trực tiếp để vượt ngưỡng 3 rồi gọi prune qua junction gốc:
    // phải bỏ qua hoàn toàn vì root là junction.
    let extra = root.join("window-state.json.2000.corrupt");
    fs::write(&extra, b"{c5-via-junction-check").unwrap();
    prune_corrupt_backups(&root_junction, &extra);
    assert_eq!(collect_generated_corrupt_contents(&root).len(), 4);

    assert_eq!(fs::read(&ui_prefs_1).unwrap(), b"ui-prefs-1");
    assert_eq!(fs::read(&ui_prefs_2).unwrap(), b"ui-prefs-2");
    assert_eq!(fs::read(&ui_prefs_3).unwrap(), b"ui-prefs-3");
    assert_eq!(fs::read(&manual).unwrap(), b"manual");
    assert_eq!(fs::read(&zero_seq).unwrap(), b"zero");
    assert_eq!(fs::read(&leading_zero).unwrap(), b"leading-zero");
    assert_eq!(fs::read(&overflow_seq).unwrap(), b"overflow");
    assert_eq!(fs::read(&non_rfc_uuid).unwrap(), b"non-rfc4122");
    assert_eq!(fs::read(&empty_id).unwrap(), b"empty");
    assert_eq!(fs::read(&upper_uuid).unwrap(), b"upper");
    assert_eq!(fs::read(&sub_corrupt).unwrap(), b"sub");
    assert_eq!(fs::read(&dir_child).unwrap(), b"inside");
    assert!(fs::symlink_metadata(&junction_path).is_ok());
    assert_eq!(fs::read(&outside_file).unwrap(), b"outside-keep");
}

#[test]
fn corrupt_pruning_ignores_delete_error_and_does_not_fail_load() {
    use std::os::windows::fs::OpenOptionsExt;
    use std::time::SystemTime;

    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let now = SystemTime::now();

    let locked = root.join("window-state.json.corrupt");
    let deletable = root.join(format!("window-state.json.{}.corrupt", uuid::Uuid::new_v4()));
    let keep_a = root.join(format!("window-state.json.{}.corrupt", uuid::Uuid::new_v4()));
    let keep_b = root.join(format!("window-state.json.{}.corrupt", uuid::Uuid::new_v4()));
    fs::write(&locked, b"locked-oldest").unwrap();
    fs::write(&deletable, b"deletable-2nd").unwrap();
    fs::write(&keep_a, b"keep-a").unwrap();
    fs::write(&keep_b, b"keep-b").unwrap();
    set_mtime(&locked, now - Duration::from_secs(400));
    set_mtime(&deletable, now - Duration::from_secs(300));
    set_mtime(&keep_a, now - Duration::from_secs(200));
    set_mtime(&keep_b, now - Duration::from_secs(100));

    // Giữ handle độc quyền để remove_file thất bại trên tệp cũ nhất.
    let guard = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&locked)
        .unwrap();

    let state_path = root.join(FILE_NAME);
    fs::write(&state_path, b"latest").unwrap();
    assert_eq!(load(root).unwrap(), None);
    assert!(!state_path.exists());
    assert!(locked.exists());
    assert!(!deletable.exists());
    drop(guard);
    let kept = collect_generated_corrupt_contents(root);
    assert_eq!(
        kept,
        vec![
            b"keep-a".to_vec(),
            b"keep-b".to_vec(),
            b"latest".to_vec(),
            b"locked-oldest".to_vec(),
        ]
    );
}

#[test]
fn corrupt_backup_does_not_mutate_hard_link_mtime_or_content() {
    use std::time::SystemTime;

    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("data");
    let outside = tmp.path().join("outside");
    fs::create_dir_all(&root).unwrap();
    fs::create_dir_all(&outside).unwrap();

    let now = SystemTime::now();
    let orig_mtime = now - Duration::from_secs(7200);
    let outside_file = outside.join("linked-target.txt");
    fs::write(&outside_file, b"{hardlink-payload").unwrap();
    set_mtime(&outside_file, orig_mtime);
    let recorded_mtime = fs::metadata(&outside_file).unwrap().modified().unwrap();

    // 3 bản tên cũ có mtime tương lai để ép mã cũ chạy set_modified.
    for (idx, payload) in [b"f1", b"f2", b"f3"].into_iter().enumerate() {
        let p = if idx == 0 {
            root.join("window-state.json.corrupt")
        } else {
            root.join(format!("window-state.json.{}.corrupt", uuid::Uuid::new_v4()))
        };
        fs::write(&p, payload).unwrap();
        set_mtime(&p, now + Duration::from_secs(3600 + idx as u64 * 5));
    }

    let state_path = root.join(FILE_NAME);
    fs::hard_link(&outside_file, &state_path).unwrap();
    assert_eq!(load(&root).unwrap(), None);
    assert_eq!(fs::read(&outside_file).unwrap(), b"{hardlink-payload");
    assert_eq!(
        fs::metadata(&outside_file).unwrap().modified().unwrap(),
        recorded_mtime
    );
}

#[test]
fn corrupt_backups_preserve_readonly_order_when_clock_rolls_back() {
    use std::time::SystemTime;

    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let now = SystemTime::now();

    let f1 = root.join("window-state.json.corrupt");
    let f2 = root.join(format!("window-state.json.{}.corrupt", uuid::Uuid::new_v4()));
    let f3 = root.join(format!("window-state.json.{}.corrupt", uuid::Uuid::new_v4()));
    fs::write(&f1, b"old1").unwrap();
    fs::write(&f2, b"old2").unwrap();
    fs::write(&f3, b"old3").unwrap();
    set_mtime(&f1, now + Duration::from_secs(3600));
    set_mtime(&f2, now + Duration::from_secs(3605));
    set_mtime(&f3, now + Duration::from_secs(3610));

    let path = root.join(FILE_NAME);
    fs::write(&path, b"ro4").unwrap();
    set_mtime(&path, now - Duration::from_secs(3600));
    let orig_perms = fs::metadata(&path).unwrap().permissions();
    let mut ro_perms = orig_perms.clone();
    ro_perms.set_readonly(true);
    fs::set_permissions(&path, ro_perms).unwrap();
    assert_eq!(load(root).unwrap(), None);

    fs::write(&path, b"new5").unwrap();
    set_mtime(&path, now - Duration::from_secs(3500));
    assert_eq!(load(root).unwrap(), None);

    // Khôi phục quyền gốc trước khi đọc/dọn thư mục tạm.
    for entry in fs::read_dir(root).unwrap().flatten() {
        let p = entry.path();
        if let Ok(md) = fs::metadata(&p)
            && md.permissions().readonly()
        {
            let _ = fs::set_permissions(&p, orig_perms.clone());
        }
    }

    assert!(!f1.exists());
    assert!(!f2.exists());
    assert!(f3.exists());
    assert_eq!(fs::read(root.join("window-state.json.1.corrupt")).unwrap(), b"ro4");
    assert_eq!(fs::read(root.join("window-state.json.2.corrupt")).unwrap(), b"new5");
    assert_eq!(
        collect_generated_corrupt_contents(root),
        vec![b"new5".to_vec(), b"old3".to_vec(), b"ro4".to_vec()]
    );
}

#[test]
fn corrupt_name_rejects_non_rfc4122_uuid_leading_zero_overflow_and_uppercase() {
    let valid_v4 = format!("window-state.json.{}.corrupt", uuid::Uuid::new_v4());
    assert_eq!(parse_corrupt_backup_name("window-state.json.corrupt"), Some(CorruptKind::Legacy));
    assert_eq!(parse_corrupt_backup_name(&valid_v4), Some(CorruptKind::Legacy));
    assert_eq!(parse_corrupt_backup_name("window-state.json.1.corrupt"), Some(CorruptKind::Sequenced(1)));
    assert_eq!(
        parse_corrupt_backup_name(&format!("window-state.json.{}.corrupt", u64::MAX)),
        Some(CorruptKind::Sequenced(u64::MAX))
    );

    let upper_v4 = format!(
        "window-state.json.{}.corrupt",
        uuid::Uuid::new_v4().hyphenated().to_string().to_ascii_uppercase()
    );
    for rejected in [
        "window-state.json.00000000-0000-4000-0000-000000000000.corrupt",
        "window-state.json.0.corrupt",
        "window-state.json.01.corrupt",
        "window-state.json.007.corrupt",
        "window-state.json.+1.corrupt",
        "window-state.json.18446744073709551616.corrupt",
        "window-state.json.99999999999999999999999999999.corrupt",
        "WINDOW-STATE.JSON.CORRUPT",
        "WINDOW-STATE.JSON.1.CORRUPT",
        upper_v4.as_str(),
        "ui-prefs.json.corrupt",
        "ui-prefs.json.1.corrupt",
    ] {
        assert_eq!(parse_corrupt_backup_name(rejected), None, "should reject {rejected}");
    }

    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let non_rfc = root.join("window-state.json.00000000-0000-4000-0000-000000000000.corrupt");
    fs::write(&non_rfc, b"non-rfc4122").unwrap();
    set_mtime(&non_rfc, std::time::SystemTime::UNIX_EPOCH + Duration::from_secs(10));

    let path = root.join(FILE_NAME);
    for payload in [b"{a1", b"{a2", b"{a3", b"{a4"] {
        fs::write(&path, payload).unwrap();
        assert_eq!(load(root).unwrap(), None);
    }
    // Tệp mang UUID không phải variant RFC4122 tuyệt đối không bị xóa.
    assert_eq!(fs::read(&non_rfc).unwrap(), b"non-rfc4122");

    // Kiểm tra xử lý tràn khi đã tồn tại bản mang số u64::MAX: không panic, không ghi đè, giữ tối đa 3.
    let tmp_max = tempfile::tempdir().unwrap();
    let max_root = tmp_max.path();
    let max_file = max_root.join(format!("window-state.json.{}.corrupt", u64::MAX));
    fs::write(&max_file, b"at-max").unwrap();
    let max_state = max_root.join(FILE_NAME);
    for payload in [b"{m1", b"{m2", b"{m3"] {
        fs::write(&max_state, payload).unwrap();
        assert_eq!(load(max_root).unwrap(), None);
    }
    assert_eq!(fs::read(&max_file).unwrap(), b"at-max");
    let kept = collect_generated_corrupt_contents(max_root);
    assert_eq!(kept.len(), 3);
    assert!(kept.contains(&b"at-max".to_vec()));
    assert!(kept.contains(&b"{m3".to_vec()));
}
