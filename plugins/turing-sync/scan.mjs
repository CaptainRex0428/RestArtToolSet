import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {withinProject,readRegistry} from './project-policy.mjs'

export const hash = input => createHash('sha256').update(input).digest('hex')
export const inside = (dir, file) => {
  const rel = path.relative(dir, file)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep)
}
export function check(ok, reason) {
  if (!ok) throw new Error(reason)
}
export function canonical(dir) {
  check(typeof dir === 'string' && path.isAbsolute(dir) && !/^[\\/]{2}/.test(dir), 'Absolute local directory required')
  const resolved = fs.realpathSync.native(dir)
  check(resolved !== path.parse(resolved).root && fs.statSync(resolved).isDirectory(), 'Specify a project directory')
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}
const clean = v => typeof v === 'string' && /^[\p{L}\p{N}_ .@()+-]{1,180}$/u.test(v) && v!=='.' && v!=='..'
const version = v => typeof v==='string' && /^[0-9A-Za-z.+_-]{1,64}$/.test(v) ? v : null
const json = bytes => JSON.parse(bytes.toString().replace(/^\uFEFF/,''))

// Read conventional definitions only. Never run discovered code or manifest recipes.
export function collect(root, options) {
  const catalog = new Map(), physical = new Map(), issues = new Set()
  const workspaces = [...new Set([root,...(options.roots||[]).map(canonical)])]
  const dev = options.devRoot && canonical(options.devRoot)
  const tools = options.toolsRoot && canonical(options.toolsRoot)
  const host = options.host ? canonical(process.env.CODEX_HOME || path.join(os.homedir(),'.codex')) : null
  const allowed = [...workspaces, dev, tools, host].filter(Boolean)
  const policy=readRegistry()
  const permitted=file=>{
    if(!policy)return true
    const owner=workspaces.filter(w=>inside(w,file)).sort((a,b)=>b.length-a.length)[0]
    if(owner)return withinProject(owner,options.projectId,file,policy)
    // Explicit host/tool inventory is never a path into another project.
    return !policy.protectedRoots.some(r=>inside(r,file))
  }
  const readable = (p, type) => {
    try {
      const base = allowed.find(d=>inside(d,p))
      if (!base || !permitted(p)) return false
      let file = base
      for (const part of path.relative(base,p).split(path.sep)) {
        file = path.join(file,part)
        if(fs.lstatSync(file).isSymbolicLink()) {
          const real = fs.realpathSync.native(file)
          if(!allowed.some(d=>inside(d,real)) || !permitted(real)) {
            issues.add('Skipped link outside selected roots')
            return false
          }
        }
      }
      return fs.statSync(file)[type]()
    } catch(err) {
      if(err.code==='ENOENT' || err.code==='ENOTDIR') return false
      throw err
    }
  }
  function list(dir) {
    if(!readable(dir,'isDirectory')) return []
    return fs.readdirSync(dir).filter(clean).sort()
  }
  function read(file) {
    if(!readable(file,'isFile')) return null
    check(fs.statSync(file).size <= 4*1024*1024, 'Definition larger than 4 MiB')
    return fs.readFileSync(file)
  }
  function add(kind, id, source, fingerprint, v, real, status='present') {
    const key = kind+'/'+source+'/'+id
    if(real && physical.has(real)) {
      const entry = physical.get(real)
      if(entry.key!==key && !entry.refs.includes(key)) entry.refs.push(key)
      return
    }
    check(!catalog.has(key),'Duplicate entry '+key)
    const row = {key, kind, id, source, status, version:version(v), digest:hash(fingerprint), refs:[]}
    if(real) physical.set(real,row)
    catalog.set(key,row)
  }
  function definitions(dir, label, kind, projected=[]) {
    for(const id of list(dir)) {
      if(id.startsWith('.') || id.includes('冲突文件') || (kind==='agent' && !id.endsWith('.toml'))) continue
      const file = path.join(dir,id,kind==='skill'?'SKILL.md':'')
      const bytes = read(file)
      if(!bytes) continue
      const v = bytes.toString().slice(0,1500).match(/^\s*version\s*[:=]\s*["']?([a-zA-Z0-9.+_-]+)/m)?.[1]
      let fingerprint=bytes
      // A projected package's identity includes the referenced material,
      // not just SKILL.md. Never traverse unlisted directories.
      const entry=projected.find(row=>row?.skillId===id)
      if(entry){
        check(Array.isArray(entry.files)&&entry.files.length<=128,'Invalid Skill index')
        const digest=createHash('sha256').update(bytes)
        let size=0
        for(const ref of entry.files){
          if(ref.path==='SKILL.md')continue
          check(typeof ref.path==='string'&&ref.path.length<=320&&ref.path.split('/').every(clean),'Invalid Skill reference')
          const target=path.join(dir,id,ref.path)
          check(inside(path.join(dir,id),target),'Invalid Skill reference')
          // A workspace may share an entry via a registered bridge, but a
          // projection must not redirect a child reference into another tree.
          let member=path.join(dir,id)
          for(const part of ref.path.split('/')){
            member=path.join(member,part)
            const info=fs.lstatSync(member,{throwIfNoEntry:false})
            check(!info||info.isDirectory()||(member===target&&info.isFile()&&info.nlink===1),'Invalid Skill reference')
          }
          const contents=read(target)
          if(!contents)issues.add('Missing or unavailable skill reference')
          size+=contents?.length??0
          check(size<=8*1024*1024,'Skill dependency size exceeded')
          digest.update(JSON.stringify([ref.path,contents?hash(contents):null]))
        }
        fingerprint=digest.digest()
      }
      add(kind,id,label,fingerprint,v,fs.realpathSync.native(file))
    }
  }
  function plugin(dir,label) {
    const file = ['.codex-plugin/plugin.json','plugin.json'].map(n=>path.join(dir,n)).find(p=>readable(p,'isFile'))
    if(!file) return
    const bytes = read(file), doc = json(bytes)
    if(!clean(doc.name)) return
    const digest = createHash('sha256').update(bytes)
    for(const item of ['hooks/hooks.json','.mcp.json','mcp.json','pack.json','skill-index.json']) {
      const content = read(path.join(dir,item))
      if(content) digest.update(item).update(content)
    }
    add('plugin',doc.name,label,digest.digest(),doc.version,fs.realpathSync.native(file))
    const projection=read(path.join(dir,'skill-index.json'))
    const records=projection?json(projection).skills:[]
    check(Array.isArray(records)&&records.length<=128,'Invalid Skill index')
    definitions(path.join(dir,'skills'),label+'/skills','skill',records)
  }
  function workspace(dir,label) {
    for(const sub of ['.agents/skills','.codex/skills']) definitions(path.join(dir,sub),label+'/'+sub,'skill')
    definitions(path.join(dir,'.codex/agents'),label+'/.codex/agents','agent')
    for(const id of list(path.join(dir,'plugins'))) plugin(path.join(dir,'plugins',id),label+'/plugins/'+id)
  }
  for(const [i,dir] of workspaces.entries()) {
    const label = 'workspace-'+i+'/'+path.basename(dir)
    workspace(dir,label)
    const toolList = path.join(dir,'.codex/tools')
    if(list(toolList).some(n=>n.startsWith('tools.manifest_'))) issues.add('Additional manifests ignored; primary tools.manifest.json only')
    const manifest = read(path.join(toolList,'tools.manifest.json'))
    if(manifest) for(const item of json(manifest).tools) {
      if(!clean(item.id)) continue
      const state = tools && item.dir?.split('/').every(clean)
        ? readable(path.join(tools,item.dir),'isDirectory')?'directory':'missing' : 'declared'
      add('tool',item.id,label,JSON.stringify(item),item.pinned?.version,null,state)
    }
    const registry = read(path.join(dir,'.codex/registries/DEV_PROJECTS_MANIFEST.md'))
    const ids = new Set()
    for(const line of registry?.toString().split(/\r?\n/)||[]) {
      const cells = line.split('|').slice(1,-1).map(x=>x.trim().replaceAll('\x60',''))
      const [id,type,loc] = cells
      if(!/^[A-Z0-9]+-[A-Z0-9-]+$/.test(id)||ids.has(id)||!loc||loc.startsWith('~~'))continue
      if(cells.length<9 && !(type==='sync_prototype' && /^(Active|Review|Planned)/.test(cells[4])))continue
      ids.add(id)
      let p
      if(dev && loc.startsWith('$'+'{DEV_ROOT}/') && loc.slice(12).split('/').every(clean))p = path.join(dev,loc.slice(12))
      else if(loc.startsWith('开发/') || loc.startsWith('../')) {
        const candidate = path.resolve(dir,loc)
        if(workspaces.some(d=>inside(d,candidate) && path.relative(d,candidate).startsWith('开发'+path.sep)))p=candidate
      }
      const state = !p?'declared':readable(p,'isDirectory')?'directory':'missing'
      add('project',id,label,loc,null,null,state)
      if(state==='directory')workspace(p,label+'/projects/'+id)
    }
  }
  if(host) {
    definitions(path.join(host,'skills'),'codex/skills','skill')
    definitions(path.join(host,'skills/.system'),'codex/system','skill')
    definitions(path.join(host,'agents'),'codex/agents','agent')
    const userSkills=path.join(os.homedir(),'.agents/skills')
    if(!process.env.CODEX_HOME && fs.existsSync(userSkills) && !fs.lstatSync(userSkills).isSymbolicLink()){
      allowed.push(userSkills)
      definitions(userSkills,'personal/skills','skill')
    }
    const cache = path.join(host,'plugins/cache')
    for(const m of list(cache))for(const n of list(path.join(cache,m)))for(const v of list(path.join(cache,m,n)))
      plugin(path.join(cache,m,n,v),'cache/'+m+'/'+n+'/'+v)
  }
  const rows = [...catalog.values()].sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0)
  return {scope:hash(JSON.stringify([workspaces,dev,tools,host])),rows,warnings:[...issues].sort()}
}
