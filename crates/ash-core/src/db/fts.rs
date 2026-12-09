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

struct PreparedFtsQuery {
    match_expr: String,
    use_nfc: bool,
    folded_tokens: Vec<String>,
}

fn prepare_fts_query(raw_query: &str) -> Option<PreparedFtsQuery> {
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
    let mut folded_tokens = Vec::with_capacity(tokens.len());
    for token in tokens {
        let folded = fold_vietnamese_search_text(&token);
        if folded.is_empty() {
            continue;
        }
        let normalized_term = if use_nfc {
            normalize_vietnamese_nfc(&token.to_lowercase())
        } else {
            folded.clone()
        };
        if normalized_term.is_empty() {
            continue;
        }
        let escaped = normalized_term.replace('"', "\"\"");
        clauses.push(format!("{{{columns}}} : \"{escaped}\"*"));
        folded_tokens.push(folded);
    }

    if clauses.is_empty() {
        None
    } else {
        Some(PreparedFtsQuery {
            match_expr: clauses.join(" AND "),
            use_nfc,
            folded_tokens,
        })
    }
}

/// Escapes and builds a safe FTS5 `MATCH` query from arbitrary user input.
///
/// Normalizes input to NFC before checking whether diacritics or `'đ'/'Đ'` are
/// present so NFD-decomposed Vietnamese queries route to `*_nfc` columns and
/// unaccented queries route to `*_folded` columns.
pub fn build_fts5_match_query(raw_query: &str) -> Option<String> {
    prepare_fts_query(raw_query).map(|prepared| prepared.match_expr)
}

fn word_match_positions(words: &[&str], folded_query_tokens: &[String]) -> (usize, Option<usize>) {
    let mut matched_token_mask = vec![false; folded_query_tokens.len()];
    let mut first_match_word_idx = None;

    for (word_idx, word) in words.iter().enumerate() {
        let nfc_word = normalize_vietnamese_nfc(word);
        let sub_tokens = extract_nfc_tokens(&nfc_word);
        for sub in sub_tokens {
            let folded_sub = fold_vietnamese_search_text(&sub);
            for (q_idx, q_tok) in folded_query_tokens.iter().enumerate() {
                if folded_sub.starts_with(q_tok) {
                    matched_token_mask[q_idx] = true;
                    if first_match_word_idx.is_none() {
                        first_match_word_idx = Some(word_idx);
                    }
                }
            }
        }
    }

    let distinct_matches = matched_token_mask.into_iter().filter(|&m| m).count();
    (distinct_matches, first_match_word_idx)
}

fn format_nfc_word_window(words: &[&str], focus_idx: Option<usize>) -> String {
    const MAX_SNIPPET_WORDS: usize = 24;
    if words.is_empty() {
        return String::new();
    }
    if words.len() <= MAX_SNIPPET_WORDS {
        return words.join(" ");
    }

    let anchor = focus_idx.unwrap_or(0);
    let mut start = anchor.saturating_sub(8);
    let end = (start + MAX_SNIPPET_WORDS).min(words.len());
    if end == words.len() {
        start = end.saturating_sub(MAX_SNIPPET_WORDS);
    }

    let mut out = String::new();
    if start > 0 {
        out.push_str("...");
    }
    out.push_str(&words[start..end].join(" "));
    if end < words.len() {
        out.push_str("...");
    }
    out
}

fn extract_nfc_snippet(
    title_nfc: &str,
    body_nfc: &str,
    folded_query_tokens: &[String],
) -> String {
    let body_words: Vec<&str> = body_nfc.split_whitespace().collect();
    let title_words: Vec<&str> = title_nfc.split_whitespace().collect();

    let (body_matches, body_focus) = word_match_positions(&body_words, folded_query_tokens);
    let (title_matches, title_focus) = word_match_positions(&title_words, folded_query_tokens);

    if body_matches > 0 && body_matches >= title_matches {
        format_nfc_word_window(&body_words, body_focus)
    } else if title_matches > 0 {
        format_nfc_word_window(&title_words, title_focus)
    } else if !body_words.is_empty() {
        format_nfc_word_window(&body_words, None)
    } else {
        format_nfc_word_window(&title_words, None)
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
    let Some(prepared) = prepare_fts_query(raw_query) else {
        return Ok(Vec::new());
    };
    let clamped_limit = i64::from(limit.min(500));

    let hits = if prepared.use_nfc {
        let map_row = |row: &rusqlite::Row<'_>| -> rusqlite::Result<FtsSearchHit> {
            Ok(FtsSearchHit {
                entity_kind: row.get(0)?,
                entity_id: row.get(1)?,
                title_nfc: row.get(2)?,
                snippet: row.get(3)?,
                rank: row.get(4)?,
            })
        };

        match entity_kind {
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
                stmt.query_map(params![prepared.match_expr, kind, clamped_limit], map_row)?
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
                stmt.query_map(params![prepared.match_expr, clamped_limit], map_row)?
                    .collect::<Result<Vec<_>, _>>()?
            }
        }
    } else {
        let map_row = |row: &rusqlite::Row<'_>| -> rusqlite::Result<FtsSearchHit> {
            let entity_kind: String = row.get(0)?;
            let entity_id: String = row.get(1)?;
            let title_nfc: String = row.get(2)?;
            let body_nfc: String = row.get(3)?;
            let rank: f64 = row.get(4)?;
            let snippet = extract_nfc_snippet(&title_nfc, &body_nfc, &prepared.folded_tokens);
            Ok(FtsSearchHit {
                entity_kind,
                entity_id,
                title_nfc,
                snippet,
                rank,
            })
        };

        match entity_kind {
            Some(kind) => {
                let mut stmt = conn.prepare(
                    "SELECT entity_kind, entity_id, title_nfc, body_nfc,
                            bm25(search_fts) AS rank
                     FROM search_fts
                     WHERE search_fts MATCH ?1 AND entity_kind = ?2
                     ORDER BY rank ASC, entity_kind ASC, entity_id ASC
                     LIMIT ?3",
                )?;
                stmt.query_map(params![prepared.match_expr, kind, clamped_limit], map_row)?
                    .collect::<Result<Vec<_>, _>>()?
            }
            None => {
                let mut stmt = conn.prepare(
                    "SELECT entity_kind, entity_id, title_nfc, body_nfc,
                            bm25(search_fts) AS rank
                     FROM search_fts
                     WHERE search_fts MATCH ?1
                     ORDER BY rank ASC, entity_kind ASC, entity_id ASC
                     LIMIT ?2",
                )?;
                stmt.query_map(params![prepared.match_expr, clamped_limit], map_row)?
                    .collect::<Result<Vec<_>, _>>()?
            }
        }
    };

    Ok(hits)
}
