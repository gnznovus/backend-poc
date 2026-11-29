import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {runIsolatedBrowserProbe, resolveBrowserCache} from './browser-probe-runner.js';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('isolated probe returns a controlled error without local dependency directory',async()=>{
  // This condition depends on the test host; if the directory exists, exercise mock instead.
  const result=await runIsolatedBrowserProbe({spawnProcess:() => { throw Error('denied'); }});
  assert.equal(result.ok,false);
  assert.ok(['private_libraries_missing','subprocess_start_failed'].includes(result.reason));
});

test('isolated child does not receive API key or node startup overrides',async()=>{
  const result=await runIsolatedBrowserProbe({
    spawnProcess:(_bin,_args,options)=>{
      assert.equal(options.env.SYNDAMORPH_POC_API_KEY,undefined);
      assert.equal(options.env.NODE_OPTIONS,undefined);
      assert.equal(options.env.NODE_EXTRA_CA_CERTS,undefined);
      assert.match(options.env.LD_LIBRARY_PATH,/\.local-browser-libs/);
      const child=new EventEmitter();
      child.stdout=new EventEmitter();child.pid=undefined;
      queueMicrotask(()=>{
        child.stdout.emit('data',Buffer.from('{"ok":true,"browser":"chromium","viewports":[]}\n'));
        child.emit('close',0);
      });
      return child;
    }
  });
  if(result.reason==='private_libraries_missing')return;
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

test('browser cache selection is explicit and independent of runtime HOME',()=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'sm-browser-cache-test-'));
  try {
    mkdirSync(path.join(dir,'chromium_headless_shell-1255'));
    assert.equal(resolveBrowserCache({env:{SYNDAMORPH_POC_BROWSER_CACHE:dir},home:'/nonexistent/home'}),dir);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
