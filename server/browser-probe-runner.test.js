import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {runIsolatedBrowserProbe} from './browser-probe-runner.js';
import {browserWorkerEnvironment, chromiumShellPath, resolveBrowserCache} from './browser-runtime.js';
import {createRequire} from 'node:module';
import {mkdtempSync,mkdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('isolated probe reports a controlled subprocess startup error',async()=>{
  const result=await runIsolatedBrowserProbe({spawnProcess:() => { throw Error('denied'); }});
  assert.equal(result.ok,false);
  assert.equal(result.reason,'subprocess_start_failed');
});

test('isolated child does not receive API key or node startup overrides',async()=>{
  const result=await runIsolatedBrowserProbe({
    spawnProcess:(_bin,_args,options)=>{
      assert.equal(options.env.SYNDAMORPH_POC_API_KEY,undefined);
      assert.equal(options.env.SYNDAMORPH_POC_CONSUMER_KEYS_JSON,undefined);
      assert.equal(options.env.NODE_OPTIONS,undefined);
      assert.equal(options.env.NODE_EXTRA_CA_CERTS,undefined);
      const child=new EventEmitter();
      child.stdout=new EventEmitter();child.pid=undefined;
      queueMicrotask(()=>{
        child.stdout.emit('data',Buffer.from('{"ok":true,"browser":"chromium","viewports":[]}\n'));
        child.emit('close',0);
      });
      return child;
    }
  });
  assert.equal(result.ok,true);
});

test('isolated child invalid output is sanitized',async()=>{
  const result=await runIsolatedBrowserProbe({
    spawnProcess:()=>{
      const child=new EventEmitter();child.stdout=new EventEmitter();child.pid=undefined;
      queueMicrotask(()=>{child.stdout.emit('data',Buffer.from('secret path /tmp/foo'));child.emit('close',1);});
      return child;
    }
  });
  assert.equal(result.ok,false);
  assert.ok(!JSON.stringify(result).includes('/tmp/foo'));
});

test('renderer selects an executable matching its Playwright pin despite a different runtime home',()=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'sm-browser-cache-test-'));
  try {
    const localRequire=createRequire(import.meta.url);
    const manifest=localRequire(path.join(path.dirname(localRequire.resolve('playwright-core/package.json')),'browsers.json'));
    const revision=manifest.browsers.find(x=>x.name==='chromium-headless-shell').revision;
    const installed=path.join(dir,'correct');
    const wrong=path.join(dir,'wrong');
    for(const [cache,release] of [[installed, revision],[wrong, '99999']]){
      const executable=path.join(cache,...chromiumShellPath(release));
      mkdirSync(path.dirname(executable),{recursive:true});
      // The audit container mounts temporary storage without execute permission.
      // Test the executable probe using a path to a binary on the runtime filesystem.
      if(process.platform==='win32')writeFileSync(executable,'fixture',{mode:0o755});
      else symlinkSync(process.execPath,executable);
    }
    const env={HOME:wrong,PLAYWRIGHT_BROWSERS_PATH:wrong,SYNDAMORPH_POC_BROWSER_CACHE:installed,
      SYNDAMORPH_POC_CONSUMER_KEYS_JSON:'private fixture',NODE_OPTIONS:'private fixture'};
    assert.equal(resolveBrowserCache({env}),installed);
    const worker=browserWorkerEnvironment({env});
    assert.equal(worker.PLAYWRIGHT_BROWSERS_PATH,installed);
    assert.equal(env.PLAYWRIGHT_BROWSERS_PATH,wrong);
    assert.equal(worker.SYNDAMORPH_POC_CONSUMER_KEYS_JSON,undefined);
    assert.equal(worker.NODE_OPTIONS,undefined);
    assert.equal(resolveBrowserCache({env:{PLAYWRIGHT_BROWSERS_PATH:'0'}}),'0');
  } finally {rmSync(dir,{recursive:true,force:true});}
});
