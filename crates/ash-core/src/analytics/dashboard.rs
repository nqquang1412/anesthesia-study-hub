use std::cmp::Reverse;
use std::collections::{BTreeSet, BinaryHeap, HashMap};

use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::db::DbError;
use crate::srs::SrsCardKind;
use crate::time::{
    civil_ymd_from_day_index, clamp_tz_offset_minutes, local_day_index, local_day_start_epoch_ms,
    weekday_mon0_from_day_index,
};

const TREND_DAYS: i64 = 30;
const HEATMAP_WEEKS: i64 = 26;
const HEATMAP_DAYS: i64 = HEATMAP_WEEKS * 7; // 182 days
const FORECAST_DAYS: i64 = 7;
const TUTOR_PACE_MIN_SAMPLES: usize = 20;
const TUTOR_PACE_MAX_SAMPLES: usize = 100;

#[derive(Debug, Error)]
pub enum AnalyticsError {
    #[error("invalid analytics input: {0}")]
    InvalidInput(&'static str),
    #[error("database error: {0}")]
    Db(#[from] DbError),
}

impl From<rusqlite::Error> for AnalyticsError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Db(DbError::Sqlite(err))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueSummary {
    pub qbank_due_count: i64,
    pub flashcard_due_count: i64,
    pub total_due_count: i64,
    pub qbank_total_count: i64,
    pub flashcard_total_count: i64,
    pub suspended_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveSessionCard {
    pub id: String,
    pub mode: String,
    pub status: String,
    pub title: String,
    pub answered_count: i64,
    pub total_items: i64,
    pub current_item_ordinal: i32,
    pub remaining_ms: Option<i64>,
    pub updated_at_utc: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentBookCard {
    pub book_id: String,
    pub title: String,
    pub authors: String,
    pub page_index: u32,
    pub page_count: u32,
    pub last_opened_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccuracyMetric {
    pub correct: i64,
    pub total: i64,
    pub percent: Option<f64>,
    pub recent_30d_correct: i64,
    pub recent_30d_total: i64,
    pub recent_30d_percent: Option<f64>,
    pub prev_30d_correct: i64,
    pub prev_30d_total: i64,
    pub prev_30d_percent: Option<f64>,
    pub delta_percent: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RetentionMetric {
    pub passed: i64,
    pub total: i64,
    pub percent: Option<f64>,
    pub prev_30d_passed: i64,
    pub prev_30d_total: i64,
    pub prev_30d_percent: Option<f64>,
    pub delta_percent: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MasteryBreakdown {
    pub mastered: i64,
    pub learning: i64,
    pub needs_review: i64,
    pub unseen: i64,
    pub total_active: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleCompetencyRow {
    pub external_id: String,
    pub code: i64,
    pub name: String,
    pub order_index: i64,
    pub total_questions: i64,
    pub mastered: i64,
    pub learning: i64,
    pub needs_review: i64,
    pub unseen: i64,
    pub due_srs_count: i64,
    pub attempts_correct: i64,
    pub attempts_total: i64,
    pub accuracy_percent: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LessonCompetencyRow {
    pub external_id: String,
    pub module_external_id: String,
    pub name: String,
    pub order_index: i64,
    pub total_questions: i64,
    pub mastered: i64,
    pub learning: i64,
    pub needs_review: i64,
    pub unseen: i64,
    pub due_srs_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TutorPace {
    pub median_focus_ms: i64,
    pub sample_size: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyTrendPoint {
    pub date_ymd: String,
    pub label_dm: String,
    pub attempts_total: i64,
    pub attempts_correct: i64,
    pub accuracy_percent: Option<f64>,
    pub srs_reviews: i64,
    pub srs_passed: i64,
    pub srs_retention_percent: Option<f64>,
    pub activity_total: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeatmapDayCell {
    pub date_ymd: String,
    pub weekday_mon0: u8,
    pub week_index: i32,
    pub attempts_count: i64,
    pub srs_reviews_count: i64,
    pub total_activity: i64,
    pub intensity_level: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForecastDayBucket {
    pub day_offset: i32,
    pub date_ymd: String,
    pub label_short: String,
    pub qbank_due: i64,
    pub flashcard_due: i64,
    pub total_due: i64,
    pub is_today: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OsceDueTargetDto {
    pub id: String,
    pub title: String,
    pub scope: String,
    pub status: String, // "open_run" | "due" | "scheduled"
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OsceDashboardSummaryDto {
    pub due_count: i64,
    pub scheduled_count: i64,
    pub in_progress_count: i64,
    pub next_target: Option<OsceDueTargetDto>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSnapshot {
    pub generated_epoch_ms: i64,
    pub tz_offset_minutes: i32,
    pub queue: QueueSummary,
    pub resumable_sessions: Vec<ActiveSessionCard>,
    pub recent_book: Option<RecentBookCard>,
    pub tutor_accuracy: AccuracyMetric,
    pub exam_score: AccuracyMetric,
    pub fsrs_retention_30d: RetentionMetric,
    pub mastery: MasteryBreakdown,
    pub modules: Vec<ModuleCompetencyRow>,
    pub lessons: Vec<LessonCompetencyRow>,
    pub tutor_pace: Option<TutorPace>,
    pub trend_30d: Vec<DailyTrendPoint>,
    pub heatmap_26w: Vec<HeatmapDayCell>,
    pub current_streak_days: i64,
    pub longest_streak_days: i64,
    pub forecast_7d: Vec<ForecastDayBucket>,
    pub forecast_overdue_count: i64,
    #[serde(default)]
    pub osce: Option<OsceDashboardSummaryDto>,
    #[serde(default)]
    pub weak_question_count: i64,
    #[serde(default)]
    pub leech_card_count: i64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum QuestionMasteryState {
    Mastered,
    Learning,
    NeedsReview,
    Unseen,
}

fn row_str<'a>(row: &'a rusqlite::Row<'_>, idx: usize) -> rusqlite::Result<&'a str> {
    row.get_ref(idx)?.as_str().map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(idx, rusqlite::types::Type::Text, Box::new(e))
    })
}

fn row_opt_str<'a>(row: &'a rusqlite::Row<'_>, idx: usize) -> rusqlite::Result<Option<&'a str>> {
    row.get_ref(idx)?.as_str_or_null().map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(idx, rusqlite::types::Type::Text, Box::new(e))
    })
}

fn compute_tutor_pace(mut samples: Vec<i64>) -> Option<TutorPace> {
    let n = samples.len();
    if n < TUTOR_PACE_MIN_SAMPLES {
        return None;
    }
    samples.sort_unstable();
    let median_focus_ms = if n % 2 == 1 {
        samples[n / 2]
    } else {
        let lo = samples[n / 2 - 1];
        let hi = samples[n / 2];
        lo + (hi - lo) / 2
    };
    Some(TutorPace {
        median_focus_ms,
        sample_size: n as i64,
    })
}

fn pct(numerator: i64, denominator: i64) -> Option<f64> {
    if denominator <= 0 {
        None
    } else {
        Some((numerator as f64 / denominator as f64) * 100.0)
    }
}

fn pct_delta(recent: Option<f64>, prev: Option<f64>) -> Option<f64> {
    match (recent, prev) {
        (Some(r), Some(p)) => Some(r - p),
        _ => None,
    }
}

fn format_ymd(day_index: i64) -> String {
    let (year, month, day) = civil_ymd_from_day_index(day_index);
    format!("{year:04}-{month:02}-{day:02}")
}

fn format_dm(day_index: i64) -> String {
    let (_, month, day) = civil_ymd_from_day_index(day_index);
    format!("{day:02}/{month:02}")
}

fn short_weekday_vi(day_index: i64) -> &'static str {
    match weekday_mon0_from_day_index(day_index) {
        0 => "T2",
        1 => "T3",
        2 => "T4",
        3 => "T5",
        4 => "T6",
        5 => "T7",
        _ => "CN",
    }
}

fn heatmap_intensity(total_activity: i64) -> u8 {
    match total_activity {
        i64::MIN..=0 => 0,
        1..=3 => 1,
        4..=9 => 2,
        10..=19 => 3,
        _ => 4,
    }
}

fn compute_streaks(active_days: &BTreeSet<i64>, today_idx: i64) -> (i64, i64) {
    if active_days.is_empty() {
        return (0, 0);
    }

    let mut longest = 0i64;
    let mut run = 0i64;
    let mut prev: Option<i64> = None;
    for &day in active_days {
        if prev == Some(day - 1) {
            run += 1;
        } else {
            run = 1;
        }
        if run > longest {
            longest = run;
        }
        prev = Some(day);
    }

    // Current streak starts from today if studied today, or yesterday if not yet reviewed today.
    let anchor = if active_days.contains(&today_idx) {
        Some(today_idx)
    } else if active_days.contains(&(today_idx - 1)) {
        Some(today_idx - 1)
    } else {
        None
    };

    let mut current = 0i64;
    if let Some(mut cursor) = anchor {
        while active_days.contains(&cursor) {
            current += 1;
            cursor -= 1;
        }
    }

    (current, longest)
}

fn resolve_osce_title_scope(
    tx: &rusqlite::Transaction<'_>,
    item_id: &str,
    preferred_revision: Option<&str>,
    fallback_title: Option<&str>,
) -> Result<(String, String), AnalyticsError> {
    let head_payload: Option<String> = tx
        .query_row(
            "SELECT r.payload
             FROM study_resource_heads AS h
             JOIN study_resource_revisions AS r
               ON r.item = h.item AND r.channel = h.channel AND r.revision = h.revision
             WHERE h.item = ?1 AND h.channel = 'body' AND r.deleted = 0
             ORDER BY h.revision ASC
             LIMIT 1",
            [item_id],
            |row| row.get(0),
        )
        .optional()?;

    let payload_raw: Option<String> = if head_payload.is_some() {
        head_payload
    } else if let Some(rev) = preferred_revision {
        tx.query_row(
            "SELECT payload
             FROM study_resource_revisions
             WHERE item = ?1 AND channel = 'body' AND revision = ?2 AND deleted = 0
             LIMIT 1",
            [item_id, rev],
            |row| row.get(0),
        )
        .optional()?
    } else {
        None
    };

    let payload_raw: Option<String> = if payload_raw.is_some() {
        payload_raw
    } else {
        let has_pack_table: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_temp_master WHERE type = 'table' AND name = 'resource_pack')",
                [],
                |row| row.get(0),
            )
            .unwrap_or(false);
        if has_pack_table {
            tx.query_row(
                "SELECT json_extract(metadata, '$.payload') FROM resource_pack WHERE item = ?1",
                [item_id],
                |row| row.get(0),
            )
            .optional()?
        } else {
            None
        }
    };

    if let Some(raw) = payload_raw
        && let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw)
    {
        let title = val["title"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| {
                fallback_title
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
            })
            .unwrap_or_else(|| item_id.to_string());
        let scope = val["scope"]
            .as_str()
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        return Ok((title, scope));
    }

    let title = fallback_title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| item_id.to_string());
    Ok((title, String::new()))
}

fn query_osce_dashboard_summary(
    tx: &rusqlite::Transaction<'_>,
    now_ms: i64,
) -> Result<OsceDashboardSummaryDto, AnalyticsError> {
    let open_run: Option<(String, String)> = tx
        .query_row(
            "SELECT item, revision
             FROM osce_runs
             WHERE status = 'open'
             ORDER BY updated DESC
             LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let in_progress_count: i64 = tx.query_row(
        "SELECT COUNT(*) FROM osce_runs WHERE status = 'open'",
        [],
        |row| row.get(0),
    )?;

    let (due_count, scheduled_count): (i64, i64) = tx.query_row(
        "SELECT
            COALESCE(SUM(CASE WHEN sc.due_epoch_ms <= ?1 THEN 1 ELSE 0 END), 0),
            COUNT(*)
         FROM srs_cards AS sc
         JOIN flashcards AS fc ON fc.id = sc.flashcard_id
         WHERE sc.card_kind = 'flashcard'
           AND sc.is_suspended = 0
           AND fc.deleted_at_ms IS NULL
           AND json_type(fc.source_ref_json, '$.osce') IS NOT NULL
           AND json_extract(fc.source_ref_json, '$.osce.itemId') IS NOT NULL
           AND NOT (
               EXISTS(
                   SELECT 1
                   FROM study_resource_heads AS h
                   WHERE h.item = json_extract(fc.source_ref_json, '$.osce.itemId')
                     AND h.channel = 'body'
               )
               AND NOT EXISTS(
                   SELECT 1
                   FROM study_resource_heads AS h
                   JOIN study_resource_revisions AS r
                     ON r.item = h.item AND r.channel = h.channel AND r.revision = h.revision
                   WHERE h.item = json_extract(fc.source_ref_json, '$.osce.itemId')
                     AND h.channel = 'body'
                     AND r.deleted = 0
               )
           )",
        [now_ms],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    let next_target = if let Some((open_item_id, open_rev_id)) = open_run {
        let (title, scope) =
            resolve_osce_title_scope(tx, &open_item_id, Some(&open_rev_id), None)?;
        Some(OsceDueTargetDto {
            id: open_item_id,
            title,
            scope,
            status: "open_run".to_string(),
        })
    } else {
        let next_card: Option<(String, Option<String>, String, i64)> = tx
            .query_row(
                "SELECT
                    json_extract(fc.source_ref_json, '$.osce.itemId') AS item_id,
                    json_extract(fc.source_ref_json, '$.osce.revisionId') AS rev_id,
                    fc.front,
                    sc.due_epoch_ms
                 FROM srs_cards AS sc
                 JOIN flashcards AS fc ON fc.id = sc.flashcard_id
                 WHERE sc.card_kind = 'flashcard'
                   AND sc.is_suspended = 0
                   AND fc.deleted_at_ms IS NULL
                   AND json_type(fc.source_ref_json, '$.osce') IS NOT NULL
                   AND item_id IS NOT NULL
                   AND NOT (
                       EXISTS(
                           SELECT 1
                           FROM study_resource_heads AS h
                           WHERE h.item = item_id
                             AND h.channel = 'body'
                       )
                       AND NOT EXISTS(
                           SELECT 1
                           FROM study_resource_heads AS h
                           JOIN study_resource_revisions AS r
                             ON r.item = h.item AND r.channel = h.channel AND r.revision = h.revision
                           WHERE h.item = item_id
                             AND h.channel = 'body'
                             AND r.deleted = 0
                       )
                   )
                 ORDER BY sc.due_epoch_ms ASC, item_id ASC
                 LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()?;

        if let Some((item_id, rev_id, front, due_ms)) = next_card {
            let status = if due_ms <= now_ms {
                "due"
            } else {
                "scheduled"
            };
            let (title, scope) =
                resolve_osce_title_scope(tx, &item_id, rev_id.as_deref(), Some(&front))?;
            Some(OsceDueTargetDto {
                id: item_id,
                title,
                scope,
                status: status.to_string(),
            })
        } else {
            None
        }
    };

    Ok(OsceDashboardSummaryDto {
        due_count,
        scheduled_count,
        in_progress_count,
        next_target,
    })
}

/// Queries a single consistent Learning Analytics snapshot in one `DEFERRED` read transaction.
/// All metrics are derived strictly from real database records with `None` instead of fabricated percentages.
pub fn query_dashboard_snapshot(
    conn: &mut Connection,
    now_ms: i64,
    tz_offset_minutes: i32,
) -> Result<DashboardSnapshot, AnalyticsError> {
    if now_ms < 0 {
        return Err(AnalyticsError::InvalidInput("now_ms must be non-negative"));
    }

    let tz = clamp_tz_offset_minutes(tz_offset_minutes);
    let today_idx = local_day_index(now_ms, tz);
    let today_start_ms = local_day_start_epoch_ms(today_idx, tz);
    let today_end_ms = local_day_start_epoch_ms(today_idx + 1, tz);
    let recent_30d_start_ms = local_day_start_epoch_ms(today_idx - (TREND_DAYS - 1), tz);
    let prev_30d_start_ms = local_day_start_epoch_ms(today_idx - (TREND_DAYS * 2 - 1), tz);

    let tx = conn.transaction_with_behavior(TransactionBehavior::Deferred)?;

    // 1. Live FSRS Queue Summary (excluding soft-deleted cards/decks and archived questions).
    let (qbank_due, flashcard_due, qbank_total, flashcard_total, suspended_count) = tx.query_row(
        "SELECT
            COALESCE(SUM(CASE
                WHEN c.card_kind = 'qbank'
                 AND qh.availability = 'active'
                 AND c.is_suspended = 0
                 AND c.due_epoch_ms <= ?1
                THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE
                WHEN c.card_kind = 'flashcard'
                 AND fc.deleted_at_ms IS NULL
                 AND fd.deleted_at_ms IS NULL
                 AND json_type(fc.source_ref_json, '$.osce') IS NULL
                 AND c.is_suspended = 0
                 AND c.due_epoch_ms <= ?1
                THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE
                WHEN c.card_kind = 'qbank'
                 AND qh.availability = 'active'
                THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE
                WHEN c.card_kind = 'flashcard'
                 AND fc.deleted_at_ms IS NULL
                 AND fd.deleted_at_ms IS NULL
                 AND json_type(fc.source_ref_json, '$.osce') IS NULL
                THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE
                WHEN c.is_suspended = 1
                 AND ((c.card_kind = 'qbank' AND qh.availability = 'active')
                   OR (c.card_kind = 'flashcard'
                       AND fc.deleted_at_ms IS NULL
                       AND fd.deleted_at_ms IS NULL
                       AND json_type(fc.source_ref_json, '$.osce') IS NULL))
                THEN 1 ELSE 0 END), 0)
         FROM srs_cards AS c
         LEFT JOIN question_heads AS qh ON qh.question_id = c.question_id
         LEFT JOIN flashcards AS fc ON fc.id = c.flashcard_id
         LEFT JOIN flashcard_decks AS fd ON fd.id = fc.deck_id",
        [now_ms],
        |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
            ))
        },
    )?;

    let queue = QueueSummary {
        qbank_due_count: qbank_due,
        flashcard_due_count: flashcard_due,
        total_due_count: qbank_due.saturating_add(flashcard_due),
        qbank_total_count: qbank_total,
        flashcard_total_count: flashcard_total,
        suspended_count,
    };

    // 2. Resumable sessions (`in_progress` or `paused`).
    let mut resumable_sessions = Vec::new();
    {
        let mut stmt = tx.prepare(
            "SELECT
                id, mode, status, title, answered_count, total_items,
                current_item_ordinal, deadline_epoch_ms, updated_at_utc, filter_snapshot_json
             FROM study_sessions
             WHERE status IN ('in_progress', 'paused')
             ORDER BY last_observed_epoch_ms DESC, started_epoch_ms DESC, id DESC
             LIMIT 3",
        )?;
        let rows = stmt.query_map([], |row| {
            let mode: String = row.get(1)?;
            let deadline_ms: Option<i64> = row.get(7)?;
            let remaining_ms = if mode == "exam" {
                deadline_ms.map(|dl| dl.saturating_sub(now_ms).max(0))
            } else {
                None
            };
            let total_items = row.get(5)?;
            let title = crate::qbank::session::display_session_title(
                row.get(3)?,
                &mode,
                total_items,
                &row.get::<_, String>(9)?,
            );
            Ok(ActiveSessionCard {
                id: row.get(0)?,
                mode,
                status: row.get(2)?,
                title,
                answered_count: row.get(4)?,
                total_items,
                current_item_ordinal: row.get(6)?,
                remaining_ms,
                updated_at_utc: row.get(8)?,
            })
        })?;
        for row in rows {
            resumable_sessions.push(row?);
        }
    }

    // 3. Most recently opened PDF book (books with reading history beat newly imported unopened books).
    let recent_book = tx
        .query_row(
            "SELECT
                lb.id,
                lb.title,
                lb.authors,
                COALESCE(rp.page_index, 0),
                lb.page_count,
                COALESCE(rp.updated_ms, lb.last_opened_ms, lb.updated_ms) AS sort_ms
             FROM library_books AS lb
             LEFT JOIN reading_positions AS rp ON rp.book_id = lb.id
             ORDER BY
                 CASE WHEN rp.updated_ms IS NOT NULL OR lb.last_opened_ms IS NOT NULL THEN 0 ELSE 1 END ASC,
                 sort_ms DESC,
                 lb.created_ms DESC,
                 lb.id ASC
             LIMIT 1",
            [],
            |row| {
                let raw_page_index: i64 = row.get(3)?;
                let raw_page_count: i64 = row.get(4)?;
                let page_count = u32::try_from(raw_page_count.max(1)).unwrap_or(1);
                let page_index = u32::try_from(raw_page_index.max(0))
                    .unwrap_or(0)
                    .min(page_count.saturating_sub(1));
                Ok(RecentBookCard {
                    book_id: row.get(0)?,
                    title: row.get(1)?,
                    authors: row.get(2)?,
                    page_index,
                    page_count,
                    last_opened_ms: row.get(5)?,
                })
            },
        )
        .optional()?;

    // 4. Mastery Policy v1 on active `question_heads` & their `active_revision_id`.
    struct ActiveQuestionMeta {
        question_id: i64,
        module_idx: usize,
        lesson_idx: Option<usize>,
    }
    struct ModuleAcc {
        external_id: String,
        latest_release_id: i64,
        code: i64,
        name: String,
        order_index: i64,
        total_questions: i64,
        mastered: i64,
        learning: i64,
        needs_review: i64,
        unseen: i64,
        due_srs_count: i64,
        attempts_correct: i64,
        attempts_total: i64,
        lesson_indices: HashMap<String, usize>,
    }
    struct LessonAcc {
        external_id: String,
        module_external_id: String,
        module_idx: usize,
        latest_release_id: i64,
        name: String,
        order_index: i64,
        total_questions: i64,
        mastered: i64,
        learning: i64,
        needs_review: i64,
        unseen: i64,
        due_srs_count: i64,
    }

    let mut active_questions: Vec<ActiveQuestionMeta> = Vec::new();
    let mut question_module_map: HashMap<i64, usize> = HashMap::new();
    let mut module_idx_by_ext: HashMap<String, usize> = HashMap::new();
    let mut modules_vec: Vec<ModuleAcc> = Vec::new();
    let mut lessons_vec: Vec<LessonAcc> = Vec::new();

    {
        let mut stmt = tx.prepare(
            "SELECT
                qh.question_id,
                r.origin_release_id,
                m.external_id,
                m.code,
                m.name,
                m.order_index,
                l.external_id,
                l.name,
                l.order_index,
                CASE
                    WHEN sc.question_id IS NOT NULL AND sc.is_suspended = 0 AND sc.due_epoch_ms <= ?1 THEN 1
                    ELSE 0
                END AS is_due
             FROM question_heads AS qh
             JOIN question_revisions AS r
               ON r.id = qh.active_revision_id
              AND r.question_id = qh.question_id
             JOIN qbank_modules AS m
               ON m.release_id = r.origin_release_id
              AND m.external_id = r.module_external_id
             LEFT JOIN qbank_lessons AS l
               ON l.release_id = r.origin_release_id
              AND l.module_external_id = r.module_external_id
              AND l.external_id = r.lesson_external_id
             LEFT JOIN srs_cards AS sc
               ON sc.question_id = qh.question_id
              AND sc.card_kind = 'qbank'
             WHERE qh.availability = 'active'",
        )?;
        let mut rows = stmt.query([now_ms])?;
        while let Some(row) = rows.next()? {
            let question_id: i64 = row.get(0)?;
            let release_id: i64 = row.get(1)?;
            let mod_ext = row_str(row, 2)?;
            let mod_code: i64 = row.get(3)?;
            let mod_name = row_str(row, 4)?;
            let mod_order: i64 = row.get(5)?;
            let les_ext = row_opt_str(row, 6)?;
            let les_name = row_opt_str(row, 7)?;
            let les_order: Option<i64> = row.get(8)?;
            let is_due: i64 = row.get(9)?;

            let module_idx = if let Some(&idx) = module_idx_by_ext.get(mod_ext) {
                idx
            } else {
                let idx = modules_vec.len();
                let owned = mod_ext.to_owned();
                module_idx_by_ext.insert(owned.clone(), idx);
                modules_vec.push(ModuleAcc {
                    external_id: owned,
                    latest_release_id: release_id,
                    code: mod_code,
                    name: mod_name.to_owned(),
                    order_index: mod_order,
                    total_questions: 0,
                    mastered: 0,
                    learning: 0,
                    needs_review: 0,
                    unseen: 0,
                    due_srs_count: 0,
                    attempts_correct: 0,
                    attempts_total: 0,
                    lesson_indices: HashMap::new(),
                });
                idx
            };

            let mod_acc = &mut modules_vec[module_idx];
            mod_acc.total_questions += 1;
            if is_due != 0 {
                mod_acc.due_srs_count += 1;
            }
            if release_id > mod_acc.latest_release_id {
                mod_acc.latest_release_id = release_id;
                mod_acc.code = mod_code;
                mod_acc.name.clear();
                mod_acc.name.push_str(mod_name);
                mod_acc.order_index = mod_order;
            }

            let lesson_idx = if let (Some(l_ext), Some(l_name), Some(l_order)) =
                (les_ext, les_name, les_order)
            {
                let idx = if let Some(&existing_idx) = mod_acc.lesson_indices.get(l_ext) {
                    existing_idx
                } else {
                    let new_idx = lessons_vec.len();
                    let owned_les = l_ext.to_owned();
                    mod_acc.lesson_indices.insert(owned_les.clone(), new_idx);
                    lessons_vec.push(LessonAcc {
                        external_id: owned_les,
                        module_external_id: mod_acc.external_id.clone(),
                        module_idx,
                        latest_release_id: release_id,
                        name: l_name.to_owned(),
                        order_index: l_order,
                        total_questions: 0,
                        mastered: 0,
                        learning: 0,
                        needs_review: 0,
                        unseen: 0,
                        due_srs_count: 0,
                    });
                    new_idx
                };
                let les_acc = &mut lessons_vec[idx];
                les_acc.total_questions += 1;
                if is_due != 0 {
                    les_acc.due_srs_count += 1;
                }
                if release_id > les_acc.latest_release_id {
                    les_acc.latest_release_id = release_id;
                    les_acc.name.clear();
                    les_acc.name.push_str(l_name);
                    les_acc.order_index = l_order;
                }
                Some(idx)
            } else {
                None
            };

            question_module_map.insert(question_id, module_idx);
            active_questions.push(ActiveQuestionMeta {
                question_id,
                module_idx,
                lesson_idx,
            });
        }
    }

    // Collect the latest 2 attempts per active `question_id` on its `active_revision_id`.
    let mut latest_two_by_q: HashMap<i64, [Option<bool>; 2]> = HashMap::new();
    {
        let mut stmt = tx.prepare(
            "SELECT aa.question_id, aa.is_correct
             FROM answer_attempts AS aa
             JOIN question_heads AS qh
               ON qh.question_id = aa.question_id
              AND qh.active_revision_id = aa.question_revision_id
             WHERE qh.availability = 'active'
             ORDER BY aa.question_id ASC, aa.submitted_epoch_ms DESC, aa.id DESC",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let question_id: i64 = row.get(0)?;
            let is_correct = row.get::<_, i64>(1)? != 0;
            let entry = latest_two_by_q.entry(question_id).or_insert([None, None]);
            if entry[0].is_none() {
                entry[0] = Some(is_correct);
            } else if entry[1].is_none() {
                entry[1] = Some(is_correct);
            }
        }
    }

    let mut mastery = MasteryBreakdown {
        mastered: 0,
        learning: 0,
        needs_review: 0,
        unseen: 0,
        total_active: active_questions.len() as i64,
    };

    for q in &active_questions {
        let state = match latest_two_by_q.get(&q.question_id).copied() {
            None | Some([None, _]) => QuestionMasteryState::Unseen,
            Some([Some(false), _]) => QuestionMasteryState::NeedsReview,
            Some([Some(true), Some(true)]) => QuestionMasteryState::Mastered,
            Some([Some(true), Some(false) | None]) => QuestionMasteryState::Learning,
        };
        let mod_acc = &mut modules_vec[q.module_idx];
        let les_acc = q.lesson_idx.map(|idx| &mut lessons_vec[idx]);
        match state {
            QuestionMasteryState::Mastered => {
                mastery.mastered += 1;
                mod_acc.mastered += 1;
                if let Some(les) = les_acc {
                    les.mastered += 1;
                }
            }
            QuestionMasteryState::Learning => {
                mastery.learning += 1;
                mod_acc.learning += 1;
                if let Some(les) = les_acc {
                    les.learning += 1;
                }
            }
            QuestionMasteryState::NeedsReview => {
                mastery.needs_review += 1;
                mod_acc.needs_review += 1;
                if let Some(les) = les_acc {
                    les.needs_review += 1;
                }
            }
            QuestionMasteryState::Unseen => {
                mastery.unseen += 1;
                mod_acc.unseen += 1;
                if let Some(les) = les_acc {
                    les.unseen += 1;
                }
            }
        }
    }

    // 5. Separated Tutor vs Exam accuracy + Daily Trend + Heatmap + Streak.
    #[derive(Default)]
    struct DayBucketAcc {
        attempts_total: i64,
        attempts_correct: i64,
        srs_reviews: i64,
        srs_passed: i64,
    }

    let mut tutor_correct = 0i64;
    let mut tutor_total = 0i64;
    let mut tutor_r30_correct = 0i64;
    let mut tutor_r30_total = 0i64;
    let mut tutor_p30_correct = 0i64;
    let mut tutor_p30_total = 0i64;

    let mut exam_correct = 0i64;
    let mut exam_total = 0i64;
    let mut exam_r30_correct = 0i64;
    let mut exam_r30_total = 0i64;
    let mut exam_p30_correct = 0i64;
    let mut exam_p30_total = 0i64;

    let mut day_buckets: HashMap<i64, DayBucketAcc> = HashMap::new();
    let mut active_days: BTreeSet<i64> = BTreeSet::new();
    let mut tutor_pace_heap: BinaryHeap<Reverse<(i64, i64, i64)>> =
        BinaryHeap::with_capacity(TUTOR_PACE_MAX_SAMPLES + 1);

    {
        let mut stmt = tx.prepare(
            "SELECT id, question_id, mode, is_correct, is_unanswered, submitted_epoch_ms, active_focus_ms
             FROM answer_attempts",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let attempt_id: i64 = row.get(0)?;
            let question_id: i64 = row.get(1)?;
            let mode = row_str(row, 2)?;
            let is_correct = row.get::<_, i64>(3)? != 0;
            let is_unanswered = row.get::<_, i64>(4)? != 0;
            let submitted_ms: i64 = row.get(5)?;
            let active_focus_ms: i64 = row.get(6)?;

            let in_recent_30d = submitted_ms >= recent_30d_start_ms && submitted_ms <= now_ms;
            let in_prev_30d = submitted_ms >= prev_30d_start_ms && submitted_ms < recent_30d_start_ms;

            if mode == "tutor" {
                if !is_unanswered {
                    tutor_total += 1;
                    if is_correct {
                        tutor_correct += 1;
                    }
                    if in_recent_30d {
                        tutor_r30_total += 1;
                        if is_correct {
                            tutor_r30_correct += 1;
                        }
                    } else if in_prev_30d {
                        tutor_p30_total += 1;
                        if is_correct {
                            tutor_p30_correct += 1;
                        }
                    }
                    if active_focus_ms > 0 {
                        let candidate = (submitted_ms, attempt_id, active_focus_ms);
                        if tutor_pace_heap.len() < TUTOR_PACE_MAX_SAMPLES {
                            tutor_pace_heap.push(Reverse(candidate));
                        } else if let Some(mut smallest) = tutor_pace_heap.peek_mut()
                            && (candidate.0, candidate.1) > (smallest.0.0, smallest.0.1)
                        {
                            *smallest = Reverse(candidate);
                        }
                    }
                }
            } else if mode == "exam" {
                // Unanswered Exam items are scored as 0 and included in the denominator.
                exam_total += 1;
                if is_correct && !is_unanswered {
                    exam_correct += 1;
                }
                if in_recent_30d {
                    exam_r30_total += 1;
                    if is_correct && !is_unanswered {
                        exam_r30_correct += 1;
                    }
                } else if in_prev_30d {
                    exam_p30_total += 1;
                    if is_correct && !is_unanswered {
                        exam_p30_correct += 1;
                    }
                }
            }

            if let Some(&mod_idx) = question_module_map.get(&question_id) {
                let mod_acc = &mut modules_vec[mod_idx];
                mod_acc.attempts_total += 1;
                if is_correct && !is_unanswered {
                    mod_acc.attempts_correct += 1;
                }
            }

            let d_idx = local_day_index(submitted_ms, tz);
            active_days.insert(d_idx);
            let b = day_buckets.entry(d_idx).or_default();
            b.attempts_total += 1;
            if is_correct && !is_unanswered {
                b.attempts_correct += 1;
            }
        }
    }

    let tutor_pace = compute_tutor_pace(
        tutor_pace_heap
            .into_iter()
            .map(|Reverse((_, _, focus_ms))| focus_ms)
            .collect(),
    );

    let mut srs_r30_passed = 0i64;
    let mut srs_r30_total = 0i64;
    let mut srs_p30_passed = 0i64;
    let mut srs_p30_total = 0i64;

    {
        let mut stmt = tx.prepare(
            "SELECT s1.review_epoch_ms, s1.rating
             FROM srs_review_logs AS s1
             WHERE NOT EXISTS (
                 SELECT 1 FROM srs_review_logs AS s2
                 WHERE s2.supersedes_log_id = s1.id
             )",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let review_ms: i64 = row.get(0)?;
            let rating: i32 = row.get(1)?;
            let passed = rating >= 2;

            if review_ms >= recent_30d_start_ms && review_ms <= now_ms {
                srs_r30_total += 1;
                if passed {
                    srs_r30_passed += 1;
                }
            } else if review_ms >= prev_30d_start_ms && review_ms < recent_30d_start_ms {
                srs_p30_total += 1;
                if passed {
                    srs_p30_passed += 1;
                }
            }

            let d_idx = local_day_index(review_ms, tz);
            active_days.insert(d_idx);
            let b = day_buckets.entry(d_idx).or_default();
            b.srs_reviews += 1;
            if passed {
                b.srs_passed += 1;
            }
        }
    }

    let tutor_r30_pct = pct(tutor_r30_correct, tutor_r30_total);
    let tutor_p30_pct = pct(tutor_p30_correct, tutor_p30_total);
    let tutor_accuracy = AccuracyMetric {
        correct: tutor_correct,
        total: tutor_total,
        percent: pct(tutor_correct, tutor_total),
        recent_30d_correct: tutor_r30_correct,
        recent_30d_total: tutor_r30_total,
        recent_30d_percent: tutor_r30_pct,
        prev_30d_correct: tutor_p30_correct,
        prev_30d_total: tutor_p30_total,
        prev_30d_percent: tutor_p30_pct,
        delta_percent: pct_delta(tutor_r30_pct, tutor_p30_pct),
    };

    let exam_r30_pct = pct(exam_r30_correct, exam_r30_total);
    let exam_p30_pct = pct(exam_p30_correct, exam_p30_total);
    let exam_score = AccuracyMetric {
        correct: exam_correct,
        total: exam_total,
        percent: pct(exam_correct, exam_total),
        recent_30d_correct: exam_r30_correct,
        recent_30d_total: exam_r30_total,
        recent_30d_percent: exam_r30_pct,
        prev_30d_correct: exam_p30_correct,
        prev_30d_total: exam_p30_total,
        prev_30d_percent: exam_p30_pct,
        delta_percent: pct_delta(exam_r30_pct, exam_p30_pct),
    };

    let srs_r30_pct = pct(srs_r30_passed, srs_r30_total);
    let srs_p30_pct = pct(srs_p30_passed, srs_p30_total);
    let fsrs_retention_30d = RetentionMetric {
        passed: srs_r30_passed,
        total: srs_r30_total,
        percent: srs_r30_pct,
        prev_30d_passed: srs_p30_passed,
        prev_30d_total: srs_p30_total,
        prev_30d_percent: srs_p30_pct,
        delta_percent: pct_delta(srs_r30_pct, srs_p30_pct),
    };

    let (current_streak_days, longest_streak_days) = compute_streaks(&active_days, today_idx);

    let mut trend_30d = Vec::with_capacity(TREND_DAYS as usize);
    let trend_start_idx = today_idx - (TREND_DAYS - 1);
    for day_idx in trend_start_idx..=today_idx {
        let acc = day_buckets.get(&day_idx);
        let attempts_total = acc.map_or(0, |a| a.attempts_total);
        let attempts_correct = acc.map_or(0, |a| a.attempts_correct);
        let srs_reviews = acc.map_or(0, |a| a.srs_reviews);
        let srs_passed = acc.map_or(0, |a| a.srs_passed);
        trend_30d.push(DailyTrendPoint {
            date_ymd: format_ymd(day_idx),
            label_dm: format_dm(day_idx),
            attempts_total,
            attempts_correct,
            accuracy_percent: pct(attempts_correct, attempts_total),
            srs_reviews,
            srs_passed,
            srs_retention_percent: pct(srs_passed, srs_reviews),
            activity_total: attempts_total.saturating_add(srs_reviews),
        });
    }

    let mut heatmap_26w = Vec::with_capacity(HEATMAP_DAYS as usize);
    let heatmap_start_idx = today_idx - (HEATMAP_DAYS - 1);
    let first_monday =
        heatmap_start_idx - i64::from(weekday_mon0_from_day_index(heatmap_start_idx));
    for i in 0..HEATMAP_DAYS {
        let day_idx = heatmap_start_idx + i;
        let acc = day_buckets.get(&day_idx);
        let attempts_count = acc.map_or(0, |a| a.attempts_total);
        let srs_reviews_count = acc.map_or(0, |a| a.srs_reviews);
        let total_activity = attempts_count.saturating_add(srs_reviews_count);
        heatmap_26w.push(HeatmapDayCell {
            date_ymd: format_ymd(day_idx),
            weekday_mon0: weekday_mon0_from_day_index(day_idx),
            week_index: ((day_idx - first_monday) / 7) as i32,
            attempts_count,
            srs_reviews_count,
            total_activity,
            intensity_level: heatmap_intensity(total_activity),
        });
    }

    // 6. 7-day FSRS workload forecast (day 0 = Today including overdue).
    let mut forecast_7d: Vec<ForecastDayBucket> = (0..FORECAST_DAYS)
        .map(|offset| {
            let day_idx = today_idx + offset;
            ForecastDayBucket {
                day_offset: offset as i32,
                date_ymd: format_ymd(day_idx),
                label_short: if offset == 0 {
                    "Hôm nay".to_string()
                } else {
                    short_weekday_vi(day_idx).to_string()
                },
                qbank_due: 0,
                flashcard_due: 0,
                total_due: 0,
                is_today: offset == 0,
            }
        })
        .collect();
    let mut forecast_overdue_count = 0i64;

    {
        let mut stmt = tx.prepare(
            "SELECT c.card_kind, c.due_epoch_ms
             FROM srs_cards AS c
             LEFT JOIN question_heads AS qh ON qh.question_id = c.question_id
             LEFT JOIN flashcards AS fc ON fc.id = c.flashcard_id
             LEFT JOIN flashcard_decks AS fd ON fd.id = fc.deck_id
             WHERE c.is_suspended = 0
               AND (
                   (c.card_kind = 'qbank' AND qh.availability = 'active')
                   OR (c.card_kind = 'flashcard'
                       AND fc.deleted_at_ms IS NULL
                       AND fd.deleted_at_ms IS NULL
                       AND json_type(fc.source_ref_json, '$.osce') IS NULL)
               )",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let kind_raw: String = row.get(0)?;
            let Some(kind) = SrsCardKind::from_db_str(&kind_raw) else {
                continue;
            };
            let due_ms: i64 = row.get(1)?;

            let bucket_idx = if due_ms < today_start_ms {
                forecast_overdue_count += 1;
                Some(0usize)
            } else if due_ms < today_end_ms {
                Some(0usize)
            } else {
                let due_day_idx = local_day_index(due_ms, tz);
                let offset = due_day_idx - today_idx;
                if (1..FORECAST_DAYS).contains(&offset) {
                    Some(offset as usize)
                } else {
                    None
                }
            };

            if let Some(idx) = bucket_idx {
                let bucket = &mut forecast_7d[idx];
                match kind {
                    SrsCardKind::QBank => bucket.qbank_due += 1,
                    SrsCardKind::Flashcard => bucket.flashcard_due += 1,
                }
                bucket.total_due += 1;
            }
        }
    }

    // 7. Sort dynamic module and lesson competency rows deterministically.
    lessons_vec.sort_by(|a, b| {
        let mod_a = &modules_vec[a.module_idx];
        let mod_b = &modules_vec[b.module_idx];
        mod_a
            .order_index
            .cmp(&mod_b.order_index)
            .then_with(|| mod_a.external_id.cmp(&mod_b.external_id))
            .then_with(|| a.order_index.cmp(&b.order_index))
            .then_with(|| a.external_id.cmp(&b.external_id))
    });
    let lessons: Vec<LessonCompetencyRow> = lessons_vec
        .into_iter()
        .map(|l| LessonCompetencyRow {
            external_id: l.external_id,
            module_external_id: l.module_external_id,
            name: l.name,
            order_index: l.order_index,
            total_questions: l.total_questions,
            mastered: l.mastered,
            learning: l.learning,
            needs_review: l.needs_review,
            unseen: l.unseen,
            due_srs_count: l.due_srs_count,
        })
        .collect();

    let mut modules: Vec<ModuleCompetencyRow> = modules_vec
        .into_iter()
        .map(|m| ModuleCompetencyRow {
            external_id: m.external_id,
            code: m.code,
            name: m.name,
            order_index: m.order_index,
            total_questions: m.total_questions,
            mastered: m.mastered,
            learning: m.learning,
            needs_review: m.needs_review,
            unseen: m.unseen,
            due_srs_count: m.due_srs_count,
            attempts_correct: m.attempts_correct,
            attempts_total: m.attempts_total,
            accuracy_percent: pct(m.attempts_correct, m.attempts_total),
        })
        .collect();
    modules.sort_by(|a, b| {
        a.order_index
            .cmp(&b.order_index)
            .then_with(|| a.external_id.cmp(&b.external_id))
    });

    let osce = query_osce_dashboard_summary(&tx, now_ms)?;
    let weak_question_count = crate::studio::count_eligible_in_conn(&tx, false, &[], now_ms)?;
    let leech_card_count = crate::studio::count_eligible_in_conn(&tx, true, &[], now_ms)?;

    tx.commit()?;

    Ok(DashboardSnapshot {
        generated_epoch_ms: now_ms,
        tz_offset_minutes: tz,
        queue,
        resumable_sessions,
        recent_book,
        tutor_accuracy,
        exam_score,
        fsrs_retention_30d,
        mastery,
        modules,
        lessons,
        tutor_pace,
        trend_30d,
        heatmap_26w,
        current_streak_days,
        longest_streak_days,
        forecast_7d,
        forecast_overdue_count,
        osce: Some(osce),
        weak_question_count,
        leech_card_count,
    })
}
