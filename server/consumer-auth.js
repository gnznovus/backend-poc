import crypto from 'node:crypto';
import {captureCapabilityPath} from './capture-capability.js';

const SCOPES=new Set(['ai:execute','browser:inspect','source:capture','catalog:read','usage:read','jobs:legacy']);
const validId=id=>typeof id==='string'&&/^[a-z][a-z0-9_-]{2,63}$/.test(id);
function safeEqual(left,right) {
  if(typeof left!=='string'||typeof right!=='string')return false;
  const a=Buffer.from(left),b=Buffer.from(right);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
export function parseConsumerCredentials(raw,operatorKey) {
  let input;
  try{input=JSON.parse(raw||'[]');}catch{throw Error('invalid_consumer_configuration');}
  if(!Array.isArray(input)||input.length>20)throw Error('invalid_consumer_configuration');
  const ids=new Set(),keys=new Set();
  return input.map(row=>{
    if(!row||typeof row!=='object'||Array.isArray(row)||
      !validId(row.id)||typeof row.key!=='string'||row.key.length<24||row.key.length>256||
      row.key===operatorKey||ids.has(row.id)||keys.has(row.key)||
      !Array.isArray(row.scopes)||!row.scopes.length||
      !row.scopes.every(scope=>SCOPES.has(scope))||
      (row.scopes.includes('ai:execute') && !(typeof row.monthlyUsdLimit==='number' &&
        Number.isFinite(row.monthlyUsdLimit) && row.monthlyUsdLimit>0 && row.monthlyUsdLimit<=1000))||
      new Set(row.scopes).size!==row.scopes.length)throw Error('invalid_consumer_configuration');
    ids.add(row.id);keys.add(row.key);
    return {id:row.id,key:row.key,scopes:new Set(row.scopes),monthlyUsdLimit:row.monthlyUsdLimit??null};
  });
}
export function requiredConsumerScope(path,method) {
  if(path==='/api/jobs'&&method==='POST')return 'jobs:legacy';
  if(/^\/api\/jobs\/[0-9a-f-]{36}$/.test(path)&&method==='GET')return 'jobs:legacy';
  if(path==='/api/capabilities/ai/catalog'&&method==='GET')return 'catalog:read';
  if(path==='/api/capabilities/ai/settings'&&method==='GET')return 'catalog:read';
  if(path==='/api/capabilities/ai/usage'&&method==='GET')return 'usage:read';
  if(/^\/api\/capabilities\/ai\/requests\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(path)&&method==='GET')return 'ai:execute';
  if(path==='/api/capabilities/browser/inspect'&&method==='POST')return 'browser:inspect';
  if(path.startsWith('/api/capabilities/capture/')&&
     captureCapabilityPath(path.slice('/api/capabilities/capture'.length),method))return 'source:capture';
  if(path.startsWith('/api/capabilities/renderer/')){
    const route=path.slice('/api/capabilities/renderer'.length);
    const rendererRoutes=new Set(['/healthz','/render','/inspect','/compare','/crop',
      '/check-tabs','/check-scroll-strips','/check-disclosures','/check-image-strip',
      '/check-reveal-cards','/check-rooms','/check-compact-booking','/check-header',
      '/check-offer','/check-first-fold','/check-footer','/check-newsletter']);
    if(rendererRoutes.has(route)&&(route==='/healthz'?method==='GET':method==='POST'))
      return 'browser:inspect';
  }
  if(['/api/capabilities/ai/text','/api/capabilities/ai/generate',
    '/api/capabilities/ai/generate-stream'].includes(path)&&method==='POST')return 'ai:execute';
  return null;
}
export function authorizeConsumer(value,path,method,credentials) {
  const scope=requiredConsumerScope(path,method);
  if(!scope)return null;
  // Iterate every credential rather than leaking which consumer ID matched.
  let candidate=null;
  for(const row of credentials){
    if(safeEqual(value,row.key))candidate=row;
  }
  return candidate?.scopes.has(scope)?{id:candidate.id,scope,monthlyUsdLimit:candidate.monthlyUsdLimit}:null;
}
