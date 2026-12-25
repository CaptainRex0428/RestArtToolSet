// Only disposable, project-scoped work belongs here. Durable records and
// rollback state live in a separate local directory outside every project.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {readRegistry} from './project-policy.mjs'

const safe=ok=>{if(!ok)throw Error('TEMP_UNSAFE')}
const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false})
const local=key=>path.join(os.homedir(),'.turing','toolset',key)
const synced=/(^|[\\/])(?:BaiduSync(?:disk)?|百度网盘(?:同步空间)?|OneDrive(?: - [^\\/]*)?|Dropbox|Google Drive|iCloudDrive|iCloud Drive|CloudStorage|Mobile Documents|\.git|\.svn|\.hg)(?:[\\/]|$)/i
const under=(root,file)=>{
  const rel=path.relative(root,file)
  return rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel)
}
const apart=(a,b)=>!b||(!under(a,b)&&!under(b,a))
const fallback=()=>local('temp')
function inspect(dir){
  safe(typeof dir==='string'&&dir.trim()===dir&&path.isAbsolute(dir)&&path.parse(dir).root!==dir&&
    !/^[\\/]{2}|[\x00-\x1f]|(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(dir)&&!synced.test(dir))
  if(process.platform==='win32')safe(/^[a-z]:[\\/]/i.test(dir)&&!/[:"<>|?*]|[. ](?:[\\/]|$)/.test(dir.slice(2)))
  const full=path.resolve(dir)
  let current=path.parse(full).root
  safe(current!==full&&!under(full,os.homedir()))
  const parts=full.slice(current.length).split(path.sep)
  for(const segment of ['',...parts]){
    current=path.join(current,segment)
    const info=stat(current)
    if(!info)break
    safe(info.isDirectory()&&!info.isSymbolicLink()&&path.relative(fs.realpathSync.native(current),current)==='')
    safe(!stat(path.join(current,'.git')))
    safe(!(stat(path.join(current,'HEAD'))&&stat(path.join(current,'objects'))&&stat(path.join(current,'refs'))))
  }
  return full
}
function settings(){
  const dir=path.join(os.homedir(),'.turing')
  const file=path.join(dir,'bindings.json')
  if(!stat(dir))return {}
  safe(stat(dir).isDirectory()&&path.relative(fs.realpathSync.native(dir),dir)==='')
  const info=stat(file)
  if(!info)return {}
  safe(info.isFile()&&info.nlink===1&&info.size<1024*1024)
  const data=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))
  safe(data&&typeof data==='object'&&!Array.isArray(data))
  return data
}
export function separateTemp(dir,data){
  for(const other of [data.TURING_TEMP_ROOT,process.env.TURING_TEMP_ROOT,fallback()])safe(apart(dir,other))
}
function checked(dir,root,data){
  const full=inspect(dir),env=process.env
  const registry=readRegistry()
  for(const other of [root,env.DEV_ROOT,env.TOOLS_ROOT,data.DEV_ROOT,data.TOOLS_ROOT,
    env.OneDrive,env.OneDriveConsumer,env.OneDriveCommercial,env.ProgramFiles,env.SystemRoot,
    env.CODEX_HOME||path.join(os.homedir(),'.codex'),env.TURING_KEEPER_HOME||local('keeper'),
    env.TURING_SYNC_HOME||local('sync'),env.TURING_MANAGER_HOME||local('manager'),
    env.TURING_CATALOG_HOME||local('catalog'),...(registry?.protectedRoots??[])])safe(apart(full,other))
  return full
}
export function assertLocalDirectory(home,root){
  const data=settings()
  const dir=checked(home,root,data)
  separateTemp(dir,data)
  return dir
}
export function tempStatus(data,root){
  const stored=data.TURING_TEMP_ROOT??null,env=process.env.TURING_TEMP_ROOT
  const effective=env||stored||fallback()
  const TURING_TEMP_ROOT={stored,source:env?'environment':stored?'file':'default',effective,overridden:!!env&&!!stored&&env!==stored}
  try{
    const dir=checked(effective,root,data)
    safe(apart(dir,process.env.TURING_DISTILL_HOME||local('distill')))
    return {TURING_TEMP_ROOT,valid:true,exists:!!stat(dir)}
  }catch{return {TURING_TEMP_ROOT,valid:false,exists:false}}
}
export function checkTempSetting(dir,data){
  const full=checked(dir,null,data)
  safe(apart(full,process.env.TURING_DISTILL_HOME||local('distill')))
  const present=!!stat(full)
  safe(present||!!stat(path.dirname(full))||full===fallback())
  return full
}
export function tempRoot(root,projectId){
  const data=settings(),result=tempStatus(data,root)
  safe(result.valid&&path.isAbsolute(root)&&typeof projectId==='string'&&projectId.length>0)
  const digest=createHash('sha256').update(JSON.stringify([projectId,root])).digest('hex')
  const dir=path.join(result.TURING_TEMP_ROOT.effective,'turing-distill',digest)
  checked(dir,root,data)
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  checked(dir,root,data)
  return dir
}

export function assertProposalHome(dir){
  inspect(dir)
  separateTemp(dir,settings())
  for(const root of readRegistry()?.protectedRoots??[])safe(apart(dir,root))
}
