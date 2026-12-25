import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {check,slug,digest,hash,keys,parse,json,context,store,stat,atomic,version,manifest} from './scope.mjs'
import {randomUUID} from 'node:crypto'
import {tempRoot} from './temp-root.mjs'
import {outputPath,outputRead,localFile,vault,under} from './scope.mjs'
import {enabled} from './installed.mjs'
import {inspect} from './inspect.mjs'
import {candidatePlan,recordPlan,search,selectedRecord} from './records.mjs'
import {loadIndex,problems,status,portable,privateState} from './index.mjs'
import {adapt} from './adapt.mjs'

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
  record:['record','paths','citations','designRef'],candidate:['candidate','paths','citations','designRef'],
  adapt:['paths','pack','overlay','designRef'],update:['body','overlay','designRef'],rollback:[]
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
  check(Object.hasOwn(fields,action)&&slug(id),'INVALID_ACTION')
  keys(input,[...fixed,'action','id',...fields[action]])
  verifyDesign(ctx,designRef)
  const {value:index,raw,personal}=loadIndex(ctx)
  const beforeIndex=encode(personal)
  const undo=journal(ctx)
  if(undo)check(undo.index===beforeIndex,'STALE_INDEX')
  const writes=[]
  function put(file,after,expected=null){
    const current=outputRead(ctx,file,true)
    check(encode(current)===expected,'FILE_CONFLICT')
    if(after===current)return
    check(after===null||Buffer.byteLength(after)<=1048576,'OUTPUT_LIMIT')
    check(!writes.some(w=>w.path===file),'DUPLICATE_OUTPUT')
    writes.push({path:file,before:current,after})
  }
  let inspected
  if(action==='rollback'){
    check(undo&&undo.id===id&&undo.files.length>0,'NO_ROLLBACK')
    for(const old of undo.files){
      check(typeof old.path==='string'&&(localFile(old.path)||old.path===manifest||
        index.capabilities.some(c=>c.id===id&&((c.source==='project'&&old.path===c.master)||
          old.path===c.overlay||c.entries.some(e=>e.path===old.path))))&&digest(old.sha256)&&
        (old.before===null||typeof old.before==='string'),'INVALID_RECOVERY')
      put(old.path,old.before,old.sha256)
    }
  }else{
    check(!problems(ctx,index,action==='update'?id:'').length,'STALE_INDEX')
    if(input.paths!==undefined){
      inspected=inspect(ctx,input.paths)
      check(inspected.selected.length>0&&!inspected.report.issues.some(i=>i.reason==='sensitive'),'UNSAFE_SOURCE')
    }
    if(action==='record'||action==='candidate'){
      check(inspected&&!index.capabilities.some(c=>c.id===id),'INVALID_SOURCE')
      if(!(action==='record'?recordPlan:candidatePlan)(input,index,inspected,put))return {status:'unchanged'}
    }else{
      check(action==='update'||input.pack||inspected,'INVALID_SOURCE')
      if(!adapt(ctx,input,index,inspected,put))return {status:'unchanged'}
      put(manifest,json(portable(index)),encode(raw))
    }
    index.revision++
    check(index.records.length<=512&&index.capabilities.length<=512,'INDEX_LIMIT')
    put(vault,json(privateState(ctx,index)),beforeIndex)
  }
  const sources=inspected?.report.files.map(({path,sha256})=>({path,sha256}))??[]
  const fingerprinted=hash(JSON.stringify([version,ctx.root,ctx.epoch,store(ctx),encode(raw),expiresAt,input,sources,writes]))
  const binding=index.capabilities.find(row=>row.id===id&&row.source==='pack')
  const preview={status:'preview',projectId:ctx.projectId,id,action,target:'project',storage:writes.every(w=>localFile(w.path))?'private':'project',expiresAt,previewId:fingerprinted,
    ...(binding&&action!=='rollback'?{pack:{pluginId:binding.pluginId,skillId:binding.skillId,
      version:binding.version,fingerprint:binding.fingerprint,packageFingerprint:binding.packageFingerprint}}:{}),
    changes:writes.filter(w=>w.path!==vault).map(w=>({path:w.path,before:encode(w.before),after:encode(w.after),content:w.path===manifest?undefined:w.after})),
    sources,issues:inspected?.report.issues??[],designRef}
  return {preview,writes}
}
function commit(ctx,input,writes,dir){
  const last=path.join(dir,'undo.json')
  const recovery={projectId:ctx.projectId,rootKey:hash(ctx.root),id:input.id,index:encode(writes.at(-1).after),
    files:input.action==='rollback'?[]:writes.map(w=>({path:w.path,before:w.before,sha256:hash(w.after)}))}
  const rollbackFile=path.join(dir,'pending.json')
  const buffer=json(recovery)
  check(Buffer.byteLength(buffer)<24*1024*1024,'RECOVERY_LIMIT')
  check(!stat(rollbackFile),'RECOVERY_REQUIRED')
  fs.writeFileSync(rollbackFile,buffer,{mode:0o600,flush:true,flag:'wx'})
  const done=[]
  try{
    for(const w of writes){
      ctx.current()
      check(outputRead(ctx,w.path,true)===w.before,'SOURCE_CHANGED')
      atomic(outputPath(ctx,w.path,true),w.after)
      done.push(w)
    }
    for(const w of writes)check(outputRead(ctx,w.path,true)===w.after,'VERIFY_FAILED')
    const {value}=loadIndex(ctx)
    if(input.action!=='rollback')check(!problems(ctx,value).length,'VERIFY_FAILED')
    ctx.current()
    fs.renameSync(rollbackFile,last)
    return {status:input.action==='rollback'?'rolled-back':'applied',target:'project',id:input.id,
      projectId:ctx.projectId,revision:value.revision,paths:writes.filter(w=>w.path!==vault).map(w=>w.path)}
  }catch(error){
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
    keys(input,[...fixed,...({status:[],inspect:['paths'],search:input.select!==undefined?['select','purpose']:['query','history','offset','limit']})[op]])
    const result=op==='inspect'?inspect(ctx,input.paths).report:
      op==='status'?status(ctx,loadIndex(ctx).value):
      input.select!==undefined?selectedRecord(ctx,loadIndex(ctx).value,input,verifyDesign):search(ctx,loadIndex(ctx).value,input)
    ctx.current()
    return result
  }
  if(op==='preview'){
    const result=plan(input,ctx,Date.now()+ttl)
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
      return commit(ctx,fields,result.writes,dir)
    }finally{
      if(stat(ticket)?.isFile()&&stat(ticket).nlink===1)fs.unlinkSync(ticket)
    }
  }finally{
    fs.closeSync(fd)
    fs.unlinkSync(lock)
  }
}
