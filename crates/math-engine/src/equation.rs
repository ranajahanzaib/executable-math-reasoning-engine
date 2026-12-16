use crate::{MathError, Rational};
use num_bigint::BigInt;
use num_traits::{One, Signed, ToPrimitive, Zero};
use serde::Serialize;
use std::str::FromStr;

const MAX_DEGREE: usize = 2;
const MAX_NODES: usize = 512;
const MAX_DEPTH: usize = 128;
const MAX_BITS: u64 = 16_384;

#[derive(Clone)]
struct Polynomial([Rational; MAX_DEGREE + 1]);

impl Polynomial {
    fn zero() -> Self {
        Self(std::array::from_fn(|_| rational_zero()))
    }

    fn constant(value: Rational) -> Self {
        let mut out = Self::zero();
        out.0[0] = value;
        out
    }

    fn variable() -> Self {
        let mut out = Self::zero();
        out.0[1] = rational_one();
        out
    }

    fn degree(&self) -> Option<usize> {
        (0..=MAX_DEGREE)
            .rev()
            .find(|&i| !self.0[i].numerator.is_zero())
    }

    fn is_constant(&self) -> bool {
        self.0[1].numerator.is_zero() && self.0[2].numerator.is_zero()
    }

    fn add(&self, rhs: &Self) -> Result<Self, MathError> {
        let mut out = Self::zero();
        for i in 0..=MAX_DEGREE {
            out.0[i] = checked(self.0[i].add(&rhs.0[i]))?;
        }
        Ok(out)
    }

    fn sub(&self, rhs: &Self) -> Result<Self, MathError> {
        let mut out = Self::zero();
        for i in 0..=MAX_DEGREE {
            out.0[i] = checked(self.0[i].sub(&rhs.0[i]))?;
        }
        Ok(out)
    }

    fn mul(&self, rhs: &Self) -> Result<Self, MathError> {
        let mut out = Self::zero();
        for i in 0..=MAX_DEGREE {
            for j in 0..=MAX_DEGREE {
                if !self.0[i].numerator.is_zero() && !rhs.0[j].numerator.is_zero() {
                    if i + j > MAX_DEGREE {
                        return Err(MathError::EquationUnsupported);
                    }
                    out.0[i + j] = checked(out.0[i + j].add(&self.0[i].mul(&rhs.0[j])))?;
                }
            }
        }
        Ok(out)
    }

    fn div_constant(&self, rhs: &Self) -> Result<Self, MathError> {
        if !rhs.is_constant() || rhs.0[0].numerator.is_zero() {
            return Err(MathError::EquationUnsupported);
        }
        let mut out = Self::zero();
        for i in 0..=MAX_DEGREE {
            out.0[i] = checked(self.0[i].div(&rhs.0[0])?)?;
        }
        Ok(out)
    }

    fn pow(&self, exponent: u32) -> Result<Self, MathError> {
        match exponent {
            0 => Ok(Self::constant(rational_one())),
            1 => Ok(self.clone()),
            2 => self.mul(self),
            _ => Err(MathError::EquationUnsupported),
        }
    }
}

struct EquationParser<'a> {
    input: &'a [u8],
    pos: usize,
    nodes: usize,
    depth: usize,
}

impl EquationParser<'_> {
    fn whitespace(&mut self) {
        while self
            .input
            .get(self.pos)
            .is_some_and(u8::is_ascii_whitespace)
        {
            self.pos += 1;
        }
    }

    fn eat(&mut self, byte: u8) -> bool {
        self.whitespace();
        if self.input.get(self.pos) == Some(&byte) {
            self.pos += 1;
            true
        } else {
            false
        }
    }

    fn expression(&mut self) -> Result<Polynomial, MathError> {
        let mut value = self.term()?;
        loop {
            if self.eat(b'+') {
                value = value.add(&self.term()?)?;
            } else if self.eat(b'-') {
                value = value.sub(&self.term()?)?;
            } else {
                return Ok(value);
            }
        }
    }

    fn term(&mut self) -> Result<Polynomial, MathError> {
        let mut value = self.power()?;
        loop {
            if self.eat(b'*') {
                value = value.mul(&self.power()?)?;
            } else if self.eat(b'/') {
                value = value.div_constant(&self.power()?)?;
            } else {
                self.whitespace();
                if self.next_atom() {
                    value = value.mul(&self.power()?)?;
                } else {
                    return Ok(value);
                }
            }
        }
    }

    fn power(&mut self) -> Result<Polynomial, MathError> {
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
        let mut value = self.atom()?;
        if self.eat(b'^') {
            let sign = if self.eat(b'-') { -1i32 } else { 1i32 };
            self.whitespace();
            let start = self.pos;
            while self.input.get(self.pos).is_some_and(u8::is_ascii_digit) {
                self.pos += 1;
            }
            if start == self.pos {
                return Err(MathError::Parse(self.pos));
            }
            let exponent: u32 = std::str::from_utf8(&self.input[start..self.pos])
                .map_err(|_| MathError::Parse(start))?
                .parse()
                .map_err(|_| MathError::ExponentLimit)?;
            if sign < 0 || exponent > 2 {
                return Err(MathError::EquationUnsupported);
            }
            value = value.pow(exponent)?;
        }
        if negative {
            let minus_one = Polynomial::constant(Rational::new((-1).into(), 1.into())?);
            value = value.mul(&minus_one)?;
        }
        Ok(value)
    }

    fn atom(&mut self) -> Result<Polynomial, MathError> {
        if self.eat(b'(') {
            if self.depth >= MAX_DEPTH {
                return Err(MathError::InputLimit);
            }
            self.depth += 1;
            let result = self.expression();
            self.depth -= 1;
            let value = result?;
            if !self.eat(b')') {
                return Err(MathError::Parse(self.pos));
            }
            return Ok(value);
        }
        self.whitespace();
        let start = self.pos;
        let Some(byte) = self.input.get(self.pos).copied() else {
            return Err(MathError::Parse(self.pos));
        };
        if byte == b'x' || byte == b'X' {
            self.pos += 1;
            self.count_node()?;
            return Ok(Polynomial::variable());
        }
        while self
            .input
            .get(self.pos)
            .is_some_and(|c| c.is_ascii_digit() || *c == b'.')
        {
            self.pos += 1;
        }
        if start == self.pos {
            return Err(MathError::Parse(self.pos));
        }
        self.count_node()?;
        let raw = std::str::from_utf8(&self.input[start..self.pos])
            .map_err(|_| MathError::Parse(start))?;
        let value = if raw.contains('.') {
            Rational::parse_decimal(raw).ok_or(MathError::Parse(start))?
        } else {
            Rational::new(
                BigInt::from_str(raw).map_err(|_| MathError::Parse(start))?,
                BigInt::one(),
            )?
        };
        Ok(Polynomial::constant(checked(value)?))
    }

    fn next_atom(&mut self) -> bool {
        matches!(
            self.input.get(self.pos),
            Some(b'x' | b'X' | b'(' | b'0'..=b'9' | b'.')
        )
    }

    fn count_node(&mut self) -> Result<(), MathError> {
        self.nodes += 1;
        if self.nodes > MAX_NODES {
            return Err(MathError::InputLimit);
        }
        Ok(())
    }
}

#[derive(Debug, Serialize)]
pub struct EquationRoot {
    pub exact: String,
    pub approximate: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct EquationSolution {
    pub equation: String,
    pub standard_form: String,
    pub degree: Option<usize>,
    pub status: &'static str,
    pub roots: Vec<EquationRoot>,
    pub steps: Vec<String>,
    pub domain_restrictions: Vec<String>,
}

pub fn solve_equation(equation: &str) -> Result<EquationSolution, MathError> {
    if equation.len() > 4096 {
        return Err(MathError::InputLimit);
    }
    let normalized = equation.replace('−', "-").replace('×', "*");
    let (left, right) = normalized
        .split_once('=')
        .ok_or(MathError::EquationSyntax)?;
    if right.contains('=') {
        return Err(MathError::EquationSyntax);
    }
    let lhs = parse_polynomial(left)?;
    let rhs = parse_polynomial(right)?;
    let polynomial = lhs.sub(&rhs)?;
    let [c, b, a] = &polynomial.0;
    let degree = polynomial.degree();
    let standard_form = format_standard_form(a, b, c);
    let mut steps = vec![format!("Move all terms to one side: {standard_form}")];
    let (status, roots) = match degree {
        None => ("identity", vec![]),
        Some(0) => ("no_solution", vec![]),
        Some(1) => {
            let root = c.neg().div(b)?;
            steps.push(format!("Isolate x: x = {}", root.exact()));
            ("unique", vec![root_entry(root)])
        }
        Some(2) => quadratic_roots(a, b, c, &mut steps)?,
        _ => return Err(MathError::EquationUnsupported),
    };
    Ok(EquationSolution {
        equation: equation.into(),
        standard_form,
        degree,
        status,
        roots,
        steps,
        domain_restrictions: vec![],
    })
}

/// Prove equation-line equivalence when the normalized polynomial coefficients
/// differ only by a nonzero rational factor. Unsupported cases return an error.
pub fn equations_equivalent(left: &str, right: &str) -> Result<bool, MathError> {
    let polynomial = |equation: &str| -> Result<Polynomial, MathError> {
        if equation.len() > 4096 {
            return Err(MathError::InputLimit);
        }
        let normalized = equation.replace('−', "-").replace('×', "*");
        let (lhs, rhs) = normalized
            .split_once('=')
            .ok_or(MathError::EquationSyntax)?;
        if rhs.contains('=') {
            return Err(MathError::EquationSyntax);
        }
        parse_polynomial(lhs)?.sub(&parse_polynomial(rhs)?)
    };
    let a = polynomial(left)?;
    let b = polynomial(right)?;
    let pivot = (0..=MAX_DEGREE).find(|&i| !b.0[i].numerator.is_zero());
    let Some(pivot) = pivot else {
        return Ok((0..=MAX_DEGREE).all(|i| a.0[i].numerator.is_zero()));
    };
    if a.0[pivot].numerator.is_zero() {
        return Ok(false);
    }
    let ratio = a.0[pivot].div(&b.0[pivot])?;
    Ok((0..=MAX_DEGREE).all(|i| a.0[i] == ratio.mul(&b.0[i])))
}

fn parse_polynomial(text: &str) -> Result<Polynomial, MathError> {
    let mut parser = EquationParser {
        input: text.as_bytes(),
        pos: 0,
        nodes: 0,
        depth: 0,
    };
    let polynomial = parser.expression()?;
    parser.whitespace();
    if parser.pos != parser.input.len() {
        return Err(MathError::Parse(parser.pos));
    }
    Ok(polynomial)
}

fn format_standard_form(a: &Rational, b: &Rational, c: &Rational) -> String {
    let terms = [(a, "x²"), (b, "x"), (c, "")];
    let mut output = String::new();
    for (coefficient, variable) in terms {
        if coefficient.numerator.is_zero() {
            continue;
        }
        let negative = coefficient.numerator.is_negative();
        let absolute = Rational::new(coefficient.numerator.abs(), coefficient.denominator.clone())
            .expect("positive denominator");
        let magnitude = if !variable.is_empty() && absolute == rational_one() {
            variable.to_owned()
        } else {
            format!("{}{}", absolute.exact(), variable)
        };
        if output.is_empty() {
            if negative {
                output.push('-');
            }
        } else if negative {
            output.push_str(" - ");
        } else {
            output.push_str(" + ");
        }
        output.push_str(&magnitude);
    }
    if output.is_empty() {
        output.push('0');
    }
    format!("{output} = 0")
}

fn quadratic_roots(
    a: &Rational,
    b: &Rational,
    c: &Rational,
    steps: &mut Vec<String>,
) -> Result<(&'static str, Vec<EquationRoot>), MathError> {
    let four = Rational::new(4.into(), 1.into())?;
    let discriminant = b.mul(b).sub(&four.mul(a).mul(c));
    steps.push(format!(
        "Compute discriminant: Δ = {}",
        discriminant.exact()
    ));
    if discriminant.numerator.is_negative() {
        steps.push("The discriminant is negative, so there are no real solutions.".into());
        return Ok(("no_real_solution", vec![]));
    }
    let denominator = Rational::new(2.into(), 1.into())?.mul(a);
    let negative_b = Rational::new(-b.numerator.clone(), b.denominator.clone())?;
    let numerator_root = discriminant.numerator.sqrt();
    let denominator_root = discriminant.denominator.sqrt();
    let roots = if &numerator_root * &numerator_root == discriminant.numerator
        && &denominator_root * &denominator_root == discriminant.denominator
    {
        let square_root = Rational::new(numerator_root, denominator_root)?;
        let plus = negative_b.add(&square_root).div(&denominator)?;
        if square_root.numerator.is_zero() {
            vec![root_entry(plus)]
        } else {
            let minus = negative_b.sub(&square_root).div(&denominator)?;
            vec![root_entry(plus), root_entry(minus)]
        }
    } else {
        let d = discriminant.exact();
        let den = denominator.exact();
        vec![
            EquationRoot {
                exact: format!("({} + sqrt({d}))/({den})", negative_b.exact()),
                approximate: None,
            },
            EquationRoot {
                exact: format!("({} - sqrt({d}))/({den})", negative_b.exact()),
                approximate: None,
            },
        ]
    };
    steps.push(format!(
        "Apply the quadratic formula; {} real root(s) found.",
        roots.len()
    ));
    Ok((
        if roots.len() == 1 {
            "unique"
        } else {
            "multiple"
        },
        roots,
    ))
}

fn root_entry(root: Rational) -> EquationRoot {
    let approximate = root
        .numerator
        .to_f64()
        .zip(root.denominator.to_f64())
        .map(|(n, d)| format!("{:.8}", n / d));
    EquationRoot {
        exact: root.exact(),
        approximate,
    }
}

fn checked(value: Rational) -> Result<Rational, MathError> {
    if value.numerator.bits() > MAX_BITS || value.denominator.bits() > MAX_BITS {
        return Err(MathError::NumericLimit);
    }
    Ok(value)
}

fn rational_zero() -> Rational {
    Rational::new(BigInt::zero(), BigInt::one()).unwrap()
}
fn rational_one() -> Rational {
    Rational::new(BigInt::one(), BigInt::one()).unwrap()
}
