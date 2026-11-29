// Rootless, opt-in diagnostic. This touches only .local-browser-libs/ under the app.
// Debian/Ubuntu apt sources are used; no sudo, host package installation, or API change.
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,readdir,mkdir,copyFile,rm,realpath} from 'node:fs/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const local=path.join(root,'.local-browser-libs');
const mode=process.argv[2];
const exec=(bin,args,options={})=>spawnSync(bin,args,{encoding:'utf8',timeout:90000,maxBuffer:1024*1024,...options});
function failed(message){console.error(message);process.exitCode=1;}
async function walk(dir,prefix,files=[]) {
  for(const entry of await readdir(dir,{withFileTypes:true})){
    const name=path.join(dir,entry.name);
    if(entry.isDirectory()) await walk(name,prefix,files);
    else if(entry.name.startsWith(prefix)) files.push(name);
  }
  return files;
}
async function install(kind){
  const packageSet = {
    atk: {packages:['libatk1.0-0t64','libatk1.0-0'], prefix:'libatk-1.0.so.'},
    bridge: {packages:['libatk-bridge2.0-0t64','libatk-bridge2.0-0'], prefix:'libatk-bridge-2.0.so.'},
    xcomposite: {packages:['libxcomposite1'], prefix:'libXcomposite.so.'}
  };
  const selected=packageSet[kind];
  if(!selected)return failed('Unsupported library selection.');
  if(process.platform!=='linux') return failed('This diagnostic requires Linux.');
  let osRelease='';
  try {osRelease=await readFile('/etc/os-release','utf8');}catch {return failed('Cannot identify Linux distribution.');}
  if(!/^ID=(?:ubuntu|debian)$/m.test(osRelease) && !/^ID_LIKE=.*\bdebian\b/m.test(osRelease))
    return failed('Unsupported host distribution. Refusing to modify anything.');
  for(const binary of ['apt-cache','apt-get','dpkg-deb']){
    const found=exec('which',[binary]);if(found.status!==0)return failed('Missing '+binary+'; cannot use distro packages.');
  }
  const candidates=selected.packages;
  let pkg=null;
  for(const candidate of candidates){
    const info=exec('apt-cache',['policy',candidate]);
    if(info.status===0 && /^\s*Candidate:\s*(?!\(none\))\S+/m.test(info.stdout)){pkg=candidate;break;}
  }
  if(!pkg)return failed('No available package for '+kind+' in configured apt lists. No files changed.');
  await mkdir(local,{recursive:true});
  const tmp=await mkdtemp(path.join(os.tmpdir(),'syndamorph-atk-'));
  try {
    const downloaded=exec('apt-get',['download',pkg],{cwd:tmp});
    if(downloaded.status!==0)return failed('apt-get download failed (no sudo attempted):\n'+(downloaded.stderr||downloaded.stdout).slice(-1500));
    const deb=(await readdir(tmp)).find(name=>name.endsWith('.deb'));
    if(!deb)return failed('No .deb downloaded.');
    const extraction=path.join(tmp,'extracted');await mkdir(extraction);
    const unpacked=exec('dpkg-deb',['--extract',path.join(tmp,deb),extraction]);
    if(unpacked.status!==0)return failed('Package extraction failed: '+unpacked.stderr.slice(-600));
    const files=await walk(extraction,selected.prefix);
    if(!files.length)return failed('Expected '+selected.prefix+' library not found in package.');
    const copied=[];
    for(const file of files){
      const source=await realpath(file);
      const target=path.join(local,path.basename(file));
      await copyFile(source,target);
      copied.push(path.basename(file));
    }
    console.log(JSON.stringify({ok:true,sourcePackage:pkg,library:kind,localPath:local,copied:[...new Set(copied)]},null,2));
    console.log('Next Plesk npm command: run browser:local:probe');
  } finally {await rm(tmp,{recursive:true,force:true});}
}
function probe(){
  if(!fs.existsSync(local))return failed('Private ATK folder not installed. First run browser:local:install-atk.');
  const result=exec(process.execPath,[path.join(root,'scripts/probe.js')],{
    timeout:60000,maxBuffer:5*1024*1024,
    env:{...process.env,LD_LIBRARY_PATH:local+(process.env.LD_LIBRARY_PATH?':'+process.env.LD_LIBRARY_PATH:'')}
  });
  if(result.stdout)process.stdout.write(result.stdout);
  if(result.stderr)process.stderr.write(result.stderr);
  process.exitCode=result.status===null?1:result.status;
}
if(mode==='install')await install(process.argv[3]||'atk');
else if(mode==='probe')probe();
else failed('Usage: node scripts/local-browser-libs.js install atk|bridge|xcomposite OR probe');
