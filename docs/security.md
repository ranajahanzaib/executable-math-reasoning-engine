# Security

## Local deployment

The Rust engine and Go orchestrator listen on loopback by default. The local APIs have no user authentication or tenant isolation. Keep them on a trusted network. Public deployment requires authentication, authorization, rate limits and private networking between services.

The orchestrator stores submitted inputs and responses in local JSONL ledgers. These can contain private mathematical work. The service uses restrictive file permissions where supported. Protect the directory and its backups, and configure `MATH_RUNS_PATH` and `MATH_BENCHMARKS_PATH` to select storage locations.

## Provider credentials

Provider credentials are read from the Go service environment. They are never sent to the browser or included in model prompts. Configure credentials through the deployment environment or a secret manager. Keep local environment files outside Git. The values in `.env.example` are placeholders.

Provider interpretation is disabled by default in production Next.js servers. Enabling it requires an authenticated gateway and rate limits to control access and inference costs. These controls are not included in the local application. Provider URLs are configured on the server. Local endpoints are restricted to loopback and remote compatible endpoints require HTTPS.

## Input limits

The engine bounds request size, expression complexity, numeric size and plan length. Provider requests have timeouts and response limits. These controls reduce resource consumption but do not provide process isolation.

Report vulnerabilities through the [security policy](../.github/SECURITY.md).
