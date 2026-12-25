// Extract only already approved, hash-locked release files. No script engine,
// installer, shell, symlink, or supplied command is part of this adapter.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {crc32,inflateRawSync} from 'node:zlib'
import {check,folder,stat} from './tool-store.mjs'
import {artifactUrl} from './tool-recipes.mjs'

const maximum=160_000_000
const diskLimit=1_000_000_000
const valid=value=>check(value,'INSTALL_VERIFY')
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const hosts=['github.com','objects.githubusercontent.com','release-assets.githubusercontent.com','github-releases.githubusercontent.com']
export async function fetchAsset(record,pin){
  const signal=AbortSignal.timeout(180_000)
  let url=new URL(artifactUrl(record,pin))
  for(let hops=0;hops<5;hops++){
    check(url.protocol==='https:'&&hosts.includes(url.hostname)&&!url.port&&!url.username&&!url.password,'INSTALL_DOWNLOAD')
    const result=await fetch(url,{redirect:'manual',credentials:'omit',signal,headers:{accept:'application/octet-stream'}})
    if([301,302,303,307,308].includes(result.status)){
      await result.body?.cancel()
      const dest=result.headers.get('location')
      check(!!dest,'INSTALL_DOWNLOAD')
      url=new URL(dest,url)
      continue
    }
    check(result.status===200&&result.body&&Number(result.headers.get('content-length')??0)<=maximum,'INSTALL_DOWNLOAD')
    const chunks=[]
    let bytes=0
    for await(const part of result.body){
      check((bytes+=part.length)<=maximum,'INSTALL_DOWNLOAD')
      chunks.push(part)
    }
    return Buffer.concat(chunks,bytes)
  }
  throw Error('INSTALL_DOWNLOAD')
}

function member(name){
  valid(name.length<=230&&name.split('/').every(p=>p.length&&p!=='.'&&p!=='..'&&!/[. ]$/.test(p)&&
    !/[\x00-\x1f\x7f-\x9f<>:"\\|?*]/.test(p)&&!/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p)))
}
// Read the central directory to support archives with data descriptors.
// Only regular files and directories in a single non-ZIP64 archive are allowed.
function extract(zip,dest,entry){
  const u32=i=>zip.readUInt32LE(i),u16=i=>zip.readUInt16LE(i)
  let end=zip.length-22
  for(;end>=0&&end>=zip.length-65557;end--){
    if(u32(end)===0x06054b50&&end+22+u16(end+20)===zip.length)break
  }
  valid(end>=0&&u32(end)===0x06054b50&&u32(end+4)===0&&u16(end+8)===u16(end+10))
  const count=u16(end+10)
  let pos=u32(end+16),total=0
  valid(count>0&&count<=10000&&pos+u32(end+12)===end)
  const start=pos,rows=[],used=new Set()
  const decoder=new TextDecoder('utf-8',{fatal:true})
  for(let i=0;i<count;i++){
    valid(pos+46<=end&&u32(pos)===0x02014b50)
    const flags=u16(pos+8),method=u16(pos+10),crc=u32(pos+16)
    const packed=u32(pos+20),size=u32(pos+24),n=u16(pos+28),offset=u32(pos+42)
    const kind=u32(pos+38)>>>28
    valid(!(flags&1)&&[0,8].includes(method)&&[0,4,8].includes(kind)&&u16(pos+34)===0&&
      offset+30<start&&u32(offset)===0x04034b50&&u16(offset+8)===method&&u16(offset+6)===flags&&n===u16(offset+26))
    valid((total+=size)<=diskLimit&&size<=390_000_000)
    const bytes=zip.subarray(pos+46,pos+46+n)
    valid(bytes.equals(zip.subarray(offset+30,offset+30+n)))
    const name=decoder.decode(bytes)
    pos+=46+n+u16(pos+30)+u16(pos+32)
    const dir=name.endsWith('/')
    const relative=dir?name.slice(0,-1):name
    member(relative)
    valid(!used.has(relative.toLowerCase()))
    used.add(relative.toLowerCase())
    if(dir){valid(!size);continue}
    const at=offset+30+n+u16(offset+28)
    valid(kind!==4&&at+packed<=start)
    rows.push({name:relative,method,crc,size,at,packed})
  }
  valid(pos===end)
  // Accept either the expected tree or a single wrapper directory.
  let prefix=''
  if(!rows.some(r=>r.name===entry)){
    prefix=rows[0]?.name.split('/')[0]+'/'
    valid(rows.every(r=>r.name.startsWith(prefix)))
  }
  valid(rows.some(r=>r.name===prefix+entry))
  for(const r of rows){
    const file=path.join(dest,r.name.slice(prefix.length))
    const bytes=zip.subarray(r.at,r.at+r.packed)
    const data=r.method===0?bytes:inflateRawSync(bytes,{maxOutputLength:Math.max(1,r.size)})
    valid(data.length===r.size&&crc32(data)===r.crc)
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700})
    folder(path.dirname(file))
    fs.writeFileSync(file,data,{flag:'wx',mode:r.name===prefix+entry?0o700:0o600})
  }
}
export function materialize(dest,pin,bytes){
  valid(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=maximum&&
    (!pin.bytes||bytes.length===pin.bytes)&&sha(bytes)===pin.sha256)
  valid(!stat(dest))
  folder(path.dirname(dest))
  fs.mkdirSync(dest,{mode:0o700})
  if(pin.format==='file'){
    const file=path.join(dest,pin.entry)
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700})
    folder(path.dirname(file))
    fs.writeFileSync(file,bytes,{flag:'wx',mode:0o700})
  }else extract(bytes,dest,pin.entry)
  return treeHash(dest,pin.entry)
}
export function treeHash(dir,entry){
  folder(dir)
  const hash=createHash('sha256')
  let count=0,total=0,found=false
  function walk(parent,depth){
    valid(depth<=20)
    for(const name of fs.readdirSync(parent).sort()){
      const file=path.join(parent,name),rel=path.relative(dir,file).split(path.sep).join('/')
      const s=fs.lstatSync(file)
      valid(++count<=20000&&!s.isSymbolicLink())
      member(rel)
      if(s.isDirectory()){
        hash.update(JSON.stringify([rel,'dir']))
        walk(file,depth+1)
      }else{
        valid(s.isFile()&&s.nlink===1&&(total+=s.size)<=diskLimit&&s.size<=390_000_000)
        const data=fs.readFileSync(file)
        valid(data.length===s.size)
        hash.update(JSON.stringify([rel,data.length])).update(data)
        if(rel===entry&&s.size>0)found=true
      }
    }
  }
  walk(dir,0)
  valid(found)
  return hash.digest('hex')
}
