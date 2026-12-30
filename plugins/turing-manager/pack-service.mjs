import {randomBytes} from 'node:crypto'
import {assigned,featurePackages} from './project-policy.mjs'
import {installPreview,installApply,bundlePreview,bundleApply} from './install.mjs'

export const packErrors=[
 'INSTALL_PARTIAL','INSTALL_INPUT','INSTALL_BLOCKED','INSTALL_SOURCE','INSTALL_STALE','INSTALL_BUSY','INSTALL_DOWNLOAD','INSTALL_VERIFY',
 'INSTALL_PACKAGE','INSTALL_RECOVERY','INSTALL_CONFLICT','INSTALL_MISSING','INSTALL_RECEIPT','INSTALL_ROOT',
 'CATALOG_STATE','CATALOG_INPUT','CATALOG_DUPLICATE','CATALOG_REVIEW','CATALOG_STALE','CATALOG_NOT_FOUND',
 'CATALOG_REFERENCED','CATALOG_MANUAL','CATALOG_NO_HISTORY','CATALOG_RESERVED','CATALOG_SIZE','PROJECT_NOT_AUTHORIZED',
 'PACK_UNAVAILABLE','PACK_VERSION_MISMATCH','PACK_STALE','PACK_CONFLICT'
]
const check=(ok,code='INPUT')=>{if(!ok)throw Error(code)}
const object=o=>o&&typeof o==='object'&&!Array.isArray(o)
const only=(o,keys)=>check(object(o)&&Object.keys(o).every(k=>keys.includes(k)))
export function installation(op,input){
 const apply=op==='install_apply'
 check(apply||op==='install_preview')
 only(input,['projectId','root','pluginId','mode','action',...(apply?['expiresAt','previewId','confirm']:[])])
 check(['projectId','root','pluginId'].every(k=>typeof input[k]==='string'&&input[k].trim().length)&&featurePackages.includes(input.pluginId))
 if(Object.hasOwn(input,'mode'))check(['light','standard','full'].includes(input.mode))
 if(Object.hasOwn(input,'action'))check(['install','detach','rollback'].includes(input.action))
 if(apply)check(input.confirm===true&&Number.isSafeInteger(input.expiresAt)&&typeof input.previewId==='string')
 return apply?installApply(input):installPreview(input)
}

// A browser ticket is unique to this page. Never accept a client-supplied root,
// companion preview token, or second set of fields at confirmation.
export function packService({sync,catalog,now=Date.now}){
 let held
 async function scope({projectId,index,revision},grant,op){
  const state=await sync('private_status',{})
  check(Number.isSafeInteger(revision)&&state.revision===revision,'STALE')
  const p=state.projects.find(p=>p.projectId===projectId)
  check(p?.linked&&Number.isSafeInteger(index)&&index>=0&&index<p.roots.length&&p.grants.includes(grant==='bundle'?'install':grant),'ACCESS')
  if(op)check(assigned(p,grant,op),'ACCESS')
  return {projectId,root:p.roots[index]}
 }
 const expire=()=>{held=null}
 async function request(data){
  check(object(data))
  if(data.op==='cancel'||data.op==='confirm'){
   const apply=data.op==='confirm'
   only(data,apply?['op','ticket','confirm']:['op','ticket'])
   check(held&&data.ticket===held.ticket,'STALE')
   const {source,grant,input,proof,until}=held
   expire()
   if(!apply)return {cancelled:true}
   check(data.confirm===true&&now()<until,'STALE')
   const mapped=await scope(source,grant,grant==='catalog'?'apply':undefined)
   check(mapped.root===input.root,'STALE')
   const body={...input,...proof,confirm:true}
   if(grant==='bundle')return bundleApply(body)
   return grant==='install'?installation('install_apply',body):catalog('apply',body)
  }
  only(data,['op','kind','projectId','index','revision','input'])
  const {kind,op,input,projectId,index,revision}=data
  const source={projectId,index,revision}
  if(op==='find'){
   check(kind==='sync')
   only(input,['query'])
   check(typeof input.query==='string'&&input.query.trim()&&input.query.length<=160)
   const mapped=await scope(source,'sync','skill_find')
   const result=await sync('skill_find',{...mapped,query:input.query,limit:8})
   check(result.projectId===projectId,'STALE')
   await scope(source,'sync','skill_find')
   return result
  }
  if(op==='status'){
   check(kind==='catalog')
   only(input,['query','offset'])
   const mapped=await scope(source,'catalog','status')
   const result=await catalog('status',{...mapped,...input,limit:8})
   check(result.projectId===projectId,'STALE')
   await scope(source,'catalog','status')
   return result
  }
  check(op==='preview'&&['catalog','install','bundle'].includes(kind))
  expire()
  if(kind==='bundle'){
   only(input,['mode'])
   check(['light','standard','full'].includes(input.mode))
  }else if(kind==='install')only(input,['pluginId','mode','action'])
  else{
   only(input,['action','record','id','pluginId','required','verified'])
   check(['collect','review','attach','detach','rollback'].includes(input.action))
   if(input.pluginId!==undefined)check(featurePackages.includes(input.pluginId))
  }
  const role=kind==='catalog'?'preview':undefined
  const mapped=await scope(source,kind,role)
  const body={...mapped,...input,...(kind==='bundle'?{revision}:{})}
  const result=kind==='bundle'?await bundlePreview(body):kind==='install'?await installation('install_preview',body):await catalog('preview',body)
  check(result.projectId===projectId,'STALE')
  await scope(source,kind,role)
  const {previewId,expiresAt,...view}=result
  const response={...view,root:mapped.root}
  if(view.status==='unchanged'||kind!=='catalog'&&!view.canApply)return response
  check(typeof previewId==='string'&&Number.isSafeInteger(expiresAt)&&expiresAt>now(),'STALE')
  const ticket=randomBytes(24).toString('hex'),until=Math.min(expiresAt,now()+300000)
  held={source,grant:kind,input:structuredClone(body),ticket,until,proof:{previewId,expiresAt}}
  return {...response,ticket,until}
 }
 return {request,expire}
}
