import fs from 'node:fs'
import {parseWorkflow} from './workflow-contract.mjs'
import {posix as path} from 'node:path'
import {check,hash,list,safePath,sensitive,slug,stat} from './scope.mjs'

const filePattern=/\.(?:md|txt|rst|toml|yaml|yml|json|js|jsx|ts|tsx|mjs|cjs|py|sh|ps1|bat|cmd|rb|rs|java|cs|cpp|h|css|html|ini|cfg|vue|svelte|mmd)$/i
const goldenPaths=['.codex-plugin/plugin.json','.claude-plugin/plugin.json']
const classify=p=>goldenPaths.some(x=>p===x||p.endsWith('/'+x))?'plugin':
  /(^|\/)SKILL\.md$/i.test(p)?'skill':/(^|\/)agents\/.+\.(toml|md)$/i.test(p)?'agent':
  /(^|\/)hooks?\.json$/i.test(p)?'hook':/(^|\/)\.?mcp\.json$/i.test(p)?'mcp':
  /\.(?:md|txt|rst|mmd)$/i.test(p)?'reference':/\.(?:json|ini|toml|cfg|yaml|yml)$/i.test(p)?'config':'script'
// Accept legacy spelling at the source boundary only. Do not coerce paths,
// arbitrary Unicode or punctuation into trusted IDs.
export function sourceId(value){
  if(typeof value!=='string'||!/^[a-z][a-z0-9_-]{0,62}$/i.test(value)||sensitive.test(value))return ''
  const id=value.toLowerCase().replaceAll('_','-')
  return slug(id)?id:''
}
// A deliberately small front matter subset. Ignore nested metadata and
// never interpret tags, aliases, expressions or duplicate top-level keys.
function field(lines,key){
  const pattern=new RegExp('^'+key+'[ \\t]*:[ \\t]*(.*)$')
  const at=lines.findIndex(line=>pattern.test(line))
  if(at<0||lines.some((line,i)=>i>at&&pattern.test(line)))return ''
  let value=lines[at].match(pattern)[1].trim()
  if(value.startsWith('"')||value.startsWith("'")){
    if(key==='description'){
      // Older generators wrap a quoted scalar across indented lines.
      // Stop at the next top-level key even if the closing quote is missing.
      const parts=[value]
      for(let i=at+1;i<lines.length&&/^(?:[ \t]|$)/.test(lines[i]);i++){
        const line=lines[i].trim()
        if(line)parts.push(line)
      }
      value=parts.join(' ')
    }
    const quoted=/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(?:[ \t]+#.*)?$/.exec(value)?.[1]
    if(!quoted)return ''
    if(quoted.startsWith("'"))return quoted.slice(1,-1).replaceAll("''","'")
    try{return JSON.parse(quoted)}catch{return ''}
  }
  const plain=value.replace(/(?:^|[ \t])#.*$/,'').trim()
  if(/^[!&*[{]/.test(plain))return ''
  if(key!=='description')return plain
  const block=/^[|>][+-]?$/.test(plain)
  const parts=block?[]:[plain]
  for(let i=at+1;i<lines.length&&/^(?:[ \t]|$)/.test(lines[i]);i++){
    const line=lines[i].trim()
    if(block||!line.startsWith('#'))parts.push(line)
  }
  return parts.join(block&&plain[0]==='|'?'\n':' ').trim()
}
export function entry(p,raw){
  const kind=classify(p)
  let trigger='',body=raw,description='',prefix='',suffix=''
  if(kind==='skill'||kind==='agent'&&/\.md$/i.test(p)){
    const header=/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw)
    if(header){
      prefix=header[0]
      body=raw.slice(prefix.length)
      const lines=header[1].split(/\r?\n/)
      trigger=field(lines,'name')
      description=field(lines,'description')
    }
  }else if(kind==='agent'){
    const instructions=/^developer_instructions\s*=\s*("""|''')([\s\S]*?)\1/m.exec(raw)
    if(instructions){
      const at=instructions.index+instructions[0].length-instructions[2].length-3
      prefix=raw.slice(0,at)
      body=instructions[2]
      suffix=raw.slice(at+body.length)
      const names=[...prefix.matchAll(/^\uFEFF?[ \t]*name[ \t]*=[ \t]*(["'])([^"'\r\n]+)\1[ \t]*(?:#.*)?$/gm)]
      trigger=names.length===1?names[0][2]:''
      description=prefix.match(/^\uFEFF?[ \t]*description[ \t]*=[ \t]*(["'])([^\r\n]+?)\1[ \t]*(?:#.*)?$/m)?.[2]
    }
  }
  const id=sourceId(trigger)
  return {kind,trigger:id,...(id&&id!==trigger?{originalTrigger:trigger}:{}),body,prefix,suffix,description}
}
function workflowProperty(raw,index){
 // Only a bounded native workflow may use "source" for provenance here.
 // No exception for arbitrary examples, configs or commands.
 const marker='[hub:workflow]\n'
 const start=raw.lastIndexOf(marker,index)
 const text=raw.slice(start<0?0:start+marker.length).replace(/^\s*(?:\x60{3,}|~{3,})json\s*\n/i,'').trimStart()
 const offset=index-(raw.length-text.length)
 if(offset<0||offset>=5985||!text.startsWith('{'))return false
 const body=text.slice(0,5986)
 for(const end of body.matchAll(/}(?=\s*(?:\n|$))/g)){
  if(end.index>=offset&&parseWorkflow(body.slice(0,end.index+1)))return true
 }
 return false
}
export function references(p,raw,kind){
  const out=[],flags=new Set()
  const folder=path.dirname(p)
  const plugin=kind==='plugin'?path.dirname(folder):folder
  const hooks=kind==='hook'&&path.basename(folder)==='hooks'?path.dirname(folder):plugin
  function add(value,via='reference',base=folder,bare=false){
    if(typeof value!=='string'||!value||value.startsWith('#'))return
    if(/^(?:https?|git|ssh|data|mailto):|^\/\//i.test(value)){flags.add('external');return}
    value=value.replace(/\\/g,'/').split('#')[0]
    if(/^(?:\$PLUGIN_ROOT|\$\{(?:PLUGIN_ROOT|CLAUDE_PLUGIN_ROOT|CODEX_PLUGIN_ROOT)\})\//.test(value)){
      base=hooks
      value=value.slice(value.indexOf('/')+1)
    }
    if(!value||/^[a-z]:|^\//i.test(value)){flags.add('outside');return}
    if(/[$%*?{}<>]|^~/.test(value)){flags.add('dynamic');return}
    if(/(?:^|\/)\.agents\/skills\/\.{1,2}\/?$/i.test(value)){flags.add('unsafe');return}
    const dest=path.normalize(path.join(base,value)).replace(/\/$/,'')
    try{safePath(dest)}catch{flags.add('unsafe');return}
    if(dest===p||out.some(ref=>ref.path===dest&&ref.via===via))return
    const ref={path:dest,via}
    // A skill directory is shorthand for one entry, never a folder scan.
    if(['skill','agent','reference'].includes(kind)&&/(?:^|\/)\.agents\/skills\/[^/]+$/i.test(dest)){
      ref.skillDirectory=true
      if(/^\.agents\/skills\/[^/]+\/?$/i.test(value)&&dest!==value.replace(/\/$/,'')){
        ref.workspace=safePath(value.replace(/\/$/,''))
      }
    }
    // Backticked instructions sometimes use workspace paths. Never retry a
    // failed authorization or reinterpret an explicit ./, ../, link or import.
    if(!ref.skillDirectory&&bare&&['skill','agent'].includes(kind)&&!/^\.\.?\//.test(value)){
      if(value.includes('/')&&value!==dest&&!/^(?:references|assets|templates|scripts|examples|config)\//i.test(value)){
        try{ref.workspace=safePath(value)}catch{}
      }else if(/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*\.md$/.test(value))ref.placeholder=true
    }
    out.push(ref)
  }
  if(/仅限本项目|项目专属|project[- ]only|local[- ]only|do not share/i.test(raw))flags.add('project')
  if(/(?:\$\{(?!PLUGIN_ROOT\}|CODEX_PLUGIN_ROOT\}|CLAUDE_PLUGIN_ROOT\})|process\.env|os\.environ|eval\s*\(|\b(?:require|import)\s*\(\s*[^'"\s]|\{\{)/.test(raw))flags.add('dynamic')
  if(/\$(?!PLUGIN_ROOT\/)[a-z_][\w:]*|%[a-z_]\w*%|\b(?:readFile(?:Sync)?|open|load|fetch|require_once)\s*\(\s*[^'"\s]|\b(?:require|import|readFile(?:Sync)?|open|load|fetch)\s*\(\s*['"][^'"\n]+['"]\s*\+/i.test(raw))flags.add('dynamic')
  if(/https?:\/\//i.test(raw))flags.add('external')
  for(const match of raw.matchAll(/!?\[[^\]\r\n]*\]\(\s*<?([^)\r\n>]+)>?\s*\)/g))add(match[1].replace(/\s+["'].*$/,'').trim(),'link')
  for(const match of raw.matchAll(/^(?:\s*)\[[^\]]+\]:\s*<?([^>\s]+)/gm))add(match[1],'link')
  for(const match of raw.matchAll(/(?:\b(?:require|import|from|source|include|extends)|@import)\s*[( ]?\s*['"]([^'"\n]+)['"]/g)){
    // A quoted JSON property is not the shell 'source' command. Keep
    // scanning the value for paths, links and dynamic expressions.
    if(['skill','agent'].includes(kind)&&raw[match.index-1]==='"'&&/^source"\s*:\s*"$/.test(match[0])&&workflowProperty(raw,match.index))continue
    if(/^[./\\$]|^[a-z]:/i.test(match[1]))add(match[1],'import')
    else if(!match[1].startsWith('node:'))flags.add('external')
  }
  for(const match of raw.matchAll(/(?:readFile(?:Sync)?|open|load|require_once|fetch)\s*\(\s*['"]([^'"\n]+)['"]/g))add(match[1],'read')
  for(const match of raw.matchAll(/(?:`|(?:^|\s)(?:node|python3?|pwsh|bash|sh|source)\s+)([\p{L}\p{N}_.\/\\-]+)(?:`|(?=\s|$))/gimu)){
    const value=match[1],bare=match[0].startsWith('`')
    if(bare&&['skill','agent','reference'].includes(kind)&&/^\.agents[\\/]skills[\\/][\p{L}\p{N}_.-]+[\\/]?$/iu.test(value))add(value,'skill',folder)
    else if(filePattern.test(value)&&!(bare&&value.toLowerCase()==='.md'))add(value,'script',hooks,bare)
  }
  for(const match of raw.matchAll(/^\s*(?:path|file|source|script|config|entry|include)\s*[:=]\s*['"]?([^'"\s]+)/gmi))add(match[1],'config')
  if(['skill','agent','reference'].includes(kind)){
    for(const match of raw.matchAll(/(?:^|[\s，。；：])(\.agents\/skills\/[\p{L}\p{N}_-]+\/?)(?=$|[\s,;，。；：])/gimu))add(match[1],'skill')
    // A plain relative path may be an instruction without Markdown syntax.
    // Keep the origin directory for these and for commands in the wrapper.
    for(const match of raw.matchAll(/(?:^|[\s，。；：])((?:\.{1,2}\/|(?:scripts|references|templates|assets|config|examples)\/)[\w./-]+)(?=$|[\s,;，。；：])/gim)){
      const value=match[1].replace(/\.$/,'')
      if(filePattern.test(value))add(value,'plain')
    }
  }
  if(p.endsWith('.json')){
    try{
      const obj=JSON.parse(raw.replace(/^\uFEFF/,''))
      function visit(value,key,anchor,depth){
        if(depth>14){flags.add('limit');return}
        if(Array.isArray(value))for(const part of value)visit(part,key,anchor,depth+1)
        else if(value&&typeof value==='object'){
          let local=anchor
          if(typeof value.cwd==='string'&&value.cwd!=='.'&&!/[$%{}]|^\//.test(value.cwd))local=path.join(anchor,value.cwd)
          for(const [k,v] of Object.entries(value))visit(v,k,local,depth+1)
        }else if(typeof value==='string'){
          if(/^(?:skills|hooks|mcpServers|agents|file|path|config|entry|include|source|script|main|extends|references|dependencies|args)$/.test(key)&&
            (filePattern.test(value)||/^(?:\.{1,2}\/|\$|\/)/.test(value)))add(value,key,anchor)
          if(/^command(?:Windows)?$/.test(key)){
            if(filePattern.test(value)&&!/\s/.test(value))add(value,'command',anchor)
            for(const match of value.matchAll(/(?:^|\s)(?:["']([^"']+)["']|([^\s;|&]+))/g)){
              const token=match[1]||match[2]
              if(filePattern.test(token))add(token,'command',anchor)
            }
            if(/(?:[;&|]|\s-e\s|\$\()/.test(value))flags.add('dynamic')
          }
        }
      }
      visit(obj,'',hooks,0)
    }catch{flags.add('invalid')}
  }
  return {out,flags}
}

// Inspect only selected paths and their bounded forward references. Never
// execute a script, chase a remote, or enumerate siblings of a selected file.
export function inspect(ctx,paths){
  list(paths,32)
  const files=new Map(),dirs=new Map(),issues=[],roots=[]
  let bytes=0,seen=0
  function visit(p,parent,depth,filesOnly=false){
    if(++seen>2048||depth>24||files.size>=256)throw Error('INSPECTION_LIMIT')
    safePath(p)
    if(files.has(p))return [p]
    if(dirs.has(p)&&!filesOnly)return dirs.get(p)
    const local=ctx.locate(p),info=stat(local)
    if(info?.isDirectory()){
      check(!filesOnly,'UNSAFE_REFERENCE')
      const members=[]
      dirs.set(p,members)
      for(const name of fs.readdirSync(local).sort()){
        const next=path.join(p,name)
        try{safePath(next)}catch{issues.push({source:p,reason:'excluded'});continue}
        const item=stat(ctx.locate(next))
        if(item?.isDirectory()||filePattern.test(name))members.push(...visit(next,p,depth+1))
      }
      return members
    }
    check(filePattern.test(p),'NOT_TEXT_FILE')
    const raw=ctx.read(p)
    check((bytes+=Buffer.byteLength(raw))<=8*1024*1024,'INSPECTION_LIMIT')
    const data=entry(p,raw)
    const {out,flags}=references(p,raw,data.kind)
    const file={...data,path:p,raw,sha256:hash(raw),flags,links:[]}
    files.set(p,file)
    if(sensitive.test(raw.replace(/https?:\/\/[^\s)"']+/g,'')))flags.add('sensitive')
    if(['skill','agent'].includes(data.kind)&&(!data.trigger||!data.description||!data.body.trim()))flags.add('invalid')
    for(const ref of out){
      try{
        let {path:target,via}=ref
        if(ref.skillDirectory){
          const here=stat(ctx.locate(target)),root=ref.workspace&&stat(ctx.locate(ref.workspace))
          check(!(here&&root),'AMBIGUOUS_REFERENCE')
          if(root){target=ref.workspace;via='workspace'}
          check((here||root)?.isDirectory(),'UNSAFE_REFERENCE')
          target=path.join(target,'SKILL.md')
        }else if((ref.workspace||ref.placeholder)&&!stat(ctx.locate(target))){
          if(ref.placeholder){flags.add('possible-template');continue}
          if(stat(ctx.locate(ref.workspace))?.isFile()){
            target=ref.workspace
            via='workspace'
          }
        }
        for(const dest of visit(target,p,depth+1,filesOnly||!!ref.skillDirectory))if(dest!==p)file.links.push({path:dest,via})
      }catch(e){
        if(e.message==='INSPECTION_LIMIT')throw e
        flags.add('unresolved')
      }
    }
    return [p]
  }
  for(const p of paths)roots.push(...visit(p,null,0))
  for(const file of files.values()){
    const closure=new Set(),flags=new Set()
    function walk(row){
      if(closure.has(row))return
      closure.add(row)
      for(const reason of row.flags)flags.add(reason)
      for(const link of row.links)walk(files.get(link.path))
    }
    walk(file)
    closure.delete(file)
    file.closure=[...closure]
    file.risks=[...flags].sort()
    file.signature=hash(JSON.stringify([file.kind,hash(file.body.trim()),file.closure.map(dep=>[dep.kind,dep.sha256])]))
    file.classification=flags.has('project')?'project':flags.has('external')?'external':flags.size?'unknown':'candidate'
    for(const reason of file.flags)issues.push({source:file.path,reason})
  }
  const selected=[...new Set(roots)].map(p=>files.get(p)).filter(Boolean)
  const entries=selected.filter(n=>['skill','agent'].includes(n.kind))
  const groups=[]
  for(let i=0;i<entries.length;i++)for(const other of entries.slice(i+1)){
    const first=entries[i]
    if(first.kind!==other.kind)continue
    const same=first.body.trim()===other.body.trim()
    let verdict
    if(first.trigger&&first.trigger===other.trigger&&(!same||first.originalTrigger!==other.originalTrigger||
      first.description!==other.description))verdict='name-conflict'
    else if(same&&first.signature!==other.signature)verdict='different-dependencies'
    else if(same)verdict=[first,other].find(n=>n.classification!=='candidate')?.classification??'shared'
    // The public list is bounded. Never drop a collision from the internal
    // decision just because the display limit was reached.
    if(verdict==='name-conflict')first.nameConflict=other.nameConflict=true
    if(verdict&&groups.length<512)groups.push({paths:[first.path,other.path],verdict})
  }
  const rows=[...files.values()]
  const report={projectId:ctx.projectId,files:rows.map(({path,kind,trigger,originalTrigger,sha256,classification,risks})=>
    ({path,kind,trigger,...(originalTrigger?{originalTrigger}:{}),sha256,classification,risks})),
    links:rows.flatMap(n=>n.links.map(l=>({from:n.path,to:l.path,via:l.via}))),
    groups,issues,truncated:groups.length===512}
  ctx.current()
  return {report,files,selected}
}
