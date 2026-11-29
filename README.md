# SyndaMorph Hub architecture POC

**Disposable experiment.** A React operations UI backed by a standalone Node.js API. It simulates SyndaMorph's Source Intake → Designer → Developer → Validator pipeline and returns a deterministic Gutenberg page. No AI providers, WordPress internals, database, or production SyndaMorph code are used.

## Run

Requires Node.js 22+. In PowerShell:

```powershell
$env:SYNDAMORPH_POC_API_KEY = "$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
npm install
npm run build
npm test
npm start
```

Visit http://127.0.0.1:3105. Supply the *same* temporary API key in the dashboard and in WordPress `wp-config.php` (below). To test from another server, publish **only** this POC API through a properly authenticated HTTPS origin; don't expose the production Gateway or admin secrets. Set `HOST=0.0.0.0` only behind a trusted reverse proxy.

## API

- `GET /api/health` — public, engine capability
- `POST /api/jobs` — `X-API-Key` plus JSON `{"title":"Hotel demo","brief":"Welcome to our hotel"}`; returns 202 and job ID
- `GET /api/jobs/{id}` — `X-API-Key`; returns phase history and ultimately `result.blockMarkup`

Jobs are **in memory** and lost after server restart. Refresh jobs manually (no background polling). This tests service separation, authenticated WordPress-to-Node transport, and Gutenberg delivery only. Not a secure public SaaS.

## WordPress consumer

Install the companion plugin and define these constants server-side:

```php
define('SYNDAMORPH_POC_API_URL', 'http://127.0.0.1:3105');
define('SYNDAMORPH_POC_API_KEY', 'same temporary API key as backend');
```

For *remote* WordPress use a valid HTTPS domain, not localhost; remote `127.0.0.1` points to the **WordPress** host, not your development PC. Use the same key and never put it in a frontend field.

## Scope limits

- This is a React UI + Node backend, **not React as a server runtime**.
- No database, queue durability, multi-tenancy, GitHub deployment, or leasing.
- Not intended to replace the SyndaMorph staging stack.
- Mock generation is intentional: an AI provider would introduce a separate variable and obscure the architecture test.

## Plesk / Passenger deployment

This project is a **Node API serving React**, not a static-only React app. Deploy the full repository into the Plesk Application Root, run `npm install` and `npm run build`, and point the Application Startup File at **`app.js`**. The root `app.js` delegates to `server/index.js`; it exists because Passenger commonly defaults to `app.js` even when nested entries are configured. If Passenger reports `ERR_REQUIRE_ESM`, use **`_passenger.cjs`** as the startup file instead; it bridges CommonJS Passenger startup into the ESM app.

Set `SYNDAMORPH_POC_API_KEY` to a random 24+ character value in Plesk environment configuration. Let Passenger supply `PORT`; the root entry listens on `process.env.PORT`, or 3105 locally. Ensure Plesk's Application Root contains `app.js`, `server/index.js`, `package.json`, and `dist/index.html`. Do not use **Auto-configure** for a static React-only deployment: the API must stay active. Test `/api/health` before opening the dashboard.

## Second milestone: real HTML conversion (limited scope)

Both the React dashboard and WordPress consumer now support two modes:

- **Mock team:** preserves the original deterministic brief → Gutenberg baseline.
- **Real HTML → Gutenberg:** the Node backend converts supplied HTML source into native editable `core/heading` and `core/paragraph` Gutenberg blocks. The four job phases remain for protocol compatibility; they are **not real AI agents**.

This is an original, limited converter for the architecture experiment, **not the real SyndaMorph compiler**. It intentionally accepts only simple text-only `<h1>` through `<h6>` and `<p>` elements, with no attributes or nested markup. Unsupported HTML is rejected. No screenshots, CSS, assets, JavaScript, URLs or AI are processed.

Example source:

```html
<h1>Hotel demo</h1>
<p>Welcome to our hotel and rooms.</p>
<h2>Our services</h2>
<p>Discover a comfortable stay.</p>
```

Select **Real HTML → Gutenberg** in either UI and submit. The API job JSON uses `{"mode":"html","title":"Hotel demo","sourceHtml":"<h1>Hotel demo</h1><p>Welcome.</p>"}`.

To deploy: update `backend-poc` on Plesk, run `npm install`, `npm run build`, `npm test`, restart `app.js`, then install the matching new `consumer-poc` plugin. Test Gutenberg edit/save and check job `result.engine === "html-core-v1"`. Keep the old mock mode as control.

## Chromium capability gate (Plesk)

A small browser probe is available **only through the existing authenticated Node API**:

```http
POST /api/browser/probe
X-API-Key: <the same POC API key>
```

It loads a fixed HTML/CSS fixture in isolated Chromium contexts at **390px and 1440px**, verifies computed style and bounding-box geometry, captures PNG screenshots in memory, hashes the screenshot bytes, and closes the browser. It does not accept user-provided HTML, URLs, or screenshot paths. Only **one probe runs at a time**. A successful response includes `ok: true`, two viewport measurements, screenshot byte counts and SHA-256 hashes, and duration. A failure returns `503` with a sanitized reason (such as `browser_not_installed`, `missing_system_libraries`, or `browser_launch_failed`). Logs may have additional local system details.

### Plesk installation and verification

1. Pull the latest `backend-poc` files into the existing application root and keep startup file `app.js`.
2. In Plesk's Node.js shell, run `npm install` and `npx playwright install chromium --only-shell`. Browser binaries require disk space and install into the runtime user's browser cache.
3. If Chromium reports missing OS libraries, that requires host administrator privileges or a dedicated worker/container. **Do not run `--no-sandbox` or disable the sandbox just to force success.** The Playwright-managed Chromium headless launch may require host sandbox support; record the actual failure.
4. Run `npm test`, `npm run build`, and restart the Node app.
5. From a trusted terminal with the existing secret configured, call:

```bash
curl -sS -i -X POST 'https://poc.syndacast.com/api/browser/probe' -H "X-API-Key: $SYNDAMORPH_POC_API_KEY"
```

You can instead run `npm run probe` locally in the backend directory to test Chromium without an API request. **Do not paste the key or an authenticated command containing its literal value into a screenshot, issue, or public chat.**

Passing this probe demonstrates one-off Chromium launch, render, screenshot and cleanup **on that Plesk environment**. It does **not** prove real URL capture, concurrency under load, sustained resource usage, or security isolation for arbitrary websites. If browser startup fails due to Plesk restrictions, move browser execution into a separately controlled Docker worker and keep the same Node-facing API contract.

## Optional rootless ATK experiment (no sudo)

Only for a Debian/Ubuntu-compatible host that cannot install browser system dependencies. Pull the latest backend code. In Plesk's npm runner:

1. `run browser:local:install-atk` — use `apt-get download` without root, extract **only ATK shared libraries** from the distro package under `.local-browser-libs/`.
2. `run browser:local:probe` — run the **local** Playwright probe in a child process with that private directory prepended to `LD_LIBRARY_PATH`.

No sudo, `dpkg -i`, global `npm` packages, or changes to the live Node environment. The public browser probe endpoint will **not** use these private libraries. The library folder is gitignored.

This may expose the **next** missing shared library; it is a single-dependency experiment, not a full Chromium dependency installer. The host may also block Chromium for other reasons. If the Linux distribution is unsupported or the package cannot be downloaded, the script stops. Do not use this private-library workaround as a production security or reliability solution; request host-provided dependencies or a dedicated browser worker instead.

### Batch rootless dependency scan

Instead of installing missing ELF libraries individually, the Plesk npm runner now supports:

```text
run browser:local:install-all
run browser:local:probe
```

The installer inspects Playwright's trusted Chromium Headless Shell with `ldd`, uses an explicit allowlist of Debian/Ubuntu runtime-library package mappings, downloads missing packages without installing them globally, extracts `.so` files only into `.local-browser-libs/`, and repeats up to six rounds with a 30-package cap. It reports any unknown or unresolved dependencies. No root, no host package modification, and no change to the production Node service environment. The original per-library scripts remain available as a fallback.

This handles ELF linkage only—not possible Chromium process restrictions, NSS database needs, fonts, graphics initialization, sandboxing, or security isolation. The local probe is still required, and this workaround is **not a production-ready replacement** for a properly provisioned browser worker. It also does not automatically apply to the browser API endpoint.

## Hosted Chromium subprocess gate

The authenticated `POST /api/browser/probe` endpoint now executes `server/browser-probe-child.js` as a separate process through `server/browser-probe-runner.js`. Its environment includes the private `.local-browser-libs/` directory in `LD_LIBRARY_PATH`, **without modifying the Node API process environment** or forwarding the API secret. The runner enforces one concurrent probe (existing API gate), 30s wall-clock timeout, 64 KiB output cap, subprocess-group termination on timeout, and sanitized JSON responses. This is process separation, **not a sandbox/security boundary**.

To deploy on Plesk: pull the latest backend, retain the previously installed private libraries, run `npm test` through Plesk's `test` command, restart the Node app (no React rebuild needed for this server-side change), then use **Run Chromium probe** in the existing React UI. A passing response returns `ok: true`, both 390px and 1440px viewports, and screenshot hashes. `private_libraries_missing` means the app's `.local-browser-libs/` folder is missing; use `run browser:local:install-all` if so.

The existing `run browser:local:probe` remains a separate command-line diagnostic. This milestone does not authorize untrusted URL capture, remove Playwright's default `--no-sandbox`, or demonstrate concurrent production workloads. Do not expose this endpoint without its API authentication.

### Plesk browser-cache mismatch fix

If the local `run browser:local:probe` succeeds but `POST /api/browser/probe` says `browser_not_installed`, Passenger may resolve a different home/cache directory from the npm runner. The browser subprocess now resolves a cache containing `chromium_headless_shell-*` and explicitly passes `PLAYWRIGHT_BROWSERS_PATH` to its child. For this Plesk experiment, it can also use the verified `demo` user's Playwright cache; the optional `SYNDAMORPH_POC_BROWSER_CACHE` environment variable takes priority if the installation is moved. The API process itself does not inherit the private library path.

After updating the backend, run `npm test` and restart the Node application. Then retry **Run Chromium probe** from the React dashboard. Do not reinstall Chromium or the private libraries unless their folders have been removed.


## Experimental real AI workflow (integration checkpoint, not final production POC)

The backend now has a third job mode, `ai`, alongside the unchanged `mock` and `html` baselines. Both the React control panel and the separate `consumer-poc` WordPress plugin can submit it. This code path is **not deployed or live-provider verified merely because it is committed**.

Paid execution is **disabled by default**. After authorization and a verified budget, set `SYNDAMORPH_POC_ENABLE_PAID_AI=true` in the Node/Plesk environment to opt in. Removing it immediately disables new provider requests after restart. This explicit opt-in is not a substitute for monetary budget enforcement.

Configure these secrets **only on the Node/Plesk server**:

- `SYNDAMORPH_POC_ANTHROPIC_API_KEY`: a dedicated Anthropic API credential, never the WordPress transport key.
- `SYNDAMORPH_POC_ANTHROPIC_MODEL`: the **exact provider API model identifier** approved for the experiment (do not infer an identifier from a product name).

The existing `SYNDAMORPH_POC_API_KEY` continues to authenticate the dashboard and WordPress consumer. Never paste the provider credential into WordPress or React. Restart the Node app after configuring the server secrets. Without explicit opt-in a job fails with `paid_ai_disabled`; missing credentials or model configuration produces `provider_not_configured`, not a mock fallback.

Submit `{"mode":"ai","title":"Hotel demo","sourceHtml":"<h1>Hotel demo</h1><p>Welcome to our hotel.</p>"}` via the normal authenticated POST `/api/jobs`. Poll `GET /api/jobs/{id}` and import the returned Gutenberg draft from WordPress **only when completed**. The backend admits one AI job at a time, makes at most four model calls (intake, Designer, Developer, Validator), uses strict JSON contracts, caps model output to 2,048 tokens per call, times out calls, rejects unsupported markup and fails closed on negative validation. It preserves phase history and provider usage counts. This is paid usage whenever valid credentials are configured.

**Limits:** This is an integration adapter, not a migration of the real SyndaMorph collaborative team. It currently accepts only the strict plain `h1`–`h6`/`p` subset, and the Validator performs model review plus deterministic HTML compilation. No real-site URL capture, visual comparison, adaptive surgery, WordPress editor/frontend visual QA, persistent job storage, or currency-denominated per-job budget enforcement is implemented here. The standalone Chromium probe remains separate. **Do not interpret four sequential role calls as proof of production-quality autonomous collaboration.** Do not use this experimental mode with untrusted clients or open public access.

### Validation gates

1. Run `npm install && npm test && npm run build` (GitHub Actions `POC checks` also runs these without any paid API calls).
2. Verify the original mock/HTML jobs and existing WordPress draft import still work.
3. Set the exact approved model and credential; obtain explicit approval for live provider usage and its budget before initiating paid jobs.
4. Execute one small real provider job; inspect phases, usage, provider failures and Gutenberg validity in WordPress. Failed paid jobs still count toward the allowed validation runs.
5. Only after this checkpoint passes: integrate the shared real-site browser capture, original SyndaMorph compiler, evidence-driven QA/surgery and budget enforcement. Those are **not complete** in this POC.

Do not change `gnznovus/SyndaMorph` main, its released v0.11.1, or the existing feature branch as part of this disposable experiment.
