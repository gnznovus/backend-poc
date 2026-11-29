import crypto from 'node:crypto';

export function validateBrowserRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    typeof input.html !== 'string' || input.html.length < 1 || Buffer.byteLength(input.html,'utf8') > 16000 ||
    /<(?:script|iframe|object|embed|form|base|meta|link)\b/i.test(input.html) ||
    /(?:@import|url\s*\(|<\s*svg|on[a-z]+\s*=)/i.test(input.html)) {
    throw Error('invalid_browser_request');
  }
  const viewports=input.viewports===undefined?[390,1440]:input.viewports;
  if(!Array.isArray(viewports) || !viewports.length || viewports.length>3 ||
      !viewports.every(v=>Number.isInteger(v)&&v>=320&&v<=1920) ||
      new Set(viewports).size !== viewports.length) throw Error('invalid_browser_request');
  if(input.includeScreenshots!==undefined&&typeof input.includeScreenshots!=='boolean')throw Error('invalid_browser_request');
  if(input.includeScreenshots&&viewports.length>2)throw Error('invalid_browser_request');
  return {html:input.html,viewports,includeScreenshots:input.includeScreenshots===true};
}

export async function inspectHtml(input,{loadChromium=async()=>(await import('playwright')).chromium}={}) {
  const {html,viewports,includeScreenshots}=validateBrowserRequest(input);
  let browser;
  try {
    const chromium=await loadChromium();
    browser=await chromium.launch({headless:true,timeout:12000});
    const result=[];
    for(const width of viewports) {
      const context=await browser.newContext({
        viewport:{width,height:900},javaScriptEnabled:false,serviceWorkers:'block',
        deviceScaleFactor:1,acceptDownloads:false
      });
      try {
        // Deny all off-document requests. The HTML is untrusted evidence.
        await context.route('**/*',route=>route.abort());
        const page=await context.newPage();
        await page.setContent(html,{waitUntil:'domcontentloaded',timeout:10000});
        const evidence=await page.evaluate(()=>{
          const body=document.body;
          const nodes=[...body.querySelectorAll('h1,h2,h3,h4,h5,h6,p')].slice(0,100);
          return {
            text:body.innerText.slice(0,8000),
            documentHeight:document.documentElement.scrollHeight,
            overflowX:document.documentElement.scrollWidth>window.innerWidth+1,
            elements:nodes.map(node=>({
              type:node.tagName.toLowerCase(),text:(node.textContent||'').trim().slice(0,800),
              bounds:(()=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})()
            }))
          };
        });
        const screenshot=await page.screenshot({type:'png',timeout:10000,animations:'disabled'});
        if(includeScreenshots&&screenshot.length>1000000)throw Error('screenshot_too_large');
        result.push({width,...evidence,screenshotBytes:screenshot.length,
          screenshotSha256:crypto.createHash('sha256').update(screenshot).digest('hex'),
          ...(includeScreenshots?{screenshot:{media_type:'image/png',data:screenshot.toString('base64')}}:{})});
      } finally {await context.close();}
    }
    return {ok:true,browser:'chromium',viewports:result};
  } catch(error) {
    const s=String(error?.message||'');
    throw Error(s.includes('screenshot_too_large')?'screenshot_too_large':
      s.includes('Executable')?'browser_not_installed':
      s.includes('Timeout')?'browser_timeout':'browser_unavailable');
  } finally {if(browser)await browser.close().catch(()=>{});}
}
