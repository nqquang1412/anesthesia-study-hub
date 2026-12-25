use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

pub(crate) const MAX_CORRUPT_BACKUPS: usize = 3;
const CORRUPT_SUFFIX: &str = ".corrupt";

pub(crate) fn is_corrupt_backup_name(base_file_name: &str, name: &str) -> bool {
    let Some(rest) = name.strip_prefix(base_file_name) else {
        return false;
    };
    if rest == CORRUPT_SUFFIX {
        return true;
    }
    rest.strip_prefix('.')
        .and_then(|s| s.strip_suffix(CORRUPT_SUFFIX))
        .is_some_and(|id| {
            uuid::Uuid::try_parse(id).is_ok_and(|u| {
                u.get_version() == Some(uuid::Version::Random)
                    && u.get_variant() == uuid::Variant::RFC4122
                    && u.hyphenated().to_string() == id
            })
        })
}

#[cfg(windows)]
pub(crate) fn has_corrupt_backup(root: &Path, base_file_name: &str) -> bool {
    let Ok(root_md) = fs::symlink_metadata(root) else {
        return false;
    };
    if crate::is_symlink_or_reparse(&root_md) || !root_md.is_dir() {
        return false;
    }
    let Ok(read_dir) = fs::read_dir(root) else {
        return false;
    };
    for entry in read_dir.flatten() {
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if !is_corrupt_backup_name(base_file_name, &name) {
            continue;
        }
        if let Ok(md) = fs::symlink_metadata(entry.path())
            && !crate::is_symlink_or_reparse(&md)
            && md.is_file()
        {
            return true;
        }
    }
    false
}

pub(crate) fn rotate_corrupt_file(
    root: &Path,
    base_file_name: &str,
    error_label: &str,
) -> io::Result<PathBuf> {
    let path = root.join(base_file_name);
    let backup = root.join(format!(
        "{base_file_name}.{}{CORRUPT_SUFFIX}",
        uuid::Uuid::new_v4()
    ));
    fs::rename(path, &backup)?;
    prune_corrupt_backups(root, base_file_name, &backup, error_label);
    Ok(backup)
}

pub(crate) fn prune_corrupt_backups(
    root: &Path,
    base_file_name: &str,
    newest: &Path,
    error_label: &str,
) {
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
    let mut entries: Vec<(bool, Option<SystemTime>, String, PathBuf)> = Vec::new();
    for entry in read_dir.flatten() {
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if !is_corrupt_backup_name(base_file_name, &name) {
            continue;
        }
        let path = entry.path();
        let Ok(md) = fs::symlink_metadata(&path) else {
            continue;
        };
        if crate::is_symlink_or_reparse(&md) || !md.is_file() {
            continue;
        }
        let is_newest = newest_name == Some(name.as_str());
        entries.push((is_newest, md.modified().ok(), name, path));
    }
    if entries.len() <= MAX_CORRUPT_BACKUPS {
        return;
    }
    // Đồng hồ lùi hoặc mtime trùng có thể làm chọn khác thứ tự thật giữa các bản cũ;
    // vô hại vì bản vừa tạo luôn được giữ.
    entries.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| b.1.cmp(&a.1))
            .then_with(|| b.2.cmp(&a.2))
    });
    for (_, _, _, path) in &entries[MAX_CORRUPT_BACKUPS..] {
        let Ok(md) = fs::symlink_metadata(path) else {
            continue;
        };
        if crate::is_symlink_or_reparse(&md) || !md.is_file() {
            continue;
        }
        if let Err(error) = fs::remove_file(path) {
            eprintln!("Không thể xóa bản {error_label} hỏng cũ: {error}");
        }
    }
}
