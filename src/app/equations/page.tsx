"use client";

import { ArrowLeft, Play, Sigma, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

type EquationRoot = { exact: string; approximate?: string | null };
type EquationResult = {
  equation: string;
  standard_form: string;
  degree: number | null;
  status: string;
  roots: EquationRoot[];
  steps: string[];
  domain_restrictions: string[];
};

const examples = [
  "2x + 5 = 17",
  "x^2 - 5x + 6 = 0",
  "x^2 - 2 = 0",
  "x^2 + 1 = 0",
];

export default function EquationsPage() {
  const [equation, setEquation] = useState(examples[0]);
  const [result, setResult] = useState<EquationResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function solve() {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch("/api/math/solve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ equation }),
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error?.message ?? "Equation could not be solved.");
      setResult(body.solution);
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : "Equation service unavailable.";
      setError(
        message.includes("fetch")
          ? "Start the Rust engine with `make dev` to solve equations."
          : message,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="equation-route">
      <header className="equation-route-head">
        <Link href="/" className="equation-back">
          <ArrowLeft size={15} /> Research workspace
        </Link>
        <span className="equation-local">
          LOCAL · REAL POLYNOMIALS THROUGH DEGREE 2
        </span>
      </header>
      <section className="equation-intro">
        <div className="equation-kicker">
          <Sigma size={15} /> SYMBOLIC WORKSPACE
        </div>
        <h1>Equation solver</h1>
        <p>
          Solve supported linear and quadratic equations with rational
          coefficients. Review the exact form and each transformation.
        </p>
      </section>
      <section className="equation-layout">
        <div className="equation-input-card">
          <label htmlFor="equation-input">EQUATION</label>
          <textarea
            id="equation-input"
            value={equation}
            onChange={(event) => setEquation(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter")
                void solve();
            }}
            aria-label="Equation to solve"
          />
          <div className="equation-input-foot">
            <span>Use `^2` for squares and `=` between sides.</span>
            <kbd>⌘ ↵</kbd>
          </div>
          <div className="equation-examples">
            <span>EXAMPLES</span>
            <div>
              {examples.map((sample) => (
                <button
                  type="button"
                  key={sample}
                  onClick={() => setEquation(sample)}
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>
          <button
            className="equation-run"
            type="button"
            onClick={() => void solve()}
            disabled={busy || !equation.trim()}
          >
            <Play size={14} fill="currentColor" />
            {busy ? "Solving…" : "Solve equation"}
          </button>
          {error && (
            <div className="equation-error" role="alert">
              <TriangleAlert size={15} />
              {error}
            </div>
          )}
        </div>
        <div className="equation-result-card" aria-live="polite">
          <span className="equation-step-label">SOLUTION</span>
          <h2>{result ? "Result" : "Waiting for an equation"}</h2>
          {result ? (
            <>
              <div className="equation-standard">{result.standard_form}</div>
              <div
                className={`equation-status ${result.status === "no_real_solution" || result.status === "no_solution" ? "equation-status-empty" : ""}`}
              >
                {result.status.replaceAll("_", " ")}
              </div>
              <div className="equation-roots">
                <span>REAL SOLUTIONS</span>
                {result.roots.length ? (
                  result.roots.map((root, index) => (
                    <div
                      className="equation-root"
                      key={`${root.exact}-${index}`}
                    >
                      <code>x = {root.exact}</code>
                      {root.approximate && <small>≈ {root.approximate}</small>}
                    </div>
                  ))
                ) : (
                  <p>No real roots.</p>
                )}
              </div>
              {result.steps.length > 0 && (
                <div className="equation-steps">
                  <span>TRANSFORMATION STEPS</span>
                  <ol>
                    {result.steps.map((step, index) => (
                      <li key={`${step}-${index}`}>{step}</li>
                    ))}
                  </ol>
                </div>
              )}
              <div className="equation-scope">
                Real polynomial solving only. Rational functions and domain
                restrictions are not yet supported; complex roots are not
                returned.
              </div>
            </>
          ) : (
            <p className="equation-empty">
              Try one of the examples to see the exact solution and working.
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
