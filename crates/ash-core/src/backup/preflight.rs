use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{self, BufReader, ErrorKind, Seek};
use std::path::{Path, PathBuf};

use ash_storage::{StorageError, StorageLayout, query_available_disk_bytes};
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use zip::ZipArchive;

use crate::backup::recovery::open_single_handle_readonly;
use crate::backup::retention::{compute_restore_disk_budget, measure_live_store_disk_footprint};
use crate::backup::service::{
    DB_ARCHIVE_PATH, DB_FILENAME, EntryKind, MAX_TOTAL_EXPANDED_BYTES, STREAM_BUFFER_BYTES,
    TempDirGuard, extract_verified_entry_to_path, format_sha256, is_symlink_or_reparse,
    map_zip_err, scan_and_verify_manifest, stream_copy_and_hash, stream_file_sha256,
    validate_entry_sizes_and_caps, validate_layout_dirs,
};
use crate::backup::sqlite_verify::verify_staged_sqlite_file;
use crate::backup::{BackupError, BackupManifest, RestoreDiskPhaseInput};
use crate::qbank::has_unexpired_active_exam_readonly;
use crate::qbank::session::practice::PracticeStore;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RestoreSourceKind {
    ExternalZip,
    InternalBackup,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreCountsSummary {
    pub question_count: u64,
    pub flashcard_count: u64,
    pub srs_review_count: u64,
    pub book_count: u64,
    pub has_in_progress_exam: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiveStoreFingerprintResult {
    pub fingerprint: String,
    pub live_counts: Option<StoreCountsSummary>,
    pub is_live_store_empty: bool,
    pub live_pending_sync_outbox_count: Option<u64>,
    pub live_pending_resource_outbox_count: Option<u64>,
    pub live_open_tutor_or_practice_count: Option<u64>,
    pub live_resource_draft_count: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreflightInspectionResult {
    pub source_path: PathBuf,
    pub archive_sha256: String,
    pub archive_bytes: u64,
    pub schema_version: i32,
    pub created_at_utc: String,
    pub includes_pdfs: bool,
    pub file_count: usize,
    pub pdf_file_count: usize,
    pub media_file_count: usize,
    pub total_expanded_bytes: u64,
    pub backup_counts: StoreCountsSummary,
    pub live_store_unavailable: bool,
    pub live_counts: Option<StoreCountsSummary>,
    pub is_live_store_empty: bool,
    pub requires_overwrite_ack: bool,
    pub pre_restore_will_include_pdfs: bool,
    pub rescue_copy_required: bool,
    pub live_fingerprint: String,
    pub live_pending_sync_outbox_count: Option<u64>,
    pub live_pending_resource_outbox_count: Option<u64>,
    pub live_open_tutor_or_practice_count: Option<u64>,
    pub live_resource_draft_count: Option<u64>,
    pub pdfs_removed_on_restore_count: usize,
    pub pdfs_overwritten_on_restore_count: usize,
    pub backup_books_missing_pdf_on_device_count: usize,
    pub backup_books_mismatched_pdf_on_device_count: usize,
    pub required_disk_bytes: u64,
    pub available_disk_bytes: u64,
    pub insufficient_disk_space: bool,
}

struct FpHasher(Sha256);

impl FpHasher {
    fn new() -> Self {
        let mut h = Sha256::new();
        h.update(b"ASH_LIVE_FP_V1\0");
        Self(h)
    }

    fn feed_u64(&mut self, v: u64) {
        self.0.update(b"U8");
        self.0.update(v.to_le_bytes());
    }

    fn feed_bool(&mut self, v: bool) {
        self.0.update([b'B', u8::from(v)]);
    }

    fn feed_str(&mut self, s: &str) {
        self.0.update(b"S");
        self.0.update((s.len() as u64).to_le_bytes());
        self.0.update(s.as_bytes());
    }

    fn feed_sql_value(&mut self, val: ValueRef<'_>) {
        match val {
            ValueRef::Null => self.0.update(*b"N"),
            ValueRef::Integer(i) => {
                self.0.update(*b"I");
                self.0.update(i.to_le_bytes());
            }
            ValueRef::Real(f) => {
                self.0.update(*b"R");
                self.0.update(f.to_bits().to_le_bytes());
            }
            ValueRef::Text(bytes) => {
                self.0.update(*b"T");
                self.0.update((bytes.len() as u64).to_le_bytes());
                self.0.update(bytes);
            }
            ValueRef::Blob(bytes) => {
                self.0.update(*b"X");
                self.0.update((bytes.len() as u64).to_le_bytes());
                self.0.update(bytes);
            }
        }
    }

    fn finish(self) -> String {
        format_sha256(&self.0.finalize())
    }
}

fn table_exists(conn: &Connection, name: &str) -> Result<bool, BackupError> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
        [name],
        |r| r.get::<_, bool>(0),
    )
    .map_err(BackupError::from)
}

fn hash_query_rows(
    hasher: &mut FpHasher,
    conn: &Connection,
    tag: &str,
    sql: &str,
) -> Result<(), BackupError> {
    hasher.feed_str(tag);
    let mut stmt = conn.prepare(sql)?;
    let col_count = stmt.column_count();
    hasher.feed_u64(col_count as u64);
    let mut rows = stmt.query([])?;
    let mut row_count = 0u64;
    while let Some(row) = rows.next()? {
        hasher.feed_u64(row_count);
        for idx in 0..col_count {
            hasher.feed_sql_value(row.get_ref(idx)?);
        }
        row_count = row_count.saturating_add(1);
    }
    hasher.feed_u64(row_count);
    Ok(())
}

/// Strictly hashes every regular file under `dir` using `(rel_path, size_bytes, real_sha256)`.
/// Fails closed on symlinks/reparse points, special files, or unreadable files (`5.7`, `T50`).
fn collect_and_hash_tree_files(
    dir: &Path,
    prefix: &str,
    include_temp_prefix: bool,
    out: &mut BTreeMap<String, (u64, String)>,
    buf: &mut [u8],
) -> Result<(), BackupError> {
    let md = match fs::symlink_metadata(dir) {
        Ok(md) => md,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(BackupError::Io(err)),
    };
    if is_symlink_or_reparse(&md) {
        return Err(BackupError::Storage(StorageError::SymlinkDetected(
            dir.to_path_buf(),
        )));
    }
    if !md.is_dir() {
        return Err(BackupError::Storage(StorageError::ForbiddenRoot(format!(
            "expected directory at {}",
            dir.display()
        ))));
    }

    let mut entries: Vec<_> = fs::read_dir(dir)?.collect::<Result<Vec<_>, _>>()?;
    entries.sort_by_key(|e| e.file_name());

    for entry in entries {
        let p = entry.path();
        let emd = fs::symlink_metadata(&p)?;
        if is_symlink_or_reparse(&emd) {
            return Err(BackupError::Storage(StorageError::SymlinkDetected(p)));
        }
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            return Err(BackupError::InvalidArchive(format!(
                "non-utf8 filename under {prefix}"
            )));
        };
        if !include_temp_prefix && (name.starts_with(".ash_tmp_") || name.starts_with(".tmp_")) {
            continue;
        }
        let rel = format!("{prefix}/{name}");
        if emd.is_dir() {
            collect_and_hash_tree_files(&p, &rel, include_temp_prefix, out, buf)?;
        } else if emd.is_file() {
            let (bytes, sha) = stream_file_sha256(&p, buf)?;
            out.insert(rel, (bytes, sha));
        } else {
            return Err(BackupError::InvalidArchive(format!(
                "special non-regular file at {rel}"
            )));
        }
    }
    Ok(())
}

fn dir_has_any_regular_asset(dir: &Path) -> Result<bool, BackupError> {
    let md = match fs::symlink_metadata(dir) {
        Ok(md) => md,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(false),
        Err(err) => return Err(BackupError::Io(err)),
    };
    if is_symlink_or_reparse(&md) || !md.is_dir() {
        return Ok(true);
    }
    for entry_res in fs::read_dir(dir)? {
        let entry = entry_res?;
        let p = entry.path();
        let emd = fs::symlink_metadata(&p)?;
        if is_symlink_or_reparse(&emd) {
            return Ok(true);
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(".ash_tmp_") || name.starts_with(".tmp_") {
            continue;
        }
        if emd.is_dir() {
            if dir_has_any_regular_asset(&p)? {
                return Ok(true);
            }
        } else {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Authoritative check whether a healthy live store contains zero user study data, pending sync
/// outbox/resource drafts/OSCE/sessions/media/books or RAM Practice sessions (`5.7`).
pub fn is_live_store_empty(
    conn: &Connection,
    practice: &PracticeStore,
    layout: &StorageLayout,
) -> Result<bool, BackupError> {
    if practice.open_session_count() > 0 {
        return Ok(false);
    }

    const USER_TABLES: &[&str] = &[
        "qbank_sources",
        "qbank_releases",
        "questions",
        "question_revisions",
        "media_assets",
        "study_sessions",
        "answer_attempts",
        "library_books",
        "reading_positions",
        "library_bookmarks",
        "library_highlights",
        "flashcard_decks",
        "flashcards",
        "flashcard_media_blobs",
        "srs_cards",
        "srs_review_logs",
        "sync_outbox",
        "sync_applied_events",
        "sync_tombstones",
        "import_runs",
    ];
    for table in USER_TABLES {
        let count: i64 = conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))?;
        if count > 0 {
            return Ok(false);
        }
    }

    for opt_table in [
        "exam_item_insights",
        "study_resource_drafts",
        "study_resource_outbox",
        "study_resource_applied",
        "resource_receipts",
        "osce_runs",
    ] {
        if table_exists(conn, opt_table)? {
            let count: i64 =
                conn.query_row(&format!("SELECT COUNT(*) FROM {opt_table}"), [], |r| r.get(0))?;
            if count > 0 {
                return Ok(false);
            }
        }
    }

    // Built-in clinical resource pack seeds (`device = 'pack'`) are default startup metadata;
    // any user-created/edited/synced revision or non-pack head makes the store non-empty (`5.7`).
    if table_exists(conn, "study_resource_revisions")? {
        let user_rev_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM study_resource_revisions WHERE device <> 'pack'",
            [],
            |r| r.get(0),
        )?;
        if user_rev_count > 0 {
            return Ok(false);
        }
    }
    if table_exists(conn, "study_resource_heads")? {
        let non_pack_head_count: i64 = conn.query_row(
            "SELECT COUNT(*)
             FROM study_resource_heads h
             WHERE NOT EXISTS (
                 SELECT 1 FROM study_resource_revisions r
                 WHERE r.item = h.item
                   AND r.channel = h.channel
                   AND r.revision = h.revision
                   AND r.device = 'pack'
             )",
            [],
            |r| r.get(0),
        )?;
        if non_pack_head_count > 0 {
            return Ok(false);
        }
    }

    let mut stmt = conn.prepare(
        "SELECT sync_status, drive_folder_id FROM sync_device_state WHERE singleton_id = 1",
    )?;
    let sync_rows: Vec<(String, Option<String>)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    if let Some((st, folder)) = sync_rows.into_iter().next()
        && (st != "disabled" || folder.is_some())
    {
        return Ok(false);
    }

    Ok(!(dir_has_any_regular_asset(&layout.media_svg_dir)?
        || dir_has_any_regular_asset(&layout.media_flashcards_dir)?
        || dir_has_any_regular_asset(&layout.library_books_dir)?))
}

pub fn read_store_counts_summary(
    conn: &Connection,
    practice: Option<&PracticeStore>,
    now_ms: i64,
) -> Result<StoreCountsSummary, BackupError> {
    let question_count: i64 = conn.query_row("SELECT COUNT(*) FROM questions", [], |r| r.get(0))?;
    let flashcard_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM flashcards WHERE deleted_at_ms IS NULL",
        [],
        |r| r.get(0),
    )?;
    let srs_review_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM srs_review_logs", [], |r| r.get(0))?;
    let book_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM library_books", [], |r| r.get(0))?;
    let mut has_exam = has_unexpired_active_exam_readonly(conn, now_ms)
        .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;
    if !has_exam && let Some(p) = practice {
        has_exam = p.has_unexpired_exam_readonly(now_ms);
    }
    Ok(StoreCountsSummary {
        question_count: u64::try_from(question_count.max(0)).unwrap_or(0),
        flashcard_count: u64::try_from(flashcard_count.max(0)).unwrap_or(0),
        srs_review_count: u64::try_from(srs_review_count.max(0)).unwrap_or(0),
        book_count: u64::try_from(book_count.max(0)).unwrap_or(0),
        has_in_progress_exam: has_exam,
    })
}

fn scan_rescue_tmp_markers(layout: &StorageLayout, hasher: &mut FpHasher) -> Result<(), BackupError> {
    hasher.feed_str("RESCUE_TMP_MARKERS");
    let md = fs::symlink_metadata(&layout.tmp_dir)?;
    if is_symlink_or_reparse(&md) || !md.is_dir() {
        return Err(BackupError::Storage(StorageError::SymlinkDetected(
            layout.tmp_dir.clone(),
        )));
    }
    let mut child_names = Vec::new();
    for entry_res in fs::read_dir(&layout.tmp_dir)? {
        let entry = entry_res?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == "rescue_active" || name.starts_with("pre_restore_rollback_") {
            child_names.push(name);
        }
    }
    child_names.sort();
    hasher.feed_u64(child_names.len() as u64);
    for name in child_names {
        hasher.feed_str(&name);
        let p = layout.tmp_dir.join(&name);
        let child_md = fs::symlink_metadata(&p)?;
        if is_symlink_or_reparse(&child_md) {
            return Err(BackupError::Storage(StorageError::SymlinkDetected(p)));
        }
        hasher.feed_bool(child_md.is_dir());
        if child_md.is_dir() {
            let mut inner = Vec::new();
            for sub_res in fs::read_dir(&p)? {
                let sub = sub_res?;
                let sub_name = sub.file_name().to_string_lossy().into_owned();
                if sub_name == "SNAPSHOT_INCOMPLETE"
                    || sub_name == "COMMIT_PENDING.json"
                    || sub_name == "COMMITTED.marker"
                    || sub_name == "RECOVERED.marker"
                    || name == "rescue_active"
                {
                    inner.push(sub_name);
                }
            }
            inner.sort();
            hasher.feed_u64(inner.len() as u64);
            for sub_name in inner {
                hasher.feed_str(&sub_name);
            }
        }
    }
    Ok(())
}

/// Computes `LiveStoreFingerprint` over ordered DB business data, outbox uploaded states, full
/// draft payloads, RAM `PracticeStore`, physical asset SHA-256 inventory (catches same-size/same-mtime
/// edits `T50`), and rescue crime-scene inventory when `live_store_unavailable = true` (`5.7`).
pub fn compute_live_store_fingerprint(
    conn: Option<&Connection>,
    practice: &PracticeStore,
    layout: &StorageLayout,
    store_generation: u64,
    live_store_unavailable: bool,
    now_ms: i64,
) -> Result<LiveStoreFingerprintResult, BackupError> {
    let mut hasher = FpHasher::new();
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];

    if live_store_unavailable || conn.is_none() {
        hasher.feed_str("RESCUE_MODE");
        hasher.feed_u64(store_generation);
        let mut crime_scene = BTreeMap::new();
        collect_and_hash_tree_files(&layout.db_dir, "db", true, &mut crime_scene, &mut buf)?;
        collect_and_hash_tree_files(
            &layout.media_svg_dir,
            "media/svg",
            true,
            &mut crime_scene,
            &mut buf,
        )?;
        collect_and_hash_tree_files(
            &layout.media_flashcards_dir,
            "media/flashcards",
            true,
            &mut crime_scene,
            &mut buf,
        )?;
        collect_and_hash_tree_files(
            &layout.library_books_dir,
            "library/books",
            true,
            &mut crime_scene,
            &mut buf,
        )?;
        hasher.feed_u64(crime_scene.len() as u64);
        for (rel, (bytes, sha)) in &crime_scene {
            hasher.feed_str(rel);
            hasher.feed_u64(*bytes);
            hasher.feed_str(sha);
        }
        scan_rescue_tmp_markers(layout, &mut hasher)?;
        return Ok(LiveStoreFingerprintResult {
            fingerprint: hasher.finish(),
            live_counts: None,
            is_live_store_empty: false,
            live_pending_sync_outbox_count: None,
            live_pending_resource_outbox_count: None,
            live_open_tutor_or_practice_count: None,
            live_resource_draft_count: None,
        });
    }

    let c = conn.expect("checked above");
    hasher.feed_str("HEALTHY_MODE");
    hasher.feed_u64(store_generation);
    practice.feed_fingerprint(&mut hasher.0);

    // 1. Append-only immutable history: (COUNT, MAX key)
    hash_query_rows(
        &mut hasher,
        c,
        "question_revisions_summary",
        "SELECT COUNT(*), COALESCE(MAX(id), 0) FROM question_revisions",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "answer_attempts_summary",
        "SELECT COUNT(*), COALESCE(MAX(id), 0) FROM answer_attempts",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "srs_review_logs_summary",
        "SELECT COUNT(*), COALESCE(MAX(id), '') FROM srs_review_logs",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "sync_applied_events_summary",
        "SELECT COUNT(*), COALESCE(MAX(applied_ms), 0) FROM sync_applied_events",
    )?;

    // 2. Both outboxes ordered by key, including uploaded flags (`T50`)
    hash_query_rows(
        &mut hasher,
        c,
        "sync_outbox",
        "SELECT event_id, device_seq, namespace, event_type, entity_key, payload_sha256,
                uploaded_ms, retry_count
         FROM sync_outbox
         ORDER BY device_seq ASC, event_id ASC",
    )?;
    let pending_sync: i64 = c.query_row(
        "SELECT COUNT(*) FROM sync_outbox WHERE uploaded_ms IS NULL",
        [],
        |r| r.get(0),
    )?;

    // 3. Open study sessions & item drafts
    hash_query_rows(
        &mut hasher,
        c,
        "study_sessions",
        "SELECT id, mode, status, current_item_ordinal, answered_count, correct_count,
                incorrect_count, paused_epoch_ms, submitted_epoch_ms, abandoned_epoch_ms,
                updated_at_utc
         FROM study_sessions
         ORDER BY id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "study_session_items",
        "SELECT id, session_id, item_ordinal, draft_option_ordinal, is_flagged, is_submitted,
                updated_at_utc
         FROM study_session_items
         ORDER BY session_id ASC, item_ordinal ASC",
    )?;
    let db_open_sessions: i64 = c.query_row(
        "SELECT COUNT(*) FROM study_sessions WHERE status IN ('in_progress', 'paused')",
        [],
        |r| r.get(0),
    )?;

    // 4. All other mutable business tables ordered by deterministic PK
    hash_query_rows(
        &mut hasher,
        c,
        "qbank_sources",
        "SELECT id, provider_key, catalog_external_id FROM qbank_sources ORDER BY id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "qbank_releases",
        "SELECT id, source_id, catalog_version, package_version, source_archive_sha256, is_published
         FROM qbank_releases ORDER BY id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "questions",
        "SELECT id, source_id, external_id FROM questions ORDER BY id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "question_heads",
        "SELECT question_id, active_revision_id, upstream_revision_id, availability
         FROM question_heads ORDER BY question_id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "import_runs",
        "SELECT id, store_id, source_id, release_id, plan_sha256, state, cleanup_state, completed_at_utc
         FROM import_runs ORDER BY id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "library_books",
        "SELECT id, title, authors, citation_aliases_json, page_label_offset, file_rel_path,
                file_sha256, page_count, drive_file_id, last_opened_ms, updated_ms
         FROM library_books ORDER BY id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "reading_positions",
        "SELECT book_id, page_index, scroll_offset_permille, zoom_permille, updated_ms
         FROM reading_positions ORDER BY book_id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "library_bookmarks",
        "SELECT id, book_id, page_index, label, updated_ms, deleted_at_ms
         FROM library_bookmarks ORDER BY id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "library_highlights",
        "SELECT id, book_id, page_index, rects_json, color_key, quoted_text, note_text,
                term_tags_json, updated_ms, deleted_at_ms
         FROM library_highlights ORDER BY id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "flashcard_decks",
        "SELECT id, name, description, color_token, sort_order, is_default, updated_ms, deleted_at_ms
         FROM flashcard_decks ORDER BY id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "flashcards",
        "SELECT id, deck_id, card_type, front, back, cloze_template, extra_note, image_refs_json,
                source_kind, source_ref_json, updated_ms, deleted_at_ms
         FROM flashcards ORDER BY id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "flashcard_media_blobs",
        "SELECT sha256, mime_type, file_ext, byte_length FROM flashcard_media_blobs ORDER BY sha256 ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "srs_cards",
        "SELECT card_id, card_kind, pinned_revision_id, state, stability, difficulty,
                due_epoch_ms, last_review_epoch_ms, reps, lapses, is_suspended, updated_ms
         FROM srs_cards ORDER BY card_id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "sync_device_state",
        "SELECT singleton_id, device_id, sync_status, drive_folder_id, account_label,
                last_pull_cursor, last_outbox_seq, last_successful_sync_ms, last_error_code, updated_ms
         FROM sync_device_state ORDER BY singleton_id ASC",
    )?;
    hash_query_rows(
        &mut hasher,
        c,
        "sync_tombstones",
        "SELECT entity_kind, entity_id, deleted_at_ms, expires_at_ms, source_device_id
         FROM sync_tombstones ORDER BY entity_kind ASC, entity_id ASC",
    )?;

    // 5. Optional extension tables (`insights` + `resources`)
    if table_exists(c, "exam_item_insights")? {
        hash_query_rows(
            &mut hasher,
            c,
            "exam_item_insights",
            "SELECT item_id, tracking_complete, first_choice, last_choice, change_count,
                    error_tag, updated_ms
             FROM exam_item_insights ORDER BY item_id ASC",
        )?;
    }

    let mut pending_resource_outbox = 0i64;
    let mut resource_draft_count = 0i64;
    let mut open_osce_count = 0i64;
    if table_exists(c, "study_resource_revisions")? {
        hash_query_rows(
            &mut hasher,
            c,
            "study_resource_revisions_summary",
            "SELECT COUNT(*), COALESCE(MAX(rowid), 0) FROM study_resource_revisions",
        )?;
        hash_query_rows(
            &mut hasher,
            c,
            "study_resource_heads",
            "SELECT item, channel, revision FROM study_resource_heads ORDER BY item ASC, channel ASC, revision ASC",
        )?;
        hash_query_rows(
            &mut hasher,
            c,
            "study_resource_drafts",
            "SELECT item, payload, updated FROM study_resource_drafts ORDER BY item ASC",
        )?;
        resource_draft_count =
            c.query_row("SELECT COUNT(*) FROM study_resource_drafts", [], |r| r.get(0))?;
        hash_query_rows(
            &mut hasher,
            c,
            "study_resource_outbox",
            "SELECT seq, event, uploaded FROM study_resource_outbox ORDER BY seq ASC",
        )?;
        pending_resource_outbox = c.query_row(
            "SELECT COUNT(*) FROM study_resource_outbox WHERE uploaded = 0",
            [],
            |r| r.get(0),
        )?;
        hash_query_rows(
            &mut hasher,
            c,
            "study_resource_applied_summary",
            "SELECT COUNT(*), COALESCE(MAX(seq), 0) FROM study_resource_applied",
        )?;
        hash_query_rows(
            &mut hasher,
            c,
            "resource_receipts",
            "SELECT id, hash, response FROM resource_receipts ORDER BY id ASC",
        )?;
        hash_query_rows(
            &mut hasher,
            c,
            "osce_runs",
            "SELECT id, item, revision, scheduled, status, paused, seq, updated, log, rating, due
             FROM osce_runs ORDER BY id ASC",
        )?;
        hash_query_rows(
            &mut hasher,
            c,
            "osce_run_steps",
            "SELECT run, ordinal, node, revealed, mark, choice, elapsed
             FROM osce_run_steps ORDER BY run ASC, ordinal ASC",
        )?;
        open_osce_count = c.query_row(
            "SELECT COUNT(*) FROM osce_runs WHERE status = 'open'",
            [],
            |r| r.get(0),
        )?;
        hash_query_rows(
            &mut hasher,
            c,
            "study_resource_identity",
            "SELECT singleton, device FROM study_resource_identity ORDER BY singleton ASC",
        )?;
    }

    // 6. Physical assets (`media/svg`, `media/flashcards`, `library/books`) by real bytes SHA-256 (`T50`)
    let mut live_assets = BTreeMap::new();
    collect_and_hash_tree_files(
        &layout.media_svg_dir,
        "media/svg",
        false,
        &mut live_assets,
        &mut buf,
    )?;
    collect_and_hash_tree_files(
        &layout.media_flashcards_dir,
        "media/flashcards",
        false,
        &mut live_assets,
        &mut buf,
    )?;
    collect_and_hash_tree_files(
        &layout.library_books_dir,
        "library/books",
        false,
        &mut live_assets,
        &mut buf,
    )?;
    hasher.feed_u64(live_assets.len() as u64);
    for (rel, (bytes, sha)) in &live_assets {
        hasher.feed_str(rel);
        hasher.feed_u64(*bytes);
        hasher.feed_str(sha);
    }

    let live_counts = read_store_counts_summary(c, Some(practice), now_ms)?;
    let store_empty = is_live_store_empty(c, practice, layout)?;
    let open_sessions_total = u64::try_from(db_open_sessions.max(0))
        .unwrap_or(0)
        .saturating_add(u64::try_from(open_osce_count.max(0)).unwrap_or(0))
        .saturating_add(practice.open_session_count());

    Ok(LiveStoreFingerprintResult {
        fingerprint: hasher.finish(),
        live_counts: Some(live_counts),
        is_live_store_empty: store_empty,
        live_pending_sync_outbox_count: Some(u64::try_from(pending_sync.max(0)).unwrap_or(0)),
        live_pending_resource_outbox_count: Some(
            u64::try_from(pending_resource_outbox.max(0)).unwrap_or(0),
        ),
        live_open_tutor_or_practice_count: Some(open_sessions_total),
        live_resource_draft_count: Some(u64::try_from(resource_draft_count.max(0)).unwrap_or(0)),
    })
}

fn collect_live_book_hashes(layout: &StorageLayout) -> Result<BTreeMap<String, String>, BackupError> {
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
    let mut files = BTreeMap::new();
    collect_and_hash_tree_files(
        &layout.library_books_dir,
        "library/books",
        false,
        &mut files,
        &mut buf,
    )?;
    Ok(files.into_iter().map(|(k, (_, sha))| (k, sha)).collect())
}

struct PdfImpactCounts {
    pdfs_removed_on_restore_count: usize,
    pdfs_overwritten_on_restore_count: usize,
    backup_books_missing_pdf_on_device_count: usize,
    backup_books_mismatched_pdf_on_device_count: usize,
    pre_restore_will_include_pdfs: bool,
}

fn evaluate_pdf_impact(
    manifest: &BackupManifest,
    backup_books: &[(String, String)],
    live_pdf_hashes: &BTreeMap<String, String>,
    live_store_unavailable: bool,
    is_live_store_empty: bool,
) -> PdfImpactCounts {
    if manifest.includes_pdfs {
        let manifest_pdfs: BTreeMap<&str, &str> = manifest
            .files
            .iter()
            .filter(|f| f.path.starts_with("library/books/"))
            .map(|f| (f.path.as_str(), f.sha256.as_str()))
            .collect();

        let mut removed = 0usize;
        let mut overwritten = 0usize;
        for (live_rel, live_sha) in live_pdf_hashes {
            match manifest_pdfs.get(live_rel.as_str()) {
                None => removed += 1,
                Some(incoming_sha) => {
                    if !live_sha.eq_ignore_ascii_case(incoming_sha) {
                        overwritten += 1;
                    }
                }
            }
        }
        let missing_from_pack = backup_books
            .iter()
            .filter(|(rel, _)| !manifest_pdfs.contains_key(rel.as_str()))
            .count();

        let pre_restore_will_include_pdfs =
            !live_store_unavailable && !is_live_store_empty && (removed > 0 || overwritten > 0);

        PdfImpactCounts {
            pdfs_removed_on_restore_count: removed,
            pdfs_overwritten_on_restore_count: overwritten,
            backup_books_missing_pdf_on_device_count: missing_from_pack,
            backup_books_mismatched_pdf_on_device_count: 0,
            pre_restore_will_include_pdfs,
        }
    } else {
        // Deduplicate by normalized relative path across library_books rows cleanly.
        let mut missing = 0usize;
        let mut mismatched = 0usize;
        let mut seen = BTreeSet::new();
        for (rel, expected_sha) in backup_books {
            if !seen.insert(rel.as_str()) {
                continue;
            }
            match live_pdf_hashes.get(rel) {
                None => missing += 1,
                Some(actual_sha) => {
                    if !actual_sha.eq_ignore_ascii_case(expected_sha) {
                        mismatched += 1;
                    }
                }
            }
        }
        PdfImpactCounts {
            pdfs_removed_on_restore_count: 0,
            pdfs_overwritten_on_restore_count: 0,
            backup_books_missing_pdf_on_device_count: missing,
            backup_books_mismatched_pdf_on_device_count: mismatched,
            pre_restore_will_include_pdfs: false,
        }
    }
}

/// Pure read-only Preflight inspection of an `ASH_BACKUP_V1` ZIP (`5.3`, `5.4`, `5.6`, `5.7`, `5.9`,
/// `T08–T10`, `T27`, `T33–T34`, `T39`, `T43–T45`, `T49–T50`, `T52`, `T54`):
/// - NEVER mutates live DB, `PracticeStore`, or `Sync` singleton.
/// - Extracts ONLY `db/anesthesia.sqlite` into a temporary `preflight_db_<uuid>/` directory,
///   runs `verify_staged_sqlite_file` (`trusted_schema=OFF`, `query_only=ON`), reads counts and
///   incoming `library_books` rows, then IMMEDIATELY cleans `preflight_db_<uuid>/` BEFORE
///   measuring Phase B disk headroom (`5.9`).
pub fn inspect_backup_for_preflight(
    layout: &StorageLayout,
    zip_path: &Path,
    conn: Option<&Connection>,
    practice: &PracticeStore,
    store_generation: u64,
    live_store_unavailable: bool,
    now_ms: i64,
) -> Result<PreflightInspectionResult, BackupError> {
    validate_layout_dirs(layout)?;
    let mut file = open_single_handle_readonly(zip_path)?;
    let mut buf = vec![0u8; STREAM_BUFFER_BYTES];
    let mut sink = io::sink();
    let (archive_bytes, archive_sha256) = stream_copy_and_hash(&mut file, &mut sink, &mut buf)?;

    file.rewind()?;
    let mut archive = ZipArchive::new(BufReader::new(file)).map_err(map_zip_err)?;
    let (manifest, scanned) = scan_and_verify_manifest(&mut archive)?;
    let total_expanded_bytes = validate_entry_sizes_and_caps(&manifest, &scanned)?;

    let db_meta = scanned
        .iter()
        .find(|e| e.kind == EntryKind::Database)
        .ok_or_else(|| BackupError::InvalidArchive("archive missing db/anesthesia.sqlite".into()))?;
    let expected_db = manifest
        .files
        .iter()
        .find(|f| f.path == DB_ARCHIVE_PATH)
        .ok_or_else(|| BackupError::InvalidArchive("manifest missing db/anesthesia.sqlite".into()))?;

    // Extract ONLY `db/anesthesia.sqlite` into temporary preflight directory, inspect read-only,
    // and clean up BEFORE querying disk headroom (`5.9`, `T49`).
    let (backup_counts, backup_books) = {
        let preflight_dir = layout
            .tmp_dir
            .join(format!("preflight_db_{}", Uuid::new_v4()));
        fs::create_dir(&preflight_dir)?;
        let _preflight_guard = TempDirGuard::new(preflight_dir.clone());
        let preflight_db_path = preflight_dir.join(DB_FILENAME);

        let _db_bytes = extract_verified_entry_to_path(
            &mut archive,
            db_meta,
            expected_db,
            &preflight_db_path,
            MAX_TOTAL_EXPANDED_BYTES,
            &mut buf,
        )?;

        let pdf_digests: Option<BTreeMap<String, String>> = manifest.includes_pdfs.then(|| {
            manifest
                .files
                .iter()
                .filter(|f| f.path.starts_with("library/books/"))
                .map(|f| (f.path.clone(), f.sha256.clone()))
                .collect()
        });
        verify_staged_sqlite_file(
            &preflight_db_path,
            Some(manifest.schema_version),
            pdf_digests.as_ref(),
        )?;

        let ro_conn = Connection::open_with_flags(
            &preflight_db_path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;
        ro_conn
            .execute_batch("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;")
            .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;

        let counts = read_store_counts_summary(&ro_conn, None, now_ms)?;
        let mut stmt = ro_conn
            .prepare("SELECT file_rel_path, file_sha256 FROM library_books ORDER BY id ASC")
            .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;
        let books: Vec<(String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| BackupError::CorruptDatabase(e.to_string()))?;
        (counts, books)
    };

    // Release ZIP handle cleanly once extraction/inspection has finished.
    drop(archive);

    let live_fp = compute_live_store_fingerprint(
        conn,
        practice,
        layout,
        store_generation,
        live_store_unavailable,
        now_ms,
    )?;
    let live_pdf_hashes = collect_live_book_hashes(layout)?;
    let pdf_impact = evaluate_pdf_impact(
        &manifest,
        &backup_books,
        &live_pdf_hashes,
        live_store_unavailable,
        live_fp.is_live_store_empty,
    );

    let pdf_file_count = manifest
        .files
        .iter()
        .filter(|f| f.path.starts_with("library/books/"))
        .count();
    let media_file_count = manifest
        .files
        .iter()
        .filter(|f| f.path.starts_with("media/svg/") || f.path.starts_with("media/flashcards/"))
        .count();

    // Compute exact Phase B disk headroom (`5.9`) AFTER `preflight_db_<uuid>/` is dropped!
    let staged_db_bytes = expected_db.size_bytes;
    let staged_non_db_bytes = total_expanded_bytes.saturating_sub(staged_db_bytes);
    let needs_pre_restore_zip = !live_store_unavailable && !live_fp.is_live_store_empty;
    let live_footprint = measure_live_store_disk_footprint(
        layout,
        manifest.includes_pdfs || pdf_impact.pre_restore_will_include_pdfs,
        live_store_unavailable,
    )?;
    let budget_input = RestoreDiskPhaseInput {
        staged_expanded_bytes: total_expanded_bytes,
        staged_file_count: manifest.files.len(),
        staged_db_bytes,
        staged_non_db_bytes,
        needs_pre_restore_zip,
        pre_restore_include_pdfs: pdf_impact.pre_restore_will_include_pdfs,
        restore_includes_pdfs: manifest.includes_pdfs,
        rescue_mode: live_store_unavailable,
        live_footprint,
        verify_scratch_overlaps_work: false,
        safety_db_overlaps_verify: false,
    };
    let budget = compute_restore_disk_budget(&budget_input)
        .ok_or_else(|| BackupError::InvalidArchive("restore disk budget overflow".into()))?;
    let required_disk_bytes = budget.phase_b_before_staging;
    let available_disk_bytes = query_available_disk_bytes(&layout.root)?;
    let insufficient_disk_space = available_disk_bytes < required_disk_bytes;

    let requires_overwrite_ack = live_store_unavailable || !live_fp.is_live_store_empty;
    Ok(PreflightInspectionResult {
        source_path: zip_path.to_path_buf(),
        archive_sha256,
        archive_bytes,
        schema_version: manifest.schema_version,
        created_at_utc: manifest.created_at_utc,
        includes_pdfs: manifest.includes_pdfs,
        file_count: manifest.files.len(),
        pdf_file_count,
        media_file_count,
        total_expanded_bytes,
        backup_counts,
        live_store_unavailable,
        live_counts: live_fp.live_counts,
        is_live_store_empty: live_fp.is_live_store_empty,
        requires_overwrite_ack,
        pre_restore_will_include_pdfs: pdf_impact.pre_restore_will_include_pdfs,
        rescue_copy_required: live_store_unavailable,
        live_fingerprint: live_fp.fingerprint,
        live_pending_sync_outbox_count: live_fp.live_pending_sync_outbox_count,
        live_pending_resource_outbox_count: live_fp.live_pending_resource_outbox_count,
        live_open_tutor_or_practice_count: live_fp.live_open_tutor_or_practice_count,
        live_resource_draft_count: live_fp.live_resource_draft_count,
        pdfs_removed_on_restore_count: pdf_impact.pdfs_removed_on_restore_count,
        pdfs_overwritten_on_restore_count: pdf_impact.pdfs_overwritten_on_restore_count,
        backup_books_missing_pdf_on_device_count: pdf_impact.backup_books_missing_pdf_on_device_count,
        backup_books_mismatched_pdf_on_device_count: pdf_impact.backup_books_mismatched_pdf_on_device_count,
        required_disk_bytes,
        available_disk_bytes,
        insufficient_disk_space,
    })
}
