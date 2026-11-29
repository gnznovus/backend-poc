import test from 'node:test';
import assert from 'node:assert/strict';
import {getConsumerCatalog, modelPricing} from './provider-settings.js';

test('consumer catalog exposes provider model metadata without credentials',async()=>{
  const result=await getConsumerCatalog({
    summary:()=>({provider:'anthropic',model:'fixture-model',enabled:false,configured:false,maxJobBudgetUsd:1}),
    discover:async()=>[
    {id:'fixture-model',label:'Fixture Model',pricing:modelPricing('claude-haiku-5-5'),maxOutputTokens:16384},
    {id:'unknown-priced-model',label:'Unknown price',pricing:null,maxOutputTokens:null}
  ]});
  assert.equal(result.provider,'anthropic');
  assert.equal(result.pagination,'first_page_only');
  assert.equal(result.models[0].maxOutputTokens,16384);
  assert.equal(result.models[1].pricing,null);
  for(const sensitive of ['apiKey','credential','token','secret']){
    assert.equal(Object.hasOwn(result,sensitive),false);
    assert.equal(JSON.stringify(result).includes('"'+sensitive+'"'),false);
  }
  assert.equal(typeof result.enabled,'boolean');
  assert.equal(typeof result.configured,'boolean');
});
