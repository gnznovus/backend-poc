import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {claimPaidRequest} from './request-claims.js';

const consumerId='wordpress_poc';
const requestId='28ba60fb-4bd1-4d4d-95c0-716cd517412f';
test('request claim is durable and suppresses duplicate paid attempts',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'paid-claims-'));
  try{
    const first=claimPaidRequest({consumerId,requestId,operation:'ai.generate'},{directory});
    assert.match(first.claimId,/^[a-f0-9]{64}$/);
    const files=fs.readdirSync(directory);
    assert.equal(files.length,1);
    const saved=fs.readFileSync(path.join(directory,files[0]),'utf8');
    assert.ok(!saved.includes(requestId),'request ID not preserved in raw claim');
    assert.ok(saved.includes('claimed'));
    assert.equal(fs.statSync(path.join(directory,files[0])).mode&0o777,0o600);
    assert.throws(()=>claimPaidRequest({consumerId,requestId,operation:'ai.generate'},{directory}),/request_already_claimed/);
    assert.throws(()=>claimPaidRequest({consumerId,requestId,operation:'ai.text'},{directory}),/request_already_claimed/);
    const second=claimPaidRequest({consumerId,requestId:'8bbd6cab-a913-4809-9a09-0214d62a0c11',operation:'ai.text'},{directory});
    assert.notEqual(first.claimId,second.claimId);
    const separate=claimPaidRequest({consumerId:'another_consumer',requestId,operation:'ai.generate'},{directory});
    assert.notEqual(first.claimId,separate.claimId);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
test('claim requires bounded valid identity and operation',()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'paid-claims-'));
 try{
   for(const invalid of [
     {consumerId:'INVALID!',requestId,operation:'ai.generate'},
     {consumerId,requestId:'not-a-uuid',operation:'ai.generate'},
     {consumerId,requestId,operation:'operator.settings'},
   ])assert.throws(()=>claimPaidRequest(invalid,{directory}),/invalid_request_identity/);
   assert.equal(fs.readdirSync(directory).length,0);
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
