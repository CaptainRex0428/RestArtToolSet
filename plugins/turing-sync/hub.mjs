import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {hash,check} from './scan.mjs'
import {directory,stat,read,approvedSource,digest} from './exchange.mjs'
import {branch,profileFor,currentProfile,checkKey} from './hub-profile.mjs'
import {withHub,decode,oid,probe,bootstrap} from './hub-git.mjs'

const idPattern=/^[a-f0-9]{64}$/
const validatedId=id=>typeof id==='string' && idPattern.test(id)
const fields={
  git_profile:[],git_configure:['url','keyPath','confirm'],git_probe:[],git_init:['profile','confirm','public'],
  git_status:[],
  git_preview:['includeAssets','previewId','offset','limit'],
  git_queue:['profile','includeAssets','previewId','ids','confirm','public'],
  git_cancel:['profile','ids','confirm'],
  git_run:['profile','confirm'],
  git_query:['query','offset','limit'],
  git_refresh:['profile','confirm']
}
function exclusive(file,fn) {
  directory(path.dirname(file),true)
  const lock=file+'.lock'
  fs.writeFileSync(lock,'',{flag:'wx',mode:0o600})
  try { return fn() } finally { fs.unlinkSync(lock) }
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
  return {projectId,branch,head,pending:pending.length,received:items.length,conflicts:blocked.size,
    stale:pending.filter(id=>!source.local.has(id)).length}
}
function refresh(file,config) {
  const state=load(file)
  return withHub(config,state.head,(head,items)=>{
    const pulled=additions(state.items,items)
    if (head!==state.head) save(file,{head,pending:[],items})
    return {branch,head,received:items.length,pulled}
  })
}
function sync(file,state,source,o,config) {
  const {projectId}=state
  return withHub(config,state.head,(head,remote,push)=>{
    const items=remote.filter(x=>x.projectId===projectId)
    const pulled=additions(state.items,items)
    const blocked=conflicts(source,items)
    const published=new Set(items.map(x=>x.id))
    const batch=[]
    for (const id of state.pending) {
      const entry=source.local.get(id)
      if (!entry || published.has(id) || blocked.has(entry.eventId)) continue
      batch.push({id,projectId,entry})
    }
    const sort=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0
    if (batch.length) {
      head=push([...remote,...batch].sort(sort),()=>{
        check(currentProfile().config.profile===config.profile,'Hub profile changed')
        const current=approvedSource({...o,includeAssets:true})
        check(digest(load(file,projectId))===digest(state) && current.root===source.root &&
          current.bindingRevision===source.bindingRevision && current.revision===source.revision &&
          batch.every(row=>current.local.has(row.id)),'Changed Hub publication scope')
      })
      for (const row of batch) published.add(row.id)
    }
    const updated={projectId,head,items:[...items,...batch].sort(sort),pending:state.pending.filter(id=>!published.has(id))}
    if (digest(updated)!==digest(state)) save(file,updated)
    return {...info(updated,source),pushed:batch.length,pulled}
  })
}
function review(file,state,source,op,o,page,config) {
  const target=config.url
  const {projectId}=o
  const status=info(state,source)
  if (op==='git_status') return {...status,pendingIds:state.pending}
  const blocked=conflicts(source,state.items)
  if (op==='git_query') {
    check(o.query===undefined || typeof o.query==='string','Invalid query')
    const items=state.items.filter(row=>!blocked.has(row.entry.eventId)
      && JSON.stringify(row.entry).toLowerCase().includes((o.query||'').toLowerCase()))
    return {...status,verified:false,...page(items,o)}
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
      const action=blocked.has(entry.eventId)?'conflict':state.pending.includes(id)?'pending':'push'
      items.push({id,entry,action})
    }
    const now=Date.now()
    const issued=o.previewId===undefined?now:Number(String(o.previewId).split('.')[0])
    check(Number.isSafeInteger(issued) && issued<=now && issued+900000>now,'Expired public preview')
    const previewId=issued+'.'+digest([target,branch,file,source.root,projectId,state,source.bindingRevision,
      !!o.includeAssets,o.includeAssets?source.revision:null,items,issued])
    if (o.previewId!==undefined || op==='git_queue') check(o.previewId===previewId,'Changed public preview')
    if (op==='git_preview') return {...status,target,public:true,previewId,skipped:source.skipped,
      expires:new Date(issued+900000).toISOString(),...page(items,o)}
    check(o.public===true && o.ids.every(id=>items.some(item=>item.id===id && item.action==='push')),
      'Explicit public approval of each available ID required')
    state.pending.push(...o.ids)
  }
  save(file,state)
  return info(state,source)
}

export function hub(op,o,page) {
  check(Object.hasOwn(fields,op),'Unknown Hub command')
  const global=['git_refresh','git_profile','git_configure','git_probe','git_init'].includes(op)
  const allowed=[...fields[op],...(global?[]:['root','projectId'])]
  check(Object.keys(o).every(k=>allowed.includes(k)),'Unexpected Hub parameter')
  check(o.includeAssets===undefined || typeof o.includeAssets==='boolean','Expected includeAssets boolean')
  const write=fields[op].includes('confirm')
  if (write) check(o.confirm===true,'Explicit Hub confirmation required')
  const {base,file:profileFile,config}=currentProfile()
  if (op==='git_profile') return config
  if (op==='git_configure') {
    const next=profileFor(base,o.url,o.keyPath)
    checkKey(next.keyPath)
    return exclusive(profileFile,()=>{
      save(profileFile,{url:next.url,keyPath:next.keyPath})
      return next
    })
  }
  if (op==='git_probe') return probe(config)
  if (fields[op].includes('profile')) check(o.profile===config.profile,'Hub profile changed')
  if (op==='git_init') {
    check(o.public===true,'Confirm public repository initialization')
    return bootstrap(config,()=>check(currentProfile().config.profile===config.profile,'Hub profile changed'))
  }
  const dir=directory(path.dirname(config.mirror))
  if (global) return exclusive(config.mirror,()=>refresh(config.mirror,config))
  const root=approvedSource(o).root
  const file=path.join(dir,hash(root)+'.json')
  const task=()=>{
    const state=load(file,o.projectId)
    const source=approvedSource({...o,includeAssets:!!o.includeAssets || !!state.pending.length})
    check(source.root===root,'Project moved during review')
    const result=op==='git_run'?sync(file,state,source,o,config):review(file,state,source,op,o,page,config)
    return {...result,profile:config.profile}
  }
  return write?exclusive(file,task):task()
}
