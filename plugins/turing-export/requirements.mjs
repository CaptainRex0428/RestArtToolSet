// Shared, read-only contract. No executable, URL or command comes from a declaration.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import child from 'node:child_process'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'

const versionPattern=/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/
const validVersion=v=>typeof v==='string' && versionPattern.test(v)
const name=v=>typeof v==='string' && /^[a-z][a-z0-9-]{0,47}$/.test(v)
const fields=(item,keys)=>item && typeof item==='object' && Object.keys(item).length===keys.length && keys.every(k=>Object.hasOwn(item,k))
const local=p=>typeof p==='string' && path.isAbsolute(p) && !/^[\\/]{2}/.test(p)
  && (process.platform!=='win32'||/^[a-z]:[\\/]/i.test(p))
const fold=p=>process.platform==='win32'?p.toLowerCase():p
const same=p=>fold(fs.realpathSync.native(p))===fold(path.normalize(p))
const manager='Manager → 工具检查 → 重新检测'
const invalid='REQUIREMENTS_INVALID: 无法核实插件清单。请刷新插件市场并检查安装版本。'
const requireThat=ok=>{if (!ok) throw Error(invalid)}
const label={node:'Node.js',git:'Git'}

export function validateManifest(doc,plugin,version) {
  const category=Object.hasOwn(doc??{},'category')
  if (category) requireThat(typeof doc.category==='string' && /^[\p{L}\p{N} ]{1,32}$/u.test(doc.category) && !!doc.category.trim())
  requireThat(fields(doc,['schema','plugin','version','requirements',...(category?['category']:[])]) && doc.schema===1 &&
    name(doc.plugin) && doc.plugin===plugin && validVersion(version) && doc.version===version &&
    Array.isArray(doc.requirements) && doc.requirements.length>0 && doc.requirements.length<=32)
  const ids=new Set()
  for (const item of doc.requirements) {
    requireThat(name(item?.id) && !ids.has(item.id) && Array.isArray(item.when) &&
      item.when.length>0 && item.when.length<=32 && new Set(item.when).size===item.when.length &&
      item.when.every(s=>typeof s==='string' && /^[a-z][a-z0-9_]{0,47}$/.test(s)))
    ids.add(item.id)
    if (item.kind==='runtime') {
      requireThat(fields(item,['kind','id','minVersion','when']) && Object.hasOwn(label,item.id) && validVersion(item.minVersion))
    } else {
      requireThat(item.kind==='file' && !Object.hasOwn(label,item.id) &&
        fields(item,['kind','id','path','version','sha256','when']) && validVersion(item.version) &&
        typeof item.sha256==='string' && /^[a-f0-9]{64}$/.test(item.sha256) &&
        typeof item.path==='string' && item.path.length<=240 && item.path.split('/').every(p=>
          /^[a-z0-9][a-z0-9_+.-]*$/i.test(p) && !p.endsWith('.') && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(p)))
    }
  }
  return doc
}

function json(file) {
  const info=fs.lstatSync(file)
  requireThat(info.isFile() && info.nlink===1 && info.size<=65536 && same(file))
  return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))
}
function manifest(plugin,version) {
  try {
    return validateManifest(json(fileURLToPath(new URL('./requirements.json',import.meta.url))),plugin,version)
  } catch { throw Error(invalid) }
}
export function compareVersion(value,min) {
  if (!validVersion(value)||!validVersion(min)) return 'unknown'
  const actual=value.split('.').map(Number)
  const delta=min.split('.').map((n,i)=>actual[i]-Number(n)).find(n=>n!==0)
  return delta<0?'outdated':'ready'
}
function probeGit() {
  const cwd=fold(path.resolve(process.cwd()))
  const binary=process.platform==='win32'?'git.exe':'git'
  for(const dir of (process.env.PATH||'').split(path.delimiter)) {
    if (!local(dir) || fold(path.resolve(dir))===cwd) continue
    const file=path.join(dir,binary)
    try {
      const meta=fs.statSync(file)
      if (!meta.isFile() || fold(fs.realpathSync.native(dir))===cwd) continue
      fs.accessSync(file,fs.constants.X_OK)
    } catch(e) {
      if (e.code==='ENOENT'||e.code==='ENOTDIR') continue
      return {status:'unknown'}
    }
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))
    const result=child.spawnSync(file,['--version'],{env,encoding:'utf8',shell:false,windowsHide:true,timeout:4000,maxBuffer:4096})
    if (result.error || result.status!==0) return {status:'unknown'}
    const actual=/^git version (\d+\.\d+\.\d+)(?:\.windows\.\d+| \(Apple Git-\d+\))?$/.exec(result.stdout.trim())?.[1]
    return {file,actual}
  }
  return {status:'missing'}
}
function fileStatus(item) {
  try {
    let root=process.env.TOOLS_ROOT
    if (!root) {
      const file=path.join(os.homedir(),'.turing','bindings.json')
      if (!fs.lstatSync(file,{throwIfNoEntry:false})) return 'unbound'
      root=json(file).TOOLS_ROOT
    }
    if (!root) return 'unbound'
    if (!local(root) || path.resolve(root)===path.parse(root).root || !same(root)) return 'unknown'
    let file=root
    for (const part of item.path.split('/')) {
      file=path.join(file,part)
      const info=fs.lstatSync(file,{throwIfNoEntry:false})
      if (!info) return 'missing'
      if (info.isSymbolicLink()) return 'unknown'
    }
    const info=fs.lstatSync(file)
    if (!info.isFile() || info.nlink!==1 || !same(file)) return 'unknown'
    const fd=fs.openSync(file,'r')
    try {
      const hash=createHash('sha256')
      const chunk=Buffer.alloc(65536)
      let n
      while ((n=fs.readSync(fd,chunk))>0) hash.update(chunk.subarray(0,n))
      const after=fs.fstatSync(fd)
      if (info.ino!==after.ino || info.size!==after.size || info.mtimeMs!==after.mtimeMs) return 'unknown'
      return hash.digest('hex')===item.sha256?'ready':'mismatch'
    } finally {fs.closeSync(fd)}
  } catch { return 'unknown' }
}
function inspect(item) {
  const probe=item.kind==='file'?{status:fileStatus(item)}:item.id==='node'?{actual:process.versions.node}:probeGit()
  const status=probe.status||compareVersion(probe.actual,item.minVersion)
  const result={...item,status,actual:probe.actual??null}
  if (status!=='ready') {
    const advice={
      missing:'未找到。请先核对安装位置和可用路径。',
      outdated:'版本过低。请切换到满足要求的版本并重新启动 Codex。',
      unknown:'无法确认。请核对路径、权限和版本输出。',
      unbound:'尚未设置 TOOLS_ROOT。请先设置工具目录。',
      mismatch:'文件指纹不符。请核对版本和来源。'
    }
    const tool=item.kind==='runtime'?label[item.id]+' ≥ '+item.minVersion:item.id+' '+item.version
    result.message='REQUIREMENT_'+item.id.toUpperCase()+'_'+status.toUpperCase()+': '+tool+' '+advice[status]+' '+manager
  }
  return {result,file:probe.file}
}
export function inspectManifest(doc,plugin,version) {
  const items=validateManifest(doc,plugin,version).requirements.map(item=>inspect(item).result)
  return {plugin,version,ready:items.every(x=>x.status==='ready'),items}
}
export function requirementsStatus(plugin,version) {
  return inspectManifest(manifest(plugin,version),plugin,version)
}

export function preflight(plugin,version,op) {
  const doc=manifest(plugin,version)
  const gitNeeded=['git_probe','git_init','git_refresh','git_run'].includes(op)
  requireThat(doc.requirements.some(x=>x.id==='node' && x.kind==='runtime' && x.when.includes('startup') && compareVersion(x.minVersion,'22.13.0')==='ready'))
  if (gitNeeded) requireThat(doc.requirements.some(x=>x.id==='git' && x.kind==='runtime' && x.when.includes(op) && compareVersion(x.minVersion,'2.29.0')==='ready'))
  let git
  for (const item of doc.requirements) {
    if (!item.when.includes('startup') && !item.when.includes(op)) continue
    const {result,file}=inspect(item)
    if (result.status!=='ready') throw Error(result.message)
    if (item.id==='git') git=file
  }
  return git
}
