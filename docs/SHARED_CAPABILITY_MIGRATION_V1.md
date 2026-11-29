# Shared Capability Migration POC — Iteration 1

Branch only: `feat/shared-capability-migration-poc`. Baseline `main` remains unchanged.

## Boundary under test

```text
WordPress Consumer (owns prompt, task, validation and Gutenberg compilation)
      -> POST /api/capabilities/ai/text (authenticated)
Generic Backend (provider credentials, model, inference, token usage)
      -> { text, provider, model, usage, estimatedCostUsd }
WordPress Consumer (accept/reject, compile, explicit draft import)
```

The new route **does not understand** source HTML, Gutenberg, job phases, agent roles or business acceptance. The existing `/api/jobs` flow stays available as an immutable reference within the branch; it is **not** the architecture being promoted.

### Generic endpoint contract

- `POST /api/capabilities/ai/text` with existing `X-API-Key` and `Content-Type: application/json`.
- Input: `{"system":"consumer-owned instructions","prompt":"consumer-owned data"}`.
- Output: `{"text":"model reply","provider":"anthropic","model":"...","usage":{"inputTokens":0,"outputTokens":0},"estimatedCostUsd":0,"reservedEstimateUsd":0}`.
- Server-side encrypted credentials and server-owned model/pricing; no API key in response.
- A single active inference per process in this POC. Invalid payloads, budget preflight and sanitized provider errors fail closed.
- The reserve is a **conservative estimate**, not a hard provider-billing guarantee. There is no durable queue, per-consumer metering, multi-tenant isolation or automatic retry.
- Inference is **paid** only after the WordPress admin explicitly presses the migration experiment's paid run button and backend paid settings are enabled.

### Tests

`npm test` runs `server/capability-ai.test.js` along with existing tests. Tests use injected mock providers and **never make paid calls**.

### Deployment isolation

Creating the branch does **not** deploy it. Do not redeploy the currently working Plesk baseline from this branch. For live testing, use a **separate** staging service/origin, separate API token and separate provider settings, while explicitly authorizing any paid run.

### Next experiments (not yet implemented)

1. Generic browser tool endpoints, without SyndaMorph semantics.
2. Consumer-owned multi-step agent orchestration using the same generic inference API.
3. Credential scopes, per-consumer quotas and durable usage records.
4. Versioned contracts and hardening before extraction into a reusable backend.

No production SyndaMorph changes are included.

## Iteration 2 — Generic Chromium inspection and consumer-owned agent workflow

- Added `POST /api/capabilities/browser/inspect`: authenticated, accepts only bounded HTML and 1–3 requested viewport widths, runs Chromium in a separate child process, disables JavaScript and external resource requests, and returns generic DOM/geometry measurements and screenshot SHA-256 (not Gutenberg verdicts).
- Added `server/capability-browser*.js` with isolated runner, fixed child process timeout, bounded output and no propagation of the backend API secret to the child.
- WordPress now owns a four-stage Source intake → Designer → Developer → Validator sequence by issuing four **independent** generic inference requests. The backend still has no idea that these roles exist.
- The old backend-owned pipeline remains on this experimental branch for comparison and baseline preservation; it is not a candidate for migration into the shared service.
- Node tests include injected inference and injected-browser mocks; they are **not** evidence of a successful live Plesk/browser deployment.

**Known limits retained by design for POC:** API-level inference admission is per process rather than consumer-scoped; usage is non-durable; browser return contains hashes/metrics rather than downloadable screenshot binaries; the model is invoked at most once per role, and no automatic paid retry is performed. The service should be deployed only to a separate staging origin for live validation.
