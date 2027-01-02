use crate::db::fts::fold_vietnamese_search_text;
use crate::knowledge::citation_resolver::parse_roman_value;
use crate::knowledge::term_index::is_valid_roman_numeral;
use crate::library::pdf_engine::{PdfError, PdfTocItem, extract_toc_from_doc_pub};
use pdfium_render::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

pub const FOLIO_CACHE_FILE: &str = "pdf_folio_cache.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct PrintedPageKey {
    pub base: u32,
    pub sub: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PageResolutionSource {
    Labels,
    Margin,
    Toc,
    Offset,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ResolvedPdfPage {
    pub page_index: u32,
    pub approximate: bool,
    pub source: PageResolutionSource,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ParsedTarget {
    Numeric(PrintedPageKey),
    Roman(u32),
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
enum MarginZone {
    Outer,
    BottomCenter,
}

struct MarginCandidate {
    token: ParsedTarget,
    zone: MarginZone,
    is_top: bool,
    y_norm: f32,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct BookFolioCache {
    page_labels_loaded: bool,
    page_labels: Vec<Option<String>>,
    has_any_pdf_labels: bool,
    profile_initialized: bool,
    slot: Option<MarginZone>,
    anchors: BTreeMap<u32, PrintedPageKey>,
    unnumbered_pages: HashSet<u32>,
    roman_pages: Option<HashMap<u32, u32>>,
    toc_loaded: bool,
    toc_chapters: HashMap<String, u32>,
    #[serde(default)]
    has_numbering_reset: bool,
    #[serde(default)]
    ambiguous_toc_chapters: HashSet<String>,
}

impl BookFolioCache {
    pub fn did_full_scan_probe(before: &Self, after: &Self) -> bool {
        (!before.page_labels_loaded && after.page_labels_loaded)
            || (!before.profile_initialized && after.profile_initialized)
    }

    pub fn lookup_cached_exact(
        &self,
        printed_label: Option<&str>,
        chapter_hint: Option<&str>,
    ) -> Option<ResolvedPdfPage> {
        let clean_chapter = chapter_hint.map(str::trim).filter(|s| !s.is_empty());
        if let Some(raw) = printed_label.map(str::trim).filter(|s| !s.is_empty()) {
            if self.page_labels_loaded && self.has_any_pdf_labels {
                let chapter_page_hint = clean_chapter.and_then(|ch| {
                    self.toc_loaded
                        .then(|| {
                            lookup_chapter_with_ambiguity(
                                &self.toc_chapters,
                                &self.ambiguous_toc_chapters,
                                ch,
                            )
                            .map(|(p, _)| p)
                        })
                        .flatten()
                });
                let (p, is_ambiguous) =
                    find_label_match(&self.page_labels, raw, chapter_page_hint)?;
                if is_ambiguous && clean_chapter.is_some() && !self.toc_loaded {
                    return None;
                }
                return Some(if is_ambiguous {
                    approx(p, PageResolutionSource::Labels)
                } else {
                    exact(p, PageResolutionSource::Labels)
                });
            }
            if self.profile_initialized {
                return match parse_target(raw) {
                    ParsedTarget::Numeric(target) if self.slot.is_some() => self
                        .anchors
                        .iter()
                        .find(|(_, k)| **k == target)
                        .map(|(&p, _)| {
                            if self.has_numbering_reset {
                                approx(p, PageResolutionSource::Margin)
                            } else {
                                exact(p, PageResolutionSource::Margin)
                            }
                        }),
                    ParsedTarget::Roman(val) => self
                        .roman_pages
                        .as_ref()
                        .and_then(|m| m.get(&val))
                        .map(|&p| approx(p, PageResolutionSource::Margin)),
                    _ => None,
                };
            }
            return None;
        }
        let ch = clean_chapter?;
        self.toc_loaded
            .then(|| {
                lookup_chapter_with_ambiguity(
                    &self.toc_chapters,
                    &self.ambiguous_toc_chapters,
                    ch,
                )
            })
            .flatten()
            .map(|(p, ambiguous)| {
                if ambiguous {
                    approx(p, PageResolutionSource::Toc)
                } else {
                    exact(p, PageResolutionSource::Toc)
                }
            })
    }

    /// Resolves a citation using cached `/PageLabels`, margin anchors, TOC chapters, or offset
    /// fallback without triggering full-page margin text scans. Returns `None` when neither the
    /// printed page nor chapter hint can be resolved (never fabricates `page_index = 0`).
    pub fn resolve_cached_or_offset(
        &self,
        printed_label: Option<&str>,
        chapter_hint: Option<&str>,
        page_label_offset: i32,
        page_count: u32,
    ) -> Option<ResolvedPdfPage> {
        if let Some(hit) = self.lookup_cached_exact(printed_label, chapter_hint) {
            return Some(if page_count > 0 {
                ResolvedPdfPage {
                    page_index: hit.page_index.min(page_count - 1),
                    ..hit
                }
            } else {
                hit
            });
        }
        let max_page_idx = page_count.saturating_sub(1);
        let clean_label = printed_label.map(str::trim).filter(|s| !s.is_empty());
        let clean_chapter = chapter_hint.map(str::trim).filter(|s| !s.is_empty());

        if let Some(raw) = clean_label {
            if let Some(key) = parse_printed_key(raw) {
                let target_base = i64::from(key.base);
                if !self.anchors.is_empty()
                    && !self.has_numbering_reset
                    && let Some((&anchor_page, &anchor_key)) = self
                        .anchors
                        .iter()
                        .min_by_key(|&(&p, &k)| {
                            (
                                k.base.abs_diff(key.base),
                                std::cmp::Reverse(p),
                            )
                        })
                {
                    let estimated = i64::from(anchor_page)
                        .saturating_add(target_base - i64::from(anchor_key.base));
                    let clamped = estimated.clamp(0, i64::from(max_page_idx)) as u32;
                    return Some(approx(clamped, PageResolutionSource::Offset));
                }
                if page_count > 0 {
                    let estimated = (target_base - 1).saturating_add(i64::from(page_label_offset));
                    let clamped = estimated.clamp(0, i64::from(max_page_idx)) as u32;
                    return Some(approx(clamped, PageResolutionSource::Offset));
                }
                return None;
            }
            if let Some(roman) = parse_roman_value(raw).filter(|&v| v >= 1)
                && page_count > 0
            {
                let clamped = (i64::from(roman) - 1).clamp(0, i64::from(max_page_idx)) as u32;
                return Some(approx(clamped, PageResolutionSource::Offset));
            }
            return None;
        }

        let ch = clean_chapter?;
        if !self.toc_loaded {
            return None;
        }
        let (pg, _) =
            lookup_chapter_with_ambiguity(&self.toc_chapters, &self.ambiguous_toc_chapters, ch)?;
        let clamped = if page_count > 0 {
            pg.min(max_page_idx)
        } else {
            pg
        };
        Some(approx(clamped, PageResolutionSource::Toc))
    }
}

/// Warms only PDF `/PageLabels` and outline TOC without scanning page margin text.
pub(crate) fn warm_labels_and_toc_only(doc: &PdfDocument<'_>, cache: &mut BookFolioCache) {
    let _ = ensure_pdf_page_labels(doc, cache);
    ensure_toc_loaded(doc, cache);
}

const fn exact(page_index: u32, source: PageResolutionSource) -> ResolvedPdfPage {
    ResolvedPdfPage {
        page_index,
        approximate: false,
        source,
    }
}

const fn approx(page_index: u32, source: PageResolutionSource) -> ResolvedPdfPage {
    ResolvedPdfPage {
        page_index,
        approximate: true,
        source,
    }
}

fn find_label_match(
    labels: &[Option<String>],
    needle: &str,
    chapter_page_hint: Option<u32>,
) -> Option<(u32, bool)> {
    let mut matches: Vec<u32> = labels
        .iter()
        .enumerate()
        .filter_map(|(i, l)| (l.as_deref() == Some(needle)).then_some(i as u32))
        .collect();
    if matches.is_empty() {
        matches = labels
            .iter()
            .enumerate()
            .filter_map(|(i, l)| {
                l.as_deref()
                    .is_some_and(|s| s.eq_ignore_ascii_case(needle))
                    .then_some(i as u32)
            })
            .collect();
    }
    match matches.as_slice() {
        [] => None,
        [only] => Some((*only, false)),
        many => {
            let chosen = chapter_page_hint
                .and_then(|hint| many.iter().copied().find(|&idx| idx >= hint))
                .unwrap_or(many[0]);
            Some((chosen, true))
        }
    }
}

pub fn parse_printed_key(raw: &str) -> Option<PrintedPageKey> {
    let s = raw.trim();
    if s.is_empty() || s.len() > 12 {
        return None;
    }
    if let Some((left, right)) = s.split_once('.') {
        if left.is_empty()
            || left.len() > 5
            || !left.bytes().all(|b| b.is_ascii_digit())
            || !(2..=5).contains(&right.len())
            || !right.as_bytes()[0].eq_ignore_ascii_case(&b'e')
            || !right[1..].bytes().all(|b| b.is_ascii_digit())
        {
            return None;
        }
        let base = left.parse::<u32>().ok().filter(|&n| n >= 1)?;
        let sub = right[1..].parse::<u32>().ok().filter(|&n| n >= 1)?;
        return Some(PrintedPageKey { base, sub });
    }
    if s.len() <= 5 && s.bytes().all(|b| b.is_ascii_digit()) {
        return s
            .parse::<u32>()
            .ok()
            .filter(|&n| n >= 1)
            .map(|base| PrintedPageKey { base, sub: 0 });
    }
    None
}

fn parse_target(raw: &str) -> ParsedTarget {
    let s = raw.trim();
    if let Some(key) = parse_printed_key(s) {
        ParsedTarget::Numeric(key)
    } else if let Some(roman) = parse_roman_value(s).filter(|&v| v >= 1) {
        ParsedTarget::Roman(roman)
    } else {
        ParsedTarget::Other
    }
}

fn parse_margin_token(raw: &str) -> Option<ParsedTarget> {
    let cleaned = raw.trim_matches(|c: char| {
        matches!(
            c,
            '.' | ',' | ';' | ':' | '(' | ')' | '[' | ']' | '|' | '-' | '–' | '—' | '/'
        )
    });
    if cleaned.is_empty() || cleaned.len() > 10 {
        return None;
    }
    if let Some(key) = parse_printed_key(cleaned) {
        return Some(ParsedTarget::Numeric(key));
    }
    if cleaned.len() <= 8
        && cleaned.bytes().all(|b| b.is_ascii_alphabetic())
        && let Some(roman) = parse_roman_value(cleaned).filter(|&v| v >= 1)
    {
        // Reject uppercase medical abbreviations (MD, MI, CD, mL, VD, CL, LI).
        let is_lower = cleaned.bytes().all(|b| b.is_ascii_lowercase());
        if roman <= 100 && (is_lower || roman <= 30) {
            return Some(ParsedTarget::Roman(roman));
        }
    }
    None
}

fn char_norm_rect(
    page: &PdfPage<'_>,
    ch: &PdfPageTextChar<'_>,
    crop: (f32, f32, f32, f32),
    use_device: bool,
    cfg: &PdfRenderConfig,
) -> Option<(f32, f32, f32, f32)> {
    let b = ch
        .loose_bounds()
        .or_else(|_| ch.tight_bounds())
        .ok()
        .filter(|r| r.right().value > r.left().value && r.top().value > r.bottom().value)?;
    if !use_device {
        let (cl, cb, cw, ch_h) = crop;
        let xl = ((b.left().value - cl) / cw).clamp(0.0, 1.0);
        let xr = ((b.right().value - cl) / cw).clamp(xl, 1.0);
        let yt = (1.0 - (b.top().value - cb) / ch_h).clamp(0.0, 1.0);
        let yb = (1.0 - (b.bottom().value - cb) / ch_h).clamp(yt, 1.0);
        return Some((xl, yt, xr, yb));
    }
    let (mut min_x, mut min_y, mut max_x, mut max_y) =
        (f32::INFINITY, f32::INFINITY, f32::NEG_INFINITY, f32::NEG_INFINITY);
    for (cx, cy) in [
        (b.left(), b.bottom()),
        (b.left(), b.top()),
        (b.right(), b.bottom()),
        (b.right(), b.top()),
    ] {
        let (px, py) = page.points_to_pixels(cx, cy, cfg).ok()?;
        let (nx, ny) = (
            (px as f32 / 10_000.0).clamp(0.0, 1.0),
            (py as f32 / 10_000.0).clamp(0.0, 1.0),
        );
        min_x = min_x.min(nx);
        min_y = min_y.min(ny);
        max_x = max_x.max(nx);
        max_y = max_y.max(ny);
    }
    (min_x.is_finite() && min_y.is_finite())
        .then_some((min_x, min_y, max_x.max(min_x), max_y.max(min_y)))
}

fn load_page<'a, 'b>(doc: &'a PdfDocument<'b>, page_index: u32) -> Result<PdfPage<'a>, PdfError> {
    let page_count = doc.pages().len() as u32;
    let idx = PdfPageIndex::try_from(page_index).map_err(|_| PdfError::PageOutOfBounds {
        page_index,
        page_count,
    })?;
    doc.pages()
        .get(idx)
        .map_err(|e| PdfError::RenderFailed(format!("load page {page_index}: {e}")))
}

fn extract_margin_candidates(
    doc: &PdfDocument<'_>,
    page_index: u32,
) -> Result<Vec<MarginCandidate>, PdfError> {
    let page = load_page(doc, page_index)?;
    let crop = match page
        .boundaries()
        .crop()
        .or_else(|_| page.boundaries().media())
        .map(|b| b.bounds)
    {
        Ok(r) if r.right().value > r.left().value && r.top().value > r.bottom().value => (
            r.left().value,
            r.bottom().value,
            (r.right().value - r.left().value).max(1.0),
            (r.top().value - r.bottom().value).max(1.0),
        ),
        _ => (0.0, 0.0, page.width().value.max(1.0), page.height().value.max(1.0)),
    };
    let use_device = !matches!(page.rotation(), Ok(PdfPageRenderRotation::None))
        || crop.0.abs() > 0.5
        || crop.1.abs() > 0.5;
    let cfg = PdfRenderConfig::new().set_fixed_size(10_000, 10_000);

    let text_page = page
        .text()
        .map_err(|e| PdfError::RenderFailed(format!("text page {page_index}: {e}")))?;
    let chars = text_page.chars();
    if chars.is_empty() {
        return Ok(Vec::new());
    }

    let mut raw_cands: Vec<MarginCandidate> = Vec::new();
    let mut run_text = String::new();
    let mut run_span: Option<(usize, usize)> = None;

    let mut flush = |text: &mut String, span: &mut Option<(usize, usize)>| {
        if let Some((first_i, last_i)) = span.take()
            && let Some(token) = parse_margin_token(text)
            && let Some((xl0, yt0, xr0, yb0)) = chars
                .get(first_i)
                .ok()
                .and_then(|c| char_norm_rect(&page, &c, crop, use_device, &cfg))
        {
            let b1 = if last_i == first_i {
                Some((xl0, yt0, xr0, yb0))
            } else {
                chars
                    .get(last_i)
                    .ok()
                    .and_then(|c| char_norm_rect(&page, &c, crop, use_device, &cfg))
            };
            if let Some((xl1, yt1, xr1, yb1)) = b1
                && (yt0 - yt1).abs() <= 0.02
                && xr1.max(xr0) - xl0.min(xl1) <= 0.16
            {
                let cx = (xl0.min(xl1) + xr0.max(xr1)) * 0.5;
                let (yt, yb) = (yt0.min(yt1), yb0.max(yb1));
                let is_top = (0.002..=0.088).contains(&yt);
                let is_bot = (0.912..=0.998).contains(&yb);
                if (is_top || is_bot) && (cx <= 0.165 || cx >= 0.835) {
                    raw_cands.push(MarginCandidate {
                        token,
                        zone: MarginZone::Outer,
                        is_top,
                        y_norm: if is_top { yt } else { yb },
                    });
                } else if is_bot && (0.36..=0.64).contains(&cx) {
                    raw_cands.push(MarginCandidate {
                        token,
                        zone: MarginZone::BottomCenter,
                        is_top: false,
                        y_norm: yb,
                    });
                }
            }
        }
        text.clear();
    };

    for (i, ch) in chars.iter().enumerate() {
        match ch.unicode_char() {
            Some(c) if c != '\0' && !c.is_whitespace() && !c.is_control() => {
                run_span = Some(run_span.map_or((i, i), |(f, _)| (f, i)));
                run_text.push(c);
            }
            _ => flush(&mut run_text, &mut run_span),
        }
    }
    flush(&mut run_text, &mut run_span);

    let top_min = raw_cands
        .iter()
        .filter(|c| c.is_top)
        .map(|c| c.y_norm)
        .fold(f32::INFINITY, f32::min);
    let bot_max = raw_cands
        .iter()
        .filter(|c| !c.is_top)
        .map(|c| c.y_norm)
        .fold(f32::NEG_INFINITY, f32::max);
    raw_cands.retain(|c| {
        if c.is_top {
            c.y_norm <= top_min + 0.018
        } else {
            c.y_norm >= bot_max - 0.018
        }
    });
    Ok(raw_cands)
}

fn slot_keys(cands: &[MarginCandidate], slot: MarginZone) -> Vec<PrintedPageKey> {
    let mut out = Vec::new();
    for c in cands {
        if c.zone == slot
            && let ParsedTarget::Numeric(k) = c.token
            && !out.contains(&k)
        {
            out.push(k);
        }
    }
    out
}

fn is_valid_step(a_idx: u32, a_key: PrintedPageKey, b_idx: u32, b_key: PrintedPageKey) -> bool {
    if b_idx <= a_idx || b_key <= a_key {
        return false;
    }
    let d_idx = b_idx - a_idx;
    let d_base = b_key.base.saturating_sub(a_key.base);
    d_base <= d_idx.saturating_add((d_idx / 4).max(3))
        && !(d_base == 0 && d_idx > 25 && b_key.sub == a_key.sub)
}

fn is_cadence_match(a_idx: u32, a_key: PrintedPageKey, b_idx: u32, b_key: PrintedPageKey) -> bool {
    let d = b_idx.saturating_sub(a_idx);
    (1..=64).contains(&d) && if b_key.base == a_key.base {
        b_key.sub > a_key.sub && b_key.sub - a_key.sub == d
    } else {
        b_key.sub == 0 && (a_key.sub == 0 || d <= 2) && b_key.base.checked_sub(a_key.base) == Some(d)
    }
}

fn is_corroborated(doc: &PdfDocument<'_>, cache: &BookFolioCache, slot: MarginZone, idx: u32, k: PrintedPageKey) -> bool {
    let n = doc.pages().len() as u32;
    cache.anchors.range(..idx).next_back().is_some_and(|(&i, &lk)| is_cadence_match(i, lk, idx, k))
        || cache.anchors.range((idx + 1)..).next().is_some_and(|(&i, &hk)| is_cadence_match(idx, k, i, hk))
        || [idx.checked_add(1), idx.checked_sub(1), idx.checked_add(2), idx.checked_sub(2)]
            .into_iter()
            .flatten()
            .filter(|&nb| nb < n && !cache.unnumbered_pages.contains(&nb))
            .any(|nb| extract_margin_candidates(doc, nb).is_ok_and(|nc| {
                slot_keys(&nc, slot).into_iter().any(|nk| if nb < idx { is_cadence_match(nb, nk, idx, k) } else { is_cadence_match(idx, k, nb, nk) })
            }))
}

fn longest_monotonic_chain(samples: &[(u32, Vec<PrintedPageKey>)]) -> Vec<(u32, PrintedPageKey)> {
    let nodes: Vec<_> = samples
        .iter()
        .flat_map(|(idx, keys)| keys.iter().map(move |&k| (*idx, k)))
        .collect();
    if nodes.is_empty() {
        return Vec::new();
    }
    let mut dp = vec![(1usize, 1u32, 0i64); nodes.len()];
    let mut prev = vec![None::<usize>; nodes.len()];
    for i in 0..nodes.len() {
        for j in 0..i {
            if !is_valid_step(nodes[j].0, nodes[j].1, nodes[i].0, nodes[i].1) {
                continue;
            }
            let pen = (i64::from(nodes[i].0 - nodes[j].0) - i64::from(nodes[i].1.base - nodes[j].1.base)).abs();
            let score = (dp[j].0 + 1, dp[j].1 + u32::from(nodes[i].1.base != nodes[j].1.base), dp[j].2 - pen);
            if score > dp[i] {
                dp[i] = score;
                prev[i] = Some(j);
            }
        }
    }
    let mut cur = (0..nodes.len()).max_by_key(|&i| dp[i]);
    let mut chain = Vec::new();
    while let Some(i) = cur {
        chain.push(nodes[i]);
        cur = prev[i];
    }
    chain.reverse();
    chain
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

    let sample_indices: Vec<u32> = if page_count <= 24 {
        (0..page_count).collect()
    } else {
        let mut idxs: Vec<u32> = (0..12u32)
            .map(|s| ((u64::from(s) * u64::from(page_count - 1)) / 11) as u32)
            .collect();
        idxs.push(page_count.saturating_sub(2));
        idxs.sort_unstable();
        idxs.dedup();
        idxs
    };

    let mut raw_samples = Vec::with_capacity(sample_indices.len());
    for idx in sample_indices {
        if let Ok(cands) = extract_margin_candidates(doc, idx) {
            raw_samples.push((idx, cands));
        }
    }

    type SlotBest = (
        MarginZone,
        Vec<(u32, PrintedPageKey)>,
        Vec<(u32, Vec<PrintedPageKey>)>,
    );
    let min_chain = if page_count <= 12 { 2 } else { 3 };
    let mut best: Option<SlotBest> = None;
    for slot in [MarginZone::Outer, MarginZone::BottomCenter] {
        let slot_samples: Vec<_> = raw_samples
            .iter()
            .map(|(idx, cands)| (*idx, slot_keys(cands, slot)))
            .collect();
        let chain = longest_monotonic_chain(&slot_samples);
        let distinct: HashSet<u32> = chain.iter().map(|(_, k)| k.base).collect();
        if chain.len() >= min_chain
            && distinct.len() >= 2
            && best
                .as_ref()
                .is_none_or(|(_, prev, _)| chain.len() > prev.len())
        {
            best = Some((slot, chain, slot_samples));
        }
    }

    if let Some((slot, mut chain, slot_samples)) = best {
        while chain.first().is_some_and(|&(i, k)| {
            !chain
                .get(1)
                .is_some_and(|&(ni, nk)| is_cadence_match(i, k, ni, nk))
                && !is_corroborated(doc, cache, slot, i, k)
        }) {
            chain.remove(0);
        }
        if chain.len() >= 2 {
            let (first_idx, first_key) = chain[0];
            let (last_idx, last_key) = *chain.last().expect("chain has at least 2 elements");
            cache.slot = Some(slot);
            cache.anchors.extend(chain);

            let before_samples: Vec<(u32, Vec<PrintedPageKey>)> = slot_samples
                .iter()
                .filter(|(idx, _)| *idx < first_idx)
                .map(|(idx, keys)| {
                    (
                        *idx,
                        keys.iter()
                            .copied()
                            .filter(|&k| k >= first_key)
                            .collect::<Vec<_>>(),
                    )
                })
                .filter(|(_, keys)| !keys.is_empty())
                .collect();
            let after_samples: Vec<(u32, Vec<PrintedPageKey>)> = slot_samples
                .iter()
                .filter(|(idx, _)| *idx > last_idx)
                .map(|(idx, keys)| {
                    (
                        *idx,
                        keys.iter()
                            .copied()
                            .filter(|&k| k <= last_key)
                            .collect::<Vec<_>>(),
                    )
                })
                .filter(|(_, keys)| !keys.is_empty())
                .collect();

            let has_secondary_sequence = [before_samples, after_samples].into_iter().any(|side| {
                let side_chain = longest_monotonic_chain(&side);
                let distinct_bases: HashSet<u32> = side_chain
                    .into_iter()
                    .filter(|&(i, k)| is_corroborated(doc, cache, slot, i, k))
                    .map(|(_, k)| k.base)
                    .collect();
                distinct_bases.len() >= 2
            });
            if has_secondary_sequence {
                cache.has_numbering_reset = true;
            }
        }
    }
    Ok(())
}

fn probe_anchor(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
    slot: MarginZone,
    idx: u32,
) -> Result<Option<PrintedPageKey>, PdfError> {
    if let Some(&cached) = cache.anchors.get(&idx) {
        return Ok(Some(cached));
    }
    if cache.unnumbered_pages.contains(&idx) {
        return Ok(None);
    }

    let Ok(cands) = extract_margin_candidates(doc, idx) else {
        cache.unnumbered_pages.insert(idx);
        return Ok(None);
    };
    let keys = slot_keys(&cands, slot);
    let lo = cache.anchors.range(..idx).next_back().map(|(&i, &k)| (i, k));
    let hi = cache.anchors.range((idx + 1)..).next().map(|(&i, &k)| (i, k));
    let mut valid: Vec<_> = keys
        .iter()
        .copied()
        .filter(|&k| {
            lo.is_none_or(|(li, lk)| is_valid_step(li, lk, idx, k))
                && hi.is_none_or(|(hi_i, hi_k)| is_valid_step(idx, k, hi_i, hi_k))
        })
        .collect();
    if valid.is_empty() {
        if keys.is_empty() {
            cache.unnumbered_pages.insert(idx);
        }
        return Ok(None);
    }
    if valid.len() > 1 {
        let exp = match (lo, hi) {
            (Some((li, lk)), Some((hi_i, hi_k))) if hi_i > li => {
                lk.base
                    + ((u64::from(idx - li) * u64::from(hi_k.base.saturating_sub(lk.base)))
                        / u64::from(hi_i - li)) as u32
            }
            (Some((li, lk)), None) => lk.base.saturating_add(idx - li),
            (None, Some((hi_i, hi_k))) => hi_k.base.saturating_sub(hi_i - idx),
            _ => 0,
        };
        valid.sort_by_key(|k| (k.base.abs_diff(exp), std::cmp::Reverse(k.base)));
    }
    let Some(chosen) = valid.into_iter().find(|&k| is_corroborated(doc, cache, slot, idx, k)) else { return Ok(None) };
    cache.anchors.insert(idx, chosen);
    Ok(Some(chosen))
}

fn check_unnumbered_gap(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
    slot: MarginZone,
    lo: (u32, PrintedPageKey),
    hi: (u32, PrintedPageKey),
    target: PrintedPageKey,
) -> Result<Option<ResolvedPdfPage>, PdfError> {
    let ((lo_idx, lo_key), (hi_idx, hi_key)) = (lo, hi);
    let gap = hi_idx.saturating_sub(lo_idx).saturating_sub(1);
    if target.sub != 0
        || target.base <= lo_key.base
        || target.base >= hi_key.base
        || !(1..=4).contains(&gap)
    {
        return Ok(None);
    }
    for idx in (lo_idx + 1)..hi_idx {
        if let Some(found) = probe_anchor(doc, cache, slot, idx)? {
            return Ok((found == target).then_some(exact(idx, PageResolutionSource::Margin)));
        }
    }
    let missing = hi_key.base.saturating_sub(lo_key.base).saturating_sub(1);
    Ok((gap == missing).then_some(exact(
        lo_idx + (target.base - lo_key.base),
        PageResolutionSource::Margin,
    )))
}

fn estimate_page(
    lo: Option<(u32, PrintedPageKey)>,
    hi: Option<(u32, PrintedPageKey)>,
    target: PrintedPageKey,
    max_idx: u32,
) -> u32 {
    match (lo, hi) {
        (Some((li, lk)), Some((hi_i, hi_k))) if hi_k.base > lk.base => {
            let num = u64::from(target.base.saturating_sub(lk.base)) * u64::from(hi_i - li);
            (li + (num / u64::from(hi_k.base - lk.base)) as u32).clamp(li, hi_i)
        }
        (Some((li, lk)), Some((hi_i, hi_k))) => {
            if target.base.abs_diff(lk.base) <= hi_k.base.abs_diff(target.base) {
                li
            } else {
                hi_i
            }
        }
        (None, Some((hi_i, hi_k))) => hi_i.saturating_sub(hi_k.base.saturating_sub(target.base)),
        (Some((li, lk)), None) => li
            .saturating_add(target.base.saturating_sub(lk.base))
            .min(max_idx),
        (None, None) => 0,
    }
}

fn probe_around(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
    slot: MarginZone,
    guess: u32,
    lo_idx: u32,
    hi_idx: u32,
) -> Result<Option<(u32, PrintedPageKey)>, PdfError> {
    let radius = (hi_idx - lo_idx).min(4);
    for d in 0..=radius {
        let cands = if d == 0 {
            [Some(guess), None]
        } else {
            [
                guess.checked_sub(d).filter(|&p| p > lo_idx),
                guess.checked_add(d).filter(|&p| p < hi_idx),
            ]
        };
        for p in cands.into_iter().flatten() {
            if !cache.anchors.contains_key(&p)
                && !cache.unnumbered_pages.contains(&p)
                && let Some(k) = probe_anchor(doc, cache, slot, p)?
            {
                return Ok(Some((p, k)));
            }
        }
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
    let max_idx = page_count - 1;

    if let Some((&idx, _)) = cache.anchors.iter().find(|(_, k)| **k == target) {
        return Ok(Some(exact(idx, PageResolutionSource::Margin)));
    }
    if let Some(ch) = chapter_hint
        && let Some(ch_idx) = toc_chapter_page(doc, cache, ch)
    {
        for p in [ch_idx.min(max_idx), (ch_idx + 1).min(max_idx)] {
            if probe_anchor(doc, cache, slot, p)? == Some(target) {
                return Ok(Some(exact(p, PageResolutionSource::Margin)));
            }
        }
    }

    let (mut bound_l, mut bound_r) = (0u32, max_idx);
    for step in 0..32u32 {
        let lo = cache.anchors.iter().rfind(|(_, k)| **k <= target).map(|(&i, &k)| (i, k));
        let hi = cache.anchors.iter().find(|(_, k)| **k >= target).map(|(&i, &k)| (i, k));
        if let Some((i, _)) = lo.filter(|(_, k)| *k == target).or_else(|| hi.filter(|(_, k)| *k == target)) {
            return Ok(Some(exact(i, PageResolutionSource::Margin)));
        }

        let (lo_idx, hi_idx) = match (lo, hi) {
            (Some((li, lk)), Some((hi_i, hi_k))) => {
                if hi_i <= li + 1 {
                    let near = if target.base.abs_diff(lk.base) <= hi_k.base.abs_diff(target.base) { li } else { hi_i };
                    return Ok(Some(approx(near, PageResolutionSource::Margin)));
                }
                if let Some(hit) = check_unnumbered_gap(doc, cache, slot, (li, lk), (hi_i, hi_k), target)? {
                    return Ok(Some(hit));
                }
                (li, hi_i)
            }
            (None, Some((hi_i, _))) => {
                bound_r = bound_r.min(hi_i);
                if bound_r <= bound_l {
                    return Ok(Some(approx(estimate_page(lo, hi, target, max_idx), PageResolutionSource::Margin)));
                }
                (bound_l, bound_r)
            }
            (Some((li, _)), None) => {
                bound_l = bound_l.max(li);
                if bound_l >= bound_r {
                    return Ok(Some(approx(estimate_page(lo, hi, target, max_idx), PageResolutionSource::Margin)));
                }
                (bound_l, bound_r)
            }
            (None, None) => break,
        };

        let est = estimate_page(lo, hi, target, max_idx);
        let clamped_est = match (lo, hi) {
            (Some(_), Some(_)) => est.clamp(lo_idx + 1, hi_idx - 1),
            (None, Some(_)) => est.clamp(lo_idx, hi_idx.saturating_sub(1)),
            (Some(_), None) => est.clamp((lo_idx + 1).min(hi_idx), hi_idx),
            (None, None) => lo_idx,
        };
        let bisect = if hi.is_none() {
            lo_idx + (hi_idx - lo_idx).div_ceil(2)
        } else {
            lo_idx + (hi_idx - lo_idx) / 2
        };
        let prefer_est = (lo.is_none() || hi.is_none() || step.is_multiple_of(2))
            && !cache.unnumbered_pages.contains(&clamped_est)
            && !cache.anchors.contains_key(&clamped_est);
        let guess = if prefer_est { clamped_est } else { bisect };

        if let Some((p, k)) = probe_around(doc, cache, slot, guess, lo_idx, hi_idx)? {
            if k == target {
                return Ok(Some(exact(p, PageResolutionSource::Margin)));
            }
            continue;
        }

        match (lo, hi) {
            (None, Some((hi_i, _))) if guess < hi_i && guess > bound_l => bound_l = guess,
            (Some((li, _)), None) if guess > li && guess < bound_r => bound_r = guess,
            _ => return Ok(Some(approx(estimate_page(lo, hi, target, max_idx), PageResolutionSource::Margin))),
        }
    }

    Ok(cache
        .anchors
        .iter()
        .min_by_key(|(_, k)| k.base.abs_diff(target.base))
        .map(|(&p, _)| approx(p, PageResolutionSource::Margin)))
}

fn longest_monotonic_roman_chain(samples: &[(u32, Vec<u32>)]) -> Vec<(u32, u32)> {
    let nodes: Vec<(u32, u32)> = samples
        .iter()
        .flat_map(|(idx, vals)| vals.iter().map(move |&val| (*idx, val)))
        .collect();
    if nodes.is_empty() {
        return Vec::new();
    }
    let mut dp = vec![(1usize, 0i64); nodes.len()];
    let mut prev = vec![None::<usize>; nodes.len()];
    for i in 0..nodes.len() {
        for j in 0..i {
            if nodes[j].0 >= nodes[i].0 || nodes[j].1 >= nodes[i].1 {
                continue;
            }
            let pen =
                (i64::from(nodes[i].0 - nodes[j].0) - i64::from(nodes[i].1 - nodes[j].1)).abs();
            let score = (dp[j].0 + 1, dp[j].1 - pen);
            if score > dp[i] {
                dp[i] = score;
                prev[i] = Some(j);
            }
        }
    }
    let mut cur = (0..nodes.len()).max_by_key(|&i| dp[i]);
    let mut chain = Vec::new();
    while let Some(i) = cur {
        chain.push(nodes[i]);
        cur = prev[i];
    }
    chain.reverse();
    chain
}

fn locate_roman_page(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
    target_val: u32,
) -> Result<Option<ResolvedPdfPage>, PdfError> {
    if cache.roman_pages.is_none() {
        ensure_profile_initialized(doc, cache)?;
        let page_count = doc.pages().len() as u32;
        let front_end = cache
            .anchors
            .keys()
            .next()
            .copied()
            .unwrap_or(page_count)
            .min(page_count)
            .min(120);
        let mut samples: Vec<(u32, Vec<u32>)> = Vec::new();
        for idx in 0..front_end {
            let Ok(cands) = extract_margin_candidates(doc, idx) else {
                continue;
            };
            let mut vals: Vec<u32> = cands
                .into_iter()
                .filter_map(|c| match c.token {
                    ParsedTarget::Roman(val) => Some(val),
                    _ => None,
                })
                .collect();
            if !vals.is_empty() {
                vals.sort_unstable();
                vals.dedup();
                samples.push((idx, vals));
            }
        }
        let mut map = HashMap::new();
        for (idx, val) in longest_monotonic_roman_chain(&samples) {
            map.entry(val).or_insert(idx);
        }
        cache.roman_pages = Some(map);
    }
    Ok(cache
        .roman_pages
        .as_ref()
        .and_then(|m| m.get(&target_val))
        .map(|&p| approx(p, PageResolutionSource::Margin)))
}

fn normalize_chapter_key(raw: &str) -> String {
    raw.trim()
        .trim_end_matches(['.', ':', '-', '–', '—'])
        .trim_start_matches('0')
        .to_ascii_lowercase()
}

fn extract_toc_chapter_key(title: &str) -> Option<(String, bool)> {
    let folded = fold_vietnamese_search_text(title.trim());
    if folded.is_empty()
        || ["phan ", "part ", "section ", "muc luc", "phu luc"]
            .iter()
            .any(|p| folded.starts_with(p))
    {
        return None;
    }
    for prefix in ["chuong ", "chapter ", "chap. ", "chap ", "ch. ", "ch ", "bai ", "muc "] {
        if let Some(rest) = folded.strip_prefix(prefix) {
            let tok = rest
                .trim_start_matches(|c: char| c.is_whitespace() || matches!(c, ':' | '.' | '-'))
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
    let end = folded.bytes().take_while(|b| b.is_ascii_digit()).count();
    if (1..=4).contains(&end) {
        let after = &folded[end..];
        let is_sub = after
            .strip_prefix('.')
            .is_some_and(|r| r.as_bytes().first().is_some_and(|b| b.is_ascii_digit()));
        if !is_sub
            && (after.is_empty()
                || after.starts_with(". ")
                || after.starts_with(": ")
                || after.starts_with(" - ")
                || after.starts_with(' '))
        {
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
    out: &mut HashMap<String, (bool, u8, u32, bool)>,
) {
    for item in items {
        if item.depth <= 2
            && let Some(pg) = item.page_index
            && let Some((key, explicit)) = extract_toc_chapter_key(&item.title)
        {
            out.entry(key)
                .and_modify(|cur| {
                    let new_rank = (explicit, std::cmp::Reverse(item.depth));
                    let cur_rank = (cur.0, std::cmp::Reverse(cur.1));
                    if new_rank > cur_rank {
                        *cur = (explicit, item.depth, pg, false);
                    } else if new_rank == cur_rank && pg != cur.2 {
                        cur.3 = true;
                    }
                })
                .or_insert((explicit, item.depth, pg, false));
        }
        collect_toc_chapters(&item.children, out);
    }
}

fn lookup_chapter_with_ambiguity(
    toc_chapters: &HashMap<String, u32>,
    ambiguous_toc_chapters: &HashSet<String>,
    chapter_hint: &str,
) -> Option<(u32, bool)> {
    let key = normalize_chapter_key(chapter_hint);
    if key.is_empty() {
        return None;
    }
    if let Some(&pg) = toc_chapters.get(&key) {
        return Some((pg, ambiguous_toc_chapters.contains(&key)));
    }
    parse_roman_value(&key).and_then(|v| {
        let arabic = v.to_string();
        toc_chapters
            .get(&arabic)
            .copied()
            .map(|pg| (pg, ambiguous_toc_chapters.contains(&arabic)))
    })
}

fn ensure_toc_loaded(doc: &PdfDocument<'_>, cache: &mut BookFolioCache) {
    if !cache.toc_loaded {
        cache.toc_loaded = true;
        let mut ranked = HashMap::new();
        collect_toc_chapters(&extract_toc_from_doc_pub(doc), &mut ranked);
        let mut chapters = HashMap::with_capacity(ranked.len());
        let mut ambiguous = HashSet::new();
        for (k, (_, _, pg, is_ambiguous)) in ranked {
            chapters.insert(k.clone(), pg);
            if is_ambiguous {
                ambiguous.insert(k);
            }
        }
        cache.toc_chapters = chapters;
        cache.ambiguous_toc_chapters = ambiguous;
    }
}

fn toc_chapter_page_with_ambiguity(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
    chapter_hint: &str,
) -> Option<(u32, bool)> {
    ensure_toc_loaded(doc, cache);
    lookup_chapter_with_ambiguity(
        &cache.toc_chapters,
        &cache.ambiguous_toc_chapters,
        chapter_hint,
    )
}

fn toc_chapter_page(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
    chapter_hint: &str,
) -> Option<u32> {
    toc_chapter_page_with_ambiguity(doc, cache, chapter_hint).map(|(pg, _)| pg)
}

fn ensure_pdf_page_labels(
    doc: &PdfDocument<'_>,
    cache: &mut BookFolioCache,
) -> Result<(), PdfError> {
    if cache.page_labels_loaded {
        return Ok(());
    }
    let page_count = doc.pages().len() as u32;
    cache.page_labels_loaded = true;
    if page_count == 0 {
        return Ok(());
    }

    // Fast 3-page probe avoids loading thousands of pages when /PageLabels is absent.
    let mut has_label = false;
    for p in [0u32, page_count / 2, page_count - 1] {
        if load_page(doc, p)
            .ok()
            .is_some_and(|pg| pg.label().is_some_and(|s| !s.trim().is_empty()))
        {
            has_label = true;
            break;
        }
    }
    if !has_label {
        cache.has_any_pdf_labels = false;
        return Ok(());
    }

    let mut labels = Vec::with_capacity(page_count as usize);
    for p in 0..page_count {
        labels.push(load_page(doc, p).ok().and_then(|pg| {
            pg.label()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        }));
    }
    cache.has_any_pdf_labels = labels.iter().any(Option::is_some);
    cache.page_labels = labels;
    Ok(())
}

/// Resolves a printed page label and/or chapter hint against a loaded `PdfDocument`:
/// 1. Embedded PDF `/PageLabels` (exact),
/// 2. Printed margin folio detection with sparse-anchor search (exact or nearest approximate),
/// 3. PDF TOC chapter matching (exact for chapter-only, approximate fallback for textless PDFs),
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

    if let Some(needle) = clean_label {
        ensure_pdf_page_labels(doc, cache)?;
        if cache.has_any_pdf_labels {
            if let Some((mut p, is_ambiguous)) = find_label_match(&cache.page_labels, needle, None)
            {
                if is_ambiguous
                    && let Some(ch) = clean_chapter
                    && let Some(ch_idx) = toc_chapter_page(doc, cache, ch)
                    && let Some((guided_p, _)) =
                        find_label_match(&cache.page_labels, needle, Some(ch_idx))
                {
                    p = guided_p;
                }
                return Ok(Some(if is_ambiguous {
                    approx(p, PageResolutionSource::Labels)
                } else {
                    exact(p, PageResolutionSource::Labels)
                }));
            }
            if let ParsedTarget::Numeric(target_key) = parse_target(needle)
                && target_key.sub > 0
            {
                let base_label = target_key.base.to_string();
                if let Some((mut p, is_ambiguous)) =
                    find_label_match(&cache.page_labels, &base_label, None)
                {
                    if is_ambiguous
                        && let Some(ch) = clean_chapter
                        && let Some(ch_idx) = toc_chapter_page(doc, cache, ch)
                        && let Some((guided_p, _)) =
                            find_label_match(&cache.page_labels, &base_label, Some(ch_idx))
                    {
                        p = guided_p;
                    }
                    return Ok(Some(approx(p, PageResolutionSource::Labels)));
                }
            }
            return Ok(None);
        }

        return match parse_target(needle) {
            ParsedTarget::Numeric(target_key) => {
                if let Some(mut res) = locate_numeric_page(doc, cache, target_key, clean_chapter)? {
                    if cache.has_numbering_reset && res.source == PageResolutionSource::Margin {
                        res.approximate = true;
                    }
                    return Ok(Some(res));
                }
                if let Some(ch) = clean_chapter
                    && let Some(ch_idx) = toc_chapter_page(doc, cache, ch)
                {
                    return Ok(Some(approx(ch_idx.min(max_idx), PageResolutionSource::Toc)));
                }
                let raw_idx =
                    (i64::from(target_key.base) - 1).saturating_add(i64::from(page_label_offset));
                Ok(Some(approx(
                    raw_idx.clamp(0, i64::from(max_idx)) as u32,
                    PageResolutionSource::Offset,
                )))
            }
            ParsedTarget::Roman(val) => Ok(Some(
                locate_roman_page(doc, cache, val)?.unwrap_or_else(|| {
                    approx(
                        (i64::from(val) - 1).clamp(0, i64::from(max_idx)) as u32,
                        PageResolutionSource::Offset,
                    )
                }),
            )),
            ParsedTarget::Other => Ok(clean_chapter
                .and_then(|ch| toc_chapter_page(doc, cache, ch))
                .map(|ch_idx| approx(ch_idx.min(max_idx), PageResolutionSource::Toc))),
        };
    }

    if let Some(ch) = clean_chapter {
        return Ok(Some(match toc_chapter_page_with_ambiguity(doc, cache, ch) {
            Some((ch_idx, true)) => approx(ch_idx.min(max_idx), PageResolutionSource::Toc),
            Some((ch_idx, false)) => exact(ch_idx.min(max_idx), PageResolutionSource::Toc),
            None => approx(0, PageResolutionSource::Offset),
        }));
    }

    Ok(None)
}
