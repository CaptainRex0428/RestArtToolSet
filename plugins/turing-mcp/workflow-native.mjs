// A stateless, read-only host boundary. No workflow text becomes a command,
// role, capability, file path, credential, endpoint or permission.
import {createHash} from 'node:crypto'
import {check,reason} from './access.mjs'
import {projectRows} from './registry.mjs'
import {webReviewSkill} from './agent-projection.mjs'
import {featurePackages} from './project-policy.mjs'
import {toolCandidates} from './tool-routing.mjs'
import {localResult,validateInput} from './workflow-local.mjs'
import {workflowDetail,rss} from './workflow-search.mjs'
import {localRunAllowed} from './workflow-route.mjs'

const developer='turing-development'
const allowedID=s=>typeof s==='string'&&/^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(s)
const kinds=['agent','skill','solution','tool','mcp','knowledge']
const votes={decision:['yes','no'],approval:['approve','reject'],review:['approve','reject']}
const brief=({kind,id,pluginId,version,fingerprint})=>({kind,ref:id,pluginId,version,fingerprint})
const norm=s=>s.normalize('NFKC').toLowerCase()
const optional=(fn,fallback)=>{
 try{return fn()}catch(error){
  if(['STALE_AUTHORIZATION','TIMEOUT','PAUSED','PACK_STALE','MCP_DISABLED','MCP_NOT_INSTALLED'].includes(reason(error)))throw error
  return fallback
 }
}

// Sync already intersects installed packages with project grants and native
// scope. Never augment that intersection with search hits or private drafts.
function catalog(access,scope,flow){
 const permission=access.eligibility('workflows')
 check(permission==='permitted',permission)
 const indexed=access.call('routing_candidates',scope)
 const active=item=>access.enabled(item.pluginId)&&(!featurePackages.includes(item.pluginId)||
  indexed.workflowScopes.some(p=>p.pluginId===item.pluginId&&p.version===item.pluginVersion&&p.status==='ready'&&p.items.includes(item.skillId)))
 const items=indexed.items.concat((indexed.reviewItems??[]).filter(webReviewSkill)).filter(active)
 const sources=indexed.sources.filter(s=>s.scope==='project'&&items.some(i=>i.pluginId===s.pluginId&&i.pluginVersion===s.pluginVersion))
 const rows=projectRows(items).concat(sources.filter(s=>!s.registration&&s.kind==='mcp'))
 const tools=flow.steps.filter(s=>s.kind==='tool'||s.kind==='mcp')
 if(tools.some(s=>s.kind==='tool'||!s.ref||!rows.some(r=>r.kind==='mcp'&&r.id===s.ref))&&access.eligibility('tools')==='permitted'){
  const query=tools.map(s=>s.ref||s.name).join(' ').slice(0,2048)
  for(const t of toolCandidates(access,{...scope,query},[],items)){
   if(t.status!=='ready'||!['tool','mcp'].includes(t.kind)||!items.some(i=>i.pluginId===t.pluginId))continue
   rows.push({...t,entry:'catalog_status',features:[t.name],
    fingerprint:createHash('sha256').update(JSON.stringify([t.id,t.version,t.source,t.verification])).digest('hex')})
  }
 }
 if(flow.steps.some(s=>s.kind==='knowledge')&&access.eligibility('knowledge')==='permitted'){
  const page=optional(()=>access.call('knowledge',{...scope,limit:100}),null)
  const records=[...(page?.items??[])]
  if(page?.next!=null){
   // Never infer a unique title from a truncated list.
   const wanted=new Set(flow.steps.filter(s=>s.kind==='knowledge'&&s.ref).map(s=>s.ref))
   for(const knowledgeId of wanted)if(!records.some(r=>r.entry.knowledgeId===knowledgeId))
    records.push(...optional(()=>access.call('knowledge',{...scope,knowledgeId,limit:1}).items,[]))
  }
  for(const {id,entry} of records)if(entry.type==='knowledge'&&entry.validation!=='obsolete')
   rows.push({kind:'knowledge',id:entry.knowledgeId,version:entry.version,pluginId:'turing-keeper',
    fingerprint:id,purpose:page.next==null?entry.title:'',features:[]})
 }
 let adapter
 if(items.some(i=>i.pluginId===developer&&i.skillId==='turing-automation')){
  adapter=optional(()=>workflowDetail(access,{...scope,pluginId:developer,workflowId:rss}),null)
  if(adapter?.mode==='local')rows.push({kind:'solution',id:rss,version:adapter.version,pluginId:developer,
   fingerprint:adapter.fingerprint,purpose:adapter.title,features:[],local:true})
 }
 return {rows:rows.filter(r=>allowedID(r.id)),adapter}
}

function resolve(step,rows){
 const choices=rows.filter(row=>row.kind===step.kind)
 const name=norm(step.name)
 let matches=step.ref?choices.filter(row=>row.id===step.ref):choices.filter(row=>norm(row.id)===name)
 if(!step.ref&&!matches.length&&name.length>=2)
  matches=choices.filter(row=>[row.purpose?.split(' · ')[0],...(row.features??[])].some(v=>v&&norm(v)===name))
 if(matches.length!==1)return {reason:matches.length?'AMBIGUOUS':'NOT_AVAILABLE',candidates:matches.slice(0,8).map(brief)}
 const row=matches[0],{pluginId,pluginVersion,id,version,fingerprint}=row
 const assignment=brief(row)
 const skillId=row.skillIds?.[0]
 if(row.kind==='agent')Object.assign(assignment,{role:row.entry,
  lookup:{tool:'turing_agent_resolve',args:{pluginId,pluginVersion,skillId,agentId:id,version,sha256:fingerprint}}})
 if(row.kind==='skill')assignment.lookup={tool:'turing_skill_find',args:{pluginId,query:id}}
 if(row.kind==='solution'&&!row.local)assignment.lookup={tool:'turing_search',args:{pluginId,query:id,solutionId:id,sources:['solutions']}}
 if(row.kind==='mcp'||row.kind==='tool')assignment.lookup={tool:'turing_search',args:{query:'*',registry:{kind:row.kind,id}}}
 if(row.kind==='knowledge')assignment.lookup={tool:'keeper_knowledge_query',args:{knowledgeId:id}}
 return {assignment,local:!!row.local}
}

export function verifyPack(access,scope,row){
 const pack=access.call('motion_pack',{...scope,pluginId:row.pluginId})
 check(pack.status==='ready'&&pack.items.includes(row.skillId)&&pack.installedVersion===row.pluginVersion&&
  Array.isArray(pack.conflicts)&&!pack.conflicts.length,'PACK_CONFLICT')
 return JSON.stringify(pack.overlays)
}

// Steps are already in topological order. Independent ready nodes share a
// wave. Only the host can dispatch work; its reports never imply local runs.
export function nativeWorkflow(access,input){
 validateInput(input)
 const {root,projectId,query,request}=input
 const scope={root,projectId}
 const {flow,action,answers={},items}=request
 const plan=action==='plan'
 check(flow&&(plan||flow.status!=='reference'),'WORKFLOW_REFERENCE_ONLY')
 for(const [id,value] of Object.entries(answers)){
  const step=flow.steps.find(s=>s.id===id)
  check(step&&!['parallel','output','knowledge'].includes(step.kind)&&(votes[step.kind]??['done','failed']).includes(value))
 }
 const {rows,adapter}=catalog(access,scope,flow)
 // A stateless consistency check, never a credential. Manager also binds a
 // single-use ticket to the selected project, flow, items and previous answers.
 const actions=rows.map(brief)
 const context=createHash('sha256').update(JSON.stringify([scope,access.workflowRevision?.(),flow,items,query,actions])).digest('hex')
 const digest=(reports,waiting)=>createHash('sha256').update(JSON.stringify([context,reports,waiting])).digest('hex')
 const reports=Object.entries(answers).sort(([a],[b])=>a.localeCompare(b))
 if(reports.length||request.resume){
  const {waiting=[],digest:prior}=request.resume??{}
  const fresh=reports.filter(([id])=>waiting.includes(id))
  check(fresh.length===1&&digest(reports.filter(([id])=>!waiting.includes(id)),waiting)===prior,'WORKFLOW_STALE')
 }
 const state=new Map()
 let rssResult,rssStep
 function visit(step){
  const {id,kind='step',after,when}=step
  const deps=after.map(k=>state.get(k))
  const answer=Object.hasOwn(answers,id)?answers[id]:undefined
  const base={id,kind,wave:1+Math.max(0,...deps.map(d=>d.wave)),after}
  const set=(status,reason,extra)=>({...base,status,...(reason?{reason}:{}),...extra})
  if(!plan){
   if(deps.some(d=>d.status==='failed'||d.status==='blocked'))return set('blocked','UPSTREAM')
   if(deps.some(d=>!['completed','skipped'].includes(d.status)))return set('pending','UPSTREAM')
   if(deps.length&&deps.every(d=>d.status==='skipped'))return set('skipped','NO_ACTIVE_INPUT')
   if(when){
    const [source,wanted]=when.split(':')
    if(state.get(source).answer!==wanted)return set('skipped','BRANCH')
   }
  }
  if(kinds.includes(kind)){
   const {assignment,reason,candidates,local}=resolve(step,rows)
   if(!assignment)return set('blocked',reason,{candidates})
   base.assignment=assignment
   if(plan)return set('planned')
   if(local){
    check(answer===undefined)
    if(!localRunAllowed(query))return set('blocked','EXPLICIT_RSS_REQUIRED')
    if(!items?.length)return set('waiting','INPUT_REQUIRED')
    if(rssResult)return set('completed',null,{via:'reuse',result:{resultId:rssResult.resultId,step:rssStep}})
    const rules=verifyPack(access,scope,adapter)
    rssResult=optional(()=>localResult(adapter,{action:'run',items,fingerprint:adapter.fingerprint},query),null)
    check(verifyPack(access,scope,adapter)===rules,'PACK_STALE')
    if(!rssResult)return set('failed','INVALID_INPUT')
    rssStep=id
    return set('completed',null,{result:rssResult,via:'local'})
   }
   if(kind==='knowledge')return set('completed',null,{via:'local',result:{
    executed:true,knowledgeId:assignment.ref,version:assignment.version,contentId:assignment.fingerprint}})
  }
  if(plan)return set('planned')
  if(kind==='parallel'||kind==='output')return set('completed',null,{via:'control',inputs:deps.filter(d=>d.status==='completed').map(d=>d.id)})
  if(!answer)return set('waiting',votes[kind]?kind.toUpperCase()+'_REQUIRED':kind==='step'?'MANUAL_REQUIRED':'HOST_REQUIRED')
  return set(['reject','failed'].includes(answer)?'failed':'completed',answer==='reject'?'REJECTED':answer==='failed'?'REPORTED_FAILURE':null,
   {answer,via:'reported'})
 }
 for(const step of flow.steps)state.set(step.id,visit(step))
 const steps=[...state.values()]
 check(reports.every(([id])=>state.get(id)?.via==='reported'),'WORKFLOW_STALE')
 const count=status=>steps.filter(s=>s.status===status).length
 const status=plan?'planned':count('failed')?'failed':count('blocked')?'blocked':count('waiting')?'waiting':'completed'
 const progress={total:steps.length,completed:count('completed'),skipped:count('skipped')}
 const result={mode:plan?'plan':'native',workflowId:flow.id,version:flow.version,
  executed:steps.some(s=>s.via==='local'),steps,progress,actions}
 if(status==='waiting'){
  const waiting=steps.filter(s=>s.status==='waiting'&&s.reason!=='INPUT_REQUIRED').map(s=>s.id)
  result.resume={waiting,digest:digest(reports,waiting)}
 }
 return {status,result}
}
