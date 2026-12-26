import {createHash} from 'node:crypto'
import path from 'node:path'
import {hostResources} from './resources.mjs'
import {declarations,declarationStatus,definitionKey} from './declarations.mjs'
import {approvedItems} from './pack-state.mjs'
import {assigned,packageName,skillIds,featurePackages,packSelection} from './project-policy.mjs'

const idFor=key=>createHash('sha256').update(key).digest('hex').slice(0,24)
const clean=s=>typeof s==='string'&&s.length>0&&s.length<=200&&!/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\\/:]|(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA)[\w-]{8,}|(?:password|secret|token|key)\s*[:=]/i.test(s)
const types=['plugin','skill','tool','agent','mcp','hook','data','script','template']
const grants={keeper:'Keeper',sync:'Sync',mcp:'MCP',knowledge:'知识',assets:'资产引用',contribution:'贡献',recovery:'恢复',packs:'功能包',distill:'项目蒸馏',catalog:'工具收纳',install:'组合安装'}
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

export async function localView({sidebar,focus,index,verified,sync,distill,lineage,rootIndex=0,marketOnly=true}){
 const nodes=new Map(),edges=[],seen=new Set()
 const out={truncated:false,sidebar:sidebar?.source||null,sidebarAt:sidebar?.at||null,sync:false,assets:false,focus:'',index:'',indexNote:''}
 const limit=()=>{out.truncated=true}
 function node(key,kind,label,source,detail,extra={}){
  const id=idFor(key)
  if(nodes.has(id))return id
  if(nodes.size>=2400){limit();return}
  nodes.set(id,{id,kind,label:clean(label)?label:'名称已隐藏',source:source.slice(0,240),detail:detail.slice(0,360),...extra})
  return id
 }
 function edge(from,to,label){
  if(!from||!to)return
  if(edges.length>=6400){limit();return}
  const key=from+to+label
  if(seen.has(key))return
  seen.add(key);edges.push({from,to,label})
 }
 let state,listing,saved,selected,sources,owner
 const canDistill=typeof distill==='function'&&verified.some(r=>r.id==='turing-distill'&&r.status==='ready')
 out.lineage=''
 out.lineageNote=''
 if(sync){
  try{
   state=await sync('private_status',{})
   try{listing=await sync('asset_status',{management:true})}catch{}
   selected=state.projects.find(p=>idFor(projectKey(p))===index&&indexAllowed(p))
   if(selected)saved=await savedIndex(selected,sync,limit)
   if(lineage&&canDistill&&(!index||index===lineage)){
    owner=state.projects.find(p=>idFor(projectKey(p))===lineage&&canReadSources(p))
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
 out.sync=!!state
 out.assets=!!listing
 if(index&&!saved)out.indexNote='当前项目没有可读取的索引权限，或配置已变化。'
 if(lineage&&!sources)out.lineageNote='没有读到能力来源。请核对项目授权、目录和 Distill 版本。'
 const projects=state?.projects||[],mapped=new Set(projects.map(p=>p.sidebarId))
 const unmapped=(sidebar?.projects||[]).filter(p=>!mapped.has(p.projectId))
 const shared=sharedDirectories(projects,unmapped)
 // Global is a host-level inventory. Keep project identities and managed
 // metadata, but inspect project files only in the market-specific scope.
 const evidence=marketOnly?declarations(state,limit):new Map()
 for(const p of projects){
  const detail=!linked(p)?'待关联':p.grants.length?'已授权 · '+p.grants.filter(k=>Object.hasOwn(grants,k)).map(k=>grants[k]).join('、'):'已关联 · 未授权'
  const id=node(projectKey(p),'project',p.name,'Sync 项目',detail,{indexable:marketOnly&&indexAllowed(p),sourceRoots:marketOnly&&canDistill&&canReadSources(p)?p.roots.length:0,identifier:clean(p.projectId)?p.projectId:'',sharedRoots:shared.get(p),discovery:declarationStatus(p,evidence)})
  if(focus&&focus===p.sidebarId)out.focus=id
 }
 for(const p of unmapped){
  const id=node('side:'+p.projectId,'project',p.label,sidebar.source==='paste'?'手动导入的侧栏':'Codex 本机项目','项目注册表 · '+p.rootPaths.length+' 个目录',{indexable:false,sourceRoots:0,identifier:clean(p.projectId)?p.projectId:'',sharedRoots:shared.get(p),discovery:'unmapped'})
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
 const hostSkills=new Map()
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
   const installed=r.kind==='skill'&&skillIds(r.pluginId).includes(r.skillId)&&
    verified.some(row=>row.id===r.pluginId&&row.version===r.version&&row.status==='ready')
   const key=installed&&idFor('file:'+r.pluginId+'@restart-toolset · '+r.version+':skill:'+r.skillId)
   const id=(key&&nodes.has(key))?key:node('lineage:'+lineage+':'+rootIndex+':'+r.id,r.kind,r.label,
    'Distill · 目录 '+(rootIndex+1),clean(r.detail)?r.detail:'项目能力记录',
    {identifier:clean(r.identifier)?r.identifier:'',sourceProject:lineage})
   if(!id)continue
   refs.set(r.id,id)
   if(r.head===true)edge(lineage,id,'项目能力')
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
  const id=node('assignment:'+kind+':'+name,kind,name,'项目配置','按编号记录，未核验本机实体')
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
   const selected=packSelection(p,pack)
   if(!selected.items.length)continue
   const features=verified.find(r=>r.id===pack)?.features
   const active=selected.items.filter(item=>features?.active.includes(item))
   if(!active.length)continue
   if(selected.mode==='package'&&!selected.excluded.length&&features.status==='active'){
    assignedResource(id,'plugin',pack,'整包分配')
    continue
   }
   const pin=[...(state.preferences?.items||[]),...p.items].filter(x=>x.startsWith('version:'+pack+'@')).at(-1)?.split('@')[1]
   const row=verified.find(r=>r.id===pack&&r.status==='ready'&&(!pin||pin==='market'||r.version===pin))
   const approved=approvedItems(p,pack)
   for(const skill of active){
    const key=row&&p.grants.includes('packs')&&approved.includes(skill)&&idFor('file:'+pack+'@restart-toolset · '+row.version+':skill:'+skill)
    if(key&&nodes.has(key))edge(id,key,'单项分配')
    else assignedResource(id,'skill',skill,'单项分配')
   }
  }
  for(const item of p.items){
   const [kind,name]=item.split(':')
   if(kind==='plugin'&&featurePackages.includes(name)||kind==='skill'&&featurePackages.some(k=>skillIds(k).includes(name)))continue
   if(kind==='exclude'){
    const skill=featurePackages.some(k=>skillIds(k).includes(name))
    if(!skill||verified.some(r=>r.features?.active.includes(name)))assignedResource(id,skill?'skill':'mcp',name,skill?'排除技能':'排除操作')
   }
   else if(kind==='version')assignedResource(id,'plugin',name,'版本要求')
   else if(types.includes(kind))assignedResource(id,kind,name,'单项分配')
  }
 }
 const allowed=new Map(projects.filter(p=>linked(p)&&p.grants.includes('assets')&&!p.items.includes('exclude:sync_asset_status')).map(p=>[p.projectId,idFor(projectKey(p))]))
 const refs=new Map((listing?.references||[]).map(r=>[r.id,r.projectIds]))
 for(const a of listing?.assets||[]){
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
    row.where+(row.market?' · '+row.market:row.origin&&row.kind==='skill'?' · '+row.origin:''),detail,
    {sourceProject:from,displayName:row.displayName,shortDescription:row.shortDescription,unresolved:row.unresolved}))
   ids.set(row.key,id)
   edge(from,id,row.link)
   if(row.parent)edge(ids.get(row.parent.key),id,'包含组件')
   if(row.via)edge(ids.get(row.via.key),id,'项目引用')
  }
 }
 return {...out,nodes:[...nodes.values()],edges}
}
