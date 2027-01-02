// Project flows are evidence from Distill. Never use the runnable pack lookup.
import {createHash} from 'node:crypto'
import {check} from './access.mjs'
import {inspectWorkflow} from './workflow-delivery.mjs'

export const clip=(value,n=144)=>String(value??'').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,n)
const sha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const ref=r=>typeof r?.id==='string'&&/^[a-z][a-z0-9-]{0,62}$/.test(r.id)&&
  Number.isSafeInteger(r.version)&&r.version>0&&sha(r.sha256)
function projectFlow(row){
  const {id,title,version,schema,status,stepCount,handle,sha256,origin,execution,recordRef,patternSha256}=row.workflow
  check(row.current===true&&ref(row)&&ref(recordRef)&&recordRef.id!==row.id&&recordRef.version===row.version&&
    ['private','public','unmarked'].includes(row.visibility)&&['derived','explicit'].includes(origin)&&execution==='not-run'&&
    typeof id==='string'&&/^[a-z][a-z0-9_-]{0,63}$/i.test(id)&&typeof title==='string'&&title.trim()&&
    typeof version==='string'&&/^\d+\.\d+\.\d+$/.test(version)&&[1,2].includes(schema)&&
    ['reference','checked','verified'].includes(status)&&Number.isInteger(stepCount)&&stepCount>0&&stepCount<=32&&
    typeof handle==='string'&&handle.startsWith((schema===2?'restart-workflow:v2:':'hub-n8n:v1:')+id+':'+version+':')&&
    sha(handle.split(':').at(-1))&&sha(sha256)&&(patternSha256===undefined||sha(patternSha256)),'SOURCE')
  return {id,title:clip(title),version,schema,status,stepCount,handle,sha256,origin,execution,
    ...(patternSha256?{patternSha256}:{}),recordRef:{id:recordRef.id,version:recordRef.version,sha256:recordRef.sha256}}
}
export function experienceItem(x){
  return {id:clip(x.id),type:clip(x.type),version:x.version,sha256:clip(x.sha256),snippet:clip(x.snippet,180),
    ...(x.type==='direction'?{status:'project',marketActive:false}:{}),
    ...(x.workflow?{visibility:x.visibility,workflow:projectFlow(x)}:{})}
}
export function experiencePage(access,scope,terms=[],limit=8,offset=0){
  const page=access.call('experience',{...scope,workflowOnly:true,limit,offset,...(terms.length?{terms}:{})})
  check(page.projectId===scope.projectId&&Array.isArray(page.items)&&page.items.length<=limit&&
    page.items.every(r=>r.workflow)&&Number.isSafeInteger(page.total)&&page.total>=page.items.length&&
    (page.next===null||page.next===offset+limit&&page.next<page.total),'SOURCE')
  return {status:'ok',items:page.items.map(experienceItem),total:page.total,next:page.next,partial:page.next!==null}
}
export function experienceDetail(access,scope,select){
  const row=access.call('experience',{...scope,purpose:'workflow',select})
  check(row.projectId===scope.projectId&&row.id===select.id&&row.version===select.version&&row.sha256===select.sha256&&
    row.reference==='distill:'+row.id+'@'+row.version+'#'+row.sha256&&row.workflow,'WORKFLOW_STALE')
  const workflow=projectFlow(row)
  let checked
  try{checked=inspectWorkflow(row.json)}catch{throw Error('WORKFLOW_STALE')}
  check(checked.json===row.json&&checked.body===row.body&&
    Object.entries(checked.index).every(([k,v])=>v===row.workflow[k])&&
    createHash('sha256').update(checked.body).digest('hex')===workflow.recordRef.sha256,'WORKFLOW_STALE')
  return {...select,reference:row.reference,type:clip(row.type),visibility:row.visibility,
    workflow,json:checked.json,body:checked.body}
}
