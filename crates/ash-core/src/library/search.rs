use crate::db::fts::{fold_vietnamese_search_text, normalize_vietnamese_nfc};
use crate::library::pdf_engine::{PdfCharBox, PdfPageTextLayout};
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

const MAX_HITS_PER_PAGE: usize = 64;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedRect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfSearchHit {
    pub page_index: u32,
    pub page_label: Option<String>,
    pub snippet: String,
    pub rects: Vec<NormalizedRect>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfSearchBatchResult {
    pub query: String,
    pub scanned_pages: u32,
    pub next_page_index: Option<u32>,
    pub done: bool,
    pub cancelled: bool,
    pub hits: Vec<PdfSearchHit>,
}

fn collapse_whitespace(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_ws = true;
    for ch in input.chars() {
        if ch.is_whitespace() {
            if !prev_ws {
                out.push(' ');
                prev_ws = true;
            }
        } else {
            out.push(ch);
            prev_ws = false;
        }
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

fn has_vietnamese_diacritics_or_d_stroke(nfc_input: &str) -> bool {
    nfc_input
        .chars()
        .any(|ch| matches!(ch, 'đ' | 'Đ') || ch.nfd().any(is_combining_mark))
}

fn normalize_for_search(text: &str, diacritic_sensitive: bool) -> String {
    let collapsed = collapse_whitespace(text);
    if collapsed.is_empty() {
        return String::new();
    }
    if diacritic_sensitive {
        normalize_vietnamese_nfc(&collapsed).to_lowercase()
    } else {
        fold_vietnamese_search_text(&collapsed)
    }
}

pub(super) fn merge_matched_rects(spans: &[&PdfCharBox]) -> Vec<NormalizedRect> {
    let mut merged: Vec<NormalizedRect> = Vec::new();
    for span in spans {
        if !span.x.is_finite() || !span.y.is_finite() || !span.w.is_finite() || !span.h.is_finite()
        {
            continue;
        }
        let x = span.x.clamp(0.0, 1.0);
        let y = span.y.clamp(0.0, 1.0);
        let w = span.w.clamp(0.0, 1.0 - x);
        let h = span.h.clamp(0.0, 1.0 - y);
        if w <= 0.0 || h <= 0.0 {
            continue;
        }

        if let Some(prev) = merged.last_mut() {
            let ref_h = prev.h.max(h);
            let same_line = (y - prev.y).abs() <= ref_h * 0.65
                && ((y + h) - (prev.y + prev.h)).abs() <= ref_h * 0.65;
            let prev_right = prev.x + prev.w;
            let right = x + w;
            let contiguous_horizontally =
                x >= prev.x - ref_h * 0.5 && (x - prev_right) <= ref_h * 2.5;
            if same_line && contiguous_horizontally {
                let new_x = prev.x.min(x);
                let new_y = prev.y.min(y);
                let new_r = prev_right.max(right);
                let new_b = (prev.y + prev.h).max(y + h);
                prev.x = new_x;
                prev.y = new_y;
                prev.w = (new_r - new_x).clamp(0.0, 1.0 - new_x);
                prev.h = (new_b - new_y).clamp(0.0, 1.0 - new_y);
                continue;
            }
        }

        merged.push(NormalizedRect { x, y, w, h });
    }
    merged
}

fn build_hit_snippet(spans: &[PdfCharBox], first_idx: usize, last_idx: usize) -> String {
    let start = first_idx.saturating_sub(6);
    let end = (last_idx + 9).min(spans.len());
    let mut parts = Vec::with_capacity(end.saturating_sub(start));
    for span in &spans[start..end] {
        let trimmed = span.text.trim();
        if !trimmed.is_empty() {
            parts.push(trimmed);
        }
    }
    let joined = normalize_vietnamese_nfc(&parts.join(" "));
    let mut out = String::new();
    if start > 0 {
        out.push_str("...");
    }
    out.push_str(&joined);
    if end < spans.len() {
        out.push_str("...");
    }
    out
}

pub(crate) fn search_page_layout_with_boxes(
    layout: &PdfPageTextLayout,
    page_label: Option<&str>,
    query: &str,
) -> Vec<PdfSearchHit> {
    let nfc_query = normalize_vietnamese_nfc(query);
    let collapsed_query = collapse_whitespace(&nfc_query);
    if collapsed_query.is_empty() {
        return Vec::new();
    }

    let diacritic_sensitive = has_vietnamese_diacritics_or_d_stroke(&collapsed_query);
    let needle = normalize_for_search(&collapsed_query, diacritic_sensitive);
    if needle.is_empty() {
        return Vec::new();
    }

    let mut haystack = String::new();
    let mut span_ranges: Vec<(usize, usize, usize)> = Vec::with_capacity(layout.spans.len());
    for (span_idx, span) in layout.spans.iter().enumerate() {
        let norm = normalize_for_search(&span.text, diacritic_sensitive);
        if norm.is_empty() {
            continue;
        }
        if !haystack.is_empty() {
            haystack.push(' ');
        }
        let start = haystack.len();
        haystack.push_str(&norm);
        let end = haystack.len();
        span_ranges.push((start, end, span_idx));
    }

    if haystack.is_empty() {
        return Vec::new();
    }

    let mut hits = Vec::new();
    let page_label_owned = page_label
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    for (match_start, _) in haystack.match_indices(&needle) {
        if hits.len() >= MAX_HITS_PER_PAGE {
            break;
        }
        let match_end = match_start + needle.len();
        let upper = span_ranges.partition_point(|&(b_start, _, _)| b_start < match_end);
        let matched_span_indices: Vec<usize> = span_ranges[..upper]
            .iter()
            .rev()
            .take_while(|&&(_, b_end, _)| b_end > match_start)
            .map(|&(_, _, idx)| idx)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();

        if matched_span_indices.is_empty() {
            continue;
        }

        let matched_boxes: Vec<&PdfCharBox> = matched_span_indices
            .iter()
            .map(|&idx| &layout.spans[idx])
            .collect();
        let rects = merge_matched_rects(&matched_boxes);
        if rects.is_empty() {
            continue;
        }

        let first_idx = matched_span_indices[0];
        let last_idx = *matched_span_indices
            .last()
            .expect("matched_span_indices is non-empty");
        let snippet = build_hit_snippet(&layout.spans, first_idx, last_idx);

        hits.push(PdfSearchHit {
            page_index: layout.page_index,
            page_label: page_label_owned.clone(),
            snippet,
            rects,
        });
    }

    hits
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_layout(spans: Vec<(&str, f32, f32, f32, f32)>) -> PdfPageTextLayout {
        PdfPageTextLayout {
            page_index: 2,
            width_pt: 612.0,
            height_pt: 792.0,
            spans: spans
                .into_iter()
                .map(|(text, x, y, w, h)| PdfCharBox {
                    text: text.to_string(),
                    x,
                    y,
                    w,
                    h,
                })
                .collect(),
            links: Vec::new(),
        }
    }

    #[test]
    fn matches_folded_vietnamese_and_merges_same_line_rects() {
        let layout = sample_layout(vec![
            ("Đặt", 0.10, 0.20, 0.05, 0.02),
            ("nội", 0.16, 0.20, 0.04, 0.02),
            ("khí", 0.21, 0.20, 0.04, 0.02),
            ("quản", 0.26, 0.20, 0.06, 0.02),
            ("khó", 0.33, 0.20, 0.04, 0.02),
        ]);

        let hits = search_page_layout_with_boxes(&layout, Some("iv"), "dat noi khi quan");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].page_index, 2);
        assert_eq!(hits[0].page_label.as_deref(), Some("iv"));
        assert_eq!(hits[0].rects.len(), 1);
        let r = &hits[0].rects[0];
        assert!((r.x - 0.10).abs() < 1e-5);
        assert!((r.w - 0.22).abs() < 1e-5);
        assert!(hits[0].snippet.contains("Đặt nội khí quản khó"));
    }

    #[test]
    fn diacritic_query_matches_nfd_and_excludes_unaccented() {
        let nfd_dat = "Đa\u{0306}\u{0323}t";
        let nfd_noi = "no\u{0302}\u{0323}i";
        let layout = sample_layout(vec![
            (nfd_dat, 0.10, 0.20, 0.05, 0.02),
            (nfd_noi, 0.16, 0.20, 0.04, 0.02),
            ("dat", 0.30, 0.20, 0.04, 0.02),
            ("noi", 0.35, 0.20, 0.04, 0.02),
        ]);

        let hits = search_page_layout_with_boxes(&layout, None, "đặt nội");
        assert_eq!(hits.len(), 1);
        assert!((hits[0].rects[0].x - 0.10).abs() < 1e-5);
        assert!(search_page_layout_with_boxes(&layout, None, "đạt nọi").is_empty());
    }

    #[test]
    fn keeps_separate_rects_across_line_breaks_and_ignores_blank_query() {
        let layout = sample_layout(vec![
            ("Propofol", 0.78, 0.10, 0.12, 0.02),
            ("infusion", 0.10, 0.15, 0.12, 0.02),
        ]);

        assert!(search_page_layout_with_boxes(&layout, None, "   ").is_empty());

        let hits = search_page_layout_with_boxes(&layout, None, "propofol infusion");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].rects.len(), 2);
    }
}
