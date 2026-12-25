import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import {runtime,sync} from './market.mjs'

const assert=(ok,code='INPUT')=>{if(!ok)throw Error(code)}
const only=(o,keys)=>assert(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k)))
const here=()=>{const t=runtime('sync');assert(t&&!t.managed,'SYNC');return t.file}
const names=['DEV_ROOT','TOOLS_ROOT']
const message=e=>/^(?:[A-Z_]{2,64})$/.test(e?.message)?e.message:'FAILED'

// Large previews and moves must not inherit an HTTP timeout. Only a foreground
// preview keeps a result in memory. The actual transfer owns its on-disk journal.
function start(file,op,data){
 const preview=op==='roots_move_preview'
 const child=spawn(process.execPath,[file,op],{shell:false,windowsHide:true,cwd:os.homedir(),detached:!preview,
  stdio:['pipe',preview?'pipe':'ignore',preview?'pipe':'ignore']})
 const done=new Promise((resolve,reject)=>{
  let out='',err=''
  child.stdout?.setEncoding('utf8').on('data',chunk=>{
   out+=chunk
   if(out.length>8_000_000){child.kill();reject(Error('PRIVATE_SIZE'))}
  })
  child.stderr?.setEncoding('utf8').on('data',chunk=>{if(err.length<8192)err+=chunk})
  child.once('error',()=>reject(Error('FAILED')))
  child.stdin.on('error',()=>{})
  child.once('close',code=>{
   try{
    if(code!==0){
     const key=JSON.parse(err).error?.match(/^[A-Z_]+/)?.[0]
     return reject(Error(key||'FAILED'))
    }
    resolve(preview?JSON.parse(out):{})
   }catch{reject(Error('FAILED'))}
  })
  child.stdin.end(JSON.stringify(data))
  if(!preview)child.unref()
 })
 return {done,abort:()=>{if(preview)child.kill()}}
}
export function moveController({read=sync,resolve=here,launch=start,now=Date.now}={}){
 let pending,offer,result,notice
 const state=()=>read('roots_move_status',{})
 const clear=()=>{offer=result=notice=null}
 function transfer(op,data){
  clear()
  const run=launch(resolve(),op,data)
  pending=run
  run.done.then(()=>{if(pending===run)notice='finished'},()=>{if(pending===run)notice='failed'})
   .finally(()=>{if(pending===run)pending=null})
  return {started:true}
 }
 async function request(data){
  const op=data?.action
  if(op==='status'){
   only(data,['action'])
   const roots=await read('roots_status',{})
   const job=await state()
   return {roots,job,pending:pending?.scanning?'preview':pending?'apply':null,notice}
  }
  if(op==='preview'){
   only(data,['action','DEV_ROOT','TOOLS_ROOT'])
   assert(!pending,'BUSY')
   clear()
   const roots=await read('roots_status',{})
   const patch={}
   for(const k of names){
    const dest=data[k]
    assert(typeof dest==='string'&&dest.trim()===dest&&path.isAbsolute(dest)&&!/^[/\\]{2}|[\0-\x1f]/.test(dest))
    if(dest!==roots[k].effective)patch[k]=dest
   }
   assert(Object.keys(patch).length)
   const file=resolve(),run=launch(file,'roots_move_preview',patch)
   run.scanning=true;pending=run
   run.done.then(view=>{
    if(run!==pending)return
    const {previewId,expiresAt,...sanitized}=view
    assert(Array.isArray(view.blockers)&&Array.isArray(view.moves)&&Array.isArray(view.projects))
    const blocked=view.blockers.length>0
    if(!blocked)assert(typeof previewId==='string'&&Number.isSafeInteger(expiresAt)&&expiresAt>now(),'STALE')
    offer=blocked?null:{ticket:randomUUID(),file,patch,previewId,expiresAt}
    result={view:sanitized,ticket:offer?.ticket}
   }).catch(e=>{if(run===pending)result={error:message(e)}}).finally(()=>{if(run===pending)pending=null})
   return {started:true}
  }
  if(op==='poll'){
   only(data,['action'])
   if(pending?.scanning)return {waiting:true}
   assert(result,'STALE')
   return result
  }
  if(op==='discard'){
   only(data,['action'])
   if(pending?.scanning){pending.abort();pending=null}
   clear()
   return {discarded:true}
  }
  assert(data.confirm===true,'ACCESS')
  if(op==='apply'){
   only(data,['action','confirm','ticket'])
   const approval=offer
   clear()
   assert(!pending&&approval&&data.ticket===approval.ticket&&now()<approval.expiresAt&&approval.file===resolve(),'STALE')
   const {patch,previewId,expiresAt}=approval
   return transfer('roots_move_apply',{...patch,previewId,expiresAt,confirm:true})
  }
  assert(op==='cancel'||op==='resume')
  only(data,['action','confirm','id'])
  const job=await state()
  assert(typeof data.id==='string'&&data.id&&job.id===data.id,'STALE')
  if(op==='cancel'){
   assert(job.canCancel,'STALE')
   await read('roots_move_cancel',{id:job.id,confirm:true})
   return {requested:true}
  }
  assert(!pending&&job.canResume,'STALE')
  return transfer('roots_move_resume',{id:job.id,confirm:true})
 }
 return {request,expire(){if(pending?.scanning){pending.abort();pending=null}clear()}}
}
