import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {catalogPresentation} from './hub-taxonomy.mjs'

const check=(ok,code='FLOW_STORAGE')=>{if(!ok)throw Error(code)}
const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false})
const fields=(o,keys)=>check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k)))
const identifier=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(s)
function workflowLabels(category,tags){
 const label=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=32&&!/[\x00-\x1f<>\u202a-\u202e\u2066-\u2069]/.test(v)
 return label(category)&&Array.isArray(tags)&&tags.length<=12&&tags.every(label)&&new Set(tags).size===tags.length
}

// Revalidate the portable format without accepting n8n imports, extra fields or executable state.
export function validateArchive(text){
 check(typeof text==='string'&&text.length<=1600000)
 const data=JSON.parse(text)
 fields(data,['format','rows'])
 const {rows}=data
 check(data.format==='restart-workspace-1'&&Array.isArray(rows)&&rows.length<=100&&new Set(rows.map(r=>r.id)).size===rows.length)
 for(const row of rows){
  fields(row,['id','snapshots'])
  check(identifier(row.id)&&Array.isArray(row.snapshots)&&row.snapshots.length>0&&row.snapshots.length<=20)
  check(new Set(row.snapshots.map(s=>s.rev)).size===row.snapshots.length)
  for(const s of row.snapshots){
   fields(s,['rev','time','text'])
   check(identifier(s.rev)&&Number.isSafeInteger(s.time)&&s.time>=0&&s.time<=8640000000000000&&typeof s.text==='string'&&s.text.length<=24000)
   const layout=JSON.parse(s.text)
   fields(layout,['format','body','points','vertical','category','tags'])
   const {body,points,vertical,category,tags}=layout
   check(layout.format==='hub-layout-2'&&typeof body==='string'&&catalogPresentation('[hub:workflow]\n'+body)?.kind==='workflow')
   const flow=JSON.parse(body)
   check(flow.status==='reference'&&workflowLabels(category,tags)&&typeof vertical==='boolean'&&
    Array.isArray(points)&&points.length===flow.steps.length&&points.every(p=>Array.isArray(p)&&p.length===2&&
     p.every(n=>Number.isFinite(n)&&Math.abs(n)<=20000)))
   check(JSON.stringify(layout)===s.text)
  }
 }
 check(JSON.stringify(data)===text)
 return text
}

function location(create=false){
 let dir=os.homedir()
 check(path.isAbsolute(dir)&&!/^[/\\]{2}/.test(dir))
 for(let d=dir;path.dirname(d)!==d;d=path.dirname(d))
  check(!/^(?:BaiduSync.*|OneDrive.*|Dropbox|iCloud Drive|Google Drive)$/i.test(path.basename(d))&&!stat(path.join(d,'.git')))
 for(const name of ['','.turing','toolset','manager']){
  dir=path.join(dir,name)
  if(!stat(dir)&&create&&name)fs.mkdirSync(dir,{mode:0o700})
  const info=stat(dir)
  if(info)check(info.isDirectory()&&!info.isSymbolicLink()&&path.relative(dir,fs.realpathSync.native(dir))==='')
 }
 return path.join(dir,'workflows.json')
}
function snapshot(){
 const file=location(),before=stat(file)
 if(!before)return {text:null,revision:'empty'}
 check(before.isFile()&&!before.isSymbolicLink()&&before.nlink===1&&before.size<=4800000)
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
 try{
  const info=fs.fstatSync(fd)
  check(info.dev===before.dev&&info.ino===before.ino&&info.size===before.size&&info.nlink===1)
  const text=validateArchive(new TextDecoder('utf8',{fatal:true}).decode(fs.readFileSync(fd)))
  return {text,revision:createHash('sha256').update(text).digest('hex')}
 }finally{fs.closeSync(fd)}
}
export function workflowStore(data){
 try{
  if(data?.action==='read'){
   fields(data,['action'])
   return snapshot()
  }
  fields(data,['action','text','revision'])
  check(data.action==='save'&&typeof data.revision==='string')
  const text=validateArchive(data.text)
  const file=location(true),lock=file+'.lock',tmp=file+'.'+randomUUID()
  fs.writeFileSync(lock,'',{flag:'wx',mode:0o600})
  try{
   check(snapshot().revision===data.revision,'FLOW_CONFLICT')
   fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600,flush:true})
   try{
    check(snapshot().revision===data.revision,'FLOW_CONFLICT')
    fs.renameSync(tmp,file)
   }finally{fs.rmSync(tmp,{force:true})}
   const saved=snapshot()
   check(saved.text===text)
   return {revision:saved.revision}
  }finally{fs.unlinkSync(lock)}
 }catch(e){throw Error(e.message==='FLOW_CONFLICT'?'FLOW_CONFLICT':'FLOW_STORAGE')}
}
