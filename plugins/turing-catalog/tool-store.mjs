// Shared by Catalog and the standalone Manager. No dependency on a sibling cache.
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {privateHome,featurePackages,projectScope} from './project-policy.mjs'
import {builtins} from './tool-recipes.mjs'
import {fold,text} from './installed.mjs'

export const check=(ok,reason='CATALOG_INPUT')=>{if(!ok)throw Error(reason)}
export const object=v=>!!v && typeof v==='object' && !Array.isArray(v) && Object.getPrototypeOf(v)===Object.prototype
export const fields=(v,keys)=>object(v)&&Object.keys(v).every(k=>keys.includes(k))
export const digest=data=>createHash('sha256').update(JSON.stringify(data,(_,v)=>
  object(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v)).digest('hex')
export const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false})
export const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
const label=(s,n=160)=>typeof s==='string'&&s.length>0&&s.length<=n&&s===s.trim()&&
  !/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\\]|(?:\w+:\/\/|(?:secret|password|token|key)\s*[:=]|(?:gh[pousr]_|github_pat_|sk-|AKIA)[\w-]{8,})/i.test(s)
const idOK=s=>typeof s==='string'&&/^[a-z][a-z0-9-]{0,47}$/.test(s)&&safePart(s)
const safePart=s=>/^[a-zA-Z0-9_+.-]{1,128}$/.test(s)&&!s.endsWith('.')&&!/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s)
export const safePath=s=>typeof s==='string'&&s.length<=220&&s.split('/').every(safePart)
export function folder(value) {
  check(typeof value==='string'&&path.isAbsolute(value)&&!/^[/\\]{2}/.test(value)&&
    fold(value)===fold(path.resolve(value))&&path.parse(value).root!==value,'UNSAFE_DIRECTORY')
  for(let dir=value;;dir=path.dirname(dir)){
    check(stat(dir)?.isDirectory(),'UNSAFE_DIRECTORY')
    if(path.dirname(dir)===dir)break
  }
  check(fold(fs.realpathSync.native(value))===fold(value),'UNSAFE_DIRECTORY')
  return fold(value)
}
export function checkedFile(file,max=4_000_000){
  if(!stat(file))return
  try{return JSON.parse(text(file,max))}catch{throw Error('CATALOG_STATE')}
}
export function save(file,data){
  check(Buffer.byteLength(JSON.stringify(data))<4_000_000,'CATALOG_SIZE')
  folder(path.dirname(file))
  if(stat(file))checkedFile(file)
  const tmp=file+'.'+randomUUID()
  fs.writeFileSync(tmp,JSON.stringify(data)+'\n',{flag:'wx',mode:0o600,flush:true})
  try{fs.renameSync(tmp,file)}finally{if(stat(tmp)?.isFile())fs.unlinkSync(tmp)}
}
export function lock(file){
  folder(path.dirname(file))
  try{fs.writeFileSync(file,'',{flag:'wx',mode:0o600})}catch{throw Error('INSTALL_BUSY')}
  return ()=>fs.unlinkSync(file)
}
export function ticket(domain,data,args,apply){
  const now=Date.now(),ttl=900000
  const expiresAt=apply?args.expiresAt:now+ttl
  const previewId=digest([domain,data,expiresAt])
  if(apply)check(args.confirm===true&&hex(args.previewId)&&args.previewId===previewId&&
    Number.isSafeInteger(expiresAt)&&expiresAt>now&&expiresAt<=now+ttl,domain+'_STALE')
  return {previewId,expiresAt}
}
function publicSource(v){
  check(typeof v==='string'&&v.length<=400&&/^https:\/\/[A-Za-z0-9.-]+(?:\/[a-zA-Z0-9._/-]*)?$/.test(v))
  let url
  try{url=new URL(v)}catch{throw Error('CATALOG_INPUT')}
  check(!url.username&&!url.password&&!url.port&&url.hostname.includes('.')&&
    !/(?:^localhost$|\.local$|\.internal$|\.\d+$|\.lan$)/.test(url.hostname)&&
    !v.split('/').some(x=>x==='.'||x==='..'))
}
function pin(record,r){
  check(/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(record.source))
  check(fields(r,['platform','tag','asset','format','entry','sha256','bytes'])&&
    ['win32-x64','win32-arm64','darwin-x64','darwin-arm64','linux-x64','linux-arm64'].includes(r.platform)&&
    ['file','zip'].includes(r.format)&&safePath(r.entry)&&hex(r.sha256)&&
    typeof r.asset==='string'&&safePart(r.asset)&&typeof r.tag==='string'&&safePart(r.tag)&&
    new RegExp('(?:^|[^0-9.])'+record.version.replaceAll('.','[.]')+'$').test(r.tag)&&
    (r.bytes===undefined||Number.isSafeInteger(r.bytes)&&r.bytes>0&&r.bytes<=160_000_000))
  check(r.format==='zip'?r.asset.endsWith('.zip'):!r.asset.endsWith('.zip'))
}
export function validateRecord(record){
  check(fields(record,['id','kind','name','author','license','version','source','purpose','features','releases','manual'])&&
    idOK(record.id)&&['tool','mcp','plugin','skill','model','service','workflow'].includes(record.kind)&&
    label(record.name)&&label(record.author)&&label(record.license)&&label(record.purpose,450)&&label(record.version,64)&&
    Array.isArray(record.features)&&record.features.length>0&&record.features.length<=12&&record.features.every(v=>label(v)))
  publicSource(record.source)
  if(record.manual!==undefined)check(label(record.manual,350))
  if(record.releases!==undefined){
    check(record.kind==='tool'&&/^\d+(?:\.\d+){1,3}(?:-[a-zA-Z0-9]+)?$/.test(record.version)&&
      safePart(record.version)&&Array.isArray(record.releases)&&record.releases.length>0&&record.releases.length<=6&&
      new Set(record.releases.map(r=>r?.platform)).size===record.releases.length)
    for(const r of record.releases)pin(record,r)
  }
  // A user record cannot shadow a shipped identifier or its original source.
  const match=builtins.get(record.id)
  if(match)check(digest(record)===digest(match),'CATALOG_RESERVED')
  else check(![...builtins.values()].some(x=>x.source.toLowerCase().replace(/\/$/,'')===record.source.toLowerCase().replace(/\/$/,'')),'CATALOG_DUPLICATE')
  return record
}
export function validateBinding(b){
  check(fields(b,['pluginId','required'])&&featurePackages.includes(b.pluginId)&&typeof b.required==='boolean')
}
export function verifiedRow(row){
  check(fields(row,['record','bindings','reviewed'])&&Array.isArray(row.bindings)&&row.bindings.length<=featurePackages.length)
  const rec=validateRecord(row.record)
  check((row.reviewed===null&&!row.bindings.length)||row.reviewed===digest(rec),'CATALOG_STATE')
  row.bindings.forEach(validateBinding)
  check(row.bindings.every(x=>!x.required||rec.releases?.length)&&new Set(row.bindings.map(b=>b.pluginId)).size===row.bindings.length,'CATALOG_STATE')
  return row
}
export function catalogFile(root,projectId){
  return path.join(privateHome(),'catalog-'+digest([fold(root),projectId])+'.json')
}
export function catalogData(file){
  const data=checkedFile(file)??{schema:1,revision:0,items:[]}
  check(data.schema===1&&Number.isSafeInteger(data.revision)&&data.revision>=0,'CATALOG_STATE')
  for(const entries of [data.items,data.previous??[]]){
    check(Array.isArray(entries)&&entries.length<=256,'CATALOG_STATE')
    entries.forEach(verifiedRow)
    check(new Set(entries.map(x=>x.record.id)).size===entries.length,'CATALOG_STATE')
  }
  return data
}
// A revoked Catalog grant must never expose the user's local collection.
// Only approved bindings are visible; the accompanying notes stay private.
export function authorizedBindings(root,projectId,pluginId){
  try{projectScope(fold(root),projectId,'catalog',undefined,'status')}
  catch(e){if(['PROJECT_NOT_AUTHORIZED','PACKAGE_NOT_ASSIGNED'].includes(e.message))return [];throw e}
  return catalogData(catalogFile(root,projectId)).items.flatMap(({record,bindings,reviewed})=>{
    const b=bindings.find(x=>x.pluginId===pluginId)
    return b&&reviewed?[{record,required:b.required}]:[]
  })
}
