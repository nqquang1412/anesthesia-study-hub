use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::SyncError;

pub const SYNC_FORMAT_V1: &str = "ASH_SYNC_V1";
pub const SYNC_SCHEMA_VERSION: i32 = 1;
pub const SYNC_MANIFEST_PATH: &str = "sync-manifest.json";
pub const DEFAULT_DRIVE_FOLDER_NAME: &str = "AnesthesiaStudyHub";
pub const MAX_SYNC_ENVELOPE_BYTES: usize = 32 * 1024 * 1024;
pub const MAX_SYNC_ENTRY_NAME_BYTES: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SyncStatusKind {
    Disabled,
    Ready,
    PausedAfterRestore,
    AuthRequired,
    Error,
}

impl SyncStatusKind {
    pub const fn as_db_str(self) -> &'static str {
        match self {
            Self::Disabled => "disabled",
            Self::Ready => "ready",
            Self::PausedAfterRestore => "paused_after_restore",
            Self::AuthRequired => "auth_required",
            Self::Error => "error",
        }
    }

    pub fn from_db_str(raw: &str) -> Self {
        match raw {
            "ready" => Self::Ready,
            "paused_after_restore" => Self::PausedAfterRestore,
            "auth_required" => Self::AuthRequired,
            "error" => Self::Error,
            _ => Self::Disabled,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncDeviceStatusDto {
    pub device_id: String,
    pub sync_status: SyncStatusKind,
    pub drive_folder_id: Option<String>,
    pub drive_folder_name: String,
    pub account_label: Option<String>,
    pub pending_outbox_count: i64,
    pub applied_events_count: i64,
    pub last_successful_sync_ms: Option<i64>,
    pub last_error_code: Option<String>,
    pub oauth_configured: bool,
    pub has_sealed_token: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncEventRecord {
    pub event_id: String,
    pub device_seq: i64,
    pub namespace: String,
    pub event_type: String,
    pub entity_key: String,
    pub payload: Value,
    pub payload_sha256: String,
    pub required_blob_sha256s: Vec<String>,
    pub created_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncEnvelope {
    pub format: String,
    pub schema_version: i32,
    pub source_device_id: String,
    pub generated_at_ms: i64,
    pub events: Vec<SyncEventRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncArchiveManifestFile {
    pub path: String,
    pub sha256: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncArchiveManifest {
    pub format: String,
    pub schema_version: i32,
    pub source_device_id: String,
    pub created_at_utc: String,
    pub files: Vec<SyncArchiveManifestFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeferredSyncSourceDto {
    pub kind: String,
    pub key: String,
    pub label: String,
    pub event_count: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncApplyReport {
    pub envelopes_processed: usize,
    pub events_applied: usize,
    pub events_skipped: usize,
    pub events_deferred: usize,
    pub blobs_imported: usize,
    pub fsrs_cards_replayed: usize,
    pub sessions_imported: usize,
    #[serde(default)]
    pub deferred_sources: Vec<DeferredSyncSourceDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSyncExportResult {
    pub archive_path: PathBuf,
    pub archive_sha256: String,
    pub archive_bytes: u64,
    pub event_count: usize,
    pub blob_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRunReport {
    pub uploaded_events: usize,
    pub uploaded_blobs: usize,
    pub pulled_envelopes: usize,
    pub apply_report: SyncApplyReport,
    pub synced_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteBookEntry {
    pub drive_file_id: String,
    pub name: String,
    pub size_bytes: u64,
    pub modified_time: Option<String>,
    pub ash_book_id: Option<String>,
    pub ash_sha256: Option<String>,
    pub local_present: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SyncEntryKind {
    Manifest,
    Envelope,
    Blob,
}

fn contains_forbidden_marker(lower: &str) -> bool {
    lower.contains(".sqlite")
        || lower.ends_with("-wal")
        || lower.ends_with("-shm")
        || lower.ends_with("-journal")
        || lower == "secrets"
        || lower.starts_with("secrets/")
        || lower.contains("/secrets/")
        || lower.starts_with("db/")
        || lower.contains("/db/")
        || lower.starts_with("library/books/")
}

pub fn validate_safe_sync_entry_name(name: &str) -> Result<SyncEntryKind, SyncError> {
    if name.is_empty()
        || name.len() > MAX_SYNC_ENTRY_NAME_BYTES
        || name.contains('\0')
        || name.contains('\\')
        || name.contains(':')
        || name.starts_with('/')
        || name.ends_with('/')
        || name.contains("//")
        || name.chars().any(char::is_control)
    {
        return Err(SyncError::ForbiddenContent(name.to_string()));
    }

    for seg in name.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." || seg.ends_with(' ') || seg.ends_with('.') {
            return Err(SyncError::ForbiddenContent(name.to_string()));
        }
    }

    let lower = name.to_ascii_lowercase();
    if contains_forbidden_marker(&lower) {
        return Err(SyncError::ForbiddenContent(name.to_string()));
    }

    if name == SYNC_MANIFEST_PATH {
        return Ok(SyncEntryKind::Manifest);
    }
    if name.starts_with("envelopes/") && lower.ends_with(".json") && name.split('/').count() == 2 {
        return Ok(SyncEntryKind::Envelope);
    }
    if name.starts_with("blobs/") && name.split('/').count() == 2 {
        let leaf = &name["blobs/".len()..];
        let Some((stem, ext)) = leaf.split_once('.') else {
            return Err(SyncError::ForbiddenContent(name.to_string()));
        };
        let valid_sha =
            stem.len() == 64 && stem.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        let valid_ext = matches!(ext, "png" | "jpg" | "webp");
        if valid_sha && valid_ext {
            return Ok(SyncEntryKind::Blob);
        }
    }

    Err(SyncError::ForbiddenContent(name.to_string()))
}

pub fn ensure_event_has_no_forbidden_payload(event: &SyncEventRecord) -> Result<(), SyncError> {
    let key_lower = event.entity_key.to_ascii_lowercase();
    if contains_forbidden_marker(&key_lower) {
        return Err(SyncError::ForbiddenContent(event.entity_key.clone()));
    }
    check_json_for_forbidden_values(&event.payload)
}

fn check_json_for_forbidden_values(value: &Value) -> Result<(), SyncError> {
    match value {
        Value::Object(map) => {
            for (k, v) in map {
                let kl = k.to_ascii_lowercase();
                if matches!(
                    kl.as_str(),
                    "filerelpath"
                        | "file_rel_path"
                        | "diskpath"
                        | "disk_path"
                        | "accesstoken"
                        | "access_token"
                        | "refreshtoken"
                        | "refresh_token"
                        | "clientsecret"
                        | "client_secret"
                        | "dpapi"
                ) {
                    return Err(SyncError::ForbiddenContent(format!(
                        "forbidden field '{k}' in sync payload"
                    )));
                }
                check_json_for_forbidden_values(v)?;
            }
            Ok(())
        }
        Value::Array(items) => {
            for item in items {
                check_json_for_forbidden_values(item)?;
            }
            Ok(())
        }
        Value::String(s) => {
            let lower = s.to_ascii_lowercase();
            if lower.contains("anesthesia.sqlite")
                || lower.ends_with(".sqlite-wal")
                || lower.ends_with(".sqlite-shm")
                || lower.ends_with(".dpapi")
                || lower.starts_with("c:\\")
                || lower.starts_with("d:\\")
                || lower.starts_with("/data/user/")
                || lower.starts_with("/storage/emulated/")
            {
                return Err(SyncError::ForbiddenContent(format!(
                    "forbidden local path or secret reference in sync payload: {s}"
                )));
            }
            Ok(())
        }
        _ => Ok(()),
    }
}
