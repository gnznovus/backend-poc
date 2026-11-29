import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {appendUsageRecord,readUsageSummary,createUsageRecord} from './usage-ledger.js';

test('usage records contain only accounting metadata and survive restart',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'usage-poc-'));
  const file=path.join(dir,'ledger','events.jsonl');
  try{
    const event=appendUsageRecord({operation:'ai.generate',result:{
      model:'claude-haiku-5-5',usage:{inputTokens:120,outputTokens:60,cacheReadTokens:25,cacheWriteTokens:5},
      estimatedCostUsd:0.000042,reservedEstimateUsd:0.001,metering:'provider_reported',
      text:'PRIVATE RESPONSE SHOULD NEVER APPEAR',apiKey:'PRIVATE PROVIDER KEY'
    }},{filename:file});
    assert.equal(event.consumer,'poc-consumer');
    assert.equal(event.operation,'ai.generate');
    const disk=fs.readFileSync(file,'utf8');
    assert.ok(!disk.includes('PRIVATE'));
    assert.ok(!disk.includes('apiKey'));
    assert.equal(fs.statSync(file).mode&0o777,0o600);
    const another=appendUsageRecord({operation:'ai.generate-stream',result:{
      model:'claude-haiku-5-5',usage:{inputTokens:10,outputTokens:5},
      estimatedCostUsd:0.000005,error:'generation_token_limit'
    }},{filename:file});
    assert.equal(another.outcome,'incomplete');
    const summary=readUsageSummary({filename:file});
    assert.equal(summary.events,2);
    assert.equal(summary.usage.inputTokens,130);
    assert.equal(summary.usage.cacheReadTokens,25);
    assert.ok(summary.estimatedCostUsd>0);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('invalid usage is rejected before storage',()=>{
  assert.throws(()=>createUsageRecord({operation:'ai.generate',result:{model:'model-1',
    usage:{inputTokens:-1,outputTokens:2}}}),/invalid_usage_event/);
  assert.throws(()=>createUsageRecord({operation:'ai.unsupported',result:{model:'model-1',
    usage:{inputTokens:1,outputTokens:2}}}),/invalid_usage_event/);
});
test('ledger with invalid lines fails closed instead of inventing totals',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'usage-poc-'));
  try{
    const file=path.join(dir,'ledger.jsonl');fs.writeFileSync(file,'not-json\n');
    assert.throws(()=>readUsageSummary({filename:file}),/usage_logging_unavailable/);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('usage summary is isolated by authenticated consumer identity',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'usage-scope-'));
  const filename=path.join(dir,'usage.jsonl');
  const common={operation:'ai.text',result:{model:'claude-haiku-5-5',
    usage:{inputTokens:30,outputTokens:10},estimatedCostUsd:0.001}};
  try{
    appendUsageRecord({...common,consumerId:'wordpress_poc'},{filename});
    appendUsageRecord({...common,consumerId:'another_consumer'},{filename});
    const first=readUsageSummary({filename,consumerId:'wordpress_poc'});
    const second=readUsageSummary({filename,consumerId:'another_consumer'});
    assert.equal(first.events,1);
    assert.equal(second.events,1);
    assert.equal(first.usage.inputTokens,30);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
