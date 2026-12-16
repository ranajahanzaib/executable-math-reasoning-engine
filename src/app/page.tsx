"use client";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpRight,
  BookOpen,
  Braces,
  ChartNoAxesCombined,
  ChevronDown,
  CircleHelp,
  Command,
  Database,
  FlaskConical,
  FunctionSquare,
  Gauge,
  History,
  LayoutDashboard,
  ListChecks,
  LockKeyhole,
  Play,
  Search,
  Settings2,
  ShieldCheck,
  Sigma,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

const nav = [
  {
    title: "WORKSPACE",
    items: [
      ["Overview", LayoutDashboard],
      ["Workbench", Sigma],
      ["MathIR", Braces],
      ["Expressions", FunctionSquare],
      ["Equations", Braces],
      ["Verify", ShieldCheck],
      ["Compare", ListChecks],
    ],
  },
  {
    title: "RESEARCH",
    items: [
      ["Runs", History],
      ["Benchmarks", ChartNoAxesCombined],
      ["Datasets", Database],
      ["Experiments", FlaskConical],
      ["Error analysis", TriangleAlert],
      ["Docs", BookOpen],
    ],
  },
];
const examples = [
  "0.1 + 0.2",
  "1/3 + 1/6",
  "(2 + 3) * 4",
  "12 / 8",
  "2^10",
  "35% of 240",
  "Increase 80 by 25%",
  "2.5 km in meters",
  "90 km/h in m/s",
  "32 °F in Celsius",
];
export default function Home() {
  const router = useRouter();
  const [expr, setExpr] = useState("0.1 + 0.2"),
    [result, setResult] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [active, setActive] = useState("Overview"),
    [tab, setTab] = useState("Reasoning"),
    [runs, setRuns] = useState(0),
    [verifiedRuns, setVerifiedRuns] = useState(0),
    [latency, setLatency] = useState<number | null>(null),
    [lastExpression, setLastExpression] = useState("");
  const [engineReady, setEngineReady] = useState<boolean | null>(null);
  const [examplesOpen, setExamplesOpen] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/ready", { cache: "no-store", signal: controller.signal })
      .then((r) => setEngineReady(r.ok))
      .catch(() => {
        if (!controller.signal.aborted) setEngineReady(false);
      });
    return () => controller.abort();
  }, []);
  const run = async () => {
    setBusy(true);
    setError("");
    setResult(null);
    const start = performance.now();
    try {
      const r = await fetch("/api/execute", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expression: expr }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error?.message || "Engine unavailable");
      setResult(data.result);
      setRuns((x) => x + 1);
      setVerifiedRuns((x) => x + 1);
      setLastExpression(expr);
      setLatency(Math.round(performance.now() - start));
    } catch (e: any) {
      setError(
        e.message.includes("fetch")
          ? "Start the Rust engine with `make dev` to execute expressions."
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  };
  const answer = useMemo(
    () =>
      result
        ? `${result.exact}${result.result_unit ? ` ${result.result_unit}` : ""}`
        : "—",
    [result],
  );
  const exportTrace = () => {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "numeris-execution-trace.json";
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <main className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <Sigma size={19} />
          </div>
          <div>
            <b>numeris</b>
            <small>REASONING LAB</small>
          </div>
          <button
            className="icon-button collapse"
            aria-label="Collapse sidebar"
          >
            <Command size={15} />
          </button>
        </div>
        <div className="workspace-switch">
          <div className="ws-mark">N</div>
          <div>
            <b>Research workspace</b>
            <small>Local environment</small>
          </div>
          <ChevronDown size={14} />
        </div>
        {nav.map((group) => (
          <section className="nav-group" key={group.title}>
            <div className="section-label">{group.title}</div>
            {group.items.map(([name, Icon]: any) => (
              <button
                key={name}
                className={`nav-item ${active === name ? "selected" : ""}`}
                onClick={() => {
                  setActive(name);
                  if (name === "Equations") router.push("/equations");
                  if (name === "MathIR") router.push("/mathir");
                  if (name === "Verify") router.push("/verify");
                  if (name === "Compare") router.push("/compare");
                  if (name === "Runs") router.push("/runs");
                  if (name === "Benchmarks") router.push("/benchmarks");
                  if (name === "Datasets") router.push("/datasets");
                  if (name === "Error analysis") router.push("/errors");
                  if (name === "Experiments") router.push("/experiments");
                  if (name === "Docs") router.push("/docs");
                }}
              >
                <Icon size={17} />
                <span>{name}</span>
              </button>
            ))}
          </section>
        ))}
        <div className="sidebar-bottom">
          <button
            className="nav-item"
            onClick={() => {
              setActive("Settings");
              router.push("/settings");
            }}
          >
            <Settings2 size={17} />
            <span>Settings</span>
          </button>
          <div className="engine-card">
            <div className="engine-head">
              <span className="status-dot" />
              Engine status <span className="local-tag">LOCAL</span>
            </div>
            <p>
              {engineReady === null
                ? "Checking service status"
                : engineReady
                  ? "Deterministic core ready"
                  : "Core unavailable"}
            </p>
            <div className="engine-meter">
              <i />
            </div>
            <small>Rust · exact arithmetic</small>
          </div>
          <div className="profile">
            <div className="avatar">L</div>
            <div>
              <b>Local workspace</b>
              <small>Local session</small>
            </div>
            <button className="icon-button" aria-label="Account menu">
              <ChevronDown size={14} />
            </button>
          </div>
        </div>
      </aside>
      <section className="main">
        <header className="topbar">
          <div className="crumb">
            <span>Workspace</span>
            <span className="slash">/</span>
            <b>{active}</b>
          </div>
          <div className="top-actions">
            <div className="system">
              <i
                style={{ background: engineReady ? undefined : "var(--faint)" }}
              />
              {engineReady === null
                ? "Checking services"
                : engineReady
                  ? "Services ready"
                  : "Services unavailable"}
            </div>
            <button className="icon-button" aria-label="Search">
              <Search size={17} />
            </button>
            <button className="help">
              <CircleHelp size={16} /> Help
            </button>
          </div>
        </header>
        <div className="content">
          <div className="heading-row">
            <div>
              <div className="eyebrow">
                <span className="eyebrow-line" /> MATHEMATICAL ANALYSIS PLATFORM
              </div>
              <h1>{active === "Overview" ? "Mathematics overview" : active}</h1>
              <p className="subtitle">
                A clear view of your computation and verification workspace.
              </p>
            </div>
            <div className="date-select">
              Last 30 days <ChevronDown size={14} />
            </div>
          </div>
          <div className="metrics">
            <Metric
              icon={<Activity />}
              label="PROBLEMS EXECUTED"
              value={runs || "—"}
              note={runs ? "This browser session" : "No executions recorded"}
            />
            <Metric
              icon={<ShieldCheck />}
              label="EXACT COMPUTATIONS"
              value={verifiedRuns || "—"}
              note={
                verifiedRuns ? "Deterministic results" : "Awaiting first run"
              }
              accent="green"
            />
            <Metric
              icon={<Gauge />}
              label="VERIFICATION COVERAGE"
              value="—"
              note="Numeric trace checks per execution"
            />
            <Metric
              icon={<Activity />}
              label="LATEST LATENCY"
              value={latency ? `${latency} ms` : "—"}
              note={latency ? "Local request" : "No measurements"}
            />
            <Metric
              icon={<ChartNoAxesCombined />}
              label="BENCHMARK ACCURACY"
              value="—"
              note="No completed benchmarks"
              accent="violet"
            />
            <Metric
              icon={<TriangleAlert />}
              label="INTERPRETATION FAILURE"
              value="—"
              note="No model interpretation"
              accent="amber"
            />
          </div>
          <div className="workbench-title">
            <div>
              <h2>Reasoning workbench</h2>
              <p>
                Run an expression through the deterministic engine and inspect
                every step.
              </p>
            </div>
            <span className="engine-pill">
              <span
                className="status-dot"
                style={{ background: engineReady ? undefined : "var(--faint)" }}
              />{" "}
              {engineReady === null
                ? "CHECKING ENGINE"
                : engineReady
                  ? "ENGINE READY"
                  : "ENGINE UNAVAILABLE"}
            </span>
          </div>
          <section className="workbench">
            <div className="input-panel">
              <div className="panel-head">
                <div>
                  <span className="step-kicker">01 / INPUT</span>
                  <h3>Problem</h3>
                </div>
                <div className="example-menu">
                  <button
                    className="subtle-button"
                    aria-expanded={examplesOpen}
                    aria-controls="example-picker"
                    onClick={() => setExamplesOpen(!examplesOpen)}
                  >
                    <Sparkles size={14} /> Examples <ChevronDown size={13} />
                  </button>
                  <div
                    id="example-picker"
                    className="example-popover"
                    hidden={!examplesOpen}
                  >
                    {examples.map((x) => (
                      <button
                        key={x}
                        onClick={() => {
                          setExpr(x);
                          setExamplesOpen(false);
                        }}
                      >
                        {x}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <label className="field-label" htmlFor="expression">
                MATHEMATICAL EXPRESSION
              </label>
              <div className="editor">
                <div className="editor-top">
                  <span>
                    <span className="live-dot" /> Expression
                  </span>
                  <span className="mono">EXACT MODE</span>
                </div>
                <textarea
                  id="expression"
                  value={expr}
                  onChange={(e) => setExpr(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") run();
                  }}
                  spellCheck={false}
                  aria-label="Mathematical expression"
                />
                <div className="editor-footer">
                  <span>
                    Exact arithmetic, percentages, and listed unit conversions.
                  </span>
                  <kbd>⌘ ↵</kbd>
                </div>
              </div>
              <div className="examples">
                <span className="field-label">TRY AN EXAMPLE</span>
                <div>
                  {examples.map((x) => (
                    <button
                      key={x}
                      onClick={() => {
                        setExpr(x);
                        setExamplesOpen(false);
                      }}
                    >
                      {x}
                      <ArrowUpRight size={12} />
                    </button>
                  ))}
                </div>
              </div>
              <button className="run-button" onClick={run} disabled={busy}>
                <Play size={15} fill="currentColor" />
                {busy ? "Executing…" : "Execute expression"}
                <kbd>⌘ ↵</kbd>
              </button>
              {error && (
                <div className="error-note" role="alert">
                  <TriangleAlert size={15} />
                  {error}
                </div>
              )}
            </div>
            <div className="trace-panel">
              <div className="panel-head trace-head">
                <div>
                  <span className="step-kicker">02 / EXECUTION</span>
                  <h3>Execution trace</h3>
                </div>
                <div className="trace-controls">
                  <button
                    className="icon-button"
                    aria-label="Download trace"
                    onClick={exportTrace}
                    disabled={!result}
                  >
                    <ArrowDownToLine size={16} />
                  </button>
                  <button className="more-button">•••</button>
                </div>
              </div>
              <div className="pipeline" aria-live="polite">
                {["Parse", "Validate", "Execute", "Trace check"].map((x, i) => (
                  <div
                    className={`pipeline-step ${result && (i < 3 || result.verification_status === "passed") ? "done" : i === 0 ? "ready" : ""}`}
                    key={x}
                  >
                    <span className="pipeline-index">
                      {result &&
                      (i < 3 || result.verification_status === "passed")
                        ? "✓"
                        : `0${i + 1}`}
                    </span>
                    <span>{x}</span>
                    {i < 3 && <i className="connector" />}
                  </div>
                ))}
              </div>
              <div className="tabs">
                {[
                  "Reasoning",
                  "Execution Graph",
                  "MathIR",
                  "Constraints",
                  "Alternative Paths",
                ].map((t) => (
                  <button
                    onClick={() => setTab(t)}
                    className={tab === t ? "tab-active" : ""}
                    key={t}
                  >
                    {t}
                  </button>
                ))}
              </div>
              {tab === "Reasoning" ? (
                <div className="trace-body">
                  {result ? (
                    <>
                      <div className="trace-event">
                        <div className="event-icon blue">
                          <Sigma size={16} />
                        </div>
                        <div className="event-content">
                          <div className="event-top">
                            <b>Expression parsed</b>
                            <time>INPUT</time>
                          </div>
                          <p className="math-line">{result.expression}</p>
                          <small>
                            Expression grammar · exact rational mode
                          </small>
                        </div>
                      </div>
                      {result.steps.map((s: any, i: number) => (
                        <div className="trace-event" key={i}>
                          <div className="event-icon purple">{i + 1}</div>
                          <div className="event-content">
                            <div className="event-top">
                              <b>
                                {s.rule.charAt(0).toUpperCase() +
                                  s.rule.slice(1)}
                              </b>
                              <time>STEP {String(i + 1).padStart(2, "0")}</time>
                            </div>
                            <p className="math-line">{s.expression}</p>
                            <small>
                              Exact value: <code>{s.exact_value}</code>
                            </small>
                          </div>
                        </div>
                      ))}
                      <div className="verified-strip">
                        <ShieldCheck size={16} /> Exact arithmetic completed{" "}
                        <span>
                          {result.verification_status === "passed"
                            ? "TRACE CHECKED"
                            : "CHECK " +
                              result.verification_status.toUpperCase()}
                        </span>
                      </div>
                      <details className="trace-check-evidence">
                        <summary>Numeric check evidence</summary>
                        <p>{result.verification_note}</p>
                        <ul>
                          {result.verification_checks.map((check: any) => (
                            <li key={check.node_id}>
                              <code>{check.node_id}</code> · {check.method} ·{" "}
                              {check.status}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </>
                  ) : (
                    <div className="empty-trace">
                      <div className="empty-symbol">
                        <Sigma size={27} />
                      </div>
                      <b>Your execution trace will appear here</b>
                      <p>
                        Submit a mathematical expression to see each operation,
                        exact intermediate value and verification result.
                      </p>
                      <div className="empty-meta">
                        <span>
                          <i /> Parse
                        </span>
                        <span>
                          <i /> Execute
                        </span>
                        <span>
                          <i /> Exact check
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="empty-trace">
                  <div className="empty-symbol">
                    <Braces size={25} />
                  </div>
                  <b>{tab}</b>
                  <p>
                    {tab === "MathIR"
                      ? "Structured MathIR export is available after a compatible plan is submitted."
                      : "This view will populate when the engine produces supported execution data."}
                  </p>
                </div>
              )}
            </div>
            <aside className="result-panel">
              <div className="panel-head">
                <div>
                  <span className="step-kicker">03 / EVIDENCE</span>
                  <h3>Result</h3>
                </div>
                <button className="icon-button" aria-label="Result options">
                  •••
                </button>
              </div>
              <div className="result-card">
                <div className="result-label">EXACT RESULT</div>
                <div className="result-value">{answer}</div>
                <div className="result-approx">
                  {result
                    ? `≈ ${result.approximate}${result.result_unit ? ` ${result.result_unit}` : ""}`
                    : "Awaiting execution"}
                </div>
                <div className={`result-status ${result ? "is-verified" : ""}`}>
                  <span className="status-dot" />
                  {result ? "Exact computation completed" : "No result yet"}
                </div>
              </div>
              <div className="evidence-list">
                <Evidence
                  label="Arithmetic"
                  value={result ? "Exact rational" : "Not run"}
                  ok={!!result}
                />
                <Evidence
                  label="Interpretation"
                  value="Expression mode"
                  ok={!!result}
                />
                <Evidence label="Constraints" value="No constraints" />
                <Evidence
                  label="Numeric trace check"
                  value={result?.verification_status ?? "Not run"}
                  ok={result?.verification_status === "passed"}
                />
              </div>
              <div className="result-actions">
                <button
                  onClick={() =>
                    result && navigator.clipboard.writeText(answer)
                  }
                  disabled={!result}
                >
                  Copy answer
                </button>
                <button onClick={exportTrace} disabled={!result}>
                  Export trace
                </button>
              </div>
              <div className="assurance">
                <LockKeyhole size={14} />
                <span>Local execution · No provider credentials used</span>
              </div>
            </aside>
          </section>
          <div className="lower-grid">
            <section className="lower-card">
              <div className="lower-head">
                <div>
                  <div className="section-label">ACTIVITY</div>
                  <h3>Execution volume</h3>
                </div>
                <button className="muted-filter">
                  30 days <ChevronDown size={13} />
                </button>
              </div>
              <div className="chart-empty">
                <div className="chart-baseline" />
                <div className="chart-caption">
                  {runs
                    ? `${runs} local expression run${runs === 1 ? "" : "s"} this session`
                    : "Execution history will appear as calculations are run."}
                </div>
              </div>
            </section>
            <section className="lower-card recent">
              <div className="lower-head">
                <div>
                  <div className="section-label">LATEST</div>
                  <h3>Recent executions</h3>
                </div>
                <button
                  className="link-button"
                  onClick={() => router.push("/runs")}
                >
                  View all <ArrowUpRight size={13} />
                </button>
              </div>
              <div className="no-runs">
                <div className="no-runs-icon">
                  <History size={17} />
                </div>
                <div>
                  <b>{lastExpression || "No executions yet"}</b>
                  <p>
                    {result
                      ? `Exact result ${result.exact}${result.result_unit ? ` ${result.result_unit}` : ""}`
                      : "Your recent mathematical analyses will appear here."}
                  </p>
                </div>
              </div>
            </section>
          </div>
          <footer className="footer">
            <span>
              NUMERIS <span className="footer-sep">·</span> EXACT BY DESIGN
            </span>
            <span>
              Local workspace <i /> Rust engine
            </span>
          </footer>
        </div>
      </section>
    </main>
  );
}
function Metric({ icon, label, value, note, accent = "" }: any) {
  return (
    <article className="metric">
      <div className={`metric-icon ${accent}`}>{icon}</div>
      <div className="metric-label">{label}</div>
      <strong>{value}</strong>
      <small>{note}</small>
    </article>
  );
}
function Evidence({ label, value, ok = false }: any) {
  return (
    <div className="evidence-row">
      <span>{label}</span>
      <span className={ok ? "evidence-ok" : "evidence-muted"}>
        {ok && <ShieldCheck size={13} />} {value}
      </span>
    </div>
  );
}
