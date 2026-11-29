import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.join(root, '.poc-private');
const defaultFile = path.join(directory, 'provider.enc.json');
const configFile = () => process.env.SYNDAMORPH_POC_CONFIG_FILE || defaultFile;
const endpoint = 'https://api.anthropic.com/v1/models';
// Synced with SyndaMorph experimental branch: plugin/includes/ai-models.php
// Published standard pricing snapshot verified 2026-11-24; provider /v1/models has no prices.
export const PRICING_REFERENCE = Object.freeze({
  'claude-fable-5-2':[8,40],
  'claude-haiku-5-5':[0.1,0.5],
  'claude-sonnet-5-5':[2,10],
  'claude-opus-5-5':[4,20],
  'claude-fable-5-1':[10,50],
  'claude-opus-5':[5,25],
  'claude-sonnet-5':[2,10],
  'claude-fable-5':[10,50],
  'claude-opus-4-8':[5,25],
  'claude-opus-4-7':[5,25],
  'claude-sonnet-4-6':[3,15],
  'claude-opus-4-6':[5,25],
  'claude-opus-4-5-20251101':[5,25],
  'claude-haiku-4-5-20251001':[1,5]
});
export function modelPricing(id){
  const rates=Object.hasOwn(PRICING_REFERENCE,id)?PRICING_REFERENCE[id]:null;
  if(!rates)return null;
  return {input:rates[0],output:rates[1],source:'https://platform.claude.com/docs/en/about-claude/pricing',
    verifiedAt:'2026-11-24',
    note:id==='claude-haiku-5-5'?'Standard rates apply only to prompts up to 100K tokens. Longer prompts have higher rates.':''};
}

const defaults = Object.freeze({provider:'anthropic', model:'', maxJobBudgetUsd:1, inputPricePerMillion:0, outputPricePerMillion:0, enabled:false});
const token = () => {
  const secret=process.env.SYNDAMORPH_POC_API_KEY || '';
  if(secret.length<24)throw Error('config_secret_missing');
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret), Buffer.from('syndamorph-poc-v1'), Buffer.from('provider-settings-aes-gcm'), 32));
};

function read() {
  try {
    const envelope=JSON.parse(fs.readFileSync(configFile(),'utf8'));
    if(envelope.version!==1)throw Error('config_unavailable');
    const decipher=crypto.createDecipheriv('aes-256-gcm',token(),Buffer.from(envelope.iv,'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag,'base64'));
    const clear=Buffer.concat([decipher.update(Buffer.from(envelope.data,'base64')),decipher.final()]);
    return JSON.parse(clear.toString('utf8'));
  } catch(e) {
    if(e?.code==='ENOENT')return {...defaults,apiKey:''};
    throw Error('config_unavailable');
  }
}
function write(data) {
  const target=configFile();
  const parent=path.dirname(target);
  fs.mkdirSync(parent,{recursive:true,mode:0o700});
  fs.chmodSync(parent,0o700);
  const iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',token(),iv);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()]);
  const envelope={version:1,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:ciphertext.toString('base64')};
  const tmp=path.join(parent,'.provider-'+crypto.randomUUID()+'.tmp');
  try {
    fs.writeFileSync(tmp,JSON.stringify(envelope),{encoding:'utf8',mode:0o600,flag:'wx'});
    fs.renameSync(tmp,target);
    fs.chmodSync(target,0o600);
  } finally {try{fs.unlinkSync(tmp);}catch{}}
}
const money=(value,max=100)=>typeof value==='number'&&Number.isFinite(value)&&value>0&&value<=max;
const modelId=value=>typeof value==='string' && /^[a-z0-9][a-z0-9._-]{2,127}$/i.test(value);

export function getProviderSummary(){
  const c=read();
  const pricing=modelPricing(c.model||'');
  return {provider:'anthropic',hasKey:!!c.apiKey,model:c.model||'',pricing,enabled:!!c.enabled,
    maxJobBudgetUsd:c.maxJobBudgetUsd,inputPricePerMillion:pricing?.input||0,
    outputPricePerMillion:pricing?.output||0,configured:!!(c.apiKey&&pricing&&money(c.maxJobBudgetUsd))};
}
export function getProviderConfig(){
  const c=read();
  if(!c.enabled)throw Error('paid_ai_disabled');
  const pricing=modelPricing(c.model);
  if(!pricing)throw Error('model_pricing_unavailable');
  c.inputPricePerMillion=pricing.input;
  c.outputPricePerMillion=pricing.output;
  if(!c.apiKey || !modelId(c.model) || !money(c.maxJobBudgetUsd) ||
     !money(c.inputPricePerMillion,1000)||!money(c.outputPricePerMillion,1000))
    throw Error('provider_not_configured');
  return {...c};
}
export function saveProviderSettings(input){
  if(!input || typeof input!=='object'||Array.isArray(input))throw Error('invalid_provider_settings');
  const c=read();
  const next={...c};
  let replacedCredential=false;
  if(Object.hasOwn(input,'apiKey')) {
    if(typeof input.apiKey!=='string'||input.apiKey.length>512)throw Error('invalid_provider_settings');
    if(input.apiKey) {
      if(input.apiKey.trim().length<16)throw Error('invalid_provider_settings');
      next.apiKey=input.apiKey.trim();
      replacedCredential=true;
      // Credential replacement requires a new explicit paid execution opt-in.
      next.enabled=false;
    }
  }
  if(Object.hasOwn(input,'model')) {
    if(input.model!==''&&!modelId(input.model))throw Error('invalid_provider_settings');
    if(input.model!==next.model)next.enabled=false;
    next.model=input.model;
  }
  if(Object.hasOwn(input,'inputPricePerMillion')||Object.hasOwn(input,'outputPricePerMillion'))
    throw Error('pricing_managed_by_server');
  if(Object.hasOwn(input,'maxJobBudgetUsd')){
    if(!money(input.maxJobBudgetUsd))throw Error('invalid_provider_settings');
    if(input.maxJobBudgetUsd!==next.maxJobBudgetUsd)next.enabled=false;
    next.maxJobBudgetUsd=input.maxJobBudgetUsd;
  }
  const pricing=modelPricing(next.model);
  next.inputPricePerMillion=pricing?.input||0;
  next.outputPricePerMillion=pricing?.output||0;
  if(!pricing)next.enabled=false;
  if(Object.hasOwn(input,'enabled')) {
    if(typeof input.enabled!=='boolean')throw Error('invalid_provider_settings');
    if(input.enabled && (!next.apiKey||!modelId(next.model)||!pricing||!money(next.maxJobBudgetUsd)||
      !money(next.inputPricePerMillion,1000)||!money(next.outputPricePerMillion,1000)))
      throw Error('provider_not_configured');
    next.enabled=input.enabled;
  }
  if(replacedCredential)next.enabled=false;
  write(next);
  return getProviderSummary();
}
export async function discoverProviderModels({fetchImpl=fetch}={}){
  const c=read();
  if(!c.apiKey)throw Error('provider_not_configured');
  const controller=AbortSignal.timeout(12000);
  let response;
  try{
    response=await fetchImpl(endpoint,{headers:{'anthropic-version':'2023-06-01','x-api-key':c.apiKey},signal:controller});
  }catch{throw Error('provider_request_failed');}
  if(!response.ok)throw Error(response.status===429?'provider_rate_limited':'provider_request_failed');
  let data;
  try{data=await response.json();}catch{throw Error('provider_response_invalid');}
  if(!Array.isArray(data?.data))throw Error('provider_response_invalid');
  return data.data.slice(0,100).filter(item=>modelId(item?.id)).map(item=>({
    id:item.id,label:typeof item.display_name==='string'?item.display_name.slice(0,160):item.id,
    pricing:modelPricing(item.id),
    maxOutputTokens:Number.isSafeInteger(item.max_tokens)&&item.max_tokens>0?item.max_tokens:null
  }));
}

/**
 * Consumer-safe provider capability snapshot. Provider credentials never leave the backend.
 * The model list is live provider metadata; pricing is a separately maintained reference.
 */
export async function getConsumerCatalog({discover=discoverProviderModels,summary=getProviderSummary}={}) {
  const config=summary();
  const models=await discover();
  return {
    provider:config.provider,
    selectedModel:config.model,
    enabled:config.enabled,
    configured:config.configured,
    maxJobBudgetUsd:config.maxJobBudgetUsd,
    models:models.map(model=>({
      id:model.id,
      name:model.label||model.id,
      pricing:model.pricing,
      maxOutputTokens:model.maxOutputTokens??null
    })),
    checkedAt:new Date().toISOString(),
    pagination:'first_page_only',
    pricingSource:'server_reference'
  };
}

// Conservative admission ceiling; cap output tokens at the model API boundary.
// This is an estimate, not provider-billed exact cost or an account spending limit.
export function estimateWorstCaseJobUsd(c, calls=4, maxInputTokens=32768, maxOutputTokens=2048){
  return calls*(maxInputTokens*c.inputPricePerMillion+maxOutputTokens*c.outputPricePerMillion)/1_000_000;
}
export function authorizeJobBudget(c) {
  const estimate=estimateWorstCaseJobUsd(c);
  if(!Number.isFinite(estimate) || estimate>c.maxJobBudgetUsd+1e-10)throw Error('job_budget_exceeded');
  return estimate;
}
export function estimateUsageUsd(c, usage) {
  // Match SyndaMorph's production collaboration cost formula. These are
  // estimates; billed provider charges and long-context rates can differ.
  return (((usage.inputTokens||0)+
    (usage.cacheReadTokens||0)*0.1+
    (usage.cacheWriteTokens||0)*1.25)*c.inputPricePerMillion+
    (usage.outputTokens||0)*c.outputPricePerMillion)/1_000_000;
}
