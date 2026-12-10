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
