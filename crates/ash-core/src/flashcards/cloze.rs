use serde::{Deserialize, Serialize};

use crate::db::fts::normalize_vietnamese_nfc;
use crate::flashcards::FlashcardError;

/// Parsed `{{cN::answer}}` or `{{cN::answer::hint}}` cloze blank.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClozeBlank {
    pub index: u32,
    pub answer: String,
    pub hint: Option<String>,
    pub raw_start_byte: usize,
    pub raw_end_byte: usize,
}

fn scan_cloze_markers(template: &str) -> Result<Vec<ClozeBlank>, FlashcardError> {
    let mut blanks = Vec::new();
    let mut cursor = 0usize;

    while let Some(rel_open) = template[cursor..].find("{{") {
        let open_byte = cursor + rel_open;
        let after_open = &template[open_byte + 2..];
        let Some(after_c) = after_open
            .strip_prefix('c')
            .or_else(|| after_open.strip_prefix('C'))
        else {
            return Err(FlashcardError::InvalidCloze(
                "malformed cloze marker; expected {{cN::answer}}",
            ));
        };

        let digits_len = after_c.bytes().take_while(|b| b.is_ascii_digit()).count();
        if digits_len == 0 || !after_c[digits_len..].starts_with("::") {
            return Err(FlashcardError::InvalidCloze(
                "malformed cloze marker; expected positive index and '::'",
            ));
        }

        let index_str = &after_c[..digits_len];
        let index = index_str
            .parse::<u32>()
            .map_err(|_| FlashcardError::InvalidCloze("cloze index overflow"))?;
        if index == 0 {
            return Err(FlashcardError::InvalidCloze(
                "cloze index must be >= 1",
            ));
        }

        // 2 ("{{") + 1 ("c") + digits_len + 2 ("::")
        let body_start_byte = open_byte + 2 + 1 + digits_len + 2;
        let Some(rel_close) = template[body_start_byte..].find("}}") else {
            return Err(FlashcardError::InvalidCloze("unclosed cloze marker"));
        };
        let body_end_byte = body_start_byte + rel_close;
        let inner = &template[body_start_byte..body_end_byte];
        if inner.contains("{{") {
            return Err(FlashcardError::InvalidCloze(
                "nested cloze markers are not allowed",
            ));
        }

        let (raw_answer, raw_hint) = match inner.split_once("::") {
            Some((ans, hint)) => (ans, Some(hint)),
            None => (inner, None),
        };
        let answer = normalize_vietnamese_nfc(raw_answer.trim());
        if answer.is_empty() {
            return Err(FlashcardError::InvalidCloze(
                "cloze blank answer must not be empty",
            ));
        }
        let hint = raw_hint
            .map(|h| normalize_vietnamese_nfc(h.trim()))
            .filter(|h| !h.is_empty());

        let raw_end_byte = body_end_byte + 2;
        blanks.push(ClozeBlank {
            index,
            answer,
            hint,
            raw_start_byte: open_byte,
            raw_end_byte,
        });
        cursor = raw_end_byte;
    }

    Ok(blanks)
}

/// Parses and validates every `{{cN::answer[::hint]}}` blank in a cloze template.
pub fn parse_cloze_blanks(template: &str) -> Result<Vec<ClozeBlank>, FlashcardError> {
    if template.trim().is_empty() {
        return Err(FlashcardError::InvalidCloze(
            "cloze template must not be empty",
        ));
    }
    let blanks = scan_cloze_markers(template)?;
    if blanks.is_empty() {
        return Err(FlashcardError::InvalidCloze(
            "cloze template must contain at least one {{cN::answer}} blank",
        ));
    }
    Ok(blanks)
}

fn render_cloze_with(template: &str, mut format_blank: impl FnMut(&ClozeBlank) -> String) -> String {
    let trimmed = template.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let Ok(blanks) = scan_cloze_markers(trimmed) else {
        return normalize_vietnamese_nfc(trimmed);
    };
    if blanks.is_empty() {
        return normalize_vietnamese_nfc(trimmed);
    }

    let mut out = String::with_capacity(trimmed.len());
    let mut cursor = 0usize;
    for blank in &blanks {
        out.push_str(&trimmed[cursor..blank.raw_start_byte]);
        out.push_str(&format_blank(blank));
        cursor = blank.raw_end_byte;
    }
    out.push_str(&trimmed[cursor..]);
    normalize_vietnamese_nfc(out.trim())
}

/// Derives a safe prompt string for `flashcards.front` by masking each cloze blank
/// with `[hint]` (when present) or `[...]`.
pub fn derive_cloze_front_text(template: &str) -> String {
    render_cloze_with(template, |blank| match &blank.hint {
        Some(hint) => format!("[{hint}]"),
        None => "[...]".to_string(),
    })
}

/// Renders a cloze template with all answers revealed for full-text indexing.
pub(crate) fn derive_cloze_revealed_text(template: &str) -> String {
    render_cloze_with(template, |blank| blank.answer.clone())
}
