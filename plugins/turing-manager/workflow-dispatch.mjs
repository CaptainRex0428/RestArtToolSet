// Only the Manager dashboard can issue tickets. Each reply consumes one ticket.
import {execFile} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import {readRegistry,projectEnabled,assigned} from './project-policy.mjs'
import {inventory,text} from './installed.mjs'
import {executionProjects} from './execution-projects.mjs'
import {catalogPresentation} from './hub-taxonomy.mjs'

export const workflowErrors=['FLOW_READ_INSTALL','FLOW_INSTALL','FLOW_ACCESS','FLOW_STALE','FLOW_INPUT','FLOW_HOST','FLOW_PAUSED']
const check=(ok,code='FLOW_STALE')=>{if(!ok)throw Error(code)}
const fields=(obj,keys)=>check(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&
 keys.every(k=>Object.hasOwn(obj,k)),'FLOW_INPUT')
const choices=new Map([
 ['DECISION_REQUIRED',['yes','no']],['APPROVAL_REQUIRED',['approve','reject']],['REVIEW_REQUIRED',['approve','reject']],
 ['MANUAL_REQUIRED',['done','failed']],['HOST_REQUIRED',['done','failed']]
])

function invoke({projectId,root},request){
 const [tool]=inventory(['turing-mcp']).rows
 check(tool?.status==='ready'&&tool.enabled&&/^0\.11\.\d+$/.test(tool.version),'FLOW_INSTALL')
 const file=path.join(path.dirname(tool.file),'workflow-run.mjs')
 text(file)
 const query=request.items?'在本机运行 RSS 去重':'核对本机工作流'
 const input=JSON.stringify({projectId,root,query,request})
 check(Buffer.byteLength(input)<=256*1024,'FLOW_INPUT')
 return new Promise((resolve,reject)=>{
  const child=execFile(process.execPath,[file],{cwd:os.homedir(),windowsHide:true,timeout:90000,maxBuffer:4194304},
   (error,out,err)=>{
    if(error){
     let reason
     try{reason=JSON.parse(err).error}catch{}
     return reject(Error(reason==='PAUSED'?'FLOW_PAUSED':reason==='INVALID_INPUT'?'FLOW_INPUT':
      ['STALE_AUTHORIZATION','WORKFLOW_STALE'].includes(reason)?'FLOW_STALE':error.killed?'TIMEOUT':'FLOW_ACCESS'))
    }
    try{
     const data=JSON.parse(out)
     check(data.projectId===projectId&&data.network===false&&data.writes===false)
     resolve(data)
    }catch{reject(Error('FLOW_HOST'))}
   })
  child.stdin.on('error',()=>{})
  child.stdin.end(input)
 })
}

// Project documents have no dispatch privileges. Derive roots locally and let
// the pinned MCP recheck both packages before returning any project content.
function readingProjects(){
 const state=readRegistry()
 if(!state)return []
 const {rows}=inventory(['turing-mcp','turing-distill'])
 const tool=rows.find(r=>r.id==='turing-mcp'),distill=rows.find(r=>r.id==='turing-distill')
 check(/^0\.11\.(?:[2-9]|\d{2,})$/.test(tool?.version)&&/^0\.9\.\d+$/.test(distill?.version)&&
  [tool,distill].every(r=>['disabled','ready'].includes(r.status)),'FLOW_READ_INSTALL')
 return state.projects.flatMap(p=>p.linked&&['mcp','distill'].every(k=>p.grants.includes(k)&&assigned(p,k,'search'))?
  p.roots.flatMap((root,i)=>[tool,distill].every(r=>projectEnabled(r,root,p.projectId,state))?
   [{root,projectId:p.projectId,name:p.name,folder:path.basename(root),number:i+1,file:tool.file,key:createHash('sha256')
    .update(JSON.stringify(['experience',p.projectId,root,p.epoch,state.revision,tool.hash,distill.hash])).digest('hex')}]:[]):[])
}

function lookup({file,projectId,root},options){
 text(file)
 const input=JSON.stringify({root,projectId,query:'*',sources:['experience'],...options})
 return new Promise((resolve,reject)=>{
  const child=execFile(process.execPath,[file,'search'],{cwd:os.homedir(),windowsHide:true,timeout:30000,maxBuffer:262144},
   (error,out,err)=>{
    if(error){
     let code
     try{code=JSON.parse(err).error}catch{}
     return reject(Error(code==='PAUSED'?'FLOW_PAUSED':/^(STALE_|WORKFLOW_STALE)/.test(code)?'FLOW_STALE':'FLOW_ACCESS'))
    }
    try{
     const result=JSON.parse(out)
     check(result.projectId===projectId&&result.network===false)
     resolve(result)
    }catch{reject(Error('FLOW_HOST'))}
   })
  child.stdin.on('error',()=>{})
  child.stdin.end(input)
 })
}

export function workflowController({projects=executionProjects,host=invoke,now=Date.now,sources=readingProjects,search=lookup}={}){
 let held
 const expire=()=>{held=null}
 async function request(data){
  const action=data?.action
  if(action==='sources'){
   fields(data,['action'])
   return {projects:sources().map(({key,projectId,number,name,folder})=>({key,projectId,number,...name&&{name},...folder&&{folder}}))}
  }
  if(action==='page'||action==='read'){
   const detail=action==='read'
   fields(data,['action','project',detail?'select':'offset'])
   if(detail){
    fields(data.select,['id','version','sha256'])
    const {id,version,sha256}=data.select
    check(typeof id==='string'&&/^[a-z][a-z0-9-]{0,62}$/.test(id)&&Number.isSafeInteger(version)&&version>0&&
     typeof sha256==='string'&&/^[a-f0-9]{64}$/.test(sha256),'FLOW_INPUT')
   }else check(Number.isSafeInteger(data.offset)&&data.offset>=0,'FLOW_INPUT')
   const find=()=>sources().find(p=>p.key===data.project)
   const scope=find()
   check(scope,'FLOW_ACCESS')
   const result=await search(scope,detail?{select:data.select}:{workflowOnly:true,offset:data.offset,limit:8})
   check(find())
   if(detail){
    const item=result.items?.[0]
    check(item&&Object.entries(data.select).every(([k,v])=>item[k]===v)&&
     item.workflow?.execution==='not-run'&&catalogPresentation('[hub:workflow]\n'+item.json)?.kind==='workflow')
    return {json:item.json}
   }
   const page=result.results?.experience
   check(page?.status==='ok'&&Array.isArray(page.items)&&page.items.length<=8)
   return {items:page.items.map(({id,version,sha256,type,visibility,workflow:{title,origin,stepCount,patternSha256}})=>
    ({select:{id,version,sha256},type,visibility,title,origin,stepCount,patternSha256})),total:page.total,next:page.next}
  }
  if(action==='projects'){
   fields(data,['action'])
   expire()
   return {projects:projects().map(({key,projectId,number})=>({key,projectId,number}))}
  }
  let current
  if(action==='plan'){
   fields(data,['action','project','flow'])
   expire()
   check(catalogPresentation('[hub:workflow]\n'+JSON.stringify(data.flow))?.kind==='workflow','FLOW_INPUT')
   current={project:data.project,flow:structuredClone(data.flow),answers:Object.create(null)}
  }else{
   current=held
   check(current&&current.handle===data?.handle&&current.until>now())
   expire()
   if(action==='start'){
    fields(data,['action','handle','confirm','items'])
    check(current.planned&&data.confirm===true)
    // Approval applies only to this in-memory copy. Never mutate the source or saved draft.
    if(current.flow.status==='reference')current.flow.status='checked'
    if(current.rss){
     check(Array.isArray(data.items)&&data.items.length>0&&data.items.length<=100,'FLOW_INPUT')
     current.items=structuredClone(data.items)
    }else check(data.items===null,'FLOW_INPUT')
   }else{
    fields(data,['action','handle','step','answer'])
    check(action==='reply'&&!current.planned&&current.waiting.get(data.step)?.includes(data.answer),'FLOW_INPUT')
    current.answers[data.step]=data.answer
   }
  }
  const scope=projects().find(p=>p.key===current.project)
  check(scope,'FLOW_ACCESS')
  const {flow,items,answers}=current
  const planned=action==='plan'
  const {status,result}=await host(scope,planned?{action:'plan',flow}:{action:'run',flow,items,answers,resume:current.resume})
  check(projects().some(p=>p.key===scope.key)&&result?.workflowId===flow.id&&result.version===flow.version&&
   result.steps.length===flow.steps.length&&result.steps.every((s,i)=>s.id===flow.steps[i].id))
  const {steps,actions,progress}=result
  const signature=JSON.stringify(actions)
  check(planned||signature===current.signature)
  const rss=planned&&steps.some(s=>s.assignment?.kind==='solution'&&s.assignment.ref==='wf-rss-review')
  const waiting=new Map(steps.filter(s=>s.status==='waiting'&&choices.has(s.reason)).map(s=>[s.id,choices.get(s.reason)]))
  const allowed=planned?status==='planned'&&!steps.some(s=>s.status==='blocked'):status==='waiting'&&waiting.size>0
  const handle=allowed?randomBytes(24).toString('hex'):null
  if(handle)held={...current,resume:result.resume,planned,rss,signature,waiting,handle,until:now()+900000}
  return {handle,rss,status,progress,steps,actions:planned?actions:[]}
 }
 return {request,expire}
}
