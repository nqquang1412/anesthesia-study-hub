pub mod analytics;
pub mod android;
pub mod backup;
pub mod diagnostics;
pub mod flashcards;
pub mod knowledge;
pub mod library;
pub mod qbank;
pub mod restore_runtime;
pub mod spike;
pub mod studio;
pub mod resources;
pub mod study;
pub mod sync;
pub mod ui_prefs;
pub mod window;

use ash_core::backup::{
    canonical_or_lexical, list_verified_backups, path_starts_with_platform, paths_equal_platform,
    validate_manual_backup_destination,
};
use ash_core::srs::SrsRating;
use ash_storage::StorageLayout;
use std::collections::HashSet;
use std::path::{Component, Path, PathBuf, Prefix};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SrsRatingParam(pub SrsRating);

impl<'de> serde::Deserialize<'de> for SrsRatingParam {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        struct SrsRatingVisitor;

        impl<'de> serde::de::Visitor<'de> for SrsRatingVisitor {
            type Value = SrsRatingParam;

            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("an SRS rating (1..=4 or 'again'|'hard'|'good'|'easy')")
            }

            fn visit_i64<E: serde::de::Error>(self, v: i64) -> Result<Self::Value, E> {
                i32::try_from(v)
                    .ok()
                    .and_then(SrsRating::from_i32)
                    .map(SrsRatingParam)
                    .ok_or_else(|| E::custom(format!("invalid SRS rating {v}; expected 1..=4")))
            }

            fn visit_u64<E: serde::de::Error>(self, v: u64) -> Result<Self::Value, E> {
                i32::try_from(v)
                    .ok()
                    .and_then(SrsRating::from_i32)
                    .map(SrsRatingParam)
                    .ok_or_else(|| E::custom(format!("invalid SRS rating {v}; expected 1..=4")))
            }

            fn visit_str<E: serde::de::Error>(self, v: &str) -> Result<Self::Value, E> {
                match v.trim().to_ascii_lowercase().as_str() {
                    "again" | "1" => Ok(SrsRatingParam(SrsRating::Again)),
                    "hard" | "2" => Ok(SrsRatingParam(SrsRating::Hard)),
                    "good" | "3" => Ok(SrsRatingParam(SrsRating::Good)),
                    "easy" | "4" => Ok(SrsRatingParam(SrsRating::Easy)),
                    _ => Err(E::custom(format!("invalid SRS rating '{v}'"))),
                }
            }
        }

        deserializer.deserialize_any(SrsRatingVisitor)
    }
}

pub(crate) fn current_epoch_ms() -> Result<i64, String> {
    let dur = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| format!("system clock error: {e}"))?;
    i64::try_from(dur.as_millis()).map_err(|_| "system clock overflow".to_string())
}

pub(crate) struct ScopedDirFileCleanupGuard(Option<PathBuf>);

impl ScopedDirFileCleanupGuard {
    pub(crate) fn new(raw_path: &str, allowed_dir: &Path) -> Self {
        let Ok(abs_file) = reject_unsafe_path_syntax(raw_path) else {
            return Self(None);
        };
        let Ok(abs_dir) = std::path::absolute(allowed_dir) else {
            return Self(None);
        };
        if abs_dir.components().any(|c| matches!(c, Component::ParentDir)) {
            return Self(None);
        }
        if path_is_strictly_inside_dir(&abs_file, &abs_dir) {
            Self(Some(abs_file))
        } else {
            Self(None)
        }
    }

    pub(crate) fn disarm(&mut self) {
        self.0 = None;
    }
}

impl Drop for ScopedDirFileCleanupGuard {
    fn drop(&mut self) {
        if let Some(path) = self.0.take()
            && let Some(parent) = path.parent()
            && let Ok(parent_md) = std::fs::symlink_metadata(parent)
            && !crate::is_symlink_or_reparse(&parent_md)
            && parent_md.is_dir()
            && let Ok(md) = std::fs::symlink_metadata(&path)
            && !crate::is_symlink_or_reparse(&md)
            && md.is_file()
        {
            let _ = std::fs::remove_file(path);
        }
    }
}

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

pub(crate) fn path_starts_with_dir(abs_path: &Path, abs_dir: &Path) -> bool {
    #[cfg(windows)]
    {
        let mut path_comps = abs_path.components();
        for dir_comp in abs_dir.components() {
            let Some(path_comp) = path_comps.next() else {
                return false;
            };
            let matches = match (path_comp, dir_comp) {
                (Component::Prefix(a), Component::Prefix(b)) => a
                    .as_os_str()
                    .to_string_lossy()
                    .eq_ignore_ascii_case(&b.as_os_str().to_string_lossy()),
                (Component::RootDir, Component::RootDir)
                | (Component::CurDir, Component::CurDir)
                | (Component::ParentDir, Component::ParentDir) => true,
                (Component::Normal(a), Component::Normal(b)) => {
                    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
                }
                _ => false,
            };
            if !matches {
                return false;
            }
        }
        true
    }
    #[cfg(not(windows))]
    {
        abs_path.starts_with(abs_dir)
    }
}

pub(crate) fn path_is_strictly_inside_dir(abs_path: &Path, abs_dir: &Path) -> bool {
    path_starts_with_dir(abs_path, abs_dir)
        && abs_path.components().count() > abs_dir.components().count()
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

/// Validates a single-segment internal `.zip` filename strictly inside `layout.backups_dir`,
/// rejecting symlinks/reparse points, traversal segments, and unverified archives (`5.8`, `T13`).
pub(crate) fn validate_internal_backup_zip_path(
    backups_dir: &Path,
    raw_file_name: &str,
) -> Result<(PathBuf, String), String> {
    if raw_file_name.is_empty()
        || raw_file_name != raw_file_name.trim()
        || raw_file_name.contains('\0')
        || raw_file_name.contains('/')
        || raw_file_name.contains('\\')
    {
        return Err("invalid_backup_archive".into());
    }
    let rel = Path::new(raw_file_name);
    let comps: Vec<Component<'_>> = rel.components().collect();
    if !matches!(comps.as_slice(), [Component::Normal(_)]) {
        return Err("invalid_backup_archive".into());
    }
    let lower = raw_file_name.to_ascii_lowercase();
    if !lower.ends_with(".zip") || lower == ".zip" {
        return Err("invalid_backup_archive".into());
    }

    let backups_md =
        std::fs::symlink_metadata(backups_dir).map_err(|_| "invalid_backup_archive".to_string())?;
    if crate::is_symlink_or_reparse(&backups_md) || !backups_md.is_dir() {
        return Err("invalid_backup_archive".into());
    }
    let candidate = backups_dir.join(raw_file_name);
    let cand_md =
        std::fs::symlink_metadata(&candidate).map_err(|_| "invalid_backup_archive".to_string())?;
    if crate::is_symlink_or_reparse(&cand_md) || !cand_md.is_file() {
        return Err("invalid_backup_archive".into());
    }

    let canon_backups =
        std::fs::canonicalize(backups_dir).map_err(|_| "invalid_backup_archive".to_string())?;
    let canon_candidate =
        std::fs::canonicalize(&candidate).map_err(|_| "invalid_backup_archive".to_string())?;
    if paths_equal_platform(&canon_candidate, &canon_backups)
        || !path_starts_with_platform(&canon_candidate, &canon_backups)
        || !canon_candidate
            .parent()
            .is_some_and(|p| paths_equal_platform(p, &canon_backups))
    {
        return Err("invalid_backup_archive".into());
    }

    let verified =
        list_verified_backups(backups_dir).map_err(|_| "invalid_backup_archive".to_string())?;
    let entry = verified
        .into_iter()
        .find(|e| e.file_name == raw_file_name)
        .ok_or_else(|| "invalid_backup_archive".to_string())?;
    Ok((entry.archive_path, entry.file_name))
}

/// Validates a manual backup/export ZIP target (`backup_create_archive`, `backup_export_zip_dialog`)
/// against reserved internal dirs, `.managed`, reserved prefixes, existing files in `backups_dir`,
/// and currently pinned internal backups WITHOUT modifying `check_android_containment` (`5.8`, `T13`, `T51`).
pub(crate) fn validate_manual_backup_output_path(
    layout: &StorageLayout,
    dest_zip: &Path,
    pinned_file_names: &HashSet<String>,
) -> Result<(), String> {
    validate_manual_backup_destination(&layout.backups_dir, dest_zip)
        .map_err(|_| "reserved_backup_name".to_string())?;

    let target_norm = canonical_or_lexical(dest_zip);
    for forbidden_dir in [
        &layout.db_dir,
        &layout.library_books_dir,
        &layout.library_covers_dir,
        &layout.media_svg_dir,
        &layout.media_flashcards_dir,
        &layout.secrets_dir,
        &layout.tmp_dir,
    ] {
        let dir_norm = canonical_or_lexical(forbidden_dir);
        if path_starts_with_platform(&target_norm, &dir_norm) {
            return Err("reserved_backup_name".into());
        }
    }

    let backups_norm = canonical_or_lexical(&layout.backups_dir);
    if path_starts_with_platform(&target_norm, &backups_norm) {
        if std::fs::symlink_metadata(dest_zip).is_ok() {
            return Err("reserved_backup_name".into());
        }
        if let Some(name) = dest_zip.file_name().and_then(|n| n.to_str())
            && pinned_file_names.iter().any(|p| {
                if cfg!(windows) {
                    p.eq_ignore_ascii_case(name)
                } else {
                    p == name
                }
            })
        {
            return Err("reserved_backup_name".into());
        }
    }

    Ok(())
}
