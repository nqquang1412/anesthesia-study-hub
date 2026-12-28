use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use ash_storage::StorageLayout;
use ash_storage::atomic::write_svg_blob;
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::db::fts;
use crate::qbank::QBankImportError;
use crate::qbank::builtin::{BuiltinCatalog, BuiltinStatus};
use crate::qbank::canonical_json::sha256_import_text;
use crate::qbank::gmhs_payload::{
    ImportCase, ImportQuestion, ImportRelease, ValidatedGmhsPayload,
};
use crate::qbank::gmhs_zip::{VerifiedGmhsArchive, read_and_verify_gmhs_zip};
use crate::svg::{AshSvgRenderer, RENDERER_PROFILE_ID};
use crate::time::format_epoch_ms_utc;

const QBANK_FTS_ENTITY_KIND: &str = "qbank_question";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub run_id: String,
    pub release_id: i64,
    pub catalog_id: String,
    pub catalog_version: i64,
    pub replay: bool,
    pub new_count: usize,
    pub changed_count: usize,
    pub unchanged_count: usize,
    pub svg_asset_count: usize,
    pub srs_cards_reset: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QBankStats {
    pub source_count: i64,
    pub release_count: i64,
    pub module_count: i64,
    pub lesson_count: i64,
    pub question_count: i64,
    pub case_count: i64,
    pub svg_asset_count: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportRunReport<'a> {
    run_id: &'a str,
    release_id: i64,
    catalog_id: &'a str,
    catalog_version: i64,
    declared_scope: &'a str,
    archive_sha256: &'a str,
    replay: bool,
    new_count: usize,
    changed_count: usize,
    unchanged_count: usize,
    svg_asset_count: usize,
    srs_cards_reset: usize,
}

enum ReleaseResolution {
    Replay(i64),
    NewRelease,
}

struct ExistingQuestionHead {
    active_revision_id: i64,
    upstream_revision_id: i64,
    presentation_sha256: String,
}

struct QuestionImportOutcome {
    question_id: i64,
    previous_active_revision_id: Option<i64>,
    new_revision_id: i64,
    is_new_question: bool,
    revision_changed: bool,
}

/// Verifies an untrusted GMHS v1 `.zip` package offline, writes verified SVG assets
/// atomically to content-addressed storage, and persists the release, immutable revisions,
/// FTS5 search documents, and SRS card resets in a single `IMMEDIATE` SQLite transaction.
pub fn import_gmhs_zip(
    conn: &mut Connection,
    layout: &StorageLayout,
    renderer: &AshSvgRenderer,
    zip_path: &Path,
    now_epoch_ms: i64,
) -> Result<ImportSummary, QBankImportError> {
    let verified = read_and_verify_gmhs_zip(zip_path, renderer)?;
    import_verified_archive_with_hook(conn, layout, &verified, now_epoch_ms, |_| Ok(()))
}

/// Persists an already-verified GMHS v1 archive inside a single `IMMEDIATE` transaction,
/// invoking `before_commit` right before `tx.commit()` to allow deterministic rollback testing.
#[doc(hidden)]
pub fn import_verified_archive_with_hook<F>(
    conn: &mut Connection,
    layout: &StorageLayout,
    verified: &VerifiedGmhsArchive,
    now_epoch_ms: i64,
    before_commit: F,
) -> Result<ImportSummary, QBankImportError>
where
    F: FnOnce(&Connection) -> Result<(), QBankImportError>,
{
    persist_archive(conn, layout, verified, now_epoch_ms, None, before_commit)
}

pub(super) fn persist_archive(
    conn: &mut Connection,
    layout: &StorageLayout,
    verified: &VerifiedGmhsArchive,
    now_epoch_ms: i64,
    insert_only: Option<&BuiltinCatalog>,
    before_commit: impl FnOnce(&Connection) -> Result<(), QBankImportError>,
) -> Result<ImportSummary, QBankImportError> {
    if now_epoch_ms < 0 {
        return Err(QBankImportError::InvalidPayload("negative_epoch_ms"));
    }

    let now_utc = format_epoch_ms_utc(now_epoch_ms);
    let run_id = Uuid::new_v4().to_string();
    let payload = &verified.payload;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;

    // Re-check after acquiring the write lock: discovery can race another import
    // or a restore. A built-in install must never become an upgrade or a replay.
    if let Some(catalog) = insert_only {
        match catalog.status(&tx)? {
            BuiltinStatus::Available => {}
            BuiltinStatus::Installed => return Err(QBankImportError::AlreadyInstalled),
            BuiltinStatus::Conflict => {
                return Err(QBankImportError::EditionConflict("source_exists".into()));
            }
        }
    }
    let svg_asset_count = persist_verified_svg_blobs(layout, verified)?;
    let source_id = resolve_or_insert_source(&tx, &payload.release, &now_utc)?;
    if let ReleaseResolution::Replay(existing_release_id) =
        check_release_edition(&tx, source_id, payload)?
    {
        let summary = ImportSummary {
            run_id,
            release_id: existing_release_id,
            catalog_id: payload.release.catalog_external_id.clone(),
            catalog_version: payload.release.catalog_version,
            replay: true,
            new_count: 0,
            changed_count: 0,
            unchanged_count: payload.questions.len(),
            svg_asset_count,
            srs_cards_reset: 0,
        };
        crate::flashcards::store::relink_pending_questions(&tx)?;
        insert_committed_import_run(&tx, source_id, &summary, verified, &now_utc)?;
        before_commit(&tx)?;
        tx.commit()?;
        return Ok(summary);
    }

    let release_id = insert_draft_release(&tx, source_id, verified, &now_utc)?;
    insert_taxonomy(&tx, release_id, payload)?;
    insert_media_assets(&tx, payload)?;

    let question_ids = resolve_or_insert_questions(&tx, source_id, &payload.questions)?;
    let case_revision_ids =
        resolve_or_insert_cases(&tx, source_id, release_id, &payload.cases, &question_ids)?;

    let mut new_count = 0usize;
    let mut changed_count = 0usize;
    let mut unchanged_count = 0usize;
    let mut outcomes = Vec::with_capacity(payload.questions.len());

    for question in &payload.questions {
        let question_id = question_ids[&question.external_id];
        let case_revision_id = question
            .case_external_id
            .as_ref()
            .map(|case_ext| case_revision_ids[case_ext]);
        let outcome = persist_question_for_release(
            &tx,
            source_id,
            release_id,
            question_id,
            case_revision_id,
            question,
        )?;

        if outcome.is_new_question {
            new_count += 1;
        } else if outcome.revision_changed {
            changed_count += 1;
        } else {
            unchanged_count += 1;
        }
        outcomes.push(outcome);
    }

    // Seal release once all aggregate children (options, cases, observations, media) are attached.
    tx.execute(
        "UPDATE qbank_releases SET is_published = 1 WHERE id = ?1",
        [release_id],
    )?;

    let mut srs_cards_reset = 0usize;
    for (question, outcome) in payload.questions.iter().zip(&outcomes) {
        update_question_head(&tx, outcome)?;
        if outcome.revision_changed
            && outcome
                .previous_active_revision_id
                .is_some_and(|prev| prev != outcome.new_revision_id)
        {
            let reset_rows = tx.execute(
                "UPDATE srs_cards
                 SET due_epoch_ms = ?1, pinned_revision_id = ?2, updated_ms = ?1
                 WHERE card_kind = 'qbank' AND question_id = ?3",
                params![now_epoch_ms, outcome.new_revision_id, outcome.question_id],
            )?;
            srs_cards_reset += reset_rows;
        }

        if outcome.is_new_question || outcome.revision_changed {
            let (title, body) = build_question_fts_fields(payload, question);
            fts::upsert_search_document(
                &tx,
                QBANK_FTS_ENTITY_KIND,
                &outcome.question_id.to_string(),
                &title,
                &body,
            )?;
        }
    }

    let summary = ImportSummary {
        run_id,
        release_id,
        catalog_id: payload.release.catalog_external_id.clone(),
        catalog_version: payload.release.catalog_version,
        replay: false,
        new_count,
        changed_count,
        unchanged_count,
        svg_asset_count,
        srs_cards_reset,
    };
    crate::flashcards::store::relink_pending_questions(&tx)?;
    insert_committed_import_run(&tx, source_id, &summary, verified, &now_utc)?;
    before_commit(&tx)?;
    tx.commit()?;
    Ok(summary)
}

/// Queries summary counts across all published QBank catalogs in the database.
pub fn query_qbank_stats(conn: &Connection) -> Result<QBankStats, QBankImportError> {
    let source_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM qbank_sources", [], |r| r.get(0))?;
    let release_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM qbank_releases WHERE is_published = 1",
        [],
        |r| r.get(0),
    )?;
    let module_count: i64 = conn.query_row(
        "SELECT COUNT(DISTINCT m.external_id) FROM qbank_modules AS m
         JOIN qbank_releases AS r ON r.id = m.release_id
         WHERE r.is_published = 1
           AND r.id = (
             SELECT r2.id FROM qbank_releases AS r2
             WHERE r2.source_id = r.source_id
               AND r2.declared_scope = r.declared_scope
               AND r2.is_published = 1
             ORDER BY r2.catalog_version DESC, r2.id DESC
             LIMIT 1
           )",
        [],
        |r| r.get(0),
    )?;
    let lesson_count: i64 = conn.query_row(
        "SELECT COUNT(DISTINCT m.external_id || ':' || l.external_id) FROM qbank_lessons AS l
         JOIN qbank_modules AS m ON m.release_id = l.release_id AND m.external_id = l.module_external_id
         JOIN qbank_releases AS r ON r.id = l.release_id
         WHERE r.is_published = 1
           AND r.id = (
             SELECT r2.id FROM qbank_releases AS r2
             WHERE r2.source_id = r.source_id
               AND r2.declared_scope = r.declared_scope
               AND r2.is_published = 1
             ORDER BY r2.catalog_version DESC, r2.id DESC
             LIMIT 1
           )",
        [],
        |r| r.get(0),
    )?;
    let question_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM questions", [], |r| r.get(0))?;
    let case_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM clinical_cases", [], |r| r.get(0))?;
    let svg_asset_count: i64 =
        conn.query_row("SELECT COUNT(*) FROM media_assets", [], |r| r.get(0))?;

    Ok(QBankStats {
        source_count,
        release_count,
        module_count,
        lesson_count,
        question_count,
        case_count,
        svg_asset_count,
    })
}

fn persist_verified_svg_blobs(
    layout: &StorageLayout,
    verified: &VerifiedGmhsArchive,
) -> Result<usize, QBankImportError> {
    let mut persisted_digests = BTreeSet::new();
    for (asset_id, asset) in &verified.payload.assets {
        let bytes = verified
            .svg_bytes_by_asset_id
            .get(asset_id)
            .ok_or(QBankImportError::InvalidArchive("asset_coverage"))?;
        if persisted_digests.insert(asset.sha256.as_str()) {
            write_svg_blob(layout, &asset.sha256, bytes)?;
        }
    }
    Ok(persisted_digests.len())
}

fn resolve_or_insert_source(
    tx: &Transaction<'_>,
    release: &ImportRelease,
    now_utc: &str,
) -> Result<i64, QBankImportError> {
    let existing: Option<i64> = tx
        .query_row(
            "SELECT id FROM qbank_sources WHERE provider_key = ?1 AND catalog_external_id = ?2",
            params![release.provider_key, release.catalog_external_id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(id) = existing {
        return Ok(id);
    }

    tx.execute(
        "INSERT INTO qbank_sources (provider_key, catalog_external_id, created_at_utc)
         VALUES (?1, ?2, ?3)",
        params![release.provider_key, release.catalog_external_id, now_utc],
    )?;
    Ok(tx.last_insert_rowid())
}

fn check_release_edition(
    tx: &Transaction<'_>,
    source_id: i64,
    payload: &ValidatedGmhsPayload,
) -> Result<ReleaseResolution, QBankImportError> {
    let release = &payload.release;
    let existing: Option<(i64, i64, String)> = tx
        .query_row(
            "SELECT id, is_published, logical_projection_json
             FROM qbank_releases
             WHERE source_id = ?1 AND catalog_version = ?2 AND declared_scope = ?3",
            params![source_id, release.catalog_version, release.declared_scope],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;

    if let Some((existing_id, is_published, existing_projection)) = existing {
        if is_published != 1 {
            return Err(QBankImportError::EditionConflict(format!(
                "catalog {} version {} ({}) is not in published state",
                release.catalog_external_id, release.catalog_version, release.declared_scope
            )));
        }
        if existing_projection == payload.canonical_release_projection {
            return Ok(ReleaseResolution::Replay(existing_id));
        }
        return Err(QBankImportError::EditionConflict(format!(
            "catalog {} version {} ({}) already published with different logical content",
            release.catalog_external_id, release.catalog_version, release.declared_scope
        )));
    }

    let max_published: i64 = tx.query_row(
        "SELECT COALESCE(MAX(catalog_version), 0)
         FROM qbank_releases
         WHERE source_id = ?1 AND declared_scope = ?2 AND is_published = 1",
        params![source_id, release.declared_scope],
        |r| r.get(0),
    )?;
    if release.catalog_version < max_published {
        return Err(QBankImportError::EditionDowngrade {
            latest: max_published,
            candidate: release.catalog_version,
        });
    }

    Ok(ReleaseResolution::NewRelease)
}

fn insert_draft_release(
    tx: &Transaction<'_>,
    source_id: i64,
    verified: &VerifiedGmhsArchive,
    now_utc: &str,
) -> Result<i64, QBankImportError> {
    let release = &verified.payload.release;
    tx.execute(
        "INSERT INTO qbank_releases (
            source_id, catalog_version, package_version, declared_scope,
            effective_semantics, source_exported_at, source_archive_sha256,
            content_sha256, taxonomy_sha256, case_sha256, evidence_json,
            mapping_version, accepted_at_utc, logical_projection_json, is_published
         ) VALUES (
            ?1, ?2, ?3, ?4,
            ?5, ?6, ?7,
            ?8, ?9, ?10, ?11,
            ?12, ?13, ?14, 0
         )",
        params![
            source_id,
            release.catalog_version,
            release.package_version,
            release.declared_scope,
            release.effective_semantics,
            release.exported_at,
            verified.archive_sha256,
            release.content_sha256,
            release.taxonomy_sha256,
            release.case_sha256,
            release.evidence_json,
            release.mapping_version,
            now_utc,
            verified.payload.canonical_release_projection,
        ],
    )?;
    Ok(tx.last_insert_rowid())
}

fn insert_taxonomy(
    tx: &Transaction<'_>,
    release_id: i64,
    payload: &ValidatedGmhsPayload,
) -> Result<(), QBankImportError> {
    {
        let mut stmt = tx.prepare(
            "INSERT INTO qbank_modules (
                release_id, external_id, code, name, is_system_seed, order_index,
                source_created_at, source_updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        )?;
        for module in payload.modules.values() {
            stmt.execute(params![
                release_id,
                module.external_id,
                module.code,
                module.name,
                i64::from(module.is_system_seed),
                module.order_index,
                module.source_created_at,
                module.source_updated_at,
            ])?;
        }
    }

    {
        let mut stmt = tx.prepare(
            "INSERT INTO qbank_lessons (
                release_id, module_external_id, external_id, name, order_index,
                source_created_at, source_updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )?;
        for lesson in payload.lessons.values() {
            stmt.execute(params![
                release_id,
                lesson.module_external_id,
                lesson.external_id,
                lesson.name,
                lesson.order_index,
                lesson.source_created_at,
                lesson.source_updated_at,
            ])?;
        }
    }

    Ok(())
}

fn insert_media_assets(
    tx: &Transaction<'_>,
    payload: &ValidatedGmhsPayload,
) -> Result<(), QBankImportError> {
    let mut stmt = tx.prepare(
        "INSERT OR IGNORE INTO media_assets (
            sha256, byte_length, mime_type, width, height, render_profile
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?;
    for asset in payload.assets.values() {
        stmt.execute(params![
            asset.sha256,
            asset.size_bytes,
            asset.mime_type,
            asset.width,
            asset.height,
            RENDERER_PROFILE_ID,
        ])?;
    }
    Ok(())
}

fn resolve_or_insert_questions(
    tx: &Transaction<'_>,
    source_id: i64,
    questions: &[ImportQuestion],
) -> Result<BTreeMap<String, i64>, QBankImportError> {
    let mut select_stmt =
        tx.prepare("SELECT id FROM questions WHERE source_id = ?1 AND external_id = ?2")?;
    let mut insert_stmt =
        tx.prepare("INSERT INTO questions (source_id, external_id) VALUES (?1, ?2)")?;
    let mut ids = BTreeMap::new();

    for question in questions {
        let existing: Option<i64> = select_stmt
            .query_row(params![source_id, question.external_id], |r| r.get(0))
            .optional()?;
        let question_id = match existing {
            Some(id) => id,
            None => {
                insert_stmt.execute(params![source_id, question.external_id])?;
                tx.last_insert_rowid()
            }
        };
        ids.insert(question.external_id.clone(), question_id);
    }

    Ok(ids)
}

fn resolve_or_insert_cases(
    tx: &Transaction<'_>,
    source_id: i64,
    release_id: i64,
    cases: &BTreeMap<String, ImportCase>,
    question_ids: &BTreeMap<String, i64>,
) -> Result<BTreeMap<String, i64>, QBankImportError> {
    let mut case_revision_ids = BTreeMap::new();
    for import_case in cases.values() {
        let case_id = resolve_or_insert_case_entity(tx, source_id, &import_case.external_id)?;

        // Reuse an already-published clinical_case_revision with identical presentation digest
        // so unchanged sibling members across releases share the exact same case_revision_id.
        let existing_rev_id: Option<i64> = tx
            .query_row(
                "SELECT ccr.id
                 FROM clinical_case_revisions AS ccr
                 JOIN qbank_releases AS r ON r.id = ccr.origin_release_id
                 WHERE ccr.case_id = ?1
                   AND ccr.presentation_sha256 = ?2
                   AND r.is_published = 1
                 ORDER BY ccr.id DESC
                 LIMIT 1",
                params![case_id, import_case.presentation_sha256],
                |r| r.get(0),
            )
            .optional()?;

        let case_rev_id = match existing_rev_id {
            Some(id) => id,
            None => {
                let step_count = i64::try_from(import_case.members.len())
                    .map_err(|_| QBankImportError::InvalidPayload("case_step_count"))?;
                tx.execute(
                    "INSERT INTO clinical_case_revisions (
                        case_id, source_id, origin_release_id, scenario_base,
                        step_count, presentation_sha256, comparison_version,
                        presentation_projection_json
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        case_id,
                        source_id,
                        release_id,
                        import_case.scenario_base,
                        step_count,
                        import_case.presentation_sha256,
                        import_case.comparison_version,
                        import_case.canonical_projection,
                    ],
                )?;
                let new_case_rev_id = tx.last_insert_rowid();

                let mut member_stmt = tx.prepare(
                    "INSERT INTO clinical_case_members (
                        case_revision_id, source_id, question_id, step_ordinal, step_new_info
                     ) VALUES (?1, ?2, ?3, ?4, ?5)",
                )?;
                for member in &import_case.members {
                    let member_question_id = question_ids[&member.question_external_id];
                    member_stmt.execute(params![
                        new_case_rev_id,
                        source_id,
                        member_question_id,
                        member.step_ordinal,
                        member.step_new_info,
                    ])?;
                }
                new_case_rev_id
            }
        };

        case_revision_ids.insert(import_case.external_id.clone(), case_rev_id);
    }
    Ok(case_revision_ids)
}

fn resolve_or_insert_case_entity(
    tx: &Transaction<'_>,
    source_id: i64,
    external_id: &str,
) -> Result<i64, QBankImportError> {
    let existing: Option<i64> = tx
        .query_row(
            "SELECT id FROM clinical_cases WHERE source_id = ?1 AND external_id = ?2",
            params![source_id, external_id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(id) = existing {
        return Ok(id);
    }

    tx.execute(
        "INSERT INTO clinical_cases (source_id, external_id) VALUES (?1, ?2)",
        params![source_id, external_id],
    )?;
    Ok(tx.last_insert_rowid())
}

fn persist_question_for_release(
    tx: &Transaction<'_>,
    source_id: i64,
    release_id: i64,
    question_id: i64,
    case_revision_id: Option<i64>,
    question: &ImportQuestion,
) -> Result<QuestionImportOutcome, QBankImportError> {
    let head = lookup_existing_question_head(tx, question_id)?;

    let (previous_active_revision_id, new_revision_id, is_new_question, revision_changed) =
        match head {
            None => {
                let rev_id = insert_question_revision(
                    tx,
                    source_id,
                    release_id,
                    question_id,
                    case_revision_id,
                    question,
                    1,
                    "original_import",
                    None,
                )?;
                (None, rev_id, true, true)
            }
            Some(existing) if existing.presentation_sha256 == question.presentation_sha256 => (
                Some(existing.active_revision_id),
                existing.upstream_revision_id,
                false,
                false,
            ),
            Some(existing) => {
                let max_rev_num: i64 = tx.query_row(
                    "SELECT COALESCE(MAX(revision_number), 0)
                     FROM question_revisions WHERE question_id = ?1",
                    [question_id],
                    |r| r.get(0),
                )?;
                let rev_id = insert_question_revision(
                    tx,
                    source_id,
                    release_id,
                    question_id,
                    case_revision_id,
                    question,
                    max_rev_num + 1,
                    "source_update",
                    Some(existing.upstream_revision_id),
                )?;
                (Some(existing.active_revision_id), rev_id, false, true)
            }
        };

    insert_release_question_observation(tx, release_id, source_id, question_id, new_revision_id, question)?;

    Ok(QuestionImportOutcome {
        question_id,
        previous_active_revision_id,
        new_revision_id,
        is_new_question,
        revision_changed,
    })
}

fn lookup_existing_question_head(
    tx: &Transaction<'_>,
    question_id: i64,
) -> Result<Option<ExistingQuestionHead>, QBankImportError> {
    let head = tx
        .query_row(
            "SELECT h.active_revision_id, h.upstream_revision_id, ur.presentation_sha256
             FROM question_heads AS h
             JOIN question_revisions AS ur ON ur.id = h.upstream_revision_id
             WHERE h.question_id = ?1",
            [question_id],
            |r| {
                Ok(ExistingQuestionHead {
                    active_revision_id: r.get(0)?,
                    upstream_revision_id: r.get(1)?,
                    presentation_sha256: r.get(2)?,
                })
            },
        )
        .optional()?;
    Ok(head)
}

#[allow(clippy::too_many_arguments)]
fn insert_question_revision(
    tx: &Transaction<'_>,
    source_id: i64,
    release_id: i64,
    question_id: i64,
    case_revision_id: Option<i64>,
    question: &ImportQuestion,
    revision_number: i64,
    origin_kind: &str,
    predecessor_id: Option<i64>,
) -> Result<i64, QBankImportError> {
    tx.execute(
        "INSERT INTO question_revisions (
            question_id, source_id, origin_release_id, revision_number, origin_kind,
            predecessor_id, case_revision_id, module_external_id, lesson_external_id,
            source_status, is_sample_seed, question_type, difficulty, stem,
            tags_json, key_info_phrases_json, vitals_json, attending_tip,
            key_learning_point, reference_source, presentation_sha256,
            comparison_version, presentation_projection_json, change_roles_json
         ) VALUES (
            ?1, ?2, ?3, ?4, ?5,
            ?6, ?7, ?8, ?9,
            ?10, ?11, ?12, ?13, ?14,
            ?15, ?16, ?17, ?18,
            ?19, ?20, ?21,
            ?22, ?23, '[]'
         )",
        params![
            question_id,
            source_id,
            release_id,
            revision_number,
            origin_kind,
            predecessor_id,
            case_revision_id,
            question.module_external_id,
            question.lesson_external_id,
            question.source_status,
            i64::from(question.is_sample_seed),
            question.question_type,
            question.difficulty,
            question.stem,
            question.tags_json,
            question.key_info_phrases_json,
            question.vitals_json,
            question.attending_tip,
            question.key_learning_point,
            question.reference_source,
            question.presentation_sha256,
            question.comparison_version,
            question.canonical_projection,
        ],
    )?;
    let revision_id = tx.last_insert_rowid();

    {
        let mut opt_stmt = tx.prepare(
            "INSERT INTO answer_options (
                revision_id, ordinal, source_option_id, option_text, is_correct, rationale
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for option in &question.options {
            opt_stmt.execute(params![
                revision_id,
                option.ordinal,
                option.source_option_id,
                option.text,
                i64::from(option.is_correct),
                option.rationale,
            ])?;
        }
    }

    if !question.media.is_empty() {
        let mut media_stmt = tx.prepare(
            "INSERT INTO question_revision_media (
                revision_id, placement, ordinal, asset_sha256, caption
             ) VALUES (?1, ?2, ?3, ?4, ?5)",
        )?;
        for binding in &question.media {
            media_stmt.execute(params![
                revision_id,
                binding.placement,
                binding.ordinal,
                binding.asset.sha256,
                binding.asset.caption,
            ])?;
        }
    }

    Ok(revision_id)
}

fn insert_release_question_observation(
    tx: &Transaction<'_>,
    release_id: i64,
    source_id: i64,
    question_id: i64,
    revision_id: i64,
    question: &ImportQuestion,
) -> Result<(), QBankImportError> {
    let claims = &question.claims;
    tx.execute(
        "INSERT INTO qbank_release_questions (
            release_id, source_id, question_id, revision_id, source_ordinal,
            source_record_sha256, source_revision_external_id, live_revision_external_id,
            academic_lifecycle, source_created_at, source_updated_at,
            producer_fingerprints_json, stem_image_ids_json, explanation_image_ids_json
         ) VALUES (
            ?1, ?2, ?3, ?4, ?5,
            ?6, ?7, ?8,
            ?9, ?10, ?11,
            ?12, ?13, ?14
         )",
        params![
            release_id,
            source_id,
            question_id,
            revision_id,
            claims.source_ordinal,
            claims.source_record_sha256,
            claims.source_revision_external_id,
            claims.live_revision_external_id,
            claims.academic_lifecycle,
            claims.source_created_at,
            claims.source_updated_at,
            claims.producer_fingerprints_json,
            question.stem_image_ids_json,
            question.explanation_image_ids_json,
        ],
    )?;

    if !question.media.is_empty() {
        let mut stmt = tx.prepare(
            "INSERT INTO qbank_release_question_media (
                release_id, question_id, placement, ordinal, asset_sha256,
                source_asset_id, member_path, origin, producer_fingerprint
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )?;
        for binding in &question.media {
            stmt.execute(params![
                release_id,
                question_id,
                binding.placement,
                binding.ordinal,
                binding.asset.sha256,
                binding.asset.id,
                binding.asset.path,
                binding.origin,
                binding.producer_fingerprint,
            ])?;
        }
    }

    Ok(())
}

fn update_question_head(
    tx: &Transaction<'_>,
    outcome: &QuestionImportOutcome,
) -> Result<(), QBankImportError> {
    if outcome.is_new_question {
        tx.execute(
            "INSERT INTO question_heads (
                question_id, active_revision_id, upstream_revision_id, availability
             ) VALUES (?1, ?2, ?2, 'active')",
            params![outcome.question_id, outcome.new_revision_id],
        )?;
    } else if outcome.revision_changed {
        tx.execute(
            "UPDATE question_heads
             SET active_revision_id = ?1, upstream_revision_id = ?1, availability = 'active'
             WHERE question_id = ?2",
            params![outcome.new_revision_id, outcome.question_id],
        )?;
    }
    Ok(())
}

fn insert_committed_import_run(
    tx: &Transaction<'_>,
    source_id: i64,
    summary: &ImportSummary,
    verified: &VerifiedGmhsArchive,
    now_utc: &str,
) -> Result<(), QBankImportError> {
    let plan_sha256 = sha256_import_text(&verified.payload.canonical_release_projection);
    let report = ImportRunReport {
        run_id: &summary.run_id,
        release_id: summary.release_id,
        catalog_id: &summary.catalog_id,
        catalog_version: summary.catalog_version,
        declared_scope: &verified.payload.release.declared_scope,
        archive_sha256: &verified.archive_sha256,
        replay: summary.replay,
        new_count: summary.new_count,
        changed_count: summary.changed_count,
        unchanged_count: summary.unchanged_count,
        svg_asset_count: summary.svg_asset_count,
        srs_cards_reset: summary.srs_cards_reset,
    };
    let report_json = serde_json::to_string(&report)
        .map_err(|_| QBankImportError::InvalidJson("report_serialize"))?;

    tx.execute(
        "INSERT INTO import_runs (
            id, store_id, source_id, release_id, plan_sha256, mapping_version,
            state, cleanup_state, started_at_utc, completed_at_utc, safe_error_code, report_json
         ) VALUES (
            ?1, 'local', ?2, ?3, ?4, ?5,
            'committed', 'settled', ?6, ?6, NULL, ?7
         )",
        params![
            summary.run_id,
            source_id,
            summary.release_id,
            plan_sha256,
            verified.payload.release.mapping_version,
            now_utc,
            report_json,
        ],
    )?;
    Ok(())
}

fn build_question_fts_fields(
    payload: &ValidatedGmhsPayload,
    question: &ImportQuestion,
) -> (String, String) {
    let module_name = payload
        .modules
        .get(&question.module_external_id)
        .map_or("", |m| m.name.as_str());
    let lesson_name = payload
        .lessons
        .get(&question.lesson_external_id)
        .map_or("", |l| l.name.as_str());

    let title = format!("{} — {} · {}", question.external_id, module_name, lesson_name);

    let mut sections: Vec<String> = Vec::with_capacity(12);
    sections.push(question.stem.clone());
    for option in &question.options {
        sections.push(format!(
            "{}. {} {}",
            option.source_option_id, option.text, option.rationale
        ));
    }
    sections.push(question.attending_tip.clone());
    sections.push(question.key_learning_point.clone());
    sections.push(question.reference_source.clone());

    if !question.key_info_phrases.is_empty() {
        sections.push(question.key_info_phrases.join(" "));
    }
    if !question.tags.is_empty() {
        sections.push(question.tags.join(" "));
    }
    if let Some(case_ext) = &question.case_external_id
        && let Some(case_info) = payload.cases.get(case_ext)
    {
        sections.push(case_info.scenario_base.clone());
        if let Some(member) = case_info
            .members
            .iter()
            .find(|m| m.question_external_id == question.external_id)
        {
            sections.push(member.step_new_info.clone());
        }
    }

    (title, sections.join("\n"))
}
