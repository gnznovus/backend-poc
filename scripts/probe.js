import {browserProbe} from '../server/browser-probe.js';
const result=await browserProbe();
console.log(JSON.stringify(result,null,2));
if (!result.ok) process.exitCode=1;
