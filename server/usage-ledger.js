import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {validRequestId} from './request-claims.js';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const defaultLedger=path.join(root,'.poc-private','usage-events.jsonl');
const currentFile=()=>process.env.SYNDAMORPH_POC_USAGE_FILE||defaultLedger;
const OPERATIONS=new Set(['ai.text','ai.generate','ai.generate-stream']);
const isToken=n=>Number.isSafeInteger(n)&&n>=0;
const isMoney=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const checkedMoney=value=>isMoney(value)?value:0;

/**
 * Durable POC event journal. Records usage only; never prompts, output, provider keys or images.
 * Not yet a reservation, account-wide spending limit, or multi-consumer billing ledger.
 */
export function createUsageRecord({operation,result,consumerId='poc-consumer',requestId}) {
  if(typeof consumerId!=='string'||!/^[a-z][a-z0-9_-]{2,63}$/.test(consumerId)||
    !OPERATIONS.has(operation)||!result||typeof result!=='object'||
    !result.usage||typeof result.usage!=='object')throw Error('invalid_usage_event');
  const usage={};
  for(const key of ['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens']){
    const value=result.usage[key]??0;
    if(!isToken(value))throw Error('invalid_usage_event');
    usage[key]=value;
  }
  const model=result.model;
  if(typeof model!=='string'||!/^[a-z0-9][a-z0-9._-]{1,127}$/i.test(model))throw Error('invalid_usage_event');
  return {
    id:crypto.randomUUID(),at:new Date().toISOString(),consumer:consumerId,
    operation,provider:'anthropic',model,usage,
    ...(validRequestId(requestId)?{requestId}:{}),
    metering:result.metering==='provider_reported'?'provider_reported':'unavailable',
    estimatedCostUsd:checkedMoney(result.estimatedCostUsd),
    reservedEstimateUsd:checkedMoney(result.reservedEstimateUsd),
    outcome:typeof result.error==='string'&&result.error?'incomplete':'completed'
  };
}
export function appendUsageRecord(input,{filename=currentFile(),fsImpl=fs}={}) {
  const event=createUsageRecord(input);
  const dir=path.dirname(filename);
  try{
    fsImpl.mkdirSync(dir,{recursive:true,mode:0o700});
    fsImpl.appendFileSync(filename,JSON.stringify(event)+'\n',{encoding:'utf8',mode:0o600});
    if(fsImpl.chmodSync)fsImpl.chmodSync(filename,0o600);
    return event;
  }catch{throw Error('usage_logging_unavailable');}
}
export function readUsageSummary({filename=currentFile(),fsImpl=fs,consumerId='poc-consumer'}={}) {
  if(typeof consumerId!=='string'||!/^[a-z][a-z0-9_-]{2,63}$/.test(consumerId))throw Error('usage_logging_unavailable');
  let source='';
  try{
    if(!fsImpl.existsSync(filename))return {consumer:consumerId,events:0,estimatedCostUsd:0,
      usage:{inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0},limitations:'single_consumer_poc'};
    if(fsImpl.statSync(filename).size>4_000_000)throw Error();
    source=fsImpl.readFileSync(filename,'utf8');
  }catch{throw Error('usage_logging_unavailable');}
  const totals={inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0};
  let count=0,cost=0;
  try{
    for(const line of source.split('\n')){
      if(!line.trim())continue;
      const item=JSON.parse(line);
      if(!OPERATIONS.has(item.operation))throw Error();
      if(item.consumer!==consumerId)continue;
      for(const key of Object.keys(totals)){
        if(!isToken(item.usage?.[key]))throw Error();
        totals[key]+=item.usage[key];
      }
      if(!isMoney(item.estimatedCostUsd))throw Error();
      cost+=item.estimatedCostUsd;
      count++;
    }
  }catch{throw Error('usage_logging_unavailable');}
  return {consumer:consumerId,events:count,estimatedCostUsd:cost,
    usage:totals,limitations:'single_consumer_poc'};
}
