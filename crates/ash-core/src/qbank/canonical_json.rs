use std::collections::BTreeMap;
use std::fmt::Write as _;

use sha2::{Digest, Sha256};

use crate::qbank::QBankImportError;

pub const DEFAULT_MAX_JSON_NODES: usize = 3_000_000;
const MAX_JSON_DEPTH: usize = 32;
const MAX_NUMBER_TOKEN_LEN: usize = 64;

/// Strictly parsed JSON value restricted to the integer-only GMHS v1 subset.
///
/// Object keys are stored in a `BTreeMap`, whose UTF-8 `Ord` matches Unicode
/// scalar value order exactly.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StrictJsonValue {
    Null,
    Bool(bool),
    Int(i64),
    String(String),
    Array(Vec<StrictJsonValue>),
    Object(BTreeMap<String, StrictJsonValue>),
}

/// Computes lowercase SHA-256 hex digest of raw bytes.
pub fn sha256_bytes_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

/// Computes lowercase SHA-256 hex digest of UTF-8 text.
pub fn sha256_import_text(text: &str) -> String {
    sha256_bytes_hex(text.as_bytes())
}

/// Parses a JSON document whose root MUST be an object, enforcing depth (`<= 32`),
/// node budget (`<= max_nodes`), UTF-8 BOM rejection, duplicate-key rejection, and
/// integer-only number grammar.
pub fn parse_strict_json_object(
    text: &str,
    max_nodes: usize,
) -> Result<BTreeMap<String, StrictJsonValue>, QBankImportError> {
    let mut remaining = max_nodes;
    parse_strict_json_object_with_budget(text, &mut remaining)
}

pub(crate) fn parse_strict_json_object_with_budget(
    text: &str,
    remaining_nodes: &mut usize,
) -> Result<BTreeMap<String, StrictJsonValue>, QBankImportError> {
    if text.starts_with('\u{FEFF}') {
        return Err(QBankImportError::InvalidJson("utf8_bom"));
    }

    let mut parser = StrictJsonParser {
        text,
        bytes: text.as_bytes(),
        pos: 0,
        remaining_nodes,
    };
    parser.skip_ws();
    if parser.peek() != Some(b'{') {
        return Err(QBankImportError::InvalidJson("root_not_object"));
    }
    let root = parser.parse_object(1)?;
    parser.skip_ws();
    if parser.pos != parser.bytes.len() {
        return Err(QBankImportError::InvalidJson("syntax"));
    }
    Ok(root)
}

struct StrictJsonParser<'a> {
    text: &'a str,
    bytes: &'a [u8],
    pos: usize,
    remaining_nodes: &'a mut usize,
}

impl<'a> StrictJsonParser<'a> {
    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn charge_node(&mut self) -> Result<(), QBankImportError> {
        if *self.remaining_nodes == 0 {
            return Err(QBankImportError::InvalidJson("node_limit"));
        }
        *self.remaining_nodes -= 1;
        Ok(())
    }

    fn skip_ws(&mut self) {
        while let Some(b) = self.peek() {
            if matches!(b, b' ' | b'\t' | b'\n' | b'\r') {
                self.pos += 1;
            } else {
                break;
            }
        }
    }

    fn expect_byte(&mut self, expected: u8) -> Result<(), QBankImportError> {
        match self.peek() {
            Some(b) if b == expected => {
                self.pos += 1;
                Ok(())
            }
            _ => Err(QBankImportError::InvalidJson("syntax")),
        }
    }

    fn parse_value(&mut self, depth: usize) -> Result<StrictJsonValue, QBankImportError> {
        if depth > MAX_JSON_DEPTH {
            return Err(QBankImportError::InvalidJson("depth_limit"));
        }
        self.charge_node()?;
        self.skip_ws();
        match self.peek() {
            Some(b'{') => self.parse_object(depth).map(StrictJsonValue::Object),
            Some(b'[') => self.parse_array(depth).map(StrictJsonValue::Array),
            Some(b'"') => self.parse_string().map(StrictJsonValue::String),
            Some(b't') => self.parse_literal(b"true", StrictJsonValue::Bool(true)),
            Some(b'f') => self.parse_literal(b"false", StrictJsonValue::Bool(false)),
            Some(b'n') => self.parse_literal(b"null", StrictJsonValue::Null),
            Some(b'-' | b'0'..=b'9') => self.parse_integer().map(StrictJsonValue::Int),
            _ => Err(QBankImportError::InvalidJson("syntax")),
        }
    }

    fn parse_object(
        &mut self,
        depth: usize,
    ) -> Result<BTreeMap<String, StrictJsonValue>, QBankImportError> {
        if depth > MAX_JSON_DEPTH {
            return Err(QBankImportError::InvalidJson("depth_limit"));
        }
        if depth == 1 {
            // Count the root object node when entered directly via `parse_object(1)`.
            self.charge_node()?;
        }
        self.expect_byte(b'{')?;
        let mut map = BTreeMap::new();
        self.skip_ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(map);
        }
        loop {
            self.skip_ws();
            if self.peek() != Some(b'"') {
                return Err(QBankImportError::InvalidJson("syntax"));
            }
            let key = self.parse_string()?;
            if map.contains_key(&key) {
                return Err(QBankImportError::InvalidJson("duplicate_key"));
            }
            self.charge_node()?;
            self.skip_ws();
            self.expect_byte(b':')?;
            let value = self.parse_value(depth + 1)?;
            map.insert(key, value);
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    break;
                }
                _ => return Err(QBankImportError::InvalidJson("syntax")),
            }
        }
        Ok(map)
    }

    fn parse_array(&mut self, depth: usize) -> Result<Vec<StrictJsonValue>, QBankImportError> {
        self.expect_byte(b'[')?;
        let mut items = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(items);
        }
        loop {
            let item = self.parse_value(depth + 1)?;
            items.push(item);
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    break;
                }
                _ => return Err(QBankImportError::InvalidJson("syntax")),
            }
        }
        Ok(items)
    }

    fn parse_literal(
        &mut self,
        literal: &[u8],
        value: StrictJsonValue,
    ) -> Result<StrictJsonValue, QBankImportError> {
        if self.bytes[self.pos..].starts_with(literal) {
            self.pos += literal.len();
            Ok(value)
        } else {
            Err(QBankImportError::InvalidJson("syntax"))
        }
    }

    fn parse_integer(&mut self) -> Result<i64, QBankImportError> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => {
                self.pos += 1;
                if matches!(self.peek(), Some(b'0'..=b'9')) {
                    return Err(QBankImportError::InvalidJson("syntax"));
                }
            }
            Some(b'1'..=b'9') => {
                self.pos += 1;
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return Err(QBankImportError::InvalidJson("syntax")),
        }

        if matches!(self.peek(), Some(b'.' | b'e' | b'E')) {
            return Err(QBankImportError::InvalidJson("non_integer_number"));
        }

        let len = self.pos - start;
        if len > MAX_NUMBER_TOKEN_LEN {
            return Err(QBankImportError::InvalidJson("number"));
        }

        self.text[start..self.pos]
            .parse::<i64>()
            .map_err(|_| QBankImportError::InvalidJson("number"))
    }

    fn parse_string(&mut self) -> Result<String, QBankImportError> {
        self.expect_byte(b'"')?;
        let mut segment_start = self.pos;
        let mut out: Option<String> = None;

        while let Some(&b) = self.bytes.get(self.pos) {
            if b == b'"' {
                let end = self.pos;
                self.pos += 1;
                return match out {
                    None => Ok(self.text[segment_start..end].to_string()),
                    Some(mut acc) => {
                        acc.push_str(&self.text[segment_start..end]);
                        Ok(acc)
                    }
                };
            }
            if b < 0x20 {
                return Err(QBankImportError::InvalidJson("syntax"));
            }
            if b == b'\\' {
                let acc = out.get_or_insert_with(String::new);
                acc.push_str(&self.text[segment_start..self.pos]);
                self.pos += 1;
                let esc = self
                    .peek()
                    .ok_or(QBankImportError::InvalidJson("syntax"))?;
                self.pos += 1;
                match esc {
                    b'"' => acc.push('"'),
                    b'\\' => acc.push('\\'),
                    b'/' => acc.push('/'),
                    b'b' => acc.push('\u{0008}'),
                    b'f' => acc.push('\u{000C}'),
                    b'n' => acc.push('\n'),
                    b'r' => acc.push('\r'),
                    b't' => acc.push('\t'),
                    b'u' => {
                        let code = self.parse_hex4()?;
                        if (0xD800..=0xDBFF).contains(&code) {
                            if !self.bytes[self.pos..].starts_with(b"\\u") {
                                return Err(QBankImportError::InvalidJson("invalid_unicode"));
                            }
                            self.pos += 2;
                            let low = self.parse_hex4()?;
                            if !(0xDC00..=0xDFFF).contains(&low) {
                                return Err(QBankImportError::InvalidJson("invalid_unicode"));
                            }
                            let cp = 0x10000
                                + ((u32::from(code) - 0xD800) << 10)
                                + (u32::from(low) - 0xDC00);
                            let ch = char::from_u32(cp)
                                .ok_or(QBankImportError::InvalidJson("invalid_unicode"))?;
                            acc.push(ch);
                        } else if (0xDC00..=0xDFFF).contains(&code) {
                            return Err(QBankImportError::InvalidJson("invalid_unicode"));
                        } else {
                            let ch = char::from_u32(u32::from(code))
                                .ok_or(QBankImportError::InvalidJson("invalid_unicode"))?;
                            acc.push(ch);
                        }
                    }
                    _ => return Err(QBankImportError::InvalidJson("syntax")),
                }
                segment_start = self.pos;
            } else {
                self.pos += 1;
            }
        }
        Err(QBankImportError::InvalidJson("syntax"))
    }

    fn parse_hex4(&mut self) -> Result<u16, QBankImportError> {
        let hex_bytes = self
            .bytes
            .get(self.pos..self.pos + 4)
            .ok_or(QBankImportError::InvalidJson("syntax"))?;
        if !hex_bytes.iter().all(u8::is_ascii_hexdigit) {
            return Err(QBankImportError::InvalidJson("syntax"));
        }
        let s = &self.text[self.pos..self.pos + 4];
        self.pos += 4;
        u16::from_str_radix(s, 16).map_err(|_| QBankImportError::InvalidJson("syntax"))
    }
}

/// Serializes `StrictJsonValue` into compact canonical UTF-8 JSON with keys ordered by
/// Unicode scalar value, matching GMHS v1 `canonicalImportJson` byte-for-byte.
pub fn canonical_import_json(value: &StrictJsonValue) -> Result<String, QBankImportError> {
    let mut out = String::new();
    write_canonical_value(value, &mut out)?;
    Ok(out)
}

pub(crate) fn canonical_object_json(
    map: &BTreeMap<String, StrictJsonValue>,
) -> Result<String, QBankImportError> {
    let mut out = String::new();
    write_canonical_object(map, &mut out)?;
    Ok(out)
}

pub(crate) fn digest_canonical_object(
    map: &BTreeMap<String, StrictJsonValue>,
) -> Result<String, QBankImportError> {
    Ok(sha256_import_text(&canonical_object_json(map)?))
}

fn write_canonical_value(
    value: &StrictJsonValue,
    out: &mut String,
) -> Result<(), QBankImportError> {
    match value {
        StrictJsonValue::Null => out.push_str("null"),
        StrictJsonValue::Bool(true) => out.push_str("true"),
        StrictJsonValue::Bool(false) => out.push_str("false"),
        StrictJsonValue::Int(n) => {
            let _ = write!(out, "{n}");
        }
        StrictJsonValue::String(s) => write_json_string(s, out),
        StrictJsonValue::Array(items) => {
            out.push('[');
            for (idx, item) in items.iter().enumerate() {
                if idx > 0 {
                    out.push(',');
                }
                write_canonical_value(item, out)?;
            }
            out.push(']');
        }
        StrictJsonValue::Object(map) => write_canonical_object(map, out)?,
    }
    Ok(())
}

fn write_canonical_object(
    map: &BTreeMap<String, StrictJsonValue>,
    out: &mut String,
) -> Result<(), QBankImportError> {
    out.push('{');
    for (idx, (key, value)) in map.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        write_json_string(key, out);
        out.push(':');
        write_canonical_value(value, out)?;
    }
    out.push('}');
    Ok(())
}

fn write_json_string(s: &str, out: &mut String) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{0008}' => out.push_str("\\b"),
            '\u{000C}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_duplicate_keys_floats_bom_surrogates_depth_and_node_budget() {
        assert!(matches!(
            parse_strict_json_object(r#"{"a":1,"a":2}"#, DEFAULT_MAX_JSON_NODES),
            Err(QBankImportError::InvalidJson("duplicate_key"))
        ));
        assert!(matches!(
            parse_strict_json_object(r#"{"x":1.5}"#, DEFAULT_MAX_JSON_NODES),
            Err(QBankImportError::InvalidJson("non_integer_number"))
        ));
        assert!(matches!(
            parse_strict_json_object(r#"{"x":1e2}"#, DEFAULT_MAX_JSON_NODES),
            Err(QBankImportError::InvalidJson("non_integer_number"))
        ));
        assert!(matches!(
            parse_strict_json_object("\u{FEFF}{\"a\":1}", DEFAULT_MAX_JSON_NODES),
            Err(QBankImportError::InvalidJson("utf8_bom"))
        ));
        assert!(matches!(
            parse_strict_json_object(r#"{"a":"\uD800"}"#, DEFAULT_MAX_JSON_NODES),
            Err(QBankImportError::InvalidJson("invalid_unicode"))
        ));
        assert!(matches!(
            parse_strict_json_object(r#"{"a":"\uD800\u0041"}"#, DEFAULT_MAX_JSON_NODES),
            Err(QBankImportError::InvalidJson("invalid_unicode"))
        ));
        assert!(matches!(
            parse_strict_json_object(r#"{"a":1}"#, 2),
            Err(QBankImportError::InvalidJson("node_limit"))
        ));

        let deep = format!("{}{}{}", r#"{"a":"#.repeat(32), "1", "}".repeat(32));
        assert!(matches!(
            parse_strict_json_object(&deep, DEFAULT_MAX_JSON_NODES),
            Err(QBankImportError::InvalidJson("depth_limit"))
        ));

        let ok = parse_strict_json_object(
            r#"{"z":true,"a":"Mô hình, e\u0301, \uD83D\uDFE6","m":-42}"#,
            DEFAULT_MAX_JSON_NODES,
        )
        .unwrap();
        let canonical = canonical_import_json(&StrictJsonValue::Object(ok)).unwrap();
        assert_eq!(canonical, r#"{"a":"Mô hình, é, 🟦","m":-42,"z":true}"#);
    }
}
