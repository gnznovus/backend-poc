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
