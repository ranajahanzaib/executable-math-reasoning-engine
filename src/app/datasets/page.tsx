"use client";

import { ArrowLeft, ArrowUpRight, Database } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

type Dataset = {
  id: string;
  name: string;
  purpose: string;
  source_url: string;
  license: string;
  license_note: string;
  license_url: string;
  availability: string;
  record_count: number;
  splits: {
    split: string;
    revision: string;
    record_count: number;
    checksum_state: string;
  }[];
};

export default function DatasetsPage() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/datasets", { cache: "no-store" })
      .then(async (response) => {
        const value = await response.json();
        if (!response.ok)
          throw new Error(
            value.error?.message ?? "Could not load dataset catalog",
          );
        if (!cancelled) setDatasets(value.datasets ?? []);
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load dataset catalog",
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
    <main className="dataset-page">
      <Link className="runs-back" href="/">
        <ArrowLeft size={15} /> Overview
      </Link>
      <header className="runs-heading">
        <div>
          <span className="eyebrow">RESEARCH DATA</span>
          <h1>Datasets</h1>
          <p>
            Browse only datasets already ingested into this local workspace.
            This page never downloads data.
          </p>
        </div>
        <span className="dataset-count">
          <Database size={14} />
          {datasets.length} sources
        </span>
      </header>
      {error ? (
        <div className="runs-notice" role="alert">
          {error}
        </div>
      ) : null}
      {busy ? <p className="runs-loading">Loading dataset catalog…</p> : null}
      <section className="dataset-grid">
        {datasets.map((dataset) => (
          <article className="dataset-card" key={dataset.id}>
            <header>
              <div>
                <span
                  className={`dataset-availability ${dataset.availability}`}
                >
                  {dataset.availability === "available"
                    ? "LOCAL DATA AVAILABLE"
                    : "NOT INGESTED"}
                </span>
                <h2>{dataset.name}</h2>
              </div>
              <span className="dataset-record-count">
                {dataset.record_count.toLocaleString()}
                <small>records</small>
              </span>
            </header>
            <p className="dataset-purpose">{dataset.purpose}</p>
            <dl>
              <div>
                <dt>License</dt>
                <dd>{dataset.license}</dd>
              </div>
              <div>
                <dt>Splits</dt>
                <dd>
                  {dataset.splits.length
                    ? dataset.splits
                        .map(
                          (split) =>
                            `${split.split} · ${split.record_count.toLocaleString()}`,
                        )
                        .join(", ")
                    : "None available"}
                </dd>
              </div>
            </dl>
            <p className="dataset-license-note">{dataset.license_note}</p>
            <footer>
              <a href={dataset.source_url} target="_blank" rel="noreferrer">
                Source <ArrowUpRight size={13} />
              </a>
              <a href={dataset.license_url} target="_blank" rel="noreferrer">
                License terms <ArrowUpRight size={13} />
              </a>
              {dataset.availability === "available" && (
                <Link href={`/datasets/${dataset.id}`}>
                  Browse records <ArrowUpRight size={13} />
                </Link>
              )}
            </footer>
          </article>
        ))}
      </section>
      {!busy &&
      !error &&
      datasets.every((dataset) => dataset.availability !== "available") ? (
        <p className="dataset-empty-note">
          No local manifests were found. Use the bounded ingestion command in
          the dataset documentation to create a sample.
        </p>
      ) : null}
      <p className="runs-footnote">
        Manifest record counts come from local ingestion metadata. Checksums are
        displayed as recorded and are not revalidated during catalog browsing.
        License labels summarize upstream declarations; review the linked terms
        before redistribution or commercial use. ASDiv is non-commercial.
      </p>
    </main>
  );
}
