.PHONY: setup dev test lint build build-cloudflare deploy seed datasets benchmark data-install train
setup:
	pnpm install --frozen-lockfile
	uv sync --locked
	cargo fetch
	cd services/orchestrator && go mod download

dev:
	@set -eu; \
	tmpdir=$$(mktemp -d); engine_pid=; orchestrator_pid=; \
	cleanup() { [ -z "$$engine_pid" ] || kill "$$engine_pid" 2>/dev/null || true; [ -z "$$orchestrator_pid" ] || kill "$$orchestrator_pid" 2>/dev/null || true; [ -z "$$engine_pid" ] || wait "$$engine_pid" 2>/dev/null || true; [ -z "$$orchestrator_pid" ] || wait "$$orchestrator_pid" 2>/dev/null || true; rm -rf "$$tmpdir"; }; \
	trap cleanup EXIT INT TERM; \
	cargo build -p math-engine-api; \
	(cd services/orchestrator && GOCACHE="$${TMPDIR:-/tmp}/numeris-go-cache" go build -o "$$tmpdir/orchestrator" .); \
	./target/debug/math-engine-api & engine_pid=$$!; \
	"$$tmpdir/orchestrator" & orchestrator_pid=$$!; \
	ready=0; for attempt in $$(seq 1 50); do if curl -fsS http://127.0.0.1:8081/ready >/dev/null 2>&1; then ready=1; break; fi; sleep 0.2; done; \
	test "$$ready" -eq 1; \
	pnpm run build; \
	MATH_MODEL_PUBLIC_INTERPRETATION=true pnpm run start --hostname 127.0.0.1

test:
	RUSTDOC=$$(rustup which rustdoc) cargo test --workspace
	cd services/orchestrator && GOCACHE="$${TMPDIR:-/tmp}/numeris-go-cache" go test ./...
	cd services/orchestrator && GOCACHE="$${TMPDIR:-/tmp}/numeris-go-cache" go vet ./...
	uv run --locked python -m unittest evaluation.test_metrics
	uv run --locked python -m unittest evaluation.test_robustness
	uv run --locked python -m unittest data_pipeline.test_cli
	pnpm run typecheck

lint:
	RUSTDOC=$$(rustup which rustdoc) cargo fmt --all -- --check
	cargo clippy --workspace --all-targets -- -D warnings
	test -z "$$(gofmt -l services/orchestrator)"
	pnpm run lint

build:
	cargo build --workspace --release
	pnpm run build

build-cloudflare:
	pnpm run build:vinext

deploy:
	pnpm run deploy:vinext

seed:
	@echo "Curated examples are built into the workbench."

datasets:
	uv run --locked python -m data_pipeline.cli --help

benchmark:
	uv run --locked python -m evaluation.run --help

data-install:
	uv sync --locked --extra data

train:
	uv run --locked python experiments/train_structured.py --help
