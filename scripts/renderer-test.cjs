'use strict';
// Self-contained original renderer regression runner. Never needs an externally
// managed test listener, production token or Plesk port reservation.
const {spawn} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const {createRendererServer} = require('../renderer/server');

// The in-process test server owns the real browser workers. Set its native
// library path before it spawns any worker, not just in the test-client child.
const libraryRoot=path.resolve(__dirname,'../.local-browser-libs');
if(fs.existsSync(libraryRoot)){
  const existing=(process.env.LD_LIBRARY_PATH||'').split(':').filter(Boolean);
  if(!existing.includes(libraryRoot))
    process.env.LD_LIBRARY_PATH=[libraryRoot,...existing].join(':');
}

async function main() {
  const token=randomBytes(40).toString('hex');
  const server=createRendererServer(undefined,token);
  try {
    await new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen(0,'127.0.0.1',()=>{
        server.off('error',reject);
        resolve();
      });
    });
    const address=server.address();
    if(!address || typeof address==='string')throw Error('renderer_test_bind_failed');
    const tests=['transport.test.js','inspect.test.js','overlap.test.js']
      .map(file=>path.resolve(__dirname,'../renderer',file));
    // The cancellation fixture observes Chromium processes in this PID
    // namespace, so other Chromium tests must not launch alongside it.
    const child=spawn(process.execPath,['--test','--test-concurrency=1',...tests],{
      cwd:path.resolve(__dirname,'..'),
      env:{...process.env,SYNDA_RENDER_TEST_URL:'http://127.0.0.1:'+address.port,
        SYNDAMORPH_RENDERER_TOKEN:token,
        ...(process.env.LD_LIBRARY_PATH?{LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH}:{})},
      stdio:'inherit'
    });
    const exit=await new Promise(resolve=>{
      child.once('error',()=>resolve(1));
      child.once('exit',(code,signal)=>resolve(signal?1:code??1));
    });
    process.exitCode=exit;
  } finally {
    await new Promise(resolve=>server.close(()=>resolve()));
  }
}
main().catch(error=>{
  // Do not echo credentials or opaque environment values to logs.
  console.error('Renderer test harness failed:',error.code||'renderer_test_startup_failed');
  process.exitCode=1;
});
