import {tempStatus,checkTempSetting,separateTemp} from './temp-root.mjs'
import {moveRoots,validRoots} from './root-migration.mjs'
import {readRegistry} from './project-policy.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {canonical, check, hash, inside} from './scan.mjs'

const keys=['DEV_ROOT','TOOLS_ROOT']
const ttl=15*60000
const synced=/(^|[\\/])(BaiduSync(disk)?|OneDrive( - [^\\/]*)?|Dropbox|Google Drive|iCloudDrive)([\\/]|$)/i
function validate(value,newLeaf=false) {
  check(typeof value==='string' && (process.platform!=='win32'||/^[a-z]:[\\/]/i.test(value)), 'Absolute local directory required')
  const dir=newLeaf ? value : canonical(value)
  const home=os.homedir()
  const excluded=[os.tmpdir(),process.cwd(),process.env.OneDrive,process.env.OneDriveCommercial,
    process.env.OneDriveConsumer,process.env.ProgramFiles,process.env['ProgramFiles(x86)'],
    ...['Desktop','Documents','Downloads','.turing'].map(d=>path.join(home,d))]
  check(!/^[\\/]{2}/.test(dir) && !synced.test(dir) && !synced.test(path.resolve(value)) &&
    !/(^|[\\/])Program Files( \(x86\))?([\\/]|$)/i.test(dir) && !inside(dir,home) &&
    !excluded.some(base=>base && inside(base,dir)), 'Disallowed machine root')
  return dir
}
function stat(file) {
  return fs.lstatSync(file,{throwIfNoEntry:false})
}
function snapshot(file) {
  const dir=stat(path.dirname(file))
  check(!dir||dir.isDirectory(),'Unsafe settings directory')
  const meta=stat(file)
  if(!meta)return null
  check(meta.isFile() && meta.nlink===1,'Unsafe bindings file')
  return fs.readFileSync(file,'utf8')
}
function load() {
  const file=path.join(os.homedir(),'.turing','bindings.json')
  check(path.isAbsolute(file) && !synced.test(file) && !/^[\\/]{2}/.test(file) &&
    stat(os.homedir())?.isDirectory(),'Local home required')
  const raw=snapshot(file)
  const data=raw===null?{}:JSON.parse(raw.replace(/^\uFEFF/,''))
  check(data && typeof data==='object' && !Array.isArray(data),'Invalid bindings')
  return {file,raw,data}
}
function separate(a,b) {
  if(a && b)check(!inside(a,b) && !inside(b,a),'DEV_ROOT and TOOLS_ROOT must be separate')
}
function describe(data) {
  return Object.fromEntries(keys.map(key=>{
    const stored=data[key]??null, env=process.env[key]
    check(stored===null||typeof stored==='string','Invalid '+key+' binding')
    const source=env?'environment':stored?'file':'unbound'
    const effective=env||stored||null
    return [key,{stored,source,effective,overridden:!!env && !!stored && env!==stored}]
  }))
}
// Both kinds of approved roots_apply share one atomic settings writer.
function applyBindings(file,raw,data) {
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700})
  check(snapshot(file)===raw,'Bindings changed, preview again')
  const lock=file+'.lock', tmp=file+'.'+randomUUID()
  fs.writeFileSync(lock,'',{flag:'wx',mode:0o600})
  try {
    const text=JSON.stringify(data,null,2)+'\n'
    fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600,flush:true})
    check(snapshot(file)===raw,'Bindings changed, preview again')
    fs.renameSync(tmp,file)
    check(snapshot(file)===text,'Bindings verification failed')
  } finally {
    fs.rmSync(tmp,{force:true})
    fs.unlinkSync(lock)
  }
}
export function tempBindings(op,options){
  const apply=op==='temp_apply'
  const {file,raw,data}=load(),before=tempStatus(data)
  if(op==='temp_status'){
    check(Object.keys(options).length===0,'TEMP_INPUT')
    return before
  }
  const key='TURING_TEMP_ROOT'
  check((apply||op==='temp_preview')&&Object.hasOwn(options,key)&&Object.keys(options).every(k=>
    k===key||(apply&&['confirm','previewId'].includes(k))),'TEMP_INPUT')
  const updated={...data}
  if(options[key]===null)delete updated[key]
  else updated[key]=checkTempSetting(options[key],data)
  const after=tempStatus(updated)
  check(after.valid,'TEMP_UNSAFE')
  const changed=updated[key]!==data[key]
  const now=Date.now()
  if(apply)check(options.confirm===true&&typeof options.previewId==='string','TEMP_INPUT')
  const issued=apply?Number(options.previewId.split('.')[0]):now
  const previewId=issued+'.'+hash(JSON.stringify(['temp',file,raw,options[key],before,after,issued]))
  if(!apply)return {before,after,changed,previewId,expires:new Date(issued+ttl).toISOString()}
  check(now>=issued&&issued+ttl>now&&options.previewId===previewId,'TEMP_STALE')
  check(!stat(path.join(path.dirname(file),'root-move.lock')),'TEMP_STALE')
  if(changed)applyBindings(file,raw,updated)
  return {result:changed?'saved':'unchanged',after}
}

export function roots(op,options) {
  if(op.startsWith('roots_move_'))return moveRoots(op,options,{load,describe,validate,separate,applyBindings,separateTemp})
  const apply=op==='roots_apply'
  const allowed=op==='roots_status'?[]:apply?[...keys,'previewId','confirm']:keys
  check(Object.keys(options).every(k=>allowed.includes(k)),'Unexpected binding parameter')
  const {file,raw,data}=load()
  const before=describe(data)
  before.valid=validRoots(before,validate,separate)
  if(op==='roots_status')return before
  const patch={}
  for(const key of keys)if(Object.hasOwn(options,key))patch[key]=validate(options[key])
  check(Object.keys(patch).length,'Specify DEV_ROOT or TOOLS_ROOT')
  for(const [k,next] of Object.entries(patch)){
    separateTemp(next,data)
    const prior=data[k]
    if(prior && path.relative(prior,next)!==''){
      const state=readRegistry()
      check(path.isAbsolute(prior) && !/^[\\/]{2}/.test(prior) &&
        !state?.projects.some(p=>p.roots.some(r=>inside(prior,r)||inside(r,prior))) &&
        stat(prior)?.isDirectory() &&
        path.relative(fs.realpathSync.native(prior),prior)==='' && !fs.readdirSync(prior).length,
        'Existing root requires roots_move_preview')
    }
  }
  const updated={...data,...patch}
  const after=describe(updated)
  after.valid=validRoots(after,validate,separate)
  separate(updated.DEV_ROOT,updated.TOOLS_ROOT)
  separate(after.DEV_ROOT.effective,after.TOOLS_ROOT.effective)
  const now=Date.now()
  if(apply)check(options.confirm===true && typeof options.previewId==='string','Exact preview confirmation required')
  const issued=apply?Number(options.previewId.split('.')[0]):now
  check(issued<=now && issued+ttl>now,'Expired preview')
  const previewId=issued+'.'+hash(JSON.stringify([file,raw,patch,after,issued]))
  const changed=keys.some(k=>updated[k]!==data[k])
  if(!apply)return {before,after,changed,previewId,expires:new Date(issued+ttl).toISOString()}
  check(options.previewId===previewId,'Bindings or environment changed, preview again')
  if(changed)applyBindings(file,raw,updated)
  return {result:changed?'saved':'unchanged',after}
}

export function resolveScope(options) {
  const scope={...options}
  for(const [key,flag,field] of [['DEV_ROOT','useDevRoot','devRoot'],['TOOLS_ROOT','useToolsRoot','toolsRoot']]) {
    check(options[flag]===undefined||typeof options[flag]==='boolean','Expected boolean '+flag)
    if(!options[flag])continue
    check(options[field]===undefined,'Choose either '+field+' or '+flag)
    const value=process.env[key]||load().data[key]
    check(value,'Missing '+key+' binding')
    scope[field]=validate(value)
  }
  if(options.useDevRoot || options.useToolsRoot)separate(scope.devRoot,scope.toolsRoot)
  return scope
}
