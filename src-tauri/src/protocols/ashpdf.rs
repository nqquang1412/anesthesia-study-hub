use crate::commands::spike::DbManager;
use ash_core::library::{PdfEngine, PdfError, TileRegion, get_library_book, open_and_verify_pdf_file};
use ash_storage::StorageLayout;
use std::io::ErrorKind;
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParsedPdfUri {
    Render(ParsedPdfTileUri),
    Cover { book_id: Uuid },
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

pub fn parse_pdf_uri(
    uri_path: &str,
    query: Option<&str>,
) -> Result<ParsedPdfUri, ProtocolError> {
    let trimmed = super::validate_safe_uri_path(uri_path).map_err(ProtocolError::BadRequest)?;
    let mut parts = trimmed.split('/');
    if parts.next() == Some("cover") {
        let book_raw = parts
            .next()
            .ok_or_else(|| ProtocolError::BadRequest("missing book_id".into()))?;
        if parts.next().is_some() {
            return Err(ProtocolError::BadRequest(format!(
                "expected /cover/<book_id>, got {uri_path}"
            )));
        }
        let book_id = ash_storage::validate_book_uuid(book_raw)
            .map_err(|_| ProtocolError::BadRequest(format!("invalid book_id: {book_raw}")))?;
        return Ok(ParsedPdfUri::Cover { book_id });
    }
    parse_pdf_tile_uri(uri_path, query).map(ParsedPdfUri::Render)
}

fn png_response(png: Vec<u8>, cache_control: &str) -> http::Response<Vec<u8>> {
    http::Response::builder()
        .status(http::StatusCode::OK)
        .header(http::header::CONTENT_TYPE, "image/png")
        .header(http::header::CONTENT_LENGTH, png.len().to_string())
        .header(http::header::CACHE_CONTROL, cache_control)
        .header(http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(png)
        .expect("png response builder must succeed")
}

fn handle_cover_request_with_db(
    engine: Arc<PdfEngine>,
    layout: &StorageLayout,
    db_manager: Option<&DbManager>,
    book_id: Uuid,
) -> http::Response<Vec<u8>> {
    if let Some(db) = db_manager {
        if let Err(code) = db.check_ready() {
            return super::text_response(http::StatusCode::SERVICE_UNAVAILABLE, &code);
        }
        let Ok(_pdf_lease) = db.activity_gate.try_acquire_pdf_open() else {
            return super::text_response(http::StatusCode::SERVICE_UNAVAILABLE, "storage_busy");
        };
        let book_id_str = book_id.to_string();
        let meta = db.with_conn(|conn| {
            let gen_now = db.store_generation();
            let book = get_library_book(conn, &book_id_str).map_err(|e| e.to_string())?;
            Ok((gen_now, book))
        });
        let (store_gen, Some(book)) = (match meta {
            Ok(v) => v,
            Err(err) => {
                return super::text_response(http::StatusCode::SERVICE_UNAVAILABLE, &err);
            }
        }) else {
            return super::text_response(http::StatusCode::NOT_FOUND, "book_pdf_missing");
        };

        let Ok(safe_rel) = ash_storage::validate_safe_rel_path(&book.file_rel_path) else {
            return super::text_response(http::StatusCode::BAD_REQUEST, "book_pdf_mismatch");
        };
        let pdf_path = layout.root.join(safe_rel);
        if pdf_path.parent() != Some(layout.library_books_dir.as_path()) {
            return super::text_response(http::StatusCode::BAD_REQUEST, "book_pdf_mismatch");
        }

        // Verify the physical PDF against `library_books.file_sha256` on EVERY cover check
        // so a swapped/mismatched PDF never serves a stale or wrong cover (`5.3`, `T52`, `AC-10`).
        let verified_file = match open_and_verify_pdf_file(&pdf_path, &book.file_sha256) {
            Ok((f, _)) => f,
            Err(PdfError::FileNotFound(_)) => {
                return super::text_response(http::StatusCode::NOT_FOUND, "book_pdf_missing");
            }
            Err(PdfError::DigestMismatch) => {
                return super::text_response(http::StatusCode::CONFLICT, "book_pdf_mismatch");
            }
            Err(err) => {
                return super::text_response(
                    http::StatusCode::INTERNAL_SERVER_ERROR,
                    &err.to_string(),
                );
            }
        };

        let sha_tag = &book.file_sha256[..book.file_sha256.len().min(16)];
        let cover_path = layout
            .library_covers_dir
            .join(format!("{book_id}_{sha_tag}.png"));
        if let Ok(md) = std::fs::symlink_metadata(&cover_path)
            && !crate::is_symlink_or_reparse(&md)
            && md.is_file()
            && let Ok(cached) = std::fs::read(&cover_path)
            && cached.starts_with(b"\x89PNG\r\n\x1a\n")
        {
            return png_response(cached, "private, no-store");
        }

        return match engine.render_cover_thumbnail_verified_png(
            Some(book_id),
            verified_file,
            store_gen,
            book.file_sha256.clone(),
            320,
        ) {
            Ok(png) => {
                if matches!(
                    std::fs::symlink_metadata(&layout.library_covers_dir),
                    Err(err) if err.kind() == ErrorKind::NotFound
                ) {
                    let _ = std::fs::create_dir_all(&layout.library_covers_dir);
                }
                let _ = ash_storage::atomic::atomic_write_bytes(&cover_path, &png);
                png_response(png, "private, no-store")
            }
            Err(err @ (PdfError::PageOutOfBounds { .. } | PdfError::FileNotFound(_))) => {
                super::text_response(http::StatusCode::NOT_FOUND, &err.to_string())
            }
            Err(err) => {
                super::text_response(http::StatusCode::INTERNAL_SERVER_ERROR, &err.to_string())
            }
        };
    }

    let cover_path = layout.library_covers_dir.join(format!("{book_id}.png"));
    match std::fs::symlink_metadata(&cover_path) {
        Ok(md) => {
            if crate::is_symlink_or_reparse(&md) {
                return super::text_response(http::StatusCode::BAD_REQUEST, "cover symlink rejected");
            }
            if md.is_file()
                && let Ok(cached) = std::fs::read(&cover_path)
                && cached.starts_with(b"\x89PNG\r\n\x1a\n")
            {
                return png_response(cached, "private, max-age=86400");
            }
        }
        Err(err) if err.kind() == ErrorKind::NotFound => {}
        Err(err) => {
            return super::text_response(http::StatusCode::INTERNAL_SERVER_ERROR, &err.to_string());
        }
    }

    let pdf_path = layout.library_books_dir.join(format!("{book_id}.pdf"));
    match std::fs::symlink_metadata(&pdf_path) {
        Ok(md) => {
            if crate::is_symlink_or_reparse(&md) {
                return super::text_response(http::StatusCode::BAD_REQUEST, "pdf symlink rejected");
            }
            if !md.is_file() {
                return super::text_response(http::StatusCode::NOT_FOUND, "pdf file not found");
            }
        }
        Err(err) if err.kind() == ErrorKind::NotFound => {
            return super::text_response(http::StatusCode::NOT_FOUND, "pdf file not found");
        }
        Err(err) => {
            return super::text_response(http::StatusCode::INTERNAL_SERVER_ERROR, &err.to_string());
        }
    }

    match engine.render_cover_thumbnail_png(Some(book_id), pdf_path, 320) {
        Ok(png) => {
            if matches!(
                std::fs::symlink_metadata(&layout.library_covers_dir),
                Err(err) if err.kind() == ErrorKind::NotFound
            ) {
                let _ = std::fs::create_dir_all(&layout.library_covers_dir);
            }
            let _ = ash_storage::atomic::atomic_write_bytes(&cover_path, &png);
            png_response(png, "private, max-age=86400")
        }
        Err(err @ (PdfError::PageOutOfBounds { .. } | PdfError::FileNotFound(_))) => {
            super::text_response(http::StatusCode::NOT_FOUND, &err.to_string())
        }
        Err(err) => super::text_response(http::StatusCode::INTERNAL_SERVER_ERROR, &err.to_string()),
    }
}

pub fn handle_ashpdf_request_with_db(
    engine: Arc<PdfEngine>,
    layout: &StorageLayout,
    db_manager: Option<&DbManager>,
    uri_path: &str,
    query: Option<&str>,
) -> http::Response<Vec<u8>> {
    if let Some(db) = db_manager
        && let Err(code) = db.check_ready()
    {
        return super::text_response(http::StatusCode::SERVICE_UNAVAILABLE, &code);
    }

    let parsed = match parse_pdf_uri(uri_path, query) {
        Ok(p) => p,
        Err(err) => return super::text_response(http::StatusCode::BAD_REQUEST, &err.to_string()),
    };

    let parsed = match parsed {
        ParsedPdfUri::Cover { book_id } => {
            return handle_cover_request_with_db(engine, layout, db_manager, book_id);
        }
        ParsedPdfUri::Render(tile_uri) => tile_uri,
    };

    match engine.render_page_tile_png(
        parsed.book_id,
        parsed.page_index,
        parsed.scale_permille,
        parsed.tile,
    ) {
        Ok(png) => png_response(png, "private, max-age=300"),
        Err(err @ PdfError::InvalidTile { .. }) => {
            super::text_response(http::StatusCode::BAD_REQUEST, &err.to_string())
        }
        Err(
            err @ (PdfError::BookNotOpen(_)
            | PdfError::PageOutOfBounds { .. }
            | PdfError::FileNotFound(_)),
        ) => super::text_response(http::StatusCode::NOT_FOUND, &err.to_string()),
        Err(err) => super::text_response(http::StatusCode::INTERNAL_SERVER_ERROR, &err.to_string()),
    }
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn handle_ashpdf_request(
    engine: Arc<PdfEngine>,
    layout: &StorageLayout,
    uri_path: &str,
    query: Option<&str>,
) -> http::Response<Vec<u8>> {
    handle_ashpdf_request_with_db(engine, layout, None, uri_path, query)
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
        let tmp = tempfile::tempdir().unwrap();
        let layout = ash_storage::resolve_windows_data_root(tmp.path()).unwrap();
        let guard = acquire_test_pdf_engine();
        let engine = Arc::clone(&guard.engine);
        let r1 = handle_ashpdf_request(
            Arc::clone(&engine),
            &layout,
            "/render/../../secret/0",
            None,
        );
        assert_eq!(r1.status(), http::StatusCode::BAD_REQUEST);

        let r2 = handle_ashpdf_request(Arc::clone(&engine), &layout, "/render/not-a-uuid/0", None);
        assert_eq!(r2.status(), http::StatusCode::BAD_REQUEST);

        let r3 = handle_ashpdf_request(Arc::clone(&engine), &layout, "/cover/../../secret", None);
        assert_eq!(r3.status(), http::StatusCode::BAD_REQUEST);

        let r4 = handle_ashpdf_request(engine, &layout, "/cover/not-a-uuid", None);
        assert_eq!(r4.status(), http::StatusCode::BAD_REQUEST);
    }

    #[test]
    fn returns_404_for_unopened_book_and_out_of_bounds_page() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = ash_storage::resolve_windows_data_root(tmp.path()).unwrap();
        let guard = acquire_test_pdf_engine();
        let engine = Arc::clone(&guard.engine);
        let missing_id = Uuid::new_v4();
        let r1 = handle_ashpdf_request(
            Arc::clone(&engine),
            &layout,
            &format!("/render/{missing_id}/0"),
            Some("scale=1000"),
        );
        assert_eq!(r1.status(), http::StatusCode::NOT_FOUND);

        let r_cover = handle_ashpdf_request(
            Arc::clone(&engine),
            &layout,
            &format!("/cover/{missing_id}"),
            None,
        );
        assert_eq!(r_cover.status(), http::StatusCode::NOT_FOUND);

        let tmp_dir = std::env::temp_dir();
        let pdf_path = tmp_dir.join(format!("ash_proto_test_{}.pdf", Uuid::new_v4()));
        std::fs::write(&pdf_path, build_single_page_pdf("Anesthesia test")).unwrap();
        let open_id = Uuid::new_v4();
        engine.open_book(open_id, pdf_path.clone()).unwrap();

        let r2 = handle_ashpdf_request(
            Arc::clone(&engine),
            &layout,
            &format!("/render/{open_id}/999"),
            Some("scale=1000"),
        );
        assert_eq!(r2.status(), http::StatusCode::NOT_FOUND);

        let _ = engine.close_book(open_id);
        let _ = std::fs::remove_file(pdf_path);
    }

    #[test]
    fn returns_200_png_with_private_cache_control_header() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = ash_storage::resolve_windows_data_root(tmp.path()).unwrap();
        let guard = acquire_test_pdf_engine();
        let engine = Arc::clone(&guard.engine);
        let tmp_dir = std::env::temp_dir();
        let pdf_path = tmp_dir.join(format!("ash_proto_ok_{}.pdf", Uuid::new_v4()));
        std::fs::write(&pdf_path, build_single_page_pdf("Airway")).unwrap();
        let open_id = Uuid::new_v4();
        engine.open_book(open_id, pdf_path.clone()).unwrap();

        let resp = handle_ashpdf_request(
            Arc::clone(&engine),
            &layout,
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
                &ash_storage::resolve_windows_data_root(tempfile::tempdir().unwrap().path())
                    .unwrap(),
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
    fn renders_caches_and_serves_book_cover_png_at_ashpdf_cover_route() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = ash_storage::resolve_windows_data_root(tmp.path()).unwrap();
        let guard = acquire_test_pdf_engine();
        let engine = Arc::clone(&guard.engine);
        let book_id = Uuid::new_v4();
        let pdf_path = layout.library_books_dir.join(format!("{book_id}.pdf"));
        std::fs::write(&pdf_path, build_single_page_pdf("Miller Cover Page")).unwrap();

        let resp1 = handle_ashpdf_request(
            Arc::clone(&engine),
            &layout,
            &format!("/cover/{book_id}"),
            None,
        );
        assert_eq!(resp1.status(), http::StatusCode::OK);
        assert!(resp1.body().starts_with(b"\x89PNG\r\n\x1a\n"));
        assert_eq!(engine.memory_stats().open_doc_count, 0);

        let cover_file = layout.library_covers_dir.join(format!("{book_id}.png"));
        assert!(cover_file.is_file());

        // Second request still succeeds even after removing PDF because disk cache serves it
        std::fs::remove_file(&pdf_path).unwrap();
        let resp2 = handle_ashpdf_request(engine, &layout, &format!("/cover/{book_id}"), None);
        assert_eq!(resp2.status(), http::StatusCode::OK);
        assert_eq!(resp1.body(), resp2.body());
    }

    #[test]
    fn returns_200_png_for_quad_tile_endpoint() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = ash_storage::resolve_windows_data_root(tmp.path()).unwrap();
        let guard = acquire_test_pdf_engine();
        let engine = Arc::clone(&guard.engine);
        let tmp_dir = std::env::temp_dir();
        let pdf_path = tmp_dir.join(format!("ash_proto_quad_{}.pdf", Uuid::new_v4()));
        std::fs::write(&pdf_path, build_single_page_pdf("Quad tile render")).unwrap();
        let open_id = Uuid::new_v4();
        engine.open_book(open_id, pdf_path.clone()).unwrap();

        let full_resp = handle_ashpdf_request(
            Arc::clone(&engine),
            &layout,
            &format!("/render/{open_id}/0"),
            Some("scale=2000"),
        );
        assert_eq!(full_resp.status(), http::StatusCode::OK);

        let tile_resp = handle_ashpdf_request(
            Arc::clone(&engine),
            &layout,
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
