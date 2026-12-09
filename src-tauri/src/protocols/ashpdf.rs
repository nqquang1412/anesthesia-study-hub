use ash_core::library::PdfEngine;
use std::sync::Arc;
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedPdfTileUri {
    pub book_id: Uuid,
    pub page_index: u32,
    pub scale_permille: u32,
}

#[derive(Debug, Error)]
pub enum ProtocolError {
    #[error("bad request: {0}")]
    BadRequest(String),
}

pub fn parse_pdf_tile_uri(
    uri_path: &str,
    query: Option<&str>,
) -> Result<ParsedPdfTileUri, ProtocolError> {
    if uri_path.is_empty() || uri_path.contains('\0') || uri_path.contains('\\') {
        return Err(ProtocolError::BadRequest("invalid uri path".into()));
    }
    let lower = uri_path.to_ascii_lowercase();
    if lower.contains("..") || lower.contains("%2e") || lower.contains("%5c") {
        return Err(ProtocolError::BadRequest("path traversal rejected".into()));
    }

    let trimmed = uri_path.trim_start_matches('/');
    let mut parts = trimmed.split('/');
    let route = parts.next();
    let book_raw = parts.next();
    let page_raw = parts.next();
    if route != Some("render") || parts.next().is_some() {
        return Err(ProtocolError::BadRequest(format!(
            "expected /render/<book_id>/<page_index>, got {uri_path}"
        )));
    }

    let book_str = book_raw.ok_or_else(|| ProtocolError::BadRequest("missing book_id".into()))?;
    let book_id = ash_storage::validate_book_uuid(book_str)
        .map_err(|_| ProtocolError::BadRequest(format!("invalid book_id: {book_str}")))?;

    let page_str = page_raw.ok_or_else(|| ProtocolError::BadRequest("missing page_index".into()))?;
    if page_str.is_empty() || !page_str.bytes().all(|b| b.is_ascii_digit()) {
        return Err(ProtocolError::BadRequest(format!(
            "invalid page_index: {page_str}"
        )));
    }
    let page_index: u32 = page_str
        .parse()
        .map_err(|_| ProtocolError::BadRequest(format!("page_index overflow: {page_str}")))?;

    let mut scale_permille = 1000u32;
    if let Some(q) = query {
        for pair in q.split('&').filter(|s| !s.is_empty()) {
            if let Some((k, v)) = pair.split_once('=')
                && k == "scale"
            {
                let parsed: u32 = v.parse().map_err(|_| {
                    ProtocolError::BadRequest(format!("invalid scale query param: {v}"))
                })?;
                scale_permille = parsed.clamp(500, 3000);
            }
        }
    }

    Ok(ParsedPdfTileUri {
        book_id,
        page_index,
        scale_permille,
    })
}

fn text_response(status: http::StatusCode, msg: &str) -> http::Response<Vec<u8>> {
    http::Response::builder()
        .status(status)
        .header(http::header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(msg.as_bytes().to_vec())
        .expect("static response builder must succeed")
}

pub fn handle_ashpdf_request(
    engine: Arc<PdfEngine>,
    uri_path: &str,
    query: Option<&str>,
) -> http::Response<Vec<u8>> {
    let parsed = match parse_pdf_tile_uri(uri_path, query) {
        Ok(p) => p,
        Err(err) => return text_response(http::StatusCode::BAD_REQUEST, &err.to_string()),
    };

    match engine.render_page_png(parsed.book_id, parsed.page_index, parsed.scale_permille) {
        Ok(png) => http::Response::builder()
            .status(http::StatusCode::OK)
            .header(http::header::CONTENT_TYPE, "image/png")
            .header(http::header::CONTENT_LENGTH, png.len().to_string())
            .header(http::header::CACHE_CONTROL, "private, max-age=300")
            .header(http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(png)
            .expect("png response builder must succeed"),
        Err(
            err @ (ash_core::library::PdfError::BookNotOpen(_)
            | ash_core::library::PdfError::PageOutOfBounds { .. }
            | ash_core::library::PdfError::FileNotFound(_)),
        ) => text_response(http::StatusCode::NOT_FOUND, &err.to_string()),
        Err(err) => text_response(http::StatusCode::INTERNAL_SERVER_ERROR, &err.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn win_pdfium_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("vendor")
            .join("pdfium")
            .join("win-x64")
            .join("pdfium.dll")
    }

    fn build_single_page_pdf(text: &str) -> Vec<u8> {
        let stream = format!("BT /F1 18 Tf 72 720 Td ({text}) Tj ET");
        let objs = [
            "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n".to_string(),
            "2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n".to_string(),
            "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"
                .to_string(),
            "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>\nendobj\n"
                .to_string(),
            format!(
                "5 0 obj\n<< /Length {} >>\nstream\n{stream}\nendstream\nendobj\n",
                stream.len()
            ),
        ];

        let mut out = Vec::from(&b"%PDF-1.4\n"[..]);
        let mut offsets = Vec::with_capacity(objs.len());
        for obj in &objs {
            offsets.push(out.len());
            out.extend_from_slice(obj.as_bytes());
        }
        let xref_pos = out.len();
        out.extend_from_slice(format!("xref\n0 {}\n", objs.len() + 1).as_bytes());
        out.extend_from_slice(b"0000000000 65535 f \n");
        for off in offsets {
            out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
        }
        out.extend_from_slice(
            format!(
                "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n",
                objs.len() + 1
            )
            .as_bytes(),
        );
        out
    }

    #[test]
    fn parses_valid_render_uri_and_clamps_scale() {
        let id = Uuid::new_v4();
        let p1 = parse_pdf_tile_uri(&format!("/render/{id}/12"), Some("scale=1500")).unwrap();
        assert_eq!(
            p1,
            ParsedPdfTileUri {
                book_id: id,
                page_index: 12,
                scale_permille: 1500,
            }
        );

        let p2 = parse_pdf_tile_uri(&format!("/render/{id}/0"), Some("scale=9000")).unwrap();
        assert_eq!(p2.scale_permille, 3000);

        let p3 = parse_pdf_tile_uri(&format!("/render/{id}/0"), Some("scale=100")).unwrap();
        assert_eq!(p3.scale_permille, 500);
    }

    #[test]
    fn rejects_path_traversal_and_bad_uuid_with_400() {
        let engine = Arc::new(PdfEngine::new(Some(win_pdfium_path()), 1024 * 1024).unwrap());
        let r1 = handle_ashpdf_request(Arc::clone(&engine), "/render/../../secret/0", None);
        assert_eq!(r1.status(), http::StatusCode::BAD_REQUEST);

        let r2 = handle_ashpdf_request(engine, "/render/not-a-uuid/0", None);
        assert_eq!(r2.status(), http::StatusCode::BAD_REQUEST);
    }

    #[test]
    fn returns_404_for_unopened_book_and_out_of_bounds_page() {
        let engine = Arc::new(PdfEngine::new(Some(win_pdfium_path()), 1024 * 1024).unwrap());
        let missing_id = Uuid::new_v4();
        let r1 = handle_ashpdf_request(
            Arc::clone(&engine),
            &format!("/render/{missing_id}/0"),
            Some("scale=1000"),
        );
        assert_eq!(r1.status(), http::StatusCode::NOT_FOUND);

        let tmp_dir = std::env::temp_dir();
        let pdf_path = tmp_dir.join(format!("ash_proto_test_{}.pdf", Uuid::new_v4()));
        std::fs::write(&pdf_path, build_single_page_pdf("Anesthesia test")).unwrap();
        let open_id = Uuid::new_v4();
        engine.open_book(open_id, pdf_path.clone()).unwrap();

        let r2 = handle_ashpdf_request(
            Arc::clone(&engine),
            &format!("/render/{open_id}/999"),
            Some("scale=1000"),
        );
        assert_eq!(r2.status(), http::StatusCode::NOT_FOUND);

        let _ = engine.close_book(open_id);
        let _ = std::fs::remove_file(pdf_path);
    }

    #[test]
    fn returns_200_png_with_private_cache_control_header() {
        let engine = Arc::new(PdfEngine::new(Some(win_pdfium_path()), 1024 * 1024).unwrap());
        let tmp_dir = std::env::temp_dir();
        let pdf_path = tmp_dir.join(format!("ash_proto_ok_{}.pdf", Uuid::new_v4()));
        std::fs::write(&pdf_path, build_single_page_pdf("Airway")).unwrap();
        let open_id = Uuid::new_v4();
        engine.open_book(open_id, pdf_path.clone()).unwrap();

        let resp = handle_ashpdf_request(
            Arc::clone(&engine),
            &format!("/render/{open_id}/0"),
            Some("scale=1000"),
        );
        assert_eq!(resp.status(), http::StatusCode::OK);
        assert_eq!(
            resp.headers()
                .get(http::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("image/png")
        );
        assert_eq!(
            resp.headers()
                .get(http::header::CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("private, max-age=300")
        );
        assert!(resp.body().starts_with(b"\x89PNG\r\n\x1a\n"));

        let _ = engine.close_book(open_id);
        let _ = std::fs::remove_file(pdf_path);
    }
}
