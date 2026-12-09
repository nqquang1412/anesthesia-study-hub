use ash_core::svg::{AshSvgRenderer, SvgError};
use ash_storage::StorageLayout;
use ash_storage::atomic::validate_sha256_hex;
use lru::LruCache;
use std::fs::{self, File};
use std::io::{ErrorKind, Read};
use std::path::Path;
use std::sync::Mutex;
use thiserror::Error;

pub const DEFAULT_MEDIA_CACHE_MAX_BYTES: usize = 32 * 1024 * 1024;
const MAX_SVG_READ_BYTES: usize = 256 * 1024;
const MAX_FLASHCARD_READ_BYTES: usize = 16 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum MediaAssetKind {
    Svg,
    Flashcard,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedMediaUri {
    pub kind: MediaAssetKind,
    pub sha256: String,
    pub scale_permille: u32,
}

#[derive(Debug, Error)]
pub enum ProtocolError {
    #[error("bad request: {0}")]
    BadRequest(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct MediaCacheKey {
    sha256: String,
    scale_permille: u32,
}

pub struct MediaTileCache {
    max_bytes: usize,
    current_bytes: usize,
    epoch: u64,
    entries: LruCache<MediaCacheKey, Vec<u8>>,
}

impl MediaTileCache {
    pub fn new(max_bytes: usize) -> Self {
        Self {
            max_bytes,
            current_bytes: 0,
            epoch: 0,
            entries: LruCache::unbounded(),
        }
    }

    pub fn epoch(&self) -> u64 {
        self.epoch
    }

    pub fn get(&mut self, sha256: &str, scale_permille: u32) -> Option<Vec<u8>> {
        let key = MediaCacheKey {
            sha256: sha256.to_owned(),
            scale_permille,
        };
        self.entries.get(&key).cloned()
    }

    pub fn insert(&mut self, sha256: String, scale_permille: u32, png_bytes: Vec<u8>) {
        let key = MediaCacheKey {
            sha256,
            scale_permille,
        };
        if let Some(prev) = self.entries.pop(&key) {
            self.current_bytes = self.current_bytes.saturating_sub(prev.len());
        }

        if self.max_bytes == 0 || png_bytes.len() > self.max_bytes {
            return;
        }

        while self.current_bytes.saturating_add(png_bytes.len()) > self.max_bytes {
            if let Some((_, evicted)) = self.entries.pop_lru() {
                self.current_bytes = self.current_bytes.saturating_sub(evicted.len());
            } else {
                break;
            }
        }

        self.current_bytes = self.current_bytes.saturating_add(png_bytes.len());
        self.entries.put(key, png_bytes);
    }

    pub fn insert_if_epoch(
        &mut self,
        sha256: String,
        scale_permille: u32,
        png_bytes: Vec<u8>,
        expected_epoch: u64,
    ) -> bool {
        if self.epoch != expected_epoch {
            return false;
        }
        self.insert(sha256, scale_permille, png_bytes);
        true
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.current_bytes = 0;
        self.epoch = self.epoch.wrapping_add(1);
    }

    pub fn stats(&self) -> (usize, usize) {
        (self.entries.len(), self.current_bytes)
    }
}

pub fn parse_media_uri(
    uri_path: &str,
    query: Option<&str>,
) -> Result<ParsedMediaUri, ProtocolError> {
    let trimmed = super::validate_safe_uri_path(uri_path).map_err(ProtocolError::BadRequest)?;
    let mut parts = trimmed.split('/');
    let route = parts.next();
    let sha_raw = parts.next();
    if parts.next().is_some() {
        return Err(ProtocolError::BadRequest(format!(
            "expected /svg/<sha256> or /flashcard/<sha256>, got {uri_path}"
        )));
    }

    let kind = match route {
        Some("svg") => MediaAssetKind::Svg,
        Some("flashcard") => MediaAssetKind::Flashcard,
        _ => {
            return Err(ProtocolError::BadRequest(format!(
                "expected /svg/<sha256> or /flashcard/<sha256>, got {uri_path}"
            )));
        }
    };

    let sha_str = sha_raw.ok_or_else(|| ProtocolError::BadRequest("missing sha256".into()))?;
    let sha256 = validate_sha256_hex(sha_str)
        .map_err(|_| ProtocolError::BadRequest(format!("invalid sha256: {sha_str}")))?;
    let scale_permille =
        super::parse_scale_permille(query).map_err(ProtocolError::BadRequest)?;

    Ok(ParsedMediaUri {
        kind,
        sha256,
        scale_permille,
    })
}

fn binary_media_response(content_type: &str, bytes: Vec<u8>) -> http::Response<Vec<u8>> {
    http::Response::builder()
        .status(http::StatusCode::OK)
        .header(http::header::CONTENT_TYPE, content_type)
        .header(http::header::CONTENT_LENGTH, bytes.len().to_string())
        .header(http::header::CACHE_CONTROL, "private, max-age=3600")
        .header(http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(bytes)
        .expect("media response builder must succeed")
}

fn read_regular_non_symlink_file(
    parent_dir: &Path,
    file_path: &Path,
    max_bytes: usize,
) -> Result<Option<Vec<u8>>, (http::StatusCode, String)> {
    match fs::symlink_metadata(parent_dir) {
        Ok(md) => {
            if super::is_symlink_or_reparse(&md) || !md.is_dir() {
                return Err((
                    http::StatusCode::FORBIDDEN,
                    "media directory must be a real non-symlink directory".into(),
                ));
            }
        }
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(err) => {
            return Err((
                http::StatusCode::INTERNAL_SERVER_ERROR,
                format!("inspect media directory failed: {err}"),
            ));
        }
    }

    match fs::symlink_metadata(file_path) {
        Ok(md) => {
            if super::is_symlink_or_reparse(&md) || !md.is_file() {
                return Err((
                    http::StatusCode::FORBIDDEN,
                    "symlink or non-regular media file rejected".into(),
                ));
            }
            if md.len() > max_bytes as u64 {
                return Err((
                    http::StatusCode::BAD_REQUEST,
                    "media file exceeds size limit".into(),
                ));
            }
        }
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(err) => {
            return Err((
                http::StatusCode::INTERNAL_SERVER_ERROR,
                format!("inspect media file failed: {err}"),
            ));
        }
    }

    let file = File::open(file_path).map_err(|err| {
        if err.kind() == ErrorKind::NotFound {
            (http::StatusCode::NOT_FOUND, "media asset not found".into())
        } else {
            (
                http::StatusCode::INTERNAL_SERVER_ERROR,
                format!("open media file failed: {err}"),
            )
        }
    })?;

    let handle_md = file.metadata().map_err(|err| {
        (
            http::StatusCode::INTERNAL_SERVER_ERROR,
            format!("read media file metadata failed: {err}"),
        )
    })?;
    if super::is_symlink_or_reparse(&handle_md) || !handle_md.is_file() {
        return Err((
            http::StatusCode::FORBIDDEN,
            "symlink or non-regular media file rejected".into(),
        ));
    }

    let mut bytes = Vec::with_capacity((handle_md.len() as usize).min(max_bytes));
    file.take((max_bytes + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|err| {
            (
                http::StatusCode::INTERNAL_SERVER_ERROR,
                format!("read media file failed: {err}"),
            )
        })?;
    if bytes.len() > max_bytes {
        return Err((
            http::StatusCode::BAD_REQUEST,
            "media file exceeds size limit".into(),
        ));
    }

    Ok(Some(bytes))
}

fn handle_svg_request(
    layout: &StorageLayout,
    renderer: &AshSvgRenderer,
    cache: &Mutex<MediaTileCache>,
    sha256: &str,
    scale_permille: u32,
) -> http::Response<Vec<u8>> {
    let observed_epoch = {
        let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(cached_png) = guard.get(sha256, scale_permille) {
            return binary_media_response("image/png", cached_png);
        }
        guard.epoch()
    };

    let svg_path = layout.media_svg_dir.join(format!("{sha256}.svg"));
    let svg_bytes = match read_regular_non_symlink_file(
        &layout.media_svg_dir,
        &svg_path,
        MAX_SVG_READ_BYTES,
    ) {
        Ok(Some(bytes)) => bytes,
        Ok(None) => {
            return super::text_response(http::StatusCode::NOT_FOUND, "svg asset not found");
        }
        Err((status, msg)) => return super::text_response(status, &msg),
    };

    let rendered = match renderer.render_svg_to_png(&svg_bytes, scale_permille) {
        Ok(r) => r,
        Err(
            err @ (SvgError::Validation(_) | SvgError::ParseFailed | SvgError::InvalidDimensions),
        ) => {
            return super::text_response(http::StatusCode::BAD_REQUEST, &err.to_string());
        }
        Err(err) => {
            return super::text_response(http::StatusCode::INTERNAL_SERVER_ERROR, &err.to_string());
        }
    };

    {
        let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert_if_epoch(
            sha256.to_owned(),
            scale_permille,
            rendered.png_bytes.clone(),
            observed_epoch,
        );
    }

    binary_media_response("image/png", rendered.png_bytes)
}

fn handle_flashcard_request(layout: &StorageLayout, sha256: &str) -> http::Response<Vec<u8>> {
    const FLASHCARD_VARIANTS: [(&str, &str); 3] = [
        ("png", "image/png"),
        ("jpg", "image/jpeg"),
        ("webp", "image/webp"),
    ];

    for (ext, mime) in FLASHCARD_VARIANTS {
        let candidate = layout.media_flashcards_dir.join(format!("{sha256}.{ext}"));
        match read_regular_non_symlink_file(
            &layout.media_flashcards_dir,
            &candidate,
            MAX_FLASHCARD_READ_BYTES,
        ) {
            Ok(Some(bytes)) => return binary_media_response(mime, bytes),
            Ok(None) => continue,
            Err((status, msg)) => return super::text_response(status, &msg),
        }
    }

    super::text_response(http::StatusCode::NOT_FOUND, "flashcard media asset not found")
}

pub fn handle_ashmedia_request(
    layout: &StorageLayout,
    renderer: &AshSvgRenderer,
    cache: &Mutex<MediaTileCache>,
    uri_path: &str,
    query: Option<&str>,
) -> http::Response<Vec<u8>> {
    let parsed = match parse_media_uri(uri_path, query) {
        Ok(p) => p,
        Err(err) => return super::text_response(http::StatusCode::BAD_REQUEST, &err.to_string()),
    };

    match parsed.kind {
        MediaAssetKind::Svg => {
            handle_svg_request(layout, renderer, cache, &parsed.sha256, parsed.scale_permille)
        }
        MediaAssetKind::Flashcard => handle_flashcard_request(layout, &parsed.sha256),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ash_core::qbank::canonical_json::sha256_bytes_hex;
    use ash_core::svg::AshSvgRenderer;
    use ash_storage::resolve_windows_data_root;
    use std::sync::Mutex;

    #[test]
    fn parses_valid_svg_and_flashcard_media_uris_and_clamps_scale() {
        let sha = "a".repeat(64);
        let parsed = parse_media_uri(&format!("/svg/{sha}"), Some("scale=1500")).unwrap();
        assert_eq!(
            parsed,
            ParsedMediaUri {
                kind: MediaAssetKind::Svg,
                sha256: sha.clone(),
                scale_permille: 1500,
            }
        );

        let high = parse_media_uri(&format!("/svg/{sha}"), Some("scale=9000")).unwrap();
        assert_eq!(high.scale_permille, 3000);

        let low = parse_media_uri(&format!("/svg/{sha}"), Some("scale=100")).unwrap();
        assert_eq!(low.scale_permille, 500);

        let flashcard = parse_media_uri(&format!("/flashcard/{sha}"), None).unwrap();
        assert_eq!(
            flashcard,
            ParsedMediaUri {
                kind: MediaAssetKind::Flashcard,
                sha256: sha,
                scale_permille: 1000,
            }
        );
    }

    #[test]
    fn rejects_bad_sha256_uppercase_and_path_traversal_with_400() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
        let cache = Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES));

        let r_trav = handle_ashmedia_request(&layout, &renderer, &cache, "/svg/../../secret", None);
        assert_eq!(r_trav.status(), http::StatusCode::BAD_REQUEST);

        let upper = "A".repeat(64);
        let r_upper = handle_ashmedia_request(
            &layout,
            &renderer,
            &cache,
            &format!("/svg/{upper}"),
            None,
        );
        assert_eq!(r_upper.status(), http::StatusCode::BAD_REQUEST);

        let r_bad = handle_ashmedia_request(&layout, &renderer, &cache, "/svg/not-a-hash", None);
        assert_eq!(r_bad.status(), http::StatusCode::BAD_REQUEST);
    }

    #[test]
    fn returns_404_for_missing_svg_asset() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
        let cache = Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES));

        let missing_sha = "b".repeat(64);
        let resp = handle_ashmedia_request(
            &layout,
            &renderer,
            &cache,
            &format!("/svg/{missing_sha}"),
            Some("scale=1500"),
        );
        assert_eq!(resp.status(), http::StatusCode::NOT_FOUND);
    }

    #[test]
    fn renders_stored_svg_in_process_and_returns_200_png_with_cache_header() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
        let cache = Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES));

        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80" viewBox="0 0 200 80" role="img" aria-label="SVG test">
  <rect x="0" y="0" width="200" height="80" fill="#0f2532"/>
  <text x="12" y="46" fill="#f1f5f9" font-family="Arial" font-size="18" font-weight="700">Đường thở</text>
</svg>"##
            .as_bytes();
        let sha = sha256_bytes_hex(svg);
        let svg_file = layout.media_svg_dir.join(format!("{sha}.svg"));
        std::fs::write(&svg_file, svg).unwrap();

        let resp1 = handle_ashmedia_request(
            &layout,
            &renderer,
            &cache,
            &format!("/svg/{sha}"),
            Some("scale=1500"),
        );
        assert_eq!(resp1.status(), http::StatusCode::OK);
        assert_eq!(
            resp1
                .headers()
                .get(http::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("image/png")
        );
        assert_eq!(
            resp1
                .headers()
                .get(http::header::CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("private, max-age=3600")
        );
        assert!(resp1.body().starts_with(b"\x89PNG\r\n\x1a\n"));

        let (entries, cached_bytes) = cache.lock().unwrap().stats();
        assert_eq!(entries, 1);
        assert_eq!(cached_bytes, resp1.body().len());

        // Remove disk file to prove the second request hits the in-memory LRU cache.
        std::fs::remove_file(&svg_file).unwrap();
        let resp2 = handle_ashmedia_request(
            &layout,
            &renderer,
            &cache,
            &format!("/svg/{sha}"),
            Some("scale=1500"),
        );
        assert_eq!(resp2.status(), http::StatusCode::OK);
        assert_eq!(resp2.body(), resp1.body());
    }

    #[test]
    fn evicts_lru_entries_above_max_bytes_and_clears_cleanly() {
        let mut cache = MediaTileCache::new(10);
        cache.insert("a".repeat(64), 1000, vec![1, 2, 3, 4, 5, 6]);
        cache.insert("b".repeat(64), 1000, vec![7, 8, 9, 10, 11, 12]);
        let (count, bytes) = cache.stats();
        assert_eq!(count, 1);
        assert_eq!(bytes, 6);
        assert!(cache.get(&"a".repeat(64), 1000).is_none());
        assert!(cache.get(&"b".repeat(64), 1000).is_some());

        cache.clear();
        assert_eq!(cache.stats(), (0, 0));
    }

    #[test]
    fn insert_if_epoch_drops_stale_epoch_and_accepts_current_epoch() {
        let mut cache = MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES);
        let stale_epoch = cache.epoch();
        cache.clear();
        let current_epoch = cache.epoch();
        assert_ne!(stale_epoch, current_epoch);

        let sha = "e".repeat(64);
        assert!(!cache.insert_if_epoch(sha.clone(), 1000, vec![1, 2, 3], stale_epoch));
        assert!(cache.get(&sha, 1000).is_none());
        assert_eq!(cache.stats(), (0, 0));

        assert!(cache.insert_if_epoch(sha.clone(), 1000, vec![4, 5, 6], current_epoch));
        assert_eq!(cache.get(&sha, 1000), Some(vec![4, 5, 6]));
        assert_eq!(cache.stats(), (1, 3));
    }

    #[test]
    fn serves_flashcard_media_from_media_flashcards_dir() {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
        let cache = Mutex::new(MediaTileCache::new(DEFAULT_MEDIA_CACHE_MAX_BYTES));

        let sha = "c".repeat(64);
        let payload = b"\x89PNG\r\n\x1a\nFLASHCARD".to_vec();
        std::fs::write(layout.media_flashcards_dir.join(format!("{sha}.png")), &payload).unwrap();

        let resp = handle_ashmedia_request(&layout, &renderer, &cache, &format!("/flashcard/{sha}"), None);
        assert_eq!(resp.status(), http::StatusCode::OK);
        assert_eq!(
            resp.headers()
                .get(http::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("image/png")
        );
        assert_eq!(resp.body(), &payload);
    }
}
