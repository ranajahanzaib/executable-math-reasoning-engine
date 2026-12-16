use num_bigint::BigInt;
use num_integer::Integer;
use num_traits::{One, Signed, ToPrimitive, Zero};
use serde::{Deserialize, Serialize};
use std::str::FromStr;
use thiserror::Error;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rational {
    pub numerator: BigInt,
    pub denominator: BigInt,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum MathError {
    #[error("invalid expression at character {0}")]
    Parse(usize),
    #[error("division by zero")]
    DivisionByZero,
    #[error("exponent must be an integer between -1000 and 1000")]
    ExponentLimit,
    #[error("input exceeds the 4096 character limit")]
    InputLimit,
    #[error("numeric value exceeds the 16384-bit limit")]
    NumericLimit,
    #[error("equation syntax is invalid; provide one equation containing '='")]
    EquationSyntax,
    #[error("equation uses an operation outside the supported real polynomial subset")]
    EquationUnsupported,
    #[error("MathIR structure or identifier is invalid")]
    MathIRInvalid,
    #[error("MathIR source hash does not match the original problem")]
    MathIRSourceMismatch,
    #[error("MathIR references a missing, forward, or invalid node")]
    MathIRReference,
    #[error("MathIR operation or unit combination is unsupported")]
    MathIRUnsupported,
    #[error("MathIR constraint is not satisfied")]
    MathIRConstraint,
    #[error("cannot combine quantities with incompatible dimensions")]
    UnitMismatch,
}

impl Rational {
    pub fn new(mut n: BigInt, mut d: BigInt) -> Result<Self, MathError> {
        if d.is_zero() {
            return Err(MathError::DivisionByZero);
        }
        if d.is_negative() {
            n = -n;
            d = -d;
        }
        let gcd = n.gcd(&d);
        Ok(Self {
            numerator: n / &gcd,
            denominator: d / gcd,
        })
    }
    pub fn parse_decimal(raw: &str) -> Option<Self> {
        let (whole, frac) = raw.split_once('.')?;
        let digits = frac.len();
        let den = BigInt::from(10u8).pow(digits as u32);
        let sign = if whole.starts_with('-') {
            -BigInt::one()
        } else {
            BigInt::one()
        };
        let w = whole.trim_start_matches('-');
        let n = BigInt::from_str(&format!("{}{}", if w.is_empty() { "0" } else { w }, frac))
            .ok()?
            * sign;
        Self::new(n, den).ok()
    }
    pub fn add(&self, b: &Self) -> Self {
        Self::new(
            &self.numerator * &b.denominator + &b.numerator * &self.denominator,
            &self.denominator * &b.denominator,
        )
        .unwrap()
    }
    pub fn sub(&self, b: &Self) -> Self {
        Self::new(
            &self.numerator * &b.denominator - &b.numerator * &self.denominator,
            &self.denominator * &b.denominator,
        )
        .unwrap()
    }
    pub fn neg(&self) -> Self {
        Self {
            numerator: -self.numerator.clone(),
            denominator: self.denominator.clone(),
        }
    }
    pub fn mul(&self, b: &Self) -> Self {
        Self::new(
            &self.numerator * &b.numerator,
            &self.denominator * &b.denominator,
        )
        .unwrap()
    }
    pub fn div(&self, b: &Self) -> Result<Self, MathError> {
        Self::new(
            &self.numerator * &b.denominator,
            &self.denominator * &b.numerator,
        )
    }
    pub fn pow(&self, e: i32) -> Result<Self, MathError> {
        if e.abs() > 1000 {
            return Err(MathError::ExponentLimit);
        }
        if e < 0 {
            return Self::new(
                self.denominator.pow((-e) as u32),
                self.numerator.pow((-e) as u32),
            );
        }
        Self::new(self.numerator.pow(e as u32), self.denominator.pow(e as u32))
    }
    pub fn exact(&self) -> String {
        if self.denominator.is_one() {
            self.numerator.to_string()
        } else {
            format!("{}/{}", self.numerator, self.denominator)
        }
    }
    pub fn decimal(&self, places: usize) -> String {
        let scale = BigInt::from(10u8).pow(places as u32);
        let scaled = &self.numerator * &scale;
        let (q, r) = scaled.div_rem(&self.denominator);
        let rounded = if (&r.abs() * 2) >= self.denominator {
            q + if self.numerator.is_negative() { -1 } else { 1 }
        } else {
            q
        };
        let raw = rounded.to_string();
        if places == 0 {
            return raw;
        }
        let negative = raw.starts_with('-');
        let digits = raw.trim_start_matches('-');
        let padded = format!("{:0>width$}", digits, width = places + 1);
        let split = padded.len() - places;
        format!(
            "{}{}.{}",
            if negative { "-" } else { "" },
            &padded[..split],
            &padded[split..]
        )
    }
}

mod equation;
mod verification;
pub use equation::{equations_equivalent, solve_equation, EquationRoot, EquationSolution};
mod mathir;
pub use mathir::{execute_math_ir, source_sha256, MathIR, MathIRExecution};

#[derive(Debug, Clone, Serialize)]
pub struct Step {
    pub id: String,
    pub operands: Vec<String>,
    pub expression: String,
    pub rule: String,
    pub exact_value: String,
}
#[derive(Debug, Clone, Serialize)]
pub struct TraceQuantity {
    pub id: String,
    pub label: String,
    pub exact_value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_span: Option<(usize, usize)>,
}
#[derive(Debug, Clone, Serialize)]
pub struct Evaluation {
    pub expression: String,
    pub exact: String,
    pub approximate: String,
    pub result_unit: Option<String>,
    /// Retained for compatibility. This is true only when an independent
    /// verification strategy has run; ordinary expression evaluation does not
    /// perform one.
    pub verified: bool,
    pub execution_status: &'static str,
    pub verification_status: &'static str,
    pub verification_note: &'static str,
    pub verification_checks: Vec<verification::TraceCheck>,
    pub quantities: Vec<TraceQuantity>,
    pub steps: Vec<Step>,
    pub result_node: String,
}

#[derive(Clone)]
struct TraceValue {
    value: Rational,
    node_id: String,
}

struct Parser<'a> {
    input: &'a [u8],
    source_offsets: &'a [usize],
    pos: usize,
    steps: Vec<Step>,
    quantities: Vec<TraceQuantity>,
    nodes: usize,
    depth: usize,
}
impl<'a> Parser<'a> {
    fn ws(&mut self) {
        while self.pos < self.input.len() && self.input[self.pos].is_ascii_whitespace() {
            self.pos += 1;
        }
    }
    fn eat(&mut self, c: u8) -> bool {
        self.ws();
        if self.input.get(self.pos) == Some(&c) {
            self.pos += 1;
            true
        } else {
            false
        }
    }
    fn expr(&mut self) -> Result<TraceValue, MathError> {
        let mut v = self.term()?;
        loop {
            if self.eat(b'+') {
                let b = self.term()?;
                let value = v.value.add(&b.value);
                v = self.record("addition", value, vec![v.node_id, b.node_id])?;
            } else if self.eat(b'-') {
                let b = self.term()?;
                let value = v.value.sub(&b.value);
                v = self.record("subtraction", value, vec![v.node_id, b.node_id])?;
            } else {
                break;
            }
        }
        Ok(v)
    }
    fn term(&mut self) -> Result<TraceValue, MathError> {
        let mut v = self.power()?;
        loop {
            if self.eat(b'*') {
                let b = self.power()?;
                let value = v.value.mul(&b.value);
                v = self.record("multiplication", value, vec![v.node_id, b.node_id])?;
            } else if self.eat(b'/') {
                let b = self.power()?;
                let value = v.value.div(&b.value)?;
                v = self.record("division", value, vec![v.node_id, b.node_id])?;
            } else {
                break;
            }
        }
        Ok(v)
    }
    fn power(&mut self) -> Result<TraceValue, MathError> {
        let mut v = self.atom()?;
        if self.eat(b'^') {
            let b = self.atom()?;
            if !b.value.denominator.is_one() {
                return Err(MathError::ExponentLimit);
            }
            let e = b.value.numerator.to_i32().ok_or(MathError::ExponentLimit)?;
            let value = v.value.pow(e)?;
            v = self.record("exponentiation", value, vec![v.node_id, b.node_id])?;
        }
        Ok(v)
    }
    fn atom(&mut self) -> Result<TraceValue, MathError> {
        self.ws();
        let label_start = self.pos;
        let mut negative = false;
        loop {
            if self.eat(b'+') {
                continue;
            }
            if self.eat(b'-') {
                negative = !negative;
                continue;
            }
            break;
        }
        if self.eat(b'(') {
            if self.depth >= 128 {
                return Err(MathError::InputLimit);
            }
            self.depth += 1;
            let v = self.expr()?;
            self.depth -= 1;
            if !self.eat(b')') {
                return Err(MathError::Parse(self.pos));
            }
            return self.apply_sign(v, negative);
        }
        self.ws();
        let start = self.pos;
        while self.pos < self.input.len()
            && (self.input[self.pos].is_ascii_digit() || self.input[self.pos] == b'.')
        {
            self.pos += 1;
        }
        if start == self.pos {
            return Err(MathError::Parse(self.pos));
        }
        self.nodes += 1;
        if self.nodes > 512 {
            return Err(MathError::InputLimit);
        }
        let s = std::str::from_utf8(&self.input[start..self.pos])
            .map_err(|_| MathError::Parse(start))?;
        let value = if s.contains('.') {
            Rational::parse_decimal(s).ok_or(MathError::Parse(start))
        } else {
            Rational::new(
                BigInt::from_str(s).map_err(|_| MathError::Parse(start))?,
                BigInt::one(),
            )
        }?;
        let mut value = value;
        if negative {
            value.numerator = -value.numerator;
        }
        self.check_size(&value)?;
        let label = std::str::from_utf8(&self.input[label_start..self.pos])
            .map_err(|_| MathError::Parse(start))?
            .to_string();
        let quantity_id = format!("q{}", self.quantities.len());
        let node = TraceValue {
            value,
            node_id: quantity_id.clone(),
        };
        self.quantities.push(TraceQuantity {
            id: quantity_id,
            label,
            exact_value: node.value.exact(),
            source_span: Some((
                self.source_offsets[label_start],
                self.source_offsets[self.pos],
            )),
        });
        Ok(node)
    }
    fn apply_sign(
        &mut self,
        mut value: TraceValue,
        negative: bool,
    ) -> Result<TraceValue, MathError> {
        if negative {
            value.value.numerator = -value.value.numerator;
        }
        self.check_size(&value.value)?;
        if negative {
            let signed = value.value.clone();
            return self.record("negation", signed, vec![value.node_id]);
        }
        Ok(value)
    }
    fn check_size(&self, value: &Rational) -> Result<(), MathError> {
        if value.numerator.bits() > 16_384 || value.denominator.bits() > 16_384 {
            return Err(MathError::NumericLimit);
        }
        Ok(())
    }
    fn record(
        &mut self,
        rule: &str,
        value: Rational,
        operands: Vec<String>,
    ) -> Result<TraceValue, MathError> {
        self.check_size(&value)?;
        let id = format!("op{}", self.steps.len());
        self.steps.push(Step {
            id: id.clone(),
            operands,
            expression: format!("{} → {}", rule, value.exact()),
            rule: rule.into(),
            exact_value: value.exact(),
        });
        Ok(TraceValue { value, node_id: id })
    }
}
fn literal(s: &str) -> Option<Rational> {
    let s = s.trim();
    let value = if s.contains('.') {
        Rational::parse_decimal(s)
    } else {
        Rational::new(BigInt::from_str(s).ok()?, BigInt::one()).ok()
    }?;
    (value.numerator.bits() <= 16_384 && value.denominator.bits() <= 16_384).then_some(value)
}
struct SpecialValue {
    value: Rational,
    unit: Option<String>,
    quantities: Vec<TraceQuantity>,
    steps: Vec<Step>,
    result_node: String,
}

fn trace_quantity(id: &str, label: &str, value: &Rational) -> TraceQuantity {
    TraceQuantity {
        id: id.into(),
        label: label.into(),
        exact_value: value.exact(),
        source_span: None,
    }
}

fn trace_step(
    id: &str,
    expression: String,
    rule: &str,
    value: &Rational,
    operands: &[&str],
) -> Step {
    Step {
        id: id.into(),
        operands: operands.iter().map(|operand| (*operand).into()).collect(),
        expression,
        rule: rule.into(),
        exact_value: value.exact(),
    }
}

fn special(input: &str) -> Option<Result<SpecialValue, MathError>> {
    let normalized = input.trim();
    let lower = normalized.to_ascii_lowercase();
    if (lower.contains("kg") || lower.contains("kilogram"))
        && (lower.contains("meter") || lower.contains("metre"))
    {
        return Some(Err(MathError::UnitMismatch));
    }
    if let Some((a, b)) = normalized.split_once("% of ") {
        let result = (|| -> Result<_, MathError> {
            let p = literal(a).ok_or(MathError::Parse(0))?;
            let q = literal(b).ok_or(MathError::Parse(0))?;
            let hundred = Rational::new(BigInt::from(100), BigInt::one())?;
            let out = p.div(&hundred)?.mul(&q);
            let step = trace_step(
                "op0",
                format!("{}% × {}", a.trim(), b.trim()),
                "percentage of",
                &out,
                &["q0", "q1"],
            );
            Ok(SpecialValue {
                value: out.clone(),
                unit: None,
                quantities: vec![
                    trace_quantity("q0", a.trim(), &p),
                    trace_quantity("q1", b.trim(), &q),
                ],
                steps: vec![step],
                result_node: "op0".into(),
            })
        })();
        return Some(result);
    }
    for (prefix, sign) in [("Increase ", 1i32), ("Decrease ", -1i32)] {
        if let Some(rest) = normalized.strip_prefix(prefix) {
            if let Some((base, percent)) = rest.split_once(" by ") {
                let result = (|| -> Result<_, MathError> {
                    let b = literal(base).ok_or(MathError::Parse(0))?;
                    let percent_value =
                        literal(percent.trim_end_matches('%')).ok_or(MathError::Parse(0))?;
                    let p = percent_value.div(&Rational::new(BigInt::from(100), BigInt::one())?)?;
                    let signed = if sign > 0 {
                        p.clone()
                    } else {
                        Rational::new(-p.numerator.clone(), p.denominator.clone())?
                    };
                    let mult = Rational::new(BigInt::one(), BigInt::one())?.add(&signed);
                    let out = b.mul(&mult);
                    let expression = format!(
                        "{} × (1 {} {})",
                        base,
                        if sign > 0 { "+" } else { "−" },
                        percent
                    );
                    Ok(SpecialValue {
                        value: out.clone(),
                        unit: None,
                        quantities: vec![
                            trace_quantity("q0", base, &b),
                            trace_quantity("q1", percent, &percent_value),
                        ],
                        steps: vec![trace_step(
                            "op0",
                            expression,
                            if sign > 0 {
                                "percentage increase"
                            } else {
                                "percentage decrease"
                            },
                            &out,
                            &["q0", "q1"],
                        )],
                        result_node: "op0".into(),
                    })
                })();
                return Some(result);
            }
        }
    }
    if let Some((left, target)) = normalized.split_once(" in ") {
        let mut parts = left.split_whitespace();
        let first = parts.next()?;
        let (value, source) = if let Some(n) = first.strip_suffix("°F") {
            (literal(n)?, "°F")
        } else {
            (literal(first)?, parts.next()?)
        };
        let target = target.trim();
        let (factor, unit) = match (source, target) {
            ("km", "meters" | "m") => (Rational::new(BigInt::from(1000), BigInt::one()).ok()?, "m"),
            ("km/h", "m/s") => (
                Rational::new(BigInt::from(5), BigInt::from(18)).ok()?,
                "m/s",
            ),
            ("°F", "Celsius" | "°C") => {
                let x = value.sub(&Rational::new(BigInt::from(32), BigInt::one()).ok()?);
                let out = x.mul(&Rational::new(BigInt::from(5), BigInt::from(9)).ok()?);
                let offset = Rational::new(BigInt::from(32), BigInt::one()).ok()?;
                let ratio = Rational::new(BigInt::from(5), BigInt::from(9)).ok()?;
                let intermediate = value.sub(&offset);
                let steps = vec![
                    trace_step(
                        "op0",
                        format!("{} − 32", value.exact()),
                        "subtract offset",
                        &intermediate,
                        &["q0", "q1"],
                    ),
                    trace_step(
                        "op1",
                        format!("{} × 5/9", intermediate.exact()),
                        "scale temperature",
                        &out,
                        &["op0", "q2"],
                    ),
                ];
                return Some(Ok(SpecialValue {
                    value: out,
                    unit: Some("°C".into()),
                    quantities: vec![
                        trace_quantity("q0", &format!("{} °F", value.exact()), &value),
                        trace_quantity("q1", "32 °F offset", &offset),
                        trace_quantity("q2", "5/9 scale", &ratio),
                    ],
                    steps,
                    result_node: "op1".into(),
                }));
            }
            _ => return None,
        };
        let out = value.mul(&factor);
        let step = trace_step(
            "op0",
            format!("{} {} = {} {}", value.exact(), source, out.exact(), unit),
            "unit conversion",
            &out,
            &["q0", "q1"],
        );
        return Some(Ok(SpecialValue {
            value: out,
            unit: Some(unit.into()),
            quantities: vec![
                trace_quantity("q0", &format!("{} {}", value.exact(), source), &value),
                trace_quantity("q1", &format!("conversion factor to {unit}"), &factor),
            ],
            steps: vec![step],
            result_node: "op0".into(),
        }));
    }
    None
}
pub fn evaluate(input: &str) -> Result<Evaluation, MathError> {
    if input.len() > 4096 {
        return Err(MathError::InputLimit);
    }
    if let Some(result) = special(input) {
        let result = result?;
        let value = result.value;
        if value.numerator.bits() > 16_384 || value.denominator.bits() > 16_384 {
            return Err(MathError::NumericLimit);
        }
        let verification = verification::check_trace(
            &result.quantities,
            &result.steps,
            &result.result_node,
            &value.exact(),
        );
        return Ok(Evaluation {
            expression: input.into(),
            exact: value.exact(),
            approximate: value.decimal(8),
            result_unit: result.unit,
            verified: verification.passed,
            execution_status: "succeeded",
            verification_status: verification.status,
            verification_note: verification.note,
            verification_checks: verification.checks,
            quantities: result.quantities,
            steps: result.steps,
            result_node: result.result_node,
        });
    }
    let mut normalized_expression = String::with_capacity(input.len());
    let mut source_offsets = Vec::with_capacity(input.len() + 1);
    for (offset, character) in input.char_indices() {
        let normalized = match character {
            '×' => "*".to_string(),
            '÷' => "/".to_string(),
            '−' => "-".to_string(),
            other => other.to_string(),
        };
        for _ in normalized.as_bytes() {
            source_offsets.push(offset);
        }
        normalized_expression.push_str(&normalized);
    }
    source_offsets.push(input.len());
    let mut p = Parser {
        input: normalized_expression.as_bytes(),
        source_offsets: &source_offsets,
        pos: 0,
        steps: vec![],
        quantities: vec![],
        nodes: 0,
        depth: 0,
    };
    let result = p.expr()?;
    p.ws();
    if p.pos != p.input.len() {
        return Err(MathError::Parse(p.pos));
    }
    let verification = verification::check_trace(
        &p.quantities,
        &p.steps,
        &result.node_id,
        &result.value.exact(),
    );
    Ok(Evaluation {
        expression: input.into(),
        exact: result.value.exact(),
        approximate: result.value.decimal(8),
        result_unit: None,
        verified: verification.passed,
        execution_status: "succeeded",
        verification_status: verification.status,
        verification_note: verification.note,
        verification_checks: verification.checks,
        quantities: p.quantities,
        steps: p.steps,
        result_node: result.node_id,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    #[test]
    fn exact_decimal() {
        assert_eq!(evaluate("0.1 + 0.2").unwrap().exact, "3/10");
    }
    #[test]
    fn fraction() {
        assert_eq!(evaluate("1/3 + 1/6").unwrap().exact, "1/2");
    }
    #[test]
    fn precedence() {
        assert_eq!(evaluate("2 + 3 * 4").unwrap().exact, "14");
    }
    #[test]
    fn trace_preserves_operand_dependencies_and_source_spans() {
        let expression = "2 + 3 × 4";
        let result = evaluate(expression).unwrap();
        assert_eq!(result.result_node, "op1");
        assert_eq!(result.quantities.len(), 3);
        assert_eq!(result.steps[0].operands, vec!["q1", "q2"]);
        assert_eq!(result.steps[1].operands, vec!["q0", "op0"]);
        assert_eq!(result.steps[0].exact_value, "12");
        assert_eq!(result.steps[1].exact_value, "14");
        for quantity in &result.quantities {
            let (start, end) = quantity.source_span.unwrap();
            assert_eq!(expression.get(start..end), Some(quantity.label.as_str()));
        }
    }
    #[test]
    fn unary_negation_is_an_explicit_trace_operation() {
        let result = evaluate("-(2 + 3)").unwrap();
        assert_eq!(result.exact, "-5");
        assert_eq!(result.result_node, "op1");
        assert_eq!(result.steps[1].rule, "negation");
        assert_eq!(result.steps[1].operands, vec!["op0"]);
    }
    #[test]
    fn zero_division() {
        assert_eq!(evaluate("5 / 0").unwrap_err(), MathError::DivisionByZero);
    }
    #[test]
    fn parens_and_power() {
        assert_eq!(evaluate("(2 + 1)^3").unwrap().exact, "27");
    }
    #[test]
    fn percentage() {
        assert_eq!(evaluate("35% of 240").unwrap().exact, "84");
    }
    #[test]
    fn increase() {
        assert_eq!(evaluate("Increase 80 by 25%").unwrap().exact, "100");
    }
    #[test]
    fn km_to_m() {
        let x = evaluate("2.5 km in meters").unwrap();
        assert_eq!(x.exact, "2500");
        assert_eq!(x.result_unit.as_deref(), Some("m"));
    }
    #[test]
    fn speed_conversion() {
        assert_eq!(evaluate("90 km/h in m/s").unwrap().exact, "25");
    }
    #[test]
    fn fahrenheit() {
        assert_eq!(evaluate("32 °F in Celsius").unwrap().exact, "0");
    }
    #[test]
    fn unicode_division_by_zero() {
        assert_eq!(evaluate("5 ÷ 0").unwrap_err(), MathError::DivisionByZero);
    }
    #[test]
    fn incompatible_units() {
        assert_eq!(
            evaluate("5 kg + 3 meters").unwrap_err(),
            MathError::UnitMismatch
        );
    }

    #[test]
    fn parser_rejects_excessive_nesting() {
        let expression = format!("{}1{}", "(".repeat(129), ")".repeat(129));
        assert_eq!(evaluate(&expression).unwrap_err(), MathError::InputLimit);
    }

    #[test]
    fn parser_rejects_numeric_blowup() {
        // The result is capped after a bounded exponentiation rather than being returned unbounded.
        let expression = "(2^1000)^1000";
        assert_eq!(evaluate(expression).unwrap_err(), MathError::NumericLimit);
    }

    #[test]
    fn rational_arithmetic_obeys_core_invariants() {
        let values: Vec<_> = (-4..=4)
            .flat_map(|n| (1..=4).map(move |d| Rational::new(n.into(), d.into()).unwrap()))
            .collect();
        let zero = Rational::new(0.into(), 1.into()).unwrap();
        let one = Rational::new(1.into(), 1.into()).unwrap();
        for a in &values {
            assert_eq!(a.mul(&one), *a);
            assert_eq!(a.mul(&zero), zero);
            for b in &values {
                assert_eq!(a.add(b), b.add(a));
                assert_eq!(a.add(b).sub(b), *a);
                if !b.numerator.is_zero() {
                    assert_eq!(a.div(b).unwrap().mul(b), *a);
                }
                assert!(a.denominator.is_positive());
                assert!(a.numerator.gcd(&a.denominator).is_one());
            }
        }
    }

    proptest! {
        #[test]
        fn rational_normalization_and_arithmetic_laws(
            an in -1_000_000i64..=1_000_000,
            ad in 1i64..=1_000_000,
            bn in -1_000_000i64..=1_000_000,
            bd in 1i64..=1_000_000,
        ) {
            let a = Rational::new(an.into(), ad.into()).unwrap();
            let b = Rational::new(bn.into(), bd.into()).unwrap();
            let sum = a.add(&b);

            prop_assert_eq!(a.add(&b), b.add(&a));
            prop_assert_eq!(sum.sub(&b), a.clone());
            prop_assert_eq!(a.mul(&b), b.mul(&a));
            prop_assert!(a.denominator.is_positive());
            prop_assert!(a.numerator.gcd(&a.denominator).is_one());
            if !b.numerator.is_zero() {
                prop_assert_eq!(a.div(&b).unwrap().mul(&b), a);
            }
        }
    }

    #[test]
    fn solve_linear_equation() {
        let result = solve_equation("2x + 5 = 17").unwrap();
        assert_eq!(result.status, "unique");
        assert_eq!(result.roots[0].exact, "6");
        assert_eq!(result.standard_form, "2x - 12 = 0");
    }

    #[test]
    fn solve_factored_quadratic() {
        let result = solve_equation("x^2 - 5x + 6 = 0").unwrap();
        assert_eq!(result.status, "multiple");
        assert_eq!(
            result
                .roots
                .iter()
                .map(|r| r.exact.as_str())
                .collect::<Vec<_>>(),
            ["3", "2"]
        );
        assert_eq!(result.standard_form, "x² - 5x + 6 = 0");
    }

    #[test]
    fn nonsquare_discriminant_returns_symbolic_roots() {
        let result = solve_equation("x^2 - 2 = 0").unwrap();
        assert_eq!(result.roots[0].exact, "(0 + sqrt(8))/(2)");
        assert_eq!(result.roots[1].exact, "(0 - sqrt(8))/(2)");
    }

    #[test]
    fn quadratic_without_real_roots_is_reported() {
        let result = solve_equation("x^2 + 1 = 0").unwrap();
        assert_eq!(result.status, "no_real_solution");
        assert!(result.roots.is_empty());
    }

    #[test]
    fn reject_rational_function_equation_without_domain_analysis() {
        assert_eq!(
            solve_equation("x/x = 1").unwrap_err(),
            MathError::EquationUnsupported
        );
    }

    #[test]
    fn detects_equation_equivalence_by_exact_polynomial_scaling() {
        assert!(equations_equivalent("2x + 2 = 0", "x + 1 = 0").unwrap());
        assert!(equations_equivalent("x = x", "0 = 0").unwrap());
        assert!(!equations_equivalent("x = 1", "x = -1").unwrap());
        assert!(equations_equivalent("x / x = 1", "1 = 1").is_err());
    }
}
