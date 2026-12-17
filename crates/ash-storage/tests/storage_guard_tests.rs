use ash_storage::{
    StorageError, compute_unix_available_bytes, query_available_disk_bytes,
    resolve_android_data_root, resolve_windows_data_root, validate_book_uuid,
    validate_safe_rel_path,
};

#[test]
fn rejects_forbidden_windows_roots_target_build_and_worktree() {
    let tmp = tempfile::tempdir().unwrap();
    for bad in ["target", "build", "worktrees"] {
        let dir = tmp.path().join(bad).join("repo");
        std::fs::create_dir_all(&dir).unwrap();
        let err = resolve_windows_data_root(&dir).unwrap_err();
        assert!(
            matches!(err, StorageError::ForbiddenRoot(_)),
            "expected ForbiddenRoot for {bad}"
        );
    }
    let worktree_git = tmp.path().join("wt_repo");
    std::fs::create_dir_all(&worktree_git).unwrap();
    std::fs::write(worktree_git.join(".git"), "gitdir: ../.git/worktrees/wt_repo\n").unwrap();
    assert!(matches!(
        resolve_windows_data_root(&worktree_git).unwrap_err(),
        StorageError::ForbiddenRoot(_)
    ));
}

#[cfg(unix)]
#[test]
fn rejects_symlink_in_data_root() {
    let tmp = tempfile::tempdir().unwrap();
    let real_target = tmp.path().join("real_target");
    std::fs::create_dir_all(&real_target).unwrap();
    let project = tmp.path().join("project");
    std::fs::create_dir_all(&project).unwrap();
    std::os::unix::fs::symlink(&real_target, project.join("data")).unwrap();
    assert!(matches!(
        resolve_windows_data_root(&project).unwrap_err(),
        StorageError::SymlinkDetected(_)
    ));
}

#[cfg(windows)]
#[test]
fn rejects_symlink_in_data_root() {
    let tmp = tempfile::tempdir().unwrap();
    let real_target = tmp.path().join("real_target");
    std::fs::create_dir_all(&real_target).unwrap();
    let project = tmp.path().join("project");
    std::fs::create_dir_all(&project).unwrap();
    let data_link = project.join("data");
    if std::os::windows::fs::symlink_dir(&real_target, &data_link).is_err() {
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&data_link)
            .arg(&real_target)
            .status()
            .unwrap();
        assert!(status.success());
    }
    assert!(matches!(
        resolve_windows_data_root(&project).unwrap_err(),
        StorageError::SymlinkDetected(_)
    ));
}

#[test]
fn creates_idempotent_layout_under_valid_project_root() {
    let tmp = tempfile::tempdir().unwrap();
    let l1 = resolve_windows_data_root(tmp.path()).unwrap();
    let l2 = resolve_windows_data_root(tmp.path()).unwrap();
    assert_eq!(l1, l2);
    assert!(l1.root.ends_with("data"));
    assert!(l1.library_books_dir.is_dir());
    assert!(l1.library_covers_dir.is_dir());
    assert!(l1.secrets_dir.is_dir());
}

#[test]
fn rejects_path_traversal_unc_and_invalid_book_uuid() {
    for bad in [
        "../secret.pdf",
        "/etc/passwd",
        r"\\server\share\a.pdf",
        r"C:\temp\a.pdf",
        "a\\..\\b",
    ] {
        assert!(matches!(
            validate_safe_rel_path(bad).unwrap_err(),
            StorageError::InvalidRelativePath(_)
        ));
    }
    assert!(validate_safe_rel_path("library/books/book.pdf").is_ok());
    assert!(matches!(
        validate_book_uuid("../escape").unwrap_err(),
        StorageError::InvalidBookUuid(_)
    ));
    assert!(validate_book_uuid("550e8400-e29b-41d4-a716-446655440000").is_ok());
}

#[test]
fn resolves_android_ash_data_subdir() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_android_data_root(tmp.path()).unwrap();
    assert!(layout.root.ends_with("ash_data"));
    assert!(layout.db_dir.is_dir());
    assert!(layout.library_books_dir.is_dir());
}

#[test]
fn t01_query_available_disk_bytes_handles_real_missing_file_symlink_and_arithmetic_bounds() {
    let tmp = tempfile::tempdir().unwrap();

    // Real directory returns caller-available bytes (> 0 on an active test volume).
    let avail = query_available_disk_bytes(tmp.path()).expect("real directory must succeed");
    assert!(avail > 0, "expected positive available bytes on test volume");

    // Empty path is rejected fail-closed.
    assert!(matches!(
        query_available_disk_bytes(std::path::Path::new("")).unwrap_err(),
        StorageError::ForbiddenRoot(_)
    ));

    // Missing directory returns Io(NotFound).
    let missing = tmp.path().join("does_not_exist");
    assert!(matches!(
        query_available_disk_bytes(&missing).unwrap_err(),
        StorageError::Io(e) if e.kind() == std::io::ErrorKind::NotFound
    ));

    // Regular file is rejected as non-directory.
    let regular_file = tmp.path().join("plain.txt");
    std::fs::write(&regular_file, b"hello").unwrap();
    assert!(matches!(
        query_available_disk_bytes(&regular_file).unwrap_err(),
        StorageError::ForbiddenRoot(_)
    ));

    // Symlink / Windows junction is rejected fail-closed.
    let real_target = tmp.path().join("real_target");
    std::fs::create_dir_all(&real_target).unwrap();
    let link_dir = tmp.path().join("link_dir");
    #[cfg(unix)]
    std::os::unix::fs::symlink(&real_target, &link_dir).unwrap();
    #[cfg(windows)]
    if std::os::windows::fs::symlink_dir(&real_target, &link_dir).is_err() {
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link_dir)
            .arg(&real_target)
            .status()
            .unwrap();
        assert!(status.success());
    }
    assert!(matches!(
        query_available_disk_bytes(&link_dir).unwrap_err(),
        StorageError::SymlinkDetected(_)
    ));

    // Pure Unix statvfs arithmetic helper: 0 bytes is distinct from error, fallback & overflow work.
    assert_eq!(compute_unix_available_bytes(0, 4096, 4096).unwrap(), 0);
    assert_eq!(compute_unix_available_bytes(10, 4096, 8192).unwrap(), 40_960);
    assert_eq!(compute_unix_available_bytes(10, 0, 8192).unwrap(), 81_920);
    assert!(matches!(
        compute_unix_available_bytes(10, 0, 0).unwrap_err(),
        StorageError::Io(e) if e.kind() == std::io::ErrorKind::InvalidData
    ));
    assert!(matches!(
        compute_unix_available_bytes(u64::MAX, 2, 2).unwrap_err(),
        StorageError::Io(e) if e.kind() == std::io::ErrorKind::InvalidData
    ));
}
