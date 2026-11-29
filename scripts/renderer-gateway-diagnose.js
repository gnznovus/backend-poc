// Read-only, no-paid-inference probe of the complete backend consumer-auth
// -> renderer proxy -> loopback Protocol v2 health path.
// Runs an isolated ephemeral API listener, never the deployed public port.
// Uses ephemeral test credentials; this is NOT a probe of live Passenger auth.
import crypto from 'node:crypto';

const report=(key,value)=>console.log(key+': '+value);
let server;
try{
  // Plesk's npm command executor may not inherit the running app's
  // secrets. This disposable process must NEVER need or read production keys.
  const secret=crypto.randomBytes(32).toString('hex');
  const consumerKey=crypto.randomBytes(32).toString('hex');
  process.env.SYNDAMORPH_POC_API_KEY=secret;
  process.env.SYNDAMORPH_POC_CONSUMER_KEYS_JSON=JSON.stringify([
    {id:'renderer_probe',key:consumerKey,scopes:['browser:inspect']}
  ]);
  // index.js validates credentials at module evaluation time. Load it
  // only after supplying isolated credentials, never as a static import.
  const {createServer}=await import('../server/index.js');
  server=createServer();
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',()=>{server.removeListener('error',reject);resolve();});
  });
  const address=server.address();
  if(!address||typeof address==='string')throw Error('gateway_listener_unavailable');
  const response=await fetch('http://127.0.0.1:'+address.port+'/api/capabilities/renderer/healthz',{
    headers:{'x-consumer-key':consumerKey},redirect:'error',signal:AbortSignal.timeout(12000)
  });
  let data;
  try{data=await response.json();}catch{data=null;}
  const protocol=response.headers.get('x-syndamorph-inspection-protocol');
  const build=response.headers.get('x-syndamorph-renderer-build');
  const validBuild=/^[a-f0-9]{64}$/.test(build||'') && build===data?.build;
  const healthy=response.status===200 && protocol==='2' && data?.inspectionProtocol===2 && validBuild;
  report('Credential context','ephemeral isolated fixture (not live Plesk)');
  report('Consumer authorization',response.status===403?'FAIL':'accepted');
  report('Gateway HTTP',response.status);
  report('Renderer category',typeof data?.error==='string'?data.error:'none');
  report('Renderer protocol',protocol==='2'?'2':'invalid or missing');
  report('Renderer build',validBuild?'valid and matches health body':'invalid or missing');
  report('Protocol v2 health',healthy?'PASS':'FAIL');
  if(!healthy)process.exitCode=1;
}catch(e){
  const codes=['invalid_consumer_configuration','renderer_consumer_missing','gateway_listener_unavailable'];
  report('Gateway probe',codes.includes(e?.message)?e.message:'gateway_probe_failed');
  process.exitCode=1;
}finally{
  if(server)await new Promise(resolve=>server.close(resolve));
  // The probe owns an in-process private renderer listener, which is not
  // exported to other instances. Terminate this dedicated diagnostics process.
  process.exit(process.exitCode||0);
}
