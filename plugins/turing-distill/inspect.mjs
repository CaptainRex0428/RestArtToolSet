import fs from 'node:fs'
import {posix as path} from 'node:path'
import {check,hash,list,safePath,sensitive,slug,stat} from './scope.mjs'

const filePattern=/\.(?:md|txt|rst|toml|yaml|yml|json|js|jsx|ts|tsx|mjs|cjs|py|sh|ps1|bat|cmd|rb|rs|java|cs|cpp|h|css|html|ini|cfg|vue|svelte|mmd)$/i
const goldenPaths=['.codex-plugin/plugin.json','.claude-plugin/plugin.json']
const classify=p=>goldenPaths.some(x=>p===x||p.endsWith('/'+x))?'plugin':
  /(^|\/)SKILL\.md$/i.test(p)?'skill':/(^|\/)agents\/.+\.(toml|md)$/i.test(p)?'agent':
  /(^|\/)hooks?\.json$/i.test(p)?'hook':/(^|\/)\.?mcp\.json$/i.test(p)?'mcp':
  /\.(?:md|txt|rst|mmd)$/i.test(p)?'reference':/\.(?:json|ini|toml|cfg|yaml|yml)$/i.test(p)?'config':'script'
export function entry(p,raw){
  const kind=classify(p)
  let trigger='',body=raw,description='',prefix='',suffix=''
  if(kind==='skill'||kind==='agent'&&p.endsWith('.md')){
    const header=/^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n/.exec(raw)
    if(header){
      prefix=header[0]
      body=raw.slice(prefix.length)
      const field=k=>header[1].match(new RegExp('^'+k+':[ \\t]*([^\\r\\n]+)$','m'))?.[1]?.trim().replace(/^['"]|['"]$/g,'')
      trigger=field('name')
      description=field('description')
    }
  }else if(kind==='agent'){
    const instructions=/^developer_instructions\s*=\s*("""|''')([\s\S]*?)\1/m.exec(raw)
    if(instructions){
      const at=instructions.index+instructions[0].length-instructions[2].length-3
      prefix=raw.slice(0,at)
      body=instructions[2]
      suffix=raw.slice(at+body.length)
      trigger=prefix.match(/^name\s*=\s*["']([^"']+)["']/m)?.[1]
      description=prefix.match(/^description\s*=\s*["']([^"']+)["']/m)?.[1]
    }
  }
  return {kind,trigger:slug(trigger)?trigger:'',body,prefix,suffix,description}
}
export function references(p,raw,kind){
  const out=[],flags=new Set()
  const folder=path.dirname(p)
  const plugin=kind==='plugin'?path.dirname(folder):folder
  const hooks=kind==='hook'&&path.basename(folder)==='hooks'?path.dirname(folder):plugin
  function add(value,via='reference',base=folder){
    if(typeof value!=='string'||!value||value.startsWith('#'))return
    if(/^(?:https?|git|ssh|data|mailto):|^\/\//i.test(value)){flags.add('external');return}
    value=value.replace(/\\/g,'/').split('#')[0]
    if(/^(?:\$PLUGIN_ROOT|\$\{(?:PLUGIN_ROOT|CLAUDE_PLUGIN_ROOT|CODEX_PLUGIN_ROOT)\})\//.test(value)){
      base=hooks
      value=value.slice(value.indexOf('/')+1)
    }
    if(!value||/^[a-z]:|^\//i.test(value)){flags.add('outside');return}
    if(/[$%*?{}<>]|^~/.test(value)){flags.add('dynamic');return}
    const dest=path.normalize(path.join(base,value)).replace(/\/$/,'')
    try{safePath(dest)}catch{flags.add('unsafe');return}
    if(dest!==p&&!out.some(ref=>ref.path===dest&&ref.via===via))out.push({path:dest,via})
  }
  if(/仅限本项目|项目专属|project[- ]only|local[- ]only|do not share/i.test(raw))flags.add('project')
  if(/(?:\$\{(?!PLUGIN_ROOT\}|CODEX_PLUGIN_ROOT\}|CLAUDE_PLUGIN_ROOT\})|process\.env|os\.environ|eval\s*\(|\b(?:require|import)\s*\(\s*[^'"\s]|\{\{)/.test(raw))flags.add('dynamic')
  if(/\$(?!PLUGIN_ROOT\/)[a-z_][\w:]*|%[a-z_]\w*%|\b(?:readFile(?:Sync)?|open|load|fetch|require_once)\s*\(\s*[^'"\s]|\b(?:require|import|readFile(?:Sync)?|open|load|fetch)\s*\(\s*['"][^'"\n]+['"]\s*\+/i.test(raw))flags.add('dynamic')
  if(/https?:\/\//i.test(raw))flags.add('external')
  for(const match of raw.matchAll(/!?\[[^\]\r\n]*\]\(\s*<?([^)\r\n>]+)>?\s*\)/g))add(match[1].replace(/\s+["'].*$/,'').trim(),'link')
  for(const match of raw.matchAll(/^(?:\s*)\[[^\]]+\]:\s*<?([^>\s]+)/gm))add(match[1],'link')
  for(const match of raw.matchAll(/(?:\b(?:require|import|from|source|include|extends)|@import)\s*[( ]?\s*['"]([^'"\n]+)['"]/g)){
    if(/^[./\\$]|^[a-z]:/i.test(match[1]))add(match[1],'import')
    else if(!match[1].startsWith('node:'))flags.add('external')
  }
  for(const match of raw.matchAll(/(?:readFile(?:Sync)?|open|load|require_once|fetch)\s*\(\s*['"]([^'"\n]+)['"]/g))add(match[1],'read')
  for(const match of raw.matchAll(/(?:`|(?:^|\s)(?:node|python3?|pwsh|bash|sh|source)\s+)([a-z0-9_./-]+)(?:`|(?=\s|$))/gim)){
    if(filePattern.test(match[1]))add(match[1],'script',hooks)
  }
  for(const match of raw.matchAll(/^\s*(?:path|file|source|script|config|entry|include)\s*[:=]\s*['"]?([^'"\s]+)/gmi))add(match[1],'config')
  if(['skill','agent','reference'].includes(kind)){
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
  function visit(p,parent,depth){
    if(++seen>2048||depth>24||files.size>=256)throw Error('INSPECTION_LIMIT')
    safePath(p)
    if(files.has(p))return [p]
    if(dirs.has(p))return dirs.get(p)
    const local=ctx.locate(p),info=stat(local)
    if(info?.isDirectory()){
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
        for(const dest of visit(ref.path,p,depth+1))if(dest!==p)file.links.push({path:dest,via:ref.via})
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
    if(!same&&first.trigger===other.trigger)verdict='name-conflict'
    else if(same&&first.signature!==other.signature)verdict='different-dependencies'
    else if(same)verdict=[first,other].find(n=>n.classification!=='candidate')?.classification??'shared'
    if(verdict&&groups.length<512)groups.push({paths:[first.path,other.path],verdict})
  }
  const rows=[...files.values()]
  const report={projectId:ctx.projectId,files:rows.map(({path,kind,trigger,sha256,classification,risks})=>
    ({path,kind,trigger,sha256,classification,risks})),links:rows.flatMap(n=>n.links.map(l=>({from:n.path,to:l.path,via:l.via}))),
    groups,issues,truncated:groups.length===512}
  ctx.current()
  return {report,files,selected}
}
