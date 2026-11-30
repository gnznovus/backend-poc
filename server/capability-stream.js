import {getProviderConfig,estimateUsageUsd} from './provider-settings.js';
import {classifyProviderStatus} from './real-ai.js';
import {validateGenerationRequest,reserveWorstCase,normalizeProviderUsage} from './capability-generate.js';

const ENDPOINT='https://api.anthropic.com/v1/messages';
function usageMerge(current={},incoming={}) {
  const next={...current};
  for(const [source,target] of Object.entries({
    input_tokens:'inputTokens',output_tokens:'outputTokens',
    cache_read_input_tokens:'cacheReadTokens',cache_creation_input_tokens:'cacheWriteTokens'})){
    if(Number.isSafeInteger(incoming[source])&&incoming[source]>=0){
      next[target]=Math.max(next[target]||0,incoming[source]);
    }
  }
  return next;
}
export async function* streamGeneration(input,{config,fetchImpl=fetch}={}) {
  const request=validateGenerationRequest({...input,stream:true});
  const selected=config||getProviderConfig();
  if(request.model&&request.model!==selected.model)throw Error('model_not_enabled');
  const reserve=reserveWorstCase(selected,request);
  const body={
    model:selected.model,max_tokens:request.maxTokens,stream:true,
    system:request.cachePrefix?[
      {type:'text',text:request.cachePrefix,cache_control:{type:'ephemeral'}},
      {type:'text',text:request.system}
    ]:request.system,
    messages:[{role:'user',content:[{type:'text',text:request.input},
      ...request.images.map(x=>({type:'image',source:{type:'base64',media_type:x.media_type,data:x.data}}))
    ]}]
  };
  let response;
  try {response=await fetchImpl(ENDPOINT,{
    method:'POST',headers:{'content-type':'application/json','anthropic-version':'2023-06-01',
      'accept':'text/event-stream','x-api-key':selected.apiKey},
    body:JSON.stringify(body),signal:AbortSignal.timeout(240000)
  });}catch{throw Error('provider_transport_failed');}
  if(!response.ok)throw Error(classifyProviderStatus(response.status));
  if(!response.body||typeof response.body.getReader!=='function')throw Error('provider_response_invalid');
  let text='',buffer='',usage={},model=selected.model,stopReason=null;
  let started=false,stopped=false,count=0;
  const reader=response.body.getReader(),decoder=new TextDecoder();
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      buffer=(buffer+decoder.decode(value,{stream:true})).replace(/\r\n/g,'\n');
      let end;
      while((end=buffer.indexOf('\n\n'))!==-1){
        if(end>65536||++count>100000)throw Error('provider_response_invalid');
        const frame=buffer.slice(0,end);buffer=buffer.slice(end+2);
        const lines=frame.split('\n').filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trimStart());
        if(!lines.length)continue;
        let event;
        try{event=JSON.parse(lines.join('\n'));}catch{continue;}
        if(event.type==='message_start'){
          started=true;model=event.message?.model||model;
          usage=usageMerge(usage,event.message?.usage||{});
        }else if(event.type==='content_block_delta'&&event.delta?.type==='text_delta'&&
          typeof event.delta.text==='string'){
          const delta=event.delta.text;
          text+=delta;
          if(Buffer.byteLength(text,'utf8')>120000)throw Error('provider_response_invalid');
          yield {type:'delta',text:delta};
        }else if(event.type==='message_delta'){
          if(typeof event.delta?.stop_reason==='string')stopReason=event.delta.stop_reason;
          usage=usageMerge(usage,event.usage||{});
        }else if(event.type==='message_stop')stopped=true;
        else if(event.type==='error')throw Error('provider_request_failed');
      }
      if(buffer.length>65536)throw Error('provider_response_invalid');
    }
    if(!started||!stopped||!stopReason)throw Error('provider_incomplete');
  }catch(error){
    // Counts observed before interruption are a lower bound. Final usage may be higher.
    if(Object.keys(usage).length)error.observedUsage=usage;
    throw error;
  }finally{try{await reader.cancel();}catch{}}
  const result={
    text,model,stopReason,
    usage:{inputTokens:usage.inputTokens||0,outputTokens:usage.outputTokens||0,
      cacheReadTokens:usage.cacheReadTokens||0,cacheWriteTokens:usage.cacheWriteTokens||0},
    metering:usage.inputTokens!==undefined&&usage.outputTokens!==undefined?'provider_reported':'unavailable',
    estimatedCostUsd:estimateUsageUsd(selected,usage),reservedEstimateUsd:reserve
  };
  if(stopReason!=='end_turn')result.error=stopReason==='max_tokens'?'generation_token_limit':'generation_incomplete';
  else if(!text.trim())result.error='provider_empty_output';
  yield {type:'final',result};
}
