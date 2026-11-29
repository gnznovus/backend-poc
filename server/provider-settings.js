import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.join(root, '.poc-private');
const defaultFile = path.join(directory, 'provider.enc.json');
const configFile = () => process.env.SYNDAMORPH_POC_CONFIG_FILE || defaultFile;
const endpoint = 'https://api.anthropic.com/v1/models';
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
  return {provider:'anthropic',hasKey:!!c.apiKey,model:c.model||'',enabled:!!c.enabled,
    maxJobBudgetUsd:c.maxJobBudgetUsd,inputPricePerMillion:c.inputPricePerMillion,
    outputPricePerMillion:c.outputPricePerMillion,configured:!!(c.apiKey&&c.model&&c.inputPricePerMillion&&c.outputPricePerMillion)};
}
export function getProviderConfig(){
  const c=read();
  if(!c.enabled)throw Error('paid_ai_disabled');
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
  for(const [key,max] of [['maxJobBudgetUsd',100],['inputPricePerMillion',1000],['outputPricePerMillion',1000]]) {
    if(Object.hasOwn(input,key)){
      if(!money(input[key],max))throw Error('invalid_provider_settings');
      if(input[key]!==next[key])next.enabled=false;
      next[key]=input[key];
    }
  }
  if(Object.hasOwn(input,'enabled')) {
    if(typeof input.enabled!=='boolean')throw Error('invalid_provider_settings');
    if(input.enabled && (!next.apiKey||!modelId(next.model)||!money(next.maxJobBudgetUsd)||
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
    id:item.id,label:typeof item.display_name==='string'?item.display_name.slice(0,160):item.id
  }));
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
  return ((usage.inputTokens||0)*c.inputPricePerMillion+
    (usage.outputTokens||0)*c.outputPricePerMillion)/1_000_000;
}
