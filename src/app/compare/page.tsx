"use client";

import { ArrowLeft, GitCompareArrows, Play, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

type CandidateResult = {
  ok: boolean;
  result?: {
    expression: string;
    exact: string;
    approximate: string;
    result_unit: string | null;
    steps: { rule: string; exact_value: string }[];
  };
  error?: { code: string; message: string };
};
type CompareResult = {
  agreement: boolean;
  comparison: string;
  independent_verification: boolean;
  candidates: CandidateResult[];
};

export default function ComparePage() {
  const [expressions, setExpressions] = useState(["1/3 + 1/6", "0.5"]);
  const [result, setResult] = useState<CompareResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function update(index: number, value: string) {
    setExpressions((current) =>
      current.map((expression, i) => (i === index ? value : expression)),
    );
  }

  async function compare() {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch("/api/math/compare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expressions }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error?.message ?? "Comparison failed.");
      setResult(data as CompareResult);
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "Comparison failed.";
      setError(
        message.includes("fetch")
          ? "Start the Rust engine with `make dev` to compare expressions."
          : message,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="compare-route">
      <header className="equation-route-head">
        <Link className="equation-back" href="/">
          <ArrowLeft size={15} /> Back to workbench
        </Link>
        <span className="equation-local">LOCAL · EXACT RESULT COMPARISON</span>
      </header>
      <section className="compare-intro">
        <div className="equation-kicker">
          <GitCompareArrows size={14} /> SOLUTION COMPARISON
        </div>
        <h1>Compare calculation paths</h1>
        <p>
          Enter two or more expressions to compare their exact results and
          units. Agreement does not establish that a path correctly represents a
          word problem.
        </p>
      </section>
      <section className="compare-layout" aria-label="Expression candidates">
        <div className="compare-inputs">
          {expressions.map((expression, index) => (
            <div className="compare-input" key={index}>
              <label htmlFor={`candidate-${index}`}>
                CANDIDATE {String(index + 1).padStart(2, "0")}
              </label>
              <textarea
                id={`candidate-${index}`}
                value={expression}
                onChange={(event) => update(index, event.target.value)}
                spellCheck={false}
                aria-label={`Candidate expression ${index + 1}`}
              />
              {expressions.length > 2 && (
                <button
                  type="button"
                  className="compare-remove"
                  onClick={() =>
                    setExpressions((current) =>
                      current.filter((_, i) => i !== index),
                    )
                  }
                  aria-label={`Remove candidate ${index + 1}`}
                >
                  <Trash2 size={14} /> Remove
                </button>
              )}
            </div>
          ))}
          <div className="compare-controls">
            <button
              type="button"
              className="compare-add"
              disabled={expressions.length >= 8}
              onClick={() => setExpressions((current) => [...current, ""])}
            >
              <Plus size={14} /> Add expression
            </button>
            <button
              type="button"
              className="equation-run"
              onClick={compare}
              disabled={busy || expressions.length < 2}
            >
              <Play size={14} />
              {busy ? "Comparing…" : "Compare results"}
            </button>
          </div>
          {error && (
            <div className="equation-error" role="alert">
              {error}
            </div>
          )}
        </div>
        <section
          className="equation-result-card compare-results"
          aria-live="polite"
        >
          <span className="equation-step-label">COMPARISON RESULT</span>
          <h2>
            {result
              ? result.agreement
                ? "Exact results agree"
                : "Results differ"
              : "Awaiting expressions"}
          </h2>
          {result ? (
            <>
              <div
                className={`compare-status ${result.agreement ? "agrees" : "differs"}`}
              >
                {result.comparison.replaceAll("_", " ")}
              </div>
              <div className="compare-candidates">
                {result.candidates.map((candidate, index) => (
                  <article className="compare-result" key={index}>
                    <span>CANDIDATE {String(index + 1).padStart(2, "0")}</span>
                    {candidate.ok && candidate.result ? (
                      <>
                        <code>
                          {candidate.result.exact}
                          {candidate.result.result_unit
                            ? ` ${candidate.result.result_unit}`
                            : ""}
                        </code>
                        <small>≈ {candidate.result.approximate}</small>
                        <small>
                          {candidate.result.steps.length} evaluated steps
                        </small>
                      </>
                    ) : (
                      <p role="alert">
                        {candidate.error?.message ??
                          "Candidate could not be evaluated."}
                      </p>
                    )}
                  </article>
                ))}
              </div>
              <p className="compare-scope">
                Deterministic evaluations use the same Rust engine. This
                comparison is not an independent check and does not validate
                interpretation, assumptions, or solution completeness.
              </p>
            </>
          ) : (
            <p className="equation-empty">
              Each candidate is evaluated exactly. Invalid candidates remain
              visible in the comparison.
            </p>
          )}
        </section>
      </section>
    </main>
  );
}
