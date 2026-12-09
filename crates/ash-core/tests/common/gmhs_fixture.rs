#![allow(dead_code)]

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::Path;

use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use zip::CompressionMethod;
use zip::write::SimpleFileOptions;

pub const FIXTURE_MANIFEST: &str = r#"{
  "format": "GMHS_MASTER_QBANK_PACKAGE_V1",
  "packageVersion": "1.0.0",
  "catalogId": "LAB-CATALOG",
  "catalogVersion": 1,
  "scope": "active-only",
  "exportedAt": "2030-01-01T00:00:00Z",
  "approvedCatalogDigest": "8dd7ffba0de77812a24ddea8ca252eac8b01567bb0afe69dfa4cf46aea7a6a5c",
  "sourceSeed": {
    "locator": "synthetic-marker",
    "gzipSha256": "2bcf0d3d9491c1daa4599d7dc9460d6cc893c54e1434f889f70ec2eb6f277238",
    "decodedSha256": "6a26693715fec488b4c39ee4ca27cdcd66ffc75b8f8d690c3d8319badaf60bf3",
    "sourceQuestionCount": 5
  },
  "excludedQuarantineIds": [],
  "academicStatus": {
    "official": 0,
    "legacyDevelopment": 5,
    "quarantinedIncluded": 0,
    "draftsIncluded": 0
  },
  "counts": {
    "modules": 2,
    "lessons": 2,
    "questions": 5,
    "caseGroups": 1,
    "caseMembers": 3,
    "svgAssets": 2,
    "explicitMediaAssets": 1,
    "explicitMediaReferences": 1,
    "v12FallbackMediaReferences": 1,
    "totalMediaBindings": 2,
    "exactPinsVerified": 0
  },
  "digests": {
    "taxonomyDigest": "7655f3edb202f35fcc7fa88fbc8f4cf77e8535d57f9f8d81cdbcee78b87b7fd3",
    "caseRegistryDigest": "f1de39b5931dcadb21825cd8744116c45b5381ca36b59d01eb3f285364d59e46",
    "syncBundleSha256": "4b8b51961e9095f5e05fe7f44aaaee8cae8a1754fe3cf28643c8c7585172fd90",
    "mediaManifestSha256": "78cbb565a5f141f179d2339579444e474b09f0bd1e7478ad3afe7605831dd5bf",
    "revisionsIndexSha256": "de33fda8fb13679ffd284fa011b4116fb191a8d9142f719f7543cc055f412cd3"
  },
  "files": [
    {
      "path": "case-registry.json",
      "sizeBytes": 730,
      "sha256": "5cee3d59fb91d4f1731286758fe8496facbd1d58c1cf8d341ac6a3278bde0f5a",
      "mimeType": "application/json"
    },
    {
      "path": "fixture-description.md",
      "sizeBytes": 46,
      "sha256": "f18ef1e77ad60ac5409fed7e8226e264a39a97984520c7d9360b38e601ac7da4",
      "mimeType": "text/markdown"
    },
    {
      "path": "images/shape-1.svg",
      "sizeBytes": 153,
      "sha256": "2e2c111b643209d7e78838af3e93142194c4b502531cb5a9b4aa7d0b39fab9b0",
      "mimeType": "image/svg+xml"
    },
    {
      "path": "images/shape-2.svg",
      "sizeBytes": 153,
      "sha256": "3ed2213ebca7f68c8bdf1646d5347a44b53830a53f3a20ce67053a272b465434",
      "mimeType": "image/svg+xml"
    },
    {
      "path": "media-manifest.json",
      "sizeBytes": 1329,
      "sha256": "78cbb565a5f141f179d2339579444e474b09f0bd1e7478ad3afe7605831dd5bf",
      "mimeType": "application/json"
    },
    {
      "path": "revisions-index.json",
      "sizeBytes": 3996,
      "sha256": "de33fda8fb13679ffd284fa011b4116fb191a8d9142f719f7543cc055f412cd3",
      "mimeType": "application/json"
    },
    {
      "path": "sync-bundle.json",
      "sizeBytes": 9208,
      "sha256": "4b8b51961e9095f5e05fe7f44aaaee8cae8a1754fe3cf28643c8c7585172fd90",
      "mimeType": "application/json"
    },
    {
      "path": "taxonomy.json",
      "sizeBytes": 1135,
      "sha256": "5bfceebc468b91d0425d3d28a8a7bb4d7e032b6449135f769482ebaea1a19eab",
      "mimeType": "application/json"
    }
  ],
  "contentDigest": "3e3398fdc25b1b902c7b6bfc591237e9f22aee7d95102b66f575019963b7d36f"
}"#;

pub const FIXTURE_SYNC_BUNDLE: &str = r#"{
  "schemaVersion": 1,
  "appIdentifier": "synthetic-lab",
  "exportedAt": "2030-01-01T00:00:00Z",
  "deviceHint": "synthetic",
  "payload": {
    "modules": [
      {
        "id": "LAB-M1",
        "code": 1,
        "name": "Shape class 1",
        "isSystemSeed": false,
        "orderIndex": 1,
        "createdAt": "2030-01-01T00:00:00Z",
        "updatedAt": "2030-01-01T00:00:00Z",
        "deletedAt": null
      },
      {
        "id": "LAB-M2",
        "code": 2,
        "name": "Shape class 2",
        "isSystemSeed": false,
        "orderIndex": 2,
        "createdAt": "2030-01-01T00:00:00Z",
        "updatedAt": "2030-01-01T00:00:00Z",
        "deletedAt": null
      }
    ],
    "lessons": [
      {
        "id": "LAB-L1",
        "moduleId": "LAB-M1",
        "name": "Pattern lab 1",
        "orderIndex": 1,
        "createdAt": "2030-01-01T00:00:00Z",
        "updatedAt": "2030-01-01T00:00:00Z",
        "deletedAt": null
      },
      {
        "id": "LAB-L2",
        "moduleId": "LAB-M2",
        "name": "Pattern lab 2",
        "orderIndex": 1,
        "createdAt": "2030-01-01T00:00:00Z",
        "updatedAt": "2030-01-01T00:00:00Z",
        "deletedAt": null
      }
    ],
    "questions": [
      {
        "id": "LAB-Q1",
        "status": "published",
        "isSampleSeed": false,
        "moduleId": "LAB-M2",
        "lessonId": "LAB-L2",
        "tags": ["abstract", "synthetic"],
        "difficulty": 1,
        "stem": "Identify the mock pattern 1. Mô hình, e\u0301, \uD83D\uDFE6.",
        "keyInfoPhrases": ["mock", "pattern 1"],
        "stemImageIds": ["LAB-A1"],
        "attendingTip": "Compare the drawn shapes.",
        "options": [
          {"id": "A", "text": "Synthetic option A", "isCorrect": false, "rationale": "Fixture rationale A."},
          {"id": "B", "text": "Synthetic option B", "isCorrect": true, "rationale": "Fixture rationale B."},
          {"id": "C", "text": "Synthetic option C", "isCorrect": false, "rationale": "Fixture rationale C."},
          {"id": "D", "text": "Synthetic option D", "isCorrect": false, "rationale": "Fixture rationale D."}
        ],
        "keyLearningPoint": "For the fixture, follow the explicit flag.",
        "explanationImageIds": [],
        "referenceSource": "Synthetic shape handbook, table A.",
        "createdAt": "2030-01-01T00:00:00Z",
        "updatedAt": "2030-01-01T00:00:00Z",
        "deletedAt": null
      },
      {
        "id": "LAB-Q2",
        "status": "published",
        "isSampleSeed": false,
        "moduleId": "LAB-M1",
        "lessonId": "LAB-L1",
        "tags": ["abstract", "synthetic"],
        "difficulty": 2,
        "stem": "Identify the mock pattern 2. Mô hình, e\u0301, \uD83D\uDFE6.",
        "keyInfoPhrases": ["mock", "pattern 2"],
        "stemImageIds": [],
        "attendingTip": "Compare the drawn shapes.",
        "options": [
          {"id": "A", "text": "Synthetic option A", "isCorrect": false, "rationale": "Fixture rationale A."},
          {"id": "B", "text": "Synthetic option B", "isCorrect": false, "rationale": "Fixture rationale B."},
          {"id": "C", "text": "Synthetic option C", "isCorrect": true, "rationale": "Fixture rationale C."},
          {"id": "D", "text": "Synthetic option D", "isCorrect": false, "rationale": "Fixture rationale D."}
        ],
        "keyLearningPoint": "For the fixture, follow the explicit flag.",
        "explanationImageIds": [],
        "referenceSource": "Synthetic shape handbook, table A.",
        "createdAt": "2030-01-01T00:00:00Z",
        "updatedAt": "2030-01-01T00:00:00Z",
        "deletedAt": null,
        "vitals": {"enabled": true, "abgOrLabs": []}
      },
      {
        "id": "LAB-Q3",
        "status": "published",
        "isSampleSeed": false,
        "moduleId": "LAB-M2",
        "lessonId": "LAB-L2",
        "tags": ["abstract", "synthetic"],
        "difficulty": 3,
        "stem": "Identify the mock pattern 3. Mô hình, e\u0301, \uD83D\uDFE6.",
        "keyInfoPhrases": ["mock", "pattern 3"],
        "stemImageIds": [],
        "attendingTip": "Compare the drawn shapes.",
        "options": [
          {"id": "A", "text": "Synthetic option A", "isCorrect": false, "rationale": "Fixture rationale A."},
          {"id": "B", "text": "Synthetic option B", "isCorrect": false, "rationale": "Fixture rationale B."},
          {"id": "C", "text": "Synthetic option C", "isCorrect": false, "rationale": "Fixture rationale C."},
          {"id": "D", "text": "Synthetic option D", "isCorrect": true, "rationale": "Fixture rationale D."}
        ],
        "keyLearningPoint": "For the fixture, follow the explicit flag.",
        "explanationImageIds": [],
        "referenceSource": "Synthetic shape handbook, table A.",
        "createdAt": "2030-01-01T00:00:00Z",
        "updatedAt": "2030-01-01T00:00:00Z",
        "deletedAt": null,
        "vitals": {
          "enabled": true,
          "abgOrLabs": [{"flag": "demo", "label": "vector length", "value": "3 units"}]
        }
      },
      {
        "id": "LAB-Q4",
        "status": "published",
        "isSampleSeed": false,
        "moduleId": "LAB-M1",
        "lessonId": "LAB-L1",
        "tags": ["abstract", "synthetic"],
        "difficulty": 4,
        "stem": "Identify the mock pattern 4. Mô hình, e\u0301, \uD83D\uDFE6.",
        "keyInfoPhrases": ["mock", "pattern 4"],
        "stemImageIds": [],
        "attendingTip": "Compare the drawn shapes.",
        "options": [
          {"id": "A", "text": "Synthetic option A", "isCorrect": true, "rationale": "Fixture rationale A."},
          {"id": "B", "text": "Synthetic option B", "isCorrect": false, "rationale": "Fixture rationale B."},
          {"id": "C", "text": "Synthetic option C", "isCorrect": false, "rationale": "Fixture rationale C."},
          {"id": "D", "text": "Synthetic option D", "isCorrect": false, "rationale": "Fixture rationale D."}
        ],
        "keyLearningPoint": "For the fixture, follow the explicit flag.",
        "explanationImageIds": [],
        "referenceSource": "Synthetic shape handbook, table A.",
        "createdAt": "2030-01-01T00:00:00Z",
        "updatedAt": "2030-01-01T00:00:00Z",
        "deletedAt": null
      },
      {
        "id": "LAB-Q5",
        "status": "published",
        "isSampleSeed": false,
        "moduleId": "LAB-M2",
        "lessonId": "LAB-L2",
        "tags": ["abstract", "synthetic"],
        "difficulty": 5,
        "stem": "Identify the mock pattern 5. Mô hình, e\u0301, \uD83D\uDFE6.",
        "keyInfoPhrases": ["mock", "pattern 5"],
        "stemImageIds": [],
        "attendingTip": "Compare the drawn shapes.",
        "options": [
          {"id": "A", "text": "Synthetic option A", "isCorrect": false, "rationale": "Fixture rationale A."},
          {"id": "B", "text": "Synthetic option B", "isCorrect": true, "rationale": "Fixture rationale B."},
          {"id": "C", "text": "Synthetic option C", "isCorrect": false, "rationale": "Fixture rationale C."},
          {"id": "D", "text": "Synthetic option D", "isCorrect": false, "rationale": "Fixture rationale D."}
        ],
        "keyLearningPoint": "For the fixture, follow the explicit flag.",
        "explanationImageIds": [],
        "referenceSource": "Synthetic shape handbook, table A.",
        "createdAt": "2030-01-01T00:00:00Z",
        "updatedAt": "2030-01-01T00:00:00Z",
        "deletedAt": null,
        "vitals": {"enabled": true}
      }
    ],
    "mediaBlobs": [],
    "attempts": [],
    "questionUserStates": [],
    "sessions": [],
    "referenceItems": []
  }
}"#;

pub const FIXTURE_CASE_REGISTRY: &str = r#"{
  "schemaVersion": 1,
  "totalCases": 1,
  "totalQuestions": 3,
  "cases": {
    "LAB-CASE": {
      "scenarioBase": "A row of three synthetic geometry exercises.",
      "questionIds": ["LAB-Q1", "LAB-Q2", "LAB-Q3"]
    }
  },
  "items": {
    "LAB-Q1": {
      "caseGroupId": "LAB-CASE",
      "caseStep": 1,
      "caseTotalSteps": 3,
      "stepNewInfo": "Open geometric tile 1."
    },
    "LAB-Q2": {
      "caseGroupId": "LAB-CASE",
      "caseStep": 2,
      "caseTotalSteps": 3,
      "stepNewInfo": "Open geometric tile 2."
    },
    "LAB-Q3": {
      "caseGroupId": "LAB-CASE",
      "caseStep": 3,
      "caseTotalSteps": 3,
      "stepNewInfo": "Open geometric tile 3."
    }
  }
}"#;

pub const FIXTURE_MEDIA_MANIFEST: &str = r#"{
  "schemaVersion": 1,
  "assetCount": 2,
  "explicitAssetCount": 1,
  "explicitReferenceCount": 1,
  "v12FallbackCount": 1,
  "totalBindingCount": 2,
  "v12FallbackMap": {
    "LAB-Q4": "LAB-A2"
  },
  "assets": [
    {
      "id": "LAB-A1",
      "path": "images/shape-1.svg",
      "mimeType": "image/svg+xml",
      "width": 720,
      "height": 360,
      "sizeBytes": 153,
      "sha256": "2e2c111b643209d7e78838af3e93142194c4b502531cb5a9b4aa7d0b39fab9b0",
      "caption": "Synthetic square 1"
    },
    {
      "id": "LAB-A2",
      "path": "images/shape-2.svg",
      "mimeType": "image/svg+xml",
      "width": 720,
      "height": 360,
      "sizeBytes": 153,
      "sha256": "3ed2213ebca7f68c8bdf1646d5347a44b53830a53f3a20ce67053a272b465434",
      "caption": "Synthetic square 2"
    }
  ],
  "bindings": [
    {
      "questionId": "LAB-Q1",
      "assetId": "LAB-A1",
      "path": "images/shape-1.svg",
      "placement": "stem",
      "source": "explicit",
      "fingerprint": "2f0117031896ecf7b9ddfa3c62f0e9ebacc07e689e114acf46c93472b6ed5a58"
    },
    {
      "questionId": "LAB-Q4",
      "assetId": "LAB-A2",
      "path": "images/shape-2.svg",
      "placement": "stem",
      "source": "v12-fallback",
      "fingerprint": "e92c95bbf801f9c689b267b6fec84a91434879a0c0f7e3bb7c6ed0f3022d6930"
    }
  ]
}"#;

pub const FIXTURE_REVISIONS_INDEX: &str = r#"{
  "schemaVersion": 1,
  "catalogId": "LAB-CATALOG",
  "catalogVersion": 1,
  "scope": "active-only",
  "questionCount": 5,
  "entries": [
    {
      "id": "LAB-Q1",
      "moduleId": "LAB-M2",
      "lessonId": "LAB-L2",
      "lifecycle": "legacy-development",
      "sourceRecordDigest": "dfef34788c082986f0c0f1d06a53f278e5ef0f4c14832f781c6637df853bf52b",
      "sourceRevisionId": "LAB-Q1-original",
      "liveRevisionId": "LAB-Q1-live",
      "contentFingerprint": "d7941fa1a896b867a4f34a9aec602102b50c1c001c73795e11a9b3e5e85e8c1b",
      "academicFingerprint": "0240284fd788723a00e80ff5571af513e857de2c7d36492bb48d208dc9456b55",
      "answerKeyFingerprint": "14985a036608bd7559a9197fa2ae9d69e025251bf343b7d1a236c167c295f598",
      "objectiveFingerprint": "84630b1d0b3bf4afb2f6a4678642d89b8c9309ad8733f3b8fa3e03b6af1bb85f",
      "mediaFingerprints": {
        "LAB-A1": "2f0117031896ecf7b9ddfa3c62f0e9ebacc07e689e114acf46c93472b6ed5a58"
      }
    },
    {
      "id": "LAB-Q2",
      "moduleId": "LAB-M1",
      "lessonId": "LAB-L1",
      "lifecycle": "legacy-development",
      "sourceRecordDigest": "b77da40865f57b5be064d3e17cd8fbf3d7c8cd317ec5559cf5e3de6aaa16f2f6",
      "sourceRevisionId": "LAB-Q2-original",
      "liveRevisionId": "LAB-Q2-original",
      "contentFingerprint": "8f30f994d920556ea679ef405d7637b72a2e5a4de1a9fa81cff4579f3d87c14e",
      "academicFingerprint": "586523bb4eb5619b81ee060e99affd2f010a4b7bfd10db1d6c9b25feb1ce6c2d",
      "answerKeyFingerprint": "3fd7bedb9cf8b522cd5281f3f091a4984152c5d0c5abaf0bf8a37bc02d12205e",
      "objectiveFingerprint": "50be1d7f70764d612cb9605080352f0c6b923b3bd07eeea78c85a28a1725ea94",
      "mediaFingerprints": {}
    },
    {
      "id": "LAB-Q3",
      "moduleId": "LAB-M2",
      "lessonId": "LAB-L2",
      "lifecycle": "legacy-development",
      "sourceRecordDigest": "18c2b9de74466ef16ab640ce99ed9fcb4fb1fa34b8d0ba2017823dacb3418686",
      "sourceRevisionId": "LAB-Q3-original",
      "liveRevisionId": "LAB-Q3-original",
      "contentFingerprint": "12ca091ffb4287b4d043779581d714d75497ac40c509842784c2e6b18e8981ef",
      "academicFingerprint": "db268482466393ea7b498712eb4344ac6cd739c57c519769edc53462fb6e1190",
      "answerKeyFingerprint": "011ad53f2d20becb71987f21fb102fadfbb0428c5fe4e899934be5e35808afb7",
      "objectiveFingerprint": "010e88ef55ad66e64cf72eccdf6967c7ea212bb9cdbcada41cde6bb7329e6a83",
      "mediaFingerprints": {}
    },
    {
      "id": "LAB-Q4",
      "moduleId": "LAB-M1",
      "lessonId": "LAB-L1",
      "lifecycle": "legacy-development",
      "sourceRecordDigest": "30cd2cf64990e8f475c2c83e584d8f7b4676d94b0a6f0afa6cc07c57f818fd6e",
      "sourceRevisionId": "LAB-Q4-original",
      "liveRevisionId": "LAB-Q4-live",
      "contentFingerprint": "be60083ab90df092f6349d74ecc4de91fa974a483d7757894f44f8b23e3b52b7",
      "academicFingerprint": "8317d1265746f299dae5c27f425dbe58ec00ed2fecc83770e9523203ffd982dc",
      "answerKeyFingerprint": "ba9a331ac53986d4f632a682c1187a69080a462be9595b158e2a2f6a8abfb29e",
      "objectiveFingerprint": "a77fec3a4c9d5a5cef45404d50ca165355b214e9118325f83074a443438b4c19",
      "mediaFingerprints": {
        "LAB-A2": "e92c95bbf801f9c689b267b6fec84a91434879a0c0f7e3bb7c6ed0f3022d6930"
      }
    },
    {
      "id": "LAB-Q5",
      "moduleId": "LAB-M2",
      "lessonId": "LAB-L2",
      "lifecycle": "legacy-development",
      "sourceRecordDigest": "aeb2074b874c6350ee6c7d9f63db110653dcc5bd9b368705dbb82c7b93a03db9",
      "sourceRevisionId": "LAB-Q5-original",
      "liveRevisionId": "LAB-Q5-original",
      "contentFingerprint": "d2cb05d1a893c28ddf2c75c098d52ad89d0d66c4a9be7d76b4013a2e8a10b322",
      "academicFingerprint": "7b6c78c9ac5ab57e4382ed47c472cc5b9ccd54d385cf3af61cad6e51eb402f29",
      "answerKeyFingerprint": "08a11a6b876279bcbde5d55f9c6074f0b79ffacb715926d23f8ef3d77b7cc210",
      "objectiveFingerprint": "2723783216a4d277a0503623a9a06acfa082f699f900d247169ac99554d3b4f0",
      "mediaFingerprints": {}
    }
  ]
}"#;

pub const FIXTURE_TAXONOMY: &str = r#"{
  "schemaVersion": 1,
  "moduleCount": 2,
  "lessonCount": 2,
  "taxonomyDigest": "7655f3edb202f35fcc7fa88fbc8f4cf77e8535d57f9f8d81cdbcee78b87b7fd3",
  "modules": [
    {
      "id": "LAB-M1",
      "code": 1,
      "name": "Shape class 1",
      "isSystemSeed": false,
      "orderIndex": 1,
      "createdAt": "2030-01-01T00:00:00Z",
      "updatedAt": "2030-01-01T00:00:00Z",
      "deletedAt": null
    },
    {
      "id": "LAB-M2",
      "code": 2,
      "name": "Shape class 2",
      "isSystemSeed": false,
      "orderIndex": 2,
      "createdAt": "2030-01-01T00:00:00Z",
      "updatedAt": "2030-01-01T00:00:00Z",
      "deletedAt": null
    }
  ],
  "lessons": [
    {
      "id": "LAB-L1",
      "moduleId": "LAB-M1",
      "name": "Pattern lab 1",
      "orderIndex": 1,
      "createdAt": "2030-01-01T00:00:00Z",
      "updatedAt": "2030-01-01T00:00:00Z",
      "deletedAt": null
    },
    {
      "id": "LAB-L2",
      "moduleId": "LAB-M2",
      "name": "Pattern lab 2",
      "orderIndex": 1,
      "createdAt": "2030-01-01T00:00:00Z",
      "updatedAt": "2030-01-01T00:00:00Z",
      "deletedAt": null
    }
  ]
}"#;

const FIXTURE_SHAPE_1: &str = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"720\" height=\"360\" viewBox=\"0 0 720 360\"><rect x=\"10\" y=\"20\" width=\"80\" height=\"80\" fill=\"#245567\"/></svg>\n";
const FIXTURE_SHAPE_2: &str = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"720\" height=\"360\" viewBox=\"0 0 720 360\"><rect x=\"20\" y=\"20\" width=\"80\" height=\"80\" fill=\"#245567\"/></svg>\n";
const FIXTURE_DESCRIPTION: &str = "# Generated synthetic package\n\nGeometry only.\n";
const FIXTURE_CHECKS: &str = "Synthetic geometry only.\n";

#[derive(Debug, Clone)]
pub struct SyntheticZipMember {
    pub name: String,
    pub bytes: Vec<u8>,
    pub deflate: bool,
    pub declared_size_override: Option<u32>,
}

impl SyntheticZipMember {
    pub fn new(name: impl Into<String>, bytes: impl Into<Vec<u8>>) -> Self {
        Self {
            name: name.into(),
            bytes: bytes.into(),
            deflate: true,
            declared_size_override: None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct GmhsSyntheticFixture {
    pub manifest: Value,
    pub sync_bundle: Value,
    pub case_registry: Value,
    pub media_manifest: Value,
    pub revisions_index: Value,
    pub taxonomy: Value,
    pub description_md: Vec<u8>,
    pub checks_txt: Vec<u8>,
    pub media_bytes_by_path: BTreeMap<String, Vec<u8>>,
}

impl Default for GmhsSyntheticFixture {
    fn default() -> Self {
        Self::new()
    }
}

impl GmhsSyntheticFixture {
    pub fn new() -> Self {
        let mut media = BTreeMap::new();
        media.insert(
            "images/shape-1.svg".to_string(),
            FIXTURE_SHAPE_1.as_bytes().to_vec(),
        );
        media.insert(
            "images/shape-2.svg".to_string(),
            FIXTURE_SHAPE_2.as_bytes().to_vec(),
        );
        Self {
            manifest: serde_json::from_str(FIXTURE_MANIFEST).expect("valid fixture manifest"),
            sync_bundle: serde_json::from_str(FIXTURE_SYNC_BUNDLE)
                .expect("valid fixture sync bundle"),
            case_registry: serde_json::from_str(FIXTURE_CASE_REGISTRY)
                .expect("valid fixture case registry"),
            media_manifest: serde_json::from_str(FIXTURE_MEDIA_MANIFEST)
                .expect("valid fixture media manifest"),
            revisions_index: serde_json::from_str(FIXTURE_REVISIONS_INDEX)
                .expect("valid fixture revisions index"),
            taxonomy: serde_json::from_str(FIXTURE_TAXONOMY).expect("valid fixture taxonomy"),
            description_md: FIXTURE_DESCRIPTION.as_bytes().to_vec(),
            checks_txt: FIXTURE_CHECKS.as_bytes().to_vec(),
            media_bytes_by_path: media,
        }
    }

    pub fn set_edition(&mut self, version: i64) {
        self.manifest["catalogVersion"] = json!(version);
        self.revisions_index["catalogVersion"] = json!(version);
    }

    pub fn question_mut(&mut self, id: &str) -> &mut Map<String, Value> {
        let questions = self.sync_bundle["payload"]["questions"]
            .as_array_mut()
            .expect("questions array");
        for q in questions {
            if q.get("id").and_then(Value::as_str) == Some(id) {
                return q.as_object_mut().expect("question object");
            }
        }
        panic!("question {id} not found in synthetic fixture");
    }

    pub fn set_question_stem(&mut self, id: &str, stem: &str) {
        self.question_mut(id)
            .insert("stem".to_string(), json!(stem));
    }

    pub fn refresh_digests_and_counts(&mut self) {
        let modules = self.taxonomy["modules"].clone();
        let lessons = self.taxonomy["lessons"].clone();
        let module_count = modules.as_array().map_or(0, Vec::len);
        let lesson_count = lessons.as_array().map_or(0, Vec::len);

        self.sync_bundle["payload"]["modules"] = modules.clone();
        self.sync_bundle["payload"]["lessons"] = lessons.clone();
        self.taxonomy["moduleCount"] = json!(module_count);
        self.taxonomy["lessonCount"] = json!(lesson_count);
        self.taxonomy["taxonomyDigest"] =
            json!(digest_value(&Value::Array(vec![modules, lessons])));

        let case_groups = self.case_registry["cases"]
            .as_object()
            .expect("case groups object");
        let case_items = self.case_registry["items"]
            .as_object()
            .expect("case items object");
        let case_count = case_groups.len();
        let case_item_count = case_items.len();
        self.case_registry["totalCases"] = json!(case_count);
        self.case_registry["totalQuestions"] = json!(case_item_count);

        if let Some(assets) = self.media_manifest["assets"].as_array_mut() {
            for asset in assets {
                if let Some(path) = asset.get("path").and_then(Value::as_str)
                    && let Some(bytes) = self.media_bytes_by_path.get(path)
                {
                    asset["sha256"] = json!(sha256_bytes(bytes));
                    asset["sizeBytes"] = json!(bytes.len());
                }
            }
        }

        let bindings = self.media_manifest["bindings"]
            .as_array()
            .expect("bindings array")
            .clone();
        let fallback_count = self.media_manifest["v12FallbackMap"]
            .as_object()
            .map_or(0, Map::len);
        let explicit_bindings: Vec<&Value> = bindings
            .iter()
            .filter(|b| b.get("source").and_then(Value::as_str) == Some("explicit"))
            .collect();
        let explicit_asset_ids: BTreeSet<&str> = explicit_bindings
            .iter()
            .filter_map(|b| b.get("assetId").and_then(Value::as_str))
            .collect();
        let asset_count = self.media_manifest["assets"]
            .as_array()
            .map_or(0, Vec::len);
        let explicit_asset_count = explicit_asset_ids.len();
        let explicit_ref_count = explicit_bindings.len();
        let total_binding_count = bindings.len();

        self.media_manifest["assetCount"] = json!(asset_count);
        self.media_manifest["explicitAssetCount"] = json!(explicit_asset_count);
        self.media_manifest["explicitReferenceCount"] = json!(explicit_ref_count);
        self.media_manifest["v12FallbackCount"] = json!(fallback_count);
        self.media_manifest["totalBindingCount"] = json!(total_binding_count);

        let mut existing_entries: BTreeMap<String, Value> = BTreeMap::new();
        if let Some(entries) = self.revisions_index["entries"].as_array() {
            for entry in entries {
                if let Some(id) = entry.get("id").and_then(Value::as_str) {
                    existing_entries.insert(id.to_string(), entry.clone());
                }
            }
        }

        let questions = self.sync_bundle["payload"]["questions"]
            .as_array()
            .expect("questions array")
            .clone();
        let mut refreshed_entries = Vec::with_capacity(questions.len());
        for q in &questions {
            let id = q
                .get("id")
                .and_then(Value::as_str)
                .expect("question id")
                .to_string();
            let mut media_fingerprints = Map::new();
            for b in &bindings {
                if b.get("questionId").and_then(Value::as_str) == Some(id.as_str())
                    && let (Some(asset_id), Some(fp)) = (
                        b.get("assetId").and_then(Value::as_str),
                        b.get("fingerprint").and_then(Value::as_str),
                    )
                {
                    media_fingerprints.insert(asset_id.to_string(), json!(fp));
                }
            }
            let mut entry = existing_entries
                .get(&id)
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_else(|| {
                    let mut m = Map::new();
                    m.insert("lifecycle".to_string(), json!("legacy-development"));
                    m.insert("sourceRevisionId".to_string(), json!(format!("{id}-original")));
                    let live_suffix = if media_fingerprints.is_empty() {
                        "original"
                    } else {
                        "live"
                    };
                    m.insert("liveRevisionId".to_string(), json!(format!("{id}-{live_suffix}")));
                    for fp_key in [
                        "contentFingerprint",
                        "academicFingerprint",
                        "answerKeyFingerprint",
                        "objectiveFingerprint",
                    ] {
                        m.insert(
                            fp_key.to_string(),
                            json!(sha256_text(&format!("{id}:{fp_key}"))),
                        );
                    }
                    m
                });
            entry.insert("id".to_string(), json!(id));
            entry.insert(
                "moduleId".to_string(),
                q.get("moduleId").cloned().unwrap_or(Value::Null),
            );
            entry.insert(
                "lessonId".to_string(),
                q.get("lessonId").cloned().unwrap_or(Value::Null),
            );
            entry.insert("sourceRecordDigest".to_string(), json!(digest_value(q)));
            entry.insert(
                "mediaFingerprints".to_string(),
                Value::Object(media_fingerprints),
            );
            refreshed_entries.push(Value::Object(entry));
        }

        self.revisions_index["entries"] = Value::Array(refreshed_entries);
        self.revisions_index["questionCount"] = json!(questions.len());
        self.revisions_index["catalogId"] = self.manifest["catalogId"].clone();
        self.revisions_index["catalogVersion"] = self.manifest["catalogVersion"].clone();
        self.revisions_index["scope"] = self.manifest["scope"].clone();

        let excluded_len = self.manifest["excludedQuarantineIds"]
            .as_array()
            .map_or(0, Vec::len);
        self.manifest["sourceSeed"]["sourceQuestionCount"] = json!(questions.len() + excluded_len);
        self.manifest["academicStatus"]["legacyDevelopment"] = json!(questions.len());

        let counts = self.manifest["counts"]
            .as_object_mut()
            .expect("counts object");
        counts.insert("modules".to_string(), json!(module_count));
        counts.insert("lessons".to_string(), json!(lesson_count));
        counts.insert("questions".to_string(), json!(questions.len()));
        counts.insert("caseGroups".to_string(), json!(case_count));
        counts.insert("caseMembers".to_string(), json!(case_item_count));
        counts.insert("svgAssets".to_string(), json!(asset_count));
        counts.insert(
            "explicitMediaAssets".to_string(),
            json!(explicit_asset_count),
        );
        counts.insert(
            "explicitMediaReferences".to_string(),
            json!(explicit_ref_count),
        );
        counts.insert(
            "v12FallbackMediaReferences".to_string(),
            json!(fallback_count),
        );
        counts.insert(
            "totalMediaBindings".to_string(),
            json!(total_binding_count),
        );

        let mut files = vec![
            file_claim(
                "case-registry.json",
                canonical_json_string(&self.case_registry).as_bytes(),
                "application/json",
            ),
            file_claim(
                "fixture-description.md",
                &self.description_md,
                "text/markdown",
            ),
            file_claim(
                "media-manifest.json",
                canonical_json_string(&self.media_manifest).as_bytes(),
                "application/json",
            ),
            file_claim(
                "revisions-index.json",
                canonical_json_string(&self.revisions_index).as_bytes(),
                "application/json",
            ),
            file_claim(
                "sync-bundle.json",
                canonical_json_string(&self.sync_bundle).as_bytes(),
                "application/json",
            ),
            file_claim(
                "taxonomy.json",
                canonical_json_string(&self.taxonomy).as_bytes(),
                "application/json",
            ),
        ];
        if let Some(assets) = self.media_manifest["assets"].as_array() {
            for asset in assets {
                if let Some(path) = asset.get("path").and_then(Value::as_str)
                    && let Some(bytes) = self.media_bytes_by_path.get(path)
                {
                    files.push(file_claim(path, bytes, "image/svg+xml"));
                }
            }
        }
        files.sort_by(|a, b| {
            let pa = a.get("path").and_then(Value::as_str).unwrap_or("");
            let pb = b.get("path").and_then(Value::as_str).unwrap_or("");
            pa.cmp(pb)
        });
        self.manifest["files"] = Value::Array(files);

        let digests = self.manifest["digests"]
            .as_object_mut()
            .expect("digests object");
        digests.insert(
            "caseRegistryDigest".to_string(),
            json!(digest_value(&self.case_registry)),
        );
        digests.insert(
            "taxonomyDigest".to_string(),
            self.taxonomy["taxonomyDigest"].clone(),
        );
        digests.insert(
            "syncBundleSha256".to_string(),
            json!(digest_value(&self.sync_bundle)),
        );
        digests.insert(
            "mediaManifestSha256".to_string(),
            json!(digest_value(&self.media_manifest)),
        );
        digests.insert(
            "revisionsIndexSha256".to_string(),
            json!(digest_value(&self.revisions_index)),
        );

        self.refresh_manifest_digest();
    }

    pub fn refresh_manifest_digest(&mut self) {
        let mut without_digest = self.manifest.as_object().expect("manifest object").clone();
        without_digest.remove("contentDigest");
        let digest = digest_value(&Value::Object(without_digest));
        self.manifest["contentDigest"] = json!(digest);
    }

    pub fn build_members(&mut self) -> Vec<SyntheticZipMember> {
        self.refresh_digests_and_counts();
        self.to_members_without_refresh()
    }

    pub fn to_members_without_refresh(&self) -> Vec<SyntheticZipMember> {
        let mut members = vec![
            SyntheticZipMember::new(
                "manifest.json",
                canonical_json_string(&self.manifest).into_bytes(),
            ),
            SyntheticZipMember::new(
                "case-registry.json",
                canonical_json_string(&self.case_registry).into_bytes(),
            ),
            SyntheticZipMember::new(
                "media-manifest.json",
                canonical_json_string(&self.media_manifest).into_bytes(),
            ),
            SyntheticZipMember::new(
                "revisions-index.json",
                canonical_json_string(&self.revisions_index).into_bytes(),
            ),
            SyntheticZipMember::new(
                "sync-bundle.json",
                canonical_json_string(&self.sync_bundle).into_bytes(),
            ),
            SyntheticZipMember::new(
                "taxonomy.json",
                canonical_json_string(&self.taxonomy).into_bytes(),
            ),
            SyntheticZipMember::new("fixture-description.md", self.description_md.clone()),
            SyntheticZipMember::new("fixture-checks.txt", self.checks_txt.clone()),
        ];
        for (path, bytes) in &self.media_bytes_by_path {
            members.push(SyntheticZipMember::new(path.clone(), bytes.clone()));
        }
        members
    }

    pub fn build_zip_bytes(&mut self) -> Vec<u8> {
        let members = self.build_members();
        build_raw_zip_bytes(&members)
    }

    pub fn write_zip(&mut self, dest: &Path) {
        let bytes = self.build_zip_bytes();
        fs::write(dest, bytes).expect("write synthetic gmhs zip");
    }
}

pub fn build_raw_zip_bytes(members: &[SyntheticZipMember]) -> Vec<u8> {
    let mut local = Vec::new();
    let mut central = Vec::new();

    for member in members {
        let name_bytes = member.name.as_bytes();
        let method: u16 = if member.deflate { 8 } else { 0 };
        let payload = if member.deflate {
            deflate_raw(&member.bytes)
        } else {
            member.bytes.clone()
        };
        let crc = crc32_ieee(&member.bytes);
        let declared_uncompressed = member
            .declared_size_override
            .unwrap_or_else(|| u32::try_from(member.bytes.len()).expect("member len fits u32"));
        let compressed_len = u32::try_from(payload.len()).expect("compressed len fits u32");
        let name_len = u16::try_from(name_bytes.len()).expect("name len fits u16");
        let local_offset = u32::try_from(local.len()).expect("local offset fits u32");

        let write_common = |buf: &mut Vec<u8>| {
            buf.extend_from_slice(&20u16.to_le_bytes()); // version needed
            buf.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 flag
            buf.extend_from_slice(&method.to_le_bytes());
            buf.extend_from_slice(&0u16.to_le_bytes()); // mod time
            buf.extend_from_slice(&0x0021u16.to_le_bytes()); // mod date
            buf.extend_from_slice(&crc.to_le_bytes());
            buf.extend_from_slice(&compressed_len.to_le_bytes());
            buf.extend_from_slice(&declared_uncompressed.to_le_bytes());
            buf.extend_from_slice(&name_len.to_le_bytes());
            buf.extend_from_slice(&0u16.to_le_bytes()); // extra len
        };

        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&0x0314u16.to_le_bytes()); // version made by
        write_common(&mut central);
        central.extend_from_slice(&0u16.to_le_bytes()); // comment len
        central.extend_from_slice(&0u16.to_le_bytes()); // disk number
        central.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        central.extend_from_slice(&0x81a4_0000u32.to_le_bytes()); // regular file 0644
        central.extend_from_slice(&local_offset.to_le_bytes());
        central.extend_from_slice(name_bytes);

        local.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        write_common(&mut local);
        local.extend_from_slice(name_bytes);
        local.extend_from_slice(&payload);
    }

    let central_offset = u32::try_from(local.len()).expect("central offset fits u32");
    let central_size = u32::try_from(central.len()).expect("central size fits u32");
    let entry_count = u16::try_from(members.len()).expect("entry count fits u16");

    let mut out = local;
    out.extend_from_slice(&central);
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // disk number
    out.extend_from_slice(&0u16.to_le_bytes()); // central disk
    out.extend_from_slice(&entry_count.to_le_bytes());
    out.extend_from_slice(&entry_count.to_le_bytes());
    out.extend_from_slice(&central_size.to_le_bytes());
    out.extend_from_slice(&central_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // comment len
    out
}

pub fn write_raw_zip(members: &[SyntheticZipMember], dest: &Path) {
    fs::write(dest, build_raw_zip_bytes(members)).expect("write raw zip");
}

fn deflate_raw(input: &[u8]) -> Vec<u8> {
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut writer = zip::ZipWriter::new(&mut cursor);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        writer.start_file("x", options).expect("start dummy entry");
        writer.write_all(input).expect("write dummy entry");
        writer.finish().expect("finish dummy zip");
    }
    let zip_bytes = cursor.into_inner();
    assert!(zip_bytes.starts_with(&[0x50, 0x4B, 0x03, 0x04]));
    let name_len = u16::from_le_bytes([zip_bytes[26], zip_bytes[27]]) as usize;
    let extra_len = u16::from_le_bytes([zip_bytes[28], zip_bytes[29]]) as usize;
    let compressed_len =
        u32::from_le_bytes([zip_bytes[18], zip_bytes[19], zip_bytes[20], zip_bytes[21]]) as usize;
    let data_start = 30 + name_len + extra_len;
    let payload = zip_bytes[data_start..data_start + compressed_len].to_vec();

    // Sanity check the compressed payload round-trips cleanly.
    let mut verify = zip::ZipArchive::new(Cursor::new(zip_bytes)).expect("open dummy zip");
    let mut entry = verify.by_index(0).expect("dummy entry");
    let mut decoded = Vec::new();
    entry.read_to_end(&mut decoded).expect("read dummy entry");
    assert_eq!(decoded.len(), input.len());

    payload
}

fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in data {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

pub fn canonical_json_string(value: &Value) -> String {
    let sorted = sort_value_keys(value);
    serde_json::to_string(&sorted).expect("serialize canonical json")
}

fn sort_value_keys(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(sort_value_keys).collect()),
        Value::Object(map) => {
            let mut sorted = Map::new();
            let mut entries: Vec<(&String, &Value)> = map.iter().collect();
            entries.sort_by_key(|(a, _)| *a);
            for (k, v) in entries {
                sorted.insert(k.clone(), sort_value_keys(v));
            }
            Value::Object(sorted)
        }
        other => other.clone(),
    }
}

pub fn sha256_bytes(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

pub fn sha256_text(text: &str) -> String {
    sha256_bytes(text.as_bytes())
}

fn digest_value(value: &Value) -> String {
    sha256_text(&canonical_json_string(value))
}

fn file_claim(path: &str, bytes: &[u8], mime_type: &str) -> Value {
    json!({
        "path": path,
        "sizeBytes": bytes.len(),
        "sha256": sha256_bytes(bytes),
        "mimeType": mime_type,
    })
}
