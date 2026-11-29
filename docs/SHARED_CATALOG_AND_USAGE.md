# Shared capability migration — model catalog and usage accounting

Branch: `feat/shared-capability-migration-poc`. Both POC `main` baselines remain unchanged.

## Global backend API (authenticated via X-API-Key)

| Endpoint | Role |
| --- | --- |
| `GET /api/capabilities/ai/catalog` | Provider-safe model list, backend-selected model, published/reference pricing and output-token metadata |
| `POST /api/capabilities/ai/generate` | Generic Anthropic inference with optional image evidence and cache prefix |
| `POST /api/capabilities/ai/generate-stream` | SSE delta/final stream, including usage on final result |
| `GET /api/capabilities/ai/usage` | One-POC-consumer accumulated journal totals, no prompt text or credentials |
| `POST /api/capabilities/browser/inspect` | Generic isolated Chromium DOM/geometry observations |

Legacy `/api/jobs`, `/api/provider/config` and `/api/provider/models` routes remain for baseline comparison. The global capability endpoints do not know agent roles, Gutenberg, or WordPress-specific workflow decisions.

## Catalog contract

`getConsumerCatalog` maps the current backend provider settings and the first page of live provider model discovery into `{provider,selectedModel,enabled,configured,maxJobBudgetUsd,models:[{id,name,pricing,maxOutputTokens}],checkedAt,pagination,pricingSource}`.

Prices are the separately verified backend reference and **not** supplied by provider model discovery. Unknown-priced models remain `pricing:null`. The first page must not be represented as a complete catalog; `pagination:"first_page_only"`.

## Usage journal

`server/usage-ledger.js` appends newline-delimited JSON events to `.poc-private/usage-events.jsonl`, or a separately configured `SYNDAMORPH_POC_USAGE_FILE`. New events include the operation, selected model, server-generated ID, timestamp, token counts including cache reads/writes, estimated cost, and whether the provider response completed.

- No source prompts, output content, screenshot data, access tokens, provider secrets, or user-identifying inputs are recorded.
- The journal is intended for **one** POC consumer; `consumer:"poc-consumer"` is a hard-coded demonstration label.
- This is **not** a global quota, idempotent billing ledger, payment record, durable distributed lock, or provider billing statement.
- If the journal cannot be written after provider execution, the API fails closed rather than silently claiming that usage was recorded. The provider may still have charged for the call; blindly repeating an ambiguous request is unsafe.
- Partial network failures and process crashes can still produce unmetered paid usage. Production requires durable request admission, per-consumer identity/scopes, idempotency, and transactional accounting design.

All tests run with injected offline providers, simulated stream events, and temporary files. The branch is not deployed; real Plesk and paid inference compatibility remain unverified.

## Browser image evidence extension

`POST /api/capabilities/browser/inspect` now accepts optional `includeScreenshots:true`. At most two viewports can request images. Each screenshot is limited to one million PNG bytes, and the child transport has a 3.2 MB maximum output. The response attaches `screenshot:{media_type:"image/png",data:"<base64>"}` alongside screenshot byte count, SHA-256, and generic DOM geometry.

Screenshots are delivered only to the authenticated consumer, never recorded in the usage journal. Executable HTML remains blocked, JavaScript is disabled, all network requests are aborted, and the browser runs in a separate process. This is an experimental isolation boundary, **not** a hardened sandbox for arbitrary hostile websites.
