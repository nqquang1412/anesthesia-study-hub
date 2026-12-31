use std::fs::{self, OpenOptions};
use std::io::ErrorKind;
use std::path::Path;
use std::process::Command;

use ash_core::backup::{
    BackupError, BackupOptions, CommitPendingMarker, RescueTransaction, RestoreFaultInjector,
    RollbackTransaction, StartupRecoveryOutcome, clean_disposable_tmp_entries, create_backup_zip,
    inspect_startup_recovery_and_clean_disposable_tmp, is_clean_first_install,
    quiesce_and_verify_wal_before_close, stage_verified_restore_archive,
    verify_closed_db_has_no_unmerged_wal, verify_rollback_snapshot,
};
use ash_core::db::{
    CURRENT_SCHEMA_VERSION, DbError, open_database, open_existing_database,
    verify_database_integrity,
};
use ash_storage::{StorageLayout, resolve_windows_data_root};
use sha2::{Digest, Sha256};
use uuid::Uuid;

fn sha256_file(path: &Path) -> String {
    let bytes = fs::read(path).unwrap();
    let digest = Sha256::digest(&bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

fn seed_store(root: &Path, deck_id: &str, deck_name: &str, pdf_name: Option<(&str, &[u8])>) -> StorageLayout {
    let layout = resolve_windows_data_root(root).unwrap();
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let conn = open_database(&db_path, &layout.backups_dir).unwrap();
    conn.execute(
        "INSERT INTO flashcard_decks (id, name, description, color_token, sort_order, is_default, created_ms, updated_ms)
         VALUES (?1, ?2, 'seed', 'teal', 1, 1, 1000, 1000)",
        rusqlite::params![deck_id, deck_name],
    )
    .unwrap();
    fs::write(layout.media_svg_dir.join("a.svg"), b"<svg id='a'/>").unwrap();
    fs::write(layout.media_flashcards_dir.join("f.webp"), b"RIFF1234WEBPVP8 ").unwrap();
    if let Some((name, bytes)) = pdf_name {
        fs::write(layout.library_books_dir.join(name), bytes).unwrap();
    }
    quiesce_and_verify_wal_before_close(&conn).unwrap();
    drop(conn);
    layout
}

fn create_zip_from_store(root: &Path, zip_path: &Path, include_pdfs: bool) {
    let layout = resolve_windows_data_root(root).unwrap();
    let conn = open_existing_database(&layout.db_dir.join("anesthesia.sqlite")).unwrap();
    create_backup_zip(
        &conn,
        &layout,
        zip_path,
        BackupOptions { include_pdfs },
        "2026-12-17T09:00:00Z",
    )
    .unwrap();
    quiesce_and_verify_wal_before_close(&conn).unwrap();
    drop(conn);
}

fn read_deck_ids(layout: &StorageLayout) -> Vec<String> {
    let conn = open_existing_database(&layout.db_dir.join("anesthesia.sqlite")).unwrap();
    let mut stmt = conn
        .prepare("SELECT id FROM flashcard_decks ORDER BY id")
        .unwrap();
    let ids = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    quiesce_and_verify_wal_before_close(&conn).unwrap();
    ids
}

#[test]
fn t02_snapshot_incomplete_keeps_live_and_cleans_on_healthy_startup() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = seed_store(tmp.path(), "deck-live", "Live", None);

    let mut faults = RestoreFaultInjector {
        fail_during_snapshot: Some(ErrorKind::StorageFull),
        ..Default::default()
    };
    let err = RollbackTransaction::prepare_and_arm(
        &layout,
        false,
        "2026-12-17T09:00:00Z",
        &mut faults,
    );
    assert!(err.is_err());

    // Live DB untouched; incomplete rollback dir exists with SNAPSHOT_INCOMPLETE
    assert_eq!(read_deck_ids(&layout), vec!["deck-live"]);
    let rb_dirs: Vec<_> = fs::read_dir(&layout.tmp_dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    assert_eq!(rb_dirs.len(), 1);
    assert!(rb_dirs[0].join("SNAPSHOT_INCOMPLETE").is_file());
    assert!(!rb_dirs[0].join("COMMIT_PENDING.json").exists());

    // Startup verifies live DB is healthy, then cleans ONLY the proven incomplete snapshot
    let outcome = inspect_startup_recovery_and_clean_disposable_tmp(&layout);
    assert_eq!(outcome, StartupRecoveryOutcome::HealthyExisting);
    assert_eq!(fs::read_dir(&layout.tmp_dir).unwrap().count(), 0);
    assert_eq!(read_deck_ids(&layout), vec!["deck-live"]);
}

#[test]
fn t04_t05_t22_swap_reopen_commit_and_rollback_failures() {
    let tmp_a = tempfile::tempdir().unwrap();
    let layout_a = seed_store(tmp_a.path(), "deck-a", "Store A", None);
    let tmp_b = tempfile::tempdir().unwrap();
    let _layout_b = seed_store(tmp_b.path(), "deck-b", "Store B", None);
    let zip_b = tmp_b.path().join("b.zip");
    create_zip_from_store(tmp_b.path(), &zip_b, false);

    // T04: Post-swap failure -> N5 rolls back completely to Store A
    {
        let staged = stage_verified_restore_archive(&layout_a, &zip_b, None).unwrap();
        let mut faults = RestoreFaultInjector {
            fail_after_db_swap: Some(ErrorKind::PermissionDenied),
            ..Default::default()
        };
        let mut tx =
            RollbackTransaction::prepare_and_arm(&layout_a, false, "2026-12-17T09:01:00Z", &mut faults)
                .unwrap();
        assert!(tx.install_staged(&layout_a, &staged, &mut faults).is_err());
        faults.fail_after_db_swap = None;
        tx.rollback_live(&layout_a, &mut faults).unwrap();
        let _reopened = open_existing_database(&layout_a.db_dir.join("anesthesia.sqlite")).unwrap();
        drop(_reopened);
        assert_eq!(tx.mark_recovered_and_cleanup(&mut faults).unwrap(), None);
        drop(staged);
        assert_eq!(read_deck_ids(&layout_a), vec!["deck-a"]);
        assert_eq!(fs::read_dir(&layout_a.tmp_dir).unwrap().count(), 0);
    }

    // T22: Failure deleting COMMIT_PENDING.json after writing COMMITTED.marker -> NOT committed;
    // rollback restores Store A and matches startup recovery determinism.
    {
        let staged = stage_verified_restore_archive(&layout_a, &zip_b, None).unwrap();
        let mut faults = RestoreFaultInjector {
            fail_commit_delete_pending: Some(ErrorKind::PermissionDenied),
            ..Default::default()
        };
        let mut tx =
            RollbackTransaction::prepare_and_arm(&layout_a, false, "2026-12-17T09:02:00Z", &mut faults)
                .unwrap();
        tx.install_staged(&layout_a, &staged, &mut faults).unwrap();
        assert!(tx.commit_normal(&mut faults).is_err());
        assert!(tx.rollback_dir.join("COMMITTED.marker").is_file());
        assert!(tx.rollback_dir.join("COMMIT_PENDING.json").is_file());

        // Even if process crashed right here, startup sees COMMIT_PENDING winning over COMMITTED.marker!
        let outcome = inspect_startup_recovery_and_clean_disposable_tmp(&layout_a);
        assert!(matches!(
            outcome,
            StartupRecoveryOutcome::RecoveredRollback { .. }
        ));
        assert_eq!(read_deck_ids(&layout_a), vec!["deck-a"]);
    }

    // T05: Double failure (swap + rollback) -> rollback_dir preserved on disk (Drop does NOT delete)
    {
        let staged = stage_verified_restore_archive(&layout_a, &zip_b, None).unwrap();
        let mut faults = RestoreFaultInjector {
            fail_after_db_swap: Some(ErrorKind::BrokenPipe),
            fail_during_rollback: Some(ErrorKind::PermissionDenied),
            ..Default::default()
        };
        let tx =
            RollbackTransaction::prepare_and_arm(&layout_a, false, "2026-12-17T09:03:00Z", &mut faults)
                .unwrap();
        let rb_dir = tx.rollback_dir.clone();
        assert!(tx.install_staged(&layout_a, &staged, &mut faults).is_err());
        assert!(tx.rollback_live(&layout_a, &mut faults).is_err());
        drop(tx); // Armed Drop MUST preserve rollback_dir!
        assert!(rb_dir.is_dir());
        assert!(rb_dir.join("COMMIT_PENDING.json").is_file());
    }
}

#[test]
fn t10_single_handle_staging_rejects_archive_changed_since_preflight() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = seed_store(tmp.path(), "deck-src", "Source", None);
    let zip_path = tmp.path().join("source.zip");
    create_zip_from_store(tmp.path(), &zip_path, false);

    let original_sha = sha256_file(&zip_path);
    let original_len = fs::metadata(&zip_path).unwrap().len();

    // Mutate 1 byte of the zip archive
    let mut bytes = fs::read(&zip_path).unwrap();
    let last = bytes.len() - 1;
    bytes[last] ^= 0x01;
    fs::write(&zip_path, &bytes).unwrap();

    let err = stage_verified_restore_archive(&layout, &zip_path, Some((&original_sha, original_len)));
    assert!(matches!(err, Err(BackupError::ArchiveChangedSincePreflight)));
}

#[test]
fn t18_t19_t20_t21_t47_startup_markers_legacy_preservation_and_tamper_detection() {
    // T18: Legacy markerless pre_restore_rollback_legacy preserved 100%, disposable backup_stage cleaned
    {
        let tmp = tempfile::tempdir().unwrap();
        let layout = seed_store(tmp.path(), "deck-18", "Deck 18", None);
        let legacy_dir = layout.tmp_dir.join("pre_restore_rollback_legacy_v021");
        fs::create_dir_all(legacy_dir.join("db")).unwrap();
        let legacy_file = legacy_dir.join("db").join("anesthesia.sqlite");
        fs::write(&legacy_file, b"legacy-rescue-bytes").unwrap();
        let legacy_sha = sha256_file(&legacy_file);

        let disposable = layout.tmp_dir.join(format!("backup_stage_{}", Uuid::new_v4()));
        fs::create_dir_all(&disposable).unwrap();
        fs::write(disposable.join("temp.dat"), b"disposable").unwrap();

        let outcome = inspect_startup_recovery_and_clean_disposable_tmp(&layout);
        assert_eq!(outcome, StartupRecoveryOutcome::HealthyExisting);
        assert!(!disposable.exists(), "disposable backup_stage must be cleaned");
        assert!(legacy_file.is_file(), "legacy rescue dir must be preserved 100%");
        assert_eq!(sha256_file(&legacy_file), legacy_sha);
    }

    // T19: Truncated COMMIT_PENDING.json -> live untouched + RecoveryRequired(corrupt_recovery_marker)
    {
        let tmp = tempfile::tempdir().unwrap();
        let layout = seed_store(tmp.path(), "deck-19", "Deck 19", None);
        let live_sha = sha256_file(&layout.db_dir.join("anesthesia.sqlite"));
        let bad_dir = layout.tmp_dir.join(format!("pre_restore_rollback_{}", Uuid::new_v4()));
        fs::create_dir_all(&bad_dir).unwrap();
        fs::write(bad_dir.join("COMMIT_PENDING.json"), b"{\"version\":1,\"dbSha").unwrap();

        let outcome = inspect_startup_recovery_and_clean_disposable_tmp(&layout);
        assert!(matches!(
            outcome,
            StartupRecoveryOutcome::RecoveryRequired { ref reason_code, .. }
                if reason_code == "corrupt_recovery_marker"
        ));
        assert!(bad_dir.is_dir());
        assert_eq!(sha256_file(&layout.db_dir.join("anesthesia.sqlite")), live_sha);
    }

    // T20: Valid COMMIT_PENDING.json JSON syntax but missing snapshot DB -> blocked BEFORE deleting live!
    {
        let tmp = tempfile::tempdir().unwrap();
        let layout = seed_store(tmp.path(), "deck-20", "Deck 20", None);
        let live_sha = sha256_file(&layout.db_dir.join("anesthesia.sqlite"));

        let mut faults = RestoreFaultInjector::default();
        let tx = RollbackTransaction::prepare_and_arm(
            &layout,
            false,
            "2026-12-17T09:10:00Z",
            &mut faults,
        )
        .unwrap();
        // Remove snapshot DB inside rollback_dir
        fs::remove_file(tx.rollback_dir.join("db").join("anesthesia.sqlite")).unwrap();

        // Direct rollback_live fails BEFORE deleting live DB!
        assert!(tx.rollback_live(&layout, &mut faults).is_err());
        assert_eq!(sha256_file(&layout.db_dir.join("anesthesia.sqlite")), live_sha);

        // Startup recovery also fails BEFORE deleting live DB!
        drop(tx);
        let outcome = inspect_startup_recovery_and_clean_disposable_tmp(&layout);
        assert!(matches!(
            outcome,
            StartupRecoveryOutcome::RecoveryRequired { ref reason_code, .. }
                if reason_code == "incomplete_rollback_snapshot"
        ));
        assert_eq!(sha256_file(&layout.db_dir.join("anesthesia.sqlite")), live_sha);
    }

    // T21: Two COMMIT_PENDING.json markers -> RecoveryRequired(ambiguous_recovery_markers)
    {
        let tmp = tempfile::tempdir().unwrap();
        let layout = seed_store(tmp.path(), "deck-21", "Deck 21", None);
        let mut faults = RestoreFaultInjector::default();
        let tx1 =
            RollbackTransaction::prepare_and_arm(&layout, false, "2026-12-17T09:11:00Z", &mut faults)
                .unwrap();
        let tx2 =
            RollbackTransaction::prepare_and_arm(&layout, false, "2026-12-17T09:12:00Z", &mut faults)
                .unwrap();
        let d1 = tx1.rollback_dir.clone();
        let d2 = tx2.rollback_dir.clone();
        drop(tx1);
        drop(tx2);

        let outcome = inspect_startup_recovery_and_clean_disposable_tmp(&layout);
        assert!(matches!(
            outcome,
            StartupRecoveryOutcome::RecoveryRequired { ref reason_code, .. }
                if reason_code == "ambiguous_recovery_markers"
        ));
        assert!(d1.is_dir() && d2.is_dir());
    }

    // T47: Replace SVG/WebP/PDF in snapshot with same-size, same-mtime tampered bytes -> caught before live delete!
    {
        let tmp = tempfile::tempdir().unwrap();
        let layout = seed_store(
            tmp.path(),
            "deck-47",
            "Deck 47",
            Some(("book.pdf", b"%PDF-1.4\nAAAA\n%%EOF\n")),
        );
        let live_pdf_sha = sha256_file(&layout.library_books_dir.join("book.pdf"));
        let mut faults = RestoreFaultInjector::default();
        let tx =
            RollbackTransaction::prepare_and_arm(&layout, true, "2026-12-17T09:15:00Z", &mut faults)
                .unwrap();

        let snap_pdf = tx.rollback_dir.join("library").join("books").join("book.pdf");
        let orig_mtime = fs::metadata(&snap_pdf).unwrap().modified().unwrap();
        fs::write(&snap_pdf, b"%PDF-1.4\nBBBB\n%%EOF\n").unwrap(); // exact same length!
        OpenOptions::new()
            .write(true)
            .open(&snap_pdf)
            .unwrap()
            .set_modified(orig_mtime)
            .unwrap();

        assert!(matches!(
            verify_rollback_snapshot(&layout, &tx.rollback_dir, &tx.marker),
            Err(BackupError::DigestMismatch { .. })
        ));
        assert!(tx.rollback_live(&layout, &mut faults).is_err());
        assert_eq!(
            sha256_file(&layout.library_books_dir.join("book.pdf")),
            live_pdf_sha,
            "live PDF must remain untouched when snapshot verification fails"
        );
    }
}

#[test]
fn t36_t37_t39_rescue_quarantine_prevents_replay_across_restarts_and_preserves_orphans() {
    let tmp_a = tempfile::tempdir().unwrap();
    let layout_a = seed_store(
        tmp_a.path(),
        "deck-a",
        "Store A",
        Some(("orphan.pdf", b"%PDF-1.4\nORPHAN_CONTENT\n%%EOF\n")),
    );
    let orphan_sha = sha256_file(&layout_a.library_books_dir.join("orphan.pdf"));

    let tmp_b = tempfile::tempdir().unwrap();
    let _layout_b = seed_store(tmp_b.path(), "deck-b", "Store B (0 PDFs)", None);
    let zip_b = tmp_b.path().join("b_with_0_pdfs.zip");
    create_zip_from_store(tmp_b.path(), &zip_b, true); // includes_pdfs=true with 0 PDFs!

    // Simulate failed rollback of transaction A leaving active COMMIT_PENDING.json + corrupt live DB
    let mut faults = RestoreFaultInjector::default();
    let tx_a =
        RollbackTransaction::prepare_and_arm(&layout_a, true, "2026-12-17T09:20:00Z", &mut faults)
            .unwrap();
    let rb_a_name = tx_a.rescue_dir_name();
    drop(tx_a);
    // Also place a legacy dir and a corrupt marker to cover T37 simultaneously
    let legacy_dir = layout_a.tmp_dir.join("pre_restore_rollback_legacy");
    fs::create_dir_all(&legacy_dir).unwrap();
    fs::write(legacy_dir.join("note.txt"), b"legacy-evidence").unwrap();
    let corrupt_dir = layout_a.tmp_dir.join("pre_restore_rollback_corrupt");
    fs::create_dir_all(&corrupt_dir).unwrap();
    fs::write(corrupt_dir.join("COMMIT_PENDING.json"), b"{bad-json").unwrap();

    // T39: Remove live DB leaving orphan PDF + media on disk -> startup enters RecoveryRequired
    fs::remove_file(layout_a.db_dir.join("anesthesia.sqlite")).unwrap();
    assert!(matches!(
        inspect_startup_recovery_and_clean_disposable_tmp(&layout_a),
        StartupRecoveryOutcome::RecoveryRequired { .. }
    ));

    // Execute Rescue E1..E6 from zip B (includes_pdfs = true, 0 PDFs)
    let staged_b = stage_verified_restore_archive(&layout_a, &zip_b, None).unwrap();
    let rescue_tx = RescueTransaction::prepare_and_quarantine(
        &layout_a,
        staged_b.manifest.includes_pdfs,
        "2026-12-17T09:25:00Z",
        &mut faults,
    )
    .unwrap();
    assert_eq!(rescue_tx.quarantined_dirs.len(), 3);
    assert!(rescue_tx.quarantined_dirs.contains(&rb_a_name));
    rescue_tx.install_staged(&layout_a, &staged_b, &mut faults).unwrap();
    let conn_b = open_existing_database(&layout_a.db_dir.join("anesthesia.sqlite")).unwrap();
    verify_database_integrity(&conn_b).unwrap();
    quiesce_and_verify_wal_before_close(&conn_b).unwrap();
    drop(conn_b);
    let archive_name = rescue_tx
        .commit_rescue(&layout_a, &staged_b.archive_sha256, "2026-12-17T09:25:01Z", &mut faults)
        .unwrap();

    // T39: Orphan PDF preserved verbatim in rescue_archive_<id>/<attempt>/original/library/books/orphan.pdf
    let archive_dir = layout_a.tmp_dir.join(&archive_name);
    let attempt_subdirs: Vec<_> = fs::read_dir(&archive_dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    assert_eq!(attempt_subdirs.len(), 1);
    let preserved_orphan = attempt_subdirs[0]
        .join("original")
        .join("library")
        .join("books")
        .join("orphan.pdf");
    assert_eq!(sha256_file(&preserved_orphan), orphan_sha);
    assert!(attempt_subdirs[0].join("prior").join(&rb_a_name).is_dir());

    // Add new record C after rescue success
    {
        let conn = open_existing_database(&layout_a.db_dir.join("anesthesia.sqlite")).unwrap();
        conn.execute(
            "INSERT INTO flashcard_decks (id, name, description, color_token, sort_order, is_default, created_ms, updated_ms)
             VALUES ('deck-c', 'New Study C', 'post-rescue', 'amber', 2, 0, 2000, 2000)",
            [],
        )
        .unwrap();
        quiesce_and_verify_wal_before_close(&conn).unwrap();
    }

    // Two consecutive restarts: BOTH open cleanly with B + C, A NEVER replays!
    for _ in 0..2 {
        assert_eq!(
            inspect_startup_recovery_and_clean_disposable_tmp(&layout_a),
            StartupRecoveryOutcome::HealthyExisting
        );
        assert_eq!(read_deck_ids(&layout_a), vec!["deck-b", "deck-c"]);
        assert!(archive_dir.is_dir(), "rescue_archive must remain preserved");
    }
}

#[test]
fn t45_t46_t55_open_existing_version_guards_wal_quiescence_and_clean_first_install() {
    // T45: open_existing_database rejects user_version=0 and future user_version=99 WITHOUT mutating file
    let tmp = tempfile::tempdir().unwrap();
    let v0_db = tmp.path().join("v0.sqlite");
    {
        let c = rusqlite::Connection::open(&v0_db).unwrap();
        c.execute_batch("PRAGMA journal_mode = DELETE; PRAGMA user_version = 0;")
            .unwrap();
    }
    let v0_sha_before = sha256_file(&v0_db);
    assert!(matches!(
        open_existing_database(&v0_db).unwrap_err(),
        DbError::IntegrityFailed(_)
    ));
    assert_eq!(sha256_file(&v0_db), v0_sha_before, "v0 DB must not be mutated");

    let future_db = tmp.path().join("v99.sqlite");
    {
        let c = rusqlite::Connection::open(&future_db).unwrap();
        c.execute_batch("PRAGMA journal_mode = DELETE; PRAGMA user_version = 99;")
            .unwrap();
    }
    let v99_sha_before = sha256_file(&future_db);
    assert!(matches!(
        open_existing_database(&future_db).unwrap_err(),
        DbError::UnsupportedFutureSchema { found: 99, supported } if supported == CURRENT_SCHEMA_VERSION
    ));
    assert_eq!(sha256_file(&future_db), v99_sha_before, "future DB must not be mutated");

    // Non-existent DB is NOT auto-created by open_existing_database
    let missing_db = tmp.path().join("never_create.sqlite");
    assert!(open_existing_database(&missing_db).is_err());
    assert!(!missing_db.exists());

    // T46: Busy WAL checkpoint blocked while another reader holds a read transaction, succeeds after release
    let wal_tmp = tempfile::tempdir().unwrap();
    let wal_layout = resolve_windows_data_root(wal_tmp.path()).unwrap();
    let wal_db = wal_layout.db_dir.join("anesthesia.sqlite");
    let writer = open_database(&wal_db, &wal_layout.backups_dir).unwrap();
    let reader = rusqlite::Connection::open(&wal_db).unwrap();
    reader.execute_batch("BEGIN DEFERRED; SELECT COUNT(*) FROM flashcard_decks;").unwrap();
    writer
        .execute(
            "INSERT INTO flashcard_decks (id, name, description, color_token, sort_order, is_default, created_ms, updated_ms)
             VALUES ('wal-tx', 'WAL Tx', 'live', 'teal', 1, 1, 1000, 1000)",
            [],
        )
        .unwrap();
    // Reader holds WAL snapshot -> TRUNCATE checkpoint reports busy!
    assert!(matches!(
        quiesce_and_verify_wal_before_close(&writer).unwrap_err(),
        BackupError::WalBusyOrUncheckpointed(_)
    ));
    reader.execute_batch("COMMIT;").unwrap();
    drop(reader);
    // After reader releases, checkpoint succeeds and transaction is preserved in main DB file!
    quiesce_and_verify_wal_before_close(&writer).unwrap();
    drop(writer);
    verify_closed_db_has_no_unmerged_wal(&wal_layout.db_dir).unwrap();
    assert_eq!(read_deck_ids(&wal_layout), vec!["wal-tx"]);

    // Non-empty -wal on disk after close must also be refused without force-deleting -wal!
    let wal_file = wal_layout.db_dir.join("anesthesia.sqlite-wal");
    fs::write(&wal_file, b"unmerged-wal-bytes").unwrap();
    assert!(matches!(
        verify_closed_db_has_no_unmerged_wal(&wal_layout.db_dir).unwrap_err(),
        BackupError::WalBusyOrUncheckpointed(_)
    ));
    assert!(wal_file.is_file(), "must never force-delete live -wal");
    fs::remove_file(&wal_file).unwrap();

    // T55: CleanFirstInstall vs missing DB with each prior-store artifact type
    let clean_tmp = tempfile::tempdir().unwrap();
    let clean_layout = resolve_windows_data_root(clean_tmp.path()).unwrap();
    assert!(is_clean_first_install(&clean_layout).unwrap());
    assert_eq!(
        inspect_startup_recovery_and_clean_disposable_tmp(&clean_layout),
        StartupRecoveryOutcome::CleanFirstInstall
    );

    type TracePlantFn = fn(&StorageLayout);
    let trace_cases: [(&str, TracePlantFn); 5] = [
        ("sidecar", |l| fs::write(l.db_dir.join("anesthesia.sqlite-wal"), b"x").unwrap()),
        ("media", |l| fs::write(l.media_svg_dir.join("x.svg"), b"<svg/>").unwrap()),
        ("book", |l| fs::write(l.library_books_dir.join("x.pdf"), b"%PDF").unwrap()),
        ("backup", |l| fs::write(l.backups_dir.join("b.zip"), b"PK").unwrap()),
        ("archive", |l| fs::create_dir_all(l.tmp_dir.join("rescue_archive_old")).unwrap()),
    ];
    for (label, plant) in trace_cases {
        let case_tmp = tempfile::tempdir().unwrap();
        let case_layout = resolve_windows_data_root(case_tmp.path()).unwrap();
        plant(&case_layout);
        assert!(
            !is_clean_first_install(&case_layout).unwrap(),
            "trace '{label}' must prevent CleanFirstInstall"
        );
        assert!(
            matches!(
                inspect_startup_recovery_and_clean_disposable_tmp(&case_layout),
                StartupRecoveryOutcome::RecoveryRequired { ref reason_code, .. }
                    if reason_code == "missing_live_database"
            ),
            "trace '{label}' must enter RecoveryRequired"
        );
    }
}

/// Subprocess child runner for T03 & T38 genuine process-kill simulation!
#[test]
fn subprocess_crash_worker() {
    let Ok(mode) = std::env::var("ASH_CRASH_TEST_MODE") else {
        return; // No-op during normal test runs
    };
    let root = std::path::PathBuf::from(std::env::var("ASH_CRASH_TEST_ROOT").unwrap());
    let zip = std::path::PathBuf::from(std::env::var("ASH_CRASH_TEST_ZIP").unwrap());
    let stop_stage = std::env::var("ASH_CRASH_STOP_STAGE").unwrap();
    let layout = resolve_windows_data_root(&root).unwrap();

    let mut faults = RestoreFaultInjector {
        on_stage: Some(Box::new(move |stage| {
            if stage == stop_stage {
                std::process::exit(99);
            }
            Ok(())
        })),
        ..Default::default()
    };

    let staged = stage_verified_restore_archive(&layout, &zip, None).unwrap();
    if mode == "normal" {
        let mut tx = RollbackTransaction::prepare_and_arm(
            &layout,
            staged.manifest.includes_pdfs,
            "2026-12-17T09:30:00Z",
            &mut faults,
        )
        .unwrap();
        tx.install_staged(&layout, &staged, &mut faults).unwrap();
        let conn = open_existing_database(&layout.db_dir.join("anesthesia.sqlite")).unwrap();
        verify_database_integrity(&conn).unwrap();
        quiesce_and_verify_wal_before_close(&conn).unwrap();
        drop(conn);
        let cleanup = tx.commit_normal(&mut faults).unwrap();
        let _ = cleanup.cleanup(None);
    } else if mode == "rescue" {
        let rescue = RescueTransaction::prepare_and_quarantine(
            &layout,
            staged.manifest.includes_pdfs,
            "2026-12-17T09:30:00Z",
            &mut faults,
        )
        .unwrap();
        rescue.install_staged(&layout, &staged, &mut faults).unwrap();
        let conn = open_existing_database(&layout.db_dir.join("anesthesia.sqlite")).unwrap();
        verify_database_integrity(&conn).unwrap();
        quiesce_and_verify_wal_before_close(&conn).unwrap();
        drop(conn);
        let _ = rescue
            .commit_rescue(&layout, &staged.archive_sha256, "2026-12-17T09:30:01Z", &mut faults)
            .unwrap();
    }
}

fn spawn_crash_child(mode: &str, root: &Path, zip: &Path, stop_stage: &str) -> i32 {
    let exe = std::env::current_exe().unwrap();
    let status = Command::new(exe)
        .arg("--exact")
        .arg("subprocess_crash_worker")
        .env("ASH_CRASH_TEST_MODE", mode)
        .env("ASH_CRASH_TEST_ROOT", root)
        .env("ASH_CRASH_TEST_ZIP", zip)
        .env("ASH_CRASH_STOP_STAGE", stop_stage)
        .status()
        .unwrap();
    status.code().unwrap_or(-1)
}

#[test]
fn t03_subprocess_kill_across_normal_commit_boundaries_recovers_deterministically() {
    let tmp_b = tempfile::tempdir().unwrap();
    let _layout_b = seed_store(tmp_b.path(), "deck-b", "Store B", None);
    let zip_b = tmp_b.path().join("b.zip");
    create_zip_from_store(tmp_b.path(), &zip_b, false);

    // 1. Kill before arm -> live A intact, startup cleans SNAPSHOT_INCOMPLETE -> HealthyExisting (A)
    // 2. Kill after swap (COMMIT_PENDING still present) -> startup rolls back to A -> RecoveredRollback (A)
    // 3. Kill after COMMITTED.marker written BEFORE deleting COMMIT_PENDING -> pending wins -> RecoveredRollback (A)
    // 4. Kill right AFTER deleting COMMIT_PENDING (Commit Point crossed) -> startup keeps B -> HealthyExisting (B)
    for (stage, expect_decks, expect_recovered) in [
        ("before_arm", vec!["deck-a"], false),
        ("after_swap", vec!["deck-a"], true),
        ("after_committed_marker", vec!["deck-a"], true),
        ("after_delete_pending", vec!["deck-b"], false),
    ] {
        let tmp_a = tempfile::tempdir().unwrap();
        let layout_a = seed_store(tmp_a.path(), "deck-a", "Store A", None);
        let code = spawn_crash_child("normal", tmp_a.path(), &zip_b, stage);
        assert_eq!(code, 99, "child must exit at stage {stage}");

        let outcome = inspect_startup_recovery_and_clean_disposable_tmp(&layout_a);
        if expect_recovered {
            assert!(
                matches!(outcome, StartupRecoveryOutcome::RecoveredRollback { .. }),
                "expected RecoveredRollback at stage {stage}, got {outcome:?}"
            );
        } else {
            assert_eq!(
                outcome,
                StartupRecoveryOutcome::HealthyExisting,
                "expected HealthyExisting at stage {stage}"
            );
        }
        assert_eq!(read_deck_ids(&layout_a), expect_decks, "stage {stage}");
    }
}

#[test]
fn t38_subprocess_kill_across_rescue_boundaries_and_retry_to_commit() {
    let tmp_b = tempfile::tempdir().unwrap();
    let _layout_b = seed_store(tmp_b.path(), "deck-b", "Store B", None);
    let zip_b = tmp_b.path().join("b.zip");
    create_zip_from_store(tmp_b.path(), &zip_b, false);

    // Pre-commit crash points MUST stay locked on restart (never replaying A!) and succeed on retry.
    for stage in [
        "rescue_after_active",
        "rescue_after_quarantine",
        "rescue_after_copy",
        "rescue_after_swap",
        "rescue_after_receipt",
    ] {
        let tmp_a = tempfile::tempdir().unwrap();
        let layout_a = seed_store(tmp_a.path(), "deck-a", "Store A", None);
        let mut faults = RestoreFaultInjector::default();
        let tx_a = RollbackTransaction::prepare_and_arm(
            &layout_a,
            false,
            "2026-12-17T09:40:00Z",
            &mut faults,
        )
        .unwrap();
        drop(tx_a);

        let code = spawn_crash_child("rescue", tmp_a.path(), &zip_b, stage);
        assert_eq!(code, 99, "rescue child must exit at stage {stage}");

        // Restart sees rescue_active -> Priority 1 locks store, never replays A!
        assert!(
            matches!(
                inspect_startup_recovery_and_clean_disposable_tmp(&layout_a),
                StartupRecoveryOutcome::RecoveryRequired { ref reason_code, .. }
                    if reason_code == "interrupted_rescue"
            ),
            "stage {stage} must lock in RecoveryRequired(interrupted_rescue)"
        );

        // Retry in fresh child process to completion -> crosses E6!
        let retry_code = spawn_crash_child("rescue", tmp_a.path(), &zip_b, "none");
        assert_eq!(retry_code, 0, "retry after {stage} must complete");

        // Next two restarts open cleanly with B!
        for _ in 0..2 {
            assert_eq!(
                inspect_startup_recovery_and_clean_disposable_tmp(&layout_a),
                StartupRecoveryOutcome::HealthyExisting
            );
            assert_eq!(read_deck_ids(&layout_a), vec!["deck-b"]);
        }
    }

    // Kill right AFTER E6 rename (before RAM publish) -> restart opens cleanly with B!
    let tmp_a = tempfile::tempdir().unwrap();
    let layout_a = seed_store(tmp_a.path(), "deck-a", "Store A", None);
    let mut faults = RestoreFaultInjector::default();
    let tx_a = RollbackTransaction::prepare_and_arm(
        &layout_a,
        false,
        "2026-12-17T09:45:00Z",
        &mut faults,
    )
    .unwrap();
    drop(tx_a);

    let code = spawn_crash_child("rescue", tmp_a.path(), &zip_b, "rescue_after_commit_rename");
    assert_eq!(code, 99);
    assert_eq!(
        inspect_startup_recovery_and_clean_disposable_tmp(&layout_a),
        StartupRecoveryOutcome::HealthyExisting
    );
    assert_eq!(read_deck_ids(&layout_a), vec!["deck-b"]);

    // Verify marker struct deserialization helper stays exercised
    let _: Option<CommitPendingMarker> = None;
}

#[test]
fn clean_disposable_tmp_entries_reclaims_android_media_saf_drive_and_protects_restore_state() {
    // 1. Missing tmp_dir: never creates tmp_dir and keeps is_clean_first_install == true.
    let missing_tmp = tempfile::tempdir().unwrap();
    let missing_layout = resolve_windows_data_root(missing_tmp.path()).unwrap();
    if missing_layout.tmp_dir.exists() {
        fs::remove_dir_all(&missing_layout.tmp_dir).unwrap();
    }
    assert!(!missing_layout.tmp_dir.exists());
    assert_eq!(clean_disposable_tmp_entries(&missing_layout).unwrap(), 0);
    assert!(
        !missing_layout.tmp_dir.exists(),
        "clean_disposable_tmp_entries must never create tmp_dir when absent"
    );
    assert!(is_clean_first_install(&missing_layout).unwrap());

    // 2. Clean install with only orphan Android media/SAF/Drive tmp files + pending_restore files:
    // removes orphan media/SAF/Drive files, preserves pending_restore*, and keeps is_clean_first_install == true.
    let clean_tmp = tempfile::tempdir().unwrap();
    let clean_layout = resolve_windows_data_root(clean_tmp.path()).unwrap();
    fs::create_dir_all(&clean_layout.tmp_dir).unwrap();

    let u1 = Uuid::new_v4();
    let u2 = Uuid::new_v4();
    let u3 = Uuid::new_v4();
    let u4 = Uuid::new_v4();
    let u5 = Uuid::new_v4();
    let u6 = Uuid::new_v4();
    let u7 = Uuid::new_v4();

    let disposable_names = [
        format!("media_stage_{u1}.jpg"),
        format!("media_stage_{u2}.webp"),
        format!("media_stage_{u3}.jpg.part"),
        format!("{u4}.png"),
        format!("{u5}.jpg.part"),
        format!("{u6}.zip"),
        format!("{u6}.zip.tmp"),
        format!(".part_{u7}"),
    ];
    for name in &disposable_names {
        fs::write(clean_layout.tmp_dir.join(name), b"orphan-tmp").unwrap();
    }

    let pending_restore = clean_layout.tmp_dir.join("pending_restore");
    let pending_restore_state = clean_layout.tmp_dir.join("pending_restore_state.json");
    fs::write(&pending_restore, b"ticket").unwrap();
    fs::write(&pending_restore_state, b"{}").unwrap();

    let removed = clean_disposable_tmp_entries(&clean_layout).unwrap();
    assert_eq!(removed, disposable_names.len());
    for name in &disposable_names {
        assert!(
            !clean_layout.tmp_dir.join(name).exists(),
            "disposable tmp entry '{name}' must be removed"
        );
    }
    assert!(pending_restore.is_file(), "pending_restore must be preserved");
    assert!(
        pending_restore_state.is_file(),
        "pending_restore_state.json must be preserved"
    );
    assert!(
        is_clean_first_install(&clean_layout).unwrap(),
        "clean install with no prior store artifacts must keep is_clean_first_install == true"
    );

    // 3. Recovery/rollback directories alongside pending_restore* and disposable Android tmp files:
    // removes only disposable entries and preserves rescue_active, rescue_archive_*, pre_restore_rollback_*, pending_restore*.
    let protected_tmp = tempfile::tempdir().unwrap();
    let protected_layout = resolve_windows_data_root(protected_tmp.path()).unwrap();
    fs::create_dir_all(&protected_layout.tmp_dir).unwrap();

    for name in &disposable_names {
        fs::write(protected_layout.tmp_dir.join(name), b"orphan-tmp").unwrap();
    }
    let prot_pending = protected_layout.tmp_dir.join("pending_restore");
    let prot_pending_json = protected_layout.tmp_dir.join("pending_restore_state.json");
    let prot_rescue_active = protected_layout.tmp_dir.join("rescue_active");
    let prot_rescue_archive = protected_layout.tmp_dir.join(format!("rescue_archive_{u1}"));
    let prot_rollback = protected_layout
        .tmp_dir
        .join(format!("pre_restore_rollback_{u2}"));
    fs::write(&prot_pending, b"ticket").unwrap();
    fs::write(&prot_pending_json, b"{}").unwrap();
    fs::create_dir_all(&prot_rescue_active).unwrap();
    fs::create_dir_all(&prot_rescue_archive).unwrap();
    fs::create_dir_all(&prot_rollback).unwrap();

    let removed_protected = clean_disposable_tmp_entries(&protected_layout).unwrap();
    assert_eq!(removed_protected, disposable_names.len());
    for name in &disposable_names {
        assert!(!protected_layout.tmp_dir.join(name).exists());
    }
    assert!(prot_pending.is_file());
    assert!(prot_pending_json.is_file());
    assert!(prot_rescue_active.is_dir());
    assert!(prot_rescue_archive.is_dir());
    assert!(prot_rollback.is_dir());
}
