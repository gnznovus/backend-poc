import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const baseDir=()=>process.env.SYNDAMORPH_POC_QUOTA_DIR||path.join(root,'.poc-private','quota');
const validId=id=>typeof id==='string'&&/^[a-z][a-z0-9_-]{2,63}$/.test(id);
const validMoney=n=>typeof n==='number'&&Number.isFinite(n)&&n>0&&n<=1000;

/**
 * Durable, pessimistic monthly reservation. All reserved amounts count permanently.
 * No spent credit is automatically refunded, including provider/network failures.
 * The mkdir-based cross-process lock fails closed if a prior process crashed.
 */
export function reserveConsumerQuota({consumerId,requestId,monthlyLimitUsd,reserveUsd,now=new Date()},
    {directory=baseDir(),fsImpl=fs}={}) {
  if(!validId(consumerId)||typeof requestId!=='string'||
      !/^[0-9a-f-]{36}$/i.test(requestId)||!validMoney(monthlyLimitUsd)||
      !validMoney(reserveUsd)||!(now instanceof Date)||Number.isNaN(now.getTime())) {
    throw Error('invalid_quota_reservation');
  }
  const month=now.toISOString().slice(0,7);
  const dir=path.join(directory,consumerId);
  const lock=path.join(dir,'.lock');
  const log=path.join(dir,month+'.jsonl');
  try{fsImpl.mkdirSync(dir,{recursive:true,mode:0o700});}
  catch{throw Error('quota_storage_unavailable');}
  try{fsImpl.mkdirSync(lock,{mode:0o700});}
  catch{throw Error('quota_lock_unavailable');}
  try{
    let existing='';
    try{existing=fsImpl.readFileSync(log,'utf8');}
    catch(e){if(e?.code!=='ENOENT')throw Error('quota_storage_unavailable');}
    if(Buffer.byteLength(existing,'utf8')>4000000)throw Error('quota_storage_unavailable');
    let total=0;
    for(const line of existing.split('\n')){
      if(!line.trim())continue;
      let entry;
      try{entry=JSON.parse(line);}
      catch{throw Error('quota_storage_unavailable');}
      if(!entry||entry.month!==month||entry.consumerId!==consumerId||
          typeof entry.amountUsd!=='number'||!Number.isFinite(entry.amountUsd)||
          entry.amountUsd<=0||typeof entry.requestId!=='string'){
        throw Error('quota_storage_unavailable');
      }
      if(entry.requestId===requestId)throw Error('request_already_reserved');
      total+=entry.amountUsd;
    }
    if(total+reserveUsd>monthlyLimitUsd+1e-10)throw Error('consumer_quota_exceeded');
    // Write and fsync while holding exclusive lock. Ambiguous writes remain charged.
    let fd;
    try{
      fd=fsImpl.openSync(log,'a',0o600);
      fsImpl.writeSync(fd,JSON.stringify({month,consumerId,requestId,amountUsd:reserveUsd})+'\n');
      fsImpl.fsyncSync(fd);
    }catch{throw Error('quota_storage_unavailable');}
    finally{if(fd!==undefined)fsImpl.closeSync(fd);}
    return {consumerId,month,reservedUsd:reserveUsd,remainingUsd:Math.max(0,monthlyLimitUsd-total-reserveUsd),
      monthlyLimitUsd};
  }finally{
    // A failed release is fail-closed; manual intervention is required.
    try{fsImpl.rmdirSync(lock);}catch{}
  }
}
