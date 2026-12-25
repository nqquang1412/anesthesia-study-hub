//! Offline study resources. Only author-confirmed personal content enters the event stream.
use crate::{
    db::{self, DbError},
    flashcards::*,
    srs::*,
};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

mod calculate;
mod pack;
mod revisions;
mod runs;
pub use revisions::{ResourceSearchHitDto, apply_batches, pending, search_resources, validate_batch};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
fn field<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("missing_field: {k}").into())
}
fn uuid(v: &Value, k: &str) -> Result<String> {
    let s = field(v, k)?;
    if Uuid::parse_str(s)?.to_string() != s {
        return Err("invalid_id".into());
    }
    Ok(s.into())
}
fn digest(v: &Value) -> String {
    db::sha256_hex_bytes(db::sort_json_value_keys(v).to_string().as_bytes())
}
fn new_id() -> String {
    Uuid::new_v4().to_string()
}

const SCHEMA: &str = include_str!("schema.sql");

fn schema_ddls() -> impl Iterator<Item = (&'static str, &'static str, &'static str)> {
    SCHEMA
        .split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|ddl| {
            let is_table = ddl.starts_with("CREATE TABLE");
            let obj_type = if is_table { "table" } else { "index" };
            let name = ddl
                .split_once('(')
                .expect("resource schema DDL must contain '('")
                .0
                .split_whitespace()
                .nth(if is_table { 2 } else { 3 })
                .expect("resource schema DDL must declare object name");
            (obj_type, name, ddl)
        })
}

pub(crate) fn verify_readonly(c: &Connection) -> std::result::Result<bool, DbError> {
    let mut present_count = 0usize;
    let mut total_count = 0usize;
    for (obj_type, name, ddl) in schema_ddls() {
        total_count += 1;
        let old: Option<String> = c
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type = ?1 AND name = ?2",
                params![obj_type, name],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(sql) = old {
            if !crate::backup::sqlite_verify::sql_ddl_equivalent(&sql, ddl) {
                return Err(DbError::IntegrityFailed(format!(
                    "Cấu trúc bảng/chỉ mục học liệu không hợp lệ: {name}"
                )));
            }
            present_count += 1;
        }
    }
    if present_count == 0 {
        Ok(false)
    } else if present_count == total_count {
        Ok(true)
    } else {
        Err(DbError::IntegrityFailed(
            "Thiếu một phần bảng hoặc chỉ mục học liệu (resources)".into(),
        ))
    }
}

pub fn ensure(c: &mut Connection) -> std::result::Result<(), DbError> {
    let tx = c.transaction_with_behavior(db::TransactionBehavior::Immediate)?;
    for ddl in SCHEMA.split(';').map(str::trim).filter(|s| !s.is_empty()) {
        let name = ddl
            .split_once('(')
            .unwrap()
            .0
            .split_whitespace()
            .nth(if ddl.starts_with("CREATE TABLE") {
                2
            } else {
                3
            })
            .unwrap();
        let old: Option<String> = tx
            .query_row("SELECT sql FROM sqlite_master WHERE name=?", [name], |r| {
                r.get(0)
            })
            .optional()?;
        match old {
            Some(sql) if !sql.split_whitespace().eq(ddl.split_whitespace()) => {
                return Err(DbError::IntegrityFailed(format!(
                    "Cấu trúc bảng học liệu không hợp lệ: {name}"
                )));
            }
            None => tx.execute_batch(ddl)?,
            _ => {}
        }
    }
    pack::load(&tx)?;
    tx.commit()?;
    Ok(())
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Source {
    source_id: String,
    author: String,
    title: String,
    version: String,
    edition: String,
    location: String,
    checked: String,
    rights: String,
    #[serde(default)]
    url: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Body {
    kind: String,
    title: String,
    scope: String,
    tags: String,
    sources: Vec<Source>,
    #[serde(default)]
    nodes: Vec<Node>,
    #[serde(default)]
    formula: Option<calculate::Formula>,
    #[serde(default)]
    drug: Option<HashMap<String, String>>,
    #[serde(default)]
    origin: Option<String>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Node {
    id: String,
    kind: String,
    prompt: String,
    answer: String,
    source: String,
    edges: Vec<Edge>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Edge {
    target: String,
    label: String,
    reason: String,
}
impl Body {
    fn validate(&self) -> Result<()> {
        if self.title.trim().is_empty() || self.scope.trim().is_empty() {
            return Err("missing_field: Tên và phạm vi".into());
        }
        let mut ids = HashSet::new();
        if self.sources.is_empty()
            || self.sources.iter().any(|s| {
                !ids.insert(&s.source_id)
                    || [
                        &s.source_id,
                        &s.title,
                        &s.author,
                        &s.version,
                        &s.edition,
                        &s.location,
                        &s.checked,
                        &s.rights,
                    ]
                    .iter()
                    .any(|v| v.trim().is_empty())
            })
        {
            return Err("missing_source".into());
        }
        if self.kind != "osce" && !self.nodes.is_empty()
            || self.kind != "drug" && self.drug.is_some()
        {
            return Err("invalid_kind".into());
        }
        match self.kind.as_str() {
            "osce" if self.formula.is_none() => runs::validate(&self.nodes, &ids),
            "drug" => {
                let d = self.drug.as_ref().ok_or("missing_drug")?;
                for key in ["form", "group", "mechanism", "notes", "contexts"] {
                    if d.get(key).is_none_or(|s| s.trim().is_empty()) {
                        return Err(format!("missing_field: {key}").into());
                    }
                }
                if let Some(f) = &self.formula {
                    f.validate(false)?
                }
                Ok(())
            }
            "formula" | "score" => self
                .formula
                .as_ref()
                .ok_or("missing_formula")?
                .validate(self.kind == "score"),
            _ => Err("invalid_kind".into()),
        }
    }
}

pub fn pause_all(c: &Connection) -> std::result::Result<(), String> {
    c.execute(
        "UPDATE osce_runs SET paused=1,seq=seq+1 WHERE status='open' AND paused=0",
        [],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn active(tx: &Connection) -> Result<Option<String>> {
    Ok(tx
        .query_row("SELECT id FROM osce_runs WHERE status='open'", [], |r| {
            r.get(0)
        })
        .optional()?)
}
fn locked(tx: &Connection, id: &str) -> Result<bool> {
    Ok(tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM osce_runs WHERE item=? AND status='open' AND paused=0)",
        [id],
        |r| r.get(0),
    )?)
}

pub struct ResourceSourceLookup {
    pub raw_reference: String,
    pub books: Vec<crate::library::LibraryBookRecord>,
}

pub fn prepare_resource_source_lookup(
    tx: &Transaction<'_>,
    q: &Value,
) -> std::result::Result<ResourceSourceLookup, String> {
    if q.to_string().len() > 512 * 1024 {
        return Err("too_large".into());
    }
    let id = uuid(q, "itemId").map_err(|e| e.to_string())?;
    if locked(tx, &id).map_err(|e| e.to_string())? {
        return Err("pause_first".into());
    }
    let rev = uuid(q, "revisionId").map_err(|e| e.to_string())?;
    let b = revisions::current(tx, &id, &rev).map_err(|e| e.to_string())?;
    let s = b
        .sources
        .iter()
        .find(|s| q["source"] == s.source_id)
        .ok_or_else(|| "missing_source".to_string())?;
    let books = crate::library::list_library_books(tx).map_err(|e| e.to_string())?;
    Ok(ResourceSourceLookup {
        raw_reference: format!("{}, {}", s.title, s.location),
        books,
    })
}

pub fn resolve_resource_source_matches(
    lookup: &ResourceSourceLookup,
    engine: Option<&crate::library::PdfEngine>,
    data_root: Option<&std::path::Path>,
) -> Vec<crate::knowledge::ResolvedCitation> {
    let parsed = crate::knowledge::parse_reference_source(&lookup.raw_reference);
    let has_explicit_page = parsed.pdf_page.is_some() || parsed.printed_page.is_some();
    if !has_explicit_page && parsed.chapter_hint.is_none() {
        return Vec::new();
    }
    lookup
        .books
        .iter()
        .filter_map(|book| {
            crate::knowledge::resolve_citation_against_books_in_dir(
                &lookup.raw_reference,
                std::slice::from_ref(book),
                engine,
                data_root,
            )
            .filter(|m| m.page_index < book.page_count && (has_explicit_page || !m.page_approximate))
        })
        .collect()
}

pub fn execute(
    tx: &Transaction<'_>,
    op: &str,
    q: &Value,
    now: i64,
    engine: Option<&crate::library::PdfEngine>,
) -> std::result::Result<Value, String> {
    dispatch(tx, op, q, now, engine).map_err(|e| e.to_string())
}
fn dispatch(
    tx: &Transaction<'_>,
    op: &str,
    q: &Value,
    now: i64,
    engine: Option<&crate::library::PdfEngine>,
) -> Result<Value> {
    if q.to_string().len() > 512 * 1024 {
        return Err("too_large".into());
    }
    match op {
        "resource_list" => return revisions::list(tx, q, now),
        "resource_validate" => {
            serde_json::from_value::<Body>(q["payload"].clone())?.validate()?;
            return Ok(json!(true));
        }
        "resource_get" | "resource_calculate" | "resource_sources" | "resource_draft_get" => {
            let id = uuid(q, "itemId")?;
            if locked(tx, &id)? {
                return Err("pause_first".into());
            }
            if op == "resource_draft_get" {
                let raw: String = tx.query_row(
                    "SELECT payload FROM study_resource_drafts WHERE item=?",
                    [id],
                    |r| r.get(0),
                )?;
                return Ok(serde_json::from_str(&raw)?);
            }
            if op == "resource_get" {
                return revisions::get(tx, &id);
            }
            let rev = uuid(q, "revisionId")?;
            let b = revisions::current(tx, &id, &rev)?;
            if op == "resource_sources" {
                let lookup = prepare_resource_source_lookup(tx, q)?;
                let matches = resolve_resource_source_matches(&lookup, engine, None);
                return Ok(json!(matches));
            }
            let f = b.formula.ok_or("missing_formula")?;
            if let Some(meta) = pack::metadata(tx, &id)? {
                calculate::check_choices(&meta["inputChoices"], &q["inputs"])?;
            }
            let mut result = f.calculate(&q["inputs"], b.kind == "score")?;
            result["revisionId"] = json!(rev);
            result["sources"] = json!(b.sources);
            return Ok(result);
        }
        "osce_resume" | "osce_history" => return runs::read(tx, q, now),
        _ => {}
    }
    let key = uuid(q, "requestId")?;
    let hash = digest(&json!([op, q]));
    if let Some((h, response)) = tx
        .query_row(
            "SELECT hash,response FROM resource_receipts WHERE id=?",
            [&key],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?
    {
        if hash != h {
            return Err("conflict".into());
        }
        return Ok(serde_json::from_str(&response)?);
    }
    let response = match op {
        "osce_start" | "osce_step" | "osce_pause" | "osce_finish" | "osce_rate" => {
            runs::write(tx, op, q, now)?
        }
        "resource_save"
        | "resource_delete"
        | "resource_resolve_conflict"
        | "resource_note"
        | "resource_draft"
        | "resource_discard"
        | "resource_schedule" => revisions::write(tx, op, q, now)?,
        _ => return Err("unknown_action".into()),
    };
    tx.execute(
        "INSERT INTO resource_receipts VALUES(?,?,?)",
        params![key, hash, response.to_string()],
    )?;
    Ok(response)
}
