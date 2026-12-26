//! Gói Tra nhanh chỉ đọc, độc lập với cài đặt R1 và kho cá nhân.
//! Chỉ nhận các tệp và mã băm đã ghim trong bản dựng. Không nhận đường dẫn từ UI.
mod model;
mod validate;

use super::{Result, db, digest, pack, uuid};
pub use model::{Anchor, Edition, Item, Page, Payload};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

const VERSION: u8 = 1;

pub struct Pack {
    /// Không có danh mục tin cậy thì mọi `Anchor.page` đều bị bỏ.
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
            || [&e.edition_id, &e.title, &e.edition]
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
    let mut item: Item = file.parse()?;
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
    // Băm JSON gốc đã sắp khóa, trước khi điền giá trị mặc định hay bỏ đích PDF.
    let raw: Value = serde_json::from_str(file.raw)?;
    uuid(&raw, "revisionId")?;
    if digest(&raw["payload"]) != item.sha256 {
        return Err("invalid_digest".into());
    }
    validate::payload(&mut item.payload, &item.reviewed_on, editions)?;
    Ok(item)
}

fn load(catalog: Option<PinnedFile<'_>>, files: &[(&str, PinnedFile<'_>)]) -> Pack {
    let editions = catalog.and_then(|file| load_editions(file).ok());
    let mut items = Vec::new();
    let mut counts = HashMap::new();
    for &(id, file) in files {
        if let Ok(item) = load_item(id, file, editions.as_deref()) {
            *counts.entry(item.item_id.clone()).or_insert(0) += 1;
            *counts.entry(item.revision_id.clone()).or_insert(0) += 1;
            items.push(item);
        }
    }
    // Không chọn ngầm tệp đầu tiên nếu khóa đã xác thực vẫn bị trùng.
    items.retain(|item| counts[&item.item_id] == 1 && counts[&item.revision_id] == 1);
    Pack {
        editions,
        skipped: files.len() - items.len(),
        items,
    }
}

#[cfg(test)]
mod tests;
