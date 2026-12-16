use std::ffi::c_void;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};

use uuid::Uuid;
use windows_sys::Win32::Foundation::{ERROR_INSUFFICIENT_BUFFER, GetLastError};
use windows_sys::Win32::Networking::WinHttp::{
    INTERNET_DEFAULT_HTTPS_PORT, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_ADDREQ_FLAG_ADD,
    WINHTTP_ADDREQ_FLAG_REPLACE, WINHTTP_FLAG_SECURE, WINHTTP_OPTION_REDIRECT_POLICY,
    WINHTTP_OPTION_REDIRECT_POLICY_NEVER, WINHTTP_QUERY_FLAG_NUMBER,
    WINHTTP_QUERY_RAW_HEADERS_CRLF, WINHTTP_QUERY_STATUS_CODE, WinHttpAddRequestHeaders,
    WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest,
    WinHttpQueryDataAvailable, WinHttpQueryHeaders, WinHttpReadData, WinHttpReceiveResponse,
    WinHttpSendRequest, WinHttpSetOption, WinHttpSetTimeouts, WinHttpWriteData,
};

use crate::SyncError;
use crate::http::{
    HttpBody, HttpRequest, HttpResponse, MAX_IN_MEMORY_HTTP_BYTES, SyncHttpClient,
    validate_google_https_url,
};

const STREAM_CHUNK_BYTES: usize = 64 * 1024;
const USER_AGENT_WIDE: &str = "AnesthesiaStudyHub/1.0";

struct WinHttpHandle(*mut c_void);

impl WinHttpHandle {
    fn new(raw: *mut c_void) -> Option<Self> {
        if raw.is_null() { None } else { Some(Self(raw)) }
    }

    fn as_ptr(&self) -> *mut c_void {
        self.0
    }
}

impl Drop for WinHttpHandle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                WinHttpCloseHandle(self.0);
            }
        }
    }
}

struct TempDownloadGuard {
    path: PathBuf,
    armed: bool,
}

impl TempDownloadGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for TempDownloadGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn to_wide_nul(raw: &str) -> Result<Vec<u16>, SyncError> {
    if raw.contains('\0') {
        return Err(SyncError::InvalidInput("unexpected nul byte in WinHTTP string"));
    }
    let mut wide: Vec<u16> = raw.encode_utf16().collect();
    wide.push(0);
    Ok(wide)
}

fn last_winhttp_err(op: &str) -> SyncError {
    let code = unsafe { GetLastError() };
    SyncError::DriveError(format!("WinHTTP {op} failed with Win32 error {code}"))
}

enum ResponseTarget<'a> {
    Memory(usize),
    File(&'a Path, u64, Option<&'a mut dyn FnMut(u64, Option<u64>)>),
}

/// Windows-native HTTPS client backed by `winhttp.dll` (uses Windows TLS + system proxy).
#[derive(Debug, Default, Clone, Copy)]
pub struct WinHttpClient;

impl WinHttpClient {
    pub fn new() -> Self {
        Self
    }

    fn run_request(
        &self,
        request: HttpRequest,
        target: ResponseTarget<'_>,
    ) -> Result<HttpResponse, SyncError> {
        let parsed = validate_google_https_url(&request.url)?;
        let agent_w = to_wide_nul(USER_AGENT_WIDE)?;
        let host_w = to_wide_nul(&parsed.host)?;
        let verb_w = to_wide_nul(request.method.as_str())?;
        let path_w = to_wide_nul(&parsed.path_and_query)?;

        let session = WinHttpHandle::new(unsafe {
            WinHttpOpen(
                agent_w.as_ptr(),
                WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                null(),
                null(),
                0,
            )
        })
        .ok_or_else(|| last_winhttp_err("WinHttpOpen"))?;

        if unsafe { WinHttpSetTimeouts(session.as_ptr(), 15_000, 30_000, 60_000, 120_000) } == 0 {
            return Err(last_winhttp_err("WinHttpSetTimeouts"));
        }

        let conn = WinHttpHandle::new(unsafe {
            WinHttpConnect(
                session.as_ptr(),
                host_w.as_ptr(),
                INTERNET_DEFAULT_HTTPS_PORT,
                0,
            )
        })
        .ok_or_else(|| last_winhttp_err("WinHttpConnect"))?;

        let req_handle = WinHttpHandle::new(unsafe {
            WinHttpOpenRequest(
                conn.as_ptr(),
                verb_w.as_ptr(),
                path_w.as_ptr(),
                null(),
                null(),
                null(),
                WINHTTP_FLAG_SECURE,
            )
        })
        .ok_or_else(|| last_winhttp_err("WinHttpOpenRequest"))?;

        let redirect_policy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
        if unsafe {
            WinHttpSetOption(
                req_handle.as_ptr(),
                WINHTTP_OPTION_REDIRECT_POLICY,
                (&redirect_policy as *const u32).cast(),
                std::mem::size_of::<u32>() as u32,
            )
        } == 0
        {
            return Err(last_winhttp_err("WinHttpSetOption(REDIRECT_POLICY)"));
        }

        for (name, value) in &request.headers {
            if name.contains('\r') || name.contains('\n') || value.contains('\r') || value.contains('\n') {
                return Err(SyncError::InvalidInput("invalid CRLF in HTTP header"));
            }
            let header_line = format!("{name}: {value}\r\n");
            let header_w = to_wide_nul(&header_line)?;
            let len_chars = u32::try_from(header_w.len().saturating_sub(1))
                .map_err(|_| SyncError::InvalidInput("header line too long"))?;
            if unsafe {
                WinHttpAddRequestHeaders(
                    req_handle.as_ptr(),
                    header_w.as_ptr(),
                    len_chars,
                    WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE,
                )
            } == 0
            {
                return Err(last_winhttp_err("WinHttpAddRequestHeaders"));
            }
        }

        let total_len: u32 = match &request.body {
            HttpBody::Empty => 0,
            HttpBody::Bytes(bytes) => u32::try_from(bytes.len())
                .map_err(|_| SyncError::InvalidInput("HTTP request body exceeds 4 GiB"))?,
            HttpBody::FileSlice { len, .. } => *len,
        };

        if unsafe {
            WinHttpSendRequest(
                req_handle.as_ptr(),
                null(),
                0,
                null(),
                0,
                total_len,
                0,
            )
        } == 0
        {
            return Err(last_winhttp_err("WinHttpSendRequest"));
        }

        match &request.body {
            HttpBody::Empty => {}
            HttpBody::Bytes(bytes) => {
                for chunk in bytes.chunks(STREAM_CHUNK_BYTES) {
                    write_all_winhttp(req_handle.as_ptr(), chunk)?;
                }
            }
            HttpBody::FileSlice { path, offset, .. } => {
                use std::io::{Seek, SeekFrom};
                let mut file = File::open(path)?;
                file.seek(SeekFrom::Start(*offset))?;
                let mut remaining = u64::from(total_len);
                let mut buf = vec![0u8; STREAM_CHUNK_BYTES];
                while remaining > 0 {
                    let read_cap = (remaining as usize).min(buf.len());
                    let n = file.read(&mut buf[..read_cap])?;
                    if n == 0 {
                        return Err(SyncError::DriveError(
                            "unexpected EOF while streaming file upload body".into(),
                        ));
                    }
                    write_all_winhttp(req_handle.as_ptr(), &buf[..n])?;
                    remaining -= n as u64;
                }
            }
        }

        if unsafe { WinHttpReceiveResponse(req_handle.as_ptr(), null_mut()) } == 0 {
            return Err(last_winhttp_err("WinHttpReceiveResponse"));
        }

        let status = query_status_code(req_handle.as_ptr())?;
        let headers = query_raw_headers(req_handle.as_ptr())?;
        let content_length_opt = parse_content_length(&headers);

        let body = match target {
            ResponseTarget::Memory(max_bytes) => read_body_to_memory(req_handle.as_ptr(), max_bytes)?,
            ResponseTarget::File(dest_path, max_bytes, on_progress) => {
                if (200..300).contains(&status) {
                    read_body_to_file(
                        req_handle.as_ptr(),
                        dest_path,
                        max_bytes,
                        content_length_opt,
                        on_progress,
                    )?;
                    Vec::new()
                } else {
                    read_body_to_memory(req_handle.as_ptr(), 1024 * 1024)?
                }
            }
        };

        Ok(HttpResponse {
            status,
            headers,
            body,
        })
    }
}

impl SyncHttpClient for WinHttpClient {
    fn execute(&self, request: HttpRequest) -> Result<HttpResponse, SyncError> {
        self.run_request(request, ResponseTarget::Memory(MAX_IN_MEMORY_HTTP_BYTES))
    }

    fn execute_to_file(
        &self,
        request: HttpRequest,
        dest_path: &Path,
        max_bytes: u64,
    ) -> Result<HttpResponse, SyncError> {
        self.run_request(request, ResponseTarget::File(dest_path, max_bytes, None))
    }

    fn execute_to_file_with_progress(
        &self,
        request: HttpRequest,
        dest_path: &Path,
        max_bytes: u64,
        on_progress: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<HttpResponse, SyncError> {
        self.run_request(
            request,
            ResponseTarget::File(dest_path, max_bytes, Some(on_progress)),
        )
    }
}

fn parse_content_length(headers: &[(String, String)]) -> Option<u64> {
    headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("Content-Length"))
        .and_then(|(_, v)| v.trim().parse::<u64>().ok())
        .filter(|&len| len > 0)
}

fn write_all_winhttp(hreq: *mut c_void, mut slice: &[u8]) -> Result<(), SyncError> {
    while !slice.is_empty() {
        let to_write = u32::try_from(slice.len()).unwrap_or(u32::MAX);
        let mut written = 0u32;
        if unsafe { WinHttpWriteData(hreq, slice.as_ptr().cast(), to_write, &mut written) } == 0 {
            return Err(last_winhttp_err("WinHttpWriteData"));
        }
        if written == 0 {
            return Err(SyncError::DriveError(
                "WinHttpWriteData wrote zero bytes before completion".into(),
            ));
        }
        slice = &slice[written as usize..];
    }
    Ok(())
}

fn query_status_code(hreq: *mut c_void) -> Result<u16, SyncError> {
    let mut code = 0u32;
    let mut size = std::mem::size_of::<u32>() as u32;
    if unsafe {
        WinHttpQueryHeaders(
            hreq,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            null(),
            (&mut code as *mut u32).cast(),
            &mut size,
            null_mut(),
        )
    } == 0
    {
        return Err(last_winhttp_err("WinHttpQueryHeaders(STATUS_CODE)"));
    }
    u16::try_from(code).map_err(|_| SyncError::DriveError("invalid HTTP status code".into()))
}

fn query_raw_headers(hreq: *mut c_void) -> Result<Vec<(String, String)>, SyncError> {
    let mut bytes_needed = 0u32;
    let ok = unsafe {
        WinHttpQueryHeaders(
            hreq,
            WINHTTP_QUERY_RAW_HEADERS_CRLF,
            null(),
            null_mut(),
            &mut bytes_needed,
            null_mut(),
        )
    };
    if ok == 0 && unsafe { GetLastError() } != ERROR_INSUFFICIENT_BUFFER {
        return Ok(Vec::new());
    }
    if bytes_needed == 0 {
        return Ok(Vec::new());
    }

    let utf16_len = (bytes_needed as usize).div_ceil(2);
    let mut buf = vec![0u16; utf16_len];
    if unsafe {
        WinHttpQueryHeaders(
            hreq,
            WINHTTP_QUERY_RAW_HEADERS_CRLF,
            null(),
            buf.as_mut_ptr().cast(),
            &mut bytes_needed,
            null_mut(),
        )
    } == 0
    {
        return Err(last_winhttp_err("WinHttpQueryHeaders(RAW_HEADERS_CRLF)"));
    }
    let valid_u16 = (bytes_needed as usize) / 2;
    let raw = String::from_utf16_lossy(&buf[..valid_u16]);
    let mut headers = Vec::new();
    for line in raw.split("\r\n") {
        if let Some((name, val)) = line.split_once(':') {
            let clean_name = name.trim();
            if !clean_name.is_empty() {
                headers.push((clean_name.to_string(), val.trim().to_string()));
            }
        }
    }
    Ok(headers)
}

fn read_body_to_memory(hreq: *mut c_void, max_bytes: usize) -> Result<Vec<u8>, SyncError> {
    let mut out = Vec::new();
    loop {
        let mut available = 0u32;
        if unsafe { WinHttpQueryDataAvailable(hreq, &mut available) } == 0 {
            return Err(last_winhttp_err("WinHttpQueryDataAvailable"));
        }
        if available == 0 {
            break;
        }
        let mut remaining = available as usize;
        while remaining > 0 {
            let chunk_len = remaining.min(STREAM_CHUNK_BYTES);
            if out.len().saturating_add(chunk_len) > max_bytes {
                return Err(SyncError::InvalidEnvelope(
                    "HTTP response exceeded maximum in-memory budget".into(),
                ));
            }
            let start = out.len();
            out.resize(start + chunk_len, 0);
            let mut read = 0u32;
            if unsafe {
                WinHttpReadData(
                    hreq,
                    out[start..].as_mut_ptr().cast(),
                    chunk_len as u32,
                    &mut read,
                )
            } == 0
            {
                return Err(last_winhttp_err("WinHttpReadData"));
            }
            out.truncate(start + read as usize);
            if read == 0 {
                break;
            }
            remaining = remaining.saturating_sub(read as usize);
        }
    }
    Ok(out)
}

fn read_body_to_file(
    hreq: *mut c_void,
    dest_path: &Path,
    max_bytes: u64,
    content_length_opt: Option<u64>,
    mut on_progress: Option<&mut dyn FnMut(u64, Option<u64>)>,
) -> Result<(), SyncError> {
    let parent = dest_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or(SyncError::InvalidInput("download path must have a parent directory"))?;
    fs::create_dir_all(parent)?;

    let tmp_path = parent.join(format!(".ash_dl_tmp_{}.part", Uuid::new_v4()));
    let mut guard = TempDownloadGuard::new(tmp_path.clone());
    let mut total_written = 0u64;

    {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        let mut buf = vec![0u8; STREAM_CHUNK_BYTES];
        loop {
            let mut available = 0u32;
            if unsafe { WinHttpQueryDataAvailable(hreq, &mut available) } == 0 {
                return Err(last_winhttp_err("WinHttpQueryDataAvailable"));
            }
            if available == 0 {
                break;
            }
            let mut remaining = available as usize;
            while remaining > 0 {
                let chunk_len = remaining.min(buf.len());
                let mut read = 0u32;
                if unsafe {
                    WinHttpReadData(hreq, buf.as_mut_ptr().cast(), chunk_len as u32, &mut read)
                } == 0
                {
                    return Err(last_winhttp_err("WinHttpReadData"));
                }
                if read == 0 {
                    break;
                }
                total_written = total_written
                    .checked_add(u64::from(read))
                    .ok_or_else(|| SyncError::InvalidEnvelope("download size overflow".into()))?;
                if total_written > max_bytes {
                    return Err(SyncError::InvalidEnvelope(
                        "HTTP file download exceeded maximum allowed size".into(),
                    ));
                }
                file.write_all(&buf[..read as usize])?;
                if let Some(cb) = on_progress.as_deref_mut() {
                    cb(total_written, content_length_opt);
                }
                remaining = remaining.saturating_sub(read as usize);
            }
        }
        file.sync_all()?;
    }

    fs::rename(&tmp_path, dest_path)?;
    guard.disarm();
    Ok(())
}
