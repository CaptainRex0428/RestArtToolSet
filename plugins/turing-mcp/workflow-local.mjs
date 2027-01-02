import {parseWorkflow} from './workflow-contract.mjs'
import {createHash} from 'node:crypto'
import {check} from './access.mjs'
import {rss} from './workflow-search.mjs'
import {localRunAllowed} from './workflow-route.mjs'

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const safe=(text,max)=>typeof text==='string'&&text.trim().length>0&&text.length<=max&&
 !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|(?:password|token|api[_-]?key|authorization)\s*[:=]\s*\S|PRIVATE KEY-----|gh[pousr]_[\w]{20,}|sk-[\w-]{16,}/i.test(text)
const plain=(item,keys)=>item&&typeof item==='object'&&!Array.isArray(item)&&Object.keys(item).every(k=>keys.includes(k))
function normalize(item){
 check(plain(item,['title','url','summary','published'])&&safe(item.title,256)&&safe(item.url,2048)&&
   (item.summary===undefined||safe(item.summary,2048))&&(item.published===undefined||
    safe(item.published,36)&&/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d))?$/.test(item.published)&&
    Number.isFinite(Date.parse(item.published))))
 let url
 try{url=new URL(item.url)}catch{throw Error('INVALID_INPUT')}
 check(['https:','http:'].includes(url.protocol)&&!url.username&&!url.password)
 url.hash=''
 for(const key of [...url.searchParams.keys()]){
  check(!/key|password|auth|token|secret|signature|credential|session|^sig$|^code$/i.test(key))
  if(/^(?:utm_.*|fbclid|gclid)$/i.test(key))url.searchParams.delete(key)
 }
 url.searchParams.sort()
 const title=item.title.trim(),summary=(item.summary??'').trim(),published=item.published??''
 return {id:hash(url.href),revision:hash([title,summary,published]),group:url.hostname,title,url:url.href,
  summary:(summary||title).slice(0,200),published,status:'pending-review'}
}

// No file, network or n8n imports. This one reviewed operation consumes
// explicit records only. Changed articles with the same URL stay visible.
export function localResult(workflow,request,query){
 check(workflow.fingerprint===request.fingerprint,'WORKFLOW_STALE')
 check(workflow.mode!=='reference'&&workflow.body,'WORKFLOW_REFERENCE_ONLY')
 if(request.action==='plan'){
  check(request.items===undefined)
  return {mode:'plan',workflowId:workflow.workflowId,version:workflow.version,steps:workflow.body.steps,
   dependencies:workflow.body.dependencies,input:workflow.body.input,output:workflow.body.output,executed:false}
 }
 check(request.action==='run'&&workflow.mode==='local'&&workflow.workflowId===rss&&
   workflow.pluginId==='turing-development'&&workflow.skillId==='turing-automation'&&workflow.status==='verified'&&localRunAllowed(query))
 check(Array.isArray(request.items)&&request.items.length>0&&request.items.length<=100)
 const rows=request.items.map(normalize)
 const unique=[...new Map(rows.map(row=>[row.id+row.revision,row])).values()]
 unique.sort((a,b)=>a.group.localeCompare(b.group)||a.id.localeCompare(b.id)||a.revision.localeCompare(b.revision))
 const groups=Array.from(Map.groupBy(unique,row=>row.group),([hostname,items])=>({hostname,items}))
 return {mode:'local',workflowId:rss,version:workflow.version,executed:true,published:false,received:rows.length,
  duplicateCount:rows.length-unique.length,reviewCount:unique.length,groups,
  resultId:hash([workflow.fingerprint,unique.map(row=>[row.id,row.revision])])}
}
export function validateInput(input){
 check(plain(input,['root','projectId','query','request'])&&safe(input.query,4096))
 const r=input.request
 if(r?.answers!==undefined)check(r.action==='run'&&r.answers&&typeof r.answers==='object'&&!Array.isArray(r.answers)&&Object.keys(r.answers).length<=32)
 if(r?.resume!==undefined)check(r.action==='run'&&plain(r.resume,['digest','waiting'])&&
  typeof r.resume.digest==='string'&&/^[a-f0-9]{64}$/.test(r.resume.digest)&&
  Array.isArray(r.resume.waiting)&&r.resume.waiting.length<=32&&r.resume.waiting.every(id=>safe(id,64)))
 if(r?.flow!==undefined){
  const raw=JSON.stringify(r.flow)
  check(plain(r,['flow','action','answers','items','resume'])&&['run','plan'].includes(r.action)&&parseWorkflow(raw)&&safe(raw,5985))
  if(r.items!==undefined)check(r.action==='run'&&Array.isArray(r.items)&&r.items.length<=100)
  return
 }
 check(plain(r,['pluginId','workflowId','fingerprint','action','items','answers','resume'])&&
  ['plan','run'].includes(r.action)&&typeof r.pluginId==='string'&&typeof r.workflowId==='string'&&
  typeof r.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(r.fingerprint))
}
