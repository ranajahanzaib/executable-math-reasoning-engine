"use client";

import { Activity, ArrowLeft, FlaskConical, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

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
    eligible_answer_examples: number;
    exact_answer_accuracy: number | null;
    numeric_equivalence_accuracy: number | null;
    numeric_equivalence_confidence_interval_95: [number, number] | null;
    average_inference_latency_ms?: number;
    total_inference_cost_usd?: number;
    cost_estimate_available: boolean;
    interpretation_failures?: number;
  };
};

export default function ExperimentsPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [dataset, setDataset] = useState("all");
  const [model, setModel] = useState("all");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/benchmarks?limit=100", {
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(
          result.error?.message ?? "Could not load experiment runs",
        );
      setJobs(result.benchmarks ?? []);
      setError("");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not load experiment runs",
      );
    } finally {
      setBusy(false);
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
    const timer = window.setInterval(() => void load(), 2000);
    return () => window.clearInterval(timer);
  }, [jobs, load]);

  const datasets = useMemo(
    () => Array.from(new Set(jobs.map((job) => job.dataset_id))).sort(),
    [jobs],
  );
  const models = useMemo(
    () => Array.from(new Set(jobs.map((job) => job.model))).sort(),
    [jobs],
  );
  const filtered = jobs.filter(
    (job) =>
      (dataset === "all" || job.dataset_id === dataset) &&
      (model === "all" || job.model === model),
  );
  const completed = filtered.filter((job) => job.status === "completed");

  return (
    <main className="runs-page experiments-page">
      <Link className="runs-back" href="/">
        <ArrowLeft size={15} /> Overview
      </Link>
      <header className="runs-heading">
        <div>
          <span className="eyebrow">RESEARCH TRACKING</span>
          <h1>Experiments</h1>
          <p>
            Review persisted benchmark configurations and their individual
            results.
          </p>
        </div>
        <button
          className="runs-refresh"
          onClick={() => void load()}
          disabled={busy}
        >
          <RefreshCw size={14} />
          {busy ? "Refreshing…" : "Refresh"}
        </button>
      </header>
      {error && (
        <div className="runs-notice" role="alert">
          {error}
        </div>
      )}
      <section className="experiment-summary">
        <article>
          <span>RUNS SHOWN</span>
          <b>{filtered.length}</b>
          <small>of {jobs.length} loaded</small>
        </article>
        <article>
          <span>COMPLETED</span>
          <b>{completed.length}</b>
          <small>in current filters</small>
        </article>
        <article>
          <span>ACTIVE</span>
          <b>
            {
              filtered.filter(
                (job) => job.status === "running" || job.status === "queued",
              ).length
            }
          </b>
          <small>queued or running</small>
        </article>
        <Link href="/benchmarks">
          <FlaskConical size={16} /> New benchmark run
        </Link>
      </section>
      <section className="experiment-filters">
        <label>
          Dataset
          <select
            value={dataset}
            onChange={(event) => setDataset(event.target.value)}
          >
            <option value="all">All datasets</option>
            {datasets.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          Model
          <select
            value={model}
            onChange={(event) => setModel(event.target.value)}
          >
            <option value="all">All models</option>
            {models.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      </section>
      {filtered.length === 0 ? (
        <section className="runs-empty">
          <Activity size={24} />
          <h2>No experiment runs recorded</h2>
          <p>
            Completed and active benchmark jobs will appear here with their
            model, dataset, prompt and metric provenance.
          </p>
          <Link href="/benchmarks">Open benchmark dashboard</Link>
        </section>
      ) : (
        <div className="experiment-list">
          {filtered.map((job) => {
            const metrics = job.metrics;
            return (
              <article className="experiment-card" key={job.id}>
                <header>
                  <div>
                    <span className={`experiment-status ${job.status}`}>
                      {job.status}
                    </span>
                    <b>{job.model}</b>
                    <span>
                      {job.dataset_id}
                      {job.split ? ` · ${job.split}` : ""}
                    </span>
                  </div>
                  <time>{new Date(job.created_at).toLocaleString()}</time>
                </header>
                <div className="experiment-provenance">
                  <span>
                    Mode <b>{job.mode}</b>
                  </span>
                  <span>
                    Dataset revision{" "}
                    <b>
                      {job.dataset_revision ?? "caller supplied / unspecified"}
                    </b>
                  </span>
                  <span>
                    Prompt <b>{job.prompt_version ?? "not recorded"}</b>
                  </span>
                  <span>
                    Progress{" "}
                    <b>
                      {job.progress}/{job.total}
                    </b>
                  </span>
                </div>
                <div className="experiment-results">
                  <div>
                    <small>NUMERIC ACCURACY</small>
                    <b>
                      {metrics?.numeric_equivalence_accuracy == null
                        ? "—"
                        : `${(metrics.numeric_equivalence_accuracy * 100).toFixed(1)}%`}
                    </b>
                    <span>
                      {metrics?.eligible_answer_examples ?? 0} eligible examples
                    </span>
                  </div>
                  <div>
                    <small>EXACT ACCURACY</small>
                    <b>
                      {metrics?.exact_answer_accuracy == null
                        ? "—"
                        : `${(metrics.exact_answer_accuracy * 100).toFixed(1)}%`}
                    </b>
                    <span>same eligible denominator</span>
                  </div>
                  <div>
                    <small>95% WILSON INTERVAL</small>
                    <b>
                      {metrics?.numeric_equivalence_confidence_interval_95
                        ? `${(metrics.numeric_equivalence_confidence_interval_95[0] * 100).toFixed(1)}–${(metrics.numeric_equivalence_confidence_interval_95[1] * 100).toFixed(1)}%`
                        : "—"}
                    </b>
                    <span>numeric equivalence</span>
                  </div>
                  <div>
                    <small>AVG INFERENCE LATENCY</small>
                    <b>
                      {metrics?.average_inference_latency_ms == null
                        ? "—"
                        : `${metrics.average_inference_latency_ms.toFixed(0)} ms`}
                    </b>
                    <span>
                      {metrics?.cost_estimate_available &&
                      metrics.total_inference_cost_usd != null
                        ? `$${metrics.total_inference_cost_usd.toFixed(4)} total`
                        : "cost unknown"}
                    </span>
                  </div>
                </div>
                <footer>
                  <span>
                    Comparisons are shown per run; sample sizes and dataset
                    revisions may differ.
                  </span>
                  <Link href={`/benchmarks/${job.id}`}>
                    Inspect benchmark →
                  </Link>
                </footer>
              </article>
            );
          })}
        </div>
      )}
      <p className="runs-footnote">
        This view reads the local benchmark job ledger. It does not train
        models, track MLflow experiments, or pool scores across different
        datasets or sample sets.
      </p>
    </main>
  );
}
