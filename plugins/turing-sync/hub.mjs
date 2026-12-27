import {rank,documentText} from './task-match.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {hash,check} from './scan.mjs'
import {directory,stat,read,approvedSource,digest,knowledgeView} from './exchange.mjs'
import {branch,profileFor,currentProfile,checkKey} from './hub-profile.mjs'
import {withHub,decode,oid,probe,bootstrap} from './hub-git.mjs'
import {withDav,probeDav,bootstrapDav} from './hub-dav.mjs'

const remote=(config,prior,task)=>config.provider==='webdav'?withDav(config,task):withHub(config,prior,task)
const mapResult=(value,fn)=>value instanceof Promise?value.then(fn):fn(value)

const idPattern=/^[a-f0-9]{64}$/
const validatedId=id=>typeof id==='string' && idPattern.test(id)
const fields={
  git_profile:[],git_configure:['provider','url','keyPath','credentialRef','confirm','expectedProfile'],
  git_probe:['provider','url','keyPath','credentialRef','expectedProfile'],git_init:['profile','confirm','public'],
  git_status:[],
  git_preview:['includeAssets','includeKnowledge','previewId','offset','limit'],
  git_queue:['profile','includeAssets','includeKnowledge','previewId','ids','confirm','public'],
  git_cancel:['profile','ids','confirm'],
  git_run:['profile','confirm'],
  git_query:['query','entryId','terms','history','offset','limit'],
  git_refresh:['profile','confirm']
}
function exclusive(file,fn) {
  directory(path.dirname(file),true)
  const lock=file+'.lock'
  fs.writeFileSync(lock,'',{flag:'wx',mode:0o600})
  let result
  try { result=fn() } catch(e){fs.unlinkSync(lock);throw e}
  if(result instanceof Promise)return result.finally(()=>fs.unlinkSync(lock))
  fs.unlinkSync(lock)
  return result
}
function save(file,state) {
  const raw=JSON.stringify(state)
  const tmp=file+'.'+randomUUID()
  fs.writeFileSync(tmp,raw,{mode:0o600,flag:'wx',flush:true})
  try {
    fs.renameSync(tmp,file)
    check(read(file)===raw,'Hub receipt verification failed')
  } finally { fs.rmSync(tmp,{force:true}) }
}
function load(file,projectId) {
  if (!stat(file)) return {projectId,head:null,pending:[],items:[]}
  const state=JSON.parse(read(file))
  check(state?.projectId===projectId && (state.head===null || (typeof state.head==='string' && oid.test(state.head)))
    && Array.isArray(state.pending) && state.pending.every(validatedId)
    && new Set(state.pending).size===state.pending.length,'Invalid local Hub receipt')
  const rows=decode(JSON.stringify({schema:1,items:state.items}))
  if (projectId) check(rows.every(x=>x.projectId===projectId),'Wrong Hub project')
  return state
}
function additions(previous,rows) {
  const ids=new Set(rows.map(x=>x.id))
  check(previous.every(x=>ids.has(x.id)),'Published records disappeared. Review manually.')
  return rows.length-previous.length
}
function conflicts(source,rows) {
  const blocked=new Set(source.excludedEvents),events=new Map()
  for (const {id,entry} of rows) if (entry.type==='note') events.set(entry.eventId,id)
  for (const [id,entry] of source.local) {
    if (entry.type==='note' && events.has(entry.eventId) && events.get(entry.eventId)!==id) blocked.add(entry.eventId)
  }
  return new Set([...blocked].filter(event=>events.has(event)))
}
function info(state,source) {
  const {projectId,head,pending,items}=state
  const blocked=conflicts(source,items)
  const view=knowledgeView(source.knowledge,items)
  return {projectId,branch,head,pending:pending.length,received:items.length,conflicts:blocked.size+view.conflicts.size,
    stale:pending.filter(id=>state.grant!==source.grant || !source.local.has(id) || view.verdict(id,source.local.get(id))!=='active').length}
}
function refresh(file,config) {
  const state=load(file)
  return remote(config,state.head,(head,items)=>{
    config.guard()
    const pulled=additions(state.items,items)
    save(file,{head,pending:[],items,checkedAt:Date.now()})
    return {branch:config.branch,head,received:items.length,pulled}
  })
}
function sync(file,state,source,o,config) {
  const {projectId}=state
  return remote(config,state.head,(head,remote,push)=>{
    config.guard()
    const items=remote.filter(x=>x.projectId===projectId)
    const pulled=additions(state.items,items)
    const blocked=conflicts(source,items)
    const published=new Set(items.map(x=>x.id))
    const view=knowledgeView(source.knowledge,items)
    const batch=[]
    for (const id of state.pending) {
      const entry=source.local.get(id)
      if (state.grant!==source.grant || !entry || published.has(id) || blocked.has(entry.eventId) || view.verdict(id,entry)!=='active') continue
      batch.push({id,projectId,entry})
    }
    const sort=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0
    const guard=()=>{
        config.guard()
        const current=approvedSource({...o,includeAssets:!!state.pending.length,includeKnowledge:!!state.pending.length})
        check(digest([currentProfile().epoch,current.epoch,config.profile])===source.grant,'Publication approval changed')
        check(digest(load(file,projectId))===digest(state) && current.root===source.root &&
          current.bindingRevision===source.bindingRevision && current.revision===source.revision &&
          batch.every(row=>current.local.has(row.id)),'Changed Hub publication scope')
    }
    const next=batch.length?push([...remote,...batch].sort(sort),guard):head
    return mapResult(next,head=>{
      if(config.provider==='webdav')guard()
      for (const row of batch) published.add(row.id)
      const updated={projectId,head,checkedAt:Date.now(),grant:state.grant,items:[...items,...batch].sort(sort),pending:state.pending.filter(id=>!published.has(id))}
      if (digest(updated)!==digest(state)) save(file,updated)
      return {...info(updated,source),pushed:batch.length,pulled}
    })
  })
}
// A read-only Hub refresh and a project sync produce independent snapshots.
// Only the selected project's rows may enter a search. Prefer the snapshot
// containing the other one, and refuse divergent histories.
function cachedProject(state,config,projectId){
  const mirror=load(config.mirror)
  const scoped=mirror.items.filter(row=>row.projectId===projectId)
  const covers=(a,b)=>{
    const ids=new Set(a.map(item=>item.id))
    return b.every(item=>ids.has(item.id))
  }
  const globalCovers=covers(scoped,state.items),localCovers=covers(state.items,scoped)
  check(globalCovers||localCovers,'HUB_CONFLICT')
  // A queue change may touch a receipt without refreshing it. Unknown
  // verification age is deliberately reported as stale for legacy receipts.
  const useGlobal=mirror.head&&globalCovers&&(!state.head||!localCovers||
    (mirror.checkedAt??0)>=(state.checkedAt??0))
  const chosen=useGlobal?{...state,head:mirror.head,items:scoped,checkedAt:mirror.checkedAt}:state
  const age=Date.now()-chosen.checkedAt
  const cache=!chosen.head?'empty':!Number.isSafeInteger(chosen.checkedAt)||age<0||age>86400000?'stale':'snapshot'
  return {chosen,cache}
}
function review(file,state,source,op,o,page,config) {
  const target=config.url
  const {projectId}=o
  const status=info(state,source)
  if (op==='git_status') return {...status,pendingIds:state.pending}
  const blocked=conflicts(source,state.items)
  const view=knowledgeView(source.knowledge,state.items)
  if (op==='git_query') {
    check(o.query===undefined || typeof o.query==='string','Invalid query')
    const items=state.items.filter(row=>!blocked.has(row.entry.eventId)
      && (view.verdict(row.id,row.entry)==='active'||(o.history && view.verdict(row.id,row.entry)==='superseded'))
      && (!o.entryId||row.id===o.entryId)&&JSON.stringify(row.entry).toLowerCase().includes((o.query||'').toLowerCase()))
    return {...status,verified:false,...page(o.terms?rank(items,o.terms,documentText):items,o)}
  }
  if (op!=='git_preview') check(Array.isArray(o.ids) && o.ids.length && o.ids.length<=100 &&
    o.ids.every(validatedId) && new Set(o.ids).size===o.ids.length,'Select 1 to 100 distinct Hub IDs')
  if (op==='git_cancel') {
    check(o.ids.every(id=>state.pending.includes(id)),'Unknown pending ID')
    state.pending=state.pending.filter(id=>!o.ids.includes(id))
  } else {
    const published=new Set(state.items.map(x=>x.id))
    const items=[]
    for (const [id,entry] of source.local) {
      if (published.has(id) || (entry.type==='asset' && !o.includeAssets)) continue
      if (entry.type==='knowledge' && !o.includeKnowledge) continue
      const action=blocked.has(entry.eventId)||view.verdict(id,entry)!=='active'?'conflict':state.pending.includes(id)?'pending':'push'
      const remote=action==='conflict' && entry.type==='knowledge'
        ? state.items.filter(x=>x.entry.type==='knowledge' && x.entry.knowledgeId===entry.knowledgeId)
          .sort((a,b)=>b.entry.version-a.entry.version)[0]
        : undefined
      items.push({id,entry,action,...(remote?{remote}:{})})
    }
    const now=Date.now()
    const issued=o.previewId===undefined?now:Number(String(o.previewId).split('.')[0])
    check(Number.isSafeInteger(issued) && issued<=now && issued+900000>now,'Expired public preview')
    const previewId=issued+'.'+digest([target,branch,file,source.root,projectId,state,source.bindingRevision,
      source.grant,!!o.includeKnowledge,!!o.includeAssets,o.includeAssets?source.revision:null,items,issued])
    if (o.previewId!==undefined || op==='git_queue') check(o.previewId===previewId,'Changed public preview')
    if (op==='git_preview') return {...status,target,public:true,previewId,skipped:source.skipped,
      expires:new Date(issued+900000).toISOString(),...page(items,o)}
    check(o.public===true && o.ids.every(id=>items.some(item=>item.id===id && item.action==='push')),
      'Explicit public approval of each available ID required')
    check(!state.pending.length || state.grant===source.grant,'Cancel previous pending IDs and obtain new public approval')
    state.grant=source.grant
    state.pending.push(...o.ids)
  }
  save(file,state)
  return info(state,source)
}

export function hub(op,o,page,gitPath) {
  check(Object.hasOwn(fields,op),'Unknown Hub command')
  const global=['git_refresh','git_profile','git_configure','git_probe','git_init'].includes(op)
  const allowed=[...fields[op],...(global?[]:['root','projectId'])]
  check(Object.keys(o).every(k=>allowed.includes(k)),'Unexpected Hub parameter')
  check(o.includeAssets===undefined || typeof o.includeAssets==='boolean','Expected includeAssets boolean')
  check(o.includeKnowledge===undefined || typeof o.includeKnowledge==='boolean','Expected includeKnowledge boolean')
  check(o.history===undefined || typeof o.history==='boolean','Expected history boolean')
  const write=fields[op].includes('confirm')
  if (write) check(o.confirm===true,'Explicit Hub confirmation required')
  const {base,file:profileFile,config,epoch,needsCorrection}=currentProfile()
  if (op==='git_profile') return config?{configured:true,...config}:{configured:false,branch,...(needsCorrection?{needsCorrection:true}:{})}
  const expected=active=>check(o.expectedProfile===undefined || o.expectedProfile===(active?.profile??''),'Hub profile changed')
  const guard=()=>{
    const current=currentProfile()
    check(current.config?.profile===config?.profile&&current.epoch===epoch,'Hub profile changed')
  }
  const test=target=>target.provider==='webdav'?probeDav(target):probe(target)
  if (op==='git_configure'||op==='git_probe'&&o.url!==undefined) {
    const next=profileFor(base,o.url,o.keyPath,o.provider,o.credentialRef)
    checkKey(next.keyPath)
    if(op==='git_probe'){
      check(typeof o.expectedProfile==='string','Expected current profile')
      expected(config)
      return mapResult(test({...next,gitPath,guard}),out=>{guard();return out})
    }
    return exclusive(profileFile,()=>{
      const active=currentProfile()
      expected(active.config)
      save(profileFile,{url:next.url,keyPath:next.keyPath,provider:next.provider,credentialRef:next.credentialRef,epoch:next.profile===active.config?.profile?active.epoch:randomUUID()})
      return next
    })
  }
  check(config,op==='git_query'&&(o.terms||o.entryId)?'HUB_NOT_CONFIGURED':'Configure the knowledge repository first')
  expected(config)
  if (gitPath) config.gitPath=gitPath
  config.guard=guard
  if (op==='git_probe'){
    check(['provider','keyPath','credentialRef'].every(key=>o[key]===undefined),'Expected candidate URL')
    return mapResult(test(config),out=>{guard();return out})
  }
  if (fields[op].includes('profile')) check(o.profile===config.profile,'Hub profile changed')
  if (op==='git_init') {
    check(o.public===true,'Confirm public repository initialization')
    return config.provider==='webdav'?bootstrapDav(config):bootstrap(config,guard)
  }
  const dir=directory(path.dirname(config.mirror))
  if (global) return exclusive(config.mirror,()=>refresh(config.mirror,config))
  const {root,indexKey}=approvedSource(o)
  const file=path.join(dir,indexKey+'.json')
  const task=()=>{
    const state=load(file,o.projectId)
    const source=approvedSource({...o,includeAssets:!!o.includeAssets || !!state.pending.length,
      includeKnowledge:!!o.includeKnowledge || !!state.pending.length})
    source.grant=digest([epoch,source.epoch,config.profile])
    check(source.root===root,'Project moved during review')
    if(op==='git_query'&&(o.terms||Object.hasOwn(o,'entryId'))){
      if(Object.hasOwn(o,'entryId'))check(validatedId(o.entryId)&&typeof o.entryId==='string'&&!o.terms,'INVALID_INPUT')
      check(!o.history&&!o.query,'INVALID_INPUT')
      const {chosen,cache}=cachedProject(state,config,o.projectId)
      const result=review(file,chosen,source,op,o,page,config)
      const current=currentProfile()
      check(current.config?.profile===config.profile&&current.epoch===epoch,'STALE_AUTHORIZATION')
      return {...result,profile:config.profile,branch:config.branch,cache}
    }
    const result=op==='git_run'?sync(file,state,source,o,config):review(file,state,source,op,o,page,config)
    return mapResult(result,out=>({...out,profile:config.profile,branch:config.branch}))
  }
  return write?exclusive(file,task):task()
}
