use crate::db::{DbError, FtsSearchHit};
use rusqlite::{Connection, params};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// Normalizes text to Unicode NFC form for exact Vietnamese diacritic indexing and querying.
pub fn normalize_vietnamese_nfc(input: &str) -> String {
    input.nfc().collect()
}

/// Folds Vietnamese text for accent-insensitive search by decomposing to NFD,
/// mapping `'đ' | 'Đ'` to `'d'`, stripping combining marks, and lowercasing.
pub fn fold_vietnamese_search_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.nfd() {
        match ch {
            'đ' | 'Đ' => out.push('d'),
            c if is_combining_mark(c) => {}
            c => {
                for lower in c.to_lowercase() {
                    out.push(lower);
                }
            }
        }
    }
    out
}

fn has_vietnamese_diacritics_or_d_stroke(nfc_token: &str) -> bool {
    nfc_token
        .chars()
        .any(|ch| matches!(ch, 'đ' | 'Đ') || ch.nfd().any(is_combining_mark))
}

fn extract_nfc_tokens(nfc_input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut has_alnum = false;

    for ch in nfc_input.chars() {
        if ch.is_alphanumeric() {
            current.push(ch);
            has_alnum = true;
        } else if is_combining_mark(ch) && has_alnum {
            current.push(ch);
        } else if !current.is_empty() {
            if has_alnum {
                tokens.push(std::mem::take(&mut current));
            } else {
                current.clear();
            }
            has_alnum = false;
        }
    }

    if has_alnum && !current.is_empty() {
        tokens.push(current);
    }

    tokens
}

/// Escapes and builds a safe FTS5 `MATCH` query from arbitrary user input.
///
/// Normalizes input to NFC before checking whether diacritics or `'đ'/'Đ'` are
/// present so NFD-decomposed Vietnamese queries route to `*_nfc` columns and
/// unaccented queries route to `*_folded` columns.
pub fn build_fts5_match_query(raw_query: &str) -> Option<String> {
    let nfc_query = normalize_vietnamese_nfc(raw_query);
    let tokens = extract_nfc_tokens(&nfc_query);
    if tokens.is_empty() {
        return None;
    }

    let use_nfc = tokens
        .iter()
        .any(|tok| has_vietnamese_diacritics_or_d_stroke(tok));
    let columns = if use_nfc {
        "title_nfc body_nfc"
    } else {
        "title_folded body_folded"
    };

    let mut clauses = Vec::with_capacity(tokens.len());
    for token in tokens {
        let normalized_term = if use_nfc {
            normalize_vietnamese_nfc(&token.to_lowercase())
        } else {
            fold_vietnamese_search_text(&token)
        };
        if normalized_term.is_empty() {
            continue;
        }
        let escaped = normalized_term.replace('"', "\"\"");
        clauses.push(format!("{{{columns}}} : \"{escaped}\"*"));
    }

    if clauses.is_empty() {
        None
    } else {
        Some(clauses.join(" AND "))
    }
}

/// Inserts or replaces a document in `search_fts` keyed by `(entity_kind, entity_id)`.
///
/// Uses an internal `SAVEPOINT` so it is atomic both in autocommit mode and
/// when called inside an outer transaction.
pub fn upsert_search_document(
    conn: &Connection,
    entity_kind: &str,
    entity_id: &str,
    title: &str,
    body: &str,
) -> Result<(), DbError> {
    let title_nfc = normalize_vietnamese_nfc(title);
    let body_nfc = normalize_vietnamese_nfc(body);
    let title_folded = fold_vietnamese_search_text(&title_nfc);
    let body_folded = fold_vietnamese_search_text(&body_nfc);

    conn.execute_batch("SAVEPOINT ash_fts_upsert")?;
    let res = (|| -> Result<(), DbError> {
        conn.execute(
            "DELETE FROM search_fts WHERE entity_kind = ?1 AND entity_id = ?2",
            params![entity_kind, entity_id],
        )?;
        conn.execute(
            "INSERT INTO search_fts (
                entity_kind, entity_id, title_nfc, body_nfc, title_folded, body_folded
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                entity_kind,
                entity_id,
                title_nfc,
                body_nfc,
                title_folded,
                body_folded
            ],
        )?;
        Ok(())
    })();

    match res {
        Ok(()) => {
            conn.execute_batch("RELEASE SAVEPOINT ash_fts_upsert")?;
            Ok(())
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT ash_fts_upsert; RELEASE SAVEPOINT ash_fts_upsert;",
            );
            Err(err)
        }
    }
}

/// Removes a document from `search_fts` by `(entity_kind, entity_id)`.
pub fn delete_search_document(
    conn: &Connection,
    entity_kind: &str,
    entity_id: &str,
) -> Result<(), DbError> {
    conn.execute(
        "DELETE FROM search_fts WHERE entity_kind = ?1 AND entity_id = ?2",
        params![entity_kind, entity_id],
    )?;
    Ok(())
}

/// Searches `search_fts` using safe Vietnamese NFC/folded query routing.
pub fn search_fts(
    conn: &Connection,
    raw_query: &str,
    entity_kind: Option<&str>,
    limit: u32,
) -> Result<Vec<FtsSearchHit>, DbError> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let Some(match_expr) = build_fts5_match_query(raw_query) else {
        return Ok(Vec::new());
    };
    let clamped_limit = i64::from(limit.min(500));

    let map_row = |row: &rusqlite::Row<'_>| -> rusqlite::Result<FtsSearchHit> {
        Ok(FtsSearchHit {
            entity_kind: row.get(0)?,
            entity_id: row.get(1)?,
            title_nfc: row.get(2)?,
            snippet: row.get(3)?,
            rank: row.get(4)?,
        })
    };

    let hits = match entity_kind {
        Some(kind) => {
            let mut stmt = conn.prepare(
                "SELECT entity_kind, entity_id, title_nfc,
                        snippet(search_fts, -1, '', '', '...', 24),
                        bm25(search_fts) AS rank
                 FROM search_fts
                 WHERE search_fts MATCH ?1 AND entity_kind = ?2
                 ORDER BY rank ASC, entity_kind ASC, entity_id ASC
                 LIMIT ?3",
            )?;
            stmt.query_map(params![match_expr, kind, clamped_limit], map_row)?
                .collect::<Result<Vec<_>, _>>()?
        }
        None => {
            let mut stmt = conn.prepare(
                "SELECT entity_kind, entity_id, title_nfc,
                        snippet(search_fts, -1, '', '', '...', 24),
                        bm25(search_fts) AS rank
                 FROM search_fts
                 WHERE search_fts MATCH ?1
                 ORDER BY rank ASC, entity_kind ASC, entity_id ASC
                 LIMIT ?2",
            )?;
            stmt.query_map(params![match_expr, clamped_limit], map_row)?
                .collect::<Result<Vec<_>, _>>()?
        }
    };

    Ok(hits)
}
