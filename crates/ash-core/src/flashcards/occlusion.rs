//! Basic cards sharing one immutable, content-addressed PNG. All coordinates refer
//! to the displayed bitmap, after PDF rotation. Never return a fallback original.
use super::{
    store::{create_in_tx, delete_in_tx, update_in_tx},
    *,
};
use crate::qbank::canonical_json::sha256_bytes_hex;
use ash_storage::StorageLayout;
use rusqlite::{Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::{Cursor, Read},
};
use uuid::Uuid;
type Result<T> = std::result::Result<T, FlashcardError>;
fn invalid() -> FlashcardError {
    FlashcardError::InvalidImage("Dữ liệu thẻ ảnh không hợp lệ. Hãy khôi phục từ bản sao lưu.")
}
#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}
impl Rect {
    pub fn valid(self) -> bool {
        [self.x, self.y, self.w, self.h]
            .iter()
            .all(|n| n.is_finite())
            && self.x >= 0.
            && self.y >= 0.
            && self.w > 0.
            && self.h > 0.
            && self.x + self.w <= 1.
            && self.y + self.h <= 1.
    }
    pub fn edges(self, w: u32, h: u32) -> Result<[u32; 4]> {
        if !self.valid() {
            return Err(invalid());
        }
        let (a, b) = (f64::from(w), f64::from(h));
        let edges = [
            (a * self.x).floor() as u32,
            (b * self.y).floor() as u32,
            (a * (self.x + self.w)).ceil() as u32,
            (b * (self.y + self.h)).ceil() as u32,
        ];
        if edges[0] >= edges[2] || edges[1] >= edges[3] {
            return Err(invalid());
        }
        Ok(edges)
    }
}
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Region {
    pub id: Uuid,
    pub rect: Rect,
}
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub book: Uuid,
    pub file_sha: String,
    pub page: u32,
    pub crop: Rect,
}
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    pub version: u32,
    pub kind: String,
    pub group: Uuid,
    pub target: Uuid,
    pub regions: Vec<Region>,
    pub only_target: bool,
    pub sha256: String,
    pub source: Source,
}
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Question {
    pub id: Uuid,
    pub rect: Rect,
    pub answer: String,
    pub pearl: Option<String>,
}
#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub group: Uuid,
    pub source: Source,
    pub deck: Option<String>,
    pub only_target: bool,
    pub questions: Vec<Question>,
    #[serde(default)]
    pub expected: BTreeMap<String, i64>,
    #[serde(default)]
    pub confirm_delete: bool,
}
fn hash_ok(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
pub fn metadata(card: &FlashcardRecord) -> Result<Meta> {
    let m: Meta =
        serde_json::from_value(card.source_ref["occlusion"].clone()).map_err(|_| invalid())?;
    let mut ids = HashSet::new();
    if m.version != 1
        || m.kind != "image_occlusion"
        || !hash_ok(&m.sha256)
        || !hash_ok(&m.source.file_sha)
        || !m.source.crop.valid()
        || card.image_refs.len() != 1
        || card.image_refs[0].sha256 != m.sha256
        || m.regions.len() > 100
        || m.regions
            .iter()
            .any(|r| !r.rect.valid() || !ids.insert(r.id))
        || !ids.contains(&m.target)
    {
        return Err(invalid());
    }
    Ok(m)
}
fn check_png(bytes: &[u8]) -> Result<()> {
    let h = inspect_and_validate_image_bytes(bytes)?;
    if h.file_ext != "png" || u64::from(h.width) * u64::from(h.height) > 8_000_000 {
        return Err(invalid());
    }
    Ok(())
}
fn blob(layout: &StorageLayout, sha: &str) -> Result<Vec<u8>> {
    if !hash_ok(sha) {
        return Err(invalid());
    }
    let path = layout.media_flashcards_dir.join(format!("{sha}.png"));
    let md = fs::symlink_metadata(&path)?;
    if media::is_symlink_or_reparse(&fs::symlink_metadata(&layout.media_flashcards_dir)?)
        || media::is_symlink_or_reparse(&md)
        || !md.is_file()
        || md.len() > MAX_FLASHCARD_IMAGE_BYTES as u64
    {
        return Err(invalid());
    }
    let mut bytes = vec![];
    fs::File::open(path)?
        .take(MAX_FLASHCARD_IMAGE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)?;
    if sha256_bytes_hex(&bytes) != sha {
        return Err(invalid());
    }
    check_png(&bytes)?;
    Ok(bytes)
}
pub fn face(layout: &StorageLayout, card: &FlashcardRecord, reveal: bool) -> Result<Vec<u8>> {
    let meta = metadata(card)?;
    let bytes = blob(layout, &meta.sha256)?;
    let mut img = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)
        .map_err(|_| invalid())?
        .into_rgba8();
    if reveal {
        return Ok(bytes);
    }
    for active in [false, true] {
        for r in &meta.regions {
            if (r.id == meta.target) != active || (!active && meta.only_target) {
                continue;
            }
            let [x, y, right, bottom] = r.rect.edges(img.width(), img.height())?;
            let color = if active {
                [195, 80, 57, 255]
            } else {
                [40, 57, 67, 255]
            };
            for j in y..bottom {
                for i in x..right {
                    img.put_pixel(i, j, image::Rgba(color))
                }
            }
        }
    }
    let mut out = Cursor::new(vec![]);
    img.write_to(&mut out, image::ImageFormat::Png)
        .map_err(|_| invalid())?;
    Ok(out.into_inner())
}
pub fn redact(card: &mut FlashcardRecord) {
    if card.source_ref.get("occlusion").is_some() {
        card.back.clear();
        card.extra_note = None;
        card.cloze_template = None;
        card.image_refs.clear();
        card.front = metadata_label(card);
        card.source_ref = json!({"occlusion":true});
    }
}
fn metadata_label(card: &FlashcardRecord) -> String {
    let v = &card.source_ref["occlusion"];
    let n = v["regions"]
        .as_array()
        .and_then(|r| r.iter().position(|s| s["id"] == v["target"]))
        .unwrap_or_default()
        + 1;
    format!("Vùng {n} được đánh dấu là gì?")
}
fn members(c: &Connection, group: Uuid) -> Result<BTreeMap<Uuid, FlashcardRecord>> {
    let mut stmt=c.prepare("SELECT id FROM flashcards WHERE deleted_at_ms IS NULL AND json_extract(source_ref_json,'$.occlusion.group')=?1")?;
    let mut out = BTreeMap::new();
    for row in stmt.query_map([group.to_string()], |r| r.get::<_, String>(0))? {
        let card = get_flashcard(c, &row?)?.ok_or_else(invalid)?;
        let m = metadata(&card)?;
        if out.insert(m.target, card).is_some() {
            return Err(invalid());
        }
    }
    Ok(out)
}
pub fn edit_group(c: &Connection, layout: &StorageLayout, id: &str) -> Result<(Group, Vec<u8>)> {
    let card = get_flashcard(c, id)?.ok_or_else(invalid)?;
    let m = metadata(&card)?;
    let cards = members(c, m.group)?;
    let mut questions = vec![];
    let mut expected = BTreeMap::new();
    for region in &m.regions {
        if let Some(item) = cards.get(&region.id) {
            let other = metadata(item)?;
            if other.sha256 != m.sha256 || other.regions != m.regions {
                return Err(invalid());
            }
            expected.insert(item.id.clone(), item.updated_ms);
            questions.push(Question {
                id: region.id,
                rect: region.rect,
                answer: item.back.clone(),
                pearl: item.extra_note.clone(),
            });
        }
    }
    Ok((
        Group {
            group: m.group,
            source: m.source,
            deck: Some(card.deck_id.clone()),
            only_target: m.only_target,
            questions,
            expected,
            confirm_delete: false,
        },
        face(layout, &card, true)?,
    ))
}
pub fn save(
    c: &mut Connection,
    layout: &StorageLayout,
    g: Group,
    png: Option<&[u8]>,
    now: i64,
) -> Result<usize> {
    let mut seen = HashSet::new();
    if !g.source.crop.valid()
        || !hash_ok(&g.source.file_sha)
        || g.questions.is_empty()
        || g.questions.len() > 100
        || g.questions
            .iter()
            .any(|q| !seen.insert(q.id) || !q.rect.valid() || q.answer.trim().is_empty())
    {
        return Err(invalid());
    }
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut cards = members(&tx, g.group)?;
    let existing = cards.values().next().map(metadata).transpose()?;
    let sha = if let Some(bytes) = png {
        check_png(bytes)?;
        sha256_bytes_hex(bytes)
    } else {
        let old = existing.as_ref().ok_or_else(invalid)?;
        if old.source != g.source {
            return Err(invalid());
        }
        blob(layout, &old.sha256)?;
        old.sha256.clone()
    };
    let regions: Vec<_> = g
        .questions
        .iter()
        .map(|q| Region {
            id: q.id,
            rect: q.rect,
        })
        .collect();
    let unchanged = cards.len() == regions.len()
        && g.questions.iter().all(|q| {
            cards.get(&q.id).is_some_and(|card| {
                card.back == q.answer.trim()
                    && card.extra_note.as_deref().unwrap_or("")
                        == q.pearl.as_deref().unwrap_or("").trim()
                    && g.deck.as_ref().is_none_or(|d| d == &card.deck_id)
                    && metadata(card).is_ok_and(|m| {
                        m.regions == regions
                            && m.sha256 == sha
                            && m.only_target == g.only_target
                            && m.source == g.source
                    })
            })
        });
    if unchanged {
        return Ok(cards.len());
    }
    if cards
        .values()
        .map(|x| (x.id.clone(), x.updated_ms))
        .collect::<BTreeMap<_, _>>()
        != g.expected
        || (!cards.is_empty() && png.is_some())
        || (!g.confirm_delete && cards.keys().any(|k| !seen.contains(k)))
    {
        return Err(FlashcardError::InvalidInput(
            "Nhóm đã thay đổi hoặc cần xác nhận xóa vùng.",
        ));
    }
    if cards.is_empty() && tx.query_row("SELECT EXISTS(SELECT 1 FROM flashcards WHERE json_extract(source_ref_json,'$.occlusion.group')=?1)",[g.group.to_string()],|r|r.get::<_,bool>(0))?{return Err(invalid())}
    let path = layout.media_flashcards_dir.join(format!("{sha}.png"));
    let fresh = png.is_some()
        && !path.try_exists()?
        && !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM flashcard_media_blobs WHERE sha256=?1)",
            [&sha],
            |r| r.get::<_, bool>(0),
        )?;
    let write = (|| -> Result<usize> {
        if let Some(bytes) = png {
            media::ingest_in_tx(&tx, layout, bytes, now)?;
        }
        for (i, q) in g.questions.iter().enumerate() {
            let m = Meta {
                version: 1,
                kind: "image_occlusion".into(),
                group: g.group,
                target: q.id,
                regions: regions.clone(),
                only_target: g.only_target,
                sha256: sha.clone(),
                source: g.source.clone(),
            };
            let input = json!({"deckId":g.deck,"cardType":"basic","front":format!("Vùng {} được đánh dấu là gì?",i+1),"back":q.answer,
   "extraNote":q.pearl,"imageRefs":[{"sha256":sha}],"sourceRef":{"occlusion":m}});
            if let Some(old) = cards.remove(&q.id) {
                update_in_tx(
                    &tx,
                    &old.id,
                    serde_json::from_value(input).map_err(|_| invalid())?,
                    now.max(old.updated_ms + 1),
                )?;
            } else {
                create_in_tx(
                    &tx,
                    serde_json::from_value(input).map_err(|_| invalid())?,
                    now,
                )?;
            }
        }
        for card in cards.values() {
            delete_in_tx(&tx, &card.id, now)?;
        }
        tx.commit()?;
        Ok(g.questions.len())
    })();
    if fresh && write.is_err() {
        let _ = fs::remove_file(path);
    }
    write
}
