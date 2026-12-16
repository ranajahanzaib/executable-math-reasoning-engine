"use client";

import {
  Activity,
  ArrowLeft,
  ChartNoAxesCombined,
  RefreshCw,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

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
  metrics?: {
    examples_received: number;
    eligible_answer_examples: number;
    exact_answer_correct: number;
    exact_answer_accuracy: number | null;
    numeric_equivalence_correct: number;
    numeric_equivalence_accuracy: number | null;
    numeric_equivalence_confidence_interval_95: [number, number] | null;
    total_inference_latency_ms?: number;
    average_inference_latency_ms?: number;
    total_inference_cost_usd?: number;
    interpretation_failures?: number;
    assumption_review_required_count?: number;
  };
  error?: string;
};

export default function BenchmarksPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [datasetID, setDatasetID] = useState("local-evaluation");
  const [mode, setMode] = useState<"score_predictions" | "interpretation">(
    "score_predictions",
  );
  const [split, setSplit] = useState("test");
  const [limit, setLimit] = useState(100);
  const [model, setModel] = useState("recorded-predictions");
  const [text, setText] = useState(
    '{"example_id":"sample-1","reference_answer":"3/10","prediction":"0.3"}',
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/benchmarks?limit=50", {
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error?.message ?? "Could not load scoring jobs");
      setJobs(result.benchmarks ?? []);
      setError("");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not load scoring jobs",
      );
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    if (
      !jobs.some((job) => job.status === "queued" || job.status === "running")
    )
      return;
    const timer = window.setInterval(() => void load(), 1000);
    return () => window.clearInterval(timer);
  }, [jobs, load]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const payload =
        mode === "interpretation"
          ? { mode, dataset_id: datasetID, split, limit }
          : {
              mode,
              dataset_id: datasetID,
              model,
              examples: text
                .split(/\r?\n/)
                .filter((line) => line.trim())
                .map((line) => JSON.parse(line)),
            };
      const response = await fetch("/api/benchmarks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error?.message ?? "Could not start scoring job");
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Invalid JSONL predictions",
      );
    } finally {
      setBusy(false);
    }
  }

  async function cancel(job: Job) {
    try {
      const response = await fetch(`/api/benchmarks/${job.id}/cancel`, {
        method: "POST",
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error?.message ?? "Could not cancel job");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not cancel job");
    }
  }

  return (
    <main className="runs-page benchmark-page">
      <Link className="runs-back" href="/">
        <ArrowLeft size={15} /> Overview
      </Link>
      <header className="runs-heading">
        <div>
          <span className="eyebrow">RESEARCH EVALUATION</span>
          <h1>Benchmark jobs</h1>
          <p>
            Score supplied predictions or run MathIR interpretation on a
            bounded, locally ingested split.
          </p>
        </div>
        <button className="runs-refresh" onClick={() => void load()}>
          <RefreshCw size={14} />
          Refresh
        </button>
      </header>
      {error && (
        <div className="runs-notice" role="alert">
          {error}
        </div>
      )}
      <form className="benchmark-form" onSubmit={submit}>
        <label>
          Job type
          <select
            value={mode}
            onChange={(event) => setMode(event.target.value as typeof mode)}
          >
            <option value="score_predictions">
              Score supplied predictions
            </option>
            <option value="interpretation">
              Run local dataset interpretation
            </option>
          </select>
        </label>
        <div className="benchmark-form-fields">
          <label>
            {mode === "interpretation" ? "Local dataset ID" : "Dataset label"}
            <input
              value={datasetID}
              onChange={(event) => setDatasetID(event.target.value)}
              maxLength={128}
              required
            />
          </label>
          {mode === "interpretation" ? (
            <>
              <label>
                Split
                <input
                  value={split}
                  onChange={(event) => setSplit(event.target.value)}
                  maxLength={32}
                  required
                />
              </label>
              <label>
                Maximum examples
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={limit}
                  onChange={(event) => setLimit(Number(event.target.value))}
                  required
                />
              </label>
            </>
          ) : (
            <label>
              Model label
              <input
                value={model}
                onChange={(event) => setModel(event.target.value)}
                maxLength={128}
                required
              />
            </label>
          )}
        </div>
        {mode === "interpretation" ? (
          <p>
            The configured provider generates MathIR plans; Rust validates and
            executes each plan. Reference answers stay local. Up to 500
            questions are read from the selected local split and sent to the
            configured provider. Check your dataset and provider terms before
            starting; usage may incur costs.
          </p>
        ) : (
          <label>
            Prediction records{" "}
            <span>
              One JSON object per line: <code>example_id</code>,{" "}
              <code>reference_answer</code>, <code>prediction</code>
            </span>
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={8}
              spellCheck={false}
            />
          </label>
        )}
        <button className="runs-refresh" disabled={busy}>
          {busy ? "Submitting…" : "Queue benchmark job"}
        </button>
        {mode === "score_predictions" && (
          <p>
            Labels and reference answers come from the submitted data and are
            not checked against an ingested dataset.
          </p>
        )}
      </form>
      <section className="benchmark-jobs">
        <div className="runs-table-meta">
          Local scoring jobs <span>Up to 2 workers · private local ledger</span>
        </div>
        {!jobs.length ? (
          <div className="runs-empty">
            <ChartNoAxesCombined size={24} />
            <h2>No scoring jobs</h2>
            <p>
              Submit a small prediction file to calculate exact and
              numeric-equivalence scores.
            </p>
          </div>
        ) : (
          jobs.map((job) => (
            <article className="benchmark-job" key={job.id}>
              <div className="benchmark-job-head">
                <div>
                  <b>
                    <Link href={`/benchmarks/${job.id}`}>
                      {job.dataset_id}
                      {job.split ? ` · ${job.split}` : ""}
                    </Link>
                  </b>
                  <small>
                    {job.mode} · {job.model} · {job.id}
                  </small>
                </div>
                <span className={`run-state ${job.status}`}>{job.status}</span>
              </div>
              <div className="benchmark-progress">
                <i
                  style={{
                    width: `${job.total ? Math.min(100, (job.progress / job.total) * 100) : 0}%`,
                  }}
                />
              </div>
              <div className="benchmark-job-meta">
                <span>
                  {job.progress} / {job.total} records
                </span>
                <span>{new Date(job.created_at).toLocaleString()}</span>
                {(job.status === "queued" || job.status === "running") && (
                  <button
                    className="runs-delete"
                    onClick={() => void cancel(job)}
                  >
                    <X size={13} />
                    Cancel
                  </button>
                )}
              </div>
              {job.metrics && (
                <div className="benchmark-metrics">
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
                    <small>NUMERIC EQUIVALENCE ACCURACY</small>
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
                  {job.mode === "interpretation" && (
                    <>
                      <div>
                        <small>INFERENCE TIME</small>
                        <b>
                          {job.metrics.average_inference_latency_ms?.toFixed(
                            0,
                          ) ?? "—"}{" "}
                          ms average
                        </b>
                      </div>
                      <div>
                        <small>ESTIMATED COST</small>
                        <b>
                          {job.metrics.total_inference_cost_usd == null
                            ? "Unknown"
                            : `$${job.metrics.total_inference_cost_usd.toFixed(4)}`}
                        </b>
                      </div>
                      <div>
                        <small>INTERPRETATION FAILURES</small>
                        <b>{job.metrics.interpretation_failures ?? 0}</b>
                      </div>
                      <div>
                        <small>ASSUMPTION REVIEWS</small>
                        <b>
                          {job.metrics.assumption_review_required_count ?? 0}
                        </b>
                      </div>
                    </>
                  )}
                </div>
              )}
              {job.error && (
                <p className="benchmark-error">
                  <Activity size={13} />
                  {job.error}
                </p>
              )}
            </article>
          ))
        )}
      </section>
    </main>
  );
}
