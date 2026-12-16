# Numeris — Executable Math Reasoning Engine

Numeris is a mathematics workbench with a Rust exact arithmetic engine, a Go orchestration service and a Next.js interface. It displays execution traces and numeric checks for expressions and structured MathIR plans. Natural language interpretation remains subject to review.

![Numeris workbench showing the exact result and trace for 0.1 + 0.2](docs/screenshots/overview.png)

## Current implementation

- Rust exact rational arithmetic for `+`, `-`, `*`, `/`, integer powers, decimal literals and parentheses. Decimal arithmetic is represented as a reduced fraction (so `0.1 + 0.2` is exactly `3/10`). It also handles `35% of 240`, percentage increases/decreases, `km` to `m`, `km/h` to `m/s`, and Fahrenheit to Celsius.
- Bounded real equation solving for linear and quadratic polynomials with rational coefficients; unsupported rational functions and complex roots are rejected explicitly.
- Strict MathIR v1 validation and execution with source hashes, quoted source spans, ordered operation references, exact values, visible assumptions and evaluated constraints.
- Axum service on port 8081, with `/v1/execute`, `/v1/parse`, health, readiness and capabilities endpoints.
- Chi orchestration gateway on port 8080 with bounded expression submission and engine readiness forwarding.
- Local deterministic API run history with restart recovery, replay, trace retrieval, JSON execution-graph export and deletion; records are stored in a mode-0600 JSONL ledger and remain local to the orchestrator.
- Local persisted scoring jobs for caller-supplied prediction records, with exact and numeric-equivalence counts, progress events, cancellation and restart recovery.
- Searchable local error analysis with reproducible run records and category counts for recognized engine errors; unknown failure causes remain unclassified.
- Experiment history view over the local benchmark ledger, with per-run dataset/model/prompt provenance and confidence intervals; it does not pool unlike samples.
- Optional server-side MathIR interpretation through OpenAI, Anthropic, Gemini, OpenAI-compatible, or loopback local providers; generated plans are hash-bound and validated by Rust before being returned.
- Next.js research workbench on port 3000 with deterministic expression execution, provider-backed MathIR generation, source-linked plans, answer and step checking, equation solving, comparison, run history, benchmarks, datasets, error analysis, experiment history, live settings, and documentation. `/workbench` and `/expressions` lead to the deterministic calculator; unavailable metrics use explicit empty states.
- Dataset catalog and explorer pages backed by local ingestion manifests and bounded JSONL reads; missing datasets are shown as unavailable without triggering downloads.
- Cloudflare vinext build configuration, Workers asset delivery, D1 metadata and R2 artifact bindings; no remote resources have been provisioned.
- Dataset-specific Orca-Math, GSM8K, ASDiv and SVAMP adapters. Downloads and normalized records remain local under ignored `data/`.
- Parquet output, JSONL checkpoints, content checksums, dataset manifests, exact-number extraction, simple category tags, overlap report and DuckDB views.

The dataset explorer displays upstream source and license declarations, local manifest metadata, and searchable records when a local JSONL sample exists. Browsing does not verify upstream checksums or download datasets. Adapter schemas have been checked against upstream documentation, but a complete ingestion has not been run; use small samples and review each source's terms before redistribution.

The Rust expression parser accepts mathematical expressions and a small set of percentage and conversion phrases. General dimensional arithmetic requires additional support. MathIR can be submitted directly or generated through the optional provider integration; no provider is configured by default, and the equation solver is limited to real polynomials through degree two. No trained model or benchmark result is included.

## Workbench demonstration

The overview above shows a local execution of `0.1 + 0.2` with the exact result `3/10`. The equation solver also displays real roots and transformation steps.

![Quadratic solver showing roots 3 and 2](docs/screenshots/equations.png)

## Architecture

```mermaid
flowchart LR
  UI[Next.js workbench] --> GO[Go orchestrator]
  GO --> API[Axum API]
  API --> CORE[Rust exact rational core]
  CORE --> TRACE[Exact value and operation trace]
  DATA[Per-dataset adapters] --> PARQUET[Local Parquet + manifests]
  PARQUET --> DUCK[DuckDB analysis views]
  EVAL[Offline evaluation harness] -.-> CORE
```

## Start locally

Prerequisites: stable Rust toolchain, Go, Python 3.11 or later, Node.js 22 or later, pnpm, and uv. Cargo, pnpm and uv lockfiles pin dependency versions for reproducible installs.

```bash
make setup
make dev
```

`make dev` starts the Rust engine, Go orchestrator and production-built workbench at `http://localhost:3000`; the local APIs listen on `http://127.0.0.1:8081` and `http://127.0.0.1:8080`. Local deterministic execution does not require provider credentials or an environment file. Provider-backed MathIR generation requires provider configuration in the Go service environment. For frontend iteration, run `pnpm run dev` separately while the Rust and Go services are running.

The Cloudflare build path uses vinext via `pnpm run dev:vinext` and `pnpm run build:vinext`. `pnpm run deploy:vinext` deploys and requires Cloudflare authentication and provisioned resources; the repository configures binding names but does not provision remote D1/R2 resources. `migrations/0001_initial.sql` defines metadata tables; traces and datasets belong in R2 or local analytical storage.

## Commands

```bash
make test       # Rust, Go and Python tests, plus TypeScript typecheck
make lint       # format, Clippy and frontend lint
make build      # Rust release and Next.js production build
make build-cloudflare # vinext/Workers build
make deploy     # Cloudflare deployment; requires account/resources
make datasets   # show dataset ingestion options
make benchmark  # show evaluation harness options
```

Dataset ingestion is opt-in and bounded. After installing the optional research dependencies with `uv sync --locked --extra data`, choose one dataset and a small record cap:

```bash
uv run --locked --extra data python -m data_pipeline.cli --dataset gsm8k --split test --revision <immutable-hub-commit> --max-records 500
```

There is no `all` dataset mode. Before streaming a Hugging Face source, ingestion checks repository file metadata and rejects data assets whose combined size exceeds 5 GiB; the metadata response is capped at 1 MiB. Direct source responses are capped at 64 MiB, and record limits can be set from 1 to 5,000 per invocation. Use an immutable revision for reproducible published runs. Data are not committed. ASDiv is identified as CC BY-NC 4.0 and is excluded from commercial use unless separately authorized. MIT dataset declarations do not independently settle rights in underlying third-party content; retain attribution and review source terms before redistributing.

## API

`POST /v1/execute` accepts `{"expression":"0.1 + 0.2"}` and returns the original expression, reduced exact value, rounded decimal display, and arithmetic trace. `POST /v1/verify` compares an expression's exact result with a supplied exact answer; it explicitly does not claim independent proof or verify natural-language interpretation. Parse and execution errors use a machine-readable `error.code` and `error.message`. Input is capped at 4096 characters in the core and HTTP body size is capped at 16 KiB.

## Known limitations

Provider-backed plan generation and benchmark inference are available when an operator configures credentials; no provider is configured by default. Interpretation benchmarks use a bounded split already ingested locally and do not fetch data. They persist each completed prediction and resume from that checkpoint after restart; a request in flight at interruption may be retried. Prediction-scoring jobs restart their inexpensive scoring pass. Multi-plan evaluation is not implemented. General symbolic algebra, rational-function domain analysis, complex equation solving, a general dimensional unit system, full independent verification, authenticated or hosted run history, and completed model training are not implemented. The local run and benchmark ledgers are not connected to D1 and do not synchronize between users or devices. The `verified` flag indicates that the numeric trace checks passed; it does not establish correct parsing, units or interpretation. See [verification guarantees](docs/verification.md). Cloudflare bindings and the metadata schema are configured, but no remote resources have been provisioned. Dataset adapters have not been validated against full upstream ingestion. Ingestion is bounded and opt-in. ASDiv is non-commercial; other dataset licensing and source provenance require review before redistribution or commercial use.

## Documentation

- [Architecture](docs/architecture.md)
- [API reference](docs/api.md)
- [MathIR](docs/math-ir.md)
- [Verification guarantees](docs/verification.md)
- [Model providers](docs/model-providers.md)
- [Dataset provenance](docs/dataset-provenance.md)
- [Evaluation methodology](docs/evaluation-methodology.md)
- [Deployment](docs/deployment.md)
- [Security](docs/security.md)
- [Limitations](docs/limitations.md)

See [Contributing](CONTRIBUTING.md) for development and review guidelines.

## License & Custom Work

[![Hire me](https://img.shields.io/badge/Open%20to%20work-work%40withrana.com-brightgreen)](mailto:work@withrana.com) [![LinkedIn](https://img.shields.io/badge/LinkedIn-workwithrana-0A66C2?style=flat&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/workwithrana)
[![Upwork](https://img.shields.io/badge/Upwork-Hire%20Me-14A800?style=flat&logo=upwork&logoColor=white)](https://www.upwork.com/freelancers/~01bbcf6edb91a8df5f)
[![Contra](https://img.shields.io/badge/Contra-Hire%20Me-000000?style=flat)](https://contra.com/ranajahanzaib/)

**License:** MIT, see [LICENSE](LICENSE). Free for personal, academic, and commercial use. Dataset terms are documented separately in [Dataset provenance](docs/dataset-provenance.md).

**Author:** Rana Jahanzaib

**Need this built for your stack?** Email me what you're working on: work@withrana.com
