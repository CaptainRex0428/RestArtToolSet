'use strict'

// Keep precisely the market and proven links to it. A project sharing a
// resource is not a reason to include that project's unrelated neighbours.
function managerLocalScope(view,marketOnly,stats){
 if(!marketOnly)return {...view,focus:'',index:view.nodes.some(n=>n.indexable&&n.id===view.index)?view.index:''}
 const byId=new Map(view.nodes.map(n=>[n.id,n]))
 const plugins=new Set(view.nodes.filter(n=>n.kind==='plugin'&&n.market==='restart-toolset').map(n=>n.id))
 const keep=new Set(plugins)
 for(const e of view.edges)if(plugins.has(e.from)&&e.label==='包含组件'&&byId.has(e.to))keep.add(e.to)
 const market=new Set(keep)
 const approved=new Set(['整包分配','单项分配','项目引用','项目配置','配置启用','配置停用','授权可用','读取入口','执行脚本','MCP 调用'])
 const include=new Set()
 for(const e of view.edges){
  if(!market.has(e.to))continue
  const n=byId.get(e.from)
  if(!n)continue
  if(n.kind==='project'&&approved.has(e.label)||n.sourceProject&&['项目引用','技能依赖'].includes(e.label)){
   keep.add(e.from)
   if(n.sourceProject)keep.add(n.sourceProject)
   include.add(e)
  }
 }
 const edges=view.edges.filter(e=>include.has(e)||keep.has(e.from)&&keep.has(e.to)&&
  (e.label==='包含组件'||byId.get(e.to)?.sourceProject===e.from&&e.label==='项目发现'))
 stats??=managerProjectStats(view)
 const nodes=view.nodes.filter(n=>keep.has(n.id)).map(n=>n.kind==='project'?{...n,...stats.get(n.id),indexable:false,sourceRoots:0}:n)
 return {...view,nodes,edges,focus:'',index:'',indexNote:'',lineage:'',lineageNote:'',sourceRoot:undefined}
}

// Build each group from the currently allowed snapshot. Labels and folder
// names are presentation only. Never use either as a project or resource key.
function managerKnowledgeScope(view){
 // Only explicit package membership and capability IDs can establish a link.
 // Do not pull in another record for sharing a project or a related topic.
 const keep=new Set(view.nodes.filter(n=>n.kind==='plugin'&&n.market==='restart-toolset').map(n=>n.id))
 const children=new Map()
 for(const {from,to,label} of view.edges)if(managerContains.has(label)){
  if(!children.has(from))children.set(from,[])
  children.get(from).push(to)
 }
 for(const id of keep)for(const child of children.get(id)||[])keep.add(child)
 for(const e of view.edges)if(e.label==='能力关联'&&keep.has(e.to))keep.add(e.from)
 const projects=new Set(view.nodes.filter(n=>n.kind==='project').map(n=>n.id))
 for(const e of view.edges)if(projects.has(e.from)&&keep.has(e.to))keep.add(e.from)
 return {...view,nodes:view.nodes.filter(n=>keep.has(n.id)),edges:view.edges.filter(e=>keep.has(e.from)&&keep.has(e.to))}
}
function managerResourceGroups(graph,hops,query='',filter=''){
 const term=query.trim().toLowerCase()
 const matches=n=>[n.label,n.displayName,n.shortDescription,n.identifier,n.purpose,n.detail,n.source].some(v=>v?.toLowerCase().includes(term))
 const groups=[]
 for(const project of graph.points){
  if(project.kind!=='project')continue
  const whole=!term||matches(project)
  const resources=[]
  const near=managerReach(project,hops)
  for(const [node,depth] of near){
   if(!depth||filter==='skill'&&node.kind!=='skill'||filter==='other'&&node.kind==='skill')continue
   const evidence=new Set()
   for(const {node:prev,label} of node.links){
    if(near.get(prev)===depth-1)evidence.add(label)
   }
   const status=[...evidence].join(' · ')
   if(!whole&&!matches(node)&&!status.toLowerCase().includes(term))continue
   resources.push({node,depth,status})
  }
  if(!whole&&!resources.length)continue
  resources.sort((a,b)=>a.depth-b.depth||Number(b.node.kind==='skill')-Number(a.node.kind==='skill'))
  groups.push({project,resources})
 }
 return groups
}

// Labels are presentation only. Search and evidence retain the exact identifiers.
function managerDisplayName(n){
 const id=n.identifier
 if(!id)return n.displayName
 if(n.kind==='plugin'&&n.market==='restart-toolset')return id==='turing-three-d'?'Turing 3D':pluginLabel(id)
 if(n.kind==='direction'){
  if(id==='three-d')return '三维建模'
  if(id==='unreal')return 'TuringTA 技术美术'
 }
 if(n.kind==='agent'&&n.source?.startsWith('turing-three-d@restart-toolset · ')){
  const titles={'turingta-lead':'技术美术统筹','turingta-assets':'角色装配与特效核验','turingta-render':'角色渲染核验','turingta-review':'独立复核与迁移验收'}
  if(Object.hasOwn(titles,id))return titles[id]
 }
 if(n.kind!=='skill'||!['turing-design','turing-three-d'].some(pack=>n.source?.startsWith(pack+'@restart-toolset · ')))return n.displayName
 const skillNames={'turing-three-d':'三维创作指导','turing-unreal':'Unreal 导入与性能检查','turing-garment':'数字服装指导',
  'design-stanford-thinking':'斯坦福设计思维','design-double-diamond':'双钻设计模型',
  'three-d-blender-bridge':'Blender 连接','three-d-model-review':'模型检查','three-d-material-review':'材质检查','three-d-export-check':'导出检查',
  'toon-sdf-normal-baker':'SDF Normal Baker',
  'turingta-route':'技术美术分工',
  'turingta-material':'角色装配与材质',
  'turingta-payload':'角色着色与数据传递',
  'turingta-lookdev':'角色灯光与曝光',
  'turingta-shadow':'逐灯投影与自阴影',
  'turingta-transfer':'方案迁移与归档',
  'turingta-trace':'运行时追踪',
  'turingta-ui':'界面绘制与命中',
  'turingta-vfx':'Niagara 与角色特效',
  'turingta-author':'材质资产写入',
  'turingta-engine':'引擎着色研发',
  'turingta-history':'项目历史经验',
  'turingta-recovery':'技能备份与恢复'}
 return Object.hasOwn(skillNames,id)?skillNames[id]:n.displayName
}
function localWorkbench({post,act,showPage}){
 const tabs={projects:'项目',plugins:'插件',knowledge:'知识'}
 let mode='projects'
 const names={direction:'方向',reference:'参考资料',knowledge:'知识',project:'项目',plugin:'插件',skill:'技能',agent:'Agent',solution:'方案',tool:'工具',mcp:'MCP',hook:'Hook',asset:'登记工程',script:'脚本',template:'模板',data:'数据'}
 function summary(id){
  const {weight,directCount}=projectStats.get(id)
  const {name,range,number}=managerGalaxyProfile(id,directCount)
  const label=esc(name)+' · 样式 '+String(number).padStart(2,'0')+'/40'
  const note=directCount?'同一资源有多条分配、引用或配置记录时，只计一次。插件里的组件计入资源总数，单独关联到项目时才算直连。':
   '本次没读到直连资源，项目仍有自己的小星云。可在「设置 → 工程配置」核对项目关联、分配和授权。'
  return '<div class="benchWeight"><p>'+label+'　直连分档 '+esc(range)+'</p>'+
   '<p>本次快照　直连资源 <b data-total="direct">'+directCount+'</b>　资源总数 <b data-total="resources">'+weight+'</b>　当前可见关系 <b data-total="visible">'+(degree.get(id)||0)+'</b></p>'+
   '<small>'+note+' 版本要求和排除项不计入直连或资源总数。</small></div>'
 }
 const paths={
  workbench:'M3 4h18v16H3z M3 9h18 M10 9v11',
  graph:'M5 6l14 5-10 8-4-13 M8 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M22 11a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M12 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  refresh:'M20 6v5h-5 M4 18v-5h5 M20 11a8 8 0 0 0-15-3 M4 13a8 8 0 0 0 15 3',
  project:'M2 6h8l2 2h10v12H2z M2 11h20',plugin:'M4 7l8-4 8 4v10l-8 4-8-4z M4 7l8 4 8-4 M12 11v10',
  skill:'M14 2L4 14h7l-1 8 10-12h-7z',agent:'M4 7h16v13H4z M12 7V3 M9 12v2 M15 12v2 M2 12v3 M22 12v3',
  tool:'M20 4l-4 4-2-2 4-4a6 6 0 0 0-8 7L3 16l5 5 7-7a6 6 0 0 0 5-10z',
  hook:'M12 3v12a5 5 0 0 1-10 0v-2l3 3 M9 3h6',
  mcp:'M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 4l-4 16',
  data:'M3 5h18v14H3z M3 10h18 M3 14h18'
 }
 const icon=k=>'<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round"><path d="'+(paths[k]||paths.data)+'"/></svg>'
 const button=(key,label,cls='',pressed)=>'<button type="button" data-local="'+esc(key)+'" class="'+cls+'"'+(pressed===undefined?'':' aria-pressed="'+pressed+'"')+'>'+(Object.hasOwn(paths,key)?icon(key):'')+esc(label)+'</button>'
 let selected='',index='',lineage='',rootIndex=0,dispose,rows,edges,view,kind='',query='',marketOnly=false,sidebarOnly=true,days=30
 let visible=[],offset=0,collapsed,lastFilters,scopeHint,degree=new Map(),projectStats=new Map()
 const narrow=matchMedia('(max-width:1099px)')
 const size=24
 // A shorter detail panel must not clamp scrollY when a user is at the bottom.
 // Keep only the visible part of the document, releasing it on the way up.
 function releaseFloor(){
  const content=$('benchContent')
  if(content?.style.minHeight&&scrollY<=0)content.style.removeProperty('min-height')
 }
 function holdViewport(){
  const content=$('benchContent')
  if(scrollY>0)content.style.minHeight=Math.ceil(innerHeight-content.getBoundingClientRect().top)+'px'
 }
 let relationFilter='',revealing=false,hops=1,selectedLevels,groupGraph,resourceFilter='',groupPage=0
 const expanded=new Set()
 function projectStatus(n){
  const notes={read:'',unmapped:'项目尚未关联，未读取目录。',denied:'未获 Sync 项目读取权限，未读取目录。',unavailable:'未能核对目录权限，未读取项目声明。',partial:'仅读取了部分目录的声明。'}
  return [n.sharedRoots?n.sharedRoots+' 个目录与其他项目重叠。你仍可单独配置此项目。':'',Object.hasOwn(notes,n.discovery)?notes[n.discovery]:''].filter(Boolean).join(' ')
 }
 const editProject=n=>view.sync&&n.identifier&&showPage?button('edit:'+n.id,'配置项目'):''
 function directory(){
  groupGraph??=managerGraphView(view,{relation:relationFilter})
  const query=$('directoryQuery').value
  const groups=managerResourceGroups(groupGraph,hops,query,resourceFilter)
  const size=20
  groupPage=Math.min(groupPage,Math.max(0,Math.ceil(groups.length/size)-1))
  $('directoryTotal').textContent=groups.length+' 个项目'
  $('directoryDepth').value=String(hops)
  $('directoryOutput').textContent=hops+' 层'
  for(const b of $('directoryTypes').children)b.setAttribute('aria-pressed',String(b.dataset.local==='show:'+resourceFilter))
  $('directoryGroups').innerHTML=groups.slice(groupPage*size,(groupPage+1)*size).map(({project:n,resources})=>{
   const note=projectStatus(n)
   const count=expanded.has(n.id)?resources.length:32
   const items=resources.slice(0,count).map(({node:m,depth,status})=>{
    const name=m.displayName||m.label
    const summary=m.shortDescription||m.purpose||m.detail||m.source
    const state=(depth===1?'':'第 '+depth+' 层 · ')+status+(m.unresolved?' · 未核实':'')
    return '<button class="drItem" data-local="inspect:'+m.id+'" data-kind="'+m.kind+'" title="'+esc([name,m.identifier||m.label,summary,state].join(' · '))+'">'+
     '<span class="drIcon">'+icon(m.kind)+'</span><strong>'+esc(name)+'</strong><small>'+esc(summary)+'</small><span class="drState">'+esc(state)+'</span></button>'
   }).join('')
   return '<section class="drGroup"><div class="drHeading"><button data-local="project:'+n.id+'" title="在星图中聚焦"><strong>'+esc(n.label)+'</strong><span aria-hidden="true">›</span></button>'+
    '<small>'+esc(n.identifier||n.id)+'</small><small>'+resources.length+' 项</small>'+editProject(n)+'</div>'+
    (note?'<small class="drHint">'+esc(note)+'</small>':'')+
    (items?'<div class="drGrid">'+items+'</div>':'<small class="drHint">当前范围内没有匹配的资源。</small>')+
    (resources.length>count?button('expand:'+n.id,'显示其余 '+(resources.length-count)+' 项'):'')+'</section>'
  }).join('')||'<p>没找到匹配的项目。请换个关键词，或回到星图切换范围。</p>'
  $('directoryPages').innerHTML=(groupPage?button('groups:prev','上一页'):'')+((groupPage+1)*size<groups.length?button('groups:next','下一页'):'')
 }
 function resetDirectory(){
  groupPage=0
  expanded.clear()
  directory()
  $('directoryGroups').scrollTop=0
 }
 function projectDialog(){
  return '<dialog id="projectDirectory" aria-labelledby="directoryTitle">'+
   '<div class="between"><div class="line"><h2 id="directoryTitle">项目资源</h2><small id="directoryTotal" role="status"></small></div>'+button('closeDirectory','关闭')+'</div>'+
   '<div class="drControls"><input type="search" id="directoryQuery" autocomplete="off" aria-label="搜索项目和关联资源" placeholder="搜索项目、技能、编号或关系" autofocus>'+
   '<div id="directoryTypes" class="benchScope" role="group" aria-label="资源类别">'+button('show:','全部')+button('show:skill','技能')+button('show:other','其他')+'</div>'+
   '<label class="mg-depth">关联层数<input id="directoryDepth" type="range" min="1" max="10" step="1" aria-label="项目资源关联层数"><output id="directoryOutput"></output></label></div>'+
   '<small class="drKey">'+(marketOnly?'仅显示与 RestArtToolSet 相关的项目。':'')+'第 1 层显示项目直接关联的资源。向右拖动可展开组件和依赖。发现、引用和配置记录不代表已调用或已授权。</small>'+
   '<div id="directoryGroups"></div><div id="directoryPages" class="line"></div></dialog>'
 }
 function leave(reset=true){
  if(reset){mode='projects';marketOnly=false;sidebarOnly=true}
  window.removeEventListener('scroll',releaseFloor)
  narrow.removeEventListener('change',responsive)
  dispose?.()
  dispose=view=rows=edges=undefined
  selected=index=lineage=kind=query=''
  rootIndex=0
  selectedLevels=groupGraph=undefined
  hops=1
  visible=[]
  projectStats.clear()
 }
 function groups(n){
  const grouped=new Map()
  function add(label,m){
   const key=label
   if(!grouped.has(key))grouped.set(key,new Map())
   grouped.get(key).set(m.id,m)
  }
  for(const {label,other,out} of edges.get(n.id)){
   if(!managerMatchRelation(label,relationFilter)||selectedLevels&&!selectedLevels.has(other.id))continue
   const reverse={'包含方向':'所属插件','包含组件':'所属插件','方向技能':'所属方向','技能参考':'引用此资料的技能','声明工具':'声明此工具','知识关联':'关联项目','能力关联':'关联知识','知识引用':'引用此知识','项目能力':'来源项目','整包分配':'分配此包的项目','单项分配':'分配此项的项目','登记引用':'引用此项的项目','依赖':'依赖此项','提炼方法':'使用此方法','提炼自':'基于此项提炼','替代':'替代此项','历史版本':'后续版本','经验来源':'关联经验的能力','引用母版':'引用此母版','项目覆盖':'采用此规则'}
   add(out?'→ '+label:'← '+(reverse[label]||label),other)
  }
  for(const [id,depth] of selectedLevels||[]){
   if(depth>1)add('第 '+depth+' 层',rows.get(id))
  }
  return grouped
 }
 const states={pending:'待蒸馏',missing:'缺失',unavailable:'不可用',disabled:'已停用',installed:'已安装',active:'已有入口',declared:'仅声明'}
 const condition=n=>mode==='projects'?'':n.unresolved?'未核实':Object.hasOwn(states,n.state)?states[n.state]:''
 function card(n,description,badge=''){
  return '<button data-local="node:'+n.id+'" class="benchRow" data-muted="'+(!!condition(n)&&(n.unresolved||['pending','missing','disabled','unavailable'].includes(n.state)))+'" data-kind="'+n.kind+'" aria-pressed="'+(n.id===selected)+'">'+icon(n.kind)+'<span>'+esc(n.displayName||n.label)+'</span><small>'+esc((condition(n)?condition(n)+' · ':'')+description)+'</small>'+badge+'</button>'
 }
 function sourceControl(n){
  if(!n.sourceRoots||marketOnly)return ''
  const active=lineage===n.id
  const choice=n.sourceRoots>1?'<select id="benchSourceRoot" aria-label="查看能力来源的目录">'+Array.from({length:n.sourceRoots},(_,i)=>'<option value="'+i+'"'+(active&&rootIndex===i?' selected':'')+'>第 '+(i+1)+' 个目录</option>').join('')+'</select>':''
  return '<div class="line">'+choice+button('sources',active?'重新读取来源':'查看能力来源')+
   '<small>只显示所选目录的 Distill 关系记录，可按关系类型筛选。</small></div>'
 }
 function observer(n){
  const problem=(!view.sync&&!n.observation?'请先安装并启用 Sync，关联项目。':'')+({missing:'请从市场单独安装 Turing MCP。',disabled:'请先启用 Turing MCP。',unverified:'请核对 Turing MCP 的来源和版本。',outdated:'请将 Turing MCP 更新至 0.4.0 或以上版本。'}[n.observer||view.observer]||'')
  const status={empty:'所选时段内未观测到可核实的事件。',read:'仅显示当前授权和版本仍能核实的事件。',partial:'有些记录或目录无法核实，已隐藏。请检查版本、授权和目录重叠情况。',disabled:'本机观察尚未开启。',denied:n.optedIn?'无法核实此目录的观察权限。请检查目录重叠、插件状态和本机授权。':'请先分配 Turing MCP 并在本机授权。',unavailable:'暂时无法读取本机记录。'}
  const control=n.identifier&&typeof n.optedIn==='boolean'&&(n.optedIn||!problem)?'<button type="button" data-act="usage" data-id="'+esc(n.identifier)+'" data-enable="'+(!n.optedIn)+'">'+(n.optedIn?'关闭本机观察':'开启本机观察')+'</button>':''
  return '<div class="line benchObserver">'+control+'<small>'+esc(problem||status[n.observation]||'请先关联项目并授权。')+
   (n.optedIn?' 请在 Codex 核对 PostToolUse 的信任状态。':'')+' 未观测到事件不代表从未使用。</small></div>'
 }
 function evidence(n){
  return edges.get(n.id).filter(e=>managerMatchRelation(e.label,relationFilter)&&e.sources?.length&&(!selectedLevels||selectedLevels.has(e.other.id))).map(e=>{
   const title=(e.out?'→ ':'← ')+(e.other.displayName||e.other.label)+(e.other.identifier?' · '+e.other.identifier:'')+' · '+e.label
   const records=(e.records||[]).map(r=>'<small class="'+(r.failureCount?'warn':'')+'">'+esc(r.directory+' · '+r.count+' 次 · 成功 '+r.successCount+' · 失败 '+r.failureCount+' · 结果未知 '+r.unknownCount+' · 最近 '+new Date(r.lastAt).toLocaleString('zh-CN')+' · '+r.version.slice(0,12))+'</small>').join('')
   return '<li><button data-local="node:'+e.other.id+'">'+esc(title)+'</button><small>'+esc(e.sources.join('、'))+'</small>'+records+'</li>'
  }).join('')
 }
 function details(){
  const panel=$('benchDetail'),n=rows.get(selected)
  if(!n){
   panel.innerHTML='<small>'+esc(scopeHint)+'</small>'
   return
  }
  const proof=evidence(n)
  const links=[...groups(n)].map(([key,list])=>'<details '+(list.size<=8?'open':'')+'><summary>'+esc(key)+' · '+list.size+'</summary><div class="benchLinks">'+[...list.values()].map(v=>card(v,names[v.kind]+' · '+(v.purpose||v.source))).join('')+'</div></details>').join('')
  panel.innerHTML='<div class="between"><div class="line"><span class="pill" data-kind="'+n.kind+'">'+icon(n.kind)+names[n.kind]+'</span><h2>'+esc(n.displayName||n.label)+'</h2></div>'+
   '<div class="line">'+button('focus','聚焦此项','accent')+button('deselect','取消选择')+'</div></div>'+
   '<small>'+esc(condition(n)?condition(n)+' · ':'')+'来源 · '+esc(n.source||'本机清单')+(n.identifier||n.displayName?'　原始编号 · '+esc(n.identifier||n.label):'')+'</small><p>'+esc(n.detail||n.purpose||'')+'</p>'+(n.shortDescription?'<p>'+esc(n.shortDescription)+'</p>':'')+
   (n.kind==='project'?(mode==='projects'?summary(n.id)+observer(n):'')+'<div class="line">'+editProject(n)+'<small>'+esc(projectStatus(n))+'</small></div>'+sourceControl(n):'')+
   ((degree.get(n.id)||0)<edges.get(n.id).length?'<small>部分关联已隐藏。点「重置」恢复。</small>':'')+
   (mode==='projects'&&n.indexable?'<div class="line">'+button('index','读取已保存的索引')+'<small>索引来自已保存的快照。只读前 4 个目录，每个目录最多 500 条，共不超过 800 条。切换范围时会重新核对权限。索引只在「全局」显示。项目声明按授权另行读取。</small></div>':'')+
   (proof?'<details class="benchEvidence" open><summary>关联依据</summary><ul>'+proof+'</ul></details>':'')+
   (links||(n.kind==='project'?'':'<small>当前范围内没有可展示的直接关联。</small>'))
 }
 function list(){
  $('benchCount').textContent=visible.length?(offset+1)+'–'+Math.min(offset+size,visible.length)+' / '+visible.length:'0 项'
  $('benchList').innerHTML=visible.length?visible.slice(offset,offset+size).map(id=>{
   const n=rows.get(id),count=degree.get(id)||0
   return card(n,names[n.kind]+' · '+(n.shortDescription||n.purpose||n.source),count?'<b aria-label="当前图中 '+count+' 条关联">'+count+'</b>':'')
  }).join(''):'<small>'+(!rows.size&&marketOnly?'未发现 RestArtToolSet 插件。切换到「全局」可查看其他本机资源。':'没有匹配项。请换个关键词或重置筛选。')+'</small>'
  $('benchPager').innerHTML=(offset?button('prev','上一页'):'')+(offset+size<visible.length?button('next','下一页'):'')
  $('benchList').scrollTop=0
 }
 function responsive(){
  collapsed=undefined
  showStats(!narrow.matches)
 }
 function showStats(show){
  $('benchFloat').hidden=!show
  $('benchToggle').setAttribute('aria-expanded',String(show))
 }
 function statistics(lines,relation){
  const counts=new Map()
  degree=new Map()
  for(const {from,to,label} of lines){
   counts.set(label,(counts.get(label)||0)+1)
   degree.set(from,(degree.get(from)||0)+1)
   if(to!==from)degree.set(to,(degree.get(to)||0)+1)
  }
  const picker=$('benchPick')
  picker.innerHTML='<option value="">选择节点查看关联</option>'+visible.map(id=>{
   const n=rows.get(id)
   return '<option value="'+id+'">'+names[n.kind]+' · '+esc(n.displayName||n.label)+' · '+esc(n.source)+'</option>'
  }).join('')
  picker.disabled=!visible.length
  const totals=[...counts].map(([label,total])=>'<button data-local="relation:'+esc(label)+'" aria-pressed="'+(relation===label)+'"><span>'+esc(label)+'</span><b>'+total+'</b></button>').join('')
  const ranking=visible.filter(id=>degree.has(id)).sort((a,b)=>degree.get(b)-degree.get(a)).slice(0,6).map(id=>{
   const n=rows.get(id)
   return '<button data-kind="'+n.kind+'" data-local="node:'+id+'"><span>'+esc(n.displayName||n.label)+'</span><b>'+degree.get(id)+'</b></button>'
  }).join('')
  $('benchTypes').innerHTML=totals||'<small>当前图中没有直接关联。</small>'
  $('benchRank').innerHTML=ranking
  $('benchRankTitle').hidden=!ranking
 }
 function onReach(near){
  const linked=new Map()
  for(const [point,depth] of near)linked.set('node:'+point.id,depth)
  for(const el of $('benchList').children){
   const depth=linked.get(el.dataset.local)
   if(depth===undefined)delete el.dataset.distance
   else el.dataset.distance=String(depth)
  }
 }
 function onView(ids,term,type,lines,relation,weights,base){
  if(relationFilter!==relation){relationFilter=relation;groupGraph=undefined}
  hops=base.hops
  if(!revealing)$('benchGraph').style.removeProperty('--reveal-gap')
  const subset=base&&(base.center||base.relation)?managerGraphView(view,base).points:view.nodes
  const counts=new Map()
  for(const n of subset)counts.set(n.kind,(counts.get(n.kind)||0)+1)
  const filters=Object.keys(names).filter(k=>counts.has(k)||k===type).map(k=>'<button data-kind="'+k+'" data-local="filter:'+k+'">'+names[k]+' <b>'+(counts.get(k)||0)+'</b></button>').join('')
  const controls=$('benchFilters')
  const html=button('filter:','全部 '+subset.length)+filters
  if(lastFilters!==html){
   controls.innerHTML=html
   lastFilters=html
  }
  query=term
  kind=type
  if($('benchQuery').value!==query)$('benchQuery').value=query
  $('benchFilters').querySelectorAll('button').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.local==='filter:'+kind)))
  visible=ids
  statistics(lines,relation)
  offset=0
  list()
 }
 function onSelect(id,levels){
  selectedLevels=levels&&new Map(Array.from(levels,([n,d])=>[n.id,d]))
  if(closeOtherProject(id))return
  if(selected!==id)holdViewport()
  selected=id
  $('benchPick').value=id
  for(const item of $('benchRank').children)item.setAttribute('aria-pressed',String(item.dataset.local==='node:'+id))
  const pos=visible.indexOf(id)
  if(pos!==-1&&Math.floor(pos/size)*size!==offset){offset=Math.floor(pos/size)*size;list()}
  const box=$('benchList')
  for(const el of box.querySelectorAll('button')){
   const active=el.dataset.local==='node:'+id
   el.setAttribute('aria-pressed',String(active))
   if(active){
    const b=box.getBoundingClientRect(),r=el.getBoundingClientRect()
    if(r.top<b.top||r.bottom>b.bottom)box.scrollTop+=r.top-b.top-4
   }
  }
  details()
  $('benchDetail').scrollTop=0
 }
 function reveal(id){
  // A hidden neighbour may require removing the project focus toolbar.
  // Preserve its occupied height until the next explicit view change.
  const scope=$('benchGraph').querySelector('.mg-scope')
  if(!scope.hidden){
   const height=scope.getBoundingClientRect().height+parseFloat(getComputedStyle(scope.parentElement).rowGap)
   $('benchGraph').style.setProperty('--reveal-gap',height+'px')
  }
  revealing=true
  try{dispose.reveal(id)}finally{revealing=false}
 }
 function closeOtherProject(id,focus=false){
  if(!lineage||id===lineage||rows?.get(id)?.kind!=='project')return false
  lineage=index=query=kind=''
  selected=focus?'':id
  void act(()=>open(focus?id:''))
  return true
 }
 function choose(action){
  const [op,...parts]=action.split(':'),id=parts.join(':')
  if(op==='directory'){
   resetDirectory()
   $('projectDirectory').showModal()
   return
  }
  if(op==='closeDirectory')return $('projectDirectory').close()
  if(op==='show'){
   resourceFilter=id
   return resetDirectory()
  }
  if(op==='groups'){
   groupPage+=id==='prev'?-1:1
   directory()
   $('directoryGroups').scrollTop=0
   return
  }
  if(op==='expand'){
   expanded.add(id)
   return directory()
  }
  if(op==='edit'||op==='inspect'||op==='project'){
   const n=rows.get(id)
   if(!n)return
   $('projectDirectory').close()
   if(op==='edit')return act(()=>showPage('projects',{id:n.identifier,sidebar:n.source!=='Sync 项目'}))
   if(op==='project'){
    if(!closeOtherProject(id,true))dispose.focus(id,hops)
   }else if(visible.includes(id))dispose.select(id)
   else reveal(id)
   $('benchGraph').scrollIntoView({block:'nearest'})
   return
  }
  if(op==='scope'||op==='sidebar'||op==='view'){
   if(op==='view'&&(!Object.hasOwn(tabs,id)||id===mode))return
   if(op==='scope'&&marketOnly===(id==='market'))return
   return act(()=>{
    if(op==='view'){
     // A view switch drops the previous selection and explicit local source.
     mode=id
     if(mode==='projects')sidebarOnly=true
     marketOnly=false
    }else if(op==='sidebar')sidebarOnly=!sidebarOnly
    else marketOnly=id==='market'
    selected=query=kind=lineage=index=relationFilter=resourceFilter=''
    selectedLevels=undefined
    rootIndex=groupPage=0
    expanded.clear()
    return open('',true)
   })
  }
  if(['refresh','index','unload','sources','hideSources'].includes(op)){
   return act(()=>{
    if(op==='unload')index=''
    if(op==='hideSources')lineage=''
    if(op==='sources'&&rows.get(selected)?.sourceRoots){
     lineage=selected
     rootIndex=Number($('benchSourceRoot')?.value??0)
     if(index!==selected)index=''
    }
    if(op==='index'&&mode==='projects'&&rows.get(selected)?.indexable)index=selected
    return open()
   })
  }
  if(op==='toggle'){
   collapsed=!$('benchFloat').hidden
   showStats(!collapsed)
  }else if(op==='relation')dispose.relation(id)
  else if(op==='filter')dispose.filter(query,id===kind?'':id)
  else if(op==='clear')dispose.clear()
  else if(op==='deselect')dispose.select('')
  else if(op==='focus'&&selected){
   dispose.focus(selected,hops)
   $('benchGraph').scrollIntoView({block:'nearest'})
  }else if(op==='node'&&rows.has(id)){
   if(visible.includes(id))dispose.select(id)
   else reveal(id)
   if(narrow.matches)showStats(false)
  }else if(op==='prev'||op==='next'){
   const target=offset+(op==='prev'?-size:size)
   if(target<0||target>=visible.length)return
   dispose.select('')
   offset=target
   list()
  }
 }
 async function open(focusProject='',resetScope=false){
  const host=$('overview'),pose=dispose?.pose(),classic=mode==='projects'
  const switcher='<div class="benchScope benchViews" role="group" aria-label="星图视图">'+Object.entries(tabs).map(([id,name])=>button('view:'+id,name,'',mode===id)).join('')+'</div>'
  if(resetScope&&pose)Object.assign(pose,{center:'',relation:'',hops:1,zoom:1})
  dispose?.()
  for(const kind of Object.keys(names))host.style.setProperty('--star-'+kind,managerStarColor(kind))
  dispose=undefined
  host.innerHTML='<section role="status">正在读取本机清单…</section>'
  try{
   // Each request rechecks the previous explicit index grant on the server.
   const request={marketOnly,days,sidebarOnly:classic&&sidebarOnly,view:mode}
   if(classic&&!marketOnly&&index)request.index=index
   if(lineage&&!marketOnly)Object.assign(request,{lineage,rootIndex})
   const snapshot=await post('local',request)
   index=snapshot.index||''
   lineage=snapshot.lineage||''
   rootIndex=snapshot.sourceRoot||0
   const totals=managerProjectStats(snapshot)
   view={...managerLocalScope(snapshot,classic&&marketOnly,totals),view:mode}
   if(mode==='knowledge'&&marketOnly)view=managerKnowledgeScope(view)
   if(!classic)view.nodes=view.nodes.map(n=>{
    const displayName=managerDisplayName(n)
    return displayName?{...n,displayName}:n
   })
   projectStats=new Map(view.nodes.filter(n=>n.kind==='project').map(n=>[n.id,totals.get(n.id)]))
  }catch(e){
   leave(false)
   host.innerHTML='<section class="panel">未能读取本机清单。请切换视图或刷新。</section>'+switcher+button('refresh','刷新本机数据')
   for(const b of host.querySelectorAll('[data-local]'))b.onclick=()=>choose(b.dataset.local)
   throw e
  }
  groupGraph=undefined
  rows=new Map(view.nodes.map(n=>[n.id,n]))
  edges=new Map(view.nodes.map(n=>[n.id,[]]))
  const counts=new Map()
  for(const n of view.nodes)counts.set(n.kind,(counts.get(n.kind)||0)+1)
  for(const {from,to,...relation} of view.edges){
   edges.get(from).push({other:rows.get(to),out:true,...relation})
   edges.get(to).push({other:rows.get(from),out:false,...relation})
  }
  if(!rows.has(selected))selected=''
  if(!counts.has(kind))kind=''
  const total=counts.get('project')||0
  const assigned=view.edges.some(e=>rows.get(e.from)?.kind==='project'&&managerMembership.has(e.label))
  scopeHint=marketOnly?'悬停查看关联，点选查看来源。':sidebarOnly?'按侧栏筛选项目，保留全局资源。关闭「只看侧栏」可查看其他本机项目。':'全局列出本机项目。只有获准读取的目录才会显示项目声明。'
  if(marketOnly&&!total&&rows.size)scopeHint='当前只显示 RestArtToolSet 相关资源。要查找项目，请在「设置 → 工程配置」核对项目关联、插件分配和授权。'
  else if(marketOnly&&!assigned&&total)scopeHint='当前快照没有显示项目的直接关联。请在「设置 → 工程配置」核对分配和授权。'
  else if(marketOnly&&total)scopeHint='项目位于各自星系的中心。'+scopeHint
  const context=marketOnly?(view.sidebar?'侧栏快照 '+new Date(view.sidebarAt).toLocaleString('zh-CN')+'。':'未收到侧栏快照。'):'全局资源快照。'
  const notes=[view.skipped?'有 '+view.skipped+' 条项目记录无效或超过读取上限，已跳过。':'',classic&&!marketOnly&&!view.sidebar?'未收到 Codex 的本机项目清单。请让宿主用 list_projects 重新打开 Manager。':marketOnly&&!view.sync?'请核对 Sync 的启用状态。只显示当前可读取的关联。':classic&&marketOnly&&!view.assets?'未能读取本机资产登记。':'',view.truncated?'已达到读取上限，只展示部分条目。':'',view.indexNote,view.lineageNote].filter(Boolean)
  const hint=mode==='knowledge'?marketOnly?'仅显示本市场的插件资料和明确引用这些能力的知识条目。':'可检索插件参考资料、脚本与本机知识镜像。选中条目查看来源和引用。':'选择插件查看方向和技能。放大或搜索可查看参考资料、脚本和工具。'
  if(!classic)scopeHint=hint
  if(mode==='knowledge'){
   const status={stale:'本机知识镜像已过期，内容可能有更新。',partial:'知识镜像仅部分可读。',empty:'本机镜像暂无知识条目。',unavailable:'未读取到知识库镜像。仍可检索已安装插件的资料。'}
   if(Object.hasOwn(status,view.knowledgeStatus))notes.unshift(status[view.knowledgeStatus])
  }
  if(classic&&sidebarOnly){
   if(view.sidebarSource==='registry')notes.unshift('没有收到侧栏列表，暂用 Codex 本机项目注册表，可能与当前侧栏不同。')
   else if(view.sidebarSource!=='live')notes.unshift('无法核对当前侧栏，已隐藏项目。请重新打开管理器，或关闭「只看侧栏」。')
   else if(!total&&!marketOnly)notes.unshift('当前侧栏没有本机项目。关闭「只看侧栏」可查看其他本机项目。')
  }
  const metric=(value,label)=>'<div><strong>'+value+'</strong><small>'+label+'</small></div>'
  const mainCount=classic?total:mode==='plugins'?counts.get('plugin')||0:view.nodes.filter(n=>managerCentral(n,'knowledge')).length
  host.innerHTML='<div id="benchContent"><section class="benchHead"><div class="benchLine"><div class="benchTitle"><h1>'+tabs[mode]+'星图</h1>'+switcher+'</div>'+
   '<div class="benchMetrics"><small>范围内</small>'+metric(mainCount,tabs[mode])+metric(rows.size-mainCount,'资源')+metric(view.edges.length,'关联')+'</div>'+
   '<div class="line">'+(classic?button('directory','项目资源','drOpen'):'')+
   '<label class="benchPeriod">观察时段<select id="benchDays">'+[7,30,90,0].map(d=>'<option value="'+d+'"'+(d===days?' selected':'')+'>'+(d?'近 '+d+' 天':'全部')+'</option>').join('')+'</select></label>'+'<div class="benchScope" role="group" aria-label="数据范围">'+button('scope:all','全局','',!marketOnly)+button('scope:market','RestArtToolSet 相关','',marketOnly)+'</div>'+
   (view.index?button('unload','收起索引'):'')+button('refresh','刷新本机数据')+'</div></div>'+
   (view.lineage?'<div class="line benchSource"><small>能力来源 · '+esc(rows.get(view.lineage)?.label)+' · 目录 '+(view.sourceRoot+1)+'</small>'+button('hideSources','收起来源')+'</div>':'')+
   (notes.length?'<p class="warn" role="status">'+esc(notes.join(' '))+'</p>':'')+'</section>'+
   '<div class="benchKey"><span>'+(classic?'分配与配置':'归属与声明')+'</span><span>已核实引用</span><span>观测事件</span><span>同类事件 ≥ 10 次</span><small>'+(classic?'读取入口不代表执行。次数包含失败和结果未知的记录。':'箭头指向关联目标。灰色表示待蒸馏、缺失、未核实或停用。声明不代表已调用。')+'</small></div>'+
   '<div class="benchColumns"><section id="benchGraph" aria-label="项目星图"><div id="benchStage"></div>'+
   '<button type="button" data-local="toggle" id="benchToggle" aria-controls="benchFloat">关联概览</button>'+
   '<aside id="benchFloat" aria-label="关联概览" hidden><select id="benchPick" aria-label="选择节点查看关联"></select>'+
   '<small>拖动滑块调整关联层数。箭头指向记录中的目标。</small><h3>关系类型</h3><div id="benchTypes"></div>'+
   '<h3 id="benchRankTitle">关联较多的节点</h3><div id="benchRank"></div></aside></section>'+
   '<aside class="benchBrowse"><div class="between"><h2>'+(classic?marketOnly?'本机资源':'本机项目与资源':tabs[mode]+'与资源')+'</h2><small id="benchCount" role="status"></small></div>'+
   '<input id="benchQuery" aria-label="搜索项目和资源" type="search" autocomplete="off" placeholder="搜索名称、编号、来源或说明">'+
   '<div id="benchFilters" class="line" role="group" aria-label="当前项目和关系下的资源类型"></div>'+
   '<small class="benchLegend">星点颜色区分类型，条目右侧是直接关系数</small><div id="benchList"></div><div id="benchPager" class="line"></div></aside>'+
   '<section id="benchDetail" aria-label="来源与关联"></section></div>'+
   '<small class="benchNote">'+esc(!classic?hint:marketOnly?'只显示本市场的插件、组件和能核实关联的项目与引用。':context+'。仅在授权范围内核对项目声明。')+' 时段只筛选观测事件。本页不上传数据。</small>'+projectDialog()+'</div>'
  $('benchContent').onclick=e=>{
   const b=e.target.closest('button[data-local]')
   if(b)choose(b.dataset.local)
  }
  $('benchDays').onchange=e=>act(()=>{days=Number(e.target.value);return open()})
  $('directoryQuery').oninput=resetDirectory
  $('directoryDepth').oninput=e=>{
   dispose.setDepth(e.target.value)
   resetDirectory()
  }
  lastFilters=undefined
  const previous={query,kind}
  narrow.addEventListener('change',responsive)
  window.addEventListener('scroll',releaseFloor,{passive:true})
  showStats(collapsed===undefined?!narrow.matches:!collapsed)
  $('benchPick').onchange=e=>{
   dispose.select(e.target.value)
   if(narrow.matches){showStats(false);$('benchToggle').focus({preventScroll:true})}
  }
  dispose=managerGraph({host:$('benchStage'),data:view,selected,onView,onSelect,onReach,pose,focusProject,onProject:id=>closeOtherProject(id,true)})
  if(previous.query||previous.kind)dispose.filter(previous.query,previous.kind)
  $('benchQuery').oninput=e=>dispose.filter(e.target.value,kind)
 }
 return {leave,open}
}
