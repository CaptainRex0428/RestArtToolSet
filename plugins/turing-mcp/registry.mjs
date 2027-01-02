// Read-only projection. No manifests, commands, environment or role bodies leave this boundary.
import {experiencePage} from './project-workflows.mjs'
import {workflowRecords} from './workflow-search.mjs'
import {createHash} from 'node:crypto'
import {agentRole,webReviewSkill} from './agent-projection.mjs'
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const safe=v=>typeof v==='string'&&v.trim()&&v.length<=2048&&!/(?:(?:^|[^a-z])[a-z]:[\\/]|\\\\|(?:^|\s)\/(?:users|tmp|home|var|opt|private|root)\/|[\x00-\x1f]|(?:password|token|secret|api[_-]?key|授权码|令牌)\s*[:=]|\bbearer\s|-----BEGIN |(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA)[\w-]{8,})/i.test(v)
export function projectRows(items){
 const rows=[]
 for(const item of items){
  const {pluginId,pluginVersion,skillId,description,fingerprint,agents,solutions}=item
  const base={pluginId,pluginVersion,skillIds:[skillId],scope:'project'}
  rows.push({...base,id:skillId,kind:'skill',version:pluginVersion,purpose:description,features:[skillId],entry:'skills/'+skillId+'/SKILL.md',fingerprint})
  for(const {agentId,description,version,sha256} of agents)
   rows.push({...base,id:agentId,kind:'agent',version,purpose:description,features:[skillId],
    entry:agentRole({pluginId,skillId,agentId}),fingerprint:sha256})
  for(const {id,title,goal,features,version,fingerprint} of solutions)
   rows.push({...base,id,kind:'solution',version,purpose:title+' · '+goal,features,entry:'turing_search/solutions/'+id,fingerprint})
 }
 return rows
}
export function registry(access,{root,projectId,query,registry,limit=8}){
 const {kind,id,offset=0}=registry
 const omissions=[],rows=[],conflicts=new Set(),known=new Map()
 let partial=false
 function add(row){
  const {kind,id,pluginId,pluginVersion,version,purpose,features,entry,fingerprint,skillIds,scope}=row
  if(![kind,id,pluginId,pluginVersion,String(version),purpose,entry,scope].every(safe)||
    !Array.isArray(features)||!Array.isArray(skillIds)||![...features,...skillIds].every(safe)||
    !/^[a-f0-9]{64}$/.test(fingerprint)){partial=true;return}
  const key=[pluginId,kind,id].join(':')
  const value={key,kind,id,pluginId,pluginVersion,version,purpose,features,entry,fingerprint,skillIds,scope}
  if(known.has(key)&&hash(known.get(key))!==hash(value))conflicts.add(key)
  else known.set(key,value)
 }
 const scope={root,projectId}
 if(access.eligibility('routing_candidates')==='permitted'){
  const indexed=access.call('routing_candidates',scope)
  const items=indexed.items.concat((indexed.reviewItems??[]).filter(webReviewSkill)).filter(r=>access.enabled(r.pluginId))
  projectRows(items).forEach(add)
  if((!kind||kind==='workflow')&&access.eligibility('workflows')==='permitted'){
   if(Array.isArray(indexed.workflowScopes)){
    const records=workflowRecords(access,scope,indexed)
    if(records.omissions.length){partial=true;omissions.push(...records.omissions)}
    for(const {summary,keywords,nodes=[]} of records.rows){
     const {pluginId,pluginVersion,skillId,workflowId,version,title,status,mode,fingerprint}=summary
     add({kind:'workflow',pluginId,pluginVersion,id:workflowId,version,purpose:title,
      features:[status,mode,...keywords,...nodes],entry:'turing_search/workflows/'+workflowId,
      fingerprint,skillIds:[skillId],scope:'project'})
    }
   }else{partial=true;omissions.push({source:'workflows',reason:'WORKFLOW_UNAVAILABLE'})}
  }
  if((!kind||kind==='tool'||kind==='mcp')&&access.eligibility('tools')==='permitted'){
   const catalog=items.find(row=>row.pluginId==='turing-catalog')
   if(catalog){
    let cursor,revision
    do{
     const page=access.call('tools',{...scope,limit:64,...(cursor?{offset:cursor}:{})})
     if(page.projectId!==projectId||revision!==undefined&&page.revision!==revision)throw Error('STALE_AUTHORIZATION')
     revision=page.revision
     for(const {record} of page.items){
      const {id,name,version,purpose,features}=record
      if(page.builtins.some(v=>v.kind===record.kind&&v.id===id&&v.version===version&&record.source===v.source))continue
      if(!['tool','mcp','plugin','model','service','workflow'].includes(record.kind))continue
      add({kind:record.kind==='mcp'?'mcp':'tool',id,pluginId:catalog.pluginId,pluginVersion:catalog.pluginVersion,version,purpose:name+' · '+purpose,
       features,entry:'catalog_status/'+id,skillIds:[],scope:'private-metadata',fingerprint:hash([id,name,version,purpose,features])})
     }
     if(page.next==null)break
     if(!Number.isInteger(page.next)||page.next<=(cursor??0)||page.next>=512){partial=true;break}
     cursor=page.next
    }while(cursor)
   }
  }
  const distill=items.find(row=>row.pluginId==='turing-distill')
  if(distill&&(!kind||['skill','agent','solution'].includes(kind))&&access.eligibility('experience')==='permitted'){
   let cursor=0
   do{
    const page=access.call('experience',{...scope,terms:kind?[kind]:['solution','skill','agent'],limit:32,offset:cursor})
    for(const row of page.items){
     if(!row.current||!['skill','agent','solution'].includes(row.type))continue
     add({kind:row.type,id:row.id,pluginId:distill.pluginId,pluginVersion:distill.pluginVersion,version:row.version,
       purpose:'项目蒸馏候选 '+row.id,features:[row.type,row.visibility],entry:'distill_search/'+row.id,
       skillIds:[],scope:'project-candidate',fingerprint:row.sha256})
    }
    if(page.next==null)break
    if(!Number.isInteger(page.next)||page.next<=cursor||page.next>=512){partial=true;break}
    cursor=page.next
   }while(cursor)
  }
  if(!kind||['mcp','tool'].includes(kind)){
   const {sources}=indexed
   for(const row of sources)if(access.enabled(row.pluginId))add(row)
  }
 }else partial=true
 // This channel requires only project search access, never pack execution.
 if((!kind||kind==='workflow')&&access.eligibility('experience')==='permitted'){
  const version=access.experienceVersion?.()
  if(version&&/^0\.(?:9|[1-9]\d+)\./.test(version)){
   let cursor=0
   do{
    const page=experiencePage(access,scope,[],32,cursor)
    for(const row of page.items){
     const {recordRef,origin,title,version:flowVersion,id:flowId}=row.workflow
     add({kind:'workflow',id:row.id,pluginId:'turing-distill',pluginVersion:version,version:row.version,
      purpose:title,features:[row.type,row.visibility,origin,flowId,flowVersion,recordRef.sha256],
      entry:'turing_search/experience/'+row.id,skillIds:[],scope:'project-candidate',fingerprint:row.sha256})
    }
    cursor=page.next
    if(cursor>=512){partial=true;break}
   }while(cursor!==null)
  }
 }
 if(access.eligibility('assets')==='permitted'&&access.count>1){
  partial=true
  omissions.push({source:'assets',reason:'ALL_ROOTS_REQUIRED'})
 }
 if(access.eligibility('assets')==='permitted'&&access.count===1){
  const {assets}=access.call('assets',{projectId})
  for(const a of assets)add({kind:a.kind,id:a.id,pluginId:'project',pluginVersion:a.version,version:a.version,
   purpose:a.name,features:[a.kind],entry:'asset/'+a.id,skillIds:[],scope:'private-metadata',fingerprint:hash(a)})
 }
 const term=query.toLowerCase().trim()
 for(const row of known.values()){
  if(conflicts.has(row.key)||kind&&kind!==row.kind||id&&row.id!==id&&row.key!==id)continue
  if(!id&&term!=='*'&&![row.key,row.purpose,row.entry,...row.features,...row.skillIds].join(' ').toLowerCase().includes(term))continue
  rows.push(row)
 }
 rows.sort((a,b)=>a.key.localeCompare(b.key))
 const next=offset+limit<rows.length?offset+limit:null
 return {projectId,network:false,items:rows.slice(offset,offset+limit),total:rows.length,next,omissions,
  partial:partial||next!==null||conflicts.size>0,conflicts:conflicts.size,notice:'登记仅说明当前可见范围。使用工具前仍须核对授权、安装状态和依赖。'}
}
