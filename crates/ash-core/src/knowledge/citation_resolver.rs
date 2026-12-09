use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::db::fts::{fold_vietnamese_search_text, normalize_vietnamese_nfc};
use crate::knowledge::term_index::is_valid_roman_numeral;
use crate::library::{LibraryBookRecord, PdfEngine};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedCitation {
    pub raw: String,
    pub book_hint: String,
    pub printed_page: Option<String>,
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

fn parse_roman_value(s: &str) -> Option<u32> {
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

fn split_citation_segments(nfc: &str) -> Vec<String> {
    let mut rough = Vec::new();
    for part in nfc.split([',', ';', '·', '•', '|']) {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((left, right)) = trimmed.split_once(':') {
            let right_trimmed = right.trim();
            let right_folded = fold_vietnamese_search_text(right_trimmed);
            if starts_with_chapter_prefix(&right_folded).is_some()
                || starts_with_page_prefix(&right_folded).is_some()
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

fn starts_with_page_prefix(folded: &str) -> Option<usize> {
    const PAGE_PREFIXES: &[&str] = &[
        "pages", "page", "trang", "pp.", "pp", "pg.", "pg", "tr.", "tr", "p.", "p",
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

fn starts_with_chapter_prefix(folded: &str) -> Option<usize> {
    const CHAPTER_PREFIXES: &[&str] = &[
        "chapters", "chapter", "chuong", "chap.", "chap", "ch.", "ch",
    ];
    for prefix in CHAPTER_PREFIXES {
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
                .is_some_and(|c| c.is_whitespace() || matches!(c, ':' | '-'))
            {
                return Some(prefix.len());
            }
        }
    }
    None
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

    // Handle page ranges like "1142-1145" or "xiv–xvi" by taking the start page,
    // while keeping alphanumeric section-page labels like "A-12", "C-12", "I-12", "D-5" intact.
    let candidate = if let Some((left, right)) = first_chunk.split_once(['-', '–', '—']) {
        let left_lower = left.to_ascii_lowercase();
        let right_lower = right.to_ascii_lowercase();
        let both_digits = !left.is_empty()
            && !right.is_empty()
            && left.bytes().all(|b| b.is_ascii_digit())
            && right.bytes().all(|b| b.is_ascii_digit());
        let both_roman =
            is_valid_roman_numeral(&left_lower) && is_valid_roman_numeral(&right_lower);
        if both_digits || both_roman {
            left
        } else {
            first_chunk
        }
    } else {
        first_chunk
    };

    let candidate_lower = candidate.to_ascii_lowercase();
    let is_numeric_start = candidate.bytes().next().is_some_and(|b| b.is_ascii_digit());
    let is_roman = is_valid_roman_numeral(&candidate_lower);
    let is_section_page = candidate.bytes().next().is_some_and(|b| b.is_ascii_alphabetic())
        && candidate.bytes().any(|b| b.is_ascii_digit())
        && candidate.len() <= 8;

    if is_numeric_start || is_roman || is_section_page {
        Some(candidate.to_string())
    } else {
        None
    }
}

fn extract_page_from_segment(seg: &str) -> Option<String> {
    let nfc = normalize_vietnamese_nfc(seg.trim());
    let folded = fold_vietnamese_search_text(&nfc);
    let prefix_len = starts_with_page_prefix(&folded)?;
    // `folded` and `nfc` share ASCII prefix lengths for all page markers (`p.`, `pp.`, `tr.`, `trang`, `page`, `pages`, `pg.`).
    let tail = nfc.get(prefix_len..)?;
    extract_first_page_token(tail)
}

fn extract_chapter_from_segment(seg: &str) -> Option<String> {
    let nfc = normalize_vietnamese_nfc(seg.trim());
    let folded = fold_vietnamese_search_text(&nfc);
    let prefix_len = starts_with_chapter_prefix(&folded)?;

    // Advance past the matched word in `nfc` by matching folded token char-for-char or word count.
    let tail = if nfc.is_char_boundary(prefix_len)
        && fold_vietnamese_search_text(&nfc[..prefix_len]) == folded[..prefix_len]
    {
        &nfc[prefix_len..]
    } else {
        // Handles "Chương ..." where UTF-8 length of "Chương" (7 bytes) differs from "chuong" (6 bytes).
        let mut cut = 0usize;
        for (idx, ch) in nfc.char_indices() {
            let end = idx + ch.len_utf8();
            if fold_vietnamese_search_text(&nfc[..end]).len() >= prefix_len {
                cut = end;
                break;
            }
        }
        &nfc[cut..]
    };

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
    if first_tok.is_empty() {
        Some(cleaned.to_string())
    } else {
        Some(first_tok.to_string())
    }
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
    if clean.contains("tai ban") || clean.contains("xuat ban") {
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

    // Edition segments like "9th ed.", "2nd edition", "ed. 9", "revised ed."
    let has_ed_word = words.iter().any(|&w| matches!(w, "ed" | "edition"));
    if has_ed_word {
        let has_num_or_ord = words.iter().any(|&w| {
            w.bytes().next().is_some_and(|b| b.is_ascii_digit())
                || matches!(w, "revised" | "rev" | "updated" | "international")
        });
        if has_num_or_ord || words.len() <= 2 {
            return true;
        }
    }

    // Volume segments like "Vol. 2", "Volume II", "Tập 1" (avoid matching titles like "Volume Overload")
    matches!(words[0], "vol" | "volume" | "tap")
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

fn strip_inline_trailing_markers(segment: &str) -> (String, Option<String>, Option<String>) {
    // Handle comma-less references such as "Bài giảng Gây mê Hồi sức Chương 4 tr. xiv".
    let mut working = segment.trim().to_string();
    let mut found_page = None;
    let mut found_chapter = None;

    if let Some(pos) = find_last_ascii_ci_marker(
        &working,
        &[" pp.", " p.", " pages ", " page ", " trang ", " tr."],
    ) {
        let tail = &working[pos + 1..];
        if let Some(page) = extract_page_from_segment(tail) {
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

    (working, found_chapter, found_page)
}

pub fn parse_reference_source(raw: &str) -> ParsedCitation {
    let nfc = normalize_vietnamese_nfc(raw.trim());
    if nfc.is_empty() {
        return ParsedCitation {
            raw: raw.to_string(),
            book_hint: String::new(),
            printed_page: None,
            chapter_hint: None,
        };
    }

    let segments = split_citation_segments(&nfc);
    let mut book_parts = Vec::new();
    let mut printed_page: Option<String> = None;
    let mut chapter_hint: Option<String> = None;
    let mut saw_metadata = false;

    for seg in segments {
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
            let (stripped, inline_ch, inline_pg) = strip_inline_trailing_markers(&seg);
            if chapter_hint.is_none() {
                chapter_hint = inline_ch;
            }
            if printed_page.is_none() {
                printed_page = inline_pg;
            }
            let cleaned = stripped
                .trim_end_matches([',', ';', ':', '·', '-'])
                .trim();
            if !cleaned.is_empty() {
                book_parts.push(cleaned.to_string());
            }
        }
    }

    let book_hint = book_parts.join(", ");
    ParsedCitation {
        raw: raw.to_string(),
        book_hint,
        printed_page,
        chapter_hint,
    }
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
    matches!(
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
            | "p"
            | "pp"
            | "tr"
            | "trang"
            | "page"
            | "pages"
    )
}

fn score_book_match(
    hint_compact: &str,
    hint_words: &str,
    raw_compact: &str,
    raw_words: &str,
    book: &LibraryBookRecord,
) -> Option<(u32, usize, &'static str)> {
    let (title_compact, title_words) = normalize_citation_keys(&book.title);
    let parsed_title = parse_reference_source(&book.title);
    let (title_base_compact, title_base_words) = normalize_citation_keys(&parsed_title.book_hint);

    if !hint_compact.is_empty()
        && (title_compact == hint_compact
            || (!title_base_compact.is_empty() && title_base_compact == hint_compact))
    {
        return Some((400, hint_compact.len(), "exact"));
    }

    let mut best_alias_match: Option<(u32, usize, &'static str)> = None;
    for alias in &book.citation_aliases {
        let (alias_compact, alias_words) = normalize_citation_keys(alias);
        if alias_compact.is_empty() {
            continue;
        }
        let candidate = if !hint_compact.is_empty() && alias_compact == hint_compact {
            Some((350, alias_compact.len(), "alias"))
        } else if alias_compact.len() >= 3
            && (contains_whole_phrase(hint_compact, &alias_compact)
                || contains_whole_phrase(raw_compact, &alias_compact)
                || contains_whole_phrase(hint_words, &alias_words)
                || contains_whole_phrase(raw_words, &alias_words))
        {
            Some((280, alias_compact.len(), "alias"))
        } else if hint_compact.len() >= 4
            && (contains_whole_phrase(&alias_compact, hint_compact)
                || contains_whole_phrase(&alias_words, hint_words))
        {
            Some((260, hint_compact.len(), "alias"))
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

    if hint_compact.len() >= 4
        && (contains_whole_phrase(&title_compact, hint_compact)
            || contains_whole_phrase(&title_words, hint_words)
            || contains_whole_phrase(hint_compact, &title_base_compact)
            || contains_whole_phrase(hint_words, &title_base_words))
    {
        let matched_len = hint_compact.len().min(title_base_compact.len().max(4));
        return Some((240, matched_len, "partial"));
    }

    // Token overlap fallback: require >= 2 matching content tokens covering >= 75% of hint tokens
    // (or 100% if hint has multiple content tokens) to avoid jumping to an unrelated textbook.
    let hint_tokens: Vec<&str> = hint_words
        .split_whitespace()
        .filter(|t| t.len() >= 2 && !is_citation_stopword(t))
        .collect();
    if hint_tokens.len() >= 2 {
        let (authors_compact, authors_words) = normalize_citation_keys(&book.authors);
        let mut combined_words = format!("{title_words} {title_compact} {authors_words} {authors_compact}");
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

fn resolve_page_index_for_book(
    book: &LibraryBookRecord,
    printed_label: Option<&str>,
    pdf_engine: Option<&PdfEngine>,
) -> u32 {
    let max_page_idx = book.page_count.saturating_sub(1);
    let Some(raw_label) = printed_label.map(str::trim).filter(|s| !s.is_empty()) else {
        return 0;
    };

    if let Some(engine) = pdf_engine
        && let Ok(book_uuid) = Uuid::parse_str(&book.id)
        && let Ok(Some(idx)) =
            engine.resolve_printed_page_label(book_uuid, raw_label, book.page_label_offset)
    {
        return idx.min(max_page_idx);
    }

    if let Ok(printed_num) = raw_label.parse::<i64>()
        && printed_num >= 1
    {
        let raw_idx = (printed_num - 1).saturating_add(i64::from(book.page_label_offset));
        return raw_idx.clamp(0, i64::from(max_page_idx)) as u32;
    }

    if let Some(roman_num) = parse_roman_value(raw_label)
        && roman_num >= 1
    {
        let raw_idx = i64::from(roman_num) - 1;
        return raw_idx.clamp(0, i64::from(max_page_idx)) as u32;
    }

    0
}

pub fn resolve_citation_against_books(
    raw_reference: &str,
    books: &[LibraryBookRecord],
    pdf_engine: Option<&PdfEngine>,
) -> Option<ResolvedCitation> {
    if books.is_empty() || raw_reference.trim().is_empty() {
        return None;
    }

    let parsed = parse_reference_source(raw_reference);
    let (hint_compact, hint_words) = normalize_citation_keys(&parsed.book_hint);
    let (raw_compact, raw_words) = normalize_citation_keys(&parsed.raw);
    if hint_compact.is_empty() && raw_compact.is_empty() {
        return None;
    }

    let mut best: Option<(u32, usize, &'static str, &LibraryBookRecord)> = None;
    for book in books {
        let Some((tier, tie_len, confidence)) =
            score_book_match(&hint_compact, &hint_words, &raw_compact, &raw_words, book)
        else {
            continue;
        };
        let replace = match best {
            None => true,
            Some((best_tier, best_tie, _, _)) => (tier, tie_len) > (best_tier, best_tie),
        };
        if replace {
            best = Some((tier, tie_len, confidence, book));
        }
    }

    let (_, _, confidence, matched_book) = best?;
    let page_index =
        resolve_page_index_for_book(matched_book, parsed.printed_page.as_deref(), pdf_engine);

    Some(ResolvedCitation {
        book_id: matched_book.id.clone(),
        book_title: matched_book.title.clone(),
        page_index,
        printed_page: parsed.printed_page,
        confidence,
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
}
