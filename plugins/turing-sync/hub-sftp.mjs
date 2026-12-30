// SFTP v3 over a pinned OpenSSH subsystem. No remote shell, batch
// commands or untrusted filename interpolation. One bounded request at a time.
import child from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {hubAddress} from './hub-address.mjs'
import {knownHosts} from './hub-git.mjs'
import {checkKey} from './hub-profile.mjs'
import {check} from './scan.mjs'

const network='SFTP_NETWORK',invalid='SFTP_TARGET',conflict='FOLDER_CONFLICT'
const u=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
const str=s=>Buffer.concat([u(Buffer.byteLength(s)),Buffer.from(s)])
const attr=mode=>Buffer.concat([u(4),u(mode)])
const offset=n=>Buffer.concat([u(0),u(n)])
const max=4*1024*1024
function reader(raw){
  let i=0
  function take(n){check(i+n<=raw.length,network);i+=n;return raw.subarray(i-n,i)}
  const num=()=>take(4).readUInt32BE()
  const string=()=>take(num())
  return {type:take(1)[0],num,string,remaining:()=>raw.length-i}
}
function channel(proc){
  let seq=0,buf=Buffer.alloc(0)
  const stream=proc.stdout[Symbol.asyncIterator]()
  async function fill(n){
    while(buf.length<n){
      const {done,value}=await stream.next()
      check(!done&&buf.length+value.length<=1024*1024,network)
      buf=Buffer.concat([buf,value])
    }
  }
  return async(type,...parts)=>{
    const payload=Buffer.concat([Buffer.from([type]),u(type===1?3:++seq),...parts])
    check(!proc.stdin.destroyed,network)
    proc.stdin.write(Buffer.concat([u(payload.length),payload]))
    await fill(4)
    const len=buf.readUInt32BE()
    check(len>=5&&len<=256*1024,network)
    await fill(len+4)
    const r=reader(buf.subarray(4,len+4))
    buf=buf.subarray(len+4)
    check(r.num()===(type===1?3:seq),network)
    if(r.type===101)r.status=r.num()
    check(r.status!==3,'SFTP_AUTH')
    return r
  }
}
async function session(config,proc,root){
  const send=channel(proc)
  const version=await send(1)
  check(version.type===2,network)
  let replace=false
  while(version.remaining()){
    const key=version.string().toString(),v=version.string().toString()
    if(key==='posix-rename@openssh.com'&&v==='1')replace=true
  }
  check(replace,invalid)
  async function status(...args){check((await send(...args)).status===0,conflict)}
  async function handle(type,name,fn,...args){
    const r=await send(type,str(name),...args)
    check(r.type===102,invalid)
    const h=str(r.string())
    try{return await fn(h)}finally{await status(4,h)}
  }
  function attributes(r,dir){
    const flags=r.num()
    let size
    if(flags&1){
      check(r.num()===0||dir,invalid)
      size=r.num()
    }
    if(flags&2){r.num();r.num()}
    check((flags&4)&&(r.num()&0xf000)===(dir?0x4000:0x8000),invalid)
    if(flags&8){r.num();r.num()}
    if(flags&0x80000000){
      const n=r.num()
      check(n<64,invalid)
      for(let i=0;i<n;i++){r.string();r.string()}
    }
    check(dir||size<=max,invalid)
    return size
  }
  async function verify(){
    let part=''
    for(const name of root.slice(1).split('/')){
      part+='/'+name
      const r=await send(7,str(part))
      check(r.status!==2,'SFTP_DIRECTORY')
      check(r.type===105,invalid)
      attributes(r,true)
    }
    const real=await send(16,str(root))
    check(real.type===104&&real.num()===1&&real.string().equals(Buffer.from(root)),invalid)
  }
  const file=name=>root+'/'+name,lock=str(file('.restart-hub.lock'))
  await verify()
  return {
    async empty(except){
      const allowed=new Set(['.','..',...except])
      return handle(11,root,async h=>{
        for(let j=0;j<6;j++){
          const r=await send(12,h)
          if(r.status===1)return true
          check(r.type===104,invalid)
          const count=r.num()
          if(count>allowed.size)return false
          for(let i=0;i<count;i++){
            const name=r.string().toString()
            if(!allowed.delete(name))return false
            r.string()
            attributes(r,name!==except[1])
          }
        }
        throw Error(invalid)
      })
    },
    async get(name){
      const target=file(name)
      const r=await send(7,str(target))
      if(r.status===2)return null
      check(r.type===105,invalid)
      const size=attributes(r,false)
      return handle(3,target,async h=>{
        const bytes=Buffer.alloc(size)
        for(let pos=0;pos<size;){
          const n=Math.min(size-pos,32768)
          const packet=await send(5,h,offset(pos),u(n))
          check(packet.type===103,network)
          const data=packet.string()
          check(data.length>0&&data.length<=n,network)
          data.copy(bytes,pos)
          pos+=data.length
        }
        check((await send(5,h,offset(size),u(1))).status===1,conflict)
        return bytes
      },u(1),u(0))
    },
    async acquire(){await verify();await status(14,lock,attr(0o700))},
    release(){return status(15,lock)},
    stage(name,bytes){
      return handle(3,file(name),async h=>{
        for(let pos=0;pos<bytes.length;pos+=32768){
          config.guard()
          await status(6,h,offset(pos),str(bytes.subarray(pos,pos+32768)))
        }
      },u(2|8|32),attr(0o600))
    },
    async commit(name,create){
      await verify()
      config.guard()
      const from=str(file(name)),to=str(file('hub.json'))
      if(create)await status(18,from,to)
      else await status(200,str('posix-rename@openssh.com'),from,to)
    },
    drop(name){return status(13,str(file(name)))}
  }
}
export async function withSftp(config,fn){
  const {host,user,port,folder}=hubAddress(config.url,'sftp')
  checkKey(config.keyPath)
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'restart-sftp-'))
  let proc,timer
  try{
    const pin=knownHosts(config,cwd)
    check(!/["%\r\n$]/.test(pin),invalid)
    const args=['-F','none','-o','BatchMode=yes','-o','IdentityAgent=none','-o','IdentitiesOnly=yes',
      '-o','PreferredAuthentications=publickey','-o','StrictHostKeyChecking=yes','-o','UpdateHostKeys=no',
      '-o','ConnectTimeout=10','-o','GlobalKnownHostsFile=none','-o','UserKnownHostsFile="'+pin+'"',
      '-p',String(port),'-i',config.keyPath.replaceAll('\\','/'),'-s',user+'@'+host,'sftp']
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SystemRoot|WINDIR|PATH|TEMP|TMP|USERPROFILE|HOME)$/i.test(k)))
    const bin=process.platform==='win32'?[path.join(env.SystemRoot||'C:\\Windows','System32/OpenSSH/ssh.exe'),
      path.join(process.env.ProgramFiles||'C:\\Program Files','Git/usr/bin/ssh.exe')].find(p=>fs.existsSync(p)):'/usr/bin/ssh'
    check(bin,network)
    config.guard()
    proc=child.spawn(bin,args,{cwd,env,windowsHide:true,stdio:['pipe','pipe','ignore']})
    proc.on('error',()=>proc.stdout.destroy())
    proc.stdin.on('error',()=>proc.stdout.destroy())
    timer=setTimeout(()=>proc.kill(),90000)
    return await fn(await session(config,proc,folder))
  }catch(e){
    if(e.code)throw Error(network)
    throw e
  }finally{
    clearTimeout(timer)
    proc?.kill()
    fs.rmSync(cwd,{recursive:true,force:true})
  }
}
