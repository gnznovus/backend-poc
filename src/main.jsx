import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';

function App(){
 const [key,setKey]=useState('');const [title,setTitle]=useState('Hotel demo');const [brief,setBrief]=useState('A welcome page showcasing our rooms and amenities.');
 const [job,setJob]=useState(null);const [error,setError]=useState('');const [working,setWorking]=useState(false);
 const request=async (url,options={})=>{const res=await fetch(url,{...options,headers:{'X-API-Key':key,...options.headers}});const data=await res.json();if(!res.ok)throw new Error(data.error||'Request failed');return data;};
 const start=async()=>{setError('');setWorking(true);try{const created=await request('/api/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title,brief})});setJob(created);}catch(e){setError(e.message);}finally{setWorking(false);}};
 const refresh=async()=>{if(!job)return;try{setJob(await request(`/api/jobs/${job.id}`));setError('');}catch(e){setError(e.message);}};
 return <main><header><div><span className="tag">ARCHITECTURE PROOF · MOCK AI</span><h1>SyndaMorph Hub</h1><p>React control panel + Node API. WordPress consumes the same API.</p></div><div className="pill">No model keys required</div></header><div className="layout"><section><h2>New production job</h2><label>API key (memory only)<input type="password" value={key} onChange={e=>setKey(e.target.value)} placeholder="Same key used in WordPress configuration" autoComplete="off"/></label><label>Page title<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={100}/></label><label>Source brief<textarea value={brief} onChange={e=>setBrief(e.target.value)} rows={5} maxLength={1200}/></label><button onClick={start} disabled={working||!key}>Run simulated team</button></section><section><div className="section-head"><h2>Job inspector</h2><button className="secondary" onClick={refresh} disabled={!job}>Refresh</button></div>{error&&<p className="error">{error}</p>}{!job?<p className="muted">Start a job to see its progress.</p>:<><div className="status"><span>{job.status}</span><strong>{job.phase}</strong></div><code>{job.id}</code><ol>{job.history?.map((entry,i)=><li key={i}>{entry.phase}</li>)}</ol>{job.result&&<><p className="muted">Generated Gutenberg core blocks · {job.result.blockCount} blocks</p><pre>{job.result.blockMarkup}</pre></>}</>}</section></div><footer>Ephemeral jobs · deterministic generation · not a production service</footer></main>;
}

createRoot(document.getElementById('root')).render(<App/>);
