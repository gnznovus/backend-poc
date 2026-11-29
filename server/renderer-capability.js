import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);
const PATHS=new Set([
  '/healthz','/render','/inspect','/compare','/crop',
  '/check-tabs','/check-scroll-strips','/check-disclosures',
  '/check-image-strip','/check-reveal-cards','/check-rooms',
  '/check-compact-booking','/check-header','/check-offer',
  '/check-first-fold','/check-footer','/check-newsletter'
]);
export const rendererCapabilityPath = (path,method) =>
  PATHS.has(path) && (path==='/healthz' ? method==='GET' : method==='POST');

const MAX_INPUT=8*1024*1024;
const MAX_OUTPUT=4*1024*1024;
const READ_TIMEOUT=90000;
let renderer=null;
let starting=null;
const STARTUP_PHASES=new Set(['library_paths','module_load','token_derivation','server_create','listener_bind','listener_address']);

class RendererStartupError extends Error {
  constructor(phase,cause) {
    super('renderer_startup_failed',{cause});
    this.phase=phase;
  }
}

function rendererStartupReason(error) {
  const phase=error instanceof RendererStartupError ? error.phase : null;
  const cause=phase ? error.cause : error;
  if (cause?.code === 'MODULE_NOT_FOUND' || cause?.code === 'ERR_MODULE_NOT_FOUND')
    return 'renderer_dependency_missing';
  if (phase === 'listener_bind') {
    if (cause?.code === 'EACCES' || cause?.code === 'EPERM') return 'renderer_bind_denied';
    if (cause?.code === 'EADDRNOTAVAIL' || cause?.code === 'EAFNOSUPPORT') return 'renderer_loopback_unavailable';
    if (typeof cause?.message === 'string' && cause.message.startsWith('http.Server.listen() was called more than once, which is not allowed because Phusion Passenger is in auto-install mode.'))
      return 'renderer_passenger_listener_conflict';
  }
  if (cause?.code === 'EMFILE' || cause?.code === 'ENFILE')
    return 'renderer_resource_limit';
  if(STARTUP_PHASES.has(phase))return 'renderer_'+phase+'_failed';
  return 'renderer_startup_failed';
}
function rendererUpstreamReason(error) {
  if (error?.name === 'TimeoutError') return 'renderer_upstream_timeout';
  if (error?.cause?.code === 'ECONNREFUSED') return 'renderer_loopback_refused';
  if (error?.cause?.code === 'EACCES' || error?.cause?.code === 'EPERM')
    return 'renderer_loopback_denied';
  return 'renderer_upstream_failed';
}
const privateNativeLibraries=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../.local-browser-libs');
function configurePrivateRendererLibraries(){
  if(!fs.existsSync(privateNativeLibraries))return;
  const paths=(process.env.LD_LIBRARY_PATH||'').split(':').filter(Boolean);
  if(!paths.includes(privateNativeLibraries))
    process.env.LD_LIBRARY_PATH=[privateNativeLibraries,...paths].join(':');
}

async function startRenderer(secret) {
  if(renderer)return renderer;
  if(starting)return starting;
  starting=(async()=>{
    // The original renderer remains a distinct authenticated, worker-isolated
    // service, but its listener is restricted to an ephemeral loopback port.
    // Categorize internal startup phases, not exception messages/paths.
    // Hosting wrappers (Passenger) may behave differently from npm-script
    // processes even though both run the same sources.
    let phase='library_paths';
    let server;
    try {
      configurePrivateRendererLibraries();
      phase='module_load';
      const {createRendererServer}=require('../renderer/server.js');
      phase='token_derivation';
      const token=crypto.createHmac('sha256',secret).update('syndamorph-renderer-internal-v2').digest('hex');
      phase='server_create';
      server=createRendererServer(undefined,token);
      phase='listener_bind';
      await new Promise((resolve,reject)=>{
        server.once('error',reject);
        try{
          server.listen(0,'127.0.0.1',()=>{
            server.removeListener('error',reject);
            resolve();
          });
        }catch(error){
          server.removeListener('error',reject);
          reject(error);
        }
      });
      phase='listener_address';
      const address=server.address();
      if(address?.address!=='127.0.0.1' || !Number.isInteger(address.port) || address.port<1)
        throw Error('renderer_bind_failed');
      renderer={server,origin:'http://127.0.0.1:'+address.port,token};
      server.once('close',()=>{renderer=null;});
      return renderer;
    }catch(error){
      if(server?.listening)server.close();
      throw new RendererStartupError(phase,error);
    }
  })();
  try{return await starting;}finally{starting=null;}
}
async function boundedBody(stream,limit) {
  const parts=[];let bytes=0;
  for await(const chunk of stream){
    bytes+=chunk.length;
    if(bytes>limit)throw Error('renderer_payload_limit');
    parts.push(chunk);
  }
  return Buffer.concat(parts,bytes);
}
const safeReply=(res,status,data)=>{
  if(res.headersSent||res.writableEnded)return;
  const body=Buffer.from(JSON.stringify(data));
  res.writeHead(status,{'content-type':'application/json; charset=utf-8',
    'cache-control':'no-store','x-content-type-options':'nosniff',
    'x-syndamorph-gateway':'renderer-proxy-v2',
    'content-length':body.length});
  res.end(body);
};

/** No browser-provided URLs/tokens reach the private renderer. */
export async function serveRendererCapability(req,res,route,{secret,fetchImpl=fetch,
    getRenderer=startRenderer}={}) {
  if(!rendererCapabilityPath(route,req.method))
    return safeReply(res,404,{error:'renderer_route_forbidden'});
  if(req.method==='POST' &&
     !(req.headers['content-type']||'').startsWith('application/json'))
    return safeReply(res,415,{error:'json_required'});
  let payload;
  try{payload=req.method==='POST'?await boundedBody(req,MAX_INPUT):undefined;}
  catch{return safeReply(res,413,{error:'renderer_payload_limit'});}
  let internal;
  try{internal=await getRenderer(secret);}
  catch(error){return safeReply(res,503,{error:rendererStartupReason(error)});}
  try {
    const upstream=await fetchImpl(internal.origin+route,{
      method:req.method,
      headers:{'x-syndamorph-renderer-token':internal.token,
        'accept':'application/json',...(payload?{'content-type':'application/json'}:{})},
      ...(payload?{body:payload}:{}),
      redirect:'error',signal:AbortSignal.timeout(READ_TIMEOUT)
    });
    const length=Number(upstream.headers.get('content-length'));
    if(Number.isFinite(length)&&length>MAX_OUTPUT)
      return safeReply(res,502,{error:'renderer_response_limit'});
    // Buffer bounded evidence to prevent emitting a successful but truncated
    // Protocol v2 envelope if the renderer stream fails mid-flight.
    const body=await boundedBody(upstream.body,MAX_OUTPUT);
    const headers={'content-type':'application/json; charset=utf-8',
      'cache-control':'no-store','x-content-type-options':'nosniff',
      'x-syndamorph-gateway':'renderer-proxy-v2',
      'content-length':body.length};
    for(const key of ['x-syndamorph-inspection-protocol','x-syndamorph-renderer-build','retry-after']){
      const value=upstream.headers.get(key);
      if(value!==null)headers[key]=value;
    }
    res.writeHead(upstream.status,headers);res.end(body);
  }catch(error){
    const code=error?.message==='renderer_payload_limit' ?
      'renderer_response_limit' : rendererUpstreamReason(error);
    safeReply(res,code==='renderer_response_limit'?502:503,{error:code});
  }
}
