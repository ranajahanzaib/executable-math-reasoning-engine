"use client";

import { ArrowLeft, Play, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

type CheckedLine = {
  index: number;
  equation: string;
  status: string;
  error?: { message: string };
};
export default function VerifyEquationsPage() {
  const [text, setText] = useState("2x + 2 = 0\nx + 1 = 0\nx = 1");
  const [lines, setLines] = useState<CheckedLine[] | null>(null);
  const [firstInvalid, setFirstInvalid] = useState<number | null>(null);
  const [scope, setScope] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function check() {
    setBusy(true);
    setError("");
    setLines(null);
    try {
      const equations = text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      const response = await fetch("/api/math/verify-equation-steps", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ equations }),
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error?.message ?? "Equation check failed.");
      setLines(body.steps);
      setFirstInvalid(body.first_invalid_step);
      setScope(body.scope);
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : "Verification service unavailable.";
      setError(
        message.includes("fetch")
          ? "Start the Rust engine with `make dev` to compare equation lines."
          : message,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="verify-route">
      <header className="equation-route-head">
        <Link href="/verify/steps" className="equation-back">
          <ArrowLeft size={15} /> Arithmetic step check
        </Link>
        <span className="equation-local">LOCAL · POLYNOMIAL EQUIVALENCE</span>
      </header>
      <section className="equation-intro">
        <div className="equation-kicker">SOLUTION TRANSFORMATION CHECK</div>
        <h1>Compare equation lines</h1>
        <p>
          Enter one equation per line. Supported linear and quadratic polynomial
          equations are checked for exact equivalence by polynomial scaling.
        </p>
      </section>
      <section className="equation-input-card step-editor">
        <label htmlFor="equation-sequence">EQUATION SEQUENCE</label>
        <textarea
          id="equation-sequence"
          className="equation-sequence"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setLines(null);
          }}
          spellCheck={false}
        />
        <button
          className="equation-run"
          type="button"
          onClick={() => void check()}
          disabled={busy}
        >
          <Play size={14} />
          {busy ? "Checking…" : "Check equivalence"}
        </button>
        {error && (
          <div className="equation-error" role="alert">
            <TriangleAlert size={15} />
            {error}
          </div>
        )}
        {lines && (
          <ol className="equation-line-results">
            {lines.map((line) => (
              <li key={line.index} className={line.status}>
                <code>{line.equation}</code>
                <span>{line.status.replaceAll("_", " ")}</span>
                {line.index === firstInvalid && (
                  <b>First changed solution set</b>
                )}
                {line.error && <small>{line.error.message}</small>}
              </li>
            ))}
          </ol>
        )}
        {scope && <p className="verify-scope">{scope}</p>}
      </section>
    </main>
  );
}
