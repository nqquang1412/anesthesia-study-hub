pub mod atomic;
pub mod secrets;

use std::fs;
use std::path::{Component, Path, PathBuf, Prefix};
use thiserror::Error;
use uuid::Uuid;

#[cfg(windows)]
use std::os::windows::fs::MetadataExt;

#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("forbidden storage root: {0}")]
    ForbiddenRoot(String),
    #[error("symlink or reparse point detected at {0}")]
    SymlinkDetected(PathBuf),
    #[error("invalid relative path: {0}")]
    InvalidRelativePath(String),
    #[error("invalid book uuid: {0}")]
    InvalidBookUuid(String),
    #[error("invalid secret alias: {0}")]
    InvalidSecretAlias(String),
    #[error("invalid sha256 digest: {0}")]
    InvalidSha256(String),
    #[error("sha256 digest mismatch: expected {expected}, actual {actual}")]
    DigestMismatch { expected: String, actual: String },
    #[error("secret seal failed: {0}")]
    SecretSealFailed(String),
    #[error("secret unseal failed: {0}")]
    SecretUnsealFailed(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StorageLayout {
    pub root: PathBuf,
    pub db_dir: PathBuf,
    pub library_books_dir: PathBuf,
    pub library_covers_dir: PathBuf,
    pub media_svg_dir: PathBuf,
    pub media_flashcards_dir: PathBuf,
    pub secrets_dir: PathBuf,
    pub backups_dir: PathBuf,
    pub tmp_dir: PathBuf,
}

pub(crate) fn is_symlink_or_reparse(md: &fs::Metadata) -> bool {
    #[cfg(windows)]
    if (md.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
        return true;
    }
    md.file_type().is_symlink()
}

pub(crate) fn check_existing_not_symlink(path: &Path, must_be_dir: bool) -> Result<(), StorageError> {
    match fs::symlink_metadata(path) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) {
                return Err(StorageError::SymlinkDetected(path.to_path_buf()));
            }
            if must_be_dir && !md.is_dir() {
                return Err(StorageError::ForbiddenRoot(format!(
                    "expected directory at {}",
                    path.display()
                )));
            }
            Ok(())
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(StorageError::Io(err)),
    }
}

fn ensure_real_dir(path: &Path) -> Result<(), StorageError> {
    match fs::symlink_metadata(path) {
        Ok(md) => {
            if is_symlink_or_reparse(&md) {
                return Err(StorageError::SymlinkDetected(path.to_path_buf()));
            }
            if !md.is_dir() {
                return Err(StorageError::ForbiddenRoot(format!(
                    "expected directory at {}",
                    path.display()
                )));
            }
            Ok(())
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir(path)?;
            let md = fs::symlink_metadata(path)?;
            if is_symlink_or_reparse(&md) {
                return Err(StorageError::SymlinkDetected(path.to_path_buf()));
            }
            Ok(())
        }
        Err(err) => Err(StorageError::Io(err)),
    }
}

fn build_layout(root: PathBuf) -> Result<StorageLayout, StorageError> {
    ensure_real_dir(&root)?;

    let db_dir = root.join("db");
    let library_dir = root.join("library");
    let library_books_dir = library_dir.join("books");
    let library_covers_dir = library_dir.join("covers");
    let media_dir = root.join("media");
    let media_svg_dir = media_dir.join("svg");
    let media_flashcards_dir = media_dir.join("flashcards");
    let secrets_dir = root.join("secrets");
    let backups_dir = root.join("backups");
    let tmp_dir = root.join("tmp");

    for dir in [
        &db_dir,
        &library_dir,
        &library_books_dir,
        &library_covers_dir,
        &media_dir,
        &media_svg_dir,
        &media_flashcards_dir,
        &secrets_dir,
        &backups_dir,
        &tmp_dir,
    ] {
        ensure_real_dir(dir)?;
    }

    Ok(StorageLayout {
        root,
        db_dir,
        library_books_dir,
        library_covers_dir,
        media_svg_dir,
        media_flashcards_dir,
        secrets_dir,
        backups_dir,
        tmp_dir,
    })
}

fn validate_windows_project_root_path(project_root: &Path) -> Result<PathBuf, StorageError> {
    if project_root.as_os_str().is_empty() {
        return Err(StorageError::ForbiddenRoot("empty project root".into()));
    }

    let abs_root = std::path::absolute(project_root)?;
    let mut last_normal: Option<String> = None;

    for comp in abs_root.components() {
        match comp {
            Component::Prefix(prefix) => match prefix.kind() {
                Prefix::UNC(_, _) | Prefix::VerbatimUNC(_, _) => {
                    return Err(StorageError::ForbiddenRoot(format!(
                        "UNC path is not permitted: {}",
                        abs_root.display()
                    )));
                }
                _ => {}
            },
            Component::ParentDir => {
                return Err(StorageError::ForbiddenRoot(format!(
                    "parent traversal is not permitted in root: {}",
                    abs_root.display()
                )));
            }
            Component::Normal(seg) => {
                let lower = seg.to_string_lossy().to_ascii_lowercase();
                if matches!(lower.as_str(), "target" | "build" | "worktrees") {
                    return Err(StorageError::ForbiddenRoot(format!(
                        "forbidden directory segment '{lower}' in {}",
                        abs_root.display()
                    )));
                }
                last_normal = Some(lower);
            }
            Component::RootDir | Component::CurDir => {}
        }
    }

    if let Some(leaf) = last_normal
        && leaf.ends_with("-worktrees")
    {
        return Err(StorageError::ForbiddenRoot(format!(
            "worktree container directory '{leaf}' is not permitted"
        )));
    }

    check_existing_not_symlink(&abs_root, true)?;

    let git_entry = abs_root.join(".git");
    if let Ok(md) = fs::symlink_metadata(&git_entry) {
        if is_symlink_or_reparse(&md) {
            return Err(StorageError::SymlinkDetected(git_entry));
        }
        if md.is_file() {
            return Err(StorageError::ForbiddenRoot(
                "git worktree root (.git file) is not permitted".into(),
            ));
        }
    }

    Ok(abs_root)
}

pub fn resolve_windows_data_root(project_root: &Path) -> Result<StorageLayout, StorageError> {
    let abs_root = validate_windows_project_root_path(project_root)?;
    if !abs_root.is_dir() {
        return Err(StorageError::ForbiddenRoot(format!(
            "project root does not exist: {}",
            abs_root.display()
        )));
    }
    let data_root = abs_root.join("data");
    build_layout(data_root)
}

pub fn resolve_android_data_root(app_files_dir: &Path) -> Result<StorageLayout, StorageError> {
    if app_files_dir.as_os_str().is_empty() {
        return Err(StorageError::ForbiddenRoot("empty android filesDir".into()));
    }
    let abs_dir = std::path::absolute(app_files_dir)?;
    check_existing_not_symlink(&abs_dir, true)?;
    if !abs_dir.is_dir() {
        return Err(StorageError::ForbiddenRoot(format!(
            "android filesDir does not exist: {}",
            abs_dir.display()
        )));
    }
    let ash_data_root = abs_dir.join("ash_data");
    build_layout(ash_data_root)
}

pub fn validate_book_uuid(raw: &str) -> Result<Uuid, StorageError> {
    if raw.is_empty()
        || raw.len() > 36
        || raw.contains('/')
        || raw.contains('\\')
        || raw.chars().any(char::is_whitespace)
    {
        return Err(StorageError::InvalidBookUuid(raw.to_string()));
    }
    Uuid::parse_str(raw).map_err(|_| StorageError::InvalidBookUuid(raw.to_string()))
}

pub fn validate_safe_rel_path(rel: &str) -> Result<PathBuf, StorageError> {
    if rel.is_empty() || rel.contains('\0') {
        return Err(StorageError::InvalidRelativePath(rel.to_string()));
    }
    if rel.starts_with('/') || rel.starts_with('\\') {
        return Err(StorageError::InvalidRelativePath(rel.to_string()));
    }

    let raw_path = Path::new(rel);
    for comp in raw_path.components() {
        match comp {
            Component::Prefix(_) | Component::RootDir | Component::ParentDir => {
                return Err(StorageError::InvalidRelativePath(rel.to_string()));
            }
            Component::CurDir | Component::Normal(_) => {}
        }
    }

    let mut clean = PathBuf::new();
    for seg in rel.split(['/', '\\']) {
        if seg.is_empty() || seg == "." || seg == ".." || seg.contains(':') {
            return Err(StorageError::InvalidRelativePath(rel.to_string()));
        }
        clean.push(seg);
    }

    if clean.as_os_str().is_empty() {
        return Err(StorageError::InvalidRelativePath(rel.to_string()));
    }

    Ok(clean)
}

/// Computes available disk bytes from POSIX `statvfs` block counters with checked arithmetic,
/// distinguishing `Ok(0)` available bytes from invalid zero block size or `u64` overflow.
pub fn compute_unix_available_bytes(
    f_bavail: u64,
    f_frsize: u64,
    f_bsize: u64,
) -> Result<u64, StorageError> {
    let unit = if f_frsize > 0 { f_frsize } else { f_bsize };
    if unit == 0 {
        return Err(StorageError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "filesystem reported zero block size",
        )));
    }
    f_bavail.checked_mul(unit).ok_or_else(|| {
        StorageError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "available disk space arithmetic overflow",
        ))
    })
}

/// Queries the caller-available free disk space in bytes for the volume containing `dir`.
///
/// Fails closed if `dir` does not exist, is a symlink/reparse point, or is not a real directory.
pub fn query_available_disk_bytes(dir: &Path) -> Result<u64, StorageError> {
    if dir.as_os_str().is_empty() {
        return Err(StorageError::ForbiddenRoot(
            "empty directory path for disk space query".into(),
        ));
    }
    let md = fs::symlink_metadata(dir)?;
    if is_symlink_or_reparse(&md) {
        return Err(StorageError::SymlinkDetected(dir.to_path_buf()));
    }
    if !md.is_dir() {
        return Err(StorageError::ForbiddenRoot(format!(
            "expected directory at {}",
            dir.display()
        )));
    }

    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

        let mut wide: Vec<u16> = dir.as_os_str().encode_wide().collect();
        if wide.contains(&0) {
            return Err(StorageError::InvalidRelativePath(
                "directory path contains interior NUL".into(),
            ));
        }
        wide.push(0);

        let mut free_bytes_available: u64 = 0;
        // SAFETY: `wide` is a valid NUL-terminated UTF-16 buffer for the duration of the call,
        // and `free_bytes_available` is a valid aligned `u64` output pointer.
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut free_bytes_available,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(StorageError::Io(std::io::Error::last_os_error()));
        }
        Ok(free_bytes_available)
    }

    #[cfg(unix)]
    {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;

        let c_path = CString::new(dir.as_os_str().as_bytes()).map_err(|_| {
            StorageError::InvalidRelativePath("directory path contains interior NUL".into())
        })?;
        let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
        // SAFETY: `c_path` is a valid NUL-terminated C string and `stat` is writable storage.
        let rc = unsafe { libc::statvfs(c_path.as_ptr(), &mut stat) };
        if rc != 0 {
            return Err(StorageError::Io(std::io::Error::last_os_error()));
        }
        let bavail = u64::try_from(stat.f_bavail).map_err(|_| {
            StorageError::Io(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "negative or unrepresentable statvfs f_bavail",
            ))
        })?;
        let frsize = u64::try_from(stat.f_frsize).map_err(|_| {
            StorageError::Io(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "negative or unrepresentable statvfs f_frsize",
            ))
        })?;
        let bsize = u64::try_from(stat.f_bsize).map_err(|_| {
            StorageError::Io(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "negative or unrepresentable statvfs f_bsize",
            ))
        })?;
        compute_unix_available_bytes(bavail, frsize, bsize)
    }

    #[cfg(not(any(windows, unix)))]
    {
        Err(StorageError::Io(std::io::Error::new(
            std::io::ErrorKind::Unsupported,
            "disk space query is unsupported on this platform",
        )))
    }
}
