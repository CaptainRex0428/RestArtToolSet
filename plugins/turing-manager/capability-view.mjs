// Build optional views from existing graph identities and local, bounded evidence.
// No paths supplied by the browser, Markdown or the mirror are used for IO.
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {reader} from './resources.mjs'
import {parseAgentTemplate,currentTemplate} from './agent-projection.mjs'
import {solutionIndex} from './solutions-index.mjs'
import {bundleDirections,directionSkill,projectScope,projectEnabled,assigned,skillIds,designMethods,methodDirection} from './project-policy.mjs'
import {fold,pluginId,versionOk} from './installed.mjs'
import {catalogData,catalogFile,digest} from './tool-store.mjs'
import {builtins} from './tool-recipes.mjs'
import {receipts,toolKey,toolRoot,target} from './installation-state.mjs'

const {join}=path
const hash=s=>createHash('sha256').update(s).digest('hex')
const slug=s=>typeof s==='string'&&/^[a-z][a-z0-9_-]{0,79}$/.test(s)
const safe=s=>typeof s==='string'&&s.length<=100&&/^[\p{L}\p{N}][\p{L}\p{N} ,，。()（）.+·、_-]*$/u.test(s)&&
 !/(?:[a-z0-9]{30}|cookie|password|bearer|secret|token|credential|api.?key|密码|密钥|凭据|令牌|1[3-9]\d{9})/i.test(s)
const check=v=>{if(!v)throw Error('INDEX')}
const unique=(map,key,id)=>map.set(key,map.has(key)&&map.get(key)!==id?null:id)
const slotNames={
 design:'视觉设计',writing:'写作',image:'图像',presentation:'演示文稿','three-d':'3D',garment:'服装',
 'animation-rigging':'动画与绑定','materials-textures':'材质与纹理',unreal:'Unreal',
 'game-planning':'游戏策划',gameplay:'游戏玩法','level-design':'关卡设计','game-balance':'游戏平衡',
 'game-programming':'游戏编程','game-ai':'游戏 AI','game-testing':'游戏测试','game-release':'游戏发行',
 development:'开发',web:'网站开发','ai-engineering':'AI 工程',automation:'自动化','engine-development':'引擎开发',
 media:'自媒体',video:'视频',audio:'音频',education:'教学',exam:'考研',research:'研究',
 operations:'机构运营',project:'项目管理',governance:'治理',sales:'销售',career:'简历与求职'
}

// Agent templates are separate index roots. Normalize CRLF exactly
// like build-skill-index. Do not follow symlinks, accept absolute paths,
// enumerate neighbouring files, run scripts, or return document bodies.
function readSkill(io,dir,skill,pluginId){
 const {skillId,entry,files,fingerprint}=skill
 check(slug(skillId)&&entry==='SKILL.md'&&Array.isArray(files)&&files.length&&files.length<=128&&hash(JSON.stringify(files))===fingerprint)
 const byPath=new Map(files.map(f=>[f.path,f]))
 check(byPath.size===files.length)
 const refs=[],seen=new Set(),mentions=new Set(),templates=new Map()
 function visit(key,depth){
  if(seen.has(key))return
  const f=byPath.get(key)
  check(depth<=12&&f&&typeof key==='string'&&key.length<=320&&key.split('/').length<=10&&
   key.split('/').every(s=>/^[\p{L}\p{N}_][\p{L}\p{N}._-]*$/u.test(s)&&!s.endsWith('.')&&!/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)))
  seen.add(key)
  const raw=io.read(join(dir,'skills',skillId,key),1048576).replace(/\r\n/g,'\n')
  check(raw&&!/[\x00\ufffd]/.test(raw)&&Buffer.byteLength(raw)===f.bytes&&hash(raw)===f.sha256&&Array.isArray(f.links)&&f.links.length<=96)
  if(f.template){
   const {name,version,description}=f.template
   const current=currentTemplate(pluginId,skillId,f.template)
   check(depth===0&&Number.isInteger(version)&&version>0&&version<=999&&typeof current==='boolean'&&
    key==='references/agent-templates/'+name+'/v'+version+'.toml.txt'&&!f.links.length&&
    parseAgentTemplate(raw,name)===description)
   if(!templates.has(name))templates.set(name,[])
   templates.get(name).push({name,version,current})
   return
  }
  if(!/\.md$/i.test(key)){check(!f.links.length);return}
  const doc=raw.replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm,'')
  for(const m of doc.matchAll(/`(?:\$)?([a-z][a-z0-9_-]{0,79}(?::[a-z][a-z0-9_-]{0,79})?)`/g)){
   if(mentions.size<128)mentions.add(m[1])
  }
  const expected=[]
  function reference(label,raw){
   if(/^https?:\/\//i.test(raw)||raw.startsWith('#'))return
   check(raw.length>0&&raw.length<=260&&!/[\\:%?#\s]/.test(raw)&&!path.posix.isAbsolute(raw))
   expected.push({label:label.trim().slice(0,160),path:path.posix.join(path.posix.dirname(key),raw)})
   check(expected.length<=96)
  }
  for(const m of doc.matchAll(/\[([^\]\n]*)\]\(([^)\n]*)\)/g))reference(m[1],m[2])
  for(const m of doc.matchAll(/^\s*\[([^\]\n]+)\]:\s*(\S+)/gm))reference(m[1],m[2])
  check(JSON.stringify(expected)===JSON.stringify(f.links))
  for(const link of f.links){
   check(typeof link?.path==='string'&&byPath.has(link.path)&&typeof link.label==='string')
   refs.push({from:key,to:link.path,label:link.label})
   visit(link.path,depth+1)
  }
 }
 visit(entry,0)
 for(const file of files)if(file.template)visit(file.path,0)
 check(seen.size===files.length)
 const agents=[]
 for(const revisions of templates.values()){
  revisions.sort((a,b)=>a.version-b.version)
  check(revisions.filter(r=>r.current).length===1&&revisions.at(-1).current)
  agents.push(revisions.at(-1))
 }
 return {refs,mentions,agents}
}

function installation(io,limit){
 let data,base
 return record=>{
  const pin=record.releases?.find(p=>p.platform===process.platform+'-'+process.arch)
  if(!pin)return false
  try{
   data??=receipts()
   const rec=data.tools[toolKey(record)]
   if(!rec||rec.entry!==pin.entry||rec.sha256!==pin.sha256||rec.sourceHash!==digest(record.source))return false
   base??=toolRoot()
   return io.file(join(target(base,rec),rec.entry),Number.MAX_SAFE_INTEGER)
  }catch{limit();return false}
 }
}

export async function capabilityView({view,marketOnly,mirror,verified,projects,registry,liveProject,heads,owner,node,edge,nodes,edges,idFor,limit,out}){
 const keep=new Set(),packages=new Map(),skills=new Map(),mentions=[],io=reader(limit)
 const exact=new Map(),projectRefs=new Map(),docs=new Set()
 const projectId=p=>idFor('managed:'+p.projectId)
 const retain=id=>{if(id&&nodes.has(id))keep.add(id);return id}
 const add=(...args)=>retain(node(...args))
 const catalog=verified.find(r=>r.id==='turing-catalog')
 const installed=installation(io,limit)
 const home=process.env.CODEX_HOME||join(os.homedir(),'.codex')
 const pluginKey=id=>idFor('plugin:'+id+'@restart-toolset')
 function tool(to,record,scope='',from){
  const ok=installed(record)
  const id=add('recipe:'+scope+':'+record.id+':'+record.version,'tool',safe(record.name)?record.name:record.id,
   scope?'Catalog · 已审核绑定':'功能包工具清单',record.id+' · '+(safe(record.version)?record.version:'版本待核对')+' · '+(ok?'有安装回执，已找到入口，未测试运行':'仅声明工具，未核实安装'),
   {identifier:record.id,state:ok?'installed':'declared',...(from?{sourceProject:from}:{})})
  edge(to,id,'声明工具',scope?'Catalog · 已审核绑定':'pack.json')
  if(from)edge(from,id,'收录工具','Catalog · 已审核绑定')
  return id
 }
 for(const row of verified){
  const {id,version,status,features}=row
  if(!pluginId(id)||!versionOk(version)||!['ready','disabled'].includes(status)||!row.file||!row.hash)continue
  const dir=join(home,'plugins/cache/restart-toolset',id,version),parent=pluginKey(id)
  if(fold(path.dirname(row.file))!==fold(dir)||!nodes.has(parent))continue
  const state=status==='ready'?'installed':'disabled'
  packages.set(id,parent)
  Object.assign(nodes.get(parent),{identifier:id,state})
  retain(parent)
  const slots=new Map(),source=id+'@restart-toolset · '+version
  if(features&&Object.hasOwn(bundleDirections,id)){
   const pack=io.json(join(dir,'pack.json'))
   if(!pack||pack.id!==id||pack.version!==version||pack.schema!==1){limit();continue}
   for(const name of bundleDirections[id]){
    const skill=directionSkill(name),active=features.active.includes(skill)
    const methods=features.active.filter(key=>methodDirection(id,key)===name||
     id==='turing-design'&&name==='design'&&designMethods.includes(key)||
     id==='turing-three-d'&&name===(key.startsWith('turingta-')?'unreal':'three-d')&&skillIds(id).slice(bundleDirections[id].length).includes(key))
    if(!active&&!features.pending.includes(skill))continue
    const slot=add('direction:'+id+':'+name,'direction',slotNames[name]||name,source,
     active?'已有技能入口':methods.length?'已有独立方法，常规入口待收录':'待蒸馏，尚无技能入口',
     {identifier:name,state:active?'active':'pending'})
    for(const method of methods)slots.set(method,slot)
    slots.set(skill,slot)
    edge(parent,slot,'包含方向','pack.json')
   }
   if(features.active.length&&Array.isArray(pack.tools)&&pack.tools.length<=64)for(const key of pack.tools){
    const record=builtins.get(key)
    if(record)tool(parent,record)
    else limit()
   }
  }
  try{
   const index=JSON.parse(io.read(join(dir,'skill-index.json'),1048576))
   check(index.schema===1&&index.pluginId===id&&index.version===version&&Array.isArray(index.skills)&&index.skills.length<=128)
   check(new Set(index.skills.map(s=>s.skillId)).size===index.skills.length)
   for(const skill of index.skills){
    const name=skill.skillId
    if(features&&!features.active.includes(name))continue
    const key=idFor('file:'+source+':skill:'+name)
    if(!nodes.has(key))continue
    try{
     const {refs,mentions:links,agents}=readSkill(io,dir,skill,id)
     Object.assign(nodes.get(key),{identifier:name,state})
     retain(key)
     skills.set(id+':'+name,key)
     edge(slots.get(name),key,'方向技能','pack.json · '+version)
     mentions.push({key,id,links})
     for(const agent of agents){
      const target=add('template:'+key+':'+agent.name,'agent',agent.name,source,
       name+' · v'+agent.version+' · 已核对模板摘要，调用时核权',{identifier:agent.name,state})
      edge(key,target,'技能参考','skill-index.json · 角色模板')
     }
     const files=new Map([['SKILL.md',key]])
     for(const {from,to,label} of refs){
      if(!files.has(to)){
       const kind=/\.(?:py|js|mjs|sh|ps1|ts|cjs|lua|bat|cmd|rb|rs|cpp|cs)$/i.test(to)?'script':'reference'
       const title=safe(label)?label:'参考资料 '+files.size
       const target=add('reference:'+key+':'+to,kind,title,source,
        name+' · '+(kind==='script'?'代码文件，未执行':'参考资料')+' · 已核对摘要',{state:'installed'})
       files.set(to,target)
       docs.add(target)
      }
      if(files.get(from)!==files.get(to))edge(files.get(from),files.get(to),'技能参考','skill-index.json · 已核对摘要')
     }
    }catch{limit()}
   }
   if(features?.active.length){
    const index=solutionIndex(dir)
    if(index)check(index.pluginId===id&&index.version===version)
    for(const solution of index?.solutions??[]){
     const skill=skills.get(id+':'+solution.skillId)
     if(!skill)continue
     const title=safe(solution.title)?solution.id+' · '+solution.title:solution.id
     const info=solution.skillId+' · v'+solution.version+' · '+solution.resources.length+' 个附件 · 已核对摘要'
     const target=add('solution:'+id+':'+solution.id,'solution',title,source,info,{identifier:solution.id,state})
     docs.add(target)
     edge(skill,target,'技能参考','solutions-index.json · 已核对摘要')
    }
   }
  }catch{limit()}
 }
 for(const {key,id,links} of mentions)for(const link of links){
  const target=skills.get(link.includes(':')?link:id+':'+link)
  if(target&&target!==key)edge(key,target,'技能引用','文档明确提及技能编号，未确认调用')
 }
 // Catalog rows are local to one authorized project directory. Never merge
 // their identities with a built-in recipe or with another project's tool.
 let budget=16
 for(const p of projects){
  const live=liveProject(p),from=projectId(p)
  if(!nodes.has(from)||!live||!live.grants.includes('catalog')||!assigned(live,'catalog','status')||!['ready','disabled'].includes(catalog?.status))continue
  for(const [i,root] of live.roots.entries()){
   if(--budget<0){limit();break}
   if(!io.directory(root)||!projectEnabled(catalog,root,p.projectId,registry))continue
   try{
    projectScope(fold(root),p.projectId,'catalog',undefined,'status')
    const data=catalogData(catalogFile(root,p.projectId))
    for(const {record,bindings,reviewed} of data.items){
     if(!reviewed)continue
     for(const binding of bindings){
      const pack=packages.get(binding.pluginId)
      if(!pack)continue
      const id=tool(pack,record,from+':'+i,from)
      if(id)unique(projectRefs,p.projectId+'/'+record.id,id)
     }
    }
   }catch{limit()}
  }
 }
 // Restrict package children to verified active skills. A cached third-party
 // package is discovery evidence only, never a verified installation.
 for(const n of nodes.values())if(n.kind==='plugin'&&n.market&&!marketOnly&&!n.state&&view==='plugins')retain(n.id)
 for(const e of edges){
  if(e.label!=='包含组件'||!keep.has(e.from)||nodes.get(e.from)?.kind!=='plugin')continue
  const child=nodes.get(e.to)
  if(!child)continue
  const state=nodes.get(e.from).state
  if(state&&child.kind==='skill'&&!child.state)continue
  if(state)child.state=state
  retain(e.to)
 }
 if(out.lineage){
  retain(out.lineage)
  for(const n of nodes.values())if(n.sourceProject===out.lineage&&n.source.startsWith('Distill · '))retain(n.id)
  for(const [key,id] of heads)if(id&&owner)unique(projectRefs,owner.projectId+'/'+key,id)
 }
 if(view==='knowledge'){
  // Match by project identity and explicit capability ID, never by label,
  // directory, keyword or co-occurrence. Ambiguous IDs remain disconnected.
  const linked=new Map()
  for(const p of projects){
   if(!liveProject(p)?.grants.includes('knowledge')||!nodes.has(projectId(p)))continue
   linked.set(p.projectId,projectId(p))
  }
  const reverse=new Map([...linked].map(([id,key])=>[key,id]))
  for(const e of edges){
   const p=reverse.get(e.from),item=nodes.get(e.to)
   if(!p||!item?.identifier||!keep.has(item.id)||!['授权可用','单项分配','整包分配','项目能力'].includes(e.label))continue
   unique(projectRefs,p+'/'+item.identifier,item.id)
  }
  let snapshot
  try{snapshot=await mirror?.()}catch{}
  const items=snapshot?.items??[]
  out.knowledgeStatus=['ready','empty','stale'].includes(snapshot?.status)?snapshot.status:'unavailable'
  if(items.length>1200||snapshot?.partial){limit();out.knowledgeStatus='partial'}
  const records=new Map(),subset=items.slice(0,1200)
  for(const {title,projectId:p,knowledgeId,section,version} of subset){
   const key=p+'/'+knowledgeId
   const id=add('knowledge:'+key,'knowledge',title,'Hub · 本机公开镜像',section+' · v'+version,{identifier:knowledgeId})
   if(!id){out.knowledgeStatus='partial';break}
   records.set(key,id)
   edge(linked.get(p),id,'知识关联','Hub · 项目编号')
  }
  for(const row of subset){
   const prefix=row.projectId+'/',id=records.get(prefix+row.knowledgeId)
   if(!id)continue
   for(const ref of row.related)edge(id,records.get(prefix+ref),'知识引用','Hub · related')
   if(linked.has(row.projectId))for(const ref of row.capabilities){
    const target=projectRefs.get(prefix+ref)
    if(keep.has(target))edge(id,target,'能力关联','Hub · capabilities')
   }
  }
  // Knowledge contains the indexed documents even when no mirror exists.
  // Keep their precise owners, not unrelated plugin inventories.
  const needed=new Set(docs)
  for(const n of nodes.values())if(n.kind==='knowledge'||n.id===out.lineage||
   out.lineage&&n.sourceProject===out.lineage&&n.source.startsWith('Distill · '))needed.add(n.id)
  for(const e of edges)if(e.label==='能力关联'||e.label==='项目能力')needed.add(e.to)
  const parents=new Map()
  for(const e of edges)if(['技能参考','方向技能','包含方向','包含组件','声明工具'].includes(e.label)&&keep.has(e.from)){
   if(!parents.has(e.to))parents.set(e.to,[])
   parents.get(e.to).push(e.from)
  }
  for(const key of needed)for(const parent of parents.get(key)||[])needed.add(parent)
  for(const key of keep)if(!needed.has(key))keep.delete(key)
 }
 for(const e of edges)if(keep.has(e.to)&&nodes.get(e.from)?.kind==='project')retain(e.from)
 if(!keep.has(out.focus))out.focus=''
 if(!keep.has(out.index))out.index=''
 return {nodes:[...nodes.values()].filter(n=>keep.has(n.id)),edges:edges.filter(e=>keep.has(e.from)&&keep.has(e.to))}
}
