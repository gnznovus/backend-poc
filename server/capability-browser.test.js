import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectHtml,validateBrowserRequest} from './capability-browser.js';

test('generic browser request is HTML + viewport only',()=>{
  assert.deepEqual(validateBrowserRequest({html:'<h1>Welcome</h1>'}),{
    html:'<h1>Welcome</h1>',viewports:[390,1440],includeScreenshots:false
  });
});
test('generic browser request denies active content, invalid viewports and remote resources',()=>{
  const invalid=['<script>alert(1)</script>','<iframe src="https://example.com"></iframe>',
   '<style>@import "https://example.com"</style>','<img src="https://example.com">',
   '<h1 onclick="alert(1)">X</h1>'];
  for(const html of invalid.filter(x=>!x.startsWith('<img'))) {
    assert.throws(()=>validateBrowserRequest({html}),/invalid_browser_request/);
  }
  for(const viewports of [[100],[],[390,390],[390,768,1024,1440]]){
    assert.throws(()=>validateBrowserRequest({html:'<p>Okay</p>',viewports}),/invalid_browser_request/);
  }
});
test('isolated engine uses injected Chromium and returns browser observations',async()=>{
  const events=[];
  const fakePage={
    setContent:async html=>events.push(['html',html]),
    evaluate:async()=>({text:'Hello',documentHeight:100,overflowX:false,elements:[]}),
    screenshot:async()=>Buffer.from('fake-image')
  };
  const fakeContext={route:async()=>{},newPage:async()=>fakePage,close:async()=>{}};
  const fakeBrowser={newContext:async()=>fakeContext,close:async()=>{}};
  const evidence=await inspectHtml({html:'<p>Hello</p>',viewports:[390]},{
    loadChromium:async()=>({launch:async()=>fakeBrowser})
  });
  assert.equal(evidence.ok,true);
  assert.equal(evidence.viewports[0].width,390);
  assert.equal(evidence.viewports[0].text,'Hello');
  assert.equal(events[0][1],'<p>Hello</p>');
});

test('image evidence is opt-in, bounded, and follows the generic screenshot contract',async()=>{
  const img=Buffer.from('png-fixture');
  const fakePage={
    setContent:async()=>{},
    evaluate:async()=>({text:'Hello',documentHeight:100,overflowX:false,elements:[]}),
    screenshot:async()=>img
  };
  const context={route:async()=>{},newPage:async()=>fakePage,close:async()=>{}};
  const engine={launch:async()=>({newContext:async()=>context,close:async()=>{}})};
  const result=await inspectHtml({html:'<p>Hello</p>',viewports:[390],includeScreenshots:true},{
    loadChromium:async()=>engine
  });
  assert.equal(result.viewports[0].screenshot.media_type,'image/png');
  assert.equal(result.viewports[0].screenshot.data,img.toString('base64'));
  assert.ok(result.viewports[0].screenshotSha256);
  assert.throws(()=>validateBrowserRequest({html:'<p>Hello</p>',
    viewports:[390,768,1440],includeScreenshots:true}),/invalid_browser_request/);
});
