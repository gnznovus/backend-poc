import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const defaultDir=path.join(root,'.poc-private','request-claims');
export const requestDir=()=>process.env.SYNDAMORPH_POC_REQUEST_CLAIMS_DIR||defaultDir;
const validId=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{2,63}$/.test(v);
export const validRequestId=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9-]{27,56}$/i.test(v);
const OPERATIONS=new Set(['ai.text','ai.generate','ai.generate-stream']);

export function paidRequestIdentity(consumerId,requestId) {
  if(!validId(consumerId)||!validRequestId(requestId))throw Error('invalid_request_identity');
  return crypto.createHash('sha256').update(JSON.stringify([consumerId,requestId])).digest('hex');
}

/**
 * Write-ahead request claim: prevents accidentally repeating a potentially paid request
 * on concurrent requests or process restart. Does not retain prompts, responses, or keys.
 * A claimed request is NEVER replayed automatically; recovery is intentionally manual.
 */
export function claimPaidRequest({consumerId,requestId,operation},{directory=requestDir(),fsImpl=fs}={}){
  if(!validId(consumerId)||!validRequestId(requestId)||!OPERATIONS.has(operation)){
    throw Error('invalid_request_identity');
  }
  const identity=paidRequestIdentity(consumerId,requestId);
  const file=path.join(directory,identity+'.json');
  let fd;
  try{
    fsImpl.mkdirSync(directory,{recursive:true,mode:0o700});
    fd=fsImpl.openSync(file,'wx',0o600);
  }catch(error){
    if(error?.code==='EEXIST')throw Error('request_already_claimed');
    throw Error('request_claim_unavailable');
  }
  try{
    // Safe metadata only. 'claimed' is deliberately ambiguous: paid execution may occur.
    fsImpl.writeFileSync(fd,JSON.stringify({id:identity,consumerId,operation,at:new Date().toISOString(),state:'claimed'})+'\n');
    fsImpl.fsyncSync(fd);
  }catch{
    // If the write is ambiguous, leave a poison claim to avoid repeated billing.
    throw Error('request_claim_unavailable');
  }finally{
    if(fd!==undefined)fsImpl.closeSync(fd);
  }
  return {claimId:identity};
}
