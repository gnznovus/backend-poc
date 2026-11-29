'use strict';
/** Plesk npm-script safe, read-only probe for original SyndaMorph Chromium. */
const fs=require('node:fs');
const path=require('node:path');
const {createRequire}=require('node:module');

const root=path.resolve(__dirname,'..');
const localLibraries=path.join(root,'.local-browser-libs');
if(fs.existsSync(localLibraries)){
  process.env.LD_LIBRARY_PATH=[localLibraries,process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
}

const requireRenderer=createRequire(path.join(root,'renderer','package.json'));
const report=(key,value)=>console.log(key+': '+value);
const explain=(error)=>{
  const message=String(error?.message||error||'Unknown launch failure');
  // Playwright launch stderr is diagnostic, but never output environment,
  // authentication headers, arbitrary source HTML, or home directory paths.
  return message.replace(/\x1b\[[0-9;]*m/g,'')
    .replace(/(?:[A-Za-z]:\\|\/)(?:[^\s\n]*\/)?(?:\.cache|node_modules)\/[^\s\n]*/g,'[browser-path]')
    .slice(0,6000);
};
(async()=>{
  report('Node',process.version);
  report('OS',process.platform+' '+process.arch);
  let chromium;
  try {
    const playwright=requireRenderer('playwright');
    chromium=playwright.chromium;
    report('Renderer Playwright','installed');
  } catch(error) {
    report('Renderer Playwright','MISSING ('+(error?.code||'load_failure')+')');
    process.exitCode=1;
    return;
  }
  const executable=chromium.executablePath();
  report('Chromium binary',fs.existsSync(executable)?'present':'MISSING');
  if(!fs.existsSync(executable)){
    report('Action','Run npm run renderer:prepare from Plesk Node.js commands.');
    process.exitCode=1;
    return;
  }
  let browser;
  try{
    // Match the arguments used by renderer/render-worker.js, not the generic
    // POC browser capability's different Playwright dependency.
    browser=await chromium.launch({
      headless:true,timeout:10000,
      args:['--no-sandbox','--disable-dev-shm-usage',
        '--proxy-server=http://127.0.0.1:1',
        '--proxy-bypass-list=<-loopback>',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp']
    });
    report('Chromium launch','PASS');
    const context=await browser.newContext({javaScriptEnabled:false,
      serviceWorkers:'block',acceptDownloads:false});
    await context.route('**/*',route=>route.abort());
    const page=await context.newPage();
    await page.setContent('<html><body><h1>Local renderer probe</h1></body></html>');
    const title=await page.locator('h1').innerText();
    const screenshot=await page.screenshot({type:'jpeg',quality:70});
    report('DOM inspection',title==='Local renderer probe'?'PASS':'FAIL');
    report('JPEG screenshot',screenshot.length>100?'PASS':'FAIL');
    if(title!=='Local renderer probe'||screenshot.length<=100)process.exitCode=1;
    await context.close();
  }catch(error){
    report('Chromium launch/inspection','FAIL');
    report('Launch diagnostic',explain(error));
    process.exitCode=1;
  }finally{if(browser)await browser.close().catch(()=>{});}
})().catch(error=>{
  report('Renderer diagnosis',String(error?.code||'unexpected_failure'));
  process.exitCode=1;
});
