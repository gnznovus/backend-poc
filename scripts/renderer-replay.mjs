import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../renderer/package.json', import.meta.url));
const { MAX_RESPONSE, MAX_SCREENSHOT } = require('./inspection-contract.js');
const { decode } = require('jpeg-js');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const widths = [1440, 768, 375];
const file = process.argv[2] ?? '/fixtures/GEN-000002.json';
const mode = process.argv[3] ?? 'gateway';
const evidencePath = process.argv[4];
assert.ok(['gateway', 'standalone', 'isolated', 'passenger'].includes(mode), 'Use gateway, standalone, isolated or passenger');
assert.ok((await stat(file)).size <= 2 * 1024 * 1024, 'Archive exceeds replay limit');
const raw = await readFile(file);
const job = JSON.parse(raw);
assert.equal(job.jobId, 'GEN-000002');
const events = job.events;
const failed = events.find(event => event.type === 'inspection_error' && event.data?.stage === 'design_inspection');
assert.equal(failed?.data?.rendererCode, 'browser_crash');
assert.deepEqual(failed.data.expectedWidths, widths);
const isDesigner = event => event.data?.role === 'designer' && event.data.task === 'designer';
assert.equal(events.filter(event => event.type === 'agent_complete' && isDesigner(event)).length, 1);
const archived = events.filter(event => event.type === 'agent_delta' && isDesigner(event)).map(event => event.data.text).join('').trim();
const html = (archived.match(/^`{3}(?:html)?\s*([\s\S]*?)\s*`{3}$/i)?.[1] ?? archived).trim();
assert.ok(html.length > 0 && Buffer.byteLength(html) <= 120000 && /<section\b/i.test(html));
// Plain Designer inspection. Interactive runtimes and remote navigation are never requested.
assert.ok(!/<\s*(?:script|iframe|object|embed|form|link|meta)\b|\bon[a-z]+\s*=|\b(?:javascript:|https?:\/\/|@import)/i.test(html));

let server, stopPassenger, prefix = '/api/capabilities/renderer', auth, root = 'http://127.0.0.1:3105';
const testKey = randomBytes(32).toString('hex');
const testEnv = () => ({
  ...process.env, SYNDAMORPH_POC_API_KEY: randomBytes(32).toString('hex'),
  SYNDAMORPH_POC_CONSUMER_KEYS_JSON: JSON.stringify([{ id: 'audit_renderer', key: testKey, scopes: ['browser:inspect'] }]),
});
try {
  if (mode === 'standalone') {
    server = require('./server.js').createRendererServer(undefined, testKey);
    prefix = '';
    auth = { 'x-syndamorph-renderer-token': testKey };
  } else if (mode === 'isolated') {
    const env = testEnv();
    process.env.SYNDAMORPH_POC_API_KEY = env.SYNDAMORPH_POC_API_KEY;
    process.env.SYNDAMORPH_POC_CONSUMER_KEYS_JSON = env.SYNDAMORPH_POC_CONSUMER_KEYS_JSON;
    server = (await import('../server/index.js')).createServer();
    auth = { 'x-consumer-key': testKey };
  } else if (mode === 'passenger') {
    const preloader = fileURLToPath(new URL('./fixtures/passenger-listener.cjs', import.meta.url));
    const child = fork(fileURLToPath(new URL('../app.js', import.meta.url)), [], {
      execArgv: ['--require', preloader], silent: true, env: testEnv(),
    });
    const exited = once(child,'exit');
    stopPassenger = async () => { child.kill(); await exited; };
    const [{ publicPort }] = await Promise.race([
      once(child,'message',{signal:AbortSignal.timeout(10000)}),
      exited.then(() => { throw new Error('Passenger fixture exited before bind'); }),
    ]);
    assert.ok(Number.isInteger(publicPort));
    root = `http://127.0.0.1:${publicPort}`;
    auth = { 'x-consumer-key': testKey };
  } else {
    const keys = JSON.parse(process.env.SYNDAMORPH_POC_CONSUMER_KEYS_JSON ?? '[]');
    const key = keys.find(candidate => candidate.id === 'audit_renderer' && candidate.scopes.includes('browser:inspect'))?.key;
    assert.ok(key, 'The local audit renderer consumer is required');
    auth = { 'x-consumer-key': key };
  }
  if (server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    root = `http://127.0.0.1:${server.address().port}`;
  }
  async function request(route, body, headers = auth) {
    return fetch(root + prefix + route, {
      method: body ? 'POST' : 'GET',
      headers: body ? { ...headers, 'content-type': 'application/json' } : headers,
      body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(90000),
    });
  }
  const health = await request('/healthz');
  assert.equal(health.status, 200, 'Renderer health failed');
  const healthText = await health.text();
  const ready = JSON.parse(healthText);
  const build = health.headers.get('x-syndamorph-renderer-build');
  assert.match(build ?? '', /^[a-f0-9]{64}$/);
  assert.equal(build, ready.build);
  assert.equal(health.headers.get('x-syndamorph-inspection-protocol'), '2');
  assert.equal(ready.inspectionProtocol, 2);
  const denied = await request('/inspect', { html, viewports: widths }, {});
  assert.equal(denied.status, mode === 'standalone' ? 401 : 403);
  await denied.body.cancel();
  const result = await request('/inspect', { html, viewports: widths });
  const text = await result.text();
  assert.ok(Buffer.byteLength(text) <= MAX_RESPONSE);
  const data = JSON.parse(text);
  if (result.status !== 200) {
    console.log(JSON.stringify({ mode, archiveSha256: sha(raw), htmlSha256: sha(html), http: result.status,
      error: /^[a-z_]{3,48}$/.test(data.error ?? '') ? data.error : 'unexpected_failure' }));
    throw new Error('Inspection replay failed');
  }
  assert.equal(result.headers.get('x-syndamorph-inspection-protocol'), '2');
  assert.equal(result.headers.get('x-syndamorph-renderer-build'), build);
  if (mode !== 'standalone') assert.equal(result.headers.get('x-syndamorph-gateway'), 'renderer-proxy-v2');
  assert.deepEqual(data.evidence.map(sample => sample.width), widths);
  const evidence = data.evidence.map(sample => {
    assert.ok(sample.snapshot?.elements?.length > 0 && Array.isArray(sample.a11y));
    assert.ok(typeof sample.screenshot === 'string' && sample.screenshot.length <= MAX_SCREENSHOT);
    const image = Buffer.from(sample.screenshot, 'base64');
    assert.equal(image.toString('base64'), sample.screenshot);
    const jpeg = decode(image, { maxResolutionInMP: 10, maxMemoryUsageInMB: 96 });
    assert.equal(jpeg.width, sample.width);
    assert.equal(jpeg.height, 900);
    return { width: jpeg.width, height: jpeg.height, screenshotSha256: sha(image), elements: sample.snapshot.elements.length, a11yFindings: sample.a11y.length };
  });
  const screenshots = data.evidence.map(({width,screenshot}) => ({width,screenshot}));
  const compared = await request('/compare', { reference: screenshots, native: screenshots });
  assert.equal(compared.status, 200);
  assert.equal(compared.headers.get('x-syndamorph-renderer-build'), build);
  const comparison = (await compared.json()).comparison;
  assert.deepEqual(comparison.map(sample=>sample.width), widths);
  assert.ok(comparison.every(sample=>sample.pixelDifferenceRatio===0), 'Identical screenshots must compare identically');
  if (evidencePath) {
    const capture = (response, body) => ({ status: response.status, headers: Object.fromEntries(response.headers), body });
    await writeFile(evidencePath, JSON.stringify({ health: capture(health, healthText), inspection: capture(result, text) }), { mode: 0o600, flag: 'wx' });
  }
  console.log(JSON.stringify({ mode, archiveSha256: sha(raw), htmlSha256: sha(html), http: result.status, protocol: 2, build, evidence }, null, 2));
} catch (error) {
  // Failures before inspection also return no payload, paths, keys, or screenshot bytes in the report.
  console.error('GEN-000002 replay failed:', error.code === 'ERR_ASSERTION' ? 'contract validation' : 'local request or inspection');
  process.exitCode = 1;
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  if (stopPassenger) await stopPassenger();
}
// The isolated gateway owns a lazy private listener in the dedicated CLI process.
if (mode === 'isolated') process.exit(process.exitCode ?? 0);
