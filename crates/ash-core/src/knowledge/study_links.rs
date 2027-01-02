use std::collections::{BTreeMap, HashMap};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::knowledge::citation_resolver::match_citations_targeting_book;
use crate::library::folio_locator::BookFolioCache;
use crate::library::{LibraryBookRecord, PdfEngine, list_library_books};

const MAX_PREVIEW_CHARS: usize = 140;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookQuestionStudyLink {
    pub question_id: i64,
    pub external_id: String,
    pub stem_preview: String,
    pub reference_source: String,
    pub page_index: Option<u32>,
    pub printed_page: Option<String>,
    pub chapter_hint: Option<String>,
    pub page_approximate: bool,
    pub confidence: String,
    pub mastery_status: String,
    pub wrong_attempts: u32,
    pub total_attempts: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookFlashcardStudyLink {
    pub flashcard_id: String,
    pub card_type: String,
    #[serde(default)]
    pub is_occlusion: bool,
    pub front_preview: String,
    pub source_kind: String,
    pub page_index: Option<u32>,
    pub chapter_hint: Option<String>,
    pub page_approximate: bool,
    pub source_highlight_id: Option<String>,
    pub source_question_id: Option<i64>,
    pub due_epoch_ms: Option<i64>,
    pub lapses: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookStudyLinksSnapshot {
    pub book_id: String,
    pub questions: Vec<BookQuestionStudyLink>,
    pub flashcards: Vec<BookFlashcardStudyLink>,
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    let mut out = String::new();
    let mut prev_ws = true;
    for ch in text.chars() {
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
    let trimmed = out.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let mut cut = String::new();
    for ch in trimmed.chars().take(max_chars.saturating_sub(1)) {
        cut.push(ch);
    }
    let cut_trimmed = cut.trim_end();
    format!("{cut_trimmed}…")
}

/// Replaces `{{c1::answer::hint}}` with `[hint]` and `{{c1::answer}}` with `[...]`.
fn format_flashcard_front_preview(raw: &str) -> String {
    let mut rendered = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find("{{") {
        rendered.push_str(&rest[..start]);
        let after_open = &rest[start + 2..];
        let Some(end) = after_open.find("}}") else {
            rendered.push_str(&rest[start..]);
            rest = "";
            break;
        };
        let inner = &after_open[..end];
        if let Some((prefix, body)) = inner.split_once("::")
            && prefix.len() >= 2
            && (prefix.starts_with('c') || prefix.starts_with('C'))
            && prefix[1..].bytes().all(|b| b.is_ascii_digit())
        {
            if let Some((_, hint)) = body.split_once("::") {
                let clean_hint = hint.trim();
                if clean_hint.is_empty() {
                    rendered.push_str("[...]");
                } else {
                    rendered.push('[');
                    rendered.push_str(clean_hint);
                    rendered.push(']');
                }
            } else {
                rendered.push_str("[...]");
            }
        } else {
            rendered.push_str("{{");
            rendered.push_str(inner);
            rendered.push_str("}}");
        }
        rest = &after_open[end + 2..];
    }
    rendered.push_str(rest);
    truncate_chars(&rendered, MAX_PREVIEW_CHARS)
}

#[derive(Default)]
struct AttemptStats {
    latest_two: [Option<bool>; 2],
    filled: usize,
    total: u32,
    wrong: u32,
}

impl AttemptStats {
    fn mastery_status(&self) -> &'static str {
        if self.latest_two == [Some(true), Some(true)] {
            "mastered"
        } else if self.latest_two[0] == Some(false) {
            "wrong"
        } else if self.total > 0 {
            "learning"
        } else {
            "unseen"
        }
    }
}

fn load_attempt_stats(conn: &Connection) -> Result<HashMap<i64, AttemptStats>, String> {
    let mut map: HashMap<i64, AttemptStats> = HashMap::new();
    let mut stmt = conn
        .prepare(
            "SELECT aa.question_id, aa.is_correct
             FROM answer_attempts AS aa
             JOIN study_sessions AS ss ON ss.id = aa.session_id
             JOIN question_heads AS qh
               ON qh.question_id = aa.question_id
              AND qh.active_revision_id = aa.question_revision_id
             WHERE qh.availability = 'active'
               AND ss.status = 'submitted'
               AND aa.is_unanswered = 0
             ORDER BY aa.question_id ASC, aa.submitted_epoch_ms DESC, aa.id DESC",
        )
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let qid: i64 = row.get(0).map_err(|e| e.to_string())?;
        let is_correct: i64 = row.get(1).map_err(|e| e.to_string())?;
        let correct = is_correct == 1;
        let entry = map.entry(qid).or_default();
        entry.total = entry.total.saturating_add(1);
        if !correct {
            entry.wrong = entry.wrong.saturating_add(1);
        }
        if entry.filled < 2 {
            entry.latest_two[entry.filled] = Some(correct);
            entry.filled += 1;
        }
    }
    Ok(map)
}

struct PendingQuestionMatch {
    question_id: i64,
    external_id: String,
    stem_preview: String,
    reference_source: String,
    printed_page: Option<String>,
    pdf_page: Option<u32>,
    chapter_hint: Option<String>,
    confidence: &'static str,
}

fn resolve_queries_for_book(
    book: &LibraryBookRecord,
    queries: &[(Option<String>, Option<String>)],
    pdf_engine: Option<&PdfEngine>,
) -> Vec<Option<(u32, bool)>> {
    if queries.is_empty() {
        return Vec::new();
    }
    if let Some(engine) = pdf_engine
        && let Ok(book_uuid) = Uuid::parse_str(&book.id)
    {
        let sha = (!book.file_sha256.trim().is_empty()).then_some(book.file_sha256.as_str());
        if let Ok(resolved) = engine.resolve_book_citations_fast(
            book_uuid,
            sha,
            book.page_count,
            book.page_label_offset,
            queries,
        ) {
            return resolved
                .into_iter()
                .map(|opt| opt.map(|r| (r.page_index, r.approximate)))
                .collect();
        }
    }
    let fallback = BookFolioCache::default();
    queries
        .iter()
        .map(|(printed, chapter)| {
            fallback
                .resolve_cached_or_offset(
                    printed.as_deref(),
                    chapter.as_deref(),
                    book.page_label_offset,
                    book.page_count,
                )
                .map(|r| (r.page_index, r.approximate))
        })
        .collect()
}

struct RawFlashcardCandidate {
    flashcard_id: String,
    card_type: String,
    is_occlusion: bool,
    front: String,
    source_kind: String,
    source_highlight_id: Option<String>,
    highlight_page_raw: Option<i64>,
    source_question_id: Option<i64>,
    due_epoch_ms: Option<i64>,
    lapses: i64,
}

pub struct BookStudyLinksSeed {
    book_id: String,
    target_book: Option<LibraryBookRecord>,
    attempt_stats: HashMap<i64, AttemptStats>,
    pending_questions: Vec<PendingQuestionMatch>,
    query_keys: BTreeMap<(Option<String>, Option<String>), usize>,
    unique_queries: Vec<(Option<String>, Option<String>)>,
    raw_flashcards: Vec<RawFlashcardCandidate>,
}

/// Loads all SQLite inputs required to build reverse PDF study links so the caller can release
/// the DB mutex before invoking `PdfEngine`.
pub fn load_book_study_links_seed(
    conn: &Connection,
    book_id: &str,
) -> Result<BookStudyLinksSeed, String> {
    let trimmed_book_id = book_id.trim();
    if trimmed_book_id.is_empty() {
        return Err("missing_book_id".into());
    }
    let books = list_library_books(conn).map_err(|e| e.to_string())?;
    let Some(target_book) = books.iter().find(|b| b.id == trimmed_book_id).cloned() else {
        return Ok(BookStudyLinksSeed {
            book_id: trimmed_book_id.to_string(),
            target_book: None,
            attempt_stats: HashMap::new(),
            pending_questions: Vec::new(),
            query_keys: BTreeMap::new(),
            unique_queries: Vec::new(),
            raw_flashcards: Vec::new(),
        });
    };

    let attempt_stats = load_attempt_stats(conn)?;

    let mut pending_questions: Vec<PendingQuestionMatch> = Vec::new();
    let mut query_keys: BTreeMap<(Option<String>, Option<String>), usize> = BTreeMap::new();
    let mut unique_queries: Vec<(Option<String>, Option<String>)> = Vec::new();

    {
        let mut stmt = conn
            .prepare(
                "SELECT q.id, q.external_id, qr.stem, qr.reference_source
                 FROM question_heads AS qh
                 JOIN questions AS q ON q.id = qh.question_id
                 JOIN question_revisions AS qr ON qr.id = qh.active_revision_id
                 WHERE qh.availability = 'active'
                 ORDER BY q.id ASC",
            )
            .map_err(|e| e.to_string())?;
        let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let question_id: i64 = row.get(0).map_err(|e| e.to_string())?;
            let external_id: String = row.get(1).map_err(|e| e.to_string())?;
            let stem: String = row.get(2).map_err(|e| e.to_string())?;
            let reference_source: String = row.get(3).map_err(|e| e.to_string())?;

            let matched = match_citations_targeting_book(&reference_source, &books, trimmed_book_id);
            let Some((confidence, best_parsed)) = matched.into_iter().max_by_key(|(conf, p)| {
                let tier = match *conf {
                    "exact" => 2u8,
                    _ => 1u8,
                };
                let has_page = u8::from(p.pdf_page.is_some() || p.printed_page.is_some());
                (tier, has_page)
            }) else {
                continue;
            };

            if best_parsed.pdf_page.is_none()
                && (best_parsed.printed_page.is_some() || best_parsed.chapter_hint.is_some())
            {
                let key = (
                    best_parsed.printed_page.clone(),
                    best_parsed.chapter_hint.clone(),
                );
                query_keys.entry(key.clone()).or_insert_with(|| {
                    let idx = unique_queries.len();
                    unique_queries.push(key);
                    idx
                });
            }

            pending_questions.push(PendingQuestionMatch {
                question_id,
                external_id,
                stem_preview: truncate_chars(&stem, MAX_PREVIEW_CHARS),
                reference_source: best_parsed.raw,
                printed_page: best_parsed.printed_page,
                pdf_page: best_parsed.pdf_page,
                chapter_hint: best_parsed.chapter_hint,
                confidence,
            });
        }
    }

    let mut raw_flashcards: Vec<RawFlashcardCandidate> = Vec::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT f.id, f.card_type,
                        json_type(f.source_ref_json, '$.occlusion') IS NOT NULL,
                        f.front, f.source_kind,
                        f.source_highlight_id, h.page_index,
                        f.source_question_id, s.due_epoch_ms, s.lapses
                 FROM flashcards AS f
                 JOIN flashcard_decks AS d ON d.id = f.deck_id
                 LEFT JOIN srs_cards AS s
                   ON s.flashcard_id = f.id AND s.card_kind = 'flashcard'
                 LEFT JOIN library_highlights AS h
                   ON h.id = f.source_highlight_id
                  AND h.deleted_at_ms IS NULL
                  AND h.book_id = ?1
                 WHERE f.deleted_at_ms IS NULL
                   AND d.deleted_at_ms IS NULL
                   AND json_type(f.source_ref_json, '$.osce') IS NULL
                   AND (h.book_id = ?1 OR f.source_question_id IS NOT NULL)",
            )
            .map_err(|e| e.to_string())?;
        let mut rows = stmt.query([trimmed_book_id]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            raw_flashcards.push(RawFlashcardCandidate {
                flashcard_id: row.get(0).map_err(|e| e.to_string())?,
                card_type: row.get(1).map_err(|e| e.to_string())?,
                is_occlusion: row.get::<_, i64>(2).map_err(|e| e.to_string())? != 0,
                front: row.get(3).map_err(|e| e.to_string())?,
                source_kind: row.get(4).map_err(|e| e.to_string())?,
                source_highlight_id: row.get(5).map_err(|e| e.to_string())?,
                highlight_page_raw: row.get(6).map_err(|e| e.to_string())?,
                source_question_id: row.get(7).map_err(|e| e.to_string())?,
                due_epoch_ms: row.get(8).map_err(|e| e.to_string())?,
                lapses: row.get::<_, Option<i64>>(9).map_err(|e| e.to_string())?.unwrap_or(0),
            });
        }
    }

    Ok(BookStudyLinksSeed {
        book_id: trimmed_book_id.to_string(),
        target_book: Some(target_book),
        attempt_stats,
        pending_questions,
        query_keys,
        unique_queries,
        raw_flashcards,
    })
}

/// Resolves citations using `PdfEngine` (no DB lock needed) and assembles the study-links snapshot.
pub fn finalize_book_study_links(
    seed: BookStudyLinksSeed,
    pdf_engine: Option<&PdfEngine>,
) -> BookStudyLinksSnapshot {
    let Some(target_book) = seed.target_book else {
        return BookStudyLinksSnapshot {
            book_id: seed.book_id,
            questions: Vec::new(),
            flashcards: Vec::new(),
        };
    };

    let resolved_unique = resolve_queries_for_book(&target_book, &seed.unique_queries, pdf_engine);
    let max_page_idx = target_book.page_count.saturating_sub(1);

    let mut question_location: HashMap<i64, (Option<u32>, Option<String>, bool)> = HashMap::new();
    let mut questions: Vec<BookQuestionStudyLink> = Vec::with_capacity(seed.pending_questions.len());
    for item in seed.pending_questions {
        let (page_index, page_approximate) = if let Some(pdf_num) = item.pdf_page
            && pdf_num >= 1
        {
            let out_of_bounds = target_book.page_count > 0 && pdf_num > target_book.page_count;
            (Some(pdf_num.saturating_sub(1).min(max_page_idx)), out_of_bounds)
        } else if item.printed_page.is_some() || item.chapter_hint.is_some() {
            let key = (item.printed_page.clone(), item.chapter_hint.clone());
            match seed
                .query_keys
                .get(&key)
                .and_then(|&idx| resolved_unique.get(idx))
                .copied()
                .flatten()
            {
                Some((pg, approx)) => (Some(pg), approx),
                None => (None, false),
            }
        } else {
            (None, false)
        };

        let stats = seed.attempt_stats.get(&item.question_id);
        question_location.insert(
            item.question_id,
            (page_index, item.chapter_hint.clone(), page_approximate),
        );

        questions.push(BookQuestionStudyLink {
            question_id: item.question_id,
            external_id: item.external_id,
            stem_preview: item.stem_preview,
            reference_source: item.reference_source,
            page_index,
            printed_page: item.printed_page,
            chapter_hint: item.chapter_hint,
            page_approximate,
            confidence: item.confidence.to_string(),
            mastery_status: stats.map_or("unseen", AttemptStats::mastery_status).to_string(),
            wrong_attempts: stats.map_or(0, |s| s.wrong),
            total_attempts: stats.map_or(0, |s| s.total),
        });
    }

    questions.sort_by(|a, b| {
        (
            a.page_index.unwrap_or(u32::MAX),
            a.page_approximate,
            a.question_id,
        )
            .cmp(&(
                b.page_index.unwrap_or(u32::MAX),
                b.page_approximate,
                b.question_id,
            ))
    });

    // Deduplicate flashcards by id, preferring direct library_highlight links over inherited QBank links.
    let mut flashcards_by_id: HashMap<String, BookFlashcardStudyLink> = HashMap::new();
    for raw in seed.raw_flashcards {
        let direct_highlight_page = raw.highlight_page_raw.map(|pg| {
            let raw_u32 = u32::try_from(pg.max(0)).unwrap_or(0);
            if target_book.page_count > 0 {
                raw_u32.min(max_page_idx)
            } else {
                raw_u32
            }
        });

        let linked_q = raw.source_question_id.and_then(|qid| question_location.get(&qid));
        if direct_highlight_page.is_none() && linked_q.is_none() {
            continue;
        }

        let (page_index, chapter_hint, page_approximate) = if let Some(pg) = direct_highlight_page {
            (Some(pg), linked_q.and_then(|q| q.1.clone()), false)
        } else if let Some((pg, ch, approx)) = linked_q {
            (*pg, ch.clone(), *approx)
        } else {
            (None, None, false)
        };

        let link = BookFlashcardStudyLink {
            flashcard_id: raw.flashcard_id.clone(),
            card_type: raw.card_type,
            is_occlusion: raw.is_occlusion,
            front_preview: format_flashcard_front_preview(&raw.front),
            source_kind: raw.source_kind,
            page_index,
            chapter_hint,
            page_approximate,
            source_highlight_id: direct_highlight_page.and(raw.source_highlight_id),
            source_question_id: raw.source_question_id,
            due_epoch_ms: raw.due_epoch_ms,
            lapses: raw.lapses,
        };

        let replace = flashcards_by_id.get(&raw.flashcard_id).is_none_or(|prev| {
            prev.source_highlight_id.is_none() && link.source_highlight_id.is_some()
        });
        if replace {
            flashcards_by_id.insert(raw.flashcard_id, link);
        }
    }

    let mut flashcards: Vec<BookFlashcardStudyLink> = flashcards_by_id.into_values().collect();
    flashcards.sort_by(|a, b| {
        (
            a.page_index.unwrap_or(u32::MAX),
            a.source_highlight_id.is_none(),
            a.flashcard_id.as_str(),
        )
            .cmp(&(
                b.page_index.unwrap_or(u32::MAX),
                b.source_highlight_id.is_none(),
                b.flashcard_id.as_str(),
            ))
    });

    BookStudyLinksSnapshot {
        book_id: seed.book_id,
        questions,
        flashcards,
    }
}

pub fn list_book_study_links(
    conn: &Connection,
    book_id: &str,
    pdf_engine: Option<&PdfEngine>,
) -> Result<BookStudyLinksSnapshot, String> {
    let seed = load_book_study_links_seed(conn, book_id)?;
    Ok(finalize_book_study_links(seed, pdf_engine))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory_database;

    fn seed_book(conn: &Connection, id: &str, title: &str, aliases_json: &str, pages: i64, offset: i64) {
        conn.execute(
            "INSERT INTO library_books (
                id, title, authors, file_rel_path, file_sha256,
                page_count, citation_aliases_json, page_label_offset, created_ms, updated_ms
             ) VALUES (?1, ?2, 'Test Author', ?3, ?4, ?5, ?6, ?7, 1, 1)",
            rusqlite::params![
                id,
                title,
                format!("library/books/{id}.pdf"),
                "a".repeat(64),
                pages,
                aliases_json,
                offset
            ],
        )
        .unwrap();
    }

    fn seed_qbank_questions(conn: &mut Connection, items: &[(i64, &str, &str, &str)]) {
        let tx = conn.transaction().unwrap();
        let hex = "b".repeat(64);
        tx.execute(
            "INSERT INTO qbank_sources (id, provider_key, catalog_external_id, created_at_utc)
             VALUES (1, 'gmhs', 'GMHS', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_releases (
                id, source_id, catalog_version, package_version, declared_scope,
                source_exported_at, source_archive_sha256, content_sha256,
                taxonomy_sha256, case_sha256, accepted_at_utc, logical_projection_json,
                is_published, publication_requirement
             ) VALUES (
                1, 1, 1, '1.0.0', 'active-only',
                '2026-01-01T00:00:00Z', ?1, ?1, ?1, ?1,
                '2026-01-01T00:00:00Z', '{}', 0, 1
             )",
            [&hex],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_modules (release_id, external_id, code, name, order_index, source_created_at, source_updated_at)
             VALUES (1, 'mod-1', 1, 'GMHS cơ bản', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO qbank_lessons (release_id, module_external_id, external_id, name, order_index, source_created_at, source_updated_at)
             VALUES (1, 'mod-1', 'les-1', 'Giãn cơ', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        for (idx, &(qid, ext_id, stem, reference_source)) in items.iter().enumerate() {
            tx.execute(
                "INSERT INTO questions (id, source_id, external_id) VALUES (?1, 1, ?2)",
                rusqlite::params![qid, ext_id],
            )
            .unwrap();
            tx.execute(
                "INSERT INTO question_revisions (
                    id, question_id, source_id, origin_release_id, revision_number, origin_kind,
                    module_external_id, lesson_external_id, stem, attending_tip, key_learning_point,
                    reference_source, presentation_sha256
                 ) VALUES (?1, ?1, 1, 1, 1, 'original_import', 'mod-1', 'les-1', ?2, 'Tip', 'Point', ?3, ?4)",
                rusqlite::params![qid, stem, reference_source, "c".repeat(64)],
            )
            .unwrap();
            for (ord, lbl) in [(1, "A"), (2, "B"), (3, "C"), (4, "D")] {
                tx.execute(
                    "INSERT INTO answer_options (revision_id, ordinal, source_option_id, option_text, is_correct, rationale)
                     VALUES (?1, ?2, ?3, 'Opt', ?4, 'Rat')",
                    rusqlite::params![qid, ord, lbl, i64::from(ord == 1)],
                )
                .unwrap();
            }
            tx.execute(
                "INSERT INTO qbank_release_questions (
                    release_id, source_id, question_id, revision_id, source_ordinal,
                    source_record_sha256, source_revision_external_id, live_revision_external_id,
                    academic_lifecycle, source_created_at, source_updated_at
                 ) VALUES (
                    1, 1, ?1, ?1, ?2, ?3, ?4, ?4, 'official',
                    '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
                 )",
                rusqlite::params![qid, (idx + 1) as i64, &hex, format!("rev-{qid}")],
            )
            .unwrap();
        }
        tx.execute("UPDATE qbank_releases SET is_published = 1 WHERE id = 1", [])
            .unwrap();
        for &(qid, _, _, _) in items {
            tx.execute(
                "INSERT INTO question_heads (question_id, active_revision_id, upstream_revision_id, availability)
                 VALUES (?1, ?1, ?1, 'active')",
                [qid],
            )
            .unwrap();
        }
        tx.commit().unwrap();
    }

    fn seed_attempt(
        conn: &Connection,
        session_id: &str,
        qid: i64,
        is_correct: i64,
        submitted_ms: i64,
    ) {
        let selected = if is_correct == 1 { 1 } else { 2 };
        conn.execute(
            "INSERT OR IGNORE INTO study_sessions (
                id, mode, status, title, total_items, started_epoch_ms,
                last_observed_epoch_ms, submitted_epoch_ms, created_at_utc, updated_at_utc
             ) VALUES (?1, 'tutor', 'submitted', 'Tutor', 1, 100, ?2, ?2, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            rusqlite::params![session_id, submitted_ms],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO study_session_items (
                session_id, item_ordinal, mode, question_id, question_revision_id,
                draft_option_ordinal, is_flagged, is_submitted, updated_at_utc
             ) VALUES (?1, 1, 'tutor', ?2, ?2, ?3, 0, 1, '2026-01-01T00:00:00Z')",
            rusqlite::params![session_id, qid, selected],
        )
        .unwrap();
        let item_id: i64 = conn
            .query_row(
                "SELECT id FROM study_session_items WHERE session_id = ?1 AND item_ordinal = 1",
                [session_id],
                |r| r.get(0),
            )
            .unwrap();
        conn.execute(
            "INSERT INTO answer_attempts (
                session_id, session_item_id, mode, question_id, question_revision_id,
                selected_option_ordinal, correct_option_ordinal, is_correct, is_unanswered,
                active_focus_ms, was_flagged, scoring_rule_version,
                submitted_epoch_ms, submitted_at_utc
             ) VALUES (?1, ?2, 'tutor', ?3, ?3, ?4, 1, ?5, 0, 3000, 0, 1, ?6, '2026-01-01T00:00:00Z')",
            rusqlite::params![session_id, item_id, qid, selected, is_correct, submitted_ms],
        )
        .unwrap();
    }

    #[test]
    fn resolves_multi_source_citations_mastery_and_flashcards_without_fake_page_zero() {
        let mut conn = open_in_memory_database().unwrap();
        let miller_id = Uuid::new_v4().to_string();
        let morgan_id = Uuid::new_v4().to_string();

        seed_book(&conn, &miller_id, "Miller's Anesthesia", r#"["Miller 10e"]"#, 3400, 200);
        seed_book(&conn, &morgan_id, "Morgan & Mikhail's Clinical Anesthesiology", r#"["Morgan 7e"]"#, 1200, 10);

        seed_qbank_questions(
            &mut conn,
            &[
                (
                    10,
                    "Q-010",
                    "Liều RSI Rocuronium là bao nhiêu?",
                    "Miller's Anesthesia 10e, Ch. 24, tr. 688; Morgan & Mikhail 7e, Ch. 11, tr. 336",
                ),
                (
                    11,
                    "Q-011",
                    "Câu hỏi chỉ ghi tên sách không ghi trang hoặc chương",
                    "Miller's Anesthesia 10e",
                ),
                (
                    12,
                    "Q-012",
                    "Câu hỏi thuộc sách Morgan",
                    "Morgan & Mikhail 7e, Ch. 11, tr. 100",
                ),
            ],
        );

        // Q-010: mastered (2 latest correct); Q-011: latest wrong
        seed_attempt(&conn, "s-1", 10, 0, 1000);
        seed_attempt(&conn, "s-2", 10, 1, 2000);
        seed_attempt(&conn, "s-3", 10, 1, 3000);
        seed_attempt(&conn, "s-4", 11, 0, 4000);

        // Flashcards: 1 highlight card on Miller page 887, 1 QBank card linked to Q-010, 1 highlight+QBank card deduped
        conn.execute(
            "INSERT INTO library_highlights (id, book_id, page_index, rects_json, color_key, quoted_text, created_ms, updated_ms)
             VALUES ('hl-1', ?1, 887, '[]', 'amber', 'RSI 0.9-1.2 mg/kg', 1, 1)",
            [&miller_id],
        )
        .unwrap();
        conn.execute(
            "INSERT OR IGNORE INTO flashcard_decks (id, name, is_default, created_ms, updated_ms)
             VALUES ('deck-default', 'Mặc định', 1, 1, 1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO flashcards (id, deck_id, card_type, front, back, cloze_template, source_kind, source_highlight_id, source_question_id, created_ms, updated_ms)
             VALUES
               ('fc-hl', 'deck-default', 'cloze', 'Liều RSI {{c1::0,9-1,2 mg/kg::liều}}', '', 'Liều RSI {{c1::0,9-1,2 mg/kg::liều}}', 'library_highlight', 'hl-1', 10, 1, 1),
               ('fc-qb', 'deck-default', 'cloze', 'DUR25 sau Roc 1,2 là {{c1::73 phút}}', '', 'DUR25 sau Roc 1,2 là {{c1::73 phút}}', 'qbank', NULL, 10, 1, 1)",
            [],
        )
        .unwrap();

        let miller_links = list_book_study_links(&conn, &miller_id, None).unwrap();
        assert_eq!(miller_links.questions.len(), 2);

        let q10 = miller_links.questions.iter().find(|q| q.question_id == 10).unwrap();
        assert_eq!(q10.page_index, Some(887)); // (688 - 1) + 200
        assert!(q10.page_approximate);
        assert_eq!(q10.mastery_status, "mastered");
        assert_eq!(q10.wrong_attempts, 1);
        assert_eq!(q10.total_attempts, 3);

        // Must NOT fabricate page_index = 0 when printed_page & chapter_hint are absent
        let q11 = miller_links.questions.iter().find(|q| q.question_id == 11).unwrap();
        assert_eq!(q11.page_index, None);
        assert_eq!(q11.mastery_status, "wrong");

        assert_eq!(miller_links.flashcards.len(), 2);
        let fc_hl = miller_links.flashcards.iter().find(|f| f.flashcard_id == "fc-hl").unwrap();
        assert_eq!(fc_hl.page_index, Some(887));
        assert!(!fc_hl.page_approximate);
        assert_eq!(fc_hl.front_preview, "Liều RSI [liều]");

        let fc_qb = miller_links.flashcards.iter().find(|f| f.flashcard_id == "fc-qb").unwrap();
        assert_eq!(fc_qb.page_index, Some(887));
        assert!(fc_qb.page_approximate);
        assert_eq!(fc_qb.front_preview, "DUR25 sau Roc 1,2 là [...]");

        let morgan_links = list_book_study_links(&conn, &morgan_id, None).unwrap();
        assert_eq!(morgan_links.questions.len(), 2);
        assert!(morgan_links.questions.iter().any(|q| q.question_id == 10));
        assert!(morgan_links.questions.iter().any(|q| q.question_id == 12));

        // Cross-book highlight leak guard + Image Occlusion flag:
        // Highlight belongs to Morgan (page 50), linked to Q-010 which cites both Miller & Morgan.
        // Miller MUST NOT treat Morgan's page 50 as Miller's direct highlight.
        conn.execute(
            "INSERT INTO library_highlights (id, book_id, page_index, rects_json, color_key, quoted_text, created_ms, updated_ms)
             VALUES ('hl-morgan', ?1, 50, '[]', 'amber', 'Morgan note', 1, 1)",
            [&morgan_id],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO flashcards (id, deck_id, card_type, front, back, source_kind, source_highlight_id, source_question_id, source_ref_json, created_ms, updated_ms)
             VALUES ('fc-morgan-hl', 'deck-default', 'basic', 'Hình che cơ quan', 'Đáp án', 'library_highlight', 'hl-morgan', 10, '{\"occlusion\":{\"boxes\":[]}}', 1, 1)",
            [],
        )
        .unwrap();
        let miller_after = list_book_study_links(&conn, &miller_id, None).unwrap();
        let cross = miller_after
            .flashcards
            .iter()
            .find(|f| f.flashcard_id == "fc-morgan-hl")
            .unwrap();
        assert_eq!(cross.source_highlight_id, None);
        assert_eq!(cross.page_index, Some(887));
        assert!(cross.page_approximate);
        assert!(cross.is_occlusion);

        let morgan_after = list_book_study_links(&conn, &morgan_id, None).unwrap();
        let morgan_card = morgan_after
            .flashcards
            .iter()
            .find(|f| f.flashcard_id == "fc-morgan-hl")
            .unwrap();
        assert_eq!(morgan_card.source_highlight_id.as_deref(), Some("hl-morgan"));
        assert_eq!(morgan_card.page_index, Some(50));
        assert!(!morgan_card.page_approximate);
        assert!(morgan_card.is_occlusion);
    }
}
