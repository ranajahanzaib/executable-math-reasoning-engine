"use client";

import { ArrowLeft, Braces, Play, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

const sourceExample = "2 + 3";
const planExample = JSON.stringify(
  {
    schema_version: "1",
    source_sha256:
      "777e6971be9f36a99a2731f434d1bbaf8534ebd1be7cb2857573eefc50b43ed2",
    quantities: [
      {
        id: "q1",
        exact_value: "2",
        unit: null,
        source_span: { start: 0, end: 1 },
        source_quote: "2",
      },
      {
        id: "q2",
        exact_value: "3",
        unit: null,
        source_span: { start: 4, end: 5 },
        source_quote: "3",
      },
    ],
    operations: [{ id: "sum", operator: "add", operands: ["q1", "q2"] }],
    result: "sum",
    assumptions: [],
    constraints: [],
  },
  null,
  2,
);

type Execution = {
  result_exact: string;
  result_unit?: string | null;
  source_sha256: string;
  steps: { expression: string; rule: string; exact_value: string }[];
  assumptions: { id: string; statement: string }[];
  assumption_review_required: boolean;
  constraints_checked: number;
  constraints_passed: boolean;
  independently_verified: boolean;
  verification_status: string;
  verification_note: string;
  verification_checks: { node_id: string; method: string; status: string }[];
};

type Interpretation = {
  provider: string;
  model: string;
  prompt_version: string;
  repair_attempts: number;
  usage: { input_tokens: number; output_tokens: number };
  estimated_cost_usd?: number | null;
};

export default function MathIRPage() {
  const [source, setSource] = useState(sourceExample);
  const [plan, setPlan] = useState(planExample);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [interpretation, setInterpretation] = useState<Interpretation | null>(
    null,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [interpreting, setInterpreting] = useState(false);
  const [provider, setProvider] = useState<{
    configured: boolean;
    available?: boolean;
    interpretation_enabled?: boolean;
    provider?: string;
    model?: string;
  } | null>(null);

  useEffect(() => {
    fetch("/api/models", { cache: "no-store" })
      .then((response) => response.json())
      .then(setProvider)
      .catch(() => setProvider({ configured: false, available: false }));
  }, []);

  useEffect(() => {
    const source = new URLSearchParams(window.location.search).get("source");
    if (source?.trim()) Promise.resolve().then(() => setSource(source));
  }, []);

  async function generatePlan() {
    setInterpreting(true);
    setError("");
    setExecution(null);
    setInterpretation(null);
    try {
      const response = await fetch("/api/interpret", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source_text: source, repair_attempts: 1 }),
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(
          body.error?.message ?? body.error ?? "Interpretation failed.",
        );
      setPlan(JSON.stringify(body.math_ir, null, 2));
      setInterpretation(body);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Interpretation service unavailable.",
      );
    } finally {
      setInterpreting(false);
    }
  }

  async function runPlan() {
    setBusy(true);
    setError("");
    setExecution(null);
    try {
      const response = await fetch("/api/math/execute-plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          source_text: source,
          math_ir: JSON.parse(plan),
        }),
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error?.message ?? "MathIR execution failed.");
      setExecution(body.execution);
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "MathIR service unavailable.";
      setError(
        message.includes("fetch")
          ? "Start the Rust engine with `make dev` to execute MathIR."
          : message,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mathir-route">
      <header className="equation-route-head">
        <Link href="/" className="equation-back">
          <ArrowLeft size={15} /> Research workspace
        </Link>
        <span className="equation-local">MATHIR V1 · STRICT SCHEMA</span>
      </header>
      <section className="equation-intro">
        <div className="equation-kicker">
          <Braces size={15} /> STRUCTURED EXECUTION
        </div>
        <h1>MathIR execution</h1>
        <p>
          Generate or edit a source-linked plan, then inspect its exact
          operations, assumptions and checked constraints. A successful
          execution does not prove the plan interpreted the problem correctly.
        </p>
      </section>
      <section className="mathir-grid">
        <div className="mathir-editors">
          <label htmlFor="mathir-source">ORIGINAL PROBLEM</label>
          <textarea
            id="mathir-source"
            className="mathir-source"
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              setInterpretation(null);
            }}
          />
          <div className="mathir-provider-status" aria-live="polite">
            {provider?.interpretation_enabled === false
              ? "Provider interpretation is disabled in production unless explicitly enabled."
              : provider?.configured
                ? `Configured model · ${provider.provider} / ${provider.model}`
                : provider?.available === false
                  ? "Start the Go orchestrator to check optional model availability."
                  : "No model provider configured · deterministic MathIR execution remains available."}
          </div>
          <button
            className="equation-run mathir-generate"
            type="button"
            onClick={() => void generatePlan()}
            disabled={
              interpreting ||
              !source.trim() ||
              provider?.interpretation_enabled === false
            }
          >
            <Braces size={14} />
            {interpreting
              ? "Generating and validating…"
              : "Generate MathIR from problem"}
          </button>
          <label htmlFor="mathir-plan">STRUCTURED PLAN · JSON</label>
          <textarea
            id="mathir-plan"
            className="mathir-plan"
            value={plan}
            onChange={(event) => {
              setPlan(event.target.value);
              setInterpretation(null);
            }}
            spellCheck={false}
          />
          <button
            className="equation-run"
            type="button"
            onClick={() => void runPlan()}
            disabled={busy || !source.trim() || !plan.trim()}
          >
            <Play size={14} fill="currentColor" />
            {busy ? "Executing…" : "Validate and execute"}
          </button>
          {error && (
            <div className="equation-error" role="alert">
              <TriangleAlert size={15} />
              {error}
            </div>
          )}
        </div>
        <div className="equation-result-card" aria-live="polite">
          <span className="equation-step-label">EXECUTION EVIDENCE</span>
          <h2>{execution ? "Exact result" : "Awaiting a MathIR plan"}</h2>
          {execution ? (
            <>
              <div className="equation-standard">
                {execution.result_exact}
                {execution.result_unit ? ` ${execution.result_unit}` : ""}
              </div>
              {interpretation && (
                <div
                  className="mathir-usage"
                  aria-label="Model interpretation usage"
                >
                  <span>
                    {interpretation.provider} · {interpretation.model} · prompt{" "}
                    {interpretation.prompt_version}
                  </span>
                  <span>
                    {interpretation.usage.input_tokens +
                      interpretation.usage.output_tokens}{" "}
                    tokens · {interpretation.repair_attempts} repairs
                  </span>
                  <span>
                    {interpretation.estimated_cost_usd == null
                      ? "Cost estimate unavailable"
                      : `Estimated $${interpretation.estimated_cost_usd.toFixed(6)}`}
                  </span>
                </div>
              )}
              <div className="mathir-evidence-row">
                <span>Source hash</span>
                <code>{execution.source_sha256}</code>
              </div>
              <div className="mathir-evidence-row">
                <span>Numeric trace check</span>
                <b>{execution.verification_status}</b>
              </div>
              <p className="equation-scope">{execution.verification_note}</p>
              <section className="equation-steps">
                <span>CHECK EVIDENCE</span>
                <ul>
                  {execution.verification_checks.map((check) => (
                    <li key={check.node_id}>
                      <code>{check.node_id}</code> · {check.method} ·{" "}
                      {check.status}
                    </li>
                  ))}
                </ul>
              </section>
              <div className="mathir-evidence-row">
                <span>Constraints</span>
                <b>
                  {execution.constraints_checked} checked ·{" "}
                  {execution.constraints_passed ? "satisfied" : "failed"}
                </b>
              </div>
              <section className="equation-steps">
                <span>EXECUTION TRACE</span>
                <ol>
                  {execution.steps.map((step, index) => (
                    <li key={`${step.rule}-${index}`}>
                      <code>{step.expression}</code>
                      <small>
                        {step.rule} · exact {step.exact_value}
                      </small>
                    </li>
                  ))}
                </ol>
              </section>
              <section className="equation-steps">
                <span>ASSUMPTIONS</span>
                {execution.assumptions.length ? (
                  <>
                    <p className="mathir-review-needed">
                      Review required before treating these as facts.
                    </p>
                    <ul>
                      {execution.assumptions.map((assumption) => (
                        <li key={assumption.id}>{assumption.statement}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p>No assumptions declared in this plan.</p>
                )}
              </section>
              <div className="equation-scope">
                Exact execution confirms these operations only. It does not
                establish semantic correctness or an independent proof.
              </div>
            </>
          ) : (
            <p className="equation-empty">
              The sample uses a SHA-256-bound source, quoted quantity spans, and
              an explicit addition node. Invalid references, altered source and
              failed constraints are rejected.
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
