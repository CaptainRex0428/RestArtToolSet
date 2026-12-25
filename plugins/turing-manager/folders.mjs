import {lstatSync,realpathSync} from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'

const keys=['TOOLS_ROOT','DEV_ROOT']
const fail=code=>{throw Error(code)}
const win=process.platform==='win32'

// Sync validates both roots together. Only diagnose individual missing
// directories here, never grant access when the pair failed validation.
function inspect({effective:p,source}){
 if(!p)return {reason:'unbound'}
 if(!['environment','file'].includes(source)||typeof p!=='string'||!path.isAbsolute(p)||
    /^[\\/]{2}|[\0-\x1f]/.test(p)||win&&(!/^[a-z]:[\\/]/i.test(p)||/[<>:"|?*]/.test(p.slice(2))))return {reason:'invalid'}
 const dir=path.resolve(p),base=path.parse(dir).root
 if(dir===base)return {reason:'invalid'}
 try{
  let cursor=base,stat
  for(const part of dir.slice(base.length).split(path.sep)){
   cursor=path.join(cursor,part)
   stat=lstatSync(cursor,{bigint:true})
   if(!stat.isDirectory()||stat.isSymbolicLink()||path.relative(cursor,realpathSync.native(cursor)))return {reason:'invalid'}
  }
  return {dir,id:String(stat.dev)+'/'+stat.ino}
 }catch(e){return {reason:e.code==='ENOENT'?'missing':'invalid'}}
}
function snapshot({roots,job,pending}){
 const folders=keys.map(key=>inspect(roots[key]))
 const busy=pending||job.canResume||!['idle','completed','cancelled','failed'].includes(job.status)
 const problem=busy?'busy':folders.some(f=>f.reason)?'incomplete':roots.valid===true?null:'invalid'
 const revision=JSON.stringify([roots,job.id,job.status,folders])
 return {folders,problem,revision}
}
export function folderController(moves,launch){
 let view
 return async data=>{
  if(!['status','open'].includes(data?.action)){
   if(['apply','resume','preview'].includes(data?.action))view=null
   return moves.request(data)
  }
  if(data.action==='status'){
   view=null
   const status=await moves.request(data)
   const {folders,problem,revision}=snapshot(status)
   const tickets=keys.map(()=>problem?null:randomUUID())
   view={revision,tickets}
   return {...status,folders:Object.fromEntries(keys.map((key,i)=>[key,{ticket:tickets[i],reason:folders[i].reason||problem}]))}
  }
  const i=keys.indexOf(data.key)
  if(i<0||Object.keys(data).some(k=>!['action','key','ticket'].includes(k)))fail('INPUT')
  const held=view
  if(!held||!data.ticket||data.ticket!==held.tickets[i])fail('MOVE_STALE')
  const current=snapshot(await moves.request({action:'status'}))
  if(current.problem||held!==view||current.revision!==held.revision)fail('MOVE_STALE')
  try{
   if(await launch(current.folders[i].dir))return {requested:true}
  }catch{}
  fail('FOLDER_OPEN')
 }
}
