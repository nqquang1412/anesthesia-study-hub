pub mod slice1;
pub mod spike;

use std::path::{Component, Path, PathBuf, Prefix};

pub(crate) fn reject_unsafe_path_syntax(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("empty or invalid file path".into());
    }
    if trimmed.starts_with(r"\\") || trimmed.starts_with("//") {
        return Err("UNC paths are not permitted".into());
    }

    let path = Path::new(trimmed);
    for comp in path.components() {
        match comp {
            Component::ParentDir => {
                return Err("parent path traversal (..) is not permitted".into());
            }
            Component::Prefix(prefix)
                if matches!(
                    prefix.kind(),
                    Prefix::UNC(_, _) | Prefix::VerbatimUNC(_, _)
                ) =>
            {
                return Err("UNC paths are not permitted".into());
            }
            _ => {}
        }
    }

    std::path::absolute(path).map_err(|e| format!("resolve path failed: {e}"))
}

fn check_android_containment(abs: &Path, android_allowed_dir: Option<&Path>) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        if let Some(allowed_dir) = android_allowed_dir {
            let abs_allowed = std::path::absolute(allowed_dir)
                .map_err(|e| format!("resolve allowed dir failed: {e}"))?;
            if !abs.starts_with(&abs_allowed) {
                return Err(format!(
                    "Android path must reside inside {}",
                    abs_allowed.display()
                ));
            }
        }
    }
    #[cfg(not(target_os = "android"))]
    let _ = (abs, android_allowed_dir);
    Ok(())
}

pub(crate) fn validate_input_file_path(
    raw: &str,
    android_allowed_dir: Option<&Path>,
) -> Result<PathBuf, String> {
    let abs = reject_unsafe_path_syntax(raw)?;
    if let Some(parent) = abs.parent()
        && let Ok(parent_md) = std::fs::symlink_metadata(parent)
        && crate::is_symlink_or_reparse(&parent_md)
    {
        return Err("symlinked parent directory is not permitted".into());
    }

    let md = std::fs::symlink_metadata(&abs)
        .map_err(|e| format!("cannot inspect file {}: {e}", abs.display()))?;
    if crate::is_symlink_or_reparse(&md) || !md.is_file() {
        return Err("target must be a regular non-symlink file".into());
    }

    check_android_containment(&abs, android_allowed_dir)?;
    Ok(abs)
}

pub(crate) fn validate_output_file_path(
    raw: &str,
    android_allowed_dir: Option<&Path>,
) -> Result<PathBuf, String> {
    let abs = reject_unsafe_path_syntax(raw)?;
    let parent = abs
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "destination path must have a valid parent directory".to_string())?;

    if let Ok(parent_md) = std::fs::symlink_metadata(parent)
        && (crate::is_symlink_or_reparse(&parent_md) || !parent_md.is_dir())
    {
        return Err("destination parent must be a real non-symlink directory".into());
    }

    if let Ok(md) = std::fs::symlink_metadata(&abs) {
        if crate::is_symlink_or_reparse(&md) {
            return Err("destination must not be a symlink or reparse point".into());
        }
        if md.is_dir() {
            return Err("destination path must not be a directory".into());
        }
    }

    check_android_containment(&abs, android_allowed_dir)?;
    Ok(abs)
}
