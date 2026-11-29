'use strict';
// Self-contained original renderer regression runner. Never needs an externally
// managed test listener, production token or Plesk port reservation.
const {spawn} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const path = require('node:path');
const {createRendererServer} = require('../renderer/server');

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
    const libraryRoot=path.resolve(__dirname,'../.local-browser-libs');
    const libraryPath=require('node:fs').existsSync(libraryRoot)?
      [libraryRoot,process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'):
      process.env.LD_LIBRARY_PATH;
    const child=spawn(process.execPath,['--test',...tests],{
      cwd:path.resolve(__dirname,'..'),
      env:{...process.env,SYNDA_RENDER_TEST_URL:'http://127.0.0.1:'+address.port,
        SYNDAMORPH_RENDERER_TOKEN:token,
        ...(libraryPath?{LD_LIBRARY_PATH:libraryPath}:{})},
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
