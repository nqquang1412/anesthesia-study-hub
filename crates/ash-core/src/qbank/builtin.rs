//! Install-only, offline GMHS packages. No path selection, SQL migrations or
//! implicit replay. Only the catalog identity needs caching between UI queries.
use super::canonical_json::sha256_bytes_hex;
use super::gmhs_zip::verify_gmhs_bytes;
use super::{ImportSummary, QBankImportError, VerifiedGmhsArchive, importer};
use crate::svg::AshSvgRenderer;
use ash_storage::StorageLayout;
use rusqlite::{Connection, params};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum BuiltinStatus {
    Available,
    Installed,
    Conflict,
}

pub struct BuiltinCatalog {
    provider: String,
    id: String,
    version: i64,
    scope: String,
    digest: String,
}

impl BuiltinCatalog {
    /// Unrelated banks are allowed. Unknown, draft, different or multiple
    /// releases of this source must go through manual reconciliation.
    pub fn status(&self, conn: &Connection) -> Result<BuiltinStatus, QBankImportError> {
        let (sources, exact): (i64, i64) = conn.query_row(
            "SELECT COUNT(s.id), COUNT(CASE WHEN r.is_published = 1
                AND r.catalog_version = ?3 AND r.declared_scope = ?4
                AND r.source_archive_sha256 = ?5 THEN 1 END)
             FROM qbank_sources s LEFT JOIN qbank_releases r ON r.source_id = s.id
             WHERE s.provider_key = ?1 AND s.catalog_external_id = ?2",
            params![
                self.provider,
                self.id,
                self.version,
                self.scope,
                self.digest
            ],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        Ok(match (sources, exact) {
            (0, _) => BuiltinStatus::Available,
            (1, 1) => BuiltinStatus::Installed,
            _ => BuiltinStatus::Conflict,
        })
    }
}

pub struct BuiltinQbank(VerifiedGmhsArchive);

impl BuiltinQbank {
    /// Pins belong to the native app, never to a caller-controlled IPC payload.
    pub fn verify(
        bytes: &[u8],
        pinned_len: usize,
        pinned_sha256: &str,
        question_count: usize,
        renderer: &AshSvgRenderer,
    ) -> Result<Self, QBankImportError> {
        if bytes.len() != pinned_len || sha256_bytes_hex(bytes) != pinned_sha256 {
            return Err(QBankImportError::InvalidArchive("builtin_pin"));
        }
        let archive = verify_gmhs_bytes(bytes, renderer)?;
        if archive.payload.questions.len() != question_count {
            return Err(QBankImportError::InvalidPayload("builtin_count"));
        }
        Ok(Self(archive))
    }

    pub fn catalog(&self) -> BuiltinCatalog {
        let release = &self.0.payload.release;
        BuiltinCatalog {
            provider: release.provider_key.clone(),
            id: release.catalog_external_id.clone(),
            version: release.catalog_version,
            scope: release.declared_scope.clone(),
            digest: self.0.archive_sha256.clone(),
        }
    }

    pub fn install(
        &self,
        conn: &mut Connection,
        layout: &StorageLayout,
        now_epoch_ms: i64,
    ) -> Result<ImportSummary, QBankImportError> {
        importer::persist_archive(
            conn,
            layout,
            &self.0,
            now_epoch_ms,
            Some(&self.catalog()),
            |_| Ok(()),
        )
    }
}
