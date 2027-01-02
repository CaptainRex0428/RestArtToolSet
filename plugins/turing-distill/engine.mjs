import {indexProjection,projectionId} from './workflow-projection.mjs'
import {templatePolicy,workflowReview,rejectCopies} from './template.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {check,slug,digest,hash,keys,parse,json,context,store,stat,atomic,version,manifest} from './scope.mjs'
import {randomUUID} from 'node:crypto'
import {tempRoot} from './temp-root.mjs'
import {outputPath,outputRead,localFile,vault,under} from './scope.mjs'
import {enabled} from './installed.mjs'
import {inspect} from './inspect.mjs'
import {independentPlan,candidateReview,candidatePlan,recordPlan,search,selectedRecord,publicationCheck} from './records.mjs'
import {locator,loadIndex,problems,status,portable,privateState} from './index.mjs'
import {adapt} from './adapt.mjs'
import {structurePolicy} from './project-structure.mjs'
import {classify,arrangement,prepareCatalog,applyCatalog,resolveGroup} from './extraction.mjs'
import {extractionPlan} from './records.mjs'
import {directionStatus,directionPlan,projectDirections,classifySubject} from './direction-state.mjs'

const ttl=15*60_000
const encode=s=>s===null?null:hash(s)
// PowerShell and MCP clients can reorder JSON object keys between calls.
// Preserve array order and exact field values, including all source text.
function ordered(value,depth=0){
  check(depth<24)
  if(Array.isArray(value))return value.map(item=>ordered(item,depth+1))
  if(!value||typeof value!=='object')return value
  return Object.fromEntries(Object.keys(value).sort().map(k=>[k,ordered(value[k],depth+1)]))
}
const fixed=['root','projectId']
const fields={
  direction:['paths','direction'],solution:['excludeWorkflow','visibility','template','paths','citations','designRef','solution'],
  record:['excludeWorkflow','visibility','template','record','paths','citations','designRef'],candidate:['excludeWorkflow','visibility','template','candidate','paths','citations','designRef'],
  adapt:['paths','pack','overlay','designRef'],update:['body','overlay','designRef'],extract:['paths','citations','designRef'],rollback:[]
}
function verifyDesign(ctx,designRef){
  if(designRef===undefined)return
  keys(designRef,['designId','version','contentId'])
  check(typeof designRef.designId==='string'&&/^[\w.-]{1,80}$/.test(designRef.designId)&&digest(designRef.contentId)&&
    Number.isSafeInteger(designRef.version)&&designRef.version>0,'INVALID_DESIGN_REFERENCE')
  const installed=enabled('keeper')
  check(installed,'KEEPER_UNAVAILABLE')
  const call=options=>{
    const child=spawnSync(process.execPath,[installed.file,'design_context'],{
      cwd:path.dirname(installed.file),windowsHide:true,timeout:5000,encoding:'utf8',maxBuffer:256*1024,
      env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''},
      input:JSON.stringify({root:ctx.root,projectId:ctx.projectId,designId:designRef.designId,...options})
    })
    check(child.status===0,'KEEPER_DENIED')
    const item=parse(child.stdout).items?.[0]
    check(item?.contentId===designRef.contentId&&item.version===designRef.version,'STALE_DESIGN_REFERENCE')
    return item
  }
  const prior=call({})
  const current=call({paths:[...new Set(prior.citations.map(c=>c.path))]})
  check(current.freshness==='current'&&!['retired','conflict'].includes(current.finding),'STALE_DESIGN_REFERENCE')
}
function journal(ctx){
  const file=path.join(store(ctx),'undo.json')
  const info=stat(file)
  if(!info)return null
  check(info.isFile()&&info.nlink===1&&info.size<24*1024*1024,'INVALID_RECOVERY')
  const undo=parse(fs.readFileSync(file,'utf8'))
  check(undo?.projectId===ctx.projectId&&undo.rootKey===hash(ctx.root)&&Array.isArray(undo.files)&&undo.files.length<=32,'INVALID_RECOVERY')
  return undo
}
function plan(input,ctx,expiresAt){
  input=ordered(input)
  const {action,id,designRef}=input
  const policy=structurePolicy(ctx.root,ctx.projectId)
  check(Object.hasOwn(fields,action)&&slug(id),'INVALID_ACTION')
  keys(input,[...fixed,'action','id',...fields[action]])
  if(['adapt','update'].includes(action))check(policy.effective,'STRUCTURE_DISABLED')
  verifyDesign(ctx,designRef)
  const {value:index,raw,personal}=loadIndex(ctx)
  const beforeIndex=encode(personal)
  const undo=journal(ctx)
  if(undo)check(undo.index===beforeIndex,'STALE_INDEX')
  const writes=[]
  let validateOutput,workflow,projection={}
  function put(file,after,expected=null){
    // No active evidence may be rewritten through a manual update, a
    // regenerated group, or a redundant output chosen as an input.
    if(action!=='rollback'&&!localFile(file)){
      const key=v=>process.platform==='win32'?v.toLowerCase():v
      check(!index.records.some(r=>r.provenance.some(s=>key(s.path)===key(file)))&&
        !Array.from(inspected?.files.values()??[]).some(s=>key(s.path)===key(file)),'EVIDENCE_PROTECTED')
    }
    if(validateOutput&&file!==vault){
      check(localFile(file),'UNSAFE_TEMPLATE')
      validateOutput(file)
      validateOutput(after)
    }
    const current=outputRead(ctx,file,true)
    check(encode(current)===expected,'FILE_CONFLICT')
    if(after===current)return
    check(after===null||Buffer.byteLength(after)<=1048576,'OUTPUT_LIMIT')
    check(!writes.some(w=>w.path===file),'DUPLICATE_OUTPUT')
    writes.push({path:file,before:current,after})
  }
  let inspected,extraction,group,catalog,assessment
  if(action==='rollback'){
    check(undo&&undo.id===id&&undo.files.length>0,'NO_ROLLBACK')
    if(undo.catalog)catalog=prepareCatalog(ctx,null,undo.catalog)
    for(const old of undo.files){
      check(typeof old.path==='string'&&(localFile(old.path)||old.path===manifest||
        old.path==='.restart/distill/groups/'+hash(id).slice(0,24)+'.md'||
        index.capabilities.some(c=>c.id===id&&((c.source==='project'&&old.path===c.master)||
          old.path===c.overlay||c.entries.some(e=>e.path===old.path))))&&digest(old.sha256)&&
        (old.before===null||typeof old.before==='string'),'INVALID_RECOVERY')
      if(old.path===vault&&old.before&&index.records.some(row=>row.id===id&&row.visibility==='private')){
        const prior=parse(old.before)
        for(const row of prior.records)if(row.id===id)row.visibility='private'
        put(old.path,json(prior),old.sha256)
      }else put(old.path,old.before,old.sha256)
    }
  }else{
    check(!problems(ctx,index,action==='update'?id:'').length,'STALE_INDEX')
    if(input.paths!==undefined){
      inspected=inspect(ctx,input.paths)
      const privateWorkflow=action==='candidate'&&input.candidate?.kind==='skill'&&input.visibility==='private'&&
        process.env.TURING_DISTILL_PRIVATE_PROJECT===ctx.projectId
      const flagged=inspected.report.issues.some(i=>i.reason==='sensitive')
      check(inspected.selected.length>0&&(!flagged||privateWorkflow),'UNSAFE_SOURCE')
      if(privateWorkflow)workflow=workflowReview(input,inspected,flagged)
      if(input.template!==undefined)validateOutput=templatePolicy(ctx,input,inspected,!!workflow)
      else extraction=classify(ctx,inspected,projectDirections(ctx,index))
    }
    if(action==='direction'){
      check(inspected,'INVALID_SOURCE')
      assessment=directionPlan(ctx,input,index,inspected,put)
    }else if(['record','candidate','extract','solution'].includes(action)){
      check(inspected&&!index.capabilities.some(c=>c.id===id),'INVALID_SOURCE')
      const planner={solution:independentPlan,record:recordPlan,candidate:candidatePlan,extract:extractionPlan}[action]
      check(input.visibility===undefined||['public','private'].includes(input.visibility),'INVALID_VISIBILITY')
      check(input.excludeWorkflow===undefined||typeof input.excludeWorkflow==='boolean')
      check(!index.records.some(r=>r.workflow?.sha256&&projectionId(ctx,r)===id),'NAME_CONFLICT')
      const previous=index.records.filter(r=>r.id===id)
      if(workflow)check(previous.every(row=>row.visibility==='private'),'NAME_CONFLICT')
      const restricted=action==='extract'||input.visibility==='private'||previous.some(r=>r.visibility!=='public')
      const visibility=restricted?'private':'public'
      let saved=planner(input,index,inspected,put,extraction?.report)
      if(workflow)rejectCopies(input,inspected)
      if(action!=='extract'){
        const latest=index.records.findLast(r=>r.id===id)
        if(saved)latest.visibility=visibility
        const rawOutput=writes.find(w=>w.path===latest.path)?.after??outputRead(ctx,latest.path)
        const excluded=input.excludeWorkflow??previous.at(-1)?.workflow?.excluded
        const result=indexProjection(ctx,index,latest,rawOutput,excluded)
        projection=result.detail
        if(result.changed)saved=true
        if(restricted)for(const row of previous){
          if(row.visibility!=='private'){row.visibility='private';saved=true}
        }
      }
      if(!validateOutput&&action==='candidate')assessment=classifySubject(projectDirections(ctx,index),{
        id,name:id,kind:input.candidate.kind,description:input.candidate.description,features:[]})
      // A narrative document must remain private even if the project allows reorganization.
      if(!validateOutput&&action!=='solution'&&!(action==='record'&&input.record.document)){
        if(policy.effective)group=arrangement(ctx,inspected,extraction.report,id,put,index)
        catalog=prepareCatalog(ctx,extraction)
      }
      if(!saved&&!writes.length&&!catalog)return {status:'unchanged',visibility,...projection,...(action==='candidate'?{review:{...candidateReview(input.candidate),...(workflow?{workflow}:{})}}:{}),structure:policy,classification:extraction?.report,group}
    }else{
      check(action==='update'||input.pack||inspected,'INVALID_SOURCE')
      if(inspected)check(inspected.selected.every(s=>extraction.report.files.some(r=>s.path===r.path&&r.category==='project')),'UNSAFE_ENTRY')
      if(!adapt(ctx,input,index,inspected,put))return {status:'unchanged'}
      put(manifest,json(portable(index)),encode(raw))
    }
    index.revision++
    check(index.records.length<=512&&index.capabilities.length<=512,'INDEX_LIMIT')
    put(vault,json(privateState(ctx,index)),beforeIndex)
  }
  const sources=inspected?.report.files.map(({path,sha256})=>({path,sha256}))??[]
  const fingerprinted=hash(JSON.stringify([version,ctx.root,ctx.epoch,store(ctx),encode(raw),expiresAt,input,sources,writes,
    policy.stamp,extraction?.report,group,catalog?.summary,assessment,...(workflow?[workflow]:[])]))
  const binding=index.capabilities.find(row=>row.id===id&&row.source==='pack')
  const record=action!=='rollback'&&index.records.findLast(row=>row.id===id)
  const preview={...projection,...(record?{index:{visibility:record.visibility??'unmarked',locator:locator(record),type:record.type,sha256:record.sha256,version:record.version}}:{}),
    ...(action==='solution'?{review:{status:'needs-review',execution:'not-run',verified:false}}:{}),status:'preview',projectId:ctx.projectId,id,action,target:'project',storage:writes.every(w=>localFile(w.path))?'private':'project',expiresAt,previewId:fingerprinted,
    ...(binding&&action!=='rollback'?{pack:{pluginId:binding.pluginId,skillId:binding.skillId,
      version:binding.version,fingerprint:binding.fingerprint,packageFingerprint:binding.packageFingerprint}}:{}),
    changes:writes.filter(w=>w.path!==vault).map(w=>({path:w.path,before:encode(w.before),after:encode(w.after),content:w.path===manifest?undefined:w.after})),
    ...(validateOutput?{template:input.template,sourceCount:sources.length}:{sources,issues:inspected?.report.issues??[],designRef}),structure:policy,classification:extraction?.report,group,catalog:catalog?.summary,
    ...(action==='candidate'?{review:{...candidateReview(input.candidate),...(workflow?{workflow}:{})}}:{}),assessment,...(action==='direction'?{marketActive:false,scope:'project'}:{})}
  return {preview,writes,catalog,policy,sources}
}
function commit(ctx,input,plan,dir){
  const {writes,catalog,policy,sources}=plan
  const current=()=>{
    ctx.current()
    check(structurePolicy(ctx.root,ctx.projectId).stamp===policy.stamp,'STALE_STRUCTURE')
  }
  const unchanged=()=>{for(const source of sources)check(hash(ctx.read(source.path))===source.sha256,'SOURCE_CHANGED')}
  const last=path.join(dir,'undo.json')
  const recovery={projectId:ctx.projectId,rootKey:hash(ctx.root),id:input.id,index:encode(writes.at(-1).after),
    ...(catalog&&input.action!=='rollback'?{catalog:{revision:catalog.summary.revision+1,install:catalog.summary.install}}:{}),
    files:input.action==='rollback'?[]:writes.map(w=>({path:w.path,before:w.before,sha256:hash(w.after)}))}
  const rollbackFile=path.join(dir,'pending.json')
  const buffer=json(recovery)
  check(Buffer.byteLength(buffer)<24*1024*1024,'RECOVERY_LIMIT')
  check(!stat(rollbackFile),'RECOVERY_REQUIRED')
  fs.writeFileSync(rollbackFile,buffer,{mode:0o600,flush:true,flag:'wx'})
  const done=[]
  let receipt
  try{
    unchanged()
    for(const w of writes){
      current()
      check(outputRead(ctx,w.path,true)===w.before,'SOURCE_CHANGED')
      atomic(outputPath(ctx,w.path,true),w.after)
      done.push(w)
    }
    for(const w of writes)check(outputRead(ctx,w.path,true)===w.after,'VERIFY_FAILED')
    const {value}=loadIndex(ctx)
    if(input.action!=='rollback')check(!problems(ctx,value).length,'VERIFY_FAILED')
    current()
    unchanged()
    if(catalog)receipt=applyCatalog(ctx,catalog)
    fs.renameSync(rollbackFile,last)
    return {status:input.action==='rollback'?'rolled-back':'applied',target:'project',id:input.id,
      ...(plan.preview.workflow?{workflow:plan.preview.workflow}:{}),
      ...(plan.preview.workflowReview?{workflowReview:plan.preview.workflowReview}:{}),
      ...(plan.preview.index?{index:plan.preview.index}:{}),...(plan.preview.review?{review:plan.preview.review}:{}),group:plan.preview.group,classification:plan.preview.classification,structure:policy,catalog:receipt,
      projectId:ctx.projectId,revision:value.revision,paths:writes.filter(w=>w.path!==vault).map(w=>w.path)}
  }catch(error){
    if(receipt)applyCatalog(ctx,prepareCatalog(ctx,null,receipt))
    for(const w of done.reverse()){
      check(outputRead(ctx,w.path,true)===w.after,'RECOVERY_REQUIRED')
      atomic(outputPath(ctx,w.path),w.before)
    }
    fs.unlinkSync(rollbackFile)
    throw error
  }
}
export function run(op,input){
  check(['status','inspect','search','preview','apply'].includes(op)&&input&&typeof input==='object'&&!Array.isArray(input))
  const ctx=context(input,op)
  if(op!=='preview'&&op!=='apply'){
    keys(input,[...fixed,...({status:['directions','direction'],inspect:input.groupId!==undefined?['groupId']:['paths'],search:input.purpose==='publication_check'?['purpose','contentSha256']:input.select!==undefined?['select','purpose']:['query','terms','history','offset','limit','workflowOnly']})[op]])
    if(input.directions!==undefined)check(typeof input.directions==='boolean')
    const group=input.groupId!==undefined?resolveGroup(ctx,loadIndex(ctx).value,input.groupId):null
    const scan=op==='inspect'?inspect(ctx,group?[group.path]:input.paths):null
    const structure=structurePolicy(ctx.root,ctx.projectId)
    const result=scan?{...scan.report,structure,...(group?{aliases:group.aliases}:{}),classification:classify(ctx,scan,projectDirections(ctx,loadIndex(ctx).value)).report}:
      op==='status'&&(input.directions||input.direction!==undefined)?directionStatus(ctx,loadIndex(ctx).value,input):
      op==='status'?{...status(ctx,loadIndex(ctx).value),structure}:
      input.purpose==='publication_check'?publicationCheck(ctx,loadIndex(ctx).value,input.contentSha256):
      input.select!==undefined?selectedRecord(ctx,loadIndex(ctx).value,input,verifyDesign):search(ctx,loadIndex(ctx).value,input)
    ctx.current()
    return result
  }
  if(op==='preview'){
    let filled=false
    if(input.action==='record'&&input.record&&typeof input.record==='object'&&!Array.isArray(input.record)){
      const record={...input.record}
      if(record.document&&record.type===undefined){record.type='method';filled=true}
      if(record.title===undefined||typeof record.title==='string'&&!record.title.trim()){
        const source=record.document?.workflow?.title??record.document?.context??record.steps?.[0]??record.rationale??record.error??record.rules?.[0]?.text
        if(typeof source==='string'){record.title=source.trim().split('\n')[0].slice(0,120).trim();filled=true}
      }
      if(input.id===undefined&&record.title){
        input={...input,id:'doc-'+hash(JSON.stringify([record.type,record.document?.workflow?['workflow',record.document.workflow.id]:record.title])).slice(0,16)}
        filled=true
      }
      if(filled)input={...input,record}
    }
    const result=plan(input,ctx,Date.now()+ttl)
    if(filled&&result.preview)result.preview.input=input
    ctx.current()
    return result.preview??result
  }
  const {confirm,previewId,expiresAt,...fields}=input
  const approved=()=>check(confirm===true&&digest(previewId)&&Number.isSafeInteger(expiresAt)&&
    expiresAt>Date.now()&&expiresAt<=Date.now()+ttl,'APPROVAL_REQUIRED')
  approved()
  const dir=store(ctx,true),lock=path.join(dir,'apply.lock')
  const fd=fs.openSync(lock,'wx',0o600)
  try{
    const result=plan(fields,ctx,expiresAt)
    check(result.preview?.previewId===previewId,'STALE_PREVIEW')
    approved()
    ctx.current()
    // Only a confirmed change uses scratch space. Re-read its anonymous
    // digest list before writing. No body, source path, or undo state here.
    const scratch=tempRoot(ctx.root,ctx.projectId)
    const home=path.dirname(dir)
    check(!under(home,scratch)&&!under(scratch,home),'INVALID_HOME')
    const ticket=path.join(scratch,randomUUID()+'.json')
    const expected=json(result.writes.map(w=>[encode(w.before),encode(w.after)]))
    fs.writeFileSync(ticket,expected,{flag:'wx',mode:0o600})
    try{
      check(stat(ticket)?.isFile()&&stat(ticket).nlink===1&&fs.readFileSync(ticket,'utf8')===expected,'INVALID_TICKET')
      approved()
      return commit(ctx,fields,result,dir)
    }finally{
      if(stat(ticket)?.isFile()&&stat(ticket).nlink===1)fs.unlinkSync(ticket)
    }
  }finally{
    fs.closeSync(fd)
    fs.unlinkSync(lock)
  }
}
