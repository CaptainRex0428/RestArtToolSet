'use strict'

function localWorkbench({post,act,showPage}){
 const names={project:'项目',plugin:'插件',skill:'技能',agent:'Agent',tool:'工具',mcp:'MCP',hook:'Hook',asset:'登记工程',script:'脚本',template:'模板',data:'数据'}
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
 let selected='',index='',dispose,view,rows,edges,kind='',query='',offset=0,page,first=true
 const size=24
 function leave(next){
  dispose?.()
  dispose=view=rows=edges=undefined
  if(!['workbench','graph'].includes(next))index=''
  if(next==='workbench'&&page==='graph'){kind='';query='';offset=0}
 }
 function go(next,id){
  if(id!==undefined)selected=id
  act(()=>showPage(next))
 }
 function groups(n){
  const grouped=new Map()
  function add(label,m){
   const key=label
   if(!grouped.has(key))grouped.set(key,new Map())
   grouped.get(key).set(m.id,m)
  }
  for(const {label,other,out} of edges.get(n.id)){
   add(out?label:'来源 · '+label,other)
   if(n.kind==='project'&&other.kind==='plugin'&&label==='整包分配'){
    for(const item of edges.get(other.id)){
     if(item.out&&item.label==='包含组件')add('整包内发现的组件',item.other)
    }
   }
  }
  return grouped
 }
 function card(n,label){
  return '<button data-local="node:'+n.id+'" class="benchRow" data-kind="'+n.kind+'" aria-pressed="'+(n.id===selected)+'">'+icon(n.kind)+'<span>'+esc(n.label)+'</span><small>'+esc(label)+'</small></button>'
 }
 function details(){
  const n=rows.get(selected)
  if(!n){$('benchDetail').innerHTML='<p>选择项目或资源，查看来源和关联。</p>';return}
  const grouped=groups(n)
  const links=[...grouped].sort(([a],[b])=>Number(a.startsWith('整包内'))-Number(b.startsWith('整包内'))).map(([key,list])=>'<details '+(!key.startsWith('整包内')&&list.size<=8?'open':'')+'><summary>'+esc(key)+' · '+list.size+'</summary><div class="benchLinks">'+[...list.values()].map(v=>card(v,names[v.kind]+' · '+v.source)).join('')+'</div></details>').join('')
  $('benchDetail').innerHTML='<div class="between"><span class="pill" data-kind="'+n.kind+'">'+icon(n.kind)+names[n.kind]+'</span><small>'+esc(n.source)+'</small></div><h2>'+esc(n.label)+'</h2>'+
   (n.identifier?'<small>编号 · '+esc(n.identifier)+'</small>':'')+'<p>'+esc(n.detail)+'</p>'+
   '<div class="line">'+button('graph','在 3D 网络中查看','accent')+(n.indexable?button('index','读取已保存的索引'):'')+'</div>'+
   (n.indexable?'<small>不扫描项目。只读前 4 个目录的已保存索引，每个目录最多 500 条，共不超过 800 条。</small>':'')+
   (links||'<small>'+(n.kind==='project'?'当前没有可展示的分配或引用。请在「工程配置」核对关联和授权。':'没有可展示的直接关联。')+'</small>')
 }
 function list(reset=false){
  const q=query.trim().toLowerCase()
  const items=[...rows.values()].filter(n=>(!kind||n.kind===kind)&&(!q||[n.label,n.identifier,n.source,n.detail,names[n.kind]].some(s=>s?.toLowerCase().includes(q))))
  const pos=items.findIndex(n=>n.id===selected)
  if(reset||pos===-1){selected=items[0]?.id||'';offset=0}
  else offset=Math.floor(pos/size)*size
  $('benchCount').textContent=items.length?(offset+1)+'–'+Math.min(offset+size,items.length)+' / '+items.length:'0 项'
  $('benchList').innerHTML=items.length?items.slice(offset,offset+size).map(n=>card(n,names[n.kind]+' · '+n.source)).join(''):'<small>未找到匹配项。请换个关键词或重置筛选。</small>'
  $('benchPager').innerHTML=(offset?button('prev','上一页'):'')+(offset+size<items.length?button('next','下一页'):'')
  $('benchFilters').querySelectorAll('button').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.local==='filter:'+kind)))
  details()
  return items
 }
 function bench(host){
  const counts=new Map()
  for(const n of view.nodes)counts.set(n.kind,(counts.get(n.kind)||0)+1)
  const filters=Object.keys(names).filter(k=>counts.has(k)).map(k=>'<button data-kind="'+k+'" data-local="filter:'+k+'">'+names[k]+' <b>'+counts.get(k)+'</b></button>').join('')
  host.innerHTML='<div id="benchFilters" class="line">'+button('filter:','全部 '+rows.size)+filters+'</div>'+
   '<div class="benchColumns"><section class="panel benchBrowse"><label>搜索项目和资源<input id="benchQuery" type="search" autocomplete="off" placeholder="名称、编号、来源或状态" value="'+esc(query)+'"></label>'+
   '<div class="between"><small id="benchCount" role="status"></small>'+button('clear','重置筛选')+'</div><div id="benchList"></div><div id="benchPager" class="line"></div></section>'+
   '<section class="panel" id="benchDetail" aria-label="来源与关联"></section></div>'
  if(kind&&!counts.has(kind))kind=''
  list()
  const active=$('benchList').querySelector('[aria-pressed=true]')
  if(active)$('benchList').scrollTop=active.getBoundingClientRect().top-$('benchList').getBoundingClientRect().top-4
  $('benchQuery').oninput=e=>{query=e.target.value;list(true)}
 }
 function choose(action){
  const [op,id]=action.split(':')
  if(op==='graph'||op==='workbench')return go(op)
  if(op==='refresh'||op==='index'||op==='unload'){
   if(op==='unload')index=''
   if(op==='index')index=selected
   return act(()=>showPage(page))
  }
  if(op==='clear'||op==='filter'){
   kind=id||''
   if(op==='clear')query=$('benchQuery').value=''
   list(true)
  }else if(op==='node'){
   if(!rows.has(id))return
   const currentList=$('benchList'),top=currentList.scrollTop
   if(!currentList.querySelector('[data-local="node:'+id+'"]')){kind='';query=$('benchQuery').value=''}
   selected=id
   list()
   currentList.scrollTop=top
   if(innerWidth<=820)$('benchDetail').scrollIntoView({block:'start'})
  }else if(op==='prev'||op==='next'){
   const items=list()
   selected=items[offset+(op==='prev'?-size:size)]?.id||''
   list()
  }
  if(op!=='node')$('benchList').scrollTop=0
 }
 async function open(next){
  page=next
  const graph=page==='graph'
  const host=$('overview')
  host.innerHTML='<section class="panel" role="status">正在读取本机清单…</section>'
  try{view=await post('local',index?{index}:{})}
  catch(e){host.innerHTML='<section class="panel">未能读取本机清单。请重新打开此页。</section>';throw e}
  index=view.index
  rows=new Map(view.nodes.map(n=>[n.id,n]))
  edges=new Map(view.nodes.map(n=>[n.id,[]]))
  for(const {from,to,label} of view.edges){
   edges.get(from).push({other:rows.get(to),out:true,label})
   edges.get(to).push({other:rows.get(from),out:false,label})
  }
  if(!rows.has(selected))selected=first&&rows.has(view.focus)?view.focus:''
  if(!graph&&selected&&kind&&rows.get(selected).kind!==kind){kind='';query=''}
  first=false
  const count=view.nodes.filter(n=>n.kind==='project').length
  const context=view.sidebar?'侧栏快照 · '+new Date(view.sidebarAt).toLocaleString('zh-CN')+'。刷新不会重读侧栏。':'未收到侧栏快照。请在支持读取项目列表的 Codex 新任务中说「打开离线工作台」。'
  const notes=[!view.sync?'Sync 不可用，只展示侧栏和本机资源。':!view.assets?'未能读取本机资产登记。':'',view.truncated?'已达到读取上限，只展示部分条目。':'',view.indexNote].filter(Boolean)
  const metric=(value,label)=>'<div><strong>'+value+'</strong><small>'+label+'</small></div>'
  host.innerHTML='<section class="panel benchHead"><div class="benchLine"><div class="benchTitle">'+icon(page)+'<div><h1>'+(graph?'3D 关联网络':'离线工作台')+'</h1><small>读取于 '+new Date().toLocaleTimeString('zh-CN',{hour12:false})+'</small></div></div>'+
   '<div class="benchMetrics">'+metric(count,'项目')+metric(rows.size-count,'资源')+metric(view.edges.length,'关联')+'</div><div class="line">'+(index?button('unload','收起索引'):'')+button('refresh','刷新本机数据')+button(graph?'workbench':'graph',graph?'返回工作台':'查看 3D 网络')+'</div></div>'+
   '<small>'+esc(context)+' 文件、配置和分配记录不代表实际调用。本页不上传数据。</small>'+
   (notes.length?'<p class="warn" role="status">'+esc(notes.join(' '))+'</p>':'')+'</section><div id="benchContent"></div>'
  host.querySelector('.benchHead').onclick=handle
  const body=$('benchContent')
  if(graph)dispose=managerGraph({host:body,data:view,selected,onSelect:id=>{selected=id},onWorkbench:id=>go('workbench',id)})
  else{bench(body);body.onclick=handle}
 }
 function handle(e){
  const b=e.target.closest('button[data-local]')
  if(b)choose(b.dataset.local)
 }
 return {leave,open}
}
