use ash_storage::{StorageError, atomic::validate_sha256_hex};
use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use thiserror::Error;
use uuid::Uuid;

use crate::db::fts::{self, normalize_vietnamese_nfc};
use crate::db::sync_outbox::{
    enqueue_deck_upsert_by_id, enqueue_flashcard_upsert_by_id, enqueue_tombstone_event,
};
use crate::db::{DbError, resolve_local_device_id, write_sync_tombstone};
use crate::flashcards::cloze::{
    ClozeBlank, derive_cloze_front_text, derive_cloze_revealed_text, parse_cloze_blanks,
};
use crate::flashcards::media::MAX_FLASHCARD_IMAGE_BYTES;
use crate::srs::{
    FsrsEngine, RatingIntervalPreview, RatingSource, RecordSrsReviewInput, SrsCardKind,
    SrsCardRecord, SrsCardStateKind, SrsError, SrsRating, SrsReviewOutcome,
    ensure_flashcard_srs_card, flashcard_card_id, get_srs_card, record_srs_review_in_tx,
    set_srs_card_suspended_in_tx,
};

pub const DEFAULT_DECK_ID: &str = "deck-default";
pub const FLASHCARD_FTS_ENTITY_KIND: &str = "flashcard";
pub const TOMBSTONE_TTL_MS: i64 = crate::db::TOMBSTONE_TTL_MS;

// Chỉ lưu trong SQLite. Khi gửi tiếp, ánh xạ về các trường nguồn v1,
// không để khóa nội bộ xuất hiện trong sourceRef hoặc UI.
pub const PENDING_SOURCE_KEY: &str = "_ashPendingSource";

pub fn take_pending_source(source_ref: &mut Value) -> Option<Value> {
    source_ref.as_object_mut()?.remove(PENDING_SOURCE_KEY)
}

/// Trình sửa có thể trả 1 thay cho 1.0, kể cả trong mảng hoặc đối tượng lồng nhau.
pub fn same_source_ref(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len()
                && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same_source_ref(v, w)))
        }
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(v, w)| same_source_ref(v, w))
        }
        (Value::Number(x), Value::Number(y)) if x.is_f64() != y.is_f64() => {
            // Tránh làm tròn hai mã nguyên lớn khác nhau về cùng một f64.
            let (float, int) = if x.is_f64() { (x, y) } else { (y, x) };
            float
                .as_f64()
                .is_some_and(|f| f.fract() == 0.0 && Some(f as i128) == int.as_i128())
        }
        _ => a == b,
    }
}

const DEFAULT_DECK_NAME: &str = "Bộ thẻ mặc định";
const DEFAULT_DECK_COLOR: &str = "teal";
const MAX_DECK_NAME_CHARS: usize = 120;
const MAX_DECK_DESC_CHARS: usize = 500;
const MAX_DECK_COLOR_CHARS: usize = 32;
const MAX_CARD_TEXT_CHARS: usize = 8000;
const MAX_EXTRA_NOTE_CHARS: usize = 4000;
const MAX_IMAGE_CAPTION_CHARS: usize = 300;
const MAX_LIST_LIMIT: u32 = 500;

/// Errors produced by flashcard deck, card, cloze, media, and review operations.
#[derive(Debug, Error)]
pub enum FlashcardError {
    #[error("invalid flashcard input: {0}")]
    InvalidInput(&'static str),
    #[error("invalid cloze template: {0}")]
    InvalidCloze(&'static str),
    #[error("invalid flashcard image: {0}")]
    InvalidImage(&'static str),
    #[error("flashcard image exceeds maximum size of {MAX_FLASHCARD_IMAGE_BYTES} bytes")]
    ImageTooLarge,
    #[error("flashcard image dimensions {width}x{height} exceed limit or are zero")]
    ImageDimensionsOutOfRange { width: u32, height: u32 },
    #[error("flashcard deck not found: {0}")]
    DeckNotFound(String),
    #[error("cannot delete default flashcard deck")]
    CannotDeleteDefaultDeck,
    #[error("flashcard deck still contains active flashcards")]
    DeckNotEmpty,
    #[error("flashcard not found: {0}")]
    CardNotFound(String),
    #[error("flashcard media blob not found: {0}")]
    MediaNotFound(String),
    #[error("source question not found: {0}")]
    SourceQuestionNotFound(i64),
    #[error("source highlight not found or deleted: {0}")]
    SourceHighlightNotFound(String),
    #[error("SRS error: {0}")]
    Srs(#[from] SrsError),
    #[error("storage error: {0}")]
    Storage(#[from] StorageError),
    #[error("database error: {0}")]
    Db(#[from] DbError),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

impl From<rusqlite::Error> for FlashcardError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Db(DbError::Sqlite(err))
    }
}

/// Discriminator for `flashcards.card_type`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FlashcardCardType {
    Basic,
    Cloze,
}

impl FlashcardCardType {
    pub const fn as_db_str(self) -> &'static str {
        match self {
            Self::Basic => "basic",
            Self::Cloze => "cloze",
        }
    }

    pub fn from_db_str(raw: &str) -> Option<Self> {
        match raw {
            "basic" => Some(Self::Basic),
            "cloze" => Some(Self::Cloze),
            _ => None,
        }
    }
}

/// Origin of a flashcard (`manual`, `qbank`, or `library_highlight`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FlashcardSourceKind {
    #[default]
    Manual,
    #[serde(rename = "qbank")]
    QBank,
    LibraryHighlight,
}

impl FlashcardSourceKind {
    pub const fn as_db_str(self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::QBank => "qbank",
            Self::LibraryHighlight => "library_highlight",
        }
    }

    pub fn from_db_str(raw: &str) -> Option<Self> {
        match raw {
            "manual" => Some(Self::Manual),
            "qbank" => Some(Self::QBank),
            "library_highlight" => Some(Self::LibraryHighlight),
            _ => None,
        }
    }
}

/// Persisted `flashcard_decks` row with live active card count.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardDeckRecord {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub color_token: Option<String>,
    pub sort_order: i64,
    pub is_default: bool,
    pub card_count: i64,
    pub created_ms: i64,
    pub updated_ms: i64,
}

/// Reference to a validated blob stored in `flashcard_media_blobs`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardImageRef {
    pub sha256: String,
    #[serde(default)]
    pub caption: Option<String>,
}

/// Persisted `flashcards` row enriched with deck name, highlight book/page link, and SRS summary.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardRecord {
    pub id: String,
    pub deck_id: String,
    pub deck_name: String,
    pub card_type: FlashcardCardType,
    pub front: String,
    pub back: String,
    pub cloze_template: Option<String>,
    pub extra_note: Option<String>,
    pub image_refs: Vec<FlashcardImageRef>,
    pub source_kind: FlashcardSourceKind,
    pub source_ref: Value,
    pub source_question_id: Option<i64>,
    pub source_highlight_id: Option<String>,
    pub book_id: Option<String>,
    pub book_title: Option<String>,
    pub page_index: Option<u32>,
    pub is_suspended: bool,
    pub due_epoch_ms: Option<i64>,
    pub created_ms: i64,
    pub updated_ms: i64,
}

/// Due flashcard ready for FSRS-5 review with 4 interval previews.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardReviewItem {
    pub card: FlashcardRecord,
    pub srs: SrsCardRecord,
    pub cloze_blanks: Vec<ClozeBlank>,
    pub interval_previews: [RatingIntervalPreview; 4],
}

/// Input payload for creating a Basic or Cloze flashcard.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateFlashcardInput {
    pub deck_id: Option<String>,
    pub card_type: FlashcardCardType,
    pub front: String,
    pub back: String,
    pub cloze_template: Option<String>,
    pub extra_note: Option<String>,
    #[serde(default)]
    pub image_refs: Vec<FlashcardImageRef>,
    #[serde(default)]
    pub source_kind: FlashcardSourceKind,
    #[serde(default)]
    pub source_ref: Option<Value>,
    pub source_question_id: Option<i64>,
    pub source_highlight_id: Option<String>,
}

/// Input payload for updating an existing active Basic or Cloze flashcard.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateFlashcardInput {
    pub deck_id: Option<String>,
    pub card_type: FlashcardCardType,
    pub front: String,
    pub back: String,
    pub cloze_template: Option<String>,
    pub extra_note: Option<String>,
    #[serde(default)]
    pub image_refs: Vec<FlashcardImageRef>,
    #[serde(default)]
    pub source_kind: FlashcardSourceKind,
    #[serde(default)]
    pub source_ref: Option<Value>,
    pub source_question_id: Option<i64>,
    pub source_highlight_id: Option<String>,
}

#[derive(Debug)]
struct RawCardInput<'a> {
    card_type: FlashcardCardType,
    front: &'a str,
    back: &'a str,
    cloze_template: Option<&'a str>,
    extra_note: Option<&'a str>,
    image_refs: &'a [FlashcardImageRef],
    source_ref: Option<&'a Value>,
    source_question_id: Option<i64>,
    source_highlight_id: Option<&'a str>,
    existing_source_highlight_id: Option<&'a str>,
}

struct NormalizedCardFields {
    front: String,
    back: String,
    cloze_template: Option<String>,
    extra_note: Option<String>,
    image_refs_json: String,
    source_ref_json: String,
    source_highlight_id: Option<String>,
}

const DECK_SELECT_SQL: &str = "
    SELECT d.id, d.name, d.description, d.color_token, d.sort_order, d.is_default,
           (SELECT COUNT(*) FROM flashcards f
            WHERE f.deck_id = d.id AND f.deleted_at_ms IS NULL) AS card_count,
           d.created_ms, d.updated_ms
    FROM flashcard_decks d
";

const FLASHCARD_SELECT_COLS: &str = "
    f.id, f.deck_id, d.name, f.card_type, f.front, f.back, f.cloze_template,
    f.extra_note, f.image_refs_json, f.source_kind, f.source_ref_json,
    f.source_question_id, f.source_highlight_id, h.book_id, b.title, h.page_index,
    COALESCE(sc.is_suspended, 0), sc.due_epoch_ms, f.created_ms, f.updated_ms
";

const FLASHCARD_FROM_JOINS: &str = "
    FROM flashcards f
    INNER JOIN flashcard_decks d ON d.id = f.deck_id
    LEFT JOIN library_highlights h ON h.id = f.source_highlight_id AND h.deleted_at_ms IS NULL
    LEFT JOIN library_books b ON b.id = h.book_id
    LEFT JOIN srs_cards sc ON sc.flashcard_id = f.id AND sc.card_kind = 'flashcard'
";

fn validate_non_negative_ts(ts_ms: i64) -> Result<(), FlashcardError> {
    if ts_ms < 0 {
        return Err(FlashcardError::InvalidInput("timestamp must be non-negative"));
    }
    Ok(())
}

fn validate_non_empty_id(raw: &str, msg: &'static str) -> Result<String, FlashcardError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(FlashcardError::InvalidInput(msg));
    }
    Ok(trimmed.to_string())
}

fn normalize_deck_fields(
    name: &str,
    description: Option<&str>,
    color_token: Option<&str>,
) -> Result<(String, Option<String>, Option<String>), FlashcardError> {
    let clean_name = normalize_vietnamese_nfc(name.trim());
    let name_len = clean_name.chars().count();
    if name_len == 0 || name_len > MAX_DECK_NAME_CHARS {
        return Err(FlashcardError::InvalidInput(
            "deck name must be between 1 and 120 characters",
        ));
    }

    let clean_desc = description
        .map(|d| normalize_vietnamese_nfc(d.trim()))
        .filter(|d| !d.is_empty());
    if let Some(desc) = &clean_desc
        && desc.chars().count() > MAX_DECK_DESC_CHARS
    {
        return Err(FlashcardError::InvalidInput(
            "deck description exceeds 500 characters",
        ));
    }

    let clean_color = color_token
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty());
    if let Some(color) = &clean_color
        && color.chars().count() > MAX_DECK_COLOR_CHARS
    {
        return Err(FlashcardError::InvalidInput(
            "deck color_token exceeds 32 characters",
        ));
    }

    Ok((clean_name, clean_desc, clean_color))
}

fn map_deck_row(row: &Row<'_>) -> rusqlite::Result<FlashcardDeckRecord> {
    let is_default_raw: i64 = row.get(5)?;
    Ok(FlashcardDeckRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        description: row.get(2)?,
        color_token: row.get(3)?,
        sort_order: row.get(4)?,
        is_default: is_default_raw != 0,
        card_count: row.get(6)?,
        created_ms: row.get(7)?,
        updated_ms: row.get(8)?,
    })
}

fn get_active_deck(
    conn: &Connection,
    deck_id: &str,
) -> Result<Option<FlashcardDeckRecord>, FlashcardError> {
    let sql = format!("{DECK_SELECT_SQL} WHERE d.id = ?1 AND d.deleted_at_ms IS NULL");
    conn.query_row(&sql, [deck_id], map_deck_row)
        .optional()
        .map_err(FlashcardError::from)
}

/// Ensures the built-in `deck-default` deck exists and is active.
pub fn ensure_default_deck(
    conn: &Connection,
    now_ms: i64,
) -> Result<FlashcardDeckRecord, FlashcardError> {
    validate_non_negative_ts(now_ms)?;

    conn.execute_batch("SAVEPOINT ash_ensure_default_deck")?;
    let res = (|| -> Result<FlashcardDeckRecord, FlashcardError> {
        let changed = conn.execute(
            "INSERT INTO flashcard_decks (
                id, name, description, color_token, sort_order, is_default,
                created_ms, updated_ms, deleted_at_ms
             ) VALUES (?1, ?2, NULL, ?3, 0, 1, ?4, ?4, NULL)
             ON CONFLICT(id) DO UPDATE SET
                is_default = 1,
                deleted_at_ms = NULL,
                updated_ms = excluded.updated_ms
             WHERE flashcard_decks.deleted_at_ms IS NOT NULL OR flashcard_decks.is_default = 0",
            params![DEFAULT_DECK_ID, DEFAULT_DECK_NAME, DEFAULT_DECK_COLOR, now_ms],
        )?;
        let deck = get_active_deck(conn, DEFAULT_DECK_ID)?
            .ok_or_else(|| FlashcardError::DeckNotFound(DEFAULT_DECK_ID.to_string()))?;
        if changed > 0 {
            enqueue_deck_upsert_by_id(conn, DEFAULT_DECK_ID, now_ms)?;
        }
        Ok(deck)
    })();

    match res {
        Ok(deck) => {
            conn.execute_batch("RELEASE SAVEPOINT ash_ensure_default_deck")?;
            Ok(deck)
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT ash_ensure_default_deck; RELEASE SAVEPOINT ash_ensure_default_deck;",
            );
            Err(err)
        }
    }
}

/// Lists all active (`deleted_at_ms IS NULL`) flashcard decks ordered by default status and `sort_order`.
pub fn list_decks(conn: &Connection) -> Result<Vec<FlashcardDeckRecord>, FlashcardError> {
    let sql = format!(
        "{DECK_SELECT_SQL}
         WHERE d.deleted_at_ms IS NULL
         ORDER BY d.is_default DESC, d.sort_order ASC, d.created_ms ASC, d.id ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_deck_row)?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(FlashcardError::from)
}

/// Creates a new user flashcard deck.
pub fn create_deck(
    conn: &mut Connection,
    name: &str,
    description: Option<&str>,
    color_token: Option<&str>,
    now_ms: i64,
) -> Result<FlashcardDeckRecord, FlashcardError> {
    validate_non_negative_ts(now_ms)?;
    let (clean_name, clean_desc, clean_color) =
        normalize_deck_fields(name, description, color_token)?;

    let id = Uuid::new_v4().to_string();
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let next_sort_order: i64 = tx.query_row(
        "SELECT COALESCE(MAX(sort_order), 0) + 1
         FROM flashcard_decks
         WHERE deleted_at_ms IS NULL",
        [],
        |row| row.get(0),
    )?;
    tx.execute(
        "INSERT INTO flashcard_decks (
            id, name, description, color_token, sort_order, is_default,
            created_ms, updated_ms, deleted_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?6, NULL)",
        params![
            &id,
            &clean_name,
            &clean_desc,
            &clean_color,
            next_sort_order,
            now_ms
        ],
    )?;

    let deck = get_active_deck(&tx, &id)?
        .ok_or_else(|| FlashcardError::DeckNotFound(id.clone()))?;
    enqueue_deck_upsert_by_id(&tx, &id, now_ms)?;
    tx.commit()?;
    Ok(deck)
}

/// Updates an active flashcard deck and re-syncs FTS5 documents if its name changed.
pub fn update_deck(
    conn: &mut Connection,
    deck_id: &str,
    name: &str,
    description: Option<&str>,
    color_token: Option<&str>,
    sort_order: Option<i64>,
    now_ms: i64,
) -> Result<FlashcardDeckRecord, FlashcardError> {
    validate_non_negative_ts(now_ms)?;
    let trimmed_id = validate_non_empty_id(deck_id, "deck_id must not be empty")?;
    let (clean_name, clean_desc, clean_color) =
        normalize_deck_fields(name, description, color_token)?;
    if let Some(order) = sort_order
        && order < 0
    {
        return Err(FlashcardError::InvalidInput(
            "deck sort_order must be non-negative",
        ));
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing = get_active_deck(&tx, &trimmed_id)?
        .ok_or_else(|| FlashcardError::DeckNotFound(trimmed_id.clone()))?;
    let next_sort_order = sort_order.unwrap_or(existing.sort_order);

    tx.execute(
        "UPDATE flashcard_decks
         SET name = ?1, description = ?2, color_token = ?3, sort_order = ?4, updated_ms = ?5
         WHERE id = ?6 AND deleted_at_ms IS NULL",
        params![
            &clean_name,
            &clean_desc,
            &clean_color,
            next_sort_order,
            now_ms,
            &trimmed_id
        ],
    )?;

    let updated = get_active_deck(&tx, &trimmed_id)?
        .ok_or_else(|| FlashcardError::DeckNotFound(trimmed_id.clone()))?;

    if existing.name != updated.name {
        let sql = format!(
            "SELECT {FLASHCARD_SELECT_COLS}
             {FLASHCARD_FROM_JOINS}
             WHERE f.deleted_at_ms IS NULL
               AND d.deleted_at_ms IS NULL
               AND f.deck_id = ?1
             ORDER BY f.updated_ms DESC, f.id ASC"
        );
        let active_cards: Vec<FlashcardRecord> = {
            let mut stmt = tx.prepare(&sql)?;
            let rows = stmt.query_map([&trimmed_id], map_flashcard_row)?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        for card in &active_cards {
            upsert_flashcard_fts(&tx, card)?;
        }
    }

    enqueue_deck_upsert_by_id(&tx, &trimmed_id, now_ms)?;
    tx.commit()?;
    Ok(updated)
}

/// Soft-deletes an empty non-default deck and records a 180-day `flashcard_deck` tombstone.
pub fn delete_deck(
    conn: &mut Connection,
    deck_id: &str,
    now_ms: i64,
) -> Result<(), FlashcardError> {
    validate_non_negative_ts(now_ms)?;
    let trimmed_id = validate_non_empty_id(deck_id, "deck_id must not be empty")?;
    if trimmed_id == DEFAULT_DECK_ID {
        return Err(FlashcardError::CannotDeleteDefaultDeck);
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let deck_meta: Option<(i64, Option<i64>)> = tx
        .query_row(
            "SELECT is_default, deleted_at_ms FROM flashcard_decks WHERE id = ?1",
            [&trimmed_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let Some((is_default, deleted_at_ms)) = deck_meta else {
        return Err(FlashcardError::DeckNotFound(trimmed_id));
    };
    if deleted_at_ms.is_some() {
        return Err(FlashcardError::DeckNotFound(trimmed_id));
    }
    if is_default != 0 {
        return Err(FlashcardError::CannotDeleteDefaultDeck);
    }

    let active_cards: i64 = tx.query_row(
        "SELECT COUNT(*) FROM flashcards WHERE deck_id = ?1 AND deleted_at_ms IS NULL",
        [&trimmed_id],
        |row| row.get(0),
    )?;
    if active_cards > 0 {
        return Err(FlashcardError::DeckNotEmpty);
    }

    tx.execute(
        "UPDATE flashcard_decks
         SET deleted_at_ms = ?1, updated_ms = ?1
         WHERE id = ?2 AND deleted_at_ms IS NULL",
        params![now_ms, &trimmed_id],
    )?;

    let source_device_id = resolve_local_device_id(&tx)?;
    write_sync_tombstone(&tx, "flashcard_deck", &trimmed_id, now_ms, &source_device_id)?;
    enqueue_tombstone_event(&tx, "flashcard_deck", &trimmed_id, now_ms, &source_device_id)?;
    tx.commit()?;
    Ok(())
}

fn validate_and_normalize_card_fields(
    conn: &Connection,
    input: RawCardInput<'_>,
) -> Result<NormalizedCardFields, FlashcardError> {
    let (front, cloze_template) = match input.card_type {
        FlashcardCardType::Basic => {
            if input.cloze_template.is_some_and(|t| !t.trim().is_empty()) {
                return Err(FlashcardError::InvalidInput(
                    "basic flashcard must not contain cloze_template",
                ));
            }
            let front_clean = normalize_vietnamese_nfc(input.front.trim());
            let front_len = front_clean.chars().count();
            if front_len == 0 || front_len > MAX_CARD_TEXT_CHARS {
                return Err(FlashcardError::InvalidInput(
                    "flashcard front must be between 1 and 8000 characters",
                ));
            }
            (front_clean, None)
        }
        FlashcardCardType::Cloze => {
            let raw_tpl = input.cloze_template.ok_or(FlashcardError::InvalidCloze(
                "cloze_template is required for cloze cards",
            ))?;
            let tpl_clean = normalize_vietnamese_nfc(raw_tpl.trim());
            let tpl_len = tpl_clean.chars().count();
            if tpl_len == 0 || tpl_len > MAX_CARD_TEXT_CHARS {
                return Err(FlashcardError::InvalidCloze(
                    "cloze_template must be between 1 and 8000 characters",
                ));
            }
            parse_cloze_blanks(&tpl_clean)?;

            let front_clean = if input.front.trim().is_empty() {
                derive_cloze_front_text(&tpl_clean)
            } else {
                normalize_vietnamese_nfc(input.front.trim())
            };
            let front_len = front_clean.chars().count();
            if front_len == 0 || front_len > MAX_CARD_TEXT_CHARS {
                return Err(FlashcardError::InvalidInput(
                    "flashcard front must be between 1 and 8000 characters",
                ));
            }
            (front_clean, Some(tpl_clean))
        }
    };

    let back = normalize_vietnamese_nfc(input.back.trim());
    if back.chars().count() > MAX_CARD_TEXT_CHARS {
        return Err(FlashcardError::InvalidInput(
            "flashcard back exceeds 8000 characters",
        ));
    }

    let extra_note = input
        .extra_note
        .map(|n| normalize_vietnamese_nfc(n.trim()))
        .filter(|n| !n.is_empty());
    if let Some(note) = &extra_note
        && note.chars().count() > MAX_EXTRA_NOTE_CHARS
    {
        return Err(FlashcardError::InvalidInput(
            "flashcard extra_note exceeds 4000 characters",
        ));
    }

    let mut image_refs = Vec::with_capacity(input.image_refs.len());
    for img_ref in input.image_refs {
        let sha = validate_sha256_hex(img_ref.sha256.trim())?;
        let exists: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM flashcard_media_blobs WHERE sha256 = ?1",
                [&sha],
                |row| row.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(FlashcardError::MediaNotFound(sha));
        }

        let caption = img_ref
            .caption
            .as_deref()
            .map(|c| normalize_vietnamese_nfc(c.trim()))
            .filter(|c| !c.is_empty());
        if let Some(cap) = &caption
            && cap.chars().count() > MAX_IMAGE_CAPTION_CHARS
        {
            return Err(FlashcardError::InvalidInput(
                "image caption exceeds 300 characters",
            ));
        }
        image_refs.push(FlashcardImageRef { sha256: sha, caption });
    }
    let image_refs_json = serde_json::to_string(&image_refs)
        .map_err(|_| FlashcardError::InvalidInput("failed to serialize image_refs"))?;

    let mut source_ref_val = input.source_ref.cloned().unwrap_or_else(|| json!({}));
    take_pending_source(&mut source_ref_val);
    if !source_ref_val.is_object() {
        return Err(FlashcardError::InvalidInput(
            "source_ref must be a JSON object",
        ));
    }
    let source_ref_json = serde_json::to_string(&source_ref_val)
        .map_err(|_| FlashcardError::InvalidInput("failed to serialize source_ref"))?;

    if let Some(qid) = input.source_question_id {
        if qid <= 0 {
            return Err(FlashcardError::SourceQuestionNotFound(qid));
        }
        let exists: Option<i64> = conn
            .query_row("SELECT 1 FROM questions WHERE id = ?1", [qid], |row| {
                row.get(0)
            })
            .optional()?;
        if exists.is_none() {
            return Err(FlashcardError::SourceQuestionNotFound(qid));
        }
    }

    let clean_highlight_id = match input.source_highlight_id {
        Some(raw_hl) => {
            let trimmed = validate_non_empty_id(raw_hl, "source_highlight_id must not be empty")?;
            let is_preserved_existing = input
                .existing_source_highlight_id
                .is_some_and(|existing_hl| existing_hl == trimmed);
            let sql = if is_preserved_existing {
                // Keep existing FK linkage editable even if the source PDF highlight was soft-deleted.
                "SELECT 1 FROM library_highlights WHERE id = ?1"
            } else {
                "SELECT 1 FROM library_highlights WHERE id = ?1 AND deleted_at_ms IS NULL"
            };
            let exists: Option<i64> = conn
                .query_row(sql, [&trimmed], |row| row.get(0))
                .optional()?;
            if exists.is_none() {
                return Err(FlashcardError::SourceHighlightNotFound(trimmed));
            }
            Some(trimmed)
        }
        None => None,
    };

    Ok(NormalizedCardFields {
        front,
        back,
        cloze_template,
        extra_note,
        image_refs_json,
        source_ref_json,
        source_highlight_id: clean_highlight_id,
    })
}

fn resolve_target_deck_for_write(
    conn: &Connection,
    requested_deck_id: Option<&str>,
    now_ms: i64,
) -> Result<String, FlashcardError> {
    match requested_deck_id {
        None => {
            ensure_default_deck(conn, now_ms)?;
            Ok(DEFAULT_DECK_ID.to_string())
        }
        Some(raw) => {
            let trimmed = validate_non_empty_id(raw, "deck_id must not be empty")?;
            if trimmed == DEFAULT_DECK_ID {
                ensure_default_deck(conn, now_ms)?;
                Ok(DEFAULT_DECK_ID.to_string())
            } else {
                get_active_deck(conn, &trimmed)?
                    .ok_or_else(|| FlashcardError::DeckNotFound(trimmed.clone()))?;
                Ok(trimmed)
            }
        }
    }
}

pub fn upsert_flashcard_fts(conn: &Connection, card: &FlashcardRecord) -> Result<(), FlashcardError> {
    let mut body_parts = Vec::new();
    if let Some(tpl) = &card.cloze_template {
        let revealed = derive_cloze_revealed_text(tpl);
        if !revealed.is_empty() {
            body_parts.push(revealed);
        }
    }
    if !card.back.trim().is_empty() {
        body_parts.push(card.back.clone());
    }
    if let Some(note) = &card.extra_note
        && !note.trim().is_empty()
    {
        body_parts.push(note.clone());
    }
    for img in &card.image_refs {
        if let Some(cap) = &img.caption
            && !cap.trim().is_empty()
        {
            body_parts.push(cap.clone());
        }
    }
    if !card.deck_name.trim().is_empty() {
        body_parts.push(card.deck_name.clone());
    }

    let body = body_parts.join("\n");
    fts::upsert_search_document(
        conn,
        FLASHCARD_FTS_ENTITY_KIND,
        &card.id,
        &card.front,
        &body,
    )?;
    Ok(())
}

fn map_flashcard_row(row: &Row<'_>) -> rusqlite::Result<FlashcardRecord> {
    let type_raw: String = row.get(3)?;
    let card_type = FlashcardCardType::from_db_str(&type_raw).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            3,
            rusqlite::types::Type::Text,
            format!("invalid flashcard card_type: {type_raw}").into(),
        )
    })?;
    let image_refs_raw: String = row.get(8)?;
    let image_refs: Vec<FlashcardImageRef> =
        serde_json::from_str(&image_refs_raw).map_err(|err| {
            rusqlite::Error::FromSqlConversionFailure(8, rusqlite::types::Type::Text, Box::new(err))
        })?;
    let source_kind_raw: String = row.get(9)?;
    let source_kind = FlashcardSourceKind::from_db_str(&source_kind_raw).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            9,
            rusqlite::types::Type::Text,
            format!("invalid flashcard source_kind: {source_kind_raw}").into(),
        )
    })?;
    let source_ref_raw: String = row.get(10)?;
    let mut source_ref: Value = serde_json::from_str(&source_ref_raw).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(10, rusqlite::types::Type::Text, Box::new(err))
    })?;
    take_pending_source(&mut source_ref);

    let source_highlight_id: Option<String> = row.get(12)?;
    let linked_book_id: Option<String> = row.get(13)?;
    let linked_book_title: Option<String> = row.get(14)?;
    let linked_page_raw: Option<i64> = row.get(15)?;
    let (book_id, book_title, page_index) = match (
        source_highlight_id.as_ref(),
        linked_book_id,
        linked_book_title,
        linked_page_raw,
    ) {
        (Some(_), Some(bid), Some(btitle), Some(pg)) => (
            Some(bid),
            Some(btitle),
            Some(u32::try_from(pg.max(0)).unwrap_or(0)),
        ),
        _ => (None, None, None),
    };

    let suspended_raw: i64 = row.get(16)?;

    Ok(FlashcardRecord {
        id: row.get(0)?,
        deck_id: row.get(1)?,
        deck_name: row.get(2)?,
        card_type,
        front: row.get(4)?,
        back: row.get(5)?,
        cloze_template: row.get(6)?,
        extra_note: row.get(7)?,
        image_refs,
        source_kind,
        source_ref,
        source_question_id: row.get(11)?,
        source_highlight_id,
        book_id,
        book_title,
        page_index,
        is_suspended: suspended_raw != 0,
        due_epoch_ms: row.get(17)?,
        created_ms: row.get(18)?,
        updated_ms: row.get(19)?,
    })
}

/// Fetches a single active (`deleted_at_ms IS NULL`) flashcard in an active deck.
pub fn get_flashcard(
    conn: &Connection,
    flashcard_id: &str,
) -> Result<Option<FlashcardRecord>, FlashcardError> {
    if flashcard_id.trim().is_empty() {
        return Ok(None);
    }
    let sql = format!(
        "SELECT {FLASHCARD_SELECT_COLS}
         {FLASHCARD_FROM_JOINS}
         WHERE f.id = ?1 AND f.deleted_at_ms IS NULL AND d.deleted_at_ms IS NULL"
    );
    conn.query_row(&sql, [flashcard_id.trim()], map_flashcard_row)
        .optional()
        .map_err(FlashcardError::from)
}

/// Creates a Basic or Cloze flashcard, attaches its FSRS-5 `srs_cards` row, and indexes it in FTS5.
pub fn create_flashcard(
    conn: &mut Connection,
    input: CreateFlashcardInput,
    now_ms: i64,
) -> Result<FlashcardRecord, FlashcardError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let result = create_in_tx(&tx, input, now_ms)?;
    tx.commit()?;
    Ok(result)
}

pub(super) fn create_in_tx(
    tx: &rusqlite::Transaction<'_>,
    input: CreateFlashcardInput,
    now_ms: i64,
) -> Result<FlashcardRecord, FlashcardError> {
    reject_osce(input.source_ref.as_ref())?;
    create_with_id(tx, input, Uuid::new_v4().to_string(), now_ms)
}

fn reject_osce(source: Option<&Value>) -> Result<(), FlashcardError> {
    if source.and_then(|s| s.get("osce")).is_some() {
        return Err(FlashcardError::InvalidInput("Hãy mở trạm OSCE."));
    }
    Ok(())
}

pub(crate) fn create_with_id(
    tx: &rusqlite::Transaction<'_>,
    input: CreateFlashcardInput,
    card_id: String,
    now_ms: i64,
) -> Result<FlashcardRecord, FlashcardError> {
    validate_non_negative_ts(now_ms)?;

    let deck_id = resolve_target_deck_for_write(tx, input.deck_id.as_deref(), now_ms)?;
    let normalized = validate_and_normalize_card_fields(
        tx,
        RawCardInput {
            card_type: input.card_type,
            front: &input.front,
            back: &input.back,
            cloze_template: input.cloze_template.as_deref(),
            extra_note: input.extra_note.as_deref(),
            image_refs: &input.image_refs,
            source_ref: input.source_ref.as_ref(),
            source_question_id: input.source_question_id,
            source_highlight_id: input.source_highlight_id.as_deref(),
            existing_source_highlight_id: None,
        },
    )?;

    tx.execute(
        "INSERT INTO flashcards (
            id, deck_id, card_type, front, back, cloze_template, extra_note,
            image_refs_json, source_kind, source_ref_json, source_question_id,
            source_highlight_id, created_ms, updated_ms, deleted_at_ms
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13, NULL)",
        params![
            &card_id,
            &deck_id,
            input.card_type.as_db_str(),
            &normalized.front,
            &normalized.back,
            &normalized.cloze_template,
            &normalized.extra_note,
            &normalized.image_refs_json,
            input.source_kind.as_db_str(),
            &normalized.source_ref_json,
            input.source_question_id,
            &normalized.source_highlight_id,
            now_ms,
        ],
    )?;

    ensure_flashcard_srs_card(tx, &card_id, now_ms)?;
    let record = get_flashcard(tx, &card_id)?
        .ok_or_else(|| FlashcardError::CardNotFound(card_id.clone()))?;
    upsert_flashcard_fts(tx, &record)?;
    enqueue_flashcard_upsert_by_id(tx, &card_id, now_ms)?;
    Ok(record)
}

/// Updates an active flashcard (including moving decks) and re-syncs FTS5.
pub fn update_flashcard(
    conn: &mut Connection,
    flashcard_id: &str,
    input: UpdateFlashcardInput,
    now_ms: i64,
) -> Result<FlashcardRecord, FlashcardError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let result = update_in_tx(&tx, flashcard_id, input, now_ms)?;
    tx.commit()?;
    Ok(result)
}

pub(super) fn update_in_tx(
    tx: &rusqlite::Transaction<'_>,
    flashcard_id: &str,
    input: UpdateFlashcardInput,
    now_ms: i64,
) -> Result<FlashcardRecord, FlashcardError> {
    validate_non_negative_ts(now_ms)?;
    let trimmed_id = validate_non_empty_id(flashcard_id, "flashcard_id must not be empty")?;

    let existing = get_flashcard(tx, &trimmed_id)?
        .ok_or_else(|| FlashcardError::CardNotFound(trimmed_id.clone()))?;
    reject_osce(Some(&existing.source_ref))?;
    reject_osce(input.source_ref.as_ref())?;
    let target_deck_id = match input.deck_id.as_deref() {
        Some(raw) => resolve_target_deck_for_write(tx, Some(raw), now_ms)?,
        None => existing.deck_id,
    };
    let normalized = validate_and_normalize_card_fields(
        tx,
        RawCardInput {
            card_type: input.card_type,
            front: &input.front,
            back: &input.back,
            cloze_template: input.cloze_template.as_deref(),
            extra_note: input.extra_note.as_deref(),
            image_refs: &input.image_refs,
            source_ref: input.source_ref.as_ref(),
            source_question_id: input.source_question_id,
            source_highlight_id: input.source_highlight_id.as_deref(),
            existing_source_highlight_id: existing.source_highlight_id.as_deref(),
        },
    )?;

    // Sửa nội dung không được làm mất khóa chờ mà trình sửa không nhìn thấy.
    let keep_pending = existing.source_kind == input.source_kind
        && existing.source_question_id.is_none()
        && existing.source_highlight_id.is_none()
        && input.source_question_id.is_none()
        && normalized.source_highlight_id.is_none()
        && same_source_ref(
            &existing.source_ref,
            input.source_ref.as_ref().unwrap_or(&json!({})),
        );
    tx.execute(
        "UPDATE flashcards
         SET deck_id = ?1, card_type = ?2, front = ?3, back = ?4, cloze_template = ?5,
             extra_note = ?6, image_refs_json = ?7, source_kind = ?8,
             source_ref_json = CASE WHEN ?14 THEN source_ref_json ELSE ?9 END,
             source_question_id = ?10, source_highlight_id = ?11, updated_ms = ?12
         WHERE id = ?13 AND deleted_at_ms IS NULL",
        params![
            &target_deck_id,
            input.card_type.as_db_str(),
            &normalized.front,
            &normalized.back,
            &normalized.cloze_template,
            &normalized.extra_note,
            &normalized.image_refs_json,
            input.source_kind.as_db_str(),
            &normalized.source_ref_json,
            input.source_question_id,
            &normalized.source_highlight_id,
            now_ms,
            &trimmed_id,
            keep_pending,
        ],
    )?;

    ensure_flashcard_srs_card(tx, &trimmed_id, now_ms)?;
    let record = get_flashcard(tx, &trimmed_id)?
        .ok_or_else(|| FlashcardError::CardNotFound(trimmed_id.clone()))?;
    upsert_flashcard_fts(tx, &record)?;
    enqueue_flashcard_upsert_by_id(tx, &trimmed_id, now_ms)?;
    Ok(record)
}

/// Soft-deletes a flashcard, suspends its FSRS-5 card, removes it from `search_fts`,
/// and records a 180-day `flashcard` tombstone.
pub fn delete_flashcard(
    conn: &mut Connection,
    flashcard_id: &str,
    now_ms: i64,
) -> Result<(), FlashcardError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    delete_in_tx(&tx, flashcard_id, now_ms)?;
    tx.commit()?;
    Ok(())
}

pub(super) fn delete_in_tx(
    tx: &rusqlite::Transaction<'_>,
    flashcard_id: &str,
    now_ms: i64,
) -> Result<(), FlashcardError> {
    validate_non_negative_ts(now_ms)?;
    let trimmed_id = validate_non_empty_id(flashcard_id, "flashcard_id must not be empty")?;

    if let Some(card) = get_flashcard(tx, &trimmed_id)? { reject_osce(Some(&card.source_ref))?; }
    let changed = tx.execute(
        "UPDATE flashcards
         SET deleted_at_ms = ?1, updated_ms = ?1
         WHERE id = ?2 AND deleted_at_ms IS NULL",
        params![now_ms, &trimmed_id],
    )?;
    if changed == 0 {
        return Err(FlashcardError::CardNotFound(trimmed_id));
    }

    let srs_id = flashcard_card_id(&trimmed_id);
    if get_srs_card(tx, &srs_id)?.is_some() {
        set_srs_card_suspended_in_tx(tx, &srs_id, true, now_ms)?;
    }

    fts::delete_search_document(tx, FLASHCARD_FTS_ENTITY_KIND, &trimmed_id)?;
    let source_device_id = resolve_local_device_id(tx)?;
    write_sync_tombstone(tx, "flashcard", &trimmed_id, now_ms, &source_device_id)?;
    enqueue_tombstone_event(tx, "flashcard", &trimmed_id, now_ms, &source_device_id)?;
    Ok(())
}

/// Chỉ nối các thẻ còn thiếu nguồn trong giao dịch nhập QBank hoặc đồng bộ.
pub fn relink_pending_questions(tx: &rusqlite::Transaction<'_>) -> rusqlite::Result<usize> {
    tx.execute(
        "UPDATE flashcards AS f
         SET source_question_id = q.id,
             source_ref_json = json_remove(f.source_ref_json, '$._ashPendingSource')
         FROM qbank_sources AS s
         JOIN questions AS q ON q.source_id = s.id
         JOIN question_heads AS h ON h.question_id = q.id
         WHERE f.deleted_at_ms IS NULL AND f.source_kind = 'qbank'
           AND f.source_question_id IS NULL
           AND s.provider_key = json_extract(f.source_ref_json, '$._ashPendingSource.providerKey')
           AND s.catalog_external_id = json_extract(f.source_ref_json, '$._ashPendingSource.catalogExternalId')
           AND q.external_id = json_extract(f.source_ref_json, '$._ashPendingSource.externalId')",
        [],
    )
}

/// Lists active non-OSCE flashcards linked to a QBank question ID.
pub fn list_flashcards_by_question(
    conn: &Connection,
    question_id: i64,
) -> Result<Vec<FlashcardRecord>, FlashcardError> {
    if question_id <= 0 {
        return Ok(Vec::new());
    }
    let sql = format!(
        "SELECT {FLASHCARD_SELECT_COLS}
         {FLASHCARD_FROM_JOINS}
         WHERE f.deleted_at_ms IS NULL
           AND d.deleted_at_ms IS NULL
           AND f.source_question_id = ?1
           AND json_type(f.source_ref_json, '$.osce') IS NULL
         ORDER BY f.updated_ms DESC, f.id ASC
         LIMIT 100"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![question_id], map_flashcard_row)?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(FlashcardError::from)
}

/// Counts active non-OSCE flashcards grouped by `source_highlight_id` for a library book.
pub fn list_flashcard_counts_by_book_highlights(
    conn: &Connection,
    book_id: &str,
) -> Result<std::collections::BTreeMap<String, u32>, FlashcardError> {
    let trimmed = book_id.trim();
    if trimmed.is_empty() {
        return Ok(std::collections::BTreeMap::new());
    }
    let mut stmt = conn.prepare(
        "SELECT f.source_highlight_id, COUNT(*)
         FROM flashcards f
         INNER JOIN flashcard_decks d ON d.id = f.deck_id
         INNER JOIN library_highlights h ON h.id = f.source_highlight_id
         WHERE f.deleted_at_ms IS NULL
           AND d.deleted_at_ms IS NULL
           AND h.deleted_at_ms IS NULL
           AND h.book_id = ?1
           AND f.source_highlight_id IS NOT NULL
           AND json_type(f.source_ref_json, '$.osce') IS NULL
         GROUP BY f.source_highlight_id",
    )?;
    let rows = stmt.query_map([trimmed], |row| {
        let highlight_id: String = row.get(0)?;
        let count: i64 = row.get(1)?;
        Ok((highlight_id, u32::try_from(count).unwrap_or(u32::MAX)))
    })?;
    rows.collect::<Result<std::collections::BTreeMap<String, u32>, _>>()
        .map_err(FlashcardError::from)
}

/// Counts active non-OSCE flashcards grouped by `source_question_id`.
pub fn list_flashcard_counts_by_questions(
    conn: &Connection,
    question_ids: &[i64],
) -> Result<std::collections::BTreeMap<i64, u32>, FlashcardError> {
    const SQL_IN_CHUNK_SIZE: usize = 500;

    let unique_ids: Vec<i64> = question_ids
        .iter()
        .copied()
        .filter(|&id| id > 0)
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect();
    if unique_ids.is_empty() {
        return Ok(std::collections::BTreeMap::new());
    }

    let mut counts = std::collections::BTreeMap::new();
    for chunk in unique_ids.chunks(SQL_IN_CHUNK_SIZE) {
        let placeholders = (1..=chunk.len())
            .map(|i| format!("?{i}"))
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "SELECT f.source_question_id, COUNT(*)
             FROM flashcards f
             INNER JOIN flashcard_decks d ON d.id = f.deck_id
             WHERE f.deleted_at_ms IS NULL
               AND d.deleted_at_ms IS NULL
               AND f.source_question_id IN ({placeholders})
               AND json_type(f.source_ref_json, '$.osce') IS NULL
             GROUP BY f.source_question_id"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(chunk.iter().copied()), |row| {
            let question_id: i64 = row.get(0)?;
            let count: i64 = row.get(1)?;
            Ok((question_id, u32::try_from(count).unwrap_or(u32::MAX)))
        })?;
        for row in rows {
            let (question_id, count) = row?;
            counts.insert(question_id, count);
        }
    }
    Ok(counts)
}

/// Lists active flashcards (optionally filtered to a single active deck).
pub fn list_flashcards(
    conn: &Connection,
    deck_id: Option<&str>,
    limit: u32,
    offset: u32,
) -> Result<Vec<FlashcardRecord>, FlashcardError> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let clamped_limit = i64::from(limit.min(MAX_LIST_LIMIT));
    let clamped_offset = i64::from(offset);

    let deck_filter = match deck_id {
        Some(raw) => Some(validate_non_empty_id(raw, "deck_id filter must not be empty")?),
        None => None,
    };

    let sql = format!(
        "SELECT {FLASHCARD_SELECT_COLS}
         {FLASHCARD_FROM_JOINS}
         WHERE f.deleted_at_ms IS NULL
           AND d.deleted_at_ms IS NULL
           AND (?1 IS NULL OR f.deck_id = ?1)
         ORDER BY f.updated_ms DESC, f.id ASC
         LIMIT ?2 OFFSET ?3"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(
        params![deck_filter, clamped_limit, clamped_offset],
        map_flashcard_row,
    )?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(FlashcardError::from)
}

fn map_srs_card_from_offset(row: &Row<'_>, offset: usize) -> rusqlite::Result<SrsCardRecord> {
    let kind_raw: String = row.get(offset + 1)?;
    let card_kind = SrsCardKind::from_db_str(&kind_raw).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            offset + 1,
            rusqlite::types::Type::Text,
            format!("invalid srs card_kind: {kind_raw}").into(),
        )
    })?;
    let state_raw: String = row.get(offset + 6)?;
    let state = SrsCardStateKind::from_db_str(&state_raw).ok_or_else(|| {
        rusqlite::Error::FromSqlConversionFailure(
            offset + 6,
            rusqlite::types::Type::Text,
            format!("invalid srs state: {state_raw}").into(),
        )
    })?;
    let suspended_raw: i64 = row.get(offset + 15)?;

    Ok(SrsCardRecord {
        card_id: row.get(offset)?,
        card_kind,
        question_id: row.get(offset + 2)?,
        flashcard_id: row.get(offset + 3)?,
        pinned_revision_id: row.get(offset + 4)?,
        scheduler_version: row.get(offset + 5)?,
        state,
        stability: row.get(offset + 7)?,
        difficulty: row.get(offset + 8)?,
        elapsed_days: row.get(offset + 9)?,
        scheduled_days: row.get(offset + 10)?,
        due_epoch_ms: row.get(offset + 11)?,
        last_review_epoch_ms: row.get(offset + 12)?,
        reps: row.get(offset + 13)?,
        lapses: row.get(offset + 14)?,
        is_suspended: suspended_raw != 0,
        created_ms: row.get(offset + 16)?,
        updated_ms: row.get(offset + 17)?,
    })
}

/// Returns active, non-suspended flashcards whose FSRS-5 `due_epoch_ms <= now_ms` along with
/// parsed cloze blanks and 4 FSRS-5 interval previews.
pub fn get_due_flashcard_queue(
    conn: &Connection,
    deck_id: Option<&str>,
    limit: u32,
    now_ms: i64,
) -> Result<Vec<FlashcardReviewItem>, FlashcardError> {
    validate_non_negative_ts(now_ms)?;
    if limit == 0 {
        return Ok(Vec::new());
    }
    let clamped_limit = i64::from(limit.min(MAX_LIST_LIMIT));
    let deck_filter = match deck_id {
        Some(raw) => Some(validate_non_empty_id(raw, "deck_id filter must not be empty")?),
        None => None,
    };

    const SRS_JOIN_COLS: &str = "
        sc.card_id, sc.card_kind, sc.question_id, sc.flashcard_id, sc.pinned_revision_id,
        sc.scheduler_version, sc.state, sc.stability, sc.difficulty, sc.elapsed_days,
        sc.scheduled_days, sc.due_epoch_ms, sc.last_review_epoch_ms, sc.reps, sc.lapses,
        sc.is_suspended, sc.created_ms, sc.updated_ms
    ";

    let sql = format!(
        "SELECT {FLASHCARD_SELECT_COLS}, {SRS_JOIN_COLS}
         FROM flashcards f
         INNER JOIN flashcard_decks d ON d.id = f.deck_id
         INNER JOIN srs_cards sc ON sc.flashcard_id = f.id AND sc.card_kind = 'flashcard'
         LEFT JOIN library_highlights h ON h.id = f.source_highlight_id AND h.deleted_at_ms IS NULL
         LEFT JOIN library_books b ON b.id = h.book_id
         WHERE f.deleted_at_ms IS NULL
           AND d.deleted_at_ms IS NULL
           AND sc.is_suspended = 0
           AND sc.due_epoch_ms <= ?1
           AND (?2 IS NULL OR f.deck_id = ?2)
         ORDER BY sc.due_epoch_ms ASC, f.created_ms ASC, f.id ASC
         LIMIT ?3"
    );
    let mut stmt = conn.prepare(&sql)?;
    let pairs: Vec<(FlashcardRecord, SrsCardRecord)> = stmt
        .query_map(params![now_ms, deck_filter, clamped_limit], |row| {
            Ok((map_flashcard_row(row)?, map_srs_card_from_offset(row, 20)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let engine = FsrsEngine::default_v5();
    let mut items = Vec::with_capacity(pairs.len());
    for (card, srs) in pairs {
        let cloze_blanks = match (card.card_type, card.cloze_template.as_deref()) {
            (FlashcardCardType::Cloze, Some(tpl)) => parse_cloze_blanks(tpl)?,
            _ => Vec::new(),
        };
        let interval_previews = engine.preview_intervals(&srs.to_fsrs_state(), now_ms);
        items.push(FlashcardReviewItem {
            card,
            srs,
            cloze_blanks,
            interval_previews,
        });
    }

    Ok(items)
}

/// Records a manual FSRS-5 flashcard review inside an `IMMEDIATE` transaction.
pub fn review_flashcard(
    conn: &mut Connection,
    flashcard_id: &str,
    rating: SrsRating,
    idempotency_key: &str,
    active_focus_ms: Option<i64>,
    now_ms: i64,
) -> Result<SrsReviewOutcome, FlashcardError> {
    validate_non_negative_ts(now_ms)?;
    let trimmed_id = validate_non_empty_id(flashcard_id, "flashcard_id must not be empty")?;
    let trimmed_key = validate_non_empty_id(idempotency_key, "idempotency_key must not be empty")?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let card = get_flashcard(&tx, &trimmed_id)?
        .ok_or_else(|| FlashcardError::CardNotFound(trimmed_id.clone()))?;
    reject_osce(Some(&card.source_ref))?;
    if card.is_suspended {
        return Err(FlashcardError::InvalidInput(
            "cannot review a suspended flashcard",
        ));
    }

    let srs_card = ensure_flashcard_srs_card(&tx, &trimmed_id, now_ms)?;
    let outcome = record_srs_review_in_tx(
        &tx,
        RecordSrsReviewInput {
            card_id: srs_card.card_id,
            rating,
            rating_source: RatingSource::Manual,
            idempotency_key: trimmed_key,
            attempt_id: None,
            active_focus_ms,
            review_epoch_ms: now_ms,
        },
    )?;

    tx.commit()?;
    Ok(outcome)
}

/// Suspends or unsuspends an active flashcard's FSRS-5 scheduling row.
pub fn set_flashcard_suspended(
    conn: &mut Connection,
    flashcard_id: &str,
    is_suspended: bool,
    now_ms: i64,
) -> Result<SrsCardRecord, FlashcardError> {
    validate_non_negative_ts(now_ms)?;
    let trimmed_id = validate_non_empty_id(flashcard_id, "flashcard_id must not be empty")?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let card = get_flashcard(&tx, &trimmed_id)?
        .ok_or_else(|| FlashcardError::CardNotFound(trimmed_id.clone()))?;
    let srs_card = ensure_flashcard_srs_card(&tx, &trimmed_id, now_ms)?;
    reject_osce(Some(&card.source_ref))?;
    let updated = set_srs_card_suspended_in_tx(&tx, &srs_card.card_id, is_suspended, now_ms)?;
    tx.commit()?;
    Ok(updated)
}
