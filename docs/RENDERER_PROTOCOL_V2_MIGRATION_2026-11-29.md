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
5. Require `renderer.ok: true`, `renderer.protocol: 2`, and a valid 64-character `renderer.build` digest. WordPress reports these success fields after an HTTP 200 with matching Protocol v2 headers and JSON. Browser workers start on the first actual inspection. Use the separate Chromium diagnostic and renderer regression suite to verify browser execution.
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

On `poc.syndacast.com`, the original generic 503 became `renderer_listener_bind_failed` after deploying diagnostic commit `43a62d8` and restarting the live application. The regression reproduces the same 503 at that revision for `app.js` and `_passenger.cjs`. Passenger automatically claims the gateway's first HTTP listener and throws when the lazy renderer attempts a second bind. The isolated npm probe runs with Node's ordinary listener behavior.

The fix configures Passenger in the application code. `app.js` disables automatic listener selection and registers only the public server with `listen('passenger')`. The original renderer still binds an ephemeral IPv4 loopback port. Keep the Plesk startup file set to `app.js`, or `_passenger.cjs` on hosts using the CommonJS bridge. Pull the fixed experimental branch, restart this Node app, and rerun WordPress Provider Connection. The fix requires no changes to Plesk-wide settings, credentials, listening ports, or the WordPress plugin.

Live verification on 2026-11-29 used `cef0cb2` on Plesk with Node.js 26.13.1. After restart, WordPress Provider Connection returned `renderer.ok: true`, protocol `2`, and a valid build digest. Both GitHub Actions jobs passed, including the original renderer suite and both Passenger entry points. [GitHub Actions run](https://github.com/gnznovus/backend-poc/actions/runs/46252928120)

The backend exposes a **fixed non-secret** failure category:

- `renderer_dependency_missing`: `renderer/node_modules` was not installed or is incomplete. Run `npm run renderer:prepare` from **backend project root**, then restart Passenger/Node.
- `renderer_passenger_listener_conflict`: the Passenger listener hook rejected a second automatic registration. Verify the application root and the deployed startup entry are running the fixed experimental revision.
- `renderer_bind_denied` or `renderer_loopback_unavailable`: Plesk process cannot bind its private loopback listener. Check hosting restrictions.
- `renderer_loopback_refused` or `renderer_loopback_denied`: listener failed or runtime disallows internal loopback connections.
- `renderer_resource_limit`: process/file descriptor limit reached.
- `renderer_startup_failed` or `renderer_upstream_failed`: failure is not yet classified; inspect only Plesk's **server-local** Node application logs. Never paste credentials or raw environment variables.
- `renderer_upstream_timeout`: private renderer did not answer within the configured transport window.
- `renderer_library_paths_failed`, `renderer_module_load_failed`, `renderer_token_derivation_failed`, `renderer_server_create_failed`, `renderer_listener_bind_failed`, and `renderer_listener_address_failed`: the listed startup phase failed. Only its category is returned.

The read-only WordPress status panel forwards the sanitized code and HTTP status. Do **not** try a paid Production Team job until the status returns a valid Protocol v2 build. Installing Chromium alone does not install `renderer/node_modules` dependencies.

## Plesk renderer regression runner

`npm run renderer:test` starts an **ephemeral authenticated renderer listener** itself and cleans it up after the test suite. `node --test scripts/renderer-passenger.test.js` exercises both startup files under Passenger-style listener interception using real HTTP and disposable credentials. It verifies public authentication, a shared private listener, and the Protocol v2 build header. GitHub Actions runs both checks with the pinned renderer dependencies.

`renderer:test` is **a regression suite**, not a prerequisite to starting the Plesk backend. Its final cancellation test launches real Chromium and may still fail on a Plesk hosting environment where Chromium dependencies, sandbox permissions, or process accounting are unsuitable. Don't change the inspection or cancellation assertions to hide these problems; treat them as independent evidence.

For the deployed WordPress `renderer.httpStatus=503` fault, use the updated backend failure category (`rendererCode`) from the read-only WordPress connection test. The renderer regression suite's fixed port failure does **not** explain that 503. Install required renderer dependencies with `npm run renderer:prepare` and restart the Node.js app before retesting the capability endpoint.

## Missing Linux shared libraries on Plesk (no terminal/root)

The `renderer:diagnose` output `libatk-1.0.so.0: cannot open shared object file` means the Chromium executable is present, but the hosting OS lacks ATK native dependencies. Plesk's Node.js UI supports **npm scripts only**, so use this safe rootless sequence from **Run Node.js commands** after updating this branch:

1. `npm run renderer:deps` — resolve ELF dependencies using `ldd` against the **renderer-pinned** Playwright Chromium executable, download Debian/Ubuntu packages using `apt-get download` (no installation, sudo, or system changes), and unpack shared libraries into the application's `.local-browser-libs/` folder. Maximum 30 packages; stops on unknown or unavailable packages.
2. `npm run renderer:diagnose` — launch the actual renderer's Chromium with the private library path and check DOM rendering and screenshot capture.
3. `npm run renderer:test` — self-contained renderer regression suite, also loading private libraries.
4. Restart the Plesk Node application, then use the WordPress read-only connection test. The production renderer's child worker also inherits the same local library directory.

**Do not run** `browser:deps` or `browser:local:install-all` merely to fix this renderer: those scripts target the separate generic-browser capability and may inspect a different Chromium binary. Likewise `renderer:prepare` installs Node/browser packages but does not guarantee native host libraries. Do not bypass any QA assertions or mark the renderer healthy based only on the binary file's existence.

If `renderer:deps` reports `No package available`, `Unmapped libraries`, or `Rootless dependency setup stopped`, record that output; this Plesk host may require an administrator to install native system packages or a containerized Playwright runtime.

## Isolated gateway probe in Plesk npm commands

`npm run renderer:gateway:diagnose` creates a disposable, in-process backend API bound only to an ephemeral 127.0.0.1 port, with randomly generated temporary operator/consumer credentials initialized **before** dynamically loading the backend. It must not require `SYNDAMORPH_POC_API_KEY` or `SYNDAMORPH_POC_CONSUMER_KEYS_JSON` in Plesk's npm-command runner and must not ask operators to paste production credentials. It performs no paid inference.

A passing result verifies the current code's consumer-auth, renderer loopback and Protocol v2 health path in the npm-script process. It **does not** verify the already-running Passenger process, its environment, deployment routing, or the live WordPress consumer. If WordPress continues to return 503 despite this probe passing, investigate that distinction rather than repeating Chromium tests.
