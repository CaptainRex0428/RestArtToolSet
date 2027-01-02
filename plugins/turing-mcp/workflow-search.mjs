import {createHash} from 'node:crypto'
import {check,reason} from './access.mjs'
import {readWorkflowIndex} from './workflow-index.mjs'

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const normalize=value=>value.normalize('NFKC').toLowerCase()
const order=(a,b)=>a.pluginId.localeCompare(b.pluginId)||a.workflowId.localeCompare(b.workflowId)
const link=(source,sha,file)=>source+'/blob/'+sha+'/'+file.split('/').map(encodeURIComponent).join('/')
const automation='turing-automation'
const development='turing-development'
export const rss='wf-rss-review'

function* records(pack,allowed){
 const doc=readWorkflowIndex(pack.dir,pack)
 check(doc,'WORKFLOW_INDEX_INVALID')
 const {pluginId,version:pluginVersion}=pack
 const base={pluginId,pluginVersion}
 for(const {id,skillId,title,version,status,keywords,sha256,body} of doc.workflows){
  if(!allowed.includes(skillId))continue
  const local=pluginId===development&&skillId===automation&&id===rss&&status==='verified'
  const summary={...base,workflowId:id,skillId,title,version,status,schema:body.schema,mode:local?'local':body.schema===2&&status!=='reference'?'native':'plan',
   fingerprint:digest([pluginId,pluginVersion,skillId,sha256,pack.hash])}
  yield {summary,keywords,body}
 }
 if(!allowed.includes(automation)||!doc.upstream)return
 const {items,source,current,historical}=doc.upstream
 for(const row of items){
  const {id,title,keywords,nodes,state,history}=row
  const summary={...base,workflowId:id,skillId:automation,title,version:current,status:'reference',mode:'reference',
   state,history,basis:row.basis??'none',fingerprint:digest([pluginId,pluginVersion,current,historical,row])}
  yield {summary,keywords,nodes,row,source,current,historical}
 }
}

// No disk path or workflow body is ever supplied by the caller. Sync returns
// the approved skill intersection after resolving local overlays for this root.
export function workflowRecords(access,{root,projectId},indexed,only){
 const permission=access.eligibility('workflows')
 check(permission==='permitted',permission)
 const data=indexed??access.call('routing_candidates',{root,projectId})
 check(Array.isArray(data.workflowScopes),'WORKFLOW_UNAVAILABLE')
 const rows=[],omissions=[]
 for(const scope of data.workflowScopes){
  const {pluginId,version,status,items}=scope
  if(only&&pluginId!==only||!access.enabled(pluginId))continue
  try{
   check(status==='ready',status==='conflict'?'PACK_CONFLICT':'PACK_UNAVAILABLE')
   const allowed=data.items.filter(r=>r.pluginId===pluginId&&r.pluginVersion===version&&items.includes(r.skillId)).map(r=>r.skillId)
   if(!allowed.length)continue
   const pack=access.workflowPackage(pluginId)
   check(pack.version===version,'STALE_AUTHORIZATION')
   rows.push(...records(pack,allowed))
  }catch(error){
   if(only||['STALE_AUTHORIZATION','TIMEOUT','PAUSED'].includes(reason(error)))throw error
   omissions.push({source:'workflows',pluginId,reason:reason(error)})
  }
 }
 return {rows,omissions}
}

export function workflowDetail(access,scope){
 const {pluginId,workflowId}=scope
 const {rows}=workflowRecords(access,scope,undefined,pluginId)
 const item=rows.find(r=>r.summary.workflowId===workflowId)
 check(item,'WORKFLOW_UNAVAILABLE')
 const {summary,body,keywords,row,nodes,source,current,historical}=item
 if(body)return {...summary,keywords,body}
 const {path,flow,edges,truncated,history}=row
 return {...summary,keywords,nodes,path,flow,edges,truncated,source,current,historical,
  currentURL:link(source,current,path),...(history==='missing'?{}:{historicalURL:link(source,historical,path)})}
}

// Prefer evidence in named service nodes over generic words such as
// "message". Historical topology is evidence about that snapshot only.
const aliases=new Map([
 ['excel','microsoftexcel'],['电报','telegram'],['表格','googlesheets'],['电子表格','googlesheets'],['sheets','googlesheets'],
 ['邮件','email'],['邮箱','email'],['电子邮件','email'],['订阅源','rss'],['订阅','rss']
])
const service=node=>normalize(node).replace(/(?:trigger|tool)$/,'').replace(/^rssfeed(?:read)?$/,'rss')
const includes=(name,key)=>key==='email'?/^(?:gmail|email|imap|microsoftoutlook)/.test(name):name===key
const generic=/^(?:n8n|工作流|工作|流程|workflows?|模板|案例|参考|查找|搜索|筛选|示例|例子|设计一个|执行|运行|查看|实例|节点|资料|查一下|给我一个|自动|自动化|有哪些|看看|所有|全部|列表)$/i
// Segmenter can emit fragments crossing word boundaries (e.g. 流库).
// Strip only known browsing words. Keep unknown service names as constraints.
const browseWord=t=>!t.replace(/工作流|自动化|我想|我看|给我|帮我|看下|都有什么|都有|有哪些|什么|哪些|可用|全部|所有|查看|参考|目录|列表|清单|案例|模板|搜索|查找|一下|看看|库里|下库|流库|流有|[查库里看都]/g,'')

function criteria(rows,terms){
 const names=new Set(['telegram','slack','notion','gmail','email','googlesheets','microsoftexcel','rss','comfyui'])
 for(const {nodes} of rows)for(const item of nodes??[]){
  const name=service(item)
  if(name.length>=4)names.add(name)
 }
 const excel=terms.includes('excel')||terms.includes('microsoftexcel')
 const focus=terms.filter(t=>t.length>1&&!generic.test(t)&&
  !(terms.includes('工作流')&&browseWord(t))&&!(excel&&/^(?:电子)?表格$/.test(t)))
 const wanted=[...new Set(focus.map(t=>aliases.get(t)??service(t)).filter(k=>names.has(k)))].slice(0,6)
 return {focus,wanted,n8n:terms.includes('n8n'),browse:terms.some(t=>/^(工作流|workflows?|n8n)$/.test(t)),
  numbers:focus.filter(t=>/^\d{1,5}$/.test(t)).map(Number),ids:focus.filter(t=>/^(wf|n8n)-/.test(t))}
}

// Follow directed edges with a visited set. Missing or truncated paths are
// never evidence of a connection, and cycles cannot affect search time.
function connection(row,[from,to]){
 if(!row?.edges?.length||!to)return null
 const flow=row.flow.map(service),src=new Set()
 for(const [i,node] of flow.entries())if(includes(node,from))src.add(i)
 const seen=new Set()
 let best=null
 for(const i of src){
  const queue=[i],depth=new Map([[i,0]])
  seen.clear()
  seen.add(i)
  for(const index of queue){
   if(index!==i&&includes(flow[index],to)){
    const distance=depth.get(index),weight=(/trigger$/i.test(row.flow[i])?2:1)*1500-distance*12
    if(!best||weight>best.weight)best={weight,from:row.flow[i],to:row.flow[index],distance}
    break
   }
   for(const [a,b] of row.edges)if(a===index&&!seen.has(b)){seen.add(b);depth.set(b,depth.get(index)+1);queue.push(b)}
  }
 }
 return best
}
function score(record,{focus,wanted,n8n,browse,numbers,ids}){
 const {summary,keywords,nodes=[],row}=record
 const {workflowId,title,mode,state,history}=summary
 if(ids.includes(workflowId))return 10000
 if(numbers.length)return row&&numbers.includes(Number(workflowId.split('-')[1]))?10000:0
 if(ids.length||n8n&&!row)return 0
 const normalizedTitle=normalize(title)
 const refs=record.body?.steps.flatMap(s=>s.ref?[s.ref,s.name]:[])??[]
 const exact=keywords.concat(nodes,refs).map(normalize)
 const available=(row?nodes:keywords.concat(refs)).map(service)
 const matched=wanted.filter(k=>available.some(name=>includes(name,k)))
 if(wanted.length!==matched.length)return 0
 const search=[normalizedTitle,...exact,normalize(row?.path??'')].join(' ')
 let points=0
 for(const term of focus){
  if(exact.includes(term))points+=25
  else if(normalizedTitle.includes(term))points+=20
  else if(search.includes(term))points+=12
 }
 if(!points&&!matched.length&&(focus.length||!browse))return 0
 if(mode==='local'&&wanted.includes('rss')&&!n8n)points+=180
 return points+1+(!row?6:state==='valid'?4:history==='valid'?2:0)+(n8n&&row?8:0)
}
export function workflowSearch(access,scope,terms,limit){
 const {rows,omissions}=workflowRecords(access,scope)
 const options=criteria(rows,terms)
 const matches=[]
 for(const record of rows){
  const points=score(record,options)
  if(points<=0)continue
  const path=connection(record.row,options.wanted)
  const item=path?{...record.summary,nodeMatch:{from:path.from,to:path.to,hops:path.distance}}:record.summary
  matches.push({item,score:points+(path?.weight??0)})
 }
 matches.sort((a,b)=>b.score-a.score||order(a.item,b.item))
 return {status:'ok',...(matches.some(m=>m.item.nodeMatch)?{notice:'nodeMatch 只表示对应版本中两类节点之间存在有向路径。请核对该版本的节点设置和实际操作。'}:{}),partial:!!omissions.length||matches.length>limit,omissions,total:matches.length,
  items:matches.slice(0,limit).map(m=>m.item)}
}
