import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('stream receipts distinguish safe rejection, uncertain dispatch, partial output, and lost completion',async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'sm-stream-recovery-'));
  const operator=randomUUID(),key=randomUUID(),other=randomUUID();
  Object.assign(process.env,{
    SYNDAMORPH_POC_API_KEY:operator,
    SYNDAMORPH_POC_CONSUMER_KEYS_JSON:JSON.stringify([
      {id:'fixture_owner',key,scopes:['ai:execute'],monthlyUsdLimit:1},
      {id:'other_owner',key:other,scopes:['ai:execute'],monthlyUsdLimit:1},
    ]),
    SYNDAMORPH_POC_REQUEST_CLAIMS_DIR:path.join(directory,'claims'),
    SYNDAMORPH_POC_QUOTA_DIR:path.join(directory,'quota'),
    SYNDAMORPH_POC_CONFIG_FILE:path.join(directory,'provider.json'),
    SYNDAMORPH_POC_USAGE_FILE:path.join(directory,'usage.jsonl'),
  });
  const {createServer}=await import('./index.js');
  const {saveProviderSettings}=await import('./provider-settings.js');
  const {expireStreamResults}=await import('./stream-receipts.js');
  const validatorText='private Validator completion';
  const result={text:validatorText,model:'claude-haiku-5-5',stopReason:'end_turn',
    usage:{inputTokens:12,outputTokens:7},metering:'provider_reported',estimatedCostUsd:0.0000047};
  const calls=[];
  let release, entered;
  const server=createServer({stream:async function*(input){
    calls.push(input.input);
    if(input.input==='await upstream'){
      entered();
      await new Promise(resolve=>{release=resolve;});
      throw Error('provider_transport_failed');
    }
    yield {type:'delta',text:validatorText};
    if(input.input==='partial'){
      const error=Error('provider_incomplete');
      error.observedUsage={inputTokens:12};
      throw error;
    }
    if(input.input==='lost acknowledgement'){
      await new Promise(resolve=>{release=resolve;});
    }
    yield {type:'final',result};
  }});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/api/capabilities/ai/';
  const generate=(id,input,signal)=>fetch(base+'generate-stream',{method:'POST',signal,headers:{
    'Content-Type':'application/json','X-Consumer-Key':key,'X-Request-Id':id,'X-SyndaMorph-Reconcile':'1',
  },body:JSON.stringify({system:'Offline fixture',input,maxTokens:5})});
  const lookup=(id,consumer=key)=>fetch(base+'requests/'+id,{headers:{'X-Consumer-Key':consumer}});
  const read=async id=>(await lookup(id)).json();
  try{
    const rejected=randomUUID();
    assert.equal((await generate(rejected,'no dispatch')).status,503);
    assert.equal((await read(rejected)).state,'not_dispatched');
    assert.deepEqual(calls,[]);
    saveProviderSettings({apiKey:'offline-fixture-only-not-a-provider-key',model:'claude-haiku-5-5',maxJobBudgetUsd:1});
    saveProviderSettings({enabled:true});

    const awaiting=randomUUID();
    const arrival=new Promise(resolve=>{entered=resolve;});
    const request=generate(awaiting,'await upstream');
    await arrival;
    assert.equal((await read(awaiting)).state,'in_progress');
    assert.equal((await generate(awaiting,'duplicate')).status,429);
    release();
    assert.equal((await request).status,503);
    assert.equal((await read(awaiting)).state,'interrupted');
    assert.equal((await generate(awaiting,'duplicate')).status,409);

    const partial=randomUUID();
    const response=await generate(partial,'partial');
    assert.match(await response.text(),/"type":"error".*"inputTokens":12/);
    const incomplete=await read(partial);
    assert.equal(incomplete.state,'interrupted');
    assert.deepEqual(incomplete.accounting,{metering:'partial',usage:{inputTokens:12}});

    const lost=randomUUID(),abort=new AbortController();
    const streaming=await generate(lost,'lost acknowledgement',abort.signal);
    const reader=streaming.body.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value),/"type":"delta"/);
    abort.abort();
    release();
    let receipt;
    for(let index=0;index<30;index++){
      receipt=await read(lost);
      if(receipt.state==='completed')break;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.deepEqual(receipt.result,result);
    assert.equal((await lookup(lost,other)).status,404);
    assert.equal((await generate(lost,'duplicate')).status,409);
    assert.deepEqual(calls,['await upstream','partial','lost acknowledgement']);
    const claimFiles=fs.readdirSync(process.env.SYNDAMORPH_POC_REQUEST_CLAIMS_DIR);
    const privateFiles=claimFiles.filter(name=>/\.stream-(result|outcome)$/.test(name));
    assert.ok(privateFiles.some(name=>name.endsWith('.stream-result')));
    for(const name of privateFiles){
      const stored=fs.readFileSync(path.join(process.env.SYNDAMORPH_POC_REQUEST_CLAIMS_DIR,name),'utf8');
      assert.equal(stored.includes(validatorText),false);
    }
    const journal=fs.readFileSync(process.env.SYNDAMORPH_POC_USAGE_FILE,'utf8');
    assert.equal(journal.includes(validatorText),false);
    assert.equal(JSON.parse(journal.trim()).requestId,lost);
    expireStreamResults(Date.now()+16*60*1000);
    const expired=await read(lost);
    assert.equal(expired.state,'completed');
    assert.equal(expired.result,undefined);
    assert.deepEqual(expired.accounting.usage,result.usage);
  }finally{
    release?.();
    await new Promise(resolve=>server.close(resolve));
    fs.rmSync(directory,{recursive:true,force:true});
  }
});
