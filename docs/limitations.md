# Limitations

## Mathematics and verification

- The equation solver supports real polynomials through degree two. Rational functions, complex roots and general symbolic algebra remain unsupported.
- Unit support covers a small set of conversions and limited MathIR unit labels. General dimensional arithmetic is unavailable.
- Numeric trace checks validate recorded arithmetic identities. They cannot establish whether a plan represents the original problem correctly. See [Verification guarantees](verification.md).
- Step checks cover supported arithmetic and polynomial comparisons. They do not provide a general proof of a derivation.

## Research

- Dataset ingestion is bounded and opt-in. Full upstream ingestion has not been validated.
- Model interpretation requires a configured provider. Live provider compatibility depends on the selected model and service.
- The repository includes a training script. No trained model or completed benchmark results are distributed.
- The experiment view lists local benchmark jobs. It does not provide a shared MLflow tracking interface.

## Deployment and interface

- Run history and benchmark jobs use local ledgers. They lack user ownership and distributed storage.
- Cloudflare bindings and a metadata migration are configured. Remote resources and production authentication require deployment work.
- A formal accessibility audit and comprehensive responsive review remain outstanding.
