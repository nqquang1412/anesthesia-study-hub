use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use ash_core::db::ensure_sync_device_state;
use ash_core::resources;

fn resource_error(e: impl std::fmt::Display) -> SyncError {
    SyncError::InvalidEnvelope(format!("OSCE & Sổ tay: {e}"))
}

#[derive(Debug,Clone)]
struct ResourceExchange {
    downloaded: Vec<Vec<u8>>,
    sent: Vec<(i64,String)>,
}

use ash_core::library::PdfEngine;
use ash_core::library::store::{BookImportResult, register_imported_pdf_in_library};
use ash_storage::{StorageLayout, validate_safe_rel_path};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

use crate::SyncError;
use crate::backfill::backfill_local_state_to_outbox;
use crate::http::{
    HttpBody, HttpMethod, HttpRequest, HttpResponse, MAX_REMOTE_BOOK_DOWNLOAD_BYTES, SyncHttpClient,
    build_multipart_related, escape_drive_query_literal, percent_encode, validate_google_https_url,
};
use crate::local_zip::{is_symlink_or_reparse, load_all_outbox_events, stream_file_sha256};
use crate::merge::apply_sync_envelope;
use crate::model::{
    MAX_SYNC_ENVELOPE_BYTES, RemoteBookEntry, SYNC_FORMAT_V1, SYNC_SCHEMA_VERSION, SyncApplyReport,
    SyncDeviceStatusDto, SyncEnvelope, SyncEventRecord, SyncRunReport, SyncStatusKind,
    validate_safe_sync_entry_name,
};
use crate::oauth::{
    OAuthBuildConfig, OAuthTokenStore, SealedOAuthToken, ensure_valid_access_token,
    refresh_access_token,
};

const DRIVE_FILES_URL: &str = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_URL: &str = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER_MIME: &str = "application/vnd.google-apps.folder";
const MAX_BLOB_DOWNLOAD_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DriveFileListResponse {
    #[serde(default)]
    files: Vec<DriveFileMeta>,
    #[serde(default)]
    next_page_token: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DriveFileMeta {
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    size: Option<String>,
    #[serde(default)]
    modified_time: Option<String>,
    #[serde(default)]
    trashed: Option<bool>,
    #[serde(default)]
    app_properties: HashMap<String, String>,
}

#[derive(Debug, Clone)]
pub struct PreparedSyncBlob {
    pub sha256: String,
    pub ext: String,
    pub disk_path: PathBuf,
}

#[derive(Debug, Clone)]
pub struct PreparedSyncSnapshot {
    resources: Vec<(i64,String)>,
    pub device_id: String,
    pub cached_root_folder_id: Option<String>,
    pub events: Vec<SyncEventRecord>,
    pub pending_count: usize,
    pub max_seq: i64,
    pub existing_local_blob_shas: HashSet<String>,
    pub blobs_to_upload: Vec<PreparedSyncBlob>,
}

#[derive(Debug, Clone)]
pub struct SyncHttpOutput {
    resources: Result<ResourceExchange,String>,
    device_id: String,
    pub root_folder_id: String,
    pub uploaded_envelope_id: String,
    pub max_seq: i64,
    pub uploaded_blobs: usize,
    pub pending_count: usize,
    pub downloaded_envelopes: Vec<SyncEnvelope>,
    pub downloaded_blobs: HashMap<String, Vec<u8>>,
}

#[derive(Debug, Clone)]
pub struct PreparedResetSnapshot {
    pub new_device_id: String,
    pub cached_root_folder_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ResetHttpOutput {
    resources: ResourceExchange,
    pub root_folder_id: String,
    pub downloaded_envelopes: Vec<SyncEnvelope>,
    pub downloaded_blobs: HashMap<String, Vec<u8>>,
}

#[derive(Debug, Clone)]
pub struct PreparedBooksList {
    pub cached_root_folder_id: Option<String>,
    pub local_shas: HashSet<String>,
}

#[derive(Debug, Clone)]
pub struct BooksListHttpOutput {
    pub root_folder_id: String,
    pub entries: Vec<RemoteBookEntry>,
}

#[derive(Debug, Clone)]
pub struct PreparedBookUpload {
    pub book_id: String,
    pub title: String,
    pub file_sha256: String,
    pub abs_pdf_path: PathBuf,
    pub disk_len: u64,
    pub cached_root_folder_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct BookUploadHttpOutput {
    pub root_folder_id: String,
    pub entry: RemoteBookEntry,
    pub drive_file_id_to_persist: Option<String>,
}

#[derive(Debug)]
pub struct StagedDriveBookDownload {
    pub staged_path: PathBuf,
    pub preferred_uuid: Option<Uuid>,
    pub display_name: String,
}

impl Drop for StagedDriveBookDownload {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.staged_path);
    }
}

pub struct GoogleDriveClient<'a, H: SyncHttpClient, S: OAuthTokenStore> {
    http: &'a H,
    token_store: &'a S,
    config: OAuthBuildConfig,
}

impl<'a, H: SyncHttpClient, S: OAuthTokenStore> GoogleDriveClient<'a, H, S> {
    pub fn new(http: &'a H, token_store: &'a S, config: OAuthBuildConfig) -> Self {
        Self {
            http,
            token_store,
            config,
        }
    }

    pub fn config(&self) -> &OAuthBuildConfig {
        &self.config
    }

    pub fn get_sync_status(&self, conn: &Connection) -> Result<SyncDeviceStatusDto, SyncError> {
        struct SyncDeviceRow {
            device_id: String,
            sync_status: String,
            drive_folder_id: Option<String>,
            account_label: Option<String>,
            last_successful_sync_ms: Option<i64>,
            last_error_code: Option<String>,
        }
        let row = conn
            .query_row(
                "SELECT device_id, sync_status, drive_folder_id, account_label,
                        last_successful_sync_ms, last_error_code
                 FROM sync_device_state
                 WHERE singleton_id = 1",
                [],
                |r| {
                    Ok(SyncDeviceRow {
                        device_id: r.get(0)?,
                        sync_status: r.get(1)?,
                        drive_folder_id: r.get(2)?,
                        account_label: r.get(3)?,
                        last_successful_sync_ms: r.get(4)?,
                        last_error_code: r.get(5)?,
                    })
                },
            )
            .optional()?;
        let pending_outbox_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sync_outbox WHERE uploaded_ms IS NULL",
            [],
            |r| r.get(0),
        )?;
        let applied_events_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM sync_applied_events", [], |r| r.get(0))?;
        let has_sealed_token = self.token_store.load().ok().flatten().is_some();

        let (
            device_id,
            sync_status,
            drive_folder_id,
            account_label,
            last_successful_sync_ms,
            last_error_code,
        ) = match row {
            Some(r) => (
                r.device_id,
                SyncStatusKind::from_db_str(&r.sync_status),
                r.drive_folder_id,
                r.account_label,
                r.last_successful_sync_ms,
                r.last_error_code,
            ),
            None => (
                String::new(),
                SyncStatusKind::Disabled,
                None,
                None,
                None,
                None,
            ),
        };

        Ok(SyncDeviceStatusDto {
            device_id,
            sync_status,
            drive_folder_id,
            drive_folder_name: self.config.drive_folder_name.clone(),
            account_label,
            pending_outbox_count,
            applied_events_count,
            last_successful_sync_ms,
            last_error_code,
            oauth_configured: self.config.is_configured(),
            has_sealed_token,
        })
    }

    pub fn prepare_sync_snapshot(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        now_ms: i64,
    ) -> Result<PreparedSyncSnapshot, SyncError> {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
        let device_id = ensure_sync_device_state(conn, now_ms)?;
        if load_sync_status(conn)? == SyncStatusKind::PausedAfterRestore {
            return Err(SyncError::PausedAfterRestore);
        }

        backfill_local_state_to_outbox(conn, now_ms)?;
        let events = load_all_outbox_events(conn)?;
        let pending_count: usize = conn
            .query_row(
                "SELECT COUNT(*) FROM sync_outbox WHERE uploaded_ms IS NULL",
                [],
                |r| r.get::<_, i64>(0),
            )?
            .max(0) as usize;
        let max_seq = events.last().map(|e| e.device_seq).unwrap_or(0);
        let cached_root_folder_id = load_cached_root_folder_id(conn)?;

        let mut existing_local_blob_shas = HashSet::new();
        let mut blob_ext_by_sha = HashMap::new();
        {
            let mut stmt = conn.prepare("SELECT sha256, file_ext FROM flashcard_media_blobs")?;
            let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
            for row in rows {
                let (sha, ext) = row?;
                existing_local_blob_shas.insert(sha.clone());
                blob_ext_by_sha.insert(sha, ext);
            }
        }

        let mut needed_shas = Vec::new();
        let mut seen_needed = HashSet::new();
        for event in &events {
            for sha in &event.required_blob_sha256s {
                if seen_needed.insert(sha.clone()) {
                    needed_shas.push(sha.clone());
                }
            }
        }

        let mut blobs_to_upload = Vec::new();
        for sha in needed_shas {
            let Some(ext) = blob_ext_by_sha.get(&sha) else {
                continue;
            };
            let blob_name = format!("{sha}.{ext}");
            validate_safe_sync_entry_name(&format!("blobs/{blob_name}"))?;
            let disk_path = layout.media_flashcards_dir.join(&blob_name);
            let md = match fs::symlink_metadata(&disk_path) {
                Ok(md) => md,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
                Err(err) => return Err(SyncError::Io(err)),
            };
            if is_symlink_or_reparse(&md) || !md.is_file() {
                return Err(SyncError::ForbiddenContent(format!("blobs/{blob_name}")));
            }
            blobs_to_upload.push(PreparedSyncBlob {
                sha256: sha,
                ext: ext.clone(),
                disk_path,
            });
        }

        Ok(PreparedSyncSnapshot {
            resources: resources::pending(conn).map_err(resource_error)?,
            device_id,
            cached_root_folder_id,
            events,
            pending_count,
            max_seq,
            existing_local_blob_shas,
            blobs_to_upload,
        })
    }

    pub fn execute_sync_http(
        &self,
        prepared: &PreparedSyncSnapshot,
        now_ms: i64,
    ) -> Result<SyncHttpOutput, SyncError> {
        let mut token =
            ensure_valid_access_token(self.http, &self.config, self.token_store, now_ms)?;
        let folders = self.ensure_sync_folders_unlocked(
            &mut token,
            prepared.cached_root_folder_id.as_deref(),
            now_ms,
        )?;

        let remote_blobs = self.list_folder_files(&mut token, &folders.blobs_id, now_ms)?;
        let mut remote_blob_by_sha = index_remote_blobs(&remote_blobs)?;

        let mut uploaded_blobs = 0usize;
        for blob in &prepared.blobs_to_upload {
            if remote_blob_by_sha.contains_key(&blob.sha256) {
                continue;
            }
            let blob_name = format!("{}.{}", blob.sha256, blob.ext);
            let md = match fs::symlink_metadata(&blob.disk_path) {
                Ok(md) => md,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
                Err(err) => return Err(SyncError::Io(err)),
            };
            if is_symlink_or_reparse(&md) || !md.is_file() {
                return Err(SyncError::ForbiddenContent(format!("blobs/{blob_name}")));
            }
            let bytes = fs::read(&blob.disk_path)?;
            let mime = match blob.ext.as_str() {
                "png" => "image/png",
                "jpg" => "image/jpeg",
                "webp" => "image/webp",
                _ => "application/octet-stream",
            };
            let uploaded = self.upload_multipart_file(
                &mut token,
                &folders.blobs_id,
                &blob_name,
                mime,
                &bytes,
                None,
                now_ms,
            )?;
            remote_blob_by_sha.insert(blob.sha256.clone(), uploaded);
            uploaded_blobs += 1;
        }

        let envelope = SyncEnvelope {
            format: SYNC_FORMAT_V1.to_string(),
            schema_version: SYNC_SCHEMA_VERSION,
            source_device_id: prepared.device_id.clone(),
            generated_at_ms: now_ms,
            events: prepared.events.clone(),
        };
        let env_bytes = serde_json::to_vec(&envelope)?;
        if env_bytes.len() > MAX_SYNC_ENVELOPE_BYTES {
            return Err(SyncError::InvalidEnvelope(
                "local sync envelope exceeds max budget".into(),
            ));
        }

        let local_env_name = format!("{}.json", prepared.device_id);
        validate_safe_sync_entry_name(&format!("envelopes/{local_env_name}"))?;
        let remote_envelopes = self.list_folder_files(&mut token, &folders.envelopes_id, now_ms)?;
        let existing_local_id = remote_envelopes
            .iter()
            .find(|f| f.name == local_env_name)
            .map(|f| f.id.clone());

        let uploaded_env = self.upload_multipart_file(
            &mut token,
            &folders.envelopes_id,
            &local_env_name,
            "application/json",
            &env_bytes,
            existing_local_id.as_deref(),
            now_ms,
        )?;

        let downloaded_envelopes = self.download_remote_envelopes(
            &mut token,
            remote_envelopes,
            Some(local_env_name.as_str()),
            now_ms,
        )?;
        let downloaded_blobs = self.predownload_remote_blobs(
            &mut token,
            &downloaded_envelopes,
            &remote_blob_by_sha,
            &prepared.existing_local_blob_shas,
            now_ms,
        )?;

        let resources = self.exchange_resources(&mut token, &folders.sync_id, &prepared.resources, now_ms)
            .map_err(|e| e.to_string());
        Ok(SyncHttpOutput {
            resources,
            device_id: prepared.device_id.clone(),
            root_folder_id: folders.root_id,
            uploaded_envelope_id: uploaded_env.id,
            max_seq: prepared.max_seq,
            uploaded_blobs,
            pending_count: prepared.pending_count,
            downloaded_envelopes,
            downloaded_blobs,
        })
    }

    pub fn commit_sync_results(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        output: &SyncHttpOutput,
        now_ms: i64,
    ) -> Result<SyncRunReport, SyncError> {
        if ensure_sync_device_state(conn,now_ms)?!=output.device_id || load_sync_status(conn)?==SyncStatusKind::PausedAfterRestore {
            return Err(SyncError::PausedAfterRestore);
        }
        persist_root_folder_id(conn, &output.root_folder_id, now_ms)?;
        if output.max_seq > 0 {
            conn.execute(
                "UPDATE sync_outbox
                 SET uploaded_ms = ?1,
                     remote_file_id = ?2
                 WHERE device_seq <= ?3 AND uploaded_ms IS NULL",
                params![now_ms, &output.uploaded_envelope_id, output.max_seq],
            )?;
        }

        let mut pulled_envelopes = 0usize;
        let mut total_apply = SyncApplyReport::default();
        for remote_env in &output.downloaded_envelopes {
            let rep = apply_sync_envelope(
                conn,
                layout,
                remote_env,
                |req_sha| Ok(output.downloaded_blobs.get(req_sha).cloned()),
                now_ms,
            )?;
            pulled_envelopes += 1;
            merge_apply_report(&mut total_apply, &rep);
        }

        // 'ready' ghi nhận v1 đã hoàn tất. Học liệu có hàng đợi riêng, chỉ xác nhận
        // trong apply_batches để lần đồng bộ sau vẫn gửi lại nếu gặp lỗi.
        conn.execute(
            "UPDATE sync_device_state
             SET sync_status = 'ready',
                 last_successful_sync_ms = ?1,
                 last_error_code = NULL,
                 updated_ms = MAX(updated_ms, ?1)
             WHERE singleton_id = 1",
            params![now_ms],
        )?;

        let exchange = output.resources.as_ref().map_err(|_|resource_error("Đã đồng bộ v1. Chưa thể đồng bộ học liệu, hãy thử lại."))?;
        resources::apply_batches(conn,&exchange.downloaded,&exchange.sent).map_err(resource_error)?;
        Ok(SyncRunReport {
            uploaded_events: output.pending_count,
            uploaded_blobs: output.uploaded_blobs,
            pulled_envelopes,
            apply_report: total_apply,
            synced_at_ms: now_ms,
        })
    }

    pub fn record_sync_failure(
        &self,
        conn: &Connection,
        err: &SyncError,
        now_ms: i64,
    ) -> Result<(), SyncError> {
        match err {
            SyncError::AuthRequired => {
                let code = if self.token_store.load().ok().flatten().is_none() {
                    "auth_required"
                } else {
                    "http_401"
                };
                mark_auth_required(conn, now_ms, code)
            }
            SyncError::PausedAfterRestore => Ok(()),
            SyncError::OAuthFailed(_) => mark_sync_error(conn, now_ms, "oauth_error"),
            other => mark_sync_error(conn, now_ms, &classify_sync_error_code(other)),
        }
    }

    pub fn sync_now(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        now_ms: i64,
    ) -> Result<SyncRunReport, SyncError> {
        let prepared = self.prepare_sync_snapshot(conn, layout, now_ms)?;
        match self.execute_sync_http(&prepared, now_ms) {
            Ok(output) => self.commit_sync_results(conn, layout, &output, now_ms),
            Err(err) => {
                let _ = self.record_sync_failure(conn, &err, now_ms);
                Err(err)
            }
        }
    }

    pub fn resume_after_restore(&self, conn: &Connection, now_ms: i64) -> Result<(), SyncError> {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
        ensure_sync_device_state(conn, now_ms)?;
        let next_status = if self.token_store.load()?.is_some() {
            "ready"
        } else {
            "disabled"
        };
        conn.execute(
            "UPDATE sync_device_state
             SET sync_status = ?1,
                 last_error_code = NULL,
                 updated_ms = MAX(updated_ms, ?2)
             WHERE singleton_id = 1",
            params![next_status, now_ms],
        )?;
        Ok(())
    }

    pub fn prepare_reset_snapshot(
        &self,
        conn: &Connection,
        now_ms: i64,
    ) -> Result<PreparedResetSnapshot, SyncError> {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
        ensure_sync_device_state(conn, now_ms)?;
        let cached_root_folder_id = load_cached_root_folder_id(conn)?;
        if !resources::pending(conn).map_err(resource_error)?.is_empty(){
            return Err(resource_error("Còn học liệu chưa gửi. Hãy đồng bộ trước khi tải lại."));
        }
        Ok(PreparedResetSnapshot {
            new_device_id: Uuid::new_v4().to_string(),
            cached_root_folder_id,
        })
    }

    pub fn execute_reset_http(
        &self,
        prepared: &PreparedResetSnapshot,
        now_ms: i64,
    ) -> Result<ResetHttpOutput, SyncError> {
        let mut token =
            ensure_valid_access_token(self.http, &self.config, self.token_store, now_ms)?;
        let folders = self.ensure_sync_folders_unlocked(
            &mut token,
            prepared.cached_root_folder_id.as_deref(),
            now_ms,
        )?;
        let remote_blobs = self.list_folder_files(&mut token, &folders.blobs_id, now_ms)?;
        let remote_blob_by_sha = index_remote_blobs(&remote_blobs)?;
        let remote_envelopes = self.list_folder_files(&mut token, &folders.envelopes_id, now_ms)?;

        // Skip only the newly rotated device_id so the device's own old remote envelope replays.
        let skip_new_env = format!("{}.json", prepared.new_device_id);
        let downloaded_envelopes = self.download_remote_envelopes(
            &mut token,
            remote_envelopes,
            Some(skip_new_env.as_str()),
            now_ms,
        )?;
        let downloaded_blobs = self.predownload_remote_blobs(
            &mut token,
            &downloaded_envelopes,
            &remote_blob_by_sha,
            &HashSet::new(),
            now_ms,
        )?;

        Ok(ResetHttpOutput {
            resources:self.exchange_resources(&mut token,&folders.sync_id,&[],now_ms)?,
            root_folder_id: folders.root_id,
            downloaded_envelopes,
            downloaded_blobs,
        })
    }

    pub fn commit_reset_results(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        prepared: &PreparedResetSnapshot,
        output: &ResetHttpOutput,
        now_ms: i64,
    ) -> Result<SyncApplyReport, SyncError> {
        if !resources::pending(conn).map_err(resource_error)?.is_empty() {
            return Err(resource_error(
                "Có học liệu mới trong lúc tải lại, hãy đồng bộ trước.",
            ));
        }
        let mut recovery = Connection::open_in_memory()?;
        rusqlite::backup::Backup::new(conn, &mut recovery)?.run_to_completion(
            128,
            std::time::Duration::from_millis(2),
            None,
        )?;
        let result = self.apply_reset(conn, layout, prepared, output, now_ms);
        if result.is_err() {
            rusqlite::backup::Backup::new(&recovery, conn)?.run_to_completion(
                128,
                std::time::Duration::from_millis(2),
                None,
            )?;
        }
        result
    }

    fn apply_reset(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        prepared: &PreparedResetSnapshot,
        output: &ResetHttpOutput,
        now_ms: i64,
    ) -> Result<SyncApplyReport, SyncError> {
        resources::apply_batches(conn, &output.resources.downloaded, &[])
            .map_err(resource_error)?;
        {
            let tx = conn.transaction()?;
            tx.execute("DELETE FROM sync_outbox", [])?;
            tx.execute("DELETE FROM sync_applied_events", [])?;
            tx.execute(
                "INSERT OR REPLACE INTO study_resource_identity VALUES(1,?)",
                [&prepared.new_device_id],
            )?;
            tx.execute(
                "UPDATE sync_device_state
                 SET device_id = ?1,
                     drive_folder_id = ?2,
                     last_outbox_seq = 0,
                     sync_status = 'ready',
                     last_error_code = NULL,
                     updated_ms = MAX(updated_ms, ?3)
                 WHERE singleton_id = 1",
                params![&prepared.new_device_id, &output.root_folder_id, now_ms],
            )?;
            tx.commit()?;
        }

        let mut total = SyncApplyReport::default();
        for envelope in &output.downloaded_envelopes {
            let rep = apply_sync_envelope(
                conn,
                layout,
                envelope,
                |req_sha| Ok(output.downloaded_blobs.get(req_sha).cloned()),
                now_ms,
            )?;
            merge_apply_report(&mut total, &rep);
        }

        conn.execute(
            "UPDATE sync_device_state
             SET sync_status = 'ready',
                 last_successful_sync_ms = ?1,
                 last_error_code = NULL,
                 updated_ms = MAX(updated_ms, ?1)
             WHERE singleton_id = 1",
            params![now_ms],
        )?;
        Ok(total)
    }

    pub fn reset_from_drive(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        now_ms: i64,
    ) -> Result<SyncApplyReport, SyncError> {
        let prepared = self.prepare_reset_snapshot(conn, now_ms)?;
        let output = match self.execute_reset_http(&prepared, now_ms) {
            Ok(out) => out,
            Err(SyncError::AuthRequired) => {
                let code = if self.token_store.load().ok().flatten().is_none() {
                    "auth_required"
                } else {
                    "http_401"
                };
                mark_auth_required(conn, now_ms, code)?;
                return Err(SyncError::AuthRequired);
            }
            Err(err) => return Err(err),
        };
        self.commit_reset_results(conn, layout, &prepared, &output, now_ms)
    }

    pub fn prepare_books_list(
        &self,
        conn: &Connection,
        now_ms: i64,
    ) -> Result<PreparedBooksList, SyncError> {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
        check_books_not_paused(conn)?;
        let cached_root_folder_id = load_cached_root_folder_id(conn)?;
        let mut local_shas = HashSet::new();
        let mut stmt = conn.prepare("SELECT file_sha256 FROM library_books")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        for row in rows {
            local_shas.insert(row?);
        }
        Ok(PreparedBooksList {
            cached_root_folder_id,
            local_shas,
        })
    }

    pub fn prepare_books_list_in_layout(
        &self,
        conn: &Connection,
        layout: &StorageLayout,
        now_ms: i64,
    ) -> Result<PreparedBooksList, SyncError> {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
        check_books_not_paused(conn)?;
        let cached_root_folder_id = load_cached_root_folder_id(conn)?;
        let mut local_shas = HashSet::new();
        let mut stmt = conn.prepare("SELECT file_sha256, file_rel_path FROM library_books")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        for row in rows {
            let (sha, rel_path) = row?;
            let Ok(safe_rel) = validate_safe_rel_path(&rel_path) else {
                continue;
            };
            let abs_pdf_path = layout.root.join(safe_rel);
            if !abs_pdf_path.starts_with(&layout.library_books_dir) {
                continue;
            }
            if let Ok(md) = fs::symlink_metadata(&abs_pdf_path)
                && !is_symlink_or_reparse(&md)
                && md.is_file()
                && md.len() > 0
            {
                local_shas.insert(sha);
            }
        }
        Ok(PreparedBooksList {
            cached_root_folder_id,
            local_shas,
        })
    }

    pub fn execute_list_books_http(
        &self,
        prepared: &PreparedBooksList,
        now_ms: i64,
    ) -> Result<BooksListHttpOutput, SyncError> {
        let mut token =
            ensure_valid_access_token(self.http, &self.config, self.token_store, now_ms)?;
        let root_id = self.resolve_root_folder_unlocked(
            &mut token,
            prepared.cached_root_folder_id.as_deref(),
            now_ms,
        )?;
        let books_folder_id = self.ensure_child_folder(&mut token, &root_id, "books", now_ms)?;
        let files = self.list_folder_files(&mut token, &books_folder_id, now_ms)?;

        let mut entries = Vec::new();
        for f in files {
            if !f.name.to_ascii_lowercase().ends_with(".pdf") {
                continue;
            }
            let ash_sha256 = f.app_properties.get("ashSha256").cloned();
            let local_present = ash_sha256
                .as_deref()
                .is_some_and(|sha| prepared.local_shas.contains(sha));
            entries.push(RemoteBookEntry {
                drive_file_id: f.id,
                name: f.name,
                size_bytes: f
                    .size
                    .as_deref()
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(0),
                modified_time: f.modified_time,
                ash_book_id: f.app_properties.get("ashBookId").cloned(),
                ash_sha256,
                local_present,
            });
        }

        Ok(BooksListHttpOutput {
            root_folder_id: root_id,
            entries,
        })
    }

    pub fn persist_drive_folder_id(
        &self,
        conn: &Connection,
        root_folder_id: &str,
        now_ms: i64,
    ) -> Result<(), SyncError> {
        persist_root_folder_id(conn, root_folder_id, now_ms)
    }

    pub fn list_remote_books(
        &self,
        conn: &Connection,
        now_ms: i64,
    ) -> Result<Vec<RemoteBookEntry>, SyncError> {
        let prepared = self.prepare_books_list(conn, now_ms)?;
        let output = self.execute_list_books_http(&prepared, now_ms)?;
        self.persist_drive_folder_id(conn, &output.root_folder_id, now_ms)?;
        Ok(output.entries)
    }

    pub fn list_remote_books_in_layout(
        &self,
        conn: &Connection,
        layout: &StorageLayout,
        now_ms: i64,
    ) -> Result<Vec<RemoteBookEntry>, SyncError> {
        let prepared = self.prepare_books_list_in_layout(conn, layout, now_ms)?;
        let output = self.execute_list_books_http(&prepared, now_ms)?;
        self.persist_drive_folder_id(conn, &output.root_folder_id, now_ms)?;
        Ok(output.entries)
    }

    pub fn prepare_book_upload(
        &self,
        conn: &Connection,
        layout: &StorageLayout,
        book_id: &str,
        now_ms: i64,
    ) -> Result<PreparedBookUpload, SyncError> {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
        check_books_not_paused(conn)?;
        let trimmed = book_id.trim();
        if trimmed.is_empty() {
            return Err(SyncError::InvalidInput("book_id must not be empty"));
        }

        let (title, rel_path, file_sha256): (String, String, String) = conn
            .query_row(
                "SELECT title, file_rel_path, file_sha256
                 FROM library_books
                 WHERE id = ?1",
                params![trimmed],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?
            .ok_or_else(|| {
                SyncError::InvalidEnvelope(format!("library book not found: {trimmed}"))
            })?;

        let safe_rel = validate_safe_rel_path(&rel_path)?;
        let abs_pdf_path = layout.root.join(safe_rel);
        let md = fs::symlink_metadata(&abs_pdf_path).map_err(|_| {
            SyncError::Io(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                format!("PDF file missing on disk: {}", abs_pdf_path.display()),
            ))
        })?;
        if is_symlink_or_reparse(&md) || !md.is_file() {
            return Err(SyncError::ForbiddenContent(rel_path));
        }

        Ok(PreparedBookUpload {
            book_id: trimmed.to_string(),
            title,
            file_sha256,
            abs_pdf_path,
            disk_len: md.len(),
            cached_root_folder_id: load_cached_root_folder_id(conn)?,
        })
    }

    pub fn execute_book_upload_http(
        &self,
        prepared: &PreparedBookUpload,
        now_ms: i64,
    ) -> Result<BookUploadHttpOutput, SyncError> {
        self.execute_book_upload_with_progress(prepared, now_ms, |_| {})
    }

    pub fn execute_book_upload_with_progress(
        &self,
        prepared: &PreparedBookUpload,
        now_ms: i64,
        mut progress: impl FnMut(u8),
    ) -> Result<BookUploadHttpOutput, SyncError> {
        let md = fs::symlink_metadata(&prepared.abs_pdf_path).map_err(|_| {
            SyncError::Io(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                format!(
                    "PDF file missing on disk: {}",
                    prepared.abs_pdf_path.display()
                ),
            ))
        })?;
        if is_symlink_or_reparse(&md) || !md.is_file() {
            return Err(SyncError::ForbiddenContent(
                prepared.abs_pdf_path.display().to_string(),
            ));
        }
        let disk_len = md.len();
        if disk_len == 0 || stream_file_sha256(&prepared.abs_pdf_path)?.0 != prepared.file_sha256 {
            return Err(SyncError::DigestMismatch { path: prepared.book_id.clone() });
        }
        progress(0);

        let mut token =
            ensure_valid_access_token(self.http, &self.config, self.token_store, now_ms)?;
        let root_id = self.resolve_root_folder_unlocked(
            &mut token,
            prepared.cached_root_folder_id.as_deref(),
            now_ms,
        )?;
        let books_folder_id = self.ensure_child_folder(&mut token, &root_id, "books", now_ms)?;

        let existing = self.list_folder_files(&mut token, &books_folder_id, now_ms)?;
        if let Some(found) = existing.into_iter().find(|f| {
            f.app_properties
                .get("ashSha256")
                .is_some_and(|sha| sha == &prepared.file_sha256)
        }) {
            progress(100);
            return Ok(BookUploadHttpOutput {
                root_folder_id: root_id,
                entry: RemoteBookEntry {
                    drive_file_id: found.id.clone(),
                    name: found.name,
                    size_bytes: found
                        .size
                        .as_deref()
                        .and_then(|s| s.parse::<u64>().ok())
                        .unwrap_or(disk_len),
                    modified_time: found.modified_time,
                    ash_book_id: found
                        .app_properties
                        .get("ashBookId")
                        .cloned()
                        .or_else(|| Some(prepared.book_id.clone())),
                    ash_sha256: Some(prepared.file_sha256.clone()),
                    local_present: true,
                },
                drive_file_id_to_persist: Some(found.id),
            });
        }

        let drive_name = build_remote_book_filename(&prepared.title, &prepared.book_id);
        let meta = json!({
            "name": drive_name,
            "parents": [books_folder_id],
            "mimeType": "application/pdf",
            "appProperties": {
                "ashBookId": prepared.book_id,
                "ashSha256": prepared.file_sha256,
            }
        });
        let meta_bytes = serde_json::to_vec(&meta)?;

        let init_resp = self.authed_execute(
            &mut token,
            HttpRequest {
                method: HttpMethod::Post,
                url: format!("{DRIVE_UPLOAD_URL}?uploadType=resumable&fields=id,name,size,modifiedTime,appProperties"),
                headers: vec![
                    ("Content-Type".to_string(), "application/json; charset=UTF-8".to_string()),
                    ("X-Upload-Content-Type".to_string(), "application/pdf".to_string()),
                    ("X-Upload-Content-Length".to_string(), disk_len.to_string()),
                ],
                body: HttpBody::Bytes(meta_bytes),
            },
            now_ms,
        )?;
        if !(200..300).contains(&init_resp.status) {
            return Err(SyncError::HttpError {
                status: init_resp.status,
                message: init_resp.body_text(),
            });
        }

        let session_uri = init_resp
            .header("Location")
            .ok_or_else(|| SyncError::DriveError("Drive resumable init missing Location header".into()))?
            .to_string();
        validate_google_https_url(&session_uri)
            .map_err(|_| SyncError::DriveError("Địa chỉ phiên tải lên không hợp lệ.".into()))?;

        const BLOCK: u64 = 4 * 1024 * 1024;
        let mut offset = 0u64;
        let mut sent_until = 0;
        let mut probe = false;
        let mut stalls = 0;
        let created: DriveFileMeta = loop {
            if stalls >= 5 {
                return Err(SyncError::DriveError("Tải lên bị gián đoạn. Hãy kiểm tra mạng và thử lại.".into()));
            }
            if stalls > 0 {
                std::thread::sleep(std::time::Duration::from_millis(250 << (stalls - 1)));
            }
            let (range, len, body) = if probe {
                (format!("bytes */{disk_len}"), 0, HttpBody::Empty)
            } else {
                let len = (disk_len - offset).min(BLOCK) as u32;
                sent_until = offset + u64::from(len);
                (format!("bytes {offset}-{}/{disk_len}", sent_until - 1), len,
                    HttpBody::FileSlice { path: prepared.abs_pdf_path.clone(), offset, len })
            };
            let response = self.authed_execute(&mut token, HttpRequest {
                method: HttpMethod::Put,
                url: session_uri.clone(),
                headers: vec![
                    ("Content-Type".into(), "application/pdf".into()),
                    ("Content-Length".into(), len.to_string()),
                    ("Content-Range".into(), range),
                ],
                body,
            }, now_ms);
            let resp = match response {
                Err(SyncError::Io(_) | SyncError::DriveError(_))
                | Ok(HttpResponse { status: 500..=599, .. }) => {
                    stalls += 1;
                    probe = true;
                    continue;
                }
                other => other?,
            };
            match resp.status {
                200 | 201 if sent_until == disk_len => break serde_json::from_slice(&resp.body)?,
                308 => {
                    let next = acknowledged_offset(resp.header("Range"), offset, sent_until, disk_len)?;
                    if next > offset {
                        stalls = 0;
                        offset = next;
                        progress(((offset as u128 * 100) / disk_len as u128) as u8);
                    } else if !probe {
                        stalls += 1;
                    }
                    probe = false;
                }
                status => return Err(SyncError::HttpError {
                    status,
                    message: if status == 404 { "Phiên tải lên đã hết hạn. Hãy tải lại sách." }
                        else { "Drive không xác nhận tải lên." }.into(),
                }),
            }
        };
        if created.id.is_empty() || created.size.as_deref().and_then(|v| v.parse().ok()) != Some(disk_len) {
            return Err(SyncError::DriveError("Kích thước tệp trên Drive không khớp.".into()));
        }
        progress(100);
        let created_id = created.id.clone();
        Ok(BookUploadHttpOutput {
            root_folder_id: root_id,
            entry: RemoteBookEntry {
                drive_file_id: created.id,
                name: created.name,
                size_bytes: created
                    .size
                    .as_deref()
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(disk_len),
                modified_time: created.modified_time,
                ash_book_id: created.app_properties.get("ashBookId").cloned(),
                ash_sha256: created.app_properties.get("ashSha256").cloned(),
                local_present: true,
            },
            drive_file_id_to_persist: Some(created_id),
        })
    }

    pub fn commit_book_upload(
        &self,
        conn: &Connection,
        prepared: &PreparedBookUpload,
        output: &BookUploadHttpOutput,
        now_ms: i64,
    ) -> Result<(), SyncError> {
        persist_root_folder_id(conn, &output.root_folder_id, now_ms)?;
        if let Some(drive_file_id) = output.drive_file_id_to_persist.as_deref() {
            let _ = conn.execute(
                "UPDATE library_books
                 SET drive_file_id = ?1
                 WHERE id = ?2",
                params![drive_file_id, &prepared.book_id],
            );
        }
        Ok(())
    }

    pub fn upload_book_pdf(
        &self,
        conn: &Connection,
        layout: &StorageLayout,
        book_id: &str,
        now_ms: i64,
    ) -> Result<RemoteBookEntry, SyncError> {
        let prepared = self.prepare_book_upload(conn, layout, book_id, now_ms)?;
        let output = self.execute_book_upload_http(&prepared, now_ms)?;
        self.commit_book_upload(conn, &prepared, &output, now_ms)?;
        Ok(output.entry)
    }

    pub fn check_books_not_paused(&self, conn: &Connection, now_ms: i64) -> Result<(), SyncError> {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
        check_books_not_paused(conn)
    }

    pub fn execute_download_book_pdf_to_staged(
        &self,
        layout: &StorageLayout,
        drive_file_id: &str,
        now_ms: i64,
    ) -> Result<StagedDriveBookDownload, SyncError> {
        self.execute_download_book_pdf_to_staged_with_progress(layout, drive_file_id, now_ms, |_| {})
    }

    pub fn execute_download_book_pdf_to_staged_with_progress<F>(
        &self,
        layout: &StorageLayout,
        drive_file_id: &str,
        now_ms: i64,
        mut on_progress: F,
    ) -> Result<StagedDriveBookDownload, SyncError>
    where
        F: FnMut(u8),
    {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
        let clean_id = drive_file_id.trim();
        if clean_id.is_empty() || clean_id.contains('/') || clean_id.contains('?') {
            return Err(SyncError::InvalidInput("invalid drive_file_id"));
        }

        let mut token =
            ensure_valid_access_token(self.http, &self.config, self.token_store, now_ms)?;
        let meta_url = format!(
            "{DRIVE_FILES_URL}/{}?fields=id,name,size,modifiedTime,appProperties",
            percent_encode(clean_id)
        );
        let meta_resp = self.authed_execute(
            &mut token,
            HttpRequest {
                method: HttpMethod::Get,
                url: meta_url,
                headers: Vec::new(),
                body: HttpBody::Empty,
            },
            now_ms,
        )?;
        if !(200..300).contains(&meta_resp.status) {
            return Err(SyncError::HttpError {
                status: meta_resp.status,
                message: meta_resp.body_text(),
            });
        }
        let meta: DriveFileMeta = serde_json::from_slice(&meta_resp.body)?;
        if !meta.name.to_ascii_lowercase().ends_with(".pdf") {
            return Err(SyncError::ForbiddenContent(meta.name));
        }

        let meta_total_opt = meta
            .size
            .as_deref()
            .and_then(|s| s.parse::<u64>().ok())
            .filter(|&n| n > 0);
        let dl_url = format!("{DRIVE_FILES_URL}/{}?alt=media", percent_encode(clean_id));
        let staged_path = layout
            .tmp_dir
            .join(format!("drive_book_{}.pdf", Uuid::new_v4()));
        let staged = StagedDriveBookDownload {
            staged_path,
            preferred_uuid: meta
                .app_properties
                .get("ashBookId")
                .and_then(|s| Uuid::parse_str(s).ok()),
            display_name: meta.name,
        };

        on_progress(0);
        let mut last_pct: u8 = 0;
        let mut progress_cb = |downloaded_bytes: u64, header_total_opt: Option<u64>| {
            let total_opt = meta_total_opt.or(header_total_opt).filter(|&t| t > 0);
            if let Some(total) = total_opt {
                let pct = ((u128::from(downloaded_bytes) * 100) / u128::from(total)).min(99) as u8;
                if pct > last_pct {
                    last_pct = pct;
                    on_progress(pct);
                }
            }
        };

        let dl_resp = self.authed_execute_to_file_with_progress(
            &mut token,
            HttpRequest {
                method: HttpMethod::Get,
                url: dl_url,
                headers: Vec::new(),
                body: HttpBody::Empty,
            },
            &staged.staged_path,
            MAX_REMOTE_BOOK_DOWNLOAD_BYTES,
            now_ms,
            &mut progress_cb,
        )?;
        if !(200..300).contains(&dl_resp.status) {
            return Err(SyncError::HttpError {
                status: dl_resp.status,
                message: dl_resp.body_text(),
            });
        }

        if let Some(expected_sha) = meta.app_properties.get("ashSha256") {
            let (actual_sha, _) = stream_file_sha256(&staged.staged_path)?;
            if !actual_sha.eq_ignore_ascii_case(expected_sha) {
                return Err(SyncError::DigestMismatch {
                    path: format!("books/{}", staged.display_name),
                });
            }
        }

        on_progress(100);
        Ok(staged)
    }

    pub fn commit_downloaded_book_pdf(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        pdf_engine: &PdfEngine,
        staged: &StagedDriveBookDownload,
        now_ms: i64,
    ) -> Result<BookImportResult, SyncError> {
        let preferred_uuid = staged
            .preferred_uuid
            .filter(|uuid| {
                conn.query_row(
                    "SELECT 1 FROM library_books WHERE id = ?1",
                    params![uuid.to_string()],
                    |r| r.get::<_, i64>(0),
                )
                .optional()
                .ok()
                .flatten()
                .is_none()
            })
            .unwrap_or_else(Uuid::new_v4);

        let result = register_imported_pdf_in_library(
            conn,
            layout,
            pdf_engine,
            preferred_uuid,
            &staged.staged_path,
            Some(&staged.display_name),
            now_ms,
        )?;
        Ok(result)
    }

    pub fn download_book_pdf(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        pdf_engine: &PdfEngine,
        drive_file_id: &str,
        now_ms: i64,
    ) -> Result<BookImportResult, SyncError> {
        self.check_books_not_paused(conn, now_ms)?;
        let staged = self.execute_download_book_pdf_to_staged(layout, drive_file_id, now_ms)?;
        self.commit_downloaded_book_pdf(conn, layout, pdf_engine, &staged, now_ms)
    }

    // One immutable, content-addressed batch per revision. A retry after a lost HTTP
    // response validates the existing object before acknowledging the local row.
    fn exchange_resources(
        &self,
        token: &mut SealedOAuthToken,
        parent: &str,
        pending: &[(i64, String)],
        now: i64,
    ) -> Result<ResourceExchange, SyncError> {
        let folder = self.ensure_child_folder(token, parent, "study-resources-v1", now)?;
        let mut names = HashSet::new();
        let mut downloaded = vec![];
        let mut size = 0usize;
        for meta in self.list_folder_files(token, &folder, now)? {
            if !meta.name.ends_with(".json") {
                continue;
            }
            let bytes = self.download_file_bytes(token, &meta.id, 600 * 1024, now)?;
            size += bytes.len();
            if size > 64 * 1024 * 1024 {
                return Err(resource_error("Vượt dung lượng đồng bộ"));
            }
            resources::validate_batch(&bytes).map_err(resource_error)?;
            let name = format!("{}.json", ash_core::db::sha256_hex_bytes(&bytes));
            if name != meta.name {
                return Err(resource_error("Sai SHA-256"));
            }
            if names.insert(name) {
                downloaded.push(bytes)
            }
        }
        for (_, raw) in pending {
            resources::validate_batch(raw.as_bytes()).map_err(resource_error)?;
            let name = format!("{}.json", ash_core::db::sha256_hex_bytes(raw.as_bytes()));
            if names.insert(name.clone()) {
                self.upload_multipart_file(
                    token,
                    &folder,
                    &name,
                    "application/json",
                    raw.as_bytes(),
                    None,
                    now,
                )?;
            }
        }
        Ok(ResourceExchange {
            downloaded,
            sent: pending.to_vec(),
        })
    }

    fn download_remote_envelopes(
        &self,
        token: &mut SealedOAuthToken,
        remote_envelopes: Vec<DriveFileMeta>,
        skip_env_name: Option<&str>,
        now_ms: i64,
    ) -> Result<Vec<SyncEnvelope>, SyncError> {
        let mut envelopes = Vec::new();
        for env_meta in remote_envelopes {
            if !env_meta.name.to_ascii_lowercase().ends_with(".json") {
                continue;
            }
            validate_safe_sync_entry_name(&format!("envelopes/{}", env_meta.name))?;
            if skip_env_name.is_some_and(|skip| env_meta.name == skip) {
                continue;
            }
            let bytes = self.download_file_bytes(
                token,
                &env_meta.id,
                MAX_SYNC_ENVELOPE_BYTES,
                now_ms,
            )?;
            let envelope: SyncEnvelope = serde_json::from_slice(&bytes)?;
            envelopes.push(envelope);
        }
        Ok(envelopes)
    }

    fn predownload_remote_blobs(
        &self,
        token: &mut SealedOAuthToken,
        envelopes: &[SyncEnvelope],
        remote_blob_by_sha: &BTreeMap<String, DriveFileMeta>,
        skip_local_shas: &HashSet<String>,
        now_ms: i64,
    ) -> Result<HashMap<String, Vec<u8>>, SyncError> {
        let mut downloaded = HashMap::new();
        for envelope in envelopes {
            for event in &envelope.events {
                for req_sha in &event.required_blob_sha256s {
                    if skip_local_shas.contains(req_sha) || downloaded.contains_key(req_sha) {
                        continue;
                    }
                    let Some(blob_meta) = remote_blob_by_sha.get(req_sha) else {
                        continue;
                    };
                    let blob_bytes = self.download_file_bytes(
                        token,
                        &blob_meta.id,
                        MAX_BLOB_DOWNLOAD_BYTES as usize,
                        now_ms,
                    )?;
                    downloaded.insert(req_sha.clone(), blob_bytes);
                }
            }
        }
        Ok(downloaded)
    }

    fn ensure_sync_folders_unlocked(
        &self,
        token: &mut SealedOAuthToken,
        cached_root_id: Option<&str>,
        now_ms: i64,
    ) -> Result<SyncFolders, SyncError> {
        let root_id = self.resolve_root_folder_unlocked(token, cached_root_id, now_ms)?;
        let sync_id = self.ensure_child_folder(token, &root_id, "sync", now_ms)?;
        let envelopes_id = self.ensure_child_folder(token, &sync_id, "envelopes", now_ms)?;
        let blobs_id = self.ensure_child_folder(token, &sync_id, "blobs", now_ms)?;
        Ok(SyncFolders {
            root_id,
            sync_id,
            envelopes_id,
            blobs_id,
        })
    }

    fn resolve_root_folder_unlocked(
        &self,
        token: &mut SealedOAuthToken,
        cached_root_id: Option<&str>,
        now_ms: i64,
    ) -> Result<String, SyncError> {
        if let Some(id) = cached_root_id
            && !id.trim().is_empty()
        {
            let check_url = format!(
                "{DRIVE_FILES_URL}/{}?fields=id,trashed",
                percent_encode(id.trim())
            );
            let resp = self.authed_execute(
                token,
                HttpRequest {
                    method: HttpMethod::Get,
                    url: check_url,
                    headers: Vec::new(),
                    body: HttpBody::Empty,
                },
                now_ms,
            )?;
            if (200..300).contains(&resp.status)
                && let Ok(meta) = serde_json::from_slice::<DriveFileMeta>(&resp.body)
                && !meta.trashed.unwrap_or(false)
            {
                return Ok(meta.id);
            }
        }

        self.find_or_create_folder(token, "root", &self.config.drive_folder_name, now_ms)
    }

    fn ensure_child_folder(
        &self,
        token: &mut SealedOAuthToken,
        parent_id: &str,
        name: &str,
        now_ms: i64,
    ) -> Result<String, SyncError> {
        self.find_or_create_folder(token, parent_id, name, now_ms)
    }

    fn find_or_create_folder(
        &self,
        token: &mut SealedOAuthToken,
        parent_id: &str,
        name: &str,
        now_ms: i64,
    ) -> Result<String, SyncError> {
        let q = format!(
            "name='{}' and mimeType='{}' and '{}' in parents and trashed=false",
            escape_drive_query_literal(name),
            FOLDER_MIME,
            escape_drive_query_literal(parent_id)
        );
        let url = format!(
            "{DRIVE_FILES_URL}?spaces=drive&q={}&fields=files(id,name,trashed)&orderBy=createdTime%20asc&pageSize=10",
            percent_encode(&q)
        );
        let list_resp = self.authed_execute(
            token,
            HttpRequest {
                method: HttpMethod::Get,
                url,
                headers: Vec::new(),
                body: HttpBody::Empty,
            },
            now_ms,
        )?;
        if !(200..300).contains(&list_resp.status) {
            return Err(SyncError::HttpError {
                status: list_resp.status,
                message: list_resp.body_text(),
            });
        }
        let parsed: DriveFileListResponse = serde_json::from_slice(&list_resp.body)?;
        if let Some(existing) = parsed.files.into_iter().find(|f| !f.trashed.unwrap_or(false)) {
            return Ok(existing.id);
        }

        let meta_bytes = serde_json::to_vec(&json!({
            "name": name,
            "mimeType": FOLDER_MIME,
            "parents": [parent_id],
        }))?;
        let create_resp = self.authed_execute(
            token,
            HttpRequest {
                method: HttpMethod::Post,
                url: format!("{DRIVE_FILES_URL}?fields=id,name"),
                headers: vec![(
                    "Content-Type".to_string(),
                    "application/json; charset=UTF-8".to_string(),
                )],
                body: HttpBody::Bytes(meta_bytes),
            },
            now_ms,
        )?;
        if !(200..300).contains(&create_resp.status) {
            return Err(SyncError::HttpError {
                status: create_resp.status,
                message: create_resp.body_text(),
            });
        }
        let created: DriveFileMeta = serde_json::from_slice(&create_resp.body)?;
        Ok(created.id)
    }

    fn list_folder_files(
        &self,
        token: &mut SealedOAuthToken,
        parent_id: &str,
        now_ms: i64,
    ) -> Result<Vec<DriveFileMeta>, SyncError> {
        let mut all = Vec::new();
        let mut page_token: Option<String> = None;
        let q = format!(
            "'{}' in parents and trashed=false",
            escape_drive_query_literal(parent_id)
        );

        loop {
            let mut url = format!(
                "{DRIVE_FILES_URL}?spaces=drive&q={}&fields=nextPageToken,files(id,name,size,modifiedTime,appProperties)&pageSize=200",
                percent_encode(&q)
            );
            if let Some(ref pt) = page_token {
                url.push_str("&pageToken=");
                url.push_str(&percent_encode(pt));
            }
            let resp = self.authed_execute(
                token,
                HttpRequest {
                    method: HttpMethod::Get,
                    url,
                    headers: Vec::new(),
                    body: HttpBody::Empty,
                },
                now_ms,
            )?;
            if !(200..300).contains(&resp.status) {
                return Err(SyncError::HttpError {
                    status: resp.status,
                    message: resp.body_text(),
                });
            }
            let page: DriveFileListResponse = serde_json::from_slice(&resp.body)?;
            all.extend(page.files);
            match page.next_page_token {
                Some(next) if !next.is_empty() => page_token = Some(next),
                _ => break,
            }
        }
        Ok(all)
    }

    #[allow(clippy::too_many_arguments)]
    fn upload_multipart_file(
        &self,
        token: &mut SealedOAuthToken,
        parent_id: &str,
        file_name: &str,
        media_mime: &str,
        media_bytes: &[u8],
        existing_file_id: Option<&str>,
        now_ms: i64,
    ) -> Result<DriveFileMeta, SyncError> {
        let boundary = format!("ash_sync_{}", Uuid::new_v4().simple());
        let (method, url, meta_val) = match existing_file_id {
            Some(fid) => (
                HttpMethod::Patch,
                format!(
                    "{DRIVE_UPLOAD_URL}/{}?uploadType=multipart&fields=id,name,size,modifiedTime,appProperties",
                    percent_encode(fid)
                ),
                json!({ "name": file_name }),
            ),
            None => (
                HttpMethod::Post,
                format!(
                    "{DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id,name,size,modifiedTime,appProperties"
                ),
                json!({ "name": file_name, "parents": [parent_id] }),
            ),
        };
        let meta_bytes = serde_json::to_vec(&meta_val)?;
        let body = build_multipart_related(&boundary, &meta_bytes, media_mime, media_bytes);

        let resp = self.authed_execute(
            token,
            HttpRequest {
                method,
                url,
                headers: vec![(
                    "Content-Type".to_string(),
                    format!("multipart/related; boundary={boundary}"),
                )],
                body: HttpBody::Bytes(body),
            },
            now_ms,
        )?;
        if !(200..300).contains(&resp.status) {
            return Err(SyncError::HttpError {
                status: resp.status,
                message: resp.body_text(),
            });
        }
        Ok(serde_json::from_slice(&resp.body)?)
    }

    fn download_file_bytes(
        &self,
        token: &mut SealedOAuthToken,
        file_id: &str,
        max_bytes: usize,
        now_ms: i64,
    ) -> Result<Vec<u8>, SyncError> {
        let url = format!("{DRIVE_FILES_URL}/{}?alt=media", percent_encode(file_id));
        let resp = self.authed_execute(
            token,
            HttpRequest {
                method: HttpMethod::Get,
                url,
                headers: Vec::new(),
                body: HttpBody::Empty,
            },
            now_ms,
        )?;
        if !(200..300).contains(&resp.status) {
            return Err(SyncError::HttpError {
                status: resp.status,
                message: resp.body_text(),
            });
        }
        if resp.body.len() > max_bytes {
            return Err(SyncError::InvalidEnvelope(
                "downloaded remote Drive file exceeds maximum budget".into(),
            ));
        }
        Ok(resp.body)
    }

    fn authed_execute(
        &self,
        token: &mut SealedOAuthToken,
        mut request: HttpRequest,
        now_ms: i64,
    ) -> Result<HttpResponse, SyncError> {
        set_bearer_header(&mut request.headers, &token.access_token);
        let resp = self.http.execute(request.clone())?;
        if resp.status == 401 {
            let refreshed = refresh_access_token(
                self.http,
                &self.config,
                self.token_store,
                token,
                now_ms,
            )?;
            *token = refreshed;
            set_bearer_header(&mut request.headers, &token.access_token);
            let retry = self.http.execute(request)?;
            if retry.status == 401 {
                return Err(SyncError::AuthRequired);
            }
            return Ok(retry);
        }
        Ok(resp)
    }

    fn authed_execute_to_file_with_progress(
        &self,
        token: &mut SealedOAuthToken,
        mut request: HttpRequest,
        dest_path: &Path,
        max_bytes: u64,
        now_ms: i64,
        on_progress: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<HttpResponse, SyncError> {
        set_bearer_header(&mut request.headers, &token.access_token);
        let resp = self.http.execute_to_file_with_progress(
            request.clone(),
            dest_path,
            max_bytes,
            on_progress,
        )?;
        if resp.status == 401 {
            let refreshed = refresh_access_token(
                self.http,
                &self.config,
                self.token_store,
                token,
                now_ms,
            )?;
            *token = refreshed;
            set_bearer_header(&mut request.headers, &token.access_token);
            let retry = self.http.execute_to_file_with_progress(
                request,
                dest_path,
                max_bytes,
                on_progress,
            )?;
            if retry.status == 401 {
                return Err(SyncError::AuthRequired);
            }
            return Ok(retry);
        }
        Ok(resp)
    }
}

struct SyncFolders {
    root_id: String,
    sync_id: String,
    envelopes_id: String,
    blobs_id: String,
}

fn set_bearer_header(headers: &mut Vec<(String, String)>, access_token: &str) {
    headers.retain(|(k, _)| !k.eq_ignore_ascii_case("Authorization"));
    headers.push(("Authorization".to_string(), format!("Bearer {access_token}")));
}

fn index_remote_blobs(
    files: &[DriveFileMeta],
) -> Result<BTreeMap<String, DriveFileMeta>, SyncError> {
    let mut map = BTreeMap::new();
    for f in files {
        validate_safe_sync_entry_name(&format!("blobs/{}", f.name))?;
        if let Some((sha, _)) = f.name.split_once('.') {
            map.insert(sha.to_string(), f.clone());
        }
    }
    Ok(map)
}

fn load_cached_root_folder_id(conn: &Connection) -> Result<Option<String>, SyncError> {
    let id = conn
        .query_row(
            "SELECT drive_folder_id FROM sync_device_state WHERE singleton_id = 1",
            [],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten();
    Ok(id)
}

fn persist_root_folder_id(
    conn: &Connection,
    folder_id: &str,
    now_ms: i64,
) -> Result<(), SyncError> {
    conn.execute(
        "UPDATE sync_device_state
         SET drive_folder_id = ?1,
             updated_ms = MAX(updated_ms, ?2)
         WHERE singleton_id = 1",
        params![folder_id, now_ms],
    )?;
    Ok(())
}

fn load_sync_status_opt(conn: &Connection) -> Result<Option<SyncStatusKind>, SyncError> {
    let raw = conn
        .query_row(
            "SELECT sync_status FROM sync_device_state WHERE singleton_id = 1",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    Ok(raw.map(|s| SyncStatusKind::from_db_str(&s)))
}

fn load_sync_status(conn: &Connection) -> Result<SyncStatusKind, SyncError> {
    let raw: String = conn.query_row(
        "SELECT sync_status FROM sync_device_state WHERE singleton_id = 1",
        [],
        |r| r.get(0),
    )?;
    Ok(SyncStatusKind::from_db_str(&raw))
}

fn check_books_not_paused(conn: &Connection) -> Result<(), SyncError> {
    if load_sync_status_opt(conn)? == Some(SyncStatusKind::PausedAfterRestore) {
        return Err(SyncError::PausedAfterRestore);
    }
    Ok(())
}

fn mark_auth_required(conn: &Connection, now_ms: i64, code: &str) -> Result<(), SyncError> {
    conn.execute(
        "UPDATE sync_device_state
         SET sync_status = CASE
                 WHEN sync_status = 'paused_after_restore' THEN 'paused_after_restore'
                 ELSE 'auth_required'
             END,
             last_error_code = ?1,
             updated_ms = MAX(updated_ms, ?2)
         WHERE singleton_id = 1",
        params![code, now_ms],
    )?;
    Ok(())
}

fn mark_sync_error(conn: &Connection, now_ms: i64, code: &str) -> Result<(), SyncError> {
    conn.execute(
        "UPDATE sync_device_state
         SET sync_status = CASE
                 WHEN sync_status = 'paused_after_restore' THEN 'paused_after_restore'
                 ELSE 'error'
             END,
             last_error_code = ?1,
             updated_ms = MAX(updated_ms, ?2)
         WHERE singleton_id = 1",
        params![code, now_ms],
    )?;
    Ok(())
}

fn classify_sync_error_code(err: &SyncError) -> String {
    match err {
        SyncError::HttpError { status, .. } => format!("http_{status}"),
        SyncError::ForbiddenContent(_) => "forbidden_content".to_string(),
        SyncError::DigestMismatch { .. } => "digest_mismatch".to_string(),
        SyncError::OAuthNotConfigured => "oauth_not_configured".to_string(),
        SyncError::UnsafeUrl(_) => "unsafe_url".to_string(),
        _ => "sync_error".to_string(),
    }
}

fn merge_apply_report(dst: &mut SyncApplyReport, src: &SyncApplyReport) {
    crate::merge::merge_apply_report(dst, src);
}

fn build_remote_book_filename(title: &str, book_id: &str) -> String {
    let mut slug = String::new();
    for ch in title.chars() {
        if slug.len() >= 48 {
            break;
        }
        if ch.is_ascii_alphanumeric() {
            slug.push(ch);
        } else if (ch == ' ' || ch == '-' || ch == '_') && !slug.ends_with('_') && !slug.is_empty()
        {
            slug.push('_');
        }
    }
    let clean_slug = slug.trim_matches('_');
    if clean_slug.is_empty() {
        format!("{book_id}.pdf")
    } else {
        format!("{clean_slug}__{book_id}.pdf")
    }
}

fn acknowledged_offset(range: Option<&str>, offset: u64, sent: u64, total: u64) -> Result<u64, SyncError> {
    let next = match range {
        None => Some(0),
        Some(value) => value.trim().strip_prefix("bytes=0-")
            .and_then(|last| last.parse::<u64>().ok())
            .and_then(|last| last.checked_add(1)),
    };
    next.filter(|&n| n >= offset && n <= sent && n < total)
        .ok_or_else(|| SyncError::DriveError("Drive trả về phạm vi dữ liệu không hợp lệ.".into()))
}

#[test]
fn resumable_offsets_reject_backward_out_of_bounds_and_malformed_ranges() {
    assert_eq!(acknowledged_offset(None, 0, 40, 80).unwrap(), 0);
    for value in [None, Some("bytes=0-2"), Some("bytes=0-50"), Some("bytes=2-10"), Some("bytes=0-18446744073709551615")] {
        assert!(acknowledged_offset(value, 10, 40, 80).is_err());
    }
}
