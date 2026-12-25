import {setTimeout as wait} from 'node:timers/promises'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {text,fingerprint,fold} from './installed.mjs'
import {child,executable,inventory,stateFile} from './market.mjs'
import {checkout,verifySnapshot} from './update-source.mjs'
import {compareVersion} from './requirements.mjs'

const {join}=path
const market='restart-toolset'
const origin=/^(?:(?:https:\/\/github\.com\/|git@github\.com:)?CaptainRex0428\/RestArtToolSet)(?:\.git)?$/i
const check=(ok,key='SOURCE')=>{if(!ok)throw Error(key)}
const exact=p=>path.isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&fold(fs.realpathSync.native(p))===fold(path.resolve(p))
const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
const installed=info=>info.rows.filter(r=>['ready','disabled'].includes(r.status))
export const home=()=>process.env.CODEX_HOME||join(os.homedir(),'.codex')
const catalog=()=>join(home(),'.tmp/marketplaces',market)
const lock=()=>join(home(),'.restart-toolset-update')

function guard(rows,targets){
 check(exact(home())&&exact(catalog())&&!rows.some(r=>r.marked||r.status==='unverified'))
 const root=join(os.homedir(),'.turing')
 check(!stat(join(root,'root-move.lock')),'BUSY')
 const journal=join(root,'root-move.json')
 if(stat(journal))check(!['running','recovery'].includes(JSON.parse(text(journal,8388608)).progress.status),'BUSY')
 const file=stateFile()
 if(!stat(file))return
 const state=JSON.parse(text(file,16777216))
 check(state.schema===1&&Array.isArray(state.projects)&&!state.nativeDefaults)
 for(const group of [state.preferences,...state.projects]){
  check(Array.isArray(group?.items))
  for(const value of group.items){
   if(!value.startsWith('version:'))continue
   const [id,pin]=value.slice(8).split('@')
   const to=targets.find(t=>t.id===id)
   if(to)check(pin==='market'||pin===to.version,'PINNED')
  }
 }
}
export function compare(release,ownsLock=false){
 const info=inventory()
 const updates=[],newPlugins=[]
 let blocked=null
 try{
  check(info.market==='verified'&&!info.managed&&info.rows.find(r=>r.id==='turing-manager')?.status==='ready')
  if(!ownsLock)check(!stat(lock()),'RECOVERY')
  for(const row of installed(info)){
   const next=release.plugins.find(p=>p.id===row.id)
   check(next&&compareVersion(next.version,row.version)==='ready')
   if(next.version!==row.version)updates.push({...next,installed:row.version})
  }
  for(const plugin of release.plugins){
   const row=info.rows.find(r=>r.id===plugin.id)
   if(!row||row.status==='missing')newPlugins.push({...plugin,localVersion:row?.version??null})
  }
  guard(info.rows,updates)
 }catch(e){blocked=['BUSY','RECOVERY','PINNED'].includes(e.message)?e.message:'SOURCE'}
 return {info,updates,newPlugins,blocked}
}
async function native(info){
 const exe=executable()
 check(exe,'CLI')
 const list=JSON.parse(await child(exe,['plugin','list','--marketplace',market,'--json'],undefined,15000)).installed
 const rows=installed(info)
 check(Array.isArray(list)&&list.length===rows.length)
 for(const row of rows){
  const item=list.find(x=>x.pluginId===row.id+'@'+market)
  check(item?.installed===true&&item.enabled===row.enabled&&item.version===row.version&&
   item.marketplaceName===market&&item.marketplaceSource?.sourceType==='git'&&origin.test(item.marketplaceSource.source)&&
   item.source?.source==='local'&&fold(path.resolve(item.source.path))===fold(join(catalog(),'plugins',row.id)))
 }
 return exe
}

// The market and the version directories live on one volume. No existing
// version directory is overwritten. The old market remains in the journal
// until both native Codex and our byte comparison acknowledge the switch.
export async function applyRelease({release,before,ids,adding,signal,authorized,stage=checkout,inspect=native}){
 const work=lock(),next=join(work,'main'),old=join(work,'previous')
 const cfg=join(home(),'config.toml')
 const previous=text(cfg)
 const source=catalog()
 let moved=false,switched=false,preserve=false
 const created=[]
 const recheck=()=>{
  const current=compare(release,true)
  check(!current.blocked,current.blocked)
  check(JSON.stringify(current.info)===JSON.stringify(before)&&text(cfg)===previous&&authorized(),'STALE')
  guard(before.rows,release.plugins.filter(p=>ids.includes(p.id)))
 }
 check(exact(home())&&!stat(work),'BUSY')
 fs.mkdirSync(work,{mode:0o700})
 try{
  recheck()
  const exe=await inspect(before)
  await stage(next,release.revision,signal,text(join(source,'.agents/plugins/marketplace.json')).includes('\r\n'))
  const snapshot=verifySnapshot(next,release)
  for(const row of before.rows.filter(r=>r.hash)){
   const item=snapshot.find(x=>x.id===row.id)
   check(item&&compareVersion(item.version,row.version)==='ready')
   if(item.version===row.version)check(item.hash===row.hash)
   else check(row.status==='missing'||ids.includes(row.id))
  }
  const copies=[],targets=[]
  for(const item of snapshot.filter(x=>ids.includes(x.id))){
   const root=join(home(),'plugins/cache',market,item.id)
   const dest=join(root,item.version)
   check(exact(path.dirname(root))&&(!stat(root)||exact(root)))
   targets.push({dest,hash:item.hash})
   if(adding){
    check(!stat(dest))
    continue
   }
   if(stat(dest)){check(fingerprint(dest)===item.hash);continue}
   const temp=join(work,item.id)
   fs.cpSync(join(next,'plugins',item.id),temp,{recursive:true,errorOnExist:true,force:false})
   check(fingerprint(temp)===item.hash)
   copies.push({temp,dest})
  }
  recheck()
  fs.writeFileSync(join(work,'transaction.json'),JSON.stringify({revision:release.revision,ids,adding}),{flag:'wx',flush:true})
  for(const {temp,dest} of copies){
   check(!stat(dest)&&exact(path.dirname(dest)))
   fs.renameSync(temp,dest)
   created.push(targets.find(x=>x.dest===dest))
  }
  // Windows can temporarily deny a directory rename while another process
  // is reading the active catalog. Only the first, provably unperformed
  // rename may be attempted once more. No CLI action is replayed.
  const identity=dir=>{
   const v=fs.lstatSync(dir,{bigint:true})
   check(v.isDirectory()&&v.ino!==0n&&exact(dir),'STALE')
   return [v.dev,v.ino,v.birthtimeNs,v.mtimeNs].join('/')
  }
  const original=identity(source),staged=identity(next),journal=identity(work)
  const listing=join(source,'.agents/plugins/marketplace.json')
  const manifest=text(listing)
  const untouched=()=>!stat(old)&&identity(source)===original&&identity(next)===staged&&identity(work)===journal
  const transient=e=>process.platform==='win32'&&['EPERM','EBUSY','EACCES'].includes(e.code)
  check(!stat(old),'RECOVERY')
  try{fs.renameSync(source,old)}catch(e){
   if(!transient(e))throw e
   check(untouched(),'STALE')
   await wait(250)
   check(!signal.aborted&&untouched()&&authorized(),'STALE')
   recheck()
   check(text(listing)===manifest&&JSON.stringify(verifySnapshot(next,release))===JSON.stringify(snapshot),'STALE')
   for(const {dest,hash} of targets)check(adding?!stat(dest):fingerprint(dest)===hash,'STALE')
   check(untouched()&&!signal.aborted&&authorized(),'STALE')
   try{fs.renameSync(source,old)}catch(again){
    if(transient(again)&&untouched())throw Error('BUSY')
    throw again
   }
  }
  moved=true
  fs.renameSync(next,source)
  switched=true
  if(adding){
   // Only a single explicitly selected, previously missing plugin is handed
   // to Codex. Never retry an ambiguous install or rewrite user settings.
   await child(exe,['plugin','add',ids[0]+'@'+market],undefined,90000)
  }
  const after=inventory()
  for(const prior of installed(before)){
   const item=after.rows.find(r=>r.id===prior.id)
   check(item?.status===prior.status&&item.hash===snapshot.find(x=>x.id===prior.id).hash)
  }
  if(adding)check(after.rows.some(r=>r.id===ids[0]&&r.status==='ready'&&r.hash===snapshot.find(x=>x.id===r.id).hash))
  check(installed(after).length===installed(before).length+Number(adding))
  await inspect(after)
  check(JSON.stringify(inventory())===JSON.stringify(after),'STALE')
  check(adding||text(cfg)===previous)
  // This may contain local files, including files not tracked in Git. Never
  // remove the user's former marketplace as part of staging cleanup.
  const backups=join(home(),'.restart-toolset-backups')
  if(!stat(backups))fs.mkdirSync(backups,{mode:0o700})
  check(exact(backups))
  const backup=fs.mkdtempSync(join(backups,'market-'))
  fs.renameSync(old,join(backup,market))
 }catch(error){
  try{
   if(switched){
    check(text(cfg)===previous)
    fs.renameSync(source,next)
   }
   if(moved)fs.renameSync(old,source)
   for(const {dest,hash} of created){
    const temp=join(work,path.basename(path.dirname(dest)))
    check(!stat(temp)&&fingerprint(dest)===hash)
    fs.renameSync(dest,temp)
   }
  }catch{preserve=true;throw Error('RECOVERY')}
  throw error
 }finally{
  if(!preserve&&stat(old))throw Error('RECOVERY')
  if(!preserve){
   try{fs.rmSync(work,{recursive:true,force:true})}catch{throw Error('RECOVERY')}
  }
 }
}
