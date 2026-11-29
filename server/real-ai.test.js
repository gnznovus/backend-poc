import test from 'node:test';
import assert from 'node:assert/strict';
import {runRealAiJob,anthropicText} from './real-ai.js';
import {authorizeJobBudget,estimateWorstCaseJobUsd,estimateUsageUsd} from './provider-settings.js';
import {validateInput} from './core.js';

const example={mode:'ai',title:'Hotel',sourceHtml:'<h1>Hotel</h1><p>Welcome.</p>'};
const config={apiKey:'fixture-credential',model:'fixture-model',inputPricePerMillion:0.10,outputPricePerMillion:0.50,maxJobBudgetUsd:1,enabled:true};
const outputs=[
  {summary:'Two text blocks',constraints:['Preserve text']},
  {html:'<h1>Hotel</h1><p>Welcome.</p>'},
  {html:'<h1>Hotel</h1><p>Welcome.</p>'},
  {approved:true,observations:[]}
];
test('AI input uses the same constrained HTML transport',()=>{
  assert.equal(validateInput(example).mode,'ai');
  assert.throws(()=>validateInput({...example,sourceHtml:'x'.repeat(12001)}));
});
test('four agent calls compile to native blocks without paid requests',async()=>{
  let n=0;const phases=[],usage=[];
  const result=await runRealAiJob(example,{config,
    call:async()=>({text:JSON.stringify(outputs[n++]),usage:{inputTokens:12,outputTokens:20}}),
    onPhase:phase=>phases.push(phase),onUsage:item=>usage.push(item)});
  assert.equal(result.engine,'anthropic-ai-poc-v1');
  assert.equal(result.blockCount,2);
  assert.equal(result.aiCallCount,4);
  assert.equal(result.usage.length,4);
  assert.equal(usage.length,4);
  assert.deepEqual(phases,['Source intake','Designer','Developer','Validator']);
  assert.match(result.blockMarkup,/<!-- wp:heading/);
  assert.ok(result.estimatedCostUsd>0);
});
test('validator rejection fails closed',async()=>{
  let i=0;
  await assert.rejects(runRealAiJob(example,{config,
    call:async()=>({text:JSON.stringify(i++===3?{approved:false,observations:['Mismatch']}:outputs[i-1])})
  }),/validator_rejected/);
});
test('unsupported developer markup fails before delivery',async()=>{
  let i=0;const bad=[...outputs];bad[2]={html:'<script>alert(1)</script>'};
  await assert.rejects(runRealAiJob(example,{config,
    call:async()=>({text:JSON.stringify(bad[i++])})
  }),/unsupported_html/);
});
test('model requests use encrypted-store supplied credentials and hide provider errors',async()=>{
  const fakeFetch=async(_url,opts)=>{
    assert.equal(opts.headers['x-api-key'],config.apiKey);
    assert.equal(JSON.parse(opts.body).model,config.model);
    return {ok:false,status:401,json:async()=>({error:'secret detail'})};
  };
  await assert.rejects(anthropicText({system:'test',prompt:'test',fetchImpl:fakeFetch,config}),e=>{
    assert.equal(e.message,'provider_request_failed');return true;
  });
});
test('conservative budget rejects before any paid API request',async()=>{
  let called=0;
  await assert.rejects(runRealAiJob(example,{config:{...config,maxJobBudgetUsd:0.000001},
    call:async()=>{called++;return {text:'{}'};}
  }),/job_budget_exceeded/);
  assert.equal(called,0);
  assert.ok(estimateWorstCaseJobUsd(config)>0);
  assert.equal(estimateUsageUsd(config,{inputTokens:1000000,outputTokens:1000000}),0.60);
  assert.ok(authorizeJobBudget(config)<config.maxJobBudgetUsd);
});
