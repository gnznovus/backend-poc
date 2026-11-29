import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';

function App(){
 const [key,setKey]=useState(''),[providerKey,setProviderKey]=useState(''),[provider,setProvider]=useState({model:'',enabled:false,maxJobBudgetUsd:1,inputPricePerMillion:'',outputPricePerMillion:'',hasKey:false});
 const [models,setModels]=useState([]),[message,setMessage]=useState(''),[configBusy,setConfigBusy]=useState(false);
 const [title,setTitle]=useState('Hotel demo'),[brief,setBrief]=useState('A welcome page showcasing our rooms and amenities.');
 const [mode,setMode]=useState('mock'),[sourceHtml,setSourceHtml]=useState('<h1>Hotel demo</h1>\n<p>Welcome to our hotel and rooms.</p>');
 const [job,setJob]=useState(null),[error,setError]=useState(''),[working,setWorking]=useState(false),[probe,setProbe]=useState(null),[probing,setProbing]=useState(false);
 const request=async(url,options={})=>{
  const response=await fetch(url,{...options,headers:{'X-API-Key':key,...options.headers}});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'Request failed');
  return data;
 };
 const configAction=async action=>{
  setConfigBusy(true);setMessage('');
  try{
   if(action==='load'){setProvider(await request('/api/provider/config'));setMessage('Saved settings loaded. The secret is never returned.');}
   if(action==='models'){
    const r=await request('/api/provider/models');
    setModels(r.models);
    setProvider(prev=>{
     const match=r.models.find(item=>item.id===prev.model);
     return match?{...prev,pricing:match.pricing||null,
      inputPricePerMillion:match.pricing?.input??0,
      outputPricePerMillion:match.pricing?.output??0}:prev;
    });
    setMessage(r.models.length+' provider models found.');
   }
   if(action==='save'){
    const body={model:provider.model,enabled:provider.enabled,
     maxJobBudgetUsd:Number(provider.maxJobBudgetUsd)};
    if(providerKey)body.apiKey=providerKey;
    setProvider(await request('/api/provider/config',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}));
    setProviderKey('');setMessage('Configuration saved on the backend.');
   }
  }catch(e){setMessage('Error: '+e.message);}finally{setConfigBusy(false);}
 };
 const change=(field,value)=>setProvider(p=>({...p,[field]:value}));
 // Reconcile a persisted model ID with fresh catalog data without dropping the selection.
 const selectModel=id=>{
  const entry=models.find(item=>item.id===id);
  const pricing=entry?.pricing||null;
  setProvider(prev=>({...prev,model:id,pricing,
   inputPricePerMillion:pricing?.input??0,
   outputPricePerMillion:pricing?.output??0,
   enabled:false}));
 };
 const selectedModel=models.find(item=>item.id===provider.model);
 const resolvedPricing=selectedModel?.pricing||provider.pricing||null;
 const start=async()=>{
  setError('');setWorking(true);
  try{setJob(await request('/api/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(mode==='html'||mode==='ai'?{mode,title,sourceHtml}:{mode,title,brief})}));}
  catch(e){setError(e.message);}finally{setWorking(false);}
 };
 const refresh=async()=>{if(!job)return;try{setJob(await request('/api/jobs/'+job.id));setError('');}catch(e){setError(e.message);}};
 const runProbe=async()=>{setProbing(true);setProbe(null);try{setProbe(await request('/api/browser/probe',{method:'POST'}));}catch(e){setProbe({ok:false,reason:e.message});}finally{setProbing(false);}};
 return <main>
  <header><div><span className="tag">ARCHITECTURE PROOF · EXPERIMENTAL</span><h1>SyndaMorph Hub</h1><p>React + Node API. WordPress consumes the same backend.</p></div><div className="pill">Encrypted provider credentials</div></header>
  <div className="layout">
   <section><h2>Backend access</h2><label>POC API key (browser memory only)<input type="password" value={key} onChange={e=>setKey(e.target.value)} placeholder="Same key used in WordPress" autoComplete="off"/></label><p className="muted">This key authorizes changing provider settings. Use a private HTTPS dashboard.</p></section>
   <section><h2>AI provider configuration</h2><p>Anthropic · credentials remain on the backend.</p>
    <div className="button-row"><button className="secondary" disabled={!key||configBusy} onClick={()=>configAction('load')}>Load saved settings</button><button className="secondary" disabled={!key||configBusy||!provider.hasKey} onClick={()=>configAction('models')}>Refresh provider models</button></div>
    <label>Anthropic API key {provider.hasKey?'(saved)':'(not saved)'}<input type="password" autoComplete="new-password" value={providerKey} onChange={e=>setProviderKey(e.target.value)} placeholder={provider.hasKey?'Leave empty to retain saved key':'Paste a new key'}/></label>
    <label>Provider model<select value={provider.model} onChange={e=>selectModel(e.target.value)}><option value="">Choose a model</option>{provider.model&&!models.some(x=>x.id===provider.model)&&<option value={provider.model}>{provider.model} (saved)</option>}{models.map(x=><option key={x.id} value={x.id}>{x.label} · {x.id}{x.pricing?` (${x.pricing.input} in / ${x.pricing.output} out per 1M)`:' (pricing unavailable)'}</option>)}</select></label>
    <div className="provider-grid">
     <label>Input USD per 1M tokens<input readOnly value={resolvedPricing?.input??provider.inputPricePerMillion??0} aria-label="Automatically resolved input token pricing"/></label>
     <label>Output USD per 1M tokens<input readOnly value={resolvedPricing?.output??provider.outputPricePerMillion??0} aria-label="Automatically resolved output token pricing"/></label>
     <label>Max job budget (USD)<input type="number" min="0.000001" step="any" value={provider.maxJobBudgetUsd} onChange={e=>change('maxJobBudgetUsd',e.target.value)}/></label>
    </div>
    <p className="muted">Prices are automatically resolved from the maintained SyndaMorph reference (verified 2026-11-24), not from Anthropic model discovery. {resolvedPricing?.note||'Unknown-price models cannot be enabled for paid jobs.'}</p>
    <label className="toggle"><input type="checkbox" checked={!!provider.enabled} onChange={e=>change('enabled',e.target.checked)}/> Enable paid AI execution (explicit opt-in)</label>
    <button disabled={!key||configBusy} onClick={()=>configAction('save')}>Save provider settings</button>
    {message&&<p role="status" className={message.startsWith('Error:')?'error':'muted'}>{message}</p>}
   </section>
   <section><h2>New production job</h2><label>Workflow<select value={mode} onChange={e=>setMode(e.target.value)}><option value="mock">Mock team (baseline)</option><option value="html">Deterministic HTML → Gutenberg</option><option value="ai">Real AI team (experimental, paid)</option></select></label>
    <label>Page title<input maxLength={100} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    {(mode==='html'||mode==='ai')?<label>HTML source (plain h1–h6 and p tags only)<textarea rows={7} maxLength={12000} value={sourceHtml} onChange={e=>setSourceHtml(e.target.value)}/></label>:<label>Source brief<textarea rows={5} maxLength={1200} value={brief} onChange={e=>setBrief(e.target.value)}/></label>}
    <button disabled={!key||working} onClick={start}>{mode==='ai'?'Run real AI team':mode==='html'?'Convert HTML':'Run simulated team'}</button>{error&&<p className="error">{error}</p>}
   </section>
   <section><div className="section-head"><h2>Job inspector</h2><button className="secondary" disabled={!job} onClick={refresh}>Refresh</button></div>
    {!job?<p className="muted">Start a job to see progress.</p>:<><div className="status"><span>{job.status}</span><strong>{job.phase}</strong></div><code>{job.id}</code>{job.error&&<p className="error">Job failed: {job.error}</p>}<ol>{job.history?.map((x,i)=><li key={i}>{x.phase}</li>)}</ol>{job.usage&&<p>Provider usage events: {job.usage.length}</p>}{job.result&&<><p className="muted">{job.result.blockCount} Gutenberg blocks · {job.result.engine}</p><pre>{job.result.blockMarkup}</pre>{job.result.estimatedCostUsd!==undefined&&<p>Estimated model cost: USD {job.result.estimatedCostUsd.toFixed(6)}</p>}</>}</>}
   </section>
   <section><h2>Chromium capability probe</h2><p>Test mobile and desktop browser rendering, geometry and screenshots.</p><button disabled={!key||probing} onClick={runProbe}>{probing?'Testing Chromium…':'Run Chromium probe'}</button>{probe&&<pre>{JSON.stringify(probe,null,2)}</pre>}</section>
  </div><footer>Ephemeral jobs · experimental service · not production ready</footer>
 </main>;
}
createRoot(document.getElementById('root')).render(<App/>);
