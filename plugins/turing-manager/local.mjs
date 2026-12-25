import {createHash} from 'node:crypto'
import path from 'node:path'
import {hostResources} from './resources.mjs'

const idFor=key=>createHash('sha256').update(key).digest('hex').slice(0,24)
const clean=s=>typeof s==='string'&&s.length>0&&s.length<=200&&!/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\\/:]|(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA)[\w-]{8,}|(?:password|secret|token|key)\s*[:=]/i.test(s)
const types=['plugin','skill','tool','agent','mcp','hook','data','script','template']
const grants={keeper:'Keeper',sync:'Sync',mcp:'MCP',knowledge:'知识',assets:'资产引用',contribution:'贡献',recovery:'恢复'}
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

export async function localView({sidebar,focus,index,verified,sync}){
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
 let state,listing,saved,selected
 if(sync){
  try{
   state=await sync('private_status',{})
   try{listing=await sync('asset_status',{management:true})}catch{}
   selected=state.projects.find(p=>idFor(projectKey(p))===index&&indexAllowed(p))
   if(selected)saved=await savedIndex(selected,sync,limit)
   if((listing&&listing.revision!==state.revision)||(saved&&(await sync('private_status',{})).revision!==state.revision))throw Error('STALE')
  }catch{state=listing=selected=saved=null}
 }
 out.sync=!!state
 out.assets=!!listing
 if(index&&!saved)out.indexNote='当前项目没有可读取的索引权限，或配置已变化。'
 const projects=state?.projects||[],mapped=new Set()
 for(const p of projects){
  if(p.sidebarId)mapped.add(p.sidebarId)
  const detail=!linked(p)?'待关联':p.grants.length?'已授权 · '+p.grants.filter(k=>Object.hasOwn(grants,k)).map(k=>grants[k]).join('、'):'已关联 · 未授权'
  const id=node(projectKey(p),'project',p.name,'Sync 项目',detail,{indexable:indexAllowed(p),identifier:clean(p.projectId)?p.projectId:''})
  if(focus&&focus===p.sidebarId)out.focus=id
 }
 for(const p of sidebar?.projects||[]){
  if(mapped.has(p.projectId))continue
  const id=node('side:'+p.projectId,'project',p.label,sidebar.source==='paste'?'手动导入的侧栏':'Codex 侧栏','侧栏概况 · '+p.rootPaths.length+' 个目录')
  if(focus===p.projectId)out.focus=id
 }
 if(saved){
  out.index=index
  out.indexNote=saved.unavailable?'部分目录的索引不可用。':saved.rows.length?'已读取该项目保存的索引，未扫描项目。':'本次没找到这个项目的索引记录。'
  for(const row of saved.rows){
   const id=node([index,row.i,row.kind,row.suffix,row.id].join(':'),row.kind,row.id,'Sync 已保存的索引','目录 '+(row.i+1)+' · 快照 v'+row.revision+' · '+(clean(selected.name)?selected.name:'名称已隐藏'))
   edge(index,id,'已保存的索引')
  }
 }
 hostResources({node,edge,limit,verified})
 function assignedResource(from,kind,name,relation){
  if(!clean(name))return
  if(kind==='plugin'){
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
  for(const name of p.packages)assignedResource(id,'plugin',name,'整包分配')
  for(const item of p.items){
   const [kind,name]=item.split(':')
   if(kind==='exclude')assignedResource(id,'mcp',name,'排除操作')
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
 return {...out,nodes:[...nodes.values()],edges}
}
