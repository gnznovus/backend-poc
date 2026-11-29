import {browserProbe} from './browser-probe.js';

// Child process only: serialized JSON on stdout, no API server and no URLs.
const result=await browserProbe();
process.stdout.write(JSON.stringify(result)+'\n');
process.exitCode=result.ok?0:1;
