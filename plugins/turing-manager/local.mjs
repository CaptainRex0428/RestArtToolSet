import {createHash} from 'node:crypto'
import path from 'node:path'
import {hostResources,reader} from './resources.mjs'
import {capabilityView} from './capability-view.mjs'
import {declarations,declarationStatus,definitionKey} from './declarations.mjs'
import {approvedItems} from './pack-state.mjs'
import {usageEnabled,readUsage} from './usage-reader.mjs'
import {mayObserve} from './usage-settings.mjs'
import {readRegistry,projectEnabled,assigned,packageName,skillTarget,featurePackages,packSelection} from './project-policy.mjs'

const idFor=key=>createHash('sha256').update(key).digest('hex').slice(0,24)
const clean=s=>typeof s==='string'&&s.length>0&&s.length<=200&&!/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\\/:]|(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA)[\w-]{8,}|(?:password|secret|token|key)\s*[:=]/i.test(s)
const types=['plugin','skill','tool','agent','solution','mcp','hook','data','script','template']
const grants={keeper:'Keeper',sync:'Sync',mcp:'MCP',knowledge:'知识',assets:'资产引用',contribution:'贡献',recovery:'恢复',packs:'功能包',distill:'项目蒸馏',catalog:'工具收纳',export:'打包独立插件',install:'组合安装'}
const projectKey=p=>'managed:'+p.projectId
const linked=p=>p.linked&&p.roots.length>0
const indexAllowed=p=>linked(p)&&p.grants.includes('sync')&&!p.items.includes('exclude:sync_status')&&
 (p.packages.includes('turing-sync')||p.items.includes('plugin:turing-sync')||p.items.includes('mcp:sync_status'))

// Read a saved, permission-checked snapshot only for the selected project.
// The first workspace is the exact requested root. Other workspaces, DEV_ROOT
// projects, host rows and physical aliases do not imply any project relation.
async function savedIndex(p,sync,limit){
 const rows=[]
 const until=Date.now()+12000
 let unavailable=false,budget=8
 if(p.roots.length>4)limit()
 for(const [i,root] of p.roots.slice(0,4).entries()){
  try{
   const base='workspace-0/'+path.basename(root)
   let revision,total
   const found=[]
   for(let offset=0;;offset+=100){
    const remaining=until-Date.now()
    if(offset>=500||budget<=0||remaining<100){limit();break}
    budget--
    const page=await sync('status',{projectId:p.projectId,root,query:base,offset,limit:100},Math.min(4000,remaining))
    if(!Number.isSafeInteger(page.revision)||!Number.isSafeInteger(page.total)||!Array.isArray(page.items)||
       page.items.length!==Math.min(page.total-offset,100)||offset&&(page.revision!==revision||page.total!==total))throw Error('STALE')
    revision=page.revision;total=page.total
    for(const r of page.items){
     if(!clean(r.id)||!['skill','agent','plugin','tool'].includes(r.kind))continue
     if(typeof r.source!=='string'||!r.source.startsWith(base))continue
     const suffix=r.source.slice(base.length)
     if(!({skill:/^\/(?:\.agents\/skills|\.codex\/skills|plugins\/[\w-]+\/skills)$/,agent:/^\/\.codex\/agents$/,plugin:/^\/plugins\/[\w-]+$/,tool:/^$/})[r.kind].test(suffix))continue
     found.push({i,kind:r.kind,id:r.id,suffix,revision})
    }
    if(total<=offset+100)break
   }
   rows.push(...found)
  }catch{unavailable=true}
 }
 return {rows,unavailable}
}

// Distill returns metadata for a single, explicitly selected directory.
const sourceRelations=new Set(['提炼自','引用母版','依赖','提炼方法','项目覆盖','替代','历史版本','经验来源','引用项目'])
const canReadSources=p=>linked(p)&&p.grants.includes('distill')&&assigned(p,'distill','status')
const sourceId=v=>typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,120}$/.test(v)

// Paths are a warning signal only, never a lookup key for project identity.
function sharedDirectories(projects,unmapped){
 const owners=new Map(),descendants=new Map()
 const entries=[...projects.map(p=>[p,p.roots]),...unmapped.map(p=>[p,p.rootPaths])]
 const key=r=>process.platform==='win32'?path.resolve(r).toLowerCase():path.resolve(r)
 const add=(map,dir,p)=>map.set(dir,map.has(dir)&&map.get(dir)!==p?null:p)
 const other=(map,dir,p)=>map.has(dir)&&map.get(dir)!==p
 for(const [p,dirs] of entries)for(const r of dirs){
  const dir=key(r)
  add(owners,dir,p)
  for(let d=dir;path.dirname(d)!==d;d=path.dirname(d))add(descendants,d,p)
 }
 return new Map(entries.map(([p,dirs])=>[p,dirs.filter(r=>{
  const dir=key(r)
  if(other(descendants,dir,p))return true
  for(let d=dir;path.dirname(d)!==d;d=path.dirname(d))if(other(owners,d,p))return true
  return false
 }).length]))
}

export async function localView({sidebar,supplied,sidebarOnly=false,focus,index,verified,sync,distill,lineage,rootIndex=0,marketOnly=true,days=30,view='projects',mirror}){
 const nodes=new Map(),edges=[],seen=new Map()
 const out={truncated:false,skipped:sidebar?.skipped||0,sidebar:sidebar?.source||null,sidebarAt:sidebar?.at||null,sync:false,assets:false,focus:'',index:'',indexNote:''}
 // Membership is an exact ID join, never a path, a label or a proposed
 // relink. An empty host response differs from an unavailable snapshot.
 const host=sidebar?.source==='codex'&&supplied&&!supplied.skipped&&supplied.complete!==false
 const fallback=!supplied&&sidebar?.source==='codex'&&sidebar.complete&&!sidebar.skipped
 const sideRows=host?supplied.projects:fallback?sidebar.projects.filter(p=>!p.archived&&!p.historical&&!p.fallback):[]
 const current=new Map(sideRows.map(p=>[p.projectId,p]))
 out.sidebarOnly=sidebarOnly
 out.sidebarSource=host?'live':fallback?'registry':'unavailable'
 const visible=p=>!sidebarOnly||current.has(p.sidebarId)
 const limit=()=>{out.truncated=true}
 function node(key,kind,label,source,detail,extra={}){
  const id=idFor(key)
  if(nodes.has(id))return id
  if(nodes.size>=2400){limit();return}
  nodes.set(id,{id,kind,label:clean(label)?label:'名称已隐藏',source:source.slice(0,240),detail:detail.slice(0,360),...extra})
  return id
 }
 function edge(from,to,label,source,usage){
  if(!from||!to)return
  const key=from+to+label
  if(!seen.has(key)){
   if(edges.length>=6400){limit();return}
   const item={from,to,label}
   seen.set(key,item)
   edges.push(item)
  }
  const item=seen.get(key)
  if(source){
   item.sources??=[]
   if(!item.sources.includes(source)){
    if(item.sources.length<12)item.sources.push(source)
    else limit()
   }
  }
  if(usage)(item.records??=[]).push(usage)
 }
 let state,listing,saved,selected,sources,owner
 const canDistill=typeof distill==='function'&&verified.some(r=>r.id==='turing-distill'&&r.status==='ready')
 out.lineage=''
 out.lineageNote=''
 if(sync){
  try{
   state=await sync('private_status',{})
   try{listing=await sync('asset_status',{management:true})}catch{}
   selected=state.projects.find(p=>visible(p)&&idFor(projectKey(p))===index&&indexAllowed(p))
   if(selected)saved=await savedIndex(selected,sync,limit)
   if(lineage&&canDistill&&(!index||index===lineage)){
    owner=state.projects.find(p=>visible(p)&&idFor(projectKey(p))===lineage&&canReadSources(p))
    if(owner&&Number.isInteger(rootIndex)&&rootIndex>=0&&rootIndex<owner.roots.length){
     try{
      const doc=await distill('status',{projectId:owner.projectId,root:owner.roots[rootIndex]},8000)
      if(doc.projectId===owner.projectId&&Array.isArray(doc.nodes)&&Array.isArray(doc.edges))sources=doc
     }catch{}
    }
   }
   if((listing&&listing.revision!==state.revision)||((saved||sources)&&(await sync('private_status',{})).revision!==state.revision))throw Error('STALE')
  }catch{state=listing=selected=saved=sources=owner=null}
 }
 const syncRow=verified.find(r=>r.id==='turing-sync')
 // No invocation of a disabled Sync. Use a registry-only snapshot and
 // check the native switch for every authorized root before reading.
 if(!sync&&syncRow?.status==='disabled'){
  try{state=readRegistry()}catch{}
 }
 out.sync=!!state&&!!sync
 out.assets=!!listing
 if(index&&!saved)out.indexNote='当前项目没有可读取的索引权限，或配置已变化。'
 if(lineage&&!sources)out.lineageNote='没有读到能力来源。请核对项目授权、目录和 Distill 版本。'
 const all=state?.projects||[],mapped=new Set(all.map(p=>p.sidebarId))
 const projects=all.filter(visible)
 const remainingSide=(sidebar?.projects||[]).filter(p=>!mapped.has(p.projectId))
 const unmapped=sidebarOnly?sideRows.filter(p=>!mapped.has(p.projectId)):remainingSide
 // Hidden projects still count as overlap and authorization boundaries.
 const shared=sharedDirectories(all,remainingSide)
 const sharedSide=new Map(remainingSide.map(p=>[p.projectId,shared.get(p)]))
 // Both views use the same permission-checked graph. The browser applies
 // the market filter only after resolving each unique resource identity.
 const evidence=declarations(state&&{...state,projects},limit,sidebar,syncRow)
 const guard=reader(limit)
 let registry
 try{if(state){const live=readRegistry();if(live?.revision===state.revision)registry=live}}catch{}
 const mcp=verified.find(r=>r.id==='turing-mcp')
 out.observer=!mcp||mcp.status==='missing'?'missing':mcp.status!=='ready'?mcp.status:
  /^0\.[0-3]\./.test(mcp.version)?'outdated':'ready'
 const liveProject=p=>registry?.projects.find(q=>q.projectId===p.projectId&&q.linked&&
  q.sidebarId===p.sidebarId&&q.roots.length===p.roots.length&&q.roots.every((r,i)=>r===p.roots[i]))
 for(const p of projects){
  const detail=!linked(p)?'待关联':p.grants.length?'已授权 · '+p.grants.filter(k=>Object.hasOwn(grants,k)).map(k=>grants[k]).join('、'):'已关联 · 未授权'
  const name=sidebarOnly?current.get(p.sidebarId).label:p.name
  const id=node(projectKey(p),'project',name,'Sync 项目',detail,{indexable:!!sync&&indexAllowed(p),sourceRoots:!!sync&&canDistill&&canReadSources(p)?p.roots.length:0,identifier:clean(p.projectId?.replaceAll(':','_'))?p.projectId:'',sharedRoots:shared.get(p),discovery:declarationStatus(p,evidence)})
  if(focus&&focus===p.sidebarId)out.focus=id
 }
 for(const p of unmapped){
  const id=node('side:'+p.projectId,'project',p.label,sidebar.source==='paste'?'手动导入的侧栏':'Codex 本机项目','项目注册表 · '+p.rootPaths.length+' 个目录',{indexable:false,sourceRoots:0,identifier:clean(p.projectId?.replaceAll(':','_'))?p.projectId:'',sharedRoots:sharedSide.get(p.projectId),discovery:'unmapped'})
  if(focus===p.projectId)out.focus=id
 }
 if(saved){
  out.index=index
  const current=new Map((evidence.get(selected.projectId)?.rows||[]).filter(r=>r.kind==='skill'&&r.link==='项目发现').map(r=>[r.key,r]))
  out.indexNote=saved.unavailable?'部分目录的索引不可用。':saved.rows.length?'索引来自已保存的快照。项目声明按当前权限另行读取。':'本次没找到这个项目的索引记录。'
  for(const row of saved.rows){
   const live=current.get(definitionKey(selected.roots[row.i],row.suffix.slice(1),row.kind,row.id))
   const key=live?'definition:'+index+':'+live.key:[index,row.i,row.kind,row.suffix,row.id].join(':')
   const id=node(key,row.kind,row.id,'Sync 已保存的索引','目录 '+(row.i+1)+' · 快照 v'+row.revision+' · '+(clean(selected.name)?selected.name:'名称已隐藏'),
    live?{sourceProject:index,displayName:live.displayName,shortDescription:live.shortDescription}:{})
   edge(index,id,'已保存的索引')
  }
 }
 const hostSkills=new Map(),heads=new Map()
 hostResources({node,edge,limit,verified,onSkill(name,id,plugin){
  for(const key of plugin?[name,plugin+':'+name]:[name])
   hostSkills.set(key,hostSkills.has(key)?null:id)
 }})
 if(sources){
  const refs=new Map()
  let incomplete=false
  const sourceNodes=sources.nodes.slice(0,800)
  const sourceEdges=sources.edges.slice(0,2000)
  if(sourceNodes.length<sources.nodes.length||sourceEdges.length<sources.edges.length||sources.truncated)limit()
  for(const r of sourceNodes){
   if(!sourceId(r?.id)||refs.has(r.id)||!types.includes(r.kind)&&r.kind!=='asset'){incomplete=true;continue}
   // Only join a declaration to a verified, exact package/version/skill.
   // A name or cached plugin alone cannot prove identity.
   const installed=r.kind==='skill'&&skillTarget(r.pluginId,r.skillId)&&
    verified.some(row=>row.id===r.pluginId&&row.version===r.version&&row.status==='ready'&&row.features?.active.includes(r.skillId))
   const key=installed&&idFor('file:'+r.pluginId+'@restart-toolset · '+r.version+':skill:'+r.skillId)
   const id=(key&&nodes.has(key))?key:node('lineage:'+lineage+':'+rootIndex+':'+r.id,r.kind,r.label,
    'Distill · 目录 '+(rootIndex+1),clean(r.detail)?r.detail:'项目能力记录',
    {identifier:clean(r.identifier)?r.identifier:'',sourceProject:lineage})
   if(!id)continue
   refs.set(r.id,id)
   if(r.head===true){
    edge(lineage,id,'项目能力')
    if(id&&sourceId(r.identifier))heads.set(r.identifier,heads.has(r.identifier)?null:id)
   }
  }
  for(const e of sourceEdges){
   const from=refs.get(e?.from),to=refs.get(e?.to)
   if(!from||!to||from===to||!sourceRelations.has(e?.label)){incomplete=true;continue}
   edge(from,to,e.label)
  }
  out.lineage=lineage
  out.sourceRoot=rootIndex
  out.lineageNote=sources.status==='stale'?'部分证据或母版已变更。请核对来源后再使用。':incomplete?'部分来源记录无法匹配，已隐藏。':refs.size?'':'这个目录还没有可显示的能力来源。'
 }
 function assignedResource(from,kind,name,relation){
  if(!clean(name))return
  if(kind==='plugin'){
   name=packageName(name)
   const id=idFor('plugin:'+name+'@restart-toolset')
   if(name.startsWith('turing-')&&nodes.has(id))return edge(from,id,relation)
  }
  // A bare identifier is not proof of installation or identity across sources.
  const id=node('assignment:'+from+':'+kind+':'+name,kind,name,'项目配置','按编号记录，未核验本机实体',{sourceProject:from,unresolved:true})
  edge(from,id,relation)
 }
 for(const p of projects){
  if(!linked(p)||!p.grants.length)continue
  const id=idFor(projectKey(p))
  if(!nodes.has(id))continue
  for(const name of p.packages)if(!featurePackages.includes(packageName(name)))assignedResource(id,'plugin',name,'整包分配')
  // A full assignment with exclusions is a proper subset. Link only the
  // surviving skills, never attribute the entire installed package to it.
  for(const pack of featurePackages){
   const features=verified.find(r=>r.id===pack)?.features
   const selected=packSelection(p,pack,features?.active)
   if(!selected.items.length)continue
   const active=selected.items.filter(item=>features?.active.includes(item))
   if(!active.length)continue
   const full=selected.mode==='package'&&!selected.excluded.length&&features.status==='active'
   if(full)assignedResource(id,'plugin',pack,'整包分配')
   const pin=[...(state.preferences?.items||[]),...p.items].filter(x=>x.startsWith('version:'+pack+'@')).at(-1)?.split('@')[1]
   const row=verified.find(r=>r.id===pack&&['ready','disabled'].includes(r.status)&&(!pin||pin==='market'||r.version===pin))
   const approved=approvedItems(p,pack)
   const live=liveProject(p)
   const available=row&&live?.grants.includes('packs')&&evidence.has(p.projectId)?
    live.roots.flatMap((root,i)=>guard.directory(root)&&projectEnabled(row,root,p.projectId,registry)?['目录 '+(i+1)]:[]):[]
   for(const skill of active){
    const key=row&&p.grants.includes('packs')&&approved.includes(skill)&&idFor('file:'+pack+'@restart-toolset · '+row.version+':skill:'+skill)
    if(key&&nodes.has(key)){
     if(!full)edge(id,key,'单项分配')
     for(const source of available)edge(id,key,'授权可用',source+' · '+pack+' · '+row.version)
    }else if(!full)assignedResource(id,'skill',skill,'单项分配')
   }
  }
  for(const item of p.items){
   const [kind,name]=item.split(':')
   if(kind==='plugin'&&featurePackages.includes(name)||kind==='skill'&&featurePackages.some(k=>skillTarget(k,name)))continue
   if(kind==='exclude'){
    const skill=featurePackages.some(k=>skillTarget(k,name))
    if(!skill||verified.some(r=>r.features?.active.includes(name)))assignedResource(id,skill?'skill':'mcp',name,skill?'排除技能':'排除操作')
   }
   else if(kind==='version')assignedResource(id,'plugin',name,'版本要求')
   else if(types.includes(kind))assignedResource(id,kind,name,'单项分配')
  }
 }
 const allowed=new Map(projects.filter(p=>linked(p)&&p.grants.includes('assets')&&!p.items.includes('exclude:sync_asset_status')).map(p=>[p.projectId,idFor(projectKey(p))]))
 const refs=new Map((listing?.references||[]).map(r=>[r.id,r.projectIds]))
 const visibleIds=new Set(projects.map(p=>p.projectId))
 for(const a of listing?.assets||[]){
  if(sidebarOnly&&refs.get(a.id)?.length&&!refs.get(a.id).some(projectId=>visibleIds.has(projectId)))continue
  const id=node('registered:'+a.id,types.includes(a.kind)?a.kind:'asset',a.name,'本机资产登记',a.id+' · '+a.version+' · 登记记录')
  for(const key of refs.get(a.id)||[]){
   const from=allowed.get(key)
   if(nodes.has(from))edge(from,id,'登记引用')
  }
 }
 for(const [projectId,{rows}] of evidence){
  const from=idFor(projectKey({projectId}))
  if(!nodes.has(from))continue
  const ids=new Map()
  for(const row of rows){
   const plugin=row.market&&idFor('plugin:'+row.name+'@'+row.market)
   const match=hostSkills.get(row.lookup)
   if(row.lookup&&!row.explicit&&!hostSkills.has(row.lookup))continue
   const detail=row.unresolved?'只找到引用，未确认对应的技能。':row.link==='项目发现'?'在项目目录中找到定义。':'来自项目配置。'
   const id=match||(plugin&&nodes.has(plugin)?plugin:node('definition:'+from+':'+row.key,row.kind,row.name,
    '目录 '+(row.rootIndex+1)+' · '+row.where+(row.market?' · '+row.market:row.origin&&row.kind==='skill'?' · '+row.origin:''),detail,
    {sourceProject:from,displayName:row.displayName,shortDescription:row.shortDescription,unresolved:row.unresolved}))
   ids.set(row.key,id)
   const source='目录 '+(row.rootIndex+1)+' · '+(row.evidence||row.via?.origin||row.where)
   if(row.link!=='技能依赖')edge(from,id,row.link,source)
   if(row.parent)edge(ids.get(row.parent.key),id,'包含组件',source)
   if(row.via&&ids.get(row.via.key)!==id)edge(ids.get(row.via.key),id,row.link==='技能依赖'?'技能依赖':'项目引用',source)
  }
 }
 let remaining=128
 for(const p of projects){
  const live=liveProject(p),from=idFor(projectKey(p)),project=nodes.get(from)
  if(!project||!live)continue
  project.observation='denied'
  if(!mayObserve(live))continue
  let enabled
  try{enabled=usageEnabled(live)}catch{project.observation='unavailable';continue}
  project.observer=out.observer
  if(['ready','disabled'].includes(mcp?.status)){
   project.observer=live.roots.some(root=>guard.directory(root)&&projectEnabled(mcp,root,p.projectId,registry))?
    /^0\.[0-3]\./.test(mcp.version)?'outdated':'ready':'disabled'
  }
  project.optedIn=enabled
  project.observation=enabled?'empty':'disabled'
  if(!enabled)continue
  if(project.observer!=='ready'){project.observation='unavailable';continue}
  project.observationRoots=[]
  for(const [i,root] of live.roots.entries()){
   if(--remaining<0){limit();project.observation='partial';break}
   let result
   try{result=readUsage({projectId:p.projectId,root,days})}catch{result={status:'unavailable',items:[]}}
   const directory='目录 '+(i+1)
   project.observationRoots.push({directory,status:result.status})
   if(result.partial){limit();project.observation='partial'}
   if(!['read','empty'].includes(result.status)){project.observation=live.roots.length===1?result.status:'partial';continue}
   for(const item of result.items){
    const {kind,pluginId,skillId,version,tool,count,lastAt,successCount,failureCount,unknownCount}=item
    const label=({entry:'读取入口',script:'执行脚本',mcp:'MCP 调用'})[kind]
    if(!label)continue
    let target
    if(!pluginId){
     const key=definitionKey(root,item.source,'skill',skillId)
     target=idFor('definition:'+from+':'+key)
    }else{
     if(!verified.some(v=>v.id===pluginId&&['ready','disabled'].includes(v.status)&&v.version===version))continue
     const source=pluginId+'@restart-toolset · '+version
     if(kind==='mcp'&&clean(tool)){
      const owner=idFor('plugin:'+pluginId+'@restart-toolset')
      if(!nodes.has(owner))continue
      target=node('operation:'+source+':'+tool,'mcp',tool,source,'已观测的 MCP 操作')
      edge(owner,target,'包含组件')
     }else target=idFor('file:'+source+':skill:'+skillId)
    }
    if(!nodes.has(target)){project.observation='partial';continue}
    edge(from,target,label,directory+' · PostToolUse',{directory,count,lastAt,successCount,failureCount,unknownCount,version})
    if(project.observation==='empty')project.observation='read'
   }
  }
 }
 const graph=view==='projects'?{nodes:[...nodes.values()],edges}:await capabilityView({
  view,marketOnly,mirror,verified,projects,registry,liveProject,heads,owner,node,edge,nodes,edges,idFor,limit,out
 })
 if(registry&&readRegistry()?.revision!==registry.revision)throw Error('STALE')
 return {...out,view,...graph}
}
