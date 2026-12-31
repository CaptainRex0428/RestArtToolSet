import {structurePlan} from './structure-settings.mjs'
import {structureStatus} from './project-structure.mjs'
import {approvalSnapshot} from './pack-state.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import {directory,stat,digest,identifier} from './exchange.mjs'
import {canonical,check,inside} from './scan.mjs'
import {privateHome,readRegistry,assigned,knownTool,isStrict,packageIds,packageName,featurePackages,packSelection,skillIds} from './project-policy.mjs'

const packages=new Set(JSON.parse(fs.readFileSync(new URL('./catalog.json',import.meta.url),'utf8')).categories.flatMap(c=>c.items).filter(i=>i.status!=='entry').map(i=>i.id))
packages.add('game-dev') // Read old selections, never grant Gamer from them.
for(const id of packageIds)packages.add(id)
const grants=['keeper','sync','knowledge','recovery','contribution','mcp','assets','packs','install','distill','catalog','export']
const empty=()=>({schema:1,revision:0,generation:0,switches:{preferences:true,projects:false,knowledge:false},
  preferences:{theme:'system',language:'zh',packages:[],items:[]},target:null,projects:[],
  protectedRoots:[],ambiguousRoots:[],hidden:[],skipped:[],unmanaged:[],retired:[],tombstones:[],base:{schema:1,version:0,preferences:null,projects:[],tombstones:[]},
  synced:{preferences:null,projects:[]},history:[],pending:false})
const same=(a,b)=>digest(a)===digest(b)
const object=o=>!!o && typeof o==='object' && !Array.isArray(o)
const valid=(v,msg='PRIVATE_INVALID_INPUT')=>check(v,msg)
const keys=(o,list)=>valid(object(o) && Object.keys(o).every(k=>list.includes(k)))
function list(a,test,limit=256){
  valid(Array.isArray(a) && a.length<=limit && a.every(test) && new Set(a).size===a.length)
  return [...a].sort()
}
const id=x=>identifier(x) && !/^(AKIA|ASIA)[A-Z0-9]{16}/.test(x) && !['constructor','prototype'].includes(x)
const pin=/^version:(turing-[a-z][a-z0-9-]{0,39})@(market|(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2})$/
const item=x=>typeof x==='string' && /^(?:skill|agent|solution|tool|plugin|hook|mcp|exclude|project|template|script):[^:]+$/.test(x) && id(x.split(':')[1]) && (!x.startsWith('exclude:') || knownTool(x.split(':')[1]) || featurePackages.some(k=>skillIds(k).includes(x.slice(8))))
function projectSelection(o,previous){
  const next=selection(o)
  valid(!next.packages.includes('turing-manager')||previous?.packages.includes('turing-manager'))
  valid(!next.items.includes('plugin:turing-manager')||previous?.items.includes('plugin:turing-manager'))
  return next
}
function selection(o){
  const result={packages:list(o.packages,x=>packages.has(x)),items:list(o.items,x=>item(x) || (typeof x==='string' && pin.test(x)))}
  const seen=new Set()
  for(const x of result.items){
    const key=pin.exec(x)?.[1]
    if(!key)continue
    valid(packageIds.includes(key) && !seen.has(key) && (result.packages.map(packageName).includes(key) ||
      key==='turing-three-d'&&result.items.includes('skill:turing-game-dev') || packSelection(result,key).items.length || result.items.includes('plugin:'+key) ||
      result.items.some(y=>y.startsWith('mcp:'+key.slice(7)+'_') && knownTool(y.slice(4)))),'PRIVATE_INVALID_VERSION')
    seen.add(key)
  }
  return result
}
const safeName=x=>typeof x==='string' && x.trim() && /^[\p{L}\p{N} _.,·（）()#+-]{1,96}$/u.test(x)
  && !/(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA|bearer )[\w-]{8,}|1[3-9]\d{9}/i.test(x)
function portable(p) {
  valid(id(p.projectId) && safeName(p.name))
  return {projectId:p.projectId,name:p.name,...selection(p)}
}
function preferences(p) {
  keys(p,['theme','language','packages','items'])
  valid(['system','dark','light'].includes(p.theme) && ['zh','en'].includes(p.language))
  return {theme:p.theme,language:p.language,...selection(p)}
}
const byId=(a,b)=>a.projectId<b.projectId?-1:a.projectId>b.projectId?1:0
function remoteDocument(data) {
  if(data===null)return empty().base
  keys(data,['schema','version','projects','preferences','tombstones'])
  valid(data.schema===1 && Number.isSafeInteger(data.version) && data.version>0,'PRIVATE_INVALID_REMOTE')
  const tombstones=list(data.tombstones,id,4096)
  valid(Array.isArray(data.projects) && data.projects.length<=512)
  const projects=data.projects.map(p=>{
    keys(p,['projectId','name','packages','items'])
    valid(!tombstones.includes(p.projectId))
    return portable(p)
  }).sort(byId)
  list(projects.map(p=>p.projectId),id,512)
  return {schema:1,version:data.version,preferences:data.preferences===null?null:preferences(data.preferences),projects,tombstones}
}
function status(s){
  const {revision,switches,preferences,target,hidden,unmanaged,tombstones,pending}=s
  const projects=s.projects.map(({epoch,structurePolicy,...p})=>{
    // A partial project remains ineligible for whole-project writes. Keep root indexes stable for scoped Keeper reads.
    const availableRootIndexes=p.linked?p.roots.flatMap((r,i)=>{try{return canonical(r)===r?[i]:[]}catch{return []}}):[]
    const linked=p.linked&&availableRootIndexes.length===p.roots.length
    const {stamp,...structure}=structureStatus(s,{...p,linked,epoch,structurePolicy})
    return {...p,linked,structure,...(p.linked&&!linked?{availableRootIndexes}:{})}
  })
  return {revision,switches,preferences,target,projects,hidden,unmanaged,tombstones,pending,
    remoteVersion:s.base.version,history:s.history.map(({snapshot,...h})=>h)}
}
function invalidate(p){
  delete p.structurePolicy
  delete p.approvedSkills
  p.grants=[]
  p.epoch=randomUUID()
}
function clearReferences(s,key){
  for(const row of s.localAssets??[]){
    if(row.owner===key)row.owner=null
    row.links=row.links.filter(id=>id!==key)
  }
}
function detach(s,key){
  clearReferences(s,key)
  s.projects=s.projects.filter(p=>p.projectId!==key)
  if(!s.retired.includes(key))s.retired.push(key)
}
function receive(s,p){
  const existing=s.projects.find(x=>x.projectId===p.projectId)
  if(existing){
    if(!same(portable(existing),p))invalidate(existing)
    Object.assign(existing,p)
  } else s.projects.push({...p,sidebarId:null,roots:[],linked:false,grants:[],epoch:randomUUID()})
}
function scoped(s,target){
  if(target?.type!=='folder')return
  const folder=canonical(target.folder)
  for(const local of [...s.protectedRoots,path.dirname(privateHome()),process.env.TURING_KEEPER_HOME||path.join(os.homedir(),'.turing/toolset/keeper')])
    valid(!inside(local,folder) && !inside(folder,local),'PRIVATE_FOLDER_OVERLAP')
}
const fields={settings:['switches','preferences','target'],link:['projectId','sidebarId','name','roots','packages','items'],
  structure:['projectId','allowReorganize','portable'],assign:['projectId','packages','items'],authorize:['projectId','grants'],remove:['projectId','mode'],
  restore:['mode','projectIds'],sync:['resolutions'],rollback:['revision']}
async function local(s,o,newId){
  const p=s.projects.find(x=>x.projectId===o.projectId)
  switch(o.action){
    case 'settings': {
      if(o.preferences!==undefined)s.preferences=preferences({...s.preferences,...o.preferences})
      if(o.switches!==undefined){
        keys(o.switches,Object.keys(s.switches))
        valid(Object.values(o.switches).every(x=>typeof x==='boolean'))
        if(o.switches.knowledge===false && s.switches.knowledge)for(const x of s.projects){
          x.grants=x.grants.filter(g=>g!=='knowledge')
          x.epoch=randomUUID()
        }
        Object.assign(s.switches,o.switches)
      }
      if(o.target!==undefined){
        const target=o.target===null?null:(await import('./private-transport.mjs')).validateTarget(o.target)
        if(!same(target,s.target)){
          s.target=target
          s.base=empty().base
          s.synced=empty().synced
          s.projects.forEach(invalidate)
          s.skipped=[]
          s.tombstones=[] // deletions belong only to their approved destination
        }
      }
      break
    }
    case 'link': {
      const projectId=o.projectId===undefined?newId:o.projectId
      valid(id(projectId) && !s.tombstones.includes(projectId) && !s.base.tombstones.includes(projectId),'PRIVATE_DELETED_ID')
      valid(typeof o.sidebarId==='string' && /^[\p{L}\p{N}_.:@ -]{1,160}$/u.test(o.sidebarId))
      valid(!s.projects.some(x=>x!==p && x.sidebarId===o.sidebarId),'SIDEBAR_ALREADY_LINKED')
      valid(Array.isArray(o.roots) && o.roots.length && o.roots.length<=32)
      const roots=o.roots.map(canonical)
      list(roots,r=>!inside(r,privateHome()) && !inside(privateHome(),r),32)
      const row={...portable({projectId,name:o.name,...projectSelection({packages:o.packages??p?.packages??[],items:o.items??p?.items??[]},p)}),
        sidebarId:o.sidebarId,roots,linked:true,grants:[],epoch:randomUUID()}
      for(const r of roots)if(s.projects.some(x=>x!==p && x.roots.includes(r)) && !s.ambiguousRoots.includes(r))s.ambiguousRoots.push(r)
      s.skipped=s.skipped.filter(k=>k!==projectId)
      // A Codex sidebar ID may rotate while the linked project, stable ID
      // and directories remain unchanged. Grants are still reset below.
      if(p && !same([...p.roots].sort(),[...roots].sort()))clearReferences(s,p.projectId)
      if(p){delete p.approvedSkills;delete p.structurePolicy;Object.assign(p,row)}
      else s.projects.push(row)
      if(!s.protectedRoots.length)s.strict=true
      s.protectedRoots=[...new Set([...s.protectedRoots,...roots])]
      s.hidden=s.hidden.filter(x=>x!==projectId)
      s.unmanaged=s.unmanaged.filter(x=>x!==projectId)
      break
    }
    case 'assign':
      valid(p,'PROJECT_NOT_FOUND')
      Object.assign(p,projectSelection(o,p))
      invalidate(p)
      break
    case 'authorize': {
      valid(p?.linked && p.roots.every(r=>canonical(r)===r),'PROJECT_LINK_REQUIRED')
      const savedPolicy=p.structurePolicy,prior=p.grants
      invalidate(p)
      p.grants=list(o.grants,g=>grants.includes(g))
      if(savedPolicy&&['distill','catalog'].every(k=>prior.includes(k)===p.grants.includes(k)))p.structurePolicy=savedPolicy
      for(const grant of p.grants.filter(g=>['keeper','sync','mcp','distill','catalog','export'].includes(g)))
        valid(assigned(p,grant),'PACKAGE_NOT_ASSIGNED')
      valid(!p.grants.includes('packs')||featurePackages.some(k=>packSelection(p,k).items.length),'PACKAGE_NOT_ASSIGNED')
      if(p.grants.includes('packs'))p.approvedSkills=approvalSnapshot(p)
      valid(!p.grants.includes('knowledge') || (s.switches.knowledge && ['keeper','sync'].every(g=>p.grants.includes(g))),'KNOWLEDGE_NOT_AUTHORIZED')
      break
    }
    case 'remove':
      valid(p && ['local','unmanage','everywhere'].includes(o.mode))
      if(o.mode==='everywhere')valid(s.target && s.switches.projects,'PRIVATE_ENABLE_PROJECT_SYNC')
      detach(s,p.projectId)
      s[o.mode==='local'?'hidden':o.mode==='unmanage'?'unmanaged':'tombstones'].push(p.projectId)
      break
    case 'rollback': {
      const old=s.history.find(h=>h.revision===o.revision)?.snapshot
      valid(old,'UNKNOWN_REVISION')
      // Do not restore grants, credentials, targets, deleted IDs or physical mappings.
      s.preferences=structuredClone(old.preferences)
      s.switches={...old.switches,knowledge:false}
      s.hidden=[...old.hidden]
      s.unmanaged=[...old.unmanaged]
      for(const current of [...s.projects])if(!old.projects.some(x=>x.projectId===current.projectId)){
        detach(s,current.projectId)
        if(!s.hidden.includes(current.projectId))s.hidden.push(current.projectId)
      }
      for(const x of old.projects)if(!s.tombstones.includes(x.projectId))receive(s,structuredClone(x))
      s.projects.forEach(invalidate)
      break
    }
    default:valid(false)
  }
  if(o.target || (o.action==='link' && s.target?.type==='folder' && stat(s.target.folder)))scoped(s,s.target)
}

function merge(s,o,remote,view){
  const {changes,conflicts}=view
  const base=s.base
  valid((remote.version>base.version || same(base,remote)) && base.tombstones.every(k=>remote.tombstones.includes(k)) &&
    base.projects.every(p=>remote.projects.some(r=>r.projectId===p.projectId) || remote.tombstones.includes(p.projectId)),'PRIVATE_REMOTE_REGRESSED')
  const outgoing=structuredClone(remote)
  const restore=o.action==='restore'
  const decisions=o.resolutions??{}
  valid(object(decisions) && Object.entries(decisions).every(([k,v])=>(id(k)||k==='$preferences') && ['remote','local'].includes(v)))
  const resolved=new Set()
  function choose(key,last,here,there){
    if(same(here,there))return here
    if(last!==null && same(here,last))return there
    if(same(there,last))return here
    if(!Object.hasOwn(decisions,key)){
      conflicts.push(key)
      return here
    }
    resolved.add(key)
    return decisions[key]==='remote'?there:here
  }
  const before=structuredClone(s)
  if(restore){
    valid(['preferences','selective','full'].includes(o.mode),'PRIVATE_RESTORE_MODE')
    const selected=o.mode==='selective'?list(o.projectIds,key=>remote.projects.some(p=>p.projectId===key),512):[]
    if(remote.preferences)s.preferences=structuredClone(remote.preferences)
    s.switches.preferences=true
    s.switches.projects=o.mode!=='preferences'
    s.skipped=[]
    for(const p of remote.projects){
      const key=p.projectId
      if(s.tombstones.includes(key) || s.unmanaged.includes(key))continue
      if(selected.includes(key))s.hidden=s.hidden.filter(x=>x!==key)
      else if(o.mode!=='full' || s.hidden.includes(key)){
        if(!s.hidden.includes(key) && !s.projects.some(x=>x.projectId===key))s.skipped.push(key)
        continue
      }
      receive(s,p)
    }
    s.projects.forEach(invalidate)
  }else if(s.switches.preferences){
    const pref=choose('$preferences',s.synced.preferences,s.preferences,remote.preferences)
    valid(pref!==null,'PRIVATE_MISSING_PREFERENCES')
    outgoing.preferences=s.preferences=pref
  }
  if(s.switches.projects){
    const allDeleted=new Set([...s.tombstones,...remote.tombstones])
    const rows=new Map(remote.projects.map(p=>[p.projectId,p]))
    const prior=new Map(s.synced.projects.map(p=>[p.projectId,p]))
    for(const key of allDeleted){
      if(s.projects.some(p=>p.projectId===key))changes.push('deleted:'+key)
      detach(s,key)
      rows.delete(key)
    }
    s.tombstones=[...allDeleted].sort()
    if(!restore){
      for(const p of s.projects){
        const key=p.projectId
        const old=prior.get(key)??null
        const incoming=rows.get(key)??null
        valid(!old || incoming,'PRIVATE_MISSING_TOMBSTONE')
        const winner=choose(key,old,portable(p),incoming)
        rows.set(key,winner)
        receive(s,winner)
      }
      for(const p of rows.values())if(!s.skipped.includes(p.projectId) && !s.hidden.includes(p.projectId) && !s.unmanaged.includes(p.projectId) && !s.projects.some(x=>x.projectId===p.projectId))receive(s,p)
      outgoing.projects=[...rows.values()].sort(byId)
      outgoing.tombstones=s.tombstones
    }
  }
  valid(Object.keys(decisions).every(k=>resolved.has(k)),'PRIVATE_STALE_RESOLUTION')
  if(!same(before.preferences,s.preferences))changes.push('download:$preferences')
  for(const p of s.projects){
    const old=before.projects.find(x=>x.projectId===p.projectId)
    if(!old || !same(portable(old),portable(p)))changes.push('download:'+p.projectId)
  }
  if(!same(outgoing.preferences,remote.preferences))changes.push('upload:$preferences')
  for(const p of outgoing.projects)
    if(!remote.projects.some(x=>same(p,x)))changes.push('upload:'+p.projectId)
  for(const k of outgoing.tombstones)if(!remote.tombstones.includes(k))changes.push('tombstone:'+k)
  if(s.switches.preferences)s.synced.preferences=outgoing.preferences
  if(s.switches.projects)s.synced.projects=outgoing.projects.filter(p=>!s.skipped.includes(p.projectId) && !s.hidden.includes(p.projectId) && !s.unmanaged.includes(p.projectId))
  if(!same(outgoing,remote)){
    outgoing.version++
    s.base=remoteDocument(outgoing)
    return s.base
  }
  s.base=remote
  return null
}

function pending(s){
  if(!s.target)return false
  const {preferences,projects}=s.switches
  return (preferences && !same(s.preferences,s.base.preferences)) ||
    (projects && (s.tombstones.some(k=>!s.base.tombstones.includes(k)) ||
      s.projects.some(p=>!s.base.projects.some(x=>same(x,portable(p))))))
}
function remember(s,previous,action){
  const {revision,preferences,switches,hidden,unmanaged}=previous
  const snapshot={preferences,switches,hidden,unmanaged,projects:previous.projects.map(portable)}
  s.history.push({revision,action,at:new Date().toISOString(),snapshot})
  while(s.history.length>20 || Buffer.byteLength(JSON.stringify(s.history))>6_000_000)s.history.shift()
  s.revision++
}
function save(s){
  const file=path.join(privateHome(),'state.json')
  const tmp=file+'.'+randomUUID()+'.tmp'
  try{
    fs.writeFileSync(tmp,JSON.stringify(s),{mode:0o600,flag:'wx',flush:true})
    fs.renameSync(tmp,file)
    valid(same(readRegistry(),s),'PRIVATE_VERIFY_FAILED')
  }finally{fs.rmSync(tmp,{force:true})}
}
async function evaluate(op,input){
  const previous=readRegistry()??empty()
  if(op==='private_status')return status(previous)
  const apply=op==='private_apply'
  const {previewId,confirm,...o}=input
  valid(Object.hasOwn(fields,o.action))
  keys(o,['action',...fields[o.action]])
  const now=Date.now()
  const [issued,nonce]=apply?String(previewId).split('.'):[String(now),randomUUID()]
  valid(!apply || (confirm===true && Number(issued)<=now && Number(issued)>now-900000 && /^[a-f0-9-]{36}$/.test(nonce)),'PRIVATE_CONFIRM_REQUIRED')
  const s=structuredClone(previous)
  // Retirements and fresh installs cannot relax an existing device policy.
  if(isStrict(previous))s.strict=true
  const view={action:o.action,changes:[],conflicts:[],remoteProjects:[],remoteVersion:s.base.version,remoteChanged:false}
  let etag=null,data=null,plan
  // Validate the local command scope before any remote read (including retries).
  const scope=digest([issued,nonce,previous,o])
  if(apply){
    valid(previewId.split('.')[2]===scope,'PRIVATE_STALE_PREVIEW')
  }
  if(o.action==='restore' && o.mode==='fresh'){
    // Reinstall can preserve a device profile. Retire its bindings before resetting
    // preferences so that a legacy path cannot recover the previous authority.
    for(const p of [...s.projects]){
      detach(s,p.projectId)
      view.changes.push('unlink:'+p.projectId)
    }
    s.generation=(s.generation??0)+1
    s.skipped=[]
    s.switches={preferences:false,projects:false,knowledge:false}
    s.preferences=empty().preferences
    s.base=empty().base
    s.synced=empty().synced
    view.changes.push('fresh')
  }else if(['restore','sync'].includes(o.action)){
    valid(s.target,'PRIVATE_TARGET_REQUIRED')
    const {readPrivate,validateTarget}=await import('./private-transport.mjs')
    scoped(s,validateTarget(s.target))
    const result=await readPrivate(s.target)
    etag=result.etag
    const remote=remoteDocument(result.data)
    view.remoteProjects=remote.projects
    view.remotePreferences=remote.preferences
    view.remoteVersion=remote.version
    view.remoteChanged=!same(remote,s.base)
    data=merge(s,o,remote,view)
  }else{
    if(o.action==='structure'){
      plan=structurePlan(s,o)
      view.structure=plan.view
      etag=plan.stamp??null
    }else await local(s,o,nonce)
    view.changes.push(o.action+(o.projectId?':'+o.projectId:''))
  }
  if(isStrict(s) && !isStrict(previous))view.changes.push('strict:on')
  valid(s.projects.length<=512 && Buffer.byteLength(JSON.stringify(s))<14_000_000,'PRIVATE_SIZE_LIMIT')
  s.pending=pending(s)
  const ticket=issued+'.'+nonce+'.'+scope+'.'+digest([scope,etag,view,status(s),data])
  if(!apply)return {...view,previewId:ticket,next:status(s)}
  valid(ticket===previewId,'PRIVATE_STALE_PREVIEW')
  valid(!view.conflicts.length,'PRIVATE_CONFLICT')
  if(data){
    const {writePrivate}=await import('./private-transport.mjs')
    await writePrivate(s.target,{etag,data})
  }
  remember(s,previous,o.action)
  s.request=digest(input)
  s.last=previewId
  if(plan)plan.commit(()=>save(s))
  else save(s)
  return {...status(s),result:'saved'}
}

export async function withRegistryLock(callback){
  const dir=directory(privateHome(),true)
  const file=path.join(dir,'state.lock')
  const fd=fs.openSync(file,'wx',0o600)
  try{return await callback(readRegistry()??empty())}
  finally{fs.closeSync(fd);fs.unlinkSync(file)}
}
export function saveScope(s){
  // A new revision invalidates private previews, contribution plans and tab leases.
  // No native configuration is copied into private rollback history.
  delete s.last
  delete s.request
  s.revision++
  valid(Buffer.byteLength(JSON.stringify(s))<14_000_000,'PRIVATE_SIZE_LIMIT')
  save(s)
}
export async function privateSettings(op,input){
  valid(['private_status','private_preview','private_apply'].includes(op))
  if(op!=='private_apply')return evaluate(op,input)
  return withRegistryLock(async prior=>{
    if(input.confirm===true && prior?.last && prior.last===input.previewId && prior.history.at(-1)?.action===input.action &&
      digest(input)===prior.request)return {...status(prior),result:'already_applied'}
    return await evaluate(op,input)
  })
}

export async function recoveryRequest(op,o){
  const s=readRegistry()??empty()
  const p=s.projects.find(x=>x.projectId===o.projectId)
  const grant=op.startsWith('recovery_')?'recovery':'contribution'
  valid(p?.linked && p.grants.includes(grant),'PROJECT_NOT_AUTHORIZED')
  valid(!p.items.includes('exclude:sync_'+op),'PACKAGE_NOT_ASSIGNED')
  const {recovery}=await import('./private-recovery.mjs')
  return recovery(op,o,{revision:s.revision,generation:s.generation??0,home:privateHome(),projects:[p],packages:s.preferences.packages,items:s.preferences.items})
}
