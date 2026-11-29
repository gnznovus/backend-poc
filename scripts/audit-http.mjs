import assert from 'node:assert/strict';

const keys = JSON.parse(process.env.SYNDAMORPH_POC_CONSUMER_KEYS_JSON ?? '[]');
const consumer = keys.find(key=>key.id==='audit_renderer');
const readOnly = keys.find(key=>key.id==='audit_reader');
assert.ok(consumer && readOnly && keys.every(key=>!key.scopes.includes('ai:execute')), 'Use only generated local audit credentials');
const root = 'http://127.0.0.1:3105';
const headersFor = key => ({'x-consumer-key':key.key});
async function request(route, expected, headers = {}, body) {
  const response = await fetch(root + route, {
    method: body ? 'POST' : 'GET',
    headers: body ? { ...headers, 'content-type': 'application/json' } : headers,
    body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(35000),
  });
  assert.equal(response.status, expected, route);
  return response.json();
}

assert.equal((await request('/api/health', 200)).ok, true);
const browserRoute = '/api/capabilities/browser/inspect';
const browserInput = {html:'<section><h1>Offline Chromium fixture</h1></section>',viewports:[375,1440],includeScreenshots:true};
await request(browserRoute, 403, headersFor(readOnly), browserInput);
await request('/api/capabilities/renderer/healthz', 403, headersFor(readOnly));
const browser = await request(browserRoute, 200, headersFor(consumer), browserInput);
assert.equal(browser.ok, true);
assert.deepEqual(browser.viewports.map(view=>view.width), browserInput.viewports);
assert.ok(browser.viewports.every(view=>view.text.includes('Offline Chromium fixture') && view.screenshot?.media_type==='image/png' &&
  /^[a-f0-9]{64}$/.test(view.screenshotSha256) && Buffer.from(view.screenshot.data, 'base64').length===view.screenshotBytes));
const settings = await request('/api/capabilities/ai/settings', 200, headersFor(consumer));
assert.equal(settings.hasProviderCredential, false);
assert.equal(settings.enabled, false);
const usage = await request('/api/capabilities/ai/usage', 200, headersFor(consumer));
assert.equal(usage.consumer, consumer.id);
assert.equal(usage.events, 0);
await request('/api/provider/config', 401, headersFor(consumer));
await request('/api/capabilities/ai/generate', 403, headersFor(consumer), {system:'Offline gate',input:'Offline gate',maxTokens:1});
console.log('PASS: local health, generic Chromium screenshot, renderer scopes, provider settings, private usage, and AI execution denial');
