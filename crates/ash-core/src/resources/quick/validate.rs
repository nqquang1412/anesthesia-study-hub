use super::super::{Result, pack, runs};
use super::model::*;
use std::collections::{HashMap, HashSet};

fn blank(s: &str) -> bool {
    s.trim().is_empty()
}

fn unique<'a>(ids: impl Iterator<Item = &'a String>) -> Result<HashSet<&'a String>> {
    let mut seen = HashSet::new();
    for id in ids {
        if blank(id) || id.trim() != id || !seen.insert(id) {
            return Err("invalid_or_duplicate_id".into());
        }
    }
    if seen.is_empty() {
        return Err("missing_id".into());
    }
    Ok(seen)
}

fn validate_page(page: &Page) -> Result<()> {
    if blank(&page.edition_id)
        || page.pdf_page == 0
        || page.printed_label.as_deref().is_some_and(blank)
        || page.rects.iter().any(|&[x, y, w, h]| {
            ![x, y, w, h].iter().all(|n| n.is_finite())
                || x < 0.0
                || y < 0.0
                || w <= 0.0
                || h <= 0.0
                || x + w > 1.0
                || y + h > 1.0
        })
    {
        return Err("invalid_page".into());
    }
    Ok(())
}

pub(super) fn payload(
    data: &mut Payload,
    reviewed_on: &str,
    editions: Option<&[Edition]>,
) -> Result<()> {
    if blank(&data.title)
        || blank(&data.group)
        || blank(&data.scope)
        || data.aliases.iter().any(|s| blank(s))
    {
        return Err("missing_metadata".into());
    }
    validate_sources(data, reviewed_on, editions)?;
    let ids = unique(data.anchors.iter().map(|a| &a.anchor_id))?;
    let mut used = HashSet::new();
    let mut cite = |refs: &[String]| -> Result<()> {
        for id in unique(refs.iter())? {
            used.insert(*ids.get(id).ok_or("missing_anchor")?);
        }
        Ok(())
    };
    match &data.content {
        Content::Drug { rows } => validate_rows(rows, &data.anchors, &mut cite)?,
        Content::Formula { expression, symbols, unit } => {
            let symbol_ids = unique(symbols.iter().map(|s| &s.id))?;
            if blank(unit) {
                return Err("missing_unit".into());
            }
            for s in symbols {
                if blank(&s.label) || blank(&s.unit) || blank(&s.domain) {
                    return Err("invalid_symbol".into());
                }
                cite(&s.anchor_ids)?;
            }
            validate_expression(expression, &symbol_ids, &mut cite)?;
        }
        Content::Score { criteria } => {
            if criteria.is_empty() {
                return Err("missing_criteria".into());
            }
            for c in criteria {
                if blank(&c.label) || blank(&c.points) {
                    return Err("invalid_criterion".into());
                }
                cite(&c.anchor_ids)?;
            }
        }
        Content::Flowchart { nodes } => {
            runs::validate(nodes, &ids)?;
            used.extend(nodes.iter().map(|n| &n.source));
        }
    }
    if used != ids {
        return Err("unused_anchor".into());
    }
    Ok(())
}

fn validate_sources(
    data: &mut Payload,
    reviewed_on: &str,
    editions: Option<&[Edition]>,
) -> Result<()> {
    unique(data.sources.iter().map(|s| &s.source_id))?;
    for s in &data.sources {
        pack::review_date(&s.checked)?;
        if s.checked.as_str() > reviewed_on
            || [&s.author, &s.title, &s.version, &s.edition, &s.location, &s.rights]
                .iter()
                .any(|v| blank(v))
            || !data.anchors.iter().any(|a| a.source_id == s.source_id)
        {
            return Err("invalid_source".into());
        }
    }
    for a in &mut data.anchors {
        let source = data.sources.iter()
            .find(|s| s.source_id == a.source_id)
            .ok_or("missing_source")?;
        if blank(&a.location) {
            return Err("missing_location".into());
        }
        if let Some(page) = &a.page {
            validate_page(page)?;
            let Some(editions) = editions else {
                a.page = None;
                continue;
            };
            let edition = editions.iter()
                .find(|e| e.edition_id == page.edition_id)
                .ok_or("missing_edition")?;
            if source.title != edition.title
                || source.edition != edition.edition
                || page.pdf_page > edition.page_count
            {
                return Err("wrong_edition_or_page".into());
            }
        }
    }

    Ok(())
}

fn validate_rows(
    rows: &[Row],
    anchors: &[Anchor],
    cite: &mut impl FnMut(&[String]) -> Result<()>,
) -> Result<()> {
    unique(rows.iter().map(|r| &r.row_id))?;
    unique(rows.iter().map(|r| &r.context_id))?;
    let mut columns = HashMap::new();
    let mut books = HashMap::new();
    for row in rows {
        let dose = matches!(row.kind, RowKind::Dose);
        if blank(&row.context)
            || blank(&row.population)
            || row.route.as_deref().is_some_and(blank)
            || row.form.as_deref().is_some_and(blank)
            || (dose && row.route.is_none())
        {
            return Err("invalid_context".into());
        }
        unique(row.cells.iter().map(|c| &c.source_id))?;
        for cell in &row.cells {
            cite(&cell.anchor_ids)?;
            // Mỗi nguồn thuộc một cột cố định. Hai cột chính không nhận sách thay thế.
            if *columns.entry(&cell.source_id).or_insert(cell.column) != cell.column
                || (cell.column != Column::Supplementary
                    && *books.entry(cell.column).or_insert(&cell.source_id) != &cell.source_id)
            {
                return Err("inconsistent_book_column".into());
            }
            if blank(&cell.value)
                || cell.unit.as_deref().is_some_and(blank)
                || (dose && (cell.unit.is_none() || cell.qualitative))
                || !anchors.iter().any(|a| {
                    a.source_id == cell.source_id && cell.anchor_ids.contains(&a.anchor_id)
                })
            {
                return Err("invalid_cell".into());
            }
            if let Some(note) = &cell.note {
                if blank(&note.text) {
                    return Err("empty_note".into());
                }
                cite(&note.anchor_ids)?;
            }
        }
    }
    Ok(())
}

fn validate_expression(
    expr: &Expression,
    ids: &HashSet<&String>,
    cite: &mut impl FnMut(&[String]) -> Result<()>,
) -> Result<()> {
    match expr {
        Expression::Symbol { id } => {
            if !ids.contains(id) {
                return Err("missing_symbol".into());
            }
        }
        Expression::Coefficient { value, unit, anchor_ids } => {
            if blank(value) || blank(unit) {
                return Err("invalid_coefficient".into());
            }
            cite(anchor_ids)?;
        }
        Expression::Binary { left, right, .. } => {
            validate_expression(left, ids, cite)?;
            validate_expression(right, ids, cite)?;
        }
    }
    Ok(())
}
