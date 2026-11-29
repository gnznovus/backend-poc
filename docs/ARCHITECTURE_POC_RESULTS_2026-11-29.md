# SyndaMorph Backend-First Architecture POC — Evidence and Handoff

**Status:** Architecture feasibility **PASS**, with explicit integration limits  
**Evidence cutoff:** 2026-11-29 (Asia/Bangkok)  
**Repositories:** [backend-poc](https://github.com/gnznovus/backend-poc) · [consumer-poc](https://github.com/gnznovus/consumer-poc)  
**Target discussion:** 2026-11-30

## Executive summary for lead

We tested whether WordPress can act as a **thin authenticated client** while an independent Node.js service, hosted through Plesk, owns long-running AI work and browser-processing capabilities. The architecture works at POC level. We have observed (1) WordPress submitting/reading backend jobs and importing a mock-generated native Gutenberg draft; (2) hosted Chromium rendering desktop and mobile targets; (3) a real Anthropic four-stage job completing on the backend; and (4) WordPress submitting a real paid AI job, observing its four phases and token usage, and receiving a **correct application-level failure** (`validator_rejected`). These tests demonstrate transport, execution boundaries, and error propagation.

**Do not describe this as a completed real-AI → WordPress draft end-to-end test.** The WordPress-submitted AI job did not produce an importable result; real-AI and mock draft-import gates were demonstrated separately. That distinction does not undermine the narrow architectural objective.

## Architecture tested

```text
WordPress (consumer-poc; administrator-only UI)
   │  HTTPS + X-API-Key; start/poll/import commands
   ▼
Node API (backend-poc, Plesk)
   ├─ Job state/phase reporting (volatile in-memory POC)
   ├─ Anthropic provider config & encrypted key (server-side)
   ├─ Four-stage real AI job (Source intake → Designer → Developer → Validator)
   ├─ Strict HTML → native Gutenberg proof compiler
   └─ Isolated Chromium probe (desktop + mobile)
   │  Job result or sanitized failure, no provider secret
   ▼
WordPress receives result and, **only on explicit import**, creates editable draft
```

The React dashboard is a separate operations client of the same Node API. The consumer plugin requires only its **backend origin + POC transport API key**, not the Anthropic credential.

## Observed evidence

| Gate | Observation | Verdict |
| --- | --- | --- |
| Plesk Node service + React dashboard | Backend deployed at `poc.syndacast.com`; authenticated dashboard interactions and provider configuration used during live tests | **PASS (POC)** |
| WP ↔ backend authenticated transport | Earlier mock job submitted/read from WP consumer; real paid AI job subsequently submitted from WP consumer | **PASS** |
| Native Gutenberg import into WP | Mock workflow created editable Gutenberg draft through consumer plugin | **PASS (mock only)** |
| Hosted browser capability | Chromium probe returned `ok: true`, desktop/mobile at 1440/390 px, with screenshot hashes; reported ~699 ms in hosted probe | **PASS (capability probe)** |
| Provider secret boundary | Provider key stored by Node in encrypted local configuration, not sent to WordPress; model catalog exposed without key | **Implemented; operational use observed** |
| Model catalog and estimated pricing | Live Anthropic model discovery + separately maintained server-side pricing mapping; selected Claude Haiku 5.5 had input $0.10 / output $0.50 per million tokens in reference snapshot | **PASS for UI/config flow**, not price verification from provider |
| Real AI on backend | A React-submitted job completed all four phases, returned **4 native Gutenberg blocks**, **4 usage events**, estimated cost **$0.001442** | **PASS (real AI backend)** |
| Real AI initiated from WP | Job `d315fcaa-de1b-4605-9540-706cd5e846b1` traversed Source intake → Designer → Developer → Validator, recorded **4 calls**, **3,524 input** / **2,292 output** tokens; terminated `validator_rejected` | **PASS for WP→AI transport, execution, observability and error propagation**; **FAIL for output acceptance** |
| Real AI → WordPress Gutenberg draft | The WP-submitted job was rejected before import and no real-AI draft was imported | **NOT VERIFIED** |
| Full SyndaMorph visual fidelity / autonomous repair | Not implemented or tested in these disposable POCs | **OUT OF SCOPE** |

The backend's earlier `provider_request_failed` at Source intake was resolved after removing an incompatible explicit `temperature: 0` request parameter; subsequent backend real AI execution succeeded. The earlier raw provider HTTP status was not recorded, so its exact original cause is not independently confirmed.

## Architecture decision this POC supports

**Proceed with evaluating backend-first integration for SyndaMorph.** The evidence supports a thin WordPress consumer backed by a separate service for provider credentials, orchestrated work and browser capability. It does **not** establish production readiness or imply that the POC's constrained four-role workflow should replace SyndaMorph's existing AI team, compiler, validation or repair design.

### Deliberately not proven / engineering work still required

- Integration of SyndaMorph's **actual** agent orchestration, Gutenberg compiler and Adaptive Surgery with the service boundary.
- Reference URL/ZIP intake and **real Playwright capture as a job tool**. The Chromium probe tests hosted rendering only.
- Visual fidelity scoring, adaptive QA/repair, native/custom block coverage, asset handling, multi-page outputs.
- Durable queue, leases, retries/idempotency across failures, restart recovery, progress streaming and production observability.
- Production secret rotation, authorization granularity, infrastructure isolation and audit/compliance review.
- Guaranteed spend limits: the per-job budget is a **conservative preflight estimate**, not a provider-enforced spending cap. Pricing is a maintained snapshot, **not delivered by Anthropic's model listing**.
- Real-AI draft import through WordPress after a successful Validator result (separate optional proof, **not needed to accept the architecture feasibility POC**).

## Recommendation / meeting talking points

1. **Decision to seek:** agreement on WordPress as consumer and Node service as compute/orchestration boundary; not approval to migrate everything immediately.
2. **Evidence:** Plesk hosted service + browser probe; React four-stage AI success; WordPress real-AI round trip and correct rejection; mock Gutenberg import.
3. **Benefit hypothesis:** isolate long-running AI/browser work and provider secrets from WP PHP request constraints while keeping Gutenberg editing and publishing in WP.
4. **Cost/risks:** deployment/operations complexity, durable job infrastructure, backend-to-WP artifact contract, security and cancellation/spend controls must be designed in production.
5. **Next decision after approval:** implement a **bounded vertical slice using actual SyndaMorph modules**; preserve stable `gnznovus/SyndaMorph` `main` / `v0.11.1` until explicitly authorized.

## Freeze / provenance

This is an **evidence freeze**, not a claim that runtime infrastructure has been disabled. No new POC features or provider calls are required for the lead discussion. Key repositories:

- Backend: [gnznovus/backend-poc](https://github.com/gnznovus/backend-poc) (includes pricing, AI, browser probe and provider tests)
- Consumer: [gnznovus/consumer-poc](https://github.com/gnznovus/consumer-poc) (WordPress plugin v0.0.5)
- Stable product: [gnznovus/SyndaMorph](https://github.com/gnznovus/SyndaMorph) — **not modified by POC documentation**

This report consolidates repo implementation and user-observed runtime outcomes recorded during the POC. It is not an independent production penetration test or third-party billing audit.
