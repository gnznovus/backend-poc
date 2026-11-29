# Local Docker migration audit

The image uses Node 26.13.1 and Playwright 1.64.1 with pinned base digests, separate package locks and the official Chromium/native-library layer. The application runs as `pwuser` with a read-only root, bounded shared memory, memory and process counts. The gateway listens on container port 3105. It starts the same lazy authenticated renderer on a private IPv4 loopback port and launches one worker process per inspection. An internal Compose network has no published host port. Use `docker compose exec` from the local checkout for audit traffic.

## Start the stack

Use the experimental `backend-poc` checkout and the locally supplied GEN-000002 export. The initializer creates disposable credentials without AI execution scope and copies the export into the ignored fixture directory. It preserves an existing `.env` file. The image excludes local config, private data, and fixtures.

```bash
node scripts/init-audit-env.mjs /path/to/GEN-000002.json
docker compose build
docker compose up -d --wait
docker compose ps
docker compose logs --tail 30
```

Use `docker compose build --no-cache` to check a clean build. Mount `local-fixtures` read-only for replay. The named `audit-data` volume retains local receipts and any test state across `docker compose down`.

## Verify and replay

Run Chromium commands one at a time in the audit environment. Renderer cancellation checks run in a one-off container so the PID namespace contains only their own browser jobs.

```bash
docker compose exec -T backend node scripts/audit-http.mjs
docker compose exec -T backend node scripts/renderer-replay.mjs /fixtures/GEN-000002.json gateway
docker compose exec -T backend node scripts/renderer-replay.mjs /fixtures/GEN-000002.json standalone
docker compose exec -T -e PLAYWRIGHT_BROWSERS_PATH=/tmp/audit-empty-cache -e SYNDAMORPH_RENDERER_BROWSER_CACHE=/ms-playwright backend node scripts/renderer-replay.mjs /fixtures/GEN-000002.json passenger
docker compose exec -T backend npm run renderer:diagnose
docker compose exec -T backend npm run renderer:gateway:diagnose
docker compose exec -T backend node --test scripts/renderer-passenger.test.js
docker compose exec -T backend npm test
docker compose run --rm --no-deps -T backend npm run renderer:test
```

Use replay mode `isolated` to exercise a disposable gateway without the Passenger hook. The `passenger` mode uses the application's real startup entry and HTTP paths with a test hook that models Passenger listener selection. In both cases the replay validates ordered 1440, 768 and 375 evidence and sends those screenshots back through the real visual comparison endpoint. It reports only hashes and evidence counts by default.

To pass the real envelopes through the WordPress validator, record them in the named volume and keep the exported recording private. Use a fresh output filename for each run.

```bash
docker compose exec -T backend node scripts/renderer-replay.mjs /fixtures/GEN-000002.json gateway /app/.poc-private/gen-000002-response.json
docker compose cp backend:/app/.poc-private/gen-000002-response.json /path/to/private/gen-000002-response.json
php /path/to/SyndaMorph/tests/shared-renderer-transport-test.php /path/to/private/gen-000002-response.json
docker compose down
```

Docker supplies Ubuntu's Chromium libraries, a fixed Playwright cache, a dedicated user and an init process. Plesk supplies Passenger, a different home/cache, hosting limits and a reverse HTTPS proxy. The fixture models Passenger's `listen` hook. Validate the actual Passenger host, HTTPS transport, and live Chromium only after separate deployment approval. No Docker command here targets Plesk or sends paid provider traffic.

## Reference capture worker

The optional `source:capture` consumer scope allows the four routes under `/api/capabilities/capture/`: `GET /healthz`, `POST /capture`, `POST /production-source` and `POST /production-touch`. Set `SYNDAMORPH_POC_CAPTURE_ORIGIN` to `http://capture:3100` on a trusted private Docker network or `http://127.0.0.1:3100` for a same-host worker. Set `SYNDAMORPH_POC_CAPTURE_TOKEN` to the worker's server-only token and `SYNDAMORPH_POC_CAPTURE_CONSUMER` to the consumer ID that owns that worker and its archive volume. The owner must also have the capture scope. Keep the worker's host allowlist in place and keep the worker port private.
