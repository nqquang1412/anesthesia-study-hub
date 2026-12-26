//! Gói Tra nhanh chỉ đọc, độc lập với cài đặt R1 và kho cá nhân.
//! Chỉ nhận các tệp và mã băm đã ghim trong bản dựng. Không nhận đường dẫn từ UI.
mod model;
mod validate;

use super::{Connection, OptionalExtension, Result, db, digest, pack, uuid};
pub use model::{Anchor, Edition, Item, Page, Payload, R1Reference};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

const VERSION: u8 = 1;

pub struct Pack {
    /// Không có danh mục tin cậy thì mọi `Anchor.pages` đều bị bỏ.
    pub editions: Option<Vec<Edition>>,
    pub items: Vec<Item>,
    pub skipped: usize,
}

/// Chưa có lô nội dung được duyệt. Bộ giả chỉ được nhúng trong `#[cfg(test)]`.
pub fn embedded() -> &'static Pack {
    static PACK: LazyLock<Pack> = LazyLock::new(|| load(None, &[]));
    &PACK
}

#[derive(Clone, Copy)]
struct PinnedFile<'a> {
    raw: &'a str,
    sha256: &'a str,
}

impl PinnedFile<'_> {
    fn parse<T: serde::de::DeserializeOwned>(&self) -> Result<T> {
        if db::sha256_hex_bytes(self.raw.as_bytes()) != self.sha256 {
            return Err("unapproved_file".into());
        }
        Ok(serde_json::from_str(self.raw)?)
    }
}

fn load_editions(file: PinnedFile<'_>) -> Result<Vec<Edition>> {
    let catalog: model::Editions = file.parse()?;
    if catalog.pack_version != VERSION || catalog.editions.is_empty() {
        return Err("invalid_catalog".into());
    }
    let mut ids = HashSet::new();
    let mut hashes = HashSet::new();
    for e in &catalog.editions {
        if !ids.insert(&e.edition_id)
            || !hashes.insert(&e.file_sha256)
            || e.edition_id.trim() != e.edition_id
            || e.source_id.trim() != e.source_id
            || [&e.source_id, &e.edition_id, &e.title, &e.edition]
                .iter()
                .any(|s| s.trim().is_empty())
            || (e.publisher.is_none() && e.year.is_none())
            || e.publisher.as_ref().is_some_and(|s| s.trim().is_empty())
            || e.year == Some(0)
            || !matches!(e.language.as_str(), "vi" | "en")
            || e.page_count == 0
            || e.file_sha256.len() != 64
            || !e.file_sha256.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
            || e.aliases.iter().any(|s| s.trim().is_empty())
        {
            return Err("invalid_edition".into());
        }
    }
    Ok(catalog.editions)
}

fn load_item(id: &str, file: PinnedFile<'_>, editions: Option<&[Edition]>) -> Result<Item> {
    // Băm JSON gốc đã sắp khóa trước khi điền mặc định hay bỏ đích PDF.
    let raw: Value = file.parse()?;
    uuid(&raw, "revisionId")?;
    if digest(&raw["payload"]) != raw["sha256"] {
        return Err("invalid_digest".into());
    }
    let mut item: Item = serde_json::from_value(raw)?;
    if item.pack_version != VERSION || item.language != "vi" {
        return Err("invalid_version_or_language".into());
    }
    // Không dùng UUID của học liệu cá nhân/R1 làm khóa của Tra nhanh.
    if item.item_id != id
        || !id.strip_prefix("quick-").is_some_and(|slug| {
            !slug.is_empty() && slug.bytes().all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'))
        })
    {
        return Err("invalid_item_id".into());
    }
    pack::review_date(&item.reviewed_on)?;
    validate::payload(&mut item.payload, &item.reviewed_on, editions)?;
    Ok(item)
}

fn load(catalog: Option<PinnedFile<'_>>, files: &[(&str, PinnedFile<'_>)]) -> Pack {
    let editions = catalog.and_then(|file| load_editions(file).ok());
    // Một khóa manifest trùng luôn mơ hồ, kể cả khi một bản bị hỏng.
    let mut slots = HashMap::new();
    for &(id, _) in files {
        *slots.entry(id).or_insert(0) += 1;
    }
    let mut items = Vec::new();
    let mut revisions = HashMap::new();
    for &(id, file) in files {
        if slots[id] == 1
            && let Ok(item) = load_item(id, file, editions.as_deref())
        {
            *revisions.entry(item.revision_id.clone()).or_insert(0) += 1;
            items.push(item);
        }
    }
    items.retain(|item| revisions[&item.revision_id] == 1);
    Pack {
        editions,
        skipped: files.len() - items.len(),
        items,
    }
}

impl Item {
    /// Chỉ gửi siêu dữ liệu tìm kiếm và liên kết R1 còn hợp lệ trong kho này.
    pub fn summary(&self, c: &Connection) -> Result<Value> {
        let kind = match self.payload.content {
            model::Content::Drug { .. } => "drug",
            model::Content::Formula { .. } => "formula",
            model::Content::Score { .. } => "score",
            model::Content::Flowchart { .. } => "flowchart",
        };
        Ok(json!({
            "itemId": self.item_id, "revisionId": self.revision_id, "kind": kind,
            "title": self.payload.title, "aliases": self.payload.aliases, "group": self.payload.group,
            "r1": self.verified_r1(c)?,
        }))
    }

    /// Không tuần tự hóa Item trực tiếp qua IPC. Đích PDF chỉ do quick_source cấp.
    pub fn detail(&self, c: &Connection) -> Result<Value> {
        let anchors: Vec<_> = self.payload.anchors.iter().map(|a| json!({
            "anchorId": a.anchor_id, "sourceId": a.source_id, "location": a.location,
        })).collect();
        let mut detail = self.summary(c)?;
        detail["reviewedOn"] = json!(self.reviewed_on);
        detail["language"] = json!(self.language);
        detail["scope"] = json!(self.payload.scope);
        detail["sources"] = json!(self.payload.sources);
        detail["anchors"] = json!(anchors);
        detail["content"] = json!(self.payload.content);
        Ok(detail)
    }

    /// Chỉ cấp liên kết cho đúng mẫu R1 đang hoạt động trong kho hiện tại.
    /// Không lưu kết quả trên gói dùng chung giữa các lần mở kho.
    pub fn verified_r1(&self, c: &Connection) -> Result<Option<&R1Reference>> {
        let Some(link) = &self.payload.r1 else {
            return Ok(None);
        };
        let kind = match self.payload.content {
            model::Content::Formula { .. } => "formula",
            model::Content::Score { .. } => "score",
            model::Content::Flowchart { .. } => "osce",
            model::Content::Drug { .. } => return Ok(None),
        };
        // resource_pack là bảng tạm chỉ do pack::install tạo sau khi kiểm ghim R1.
        let Some(meta) = pack::metadata(c, &link.item_id)? else {
            return Ok(None);
        };
        if meta["packVersion"] != "R1"
            || meta["itemId"] != link.item_id
            || meta["revisionId"] != link.revision_id
            || meta["sha256"] != link.sha256
        {
            return Ok(None);
        }
        let raw: Option<String> = c
            .query_row(
                "SELECT r.payload FROM study_resource_heads h
                 JOIN study_resource_revisions r USING(item, channel, revision)
                 WHERE h.item=?1 AND h.channel='body' AND h.revision=?2 AND r.digest=?3
                   AND r.device='pack' AND r.deleted=0
                   AND NOT EXISTS (SELECT 1 FROM study_resource_heads
                                   WHERE item=?1 AND channel='body' AND revision<>?2)",
                (&link.item_id, &link.revision_id, &link.sha256),
                |r| r.get(0),
            )
            .optional()?;
        let Some(raw) = raw else {
            return Ok(None);
        };
        let body: Value = serde_json::from_str(&raw)?;
        Ok((body["kind"] == kind && digest(&body) == link.sha256).then_some(link))
    }
}

#[cfg(test)]
mod tests;
