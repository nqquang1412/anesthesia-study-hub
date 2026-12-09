use ash_core::library::{PdfEngine, TileRegion};
use std::sync::Arc;
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedPdfTileUri {
    pub book_id: Uuid,
    pub page_index: u32,
    pub scale_permille: u32,
    pub tile: TileRegion,
}

#[derive(Debug, Error)]
pub enum ProtocolError {
    #[error("bad request: {0}")]
    BadRequest(String),
}

fn parse_tile_region(query: Option<&str>) -> Result<TileRegion, String> {
    let mut seen_tile: Option<TileRegion> = None;
    if let Some(q) = query {
        for pair in q.split('&').filter(|s| !s.is_empty()) {
            if pair == "tile" {
                return Err("missing tile query value".into());
            }
            if let Some((k, v)) = pair.split_once('=')
                && k == "tile"
            {
                if seen_tile.is_some() {
                    return Err("duplicate tile query param".into());
                }
                let parsed = match v {
                    "0_0" => TileRegion::Quad { row: 0, col: 0 },
                    "0_1" => TileRegion::Quad { row: 0, col: 1 },
                    "1_0" => TileRegion::Quad { row: 1, col: 0 },
                    "1_1" => TileRegion::Quad { row: 1, col: 1 },
                    _ => return Err(format!("invalid tile query param: {v}")),
                };
                seen_tile = Some(parsed);
            }
        }
    }
    Ok(seen_tile.unwrap_or(TileRegion::Full))
}

pub fn parse_pdf_tile_uri(
    uri_path: &str,
    query: Option<&str>,
) -> Result<ParsedPdfTileUri, ProtocolError> {
    let trimmed = super::validate_safe_uri_path(uri_path).map_err(ProtocolError::BadRequest)?;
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

    let scale_permille =
        super::parse_scale_permille(query).map_err(ProtocolError::BadRequest)?;
    let tile = parse_tile_region(query).map_err(ProtocolError::BadRequest)?;

    Ok(ParsedPdfTileUri {
        book_id,
        page_index,
        scale_permille,
        tile,
    })
}

pub fn handle_ashpdf_request(
    engine: Arc<PdfEngine>,
    uri_path: &str,
    query: Option<&str>,
) -> http::Response<Vec<u8>> {
    let parsed = match parse_pdf_tile_uri(uri_path, query) {
        Ok(p) => p,
        Err(err) => return super::text_response(http::StatusCode::BAD_REQUEST, &err.to_string()),
    };

    match engine.render_page_tile_png(
        parsed.book_id,
        parsed.page_index,
        parsed.scale_permille,
        parsed.tile,
    ) {
        Ok(png) => http::Response::builder()
            .status(http::StatusCode::OK)
            .header(http::header::CONTENT_TYPE, "image/png")
            .header(http::header::CONTENT_LENGTH, png.len().to_string())
            .header(http::header::CACHE_CONTROL, "private, max-age=300")
            .header(http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(png)
            .expect("png response builder must succeed"),
        Err(err @ ash_core::library::PdfError::InvalidTile { .. }) => {
            super::text_response(http::StatusCode::BAD_REQUEST, &err.to_string())
        }
        Err(
            err @ (ash_core::library::PdfError::BookNotOpen(_)
            | ash_core::library::PdfError::PageOutOfBounds { .. }
            | ash_core::library::PdfError::FileNotFound(_)),
        ) => super::text_response(http::StatusCode::NOT_FOUND, &err.to_string()),
        Err(err) => super::text_response(http::StatusCode::INTERNAL_SERVER_ERROR, &err.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{acquire_test_pdf_engine, build_single_page_pdf};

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
                tile: TileRegion::Full,
            }
        );

        let p2 = parse_pdf_tile_uri(&format!("/render/{id}/0"), Some("scale=9000")).unwrap();
        assert_eq!(p2.scale_permille, 3000);

        let p3 = parse_pdf_tile_uri(&format!("/render/{id}/0"), Some("scale=100")).unwrap();
        assert_eq!(p3.scale_permille, 500);
    }

    #[test]
    fn rejects_path_traversal_and_bad_uuid_with_400() {
        let guard = acquire_test_pdf_engine();
        let engine = Arc::clone(&guard.engine);
        let r1 = handle_ashpdf_request(Arc::clone(&engine), "/render/../../secret/0", None);
        assert_eq!(r1.status(), http::StatusCode::BAD_REQUEST);

        let r2 = handle_ashpdf_request(engine, "/render/not-a-uuid/0", None);
        assert_eq!(r2.status(), http::StatusCode::BAD_REQUEST);
    }

    #[test]
    fn returns_404_for_unopened_book_and_out_of_bounds_page() {
        let guard = acquire_test_pdf_engine();
        let engine = Arc::clone(&guard.engine);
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
        let guard = acquire_test_pdf_engine();
        let engine = Arc::clone(&guard.engine);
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

    #[test]
    fn parses_quad_tile_query_and_rejects_malformed_tile_with_400() {
        let guard = acquire_test_pdf_engine();
        let engine = Arc::clone(&guard.engine);
        let id = Uuid::new_v4();

        let parsed =
            parse_pdf_tile_uri(&format!("/render/{id}/3"), Some("scale=2000&tile=1_0")).unwrap();
        assert_eq!(
            parsed,
            ParsedPdfTileUri {
                book_id: id,
                page_index: 3,
                scale_permille: 2000,
                tile: TileRegion::Quad { row: 1, col: 0 },
            }
        );

        for (query, expected_tile) in [
            ("tile=0_0&scale=2000", TileRegion::Quad { row: 0, col: 0 }),
            ("scale=2000&tile=0_1", TileRegion::Quad { row: 0, col: 1 }),
            ("scale=2000&tile=1_1", TileRegion::Quad { row: 1, col: 1 }),
            ("scale=1500", TileRegion::Full),
        ] {
            let ok = parse_pdf_tile_uri(&format!("/render/{id}/0"), Some(query)).unwrap();
            assert_eq!(ok.tile, expected_tile);
        }

        for bad_query in [
            "scale=2000&tile=2_0",
            "scale=2000&tile=0_2",
            "scale=2000&tile=bad",
            "scale=2000&tile=",
            "scale=2000&tile",
            "scale=2000&tile=0_0&tile=0_1",
        ] {
            assert!(
                parse_pdf_tile_uri(&format!("/render/{id}/0"), Some(bad_query)).is_err(),
                "expected parse error for query {bad_query:?}"
            );
            let resp = handle_ashpdf_request(
                Arc::clone(&engine),
                &format!("/render/{id}/0"),
                Some(bad_query),
            );
            assert_eq!(
                resp.status(),
                http::StatusCode::BAD_REQUEST,
                "expected 400 for query {bad_query:?}"
            );
        }
    }

    #[test]
    fn returns_200_png_for_quad_tile_endpoint() {
        let guard = acquire_test_pdf_engine();
        let engine = Arc::clone(&guard.engine);
        let tmp_dir = std::env::temp_dir();
        let pdf_path = tmp_dir.join(format!("ash_proto_quad_{}.pdf", Uuid::new_v4()));
        std::fs::write(&pdf_path, build_single_page_pdf("Quad tile render")).unwrap();
        let open_id = Uuid::new_v4();
        engine.open_book(open_id, pdf_path.clone()).unwrap();

        let full_resp = handle_ashpdf_request(
            Arc::clone(&engine),
            &format!("/render/{open_id}/0"),
            Some("scale=2000"),
        );
        assert_eq!(full_resp.status(), http::StatusCode::OK);

        let tile_resp = handle_ashpdf_request(
            Arc::clone(&engine),
            &format!("/render/{open_id}/0"),
            Some("scale=2000&tile=1_1"),
        );
        assert_eq!(tile_resp.status(), http::StatusCode::OK);
        assert_eq!(
            tile_resp
                .headers()
                .get(http::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("image/png")
        );
        assert!(tile_resp.body().starts_with(b"\x89PNG\r\n\x1a\n"));

        let png_dims = |png: &[u8]| -> (u32, u32) {
            let w = u32::from_be_bytes(png[16..20].try_into().unwrap());
            let h = u32::from_be_bytes(png[20..24].try_into().unwrap());
            (w, h)
        };
        let (full_w, full_h) = png_dims(full_resp.body());
        let (tile_w, tile_h) = png_dims(tile_resp.body());
        assert!(tile_w > 0 && tile_w < full_w);
        assert!(tile_h > 0 && tile_h < full_h);

        let _ = engine.close_book(open_id);
        let _ = std::fs::remove_file(pdf_path);
    }
}
