use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use uuid::Uuid;

use crate::db::fts::{fold_vietnamese_search_text, normalize_vietnamese_nfc};
use crate::knowledge::term_index::is_valid_roman_numeral;
use crate::library::{CitationPageLookupRequest, LibraryBookRecord, PdfEngine};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedCitation {
    pub raw: String,
    pub book_hint: String,
    pub printed_page: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pdf_page: Option<u32>,
    pub chapter_hint: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedCitation {
    pub book_id: String,
    pub book_title: String,
    pub page_index: u32,
    pub printed_page: Option<String>,
    pub confidence: &'static str,
    #[serde(default)]
    pub page_approximate: bool,
}

fn collapse_spaces(input: &str) -> String {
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

pub(crate) fn parse_roman_value(s: &str) -> Option<u32> {
    let lower = s.trim().to_ascii_lowercase();
    if !is_valid_roman_numeral(&lower) {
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
    Some(total)
}

fn slice_after_folded_prefix(nfc: &str, prefix_len: usize) -> &str {
    let folded = fold_vietnamese_search_text(nfc);
    if nfc.is_char_boundary(prefix_len)
        && folded.len() >= prefix_len
        && fold_vietnamese_search_text(&nfc[..prefix_len]) == folded[..prefix_len]
    {
        return &nfc[prefix_len..];
    }
    let mut cut = nfc.len();
    for (idx, ch) in nfc.char_indices() {
        let end = idx + ch.len_utf8();
        if fold_vietnamese_search_text(&nfc[..end]).len() >= prefix_len {
            cut = end;
            break;
        }
    }
    &nfc[cut..]
}

fn split_citation_segments(nfc: &str) -> Vec<String> {
    let mut rough = Vec::new();
    for part in nfc.split([',', '·', '•', '|']) {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((left, right)) = trimmed.split_once(':') {
            let right_trimmed = right.trim();
            let right_folded = fold_vietnamese_search_text(right_trimmed);
            if extract_chapter_from_segment(right_trimmed).is_some()
                || starts_with_chapter_prefix(&right_folded).is_some_and(|(_, strict)| !strict)
                || starts_with_page_prefix(&right_folded).is_some()
                || extract_pdf_page_from_segment(right_trimmed).is_some()
                || extract_page_from_segment(right_trimmed).is_some()
            {
                if !left.trim().is_empty() {
                    rough.push(left.trim().to_string());
                }
                if !right_trimmed.is_empty() {
                    rough.push(right_trimmed.to_string());
                }
                continue;
            }
        }
        rough.push(trimmed.to_string());
    }
    rough
}

/// Splits a multi-source citation string on `;` outside parentheses.
pub fn split_reference_sources(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut paren_depth = 0usize;
    let mut start = 0usize;
    for (idx, ch) in trimmed.char_indices() {
        match ch {
            '(' => paren_depth += 1,
            ')' => paren_depth = paren_depth.saturating_sub(1),
            ';' if paren_depth == 0 => {
                let piece = trimmed[start..idx].trim();
                if !piece.is_empty() {
                    out.push(piece.to_string());
                }
                start = idx + ch.len_utf8();
            }
            _ => {}
        }
    }
    let tail = trimmed[start..].trim();
    if !tail.is_empty() {
        out.push(tail.to_string());
    }
    out
}

fn starts_with_word_prefix(folded: &str, prefixes: &[&str]) -> Option<usize> {
    for prefix in prefixes {
        if let Some(after) = folded.strip_prefix(prefix) {
            if prefix.ends_with('.') {
                if after.is_empty()
                    || after
                        .chars()
                        .next()
                        .is_some_and(|c| c.is_whitespace() || c.is_ascii_alphanumeric() || c == ':')
                {
                    return Some(prefix.len());
                }
            } else if after
                .chars()
                .next()
                .is_some_and(|c| c.is_whitespace() || matches!(c, ':' | '=' | '.' | '-'))
            {
                return Some(prefix.len());
            }
        }
    }
    None
}

fn starts_with_page_prefix(folded: &str) -> Option<usize> {
    const PAGE_PREFIXES: &[&str] = &[
        "pages", "page", "trang", "slides", "slide", "pp.", "pp", "pg.", "pg", "tr.", "tr", "p.", "p",
    ];
    for prefix in PAGE_PREFIXES {
        if let Some(after) = folded.strip_prefix(prefix) {
            if prefix.ends_with('.') {
                if after.is_empty()
                    || after
                        .chars()
                        .next()
                        .is_some_and(|c| c.is_whitespace() || c.is_ascii_alphanumeric())
                {
                    return Some(prefix.len());
                }
            } else if after
                .chars()
                .next()
                .is_some_and(|c| c.is_whitespace() || matches!(c, ':' | '='))
            {
                return Some(prefix.len());
            }
        }
    }
    None
}

fn starts_with_chapter_prefix(folded: &str) -> Option<(usize, bool)> {
    const CHAPTER_PREFIXES: &[(&str, bool)] = &[
        ("chapters", false),
        ("chapter", false),
        ("chuong", false),
        ("chap.", false),
        ("chap", false),
        ("ch.", false),
        ("ch", false),
        ("bai", true),
        ("muc", true),
    ];
    for &(prefix, require_num_or_roman) in CHAPTER_PREFIXES {
        if let Some(after) = folded.strip_prefix(prefix) {
            if prefix.ends_with('.') {
                if after.is_empty()
                    || after
                        .chars()
                        .next()
                        .is_some_and(|c| c.is_whitespace() || c.is_ascii_alphanumeric() || c == ':')
                {
                    return Some((prefix.len(), require_num_or_roman));
                }
            } else if after
                .chars()
                .next()
                .is_some_and(|c| c.is_whitespace() || matches!(c, ':' | '-'))
            {
                return Some((prefix.len(), require_num_or_roman));
            }
        }
    }
    None
}

fn strip_electronic_page_suffix(token: &str) -> &str {
    let Some(dot_idx) = token.rfind('.') else {
        return token;
    };
    let prefix = &token[..dot_idx];
    let suffix = &token[dot_idx + 1..];
    if !prefix.is_empty()
        && suffix.len() >= 2
        && suffix.as_bytes()[0].eq_ignore_ascii_case(&b'e')
        && suffix[1..].bytes().all(|b| b.is_ascii_digit())
    {
        prefix
    } else {
        token
    }
}

fn normalize_thousands_page_digits(token: &str) -> Option<String> {
    let mut parts = token.split('.');
    let first = parts.next()?;
    if !(1..=3).contains(&first.len())
        || !first.bytes().all(|b| b.is_ascii_digit())
        || first.as_bytes()[0] == b'0'
    {
        return None;
    }
    let mut out = String::with_capacity(token.len());
    out.push_str(first);
    let mut saw_group = false;
    for group in parts {
        if group.len() != 3 || !group.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        out.push_str(group);
        saw_group = true;
    }
    saw_group.then_some(out)
}

fn strip_following_pages_suffix(token: &str) -> &str {
    for suffix in ["ff", "FF", "Ff", "f", "F"] {
        if let Some(base) = token.strip_suffix(suffix)
            && !base.is_empty()
            && base.as_bytes()[0].is_ascii_digit()
            && base.as_bytes()[0] != b'0'
            && (base.bytes().all(|b| b.is_ascii_digit())
                || normalize_thousands_page_digits(base).is_some())
        {
            return base;
        }
    }
    token
}

fn normalize_numeric_page_token(token: &str) -> String {
    let without_ff = strip_following_pages_suffix(token);
    let base = strip_electronic_page_suffix(without_ff);
    let e_suffix = &without_ff[base.len()..];
    if let Some(digits) = normalize_thousands_page_digits(base) {
        format!("{digits}{e_suffix}")
    } else {
        without_ff.to_string()
    }
}

fn extract_first_page_token(raw_tail: &str) -> Option<String> {
    let trimmed = raw_tail.trim_start_matches(|c: char| {
        c.is_whitespace() || matches!(c, ':' | '=' | '.')
    });
    if trimmed.is_empty() {
        return None;
    }

    let first_chunk = trimmed
        .split(|c: char| c.is_whitespace() || matches!(c, ',' | ';' | ')' | ']'))
        .next()
        .unwrap_or("")
        .trim_end_matches(['.', ',', ';', ':', ')']);
    if first_chunk.is_empty() {
        return None;
    }

    // Handle page ranges like "1142-1145", "1374-1397.e3", "1.098–1.102", "814/815", or "xiv–xvi"
    // by taking the start page, while keeping single electronic pages ("1397.e2"), alphanumeric
    // section-page labels ("A-12", "C-12", "I-12", "D-5"), non-range slashes ("12/2024"), and
    // fallback numeric tokens ("68.6", "123a") intact so they never silently drop to chapter-only
    // exact matches or leak into book_hint.
    let candidate = if let Some((left, right)) = first_chunk.split_once(['-', '–', '—']) {
        let left_norm = normalize_numeric_page_token(left);
        let right_norm = normalize_numeric_page_token(right);
        let left_clean = strip_electronic_page_suffix(&left_norm);
        let right_clean = strip_electronic_page_suffix(&right_norm);
        let left_lower = left_clean.to_ascii_lowercase();
        let right_lower = right_clean.to_ascii_lowercase();
        let both_digits = !left_clean.is_empty()
            && !right_clean.is_empty()
            && left_clean.bytes().all(|b| b.is_ascii_digit())
            && right_clean.bytes().all(|b| b.is_ascii_digit());
        let both_roman =
            is_valid_roman_numeral(&left_lower) && is_valid_roman_numeral(&right_lower);
        if both_digits {
            left_norm
        } else if both_roman {
            left_clean.to_string()
        } else {
            normalize_numeric_page_token(first_chunk)
        }
    } else if let Some((left, right)) = first_chunk.split_once('/') {
        let left_norm = normalize_numeric_page_token(left);
        let right_norm = normalize_numeric_page_token(right);
        let left_clean = strip_electronic_page_suffix(&left_norm);
        let right_clean = strip_electronic_page_suffix(&right_norm);
        let is_valid_slash_range = !left_clean.is_empty()
            && !right_clean.is_empty()
            && left_clean.bytes().all(|b| b.is_ascii_digit())
            && right_clean.bytes().all(|b| b.is_ascii_digit())
            && matches!(
                (left_clean.parse::<u32>(), right_clean.parse::<u32>()),
                (Ok(l), Ok(r)) if l >= 1 && r > l && r - l <= 50
            );
        if is_valid_slash_range {
            left_norm
        } else {
            normalize_numeric_page_token(first_chunk)
        }
    } else {
        normalize_numeric_page_token(first_chunk)
    };

    let candidate_lower = candidate.to_ascii_lowercase();
    let is_numeric_start = candidate.bytes().next().is_some_and(|b| b.is_ascii_digit());
    let is_roman = is_valid_roman_numeral(&candidate_lower);
    let is_section_page = candidate.bytes().next().is_some_and(|b| b.is_ascii_alphabetic())
        && candidate.bytes().any(|b| b.is_ascii_digit())
        && candidate.len() <= 8;

    if is_numeric_start || is_roman || is_section_page {
        Some(candidate)
    } else {
        None
    }
}

fn extract_pdf_page_from_segment(seg: &str) -> Option<u32> {
    let nfc = normalize_vietnamese_nfc(seg.trim());
    let folded = fold_vietnamese_search_text(&nfc);
    let tok_tail = if let Some(prefix_len) = starts_with_word_prefix(&folded, &["pdf"]) {
        let after_pdf = slice_after_folded_prefix(&nfc, prefix_len)
            .trim_start_matches(|c: char| c.is_whitespace() || matches!(c, ':' | '.' | '='));
        if after_pdf.is_empty() {
            return None;
        }
        let after_folded = fold_vietnamese_search_text(after_pdf);
        if let Some(page_prefix_len) = starts_with_page_prefix(&after_folded) {
            slice_after_folded_prefix(after_pdf, page_prefix_len)
        } else {
            after_pdf
        }
    } else {
        let page_prefix_len = starts_with_page_prefix(&folded)?;
        let matched_page_prefix = &folded[..page_prefix_len];
        if matches!(matched_page_prefix, "slide" | "slides") {
            return None;
        }
        let after_page = slice_after_folded_prefix(&nfc, page_prefix_len)
            .trim_start_matches(|c: char| c.is_whitespace() || matches!(c, ':' | '='));
        let after_page_folded = fold_vietnamese_search_text(after_page);
        let pdf_len = starts_with_word_prefix(&after_page_folded, &["pdf"])?;
        slice_after_folded_prefix(after_page, pdf_len)
    };
    let token = extract_first_page_token(tok_tail)?;
    token.parse::<u32>().ok().filter(|&n| n >= 1)
}

fn extract_page_from_segment(seg: &str) -> Option<String> {
    if extract_pdf_page_from_segment(seg).is_some() {
        return None;
    }
    let nfc = normalize_vietnamese_nfc(seg.trim());
    let folded = fold_vietnamese_search_text(&nfc);
    let working_nfc = if let Some(book_len) = starts_with_word_prefix(&folded, &["book"]) {
        let after_book = slice_after_folded_prefix(&nfc, book_len)
            .trim_start_matches(|c: char| c.is_whitespace() || matches!(c, ':' | '='));
        if after_book.is_empty() {
            return None;
        }
        after_book
    } else {
        nfc.as_str()
    };
    let working_folded = fold_vietnamese_search_text(working_nfc);
    let prefix_len = starts_with_page_prefix(&working_folded)?;
    let matched_prefix = &working_folded[..prefix_len];
    let raw_tail = slice_after_folded_prefix(working_nfc, prefix_len);
    let tail = if matches!(matched_prefix, "trang" | "tr." | "tr") {
        let trimmed_tail = raw_tail.trim_start();
        let trimmed_folded = fold_vietnamese_search_text(trimmed_tail);
        if let Some(after_in) = trimmed_folded.strip_prefix("in")
            && after_in
                .chars()
                .next()
                .is_some_and(|c| c.is_whitespace() || matches!(c, ':' | '='))
        {
            slice_after_folded_prefix(trimmed_tail, 2)
        } else {
            raw_tail
        }
    } else {
        raw_tail
    };
    extract_first_page_token(tail)
}

fn extract_chapter_from_segment(seg: &str) -> Option<String> {
    let nfc = normalize_vietnamese_nfc(seg.trim());
    let folded = fold_vietnamese_search_text(&nfc);
    let (prefix_len, require_num_or_roman) = starts_with_chapter_prefix(&folded)?;
    let tail = slice_after_folded_prefix(&nfc, prefix_len);

    let cleaned = tail
        .trim_start_matches(|c: char| c.is_whitespace() || matches!(c, ':' | '.' | '-' | '–' | '—'))
        .trim_end_matches(['.', ',', ';']);
    if cleaned.is_empty() {
        return None;
    }

    let first_tok = cleaned
        .split(|c: char| c.is_whitespace() || matches!(c, ':' | '-' | '–' | '—'))
        .next()
        .unwrap_or("")
        .trim();
    let candidate = if first_tok.is_empty() {
        cleaned
    } else {
        first_tok
    };
    if require_num_or_roman {
        let valid_num_or_roman = candidate.bytes().next().is_some_and(|b| b.is_ascii_digit())
            || is_valid_roman_numeral(&candidate.to_ascii_lowercase());
        if !valid_num_or_roman {
            return None;
        }
    }
    Some(candidate.to_string())
}

fn is_edition_or_volume_segment(seg: &str) -> bool {
    let folded = collapse_spaces(&fold_vietnamese_search_text(seg));
    if folded.is_empty() {
        return true;
    }
    let clean = folded.trim_matches(|c: char| matches!(c, '(' | ')' | '.' | ','));
    if clean.len() == 4
        && clean.bytes().all(|b| b.is_ascii_digit())
        && (1900..=2100).contains(&clean.parse::<u32>().unwrap_or(0))
    {
        return true;
    }
    if clean.ends_with('e')
        && clean.len() >= 2
        && clean[..clean.len() - 1]
            .bytes()
            .all(|b| b.is_ascii_digit())
    {
        return true;
    }
    let words: Vec<&str> = clean
        .split_whitespace()
        .map(|w| w.trim_matches('.'))
        .filter(|w| !w.is_empty())
        .collect();
    if words.is_empty() {
        return true;
    }
    if words.len() <= 5 && (clean.contains("tai ban") || clean.contains("xuat ban")) {
        return true;
    }

    // Standalone edition segments like "9th ed.", "2nd edition", "ed. 9", "revised ed.", "(Fifth Edition)"
    let has_ed_word = words.iter().any(|&w| matches!(w, "ed" | "edition"));
    if has_ed_word && words.len() <= 4 {
        let all_edition_tokens = words.iter().all(|&w| {
            matches!(
                w,
                "ed" | "edition"
                    | "revised"
                    | "rev"
                    | "updated"
                    | "international"
                    | "global"
                    | "american"
                    | "first"
                    | "second"
                    | "third"
                    | "fourth"
                    | "fifth"
                    | "sixth"
                    | "seventh"
                    | "eighth"
                    | "ninth"
                    | "tenth"
                    | "eleventh"
                    | "twelfth"
            ) || w.bytes().all(|b| b.is_ascii_digit())
                || is_ordinal_edition_token(w)
        });
        if all_edition_tokens {
            return true;
        }
    }

    // Volume segments like "Vol. 2", "Volume II", "Tập 1" (avoid matching titles like "Volume Overload")
    words.len() == 2
        && matches!(words[0], "vol" | "volume" | "tap")
        && words.get(1).is_some_and(|&w| {
            w.bytes().all(|b| b.is_ascii_digit()) || is_valid_roman_numeral(w)
        })
}

fn find_last_ascii_ci_marker(haystack: &str, markers: &[&str]) -> Option<usize> {
    let mut best: Option<usize> = None;
    for marker in markers {
        for (byte_idx, _) in haystack.char_indices() {
            if let Some(sub) = haystack.get(byte_idx..byte_idx + marker.len())
                && sub.eq_ignore_ascii_case(marker)
            {
                best = Some(best.map_or(byte_idx, |prev| prev.max(byte_idx)));
            }
        }
    }
    best
}

fn strip_inline_trailing_markers(
    segment: &str,
) -> (String, Option<String>, Option<String>, Option<u32>) {
    // Handle comma-less references such as "Bài giảng Gây mê Hồi sức Chương 4 tr. xiv".
    // Never match bare " pdf " here so years/editions like "Book PDF 2025, Ch. 28" stay in book_hint.
    let mut working = segment.trim().to_string();
    let mut found_page = None;
    let mut found_pdf_page = None;
    let mut found_chapter = None;

    if let Some(pos) = find_last_ascii_ci_marker(
        &working,
        &[" pp.", " p.", " pages ", " page ", " trang ", " tr."],
    ) {
        let tail = &working[pos + 1..];
        if let Some(pdf_num) = extract_pdf_page_from_segment(tail) {
            found_pdf_page = Some(pdf_num);
            working = working[..pos].trim_end().to_string();
        } else if let Some(page) = extract_page_from_segment(tail) {
            found_page = Some(page);
            working = working[..pos].trim_end().to_string();
        }
    }

    if let Some(pos) = find_last_ascii_ci_marker(
        &working,
        &[" chapter ", " chap.", " ch."],
    ) {
        let tail = &working[pos + 1..];
        if let Some(ch) = extract_chapter_from_segment(tail) {
            found_chapter = Some(ch);
            working = working[..pos].trim_end().to_string();
        }
    } else {
        // Also match Vietnamese "Chương <N>" at the end without requiring ASCII-only prefix
        for (byte_idx, ch) in working.char_indices().rev() {
            if ch.is_whitespace() {
                let tail = working[byte_idx..].trim_start();
                if let Some(chapter) = extract_chapter_from_segment(tail) {
                    found_chapter = Some(chapter);
                    working = working[..byte_idx].trim_end().to_string();
                    break;
                }
            }
        }
    }

    (working, found_chapter, found_page, found_pdf_page)
}

fn cross_reference_prefix_len(folded: &str) -> Option<usize> {
    const PREFIXES: &[&str] = &[
        "doi chieu them",
        "xem them",
        "tham khao them",
        "see also",
        "cf.",
    ];
    for &p in PREFIXES {
        if let Some(after) = folded.strip_prefix(p)
            && after
                .chars()
                .next()
                .is_some_and(|c| c.is_whitespace() || matches!(c, ':' | ','))
        {
            return Some(p.len());
        }
    }
    None
}

fn find_matching_rparen(s: &str, open_idx: usize) -> Option<usize> {
    let mut depth = 0usize;
    for (idx, ch) in s[open_idx..].char_indices() {
        match ch {
            '(' => depth += 1,
            ')' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return Some(open_idx + idx);
                }
            }
            _ => {}
        }
    }
    None
}

fn has_explicit_page(s: &str) -> bool {
    let parsed = parse_raw_without_cross_ref_strip(s.trim());
    parsed.printed_page.is_some() || parsed.pdf_page.is_some()
}

/// Applies the single cross-reference clause rule (`đối chiếu thêm`, `xem thêm`,
/// `tham khảo thêm`, `see also`, `cf.`): drops the clause (whether parenthesized or
/// after a top-level delimiter) if and only if the preceding text already contains
/// an explicit printed or PDF page; otherwise leaves the text untouched like `main`.
fn strip_cross_references_after_page(nfc: &str) -> String {
    let mut out = String::with_capacity(nfc.len());
    let mut cursor = 0usize;
    let mut unclosed_depth = 0usize;
    while cursor < nfc.len() {
        let ch = nfc[cursor..].chars().next().unwrap();
        let ch_len = ch.len_utf8();
        if ch == '(' && unclosed_depth == 0 {
            if let Some(close_idx) = find_matching_rparen(nfc, cursor) {
                let inner = nfc[cursor + 1..close_idx].trim();
                let inner_folded = fold_vietnamese_search_text(inner);
                if cross_reference_prefix_len(&inner_folded).is_some() && has_explicit_page(&out) {
                    cursor = close_idx + 1;
                    continue;
                }
                out.push_str(&nfc[cursor..=close_idx]);
                cursor = close_idx + 1;
                continue;
            }
            unclosed_depth += 1;
        } else if ch == '(' {
            unclosed_depth += 1;
        } else if ch == ')' {
            unclosed_depth = unclosed_depth.saturating_sub(1);
        } else if unclosed_depth == 0 && matches!(ch, '.' | ',' | '·' | '•' | '|') {
            let rest = nfc[cursor + ch_len..].trim_start();
            if !rest.is_empty() {
                let rest_folded = fold_vietnamese_search_text(rest);
                if cross_reference_prefix_len(&rest_folded).is_some() && has_explicit_page(&out) {
                    return out.trim_end().to_string();
                }
            }
        }
        out.push(ch);
        cursor += ch_len;
    }
    out.trim_end().to_string()
}

fn extract_and_strip_paren_locators(input: &str) -> (String, Option<String>, Option<u32>) {
    let mut top_spans = Vec::new();
    let mut depth = 0usize;
    let mut open_idx = 0usize;
    for (idx, ch) in input.char_indices() {
        if ch == '(' {
            if depth == 0 {
                open_idx = idx;
            }
            depth += 1;
        } else if ch == ')' && depth > 0 {
            depth -= 1;
            if depth == 0 {
                top_spans.push((open_idx, idx + 1));
            }
        }
    }

    if top_spans.is_empty() {
        return (input.to_string(), None, None);
    }

    let mut printed_page: Option<String> = None;
    let mut pdf_page: Option<u32> = None;
    let mut remove_spans = Vec::new();

    for (start, end) in top_spans {
        let inner = input[start + 1..end - 1].trim();
        let inner_folded = fold_vietnamese_search_text(inner);
        let is_doi_or_url = inner_folded.starts_with("doi/url:")
            || inner_folded.starts_with("doi:")
            || inner_folded.starts_with("url:");
        let mut matched_locator = false;

        for sub in inner.split([',', ';']) {
            let trimmed = sub.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(pdf_num) = extract_pdf_page_from_segment(trimmed) {
                if pdf_page.is_none() {
                    pdf_page = Some(pdf_num);
                }
                matched_locator = true;
            } else if let Some(page) = extract_page_from_segment(trimmed) {
                if printed_page.is_none() {
                    printed_page = Some(page);
                }
                matched_locator = true;
            }
        }

        if matched_locator || is_doi_or_url {
            remove_spans.push((start, end));
        }
    }

    if remove_spans.is_empty() {
        return (input.to_string(), printed_page, pdf_page);
    }

    let mut stripped = String::with_capacity(input.len());
    let mut cursor = 0usize;
    for (start, end) in remove_spans {
        if cursor < start {
            stripped.push_str(&input[cursor..start]);
        }
        cursor = end;
    }
    if cursor < input.len() {
        stripped.push_str(&input[cursor..]);
    }

    (collapse_spaces(&stripped), printed_page, pdf_page)
}

fn strip_trailing_emdash_metadata(input: &str) -> (String, Option<String>, Option<u32>) {
    let Some(em_idx) = input.rfind('—') else {
        return (input.to_string(), None, None);
    };
    let tail = input[em_idx + '—'.len_utf8()..].trim();
    if tail.is_empty() {
        return (input[..em_idx].trim_end().to_string(), None, None);
    }

    let first_part = tail.split([',', ';']).next().unwrap_or("").trim();
    let folded = fold_vietnamese_search_text(first_part);
    let is_rec_code = folded.starts_with('r')
        && folded.as_bytes().get(1).is_some_and(|b| b.is_ascii_digit());
    let is_meta = is_rec_code
        || starts_with_word_prefix(
            &folded,
            &[
                "slides", "slide", "pdf", "book", "table", "tables", "fig.", "fig", "figure",
                "box", "pp.", "pp", "p.", "p", "tr.", "tr", "trang",
            ],
        )
        .is_some();

    if !is_meta {
        return (input.to_string(), None, None);
    }

    let pdf_page = extract_pdf_page_from_segment(first_part);
    let printed_page = if pdf_page.is_none() {
        extract_page_from_segment(first_part)
    } else {
        None
    };

    (input[..em_idx].trim_end().to_string(), printed_page, pdf_page)
}

fn trim_unmatched_trailing_rparen(mut s: &str) -> &str {
    loop {
        let trimmed = s.trim_end();
        if let Some(without_rparen) = trimmed.strip_suffix(')') {
            let open_count = trimmed.bytes().filter(|&b| b == b'(').count();
            let close_count = trimmed.bytes().filter(|&b| b == b')').count();
            if close_count > open_count {
                s = without_rparen;
                continue;
            }
        }
        return trimmed;
    }
}

fn parse_raw_without_cross_ref_strip(nfc: &str) -> ParsedCitation {
    if nfc.is_empty() {
        return ParsedCitation {
            raw: String::new(),
            book_hint: String::new(),
            printed_page: None,
            pdf_page: None,
            chapter_hint: None,
        };
    }

    let (without_parens, paren_printed_page, paren_pdf_page) =
        extract_and_strip_paren_locators(nfc);
    let (working, em_printed_page, em_pdf_page) = strip_trailing_emdash_metadata(&without_parens);

    let mut printed_page = paren_printed_page.or(em_printed_page);
    let mut pdf_page = paren_pdf_page.or(em_pdf_page);
    let mut chapter_hint: Option<String> = None;
    let mut book_parts = Vec::new();
    let mut saw_metadata = false;

    let segments = split_citation_segments(&working);
    for seg in segments {
        if let Some(pdf_num) = extract_pdf_page_from_segment(&seg) {
            if pdf_page.is_none() {
                pdf_page = Some(pdf_num);
            }
            saw_metadata = true;
            continue;
        }
        if let Some(page) = extract_page_from_segment(&seg) {
            if printed_page.is_none() {
                printed_page = Some(page);
            }
            saw_metadata = true;
            continue;
        }
        if let Some(chapter) = extract_chapter_from_segment(&seg) {
            if chapter_hint.is_none() {
                chapter_hint = Some(chapter);
            }
            saw_metadata = true;
            continue;
        }
        if is_edition_or_volume_segment(&seg) {
            saw_metadata = true;
            continue;
        }

        if !saw_metadata {
            let (stripped, inline_ch, inline_pg, inline_pdf) = strip_inline_trailing_markers(&seg);
            if chapter_hint.is_none() {
                chapter_hint = inline_ch;
            }
            if printed_page.is_none() {
                printed_page = inline_pg;
            }
            if pdf_page.is_none() {
                pdf_page = inline_pdf;
            }
            let cleaned = trim_unmatched_trailing_rparen(&stripped)
                .trim_end_matches([',', ';', ':', '·', '-', '—'])
                .trim();
            if !cleaned.is_empty() {
                book_parts.push(cleaned.to_string());
            }
        }
    }

    let book_hint = trim_unmatched_trailing_rparen(&book_parts.join(", ")).to_string();
    ParsedCitation {
        raw: String::new(),
        book_hint,
        printed_page,
        pdf_page,
        chapter_hint,
    }
}

fn parse_single_reference_source(raw: &str) -> ParsedCitation {
    let nfc_full = normalize_vietnamese_nfc(raw.trim());
    let nfc = strip_cross_references_after_page(&nfc_full);
    let mut parsed = parse_raw_without_cross_ref_strip(&nfc);
    parsed.raw = raw.to_string();
    parsed
}

/// Parses every source entry in a multi-source (`;`-separated) citation string.
pub fn parse_reference_sources(raw: &str) -> Vec<ParsedCitation> {
    split_reference_sources(raw)
        .into_iter()
        .map(|entry| parse_single_reference_source(&entry))
        .collect()
}

/// Parses the primary source entry of a citation string.
pub fn parse_reference_source(raw: &str) -> ParsedCitation {
    let sources = split_reference_sources(raw);
    let Some(first) = sources.into_iter().next() else {
        return ParsedCitation {
            raw: raw.to_string(),
            book_hint: String::new(),
            printed_page: None,
            pdf_page: None,
            chapter_hint: None,
        };
    };
    let mut parsed = parse_single_reference_source(&first);
    parsed.raw = raw.to_string();
    parsed
}

fn normalize_citation_keys(input: &str) -> (String, String) {
    let folded = fold_vietnamese_search_text(input);
    let mut compact = String::with_capacity(folded.len());
    let mut split_words = String::with_capacity(folded.len());
    let mut prev_compact_ws = true;
    let mut prev_split_ws = true;

    for ch in folded.chars() {
        if ch.is_alphanumeric() {
            compact.push(ch);
            split_words.push(ch);
            prev_compact_ws = false;
            prev_split_ws = false;
        } else if matches!(ch, '\'' | '\u{2018}' | '\u{2019}') {
            // Strip apostrophes in compact ("Miller's" -> "millers") and treat as separator in split_words ("miller s").
            if !prev_split_ws {
                split_words.push(' ');
                prev_split_ws = true;
            }
        } else {
            if !prev_compact_ws {
                compact.push(' ');
                prev_compact_ws = true;
            }
            if !prev_split_ws {
                split_words.push(' ');
                prev_split_ws = true;
            }
        }
    }

    (
        compact.trim().to_string(),
        split_words.trim().to_string(),
    )
}

fn contains_whole_phrase(haystack: &str, needle: &str) -> bool {
    if haystack.is_empty() || needle.is_empty() {
        return false;
    }
    if haystack == needle {
        return true;
    }
    let bytes = haystack.as_bytes();
    for (pos, _) in haystack.match_indices(needle) {
        let end = pos + needle.len();
        let left_ok = pos == 0 || bytes[pos - 1] == b' ';
        let right_ok = end == bytes.len() || bytes[end] == b' ';
        if left_ok && right_ok {
            return true;
        }
    }
    false
}

fn is_citation_stopword(tok: &str) -> bool {
    if matches!(
        tok,
        "ed" | "edition"
            | "the"
            | "of"
            | "and"
            | "in"
            | "for"
            | "to"
            | "a"
            | "an"
            | "va"
            | "cua"
            | "cho"
            | "trong"
            | "tap"
            | "vol"
            | "volume"
            | "ch"
            | "chapter"
            | "chuong"
            | "bai"
            | "muc"
            | "p"
            | "pp"
            | "tr"
            | "trang"
            | "page"
            | "pages"
            | "book"
            | "pdf"
            | "slide"
            | "slides"
    ) {
        return true;
    }
    is_ordinal_edition_token(tok)
}

fn is_ordinal_edition_token(tok: &str) -> bool {
    let lower = tok.trim_end_matches('.').to_ascii_lowercase();
    for suffix in ["st", "nd", "rd", "th"] {
        if let Some(num) = lower.strip_suffix(suffix)
            && !num.is_empty()
            && num.bytes().all(|b| b.is_ascii_digit())
        {
            return true;
        }
    }
    false
}

fn strip_trailing_edition(input: &str) -> String {
    let mut working = input.trim().to_string();
    loop {
        let trimmed = working.trim_end_matches(|c: char| c.is_whitespace() || matches!(c, ',' | '.'));
        if trimmed.is_empty() {
            return String::new();
        }

        // Strip trailing parenthesized edition like "(Fifth Edition)" or "(10th Ed.)"
        if trimmed.ends_with(')')
            && let Some(open_idx) = trimmed.rfind('(')
        {
            let before = trimmed[..open_idx].trim();
            let inside = &trimmed[open_idx + 1..trimmed.len() - 1];
            if !before.is_empty() && is_edition_or_volume_segment(inside) {
                working = before.to_string();
                continue;
            }
        }

        let words: Vec<&str> = trimmed.split_whitespace().collect();
        if words.len() >= 3 {
            let last_two = format!("{} {}", words[words.len() - 2], words[words.len() - 1]);
            if is_edition_or_volume_segment(&last_two) {
                let prefix = trimmed[..trimmed.len() - last_two.len()]
                    .trim_end_matches(|c: char| c.is_whitespace() || matches!(c, ',' | '.'));
                if !prefix.is_empty() {
                    working = prefix.to_string();
                    continue;
                }
            }
        }
        if words.len() >= 2 {
            let last_one = words[words.len() - 1];
            if is_edition_or_volume_segment(last_one) {
                let prefix = trimmed[..trimmed.len() - last_one.len()]
                    .trim_end_matches(|c: char| c.is_whitespace() || matches!(c, ',' | '.'));
                if !prefix.is_empty() {
                    working = prefix.to_string();
                    continue;
                }
            }
        }

        return trimmed.to_string();
    }
}

fn score_book_match(
    hint_compact: &str,
    hint_words: &str,
    hint_base_compact: &str,
    hint_base_words: &str,
    raw_compact: &str,
    raw_words: &str,
    book: &LibraryBookRecord,
) -> Option<(u32, usize, &'static str)> {
    let (title_compact, title_words) = normalize_citation_keys(&book.title);
    let parsed_title = parse_reference_source(&book.title);
    let title_stripped = strip_trailing_edition(&parsed_title.book_hint);
    let (title_base_compact, title_base_words) = normalize_citation_keys(&title_stripped);

    if !hint_compact.is_empty() && title_compact == hint_compact {
        return Some((400, hint_compact.len(), "exact"));
    }

    if !hint_base_compact.is_empty()
        && (title_compact == hint_base_compact
            || (!title_base_compact.is_empty() && title_base_compact == hint_base_compact))
    {
        return Some((390, hint_base_compact.len(), "exact"));
    }

    let mut best_alias_match: Option<(u32, usize, &'static str)> = None;
    for alias in &book.citation_aliases {
        let (alias_compact, alias_words) = normalize_citation_keys(alias);
        if alias_compact.is_empty() {
            continue;
        }
        let candidate = if !hint_compact.is_empty() && alias_compact == hint_compact {
            Some((360, alias_compact.len(), "alias"))
        } else if !hint_base_compact.is_empty() && alias_compact == hint_base_compact {
            Some((350, alias_compact.len(), "alias"))
        } else if alias_compact.len() >= 3
            && (contains_whole_phrase(hint_compact, &alias_compact)
                || contains_whole_phrase(hint_base_compact, &alias_compact)
                || contains_whole_phrase(raw_compact, &alias_compact)
                || contains_whole_phrase(hint_words, &alias_words)
                || contains_whole_phrase(hint_base_words, &alias_words)
                || contains_whole_phrase(raw_words, &alias_words))
        {
            Some((280, alias_compact.len(), "alias"))
        } else if (hint_compact.len() >= 4
            && (contains_whole_phrase(&alias_compact, hint_compact)
                || contains_whole_phrase(&alias_words, hint_words)))
            || (hint_base_compact.len() >= 4
                && (contains_whole_phrase(&alias_compact, hint_base_compact)
                    || contains_whole_phrase(&alias_words, hint_base_words)))
        {
            Some((260, hint_compact.len().max(hint_base_compact.len()), "alias"))
        } else {
            None
        };

        if let Some((tier, tie_len, confidence)) = candidate
            && best_alias_match
                .is_none_or(|(best_tier, best_len, _)| (tier, tie_len) > (best_tier, best_len))
        {
            best_alias_match = Some((tier, tie_len, confidence));
        }
    }
    if best_alias_match.is_some() {
        return best_alias_match;
    }

    if (hint_compact.len() >= 4
        && (contains_whole_phrase(&title_compact, hint_compact)
            || contains_whole_phrase(&title_words, hint_words)
            || contains_whole_phrase(hint_compact, &title_base_compact)
            || contains_whole_phrase(hint_words, &title_base_words)))
        || (hint_base_compact.len() >= 4
            && (contains_whole_phrase(&title_compact, hint_base_compact)
                || contains_whole_phrase(&title_words, hint_base_words)
                || contains_whole_phrase(hint_base_compact, &title_base_compact)
                || contains_whole_phrase(hint_base_words, &title_base_words)))
    {
        let matched_len = hint_base_compact
            .len()
            .max(4)
            .min(title_base_compact.len().max(4));
        return Some((240, matched_len, "partial"));
    }

    // Token overlap fallback: require >= 2 matching content tokens covering >= 75% of hint tokens
    // to avoid jumping to an unrelated textbook.
    let overlap_source = if !hint_base_words.is_empty() {
        hint_base_words
    } else {
        hint_words
    };
    let hint_tokens: Vec<&str> = overlap_source
        .split_whitespace()
        .filter(|t| t.len() >= 2 && !is_citation_stopword(t))
        .collect();
    if hint_tokens.len() >= 2 {
        let (authors_compact, authors_words) = normalize_citation_keys(&book.authors);
        let mut combined_words =
            format!("{title_words} {title_compact} {authors_words} {authors_compact}");
        for alias in &book.citation_aliases {
            let (ac, aw) = normalize_citation_keys(alias);
            combined_words.push(' ');
            combined_words.push_str(&ac);
            combined_words.push(' ');
            combined_words.push_str(&aw);
        }
        let book_tokens: Vec<&str> = combined_words.split_whitespace().collect();
        let matched_count = hint_tokens
            .iter()
            .filter(|ht| book_tokens.contains(ht))
            .count();
        if matched_count >= 2 && matched_count * 100 >= hint_tokens.len() * 75 {
            let score = 100 + u32::try_from(matched_count).unwrap_or(0) * 10;
            return Some((score, matched_count, "partial"));
        }
    }

    None
}

fn safe_book_pdf_path(data_root: Option<&Path>, book: &LibraryBookRecord) -> Option<PathBuf> {
    let root = data_root?;
    let safe_rel = ash_storage::validate_safe_rel_path(&book.file_rel_path).ok()?;
    let candidate = root.join(safe_rel);
    let expected_dir = root.join("library").join("books");
    if candidate.parent() != Some(expected_dir.as_path()) {
        return None;
    }
    Some(candidate)
}

fn resolve_page_index_for_book(
    book: &LibraryBookRecord,
    pdf_page: Option<u32>,
    printed_label: Option<&str>,
    chapter_hint: Option<&str>,
    pdf_engine: Option<&PdfEngine>,
    data_root: Option<&Path>,
) -> (u32, bool) {
    let max_page_idx = book.page_count.saturating_sub(1);
    let raw_label = printed_label.map(str::trim).filter(|s| !s.is_empty());
    let raw_chapter = chapter_hint.map(str::trim).filter(|s| !s.is_empty());

    if let Some(pdf_num) = pdf_page
        && pdf_num >= 1
    {
        let pdf_out_of_bounds = book.page_count > 0 && pdf_num > book.page_count;
        let pdf_idx = pdf_num.saturating_sub(1).min(max_page_idx);
        if let Some(label) = raw_label
            && let Some(engine) = pdf_engine
            && let Ok(book_uuid) = Uuid::parse_str(&book.id)
        {
            let file_path = safe_book_pdf_path(data_root, book);
            let file_sha = (!book.file_sha256.trim().is_empty()).then_some(book.file_sha256.as_str());
            match engine.resolve_citation_page(CitationPageLookupRequest {
                book_id: book_uuid,
                file_path: file_path.as_deref(),
                file_sha256: file_sha,
                printed_label: Some(label),
                chapter_hint: raw_chapter,
                page_label_offset: book.page_label_offset,
            }) {
                Ok(Some(resolved)) if !resolved.approximate => {
                    let printed_idx = resolved.page_index.min(max_page_idx);
                    let mismatch = pdf_out_of_bounds || printed_idx != pdf_idx;
                    return (printed_idx, mismatch);
                }
                Ok(Some(_)) | Ok(None) => {
                    return (pdf_idx, true);
                }
                Err(_) if file_path.is_some() => {
                    return (pdf_idx, true);
                }
                Err(_) => {}
            }
        }
        return (pdf_idx, pdf_out_of_bounds);
    }

    if raw_label.is_none() && raw_chapter.is_none() {
        return (0, false);
    }

    if let Some(engine) = pdf_engine
        && let Ok(book_uuid) = Uuid::parse_str(&book.id)
    {
        let file_path = safe_book_pdf_path(data_root, book);
        let file_sha = (!book.file_sha256.trim().is_empty()).then_some(book.file_sha256.as_str());
        match engine.resolve_citation_page(CitationPageLookupRequest {
            book_id: book_uuid,
            file_path: file_path.as_deref(),
            file_sha256: file_sha,
            printed_label: raw_label,
            chapter_hint: raw_chapter,
            page_label_offset: book.page_label_offset,
        }) {
            Ok(Some(resolved)) => {
                return (resolved.page_index.min(max_page_idx), resolved.approximate);
            }
            Ok(None) if raw_label.is_some() && raw_chapter.is_some() => {
                if let Ok(Some(ch_resolved)) =
                    engine.resolve_citation_page(CitationPageLookupRequest {
                        book_id: book_uuid,
                        file_path: file_path.as_deref(),
                        file_sha256: file_sha,
                        printed_label: None,
                        chapter_hint: raw_chapter,
                        page_label_offset: book.page_label_offset,
                    })
                    && !ch_resolved.approximate
                {
                    return (ch_resolved.page_index.min(max_page_idx), true);
                }
            }
            _ => {}
        }
    }

    if let Some(label) = raw_label {
        let numeric_base = strip_electronic_page_suffix(label);
        if let Ok(printed_num) = numeric_base.parse::<i64>()
            && printed_num >= 1
        {
            let raw_idx = (printed_num - 1).saturating_add(i64::from(book.page_label_offset));
            return (raw_idx.clamp(0, i64::from(max_page_idx)) as u32, true);
        }

        if let Some(roman_num) = parse_roman_value(label)
            && roman_num >= 1
        {
            let raw_idx = i64::from(roman_num) - 1;
            return (raw_idx.clamp(0, i64::from(max_page_idx)) as u32, true);
        }
    }

    (0, true)
}

pub fn resolve_citation_against_books(
    raw_reference: &str,
    books: &[LibraryBookRecord],
    pdf_engine: Option<&PdfEngine>,
) -> Option<ResolvedCitation> {
    resolve_citation_against_books_in_dir(raw_reference, books, pdf_engine, None)
}

pub fn resolve_citation_against_books_in_dir(
    raw_reference: &str,
    books: &[LibraryBookRecord],
    pdf_engine: Option<&PdfEngine>,
    data_root: Option<&Path>,
) -> Option<ResolvedCitation> {
    if books.is_empty() || raw_reference.trim().is_empty() {
        return None;
    }

    let parsed_entries = parse_reference_sources(raw_reference);
    type CitationMatchCandidate<'a> = (
        u32,
        usize,
        std::cmp::Reverse<usize>,
        &'static str,
        &'a LibraryBookRecord,
        &'a ParsedCitation,
    );
    let mut best: Option<CitationMatchCandidate<'_>> = None;

    for (source_idx, parsed) in parsed_entries.iter().enumerate() {
        let (hint_compact, hint_words) = normalize_citation_keys(&parsed.book_hint);
        let hint_stripped = strip_trailing_edition(&parsed.book_hint);
        let (hint_base_compact, hint_base_words) = normalize_citation_keys(&hint_stripped);
        let raw_nfc = normalize_vietnamese_nfc(parsed.raw.trim());
        let primary_raw = strip_cross_references_after_page(&raw_nfc);
        let (raw_compact, raw_words) = normalize_citation_keys(&primary_raw);
        if hint_compact.is_empty() && raw_compact.is_empty() {
            continue;
        }

        for book in books {
            let Some((tier, tie_len, confidence)) = score_book_match(
                &hint_compact,
                &hint_words,
                &hint_base_compact,
                &hint_base_words,
                &raw_compact,
                &raw_words,
                book,
            ) else {
                continue;
            };
            let cand_rank = (tier, tie_len, std::cmp::Reverse(source_idx));
            let replace = match best {
                None => true,
                Some((best_tier, best_tie, best_idx, _, _, _)) => {
                    cand_rank > (best_tier, best_tie, best_idx)
                }
            };
            if replace {
                best = Some((
                    tier,
                    tie_len,
                    std::cmp::Reverse(source_idx),
                    confidence,
                    book,
                    parsed,
                ));
            }
        }
    }

    let (_, _, _, confidence, matched_book, winning_parsed) = best?;
    let (page_index, page_approximate) = resolve_page_index_for_book(
        matched_book,
        winning_parsed.pdf_page,
        winning_parsed.printed_page.as_deref(),
        winning_parsed.chapter_hint.as_deref(),
        pdf_engine,
        data_root,
    );
    let printed_page = winning_parsed
        .printed_page
        .clone()
        .or_else(|| winning_parsed.pdf_page.map(|p| format!("PDF {p}")));

    Some(ResolvedCitation {
        book_id: matched_book.id.clone(),
        book_title: matched_book.title.clone(),
        page_index,
        printed_page,
        confidence,
        page_approximate,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_various_english_and_vietnamese_citation_formats() {
        let p1 = parse_reference_source("Miller's Anesthesia, 9th ed., Ch. 35 · tr. 1142");
        assert_eq!(p1.book_hint, "Miller's Anesthesia");
        assert_eq!(p1.chapter_hint.as_deref(), Some("35"));
        assert_eq!(p1.printed_page.as_deref(), Some("1142"));

        let p2 = parse_reference_source("Barash Clinical Anesthesia, 8e, pp. 310-315");
        assert_eq!(p2.book_hint, "Barash Clinical Anesthesia");
        assert_eq!(p2.printed_page.as_deref(), Some("310"));
        assert_eq!(p2.chapter_hint, None);

        let p3 = parse_reference_source("J. P. Barash, Clinical Anesthesia, Ch. 5");
        assert_eq!(p3.book_hint, "J. P. Barash, Clinical Anesthesia");
        assert_eq!(p3.chapter_hint.as_deref(), Some("5"));
        assert_eq!(p3.printed_page, None);

        let p4 = parse_reference_source("Bài giảng Gây mê Hồi sức: Chương IV, trang 215");
        assert_eq!(p4.book_hint, "Bài giảng Gây mê Hồi sức");
        assert_eq!(p4.chapter_hint.as_deref(), Some("IV"));
        assert_eq!(p4.printed_page.as_deref(), Some("215"));

        let p5 = parse_reference_source("Gây mê cơ bản, tr. 10");
        assert_eq!(p5.book_hint, "Gây mê cơ bản");
        assert_eq!(p5.printed_page.as_deref(), Some("10"));

        let p6 = parse_reference_source("Bài giảng Gây mê Hồi sức Chương 4 tr. xiv");
        assert_eq!(p6.book_hint, "Bài giảng Gây mê Hồi sức");
        assert_eq!(p6.chapter_hint.as_deref(), Some("4"));
        assert_eq!(p6.printed_page.as_deref(), Some("xiv"));
    }

    #[test]
    fn parses_real_gmhs_multi_source_and_paren_citations() {
        let m1 = parse_reference_source(
            "Miller's Anesthesia 10th Ed, Ch. 44: Perioperative Acid–Base Balance (book pp. 1374-1397.e3)",
        );
        assert_eq!(m1.book_hint, "Miller's Anesthesia 10th Ed");
        assert_eq!(m1.chapter_hint.as_deref(), Some("44"));
        assert_eq!(m1.printed_page.as_deref(), Some("1374"));
        assert_eq!(m1.pdf_page, None);

        let m2 = parse_reference_source("Miller's Anesthesia 10th Ed, Ch. 13 (tr. 276)");
        assert_eq!(m2.book_hint, "Miller's Anesthesia 10th Ed");
        assert_eq!(m2.chapter_hint.as_deref(), Some("13"));
        assert_eq!(m2.printed_page.as_deref(), Some("276"));
        assert_eq!(m2.pdf_page, None);

        let mm = parse_reference_source(
            "Morgan & Mikhail's Clinical Anesthesiology 7th Ed, Ch. 27: Anesthesia for Neurosurgery (PDF pp. 966-996)",
        );
        assert_eq!(
            mm.book_hint,
            "Morgan & Mikhail's Clinical Anesthesiology 7th Ed"
        );
        assert_eq!(mm.chapter_hint.as_deref(), Some("27"));
        assert_eq!(mm.printed_page, None);
        assert_eq!(mm.pdf_page, Some(966));

        let ox = parse_reference_source(
            "Oxford Handbook of Anaesthesia 5th Ed, Ch. 21: Neurosurgery (pp. 557-588, PDF 578-609)",
        );
        assert_eq!(ox.book_hint, "Oxford Handbook of Anaesthesia 5th Ed");
        assert_eq!(ox.chapter_hint.as_deref(), Some("21"));
        assert_eq!(ox.printed_page.as_deref(), Some("557"));
        assert_eq!(ox.pdf_page, Some(578));

        let gt = parse_reference_source(
            "Giáo trình Gây mê Hồi sức (ĐHYK Phạm Ngọc Thạch), Bài 9: ĐẠI CƯƠNG GÂY TÊ (PDF pp. 83-91)",
        );
        assert_eq!(gt.book_hint, "Giáo trình Gây mê Hồi sức (ĐHYK Phạm Ngọc Thạch)");
        assert_eq!(gt.chapter_hint.as_deref(), Some("9"));
        assert_eq!(gt.pdf_page, Some(83));

        let slide1 = parse_reference_source(
            "Rối loạn cân bằng kiềm – toan - PGS.TS.BS Nguyễn Thị Thanh - ĐHYK Phạm Ngọc Thạch · Slide 14, 32, 33",
        );
        assert_eq!(slide1.printed_page.as_deref(), Some("14"));
        assert_eq!(slide1.pdf_page, None);

        let slide2 = parse_reference_source(
            "Cập nhật điều trị tăng áp lực nội sọ - BS.CK2 Nguyễn Ngọc Anh - 2026) — Slide 14",
        );
        assert_eq!(
            slide2.book_hint,
            "Cập nhật điều trị tăng áp lực nội sọ - BS.CK2 Nguyễn Ngọc Anh - 2026"
        );
        assert_eq!(slide2.printed_page.as_deref(), Some("14"));

        let dc = parse_reference_source(
            "Đại cương về vô cảm - Bộ môn GMHS - ĐHYK Phạm Ngọc Thạch · PDF pp. 5-19",
        );
        assert_eq!(dc.pdf_page, Some(5));
        assert_eq!(dc.printed_page, None);

        let sccm = parse_reference_source(
            "SCCM / ESICM (Surviving Sepsis Campaign) (2021), Surviving Sepsis Campaign: International Guidelines for Management of Sepsis and Septic Shock 2021 (DOI/URL: 10.1007/s00134-021-06506-y, PDF pp. 1-67)",
        );
        assert_eq!(sccm.pdf_page, Some(1));

        let multi = split_reference_sources(
            "Cập nhật điều trị tăng áp lực nội sọ - BS.CK2 Nguyễn Ngọc Anh - 2026 · Slide 22; De Moraes FM et al. (Neurocrit Care 2022;37(1):219-227); Miller's Anesthesia 10th Ed., Ch. 80",
        );
        assert_eq!(multi.len(), 3);
        assert_eq!(
            multi[1],
            "De Moraes FM et al. (Neurocrit Care 2022;37(1):219-227)"
        );
    }

    #[test]
    fn preserves_existing_qbank_and_non_page_citation_forms() {
        for (raw, exp_book, exp_ch, exp_printed, exp_pdf) in [
            (
                "Miller's Anesthesia 10th Ed, Ch. 44 (tr. 1397.e2)",
                "Miller's Anesthesia 10th Ed",
                Some("44"),
                Some("1397.e2"),
                None,
            ),
            (
                "Miller's Anesthesia 10th Ed., Ch. 80",
                "Miller's Anesthesia 10th Ed.",
                Some("80"),
                None,
                None,
            ),
            (
                "Morgan & Mikhail's Clinical Anesthesiology, Chương 9, Thuốc mê tĩnh mạch, mục Propofol, PDF 240. Bảng 9–3, PDF 236, để đối chiếu bối cảnh.",
                "Morgan & Mikhail's Clinical Anesthesiology",
                Some("9"),
                None,
                Some(240),
            ),
            (
                "DAS 2025 guidelines for management of unanticipated difficult tracheal intubation in adults, Kế hoạch A–D, tr. 291–292 về B và C. DOI 10.1016/j.bja.2025.10.006",
                "DAS 2025 guidelines for management of unanticipated difficult tracheal intubation in adults, Kế hoạch A–D",
                None,
                Some("291"),
                None,
            ),
            (
                "Miller's Anesthesia 10, Chương 68, Bảng 68.6",
                "Miller's Anesthesia 10",
                Some("68"),
                None,
                None,
            ),
            (
                "Morgan & Mikhail's Clinical Anesthesiology, Chương 17, Hình 17-2, Hình 17–2",
                "Morgan & Mikhail's Clinical Anesthesiology",
                Some("17"),
                None,
                None,
            ),
            (
                "A simplified risk score, DOI 10.1016/j.bja.2025.10.006, 10.1097/00000542-199909000-00022",
                "A simplified risk score, DOI 10.1016/j.bja.2025.10.006, 10.1097/00000542-199909000-00022",
                None,
                None,
                None,
            ),
            (
                "Propofol injection, emulsion, Mục 1, 3, 5, 6 và 12.1. Set ID 548d5192-2e5e-4c1b-8f17-940b6e791ae5",
                "Propofol injection, emulsion",
                Some("1"),
                None,
                None,
            ),
            (
                "Test Book, PDF 10.1016, PDF 68.6",
                "Test Book, PDF 10.1016, PDF 68.6",
                None,
                None,
                None,
            ),
        ] {
            let p = parse_reference_source(raw);
            assert_eq!(p.book_hint, exp_book, "book_hint for {raw:?}");
            assert_eq!(p.chapter_hint.as_deref(), exp_ch, "chapter_hint for {raw:?}");
            assert_eq!(p.printed_page.as_deref(), exp_printed, "printed_page for {raw:?}");
            assert_eq!(p.pdf_page, exp_pdf, "pdf_page for {raw:?}");
        }
    }

    #[test]
    fn parses_printed_in_thousands_dots_tr_pdf_and_all_r1_locations() {
        for (raw, exp_printed, exp_pdf) in [
            ("Miller's Anesthesia, Chương 28, tr. in 814", Some("814"), None),
            ("Miller's Anesthesia, trang in 814–816", Some("814"), None),
            ("Miller's Anesthesia Chương 28 tr. in 814", Some("814"), None),
            ("Miller's Anesthesia, PDF 1.098", None, Some(1098)),
            ("Miller's Anesthesia, PDF 1.098–1.102", None, Some(1098)),
            ("Miller's Anesthesia, tr. in 1.098", Some("1098"), None),
            ("Miller's Anesthesia, tr. in 1.397.e2", Some("1397.e2"), None),
            ("Morgan & Mikhail, tr. PDF 370–371", None, Some(370)),
            ("Morgan & Mikhail, trang PDF 1.098", None, Some(1098)),
            ("Test Book, tr. 68.6", Some("68.6"), None),
            ("Test Book, tr. 10.1016", Some("10.1016"), None),
            ("Test Book, tr. in 68.6", Some("68.6"), None),
            ("Test Book, PDF 0.125", None, None),
            ("Test Book, PDF 1234.567", None, None),
        ] {
            let p = parse_reference_source(raw);
            assert_eq!(p.printed_page.as_deref(), exp_printed, "printed_page for {raw:?}");
            assert_eq!(p.pdf_page, exp_pdf, "pdf_page for {raw:?}");
        }

        // Exhaustive check across ALL 12 locations in crates/ash-core/src/resources/r1/*.json
        let r1_files = [
            ("apfel.json", include_str!("../resources/r1/apfel.json")),
            ("das.json", include_str!("../resources/r1/das.json")),
            ("ibw.json", include_str!("../resources/r1/ibw.json")),
            ("last.json", include_str!("../resources/r1/last.json")),
            ("mh.json", include_str!("../resources/r1/mh.json")),
            ("pro.json", include_str!("../resources/r1/pro.json")),
            ("rcuk.json", include_str!("../resources/r1/rcuk.json")),
        ];
        let mut actual = Vec::new();
        for (file, raw_json) in r1_files {
            let val: serde_json::Value = serde_json::from_str(raw_json).unwrap();
            for s in val["payload"]["sources"].as_array().unwrap() {
                let sid = s["sourceId"].as_str().unwrap();
                let title = s["title"].as_str().unwrap();
                let loc = s["location"].as_str().unwrap();
                let raw_ref = format!("{title}, {loc}");
                let parsed = parse_reference_source(&raw_ref);
                actual.push((
                    file,
                    sid.to_string(),
                    parsed.chapter_hint,
                    parsed.printed_page,
                    parsed.pdf_page,
                ));
            }
        }
        assert_eq!(actual.len(), 12);
        type R1ParsedRow<'a> = (&'a str, String, Option<String>, Option<String>, Option<u32>);
        let expected: Vec<R1ParsedRow<'_>> = vec![
            ("apfel.json", "S1".into(), None, None, None),
            ("apfel.json", "S2".into(), Some("17".into()), None, Some(370)),
            ("das.json", "S1".into(), None, Some("291".into()), None),
            ("ibw.json", "S1".into(), None, None, None),
            ("ibw.json", "S2".into(), Some("28".into()), Some("814".into()), Some(1098)),
            ("last.json", "S1".into(), None, Some("1".into()), None),
            ("last.json", "S2".into(), None, None, None),
            ("mh.json", "S1".into(), None, None, None),
            ("mh.json", "S2".into(), None, None, None),
            ("pro.json", "S1".into(), Some("1".into()), None, None),
            ("pro.json", "S2".into(), Some("9".into()), None, Some(240)),
            ("rcuk.json", "S1".into(), None, Some("1".into()), None),
        ];
        assert_eq!(actual, expected);

        // Apfel S2 secondary sentence ("Đối chiếu thêm Miller… tr. in 2173") must not match Miller
        let apfel_s2 = "Morgan & Mikhail's Clinical Anesthesiology, Chương 17, mục PONV, tr. PDF 370–371, Hình 17–2. Đối chiếu thêm Miller’s Anesthesia 10, Chương 68, Bảng 68.6, tr. in 2173.";
        let miller = LibraryBookRecord {
            id: Uuid::new_v4().to_string(),
            title: "Miller's Anesthesia (10th Ed · VI)".into(),
            authors: String::new(),
            citation_aliases: vec!["Miller's Anesthesia".into(), "Miller".into()],
            page_label_offset: 144,
            file_rel_path: "library/books/miller.pdf".into(),
            file_sha256: "a".repeat(64),
            page_count: 3393,
            file_size_bytes: 0,
            highlight_count: 0,
            last_read_page_index: None,
            last_opened_ms: None,
            created_ms: 1,
            updated_ms: 1,
        };
        assert!(resolve_citation_against_books(apfel_s2, &[miller], None).is_none());
    }

    #[test]
    fn regression_review_1917463_parsing_and_cross_ref_cases() {
        type ParseExpect<'a> = (
            &'a str,
            &'a str,
            Option<&'a str>,
            Option<&'a str>,
            Option<u32>,
        );
        let cases: &[ParseExpect<'_>] = &[
            // 1. Page suffixes (f, ff), slash ranges, lettered pages, non-thousands decimals
            (
                "Miller's Anesthesia 10th Ed, Ch. 28, p. 814ff",
                "Miller's Anesthesia 10th Ed",
                Some("28"),
                Some("814"),
                None,
            ),
            (
                "Miller's Anesthesia 10th Ed, Ch. 28, p. 814f",
                "Miller's Anesthesia 10th Ed",
                Some("28"),
                Some("814"),
                None,
            ),
            (
                "Miller's Anesthesia 10th Ed, Ch. 28, p. 814/815",
                "Miller's Anesthesia 10th Ed",
                Some("28"),
                Some("814"),
                None,
            ),
            (
                "Miller's Anesthesia 10th Ed, p. 123ff",
                "Miller's Anesthesia 10th Ed",
                None,
                Some("123"),
                None,
            ),
            (
                "Miller's Anesthesia 10th Ed, p. 123a",
                "Miller's Anesthesia 10th Ed",
                None,
                Some("123a"),
                None,
            ),
            (
                "Miller's Anesthesia 10th Ed, p. 12/13",
                "Miller's Anesthesia 10th Ed",
                None,
                Some("12"),
                None,
            ),
            (
                "Miller's Anesthesia 10th Ed, Ch. 68, tr. 68.6",
                "Miller's Anesthesia 10th Ed",
                Some("68"),
                Some("68.6"),
                None,
            ),
            // 2. Cross-reference when no page preceded it: read string verbatim like main 160b3d4
            (
                "Miller's Anesthesia 10th Ed. Xem thêm Chương 28, tr. 814",
                "Miller's Anesthesia 10th Ed. Xem thêm",
                Some("28"),
                Some("814"),
                None,
            ),
            (
                "Miller's Anesthesia 10th Ed (xem thêm Chương 28, tr. 814)",
                "Miller's Anesthesia 10th Ed",
                None,
                Some("814"),
                None,
            ),
            (
                "Miller's Anesthesia 10th Ed (see also p. 814)",
                "Miller's Anesthesia 10th Ed (see also",
                None,
                Some("814"),
                None,
            ),
            // 4. "PDF <year>" inside book title must not become pdf_page
            (
                "Miller's Anesthesia 10th Ed PDF 2025, Ch. 28",
                "Miller's Anesthesia 10th Ed PDF 2025",
                Some("28"),
                None,
                None,
            ),
            // 5. Secondary cross-reference naming another book after comma
            (
                "Morgan & Mikhail, tr. PDF 370, đối chiếu thêm Miller’s Anesthesia 10, tr. in 814",
                "Morgan & Mikhail",
                None,
                None,
                Some(370),
            ),
        ];
        for &(raw, exp_book, exp_ch, exp_printed, exp_pdf) in cases {
            let p = parse_reference_source(raw);
            assert_eq!(p.book_hint, exp_book, "book_hint for {raw:?}");
            assert_eq!(p.chapter_hint.as_deref(), exp_ch, "chapter_hint for {raw:?}");
            assert_eq!(p.printed_page.as_deref(), exp_printed, "printed_page for {raw:?}");
            assert_eq!(p.pdf_page, exp_pdf, "pdf_page for {raw:?}");
        }

        // Comma-introduced cross-reference to Miller must not match Miller when queried per-book
        let comma_cross =
            "Morgan & Mikhail, tr. PDF 370, đối chiếu thêm Miller’s Anesthesia 10, tr. in 814";
        let miller = LibraryBookRecord {
            id: Uuid::new_v4().to_string(),
            title: "Miller's Anesthesia (10th Ed · VI)".into(),
            authors: String::new(),
            citation_aliases: vec!["Miller's Anesthesia".into(), "Miller".into()],
            page_label_offset: 144,
            file_rel_path: "library/books/miller.pdf".into(),
            file_sha256: "a".repeat(64),
            page_count: 3393,
            file_size_bytes: 0,
            highlight_count: 0,
            last_read_page_index: None,
            last_opened_ms: None,
            created_ms: 1,
            updated_ms: 1,
        };
        assert!(resolve_citation_against_books(comma_cross, &[miller], None).is_none());
    }

    #[test]
    fn regression_review_8bf7471_single_cross_ref_rule_and_slash_bounds() {
        type ParseExpect<'a> = (
            Option<&'a str>,
            Option<&'a str>,
            Option<u32>,
            &'a str,
        );
        let cases: &[ParseExpect<'_>] = &[
            (
                Some("28"),
                Some("814"),
                None,
                "Miller's Anesthesia 10th Ed. Xem thêm ở Chương 28, tr. 814",
            ),
            (
                None,
                Some("814"),
                None,
                "Miller's Anesthesia 10th Ed. Xem thêm tại trang 814",
            ),
            (
                None,
                Some("814"),
                None,
                "Miller's Anesthesia 10th Ed (xem thêm ở trang 814)",
            ),
            (
                None,
                Some("814"),
                None,
                "Miller's Anesthesia 10th Ed, xem thêm sơ đồ tr. 814",
            ),
            (
                None,
                Some("814"),
                None,
                "Miller's Anesthesia 10th Ed. See also the section on IBW, p. 814",
            ),
            (
                Some("28"),
                Some("814"),
                None,
                "Miller's Anesthesia 10th Ed, Chương 28, CF patients, tr. 814",
            ),
            (
                Some("9"),
                None,
                None,
                "Miller's Anesthesia 10th Ed, Chương 9 (xem thêm Chương 28)",
            ),
            (
                Some("9"),
                None,
                Some(240),
                "Morgan & Mikhail, Chương 9, PDF 240. Xem thêm tr. 814",
            ),
            (
                Some("9"),
                None,
                Some(240),
                "Morgan & Mikhail, Chương 9, PDF 240 (xem thêm tr. 814)",
            ),
            (
                None,
                None,
                Some(370),
                "Morgan & Mikhail, tr. PDF 370. Đối chiếu thêm Part A, tr. 814",
            ),
            (
                None,
                None,
                Some(370),
                "Morgan & Mikhail, tr. PDF 370. Đối chiếu thêm Box Hill, tr. 814",
            ),
            (
                None,
                None,
                Some(370),
                "Morgan & Mikhail, tr. PDF 370. Đối chiếu thêm Hình ảnh học, tr. 814",
            ),
            (
                None,
                None,
                Some(370),
                "Morgan & Mikhail, tr. PDF 370. Cf. Miller's Anesthesia, tr. in 814",
            ),
            (None, Some("12/2024"), None, "Miller's Anesthesia 10th Ed, p. 12/2024"),
            (None, Some("20/12"), None, "Miller's Anesthesia 10th Ed, p. 20/12"),
            (None, Some("10/61"), None, "Miller's Anesthesia 10th Ed, p. 10/61"),
            (None, Some("10"), None, "Miller's Anesthesia 10th Ed, p. 10/60"),
            (None, Some("5"), None, "Miller's Anesthesia 10th Ed, p. 5/7"),
        ];
        for &(exp_ch, exp_printed, exp_pdf, raw) in cases {
            let p = parse_reference_source(raw);
            assert_eq!(p.chapter_hint.as_deref(), exp_ch, "chapter_hint for {raw:?}");
            assert_eq!(p.printed_page.as_deref(), exp_printed, "printed_page for {raw:?}");
            assert_eq!(p.pdf_page, exp_pdf, "pdf_page for {raw:?}");
        }
    }
}
