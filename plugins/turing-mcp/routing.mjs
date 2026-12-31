import {toolCandidates} from './tool-routing.mjs'
import {agentRole,reviewRole} from './agent-projection.mjs'
import {reason} from './access.mjs'

// Domain vocabulary supplies extra evidence. Membership always comes from the current authorized index.
const hints={
 'turing-export':['导出独立插件',/(?:技能|智能体|插件|skills?|agents?).{0,12}(?:打包|独立插件|分享包|zip)|(?:打包|分享|导出).{0,12}(?:技能|智能体|插件|skills?|agents?)/i,'核对可分享范围和依赖'],
 'turingta-author':['材质资产写入',/材质资产写入|编辑材质实例|新建材质函数|创建参数集合|ue-material-agent|修改材质参数/i,'核对目标、编译、保存与跨进程读回'],
 'turingta-engine':['引擎着色研发',/引擎着色研发|旧版着色路径|toon-development|ue-substrate|toonpayload|双编译器/i,'对照分支、编译器、着色路径和历史依据'],
 'turingta-history':['项目历史经验',/项目历史经验|查找历史事故|技术美术记忆|ta-rex|历史决策/i,'按来源和版本回查旧案，核对当前结论'],
 'turingta-recovery':['技能备份与恢复',/技能备份与恢复|恢复项目技能|技能备份|迁移恢复脚本|经验增量采集/i,'核对快照、冲突和隔离恢复证据'],
 'toon-sdf-normal-baker':['SDF Normal Baker',/sdf[ -]+normal[ -]+baker|鼻部法线烘焙|阴影图集生成法线|手绘阴影序列/i,'核对角度、UV、SDF 预览和导出法线误差'],
 'turingta-route':['技术美术分工',/技术美术分工|角色ta交接|渲染ta分派/i,'明确待查阶段与交接证据'],
 'turingta-material':['角色装配与材质',/角色装配与材质|角色装配|角色换装|材质槽错位|材质参数回读|角色衣服材质/i,'对齐网格分段、材质槽与实例参数'],
 'turingta-payload':['角色着色与数据传递',/角色着色与数据传递|eye-003|hair-001|skin-001|虹膜穿边|眼球折射|发片分层|发片逆光|脸身高光|手绘高光|脸部阴影方案|着色载荷|闭包读写/i,'按方案核对数据输入、着色、合成和回读'],
 'turingta-lookdev':['角色灯光与曝光',/角色灯光与曝光|角色过曝|脸部过曝|远近亮度|灰棚验收|角色扫光|角色入场景过曝/i,'控制单一变量并标明曝光与显示条件'],
 'turingta-shadow':['逐灯投影与自阴影',/逐灯投影与自阴影|自阴影|刘海双影|投影外泛|自投排除|casttoonshadow|tooncharacter/i,'核对每盏灯、投射边界与接收关系'],
 'turingta-transfer':['方案迁移与归档',/方案迁移与归档|角色方案迁移|技术美术迁移|角色管线迁移|离线依赖检查/i,'整理可移植实现、依赖和未验证项'],
 'turingta-trace':['运行时追踪',/运行时追踪|角色资源追踪|android偏移|日志时钟|流式加载追踪/i,'给出时间线、证据和首处分歧'],
 'turingta-ui':['界面绘制与命中',/界面绘制与命中|透视命中|控件命中|界面绘制|ui交接/i,'对齐控件绘制和命中区域'],
 'turingta-vfx':['Niagara 与角色特效',/Niagara 与角色特效|niagara|特效挂接|拖尾特效|命中特效/i,'核对挂接、事件、回收及性能预算'],
 'three-d-model-review':['模型复核',/模型法线|法线翻转|翻面|拓扑|网格检查|非流形|mesh audit|normals?(?![ -]+baker)/i,'列出网格问题、位置和复现证据'],
 'three-d-material-review':['材质复核',/材质色偏|材质通道|颜色空间|贴图丢失|材质检查|材质复核|roughness|色彩管理|pbr/i,'核对贴图通道与色彩空间，给出复核证据'],
 'three-d-export-check':['导出检查',/(?:glb|gltf|fbx).{0,8}(?:回导|导出|重导|检查|验收|验证)|(?:回导|导出|检查|验收).{0,8}(?:glb|gltf|fbx)|导出检查|round.trip/i,'核对导出与回导一致性，列明未验证项'],
 'turing-unreal':['TuringTA',/(?:ue[45]?|unreal|虚幻).{0,16}(?:shader|渲染性能|材质|着色器|gpu)|shader.{0,8}(?:耗时|性能)|turingta(?!-)/i,'定位渲染开销，区分测量结果和假设'],
 'turing-game-dev':['Gamer',/godot.{0,16}(?:判定|碰撞|跳跃|落地|输入|玩法|原型|游戏|移动)|玩法原型|游戏玩法|游戏开发|游戏碰撞/i,'给出复现条件和玩法验证结果'],
 'turing-garment':['服装设计',/服装设计|版型|制版|marvelous designer|服装打板/i,'核对版型与制作条件'],
 'three-d-blender-bridge':['Blender 连接',/blender.{0,8}(?:mcp|连接|桥接)/i,'核对连接状态和适用范围'],
 'turing-three-d':['三维建模',/三维建模|3d建模|创建三维|blender.{0,8}建模/i,'按要求核对形态、尺寸与可交付性']
}
// A named method takes precedence. A generic request must describe a design
// decision, not merely mention a demo, a project or the word "design".
const methods={
 'design-stanford-thinking':{
  name:'斯坦福设计思维',named:/斯坦福(?:大学)?(?:的?设计(?:思维|模式|方法|模型|流程)?)?|stanford[ -]design[ -]thinking|\bd\.school\b|design-stanford-thinking/i,
  signal:/设计思维|design thinking|(?:用户|使用者)(?:访谈|调研|观察|研究|需求验证|体验设计)|同理心访谈|可用性测试|原型(?:设计|试验|验证|测试)|(?:验证|测试|设计|做|开发).{0,12}(?:产品原型|交互原型|体验原型|可测试的?\s*demo|产品\s*demo)|(?:做|设计|创建|开发)(?:一?个)?(?:小型?|小)?\s*demo\b|(?:demo|原型).{0,12}(?:用户|假设|体验|可用性)|(?:产品|交互)设计/i,
  acceptance:'说明用户任务和未验证假设，交付可观察的原型与测试判据'
 },
 'design-double-diamond':{
  name:'双钻设计模型',named:/双钻(?:石)?(?:设计|模型|模式|法|流程|框架)?|double[ -]?diamond|design-double-diamond/i,
  signal:/服务设计|流程(?:设计|再造|优化)|(?:规划|设计|梳理|改进|优化|重构|重做).{0,12}(?:流程|产品方案)|(?:产品|服务|项目)(?:规划|立项|方案|计划)|(?:设计|比较|对比|评估|筛选).{0,8}方案|方案(?:设计|取舍|比较|选型)|范围收敛|试点交付|问题界定/i,
  acceptance:'交代问题与方案的取舍，列出试点依据、验收和退出条件'
 }
}
function designChoice(text,paired){
 const choices=Object.keys(methods)
 const named=choices.filter(k=>methods[k].named.test(text))
 if(named.length>1)return null
 if(named.length){
  const key=named[0],word=methods[key].named.exec(text)[0]
  if(/(?:不要(?:使?用|采用)?|不用|别用|无需(?:使用)?|不采用|不使用|跳过|排除)\s*$/.test(text.slice(0,text.indexOf(word))))return
  if(!paired&&/^斯坦福(?:大学)?$/.test(word)&&!/设计|模型|方法|思维|流程|模式|原型|产品|项目计划|demo/.test(text))return
  if(/双钻(?:石)?(?:戒|耳|项链|珠宝|价格|吊坠)/.test(text))return
  return {key,word,weight:98}
 }
 if(/仅(?:改|调整)|只(?:需|要)?(?:改|调整|润色|排期|排版|翻译|美化)|游戏玩法|玩法原型|原型链|设计模式|游戏碰撞|(?:安装|升级|卸载).{0,12}插件/i.test(text))return
 // Use the outer decision for a portfolio or process plan, and the concrete
 // experiment for a prototype. Never substitute an unrequested sibling.
 const key=/项目计划|项目规划|试点交付|方案取舍|范围收敛/.test(text)?'design-double-diamond':choices.find(k=>methods[k].signal.test(text))
 if(key)return {key,word:methods[key].signal.exec(text)[0],weight:74}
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
 const normalized=query.normalize('NFKC').toLowerCase()
 const paired=Object.values(methods).every(m=>m.named.test(normalized))&&!/双钻(?:石)?(?:戒|耳|项链|珠宝|价格|吊坠)|斯坦福大学的?申请/.test(normalized)
 const skipPair=paired&&/(?:不要(?:使用|用|采用)?|不用|别用|无需(?:使用)?|不采用|不使用|跳过|排除)\s*(?:斯坦福|双钻|stanford|double diamond)[^，,。；;\n]{0,18}(?:和|与|以及|\+|\band\b)\s*(?:斯坦福|双钻|stanford|double diamond)/.test(normalized)
 const clauses=paired?normalized.replace(/(?:与|配合|搭配|结合|\+)\s*(?=斯坦福|双钻|stanford|double diamond|design-(?:double|stanford))/g,'，'):normalized
 const parts=clauses.split(/[,，、;；。\n]|以及|同时|并且|和|\band\b/).map(s=>s.trim()).filter(Boolean)
 if(parts.length>10)return none
 const tasks=new Map()
 for(const text of parts){
  const tokens=words(text),candidates=[],choice=skipPair?null:designChoice(text,paired)
  for(const item of items){
   const {skillId,pluginId,pluginVersion,agents,description,fingerprint}=item
   if(pluginId==='turing-development'&&skillId===pluginId)continue // Guidance, never a delegated specialist.
   const method=pluginId==='turing-design'&&Object.hasOwn(methods,skillId)?methods[skillId]:null
   if(method&&choice?.key!==skillId)continue
   const [specialty,pattern,acceptance]=method?[method.name,null,method.acceptance]:hints[skillId]??[skillId,null,'按技能要求提交可复核结果与限制']
   const match=pattern?.exec(text)
   const [base,evidence]=method?[choice.weight,[choice.word]]:match?[80,[match[0]]]:score(text,skillId,description,tokens)
   const add=(weight,proof,agent)=>{
    const sensitive=safety.test(text)||['turing-manager','turing-sync','turing-mcp','turing-export'].includes(pluginId)
    const readOnly=reviewRole(item)||sensitive||!/制作|创建|实现|生成|修复|修改|编写|开发|build|create|implement|fix/i.test(text)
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
