// Batch rootless Chromium ELF dependency installer (diagnostic only).
// Uses ldd against the trusted Playwright browser binary; never installs OS packages.
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,readdir,realpath,copyFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const local=path.join(root,'.local-browser-libs');
const maxPackages=30;
const maxRounds=6;
const packages={
  'libatk-1.0.so.0':['libatk1.0-0t64','libatk1.0-0'],
  'libatk-bridge-2.0.so.0':['libatk-bridge2.0-0t64','libatk-bridge2.0-0'],
  'libatspi.so.0':['libatspi2.0-0t64','libatspi2.0-0'],
  'libXcomposite.so.1':['libxcomposite1'],
  'libXdamage.so.1':['libxdamage1'],
  'libXfixes.so.3':['libxfixes3'],
  'libXrandr.so.2':['libxrandr2'],
  'libXext.so.6':['libxext6'],
  'libX11.so.6':['libx11-6'],
  'libX11-xcb.so.1':['libx11-xcb1'],
  'libxcb.so.1':['libxcb1'],
  'libxkbcommon.so.0':['libxkbcommon0'],
  'libXrender.so.1':['libxrender1'],
  'libXcursor.so.1':['libxcursor1'],
  'libXi.so.6':['libxi6'],
  'libXtst.so.6':['libxtst6'],
  'libgbm.so.1':['libgbm1'],
  'libdrm.so.2':['libdrm2'],
  'libnss3.so':['libnss3'],
  'libnssutil3.so':['libnss3'],
  'libsmime3.so':['libnss3'],
  'libnspr4.so':['libnspr4'],
  'libplc4.so':['libnspr4'],
  'libplds4.so':['libnspr4'],
  'libcups.so.2':['libcups2t64','libcups2'],
  'libavahi-common.so.3':['libavahi-common3'],
  'libavahi-client.so.3':['libavahi-client3'],
  'libdbus-1.so.3':['libdbus-1-3'],
  'libpango-1.0.so.0':['libpango-1.0-0'],
  'libpangocairo-1.0.so.0':['libpangocairo-1.0-0'],
  'libpangoft2-1.0.so.0':['libpangoft2-1.0-0'],
  'libcairo.so.2':['libcairo2'],
  'libcairo-gobject.so.2':['libcairo-gobject2'],
  'libasound.so.2':['libasound2t64','libasound2'],
  'libglib-2.0.so.0':['libglib2.0-0t64','libglib2.0-0'],
  'libgobject-2.0.so.0':['libglib2.0-0t64','libglib2.0-0'],
  'libgio-2.0.so.0':['libglib2.0-0t64','libglib2.0-0'],
  'libfontconfig.so.1':['libfontconfig1'],
  'libfreetype.so.6':['libfreetype6'],
  'libharfbuzz.so.0':['libharfbuzz0b'],
  'libexpat.so.1':['libexpat1'],
  'libuuid.so.1':['libuuid1'],
  'libz.so.1':['zlib1g'],
  'libxshmfence.so.1':['libxshmfence1'],
  'libwayland-client.so.0':['libwayland-client0'],
  'libwayland-server.so.0':['libwayland-server0'],
  'libwayland-cursor.so.0':['libwayland-cursor0'],
  'libx11.so.6':['libx11-6']
};
const exec=(bin,args,opts={})=>spawnSync(bin,args,{encoding:'utf8',timeout:90000,maxBuffer:1024*1024,...opts});
function check(result,context){if(result.error||result.status!==0)throw Error(context+': '+(result.stderr||result.stdout||result.error?.message||'unknown').slice(-800));return result.stdout;}
async function collect(dir,results=[]) {
  for(const entry of await readdir(dir,{withFileTypes:true})){
    const full=path.join(dir,entry.name);
    if(entry.isDirectory())await collect(full,results);
    else if(entry.name.includes('.so'))results.push(full);
  }
  return results;
}
function missingLibraries(browser) {
  const env={...process.env,LD_LIBRARY_PATH:[local,process.env.LD_LIBRARY_PATH].filter(Boolean).join(':')};
  const result=exec('ldd',[browser],{env});
  if(result.error||result.status!==0)throw Error('ldd unavailable or failed: '+(result.stderr||result.stdout||'').slice(-500));
  return [...new Set([...result.stdout.matchAll(/^\s*(\S+\.so(?:\.\d+)*)\s+=>\s+not found\s*$/gm)].map(m=>m[1]))];
}
async function run(){
  if(process.platform!=='linux'||process.arch!=='x64')throw Error('Only Linux x64 is supported.');
  const osRelease=await readFile('/etc/os-release','utf8');
  if(!/^ID=(?:ubuntu|debian)$/m.test(osRelease))throw Error('Requires Debian or Ubuntu package metadata; no packages downloaded.');
  for(const program of ['ldd','apt-get','apt-cache','dpkg-deb']){
    check(exec('which',[program]),'Missing '+program);
  }
  // A renderer-specific install must inspect the renderer's own pinned
  // Playwright executable, never the latest cache entry from another version.
  const rendererMode=process.argv.includes('--renderer');
  let browser;
  if(rendererMode){
    const requireRenderer=createRequire(path.join(root,'renderer','package.json'));
    browser=requireRenderer('playwright').chromium.executablePath();
  }else{
    const cache=process.env.PLAYWRIGHT_BROWSERS_PATH||path.join(os.homedir(),'.cache','ms-playwright');
    const entries=(await readdir(cache)).filter(n=>/^chromium_headless_shell-\d+$/.test(n)).sort((a,b)=>Number(b.split('-')[1])-Number(a.split('-')[1]));
    if(!entries.length)throw Error('No Chromium Headless Shell found; run browser:install first.');
    browser=path.join(cache,entries[0],'chrome-headless-shell-linux64','chrome-headless-shell');
  }
  await realpath(browser);
  await mkdir(local,{recursive:true});
  const installed=[];
  let remaining=[];
  const attempted=new Set();
  for(let round=1;round<=maxRounds;round++){
    const missing=missingLibraries(browser);
    remaining=missing;
    console.log(JSON.stringify({round,missing,installedPackages:installed.length}));
    if(!missing.length)break;
    const selected=[];
    const unknown=[];
    for(const name of missing){
      if(!packages[name]){unknown.push(name);continue;}
      const key=packages[name].join('|');
      if(!attempted.has(key)){selected.push(packages[name]);attempted.add(key);}
    }
    if(unknown.length)console.log('Unmapped libraries: '+unknown.join(', '));
    if(!selected.length)break;
    if(installed.length+selected.length>maxPackages)throw Error('Package safety limit reached. Remaining: '+missing.join(', '));
    for(const candidates of selected){
      let pkg=null;
      for(const candidate of candidates){
        const info=exec('apt-cache',['policy',candidate]);
        if(info.status===0&&/^\s*Candidate:\s*(?!\(none\))\S+/m.test(info.stdout)){pkg=candidate;break;}
      }
      if(!pkg){console.log('No package available: '+candidates.join('/'));continue;}
      const tmp=await mkdtemp(path.join(os.tmpdir(),'sm-browser-dep-'));
      try {
        check(exec('apt-get',['download',pkg],{cwd:tmp}),'Download '+pkg);
        const debs=(await readdir(tmp)).filter(n=>n.endsWith('.deb'));
        if(debs.length!==1)throw Error('Unexpected package archive count for '+pkg);
        const extracted=path.join(tmp,'files');await mkdir(extracted);
        check(exec('dpkg-deb',['--extract',path.join(tmp,debs[0]),extracted]),'Extract '+pkg);
        const shared=await collect(extracted);
        let count=0;
        for(const entry of shared){
          const source=await realpath(entry);
          // Never overwrite a previously copied library with a different package.
          const dest=path.join(local,path.basename(entry));
          try {await copyFile(source,dest,1);count++;}
          catch(err){if(err.code!=='EEXIST')throw err;}
        }
        installed.push({package:pkg,files:count});
      } finally {await rm(tmp,{recursive:true,force:true});}
    }
  }
  remaining=missingLibraries(browser);
  console.log(JSON.stringify({ok:remaining.length===0,privateDirectory:local,installed,remaining},null,2));
  if(remaining.length)process.exitCode=1;
  else console.log('All direct ELF dependencies resolved. Next: '+(process.argv.includes('--renderer')?'npm run renderer:diagnose':'npm run browser:local:probe'));

}
try {await run();}catch(error){console.error('Rootless dependency setup stopped: '+error.message);process.exitCode=1;}
