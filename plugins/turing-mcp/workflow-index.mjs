// Workflows are inert data. Resolve only registered package files, never a
// request path, node implementation, or URL embedded in a workflow.
import {parseWorkflow} from './workflow-contract.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'

const valid=condition=>{if(!condition)throw Error('WORKFLOW_INDEX_INVALID')}
const shape=(x,keys,optional=[])=>{
 valid(x&&typeof x==='object'&&!Array.isArray(x)&&keys.every(key=>Object.hasOwn(x,key))&&
  Object.keys(x).every(key=>keys.includes(key)||optional.includes(key)))
}
const text=(x,max=256)=>typeof x==='string'&&x.length<=max&&x.trim().length>0&&
 !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|(?:authorization|password|token|api[_-]?key)\s*[:=]\s*\S|PRIVATE KEY-----|gh[pousr]_[\w]{20,}|sk-[\w-]{16,}/i.test(x)
const strings=(a,n=32,max=128)=>Array.isArray(a)&&a.length<=n&&a.every(v=>text(v,max))
const unique=a=>new Set(a).size===a.length
const stepId=s=>text(s,64)&&/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(s)
export const workflowId=s=>text(s,63)&&/^[a-z][a-z0-9-]{1,62}$/.test(s)
const sha=s=>createHash('sha256').update(s).digest('hex')
const read=(file,max,hash)=>{
 const stat=fs.lstatSync(file)
 valid(stat.isFile()&&stat.nlink===1&&stat.size<=max)
 const data=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(fs.readFileSync(file)).replaceAll('\r\n','\n')
 valid(!hash||sha(data)===hash)
 return JSON.parse(data)
}
function verifyBody(body,row){
 shape(body,['schema','id','title','version','status','trigger','input','output','source','dependencies','steps'])
 valid(parseWorkflow(JSON.stringify(body))&&['id','title','version','status'].every(key=>body[key]===row[key])&&
  ['trigger','input','output','source'].every(key=>text(body[key],1024))&&strings(body.dependencies,32,256)&&
  Array.isArray(body.steps)&&body.steps.length>=1&&body.steps.length<=32&&JSON.stringify(body).length+15<=6000)
 valid(!/\\|:\/\/|www\.|[<>]/i.test(JSON.stringify(body))&&unique(body.dependencies)&&
  [body.title,body.trigger,body.input,body.output,body.source,...body.dependencies,...body.steps.flatMap(s=>[s.name,s.detail,s.failure])].every(s=>s===s.trim()))
 const prior=new Set()
 for(const step of body.steps){
  shape(step,['id','name','detail','after','failure',...(body.schema===2?['kind','ref','when']:[])])
  valid(stepId(step.id)&&!prior.has(step.id)&&text(step.name)&&text(step.detail,2048)&&text(step.failure,1024)&&
   strings(step.after)&&unique(step.after)&&step.after.every(key=>prior.has(key)))
  prior.add(step.id)
 }
}

const states=['valid','broken','empty','unknown']
function verifyUpstream(doc,summary){
 shape(doc,['schema','source','current','historical','items'])
 valid(doc.schema===1&&doc.source==='https://github.com/Zie619/n8n-workflows'&&
  [doc.current,doc.historical].every(ref=>typeof ref==='string'&&/^[0-9a-f]{40}$/.test(ref))&&
  doc.current!==doc.historical&&Array.isArray(doc.items)&&doc.items.length===summary.count)
 const ids=new Set()
 for(const row of doc.items){
  shape(row,['id','path','title','keywords','nodes','state','history'],['basis','flow','edges','truncated'])
  valid(workflowId(row.id)&&row.id.startsWith('n8n-')&&!ids.has(row.id)&&text(row.path,640)&&
   /^(?:workflows|ai-stack\/workflows|templates)\/[^\\]+\.json$/i.test(row.path)&&
   row.path.split('/').every(s=>s&&s!=='.'&&s!=='..')&&text(row.title)&&strings(row.keywords)&&
   strings(row.nodes)&&unique(row.nodes)&&states.includes(row.state)&&(states.includes(row.history)||row.history==='missing'))
  ids.add(row.id)
  valid(row.truncated===undefined||typeof row.truncated==='boolean')
  if(row.basis!==undefined)valid(['current','historical','none'].includes(row.basis))
  if(row.flow!==undefined||row.edges!==undefined){
   valid(strings(row.flow,24)&&Array.isArray(row.edges)&&row.edges.length<=32&&row.edges.every(pair=>
    Array.isArray(pair)&&pair.length===2&&pair.every(i=>Number.isInteger(i)&&i>=0&&i<row.flow.length)))
   valid(row.flow.length?['current','historical'].includes(row.basis)&&
    (row.basis==='current'?row.state:row.history)==='valid':row.basis==='none')
  }
 }
}

export function readWorkflowIndex(dir,{pluginId,version,skills}){
 try{
  const base=path.join(dir,'workflows')
  const stat=fs.lstatSync(base,{throwIfNoEntry:false})
  if(!stat)return null
  valid(stat.isDirectory())
  const doc=read(path.join(base,'index.json'),262144)
  shape(doc,['schema','pluginId','version','workflows'],['upstream'])
  valid(doc.schema===1&&doc.pluginId===pluginId&&doc.version===version&&Array.isArray(skills)&&
   Array.isArray(doc.workflows)&&doc.workflows.length<=256)
  const files=new Set(['index.json'])
  const workflows=doc.workflows.map(row=>{
   shape(row,['id','skillId','title','version','status','keywords','sha256'])
   const name=row.id+'.json'
   valid(workflowId(row.id)&&!row.id.startsWith('n8n-')&&!files.has(name)&&skills.includes(row.skillId)&&
    text(row.title)&&text(row.version,32)&&/^\d+\.\d+\.\d+$/.test(row.version)&&
    ['reference','checked','verified'].includes(row.status)&&strings(row.keywords)&&
    typeof row.sha256==='string'&&/^[0-9a-f]{64}$/.test(row.sha256))
   files.add(name)
   const body=read(path.join(base,name),65536,row.sha256)
   verifyBody(body,row)
   return {...row,body}
  })
  let upstream=null
  if(doc.upstream!==undefined){
   const ref=doc.upstream
   shape(ref,['skillId','count','sha256'])
   valid(pluginId==='turing-development'&&ref.skillId==='turing-automation'&&skills.includes(ref.skillId)&&
    Number.isInteger(ref.count)&&ref.count>0&&ref.count<=10000&&typeof ref.sha256==='string'&&/^[0-9a-f]{64}$/.test(ref.sha256))
   upstream=read(path.join(base,'upstream.json'),1800000,ref.sha256)
   verifyUpstream(upstream,ref)
   files.add('upstream.json')
  }
  valid(fs.readdirSync(base).every(name=>files.has(name)))
  return {workflows,upstream}
 }catch{throw Error('WORKFLOW_INDEX_INVALID')}
}
