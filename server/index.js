import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
import {JobStore} from './core.js';
import {runIsolatedBrowserProbe} from './browser-probe-runner.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const port = Number(process.env.PORT || 3105);
const host = process.env.HOST || '127.0.0.1';
const secret = process.env.SYNDAMORPH_POC_API_KEY || '';
if (secret.length < 24) {console.error('Set SYNDAMORPH_POC_API_KEY (minimum 24 characters).');process.exit(1);}
const store = new JobStore();
let probeRunning = false;
const send = (res, code, data) => {res.writeHead(code, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
const authorized = value => {
  if (typeof value !== 'string') return false;
  const actual=Buffer.from(value);const expected=Buffer.from(secret);
  return actual.length===expected.length && crypto.timingSafeEqual(actual,expected);
};
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'};

export function createServer() {
  return http.createServer(async (req,res) => {
    try {
      const url = new URL(req.url,'http://localhost');
      if (url.pathname==='/api/health' && req.method==='GET') return send(res,200,{ok:true,engine:'deterministic-mock',version:1});
      if (url.pathname.startsWith('/api/')) {
        if (!authorized(req.headers['x-api-key'])) return send(res,401,{error:'unauthorized'});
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
          let size=0; const parts=[];
          for await (const chunk of req) {size+=chunk.length;if(size>16384)return send(res,413,{error:'too_large'});parts.push(chunk);}
          let data;try {data=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{return send(res,400,{error:'invalid_json'});}
          try {const job=store.create(data);return send(res,202,{id:job.id,status:job.status,phase:job.phase});}
          catch{return send(res,400,{error:'invalid_job'});}
        }
        const match=url.pathname.match(/^\/api\/jobs\/([0-9a-f-]{36})$/);
        if (match && req.method==='GET') {const job=store.get(match[1]);return send(res,job?200:404,job||{error:'not_found'});}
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
    } catch {send(res,500,{error:'internal_error'});}
  });
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) createServer().listen(port,host,()=>console.log(`SyndaMorph POC listening at http://${host}:${port}`));
