import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {getProviderSummary,getProviderConfig,saveProviderSettings,discoverProviderModels,modelPricing,
  authorizeJobBudget} from './provider-settings.js';

test('encrypted settings persist and never return a credential',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sm-poc-config-'));
  const previousSecret=process.env.SYNDAMORPH_POC_API_KEY;
  const previousFile=process.env.SYNDAMORPH_POC_CONFIG_FILE;
  process.env.SYNDAMORPH_POC_API_KEY=crypto.randomBytes(32).toString('hex');
  process.env.SYNDAMORPH_POC_CONFIG_FILE=path.join(root,'private','provider.enc.json');
  try{
    assert.equal(getProviderSummary().hasKey,false);
    assert.throws(()=>getProviderConfig(),/paid_ai_disabled/);
    const saved=saveProviderSettings({apiKey:'test-private-credential-value'});
    assert.equal(saved.hasKey,true);
    assert.equal(saved.enabled,false);
    assert.ok(!JSON.stringify(saved).includes('test-private-credential-value'));
    const file=fs.readFileSync(process.env.SYNDAMORPH_POC_CONFIG_FILE,'utf8');
    assert.ok(!file.includes('test-private-credential-value'));
    const catalog=await discoverProviderModels({fetchImpl:async(_url,opts)=>{
      assert.equal(opts.headers['x-api-key'],'test-private-credential-value');
      return {ok:true,json:async()=>({data:[{id:'claude-model-fixture',display_name:'Fixture model'}]})};
    }});
    assert.deepEqual(catalog,[{id:'claude-model-fixture',label:'Fixture model',pricing:null,maxOutputTokens:null}]);
    assert.deepEqual(modelPricing('claude-haiku-5-5').input,0.1);
    assert.deepEqual(modelPricing('claude-haiku-5-5').output,0.5);
    const configured=saveProviderSettings({model:'claude-haiku-5-5',maxJobBudgetUsd:1,enabled:true});
    assert.equal(configured.enabled,true);
    assert.equal(getProviderConfig().apiKey,'test-private-credential-value');
    assert.equal(getProviderSummary().inputPricePerMillion,0.1);
    assert.equal(getProviderSummary().outputPricePerMillion,0.5);
    assert.throws(()=>saveProviderSettings({model:'claude-model-fixture',enabled:true}),/provider_not_configured/);
    assert.throws(()=>saveProviderSettings({inputPricePerMillion:0.001}),/pricing_managed_by_server/);
    assert.ok(authorizeJobBudget(getProviderConfig())<1);
    const replaced=saveProviderSettings({apiKey:'second-private-credential-value'});
    assert.equal(replaced.enabled,false);
    assert.equal(replaced.hasKey,true);
    const encrypted=fs.readFileSync(process.env.SYNDAMORPH_POC_CONFIG_FILE,'utf8');
    assert.ok(!encrypted.includes('second-private-credential-value'));
  } finally {
    if(previousSecret===undefined)delete process.env.SYNDAMORPH_POC_API_KEY;
    else process.env.SYNDAMORPH_POC_API_KEY=previousSecret;
    if(previousFile===undefined)delete process.env.SYNDAMORPH_POC_CONFIG_FILE;
    else process.env.SYNDAMORPH_POC_CONFIG_FILE=previousFile;
    fs.rmSync(root,{recursive:true,force:true});
  }
});
