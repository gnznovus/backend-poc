import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
import {JobStore} from './core.js';
import {executeInference} from './capability-ai.js';
import {executeGeneration} from './capability-generate.js';
import {streamGeneration} from './capability-stream.js';
import {appendUsageRecord,readUsageSummary} from './usage-ledger.js';
import {parseConsumerCredentials,authorizeConsumer} from './consumer-auth.js';
import {claimPaidRequest} from './request-claims.js';
import {saveStreamOutcome,readStreamOutcome,expireStreamResults} from './stream-receipts.js';
import {admitConsumerInference} from './consumer-admission.js';
import {runBrowserCapability} from './capability-browser-runner.js';
import {getProviderSummary, saveProviderSettings, discoverProviderModels, getConsumerCatalog} from './provider-settings.js';
import {runIsolatedBrowserProbe} from './browser-probe-runner.js';
import {serveRendererCapability,rendererCapabilityPath} from './renderer-capability.js';
import {captureCapability,captureConfiguration} from './capture-capability.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const port = Number(process.env.PORT || 3105);
const host = process.env.HOST || '127.0.0.1';
const secret = process.env.SYNDAMORPH_POC_API_KEY || '';
if (secret.length < 24) {console.error('Set SYNDAMORPH_POC_API_KEY (minimum 24 characters).');process.exit(1);}
const store = new JobStore();
const consumers = parseConsumerCredentials(process.env.SYNDAMORPH_POC_CONSUMER_KEYS_JSON,secret);
const capture = captureConfiguration();
let probeRunning = false;
let inferenceRunning = false;
let generationRunning = false;
let capabilityBrowserRunning = false;
const send = (res, code, data) => {res.writeHead(code, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
const authorized = value => {
  if (typeof value !== 'string') return false;
  const actual=Buffer.from(value);const expected=Buffer.from(secret);
  return actual.length===expected.length && crypto.timingSafeEqual(actual,expected);
};
async function readJson(req,max=4096) {
  if(!(req.headers['content-type']||'').startsWith('application/json'))throw Error('json_required');
  let size=0;const parts=[];
  for await (const chunk of req) {
    size+=chunk.length;
    if(size>max)throw Error('too_large');
    parts.push(chunk);
  }
  try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}
  catch{throw Error('invalid_json');}
}
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'};

export function createServer({
  generate=executeGeneration,
  stream=streamGeneration,
  infer=executeInference,
  rendererProxy=serveRendererCapability,
  captureProxy=captureCapability
}={}) {
  const cleanup=setInterval(expireStreamResults,60000).unref();
  const server=http.createServer(async (req,res) => {
    try {
      const url = new URL(req.url,'http://localhost');
      if (url.pathname==='/api/health' && req.method==='GET') return send(res,200,{ok:true,engine:'deterministic-mock',version:1});
      if (url.pathname.startsWith('/api/')) {
        const capability=url.pathname.startsWith('/api/capabilities/');
        const legacyJobs=url.pathname==='/api/jobs'||/^\/api\/jobs\/[0-9a-f-]{36}$/.test(url.pathname);
        const consumer=capability||legacyJobs
          ? authorizeConsumer(req.headers['x-consumer-key'],url.pathname,req.method,consumers)
          : null;
        const operator=authorized(req.headers['x-api-key']);
        if(capability && !consumer) return send(res,403,{error:'capability_forbidden'});
        if(legacyJobs && !operator && !consumer) return send(res,403,{error:'job_forbidden'});
        if(!capability && !legacyJobs && !operator) return send(res,401,{error:'unauthorized'});
        if (url.pathname==='/api/provider/config' && req.method==='GET') {
          try{return send(res,200,getProviderSummary());}
          catch{return send(res,503,{error:'config_unavailable'});}
        }
        if (url.pathname==='/api/provider/config' && req.method==='PUT') {
          try{return send(res,200,saveProviderSettings(await readJson(req,4096)));}
          catch(e) {
            const error=['invalid_provider_settings','pricing_managed_by_server','provider_not_configured','json_required','too_large','invalid_json'].includes(e.message)?e.message:'config_unavailable';
            return send(res,error==='config_unavailable'?503:400,{error});
          }
        }
        if (url.pathname==='/api/capabilities/ai/settings' && req.method==='GET') {
          try {
            const summary=getProviderSummary();
            return send(res,200,{provider:summary.provider,selectedModel:summary.model,
              enabled:summary.enabled,configured:summary.configured,hasProviderCredential:summary.hasKey,
              maxJobBudgetUsd:summary.maxJobBudgetUsd,pricing:summary.pricing,
              pricingSource:'server_reference'});
          }catch{return send(res,503,{error:'config_unavailable'});}
        }
        if (url.pathname==='/api/capabilities/ai/catalog' && req.method==='GET') {
          try{return send(res,200,await getConsumerCatalog());}
          catch(e){
            const error=['provider_not_configured','provider_rate_limited',
              'provider_request_failed','provider_response_invalid'].includes(e.message)
              ? e.message:'config_unavailable';
            return send(res,error==='provider_rate_limited'?429:503,{error});
          }
        }
        if (url.pathname==='/api/provider/models' && req.method==='GET') {
          try{return send(res,200,{models:await discoverProviderModels()});}
          catch(e){
            const error=['provider_not_configured','provider_rate_limited','provider_request_failed','provider_response_invalid'].includes(e.message)?e.message:'config_unavailable';
            return send(res,error==='provider_rate_limited'?429:503,{error});
          }
        }
        if (url.pathname==='/api/capabilities/ai/usage' && req.method==='GET') {
          try{return send(res,200,readUsageSummary({consumerId:consumer.id}));}
          catch{return send(res,503,{error:'usage_logging_unavailable'});}
        }
        if (url.pathname.startsWith('/api/capabilities/ai/requests/') && req.method==='GET') {
          const id=url.pathname.split('/').at(-1);
          try{
            const receipt=readStreamOutcome({consumer:consumer.id,id,secret});
            return receipt?send(res,200,receipt):send(res,404,{error:'request_status_unavailable'});
          }catch{return send(res,503,{error:'request_status_unavailable'});}
        }
        const claimInference = (operation,input) => {
          try {
            claimPaidRequest({consumerId:consumer.id,requestId:req.headers['x-request-id'],operation});
            admitConsumerInference({consumer,requestId:req.headers['x-request-id'],operation,input});
            return null;
          } catch(e){
            const allowed=['invalid_request_identity','request_already_claimed','request_claim_unavailable',
              'invalid_inference_request','invalid_generation_request','model_not_enabled',
              'job_budget_exceeded','consumer_quota_exceeded','quota_lock_unavailable',
              'quota_storage_unavailable','invalid_quota_reservation','request_already_reserved',
              'paid_ai_disabled','provider_not_configured','model_pricing_unavailable','config_unavailable'];
            const error=allowed.includes(e.message)?e.message:'request_claim_unavailable';
            const status=error==='request_already_claimed'||error==='request_already_reserved'?409:
              error==='consumer_quota_exceeded'?429:
              ['invalid_request_identity','invalid_inference_request','invalid_generation_request',
                'model_not_enabled','job_budget_exceeded'].includes(error)?400:503;
            return {status,error};
          }
        };
        if (url.pathname==='/api/capabilities/ai/generate-stream' && req.method==='POST') {
          if (generationRunning) return send(res,429,{error:'generation_busy'});
          let input;
          try{input=await readJson(req,9000000);}
          catch(e){return send(res,e.message==='too_large'?413:e.message==='json_required'?415:400,{error:e.message});}
          if (generationRunning) return send(res,429,{error:'generation_busy'});
          const id=req.headers['x-request-id'];
          const receipt={consumer:consumer.id,id,secret};
          const identityError=claimInference('ai.generate-stream',input);
          if(identityError){
            if(!['request_already_claimed','request_already_reserved','request_claim_unavailable'].includes(identityError.error)){
              try{saveStreamOutcome({...receipt,state:'not_dispatched'});}catch{}
            }
            return send(res,identityError.status,{error:identityError.error});
          }
          generationRunning=true;
          let started=false, completed=false;
          try {
            for await(const event of stream(input)){
              if(event.type==='final'){
                appendUsageRecord({operation:'ai.generate-stream',result:event.result,consumerId:consumer.id,requestId:id});
                saveStreamOutcome({...receipt,state:'completed',result:event.result,retain:req.headers['x-syndamorph-reconcile']==='1'});
                completed=true;
              }
              if(res.destroyed||res.writableEnded)continue;
              if(!started){
                res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8',
                  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Accel-Buffering':'no'});
                started=true;
              }
              res.write('data: '+JSON.stringify(event)+'\n\n');
            }
            if(!completed)throw Error('provider_incomplete');
            if(!res.destroyed&&!res.writableEnded)res.end();
            return;
          }catch(e){
            const observedUsage={};
            for(const key of ['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens']){
              const value=e.observedUsage?.[key];
              if(Number.isSafeInteger(value)&&value>=0)observedUsage[key]=value;
            }
            const usage=Object.keys(observedUsage).length?observedUsage:undefined;
            if(!completed){try{saveStreamOutcome({...receipt,state:'interrupted',observedUsage:usage});}catch{}}
            const allowed=new Set(['invalid_generation_request','model_not_enabled','job_budget_exceeded',
              'paid_ai_disabled','provider_not_configured','model_pricing_unavailable','config_unavailable',
              'provider_rate_limited','provider_timeout','provider_transport_failed',
              'provider_invalid_request','provider_authentication_failed','provider_billing_required',
              'provider_permission_denied','provider_model_not_found','provider_unavailable',
              'provider_request_failed','provider_response_invalid','provider_incomplete','usage_logging_unavailable']);
            const error=allowed.has(e.message)?e.message:'provider_request_failed';
            if(res.destroyed||res.writableEnded)return;
            if(started){res.write('data: '+JSON.stringify({type:'error',error,usage})+'\n\n');res.end();}
            else return send(res,error==='provider_rate_limited'?429:
              ['invalid_generation_request','model_not_enabled','job_budget_exceeded'].includes(error)?400:503,{error,usage});
          }finally{generationRunning=false;}
        }
        if (url.pathname==='/api/capabilities/ai/generate' && req.method==='POST') {
          if (generationRunning) return send(res,429,{error:'generation_busy'});
          let input;
          try{input=await readJson(req,9000000);}
          catch(e){return send(res,e.message==='too_large'?413:e.message==='json_required'?415:400,{error:e.message});}
          const identityError=claimInference('ai.generate',input);
          if(identityError)return send(res,identityError.status,{error:identityError.error});
          generationRunning=true;
          try {
            const result=await generate(input);
            appendUsageRecord({operation:'ai.generate',result,consumerId:consumer.id});
            return send(res,200,result);
          }catch(e){
            const error=['invalid_generation_request','model_not_enabled','streaming_not_implemented',
              'job_budget_exceeded','paid_ai_disabled','provider_not_configured','model_pricing_unavailable',
              'config_unavailable','provider_rate_limited','provider_timeout',
              'provider_transport_failed','provider_invalid_request','provider_authentication_failed',
              'provider_billing_required','provider_permission_denied','provider_model_not_found',
              'provider_unavailable','provider_request_failed','provider_response_invalid',
              'usage_logging_unavailable'].includes(e.message)
              ? e.message : 'provider_request_failed';
            return send(res,error==='generation_busy'||error==='provider_rate_limited'?429:
              ['invalid_generation_request','model_not_enabled','streaming_not_implemented','job_budget_exceeded'].includes(error)?400:503,{error});
          }finally{generationRunning=false;}
        }
        if (url.pathname==='/api/capabilities/ai/text' && req.method==='POST') {
          if (inferenceRunning) return send(res,429,{error:'inference_busy'});
          let input;
          try{input=await readJson(req,20000);}
          catch(e){return send(res,e.message==='too_large'?413:e.message==='json_required'?415:400,{error:e.message});}
          const identityError=claimInference('ai.text',input);
          if(identityError)return send(res,identityError.status,{error:identityError.error});
          inferenceRunning=true;
          try{
            const result=await infer(input);
            appendUsageRecord({operation:'ai.text',result,consumerId:consumer.id});
            return send(res,200,result);
          }
          catch(e){
            const allowed=new Set(['invalid_inference_request','paid_ai_disabled','provider_not_configured',
              'model_pricing_unavailable','job_budget_exceeded','config_unavailable','provider_invalid_request',
              'provider_authentication_failed','provider_billing_required','provider_permission_denied',
              'provider_model_not_found','provider_timeout','provider_unavailable',
              'provider_transport_failed','provider_rate_limited','provider_request_failed',
              'provider_response_invalid','provider_output_truncated','provider_empty_output',
              'usage_logging_unavailable']);
            const error=allowed.has(e.message)?e.message:'provider_request_failed';
            return send(res,error==='inference_busy'||error==='provider_rate_limited'?429:
              error==='invalid_inference_request'?400:503,{error});
          } finally {inferenceRunning=false;}
        }
        // Original SyndaMorph renderer v2: full screenshot/DOM/a11y contract.
        // Authorization is checked above before any private renderer work.
        if (url.pathname.startsWith('/api/capabilities/renderer/')) {
          const rendererRoute=url.pathname.slice('/api/capabilities/renderer'.length);
          if(!rendererCapabilityPath(rendererRoute,req.method))
            return send(res,404,{error:'renderer_route_forbidden'});
          return await rendererProxy(req,res,rendererRoute,{secret});
        }
        if (url.pathname.startsWith('/api/capabilities/capture/')) {
          if (!capture) return send(res,503,{error:'capture_not_configured'});
          // One configured owner per worker/archive volume. Other tool consumers
          // cannot replay an archive even if they learn its content hash.
          if (consumer.id !== capture.owner) return send(res,403,{error:'capability_forbidden'});
          let input;
          if (req.method === 'POST') {
            try { input=await readJson(req,8192); }
            catch(e){return send(res,e.message==='too_large'?413:e.message==='json_required'?415:400,{error:e.message});}
          }
          const result=await captureProxy(url.pathname.slice('/api/capabilities/capture'.length),req.method,input,capture);
          if (!result.body) return send(res,result.status,result.data);
          res.writeHead(result.status,{'Content-Type':'application/json; charset=utf-8',
            'Content-Length':result.body.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
          return res.end(result.body);
        }
        if (url.pathname==='/api/capabilities/browser/inspect' && req.method==='POST') {
          if (capabilityBrowserRunning) return send(res,429,{error:'browser_busy'});
          let input;
          try{input=await readJson(req,20000);}
          catch(e){return send(res,e.message==='too_large'?413:e.message==='json_required'?415:400,{error:e.message});}
          capabilityBrowserRunning=true;
          try {
            const result=await runBrowserCapability(input);
            return send(res,result.ok?200:result.error==='invalid_browser_request'?400:503,result);
          } catch {return send(res,400,{error:'invalid_browser_request'});}
          finally {capabilityBrowserRunning=false;}
        }
        if (url.pathname==='/api/browser/probe' && req.method==='POST') {
          if (probeRunning) return send(res,429,{error:'probe_busy'});
          probeRunning = true;
          try {
            const result = await runIsolatedBrowserProbe();
            return send(res,result.ok?200:503,result);
          } finally {probeRunning = false;}
        }
        if (url.pathname==='/api/jobs' && req.method==='POST') {
          if (!(req.headers['content-type']||'').startsWith('application/json')) return send(res,415,{error:'json_required'});
          let data;
          try{data=await readJson(req,16384);}
          catch(e){return send(res,e.message==='too_large'?413:e.message==='json_required'?415:400,{error:e.message});}
          // Consumer inference must enter the scoped, quota-reserved capability routes.
          if (!operator && data?.mode==='ai') return send(res,403,{error:'capability_forbidden'});
          try {const job=store.create(data,operator?null:consumer.id);return send(res,202,{id:job.id,status:job.status,phase:job.phase});}
          catch(e){
            const allowed=['invalid_job','invalid_source_html','unsupported_html','empty_block','ai_busy','paid_ai_disabled','provider_not_configured','job_budget_exceeded','config_unavailable'];
            const error=allowed.includes(e.message)?e.message:'invalid_job';
            return send(res,error==='ai_busy'?429:error==='config_unavailable'?503:400,{error});
          }
        }
        const match=url.pathname.match(/^\/api\/jobs\/([0-9a-f-]{36})$/);
        if (match && req.method==='GET') {const job=store.get(match[1],operator?null:consumer.id);return send(res,job?200:404,job||{error:'not_found'});}
        return send(res,404,{error:'not_found'});
      }
      if(req.method!=='GET'&&req.method!=='HEAD') return send(res,405,{error:'method_not_allowed'});
      const rel=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const requested=path.resolve(dist,rel);
      if (!requested.startsWith(dist+path.sep) && requested!==path.join(dist,'index.html')) return send(res,403,{error:'forbidden'});
      const target=fs.existsSync(requested)&&fs.statSync(requested).isFile()?requested:path.join(dist,'index.html');
      if(!fs.existsSync(target))return send(res,503,{error:'build_required',hint:'npm run build'});
      res.writeHead(200,{'Content-Type':mime[path.extname(target)]||'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
      if(req.method==='HEAD')return res.end();fs.createReadStream(target).pipe(res);
    } catch {
      if(res.destroyed||res.writableEnded)return;
      if(res.headersSent)res.end();
      else send(res,500,{error:'internal_error'});
    }
  });
  server.once('close',()=>clearInterval(cleanup));
  return server;
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) createServer().listen(port,host,()=>console.log(`SyndaMorph POC listening at http://${host}:${port}`));
