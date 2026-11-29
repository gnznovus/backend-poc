import test from 'node:test';
import assert from 'node:assert/strict';
import {compile, validateInput, JobStore} from './core.js';

test('reject empty inputs', () => assert.throws(() => validateInput({title:'x',brief:'bad'})));
test('escape user-controlled markup', () => {
 const content=compile({title:'<img src=x>',brief:'Hello <script>alert(1)</script>'}).blockMarkup;
 assert.ok(!content.includes('<script>'));assert.ok(content.includes('&lt;script&gt;'));
});
test('simulate full pipeline',async()=>{
 const store=new JobStore({stepDelayMs:1}); const job=store.create({title:'Hotel demo',brief:'Welcome to our hotel'});
 await new Promise(resolve=>setTimeout(resolve,50));
 assert.equal(job.status,'completed'); assert.equal(job.history.length,4);assert.match(job.result.blockMarkup,/<!-- wp:heading/);
});


test('AI job transitions and preserves phase evidence without paid calls', async()=>{
  const store=new JobStore({realAiRunner:async(_input,{onPhase})=>{
    for(const phase of ['Source intake','Designer','Developer','Validator'])onPhase(phase);
    return {engine:'anthropic-ai-poc-v1',blockMarkup:'<!-- wp:paragraph --><p>Test</p><!-- /wp:paragraph -->',blockCount:1};
  }});
  const job=store.create({mode:'ai',title:'Hotel demo',sourceHtml:'<h1>Hotel demo</h1><p>Welcome.</p>'});
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(job.status,'completed');
  assert.equal(job.history.length,4);
  assert.equal(job.result.engine,'anthropic-ai-poc-v1');
});
test('AI job failure is terminal and cannot yield a draft',async()=>{
  const store=new JobStore({realAiRunner:async()=>{throw new Error('provider_request_failed');}});
  const job=store.create({mode:'ai',title:'Hotel demo',sourceHtml:'<h1>Hotel demo</h1><p>Welcome.</p>'});
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(job.status,'failed');
  assert.equal(job.result,null);
  assert.equal(job.error,'provider_request_failed');
});
test('paid AI jobs cannot overlap',async()=>{
  let finish;const hold=new Promise(resolve=>{finish=resolve;});
  const store=new JobStore({realAiRunner:async()=>{await hold;return {engine:'anthropic-ai-poc-v1'};}});
  const input={mode:'ai',title:'Hotel demo',sourceHtml:'<h1>Hotel demo</h1><p>Welcome.</p>'};
  store.create(input);
  assert.throws(()=>store.create(input),/ai_busy/);
  finish();
});
