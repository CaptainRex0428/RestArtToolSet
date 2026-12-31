import {toolCandidates} from './tool-routing.mjs'
import {agentRole} from './agent-projection.mjs'
import {reason} from './access.mjs'

// Domain vocabulary supplies extra evidence. Membership always comes from the current authorized index.
const hints={
 'turing-export':['导出独立插件',/(?:技能|智能体|插件|skills?|agents?).{0,12}(?:打包|独立插件|分享包|zip)|(?:打包|分享|导出).{0,12}(?:技能|智能体|插件|skills?|agents?)/i,'核对可分享范围和依赖'],
 'three-d-model-review':['模型复核',/模型法线|法线翻转|翻面|拓扑|网格检查|非流形|mesh audit|normals?/i,'列出网格问题、位置和复现证据'],
 'three-d-material-review':['材质复核',/材质色偏|材质通道|颜色空间|贴图丢失|材质检查|材质复核|roughness|色彩管理|pbr/i,'核对贴图通道与色彩空间，给出复核证据'],
 'three-d-export-check':['导出检查',/(?:glb|gltf|fbx).{0,8}(?:回导|导出|重导|检查|验收|验证)|(?:回导|导出|检查|验收).{0,8}(?:glb|gltf|fbx)|导出检查|round.trip/i,'核对导出与回导一致性，列明未验证项'],
 'turing-unreal':['TuringTA',/(?:ue[45]?|unreal|虚幻).{0,16}(?:shader|渲染性能|材质|着色器|gpu)|shader.{0,8}(?:耗时|性能)|turingta/i,'定位渲染开销，区分测量结果和假设'],
 'turing-game-dev':['Gamer',/godot.{0,16}(?:判定|碰撞|跳跃|落地|输入|玩法|原型|游戏|移动)|玩法原型|游戏玩法|游戏开发|游戏碰撞/i,'给出复现条件和玩法验证结果'],
 'turing-garment':['服装设计',/服装设计|版型|制版|marvelous designer|服装打板/i,'核对版型与制作条件'],
 'three-d-blender-bridge':['Blender 连接',/blender.{0,8}(?:mcp|连接|桥接)/i,'核对连接状态和适用范围'],
 'turing-three-d':['三维建模',/三维建模|3d建模|创建三维|blender.{0,8}建模/i,'按要求核对形态、尺寸与可交付性']
}
const safety=/发布|推送|传输|上传|同步|入库|授权|安装|管理器|项目管理|权限管理|删除|转账|支付|部署|publish|deploy|push|install|sync|permission/i
const common=/^(?:检查|复核|查看|使用|进行|审查|分析|项目|任务|工作|输出|验证|处理|帮我|执行|自动|需要|please|check|review|test|project|use|the|and|for)$/i
const words=text=>[...new Set([...new Intl.Segmenter('zh',{granularity:'word'}).segment(text.toLowerCase())]
 .filter(x=>x.isWordLike&&x.segment.length>=2&&!common.test(x.segment)).map(x=>x.segment))]
function score(text,id,description,tokens){
 const exact=text.includes(id.toLowerCase())
 const matches=tokens.filter(w=>description.toLowerCase().includes(w))
 const specific=matches.filter(w=>w.length>=4||/[一-龥]/.test(w))
 return exact?[100,[id]]:specific.length>=2||specific.some(w=>w.length>=5)?[Math.min(70,24+specific.length*9),specific.slice(0,4)]:[0,[]]
}
export function plan(query,items){
 const none={status:'none',tasks:[]}
 if(!items.length||/不(?:用|要|需)(?:分派|分工|委派|子任务)|禁止委派|不要检查|仅聊天|闲聊/i.test(query))return none
 const parts=query.normalize('NFKC').toLowerCase().split(/[,，、;；。\n]|以及|同时|并且|和|\band\b/).map(s=>s.trim()).filter(Boolean)
 if(parts.length>10)return none
 const tasks=new Map()
 for(const text of parts){
  const tokens=words(text),candidates=[]
  for(const item of items){
   const {skillId,pluginId,pluginVersion,agents,description,fingerprint}=item
   const [specialty,pattern,acceptance]=hints[skillId]??[skillId,null,'按技能要求提交可复核结果与限制']
   const match=pattern?.exec(text)
   const [base,evidence]=match?[80,[match[0]]]:score(text,skillId,description,tokens)
   const add=(weight,proof,agent)=>{
    const sensitive=safety.test(text)||['turing-manager','turing-sync','turing-mcp','turing-export'].includes(pluginId)
    const readOnly=sensitive||!/制作|创建|实现|生成|修复|修改|编写|开发|build|create|implement|fix/i.test(text)
    const task={pluginId,pluginVersion,skillId,fingerprint,specialty,acceptance:sensitive?'只提供操作计划、权限要求和风险，不执行变更':acceptance,
      evidence:proof,confidence:'high',readOnly,hostRole:agent?agentRole({pluginId,skillId,agentId:agent.agentId}):readOnly?'explorer':'worker'}
    if(agent)task.agent={agentId:agent.agentId,version:agent.version,sha256:agent.sha256}
    candidates.push({weight,task})
   }
   if(base)add(base,evidence)
   for(const agent of agents){
    const [direct,proof]=score(text,agent.agentId,agent.description,tokens)
    if(direct)add(direct===100?150:base?base+10:direct+5,proof,agent)
   }
  }
  candidates.sort((a,b)=>b.weight-a.weight)
  if(!candidates.length)continue
  if(candidates[1]&&candidates[0].weight-candidates[1].weight<5)return {status:'ambiguous',tasks:[]}
  const {task}=candidates[0]
  const key=task.pluginId+'/'+task.skillId
  if(tasks.has(key)&&tasks.get(key).hostRole!==task.hostRole)return {status:'ambiguous',tasks:[]}
  tasks.set(key,task)
 }
 if(tasks.size>6)return {status:'ambiguous',tasks:[]}
 return tasks.size?{status:'ready',tasks:[...tasks.values()]}:none
}

const dedupe=(rows,key)=>[...new Map(rows.map(row=>[key(row),row])).values()]
export function enrich(result,scope,results,items){
 const {query,root,projectId}=scope
 const solutions=dedupe(results.solutions?.items??[],s=>s.pluginId+'/'+s.solutionId)
 const terms=words(query)
 const matches=solutions.filter(s=>terms.some(w=>[s.solutionId,s.title,s.object,...s.features,s.goal].join(' ').toLowerCase().includes(w)))
 const owners=new Set(matches.map(s=>s.pluginId+'/'+s.skillId))
 if(!/不(?:用|要|需)(?:分派|分工|委派|子任务)|禁止委派|不要检查|仅聊天|闲聊/.test(query)&&result.status==='none'&&owners.size===1&&matches.some(s=>query.toLowerCase().includes(s.solutionId.toLowerCase())||
   terms.some(w=>s.title.includes(w)||s.object.toLowerCase()===w))){
  const candidate=items.find(x=>owners.has(x.pluginId+'/'+x.skillId))
  if(candidate){
   const {pluginId,pluginVersion,skillId,fingerprint}=candidate
   result={status:'ready',tasks:[{pluginId,pluginVersion,skillId,fingerprint,specialty:skillId,confidence:'high',hostRole:'explorer',
    readOnly:true,acceptance:'核对方案适用范围、许可和验证证据',evidence:matches.map(x=>x.solutionId)}]}
  }
 }
 for(const task of result.tasks){
  task.solutions=matches.filter(s=>s.pluginId===task.pluginId&&s.skillId===task.skillId&&s.pluginVersion===task.pluginVersion)
   .map(({pluginId,pluginVersion,skillId,solutionId,version,fingerprint})=>({pluginId,pluginVersion,skillId,solutionId,version,fingerprint,
     lookup:{root,projectId,query:solutionId,sources:['solutions'],pluginId,solutionId}}))
  const signals=result.tasks.length===1?terms:words(task.evidence.join(' '))
  task.experience=dedupe((results.experience?.items??[]).filter(x=>x.type!=='direction'&&signals.some(w=>
    (x.id+' '+x.snippet).toLowerCase().includes(w))),x=>x.id)
    .map(({id,type,version,sha256})=>({id,type,version,sha256}))
 }
 return result
}
export function route(access,scope,results){
 const {root,projectId,query}=scope
 try{
  const indexed=access.call('routing_candidates',{root,projectId})
  const items=indexed.items.filter(row=>access.enabled(row.pluginId))
  const registered=indexed.sources.filter(row=>access.enabled(row.pluginId))
  const routing=enrich(plan(query,items),scope,results,items)
  routing.tools=items.some(x=>x.pluginId==='turing-catalog')?toolCandidates(access,scope,routing.tasks,items):[]
  routing.tools=routing.tools.filter(t=>t.registration!=='builtin'||registered.some(row=>row.pluginId==='turing-catalog'&&row.id===t.id&&row.version===t.version))
  routing.mcp=matchOperations(query,registered)
  applyTools(routing,items,query)
  for(const task of routing.tasks)task.mcp=routing.mcp.filter(op=>op.skillIds.includes(task.skillId)).map(op=>op.id)
  return routing
 }catch(error){
  if(['STALE_AUTHORIZATION','TIMEOUT','PAUSED'].includes(reason(error)))throw error
  return {status:'none',tasks:[]}
 }
}

export function applyTools(routing,items,query){
 const precise=routing.tools.filter(row=>row.association==='skill'&&row.evidence.some(w=>
   [row.id,row.name].some(n=>n.toLowerCase()===w.toLowerCase())))
 const targets=new Set(precise.map(x=>x.pluginId+'/'+x.skillId))
 if(routing.status==='none'&&targets.size===1&&!/不(?:用|要|需)(?:分派|分工|委派|子任务)|禁止委派|不要检查|仅聊天|闲聊/.test(query)){
  const item=items.find(i=>targets.has(i.pluginId+'/'+i.skillId))
  if(item){
   const {pluginId,pluginVersion,skillId,fingerprint}=item
   routing.status='ready'
   routing.tasks.push({pluginId,pluginVersion,skillId,fingerprint,hostRole:'explorer',readOnly:true,specialty:skillId,
    acceptance:'核对工具用途、项目授权和依赖，不自动安装或执行',evidence:precise.map(x=>x.id),confidence:'high',solutions:[],experience:[]})
  }
 }
 for(const task of routing.tasks){
  task.tools=routing.tools.filter(row=>row.association==='skill'&&row.pluginId===task.pluginId&&row.skillId===task.skillId).map(row=>row.id)
  task.packageTools=routing.tools.filter(row=>row.association==='package'&&row.pluginId===task.pluginId).map(row=>row.id)
 }
}

export function matchOperations(query,registered){
 const text=query.normalize('NFKC').toLowerCase(),tokens=words(text)
 const matches=[]
 for(const {kind,id,pluginId,pluginVersion,version,purpose,entry,fingerprint,skillIds} of registered){
  if(kind!=='mcp'||!/^[a-z][a-z0-9_-]{1,95}$/.test(id)||!/^[0-9a-f]{64}$/.test(fingerprint))continue
  const exact=text.split(/[^a-z0-9_-]+/).includes(id)
  const evidence=exact?[id]:tokens.filter(w=>purpose.toLowerCase().includes(w))
  if(!exact&&evidence.length<2)continue
  matches.push({id,pluginId,pluginVersion,version,entry,fingerprint,skillIds,evidence:evidence.slice(0,4),automaticExecution:false,score:exact?100:evidence.length})
 }
 return matches.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,8).map(({score,...row})=>row)
}
