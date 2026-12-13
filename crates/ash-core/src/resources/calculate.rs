use super::*;

// Reduced fractions keep decimal input and intermediate unit conversions exact.
#[derive(Clone, Copy, PartialEq, Eq)]
struct Number(i128, i128);
fn mul(a: i128, b: i128) -> Result<i128> {
    a.checked_mul(b).ok_or("overflow".into())
}
impl Number {
    fn new(n: i128, d: i128) -> Result<Self> {
        if d == 0 {
            return Err("division_by_zero".into());
        }
        if n == i128::MIN || d == i128::MIN {
            return Err("overflow".into());
        }
        let (mut a, mut b) = (n.abs(), d.abs());
        while b != 0 {
            (a, b) = (b, a % b)
        }
        Ok(Self(n / a * d.signum(), d.abs() / a))
    }
    fn parse(raw: &str) -> Result<Self> {
        let s = raw.replace(',', ".");
        let (a, b) = s
            .strip_prefix('-')
            .unwrap_or(&s)
            .split_once('.')
            .unwrap_or((s.trim_start_matches('-'), ""));
        if raw.len() > 30
            || raw.starts_with("--")
            || a.is_empty()
            || s.ends_with('.')
            || !a.bytes().chain(b.bytes()).all(|c| c.is_ascii_digit())
        {
            return Err("invalid_number".into());
        }
        Self::new(
            format!("{a}{b}").parse::<i128>()? * if raw.starts_with('-') { -1 } else { 1 },
            10_i128.pow(b.len() as u32),
        )
    }
    fn op(self, op: &str, y: Self) -> Result<Self> {
        let Self(n, d) = self;
        let Self(m, e) = y;
        match op {
            "+" | "-" => Self::new(
                mul(n, e)?
                    .checked_add(mul(if op == "+" { m } else { -m }, d)?)
                    .ok_or("overflow")?,
                mul(d, e)?,
            ),
            "*" => Self::new(mul(n, m)?, mul(d, e)?),
            "/" => Self::new(mul(n, e)?, mul(d, m)?),
            _ => Err("unsupported_op".into()),
        }
    }
    fn show(self, digits: u8) -> Result<String> {
        let scale = 10_i128.pow(digits.into());
        let n = mul(self.0.abs(), scale)?;
        let v = n / self.1 + i128::from(n % self.1 >= self.1 / 2 + self.1 % 2);
        let mut s = format!(
            "{}{}",
            if self.0 < 0 && v > 0 { "-" } else { "" },
            v / scale
        );
        if digits > 0 {
            s.push_str(&format!(".{:0width$}", v % scale, width = digits as usize))
        }
        Ok(s)
    }
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub(super) struct Formula {
    version: u8,
    vars: Vec<Variable>,
    expr: Value,
    unit: String,
    digits: u8,
    examples: Vec<Example>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Variable {
    id: String,
    label: String,
    unit: String,
    min: String,
    max: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Example {
    inputs: Value,
    expected: String,
}

type Dimension = [i16; 4];
fn unit(u: &str) -> Result<(Dimension, Number)> {
    let (dim, scale) = match u {
        "1" | "điểm" => ([0, 0, 0, 0], 1),
        "cm" => ([1, 0, 0, 0], 1),
        "kg" => ([0, 1, 0, 0], 1_000_000_000),
        "mg" => ([0, 1, 0, 0], 1000),
        "µg" => ([0, 1, 0, 0], 1),
        "mL" => ([0, 0, 1, 0], 1),
        "phút" => ([0, 0, 0, 1], 1),
        "giờ" => ([0, 0, 0, 1], 60),
        _ => return Err("invalid_unit".into()),
    };
    Ok((dim, Number(scale, 1)))
}
// Choices come from the hash-pinned pack, never from the IPC request.
pub(super) fn check_choices(choices: &Value, inputs: &Value) -> Result<()> {
    if choices.is_null() {
        return Ok(());
    }
    for (id, options) in choices.as_object().ok_or("invalid_choices")? {
        let raw = field(&inputs[id], "value").map_err(|_| format!("missing_field: {id}"))?;
        let selected = Number::parse(raw).map_err(|_| format!("invalid_number: {id}"))?;
        let mut allowed = false;
        for option in options.as_array().ok_or("invalid_choices")? {
            field(option, "label")?;
            allowed |= selected == Number::parse(field(option, "value")?)?;
        }
        if !allowed {
            return Err(format!("invalid_choice: {id}").into());
        }
    }
    Ok(())
}

struct Eval<'a> {
    vars: HashMap<&'a str, (Number, Dimension)>,
    steps: Vec<String>,
    count: usize,
    used: HashSet<String>,
    score: bool,
}
impl Eval<'_> {
    fn expr(&mut self, v: &Value, depth: u8) -> Result<(Number, Dimension, String)> {
        self.count += 1;
        if self.count > 64 || depth > 12 {
            return Err("expression_limit".into());
        }
        let op = field(v, "op")?;
        if op == "var" {
            let id = field(v, "id")?;
            if !self.used.insert(id.into()) && self.score {
                return Err("invalid_score".into());
            }
            let (n, d) = *self.vars.get(id).ok_or("unknown_variable")?;
            return Ok((n, d, id.into()));
        }
        if self.score && op != "+" {
            return Err("invalid_score".into());
        }
        if op == "const" {
            let u = field(v, "unit")?;
            let (d, m) = unit(u)?;
            let s = field(v, "value")?;
            return Ok((Number::parse(s)?.op("*", m)?, d, format!("{s} {u}")));
        }
        if !matches!(op, "+" | "-" | "*" | "/") {
            return Err("unsupported_op".into());
        }
        let (x, mut d, l) = self.expr(&v["left"], depth + 1)?;
        let (y, e, r) = self.expr(&v["right"], depth + 1)?;
        match op {
            "+" | "-" if d != e => return Err("invalid_unit".into()),
            "*" | "/" => {
                for (a, b) in d.iter_mut().zip(e) {
                    *a += if op == "*" { b } else { -b }
                }
            }
            _ => {}
        }
        let text = format!("({l} {op} {r})");
        self.steps.push(text.clone());
        Ok((x.op(op, y)?, d, text))
    }
}
impl Formula {
    pub(super) fn validate(&self, score: bool) -> Result<()> {
        if self.version != 1
            || self.vars.is_empty()
            || self.vars.len() > 16
            || self.digits > 8
            || self.examples.len() < 2
            || self.examples.len() > 32
            || self.examples[0].inputs == self.examples[1].inputs
        {
            return Err("invalid_examples".into());
        }
        if score && (self.unit != "điểm" || self.digits != 0) {
            return Err("invalid_score".into());
        }
        for (i, ex) in self.examples.iter().enumerate() {
            let v = self.calculate(&ex.inputs, score)?;
            if Number::parse(field(&v, "value")?)? != Number::parse(&ex.expected)? {
                return Err(format!("wrong_example: {}", i + 1).into());
            }
        }
        Ok(())
    }
    pub(super) fn calculate(&self, inputs: &Value, score: bool) -> Result<Value> {
        let mut ctx = Eval {
            vars: HashMap::new(),
            steps: vec![],
            count: 0,
            used: HashSet::new(),
            score,
        };
        for var in &self.vars {
            let id = &var.id;
            let inp = &inputs[id];
            let s = field(inp, "value").map_err(|_| format!("missing_field: {id}"))?;
            if inp["unit"] != var.unit {
                return Err(format!("invalid_unit: {id}").into());
            }
            let n = Number::parse(s).map_err(|_| format!("invalid_number: {id}"))?;
            if n.op("-", Number::parse(&var.min)?)?.0 < 0
                || n.op("-", Number::parse(&var.max)?)?.0 > 0
            {
                return Err(format!("out_of_range: {id}").into());
            }
            if score && (!matches!(s, "0" | "1") || var.unit != "điểm") {
                return Err("invalid_score".into());
            }
            let (d, m) = unit(&var.unit)?;
            if id.is_empty()
                || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
                || var.label.trim().is_empty()
                || ctx.vars.insert(id, (n.op("*", m)?, d)).is_some()
            {
                return Err("invalid_variable".into());
            }
            ctx.steps.push(format!("{} = {} {}", id, s, var.unit));
        }
        let (n, d, text) = ctx.expr(&self.expr, 1)?;
        if ctx.used.len() != self.vars.len() {
            return Err("invalid_variable".into());
        }
        let (target, m) = unit(&self.unit)?;
        if target != d {
            return Err("invalid_unit".into());
        }
        let value = n.op("/", m)?.show(self.digits)?;
        ctx.steps.push(format!("{text} = {value} {}", self.unit));
        Ok(json!({"value":value,"unit":self.unit,"steps":ctx.steps}))
    }
}
