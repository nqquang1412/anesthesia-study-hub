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
struct ParallelAction {
    title: String,
    detail: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tone: Option<String>,
}
#[derive(Serialize, Deserialize, Clone)]
struct LoopEdge {
    from: String,
    to: String,
    label: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    side: String,
}
#[derive(Serialize, Deserialize, Clone)]
struct Callout {
    id: String,
    tone: String,
    title: String,
    items: Vec<String>,
    source: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DrugPk {
    weight_basis: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    weight_note: String,
    onset: String,
    peak: String,
    duration: String,
    elimination: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DrugDoseRow {
    indication: String,
    route: String,
    dose: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    notes: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DrugPopulationRow {
    group: String,
    guidance: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DrugSafety {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    contraindications: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    adverse: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    dilution_compat: Vec<String>,
}
fn is_false(v: &bool) -> bool {
    !*v
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DrugConcentrationOption {
    label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    mg_per_ml: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    mcg_per_ml: Option<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    prep_note: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DrugReceptorAffinity {
    target: String,
    level: u8,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    effect: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DrugQuickCalc {
    concentration_mg_per_ml: String,
    concentration_label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    weight_basis: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    default_bolus_per_kg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    bolus_unit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    bolus_range_hint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    bolus_min_per_kg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    bolus_max_per_kg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    max_single_dose_mg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    la_max_mg_per_kg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    la_max_with_epi_mg_per_kg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    default_infusion_rate: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    infusion_unit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    infusion_conc_mcg_per_ml: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    infusion_range_hint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    infusion_min_rate: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    infusion_max_rate: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    infusion_steps: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    concentrations: Vec<DrugConcentrationOption>,
    #[serde(default, skip_serializing_if = "is_false")]
    pediatric_presets: bool,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DrugSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    iso_class: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    high_alert: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tall_man: Option<String>,
    pk: DrugPk,
    dosing: Vec<DrugDoseRow>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    populations: Vec<DrugPopulationRow>,
    safety: DrugSafety,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    quick_calc: Option<DrugQuickCalc>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    receptor_profile: Vec<DrugReceptorAffinity>,
}
#[derive(Serialize, Deserialize, Clone)]
struct Body {
    kind: String,
    title: String,
    scope: String,
    tags: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    category: Option<String>,
    sources: Vec<Source>,
    #[serde(default)]
    nodes: Vec<Node>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    loops: Vec<LoopEdge>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    callouts: Vec<Callout>,
    #[serde(default)]
    formula: Option<calculate::Formula>,
    #[serde(default)]
    drug: Option<HashMap<String, String>>,
    #[serde(default, rename = "drugSpec", skip_serializing_if = "Option::is_none")]
    drug_spec: Option<DrugSpec>,
    #[serde(default)]
    origin: Option<String>,
}
#[derive(Serialize, Deserialize, Clone)]
struct Node {
    id: String,
    kind: String,
    prompt: String,
    answer: String,
    source: String,
    edges: Vec<Edge>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    chips: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tone: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    parallel: Vec<ParallelAction>,
}
#[derive(Serialize, Deserialize, Clone)]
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
        if self.kind != "osce"
            && (!self.nodes.is_empty() || !self.loops.is_empty() || !self.callouts.is_empty())
            || self.kind != "drug" && (self.drug.is_some() || self.drug_spec.is_some())
        {
            return Err("invalid_kind".into());
        }
        if let Some(cat) = &self.category
            && !cat.trim().is_empty()
            && !matches!(
                cat.as_str(),
                "iv_anesthetic"
                    | "nmba"
                    | "opioid"
                    | "local_anesthetic"
                    | "vasoactive"
                    | "emergency_adjunct"
                    | "airway_resp"
                    | "cardio_hemo"
                    | "fluid_blood"
                    | "dosing_organ"
                    | "periop_recovery"
                    | "crisis_osce"
            )
        {
            return Err("invalid_field: category".into());
        }
        match self.kind.as_str() {
            "osce" if self.formula.is_none() => {
                runs::validate(&self.nodes, &self.loops, &self.callouts, &ids)
            }
            "drug" => {
                let d = self.drug.as_ref().ok_or("missing_drug")?;
                for key in ["form", "group", "mechanism", "notes", "contexts"] {
                    if d.get(key).is_none_or(|s| s.trim().is_empty()) {
                        return Err(format!("missing_field: {key}").into());
                    }
                }
                if let Some(spec) = &self.drug_spec {
                    if let Some(iso) = &spec.iso_class
                        && !iso.trim().is_empty()
                        && !matches!(
                            iso.as_str(),
                            "induction"
                                | "opioid"
                                | "benzo"
                                | "nmba"
                                | "nmba_reversal"
                                | "vasopressor"
                                | "anticholinergic"
                                | "local_anesthetic"
                                | "antiemetic"
                                | "misc"
                        )
                    {
                        return Err("invalid_field: drugSpec.isoClass".into());
                    }
                    for r in &spec.receptor_profile {
                        if r.target.trim().is_empty() || r.level > 4 {
                            return Err("invalid_field: drugSpec.receptorProfile".into());
                        }
                    }
                    if spec.dosing.is_empty()
                        || spec.dosing.iter().any(|r| {
                            r.indication.trim().is_empty()
                                || r.route.trim().is_empty()
                                || r.dose.trim().is_empty()
                        })
                    {
                        return Err("missing_field: drugSpec.dosing".into());
                    }
                    if let Some(qc) = &spec.quick_calc {
                        calculate::parse_number_checked(&qc.concentration_mg_per_ml)?;
                        for val in [
                            &qc.default_bolus_per_kg,
                            &qc.bolus_min_per_kg,
                            &qc.bolus_max_per_kg,
                            &qc.max_single_dose_mg,
                            &qc.la_max_mg_per_kg,
                            &qc.la_max_with_epi_mg_per_kg,
                            &qc.default_infusion_rate,
                            &qc.infusion_conc_mcg_per_ml,
                            &qc.infusion_min_rate,
                            &qc.infusion_max_rate,
                        ]
                        .into_iter()
                        .flatten()
                        {
                            calculate::parse_number_checked(val)?;
                        }
                        for step in &qc.infusion_steps {
                            calculate::parse_number_checked(step)?;
                        }
                        for c in &qc.concentrations {
                            if c.label.trim().is_empty()
                                || (c.mg_per_ml.is_none() && c.mcg_per_ml.is_none())
                            {
                                return Err("invalid_field: drugSpec.quickCalc.concentrations".into());
                            }
                            if let Some(v) = &c.mg_per_ml {
                                calculate::parse_number_checked(v)?;
                            }
                            if let Some(v) = &c.mcg_per_ml {
                                calculate::parse_number_checked(v)?;
                            }
                        }
                    }
                }
                if let Some(f) = &self.formula {
                    f.validate(false, &ids)?
                }
                Ok(())
            }
            "formula" | "score" => self
                .formula
                .as_ref()
                .ok_or("missing_formula")?
                .validate(self.kind == "score", &ids),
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

const BUILTIN_SOURCE_LOCATION_OVERRIDES: &[((&str, &str), &str)] = &[
    (
        (
            "Miller’s Anesthesia",
            "Chương 28, tr. in 814, PDF 1.098, đoạn về Devine và tài liệu 58. Đối chiếu bối cảnh, hệ số lấy ở S1.",
        ),
        "Chương 28, tr. 814",
    ),
    (
        (
            "Morgan & Mikhail's Clinical Anesthesiology",
            "Chương 17, mục PONV, tr. PDF 370–371, Hình 17–2. Đối chiếu thêm Miller’s Anesthesia 10, Chương 68, Bảng 68.6, tr. in 2173.",
        ),
        "Chương 17, PDF 370",
    ),
];

fn format_resource_source_reference(title: &str, location: &str) -> String {
    let resolved_location = BUILTIN_SOURCE_LOCATION_OVERRIDES
        .iter()
        .find_map(|&((t, loc), canonical)| (t == title && loc == location).then_some(canonical))
        .unwrap_or(location);
    format!("{title}, {resolved_location}")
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
        raw_reference: format_resource_source_reference(&s.title, &s.location),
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
        | "resource_pin"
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const R1_FILES: &[(&str, &str)] = &[
        ("apfel.json", include_str!("r1/apfel.json")),
        ("das.json", include_str!("r1/das.json")),
        ("ibw.json", include_str!("r1/ibw.json")),
        ("last.json", include_str!("r1/last.json")),
        ("mh.json", include_str!("r1/mh.json")),
        ("pro.json", include_str!("r1/pro.json")),
        ("rcuk.json", include_str!("r1/rcuk.json")),
    ];

    #[test]
    fn builtin_source_override_table_matches_r1_json_and_preserves_other_sources() {
        // 1) Read r1/ibw.json and r1/apfel.json directly: if JSON title/location ever changes,
        //    this test must fail immediately.
        let ibw_json: Value = serde_json::from_str(include_str!("r1/ibw.json")).unwrap();
        let ibw_s2 = ibw_json["payload"]["sources"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["sourceId"] == "S2")
            .unwrap();
        let ibw_title = ibw_s2["title"].as_str().unwrap();
        let ibw_loc = ibw_s2["location"].as_str().unwrap();
        assert!(
            BUILTIN_SOURCE_LOCATION_OVERRIDES
                .iter()
                .any(|&((t, loc), _)| t == ibw_title && loc == ibw_loc),
            "override table must match r1/ibw.json S2 title & location verbatim"
        );

        let apfel_json: Value = serde_json::from_str(include_str!("r1/apfel.json")).unwrap();
        let apfel_s2 = apfel_json["payload"]["sources"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["sourceId"] == "S2")
            .unwrap();
        let apfel_title = apfel_s2["title"].as_str().unwrap();
        let apfel_loc = apfel_s2["location"].as_str().unwrap();
        assert!(
            BUILTIN_SOURCE_LOCATION_OVERRIDES
                .iter()
                .any(|&((t, loc), _)| t == apfel_title && loc == apfel_loc),
            "override table must match r1/apfel.json S2 title & location verbatim"
        );

        // 2) Verify prepare_resource_source_lookup across all 12 built-in r1 sources
        //    and confirm resource_get keeps original display location untouched.
        let mut conn = db::open_in_memory_database().unwrap();
        ensure(&mut conn).unwrap();
        let tx = conn.transaction().unwrap();
        let mut checked = 0usize;
        for &(fname, raw_json) in R1_FILES {
            let doc: Value = serde_json::from_str(raw_json).unwrap();
            let item_id = doc["itemId"].as_str().unwrap();
            let rev_id = doc["revisionId"].as_str().unwrap();
            let loaded = execute(&tx, "resource_get", &json!({"itemId": item_id}), 1_000, None).unwrap();
            let loaded_sources = loaded["heads"][0]["payload"]["sources"].as_array().unwrap();

            for (idx, src) in doc["payload"]["sources"].as_array().unwrap().iter().enumerate() {
                let sid = src["sourceId"].as_str().unwrap();
                let title = src["title"].as_str().unwrap();
                let loc = src["location"].as_str().unwrap();
                assert_eq!(
                    loaded_sources[idx]["location"].as_str().unwrap(),
                    loc,
                    "UI display location must remain verbatim for {fname} {sid}"
                );
                let lookup = prepare_resource_source_lookup(
                    &tx,
                    &json!({"itemId": item_id, "revisionId": rev_id, "source": sid}),
                )
                .unwrap();
                checked += 1;
                match (fname, sid) {
                    ("ibw.json", "S2") => {
                        assert_eq!(lookup.raw_reference, "Miller’s Anesthesia, Chương 28, tr. 814");
                    }
                    ("apfel.json", "S2") => {
                        assert_eq!(
                            lookup.raw_reference,
                            "Morgan & Mikhail's Clinical Anesthesiology, Chương 17, PDF 370"
                        );
                    }
                    _ => {
                        assert_eq!(
                            lookup.raw_reference,
                            format!("{title}, {loc}"),
                            "{fname} {sid} must keep main raw_reference"
                        );
                    }
                }
            }
        }
        assert_eq!(checked, 12);

        // 3) User-created resource with near-identical title/location must NOT match the table
        //    and must retain main's verbatim "{title}, {location}".
        let near_ibw_loc = ibw_loc.trim_end_matches('.');
        let near_apfel_loc = apfel_loc.replace("2173", "2174");
        let user_item_id = Uuid::new_v4().to_string();
        let saved = execute(
            &tx,
            "resource_save",
            &json!({
                "requestId": Uuid::new_v4().to_string(),
                "itemId": user_item_id,
                "confirmed": true,
                "payload": {
                    "kind": "osce",
                    "title": "Mục tự tạo kiểm gần giống",
                    "scope": "QA",
                    "tags": "QA",
                    "sources": [
                        {
                            "sourceId": "U1",
                            "author": "User",
                            "title": ibw_title,
                            "version": "10",
                            "edition": "10",
                            "location": near_ibw_loc,
                            "checked": "2026-12-26",
                            "rights": "Personal"
                        },
                        {
                            "sourceId": "U2",
                            "author": "User",
                            "title": "Miller's Anesthesia",
                            "version": "10",
                            "edition": "10",
                            "location": ibw_loc,
                            "checked": "2026-12-26",
                            "rights": "Personal"
                        },
                        {
                            "sourceId": "U3",
                            "author": "User",
                            "title": apfel_title,
                            "version": "7",
                            "edition": "7",
                            "location": near_apfel_loc,
                            "checked": "2026-12-26",
                            "rights": "Personal"
                        }
                    ],
                    "nodes": [
                        {"id": "1", "kind": "end", "prompt": "P", "answer": "A", "source": "U1", "edges": []}
                    ]
                }
            }),
            2_000,
            None,
        )
        .unwrap();
        let user_rev_id = saved["revisionId"].as_str().unwrap();
        for (sid, exp_title, exp_loc) in [
            ("U1", ibw_title, near_ibw_loc),
            ("U2", "Miller's Anesthesia", ibw_loc),
            ("U3", apfel_title, near_apfel_loc.as_str()),
        ] {
            let lookup = prepare_resource_source_lookup(
                &tx,
                &json!({"itemId": user_item_id, "revisionId": user_rev_id, "source": sid}),
            )
            .unwrap();
            assert_eq!(lookup.raw_reference, format!("{exp_title}, {exp_loc}"));
        }
    }

    #[test]
    #[ignore = "requires ASH_QA_SIX_BOOKS_DIR pointing to read-only QA 6-book copy"]
    fn resolves_devine_and_apfel_on_readonly_qa_six_books_copy() {
        let qa_root = PathBuf::from(
            std::env::var_os("ASH_QA_SIX_BOOKS_DIR")
                .expect("ASH_QA_SIX_BOOKS_DIR must point to read-only QA 6-book copy"),
        );
        let qa_db = qa_root.join("db").join("anesthesia.sqlite");
        let ro_conn = Connection::open_with_flags(
            &qa_db,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .expect("open QA sqlite in strict read-only mode");
        let books = crate::library::list_library_books(&ro_conn).expect("list 6 QA books");
        assert_eq!(books.len(), 6, "expected 6 textbooks in QA copy");

        let mut mem_conn = db::open_in_memory_database().unwrap();
        ensure(&mut mem_conn).unwrap();
        for b in &books {
            mem_conn
                .execute(
                    "INSERT INTO library_books(
                        id, title, authors, citation_aliases_json, page_label_offset,
                        file_rel_path, file_sha256, page_count, created_ms, updated_ms
                    ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                    params![
                        b.id,
                        b.title,
                        b.authors,
                        serde_json::to_string(&b.citation_aliases).unwrap(),
                        b.page_label_offset,
                        b.file_rel_path,
                        b.file_sha256,
                        b.page_count,
                        b.created_ms,
                        b.updated_ms,
                    ],
                )
                .unwrap();
        }

        let dll = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("src-tauri")
            .join("vendor")
            .join("pdfium")
            .join("win-x64")
            .join("pdfium.dll");
        let engine = crate::library::PdfEngine::new(Some(dll), 16 * 1024 * 1024).unwrap();

        let tx = mem_conn.transaction().unwrap();
        let mut report_rows = Vec::new();
        for &(fname, raw_json) in R1_FILES {
            let doc: Value = serde_json::from_str(raw_json).unwrap();
            let item_id = doc["itemId"].as_str().unwrap();
            let rev_id = doc["revisionId"].as_str().unwrap();
            for src in doc["payload"]["sources"].as_array().unwrap() {
                let sid = src["sourceId"].as_str().unwrap();
                let lookup = prepare_resource_source_lookup(
                    &tx,
                    &json!({"itemId": item_id, "revisionId": rev_id, "source": sid}),
                )
                .unwrap();
                let matches =
                    resolve_resource_source_matches(&lookup, Some(&engine), Some(&qa_root));
                match (fname, sid) {
                    ("ibw.json", "S2") => {
                        assert_eq!(matches.len(), 1, "Devine S2 must match only Miller");
                        assert!(matches[0].book_title.contains("Miller"));
                        assert_eq!(matches[0].page_index, 1097, "Devine must resolve to PDF 1098");
                        assert_eq!(matches[0].printed_page.as_deref(), Some("814"));
                        assert!(!matches[0].page_approximate, "Devine must not flag approximate");
                    }
                    ("apfel.json", "S2") => {
                        assert_eq!(matches.len(), 1, "Apfel S2 must match only Morgan, no Miller");
                        assert!(matches[0].book_title.contains("Morgan"));
                        assert_eq!(matches[0].page_index, 369, "Apfel must resolve to PDF 370");
                        assert_eq!(matches[0].printed_page.as_deref(), Some("PDF 370"));
                        assert!(!matches[0].page_approximate, "Apfel must not flag approximate");
                    }
                    ("pro.json", "S2") => {
                        assert_eq!(matches.len(), 1);
                        assert!(matches[0].book_title.contains("Morgan"));
                        assert_eq!(matches[0].page_index, 239);
                        assert!(!matches[0].page_approximate);
                    }
                    _ => {
                        assert!(
                            matches.is_empty(),
                            "{fname} {sid} must remain unmatched on 6-book QA store"
                        );
                    }
                }
                report_rows.push(json!({
                    "file": fname,
                    "sourceId": sid,
                    "rawReference": lookup.raw_reference,
                    "matches": matches,
                }));
            }
        }
        let _ = engine.close_all_books();
        if let Some(out_path) = std::env::var_os("ASH_QA_EVIDENCE_OUT") {
            let doc = json!({
                "issue": 327,
                "branch": "fix/327-built-in-source-locators",
                "commitSha": std::env::var("ASH_QA_COMMIT_SHA").unwrap_or_default(),
                "qaBooksCount": books.len(),
                "sqliteReadOnly": true,
                "r1Sources": report_rows,
            });
            std::fs::write(out_path, serde_json::to_string_pretty(&doc).unwrap()).unwrap();
        }
    }
}
