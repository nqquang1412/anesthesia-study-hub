mod common;

use ash_core::db::{fts, open_database, verify_database_integrity};
use ash_core::knowledge::KnowledgeIndex;
use ash_core::qbank::builtin::{BuiltinQbank, BuiltinStatus};
use ash_core::qbank::{
    CreateStudySessionInput, QBankImportError, create_study_session, import_gmhs_zip,
    query_qbank_stats, submit_tutor_item,
};
use ash_core::svg::AshSvgRenderer;
use ash_storage::resolve_windows_data_root;
use common::gmhs_fixture::{GmhsSyntheticFixture, sha256_bytes};

const NOW: i64 = 1_893_456_000_000;

fn verified(bytes: &[u8], renderer: &AshSvgRenderer) -> BuiltinQbank {
    BuiltinQbank::verify(bytes, bytes.len(), &sha256_bytes(bytes), 5, renderer).unwrap()
}

#[test]
fn pins_precede_strict_parser_and_actual_count_is_verified() {
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    let bytes = GmhsSyntheticFixture::new().build_zip_bytes();
    let sha = sha256_bytes(&bytes);
    for (len, digest) in [(bytes.len() - 1, sha.as_str()), (bytes.len(), "wrong")] {
        assert!(matches!(
            BuiltinQbank::verify(&bytes, len, digest, 5, &renderer),
            Err(QBankImportError::InvalidArchive("builtin_pin"))
        ));
    }
    assert!(matches!(
        BuiltinQbank::verify(&bytes, bytes.len(), &sha, 6, &renderer),
        Err(QBankImportError::InvalidPayload("builtin_count"))
    ));
    let broken = vec![0u8; 80];
    assert!(matches!(
        BuiltinQbank::verify(&broken, broken.len(), &sha256_bytes(&broken), 5, &renderer),
        Err(QBankImportError::InvalidArchive("invalid_zip"))
    ));
}

#[test]
fn discovery_is_read_only_then_install_preserves_attempt_and_fsrs_on_retry() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&path, &layout.backups_dir).unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    let bytes = GmhsSyntheticFixture::new().build_zip_bytes();
    let bank = verified(&bytes, &renderer);
    let catalog = bank.catalog();
    let before = conn.total_changes();
    assert_eq!(catalog.status(&conn).unwrap(), BuiltinStatus::Available);
    assert_eq!(conn.total_changes(), before);
    assert_eq!(std::fs::read_dir(&layout.media_svg_dir).unwrap().count(), 0);
    let result = bank.install(&mut conn, &layout, NOW).unwrap();
    assert_eq!(
        (
            result.new_count,
            result.svg_asset_count,
            result.srs_cards_reset
        ),
        (5, 2, 0)
    );
    assert_eq!(
        fts::search_fts(&conn, "mô hình", Some("qbank_question"), 10)
            .unwrap()
            .len(),
        5
    );
    let index = KnowledgeIndex::rebuild_from_db(&conn).unwrap();
    let input: CreateStudySessionInput =
        serde_json::from_str(r#"{"mode":"tutor","shuffle":false}"#).unwrap();
    let session = create_study_session(&mut conn, input, &index, NOW + 1).unwrap();
    submit_tutor_item(&mut conn, &session.session.id, 1, 2, 2000, &index, NOW + 2).unwrap();
    drop(conn);
    let mut conn = open_database(&path, &layout.backups_dir).unwrap();
    let before = conn.total_changes();
    assert_eq!(catalog.status(&conn).unwrap(), BuiltinStatus::Installed);
    assert!(matches!(
        bank.install(&mut conn, &layout, NOW + 3),
        Err(QBankImportError::AlreadyInstalled)
    ));
    assert_eq!(
        conn.total_changes(),
        before,
        "no updates, no replay log, no resets"
    );
    for table in [
        "answer_attempts",
        "srs_cards",
        "srs_review_logs",
        "qbank_releases",
    ] {
        let n: i64 = conn
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1);
    }
    verify_database_integrity(&conn).unwrap();
}

#[test]
fn stale_preview_cannot_replace_a_manual_import_of_any_edition() {
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    let mut fixture = GmhsSyntheticFixture::new();
    fixture.set_edition(2);
    let bank = verified(&fixture.build_zip_bytes(), &renderer);
    let catalog = bank.catalog();
    for version in [1, 2, 3] {
        let tmp = tempfile::tempdir().unwrap();
        let layout = resolve_windows_data_root(tmp.path()).unwrap();
        let mut conn = open_database(
            &layout.db_dir.join("anesthesia.sqlite"),
            &layout.backups_dir,
        )
        .unwrap();
        assert_eq!(catalog.status(&conn).unwrap(), BuiltinStatus::Available);
        let path = tmp.path().join("manual.zip");
        let mut other = GmhsSyntheticFixture::new();
        other.set_edition(version);
        other.set_question_stem("LAB-Q1", "A different edition");
        other.write_zip(&path);
        import_gmhs_zip(&mut conn, &layout, &renderer, &path, NOW).unwrap();
        let before = conn.total_changes();
        assert_eq!(catalog.status(&conn).unwrap(), BuiltinStatus::Conflict);
        assert!(matches!(
            bank.install(&mut conn, &layout, NOW + 1),
            Err(QBankImportError::EditionConflict(_))
        ));
        assert_eq!(conn.total_changes(), before);
        assert_eq!(query_qbank_stats(&conn).unwrap().release_count, 1);
    }
}

#[test]
fn insert_failure_leaves_database_empty_and_retryable() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let mut conn = open_database(
        &layout.db_dir.join("anesthesia.sqlite"),
        &layout.backups_dir,
    )
    .unwrap();
    let renderer = AshSvgRenderer::new_with_bundled_arimo().unwrap();
    let bank = verified(&GmhsSyntheticFixture::new().build_zip_bytes(), &renderer);
    conn.execute_batch("CREATE TEMP TRIGGER fail_after_source BEFORE INSERT ON questions BEGIN SELECT RAISE(ABORT,'rollback'); END;").unwrap();
    assert!(matches!(
        bank.install(&mut conn, &layout, NOW),
        Err(QBankImportError::Db(_))
    ));
    assert_eq!(query_qbank_stats(&conn).unwrap().source_count, 0);
    assert_eq!(
        bank.catalog().status(&conn).unwrap(),
        BuiltinStatus::Available
    );
    conn.execute_batch("DROP TRIGGER fail_after_source;")
        .unwrap();
    assert_eq!(
        bank.install(&mut conn, &layout, NOW + 1).unwrap().new_count,
        5
    );
}
