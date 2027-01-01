// Local catalog metadata is never a command. Only an exact managed installation
// with a matching project receipt and a rechecked tree can be called ready.
import {featurePackages} from './project-policy.mjs'

const normalize=s=>String(s).normalize('NFKC').toLowerCase()
function terms(query){
  return [...new Set([...new Intl.Segmenter('zh',{granularity:'word'}).segment(normalize(query))]
    .filter(w=>w.isWordLike&&w.segment.length>=2&&!/^(?:请帮|需要|可以|如何|工具|使用|一个|请问|检查|完成|项目|进行|查看|help|with|this|the|and|please|test|tool)$/.test(w.segment))
    .map(w=>w.segment))]
}
function matches(record,query,tokens){
  const ids=[record.id,record.name].map(normalize)
  const direct=ids.find(id=>id&&new RegExp('(?:^|[^a-z0-9])'+id.replace(/[.*+?^$()|[\]\\]/g,'\\$&')+'(?:$|[^a-z0-9])','u').test(query))
  if(direct)return [direct]
  const corpus=normalize([record.purpose,...record.features].join(' '))
  return tokens.filter(t=>corpus.includes(t)).slice(0,4)
}
function inspect(access,scope,tasks){
  const byPack=new Map()
  for(const task of tasks){
    const {pluginId,pluginVersion,skillId}=task
    if(!featurePackages.includes(pluginId)||byPack.has(pluginId))continue
    try{
      const view=access.call('tools_install_preview',{...scope,pluginId,mode:'full',action:'install'})
      if(view.projectId===scope.projectId&&view.pluginId===pluginId&&view.version===pluginVersion&&
        view.pluginAction==='reuse'&&view.features.active.includes(skillId)&&view.status==='preview')byPack.set(pluginId,view)
    }catch{}
  }
  return byPack
}
export function toolCandidates(access,{root,projectId,query},tasks=[],items=tasks){
  const scope={root,projectId}
  try{
    const page=access.call('tools',{...scope,limit:64})
    if(page.projectId!==projectId)return []
    const recipes=page.builtins.filter(r=>r.kind!=='skill'&&r.kind!=='workflow')
    const isRecipe=r=>recipes.some(b=>b.id===r.id&&b.version===r.version&&b.source===r.source&&b.kind===r.kind)
    const rows=new Map(recipes.map(record=>[record.id,{state:'builtin',record,bindings:[]}]))
    let batch=page
    for(let n=0;n<8;n++){
      for(const row of batch.items)rows.set(row.record.id,row)
      if(batch.next===null)break
      if(!Number.isInteger(batch.next)||batch.next<1)return []
      batch=access.call('tools',{...scope,limit:64,offset:batch.next})
      if(batch.projectId!==projectId||batch.revision!==page.revision)return []
    }
    const explicit=[...rows.values()].filter(({record})=>matches(record,normalize(query),[]).length)
    const inspectable=items.filter(t=>tasks.some(x=>x.pluginId===t.pluginId)||explicit.some(({record,bindings})=>
      bindings.some(b=>b.pluginId===t.pluginId)||isRecipe(record)))
    const packs=inspect(access,scope,inspectable),result=[],tokens=terms(query)
    for(const {record,state,bindings} of rows.values()){
      if(!['tool','mcp','plugin','model','service','workflow'].includes(record.kind))continue
      const {id,name,version,source,purpose}=record
      if(id==='crayon-humans'&&!tasks.some(t=>t.hostRun?.toolId===id))continue
      const evidence=matches(record,normalize(query),tokens)
      const builtin=isRecipe(record)
      const named=matches(record,normalize(query),[]).length>0
      const related=items.filter(t=>(named||tasks.some(x=>x.pluginId===t.pluginId))&&
        (bindings.some(b=>b.pluginId===t.pluginId)||builtin&&packs.get(t.pluginId)?.tools.some(v=>v.id===id)))
      if(!evidence.length&&!related.length)continue
      const exact=related.filter(t=>matches(record,normalize(t.skillId+' '+(t.description??'')),[]).length)
      const shared=[...new Set(related.map(t=>t.pluginId))]
      const task=exact.length===1?exact[0]:null
      const pluginId=task?.pluginId??(shared.length===1?shared[0]:undefined)
      const association=task?'skill':pluginId?'package':'name'
      const view=packs.get(pluginId)
      const observed=view?.tools.find(v=>v.id===id&&v.version===version&&v.source===source)
      const missingDependencies=view?.tools.filter(v=>v.required&&
        (!v.projectLinked||!['managed','external'].includes(v.state)||v.action!=='reuse')).map(v=>v.id)??[]
      const ready=observed?.projectLinked===true&&observed.action==='reuse'&&['managed','external'].includes(observed.state)&&
        !missingDependencies.length&&view.canApply===true&&state!=='collected'
      const status=ready?'ready':observed?.state==='missing'?'missing':'unknown'
      result.push({id,name,version,source,purpose,status,registration:state,kind:record.kind,
        association,evidence:evidence.length?evidence:shared,verification:observed?.state??'not_checked',missingDependencies,
        ...(pluginId?{pluginId}:{}),...(task?{skillId:task.skillId}:{})})
    }
    return result.sort((a,b)=>b.evidence.length-a.evidence.length||a.id.localeCompare(b.id)).slice(0,12)
  }catch{return []}
}
