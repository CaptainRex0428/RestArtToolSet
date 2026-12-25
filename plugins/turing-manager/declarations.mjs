import path from 'node:path'
import {assigned,readRegistry,withinProject} from './project-policy.mjs'
import {reader,valid,fields,settings,skillInfo} from './resources.mjs'

const {join}=path
const eligible=p=>p.linked&&p.roots.length&&p.grants.includes('sync')&&assigned(p,'sync','preview')
const relation=flag=>flag==='配置已开启'?'配置启用':flag==='配置已关闭'?'配置停用':'项目配置'
const pathRef=/^(?:\.\/)?((?:\.agents|\.codex)\/skills|plugins\/[\w.-]+\/skills)\/([^/]+?)(?:\/SKILL\.md)?$/
export const definitionKey=(root,where,kind,name,origin)=>JSON.stringify([root,where,kind,name,origin])

// Only inspect conventional locations. The contents of a reference never
// supply a filesystem path. Keep evidence isolated until the grant is rechecked.
export function declarations(state,limit){
 const results=new Map()
 if(!state?.projects.some(eligible))return results
 let policy
 try{policy=readRegistry()}catch{return results}
 if(!policy||policy.revision!==state.revision)return results
 let current,root,projectId,remaining=128
 const partial=()=>{current.status='partial';limit()}
 const io=reader(partial,file=>withinProject(root,projectId,file,policy))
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
   opened++
   collect(root,io,current.rows,partial)
  }
  if(!opened)current.status='unavailable'
 }
 try{if(readRegistry()?.revision===policy.revision)return results}catch{}
 return new Map()
}

function collect(root,io,rows,limit){
 const skills=new Map(),byName=new Map(),agents=[]
 function add(kind,name,where,link='项目发现',extra={}){
  if(!valid(name)||rows.length>=1600){if(rows.length>=1600)limit();return}
  const row={kind,name,where,link,key:definitionKey(root,where,kind,name,extra.origin||extra.market),...extra}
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
 function reference(target,link,via){
  if(!target||rows.length>=1600){if(rows.length>=1600)limit();return}
  rows.push({...target,link,via})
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
  if(agent&&file.endsWith('.toml'))agents.push([entry,agent])
 }
 for(const [entry,agent] of agents)config(io.read(entry,131072),agent)
 const hooks=io.json(join(root,'.codex/hooks.json'))?.hooks
 for(const name of fields(hooks))if(Array.isArray(hooks[name])&&hooks[name].length)add('hook',name,'hooks.json')
 for(const name of fields(io.json(join(root,'.mcp.json'))?.mcpServers))add('mcp',name,'.mcp.json','项目配置')
 // Keep an unresolved declaration separate. Never infer a call from a name.
 const instructions=io.read(join(root,'AGENTS.md'),131072)
 for(const match of instructions.matchAll(/(?:^|[\s(\x60"'[])(?:\.\/)?((?:\.agents|\.codex)\/skills\/[\w.-]+|plugins\/[\w.-]+\/skills\/[\w.-]+)\/SKILL\.md(?=$|[\s)\x60"'\],。，])/gm)){
  reference(skills.get(match[1]),'项目引用')
 }
 for(const match of instructions.matchAll(/(?:^|[^\w$\\])\$(?:([a-z][a-z0-9_-]{0,95}):)?([a-z][a-z0-9_-]{0,95})(?![\w:-])/gm)){
  const [,plugin,name]=match
  if(!valid(name)||plugin&&!valid(plugin))continue
  const local=plugin?skills.get('plugins/'+plugin+'/skills/'+name):byName.get(name)
  if(local)reference(local,'项目引用')
  else if(plugin||name.includes('-')||byName.has(name)||!name.includes('_')){
   const origin=plugin?plugin+':'+name:name
   add('skill',name,'AGENTS.md','项目引用',{origin,lookup:!plugin&&byName.has(name)?null:origin,
    unresolved:true,explicit:!!plugin||name.includes('-')||byName.has(name)})
  }
 }
}
export function declarationStatus(p,results){
 return !p?.linked||!p.roots.length?'unmapped':!eligible(p)?'denied':results.get(p.projectId)?.status||'unavailable'
}
