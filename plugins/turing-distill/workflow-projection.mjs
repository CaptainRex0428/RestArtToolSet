// Only read the reviewed artifact, never its linked files or implementation.
// The index holds a digest. Rebuild from the exact immutable source version
// on demand so a second editable copy cannot drift from the original.
import {check,clean,hash} from './scope.mjs'
import {entry} from './inspect.mjs'
import {buildWorkflow,inspectWorkflow} from './workflow-delivery.mjs'

const key=(ctx,row)=>hash(JSON.stringify([ctx.indexKey,row.id])).slice(0,32)
export const projectionId=(ctx,row)=>'wf-ref-'+key(ctx,row)
function ordered(line){
 const match=line.match(/^(?:步骤\s*|第)?(\d{1,3}|[一二三四五六七八九十]{1,3})(?:步)?(?:[.、)）．:：]\s*|\s+)(\S.*)$/)
 if(!match)return null
 const digit=value=>'零一二三四五六七八九'.indexOf(value)
 const [tens,units]=match[1].split('十')
 const n=/^\d/.test(tens)?Number(tens):units===undefined?digit(tens):(tens?digit(tens):1)*10+(units?digit(units):0)
 return {n,detail:match[2]}
}
const section=/^(?:工作流|处理流程|工作流程|执行流程|操作流程|流程|步骤|操作步骤|处理步骤|执行步骤|接入步骤|实施步骤|复现条件与步骤|workflow|procedure|steps|instructions|process|workflow steps|procedure steps)$/i
const branch=/如果|否则|若|除非|当.+时|条件分支|分支|并行|同时执行|二选一|任选|或是|或者|跳转|回到第|循环|未通过|不通过|失败时|成功时|(?<![规准正法原通细守])则|任一|满足条件|异步|并发|跳过|返回第|重试|退回|重复执行|分情况|只要|可选|可跳过|视情况|可选步骤|[?？]|\b(?:if|else|otherwise|unless|when|optional|or|branch|parallel|concurrent|loop|goto|skip|repeat|on failure)\b/i
const pending=reason=>({workflowReview:{status:'needs-review',reason,execution:'not-run'}})

function source(row,raw){
 if(row.type==='skill'||row.type==='agent'){
  const data=entry(row.type==='skill'?'skills/item/SKILL.md':'agents/item.toml',raw)
  return {title:data.description,text:data.body.trim()}
 }
 const text=row.type==='solution'?raw:raw.slice(0,raw.lastIndexOf('\n## 证据\n\n'))
 return {title:text.match(/^# (.+)$/m)?.[1],text:text.trim()}
}

// A section describes one sequence. Never concatenate independent lists,
// flatten substeps or treat a table of contents or a code example as a plan.
function analyze(text,kind){
 const blocks=[],explicit=[],labels={}
 let block=null,fence='',comment=false,collect=null,params=false
 const bare=['skill','agent'].includes(kind)&&text.split(/\r?\n/).every(line=>!line.trim()||ordered(line.trim()))
 if(bare){block={steps:[],lines:[]};blocks.push(block)}
 for(const raw of text.replaceAll('\r\n','\n').split('\n')){
  const line=raw.trim()
  if(fence){
   if(line.startsWith(fence)&&!line.slice(fence.length).replaceAll(fence[0],'')){fence='';collect=null}
   else if(collect)collect.push(raw)
   continue
  }
  if(comment){comment=!line.includes('-->');continue}
  if(line.startsWith('<!--')){comment=!line.includes('-->');continue}
  const mark=line.match(/^(\x60{3,}|~{3,})/)
  if(mark){
   fence=mark[1]
   if(!/^json$/i.test(line.slice(fence.length).trim())||collect?.length)collect=null
   continue
  }
  if(!line||line.startsWith('>'))continue
  if(line==='[hub:workflow]'){collect=[];explicit.push(collect);continue}
  if(collect&&!/^#/.test(line)){
   collect.push(raw)
   if(line.endsWith('}')){
    try{JSON.parse(collect.join('\n'));collect=null}catch{}
   }
   continue
  }
  if(/^(?: {4}|\t)/.test(raw)){
   if(block?.steps.length&&ordered(line))block.invalid=true
   continue
  }
  const heading=line.match(/^#{1,6}\s+(.+?)\s*#*$/)?.[1]
  const bold=line.match(/^\*\*([^*]+)\*\*[:：]?$/)?.[1]
  const prefix=line.match(/^([^:：]{1,24})[:：]\s*(.*)$/)
  const name=(heading??bold??prefix?.[1]??'').trim().replace(/[:：]$/,'').replace(/^\*\*(.+)\*\*$/,'$1')
  if(heading||bold||section.test(name)){
   collect=null
   params=name==='输入、输出与参数'||name==='输入、输出和可调参数'
   const weak=name==='实现过程'
   block=weak||section.test(name)?{weak,steps:[],lines:[]}:null
   if(block){
    blocks.push(block)
    if(!heading&&!bold&&prefix[2])block.lines.push(prefix[2])
   }
   continue
  }
  const field=line.match(/^(输入|输出|触发条件|失败处理|input|output|trigger|failure)[:：]\s*(.+)$/i)
  if(field&&(block||params)){labels[field[1].toLowerCase()]=field[2];continue}
  if(!block)continue
  const step=ordered(line)
  if(step){
   if(step.n!==block.steps.length+1||/^\d+\.\d/.test(line)||/^\s+/.test(raw)&&block.steps.length)block.invalid=true
   block.steps.push(step.detail)
  }else block.lines.push(line)
 }
 if(explicit.length===1)return {native:fence&&collect?'':explicit[0].join('\n').trim()}
 if(explicit.length>1)return pending('multiple-workflows')
 if(/^\s*\{/.test(text)&&/"schema"\s*:/.test(text)&&/"steps"\s*:/.test(text))return {native:text}
 const candidates=[]
 for(const {steps,lines,invalid,weak} of blocks){
  if(!steps.length&&lines.length===1){
   const value=lines[0]
   if(/^\{/.test(value)&&/"steps"\s*:/.test(value))return {native:value}
   if(/→|->/.test(value))steps.push(...value.split(/\s*(?:→|->)\s*/))
  }
  if(!steps.length&&weak)continue
  if(weak&&steps.some(s=>/^(?:如何|为什么|什么是|怎样|何为)/.test(s)))continue
  if(steps.some(s=>/^(背景|原理|目录|附录|参考资料|延伸阅读|来源|参考文献|章节|概述|引言|结论|摘要|参考书目)(?:$|[:：\s])|^\[.*\]\(/.test(s)))continue
  if(branch.test([...lines,...steps].join('\n')))return pending('branch-or-condition')
  if(invalid||steps.length<2||steps.some(s=>!s||/^(?:待补充|待定|TODO|TBD|\.\.\.)$/i.test(s)))return pending('order-required')
  if(steps.length>32)return pending('workflow-limit')
  if(lines.some(s=>/^[-*+]\s|^\(?\d+[.:、）)]/.test(s)))return pending('ambiguous-order')
  candidates.push(steps)
 }
 if(!candidates.length)return {}
 if(candidates.some(a=>JSON.stringify(a)!==JSON.stringify(candidates[0])))return pending('multiple-workflows')
 return {steps:candidates[0],labels}
}

// Compare plans across documents without unifying sources, permissions or revisions.
function pattern({steps}){
 const slots=new Map(steps.map((s,i)=>[s.id,i]))
 const normalize=text=>text.normalize('NFKC').trim().replace(/\s+/gu,' ')
 return hash(JSON.stringify(steps.map(s=>{
  const [gate,side]=(s.when||'').split(':')
  return [normalize(s.name),normalize(s.detail),s.after.map(id=>slots.get(id)).sort((a,b)=>a-b),
   gate?[slots.get(gate),side]:null,s.kind||'step',s.ref||'',normalize(s.failure)]
 })))
}

function project(ctx,row,raw){
 if(!['method','skill','agent','solution','experience'].includes(row.type))return {}
 const {title,text}=source(row,raw)
 const result=analyze(text,row.type)
 if(result.workflowReview)return result
 const {native,steps,labels}=result
 if(native===undefined&&!steps)return {}
 let delivery
 try{
  if(native!==undefined){
   // Validate the original first, including duplicate keys, before compacting.
   delivery=inspectWorkflow(JSON.stringify(inspectWorkflow(native).flow))
  }else{
   const fields=labels
   const meta={id:'wf-'+key(ctx,row),title:Array.from(title||steps[0]).slice(0,80).join('').trim(),
    version:'1.0.'+(row.version-1),status:'reference',
    trigger:fields['触发条件']||fields.trigger||'人工发起，先复核原文',
    input:fields['输入']||fields.input||'输入要求待核对',
    output:fields['输出']||fields.output||'交付标准待核对',
    source:'项目整理成果 v'+row.version}
   const rows=steps.map((detail,i)=>({
    id:'step-'+(i+1),name:Array.from(detail).slice(0,32).join('').trim(),detail,
    after:i?['step-'+i]:[],failure:fields['失败处理']||fields.failure||'暂停并核对原文',
    kind:'step',ref:'',when:''
   }))
   delivery=buildWorkflow(meta,rows)
  }
  clean(delivery.json,5985)
 }catch{return pending('invalid-or-unsafe-workflow')}
 const {index,json,body}=delivery
 const recordRef={id:projectionId(ctx,row),version:row.version,sha256:hash(body)}
 return {workflow:{...index,patternSha256:pattern(delivery.flow),origin:native===undefined?'derived':'explicit',execution:'not-run',recordRef},json,body}
}

export function indexProjection(ctx,index,row,raw,exclude){
 check(hash(raw)===row.sha256,'STALE_RECORD')
 const before=JSON.stringify(row.workflow)
 const result=exclude?{workflowReview:{status:'excluded',reason:'excluded',execution:'not-run'}}:project(ctx,row,raw)
 const {workflow,json,body}=result
 if(workflow){
  check(!index.records.some(r=>r.id===workflow.recordRef.id),'NAME_CONFLICT')
  row.workflow={schema:1,sha256:workflow.sha256}
 }else if(exclude)row.workflow={schema:1,excluded:true}
 else delete row.workflow
 const detail=workflow?{workflow:{...workflow,json,body}}:result
 return {detail,changed:before!==JSON.stringify(row.workflow)}
}

export function readProjection(ctx,row,raw){
 check(hash(raw)===row.sha256,'STALE_RECORD')
 const result=project(ctx,row,raw)
 if(row.workflow?.sha256)check(result.workflow?.sha256===row.workflow.sha256,'STALE_WORKFLOW')
 return result
}
