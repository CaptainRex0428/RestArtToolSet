import {instructions,sourceName} from './template.mjs'
import {local,check,clean,hash,keys,list,slug,outputRead,digest} from './scope.mjs'
import {solutionPlan,readSolution} from './solution.mjs'
import {locator} from './index.mjs'
import {references} from './inspect.mjs'

import {parseWorkflow} from './workflow-contract.mjs'
import {readProjection,projectionId} from './workflow-projection.mjs'

const labels={method:'方法',architecture:'架构',standard:'规范',experience:'故障经验'}
const md=(name,value)=>'## '+name+'\n\n'+clean(value,5000,true)+'\n\n'
function reference(file,path,line){
  check(file&&Number.isSafeInteger(line)&&line>0&&file.raw.split(/\r?\n/)[line-1]?.trim(),'INVALID_EVIDENCE')
  return {path,line,sha256:file.sha256}
}
function citations(input,scan){
  const values=input.citations??scan.selected.map(file=>({path:file.path,line:1+file.raw.split(/\r?\n/).findIndex(s=>s.trim())}))
  list(values,32)
  return values.map(c=>{
    keys(c,['path','line'])
    return reference(scan.files.get(c.path),c.path,c.line)
  })
}
// The user may cite a single line while the conclusion depends on several
// indirect inputs. Recheck exactly those original files without expanding
// the selection or opening new links when preparing a transfer.
function evidence(scan,cited){
  const seen=new Set(cited.map(s=>s.path))
  return cited.concat(scan.report.files.filter(f=>!seen.has(f.path)).map(({path,sha256})=>({path,sha256})))
}
export function independentPlan(input,index,scan,put){
  return solutionPlan(input,index,put,evidence(scan,citations(input,scan)))
}
function documentText(item){
  keys(item,['type','title','document'])
  const doc=item.document
  if(Object.hasOwn(doc,'workflow')){
    keys(doc,['workflow'])
    const body=JSON.stringify(doc.workflow)
    const flow=parseWorkflow(body)
    check(flow&&flow.title===item.title&&flow.title.length<=120,'INVALID_WORKFLOW')
    return '[hub:workflow]\n'+clean(body,5985)+'\n\n'
  }
  const headings={context:'背景与目标',decision:'选择与依据',implementation:'实现过程',verification:'复测步骤',
    result:'结果与证据状态',boundary:'适用边界',rollback:'回退方法'}
  keys(doc,['projectType','keywords',...Object.keys(headings)])
  list(doc.keywords,12)
  const words=doc.keywords.map(word=>clean(word,60).trim())
  check(new Set(words.map(word=>word.normalize('NFKC').toLowerCase())).size===words.length,'DUPLICATE_KEYWORD')
  const body=Object.entries(headings).map(([key,label])=>{
    const value=clean(doc[key],key==='implementation'?20000:5000,true).replace(/\r\n/g,'\n')
    // Reserve the evidence delimiter for the trusted source list added by recordPlan.
    check(!/^## 证据\s*$/m.test(value),'INVALID_DOCUMENT')
    return '## '+label+'\n\n'+value+'\n\n'
  }).join('')
  return '项目类型　'+clean(doc.projectType,100)+'\n\n检索词　'+words.join('、')+'\n\n'+body
}
function method(item,scan,privateSources){
  if(Object.hasOwn(item,'document'))return documentText(item)
  keys(item,['type','title','steps','variants','limits'])
  list(item.steps,24)
  list(item.variants,8)
  const steps=item.steps.map((s,i)=>String(i+1)+'. '+clean(s)).join('\n')
  const variants=item.variants.map(v=>{
    keys(v,['name','source','implementation','test','result','boundary'])
    check(v.implementation||v.source,'MISSING_IMPLEMENTATION')
    if(v.source)check(scan.files.has(v.source),'INVALID_EVIDENCE')
    const source=privateSources&&v.source?sourceName(privateSources.findIndex(s=>s.path===v.source)):v.source
    return '### '+clean(v.name,100)+'\n\n'+(v.source?'来源 `'+source+'`\n\n':'')+
      (v.implementation?'```text\n'+clean(v.implementation,5000,true)+'\n```\n\n':'')+
      '验证方式　'+clean(v.test)+'\n\n实测结果　'+clean(v.result)+'\n\n适用边界　'+clean(v.boundary)+'\n\n'
  })
  return md('步骤',steps)+'## 实现与对照\n\n'+variants.join('')+md('限制',item.limits)
}
function architecture(item){
  keys(item,['type','title','nodes','edges','rationale'])
  list(item.nodes,40)
  list(item.edges,100)
  const names=new Map()
  const label=value=>{
    clean(value,100)
    check(/^[\p{L}\p{N} _.-]+$/u.test(value),'INVALID_DIAGRAM')
    return value
  }
  const graph=item.nodes.map((n,i)=>{
    check(!names.has(n),'INVALID_DIAGRAM')
    names.set(n,'n'+i)
    return '  n'+i+'["'+label(n)+'"]'
  })
  for(const edge of item.edges){
    keys(edge,['from','to','label'])
    check(names.has(edge.from)&&names.has(edge.to),'INVALID_DIAGRAM')
    graph.push('  '+names.get(edge.from)+' -->|'+label(edge.label)+'| '+names.get(edge.to))
  }
  return md('设计依据',item.rationale)+'```mermaid\nflowchart LR\n'+graph.join('\n')+'\n```\n\n'
}
function experience(item){
  const fields={error:'错误原文',reproduce:'复现条件与步骤',cause:'根因',evidence:'定位依据',idea:'处理思路',
    implementation:'实现',verification:'验证与结果',boundary:'适用边界'}
  keys(item,['type','title',...Object.keys(fields)])
  return Object.entries(fields).map(([key,title])=>md(title,item[key])).join('')
}
function standard(item,history){
  keys(item,['type','title','rules'])
  list(item.rules)
  const rules=[],seen=new Map(history.flatMap(row=>row.rules||[]).map(r=>[r.id,r.sha256]))
  for(const rule of item.rules){
    keys(rule,['id','text','check'])
    check(slug(rule.id),'INVALID_RULE')
    const sha256=hash(JSON.stringify([clean(rule.text),clean(rule.check)]))
    if(seen.has(rule.id)){
      check(seen.get(rule.id)===sha256,'RULE_CONFLICT')
      continue
    }
    seen.set(rule.id,sha256)
    rules.push({...rule,sha256})
  }
  check(rules.length,'DUPLICATE_RULES')
  return {rules:rules.map(({id,sha256})=>({id,sha256})),content:rules.map(r=>'- [ ] `'+r.id+'`　'+r.text+'\n  - 核对　'+r.check+'\n').join('\n')+'\n'}
}
export function recordPlan(input,index,scan,put){
  const {id,record:item,designRef}=input
  check(item&&Object.hasOwn(labels,item.type))
  const {type}=item
  const sources=citations(input,scan)
  const rows=index.records.filter(row=>row.id===id),prior=rows.at(-1)
  check(!prior||prior.type===type,'NAME_CONFLICT')
  const version=rows.length+1
  const structured=type==='method'&&!!item.document&&Object.hasOwn(item.document,'workflow')
  let content=structured?'':'# '+clean(item.title,160)+'\n\n',rules
  const provenance=evidence(scan,sources)
  if(type==='method')content+=method(item,scan,input.template?provenance:null)
  else if(type==='architecture')content+=architecture(item)
  else if(type==='experience')content+=experience(item)
  else{
    const result=standard(item,index.records)
    content+=result.content
    rules=result.rules
  }
  if(input.template){
    content+=(structured?'':instructions(input.template))+'\n## 证据\n\n'+provenance.map((_,i)=>'- '+sourceName(i)).join('\n')+'\n'
    if(designRef)content+='- DESIGN_REF_01\n'
    if(structured)content+=instructions(input.template)
  }else{
    content+='## 证据\n\n'+sources.map(s=>'- `'+s.path+'` L'+s.line+' · `'+s.sha256+'`').join('\n')+'\n'
    if(designRef)content+='\nKeeper `'+designRef.designId+'` v'+designRef.version+' · `'+designRef.contentId+'`\n'
  }
  if(prior?.sha256===hash(content)){
    if(input.template)check(JSON.stringify(prior.provenance)===JSON.stringify(provenance)&&
      JSON.stringify(prior.designRef)===JSON.stringify(designRef),'STALE_EVIDENCE')
    return false
  }
  const file=local+'records/'+id+'/v'+version+'.md'
  put(file,content)
  index.records.push({id,type,path:file,sha256:hash(content),version,...(item.document?{document:true}:{}),provenance,
    ...(prior?{supersedes:prior.sha256}:{}),...(designRef?{designRef}:{}),...(rules?{rules}:{})})
  return true
}
export const solutionFields={
  "parameters": "输入、输出和可调参数",
  "steps": "执行流程",
  "implementation": "可复用实现",
  "test": "验证方法和正反例",
  "result": "已有结果与证据",
  "troubleshooting": "故障、根因和修法",
  "boundary": "适用边界",
  "source": "来源、版本与复用条件"
}
export function candidateReview({solution={}}){
  keys(solution,Object.keys(solutionFields))
  const missing=Object.keys(solutionFields).filter(key=>!Object.hasOwn(solution,key))
  return {missing,verified:false,execution:'not-run',status:missing.length?'draft':'needs-review'}
}
function renderSolution(candidate){
  const review=candidateReview(candidate)
  if(candidate.solution===undefined)return ''
  const sections=Object.entries(solutionFields).map(([key,title])=>{
    if(review.missing.includes(key))return '## '+title+'\n\n待补充'
    const value=clean(candidate.solution[key],key==='implementation'?12000:2000,true)
    check(!/(?:^|\n)\s*(?:```|~~~)/.test(value),'INVALID_CANDIDATE')
    return '## '+title+'\n\n'+(key==='implementation'?'```text\n'+value+'\n```':value.trim())
  })
  return '\n\n候选方案仅供审阅。以下结果来自提交者，Distill 未执行代码或核验结果。\n\n'+sections.join('\n\n')
}
export function candidatePlan(input,index,scan,put){
  const {id,candidate,designRef}=input
  keys(candidate,['kind','description','body','solution'])
  const {kind,description}=candidate
  check(['skill','agent'].includes(kind))
  clean(description,300)
  const body=clean(candidate.body,12000,true).trim()+renderSolution(candidate)+instructions(input.template)
  check(!body.includes('"""')&&!body.includes("'''")&&!body.includes('\u0000'),'INVALID_CANDIDATE')
  const prior=index.records.findLast(row=>row.id===id)
  const version=(prior?.version??0)+1
  const file=local+'candidates/'+id+'/'+(version>1?'v'+version+'/':'')+(kind==='skill'?'SKILL.md':'agent.toml')
  const refs=references(file,body,kind)
  check(!refs.flags.size&&!refs.out.length,'UNSAFE_REFERENCE')
  const text=kind==='skill'?'---\nname: '+id+'\ndescription: '+JSON.stringify(description)+'\n---\n\n'+body.trim()+'\n':
    'name = "'+id+'"\ndescription = '+JSON.stringify(description)+'\ndeveloper_instructions = \u0027\u0027\u0027\n'+body.trim()+'\n\u0027\u0027\u0027\n'
  if(prior?.sha256===hash(text)){
    if(input.template)check(JSON.stringify(prior.provenance)===JSON.stringify(evidence(scan,citations(input,scan)))&&
      JSON.stringify(prior.designRef)===JSON.stringify(designRef),'STALE_EVIDENCE')
    return false
  }
  check(!prior||prior.type===kind,'NAME_CONFLICT')
  put(file,text)
  index.records.push({id,type:kind,version,...(prior?{supersedes:prior.sha256}:{}),path:file,sha256:hash(text),provenance:evidence(scan,citations(input,scan)),...(designRef?{designRef}:{})})
  return true
}
export function extractionPlan(input,index,scan,put,report){
  const {id,designRef}=input
  const previous=index.records.filter(r=>r.id===id)
  const prior=previous.at(-1)
  check(!prior||prior.type==='extraction','NAME_CONFLICT')
  const version=previous.length+1
  const file=local+'records/'+id+'/v'+version+'.md'
  const sources=citations(input,scan)
  const lines=report.files.map(f=>[f.kind,f.category,f.path,f.sha256,f.catalogId,...(f.assetIds??[]),
    f.originalTrigger?f.originalTrigger+' -> '+f.trigger:null].filter(Boolean).join(' '))
  const content='# '+id+'\n\n'+lines.join('\n')+'\n\n## 证据\n\n'+sources.map(s=>s.path+' L'+s.line+' '+s.sha256).join('\n')+'\n'
  if(prior?.sha256===hash(content))return false
  put(file,content)
  index.records.push({id,type:'extraction',version,path:file,sha256:hash(content),provenance:evidence(scan,sources),
    ...(prior?{supersedes:prior.sha256}:{}),...(designRef?{designRef}:{})})
  return true
}
const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu,'')
export function search(ctx,index,{query,terms,history=false,offset=0,limit=12,workflowOnly=false}){
  check(typeof workflowOnly==='boolean')
  if(terms!==undefined)list(terms,8)
  if(query!==undefined)clean(query,240)
  check(typeof history==='boolean'&&Number.isSafeInteger(offset)&&offset>=0&&Number.isSafeInteger(limit)&&limit>=1&&limit<=32)
  const needles=workflowOnly&&!terms&&!query?[]:[...new Set((terms??[query]).map(t=>normalize(clean(t,terms?100:240))))]
  check(needles.every(Boolean))
  const matches=[],latest=new Set()
  for(const row of [...index.records].reverse()){
    if(!history&&row.type!=='standard'&&latest.has(row.id))continue
    const current=!latest.has(row.id)
    latest.add(row.id)
    if(workflowOnly&&!row.workflow?.sha256)continue
    const raw=outputRead(ctx,row.path)
    check(hash(raw)===row.sha256,'STALE_RECORD')
    const content=row.type==='solution'?raw:raw.split('\n## 证据\n\n')[0]
    const manifest=row.type==='solution'?readSolution(ctx,row):null
    const projection=row.workflow?.sha256?readProjection(ctx,row,raw):null
    const summary=projection?.workflow
    const body=normalize([locator(row),row.id,row.type,content,manifest?.skillId,
      summary?'工作流 workflow '+summary.id+' '+summary.title:''].join(' '))
    const hits=needles.filter(k=>body.includes(k))
    if(needles.length&&!hits.length)continue
    const snippet=workflowOnly?summary.title:content.split('\n').find(line=>hits.some(k=>normalize(line).includes(k)))?.slice(0,240)??row.id
    if(row.type==='direction'){
      try{if(row.provenance.some(ref=>hash(ctx.read(ref.path))!==ref.sha256))continue}
      catch{continue}
    }
    matches.push({...(summary?{workflow:summary}:{}),current,visibility:row.visibility??'unmarked',id:row.id,type:row.type,locator:locator(row),reference:referenceId(row),version:row.version,snippet,sha256:row.sha256,score:hits.length,
      ...(row.type==='direction'?{status:'project',marketActive:false}:{})})
  }
  matches.sort((a,b)=>b.score-a.score||Number(!!b.workflow)-Number(!!a.workflow))
  return {projectId:ctx.projectId,total:matches.length,items:matches.slice(offset,offset+limit),next:offset+limit<matches.length?offset+limit:null}
}
const referenceId=row=>'distill:'+row.id+'@'+row.version+'#'+row.sha256
export function selectedRecord(ctx,index,{select,purpose},verifyDesign){
  keys(select,['id','version','sha256'])
  check(slug(select.id)&&Number.isSafeInteger(select.version)&&digest(select.sha256),'INVALID_SELECTION')
  // Derived work has its own exact reference. Ordinary references keep their
  // original bytes and may never silently select an attachment for publication.
  const derived=purpose==='knowledge'&&select.id.startsWith('wf-ref-')?
    index.records.findLast(r=>r.workflow?.sha256&&projectionId(ctx,r)===select.id):undefined
  if(derived)check(!index.records.some(r=>r.id===select.id),'NAME_CONFLICT')
  const row=index.records.findLast(r=>r.id===(derived?.id??select.id))
  check(row&&row.version===select.version&&(derived?row===derived:row.sha256===select.sha256),'STALE_RECORD')
  const {id,type,version,sha256}=row
  check(!['extraction','direction'].includes(type),'INVALID_PURPOSE')
  const candidate=['skill','agent'].includes(type)
  check(derived||purpose==='workflow'||purpose===(type==='solution'?'solution':candidate?'contribution':'knowledge'),'INVALID_PURPOSE')
  const raw=outputRead(ctx,row.path)
  check(hash(raw)===sha256,'STALE_RECORD')
  verifyDesign(ctx,row.designRef)
  for(const ref of row.provenance)check(hash(ctx.read(ref.path))===ref.sha256,'STALE_EVIDENCE')
  if(derived||purpose==='workflow'){
    check(row.workflow?.sha256,'NO_WORKFLOW')
    if(type==='solution')readSolution(ctx,row)
    const {workflow,json,body}=readProjection(ctx,row,raw)
    const visibility=eligible(ctx,index,row,[raw,body,json])
    if(derived){
      const ref=workflow.recordRef
      check(ref.id===select.id&&ref.version===select.version&&ref.sha256===select.sha256,'STALE_RECORD')
      return {projectId:ctx.projectId,current:true,visibility,...ref,type:'method',reference:referenceId(ref),content:body}
    }
    return {projectId:ctx.projectId,current:true,visibility,id,type,version,sha256,reference:referenceId(row),locator:locator(row),workflow,json,body}
  }
  if(type==='solution')return {projectId:ctx.projectId,current:true,visibility:eligible(ctx,index,row,[raw]),id,type,version,sha256,reference:referenceId(row),
    locator:locator(row),manifest:readSolution(ctx,row),content:clean(raw,131072,true)}
  let content=raw
  if(!candidate){
    const offset=raw.lastIndexOf('\n## 证据\n\n')
    check(offset>0,'STALE_RECORD')
    content=raw.slice(0,offset).replace(/^来源 `.+`$/gm,'来源已在本机复核').trimEnd()+'\n'
  }
  clean(content,1048576,true)
  return {projectId:ctx.projectId,current:true,visibility:eligible(ctx,index,row,[content,...(candidate?[content.replace(/^---\n[\s\S]*?\n---\n/,'')]:[])]),id,type,version,sha256,reference:referenceId(row),content}
}

function eligible(ctx,index,row,values){
  if(row.visibility!=='public')return row.visibility??'unmarked'
  if(index.records.some(r=>r.id===row.id&&r.visibility!=='public'))return 'private'
  return values.some(v=>publicationCheck(ctx,index,hash(v.normalize('NFKC').replace(/\s+/gu,''))).blocked)?'private':'public'
}

export function publicationCheck(ctx,index,contentSha256){
  check(digest(contentSha256),'INVALID_SELECTION')
  const matches=s=>hash(s.normalize('NFKC').replace(/\s+/gu,''))===contentSha256
  const blocked=index.records.some(row=>{
    if(row.visibility==='public')return false
    const raw=outputRead(ctx,row.path)
    check(hash(raw)===row.sha256,'STALE_RECORD')
    const body=raw.split('\n## 证据\n\n')[0]
    // A private projection remains protected even when supplied without the
    // record reference or pasted as plain, unmarked JSON.
    const draft=readProjection(ctx,row,raw)
    if(draft.workflow&&(matches(draft.body)||matches(draft.json)))return true
    return [raw,body,body.replace(/^来源 `.+`$/gm,'来源已在本机复核'),
      body.replace(/^---\n[\s\S]*?\n---\n/,'')].some(matches)
  })
  return {projectId:ctx.projectId,blocked}
}
