# Model providers

The Go orchestration service can request a MathIR v1 interpretation through OpenAI, Anthropic, Gemini, an OpenAI-compatible endpoint, or a local OpenAI-compatible server. Provider calls are optional; deterministic expression and equation endpoints continue to work when no model is configured.

## Configuration

Select one provider and model in the orchestrator's server environment:

| Variable                            | Purpose                                                                                             |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- |
| `MATH_MODEL_PROVIDER`               | `openai`, `anthropic`, `gemini`, `openai-compatible`, or `local`                                    |
| `MATH_MODEL`                        | Model identifier sent to the selected provider                                                      |
| `OPENAI_API_KEY`                    | Server-side OpenAI credential                                                                       |
| `ANTHROPIC_API_KEY`                 | Server-side Anthropic credential                                                                    |
| `GEMINI_API_KEY`                    | Server-side Gemini credential                                                                       |
| `MATH_MODEL_BASE_URL`               | Base URL for an OpenAI-compatible or local server                                                   |
| `MATH_MODEL_API_KEY`                | Optional credential for compatible endpoints; required only if that server requires one             |
| `MATH_ORCHESTRATOR_URL`             | Optional Go service URL for the Next.js server-side proxy; defaults to `http://127.0.0.1:8080`      |
| `MATH_MODEL_INPUT_USD_PER_MILLION`  | Optional input-token rate used for an estimated cost                                                |
| `MATH_MODEL_OUTPUT_USD_PER_MILLION` | Optional output-token rate used for an estimated cost                                               |
| `MATH_MODEL_PUBLIC_INTERPRETATION`  | Set to `true` to enable provider interpretation in a production Next.js server; disabled by default |

For example, a local OpenAI-compatible server can use `MATH_MODEL_PROVIDER=local`, a model identifier, and a loopback base URL such as `http://127.0.0.1:1234/v1`. Local endpoints are restricted to loopback. Remote compatible endpoints must use HTTPS. Provider credentials are read by the Go service and are never returned by `/api/v1/models` or included in model prompts.

`GET /api/v1/models` reports whether a provider is configured and its provider/model identifiers. It does not expose credentials. If no provider is configured, the endpoint reports deterministic mode as available.

## Interpretation request

`POST /api/v1/problems/interpret` accepts:

```json
{
  "source_text": "A notebook costs 4 dollars. What is its price?",
  "repair_attempts": 1
}
```

The original problem is bounded to 4096 UTF-8 bytes. `repair_attempts` may be 0 or 1. The versioned prompt treats the problem as untrusted data, asks for source quotes and UTF-8 byte spans, and requests MathIR v1 JSON. The service computes and replaces the source hash itself, then submits the plan to the Rust validator. A failed validation may be sent back once with the validation error. A repair cannot change the original source text or bypass the Rust validator.

The response includes the validated plan, preflight result, provider/model identifiers, prompt version, repair count, and provider-reported token usage. `estimated_cost_usd` is returned only when both token rates are configured. Local tests cover request construction and a loopback mock provider; compatibility with live provider and model versions depends on the configured service. `independently_verified` remains false: successful plan validation and execution do not establish correct natural-language interpretation.

The service allows at most four simultaneous interpretation requests per orchestrator process. Additional requests receive HTTP 429 and can be retried later. It retries one provider response after HTTP 429 or 5xx, uses request cancellation and bounded timeouts, caps response size, and does not log prompt text or provider credentials. Provider credentials must be stored in the deployment environment; never put them in browser configuration, source files, or request bodies.

For the workbench, start the Rust engine and Go orchestrator alongside Next.js. The MathIR page checks provider status through a same-origin server route and sends interpretation requests through a size-limited server route, so provider credentials stay in the orchestrator environment. Production interpretation is disabled by default to avoid exposing an unmetered inference endpoint. Enable it only when an authenticated gateway and request rate limits protect the route; those controls are not included in this project.
