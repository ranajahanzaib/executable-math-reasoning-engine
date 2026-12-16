# Architecture

## Services

The Next.js application sends requests through server routes to the Go orchestrator. The orchestrator validates requests and forwards mathematical operations to the Rust Axum service. The Rust core evaluates supported expressions and MathIR plans using exact rational arithmetic.

The orchestrator can request a structured plan from a configured model provider. It submits the plan to Rust for validation. Numeric trace checks provide evidence for supported arithmetic operations. They cannot confirm that the plan captures the meaning of a word problem.

## Storage and research

Run history and benchmark jobs use local JSONL ledgers with size limits and restart recovery. The application has no user ownership or distributed storage. Python tools ingest selected datasets into local JSONL and Parquet files and provide DuckDB views for analysis.

The Cloudflare configuration defines D1 and R2 bindings. The local ledgers do not use these bindings. See [Deployment](deployment.md) for deployment boundaries.

## Design decisions

- [Exact rational arithmetic](adr/0001-exact-rational-core.md) preserves finite decimal values.
- [Dataset ingestion](adr/0002-datasets-on-demand.md) keeps dataset content outside Git.
- [Cloudflare build integration](adr/0003-cloudflare-vinext.md) uses vinext for the Workers build.
