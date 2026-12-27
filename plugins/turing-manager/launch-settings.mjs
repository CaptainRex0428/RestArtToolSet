import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'

const modes=['keep','archive','delete']
const check=(ok,error='SOURCE')=>{if(!ok)throw Error(error)}
function settingsFile(create=false){
 let dir=os.homedir()
 check(path.isAbsolute(dir)&&!/^[/\\]{2}/.test(dir))
 for(const part of ['','.turing','toolset','manager']){
  dir=path.join(dir,part)
  let stat=fs.lstatSync(dir,{throwIfNoEntry:false})
  if(!stat&&create&&part){
   fs.mkdirSync(dir,{mode:0o700})
   stat=fs.lstatSync(dir)
  }
  if(stat)check(stat.isDirectory()&&!stat.isSymbolicLink()&&path.relative(dir,fs.realpathSync.native(dir))==='')
 }
 return path.join(dir,'launch.json')
}

export function readLaunchSettings(){
 try{
  const file=settingsFile(),stat=fs.lstatSync(file,{throwIfNoEntry:false})
  if(!stat)return {mode:'archive',revision:'default',valid:true}
  check(stat.isFile()&&stat.nlink===1&&stat.size<=1024)
  const data=JSON.parse(fs.readFileSync(file,'utf8'))
  check(data.schema===1&&modes.includes(data.mode)&&typeof data.revision==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(data.revision))
  check(data.deleteConfirmed===(data.mode==='delete')&&Object.keys(data).length===4)
  return {mode:data.mode,revision:data.revision,valid:true}
 }catch{return {mode:'keep',revision:'invalid',valid:false}}
}
export function launchPlan({mode,revision}){
 const before=readLaunchSettings()
 check(before.valid&&before.revision===revision,'STALE')
 check(modes.includes(mode)&&before.mode!==mode,'INPUT')
 return {action:'launch',before:before.mode,mode,revision}
}
// Browser approval is checked by the session controller. Never exchange this
// preference with another device or store it in a project or Codex database.
export function saveLaunch(plan){
 const file=settingsFile(true),lock=file+'.lock'
 const revision=randomUUID(),tmp=file+'.'+revision
 try{fs.writeFileSync(lock,'',{flag:'wx',mode:0o600})}catch{throw Error('BUSY')}
 try{
  check(JSON.stringify(launchPlan(plan))===JSON.stringify(plan),'STALE')
  const row={schema:1,mode:plan.mode,revision,deleteConfirmed:plan.mode==='delete'}
  fs.writeFileSync(tmp,JSON.stringify(row),{flag:'wx',mode:0o600,flush:true})
  try{fs.renameSync(tmp,file)}finally{fs.rmSync(tmp,{force:true})}
  return {saved:true}
 }finally{fs.unlinkSync(lock)}
}
