//! Disposable full-text index. No connection to the study database is attached.
use super::{NormalizedRect, PdfPageTextLayout};
use crate::db::fts::{fold_vietnamese_search_text as fold, normalize_vietnamese_nfc as nfc};
use rusqlite::{Connection, OptionalExtension, Result, params};
use serde::{Deserialize, Serialize};
use std::path::Path;
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

const VERSION: i32 = 3;
pub const CACHE_FILE: &str = "pdf_search_cache.sqlite";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Source {
    pub id: String,
    pub hash: String,
    pub pages: u32,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub book_id: String,
    pub page_count: u32,
    pub indexed_page_count: u32,
    pub empty: u32,
    pub errors: u32,
}
pub struct Page {
    pub index: u32,
    pub label: Option<String>,
    pub text: Option<String>,
}
#[derive(Debug, Serialize)]
pub struct Part {
    pub text: String,
    pub matched: bool,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub book_id: String,
    pub version: String,
    pub page_index: u32,
    pub page_label: Option<String>,
    pub parts: Vec<Part>,
}
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Cursor {
    query: String,
    book: Option<String>,
    revision: i64,
    offset: usize,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Results {
    pub hits: Vec<Hit>,
    pub next_cursor: Option<Cursor>,
    pub replace: bool,
}

pub fn rebuildable(e: &rusqlite::Error) -> bool {
    matches!(
        e,
        rusqlite::Error::InvalidQuery | rusqlite::Error::SqlInputError { .. }
    ) || matches!(
        e.sqlite_error_code(),
        Some(rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase)
    )
}
pub fn writer(path: &Path) -> Result<Connection> {
    let c = Connection::open(path)?;
    c.execute_batch("PRAGMA temp_store=MEMORY; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;")?;
    let v: i32 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if v != VERSION {
        if v != 0 {
            return Err(rusqlite::Error::InvalidQuery);
        }
        c.execute_batch("BEGIN;
   CREATE TABLE index_books(id TEXT PRIMARY KEY, hash TEXT NOT NULL, pages INTEGER NOT NULL, indexed_page_count INTEGER NOT NULL DEFAULT 0) STRICT;
   CREATE TABLE index_pages(id INTEGER PRIMARY KEY, book TEXT NOT NULL REFERENCES index_books(id) ON DELETE CASCADE,
      pg INTEGER NOT NULL, label TEXT, state TEXT NOT NULL, UNIQUE(book,pg)) STRICT;
   CREATE VIRTUAL TABLE page_fts USING fts5(nfc,folded,tokenize='unicode61 remove_diacritics 0');
   CREATE TABLE changeset(rev INTEGER NOT NULL) STRICT;
   INSERT INTO changeset VALUES(0);
   CREATE INDEX page_errors ON index_pages(book,pg) WHERE state='error';
   PRAGMA user_version=3; COMMIT;")?;
    }
    c.prepare("SELECT b.hash,p.pg,p.label,p.state,b.indexed_page_count,f.nfc,f.folded,rev FROM index_books b,index_pages p,page_fts f,changeset")?;
    Ok(c)
}
pub fn reader(path: &Path) -> Result<Connection> {
    let c = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    c.execute_batch("PRAGMA temp_store=MEMORY; PRAGMA cache_size=-8192; PRAGMA mmap_size=67108864; PRAGMA query_only=ON;")?;
    Ok(c)
}
pub fn reconcile(c: &mut Connection, sources: &[Source]) -> Result<()> {
    let tx = c.transaction()?;
    let old = tx
        .prepare("SELECT id,hash,pages FROM index_books")?
        .query_map([], |r| {
            Ok(Source {
                id: r.get(0)?,
                hash: r.get(1)?,
                pages: r.get(2)?,
            })
        })?
        .collect::<Result<Vec<_>>>()?;
    for s in old.iter().filter(|s| !sources.contains(s)) {
        tx.execute(
            "DELETE FROM page_fts WHERE rowid IN (SELECT id FROM index_pages WHERE book=?1)",
            [&s.id],
        )?;
        tx.execute("DELETE FROM index_books WHERE id=?1", [&s.id])?;
        tx.execute("UPDATE changeset SET rev=rev+1", [])?;
    }
    for s in sources.iter().filter(|s| !old.contains(s)) {
        tx.execute(
            "INSERT INTO index_books(id,hash,pages) VALUES(?,?,?)",
            params![s.id, s.hash, s.pages],
        )?;
    }
    tx.commit()
}
pub fn progress(c: &Connection) -> Result<Vec<Progress>> {
    c.prepare("SELECT b.id,b.pages,b.indexed_page_count,count(*) FILTER(WHERE p.state='empty'),count(*) FILTER(WHERE p.state='error')
 FROM index_books b LEFT JOIN index_pages p ON b.id=p.book GROUP BY b.id ORDER BY b.id")?.query_map([],|r|Ok(Progress{book_id:r.get(0)?,page_count:r.get(1)?,indexed_page_count:r.get(2)?,empty:r.get(3)?,errors:r.get(4)?}))?.collect()
}
pub fn next(c: &Connection, s: &Source, retry: bool) -> Result<Option<u32>> {
    if retry {
        return c
            .query_row(
                "SELECT pg FROM index_pages WHERE book=? AND state='error' ORDER BY pg LIMIT 1",
                [&s.id],
                |r| r.get(0),
            )
            .optional();
    }
    c.query_row("SELECT indexed_page_count FROM index_books WHERE id=? AND hash=? AND indexed_page_count<pages",params![s.id,s.hash],|r|r.get(0)).optional()
}
pub fn commit_pages(c: &mut Connection, s: &Source, pages: &[Page]) -> Result<()> {
    let tx = c.transaction()?;
    let mut cursor: u32 = tx.query_row(
        "SELECT indexed_page_count FROM index_books WHERE id=? AND hash=? AND pages=?",
        params![s.id, s.hash, s.pages],
        |r| r.get(0),
    )?;
    for page in pages {
        if page.index > cursor || page.index >= s.pages {
            return Err(rusqlite::Error::InvalidQuery);
        }
        if page.index < cursor
            && tx.execute(
                "DELETE FROM index_pages WHERE book=? AND pg=? AND state='error'",
                params![s.id, page.index],
            )? != 1
        {
            return Err(rusqlite::Error::InvalidQuery);
        }
        let text = page
            .text
            .as_deref()
            .map(|s| nfc(s).replace(['\u{1}', '\u{2}', '\0'], " "));
        let state = match &text {
            None => "error",
            Some(t) if t.chars().any(char::is_alphanumeric) => "text",
            _ => "empty",
        };
        tx.execute(
            "INSERT INTO index_pages(book,pg,label,state) VALUES(?,?,?,?)",
            params![s.id, page.index, page.label, state],
        )?;
        if state == "text" {
            let t = text.as_deref().unwrap_or_default();
            tx.execute(
                "INSERT INTO page_fts(rowid,nfc,folded) VALUES(?,?,?)",
                params![tx.last_insert_rowid(), t, fold(t)],
            )?;
        }
        cursor = cursor.max(page.index + 1);
    }
    tx.execute(
        "UPDATE index_books SET indexed_page_count=? WHERE id=?",
        params![cursor, s.id],
    )?;
    tx.execute("UPDATE changeset SET rev=rev+1", [])?;
    tx.commit()
}

fn words(s: &str) -> impl Iterator<Item = &str> + Clone {
    s.split(|c: char| !c.is_alphanumeric() && !is_combining_mark(c))
        .filter(|w| w.chars().any(char::is_alphanumeric))
}
pub struct Phrase {
    tokens: Vec<String>,
    sensitive: bool,
}
impl Phrase {
    pub fn parse(q: &str) -> std::result::Result<Self, String> {
        if q.chars().count() > 256 {
            return Err("query_limit".into());
        }
        let q = nfc(q);
        let sensitive = q
            .nfd()
            .any(|c| matches!(c, 'đ' | 'Đ') || is_combining_mark(c));
        let tokens = words(&q)
            .map(|w| if sensitive { w.to_lowercase() } else { fold(w) })
            .collect::<Vec<_>>();
        if tokens.len() > 24 {
            return Err("query_limit".into());
        }
        Ok(Self { tokens, sensitive })
    }
    fn expr(&self) -> String {
        format!(
            "{}:\"{}\"",
            if self.sensitive { "nfc" } else { "folded" },
            self.tokens.join(" ")
        )
    }
    pub fn rects(&self, layout: &PdfPageTextLayout) -> Vec<NormalizedRect> {
        if self.tokens.is_empty() {
            return vec![];
        }
        let mut tokens = Vec::new();
        for (i, span) in layout.spans.iter().enumerate() {
            let text = if self.sensitive {
                nfc(&span.text).to_lowercase()
            } else {
                fold(&span.text)
            };
            tokens.extend(words(&text).map(|w| (i, w.to_string())));
        }
        let Some(window) = tokens
            .windows(self.tokens.len())
            .find(|w| w.iter().map(|x| &x.1).eq(&self.tokens))
        else {
            return vec![];
        };
        let spans = layout.spans[window[0].0..=window[window.len() - 1].0]
            .iter()
            .collect::<Vec<_>>();
        super::search::merge_matched_rects(&spans)
    }
}
// Work only on the ranked result window. Keep offsets in the source NFC string.
fn excerpt(original: &str, folded: &str, phrase: &Phrase) -> Vec<Part> {
    let lower;
    let haystack = if phrase.sensitive {
        lower = original.to_lowercase();
        &lower
    } else {
        folded
    };
    let len = phrase.tokens.len();
    let mut tokens = words(haystack);
    let mut count = 0;
    loop {
        let Some(first) = tokens.next() else {
            return vec![Part {
                text: original.chars().take(240).collect(),
                matched: false,
            }];
        };
        if first == phrase.tokens[0]
            && tokens
                .clone()
                .take(len - 1)
                .eq(phrase.tokens[1..].iter().map(String::as_str))
        {
            break;
        }
        count += 1;
    }
    let mut it = words(original).skip(count);
    let Some(first) = it.next() else {
        return vec![];
    };
    let last = it.take(len - 1).last().unwrap_or(first);
    let start = first.as_ptr() as usize - original.as_ptr() as usize;
    let end = last.as_ptr() as usize - original.as_ptr() as usize + last.len();
    let mut hit = original[start..end].chars().take(240).collect::<String>();
    let spare = 240 - hit.chars().count();
    let left = original[..start]
        .chars()
        .rev()
        .take(spare.min(80))
        .collect::<Vec<_>>();
    let right = original[end..].chars().take(spare - left.len()).collect();
    hit = hit.replace(['\r', '\n'], " ");
    vec![
        Part {
            text: left.into_iter().rev().collect(),
            matched: false,
        },
        Part {
            text: hit,
            matched: true,
        },
        Part {
            text: right,
            matched: false,
        },
    ]
}
pub fn search(
    c: &mut Connection,
    phrase: &Phrase,
    book: Option<&str>,
    cursor: Option<Cursor>,
) -> Result<Results> {
    let tx = c.transaction()?;
    let rev = tx.query_row("SELECT rev FROM changeset", [], |r| r.get::<_, i64>(0))?;
    let query = phrase.expr();
    let valid = cursor.filter(|x| {
        x.query == query
            && x.book.as_deref() == book
            && x.offset <= 100_000
            && x.offset.is_multiple_of(20)
    });
    let replace = valid.as_ref().is_none_or(|x| x.revision != rev);
    let offset = valid.map_or(0, |x| x.offset);
    let skip = if replace { 0 } else { offset };
    let take = offset - skip + 20;
    let mut hits = Vec::new();
    if !phrase.tokens.is_empty() {
        // Materialize the top rowids before looking up large page strings and book metadata.
        let mut stmt = tx.prepare_cached(
            "WITH best AS MATERIALIZED (
               SELECT rowid,rank FROM page_fts WHERE page_fts MATCH ?1
               AND (?2 IS NULL OR rowid IN (SELECT id FROM index_pages WHERE book=?2))
               ORDER BY rank,rowid LIMIT ?3 OFFSET ?4
             )
             SELECT p.book,b.hash,p.pg,p.label,f.nfc,f.folded
             FROM best JOIN index_pages p ON p.id=best.rowid
             JOIN index_books b ON b.id=p.book JOIN page_fts f ON f.rowid=p.id
             ORDER BY best.rank,best.rowid",
        )?;
        // Cursor validation above bounds both SQL parameters to 100_021.
        let mut rows = stmt.query(params![&query, book, (take + 1) as i64, skip as i64])?;
        while let Some(r) = rows.next()? {
            hits.push(Hit {
                book_id: r.get(0)?,
                version: r.get(1)?,
                page_index: r.get(2)?,
                page_label: r.get(3)?,
                parts: excerpt(
                    r.get_ref(4)?.as_str().unwrap_or_default(),
                    r.get_ref(5)?.as_str().unwrap_or_default(),
                    phrase,
                ),
            });
        }
    }
    let next_cursor = (hits.len() > take).then(|| Cursor {
        query,
        book: book.map(str::to_owned),
        revision: rev,
        offset: offset + 20,
    });
    hits.truncate(take);
    Ok(Results {
        hits,
        next_cursor,
        replace,
    })
}
