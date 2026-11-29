import crypto from 'node:crypto';
import {performance} from 'node:perf_hooks';

const fixture = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0}main{box-sizing:border-box;width:100%;max-width:960px;margin:auto;padding:20px;background:rgb(240, 244, 248)}h1{color:rgb(32, 68, 102);font:700 32px Arial}@media(max-width:600px){h1{font-size:24px}}</style><main data-probe="syndamorph"><h1 id="probe-title">Chromium readiness</h1><p>Deterministic local fixture</p></main>';

export async function browserProbe({loadChromium = async () => (await import('playwright')).chromium} = {}) {
  const started = performance.now();
  let browser;
  try {
    const chromium = await loadChromium();
    browser = await chromium.launch({headless:true,timeout:15000});
    const results=[];
    for (const width of [390,1440]) {
      const context = await browser.newContext({viewport:{width,height:900},deviceScaleFactor:1});
      try {
        const page = await context.newPage();
        await page.setContent(fixture,{waitUntil:'load',timeout:10000});
        const measurements=await page.locator('main').evaluate(el => {
          const title=document.querySelector('#probe-title');
          const box=el.getBoundingClientRect();
          return {marker:el.dataset.probe,title:title.textContent,titleFontSize:getComputedStyle(title).fontSize,background:getComputedStyle(el).backgroundColor,bounds:{x:box.x,y:box.y,width:box.width,height:box.height}};
        });
        const screenshot=await page.screenshot({type:'png',timeout:10000});
        if (measurements.marker!=='syndamorph' || measurements.title!=='Chromium readiness' ||
            measurements.background!=='rgb(240, 244, 248)' ||
            measurements.titleFontSize!==(width===390?'24px':'32px') ||
            measurements.bounds.width<=0 || screenshot.length<100) throw new Error('fixture_mismatch');
        results.push({width,measurement:measurements,screenshotBytes:screenshot.length,screenshotSha256:crypto.createHash('sha256').update(screenshot).digest('hex')});
      } finally {await context.close();}
    }
    return {ok:true,browser:'chromium',viewports:results,durationMs:Math.round(performance.now()-started)};
  } catch(error) {
    // Do not return stack traces, environment paths, browser flags or page content to API consumers.
    const message=String(error?.message||'');
    const reason=message.includes('Executable doesn\'t exist')||message.includes('browserType.launch: Executable')?'browser_not_installed':
      message.includes('Host system is missing dependencies')?'missing_system_libraries':
      message.includes('fixture_mismatch')?'fixture_mismatch':
      message.includes('Timeout')?'browser_timeout':'browser_launch_failed';
    return {ok:false,browser:'chromium',reason,durationMs:Math.round(performance.now()-started)};
  } finally {if(browser)await browser.close().catch(()=>{});}
}
