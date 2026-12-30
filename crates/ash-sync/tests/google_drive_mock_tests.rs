#[path = "../../ash-core/tests/common/gmhs_fixture.rs"]
mod gmhs_fixture;

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use ash_core::backup::{BackupOptions, create_backup_zip, restore_backup_zip};
use ash_core::db::{
    canonical_json_and_sha256, ensure_sync_device_state, mark_sync_paused_after_restore,
    open_database,
};
use ash_core::flashcards::media::ingest_flashcard_image_bytes;
use ash_core::flashcards::store::{CreateFlashcardInput, create_flashcard, get_flashcard, list_flashcards, review_flashcard};
use ash_core::flashcards::{FlashcardCardType, FlashcardImageRef, FlashcardSourceKind};
use ash_core::knowledge::KnowledgeIndex;
use ash_core::library::PdfEngine;
use ash_core::library::store::{get_library_book, list_library_books, register_imported_pdf_in_library};
use ash_core::qbank::importer::import_gmhs_zip;
use ash_core::qbank::session::{
    CreateStudySessionInput, QuestionPoolFilter, StudyMode, StudySessionStatus,
    create_study_session, get_study_session_state, submit_tutor_item,
};
use ash_core::srs::{SrsRating, get_srs_card, override_srs_review, qbank_card_id};
use ash_core::svg::AshSvgRenderer;
use ash_storage::{StorageLayout, resolve_android_data_root};
use ash_sync::{
    DRIVE_FILE_SCOPE, GoogleDriveClient, HttpBody, HttpMethod, HttpRequest, HttpResponse,
    OAuthBuildConfig, OAuthTokenStore, SYNC_FORMAT_V1, SealedOAuthToken, SyncEnvelope, SyncError,
    SyncEventRecord, SyncHttpClient, SyncStatusKind, apply_sync_envelope,
    exchange_code_and_persist, validate_google_https_url,
};
use gmhs_fixture::GmhsSyntheticFixture;
use serde_json::{Value, json};
use tempfile::TempDir;
use uuid::Uuid;

const ONE_BY_ONE_PNG: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44,
    0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F,
    0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00,
    0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49,
    0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
];

struct TestPdfEngineGuard {
    _lock: MutexGuard<'static, ()>,
    engine: Arc<PdfEngine>,
}

impl Drop for TestPdfEngineGuard {
    fn drop(&mut self) {
        let _ = self.engine.close_all_books();
    }
}

fn acquire_pdf_engine() -> TestPdfEngineGuard {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    static ENGINE: OnceLock<Arc<PdfEngine>> = OnceLock::new();
    let lock = LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let pdfium_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("src-tauri")
        .join("vendor")
        .join("pdfium")
        .join("win-x64")
        .join("pdfium.dll");
    let engine = Arc::clone(
        ENGINE.get_or_init(|| Arc::new(PdfEngine::new(Some(pdfium_path), 512 * 1024).unwrap())),
    );
    let _ = engine.close_all_books();
    TestPdfEngineGuard {
        _lock: lock,
        engine,
    }
}

fn build_test_pdf_bytes(text: &str, title: &str) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"%PDF-1.4\n");
    let mut offsets = [0usize; 7];

    offsets[1] = out.len();
    out.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    offsets[2] = out.len();
    out.extend_from_slice(b"2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n");
    offsets[3] = out.len();
    out.extend_from_slice(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    );
    offsets[4] = out.len();
    out.extend_from_slice(
        b"4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    );
    let stream = format!("BT /F1 18 Tf 72 720 Td ({text}) Tj ET");
    offsets[5] = out.len();
    out.extend_from_slice(
        format!(
            "5 0 obj\n<< /Length {} >>\nstream\n{stream}\nendstream\nendobj\n",
            stream.len()
        )
        .as_bytes(),
    );
    offsets[6] = out.len();
    out.extend_from_slice(format!("6 0 obj\n<< /Title ({title}) >>\nendobj\n").as_bytes());

    let xref_offset = out.len();
    out.extend_from_slice(b"xref\n0 7\n0000000000 65535 f \n");
    for off in offsets.iter().skip(1) {
        out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!("trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n")
            .as_bytes(),
    );
    out
}

fn build_large_test_pdf_bytes(text: &str, title: &str, min_bytes: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(min_bytes + 4096);
    out.extend_from_slice(b"%PDF-1.4\n");
    let mut offsets = [0usize; 7];

    offsets[1] = out.len();
    out.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    offsets[2] = out.len();
    out.extend_from_slice(b"2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n");
    offsets[3] = out.len();
    out.extend_from_slice(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    );
    offsets[4] = out.len();
    out.extend_from_slice(
        b"4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    );
    let stream = format!("BT /F1 18 Tf 72 720 Td ({text}) Tj ET");
    offsets[5] = out.len();
    out.extend_from_slice(
        format!(
            "5 0 obj\n<< /Length {} >>\nstream\n{stream}\nendstream\nendobj\n",
            stream.len()
        )
        .as_bytes(),
    );

    let pad_line = format!("% {}\n", "A".repeat(127));
    while out.len() < min_bytes {
        out.extend_from_slice(pad_line.as_bytes());
    }

    offsets[6] = out.len();
    out.extend_from_slice(format!("6 0 obj\n<< /Title ({title}) >>\nendobj\n").as_bytes());

    let xref_offset = out.len();
    out.extend_from_slice(b"xref\n0 7\n0000000000 65535 f \n");
    for off in offsets.iter().skip(1) {
        out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!("trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n")
            .as_bytes(),
    );
    out
}

#[derive(Default)]
struct InMemoryTokenStore {
    token: Mutex<Option<SealedOAuthToken>>,
}

impl InMemoryTokenStore {
    fn new(tok: Option<SealedOAuthToken>) -> Self {
        Self {
            token: Mutex::new(tok),
        }
    }
}

impl OAuthTokenStore for InMemoryTokenStore {
    fn load(&self) -> Result<Option<SealedOAuthToken>, SyncError> {
        Ok(self.token.lock().unwrap().clone())
    }

    fn save(&self, token: &SealedOAuthToken) -> Result<(), SyncError> {
        *self.token.lock().unwrap() = Some(token.clone());
        Ok(())
    }

    fn delete(&self) -> Result<(), SyncError> {
        *self.token.lock().unwrap() = None;
        Ok(())
    }
}

#[derive(Clone)]
struct MockDriveFile {
    id: String,
    name: String,
    mime_type: String,
    parents: Vec<String>,
    bytes: Vec<u8>,
    app_properties: HashMap<String, String>,
    trashed: bool,
}

#[derive(Clone)]
struct PendingResumableUpload {
    bytes: Vec<u8>,
    name: String,
    parents: Vec<String>,
    mime_type: String,
    app_properties: HashMap<String, String>,
}

#[derive(Default)]
struct MockDriveState {
    interrupt: bool,
    probes: usize,
    next_id: usize,
    files: HashMap<String, MockDriveFile>,
    resumables: HashMap<String, PendingResumableUpload>,
    request_count: usize,
    force_401_on_drive: bool,
    reject_refresh: bool,
    reject_code_exchange: bool,
    fail_upload_name: Option<String>,
}

#[derive(Clone)]
struct MockDriveHttpClient {
    state: Arc<Mutex<MockDriveState>>,
}

impl MockDriveHttpClient {
    fn new() -> Self {
        Self {
            state: Arc::new(Mutex::new(MockDriveState::default())),
        }
    }

    fn request_count(&self) -> usize {
        self.state.lock().unwrap().request_count
    }

    fn corrupt_remote_book_bytes(&self, file_id: &str, replacement: &[u8]) {
        let mut st = self.state.lock().unwrap();
        if let Some(f) = st.files.get_mut(file_id) {
            f.bytes = replacement.to_vec();
        }
    }
}

impl SyncHttpClient for MockDriveHttpClient {
    fn execute(&self, request: HttpRequest) -> Result<HttpResponse, SyncError> {
        let parsed = validate_google_https_url(&request.url)?;
        let mut st = self.state.lock().unwrap();
        st.request_count += 1;
        if request.url == ash_sync::GOOGLE_REVOKE_ENDPOINT {
            return Err(std::io::Error::from(std::io::ErrorKind::NotConnected).into());
        }

        let body_bytes = match &request.body {
            HttpBody::Empty => Vec::new(),
            HttpBody::Bytes(b) => b.clone(),
            HttpBody::FileSlice { path, offset, len } => {
                use std::io::{Read, Seek, SeekFrom};
                let mut f = fs::File::open(path)?;
                f.seek(SeekFrom::Start(*offset))?;
                let mut part = vec![0; *len as usize];
                f.read_exact(&mut part)?;
                part
            }
        };

        if parsed.host == "oauth2.googleapis.com" && parsed.path_and_query.starts_with("/token") {
            let body_str = String::from_utf8_lossy(&body_bytes);
            if (body_str.contains("grant_type=refresh_token") && st.reject_refresh)
                || (body_str.contains("grant_type=authorization_code") && st.reject_code_exchange)
            {
                return Ok(HttpResponse {
                    status: 400,
                    headers: Vec::new(),
                    body: br#"{"error":"invalid_grant"}"#.to_vec(),
                });
            }
            let payload = json!({
                "access_token": "fresh-mock-access-token",
                "refresh_token": "mock-refresh-token",
                "expires_in": 3600,
                "scope": DRIVE_FILE_SCOPE,
            });
            return Ok(HttpResponse {
                status: 200,
                headers: Vec::new(),
                body: serde_json::to_vec(&payload)?,
            });
        }

        let auth = request
            .headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("Authorization"))
            .map(|(_, v)| v.as_str())
            .unwrap_or_default();
        if auth != "Bearer mock-access-token" && auth != "Bearer fresh-mock-access-token" {
            return Ok(HttpResponse {
                status: 401,
                headers: Vec::new(),
                body: br#"{"error":"unauthorized"}"#.to_vec(),
            });
        }
        if st.force_401_on_drive {
            return Ok(HttpResponse {
                status: 401,
                headers: Vec::new(),
                body: br#"{"error":{"code":401,"message":"Invalid Credentials"}}"#.to_vec(),
            });
        }

        if parsed.path_and_query.starts_with("/drive/v3/about") {
            return Ok(HttpResponse {
                status: 200,
                headers: Vec::new(),
                body: serde_json::to_vec(&json!({
                    "user": {
                        "emailAddress": "doctor@anesthesia.local",
                        "displayName": "Dr. Nguyen"
                    }
                }))?,
            });
        }

        // Resumable PUT finish
        if request.method == HttpMethod::Put
            && let Some((_, upload_id)) = parsed.path_and_query.split_once("upload_id=")
        {
            let clean_uid = upload_id.split('&').next().unwrap_or(upload_id);
            let range = &request.headers.iter().find(|(k, _)| k == "Content-Range").unwrap().1;
            let (portion, total) = range.split_once('/').unwrap();
            let total = total.parse::<usize>().unwrap();
            let mut pending = st.resumables.remove(clean_uid).ok_or_else(|| {
                SyncError::DriveError("unknown mock resumable upload_id".into())
            })?;
            if portion == "bytes *" {
                assert!(body_bytes.is_empty());
                st.probes += 1;
            } else {
                let start = pending.bytes.len();
                assert_eq!(portion, format!("bytes {start}-{}", start + body_bytes.len() - 1));
                if st.interrupt {
                    st.interrupt = false;
                    pending.bytes.extend_from_slice(&body_bytes[..256 * 1024]);
                    st.resumables.insert(clean_uid.into(), pending);
                    return Err(std::io::Error::from(std::io::ErrorKind::ConnectionReset).into());
                }
                pending.bytes.extend_from_slice(&body_bytes);
            }
            if pending.bytes.len() < total {
                let last = pending.bytes.len() - 1;
                st.resumables.insert(clean_uid.into(), pending);
                return Ok(HttpResponse {
                    status: 308,
                    headers: vec![("Range".into(), format!("bytes=0-{last}"))],
                    body: vec![],
                });
            }
            let body_bytes = pending.bytes;
            st.next_id += 1;
            let file_id = format!("drive-file-{}", st.next_id);
            let meta = MockDriveFile {
                id: file_id.clone(),
                name: pending.name,
                mime_type: pending.mime_type,
                parents: pending.parents,
                bytes: body_bytes,
                app_properties: pending.app_properties,
                trashed: false,
            };
            let json_out = file_meta_json(&meta);
            st.files.insert(file_id, meta);
            return Ok(HttpResponse {
                status: 200,
                headers: Vec::new(),
                body: serde_json::to_vec(&json_out)?,
            });
        }

        // Resumable upload init
        if request.method == HttpMethod::Post
            && parsed.path_and_query.starts_with("/upload/drive/v3/files")
            && parsed.path_and_query.contains("uploadType=resumable")
        {
            let v: Value = serde_json::from_slice(&body_bytes)?;
            st.next_id += 1;
            let uid = format!("up-{}", st.next_id);
            st.resumables.insert(
                uid.clone(),
                PendingResumableUpload {
                    bytes: Vec::new(),
                    name: v["name"].as_str().unwrap_or("book.pdf").to_string(),
                    parents: v["parents"]
                        .as_array()
                        .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                        .unwrap_or_default(),
                    mime_type: v["mimeType"].as_str().unwrap_or("application/pdf").to_string(),
                    app_properties: parse_app_props(&v["appProperties"]),
                },
            );
            return Ok(HttpResponse {
                status: 200,
                headers: vec![(
                    "Location".to_string(),
                    format!("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id={uid}"),
                )],
                body: Vec::new(),
            });
        }

        // Multipart upload POST (create) or PATCH (update existing)
        if parsed.path_and_query.starts_with("/upload/drive/v3/files")
            && parsed.path_and_query.contains("uploadType=multipart")
        {
            let ct = request
                .headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case("Content-Type"))
                .map(|(_, v)| v.as_str())
                .unwrap_or_default();
            let boundary = ct.split("boundary=").nth(1).unwrap_or_default().trim();
            let (meta_json, media_bytes) = parse_multipart_related(boundary, &body_bytes);
            if let Some(name) = &st.fail_upload_name
                && meta_json["name"] == name.as_str()
            {
                return Err(std::io::Error::from(std::io::ErrorKind::ConnectionReset).into());
            }

            if request.method == HttpMethod::Patch {
                let path_only = parsed.path_and_query.split('?').next().unwrap_or_default();
                let fid = path_only.trim_start_matches("/upload/drive/v3/files/");
                let f = st.files.get_mut(fid).ok_or_else(|| {
                    SyncError::HttpError {
                        status: 404,
                        message: "file not found".into(),
                    }
                })?;
                if let Some(n) = meta_json["name"].as_str() {
                    f.name = n.to_string();
                }
                f.bytes = media_bytes;
                let json_out = file_meta_json(f);
                return Ok(HttpResponse {
                    status: 200,
                    headers: Vec::new(),
                    body: serde_json::to_vec(&json_out)?,
                });
            }

            st.next_id += 1;
            let file_id = format!("drive-file-{}", st.next_id);
            let meta = MockDriveFile {
                id: file_id.clone(),
                name: meta_json["name"].as_str().unwrap_or("file").to_string(),
                mime_type: "application/octet-stream".to_string(),
                parents: meta_json["parents"]
                    .as_array()
                    .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                    .unwrap_or_default(),
                bytes: media_bytes,
                app_properties: parse_app_props(&meta_json["appProperties"]),
                trashed: false,
            };
            let json_out = file_meta_json(&meta);
            st.files.insert(file_id, meta);
            return Ok(HttpResponse {
                status: 200,
                headers: Vec::new(),
                body: serde_json::to_vec(&json_out)?,
            });
        }

        // Metadata folder create
        if request.method == HttpMethod::Post && parsed.path_and_query.starts_with("/drive/v3/files")
        {
            let v: Value = serde_json::from_slice(&body_bytes)?;
            st.next_id += 1;
            let folder_id = format!("drive-folder-{}", st.next_id);
            let meta = MockDriveFile {
                id: folder_id.clone(),
                name: v["name"].as_str().unwrap_or("Folder").to_string(),
                mime_type: v["mimeType"]
                    .as_str()
                    .unwrap_or("application/vnd.google-apps.folder")
                    .to_string(),
                parents: v["parents"]
                    .as_array()
                    .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                    .unwrap_or_default(),
                bytes: Vec::new(),
                app_properties: HashMap::new(),
                trashed: false,
            };
            let json_out = file_meta_json(&meta);
            st.files.insert(folder_id, meta);
            return Ok(HttpResponse {
                status: 200,
                headers: Vec::new(),
                body: serde_json::to_vec(&json_out)?,
            });
        }

        // List files query
        if request.method == HttpMethod::Get && parsed.path_and_query.starts_with("/drive/v3/files?")
        {
            let q = extract_query_param(&parsed.path_and_query, "q").unwrap_or_default();
            let req_name = extract_q_eq(&q, "name");
            let req_mime = extract_q_eq(&q, "mimeType");
            let req_parent = extract_q_parent(&q);

            let mut matched: Vec<Value> = st
                .files
                .values()
                .filter(|f| !f.trashed)
                .filter(|f| req_name.as_deref().is_none_or(|n| f.name == n))
                .filter(|f| req_mime.as_deref().is_none_or(|m| f.mime_type == m))
                .filter(|f| {
                    req_parent
                        .as_deref()
                        .is_none_or(|p| f.parents.iter().any(|fp| fp == p))
                })
                .map(file_meta_json)
                .collect();
            matched.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
            return Ok(HttpResponse {
                status: 200,
                headers: Vec::new(),
                body: serde_json::to_vec(&json!({ "files": matched }))?,
            });
        }

        // Get file metadata or alt=media
        if request.method == HttpMethod::Get
            && parsed.path_and_query.starts_with("/drive/v3/files/")
        {
            let path_only = parsed.path_and_query.split('?').next().unwrap_or_default();
            let fid = path_only.trim_start_matches("/drive/v3/files/");
            let Some(file) = st.files.get(fid) else {
                return Ok(HttpResponse {
                    status: 404,
                    headers: Vec::new(),
                    body: br#"{"error":"not_found"}"#.to_vec(),
                });
            };
            if parsed.path_and_query.contains("alt=media") {
                return Ok(HttpResponse {
                    status: 200,
                    headers: Vec::new(),
                    body: file.bytes.clone(),
                });
            }
            if parsed.path_and_query.contains("fields=id,trashed") {
                return Ok(HttpResponse {
                    status: 200,
                    headers: Vec::new(),
                    body: serde_json::to_vec(&json!({
                        "id": file.id,
                        "trashed": file.trashed,
                    }))?,
                });
            }
            return Ok(HttpResponse {
                status: 200,
                headers: Vec::new(),
                body: serde_json::to_vec(&file_meta_json(file))?,
            });
        }

        Err(SyncError::DriveError(format!(
            "unhandled mock request: {} {}",
            request.method.as_str(),
            parsed.path_and_query
        )))
    }

    fn execute_to_file(
        &self,
        request: HttpRequest,
        dest_path: &Path,
        max_bytes: u64,
    ) -> Result<HttpResponse, SyncError> {
        let mut noop = |_, _| {};
        self.execute_to_file_with_progress(request, dest_path, max_bytes, &mut noop)
    }

    fn execute_to_file_with_progress(
        &self,
        request: HttpRequest,
        dest_path: &Path,
        max_bytes: u64,
        on_progress: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<HttpResponse, SyncError> {
        let mut resp = self.execute(request)?;
        if (resp.body.len() as u64) > max_bytes {
            return Err(SyncError::InvalidEnvelope("mock download exceeded max_bytes".into()));
        }
        if (200..300).contains(&resp.status) {
            if let Some(parent) = dest_path.parent() {
                fs::create_dir_all(parent)?;
            }
            let total = resp.body.len() as u64;
            let mut written = 0u64;
            let mut out = fs::File::create(dest_path)?;
            for chunk in resp.body.chunks(64 * 1024) {
                use std::io::Write as _;
                out.write_all(chunk)?;
                written += chunk.len() as u64;
                on_progress(written, Some(total));
            }
            out.sync_all()?;
            resp.body.clear();
        }
        Ok(resp)
    }
}

fn parse_app_props(val: &Value) -> HashMap<String, String> {
    let mut map = HashMap::new();
    if let Some(obj) = val.as_object() {
        for (k, v) in obj {
            if let Some(s) = v.as_str() {
                map.insert(k.clone(), s.to_string());
            }
        }
    }
    map
}

fn file_meta_json(f: &MockDriveFile) -> Value {
    json!({
        "id": f.id,
        "name": f.name,
        "size": f.bytes.len().to_string(),
        "modifiedTime": "2026-12-10T09:00:00Z",
        "trashed": f.trashed,
        "appProperties": f.app_properties,
    })
}

fn parse_multipart_related(boundary: &str, raw: &[u8]) -> (Value, Vec<u8>) {
    let delim = format!("--{boundary}");
    let text = raw;
    let first = find_subslice(text, delim.as_bytes()).unwrap();
    let after_first = &text[first + delim.len()..];
    let second = find_subslice(after_first, delim.as_bytes()).unwrap();
    let part1 = &after_first[..second];
    let p1_body_start = find_subslice(part1, b"\r\n\r\n").unwrap() + 4;
    let p1_json_bytes = part1[p1_body_start..].strip_suffix(b"\r\n").unwrap();
    let meta: Value = serde_json::from_slice(p1_json_bytes).unwrap();

    let after_second = &after_first[second + delim.len()..];
    let close_delim = format!("\r\n--{boundary}--");
    let third = find_subslice(after_second, close_delim.as_bytes()).unwrap();
    let part2 = &after_second[..third];
    let p2_body_start = find_subslice(part2, b"\r\n\r\n").unwrap() + 4;
    let media = part2[p2_body_start..].to_vec();
    (meta, media)
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn extract_query_param(pq: &str, name: &str) -> Option<String> {
    let (_, query) = pq.split_once('?')?;
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if k == name {
            return Some(percent_decode(v));
        }
    }
    None
}

fn percent_decode(raw: &str) -> String {
    let b = raw.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(byte) = u8::from_str_radix(&raw[i + 1..i + 3], 16)
        {
            out.push(byte);
            i += 3;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn extract_q_eq(q: &str, key: &str) -> Option<String> {
    let needle = format!("{key}='");
    let start = q.find(&needle)? + needle.len();
    let rest = &q[start..];
    let end = rest.find('\'')?;
    Some(rest[..end].to_string())
}

fn extract_q_parent(q: &str) -> Option<String> {
    let end = q.find("' in parents")?;
    let prefix = &q[..end];
    let start = prefix.rfind('\'')? + 1;
    Some(prefix[start..].to_string())
}

fn test_config() -> OAuthBuildConfig {
    OAuthBuildConfig {
        client_id: "test-client-id.apps.googleusercontent.com".to_string(),
        client_secret: Some("test-client-secret".to_string()),
        drive_folder_name: "AnesthesiaStudyHub".to_string(),
    }
}

fn valid_sealed_token(now_ms: i64) -> SealedOAuthToken {
    SealedOAuthToken {
        access_token: "mock-access-token".to_string(),
        refresh_token: Some("mock-refresh-token".to_string()),
        expires_at_ms: now_ms + 3_600_000,
        scope: DRIVE_FILE_SCOPE.to_string(),
        account_email: Some("doctor@anesthesia.local".to_string()),
        account_name: Some("Dr. Nguyen".to_string()),
        updated_ms: now_ms,
    }
}

struct MockDevice {
    _root: TempDir,
    layout: StorageLayout,
    conn: rusqlite::Connection,
}

impl MockDevice {
    fn new(now_ms: i64) -> Self {
        let root = tempfile::tempdir().unwrap();
        let layout = resolve_android_data_root(root.path()).unwrap();
        let conn = open_database(&layout.db_path(), &layout.backups_dir).unwrap();
        ensure_sync_device_state(&conn, now_ms).unwrap();
        Self {
            _root: root,
            layout,
            conn,
        }
    }
}

trait LayoutExt {
    fn db_path(&self) -> PathBuf;
}

impl LayoutExt for StorageLayout {
    fn db_path(&self) -> PathBuf {
        self.db_dir.join("anesthesia.sqlite")
    }
}

#[cfg(windows)]
#[test]
fn windows_offline_sign_out_clears_dpapi_and_disables_sync() {
    let dev = MockDevice::new(1);
    let store = ash_sync::WindowsDpapiTokenStore::new(dev.layout.clone());
    let http = MockDriveHttpClient::new();
    let token = valid_sealed_token(1);
    store.save(&token).unwrap();
    ash_sync::persist_signed_in_device_state(&dev.conn, &token, 1).unwrap();
    ash_sync::sign_out(&http, &store, &dev.conn, 2).unwrap();
    assert_eq!(http.request_count(), 1);
    assert!(store.load().unwrap().is_none());
    let client = GoogleDriveClient::new(&http, &store, test_config());
    assert_eq!(client.get_sync_status(&dev.conn).unwrap().sync_status, SyncStatusKind::Disabled);
}

#[test]
fn validates_only_allowlisted_google_https_urls() {
    assert!(validate_google_https_url("https://oauth2.googleapis.com/token").is_ok());
    assert!(
        validate_google_https_url("https://www.googleapis.com/drive/v3/files?fields=id").is_ok()
    );

    for bad in [
        "",
        "http://oauth2.googleapis.com/token",
        "https://evil.example.com/drive/v3/files",
        "https://accounts.google.com/o/oauth2/v2/auth",
        "https://www.googleapis.com:8443/drive/v3/files",
        "https://user@www.googleapis.com/drive/v3/files",
        "https://www.googleapis.com/drive/v3/files#frag",
        "https://www.googleapis.com\\bad",
    ] {
        assert!(
            matches!(validate_google_https_url(bad), Err(SyncError::UnsafeUrl(_))),
            "expected UnsafeUrl for '{bad}'"
        );
    }
}

#[test]
fn drive_two_device_sync_roundtrip_and_oauth_exchange() {
    let http = MockDriveHttpClient::new();
    let cfg = test_config();
    let now = 1_700_000_000_000;

    let mut dev_a = MockDevice::new(now);
    let mut dev_b = MockDevice::new(now);
    let store_a = InMemoryTokenStore::new(None);
    let store_b = InMemoryTokenStore::new(Some(valid_sealed_token(now)));

    let tok_a = exchange_code_and_persist(
        &http,
        &cfg,
        &store_a,
        &dev_a.conn,
        "auth-code-123",
        "verifier-1234567890123456789012345678901234567890",
        "http://127.0.0.1:41234/oauth2/callback",
        now,
    )
    .unwrap();
    assert_eq!(tok_a.account_email.as_deref(), Some("doctor@anesthesia.local"));

    for suffix in ["", "-wal", "-shm", "-journal"] {
        std::fs::write(dev_a.layout.db_dir.join(format!("pdf_search_cache.sqlite{suffix}")), b"private-index-only").unwrap();
    }
    // Device A creates image + flashcard + review log, then pushes to Drive
    let blob = ingest_flashcard_image_bytes(&mut dev_a.conn, &dev_a.layout, ONE_BY_ONE_PNG, now + 100)
        .unwrap();
    let card = create_flashcard(
        &mut dev_a.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "MAC của Isoflurane".into(),
            back: "1.15%".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![FlashcardImageRef {
                sha256: blob.sha256.clone(),
                caption: None,
            }],
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        now + 200,
    )
    .unwrap();
    let rev_a = review_flashcard(
        &mut dev_a.conn,
        &card.id,
        SrsRating::Good,
        "drive-rev-a1",
        Some(4_000),
        now + 300,
    )
    .unwrap();

    let client_a = GoogleDriveClient::new(&http, &store_a, cfg.clone());
    let run_a1 = client_a.sync_now(&mut dev_a.conn, &dev_a.layout, now + 1_000).unwrap();
    assert!(run_a1.uploaded_events >= 2);
    assert_eq!(run_a1.uploaded_blobs, 1);
    assert!(http.state.lock().unwrap().files.values().all(|file|
        !file.name.contains("pdf_search_cache") && file.bytes != b"private-index-only"
    ));

    let status_a = client_a.get_sync_status(&dev_a.conn).unwrap();
    assert_eq!(status_a.sync_status, SyncStatusKind::Ready);
    assert_eq!(status_a.pending_outbox_count, 0);
    assert!(status_a.drive_folder_id.is_some());

    // Device B syncs from Drive -> receives blob, flashcard, and FSRS card state
    let client_b = GoogleDriveClient::new(&http, &store_b, cfg);
    let run_b1 = client_b.sync_now(&mut dev_b.conn, &dev_b.layout, now + 2_000).unwrap();
    assert_eq!(run_b1.pulled_envelopes, 1);
    assert_eq!(run_b1.apply_report.blobs_imported, 1);
    let cards_b = list_flashcards(&dev_b.conn, None, 20, 0).unwrap();
    assert_eq!(cards_b.len(), 1);
    assert_eq!(cards_b[0].id, card.id);
    assert!(get_srs_card(&dev_b.conn, &rev_a.card.card_id).unwrap().is_some());

    // Device B reviews the card offline, then syncs back -> Device A converges on B's second review
    let rev_b2 = review_flashcard(
        &mut dev_b.conn,
        &card.id,
        SrsRating::Easy,
        "drive-rev-b2",
        Some(3_000),
        now + 90_000_000,
    )
    .unwrap();
    client_b
        .sync_now(&mut dev_b.conn, &dev_b.layout, now + 90_001_000)
        .unwrap();
    let run_a2 = client_a
        .sync_now(&mut dev_a.conn, &dev_a.layout, now + 90_002_000)
        .unwrap();
    assert_eq!(run_a2.apply_report.fsrs_cards_replayed, 1);
    let srs_a2 = get_srs_card(&dev_a.conn, &rev_a.card.card_id).unwrap().unwrap();
    assert_eq!(srs_a2.reps, rev_b2.card.reps);
    assert_eq!(srs_a2.due_epoch_ms, rev_b2.card.due_epoch_ms);
}

#[test]
fn http_401_sets_auth_required_without_losing_local_data() {
    let http = MockDriveHttpClient::new();
    let cfg = test_config();
    let now = 1_700_000_000_000;
    let mut dev = MockDevice::new(now);
    let store = InMemoryTokenStore::new(Some(valid_sealed_token(now)));

    let card = create_flashcard(
        &mut dev.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Local card kept on 401".into(),
            back: "Keep safe".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: Vec::new(),
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        now + 100,
    )
    .unwrap();

    {
        let mut st = http.state.lock().unwrap();
        st.force_401_on_drive = true;
        st.reject_refresh = true;
    }

    let client = GoogleDriveClient::new(&http, &store, cfg);
    let err = client.sync_now(&mut dev.conn, &dev.layout, now + 200).unwrap_err();
    assert!(matches!(err, SyncError::AuthRequired));

    let status = client.get_sync_status(&dev.conn).unwrap();
    assert_eq!(status.sync_status, SyncStatusKind::AuthRequired);
    assert!(get_flashcard(&dev.conn, &card.id).unwrap().is_some());
}

#[test]
fn paused_relogin_after_401_preserves_pause_and_only_clears_auth_errors() {
    let now = 1_700_000_000_000;
    let http = MockDriveHttpClient::new();
    let token = valid_sealed_token(now);
    let store = InMemoryTokenStore::new(Some(token.clone()));
    let mut dev = MockDevice::new(now);
    let client = GoogleDriveClient::new(&http, &store, test_config());
    ash_sync::persist_signed_in_device_state(&dev.conn, &token, now).unwrap();
    assert!(mark_sync_paused_after_restore(&dev.conn, now + 1).unwrap());
    ash_sync::persist_signed_in_device_state(&dev.conn, &token, now + 2).unwrap();
    let restored = client.get_sync_status(&dev.conn).unwrap();
    assert_eq!(
        restored.last_error_code.as_deref(),
        Some("restored_from_backup")
    );

    {
        let mut st = http.state.lock().unwrap();
        st.force_401_on_drive = true;
        st.reject_refresh = true;
    }
    assert!(matches!(
        client.reset_from_drive(&mut dev.conn, &dev.layout, now + 3),
        Err(SyncError::AuthRequired)
    ));
    let rejected = client.get_sync_status(&dev.conn).unwrap();
    assert!(rejected.has_sealed_token);
    assert_eq!(rejected.sync_status, SyncStatusKind::PausedAfterRestore);
    assert_eq!(rejected.last_error_code.as_deref(), Some("http_401"));

    #[cfg(windows)]
    {
        let cancelled = ash_sync::sign_in_desktop_cancelable_with_launcher(
            &http,
            client.config(),
            &store,
            |_| panic!("Không mở trình duyệt khi đã hủy"),
            |_| false,
        );
        assert!(matches!(cancelled, Err(SyncError::OAuthCancelled)));
        assert_eq!(client.get_sync_status(&dev.conn).unwrap(), rejected);
    }

    let login = || {
        exchange_code_and_persist(
            &http,
            client.config(),
            &store,
            &dev.conn,
            "mock-code",
            "mock-verifier",
            "http://127.0.0.1:41234/oauth2/callback",
            now + 4,
        )
    };
    {
        let mut st = http.state.lock().unwrap();
        st.force_401_on_drive = false;
        st.reject_code_exchange = true;
    }
    assert!(matches!(login(), Err(SyncError::OAuthFailed(_))));
    assert_eq!(client.get_sync_status(&dev.conn).unwrap(), rejected);
    assert!(store.load().unwrap().as_ref() == Some(&token));

    http.state.lock().unwrap().reject_code_exchange = false;
    login().unwrap();
    let signed_in = client.get_sync_status(&dev.conn).unwrap();
    assert_eq!(signed_in.sync_status, SyncStatusKind::PausedAfterRestore);
    assert_eq!(signed_in.last_error_code, None);
    assert!(signed_in.has_sealed_token);
    assert!(signed_in.last_successful_sync_ms.is_none());
    let count = http.request_count();
    assert!(matches!(
        client.sync_now(&mut dev.conn, &dev.layout, now + 5),
        Err(SyncError::PausedAfterRestore)
    ));
    assert_eq!(http.request_count(), count);
}

#[test]
fn paused_after_restore_blocks_network_sync_until_resumed() {
    let http = MockDriveHttpClient::new();
    let cfg = test_config();
    let now = 1_700_000_000_000;
    let mut dev = MockDevice::new(now);
    let store = InMemoryTokenStore::new(Some(valid_sealed_token(now)));

    dev.conn
        .execute(
            "UPDATE sync_device_state SET sync_status = 'ready' WHERE singleton_id = 1",
            [],
        )
        .unwrap();
    assert!(mark_sync_paused_after_restore(&dev.conn, now + 50).unwrap());

    let client = GoogleDriveClient::new(&http, &store, cfg);
    let err = client.sync_now(&mut dev.conn, &dev.layout, now + 100).unwrap_err();
    assert!(matches!(err, SyncError::PausedAfterRestore));
    assert_eq!(
        http.request_count(),
        0,
        "paused_after_restore must perform zero HTTP requests before confirmation"
    );

    client.resume_after_restore(&dev.conn, now + 200).unwrap();
    let rep = client.sync_now(&mut dev.conn, &dev.layout, now + 300).unwrap();
    assert_eq!(rep.synced_at_ms, now + 300);
    assert!(http.request_count() > 0);
}

#[test]
fn drive_books_upload_list_download_and_reject_sha256_mismatch() {
    let http = MockDriveHttpClient::new();
    let cfg = test_config();
    let now = 1_700_000_000_000;
    let mut dev_a = MockDevice::new(now);
    let mut dev_b = MockDevice::new(now);
    let store_a = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let store_b = InMemoryTokenStore::new(Some(valid_sealed_token(now)));

    let pdf_path = dev_a._root.path().join("clinical_book.pdf");
    fs::write(
        &pdf_path,
        build_test_pdf_bytes("Airway pharmacology chapter 1", "Clinical Guide"),
    )
    .unwrap();
    let guard = acquire_pdf_engine();
    let orig_uuid = Uuid::new_v4();
    let imported_a = register_imported_pdf_in_library(
        &mut dev_a.conn,
        &dev_a.layout,
        &guard.engine,
        orig_uuid,
        &pdf_path,
        Some("clinical_book.pdf"),
        now + 50,
    )
    .unwrap();

    let client_a = GoogleDriveClient::new(&http, &store_a, cfg.clone());
    let uploaded = client_a
        .upload_book_pdf(&dev_a.conn, &dev_a.layout, &imported_a.book.id, now + 100)
        .unwrap();
    assert_eq!(uploaded.ash_sha256.as_deref(), Some(imported_a.book.file_sha256.as_str()));

    let client_b = GoogleDriveClient::new(&http, &store_b, cfg);
    let remote_books = client_b.list_remote_books(&dev_b.conn, now + 150).unwrap();
    assert_eq!(remote_books.len(), 1);
    assert!(!remote_books[0].local_present);

    let imported_b = client_b
        .download_book_pdf(
            &mut dev_b.conn,
            &dev_b.layout,
            &guard.engine,
            &uploaded.drive_file_id,
            now + 200,
        )
        .unwrap();
    assert_eq!(imported_b.book.file_sha256, imported_a.book.file_sha256);
    assert!(get_library_book(&dev_b.conn, &imported_b.book.id).unwrap().is_some());
    assert!(list_library_books(&dev_b.conn).unwrap().len() == 1);

    let remote_books_after = client_b.list_remote_books(&dev_b.conn, now + 250).unwrap();
    assert!(remote_books_after[0].local_present);

    // Tampered remote PDF fails SHA-256 DigestMismatch on a third device
    http.corrupt_remote_book_bytes(&uploaded.drive_file_id, b"%PDF-1.4\n%%TAMPERED");
    let mut dev_c = MockDevice::new(now);
    let store_c = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let client_c = GoogleDriveClient::new(&http, &store_c, test_config());
    let err = client_c
        .download_book_pdf(
            &mut dev_c.conn,
            &dev_c.layout,
            &guard.engine,
            &uploaded.drive_file_id,
            now + 300,
        )
        .unwrap_err();
    assert!(matches!(err, SyncError::DigestMismatch { .. }));
}

#[test]
fn relink_reset_from_drive_repairs_legacy_sources_in_one_pass() {
    use ash_core::library::store::{CreateHighlightInput, NormalizedHighlightRect, create_highlight};

    let now = 1_700_000_000_000;
    let http = MockDriveHttpClient::new();
    let store = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let client = GoogleDriveClient::new(&http, &store, test_config());
    let mut a = MockDevice::new(now);
    let mut b = MockDevice::new(now);
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    let bank = a._root.path().join("bank.zip");
    GmhsSyntheticFixture::new().write_zip(&bank);
    let pdf = a._root.path().join("fixture.pdf");
    fs::write(&pdf, build_test_pdf_bytes("Sample", "Test")).unwrap();
    let book_id = Uuid::new_v4();
    for dev in [&mut a, &mut b] {
        import_gmhs_zip(&mut dev.conn, &dev.layout, &renderer, &bank, now).unwrap();
        let guard = acquire_pdf_engine();
        register_imported_pdf_in_library(
            &mut dev.conn, &dev.layout, &guard.engine, book_id, &pdf, Some("fixture.pdf"), now,
        ).unwrap();
    }
    let highlight = create_highlight(
        &mut a.conn,
        CreateHighlightInput {
            book_id: book_id.to_string(),
            page_index: 0,
            rects: vec![NormalizedHighlightRect { x: 0.1, y: 0.2, w: 0.3, h: 0.05 }],
            color_key: "amber".into(),
            quoted_text: "Sample".into(),
            note_text: String::new(),
            term_tags: vec![],
        },
        now + 1,
    ).unwrap();
    let [q, h] = [FlashcardSourceKind::QBank, FlashcardSourceKind::LibraryHighlight].map(|kind| {
        create_flashcard(
            &mut a.conn,
            CreateFlashcardInput {
                deck_id: None,
                card_type: FlashcardCardType::Basic,
                front: "Mẫu".into(),
                back: "Sau".into(),
                cloze_template: None,
                extra_note: None,
                image_refs: vec![],
                source_kind: kind,
                source_ref: Some(json!({"a": "ref", "z": [1.0]})),
                source_question_id: (kind == FlashcardSourceKind::QBank).then_some(1),
                source_highlight_id: (kind == FlashcardSourceKind::LibraryHighlight)
                    .then(|| highlight.id.clone()),
            },
            now + 2,
        ).unwrap().id
    });
    client.sync_now(&mut a.conn, &a.layout, now + 3).unwrap();
    client.sync_now(&mut b.conn, &b.layout, now + 4).unwrap();
    // Mô phỏng kho cũ có biên nhận, không còn khóa chờ, JSON khác cách trình bày.
    let rows = b.conn.execute(
        "UPDATE flashcards SET source_question_id = NULL, source_highlight_id = NULL, source_ref_json = ?1",
        [r#"{ "z": [1], "a": "ref" }"#],
    ).unwrap();
    assert_eq!(rows, 2);
    client.reset_from_drive(&mut b.conn, &b.layout, now + 5).unwrap();
    let question = get_flashcard(&b.conn, &q).unwrap().unwrap();
    let pdf = get_flashcard(&b.conn, &h).unwrap().unwrap();
    assert_eq!((question.source_question_id, pdf.source_highlight_id), (Some(1), Some(highlight.id)));
    assert_eq!(client.get_sync_status(&b.conn).unwrap().pending_outbox_count, 0);
}

#[test]
fn reset_from_drive_rotates_device_id_wipes_outbox_and_recovers_own_remote_envelope() {
    let http = MockDriveHttpClient::new();
    let cfg = test_config();
    let now = 1_700_000_000_000;
    let mut dev = MockDevice::new(now);
    let store = InMemoryTokenStore::new(Some(valid_sealed_token(now)));

    let fc1 = create_flashcard(
        &mut dev.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Saved remotely".into(),
            back: "Recovered after reset".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: Vec::new(),
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        now + 100,
    )
    .unwrap();

    // Open a clean local DB that starts with the same old device_id and has its own stale outbox;
    // reset_from_drive must rotate device_id, clear outbox, and replay {old_device_id}.json to restore `fc1`.
    let client = GoogleDriveClient::new(&http, &store, cfg);
    let old_device_id = client.get_sync_status(&dev.conn).unwrap().device_id;
    client.sync_now(&mut dev.conn, &dev.layout, now + 200).unwrap();

    let mut dev_recovered = MockDevice::new(now);
    dev_recovered
        .conn
        .execute(
            "UPDATE sync_device_state SET device_id = ?1 WHERE singleton_id = 1",
            [&old_device_id],
        )
        .unwrap();
    let fc2 = create_flashcard(
        &mut dev_recovered.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Local unsynced draft".into(),
            back: "Should leave outbox clean".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: Vec::new(),
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        now + 300,
    )
    .unwrap();

    let store_rec = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let client_rec = GoogleDriveClient::new(&http, &store_rec, test_config());
    let snapshot = client_rec.prepare_reset_snapshot(&dev_recovered.conn, now + 400).unwrap();
    let remote = client_rec.execute_reset_http(&snapshot, now + 400).unwrap();
    for fault in [
        "BEFORE DELETE ON sync_outbox",
        "BEFORE UPDATE OF device_id ON sync_device_state",
        "BEFORE INSERT ON sync_applied_events",
        "BEFORE UPDATE OF last_successful_sync_ms ON sync_device_state",
    ] {
        dev_recovered.conn.execute_batch(&format!(
            "CREATE TRIGGER qa_failure {fault} BEGIN SELECT RAISE(ABORT,'qa_fault'); END;"
        )).unwrap();
        let err = client_rec.commit_reset_results(
            &mut dev_recovered.conn, &dev_recovered.layout, &snapshot, &remote, now + 400,
        ).unwrap_err();
        assert!(err.to_string().contains("qa_fault"), "{fault}");
        dev_recovered.conn.execute_batch("DROP TRIGGER qa_failure").unwrap();
        let status = client_rec.get_sync_status(&dev_recovered.conn).unwrap();
        assert_eq!(status.device_id, old_device_id);
        assert!(status.pending_outbox_count > 0);
        assert!(get_flashcard(&dev_recovered.conn, &fc1.id).unwrap().is_none());
        assert!(get_flashcard(&dev_recovered.conn, &fc2.id).unwrap().is_some());
    }
    client_rec
        .reset_from_drive(&mut dev_recovered.conn, &dev_recovered.layout, now + 400)
        .unwrap();

    let status = client_rec.get_sync_status(&dev_recovered.conn).unwrap();
    assert_ne!(status.device_id, old_device_id);
    assert_eq!(status.pending_outbox_count, 0);
    assert_eq!(status.sync_status, SyncStatusKind::Ready);
    assert!(get_flashcard(&dev_recovered.conn, &fc1.id).unwrap().is_some());
    assert!(get_flashcard(&dev_recovered.conn, &fc2.id).unwrap().is_some());
}

#[test]
fn drive_books_reject_paused_after_restore_without_http_requests() {
    let http = MockDriveHttpClient::new();
    let cfg = test_config();
    let now = 1_700_000_000_000;
    let mut dev = MockDevice::new(now);
    let store = InMemoryTokenStore::new(Some(valid_sealed_token(now)));

    let pdf_path = dev._root.path().join("paused_book.pdf");
    fs::write(&pdf_path, build_test_pdf_bytes("Paused check", "Paused Book")).unwrap();
    let guard = acquire_pdf_engine();
    let imported = register_imported_pdf_in_library(
        &mut dev.conn,
        &dev.layout,
        &guard.engine,
        Uuid::new_v4(),
        &pdf_path,
        Some("paused_book.pdf"),
        now + 50,
    )
    .unwrap();

    dev.conn
        .execute(
            "UPDATE sync_device_state SET sync_status = 'ready' WHERE singleton_id = 1",
            [],
        )
        .unwrap();
    assert!(mark_sync_paused_after_restore(&dev.conn, now + 60).unwrap());

    let client = GoogleDriveClient::new(&http, &store, cfg);
    assert!(matches!(
        client.list_remote_books(&dev.conn, now + 100),
        Err(SyncError::PausedAfterRestore)
    ));
    assert!(matches!(
        client.upload_book_pdf(&dev.conn, &dev.layout, &imported.book.id, now + 110),
        Err(SyncError::PausedAfterRestore)
    ));
    assert!(matches!(
        client.download_book_pdf(&mut dev.conn, &dev.layout, &guard.engine, "drive-file-1", now + 120),
        Err(SyncError::PausedAfterRestore)
    ));
    assert_eq!(http.request_count(), 0);
}

#[test]
fn drive_reuses_cached_root_folder_when_fields_omit_name() {
    let http = MockDriveHttpClient::new();
    let cfg = test_config();
    let now = 1_700_000_000_000;
    let mut dev = MockDevice::new(now);
    let store = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let client = GoogleDriveClient::new(&http, &store, cfg);

    client.sync_now(&mut dev.conn, &dev.layout, now + 100).unwrap();
    let folder_count_after_first = {
        let st = http.state.lock().unwrap();
        st.files
            .values()
            .filter(|f| f.name == "AnesthesiaStudyHub" && !f.trashed)
            .count()
    };
    assert_eq!(folder_count_after_first, 1);

    client.sync_now(&mut dev.conn, &dev.layout, now + 200).unwrap();
    let folder_count_after_second = {
        let st = http.state.lock().unwrap();
        st.files
            .values()
            .filter(|f| f.name == "AnesthesiaStudyHub" && !f.trashed)
            .count()
    };
    assert_eq!(folder_count_after_second, 1);
}

#[test]
fn tutor_final_item_enqueues_completed_session_and_syncs_imported_srs() {
    let http = MockDriveHttpClient::new();
    let cfg = test_config();
    let now = 1_700_000_000_000;
    let mut dev_a = MockDevice::new(now);
    let mut dev_b = MockDevice::new(now);
    let store_a = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let store_b = InMemoryTokenStore::new(Some(valid_sealed_token(now)));

    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    let gmhs_zip = dev_a._root.path().join("gmhs.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&gmhs_zip);
    import_gmhs_zip(&mut dev_a.conn, &dev_a.layout, &renderer, &gmhs_zip, now + 10).unwrap();
    import_gmhs_zip(&mut dev_b.conn, &dev_b.layout, &renderer, &gmhs_zip, now + 10).unwrap();

    let ki_a = KnowledgeIndex::rebuild_from_db(&dev_a.conn).unwrap();
    let sess_a = create_study_session(
        &mut dev_a.conn,
        CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Single Tutor".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: Vec::new(),
            lesson_external_ids: Vec::new(),
            lesson_keys: Vec::new(),
            difficulties: Vec::new(),
            question_limit: Some(1),
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: Vec::new(),
            quick_mode: false,
        },
        &ki_a,
        now + 50,
    )
    .unwrap();

    let first_opt = sess_a.active_item.options[0].ordinal;
    let after_submit = submit_tutor_item(
        &mut dev_a.conn,
        &sess_a.session.id,
        1,
        first_opt,
        3_500,
        &ki_a,
        now + 100,
    )
    .unwrap();
    assert_eq!(after_submit.session.status, StudySessionStatus::Submitted);

    let session_outbox_rows: i64 = dev_a
        .conn
        .query_row(
            "SELECT COUNT(*) FROM sync_outbox WHERE event_type = 'session_completed'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(session_outbox_rows, 1);

    // Override review on Device A so the latest QBank review log has attempt_id = NULL.
    let q_card_id = qbank_card_id(1, &sess_a.active_item.external_id);
    let latest_log_id: String = dev_a
        .conn
        .query_row(
            "SELECT id FROM srs_review_logs WHERE card_id = ?1 ORDER BY created_ms DESC LIMIT 1",
            [&q_card_id],
            |r| r.get(0),
        )
        .unwrap();
    override_srs_review(&mut dev_a.conn, &latest_log_id, SrsRating::Easy, "tutor-override-1", now + 150)
        .unwrap();

    let client_a = GoogleDriveClient::new(&http, &store_a, cfg.clone());
    client_a.sync_now(&mut dev_a.conn, &dev_a.layout, now + 200).unwrap();

    let client_b = GoogleDriveClient::new(&http, &store_b, cfg);
    let rep_b = client_b.sync_now(&mut dev_b.conn, &dev_b.layout, now + 300).unwrap();
    assert_eq!(rep_b.apply_report.sessions_imported, 1);
    assert_eq!(rep_b.apply_report.fsrs_cards_replayed, 1);

    let ki_b = KnowledgeIndex::rebuild_from_db(&dev_b.conn).unwrap();
    let loaded_b =
        get_study_session_state(&mut dev_b.conn, &sess_a.session.id, Some(1), &ki_b, now + 350)
            .unwrap();
    let srs_b = loaded_b.active_item.srs.expect("srs must load via sync");
    assert!(srs_b.reps >= 1);
    assert_eq!(srs_b.current_rating, Some(SrsRating::Easy));

    // Also verify `attempt_id IS NULL` fallback on a third device where review_log arrived
    // without `attemptSessionId`/`attemptItemOrdinal` (legacy/manual-review envelope shape).
    let mut dev_c = MockDevice::new(now);
    import_gmhs_zip(&mut dev_c.conn, &dev_c.layout, &renderer, &gmhs_zip, now + 10).unwrap();
    let legacy_events: Vec<SyncEventRecord> = {
        let mut stmt = dev_a
            .conn
            .prepare(
                "SELECT event_id, device_seq, namespace, event_type, entity_key,
                        payload_json, required_blob_sha256s_json, created_ms
                 FROM sync_outbox
                 ORDER BY device_seq ASC",
            )
            .unwrap();
        let rows = stmt
            .query_map([], |r| {
                let event_type: String = r.get(3)?;
                let mut payload: Value = serde_json::from_str(&r.get::<_, String>(5)?).unwrap();
                if event_type == "review_log"
                    && let Some(obj) = payload.as_object_mut()
                {
                    obj.insert("attemptSessionId".to_string(), Value::Null);
                    obj.insert("attemptItemOrdinal".to_string(), Value::Null);
                }
                let (_, payload_sha256) = canonical_json_and_sha256(&payload).unwrap();
                let required_blob_sha256s: Vec<String> =
                    serde_json::from_str(&r.get::<_, String>(6)?).unwrap();
                Ok(SyncEventRecord {
                    event_id: r.get(0)?,
                    device_seq: r.get(1)?,
                    namespace: r.get(2)?,
                    event_type,
                    entity_key: r.get(4)?,
                    payload,
                    payload_sha256,
                    required_blob_sha256s,
                    created_ms: r.get(7)?,
                })
            })
            .unwrap();
        rows.collect::<Result<Vec<_>, _>>().unwrap()
    };
    let legacy_env = SyncEnvelope {
        format: SYNC_FORMAT_V1.to_string(),
        schema_version: 1,
        source_device_id: "device-a-legacy".to_string(),
        generated_at_ms: now + 380,
        events: legacy_events,
    };
    apply_sync_envelope(&mut dev_c.conn, &dev_c.layout, &legacy_env, |_| Ok(None), now + 400)
        .unwrap();
    let null_attempt_count: i64 = dev_c
        .conn
        .query_row(
            "SELECT COUNT(*) FROM srs_review_logs WHERE card_id = ?1 AND attempt_id IS NULL",
            [&q_card_id],
            |r| r.get(0),
        )
        .unwrap();
    assert!(null_attempt_count >= 1);

    let ki_c = KnowledgeIndex::rebuild_from_db(&dev_c.conn).unwrap();
    let loaded_c =
        get_study_session_state(&mut dev_c.conn, &sess_a.session.id, Some(1), &ki_c, now + 420)
            .unwrap();
    let srs_c = loaded_c
        .active_item
        .srs
        .expect("srs must load via attempt_id IS NULL fallback");
    assert!(srs_c.last_log_id.is_some());
    assert_eq!(srs_c.current_rating, Some(SrsRating::Easy));
}

#[test]
fn remote_book_limit_allows_650mb_and_commit_upload_preserves_updated_ms() {
    const {
        assert!(
            ash_sync::http::MAX_REMOTE_BOOK_DOWNLOAD_BYTES >= 2 * 1024 * 1024 * 1024,
            "remote book download cap must allow >= 2 GiB (covers 650+ MiB textbooks)"
        );
        assert!(ash_sync::http::MAX_REMOTE_BOOK_DOWNLOAD_BYTES > 650 * 1024 * 1024);
    }

    let http = MockDriveHttpClient::new();
    let cfg = test_config();
    let now = 1_700_000_000_000;
    let mut dev_a = MockDevice::new(now);
    let store_a = InMemoryTokenStore::new(Some(valid_sealed_token(now)));

    let pdf_path = dev_a._root.path().join("big_book_raw.pdf");
    fs::write(
        &pdf_path,
        build_test_pdf_bytes("Airway pharmacology chapter 1", "Raw Guide"),
    )
    .unwrap();
    let guard = acquire_pdf_engine();
    let imported_a = register_imported_pdf_in_library(
        &mut dev_a.conn,
        &dev_a.layout,
        &guard.engine,
        Uuid::new_v4(),
        &pdf_path,
        Some("big_book_raw.pdf"),
        now + 50,
    )
    .unwrap();
    assert_eq!(imported_a.book.updated_ms, 0);

    let client_a = GoogleDriveClient::new(&http, &store_a, cfg);
    let uploaded = client_a
        .upload_book_pdf(&dev_a.conn, &dev_a.layout, &imported_a.book.id, now + 100)
        .unwrap();
    assert!(!uploaded.drive_file_id.is_empty());

    let (stored_drive_id, stored_updated_ms): (Option<String>, i64) = dev_a
        .conn
        .query_row(
            "SELECT drive_file_id, updated_ms FROM library_books WHERE id = ?1",
            [&imported_a.book.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(stored_drive_id.as_deref(), Some(uploaded.drive_file_id.as_str()));
    assert_eq!(stored_updated_ms, 0);

    // Simulate a local import without a Drive association, but with edited metadata.
    dev_a
        .conn
        .execute(
            "UPDATE library_books SET drive_file_id = NULL, updated_ms = ?1 WHERE id = ?2",
            rusqlite::params![now + 150, imported_a.book.id],
        )
        .unwrap();
    let file_count = http.state.lock().unwrap().files.len();
    let matched = client_a
        .upload_book_pdf(&dev_a.conn, &dev_a.layout, &imported_a.book.id, now + 200)
        .unwrap();
    assert_eq!(http.state.lock().unwrap().files.len(), file_count);
    assert_eq!(matched.drive_file_id, uploaded.drive_file_id);
    let stored: (Option<String>, i64) = dev_a
        .conn
        .query_row(
            "SELECT drive_file_id, updated_ms FROM library_books WHERE id = ?1",
            [&imported_a.book.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(stored, (Some(uploaded.drive_file_id), now + 150));
}

#[test]
fn occlusion_roundtrips_without_the_pdf_through_mock_drive_and_zip() {
    use ash_core::flashcards::occlusion::{Group, Question, Rect, Source, face, save};
    use ash_sync::{export_sync_zip, import_sync_zip};
    use uuid::Uuid;
    let now = 1_700_000_000_000;
    let mut a = MockDevice::new(now);
    let mut b = MockDevice::new(now);
    let mut c = MockDevice::new(now);
    let rect = Rect { x: 0., y: 0., w: 1., h: 1. };
    let group = Group {
        group: Uuid::new_v4(), deck: None, expected: Default::default(),
        source: Source { book: Uuid::new_v4(), file_sha: "d".repeat(64), page: 17, crop: rect },
        questions: vec![Question { id: Uuid::new_v4(), rect, answer: "Lab".into(), pearl: None }],
        confirm_delete: false, only_target: false,
    };
    save(&mut a.conn, &a.layout, group, Some(ONE_BY_ONE_PNG), now+1).unwrap();
    let http = MockDriveHttpClient::new();
    let sa = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let sb = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let ca = GoogleDriveClient::new(&http, &sa, test_config());
    let cb = GoogleDriveClient::new(&http, &sb, test_config());
    ca.sync_now(&mut a.conn, &a.layout, now+100).unwrap();
    cb.sync_now(&mut b.conn, &b.layout, now+200).unwrap();
    cb.sync_now(&mut b.conn, &b.layout, now+300).unwrap();
    ash_sync::backfill_local_state_to_outbox(&mut b.conn, now+400).unwrap();
    let zip = b._root.path().join("occlusion.zip");
    export_sync_zip(&mut b.conn, &b.layout, &zip, now+500).unwrap();
    // Receive the same envelope first without its media and then twice with it.
    let mut archive = zip::ZipArchive::new(std::fs::File::open(&zip).unwrap()).unwrap();
    let entry = archive
        .file_names()
        .map(Result::unwrap)
        .find(|n| n.starts_with("envelopes/"))
        .unwrap()
        .into_owned();
    let envelope: ash_sync::SyncEnvelope =
        serde_json::from_reader(archive.by_name(&entry).unwrap()).unwrap();
    let delayed = ash_sync::apply_sync_envelope(
        &mut c.conn, &c.layout, &envelope, |_| Ok(None), now + 550,
    ).unwrap();
    assert!(delayed.events_deferred > 0);
    assert!(list_flashcards(&c.conn, None, 10, 0).unwrap().is_empty());
    for i in 0..2 {
        import_sync_zip(&mut c.conn, &c.layout, &zip, now+600+i).unwrap();
    }
    for dev in [&a, &b, &c] {
        let cards = list_flashcards(&dev.conn, None, 10, 0).unwrap();
        assert_eq!(cards.len(), 1);
        assert_eq!(face(&dev.layout, &cards[0], true).unwrap(), ONE_BY_ONE_PNG);
        assert_ne!(face(&dev.layout, &cards[0], false).unwrap(), ONE_BY_ONE_PNG);
    }
}

fn sample_resource_body() -> Value {
    json!({"kind":"osce","title":"QA","scope":"Tổng hợp","tags":"A",
        "sources":[{"sourceId":"s","title":"QA","edition":"1","author":"QA","checked":"2026-12-13","version":"1","location":"p1","rights":"QA"}],
        "nodes":[{"id":"one","kind":"end","source":"s","prompt":"A","answer":"B","edges":[]}]})
}

#[test]
fn drive_resource_upload_failure_keeps_v1_ready_and_retries_pending_event() {
    use ash_core::resources::{execute, pending};
    let now = 1_700_000_000_000;
    let http = MockDriveHttpClient::new();
    let store = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let client = GoogleDriveClient::new(&http, &store, test_config());
    let mut dev = MockDevice::new(now);
    ash_core::flashcards::create_deck(&mut dev.conn, "QA", None, None, now).unwrap();
    assert!(client.get_sync_status(&dev.conn).unwrap().pending_outbox_count > 0);
    let request = json!({
        "requestId": Uuid::new_v4(), "itemId": Uuid::new_v4(),
        "payload": sample_resource_body(), "confirmed": true
    });
    let tx = dev.conn.transaction().unwrap();
    execute(&tx, "resource_save", &request, now, None).unwrap();
    tx.commit().unwrap();
    let queued = pending(&dev.conn).unwrap();
    assert_eq!(queued.len(), 1);
    let bytes = queued[0].1.as_bytes();
    let name = format!("{}.json", ash_core::db::sha256_hex_bytes(bytes));
    let uploaded = || {
        http.state
            .lock()
            .unwrap()
            .files
            .values()
            .any(|file| file.name == name && file.bytes == bytes)
    };
    http.state.lock().unwrap().fail_upload_name = Some(name.clone());

    let err = client
        .sync_now(&mut dev.conn, &dev.layout, now + 1)
        .unwrap_err();
    assert!(
        err.to_string()
            .contains("Đã đồng bộ v1. Chưa thể đồng bộ học liệu, hãy thử lại.")
    );
    let status = client.get_sync_status(&dev.conn).unwrap();
    assert_eq!(status.sync_status, SyncStatusKind::Ready);
    assert_eq!(status.last_successful_sync_ms, Some(now + 1));
    assert_eq!(status.pending_outbox_count, 0);
    assert_eq!(pending(&dev.conn).unwrap(), queued);
    assert!(!uploaded());

    http.state.lock().unwrap().fail_upload_name = None;
    client.sync_now(&mut dev.conn, &dev.layout, now + 2).unwrap();
    assert!(uploaded());
    assert!(pending(&dev.conn).unwrap().is_empty());
}

#[test]
fn drive_study_resources_retry_after_upload_and_cross_device_notes() {
    use ash_core::resources::{execute, pending};
    let now = 1_700_000_000_000;
    let http = MockDriveHttpClient::new();
    let sa = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let sb = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let ca = GoogleDriveClient::new(&http, &sa, test_config());
    let cb = GoogleDriveClient::new(&http, &sb, test_config());
    let mut a = MockDevice::new(now);
    let mut b = MockDevice::new(now);
    let id = Uuid::new_v4().to_string();
    let call = |dev: &mut MockDevice, op: &str, mut request: Value| {
        request["requestId"] = json!(Uuid::new_v4());
        request["itemId"] = json!(id);
        let tx = dev.conn.transaction().unwrap();
        let response = execute(&tx, op, &request, now, None).unwrap();
        tx.commit().unwrap();
        response
    };
    let rev = call(
        &mut a,
        "resource_save",
        json!({"payload":sample_resource_body(),"confirmed":true}),
    )["revisionId"]
        .clone();
    call(
        &mut a,
        "resource_draft",
        json!({"payload":{"title":"private-draft-only"}}),
    );
    let prepared = ca
        .prepare_sync_snapshot(&mut a.conn, &a.layout, now + 1)
        .unwrap();
    drop(ca.execute_sync_http(&prepared, now + 2).unwrap());
    assert_eq!(pending(&a.conn).unwrap().len(), 1);
    ca.sync_now(&mut a.conn, &a.layout, now + 3).unwrap();
    assert!(pending(&a.conn).unwrap().is_empty());
    cb.sync_now(&mut b.conn, &b.layout, now + 4).unwrap();
    assert_eq!(
        call(&mut b, "resource_get", json!({}))["heads"][0]["revisionId"],
        rev
    );
    for dev in [&mut a, &mut b] {
        call(
            dev,
            "resource_schedule",
            json!({"enabled":true,"baseRevisionId":rev}),
        );
    }
    call(
        &mut b,
        "resource_note",
        json!({"payload":{"text":"Đã xem","saved":true}}),
    );
    cb.sync_now(&mut b.conn, &b.layout, now + 5).unwrap();
    ca.sync_now(&mut a.conn, &a.layout, now + 6).unwrap();
    cb.sync_now(&mut b.conn, &b.layout, now + 7).unwrap();
    assert_eq!(
        call(&mut a, "resource_get", json!({}))["notes"][0]["payload"]["text"],
        "Đã xem"
    );
    for dev in [&a, &b] {
        assert_eq!(list_flashcards(&dev.conn, None, 20, 0).unwrap().len(), 1);
    }
    let state = http.state.lock().unwrap();
    assert_eq!(
        state
            .files
            .values()
            .filter(|f| String::from_utf8_lossy(&f.bytes).contains("ASH_STUDY_RESOURCES_V1"))
            .count(),
        2
    );
    assert!(
        state
            .files
            .values()
            .all(|f| !String::from_utf8_lossy(&f.bytes).contains("private-draft-only"))
    );
}

#[test]
fn drive_resumes_at_server_offset_after_partial_write() {
    verify_resumed_book(5_000_000);
}

#[test]
#[ignore = "allocates a 650 MiB fixture and an in-memory copy on the mock Drive server"]
fn drive_resumes_a_650_mib_book() {
    verify_resumed_book(650 * 1024 * 1024);
}

fn verify_resumed_book(size: usize) {
    let http = MockDriveHttpClient::new();
    let now = 1_700_000_000_000;
    let dev = MockDevice::new(now);
    let store = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let client = GoogleDriveClient::new(&http, &store, test_config());
    let path = dev._root.path().join("resume.pdf");
    let bytes = (0..size).map(|i| (i % 251) as u8).collect::<Vec<_>>();
    fs::write(&path, &bytes).unwrap();
    use sha2::{Digest, Sha256};
    let prepared = ash_sync::PreparedBookUpload {
        book_id: Uuid::new_v4().to_string(),
        title: "Test".into(),
        file_sha256: Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect(),
        abs_pdf_path: path,
        disk_len: bytes.len() as u64,
        cached_root_folder_id: None,
    };
    http.state.lock().unwrap().interrupt = true;
    let mut progress = vec![];
    let result = client.execute_book_upload_with_progress(&prepared, now, |n| progress.push(n)).unwrap();
    let state = http.state.lock().unwrap();
    assert_eq!(state.probes, 1);
    assert_eq!(progress.len(), 2 + (size - 256 * 1024).div_ceil(4 * 1024 * 1024));
    assert_eq!(progress[0], 0);
    assert_eq!(progress[1], (256 * 1024 * 100 / size) as u8);
    assert!(progress.is_sorted());
    assert_eq!(progress.last(), Some(&100));
    assert!(state.files[&result.entry.drive_file_id].bytes == bytes);
}

#[cfg(windows)]
fn extract_auth_query_param(url: &str, key: &str) -> String {
    let query = url.split_once('?').map(|(_, q)| q).unwrap_or_default();
    let raw = query
        .split('&')
        .find_map(|pair| pair.split_once('=').filter(|(k, _)| *k == key).map(|(_, v)| v))
        .unwrap_or_default();
    let mut out = Vec::with_capacity(raw.len());
    let bytes = raw.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            )
        {
            out.push(((h << 4) | l) as u8);
            i += 3;
            continue;
        }
        out.push(if bytes[i] == b'+' { b' ' } else { bytes[i] });
        i += 1;
    }
    String::from_utf8(out).unwrap()
}

#[cfg(windows)]
#[test]
fn desktop_cancel_loopback_sign_in_then_relogin_and_sync() {
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc;

    let now = 1_700_000_000_000;
    let http = Arc::new(MockDriveHttpClient::new());
    let cfg = test_config();
    let store = Arc::new(InMemoryTokenStore::new(None));
    let mut dev = MockDevice::new(now);

    struct ArcHttp(Arc<MockDriveHttpClient>);
    impl SyncHttpClient for ArcHttp {
        fn execute(&self, req: HttpRequest) -> Result<HttpResponse, SyncError> {
            self.0.execute(req)
        }
        fn execute_to_file(
            &self,
            req: HttpRequest,
            dest: &Path,
            max_bytes: u64,
        ) -> Result<HttpResponse, SyncError> {
            self.0.execute_to_file(req, dest, max_bytes)
        }
    }
    struct ArcStore(Arc<InMemoryTokenStore>);
    impl OAuthTokenStore for ArcStore {
        fn load(&self) -> Result<Option<SealedOAuthToken>, SyncError> {
            self.0.load()
        }
        fn save(&self, token: &SealedOAuthToken) -> Result<(), SyncError> {
            self.0.save(token)
        }
        fn delete(&self) -> Result<(), SyncError> {
            self.0.delete()
        }
    }

    // Attempt 1: listener opens, handles non-callback 404, then cancels cleanly
    let (url_tx, url_rx) = mpsc::channel::<String>();
    let allow_flag = Arc::new(AtomicBool::new(true));
    let allow_c = Arc::clone(&allow_flag);
    let http_c = ArcHttp(Arc::clone(&http));
    let store_c = ArcStore(Arc::clone(&store));
    let cfg_c = cfg.clone();
    let handle_cancel = std::thread::spawn(move || {
        ash_sync::sign_in_desktop_cancelable_with_launcher(
            &http_c,
            &cfg_c,
            &store_c,
            move |auth_url| {
                url_tx.send(auth_url.to_string()).unwrap();
                Ok(())
            },
            move |_| allow_c.load(Ordering::Acquire),
        )
    });

    let auth_url_1 = url_rx.recv().unwrap();
    let redirect_1 = extract_auth_query_param(&auth_url_1, "redirect_uri");
    let port_1: u16 = redirect_1
        .strip_prefix("http://127.0.0.1:")
        .unwrap()
        .split('/')
        .next()
        .unwrap()
        .parse()
        .unwrap();

    let mut probe = TcpStream::connect(("127.0.0.1", port_1)).unwrap();
    probe
        .write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        .unwrap();
    let mut probe_resp = String::new();
    probe.read_to_string(&mut probe_resp).unwrap();
    assert!(probe_resp.starts_with("HTTP/1.1 404"));

    allow_flag.store(false, Ordering::Release);
    let err = handle_cancel.join().unwrap().unwrap_err();
    assert!(matches!(err, SyncError::OAuthCancelled));
    assert!(store.load().unwrap().is_none());
    assert!(TcpStream::connect(("127.0.0.1", port_1)).is_err());

    // Attempt 2: re-login over fresh loopback port, verify 200 HTML + PKCE + Drive sync
    let (url_tx2, url_rx2) = mpsc::channel::<String>();
    let http_c2 = ArcHttp(Arc::clone(&http));
    let store_c2 = ArcStore(Arc::clone(&store));
    let cfg_c2 = cfg.clone();
    let handle_ok = std::thread::spawn(move || {
        ash_sync::sign_in_desktop_cancelable_with_launcher(
            &http_c2,
            &cfg_c2,
            &store_c2,
            move |auth_url| {
                url_tx2.send(auth_url.to_string()).unwrap();
                Ok(())
            },
            |_| true,
        )
    });

    let auth_url_2 = url_rx2.recv().unwrap();
    let redirect_2 = extract_auth_query_param(&auth_url_2, "redirect_uri");
    let state_2 = extract_auth_query_param(&auth_url_2, "state");
    let port_2: u16 = redirect_2
        .strip_prefix("http://127.0.0.1:")
        .unwrap()
        .split('/')
        .next()
        .unwrap()
        .parse()
        .unwrap();

    let mut cb_stream = TcpStream::connect(("127.0.0.1", port_2)).unwrap();
    cb_stream
        .write_all(
            format!(
                "GET /oauth2/callback?code=relogin-code&state={state_2} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"
            )
            .as_bytes(),
        )
        .unwrap();
    let mut cb_resp = String::new();
    cb_stream.read_to_string(&mut cb_resp).unwrap();
    assert!(cb_resp.starts_with("HTTP/1.1 200 OK"));
    assert!(cb_resp.contains("Đã kết nối Google Drive thành công"));

    let token = handle_ok.join().unwrap().unwrap();
    assert_eq!(token.account_email.as_deref(), Some("doctor@anesthesia.local"));
    assert!(store.load().unwrap().is_some());

    ash_sync::persist_signed_in_device_state(&dev.conn, &token, now + 500).unwrap();
    create_flashcard(
        &mut dev.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Re-login card".into(),
            back: "Synced after cancel".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        now + 600,
    )
    .unwrap();

    let client = GoogleDriveClient::new(http.as_ref(), store.as_ref(), cfg);
    let report = client.sync_now(&mut dev.conn, &dev.layout, now + 700).unwrap();
    assert!(report.uploaded_events >= 1);
    let status = client.get_sync_status(&dev.conn).unwrap();
    assert_eq!(status.sync_status, SyncStatusKind::Ready);
    assert_eq!(status.pending_outbox_count, 0);
}

#[test]
fn drive_two_way_flashcard_and_osce_station_sync_is_idempotent() {
    use ash_core::resources::{execute, pending};
    let now = 1_700_000_000_000;
    let http = MockDriveHttpClient::new();
    let sa = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let sb = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let ca = GoogleDriveClient::new(&http, &sa, test_config());
    let cb = GoogleDriveClient::new(&http, &sb, test_config());
    let mut a = MockDevice::new(now);
    let mut b = MockDevice::new(now);

    let call = |dev: &mut MockDevice, op: &str, item_id: &str, mut req: Value, ts: i64| {
        req["requestId"] = json!(Uuid::new_v4());
        req["itemId"] = json!(item_id);
        let tx = dev.conn.transaction().unwrap();
        let out = execute(&tx, op, &req, ts, None).unwrap();
        tx.commit().unwrap();
        out
    };

    let manual = create_flashcard(
        &mut a.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Liều Propofol khởi mê".into(),
            back: "1,5 – 2,5 mg/kg".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        now + 10,
    )
    .unwrap();

    let station_id = Uuid::new_v4().to_string();
    let body = json!({
        "kind": "osce",
        "title": "Xử trí tụt huyết áp sau gây tê tủy sống",
        "scope": "Sản khoa",
        "tags": "Spinal",
        "sources": [{
            "sourceId": "s1",
            "title": "Miller",
            "edition": "10",
            "author": "Gropper",
            "checked": "2026-12-14",
            "version": "2024",
            "location": "tr. 1200",
            "rights": "Personal"
        }],
        "nodes": [{
            "id": "n1",
            "kind": "end",
            "source": "s1",
            "prompt": "Xử trí đầu tay?",
            "answer": "Nghiêng trái, dịch truyền, thuốc vận mạch.",
            "edges": []
        }]
    });
    let rev = call(
        &mut a,
        "resource_save",
        &station_id,
        json!({"payload": body, "confirmed": true}),
        now + 20,
    )["revisionId"]
        .as_str()
        .unwrap()
        .to_string();
    call(
        &mut a,
        "resource_schedule",
        &station_id,
        json!({"enabled": true, "baseRevisionId": rev}),
        now + 30,
    );

    ca.sync_now(&mut a.conn, &a.layout, now + 100).unwrap();
    cb.sync_now(&mut b.conn, &b.layout, now + 200).unwrap();

    let b_cards = list_flashcards(&b.conn, None, 20, 0).unwrap();
    assert_eq!(b_cards.len(), 2);
    let b_osce_card = b_cards
        .iter()
        .find(|c| c.id != manual.id)
        .expect("linked OSCE card must sync to device B");
    let b_detail = call(&mut b, "resource_get", &station_id, json!({}), now + 210);
    assert_eq!(b_detail["heads"].as_array().unwrap().len(), 1);
    assert_eq!(b_detail["heads"][0]["revisionId"], rev);
    assert!(b_detail["due"].is_number());

    // Device B reviews the manual flashcard, runs & rates the scheduled OSCE station, and writes a note
    let rev_manual = review_flashcard(
        &mut b.conn,
        &manual.id,
        SrsRating::Good,
        "b-review-manual",
        Some(3_000),
        now + 300,
    )
    .unwrap();
    let run = call(
        &mut b,
        "osce_start",
        &station_id,
        json!({"revisionId": rev, "mode": "scheduled"}),
        now + 350,
    );
    let run_id = run["runId"].as_str().unwrap().to_string();
    let seq0 = run["seq"].as_i64().unwrap();
    let run2 = call(
        &mut b,
        "osce_step",
        &station_id,
        json!({"runId": run_id, "expectedSeq": seq0, "action": "reveal", "elapsed": 2000}),
        now + 360,
    );
    let seq1 = run2["seq"].as_i64().unwrap();
    let run3 = call(
        &mut b,
        "osce_step",
        &station_id,
        json!({"runId": run_id, "expectedSeq": seq1, "action": "advance", "mark": "known"}),
        now + 370,
    );
    assert_eq!(run3["status"], "done");
    let rated = call(
        &mut b,
        "osce_rate",
        &station_id,
        json!({"runId": run_id, "rating": 4}),
        now + 400,
    );
    let osce_srs_card_id = ash_core::srs::flashcard_card_id(&b_osce_card.id);
    let rev_osce_card = get_srs_card(&b.conn, &osce_srs_card_id).unwrap().unwrap();
    assert_eq!(rev_osce_card.due_epoch_ms, rated["due"].as_i64().unwrap());
    call(
        &mut b,
        "resource_note",
        &station_id,
        json!({"payload": {"text": "Cần kiểm tra lại liều phenylephrine", "saved": true}}),
        now + 500,
    );

    cb.sync_now(&mut b.conn, &b.layout, now + 600).unwrap();
    ca.sync_now(&mut a.conn, &a.layout, now + 700).unwrap();

    // Two extra full round-trips must be strictly idempotent
    for step in 0..2 {
        let ts = now + 1_000 + step * 500;
        ca.sync_now(&mut a.conn, &a.layout, ts).unwrap();
        cb.sync_now(&mut b.conn, &b.layout, ts + 100).unwrap();
    }

    for dev in [&a, &b] {
        let cards = list_flashcards(&dev.conn, None, 20, 0).unwrap();
        assert_eq!(cards.len(), 2);
        let s_manual = get_srs_card(&dev.conn, &rev_manual.card.card_id).unwrap().unwrap();
        let s_osce = get_srs_card(&dev.conn, &osce_srs_card_id).unwrap().unwrap();
        assert_eq!(s_manual.reps, rev_manual.card.reps);
        assert_eq!(s_manual.due_epoch_ms, rev_manual.card.due_epoch_ms);
        assert_eq!(s_osce.reps, rev_osce_card.reps);
        assert_eq!(s_osce.due_epoch_ms, rev_osce_card.due_epoch_ms);
        let log_count: i64 = dev
            .conn
            .query_row("SELECT COUNT(*) FROM srs_review_logs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(log_count, 2);
        assert!(pending(&dev.conn).unwrap().is_empty());
        let st = GoogleDriveClient::new(&http, &sa, test_config())
            .get_sync_status(&dev.conn)
            .unwrap();
        assert_eq!(st.pending_outbox_count, 0);
    }

    let a_detail = call(&mut a, "resource_get", &station_id, json!({}), now + 3_000);
    let b_detail_final = call(&mut b, "resource_get", &station_id, json!({}), now + 3_000);
    for detail in [&a_detail, &b_detail_final] {
        assert_eq!(detail["heads"].as_array().unwrap().len(), 1);
        assert_eq!(detail["notes"].as_array().unwrap().len(), 1);
        assert_eq!(
            detail["notes"][0]["payload"],
            json!({"text": "Cần kiểm tra lại liều phenylephrine", "saved": true})
        );
    }
}

#[test]
fn drive_interrupted_pdf_upload_resumes_and_downloads_with_matching_sha256() {
    let now = 1_700_000_000_000;
    let http = MockDriveHttpClient::new();
    let sa = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let sb = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let ca = GoogleDriveClient::new(&http, &sa, test_config());
    let cb = GoogleDriveClient::new(&http, &sb, test_config());
    let mut a = MockDevice::new(now);
    let mut b = MockDevice::new(now);

    let pdf_path = a._root.path().join("resumed_5mib_guide.pdf");
    let raw_pdf = build_large_test_pdf_bytes("Airway chapter 1", "Resumable Guide", 5_200_000);
    assert!(raw_pdf.len() >= 5_200_000);
    fs::write(&pdf_path, &raw_pdf).unwrap();

    let guard = acquire_pdf_engine();
    let imported = register_imported_pdf_in_library(
        &mut a.conn,
        &a.layout,
        &guard.engine,
        Uuid::new_v4(),
        &pdf_path,
        Some("resumed_5mib_guide.pdf"),
        now + 50,
    )
    .unwrap();

    http.state.lock().unwrap().interrupt = true;
    let prepared = ca.prepare_book_upload(&a.conn, &a.layout, &imported.book.id, now + 100).unwrap();
    let mut progress = Vec::new();
    let out = ca
        .execute_book_upload_with_progress(&prepared, now + 150, |p| progress.push(p))
        .unwrap();
    ca.commit_book_upload(&a.conn, &prepared, &out, now + 200).unwrap();

    assert!(http.state.lock().unwrap().probes >= 1);
    assert_eq!(progress.first(), Some(&0));
    assert_eq!(progress.last(), Some(&100));
    assert!(progress.is_sorted());

    let remote_books = cb.list_remote_books(&b.conn, now + 300).unwrap();
    assert_eq!(remote_books.len(), 1);
    assert_eq!(remote_books[0].drive_file_id, out.entry.drive_file_id);

    let downloaded = cb
        .download_book_pdf(
            &mut b.conn,
            &b.layout,
            &guard.engine,
            &remote_books[0].drive_file_id,
            now + 400,
        )
        .unwrap();
    assert_eq!(downloaded.book.file_sha256, imported.book.file_sha256);
    let b_disk_bytes = fs::read(b.layout.root.join(&downloaded.book.file_rel_path)).unwrap();
    assert_eq!(b_disk_bytes, raw_pdf);
}

#[test]
fn backup_restore_pauses_drive_then_resumes_or_resets_cleanly() {
    use ash_core::resources::{execute, pending};
    let now = 1_700_000_000_000;
    let http = MockDriveHttpClient::new();
    let cfg = test_config();

    let mut a = MockDevice::new(now);
    let sa = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let ca = GoogleDriveClient::new(&http, &sa, cfg.clone());

    let fc_initial = create_flashcard(
        &mut a.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Before backup card".into(),
            back: "Included in ZIP".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        now + 10,
    )
    .unwrap();

    let station_id = Uuid::new_v4().to_string();
    let station_body = json!({
        "kind": "osce",
        "title": "Backup OSCE station",
        "scope": "Tổng hợp",
        "tags": "Backup",
        "sources": [{
            "sourceId": "s1",
            "title": "Miller",
            "edition": "10",
            "author": "Gropper",
            "checked": "2026-12-14",
            "version": "2024",
            "location": "tr. 1",
            "rights": "Personal"
        }],
        "nodes": [{
            "id": "n1",
            "kind": "end",
            "source": "s1",
            "prompt": "Prompt",
            "answer": "Answer",
            "edges": []
        }]
    });
    {
        let tx = a.conn.transaction().unwrap();
        execute(
            &tx,
            "resource_save",
            &json!({
                "requestId": Uuid::new_v4(),
                "itemId": station_id,
                "payload": station_body,
                "confirmed": true
            }),
            now + 20,
            None,
        )
        .unwrap();
        tx.commit().unwrap();
    }

    ca.sync_now(&mut a.conn, &a.layout, now + 100).unwrap();
    let backup_zip = a._root.path().join("pre_restore_snapshot.zip");
    create_backup_zip(
        &a.conn,
        &a.layout,
        &backup_zip,
        BackupOptions::default(),
        "2026-12-14T00:00:00Z",
    )
    .unwrap();

    // Another device pushes a new card onto Drive after the backup was taken
    let mut remote_dev = MockDevice::new(now);
    let sr = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let cr = GoogleDriveClient::new(&http, &sr, cfg.clone());
    let fc_remote = create_flashcard(
        &mut remote_dev.conn,
        CreateFlashcardInput {
            deck_id: None,
            card_type: FlashcardCardType::Basic,
            front: "Remote post-backup card".into(),
            back: "Must arrive on resume or reset".into(),
            cloze_template: None,
            extra_note: None,
            image_refs: vec![],
            source_kind: FlashcardSourceKind::Manual,
            source_ref: None,
            source_question_id: None,
            source_highlight_id: None,
        },
        now + 200,
    )
    .unwrap();
    cr.sync_now(&mut remote_dev.conn, &remote_dev.layout, now + 250)
        .unwrap();

    // Prepare two restored copies: one takes resume_after_restore, the other reset_from_drive
    let prepare_restored = |tag: &str| {
        let mut dev = MockDevice::new(now);
        let fc_local_unsynced = create_flashcard(
            &mut dev.conn,
            CreateFlashcardInput {
                deck_id: None,
                card_type: FlashcardCardType::Basic,
                front: format!("Unsynced {tag}"),
                back: "Should be replaced by restore".into(),
                cloze_template: None,
                extra_note: None,
                image_refs: vec![],
                source_kind: FlashcardSourceKind::Manual,
                source_ref: None,
                source_question_id: None,
                source_highlight_id: None,
            },
            now + 300,
        )
        .unwrap();
        let db_path = dev.layout.db_path();
        drop(dev.conn);
        restore_backup_zip(&dev.layout, &backup_zip).unwrap();
        dev.conn = open_database(&db_path, &dev.layout.backups_dir).unwrap();
        assert!(get_flashcard(&dev.conn, &fc_local_unsynced.id).unwrap().is_none());
        assert!(mark_sync_paused_after_restore(&dev.conn, now + 400).unwrap());
        dev
    };

    // Branch 1: pausedAfterRestore blocks sync & book ops with 0 HTTP requests, then resumes
    let mut dev_resume = prepare_restored("resume");
    let store_resume = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let client_resume = GoogleDriveClient::new(&http, &store_resume, cfg.clone());
    assert_eq!(
        client_resume.get_sync_status(&dev_resume.conn).unwrap().sync_status,
        SyncStatusKind::PausedAfterRestore
    );
    let http_before = http.request_count();
    assert!(matches!(
        client_resume.sync_now(&mut dev_resume.conn, &dev_resume.layout, now + 410),
        Err(SyncError::PausedAfterRestore)
    ));
    assert!(matches!(
        client_resume.list_remote_books(&dev_resume.conn, now + 420),
        Err(SyncError::PausedAfterRestore)
    ));
    assert_eq!(http.request_count(), http_before);

    client_resume
        .resume_after_restore(&dev_resume.conn, now + 430)
        .unwrap();
    client_resume
        .sync_now(&mut dev_resume.conn, &dev_resume.layout, now + 440)
        .unwrap();
    assert_eq!(
        client_resume.get_sync_status(&dev_resume.conn).unwrap().sync_status,
        SyncStatusKind::Ready
    );
    assert_eq!(list_flashcards(&dev_resume.conn, None, 20, 0).unwrap().len(), 2);
    assert!(get_flashcard(&dev_resume.conn, &fc_initial.id).unwrap().is_some());
    assert!(get_flashcard(&dev_resume.conn, &fc_remote.id).unwrap().is_some());

    // Branch 2: reset_from_drive rotates device_id and converges cleanly
    let mut dev_reset = prepare_restored("reset");
    let store_reset = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let client_reset = GoogleDriveClient::new(&http, &store_reset, cfg);
    let old_dev_id = client_reset
        .get_sync_status(&dev_reset.conn)
        .unwrap()
        .device_id;
    client_reset
        .reset_from_drive(&mut dev_reset.conn, &dev_reset.layout, now + 500)
        .unwrap();
    let st_reset = client_reset.get_sync_status(&dev_reset.conn).unwrap();
    assert_ne!(st_reset.device_id, old_dev_id);
    assert_eq!(st_reset.sync_status, SyncStatusKind::Ready);
    assert_eq!(st_reset.pending_outbox_count, 0);
    assert!(pending(&dev_reset.conn).unwrap().is_empty());
    assert_eq!(list_flashcards(&dev_reset.conn, None, 20, 0).unwrap().len(), 2);
    assert!(get_flashcard(&dev_reset.conn, &fc_initial.id).unwrap().is_some());
    assert!(get_flashcard(&dev_reset.conn, &fc_remote.id).unwrap().is_some());

    let tx_chk = dev_reset.conn.transaction().unwrap();
    let res_get = execute(
        &tx_chk,
        "resource_get",
        &json!({"requestId": Uuid::new_v4(), "itemId": station_id}),
        now + 510,
        None,
    )
    .unwrap();
    tx_chk.commit().unwrap();
    assert_eq!(res_get["heads"].as_array().unwrap().len(), 1);
}

#[test]
fn drive_download_progress_streams_monotonic_percent_cleans_staged_on_mismatch_and_checks_disk() {
    let now = 1_700_000_000_000;
    let http = MockDriveHttpClient::new();
    let sa = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let sb = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let ca = GoogleDriveClient::new(&http, &sa, test_config());
    let cb = GoogleDriveClient::new(&http, &sb, test_config());
    let mut dev_a = MockDevice::new(now);
    let mut dev_b = MockDevice::new(now);

    let pdf_path = dev_a._root.path().join("progress_guide.pdf");
    let raw_pdf = build_large_test_pdf_bytes("Airway chapter 1", "Progress Guide", 1_500_000);
    fs::write(&pdf_path, &raw_pdf).unwrap();

    let guard = acquire_pdf_engine();
    let imported_a = register_imported_pdf_in_library(
        &mut dev_a.conn,
        &dev_a.layout,
        &guard.engine,
        Uuid::new_v4(),
        &pdf_path,
        Some("progress_guide.pdf"),
        now + 50,
    )
    .unwrap();

    let uploaded = ca
        .upload_book_pdf(&dev_a.conn, &dev_a.layout, &imported_a.book.id, now + 100)
        .unwrap();

    // Metadata-only row in library_books without actual PDF on disk must report local_present = false.
    let fake_id = Uuid::new_v4().to_string();
    dev_b
        .conn
        .execute(
            "INSERT INTO library_books (
                id, title, authors, citation_aliases_json, page_label_offset,
                file_rel_path, file_sha256, page_count, drive_file_id,
                last_opened_ms, created_ms, updated_ms
             ) VALUES (?1, 'Missing Disk PDF', '', '[]', 0, ?2, ?3, 1, NULL, NULL, ?4, 0)",
            rusqlite::params![
                &fake_id,
                format!("library/books/{fake_id}.pdf"),
                &imported_a.book.file_sha256,
                now + 120,
            ],
        )
        .unwrap();
    let remote_before = cb
        .list_remote_books_in_layout(&dev_b.conn, &dev_b.layout, now + 150)
        .unwrap();
    assert_eq!(remote_before.len(), 1);
    assert!(
        !remote_before[0].local_present,
        "metadata row without PDF file on disk must NOT report local_present = true"
    );

    // Zero-byte file on disk must also report local_present = false.
    let disk_stub_path = dev_b.layout.library_books_dir.join(format!("{fake_id}.pdf"));
    fs::write(&disk_stub_path, b"").unwrap();
    let remote_zero = cb
        .list_remote_books_in_layout(&dev_b.conn, &dev_b.layout, now + 160)
        .unwrap();
    assert!(!remote_zero[0].local_present);
    fs::remove_file(&disk_stub_path).unwrap();
    dev_b
        .conn
        .execute("DELETE FROM library_books WHERE id = ?1", [&fake_id])
        .unwrap();

    // Stream download with progress
    let mut progress_events = Vec::new();
    let staged = cb
        .execute_download_book_pdf_to_staged_with_progress(
            &dev_b.layout,
            &uploaded.drive_file_id,
            now + 200,
            |pct| progress_events.push(pct),
        )
        .unwrap();
    assert_eq!(progress_events.first(), Some(&0));
    assert_eq!(progress_events.last(), Some(&100));
    assert!(progress_events.len() > 3, "expected incremental progress updates");
    assert!(progress_events.is_sorted());

    let committed = cb
        .commit_downloaded_book_pdf(&mut dev_b.conn, &dev_b.layout, &guard.engine, &staged, now + 210)
        .unwrap();
    assert_eq!(committed.book.file_sha256, imported_a.book.file_sha256);
    drop(staged);

    let remote_after = cb
        .list_remote_books_in_layout(&dev_b.conn, &dev_b.layout, now + 250)
        .unwrap();
    assert!(remote_after[0].local_present);

    // SHA-256 mismatch never emits 100 and leaves no staged file behind in tmp_dir.
    http.corrupt_remote_book_bytes(&uploaded.drive_file_id, b"%PDF-1.4\n%%CORRUPT");
    let mut dev_c = MockDevice::new(now);
    let sc = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let cc = GoogleDriveClient::new(&http, &sc, test_config());
    let mut fail_progress = Vec::new();
    let err = cc
        .execute_download_book_pdf_to_staged_with_progress(
            &dev_c.layout,
            &uploaded.drive_file_id,
            now + 300,
            |pct| fail_progress.push(pct),
        )
        .unwrap_err();
    assert!(matches!(err, SyncError::DigestMismatch { .. }));
    assert!(!fail_progress.contains(&100));
    assert_eq!(fs::read_dir(&dev_c.layout.tmp_dir).unwrap().count(), 0);
    let _ = &mut dev_c.conn;
}

#[test]
fn multi_envelope_sync_merges_deferred_sources_and_upgrades_book_titles() {
    let now = 1_700_000_000_000;
    let http = MockDriveHttpClient::new();
    let cfg = test_config();

    let mut dev_a = MockDevice::new(now);
    let mut dev_b = MockDevice::new(now);
    let mut dev_c = MockDevice::new(now);
    let sa = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let sb = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let sc = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let ca = GoogleDriveClient::new(&http, &sa, cfg.clone());
    let cb = GoogleDriveClient::new(&http, &sb, cfg.clone());
    let cc = GoogleDriveClient::new(&http, &sc, cfg);

    // Device A imports a PDF and creates a reading position + metadata edit, syncs to Drive.
    let pdf_path = dev_a._root.path().join("miller_deferred.pdf");
    fs::write(&pdf_path, build_test_pdf_bytes("Airway", "Miller Title")).unwrap();
    let guard = acquire_pdf_engine();
    let imported_a = register_imported_pdf_in_library(
        &mut dev_a.conn,
        &dev_a.layout,
        &guard.engine,
        Uuid::new_v4(),
        &pdf_path,
        Some("miller_deferred.pdf"),
        now + 10,
    )
    .unwrap();
    ash_core::library::store::update_library_book_metadata(
        &mut dev_a.conn,
        &imported_a.book.id,
        ash_core::library::store::UpdateBookMetadataInput {
            title: "Miller Anesthesia 10e".to_string(),
            authors: "Gropper".to_string(),
            citation_aliases: vec![],
            page_label_offset: 0,
        },
        now + 20,
    )
    .unwrap();
    ash_core::library::store::upsert_reading_position(
        &dev_a.conn,
        &imported_a.book.id,
        0,
        500,
        1000,
        now + 30,
    )
    .unwrap();
    ca.sync_now(&mut dev_a.conn, &dev_a.layout, now + 40).unwrap();

    // Device B imports same PDF separately and adds a bookmark without editing book metadata, syncs to Drive.
    let pdf_b = dev_b._root.path().join("miller_b.pdf");
    fs::write(&pdf_b, build_test_pdf_bytes("Airway", "Miller Title")).unwrap();
    let imported_b = register_imported_pdf_in_library(
        &mut dev_b.conn,
        &dev_b.layout,
        &guard.engine,
        Uuid::new_v4(),
        &pdf_b,
        Some("miller_b.pdf"),
        now + 50,
    )
    .unwrap();
    ash_core::library::store::create_bookmark(
        &mut dev_b.conn,
        &imported_b.book.id,
        0,
        "Check airway",
        now + 60,
    )
    .unwrap();
    // Push only B's bookmark (ensure B doesn't pull A first by calling prepare+execute+commit)
    let prep_b = cb.prepare_sync_snapshot(&mut dev_b.conn, &dev_b.layout, now + 70).unwrap();
    let out_b = cb.execute_sync_http(&prep_b, now + 70).unwrap();
    cb.commit_sync_results(&mut dev_b.conn, &dev_b.layout, &out_b, now + 70).unwrap();

    // Device C has no PDFs yet: sync_now pulls both A's and B's envelopes and merges deferred_sources.
    let rep_c = cc.sync_now(&mut dev_c.conn, &dev_c.layout, now + 100).unwrap();
    assert!(rep_c.apply_report.events_deferred >= 3);
    assert_eq!(rep_c.apply_report.deferred_sources.len(), 1);
    let src = &rep_c.apply_report.deferred_sources[0];
    assert_eq!(src.kind, "book");
    assert_eq!(src.key, imported_a.book.file_sha256);
    assert_eq!(src.label, "Miller Anesthesia 10e");
    assert_eq!(src.event_count, rep_c.apply_report.events_deferred);
}

#[test]
fn drive_download_handles_zero_meta_size_and_missing_content_length_and_midstream_failure() {
    struct UnknownLengthHttpClient {
        inner: MockDriveHttpClient,
        fail_midstream: Mutex<bool>,
    }

    impl SyncHttpClient for UnknownLengthHttpClient {
        fn execute(&self, request: HttpRequest) -> Result<HttpResponse, SyncError> {
            let mut resp = self.inner.execute(request.clone())?;
            if request.url.contains("fields=id,name,size") && (200..300).contains(&resp.status) {
                let mut meta: Value = serde_json::from_slice(&resp.body)?;
                meta["size"] = Value::String("0".to_string());
                resp.body = serde_json::to_vec(&meta)?;
            }
            Ok(resp)
        }

        fn execute_to_file(
            &self,
            request: HttpRequest,
            dest_path: &Path,
            max_bytes: u64,
        ) -> Result<HttpResponse, SyncError> {
            let mut noop = |_, _| {};
            self.execute_to_file_with_progress(request, dest_path, max_bytes, &mut noop)
        }

        fn execute_to_file_with_progress(
            &self,
            request: HttpRequest,
            dest_path: &Path,
            max_bytes: u64,
            on_progress: &mut dyn FnMut(u64, Option<u64>),
        ) -> Result<HttpResponse, SyncError> {
            let mut resp = self.inner.execute(request)?;
            if (resp.body.len() as u64) > max_bytes {
                return Err(SyncError::InvalidEnvelope("exceeded".into()));
            }
            if *self.fail_midstream.lock().unwrap() {
                // Simulate mid-stream failure leaving no finalized file or .part behind
                on_progress(1024, None);
                return Err(SyncError::DriveError("simulated mid-stream reset".into()));
            }
            if (200..300).contains(&resp.status) {
                if let Some(parent) = dest_path.parent() {
                    fs::create_dir_all(parent)?;
                }
                let mut written = 0u64;
                let mut out = fs::File::create(dest_path)?;
                for chunk in resp.body.chunks(64 * 1024) {
                    use std::io::Write as _;
                    out.write_all(chunk)?;
                    written += chunk.len() as u64;
                    on_progress(written, None);
                }
                out.sync_all()?;
                resp.body.clear();
            }
            Ok(resp)
        }
    }

    let now = 1_700_000_000_000;
    let inner = MockDriveHttpClient::new();
    let http = UnknownLengthHttpClient {
        inner: inner.clone(),
        fail_midstream: Mutex::new(false),
    };
    let sa = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let sb = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let ca = GoogleDriveClient::new(&inner, &sa, test_config());
    let cb = GoogleDriveClient::new(&http, &sb, test_config());
    let mut dev_a = MockDevice::new(now);
    let dev_b = MockDevice::new(now);

    let pdf_path = dev_a._root.path().join("unknown_len.pdf");
    let raw_pdf = build_large_test_pdf_bytes("Unknown length test", "Unknown Length", 200_000);
    fs::write(&pdf_path, &raw_pdf).unwrap();
    let guard = acquire_pdf_engine();
    let imported_a = register_imported_pdf_in_library(
        &mut dev_a.conn,
        &dev_a.layout,
        &guard.engine,
        Uuid::new_v4(),
        &pdf_path,
        Some("unknown_len.pdf"),
        now + 10,
    )
    .unwrap();
    let uploaded = ca
        .upload_book_pdf(&dev_a.conn, &dev_a.layout, &imported_a.book.id, now + 20)
        .unwrap();

    // meta.size == "0" and Content-Length == None: must emit [0, 100] without panic/div-by-zero
    let mut pcts = Vec::new();
    let staged = cb
        .execute_download_book_pdf_to_staged_with_progress(
            &dev_b.layout,
            &uploaded.drive_file_id,
            now + 30,
            |p| pcts.push(p),
        )
        .unwrap();
    assert_eq!(pcts, vec![0, 100]);
    drop(staged);
    assert_eq!(fs::read_dir(&dev_b.layout.tmp_dir).unwrap().count(), 0);

    // Mid-stream failure leaves tmp_dir clean and never emits 100
    *http.fail_midstream.lock().unwrap() = true;
    let mut fail_pcts = Vec::new();
    let err = cb
        .execute_download_book_pdf_to_staged_with_progress(
            &dev_b.layout,
            &uploaded.drive_file_id,
            now + 40,
            |p| fail_pcts.push(p),
        )
        .unwrap_err();
    assert!(matches!(err, SyncError::DriveError(_)));
    assert!(!fail_pcts.contains(&100));
    assert_eq!(fs::read_dir(&dev_b.layout.tmp_dir).unwrap().count(), 0);
}

#[test]
fn drive_download_restores_missing_or_zero_byte_pdf_for_existing_metadata_row_preserving_progress() {
    let now = 1_700_000_000_000;
    let http = MockDriveHttpClient::new();
    let sa = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let sb = InMemoryTokenStore::new(Some(valid_sealed_token(now)));
    let ca = GoogleDriveClient::new(&http, &sa, test_config());
    let cb = GoogleDriveClient::new(&http, &sb, test_config());
    let mut dev_a = MockDevice::new(now);
    let mut dev_b = MockDevice::new(now);

    let pdf_path = dev_a._root.path().join("restored_meta_book.pdf");
    let raw_pdf = build_test_pdf_bytes("Restored backup book", "Restored Meta Book");
    fs::write(&pdf_path, &raw_pdf).unwrap();
    let guard = acquire_pdf_engine();
    let imported_a = register_imported_pdf_in_library(
        &mut dev_a.conn,
        &dev_a.layout,
        &guard.engine,
        Uuid::new_v4(),
        &pdf_path,
        Some("restored_meta_book.pdf"),
        now + 10,
    )
    .unwrap();
    let uploaded = ca
        .upload_book_pdf(&dev_a.conn, &dev_a.layout, &imported_a.book.id, now + 20)
        .unwrap();

    // Simulate metadata-only backup restore on device B: library_books row + reading_position exist,
    // while the PDF file on disk is missing (0 bytes / absent).
    let restored_id = imported_a.book.id.clone();
    let restored_rel = format!("library/books/{restored_id}.pdf");
    dev_b
        .conn
        .execute(
            "INSERT INTO library_books (
                id, title, authors, citation_aliases_json, page_label_offset,
                file_rel_path, file_sha256, page_count, drive_file_id,
                last_opened_ms, created_ms, updated_ms
             ) VALUES (?1, 'Restored Meta Book', '', '[]', 0, ?2, ?3, 1, NULL, NULL, ?4, 0)",
            rusqlite::params![&restored_id, &restored_rel, &imported_a.book.file_sha256, now + 30],
        )
        .unwrap();
    ash_core::library::store::upsert_reading_position(
        &dev_b.conn,
        &restored_id,
        0,
        650,
        1200,
        now + 40,
    )
    .unwrap();

    let before = cb
        .list_remote_books_in_layout(&dev_b.conn, &dev_b.layout, now + 50)
        .unwrap();
    assert!(!before[0].local_present);

    let downloaded = cb
        .download_book_pdf(
            &mut dev_b.conn,
            &dev_b.layout,
            &guard.engine,
            &uploaded.drive_file_id,
            now + 60,
        )
        .unwrap();
    assert_eq!(downloaded.book.id, restored_id);

    // Critical: the PDF file on disk MUST now actually exist and be non-empty,
    // list_remote_books_in_layout MUST report local_present = true, and reading_position MUST be preserved!
    let expected_disk_path = dev_b.layout.library_books_dir.join(format!("{restored_id}.pdf"));
    assert!(
        expected_disk_path.is_file() && fs::metadata(&expected_disk_path).unwrap().len() > 0,
        "downloaded PDF must restore the missing file on disk at {}",
        expected_disk_path.display()
    );
    let after = cb
        .list_remote_books_in_layout(&dev_b.conn, &dev_b.layout, now + 70)
        .unwrap();
    assert!(after[0].local_present);
    let pos = ash_core::library::store::get_reading_position(&dev_b.conn, &restored_id)
        .unwrap()
        .unwrap();
    assert_eq!(pos.scroll_offset_permille, 650);
    assert_eq!(pos.zoom_permille, 1200);
}
