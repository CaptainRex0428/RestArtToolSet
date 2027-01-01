// Select references and fixed host adapters, never node code from search results.
import {rss} from './workflow-search.mjs'

const instance=/(?:我的|自己|本机|本地|自建|我们的|远程|已配置|线上|生产).{0,10}\bn8n\b|\bn8n\b.{0,12}(?:实例|服务端|服务器|环境|instance|server)|(?:my|our|own|local|production)\s+n8n\b/i
const intent=/参考流程|工作流|\bworkflows?\b|\bn8n\b|\brss\b|订阅源|wf-[a-z0-9-]+/i
const preferLocal=/\brss\b|订阅源|wf-rss-review/i
const blockRun=/不要|不用|禁止|不能|只读|只看|仅看|仅供|只参考|参考|不执行|不运行|别跑|不处理|不整理|只查|只搜|如何|怎么|能否|是否|咨询|计划|预览|示例|演示|说明|先看|只做|勿|别|不允许|\b(?:not|no|never|don['’]t|without|plan|preview|examples?|read[ -]?only|how|show|explain|reference|only|skip)\b/i
export const localRunAllowed=query=>preferLocal.test(query)&&!/n8n/i.test(query.normalize('NFKC'))&&!blockRun.test(query)&&
 /去重|整理|分组|归类|生成待审|清洗|运行|执行|\b(?:run|dedup(?:licate)?|group|organize|triage)\b/i.test(query)

export function attachWorkflows(routing,{root,projectId,query},results,items,indexed,blocked){
 const source=results.workflows
 if(blocked||source?.status!=='ok'||routing.status==='ambiguous')return
 const matches=source.items
 const explicit=intent.test(query)||!!matches[0]?.nodeMatch
 const n8n=instance.test(query)&&!/\bn8n-\d|zie619|上游|开源模板|github/i.test(query)
 const ids=query.toLowerCase().match(/\b(?:wf|n8n)-[a-z0-9-]+\b/g)??[]
 const exact=matches.filter(row=>ids.includes(row.workflowId))
 const preferred=preferLocal.test(query)&&!n8n&&!/n8n|模板|上游/i.test(query)?matches.filter(row=>row.workflowId===rss):[]
 const choices=ids.length?exact:preferred.length?preferred:matches
 const owners=new Set(choices.map(row=>row.pluginId+'/'+row.skillId))
 const wanted=n8n?'turing-development/turing-automation':owners.size===1?[...owners][0]:null
 const candidate=items.find(r=>r.pluginId+'/'+r.skillId===wanted&&indexed.workflowScopes?.some(pack=>
   pack.pluginId===r.pluginId&&pack.status==='ready'&&pack.version===r.pluginVersion&&pack.items.includes(r.skillId)))
 if(explicit&&candidate&&routing.status==='none'){
  const {pluginId,pluginVersion,skillId,fingerprint}=candidate
  routing.status='ready'
  routing.tasks.push({pluginId,pluginVersion,skillId,fingerprint,hostRole:'explorer',readOnly:true,specialty:skillId,
   acceptance:'核对工作流版本、依赖和失败处理。上游节点仅供参考，实例操作另需授权。',
   evidence:n8n?['n8n']:choices.slice(0,3).map(r=>r.workflowId),confidence:'high',solutions:[],experience:[],tools:[],packageTools:[]})
 }
 for(const task of routing.tasks){
  const related=matches.filter(row=>row.pluginId===task.pluginId&&row.pluginVersion===task.pluginVersion&&row.skillId===task.skillId)
  if(related.length)task.workflows=related.slice(0,4).map(({pluginId,workflowId,version,fingerprint,mode})=>({
   pluginId,workflowId,version,fingerprint,mode,lookup:{root,projectId,query:workflowId,sources:['workflows'],pluginId,workflowId}}))
  if(!explicit||task.hostRun||!candidate||task.pluginId!==candidate.pluginId||task.skillId!==candidate.skillId||
    routing.status!=='ready'||routing.tasks.length!==1)continue
  const base={pluginId:'turing-mcp',status:'ready',executed:false,install:false,network:false}
  if(n8n||choices.length&&choices.every(row=>related.includes(row))){
   task.readOnly=true
   task.hostRole='explorer'
  }
  if(n8n){
   task.hostRun={...base,entry:'n8n-run.mjs',action:'plan',request:{action:'plan'},reference:'references/n8n.md'}
  }else if(!/n8n/i.test(query.normalize('NFKC'))&&choices.length===1&&related.includes(choices[0])&&choices[0].mode!=='reference'){
   const {pluginId,workflowId,fingerprint,mode}=choices[0]
   const action=mode==='local'&&localRunAllowed(query)?'run':'plan'
   task.hostRun={...base,entry:'workflow-run.mjs',action,request:{pluginId,workflowId,fingerprint,action},requiresItems:action==='run'}
  }
 }
}
