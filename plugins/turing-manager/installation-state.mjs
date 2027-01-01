import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID,createHash} from 'node:crypto'
import {privateHome,readRegistry} from './project-policy.mjs'
import {fold} from './installed.mjs'
import {check,fields,object,stat,digest,hex,folder,checkedFile,save,safePath} from './tool-store.mjs'
import {builtins} from './tool-recipes.mjs'
import {treeHash} from './portable.mjs'
import {crayon,verifyCrayon,toolPath} from './crayon-source.mjs'

const {join}=path
const inside=(root,dir)=>{
  const part=path.relative(root,dir)
  return !path.isAbsolute(part)&&part!=='..'&&!part.startsWith('..'+path.sep)
}
const overlap=(a,b)=>inside(a,b)||inside(b,a)
const problem='INSTALL_ROOT'
const forbidden=/(?:^|[\\/])(?:BaiduSync(?:disk)?|OneDrive(?: - [^\\/]*)?|Dropbox|Google Drive|iCloudDrive|Program Files(?: \(x86\))?)(?:[\\/]|$)/i
export function toolRoot(){
  const home=os.homedir(),cfg=join(home,'.turing')
  if(stat(cfg))folder(cfg)
  check(!stat(join(cfg,'root-move.lock')),'INSTALL_BUSY')
  const bindings=checkedFile(join(cfg,'bindings.json'))??{}
  const dir=folder(toolPath(process.env.TOOLS_ROOT||bindings.TOOLS_ROOT))
  const dev=folder(process.env.DEV_ROOT||bindings.DEV_ROOT)
  const excluded=[os.tmpdir(),process.cwd(),process.env.OneDrive,process.env.OneDriveCommercial,
    process.env.OneDriveConsumer,process.env.ProgramFiles,process.env['ProgramFiles(x86)'],
    ...['Desktop','Documents','Downloads','.turing'].map(d=>join(home,d))].filter(Boolean)
  for(const target of [dir,dev]){
    check(!forbidden.test(target)&&!inside(target,home)&&!excluded.some(base=>inside(base,target)),problem)
  }
  const roots=readRegistry()?.protectedRoots??[]
  check(!overlap(dir,dev)&&!overlap(dir,privateHome())&&!overlap(dir,process.env.CODEX_HOME||join(home,'.codex'))&&
    !roots.some(root=>overlap(dir,root)),problem)
  return dir
}
const invalid=ok=>check(ok,'INSTALL_RECEIPT')
export const receiptPath=()=>join(privateHome(),'tool-receipts.json')
export const toolKey=({id,version})=>digest([id,version])
export function receipts(){
  const data=checkedFile(receiptPath())??{schema:1,revision:0,tools:{},links:{},history:{}}
  invalid(data.schema===1&&Number.isSafeInteger(data.revision)&&data.revision>=0&&object(data.tools)&&object(data.links)&&object(data.history))
  for(const [key,value] of Object.entries(data.tools)){
    invalid(fields(value,['id','version','owned','tree','entry','sha256','sourceHash'])&&toolKey(value)===key&&
      typeof value.id==='string'&&/^[a-z][a-z0-9-]{0,47}$/.test(value.id)&&safePath(value.id)&&
      typeof value.version==='string'&&/^\d+(?:\.\d+){1,3}(?:-[\da-zA-Z]+)?$/.test(value.version)&&
      hex(value.tree)&&typeof value.owned==='boolean'&&hex(value.sha256)&&hex(value.sourceHash)&&safePath(value.entry))
  }
  for(const [id,keys] of Object.entries(data.links)){
    invalid(hex(id)&&Array.isArray(keys)&&keys.every(k=>hex(k)&&Object.hasOwn(data.tools,k)))
  }
  for(const [id,last] of Object.entries(data.history)){
    invalid(hex(id)&&['install','detach'].includes(last?.action)&&[last.before,last.added].every(
      list=>Array.isArray(list)&&list.every(k=>hex(k)&&Object.hasOwn(data.tools,k))))
  }
  return data
}
export const owners=(data,key)=>Object.values(data.links).filter(ids=>ids.includes(key)).length
export const relativeTool=(id,version)=>id===crayon.id&&version===crayon.version?[id]:builtins.has(id)?[id,version]:['restart-tools',id,version]
export function target(root,rec,create=false){
  const parts=relativeTool(rec.id,rec.version)
  let dir=folder(root)
  for(const [index,part] of parts.entries()){
    check(safePath(part)&&!part.includes('/'),problem)
    dir=join(dir,part)
    if(!stat(dir)&&create&&index<parts.length-1)fs.mkdirSync(dir,{mode:0o700})
    if(stat(dir))folder(dir)
  }
  return dir
}
export function inspectTool(base,record,pin,prior){
  const dir=target(base,record)
  if(prior)check(prior.sha256===pin.sha256&&prior.sourceHash===digest(record.source)&&prior.entry===pin.entry,'INSTALL_CONFLICT')
  if(!stat(dir)){
    check(!prior,'INSTALL_MISSING')
    return {state:'missing',action:'download',detail:'下载并核对文件摘要，验证入口后登记。'}
  }
  if(record.id===crayon.id)verifyCrayon(dir)
  const tree=treeHash(dir,pin.entry)
  if(prior){
    check(prior.tree===tree,'INSTALL_CONFLICT')
    return {tree,state:prior.owned?'managed':'external',action:'reuse',detail:prior.owned?'复用已核对的版本。':'复用已核对的自有安装，保留原归属。'}
  }
  // For a pre-existing archive compare the complete unpacked file tree against
  // the verified release in staging, never run or replace the existing tool.
  if(record.id===crayon.id)return {tree,state:'external',action:'reuse',detail:'固定版本与完整文件树一致。保留自有安装，只添加项目引用。'}
  if(pin.format==='zip')return {tree,state:'external',action:'compare',detail:'发现自有安装。下载已锁定版本比对内容，一致才复用，不覆盖。'}
  check(createHash('sha256').update(fs.readFileSync(join(dir,pin.entry))).digest('hex')===pin.sha256,'INSTALL_CONFLICT')
  return {tree,state:'external',action:'reuse',detail:'自有安装的入口文件摘要一致。仅添加引用。'}
}
export function verifyTool(base,rec){
  if(rec.id===crayon.id)verifyCrayon(target(base,rec))
  check(treeHash(target(base,rec),rec.entry)===rec.tree,'INSTALL_CONFLICT')
}
// Moving managed leftovers out of the active slot is reversible. No archive or
// user-supplied path can select a deletion target.
export function quarantine(base,rec,changes){
  check(rec.owned===true,'INSTALL_CONFLICT')
  verifyTool(base,rec)
  const source=target(base,rec),retired=join(folder(base),'.restart-retired-'+randomUUID())
  fs.renameSync(source,retired)
  changes.push({source,retired,rec})
}
export function restoreChanges(base,changes){
  for(const {source,retired,rec} of changes.reverse()){
    if(retired){
      check(!stat(source)&&treeHash(retired,rec.entry)===rec.tree,'INSTALL_RECOVERY')
      fs.renameSync(retired,source)
    }else quarantine(base,rec,[])
  }
}
export function updateReceipts(before,after){
  check(digest(receipts())===digest(before),'INSTALL_STALE')
  save(receiptPath(),after)
  check(digest(receipts())===digest(after),'INSTALL_RECEIPT')
}
