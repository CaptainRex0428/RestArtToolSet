// Only the native dashboard owns this controller. No Hub HTML, hook or public MCP route can call the host.
import {createHash,randomBytes} from 'node:crypto'
import {execFile} from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import {inventory,text} from './installed.mjs'
import {readRegistry} from './project-policy.mjs'
import {catalogPresentation} from './hub-taxonomy.mjs'

export const runErrors=['N8N_INSTALL','N8N_ACCESS','N8N_PROFILE','N8N_TOKEN_REQUIRED','N8N_MIRROR',
 'N8N_MATCH','N8N_NOT_ALLOWED','N8N_STALE','N8N_VERSION_CHANGED','N8N_TRIGGER_REQUIRED','N8N_CONNECTION',
 'N8N_TOOL_UNSUPPORTED','N8N_EXECUTION_UNCERTAIN','N8N_STATUS']
const check=(value,code='N8N_STALE')=>{if(!value)throw Error(code)}
const id=()=>randomBytes(24).toString('hex')
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const fields=(o,keys)=>check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&
 keys.every(k=>Object.hasOwn(o,k)),'INPUT')
const name=v=>typeof v==='string'&&/^[\w-]{1,128}$/.test(v)

export function handoff(flow){
 const data=[flow.schema,flow.id,flow.title,flow.status,flow.version,flow.trigger,flow.input,flow.output,
  flow.source,flow.dependencies,flow.steps.map(s=>[s.id,s.name,s.detail,s.after,s.failure])]
 return 'hub-n8n:v1:'+flow.id+':'+flow.version+':'+digest(data)
}

function candidates(){
 const state=readRegistry()
 return state?.projects.flatMap(p=>p.linked&&['mcp','sync','packs'].every(k=>p.grants.includes(k))?
  p.roots.map((root,i)=>({root,projectId:p.projectId,number:i+1,key:digest([p.projectId,root,p.epoch,state.revision])})):[])??[]
}

function invoke(scope,request,selection){
 const [tool]=inventory(['turing-mcp']).rows
 check(tool?.status==='ready'&&tool.enabled&&/^0\.10\.[1-9]\d*$/.test(tool.version),'N8N_INSTALL')
 const file=path.join(path.dirname(tool.file),'n8n-run.mjs')
 text(file)
 const input={projectId:scope.projectId,root:scope.root,query:'Manager n8n',request,selection}
 return new Promise((resolve,reject)=>{
  const child=execFile(process.execPath,[file],{cwd:os.homedir(),windowsHide:true,timeout:100000,maxBuffer:131072},
   (error,out,err)=>{
    if(error){
     let reason
     try{reason=JSON.parse(err).error}catch{}
     const mapped=runErrors.includes(reason)?reason:
      ['STALE_AUTHORIZATION','N8N_TICKET_INVALID'].includes(reason)?'N8N_STALE':
      reason==='N8N_VERSION_NOT_ALLOWED'?'N8N_VERSION_CHANGED':
      request.action==='targets'?'N8N_ACCESS':request.action==='execute'?'N8N_EXECUTION_UNCERTAIN':
      request.action==='status'?'N8N_STATUS':'N8N_CONNECTION'
     return reject(Error(mapped))
    }
    try{
     const data=JSON.parse(out)
     check(data.action===request.action&&data.result)
     if(process.env.TURING_N8N_TOKEN)check(!out.includes(process.env.TURING_N8N_TOKEN))
     resolve(data.result)
    }catch{reject(Error(request.action==='execute'?'N8N_EXECUTION_UNCERTAIN':'N8N_CONNECTION'))}
   })
  child.stdin.on('error',()=>{})
  child.stdin.end(JSON.stringify(input))
 })
}

async function references(load){
 const {revision,status,items,checkedAt}=await load()
 check(status==='ready','N8N_MIRROR')
 const rows=[]
 for(const item of items){
  const format=catalogPresentation(item.body)
  if(format?.kind!=='workflow')continue
  const flow=JSON.parse(format.body)
  rows.push({code:handoff(flow),title:flow.title,version:flow.version,entry:item.id})
 }
 const stamp=digest([revision,checkedAt,rows])
 return {stamp,rows}
}

export function runController({load,projects=candidates,host=invoke,now=Date.now}){
 let session=null,review=null,job=null
 function expire(){session=review=job=null}
 async function request(data){
  const action=data?.action
  if(action==='cancel'){
   fields(data,['action'])
   session=review=null
   return {canceled:true}
  }
  if(action==='list'){
   fields(data,['action'])
   session=review=null
   const {rows}=await references(load)
   return {references:rows.map(({code,title,version})=>({code,title,version})),
    projects:projects().map(({key,projectId,number})=>({key,projectId,number}))}
  }
  if(action==='status'){
   fields(data,['action','handle'])
   check(job&&data.handle===job.handle)
   const {scope,workflowId,ticket,selection,executionId}=job
   const result=await host(scope,{action,workflowId,ticket,executionId},selection)
   check(result.executionId===executionId&&result.workflowId===workflowId,'N8N_STATUS')
   return {status:result.status,executionId}
  }
  if(action==='targets'){
   fields(data,['action','project','code'])
   session=review=null
   const scope=projects().find(p=>p.key===data.project)
   check(scope,'N8N_ACCESS')
   const {stamp,rows}=await references(load)
   const matches=rows.filter(row=>row.code===data.code)
   check(matches.length===1,'N8N_MATCH')
   const {origin,selection,workflows}=await host(scope,{action})
   check(typeof origin==='string'&&/^[a-f0-9]{64}$/.test(selection)&&Array.isArray(workflows)&&
    workflows.every(w=>name(w.id)&&(w.manual===null||name(w.manual))),'N8N_PROFILE')
   const handle=id()
   session={scope,stamp,selection,origin,workflows,handle,ref:matches[0]}
   return {handle,origin,workflows,title:session.ref.title,version:session.ref.version,projectId:scope.projectId}
  }
  const current=session
  check(current&&current.handle===data.handle)
  const {scope,stamp,selection,workflows}=current
  if(action==='execute'){
   fields(data,['action','handle','approval','confirm'])
   const held=review
   review=null
   check(held&&data.approval===held.approval&&data.confirm===true&&held.expiresAt>now())
   check((await references(load)).stamp===stamp&&session===current&&held.expiresAt>now())
   const {workflowId,ticket,versionId}=held
   session=null
   const result=await host(scope,{action,workflowId,executionMode:'manual',versionId,ticket,confirm:true},selection)
   if(result.status==='rejected')return {status:'rejected'}
   check(result.status==='started'&&result.workflowId===workflowId&&name(result.executionId),'N8N_EXECUTION_UNCERTAIN')
   const handle=id(),executionId=result.executionId
   job={scope,selection,workflowId,ticket,executionId,handle}
   return {status:'started',handle,executionId}
  }
  fields(data,['action','handle','workflowId'])
  check(action==='details'||action==='preview','INPUT')
  review=null
  const target=workflows.find(w=>w.id===data.workflowId)
  check(target,'N8N_NOT_ALLOWED')
  const {id:workflowId,manual:versionId}=target
  check((await references(load)).stamp===stamp&&session===current)
  if(action==='details'){
   const result=await host(scope,{action,workflowId},selection)
   check(result.workflowId===workflowId&&result.status==='inspected','N8N_CONNECTION')
   return {workflowId,versionId:result.versionId,authorized:!!versionId&&versionId===result.versionId}
  }
  check(versionId,'N8N_VERSION_CHANGED')
  const result=await host(scope,{action,workflowId,executionMode:'manual',versionId},selection)
  check(result.status==='awaiting_confirmation'&&result.workflowId===workflowId&&result.versionId===versionId&&
   result.executionMode==='manual'&&result.executed===false&&/^[a-f0-9]{64}$/.test(result.ticket)&&
   result.expiresAt>now()&&result.expiresAt<=now()+300000&&current===session)
  const approval=id(),expiresAt=result.expiresAt
  review={approval,expiresAt,ticket:result.ticket,workflowId,versionId}
  return {approval,expiresAt,workflowId,versionId,origin:current.origin,projectId:scope.projectId,number:scope.number,
   title:current.ref.title,version:current.ref.version}
 }
 return {expire,request,cancel(){review=session=null}}
}
