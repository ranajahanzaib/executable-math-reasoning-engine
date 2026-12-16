"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Play,
  Plus,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

type Step = {
  expression: string;
  proposed_result: string;
  explanation: string;
};
type Result = {
  index: number;
  expression: string;
  proposed_result: string;
  computed_exact?: string;
  status: "matches" | "mismatch" | "unverifiable";
  error?: { message: string };
};

export default function VerifyStepsPage() {
  const [steps, setSteps] = useState<Step[]>([
    {
      expression: "2 + 2",
      proposed_result: "4",
      explanation: "Add the two quantities.",
    },
    {
      expression: "4 * 3",
      proposed_result: "11",
      explanation: "Multiply by three.",
    },
  ]);
  const [results, setResults] = useState<Result[] | null>(null);
  const [firstInvalid, setFirstInvalid] = useState<number | null>(null);
  const [scope, setScope] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function update(index: number, field: keyof Step, value: string) {
    setSteps((current) =>
      current.map((step, i) =>
        i === index ? { ...step, [field]: value } : step,
      ),
    );
    setResults(null);
  }
  function move(index: number, offset: number) {
    const target = index + offset;
    if (target < 0 || target >= steps.length) return;
    setSteps((current) => {
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setResults(null);
  }
  async function check() {
    setBusy(true);
    setError("");
    setResults(null);
    try {
      const response = await fetch("/api/math/verify-steps", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ steps }),
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error?.message ?? "Step check failed.");
      setResults(body.steps);
      setFirstInvalid(body.first_invalid_step);
      setScope(body.scope);
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : "Verification service unavailable.";
      setError(
        message.includes("fetch")
          ? "Start the Rust engine with `make dev` to check solution steps."
          : message,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="verify-route">
      <header className="equation-route-head">
        <Link href="/verify" className="equation-back">
          <ArrowLeft size={15} /> Answer check
        </Link>
        <span className="equation-local">LOCAL · STEP ARITHMETIC CHECK</span>
      </header>
      <section className="equation-intro">
        <div className="equation-kicker">
          <Play size={14} /> SOLUTION VERIFICATION
        </div>
        <h1>Check calculation steps</h1>
        <p>
          Enter each arithmetic expression and its proposed result. The engine
          identifies the first arithmetic mismatch; it does not prove that
          successive lines are equivalent algebraic transformations.
        </p>
      </section>
      <p className="verify-step-link">
        <Link href="/verify/equations">
          Check equivalence between supported equation lines{" "}
          <ArrowDown size={13} />
        </Link>
      </p>
      <section className="equation-input-card step-editor">
        {steps.map((step, index) => (
          <article
            className={`step-edit-row ${firstInvalid !== null && index > firstInvalid ? "step-downstream" : ""}`}
            key={index}
          >
            <div className="step-edit-head">
              <b>STEP {String(index + 1).padStart(2, "0")}</b>
              <div>
                <button
                  type="button"
                  aria-label={`Move step ${index + 1} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Move step ${index + 1} down`}
                  disabled={index === steps.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Delete step ${index + 1}`}
                  disabled={steps.length === 1}
                  onClick={() => {
                    setSteps((current) =>
                      current.filter((_, i) => i !== index),
                    );
                    setResults(null);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
            <label htmlFor={`step-expression-${index}`}>
              ARITHMETIC EXPRESSION
            </label>
            <input
              id={`step-expression-${index}`}
              value={step.expression}
              onChange={(e) => update(index, "expression", e.target.value)}
            />
            <label htmlFor={`step-result-${index}`}>PROPOSED RESULT</label>
            <input
              id={`step-result-${index}`}
              value={step.proposed_result}
              onChange={(e) => update(index, "proposed_result", e.target.value)}
            />
            <label htmlFor={`step-explanation-${index}`}>
              EXPLANATION · OPTIONAL
            </label>
            <input
              id={`step-explanation-${index}`}
              value={step.explanation}
              onChange={(e) => update(index, "explanation", e.target.value)}
            />
            {results?.[index] && (
              <div
                className={`step-check ${results[index].status}`}
                role="status"
              >
                <span>
                  {results[index].status === "matches"
                    ? "Matches"
                    : results[index].status === "mismatch"
                      ? "Mismatch"
                      : "Cannot evaluate"}
                </span>
                {results[index].computed_exact && (
                  <code>Engine result: {results[index].computed_exact}</code>
                )}
                {results[index].error && (
                  <small>{results[index].error.message}</small>
                )}
                {firstInvalid === index && <b>First invalid arithmetic step</b>}
                {firstInvalid !== null && index > firstInvalid && (
                  <b>
                    Potentially affected by the earlier mismatch; correct that
                    step and check the sequence again.
                  </b>
                )}
              </div>
            )}
          </article>
        ))}
        <div className="step-controls">
          <button
            type="button"
            className="compare-add"
            disabled={steps.length >= 32}
            onClick={() => {
              setSteps((current) => [
                ...current,
                { expression: "", proposed_result: "", explanation: "" },
              ]);
              setResults(null);
            }}
          >
            <Plus size={14} /> Add step
          </button>
          <button
            type="button"
            className="equation-run"
            disabled={busy || steps.length === 0}
            onClick={() => void check()}
          >
            <Play size={14} />
            {busy ? "Checking…" : "Check steps"}
          </button>
        </div>
        {error && (
          <div className="equation-error" role="alert">
            <TriangleAlert size={15} />
            {error}
          </div>
        )}
        {scope && (
          <p className="verify-scope">
            {scope} Independent verification is not performed.
          </p>
        )}
      </section>
    </main>
  );
}
