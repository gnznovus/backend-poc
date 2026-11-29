import {getProviderConfig,estimateUsageUsd} from './provider-settings.js';
import {classifyProviderStatus} from './real-ai.js';

const ENDPOINT='https://api.anthropic.com/v1/messages';
const MAX_IMAGES=4;
const MAX_INPUT_BYTES=160000;
const MAX_IMAGE_BYTES=2000000;
const MAX_OUTPUT_TOKENS=128000;
const ERROR_CODES=new Set([
 'paid_ai_disabled','provider_not_configured','model_pricing_unavailable','config_unavailable',
 'job_budget_exceeded','provider_invalid_request','provider_authentication_failed',
 'provider_billing_required','provider_permission_denied','provider_model_not_found',
 'provider_timeout','provider_unavailable','provider_transport_failed',
 'provider_rate_limited','provider_request_failed','provider_response_invalid',
 'provider_output_truncated','provider_empty_output','provider_incomplete'
]);
const uint=value=>Number.isSafeInteger(value)&&value>=0;
export function validateGenerationRequest(input) {
  if(!input||typeof input!=='object'||Array.isArray(input)||
    typeof input.system!=='string'||!input.system.trim()||
    typeof input.input!=='string'||!input.input.trim()||
    Buffer.byteLength(input.system,'utf8')>16000||
    Buffer.byteLength(input.input,'utf8')>MAX_INPUT_BYTES ||
    !Number.isInteger(input.maxTokens)||input.maxTokens<1||input.maxTokens>MAX_OUTPUT_TOKENS ||
    (input.cachePrefix!==undefined&&(typeof input.cachePrefix!=='string'||Buffer.byteLength(input.cachePrefix,'utf8')>160000)) ||
    (input.model!==undefined&&(typeof input.model!=='string'||!/^[a-z0-9][a-z0-9._-]{2,127}$/i.test(input.model))) ||
    (input.provider!==undefined&&input.provider!=='anthropic') ||
    (input.stream!==undefined&&typeof input.stream!=='boolean')
  )throw Error('invalid_generation_request');
  const images=input.images??[];
  if(!Array.isArray(images)||images.length>MAX_IMAGES)throw Error('invalid_generation_request');
  const clean=[];
  for(const image of images) {
    if(!image||typeof image!=='object'||!['image/png','image/jpeg'].includes(image.media_type)||
      typeof image.data!=='string'||image.data.length>MAX_IMAGE_BYTES||
      !/^[a-zA-Z0-9+/]+={0,2}$/.test(image.data)||image.data.length%4!==0)throw Error('invalid_generation_request');
    const decoded=Buffer.from(image.data,'base64');
    if(decoded.length<1||decoded.toString('base64')!==image.data)throw Error('invalid_generation_request');
    clean.push({media_type:image.media_type,data:image.data});
  }
  return {provider:input.provider||'anthropic',model:input.model||null,
    system:input.system,input:input.input,maxTokens:input.maxTokens,
    stream:input.stream===true,cachePrefix:input.cachePrefix||'',images:clean};
}
export function normalizeProviderUsage(usage={}) {
  return {
    inputTokens:uint(usage.input_tokens)?usage.input_tokens:0,
    outputTokens:uint(usage.output_tokens)?usage.output_tokens:0,
    cacheReadTokens:uint(usage.cache_read_input_tokens)?usage.cache_read_input_tokens:0,
    cacheWriteTokens:uint(usage.cache_creation_input_tokens)?usage.cache_creation_input_tokens:0
  };
}
export function reserveWorstCase(config,request) {
  // The selected budget is enforced by the backend. This is conservative preflight,
  // not a durable/account-wide billing guarantee.
  const decodedImageBytes=request.images.reduce((n,i)=>n+Buffer.from(i.data,'base64').length,0);
  const inputEstimate=Math.ceil((Buffer.byteLength(request.system+request.input+request.cachePrefix,'utf8')/3)*1.25)+
    request.images.length*2000+Math.ceil(decodedImageBytes/2048);
  const estimate=estimateUsageUsd(config,{inputTokens:inputEstimate,outputTokens:request.maxTokens});
  if(!Number.isFinite(estimate)||estimate>config.maxJobBudgetUsd)throw Error('job_budget_exceeded');
  return estimate;
}
export async function anthropicGenerate(request,config,{fetchImpl=fetch,signal}={}) {
  const content=[{type:'text',text:request.input},...request.images.map(image=>({
    type:'image',source:{type:'base64',media_type:image.media_type,data:image.data}
  }))];
  const system=request.cachePrefix?[{type:'text',text:request.cachePrefix,cache_control:{type:'ephemeral'}},
    {type:'text',text:request.system}]:request.system;
  let response;
  try {
    response=await fetchImpl(ENDPOINT,{method:'POST',signal,
      headers:{'content-type':'application/json','anthropic-version':'2023-06-01','x-api-key':config.apiKey},
      body:JSON.stringify({model:config.model,max_tokens:request.maxTokens,system,messages:[{role:'user',content}]})
    });
  }catch(error){throw Error(signal?.aborted?'provider_timeout':'provider_transport_failed');}
  if(!response.ok)throw Error(classifyProviderStatus(response.status));
  let raw;
  try{raw=await response.json();}catch{throw Error('provider_response_invalid');}
  if(!Array.isArray(raw?.content))throw Error('provider_response_invalid');
  const usage=normalizeProviderUsage(raw.usage);
  const text=raw.content.filter(x=>x?.type==='text'&&typeof x.text==='string').map(x=>x.text).join('');
  return {text,model:typeof raw.model==='string'?raw.model:config.model,stopReason:raw.stop_reason??null,usage};
}
// Provider-neutral capability: the application decides role, business acceptance and publishing.
export async function executeGeneration(input,{config,invoke=anthropicGenerate}={}) {
  const request=validateGenerationRequest(input);
  if(request.stream)throw Error('streaming_not_implemented');
  const selected=config||getProviderConfig();
  if(request.model&&request.model!==selected.model)throw Error('model_not_enabled');
  const reserve=reserveWorstCase(selected,request);
  let result;
  try {
    result=await invoke(request,selected,{signal:AbortSignal.timeout(60000)});
  }catch(error){
    const code=String(error?.message||'');
    throw Error(ERROR_CODES.has(code)?code:'provider_request_failed');
  }
  if(!result||typeof result.text!=='string'||Buffer.byteLength(result.text,'utf8')>120000||
    typeof result.stopReason!=='string')throw Error('provider_response_invalid');
  const usage=result.usage||{};
  const reported=uint(usage.inputTokens)&&uint(usage.outputTokens);
  const normalized={
    inputTokens:uint(usage.inputTokens)?usage.inputTokens:0,
    outputTokens:uint(usage.outputTokens)?usage.outputTokens:0,
    cacheReadTokens:uint(usage.cacheReadTokens)?usage.cacheReadTokens:0,
    cacheWriteTokens:uint(usage.cacheWriteTokens)?usage.cacheWriteTokens:0
  };
  const response={
    text:result.text,model:result.model||selected.model,stopReason:result.stopReason,
    usage:normalized,metering:reported?'provider_reported':'unavailable',
    estimatedCostUsd:estimateUsageUsd(selected,normalized),
    reservedEstimateUsd:reserve
  };
  // Preserve provider-reported usage when model refuses or token ceiling is hit.
  if(result.stopReason!=='end_turn')return {...response,error:result.stopReason==='max_tokens'?
    'generation_token_limit':'generation_incomplete'};
  if(!result.text.trim())return {...response,error:'provider_empty_output'};
  return response;
}
