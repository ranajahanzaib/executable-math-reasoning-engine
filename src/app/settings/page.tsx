"use client";

import {
  ArrowLeft,
  Check,
  CircleHelp,
  LockKeyhole,
  RefreshCw,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type ModelStatus = {
  configured: boolean;
  available?: boolean;
  provider?: string;
  model?: string;
  deterministic_mode_available: boolean;
  interpretation_enabled?: boolean;
};
type ReadyStatus = { status?: string; ready?: boolean; error?: string };

export default function SettingsPage() {
  const [model, setModel] = useState<ModelStatus | null>(null);
  const [ready, setReady] = useState<ReadyStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const [modelResponse, readyResponse] = await Promise.all([
        fetch("/api/models", { cache: "no-store" }),
        fetch("/api/ready", { cache: "no-store" }),
      ]);
      const modelValue = await modelResponse.json();
      const readyValue = await readyResponse.json();
      setModel(modelValue);
      setReady(readyValue);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not read local service status",
      );
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  return (
    <main className="runs-page settings-page">
      <Link className="runs-back" href="/">
        <ArrowLeft size={15} /> Overview
      </Link>
      <header className="runs-heading">
        <div>
          <span className="eyebrow">WORKSPACE CONFIGURATION</span>
          <h1>Settings</h1>
          <p>
            Inspect local engine and provider availability without exposing
            credentials.
          </p>
        </div>
        <button
          className="runs-refresh"
          onClick={() => void load()}
          disabled={busy}
        >
          <RefreshCw size={14} />
          {busy ? "Checking…" : "Check status"}
        </button>
      </header>
      {error && (
        <div className="runs-notice" role="alert">
          {error}
        </div>
      )}
      <section className="settings-grid">
        <article className="settings-card">
          <div className="settings-title">
            <span
              className={
                ready?.status === "ready"
                  ? "settings-mark ready"
                  : "settings-mark"
              }
            >
              {ready?.status === "ready" ? (
                <Check size={15} />
              ) : (
                <X size={15} />
              )}
            </span>
            <div>
              <span className="eyebrow">DETERMINISTIC ENGINE</span>
              <h2>
                {ready?.status === "ready"
                  ? "Ready"
                  : ready
                    ? "Unavailable"
                    : "Checking"}
              </h2>
            </div>
          </div>
          <p>
            {ready?.status === "ready"
              ? "Go orchestration and Rust readiness checks succeeded."
              : (ready?.error ??
                "The local service readiness check has not completed.")}
          </p>
          <div className="settings-fact">
            <span>Exact arithmetic runtime</span>
            <b>
              {ready?.status === "ready"
                ? "Ready"
                : ready
                  ? "Unavailable"
                  : "Checking"}
            </b>
          </div>
        </article>
        <article className="settings-card">
          <div className="settings-title">
            <span
              className={
                model?.available && model.configured
                  ? "settings-mark ready"
                  : "settings-mark"
              }
            >
              {model?.available && model.configured ? (
                <Check size={15} />
              ) : (
                <X size={15} />
              )}
            </span>
            <div>
              <span className="eyebrow">LANGUAGE MODEL</span>
              <h2>
                {!model
                  ? "Checking"
                  : !model.available
                    ? "Status unavailable"
                    : model.configured
                      ? "Configured"
                      : "Not configured"}
              </h2>
            </div>
          </div>
          <p>
            {!model?.available
              ? "The provider status could not be read from the local orchestrator."
              : model.configured
                ? "Provider-backed MathIR interpretation is available to the local orchestrator."
                : "Deterministic calculations remain available without provider credentials."}
          </p>
          <div className="settings-fact">
            <span>Provider / model</span>
            <b>
              {!model?.available
                ? "Status unavailable"
                : model?.provider && model.model
                  ? `${model.provider} · ${model.model}`
                  : "None configured"}
            </b>
          </div>
          <div className="settings-fact">
            <span>Interpretation via web app</span>
            <b>
              {model?.available
                ? model.interpretation_enabled
                  ? model.configured
                    ? "Enabled"
                    : "Route enabled, provider missing"
                  : "Disabled"
                : "Unknown"}
            </b>
          </div>
        </article>
      </section>
      <section className="settings-security">
        <LockKeyhole size={17} />
        <div>
          <b>Provider credentials stay server-side</b>
          <p>
            This screen never reads or displays API keys. Configure provider
            values in the Go orchestrator environment and restart the service.
          </p>
          <Link
            href="https://github.com/ranajahanzaib/executable-math-reasoning-engine/blob/main/docs/model-providers.md"
            target="_blank"
            rel="noreferrer"
          >
            Provider configuration guide <CircleHelp size={13} />
          </Link>
        </div>
      </section>
      <p className="runs-footnote">
        Status is read from the local services at the time of the last check.
        This workspace does not provide authentication or per-user settings.
      </p>
    </main>
  );
}
