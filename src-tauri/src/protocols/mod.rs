pub mod ashmedia;
pub mod ashpdf;

pub fn cors_preflight_response() -> http::Response<Vec<u8>> {
    http::Response::builder()
        .status(http::StatusCode::NO_CONTENT)
        .header(http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(http::header::ACCESS_CONTROL_ALLOW_METHODS, "GET, OPTIONS")
        .header(http::header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
        .body(Vec::new())
        .expect("preflight response builder must succeed")
}

pub(crate) fn text_response(status: http::StatusCode, msg: &str) -> http::Response<Vec<u8>> {
    http::Response::builder()
        .status(status)
        .header(http::header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(msg.as_bytes().to_vec())
        .expect("static response builder must succeed")
}

pub(crate) fn validate_safe_uri_path(uri_path: &str) -> Result<&str, String> {
    if uri_path.is_empty() || uri_path.contains('\0') || uri_path.contains('\\') {
        return Err("invalid uri path".into());
    }
    let lower = uri_path.to_ascii_lowercase();
    if lower.contains("..") || lower.contains("%2e") || lower.contains("%5c") {
        return Err("path traversal rejected".into());
    }
    Ok(uri_path.trim_start_matches('/'))
}

pub(crate) fn parse_scale_permille(query: Option<&str>) -> Result<u32, String> {
    let mut scale_permille = 1000u32;
    if let Some(q) = query {
        for pair in q.split('&').filter(|s| !s.is_empty()) {
            if let Some((k, v)) = pair.split_once('=')
                && k == "scale"
            {
                let parsed: u32 = v
                    .parse()
                    .map_err(|_| format!("invalid scale query param: {v}"))?;
                scale_permille = parsed.clamp(500, 3000);
            }
        }
    }
    Ok(scale_permille)
}

pub(crate) fn is_symlink_or_reparse(md: &std::fs::Metadata) -> bool {
    crate::is_symlink_or_reparse(md)
}
