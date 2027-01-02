import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import https from 'node:https'
import {createHash,randomBytes} from 'node:crypto'
import {gunzipSync} from 'node:zlib'

const check=(ok,why='INVALID')=>{if(!ok)throw Error(why)}
const sha=b=>createHash('sha256').update(b).digest('hex')
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const decode=b=>new TextDecoder('utf8',{fatal:true}).decode(b)
const max=64*1024*1024,metadata=256*1024
const scripts=new Set([
 // RestArt workflow template gallery, audited static build.
 '5bc3accd4b3ac60e425f9f52fa6f40dbe6175836e62019ff110de72cfb42f5e1',
 '31ab5ddd69506040dae753b1a7ca4c89ee2d9c29cfbfb07779cfe34660c5740a',
 '7a449a39e853a6ceecb4be4f2e25defac405419d2131e3f58568ca590d1a8283',
 '5b9df8e86611771f1023e6f0dea0527b59f625e7dc7cc848cf6e465c897543a4',
 '4ecb5362ddfae0dc2007db7824af258070ef8a6f2f4178578b61ebf09e6e8a37',
 // RestArt native workflows, audited static build.
 'e948223fa597eaf57dbc62b15fe35ccfe7b1099ddc7d0224a812a3e859167e12',
 '2407ca3dea9de14b349d1076b8ccb747b73e39a78160fed97187a701a08f143c',
 '4cc46826bae5f033ba71c0539ac67a6429f78af3fc508e8e7efb6d2c88fbef9f',
 'a491bf6b37f138a7b866b1439641088262c980c8add22afe6803c5d28d958a33',
 'e87694cf2e67c9a70f3e27ff5ec6f80a415902b4bc479c7c5236f6d6343b2c3e',
 // Hub n8n handoff, audited static build.
 '8e50f217551083152ec45a998384a281a1c0aaf96563c972575391800564cec1',
 '8f4415a6dc99344df3148cafcccb280124edde2107c039668cca606575818b3b',
 'bd805762d2a50cec3b4a48c9241f2ede7fb6937c6cb1090a373a810a2fcff443',
 '9bb08ae90f6cf082e243ea3f1b9242f7f8e0f5435c7abfa212b8273d8a3a75b6',
 // Hub canvas editor, audited static build.
 '296bc74facaf4849af90130052706c4e490be0f1cc0b3d06fa161e9eed9a8ac5',
 '987fe79160b9836c49a789774c2dff997b2c4a4597483cb51b6554c8b83c8eef',
 'ea2e2b2b2dad27f9f76d3e7c67ee49b2723f2ef8490f20c3243bc1c9b8ac9169',
 '9b9b962aefb5780dcbeddced6e7deac8bd0781d7e01ef8938ef0ac64ba7ff508',
 // Reviewed workflow Hub entry points and their two imported chunks.
 // Pin the complete script bytes, never filenames or a remote manifest.
 'e68f714c2a4d42215f756b7b7af78d502aa67a5d364b9b062001d24b4c7705b5',
 'ed9fd71181486566ca174fbaa0b2999f17c61b073072f829f6e7e56ad6bab928',
 'd6835fd1fafcba1e0d311ece32db293c609d985cbb9182110e57f7ba01027811',
 '8c3c753aae7f8c230739859230de5624fd2442fc6082424ae3a50b74e3700889',
 '8c8d4b4e9b0ca3f93b18643a356130fbaf96ab65bba272c6f1272ec181e74917',
 'f4e2b859489122e9f5d7573f21496458b87f63fc9bafb264e9fa5d05a9383039',
 '59a4cfaf91202b14da8a3643aee57d711d9b5706385a1605f46b2d6d07d14036',
 '68da06e116c70301f7c0d31b06c17f9fa19d8e6698d5eb20a8e508a07910b8d9'
])
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.json':'application/json',
 '.svg':'image/svg+xml','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp',
 '.gif':'image/gif','.avif':'image/avif','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf'}
function mime(name){
 check(typeof name==='string'&&name.length<=1024&&/^\/(?:_astro\/|blog\/|hub\/(?:index\.(?:html|json)$|pages\/)|favicon\.svg$)/.test(name))
 for(const part of name.slice(1).split('/')){
  const value=decodeURIComponent(part)
  check(value&&encodeURIComponent(value)===part&&!/^[.]|[/\\:%?#\x00-\x1f\x7f]/.test(value))
 }
 const ext=path.posix.extname(name).toLowerCase()
 check(Object.hasOwn(types,ext))
 if(ext==='.js'||ext==='.css')check(name.startsWith('/_astro/'))
 if(ext==='.json')check(name==='/hub/index.json')
 if(ext==='.html')check(!name.startsWith('/_astro/'))
 return types[ext]
}

function manifest(bytes,head){
 check(bytes.length<=metadata&&hex(head))
 const data=JSON.parse(decode(bytes))
 const {schema,version,files,bundle}=data
 check(schema===1&&Array.isArray(files)&&files.length>0&&files.length<=1024&&
  version===sha(JSON.stringify(files))&&hex(bundle.sha256)&&Number.isSafeInteger(bundle.size)&&bundle.size>0&&bundle.size<=max)
 let total=0,last=''
 for(const entry of files){
  const {path:name,size,sha256}=entry
  check(typeof name==='string'&&name>last&&Number.isSafeInteger(size)&&size>0&&size<=12*1024*1024&&hex(sha256))
  last=name
  if(mime(name)==='text/javascript')check(scripts.has(sha256),'SCRIPT')
  check((total+=size)<=max)
 }
 check(files.some(f=>f.path==='/hub/index.html')&&files.some(f=>f.path==='/hub/index.json'&&f.sha256===head),'MISMATCH')
 return {...data,total}
}

// Treat manifest paths exclusively as URL keys. No path from a remote archive
// is ever joined to the local filesystem, imported or executed by Node.
function unpack(data,bytes){
 check(data.bundle.size===bytes.length&&data.bundle.sha256===sha(bytes))
 const raw=gunzipSync(bytes,{maxOutputLength:data.total})
 check(raw.length===data.total)
 const assets=new Map()
 let pos=0
 for(const {path:name,size,sha256} of data.files){
  const body=raw.subarray(pos,pos+=size)
  check(sha(body)===sha256)
  const type=mime(name)
  if(type==='text/html'){
   const html=decode(body)
   check(!/<meta\b[^>]*http-equiv\s*=/i.test(html),'INVALID')
  }
  assets.set(name,{type,body})
 }
 return {version:data.version,assets}
}

function directory(profile,head,create){
 check(/^github-[a-f0-9]{64}$/.test(profile)&&hex(head))
 const root=process.env.CODEX_HOME||path.join(os.homedir(),'.codex')
 check(path.isAbsolute(root)&&!/^[/\\]{2}/.test(root))
 const dir=path.resolve(root,'.restart-toolset-hub',sha(profile),head)
 let current=path.parse(dir).root
 for(const part of dir.slice(current.length).split(path.sep)){
  current=path.join(current,part)
  if(create&&!fs.lstatSync(current,{throwIfNoEntry:false}))fs.mkdirSync(current,{mode:0o700})
  const info=fs.lstatSync(current)
  check(info.isDirectory()&&!info.isSymbolicLink())
 }
 check(path.relative(dir,fs.realpathSync.native(dir))==='')
 return dir
}
function read(file,limit){
 const info=fs.lstatSync(file)
 check(info.isFile()&&info.nlink===1&&info.size<=limit)
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
 try{
  const current=fs.fstatSync(fd)
  check(current.isFile()&&current.ino===info.ino&&current.dev===info.dev&&current.size===info.size&&current.nlink===1)
  const buf=Buffer.alloc(current.size+1)
  let offset=0,n
  while(offset<buf.length&&(n=fs.readSync(fd,buf,offset,buf.length-offset,null)))offset+=n
  check(offset===current.size)
  return buf.subarray(0,offset)
 }finally{fs.closeSync(fd)}
}
function save(dir,name,data){
 const tmp=path.join(dir,randomBytes(16).toString('hex')+'.tmp')
 const target=path.join(dir,name)
 const info=fs.lstatSync(target,{throwIfNoEntry:false})
 check(!info||info.isFile()&&info.nlink===1)
 fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600,flush:true})
 try{fs.renameSync(tmp,target)}
 finally{fs.rmSync(tmp,{force:true})}
}
export function cachedSite(profile,head){
 try{
  const dir=directory(profile,head,false)
  const version=decode(read(path.join(dir,'active'),64))
  check(hex(version))
  const file=read(path.join(dir,version+'.dat'),max+metadata+4)
  const offset=file.readUInt32BE(0)+4
  const data=manifest(file.subarray(4,offset),head)
  check(version===data.version)
  return unpack(data,file.subarray(offset))
 }catch{return null}
}

function get(url,limit,signal){
 return new Promise((resolve,reject)=>{
  const fail=()=>reject(Error('NETWORK'))
  const req=https.get(url,{signal,agent:false,rejectUnauthorized:true,
   headers:{'Accept-Encoding':'identity','Cache-Control':'no-cache'}},async res=>{
   try{
    check(res.statusCode===200&&(!res.headers['content-encoding']||res.headers['content-encoding']==='identity'),'NETWORK')
    const chunks=[]
    let size=0
    for await(const buf of res){
     check((size+=buf.length)<=limit)
     chunks.push(buf)
    }
    check(res.complete!==false,'NETWORK')
    resolve(Buffer.concat(chunks))
   }catch(e){reject(e);res.destroy()}
  })
  req.on('error',fail)
 })
}
export async function downloadSite({profile,site,head},recheck){
 try{
  check(typeof site==='string'&&/^https:\/\/[a-z0-9][a-z0-9-]{0,38}\.github\.io\/hub\/$/.test(site)&&hex(head))
  const signal=AbortSignal.timeout(180000)
  const bytes=await get(site+'offline-manifest.json',metadata,signal)
  const data=manifest(bytes,head)
  await recheck()
  if(cachedSite(profile,head)?.version===data.version)return 'current'
  const bundle=await get(site+'offline-bundle.bin',data.bundle.size,signal)
  unpack(data,bundle)
  await recheck()
  const dir=directory(profile,head,true)
  const prefix=Buffer.alloc(4)
  prefix.writeUInt32BE(bytes.length)
  save(dir,data.version+'.dat',Buffer.concat([prefix,bytes,bundle]))
  save(dir,'active',data.version)
  return 'updated'
 }catch(e){
  if(e.message==='STALE')throw e
  return ['SCRIPT','NETWORK','MISMATCH'].includes(e.message)?e.message:'INVALID'
 }
}
