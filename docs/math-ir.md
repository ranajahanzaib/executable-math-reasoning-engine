# MathIR v1

The Rust engine accepts a bounded, strict MathIR v1 plan at `POST /v1/validate` and `POST /v1/execute-plan`. The original problem text is sent separately from the plan. The plan must include a SHA-256 of the exact UTF-8 source text; a mismatch rejects the plan.

## Contract

- `quantities` contain unique node IDs, exact integer/decimal/fraction values, optional unit labels, and a byte span plus quote copied exactly from the original problem.
- `operations` are ordered and may only reference quantities or earlier operations. Supported operations are `add`, `subtract`, `multiply`, `divide`, and `power`; each has exactly two operand IDs.
- `result` references a known quantity or operation.
- `assumptions` are returned verbatim and set `assumption_review_required`; the engine does not silently accept them as facts.
- `constraints` compare two node values with exact equality or ordering. A false constraint rejects the plan.
- Unknown fields, duplicate IDs, invalid spans, unsupported units/operations, missing references and excessive node counts are rejected.

Example plan shape (compute the hash with `math_engine::source_sha256("2 + 3")`):

```json
{
  "schema_version": "1",
  "source_sha256": "<sha256 of exact source text>",
  "quantities": [
    {
      "id": "q1",
      "exact_value": "2",
      "unit": null,
      "source_span": { "start": 0, "end": 1 },
      "source_quote": "2"
    },
    {
      "id": "q2",
      "exact_value": "3",
      "unit": null,
      "source_span": { "start": 4, "end": 5 },
      "source_quote": "3"
    }
  ],
  "operations": [{ "id": "sum", "operator": "add", "operands": ["q1", "q2"] }],
  "result": "sum",
  "assumptions": [],
  "constraints": []
}
```

The executor uses exact rational arithmetic and emits ordered steps. It does not establish that a plan correctly interpreted natural language. Its `independently_verified` field is always false. Units are labels for addition/subtraction and narrowly supported scalar products; general dimensional algebra and conversions inside MathIR are unsupported. The Go orchestration service can request a plan from an optional configured provider, replace the generated hash with the authoritative source hash, validate the plan with Rust and request a bounded repair after validation failure. This path is described in [model-providers.md](model-providers.md). A dedicated human review interface is not implemented.
