import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const privateLibs=path.join(root,'.local-browser-libs');
const entry=path.join(root,'server','browser-probe-child.js');
const MAX_OUTPUT=65536;
const TIMEOUT_MS=30000;

export function runIsolatedBrowserProbe({spawnProcess=spawn, timeoutMs=TIMEOUT_MS}={}) {
  if (!existsSync(privateLibs)) {
    return Promise.resolve({ok:false,browser:'chromium',reason:'private_libraries_missing'});
  }
  return new Promise(resolve=>{
    let child, settled=false, output='', outputBytes=0, timedOut=false, tooLarge=false;
    const finish=result=>{
      if(settled)return;
      settled=true;
      clearTimeout(timer);
      resolve(result);
    };
    const terminate=()=>{
      if(!child)return;
      try {
        if(process.platform!=='win32' && child.pid)process.kill(-child.pid,'SIGKILL');
        else child.kill('SIGKILL');
      } catch {try{child.kill('SIGKILL');}catch{}}
    };
    let timer;
    try {
      // Only the child inherits the private library path. Never mutate process.env.
      child=spawnProcess(process.execPath,[entry],{
        cwd:root,
        detached:process.platform!=='win32',
        stdio:['ignore','pipe','ignore'],
        env:{...Object.fromEntries(Object.entries(process.env).filter(([key])=>!['SYNDAMORPH_POC_API_KEY','NODE_OPTIONS','NODE_EXTRA_CA_CERTS'].includes(key))),LD_LIBRARY_PATH:[privateLibs,process.env.LD_LIBRARY_PATH].filter(Boolean).join(':')}
      });
      timer=setTimeout(()=>{timedOut=true;terminate();finish({ok:false,browser:'chromium',reason:'browser_timeout'});},timeoutMs);
      timer.unref?.();
      child.stdout?.on('data',chunk=>{
        outputBytes+=chunk.length;
        if(outputBytes>MAX_OUTPUT){
          tooLarge=true;terminate();
          finish({ok:false,browser:'chromium',reason:'probe_output_too_large'});
        }else output+=chunk.toString('utf8');
      });
      child.on('error',()=>finish({ok:false,browser:'chromium',reason:'subprocess_start_failed'}));
      child.on('close',code=>{
        if(timedOut||tooLarge||settled)return;
        try {
          const result=JSON.parse(output.trim());
          if(!result||typeof result.ok!=='boolean'||result.browser!=='chromium')throw Error('bad_probe_result');
          finish(result);
        } catch {finish({ok:false,browser:'chromium',reason:code===0?'invalid_probe_output':'subprocess_failed'});}
      });
    } catch {
      if(timer)clearTimeout(timer);
      finish({ok:false,browser:'chromium',reason:'subprocess_start_failed'});
    }
  });
}
