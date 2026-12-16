use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use crate::SyncError;

pub const ALLOWED_GOOGLE_HOSTS: [&str; 2] = ["oauth2.googleapis.com", "www.googleapis.com"];
pub const MAX_IN_MEMORY_HTTP_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_REMOTE_BOOK_DOWNLOAD_BYTES: u64 = 2 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedGoogleUrl {
    pub host: String,
    pub path_and_query: String,
}

/// Validates that `url` uses HTTPS on an allowlisted Google API origin without userinfo,
/// custom port, fragment, or control characters.
pub fn validate_google_https_url(url: &str) -> Result<ParsedGoogleUrl, SyncError> {
    let trimmed = url.trim();
    if trimmed.is_empty()
        || trimmed.chars().any(char::is_control)
        || trimmed.contains('\\')
        || trimmed.contains('#')
        || trimmed.contains('@')
    {
        return Err(SyncError::UnsafeUrl(url.to_string()));
    }

    let rest = trimmed
        .strip_prefix("https://")
        .ok_or_else(|| SyncError::UnsafeUrl(url.to_string()))?;

    let split_idx = rest.find(['/', '?']).unwrap_or(rest.len());
    let authority = &rest[..split_idx];
    let tail = &rest[split_idx..];

    if authority.is_empty() || authority.contains(':') {
        return Err(SyncError::UnsafeUrl(url.to_string()));
    }

    let host_lower = authority.to_ascii_lowercase();
    if !ALLOWED_GOOGLE_HOSTS.contains(&host_lower.as_str()) {
        return Err(SyncError::UnsafeUrl(url.to_string()));
    }

    let path_and_query = if tail.is_empty() {
        "/".to_string()
    } else if tail.starts_with('?') {
        format!("/{tail}")
    } else {
        tail.to_string()
    };

    if path_and_query.chars().any(char::is_whitespace) {
        return Err(SyncError::UnsafeUrl(url.to_string()));
    }

    Ok(ParsedGoogleUrl {
        host: host_lower,
        path_and_query,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HttpMethod {
    Get,
    Post,
    Put,
    Patch,
    Delete,
}

impl HttpMethod {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Get => "GET",
            Self::Post => "POST",
            Self::Put => "PUT",
            Self::Patch => "PATCH",
            Self::Delete => "DELETE",
        }
    }
}

#[derive(Debug, Clone)]
pub enum HttpBody {
    Empty,
    Bytes(Vec<u8>),
    FileSlice { path: PathBuf, offset: u64, len: u32 },
}

#[derive(Debug, Clone)]
pub struct HttpRequest {
    pub method: HttpMethod,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: HttpBody,
}

#[derive(Debug, Clone)]
pub struct HttpResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl HttpResponse {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    pub fn body_text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
}

/// Platform-agnostic synchronous HTTPS transport used for Google OAuth and Drive REST APIs.
/// Implementations must verify HTTPS certificates and validate URLs with [`validate_google_https_url`].
pub trait SyncHttpClient: Send + Sync {
    fn execute(&self, request: HttpRequest) -> Result<HttpResponse, SyncError>;

    fn execute_to_file(
        &self,
        request: HttpRequest,
        dest_path: &Path,
        max_bytes: u64,
    ) -> Result<HttpResponse, SyncError>;

    fn execute_to_file_with_progress(
        &self,
        request: HttpRequest,
        dest_path: &Path,
        max_bytes: u64,
        _on_progress: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<HttpResponse, SyncError> {
        self.execute_to_file(request, dest_path, max_bytes)
    }
}

/// RFC 3986 unreserved percent-encoding (`ALPHA / DIGIT / '-' / '.' / '_' / '~'`).
pub fn percent_encode(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for &b in raw.as_bytes() {
        let is_unreserved =
            b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~');
        if is_unreserved {
            out.push(b as char);
        } else {
            let _ = write!(&mut out, "%{b:02X}");
        }
    }
    out
}

/// Encodes `application/x-www-form-urlencoded` key/value pairs using RFC 3986 percent encoding.
pub fn encode_form_body(pairs: &[(&str, &str)]) -> Vec<u8> {
    let mut out = String::new();
    for (idx, (k, v)) in pairs.iter().enumerate() {
        if idx > 0 {
            out.push('&');
        }
        out.push_str(&percent_encode(k));
        out.push('=');
        out.push_str(&percent_encode(v));
    }
    out.into_bytes()
}

/// Escapes a string literal inside a Google Drive v3 search `q` single-quoted clause.
pub fn escape_drive_query_literal(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '\'' => out.push_str("\\'"),
            other => out.push(other),
        }
    }
    out
}

/// Builds a `multipart/related` body combining Drive JSON metadata and raw binary payload.
pub fn build_multipart_related(
    boundary: &str,
    metadata_json: &[u8],
    media_content_type: &str,
    media_bytes: &[u8],
) -> Vec<u8> {
    let mut out = Vec::with_capacity(metadata_json.len() + media_bytes.len() + 256);
    out.extend_from_slice(b"--");
    out.extend_from_slice(boundary.as_bytes());
    out.extend_from_slice(b"\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n");
    out.extend_from_slice(metadata_json);
    out.extend_from_slice(b"\r\n--");
    out.extend_from_slice(boundary.as_bytes());
    out.extend_from_slice(b"\r\nContent-Type: ");
    out.extend_from_slice(media_content_type.as_bytes());
    out.extend_from_slice(b"\r\n\r\n");
    out.extend_from_slice(media_bytes);
    out.extend_from_slice(b"\r\n--");
    out.extend_from_slice(boundary.as_bytes());
    out.extend_from_slice(b"--\r\n");
    out
}
