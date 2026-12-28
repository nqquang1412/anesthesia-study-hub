mod common;

use std::collections::BTreeSet;
use std::fs;
use std::io;

use ash_core::db::{fts, open_database, verify_database_integrity};
use ash_core::qbank::importer::import_verified_archive_with_hook;
use ash_core::qbank::{
    ImportSummary, QBankImportError, QBankStats, import_gmhs_zip, query_qbank_stats,
    read_and_verify_gmhs_zip,
};
use ash_core::svg::AshSvgRenderer;
use ash_storage::resolve_windows_data_root;
use common::gmhs_fixture::GmhsSyntheticFixture;

#[test]
fn imports_v1_atomically_writes_svg_blobs_and_indexes_vietnamese_fts() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    let zip_path = tmp.path().join("gmhs_v1.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&zip_path);

    let now_epoch_ms = 1_893_456_000_000i64;
    let summary: ImportSummary =
        import_gmhs_zip(&mut conn, &layout, &renderer, &zip_path, now_epoch_ms)
            .expect("valid v1 archive must import atomically");

    assert!(!summary.replay);
    assert!(!summary.run_id.trim().is_empty());
    assert!(summary.release_id > 0);
    assert_eq!(summary.catalog_id, "LAB-CATALOG");
    assert_eq!(summary.catalog_version, 1);
    assert_eq!(summary.new_count, 5);
    assert_eq!(summary.changed_count, 0);
    assert_eq!(summary.unchanged_count, 0);
    assert_eq!(summary.svg_asset_count, 2);
    assert_eq!(summary.srs_cards_reset, 0);

    let stats: QBankStats = query_qbank_stats(&conn).unwrap();
    assert_eq!(
        stats,
        QBankStats {
            source_count: 1,
            release_count: 1,
            module_count: 2,
            lesson_count: 2,
            question_count: 5,
            case_count: 1,
            svg_asset_count: 2,
        }
    );

    let svg1_sha = "2e2c111b643209d7e78838af3e93142194c4b502531cb5a9b4aa7d0b39fab9b0";
    let svg2_sha = "3ed2213ebca7f68c8bdf1646d5347a44b53830a53f3a20ce67053a272b465434";
    for sha in [svg1_sha, svg2_sha] {
        let blob_path = layout.media_svg_dir.join(format!("{sha}.svg"));
        assert!(blob_path.is_file(), "missing SVG blob at {blob_path:?}");
        assert!(!fs::read(&blob_path).unwrap().is_empty());
    }

    verify_database_integrity(&conn).unwrap();

    let hits = fts::search_fts(&conn, "mo hinh", Some("qbank_question"), 10).unwrap();
    assert_eq!(hits.len(), 5, "all 5 Vietnamese questions must match FTS5");
    let hit_ids: BTreeSet<String> = hits.into_iter().map(|h| h.entity_id).collect();
    assert_eq!(hit_ids.len(), 5);

    let accented_hits = fts::search_fts(&conn, "mô hình", Some("qbank_question"), 10).unwrap();
    assert_eq!(accented_hits.len(), 5);
}

#[test]
fn reimporting_identical_v1_is_idempotent_replay_and_rejects_conflict_or_downgrade() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    let v1_zip = tmp.path().join("gmhs_v1.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&v1_zip);

    let now_v1 = 1_893_456_000_000i64;
    let first = import_gmhs_zip(&mut conn, &layout, &renderer, &v1_zip, now_v1).unwrap();
    assert!(!first.replay);
    assert_eq!(first.new_count, 5);

    // 1. Re-importing exact v1 is an idempotent replay
    let replay = import_gmhs_zip(&mut conn, &layout, &renderer, &v1_zip, now_v1 + 1_000).unwrap();
    assert!(replay.replay);
    assert_eq!(replay.release_id, first.release_id);
    assert_eq!(replay.new_count, 0);
    assert_eq!(replay.changed_count, 0);
    assert_eq!(replay.unchanged_count, 5);
    assert_eq!(replay.svg_asset_count, 2);
    assert_eq!(replay.srs_cards_reset, 0);

    let release_rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM qbank_releases", [], |r| r.get(0))
        .unwrap();
    let revision_rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM question_revisions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(release_rows, 1);
    assert_eq!(revision_rows, 5);

    // 2. Modified stem with same catalogVersion = 1 must be rejected as EditionConflict
    let v1_conflict_zip = tmp.path().join("gmhs_v1_conflict.zip");
    let mut conflict_fixture = GmhsSyntheticFixture::new();
    conflict_fixture.set_question_stem("LAB-Q1", "Conflicting v1 stem edit");
    conflict_fixture.write_zip(&v1_conflict_zip);
    let conflict_err =
        import_gmhs_zip(&mut conn, &layout, &renderer, &v1_conflict_zip, now_v1 + 2_000)
            .unwrap_err();
    assert!(
        matches!(conflict_err, QBankImportError::EditionConflict(_)),
        "expected EditionConflict, got {conflict_err:?}"
    );

    // 3. Upgrade to catalogVersion = 3, then reject never-seen catalogVersion = 2 as EditionDowngrade
    let v3_zip = tmp.path().join("gmhs_v3.zip");
    let mut v3_fixture = GmhsSyntheticFixture::new();
    v3_fixture.set_edition(3);
    v3_fixture.set_question_stem("LAB-Q1", "Edition 3 stem");
    v3_fixture.write_zip(&v3_zip);
    let v3_summary =
        import_gmhs_zip(&mut conn, &layout, &renderer, &v3_zip, now_v1 + 3_000).unwrap();
    assert!(!v3_summary.replay);
    assert_eq!(v3_summary.catalog_version, 3);

    let v2_downgrade_zip = tmp.path().join("gmhs_v2_downgrade.zip");
    let mut v2_fixture = GmhsSyntheticFixture::new();
    v2_fixture.set_edition(2);
    v2_fixture.set_question_stem("LAB-Q1", "Out-of-order v2 stem");
    v2_fixture.write_zip(&v2_downgrade_zip);
    let downgrade_err = import_gmhs_zip(
        &mut conn,
        &layout,
        &renderer,
        &v2_downgrade_zip,
        now_v1 + 4_000,
    )
    .unwrap_err();
    assert!(
        matches!(
            downgrade_err,
            QBankImportError::EditionDowngrade {
                latest: 3,
                candidate: 2
            }
        ),
        "expected EditionDowngrade(latest: 3, candidate: 2), got {downgrade_err:?}"
    );

    // 4. Exact replay of already-published v1 after v3 remains valid idempotent replay,
    // while a fresh DB with v2 rejects an unseen v1 as EditionDowngrade.
    let v1_late_replay =
        import_gmhs_zip(&mut conn, &layout, &renderer, &v1_zip, now_v1 + 5_000).unwrap();
    assert!(v1_late_replay.replay);
    assert_eq!(v1_late_replay.release_id, first.release_id);

    let fresh_tmp = tempfile::tempdir().unwrap();
    let fresh_layout = resolve_windows_data_root(fresh_tmp.path()).unwrap();
    let mut fresh_conn = open_database(
        &fresh_layout.db_dir.join("anesthesia.sqlite"),
        &fresh_layout.backups_dir,
    )
    .unwrap();
    import_gmhs_zip(&mut fresh_conn, &fresh_layout, &renderer, &v2_downgrade_zip, now_v1)
        .unwrap();
    let fresh_downgrade =
        import_gmhs_zip(&mut fresh_conn, &fresh_layout, &renderer, &v1_zip, now_v1 + 1_000)
            .unwrap_err();
    assert!(
        matches!(
            fresh_downgrade,
            QBankImportError::EditionDowngrade {
                latest: 2,
                candidate: 1
            }
        ),
        "expected EditionDowngrade(latest: 2, candidate: 1), got {fresh_downgrade:?}"
    );

    verify_database_integrity(&conn).unwrap();
    verify_database_integrity(&fresh_conn).unwrap();
}

#[test]
fn imports_v2_update_resets_srs_due_updates_fts_and_keeps_v1_immutable() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    let v1_zip = tmp.path().join("gmhs_v1.zip");
    let mut v1_fixture = GmhsSyntheticFixture::new();
    v1_fixture.write_zip(&v1_zip);

    let now_v1 = 1_893_456_000_000i64;
    let s1 = import_gmhs_zip(&mut conn, &layout, &renderer, &v1_zip, now_v1).unwrap();
    assert_eq!(s1.new_count, 5);

    let (q1_id, rev1_id, old_q1_stem): (i64, i64, String) = conn
        .query_row(
            "SELECT q.id, h.active_revision_id, qr.stem
             FROM questions AS q
             JOIN question_heads AS h ON h.question_id = q.id
             JOIN question_revisions AS qr ON qr.id = h.active_revision_id
             WHERE q.external_id = 'LAB-Q1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();

    let (q2_id, q2_rev1_id): (i64, i64) = conn
        .query_row(
            "SELECT q.id, h.active_revision_id
             FROM questions AS q
             JOIN question_heads AS h ON h.question_id = q.id
             WHERE q.external_id = 'LAB-Q2'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();

    let future_due = now_v1 + 86_400_000;
    conn.execute(
        "INSERT INTO srs_cards (
            card_id, card_kind, question_id, flashcard_id, pinned_revision_id,
            state, stability, difficulty, due_epoch_ms, last_review_epoch_ms,
            reps, lapses, is_suspended, created_ms, updated_ms
        ) VALUES (
            'qbank:gmhs:LAB-CATALOG:LAB-Q1', 'qbank', ?1, NULL, ?2,
            'review', 6.5, 4.2, ?3, ?4, 2, 0, 0, ?4, ?4
        )",
        rusqlite::params![q1_id, rev1_id, future_due, now_v1],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO srs_cards (
            card_id, card_kind, question_id, flashcard_id, pinned_revision_id,
            state, stability, difficulty, due_epoch_ms, last_review_epoch_ms,
            reps, lapses, is_suspended, created_ms, updated_ms
        ) VALUES (
            'qbank:gmhs:LAB-CATALOG:LAB-Q2', 'qbank', ?1, NULL, ?2,
            'review', 4.0, 5.0, ?3, ?4, 1, 0, 0, ?4, ?4
        )",
        rusqlite::params![q2_id, q2_rev1_id, future_due, now_v1],
    )
    .unwrap();

    // Import v2 updating only LAB-Q1 stem
    let v2_zip = tmp.path().join("gmhs_v2.zip");
    let mut v2_fixture = GmhsSyntheticFixture::new();
    v2_fixture.set_edition(2);
    let updated_stem = "Cập nhật gây mê đường thở đặc biệt";
    v2_fixture.set_question_stem("LAB-Q1", updated_stem);
    v2_fixture.write_zip(&v2_zip);

    let now_v2 = now_v1 + 60_000;
    let s2 = import_gmhs_zip(&mut conn, &layout, &renderer, &v2_zip, now_v2).unwrap();
    assert!(!s2.replay);
    assert_eq!(s2.catalog_version, 2);
    assert_eq!(s2.new_count, 0);
    assert_eq!(s2.changed_count, 1);
    assert_eq!(s2.unchanged_count, 4);
    assert_eq!(s2.srs_cards_reset, 1);

    let (active_rev_id, upstream_rev_id): (i64, i64) = conn
        .query_row(
            "SELECT active_revision_id, upstream_revision_id
             FROM question_heads WHERE question_id = ?1",
            [q1_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_ne!(active_rev_id, rev1_id);
    assert_eq!(active_rev_id, upstream_rev_id);

    let (rev2_num, rev2_kind, rev2_pred, rev2_stem): (i64, String, Option<i64>, String) = conn
        .query_row(
            "SELECT revision_number, origin_kind, predecessor_id, stem
             FROM question_revisions WHERE id = ?1",
            [active_rev_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert_eq!(rev2_num, 2);
    assert_eq!(rev2_kind, "source_update");
    assert_eq!(rev2_pred, Some(rev1_id));
    assert_eq!(rev2_stem, updated_stem);

    // Original v1 revision remains completely immutable
    let rev1_stem_after: String = conn
        .query_row(
            "SELECT stem FROM question_revisions WHERE id = ?1",
            [rev1_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(rev1_stem_after, old_q1_stem);

    // SRS card for LAB-Q1 is reset to due_epoch_ms = now_v2 and pinned to rev2
    let (q1_due, q1_pinned, q1_updated, q1_stability): (i64, Option<i64>, i64, f64) = conn
        .query_row(
            "SELECT due_epoch_ms, pinned_revision_id, updated_ms, stability
             FROM srs_cards WHERE card_id = 'qbank:gmhs:LAB-CATALOG:LAB-Q1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert_eq!(q1_due, now_v2);
    assert_eq!(q1_pinned, Some(active_rev_id));
    assert_eq!(q1_updated, now_v2);
    assert!((q1_stability - 6.5).abs() < f64::EPSILON);

    // SRS card for unchanged LAB-Q2 keeps its future due_epoch_ms and v1 pin
    let (q2_due, q2_pinned): (i64, Option<i64>) = conn
        .query_row(
            "SELECT due_epoch_ms, pinned_revision_id
             FROM srs_cards WHERE card_id = 'qbank:gmhs:LAB-CATALOG:LAB-Q2'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(q2_due, future_due);
    assert_eq!(q2_pinned, Some(q2_rev1_id));

    // FTS5 reflects updated text (both unaccented and Vietnamese diacritics)
    let fts_folded =
        fts::search_fts(&conn, "duong tho dac biet", Some("qbank_question"), 10).unwrap();
    assert!(
        fts_folded
            .iter()
            .any(|h| h.entity_id == q1_id.to_string()),
        "updated LAB-Q1 must be searchable via unaccented FTS5"
    );
    let fts_nfc =
        fts::search_fts(&conn, "đường thở đặc biệt", Some("qbank_question"), 10).unwrap();
    assert!(
        fts_nfc.iter().any(|h| h.entity_id == q1_id.to_string()),
        "updated LAB-Q1 must be searchable via accented FTS5"
    );
    let fts_old_phrase =
        fts::search_fts(&conn, "mo hinh", Some("qbank_question"), 10).unwrap();
    assert_eq!(fts_old_phrase.len(), 4);
    assert!(
        !fts_old_phrase
            .iter()
            .any(|h| h.entity_id == q1_id.to_string()),
        "updated LAB-Q1 must no longer match its overwritten v1 stem in FTS5"
    );

    let case_rev_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM clinical_case_revisions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(case_rev_count, 1, "unchanged clinical case must reuse existing revision");

    let stats = query_qbank_stats(&conn).unwrap();
    assert_eq!(
        stats,
        QBankStats {
            source_count: 1,
            release_count: 2,
            module_count: 2,
            lesson_count: 2,
            question_count: 5,
            case_count: 1,
            svg_asset_count: 2,
        }
    );
    verify_database_integrity(&conn).unwrap();
}

#[test]
fn rolls_back_atomically_on_injected_failure_before_commit() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    let zip_path = tmp.path().join("gmhs_v1.zip");
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&zip_path);

    let verified = read_and_verify_gmhs_zip(&zip_path, &renderer).unwrap();
    let err = import_verified_archive_with_hook(
        &mut conn,
        &layout,
        &verified,
        1_893_456_000_000,
        |tx_conn| {
            let pending_releases: i64 =
                tx_conn.query_row("SELECT COUNT(*) FROM qbank_releases", [], |r| r.get(0))?;
            assert_eq!(pending_releases, 1);
            Err(QBankImportError::Io(io::Error::other(
                "injected failure before commit",
            )))
        },
    )
    .unwrap_err();
    assert!(matches!(err, QBankImportError::Io(_)));

    for (table, expected) in [
        ("qbank_sources", 0i64),
        ("qbank_releases", 0),
        ("questions", 0),
        ("question_revisions", 0),
        ("question_heads", 0),
        ("import_runs", 0),
    ] {
        let count: i64 = conn
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, expected, "table {table} must remain empty after rollback");
    }

    let fts_hits = fts::search_fts(&conn, "mo hinh", None, 10).unwrap();
    assert!(fts_hits.is_empty(), "search_fts must roll back cleanly");

    let stats = query_qbank_stats(&conn).unwrap();
    assert_eq!(
        stats,
        QBankStats {
            source_count: 0,
            release_count: 0,
            module_count: 0,
            lesson_count: 0,
            question_count: 0,
            case_count: 0,
            svg_asset_count: 0,
        }
    );
    verify_database_integrity(&conn).unwrap();
}

#[test]
fn unchanged_question_with_diverged_head_does_not_reset_srs_cards() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    // 1. Import v1
    let v1_zip = tmp.path().join("gmhs_v1.zip");
    let mut v1_fixture = GmhsSyntheticFixture::new();
    v1_fixture.write_zip(&v1_zip);
    let now_v1 = 1_893_456_000_000i64;
    import_gmhs_zip(&mut conn, &layout, &renderer, &v1_zip, now_v1).unwrap();

    let (q1_id, q1_rev1_id): (i64, i64) = conn
        .query_row(
            "SELECT q.id, h.active_revision_id
             FROM questions AS q
             JOIN question_heads AS h ON h.question_id = q.id
             WHERE q.external_id = 'LAB-Q1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();

    // 2. Import v2 changing LAB-Q1 -> creates rev2 and moves head to rev2
    let v2_zip = tmp.path().join("gmhs_v2.zip");
    let mut v2_fixture = GmhsSyntheticFixture::new();
    v2_fixture.set_edition(2);
    let q1_v2_stem = "LAB-Q1 bản v2 chuẩn";
    v2_fixture.set_question_stem("LAB-Q1", q1_v2_stem);
    v2_fixture.write_zip(&v2_zip);
    let now_v2 = now_v1 + 60_000;
    import_gmhs_zip(&mut conn, &layout, &renderer, &v2_zip, now_v2).unwrap();

    let q1_rev2_id: i64 = conn
        .query_row(
            "SELECT upstream_revision_id FROM question_heads WHERE question_id = ?1",
            [q1_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_ne!(q1_rev1_id, q1_rev2_id);

    // Pin active_revision_id back to rev1 while upstream_revision_id stays rev2,
    // and attach an SRS card pinned to rev1 with a future due date.
    conn.execute(
        "UPDATE question_heads SET active_revision_id = ?1 WHERE question_id = ?2",
        rusqlite::params![q1_rev1_id, q1_id],
    )
    .unwrap();
    let future_due = now_v2 + 86_400_000;
    conn.execute(
        "INSERT INTO srs_cards (
            card_id, card_kind, question_id, flashcard_id, pinned_revision_id,
            state, stability, difficulty, due_epoch_ms, last_review_epoch_ms,
            reps, lapses, is_suspended, created_ms, updated_ms
        ) VALUES (
            'qbank:gmhs:LAB-CATALOG:LAB-Q1', 'qbank', ?1, NULL, ?2,
            'review', 7.0, 4.0, ?3, ?4, 3, 0, 0, ?4, ?4
        )",
        rusqlite::params![q1_id, q1_rev1_id, future_due, now_v2],
    )
    .unwrap();

    // 3. Import v3 changing only LAB-Q2 (LAB-Q1 matches upstream rev2 unchanged!)
    let v3_zip = tmp.path().join("gmhs_v3.zip");
    let mut v3_fixture = GmhsSyntheticFixture::new();
    v3_fixture.set_edition(3);
    v3_fixture.set_question_stem("LAB-Q1", q1_v2_stem);
    v3_fixture.set_question_stem("LAB-Q2", "LAB-Q2 bản v3 thay đổi");
    v3_fixture.write_zip(&v3_zip);

    let now_v3 = now_v2 + 60_000;
    let s3 = import_gmhs_zip(&mut conn, &layout, &renderer, &v3_zip, now_v3).unwrap();
    assert!(!s3.replay);
    assert_eq!(s3.changed_count, 1);
    assert_eq!(s3.unchanged_count, 4);
    assert_eq!(
        s3.srs_cards_reset, 0,
        "unchanged question must not reset srs_cards even if active_revision_id != upstream_revision_id"
    );

    let (active_after, upstream_after): (i64, i64) = conn
        .query_row(
            "SELECT active_revision_id, upstream_revision_id
             FROM question_heads WHERE question_id = ?1",
            [q1_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(active_after, q1_rev1_id);
    assert_eq!(upstream_after, q1_rev2_id);

    let (due_after, pinned_after): (i64, Option<i64>) = conn
        .query_row(
            "SELECT due_epoch_ms, pinned_revision_id
             FROM srs_cards WHERE card_id = 'qbank:gmhs:LAB-CATALOG:LAB-Q1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(due_after, future_due);
    assert_eq!(pinned_after, Some(q1_rev1_id));
}

#[test]
fn multi_source_qbank_stats_deduplicates_shared_13_modules_and_98_lessons() {
    use serde_json::{Value, json};

    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();

    // Dựng taxonomy chuẩn gồm 13 học phần và 98 bài giảng dùng chung giữa 2 catalog.
    let modules: Vec<Value> = (1..=13)
        .map(|m| {
            let tag = common::gmhs_fixture::sha256_text(&format!("mod-{m}"));
            json!({
                "id": format!("GMHS-M{m:02}"),
                "code": m,
                "name": format!("Học phần GMHS {m:02} · {}", &tag[..8]),
                "isSystemSeed": true,
                "orderIndex": m,
                "createdAt": format!("2026-01-{m:02}T00:00:00Z"),
                "updatedAt": format!("2026-01-{m:02}T00:00:00Z"),
                "deletedAt": null
            })
        })
        .collect();

    let mut lessons: Vec<Value> = Vec::with_capacity(98);
    let mut per_mod_order = [0usize; 13];
    for idx in 1..=98 {
        let mod_idx = (idx - 1) % 13;
        per_mod_order[mod_idx] += 1;
        let m = mod_idx + 1;
        let ord = per_mod_order[mod_idx];
        let tag = common::gmhs_fixture::sha256_text(&format!("les-{idx}"));
        lessons.push(json!({
            "id": format!("GMHS-L{idx:03}"),
            "moduleId": format!("GMHS-M{m:02}"),
            "name": format!("Bài giảng chuyên đề {idx:03} · {}", &tag[..12]),
            "orderIndex": ord,
            "createdAt": format!("2026-02-{:02}T{:02}:{:02}:00Z", (idx % 28) + 1, idx % 24, (idx * 7) % 60),
            "updatedAt": format!("2026-03-{:02}T{:02}:{:02}:00Z", (idx % 28) + 1, (idx * 3) % 24, (idx * 11) % 60),
            "deletedAt": null
        }));
    }

    // Catalog 1: Gói gốc với 13 modules / 98 lessons và 5 câu hỏi.
    let base_zip = tmp.path().join("gmhs_base.zip");
    let mut base_fixture = GmhsSyntheticFixture::new();
    base_fixture.taxonomy["modules"] = Value::Array(modules.clone());
    base_fixture.taxonomy["lessons"] = Value::Array(lessons.clone());
    for (i, qid) in ["LAB-Q1", "LAB-Q2", "LAB-Q3", "LAB-Q4", "LAB-Q5"]
        .into_iter()
        .enumerate()
    {
        let q = base_fixture.question_mut(qid);
        let m = (i % 13) + 1;
        q.insert("moduleId".to_string(), json!(format!("GMHS-M{m:02}")));
        q.insert("lessonId".to_string(), json!(format!("GMHS-L{:03}", i + 1)));
    }
    base_fixture.write_zip(&base_zip);

    // Catalog 2: Gói mở rộng gmhs-expansion-2026 dùng chung nguyên văn 13 modules / 98 lessons, thêm 2 câu mới.
    let exp_zip = tmp.path().join("gmhs_expansion_2026.zip");
    let mut exp_fixture = GmhsSyntheticFixture::new();
    exp_fixture.manifest["catalogId"] = json!("gmhs-expansion-2026");
    exp_fixture.taxonomy["modules"] = Value::Array(modules);
    exp_fixture.taxonomy["lessons"] = Value::Array(lessons);
    exp_fixture.case_registry["cases"] = json!({});
    exp_fixture.case_registry["items"] = json!({});
    exp_fixture.media_manifest["assets"] = json!([]);
    exp_fixture.media_manifest["bindings"] = json!([]);
    exp_fixture.media_manifest["v12FallbackMap"] = json!({});
    exp_fixture.media_bytes_by_path.clear();
    exp_fixture.revisions_index["entries"] = json!([]);

    let template_q = base_fixture.sync_bundle["payload"]["questions"][1].clone();
    let mut q_exp1 = template_q.clone();
    q_exp1["id"] = json!("EXP-2026-Q1");
    q_exp1["moduleId"] = json!("GMHS-M04");
    q_exp1["lessonId"] = json!("GMHS-L004");
    q_exp1["stem"] = json!("Bệnh nhân dùng rivaroxaban trước gây tê tủy sống theo ASRA 2025. Thời gian ngưng tối thiểu?");
    q_exp1["keyInfoPhrases"] = json!(["rivaroxaban", "ASRA 2025"]);

    let mut q_exp2 = template_q;
    q_exp2["id"] = json!("EXP-2026-Q2");
    q_exp2["moduleId"] = json!("GMHS-M07");
    q_exp2["lessonId"] = json!("GMHS-L007");
    q_exp2["stem"] = json!("Theo ASA 2023, ngưỡng TOF ratio tại cơ khép ngón cái trước khi rút nội khí quản là bao nhiêu?");
    q_exp2["keyInfoPhrases"] = json!(["ASA 2023", "TOF ratio"]);

    exp_fixture.sync_bundle["payload"]["questions"] = Value::Array(vec![q_exp1, q_exp2]);
    exp_fixture.write_zip(&exp_zip);

    let now = 1_893_456_000_000i64;
    let s_base = import_gmhs_zip(&mut conn, &layout, &renderer, &base_zip, now).unwrap();
    assert_eq!(s_base.new_count, 5);

    let s_exp = import_gmhs_zip(&mut conn, &layout, &renderer, &exp_zip, now + 1_000).unwrap();
    assert_eq!(s_exp.catalog_id, "gmhs-expansion-2026");
    assert_eq!(s_exp.new_count, 2);

    let stats = query_qbank_stats(&conn).unwrap();
    assert_eq!(
        stats,
        QBankStats {
            source_count: 2,
            release_count: 2,
            module_count: 13,
            lesson_count: 98,
            question_count: 7,
            case_count: 1,
            svg_asset_count: 2,
        }
    );

    // Nâng cấp catalog mở rộng lên catalogVersion = 2 thêm câu thứ 3: release_count tăng lên 3,
    // nhưng module_count và lesson_count vẫn giữ đúng 13 và 98.
    let exp_v2_zip = tmp.path().join("gmhs_expansion_2026_v2.zip");
    exp_fixture.set_edition(2);
    let mut q_exp3 = base_fixture.sync_bundle["payload"]["questions"][1].clone();
    q_exp3["id"] = json!("EXP-2026-Q3");
    q_exp3["moduleId"] = json!("GMHS-M13");
    q_exp3["lessonId"] = json!("GMHS-L091");
    q_exp3["stem"] = json!("Theo DAS 2025, số lần thử đặt nội khí quản tối đa ở Kế hoạch A là bao nhiêu?");
    q_exp3["keyInfoPhrases"] = json!(["DAS 2025", "Kế hoạch A"]);
    exp_fixture.sync_bundle["payload"]["questions"]
        .as_array_mut()
        .unwrap()
        .push(q_exp3);
    exp_fixture.write_zip(&exp_v2_zip);

    let s_exp_v2 = import_gmhs_zip(&mut conn, &layout, &renderer, &exp_v2_zip, now + 2_000).unwrap();
    assert_eq!(s_exp_v2.catalog_version, 2);
    assert_eq!(s_exp_v2.new_count, 1);
    assert_eq!(s_exp_v2.unchanged_count, 2);

    let stats_v2 = query_qbank_stats(&conn).unwrap();
    assert_eq!(
        stats_v2,
        QBankStats {
            source_count: 2,
            release_count: 3,
            module_count: 13,
            lesson_count: 98,
            question_count: 8,
            case_count: 1,
            svg_asset_count: 2,
        }
    );
    verify_database_integrity(&conn).unwrap();
}
