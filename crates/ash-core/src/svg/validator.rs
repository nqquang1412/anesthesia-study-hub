use std::collections::HashSet;

use resvg::usvg::roxmltree;

use crate::svg::SvgError;

/// Canonical profile identifier for static GMHS SVG validation.
pub const STRICT_SVG_PROFILE_ID: &str = "gmhs-svg-v1";

const SVG_NAMESPACE: &str = "http://www.w3.org/2000/svg";

const PAINT_ATTRS: &[&str] = &[
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-opacity",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-dasharray",
    "opacity",
    "transform",
];

const SVG_ATTRS: &[&str] = &["xmlns", "width", "height", "viewBox", "role", "aria-label"];
const DEFS_ATTRS: &[&str] = &[];
const RECT_ATTRS: &[&str] = &[
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-opacity",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-dasharray",
    "opacity",
    "transform",
    "x",
    "y",
    "width",
    "height",
    "rx",
    "ry",
];
const CIRCLE_ATTRS: &[&str] = &[
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-opacity",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-dasharray",
    "opacity",
    "transform",
    "cx",
    "cy",
    "r",
];
const ELLIPSE_ATTRS: &[&str] = &[
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-opacity",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-dasharray",
    "opacity",
    "transform",
    "cx",
    "cy",
    "rx",
    "ry",
];
const PATH_ATTRS: &[&str] = &[
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-opacity",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-dasharray",
    "opacity",
    "transform",
    "d",
];
const LINE_ATTRS: &[&str] = &[
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-opacity",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-dasharray",
    "opacity",
    "transform",
    "x1",
    "y1",
    "x2",
    "y2",
];
const POLY_ATTRS: &[&str] = &[
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-opacity",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-dasharray",
    "opacity",
    "transform",
    "points",
];
const TEXT_ATTRS: &[&str] = &[
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-opacity",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-dasharray",
    "opacity",
    "transform",
    "x",
    "y",
    "font-family",
    "font-size",
    "font-weight",
    "text-anchor",
];
const LINEAR_GRADIENT_ATTRS: &[&str] = &[
    "id",
    "x1",
    "y1",
    "x2",
    "y2",
    "gradientUnits",
    "gradientTransform",
];
const RADIAL_GRADIENT_ATTRS: &[&str] = &[
    "id",
    "cx",
    "cy",
    "r",
    "fx",
    "fy",
    "gradientUnits",
    "gradientTransform",
];
const PATTERN_ATTRS: &[&str] = &[
    "id",
    "x",
    "y",
    "width",
    "height",
    "patternUnits",
    "patternContentUnits",
    "patternTransform",
];
const STOP_ATTRS: &[&str] = &["offset", "stop-color", "stop-opacity"];

/// Resource bounds for [`validate_strict_svg_profile`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StrictSvgLimits {
    pub max_bytes: usize,
    pub max_depth: usize,
    pub max_nodes: usize,
    pub max_attributes: usize,
    pub max_path_tokens: usize,
    pub max_references: usize,
    pub max_dimension: u32,
}

impl Default for StrictSvgLimits {
    fn default() -> Self {
        Self {
            max_bytes: 128 * 1024,
            max_depth: 24,
            max_nodes: 2048,
            max_attributes: 24,
            max_path_tokens: 4096,
            max_references: 128,
            max_dimension: 4096,
        }
    }
}

/// Verified root metadata extracted from a strictly validated SVG document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedSvgDocument {
    pub width: u32,
    pub height: u32,
    pub aria_label: Option<String>,
    pub has_text_elements: bool,
}

fn allowed_attributes_for_tag(tag: &str) -> Option<&'static [&'static str]> {
    match tag {
        "svg" => Some(SVG_ATTRS),
        "defs" => Some(DEFS_ATTRS),
        "g" => Some(PAINT_ATTRS),
        "rect" => Some(RECT_ATTRS),
        "circle" => Some(CIRCLE_ATTRS),
        "ellipse" => Some(ELLIPSE_ATTRS),
        "path" => Some(PATH_ATTRS),
        "line" => Some(LINE_ATTRS),
        "polygon" | "polyline" => Some(POLY_ATTRS),
        "text" => Some(TEXT_ATTRS),
        "linearGradient" => Some(LINEAR_GRADIENT_ATTRS),
        "radialGradient" => Some(RADIAL_GRADIENT_ATTRS),
        "pattern" => Some(PATTERN_ATTRS),
        "stop" => Some(STOP_ATTRS),
        _ => None,
    }
}

fn is_shape_tag(tag: &str) -> bool {
    matches!(
        tag,
        "rect" | "circle" | "ellipse" | "path" | "line" | "polygon" | "polyline"
    )
}

fn is_server_tag(tag: &str) -> bool {
    matches!(tag, "linearGradient" | "radialGradient" | "pattern")
}

fn is_allowed_child(parent: Option<&str>, tag: &str) -> bool {
    match parent {
        None => tag == "svg",
        Some("svg") => is_shape_tag(tag) || matches!(tag, "g" | "text" | "defs"),
        Some("g" | "pattern") => is_shape_tag(tag) || matches!(tag, "g" | "text"),
        Some("defs") => is_server_tag(tag),
        Some("linearGradient" | "radialGradient") => tag == "stop",
        _ => false,
    }
}

fn is_xml_char(ch: char) -> bool {
    let cp = ch as u32;
    cp == 0x9
        || cp == 0xA
        || cp == 0xD
        || (0x20..=0xD7FF).contains(&cp)
        || (0xE000..=0xFFFD).contains(&cp)
        || (0x10000..=0x10FFFF).contains(&cp)
}

fn is_xml_ws_byte(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\r' | b'\n')
}

fn is_sep_byte(b: u8) -> bool {
    matches!(b, b' ' | b',' | b'\t' | b'\r' | b'\n')
}

/// Matches a single optional leading XML 1.0 UTF-8 declaration:
/// `^<\?xml[ \t\r\n]+version=(?:"1\.0"|'1\.0')(?:[ \t\r\n]+encoding=(?:"UTF-8"|'UTF-8'))?[ \t\r\n]*\?>`
fn match_xml_declaration_prefix(text: &str) -> usize {
    let bytes = text.as_bytes();
    if !bytes.starts_with(b"<?xml") {
        return 0;
    }
    let mut pos = 5;
    let ws_start = pos;
    while pos < bytes.len() && is_xml_ws_byte(bytes[pos]) {
        pos += 1;
    }
    if pos == ws_start {
        return 0;
    }

    if bytes[pos..].starts_with(b"version=\"1.0\"") || bytes[pos..].starts_with(b"version='1.0'")
    {
        pos += 13;
    } else {
        return 0;
    }

    let ws_before_enc = pos;
    while pos < bytes.len() && is_xml_ws_byte(bytes[pos]) {
        pos += 1;
    }
    if pos > ws_before_enc
        && (bytes[pos..].starts_with(b"encoding=\"UTF-8\"")
            || bytes[pos..].starts_with(b"encoding='UTF-8'"))
    {
        pos += 16;
        while pos < bytes.len() && is_xml_ws_byte(bytes[pos]) {
            pos += 1;
        }
    }

    if bytes[pos..].starts_with(b"?>") {
        pos + 2
    } else {
        0
    }
}

/// Rejects any non-standard or out-of-range entity/character reference anywhere in `text`.
/// Because DTDs, comments, CDATA, and non-declaration PIs are already banned, every `&`
/// must introduce one of the five predefined XML entities or a valid XML 1.0 character ref.
fn validate_entities_strict(text: &str) -> Result<(), SvgError> {
    let bytes = text.as_bytes();
    let mut pos = 0;
    while let Some(rel) = bytes[pos..].iter().position(|&b| b == b'&') {
        let amp = pos + rel;
        let rest = &bytes[amp + 1..];
        let Some(semi_rel) = rest.iter().position(|&b| b == b';') else {
            return Err(SvgError::Validation("entity"));
        };
        let token = &rest[..semi_rel];
        if matches!(
            token,
            b"amp" | b"lt" | b"gt" | b"apos" | b"quot"
        ) {
            pos = amp + 1 + semi_rel + 1;
            continue;
        }
        if let Some(after_hash) = token.strip_prefix(b"#") {
            let codepoint = if let Some(hex) = after_hash.strip_prefix(b"x") {
                if hex.is_empty() || hex.len() > 6 || !hex.iter().all(u8::is_ascii_hexdigit) {
                    return Err(SvgError::Validation("entity"));
                }
                let hex_str = std::str::from_utf8(hex).map_err(|_| SvgError::Validation("entity"))?;
                u32::from_str_radix(hex_str, 16).map_err(|_| SvgError::Validation("entity"))?
            } else {
                if after_hash.is_empty()
                    || after_hash.len() > 8
                    || !after_hash.iter().all(u8::is_ascii_digit)
                {
                    return Err(SvgError::Validation("entity"));
                }
                let dec_str =
                    std::str::from_utf8(after_hash).map_err(|_| SvgError::Validation("entity"))?;
                dec_str
                    .parse::<u32>()
                    .map_err(|_| SvgError::Validation("entity"))?
            };
            let ch = char::from_u32(codepoint).ok_or(SvgError::Validation("entity"))?;
            if !is_xml_char(ch) {
                return Err(SvgError::Validation("entity"));
            }
            pos = amp + 1 + semi_rel + 1;
        } else {
            return Err(SvgError::Validation("entity"));
        }
    }
    Ok(())
}

/// Matches `_decimalGrammar = [+-]?(?:[0-9]{1,8}(?:\.[0-9]{0,8})?|\.[0-9]{1,8})` at `bytes[start..]`,
/// returning the byte length of the matched token on success.
fn match_decimal_prefix(bytes: &[u8]) -> Option<usize> {
    if bytes.is_empty() {
        return None;
    }
    let mut pos = 0;
    if matches!(bytes[pos], b'+' | b'-') {
        pos += 1;
    }
    if pos >= bytes.len() {
        return None;
    }
    if bytes[pos].is_ascii_digit() {
        let int_start = pos;
        while pos < bytes.len() && bytes[pos].is_ascii_digit() && (pos - int_start) < 8 {
            pos += 1;
        }
        if pos < bytes.len() && bytes[pos] == b'.' {
            pos += 1;
            let frac_start = pos;
            while pos < bytes.len() && bytes[pos].is_ascii_digit() && (pos - frac_start) < 8 {
                pos += 1;
            }
        }
        Some(pos)
    } else if bytes[pos] == b'.' {
        pos += 1;
        let frac_start = pos;
        while pos < bytes.len() && bytes[pos].is_ascii_digit() && (pos - frac_start) < 8 {
            pos += 1;
        }
        if pos == frac_start {
            None
        } else {
            Some(pos)
        }
    } else {
        None
    }
}

fn parse_decimal_exact(value: &str) -> Result<f64, SvgError> {
    let bytes = value.as_bytes();
    match match_decimal_prefix(bytes) {
        Some(len) if len == bytes.len() => value
            .parse::<f64>()
            .map_err(|_| SvgError::Validation("attribute-value")),
        _ => Err(SvgError::Validation("attribute-value")),
    }
}

fn parse_number(value: &str, min: f64, max: f64, allow_percent: bool) -> Result<f64, SvgError> {
    let (digits, is_percent) = if allow_percent && value.ends_with('%') {
        (&value[..value.len() - 1], true)
    } else {
        (value, false)
    };
    let n = parse_decimal_exact(digits)?;
    let scaled = if is_percent { n / 100.0 } else { n };
    if !scaled.is_finite() || scaled < min || scaled > max {
        return Err(SvgError::Validation("attribute-value"));
    }
    Ok(scaled)
}

fn parse_numbers(value: &str, max_count: usize) -> Result<Vec<f64>, SvgError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(SvgError::Validation("attribute-value"));
    }
    let mut out = Vec::new();
    let bytes = trimmed.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        while i < bytes.len() && is_sep_byte(bytes[i]) {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let start = i;
        while i < bytes.len() && !is_sep_byte(bytes[i]) {
            i += 1;
        }
        if out.len() >= max_count {
            return Err(SvgError::Validation("geometry-limit"));
        }
        let piece = &trimmed[start..i];
        out.push(parse_number(piece, -16384.0, 16384.0, false)?);
    }
    if out.is_empty() {
        return Err(SvgError::Validation("attribute-value"));
    }
    Ok(out)
}

fn is_valid_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    (1..=32).contains(&bytes.len())
        && bytes[0].is_ascii_alphabetic()
        && bytes[1..]
            .iter()
            .all(|&b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn is_valid_hex_color(value: &str) -> bool {
    let bytes = value.as_bytes();
    if !bytes.starts_with(b"#") {
        return false;
    }
    let hex = &bytes[1..];
    (hex.len() == 3 || hex.len() == 6) && hex.iter().all(u8::is_ascii_hexdigit)
}

fn parse_paint_reference(value: &str) -> Option<&str> {
    let inner = value.strip_prefix("url(#")?.strip_suffix(')')?;
    if is_valid_id(inner) {
        Some(inner)
    } else {
        None
    }
}

fn validate_transform(value: &str) -> Result<(), SvgError> {
    let bytes = value.as_bytes();
    let mut offset = 0;
    let mut count = 0usize;

    while offset < bytes.len() {
        while offset < bytes.len() && is_sep_byte(bytes[offset]) {
            offset += 1;
        }
        if offset == bytes.len() {
            break;
        }

        let rest = &value[offset..];
        let op = ["matrix", "translate", "scale", "rotate", "skewX", "skewY"]
            .into_iter()
            .find(|&candidate| rest.starts_with(candidate) && rest[candidate.len()..].starts_with('('))
            .ok_or(SvgError::Validation("attribute-value"))?;

        count += 1;
        if count > 8 {
            return Err(SvgError::Validation("geometry-limit"));
        }

        let open_paren = offset + op.len();
        let after_open = &value[open_paren + 1..];
        let close_rel = after_open
            .find(')')
            .ok_or(SvgError::Validation("attribute-value"))?;
        let args_str = &after_open[..close_rel];
        if args_str.contains('(') {
            return Err(SvgError::Validation("attribute-value"));
        }

        let args = parse_numbers(args_str, 6)?;
        let valid_arity = match op {
            "matrix" => args.len() == 6,
            "rotate" => args.len() == 1 || args.len() == 3,
            "scale" | "translate" => args.len() == 1 || args.len() == 2,
            _ => args.len() == 1,
        };
        if !valid_arity {
            return Err(SvgError::Validation("attribute-value"));
        }
        if op == "scale" && args.iter().any(|x| x.abs() > 16.0) {
            return Err(SvgError::Validation("geometry-limit"));
        }

        offset = open_paren + 1 + close_rel + 1;
    }

    if count == 0 {
        return Err(SvgError::Validation("attribute-value"));
    }
    Ok(())
}

fn count_and_validate_path_tokens(value: &str, remaining: usize) -> Result<usize, SvgError> {
    let trimmed = value.trim_start();
    if !trimmed.starts_with(['m', 'M']) {
        return Err(SvgError::Validation("attribute-value"));
    }

    let bytes = value.as_bytes();
    let mut offset = 0usize;
    let mut count = 0usize;

    while offset < bytes.len() {
        while offset < bytes.len() && is_sep_byte(bytes[offset]) {
            offset += 1;
        }
        if offset == bytes.len() {
            break;
        }

        let b = bytes[offset];
        let is_cmd = matches!(
            b,
            b'A' | b'a'
                | b'C'
                | b'c'
                | b'H'
                | b'h'
                | b'L'
                | b'l'
                | b'M'
                | b'm'
                | b'Q'
                | b'q'
                | b'S'
                | b's'
                | b'T'
                | b't'
                | b'V'
                | b'v'
                | b'Z'
                | b'z'
        );

        if is_cmd {
            count += 1;
            if count > remaining {
                return Err(SvgError::Validation("geometry-limit"));
            }
            offset += 1;
        } else if let Some(tok_len) = match_decimal_prefix(&bytes[offset..]) {
            count += 1;
            if count > remaining {
                return Err(SvgError::Validation("geometry-limit"));
            }
            let token_str = &value[offset..offset + tok_len];
            let _ = parse_number(token_str, -16384.0, 16384.0, false)?;
            offset += tok_len;
        } else {
            return Err(SvgError::Validation("attribute-value"));
        }
    }

    Ok(count)
}

struct ValidationState<'a> {
    limits: &'a StrictSvgLimits,
    nodes: usize,
    path_tokens: usize,
    ids: HashSet<String>,
    refs: Vec<String>,
    width: Option<u32>,
    height: Option<u32>,
    aria_label: Option<String>,
    has_text_elements: bool,
}

impl<'a> ValidationState<'a> {
    fn new(limits: &'a StrictSvgLimits) -> Self {
        Self {
            limits,
            nodes: 0,
            path_tokens: 0,
            ids: HashSet::new(),
            refs: Vec::new(),
            width: None,
            height: None,
            aria_label: None,
            has_text_elements: false,
        }
    }
}

fn validate_attribute(
    tag: &str,
    key: &str,
    value: &str,
    in_defs: bool,
    state: &mut ValidationState<'_>,
) -> Result<(), SvgError> {
    match key {
        "id" => {
            if !is_valid_id(value) || !state.ids.insert(value.to_owned()) {
                return Err(SvgError::Validation("paint-id"));
            }
        }
        "fill" | "stroke" | "stop-color" => {
            if is_valid_hex_color(value) || value == "none" {
                return Ok(());
            }
            let Some(ref_id) = parse_paint_reference(value) else {
                return Err(SvgError::Validation("paint-value"));
            };
            if key == "stop-color" || in_defs {
                return Err(SvgError::Validation("paint-value"));
            }
            if state.refs.len() >= state.limits.max_references {
                return Err(SvgError::Validation("paint-limit"));
            }
            state.refs.push(ref_id.to_owned());
        }
        "width" | "height" => {
            let min = if tag == "svg" { 1.0 } else { 0.0 };
            let _ = parse_number(
                value,
                min,
                f64::from(state.limits.max_dimension),
                tag == "pattern",
            )?;
        }
        "viewBox" => {
            let numbers = parse_numbers(value, 4)?;
            let max_dim = f64::from(state.limits.max_dimension);
            if numbers.len() != 4
                || numbers[2] <= 0.0
                || numbers[3] <= 0.0
                || numbers[2] > max_dim
                || numbers[3] > max_dim
            {
                return Err(SvgError::Validation("dimension"));
            }
        }
        "role" => {
            if value != "img" {
                return Err(SvgError::Validation("attribute-value"));
            }
        }
        "aria-label" => {
            if tag == "svg" {
                let trimmed = value.trim();
                if !trimmed.is_empty() {
                    state.aria_label = Some(trimmed.to_owned());
                }
            }
        }
        "d" => {
            let remaining = state.limits.max_path_tokens.saturating_sub(state.path_tokens);
            let added = count_and_validate_path_tokens(value, remaining)?;
            state.path_tokens += added;
        }
        "points" => {
            if value.len() > 16384 {
                return Err(SvgError::Validation("geometry-limit"));
            }
            let remaining = state.limits.max_path_tokens.saturating_sub(state.path_tokens);
            let points = parse_numbers(value, remaining)?;
            if points.len() < 4 || points.len() % 2 != 0 {
                return Err(SvgError::Validation("attribute-value"));
            }
            state.path_tokens += points.len();
        }
        "transform" | "gradientTransform" | "patternTransform" => {
            validate_transform(value)?;
        }
        "offset" | "fill-opacity" | "stroke-opacity" | "stop-opacity" | "opacity" => {
            let _ = parse_number(value, 0.0, 1.0, key == "offset")?;
        }
        "stroke-linecap" => {
            if !matches!(value, "round" | "butt" | "square") {
                return Err(SvgError::Validation("attribute-value"));
            }
        }
        "stroke-linejoin" => {
            if !matches!(value, "round" | "miter" | "bevel") {
                return Err(SvgError::Validation("attribute-value"));
            }
        }
        "stroke-dasharray" => {
            if parse_numbers(value, 16)?.into_iter().any(|n| n < 1.0) {
                return Err(SvgError::Validation("attribute-value"));
            }
        }
        "font-family" => {
            if value != "Arial" {
                return Err(SvgError::Validation("attribute-value"));
            }
        }
        "font-size" => {
            let _ = parse_number(value, 1.0, 256.0, false)?;
        }
        "font-weight" => {
            if value != "400" && value != "700" {
                return Err(SvgError::Validation("attribute-value"));
            }
        }
        "text-anchor" => {
            if !matches!(value, "start" | "middle" | "end") {
                return Err(SvgError::Validation("attribute-value"));
            }
        }
        "patternUnits" | "patternContentUnits" | "gradientUnits" => {
            if !matches!(value, "userSpaceOnUse" | "objectBoundingBox") {
                return Err(SvgError::Validation("attribute-value"));
            }
        }
        _ => {
            let min = if matches!(key, "r" | "rx" | "ry" | "stroke-width") {
                0.0
            } else {
                -16384.0
            };
            let _ = parse_number(value, min, 16384.0, is_server_tag(tag))?;
        }
    }
    Ok(())
}

fn visit_element(
    node: roxmltree::Node<'_, '_>,
    parent_tag: Option<&str>,
    depth: usize,
    in_defs: bool,
    state: &mut ValidationState<'_>,
) -> Result<(), SvgError> {
    state.nodes += 1;
    if state.nodes > state.limits.max_nodes {
        return Err(SvgError::Validation("node-limit"));
    }

    let tag = node.tag_name().name();
    let allowed_attrs =
        allowed_attributes_for_tag(tag).ok_or(SvgError::Validation("element"))?;
    if !is_allowed_child(parent_tag, tag) {
        return Err(SvgError::Validation("element"));
    }
    if depth > state.limits.max_depth {
        return Err(SvgError::Validation("depth-limit"));
    }

    for ns in node.namespaces() {
        if ns.name().is_some() {
            return Err(SvgError::Validation("attribute"));
        }
    }

    match node.tag_name().namespace() {
        None if tag == "svg" => return Err(SvgError::Validation("root-profile")),
        None => return Err(SvgError::Validation("namespace")),
        Some(ns) if ns != SVG_NAMESPACE => return Err(SvgError::Validation("namespace")),
        Some(_) => {}
    }

    if node.attributes().len() > state.limits.max_attributes {
        return Err(SvgError::Validation("attribute-limit"));
    }

    if tag == "text" {
        state.has_text_elements = true;
    }

    let mut svg_width_attr: Option<&str> = None;
    let mut svg_height_attr: Option<&str> = None;
    let mut has_viewbox = false;
    let mut has_id = false;
    let mut pattern_units: Option<&str> = None;
    let mut pattern_width: Option<&str> = None;
    let mut pattern_height: Option<&str> = None;

    for attr in node.attributes() {
        if attr.namespace().is_some() {
            return Err(SvgError::Validation("attribute"));
        }
        let key = attr.name();
        let value = attr.value();
        if !allowed_attrs.contains(&key) {
            return Err(SvgError::Validation("attribute"));
        }
        if key != "d" && key != "points" && value.chars().count() > 512 {
            return Err(SvgError::Validation("attribute-limit"));
        }

        validate_attribute(tag, key, value, in_defs, state)?;

        match key {
            "width" if tag == "svg" => svg_width_attr = Some(value),
            "height" if tag == "svg" => svg_height_attr = Some(value),
            "viewBox" if tag == "svg" => has_viewbox = true,
            "id" => has_id = true,
            "patternUnits" if tag == "pattern" => pattern_units = Some(value),
            "width" if tag == "pattern" => pattern_width = Some(value),
            "height" if tag == "pattern" => pattern_height = Some(value),
            _ => {}
        }
    }

    if tag == "svg" {
        let (Some(w_str), Some(h_str)) = (svg_width_attr, svg_height_attr) else {
            return Err(SvgError::Validation("root-profile"));
        };
        if !has_viewbox {
            return Err(SvgError::Validation("root-profile"));
        }
        let w = parse_number(w_str, -16384.0, 16384.0, false)?;
        let h = parse_number(h_str, -16384.0, 16384.0, false)?;
        if w.fract() != 0.0 || h.fract() != 0.0 || w < 1.0 || h < 1.0 {
            return Err(SvgError::Validation("dimension"));
        }
        state.width = Some(w as u32);
        state.height = Some(h as u32);
    }

    if is_server_tag(tag) && !has_id {
        return Err(SvgError::Validation("paint-id"));
    }

    if tag == "pattern" {
        let min_tile = if pattern_units == Some("userSpaceOnUse") {
            8.0
        } else {
            0.125
        };
        let _ = parse_number(pattern_width.unwrap_or(""), min_tile, 16384.0, true)?;
        let _ = parse_number(pattern_height.unwrap_or(""), min_tile, 16384.0, true)?;
    }

    let child_in_defs = in_defs || tag == "defs";
    for child in node.children() {
        if child.is_element() {
            visit_element(child, Some(tag), depth + 1, child_in_defs, state)?;
        } else if child.is_text() {
            state.nodes += 1;
            if state.nodes > state.limits.max_nodes {
                return Err(SvgError::Validation("node-limit"));
            }
            let text_val = child.text().unwrap_or("");
            if tag == "text" {
                if text_val.chars().count() > 512 {
                    return Err(SvgError::Validation("text-limit"));
                }
            } else if !text_val
                .chars()
                .all(|c| matches!(c, ' ' | '\t' | '\r' | '\n'))
            {
                return Err(SvgError::Validation("text-location"));
            }
        } else if child.is_comment() || child.is_pi() {
            return Err(SvgError::Validation("markup-declaration"));
        }
    }

    Ok(())
}

/// Strictly validates `bytes` against `gmhs-svg-v1` without mutating input or
/// resolving external XML resources.
pub fn validate_strict_svg_profile(
    bytes: &[u8],
    limits: &StrictSvgLimits,
) -> Result<ValidatedSvgDocument, SvgError> {
    if bytes.is_empty() || bytes.len() > limits.max_bytes {
        return Err(SvgError::Validation("byte-limit"));
    }

    let text = std::str::from_utf8(bytes).map_err(|_| SvgError::Validation("utf8"))?;
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) || !text.chars().all(is_xml_char) {
        return Err(SvgError::Validation("xml-character"));
    }

    let declaration_end = match_xml_declaration_prefix(text);
    if text.contains("<!") || text[declaration_end..].contains("<?") {
        return Err(SvgError::Validation("markup-declaration"));
    }
    if text.contains("]]>") {
        return Err(SvgError::Validation("xml-syntax"));
    }

    validate_entities_strict(text)?;

    let nodes_limit = limits
        .max_nodes
        .saturating_mul(2)
        .max(256)
        .min(u32::MAX as usize) as u32;
    let parse_opts = roxmltree::ParsingOptions {
        allow_dtd: false,
        nodes_limit,
        ..Default::default()
    };
    let doc = roxmltree::Document::parse_with_options(text, parse_opts).map_err(|err| match err {
        roxmltree::Error::NodesLimitReached => SvgError::Validation("node-limit"),
        roxmltree::Error::AttributesLimitReached => SvgError::Validation("attribute-limit"),
        roxmltree::Error::DtdDetected => SvgError::Validation("markup-declaration"),
        roxmltree::Error::UnknownEntityReference(..)
        | roxmltree::Error::MalformedEntityReference(_)
        | roxmltree::Error::EntityReferenceLoop(_) => SvgError::Validation("entity"),
        roxmltree::Error::NonXmlChar(..) => SvgError::Validation("xml-character"),
        _ => SvgError::Validation("xml-syntax"),
    })?;

    let mut state = ValidationState::new(limits);
    let mut root_element = None;
    for child in doc.root().children() {
        if child.is_element() {
            if root_element.is_some() {
                return Err(SvgError::Validation("xml-syntax"));
            }
            root_element = Some(child);
        } else if child.is_comment() || child.is_pi() {
            return Err(SvgError::Validation("markup-declaration"));
        } else if child.is_text()
            && !child
                .text()
                .unwrap_or("")
                .chars()
                .all(|c| matches!(c, ' ' | '\t' | '\r' | '\n'))
        {
            return Err(SvgError::Validation("text-location"));
        }
    }

    let root = root_element.ok_or(SvgError::Validation("xml-syntax"))?;
    visit_element(root, None, 1, false, &mut state)?;

    if !state.refs.iter().all(|id| state.ids.contains(id)) {
        return Err(SvgError::Validation("paint-reference"));
    }

    let (Some(width), Some(height)) = (state.width, state.height) else {
        return Err(SvgError::Validation("root-profile"));
    };

    Ok(ValidatedSvgDocument {
        width,
        height,
        aria_label: state.aria_label,
        has_text_elements: state.has_text_elements,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wrap_svg(inner: &str) -> Vec<u8> {
        format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="720" height="360" viewBox="0 0 720 360">{inner}</svg>"#
        )
        .into_bytes()
    }

    #[test]
    fn validates_all_15_gmhs_tags_gradients_patterns_transforms_and_entities() {
        let complex = r##"<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="720" height="360" viewBox="0 0 720 360" role="img" aria-label="  Combined chart  ">
  <defs>
    <linearGradient id="sky" x1="0%" y1="0%" x2="100%" y2="100%" gradientUnits="objectBoundingBox" gradientTransform="rotate(15 .5 .5)">
      <stop offset="0" stop-color="#e2edf4"/>
      <stop offset="100%" stop-color="#b9d2df" stop-opacity="0.8"/>
    </linearGradient>
    <radialGradient id="orb" cx="42%" cy="30%" r="73%" fx="40%" fy="30%">
      <stop offset="0" stop-color="#f9e6a0"/>
      <stop offset="1" stop-color="#c76346"/>
    </radialGradient>
    <pattern id="grid" patternUnits="userSpaceOnUse" patternContentUnits="userSpaceOnUse" x="0" y="0" width="28" height="28" patternTransform="translate(2 2)">
      <rect width="28" height="28" fill="#ffffff"/>
      <path d="M 0 28 V 0 H 28" fill="none" stroke="#85adbe" stroke-width="3"/>
    </pattern>
  </defs>
  <rect x="0" y="0" width="720" height="360" rx="12" ry="12" fill="url(#sky)"/>
  <g transform="translate(10 20) rotate(-15) scale(1.1 .9) skewX(5) skewY(-5) matrix(1 0 0 1 0 0)" opacity="0.95">
    <circle cx="100" cy="100" r="40" fill="url(#orb)" stroke="#10384c" stroke-width="4"/>
    <ellipse cx="220" cy="100" rx="50" ry="25" fill="url(#grid)" stroke="#b65676" stroke-width="2" stroke-linecap="round" stroke-linejoin="bevel" stroke-dasharray="6 4"/>
    <line x1="10" y1="10" x2="50" y2="50" stroke="#102633" stroke-width="2" stroke-linecap="square"/>
    <polygon points="10,20 30,40 50,20" fill="#147d73"/>
    <polyline points="10 50 30 70 50 50" fill="none" stroke="#147d73" stroke-width="2" stroke-linejoin="miter"/>
  </g>
  <text x="360" y="200" fill="#102633" font-family="Arial" font-size="24" font-weight="700" text-anchor="middle">R&amp;D &#65; &#x51; Đường thở</text>
</svg>"##;

        let validated =
            validate_strict_svg_profile(complex.as_bytes(), &StrictSvgLimits::default()).unwrap();
        assert_eq!(
            validated,
            ValidatedSvgDocument {
                width: 720,
                height: 360,
                aria_label: Some("Combined chart".to_owned()),
                has_text_elements: true,
            }
        );
    }

    #[test]
    fn rejects_invalid_entities_namespaces_recursive_defs_and_resource_caps() {
        let limits = StrictSvgLimits::default();

        assert_eq!(
            validate_strict_svg_profile(&[0xC0, 0xAF], &limits),
            Err(SvgError::Validation("utf8"))
        );
        assert_eq!(
            validate_strict_svg_profile(&wrap_svg("<text>\u{0001}</text>"), &limits),
            Err(SvgError::Validation("xml-character"))
        );
        for bad_entity in ["&invented;", "&", "&#0;", "&#xD800;", "&#xFFFE;"] {
            assert_eq!(
                validate_strict_svg_profile(&wrap_svg(&format!("<text>{bad_entity}</text>")), &limits),
                Err(SvgError::Validation("entity")),
                "expected entity rejection for {bad_entity}"
            );
        }
        assert_eq!(
            validate_strict_svg_profile(b"<?xml version=\"1.0\"?>", &limits),
            Err(SvgError::Validation("xml-syntax"))
        );
        assert_eq!(
            validate_strict_svg_profile(
                br#"<?xml version="1.0"?><?fixture marker?><svg xmlns="http://www.w3.org/2000/svg" width="20" height="10" viewBox="0 0 20 10"/>"#,
                &limits
            ),
            Err(SvgError::Validation("markup-declaration"))
        );
        assert_eq!(
            validate_strict_svg_profile(
                br#"<svg xmlns="urn:other" width="20" height="10" viewBox="0 0 20 10"/>"#,
                &limits
            ),
            Err(SvgError::Validation("namespace"))
        );
        assert_eq!(
            validate_strict_svg_profile(
                &wrap_svg(r#"<rect xml:base="http://evil.invalid"/>"#),
                &limits
            ),
            Err(SvgError::Validation("attribute"))
        );
        assert_eq!(
            validate_strict_svg_profile(
                &wrap_svg(r##"<defs><pattern id="p" width="1" height="1"><rect fill="url(#p)"/></pattern></defs>"##),
                &limits
            ),
            Err(SvgError::Validation("paint-value"))
        );
        assert_eq!(
            validate_strict_svg_profile(&wrap_svg(&"<rect/>".repeat(2048)), &limits),
            Err(SvgError::Validation("node-limit"))
        );

        let too_many_attrs = (0..25)
            .map(|i| format!(r#"a{i}="0""#))
            .collect::<Vec<_>>()
            .join(" ");
        assert_eq!(
            validate_strict_svg_profile(&wrap_svg(&format!("<rect {too_many_attrs}/>")), &limits),
            Err(SvgError::Validation("attribute-limit"))
        );

        let too_many_path_tokens = format!(r#"<path d="M 0 0 {}"/>"#, "L 1 1 ".repeat(1400));
        assert_eq!(
            validate_strict_svg_profile(&wrap_svg(&too_many_path_tokens), &limits),
            Err(SvgError::Validation("geometry-limit"))
        );
    }
}
