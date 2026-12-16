# Deployment

## Local services

Run `make setup` followed by `make dev` to start the Rust engine, Go orchestrator and Next.js application. The default ports are 8081, 8080 and 3000 respectively. `docker-compose.yml` provides a container for the Rust engine with a readiness check.

The orchestrator writes run history to `data/runs.jsonl` and benchmark jobs to `data/benchmarks.jsonl` by default. Set `MATH_RUNS_PATH` and `MATH_BENCHMARKS_PATH` to private persistent paths when running the service in a container. Protect these files and their backups.

## Cloudflare build

`cloudflare.config.ts` defines the vinext build and D1 and R2 bindings. The metadata schema is in `migrations/0001_initial.sql`. Run `pnpm run build:vinext` to build the Workers application.

Deployment requires Cloudflare authentication and provisioned resources. The configuration does not create remote infrastructure or connect the local ledgers to D1 and R2. `pnpm run deploy:vinext` invokes the deployment command.

Before exposing the application publicly, provide authentication, authorization, rate limits and private networking for the native services. See [Security](security.md) for the current controls.
