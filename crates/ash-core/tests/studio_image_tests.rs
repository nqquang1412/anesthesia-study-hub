use ash_core::{
    db::open_in_memory_database,
    flashcards::{list_flashcards, occlusion::*},
};
use ash_storage::resolve_windows_data_root;
use std::{fs, io::Cursor};
use uuid::Uuid;

#[test]
fn group_is_atomic_idempotent_and_masks_outwards() {
    let dir = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(dir.path()).unwrap();
    let mut db = open_in_memory_database().unwrap();
    let full = Rect {
        x: 0.,
        y: 0.,
        w: 1.,
        h: 1.,
    };
    let rect = Rect {
        x: 0.149,
        y: 0.149,
        w: 0.161,
        h: 0.161,
    };
    let mut group = Group {
        source: Source {
            book: Uuid::new_v4(),
            file_sha: "a".repeat(64),
            page: 3,
            crop: full,
        },
        group: Uuid::new_v4(),
        only_target: false,
        deck: None,
        questions: vec![],
        expected: Default::default(),
        confirm_delete: false,
    };
    for x in [0.149, 0.25] {
        group.questions.push(Question {
            id: Uuid::new_v4(),
            rect: Rect { x, ..rect },
            answer: "Đáp án bí mật".into(),
            pearl: Some("Gợi nhớ".into()),
        });
    }
    let mut png = Cursor::new(vec![]);
    image::RgbaImage::from_pixel(100, 100, image::Rgba([220, 222, 224, 255]))
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let bytes = png.into_inner();
    group.deck = Some("bad".into());
    assert!(save(&mut db, &layout, group.clone(), Some(&bytes), 100).is_err());
    assert_eq!(
        fs::read_dir(&layout.media_flashcards_dir).unwrap().count(),
        0
    );
    group.deck = None;
    for _ in 0..2 {
        assert_eq!(
            save(&mut db, &layout, group.clone(), Some(&bytes), 101).unwrap(),
            2
        )
    }
    let cards = list_flashcards(&db, None, 10, 0).unwrap();
    assert_eq!(cards.len(), 2);
    assert_eq!(
        fs::read_dir(&layout.media_flashcards_dir).unwrap().count(),
        1
    );
    let card = cards
        .iter()
        .find(|c| metadata(c).unwrap().target == group.questions[0].id)
        .unwrap();
    let front = image::load_from_memory(&face(&layout, card, false).unwrap())
        .unwrap()
        .into_rgba8();
    for (x, y, p) in front.enumerate_pixels() {
        assert_eq!(
            p.0,
            if (14..31).contains(&y) && (14..31).contains(&x) {
                [195, 80, 57, 255]
            } else if (14..31).contains(&y) && (31..42).contains(&x) {
                [40, 57, 67, 255]
            } else {
                [220, 222, 224, 255]
            }
        );
    }
    assert_eq!(face(&layout, card, true).unwrap(), bytes);
    let mut safe = card.clone();
    redact(&mut safe);
    let ipc = serde_json::to_string(&safe).unwrap();
    for private in ["Đáp án bí mật", "Gợi nhớ", &metadata(card).unwrap().sha256] {
        assert!(!ipc.contains(private))
    }
    let mut bad = card.clone();
    bad.source_ref["occlusion"]["version"] = 2.into();
    assert!(face(&layout, &bad, false).is_err());
    assert!(
        Rect {
            x: f64::NAN,
            ..full
        }
        .edges(100, 100)
        .is_err()
    );
    let (mut g, _) = edit_group(&db, &layout, &card.id).unwrap();
    g.questions.pop();
    g.questions[0].rect = full;
    db.execute("UPDATE srs_cards SET lapses=4", []).unwrap();
    assert!(save(&mut db, &layout, g.clone(), None, 102).is_err());
    g.confirm_delete = true;
    save(&mut db, &layout, g, None, 103).unwrap();
    let after = list_flashcards(&db, None, 10, 0).unwrap();
    assert_eq!(after[0].id, card.id);
    assert_eq!(after.len(), 1);
    assert_eq!(
        db.query_row(
            "SELECT lapses FROM srs_cards WHERE flashcard_id=?1",
            [&card.id],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        4
    );
    let path = layout
        .media_flashcards_dir
        .join(format!("{}.png", metadata(card).unwrap().sha256));
    fs::write(&path, b"bad").unwrap();
    assert!(face(&layout, card, false).is_err());
    fs::remove_file(path).unwrap();
    assert!(face(&layout, card, true).is_err());
}

#[test]
fn eligibility_rechecks_the_entire_deck_even_off_page() {
    use ash_core::flashcards::{create_flashcard, delete_flashcard, set_flashcard_suspended};
    use ash_core::studio::{Filter, eligible_ids, report};
    let mut db = open_in_memory_database().unwrap();
    let mut ids = Vec::new();
    for i in 0..51 {
        let card = create_flashcard(
            &mut db,
            serde_json::from_value(serde_json::json!({
                "cardType": "basic", "front": format!("QA {i}"), "back": "Trả lời"
            }))
            .unwrap(),
            100 + i,
        )
        .unwrap();
        ids.push(card.id);
    }
    let f = || Filter {
        cards: true,
        groups: vec!["recent".into()],
        offset: 50,
        ..Default::default()
    };
    assert_eq!(report(&mut db, f(), 200).unwrap().rows.len(), 1);
    assert_eq!(eligible_ids(&mut db, f(), 200).unwrap().len(), 51);
    delete_flashcard(&mut db, &ids[0], 201).unwrap();
    set_flashcard_suspended(&mut db, &ids[1], true, 202).unwrap();
    let current = eligible_ids(&mut db, f(), 203).unwrap();
    assert_eq!(current.len(), 49);
    assert!(!current.contains(&ids[0]) && !current.contains(&ids[1]));
}
