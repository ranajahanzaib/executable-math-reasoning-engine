"use client";

import { ArrowLeft, Copy, Play, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import ExecutionGraphView, { type ExecutionGraph } from "./ExecutionGraph";

type Run = {
  id: string;
  operation: string;
  status: string;
  created_at: string;
  duration_ms: number;
  input: unknown;
  output: unknown;
};

export default function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState("");
  const [graph, setGraph] = useState<ExecutionGraph | null>(null);
  const [graphError, setGraphError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`/api/runs/${id}`, { cache: "no-store" })
      .then(async (response) => {
        const value = await response.json();
        if (!response.ok)
          throw new Error(value.error?.message ?? "Could not load run");
        setRun(value);
      })
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : "Could not load run"),
      );
  }, [id]);

  useEffect(() => {
    fetch(`/api/runs/${id}/graph`, { cache: "no-store" })
      .then(async (response) => {
        const value = await response.json();
        if (!response.ok)
          throw new Error(
            value.error?.message ?? "No graph is available for this run",
          );
        setGraph(value);
      })
      .catch((cause: unknown) =>
        setGraphError(
          cause instanceof Error
            ? cause.message
            : "No graph is available for this run",
        ),
      );
  }, [id]);

  async function replay() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/runs/${id}/replay`, {
        method: "POST",
      });
      const value = await response.json();
      if (!response.ok)
        throw new Error(value.error?.message ?? "Replay failed");
      router.push(`/runs/${response.headers.get("x-run-id")}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Replay failed");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (
      !window.confirm(
        "Delete this run and remove its record from the local ledger?",
      )
    )
      return;
    const response = await fetch(`/api/runs/${id}`, { method: "DELETE" });
    if (response.ok) router.push("/runs");
    else {
      const value = await response.json();
      setError(value.error?.message ?? "Could not delete run");
    }
  }

  const copy = (value: unknown) =>
    navigator.clipboard.writeText(JSON.stringify(value, null, 2));
  return (
    <main className="runs-page">
      <Link className="runs-back" href="/runs">
        <ArrowLeft size={15} /> Run history
      </Link>
      <header className="runs-heading">
        <div>
          <span className="eyebrow">EXECUTION INSPECTOR</span>
          <h1>{run ? `${run.operation} run` : "Run details"}</h1>
          <p>{run?.id ?? id}</p>
        </div>
        <div className="runs-actions">
          <button
            className="runs-refresh"
            onClick={() => void replay()}
            disabled={busy || !run}
          >
            <Play size={14} />
            {busy ? "Replaying" : "Replay"}
          </button>
          <button
            className="runs-delete"
            onClick={() => void remove()}
            disabled={!run}
          >
            <Trash2 size={14} /> Delete
          </button>
        </div>
      </header>
      {error ? (
        <div className="runs-notice" role="alert">
          {error}
        </div>
      ) : null}
      {run ? (
        <>
          <section className="run-facts">
            <div>
              <small>STATUS</small>
              <b>{run.status}</b>
            </div>
            <div>
              <small>STARTED</small>
              <b>{new Date(run.created_at).toLocaleString()}</b>
            </div>
            <div>
              <small>DURATION</small>
              <b>{run.duration_ms} ms</b>
            </div>
          </section>
          {graph ? (
            <ExecutionGraphView graph={graph} />
          ) : (
            <p className="runs-loading">
              {graphError || "Loading execution graph…"}
            </p>
          )}
          <section className="run-payload">
            <header>
              <h2>Submitted input</h2>
              <button
                aria-label="Copy input"
                onClick={() => void copy(run.input)}
              >
                <Copy size={14} />
              </button>
            </header>
            <pre>{JSON.stringify(run.input, null, 2)}</pre>
          </section>
          <section className="run-payload">
            <header>
              <h2>Engine response</h2>
              <button
                aria-label="Copy engine response"
                onClick={() => void copy(run.output)}
              >
                <Copy size={14} />
              </button>
            </header>
            <pre>{JSON.stringify(run.output, null, 2)}</pre>
          </section>
        </>
      ) : !error ? (
        <p className="runs-loading">Loading run details…</p>
      ) : null}
    </main>
  );
}
