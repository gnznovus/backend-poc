'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const { createRendererServer, runBrowserWorker } = require('./server');
const { MAX_RESPONSE, MAX_COMPARE_REQUEST } = require('./inspection-contract');
const token = 'renderer-transport-http-test-token-v1';
const auth = { 'x-syndamorph-renderer-token': token };

const inspect = (url, widths = [1440, 768, 375], protocol = 2) => fetch(url + '/inspect', {
    method: 'POST', headers: { 'content-type': 'application/json', ...auth },
    body: JSON.stringify({ html: '<section>fixture</section>', viewports: widths, inspectionProtocol: protocol }),
});

async function serve(t, worker) {
    const server = createRendererServer(worker, token);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    return 'http://127.0.0.1:' + server.address().port;
}

test('renderer authenticates every job before parsing or running Chromium', async t => {
    assert.throws(() => createRendererServer(undefined, ''), /private renderer token/);
    assert.throws(() => createRendererServer(undefined, token + '\n'), /private renderer token/);
    let launches = 0;
    const url = await serve(t, async () => { launches++; return []; });
    const routes = ['render','inspect','compare','crop','check-tabs','check-scroll-strips','check-disclosures',
        'check-image-strip','check-reveal-cards','check-rooms','check-compact-booking','check-header','check-offer','check-first-fold','check-footer','check-newsletter'];
    for (const path of routes) {
        for (const headers of [{}, {'x-syndamorph-renderer-token': 'x'.repeat(token.length)}]) {
            const refused = await fetch(url + '/' + path, { method: 'POST', headers, body: 'not JSON' });
            assert.equal(refused.status, 401);
            assert.equal(refused.headers.get('x-syndamorph-inspection-protocol'), null);
            assert.equal(refused.headers.get('x-syndamorph-renderer-build'), null);
            assert.deepEqual(await refused.json(), {error:'unauthorized'});
        }
    }
    assert.equal(launches, 0);
    const health = await fetch(url + '/healthz');
    assert.equal(health.headers.get('x-syndamorph-inspection-protocol'), null);
    assert.equal(health.headers.get('x-syndamorph-renderer-build'), null);
    assert.deepEqual(await health.json(), {status:'ok'});
    const wrongHealth = await fetch(url + '/healthz', {headers:{'x-syndamorph-renderer-token':'wrong'}});
    assert.equal(wrongHealth.status, 401);
    assert.equal(wrongHealth.headers.get('x-syndamorph-renderer-build'), null);
    const unknown = await fetch(url + '/unknown');
    assert.equal(unknown.status, 404);
    assert.equal(unknown.headers.get('x-syndamorph-renderer-build'), null);
});

test('runtime handshake and viewport request validation happen before Chromium', async t => {
    let launches = 0;
    const url = await serve(t, async (_html, widths) => {
        launches++;
        return widths.map(width => ({ width }));
    });
    const health = await fetch(url + '/healthz', {headers:auth});
    const info = await health.json();
    assert.equal(health.headers.get('x-syndamorph-inspection-protocol'), '2');
    assert.match(info.build, /^[a-f0-9]{64}$/);
    assert.equal(info.maxResponseBytes, MAX_RESPONSE);
    const stale = await inspect(url, [375], 999);
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).error, 'protocol_mismatch');
    for (const invalid of [[375,375], ['375'], null, [1930]]) {
        const response = await inspect(url, invalid);
        assert.equal(response.status, 400);
        assert.equal((await response.json()).error, 'invalid_viewports');
    }
    assert.equal(launches, 0);
    const explicit = await inspect(url, [375, 1680, 820]);
    assert.equal(explicit.headers.get('x-syndamorph-inspection-protocol'), '2');
    assert.equal(explicit.headers.get('x-syndamorph-renderer-build'), info.build);
    const raw = await explicit.text();
    assert.equal(Buffer.byteLength(raw), Number(explicit.headers.get('content-length')));
    assert.deepEqual(JSON.parse(raw).evidence.map(item => item.width), [375,1680,820]);
});

test('matched rasterization only accepts its fixed profile on full-page inspections', async t => {
    const calls = [];
    const url = await serve(t, async (_html, widths, _signal, options) => {
        calls.push(options);
        return widths.map(width => ({ width }));
    });
    const profile = 'grayscale-text-v1';
    const post = (route, options) => fetch(url + route, { method:'POST',headers:auth,
        body:JSON.stringify({html:'<main>Fixture</main>',viewports:[375],rasterProfile:profile,...options}) });
    for (const [route, options] of [['/render',{extent:'page'}], ['/inspect',{extent:'section'}],
        ['/inspect',{extent:'page',rasterProfile:'arbitrary'}], ['/inspect',{extent:'page',sourceFrames:{375:0}}]]) {
        const response = await post(route, options);
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), {error:'invalid_raster_profile'});
    }
    assert.equal(calls.length, 0);
    assert.equal((await post('/inspect',{extent:'page-fold'})).status, 200);
    assert.equal(calls[0].rasterProfile, profile);
});

test('Recorded Header rejects missing or mismatched source screenshots before launching Chromium', async t => {
    let launches = 0;
    const url = await serve(t, async (_html, widths) => {
        launches++;
        return widths.map(width => ({ width }));
    });
    const post = (viewports,frames) => fetch(url + '/check-header', {
        method:'POST',headers:auth,body:JSON.stringify({html:'<header>Fixture</header>',runtime:'void 0;',viewports,frames}),
    });
    for(const [widths,frames] of [[[375],{}],[[375],{768:{closed:'AA==',open:'AA=='}}],
        [[1440],{1440:{closed:'AA==',panels:[]}}]]){
        const response=await post(widths,frames);
        assert.equal(response.status,400);
        assert.deepEqual(await response.json(),{error:'invalid_html'});
    }
    assert.equal(launches,0);
    assert.equal((await post([1024,1023],{})).status,200);
    assert.equal(launches,1);
});

test('Desktop Offer requires its pinned state only on the observed desktop viewport', async t => {
    let launches=0;
    const url=await serve(t,async (_html,widths)=>{launches++;return widths.map(width=>({width}));});
    const post=(viewports,frame)=>fetch(url+'/check-offer',{method:'POST',headers:auth,
        body:JSON.stringify({html:'<section>Offer fixture</section>',runtime:'void 0;',viewports,frame})});
    assert.equal((await post([1440],null)).status,400);
    assert.equal((await post([375],'/9j/')).status,400);
    assert.equal(launches,0);
    assert.equal((await post([1023,375],null)).status,200);
    assert.equal(launches,1);
});

test('first-fold replay requires exact frame extents and a local anchor before launching Chromium', async t => {
    let launches=0;
    const url=await serve(t,async (_html,widths)=>{launches++;return widths.map(width=>({width}));});
    const frame=(top,extent)=>({image:'/9j/aaaa',top,extent});
    const frames={1440:{fold:frame(0,900),hero:frame(141,760),pair:frame(141,1352)}};
    const post=(values={})=>fetch(url+'/check-first-fold',{method:'POST',headers:auth,
        body:JSON.stringify({html:'<section>First fold</section>',runtime:'void 0;',viewports:[1440,1024],
            frames,title:'Recorded title',copy:{desktop:'Hero',compact:'Recorded title',intro:'Recorded title'},
            anchor:'#rooms',...values})});
    assert.equal((await post({frames:{}})).status,400);
    assert.equal((await post({frames:{1440:{...frames[1440],pair:frame(140,1352)}}})).status,400);
    assert.equal((await post({anchor:'https://example.invalid/#rooms'})).status,400);
    assert.equal((await post({viewports:[1440,768]})).status,400);
    assert.equal(launches,0);
    assert.equal((await post()).status,200);
    assert.equal(launches,1);
});

test('footer inspection rejects absent, extra and unbounded pinned frames', async t => {
    let launches=0;
    const url=await serve(t,async (_html,widths)=>{launches++;return widths.map(width=>({width}));});
    const frame={top:8191.1875,extent:616,image:'/9j/aaaa'};
    const post=frames=>fetch(url+'/check-footer',{method:'POST',headers:auth,
        body:JSON.stringify({html:'<footer>Footer fixture</footer>',viewports:[1024,375],frames})});
    assert.equal((await post({})).status,400);
    assert.equal((await post({375:{...frame,extent:901}})).status,400);
    assert.equal((await post({375:frame,1024:frame})).status,400);
    assert.equal(launches,0);
    assert.equal((await post({375:frame})).status,200);
    assert.equal(launches,1);
});

test('newsletter replay requires the exact closed and open source frames',async t=>{
    let launches=0;
    const url=await serve(t,async(_html,widths)=>{launches++;return widths.map(width=>({width}));});
    const image='/9j/aaaa',top=8713.171875;
    const frames={1440:{image,top,extent:451}},open={x:620,y:top-104,width:280,height:320,image};
    const post=overrides=>fetch(url+'/check-newsletter',{method:'POST',headers:auth,
        body:JSON.stringify({html:'<section>Newsletter</section>',viewports:[1440],runtime:'void 0;',frames,open,...overrides})});
    assert.equal((await post({open:null})).status,400);
    assert.equal((await post({open:{...open,y:open.y+1}})).status,400);
    assert.equal((await post({viewports:[375],frames:{375:{image,top:6672.421875,extent:411}}})).status,400);
    assert.equal(launches,0);
    assert.equal((await post({})).status,200);
    assert.equal(launches,1);
});

test('concurrent inspection receives a bounded busy response and the slot is released', async t => {
    let release, entered;
    const started = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    const url = await serve(t, async (_html, widths) => {
        entered();
        await gate;
        return widths.map(width => ({ width }));
    });
    const first = inspect(url);
    await started;
    try {
        const busy = await inspect(url);
        assert.equal(busy.status, 429);
        assert.equal(busy.headers.get('retry-after'), '1');
        assert.deepEqual(await busy.json(), { error: 'renderer_busy' });
        assert.equal((await fetch(url + '/healthz')).status, 200);
    } finally { release(); }
    assert.equal((await first).status, 200);
    assert.equal((await inspect(url)).status, 200);
});

test('worker timeout, process exit, output cap and malformed evidence are distinguished', async t => {
    const cases = [
        ["setInterval(()=>{},1000)", 'browser_timeout', 504, 150],
        ["process.stderr.write('private fixture');process.exit(2)", 'worker_crash', 503],
        ["process.stdout.write('{')", 'worker_invalid_json', 502],
        ["process.stdout.write(JSON.stringify({evidence:[]}))", 'missing_evidence', 502],
        ["process.stdout.write(JSON.stringify({evidence:[{width:390}]}))", 'viewport_mismatch', 502],
        ["process.stdout.write('x'.repeat("+ (MAX_RESPONSE+1) +"))", 'evidence_limit', 507],
    ];
    for (const [script, category, status, timeout] of cases) {
        await t.test(category, async sub => {
            const url = await serve(sub, (html,widths,signal) => runBrowserWorker(html,widths,signal,
                {workerArgs:['-e',script],timeoutMs:timeout??5000}));
            const response = await inspect(url,[375]);
            assert.equal(response.status,status);
            assert.deepEqual(await response.json(),{error:category});
            assert.equal((await fetch(url+'/healthz')).status,200);
        });
    }
});

test('comparison has its own bounded upload limit and rejects oversized requests', async t => {
    const url = await serve(t);
    const response = await fetch(url + '/compare', {
        method:'POST',headers:auth,body:' '.repeat(MAX_COMPARE_REQUEST+1),
    });
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), {error:'request_limit'});
});

test('worker can return verified-width subsets for client recovery', async t => {
    const url = await serve(t,(html,widths,signal)=>runBrowserWorker(html,widths,signal,{
        workerArgs:['-e','console.log(JSON.stringify({evidence:[{width:768},{width:1440}]}))'],
    }));
    const response = await inspect(url);
    assert.equal(response.status,200);
    assert.deepEqual((await response.json()).evidence.map(sample=>sample.width),[768,1440]);
});

test('credentials and Node preloads stay outside the browser worker', async t => {
    const privateKeys = ['SYNDAMORPH_RENDERER_TOKEN','SYNDAMORPH_POC_API_KEY','SYNDAMORPH_POC_CONSUMER_KEYS_JSON','ANTHROPIC_API_KEY','NODE_OPTIONS'];
    const env = {...process.env, ...Object.fromEntries(privateKeys.map(key=>[key, 'private-test-fixture']))};
    const url = await serve(t, (html, widths, signal) => runBrowserWorker(html, widths, signal, {
        env,
        workerArgs:['-e', 'const keys=JSON.parse(process.argv[1]); console.log(JSON.stringify({evidence:[{width:375,leaked:keys.some(key=>key in process.env)}]}))',JSON.stringify(privateKeys)],
    }));
    const result = await inspect(url, [375]);
    assert.equal(result.status, 200);
    assert.deepEqual((await result.json()).evidence, [{width:375,leaked:false}]);
});

test('aborting a real Chromium inspection releases its browser processes', {skip:process.platform!=='linux'}, async () => {
    const browsers = () => readdirSync('/proc').filter(name => /^\d+$/.test(name)).filter(pid => {
        try { return /^(?:chrome|chromium)/.test(readFileSync('/proc/'+pid+'/comm','utf8')); }
        catch (_) { return false; }
    });
    const baseline = browsers();
    const controller = new AbortController();
    const result = runBrowserWorker('<section>Cancellation fixture</section>', [1440,768,375],controller.signal)
        .catch(error => error);
    let launched = false;
    try {
        for (let i=0;i<80;i++) {
            if (browsers().some(pid => !baseline.includes(pid))) { launched = true; break; }
            await new Promise(resolve => setTimeout(resolve,25));
        }
        assert.ok(launched, 'The test must abort after launching Chromium');
    } finally { controller.abort(); }
    assert.equal((await result).code,'request_aborted');
    for (let i=0;i<20&&browsers().some(pid=>!baseline.includes(pid));i++)
        await new Promise(resolve => setTimeout(resolve,50));
    assert.deepEqual(browsers().filter(pid=>!baseline.includes(pid)),[], 'Chromium processes leaked after cancellation');
});
