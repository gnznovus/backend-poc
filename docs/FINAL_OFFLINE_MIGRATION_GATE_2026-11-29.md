# Final code-level migration gate — 2026-11-29

**Scope:** experimental branch `feat/shared-capability-migration-poc` only. The original `main` and SyndaMorph source remain unchanged.

The consumer POC now runs a cross-repository GitHub Actions gate that checks out this backend, the experimental consumer, and the **real SyndaMorph** `feat/secure-gateway-leasing-v1` source.

1. The consumer starts this actual Node HTTP server with a deterministic injected mock model. It exercises the authentication, paid request identity, quota preflight, usage journal, non-streamed model transport and streamed events without contacting a paid provider.
2. The PHP fixture loads the actual SyndaMorph `syndamorph_models_generate()` source as the expected contract and compares it to the adapter's real backend HTTP response: text, model, token counters, cached-token usage, metering, token-ceiling errors, and SSE callbacks.
3. The same workflow independently runs SyndaMorph's untouched `tests/real-ai-poc-test.php` regression suite, including original collaboration, compiler, visual QA, and Adaptive Surgery fixtures. This is a **separate original-engine baseline**; the full original engine is not yet running via the shared backend.

During the replay, a Node SSE HTTP fall-through defect was detected and fixed; successful streams now `return res.end()` rather than attempting a second response. A backend HTTP regression test checks exactly one completed stream and appropriate quota entries.

**Automated proof:** GitHub Actions `gnznovus/consumer-poc` run `46231317568`, plus backend test run `46231291718`. Both passed as of 2026-11-29.

**Remaining live gates:** Isolated Plesk environment, persistent secrets/journals across deployment, authentic provider calls with explicit paid authorization, streaming through the reverse proxy, Chromium screenshot inspection, and full unmodified SyndaMorph job engine end-to-end through the new provider transport. No merge or production release is authorized by the POC results.
