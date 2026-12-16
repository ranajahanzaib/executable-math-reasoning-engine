"use client";

import { AlertTriangle, ArrowLeft, ArrowUpRight, Search } from "lucide-react";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Failure = {
  run_id: string;
  operation: string;
  created_at: string;
  duration_ms: number;
  category: string;
  error_code?: string;
  message?: string;
  input: unknown;
  output: unknown;
};
type FailureList = {
  failures: Failure[];
  total: number;
  limit: number;
  offset: number;
  categories: Record<string, number>;
};

export default function ErrorsPage() {
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<FailureList | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (search = appliedQuery, start = offset) => {
      setBusy(true);
      try {
        const params = new URLSearchParams({
          limit: "5",
          offset: String(start),
          q: search,
        });
        const response = await fetch(`/api/errors?${params}`, {
          cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok)
          throw new Error(
            result.error?.message ?? "Could not load failure records",
          );
        setData(result);
        setError("");
      } catch (cause) {
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not load failure records",
        );
      } finally {
        setBusy(false);
      }
    },
    [appliedQuery, offset],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function search(event: FormEvent) {
    event.preventDefault();
    setAppliedQuery(query.trim());
    setOffset(0);
  }

  return (
    <main className="runs-page error-page">
      <Link className="runs-back" href="/">
        <ArrowLeft size={15} /> Overview
      </Link>
      <header className="runs-heading">
        <div>
          <span className="eyebrow">ERROR ANALYSIS</span>
          <h1>Failure cases</h1>
          <p>
            Search failed local engine runs and inspect their complete request
            and response records.
          </p>
        </div>
        <span className="dataset-count">
          <AlertTriangle size={14} />
          {data?.total ?? "—"} failures
        </span>
      </header>
      <form className="error-search" onSubmit={search}>
        <label htmlFor="failure-query">
          Search operation, error code, message, input, or output
        </label>
        <div>
          <Search size={15} />
          <input
            id="failure-query"
            value={query}
            maxLength={256}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="e.g. division_by_zero"
          />
          <button className="runs-refresh" disabled={busy}>
            {busy ? "Searching…" : "Search"}
          </button>
        </div>
      </form>
      {error && (
        <div className="runs-notice" role="alert">
          {error}
        </div>
      )}
      {data && (
        <section className="failure-categories" aria-label="Failure categories">
          <div>
            <b>Recorded failure categories</b>
            <span>Counts cover all local failed runs</span>
          </div>
          {Object.entries(data.categories)
            .sort((a, b) => b[1] - a[1])
            .map(([category, count]) => (
              <div className="failure-category" key={category}>
                <span>{category}</span>
                <b>{count}</b>
                <i
                  style={{
                    width: `${Math.max(3, Math.round((count / Math.max(data.total, 1)) * 100))}%`,
                  }}
                />
              </div>
            ))}
          <small>
            Classification uses recognized deterministic engine error codes.
            Unrecognized failures remain Unclassified.
          </small>
        </section>
      )}
      {data && !data.failures.length && (
        <section className="runs-empty">
          <AlertTriangle size={24} />
          <h2>No matching failures</h2>
          <p>
            Failed engine requests recorded by this local orchestrator will
            appear here.
          </p>
        </section>
      )}
      {data?.failures.map((failure) => (
        <article className="failure-card" key={failure.run_id}>
          <header>
            <div>
              <span className="failure-code">{failure.category}</span>
              <b>{failure.operation}</b>
            </div>
            <time>
              {new Date(failure.created_at).toLocaleString()} ·{" "}
              {failure.duration_ms} ms
            </time>
          </header>
          {failure.error_code && (
            <code className="failure-raw-code">{failure.error_code}</code>
          )}
          {failure.message && <p>{failure.message}</p>}
          <details>
            <summary>Complete reproducible record</summary>
            <div className="failure-payload">
              <section>
                <b>Request</b>
                <pre>{JSON.stringify(failure.input, null, 2)}</pre>
              </section>
              <section>
                <b>Response</b>
                <pre>{JSON.stringify(failure.output, null, 2)}</pre>
              </section>
            </div>
          </details>
          <footer>
            <Link href={`/runs/${failure.run_id}`}>
              Open run record <ArrowUpRight size={13} />
            </Link>
            <code>{failure.run_id}</code>
          </footer>
        </article>
      ))}
      {data && data.total > 5 && (
        <div className="dataset-pagination">
          <button
            className="runs-refresh"
            disabled={offset <= 0 || busy}
            onClick={() => setOffset(Math.max(0, offset - 5))}
          >
            Previous
          </button>
          <span>
            {offset + 1}–{Math.min(offset + 5, data.total)} of {data.total}
          </span>
          <button
            className="runs-refresh"
            disabled={offset + 5 >= data.total || busy}
            onClick={() => setOffset(offset + 5)}
          >
            Next
          </button>
        </div>
      )}
      <p className="runs-footnote">
        Failure records can contain private submitted data. They are stored in
        the local run ledger; this explorer is unauthenticated.
      </p>
    </main>
  );
}
