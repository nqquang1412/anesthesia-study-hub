use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::time::Instant;

use aho_corasick::{AhoCorasick, AhoCorasickBuilder, MatchKind};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use crate::db::DbError;
use crate::db::fts::{fold_vietnamese_search_text, normalize_vietnamese_nfc};

#[derive(Debug, Error)]
pub enum KnowledgeError {
    #[error("database error: {0}")]
    Db(#[from] DbError),
    #[error("aho-corasick build error: {0}")]
    MatcherBuild(#[from] aho_corasick::BuildError),
}

impl From<rusqlite::Error> for KnowledgeError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Db(DbError::Sqlite(err))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TermSourceKind {
    HighlightTag,
    ClozeAnswer,
    BasicCardFront,
    Bookmark,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TermEvidenceItem {
    pub source_kind: TermSourceKind,
    pub source_id: String,
    pub book_id: Option<String>,
    pub book_title: Option<String>,
    pub page_index: Option<u32>,
    pub highlight_id: Option<String>,
    pub quote_text: String,
    pub note_text: String,
    pub extra_context: Option<String>,
    pub updated_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchedTermSpan {
    pub start_utf16: usize,
    pub end_utf16: usize,
    pub matched_text: String,
    pub canonical_term: String,
    pub evidence_count: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeIndexStats {
    pub unique_term_count: usize,
    pub evidence_count: usize,
    pub build_ms: u64,
}

pub struct KnowledgeIndex {
    matcher: Option<AhoCorasick>,
    canonical_terms: Vec<String>,
    evidence_lists: Vec<Vec<TermEvidenceItem>>,
    term_to_id: HashMap<String, usize>,
    stats: KnowledgeIndexStats,
}

const MIN_CLOZE_ANSWER_CHARS: usize = 3;
const MAX_BASIC_FRONT_CHARS: usize = 60;
const MIN_BOOKMARK_LABEL_CHARS: usize = 4;

const GENERIC_BOOKMARK_PREFIXES: &[&str] = &[
    "table of contents",
    "tai lieu tham khao",
    "loi noi dau",
    "references",
    "appendix",
    "phu luc",
    "chapter",
    "preface",
    "muc luc",
    "chuong",
    "index",
    "trang",
    "part",
    "phan",
    "page",
    "muc",
];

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

fn canonicalize_term(raw: &str) -> String {
    let nfc = normalize_vietnamese_nfc(raw.trim());
    if nfc.is_empty() {
        return String::new();
    }
    let lowered: String = nfc.chars().flat_map(char::to_lowercase).nfc().collect();
    collapse_whitespace(&lowered)
}

fn is_valid_term_key(canonical: &str) -> bool {
    !canonical.is_empty() && canonical.chars().any(char::is_alphanumeric)
}

pub(crate) fn is_valid_roman_numeral(s: &str) -> bool {
    if s.is_empty() || !s.is_ascii() {
        return false;
    }
    let bytes = s.as_bytes();
    let mut i = 0usize;

    let mut m_count = 0usize;
    while i < bytes.len() && bytes[i] == b'm' && m_count < 3 {
        i += 1;
        m_count += 1;
    }

    if i + 1 < bytes.len() && (&bytes[i..i + 2] == b"cm" || &bytes[i..i + 2] == b"cd") {
        i += 2;
    } else {
        if i < bytes.len() && bytes[i] == b'd' {
            i += 1;
        }
        let mut c_count = 0usize;
        while i < bytes.len() && bytes[i] == b'c' && c_count < 3 {
            i += 1;
            c_count += 1;
        }
    }

    if i + 1 < bytes.len() && (&bytes[i..i + 2] == b"xc" || &bytes[i..i + 2] == b"xl") {
        i += 2;
    } else {
        if i < bytes.len() && bytes[i] == b'l' {
            i += 1;
        }
        let mut x_count = 0usize;
        while i < bytes.len() && bytes[i] == b'x' && x_count < 3 {
            i += 1;
            x_count += 1;
        }
    }

    if i + 1 < bytes.len() && (&bytes[i..i + 2] == b"ix" || &bytes[i..i + 2] == b"iv") {
        i += 2;
    } else {
        if i < bytes.len() && bytes[i] == b'v' {
            i += 1;
        }
        let mut i_count = 0usize;
        while i < bytes.len() && bytes[i] == b'i' && i_count < 3 {
            i += 1;
            i_count += 1;
        }
    }

    i == bytes.len()
}

fn is_only_numbers_or_roman(rest: &str) -> bool {
    for token in rest.split(|ch: char| {
        ch.is_whitespace() || matches!(ch, ':' | '-' | '–' | '—' | '.' | '/' | '(' | ')' | ',')
    }) {
        if token.is_empty() {
            continue;
        }
        let is_digits = token.bytes().all(|b| b.is_ascii_digit());
        if !is_digits && !is_valid_roman_numeral(token) {
            return false;
        }
    }
    true
}

fn is_generic_bookmark_label(raw_label: &str) -> bool {
    let nfc = normalize_vietnamese_nfc(raw_label.trim());
    if nfc.is_empty() || nfc.chars().count() < MIN_BOOKMARK_LABEL_CHARS {
        return true;
    }
    if !nfc.chars().any(char::is_alphabetic) {
        return true;
    }

    let folded = collapse_whitespace(&fold_vietnamese_search_text(&nfc));
    if folded.is_empty() || is_only_numbers_or_roman(&folded) {
        return true;
    }

    for prefix in GENERIC_BOOKMARK_PREFIXES {
        if folded == *prefix {
            return true;
        }
        if let Some(after) = folded.strip_prefix(prefix)
            && after.chars().next().is_some_and(|ch| !ch.is_alphanumeric())
            && is_only_numbers_or_roman(after)
        {
            return true;
        }
    }

    false
}

fn looks_like_vietnamese_syllable(answer: &str) -> bool {
    // Chữ hoa sau ký tự đầu phân biệt viết tắt ASCII (MAC, ACh) với viết hoa đầu từ (Tim).
    let acronym = answer.is_ascii() && answer.bytes().skip(1).any(|b| b.is_ascii_uppercase());
    if acronym || !answer.chars().all(char::is_alphabetic) {
        return false;
    }

    // Thử cả âm đầu rỗng và các cách tách chồng nhau như g/gi (gìn, giãn).
    // Sau khi bỏ dấu, ưu tiên bỏ qua vần nhập nhằng như "lung" để tránh gạch nhầm.
    const ONSETS: &[&str] = &[
        "", "b", "c", "ch", "d", "g", "gh", "gi", "h", "k", "kh", "l", "m", "n", "ng",
        "ngh", "nh", "p", "ph", "qu", "r", "s", "t", "th", "tr", "v", "x",
    ];
    const CODAS: &[&str] = &["c", "ch", "m", "n", "ng", "nh", "p", "t"];
    let folded = fold_vietnamese_search_text(answer);
    let mut rimes = ONSETS.iter().filter_map(|onset| folded.strip_prefix(onset));
    rimes.any(|rime| {
        if let Some(vowels) = CODAS.iter().find_map(|coda| rime.strip_suffix(coda)) {
            if vowels == "oo" {
                return matches!(rime, "ooc" | "oong");
            }
            matches!(
                vowels,
                "a" | "e" | "i" | "o" | "u" | "ie" | "oa" | "oe" | "ua" | "ue"
                    | "uo" | "uy" | "uye" | "ye"
            )
        } else {
            matches!(
                rime,
                "a" | "ai" | "ao" | "au" | "ay" | "e" | "eo" | "eu" | "i" | "ia" | "ieu"
                    | "iu" | "o" | "oa" | "oai" | "oao" | "oay" | "oe" | "oeo" | "oi" | "u"
                    | "ua" | "uai" | "uao" | "uau" | "uay" | "ue" | "ui" | "uo" | "uoi"
                    | "uou" | "uu" | "uy" | "uya" | "uyu" | "y" | "yeu"
            )
        }
    })
}

fn extract_cloze_answers(template: &str) -> Vec<String> {
    let mut answers = Vec::new();
    let mut rest = template;
    while let Some(open_idx) = rest.find("{{") {
        let after_open = &rest[open_idx + 2..];
        if let Some(after_c) = after_open
            .strip_prefix('c')
            .or_else(|| after_open.strip_prefix('C'))
        {
            let digits_len = after_c.bytes().take_while(|b| b.is_ascii_digit()).count();
            if digits_len > 0 && after_c[digits_len..].starts_with("::") {
                let body_start = &after_c[digits_len + 2..];
                if let Some(close_idx) = body_start.find("}}") {
                    let inner = &body_start[..close_idx];
                    let answer_part = inner.split_once("::").map_or(inner, |(ans, _hint)| ans);
                    let normalized = normalize_vietnamese_nfc(answer_part.trim());
                    if normalized.chars().count() >= MIN_CLOZE_ANSWER_CHARS
                        && !looks_like_vietnamese_syllable(&normalized)
                    {
                        answers.push(normalized);
                    }
                    rest = &body_start[close_idx + 2..];
                    continue;
                }
            }
        }
        rest = after_open;
    }
    answers
}

fn parse_term_tags_json(raw_json: &str) -> Vec<String> {
    let Ok(Value::Array(items)) = serde_json::from_str::<Value>(raw_json) else {
        return Vec::new();
    };
    items
        .into_iter()
        .filter_map(|item| match item {
            Value::String(s) => Some(s),
            _ => None,
        })
        .collect()
}

fn add_term_evidence(
    buckets: &mut BTreeMap<String, Vec<TermEvidenceItem>>,
    raw_term: &str,
    item: TermEvidenceItem,
) {
    let canonical = canonicalize_term(raw_term);
    if !is_valid_term_key(&canonical) {
        return;
    }
    buckets.entry(canonical).or_default().push(item);
}

struct TextCluster {
    orig_byte_start: usize,
    orig_byte_end: usize,
    orig_utf16_start: usize,
    orig_utf16_end: usize,
    is_word_char: bool,
    is_whitespace: bool,
}

impl KnowledgeIndex {
    pub fn empty() -> Self {
        Self {
            matcher: None,
            canonical_terms: Vec::new(),
            evidence_lists: Vec::new(),
            term_to_id: HashMap::new(),
            stats: KnowledgeIndexStats {
                unique_term_count: 0,
                evidence_count: 0,
                build_ms: 0,
            },
        }
    }

    pub fn rebuild_from_db(conn: &Connection) -> Result<Self, KnowledgeError> {
        let started = Instant::now();
        let mut buckets: BTreeMap<String, Vec<TermEvidenceItem>> = BTreeMap::new();

        // 1. Curated term_tags_json on active library highlights
        {
            let mut stmt = conn.prepare(
                "SELECT h.id, h.book_id, b.title, h.page_index, h.quoted_text, h.note_text,
                        h.term_tags_json, h.updated_ms
                 FROM library_highlights h
                 INNER JOIN library_books b ON b.id = h.book_id
                 WHERE h.deleted_at_ms IS NULL
                 ORDER BY h.updated_ms DESC, h.id ASC",
            )?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let id: String = row.get(0)?;
                let book_id: String = row.get(1)?;
                let book_title: String = row.get(2)?;
                let page_raw: i64 = row.get(3)?;
                let quoted_text: String = row.get(4)?;
                let note_text: String = row.get(5)?;
                let tags_json: String = row.get(6)?;
                let updated_ms: i64 = row.get(7)?;
                let page_index = u32::try_from(page_raw.max(0)).unwrap_or(0);

                let mut seen_for_row = BTreeSet::new();
                for tag in parse_term_tags_json(&tags_json) {
                    let canonical = canonicalize_term(&tag);
                    if !is_valid_term_key(&canonical) || !seen_for_row.insert(canonical) {
                        continue;
                    }
                    add_term_evidence(
                        &mut buckets,
                        &tag,
                        TermEvidenceItem {
                            source_kind: TermSourceKind::HighlightTag,
                            source_id: id.clone(),
                            book_id: Some(book_id.clone()),
                            book_title: Some(book_title.clone()),
                            page_index: Some(page_index),
                            highlight_id: Some(id.clone()),
                            quote_text: quoted_text.clone(),
                            note_text: note_text.clone(),
                            extra_context: None,
                            updated_ms,
                        },
                    );
                }
            }
        }

        // 2 & 3. Active flashcards in active decks: filtered Cloze answers & Basic (front <= 60)
        {
            let mut stmt = conn.prepare(
                "SELECT f.id, f.card_type, f.front, f.back, f.cloze_template, f.extra_note,
                        f.source_highlight_id, h.book_id, b.title, h.page_index, d.name, f.updated_ms
                 FROM flashcards f
                 INNER JOIN flashcard_decks d ON d.id = f.deck_id
                 LEFT JOIN library_highlights h ON h.id = f.source_highlight_id AND h.deleted_at_ms IS NULL
                 LEFT JOIN library_books b ON b.id = h.book_id
                 WHERE f.deleted_at_ms IS NULL AND d.deleted_at_ms IS NULL
                 ORDER BY f.updated_ms DESC, f.id ASC",
            )?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let id: String = row.get(0)?;
                let card_type: String = row.get(1)?;
                let front: String = row.get(2)?;
                let back: String = row.get(3)?;
                let cloze_template: Option<String> = row.get(4)?;
                let extra_note: Option<String> = row.get(5)?;
                let source_highlight_id: Option<String> = row.get(6)?;
                let linked_book_id: Option<String> = row.get(7)?;
                let linked_book_title: Option<String> = row.get(8)?;
                let linked_page_raw: Option<i64> = row.get(9)?;
                let deck_name: String = row.get(10)?;
                let updated_ms: i64 = row.get(11)?;

                let (book_id, book_title, page_index, highlight_id) = match (
                    source_highlight_id,
                    linked_book_id,
                    linked_book_title,
                    linked_page_raw,
                ) {
                    (Some(hl_id), Some(bk_id), Some(bk_title), Some(pg)) => (
                        Some(bk_id),
                        Some(bk_title),
                        Some(u32::try_from(pg.max(0)).unwrap_or(0)),
                        Some(hl_id),
                    ),
                    _ => (None, None, None, None),
                };

                match card_type.as_str() {
                    "cloze" => {
                        let Some(template) = cloze_template else {
                            continue;
                        };
                        let note_text = extra_note
                            .as_deref()
                            .filter(|s| !s.trim().is_empty())
                            .map(str::to_string)
                            .unwrap_or_else(|| back.clone());
                        let mut seen_for_card = BTreeSet::new();
                        for answer in extract_cloze_answers(&template) {
                            let canonical = canonicalize_term(&answer);
                            if !is_valid_term_key(&canonical) || !seen_for_card.insert(canonical) {
                                continue;
                            }
                            add_term_evidence(
                                &mut buckets,
                                &answer,
                                TermEvidenceItem {
                                    source_kind: TermSourceKind::ClozeAnswer,
                                    source_id: id.clone(),
                                    book_id: book_id.clone(),
                                    book_title: book_title.clone(),
                                    page_index,
                                    highlight_id: highlight_id.clone(),
                                    quote_text: template.clone(),
                                    note_text: note_text.clone(),
                                    extra_context: Some(deck_name.clone()),
                                    updated_ms,
                                },
                            );
                        }
                    }
                    "basic" => {
                        let normalized_front = normalize_vietnamese_nfc(front.trim());
                        let char_len = normalized_front.chars().count();
                        if char_len == 0 || char_len > MAX_BASIC_FRONT_CHARS {
                            continue;
                        }
                        let extra_ctx = extra_note
                            .as_deref()
                            .filter(|s| !s.trim().is_empty())
                            .map(str::to_string)
                            .or_else(|| Some(deck_name.clone()));
                        add_term_evidence(
                            &mut buckets,
                            &normalized_front,
                            TermEvidenceItem {
                                source_kind: TermSourceKind::BasicCardFront,
                                source_id: id,
                                book_id,
                                book_title,
                                page_index,
                                highlight_id,
                                quote_text: front,
                                note_text: back,
                                extra_context: extra_ctx,
                                updated_ms,
                            },
                        );
                    }
                    _ => {}
                }
            }
        }

        // 4. Active non-generic library bookmarks (>= 4 chars)
        {
            let mut stmt = conn.prepare(
                "SELECT bm.id, bm.book_id, b.title, bm.page_index, bm.label, bm.updated_ms
                 FROM library_bookmarks bm
                 INNER JOIN library_books b ON b.id = bm.book_id
                 WHERE bm.deleted_at_ms IS NULL
                 ORDER BY bm.updated_ms DESC, bm.id ASC",
            )?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let id: String = row.get(0)?;
                let book_id: String = row.get(1)?;
                let book_title: String = row.get(2)?;
                let page_raw: i64 = row.get(3)?;
                let label: String = row.get(4)?;
                let updated_ms: i64 = row.get(5)?;
                if is_generic_bookmark_label(&label) {
                    continue;
                }
                let page_index = u32::try_from(page_raw.max(0)).unwrap_or(0);
                add_term_evidence(
                    &mut buckets,
                    &label,
                    TermEvidenceItem {
                        source_kind: TermSourceKind::Bookmark,
                        source_id: id,
                        book_id: Some(book_id),
                        book_title: Some(book_title),
                        page_index: Some(page_index),
                        highlight_id: None,
                        quote_text: label.clone(),
                        note_text: String::new(),
                        extra_context: None,
                        updated_ms,
                    },
                );
            }
        }

        let unique_term_count = buckets.len();
        let mut canonical_terms = Vec::with_capacity(unique_term_count);
        let mut evidence_lists = Vec::with_capacity(unique_term_count);
        let mut term_to_id = HashMap::with_capacity(unique_term_count);
        let mut evidence_count = 0usize;

        for (idx, (term, mut items)) in buckets.into_iter().enumerate() {
            items.sort_by(|a, b| {
                b.updated_ms
                    .cmp(&a.updated_ms)
                    .then_with(|| a.source_kind.cmp(&b.source_kind))
                    .then_with(|| a.source_id.cmp(&b.source_id))
            });
            evidence_count += items.len();
            term_to_id.insert(term.clone(), idx);
            canonical_terms.push(term);
            evidence_lists.push(items);
        }

        let matcher = if canonical_terms.is_empty() {
            None
        } else {
            Some(
                AhoCorasickBuilder::new()
                    .match_kind(MatchKind::LeftmostLongest)
                    .build(&canonical_terms)?,
            )
        };

        let build_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);

        Ok(Self {
            matcher,
            canonical_terms,
            evidence_lists,
            term_to_id,
            stats: KnowledgeIndexStats {
                unique_term_count,
                evidence_count,
                build_ms,
            },
        })
    }

    pub fn scan_text(&self, text: &str) -> Vec<MatchedTermSpan> {
        let Some(matcher) = self.matcher.as_ref() else {
            return Vec::new();
        };
        if text.is_empty() {
            return Vec::new();
        }

        let mut clusters: Vec<TextCluster> = Vec::with_capacity(text.len());
        let mut utf16_pos = 0usize;
        for (byte_idx, ch) in text.char_indices() {
            let ch_utf8_len = ch.len_utf8();
            let ch_utf16_len = ch.len_utf16();
            let byte_end = byte_idx + ch_utf8_len;
            let utf16_end = utf16_pos + ch_utf16_len;

            if is_combining_mark(ch)
                && let Some(prev) = clusters.last_mut()
                && !prev.is_whitespace
            {
                prev.orig_byte_end = byte_end;
                prev.orig_utf16_end = utf16_end;
            } else {
                clusters.push(TextCluster {
                    orig_byte_start: byte_idx,
                    orig_byte_end: byte_end,
                    orig_utf16_start: utf16_pos,
                    orig_utf16_end: utf16_end,
                    is_word_char: ch.is_alphanumeric() || is_combining_mark(ch),
                    is_whitespace: ch.is_whitespace(),
                });
            }
            utf16_pos = utf16_end;
        }

        if clusters.is_empty() {
            return Vec::new();
        }

        let mut norm_buf = String::with_capacity(text.len());
        let mut norm_byte_to_cluster: Vec<usize> = Vec::with_capacity(text.len());
        let mut cluster_norm_start: Vec<usize> = Vec::with_capacity(clusters.len() + 1);
        let mut scratch = String::new();
        let mut prev_was_ws = false;

        for (cluster_idx, cluster) in clusters.iter().enumerate() {
            cluster_norm_start.push(norm_buf.len());
            if cluster.is_whitespace {
                if !prev_was_ws {
                    norm_buf.push(' ');
                    norm_byte_to_cluster.push(cluster_idx);
                    prev_was_ws = true;
                }
                continue;
            }
            prev_was_ws = false;

            let slice = &text[cluster.orig_byte_start..cluster.orig_byte_end];
            if slice.len() == 1 {
                let lower = slice.as_bytes()[0].to_ascii_lowercase();
                norm_buf.push(lower as char);
                norm_byte_to_cluster.push(cluster_idx);
            } else {
                scratch.clear();
                for ch in slice.nfc() {
                    for lc in ch.to_lowercase() {
                        scratch.push(lc);
                    }
                }
                let before = norm_buf.len();
                for ch in scratch.nfc() {
                    norm_buf.push(ch);
                }
                let added = norm_buf.len() - before;
                norm_byte_to_cluster.resize(norm_byte_to_cluster.len() + added, cluster_idx);
            }
        }
        cluster_norm_start.push(norm_buf.len());

        if norm_buf.is_empty() {
            return Vec::new();
        }

        let mut spans = Vec::new();
        let mut cursor = 0usize;
        while cursor < norm_buf.len() {
            let Some(mat) = matcher.find(&norm_buf[cursor..]) else {
                break;
            };
            let abs_start = cursor + mat.start();
            let abs_end = cursor + mat.end();
            if abs_start == abs_end {
                let c_idx = norm_byte_to_cluster[abs_start];
                cursor = cluster_norm_start[c_idx + 1].max(abs_start + 1);
                continue;
            }

            let c_start = norm_byte_to_cluster[abs_start];
            let start_on_cluster_boundary = abs_start == 0
                || norm_byte_to_cluster[abs_start - 1] != norm_byte_to_cluster[abs_start];
            let leading_boundary_ok = c_start == 0 || !clusters[c_start - 1].is_word_char;

            if !start_on_cluster_boundary || !leading_boundary_ok {
                cursor = cluster_norm_start[c_start + 1].max(abs_start + 1);
                continue;
            }

            let mut matched_span: Option<(usize, usize, usize)> = None;
            let mut candidate_end = abs_end;
            let mut candidate_pat = mat.pattern().as_usize();

            loop {
                let end_on_cluster_boundary = candidate_end == norm_buf.len()
                    || norm_byte_to_cluster[candidate_end - 1]
                        != norm_byte_to_cluster[candidate_end];
                let c_end = norm_byte_to_cluster[candidate_end - 1];
                let trailing_boundary_ok =
                    c_end + 1 >= clusters.len() || !clusters[c_end + 1].is_word_char;

                if end_on_cluster_boundary && trailing_boundary_ok {
                    matched_span = Some((candidate_pat, c_end, candidate_end));
                    break;
                }

                // Retry shorter matches anchored at abs_start before advancing past c_start.
                let limit = cluster_norm_start[c_end];
                if limit <= abs_start {
                    break;
                }
                let Some(shorter) = matcher.find(&norm_buf[abs_start..limit]) else {
                    break;
                };
                if shorter.start() != 0 || shorter.end() == 0 {
                    break;
                }
                candidate_end = abs_start + shorter.end();
                candidate_pat = shorter.pattern().as_usize();
            }

            if let Some((pattern_idx, c_end, span_end)) = matched_span {
                let canonical_term = self.canonical_terms[pattern_idx].clone();
                let evidence_count = self.evidence_lists[pattern_idx].len();
                let orig_byte_start = clusters[c_start].orig_byte_start;
                let orig_byte_end = clusters[c_end].orig_byte_end;
                spans.push(MatchedTermSpan {
                    start_utf16: clusters[c_start].orig_utf16_start,
                    end_utf16: clusters[c_end].orig_utf16_end,
                    matched_text: text[orig_byte_start..orig_byte_end].to_string(),
                    canonical_term,
                    evidence_count,
                });
                cursor = span_end;
            } else {
                cursor = cluster_norm_start[c_start + 1].max(abs_start + 1);
            }
        }

        spans
    }

    pub fn lookup_term(&self, term: &str) -> Vec<TermEvidenceItem> {
        let canonical = canonicalize_term(term);
        if canonical.is_empty() {
            return Vec::new();
        }
        self.term_to_id
            .get(&canonical)
            .and_then(|&idx| self.evidence_lists.get(idx))
            .cloned()
            .unwrap_or_default()
    }

    pub fn stats(&self) -> KnowledgeIndexStats {
        self.stats
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const _: fn() = || {
        fn assert_send_sync<T: Send + Sync>() {}
        assert_send_sync::<KnowledgeIndex>();
    };

    #[test]
    fn empty_index_returns_empty_results() {
        let idx = KnowledgeIndex::empty();
        assert_eq!(idx.stats().unique_term_count, 0);
        assert_eq!(idx.stats().evidence_count, 0);
        assert!(idx.scan_text("Propofol MAC").is_empty());
        assert!(idx.lookup_term("Propofol").is_empty());
    }

    #[test]
    fn extracts_multiple_cloze_answers_and_strips_hints() {
        let extracted = extract_cloze_answers(
            "{{c1::Succinylcholine::depolarizing}} vs {{c2::Ok}} and {{c12::  Rocuronium  ::non-depolarizing}} and {{c3::Ô\u{0302}k}}",
        );
        assert_eq!(extracted, vec!["Succinylcholine", "Rocuronium", "Ô\u{0302}k"]);
    }

    #[test]
    fn cloze_skips_single_vietnamese_syllables_in_nfc_and_nfd() {
        for answer in [
            "tiền", "Tiền", "TIỀN", "tim", "gan", "da", "mê", "thai", "van", "ho", "máu",
            "đường", "nghiêng", "quản", "giãn", "gìn", "huyết", "thở", "phổi", "sốc", "đau",
            "tĩnh", "mạch", "bệnh", "ngực", "thuốc", "tiêm", "lung", "Tim", "Gan", "soóc", "xoong",
        ] {
            let template = format!("{{{{c1:: {answer} ::hint}}}}");
            for input in [template.nfd().collect(), template] {
                assert!(extract_cloze_answers(&input).is_empty(), "{input}");
            }
        }
    }

    #[test]
    fn cloze_keeps_phrases_acronyms_and_english_words() {
        for answer in [
            "tiền mê", "gây mê", "đặt nội khí quản", "MAC", "PEEP", "MAP", "SpO2", "Propofol",
            "propofol", "ketamine", "sevoflurane", "opioid", "block", "pain", "shock",
            "ACh", "CoA", "ChE", "root", "loop", "boot", "room",
        ] {
            let template = format!("{{{{c1::{answer}}}}}");
            assert_eq!(extract_cloze_answers(&template), [answer]);
        }
    }

    #[test]
    fn generic_bookmark_filter_handles_vietnamese_diacritic_collisions() {
        assert!(is_generic_bookmark_label("Chapter 1"));
        assert!(is_generic_bookmark_label("Chương 2"));
        assert!(is_generic_bookmark_label("Mục lục"));
        assert!(is_generic_bookmark_label("Part IV"));
        assert!(is_generic_bookmark_label("Appendix 2"));
        assert!(is_generic_bookmark_label("Trang 15"));
        assert!(is_generic_bookmark_label("abc"));

        // Must NOT reject legitimate Vietnamese medical terms sharing folded prefixes ("phan", "muc")
        assert!(!is_generic_bookmark_label("Phản vệ chu phẫu"));
        assert!(!is_generic_bookmark_label("Mục tiêu huyết áp trung bình"));
        assert!(!is_generic_bookmark_label("Particulate emboli"));
    }
}
