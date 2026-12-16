"use client";

import { ArrowLeft, ArrowUpRight, History, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

type Run = {
  id: string;
  operation: string;
  status: string;
  created_at: string;
  duration_ms: number;
};
type RunList = { runs: Run[]; total: number; limit: number; offset: number };

export default function RunsPage() {
  const [data, setData] = useState<RunList | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/runs?limit=50", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error?.message ?? "Could not load run history");
      setData(result);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not load run history",
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetch("/api/runs?limit=50", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok)
          throw new Error(
            result.error?.message ?? "Could not load run history",
          );
        if (!cancelled) setData(result);
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load run history",
          );
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="runs-page">
      <Link className="runs-back" href="/">
        <ArrowLeft size={15} /> Overview
      </Link>
      <header className="runs-heading">
        <div>
          <span className="eyebrow">EXECUTION RECORDS</span>
          <h1>Run history</h1>
          <p>Deterministic API executions stored by this local orchestrator.</p>
        </div>
        <button
          className="runs-refresh"
          onClick={() => void load()}
          disabled={busy}
        >
          <RefreshCw size={14} />
          {busy ? "Loading" : "Refresh"}
        </button>
      </header>
      {error ? (
        <div className="runs-notice" role="alert">
          {error}
        </div>
      ) : null}
      {data && !data.runs.length ? (
        <section className="runs-empty">
          <History size={24} />
          <h2>No runs recorded</h2>
          <p>
            Execute an expression from the workbench to create a local run
            record.
          </p>
          <Link href="/">
            Open workbench <ArrowUpRight size={14} />
          </Link>
        </section>
      ) : null}
      {data && data.runs.length ? (
        <section className="runs-table-wrap">
          <div className="runs-table-meta">
            {data.total} run{data.total === 1 ? "" : "s"} recorded{" "}
            <span>Local ledger · private to this installation</span>
          </div>
          <table className="runs-table">
            <thead>
              <tr>
                <th>Operation</th>
                <th>Status</th>
                <th>Started</th>
                <th>Duration</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.runs.map((run) => (
                <tr key={run.id}>
                  <td>
                    <Link href={`/runs/${run.id}`}>{run.operation}</Link>
                    <small>{run.id}</small>
                  </td>
                  <td>
                    <span className={`run-state ${run.status}`}>
                      {run.status}
                    </span>
                  </td>
                  <td>{new Date(run.created_at).toLocaleString()}</td>
                  <td>{run.duration_ms} ms</td>
                  <td>
                    <Link
                      aria-label={`Inspect run ${run.id}`}
                      href={`/runs/${run.id}`}
                    >
                      <ArrowUpRight size={15} />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
      <p className="runs-footnote">
        Run records can contain submitted inputs and engine outputs. The history
        is unauthenticated local storage, not a hosted or multi-user service.
      </p>
    </main>
  );
}
