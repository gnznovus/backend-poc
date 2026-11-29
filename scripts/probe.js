import {browserProbe} from '../server/browser-probe.js';
import {chromium} from 'playwright';
import {access} from 'node:fs/promises';
import {constants} from 'node:fs';
import os from 'node:os';

const result=await browserProbe();
console.log(JSON.stringify(result,null,2));

if (!result.ok) {
  // Local Plesk npm output only. Never expose raw launch failures via the HTTP API.
  const executable=chromium.executablePath();
  let executableStatus='missing';
  try {
    await access(executable,constants.X_OK);
    executableStatus='executable';
  } catch (error) {
    executableStatus=error.code==='EACCES'?'permission_denied':error.code==='ENOENT'?'missing':error.code||'unavailable';
  }
  console.error('\nLocal Chromium diagnostics (NOT exposed through API):');
  console.error(JSON.stringify({
    playwrightBrowsersPath:process.env.PLAYWRIGHT_BROWSERS_PATH||'(default)',
    home:os.homedir(),
    user:os.userInfo().username,
    expectedExecutable:executable,
    executableStatus
  },null,2));
  if (executableStatus==='executable') {
    try {
      const browser=await chromium.launch({headless:true,timeout:15000});
      await browser.close();
      console.error('Direct Chromium launch: success; probe failed later during rendering.');
    } catch(error) {
      console.error('Direct Chromium launch error:\n'+String(error?.message||error));
    }
  }
  process.exitCode=1;
}
