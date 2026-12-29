use rusqlite::Connection;
use serde_json::{Value, json};

pub const ITEM: &str = "dd84ca13-dbb3-5627-b384-95d68ed5fb1d";
pub const OLD_REV: &str = "67af04ad-d562-5600-88c6-99544e7ce7dd";
const OLD_SHA: &str = "17fce0bbd63cd5468d070385cfb6fc90e1b159930d48e94171b3edcb51c4e351";

pub fn install_v052(c: &Connection) -> Value {
    // Dựng lại đúng payload R1 cũ, không để sẵn revision mới trong CSDL.
    let mut file: Value =
        serde_json::from_str(include_str!("../../src/resources/r1/last.json")).unwrap();
    let mut old = file["payload"].take();
    if let Some(obj) = old.as_object_mut() {
        obj.remove("loops");
        obj.remove("callouts");
    }
    if let Some(nodes) = old["nodes"].as_array_mut() {
        for n in nodes {
            if let Some(n_obj) = n.as_object_mut() {
                n_obj.remove("title");
                n_obj.remove("chips");
                n_obj.remove("tone");
                n_obj.remove("parallel");
            }
        }
    }
    old["sources"][0]["checked"] = json!("2026-12-14");
    old["nodes"][3]["answer"] = json!(old["nodes"][3]["answer"].as_str().unwrap().replace(
        "Trong hồi sức LAST, ASRA lưu ý dùng adrenaline với liều nhỏ hơn so với liều dùng",
        "ASRA lưu ý dùng adrenaline liều nhỏ hơn",
    ));
    let (payload, sha) = ash_core::db::canonical_json_and_sha256(&old).unwrap();
    assert_eq!(sha, OLD_SHA);
    c.execute("DELETE FROM study_resource_heads WHERE item=?", [ITEM])
        .unwrap();
    c.execute(
        "UPDATE study_resource_revisions SET revision=?, payload=?, digest=?
         WHERE item=? AND device='pack' AND channel='body'",
        [OLD_REV, &payload, OLD_SHA, ITEM],
    )
    .unwrap();
    c.execute(
        "INSERT INTO study_resource_heads VALUES(?,'body',?)",
        [ITEM, OLD_REV],
    )
    .unwrap();
    c.execute(
        "UPDATE resource_pack SET metadata=json_set(metadata, '$.revisionId', ?, '$.sha256', ?,
         '$.reviewedOn', '2026-12-14') WHERE item=?",
        [OLD_REV, OLD_SHA, ITEM],
    )
    .unwrap();
    old
}
