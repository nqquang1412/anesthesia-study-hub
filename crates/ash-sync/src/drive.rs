use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::Path;

use ash_core::db::sync_outbox::sha256_hex_bytes;
use ash_core::db::ensure_sync_device_state;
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
use crate::local_zip::load_all_outbox_events;
use crate::merge::apply_sync_envelope;
use crate::model::{
    MAX_SYNC_ENVELOPE_BYTES, RemoteBookEntry, SYNC_FORMAT_V1, SYNC_SCHEMA_VERSION, SyncApplyReport,
    SyncDeviceStatusDto, SyncEnvelope, SyncRunReport, SyncStatusKind,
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
        let row: (String, String, Option<String>, Option<String>, Option<i64>, Option<String>) = conn
            .query_row(
                "SELECT device_id, sync_status, drive_folder_id, account_label,
                        last_successful_sync_ms, last_error_code
                 FROM sync_device_state
                 WHERE singleton_id = 1",
                [],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                },
            )?;
        let pending_outbox_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sync_outbox WHERE uploaded_ms IS NULL",
            [],
            |r| r.get(0),
        )?;
        let applied_events_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM sync_applied_events", [], |r| r.get(0))?;
        let has_sealed_token = self.token_store.load().ok().flatten().is_some();

        Ok(SyncDeviceStatusDto {
            device_id: row.0,
            sync_status: SyncStatusKind::from_db_str(&row.1),
            drive_folder_id: row.2,
            drive_folder_name: self.config.drive_folder_name.clone(),
            account_label: row.3,
            pending_outbox_count,
            applied_events_count,
            last_successful_sync_ms: row.4,
            last_error_code: row.5,
            oauth_configured: self.config.is_configured(),
            has_sealed_token,
        })
    }

    pub fn sync_now(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        now_ms: i64,
    ) -> Result<SyncRunReport, SyncError> {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
        let device_id = ensure_sync_device_state(conn, now_ms)?;
        let current_status = load_sync_status(conn)?;
        if current_status == SyncStatusKind::PausedAfterRestore {
            return Err(SyncError::PausedAfterRestore);
        }

        let mut token = match ensure_valid_access_token(self.http, &self.config, self.token_store, now_ms) {
            Ok(tok) => tok,
            Err(SyncError::AuthRequired) => {
                mark_auth_required(conn, now_ms, "auth_required")?;
                return Err(SyncError::AuthRequired);
            }
            Err(err) => {
                mark_sync_error(conn, now_ms, "oauth_error")?;
                return Err(err);
            }
        };

        let result = self.run_sync_inner(conn, layout, &device_id, &mut token, now_ms);
        match &result {
            Ok(_) => {
                conn.execute(
                    "UPDATE sync_device_state
                     SET sync_status = 'ready',
                         last_successful_sync_ms = ?1,
                         last_error_code = NULL,
                         updated_ms = MAX(updated_ms, ?1)
                     WHERE singleton_id = 1",
                    params![now_ms],
                )?;
            }
            Err(SyncError::AuthRequired) => {
                mark_auth_required(conn, now_ms, "http_401")?;
            }
            Err(SyncError::PausedAfterRestore) => {}
            Err(err) => {
                mark_sync_error(conn, now_ms, &classify_sync_error_code(err))?;
            }
        }
        result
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

    pub fn reset_from_drive(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        now_ms: i64,
    ) -> Result<SyncApplyReport, SyncError> {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
        let local_device_id = ensure_sync_device_state(conn, now_ms)?;
        let mut token = match ensure_valid_access_token(self.http, &self.config, self.token_store, now_ms) {
            Ok(tok) => tok,
            Err(SyncError::AuthRequired) => {
                mark_auth_required(conn, now_ms, "auth_required")?;
                return Err(SyncError::AuthRequired);
            }
            Err(err) => return Err(err),
        };

        let folders = match self.ensure_sync_folders(conn, &mut token, now_ms) {
            Ok(f) => f,
            Err(SyncError::AuthRequired) => {
                mark_auth_required(conn, now_ms, "http_401")?;
                return Err(SyncError::AuthRequired);
            }
            Err(err) => return Err(err),
        };

        let remote_blobs = self.list_folder_files(&mut token, &folders.blobs_id, now_ms)?;
        let remote_blob_by_sha = index_remote_blobs(&remote_blobs)?;
        let remote_envelopes = self.list_folder_files(&mut token, &folders.envelopes_id, now_ms)?;

        let downloaded_envelopes = {
            let mut pairs = Vec::new();
            for env_meta in remote_envelopes {
                if !env_meta.name.to_ascii_lowercase().ends_with(".json") {
                    continue;
                }
                validate_safe_sync_entry_name(&format!("envelopes/{}", env_meta.name))?;
                if env_meta.name == format!("{local_device_id}.json") {
                    continue;
                }
                let bytes = self.download_file_bytes(
                    &mut token,
                    &env_meta.id,
                    MAX_SYNC_ENVELOPE_BYTES,
                    now_ms,
                )?;
                let envelope: SyncEnvelope = serde_json::from_slice(&bytes)?;
                pairs.push(envelope);
            }
            pairs
        };

        conn.execute("DELETE FROM sync_applied_events", [])?;

        let mut total = SyncApplyReport::default();
        for envelope in downloaded_envelopes {
            let rep = apply_sync_envelope(
                conn,
                layout,
                &envelope,
                |req_sha| {
                    let Some(meta) = remote_blob_by_sha.get(req_sha) else {
                        return Ok(None);
                    };
                    let blob_bytes = self.download_file_bytes(
                        &mut token,
                        &meta.id,
                        MAX_BLOB_DOWNLOAD_BYTES as usize,
                        now_ms,
                    )?;
                    Ok(Some(blob_bytes))
                },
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

    pub fn list_remote_books(
        &self,
        conn: &Connection,
        now_ms: i64,
    ) -> Result<Vec<RemoteBookEntry>, SyncError> {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
        let mut token = ensure_valid_access_token(self.http, &self.config, self.token_store, now_ms)?;
        let root_id = self.ensure_root_folder(conn, &mut token, now_ms)?;
        let books_folder_id = self.ensure_child_folder(&mut token, &root_id, "books", now_ms)?;
        let files = self.list_folder_files(&mut token, &books_folder_id, now_ms)?;

        let mut local_shas = HashSet::new();
        let mut stmt = conn.prepare("SELECT file_sha256 FROM library_books")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        for row in rows {
            local_shas.insert(row?);
        }

        let mut out = Vec::new();
        for f in files {
            if !f.name.to_ascii_lowercase().ends_with(".pdf") {
                continue;
            }
            let ash_sha256 = f.app_properties.get("ashSha256").cloned();
            let local_present = ash_sha256
                .as_deref()
                .is_some_and(|sha| local_shas.contains(sha));
            out.push(RemoteBookEntry {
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
        Ok(out)
    }

    pub fn upload_book_pdf(
        &self,
        conn: &Connection,
        layout: &StorageLayout,
        book_id: &str,
        now_ms: i64,
    ) -> Result<RemoteBookEntry, SyncError> {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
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
            .ok_or_else(|| SyncError::InvalidEnvelope(format!("library book not found: {trimmed}")))?;

        let safe_rel = validate_safe_rel_path(&rel_path)?;
        let abs_pdf_path = layout.root.join(safe_rel);
        let md = fs::symlink_metadata(&abs_pdf_path).map_err(|_| {
            SyncError::Io(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                format!("PDF file missing on disk: {}", abs_pdf_path.display()),
            ))
        })?;
        if md.file_type().is_symlink() || !md.is_file() {
            return Err(SyncError::ForbiddenContent(rel_path));
        }
        let disk_len = md.len();

        let mut token = ensure_valid_access_token(self.http, &self.config, self.token_store, now_ms)?;
        let root_id = self.ensure_root_folder(conn, &mut token, now_ms)?;
        let books_folder_id = self.ensure_child_folder(&mut token, &root_id, "books", now_ms)?;

        let existing = self.list_folder_files(&mut token, &books_folder_id, now_ms)?;
        if let Some(found) = existing.into_iter().find(|f| {
            f.app_properties
                .get("ashSha256")
                .is_some_and(|sha| sha == &file_sha256)
        }) {
            return Ok(RemoteBookEntry {
                drive_file_id: found.id,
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
                    .or_else(|| Some(trimmed.to_string())),
                ash_sha256: Some(file_sha256),
                local_present: true,
            });
        }

        let drive_name = build_remote_book_filename(&title, trimmed);
        let meta = json!({
            "name": drive_name,
            "parents": [books_folder_id],
            "mimeType": "application/pdf",
            "appProperties": {
                "ashBookId": trimmed,
                "ashSha256": file_sha256,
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
        validate_google_https_url(&session_uri)?;

        let put_resp = self.authed_execute(
            &mut token,
            HttpRequest {
                method: HttpMethod::Put,
                url: session_uri,
                headers: vec![
                    ("Content-Type".to_string(), "application/pdf".to_string()),
                    ("Content-Length".to_string(), disk_len.to_string()),
                ],
                body: HttpBody::FilePath(abs_pdf_path),
            },
            now_ms,
        )?;
        if !(200..300).contains(&put_resp.status) {
            return Err(SyncError::HttpError {
                status: put_resp.status,
                message: put_resp.body_text(),
            });
        }

        let created: DriveFileMeta = serde_json::from_slice(&put_resp.body)?;
        let _ = conn.execute(
            "UPDATE library_books
             SET drive_file_id = ?1,
                 updated_ms = MAX(updated_ms, ?2)
             WHERE id = ?3",
            params![&created.id, now_ms, trimmed],
        );
        Ok(RemoteBookEntry {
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
        })
    }

    pub fn download_book_pdf(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        pdf_engine: &PdfEngine,
        drive_file_id: &str,
        now_ms: i64,
    ) -> Result<BookImportResult, SyncError> {
        if now_ms < 0 {
            return Err(SyncError::InvalidInput("now_ms must be non-negative"));
        }
        let clean_id = drive_file_id.trim();
        if clean_id.is_empty() || clean_id.contains('/') || clean_id.contains('?') {
            return Err(SyncError::InvalidInput("invalid drive_file_id"));
        }

        let mut token = ensure_valid_access_token(self.http, &self.config, self.token_store, now_ms)?;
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

        let dl_url = format!("{DRIVE_FILES_URL}/{}?alt=media", percent_encode(clean_id));
        let staged_path = layout.tmp_dir.join(format!("drive_book_{}.pdf", Uuid::new_v4()));
        struct StagedFileGuard(std::path::PathBuf);
        impl Drop for StagedFileGuard {
            fn drop(&mut self) {
                let _ = fs::remove_file(&self.0);
            }
        }
        let _staged_guard = StagedFileGuard(staged_path.clone());

        let dl_resp = self.authed_execute_to_file(
            &mut token,
            HttpRequest {
                method: HttpMethod::Get,
                url: dl_url,
                headers: Vec::new(),
                body: HttpBody::Empty,
            },
            &staged_path,
            MAX_REMOTE_BOOK_DOWNLOAD_BYTES,
            now_ms,
        )?;
        if !(200..300).contains(&dl_resp.status) {
            return Err(SyncError::HttpError {
                status: dl_resp.status,
                message: dl_resp.body_text(),
            });
        }

        if let Some(expected_sha) = meta.app_properties.get("ashSha256") {
            let downloaded_bytes = fs::read(&staged_path)?;
            let actual_sha = sha256_hex_bytes(&downloaded_bytes);
            if !actual_sha.eq_ignore_ascii_case(expected_sha) {
                return Err(SyncError::DigestMismatch {
                    path: format!("books/{}", meta.name),
                });
            }
        }

        let preferred_uuid = meta
            .app_properties
            .get("ashBookId")
            .and_then(|s| Uuid::parse_str(s).ok())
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
            &staged_path,
            Some(&meta.name),
            now_ms,
        )?;
        Ok(result)
    }

    fn run_sync_inner(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        device_id: &str,
        token: &mut SealedOAuthToken,
        now_ms: i64,
    ) -> Result<SyncRunReport, SyncError> {
        let folders = self.ensure_sync_folders(conn, token, now_ms)?;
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

        let remote_blobs = self.list_folder_files(token, &folders.blobs_id, now_ms)?;
        let mut remote_blob_by_sha = index_remote_blobs(&remote_blobs)?;

        let mut needed_blobs = HashSet::new();
        for event in &events {
            for sha in &event.required_blob_sha256s {
                needed_blobs.insert(sha.clone());
            }
        }

        let mut uploaded_blobs = 0usize;
        for sha in needed_blobs {
            if remote_blob_by_sha.contains_key(&sha) {
                continue;
            }
            let ext: Option<String> = conn
                .query_row(
                    "SELECT file_ext FROM flashcard_media_blobs WHERE sha256 = ?1",
                    params![&sha],
                    |r| r.get(0),
                )
                .optional()?;
            let Some(ext) = ext else {
                continue;
            };
            let disk_path = layout.media_flashcards_dir.join(format!("{sha}.{ext}"));
            if !disk_path.is_file() {
                continue;
            }
            let blob_name = format!("{sha}.{ext}");
            validate_safe_sync_entry_name(&format!("blobs/{blob_name}"))?;
            let bytes = fs::read(&disk_path)?;
            let mime = match ext.as_str() {
                "png" => "image/png",
                "jpg" => "image/jpeg",
                "webp" => "image/webp",
                _ => "application/octet-stream",
            };
            let uploaded = self.upload_multipart_file(
                token,
                &folders.blobs_id,
                &blob_name,
                mime,
                &bytes,
                None,
                now_ms,
            )?;
            remote_blob_by_sha.insert(sha, uploaded);
            uploaded_blobs += 1;
        }

        let envelope = SyncEnvelope {
            format: SYNC_FORMAT_V1.to_string(),
            schema_version: SYNC_SCHEMA_VERSION,
            source_device_id: device_id.to_string(),
            generated_at_ms: now_ms,
            events,
        };
        let env_bytes = serde_json::to_vec(&envelope)?;
        if env_bytes.len() > MAX_SYNC_ENVELOPE_BYTES {
            return Err(SyncError::InvalidEnvelope(
                "local sync envelope exceeds max budget".into(),
            ));
        }

        let local_env_name = format!("{device_id}.json");
        validate_safe_sync_entry_name(&format!("envelopes/{local_env_name}"))?;
        let remote_envelopes = self.list_folder_files(token, &folders.envelopes_id, now_ms)?;
        let existing_local_id = remote_envelopes
            .iter()
            .find(|f| f.name == local_env_name)
            .map(|f| f.id.clone());

        let uploaded_env = self.upload_multipart_file(
            token,
            &folders.envelopes_id,
            &local_env_name,
            "application/json",
            &env_bytes,
            existing_local_id.as_deref(),
            now_ms,
        )?;

        if max_seq > 0 {
            conn.execute(
                "UPDATE sync_outbox
                 SET uploaded_ms = ?1,
                     remote_file_id = ?2
                 WHERE device_seq <= ?3 AND uploaded_ms IS NULL",
                params![now_ms, &uploaded_env.id, max_seq],
            )?;
        }

        let mut pulled_envelopes = 0usize;
        let mut total_apply = SyncApplyReport::default();
        for env_meta in remote_envelopes {
            if !env_meta.name.to_ascii_lowercase().ends_with(".json") {
                continue;
            }
            validate_safe_sync_entry_name(&format!("envelopes/{}", env_meta.name))?;
            if env_meta.name == local_env_name {
                continue;
            }
            let bytes = self.download_file_bytes(
                token,
                &env_meta.id,
                MAX_SYNC_ENVELOPE_BYTES,
                now_ms,
            )?;
            let remote_env: SyncEnvelope = serde_json::from_slice(&bytes)?;
            let rep = apply_sync_envelope(
                conn,
                layout,
                &remote_env,
                |req_sha| {
                    let Some(blob_meta) = remote_blob_by_sha.get(req_sha) else {
                        return Ok(None);
                    };
                    let blob_bytes = self.download_file_bytes(
                        token,
                        &blob_meta.id,
                        MAX_BLOB_DOWNLOAD_BYTES as usize,
                        now_ms,
                    )?;
                    Ok(Some(blob_bytes))
                },
                now_ms,
            )?;
            pulled_envelopes += 1;
            merge_apply_report(&mut total_apply, &rep);
        }

        Ok(SyncRunReport {
            uploaded_events: pending_count,
            uploaded_blobs,
            pulled_envelopes,
            apply_report: total_apply,
            synced_at_ms: now_ms,
        })
    }

    fn ensure_sync_folders(
        &self,
        conn: &Connection,
        token: &mut SealedOAuthToken,
        now_ms: i64,
    ) -> Result<SyncFolders, SyncError> {
        let root_id = self.ensure_root_folder(conn, token, now_ms)?;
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

    fn ensure_root_folder(
        &self,
        conn: &Connection,
        token: &mut SealedOAuthToken,
        now_ms: i64,
    ) -> Result<String, SyncError> {
        let existing_id: Option<String> = conn
            .query_row(
                "SELECT drive_folder_id FROM sync_device_state WHERE singleton_id = 1",
                [],
                |r| r.get(0),
            )
            .optional()?
            .flatten();
        if let Some(id) = existing_id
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

        let folder_id = self.find_or_create_folder(
            token,
            "root",
            &self.config.drive_folder_name,
            now_ms,
        )?;
        conn.execute(
            "UPDATE sync_device_state
             SET drive_folder_id = ?1,
                 updated_ms = MAX(updated_ms, ?2)
             WHERE singleton_id = 1",
            params![&folder_id, now_ms],
        )?;
        Ok(folder_id)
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

    fn authed_execute_to_file(
        &self,
        token: &mut SealedOAuthToken,
        mut request: HttpRequest,
        dest_path: &Path,
        max_bytes: u64,
        now_ms: i64,
    ) -> Result<HttpResponse, SyncError> {
        set_bearer_header(&mut request.headers, &token.access_token);
        let resp = self.http.execute_to_file(request.clone(), dest_path, max_bytes)?;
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
            let retry = self.http.execute_to_file(request, dest_path, max_bytes)?;
            if retry.status == 401 {
                return Err(SyncError::AuthRequired);
            }
            return Ok(retry);
        }
        Ok(resp)
    }
}

struct SyncFolders {
    #[allow(dead_code)]
    root_id: String,
    #[allow(dead_code)]
    sync_id: String,
    envelopes_id: String,
    blobs_id: String,
}

fn set_bearer_header(headers: &mut Vec<(String, String)>, access_token: &str) {
    headers.retain(|(k, _)| !k.eq_ignore_ascii_case("Authorization"));
    headers.push(("Authorization".to_string(), format!("Bearer {access_token}")));
}

fn index_remote_blobs(files: &[DriveFileMeta]) -> Result<BTreeMap<String, DriveFileMeta>, SyncError> {
    let mut map = BTreeMap::new();
    for f in files {
        validate_safe_sync_entry_name(&format!("blobs/{}", f.name))?;
        if let Some((sha, _)) = f.name.split_once('.') {
            map.insert(sha.to_string(), f.clone());
        }
    }
    Ok(map)
}

fn load_sync_status(conn: &Connection) -> Result<SyncStatusKind, SyncError> {
    let raw: String = conn.query_row(
        "SELECT sync_status FROM sync_device_state WHERE singleton_id = 1",
        [],
        |r| r.get(0),
    )?;
    Ok(SyncStatusKind::from_db_str(&raw))
}

fn mark_auth_required(conn: &Connection, now_ms: i64, code: &str) -> Result<(), SyncError> {
    conn.execute(
        "UPDATE sync_device_state
         SET sync_status = 'auth_required',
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
         SET sync_status = 'error',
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
    dst.envelopes_processed += src.envelopes_processed;
    dst.events_applied += src.events_applied;
    dst.events_skipped += src.events_skipped;
    dst.events_deferred += src.events_deferred;
    dst.blobs_imported += src.blobs_imported;
    dst.fsrs_cards_replayed += src.fsrs_cards_replayed;
    dst.sessions_imported += src.sessions_imported;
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
