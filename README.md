## Architecture POC findings (2026-11-29)

**Feasibility verdict: PASS (POC).** See [evidence matrix and lead handoff](docs/ARCHITECTURE_POC_RESULTS_2026-11-29.md). A React-initiated real AI job completed; the WordPress-initiated real AI job traversed all four phases and returned an intentional validator rejection, proving the round trip and error reporting. Gutenberg draft import was verified separately with the mock pipeline. **A real-AI result imported through WordPress has not been demonstrated**; the POC is not a production-readiness certification.

# SyndaMorph Hub architecture POC

**Disposable experiment.** A React operations UI backed by a standalone Node.js API. It simulates SyndaMorph's Source Intake → Designer → Developer → Validator pipeline and returns a deterministic Gutenberg page. No AI providers, WordPress internals, database, or production SyndaMorph code are used.

## Run

For the isolated Linux stack, archived GEN-000002 replay, and test commands, see [Local Docker migration audit](docs/LOCAL_DOCKER_AUDIT.md). The [compatibility matrix](docs/BACKEND_MIGRATION_AUDIT.md) records local evidence and the remaining hosted gates.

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

For an approved Plesk deployment, retain the previously installed private libraries, run `npm test`, restart the Node app, then use **Run Chromium probe** in the React UI. The probe returns `ok: true`, both 390px and 1440px viewports, and screenshot hashes. The worker can use system libraries or augment them with the app's existing `.local-browser-libs` directory. Run the rootless dependency commands only when the Chromium diagnostic identifies a missing native library.

The existing `run browser:local:probe` remains a separate command-line diagnostic. This milestone does not authorize untrusted URL capture, remove Playwright's default `--no-sandbox`, or demonstrate concurrent production workloads. Do not expose this endpoint without its API authentication.

### Plesk browser-cache mismatch fix

The browser subprocess selects a usable executable matching its Playwright revision. It checks an existing Playwright override, the optional shared `SYNDAMORPH_POC_BROWSER_CACHE`, the default cache, and the verified Plesk install. The Protocol v2 renderer also accepts a renderer-specific `SYNDAMORPH_RENDERER_BROWSER_CACHE` override. Cache and private-library changes apply only to the worker. See the [GEN-000002 root cause](docs/BACKEND_MIGRATION_AUDIT.md#gen-000002-root-cause).

After updating the backend, run `npm test` and restart the Node application. Then retry **Run Chromium probe** from the React dashboard. Do not reinstall Chromium or the private libraries unless their folders have been removed.


## Experimental AI provider configuration — backend-managed

The POC dashboard now supports **server-side encrypted provider credentials**, Anthropic model discovery, automatically resolved token prices from the maintained SyndaMorph pricing reference, a job-level budget estimate, and an explicit paid-AI toggle. There is **no need** to put an Anthropic API key, model ID, or paid-AI enable flag in Plesk environment variables.

Keep the existing `SYNDAMORPH_POC_API_KEY` environment variable: it authenticates both WordPress and the React dashboard and is the key material from which the provider-storage encryption key is derived using HKDF + AES-256-GCM. **Rotating this transport key makes existing encrypted provider settings unreadable; re-enter the provider credential afterward.** Use a strong random secret (32 bytes minimum recommended). This disposable POC uses one shared administrative secret rather than per-user authorization.

### First setup on Plesk

1. Pull the latest `gnznovus/backend-poc` **main**, run `npm test`, run `npm run build`, and restart the Node application.
2. Open the dashboard over HTTPS; enter the existing POC transport API key in **Backend access**.
3. Under **AI provider configuration**, click **Load saved settings** (optional on first use).
4. Paste an Anthropic API key, leave the model empty and paid AI disabled, and click **Save provider settings**. The credential is stored encrypted under `.poc-private/provider.enc.json` (gitignored, private file/directory permissions) and is never returned through the read API.
5. Click **Refresh provider models**; select a returned model **ID**. The model list is fetched directly from Anthropic using the saved server-side credential. Matching prices are attached from the maintained SyndaMorph snapshot verified November 24, 2026; the provider catalog itself does not return prices.
6. The **input/output USD per 1 million tokens** fields fill automatically and are read-only. Set only the **maximum job budget USD**. Unknown-price models cannot be enabled for paid jobs.
7. Save again with paid AI **disabled**. When ready for one explicitly authorized paid integration test, tick **Enable paid AI execution** and save. Disable it afterward if no further runs are approved.

### Backend API (all under existing X-API-Key authentication)

- `GET /api/provider/config`: masked status, selected model, pricing, max job budget and enabled state; never exposes the credential.
- `PUT /api/provider/config`: save/replace credential and model/pricing/budget/enable toggle, JSON request body.
- `GET /api/provider/models`: discover available Anthropic model IDs and friendly names, using the encrypted stored key.
- `POST /api/jobs` with `{"mode":"ai", "title":"Hotel demo", "sourceHtml":"<h1>Hotel demo</h1><p>Welcome.</p>"}`: run the constrained four-stage POC. The WordPress `consumer-poc` already supports this mode and imports validated native Gutenberg drafts.

Prices are server-enforced based on the exact model ID (not editable values submitted by the browser). Existing saved configurations with zero legacy prices are migrated logically when a known model is selected and saved. Verify the published price reference before new paid experiments; Haiku 5.5 has a higher rate for prompts exceeding 100K tokens, outside the current small POC workload.\n\nThe pipeline **rejects jobs before the paid call** if disabled, unconfigured, or if a conservative four-call estimated maximum exceeds the configured per-job budget. It records returned token usage and estimates actual per-call cost using the maintained reference rates. The estimate assumes up to 32,768 input and 2,048 output tokens per call; it is **not** an exact provider billing cap, organization-wide spend limit or guaranteed token-count bound. Do not treat reference pricing estimates as provider-billed amounts or a guaranteed spending cap. The current POC also lacks persistent paid-job accounting, cumulative spending caps, and production-grade secret management; operate under tightly controlled credentials and authorization.

**This is still a limited integration POC.** Source is strict plain h1–h6 / p HTML, not a real captured web page. Four sequential provider calls do not represent full SyndaMorph collaboration. The fixed Chromium probe is separate; real Playwright discovery, the original SyndaMorph compiler, browser visual QA, Adaptive Surgery, persistent jobs, and full WordPress editor/frontend acceptance are still pending.

### Deployment verification

Run `npm test` and `npm run build`, then restart `app.js`. Check the new provider configuration panel, confirm credential masking, save a key first, discover models, then save selected model and budget (pricing auto-populates). Recheck existing mock, HTML, and Chromium probe workflows. A live paid test is **not** performed automatically by installing or running tests. The source POC main/stable `gnznovus/SyndaMorph` remains untouched.

### Provider card regression fix

The React model selector retains the saved model ID while the live catalog is loading, reconciles selected-model pricing when the catalog returns, and derives the displayed read-only rates from the matching model. Saving provider settings no longer depends on a frontend-only pricing object: the backend remains responsible for rejecting unpriced models when paid execution is enabled. This update does not alter the encrypted credential store or enable paid jobs. Validate the selected model remains visible after **Load saved settings**, **Refresh provider models**, and page reload; then save without re-entering the Anthropic key.

### First live Haiku 5.5 failure investigation

The first live paid test ended at Source Intake with `provider_request_failed` before any role output. The original API client hard-coded `temperature: 0`; Haiku 5.5 does not accept non-default sampling overrides. The request now omits the sampling parameter, and HTTP failures are mapped to sanitized categories (invalid request, authentication, billing, permission, unavailable model, rate limit, upstream unavailable), without exposing response bodies or credentials. Tests cover this request shape and error categorization without paid calls.

After Plesk pulls the patch: run `npm test`, `npm run build` if desired (this change is backend-only), restart Node.js, and verify the saved configuration remains intact. **Do not blind-retry paid jobs**: the original failing request's HTTP status was not logged. Retry one controlled fixture only after confirming the regression suite and explicit approval of additional provider spend. If another error occurs, report its sanitized code; it is not evidence the previous error's cause was confirmed.
