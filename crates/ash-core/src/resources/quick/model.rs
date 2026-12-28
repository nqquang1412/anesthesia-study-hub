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
    /// Mã đầu sách chung cho các bản dịch và bản gốc.
    pub source_id: String,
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
    // Chỉ trả tham chiếu đã kiểm lại trong kho hiện tại qua Item::verified_r1.
    #[serde(skip_serializing)]
    pub(super) r1: Option<R1Reference>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Anchor {
    pub anchor_id: String,
    pub source_id: String,
    pub location: String,
    // Bài báo hoặc trích dẫn chưa gắn PDF vẫn có vị trí thư mục.
    pub pages: Vec<Page>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Page {
    pub edition_id: String,
    pub pdf_page: u32,
    pub printed_label: Option<String>,
    pub translation_note: Option<String>,
    /// `[x, y, w, h]` chuẩn hóa từ góc trên trái, chỉ trên trang PDF này.
    pub rects: Vec<[f64; 4]>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct R1Reference {
    pub item_id: String,
    pub revision_id: String,
    pub sha256: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifiedR1<'a> {
    #[serde(flatten)]
    pub reference: &'a R1Reference,
    pub target_kind: &'static str,
}

#[derive(Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(super) enum Content {
    Drug {
        class: Cited,
        forms: Vec<Cited>,
        doses: Vec<Dose>,
        onset: Vec<Timing>,
        duration: Vec<Timing>,
        cautions: Vec<Cited>,
        missing: Vec<String>,
    },
    Formula {
        result: String,
        expression: Expression,
        symbols: Vec<Symbol>,
        unit: Option<String>,
        limits: Vec<Cited>,
        reference: Vec<Lookup>,
    },
    Score {
        criteria: Vec<Lookup>,
        total: String,
        interpretations: Vec<Lookup>,
    },
    /// Trong gói Tra nhanh, Node.source là anchorId của cả cặp trang.
    Flowchart { nodes: Vec<Node> },
    Guideline {
        organization: String,
        published_year: u16,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        supersedes: Option<String>,
        key_updates: Vec<Cited>,
        recommendations: Vec<GuidelineRec>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        thresholds: Vec<Lookup>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        pitfalls: Vec<Cited>,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct GuidelineRec {
    pub section: String,
    pub statement: Cited,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strength: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub textbook_anchor_ids: Vec<String>,
}

/// Một giá trị hoặc một câu ghi chú. Tất cả đích thuộc đúng một đầu sách.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Cited {
    pub source_id: String,
    pub value: String,
    pub anchor_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub corroborated: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub supplementary: Option<bool>,
}

/// Mỗi phần tử là một ô liều. Chỉ ghép các ô theo nhóm hiển thị đã biên tập.
/// Thứ tự trong mảng được giữ nguyên kể cả khi hai ô cùng nhóm không liền nhau.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Dose {
    pub row_id: String,
    pub display_group: String,
    pub purpose: String,
    pub population: String,
    pub route: String,
    pub column: Column,
    pub level: Level,
    pub amount: Cited,
    pub unit: Option<String>,
    pub notes: Vec<Cited>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Timing {
    pub condition: String,
    pub level: Level,
    pub time: Cited,
    pub unit: Option<String>,
    #[serde(default)]
    pub qualitative: bool,
    pub notes: Vec<Cited>,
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
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(super) enum Expression {
    Symbol { id: String },
    Coefficient { value: String, unit: Option<String>, anchor_ids: Vec<String> },
    Sqrt { operand: Box<Expression> },
    Cases { branches: Vec<Branch> },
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
    pub unit: Option<String>,
    pub domain: String,
    pub anchor_ids: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Branch {
    pub condition: String,
    pub expression: Expression,
    pub anchor_ids: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Lookup {
    pub label: String,
    pub value: String,
    pub anchor_ids: Vec<String>,
}
