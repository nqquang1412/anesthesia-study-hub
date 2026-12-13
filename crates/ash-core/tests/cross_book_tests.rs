use ash_core::library::cross_book::*;
fn page(index: u32, t: Option<&str>) -> Page {
    Page {
        index,
        label: None,
        text: t.map(str::to_owned),
    }
}
fn source() -> Source {
    Source {
        id: "A".into(),
        hash: "v1".into(),
        pages: 45,
    }
}
#[test]
fn checkpoints_are_atomic_and_survive_restart() {
    let d = tempfile::tempdir().unwrap();
    let path = d.path().join(CACHE_FILE);
    let mut w = writer(&path).unwrap();
    let mut s = source();
    reconcile(&mut w, &[s.clone()]).unwrap();
    commit_pages(
        &mut w,
        &s,
        &[page(0, None), page(1, Some("  ")), page(2, Some("abc"))],
    )
    .unwrap();
    assert!(commit_pages(&mut w, &s, &[page(3, Some("abc")), page(5, Some("abc"))]).is_err());
    drop(w);
    let mut w = writer(&path).unwrap();
    assert_eq!(next(&w, &s, false).unwrap(), Some(3));
    assert_eq!(next(&w, &s, true).unwrap(), Some(0));
    assert_eq!(progress(&w).unwrap()[0].empty, 1);
    commit_pages(&mut w, &s, &[page(0, Some("abc"))]).unwrap();
    assert_eq!(next(&w, &s, true).unwrap(), None);
    let mut r = reader(&path).unwrap();
    let p = Phrase::parse("abc").unwrap();
    assert_eq!(search(&mut r, &p, None, None).unwrap().hits.len(), 2);
    s.hash = "v2".into();
    reconcile(&mut w, &[s.clone()]).unwrap();
    assert_eq!(next(&w, &s, false).unwrap(), Some(0));
    assert!(search(&mut r, &p, None, None).unwrap().hits.is_empty());
    assert!(commit_pages(&mut w, &source(), &[page(0, Some("abc"))]).is_err());
    reconcile(&mut w, &[]).unwrap();
    assert!(progress(&r).unwrap().is_empty());
}
#[test]
fn phrase_boundaries_accents_and_stable_order() {
    let d = tempfile::tempdir().unwrap();
    let path = d.path().join(CACHE_FILE);
    let mut w = writer(&path).unwrap();
    let s = source();
    let mut b = s.clone();
    b.id = "B".into();
    reconcile(&mut w, &[s.clone(), b.clone()]).unwrap();
    let rows = (0..44)
        .map(|i| page(i, Some("Trước ĐƯỜNG, thở. Tê\ntủy sống sau")))
        .collect::<Vec<_>>();
    commit_pages(&mut w, &s, &rows).unwrap();
    commit_pages(&mut w, &b, &[page(0, Some("tê qua tủy sống đường thở"))]).unwrap();
    let mut r = reader(&path).unwrap();
    for q in [
        "te tuy song",
        "tê tủy sống",
        "te\u{302} tu\u{309}y so\u{302}\u{301}ng",
        "ĐƯỜNG thở",
        "duong tho",
    ] {
        let p = Phrase::parse(q).unwrap();
        let a = search(&mut r, &p, Some("A"), None).unwrap();
        assert_eq!(a.hits.len(), 20);
        assert!(
            a.hits[0].parts[1].text.contains("tủy") || a.hits[0].parts[1].text.contains("ĐƯỜNG")
        );
        let b = search(&mut r, &p, Some("A"), a.next_cursor).unwrap();
        let c = search(&mut r, &p, Some("A"), b.next_cursor).unwrap();
        assert_eq!(
            a.hits
                .into_iter()
                .chain(b.hits)
                .chain(c.hits)
                .map(|h| h.page_index)
                .collect::<Vec<_>>(),
            (0..44).collect::<Vec<_>>()
        );
    }
    for q in [
        "*",
        "\" OR *",
        "đường th",
        "te sống",
        "tê tủỷ sống",
        "NEAR(a,b)",
    ] {
        assert!(
            search(&mut r, &Phrase::parse(q).unwrap(), None, None)
                .unwrap()
                .hits
                .is_empty()
        );
    }
    assert!(Phrase::parse(&"a ".repeat(25)).is_err());
    assert!(Phrase::parse(&"a".repeat(257)).is_err());
    let p = Phrase::parse("te tuy song").unwrap();
    let a = search(&mut r, &p, None, None).unwrap();
    commit_pages(&mut w, &s, &[page(44, Some("tê tủy sống"))]).unwrap();
    let b = search(&mut r, &p, None, a.next_cursor).unwrap();
    assert!(b.replace);
    assert_eq!(b.hits.len(), 40);
}

#[test]
fn full_cache_never_advances_the_checkpoint() {
    let dir = tempfile::tempdir().unwrap();
    let mut w = writer(&dir.path().join(CACHE_FILE)).unwrap();
    let s = source();
    reconcile(&mut w, std::slice::from_ref(&s)).unwrap();
    let pages: u32 = w.query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap();
    w.execute_batch(&format!("PRAGMA max_page_count={pages}"))
        .unwrap();
    let err = commit_pages(&mut w, &s, &[page(0, Some(&"long word ".repeat(20000)))]).unwrap_err();
    assert_eq!(err.sqlite_error_code(), Some(rusqlite::ErrorCode::DiskFull));
    assert_eq!(next(&w, &s, false).unwrap(), Some(0));
    assert!(
        search(&mut w, &Phrase::parse("long").unwrap(), None, None)
            .unwrap()
            .hits
            .is_empty()
    );
}
