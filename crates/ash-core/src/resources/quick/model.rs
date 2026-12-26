//! Hợp đồng JSON v1. Các giá trị là văn bản đã biên tập, không có đầu vào để tính.
use super::super::{Node, Source};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Editions {
    pub pack_version: u8,
    pub editions: Vec<Edition>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edition {
    pub edition_id: String,
    pub title: String,
    pub edition: String,
    pub publisher: Option<String>,
    pub year: Option<u16>,
    pub language: String,
    pub file_sha256: String,
    pub page_count: u32,
    pub aliases: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Item {
    pub pack_version: u8,
    pub item_id: String,
    pub revision_id: String,
    pub language: String,
    pub reviewed_on: String,
    /// Băm payload nguyên bản trước khi bỏ đích PDF chưa xác minh.
    pub sha256: String,
    pub payload: Payload,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Payload {
    pub title: String,
    pub aliases: Vec<String>,
    pub group: String,
    pub scope: String,
    pub(super) sources: Vec<Source>,
    pub anchors: Vec<Anchor>,
    pub(super) content: Content,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Anchor {
    pub anchor_id: String,
    pub source_id: String,
    pub location: String,
    // Bài báo hoặc trích dẫn chưa gắn PDF vẫn có vị trí thư mục.
    pub page: Option<Page>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Page {
    pub edition_id: String,
    pub pdf_page: u32,
    pub printed_label: Option<String>,
    /// `[x, y, w, h]` chuẩn hóa từ góc trên trái, chỉ trên trang PDF này.
    pub rects: Vec<[f64; 4]>,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Content {
    Drug { rows: Vec<Row> },
    Formula { expression: Expression, symbols: Vec<Symbol>, unit: String },
    Score { criteria: Vec<Criterion> },
    /// Trong gói Tra nhanh, Node.source là anchorId để chỉ rõ vị trí từng bước.
    Flowchart { nodes: Vec<Node> },
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Row {
    pub row_id: String,
    pub context_id: String,
    pub context: String,
    pub kind: RowKind,
    /// Giữ nguyên nhãn đã duyệt, kể cả “không nêu”.
    pub population: String,
    pub route: Option<String>,
    pub form: Option<String>,
    pub order: u32,
    pub level: Level,
    pub cells: Vec<Cell>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum RowKind {
    Group,
    Form,
    Dose,
    Onset,
    Duration,
    Note,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Level {
    Primary,
    Additional,
}

#[derive(Clone, Copy, Deserialize, Serialize, Eq, PartialEq, Hash)]
#[serde(rename_all = "camelCase")]
pub(super) enum Column {
    First,
    Second,
    Supplementary,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Cell {
    pub column: Column,
    pub source_id: String,
    pub value: String,
    pub unit: Option<String>,
    #[serde(default)]
    pub qualitative: bool,
    pub anchor_ids: Vec<String>,
    pub note: Option<Note>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Note {
    pub text: String,
    pub anchor_ids: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(super) enum Expression {
    Symbol { id: String },
    Coefficient { value: String, unit: String, anchor_ids: Vec<String> },
    Binary { op: Operator, left: Box<Expression>, right: Box<Expression> },
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Operator {
    Add,
    Subtract,
    Multiply,
    Divide,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Symbol {
    pub id: String,
    pub label: String,
    pub unit: String,
    pub domain: String,
    pub anchor_ids: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Criterion {
    pub label: String,
    pub points: String,
    pub anchor_ids: Vec<String>,
}
