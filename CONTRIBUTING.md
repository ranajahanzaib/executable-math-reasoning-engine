# Contributing

Contributions are welcome. For substantial changes, open an issue to discuss the proposed approach before implementation.

## Development setup

Install the stable Rust toolchain, Go 1.25 or later, Python 3.11 or later, Node.js 22 or later, pnpm, and uv. Then clone the repository and install its dependencies:

```bash
git clone https://github.com/ranajahanzaib/executable-math-reasoning-engine.git
cd executable-math-reasoning-engine
make setup
```

`make setup` installs the locked JavaScript, Rust, Go and base Python dependencies. Optional data tooling is available with `make data-install`. Dataset ingestion is not required for development or CI.

## Checks

Run the same checks used by continuous integration before submitting a change:

```bash
make test lint build
```

Add or update tests for behavior changes. Do not commit generated build output, credentials, or downloaded datasets.

## Pull requests

Open a pull request with a concise description, relevant issue link, validation results, and any compatibility impact. A pull request may be revised or declined after review.
