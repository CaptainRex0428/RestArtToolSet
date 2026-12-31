// Machine-local metadata only. No path expansion, process launches, downloads,
// cloud adapter or project directory writes belong in this module.
import {randomUUID} from 'node:crypto'
import {readRegistry,assigned} from './project-policy.mjs'
import {withRegistryLock,saveScope} from './private-settings.mjs'
import {canonical,hash} from './scan.mjs'

export const assetKinds=['tool','project','skill','agent','solution','hook','data','plugin','mcp','template','script']
export const assetFields=['id','kind','name','path','source','version','install','verify']
const valid=(v,e='ASSET_INVALID_INPUT')=>{if(!v)throw Error(e)}
const object=o=>o && typeof o==='object' && !Array.isArray(o)
const fields=(o,keys)=>valid(object(o) && Object.keys(o).every(k=>keys.includes(k)))
const fold=s=>s.normalize('NFKC').toLowerCase()
const sensitive=/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]|(?:passw(?:or)?d|secret|credential|auth(?:orization)?|token|cookie|api[-_ ]?key|access[-_ ]?key|私钥|密码|令牌|密钥)\s*[:=：]|\bbearer\s|-----BEGIN |(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA)[\w-]{8,}|[\w.+-]+@[\w.-]+\.\w+|\b1[3-9]\d{9}\b/i
const name=s=>typeof s==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(s) && !sensitive.test(s) &&
  !['constructor','prototype'].includes(fold(s))
const component=s=>/^[\p{L}\p{N}_.@ +()~-]{1,96}$/u.test(s) && !/^[. ]|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)|\.(?:pem|pfx|key|env|p12|keystore)$|^(?:id_rsa|id_ed25519|credentials|secrets)(?:\.|$)/i.test(s)
function logical(kind,value){
  valid(typeof value==='string' && value.length<=320 && !sensitive.test(value) && value===value.normalize('NFKC'),'ASSET_INVALID_PATH')
  const [base,...parts]=value.split('/')
  valid(/^\$\{(?:DEV|TOOLS|DATA|PROJECT)_ROOT\}$/.test(base) &&
    (kind!=='tool' || base==='${TOOLS_ROOT}') && (kind!=='project'||base==='${DEV_ROOT}') &&
    parts.length && parts.every(part=>component(part)||['.agents','.codex','.codex-plugin'].includes(part)),'ASSET_INVALID_PATH')
}
function safeSource(value){
  if(!value.startsWith('https://'))return /^[\p{L}\p{N} _.,()+#·-]{1,160}$/u.test(value)
  if(!/^https:\/\/[a-zA-Z0-9.-]+(?:\/[A-Za-z0-9_.+-]+)*\/?$/.test(value))return false
  let url
  try{url=new URL(value)}catch{return false}
  return url.hostname.includes('.') && !/(?:^|\.)(?:local|localhost|lan|internal|home)$|^[\d.]+$/.test(url.hostname)
    && !/\/\.|\/\/.*\/\//.test(value) && value.split('/')[2].toLowerCase()===url.hostname
}
function asset(input){
  fields(input,assetFields)
  valid(assetFields.every(k=>typeof input[k]==='string' && input[k].trim() && input[k]===input[k].trim() &&
    input[k].length<=320 && !sensitive.test(input[k])),'ASSET_UNSAFE')
  const {id,kind,name:label,path,source,version,install,verify}=input
  valid(name(id) && assetKinds.includes(kind) && /^[\p{L}\p{N} _.,·（）()#+-]{1,96}$/u.test(label) &&
    /^[a-zA-Z0-9][A-Za-z0-9._+-]{0,63}$/.test(version))
  logical(kind,path)
  valid(safeSource(source),'ASSET_UNSAFE')
  for(const note of [install,verify]){
    // Human instructions, never an executable recipe. Keep URLs in source.
    valid(!/[\\/:|&<>$`;%]|(?:^|\s)~|(?:^|\s)\.\.(?:\s|$)/.test(note.normalize('NFKC')),'ASSET_UNSAFE')
  }
  return {id,kind,name:label,path,source,version,install,verify}
}
function authorize(s,o,operation){
  if(o.management!==undefined)valid(o.management===true)
  if(o.projectId===undefined){
    valid(o.management===true,'ASSET_SCOPE_REQUIRED')
    return
  }
  valid(name(o.projectId))
  const p=s.projects.find(row=>row.projectId===o.projectId)
  valid(p?.linked && p.roots.length>0 && p.grants.includes('assets') &&
    p.roots.every(r=>{try{return canonical(r)===r}catch{return false}}),'PROJECT_NOT_AUTHORIZED')
  valid(!p.items.includes('exclude:sync_'+operation),'PACKAGE_NOT_ASSIGNED')
  if(!o.management){
    valid(p.grants.includes('sync'),'PROJECT_NOT_AUTHORIZED')
    valid(assigned(p,'sync',operation),'PACKAGE_NOT_ASSIGNED')
  }
  return p
}
function records(s){
  const entries=s.localAssets??[]
  valid(Array.isArray(entries) && entries.length<=2048,'ASSET_INVALID_REGISTRY')
  for(const entry of entries){
    valid(object(entry) && Array.isArray(entry.links) && entry.links.every(name) && (entry.owner===null || name(entry.owner)),'ASSET_INVALID_REGISTRY')
    // Never echo unknown fields or unvalidated content from local state.
    asset(entry.record)
  }
  return entries
}
function list(s,o){
  fields(o,['management','projectId'])
  valid(o.management===undefined || o.projectId===undefined,'ASSET_SCOPE_REQUIRED')
  const p=authorize(s,o,'asset_status')
  const out=records(s).filter(row=>!p||row.links.includes(p.projectId))
  return {revision:s.revision,assets:out.map(row=>asset(row.record)),
    ...(!p?{references:out.map(row=>({id:row.record.id,projectIds:[...row.links]}))}:{})}
}

function evaluate(s,input,apply){
  const {previewId,expiresAt,confirm,...o}=input
  const now=Date.now()
  if(apply)valid(confirm===true && typeof previewId==='string' && /^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(previewId) &&
    Number.isSafeInteger(expiresAt) && expiresAt>now && expiresAt<=now+900000,'ASSET_CONFIRM_REQUIRED')
  else valid(previewId===undefined && expiresAt===undefined && confirm===undefined)
  const {action,projectId}=o
  valid(['register','attach','detach'].includes(action))
  fields(o,['action','projectId','management',action==='register'?'asset':'id'])
  const project=authorize(s,o,'asset_preview')
  if(apply)authorize(s,o,'asset_apply')
  const rows=records(s)
  let proposed,update
  if(action==='register'){
    valid(!project || !o.management)
    proposed=asset(o.asset)
    valid(rows.length<2048,'ASSET_LIMIT')
    valid(!rows.some(row=>fold(row.record.id)===fold(proposed.id)),'ASSET_DUPLICATE_ID')
    valid(!rows.some(row=>fold(row.record.path)===fold(proposed.path)),'ASSET_DUPLICATE_LOCATION')
    valid(!rows.some(row=>row.record.kind===proposed.kind && fold(row.record.name)===fold(proposed.name)
      && fold(row.record.source)===fold(proposed.source)),'ASSET_DUPLICATE_SOURCE')
    update=()=>{s.localAssets=[...rows,{record:proposed,owner:projectId??null,links:[]}]}
  }else{
    valid(project && name(o.id))
    const row=rows.find(x=>x.record.id===o.id)
    valid(row && (o.management || row.owner===projectId || row.links.includes(projectId)),'ASSET_UNAVAILABLE')
    const attach=action==='attach'
    valid(row.links.includes(projectId)!==attach,attach?'ASSET_ALREADY_ATTACHED':'ASSET_UNAVAILABLE')
    proposed=asset(row.record)
    update=()=>{row.links=attach?[...row.links,projectId]:row.links.filter(x=>x!==projectId)}
  }
  const view={action,revision:s.revision,...(project?{projectId}:{}),asset:proposed,management:!!o.management,
    changes:[action+':'+proposed.id]}
  const nonce=apply?previewId.split('.')[0]:randomUUID(),expires=apply?expiresAt:now+900000
  const ticket=nonce+'.'+hash(JSON.stringify([nonce,expires,project?.epoch,view]))
  if(!apply)return {...view,previewId:ticket,expiresAt:expires}
  valid(ticket===previewId && Date.now()<expires,'ASSET_STALE_PREVIEW')
  update()
  saveScope(s)
  return {...view,revision:s.revision,result:'saved'}
}

export async function assetRequest(op,input){
  valid(object(input))
  if(op==='asset_apply')return withRegistryLock(s=>evaluate(s,input,true))
  const s=readRegistry()??{revision:0,projects:[]}
  if(op==='asset_status')return list(s,input)
  valid(op==='asset_preview')
  return evaluate(s,input,false)
}
