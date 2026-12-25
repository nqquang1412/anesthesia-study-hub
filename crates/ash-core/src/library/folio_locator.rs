use crate::db::fts::fold_vietnamese_search_text;
use crate::knowledge::term_index::is_valid_roman_numeral;
use crate::library::pdf_engine::{PdfError, PdfTocItem};
use pdfium_render::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::Path;

pub const FOLIO_CACHE_FILE: &str = "pdf_folio_cache.json";
const FOLIO_CACHE_VERSION: u32 = 1;
const MAX_PERSISTED_BOOKS: usize = 32;
const MAX_PERSISTED_ANCHORS: usize = 512;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct PrintedPageKey {
    pub base: u32,
    pub sub: u32,
}

impl PrintedPageKey {
    pub const fn arabic(base: u32) -> Self {
        Self { base, sub: 0 }
    }

    pub const fn electronic(base: u32, sub: u32) -> Self {
        Self { base, sub }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParsedPrintedTarget {
    Numeric(PrintedPageKey),
    Roman(u32),
    Other(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ResolvedPdfPage {
    pub page_index: u32,
    pub approximate: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum MarginZone {
    TopOuter,
    TopCenter,
    BottomOuter,
    BottomCenter,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
enum FolioSlot {
    OuterCorners,
    BottomCenter,
    TopCenter,
}

#[derive(Debug, Clone)]
struct MarginCandidate {
    token: ParsedPrintedTarget,
    zone: MarginZone,
    y_norm: f32,
}

#[derive(Debug, Clone, Default)]
pub struct BookFolioCache {
    pub page_labels_loaded: bool,
    pub page_labels: Vec<Option<String>>,
    pub has_any_pdf_labels: bool,
    profile_initialized: bool,
    slot: Option<FolioSlot>,
    anchors: BTreeMap<u32, PrintedPageKey>,
    unnumbered_pages: HashSet<u32>,
    roman_cache: HashMap<u32, Option<u32>>,
    roman_scanned_up_to: Option<u32>,
    toc_loaded: bool,
    toc_chapters: HashMap<String, u32>,
    dirty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PersistedBookEntry {
    book_id: String,
    file_sha256: String,
    page_count: u32,
    has_any_pdf_labels: bool,
    profile_initialized: bool,
    slot: Option<FolioSlot>,
    anchors: Vec<(u32, PrintedPageKey)>,
    roman_cache: Vec<(u32, u32)>,
    toc_loaded: bool,
    toc_chapters: Vec<(String, u32)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PersistedFolioCacheFile {
    version: u32,
    books: Vec<PersistedBookEntry>,
}

impl BookFolioCache {
    pub fn load_persisted(
        cache_path: &Path,
        book_id: &str,
        file_sha256: &str,
        page_count: Option<u32>,
    ) -> Option<Self> {
        let md = fs::symlink_metadata(cache_path).ok()?;
        if !md.is_file() || md.file_type().is_symlink() || md.len() > 2 * 1024 * 1024 {
            return None;
        }
        let raw = fs::read(cache_path).ok()?;
        let parsed: PersistedFolioCacheFile = serde_json::from_slice(&raw).ok()?;
        if parsed.version != FOLIO_CACHE_VERSION {
            return None;
        }
        let entry = parsed.books.into_iter().find(|e| {
            e.book_id == book_id
                && e.file_sha256.eq_ignore_ascii_case(file_sha256)
                && page_count.is_none_or(|pc| e.page_count == pc)
        })?;
        // Only reuse persisted entry when it has no PDF /PageLabels (if PDF has /PageLabels we
        // still load them from PDFium cleanly) and has valid profile or TOC.
        if entry.has_any_pdf_labels {
            return None;
        }
        let mut anchors = BTreeMap::new();
        for (idx, k) in entry.anchors {
            anchors.insert(idx, k);
        }
        let mut roman_cache = HashMap::new();
        for (val, idx) in entry.roman_cache {
            roman_cache.insert(val, Some(idx));
        }
        let mut toc_chapters = HashMap::new();
        for (k, idx) in entry.toc_chapters {
            toc_chapters.insert(k, idx);
        }
        Some(Self {
            page_labels_loaded: true,
            page_labels: Vec::new(),
            has_any_pdf_labels: false,
            profile_initialized: entry.profile_initialized,
            slot: entry.slot,
            anchors,
            unnumbered_pages: HashSet::new(),
            roman_cache,
            roman_scanned_up_to: None,
            toc_loaded: entry.toc_loaded,
            toc_chapters,
            dirty: false,
        })
    }

    pub fn save_persisted(
        &mut self,
        cache_path: &Path,
        book_id: &str,
        file_sha256: &str,
        page_count: u32,
    ) {
        if !self.dirty || self.has_any_pdf_labels || file_sha256.trim().is_empty() {
            return;
        }
        let mut existing_books = fs::symlink_metadata(cache_path)
            .ok()
            .filter(|md| md.is_file() && !md.file_type().is_symlink() && md.len() <= 2 * 1024 * 1024)
            .and_then(|_| fs::read(cache_path).ok())
            .and_then(|bytes| serde_json::from_slice::<PersistedFolioCacheFile>(&bytes).ok())
            .filter(|f| f.version == FOLIO_CACHE_VERSION)
            .map(|f| f.books)
            .unwrap_or_default();

        existing_books.retain(|e| e.book_id != book_id);

        // Downsample anchors evenly if over MAX_PERSISTED_ANCHORS
        let anchors: Vec<(u32, PrintedPageKey)> = if self.anchors.len() <= MAX_PERSISTED_ANCHORS {
            self.anchors.iter().map(|(&i, &k)| (i, k)).collect()
        } else {
            let all: Vec<(u32, PrintedPageKey)> =
                self.anchors.iter().map(|(&i, &k)| (i, k)).collect();
            let step = (all.len() / MAX_PERSISTED_ANCHORS).max(1);
            let mut kept: Vec<(u32, PrintedPageKey)> = all.iter().step_by(step).copied().collect();
            if let Some(&last) = all.last()
                && kept.last().copied() != Some(last)
            {
                kept.push(last);
            }
            kept
        };

        let roman_cache: Vec<(u32, u32)> = self
            .roman_cache
            .iter()
            .filter_map(|(&v, &opt)| opt.map(|idx| (v, idx)))
            .collect();
        let toc_chapters: Vec<(String, u32)> = self
            .toc_chapters
            .iter()
            .map(|(k, &v)| (k.clone(), v))
            .collect();

        existing_books.push(PersistedBookEntry {
            book_id: book_id.to_string(),
            file_sha256: file_sha256.to_string(),
            page_count,
            has_any_pdf_labels: false,
            profile_initialized: self.profile_initialized,
            slot: self.slot,
            anchors,
            roman_cache,
            toc_loaded: self.toc_loaded,
            toc_chapters,
        });
        if existing_books.len() > MAX_PERSISTED_BOOKS {
            let drop_count = existing_books.len() - MAX_PERSISTED_BOOKS;
            existing_books.drain(0..drop_count);
        }

        let payload = PersistedFolioCacheFile {
            version: FOLIO_CACHE_VERSION,
            books: existing_books,
        };
        if let Ok(bytes) = serde_json::to_vec(&payload)
            && ash_storage::atomic::atomic_write_bytes(cache_path, &bytes).is_ok()
        {
            self.dirty = false;
        }
    }
    pub fn lookup_cached_exact(
        &self,
        printed_label: Option<&str>,
        chapter_hint: Option<&str>,
    ) -> Option<ResolvedPdfPage> {
        if let Some(raw) = printed_label.map(str::trim).filter(|s| !s.is_empty()) {
            if self.page_labels_loaded && self.has_any_pdf_labels {
                if let Some(idx) = self
                    .page_labels
                    .iter()
                    .position(|l| l.as_deref() == Some(raw))
                {
                    return Some(ResolvedPdfPage {
                        page_index: idx as u32,
                        approximate: false,
                    });
                }
                if let Some(idx) = self.page_labels.iter().position(|l| {
                    l.as_deref()
                        .is_some_and(|s| s.eq_ignore_ascii_case(raw))
                }) {
                    return Some(ResolvedPdfPage {
                        page_index: idx as u32,
                        approximate: false,
                    });
                }
            }
            if self.profile_initialized && self.slot.is_some() {
                match parse_printed_target(raw) {
                    ParsedPrintedTarget::Numeric(target) => {
                        if let Some((&idx, _)) = self.anchors.iter().find(|(_, k)| **k == target) {
                            return Some(ResolvedPdfPage {
                                page_index: idx,
                                approximate: false,
                            });
                        }
                    }
                    ParsedPrintedTarget::Roman(val) => {
                        if let Some(&Some(idx)) = self.roman_cache.get(&val) {
                            return Some(ResolvedPdfPage {
                                page_index: idx,
                                approximate: false,
                            });
                        }
                    }
                    ParsedPrintedTarget::Other(_) => {}
                }
            }
            return None;
        }

        if let Some(ch) = chapter_hint.map(str::trim).filter(|s| !s.is_empty())
            && self.toc_loaded
            && let Some(idx) = lookup_chapter_in_map(&self.toc_chapters, ch)
        {
            return Some(ResolvedPdfPage {
                page_index: idx,
                approximate: false,
            });
        }
        None
    }
}

pub fn parse_roman_value(s: &str) -> Option<u32> {
    let lower = s.trim().to_ascii_lowercase();
    if lower.is_empty() || !is_valid_roman_numeral(&lower) {
        return None;
    }
    let val_of = |b: u8| -> u32 {
        match b {
            b'i' => 1,
            b'v' => 5,
            b'x' => 10,
            b'l' => 50,
            b'c' => 100,
            b'd' => 500,
            b'm' => 1000,
            _ => 0,
        }
    };
    let bytes = lower.as_bytes();
    let mut total = 0u32;
    let mut i = 0usize;
    while i < bytes.len() {
        let cur = val_of(bytes[i]);
        let next = bytes.get(i + 1).copied().map(val_of).unwrap_or(0);
        if cur < next {
            total += next - cur;
            i += 2;
        } else {
            total += cur;
            i += 1;
        }
    }
    (total >= 1).then_some(total)
}

pub fn parse_printed_key(raw: &str) -> Option<PrintedPageKey> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 12 {
        return None;
    }
    if let Some((left, right)) = trimmed.split_once('.') {
        if left.is_empty()
            || left.len() > 5
            || !left.bytes().all(|b| b.is_ascii_digit())
            || right.len() < 2
            || right.len() > 5
            || !right.as_bytes()[0].eq_ignore_ascii_case(&b'e')
            || !right[1..].bytes().all(|b| b.is_ascii_digit())
        {
            return None;
        }
        let base = left.parse::<u32>().ok().filter(|&n| n >= 1)?;
        let sub = right[1..].parse::<u32>().ok().filter(|&n| n >= 1)?;
        return Some(PrintedPageKey::electronic(base, sub));
    }
    if trimmed.len() <= 5 && trimmed.bytes().all(|b| b.is_ascii_digit()) {
        let base = trimmed.parse::<u32>().ok().filter(|&n| n >= 1)?;
        return Some(PrintedPageKey::arabic(base));
    }
    None
}

pub fn parse_printed_target(raw: &str) -> ParsedPrintedTarget {
    let trimmed = raw.trim();
    if let Some(key) = parse_printed_key(trimmed) {
        return ParsedPrintedTarget::Numeric(key);
    }
    if let Some(roman) = parse_roman_value(trimmed) {
        return ParsedPrintedTarget::Roman(roman);
    }
    ParsedPrintedTarget::Other(trimmed.to_string())
}

fn trim_token_punctuation(raw: &str) -> &str {
    raw.trim_matches(|c: char| {
        matches!(
            c,
            '.' | ',' | ';' | ':' | '(' | ')' | '[' | ']' | '|' | '-' | '–' | '—' | '/'
        )
    })
}

fn is_candidate_token(raw: &str) -> Option<ParsedPrintedTarget> {
    let cleaned = trim_token_punctuation(raw);
    if cleaned.is_empty() || cleaned.len() > 10 {
        return None;
    }
    if let Some(key) = parse_printed_key(cleaned) {
        return Some(ParsedPrintedTarget::Numeric(key));
    }
    if cleaned.len() <= 8
        && cleaned.bytes().all(|b| b.is_ascii_alphabetic())
        && let Some(roman) = parse_roman_value(cleaned)
    {
        // Reject unlikely large Roman numerals like "MD", "MI", "DI", "CI", "CD", "CL", "ML", "LI", "VD"
        // (common medical abbreviations: MD, MI, CD, mL, IV, etc.) unless lowercase or small front-matter <= 100.
        let is_lower = cleaned.bytes().all(|b| b.is_ascii_lowercase());
        if roman <= 100 && (is_lower || roman <= 30) {
            return Some(ParsedPrintedTarget::Roman(roman));
        }
    }
    None
}

#[derive(Clone, Copy)]
struct PageCropBox {
    left: f32,
    bottom: f32,
    width: f32,
    height: f32,
    use_device_transform: bool,
}

fn char_norm_rect(
    page: &PdfPage<'_>,
    ch: &PdfPageTextChar<'_>,
    crop: PageCropBox,
    norm_config: &PdfRenderConfig,
) -> Option<(f32, f32, f32, f32)> {
    let bounds = ch
        .loose_bounds()
        .or_else(|_| ch.tight_bounds())
        .ok()
        .filter(|b| b.right().value > b.left().value && b.top().value > b.bottom().value)?;

    if !crop.use_device_transform {
        let xl = ((bounds.left().value - crop.left) / crop.width).clamp(0.0, 1.0);
        let xr = ((bounds.right().value - crop.left) / crop.width).clamp(xl, 1.0);
        let yt = (1.0 - (bounds.top().value - crop.bottom) / crop.height).clamp(0.0, 1.0);
        let yb = (1.0 - (bounds.bottom().value - crop.bottom) / crop.height).clamp(yt, 1.0);
        return Some((xl, yt, xr, yb));
    }

    const SCALE: f32 = 10_000.0;
    let corners = [
        (bounds.left(), bounds.bottom()),
        (bounds.left(), bounds.top()),
        (bounds.right(), bounds.bottom()),
        (bounds.right(), bounds.top()),
    ];
    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    for (cx, cy) in corners {
        let (px, py) = page.points_to_pixels(cx, cy, norm_config).ok()?;
        let nx = (px as f32 / SCALE).clamp(0.0, 1.0);
        let ny = (py as f32 / SCALE).clamp(0.0, 1.0);
        min_x = min_x.min(nx);
        min_y = min_y.min(ny);
        max_x = max_x.max(nx);
        max_y = max_y.max(ny);
    }
    if !min_x.is_finite() || !min_y.is_finite() {
        return None;
    }
    Some((min_x, min_y, max_x.max(min_x), max_y.max(min_y)))
}

fn classify_margin_zone(cx: f32, yt: f32, yb: f32) -> Option<(MarginZone, f32)> {
    const TOP_MIN: f32 = 0.002;
    const TOP_MAX: f32 = 0.088;
    const BOT_MIN: f32 = 0.912;
    const BOT_MAX: f32 = 0.998;

    let is_top = (TOP_MIN..=TOP_MAX).contains(&yt);
    let is_bot = (BOT_MIN..=BOT_MAX).contains(&yb);
    if !is_top && !is_bot {
        return None;
    }

    let is_outer = cx <= 0.165 || cx >= 0.835;
    let is_center = (0.36..=0.64).contains(&cx);
    if !is_outer && !is_center {
        return None;
    }

    if is_top {
        let zone = if is_outer {
            MarginZone::TopOuter
        } else {
            MarginZone::TopCenter
        };
        Some((zone, yt))
    } else {
        let zone = if is_outer {
            MarginZone::BottomOuter
        } else {
            MarginZone::BottomCenter
        };
        Some((zone, yb))
    }
}

fn extract_margin_candidates(
    doc: &PdfDocument<'_>,
    page_index: u32,
) -> Result<Vec<MarginCandidate>, PdfError> {
    let page_count = doc.pages().len() as u32;
    let idx = PdfPageIndex::try_from(page_index).map_err(|_| PdfError::PageOutOfBounds {
        page_index,
        page_count,
    })?;
    let page = doc
        .pages()
        .get(idx)
        .map_err(|e| PdfError::RenderFailed(format!("load page {page_index}: {e}")))?;

    let width_pt = page.width().value.max(1.0);
    let height_pt = page.height().value.max(1.0);
    let crop = page
        .boundaries()
        .crop()
        .or_else(|_| page.boundaries().media())
        .map(|b| b.bounds);
    let (crop_left, crop_bottom, crop_w, crop_h) = match crop {
        Ok(r) if r.right().value > r.left().value && r.top().value > r.bottom().value => (
            r.left().value,
            r.bottom().value,
            (r.right().value - r.left().value).max(1.0),
            (r.top().value - r.bottom().value).max(1.0),
        ),
        _ => (0.0, 0.0, width_pt, height_pt),
    };
    let rotated = !matches!(page.rotation(), Ok(PdfPageRenderRotation::None));
    let shifted = crop_left.abs() > 0.5 || crop_bottom.abs() > 0.5;
    let crop_box = PageCropBox {
        left: crop_left,
        bottom: crop_bottom,
        width: crop_w,
        height: crop_h,
        use_device_transform: rotated || shifted,
    };
    let norm_config = PdfRenderConfig::new().set_fixed_size(10_000, 10_000);

    let text_page = page
        .text()
        .map_err(|e| PdfError::RenderFailed(format!("text page {page_index}: {e}")))?;
    let chars = text_page.chars();
    let total_chars = chars.len();
    if total_chars == 0 {
        return Ok(Vec::new());
    }

    // Fast pass over unicode characters: group non-whitespace runs without calling FFI bounds
    // on ordinary body words, and only inspect bounding boxes for candidate numeric/Roman runs
    // (or runs that start/end with digits glued without spaces).
    let mut raw_cands: Vec<MarginCandidate> = Vec::new();
    let mut run_text = String::new();
    let mut run_indices: Vec<usize> = Vec::new();

    let flush_run = |run_text: &mut String,
                     run_indices: &mut Vec<usize>,
                     raw_cands: &mut Vec<MarginCandidate>| {
        if run_text.is_empty() {
            return;
        }
        // Fast path: whole whitespace-delimited run is a page-number candidate.
        if let Some(parsed) = is_candidate_token(run_text) {
            let first_i = run_indices[0];
            let last_i = *run_indices.last().unwrap();
            let first_box = chars.get(first_i).ok().and_then(|c| {
                char_norm_rect(&page, &c, crop_box, &norm_config)
            });
            let last_box = if last_i == first_i {
                first_box
            } else {
                chars
                    .get(last_i)
                    .ok()
                    .and_then(|c| char_norm_rect(&page, &c, crop_box, &norm_config))
            };
            if let (Some((xl0, yt0, xr0, yb0)), Some((xl1, yt1, xr1, yb1))) = (first_box, last_box)
            {
                let same_line = (yt0 - yt1).abs() <= 0.02;
                let span_w = xr1.max(xr0) - xl0.min(xl1);
                if same_line && span_w <= 0.16 {
                    let cx = (xl0.min(xl1) + xr0.max(xr1)) * 0.5;
                    let yt = yt0.min(yt1);
                    let yb = yb0.max(yb1);
                    if let Some((zone, y_norm)) = classify_margin_zone(cx, yt, yb) {
                        raw_cands.push(MarginCandidate {
                            token: parsed,
                            zone,
                            y_norm,
                        });
                    }
                }
            }
        } else if run_text.len() <= 48
            && (run_text.as_bytes()[0].is_ascii_digit()
                || run_text.as_bytes()[run_text.len() - 1].is_ascii_digit())
        {
            // Rare fallback: PDF stream omitted a space between folio and adjacent running header.
            // Split this short run by visual gap > 0.022 or line change.
            let mut sub_text = String::new();
            let mut sub_box: Option<(f32, f32, f32, f32)> = None;
            let mut sub_runs: Vec<(String, (f32, f32, f32, f32))> = Vec::new();
            for (&ci, ch) in run_indices.iter().zip(run_text.chars()) {
                let Some(cb) = chars
                    .get(ci)
                    .ok()
                    .and_then(|c| char_norm_rect(&page, &c, crop_box, &norm_config))
                else {
                    continue;
                };
                if let Some((xl, yt, xr, yb)) = sub_box {
                    let same_line = (cb.1 - yt).abs() <= 0.015;
                    let close_x = cb.0 >= xl - 0.02 && (cb.0 - xr) <= 0.022;
                    if same_line && close_x {
                        sub_text.push(ch);
                        sub_box = Some((xl.min(cb.0), yt.min(cb.1), xr.max(cb.2), yb.max(cb.3)));
                    } else {
                        sub_runs.push((std::mem::take(&mut sub_text), (xl, yt, xr, yb)));
                        sub_text.push(ch);
                        sub_box = Some(cb);
                    }
                } else {
                    sub_text.push(ch);
                    sub_box = Some(cb);
                }
            }
            if let Some(bx) = sub_box
                && !sub_text.is_empty()
            {
                sub_runs.push((sub_text, bx));
            }
            if sub_runs.len() >= 2 {
                for (st, (xl, yt, xr, yb)) in sub_runs {
                    if let Some(parsed) = is_candidate_token(&st) {
                        let cx = (xl + xr) * 0.5;
                        if let Some((zone, y_norm)) = classify_margin_zone(cx, yt, yb) {
                            raw_cands.push(MarginCandidate {
                                token: parsed,
                                zone,
                                y_norm,
                            });
                        }
                    }
                }
            }
        }
        run_text.clear();
        run_indices.clear();
    };

    for (i, ch) in chars.iter().enumerate() {
        let Some(c) = ch.unicode_char() else {
            flush_run(&mut run_text, &mut run_indices, &mut raw_cands);
            continue;
        };
        if c == '\0' || c.is_whitespace() || c.is_control() {
            flush_run(&mut run_text, &mut run_indices, &mut raw_cands);
            continue;
        }
        run_text.push(c);
        run_indices.push(i);
    }
    flush_run(&mut run_text, &mut run_indices, &mut raw_cands);

    // Keep only candidates on the outermost visual line in each band (topmost in top band,
    // bottommost in bottom band) to avoid body/table/chapter-banner numbers creeping into margins.
    let top_min_y = raw_cands
        .iter()
        .filter(|c| matches!(c.zone, MarginZone::TopOuter | MarginZone::TopCenter))
        .map(|c| c.y_norm)
        .fold(f32::INFINITY, f32::min);
    let bot_max_y = raw_cands
        .iter()
        .filter(|c| matches!(c.zone, MarginZone::BottomOuter | MarginZone::BottomCenter))
        .map(|c| c.y_norm)
        .fold(f32::NEG_INFINITY, f32::max);

    raw_cands.retain(|c| match c.zone {
        MarginZone::TopOuter | MarginZone::TopCenter => c.y_norm <= top_min_y + 0.018,
        MarginZone::BottomOuter | MarginZone::BottomCenter => c.y_norm >= bot_max_y - 0.018,
    });

    Ok(raw_cands)
}

fn candidates_for_slot(cands: &[MarginCandidate], slot: FolioSlot) -> Vec<PrintedPageKey> {
    let mut out = Vec::new();
    let mut push_zone = |zone: MarginZone| {
        for c in cands {
            if c.zone == zone
                && let ParsedPrintedTarget::Numeric(k) = c.token
                && !out.contains(&k)
            {
                out.push(k);
            }
        }
    };
    match slot {
        FolioSlot::OuterCorners => {
            push_zone(MarginZone::TopOuter);
            push_zone(MarginZone::BottomOuter);
        }
        FolioSlot::BottomCenter => push_zone(MarginZone::BottomCenter),
        FolioSlot::TopCenter => push_zone(MarginZone::TopCenter),
    }
    out
}

fn is_valid_anchor_step(
    prev_idx: u32,
    prev_key: PrintedPageKey,
    next_idx: u32,
    next_key: PrintedPageKey,
) -> bool {
    if next_idx <= prev_idx || next_key <= prev_key {
        return false;
    }
    let d_idx = next_idx - prev_idx;
    let d_base = next_key.base.saturating_sub(prev_key.base);
    // Reject steep jumps (TOC page-number columns, years like 2024) while allowing occasional
    // skipped blank pages in real textbooks.
    let max_d_base = d_idx.saturating_add((d_idx / 4).max(3));
    if d_base > max_d_base {
        return false;
    }
    // Reject constant/stalled numbers over long spans unless advancing through electronic subpages.
    if d_base == 0 && d_idx > 25 && next_key.sub == prev_key.sub {
        return false;
    }
    true
}

fn longest_monotonic_chain(
    samples: &[(u32, Vec<PrintedPageKey>)],
) -> Vec<(u32, PrintedPageKey)> {
    let mut nodes: Vec<(u32, PrintedPageKey)> = Vec::new();
    for (idx, keys) in samples {
        for &k in keys {
            nodes.push((*idx, k));
        }
    }
    if nodes.is_empty() {
        return Vec::new();
    }

    let n = nodes.len();
    // (chain_len, distinct_bases, negative_drift_penalty)
    let mut dp: Vec<(usize, u32, i64)> = vec![(1, 1, 0); n];
    let mut prev: Vec<Option<usize>> = vec![None; n];

    for i in 0..n {
        let (idx_i, key_i) = nodes[i];
        for j in 0..i {
            let (idx_j, key_j) = nodes[j];
            if !is_valid_anchor_step(idx_j, key_j, idx_i, key_i) {
                continue;
            }
            let d_idx = i64::from(idx_i - idx_j);
            let d_base = i64::from(key_i.base - key_j.base);
            // Prefer slope close to 1.0 (or <= 1.0 when .e pages exist).
            let penalty = (d_idx - d_base).abs();
            let cand_len = dp[j].0 + 1;
            let cand_bases = dp[j].1 + u32::from(key_i.base != key_j.base);
            let cand_score = (cand_len, cand_bases, dp[j].2 - penalty);
            if cand_score > dp[i] {
                dp[i] = cand_score;
                prev[i] = Some(j);
            }
        }
    }

    let best_end = (0..n).max_by_key(|&i| dp[i]).unwrap();
    let mut chain = Vec::new();
    let mut cur = Some(best_end);
    while let Some(i) = cur {
        chain.push(nodes[i]);
        cur = prev[i];
    }
    chain.reverse();
    chain
}

fn build_sample_indices(page_count: u32) -> Vec<u32> {
    if page_count == 0 {
        return Vec::new();
    }
    if page_count <= 24 {
        return (0..page_count).collect();
    }
    let target_samples = 12u32;
    let mut indices = Vec::with_capacity(target_samples as usize + 2);
    for s in 0..target_samples {
        let idx = ((u64::from(s) * u64::from(page_count - 1)) / u64::from(target_samples - 1))
            as u32;
        if indices.last().copied() != Some(idx) {
            indices.push(idx);
        }
    }
    let second_last = page_count.saturating_sub(2);
    if !indices.contains(&second_last) {
        indices.push(second_last);
    }
    indices.sort_unstable();
    indices.dedup();
    indices
}

fn ensure_profile_initialized(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
) -> Result<(), PdfError> {
    if cache.profile_initialized {
        return Ok(());
    }
    cache.profile_initialized = true;

    let page_count = doc.pages().len() as u32;
    if page_count == 0 {
        return Ok(());
    }

    let sample_indices = build_sample_indices(page_count);
    let mut raw_samples: Vec<(u32, Vec<MarginCandidate>)> =
        Vec::with_capacity(sample_indices.len());
    for &idx in &sample_indices {
        let cands = extract_margin_candidates(doc, idx)?;
        raw_samples.push((idx, cands));
    }

    let slots = [
        FolioSlot::OuterCorners,
        FolioSlot::BottomCenter,
        FolioSlot::TopCenter,
    ];

    let min_chain_len = if page_count <= 12 { 2 } else { 3 };
    let mut best_slot: Option<(FolioSlot, Vec<(u32, PrintedPageKey)>)> = None;

    for slot in slots {
        let slot_samples: Vec<(u32, Vec<PrintedPageKey>)> = raw_samples
            .iter()
            .map(|(idx, cands)| (*idx, candidates_for_slot(cands, slot)))
            .collect();
        let chain = longest_monotonic_chain(&slot_samples);
        let distinct_bases: HashSet<u32> = chain.iter().map(|(_, k)| k.base).collect();
        if chain.len() < min_chain_len || distinct_bases.len() < 2 {
            continue;
        }
        let replace = match &best_slot {
            None => true,
            Some((_, prev_chain)) => chain.len() > prev_chain.len(),
        };
        if replace {
            best_slot = Some((slot, chain));
        }
    }

    if let Some((slot, chain)) = best_slot {
        cache.slot = Some(slot);
        for (idx, key) in chain {
            cache.anchors.insert(idx, key);
        }
        cache.dirty = true;
    }

    Ok(())
}

fn pick_consistent_candidate(
    cands: &[PrintedPageKey],
    lo: Option<(u32, PrintedPageKey)>,
    hi: Option<(u32, PrintedPageKey)>,
    idx: u32,
) -> Option<PrintedPageKey> {
    let mut valid: Vec<PrintedPageKey> = cands
        .iter()
        .copied()
        .filter(|&k| {
            let lo_ok = lo.is_none_or(|(li, lk)| is_valid_anchor_step(li, lk, idx, k));
            let hi_ok = hi.is_none_or(|(hi_i, hi_k)| is_valid_anchor_step(idx, k, hi_i, hi_k));
            lo_ok && hi_ok
        })
        .collect();
    if valid.is_empty() {
        return None;
    }
    if valid.len() == 1 {
        return Some(valid[0]);
    }
    // Disambiguate dual numbers (e.g., book page vs chapter-local page) by closest expected slope.
    let expected_base = match (lo, hi) {
        (Some((li, lk)), Some((hi_i, hi_k))) if hi_i > li => {
            let num = u64::from(idx - li) * u64::from(hi_k.base.saturating_sub(lk.base));
            lk.base + (num / u64::from(hi_i - li)) as u32
        }
        (Some((li, lk)), None) => lk.base.saturating_add(idx - li),
        (None, Some((hi_i, hi_k))) => hi_k.base.saturating_sub(hi_i - idx),
        _ => 0,
    };
    valid.sort_by_key(|k| (k.base.abs_diff(expected_base), std::cmp::Reverse(k.base)));
    Some(valid[0])
}

fn probe_page_anchor(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
    slot: FolioSlot,
    idx: u32,
) -> Result<Option<PrintedPageKey>, PdfError> {
    if let Some(&cached) = cache.anchors.get(&idx) {
        return Ok(Some(cached));
    }
    if cache.unnumbered_pages.contains(&idx) {
        return Ok(None);
    }

    let cands = extract_margin_candidates(doc, idx)?;
    let slot_keys = candidates_for_slot(&cands, slot);
    let lo = cache
        .anchors
        .range(..idx)
        .next_back()
        .map(|(&i, &k)| (i, k));
    let hi = cache
        .anchors
        .range((idx + 1)..)
        .next()
        .map(|(&i, &k)| (i, k));

    if let Some(chosen) = pick_consistent_candidate(&slot_keys, lo, hi, idx) {
        cache.anchors.insert(idx, chosen);
        cache.dirty = true;
        Ok(Some(chosen))
    } else {
        if slot_keys.is_empty() {
            cache.unnumbered_pages.insert(idx);
        }
        Ok(None)
    }
}

fn check_deterministic_unnumbered_gap(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
    slot: FolioSlot,
    lo: (u32, PrintedPageKey),
    hi: (u32, PrintedPageKey),
    target: PrintedPageKey,
) -> Result<Option<ResolvedPdfPage>, PdfError> {
    let (lo_idx, lo_key) = lo;
    let (hi_idx, hi_key) = hi;
    if target.sub != 0 || target.base <= lo_key.base || target.base >= hi_key.base {
        return Ok(None);
    }
    let gap_pages = hi_idx.saturating_sub(lo_idx).saturating_sub(1);
    if gap_pages == 0 || gap_pages > 4 {
        return Ok(None);
    }

    // Verify every intermediate page in (lo_idx, hi_idx) is genuinely unnumbered (not a hidden numbered page).
    for idx in (lo_idx + 1)..hi_idx {
        if let Some(found) = probe_page_anchor(doc, cache, slot, idx)? {
            if found == target {
                return Ok(Some(ResolvedPdfPage {
                    page_index: idx,
                    approximate: false,
                }));
            }
            return Ok(None);
        }
    }

    let missing_nums = hi_key.base.saturating_sub(lo_key.base).saturating_sub(1);
    if gap_pages == missing_nums {
        let exact_idx = lo_idx + (target.base - lo_key.base);
        return Ok(Some(ResolvedPdfPage {
            page_index: exact_idx,
            approximate: false,
        }));
    }

    Ok(None)
}

fn locate_numeric_page(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
    target: PrintedPageKey,
    chapter_hint: Option<&str>,
) -> Result<Option<ResolvedPdfPage>, PdfError> {
    ensure_profile_initialized(doc, cache)?;
    let Some(slot) = cache.slot else {
        return Ok(None);
    };
    let page_count = doc.pages().len() as u32;
    if page_count == 0 {
        return Ok(None);
    }

    // Instant check in existing anchors
    if let Some((&idx, _)) = cache.anchors.iter().find(|(_, k)| **k == target) {
        return Ok(Some(ResolvedPdfPage {
            page_index: idx,
            approximate: false,
        }));
    }

    // Optional TOC chapter hint shortcut: for chapter-opener citations (e.g. Ch. 53 pp. 1740-1783.e9),
    // probing the TOC chapter page often hits target on Probe #1!
    if let Some(ch) = chapter_hint {
        ensure_toc_loaded(doc, cache);
        if let Some(ch_idx) = lookup_chapter_in_map(&cache.toc_chapters, ch) {
            if let Some(key) = probe_page_anchor(doc, cache, slot, ch_idx)?
                && key == target
            {
                return Ok(Some(ResolvedPdfPage {
                    page_index: ch_idx,
                    approximate: false,
                }));
            }
            if ch_idx + 1 < page_count
                && let Some(key) = probe_page_anchor(doc, cache, slot, ch_idx + 1)?
                && key == target
            {
                return Ok(Some(ResolvedPdfPage {
                    page_index: ch_idx + 1,
                    approximate: false,
                }));
            }
        }
    }

    // Extend bracket backward if target < first anchor, or forward if target > last anchor.
    for _ in 0..10 {
        let Some((&first_idx, &first_key)) = cache.anchors.iter().next() else {
            break;
        };
        if target >= first_key || first_idx == 0 {
            break;
        }
        let diff = first_key.base.saturating_sub(target.base).max(1);
        let est = first_idx.saturating_sub(diff);
        if est < first_idx {
            if let Some(k) = probe_page_anchor(doc, cache, slot, est)? {
                if k == target {
                    return Ok(Some(ResolvedPdfPage {
                        page_index: est,
                        approximate: false,
                    }));
                }
                continue;
            }
            // Also check +/-1 around est in case est is an unnumbered chapter opener
            let mut nudged = false;
            for adj in [est.saturating_sub(1), (est + 1).min(first_idx - 1)] {
                if adj < first_idx
                    && adj != est
                    && let Some(k) = probe_page_anchor(doc, cache, slot, adj)?
                {
                    if k == target {
                        return Ok(Some(ResolvedPdfPage {
                            page_index: adj,
                            approximate: false,
                        }));
                    }
                    nudged = true;
                    break;
                }
            }
            if nudged {
                continue;
            }
        }
        // est landed in unnumbered/front-matter: binary search [est, first_idx] for body start
        let mut l = est;
        let mut r = first_idx;
        let mut expanded = false;
        for _ in 0..10 {
            if r <= l + 1 {
                break;
            }
            let m = l + (r - l) / 2;
            if let Some(k) = probe_page_anchor(doc, cache, slot, m)? {
                if k == target {
                    return Ok(Some(ResolvedPdfPage {
                        page_index: m,
                        approximate: false,
                    }));
                }
                expanded = true;
                if k > target {
                    r = m;
                } else {
                    break;
                }
            } else {
                l = m;
            }
        }
        if !expanded {
            break;
        }
    }

    for _ in 0..10 {
        let Some((&last_idx, &last_key)) = cache.anchors.iter().next_back() else {
            break;
        };
        if target <= last_key || last_idx + 1 >= page_count {
            break;
        }
        let diff = target.base.saturating_sub(last_key.base).max(1);
        let est = last_idx.saturating_add(diff).min(page_count - 1);
        if est > last_idx {
            if let Some(k) = probe_page_anchor(doc, cache, slot, est)? {
                if k == target {
                    return Ok(Some(ResolvedPdfPage {
                        page_index: est,
                        approximate: false,
                    }));
                }
                continue;
            }
            let mut nudged = false;
            for adj in [(est + 1).min(page_count - 1), est.saturating_sub(1)] {
                if adj > last_idx
                    && adj != est
                    && let Some(k) = probe_page_anchor(doc, cache, slot, adj)?
                {
                    if k == target {
                        return Ok(Some(ResolvedPdfPage {
                            page_index: adj,
                            approximate: false,
                        }));
                    }
                    nudged = true;
                    break;
                }
            }
            if nudged {
                continue;
            }
        }
        let mut l = last_idx;
        let mut r = est;
        let mut expanded = false;
        for _ in 0..10 {
            if r <= l + 1 {
                break;
            }
            let m = l + (r - l) / 2;
            if let Some(k) = probe_page_anchor(doc, cache, slot, m)? {
                if k == target {
                    return Ok(Some(ResolvedPdfPage {
                        page_index: m,
                        approximate: false,
                    }));
                }
                expanded = true;
                if k < target {
                    l = m;
                } else {
                    break;
                }
            } else {
                r = m;
            }
        }
        if !expanded {
            break;
        }
    }

    if let Some((&idx, _)) = cache.anchors.iter().find(|(_, k)| **k == target) {
        return Ok(Some(ResolvedPdfPage {
            page_index: idx,
            approximate: false,
        }));
    }

    // Guarded interpolation + binary search inside the tightest bracket [lo, hi]
    for step in 0..32u32 {
        let lo = cache
            .anchors
            .iter()
            .rfind(|(_, k)| **k <= target)
            .map(|(&i, &k)| (i, k));
        let hi = cache
            .anchors
            .iter()
            .find(|(_, k)| **k >= target)
            .map(|(&i, &k)| (i, k));

        if let Some((li, lk)) = lo
            && lk == target
        {
            return Ok(Some(ResolvedPdfPage {
                page_index: li,
                approximate: false,
            }));
        }
        if let Some((hi_i, hi_k)) = hi
            && hi_k == target
        {
            return Ok(Some(ResolvedPdfPage {
                page_index: hi_i,
                approximate: false,
            }));
        }

        let (Some((lo_idx, lo_key)), Some((hi_idx, hi_key))) = (lo, hi) else {
            break;
        };

        if hi_idx <= lo_idx + 1 {
            // Adjacent numbered pages without exact match (e.g., missing .e page or skipped folio).
            let nearest = if target.base == lo_key.base
                || target.base.abs_diff(lo_key.base) <= hi_key.base.abs_diff(target.base)
            {
                lo_idx
            } else {
                hi_idx
            };
            return Ok(Some(ResolvedPdfPage {
                page_index: nearest,
                approximate: true,
            }));
        }

        if let Some(exact_gap) = check_deterministic_unnumbered_gap(
            doc,
            cache,
            slot,
            (lo_idx, lo_key),
            (hi_idx, hi_key),
            target,
        )? {
            return Ok(Some(exact_gap));
        }

        // Compute probe point (alternate interpolation and bisection for guaranteed O(log N)).
        let span = hi_idx - lo_idx;
        let mid_bisect = lo_idx + span / 2;
        let cand_mid = if step % 2 == 0 && hi_key.base > lo_key.base {
            let num = u64::from(target.base.saturating_sub(lo_key.base)) * u64::from(span);
            let denom = u64::from(hi_key.base - lo_key.base);
            let interp = lo_idx + (num / denom) as u32;
            interp.clamp(lo_idx + 1, hi_idx - 1)
        } else {
            mid_bisect.clamp(lo_idx + 1, hi_idx - 1)
        };

        // Probe cand_mid and nearby pages within (lo_idx, hi_idx) if unnumbered.
        let mut probed_new_anchor = false;
        let max_radius = span.min(6);
        let mut probe_order = Vec::with_capacity((max_radius * 2 + 1) as usize);
        probe_order.push(cand_mid);
        for d in 1..=max_radius {
            if cand_mid > lo_idx + d {
                probe_order.push(cand_mid - d);
            }
            if cand_mid + d < hi_idx {
                probe_order.push(cand_mid + d);
            }
        }
        for p in probe_order {
            if cache.unnumbered_pages.contains(&p) || cache.anchors.contains_key(&p) {
                continue;
            }
            if let Some(k) = probe_page_anchor(doc, cache, slot, p)? {
                if k == target {
                    return Ok(Some(ResolvedPdfPage {
                        page_index: p,
                        approximate: false,
                    }));
                }
                probed_new_anchor = true;
                break;
            }
        }

        if !probed_new_anchor {
            // Check if any unprobed pages remain in (lo_idx, hi_idx); scan up to 16 if small gap.
            if span <= 16 {
                let mut found_any = false;
                for p in (lo_idx + 1)..hi_idx {
                    if cache.unnumbered_pages.contains(&p) || cache.anchors.contains_key(&p) {
                        continue;
                    }
                    if let Some(k) = probe_page_anchor(doc, cache, slot, p)? {
                        if k == target {
                            return Ok(Some(ResolvedPdfPage {
                                page_index: p,
                                approximate: false,
                            }));
                        }
                        found_any = true;
                        break;
                    }
                }
                if found_any {
                    continue;
                }
                if let Some(exact_gap) = check_deterministic_unnumbered_gap(
                    doc,
                    cache,
                    slot,
                    (lo_idx, lo_key),
                    (hi_idx, hi_key),
                    target,
                )? {
                    return Ok(Some(exact_gap));
                }
            }
            let est = if hi_key.base > lo_key.base {
                let num = u64::from(target.base.saturating_sub(lo_key.base)) * u64::from(span);
                (lo_idx + (num / u64::from(hi_key.base - lo_key.base)) as u32)
                    .clamp(lo_idx, hi_idx)
            } else {
                lo_idx
            };
            return Ok(Some(ResolvedPdfPage {
                page_index: est,
                approximate: true,
            }));
        }
    }

    // Target fell outside [first_anchor, last_anchor] even after boundary probing:
    // check exact 1-step boundary match (e.g., unnumbered page 1 immediately before page 2) or return nearest approximate page.
    if let Some((&first_idx, &first_key)) = cache.anchors.iter().next()
        && target < first_key
    {
        let diff = first_key.base.saturating_sub(target.base);
        // Probe linearly a small step back (<= 4 pages) in case first body page wasn't sampled
        for back in 1..=diff.min(4) {
            if let Some(p) = first_idx.checked_sub(back)
                && let Some(k) = probe_page_anchor(doc, cache, slot, p)?
                && k == target
            {
                return Ok(Some(ResolvedPdfPage {
                    page_index: p,
                    approximate: false,
                }));
            }
        }
        let est = first_idx.saturating_sub(diff);
        return Ok(Some(ResolvedPdfPage {
            page_index: est,
            approximate: true,
        }));
    }

    if let Some((&last_idx, &last_key)) = cache.anchors.iter().next_back()
        && target > last_key
    {
        let diff = target.base.saturating_sub(last_key.base);
        for fwd in 1..=diff.min(4) {
            let p = last_idx.saturating_add(fwd);
            if p < page_count
                && let Some(k) = probe_page_anchor(doc, cache, slot, p)?
                && k == target
            {
                return Ok(Some(ResolvedPdfPage {
                    page_index: p,
                    approximate: false,
                }));
            }
        }
        let est = last_idx.saturating_add(diff).min(page_count - 1);
        return Ok(Some(ResolvedPdfPage {
            page_index: est,
            approximate: true,
        }));
    }

    Ok(None)
}

fn locate_roman_page(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
    target_val: u32,
) -> Result<Option<ResolvedPdfPage>, PdfError> {
    if let Some(&Some(idx)) = cache.roman_cache.get(&target_val) {
        return Ok(Some(ResolvedPdfPage {
            page_index: idx,
            approximate: false,
        }));
    }

    ensure_profile_initialized(doc, cache)?;
    let page_count = doc.pages().len() as u32;
    if page_count == 0 {
        return Ok(None);
    }

    let front_end = cache
        .anchors
        .keys()
        .next()
        .copied()
        .unwrap_or(page_count)
        .min(page_count)
        .min(120);

    // Quick probe near target_val - 1, target_val, target_val + 1 first (hits Oxford in 1-2 probes)
    let quick_offsets = [0i32, 1, -1, 2, -2];
    for delta in quick_offsets {
        let cand = i64::from(target_val) - 1 + i64::from(delta);
        if cand < 0 || cand >= i64::from(front_end) {
            continue;
        }
        let idx = cand as u32;
        let cands = extract_margin_candidates(doc, idx)?;
        for c in cands {
            if let ParsedPrintedTarget::Roman(val) = c.token {
                if let std::collections::hash_map::Entry::Vacant(e) = cache.roman_cache.entry(val) {
                    e.insert(Some(idx));
                    cache.dirty = true;
                }
                if val == target_val {
                    return Ok(Some(ResolvedPdfPage {
                        page_index: idx,
                        approximate: false,
                    }));
                }
            }
        }
    }

    // Bounded front-matter scan (cached so subsequent Roman lookups never rescan)
    let scanned_limit = cache.roman_scanned_up_to.unwrap_or(0);
    if scanned_limit < front_end {
        for idx in scanned_limit..front_end {
            let cands = extract_margin_candidates(doc, idx)?;
            for c in cands {
                if let ParsedPrintedTarget::Roman(val) = c.token {
                    cache.roman_cache.entry(val).or_insert(Some(idx));
                }
            }
        }
        cache.roman_scanned_up_to = Some(front_end);
    }

    if let Some(&Some(idx)) = cache.roman_cache.get(&target_val) {
        return Ok(Some(ResolvedPdfPage {
            page_index: idx,
            approximate: false,
        }));
    }

    Ok(None)
}

fn normalize_chapter_key(raw: &str) -> String {
    raw.trim()
        .trim_end_matches(['.', ':', '-', '–', '—'])
        .trim_start_matches('0')
        .to_ascii_lowercase()
}

fn extract_chapter_number_from_toc_title(title: &str) -> Option<(String, bool)> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return None;
    }
    let folded = fold_vietnamese_search_text(trimmed);

    // Explicitly skip Part / Section / Appendix containers
    for skip in ["phan ", "part ", "section ", "muc luc", "phu luc"] {
        if folded.starts_with(skip) {
            return None;
        }
    }

    // Pass 1: explicit chapter keyword
    for prefix in ["chuong ", "chapter ", "chap. ", "chap ", "ch. ", "ch ", "bai ", "muc "] {
        if let Some(rest) = folded.strip_prefix(prefix) {
            let rest = rest.trim_start_matches(|c: char| c.is_whitespace() || matches!(c, ':' | '.' | '-'));
            let tok = rest
                .split(|c: char| c.is_whitespace() || matches!(c, ':' | '.' | '-' | '–' | '—'))
                .next()
                .unwrap_or("");
            if !tok.is_empty()
                && (tok.bytes().all(|b| b.is_ascii_digit()) || is_valid_roman_numeral(tok))
            {
                let key = normalize_chapter_key(tok);
                if !key.is_empty() {
                    return Some((key, true));
                }
            }
        }
    }

    // Pass 2: bare numbered chapter like "53. Anesthesia..." or "12: Airway" (exclude "1.1 Sub")
    let bytes = folded.as_bytes();
    let mut end = 0usize;
    while end < bytes.len() && bytes[end].is_ascii_digit() {
        end += 1;
    }
    if end > 0 && end <= 4 {
        let after = &folded[end..];
        let is_subsection = after
            .strip_prefix('.')
            .is_some_and(|r| r.as_bytes().first().is_some_and(|b| b.is_ascii_digit()));
        let valid_sep = after.is_empty()
            || after.starts_with(". ")
            || after.starts_with(": ")
            || after.starts_with(" - ")
            || after.starts_with(' ');
        if !is_subsection && valid_sep {
            let key = normalize_chapter_key(&folded[..end]);
            if !key.is_empty() {
                return Some((key, false));
            }
        }
    }

    None
}

fn collect_toc_chapters(
    items: &[PdfTocItem],
    explicit_map: &mut HashMap<String, (u8, u32)>,
    bare_map: &mut HashMap<String, (u8, u32)>,
) {
    for item in items {
        if item.depth <= 2
            && let Some(pg) = item.page_index
            && let Some((key, is_explicit)) = extract_chapter_number_from_toc_title(&item.title)
        {
            let target = if is_explicit {
                &mut *explicit_map
            } else {
                &mut *bare_map
            };
            target
                .entry(key)
                .and_modify(|existing| {
                    if item.depth < existing.0 {
                        *existing = (item.depth, pg);
                    }
                })
                .or_insert((item.depth, pg));
        }
        if !item.children.is_empty() {
            collect_toc_chapters(&item.children, explicit_map, bare_map);
        }
    }
}

fn ensure_toc_loaded(doc: &PdfDocument<'_>, cache: &mut BookFolioCache) {
    if cache.toc_loaded {
        return;
    }
    cache.toc_loaded = true;
    let toc = crate::library::pdf_engine::extract_toc_from_doc_pub(doc);
    let mut explicit_map: HashMap<String, (u8, u32)> = HashMap::new();
    let mut bare_map: HashMap<String, (u8, u32)> = HashMap::new();
    collect_toc_chapters(&toc, &mut explicit_map, &mut bare_map);

    for (k, (_, pg)) in bare_map {
        cache.toc_chapters.insert(k, pg);
    }
    for (k, (_, pg)) in explicit_map {
        cache.toc_chapters.insert(k, pg);
    }
    cache.dirty = true;
}

fn lookup_chapter_in_map(map: &HashMap<String, u32>, chapter_hint: &str) -> Option<u32> {
    let key = normalize_chapter_key(chapter_hint);
    if key.is_empty() {
        return None;
    }
    if let Some(&pg) = map.get(&key) {
        return Some(pg);
    }
    // Cross-match Roman <-> Arabic chapter hints (e.g. "Chương IV" vs "Chapter 4")
    if let Some(val) = parse_roman_value(&key)
        && let Some(&pg) = map.get(&val.to_string())
    {
        return Some(pg);
    }
    None
}

fn ensure_pdf_page_labels(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
) -> Result<(), PdfError> {
    if cache.page_labels_loaded {
        return Ok(());
    }
    let page_count = doc.pages().len() as u32;
    if page_count == 0 {
        cache.page_labels_loaded = true;
        return Ok(());
    }

    // Fast probe: in PDF /PageLabels (ISO 32000-1 §12.4.2), a label tree covers from index 0
    // through the last page. Avoid loading thousands of pages when /PageLabels is absent.
    let probe_indices = [0u32, page_count / 2, page_count - 1];
    let mut probe_has_label = false;
    for &p in &probe_indices {
        let idx = PdfPageIndex::try_from(p).map_err(|_| PdfError::PageOutOfBounds {
            page_index: p,
            page_count,
        })?;
        let page = doc
            .pages()
            .get(idx)
            .map_err(|e| PdfError::RenderFailed(format!("load page {p}: {e}")))?;
        if page.label().is_some_and(|s| !s.trim().is_empty()) {
            probe_has_label = true;
            break;
        }
    }

    if !probe_has_label {
        cache.has_any_pdf_labels = false;
        cache.page_labels_loaded = true;
        return Ok(());
    }

    let mut labels = Vec::with_capacity(page_count as usize);
    let mut has_any = false;
    for page_index in 0..page_count {
        let idx = PdfPageIndex::try_from(page_index).map_err(|_| PdfError::PageOutOfBounds {
            page_index,
            page_count,
        })?;
        let page = doc
            .pages()
            .get(idx)
            .map_err(|e| PdfError::RenderFailed(format!("load page {page_index}: {e}")))?;
        let lbl = page
            .label()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if lbl.is_some() {
            has_any = true;
        }
        labels.push(lbl);
    }
    cache.page_labels = labels;
    cache.has_any_pdf_labels = has_any;
    cache.page_labels_loaded = true;
    Ok(())
}

/// Resolves a printed page label and/or chapter hint against a loaded `PdfDocument` using:
/// 1. Embedded PDF `/PageLabels` (exact),
/// 2. Printed header/footer folio detection with sparse-anchor binary search (exact or nearest approximate),
/// 3. PDF TOC/Outlines chapter matching (exact for chapter-only, approximate fallback when folios absent),
/// 4. Fixed `page_label_offset` fallback (approximate when PDF has no readable folios).
pub fn resolve_page_for_doc(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
    printed_label: Option<&str>,
    chapter_hint: Option<&str>,
    page_label_offset: i32,
) -> Result<Option<ResolvedPdfPage>, PdfError> {
    let page_count = doc.pages().len() as u32;
    if page_count == 0 {
        return Ok(None);
    }
    let max_idx = page_count - 1;

    let clean_label = printed_label.map(str::trim).filter(|s| !s.is_empty());
    let clean_chapter = chapter_hint.map(str::trim).filter(|s| !s.is_empty());

    // 1. Check PDF /PageLabels first (fastest and authoritative when present)
    if let Some(needle) = clean_label {
        ensure_pdf_page_labels(doc, cache)?;
        if cache.has_any_pdf_labels {
            if let Some(exact_idx) = cache
                .page_labels
                .iter()
                .position(|l| l.as_deref() == Some(needle))
            {
                return Ok(Some(ResolvedPdfPage {
                    page_index: exact_idx as u32,
                    approximate: false,
                }));
            }
            if let Some(ci_idx) = cache.page_labels.iter().position(|l| {
                l.as_deref()
                    .is_some_and(|s| s.eq_ignore_ascii_case(needle))
            }) {
                return Ok(Some(ResolvedPdfPage {
                    page_index: ci_idx as u32,
                    approximate: false,
                }));
            }
            // Authoritative /PageLabels exist in this PDF, and the label is absent.
            return Ok(None);
        }

        // 2. Printed header/footer folio detection directly from PDF
        match parse_printed_target(needle) {
            ParsedPrintedTarget::Numeric(target_key) => {
                if let Some(resolved) =
                    locate_numeric_page(doc, cache, target_key, clean_chapter)?
                {
                    return Ok(Some(resolved));
                }
                // PDF had no readable text-layer folios (e.g. scanned PDF).
                // Try TOC chapter fallback first if chapter_hint is present, else fixed offset fallback.
                if let Some(ch) = clean_chapter {
                    ensure_toc_loaded(doc, cache);
                    if let Some(ch_idx) = lookup_chapter_in_map(&cache.toc_chapters, ch) {
                        return Ok(Some(ResolvedPdfPage {
                            page_index: ch_idx.min(max_idx),
                            approximate: true,
                        }));
                    }
                }
                let raw_idx =
                    (i64::from(target_key.base) - 1).saturating_add(i64::from(page_label_offset));
                return Ok(Some(ResolvedPdfPage {
                    page_index: raw_idx.clamp(0, i64::from(max_idx)) as u32,
                    approximate: true,
                }));
            }
            ParsedPrintedTarget::Roman(val) => {
                if let Some(resolved) = locate_roman_page(doc, cache, val)? {
                    return Ok(Some(resolved));
                }
                let raw_idx = (i64::from(val) - 1).clamp(0, i64::from(max_idx)) as u32;
                return Ok(Some(ResolvedPdfPage {
                    page_index: raw_idx,
                    approximate: true,
                }));
            }
            ParsedPrintedTarget::Other(_) => {
                if let Some(ch) = clean_chapter {
                    ensure_toc_loaded(doc, cache);
                    if let Some(ch_idx) = lookup_chapter_in_map(&cache.toc_chapters, ch) {
                        return Ok(Some(ResolvedPdfPage {
                            page_index: ch_idx.min(max_idx),
                            approximate: true,
                        }));
                    }
                }
                return Ok(None);
            }
        }
    }

    // 3. Chapter-only citation (no printed_label): resolve directly via PDF TOC
    if let Some(ch) = clean_chapter {
        ensure_toc_loaded(doc, cache);
        if let Some(ch_idx) = lookup_chapter_in_map(&cache.toc_chapters, ch) {
            return Ok(Some(ResolvedPdfPage {
                page_index: ch_idx.min(max_idx),
                approximate: false,
            }));
        }
        return Ok(Some(ResolvedPdfPage {
            page_index: 0,
            approximate: true,
        }));
    }

    Ok(None)
}
