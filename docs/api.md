# API reference

The Go orchestrator exposes the local API on port 8080 by default. It forwards mathematical operations to the Rust engine on port 8081. The web application provides same-origin routes for the workbench. See [Security](security.md) before exposing any service outside a trusted local environment.

## Mathematical operations

| Orchestrator endpoint                | Request                                                  |
| ------------------------------------ | -------------------------------------------------------- |
| `POST /api/v1/problems`              | `{"expression":"0.1 + 0.2"}`                             |
| `POST /api/v1/solve`                 | `{"equation":"2x + 5 = 17"}`                             |
| `POST /api/v1/verify`                | `{"expression":"35% of 240","expected_answer":"84"}`     |
| `POST /api/v1/verify-steps`          | `{"steps":[{"expression":"2+2","proposed_result":"4"}]}` |
| `POST /api/v1/verify-equation-steps` | `{"equations":["2x = 4","x = 2"]}`                       |
| `POST /api/v1/compare`               | `{"expressions":["1/2","2/4"]}`                          |
| `POST /api/v1/plans/validate`        | `source_text` and a `math_ir` object                     |
| `POST /api/v1/plans/execute`         | `source_text` and a `math_ir` object                     |

Include `expected_unit` when checking a result with units. Arithmetic step checks compare each expression with its proposed result. Equation step checks support a bounded polynomial subset. The comparison endpoint reports agreement between exact values and units. The numeric trace checks and their limits are described in [Verification guarantees](verification.md).

The Rust service also exposes `POST /v1/parse`, `POST /v1/execute`, `POST /v1/validate`, `POST /v1/execute-plan` and the corresponding solve, verify and compare endpoints. Both services provide `GET /health` and `GET /ready`. The engine also provides `GET /capabilities` and `GET /version`.

## Model interpretation

`POST /api/v1/problems/interpret` accepts `source_text` and an optional `repair_attempts` value of 0 or 1. The service returns a validated MathIR plan. `GET /api/v1/models` reports provider configuration without returning credentials. See [Model providers](model-providers.md) for configuration and request limits.

## Runs and datasets

| Endpoint                             | Behavior                                                                   |
| ------------------------------------ | -------------------------------------------------------------------------- |
| `GET /api/v1/runs`                   | Lists local runs with `limit` and `offset`                                 |
| `GET /api/v1/runs/{id}`              | Returns a stored run                                                       |
| `GET /api/v1/runs/{id}/trace`        | Returns the recorded engine response                                       |
| `GET /api/v1/runs/{id}/graph`        | Returns recorded graph nodes and edges                                     |
| `GET /api/v1/runs/{id}/events`       | Returns a terminal status event                                            |
| `POST /api/v1/runs/{id}/replay`      | Re-executes a stored request                                               |
| `DELETE /api/v1/runs/{id}`           | Removes the run from the local ledger                                      |
| `GET /api/v1/datasets`               | Lists dataset availability                                                 |
| `GET /api/v1/datasets/{id}`          | Returns local manifest metadata                                            |
| `GET /api/v1/datasets/{id}/problems` | Searches local records with `limit`, `offset`, `q`, `split` and `category` |
| `GET /api/v1/errors`                 | Lists failed runs and recognized error categories                          |

Dataset browsing reads local files and does not download missing datasets. Graph edges follow recorded operands where available and otherwise describe execution order. Run records can contain private input. The local service has no user authentication.

## Benchmarks

`POST /api/v1/benchmarks` accepts a prediction scoring job or an interpretation job. Scoring requests include `dataset_id`, `model` and `examples` with `example_id`, `reference_answer` and `prediction`. Interpretation requests include `mode` set to `interpretation`, `dataset_id`, `split` and `limit`. Interpretation uses a local dataset and a configured provider.

`GET /api/v1/benchmarks` lists jobs. `GET /api/v1/benchmarks/{id}` returns state and results. `GET /api/v1/benchmarks/{id}/events` streams progress, and `POST /api/v1/benchmarks/{id}/cancel` cancels a queued or running job. An optional `Idempotency-Key` prevents duplicate submissions for the same request. Reusing the key with a different request returns HTTP 409.

Interpretation jobs checkpoint completed predictions. A request in flight during a restart may be retried. Scoring jobs restart their scoring pass. See [Evaluation methodology](evaluation-methodology.md) for metric definitions.
