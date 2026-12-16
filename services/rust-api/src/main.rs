use axum::http::{header::CONTENT_TYPE, HeaderValue, Method};
use axum::{
    extract::DefaultBodyLimit,
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;

#[derive(Deserialize)]
struct ExpressionRequest {
    expression: String,
}
#[derive(Deserialize)]
struct VerifyRequest {
    expression: String,
    expected_answer: String,
    expected_unit: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct VerifyStepsRequest {
    steps: Vec<SubmittedStep>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct VerifyEquationStepsRequest {
    equations: Vec<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SubmittedStep {
    expression: String,
    proposed_result: String,
    explanation: Option<String>,
}
#[derive(Deserialize)]
struct EquationRequest {
    equation: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CompareRequest {
    expressions: Vec<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MathIRRequest {
    source_text: String,
    math_ir: math_engine::MathIR,
}
async fn evaluate(Json(req): Json<ExpressionRequest>) -> impl IntoResponse {
    match math_engine::evaluate(&req.expression) {
        Ok(result) => (StatusCode::OK, Json(serde_json::json!({"ok":true,"result":result}))).into_response(),
        Err(error) => (StatusCode::UNPROCESSABLE_ENTITY, Json(serde_json::json!({"ok":false,"error":{"code":format!("{:?}",error),"message":error.to_string()}}))).into_response(),
    }
}
async fn verify(Json(req): Json<VerifyRequest>) -> impl IntoResponse {
    let computed = match math_engine::evaluate(&req.expression) {
        Ok(value) => value,
        Err(error) => {
            return (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(serde_json::json!({"ok":false,"error":{"code":format!("{:?}",error),"message":error.to_string()}})),
            )
                .into_response();
        }
    };
    let expected = match math_engine::evaluate(&req.expected_answer) {
        Ok(value) => value,
        Err(error) => {
            return (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(serde_json::json!({"ok":false,"error":{"code":format!("{:?}",error),"message":"Expected answer must be a supported exact expression."}})),
            )
                .into_response();
        }
    };
    if req.expected_unit.as_deref() != computed.result_unit.as_deref() {
        return (
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(serde_json::json!({"ok":false,"error":{"code":"INCOMPATIBLE_UNITS","message":"Supply the same unit as the computed result, or omit units from both values."}})),
        )
            .into_response();
    }
    let matches = computed.exact == expected.exact;
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "ok": true,
            "matches": matches,
            "computed": computed,
            "expected_exact": expected.exact,
            "verification": {
                "status": if matches { "answer_matches" } else { "answer_mismatch" },
                "method": "exact_expression_recomputation",
                "independent": false,
                "scope": "Compares the executed expression result with a supplied exact answer; does not verify interpretation or solution steps."
            }
        })),
    )
        .into_response()
}
async fn solve(Json(req): Json<EquationRequest>) -> impl IntoResponse {
    match math_engine::solve_equation(&req.equation) {
        Ok(solution) => (StatusCode::OK, Json(serde_json::json!({"ok":true,"solution":solution}))).into_response(),
        Err(error) => (StatusCode::UNPROCESSABLE_ENTITY, Json(serde_json::json!({"ok":false,"error":{"code":format!("{:?}",error),"message":error.to_string()}}))).into_response(),
    }
}
async fn verify_steps(Json(req): Json<VerifyStepsRequest>) -> impl IntoResponse {
    let total_bytes: usize = req
        .steps
        .iter()
        .map(|s| {
            s.expression.len()
                + s.proposed_result.len()
                + s.explanation.as_deref().unwrap_or("").len()
        })
        .sum();
    if req.steps.is_empty() || req.steps.len() > 32 || total_bytes > 12 * 1024 {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"ok":false,"error":{"code":"INVALID_STEP_SET","message":"Provide 1 to 32 steps with at most 12288 combined UTF-8 bytes."}}))).into_response();
    }
    let mut first_invalid_step = None;
    let results: Vec<_> = req.steps.iter().enumerate().map(|(index, step)| {
        let computed = math_engine::evaluate(&step.expression);
        let proposed = math_engine::evaluate(&step.proposed_result);
        match (computed, proposed) {
            (Ok(actual), Ok(expected)) => {
                let matches = actual.exact == expected.exact && actual.result_unit == expected.result_unit;
                if !matches && first_invalid_step.is_none() { first_invalid_step = Some(index); }
                serde_json::json!({"index":index,"expression":step.expression,"proposed_result":step.proposed_result,"explanation":step.explanation,"computed_exact":actual.exact,"computed_unit":actual.result_unit,"matches":matches,"status":if matches {"matches"} else {"mismatch"}})
            }
            (Err(error), _) => serde_json::json!({"index":index,"expression":step.expression,"proposed_result":step.proposed_result,"explanation":step.explanation,"matches":false,"status":"unverifiable","error":{"code":format!("{error:?}"),"message":error.to_string()}}),
            (_, Err(error)) => serde_json::json!({"index":index,"expression":step.expression,"proposed_result":step.proposed_result,"explanation":step.explanation,"matches":false,"status":"unverifiable","error":{"code":format!("{error:?}"),"message":"Proposed result is not a supported exact expression."}}),
        }
    }).collect();
    (StatusCode::OK, Json(serde_json::json!({"ok":true,"steps":results,"first_invalid_step":first_invalid_step,"independent":false,"scope":"Checks each arithmetic expression against its proposed result. It does not prove that successive expressions are equivalent transformations or faithfully model a source problem."}))).into_response()
}
async fn verify_equation_steps(Json(req): Json<VerifyEquationStepsRequest>) -> impl IntoResponse {
    let total_bytes: usize = req.equations.iter().map(String::len).sum();
    if req.equations.len() < 2 || req.equations.len() > 32 || total_bytes > 12 * 1024 {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"ok":false,"error":{"code":"INVALID_EQUATION_SEQUENCE","message":"Provide 2 to 32 equation lines with at most 12288 combined UTF-8 bytes."}}))).into_response();
    }
    let mut first_invalid_step = None;
    let results: Vec<_> = req.equations.iter().enumerate().map(|(index, equation)| {
        if index == 0 {
            return serde_json::json!({"index":index,"equation":equation,"status":"baseline"});
        }
        match math_engine::equations_equivalent(&req.equations[index - 1], equation) {
            Ok(true) => serde_json::json!({"index":index,"equation":equation,"status":"equivalent","equivalent":true}),
            Ok(false) => {
                if first_invalid_step.is_none() { first_invalid_step = Some(index); }
                serde_json::json!({"index":index,"equation":equation,"status":"changed_solution_set","equivalent":false})
            }
            Err(error) => serde_json::json!({"index":index,"equation":equation,"status":"unverifiable","equivalent":false,"error":{"code":format!("{error:?}"),"message":error.to_string()}}),
        }
    }).collect();
    (StatusCode::OK, Json(serde_json::json!({"ok":true,"steps":results,"first_invalid_step":first_invalid_step,"method":"exact_polynomial_proportionality","scope":"Proves equivalence only when both supported equations normalize to nonzero-proportional polynomial coefficients, or both are identities. Nonproportional equations are reported as changed, but unsupported equations may be unverifiable. This does not verify source interpretation."}))).into_response()
}
async fn compare(Json(req): Json<CompareRequest>) -> impl IntoResponse {
    if !(2..=8).contains(&req.expressions.len()) {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"ok":false,"error":{"code":"INVALID_CANDIDATE_COUNT","message":"Provide between 2 and 8 expressions."}})),
        )
            .into_response();
    }
    let total_chars: usize = req.expressions.iter().map(String::len).sum();
    if total_chars > 16_384 {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(serde_json::json!({"ok":false,"error":{"code":"INPUT_LIMIT","message":"Combined expression input exceeds 16384 bytes."}})),
        )
            .into_response();
    }
    let candidates: Vec<_> = req
        .expressions
        .iter()
        .map(|expression| match math_engine::evaluate(expression) {
            Ok(result) => serde_json::json!({"ok":true,"result":result}),
            Err(error) => serde_json::json!({"ok":false,"error":{"code":format!("{:?}",error),"message":error.to_string()}}),
        })
        .collect();
    let all_succeeded = candidates.iter().all(|candidate| candidate["ok"] == true);
    let same_result = all_succeeded
        && candidates.windows(2).all(|pair| {
            pair[0]["result"]["exact"] == pair[1]["result"]["exact"]
                && pair[0]["result"]["result_unit"] == pair[1]["result"]["result_unit"]
        });
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "ok": true,
            "agreement": same_result,
            "comparison": "exact_result_and_unit_equality",
            "independent_verification": false,
            "candidates": candidates
        })),
    )
        .into_response()
}
async fn validate_mathir(Json(req): Json<MathIRRequest>) -> impl IntoResponse {
    match math_engine::execute_math_ir(&req.source_text, &req.math_ir) {
        Ok(execution) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "ok": true,
                "valid": true,
                "source_sha256": execution.source_sha256,
                "preflight_result_exact": execution.result_exact,
                "result_unit": execution.result_unit,
                "assumption_review_required": execution.assumption_review_required,
                "constraints_checked": execution.constraints_checked,
                "independently_verified": false
            })),
        )
            .into_response(),
        Err(error) => mathir_error(error),
    }
}
async fn execute_mathir(Json(req): Json<MathIRRequest>) -> impl IntoResponse {
    match math_engine::execute_math_ir(&req.source_text, &req.math_ir) {
        Ok(execution) => (
            StatusCode::OK,
            Json(serde_json::json!({"ok":true,"execution":execution})),
        )
            .into_response(),
        Err(error) => mathir_error(error),
    }
}
fn mathir_error(error: math_engine::MathError) -> axum::response::Response {
    (
        StatusCode::UNPROCESSABLE_ENTITY,
        Json(serde_json::json!({"ok":false,"error":{"code":format!("{:?}",error),"message":error.to_string()}})),
    )
        .into_response()
}
async fn health() -> Json<serde_json::Value> {
    Json(
        serde_json::json!({"status":"ok","service":"math-engine","version":env!("CARGO_PKG_VERSION")}),
    )
}
async fn ready() -> Json<serde_json::Value> {
    Json(serde_json::json!({"status":"ready"}))
}
async fn capabilities() -> Json<serde_json::Value> {
    Json(
        serde_json::json!({"exact_arithmetic":true,"operations":["addition","subtraction","multiplication","division","integer exponentiation","parentheses","decimal fractions","basic percentage changes"],"unit_conversions":["km to m","km/h to m/s","°F to °C"],"mathir":{"schema_version":"1","validation":true,"execution":true,"independent_verification":false},"answer_check":true,"solution_comparison":true,"independent_verification":false,"equation_solver":{"supported":true,"domain":"real polynomials up to degree 2","rational_function_restrictions":false,"complex_roots":false},"symbolic_algebra":false,"dimensional_arithmetic":false}),
    )
}
async fn unsupported() -> impl IntoResponse {
    (
        StatusCode::NOT_IMPLEMENTED,
        Json(
            serde_json::json!({"ok":false,"error":{"code":"UNSUPPORTED_CAPABILITY","message":"This operation is not implemented by the current deterministic engine."}}),
        ),
    )
}

#[tokio::main]
async fn main() {
    let app = Router::new()
        .route("/health", get(health))
        .route("/ready", get(ready))
        .route("/capabilities", get(capabilities))
        .route("/version", get(health))
        .route("/v1/execute", post(evaluate))
        .route("/v1/parse", post(evaluate))
        .route("/v1/validate", post(validate_mathir))
        .route("/v1/execute-plan", post(execute_mathir))
        .route("/v1/verify", post(verify))
        .route("/v1/verify-steps", post(verify_steps))
        .route("/v1/verify-equation-steps", post(verify_equation_steps))
        .route("/v1/solve", post(solve))
        .route("/v1/compare", post(compare))
        .route("/v1/replay", post(unsupported))
        .layer(
            CorsLayer::new()
                .allow_origin([
                    HeaderValue::from_static("http://localhost:3000"),
                    HeaderValue::from_static("http://127.0.0.1:3000"),
                ])
                .allow_methods([Method::GET, Method::POST])
                .allow_headers([CONTENT_TYPE]),
        )
        .layer(DefaultBodyLimit::max(16 * 1024))
        .layer(TraceLayer::new_for_http());
    let addr =
        std::env::var("MATH_ENGINE_LISTEN_ADDR").unwrap_or_else(|_| "127.0.0.1:8081".to_owned());
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .unwrap_or_else(|error| panic!("bind {addr}: {error}"));
    axum::serve(listener, app).await.expect("serve");
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;

    #[tokio::test]
    async fn compare_reports_exact_agreement_without_claiming_independence() {
        let response = compare(Json(CompareRequest {
            expressions: vec!["1/2 + 1/2".into(), "2/2".into()],
        }))
        .await
        .into_response();
        assert_eq!(response.status(), StatusCode::OK);
        let body = to_bytes(response.into_body(), 16 * 1024).await.unwrap();
        let value: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(value["agreement"], true);
        assert_eq!(value["independent_verification"], false);
    }

    #[tokio::test]
    async fn compare_keeps_disagreeing_candidates_visible() {
        let response = compare(Json(CompareRequest {
            expressions: vec!["1 + 1".into(), "1 + 2".into()],
        }))
        .await
        .into_response();
        let body = to_bytes(response.into_body(), 16 * 1024).await.unwrap();
        let value: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(value["agreement"], false);
        assert_eq!(value["candidates"].as_array().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn step_verification_localizes_first_arithmetic_mismatch() {
        let response = verify_steps(Json(VerifyStepsRequest {
            steps: vec![
                SubmittedStep {
                    expression: "2 + 2".into(),
                    proposed_result: "4".into(),
                    explanation: Some("first step".into()),
                },
                SubmittedStep {
                    expression: "4 * 3".into(),
                    proposed_result: "11".into(),
                    explanation: None,
                },
                SubmittedStep {
                    expression: "broken".into(),
                    proposed_result: "1".into(),
                    explanation: None,
                },
            ],
        }))
        .await
        .into_response();
        let body = to_bytes(response.into_body(), 16 * 1024).await.unwrap();
        let value: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(value["first_invalid_step"], 1);
        assert_eq!(value["steps"][0]["status"], "matches");
        assert_eq!(value["steps"][1]["status"], "mismatch");
        assert_eq!(value["steps"][2]["status"], "unverifiable");
        assert_eq!(value["independent"], false);
    }

    #[tokio::test]
    async fn step_verification_enforces_bounds() {
        let response = verify_steps(Json(VerifyStepsRequest { steps: vec![] }))
            .await
            .into_response();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn equation_step_verification_finds_first_non_equivalent_line() {
        let response = verify_equation_steps(Json(VerifyEquationStepsRequest {
            equations: vec![
                "2x + 2 = 0".into(),
                "x + 1 = 0".into(),
                "x = 1".into(),
                "x = 2".into(),
            ],
        }))
        .await
        .into_response();
        let body = to_bytes(response.into_body(), 16 * 1024).await.unwrap();
        let value: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(value["steps"][1]["status"], "equivalent");
        assert_eq!(value["steps"][2]["status"], "changed_solution_set");
        assert_eq!(value["steps"][3]["status"], "changed_solution_set");
        assert_eq!(value["first_invalid_step"], 2);
    }
}
