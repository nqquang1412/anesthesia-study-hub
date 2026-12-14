mod common;

use ash_core::qbank::canonical_json::{DEFAULT_MAX_JSON_NODES, parse_strict_json_object};
use ash_core::qbank::gmhs_payload::{GmhsV1Roles, validate_gmhs_payload};
use ash_core::qbank::gmhs_zip::read_and_verify_gmhs_zip;
use ash_core::qbank::QBankImportError;
use ash_core::svg::AshSvgRenderer;
use common::gmhs_fixture::{
    FIXTURE_CASE_REGISTRY, FIXTURE_MANIFEST, FIXTURE_MEDIA_MANIFEST, FIXTURE_REVISIONS_INDEX,
    FIXTURE_SYNC_BUNDLE, FIXTURE_TAXONOMY, GmhsSyntheticFixture, SyntheticZipMember, write_raw_zip,
};
use serde_json::json;

#[test]
fn verifies_valid_synthetic_gmhs_v1_zip_without_approval_receipt() {
    // 1. Cross-language oracle parity check against untouched Dart fixture digests
    // (contentDigest, taxonomyDigest, caseRegistryDigest, and all 5 sourceRecordDigest values).
    let oracle_manifest =
        parse_strict_json_object(FIXTURE_MANIFEST, DEFAULT_MAX_JSON_NODES).unwrap();
    let oracle_sync =
        parse_strict_json_object(FIXTURE_SYNC_BUNDLE, DEFAULT_MAX_JSON_NODES).unwrap();
    let oracle_case =
        parse_strict_json_object(FIXTURE_CASE_REGISTRY, DEFAULT_MAX_JSON_NODES).unwrap();
    let oracle_media =
        parse_strict_json_object(FIXTURE_MEDIA_MANIFEST, DEFAULT_MAX_JSON_NODES).unwrap();
    let oracle_rev =
        parse_strict_json_object(FIXTURE_REVISIONS_INDEX, DEFAULT_MAX_JSON_NODES).unwrap();
    let oracle_tax =
        parse_strict_json_object(FIXTURE_TAXONOMY, DEFAULT_MAX_JSON_NODES).unwrap();
    let oracle_payload = validate_gmhs_payload(GmhsV1Roles {
        manifest: &oracle_manifest,
        sync_bundle: &oracle_sync,
        case_registry: &oracle_case,
        media_manifest: &oracle_media,
        revisions_index: &oracle_rev,
        taxonomy: &oracle_tax,
    })
    .expect("untouched Dart-oracle GMHS v1 role digests must validate byte-for-byte");

    let tmp = tempfile::tempdir().unwrap();
    let zip_path = tmp.path().join("valid_gmhs_v1.zip");

    let mut fixture = GmhsSyntheticFixture::new();
    fixture.write_zip(&zip_path);

    let renderer =
        AshSvgRenderer::new_with_bundled_arimo().expect("bundled Arimo renderer must initialize");
    let verified = read_and_verify_gmhs_zip(&zip_path, &renderer)
        .expect("synthetic GMHS v1 ZIP without approval receipt must verify cleanly");
    assert_eq!(
        oracle_payload.questions[0].presentation_sha256,
        verified.payload.questions[0].presentation_sha256
    );
    assert_eq!(
        oracle_payload.cases["LAB-CASE"].presentation_sha256,
        verified.payload.cases["LAB-CASE"].presentation_sha256
    );

    assert_eq!(verified.archive_sha256.len(), 64);
    assert!(
        verified
            .archive_sha256
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    );

    let payload = &verified.payload;
    assert_eq!(payload.release.provider_key, "gmhs");
    assert_eq!(payload.release.catalog_external_id, "LAB-CATALOG");
    assert_eq!(payload.release.catalog_version, 1);
    assert_eq!(payload.release.declared_scope, "active-only");
    assert_eq!(payload.modules.len(), 2);
    assert_eq!(payload.lessons.len(), 2);
    assert_eq!(payload.questions.len(), 5);
    assert_eq!(payload.cases.len(), 1);
    assert_eq!(payload.assets.len(), 2);
    assert_eq!(verified.svg_bytes_by_asset_id.len(), 2);

    let q1 = payload
        .questions
        .iter()
        .find(|q| q.external_id == "LAB-Q1")
        .expect("LAB-Q1 present");
    assert!(q1.stem.contains("Mô hình, e\u{0301}, 🟦"));
    assert_eq!(q1.case_external_id.as_deref(), Some("LAB-CASE"));
    assert_eq!(q1.media.len(), 1);
    assert_eq!(q1.media[0].origin, "explicit");
    assert_eq!(q1.media[0].asset.id, "LAB-A1");

    let q3 = payload
        .questions
        .iter()
        .find(|q| q.external_id == "LAB-Q3")
        .expect("LAB-Q3 present");
    let q3_vitals = q3
        .vitals_json
        .as_deref()
        .expect("LAB-Q3 vitals_json must be preserved");
    assert!(q3_vitals.contains("abgOrLabs"));
    assert!(q3_vitals.contains("vector length"));
    assert!(q3_vitals.contains("3 units"));

    let q4 = payload
        .questions
        .iter()
        .find(|q| q.external_id == "LAB-Q4")
        .expect("LAB-Q4 present");
    assert_eq!(q4.media.len(), 1);
    assert_eq!(q4.media[0].origin, "v12-fallback");
    assert_eq!(q4.media[0].asset.id, "LAB-A2");

    for q in &payload.questions {
        assert!(
            (1..=5).contains(&q.key_info_phrases.len()),
            "question {} must have 1..=5 key_info_phrases",
            q.external_id
        );
    }

    let case = payload.cases.get("LAB-CASE").expect("LAB-CASE present");
    assert_eq!(case.members.len(), 3);
    assert_eq!(case.members[0].step_ordinal, 1);
    assert_eq!(case.members[1].step_ordinal, 2);
    assert_eq!(case.members[2].step_ordinal, 3);

    // Also verify scalar vitals (hr, bp, spo2) are accepted and preserved in canonical JSON.
    let mut scalar_fixture = GmhsSyntheticFixture::new();
    scalar_fixture.question_mut("LAB-Q5").insert(
        "vitals".to_string(),
        json!({
            "enabled": true,
            "hr": "78 bpm",
            "bp": "118/74 mmHg",
            "spo2": "99%",
            "abgOrLabs": [{"flag": "normal", "label": "pH", "value": "7.40"}]
        }),
    );
    let scalar_zip_path = tmp.path().join("valid_scalar_vitals.zip");
    scalar_fixture.write_zip(&scalar_zip_path);
    let verified_scalar = read_and_verify_gmhs_zip(&scalar_zip_path, &renderer)
        .expect("scalar vitals + abgOrLabs must verify cleanly");
    let q5 = verified_scalar
        .payload
        .questions
        .iter()
        .find(|q| q.external_id == "LAB-Q5")
        .unwrap();
    let q5_vitals = q5.vitals_json.as_deref().unwrap();
    assert!(q5_vitals.contains("\"hr\":\"78 bpm\""));
    assert!(q5_vitals.contains("\"bp\":\"118/74 mmHg\""));
    assert!(q5_vitals.contains("\"spo2\":\"99%\""));
    assert!(q5_vitals.contains("\"abgOrLabs\""));
}

#[test]
fn rejects_zip_slip_decompression_bomb_duplicate_case_and_bad_svg() {
    let tmp = tempfile::tempdir().unwrap();
    let renderer =
        AshSvgRenderer::new_with_bundled_arimo().expect("bundled Arimo renderer must initialize");

    // 1. Zip-Slip: `../evil.json` and `images/../../a.svg`
    for bad_name in ["../evil.json", "images/../../a.svg"] {
        let mut fixture = GmhsSyntheticFixture::new();
        let mut members = fixture.build_members();
        members.push(SyntheticZipMember::new(bad_name, b"{}".to_vec()));
        let path = tmp.path().join("zip_slip.zip");
        write_raw_zip(&members, &path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(err, QBankImportError::InvalidArchive("zip_slip")),
            "expected zip_slip for {bad_name}, got {err:?}"
        );
    }

    // 2. Decompression bomb (> 30x ratio: 2 MiB of spaces compressed to a few KiB)
    {
        let mut fixture = GmhsSyntheticFixture::new();
        let mut members = fixture.build_members();
        let bomb_json = vec![b' '; 2 * 1024 * 1024];
        let sync = members
            .iter_mut()
            .find(|m| m.name == "sync-bundle.json")
            .unwrap();
        sync.bytes = bomb_json;
        let path = tmp.path().join("bomb_honest.zip");
        write_raw_zip(&members, &path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(err, QBankImportError::InvalidArchive("decompression_bomb")),
            "expected decompression_bomb, got {err:?}"
        );

        // zip 9 rejects expansion beyond the declared 100 bytes during read,
        // before our independent ratio limit above can be reached.
        members
            .iter_mut()
            .find(|m| m.name == "sync-bundle.json")
            .unwrap()
            .declared_size_override = Some(100);
        let deceptive_path = tmp.path().join("bomb_deceptive.zip");
        write_raw_zip(&members, &deceptive_path);
        let err_deceptive = read_and_verify_gmhs_zip(&deceptive_path, &renderer).unwrap_err();
        assert!(
            matches!(
                err_deceptive,
                QBankImportError::InvalidArchive("corrupt_entry")
            ),
            "expected corrupt_entry on deceptive header, got {err_deceptive:?}"
        );
    }

    // 3. Case-insensitive duplicate entry names (`manifest.json` + `Manifest.json`)
    {
        let mut fixture = GmhsSyntheticFixture::new();
        let mut members = fixture.build_members();
        let manifest_bytes = members
            .iter()
            .find(|m| m.name == "manifest.json")
            .unwrap()
            .bytes
            .clone();
        members.push(SyntheticZipMember::new("Manifest.json", manifest_bytes));
        let path = tmp.path().join("dup_case.zip");
        write_raw_zip(&members, &path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(err, QBankImportError::InvalidArchive("duplicate_member")),
            "expected duplicate_member, got {err:?}"
        );
    }

    // 4. Tamper 1 byte in `sync-bundle.json` -> `InvalidArchive("manifest_digest_mismatch")`
    {
        let mut fixture = GmhsSyntheticFixture::new();
        let mut members = fixture.build_members();
        let sync = members
            .iter_mut()
            .find(|m| m.name == "sync-bundle.json")
            .unwrap();
        let mut text = String::from_utf8(sync.bytes.clone()).unwrap();
        text = text.replacen("\"synthetic\"", "\"tamperedd\"", 1);
        assert_eq!(text.len(), sync.bytes.len());
        sync.bytes = text.into_bytes();
        let path = tmp.path().join("digest_mismatch.zip");
        write_raw_zip(&members, &path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(
                err,
                QBankImportError::InvalidArchive("manifest_digest_mismatch")
            ),
            "expected manifest_digest_mismatch, got {err:?}"
        );
    }

    // 5. Active markup `<script>x</script>` in question stem -> `InvalidPayload("active_markup")`
    {
        let mut fixture = GmhsSyntheticFixture::new();
        fixture.set_question_stem("LAB-Q1", "Bad stem <script>x</script>");
        let path = tmp.path().join("active_markup.zip");
        fixture.write_zip(&path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(err, QBankImportError::InvalidPayload("active_markup")),
            "expected active_markup, got {err:?}"
        );
    }

    // 6. SVG dimensions mismatch (valid 100x100 SVG replacing declared 720x360)
    {
        let mut fixture = GmhsSyntheticFixture::new();
        let small_svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect x="10" y="10" width="80" height="80" fill="#245567"/></svg>"##;
        fixture
            .media_bytes_by_path
            .insert("images/shape-1.svg".to_string(), small_svg.to_vec());
        let path = tmp.path().join("svg_dim_mismatch.zip");
        fixture.write_zip(&path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(
                err,
                QBankImportError::InvalidArchive("svg_dimensions_mismatch")
            ),
            "expected svg_dimensions_mismatch, got {err:?}"
        );
    }

    // 7. SVG with `<!DOCTYPE ...>` -> `InvalidSvg(_)`
    {
        let mut fixture = GmhsSyntheticFixture::new();
        let dtd_svg = br##"<!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg" width="720" height="360" viewBox="0 0 720 360"><rect width="10" height="10" fill="#245567"/></svg>"##;
        fixture
            .media_bytes_by_path
            .insert("images/shape-1.svg".to_string(), dtd_svg.to_vec());
        let path = tmp.path().join("svg_dtd.zip");
        fixture.write_zip(&path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(err, QBankImportError::InvalidSvg(_)),
            "expected InvalidSvg, got {err:?}"
        );
    }
}

#[test]
fn rejects_duplicate_json_keys_invalid_options_and_broken_case_sequence() {
    let tmp = tempfile::tempdir().unwrap();
    let renderer =
        AshSvgRenderer::new_with_bundled_arimo().expect("bundled Arimo renderer must initialize");

    // 1. Direct duplicate JSON key check & in-archive duplicate JSON key check
    let dup_err = parse_strict_json_object(r#"{"a":1,"a":2}"#, 1024).unwrap_err();
    assert!(
        matches!(dup_err, QBankImportError::InvalidJson("duplicate_key")),
        "expected duplicate_key, got {dup_err:?}"
    );

    {
        let mut fixture = GmhsSyntheticFixture::new();
        let mut members = fixture.build_members();
        let tax_member = members
            .iter_mut()
            .find(|m| m.name == "taxonomy.json")
            .unwrap();
        let raw = String::from_utf8(tax_member.bytes.clone()).unwrap();
        let dup_raw = raw.replacen("\"schemaVersion\":1", "\"schemaVersion\":1,\"schemaVersion\":1", 1);
        tax_member.bytes = dup_raw.into_bytes();
        let path = tmp.path().join("dup_json_key.zip");
        write_raw_zip(&members, &path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(err, QBankImportError::InvalidJson("duplicate_key")),
            "expected duplicate_key from archive, got {err:?}"
        );
    }

    // 2. Question with 3 options
    {
        let mut fixture = GmhsSyntheticFixture::new();
        fixture
            .question_mut("LAB-Q1")
            .get_mut("options")
            .unwrap()
            .as_array_mut()
            .unwrap()
            .pop();
        let path = tmp.path().join("three_options.zip");
        fixture.write_zip(&path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(err, QBankImportError::InvalidPayload(_)),
            "expected InvalidPayload for 3 options, got {err:?}"
        );
    }

    // 3. Question with 2 options marked `isCorrect: true`
    {
        let mut fixture = GmhsSyntheticFixture::new();
        let opts = fixture
            .question_mut("LAB-Q1")
            .get_mut("options")
            .unwrap()
            .as_array_mut()
            .unwrap();
        opts[0]["isCorrect"] = json!(true);
        assert_eq!(
            opts.iter()
                .filter(|o| o["isCorrect"].as_bool() == Some(true))
                .count(),
            2
        );
        let path = tmp.path().join("two_correct.zip");
        fixture.write_zip(&path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(err, QBankImportError::InvalidPayload(_)),
            "expected InvalidPayload for 2 correct options, got {err:?}"
        );
    }

    // 4. `vitals.enabled == false`
    {
        let mut fixture = GmhsSyntheticFixture::new();
        fixture.question_mut("LAB-Q2")["vitals"] = json!({"enabled": false, "abgOrLabs": []});
        let path = tmp.path().join("vitals_disabled.zip");
        fixture.write_zip(&path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(err, QBankImportError::InvalidPayload(_)),
            "expected InvalidPayload for vitals.enabled=false, got {err:?}"
        );
    }

    // 5. Case with only 2 steps (below 3..=4)
    {
        let mut fixture = GmhsSyntheticFixture::new();
        fixture.case_registry["cases"]["LAB-CASE"]["questionIds"] = json!(["LAB-Q1", "LAB-Q2"]);
        let items = fixture.case_registry["items"].as_object_mut().unwrap();
        items.remove("LAB-Q3");
        items["LAB-Q1"]["caseTotalSteps"] = json!(2);
        items["LAB-Q2"]["caseTotalSteps"] = json!(2);
        let path = tmp.path().join("case_two_steps.zip");
        fixture.write_zip(&path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(err, QBankImportError::InvalidPayload(_)),
            "expected InvalidPayload for 2-step case, got {err:?}"
        );
    }

    // 6. Case with non-contiguous `caseStep` (1, 2, 4 instead of 1, 2, 3)
    {
        let mut fixture = GmhsSyntheticFixture::new();
        fixture.case_registry["items"]["LAB-Q3"]["caseStep"] = json!(4);
        let path = tmp.path().join("case_non_contiguous.zip");
        fixture.write_zip(&path);
        let err = read_and_verify_gmhs_zip(&path, &renderer).unwrap_err();
        assert!(
            matches!(err, QBankImportError::InvalidPayload(_)),
            "expected InvalidPayload for non-contiguous caseStep, got {err:?}"
        );
    }
}
