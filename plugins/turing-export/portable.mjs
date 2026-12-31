// Only accepts the caller's verified snapshot. No filesystem access, template
// execution, environment interpolation or fetching external references.
import {posix} from 'node:path'
import {isBuiltin} from 'node:module'

function check(ok,code='EXPORT_UNSUPPORTED_DEPENDENCY'){
  if(!ok)throw Error(code)
}
const id=value=>typeof value==='string'&&/^[a-z][a-z0-9_-]{0,79}$/.test(value)
const validPath=file=>file.split('/').every(part=>/^[\p{L}\p{N}_][\p{L}\p{N}._-]*$/u.test(part)&&
  !/^(?:con|prn|nul|aux|lpt\d|com\d)(?:\.|$)/i.test(part)&&!part.endsWith('.'))
const localRule='先核对当前任务的授权、项目边界和宿主权限。授权不明或受限时停止。仅使用本次获准的资料与工具，遵守项目规则，成果默认留在本项目。'

// Match the two published boilerplates literally, including the owner and
// skill. Never strip a paragraph containing a custom access condition.
function localEntry({pluginId,skillId},body){
  const header=body.match(/^---\n([\s\S]*?)\n---\n+/)
  check(header&&header[1].split('\n').includes('name: '+skillId),'EXPORT_SKILL_INVALID')
  const text=body.slice(header[0].length)
  const pilot='先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId='+pluginId+
    '`。仅在 `status=ready` 且 `items` 含 `'+skillId+'` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。'
  const published='先用 turing_pack_resolve 或 sync_pack_resolve 核对 projectId、root 和 pluginId='+pluginId+
    '。仅当 status=ready 且 items 包含 '+skillId+' 时，按项目规则阅读[方法与步骤](references/method.md)。'
  const replace=[pilot,published].find(s=>text===s||text.startsWith(s+'\n'))
  const method=replace===published?'请阅读[方法与步骤](references/method.md)。':''
  return header[0]+localRule+method+(replace?text.slice(replace.length):'\n\n'+text)
}

// Explicit skill markers are portable across packages. Ordinary words (e.g.
// "材质") must never silently add a sibling to an approved selection.
const marker=/(?<![\w./-])(?:skill:([a-z][\w-]*(?:\/[a-z][\w-]*)?)|\$?(turing-[a-z][\w-]*):([a-z][\w-]*)|\$((?:turing-|three-d-)[a-z][\w-]*))(?![\w/:-])/g
function markers(text,consume){
  return text.replace(marker,(_,explicit,pack,skill,short)=>consume(explicit||short||pack+'/'+skill))
}
// Use the same fenced-example boundary as the source skill index. A sample
// command in a tutorial must not silently expand the user's share selection.
function prose(body,transform){
  return body.split(/(^```[^\n]*\n[\s\S]*?^```[ \t]*$)/gm)
    .map((part,i)=>i%2?part:transform(part)).join('')
}
export function dependencyIds(item){
  const ids=new Set()
  function collect(key){
    if(key!==item.skillId&&key!==item.pluginId+'/'+item.skillId)ids.add(key)
    return ''
  }
  if(item.files){
    for(const file of item.files)if(/\.md$/i.test(file.path))prose(file.body,text=>markers(text,collect))
  }else markers(item.body,collect)
  return [...ids].sort()
}

function linkTargets(body,resolve){
  return body.replace(/(\[[^\[\]\n]*\]\()([^\n)]*)(?=\))|(^[ \t]*\[[^\]\n]+\]:[ \t]*)(\S+)/gm,
    (_,inline,href,label,url)=>(inline||label)+resolve(href??url))
}
function assetLink(source,raw,files){
  check(raw&&!/[\\:%?#\s]/.test(raw)&&!posix.isAbsolute(raw),'EXPORT_LINK_INVALID')
  const base=posix.dirname(source),target=posix.join(base,raw)
  check(target.startsWith(source.split('/').slice(0,2).join('/')+'/')&&files.has(target),'EXPORT_LINK_INVALID')
  return posix.relative(base,target)
}

function agentInstructions({agentId,description,body}){
  const prefix='name = "'+agentId+'"\ndescription = '+JSON.stringify(description)+"\ndeveloper_instructions = '''\n"
  const instructions=body.slice(prefix.length,-5)
  check(/^[a-z][a-z0-9-]{0,62}$/.test(agentId)&&typeof description==='string'&&description.trim()&&
    description.length<=300&&!/[\x00-\x1f\x7f\u2028\u2029]/.test(description)&&Buffer.byteLength(body)<=32768&&
    body.startsWith(prefix)&&body.endsWith("\n'''\n")&&instructions.trim()&&instructions.trim()===instructions&&
    !/'''|"""|[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]|(?:https?|file|ssh|git):|!\[|\]\(|^## 证据\s*$/im.test(description+'\n'+instructions),
  'EXPORT_AGENT_INVALID')
  return instructions
}

function inspectScript(path,body,files,requirements){
  if(/\.[cm]?js$/i.test(path)){
    requirements.add('执行 JavaScript 脚本需 Node.js 22.13 或更高版本。')
    check(!/\b(?:import|require)\s*\(/.test(body))
    for(const [,spec] of body.matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g)){
      if(isBuiltin(spec))continue
      check(spec.startsWith('./')||spec.startsWith('../'))
      assetLink(path,spec,files)
    }
  }
  if(/\.py$/i.test(path)){
    for(const [,from,modules] of body.matchAll(/^[ \t]*(?:from\s+(\S+)\s+import|import\s+([^\n]+))/gm))
      check((from||modules).split(',').every(m=>/^(?:bpy|json|math)$/.test(m.trim().split(/\s+/)[0])))
    requirements.add(/\bbpy\b/.test(body)?'网格脚本在获准的 Blender 自带 Python 中运行。':'执行 Python 脚本需 Python 3。')
  }
}

function standAlone(body){
  check(!/\b(?:turing|sync|keeper|distill|manager|catalog|export)_[a-z][\w_]*|\bmcp__|\bprojectId\b|pluginId=turing-|@restart-toolset|plugin:\/\/turing-/.test(body))
  check(!/\bTuring (?:MCP|Sync|Distill|Catalog)\b|\b(?:Manager|Keeper)\b|\bTURING_\w+_HOME\b|\bCODEX_HOME\b/.test(body))
}

export function portable({skills,agents=[],name}){
  check(id(name)&&skills.length,'EXPORT_SKILL_INVALID')
  const files=new Map(),sources=new Map(),seen=new Set(),changes=new Set(),requirements=new Set()
  function put(path,body){
    check(validPath(path)&&!seen.has(path.normalize('NFC').toLowerCase()),'EXPORT_PATH_CONFLICT')
    seen.add(path.normalize('NFC').toLowerCase())
    files.set(path,body)
  }
  function target(key){
    check(/^[a-z][\w-]*(?:\/[a-z][\w-]*)?$/.test(key),'EXPORT_DEPENDENCY_MISSING')
    const [owner,skill]=key.includes('/')?key.split('/'):[null,key]
    check(sources.has(skill)&&(!owner||owner===sources.get(skill)),'EXPORT_DEPENDENCY_MISSING')
    return skill
  }
  const localId=key=>name+':'+target(key)
  for(const skill of skills){
    const {skillId,pluginId}=skill
    check(id(skillId)&&id(pluginId)&&!sources.has(skillId),'EXPORT_PATH_CONFLICT')
    sources.set(skillId,pluginId)
    for(const {path,body} of skill.files){
      check(!/^references\/agent-templates\//i.test(path),'EXPORT_AGENT_INVALID')
      put('skills/'+skillId+'/'+path,path==='SKILL.md'?localEntry(skill,body):body)
    }
    check(files.has('skills/'+skillId+'/SKILL.md'),'EXPORT_SKILL_INVALID')
    changes.add(skillId+' 使用接收方的本地授权与项目边界。')
  }
  for(const [path,original] of files){
    let body=original
    if(/\.md$/i.test(path)){
      if(path==='skills/three-d-blender-bridge/references/connect.md')
        body=body.replace('在 Manager 的工具检查中核对版本和位置，按需提示安装。','先核对本机版本和位置，按需提示安装。')
      function resolve(raw){
        if(/^https?:\/\//i.test(raw)||raw.startsWith('#'))return raw
        if(raw.startsWith('skill:'))return posix.relative(posix.dirname(path),'skills/'+target(raw.slice(6))+'/SKILL.md')
        return assetLink(path,raw,files)
      }
      body=prose(body,text=>markers(linkTargets(text,resolve),localId))
      if(body!==original)changes.add(path+' 已更新本地引用。')
    }else inspectScript(path,body,files,requirements)
    standAlone(body)
    files.set(path,body)
  }
  for(const agent of agents){
    const {agentId,skillId,pluginId,description}=agent
    target(pluginId+'/'+skillId)
    const text=markers(agentInstructions(agent),localId)
    const instructions=localRule+'\n先读取插件 '+name+' 中的 '+name+':'+skillId+'（skills/'+skillId+'/SKILL.md）。找不到对应技能时停止。\n'+text
    const summary=markers(description,localId)
    const role='name = "'+agentId+'"\ndescription = '+JSON.stringify(summary)+'\ndeveloper_instructions = '+JSON.stringify(instructions)+'\n'
    standAlone(role)
    put('agents/'+agentId+'.toml',role)
    changes.add(agentId+' 绑定包内技能 '+skillId+'。')
  }
  const all=[...files.values()].join('\n')
  if(/Blender MCP/.test(all))requirements.add('实时连接需已授权的 Blender MCP 适配器，可选。')
  if(/Blender/.test(all))requirements.add('在 Blender 中实测需本机 Blender 和已授权的场景。')
  if(/\bGodot\b/.test(all))requirements.add('玩法实测需目标版本的 Godot。')
  if(/\bUnreal\b|\bUE\b/.test(all))requirements.add('引擎实测需目标版本的 Unreal Engine 及相应项目权限。')
  if(/Marvelous Designer/.test(all))requirements.add('试穿模拟需 Marvelous Designer 或兼容软件。')
  if(/Node\.js/.test(all))requirements.add('执行 JavaScript 脚本需 Node.js 22.13 或更高版本。')
  return {files,requirements:[...requirements].sort(),changes:[...changes].sort()}
}
