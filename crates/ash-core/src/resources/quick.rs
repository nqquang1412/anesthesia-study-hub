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

const APPROVED_EDITIONS: PinnedFile<'_> = PinnedFile {
    raw: include_str!("quick/v1/editions.json"),
    sha256: "c69b36a174cac9e1fd83a7805fa60671194c62a6de531b17e8bb4bdc16b355ed",
};

const APPROVED_ITEMS: &[(&str, PinnedFile<'_>)] = &[
    (
        "quick-propofol",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-propofol.json"),
            sha256: "fd01f9dd2b38099920507311b38ae5fdb1bffee2f154d4f34f254cdc7ba3eac0",
        },
    ),
    (
        "quick-ketamine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-ketamine.json"),
            sha256: "95488bc6c8da397d1d58769f4df10ccad857a616e2b276303d7edc03fa14d825",
        },
    ),
    (
        "quick-etomidate",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-etomidate.json"),
            sha256: "f86ffafee7faaadf62d2b0ee032ddff61e294542f7828bb868620f6122b79d47",
        },
    ),
    (
        "quick-midazolam",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-midazolam.json"),
            sha256: "0288d451b6b40ae7478a3005affdeed134f67c473e0fa75e13f55f6f0bbfa75e",
        },
    ),
    (
        "quick-thiopental",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-thiopental.json"),
            sha256: "2e7638405a9b1ba8c6d4fecb5c86520d0074f8883bf2ba414f36be19ecf0d3fd",
        },
    ),
    (
        "quick-fentanyl",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-fentanyl.json"),
            sha256: "3f10b08ee5c71f723f7ac1b39b723d792563031bdfab818b4a99d4e600c2fa3a",
        },
    ),
    (
        "quick-morphine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-morphine.json"),
            sha256: "2ff369b37cc7aa0799e6c4f732fb84fc97db21e5c8bbbc504c884fd0822910eb",
        },
    ),
    (
        "quick-sufentanil",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-sufentanil.json"),
            sha256: "cf930d36f76d39eac8071e2f2d07a11176d2dd3b2990f1cb2be0747b1415eb86",
        },
    ),
    (
        "quick-remifentanil",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-remifentanil.json"),
            sha256: "9688dd53b390d3f0ddf100eb73853924038d77059fd7065ca26c2d490da493b3",
        },
    ),
    (
        "quick-rocuronium",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-rocuronium.json"),
            sha256: "20076f601f83a8dd1edefdfda574cae5e802b4982d4863feb65dc851521d7537",
        },
    ),
    (
        "quick-succinylcholine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-succinylcholine.json"),
            sha256: "bf23e20f499975642162eca2089d46f3e7f6bc48dca889411bbd9e1d7daecb81",
        },
    ),
    (
        "quick-cisatracurium",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-cisatracurium.json"),
            sha256: "56daa6ba8970498ccbf9589a07505146207938573c029c535becfdf22137583c",
        },
    ),
    (
        "quick-sugammadex",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-sugammadex.json"),
            sha256: "89fc48ff92d57fcc9da4021b10c7b1bc623328e940d59b8fb839ebacdf0d0cea",
        },
    ),
    (
        "quick-neostigmine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-neostigmine.json"),
            sha256: "23fa3e8a625567530287f45a31797e77792f105facd257a9082db441609b52d5",
        },
    ),
    (
        "quick-lidocaine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-lidocaine.json"),
            sha256: "24485e5adc5e43d503b2f6aab8c290adaa6f657197a8a066934778ad00c48f2d",
        },
    ),
    (
        "quick-bupivacaine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-bupivacaine.json"),
            sha256: "2e71095ed1a973ed5df18f789be5bc77843c8fb3e29140ab470a23e6e03623b3",
        },
    ),
    (
        "quick-ropivacaine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-ropivacaine.json"),
            sha256: "78786d4dbac9515c44e39b95af3d9c7fe6781799cf01bdaa129906fec6d85653",
        },
    ),
    (
        "quick-ephedrine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-ephedrine.json"),
            sha256: "62cafb780d0a91eff4f3b9a5c65990072ac03d947e08752d74a741735973c536",
        },
    ),
    (
        "quick-phenylephrine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-phenylephrine.json"),
            sha256: "8bbef615d30e1fc884c1df896b10ef6e76f54b2f24f39586c35a344c35fc54c9",
        },
    ),
    (
        "quick-norepinephrine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-norepinephrine.json"),
            sha256: "5576ef60e1071265d5873bfc267a748f4ded46a0538df385491e3ac7846c0131",
        },
    ),
    (
        "quick-epinephrine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-epinephrine.json"),
            sha256: "86996f608f61255c60cdc154ff667f1c35976e55f71d1e6ddc6ca5a0f9ad0312",
        },
    ),
    (
        "quick-atropine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-atropine.json"),
            sha256: "ebca77f287b0ddf332f69e84f65dd2542adeb15ee044e9b79af50b7954c875b5",
        },
    ),
    (
        "quick-naloxone",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-naloxone.json"),
            sha256: "ea1adcc126b04c87fe0e866fcb3bca723cf5063174f17bfa9a056d566662f8df",
        },
    ),
    (
        "quick-ondansetron",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-ondansetron.json"),
            sha256: "8eda560e238b96c1fe290929061c44bb3abd146ea8625c76327f0810aceb09bd",
        },
    ),
    (
        "quick-dexamethasone",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-dexamethasone.json"),
            sha256: "52d3a3c233a95c08acb29218c6e4c1188a0221ad7dc6cb6fcf5d15e392fe8040",
        },
    ),
    (
        "quick-can-nang-hieu-chinh",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-can-nang-hieu-chinh.json"),
            sha256: "f00ff3fd5d2a9c26afc6270aa71b82393b124ef8e1c7e558a9a2eed01c820810",
        },
    ),
    (
        "quick-huyet-ap-trung-binh",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-huyet-ap-trung-binh.json"),
            sha256: "21aa05b7ee37f6c88b0c07d8f2bc93dba87601f920c2f6706b821550847d0ce3",
        },
    ),
    (
        "quick-khi-phe-nang",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-khi-phe-nang.json"),
            sha256: "9eff5470a6cab430f20343ba2f50e7ddec85cc16d2712f6592c2ad4c7bcad59e",
        },
    ),
    (
        "quick-ham-luong-oxy-dong-mach",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-ham-luong-oxy-dong-mach.json"),
            sha256: "1b1ca0f8a3f1eeb2b8783cf3f63e34bcb4ff4f3af709de7d8bb445076d2f1afa",
        },
    ),
    (
        "quick-phan-phoi-oxy",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-phan-phoi-oxy.json"),
            sha256: "c33b6ddc1ddd1a681ae2d889fb07cd27247a100ad3ec666175ea88cbba2f8e29",
        },
    ),
    (
        "quick-suc-can-mach-he-thong",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-suc-can-mach-he-thong.json"),
            sha256: "94cbd16909c87e5b11dd3c08cf343b77b3e623dc14f3105dd93b9fb680ef64e9",
        },
    ),
    (
        "quick-mau-mat-cho-phep",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-mau-mat-cho-phep.json"),
            sha256: "72aae423cd11b225626dd5d3b6252070139966957fa93a26294649812bf16081",
        },
    ),
    (
        "quick-dich-duy-tri-4-2-1",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-dich-duy-tri-4-2-1.json"),
            sha256: "386af8667e102b61c9756fb41670b0e5f2adbef50d808cb9fdcff6507ea245be",
        },
    ),
    (
        "quick-ong-noi-khi-quan-tre-em",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-ong-noi-khi-quan-tre-em.json"),
            sha256: "4369d204a98e8de06b964ebdcfe5645869fa14544c19f93a5a1985130ee025ef",
        },
    ),
    (
        "quick-khoang-trong-anion-hieu-chinh",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-khoang-trong-anion-hieu-chinh.json"),
            sha256: "647454e64ca73fc53aa6ec04f23a6146e825be57ec501c033df7973eb5e1fdb4",
        },
    ),
    (
        "quick-ibw-devine",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-ibw-devine.json"),
            sha256: "8cce68aabbd9bf15b9d54a963f9826cd91c6b523031067c17fed6b9185652973",
        },
    ),
    (
        "quick-apfel",
        PinnedFile {
            raw: include_str!("quick/v1/items/quick-apfel.json"),
            sha256: "7e4af5f77e380136ebd7c681c29ea5606a1bd94bf41b80e33e29815273fabd50",
        },
    ),
];

/// Chỉ nạp các lô học liệu đã duyệt và ghim băm toàn tệp tại thời điểm biên dịch.
pub fn embedded() -> &'static Pack {
    static PACK: LazyLock<Pack> =
        LazyLock::new(|| load(Some(APPROVED_EDITIONS), APPROVED_ITEMS));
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
