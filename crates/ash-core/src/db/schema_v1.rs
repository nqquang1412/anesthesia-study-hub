//! Ordered DDL statements for `anesthesia.sqlite` Schema v1 (`STRICT`, `WAL`, `FK`, `FTS5`).
//!
//! Order matters: parent tables come before child foreign-key references,
//! followed by indexes, `search_fts` virtual table, and immutability/seal triggers.

fn table_no_update_trigger(table: &str, reason: &str) -> String {
    format!(
        "CREATE TRIGGER {table}_no_update\n\
         BEFORE UPDATE ON {table} BEGIN\n\
           SELECT RAISE(ABORT, '{reason}');\n\
         END"
    )
}

fn table_no_delete_trigger(table: &str, reason: &str) -> String {
    format!(
        "CREATE TRIGGER {table}_no_delete\n\
         BEFORE DELETE ON {table} BEGIN\n\
           SELECT RAISE(ABORT, '{reason}');\n\
         END"
    )
}

fn origin_draft_trigger(table: &str, release_expr: &str) -> String {
    format!(
        "CREATE TRIGGER {table}_origin_draft\n\
         BEFORE INSERT ON {table} WHEN NOT EXISTS (\n\
           SELECT 1 FROM qbank_releases WHERE id = ({release_expr}) AND is_published = 0\n\
         ) BEGIN\n\
           SELECT RAISE(ABORT, 'QBank origin is not a draft');\n\
         END"
    )
}

fn question_head_published_trigger(event: &str) -> String {
    let lower = event.to_ascii_lowercase();
    format!(
        "CREATE TRIGGER question_heads_published_{lower}\n\
         BEFORE {event} ON question_heads WHEN (\n\
           SELECT COUNT(*) FROM question_revisions AS q\n\
           JOIN qbank_releases AS r ON r.id = q.origin_release_id AND r.is_published = 1\n\
           WHERE q.question_id = NEW.question_id\n\
             AND q.id IN (NEW.active_revision_id, NEW.upstream_revision_id)\n\
         ) <> CASE WHEN NEW.active_revision_id = NEW.upstream_revision_id THEN 1 ELSE 2 END\n\
         BEGIN\n\
           SELECT RAISE(ABORT, 'QBank head must reference published revisions');\n\
         END"
    )
}

fn import_run_published_trigger(event: &str) -> String {
    let lower = event.to_ascii_lowercase();
    format!(
        "CREATE TRIGGER import_runs_published_{lower}\n\
         BEFORE {event} ON import_runs WHEN NEW.state = 'committed' AND NOT EXISTS (\n\
           SELECT 1 FROM qbank_releases\n\
           WHERE id = NEW.release_id AND source_id = NEW.source_id AND is_published = 1\n\
         ) BEGIN\n\
           SELECT RAISE(ABORT, 'Committed import requires a published QBank release');\n\
         END"
    )
}

fn release_only_seal_trigger() -> String {
    const IMMUTABLE_COLS: &[&str] = &[
        "id",
        "source_id",
        "catalog_version",
        "package_version",
        "declared_scope",
        "effective_semantics",
        "source_exported_at",
        "source_archive_sha256",
        "content_sha256",
        "taxonomy_sha256",
        "case_sha256",
        "evidence_json",
        "mapping_version",
        "accepted_at_utc",
        "logical_projection_json",
        "publication_requirement",
    ];
    let unchanged_checks = IMMUTABLE_COLS
        .iter()
        .map(|col| format!("OLD.{col} IS NOT NEW.{col}"))
        .collect::<Vec<_>>()
        .join("\n    OR ");

    format!(
        "CREATE TRIGGER qbank_releases_only_seal\n\
         BEFORE UPDATE ON qbank_releases BEGIN\n\
           SELECT CASE WHEN OLD.is_published <> 0 OR NEW.is_published <> 1\n\
             OR {unchanged_checks}\n\
             THEN RAISE(ABORT, 'QBank release can only be sealed once') END;\n\
           SELECT CASE WHEN NOT EXISTS (\n\
             SELECT 1 FROM qbank_release_questions WHERE release_id = OLD.id\n\
           ) THEN RAISE(ABORT, 'QBank release has no observations') END;\n\
           SELECT CASE WHEN EXISTS (\n\
             SELECT 1 FROM question_revisions AS q WHERE q.origin_release_id = OLD.id AND (\n\
               (SELECT COUNT(*) FROM answer_options WHERE revision_id = q.id) <> 4\n\
               OR NOT EXISTS (SELECT 1 FROM answer_options WHERE revision_id = q.id AND is_correct = 1)\n\
               OR NOT EXISTS (\n\
                 SELECT 1 FROM qbank_release_questions AS o\n\
                 WHERE o.release_id = OLD.id AND o.question_id = q.question_id AND o.revision_id = q.id\n\
               )\n\
             )\n\
           ) THEN RAISE(ABORT, 'QBank question aggregate incomplete') END;\n\
           SELECT CASE WHEN EXISTS (\n\
             SELECT 1 FROM clinical_case_revisions AS c WHERE c.origin_release_id = OLD.id AND (\n\
               (SELECT COUNT(*) FROM clinical_case_members WHERE case_revision_id = c.id) <> c.step_count\n\
               OR (SELECT MIN(step_ordinal) FROM clinical_case_members WHERE case_revision_id = c.id) <> 1\n\
               OR (SELECT MAX(step_ordinal) FROM clinical_case_members WHERE case_revision_id = c.id) <> c.step_count\n\
               OR EXISTS (\n\
                 SELECT 1 FROM clinical_case_members AS m WHERE m.case_revision_id = c.id AND NOT EXISTS (\n\
                   SELECT 1 FROM qbank_release_questions AS o\n\
                   JOIN question_revisions AS q ON q.id = o.revision_id\n\
                   WHERE o.release_id = OLD.id AND o.question_id = m.question_id AND q.case_revision_id = c.id\n\
                 )\n\
               )\n\
             )\n\
           ) THEN RAISE(ABORT, 'QBank case aggregate incomplete') END;\n\
           SELECT CASE WHEN EXISTS (\n\
             SELECT 1 FROM qbank_release_questions AS o\n\
             JOIN question_revisions AS q ON q.id = o.revision_id\n\
             JOIN qbank_releases AS r ON r.id = q.origin_release_id\n\
             WHERE o.release_id = OLD.id AND (\n\
               (r.id <> OLD.id AND r.is_published <> 1)\n\
               OR (q.case_revision_id IS NOT NULL AND EXISTS (\n\
                 SELECT 1 FROM clinical_case_members AS m WHERE m.case_revision_id = q.case_revision_id\n\
                 AND NOT EXISTS (\n\
                   SELECT 1 FROM qbank_release_questions AS o2\n\
                   JOIN question_revisions AS q2 ON q2.id = o2.revision_id\n\
                   WHERE o2.release_id = OLD.id AND o2.question_id = m.question_id\n\
                     AND q2.case_revision_id = q.case_revision_id\n\
                 )\n\
               ))\n\
               OR (SELECT COUNT(*) FROM question_revision_media AS d WHERE d.revision_id = q.id) <>\n\
                  (SELECT COUNT(*) FROM qbank_release_question_media AS p\n\
                   WHERE p.release_id = OLD.id AND p.question_id = o.question_id)\n\
               OR EXISTS (\n\
                 SELECT 1 FROM qbank_release_question_media AS p\n\
                 WHERE p.release_id = OLD.id AND p.question_id = o.question_id AND NOT EXISTS (\n\
                   SELECT 1 FROM question_revision_media AS d WHERE d.revision_id = q.id\n\
                     AND d.placement = p.placement AND d.ordinal = p.ordinal AND d.asset_sha256 = p.asset_sha256\n\
                 )\n\
               )\n\
             )\n\
           ) THEN RAISE(ABORT, 'QBank observation aggregate incomplete') END;\n\
         END"
    )
}

const STATIC_CORE_DDL: &[&str] = &[
    // =========================================================================
    // Group A: QBank & Immutable History
    // =========================================================================
    "CREATE TABLE qbank_sources (
      id INTEGER NOT NULL PRIMARY KEY,
      provider_key TEXT NOT NULL CHECK (length(trim(provider_key)) > 0),
      catalog_external_id TEXT NOT NULL CHECK (length(trim(catalog_external_id)) > 0),
      created_at_utc TEXT NOT NULL CHECK (length(trim(created_at_utc)) > 0),
      UNIQUE (provider_key, catalog_external_id)
    ) STRICT",
    "CREATE TABLE qbank_releases (
      id INTEGER NOT NULL PRIMARY KEY,
      source_id INTEGER NOT NULL,
      catalog_version INTEGER NOT NULL CHECK (catalog_version > 0),
      package_version TEXT NOT NULL CHECK (length(trim(package_version)) > 0),
      declared_scope TEXT NOT NULL CHECK (length(trim(declared_scope)) > 0),
      effective_semantics TEXT NOT NULL DEFAULT 'active_only_non_archiving' CHECK (effective_semantics = 'active_only_non_archiving'),
      source_exported_at TEXT NOT NULL CHECK (length(trim(source_exported_at)) > 0),
      source_archive_sha256 TEXT NOT NULL CHECK (length(source_archive_sha256) = 64 AND source_archive_sha256 NOT GLOB '*[^0-9a-f]*'),
      content_sha256 TEXT NOT NULL CHECK (length(content_sha256) = 64 AND content_sha256 NOT GLOB '*[^0-9a-f]*'),
      taxonomy_sha256 TEXT NOT NULL CHECK (length(taxonomy_sha256) = 64 AND taxonomy_sha256 NOT GLOB '*[^0-9a-f]*'),
      case_sha256 TEXT NOT NULL CHECK (length(case_sha256) = 64 AND case_sha256 NOT GLOB '*[^0-9a-f]*'),
      evidence_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(evidence_json) AND json_type(evidence_json) = 'object'),
      mapping_version INTEGER NOT NULL DEFAULT 1 CHECK (mapping_version > 0),
      accepted_at_utc TEXT NOT NULL CHECK (length(trim(accepted_at_utc)) > 0),
      logical_projection_json TEXT NOT NULL CHECK (json_valid(logical_projection_json) AND json_type(logical_projection_json) = 'object'),
      is_published INTEGER NOT NULL DEFAULT 0 CHECK (is_published IN (0, 1)),
      publication_requirement INTEGER NOT NULL DEFAULT 1 CHECK (publication_requirement = 1),
      UNIQUE (source_id, catalog_version, declared_scope),
      UNIQUE (id, source_id),
      UNIQUE (id, is_published),
      FOREIGN KEY (source_id) REFERENCES qbank_sources(id) ON DELETE RESTRICT,
      FOREIGN KEY (id, publication_requirement) REFERENCES qbank_releases(id, is_published)
        ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED
    ) STRICT",
    "CREATE TABLE qbank_modules (
      release_id INTEGER NOT NULL,
      external_id TEXT NOT NULL CHECK (length(trim(external_id)) > 0),
      code INTEGER NOT NULL,
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      is_system_seed INTEGER NOT NULL DEFAULT 0 CHECK (is_system_seed IN (0, 1)),
      order_index INTEGER NOT NULL CHECK (order_index > 0),
      source_created_at TEXT NOT NULL CHECK (length(trim(source_created_at)) > 0),
      source_updated_at TEXT NOT NULL CHECK (length(trim(source_updated_at)) > 0),
      PRIMARY KEY (release_id, external_id),
      UNIQUE (release_id, code),
      UNIQUE (release_id, order_index),
      FOREIGN KEY (release_id) REFERENCES qbank_releases(id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE qbank_lessons (
      release_id INTEGER NOT NULL,
      module_external_id TEXT NOT NULL CHECK (length(trim(module_external_id)) > 0),
      external_id TEXT NOT NULL CHECK (length(trim(external_id)) > 0),
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      order_index INTEGER NOT NULL CHECK (order_index > 0),
      source_created_at TEXT NOT NULL CHECK (length(trim(source_created_at)) > 0),
      source_updated_at TEXT NOT NULL CHECK (length(trim(source_updated_at)) > 0),
      PRIMARY KEY (release_id, external_id),
      UNIQUE (release_id, module_external_id, external_id),
      UNIQUE (release_id, module_external_id, order_index),
      FOREIGN KEY (release_id, module_external_id) REFERENCES qbank_modules(release_id, external_id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE clinical_cases (
      id INTEGER NOT NULL PRIMARY KEY,
      source_id INTEGER NOT NULL,
      external_id TEXT NOT NULL CHECK (length(trim(external_id)) > 0),
      UNIQUE (source_id, external_id),
      UNIQUE (id, source_id),
      FOREIGN KEY (source_id) REFERENCES qbank_sources(id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE clinical_case_revisions (
      id INTEGER NOT NULL PRIMARY KEY,
      case_id INTEGER NOT NULL,
      source_id INTEGER NOT NULL,
      origin_release_id INTEGER NOT NULL,
      scenario_base TEXT NOT NULL CHECK (length(trim(scenario_base)) > 0),
      step_count INTEGER NOT NULL CHECK (step_count BETWEEN 3 AND 4),
      presentation_sha256 TEXT NOT NULL CHECK (length(presentation_sha256) = 64 AND presentation_sha256 NOT GLOB '*[^0-9a-f]*'),
      comparison_version INTEGER NOT NULL DEFAULT 1 CHECK (comparison_version > 0),
      presentation_projection_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(presentation_projection_json) AND json_type(presentation_projection_json) = 'object'),
      UNIQUE (case_id, origin_release_id),
      UNIQUE (id, source_id),
      FOREIGN KEY (case_id, source_id) REFERENCES clinical_cases(id, source_id) ON DELETE RESTRICT,
      FOREIGN KEY (origin_release_id, source_id) REFERENCES qbank_releases(id, source_id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE questions (
      id INTEGER NOT NULL PRIMARY KEY,
      source_id INTEGER NOT NULL,
      external_id TEXT NOT NULL CHECK (length(trim(external_id)) > 0),
      UNIQUE (source_id, external_id),
      UNIQUE (id, source_id),
      FOREIGN KEY (source_id) REFERENCES qbank_sources(id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE clinical_case_members (
      case_revision_id INTEGER NOT NULL,
      source_id INTEGER NOT NULL,
      question_id INTEGER NOT NULL,
      step_ordinal INTEGER NOT NULL CHECK (step_ordinal BETWEEN 1 AND 4),
      step_new_info TEXT NOT NULL CHECK (length(trim(step_new_info)) > 0),
      PRIMARY KEY (case_revision_id, question_id),
      UNIQUE (case_revision_id, step_ordinal),
      FOREIGN KEY (case_revision_id, source_id) REFERENCES clinical_case_revisions(id, source_id) ON DELETE RESTRICT,
      FOREIGN KEY (question_id, source_id) REFERENCES questions(id, source_id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE question_revisions (
      id INTEGER NOT NULL PRIMARY KEY,
      question_id INTEGER NOT NULL,
      source_id INTEGER NOT NULL,
      origin_release_id INTEGER NOT NULL,
      revision_number INTEGER NOT NULL CHECK (revision_number > 0),
      origin_kind TEXT NOT NULL,
      predecessor_id INTEGER,
      case_revision_id INTEGER,
      module_external_id TEXT NOT NULL,
      lesson_external_id TEXT NOT NULL,
      source_status TEXT NOT NULL DEFAULT 'published' CHECK (length(trim(source_status)) > 0),
      is_sample_seed INTEGER NOT NULL DEFAULT 0 CHECK (is_sample_seed IN (0, 1)),
      question_type TEXT NOT NULL DEFAULT 'single_best_answer' CHECK (question_type = 'single_best_answer'),
      difficulty INTEGER NOT NULL DEFAULT 3 CHECK (difficulty BETWEEN 1 AND 5),
      stem TEXT NOT NULL CHECK (length(trim(stem)) > 0),
      tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json) AND json_type(tags_json) = 'array'),
      key_info_phrases_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(key_info_phrases_json) AND json_type(key_info_phrases_json) = 'array'),
      vitals_json TEXT CHECK (vitals_json IS NULL OR (json_valid(vitals_json) AND json_type(vitals_json) = 'object')),
      attending_tip TEXT NOT NULL CHECK (length(trim(attending_tip)) > 0),
      key_learning_point TEXT NOT NULL CHECK (length(trim(key_learning_point)) > 0),
      reference_source TEXT NOT NULL CHECK (length(trim(reference_source)) > 0),
      presentation_sha256 TEXT NOT NULL CHECK (length(presentation_sha256) = 64 AND presentation_sha256 NOT GLOB '*[^0-9a-f]*'),
      comparison_version INTEGER NOT NULL DEFAULT 1 CHECK (comparison_version > 0),
      presentation_projection_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(presentation_projection_json) AND json_type(presentation_projection_json) = 'object'),
      change_roles_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(change_roles_json) AND json_type(change_roles_json) = 'array'),
      UNIQUE (question_id, id),
      UNIQUE (question_id, revision_number),
      UNIQUE (question_id, origin_release_id),
      CHECK ((origin_kind = 'original_import' AND revision_number = 1 AND predecessor_id IS NULL)
        OR (origin_kind = 'source_update' AND revision_number > 1 AND predecessor_id IS NOT NULL)),
      FOREIGN KEY (question_id, source_id) REFERENCES questions(id, source_id) ON DELETE RESTRICT,
      FOREIGN KEY (origin_release_id, source_id) REFERENCES qbank_releases(id, source_id) ON DELETE RESTRICT,
      FOREIGN KEY (origin_release_id, module_external_id, lesson_external_id)
        REFERENCES qbank_lessons(release_id, module_external_id, external_id) ON DELETE RESTRICT,
      FOREIGN KEY (case_revision_id, question_id)
        REFERENCES clinical_case_members(case_revision_id, question_id) ON DELETE RESTRICT,
      FOREIGN KEY (question_id, predecessor_id)
        REFERENCES question_revisions(question_id, id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE answer_options (
      revision_id INTEGER NOT NULL,
      ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 1 AND 4),
      source_option_id TEXT NOT NULL CHECK (source_option_id = substr('ABCD', ordinal, 1)),
      option_text TEXT NOT NULL CHECK (length(trim(option_text)) > 0),
      is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
      rationale TEXT NOT NULL CHECK (length(trim(rationale)) > 0),
      PRIMARY KEY (revision_id, ordinal),
      UNIQUE (revision_id, source_option_id),
      FOREIGN KEY (revision_id) REFERENCES question_revisions(id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE question_heads (
      question_id INTEGER NOT NULL PRIMARY KEY,
      active_revision_id INTEGER NOT NULL,
      upstream_revision_id INTEGER NOT NULL,
      availability TEXT NOT NULL DEFAULT 'active' CHECK (availability IN ('active', 'archived')),
      FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE RESTRICT,
      FOREIGN KEY (question_id, active_revision_id) REFERENCES question_revisions(question_id, id) ON DELETE RESTRICT,
      FOREIGN KEY (question_id, upstream_revision_id) REFERENCES question_revisions(question_id, id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE media_assets (
      sha256 TEXT NOT NULL PRIMARY KEY CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
      byte_length INTEGER NOT NULL CHECK (byte_length BETWEEN 1 AND 131072),
      mime_type TEXT NOT NULL CHECK (mime_type = 'image/svg+xml'),
      width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 4096),
      height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 4096),
      render_profile TEXT NOT NULL CHECK (length(trim(render_profile)) > 0)
    ) STRICT",
    "CREATE TABLE question_revision_media (
      revision_id INTEGER NOT NULL,
      placement TEXT NOT NULL CHECK (placement = 'stem'),
      ordinal INTEGER NOT NULL CHECK (ordinal > 0),
      asset_sha256 TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (revision_id, placement, ordinal),
      FOREIGN KEY (revision_id) REFERENCES question_revisions(id) ON DELETE RESTRICT,
      FOREIGN KEY (asset_sha256) REFERENCES media_assets(sha256) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE qbank_release_questions (
      release_id INTEGER NOT NULL,
      source_id INTEGER NOT NULL,
      question_id INTEGER NOT NULL,
      revision_id INTEGER NOT NULL,
      source_ordinal INTEGER NOT NULL CHECK (source_ordinal > 0),
      source_record_sha256 TEXT NOT NULL CHECK (length(source_record_sha256) = 64 AND source_record_sha256 NOT GLOB '*[^0-9a-f]*'),
      source_revision_external_id TEXT NOT NULL CHECK (length(trim(source_revision_external_id)) > 0),
      live_revision_external_id TEXT NOT NULL CHECK (length(trim(live_revision_external_id)) > 0),
      academic_lifecycle TEXT NOT NULL CHECK (length(trim(academic_lifecycle)) > 0),
      source_created_at TEXT NOT NULL CHECK (length(trim(source_created_at)) > 0),
      source_updated_at TEXT NOT NULL CHECK (length(trim(source_updated_at)) > 0),
      producer_fingerprints_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(producer_fingerprints_json) AND json_type(producer_fingerprints_json) = 'object'),
      stem_image_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(stem_image_ids_json) AND json_type(stem_image_ids_json) = 'array'),
      explanation_image_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(explanation_image_ids_json) AND json_type(explanation_image_ids_json) = 'array' AND json_array_length(explanation_image_ids_json) = 0),
      PRIMARY KEY (release_id, question_id),
      UNIQUE (release_id, source_ordinal),
      FOREIGN KEY (release_id, source_id) REFERENCES qbank_releases(id, source_id) ON DELETE RESTRICT,
      FOREIGN KEY (question_id, source_id) REFERENCES questions(id, source_id) ON DELETE RESTRICT,
      FOREIGN KEY (question_id, revision_id) REFERENCES question_revisions(question_id, id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE qbank_release_question_media (
      release_id INTEGER NOT NULL,
      question_id INTEGER NOT NULL,
      placement TEXT NOT NULL CHECK (placement = 'stem'),
      ordinal INTEGER NOT NULL CHECK (ordinal > 0),
      asset_sha256 TEXT NOT NULL,
      source_asset_id TEXT NOT NULL CHECK (length(trim(source_asset_id)) > 0),
      member_path TEXT NOT NULL CHECK (length(trim(member_path)) > 0
        AND instr(member_path, char(0)) = 0
        AND instr(member_path, char(92)) = 0
        AND instr(member_path, ':') = 0
        AND substr(member_path, 1, 1) <> '/'
        AND instr('/' || member_path || '/', '/../') = 0),
      origin TEXT NOT NULL CHECK (origin IN ('explicit', 'v12-fallback')),
      producer_fingerprint TEXT NOT NULL CHECK (length(producer_fingerprint) = 64 AND producer_fingerprint NOT GLOB '*[^0-9a-f]*'),
      PRIMARY KEY (release_id, question_id, placement, ordinal),
      UNIQUE (release_id, question_id, placement, source_asset_id),
      FOREIGN KEY (release_id, question_id) REFERENCES qbank_release_questions(release_id, question_id) ON DELETE RESTRICT,
      FOREIGN KEY (asset_sha256) REFERENCES media_assets(sha256) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE import_runs (
      id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(id)) > 0),
      store_id TEXT NOT NULL DEFAULT 'local' CHECK (length(trim(store_id)) > 0),
      source_id INTEGER,
      release_id INTEGER,
      plan_sha256 TEXT NOT NULL CHECK (length(plan_sha256) = 64 AND plan_sha256 NOT GLOB '*[^0-9a-f]*'),
      mapping_version INTEGER NOT NULL DEFAULT 1 CHECK (mapping_version > 0),
      state TEXT NOT NULL CHECK (state IN ('running', 'committed', 'failed', 'cancelled', 'interrupted')),
      cleanup_state TEXT NOT NULL DEFAULT 'settled' CHECK (cleanup_state IN ('pending', 'settled', 'held')),
      started_at_utc TEXT NOT NULL CHECK (length(trim(started_at_utc)) > 0),
      completed_at_utc TEXT,
      safe_error_code TEXT,
      report_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(report_json) AND json_type(report_json) = 'object'),
      CHECK (release_id IS NULL OR source_id IS NOT NULL),
      CHECK ((state = 'running') = (completed_at_utc IS NULL)),
      CHECK (state <> 'committed' OR (release_id IS NOT NULL AND safe_error_code IS NULL)),
      FOREIGN KEY (source_id) REFERENCES qbank_sources(id) ON DELETE RESTRICT,
      FOREIGN KEY (release_id, source_id) REFERENCES qbank_releases(id, source_id) ON DELETE RESTRICT
    ) STRICT",
    // =========================================================================
    // Group B: Study Sessions & Results (Tutor + Exam)
    // =========================================================================
    "CREATE TABLE study_sessions (
      id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(id)) > 0),
      mode TEXT NOT NULL CHECK (mode IN ('tutor', 'exam')),
      status TEXT NOT NULL CHECK (status IN ('in_progress', 'paused', 'submitted', 'abandoned')),
      title TEXT NOT NULL CHECK (length(trim(title)) > 0),
      filter_snapshot_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(filter_snapshot_json) AND json_type(filter_snapshot_json) = 'object'),
      keep_case_order INTEGER NOT NULL DEFAULT 1 CHECK (keep_case_order IN (0, 1)),
      total_items INTEGER NOT NULL CHECK (total_items > 0),
      current_item_ordinal INTEGER NOT NULL DEFAULT 1 CHECK (current_item_ordinal >= 1 AND current_item_ordinal <= total_items),
      time_limit_seconds INTEGER CHECK (time_limit_seconds IS NULL OR time_limit_seconds > 0),
      started_epoch_ms INTEGER NOT NULL CHECK (started_epoch_ms > 0),
      deadline_epoch_ms INTEGER,
      last_observed_epoch_ms INTEGER NOT NULL CHECK (last_observed_epoch_ms >= started_epoch_ms),
      paused_epoch_ms INTEGER,
      submitted_epoch_ms INTEGER,
      abandoned_epoch_ms INTEGER,
      submission_reason TEXT CHECK (submission_reason IS NULL OR submission_reason IN ('completed', 'manual', 'timeout')),
      scoring_rule_version INTEGER NOT NULL DEFAULT 1 CHECK (scoring_rule_version = 1),
      answered_count INTEGER NOT NULL DEFAULT 0 CHECK (answered_count >= 0),
      correct_count INTEGER NOT NULL DEFAULT 0 CHECK (correct_count >= 0),
      incorrect_count INTEGER NOT NULL DEFAULT 0 CHECK (incorrect_count >= 0),
      unanswered_count INTEGER NOT NULL DEFAULT 0 CHECK (unanswered_count >= 0),
      created_at_utc TEXT NOT NULL CHECK (length(trim(created_at_utc)) > 0),
      updated_at_utc TEXT NOT NULL CHECK (length(trim(updated_at_utc)) > 0),
      CHECK (mode = 'tutor' OR status <> 'paused'),
      CHECK (mode <> 'exam' OR deadline_epoch_ms IS NOT NULL),
      CHECK ((mode = 'tutor' AND deadline_epoch_ms IS NULL)
        OR (mode = 'exam' AND deadline_epoch_ms >= started_epoch_ms)),
      CHECK (status <> 'submitted' OR (submitted_epoch_ms IS NOT NULL AND submitted_epoch_ms >= started_epoch_ms)),
      CHECK (status <> 'abandoned' OR abandoned_epoch_ms IS NOT NULL),
      UNIQUE (id, mode)
    ) STRICT",
    "CREATE TABLE study_session_items (
      id INTEGER NOT NULL PRIMARY KEY,
      session_id TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('tutor', 'exam')),
      item_ordinal INTEGER NOT NULL CHECK (item_ordinal > 0),
      question_id INTEGER NOT NULL,
      question_revision_id INTEGER NOT NULL,
      clinical_case_revision_id INTEGER,
      clinical_case_member_ordinal INTEGER,
      draft_option_ordinal INTEGER CHECK (draft_option_ordinal IS NULL OR draft_option_ordinal BETWEEN 1 AND 4),
      is_flagged INTEGER NOT NULL DEFAULT 0 CHECK (is_flagged IN (0, 1)),
      is_submitted INTEGER NOT NULL DEFAULT 0 CHECK (is_submitted IN (0, 1)),
      updated_at_utc TEXT NOT NULL CHECK (length(trim(updated_at_utc)) > 0),
      CHECK ((clinical_case_revision_id IS NULL AND clinical_case_member_ordinal IS NULL)
        OR (clinical_case_revision_id IS NOT NULL AND clinical_case_member_ordinal BETWEEN 1 AND 4)),
      UNIQUE (session_id, item_ordinal),
      UNIQUE (session_id, question_id),
      UNIQUE (id, session_id, mode, question_id, question_revision_id),
      FOREIGN KEY (session_id, mode) REFERENCES study_sessions(id, mode) ON DELETE RESTRICT,
      FOREIGN KEY (question_id, question_revision_id) REFERENCES question_revisions(question_id, id) ON DELETE RESTRICT,
      FOREIGN KEY (clinical_case_revision_id, question_id) REFERENCES clinical_case_members(case_revision_id, question_id) ON DELETE RESTRICT,
      FOREIGN KEY (question_revision_id, draft_option_ordinal) REFERENCES answer_options(revision_id, ordinal) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE answer_attempts (
      id INTEGER NOT NULL PRIMARY KEY,
      session_id TEXT NOT NULL,
      session_item_id INTEGER NOT NULL UNIQUE,
      mode TEXT NOT NULL CHECK (mode IN ('tutor', 'exam')),
      question_id INTEGER NOT NULL,
      question_revision_id INTEGER NOT NULL,
      selected_option_ordinal INTEGER CHECK (selected_option_ordinal IS NULL OR selected_option_ordinal BETWEEN 1 AND 4),
      correct_option_ordinal INTEGER NOT NULL CHECK (correct_option_ordinal BETWEEN 1 AND 4),
      is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
      is_unanswered INTEGER NOT NULL DEFAULT 0 CHECK (is_unanswered IN (0, 1)),
      active_focus_ms INTEGER NOT NULL DEFAULT 0 CHECK (active_focus_ms BETWEEN 0 AND 300000),
      was_flagged INTEGER NOT NULL DEFAULT 0 CHECK (was_flagged IN (0, 1)),
      scoring_rule_version INTEGER NOT NULL DEFAULT 1 CHECK (scoring_rule_version = 1),
      submitted_epoch_ms INTEGER NOT NULL CHECK (submitted_epoch_ms > 0),
      submitted_at_utc TEXT NOT NULL CHECK (length(trim(submitted_at_utc)) > 0),
      CHECK ((is_unanswered = 1 AND selected_option_ordinal IS NULL AND is_correct = 0)
        OR (is_unanswered = 0 AND selected_option_ordinal IS NOT NULL
          AND is_correct = CASE WHEN selected_option_ordinal = correct_option_ordinal THEN 1 ELSE 0 END)),
      CHECK (mode = 'exam' OR is_unanswered = 0),
      FOREIGN KEY (session_id, mode) REFERENCES study_sessions(id, mode) ON DELETE RESTRICT,
      FOREIGN KEY (session_item_id, session_id, mode, question_id, question_revision_id)
        REFERENCES study_session_items(id, session_id, mode, question_id, question_revision_id) ON DELETE RESTRICT,
      FOREIGN KEY (question_id, question_revision_id) REFERENCES question_revisions(question_id, id) ON DELETE RESTRICT,
      FOREIGN KEY (question_revision_id, selected_option_ordinal) REFERENCES answer_options(revision_id, ordinal) ON DELETE RESTRICT,
      FOREIGN KEY (question_revision_id, correct_option_ordinal) REFERENCES answer_options(revision_id, ordinal) ON DELETE RESTRICT
    ) STRICT",
    // =========================================================================
    // Group C: Pure PDF Library & Notes
    // =========================================================================
    "CREATE TABLE library_books (
      id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(id)) > 0),
      title TEXT NOT NULL CHECK (length(trim(title)) > 0),
      authors TEXT NOT NULL DEFAULT '',
      citation_aliases_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(citation_aliases_json) AND json_type(citation_aliases_json) = 'array'),
      page_label_offset INTEGER NOT NULL DEFAULT 0,
      file_rel_path TEXT NOT NULL UNIQUE CHECK (length(trim(file_rel_path)) > 0
        AND instr(file_rel_path, char(0)) = 0
        AND instr(file_rel_path, char(92)) = 0
        AND instr(file_rel_path, ':') = 0
        AND substr(file_rel_path, 1, 1) <> '/'
        AND instr('/' || file_rel_path || '/', '/../') = 0),
      file_sha256 TEXT NOT NULL CHECK (length(file_sha256) = 64 AND file_sha256 NOT GLOB '*[^0-9a-f]*'),
      page_count INTEGER NOT NULL CHECK (page_count > 0),
      drive_file_id TEXT,
      last_opened_ms INTEGER CHECK (last_opened_ms IS NULL OR last_opened_ms >= 0),
      created_ms INTEGER NOT NULL DEFAULT 0 CHECK (created_ms >= 0),
      updated_ms INTEGER NOT NULL DEFAULT 0 CHECK (updated_ms >= 0)
    ) STRICT",
    "CREATE TABLE reading_positions (
      book_id TEXT NOT NULL PRIMARY KEY,
      page_index INTEGER NOT NULL CHECK (page_index >= 0),
      scroll_offset_permille INTEGER NOT NULL DEFAULT 0 CHECK (scroll_offset_permille BETWEEN 0 AND 1000),
      zoom_permille INTEGER NOT NULL DEFAULT 1000 CHECK (zoom_permille BETWEEN 250 AND 5000),
      updated_ms INTEGER NOT NULL CHECK (updated_ms >= 0),
      FOREIGN KEY (book_id) REFERENCES library_books(id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE library_bookmarks (
      id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(id)) > 0),
      book_id TEXT NOT NULL,
      page_index INTEGER NOT NULL CHECK (page_index >= 0),
      label TEXT NOT NULL DEFAULT '',
      created_ms INTEGER NOT NULL DEFAULT 0 CHECK (created_ms >= 0),
      updated_ms INTEGER NOT NULL CHECK (updated_ms >= 0),
      deleted_at_ms INTEGER CHECK (deleted_at_ms IS NULL OR deleted_at_ms >= 0),
      FOREIGN KEY (book_id) REFERENCES library_books(id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE library_highlights (
      id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(id)) > 0),
      book_id TEXT NOT NULL,
      page_index INTEGER NOT NULL CHECK (page_index >= 0),
      rects_json TEXT NOT NULL CHECK (json_valid(rects_json) AND json_type(rects_json) = 'array'),
      color_key TEXT NOT NULL CHECK (length(trim(color_key)) > 0),
      quoted_text TEXT NOT NULL,
      note_text TEXT NOT NULL DEFAULT '',
      term_tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(term_tags_json) AND json_type(term_tags_json) = 'array'),
      created_ms INTEGER NOT NULL DEFAULT 0 CHECK (created_ms >= 0),
      updated_ms INTEGER NOT NULL CHECK (updated_ms >= 0),
      deleted_at_ms INTEGER CHECK (deleted_at_ms IS NULL OR deleted_at_ms >= 0),
      FOREIGN KEY (book_id) REFERENCES library_books(id) ON DELETE RESTRICT
    ) STRICT",
    // =========================================================================
    // Group D: Unified FSRS-5 & Flashcards
    // =========================================================================
    "CREATE TABLE flashcard_decks (
      id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(id)) > 0),
      name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
      description TEXT CHECK (description IS NULL OR length(description) <= 500),
      color_token TEXT CHECK (color_token IS NULL OR length(trim(color_token)) BETWEEN 1 AND 32),
      sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
      is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
      created_ms INTEGER NOT NULL DEFAULT 0 CHECK (created_ms >= 0),
      updated_ms INTEGER NOT NULL CHECK (updated_ms >= 0),
      deleted_at_ms INTEGER CHECK (deleted_at_ms IS NULL OR deleted_at_ms >= 0)
    ) STRICT",
    "CREATE TABLE flashcards (
      id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(id)) > 0),
      deck_id TEXT NOT NULL,
      card_type TEXT NOT NULL CHECK (card_type IN ('basic', 'cloze')),
      front TEXT NOT NULL CHECK (length(trim(front)) >= 1 AND length(front) <= 8000),
      back TEXT NOT NULL DEFAULT '' CHECK (length(back) <= 8000),
      cloze_template TEXT CHECK ((card_type = 'basic' AND cloze_template IS NULL)
        OR (card_type = 'cloze' AND cloze_template IS NOT NULL AND length(trim(cloze_template)) >= 1 AND length(cloze_template) <= 8000)),
      extra_note TEXT CHECK (extra_note IS NULL OR length(extra_note) <= 4000),
      image_refs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(image_refs_json) AND json_type(image_refs_json) = 'array'),
      source_kind TEXT NOT NULL DEFAULT 'manual' CHECK (source_kind IN ('manual', 'qbank', 'library_highlight')),
      source_ref_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(source_ref_json) AND json_type(source_ref_json) = 'object'),
      source_question_id INTEGER,
      source_highlight_id TEXT,
      created_ms INTEGER NOT NULL DEFAULT 0 CHECK (created_ms >= 0),
      updated_ms INTEGER NOT NULL CHECK (updated_ms >= 0),
      deleted_at_ms INTEGER CHECK (deleted_at_ms IS NULL OR deleted_at_ms >= 0),
      FOREIGN KEY (deck_id) REFERENCES flashcard_decks(id) ON DELETE RESTRICT,
      FOREIGN KEY (source_question_id) REFERENCES questions(id) ON DELETE RESTRICT,
      FOREIGN KEY (source_highlight_id) REFERENCES library_highlights(id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE flashcard_media_blobs (
      sha256 TEXT NOT NULL PRIMARY KEY CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
      mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
      file_ext TEXT NOT NULL DEFAULT 'png' CHECK ((mime_type = 'image/png' AND file_ext = 'png')
        OR (mime_type = 'image/jpeg' AND file_ext = 'jpg')
        OR (mime_type = 'image/webp' AND file_ext = 'webp')),
      byte_length INTEGER NOT NULL CHECK (byte_length BETWEEN 1 AND 5242880),
      width INTEGER NOT NULL DEFAULT 1 CHECK (width BETWEEN 1 AND 8192),
      height INTEGER NOT NULL DEFAULT 1 CHECK (height BETWEEN 1 AND 8192),
      created_ms INTEGER NOT NULL DEFAULT 0 CHECK (created_ms >= 0)
    ) STRICT",
    "CREATE TABLE srs_cards (
      card_id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(card_id)) > 0),
      card_kind TEXT NOT NULL CHECK (card_kind IN ('qbank', 'flashcard')),
      question_id INTEGER,
      flashcard_id TEXT,
      pinned_revision_id INTEGER,
      scheduler_version TEXT NOT NULL DEFAULT 'fsrs-5' CHECK (scheduler_version = 'fsrs-5'),
      state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'learning', 'review', 'relearning')),
      stability REAL NOT NULL DEFAULT 0.0 CHECK (stability >= 0.0),
      difficulty REAL NOT NULL DEFAULT 0.0 CHECK (difficulty >= 0.0 AND difficulty <= 10.0),
      elapsed_days REAL NOT NULL DEFAULT 0.0 CHECK (elapsed_days >= 0.0),
      scheduled_days INTEGER NOT NULL DEFAULT 0 CHECK (scheduled_days >= 0),
      due_epoch_ms INTEGER NOT NULL CHECK (due_epoch_ms >= 0),
      last_review_epoch_ms INTEGER CHECK (last_review_epoch_ms IS NULL OR last_review_epoch_ms >= 0),
      reps INTEGER NOT NULL DEFAULT 0 CHECK (reps >= 0),
      lapses INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0),
      is_suspended INTEGER NOT NULL DEFAULT 0 CHECK (is_suspended IN (0, 1)),
      created_ms INTEGER NOT NULL DEFAULT 0 CHECK (created_ms >= 0),
      updated_ms INTEGER NOT NULL DEFAULT 0 CHECK (updated_ms >= 0),
      CHECK ((card_kind = 'qbank' AND question_id IS NOT NULL AND flashcard_id IS NULL)
        OR (card_kind = 'flashcard' AND flashcard_id IS NOT NULL AND question_id IS NULL AND pinned_revision_id IS NULL)),
      FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE RESTRICT,
      FOREIGN KEY (flashcard_id) REFERENCES flashcards(id) ON DELETE RESTRICT,
      FOREIGN KEY (pinned_revision_id) REFERENCES question_revisions(id) ON DELETE RESTRICT,
      FOREIGN KEY (question_id, pinned_revision_id) REFERENCES question_revisions(question_id, id) ON DELETE RESTRICT
    ) STRICT",
    "CREATE TABLE srs_review_logs (
      id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(id)) > 0),
      card_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE CHECK (length(trim(idempotency_key)) > 0),
      supersedes_log_id TEXT CHECK (supersedes_log_id IS NULL OR supersedes_log_id <> id),
      attempt_id INTEGER,
      rating INTEGER NOT NULL CHECK (rating IN (1, 2, 3, 4)),
      rating_source TEXT NOT NULL DEFAULT 'manual' CHECK (rating_source IN ('auto', 'user_override', 'manual')),
      state_before TEXT NOT NULL CHECK (state_before IN ('new', 'learning', 'review', 'relearning')),
      state_after TEXT NOT NULL CHECK (state_after IN ('new', 'learning', 'review', 'relearning')),
      stability_before REAL NOT NULL CHECK (stability_before >= 0.0),
      stability_after REAL NOT NULL CHECK (stability_after >= 0.0),
      difficulty_before REAL NOT NULL CHECK (difficulty_before >= 0.0 AND difficulty_before <= 10.0),
      difficulty_after REAL NOT NULL CHECK (difficulty_after >= 0.0 AND difficulty_after <= 10.0),
      elapsed_days REAL NOT NULL CHECK (elapsed_days >= 0.0),
      scheduled_days INTEGER NOT NULL CHECK (scheduled_days >= 0),
      review_epoch_ms INTEGER NOT NULL CHECK (review_epoch_ms >= 0),
      due_epoch_ms_after INTEGER NOT NULL CHECK (due_epoch_ms_after >= 0),
      active_focus_ms INTEGER CHECK (active_focus_ms IS NULL OR (active_focus_ms BETWEEN 0 AND 300000)),
      scheduler_version TEXT NOT NULL DEFAULT 'fsrs-5' CHECK (scheduler_version = 'fsrs-5'),
      source_device_id TEXT,
      created_ms INTEGER NOT NULL DEFAULT 0 CHECK (created_ms >= 0),
      FOREIGN KEY (card_id) REFERENCES srs_cards(card_id) ON DELETE RESTRICT,
      FOREIGN KEY (supersedes_log_id) REFERENCES srs_review_logs(id) ON DELETE RESTRICT,
      FOREIGN KEY (attempt_id) REFERENCES answer_attempts(id) ON DELETE RESTRICT
    ) STRICT",
    // =========================================================================
    // Group E: Search (FTS5) & Sync
    // =========================================================================
    "CREATE VIRTUAL TABLE search_fts USING fts5(
      entity_kind UNINDEXED,
      entity_id UNINDEXED,
      title_nfc,
      body_nfc,
      title_folded,
      body_folded,
      tokenize='unicode61 remove_diacritics 0'
    )",
    "CREATE TABLE sync_device_state (
      singleton_id INTEGER NOT NULL PRIMARY KEY CHECK (singleton_id = 1),
      device_id TEXT NOT NULL CHECK (length(trim(device_id)) > 0),
      sync_status TEXT NOT NULL DEFAULT 'disabled' CHECK (sync_status IN ('disabled', 'ready', 'paused_after_restore', 'auth_required', 'error')),
      drive_folder_id TEXT,
      account_label TEXT,
      last_pull_cursor TEXT,
      last_outbox_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_outbox_seq >= 0),
      last_successful_sync_ms INTEGER CHECK (last_successful_sync_ms IS NULL OR last_successful_sync_ms >= 0),
      last_error_code TEXT,
      updated_ms INTEGER NOT NULL CHECK (updated_ms >= 0)
    ) STRICT",
    "CREATE TABLE sync_outbox (
      event_id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(event_id)) > 0),
      device_seq INTEGER NOT NULL UNIQUE CHECK (device_seq > 0),
      namespace TEXT NOT NULL CHECK (namespace IN ('qbank', 'library', 'srs', 'flashcards', 'preferences')),
      event_type TEXT NOT NULL CHECK (length(trim(event_type)) > 0),
      entity_key TEXT NOT NULL CHECK (length(trim(entity_key)) > 0),
      payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
      payload_sha256 TEXT NOT NULL CHECK (length(payload_sha256) = 64 AND payload_sha256 NOT GLOB '*[^0-9a-f]*'),
      required_blob_sha256s_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(required_blob_sha256s_json) AND json_type(required_blob_sha256s_json) = 'array'),
      created_ms INTEGER NOT NULL CHECK (created_ms >= 0),
      uploaded_ms INTEGER CHECK (uploaded_ms IS NULL OR uploaded_ms >= 0),
      remote_file_id TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0)
    ) STRICT",
    "CREATE TABLE sync_applied_events (
      event_id TEXT NOT NULL PRIMARY KEY CHECK (length(trim(event_id)) > 0),
      source_device_id TEXT NOT NULL CHECK (length(trim(source_device_id)) > 0),
      source_device_seq INTEGER NOT NULL CHECK (source_device_seq > 0),
      namespace TEXT NOT NULL CHECK (namespace IN ('qbank', 'library', 'srs', 'flashcards', 'preferences')),
      event_type TEXT NOT NULL CHECK (length(trim(event_type)) > 0),
      payload_sha256 TEXT NOT NULL CHECK (length(payload_sha256) = 64 AND payload_sha256 NOT GLOB '*[^0-9a-f]*'),
      applied_ms INTEGER NOT NULL CHECK (applied_ms >= 0),
      UNIQUE (source_device_id, source_device_seq)
    ) STRICT",
    "CREATE TABLE sync_tombstones (
      entity_kind TEXT NOT NULL CHECK (entity_kind IN ('library_bookmark', 'library_highlight', 'flashcard_deck', 'flashcard')),
      entity_id TEXT NOT NULL CHECK (length(trim(entity_id)) > 0),
      deleted_at_ms INTEGER NOT NULL CHECK (deleted_at_ms >= 0),
      expires_at_ms INTEGER NOT NULL CHECK (expires_at_ms >= deleted_at_ms),
      source_device_id TEXT NOT NULL CHECK (length(trim(source_device_id)) > 0),
      PRIMARY KEY (entity_kind, entity_id)
    ) STRICT",
    // =========================================================================
    // Indexes
    // =========================================================================
    "CREATE INDEX idx_import_run_state ON import_runs (store_id, state, cleanup_state, started_at_utc)",
    "CREATE INDEX idx_import_run_release ON import_runs (release_id, source_id)",
    "CREATE UNIQUE INDEX uq_import_run_running ON import_runs (store_id) WHERE state = 'running'",
    "CREATE INDEX idx_release_questions_question ON qbank_release_questions (question_id, release_id)",
    "CREATE INDEX idx_release_questions_revision ON qbank_release_questions (revision_id)",
    "CREATE INDEX idx_case_revision_digest ON clinical_case_revisions (case_id, presentation_sha256)",
    "CREATE INDEX idx_case_member_question ON clinical_case_members (question_id, case_revision_id)",
    "CREATE INDEX idx_question_revision_digest ON question_revisions (question_id, presentation_sha256)",
    "CREATE INDEX idx_question_revision_taxonomy ON question_revisions (origin_release_id, module_external_id, lesson_external_id)",
    "CREATE INDEX idx_question_revision_case ON question_revisions (case_revision_id, question_id)",
    "CREATE UNIQUE INDEX uq_answer_one_correct ON answer_options (revision_id) WHERE is_correct = 1",
    "CREATE INDEX idx_question_head_availability ON question_heads (availability, question_id)",
    "CREATE INDEX idx_question_head_active ON question_heads (active_revision_id)",
    "CREATE INDEX idx_question_head_upstream ON question_heads (upstream_revision_id)",
    "CREATE INDEX idx_revision_media_asset ON question_revision_media (asset_sha256, revision_id)",
    "CREATE INDEX idx_release_media_asset ON qbank_release_question_media (asset_sha256, release_id)",
    "CREATE INDEX idx_study_sessions_status ON study_sessions (status, updated_at_utc)",
    "CREATE INDEX idx_study_sessions_deadline ON study_sessions (mode, status, deadline_epoch_ms)",
    "CREATE INDEX idx_study_session_items_question ON study_session_items (question_id, question_revision_id)",
    "CREATE INDEX idx_answer_attempts_session ON answer_attempts (session_id, session_item_id)",
    "CREATE INDEX idx_answer_attempts_question ON answer_attempts (question_id, question_revision_id)",
    "CREATE INDEX idx_library_highlights_book_page ON library_highlights (book_id, page_index, deleted_at_ms)",
    "CREATE INDEX idx_library_bookmarks_book_page ON library_bookmarks (book_id, page_index, deleted_at_ms)",
    "CREATE INDEX idx_flashcards_deck_active ON flashcards (deck_id, deleted_at_ms, updated_ms)",
    "CREATE UNIQUE INDEX uq_srs_cards_question ON srs_cards (question_id) WHERE question_id IS NOT NULL",
    "CREATE UNIQUE INDEX uq_srs_cards_flashcard ON srs_cards (flashcard_id) WHERE flashcard_id IS NOT NULL",
    "CREATE INDEX idx_srs_cards_due_queue ON srs_cards (card_kind, is_suspended, due_epoch_ms)",
    "CREATE UNIQUE INDEX uq_srs_review_logs_supersedes ON srs_review_logs (supersedes_log_id) WHERE supersedes_log_id IS NOT NULL",
    "CREATE INDEX idx_srs_review_logs_card_time ON srs_review_logs (card_id, review_epoch_ms, id)",
    "CREATE INDEX idx_sync_outbox_pending ON sync_outbox (uploaded_ms, device_seq)",
    "CREATE INDEX idx_sync_tombstones_expires ON sync_tombstones (expires_at_ms)",
    // =========================================================================
    // Hand-authored static triggers
    // =========================================================================
    "CREATE TRIGGER qbank_releases_start_draft
     BEFORE INSERT ON qbank_releases WHEN NEW.is_published <> 0 BEGIN
       SELECT RAISE(ABORT, 'QBank release must start as draft');
     END",
    "CREATE TRIGGER question_revision_predecessor
     BEFORE INSERT ON question_revisions WHEN NEW.predecessor_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM question_revisions AS p
       JOIN qbank_releases AS r ON r.id = p.origin_release_id
       WHERE p.id = NEW.predecessor_id AND p.question_id = NEW.question_id AND r.is_published = 1
     ) BEGIN
       SELECT RAISE(ABORT, 'QBank predecessor must be a published revision');
     END",
    "CREATE TRIGGER import_runs_terminal_facts
     BEFORE UPDATE ON import_runs WHEN OLD.state <> 'running' AND (
       OLD.id IS NOT NEW.id OR OLD.store_id IS NOT NEW.store_id
       OR OLD.source_id IS NOT NEW.source_id OR OLD.release_id IS NOT NEW.release_id
       OR OLD.plan_sha256 IS NOT NEW.plan_sha256 OR OLD.mapping_version IS NOT NEW.mapping_version
       OR OLD.state IS NOT NEW.state OR OLD.started_at_utc IS NOT NEW.started_at_utc
       OR OLD.completed_at_utc IS NOT NEW.completed_at_utc OR OLD.safe_error_code IS NOT NEW.safe_error_code
       OR OLD.report_json IS NOT NEW.report_json
     ) BEGIN
       SELECT RAISE(ABORT, 'Terminal import outcome is immutable');
     END",
    "CREATE TRIGGER study_sessions_guard_update
     BEFORE UPDATE ON study_sessions BEGIN
       SELECT CASE WHEN OLD.status IN ('submitted', 'abandoned')
         THEN RAISE(ABORT, 'Terminal study session is immutable') END;
       SELECT CASE WHEN NEW.last_observed_epoch_ms < OLD.last_observed_epoch_ms
         THEN RAISE(ABORT, 'Study session observed clock cannot move backward') END;
     END",
    "CREATE TRIGGER answer_attempts_check_correct_option
     BEFORE INSERT ON answer_attempts WHEN NOT EXISTS (
       SELECT 1 FROM answer_options AS ao
       WHERE ao.revision_id = NEW.question_revision_id
         AND ao.ordinal = NEW.correct_option_ordinal
         AND ao.is_correct = 1
     ) BEGIN
       SELECT RAISE(ABORT, 'Answer attempt correct_option_ordinal must match revision correct option');
     END",
];

/// All core Schema v1 tables across Groups A–E (including the `search_fts` virtual table).
pub(crate) const SCHEMA_V1_CORE_TABLES: &[&str] = &[
    // Group A
    "qbank_sources",
    "qbank_releases",
    "qbank_modules",
    "qbank_lessons",
    "questions",
    "question_revisions",
    "question_heads",
    "answer_options",
    "clinical_cases",
    "clinical_case_revisions",
    "clinical_case_members",
    "media_assets",
    "question_revision_media",
    "qbank_release_questions",
    "qbank_release_question_media",
    "import_runs",
    // Group B
    "study_sessions",
    "study_session_items",
    "answer_attempts",
    // Group C
    "library_books",
    "reading_positions",
    "library_bookmarks",
    "library_highlights",
    // Group D
    "flashcard_decks",
    "flashcards",
    "flashcard_media_blobs",
    "srs_cards",
    "srs_review_logs",
    // Group E
    "search_fts",
    "sync_device_state",
    "sync_outbox",
    "sync_applied_events",
    "sync_tombstones",
];

/// Builds the complete ordered list of DDL statements for Schema v1.
pub(crate) fn schema_v1_statements() -> Vec<String> {
    let mut statements: Vec<String> = STATIC_CORE_DDL.iter().map(|s| (*s).to_string()).collect();

    const GROUP_A_IMMUTABLE_TABLES: &[&str] = &[
        "qbank_sources",
        "qbank_modules",
        "qbank_lessons",
        "clinical_cases",
        "clinical_case_revisions",
        "clinical_case_members",
        "questions",
        "question_revisions",
        "answer_options",
        "media_assets",
        "question_revision_media",
        "qbank_release_questions",
        "qbank_release_question_media",
    ];

    for table in GROUP_A_IMMUTABLE_TABLES {
        statements.push(table_no_update_trigger(table, "QBank immutable history"));
        statements.push(table_no_delete_trigger(table, "QBank immutable history"));
    }

    statements.push(table_no_delete_trigger(
        "qbank_releases",
        "QBank immutable history",
    ));
    statements.push(table_no_delete_trigger(
        "import_runs",
        "QBank immutable history",
    ));

    statements.push(table_no_update_trigger(
        "answer_attempts",
        "Answer attempt is immutable",
    ));
    statements.push(table_no_delete_trigger(
        "answer_attempts",
        "Answer attempt is immutable",
    ));
    statements.push(table_no_update_trigger(
        "srs_review_logs",
        "SRS review logs are append-only immutable",
    ));
    statements.push(table_no_delete_trigger(
        "srs_review_logs",
        "SRS review logs cannot be deleted",
    ));

    const DRAFT_PARENT_EXPRS: &[(&str, &str)] = &[
        ("qbank_modules", "NEW.release_id"),
        ("qbank_lessons", "NEW.release_id"),
        ("clinical_case_revisions", "NEW.origin_release_id"),
        (
            "clinical_case_members",
            "SELECT origin_release_id FROM clinical_case_revisions WHERE id = NEW.case_revision_id",
        ),
        ("question_revisions", "NEW.origin_release_id"),
        (
            "answer_options",
            "SELECT origin_release_id FROM question_revisions WHERE id = NEW.revision_id",
        ),
        (
            "question_revision_media",
            "SELECT origin_release_id FROM question_revisions WHERE id = NEW.revision_id",
        ),
        ("qbank_release_questions", "NEW.release_id"),
        ("qbank_release_question_media", "NEW.release_id"),
    ];

    for (table, expr) in DRAFT_PARENT_EXPRS {
        statements.push(origin_draft_trigger(table, expr));
    }

    statements.push(question_head_published_trigger("INSERT"));
    statements.push(question_head_published_trigger("UPDATE"));
    statements.push(import_run_published_trigger("INSERT"));
    statements.push(import_run_published_trigger("UPDATE"));
    statements.push(release_only_seal_trigger());

    statements
}
