import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const {join}=path
const bad=/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]|(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA)[\w-]{8,}|(?:password|secret|token|key)\s*[:=]|[\\/]|@.*\./i
const valid=s=>typeof s==='string'&&/^[\p{L}\p{N}][\p{L}\p{N} _+().-]{0,95}$/u.test(s)&&!/[. ]$/.test(s)&&!bad.test(s)
const fields=(obj)=>obj&&typeof obj==='object'&&!Array.isArray(obj)?Object.keys(obj).filter(valid).slice(0,128):[]
const same=(a,b)=>path.relative(a,b)===''

// Callers construct fixed paths only. Enforce project boundaries before IO.
export function reader(limit,allowed=()=>true){
 let remaining=8*1024*1024,entries=9000,checks=18000
 function inspect(p,file=false,max=262144){
  if(!path.isAbsolute(p)||/^[\\/]{2}/.test(p)||p.length>1024)return
  const abs=path.resolve(p),root=path.parse(abs).root
  if(abs===root||process.platform==='win32'&&!/^[a-z]:[\\/]/i.test(p))return
  let cursor=root,st
  for(const part of abs.slice(root.length).split(path.sep)){
   cursor=join(cursor,part)
   st=fs.lstatSync(cursor,{throwIfNoEntry:false,bigint:true})
   if(!st||st.isSymbolicLink()||(!file||cursor!==abs)&&!st.isDirectory())return
  }
  if(!same(fs.realpathSync.native(abs),abs))return
  if(file&&(!st.isFile()||st.nlink!==1n||st.size>max)){
   if(st.size>max)limit()
   return
  }
  return st
 }
 function safe(p,file,max){
  if(--checks<0){limit();return}
  try{return allowed(p)?inspect(p,file,max):undefined}catch{limit();return}
 }
 function names(dir,cap=512){
  if(!safe(dir))return []
  let d
  const out=[]
  try{
   d=fs.opendirSync(dir)
   for(let item;(item=d.readSync());){
    if(--entries<0||out.length>=cap){limit();break}
    if(valid(item.name)&&!item.isSymbolicLink())out.push(item.name)
   }
  }catch{}finally{d?.closeSync()}
  return out.sort()
 }
 function read(p,max){
  const initial=safe(p,true,max)
  if(!initial)return ''
  if(initial.size>remaining){limit();return ''}
  let fd
  try{
   fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
   const st=fs.fstatSync(fd,{bigint:true})
   if(st.ino!==initial.ino||st.dev!==initial.dev||st.size!==initial.size||st.nlink!==1n||!st.isFile())return ''
   const buf=Buffer.alloc(Number(st.size))
   remaining-=buf.length
   if(fs.readSync(fd,buf,0,buf.length,0)===buf.length)return buf.toString('utf8').replace(/^\uFEFF/,'')
  }catch{}finally{if(fd!==undefined)fs.closeSync(fd)}
  return ''
 }
 function json(p){try{return JSON.parse(read(p,131072))}catch{return null}}
 return {names,json,read,file:(p,max=1048576)=>!!safe(p,true,max),directory:p=>!!safe(p)}
}

export function settings(raw,limit){
 const flags=new Map(),servers=new Map(),skills=[]
 let table,multiline
 for(const line of raw.split(/\r?\n/)){
  if(multiline){
   if(line.includes(multiline))multiline=null
   continue
  }
  if(/^\s*#/.test(line))continue
  const quoted=line.match(/"""|'''/)
  if(quoted){
   if(!line.slice(quoted.index+3).includes(quoted[0]))multiline=quoted[0]
   table=null
   continue
  }
  if(/^\s*\[/.test(line)){
   table=null
   if(/^\s*\[\[skills\.config\]\]\s*(?:#.*)?$/.test(line)){
    if(skills.length>=512){limit();break}
    table={skill:true,flag:'已配置'}
    skills.push(table)
    continue
   }
   const m=line.match(/^\s*\[(plugins|mcp_servers)\.(["']?)([\w.@+-]{1,160})\2\]\s*(?:#.*)?$/)
   if(!m)continue
   const [,kind,,key]=m,parts=key.split('@')
   if(!parts.every(valid)||parts.length!==(kind==='plugins'?2:1))continue
   const map=kind==='plugins'?flags:servers
   if(map.size>=512){limit();break}
   map.set(key,'已配置')
   table={map,key}
  }else if(table){
   const enabled=line.match(/^\s*enabled\s*=\s*(true|false)\s*(?:#.*)?$/)
   const flag=enabled?.[1]==='true'?'配置已开启':'配置已关闭'
   if(table.skill){
    const value=line.match(/^\s*path\s*=\s*(['"])([^'"]{1,300})\1\s*(?:#.*)?$/)
    if(value)table.path=value[2].replaceAll('\\','/')
    if(enabled)table.flag=flag
   }else if(enabled)table.map.set(table.key,flag)
  }
 }
 return {flags,servers,skills}
}

export {valid,fields}

// Read short public UI fields only. Never surface instructions, descriptions
// from arbitrary Markdown, credentials, file locations, URLs or commands.
export function skillInfo(io,dir){
 const text=io.read(join(dir,'agents/openai.yaml'),32768)
 const out={}
 let active=false
 for(const line of text.split(/\r?\n/)){
  if(/^\S/.test(line))active=/^interface:\s*$/.test(line)
  if(!active)continue
  const m=/^  (display_name|short_description):[ \t]*(["']?)([^"'\r\n]{1,160}?)\2[ \t]*$/.exec(line)
  if(!m)continue
  const value=m[3].trim()
  if(!/^[\p{L}\p{N}][\p{L}\p{N} ,，。()（）.+·、-]*$/u.test(value)||bad.test(value)||
     /[a-z0-9]{30}|password|bearer|secret|token|credential|api.?key|密码|密钥|凭据|令牌/i.test(value))continue
  if(m[1]==='display_name'&&value.length<=96)out.displayName=value
  if(m[1]==='short_description')out.shortDescription=value
 }
 return out
}

export function hostResources({node,edge,limit,verified,onSkill=()=>{}}){
 const home=os.homedir(),codex=process.env.CODEX_HOME||join(home,'.codex')
 if([home,codex].some(r=>!path.isAbsolute(r)||/^[\\/]{2}/.test(r)||path.resolve(r)===path.parse(r).root||r.split(/[\\/]/).includes('..'))){limit();return}
 const io=reader(limit)
 const {flags,servers}=settings(io.read(join(codex,'config.toml'),2000000),limit)
 function component(owner,kind,name,source,detail,extra={}){
  if(!valid(name))return
  let purpose=''
  if(kind==='skill'&&source.startsWith('turing-keeper@restart-toolset · ')){
   if(name==='keeper-design-distill')purpose='记录项目设计决策'
   if(name==='keeper-design-context')purpose='回顾项目设计依据'
  }
  const id=node('file:'+source+':'+kind+':'+name,kind,name,source,purpose?purpose+' · '+detail:detail,purpose?{purpose}:extra)
  if(owner)edge(owner,id,'包含组件')
  if(id&&kind==='skill')onSkill(name,id,owner&&source.split('@')[0])
 }
 function skills(dir,source,owner){
  for(const name of io.names(dir)){
   if(io.file(join(dir,name,'SKILL.md')))component(owner,'skill',name,source,'发现 SKILL.md',skillInfo(io,join(dir,name)))
  }
 }
 function agents(dir,source,owner){
  for(const file of io.names(dir)){
   if(/\.(toml|md)$/i.test(file)&&io.file(join(dir,file)))component(owner,'agent',file.replace(/\.[^.]+$/,''),source,'发现 Agent 定义文件')
  }
 }
 function hooks(file,source,owner){
  const list=io.json(file)?.hooks
  for(const event of fields(list))if(Array.isArray(list[event])&&list[event].length)component(owner,'hook',event,source,'声明了事件，未检查信任状态')
 }
 for(const [name,flag] of servers)component(null,'mcp',name,'Codex 用户配置',flag+'，未测试连接')
 hooks(join(codex,'hooks.json'),'Codex 用户配置')
 skills(join(home,'.agents/skills'),'个人技能')
 skills(join(codex,'skills'),'Codex 技能')
 skills(join(codex,'skills/.system'),'Codex 系统技能')
 agents(join(codex,'agents'),'Codex Agent')
 const cache=join(codex,'plugins/cache')
 const keys=new Set([...verified.filter(r=>['ready','disabled'].includes(r.status)).map(r=>r.id+'@restart-toolset'),...flags.keys()])
 for(const market of io.names(cache,96)){
  for(const name of io.names(join(cache,market),256))keys.add(name+'@'+market)
 }
 for(const key of keys){
  const [name,market]=key.split('@'),root=join(cache,market,name)
  const versions=[]
  for(const ver of io.names(root,32)){
   const dir=join(root,ver)
   const doc=io.json(join(dir,'.codex-plugin/plugin.json'))||io.json(join(dir,'plugin.json'))
   if(doc?.name===name&&(!doc.version||doc.version===ver))versions.push(ver)
  }
  if(!flags.has(key)&&!versions.length)continue
  const exact=market==='restart-toolset'&&verified.find(r=>r.id===name&&['ready','disabled'].includes(r.status))
  const state=exact?'已安装 '+exact.version+' · '+(exact.status==='ready'?'已启用':'已停用'):
   flags.has(key)?flags.get(key)+(versions.length?' · 发现缓存，生效版本待核实':' · 未找到匹配缓存'):'只有缓存，未核实安装状态'
  const purpose=key==='turing-distill@restart-toolset'?'提炼可复用能力':''
  const id=node('plugin:'+key,'plugin',name,market,(purpose?purpose+' · ':'')+state+(versions.length?' · 缓存 '+versions.join('、'):''),{market,...(purpose?{purpose}:{})})
  if(!id)break
  for(const ver of versions){
   if(exact&&ver!==exact.version)continue
   const dir=join(root,ver),source=key+' · '+ver
   skills(join(dir,'skills'),source,id)
   agents(join(dir,'agents'),source,id)
   hooks(join(dir,'hooks/hooks.json'),source,id)
   const doc=io.json(join(dir,'.mcp.json'))
   for(const name of fields(doc?.mcpServers))component(id,'mcp',name,source,'插件声明的 MCP，未测试连接')
  }
 }
}
