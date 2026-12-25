// Shared read-only policy. A checkout can narrow a device decision, never grant one.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {readRegistry,assigned,withinProject} from './project-policy.mjs'

const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const stat=f=>fs.lstatSync(f,{throwIfNoEntry:false,bigint:true})
const identity=s=>s&&[String(s.dev),String(s.ino),String(s.birthtimeNs)]
const same=(a,b)=>path.relative(a,b)===''
const check=ok=>{if(!ok)throw Error('PRIVATE_STRUCTURE_UNSAFE')}
export const canStructure=p=>!!p?.linked&&['distill','catalog'].some(k=>p.grants.includes(k)&&assigned(p,k,'apply'))

function inspect(s,p,root){
  check(path.isAbsolute(root)&&!/^[/\\]{2}/.test(root)&&path.parse(root).root!==root)
  let d=root
  for(;;){
    const st=stat(d)
    check(st?.isDirectory()&&!st.isSymbolicLink())
    if(d===path.dirname(d))break
    d=path.dirname(d)
  }
  check(same(fs.realpathSync.native(root),root)&&s.projects.filter(x=>x.linked&&x.roots.some(r=>same(root,r))).length===1)
  const dir=path.join(root,'.restart'),file=path.join(dir,'toolset.json')
  check(withinProject(root,p.projectId,file,s))
  const git=stat(path.join(root,'.git'))
  check(!git||git.isDirectory()||git.isFile())
  const binding=hash([root,identity(stat(root)),identity(git)])
  const parent=stat(dir)
  check(!parent||parent.isDirectory()&&!parent.isSymbolicLink()&&same(fs.realpathSync.native(dir),dir))
  const info=stat(file)
  if(!info)return {binding,file,etag:null,value:null}
  check(info.isFile()&&info.nlink===1n&&info.size<=4096n&&same(fs.realpathSync.native(file),file))
  const raw=fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')
  const data=JSON.parse(raw)
  check(data?.schema===1&&data.projectId===p.projectId&&typeof data.allowReorganize==='boolean'&&
    Object.keys(data).length===3&&(raw.match(/:/g)||[]).length===3)
  return {binding,file,etag:hash([identity(parent),identity(info),raw]),value:data.allowReorganize}
}

export function probeStructure(s,p){
  if(!canStructure(p))return {reason:'unauthorized'}
  try{
    check(p.roots.length>0&&p.roots.length<=32)
    const roots=p.roots.map(root=>inspect(s,p,root))
    const files=roots.filter(x=>x.value!==null)
    const binding=hash([p.projectId,p.sidebarId,roots.map(x=>x.binding)])
    const stamp=hash([binding,roots.map(x=>x.etag)])
    if(files.some(x=>x.value!==files[0].value))return {reason:'conflict',binding,stamp}
    return {binding,stamp,files,target:files[0]||roots[0],detected:files[0]?.value??null}
  }catch{return {reason:'unsafe'}}
}

export function structureStatus(s,p,probe=probeStructure(s,p)){
  const local=p?.structurePolicy
  const matched=!!probe.binding&&local?.binding===probe.binding
  const allowReorganize=matched&&local?.allowReorganize===true
  const portable=matched&&local?.portable===true
  const detected=probe.detected??null
  const reason=probe.reason||(local&&!matched?'rebind':!allowReorganize?'localOff':
    detected===false?'projectOff':portable&&detected===null?'missing':'enabled')
  const stamp=hash([s?.revision,p?.epoch,local,probe.stamp,reason])
  return {allowReorganize,portable,detected,reason,effective:reason==='enabled',stamp}
}

export function structurePolicy(root,projectId){
  try{
    const s=readRegistry()
    const p=s?.projects.find(p=>p.projectId===projectId&&p.linked&&path.isAbsolute(root)&&p.roots.some(r=>same(r,root)))
    if(p)return structureStatus(s,p)
  }catch{}
  return structureStatus(null,null,{reason:'unauthorized'})
}
