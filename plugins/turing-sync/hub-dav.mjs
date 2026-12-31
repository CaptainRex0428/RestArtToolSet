import https from 'node:https'
import child from 'node:child_process'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {check,hash} from './scan.mjs'
import {decode,encodeHub} from './hub-git.mjs'
import {credentialTarget,hubAddress} from './hub-address.mjs'

const limit=4*1024*1024
const valid=value=>typeof value==='string'&&value.length>0&&value.length<=8192&&!/[\x00-\x1f\x7f]/.test(value)

// Only use a generic credential named for the exact normalized Hub resource.
// The script is fixed. The lookup key goes in via stdin, the authorization
// value stays on a private pipe. Never emit child diagnostics or its output.
const readCredential=String.raw`
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class LocalHub {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
 struct Credential {
   public uint Flags, Type;
   public IntPtr TargetName, Comment;
   public long LastWritten;
   public uint CredentialBlobSize;
   public IntPtr CredentialBlob;
   public uint Persist, AttributeCount;
   public IntPtr Attributes, TargetAlias, UserName;
 }
 [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
 static extern bool CredReadW(string target,uint type,uint flags,out IntPtr ptr);
 [DllImport("advapi32.dll")] static extern void CredFree(IntPtr ptr);
 public static string Header(string target) {
   IntPtr ptr;
   if(!CredReadW(target,1,0,out ptr))return "";
   try {
     Credential c=(Credential)Marshal.PtrToStructure(ptr,typeof(Credential));
     if(c.Type!=1||c.CredentialBlobSize==0||c.CredentialBlobSize>2560||c.CredentialBlobSize%2!=0||
        !String.Equals(Marshal.PtrToStringUni(c.TargetName),target,StringComparison.Ordinal))return "";
     string u=Marshal.PtrToStringUni(c.UserName),p=Marshal.PtrToStringUni(c.CredentialBlob,(int)c.CredentialBlobSize/2);
     if(String.IsNullOrEmpty(u)||u.Contains(":")||String.IsNullOrEmpty(p))return "";
     foreach(char ch in u+p)if(char.IsControl(ch))return "";
     return Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(u+":"+p));
   }finally{CredFree(ptr);}
 }
}
'@
[Console]::Write([LocalHub]::Header([Console]::ReadLine()))
`
function windowsHeader(target){
  const root=process.env.SystemRoot
  check(process.platform==='win32'&&root&&/^[A-Z]:\\[^"<>|?*]+$/i.test(root),'DAV_AUTH')
  const bin=path.join(root,'System32/WindowsPowerShell/v1.0/powershell.exe')
  const result=child.spawnSync(bin,['-NoLogo','-NoProfile','-NonInteractive','-Command',readCredential],{
    windowsHide:true,timeout:12000,maxBuffer:16384,encoding:'utf8',input:target+'\r\n',cwd:path.dirname(bin),
    env:{SystemRoot:root,WINDIR:root,PATH:path.join(root,'System32'),TEMP:process.env.TEMP,TMP:process.env.TMP}})
  check(result.status===0&&typeof result.stdout==='string'&&/^[A-Za-z0-9+/]+={0,2}$/.test(result.stdout),'DAV_AUTH')
  return result.stdout
}
export function davAuth({url,credentialRef,provider='webdav'},env=process.env,lookup=windowsHeader){
  const target=credentialTarget(url,credentialRef,provider)
  const base=(provider==='api'?'RTA_API_':'RTA_HUB_')+credentialRef+'_'
  const [address,user,password]=['URL','USER','PASSWORD'].map(k=>env[base+k])
  try{
    if([address,user,password].every(x=>x===undefined))return 'Basic '+lookup(target)
    check(valid(user)&&!user.includes(':')&&valid(password)&&hubAddress(address,provider).url===url,'DAV_AUTH')
    return 'Basic '+Buffer.from(user+':'+password).toString('base64')
  }catch{throw Error('DAV_AUTH')}
}
function request(config,method='GET',conditions={},body,beforeSend=config.guard){
  config.guard()
  const headers={Accept:'application/json','Cache-Control':'no-cache',...conditions}
  if(config.provider!=='api'||config.credentialRef)headers.Authorization=davAuth(config)
  if(body){
    headers['Content-Type']=method==='PROPFIND'?'application/xml; charset=utf-8':'application/json'
    headers['Content-Length']=String(Buffer.byteLength(body))
  }
  beforeSend()
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(Error('DAV_NETWORK'))
    const url=method==='PROPFIND'?new URL('.',config.url).href:config.url
    const req=https.request(url,{method,headers,agent:false,rejectUnauthorized:true},res=>{
      const chunks=[]
      let size=0
      res.on('data',chunk=>{
        size+=chunk.length
        if(size>limit){reject(Error('DAV_FORMAT'));req.destroy(Error('DAV_FORMAT'))}
        else chunks.push(chunk)
      })
      res.on('error',fail)
      res.on('end',()=>{
        const status=res.statusCode
        if(!res.complete||size>limit)return fail()
        if(res.headersDistinct?.etag?.length>1)return reject(Error('DAV_CONFLICT'))
        if(config.discover){
          if(![200,401,404].includes(status)||res.headers['x-restart-hub']!=='1')return reject(Error('API_TARGET'))
          return resolve({status})
        }
        if([401,403].includes(status))return reject(Error('DAV_AUTH'))
        if([409,423,428].includes(status))return reject(Error('DAV_CONFLICT'))
        if(status>=300&&status<400)return reject(Error('DAV_TARGET'))
        if(config.provider==='api'&&[200,404].includes(status)&&method==='GET'&&res.headers['x-restart-hub']!=='1')return reject(Error('API_TARGET'))
        resolve({status,etag:res.headers.etag,body:Buffer.concat(chunks)})
      })
    })
    const timer=setTimeout(()=>req.destroy(Error('DAV_NETWORK')),15000)
    req.on('close',()=>clearTimeout(timer))
    req.on('error',fail)
    req.end(body)
  }).catch(err=>{
    if(['DAV_FORMAT','DAV_CONFLICT','DAV_AUTH','DAV_TARGET','API_TARGET'].includes(err.message))throw err
    throw Error('DAV_NETWORK')
  })
}
function strong(tag){
  check(typeof tag==='string'&&/^"[a-zA-Z0-9._:+/=-]{1,240}"$/.test(tag),'DAV_CONFLICT')
  return tag
}
async function read(config){
  if(config.provider==='api'&&config.credentialRef)await request({...config,credentialRef:'',discover:true})
  const result=await request(config)
  if(result.status===404){
    if(config.provider==='api')return null
    const parent=await request(config,'PROPFIND',{Depth:'0',Accept:'application/xml'},
      '<D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/></D:prop></D:propfind>')
    const xml=parent.body.toString('utf8')
    check(parent.status===207&&xml.length<=65536&&!/<!/i.test(xml)&&
      (xml.match(/<(?:[\w.-]+:)?response(?:\s|>)/gi)||[]).length===1,'DAV_DIRECTORY')
    // A successful unrelated property must not mask a missing or denied collection.
    const props=xml.split(/<(?:[\w.-]+:)?propstat(?:\s[^>]*)?>/i).slice(1)
      .map(part=>part.split(/<\/(?:[\w.-]+:)?propstat>/i)[0])
    const type=props.find(part=>/<(?:[\w.-]+:)?resourcetype(?:\s|>)/i.test(part))
    check(!type||!/<(?:[\w.-]+:)?status>\s*HTTP\/[\d.]+ (?:401|403)(?:\s|<)/i.test(type),'DAV_AUTH')
    check(type&&/<(?:[\w.-]+:)?collection(?:\s[^>]*)?\/?>/i.test(type)&&
      /<(?:[\w.-]+:)?status>\s*HTTP\/[\d.]+ 200(?:\s|<)/i.test(type),'DAV_DIRECTORY')
    return null
  }
  check(result.status===200,'DAV_NETWORK')
  const etag=strong(result.etag)
  try{
    const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(result.body)
    return {etag,raw,head:hash(raw),items:decode(raw)}
  }catch{throw Error('DAV_FORMAT')}
}
async function put(config,prior,items,guard,approved){
  const raw=encodeHub(items,prior?.items.catalog,approved)
  decode(raw)
  // Require a failed read precondition before updating an existing resource.
  // No pre-flight write, downgrade, redirect or retry after an ambiguous PUT.
  if(prior){
    const test=await request(config,'GET',{'If-Match':'"invalid-'+randomUUID()+'"'})
    check(test.status===412,'DAV_CONFLICT')
  }
  const headers=prior?{'If-Match':prior.etag}:{'If-None-Match':'*'}
  const result=await request(config,'PUT',headers,raw,guard)
  check(prior?[200,204].includes(result.status):result.status===201,'DAV_CONFLICT')
  const stored=await read(config)
  check(stored&&stored.raw===raw&&(!prior||prior.etag!==stored.etag)&&
    (result.etag===undefined||strong(result.etag)===stored.etag),'DAV_CONFLICT')
  config.guard()
  return stored.head
}
export async function probeDav(config){
  const resource=await read(config)
  return {profile:config.profile,branches:0,tags:0,empty:!resource,hub:!!resource}
}
export async function bootstrapDav(config){
  check(!await read(config),'DAV_CONFLICT')
  const head=await put(config,null,[],config.guard)
  return {profile:config.profile,branch:config.branch,head}
}
export async function withDav(config,task){
  const prior=await read(config)
  check(prior,'HUB_INDEX_MISSING')
  return task(prior.head,prior.items,async(items,guard,unused,approved)=>({head:await put(config,prior,items,guard,approved),written:true}))
}
