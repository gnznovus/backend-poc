import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {Readable} from 'node:stream';
import {rendererCapabilityPath,serveRendererCapability} from './renderer-capability.js';
import {requiredConsumerScope} from './consumer-auth.js';

test('full renderer surface is a scoped capability, not an arbitrary proxy',()=>{
  const routes=['/healthz','/render','/inspect','/compare','/crop',
    '/check-tabs','/check-scroll-strips','/check-disclosures','/check-image-strip',
    '/check-reveal-cards','/check-rooms','/check-compact-booking',
    '/check-header','/check-offer','/check-first-fold','/check-footer','/check-newsletter'];
  for(const route of routes){
    const method=route==='/healthz'?'GET':'POST';
    assert.equal(rendererCapabilityPath(route,method),true);
    assert.equal(requiredConsumerScope('/api/capabilities/renderer'+route,method),'browser:inspect');
    assert.equal(rendererCapabilityPath(route,method==='GET'?'POST':'GET'),false);
  }
  assert.equal(rendererCapabilityPath('/../../../admin','POST'),false);
  assert.equal(requiredConsumerScope('/api/capabilities/renderer/unknown','POST'),null);
});
test('loopback proxy preserves Protocol v2 headers, evidence and status',async()=>{
  let originalUrl=null,originalAuth=null,requestBytes=null;
  const req=Readable.from([Buffer.from('{"html":"<h1>safe</h1>","viewports":[375]}')]);
  req.method='POST';req.headers={'content-type':'application/json'};
  const chunks=[];const res={
    headersSent:false,writableEnded:false,
    writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},
    end(body){this.body=body;this.writableEnded=true;chunks.push(body);}
  };
  const hash=crypto.randomBytes(32).toString('hex');
  await serveRendererCapability(req,res,'/inspect',{
    secret:hash,
    getRenderer:async()=>({origin:'http://127.0.0.1:34567',token:'server-owned-fixture'}),
    fetchImpl:async(url,args)=>{
      originalUrl=url;
      originalAuth=args.headers['x-syndamorph-renderer-token'];
      requestBytes=Buffer.from(args.body).toString('utf8');
      return new Response(JSON.stringify({evidence:[{width:375,marker:'fixture'}]}),{
        status:200,headers:{'x-syndamorph-inspection-protocol':'2',
          'x-syndamorph-renderer-build':'a'.repeat(64),'content-type':'application/json'}
      });
    }
  });
  assert.equal(res.status,200);
  assert.equal(originalUrl,'http://127.0.0.1:34567/inspect');
  assert.equal(originalAuth,'server-owned-fixture');
  assert.match(requestBytes,/safe/);
  assert.equal(res.headers['x-syndamorph-gateway'],'renderer-proxy-v2');
  assert.equal(res.headers['x-syndamorph-inspection-protocol'],'2');
  assert.equal(res.headers['x-syndamorph-renderer-build'],'a'.repeat(64));
  assert.equal(JSON.parse(Buffer.from(res.body).toString()).evidence[0].width,375);
});
test('private renderer cannot be used for arbitrary outbound URLs',async()=>{
  const req=Readable.from([]);req.method='POST';req.headers={'content-type':'application/json'};
  let called=false;
  const res={headersSent:false,writableEnded:false,writeHead(status){this.status=status;this.headersSent=true;},
    end(){this.writableEnded=true;}};
  await serveRendererCapability(req,res,'/http://evil.test',{
    secret:'ignored',getRenderer:async()=>{called=true;throw Error('unexpected');}
  });
  assert.equal(res.status,404);assert.equal(called,false);
});

test('startup failures expose bounded category only and never disclose host paths',async()=>{
  const req=Readable.from([]);req.method='GET';req.headers={};
  const res={headersSent:false,writableEnded:false,writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},
    end(body){this.body=body;this.writableEnded=true;}};
  await serveRendererCapability(req,res,'/healthz',{
    secret:'fixture',
    getRenderer:async()=>{const error=Error('/private/plesk/node_modules/playwright');error.code='MODULE_NOT_FOUND';throw error;}
  });
  assert.equal(res.status,503);
  assert.equal(res.headers['x-syndamorph-gateway'],'renderer-proxy-v2');
  assert.deepEqual(JSON.parse(res.body),{error:'renderer_dependency_missing'});
  assert.equal(String(res.body).includes('/private/'),false);
});
test('loopback errors are classified without returning connection details',async()=>{
  const req=Readable.from([]);req.method='GET';req.headers={};
  const res={headersSent:false,writableEnded:false,writeHead(status,headers){this.status=status;this.headersSent=true;},
    end(body){this.body=body;this.writableEnded=true;}};
  await serveRendererCapability(req,res,'/healthz',{
    secret:'fixture',getRenderer:async()=>({origin:'http://127.0.0.1:12345',token:'fixture'}),
    fetchImpl:async()=>{throw Object.assign(new Error('internal private port'),{
      cause:Object.assign(Error('connection refused'),{code:'ECONNREFUSED'})
    });}
  });
  assert.equal(res.status,503);
  assert.deepEqual(JSON.parse(res.body),{error:'renderer_loopback_refused'});
});
