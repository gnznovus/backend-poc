import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {captureCapability} from './capture-capability.js';

test('HTTP routes enforce operator vs consumer scope and private usage',async()=>{
  const previous={
    admin:process.env.SYNDAMORPH_POC_API_KEY,
    consumers:process.env.SYNDAMORPH_POC_CONSUMER_KEYS_JSON,
    usage:process.env.SYNDAMORPH_POC_USAGE_FILE,
    claims:process.env.SYNDAMORPH_POC_REQUEST_CLAIMS_DIR,
    quota:process.env.SYNDAMORPH_POC_QUOTA_DIR,
    config:process.env.SYNDAMORPH_POC_CONFIG_FILE,
    captureOrigin:process.env.SYNDAMORPH_POC_CAPTURE_ORIGIN,
    captureToken:process.env.SYNDAMORPH_POC_CAPTURE_TOKEN,
    captureConsumer:process.env.SYNDAMORPH_POC_CAPTURE_CONSUMER
  };
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'backend-http-poc-'));
  const admin=crypto.randomBytes(32).toString('hex');
  const consumer=crypto.randomBytes(32).toString('hex');
  const otherConsumer=crypto.randomBytes(32).toString('hex');
  process.env.SYNDAMORPH_POC_API_KEY=admin;
  process.env.SYNDAMORPH_POC_CONSUMER_KEYS_JSON=JSON.stringify([
    {id:'wordpress_poc',key:consumer,scopes:['usage:read','catalog:read','jobs:legacy','ai:execute','source:capture'],monthlyUsdLimit:0.001},
    {id:'wordpress_other',key:otherConsumer,scopes:['jobs:legacy','source:capture']}
  ]);
  process.env.SYNDAMORPH_POC_USAGE_FILE=path.join(dir,'usage.jsonl');
  process.env.SYNDAMORPH_POC_REQUEST_CLAIMS_DIR=path.join(dir,'claims');
  process.env.SYNDAMORPH_POC_QUOTA_DIR=path.join(dir,'quota');
  process.env.SYNDAMORPH_POC_CONFIG_FILE=path.join(dir,'provider.enc.json');
  process.env.SYNDAMORPH_POC_CAPTURE_ORIGIN='http://capture:3100';
  process.env.SYNDAMORPH_POC_CAPTURE_TOKEN=crypto.randomBytes(32).toString('hex');
  process.env.SYNDAMORPH_POC_CAPTURE_CONSUMER='wordpress_poc';
  let server;
  try {
    const {createServer}=await import('./index.js');
    const captureCalls=[];
    const captureReply='{"archiveId":"fixture", "status":"observed"}';
    server=createServer({captureProxy:(route,method,input,config)=>captureCapability(route,method,input,config,
      async (url,args)=>{
        captureCalls.push({url,args});
        return new Response(captureReply,{headers:{'content-type':'application/json'}});
      }),stream:async function*(){
      yield {type:'delta',text:'ok'};
      yield {type:'final',result:{
        text:'ok',model:'claude-haiku-5-5',stopReason:'end_turn',
        usage:{inputTokens:10,outputTokens:2,cacheReadTokens:0,cacheWriteTokens:0},
        metering:'provider_reported',estimatedCostUsd:0.000002,reservedEstimateUsd:0.0005
      }};
    }});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const address=server.address();
    const request=(route,headers={},method='GET')=>fetch('http://127.0.0.1:'+address.port+route,{method,headers});
    const health=await request('/api/health');
    assert.equal(health.status,200);
    assert.equal((await health.json()).ok,true);
    assert.equal((await request('/api/capabilities/ai/usage',{'X-API-Key':admin})).status,403);
    assert.equal((await request('/api/provider/config',{'X-Consumer-Key':consumer})).status,401);
    const touch='/api/capabilities/capture/production-touch';
    const archive={archiveId:'a'.repeat(64),width:375,actions:[]};
    const replay=(key,route=touch)=>fetch('http://127.0.0.1:'+address.port+route,{
      method:'POST',headers:{'Content-Type':'application/json',...(key?{'X-Consumer-Key':key}:{})},body:JSON.stringify(archive)
    });
    assert.equal((await replay()).status,403);
    assert.equal((await replay(otherConsumer)).status,403);
    assert.equal((await replay(consumer,'/api/capabilities/capture/purr/communication-poc')).status,403);
    assert.equal(captureCalls.length,0);
    const sourceProof=await replay(consumer);
    assert.equal(sourceProof.status,200);
    assert.equal(await sourceProof.text(),captureReply);
    assert.equal(captureCalls[0].url,'http://capture:3100/production-touch');
    assert.deepEqual(JSON.parse(captureCalls[0].args.body),archive);
    assert.equal(captureCalls[0].args.headers['x-syndamorph-token'],process.env.SYNDAMORPH_POC_CAPTURE_TOKEN);
    assert.equal(captureCalls[0].args.redirect,'error');
    assert.equal(Object.hasOwn(captureCalls[0].args.headers,'x-consumer-key'),false);
    const createLegacy=(mode)=>fetch('http://127.0.0.1:'+address.port+'/api/jobs',{
      method:'POST',headers:{'X-Consumer-Key':consumer,'Content-Type':'application/json'},
      body:JSON.stringify({mode,title:'Isolated job',brief:'Offline fixture',sourceHtml:'<h1>Fixture</h1>'})
    });
    assert.equal((await createLegacy('ai')).status,403);
    const legacy=await createLegacy('mock');
    assert.equal(legacy.status,202);
    const legacyPath='/api/jobs/'+(await legacy.json()).id;
    assert.equal((await request(legacyPath,{'X-Consumer-Key':otherConsumer})).status,404);
    const ownedJob=await request(legacyPath,{'X-Consumer-Key':consumer});
    assert.equal(ownedJob.status,200);
    assert.equal(Object.hasOwn(await ownedJob.json(),'owner'),false);
    assert.equal((await request(legacyPath,{'X-API-Key':admin})).status,200);
    const usage=await request('/api/capabilities/ai/usage',{'X-Consumer-Key':consumer});
    assert.equal(usage.status,200);
    const body=await usage.json();
    assert.equal(body.consumer,'wordpress_poc');
    assert.equal(body.events,0);
    // Missing identity rejects before any provider invocation.
    const generation='/api/capabilities/ai/generate';
    const submit=(id,maxTokens=1)=>fetch('http://127.0.0.1:'+address.port+generation,{
      method:'POST',headers:{'X-Consumer-Key':consumer,'Content-Type':'application/json',
        ...(id?{'X-Request-Id':id}:{})},body:JSON.stringify({system:'a',input:'b',maxTokens})
    });
    assert.equal((await submit(null)).status,400);
    const id='34e28e77-4b21-49c9-8b90-f298c705f025';
    assert.equal((await submit(id)).status,503); // Provider not enabled; claim still persisted.
    const repeat=await submit(id);
    assert.equal(repeat.status,409);
    assert.equal((await repeat.json()).error,'request_already_claimed');
    const models=await request('/api/capabilities/ai/catalog',{'X-Consumer-Key':consumer});
    assert.equal(models.status,503); // No provider key configured; no paid request.
    const operator=await request('/api/provider/config',{'X-API-Key':admin});
    assert.equal(operator.status,200);
    assert.equal(Object.hasOwn(await operator.json(),'apiKey'),false);
    // Enable a fixture provider, then deny at the monthly quota before ANY paid HTTP call.
    const configure=async body=>fetch('http://127.0.0.1:'+address.port+'/api/provider/config',{
      method:'PUT',headers:{'X-API-Key':admin,'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    assert.equal((await configure({apiKey:'fixture-provider-key-not-a-real-credential',
      model:'claude-haiku-5-5',maxJobBudgetUsd:1})).status,200);
    assert.equal((await configure({enabled:true})).status,200);
    // Successful streaming must terminate exactly once after final event.
    const sse=await fetch('http://127.0.0.1:'+address.port+'/api/capabilities/ai/generate-stream',{
      method:'POST',headers:{'X-Consumer-Key':consumer,'X-Request-Id':'aabbccdd-2233-4433-8833-abcdef123456',
        'Content-Type':'application/json'},
      body:JSON.stringify({system:'a',input:'b',maxTokens:1024})
    });
    assert.equal(sse.status,200);
    const streamBody=await sse.text();
    assert.match(streamBody,/"type":"delta"/);
    assert.match(streamBody,/"type":"final"/);
    assert.equal((streamBody.match(/data: /g)||[]).length,2);
    // This request exceeds the conservative consumer quota of 0.001 USD.
    const quotaId='e3c57245-3c42-4b27-98d1-4dfd11b7fbca';
    const exhausted=await submit(quotaId,50000);
    assert.equal(exhausted.status,429);
    assert.equal((await exhausted.json()).error,'consumer_quota_exceeded');
    // The successful SSE call reserved quota; the rejected request added no entry.
    const quotaFile=path.join(dir,'quota','wordpress_poc',
      new Date().toISOString().slice(0,7)+'.jsonl');
    assert.equal(fs.existsSync(quotaFile),true);
    assert.equal(fs.readFileSync(quotaFile,'utf8').trim().split('\\n').length,1);
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));
    const restore=(name,value)=>value===undefined?delete process.env[name]:process.env[name]=value;
    restore('SYNDAMORPH_POC_API_KEY',previous.admin);
    restore('SYNDAMORPH_POC_CONSUMER_KEYS_JSON',previous.consumers);
    restore('SYNDAMORPH_POC_USAGE_FILE',previous.usage);
    restore('SYNDAMORPH_POC_REQUEST_CLAIMS_DIR',previous.claims);
    restore('SYNDAMORPH_POC_QUOTA_DIR',previous.quota);
    restore('SYNDAMORPH_POC_CONFIG_FILE',previous.config);
    restore('SYNDAMORPH_POC_CAPTURE_ORIGIN',previous.captureOrigin);
    restore('SYNDAMORPH_POC_CAPTURE_TOKEN',previous.captureToken);
    restore('SYNDAMORPH_POC_CAPTURE_CONSUMER',previous.captureConsumer);
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
