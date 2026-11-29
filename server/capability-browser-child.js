import {inspectHtml} from './capability-browser.js';
let data='';
try {
  for await (const chunk of process.stdin) {
    data+=chunk.toString('utf8');
    if(Buffer.byteLength(data,'utf8')>20000)throw Error('invalid_browser_request');
  }
  const result=await inspectHtml(JSON.parse(data));
  process.stdout.write(JSON.stringify(result)+'\n');
} catch(error) {
  const allowed=new Set(['invalid_browser_request','browser_not_installed','browser_timeout','browser_unavailable']);
  process.stdout.write(JSON.stringify({ok:false,error:allowed.has(error.message)?error.message:'browser_unavailable'})+'\n');
  process.exitCode=1;
}
