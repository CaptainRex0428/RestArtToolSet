import {lstatSync,realpathSync} from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'

const keys=['TOOLS_ROOT','DEV_ROOT']
const fail=code=>{throw Error(code)}
const win=process.platform==='win32'

// Sync validates both roots together. Only diagnose individual missing
// directories here, never grant access when the pair failed validation.
function inspect({effective:p,source},temp=false){
 if(!p)return {reason:'unbound'}
 if(!['environment','file'].includes(source)&&!(temp&&source==='default')||typeof p!=='string'||!path.isAbsolute(p)||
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

// A separate preference. Changing it never starts the two-root migration.
export function tempController({read,launch,pick,now=Date.now}){
 let held,displayed
 const status=async()=>{
  const info=await read('temp_status',{})
  if(!info?.TURING_TEMP_ROOT||typeof info.valid!=='boolean')fail('TEMP_UNAVAILABLE')
  return info
 }
 const current=info=>{
  if(!info.valid||!info.exists)return
  const folder=inspect(info.TURING_TEMP_ROOT,true)
  if(folder.dir)return {folder,stamp:JSON.stringify([info,folder])}
 }
 const available=async()=>{
  const job=await read('roots_move_status',{})
  if(job.canResume||!['idle','completed','cancelled','failed'].includes(job.status))fail('MOVE_BUSY')
 }
 return async data=>{
  const op=data?.action
  const keys={status:[],open:['ticket'],pick:[],preview:['path'],apply:['ticket','confirm'],discard:['ticket']}
  if(!Object.hasOwn(keys,op)||Object.keys(data).some(k=>k!=='action'&&!keys[op].includes(k)))fail('TEMP_INPUT')
  if(op==='status'){
   held=displayed=null
   const info=await status()
   const checked=current(info)
   if(checked)displayed={ticket:randomUUID(),stamp:checked.stamp}
   return {...info,openTicket:displayed?.ticket??null,canPick:!!pick}
  }
  if(op==='pick'){
   if(!pick)fail('TEMP_PICK')
   const picked=await pick()
   if(picked===null)return {cancelled:true}
   if(typeof picked!=='string'||!path.isAbsolute(picked)||/^[/\\]{2}|[\x00-\x1f]/.test(picked))fail('TEMP_INPUT')
   return {path:picked}
  }
  if(op==='open'){
   if(!displayed||displayed.ticket!==data.ticket)fail('TEMP_STALE')
   const check=current(await status())
   if(!check||check.stamp!==displayed.stamp)fail('TEMP_STALE')
   try{if(await launch(check.folder.dir))return {requested:true}}catch{}
   fail('FOLDER_OPEN')
  }
  if(op==='preview'){
   held=null
   if(data.path!==null&&(typeof data.path!=='string'||!data.path||data.path.length>2048||!path.isAbsolute(data.path)||/^[/\\]{2}|[\x00-\x1f]/.test(data.path)))fail('TEMP_INPUT')
   await available()
   const patch={TURING_TEMP_ROOT:data.path}
   const {before,after,changed,previewId,expires}=await read('temp_preview',patch)
   if(!before?.TURING_TEMP_ROOT||!after?.TURING_TEMP_ROOT)fail('TEMP_UNAVAILABLE')
   if(!changed)return {before,after,changed:false}
   const until=Math.min(Date.parse(expires),now()+300000)
   if(typeof previewId!=='string'||!Number.isFinite(until)||until<=now())fail('TEMP_STALE')
   held={patch,previewId,until,ticket:randomUUID()}
   return {before,after,changed:true,ticket:held.ticket,until}
  }
  const proof=held
  if(!proof||proof.ticket!==data.ticket)fail('TEMP_STALE')
  held=null
  if(op==='discard')return {discarded:true}
  if(data.confirm!==true||now()>=proof.until)fail('TEMP_STALE')
  await available()
  displayed=null
  return read('temp_apply',{...proof.patch,previewId:proof.previewId,confirm:true})
 }
}
