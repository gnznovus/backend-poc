import {browserProbe} from '../server/browser-probe.js';
import {chromium} from 'playwright';
import {readdir,access} from 'node:fs/promises';
import {constants} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const result=await browserProbe();
console.log(JSON.stringify(result,null,2));

if (!result.ok) {
  // This information stays in the private Plesk npm output, never the public API.
  const browsersPath=process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(),'.cache','ms-playwright');
  let installedEntries=[];
  try {installedEntries=(await readdir(browsersPath)).filter(name=>name.startsWith('chromium'));} catch(error) {
    installedEntries=['cache_unavailable:'+String(error?.code||'unknown')];
  }
  const candidates=[];
  for(const name of installedEntries) {
    if(!name.startsWith('chromium')) continue;
    // Current Chromium Headless Shell archive layouts vary by Playwright version.
    for(const sub of ['chrome-headless-shell-linux64/chrome-headless-shell','chrome-linux/headless_shell','chrome-linux64/chrome','chrome-linux/chrome']) {
      const target=path.join(browsersPath,name,sub);
      try {await access(target,constants.X_OK);candidates.push({name,sub,status:'executable'});}
      catch(error) {if(error?.code==='EACCES')candidates.push({name,sub,status:'permission_denied'});}
    }
  }
  console.error('\nLocal Chromium diagnostics (NOT exposed through API):');
  console.error(JSON.stringify({
    user:os.userInfo().username,
    home:os.homedir(),
    playwrightBrowsersPath:browsersPath,
    installedEntries,
    executableCandidates:candidates,
    // playwright.chromium.executablePath() points to the full Chromium binary.
    // It is NOT the executable used by default headless-shell launch.
    fullChromiumExecutable:chromium.executablePath()
  },null,2));
  try {
    const browser=await chromium.launch({headless:true,timeout:15000});
    await browser.close();
    console.error('Direct headless-shell launch: success; probe failed during rendering.');
  } catch(error) {
    console.error('Direct headless-shell launch error:\n'+String(error?.message||error));
  }
  process.exitCode=1;
}
