"use client";

import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CircleHelp,
  Play,
  TriangleAlert,
  X,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

type Verification = {
  matches: boolean;
  computed: {
    exact: string;
    approximate: string;
    result_unit: string | null;
    steps: { rule: string; exact_value: string }[];
  };
  expected_exact: string;
  verification: {
    status: string;
    method: string;
    independent: boolean;
    scope: string;
  };
};

const examples = [
  {
    expression: "0.1 + 0.2",
    expected: "3/10",
    label: "Equivalent decimal and fraction",
  },
  { expression: "35% of 240", expected: "84", label: "Percentage result" },
  { expression: "1/3 + 1/6", expected: "1/2", label: "Fraction arithmetic" },
  {
    expression: "2.5 km in meters",
    expected: "2500",
    unit: "m",
    label: "Converted quantity",
  },
];

export default function VerifyPage() {
  const [expression, setExpression] = useState(examples[0].expression);
  const [expected, setExpected] = useState(examples[0].expected);
  const [expectedUnit, setExpectedUnit] = useState("");
  const [result, setResult] = useState<Verification | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function verify() {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch("/api/math/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          expression,
          expected_answer: expected,
          ...(expectedUnit.trim()
            ? { expected_unit: expectedUnit.trim() }
            : {}),
        }),
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error?.message ?? "Verification request failed.");
      setResult(body as Verification);
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : "Verification service unavailable.";
      setError(
        message.includes("fetch")
          ? "Start the Rust engine with `make dev` to verify an answer."
          : message,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="verify-route">
      <header className="equation-route-head">
        <Link href="/" className="equation-back">
          <ArrowLeft size={15} /> Research workspace
        </Link>
        <span className="equation-local">LOCAL · EXACT ANSWER CHECK</span>
      </header>
      <section className="equation-intro">
        <div className="equation-kicker">
          <CircleHelp size={15} /> SOLUTION VERIFICATION
        </div>
        <h1>Check a proposed answer</h1>
        <p>
          Recompute the expression with exact rational arithmetic and compare it
          with a supplied answer. This checks the result only; it does not
          verify a derivation or interpretation.
        </p>
      </section>
      <p className="verify-step-link">
        <Link href="/verify/steps">
          Check a submitted sequence of arithmetic steps{" "}
          <ArrowUpRight size={13} />
        </Link>
      </p>
      <section className="verify-layout">
        <div className="equation-input-card">
          <label htmlFor="verify-expression">SUBMITTED EXPRESSION</label>
          <textarea
            id="verify-expression"
            value={expression}
            onChange={(event) => setExpression(event.target.value)}
            spellCheck={false}
          />
          <label htmlFor="verify-answer">PROPOSED ANSWER</label>
          <input
            id="verify-answer"
            value={expected}
            onChange={(event) => setExpected(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter")
                void verify();
            }}
          />
          <label htmlFor="verify-unit">EXPECTED UNIT · OPTIONAL</label>
          <input
            id="verify-unit"
            value={expectedUnit}
            onChange={(event) => setExpectedUnit(event.target.value)}
            placeholder="m"
          />
          <div className="equation-input-foot">
            <span>Use an exact expression such as `3/10` or `2500 m`.</span>
            <kbd>⌘ ↵</kbd>
          </div>
          <div className="equation-examples">
            <span>EXAMPLES</span>
            <div>
              {examples.map((item) => (
                <button
                  type="button"
                  key={item.label}
                  onClick={() => {
                    setExpression(item.expression);
                    setExpected(item.expected);
                    setExpectedUnit(item.unit ?? "");
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <button
            className="equation-run"
            type="button"
            onClick={() => void verify()}
            disabled={busy || !expression.trim() || !expected.trim()}
          >
            <Play size={14} fill="currentColor" />
            {busy ? "Checking…" : "Verify answer"}
          </button>
          {error && (
            <div className="equation-error" role="alert">
              <TriangleAlert size={15} />
              {error}
            </div>
          )}
        </div>
        <section className="equation-result-card" aria-live="polite">
          <span className="equation-step-label">COMPUTATION EVIDENCE</span>
          <h2>
            {result
              ? result.matches
                ? "Exact answers match"
                : "Answers differ"
              : "Awaiting a verification"}
          </h2>
          {result ? (
            <>
              <div
                className={`verify-status ${result.matches ? "match" : "mismatch"}`}
              >
                {result.matches ? <Check size={15} /> : <X size={15} />}{" "}
                {result.verification.status.replaceAll("_", " ")}
              </div>
              <div className="verify-values">
                <article>
                  <span>RECOMPUTED EXACT RESULT</span>
                  <code>
                    {result.computed.exact}
                    {result.computed.result_unit
                      ? ` ${result.computed.result_unit}`
                      : ""}
                  </code>
                  <small>≈ {result.computed.approximate}</small>
                </article>
                <article>
                  <span>PROPOSED ANSWER</span>
                  <code>
                    {result.expected_exact}
                    {expectedUnit.trim() ? ` ${expectedUnit.trim()}` : ""}
                  </code>
                </article>
              </div>
              <div className="equation-steps">
                <span>EVALUATION TRACE</span>
                <ol>
                  {result.computed.steps.map((step, index) => (
                    <li key={`${step.rule}-${index}`}>
                      <code>{step.exact_value}</code>
                      <small>{step.rule}</small>
                    </li>
                  ))}
                </ol>
              </div>
              <p className="verify-scope">
                {result.verification.scope} Independent verification: not
                performed.
              </p>
            </>
          ) : (
            <p className="equation-empty">
              The engine compares exact values. A match is not proof that the
              expression models the original problem.
            </p>
          )}
        </section>
      </section>
    </main>
  );
}
