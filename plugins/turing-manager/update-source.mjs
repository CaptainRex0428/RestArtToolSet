import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {pluginId,versionOk,packageMeta,text,fingerprint,fold} from './installed.mjs'
import {validateManifest,compareVersion} from './requirements.mjs'

const {join}=path
const repo='CaptainRex0428/RestArtToolSet'
const listing='.agents/plugins/marketplace.json'
const run=promisify(execFile)
const valid=ok=>{if(!ok)throw Error('SOURCE')}
function entries(doc){
 valid(doc?.name==='restart-toolset'&&Array.isArray(doc.plugins)&&doc.plugins.length>0&&doc.plugins.length<=32)
 const ids=new Set()
 for(const item of doc.plugins){
  const id=item?.name
  valid(pluginId(id)&&!ids.has(id)&&item.source?.source==='local'&&item.source.path==='./plugins/'+id&&
    item.policy?.installation==='AVAILABLE'&&item.policy.authentication==='ON_INSTALL')
  ids.add(id)
 }
 return [...ids]
}
function describe(id,meta){
 valid(meta?.name===id&&versionOk(meta.version))
 const description=meta.interface?.shortDescription??meta.description??''
 valid(typeof description==='string'&&description.length<=2048)
 return {id,version:meta.version,description:description.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,240)}
}
export function gitPath(){
 for(const dir of (process.env.PATH||'').split(path.delimiter)){
  if(!path.isAbsolute(dir)||/^[/\\]{2}/.test(dir)||fold(path.resolve(dir))===fold(process.cwd()))continue
  try{
   const bin=join(dir,process.platform==='win32'?'git.exe':'git')
   if(fs.statSync(bin).isFile())return fs.realpathSync.native(bin)
  }catch{}
 }
 throw Error('GIT')
}
// Never expose Git stderr or command lines. Only a transient clone failure
// qualifies for a second read, not a local Git command or an install.
function failure(e,command){
 if(e.killed||e.code==='ABORT_ERR'||e.code==='ETIMEDOUT')return 'TIMEOUT'
 if(e.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')return 'SOURCE'
 if(typeof e.code==='string')return 'GIT'
 const msg=e.stderr||''
 if(/permission denied|access is denied|read-only file system|no space left|disk quota|could not create work tree|unable to create .*\.lock/i.test(msg))return 'STORAGE'
 if(command!=='clone')return command==='show'&&/does not exist in|exists on disk, but not in/i.test(msg)?'SOURCE':'FAILED'
 if(/certificate|cert_|sec_e_|unknown ca|self.signed|issuer|revocation|trust failure|public key|curl (?:51|60|77|90)\b/i.test(msg))return 'TLS'
 if(/repository .*not found|authentication failed|could not read username|requested URL returned error: 4\d\d|HTTP 4\d\d|proxy authentication/i.test(msg))return 'REMOTE'
 if(/remote branch .*not found/i.test(msg))return 'SOURCE'
 if(/timed out|timeout/i.test(msg))return 'TIMEOUT'
 if(/connection (?:reset|refused|aborted|closed)|failed to connect|could not resolve (?:host|proxy)|early EOF|unexpected EOF|empty reply|recv failure|send failure|HTTP\/2 stream .*not closed cleanly|SSL_ERROR_SYSCALL|failed to receive handshake|TLS connection was non-properly terminated|curl (?:18|52|55|56|92)\b/i.test(msg))return 'NETWORK'
 if(/schannel|SSL|TLS/i.test(msg))return 'TLS'
 return 'FAILED'
}
async function snapshot(dest,signal){
 const exe=gitPath()
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(PATH|SystemRoot|WINDIR|TMP|TEMP|TMPDIR|LANG)$/i.test(key)))
 const empty=join(path.dirname(dest),'empty')
 fs.mkdirSync(empty)
 Object.assign(env,{HOME:empty,USERPROFILE:empty,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(empty,'gitconfig'),
  GIT_ALLOW_PROTOCOL:'https',GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',GIT_LFS_SKIP_SMUDGE:'1',LC_ALL:'C'})
 // Do not inherit arbitrary Git rewrites, filters, cookies or credential helpers.
 // Only a pre-existing loopback proxy with no userinfo may be carried over.
 const url='https://github.com/'+repo+'.git'
 try{
  const proxy=(await run(exe,['config','--global','--get-urlmatch','http.proxy',url],
   {cwd:empty,signal,timeout:2000,maxBuffer:1024,windowsHide:true})).stdout.trim()
  if(/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}\/?$/i.test(proxy))env.HTTPS_PROXY=proxy
 }catch{}
 const git=async(cwd,...args)=>{
  if(signal?.aborted)throw Error('TIMEOUT')
  try{
   return (await run(exe,['-c','core.hooksPath='+empty,'-c','http.followRedirects=false','-c','credential.helper=',
    ...args],{cwd,env,signal,timeout:60000,maxBuffer:2_000_000,windowsHide:true})).stdout
  }catch(e){throw Error(failure(e,args[0]))}
 }
 await git(path.dirname(dest),'clone','--quiet','--template='+empty,'--no-checkout','--depth=1','--single-branch','--branch','main',
  '--no-tags','https://github.com/'+repo+'.git',dest)
 const revision=(await git(dest,'rev-parse','HEAD')).trim()
 valid(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(revision))
 const files=(await git(dest,'ls-tree','-rlz','HEAD')).split('\0').slice(0,-1)
 let total=0
 valid(files.length>0&&files.length<=4096)
 for(const line of files){
  const match=/^100(?:644|755) blob [0-9a-f]{40}(?:[0-9a-f]{24})? +(\d+)\t([^\x00-\x1f\\:]+)$/.exec(line)
  valid(match&&Number(match[1])<=4_000_000&&(total+=Number(match[1]))<=32_000_000&&
    match[2].split('/').every(p=>p&&!/[. ]$/.test(p)&&!/^\.git(?:attributes)?$/i.test(p)))
 }
 return {revision,git}
}
// Read JSON blobs from one immutable main snapshot, without checking out
// packages, importing modules, invoking plugin commands or following links.
export async function discover(signal=AbortSignal.timeout(30000)){
 try{return await discoverOnce(signal)}catch(e){
  if(signal.aborted)throw Error('TIMEOUT')
  if(e.message!=='NETWORK')throw e
  // A fresh directory and the original deadline; never reuse a partial clone.
  return discoverOnce(signal)
 }
}
async function discoverOnce(signal){
 if(signal.aborted)throw Error('TIMEOUT')
 const tmp=fs.mkdtempSync(join(os.tmpdir(),'restart-toolset-check-'))
 const dest=join(tmp,'main')
 try{
  const {revision,git}=await snapshot(dest,signal)
  const read=async file=>{
   const body=await git(dest,'show','HEAD:'+file)
   valid(Buffer.byteLength(body)<=65536)
   try{return JSON.parse(body.replace(/^\uFEFF/,''))}catch{throw Error('SOURCE')}
  }
  const ids=entries(await read(listing))
  const plugins=[]
  for(const id of ids)plugins.push(describe(id,await read('plugins/'+id+'/.codex-plugin/plugin.json')))
  return {revision,plugins}
 }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
export async function checkout(dest,revision,signal,crlf){
 const result=await snapshot(dest,signal)
 if(result.revision!==revision)throw Error('STALE')
 await result.git(dest,'-c','core.autocrlf='+(crlf?'true':'false'),'checkout','--force','main')
}
export function verifySnapshot(root,release){
 const ids=entries(JSON.parse(text(join(root,listing),65536)))
 valid(ids.length===release.plugins.length)
 return ids.map((id,index)=>{
  const dir=join(root,'plugins',id)
  const meta=packageMeta(dir,id)
  const item=describe(id,meta)
  valid(JSON.stringify(item)===JSON.stringify(release.plugins[index]))
  const req=validateManifest(JSON.parse(text(join(dir,'requirements.json'),65536)),id,item.version)
  const min=req.requirements.find(r=>r.id==='node')?.minVersion
  valid(!min||compareVersion(process.versions.node,min)==='ready')
  return {...item,hash:fingerprint(dir)}
 })
}
