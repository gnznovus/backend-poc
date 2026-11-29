import test from 'node:test';
import assert from 'node:assert/strict';
import {runRealAiJob, anthropicText, providerConfig} from './real-ai.js';
import {validateInput} from './core.js';

const example={mode:'ai',title:'Hotel',sourceHtml:'<h1>Hotel</h1><p>Welcome.</p>'};
const outputs=[
  {summary:'Two text blocks',constraints:['Preserve text']},
  {html:'<h1>Hotel</h1><p>Welcome.</p>'},
  {html:'<h1>Hotel</h1><p>Welcome.</p>'},
  {approved:true,observations:[]}
];
test('AI input uses the same constrained HTML transport', () => {
  assert.equal(validateInput(example).mode,'ai');
  assert.throws(()=>validateInput({...example,sourceHtml:'x'.repeat(12001)}));
});
test('four real agent calls compile to native blocks with evidence',async()=>{
  const previousEnabled=process.env.SYNDAMORPH_POC_ENABLE_PAID_AI;
  process.env.SYNDAMORPH_POC_ENABLE_PAID_AI='true';
  const previousKey=process.env.SYNDAMORPH_POC_ANTHROPIC_API_KEY;
  const previousModel=process.env.SYNDAMORPH_POC_ANTHROPIC_MODEL;
  process.env.SYNDAMORPH_POC_ANTHROPIC_API_KEY='fixture-placeholder';
  process.env.SYNDAMORPH_POC_ANTHROPIC_MODEL='fixture-model';
  try {
    let n=0;const phases=[];
    const result=await runRealAiJob(example,{call:async()=>({
      text:JSON.stringify(outputs[n++]),usage:{inputTokens:12,outputTokens:20}
    }),onPhase:phase=>phases.push(phase)});
    assert.equal(result.engine,'anthropic-ai-poc-v1');
    assert.equal(result.blockCount,2);
    assert.equal(result.aiCallCount,4);
    assert.equal(result.usage.length,4);
    assert.deepEqual(phases,['Source intake','Designer','Developer','Validator']);
    assert.match(result.blockMarkup,/<!-- wp:heading/);
  } finally {
    if(previousEnabled===undefined)delete process.env.SYNDAMORPH_POC_ENABLE_PAID_AI;
    else process.env.SYNDAMORPH_POC_ENABLE_PAID_AI=previousEnabled;
    if(previousKey===undefined)delete process.env.SYNDAMORPH_POC_ANTHROPIC_API_KEY;
    else process.env.SYNDAMORPH_POC_ANTHROPIC_API_KEY=previousKey;
    if(previousModel===undefined)delete process.env.SYNDAMORPH_POC_ANTHROPIC_MODEL;
    else process.env.SYNDAMORPH_POC_ANTHROPIC_MODEL=previousModel;
  }
});
test('validator rejection fails closed',async()=>{
  let i=0;await assert.rejects(
    runRealAiJob(example,{call:async()=>({text:JSON.stringify(i++===3?{approved:false,observations:['Mismatch']}:outputs[i-1])})}),
    /validator_rejected/
  );
});
test('unsupported developer markup fails before delivery',async()=>{
  let i=0;const bad=[...outputs];bad[2]={html:'<script>alert(1)</script>'};
  await assert.rejects(runRealAiJob(example,{call:async()=>({text:JSON.stringify(bad[i++])})}),/unsupported_html/);
});
test('provider credentials required and provider error content hidden',async()=>{
  assert.throws(()=>providerConfig({}),/paid_ai_disabled/);
  assert.throws(()=>providerConfig({SYNDAMORPH_POC_ENABLE_PAID_AI:'true'}),/provider_not_configured/);
  const fakeFetch=async()=>({ok:false,status:401,json:async()=>({error:'secret detail'})});
  await assert.rejects(anthropicText({
    system:'test',prompt:'test',fetchImpl:fakeFetch,env:{
      SYNDAMORPH_POC_ENABLE_PAID_AI:'true',
      SYNDAMORPH_POC_ANTHROPIC_API_KEY:'placeholder',
      SYNDAMORPH_POC_ANTHROPIC_MODEL:'model'
    }
  }),error=>{
    assert.equal(error.message,'provider_request_failed');
    assert.ok(!error.message.includes('secret'));
    return true;
  });
});
