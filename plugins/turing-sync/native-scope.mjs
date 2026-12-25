// Codex reads a trusted project's flags on top of user defaults. These flags
// are deliberately separate from Keeper/Sync operation grants and never sync.
import {roots} from './bindings.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import {assigned,isStrict,privateHome,readRegistry} from './project-policy.mjs'
import {withRegistryLock,saveScope} from './private-settings.mjs'
import {inside,hash,canonical} from './scan.mjs'

const packages=['keeper','sync','mcp']
const noFlags=()=>({keeper:null,sync:null,mcp:null})
const targetId=k=>'turing-'+k+'@restart-toolset'
const header=k=>'[plugins."'+targetId(k)+'"]'
const marker=' # restart-toolset default-off'
const ttl=900000
const fold=p=>process.platform==='win32'?p.toLowerCase():p
const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false,bigint:true})
const check=(ok,message='SCOPE_INVALID_INPUT')=>{if(!ok)throw Error(message)}
const safe=ok=>check(ok,'SCOPE_UNSAFE_PATH')
const valid=ok=>check(ok,'SCOPE_TOML_CONFLICT')
const known=(o,keys)=>check(o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).every(k=>keys.includes(k)))
const id=s=>typeof s==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(s)
const fields={
  strict:['enabled'],project:['projectId','root'],rollback:['projectId','root'],
  defaultOff:[],restoreDefaults:[]
}

function literal(dir,missingLast=false){
  safe(typeof dir==='string' && path.isAbsolute(dir) && !/^[\\/]{2}|[\x00-\x1f\x7f]|(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(dir))
  if(process.platform==='win32')safe(/^[a-z]:[\\/]/i.test(dir)&&!/[:"<>|?*]|[. ](?:[\\/]|$)/.test(dir.slice(2)))
  const full=path.resolve(dir)
  let current=path.parse(full).root
  safe(full!==current)
  for(const part of full.slice(current.length).split(path.sep)){
    current=path.join(current,part)
    const info=stat(current)
    if(!info && current===full && missingLast)return fold(full)
    safe(info?.isDirectory() && !info.isSymbolicLink())
  }
  safe(fold(fs.realpathSync.native(full))===fold(full))
  return fold(full)
}
function location(root){
  const home=process.env.CODEX_HOME || path.join(os.homedir(),'.codex')
  if(root===undefined)return path.join(literal(home),'config.toml')
  safe(root===literal(root) && root!==fold(os.homedir()))
  const folder=path.join(root,'.codex')
  for(const sensitive of [home,privateHome(),process.env.TURING_KEEPER_HOME||path.join(os.homedir(),'.turing/toolset/keeper')]){
    safe(!inside(sensitive,folder)&&!inside(folder,sensitive))
  }
  return path.join(literal(folder,true),'config.toml')
}
function snapshot(root){
  const file=location(root), info=stat(file)
  if(!info)return {file,raw:'',signature:null}
  safe(info.isFile() && !info.isSymbolicLink() && info.nlink===1n && info.size<=1048576n && fold(fs.realpathSync.native(file))===file)
  const bytes=fs.readFileSync(file)
  const raw=bytes.toString('utf8')
  valid(Buffer.from(raw).equals(bytes) && !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]|\r(?!\n)/.test(raw))
  const signature=[info.dev,info.ino,info.ctimeNs,info.size,hash(bytes)].join(':')
  return {file,raw,signature,mode:Number(info.mode&0o777n)}
}

// Only edit an unambiguous boolean in the canonical plugin tables. Unknown
// plugin encodings, multiline strings or inline tables require manual review.
// Never deserialize unrelated settings or return TOML lines to a caller.
function parse(raw){
  const native=noFlags(), lines=raw.split('\n'), rows={}
  let section
  for(let i=0;i<lines.length;i++){
    const line=lines[i], trimmed=line.trim()
    if(!trimmed || trimmed.startsWith('#'))continue
    valid(!/"""|'''/.test(trimmed))
    if(trimmed.startsWith('[')){
      section=undefined
      const primary=trimmed.match(/^\[\s*plugins\s*\.\s*(["'])turing-(keeper|sync|mcp|manager)@restart-toolset\1\s*\]\s*(?:#.*)?$/)
      if(primary){
        section=primary[2]
        valid(!rows[section])
        rows[section]={}
      }else{
        // Refuse disguised table aliases. Subtables of other plugins are unrelated.
        valid(!/\\[uU][0-9a-fA-F]{4}/.test(trimmed) && !/turing-(keeper|sync|mcp|manager)@restart-toolset/.test(trimmed))
        valid(!/^\[\s*(?:"plugins"|'plugins'|plugins)\s*\]/.test(trimmed))
      }
      continue
    }
    const key=trimmed.slice(0,trimmed.indexOf('=')).trim()
    valid(!/^(?:plugins|"plugins"|'plugins')(?:\s*\.|$)/.test(key) && !/\\[uU][0-9a-fA-F]{4}/.test(key))
    if(!section)continue
    if(!/^(?:enabled|"enabled"|'enabled')(?:\s*\.|$)/.test(key))continue
    const pair=line.match(/^(\s*enabled\s*=\s*)(true|false)([ \t]*(?:#[^\r\n]*)?\r?)$/)
    valid(pair && rows[section].index===undefined)
    const [,prefix,value,suffix]=pair
    const tagged=suffix.startsWith(marker) && /^(?:\s|#|$)/.test(suffix.slice(marker.length))
    rows[section]={index:i,prefix,suffix,tagged}
    native[section]=value==='true'
  }
  valid(Object.values(rows).every(row=>row.index!==undefined))
  const manager=native.manager===true
  delete native.manager
  return {lines,native,manager,rows}
}
function replace(lines,rows,flags,tag=''){
  for(const k of packages){
    const r=rows[k]
    if(!r || flags[k]==null)continue
    const suffix=r.tagged?r.suffix.slice(marker.length):r.suffix
    lines[r.index]=r.prefix+flags[k]+tag+suffix
  }
  return lines.join('\n')
}
function projectText(raw,parsed,flags){
  const eol=raw.includes('\r\n')?'\r\n':'\n'
  let text=replace(parsed.lines,parsed.rows,flags)
  for(const k of packages)if(parsed.native[k]===null){
    if(text.length && !text.endsWith('\n'))text+=eol
    text+=header(k)+eol+'enabled = '+flags[k]+eol
  }
  return text
}
function matches(record,flags){
  return packages.every(k=>record[k]===flags[k])
}
function projectFlags(p){
  const linked=p.linked && p.roots.length>0 && p.roots.every(r=>{try{return canonical(r)===r}catch{return false}})
  const on=k=>Boolean(linked && p.grants.includes(k) && assigned(p,k))
  return {projectId:p.projectId,roots:p.roots,linked:Boolean(linked),keeper:on('keeper'),sync:on('sync'),mcp:on('mcp')}
}
function owned(state,root){
  return (state.nativeProjects||[]).find(r=>r.root===root)
}
function inspect(state,projectId,root){
  const user=root===undefined
  const target={root,projectIds:[],blocked:false,reason:null,canRollback:false,native:noFlags()}
  try{
    const record=user?state.nativeDefaults:owned(state,root)
    if(!user){
      const owners=state.projects.filter(p=>p.roots.some(r=>inside(r,root)||inside(root,r)))
      target.projectIds=owners.map(p=>p.projectId)
      const p=state.projects.find(p=>p.projectId===projectId && p.roots.includes(root))
      check(p || record?.projectId===projectId,'PROJECT_LINK_REQUIRED')
      const overlap=owners.some(q=>q.projectId!==projectId) || state.protectedRoots.some(r=>r!==root && (inside(r,root)||inside(root,r)))
      if(overlap || (record && record.projectId!==projectId)){
        target.blocked=true
        target.reason='SCOPE_OVERLAP'
      }else if(!p || !projectFlags(p).linked){
        target.blocked=true
        target.reason='PROJECT_LINK_REQUIRED'
      }
    }
    const snap=snapshot(root)
    const parsed=parse(snap.raw)
    target.file=snap.file
    target.native=parsed.native
    const tagged=packages.map(k=>Boolean(parsed.rows[k]?.tagged))
    if(record){
      check(record.file===snap.file,'SCOPE_DRIFT')
      if(user)check(packages.every((k,i)=>tagged[i]===record.disabled.includes('turing-'+k) &&
        (!tagged[i]||parsed.native[k]===false)) && parsed.manager,'SCOPE_DRIFT')
      else check(hash(snap.raw)===record.hash && matches(record.applied,parsed.native) && !tagged.some(Boolean),'SCOPE_DRIFT')
      target.canRollback=user || record.projectId===projectId
    }else{
      check(!tagged.some(Boolean),'SCOPE_DRIFT')
      if(user){
        check(isStrict(state),'SCOPE_STRICT_REQUIRED')
        check(parsed.manager && parsed.native.keeper && parsed.native.sync,'SCOPE_NOT_INSTALLED')
      }
    }
    return {target,snap,parsed,record}
  }catch(error){
    target.blocked=true
    target.reason=/^(?:SCOPE_[A-Z_]+|PROJECT_LINK_REQUIRED)$/.test(error.message)?error.message:'SCOPE_UNSAFE_PATH'
    return {target}
  }
}
function status(state,input){
  known(input,['projectId','user'])
  check(input.user===undefined||typeof input.user==='boolean')
  const projects=state.projects.map(projectFlags)
  const result={revision:state.revision,strict:isStrict(state),projects,targets:[]}
  if(input.projectId!==undefined){
    check(id(input.projectId))
    const p=projects.find(p=>p.projectId===input.projectId)
    check(p,'PROJECT_NOT_FOUND')
    result.targets=p.roots.map(r=>inspect(state,p.projectId,r).target)
  }
  if(input.user===true){
    result.user=inspect(state).target
    result.orphaned=(state.nativeProjects||[]).filter(r=>!projects.some(p=>p.projectId===r.projectId && p.roots.includes(r.root)))
      .map(({projectId,root})=>({projectId,root}))
  }
  return result
}

function plan(state,options){
  const {action,projectId,root,enabled}=options
  check(typeof action==='string' && Object.hasOwn(fields,action))
  known(options,['action',...fields[action]])
  const strict=isStrict(state)
  const before={strict,...noFlags()}
  const view={action,revision:state.revision,strict,before,after:{...before},changes:[]}
  if(action==='strict'){
    check(typeof enabled==='boolean')
    check(enabled || !state.nativeDefaults,'SCOPE_RESTORE_DEFAULTS_FIRST')
    view.after.strict=enabled
    if(strict!==enabled)view.changes.push('strict:'+(enabled?'on':'off'))
    return {view,update:()=>{state.strict=enabled}}
  }
  const user=action==='defaultOff'||action==='restoreDefaults'
  if(action==='project')check(roots('roots_status',{}).valid,'ROOTS_REQUIRED')
  const rollback=action==='rollback'||action==='restoreDefaults'
  if(!user)check(id(projectId)&&typeof root==='string'&&path.isAbsolute(root))
  const {target,snap,parsed,record}=inspect(state,projectId,root)
  if(rollback)check(target.canRollback,target.reason||'SCOPE_NO_ROLLBACK')
  else check(!target.blocked,target.reason)
  Object.assign(before,target.native)
  Object.assign(view,{file:target.file,...(user?{}:{projectId,root})})
  const {raw,file,signature}=snap
  let next,entry
  if(user){
    if(rollback){
      next=replace(parsed.lines,parsed.rows,Object.fromEntries(packages.filter(k=>record.disabled.includes('turing-'+k)).map(k=>[k,true])))
    }else{
      check(!record,'SCOPE_ALREADY_MANAGED')
      const flags={keeper:false,sync:false,mcp:parsed.native.mcp?false:null}
      next=replace(parsed.lines,parsed.rows,flags,marker)
      entry={file,before:target.native,applied:{...flags,mcp:parsed.native.mcp===null?null:false},
        disabled:packages.filter(k=>flags[k]===false).map(k=>'turing-'+k)}
    }
  }else if(rollback){
    check(Number.isSafeInteger(record.appended)&&record.appended>=0&&record.appended<=raw.length,'SCOPE_DRIFT')
    const original=raw.slice(0,raw.length-record.appended)
    const old=parse(original)
    next=replace(old.lines,old.rows,record.before)
    check(hash(next)===record.originalHash,'SCOPE_DRIFT')
    if(!record.existed)next=null
  }else{
    const {keeper,sync,mcp}=projectFlags(state.projects.find(p=>p.projectId===projectId))
    const flags={keeper,sync,mcp}
    const changed=replace([...parsed.lines],parsed.rows,flags)
    next=projectText(raw,parsed,flags)
    entry={file,root,projectId,existed:record?.existed??(signature!==null),
      originalHash:record?.originalHash??hash(raw),before:record?.before??target.native,
      appended:record?.appended??(next.length-changed.length),applied:flags,hash:hash(next)}
  }
  check(next===null||Buffer.byteLength(next)<=1048576,'SCOPE_SIZE')
  Object.assign(view.after,parse(next??'').native)
  for(const k of packages)if(before[k]!==view.after[k])
    view.changes.push(k+':'+(view.after[k]===null?'inherit':view.after[k]?'on':'off'))
  if(rollback)view.changes.push(next===null?'remove-created-file':'release-managed-flags')
  const update=()=>{
    if(user){
      if(rollback)delete state.nativeDefaults
      else state.nativeDefaults=entry
    }else{
      state.nativeProjects=(state.nativeProjects||[]).filter(r=>r.root!==root)
      if(!rollback)state.nativeProjects.push(entry)
    }
  }
  return {view,snap,next,update}
}

// Replace only the reviewed file. The registry lock serializes cooperating
// writers. Detect external edits immediately before replacement and on readback.
function write(root,expected,next){
  const {file,signature,mode}=expected
  const dir=path.dirname(file)
  if(!stat(dir) && root!==undefined && signature===null){
    check(location(root)===file,'SCOPE_DRIFT')
    fs.mkdirSync(dir,{mode:0o700})
  }
  const current=snapshot(root)
  check(current.file===file && current.signature===signature,'SCOPE_DRIFT')
  if(next===null){
    check(root!==undefined && signature!==null,'SCOPE_DRIFT')
    fs.unlinkSync(file)
  }else{
    const tmp=path.join(dir,'.turing-scope-'+randomUUID()+'.tmp')
    fs.writeFileSync(tmp,next,{flag:'wx',mode:mode??0o600,flush:true})
    try{
      if(mode!==undefined && process.platform!=='win32')fs.chmodSync(tmp,mode)
      const last=snapshot(root)
      check(last.file===file && last.signature===signature,'SCOPE_DRIFT')
      if(signature===null){
        fs.linkSync(tmp,file)
        fs.unlinkSync(tmp)
      }else fs.renameSync(tmp,file)
    }finally{if(stat(tmp))fs.unlinkSync(tmp)}
  }
  const result=snapshot(root)
  check(result.file===file && (next===null?result.signature===null:result.raw===next),'SCOPE_VERIFY_FAILED')
  return result
}

function evaluate(state,input,apply){
  const {previewId,expiresAt,confirm,...options}=input
  const now=Date.now()
  if(apply)check(confirm===true && /^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(previewId) &&
    Number.isSafeInteger(expiresAt) && expiresAt>now && expiresAt<=now+ttl,'SCOPE_CONFIRM_REQUIRED')
  else check(previewId===undefined && expiresAt===undefined && confirm===undefined)
  const expires=apply?expiresAt:now+ttl
  const nonce=apply?previewId.split('.')[0]:randomUUID()
  const {view,snap,next,update}=plan(state,options)
  const ticket=nonce+'.'+hash(JSON.stringify([nonce,expires,state.revision,view,snap?.signature,next===null?null:hash(next??'')]))
  if(!apply)return {...view,previewId:ticket,expiresAt:expires}
  check(previewId===ticket && Date.now()<expires,'SCOPE_STALE_PREVIEW')
  if(!view.changes.length)return {...view,result:'unchanged'}
  update()
  const written=snap?write(options.root,snap,next):null
  try{
    saveScope(state)
  }catch(error){
    // Leave an external edit untouched, even in the recovery path.
    if(written && (readRegistry()?.revision??0)===view.revision){
      try{write(options.root,written,snap.signature===null?null:snap.raw)}
      catch{throw Error('SCOPE_VERIFY_FAILED')}
    }
    throw error
  }
  return {...view,revision:state.revision,strict:isStrict(state),result:'saved'}
}

export async function scopeRequest(op,input){
  check(input && typeof input==='object' && !Array.isArray(input))
  if(typeof input.root==='string'){
    safe(!/(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(input.root))
    input={...input,root:fold(path.normalize(input.root))}
  }
  if(op==='scope_apply')return withRegistryLock(state=>evaluate(state,input,true))
  const state=readRegistry()??{revision:0,protectedRoots:[],projects:[],retired:[]}
  if(op==='scope_status')return status(state,input)
  check(op==='scope_preview')
  return evaluate(state,input,false)
}
