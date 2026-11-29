import test from 'node:test';
import assert from 'node:assert/strict';
import {browserProbe} from './browser-probe.js';

test('browser probe validates two viewports and closes contexts/browser', async () => {
  const calls={contexts:0,closed:0,browserClosed:false};
  const fakeBrowser={
    async newContext({viewport}) {
      calls.contexts++;
      return {
        async newPage() {return {
          async setContent(html) {assert.match(html,/Chromium readiness/);},
          locator() {return {async evaluate() {return {
            marker:'syndamorph',title:'Chromium readiness',
            titleFontSize:viewport.width===390?'24px':'32px',
            background:'rgb(240, 244, 248)',
            bounds:{x:0,y:0,width:viewport.width,height:120}
          };}};},
          async screenshot() {return Buffer.alloc(256,1);}
        };},
        async close() {calls.closed++;}
      };
    },
    async close() {calls.browserClosed=true;}
  };
  const result=await browserProbe({loadChromium:async()=>({launch:async()=>fakeBrowser})});
  assert.equal(result.ok,true);
  assert.equal(calls.contexts,2);
  assert.equal(calls.closed,2);
  assert.equal(calls.browserClosed,true);
  assert.equal(result.viewports.length,2);
  assert.equal(result.viewports[0].screenshotSha256.length,64);
});
test('browser probe reports sanitized startup failure',async()=>{
  const result=await browserProbe({loadChromium:async()=>({launch:async()=>{throw new Error('Executable doesn\'t exist at /private/path');}})});
  assert.equal(result.ok,false);
  assert.equal(result.reason,'browser_not_installed');
  assert.ok(!JSON.stringify(result).includes('/private/path'));
});
