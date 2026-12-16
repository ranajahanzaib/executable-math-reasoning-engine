import { ArrowLeft, BookOpen, ExternalLink } from "lucide-react";
import Link from "next/link";

const documents = [
  [
    "Architecture",
    "Service boundaries, data flow and implementation decisions.",
    "architecture.md",
  ],
  [
    "Exact arithmetic",
    "Rational representation, supported syntax and resource limits.",
    "exact-arithmetic.md",
  ],
  [
    "MathIR",
    "Schema, source spans, validation and execution behavior.",
    "math-ir.md",
  ],
  [
    "Symbolic algebra",
    "Supported equation forms and explicit unsupported cases.",
    "symbolic-algebra.md",
  ],
  [
    "Unit system",
    "Current unit conversions and dimensional limitations.",
    "unit-system.md",
  ],
  [
    "Verification",
    "What each check proves and what remains unverified.",
    "verification.md",
  ],
  [
    "Evaluation methodology",
    "Scoring definitions, denominators and robustness suites.",
    "evaluation-methodology.md",
  ],
  [
    "Dataset provenance",
    "Dataset sources, licenses, adapter behavior and local storage.",
    "dataset-provenance.md",
  ],
  [
    "Model providers",
    "Server-side provider configuration and interpretation flow.",
    "model-providers.md",
  ],
  [
    "Security",
    "Request limits, provider boundaries and local data handling.",
    "security.md",
  ],
  ["API", "Local engine and orchestrator endpoints.", "api.md"],
  [
    "Deployment",
    "Local containers and Cloudflare configuration status.",
    "deployment.md",
  ],
  [
    "Limitations",
    "Known scope boundaries and unverified integrations.",
    "limitations.md",
  ],
];

export default function DocsPage() {
  return (
    <main className="runs-page docs-page">
      <Link className="runs-back" href="/">
        <ArrowLeft size={15} /> Overview
      </Link>
      <header className="runs-heading">
        <div>
          <span className="eyebrow">PROJECT REFERENCE</span>
          <h1>Documentation</h1>
          <p>
            Technical guides describe the implemented behavior and its
            verification boundaries.
          </p>
        </div>
      </header>
      <section className="docs-grid">
        {documents.map(([title, description, file]) => (
          <Link
            className="docs-card"
            href={`https://github.com/ranajahanzaib/executable-math-reasoning-engine/blob/main/docs/${file}`}
            key={file}
            target="_blank"
            rel="noreferrer"
          >
            <div>
              <BookOpen size={16} />
              <span>{title}</span>
              <ExternalLink size={12} />
            </div>
            <p>{description}</p>
          </Link>
        ))}
      </section>
      <p className="runs-footnote">
        These links open the corresponding Markdown files in the project
        repository.
      </p>
    </main>
  );
}
