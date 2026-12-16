"use client";

import { ArrowLeft, ArrowUpRight, Search } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";

type Dataset = {
  id: string;
  name: string;
  purpose: string;
  license: string;
  license_note: string;
  availability: string;
  record_count: number;
  splits: { split: string; revision: string; record_count: number }[];
};
type Problem = {
  question: string;
  question_normalized: string;
  reference_answer: string;
  reference_answer_normalized: string;
  normalization?: Record<string, unknown>;
  reference_explanation?: string | null;
  reference_equation?: string | null;
  record_id: string;
  split: string;
  original_split: string;
  category: string;
  source_url: string;
  dataset_revision: string;
  content_sha256: string;
  source_fields?: Record<string, unknown>;
};
type ProblemPage = { problems: Problem[]; total: number };
const pageSize = 20;

export default function DatasetDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [problems, setProblems] = useState<ProblemPage | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [split, setSplit] = useState("");
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/datasets/${id}`, { cache: "no-store" })
      .then(async (response) => {
        const value = await response.json();
        if (!response.ok)
          throw new Error(value.error?.message ?? "Dataset not found");
        if (!cancelled) setDataset(value);
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setError(
            cause instanceof Error ? cause.message : "Could not load dataset",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  async function loadProblems(
    nextOffset = offset,
    query = search,
    selectedCategory = category,
    selectedSplit = split,
  ) {
    setBusy(true);
    setError("");
    const params = new URLSearchParams({
      limit: String(pageSize),
      offset: String(nextOffset),
    });
    if (query.trim()) params.set("q", query.trim());
    if (selectedCategory) params.set("category", selectedCategory);
    if (selectedSplit) params.set("split", selectedSplit);
    try {
      const response = await fetch(`/api/datasets/${id}/problems?${params}`, {
        cache: "no-store",
      });
      const value = await response.json();
      if (!response.ok)
        throw new Error(
          value.error?.message ?? "Could not load dataset records",
        );
      setProblems(value);
      setOffset(nextOffset);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not load dataset records",
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (dataset?.availability !== "available") return;
    let cancelled = false;
    const params = new URLSearchParams({
      limit: String(pageSize),
      offset: "0",
    });
    fetch(`/api/datasets/${id}/problems?${params}`, { cache: "no-store" })
      .then(async (response) => {
        const value = await response.json();
        if (!response.ok)
          throw new Error(
            value.error?.message ?? "Could not load dataset records",
          );
        if (!cancelled) setProblems(value);
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load dataset records",
          );
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dataset?.availability, id]);

  function submit(event: FormEvent) {
    event.preventDefault();
    void loadProblems(0, search, category, split);
  }
  const openWorkbench = (question: string) =>
    `/mathir?source=${encodeURIComponent(question)}`;

  return (
    <main className="dataset-page">
      <Link className="runs-back" href="/datasets">
        <ArrowLeft size={15} /> Datasets
      </Link>
      <header className="runs-heading">
        <div>
          <span className="eyebrow">DATASET INSPECTOR</span>
          <h1>{dataset?.name ?? "Dataset"}</h1>
          <p>{dataset?.purpose ?? "Loading dataset metadata…"}</p>
        </div>
        <span className={`dataset-availability ${dataset?.availability ?? ""}`}>
          {dataset?.availability === "available"
            ? `${dataset.record_count.toLocaleString()} LOCAL RECORDS`
            : (dataset?.availability?.toUpperCase() ?? "LOADING")}
        </span>
      </header>
      {dataset && (
        <section className="dataset-detail-meta">
          <div>
            <small>LICENSE</small>
            <b>{dataset.license}</b>
            <p>{dataset.license_note}</p>
          </div>
          <div>
            <small>LOCAL SPLITS</small>
            <b>
              {dataset.splits.length
                ? dataset.splits
                    .map(
                      (item) =>
                        `${item.split} (${item.record_count.toLocaleString()})`,
                    )
                    .join(", ")
                : "No local records"}
            </b>
          </div>
        </section>
      )}
      {dataset?.availability === "available" && (
        <form className="dataset-filters" onSubmit={submit}>
          <label>
            <span>Search questions</span>
            <div>
              <Search size={14} />
              <input
                value={search}
                maxLength={256}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search question text"
              />
            </div>
          </label>
          <label>
            <span>Category</span>
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              <option value="">All categories</option>
              <option value="arithmetic">Arithmetic</option>
              <option value="fractions">Fractions</option>
              <option value="percentage">Percentage</option>
              <option value="units">Units</option>
              <option value="algebra">Algebra</option>
            </select>
          </label>
          <label>
            <span>Split</span>
            <select
              value={split}
              onChange={(event) => setSplit(event.target.value)}
            >
              <option value="">All splits</option>
              {dataset.splits.map((item) => (
                <option key={item.split}>{item.split}</option>
              ))}
            </select>
          </label>
          <button className="runs-refresh" type="submit">
            Apply filters
          </button>
        </form>
      )}
      {error && (
        <div className="runs-notice" role="alert">
          {error}
        </div>
      )}
      {dataset?.availability === "not_ingested" && (
        <section className="runs-empty">
          <Search size={24} />
          <h2>No local sample available</h2>
          <p>
            Dataset browsing does not download source data. Follow the bounded
            ingestion steps in the dataset documentation to create a local
            sample.
          </p>
          <Link href="/datasets">
            Back to dataset catalog <ArrowUpRight size={14} />
          </Link>
        </section>
      )}
      {dataset?.availability === "available" && (
        <section className="problem-list">
          <div className="problem-list-header">
            <b>{problems?.total.toLocaleString() ?? "—"} matching records</b>
            <span>
              {busy
                ? "Loading…"
                : `Showing ${problems?.problems.length ?? 0} on this page`}
            </span>
          </div>
          {problems?.problems.map((problem) => (
            <article
              className="problem-card"
              key={`${problem.split}:${problem.record_id}`}
            >
              <header>
                <span>{problem.category}</span>
                <small>
                  {problem.split} · {problem.record_id}
                </small>
              </header>
              <p>{problem.question}</p>
              <details>
                <summary>Reference and provenance</summary>
                <dl>
                  <div>
                    <dt>Answer</dt>
                    <dd>{problem.reference_answer}</dd>
                  </div>
                  {problem.reference_equation && (
                    <div>
                      <dt>Equation</dt>
                      <dd>
                        <code>{problem.reference_equation}</code>
                      </dd>
                    </div>
                  )}
                  {problem.reference_explanation && (
                    <div>
                      <dt>Reference solution</dt>
                      <dd>{problem.reference_explanation}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Dataset revision</dt>
                    <dd>{problem.dataset_revision}</dd>
                  </div>
                  <div>
                    <dt>Content SHA-256</dt>
                    <dd>
                      <code>{problem.content_sha256}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Normalized question</dt>
                    <dd>{problem.question_normalized}</dd>
                  </div>
                  <div>
                    <dt>Normalized answer</dt>
                    <dd>{problem.reference_answer_normalized}</dd>
                  </div>
                  <div>
                    <dt>Original split</dt>
                    <dd>{problem.original_split}</dd>
                  </div>
                  {problem.normalization && (
                    <div>
                      <dt>Normalization metadata</dt>
                      <dd>
                        <code>{JSON.stringify(problem.normalization)}</code>
                      </dd>
                    </div>
                  )}
                  {problem.source_fields && (
                    <div>
                      <dt>Source fields</dt>
                      <dd>
                        <code>{JSON.stringify(problem.source_fields)}</code>
                      </dd>
                    </div>
                  )}
                </dl>
                <a href={problem.source_url} target="_blank" rel="noreferrer">
                  Source record provenance <ArrowUpRight size={13} />
                </a>
              </details>
              <footer>
                <Link href={openWorkbench(problem.question)}>
                  Open question in MathIR workbench <ArrowUpRight size={13} />
                </Link>
              </footer>
            </article>
          ))}
          {problems && (
            <div className="dataset-pagination">
              <button
                className="runs-refresh"
                disabled={offset <= 0 || busy}
                onClick={() =>
                  void loadProblems(Math.max(0, offset - pageSize))
                }
              >
                Previous
              </button>
              <span>
                {problems.total
                  ? `${offset + 1}–${Math.min(offset + pageSize, problems.total)} of ${problems.total}`
                  : "0 records"}
              </span>
              <button
                className="runs-refresh"
                disabled={offset + pageSize >= problems.total || busy}
                onClick={() => void loadProblems(offset + pageSize)}
              >
                Next
              </button>
            </div>
          )}
        </section>
      )}
      <p className="runs-footnote">
        Reference answers are visible in this explorer. No blinded benchmark
        launch is provided. Search and pagination read existing local JSONL
        files only; files over the browsing size limit are unavailable here.
      </p>
    </main>
  );
}
