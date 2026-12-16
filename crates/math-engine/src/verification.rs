//! Checks recorded arithmetic using integer identities, independently of the
//! rational arithmetic methods used by the executor. This checks trace values,
//! not the parser, source interpretation, or the choice of operation.
use crate::{Step, TraceQuantity};
use num_bigint::BigInt;
use num_traits::{One, ToPrimitive, Zero};
use serde::Serialize;
use std::collections::HashMap;
use std::str::FromStr;

#[derive(Debug, Clone, Serialize)]
pub struct TraceCheck {
    pub node_id: String,
    pub method: &'static str,
    pub status: &'static str,
}

pub(crate) struct TraceVerification {
    pub passed: bool,
    pub status: &'static str,
    pub note: &'static str,
    pub checks: Vec<TraceCheck>,
}

#[derive(Clone)]
struct Fraction {
    n: BigInt,
    d: BigInt,
}

impl Fraction {
    fn parse(value: &str) -> Option<Self> {
        let (n, d) = value.split_once('/').unwrap_or((value, "1"));
        let n = BigInt::from_str(n).ok()?;
        let d = BigInt::from_str(d).ok()?;
        if d <= BigInt::zero() || n.bits() > 16_384 || d.bits() > 16_384 {
            return None;
        }
        Some(Self { n, d })
    }
}

fn equal(a: &Fraction, b: &Fraction) -> bool {
    &a.n * &b.d == &b.n * &a.d
}

// Check identities in reverse, without calling the executor's Rational methods.
fn identity(rule: &str, args: &[&Fraction], out: &Fraction) -> Option<(&'static str, bool)> {
    match (rule, args) {
        ("addition" | "mathir_add", [a, b]) => Some((
            "subtract_rhs",
            &out.n * &b.d * &a.d - &b.n * &out.d * &a.d == &a.n * &out.d * &b.d,
        )),
        ("subtraction" | "subtract offset" | "mathir_subtract", [a, b]) => Some((
            "add_rhs",
            &out.n * &b.d * &a.d + &b.n * &out.d * &a.d == &a.n * &out.d * &b.d,
        )),
        (
            "multiplication" | "scale temperature" | "unit conversion" | "mathir_multiply",
            [a, b],
        ) => Some((
            "cross_multiply",
            &out.n * &a.d * &b.d == &a.n * &b.n * &out.d,
        )),
        ("division" | "mathir_divide", [a, b]) => Some((
            "multiply_by_divisor",
            !b.n.is_zero() && &out.n * &b.n * &a.d == &a.n * &out.d * &b.d,
        )),
        ("negation", [a]) => Some(("reverse_sign", &out.n * &a.d == -&a.n * &out.d)),
        ("percentage of", [a, b]) => Some((
            "reconstruct_percent",
            &out.n * &a.d * &b.d * 100 == &a.n * &b.n * &out.d,
        )),
        ("percentage increase" | "percentage decrease", [base, percent]) => {
            let scale = &percent.d * 100;
            let multiplier = if rule == "percentage increase" {
                &scale + &percent.n
            } else {
                &scale - &percent.n
            };
            Some((
                "reconstruct_percentage_change",
                &out.n * &base.d * &scale == &base.n * multiplier * &out.d,
            ))
        }
        ("exponentiation" | "mathir_power", [a, b]) if b.d.is_one() => {
            let exponent = b.n.to_i32()?;
            if !(-1000..=1000).contains(&exponent) || (exponent < 0 && a.n.is_zero()) {
                return None;
            }
            let power = exponent.unsigned_abs();
            // Avoid allocating an unbounded intermediate while checking a trace.
            if a.n.bits().max(a.d.bits()).saturating_mul(u64::from(power)) > 32_768 {
                return None;
            }
            let (n, d) = if exponent < 0 {
                (a.d.pow(power), a.n.pow(power))
            } else {
                (a.n.pow(power), a.d.pow(power))
            };
            Some(("integer_power_identity", &out.n * d == n * &out.d))
        }
        _ => None,
    }
}

pub(crate) fn check_trace(
    quantities: &[TraceQuantity],
    steps: &[Step],
    result_node: &str,
    result_exact: &str,
) -> TraceVerification {
    let mut values = HashMap::new();
    let mut checks = Vec::new();
    let mut failed = false;
    let mut unavailable = false;
    for quantity in quantities {
        match Fraction::parse(&quantity.exact_value) {
            Some(value) if !values.contains_key(&quantity.id) => {
                values.insert(quantity.id.clone(), value);
            }
            _ => failed = true,
        }
    }
    for step in steps {
        let output = Fraction::parse(&step.exact_value);
        let args: Option<Vec<_>> = step.operands.iter().map(|id| values.get(id)).collect();
        let (method, status) = match (&output, args) {
            (Some(out), Some(args)) if !values.contains_key(&step.id) => {
                match identity(&step.rule, &args, out) {
                    Some((method, true)) => (method, "passed"),
                    Some((method, false)) => {
                        failed = true;
                        (method, "failed")
                    }
                    None => {
                        unavailable = true;
                        ("unsupported_rule", "unavailable")
                    }
                }
            }
            _ => {
                failed = true;
                ("invalid_trace", "failed")
            }
        };
        checks.push(TraceCheck {
            node_id: step.id.clone(),
            method,
            status,
        });
        if let Some(value) = output {
            values.insert(step.id.clone(), value);
        }
    }
    match (values.get(result_node), Fraction::parse(result_exact)) {
        (Some(actual), Some(expected)) if equal(actual, &expected) => {}
        _ => failed = true,
    }
    let (status, note) = if failed {
        (
            "failed",
            "The recorded trace failed an arithmetic consistency check.",
        )
    } else if checks.is_empty() {
        (
            "unavailable",
            "No arithmetic operation was available to check.",
        )
    } else if unavailable {
        (
            "partial",
            "Some trace rules lack an independent numeric check.",
        )
    } else {
        ("passed", "Integer identities confirm recorded operation values; parsing, units and interpretation are not independently verified.")
    };
    TraceVerification {
        passed: status == "passed",
        status,
        note,
        checks,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::evaluate;

    #[test]
    fn checks_inverse_identities_and_rejects_tampered_trace() {
        let result = evaluate("1/3 + 1/6").unwrap();
        assert_eq!(result.verification_status, "passed");
        let mut steps = result.steps;
        steps[0].exact_value = "2/3".into();
        let check = check_trace(
            &result.quantities,
            &steps,
            &result.result_node,
            &result.exact,
        );
        assert_eq!(check.status, "failed");
        assert_eq!(check.checks[0].status, "failed");
    }

    #[test]
    fn checks_special_numeric_rules_and_reports_literal_unavailable() {
        for expression in [
            "35% of 240",
            "Increase 80 by 25%",
            "Decrease 80 by 25%",
            "32 °F in Celsius",
            "2^10",
        ] {
            let result = evaluate(expression).unwrap();
            assert_eq!(result.verification_status, "passed", "{expression}");
        }
        assert_eq!(evaluate("42").unwrap().verification_status, "unavailable");
    }
}
