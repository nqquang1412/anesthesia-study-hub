use std::collections::{BTreeMap, BTreeSet};

use crate::qbank::QBankImportError;
use crate::qbank::canonical_json::{
    StrictJsonValue, canonical_import_json, canonical_object_json, digest_canonical_object,
    sha256_import_text,
};

pub const IMPORT_COMPARISON_VERSION: i64 = 1;

type JsonMap = BTreeMap<String, StrictJsonValue>;
type ParsedCases = (BTreeMap<String, ImportCase>, BTreeMap<String, String>);
type ParsedMedia = (
    BTreeMap<String, ImportMediaAsset>,
    BTreeMap<String, Vec<ImportMediaBinding>>,
);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GmhsV1RolePaths {
    pub manifest: String,
    pub sync_bundle: String,
    pub case_registry: String,
    pub media_manifest: String,
    pub revisions_index: String,
    pub taxonomy: String,
}

pub struct GmhsV1Roles<'a> {
    pub manifest: &'a JsonMap,
    pub sync_bundle: &'a JsonMap,
    pub case_registry: &'a JsonMap,
    pub media_manifest: &'a JsonMap,
    pub revisions_index: &'a JsonMap,
    pub taxonomy: &'a JsonMap,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedGmhsPayload {
    pub release: ImportRelease,
    pub modules: BTreeMap<String, ImportModule>,
    pub lessons: BTreeMap<String, ImportLesson>,
    pub cases: BTreeMap<String, ImportCase>,
    pub questions: Vec<ImportQuestion>,
    pub assets: BTreeMap<String, ImportMediaAsset>,
    pub canonical_release_projection: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportRelease {
    pub provider_key: String,
    pub catalog_external_id: String,
    pub catalog_version: i64,
    pub package_version: String,
    pub declared_scope: String,
    pub effective_semantics: String,
    pub exported_at: String,
    pub content_sha256: String,
    pub taxonomy_sha256: String,
    pub case_sha256: String,
    pub evidence_json: String,
    pub mapping_version: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportModule {
    pub external_id: String,
    pub code: i64,
    pub name: String,
    pub is_system_seed: bool,
    pub order_index: i64,
    pub source_created_at: String,
    pub source_updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportLesson {
    pub external_id: String,
    pub module_external_id: String,
    pub name: String,
    pub order_index: i64,
    pub source_created_at: String,
    pub source_updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportCaseMember {
    pub question_external_id: String,
    pub step_ordinal: i64,
    pub step_new_info: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportCase {
    pub external_id: String,
    pub scenario_base: String,
    pub members: Vec<ImportCaseMember>,
    pub comparison_version: i64,
    pub canonical_projection: String,
    pub presentation_sha256: String,
    projection_value: StrictJsonValue,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportMediaAsset {
    pub id: String,
    pub path: String,
    pub mime_type: String,
    pub width: i64,
    pub height: i64,
    pub size_bytes: i64,
    pub sha256: String,
    pub caption: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportMediaBinding {
    pub asset: ImportMediaAsset,
    pub placement: String,
    pub ordinal: i64,
    pub origin: String,
    pub producer_fingerprint: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportOption {
    pub source_option_id: String,
    pub ordinal: i64,
    pub text: String,
    pub is_correct: bool,
    pub rationale: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportQuestionClaims {
    pub source_ordinal: i64,
    pub source_record_sha256: String,
    pub source_revision_external_id: String,
    pub live_revision_external_id: String,
    pub academic_lifecycle: String,
    pub source_created_at: String,
    pub source_updated_at: String,
    pub producer_fingerprints_json: String,
    pub evidence_json: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportQuestion {
    pub external_id: String,
    pub module_external_id: String,
    pub lesson_external_id: String,
    pub case_external_id: Option<String>,
    pub source_status: String,
    pub is_sample_seed: bool,
    pub question_type: String,
    pub difficulty: i64,
    pub stem: String,
    pub tags: Vec<String>,
    pub tags_json: String,
    pub key_info_phrases: Vec<String>,
    pub key_info_phrases_json: String,
    pub vitals_json: Option<String>,
    pub stem_image_ids: Vec<String>,
    pub stem_image_ids_json: String,
    pub explanation_image_ids: Vec<String>,
    pub explanation_image_ids_json: String,
    pub attending_tip: String,
    pub key_learning_point: String,
    pub reference_source: String,
    pub options: Vec<ImportOption>,
    pub media: Vec<ImportMediaBinding>,
    pub claims: ImportQuestionClaims,
    pub comparison_version: i64,
    pub canonical_projection: String,
    pub presentation_sha256: String,
}

/// Resolves the 6 structural GMHS v1 JSON roles by their disjoint top-level discriminator keys.
pub fn resolve_roles(
    members: &BTreeMap<String, JsonMap>,
) -> Result<GmhsV1RolePaths, QBankImportError> {
    const DISCRIMINATORS: [(&str, &str); 6] = [
        ("manifest", "format"),
        ("syncBundle", "payload"),
        ("caseRegistry", "cases"),
        ("mediaManifest", "assets"),
        ("revisionsIndex", "entries"),
        ("taxonomy", "taxonomyDigest"),
    ];

    if members.len() != DISCRIMINATORS.len() {
        return Err(QBankImportError::InvalidArchive("archive_role_set"));
    }

    let mut paths: BTreeMap<&str, String> = BTreeMap::new();
    for (member_path, obj) in members {
        let mut matched: Option<&str> = None;
        for (role, key) in DISCRIMINATORS {
            if obj.contains_key(key) {
                if matched.is_some() {
                    return Err(QBankImportError::InvalidArchive("archive_role_set"));
                }
                matched = Some(role);
            }
        }
        let Some(role) = matched else {
            return Err(QBankImportError::InvalidArchive("archive_role_set"));
        };
        if paths.insert(role, member_path.clone()).is_some() {
            return Err(QBankImportError::InvalidArchive("archive_role_set"));
        }
    }

    Ok(GmhsV1RolePaths {
        manifest: paths.remove("manifest").expect("checked 6 distinct roles"),
        sync_bundle: paths
            .remove("syncBundle")
            .expect("checked 6 distinct roles"),
        case_registry: paths
            .remove("caseRegistry")
            .expect("checked 6 distinct roles"),
        media_manifest: paths
            .remove("mediaManifest")
            .expect("checked 6 distinct roles"),
        revisions_index: paths
            .remove("revisionsIndex")
            .expect("checked 6 distinct roles"),
        taxonomy: paths.remove("taxonomy").expect("checked 6 distinct roles"),
    })
}

/// Validates all six decoded GMHS v1 JSON roles, cross-role digests, counts, media bindings,
/// and canonical projections.
pub fn validate_gmhs_payload(
    roles: GmhsV1Roles<'_>,
) -> Result<ValidatedGmhsPayload, QBankImportError> {
    let manifest = read_exact_fields(
        roles.manifest,
        "manifest_fields",
        &[
            "format",
            "packageVersion",
            "catalogId",
            "catalogVersion",
            "scope",
            "exportedAt",
            "approvedCatalogDigest",
            "sourceSeed",
            "excludedQuarantineIds",
            "academicStatus",
            "counts",
            "digests",
            "files",
            "contentDigest",
        ],
        &[],
    )?;
    expect_exact_str(
        manifest,
        "format",
        "GMHS_MASTER_QBANK_PACKAGE_V1",
        "manifest_format",
    )?;
    expect_exact_str(manifest, "packageVersion", "1.0.0", "manifest_package_version")?;
    expect_exact_str(manifest, "scope", "active-only", "manifest_scope")?;
    let catalog_id = require_text(manifest, "catalogId", "manifest_catalog_id")?.to_owned();
    let catalog_version = require_int(
        manifest,
        "catalogVersion",
        Some(1),
        None,
        "manifest_catalog_version",
    )?;
    let (exported_at, _) = require_zoned_date(manifest, "exportedAt", "manifest_exported_at")?;
    let _approved_catalog_digest = require_digest(
        manifest,
        "approvedCatalogDigest",
        "manifest_approved_catalog_digest",
    )?;

    let seed = require_object_fields(
        manifest,
        "sourceSeed",
        "source_seed_fields",
        &["locator", "gzipSha256", "decodedSha256", "sourceQuestionCount"],
        &[],
    )?;
    let _locator = require_text(seed, "locator", "source_seed_locator")?;
    let _gzip_sha256 = require_digest(seed, "gzipSha256", "source_seed_gzip_sha256")?;
    let _decoded_sha256 = require_digest(seed, "decodedSha256", "source_seed_decoded_sha256")?;

    let excluded = require_strings(
        manifest,
        "excludedQuarantineIds",
        0,
        None,
        true,
        "manifest_excluded_quarantine_ids",
    )?;
    let excluded_set: BTreeSet<String> = excluded.iter().cloned().collect();

    let academic = require_object_fields(
        manifest,
        "academicStatus",
        "academic_status_fields",
        &[
            "official",
            "legacyDevelopment",
            "quarantinedIncluded",
            "draftsIncluded",
        ],
        &[],
    )?;
    let counts = require_object_fields(
        manifest,
        "counts",
        "counts_fields",
        &[
            "modules",
            "lessons",
            "questions",
            "caseGroups",
            "caseMembers",
            "svgAssets",
            "explicitMediaAssets",
            "explicitMediaReferences",
            "v12FallbackMediaReferences",
            "totalMediaBindings",
            "exactPinsVerified",
        ],
        &[],
    )?;
    let digests = require_object_fields(
        manifest,
        "digests",
        "digests_fields",
        &[
            "taxonomyDigest",
            "caseRegistryDigest",
            "syncBundleSha256",
            "mediaManifestSha256",
            "revisionsIndexSha256",
        ],
        &[],
    )?;
    let taxonomy_sha256 =
        require_digest(digests, "taxonomyDigest", "digests_taxonomy_digest")?.to_owned();
    let case_sha256 = require_digest(
        digests,
        "caseRegistryDigest",
        "digests_case_registry_digest",
    )?
    .to_owned();
    let content_sha256 =
        require_digest(manifest, "contentDigest", "manifest_content_digest")?.to_owned();

    let sync = read_versioned_fields(
        roles.sync_bundle,
        "sync_fields",
        &["appIdentifier", "exportedAt", "deviceHint", "payload"],
    )?;
    let app_identifier = require_text(sync, "appIdentifier", "sync_app_identifier")?.to_owned();
    let _device_hint = require_text(sync, "deviceHint", "sync_device_hint")?;
    let (sync_exported_at, _) = require_zoned_date(sync, "exportedAt", "sync_exported_at")?;
    if sync_exported_at != exported_at {
        return Err(QBankImportError::InvalidPayload("sync_exported_at"));
    }

    let payload = require_object_fields(
        sync,
        "payload",
        "payload_fields",
        &[
            "modules",
            "lessons",
            "questions",
            "mediaBlobs",
            "attempts",
            "questionUserStates",
            "sessions",
            "referenceItems",
        ],
        &[],
    )?;
    for forbidden_non_empty in [
        "mediaBlobs",
        "attempts",
        "questionUserStates",
        "sessions",
        "referenceItems",
    ] {
        if !require_array(payload, forbidden_non_empty, "unsupported_section")?.is_empty() {
            return Err(QBankImportError::InvalidPayload("unsupported_section"));
        }
    }

    let taxonomy = read_versioned_fields(
        roles.taxonomy,
        "taxonomy_fields",
        &[
            "moduleCount",
            "lessonCount",
            "taxonomyDigest",
            "modules",
            "lessons",
        ],
    )?;
    expect_exact_str(
        taxonomy,
        "taxonomyDigest",
        &taxonomy_sha256,
        "taxonomy_taxonomy_digest",
    )?;
    let module_rows = require_array(taxonomy, "modules", "taxonomy_modules")?;
    let lesson_rows = require_array(taxonomy, "lessons", "taxonomy_lessons")?;
    let payload_module_rows = require_array(payload, "modules", "payload_modules")?;
    let payload_lesson_rows = require_array(payload, "lessons", "payload_lessons")?;

    let taxonomy_tuple = StrictJsonValue::Array(vec![
        StrictJsonValue::Array(module_rows.to_vec()),
        StrictJsonValue::Array(lesson_rows.to_vec()),
    ]);
    let taxonomy_json = canonical_import_json(&taxonomy_tuple)?;
    let payload_taxonomy_tuple = StrictJsonValue::Array(vec![
        StrictJsonValue::Array(payload_module_rows.to_vec()),
        StrictJsonValue::Array(payload_lesson_rows.to_vec()),
    ]);
    if sha256_import_text(&taxonomy_json) != taxonomy_sha256
        || taxonomy_json != canonical_import_json(&payload_taxonomy_tuple)?
    {
        return Err(QBankImportError::InvalidPayload("taxonomy_disagreement"));
    }

    let modules = parse_modules(module_rows)?;
    let lessons = parse_lessons(lesson_rows, &modules)?;
    expect_exact_int(
        taxonomy,
        "moduleCount",
        modules.len() as i64,
        "taxonomy_module_count",
    )?;
    expect_exact_int(
        taxonomy,
        "lessonCount",
        lessons.len() as i64,
        "taxonomy_lesson_count",
    )?;

    let question_rows = require_array(payload, "questions", "payload_questions")?;
    let mut raw_questions_order: Vec<String> = Vec::with_capacity(question_rows.len());
    let mut raw_questions_by_id: BTreeMap<String, &JsonMap> = BTreeMap::new();
    for raw in question_rows {
        let q = read_value_fields(
            raw,
            "question_fields",
            &[
                "id",
                "status",
                "isSampleSeed",
                "moduleId",
                "lessonId",
                "tags",
                "difficulty",
                "stem",
                "keyInfoPhrases",
                "stemImageIds",
                "attendingTip",
                "options",
                "keyLearningPoint",
                "explanationImageIds",
                "referenceSource",
                "createdAt",
                "updatedAt",
                "deletedAt",
            ],
            &["vitals"],
        )?;
        let id = require_text(q, "id", "question_id")?.to_owned();
        if raw_questions_by_id.contains_key(&id) {
            return Err(QBankImportError::InvalidPayload("duplicate_question"));
        }
        if excluded_set.contains(&id) {
            return Err(QBankImportError::InvalidPayload("question_coverage"));
        }
        raw_questions_order.push(id.clone());
        raw_questions_by_id.insert(id, q);
    }
    if raw_questions_by_id.is_empty() {
        return Err(QBankImportError::InvalidPayload("question_coverage"));
    }

    let q_len = raw_questions_by_id.len() as i64;
    expect_exact_int(
        seed,
        "sourceQuestionCount",
        q_len + (excluded.len() as i64),
        "source_seed_source_question_count",
    )?;
    expect_exact_int(
        academic,
        "legacyDevelopment",
        q_len,
        "academic_legacy_development",
    )?;
    for zero_key in ["official", "quarantinedIncluded", "draftsIncluded"] {
        expect_exact_int(academic, zero_key, 0, "academic_zero_count")?;
    }

    let cases_root = read_versioned_fields(
        roles.case_registry,
        "case_registry_fields",
        &["totalCases", "totalQuestions", "cases", "items"],
    )?;
    let (cases, case_by_question) = parse_cases(cases_root, &raw_questions_by_id)?;
    if digest_canonical_object(cases_root)? != case_sha256 {
        return Err(QBankImportError::InvalidPayload("case_digest"));
    }

    let media_root = read_versioned_fields(
        roles.media_manifest,
        "media_manifest_fields",
        &[
            "assetCount",
            "explicitAssetCount",
            "explicitReferenceCount",
            "v12FallbackCount",
            "totalBindingCount",
            "v12FallbackMap",
            "assets",
            "bindings",
        ],
    )?;
    let (assets, media_by_question) = parse_media(media_root, &raw_questions_by_id)?;
    verify_manifest_file_claims(manifest, digests, &assets)?;

    let index = read_versioned_fields(
        roles.revisions_index,
        "revision_index_fields",
        &[
            "catalogId",
            "catalogVersion",
            "scope",
            "questionCount",
            "entries",
        ],
    )?;
    expect_exact_str(index, "catalogId", &catalog_id, "revision_index_catalog_id")?;
    expect_exact_int(
        index,
        "catalogVersion",
        catalog_version,
        "revision_index_catalog_version",
    )?;
    expect_exact_str(index, "scope", "active-only", "revision_index_scope")?;
    expect_exact_int(
        index,
        "questionCount",
        q_len,
        "revision_index_question_count",
    )?;

    let mut entries_by_id: BTreeMap<String, &JsonMap> = BTreeMap::new();
    for raw in require_array(index, "entries", "revision_index_entries")? {
        let row = read_value_fields(
            raw,
            "revision_entry_fields",
            &[
                "id",
                "moduleId",
                "lessonId",
                "lifecycle",
                "sourceRecordDigest",
                "sourceRevisionId",
                "liveRevisionId",
                "contentFingerprint",
                "academicFingerprint",
                "answerKeyFingerprint",
                "objectiveFingerprint",
                "mediaFingerprints",
            ],
            &[],
        )?;
        let id = require_text(row, "id", "revision_entry_id")?.to_owned();
        if !raw_questions_by_id.contains_key(&id) {
            return Err(QBankImportError::InvalidPayload("unknown_revision_entry"));
        }
        if entries_by_id.insert(id, row).is_some() {
            return Err(QBankImportError::InvalidPayload("duplicate_revision_entry"));
        }
    }
    if entries_by_id.len() != raw_questions_by_id.len() {
        return Err(QBankImportError::InvalidPayload("missing_revision_entry"));
    }

    let mut questions = Vec::with_capacity(raw_questions_order.len());
    for (idx, id) in raw_questions_order.iter().enumerate() {
        let row = raw_questions_by_id[id];
        let entry = entries_by_id[id];
        let case_snapshot = case_by_question.get(id).and_then(|cid| cases.get(cid));
        let media = media_by_question.get(id).map(Vec::as_slice).unwrap_or(&[]);
        let parsed = parse_question(
            row,
            entry,
            (idx + 1) as i64,
            &modules,
            &lessons,
            case_snapshot,
            media,
        )?;
        questions.push(parsed);
    }

    let explicit_asset_count = require_int(
        media_root,
        "explicitAssetCount",
        Some(0),
        None,
        "counts_explicit_asset_count",
    )?;
    let explicit_ref_count = require_int(
        media_root,
        "explicitReferenceCount",
        Some(0),
        None,
        "counts_explicit_ref_count",
    )?;
    let v12_fallback_count = require_int(
        media_root,
        "v12FallbackCount",
        Some(0),
        None,
        "counts_v12_fallback_count",
    )?;
    let total_binding_count = require_int(
        media_root,
        "totalBindingCount",
        Some(0),
        None,
        "counts_total_binding_count",
    )?;

    let expected_counts: [(&str, i64); 10] = [
        ("modules", modules.len() as i64),
        ("lessons", lessons.len() as i64),
        ("questions", questions.len() as i64),
        ("caseGroups", cases.len() as i64),
        ("caseMembers", case_by_question.len() as i64),
        ("svgAssets", assets.len() as i64),
        ("explicitMediaAssets", explicit_asset_count),
        ("explicitMediaReferences", explicit_ref_count),
        ("v12FallbackMediaReferences", v12_fallback_count),
        ("totalMediaBindings", total_binding_count),
    ];
    for (key, expected) in expected_counts {
        expect_exact_int(counts, key, expected, "manifest_counts_mismatch")?;
    }
    let _exact_pins = require_int(
        counts,
        "exactPinsVerified",
        Some(0),
        Some(questions.len() as i64),
        "counts_exact_pins_verified",
    )?;

    let mut manifest_without_digest = manifest.clone();
    manifest_without_digest.remove("contentDigest");
    if digest_canonical_object(&manifest_without_digest)? != content_sha256 {
        return Err(QBankImportError::InvalidPayload("content_digest"));
    }

    let mut safe_seed = seed.clone();
    safe_seed.remove("locator");
    let mut safe_manifest = manifest.clone();
    safe_manifest.insert("sourceSeed".to_string(), StrictJsonValue::Object(safe_seed));
    let mut safe_sync = sync.clone();
    safe_sync.remove("deviceHint");

    let mut evidence_map = JsonMap::new();
    evidence_map.insert(
        "appIdentifier".to_string(),
        StrictJsonValue::String(app_identifier),
    );
    evidence_map.insert(
        "manifest".to_string(),
        StrictJsonValue::Object(safe_manifest.clone()),
    );
    let evidence_json = canonical_object_json(&evidence_map)?;

    let mut release_proj_map = JsonMap::new();
    release_proj_map.insert(
        "caseRegistry".to_string(),
        StrictJsonValue::Object(cases_root.clone()),
    );
    release_proj_map.insert(
        "manifest".to_string(),
        StrictJsonValue::Object(safe_manifest),
    );
    release_proj_map.insert(
        "mappingVersion".to_string(),
        StrictJsonValue::Int(IMPORT_COMPARISON_VERSION),
    );
    release_proj_map.insert(
        "mediaManifest".to_string(),
        StrictJsonValue::Object(media_root.clone()),
    );
    release_proj_map.insert(
        "revisionsIndex".to_string(),
        StrictJsonValue::Object(index.clone()),
    );
    release_proj_map.insert("syncBundle".to_string(), StrictJsonValue::Object(safe_sync));
    release_proj_map.insert(
        "taxonomy".to_string(),
        StrictJsonValue::Object(taxonomy.clone()),
    );
    let canonical_release_projection = canonical_object_json(&release_proj_map)?;

    let release = ImportRelease {
        provider_key: "gmhs".to_string(),
        catalog_external_id: catalog_id,
        catalog_version,
        package_version: "1.0.0".to_string(),
        declared_scope: "active-only".to_string(),
        effective_semantics: "active_only_non_archiving".to_string(),
        exported_at,
        content_sha256,
        taxonomy_sha256,
        case_sha256,
        evidence_json,
        mapping_version: IMPORT_COMPARISON_VERSION,
    };

    Ok(ValidatedGmhsPayload {
        release,
        modules,
        lessons,
        cases,
        questions,
        assets,
        canonical_release_projection,
    })
}

fn parse_modules(
    rows: &[StrictJsonValue],
) -> Result<BTreeMap<String, ImportModule>, QBankImportError> {
    let mut modules = BTreeMap::new();
    let mut codes = BTreeSet::new();
    let mut orders = BTreeSet::new();

    for raw in rows {
        let row = read_value_fields(
            raw,
            "module_fields",
            &[
                "id",
                "code",
                "name",
                "isSystemSeed",
                "orderIndex",
                "createdAt",
                "updatedAt",
                "deletedAt",
            ],
            &[],
        )?;
        let (created, updated) = require_source_dates(row, "module_source_dates")?;
        let module = ImportModule {
            external_id: require_text(row, "id", "module_id")?.to_owned(),
            code: require_int(row, "code", None, None, "module_code")?,
            name: require_text(row, "name", "module_name")?.to_owned(),
            is_system_seed: require_bool(row, "isSystemSeed", "module_is_system_seed")?,
            order_index: require_int(row, "orderIndex", Some(1), None, "module_order_index")?,
            source_created_at: created,
            source_updated_at: updated,
        };
        if !codes.insert(module.code) || !orders.insert(module.order_index) {
            return Err(QBankImportError::InvalidPayload(
                "duplicate_module_order_or_code",
            ));
        }
        if modules.insert(module.external_id.clone(), module).is_some() {
            return Err(QBankImportError::InvalidPayload("duplicate_module"));
        }
    }

    Ok(modules)
}

fn parse_lessons(
    rows: &[StrictJsonValue],
    modules: &BTreeMap<String, ImportModule>,
) -> Result<BTreeMap<String, ImportLesson>, QBankImportError> {
    let mut lessons = BTreeMap::new();
    let mut orders = BTreeSet::new();

    for raw in rows {
        let row = read_value_fields(
            raw,
            "lesson_fields",
            &[
                "id",
                "moduleId",
                "name",
                "orderIndex",
                "createdAt",
                "updatedAt",
                "deletedAt",
            ],
            &[],
        )?;
        let (created, updated) = require_source_dates(row, "lesson_source_dates")?;
        let lesson = ImportLesson {
            external_id: require_text(row, "id", "lesson_id")?.to_owned(),
            module_external_id: require_text(row, "moduleId", "lesson_module_id")?.to_owned(),
            name: require_text(row, "name", "lesson_name")?.to_owned(),
            order_index: require_int(row, "orderIndex", Some(1), None, "lesson_order_index")?,
            source_created_at: created,
            source_updated_at: updated,
        };
        if !modules.contains_key(&lesson.module_external_id) {
            return Err(QBankImportError::InvalidPayload("unknown_lesson_module"));
        }
        if !orders.insert((lesson.module_external_id.clone(), lesson.order_index)) {
            return Err(QBankImportError::InvalidPayload("duplicate_lesson_order"));
        }
        if lessons.insert(lesson.external_id.clone(), lesson).is_some() {
            return Err(QBankImportError::InvalidPayload("duplicate_lesson"));
        }
    }

    Ok(lessons)
}

fn parse_cases(
    root: &JsonMap,
    questions: &BTreeMap<String, &JsonMap>,
) -> Result<ParsedCases, QBankImportError> {
    let groups = require_object_map(root, "cases", "case_groups")?;
    let items = require_object_map(root, "items", "case_items")?;

    let mut cases = BTreeMap::new();
    let mut by_question: BTreeMap<String, String> = BTreeMap::new();

    for (case_id, raw_group) in groups {
        validate_text(case_id, "case_id")?;
        let group = read_value_fields(
            raw_group,
            "case_group_fields",
            &["scenarioBase", "questionIds"],
            &[],
        )?;
        let scenario_base = require_text(group, "scenarioBase", "case_scenario_base")?.to_owned();
        let ids = require_strings(group, "questionIds", 3, Some(4), true, "case_question_ids")?;

        let mut members = Vec::with_capacity(ids.len());
        let mut projection_members = Vec::with_capacity(ids.len());

        for (idx, q_id) in ids.iter().enumerate() {
            if !questions.contains_key(q_id) {
                return Err(QBankImportError::InvalidPayload("unknown_case_question"));
            }
            let raw_item = items
                .get(q_id)
                .ok_or(QBankImportError::InvalidPayload("case_item_missing"))?;
            let item = read_value_fields(
                raw_item,
                "case_item_fields",
                &["caseGroupId", "caseStep", "caseTotalSteps", "stepNewInfo"],
                &[],
            )?;
            let ordinal = (idx + 1) as i64;
            expect_exact_str(item, "caseGroupId", case_id, "case_group_id")?;
            expect_exact_int(item, "caseStep", ordinal, "case_step")?;
            expect_exact_int(item, "caseTotalSteps", ids.len() as i64, "case_total_steps")?;
            let step_new_info = require_text(item, "stepNewInfo", "case_step_new_info")?.to_owned();

            let mut member_proj = JsonMap::new();
            member_proj.insert("ordinal".to_string(), StrictJsonValue::Int(ordinal));
            member_proj.insert(
                "questionId".to_string(),
                StrictJsonValue::String(q_id.clone()),
            );
            member_proj.insert(
                "stepNewInfo".to_string(),
                StrictJsonValue::String(step_new_info.clone()),
            );
            projection_members.push(StrictJsonValue::Object(member_proj));

            members.push(ImportCaseMember {
                question_external_id: q_id.clone(),
                step_ordinal: ordinal,
                step_new_info,
            });
        }

        let mut case_proj = JsonMap::new();
        case_proj.insert(
            "caseId".to_string(),
            StrictJsonValue::String(case_id.clone()),
        );
        case_proj.insert(
            "kind".to_string(),
            StrictJsonValue::String("case".to_string()),
        );
        case_proj.insert(
            "members".to_string(),
            StrictJsonValue::Array(projection_members),
        );
        case_proj.insert(
            "scenarioBase".to_string(),
            StrictJsonValue::String(scenario_base.clone()),
        );
        case_proj.insert(
            "version".to_string(),
            StrictJsonValue::Int(IMPORT_COMPARISON_VERSION),
        );
        let projection_value = StrictJsonValue::Object(case_proj);
        let canonical_projection = canonical_import_json(&projection_value)?;
        let presentation_sha256 = sha256_import_text(&canonical_projection);

        let snapshot = ImportCase {
            external_id: case_id.clone(),
            scenario_base,
            members,
            comparison_version: IMPORT_COMPARISON_VERSION,
            canonical_projection,
            presentation_sha256,
            projection_value,
        };
        cases.insert(case_id.clone(), snapshot);
        for q_id in ids {
            if by_question.insert(q_id, case_id.clone()).is_some() {
                return Err(QBankImportError::InvalidPayload("duplicate_case_membership"));
            }
        }
    }

    if items.len() != by_question.len() {
        return Err(QBankImportError::InvalidPayload("dangling_case_item"));
    }
    expect_exact_int(root, "totalCases", cases.len() as i64, "case_total_cases")?;
    expect_exact_int(
        root,
        "totalQuestions",
        by_question.len() as i64,
        "case_total_questions",
    )?;

    Ok((cases, by_question))
}

fn parse_media(
    root: &JsonMap,
    questions: &BTreeMap<String, &JsonMap>,
) -> Result<ParsedMedia, QBankImportError> {
    let mut assets = BTreeMap::new();
    let mut by_digest: BTreeMap<String, ImportMediaAsset> = BTreeMap::new();
    let mut paths_lower = BTreeSet::new();

    for raw in require_array(root, "assets", "media_assets")? {
        let row = read_value_fields(
            raw,
            "asset_fields",
            &[
                "id",
                "path",
                "mimeType",
                "width",
                "height",
                "sizeBytes",
                "sha256",
                "caption",
            ],
            &[],
        )?;
        let path = validate_member_claim_path(require_text(row, "path", "asset_path")?)?.to_owned();
        if !path.ends_with(".svg") || !paths_lower.insert(path.to_ascii_lowercase()) {
            return Err(QBankImportError::InvalidPayload("asset_path"));
        }
        expect_exact_str(row, "mimeType", "image/svg+xml", "asset_mime_type")?;
        let asset = ImportMediaAsset {
            id: require_text(row, "id", "asset_id")?.to_owned(),
            path,
            mime_type: "image/svg+xml".to_string(),
            width: require_int(row, "width", Some(1), None, "asset_width")?,
            height: require_int(row, "height", Some(1), None, "asset_height")?,
            size_bytes: require_int(row, "sizeBytes", Some(1), None, "asset_size_bytes")?,
            sha256: require_digest(row, "sha256", "asset_sha256")?.to_owned(),
            caption: require_text(row, "caption", "asset_caption")?.to_owned(),
        };
        if assets.insert(asset.id.clone(), asset.clone()).is_some() {
            return Err(QBankImportError::InvalidPayload("duplicate_asset"));
        }
        if let Some(prior) = by_digest.get(&asset.sha256) {
            if prior.size_bytes != asset.size_bytes
                || prior.width != asset.width
                || prior.height != asset.height
            {
                return Err(QBankImportError::InvalidPayload(
                    "asset_digest_metadata_conflict",
                ));
            }
        } else {
            by_digest.insert(asset.sha256.clone(), asset);
        }
    }

    let fallback_raw = require_object_map(root, "v12FallbackMap", "media_fallback_map")?;
    let mut fallback: BTreeMap<String, String> = BTreeMap::new();
    for (q_id, raw_asset_id) in fallback_raw {
        let asset_id = value_text(raw_asset_id, "fallback_asset")?;
        if !questions.contains_key(q_id) || !assets.contains_key(asset_id) {
            return Err(QBankImportError::InvalidPayload("dangling_fallback"));
        }
        fallback.insert(q_id.clone(), asset_id.to_owned());
    }

    let mut bindings_by_q: BTreeMap<String, BTreeMap<String, &JsonMap>> = BTreeMap::new();
    for raw in require_array(root, "bindings", "media_bindings")? {
        let row = read_value_fields(
            raw,
            "binding_fields",
            &[
                "questionId",
                "assetId",
                "path",
                "placement",
                "source",
                "fingerprint",
            ],
            &[],
        )?;
        let q_id = require_text(row, "questionId", "binding_question_id")?;
        let asset_id = require_text(row, "assetId", "binding_asset_id")?;
        let Some(asset) = assets.get(asset_id) else {
            return Err(QBankImportError::InvalidPayload("dangling_binding"));
        };
        if !questions.contains_key(q_id) {
            return Err(QBankImportError::InvalidPayload("dangling_binding"));
        }
        expect_exact_str(row, "path", &asset.path, "binding_path")?;
        expect_exact_str(row, "placement", "stem", "binding_placement")?;
        let _fp = require_digest(row, "fingerprint", "binding_fingerprint")?;
        let q_bindings = bindings_by_q.entry(q_id.to_owned()).or_default();
        if q_bindings.insert(asset_id.to_owned(), row).is_some() {
            return Err(QBankImportError::InvalidPayload("duplicate_binding"));
        }
    }

    let mut explicit_assets = BTreeSet::new();
    let mut used_assets = BTreeSet::new();
    let mut explicit_count = 0i64;
    let mut fallback_count = 0i64;
    let mut result: BTreeMap<String, Vec<ImportMediaBinding>> = BTreeMap::new();

    for (q_id, q_row) in questions {
        let explicit =
            require_strings(q_row, "stemImageIds", 0, Some(1), true, "question_stem_image_ids")?;
        let _expl_imgs = require_strings(
            q_row,
            "explanationImageIds",
            0,
            Some(0),
            false,
            "question_explanation_image_ids",
        )?;
        let fallback_id = fallback.get(q_id);
        if !explicit.is_empty() && fallback_id.is_some() {
            return Err(QBankImportError::InvalidPayload(
                "fallback_overrides_explicit",
            ));
        }
        let expected: Vec<&str> = match fallback_id {
            Some(id) => vec![id.as_str()],
            None => explicit.iter().map(String::as_str).collect(),
        };
        let q_bindings = bindings_by_q.get(q_id);
        let actual_len = q_bindings.map_or(0, BTreeMap::len);
        if actual_len != expected.len() {
            return Err(QBankImportError::InvalidPayload("binding_coverage"));
        }

        let mut media_list = Vec::with_capacity(expected.len());
        for asset_id in expected {
            let binding = q_bindings
                .and_then(|m| m.get(asset_id))
                .ok_or(QBankImportError::InvalidPayload("binding_disagreement"))?;
            let asset = assets
                .get(asset_id)
                .ok_or(QBankImportError::InvalidPayload("binding_disagreement"))?;
            let origin = if fallback_id.is_none() {
                "explicit"
            } else {
                "v12-fallback"
            };
            expect_exact_str(binding, "source", origin, "binding_source")?;
            if fallback_id.is_none() {
                explicit_assets.insert(asset_id.to_owned());
                explicit_count += 1;
            } else {
                fallback_count += 1;
            }
            used_assets.insert(asset_id.to_owned());
            let fingerprint =
                require_digest(binding, "fingerprint", "binding_fingerprint")?.to_owned();
            media_list.push(ImportMediaBinding {
                asset: asset.clone(),
                placement: "stem".to_string(),
                ordinal: (media_list.len() + 1) as i64,
                origin: origin.to_string(),
                producer_fingerprint: fingerprint,
            });
        }
        if !media_list.is_empty() {
            result.insert(q_id.clone(), media_list);
        }
    }

    if used_assets.len() != assets.len() {
        return Err(QBankImportError::InvalidPayload("unused_asset"));
    }
    expect_exact_int(root, "assetCount", assets.len() as i64, "media_asset_count")?;
    expect_exact_int(
        root,
        "explicitAssetCount",
        explicit_assets.len() as i64,
        "media_explicit_asset_count",
    )?;
    expect_exact_int(
        root,
        "explicitReferenceCount",
        explicit_count,
        "media_explicit_ref_count",
    )?;
    expect_exact_int(
        root,
        "v12FallbackCount",
        fallback_count,
        "media_v12_fallback_count",
    )?;
    expect_exact_int(
        root,
        "totalBindingCount",
        explicit_count + fallback_count,
        "media_total_binding_count",
    )?;

    Ok((assets, result))
}

fn verify_manifest_file_claims(
    manifest: &JsonMap,
    digests: &JsonMap,
    assets: &BTreeMap<String, ImportMediaAsset>,
) -> Result<(), QBankImportError> {
    let mut rows: BTreeMap<String, &JsonMap> = BTreeMap::new();
    let mut folded = BTreeSet::new();
    let mut json_digests = Vec::new();
    let mut documentation = 0usize;
    let mut images = 0usize;

    for raw in require_array(manifest, "files", "manifest_files")? {
        let row = read_value_fields(
            raw,
            "file_claim_fields",
            &["path", "sizeBytes", "sha256", "mimeType"],
            &[],
        )?;
        let path = validate_member_claim_path(require_text(row, "path", "file_claim_path")?)?;
        if !folded.insert(path.to_ascii_lowercase()) {
            return Err(QBankImportError::InvalidPayload("duplicate_member_claim"));
        }
        rows.insert(path.to_owned(), row);
        let _size = require_int(row, "sizeBytes", Some(1), None, "file_claim_size")?;
        let digest = require_digest(row, "sha256", "file_claim_sha256")?;
        let mime = require_text(row, "mimeType", "file_claim_mime")?;
        if mime == "application/json" && path.ends_with(".json") {
            json_digests.push(digest.to_owned());
        } else if mime == "text/markdown" && path.ends_with(".md") {
            documentation += 1;
        } else if mime == "image/svg+xml" && path.ends_with(".svg") {
            images += 1;
        } else {
            return Err(QBankImportError::InvalidPayload("unsupported_file_claim"));
        }
    }

    if json_digests.len() != 5 || documentation != 1 || images != assets.len() {
        return Err(QBankImportError::InvalidPayload("file_role_claim_coverage"));
    }

    let mut subsidiary = BTreeSet::new();
    for key in [
        "syncBundleSha256",
        "mediaManifestSha256",
        "revisionsIndexSha256",
    ] {
        let claim = require_digest(digests, key, "subsidiary_digest_claim")?;
        let count = json_digests.iter().filter(|d| d.as_str() == claim).count();
        if !subsidiary.insert(claim.to_owned()) || count != 1 {
            return Err(QBankImportError::InvalidPayload("subsidiary_digest_claim"));
        }
    }

    for asset in assets.values() {
        let row = rows
            .get(&asset.path)
            .copied()
            .ok_or(QBankImportError::InvalidPayload("missing_asset_file_claim"))?;
        expect_exact_str(row, "mimeType", &asset.mime_type, "asset_file_claim_mime")?;
        expect_exact_int(row, "sizeBytes", asset.size_bytes, "asset_file_claim_size")?;
        expect_exact_str(row, "sha256", &asset.sha256, "asset_file_claim_sha256")?;
    }

    Ok(())
}

fn parse_question(
    row: &JsonMap,
    entry: &JsonMap,
    source_ordinal: i64,
    modules: &BTreeMap<String, ImportModule>,
    lessons: &BTreeMap<String, ImportLesson>,
    case_snapshot: Option<&ImportCase>,
    media: &[ImportMediaBinding],
) -> Result<ImportQuestion, QBankImportError> {
    let id = require_text(row, "id", "question_id")?.to_owned();
    let module_id = require_text(row, "moduleId", "question_module_id")?;
    let lesson_id = require_text(row, "lessonId", "question_lesson_id")?;

    let module = modules
        .get(module_id)
        .ok_or(QBankImportError::InvalidPayload("question_taxonomy"))?;
    let lesson = lessons
        .get(lesson_id)
        .ok_or(QBankImportError::InvalidPayload("question_taxonomy"))?;
    if lesson.module_external_id != module.external_id {
        return Err(QBankImportError::InvalidPayload("question_taxonomy"));
    }

    expect_exact_str(entry, "moduleId", &module.external_id, "revision_module_id")?;
    expect_exact_str(entry, "lessonId", &lesson.external_id, "revision_lesson_id")?;
    expect_exact_str(
        entry,
        "lifecycle",
        "legacy-development",
        "revision_lifecycle",
    )?;

    let source_digest = require_digest(entry, "sourceRecordDigest", "revision_source_record_digest")?
        .to_owned();
    let source_revision_id =
        require_text(entry, "sourceRevisionId", "revision_source_id")?.to_owned();
    let live_revision_id = require_text(entry, "liveRevisionId", "revision_live_id")?.to_owned();

    let media_fingerprints =
        require_object_map(entry, "mediaFingerprints", "revision_media_fingerprints")?;
    let mut expected_fingerprints = JsonMap::new();
    for binding in media {
        expected_fingerprints.insert(
            binding.asset.id.clone(),
            StrictJsonValue::String(binding.producer_fingerprint.clone()),
        );
    }
    let producer_fingerprints_json = canonical_object_json(media_fingerprints)?;
    if producer_fingerprints_json != canonical_object_json(&expected_fingerprints)? {
        return Err(QBankImportError::InvalidPayload("media_fingerprint_mismatch"));
    }

    let (created_at, updated_at) = require_source_dates(row, "question_source_dates")?;
    expect_exact_str(row, "status", "published", "question_status")?;
    expect_exact_bool(row, "isSampleSeed", false, "question_is_sample_seed")?;
    let difficulty = require_int(row, "difficulty", Some(1), Some(5), "question_difficulty")?;
    let stem = require_text(row, "stem", "question_stem")?.to_owned();
    let tags = require_strings(row, "tags", 2, Some(10), false, "question_tags")?;
    let key_info_phrases = require_strings(
        row,
        "keyInfoPhrases",
        1,
        Some(5),
        false,
        "question_key_info_phrases",
    )?;
    let attending_tip = require_text(row, "attendingTip", "question_attending_tip")?.to_owned();
    let key_learning_point =
        require_text(row, "keyLearningPoint", "question_key_learning_point")?.to_owned();
    let reference_source =
        require_text(row, "referenceSource", "question_reference_source")?.to_owned();
    let stem_image_ids =
        require_strings(row, "stemImageIds", 0, None, false, "question_stem_image_ids")?;
    let explanation_image_ids = require_strings(
        row,
        "explanationImageIds",
        0,
        None,
        false,
        "question_explanation_image_ids",
    )?;

    let raw_options = require_array(row, "options", "question_options")?;
    if raw_options.len() != 4 {
        return Err(QBankImportError::InvalidPayload("option_count"));
    }
    const EXPECTED_OPTION_IDS: [&str; 4] = ["A", "B", "C", "D"];
    let mut options = Vec::with_capacity(4);
    for (idx, raw_opt) in raw_options.iter().enumerate() {
        let opt = read_value_fields(
            raw_opt,
            "option_fields",
            &["id", "text", "isCorrect", "rationale"],
            &[],
        )?;
        let expected_id = EXPECTED_OPTION_IDS[idx];
        expect_exact_str(opt, "id", expected_id, "option_id")?;
        options.push(ImportOption {
            source_option_id: expected_id.to_string(),
            ordinal: (idx + 1) as i64,
            text: require_text(opt, "text", "option_text")?.to_owned(),
            is_correct: require_bool(opt, "isCorrect", "option_is_correct")?,
            rationale: require_text(opt, "rationale", "option_rationale")?.to_owned(),
        });
    }
    if options.iter().filter(|o| o.is_correct).count() != 1 {
        return Err(QBankImportError::InvalidPayload("correct_option_count"));
    }

    let vitals_map = match row.get("vitals") {
        Some(v) => Some(parse_vitals(v)?),
        None => None,
    };

    if digest_canonical_object(row)? != source_digest {
        return Err(QBankImportError::InvalidPayload("source_record_digest"));
    }

    let mut evidence_map = JsonMap::new();
    for key in [
        "contentFingerprint",
        "academicFingerprint",
        "answerKeyFingerprint",
        "objectiveFingerprint",
    ] {
        let fp = require_digest(entry, key, "revision_fingerprint")?;
        evidence_map.insert(key.to_string(), StrictJsonValue::String(fp.to_owned()));
    }
    evidence_map.insert(
        "mediaFingerprints".to_string(),
        StrictJsonValue::Object(media_fingerprints.clone()),
    );
    evidence_map.insert(
        "stemImageIds".to_string(),
        string_vec_to_json(&stem_image_ids),
    );
    evidence_map.insert(
        "explanationImageIds".to_string(),
        string_vec_to_json(&explanation_image_ids),
    );
    let media_bindings_json: Vec<StrictJsonValue> = media
        .iter()
        .map(|b| {
            let mut m = JsonMap::new();
            m.insert(
                "assetId".to_string(),
                StrictJsonValue::String(b.asset.id.clone()),
            );
            m.insert(
                "fingerprint".to_string(),
                StrictJsonValue::String(b.producer_fingerprint.clone()),
            );
            m.insert("ordinal".to_string(), StrictJsonValue::Int(b.ordinal));
            m.insert(
                "path".to_string(),
                StrictJsonValue::String(b.asset.path.clone()),
            );
            m.insert(
                "placement".to_string(),
                StrictJsonValue::String(b.placement.clone()),
            );
            m.insert("source".to_string(), StrictJsonValue::String(b.origin.clone()));
            StrictJsonValue::Object(m)
        })
        .collect();
    evidence_map.insert(
        "mediaBindings".to_string(),
        StrictJsonValue::Array(media_bindings_json),
    );
    let evidence_json = canonical_object_json(&evidence_map)?;

    let tags_value = string_vec_to_json(&tags);
    let key_info_phrases_value = string_vec_to_json(&key_info_phrases);
    let stem_image_ids_value = string_vec_to_json(&stem_image_ids);
    let explanation_image_ids_value = string_vec_to_json(&explanation_image_ids);

    let tags_json = canonical_import_json(&tags_value)?;
    let key_info_phrases_json = canonical_import_json(&key_info_phrases_value)?;
    let stem_image_ids_json = canonical_import_json(&stem_image_ids_value)?;
    let explanation_image_ids_json = canonical_import_json(&explanation_image_ids_value)?;
    let vitals_json = match &vitals_map {
        Some(v) => Some(canonical_object_json(v)?),
        None => None,
    };

    let mut proj = JsonMap::new();
    proj.insert(
        "version".to_string(),
        StrictJsonValue::Int(IMPORT_COMPARISON_VERSION),
    );
    proj.insert(
        "kind".to_string(),
        StrictJsonValue::String("question".to_string()),
    );
    proj.insert(
        "questionType".to_string(),
        StrictJsonValue::String("single_best_answer".to_string()),
    );
    proj.insert(
        "sourceStatus".to_string(),
        StrictJsonValue::String("published".to_string()),
    );
    proj.insert("isSampleSeed".to_string(), StrictJsonValue::Bool(false));
    proj.insert("difficulty".to_string(), StrictJsonValue::Int(difficulty));
    proj.insert("stem".to_string(), StrictJsonValue::String(stem.clone()));
    proj.insert("tags".to_string(), tags_value);
    proj.insert("keyInfoPhrases".to_string(), key_info_phrases_value);
    if let Some(vitals) = vitals_map {
        proj.insert("vitals".to_string(), StrictJsonValue::Object(vitals));
    }
    proj.insert(
        "attendingTip".to_string(),
        StrictJsonValue::String(attending_tip.clone()),
    );
    proj.insert(
        "keyLearningPoint".to_string(),
        StrictJsonValue::String(key_learning_point.clone()),
    );
    proj.insert(
        "referenceSource".to_string(),
        StrictJsonValue::String(reference_source.clone()),
    );
    proj.insert(
        "options".to_string(),
        StrictJsonValue::Array(
            options
                .iter()
                .map(|o| {
                    let mut m = JsonMap::new();
                    m.insert(
                        "id".to_string(),
                        StrictJsonValue::String(o.source_option_id.clone()),
                    );
                    m.insert("isCorrect".to_string(), StrictJsonValue::Bool(o.is_correct));
                    m.insert("ordinal".to_string(), StrictJsonValue::Int(o.ordinal));
                    m.insert(
                        "rationale".to_string(),
                        StrictJsonValue::String(o.rationale.clone()),
                    );
                    m.insert("text".to_string(), StrictJsonValue::String(o.text.clone()));
                    StrictJsonValue::Object(m)
                })
                .collect(),
        ),
    );

    let mut module_proj = JsonMap::new();
    module_proj.insert("code".to_string(), StrictJsonValue::Int(module.code));
    module_proj.insert(
        "id".to_string(),
        StrictJsonValue::String(module.external_id.clone()),
    );
    module_proj.insert(
        "isSystemSeed".to_string(),
        StrictJsonValue::Bool(module.is_system_seed),
    );
    module_proj.insert(
        "name".to_string(),
        StrictJsonValue::String(module.name.clone()),
    );
    module_proj.insert(
        "orderIndex".to_string(),
        StrictJsonValue::Int(module.order_index),
    );
    proj.insert("module".to_string(), StrictJsonValue::Object(module_proj));

    let mut lesson_proj = JsonMap::new();
    lesson_proj.insert(
        "id".to_string(),
        StrictJsonValue::String(lesson.external_id.clone()),
    );
    lesson_proj.insert(
        "moduleId".to_string(),
        StrictJsonValue::String(lesson.module_external_id.clone()),
    );
    lesson_proj.insert(
        "name".to_string(),
        StrictJsonValue::String(lesson.name.clone()),
    );
    lesson_proj.insert(
        "orderIndex".to_string(),
        StrictJsonValue::Int(lesson.order_index),
    );
    proj.insert("lesson".to_string(), StrictJsonValue::Object(lesson_proj));

    proj.insert(
        "case".to_string(),
        match case_snapshot {
            Some(c) => c.projection_value.clone(),
            None => StrictJsonValue::Null,
        },
    );

    proj.insert(
        "media".to_string(),
        StrictJsonValue::Array(
            media
                .iter()
                .map(|b| {
                    let mut m = JsonMap::new();
                    m.insert(
                        "caption".to_string(),
                        StrictJsonValue::String(b.asset.caption.clone()),
                    );
                    m.insert("height".to_string(), StrictJsonValue::Int(b.asset.height));
                    m.insert(
                        "mimeType".to_string(),
                        StrictJsonValue::String(b.asset.mime_type.clone()),
                    );
                    m.insert("ordinal".to_string(), StrictJsonValue::Int(b.ordinal));
                    m.insert(
                        "placement".to_string(),
                        StrictJsonValue::String(b.placement.clone()),
                    );
                    m.insert(
                        "sha256".to_string(),
                        StrictJsonValue::String(b.asset.sha256.clone()),
                    );
                    m.insert(
                        "sizeBytes".to_string(),
                        StrictJsonValue::Int(b.asset.size_bytes),
                    );
                    m.insert("width".to_string(), StrictJsonValue::Int(b.asset.width));
                    StrictJsonValue::Object(m)
                })
                .collect(),
        ),
    );

    let canonical_projection = canonical_object_json(&proj)?;
    let presentation_sha256 = sha256_import_text(&canonical_projection);

    Ok(ImportQuestion {
        external_id: id,
        module_external_id: module.external_id.clone(),
        lesson_external_id: lesson.external_id.clone(),
        case_external_id: case_snapshot.map(|c| c.external_id.clone()),
        source_status: "published".to_string(),
        is_sample_seed: false,
        question_type: "single_best_answer".to_string(),
        difficulty,
        stem,
        tags,
        tags_json,
        key_info_phrases,
        key_info_phrases_json,
        vitals_json,
        stem_image_ids,
        stem_image_ids_json,
        explanation_image_ids,
        explanation_image_ids_json,
        attending_tip,
        key_learning_point,
        reference_source,
        options,
        media: media.to_vec(),
        claims: ImportQuestionClaims {
            source_ordinal,
            source_record_sha256: source_digest,
            source_revision_external_id: source_revision_id,
            live_revision_external_id: live_revision_id,
            academic_lifecycle: "legacy-development".to_string(),
            source_created_at: created_at,
            source_updated_at: updated_at,
            producer_fingerprints_json,
            evidence_json,
        },
        comparison_version: IMPORT_COMPARISON_VERSION,
        canonical_projection,
        presentation_sha256,
    })
}

fn parse_vitals(input: &StrictJsonValue) -> Result<JsonMap, QBankImportError> {
    const SCALAR_KEYS: [&str; 6] = ["rr", "bp", "temp", "hr", "spo2", "etco2"];
    let row = read_value_fields(
        input,
        "vitals_fields",
        &["enabled"],
        &["rr", "bp", "temp", "hr", "spo2", "etco2", "abgOrLabs"],
    )?;
    expect_exact_bool(row, "enabled", true, "vitals_enabled")?;
    for key in SCALAR_KEYS {
        if row.contains_key(key) {
            let _ = require_text(row, key, "vitals_scalar")?;
        }
    }
    if row.contains_key("abgOrLabs") {
        for raw_lab in require_array(row, "abgOrLabs", "vitals_abg_or_labs")? {
            let lab = read_value_fields(
                raw_lab,
                "vitals_lab_fields",
                &["flag", "label", "value"],
                &[],
            )?;
            for key in ["flag", "label", "value"] {
                let _ = require_text(lab, key, "vitals_lab_text")?;
            }
        }
    }
    Ok(row.clone())
}

fn string_vec_to_json(values: &[String]) -> StrictJsonValue {
    StrictJsonValue::Array(
        values
            .iter()
            .map(|s| StrictJsonValue::String(s.clone()))
            .collect(),
    )
}

fn read_value_fields<'a>(
    raw: &'a StrictJsonValue,
    code: &'static str,
    required: &[&str],
    optional: &[&str],
) -> Result<&'a JsonMap, QBankImportError> {
    let StrictJsonValue::Object(map) = raw else {
        return Err(QBankImportError::InvalidPayload(code));
    };
    read_exact_fields(map, code, required, optional)
}

fn read_exact_fields<'a>(
    map: &'a JsonMap,
    code: &'static str,
    required: &[&str],
    optional: &[&str],
) -> Result<&'a JsonMap, QBankImportError> {
    for &req in required {
        if !map.contains_key(req) {
            return Err(QBankImportError::InvalidPayload(code));
        }
    }
    for key in map.keys() {
        if !required.contains(&key.as_str()) && !optional.contains(&key.as_str()) {
            return Err(QBankImportError::InvalidPayload(code));
        }
    }
    Ok(map)
}

fn read_versioned_fields<'a>(
    map: &'a JsonMap,
    code: &'static str,
    required: &[&str],
) -> Result<&'a JsonMap, QBankImportError> {
    if !map.contains_key("schemaVersion") {
        return Err(QBankImportError::InvalidPayload(code));
    }
    for &req in required {
        if !map.contains_key(req) {
            return Err(QBankImportError::InvalidPayload(code));
        }
    }
    for key in map.keys() {
        if key != "schemaVersion" && !required.contains(&key.as_str()) {
            return Err(QBankImportError::InvalidPayload(code));
        }
    }
    expect_exact_int(map, "schemaVersion", 1, "schema_version")?;
    Ok(map)
}

fn require_object_map<'a>(
    map: &'a JsonMap,
    key: &str,
    code: &'static str,
) -> Result<&'a JsonMap, QBankImportError> {
    match map.get(key) {
        Some(StrictJsonValue::Object(inner)) => Ok(inner),
        _ => Err(QBankImportError::InvalidPayload(code)),
    }
}

fn require_object_fields<'a>(
    map: &'a JsonMap,
    key: &str,
    code: &'static str,
    required: &[&str],
    optional: &[&str],
) -> Result<&'a JsonMap, QBankImportError> {
    let obj = require_object_map(map, key, code)?;
    read_exact_fields(obj, code, required, optional)
}

fn require_array<'a>(
    map: &'a JsonMap,
    key: &str,
    code: &'static str,
) -> Result<&'a [StrictJsonValue], QBankImportError> {
    match map.get(key) {
        Some(StrictJsonValue::Array(items)) => Ok(items.as_slice()),
        _ => Err(QBankImportError::InvalidPayload(code)),
    }
}

fn value_text<'a>(val: &'a StrictJsonValue, code: &'static str) -> Result<&'a str, QBankImportError> {
    let StrictJsonValue::String(s) = val else {
        return Err(QBankImportError::InvalidPayload(code));
    };
    validate_text(s, code)?;
    Ok(s.as_str())
}

fn require_text<'a>(
    map: &'a JsonMap,
    key: &str,
    code: &'static str,
) -> Result<&'a str, QBankImportError> {
    let val = map.get(key).ok_or(QBankImportError::InvalidPayload(code))?;
    value_text(val, code)
}

fn require_int(
    map: &JsonMap,
    key: &str,
    min: Option<i64>,
    max: Option<i64>,
    code: &'static str,
) -> Result<i64, QBankImportError> {
    let Some(StrictJsonValue::Int(val)) = map.get(key) else {
        return Err(QBankImportError::InvalidPayload(code));
    };
    if let Some(m) = min
        && *val < m
    {
        return Err(QBankImportError::InvalidPayload(code));
    }
    if let Some(m) = max
        && *val > m
    {
        return Err(QBankImportError::InvalidPayload(code));
    }
    Ok(*val)
}

fn require_bool(
    map: &JsonMap,
    key: &str,
    code: &'static str,
) -> Result<bool, QBankImportError> {
    match map.get(key) {
        Some(StrictJsonValue::Bool(val)) => Ok(*val),
        _ => Err(QBankImportError::InvalidPayload(code)),
    }
}

fn expect_exact_str(
    map: &JsonMap,
    key: &str,
    expected: &str,
    code: &'static str,
) -> Result<(), QBankImportError> {
    match map.get(key) {
        Some(StrictJsonValue::String(s)) if s == expected => Ok(()),
        _ => Err(QBankImportError::InvalidPayload(code)),
    }
}

fn expect_exact_int(
    map: &JsonMap,
    key: &str,
    expected: i64,
    code: &'static str,
) -> Result<(), QBankImportError> {
    match map.get(key) {
        Some(StrictJsonValue::Int(v)) if *v == expected => Ok(()),
        _ => Err(QBankImportError::InvalidPayload(code)),
    }
}

fn expect_exact_bool(
    map: &JsonMap,
    key: &str,
    expected: bool,
    code: &'static str,
) -> Result<(), QBankImportError> {
    match map.get(key) {
        Some(StrictJsonValue::Bool(v)) if *v == expected => Ok(()),
        _ => Err(QBankImportError::InvalidPayload(code)),
    }
}

fn require_strings(
    map: &JsonMap,
    key: &str,
    min: usize,
    max: Option<usize>,
    unique: bool,
    code: &'static str,
) -> Result<Vec<String>, QBankImportError> {
    let raw_items = require_array(map, key, code)?;
    if raw_items.len() < min {
        return Err(QBankImportError::InvalidPayload(code));
    }
    if let Some(m) = max
        && raw_items.len() > m
    {
        return Err(QBankImportError::InvalidPayload(code));
    }
    let mut out = Vec::with_capacity(raw_items.len());
    let mut seen = BTreeSet::new();
    for raw in raw_items {
        let s = value_text(raw, code)?;
        if unique && !seen.insert(s) {
            return Err(QBankImportError::InvalidPayload(code));
        }
        out.push(s.to_owned());
    }
    Ok(out)
}

fn require_digest<'a>(
    map: &'a JsonMap,
    key: &str,
    code: &'static str,
) -> Result<&'a str, QBankImportError> {
    let val = require_text(map, key, code)?;
    if !is_lower_sha256_hex(val) {
        return Err(QBankImportError::InvalidPayload(code));
    }
    Ok(val)
}

pub(crate) fn is_lower_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn validate_text(s: &str, code: &'static str) -> Result<(), QBankImportError> {
    if s.trim().is_empty() {
        return Err(QBankImportError::InvalidPayload(code));
    }
    if has_unsafe_controls(s) {
        return Err(QBankImportError::InvalidPayload("unsafe_control_chars"));
    }
    if has_active_markup(s) {
        return Err(QBankImportError::InvalidPayload("active_markup"));
    }
    Ok(())
}

fn has_unsafe_controls(s: &str) -> bool {
    s.chars().any(|ch| {
        let cp = ch as u32;
        matches!(
            cp,
            0x0000..=0x0008
                | 0x000B
                | 0x000C
                | 0x000E..=0x001F
                | 0x007F
                | 0x202A..=0x202E
                | 0x2066..=0x2069
        )
    })
}

/// Detects active HTML/XML markup (`<(?:/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^<>]*)?\s*/?>|[!?])`)
/// while permitting normal clinical inequalities like `"SpO2 < 90%"` or `"pH < 7.35"`.
fn has_active_markup(s: &str) -> bool {
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            let mut pos = i + 1;
            if let Some(&next) = bytes.get(pos) {
                if next == b'!' || next == b'?' {
                    return true;
                }
                if next == b'/' {
                    pos += 1;
                }
                if bytes.get(pos).is_some_and(u8::is_ascii_alphabetic) {
                    pos += 1;
                    while bytes
                        .get(pos)
                        .is_some_and(|&b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'-'))
                    {
                        pos += 1;
                    }
                    if let Some(&after_name) = bytes.get(pos) {
                        if after_name == b'>' {
                            return true;
                        }
                        if after_name == b'/' && bytes.get(pos + 1) == Some(&b'>') {
                            return true;
                        }
                        if is_ascii_whitespace_byte(after_name) {
                            let mut scan = pos + 1;
                            while let Some(&b) = bytes.get(scan) {
                                if b == b'>' {
                                    return true;
                                }
                                if b == b'<' {
                                    break;
                                }
                                scan += 1;
                            }
                        }
                    }
                }
            }
        }
        i += 1;
    }
    false
}

fn is_ascii_whitespace_byte(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0B | 0x0C)
}

fn validate_member_claim_path(path: &str) -> Result<&str, QBankImportError> {
    if path.is_empty() || path.len() > 240 {
        return Err(QBankImportError::InvalidPayload("unsafe_member_claim"));
    }
    for seg in path.split('/') {
        if !is_valid_archive_segment(seg) {
            return Err(QBankImportError::InvalidPayload("unsafe_member_claim"));
        }
    }
    Ok(path)
}

pub(crate) fn is_valid_archive_segment(seg: &str) -> bool {
    let bytes = seg.as_bytes();
    if bytes.is_empty() || seg.ends_with('.') {
        return false;
    }
    if !(bytes[0].is_ascii_alphanumeric() || bytes[0] == b'_') {
        return false;
    }
    if !bytes[1..]
        .iter()
        .all(|&b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return false;
    }
    !is_windows_reserved_device_name(seg)
}

pub(crate) fn is_windows_reserved_device_name(seg: &str) -> bool {
    let stem = seg.split('.').next().unwrap_or("");
    let lower = stem.to_ascii_lowercase();
    if matches!(lower.as_str(), "con" | "prn" | "aux" | "nul") {
        return true;
    }
    if let Some(rest) = lower.strip_prefix("com").or_else(|| lower.strip_prefix("lpt")) {
        return rest.len() == 1 && rest.as_bytes()[0].is_ascii_digit();
    }
    false
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct UtcInstant {
    utc_seconds: i64,
    trimmed_frac: String,
}

fn require_zoned_date(
    map: &JsonMap,
    key: &str,
    code: &'static str,
) -> Result<(String, UtcInstant), QBankImportError> {
    let raw = require_text(map, key, code)?;
    let instant = parse_zoned_date(raw).ok_or(QBankImportError::InvalidPayload(code))?;
    Ok((raw.to_owned(), instant))
}

fn require_source_dates(
    map: &JsonMap,
    code: &'static str,
) -> Result<(String, String), QBankImportError> {
    let (created, created_instant) = require_zoned_date(map, "createdAt", code)?;
    let (updated, updated_instant) = require_zoned_date(map, "updatedAt", code)?;
    if !matches!(map.get("deletedAt"), Some(StrictJsonValue::Null))
        || updated_instant < created_instant
    {
        return Err(QBankImportError::InvalidPayload(code));
    }
    Ok((created, updated))
}

fn parse_zoned_date(s: &str) -> Option<UtcInstant> {
    // Expected: YYYY-MM-DDTHH:MM:SS(.digits)?(Z|[+-]HH:MM)
    let b = s.as_bytes();
    if b.len() < 20 {
        return None;
    }
    if b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let year: i64 = parse_fixed_digits(&b[0..4])?;
    let month: u8 = parse_fixed_digits(&b[5..7])? as u8;
    let day: u8 = parse_fixed_digits(&b[8..10])? as u8;
    let hour: i64 = parse_fixed_digits(&b[11..13])?;
    let minute: i64 = parse_fixed_digits(&b[14..16])?;
    let second: i64 = parse_fixed_digits(&b[17..19])?;

    if !(1..=12).contains(&month) {
        return None;
    }
    let max_day = days_in_month(year, month);
    if day < 1 || day > max_day || hour > 23 || minute > 59 || second > 59 {
        return None;
    }

    let mut pos = 19;
    let mut trimmed_frac = String::new();
    if b.get(pos) == Some(&b'.') {
        pos += 1;
        let frac_start = pos;
        while b.get(pos).is_some_and(u8::is_ascii_digit) {
            pos += 1;
        }
        if pos == frac_start {
            return None;
        }
        let frac_str = std::str::from_utf8(&b[frac_start..pos]).ok()?;
        trimmed_frac = frac_str.trim_end_matches('0').to_owned();
    }

    let offset_seconds: i64 = match b.get(pos) {
        Some(&b'Z') => {
            pos += 1;
            0
        }
        Some(&b'+') | Some(&b'-') => {
            let sign = if b[pos] == b'+' { 1 } else { -1 };
            pos += 1;
            if b.len() != pos + 5 || b[pos + 2] != b':' {
                return None;
            }
            let off_h = parse_fixed_digits(&b[pos..pos + 2])?;
            let off_m = parse_fixed_digits(&b[pos + 3..pos + 5])?;
            if off_h > 23 || off_m > 59 {
                return None;
            }
            pos += 5;
            sign * (off_h * 3600 + off_m * 60)
        }
        _ => return None,
    };

    if pos != b.len() {
        return None;
    }

    let days = days_from_civil(year, i64::from(month), i64::from(day));
    let utc_seconds = days * 86_400 + hour * 3600 + minute * 60 + second - offset_seconds;

    Some(UtcInstant {
        utc_seconds,
        trimmed_frac,
    })
}

fn parse_fixed_digits(slice: &[u8]) -> Option<i64> {
    if slice.is_empty() || !slice.iter().all(u8::is_ascii_digit) {
        return None;
    }
    std::str::from_utf8(slice).ok()?.parse::<i64>().ok()
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

fn days_in_month(year: i64, month: u8) -> u8 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap_year(year) {
                29
            } else {
                28
            }
        }
        _ => 0,
    }
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}
