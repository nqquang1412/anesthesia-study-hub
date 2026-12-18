use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

use crate::db::DbError;
use crate::db::sync_outbox::{enqueue_srs_card_suspended_by_id, enqueue_srs_review_log_by_id};
use crate::srs::advisor::clamp_active_focus_ms;
use crate::srs::fsrs5::{
    FSRS5_SCHEDULER_VERSION, FsrsEngine, FsrsState, RatingIntervalPreview, ReplayLogEntry,
    SrsCardStateKind, SrsRating,
};

/// Errors produced by SQLite SRS persistence and replay operations.
#[derive(Debug, Error)]
pub enum SrsError {
    #[error("invalid SRS input: {0}")]
    InvalidInput(&'static str),
    #[error("SRS card not found: {0}")]
    CardNotFound(String),
    #[error("SRS review log not found: {0}")]
    LogNotFound(String),
    #[error("database error: {0}")]
    Db(#[from] DbError),
}

impl From<rusqlite::Error> for SrsError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Db(DbError::Sqlite(err))
    }
}

/// Discriminator for unified `srs_cards` rows (`qbank` or `flashcard`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SrsCardKind {
    #[serde(rename = "qbank")]
    QBank,
    #[serde(rename = "flashcard")]
    Flashcard,
}

impl SrsCardKind {
    /// Returns the database string stored in `srs_cards.card_kind`.
    pub const fn as_db_str(self) -> &'static str {
        match self {
            Self::QBank => "qbank",
            Self::Flashcard => "flashcard",
        }
    }

    /// Parses the database string stored in `srs_cards.card_kind`.
    pub fn from_db_str(raw: &str) -> Option<Self> {
        match raw {
            "qbank" => Some(Self::QBank),
            "flashcard" => Some(Self::Flashcard),
            _ => None,
        }
    }
}

/// Origin of a review rating stored in `srs_review_logs.rating_source`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RatingSource {
    Auto,
    UserOverride,
    Manual,
}

impl RatingSource {
    /// Returns the database string stored in `srs_review_logs.rating_source`.
    pub const fn as_db_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::UserOverride => "user_override",
            Self::Manual => "manual",
        }
    }

    /// Parses the database string stored in `srs_review_logs.rating_source`.
    pub fn from_db_str(raw: &str) -> Option<Self> {
        match raw {
            "auto" => Some(Self::Auto),
            "user_override" => Some(Self::UserOverride),
            "manual" => Some(Self::Manual),
            _ => None,
        }
    }
}

/// Persisted `srs_cards` row.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SrsCardRecord {
    pub card_id: String,
    pub card_kind: SrsCardKind,
    pub question_id: Option<i64>,
    pub flashcard_id: Option<String>,
    pub pinned_revision_id: Option<i64>,
    pub scheduler_version: String,
    pub state: SrsCardStateKind,
    pub stability: f64,
    pub difficulty: f64,
    pub elapsed_days: f64,
    pub scheduled_days: i64,
    pub due_epoch_ms: i64,
    pub last_review_epoch_ms: Option<i64>,
    pub reps: i64,
    pub lapses: i64,
    pub is_suspended: bool,
    pub created_ms: i64,
    pub updated_ms: i64,
}

impl SrsCardRecord {
    /// Converts the persisted card fields into an [`FsrsState`].
    pub fn to_fsrs_state(&self) -> FsrsState {
        FsrsState {
            state: self.state,
            stability: self.stability,
            difficulty: self.difficulty,
            elapsed_days: self.elapsed_days,
            scheduled_days: self.scheduled_days,
            due_epoch_ms: self.due_epoch_ms,
            last_review_epoch_ms: self.last_review_epoch_ms,
            reps: self.reps,
            lapses: self.lapses,
        }
    }
}

/// Persisted append-only `srs_review_logs` row.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SrsReviewLogRecord {
    pub id: String,
    pub card_id: String,
    pub idempotency_key: String,
    pub supersedes_log_id: Option<String>,
    pub attempt_id: Option<i64>,
    pub rating: SrsRating,
    pub rating_source: RatingSource,
    pub state_before: SrsCardStateKind,
    pub state_after: SrsCardStateKind,
    pub stability_before: f64,
    pub stability_after: f64,
    pub difficulty_before: f64,
    pub difficulty_after: f64,
    pub elapsed_days: f64,
    pub scheduled_days: i64,
    pub review_epoch_ms: i64,
    pub due_epoch_ms_after: i64,
    pub active_focus_ms: Option<i64>,
    pub scheduler_version: String,
    pub source_device_id: Option<String>,
    pub created_ms: i64,
}

/// Result of recording or overriding an SRS review.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SrsReviewOutcome {
    pub card: SrsCardRecord,
    pub log: SrsReviewLogRecord,
    pub idempotent_replay: bool,
    pub interval_previews: [RatingIntervalPreview; 4],
    /// See [`RerateIntervalPreviews::is_exact`]. Defaults to `true` for older payloads.
    #[serde(default = "default_true")]
    pub interval_previews_exact: bool,
}

fn default_true() -> bool {
    true
}

/// Summary counts of due and total SRS cards across QBank and Flashcards.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SrsQueueCounts {
    pub qbank_due_count: i64,
    pub flashcard_due_count: i64,
    pub total_due_count: i64,
    pub qbank_total_count: i64,
    pub flashcard_total_count: i64,
    pub suspended_count: i64,
    #[serde(default)]
    pub flashcard_suspended_count: i64,
}

/// Input payload for recording one SRS review transition.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordSrsReviewInput {
    pub card_id: String,
    pub rating: SrsRating,
    pub rating_source: RatingSource,
    pub idempotency_key: String,
    pub attempt_id: Option<i64>,
    pub active_focus_ms: Option<i64>,
    pub review_epoch_ms: i64,
}

const CARD_SELECT_COLS: &str = "
    card_id, card_kind, question_id, flashcard_id, pinned_revision_id,
    scheduler_version, state, stability, difficulty, elapsed_days, scheduled_days,
    due_epoch_ms, last_review_epoch_ms, reps, lapses, is_suspended, created_ms, updated_ms
";

const LOG_SELECT_COLS: &str = "
    id, card_id, idempotency_key, supersedes_log_id, attempt_id, rating, rating_source,
    state_before, state_after, stability_before, stability_after,
    difficulty_before, difficulty_after, elapsed_days, scheduled_days,
    review_epoch_ms, due_epoch_ms_after, active_focus_ms, scheduler_version,
    source_device_id, created_ms
";

/// Deterministic `srs_cards.card_id` for a QBank question (`qbank:<source_id>:<external_id>`).
pub fn qbank_card_id(source_id: i64, external_id: &str) -> String {
    format!("qbank:{source_id}:{}", external_id.trim())
}

/// Deterministic `srs_cards.card_id` for a flashcard (`fc:<flashcard_id>`).
pub fn flashcard_card_id(flashcard_id: &str) -> String {
    format!("fc:{}", flashcard_id.trim())
}

/// Ensures an `srs_cards` row exists for the given QBank question/revision and returns it.
pub fn ensure_qbank_srs_card(
    conn: &Connection,
    question_id: i64,
    revision_id: i64,
    now_ms: i64,
) -> Result<SrsCardRecord, SrsError> {
    if question_id <= 0 || revision_id <= 0 {
        return Err(SrsError::InvalidInput(
            "question_id and revision_id must be positive",
        ));
    }
    if now_ms < 0 {
        return Err(SrsError::InvalidInput("now_ms must be non-negative"));
    }

    let question_meta: Option<(i64, String)> = conn
        .query_row(
            "SELECT q.source_id, q.external_id
             FROM questions AS q
             JOIN question_revisions AS qr
               ON qr.question_id = q.id AND qr.id = ?2
             WHERE q.id = ?1",
            params![question_id, revision_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;

    let Some((source_id, external_id)) = question_meta else {
        return Err(SrsError::InvalidInput(
            "question_id and revision_id do not match a valid question revision",
        ));
    };

    if let Some(existing) = get_srs_card_by_question(conn, question_id)? {
        return Ok(existing);
    }

    let card_id = qbank_card_id(source_id, &external_id);
    conn.execute(
        "INSERT INTO srs_cards (
            card_id, card_kind, question_id, flashcard_id, pinned_revision_id,
            scheduler_version, state, stability, difficulty, elapsed_days, scheduled_days,
            due_epoch_ms, last_review_epoch_ms, reps, lapses, is_suspended, created_ms, updated_ms
         ) VALUES (
            ?1, 'qbank', ?2, NULL, ?3,
            ?4, 'new', 0.0, 0.0, 0.0, 0,
            ?5, NULL, 0, 0, 0, ?5, ?5
         )
         ON CONFLICT DO NOTHING",
        params![
            card_id,
            question_id,
            revision_id,
            FSRS5_SCHEDULER_VERSION,
            now_ms
        ],
    )?;

    get_srs_card_by_question(conn, question_id)?
        .ok_or_else(|| SrsError::CardNotFound(card_id))
}

/// Ensures an `srs_cards` row exists for the given flashcard and returns it.
pub fn ensure_flashcard_srs_card(
    conn: &Connection,
    flashcard_id: &str,
    now_ms: i64,
) -> Result<SrsCardRecord, SrsError> {
    let trimmed_id = flashcard_id.trim();
    if trimmed_id.is_empty() {
        return Err(SrsError::InvalidInput("flashcard_id must not be empty"));
    }
    if now_ms < 0 {
        return Err(SrsError::InvalidInput("now_ms must be non-negative"));
    }

    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM flashcards WHERE id = ?1 AND deleted_at_ms IS NULL",
            [trimmed_id],
            |row| row.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(SrsError::InvalidInput(
            "flashcard does not exist or has been deleted",
        ));
    }

    if let Some(existing) = get_srs_card_by_flashcard(conn, trimmed_id)? {
        return Ok(existing);
    }

    let card_id = flashcard_card_id(trimmed_id);
    conn.execute(
        "INSERT INTO srs_cards (
            card_id, card_kind, question_id, flashcard_id, pinned_revision_id,
            scheduler_version, state, stability, difficulty, elapsed_days, scheduled_days,
            due_epoch_ms, last_review_epoch_ms, reps, lapses, is_suspended, created_ms, updated_ms
         ) VALUES (
            ?1, 'flashcard', NULL, ?2, NULL,
            ?3, 'new', 0.0, 0.0, 0.0, 0,
            ?4, NULL, 0, 0, 0, ?4, ?4
         )
         ON CONFLICT DO NOTHING",
        params![card_id, trimmed_id, FSRS5_SCHEDULER_VERSION, now_ms],
    )?;

    get_srs_card_by_flashcard(conn, trimmed_id)?
        .ok_or_else(|| SrsError::CardNotFound(card_id))
}

/// Fetches an `srs_cards` row by `card_id`.
pub fn get_srs_card(conn: &Connection, card_id: &str) -> Result<Option<SrsCardRecord>, SrsError> {
    let sql = format!("SELECT {CARD_SELECT_COLS} FROM srs_cards WHERE card_id = ?1");
    conn.query_row(&sql, [card_id], map_card_row)
        .optional()
        .map_err(SrsError::from)
}

/// Computes FSRS-5 interval previews (`1..=4`) for a persisted card at `now_ms`.
pub fn preview_srs_card_intervals(
    conn: &Connection,
    card_id: &str,
    now_ms: i64,
) -> Result<[RatingIntervalPreview; 4], SrsError> {
    if now_ms < 0 {
        return Err(SrsError::InvalidInput("now_ms must be non-negative"));
    }
    let card =
        get_srs_card(conn, card_id)?.ok_or_else(|| SrsError::CardNotFound(card_id.to_string()))?;
    Ok(FsrsEngine::default_v5().preview_intervals(&card.to_fsrs_state(), now_ms))
}

/// FSRS-5 previews for re-rating one review, plus whether they are exact for the card.
#[derive(Debug, Clone, PartialEq)]
pub struct RerateIntervalPreviews {
    /// Schedules `override_srs_review` would persist on that review's log for `[1..=4]`.
    pub interval_previews: [RatingIntervalPreview; 4],
    /// `false` when another active log of the card has the same or a later `review_epoch_ms`:
    /// the card's next due then also depends on that log (or, for an identical timestamp, on the
    /// random id of the future override row), so the previews must not be presented as the
    /// card's next schedule (02-B fallback, ASH-UX-004).
    pub is_exact: bool,
}

/// Computes FSRS-5 previews (`1..=4`) for **re-rating** the review identified by `log_id`.
///
/// The previews start from the card state just *before* the active tip of the log's
/// `supersedes_log_id` chain and are stepped at that review's own timestamp, mirroring the
/// transition [`override_srs_review`] would persist for each rating. When `is_exact` is true,
/// each preview's `scheduled_days`/`due_epoch_ms` equals what would be stored as the card's next
/// schedule if the learner picked that rating now (Truth-telling). Read-only: no row is written.
pub fn preview_srs_rerate_intervals(
    conn: &Connection,
    log_id: &str,
) -> Result<RerateIntervalPreviews, SrsError> {
    let trimmed = log_id.trim();
    if trimmed.is_empty() {
        return Err(SrsError::InvalidInput("log_id must not be empty"));
    }
    let log = find_log_by_id(conn, trimmed)?
        .ok_or_else(|| SrsError::LogNotFound(trimmed.to_string()))?;
    let tip_log = resolve_active_tip(conn, log)?;
    let card = get_srs_card(conn, &tip_log.card_id)?
        .ok_or_else(|| SrsError::CardNotFound(tip_log.card_id.clone()))?;
    let engine = FsrsEngine::default_v5();
    let all_logs = load_card_replay_logs(conn, &tip_log.card_id)?;
    let superseded: HashSet<&str> = all_logs
        .iter()
        .filter_map(|e| e.supersedes_log_id.as_deref())
        .collect();
    let is_exact = !all_logs.iter().any(|e| {
        e.id != tip_log.id
            && !superseded.contains(e.id.as_str())
            && e.review_epoch_ms >= tip_log.review_epoch_ms
    });
    // Same filter as `override_srs_review`; for an identical timestamp the override compares
    // against its new random id, which is why such a case is reported as not exact above.
    let logs_before_tip = filter_active_logs_before(
        &all_logs,
        Some(&tip_log.id),
        tip_log.review_epoch_ms,
        &tip_log.id,
    );
    let before_state = engine.replay(card.created_ms, &logs_before_tip);
    Ok(RerateIntervalPreviews {
        interval_previews: engine.preview_intervals(&before_state, tip_log.review_epoch_ms),
        is_exact,
    })
}

/// Walks the `supersedes_log_id` chain from `log` to its current un-superseded tip.
fn resolve_active_tip(
    conn: &Connection,
    log: SrsReviewLogRecord,
) -> Result<SrsReviewLogRecord, SrsError> {
    let mut tip_log = log;
    let mut visited = HashSet::new();
    visited.insert(tip_log.id.clone());
    while let Some(next_log) = find_superseding_log(conn, &tip_log.id)? {
        if !visited.insert(next_log.id.clone()) {
            return Err(SrsError::InvalidInput(
                "cycle detected in supersedes_log_id chain",
            ));
        }
        tip_log = next_log;
    }
    Ok(tip_log)
}

/// Records one review inside an existing connection/transaction, enforcing `idempotency_key`.
pub fn record_srs_review_in_tx(
    conn: &Connection,
    input: RecordSrsReviewInput,
) -> Result<SrsReviewOutcome, SrsError> {
    let card_id = input.card_id.trim();
    if card_id.is_empty() {
        return Err(SrsError::InvalidInput("card_id must not be empty"));
    }
    let idempotency_key = input.idempotency_key.trim();
    if idempotency_key.is_empty() {
        return Err(SrsError::InvalidInput("idempotency_key must not be empty"));
    }
    if input.review_epoch_ms < 0 {
        return Err(SrsError::InvalidInput(
            "review_epoch_ms must be non-negative",
        ));
    }

    let engine = FsrsEngine::default_v5();

    if let Some(existing_log) = find_log_by_idempotency_key(conn, idempotency_key)? {
        if existing_log.card_id != card_id {
            return Err(SrsError::InvalidInput(
                "idempotency_key already bound to a different card",
            ));
        }
        let card = get_srs_card(conn, &existing_log.card_id)?
            .ok_or_else(|| SrsError::CardNotFound(existing_log.card_id.clone()))?;
        let rerate = preview_srs_rerate_intervals(conn, &existing_log.id)?;
        return Ok(SrsReviewOutcome {
            card,
            log: existing_log,
            idempotent_replay: true,
            interval_previews: rerate.interval_previews,
            interval_previews_exact: rerate.is_exact,
        });
    }

    let card =
        get_srs_card(conn, card_id)?.ok_or_else(|| SrsError::CardNotFound(card_id.to_string()))?;

    let is_out_of_order = card
        .last_review_epoch_ms
        .is_some_and(|prev_ms| input.review_epoch_ms <= prev_ms);

    let log_id = Uuid::new_v4().to_string();
    let before_state = if is_out_of_order {
        let prior_logs = load_card_replay_logs(conn, card_id)?;
        let active_prior =
            filter_active_logs_before(&prior_logs, None, input.review_epoch_ms, &log_id);
        engine.replay(card.created_ms, &active_prior)
    } else {
        card.to_fsrs_state()
    };

    let outcome = engine.step(&before_state, input.rating, input.review_epoch_ms);
    let clamped_focus = input.active_focus_ms.map(clamp_active_focus_ms);
    let source_device_id = resolve_optional_device_id(conn)?;

    let log = insert_review_log(
        conn,
        NewReviewLogParams {
            id: &log_id,
            card_id,
            idempotency_key,
            supersedes_log_id: None,
            attempt_id: input.attempt_id,
            rating: input.rating,
            rating_source: input.rating_source,
            before: &outcome.before,
            after: &outcome.after,
            elapsed_days: outcome.elapsed_days,
            scheduled_days: outcome.scheduled_days,
            review_epoch_ms: input.review_epoch_ms,
            due_epoch_ms_after: outcome.due_epoch_ms,
            active_focus_ms: clamped_focus,
            source_device_id: source_device_id.as_deref(),
            created_ms: input.review_epoch_ms,
        },
    )?;

    let final_state = if is_out_of_order {
        let all_logs = load_card_replay_logs(conn, card_id)?;
        engine.replay(card.created_ms, &all_logs)
    } else {
        outcome.after
    };

    let updated_card = update_card_fsrs_state(
        conn,
        card_id,
        &final_state,
        input.review_epoch_ms.max(card.updated_ms),
    )?;
    enqueue_srs_review_log_by_id(conn, &log.id, input.review_epoch_ms)?;
    let rerate = preview_srs_rerate_intervals(conn, &log.id)?;

    Ok(SrsReviewOutcome {
        card: updated_card,
        log,
        idempotent_replay: false,
        interval_previews: rerate.interval_previews,
        interval_previews_exact: rerate.is_exact,
    })
}

/// Records one review in a dedicated `IMMEDIATE` transaction.
pub fn record_srs_review(
    conn: &mut Connection,
    input: RecordSrsReviewInput,
) -> Result<SrsReviewOutcome, SrsError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let outcome = record_srs_review_in_tx(&tx, input)?;
    tx.commit()?;
    Ok(outcome)
}

/// Appends a `user_override` review log onto the end of the `supersedes_log_id` chain and
/// deterministically replays the card's FSRS-5 state inside an `IMMEDIATE` transaction.
pub fn override_srs_review(
    conn: &mut Connection,
    target_log_id: &str,
    new_rating: SrsRating,
    idempotency_key: &str,
    now_ms: i64,
) -> Result<SrsReviewOutcome, SrsError> {
    let trimmed_target = target_log_id.trim();
    if trimmed_target.is_empty() {
        return Err(SrsError::InvalidInput("target_log_id must not be empty"));
    }
    let trimmed_idem = idempotency_key.trim();
    if trimmed_idem.is_empty() {
        return Err(SrsError::InvalidInput("idempotency_key must not be empty"));
    }
    if now_ms < 0 {
        return Err(SrsError::InvalidInput("now_ms must be non-negative"));
    }

    let engine = FsrsEngine::default_v5();
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;

    let target_log = find_log_by_id(&tx, trimmed_target)?
        .ok_or_else(|| SrsError::LogNotFound(trimmed_target.to_string()))?;

    if let Some(existing_log) = find_log_by_idempotency_key(&tx, trimmed_idem)? {
        if existing_log.card_id != target_log.card_id {
            return Err(SrsError::InvalidInput(
                "idempotency_key already bound to a different card",
            ));
        }
        let card = get_srs_card(&tx, &existing_log.card_id)?
            .ok_or_else(|| SrsError::CardNotFound(existing_log.card_id.clone()))?;
        let rerate = preview_srs_rerate_intervals(&tx, &existing_log.id)?;
        tx.commit()?;
        return Ok(SrsReviewOutcome {
            card,
            log: existing_log,
            idempotent_replay: true,
            interval_previews: rerate.interval_previews,
            interval_previews_exact: rerate.is_exact,
        });
    }

    // Walk to the current un-superseded tip so uq_srs_review_logs_supersedes (1-to-1) holds.
    let tip_log = resolve_active_tip(&tx, target_log)?;

    let card = get_srs_card(&tx, &tip_log.card_id)?
        .ok_or_else(|| SrsError::CardNotFound(tip_log.card_id.clone()))?;

    let new_log_id = Uuid::new_v4().to_string();
    let prior_logs = load_card_replay_logs(&tx, &tip_log.card_id)?;
    let logs_before_tip = filter_active_logs_before(
        &prior_logs,
        Some(&tip_log.id),
        tip_log.review_epoch_ms,
        &new_log_id,
    );
    let before_state = engine.replay(card.created_ms, &logs_before_tip);
    let override_step = engine.step(&before_state, new_rating, tip_log.review_epoch_ms);
    let source_device_id = resolve_optional_device_id(&tx)?;
    let inserted_log = insert_review_log(
        &tx,
        NewReviewLogParams {
            id: &new_log_id,
            card_id: &tip_log.card_id,
            idempotency_key: trimmed_idem,
            supersedes_log_id: Some(&tip_log.id),
            attempt_id: tip_log.attempt_id,
            rating: new_rating,
            rating_source: RatingSource::UserOverride,
            before: &override_step.before,
            after: &override_step.after,
            elapsed_days: override_step.elapsed_days,
            scheduled_days: override_step.scheduled_days,
            review_epoch_ms: tip_log.review_epoch_ms,
            due_epoch_ms_after: override_step.due_epoch_ms,
            active_focus_ms: tip_log.active_focus_ms,
            source_device_id: source_device_id.as_deref(),
            created_ms: now_ms,
        },
    )?;

    let all_logs = load_card_replay_logs(&tx, &tip_log.card_id)?;
    let replayed_state = engine.replay(card.created_ms, &all_logs);
    let updated_card = update_card_fsrs_state(
        &tx,
        &tip_log.card_id,
        &replayed_state,
        now_ms.max(card.updated_ms),
    )?;
    enqueue_srs_review_log_by_id(&tx, &inserted_log.id, now_ms)?;
    let rerate = preview_srs_rerate_intervals(&tx, &inserted_log.id)?;

    tx.commit()?;

    Ok(SrsReviewOutcome {
        card: updated_card,
        log: inserted_log,
        idempotent_replay: false,
        interval_previews: rerate.interval_previews,
        interval_previews_exact: rerate.is_exact,
    })
}

/// Updates `is_suspended` for a card inside an existing connection/transaction.
pub fn set_srs_card_suspended_in_tx(
    conn: &Connection,
    card_id: &str,
    is_suspended: bool,
    now_ms: i64,
) -> Result<SrsCardRecord, SrsError> {
    let trimmed_id = card_id.trim();
    if trimmed_id.is_empty() {
        return Err(SrsError::InvalidInput("card_id must not be empty"));
    }
    if now_ms < 0 {
        return Err(SrsError::InvalidInput("now_ms must be non-negative"));
    }

    let updated = conn.execute(
        "UPDATE srs_cards
         SET is_suspended = ?1, updated_ms = ?2
         WHERE card_id = ?3",
        params![i64::from(is_suspended), now_ms, trimmed_id],
    )?;
    if updated == 0 {
        return Err(SrsError::CardNotFound(trimmed_id.to_string()));
    }
    enqueue_srs_card_suspended_by_id(conn, trimmed_id, now_ms)?;

    get_srs_card(conn, trimmed_id)?.ok_or_else(|| SrsError::CardNotFound(trimmed_id.to_string()))
}

/// Updates `is_suspended` for a card inside a dedicated `IMMEDIATE` transaction.
pub fn set_srs_card_suspended(
    conn: &mut Connection,
    card_id: &str,
    is_suspended: bool,
    now_ms: i64,
) -> Result<SrsCardRecord, SrsError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let record = set_srs_card_suspended_in_tx(&tx, card_id, is_suspended, now_ms)?;
    tx.commit()?;
    Ok(record)
}

/// Deterministically replays all review logs for `card_id` and persists the resulting
/// `srs_cards` state within an existing transaction.
pub fn recompute_srs_card_from_logs_in_tx(
    conn: &Connection,
    card_id: &str,
    now_ms: i64,
) -> Result<SrsCardRecord, SrsError> {
    let trimmed_id = card_id.trim();
    if trimmed_id.is_empty() {
        return Err(SrsError::InvalidInput("card_id must not be empty"));
    }
    if now_ms < 0 {
        return Err(SrsError::InvalidInput("now_ms must be non-negative"));
    }

    let card = get_srs_card(conn, trimmed_id)?
        .ok_or_else(|| SrsError::CardNotFound(trimmed_id.to_string()))?;
    let all_logs = load_card_replay_logs(conn, trimmed_id)?;
    let replayed = FsrsEngine::default_v5().replay(card.created_ms, &all_logs);
    update_card_fsrs_state(conn, trimmed_id, &replayed, now_ms.max(card.updated_ms))
}

/// Queries live SRS due/total counts across active QBank questions and non-deleted flashcards.
pub fn query_srs_queue_counts(
    conn: &Connection,
    now_ms: i64,
) -> Result<SrsQueueCounts, SrsError> {
    if now_ms < 0 {
        return Err(SrsError::InvalidInput("now_ms must be non-negative"));
    }

    let (qbank_due, flashcard_due, qbank_total, flashcard_total, suspended, flashcard_suspended) =
        conn.query_row(
            "SELECT
            COALESCE(SUM(CASE
                WHEN c.card_kind = 'qbank'
                 AND c.is_suspended = 0
                 AND c.due_epoch_ms <= ?1
                 AND COALESCE(qh.availability, 'active') = 'active'
                THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE
                WHEN c.card_kind = 'flashcard'
                 AND c.is_suspended = 0
                 AND c.due_epoch_ms <= ?1
                 AND fc.deleted_at_ms IS NULL
                 AND fd.deleted_at_ms IS NULL
                 AND json_type(fc.source_ref_json, '$.osce') IS NULL
                THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE
                WHEN c.card_kind = 'qbank'
                 AND COALESCE(qh.availability, 'active') = 'active'
                THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE
                WHEN c.card_kind = 'flashcard'
                 AND fc.deleted_at_ms IS NULL
                 AND fd.deleted_at_ms IS NULL
                 AND json_type(fc.source_ref_json, '$.osce') IS NULL
                THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE
                WHEN c.is_suspended = 1
                 AND ((c.card_kind = 'qbank' AND COALESCE(qh.availability, 'active') = 'active')
                   OR (c.card_kind = 'flashcard'
                       AND fc.deleted_at_ms IS NULL
                       AND fd.deleted_at_ms IS NULL
                       AND json_type(fc.source_ref_json, '$.osce') IS NULL))
                THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE
                WHEN c.is_suspended = 1
                 AND c.card_kind = 'flashcard'
                 AND fc.deleted_at_ms IS NULL
                 AND fd.deleted_at_ms IS NULL
                 AND json_type(fc.source_ref_json, '$.osce') IS NULL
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
                    row.get::<_, i64>(5)?,
                ))
            },
        )?;

    Ok(SrsQueueCounts {
        qbank_due_count: qbank_due,
        flashcard_due_count: flashcard_due,
        total_due_count: qbank_due.saturating_add(flashcard_due),
        qbank_total_count: qbank_total,
        flashcard_total_count: flashcard_total,
        suspended_count: suspended,
        flashcard_suspended_count: flashcard_suspended,
    })
}

struct NewReviewLogParams<'a> {
    id: &'a str,
    card_id: &'a str,
    idempotency_key: &'a str,
    supersedes_log_id: Option<&'a str>,
    attempt_id: Option<i64>,
    rating: SrsRating,
    rating_source: RatingSource,
    before: &'a FsrsState,
    after: &'a FsrsState,
    elapsed_days: f64,
    scheduled_days: i64,
    review_epoch_ms: i64,
    due_epoch_ms_after: i64,
    active_focus_ms: Option<i64>,
    source_device_id: Option<&'a str>,
    created_ms: i64,
}

fn insert_review_log(
    conn: &Connection,
    p: NewReviewLogParams<'_>,
) -> Result<SrsReviewLogRecord, SrsError> {
    conn.execute(
        "INSERT INTO srs_review_logs (
            id, card_id, idempotency_key, supersedes_log_id, attempt_id,
            rating, rating_source, state_before, state_after,
            stability_before, stability_after, difficulty_before, difficulty_after,
            elapsed_days, scheduled_days, review_epoch_ms, due_epoch_ms_after,
            active_focus_ms, scheduler_version, source_device_id, created_ms
         ) VALUES (
            ?1, ?2, ?3, ?4, ?5,
            ?6, ?7, ?8, ?9,
            ?10, ?11, ?12, ?13,
            ?14, ?15, ?16, ?17,
            ?18, ?19, ?20, ?21
         )",
        params![
            p.id,
            p.card_id,
            p.idempotency_key,
            p.supersedes_log_id,
            p.attempt_id,
            p.rating.as_i32(),
            p.rating_source.as_db_str(),
            p.before.state.as_db_str(),
            p.after.state.as_db_str(),
            p.before.stability,
            p.after.stability,
            p.before.difficulty,
            p.after.difficulty,
            p.elapsed_days,
            p.scheduled_days,
            p.review_epoch_ms,
            p.due_epoch_ms_after,
            p.active_focus_ms,
            FSRS5_SCHEDULER_VERSION,
            p.source_device_id,
            p.created_ms,
        ],
    )?;

    find_log_by_id(conn, p.id)?.ok_or_else(|| SrsError::LogNotFound(p.id.to_string()))
}

fn update_card_fsrs_state(
    conn: &Connection,
    card_id: &str,
    state: &FsrsState,
    updated_ms: i64,
) -> Result<SrsCardRecord, SrsError> {
    let rows = conn.execute(
        "UPDATE srs_cards
         SET state = ?1,
             stability = ?2,
             difficulty = ?3,
             elapsed_days = ?4,
             scheduled_days = ?5,
             due_epoch_ms = ?6,
             last_review_epoch_ms = ?7,
             reps = ?8,
             lapses = ?9,
             updated_ms = ?10
         WHERE card_id = ?11",
        params![
            state.state.as_db_str(),
            state.stability,
            state.difficulty,
            state.elapsed_days,
            state.scheduled_days,
            state.due_epoch_ms,
            state.last_review_epoch_ms,
            state.reps,
            state.lapses,
            updated_ms,
            card_id,
        ],
    )?;
    if rows == 0 {
        return Err(SrsError::CardNotFound(card_id.to_string()));
    }
    get_srs_card(conn, card_id)?.ok_or_else(|| SrsError::CardNotFound(card_id.to_string()))
}

fn get_srs_card_by_question(
    conn: &Connection,
    question_id: i64,
) -> Result<Option<SrsCardRecord>, SrsError> {
    let sql = format!("SELECT {CARD_SELECT_COLS} FROM srs_cards WHERE question_id = ?1");
    conn.query_row(&sql, [question_id], map_card_row)
        .optional()
        .map_err(SrsError::from)
}

fn get_srs_card_by_flashcard(
    conn: &Connection,
    flashcard_id: &str,
) -> Result<Option<SrsCardRecord>, SrsError> {
    let sql = format!("SELECT {CARD_SELECT_COLS} FROM srs_cards WHERE flashcard_id = ?1");
    conn.query_row(&sql, [flashcard_id], map_card_row)
        .optional()
        .map_err(SrsError::from)
}

fn find_log_by_id(
    conn: &Connection,
    log_id: &str,
) -> Result<Option<SrsReviewLogRecord>, SrsError> {
    let sql = format!("SELECT {LOG_SELECT_COLS} FROM srs_review_logs WHERE id = ?1");
    conn.query_row(&sql, [log_id], map_log_row)
        .optional()
        .map_err(SrsError::from)
}

fn find_log_by_idempotency_key(
    conn: &Connection,
    idempotency_key: &str,
) -> Result<Option<SrsReviewLogRecord>, SrsError> {
    let sql = format!("SELECT {LOG_SELECT_COLS} FROM srs_review_logs WHERE idempotency_key = ?1");
    conn.query_row(&sql, [idempotency_key], map_log_row)
        .optional()
        .map_err(SrsError::from)
}

fn find_superseding_log(
    conn: &Connection,
    supersedes_log_id: &str,
) -> Result<Option<SrsReviewLogRecord>, SrsError> {
    let sql = format!("SELECT {LOG_SELECT_COLS} FROM srs_review_logs WHERE supersedes_log_id = ?1");
    conn.query_row(&sql, [supersedes_log_id], map_log_row)
        .optional()
        .map_err(SrsError::from)
}

fn filter_active_logs_before(
    logs: &[ReplayLogEntry],
    exclude_id: Option<&str>,
    cutoff_epoch_ms: i64,
    cutoff_id: &str,
) -> Vec<ReplayLogEntry> {
    let superseded: HashSet<&str> = logs
        .iter()
        .filter_map(|e| e.supersedes_log_id.as_deref())
        .collect();
    logs.iter()
        .filter(|entry| {
            !superseded.contains(entry.id.as_str())
                && exclude_id != Some(entry.id.as_str())
                && (entry.review_epoch_ms < cutoff_epoch_ms
                    || (entry.review_epoch_ms == cutoff_epoch_ms
                        && entry.id.as_str() < cutoff_id))
        })
        .cloned()
        .collect()
}

fn load_card_replay_logs(
    conn: &Connection,
    card_id: &str,
) -> Result<Vec<ReplayLogEntry>, SrsError> {
    let mut stmt = conn.prepare(
        "SELECT id, supersedes_log_id, rating, review_epoch_ms
         FROM srs_review_logs
         WHERE card_id = ?1
         ORDER BY review_epoch_ms ASC, id ASC",
    )?;
    let rows = stmt.query_map([card_id], |row| {
        let rating_raw: i32 = row.get(2)?;
        let rating = SrsRating::from_i32(rating_raw).ok_or_else(|| {
            rusqlite::Error::FromSqlConversionFailure(
                2,
                rusqlite::types::Type::Integer,
                format!("invalid SRS rating {rating_raw}").into(),
            )
        })?;
        Ok(ReplayLogEntry {
            id: row.get(0)?,
            supersedes_log_id: row.get(1)?,
            rating,
            review_epoch_ms: row.get(3)?,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>().map_err(SrsError::from)
}

fn resolve_optional_device_id(conn: &Connection) -> Result<Option<String>, SrsError> {
    let device_id: Option<String> = conn
        .query_row(
            "SELECT device_id FROM sync_device_state WHERE singleton_id = 1",
            [],
            |row| row.get(0),
        )
        .optional()?;
    Ok(device_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty()))
}

fn map_card_row(row: &Row<'_>) -> rusqlite::Result<SrsCardRecord> {
    let kind_raw: String = row.get(1)?;
    let card_kind = SrsCardKind::from_db_str(&kind_raw).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            1,
            rusqlite::types::Type::Text,
            format!("invalid srs card_kind: {kind_raw}").into(),
        )
    })?;
    let state_raw: String = row.get(6)?;
    let state = SrsCardStateKind::from_db_str(&state_raw).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            6,
            rusqlite::types::Type::Text,
            format!("invalid srs state: {state_raw}").into(),
        )
    })?;
    let suspended_flag: i64 = row.get(15)?;

    Ok(SrsCardRecord {
        card_id: row.get(0)?,
        card_kind,
        question_id: row.get(2)?,
        flashcard_id: row.get(3)?,
        pinned_revision_id: row.get(4)?,
        scheduler_version: row.get(5)?,
        state,
        stability: row.get(7)?,
        difficulty: row.get(8)?,
        elapsed_days: row.get(9)?,
        scheduled_days: row.get(10)?,
        due_epoch_ms: row.get(11)?,
        last_review_epoch_ms: row.get(12)?,
        reps: row.get(13)?,
        lapses: row.get(14)?,
        is_suspended: suspended_flag != 0,
        created_ms: row.get(16)?,
        updated_ms: row.get(17)?,
    })
}

fn map_log_row(row: &Row<'_>) -> rusqlite::Result<SrsReviewLogRecord> {
    let rating_raw: i32 = row.get(5)?;
    let rating = SrsRating::from_i32(rating_raw).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            5,
            rusqlite::types::Type::Integer,
            format!("invalid srs rating: {rating_raw}").into(),
        )
    })?;
    let source_raw: String = row.get(6)?;
    let rating_source = RatingSource::from_db_str(&source_raw).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            6,
            rusqlite::types::Type::Text,
            format!("invalid rating_source: {source_raw}").into(),
        )
    })?;
    let state_before_raw: String = row.get(7)?;
    let state_before = SrsCardStateKind::from_db_str(&state_before_raw).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            7,
            rusqlite::types::Type::Text,
            format!("invalid state_before: {state_before_raw}").into(),
        )
    })?;
    let state_after_raw: String = row.get(8)?;
    let state_after = SrsCardStateKind::from_db_str(&state_after_raw).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            8,
            rusqlite::types::Type::Text,
            format!("invalid state_after: {state_after_raw}").into(),
        )
    })?;

    Ok(SrsReviewLogRecord {
        id: row.get(0)?,
        card_id: row.get(1)?,
        idempotency_key: row.get(2)?,
        supersedes_log_id: row.get(3)?,
        attempt_id: row.get(4)?,
        rating,
        rating_source,
        state_before,
        state_after,
        stability_before: row.get(9)?,
        stability_after: row.get(10)?,
        difficulty_before: row.get(11)?,
        difficulty_after: row.get(12)?,
        elapsed_days: row.get(13)?,
        scheduled_days: row.get(14)?,
        review_epoch_ms: row.get(15)?,
        due_epoch_ms_after: row.get(16)?,
        active_focus_ms: row.get(17)?,
        scheduler_version: row.get(18)?,
        source_device_id: row.get(19)?,
        created_ms: row.get(20)?,
    })
}
