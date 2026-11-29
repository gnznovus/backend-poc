import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('./fixtures/passenger-listener.cjs', import.meta.url));
const rendererPath = '/api/capabilities/renderer/healthz';

for (const entry of ['app.js', '_passenger.cjs']) {
  test(`${entry} selects only the public listener for Passenger and serves authenticated Renderer v2 health`, { timeout: 15000 }, async t => {
    const secret = randomBytes(32).toString('hex');
    const consumerKey = randomBytes(32).toString('hex');
    const child = fork(fileURLToPath(new URL('../' + entry, import.meta.url)), [], {
      execArgv: ['--require', fixture], silent: true,
      env: { ...process.env, HOST: '127.0.0.1', PORT: '0', SYNDAMORPH_POC_API_KEY: secret,
        SYNDAMORPH_POC_CONSUMER_KEYS_JSON: JSON.stringify([{ id: 'renderer_test', key: consumerKey, scopes: ['browser:inspect'] }]) }
    });
    const exited = once(child, 'exit');
    t.after(async () => { child.kill(); await exited; });
    const privatePorts = [];
    child.on('message', message => { if (message.privatePort) privatePorts.push(message.privatePort); });
    const [{ publicPort }] = await Promise.race([
      once(child, 'message'),
      exited.then(([code]) => { throw new Error(`App exited before public bind (${code})`); })
    ]);
    const root = 'http://127.0.0.1:' + publicPort;
    const request = (url, headers) => fetch(url, { headers, signal: AbortSignal.timeout(5000) });
    const denied = await request(root + rendererPath);
    assert.equal(denied.status, 403);
    await denied.body.cancel();
    assert.deepEqual(privatePorts, [], 'unauthorized requests do not start the renderer');
    const responses = await Promise.all(Array.from({ length: 2 }, () =>
      request(root + rendererPath, { 'x-consumer-key': consumerKey })));
    for (const response of responses) {
      const data = await response.json();
      assert.equal(response.status, 200, JSON.stringify(data));
      assert.equal(data.inspectionProtocol, 2);
      assert.equal(response.headers.get('x-syndamorph-gateway'), 'renderer-proxy-v2');
      assert.equal(response.headers.get('x-syndamorph-inspection-protocol'), '2');
      const build = response.headers.get('x-syndamorph-renderer-build') ?? '';
      assert.match(build, /^[a-f0-9]{64}$/);
      assert.equal(data.build, build);
    }
    assert.equal(privatePorts.length, 1, 'concurrent requests share one loopback renderer');
    const privateRoot = 'http://127.0.0.1:' + privatePorts[0];
    const privateHealth = await request(privateRoot + '/healthz');
    assert.deepEqual(await privateHealth.json(), { status: 'ok' });
    assert.equal(privateHealth.headers.has('x-syndamorph-renderer-build'), false);
    const privateDenied = await fetch(privateRoot + '/inspect', { method: 'POST', signal: AbortSignal.timeout(5000) });
    assert.equal(privateDenied.status, 401);
    await privateDenied.body.cancel();
  });
}
