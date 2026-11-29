import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('HTTP routes enforce operator vs consumer scope and private usage',async()=>{
  const previous={
    admin:process.env.SYNDAMORPH_POC_API_KEY,
    consumers:process.env.SYNDAMORPH_POC_CONSUMER_KEYS_JSON,
    usage:process.env.SYNDAMORPH_POC_USAGE_FILE,
    claims:process.env.SYNDAMORPH_POC_REQUEST_CLAIMS_DIR,
    quota:process.env.SYNDAMORPH_POC_QUOTA_DIR,
    config:process.env.SYNDAMORPH_POC_CONFIG_FILE
  };
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'backend-http-poc-'));
  const admin=crypto.randomBytes(32).toString('hex');
  const consumer=crypto.randomBytes(32).toString('hex');
  process.env.SYNDAMORPH_POC_API_KEY=admin;
  process.env.SYNDAMORPH_POC_CONSUMER_KEYS_JSON=JSON.stringify([
    {id:'wordpress_poc',key:consumer,scopes:['usage:read','catalog:read','jobs:legacy','ai:execute'],monthlyUsdLimit:0.00001}
  ]);
  process.env.SYNDAMORPH_POC_USAGE_FILE=path.join(dir,'usage.jsonl');
  process.env.SYNDAMORPH_POC_REQUEST_CLAIMS_DIR=path.join(dir,'claims');
  process.env.SYNDAMORPH_POC_QUOTA_DIR=path.join(dir,'quota');
  process.env.SYNDAMORPH_POC_CONFIG_FILE=path.join(dir,'provider.enc.json');
  let server;
  try {
    const {createServer}=await import('./index.js');
    server=createServer();
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const address=server.address();
    const request=(route,headers={},method='GET')=>fetch('http://127.0.0.1:'+address.port+route,{method,headers});
    const health=await request('/api/health');
    assert.equal(health.status,200);
    assert.equal((await health.json()).ok,true);
    assert.equal((await request('/api/capabilities/ai/usage',{'X-API-Key':admin})).status,403);
    assert.equal((await request('/api/provider/config',{'X-Consumer-Key':consumer})).status,401);
    const usage=await request('/api/capabilities/ai/usage',{'X-Consumer-Key':consumer});
    assert.equal(usage.status,200);
    const body=await usage.json();
    assert.equal(body.consumer,'wordpress_poc');
    assert.equal(body.events,0);
    // Missing identity rejects before any provider invocation.
    const generation='/api/capabilities/ai/generate';
    const generationBody=JSON.stringify({system:'a',input:'b',maxTokens:1});
    const submit=(id)=>fetch('http://127.0.0.1:'+address.port+generation,{
      method:'POST',headers:{'X-Consumer-Key':consumer,'Content-Type':'application/json',
        ...(id?{'X-Request-Id':id}:{})},body:generationBody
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
    // This request exceeds the conservative consumer quota of 0.00001 USD.
    const quotaId='e3c57245-3c42-4b27-98d1-4dfd11b7fbca';
    const exhausted=await submit(quotaId);
    assert.equal(exhausted.status,429);
    assert.equal((await exhausted.json()).error,'consumer_quota_exceeded');
    assert.equal(fs.existsSync(path.join(dir,'quota','wordpress_poc',
      new Date().toISOString().slice(0,7)+'.jsonl')),false);
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));
    const restore=(name,value)=>value===undefined?delete process.env[name]:process.env[name]=value;
    restore('SYNDAMORPH_POC_API_KEY',previous.admin);
    restore('SYNDAMORPH_POC_CONSUMER_KEYS_JSON',previous.consumers);
    restore('SYNDAMORPH_POC_USAGE_FILE',previous.usage);
    restore('SYNDAMORPH_POC_REQUEST_CLAIMS_DIR',previous.claims);
    restore('SYNDAMORPH_POC_QUOTA_DIR',previous.quota);
    restore('SYNDAMORPH_POC_CONFIG_FILE',previous.config);
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
