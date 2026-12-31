import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {check,hash} from './scan.mjs'
import {decode,encodeHub} from './hub-git.mjs'
import {withSftp} from './hub-sftp.mjs'

const limit=4*1024*1024,conflict='FOLDER_CONFLICT',invalid='FOLDER_TARGET'
const index='hub.json',lock='.restart-hub.lock'
function localStore(root){
  function verify(){
    const start=path.parse(root).root
    let dir=start
    for(const part of root.slice(start.length).split(path.sep)){
      dir=path.join(dir,part)
      check(fs.lstatSync(dir).isDirectory(),invalid)
    }
    check(path.relative(root,fs.realpathSync.native(root))==='',invalid)
  }
  function file(name){verify();return path.join(root,name)}
  return {
    empty(except){
      verify()
      const dir=fs.opendirSync(root)
      try{
        for(let ent;(ent=dir.readSync());)if(!except.includes(ent.name))return false
        return true
      }finally{dir.closeSync()}
    },
    get(name){
      const target=file(name)
      const info=fs.lstatSync(target,{throwIfNoEntry:false})
      if(!info)return null
      check(info.isFile()&&info.nlink===1&&info.size<=limit,invalid)
      const fd=fs.openSync(target,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
      try{
        const current=fs.fstatSync(fd)
        check(current.isFile()&&current.dev===info.dev&&current.ino===info.ino&&current.nlink===1&&current.size===info.size,invalid)
        const bytes=Buffer.alloc(info.size+1)
        let count=0,n
        while(count<bytes.length&&(n=fs.readSync(fd,bytes,count,bytes.length-count,null)))count+=n
        check(count===info.size,conflict)
        return bytes.subarray(0,count)
      }finally{fs.closeSync(fd)}
    },
    acquire(){fs.mkdirSync(file(lock),{mode:0o700})},
    release(){fs.rmdirSync(file(lock))},
    stage(name,bytes){fs.writeFileSync(file(name),bytes,{flag:'wx',flush:true,mode:0o600})},
    commit(name,create){
      if(create){
        // Never replace a concurrent creator. A hard link also prevents partial reads.
        fs.linkSync(file(name),file(index))
        fs.unlinkSync(file(name))
      }else fs.renameSync(file(name),file(index))
    },
    drop(name){fs.unlinkSync(file(name))}
  }
}
async function using(config,fn){
  config.guard()
  try{
    return config.provider==='sftp'?await withSftp(config,fn):await fn(localStore(config.url))
  }catch(e){
    if(typeof e.code==='string'&&/^E[A-Z]+$/.test(e.code))
      throw Error(e.code==='EEXIST'?conflict:e.code==='ENOENT'?'FOLDER_MISSING':
        ['EACCES','EPERM'].includes(e.code)?'FOLDER_AUTH':'FOLDER_NETWORK')
    throw e
  }
}
async function read(store,except=[]){
  const bytes=await store.get(index)
  if(bytes===null){
    check(await store.empty(except),conflict)
    return null
  }
  try{
    const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
    return {head:hash(raw),items:decode(raw)}
  }catch{throw Error('FOLDER_FORMAT')}
}
async function put(store,prior,items,guard,beforeWrite=guard,approved){
  const raw=encodeHub(items,prior?.items.catalog,approved),bytes=Buffer.from(raw)
  decode(raw)
  const tmp='.restart-'+randomUUID()+'.tmp'
  guard()
  await store.acquire()
  let staged=false
  try{
    check((await read(store,[lock]))?.head===prior?.head,conflict)
    beforeWrite()
    await store.stage(tmp,bytes)
    staged=true
    check((await store.get(tmp))?.equals(bytes),conflict)
    check((await read(store,[lock,tmp]))?.head===prior?.head,conflict)
    guard()
    await store.commit(tmp,!prior)
    staged=false
    const result=await read(store)
    check(result?.head===hash(raw),conflict)
    return result.head
  }finally{
    try{if(staged)await store.drop(tmp)}finally{await store.release()}
  }
}
export function probeFolder(config){
  return using(config,async store=>{
    const result=await read(store)
    return {profile:config.profile,branches:0,tags:0,hub:!!result,empty:!result}
  })
}
export function bootstrapFolder(config){
  return using(config,async store=>{
    check(!await read(store),conflict)
    const head=await put(store,null,[],config.guard)
    config.guard()
    return {profile:config.profile,branch:config.branch,head}
  })
}
export function withFolder(config,task){
  return using(config,async store=>{
    const prior=await read(store)
    check(prior,'HUB_INDEX_MISSING')
    return task(prior.head,prior.items,async(items,beforeWrite,guard=config.guard,approved)=>{
      return {head:await put(store,prior,items,guard,beforeWrite,approved),written:true}
    })
  })
}
