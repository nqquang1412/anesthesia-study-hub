use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::db::DbError;
use crate::knowledge::{KnowledgeIndex, MatchedTermSpan};

const MAX_PREVIEW_LIMIT: u32 = 200;
const MAX_STEM_EXCERPT_CHARS: usize = 160;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QBankPreviewListItem {
    pub question_id: i64,
    pub external_id: String,
    pub module_name: String,
    pub lesson_name: String,
    pub stem_excerpt: String,
    pub reference_source: String,
    pub has_svg: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QBankPreviewOption {
    pub ordinal: i32,
    pub option_label: String,
    pub option_text: String,
    pub is_correct: bool,
    pub rationale: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QBankPreviewMedia {
    pub ordinal: i32,
    pub asset_sha256: String,
    pub width: u32,
    pub height: u32,
    pub caption: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QBankPreviewDetail {
    pub question_id: i64,
    pub revision_id: i64,
    pub external_id: String,
    pub module_name: String,
    pub lesson_name: String,
    pub difficulty: i32,
    pub stem: String,
    pub stem_term_spans: Vec<MatchedTermSpan>,
    pub options: Vec<QBankPreviewOption>,
    pub attending_tip: String,
    pub key_learning_point: String,
    pub key_learning_term_spans: Vec<MatchedTermSpan>,
    pub reference_source: String,
    pub media: Vec<QBankPreviewMedia>,
}

struct ActiveRevisionRow {
    question_id: i64,
    revision_id: i64,
    external_id: String,
    module_name: String,
    lesson_name: String,
    difficulty: i32,
    stem: String,
    attending_tip: String,
    key_learning_point: String,
    reference_source: String,
}

fn build_stem_excerpt(stem: &str) -> String {
    let mut collapsed = String::with_capacity(stem.len().min(MAX_STEM_EXCERPT_CHARS * 4));
    for word in stem.split_whitespace() {
        if !collapsed.is_empty() {
            collapsed.push(' ');
        }
        collapsed.push_str(word);
    }

    if let Some((cutoff_byte, _)) = collapsed
        .char_indices()
        .nth(MAX_STEM_EXCERPT_CHARS.saturating_sub(1))
        && collapsed[cutoff_byte..].chars().nth(1).is_some()
    {
        let mut excerpt = collapsed[..cutoff_byte].trim_end().to_string();
        excerpt.push('…');
        return excerpt;
    }
    collapsed
}

/// Lists active QBank questions in deterministic curriculum order for read-only preview.
pub fn list_active_questions_preview(
    conn: &Connection,
    limit: u32,
    offset: u32,
) -> Result<Vec<QBankPreviewListItem>, DbError> {
    if limit == 0 {
        return Ok(Vec::new());
    }

    let clamped_limit = i64::from(limit.min(MAX_PREVIEW_LIMIT));
    let offset_i64 = i64::from(offset);

    let mut stmt = conn.prepare(
        "SELECT
            qh.question_id,
            q.external_id,
            m.name,
            COALESCE(l.name, ''),
            r.stem,
            r.reference_source,
            EXISTS (
                SELECT 1
                FROM question_revision_media AS qrm
                WHERE qrm.revision_id = r.id
                  AND qrm.placement = 'stem'
            ) AS has_svg
         FROM question_heads AS qh
         JOIN questions AS q ON q.id = qh.question_id
         JOIN question_revisions AS r
             ON r.id = qh.active_revision_id
            AND r.question_id = qh.question_id
         JOIN qbank_modules AS m
             ON r.origin_release_id = m.release_id
            AND r.module_external_id = m.external_id
         LEFT JOIN qbank_lessons AS l
             ON r.origin_release_id = l.release_id
            AND r.module_external_id = l.module_external_id
            AND r.lesson_external_id = l.external_id
         WHERE qh.availability = 'active'
         ORDER BY m.order_index ASC, CASE WHEN l.order_index IS NULL THEN 1 ELSE 0 END ASC, l.order_index ASC, q.external_id ASC, q.id ASC
         LIMIT ?1 OFFSET ?2",
    )?;

    let rows = stmt.query_map(params![clamped_limit, offset_i64], |row| {
        let stem: String = row.get(4)?;
        let has_svg_flag: i64 = row.get(6)?;
        Ok(QBankPreviewListItem {
            question_id: row.get(0)?,
            external_id: row.get(1)?,
            module_name: row.get(2)?,
            lesson_name: row.get(3)?,
            stem_excerpt: build_stem_excerpt(&stem),
            reference_source: row.get(5)?,
            has_svg: has_svg_flag != 0,
        })
    })?;

    rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
}

/// Loads one active QBank question revision with options, stem SVG media,
/// and Aho-Corasick personal term spans without mutating immutable revisions.
pub fn get_active_question_preview(
    conn: &Connection,
    question_id: i64,
    knowledge: &KnowledgeIndex,
) -> Result<Option<QBankPreviewDetail>, DbError> {
    let head = conn
        .query_row(
            "SELECT
                qh.question_id,
                r.id,
                q.external_id,
                m.name,
                COALESCE(l.name, ''),
                r.difficulty,
                r.stem,
                r.attending_tip,
                r.key_learning_point,
                r.reference_source
             FROM question_heads AS qh
             JOIN questions AS q ON q.id = qh.question_id
             JOIN question_revisions AS r
                 ON r.id = qh.active_revision_id
                AND r.question_id = qh.question_id
             JOIN qbank_modules AS m
                 ON r.origin_release_id = m.release_id
                AND r.module_external_id = m.external_id
             LEFT JOIN qbank_lessons AS l
                 ON r.origin_release_id = l.release_id
                AND r.module_external_id = l.module_external_id
                AND r.lesson_external_id = l.external_id
             WHERE qh.question_id = ?1
               AND qh.availability = 'active'",
            [question_id],
            |row| {
                Ok(ActiveRevisionRow {
                    question_id: row.get(0)?,
                    revision_id: row.get(1)?,
                    external_id: row.get(2)?,
                    module_name: row.get(3)?,
                    lesson_name: row.get(4)?,
                    difficulty: row.get(5)?,
                    stem: row.get(6)?,
                    attending_tip: row.get(7)?,
                    key_learning_point: row.get(8)?,
                    reference_source: row.get(9)?,
                })
            },
        )
        .optional()?;

    let Some(rev) = head else {
        return Ok(None);
    };

    let options = load_revision_options(conn, rev.revision_id)?;
    let media = load_revision_media(conn, rev.revision_id)?;
    let stem_term_spans = knowledge.scan_text(&rev.stem);
    let key_learning_term_spans = knowledge.scan_text(&rev.key_learning_point);

    Ok(Some(QBankPreviewDetail {
        question_id: rev.question_id,
        revision_id: rev.revision_id,
        external_id: rev.external_id,
        module_name: rev.module_name,
        lesson_name: rev.lesson_name,
        difficulty: rev.difficulty,
        stem: rev.stem,
        stem_term_spans,
        options,
        attending_tip: rev.attending_tip,
        key_learning_point: rev.key_learning_point,
        key_learning_term_spans,
        reference_source: rev.reference_source,
        media,
    }))
}

pub(crate) fn load_revision_options(
    conn: &Connection,
    revision_id: i64,
) -> Result<Vec<QBankPreviewOption>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT
            ordinal,
            source_option_id,
            option_text,
            is_correct,
            rationale
         FROM answer_options
         WHERE revision_id = ?1
         ORDER BY ordinal ASC",
    )?;

    let rows = stmt.query_map([revision_id], |row| {
        let is_correct_flag: i64 = row.get(3)?;
        Ok(QBankPreviewOption {
            ordinal: row.get(0)?,
            option_label: row.get(1)?,
            option_text: row.get(2)?,
            is_correct: is_correct_flag != 0,
            rationale: row.get(4)?,
        })
    })?;

    rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
}

pub(crate) fn load_revision_media(
    conn: &Connection,
    revision_id: i64,
) -> Result<Vec<QBankPreviewMedia>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT
            qrm.ordinal,
            qrm.asset_sha256,
            ma.width,
            ma.height,
            qrm.caption
         FROM question_revision_media AS qrm
         JOIN media_assets AS ma ON ma.sha256 = qrm.asset_sha256
         WHERE qrm.revision_id = ?1
           AND qrm.placement = 'stem'
         ORDER BY qrm.ordinal ASC",
    )?;

    let rows = stmt.query_map([revision_id], |row| {
        Ok(QBankPreviewMedia {
            ordinal: row.get(0)?,
            asset_sha256: row.get(1)?,
            width: row.get(2)?,
            height: row.get(3)?,
            caption: row.get(4)?,
        })
    })?;

    rows.collect::<Result<Vec<_>, _>>().map_err(DbError::from)
}

#[cfg(test)]
mod tests {
    use super::{MAX_STEM_EXCERPT_CHARS, build_stem_excerpt};

    #[test]
    fn build_stem_excerpt_collapses_whitespace_and_truncates_utf8_safely() {
        assert_eq!(
            build_stem_excerpt("  Bệnh nhân\n\t gây   mê  "),
            "Bệnh nhân gây mê"
        );

        let exact = "á".repeat(MAX_STEM_EXCERPT_CHARS);
        assert_eq!(build_stem_excerpt(&exact), exact);

        let over = "á".repeat(MAX_STEM_EXCERPT_CHARS + 5);
        let truncated = build_stem_excerpt(&over);
        assert_eq!(truncated.chars().count(), MAX_STEM_EXCERPT_CHARS);
        assert!(truncated.ends_with('…'));
    }
}
