import {rank,documentText} from './task-match.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {siteFor,validBranch} from './hub-branch.mjs'
import {canonical,hash,check} from './scan.mjs'
import {directory,stat,read,approvedSource,digest,identifier,knowledgeView} from './exchange.mjs'
import {projectScope} from './project-policy.mjs'
import {branch,profileFor,currentProfile,checkKey} from './hub-profile.mjs'
import {provenance} from './publication-source.mjs'
import {siteSnapshot} from './hub-site.mjs'
import {branches,withHub,encodeHub,decode,oid,probe,bootstrap} from './hub-git.mjs'
import {withDav,probeDav,bootstrapDav} from './hub-dav.mjs'

import {withFolder,probeFolder,bootstrapFolder} from './hub-folder.mjs'

const adapters=new Map([
  ...['local','smb','sftp'].map(id=>[id,{run:withFolder,probe:probeFolder,init:bootstrapFolder}]),
  ...['api','webdav'].map(id=>[id,{run:withDav,probe:probeDav,init:bootstrapDav}])
])
const remote=(config,prior,task)=>adapters.has(config.provider)?adapters.get(config.provider).run(config,task):withHub(config,prior,task)
const mapResult=(value,fn)=>value instanceof Promise?value.then(fn):fn(value)

const idPattern=/^[a-f0-9]{64}$/
const validatedId=id=>typeof id==='string' && idPattern.test(id)
const deliveryFields=['profile','knowledgeId','version','contentId']
const snapshotTTL=86400000
const fields={
  git_profile:[],git_configure:['defaultBranch','branch','provider','url','keyPath','credentialRef','confirm','expectedProfile'],
  git_probe:['connectionOnly','branch','provider','url','keyPath','credentialRef','expectedProfile'],git_init:['profile','confirm','public'],
  git_status:deliveryFields,
  git_preview:['includeAssets','includeKnowledge','previewId','offset','limit'],
  git_queue:['profile','includeAssets','includeKnowledge','previewId','ids','confirm','public'],
  git_cancel:['profile','ids','confirm'],
  git_run:['profile','confirm'],
  git_query:['query','entryId','terms','history','offset','limit'],
  git_refresh:[...deliveryFields,'root','projectId','confirm']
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
  if(state.uncertain!==undefined){
    const pending=new Set(state.pending)
    check(Array.isArray(state.uncertain) && state.uncertain.length<=pending.size &&
      state.uncertain.every(id=>pending.has(id)) && new Set(state.uncertain).size===state.uncertain.length,'Invalid pending Hub receipt')
  }
  const rows=decode(JSON.stringify({schema:state.catalog===undefined?1:2,items:state.items,catalog:state.catalog}))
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
    stale:pending.filter(id=>state.grant!==source.grant || !source.local.has(id) || view.verdict(id,source.local.get(id))!=='active').length,
    ...(state.uncertain?.length?{unconfirmed:state.uncertain.length}:{})}
}
// The offline lookup needs proof from a completed project run, scoped to this
// target and active grant. Old caches, query hits and queue writes are not proof.
function receiptId(state,source,profile,pushedIds){
  return digest([profile,source.grant,source.indexKey,state.projectId,state.head,state.checkedAt,state.items.map(x=>x.id),pushedIds])
}
const gitTarget=config=>['github','gitlab','ssh'].includes(config.provider)
function gitProof(source,config,id,head,checkedAt,branch,pushed){
  return digest(['push-v1',source.indexKey,source.grant,config.profile,branch,id,head,checkedAt,pushed])
}
function transfer(state,source,config,o){
  const {projectId,profile,knowledgeId,version,contentId}=o
  const result=(status,nextAction)=>{
    const verified=status==='pushed'||status==='already_present'
    return {projectId,profile,knowledgeId,version,contentId,status,verified,pushed:status==='pushed',nextAction,
      ...(verified?{head:state.head,checkedAt:state.checkedAt}:{})}
  }
  const local=source.knowledge.get(knowledgeId)
  if(!local)return result('unknown','请先在 Keeper 核对项目和定稿。')
  if(local.entry.version!==version||local.id!==contentId)
    return result('conflict','当前定稿与所查版本不符。请核对版本和内容编号。')
  if(local.entry.visibility!=='public'||local.entry.validation==='obsolete')
    return result('local_only',local.entry.visibility==='shared'?'此版本仅可通过私有文件夹交换，写入文件夹不代表对方已收到。':'此版本留在项目内，不公开。')
  if(knowledgeView(source.knowledge,state.items).verdict(contentId,local.entry)!=='active')
    return result('conflict','知识库中有其他版本。请核对差异，勿覆盖。')
  if(state.uncertain?.includes(contentId))
    return result('unknown','上次写入未获确认。请先核对目标端，勿直接重发。')
  if(state.pending.includes(contentId))return state.grant===source.grant
    ?result('queued','已排队，尚未确认入库。获准同步后再核对回执。')
    :result('unknown','原授权已失效。请核对目标和队列，重新预览并取得批准。')
  if(!state.items.some(row=>row.id===contentId))
    return result('awaiting_approval','本机没有这条定稿的入库回执。公开前须核对目标、版本并单独批准。')
  if(gitTarget(config)&&state.gitRecords?.[contentId]){
    const {branch,head,checkedAt,pushed,proof}=state.gitRecords[contentId]
    if(!validBranch(branch)||branch!==(config.branch==='HEAD'?config.defaultBranch:config.branch)||
      typeof head!=='string'||!oid.test(head)||!Number.isSafeInteger(checkedAt)||checkedAt<=0||checkedAt>Date.now()||
      typeof pushed!=='boolean'||proof!==gitProof(source,config,contentId,head,checkedAt,branch,pushed))
      return result('unknown','Git 回执与目标或授权不符。请先核对，不要重发。')
    return {...result(pushed?'pushed':'already_present',pushed?'指定分支已接受该版提交。':'同步前目标分支已有同版，未重复推送。'),
      branch,head,checkedAt,gitConfirmed:true}
  }
  const {pushedIds,proof}=state.readback??{}
  const age=Date.now()-state.checkedAt
  if(!state.head||!Number.isSafeInteger(state.checkedAt)||age<0||age>snapshotTTL||
    !Array.isArray(pushedIds)||proof!==receiptId(state,source,profile,pushedIds))
    return result('unknown','回执缺失、过期或授权已变。请获准后核对目标端。')
  const mirror=load(config.mirror)
  if(mirror.head&&mirror.head!==state.head&&mirror.checkedAt>=state.checkedAt&&
    !(config.siteUrl&&mirror.items.some(item=>item.id===contentId)))
    return result('unknown','知识库快照已变化。请获准后重新核对项目回执。')
  return pushedIds.includes(contentId)
    ?result('pushed','上次同步已推送此版本，并从知识库读回核实。')
    :result('already_present','上次核对时，知识库已有此版本，未重复推送。')
}
// A branch receipt proves a transfer, not a website deployment. Explicit
// readbacks are bound to this grant, project, content and observed endpoint.
function kind(config){
  if(['local','smb'].includes(config.provider))return 'local'
  return siteFor(config.url,config.provider)?'site':'remote'
}
function onlineProof(source,config,o,head,checkedAt){
  return digest(['online-v1',kind(config),config.profile,source.grant,source.indexKey,o.projectId,
    o.knowledgeId,o.version,o.contentId,head,checkedAt])
}
function delivery(state,source,config,o){
  const row=transfer(state,source,config,o)
  const targetKind=kind(config)
  const result=(onlineReason,nextAction=row.nextAction)=>({...row,targetKind,onlineSynced:false,onlineReason,nextAction})
  if(row.gitConfirmed)return {...row,targetKind,onlineSynced:true,onlineReason:'confirmed',onlineHead:row.head,onlineCheckedAt:row.checkedAt}
  if(row.status==='conflict')return result('conflict')
  if(row.status==='local_only')return result('local_only')
  if(targetKind==='local')return result('local_only','本机或共享目录只能证明文件可读，无法确认线上知识库已同步。')
  const local=source.knowledge.get(o.knowledgeId)
  if(!local)return result('not_verified')
  const mirror=load(config.mirror)
  const rows=mirror.items.filter(item=>item.projectId===o.projectId)
  if(knowledgeView(source.knowledge,rows).verdict(o.contentId,local.entry)!=='active')
    return result('conflict','线上快照有更新版本或同版差异。请先核对内容，不要重发。')
  const exact=state.online?.[o.contentId]
  const waiting=()=>targetKind==='site'&&row.verified
    ?result('awaiting_site','分支已有该版。请获准后用 sync_git_refresh 核对网站索引。')
    :result('not_verified',row.verified?'旧回执缺少线上核验。请获准后用 sync_git_refresh 逐条核对。':row.nextAction)
  let head,checkedAt
  if(exact!==undefined){
    if(typeof exact?.head!=='string'||!oid.test(exact.head)||!rows.some(item=>item.id===o.contentId)||
      exact.proof!==onlineProof(source,config,o,exact.head,exact.checkedAt))return waiting()
    head=exact.head
    checkedAt=exact.checkedAt
  }else if(targetKind==='remote'&&row.verified&&state.readback.online===digest(['remote-v1',state.readback.proof])){
    head=state.head
    checkedAt=state.checkedAt
  }else if(!row.verified&&state.items.some(item=>item.id===o.contentId)&&Date.now()-state.checkedAt>snapshotTTL){
    return result('stale')
  }else return waiting()
  const age=Date.now()-checkedAt
  if(!Number.isSafeInteger(checkedAt)||checkedAt<=0||age<0||age>snapshotTTL)
    return result('stale','线上核验已过期或时间异常。请获准后用 sync_git_refresh 重新核对。')
  return {...row,status:row.verified?row.status:'unknown',targetKind,onlineSynced:true,onlineReason:'confirmed',
    onlineHead:head,onlineCheckedAt:checkedAt,nextAction:state.pending.includes(o.contentId)?'线上已有同版。本次核验未处理队列，无法确认上次传输结果。不要重发。':row.verified?'已从线上知识库读回这条定稿，版本和内容编号一致。无需重发。':'线上已有同版，无法确认由哪次操作推送。无需重发。'}
}
function refresh(file,config,verifyScope=()=>{}) {
  const state=load(file)
  if(config.siteUrl){
    const verify=()=>{if(config.branch!==branch)check(branches(config).defaultBranch===config.branch,'GIT_BRANCH_CHANGED')}
    verify()
    return siteSnapshot(config).then(({head,items})=>{
      verify()
      config.guard()
      verifyScope()
      const old=new Set(state.items.map(x=>x.id))
      const pulled=items.filter(x=>!old.has(x.id)).length
      const removed=state.items.length+pulled-items.length
      const incremental=row=>row.projectId!=='captainrex-hub'
      additions(state.items.filter(incremental),items.filter(incremental))
      save(file,{head,pending:[],items,catalog:items.catalog,checkedAt:Date.now()})
      return {branch:config.branch,resolvedBranch:config.defaultBranch,head,received:items.length,pulled,removed}
    })
  }
  return remote(config,state.head,(head,items,unused,metadata)=>{
    config.guard()
    verifyScope()
    const pulled=additions(state.items,items)
    if(metadata)config.observe(metadata.defaultBranch)
    save(file,{head,pending:[],items,catalog:items.catalog,checkedAt:Date.now()})
    return {branch:config.branch,head,received:items.length,pulled,...(metadata?{resolvedBranch:metadata.branch}:{})}
  })
}
const grant=(epoch,scope,config)=>digest([epoch,scope,config.profile,...(config.defaultBranch?[config.defaultBranch]:[])])
function sync(file,state,source,o,config,single) {
  const {projectId}=state
  // Never report an earlier success as this run's result after an interruption.
  if(single){
    state.online={...state.online,[single.contentId]:null}
    save(file,state)
  }else if(state.readback){
    delete state.readback
    save(file,state)
  }
  return remote(config,state.head,(head,remote,push,metadata)=>{
    if(metadata){
      check(config.defaultBranch||!state.pending.length||state.grant!==source.grant,'GIT_BRANCH_UNVERIFIED')
      config.observe(metadata.defaultBranch)
      source.grant=grant(currentProfile().epoch,source.epoch,config)
    }
    config.guard()
    const items=remote.filter(x=>x.projectId===projectId)
    const pulled=additions(state.items,items)
    const blocked=conflicts(source,items)
    const published=new Set(items.map(x=>x.id))
    const view=knowledgeView(source.knowledge,items)
    const batch=[],uncertain=new Set(state.uncertain)
    for (const id of single?[single.contentId]:state.pending) {
      const entry=source.local.get(id)
      if (uncertain.has(id) || (!single&&state.grant!==source.grant) || !entry || published.has(id) || blocked.has(entry.eventId) || view.verdict(id,entry)!=='active') continue
      batch.push({id,projectId,entry})
    }
    if(single){
      const id=single.contentId,entry=source.local.get(id)
      check(entry?.type==='knowledge'&&entry.visibility==='public'&&view.verdict(id,entry)==='active','PUBLICATION_CONFLICT')
      check(!state.pending.includes(id)||state.grant===source.grant,'STALE_AUTHORIZATION')
      check(published.has(id)||batch.length===1,'PUBLICATION_UNCERTAIN')
    }
    const sort=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0
    const guard=()=>{
        config.guard()
        single?.guard()
        projectScope(source.root,projectId,'knowledge',undefined,'git_run')
        const current=approvedSource({...o,includeAssets:!!state.pending.length,includeKnowledge:!!single||!!state.pending.length})
        check(grant(currentProfile().epoch,current.epoch,config)===source.grant,'Publication approval changed')
        check(digest(load(file,projectId))===digest(state) && current.root===source.root &&
          current.bindingRevision===source.bindingRevision && current.revision===source.revision &&
          batch.every(row=>current.local.has(row.id)),'Changed Hub publication scope')
    }
    const verifySources=()=>{
      for(const {entry} of batch)if(entry.type==='knowledge'&&!single)
        provenance({root:source.root,projectId},entry,source.indexKey)
    }
    const knowledgeIds=batch.filter(row=>row.entry.type==='knowledge').map(row=>row.id)
    const beforeWrite=()=>{
      guard()
      if(single)single.beforeWrite()
      else verifySources()
      if(knowledgeIds.length&&(!single||state.pending.includes(single.contentId))){
        // Write ahead of the only outbound write. An ambiguous attempt may be
        // reconciled on the next fetch but cannot be sent again on this grant.
        state.uncertain=[...uncertain,...knowledgeIds]
        save(file,state)
        guard()
      }
    }
    const next=batch.length?push([...remote,...batch].sort(sort),beforeWrite,guard,single):{head,written:false}
    return mapResult(next,({head,written})=>{
      if(written&&metadata)single?.accepted?.(head,metadata.branch,Date.now())
      try{
      guard()
      for (const row of batch) published.add(row.id)
      const catalog=JSON.parse(encodeHub([...remote,...batch].sort(sort),remote.catalog,single)).catalog
      const scope=new Set([...items,...batch].map(r=>r.id))
      const entries=catalog.entries.filter(e=>scope.has(e.id))
      const used=new Set(entries.flatMap(e=>e.tags))
      const updated={projectId,head,checkedAt:Date.now(),grant:state.grant,items:[...items,...batch].sort(sort),pending:state.pending.filter(id=>single&&id!==single.contentId||!published.has(id))}
      if(metadata){
        updated.gitRecords={...state.gitRecords}
        for(const {id,entry} of updated.items){
          if(entry.type!=='knowledge'||single&&id!==single.contentId)continue
          const pushed=written&&knowledgeIds.includes(id)
          const branch=metadata.branch
          const prior=state.gitRecords?.[id]
          if(!pushed&&prior?.pushed===true&&prior.branch===branch&&
            prior.proof===gitProof(source,config,id,prior.head,prior.checkedAt,branch,true))continue
          updated.gitRecords[id]={branch,head,checkedAt:updated.checkedAt,pushed,
            proof:gitProof(source,config,id,head,updated.checkedAt,branch,pushed)}
        }
      }
      // A branch run cannot renew or invalidate an independent site observation.
      updated.catalog={schema:1,indexSha256:hash(JSON.stringify({schema:1,items:updated.items})),
        tags:catalog.tags.filter(t=>used.has(t.id)),entries}
      if(state.online&&(single||kind(config)==='site')){
        updated.online={...state.online}
        if(single)delete updated.online[single.contentId]
      }
      const unresolved=[...uncertain].filter(id=>single&&id!==single.contentId||!published.has(id))
      if(unresolved.length)updated.uncertain=unresolved
      if(updated.items.some(row=>row.entry.type==='knowledge')){
        const pushedIds=written?knowledgeIds:[]
        updated.readback={pushedIds,proof:receiptId(updated,source,config.profile,pushedIds)}
        if(kind(config)==='remote')updated.readback.online=digest(['remote-v1',updated.readback.proof])
      }
      if (digest(updated)!==digest(state)) save(file,updated)
      return {...info(updated,source),...(metadata?{resolvedBranch:metadata.branch}:{}),pushed:written?batch.length:0,pulled,checkedAt:updated.checkedAt,
        nextAction:'请用 sync_git_status 逐条核对定稿回执。推送总数无法说明具体哪条已入库。'}
      }catch(error){
        if(!written||!metadata)throw error
        return {projectId,head,resolvedBranch:metadata.branch,pushed:batch.length,warning:'LOCAL_RECEIPT_FAILED'}
      }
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
  const chosen=useGlobal?{...state,head:mirror.head,items:scoped,catalog:mirror.catalog,checkedAt:mirror.checkedAt}:state
  const age=Date.now()-chosen.checkedAt
  const cache=!chosen.head?'empty':!Number.isSafeInteger(chosen.checkedAt)||age<0||age>snapshotTTL?'stale':'snapshot'
  return {chosen,cache}
}
function review(file,state,source,op,o,page,config) {
  const target=config.url
  const {projectId}=o
  const status=info(state,source)
  if (op==='git_status') {
    const receipt=o.contentId?{targetKind:kind(config),delivery:delivery(state,source,config,o)}:{}
    if(receipt.delivery?.verified||receipt.delivery?.onlineSynced){
      projectScope(source.root,projectId,'knowledge',undefined,'git_status')
      const current=approvedSource(o)
      check(current.epoch===source.epoch&&current.indexKey===source.indexKey&&current.bindingRevision===source.bindingRevision&&
        current.knowledge.get(o.knowledgeId)?.id===o.contentId&&digest(load(file,projectId))===digest(state),'STALE_AUTHORIZATION')
    }
    config.guard()
    return {...status,pendingIds:state.pending,...receipt}
  }
  const blocked=conflicts(source,state.items)
  const view=knowledgeView(source.knowledge,state.items)
  if (op==='git_query') {
    check(o.query===undefined || typeof o.query==='string','Invalid query')
    const meta=new Map(state.catalog?.entries.map(e=>[e.id,[e.topic,e.project,e.series,e.format,e.author,e.sourceVersion,...e.tags].join(' ')]))
    const text=row=>documentText(row)+' '+(meta.get(row.id)||'')
    const items=state.items.filter(row=>!blocked.has(row.entry.eventId)
      && (view.verdict(row.id,row.entry)==='active'||(o.history && view.verdict(row.id,row.entry)==='superseded'))
      && (!o.entryId||row.id===o.entryId)&&(JSON.stringify(row.entry)+' '+(meta.get(row.id)||'')).toLowerCase().includes((o.query||'').toLowerCase()))
    return {...status,verified:false,...page(o.terms?rank(items,o.terms,text):items,o)}
  }
  if (op!=='git_preview') check(Array.isArray(o.ids) && o.ids.length && o.ids.length<=100 &&
    o.ids.every(validatedId) && new Set(o.ids).size===o.ids.length,'Select 1 to 100 distinct Hub IDs')
  if (op==='git_cancel') {
    check(o.ids.every(id=>state.pending.includes(id)),'Unknown pending ID')
    state.pending=state.pending.filter(id=>!o.ids.includes(id))
    if(state.uncertain)state.uncertain=state.uncertain.filter(id=>!o.ids.includes(id))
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
    const previewId=issued+'.'+digest([target,config.branch,file,source.root,projectId,state,source.bindingRevision,
      source.grant,!!o.includeKnowledge,!!o.includeAssets,o.includeAssets?source.revision:null,items,issued])
    if (o.previewId!==undefined || op==='git_queue') check(o.previewId===previewId,'Changed public preview')
    if (op==='git_preview') return {...status,target,public:true,previewId,skipped:source.skipped,
      expires:new Date(issued+900000).toISOString(),...page(items,o)}
    check(o.public===true && o.ids.every(id=>items.some(item=>item.id===id && item.action==='push')),
      'Explicit public approval of each available ID required')
    check(!state.pending.length || state.grant===source.grant,'Cancel previous pending IDs and obtain new public approval')
    for(const id of o.ids){
      const entry=source.local.get(id)
      if(entry.type==='knowledge')provenance({root:source.root,projectId},entry,source.indexKey)
    }
    state.grant=source.grant
    state.pending.push(...o.ids)
  }
  save(file,state)
  return {...info(state,source),...(op==='git_queue'&&o.includeKnowledge?
    {nextAction:'已加入本机队列。同步获准后，再用 sync_git_status 核对每条定稿的回执。'}:{})}
}

export function hub(op,o,page,gitPath,single) {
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
    check(current.config?.profile===config?.profile&&current.epoch===epoch&&current.config?.defaultBranch===config?.defaultBranch,'Hub profile changed')
  }
  check(o.connectionOnly===undefined||typeof o.connectionOnly==='boolean','Invalid connectionOnly')
  const test=target=>adapters.has(target.provider)?adapters.get(target.provider).probe(target):probe(target,o.connectionOnly)
  if (op==='git_configure'||op==='git_probe'&&o.url!==undefined) {
    const candidate=def=>profileFor(base,o.url,o.keyPath,o.provider,o.credentialRef,o.branch,def)
    let next=candidate()
    checkKey(next.keyPath)
    if(op==='git_probe'){
      check(typeof o.expectedProfile==='string','Expected current profile')
      expected(config)
      return mapResult(test({...next,gitPath,guard}),out=>{guard();return out})
    }
    return exclusive(profileFile,()=>{
      const active=currentProfile()
      expected(active.config)
      if(o.branch||o.defaultBranch!==undefined){
        check(next.defaultBranch!==undefined,'GIT_BRANCH')
        const def=branches({...next,gitPath}).defaultBranch
        check(o.defaultBranch===undefined||o.defaultBranch===def,'GIT_BRANCH_CHANGED')
        next=candidate(def)
      }
      else if(next.profile===active.config?.profile&&active.config.defaultBranch)next=candidate(active.config.defaultBranch)
      save(profileFile,{...(next.defaultBranch!==undefined?{branch:o.branch||'',defaultBranch:next.defaultBranch}:{}),url:next.url,keyPath:next.keyPath,provider:next.provider,credentialRef:next.credentialRef,epoch:next.profile===active.config?.profile&&next.defaultBranch===active.config.defaultBranch?active.epoch:randomUUID()})
      return next
    })
  }
  check(config,op==='git_query'&&(o.terms||o.entryId)?'HUB_NOT_CONFIGURED':'Configure the knowledge repository first')
  expected(config)
  if (gitPath) config.gitPath=gitPath
  config.guard=guard
  config.observe=def=>{
    if(config.defaultBranch===def)return
    check(!config.defaultBranch,'GIT_BRANCH_CHANGED')
    exclusive(profileFile,()=>{
      guard()
      const raw=JSON.parse(read(profileFile,16384))
      check(!raw.defaultBranch||raw.defaultBranch===def,'GIT_BRANCH_CHANGED')
      save(profileFile,{...raw,defaultBranch:def})
      config.defaultBranch=def
    })
  }
  if (op==='git_probe'){
    check(['branch','provider','keyPath','credentialRef'].every(key=>o[key]===undefined),'Expected candidate URL')
    return mapResult(test(config),out=>{guard();return out})
  }
  const exact=op==='git_refresh'&&['root','projectId','knowledgeId','version','contentId'].some(key=>Object.hasOwn(o,key))
  if(exact){
    check(typeof o.root==='string'&&identifier(o.projectId)&&identifier(o.knowledgeId)&&
      Number.isSafeInteger(o.version)&&o.version>0&&validatedId(o.contentId),'Incomplete online reference')
    check(kind(config)!=='local'&&(kind(config)!=='site'||config.siteUrl),'No online endpoint for this target')
    projectScope(canonical(o.root),o.projectId,'knowledge',undefined,'git_status')
  }
  if(op==='git_status'){
    if(deliveryFields.some(key=>Object.hasOwn(o,key))){
      check(identifier(o.knowledgeId)&&Number.isSafeInteger(o.version)&&o.version>0&&validatedId(o.contentId),
        '请同时提供目标 profile、knowledgeId、version 和 contentId。')
      check(o.profile===config.profile,'Hub profile changed')
    }
  }else if (fields[op].includes('profile')) check(o.profile===config.profile,'Hub profile changed')
  if (op==='git_init') {
    check(o.public===true,'Confirm public repository initialization')
    if(adapters.has(config.provider))return adapters.get(config.provider).init(config,guard)
    const result=bootstrap(config,guard)
    config.observe(result.resolvedBranch)
    return result
  }
  const dir=directory(path.dirname(config.mirror))
  if (global&&!exact) return exclusive(config.mirror,()=>refresh(config.mirror,config))
  const {root,indexKey}=approvedSource(o)
  const file=path.join(dir,indexKey+'.json')
  const task=()=>{
    const state=load(file,o.projectId)
    const source=approvedSource({...o,includeAssets:!!o.includeAssets || !!state.pending.length,
      includeKnowledge:!!single||!!o.includeKnowledge || !!state.pending.length})
    source.grant=grant(epoch,source.epoch,config)
    check(source.root===root,'Project moved during review')
    if(exact)return exclusive(config.mirror,()=>{
      const verify=()=>{
        config.guard()
        projectScope(root,o.projectId,'knowledge',undefined,'git_status')
        const current=approvedSource(o)
        const local=current.knowledge.get(o.knowledgeId)
        check(current.root===root&&current.indexKey===source.indexKey&&current.epoch===source.epoch&&
          current.bindingRevision===source.bindingRevision&&local?.id===o.contentId&&local.entry.version===o.version&&
          local.entry.visibility==='public'&&local.entry.validation!=='obsolete','Invalid online scope')
      }
      verify()
      // Suppress older positives before I/O, including interrupted readbacks.
      state.online={...state.online,[o.contentId]:null}
      save(file,state)
      return mapResult(refresh(config.mirror,config,verify),out=>{
        verify()
        check(digest(load(file,o.projectId))===digest(state),'Changed Hub receipt')
        const {head,checkedAt,items}=load(config.mirror)
        check(head===out.head,'Changed Hub mirror')
        source.grant=grant(epoch,source.epoch,config)
        if(items.some(item=>item.projectId===o.projectId&&item.id===o.contentId)){
          state.online[o.contentId]={head,checkedAt,proof:onlineProof(source,config,o,head,checkedAt)}
          save(file,state)
        }
        return {...out,profile:config.profile,...review(file,state,source,'git_status',o,page,config),branch:config.branch}
      })
    })
    if(op==='git_query'&&config.siteUrl&&!o.terms&&!Object.hasOwn(o,'entryId')){
      const {chosen}=cachedProject(state,config,o.projectId)
      const result=review(file,chosen,source,op,o,page,config)
      config.guard()
      return {...result,profile:config.profile,branch:config.branch}
    }
    if(op==='git_query'&&(o.terms||Object.hasOwn(o,'entryId'))){
      if(Object.hasOwn(o,'entryId'))check(validatedId(o.entryId)&&typeof o.entryId==='string'&&!o.terms,'INVALID_INPUT')
      check(!o.history&&!o.query,'INVALID_INPUT')
      const {chosen,cache}=cachedProject(state,config,o.projectId)
      const result=review(file,chosen,source,op,o,page,config)
      const current=currentProfile()
      check(current.config?.profile===config.profile&&current.epoch===epoch,'STALE_AUTHORIZATION')
      return {...result,profile:config.profile,branch:config.branch,cache}
    }
    const result=op==='git_run'?sync(file,state,source,o,config,single):review(file,state,source,op,o,page,config)
    return mapResult(result,out=>({...out,profile:config.profile,branch:config.branch}))
  }
  return write?exclusive(file,task):task()
}
