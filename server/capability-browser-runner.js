import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {browserWorkerEnvironment} from './browser-runtime.js';
import {validateBrowserRequest} from './capability-browser.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const entry=path.join(root,'server','capability-browser-child.js');
export function runBrowserCapability(input,{spawnProcess=spawn,timeoutMs=30000}={}) {
  const payload=JSON.stringify(validateBrowserRequest(input));
  const workerEnv=browserWorkerEnvironment();
  return new Promise(resolve=>{
    let done=false,child,bytes=0,output='';
    let timer;
    const finish=result=>{if(done)return;done=true;clearTimeout(timer);resolve(result);};
    const kill=()=>{try{
      if(process.platform!=='win32'&&child?.pid)process.kill(-child.pid,'SIGKILL');
      else child?.kill('SIGKILL');
    }catch{try{child?.kill('SIGKILL');}catch{}}};
    try {
      child=spawnProcess(process.execPath,[entry],{
        cwd:root,detached:process.platform!=='win32',stdio:['pipe','pipe','ignore'],
        env:workerEnv
      });
      timer=setTimeout(()=>{kill();finish({ok:false,error:'browser_timeout'});},timeoutMs);
      timer.unref?.();
      child.stdout.on('data',chunk=>{
        bytes+=chunk.length;
        if(bytes>3200000){kill();finish({ok:false,error:'browser_output_too_large'});}
        else output+=chunk.toString('utf8');
      });
      child.on('error',()=>finish({ok:false,error:'browser_unavailable'}));
      child.on('close',()=>{
        if(done)return;
        try{
          const result=JSON.parse(output.trim());
          if(typeof result?.ok!=='boolean')throw Error();
          finish(result);
        }catch{finish({ok:false,error:'browser_unavailable'});}
      });
      child.stdin.on('error',()=>{});
      child.stdin.end(payload);
    }catch{kill();finish({ok:false,error:'browser_unavailable'});}
  });
}
