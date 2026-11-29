import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {reserveConsumerQuota} from './consumer-quota.js';
import {admitConsumerInference} from './consumer-admission.js';

const id1='11111111-1111-4111-8111-111111111111';
const id2='22222222-2222-4222-8222-222222222222';
const id3='33333333-3333-4333-8333-333333333333';
test('monthly quota reserves pessimistically, persists, and isolates consumers',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'monthly-quotas-'));
  const now=new Date('2026-11-29T00:00:00Z');
  const reserve=(consumerId,requestId,reserveUsd)=>reserveConsumerQuota({
    consumerId,requestId,monthlyLimitUsd:0.01,reserveUsd,now},{directory:dir});
  try{
    const first=reserve('first_consumer',id1,0.006);
    assert.equal(first.remainingUsd,0.004);
    assert.throws(()=>reserve('first_consumer',id1,0.001),/request_already_reserved/);
    assert.throws(()=>reserve('first_consumer',id2,0.005),/consumer_quota_exceeded/);
    assert.equal(reserve('another_consumer',id1,0.008).remainingUsd,0.002);
    assert.equal(reserve('first_consumer',id2,0.004).remainingUsd,0);
    assert.throws(()=>reserve('first_consumer',id3,0.001),/consumer_quota_exceeded/);
    const later=reserveConsumerQuota({consumerId:'first_consumer',requestId:id3,
      monthlyLimitUsd:0.01,reserveUsd:0.009,now:new Date('2026-12-01T00:00:00Z')},
      {directory:dir});
    assert.equal(later.month,'2026-12');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('lock contention fails closed without reserving or invoking model',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'monthly-quotas-'));
  const folder=path.join(dir,'locked_consumer');
  fs.mkdirSync(path.join(folder,'.lock'),{recursive:true});
  try{
    assert.throws(()=>reserveConsumerQuota({consumerId:'locked_consumer',requestId:id1,
      monthlyLimitUsd:1,reserveUsd:0.1},{directory:dir}),/quota_lock_unavailable/);
    assert.equal(fs.readdirSync(folder).filter(x=>x.endsWith('.jsonl')).length,0);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('admission rejects over-budget requests before writing any reservation',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'monthly-quotas-'));
  const consumer={id:'wordpress_poc',monthlyUsdLimit:1};
  const config={model:'claude-haiku-5-5',inputPricePerMillion:0.1,outputPricePerMillion:0.5,maxJobBudgetUsd:1};
  const reserve=args=>reserveConsumerQuota(args,{directory:dir});
  try{
    const first=admitConsumerInference({consumer,requestId:id1,operation:'ai.generate',
      input:{system:'system',input:'input',maxTokens:1000}},{configProvider:()=>config,reserve});
    assert.ok(first.reservedUsd>0);
    assert.throws(()=>admitConsumerInference({consumer,requestId:id2,operation:'ai.generate',
      input:{system:'system',input:'input',maxTokens:0}},{configProvider:()=>config,reserve}),
      /invalid_generation_request/);
    assert.equal(fs.readFileSync(path.join(dir,'wordpress_poc',first.month+'.jsonl'),'utf8').trim().split('\n').length,1);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
