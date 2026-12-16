"use client";

import { ArrowLeft, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

type Result = {
  example_id: string;
  prediction: string;
  exact_match: boolean;
  numeric_equivalent: boolean;
  inference_latency_ms: number;
  assumption_review_required: boolean;
  inference_cost_usd?: number;
};
type Job = {
  id: string;
  dataset_id: string;
  model: string;
  mode: string;
  split?: string;
  dataset_revision?: string;
  prompt_version?: string;
  status: string;
  created_at: string;
  progress: number;
  total: number;
  error?: string;
  metrics?: {
    eligible_answer_examples: number;
    exact_answer_accuracy: number | null;
    numeric_equivalence_accuracy: number | null;
    numeric_equivalence_confidence_interval_95: [number, number] | null;
    total_inference_cost_usd?: number;
    average_inference_latency_ms?: number;
    assumption_review_required_count?: number;
  };
  results?: Record<string, Result>;
};

export default function BenchmarkDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    async function load() {
      try {
        const response = await fetch(`/api/benchmarks/${id}`, {
          cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok)
          throw new Error(result.error?.message ?? "Could not load benchmark");
        if (!active) return;
        setJob(result);
        setError("");
        if (result.status === "queued" || result.status === "running")
          timer = window.setTimeout(load, 1000);
      } catch (cause) {
        if (!active) return;
        setError(
          cause instanceof Error ? cause.message : "Could not load benchmark",
        );
      }
    }
    timer = window.setTimeout(load, 0);
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [id]);

  const rows = Object.entries(job?.results ?? {}).sort(
    ([a], [b]) => Number(a) - Number(b),
  );
  return (
    <main className="runs-page benchmark-page">
      <Link className="runs-back" href="/benchmarks">
        <ArrowLeft size={15} /> Benchmarks
      </Link>
      <header className="runs-heading">
        <div>
          <span className="eyebrow">BENCHMARK RECORD</span>
          <h1>
            {job
              ? `${job.dataset_id}${job.split ? ` · ${job.split}` : ""}`
              : "Benchmark details"}
          </h1>
          <p>
            Model: {job?.model ?? "Loading…"} · Prompt:{" "}
            {job?.prompt_version ?? "—"} ·{" "}
            {job?.dataset_revision ?? "Caller supplied predictions"}
          </p>
        </div>
        <span className={`run-state ${job?.status ?? "running"}`}>
          {job?.status ?? "loading"}
        </span>
      </header>
      {error && (
        <div className="runs-notice" role="alert">
          {error}
        </div>
      )}
      {job && (
        <>
          <section className="benchmark-facts">
            <div>
              <small>JOB ID</small>
              <code>{job.id}</code>
            </div>
            <div>
              <small>PROGRESS</small>
              <b>
                {job.progress} / {job.total}
              </b>
            </div>
            <div>
              <small>STARTED</small>
              <b>{new Date(job.created_at).toLocaleString()}</b>
            </div>
          </section>
          {job.metrics && (
            <section className="benchmark-metrics benchmark-detail-metrics">
              <div>
                <small>ELIGIBLE ANSWERS</small>
                <b>{job.metrics.eligible_answer_examples}</b>
              </div>
              <div>
                <small>EXACT STRING ACCURACY</small>
                <b>
                  {job.metrics.exact_answer_accuracy == null
                    ? "Unavailable"
                    : `${(job.metrics.exact_answer_accuracy * 100).toFixed(1)}%`}
                </b>
              </div>
              <div>
                <small>NUMERIC EQUIVALENCE</small>
                <b>
                  {job.metrics.numeric_equivalence_accuracy == null
                    ? "Unavailable"
                    : `${(job.metrics.numeric_equivalence_accuracy * 100).toFixed(1)}%`}
                </b>
                {job.metrics.numeric_equivalence_confidence_interval_95 && (
                  <small>
                    95% Wilson interval:{" "}
                    {(
                      job.metrics
                        .numeric_equivalence_confidence_interval_95[0] * 100
                    ).toFixed(1)}
                    –
                    {(
                      job.metrics
                        .numeric_equivalence_confidence_interval_95[1] * 100
                    ).toFixed(1)}
                    %
                  </small>
                )}
              </div>
            </section>
          )}
          {job.error && <div className="runs-notice">{job.error}</div>}
          {rows.length ? (
            <section className="runs-table-wrap benchmark-result-table">
              <div className="runs-table-meta">
                Checkpointed predictions{" "}
                <span>{rows.length} completed examples</span>
              </div>
              <table className="runs-table">
                <thead>
                  <tr>
                    <th>Example</th>
                    <th>Exact prediction</th>
                    <th>Exact match</th>
                    <th>Numeric match</th>
                    <th>Latency</th>
                    <th>Review</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([index, result]) => (
                    <tr key={index}>
                      <td>{result.example_id}</td>
                      <td>
                        <code>{result.prediction}</code>
                      </td>
                      <td>{result.exact_match ? "Yes" : "No"}</td>
                      <td>{result.numeric_equivalent ? "Yes" : "No"}</td>
                      <td>{result.inference_latency_ms} ms</td>
                      <td>
                        {result.assumption_review_required ? "Required" : "No"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : (
            <section className="runs-empty">
              <RefreshCw size={22} />
              <h2>
                {job.status === "completed"
                  ? "No per-example predictions"
                  : "No checkpoints yet"}
              </h2>
              <p>
                {job.mode === "score_predictions"
                  ? "Imported prediction scoring stores aggregate metrics; per-example model inference results are not generated in this mode."
                  : "Completed model predictions will appear here as the job checkpoints them."}
              </p>
            </section>
          )}
        </>
      )}
    </main>
  );
}
