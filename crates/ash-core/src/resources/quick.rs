//! Gói Tra nhanh chỉ đọc, độc lập với cài đặt R1 và kho cá nhân.
//! Chỉ nhận các tệp và mã băm đã ghim trong bản dựng. Không nhận đường dẫn từ UI.
mod model;
mod validate;

use super::{Connection, OptionalExtension, Result, db, digest, pack, uuid};
pub use model::{Anchor, Edition, Item, Page, Payload, R1Reference, VerifiedR1};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read};
use std::sync::LazyLock;

const VERSION: u8 = 1;
const MAX_EMBEDDED_ENTRY_BYTES: u64 = 512 * 1024;
const QUICK_V1_ARCHIVE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/quick_v1.zip"));

pub struct Pack {
    /// Không có danh mục tin cậy thì mọi `Anchor.pages` đều bị bỏ.
    pub editions: Option<Vec<Edition>>,
    pub items: Vec<Item>,
    pub skipped: usize,
}

const APPROVED_EDITIONS_SHA256: &str =
    "c69b36a174cac9e1fd83a7805fa60671194c62a6de531b17e8bb4bdc16b355ed";

const APPROVED_ITEMS: &[(&str, &str)] = &[
    (
        "quick-propofol",
        "fd01f9dd2b38099920507311b38ae5fdb1bffee2f154d4f34f254cdc7ba3eac0",
    ),
    (
        "quick-ketamine",
        "95488bc6c8da397d1d58769f4df10ccad857a616e2b276303d7edc03fa14d825",
    ),
    (
        "quick-etomidate",
        "f86ffafee7faaadf62d2b0ee032ddff61e294542f7828bb868620f6122b79d47",
    ),
    (
        "quick-midazolam",
        "0288d451b6b40ae7478a3005affdeed134f67c473e0fa75e13f55f6f0bbfa75e",
    ),
    (
        "quick-thiopental",
        "2e7638405a9b1ba8c6d4fecb5c86520d0074f8883bf2ba414f36be19ecf0d3fd",
    ),
    (
        "quick-fentanyl",
        "3f10b08ee5c71f723f7ac1b39b723d792563031bdfab818b4a99d4e600c2fa3a",
    ),
    (
        "quick-morphine",
        "2ff369b37cc7aa0799e6c4f732fb84fc97db21e5c8bbbc504c884fd0822910eb",
    ),
    (
        "quick-sufentanil",
        "cf930d36f76d39eac8071e2f2d07a11176d2dd3b2990f1cb2be0747b1415eb86",
    ),
    (
        "quick-remifentanil",
        "9688dd53b390d3f0ddf100eb73853924038d77059fd7065ca26c2d490da493b3",
    ),
    (
        "quick-rocuronium",
        "20076f601f83a8dd1edefdfda574cae5e802b4982d4863feb65dc851521d7537",
    ),
    (
        "quick-succinylcholine",
        "bf23e20f499975642162eca2089d46f3e7f6bc48dca889411bbd9e1d7daecb81",
    ),
    (
        "quick-cisatracurium",
        "56daa6ba8970498ccbf9589a07505146207938573c029c535becfdf22137583c",
    ),
    (
        "quick-sugammadex",
        "89fc48ff92d57fcc9da4021b10c7b1bc623328e940d59b8fb839ebacdf0d0cea",
    ),
    (
        "quick-neostigmine",
        "23fa3e8a625567530287f45a31797e77792f105facd257a9082db441609b52d5",
    ),
    (
        "quick-lidocaine",
        "24485e5adc5e43d503b2f6aab8c290adaa6f657197a8a066934778ad00c48f2d",
    ),
    (
        "quick-bupivacaine",
        "2e71095ed1a973ed5df18f789be5bc77843c8fb3e29140ab470a23e6e03623b3",
    ),
    (
        "quick-ropivacaine",
        "78786d4dbac9515c44e39b95af3d9c7fe6781799cf01bdaa129906fec6d85653",
    ),
    (
        "quick-ephedrine",
        "62cafb780d0a91eff4f3b9a5c65990072ac03d947e08752d74a741735973c536",
    ),
    (
        "quick-phenylephrine",
        "8bbef615d30e1fc884c1df896b10ef6e76f54b2f24f39586c35a344c35fc54c9",
    ),
    (
        "quick-norepinephrine",
        "5576ef60e1071265d5873bfc267a748f4ded46a0538df385491e3ac7846c0131",
    ),
    (
        "quick-epinephrine",
        "86996f608f61255c60cdc154ff667f1c35976e55f71d1e6ddc6ca5a0f9ad0312",
    ),
    (
        "quick-atropine",
        "ebca77f287b0ddf332f69e84f65dd2542adeb15ee044e9b79af50b7954c875b5",
    ),
    (
        "quick-naloxone",
        "ea1adcc126b04c87fe0e866fcb3bca723cf5063174f17bfa9a056d566662f8df",
    ),
    (
        "quick-ondansetron",
        "8eda560e238b96c1fe290929061c44bb3abd146ea8625c76327f0810aceb09bd",
    ),
    (
        "quick-dexamethasone",
        "52d3a3c233a95c08acb29218c6e4c1188a0221ad7dc6cb6fcf5d15e392fe8040",
    ),
    (
        "quick-can-nang-hieu-chinh",
        "f00ff3fd5d2a9c26afc6270aa71b82393b124ef8e1c7e558a9a2eed01c820810",
    ),
    (
        "quick-huyet-ap-trung-binh",
        "21aa05b7ee37f6c88b0c07d8f2bc93dba87601f920c2f6706b821550847d0ce3",
    ),
    (
        "quick-khi-phe-nang",
        "9eff5470a6cab430f20343ba2f50e7ddec85cc16d2712f6592c2ad4c7bcad59e",
    ),
    (
        "quick-ham-luong-oxy-dong-mach",
        "1b1ca0f8a3f1eeb2b8783cf3f63e34bcb4ff4f3af709de7d8bb445076d2f1afa",
    ),
    (
        "quick-phan-phoi-oxy",
        "c33b6ddc1ddd1a681ae2d889fb07cd27247a100ad3ec666175ea88cbba2f8e29",
    ),
    (
        "quick-suc-can-mach-he-thong",
        "94cbd16909c87e5b11dd3c08cf343b77b3e623dc14f3105dd93b9fb680ef64e9",
    ),
    (
        "quick-mau-mat-cho-phep",
        "72aae423cd11b225626dd5d3b6252070139966957fa93a26294649812bf16081",
    ),
    (
        "quick-dich-duy-tri-4-2-1",
        "386af8667e102b61c9756fb41670b0e5f2adbef50d808cb9fdcff6507ea245be",
    ),
    (
        "quick-ong-noi-khi-quan-tre-em",
        "4369d204a98e8de06b964ebdcfe5645869fa14544c19f93a5a1985130ee025ef",
    ),
    (
        "quick-khoang-trong-anion-hieu-chinh",
        "647454e64ca73fc53aa6ec04f23a6146e825be57ec501c033df7973eb5e1fdb4",
    ),
    (
        "quick-ibw-devine",
        "8cce68aabbd9bf15b9d54a963f9826cd91c6b523031067c17fed6b9185652973",
    ),
    (
        "quick-apfel",
        "7e4af5f77e380136ebd7c681c29ea5606a1bd94bf41b80e33e29815273fabd50",
    ),
    (
        "quick-co-that-thanh-quan",
        "8d969d9fd4f9ce61579dd59338428ab8017b4c0ab27b8374fdf47cf2e820828e",
    ),
    (
        "quick-co-that-phe-quan",
        "96e3ad980caebb2fb06290d25b458e035d7c43a7f9f0f69f5131a0a7b6185bcf",
    ),
    (
        "quick-tut-huyet-ap-sau-te-tuy-song",
        "53e0bc1c101ea10ed135df2a2363ff23a0a748f9e58d991d929735d9b686a1f7",
    ),
    (
        "quick-te-tuy-song-toan-bo",
        "4af891f270114fdc34019342e77113e032558c0b474d6d343631a79a48b19466",
    ),
    (
        "quick-chay-mau-lon",
        "d834c6a15e9067794580c564948b17213e980bb560fb5ec71156b12cd924855a",
    ),
    (
        "quick-das",
        "e7b2d940903256412c814e7042ca718fb6a20e6318365a3d1746b956e18802be",
    ),
    (
        "quick-rcuk",
        "fc3e369ed7d1a9283ad962d19e1f563fb0aa000e7b3a797f0af606c18ba73480",
    ),
    (
        "quick-mh",
        "7f8f9bd6d808d946e2b3737b246a922b56bfa36edbe2c94a471c16cbbcfe8a95",
    ),
    (
        "quick-last",
        "380ef82246c670d1d09ba8f7410bf2e96deb536ff33189045f642c8d2619a5ae",
    ),
];

fn read_archive_entry(archive: &mut zip::ZipArchive<Cursor<&[u8]>>, name: &str) -> Option<String> {
    let entry = archive.by_name(name).ok()?;
    if entry.size() > MAX_EMBEDDED_ENTRY_BYTES {
        return None;
    }
    let mut buf = String::with_capacity(entry.size() as usize);
    entry
        .take(MAX_EMBEDDED_ENTRY_BYTES + 1)
        .read_to_string(&mut buf)
        .ok()?;
    (buf.len() as u64 <= MAX_EMBEDDED_ENTRY_BYTES).then_some(buf)
}

fn load_embedded_archive() -> Pack {
    let Ok(mut archive) = zip::ZipArchive::new(Cursor::new(QUICK_V1_ARCHIVE)) else {
        return Pack {
            editions: None,
            items: Vec::new(),
            skipped: APPROVED_ITEMS.len(),
        };
    };
    let editions_raw = read_archive_entry(&mut archive, "editions.json");
    let editions_pin = editions_raw.as_deref().map(|raw| PinnedFile {
        raw,
        sha256: APPROVED_EDITIONS_SHA256,
    });

    let mut raw_items: Vec<Option<String>> = Vec::with_capacity(APPROVED_ITEMS.len());
    for &(id, _) in APPROVED_ITEMS {
        raw_items.push(read_archive_entry(&mut archive, &format!("items/{id}.json")));
    }
    let item_pins: Vec<(&str, PinnedFile<'_>)> = APPROVED_ITEMS
        .iter()
        .zip(raw_items.iter())
        .map(|(&(id, sha256), raw_opt)| {
            (
                id,
                PinnedFile {
                    raw: raw_opt.as_deref().unwrap_or(""),
                    sha256,
                },
            )
        })
        .collect();
    load(editions_pin, &item_pins)
}

/// Chỉ nạp các lô học liệu đã duyệt và ghim băm toàn tệp tại thời điểm biên dịch.
pub fn embedded() -> &'static Pack {
    static PACK: LazyLock<Pack> = LazyLock::new(load_embedded_archive);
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
            model::Content::Guideline { .. } => "guideline",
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

    /// Chỉ cấp liên kết cho đúng mẫu tích hợp (R1/R2) đang hoạt động trong kho hiện tại.
    /// Không lưu kết quả trên gói dùng chung giữa các lần mở kho.
    pub fn verified_r1(&self, c: &Connection) -> Result<Option<VerifiedR1<'_>>> {
        let Some(link) = &self.payload.r1 else {
            return Ok(None);
        };
        let allowed_kinds: &[&str] = match self.payload.content {
            model::Content::Formula { .. } => &["formula"],
            model::Content::Score { .. } => &["score"],
            model::Content::Flowchart { .. } => &["osce"],
            model::Content::Guideline { .. } => &["osce", "score", "formula"],
            model::Content::Drug { .. } => return Ok(None),
        };
        // resource_pack là bảng tạm chỉ do pack::install tạo sau khi kiểm ghim R1/R2.
        let Some(meta) = pack::metadata(c, &link.item_id)? else {
            return Ok(None);
        };
        if !matches!(meta["packVersion"].as_str(), Some("R1" | "R2"))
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
        let Some(&target_kind) = body["kind"]
            .as_str()
            .and_then(|k| allowed_kinds.iter().find(|&&allowed| allowed == k))
        else {
            return Ok(None);
        };
        Ok((digest(&body) == link.sha256).then_some(VerifiedR1 {
            reference: link,
            target_kind,
        }))
    }
}

#[cfg(test)]
mod tests;
