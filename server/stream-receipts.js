import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {paidRequestIdentity,requestDir} from './request-claims.js';

const RESULT_TTL_MS=15*60*1000;
const ACTIVE_WINDOW_MS=260000;
const keyFor=secret=>crypto.createHash('sha256').update('syndamorph-stream-receipt\0').update(secret).digest();
const baseFor=(consumer,id)=>path.join(requestDir(),paidRequestIdentity(consumer,id));

function readJson(file,limit) {
  try {
    if(fs.statSync(file).size>limit)throw Error('invalid_stream_receipt');
    return JSON.parse(fs.readFileSync(file,'utf8'));
  } catch(error) {
    if(error?.code==='ENOENT')return null;
    throw Error('stream_receipt_unavailable');
  }
}

function writeJson(file,value) {
  const temporary=file+'.'+crypto.randomUUID()+'.tmp';
  try {
    fs.writeFileSync(temporary,JSON.stringify(value),{mode:0o600,flag:'wx',flush:true});
    fs.renameSync(temporary,file);
  } catch {
    try{fs.unlinkSync(temporary);}catch{}
    throw Error('stream_receipt_unavailable');
  }
}

export function saveStreamOutcome({consumer,id,state,result,observedUsage,retain=false,secret}) {
  const base=baseFor(consumer,id);
  const at=Date.now();
  if(state==='completed'&&retain){
    const plaintext=JSON.stringify(result);
    if(Buffer.byteLength(plaintext)<=735000){
      const nonce=crypto.randomBytes(12);
      const cipher=crypto.createCipheriv('aes-256-gcm',keyFor(secret),nonce);
      cipher.setAAD(Buffer.from(path.basename(base)));
      const data=Buffer.concat([cipher.update(plaintext,'utf8'),cipher.final()]);
      writeJson(base+'.stream-result', {expires:at+RESULT_TTL_MS,nonce:nonce.toString('base64'),
        tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')});
    }
  }
  const accounting=state==='completed'?{metering:result.metering,usage:result.usage,
    estimatedCostUsd:result.estimatedCostUsd}:(observedUsage?{metering:'partial',usage:observedUsage}:undefined);
  writeJson(base+'.stream-outcome',{state,at,accounting});
}

export function readStreamOutcome({consumer,id,secret}) {
  const base=baseFor(consumer,id);
  const claim=readJson(base+'.json',2048);
  if(claim?.consumerId!==consumer||claim?.operation!=='ai.generate-stream')return null;
  const receipt=readJson(base+'.stream-outcome',2048);
  if(!receipt){
    const age=Date.now()-Date.parse(claim.at);
    return {requestId:id,state:age>=0&&age<=ACTIVE_WINDOW_MS?'in_progress':'interrupted'};
  }
  const outcome={requestId:id,state:receipt.state,accounting:receipt.accounting};
  if(receipt.state!=='completed')return outcome;
  const file=base+'.stream-result';
  const stored=readJson(file,1000000);
  if(!stored)return outcome;
  if(stored.expires<=Date.now()){
    try{fs.unlinkSync(file);}catch{}
    return outcome;
  }
  try{
    const decipher=crypto.createDecipheriv('aes-256-gcm',keyFor(secret),Buffer.from(stored.nonce,'base64'));
    decipher.setAAD(Buffer.from(path.basename(base)));
    decipher.setAuthTag(Buffer.from(stored.tag,'base64'));
    outcome.result=JSON.parse(Buffer.concat([decipher.update(Buffer.from(stored.data,'base64')),decipher.final()]).toString('utf8'));
  }catch{
    // Keep the completion and accounting proof if a result was corrupt or a key rotated.
  }
  return outcome;
}

export function expireStreamResults(now=Date.now()) {
  try{
    for(const name of fs.readdirSync(requestDir())){
      if(!/^[a-f0-9]{64}\.stream-result$/.test(name))continue;
      const file=path.join(requestDir(),name);
      try{
        if(now-fs.statSync(file).mtimeMs>=RESULT_TTL_MS)fs.unlinkSync(file);
      }catch{}
    }
  }catch{}
}
