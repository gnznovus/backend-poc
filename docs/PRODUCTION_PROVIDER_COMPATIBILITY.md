# Production generation compatibility — source-audited

**Source of truth inspected (read only):** `gnznovus/SyndaMorph`, `feat/secure-gateway-leasing-v1`, `plugin/includes/ai-models.php` and `plugin/includes/production-collaboration.php`.

The product's real entry point is `syndamorph_models_generate(provider, model, system, input, max_tokens, stream, on_delta, images, cache_prefix)`, invoked from the existing collaboration engine. **The collaboration engine remains in WordPress.** The new generic backend endpoints do not own agent roles or tasks.

## Extractable generic provider code

- `server/capability-generate.js`: `POST /api/capabilities/ai/generate`, non-streamed generation supporting provider/model constraints, per-call max tokens, base64 PNG/JPEG evidence (up to four), a reusable cached-system prefix, and provider-reported usage including cache reads/writes.
- `server/capability-stream.js`: `POST /api/capabilities/ai/generate-stream` returns sanitized server-sent events: `{type:"delta",text}`, `{type:"final",result}` or `{type:"error",error}`. Provider credentials never enter consumer responses.
- `server/capability-ai.js`: previous small one-shot text inference capability remains for independent consumer examples.
- `server/capability-browser*.js`: generic Chromium inspection tool remains independent from any Gutenberg rules.

### Generation contract

Request: `{provider:"anthropic",model:"optional backend-authorized model",system,input,maxTokens,stream,images:[{media_type,data}],cachePrefix}`.

Response: `{text,model,stopReason,usage:{inputTokens,outputTokens,cacheReadTokens,cacheWriteTokens},metering,estimatedCostUsd,reservedEstimateUsd}`.

On token-ceiling/incomplete results, a non-streamed response carries `error` plus reported usage; streamed transport emits this as the `final` result. WordPress then maps it to its original WP_Error shape. No raw provider error body or API key is returned.

### Safety and limits

- API key authorization; backend-selected model and server-side encrypted provider credentials.
- Preflight budget estimate before calling paid inference. This is NOT a durable reservation or absolute billing guarantee. Upstream cache billing and image token counts may differ from approximate estimates.
- Streaming is bounded (120K output bytes); the server must be deployed behind a reverse proxy that permits SSE without response buffering.
- Current POC has per-process in-memory concurrency locks; no durable usage ledger or multi-tenant consumer scopes.
- Browser child sandbox is a proof of execution isolation, not a production-grade security sandbox for arbitrary hostile pages.
- No live paid calls were made for this migration. All new tests use deterministic fake provider streams/responses.

**Not yet proven:** real end-to-end SSE through Plesk, model-specific max token ceiling checks, callback lifetime, full POC integration, durable billing and real SyndaMorph engine execution. Extract the adapter/provider capability, not the POC's old backend-owned AI Team.
