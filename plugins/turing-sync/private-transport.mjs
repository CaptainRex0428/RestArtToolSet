// All transports carry the same single settings document. No uploads of local files.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import https from 'node:https'
import {execFile} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'

const filename='restart-settings-v1.json'
const maxDocument=1_000_000, maxEnvelope=2_000_000
const digest=value=>createHash('sha256').update(value).digest('hex')
const empty=()=>({etag:null,data:null})
class PrivateError extends Error {}
function ensure(condition,code='PRIVATE_UNSAFE'){
  if(!condition)throw new PrivateError(code)
}
function safeError(err,code='PRIVATE_STORAGE'){
  if(err instanceof PrivateError)throw err
  throw new PrivateError(code)
}
const isObject=o=>o!==null && typeof o==='object' && !Array.isArray(o)
const only=(o,keys)=>isObject(o) && Object.keys(o).every(k=>keys.includes(k))
const lstat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
const fold=p=>process.platform==='win32'?p.toLowerCase():p
function inside(a,b){
  const d=path.relative(fold(a),fold(b))
  return d==='' || (!path.isAbsolute(d) && d!=='..' && !d.startsWith('..'+path.sep))
}
function folderPath(p){
  ensure(typeof p==='string' && p.length<=2048 && path.isAbsolute(p) &&
    !/^[\\/]{2}|[\x00-\x1f\x7f]|(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(p))
  if(process.platform==='win32')ensure(/^[A-Za-z]:[\\/]/.test(p) && !/[:"<>|?*]|[. ](?:[\\/]|$)/.test(p.slice(2)))
  const full=path.resolve(p), base=path.parse(full).root
  ensure(full!==base && !inside(full,os.homedir()))
  const stores=[path.join(os.homedir(),'.turing'),path.join(os.homedir(),'.codex'),
    process.env.CODEX_HOME,process.env.TURING_SYNC_HOME,process.env.TURING_KEEPER_HOME]
  for(const store of stores)if(store)ensure(!inside(full,store)&&!inside(store,full))
  let here=base
  for(const seg of full.slice(base.length).split(path.sep)){
    here=path.join(here,seg)
    const info=lstat(here)
    ensure(info,'PRIVATE_OFFLINE')
    ensure(info.isDirectory() && !info.isSymbolicLink() && !lstat(path.join(here,'.git')))
  }
  const real=fs.realpathSync.native(full)
  ensure(fold(real)===fold(full))
  return real
}
function remoteUrl(s){
  ensure(typeof s==='string' && s.length<=1024 && /^https:\/\/[^/]+/i.test(s) && !/[\\?#@\x00-\x20\x7f]/.test(s))
  // Validate before parsing so URL normalization cannot hide a dot segment.
  for(const part of s.split('/').slice(3)){
    const decoded=decodeURIComponent(part)
    ensure(!/^(?:\.|\.\.)$|[\\/%\x00-\x1f\x7f]|[?#@]/.test(decoded))
  }
  const u=new URL(s)
  ensure(u.protocol==='https:' && !u.username && !u.password && !u.hash && !u.search && u.hostname &&
    !/(^|\.)(localhost|github\.io|githubusercontent\.com|github\.com)\.?$/i.test(u.hostname))
  ensure(!/^127\.|^0\.|^169\.254\.|^\[/.test(u.hostname))
  return u.href.replace(/\/+$/,'')+'/'
}
export function validateTarget(t){
  try {
    ensure(isObject(t))
    if(t.type==='folder'){
      ensure(only(t,['type','folder']))
      return {type:t.type,folder:folderPath(t.folder)}
    }
    if(t.type==='git'){
      ensure(only(t,['type','url']) && typeof t.url==='string')
      const m=/^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_][A-Za-z0-9_.-]{0,99})$/i.exec(t.url)
      ensure(m && m[0]===t.url)
      const repo=m[2].replace(/\.git$/i,'')
      ensure(!/^(?:restarttoolset)$|\.github\.io$|\.git$|\.$/i.test(repo),'PRIVATE_NOT_PRIVATE')
      return {type:'git',url:'https://github.com/'+m[1]+'/'+repo}
    }
    const s3=t.type==='s3'
    ensure((s3 || t.type==='webdav') && only(t,s3?['type','url','region']:['type','url']))
    const out={type:t.type,url:remoteUrl(t.url)}
    if(s3){
      ensure(typeof t.region==='string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(t.region))
      out.region=t.region
    }
    return out
  }catch(err){safeError(err,'PRIVATE_UNSAFE')}
}

function decode(raw,max=maxDocument){
  ensure(Buffer.byteLength(raw)<=max,'PRIVATE_SIZE')
  try {
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(raw)))
    ensure(isObject(data),'PRIVATE_INVALID')
    return data
  }catch(err){safeError(err,'PRIVATE_INVALID')}
}
function encode(data){
  // The settings layer validates the full protocol. Reject machine state here too.
  ensure(only(data,['schema','version','preferences','projects','tombstones']) && data.schema===1 &&
    Array.isArray(data.projects) && data.projects.every(p=>only(p,['projectId','name','packages','items'])) &&
    (data.preferences===null || only(data.preferences,['theme','language','packages','items'])),'PRIVATE_INVALID')
  const raw=JSON.stringify(data)
  ensure(Buffer.byteLength(raw)<=maxDocument,'PRIVATE_SIZE')
  return raw
}
function localRead(folder,locked=false){
  const names=fs.readdirSync(folder)
  // Synced folder clients may leave a second file on divergent devices. Never choose a winner.
  ensure(!names.some(n=>n!==filename && /restart-settings-v1/i.test(n) &&
    !(locked && n===filename+'.lock')),'PRIVATE_CONFLICT')
  const file=path.join(folder,filename)
  const info=lstat(file)
  if(!info)return empty()
  ensure(info.isFile() && info.nlink===1 && !info.isSymbolicLink())
  ensure(info.size<=maxDocument,'PRIVATE_SIZE')
  const bytes=fs.readFileSync(file)
  return {etag:digest(bytes),data:decode(bytes)}
}
function localWrite(folder,etag,raw){
  const file=path.join(folder,filename), lock=file+'.lock', tmp=path.join(folder,'.'+randomUUID()+'.tmp')
  try{fs.writeFileSync(lock,'',{flag:'wx',mode:0o600})}
  catch(err){safeError(err,err.code==='EEXIST'?'PRIVATE_CONFLICT':'PRIVATE_STORAGE')}
  let temporary=false
  try{
    ensure(localRead(folder,true).etag===etag,'PRIVATE_CONFLICT')
    fs.writeFileSync(tmp,raw,{flag:'wx',mode:0o600,flush:true})
    temporary=true
    ensure(folderPath(folder)===folder && localRead(folder,true).etag===etag,'PRIVATE_CONFLICT')
    fs.renameSync(tmp,file)
    temporary=false
    const updated=localRead(folder,true)
    ensure(updated.etag===digest(raw),'PRIVATE_CONFLICT')
    return {etag:updated.etag}
  }finally{
    if(temporary)fs.rmSync(tmp,{force:true})
    fs.rmSync(lock,{force:true})
  }
}
function requestHttps({url,method,headers,body}){
  return new Promise((resolve,reject)=>{
    const req=https.request(url,{agent:false,rejectUnauthorized:true,method,headers},res=>{
      const chunks=[]
      let size=0
      res.on('data',chunk=>{
        size+=chunk.length
        if(size>maxEnvelope)req.destroy(new PrivateError('PRIVATE_SIZE'))
        else chunks.push(chunk)
      })
      res.on('error',reject)
      res.on('end',()=>resolve({status:res.statusCode,etag:res.headers.etag,body:Buffer.concat(chunks)}))
    })
    const deadline=setTimeout(()=>req.destroy(new PrivateError('PRIVATE_TIMEOUT')),15000)
    req.on('close',()=>clearTimeout(deadline))
    req.on('error',reject)
    req.end(body)
  })
}
function credentials(env,key){
  const s=env[key]
  ensure(typeof s==='string' && s.length>0 && s.length<=8192 && !/[\x00-\x1f\x7f]/.test(s),'PRIVATE_CREDENTIALS')
  return s
}
function checkResponse(result,options=[200]){
  const status=result?.status
  ensure(![401,403].includes(status),'PRIVATE_AUTH')
  ensure(![409,412,422,423].includes(status),'PRIVATE_CONFLICT')
  ensure(options.includes(status),'PRIVATE_TRANSPORT')
  return result
}
function requireTag(tag){
  ensure(typeof tag==='string' && /^"[a-zA-Z0-9._:+/=-]{1,240}"$/.test(tag),'PRIVATE_ETAG')
  return tag
}
function secureCurl(args,input){
  const win=process.platform==='win32'
  const exe=win?path.join(process.env.SystemRoot||'C:\\Windows','System32','curl.exe'):'/usr/bin/curl'
  ensure(path.isAbsolute(exe)&&lstat(exe)?.isFile(),'PRIVATE_DRIVER')
  const env=win?{SystemRoot:process.env.SystemRoot,WINDIR:process.env.SystemRoot}:{}
  return new Promise((resolve,reject)=>{
    const child=execFile(exe,args,{env,encoding:'buffer',windowsHide:true,timeout:17000,maxBuffer:maxEnvelope+512},
      (err,out)=>{
        if(err)return reject(new PrivateError(err.killed?'PRIVATE_TIMEOUT':'PRIVATE_DRIVER'))
        resolve(out)
      })
    child.stdin.on('error',()=>{})
    child.stdin.end(input)
  })
}
const quote=s=>'"'+s.replaceAll('\\','\\\\').replaceAll('"','\\"')+'"'
async function requestS3({url,method,body,headers},region,env,curl){
  const access=credentials(env,'AWS_ACCESS_KEY_ID'), secret=credentials(env,'AWS_SECRET_ACCESS_KEY')
  ensure(!access.includes(':')&&!secret.includes(':'),'PRIVATE_CREDENTIALS')
  const version=(await curl(['-q','--version'],'')).toString().match(/^curl (\d+)\.(\d+)\./)
  ensure(version && (+version[1]>8 || (+version[1]===8 && +version[2]>=4)),'PRIVATE_DRIVER')
  // Let curl sign. All secrets and the payload go through stdin, never argv, a shell or a temp file.
  const config=['url = '+quote(url),'aws-sigv4 = '+quote('aws:amz:'+region+':s3'),
    'user = '+quote(access+':'+secret),'request = '+quote(method)]
  if(env.AWS_SESSION_TOKEN)headers['x-amz-security-token']=credentials(env,'AWS_SESSION_TOKEN')
  for(const [name,value] of Object.entries(headers))config.push('header = '+quote(name+': '+value))
  if(body)config.push('data-binary = '+quote(body))
  const out=await curl(['-q','--silent','--proto','=https','--max-filesize',String(maxEnvelope),
    '--noproxy','*','--connect-timeout','6','--max-time','15','--write-out',
    '\\n%{response_code}\\t%header{etag}','--config','-'],config.join('\n')+'\n')
  const pos=out.lastIndexOf(10)
  ensure(pos>=0,'PRIVATE_DRIVER')
  const [code,tag]=out.subarray(pos+1).toString().split('\t')
  return {status:Number(code),etag:tag?.trim(),body:out.subarray(0,pos)}
}
async function github(t,env,request,change){
  const repo=t.url.slice('https://github.com/'.length)
  const endpoint='https://api.github.com/repos/'+repo
  const token=credentials(env,'RTA_PRIVATE_GITHUB_TOKEN')
  ensure(/^[A-Za-z0-9_.-]+$/.test(token),'PRIVATE_CREDENTIALS')
  const headers={'User-Agent':'RestArtToolSet','Accept':'application/vnd.github+json','Authorization':'Bearer '+token}
  const metadata=checkResponse(await request({url:endpoint,method:'GET',headers}))
  const meta=decode(metadata.body,maxEnvelope)
  ensure(meta.private===true && meta.visibility==='private' && meta.full_name?.toLowerCase()===repo.toLowerCase() &&
    typeof meta.default_branch==='string' && meta.default_branch && meta.default_branch!=='codex/knowledge',
    'PRIVATE_NOT_PRIVATE')
  const contentPath='.restart-toolset/'+filename
  const url=endpoint+'/contents/'+contentPath
  const validSha=s=>typeof s==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s)
  if(!change){
    const result=checkResponse(await request({method:'GET',headers,url:url+'?ref='+encodeURIComponent(meta.default_branch)}),[200,404])
    if(result.status===404)return empty()
    const doc=decode(result.body,maxEnvelope)
    ensure(doc.type==='file' && doc.path===contentPath && !doc.target && !doc.submodule_git_url &&
      validSha(doc.sha) && doc.encoding==='base64' && typeof doc.content==='string','PRIVATE_INVALID')
    const raw=doc.content.replace(/\r?\n/g,'')
    const bytes=Buffer.from(raw,'base64')
    ensure(bytes.toString('base64')===raw,'PRIVATE_INVALID')
    return {etag:doc.sha,data:decode(bytes)}
  }
  const {etag,raw}=change
  ensure(etag===null || validSha(etag),'PRIVATE_ETAG')
  const body=JSON.stringify({message:'Update private workspace settings',branch:meta.default_branch,
    content:Buffer.from(raw).toString('base64'),...(etag===null?{}:{sha:etag})})
  const response=checkResponse(await request({method:'PUT',headers:{...headers,'Content-Type':'application/json'},url,body}),[200,201])
  const doc=decode(response.body,maxEnvelope)
  ensure(doc.content?.path===contentPath && validSha(doc.content?.sha),'PRIVATE_INVALID')
  return {etag:doc.content.sha}
}
async function objectStore(t,env,request,curl,change){
  const s3=t.type==='s3'
  const match=credentials(env,s3?'RTA_PRIVATE_S3_URL':'RTA_PRIVATE_DAV_URL')
  ensure(remoteUrl(match)===t.url,'PRIVATE_CREDENTIALS')
  const headers={}
  if(!s3){
    const user=credentials(env,'RTA_PRIVATE_DAV_USER')
    ensure(!user.includes(':'),'PRIVATE_CREDENTIALS')
    headers.Authorization='Basic '+Buffer.from(user+':'+credentials(env,'RTA_PRIVATE_DAV_PASSWORD')).toString('base64')
  }
  const options={method:change?'PUT':'GET',url:t.url+filename,headers}
  if(change){
    if(change.etag===null)headers['If-None-Match']='*'
    else {
      const tag=requireTag(change.etag)
      // An existing resource must reject a mismatching precondition. This is a GET only.
      // No browser redirects or weak-tag comparisons. The server must honor conditional PUT too.
      const probe={url:options.url,method:'GET',headers:{...headers,'If-Match':'"rta-'+randomUUID()+'"'}}
      const rejected=s3?await requestS3(probe,t.region,env,curl):await request(probe)
      if(rejected.status!==412){
        checkResponse(rejected,[200,404,405,501])
        ensure(false,rejected.status===404?'PRIVATE_CONFLICT':'PRIVATE_ETAG')
      }
      headers['If-Match']=tag
    }
    headers['Content-Type']='application/json'
    options.body=change.raw
  }
  const result=checkResponse(s3?await requestS3(options,t.region,env,curl):await request(options),
    change?[200,201,204]:[200,404])
  if(change){
    if(result.etag)return {etag:requireTag(result.etag)}
    // Some DAV servers omit the PUT ETag. Check the stored representation, never retry a write.
    const verified=await objectStore(t,env,request,curl)
    ensure(verified.data && JSON.stringify(verified.data)===change.raw,'PRIVATE_CONFLICT')
    return {etag:verified.etag}
  }
  if(result.status===404)return empty()
  return {etag:requireTag(result.etag),data:decode(result.body)}
}

// Injectable at construction time for offline tests. No dependency is selected by the document.
export function createPrivateTransport({env=process.env,request=requestHttps,curl=secureCurl}={}){
  async function perform(target,change){
    const t=validateTarget(target)
    try{
      if(t.type==='folder')return change?localWrite(t.folder,change.etag,change.raw):localRead(t.folder)
      if(t.type==='git')return await github(t,env,request,change)
      return await objectStore(t,env,request,curl,change)
    }catch(err){safeError(err,t.type==='folder'?'PRIVATE_STORAGE':'PRIVATE_TRANSPORT')}
  }
  return {
    readPrivate:target=>perform(target),
    async writePrivate(target,opts){
      ensure(only(opts,['etag','data']) && (opts.etag===null || typeof opts.etag==='string'),'PRIVATE_ETAG')
      let raw
      try{raw=encode(opts.data)}catch(err){safeError(err,'PRIVATE_INVALID')}
      return perform(target,{etag:opts.etag,raw})
    }
  }
}
export const {readPrivate,writePrivate}=createPrivateTransport()
