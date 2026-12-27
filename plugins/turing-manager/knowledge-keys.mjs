import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'

const check=(ok,code='KNOWLEDGE_KEY_UNSAFE')=>{if(!ok)throw Error(code)}
const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false})
const inside=(base,file)=>{
 const rel=path.relative(base,file)
 return !rel||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep))
}
const win=process.platform==='win32'
function keygen(args){
 const file=win?'C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe':'/usr/bin/ssh-keygen'
 check(stat(file)?.isFile()&&path.relative(file,fs.realpathSync.native(file))==='','KNOWLEDGE_OPENSSH')
 try{
  // No agent, inherited askpass helper, shell or interactive overwrite prompt.
  return execFileSync(file,args,{cwd:path.dirname(file),timeout:10000,windowsHide:true,
   stdio:['ignore','pipe','ignore'],encoding:'utf8',maxBuffer:8192,
   env:{SSH_ASKPASS_REQUIRE:'never',...(win?{SystemRoot:'C:\\Windows',ProgramData:process.env.ProgramData||'C:\\ProgramData',USERPROFILE:os.homedir()}:{HOME:os.homedir()})}})
 }catch{throw Error('KNOWLEDGE_KEY_UNSAFE')}
}
function target({host,port,ssh}){
 check(ssh&&/^[a-z0-9.-]{1,253}$/i.test(host)&&Number.isInteger(port)&&port>0&&port<=65535)
 const home=os.homedir()
 check(path.isAbsolute(home)&&!/^[/\\]{2}/.test(home)&&!inside(os.tmpdir(),home))
 check(!/(^|[/\\])(?:\.git|\.codex|OneDrive(?: - [^\\/]+)?|BaiduSync(?:disk)?|Dropbox|iCloud Drive|Google Drive)(?:[/\\]|$)/i.test(home))
 const identity=host.toLowerCase()+':'+port
 const folder='host-'+createHash('sha256').update(identity).digest('hex')
 const dir=path.join(home,'.ssh','restart-toolset',folder)
 for(let p=dir;;p=path.dirname(p)){
  check(!stat(path.join(p,'.git')))
  if(path.dirname(p)===p)break
 }
 return {home,dir,file:path.join(dir,'id_ed25519'),comment:'RestArtToolSet:'+identity}
}
function directories({home,dir},create=false){
 for(const p of [home,path.join(home,'.ssh'),path.dirname(dir),dir]){
  let info=stat(p)
  if(!info){
   if(!create)return false
   check(p!==home)
   fs.mkdirSync(p,{mode:0o700})
   info=stat(p)
  }else if(create&&p===dir)throw Error('STALE')
  check(info.isDirectory()&&!info.isSymbolicLink()&&path.relative(p,fs.realpathSync.native(p))==='')
  if(!win&&p!==home)check(info.uid===process.getuid()&&!(info.mode&0o022))
 }
 return true
}
export function reservedPath(file){
 const base=path.join(os.homedir(),'.ssh','restart-toolset')
 return inside(base,path.resolve(file))||!!stat(file)&&inside(base,fs.realpathSync.native(file))
}
export function standardPath(address){
 return target(address).file
}
function inspect({file,comment}){
 for(const p of [file,file+'.pub']){
  const info=stat(p)
  check(info?.isFile()&&info.nlink===1&&info.size>0&&info.size<8192)
  if(!win)check(info.uid===process.getuid()&&!(info.mode&(p===file?0o077:0o022)))
 }
 // Only OpenSSH opens the private file. Never forward stderr, filenames or comments.
 const publicKey=fs.readFileSync(file+'.pub','utf8').trim()
 const [kind,blob,label,...rest]=publicKey.split(' ')
 check(kind==='ssh-ed25519'&&label===comment&&!rest.length&&/^[A-Za-z0-9+/]{68}$/.test(blob))
 const derived=keygen(['-y','-P','','-f',file]).trim().split(/\s+/)
 check(derived[0]===kind&&derived[1]===blob&&derived[2]===comment)
 const fingerprint='SHA256:'+createHash('sha256').update(Buffer.from(blob,'base64')).digest('base64').replace(/=+$/,'')
 return {publicKey,fingerprint}
}
export function dedicatedKey(address,create=false){
 try{
  const dest=target(address)
  if(!directories(dest,create))return null
  if(create){
   check(!stat(dest.file)&&!stat(dest.file+'.pub'),'STALE')
   keygen(['-q','-t','ed25519','-N','','-C',dest.comment,'-f',dest.file])
  }
  return inspect(dest)
 }catch(e){
  if(['STALE','KNOWLEDGE_OPENSSH'].includes(e.message))throw e
  throw Error('KNOWLEDGE_KEY_UNSAFE')
 }
}
