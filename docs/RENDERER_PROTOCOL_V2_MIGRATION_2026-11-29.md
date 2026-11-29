# Shared Protocol v2 renderer migration — 2026-11-29

## Why

The original SyndaMorph Gutenberg collaboration job fails with `sm_inspect_config` on shared WordPress Playground because it expects a private Docker renderer and token. The generic `/api/capabilities/browser/inspect` endpoint is intentionally insufficient: the real engine requires inspection protocol 2, versioned renderer-build headers, font evidence, responsive JPEG screenshots, accessibility findings, geometry, visual comparison and widget interactions.

## Implemented

- Vendored the **unchanged** original SyndaMorph `renderer/` CommonJS implementation and tests into this backend POC branch. This includes the original Playwright worker isolation, watchdog, input limits, compare/crop and interactive checks.
- `server/renderer-capability.js` starts the original server on an **ephemeral 127.0.0.1-only port** when first requested. Its private renderer token is an HMAC derived from the backend operator secret and is never sent to WordPress or browser clients.
- `/api/capabilities/renderer/{route}` forwards the exact versioned renderer protocol (including HTTP status, `x-syndamorph-inspection-protocol`, `x-syndamorph-renderer-build`, and bounded JSON evidence). No external request destinations are accepted. Supported operations are `healthz`, `render`, `inspect`, `compare`, `crop`, and the original `check-*` methods.
- Scoped `X-Consumer-Key` with existing `browser:inspect` permission is mandatory for **all** renderer routes, including health. No new WordPress credential or consumer scope is necessary.
- No AI provider calls, no published block mutations, and no automatic retries occur at this renderer boundary. The original WordPress preflight remains mandatory.

## Plesk backend deployment gate (experimental branch only)

The existing backend POC is already deployed to `https://poc.syndacast.com`. To deploy these changes, update its working tree to `feat/shared-capability-migration-poc` after capturing the current revision. Then, in Plesk's Node.js manager:

1. Use the backend's existing `npm install` action if needed.
2. Run `npm run renderer:prepare` **once** from the backend project root. This installs pinned `renderer/package.json` dependencies and the renderer-matched Chromium browser. It requires enough filesystem space and a working Playwright host (existing generic browser POC previously succeeded).
3. Restart the backend Node application so the new capability endpoints load.
4. In WordPress Playground → SyndaMorph → AI Integration → Provider Connection, click **Run connection test**. The read-only diagnostics now include an independent `renderer` object.
5. Require `renderer.ok: true`, `renderer.protocol: 2`, and an unbroken 64-character build digest before any paid job. The first browser worker process is lazily spawned on the first actual inspection; health verifies the full original server contract but **does not prove Chromium can render screenshots yet**.
6. Only after health passes, run an isolated read-only inspection acceptance fixture against the endpoint or one bounded Gutenberg job and inspect History. Do not blindly repeat a failed paid job.

The endpoint is authenticated: a direct browser visit without a consumer key must fail (403). Do not put the consumer credential into browser developer tools or share it with chat. The Playground admin UI provides the safe read-only check.

## Operational constraints

- Separate `renderer/node_modules` required; root `npm install` does not automatically prepare it.
- The renderer binds loopback only and uses the original process-isolated workers and per-renderer busy gate. Restarting Node resets the local renderer listener.
- Full Protocol v2 HTML inspections may return megabytes of screenshot evidence. Proxy request limit is 8 MiB and response limit 4 MiB, while the original per-inspection limit remains 3,602,048 bytes. Existing WordPress validation rejects incomplete or mismatched responses.
- This is a staging backend implementation, not a production deployment. Do not merge to `main` or publish WordPress updater releases from it.
- The WordPress bridge lives on `SyndaMorph@feat/shared-backend-playground-integration` and keeps the original compiler, Adaptive Surgery, QA and History code unchanged.

## Diagnosing renderer HTTP 503

A WordPress diagnostic with `renderer.code=sm_inspect_unavailable`, `renderer.httpStatus=503` and `rendererProtocol=null` confirms that the authenticated AI gateway is working but the Protocol v2 health response was not obtained. It does not identify which server-side condition occurred.

Backend revisions after `9607885` expose one **fixed non-secret** `rendererCode` on that failure:

- `renderer_dependency_missing`: `renderer/node_modules` was not installed or is incomplete. Run `npm run renderer:prepare` from **backend project root**, then restart Passenger/Node.
- `renderer_bind_denied` or `renderer_loopback_unavailable`: Plesk process cannot bind its private loopback listener. Check hosting restrictions.
- `renderer_loopback_refused` or `renderer_loopback_denied`: listener failed or runtime disallows internal loopback connections.
- `renderer_resource_limit`: process/file descriptor limit reached.
- `renderer_startup_failed` or `renderer_upstream_failed`: failure is not yet classified; inspect only Plesk's **server-local** Node application logs. Never paste credentials or raw environment variables.
- `renderer_upstream_timeout`: private renderer did not answer within the configured transport window.

The read-only WordPress status panel forwards the sanitized code and HTTP status. Do **not** try a paid Production Team job until the status returns a valid Protocol v2 build. Installing Chromium alone does not install `renderer/node_modules` dependencies.

## Plesk renderer regression runner

As of the self-hosted runner patch, `npm run renderer:test` starts an **ephemeral authenticated renderer listener** itself and cleans it up after the test suite. No external server, port 3999, or environment token configuration is required. Earlier versions of this script invoked `renderer/inspect.test.js` directly, which defaults to `http://127.0.0.1:3999`; that produced 13 identical `ECONNREFUSED` failures without testing the renderer at all.

`renderer:test` is **a regression suite**, not a prerequisite to starting the Plesk backend. Its final cancellation test launches real Chromium and may still fail on a Plesk hosting environment where Chromium dependencies, sandbox permissions, or process accounting are unsuitable. Don't change the inspection or cancellation assertions to hide these problems; treat them as independent evidence.

For the deployed WordPress `renderer.httpStatus=503` fault, use the updated backend failure category (`rendererCode`) from the read-only WordPress connection test. The renderer regression suite's fixed port failure does **not** explain that 503. Install required renderer dependencies with `npm run renderer:prepare` and restart the Node.js app before retesting the capability endpoint.
