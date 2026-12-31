import {reconcileAgents} from './agent-projection.mjs'
import {featurePackages} from './project-policy.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {text,fold} from './installed.mjs'
import {discover} from './update-source.mjs'
import {home,compare,applyRelease} from './update-transaction.mjs'

const check=(ok,key='INPUT')=>{if(!ok)throw Error(key)}
const defaults={intervalHours:6,autoUpdate:false}
const valid=p=>[0,1,6,12,24].includes(p?.intervalHours)&&typeof p.autoUpdate==='boolean'&&(p.intervalHours||!p.autoUpdate)
const reasons=['SOURCE','NETWORK','TIMEOUT','BUSY','STALE','PINNED','RECOVERY','CLI','FAILED','STORAGE','GIT','TLS','REMOTE']
const storage=['EACCES','EPERM','ENOENT','ENOSPC','EROFS','ENOTDIR','EISDIR','ENAMETOOLONG','EMFILE','ENFILE','EDQUOT','EBUSY','ENOTEMPTY','EIO']
function load(file){
 if(!fs.lstatSync(file,{throwIfNoEntry:false}))return {...defaults}
 const p=JSON.parse(text(file,2048))
 check(valid(p),'SOURCE')
 return {intervalHours:p.intervalHours,autoUpdate:p.autoUpdate}
}
function save(file,body){
 check(path.isAbsolute(home())&&!/^[/\\]{2}/.test(home())&&fold(fs.realpathSync.native(home()))===fold(path.resolve(home())),'SOURCE')
 const tmp=file+'.'+randomUUID()
 fs.writeFileSync(tmp,JSON.stringify(body),{flag:'wx',mode:0o600,flush:true})
 try{fs.renameSync(tmp,file)}finally{fs.rmSync(tmp,{force:true})}
}
// The two files are deliberately separate. A background check can record a
// timestamp but can never restore an authorization revoked by another window.
export function createUpdater({now=Date.now,isBusy=()=>false,read=discover,stage,inspect,timeout=30000}={}){
 const policy=path.join(home(),'.restart-toolset-policy.json')
 const history=path.join(home(),'.restart-toolset-checked.json')
 let state={...defaults,checkedAt:null,lastChecked:null,revision:null,updates:[],newPlugins:[],
  lastError:null,blocked:null,restart:false,busy:null}
 let closed=false,timer,release,before,job,controller
 try{Object.assign(state,load(policy))}catch{Object.assign(state,{intervalHours:0,lastError:'SOURCE'})}
 try{
  const last=JSON.parse(text(history,128)).lastChecked
  if(Number.isSafeInteger(last)&&last>0)state.lastChecked=last
 }catch{}
 function status(){
  if(!job&&!closed)try{
   const current=load(policy)
   if(current.intervalHours!==state.intervalHours||current.autoUpdate!==state.autoUpdate){
    Object.assign(state,current)
    schedule()
   }
  }catch{Object.assign(state,{autoUpdate:false,intervalHours:0,lastError:'SOURCE'})}
  return structuredClone(state)
 }
 function schedule(){
  clearTimeout(timer)
  if(closed||!state.intervalHours)return
  timer=setTimeout(()=>runCheck(true),state.intervalHours*3600000)
  timer.unref?.()
 }
 function configure(p){
  check(!closed&&!job,'BUSY')
  check(valid(p))
  const current=load(policy)
  check(current.intervalHours===state.intervalHours&&current.autoUpdate===state.autoUpdate,'STALE')
  const value={intervalHours:p.intervalHours,autoUpdate:p.autoUpdate}
  save(policy,value)
  Object.assign(state,value)
  schedule()
  return status()
 }
 function launch(kind,fn){
  state.busy=kind
  state.lastError=null
  controller=new AbortController()
  job=Promise.resolve().then(fn).catch(e=>{
   state.lastError=storage.includes(e.code)?'STORAGE':reasons.includes(e.message)?e.message:'FAILED'
   if(e.message==='RECOVERY')state.blocked='RECOVERY'
  }).finally(()=>{
   job=null
   state.busy=null
   schedule()
  })
  return status()
 }
 function refresh(){
  const {info,...changed}=compare(release)
  before=info
  Object.assign(state,changed,{revision:release.revision})
 }
 async function perform(ids,adding,auto){
  state.busy='update'
  const authorized=()=>!closed&&!isBusy()&&(!auto||load(policy).autoUpdate)
  check(authorized(),'BUSY')
  await applyRelease({release,before,ids,adding,authorized,stage,inspect,signal:controller.signal})
  reconcileAgents()
  state.restart=true
  refresh()
 }
 function runCheck(scheduled=false){
  if(closed||job)return status()
  try{Object.assign(state,load(policy))}catch{
   Object.assign(state,{lastError:'SOURCE',autoUpdate:false,intervalHours:0})
   return status()
  }
  if(scheduled&&!state.intervalHours)return status()
  state.checkedAt=now()
  return launch('check',async()=>{
   const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(timeout)])
   let candidate
   try{candidate=await read(signal)}catch(e){
    if(signal.aborted)throw Error('TIMEOUT')
    throw e
   }
   if(closed)return
   if(signal.aborted)throw Error('TIMEOUT')
   release=candidate
   refresh()
   state.lastChecked=now()
   if(fs.existsSync(home()))save(history,{lastChecked:state.lastChecked})
   if(scheduled&&state.autoUpdate&&load(policy).autoUpdate&&!state.restart&&!state.blocked&&state.updates.length){
    await perform(state.updates.map(x=>x.id),false,true)
   }
  })
 }
 function request(ids,revision,adding){
  check(!closed&&!job&&!isBusy(),'BUSY')
  check(release&&revision===release.revision&&!state.restart&&!state.lastError,'STALE')
  check(!state.blocked,state.blocked)
  const items=adding?state.newPlugins:state.updates
  check(Array.isArray(ids)&&ids.length&&ids.length===new Set(ids).size&&ids.every(id=>items.some(row=>row.id===id)))
  check(adding?!state.updates.length&&ids.length===1&&!featurePackages.includes(ids[0]):ids.length===items.length)
  return launch('update',()=>perform([...ids],adding,false))
 }
 return {status,configure,start:()=>runCheck(true),check:()=>runCheck(),
  update:(ids,revision)=>request(ids,revision,false),install:(ids,revision)=>request(ids,revision,true),
  close(){closed=true;clearTimeout(timer);controller?.abort()},
  async idle(){await job;return status()}}
}
