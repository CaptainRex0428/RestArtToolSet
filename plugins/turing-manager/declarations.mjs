import {fold} from './installed.mjs'
import path from 'node:path'
import {assigned,projectEnabled,readRegistry,withinProject} from './project-policy.mjs'
import {reader,valid,fields,settings,skillInfo} from './resources.mjs'

const {join}=path
const eligible=p=>p.linked&&p.roots.length&&p.grants.includes('sync')&&assigned(p,'sync','preview')
const relation=flag=>flag==='配置已开启'?'配置启用':flag==='配置已关闭'?'配置停用':'项目配置'
const pathRef=/^(?:\.\/)?((?:\.agents|\.codex)\/skills|plugins\/[\w.-]+\/skills)\/([^/]+?)(?:\/SKILL\.md)?$/
export const definitionKey=(root,where,kind,name,origin)=>JSON.stringify([root,where,kind,name,origin])

// Only inspect conventional locations. The contents of a reference never
// supply a filesystem path. Keep evidence isolated until the grant is rechecked.
export function declarations(state,limit,sidebar,syncRow){
 const results=new Map()
 if(!state?.projects.some(eligible))return results
 let policy
 try{policy=readRegistry()}catch{return results}
 if(!policy||policy.revision!==state.revision)return results
 let current,root,projectId,remaining=128
 const partial=()=>{current.status='partial';limit()}
 const nested=new Set((sidebar?.projects||[]).flatMap(p=>p.rootPaths).map(p=>fold(path.resolve(p))))
 const io=reader(partial,file=>{
  if(!withinProject(root,projectId,file,policy))return false
  // Sidebar-only child projects are boundaries too, never a grant.
  for(let d=file;path.relative(root,d)!=='';d=path.dirname(d)){
   if(path.dirname(d)===d||nested.has(fold(d)))return false
  }
  return true
 })
 for(const p of state.projects){
  if(!eligible(p))continue
  projectId=p.projectId
  const live=policy.projects.find(q=>q.projectId===projectId)
  if(!live||!eligible(live)||p.sidebarId!==live.sidebarId||p.roots.length!==live.roots.length||
     !p.roots.every((r,i)=>r===live.roots[i]))continue
  current={rows:[],status:'read'}
  results.set(projectId,current)
  let opened=0
  for(root of p.roots){
   if(--remaining<0){partial();break}
   if(!path.isAbsolute(root)||path.resolve(root)!==root||!io.directory(root)){current.status='partial';continue}
   if(syncRow&&!projectEnabled(syncRow,root,projectId,policy)){current.status='denied';continue}
   opened++
   collect(root,io,current.rows,partial,p.roots.indexOf(root))
  }
  if(!opened&&current.status!=='denied')current.status='unavailable'
  if(opened&&current.status==='denied')current.status='partial'
 }
 try{if(readRegistry()?.revision===policy.revision)return results}catch{}
 return new Map()
}

function collect(root,io,rows,limit,rootIndex){
 const skills=new Map(),byName=new Map(),agents=[]
 function add(kind,name,where,link='项目发现',extra={}){
  if(!valid(name)||rows.length>=1600){if(rows.length>=1600)limit();return}
  const row={kind,name,where,link,rootIndex,key:definitionKey(root,where,kind,name,extra.origin||extra.market),...extra}
  rows.push(row)
  return row
 }
 function skillFolder(folder,parent){
  for(const name of io.names(join(root,folder),256)){
   const dir=join(root,folder,name)
   if(!io.file(join(dir,'SKILL.md')))continue
   const row=add('skill',name,folder,'项目发现',{parent,...skillInfo(io,dir)})
   if(!row)break
   skills.set(folder+'/'+name,row)
   byName.set(name,byName.has(name)?null:row)
  }
 }
 skillFolder('.agents/skills')
 skillFolder('.codex/skills')
 for(const name of io.names(join(root,'plugins'),96)){
  const manifest=io.json(join(root,'plugins',name,'.codex-plugin/plugin.json'))
  if(manifest?.name!==name)continue
  const plugin=add('plugin',name,'plugins')
  if(plugin)skillFolder('plugins/'+name+'/skills',plugin)
 }
 function reference(target,link,via,origin){
  if(!target||target===via||rows.length>=1600){if(rows.length>=1600)limit();return}
  rows.push({...target,link,via,evidence:origin})
 }
 function config(text,via){
  const {flags,servers,skills:items}=settings(text,limit)
  for(const [key,flag] of flags){
   const [name,market]=key.split('@')
   add('plugin',name,'config.toml',relation(flag),{market,via})
  }
  for(const [name,flag] of servers)add('mcp',name,'config.toml',relation(flag),{via})
  for(const item of items){
   const ref=item.path?.match(pathRef)
   if(!ref||!valid(ref[2]))continue
   const target=skills.get(ref[1]+'/'+ref[2])
   if(target)reference(target,relation(item.flag),via)
   else add('skill',ref[2],'config.toml',relation(item.flag),{via,origin:ref[1],unresolved:true})
  }
 }
 config(io.read(join(root,'.codex/config.toml'),262144))
 for(const file of io.names(join(root,'.codex/agents'),128)){
  if(!/\.(toml|md)$/i.test(file))continue
  const entry=join(root,'.codex/agents',file)
  if(!io.file(entry))continue
  const agent=add('agent',file.replace(/\.[^.]+$/,''),'.codex/agents','项目发现',{origin:file})
  if(agent)agents.push([entry,agent])
 }
 for(const [entry,agent] of agents)if(entry.endsWith('.toml'))config(io.read(entry,131072),agent)
 const hooks=io.json(join(root,'.codex/hooks.json'))?.hooks,hookRefs=[]
 for(const name of fields(hooks))if(Array.isArray(hooks[name])&&hooks[name].length){
  const hook=add('hook',name,'hooks.json')
  if(hook)for(const item of hooks[name]){
   for(const spec of Array.isArray(item?.hooks)?item.hooks:[item]){
    if(typeof spec?.command==='string')hookRefs.push([hook,spec.command])
   }
  }
 }
 for(const name of fields(io.json(join(root,'.mcp.json'))?.mcpServers))add('mcp',name,'.mcp.json','项目配置')
 // Keep an unresolved declaration separate. Never infer a call from a name.
 function refs(instructions,source,via,folder=''){
 const link=via?.kind==='skill'?'技能依赖':'项目引用'
 // A relative Markdown path is compared to the enumerated definitions.
 // It is never passed to a filesystem operation.
 for(const m of instructions.matchAll(/\]\(((?:\.\.\/)+[\w.\/-]+)\/SKILL\.md\)/g)){
  const target=skills.get(path.posix.normalize(path.posix.join(folder,m[1])))
  if(target&&target!==via)reference(target,link,via,source)
 }
 for(const match of instructions.matchAll(/(?:^|[\s(\x60"'[])(?:\.\/)?((?:\.agents|\.codex)\/skills\/[\w.-]+|plugins\/[\w.-]+\/skills\/[\w.-]+)\/SKILL\.md(?=$|[\s)\x60"'\],。，])/gm)){
  reference(skills.get(match[1]),link,via,source)
 }
 for(const match of instructions.matchAll(/(?:^|[^\w$\\])\$(?:([a-z][a-z0-9_-]{0,95}):)?([a-z][a-z0-9_-]{0,95})(?![\w:-])/gm)){
  const [,plugin,name]=match
  if(!valid(name)||plugin&&!valid(plugin))continue
  const local=plugin?skills.get('plugins/'+plugin+'/skills/'+name):byName.get(name)
  if(local){if(local!==via)reference(local,link,via,source)}
  else if(plugin||name.includes('-')||byName.has(name)||!name.includes('_')){
   const origin=plugin?plugin+':'+name:name
   add('skill',name,source,link,{origin,via,evidence:source,lookup:!plugin&&byName.has(name)?null:origin,
    unresolved:true,explicit:!!plugin||name.includes('-')||byName.has(name)})
  }
 }
 for(const m of instructions.matchAll(/(?:^|[\s("'\x60])(?:\.\/)?((?:scripts|tools)\/[\w.-]+)(?=$|[\s)"'\x60,.，。])/gm)){
  const relative=path.posix.join(folder,m[1])
  const target=executables.get(relative)
  if(target)reference(target,link,via,source)
 }
 for(const m of instructions.matchAll(/(?:^|[\s("'\x60])mcp__([a-z0-9_-]+?)__([a-z0-9_-]+)(?=$|[\s)"'\x60,.，。])/gm)){
  const server=servers.get(m[1])
  if(server)reference(server,link,via,source)
 }
 }
 const servers=new Map(),executables=new Map()
 for(const r of rows)if(r.kind==='mcp'&&r.rootIndex===rootIndex)servers.set(r.name,servers.has(r.name)?null:r)
 function scripts(base,parent){
  for(const kind of ['scripts','tools']){
   const folder=path.posix.join(base,kind)
   for(const file of io.names(join(root,folder),64)){
    if(!/\.(?:m?js|cjs|py|sh|ps1|bat|cmd)$/i.test(file)||!io.file(join(root,folder,file)))continue
    const entry=add(kind==='scripts'?'script':'tool',file,folder,'项目发现',{parent})
    if(entry)executables.set(folder+'/'+file,entry)
   }
  }
 }
 scripts('')
 for(const [folder,skill] of skills)scripts(folder,skill)
 for(const [hook,command] of hookRefs){
  // Only literal, simple invocations of a known local file or MCP tool.
  const literal=command.trim().match(/^(?:(?:node|python3?|pwsh -File) +)?(?:\.\/)?((?:scripts|tools)\/[\w.-]+|mcp__[a-z0-9_-]+__[a-z0-9_-]+)(?: +[\w.-]+)*$/)
  if(literal)refs(literal[1],'.codex/hooks.json',hook)
 }
 refs(io.read(join(root,'AGENTS.md'),131072),'AGENTS.md')
 for(const [entry,agent] of agents)refs(io.read(entry,131072),'.codex/agents/'+agent.origin,agent,'.codex/agents')
 for(const [folder,skill] of skills)refs(io.read(join(root,folder,'SKILL.md'),131072),folder+'/SKILL.md',skill,folder)
}
export function declarationStatus(p,results){
 return !p?.linked||!p.roots.length?'unmapped':!eligible(p)?'denied':results.get(p.projectId)?.status||'unavailable'
}
