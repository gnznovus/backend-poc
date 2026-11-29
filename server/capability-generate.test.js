import test from 'node:test';
import assert from 'node:assert/strict';
import {executeGeneration,validateGenerationRequest,anthropicGenerate,normalizeProviderUsage} from './capability-generate.js';
import {estimateUsageUsd} from './provider-settings.js';
const config={apiKey:'private-fixture',model:'claude-haiku-5-5',inputPricePerMillion:0.1,
  outputPricePerMillion:0.5,maxJobBudgetUsd:1,enabled:true};
const data={provider:'anthropic',model:'claude-haiku-5-5',
  system:'Consumer agent instructions',input:'Consumer task',maxTokens:2048,cachePrefix:'Reusable consumer contract'};
test('compatibility shape supports real product max tokens and cached system',()=>{
  const req=validateGenerationRequest({...data,maxTokens:16384});
  assert.equal(req.maxTokens,16384);
  assert.equal(req.cachePrefix,data.cachePrefix);
  assert.deepEqual(req.images,[]);
});
test('upstream request preserves model, images and cache prefix',async()=>{
  const png=Buffer.from('fake-fixture').toString('base64');
  const request=validateGenerationRequest({...data,images:[{media_type:'image/png',data:png}]});
  const result=await anthropicGenerate(request,config,{fetchImpl:async(url,opts)=>{
    assert.match(url,/anthropic\.com/);
    assert.equal(opts.headers['x-api-key'],config.apiKey);
    const body=JSON.parse(opts.body);
    assert.equal(body.system[0].text,data.cachePrefix);
    assert.equal(body.system[0].cache_control.type,'ephemeral');
    assert.equal(body.max_tokens,2048);
    assert.equal(body.messages[0].content[1].source.media_type,'image/png');
    return {ok:true,json:async()=>({model:config.model,stop_reason:'end_turn',
      content:[{type:'text',text:'Done'}],usage:{
        input_tokens:110,output_tokens:12,cache_read_input_tokens:22,cache_creation_input_tokens:2
      }})};
  }});
  assert.equal(result.text,'Done');
  assert.deepEqual(result.usage,{inputTokens:110,outputTokens:12,cacheReadTokens:22,cacheWriteTokens:2});
});
test('generic generation preserves provider usage and stop reason',async()=>{
  const result=await executeGeneration(data,{config,invoke:async()=>({
    model:config.model,text:'{"ok":true}',stopReason:'end_turn',
    usage:{inputTokens:80,outputTokens:20,cacheReadTokens:15,cacheWriteTokens:4}
  })});
  assert.equal(result.metering,'provider_reported');
  assert.equal(result.stopReason,'end_turn');
  assert.ok(result.estimatedCostUsd>0);
  assert.equal(JSON.stringify(result).includes(config.apiKey),false);
});
test('token ceiling response preserves billed usage instead of falsely accepting',async()=>{
  const result=await executeGeneration(data,{config,invoke:async()=>({
    text:'partial',model:config.model,stopReason:'max_tokens',usage:{inputTokens:80,outputTokens:2048}
  })});
  assert.equal(result.error,'generation_token_limit');
  assert.equal(result.usage.outputTokens,2048);
});
test('bad images, wrong model, and incompatible streaming fail before a paid call',async()=>{
  for (const malformed of [{...data,images:[{media_type:'text/plain',data:'abcd'}]},
    {...data,maxTokens:0},{...data,input:' '}]){
    assert.throws(()=>validateGenerationRequest(malformed),/invalid_generation_request/);
  }
  let calls=0;
  const invoke=async()=>{calls++;return {text:'ok',stopReason:'end_turn',usage:{inputTokens:1,outputTokens:1}}};
  await assert.rejects(executeGeneration({...data,model:'unapproved-model'},{config,invoke}),/model_not_enabled/);
  await assert.rejects(executeGeneration({...data,stream:true},{config,invoke}),/streaming_not_implemented/);
  await assert.rejects(executeGeneration(data,{config:{...config,maxJobBudgetUsd:0.0000001},invoke}),/job_budget_exceeded/);
  assert.equal(calls,0);
});
test('provider error sanitization stays generic',async()=>{
  await assert.rejects(executeGeneration(data,{config,invoke:async()=>{throw Error('private upstream stack');}}),/provider_request_failed/);
  assert.deepEqual(normalizeProviderUsage({input_tokens:2,output_tokens:5}),{
    inputTokens:2,outputTokens:5,cacheReadTokens:0,cacheWriteTokens:0
  });
});

test('estimated cache billing matches the existing SyndaMorph collaboration formula',()=>{
 const usage={inputTokens:100,outputTokens:50,cacheReadTokens:1000,cacheWriteTokens:200};
 const expected=((100+1000*0.1+200*1.25)*config.inputPricePerMillion+
   50*config.outputPricePerMillion)/1_000_000;
 assert.equal(estimateUsageUsd(config,usage),expected);
 assert.ok(estimateUsageUsd(config,usage)>estimateUsageUsd(config,{inputTokens:100,outputTokens:50}));
});
