import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash,randomUUID} from 'node:crypto'
import {projectScope,withinProject,readRegistry} from './project-policy.mjs'
import {assertLocalDirectory} from './temp-root.mjs'
import {fold} from './installed.mjs'

export const version='0.7.1',base='.restart/distill/',manifest=base+'index.json'
export const check=(ok,code='INVALID_INPUT')=>{if(!ok)throw Error(code)}
export const hash=value=>createHash('sha256').update(value).digest('hex')
export const slug=s=>typeof s==='string'&&/^[a-z][a-z0-9-]{0,62}$/.test(s)
export const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
export const json=value=>JSON.stringify(value,null,2)+'\n'
export const parse=s=>{try{return JSON.parse(s)}catch{throw Error('INVALID_DOCUMENT')}}
export const keys=(obj,names)=>check(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>names.includes(k)))
export const list=(arr,max=64)=>check(Array.isArray(arr)&&arr.length>0&&arr.length<=max)
// The final letters of "task-" or "mask-" are not a standalone key prefix.
// Keep delimiters, explicit credential families and long opaque runs protected.
export const sensitive=/(?:password|passwd|api[-_ ]?key|authorization|secret|token|cookie|密码|密钥|令牌)\s*[:=：]|\bbearer\s+\S+|-----BEGIN |(?:(?<![a-z])sk-|sk-(?=proj-|svcacct-|\w{20})|gh[pousr]_|github_pat_)[\w-]{8,}|[\w.+-]+@[\w.-]+\.\w+|\b1[3-9]\d{9}\b|(?!(?<=\bre)s:\/\/)[a-z]:[\\/]|(?:^|[\s("'=])\/(?:home|users|mnt|private|root|var|etc|tmp)\//i
export function clean(text,max=1000,multi=false){
  check(typeof text==='string'&&text.trim()&&text.length<=max&&!sensitive.test(text)&&
    !(multi?/[\x00-\x08\x0b-\x1f\x7f]/:/[\x00-\x1f\x7f\u2028\u2029]/).test(text.replace(/\r\n/g,'\n')),'UNSAFE_TEXT')
  return text
}
const ignored=/^(?:\.git|\.svn|\.hg|node_modules|\.venv|__pycache__|\.ssh|\.gnupg|\.aws|\.npmrc|\.pypirc|\.cache|\.env.*|(?:credentials?|secrets?|passwords?|tokens?|auth|id_rsa)(?:\..+)?|.*\.(?:key|pfx|pem|p12|sqlite|db|log|jsonl))$/i
export function safePath(rel){
  check(typeof rel==='string'&&rel.length<=400&&!sensitive.test(rel)&&
    rel.split('/').every(part=>part&&part.length<=160&&!/[\\:*?"<>|\x00-\x1f\x7f]|[. ]$/.test(part)&&!ignored.test(part)&&
      !/^(?:con|prn|aux|nul|lpt\d|com\d)(?:\..*)?$/i.test(part)),'UNSAFE_PATH')
  return rel
}
export const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
const exact=p=>fold(fs.realpathSync.native(p))===fold(path.resolve(p))
export const under=(dir,p)=>{const r=path.relative(dir,p);return !path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep)}
function canonical(p){
  check(typeof p==='string'&&path.isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&
    stat(p)?.isDirectory()&&exact(p),'INVALID_ROOT')
  return fold(path.resolve(p))
}
export function context({root,projectId},op){
  check(typeof projectId==='string'&&/^[\w.-]{1,80}$/.test(projectId),'PROJECT_NOT_AUTHORIZED')
  root=canonical(root)
  const scope=()=>projectScope(root,projectId,'distill',undefined,op)
  const grant=scope()
  check(grant.managed&&grant.projectId===projectId,'PROJECT_NOT_AUTHORIZED')
  const registry=readRegistry()
  const current=()=>{
    const now=scope()
    check(now.managed&&now.epoch===grant.epoch&&canonical(root)===root,'STALE_AUTHORIZATION')
  }
  function locate(rel,create=false){
    const parts=safePath(rel).split('/')
    let file=root
    for(const [i,part] of parts.entries()){
      file=path.join(file,part)
      check(withinProject(root,projectId,file,registry),'OUTSIDE_SCOPE')
      let info=stat(file)
      if(!info&&create&&i<parts.length-1){fs.mkdirSync(file,{mode:0o700});info=stat(file)}
      if(!info)continue
      check(!info.isSymbolicLink()&&exact(file)&&
        (info.isDirectory()||(i===parts.length-1&&info.isFile()&&info.nlink===1)),'UNSAFE_LINK')
    }
    return file
  }
  function read(rel,optional=false){
    const file=locate(rel),info=stat(file)
    if(optional&&!info)return null
    check(info?.isFile()&&info.size<=1048576,'NOT_TEXT_FILE')
    const bytes=fs.readFileSync(file)
    check(bytes.length<=1048576&&bytes.length===info.size,'SOURCE_CHANGED')
    let raw
    try{raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)}catch{throw Error('NOT_TEXT_FILE')}
    check(!raw.includes('\0'),'NOT_TEXT_FILE')
    return raw
  }
  return {root,projectId,epoch:grant.epoch,indexKey:grant.indexKey,current,locate,read}
}

// Private paths are a separate namespace. A selected project path cannot be
// interpreted as a private address by inspection or by a portable manifest.
export const local='private:',vault=local+'state.json'
export function localFile(file){
  return typeof file==='string'&&/^private:(?:state\.json|solutions\/[a-z0-9_-]{1,64}\/[a-zA-Z0-9_-]{1,64}\/[a-zA-Z0-9-]{1,63}\/v[1-9]\d{0,2}\/(?:solution\.json|SOLUTION\.md)|records\/[a-z][a-z0-9-]{0,62}\/v[1-9]\d{0,2}\.md|candidates\/[a-z][a-z0-9-]{0,62}\/(?:v[1-9]\d{0,2}\/)?(?:SKILL\.md|agent\.toml))$/.test(file)
}
function privateFolder(p){
  const info=stat(p)
  check(path.basename(p).toLowerCase()!=='.git'&&(!info||(info.isDirectory()&&exact(p)&&
    !stat(path.join(p,'.git'))&&!(stat(path.join(p,'HEAD'))&&stat(path.join(p,'objects'))))),'INVALID_HOME')
}
export function store(ctx,create=false){
  const home=process.env.TURING_DISTILL_HOME||path.join(os.homedir(),'.turing/toolset/distill')
  ctx.current()
  assertLocalDirectory(home,ctx.root)
  const roots=readRegistry().protectedRoots
  check(path.isAbsolute(home)&&!/^[/\\]{2}/.test(home)&&digest(ctx.indexKey)&&
    ![ctx.root,...roots].some(root=>under(root,home)||under(home,root)),'INVALID_HOME')
  // The scope key is stable across restarts, and changes when a new nested
  // project cuts off access to evidence within a formerly broader scope.
  const dir=path.join(path.resolve(home),ctx.indexKey)
  for(let p=dir;;p=path.dirname(p)){
    privateFolder(p)
    if(path.dirname(p)===p)break
  }
  if(create)fs.mkdirSync(dir,{recursive:true,mode:0o700})
  return dir
}
export function outputPath(ctx,file,create=false){
  if(!localFile(file))return ctx.locate(file,create)
  let dir=store(ctx,create)
  const parts=file.slice(local.length).split('/')
  const name=parts.pop()
  for(const part of parts){
    dir=path.join(dir,part)
    privateFolder(dir)
    if(create&&!stat(dir))fs.mkdirSync(dir,{mode:0o700})
  }
  const target=path.join(dir,name),info=stat(target)
  check(!info||info.isFile()&&info.nlink===1&&exact(target)&&info.size<=1048576,'INVALID_PRIVATE_FILE')
  return target
}
export function outputRead(ctx,file,optional=false){
  if(!localFile(file))return ctx.read(file,optional)
  const target=outputPath(ctx,file)
  if(optional&&!stat(target))return null
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(fs.readFileSync(target))
}
export function atomic(file,text){
  if(text===null){fs.unlinkSync(file);return}
  const tmp=file+'.'+randomUUID()+'.tmp'
  fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600,flush:true})
  try{fs.renameSync(tmp,file)}catch(error){fs.unlinkSync(tmp);throw error}
}
