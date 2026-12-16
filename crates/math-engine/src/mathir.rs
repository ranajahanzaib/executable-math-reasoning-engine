use crate::{MathError, Rational, Step, TraceQuantity};
use num_bigint::BigInt;
use num_traits::{One, ToPrimitive};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::str::FromStr;

const MAX_PLAN_NODES: usize = 512;
const MAX_PLAN_TEXT: usize = 4096;
const MAX_NUMERIC_BITS: u64 = 16_384;

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MathIR {
    pub schema_version: String,
    pub source_sha256: String,
    pub quantities: Vec<MathIRQuantity>,
    pub operations: Vec<MathIROperation>,
    pub result: String,
    #[serde(default)]
    pub assumptions: Vec<MathIRAssumption>,
    #[serde(default)]
    pub constraints: Vec<MathIRConstraint>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MathIRQuantity {
    pub id: String,
    pub exact_value: String,
    pub unit: Option<String>,
    pub source_span: SourceSpan,
    pub source_quote: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SourceSpan {
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MathIROperation {
    pub id: String,
    pub operator: MathIROperator,
    pub operands: Vec<String>,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MathIROperator {
    Add,
    Subtract,
    Multiply,
    Divide,
    Power,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MathIRAssumption {
    pub id: String,
    pub statement: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MathIRConstraint {
    pub id: String,
    pub left: String,
    pub relation: ConstraintRelation,
    pub right: String,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ConstraintRelation {
    Equal,
    NotEqual,
    LessThan,
    LessThanOrEqual,
    GreaterThan,
    GreaterThanOrEqual,
}

#[derive(Debug, Serialize)]
pub struct MathIRExecution {
    pub schema_version: String,
    pub source_sha256: String,
    pub result_node: String,
    pub result_exact: String,
    pub result_unit: Option<String>,
    pub quantities: Vec<TraceQuantity>,
    pub steps: Vec<Step>,
    pub assumptions: Vec<MathIRAssumption>,
    pub assumption_review_required: bool,
    pub constraints_checked: usize,
    pub constraints_passed: bool,
    pub independently_verified: bool,
    pub verification_status: &'static str,
    pub verification_note: &'static str,
    pub verification_checks: Vec<crate::verification::TraceCheck>,
}

#[derive(Clone)]
struct Value {
    rational: Rational,
    unit: Option<String>,
}

pub fn execute_math_ir(problem: &str, plan: &MathIR) -> Result<MathIRExecution, MathError> {
    if problem.len() > MAX_PLAN_TEXT || plan.schema_version != "1" {
        return Err(MathError::MathIRInvalid);
    }
    let actual_hash = source_sha256(problem);
    if plan.source_sha256 != actual_hash {
        return Err(MathError::MathIRSourceMismatch);
    }
    if plan.quantities.len() + plan.operations.len() > MAX_PLAN_NODES {
        return Err(MathError::InputLimit);
    }

    let mut ids = HashSet::new();
    let mut values = HashMap::new();
    for quantity in &plan.quantities {
        validate_id(&quantity.id)?;
        if !ids.insert(quantity.id.as_str()) {
            return Err(MathError::MathIRInvalid);
        }
        let quoted_source = problem
            .get(quantity.source_span.start..quantity.source_span.end)
            .ok_or(MathError::MathIRInvalid)?;
        if quoted_source != quantity.source_quote || quantity.source_quote.trim().is_empty() {
            return Err(MathError::MathIRInvalid);
        }
        let unit = normalize_unit(quantity.unit.as_deref())?;
        let rational = parse_exact(&quantity.exact_value)?;
        values.insert(quantity.id.clone(), Value { rational, unit });
    }

    let trace_quantities: Vec<TraceQuantity> = plan
        .quantities
        .iter()
        .map(|quantity| TraceQuantity {
            id: quantity.id.clone(),
            label: quantity.source_quote.clone(),
            exact_value: values[&quantity.id].rational.exact(),
            source_span: Some((quantity.source_span.start, quantity.source_span.end)),
        })
        .collect();

    let mut steps = Vec::with_capacity(plan.operations.len());
    for operation in &plan.operations {
        validate_id(&operation.id)?;
        if !ids.insert(operation.id.as_str()) {
            return Err(MathError::MathIRInvalid);
        }
        if operation.operands.len() != 2 {
            return Err(MathError::MathIRInvalid);
        }
        let left = values
            .get(&operation.operands[0])
            .ok_or(MathError::MathIRReference)?;
        let right = values
            .get(&operation.operands[1])
            .ok_or(MathError::MathIRReference)?;
        let result = evaluate_operation(operation.operator, left, right)?;
        check_size(&result.rational)?;
        steps.push(Step {
            id: operation.id.clone(),
            operands: operation.operands.clone(),
            expression: format!(
                "{} {} {} → {}{}",
                operation.operands[0],
                operator_symbol(operation.operator),
                operation.operands[1],
                result.rational.exact(),
                result
                    .unit
                    .as_deref()
                    .map(|u| format!(" {u}"))
                    .unwrap_or_default()
            ),
            rule: format!("mathir_{:?}", operation.operator).to_lowercase(),
            exact_value: result.rational.exact(),
        });
        values.insert(operation.id.clone(), result);
    }

    if plan.assumptions.iter().any(|a| {
        validate_id(&a.id).is_err() || a.statement.trim().is_empty() || a.statement.len() > 512
    }) {
        return Err(MathError::MathIRInvalid);
    }
    let mut assumption_ids = HashSet::new();
    if plan
        .assumptions
        .iter()
        .any(|a| !assumption_ids.insert(a.id.as_str()))
    {
        return Err(MathError::MathIRInvalid);
    }

    for constraint in &plan.constraints {
        validate_id(&constraint.id)?;
    }
    if plan.constraints.len() > MAX_PLAN_NODES {
        return Err(MathError::InputLimit);
    }
    let mut constraint_ids = HashSet::new();
    if plan
        .constraints
        .iter()
        .any(|c| !constraint_ids.insert(c.id.as_str()))
    {
        return Err(MathError::MathIRInvalid);
    }
    for constraint in &plan.constraints {
        let left = values
            .get(&constraint.left)
            .ok_or(MathError::MathIRReference)?;
        let right = values
            .get(&constraint.right)
            .ok_or(MathError::MathIRReference)?;
        if left.unit != right.unit
            || !satisfies(&left.rational, constraint.relation, &right.rational)
        {
            return Err(MathError::MathIRConstraint);
        }
    }

    let result = values.get(&plan.result).ok_or(MathError::MathIRReference)?;
    let verification = crate::verification::check_trace(
        &trace_quantities,
        &steps,
        &plan.result,
        &result.rational.exact(),
    );
    Ok(MathIRExecution {
        schema_version: plan.schema_version.clone(),
        source_sha256: actual_hash,
        result_node: plan.result.clone(),
        result_exact: result.rational.exact(),
        result_unit: result.unit.clone(),
        quantities: trace_quantities,
        steps,
        assumptions: plan.assumptions.clone(),
        assumption_review_required: !plan.assumptions.is_empty(),
        constraints_checked: plan.constraints.len(),
        constraints_passed: true,
        independently_verified: false,
        verification_status: verification.status,
        verification_note: verification.note,
        verification_checks: verification.checks,
    })
}

pub fn source_sha256(problem: &str) -> String {
    Sha256::digest(problem.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn validate_id(id: &str) -> Result<(), MathError> {
    if id.is_empty()
        || id.len() > 64
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
    {
        return Err(MathError::MathIRInvalid);
    }
    Ok(())
}

fn normalize_unit(unit: Option<&str>) -> Result<Option<String>, MathError> {
    match unit {
        None => Ok(None),
        Some(value)
            if !value.trim().is_empty()
                && value.len() <= 32
                && value
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'/' || b == b'^') =>
        {
            Ok(Some(value.to_owned()))
        }
        _ => Err(MathError::MathIRInvalid),
    }
}

fn parse_exact(text: &str) -> Result<Rational, MathError> {
    let value = if let Some((numerator, denominator)) = text.split_once('/') {
        if denominator.contains('/') {
            return Err(MathError::MathIRInvalid);
        }
        Rational::new(
            BigInt::from_str(numerator).map_err(|_| MathError::MathIRInvalid)?,
            BigInt::from_str(denominator).map_err(|_| MathError::MathIRInvalid)?,
        )?
    } else if text.contains('.') {
        Rational::parse_decimal(text).ok_or(MathError::MathIRInvalid)?
    } else {
        Rational::new(
            BigInt::from_str(text).map_err(|_| MathError::MathIRInvalid)?,
            BigInt::one(),
        )?
    };
    check_size(&value)?;
    Ok(value)
}

fn evaluate_operation(
    operator: MathIROperator,
    left: &Value,
    right: &Value,
) -> Result<Value, MathError> {
    let (rational, unit) = match operator {
        MathIROperator::Add | MathIROperator::Subtract => {
            if left.unit != right.unit {
                return Err(MathError::UnitMismatch);
            }
            let result = if matches!(operator, MathIROperator::Add) {
                left.rational.add(&right.rational)
            } else {
                left.rational.sub(&right.rational)
            };
            (result, left.unit.clone())
        }
        MathIROperator::Multiply => {
            if left.unit.is_some() && right.unit.is_some() {
                return Err(MathError::MathIRUnsupported);
            }
            (
                left.rational.mul(&right.rational),
                left.unit.clone().or_else(|| right.unit.clone()),
            )
        }
        MathIROperator::Divide => {
            let unit = match (&left.unit, &right.unit) {
                (Some(a), Some(b)) if a == b => None,
                (Some(_), Some(_)) | (None, Some(_)) => return Err(MathError::MathIRUnsupported),
                (unit, None) => unit.clone(),
            };
            (left.rational.div(&right.rational)?, unit)
        }
        MathIROperator::Power => {
            if right.unit.is_some() || !right.rational.denominator.is_one() {
                return Err(MathError::MathIRUnsupported);
            }
            let exponent = right
                .rational
                .numerator
                .to_i32()
                .ok_or(MathError::ExponentLimit)?;
            let unit = if exponent == 0 {
                None
            } else if exponent == 1 {
                left.unit.clone()
            } else if left.unit.is_some() {
                return Err(MathError::MathIRUnsupported);
            } else {
                None
            };
            (left.rational.pow(exponent)?, unit)
        }
    };
    Ok(Value { rational, unit })
}

fn satisfies(left: &Rational, relation: ConstraintRelation, right: &Rational) -> bool {
    let ordering =
        (&left.numerator * &right.denominator).cmp(&(&right.numerator * &left.denominator));
    match relation {
        ConstraintRelation::Equal => ordering == Ordering::Equal,
        ConstraintRelation::NotEqual => ordering != Ordering::Equal,
        ConstraintRelation::LessThan => ordering == Ordering::Less,
        ConstraintRelation::LessThanOrEqual => ordering != Ordering::Greater,
        ConstraintRelation::GreaterThan => ordering == Ordering::Greater,
        ConstraintRelation::GreaterThanOrEqual => ordering != Ordering::Less,
    }
}

fn check_size(value: &Rational) -> Result<(), MathError> {
    if value.numerator.bits() > MAX_NUMERIC_BITS || value.denominator.bits() > MAX_NUMERIC_BITS {
        return Err(MathError::NumericLimit);
    }
    Ok(())
}

fn operator_symbol(operator: MathIROperator) -> &'static str {
    match operator {
        MathIROperator::Add => "+",
        MathIROperator::Subtract => "−",
        MathIROperator::Multiply => "×",
        MathIROperator::Divide => "÷",
        MathIROperator::Power => "^",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_plan(problem: &str) -> MathIR {
        MathIR {
            schema_version: "1".into(),
            source_sha256: source_sha256(problem),
            quantities: vec![
                MathIRQuantity {
                    id: "q1".into(),
                    exact_value: "2".into(),
                    unit: None,
                    source_span: SourceSpan { start: 0, end: 1 },
                    source_quote: "2".into(),
                },
                MathIRQuantity {
                    id: "q2".into(),
                    exact_value: "3".into(),
                    unit: None,
                    source_span: SourceSpan { start: 4, end: 5 },
                    source_quote: "3".into(),
                },
            ],
            operations: vec![MathIROperation {
                id: "sum".into(),
                operator: MathIROperator::Add,
                operands: vec!["q1".into(), "q2".into()],
            }],
            result: "sum".into(),
            assumptions: vec![],
            constraints: vec![],
        }
    }

    #[test]
    fn executes_exact_plan_with_source_provenance() {
        let problem = "2 + 3";
        let result = execute_math_ir(problem, &base_plan(problem)).unwrap();
        assert_eq!(result.result_exact, "5");
        assert_eq!(result.steps.len(), 1);
        assert!(!result.independently_verified);
        assert!(!result.assumption_review_required);
    }

    #[test]
    fn source_hash_prevents_problem_substitution() {
        let plan = base_plan("2 + 3");
        assert_eq!(
            execute_math_ir("2 + 4", &plan).unwrap_err(),
            MathError::MathIRSourceMismatch
        );
    }

    #[test]
    fn source_quote_must_match_its_span() {
        let problem = "2 + 3";
        let mut plan = base_plan(problem);
        plan.quantities[0].source_quote = "3".into();
        assert_eq!(
            execute_math_ir(problem, &plan).unwrap_err(),
            MathError::MathIRInvalid
        );
    }

    #[test]
    fn references_must_be_available_before_execution() {
        let problem = "2 + 3";
        let mut plan = base_plan(problem);
        plan.operations[0].operands[1] = "later".into();
        assert_eq!(
            execute_math_ir(problem, &plan).unwrap_err(),
            MathError::MathIRReference
        );
    }

    #[test]
    fn constraints_are_evaluated_not_ignored() {
        let problem = "2 + 3";
        let mut plan = base_plan(problem);
        plan.constraints.push(MathIRConstraint {
            id: "bound".into(),
            left: "sum".into(),
            relation: ConstraintRelation::LessThan,
            right: "q1".into(),
        });
        assert_eq!(
            execute_math_ir(problem, &plan).unwrap_err(),
            MathError::MathIRConstraint
        );
    }

    #[test]
    fn assumptions_are_reported_for_review() {
        let problem = "2 + 3";
        let mut plan = base_plan(problem);
        plan.assumptions.push(MathIRAssumption {
            id: "a1".into(),
            statement: "Treat the quantities as apples".into(),
        });
        let result = execute_math_ir(problem, &plan).unwrap();
        assert!(result.assumption_review_required);
        assert_eq!(result.assumptions.len(), 1);
    }

    #[test]
    fn rejects_unsupported_compound_unit_arithmetic() {
        let problem = "2 m × 3 m";
        let mut plan = base_plan("2 + 3");
        plan.source_sha256 = source_sha256(problem);
        plan.quantities[0].unit = Some("m".into());
        plan.quantities[1].unit = Some("m".into());
        plan.quantities[1].source_span = SourceSpan { start: 7, end: 8 };
        plan.quantities[1].source_quote = "3".into();
        plan.operations[0].operator = MathIROperator::Multiply;
        assert_eq!(
            execute_math_ir(problem, &plan).unwrap_err(),
            MathError::MathIRUnsupported
        );
    }
}
