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
        || page.translation_note.as_deref().is_some_and(blank)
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
    let mut refs = Citations {
        sources: data.anchors.iter().map(|a| (&a.anchor_id, &a.source_id)).collect(),
        used: HashSet::new(),
    };
    match &data.content {
        Content::Drug { class, forms, doses, onset, duration, cautions, missing } => {
            refs.text(class)?;
            for text in forms.iter().chain(cautions) {
                refs.text(text)?;
            }
            if missing.iter().any(|s| blank(s)) {
                return Err("empty_missing_field".into());
            }
            validate_doses(doses, &mut refs)?;
            for timing in onset.iter().chain(duration) {
                if blank(&timing.condition) || timing.unit.as_deref().is_some_and(blank) {
                    return Err("invalid_timing".into());
                }
                refs.text(&timing.time)?;
                for note in &timing.notes {
                    refs.text(note)?;
                }
            }
        }
        Content::Formula { result, expression, symbols, unit, limits, reference } => {
            let symbol_ids = unique(symbols.iter().map(|s| &s.id))?;
            if blank(result) || unit.as_deref().is_some_and(blank) {
                return Err("invalid_result".into());
            }
            for s in symbols {
                if blank(&s.label) || blank(&s.domain) || s.unit.as_deref().is_some_and(blank) {
                    return Err("invalid_symbol".into());
                }
                refs.check(&s.anchor_ids, None)?;
            }
            for limit in limits {
                refs.text(limit)?;
            }
            refs.table(reference)?;
            validate_expression(expression, &symbol_ids, &mut refs)?;
        }
        Content::Score { criteria, total, interpretations } => {
            if criteria.is_empty() || blank(total) {
                return Err("invalid_score".into());
            }
            refs.table(criteria)?;
            refs.table(interpretations)?;
        }
        Content::Flowchart { nodes } => {
            runs::validate(nodes, &ids)?;
            refs.used.extend(nodes.iter().map(|n| &n.source));
        }
        Content::Guideline {
            organization,
            published_year,
            supersedes,
            key_updates,
            recommendations,
            thresholds,
            pitfalls,
        } => {
            if blank(organization)
                || !(1990..=2100).contains(published_year)
                || supersedes.as_deref().is_some_and(blank)
                || key_updates.is_empty()
                || recommendations.is_empty()
            {
                return Err("invalid_guideline".into());
            }
            for text in key_updates.iter().chain(pitfalls) {
                refs.text(text)?;
            }
            for rec in recommendations {
                if blank(&rec.section) || rec.strength.as_deref().is_some_and(blank) {
                    return Err("invalid_guideline".into());
                }
                refs.text(&rec.statement)?;
                if !rec.textbook_anchor_ids.is_empty() {
                    refs.check(&rec.textbook_anchor_ids, None)?;
                }
            }
            refs.table(thresholds)?;
        }
    }
    if refs.used != ids {
        return Err("unused_anchor".into());
    }
    Ok(())
}

struct Citations<'a> {
    sources: HashMap<&'a String, &'a String>,
    used: HashSet<&'a String>,
}

impl Citations<'_> {
    fn check(&mut self, ids: &[String], book: Option<&str>) -> Result<()> {
        for id in unique(ids.iter())? {
            let (&anchor, &source) = self.sources.get_key_value(id).ok_or("missing_anchor")?;
            if book.is_some_and(|b| b != source) {
                return Err("wrong_book".into());
            }
            self.used.insert(anchor);
        }
        Ok(())
    }

    fn text(&mut self, text: &Cited) -> Result<()> {
        if blank(&text.value) {
            return Err("empty_value".into());
        }
        self.check(&text.anchor_ids, Some(&text.source_id))
    }

    fn table(&mut self, entries: &[Lookup]) -> Result<()> {
        for entry in entries {
            if blank(&entry.label) || blank(&entry.value) {
                return Err("invalid_lookup".into());
            }
            self.check(&entry.anchor_ids, None)?;
        }
        Ok(())
    }
}

fn validate_sources(
    data: &mut Payload,
    reviewed_on: &str,
    editions: Option<&[Edition]>,
) -> Result<()> {
    let sources = unique(data.sources.iter().map(|s| &s.source_id))?;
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
        if !sources.contains(&a.source_id) || blank(&a.location) {
            return Err("invalid_citation".into());
        }
        let mut targets = HashSet::new();
        for page in &a.pages {
            validate_page(page)?;
            if !targets.insert((&page.edition_id, page.pdf_page)) {
                return Err("duplicate_page".into());
            }
            if let Some(catalog) = editions {
                let edition = catalog.iter()
                    .find(|e| e.edition_id == page.edition_id)
                    .ok_or("missing_edition")?;
                if edition.source_id != a.source_id || page.pdf_page > edition.page_count {
                    return Err("wrong_edition_or_page".into());
                }
            }
        }
        if editions.is_none() {
            a.pages.clear();
        }
    }
    Ok(())
}

fn validate_doses(doses: &[Dose], refs: &mut Citations<'_>) -> Result<()> {
    if doses.is_empty() {
        return Ok(());
    }
    unique(doses.iter().map(|d| &d.row_id))?;
    let mut columns = HashMap::new();
    let mut books = HashMap::new();
    let mut cells = HashSet::new();
    for d in doses {
        if blank(&d.display_group) || blank(&d.purpose) || blank(&d.population)
            || blank(&d.route) || d.unit.as_deref().is_some_and(blank)
        {
            return Err("invalid_context".into());
        }
        let source = &d.amount.source_id;
        if !cells.insert((&d.display_group, source))
            || *columns.entry(source).or_insert(d.column) != d.column
            || (d.column != Column::Supplementary
                && *books.entry(d.column).or_insert(source) != source)
        {
            return Err("inconsistent_book_column".into());
        }
        refs.text(&d.amount)?;
        for note in &d.notes {
            refs.text(note)?;
        }
    }
    Ok(())
}

fn validate_expression(
    expr: &Expression,
    ids: &HashSet<&String>,
    refs: &mut Citations<'_>,
) -> Result<()> {
    match expr {
        Expression::Symbol { id } => {
            if !ids.contains(id) {
                return Err("missing_symbol".into());
            }
        }
        Expression::Coefficient { value, unit, anchor_ids } => {
            if blank(value) || unit.as_deref().is_some_and(blank) {
                return Err("invalid_coefficient".into());
            }
            refs.check(anchor_ids, None)?;
        }
        Expression::Sqrt { operand } => validate_expression(operand, ids, refs)?,
        Expression::Cases { branches } => {
            unique(branches.iter().map(|b| &b.condition))?;
            for branch in branches {
                refs.check(&branch.anchor_ids, None)?;
                validate_expression(&branch.expression, ids, refs)?;
            }
        }
        Expression::Binary { left, right, .. } => {
            validate_expression(left, ids, refs)?;
            validate_expression(right, ids, refs)?;
        }
    }
    Ok(())
}
