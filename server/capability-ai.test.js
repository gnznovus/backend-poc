import test from 'node:test';
import assert from 'node:assert/strict';
import {executeInference,validateInferenceRequest} from './capability-ai.js';

const config={model:'fixture-model',apiKey:'test-only',inputPricePerMillion:0.1,
  outputPricePerMillion:0.5,maxJobBudgetUsd:1,enabled:true};
test('generic request allows product-owned prompts, not a backend role',()=>{
  assert.deepEqual(validateInferenceRequest({system:'Product-owned rules',prompt:'Text'}),{
    system:'Product-owned rules',prompt:'Text'
  });
  for(const input of [null,{}, {system:'',prompt:'valid'}, {system:'test',prompt:''},
    {system:'test',prompt:'x'.repeat(12001)}]){
    assert.throws(()=>validateInferenceRequest(input),/invalid_inference_request/);
  }
});
test('generic inference returns usage and model without a workflow or provider secrets',async()=>{
  let calls=0;
  const result=await executeInference({system:'Consumer rules',prompt:'Content'},{
    config,invoke:async req=>{
      calls++;
      assert.equal(req.system,'Consumer rules');
      assert.equal(req.prompt,'Content');
      assert.equal(req.config.apiKey,'test-only');
      return {text:'<h1>Content</h1>',usage:{inputTokens:100,outputTokens:50}};
    }
  });
  assert.equal(calls,1);
  assert.equal(result.model,'fixture-model');
  assert.equal(result.text,'<h1>Content</h1>');
  assert.deepEqual(result.usage,{inputTokens:100,outputTokens:50});
  assert.ok(result.estimatedCostUsd>0);
  assert.equal(JSON.stringify(result).includes('test-only'),false);
  assert.equal(Object.hasOwn(result,'phase'),false);
});
test('preflight budget blocks inference with zero provider calls',async()=>{
  let n=0;
  await assert.rejects(executeInference({system:'a',prompt:'b'},{
    config:{...config,maxJobBudgetUsd:0.0000001},
    invoke:async()=>{n++;return {text:'bad'};}
  }),/job_budget_exceeded/);
  assert.equal(n,0);
});
test('provider error is sanitized',async()=>{
  await assert.rejects(executeInference({system:'a',prompt:'b'},{
    config,invoke:async()=>{throw Error('secret raw error with API key');}
  }),/provider_request_failed/);
});
