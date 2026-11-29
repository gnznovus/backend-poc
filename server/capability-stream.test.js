import test from 'node:test';
import assert from 'node:assert/strict';
import {streamGeneration} from './capability-stream.js';

const config={apiKey:'test-secret',model:'claude-haiku-5-5',inputPricePerMillion:0.1,
  outputPricePerMillion:0.5,maxJobBudgetUsd:1,enabled:true};
const request={system:'Consumer owns prompts',input:'Source evidence',maxTokens:2048,
  cachePrefix:'Reusable contract'};
function encodedStream(events){
  const encoder=new TextEncoder();
  const bytes=encoder.encode(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''));
  return {getReader(){
    let read=false;
    return {
      async read(){if(read)return {done:true};read=true;return {done:false,value:bytes};},
      async cancel(){}
    };
  }};
}
test('stream generation relays deltas and final cache usage without exposing secret',async()=>{
  const events=[
    {type:'message_start',message:{model:config.model,usage:{input_tokens:20,cache_read_input_tokens:10}}},
    {type:'content_block_delta',delta:{type:'text_delta',text:'Hello '}},
    {type:'content_block_delta',delta:{type:'text_delta',text:'World'}},
    {type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:5,cache_creation_input_tokens:3}},
    {type:'message_stop'}
  ];
  const returned=[];
  for await(const item of streamGeneration(request,{config,fetchImpl:async(_url,opts)=>{
    assert.equal(opts.headers['x-api-key'],config.apiKey);
    const body=JSON.parse(opts.body);
    assert.equal(body.stream,true);
    assert.equal(body.system[0].cache_control.type,'ephemeral');
    return {ok:true,body:encodedStream(events)};
  }}))returned.push(item);
  assert.deepEqual(returned.map(x=>x.type),['delta','delta','final']);
  assert.equal(returned[2].result.text,'Hello World');
  assert.deepEqual(returned[2].result.usage,{inputTokens:20,outputTokens:5,cacheReadTokens:10,cacheWriteTokens:3});
  assert.equal(JSON.stringify(returned).includes(config.apiKey),false);
});
test('missing final stream stop fails closed',async()=>{
  const fake=async()=>({ok:true,body:encodedStream([
    {type:'message_start',message:{usage:{input_tokens:1}}},
    {type:'content_block_delta',delta:{type:'text_delta',text:'incomplete'}}
  ])});
  await assert.rejects(async()=>{
    for await(const _ of streamGeneration(request,{config,fetchImpl:fake})){}
  },/provider_incomplete/);
});
test('streaming rejects over-budget request without provider calls',async()=>{
  let called=false;
  await assert.rejects(async()=>{
    for await(const _ of streamGeneration(request,{
      config:{...config,maxJobBudgetUsd:0.000000001},
      fetchImpl:async()=>{called=true;return {ok:true};}
    })){}
  },/job_budget_exceeded/);
  assert.equal(called,false);
});
