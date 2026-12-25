// Local, explicit, reviewed root moves. No arbitrary file routes or cleanup commands.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash, randomUUID} from 'node:crypto'
import {check,hash,inside,canonical} from './scan.mjs'
import {readRegistry,privateHome} from './project-policy.mjs'
import {withRegistryLock,saveScope} from './private-settings.mjs'

const keys=['DEV_ROOT','TOOLS_ROOT']
const {join,dirname,relative,resolve,basename}=path
const win=process.platform==='win32'
const lower=s=>win?s.toLowerCase():s
const entry=f=>fs.lstatSync(f,{throwIfNoEntry:false,bigint:true})
const eq=(a,b)=>relative(a,b)===''
const overlaps=(a,b)=>inside(a,b)||inside(b,a)
const digest=data=>hash(JSON.stringify(data))
const valid=(ok,code='MOVE_INVALID')=>check(ok,code)
const safe=ok=>valid(ok,'MOVE_UNSAFE')
const fresh=ok=>valid(ok,'MOVE_STALE')
const ttl=15*60*1000
const keeper=()=>process.env.TURING_KEEPER_HOME||join(os.homedir(),'.turing/toolset/keeper')
const idPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
function fields(input,allowed){
  valid(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(k=>allowed.includes(k)))
}
function stored(file,max=512*1024){
  const s=entry(file)
  if(!s)return null
  safe(s.isFile()&&s.nlink===1n&&s.size<=max)
  return fs.readFileSync(file,'utf8')
}
// Inspect each existing path component before touching the next. The last
// component may be absent, but we never create an unreviewed directory chain.
function literal(p,allowMissing=false){
  safe(typeof p==='string'&&path.isAbsolute(p)&&!/^[\\/]{2}/.test(p)&&!p.includes('\0'))
  if(win)safe(/^[a-z]:[\\/]/i.test(p)&&!/[<>:"|?*\x00-\x1f]/.test(p.slice(2)))
  const full=resolve(p), base=path.parse(full).root
  let cursor=base
  for(const segment of full.slice(base.length).split(path.sep).filter(Boolean)){
    if(win)safe(!/[. ]$/.test(segment)&&!/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(segment))
    cursor=join(cursor,segment)
    const s=entry(cursor)
    if(!s&&allowMissing)return lower(full)
    safe(s?.isDirectory()&&!s.isSymbolicLink()&&eq(fs.realpathSync.native(cursor),cursor))
  }
  return lower(full)
}
function rootName(p,validate,newLeaf=false,checking=false){
  const full=literal(p,newLeaf)
  safe(!eq(full,path.parse(full).root)&&!/(^|[\\/])(?:\.git|\.ssh|\.gnupg|\.turing|\.codex)(?:[\\/]|$)/i.test(full))
  const parent=literal(dirname(full))
  const info=entry(full)
  safe(!info||info.dev===entry(parent).dev)
  validate(full,true)
  const excludes=[os.homedir(),os.tmpdir(),...(!checking?[process.cwd(),process.execPath]:[]),process.env.SystemRoot,
    process.env.ProgramData,process.env['ProgramW6432'],process.env.CODEX_HOME||join(os.homedir(),'.codex'),
    ...['.ssh','.gnupg','.aws','.azure','.kube','.docker','.config','AppData','Library'].map(d=>join(os.homedir(),d)),
    keeper(),dirname(privateHome()),...(!win?['/bin','/usr','/lib','/sbin','/dev','/etc','/var','/proc','/sys','/run','/boot']:[])]
  for(const item of excludes.filter(Boolean)){
    safe(!inside(full,resolve(item)))
    if(![os.homedir(),process.cwd()].includes(item))safe(!inside(resolve(item),full))
  }
  safe(!/^\.?restart-move-/i.test(basename(full)))
  return full
}

// A plugin may be running from a bound root. Only a physical move
// requires cwd and the running executable to be outside both trees.
export function validRoots(status,validate,separate){
  try {
    const [dev,tools]=keys.map(key=>rootName(status[key].effective,validate,false,true))
    separate(dev,tools)
    return true
  } catch { return false }
}
function keeperSource(id,oldRoot,newRoot){
  const home=literal(keeper(),true)
  const key=(root,legacy=false)=>join(home,digest(legacy?root:['sidebar',id,root])+'.json')
  const direct=key(oldRoot)
  const old=entry(direct)?direct:key(oldRoot,true)
  const dest=key(newRoot)
  valid(!entry(dest)&&!entry(key(newRoot,true)),'MOVE_MEMORY_CONFLICT')
  const raw=stored(old,64*1024*1024)
  let memory=null
  if(raw!==null){
    const data=JSON.parse(raw)
    if(old===direct||data?.projectId===id){
      safe(data?.schema===1&&data.projectId===id&&Array.isArray(data.records)&&Number.isSafeInteger(data.revision))
      memory={file:old,target:dest,digest:hash(raw)}
    }
  }
  return {id,oldRoot,newRoot,memory,locks:[direct,key(oldRoot,true),dest,key(newRoot,true)]}
}
function references(state,moves,block){
  const refs=[]
  for(const m of moves){
    if(state.target?.type==='folder'&&[m.from,m.to].some(x=>x&&overlaps(x,state.target.folder)))block('MOVE_PRIVATE_FOLDER',m.key)
    if(!m.from)continue
    for(const native of state.nativeProjects??[]){
      if(overlaps(m.from,native.root)||overlaps(m.to,native.root))block('MOVE_ROLLBACK_NATIVE',native.projectId)
    }
    for(const p of state.projects){
      for(const root of p.roots){
        if(overlaps(m.to,root))block('MOVE_PROJECT_OVERLAP',p.projectId)
        if(!inside(m.from,root)){
          if(inside(root,m.from))block('MOVE_PROJECT_OVERLAP',p.projectId)
          continue
        }
        // A project root must be a physical directory. Do not bind through a link.
        if(literal(root,true)!==root||!entry(root))block('MOVE_MISSING_ROOT',p.projectId)
        const dest=join(m.to,relative(m.from,root))
        refs.push(keeperSource(p.projectId,root,dest))
      }
    }
  }
  return refs
}
function changedRegistry(state,moves,refs){
  const remap=root=>{
    const move=moves.find(m=>m.from&&inside(m.from,root))
    return move?join(move.to,relative(move.from,root)):root
  }
  const out=structuredClone(state)
  const used=new Set()
  for(const project of out.projects){
    if(refs.some(ref=>ref.id===project.projectId)){
      project.roots=project.roots.map(remap)
      project.epoch=randomUUID()
      project.grants=[]
    }
    for(const r of project.roots){
      if(used.has(r))out.ambiguousRoots.push(r)
      used.add(r)
    }
  }
  for(const k of ['protectedRoots','ambiguousRoots'])out[k]=[...new Set([...out[k],...out[k].map(remap)])]
  return out
}

const stamp=s=>[s.dev,s.ino,s.size,s.ctimeNs,s.mtimeNs,s.mode,s.nlink].join(':')
const identity=s=>s?[s.dev,s.ino].join(':'):null
const idle=()=>({id:null,status:'idle',stage:'idle',totalBytes:0,doneBytes:0,totalFiles:0,doneFiles:0,current:'',
  canCancel:false,canResume:false,error:null,warnings:[],backups:[]})
function validId(id){valid(typeof id==='string'&&idPattern.test(id))}
function running(pid){
  if(!Number.isSafeInteger(pid)||pid<1)return false
  try{process.kill(pid,0);return true}catch(e){return e.code!=='ESRCH'}
}
function journal(){
  const base=literal(join(os.homedir(),'.turing'),true)
  const file=join(base,'root-move.json')
  const busy=join(base,'root-move.lock')
  function read(){
    const raw=stored(file,8*1024*1024)
    if(!raw)return {progress:idle()}
    const j=JSON.parse(raw)
    validId(j.progress.id)
    if(j.progress.status==='running'&&!running(j.pid)){
      const p=j.progress
      p.status='recovery'
      p.error='MOVE_INTERRUPTED'
      p.canCancel=false
      p.canResume=['scan','copy'].includes(p.stage)&&j.request?.expiresAt>Date.now()
    }
    if(j.request?.expiresAt<=Date.now())j.progress.canResume=false
    return j
  }
  function write(state){
    const temp=file+'.'+randomUUID()
    const data=JSON.stringify(state)
    safe(Buffer.byteLength(data)<=8*1024*1024)
    fs.writeFileSync(temp,data,{flag:'wx',mode:0o600,flush:true})
    try{
      stored(file,8*1024*1024)
      fs.renameSync(temp,file)
    }finally{if(entry(temp))fs.unlinkSync(temp)}
  }
  function claim(id,restart){
    fs.mkdirSync(base,{recursive:true,mode:0o700})
    literal(base)
    const existing=stored(busy)
    if(existing){
      const {pid,id}=JSON.parse(existing)
      valid(!running(pid)&&id===restart,'MOVE_BUSY')
      fs.renameSync(busy,busy+'.interrupted-'+randomUUID())
    }
    const lock=JSON.stringify({id,pid:process.pid})
    fs.writeFileSync(busy,lock,{flag:'wx',mode:0o600,flush:true})
    return ()=>{if(stored(busy)===lock)fs.unlinkSync(busy)}
  }
  const cancelFile=id=>join(base,'root-move.'+id+'.cancel')
  return {read,write,claim,cancelFile}
}

// The plan hashes entry metadata, including change times and filesystem
// identities. Execution streams file content into a second SHA-256 manifest.
// Memory usage is proportional to directory width and depth, not file size.
function walk(base,{tick=()=>{},content=false,output=null,allowLink,block,roots=[]}){
  const meta=createHash('sha256'),all=createHash('sha256')
  const buffer=content?Buffer.allocUnsafe(1024*1024):null
  let totalBytes=0,totalFiles=0,links=0
  const row=(h,...values)=>h.update(JSON.stringify(values)).update('\n')
  function file(src,dest,rel,info){
    const a=fs.openSync(src,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
    let b
    try{
      const before=fs.fstatSync(a,{bigint:true})
      safe(before.isFile()&&before.nlink===1n&&stamp(before)===stamp(info))
      if(dest)b=fs.openSync(dest,'wx',0o600)
      const digest=createHash('sha256')
      let bytes=0
      for(;;){
        const n=fs.readSync(a,buffer,0,buffer.length)
        if(!n)break
        bytes+=n
        digest.update(buffer.subarray(0,n))
        if(dest)for(let pos=0;pos<n;){
          const wrote=fs.writeSync(b,buffer,pos,n-pos)
          valid(wrote>0,'MOVE_COPY_FAILED')
          pos+=wrote
        }
        tick(rel,n,0)
      }
      fresh(BigInt(bytes)===info.size&&stamp(fs.fstatSync(a,{bigint:true}))===stamp(info))
      if(dest){
        fs.fsyncSync(b)
        fs.futimesSync(b,info.atime,info.mtime)
        if(!win)fs.fchmodSync(b,Number(info.mode&0o777n))
      }
      row(all,rel,'file',bytes,digest.digest('hex'))
      tick(rel,0,1)
    }finally{try{fs.closeSync(a)}finally{if(b!==undefined)fs.closeSync(b)}}
  }
  function visit(rel){
    const dir=join(base,rel)
    const out=output?join(output,rel):null
    literal(dir)
    if(out)literal(out)
    const start=entry(dir)
    const names=fs.readdirSync(dir).sort()
    for(const name of names){
      const child=join(rel,name),src=join(dir,name),dest=out?join(out,name):null
      const info=entry(src)
      fresh(info)
      row(meta,child,stamp(info))
      tick(child,0,0)
      if(info.isSymbolicLink()){
        // Only opaque, absolute links outside both roots can survive a same-device
        // rename. Never stat, enumerate or copy their targets.
        const target=fs.readlinkSync(src)
        if(!allowLink||!path.isAbsolute(target)||/^[\\/]{2}/.test(target)||
          roots.some(r=>inside(r,target)))block('MOVE_LINK',child)
        row(meta,child,target)
        row(all,child,'link',target)
        links++
      }else if(info.dev!==start.dev){
        block('MOVE_MOUNT',child)
      }else if(info.isDirectory()){
        if(dest)fs.mkdirSync(dest,{mode:0o700})
        row(all,child,'dir')
        visit(child)
        if(dest&&!win)fs.chmodSync(dest,Number(info.mode&0o777n))
      }else if(info.isFile()&&info.nlink===1n){
        totalFiles++
        totalBytes+=Number(info.size)
        safe(Number.isSafeInteger(totalBytes))
        if(content)file(src,dest,child,info)
      }else block('MOVE_LINK_OR_SPECIAL',child)
    }
    fresh(stamp(entry(dir))===stamp(start))
  }
  visit('')
  return {totalBytes,totalFiles,links,metadata:meta.digest('hex'),bytes:all.digest('hex')}
}

function plan(options,api,tick){
  const {load,describe,validate,separate}=api
  const binding=load(),before=describe(binding.data)
  const state=readRegistry()||{projects:[],revision:0}
  const patch={},moves=[],warnings=[],blockers=[],trees=[],dirs=[]
  const totals={totalFiles:0,totalBytes:0}
  const block=(reason,detail)=>{if(blockers.length<32)blockers.push(reason+' · '+detail)}
  for(const k of keys)if(Object.hasOwn(options,k)){
    const target=options[k]
    if(before[k].source==='environment'){
      valid(typeof target==='string'&&path.isAbsolute(target)&&eq(target,before[k].effective),'MOVE_OVERRIDE')
      continue
    }
    const current=before[k].effective
    // A first binding or unchanged root may already host the running Node.
    // Only block the process when its tree would actually be relocated.
    const unchanged=current && typeof target==='string' && path.isAbsolute(target) && eq(current,target)
    const to=rootName(target,validate,true,!current || unchanged)
    if(unchanged)continue
    api.separateTemp(to,binding.data)
    const from=current?rootName(current,validate):null
    if(from){
      valid(!overlaps(from,to),'MOVE_OVERLAP')
      if(entry(to)&&fs.readdirSync(to).length)block('MOVE_DESTINATION_NOT_EMPTY',k)
    }
    const mode=!from?'bind':entry(from).dev===entry(dirname(to)).dev?'rename':'copy'
    patch[k]=to
    moves.push({key:k,from,to,mode,totalBytes:0,totalFiles:0})
    dirs.push([identity(from&&entry(from)),identity(entry(dirname(to))),identity(entry(to))])
  }
  const updated={...binding.data,...patch}
  const after=describe(updated)
  valid(moves.length>0,'MOVE_NO_CHANGES')
  valid(keys.every(k=>after[k].effective),'MOVE_BOTH_REQUIRED')
  for(const k of keys){
    if(!patch[k])rootName(after[k].effective,validate,false,true)
    const other=keys.find(other=>other!==k)
    if(before[k].effective&&patch[other])valid(!overlaps(before[k].effective,patch[other]),'MOVE_OVERLAP')
  }
  separate(updated.DEV_ROOT,updated.TOOLS_ROOT)
  separate(after.DEV_ROOT.effective,after.TOOLS_ROOT.effective)
  const roots=keys.flatMap(k=>[before[k].effective,after[k].effective]).filter(Boolean)
  const refs=references(state,moves,block)
  const projects=refs.map(r=>({projectId:r.id,from:r.oldRoot,to:r.newRoot,memory:!!r.memory}))
  const reserve=new Map()
  for(const m of moves)if(m.from){
    const names=fs.readdirSync(m.from).sort()
    m.topLevel={count:names.length,sample:names.slice(0,12)}
    const tree=walk(m.from,{tick,allowLink:m.mode==='rename',block,roots})
    trees.push(tree)
    for(const key of ['totalFiles','totalBytes']){
      m[key]=tree[key]
      totals[key]+=tree[key]
    }
    if(tree.links)warnings.push('EXTERNAL_LINKS · '+m.key+' · '+tree.links)
    if(m.mode==='copy'){
      const volume=entry(dirname(m.to)).dev
      const needed=(reserve.get(volume)||0n)+BigInt(m.totalBytes)
      reserve.set(volume,needed)
      const stats=fs.statfsSync(dirname(m.to),{bigint:true})
      if(stats.bavail*stats.bsize<needed)block('MOVE_NO_SPACE',m.key)
      warnings.push('SOURCE_BACKUP · '+m.key)
    }
  }
  if(moves.some(m=>m.from))warnings.push('ALL_FILES_IN_ROOT','EXTERNAL_REFERENCES')
  if(refs.length)warnings.push('REVIEW_SIDEBAR_AND_GRANTS','REBUILD_LOCAL_INDEX')
  const view={before,after,totals,moves,projects,warnings,blockers}
  const seal=digest([binding.file,binding.raw,state.revision,digest(state.revision?state:null),refs,view,dirs,trees])
  return {binding,updated,view,seal,dirs,refs,trees,roots,stateHash:digest(state.revision?state:null)}
}

function prepareMemory(ref,undo){
  if(!ref.memory)return
  const {file,target,digest:expected}=ref.memory
  const raw=stored(file,64*1024*1024)
  fresh(raw&&hash(raw)===expected&&!entry(target))
  const data=JSON.parse(raw)
  data.approvalEpoch=randomUUID()
  data.revision++
  const content=JSON.stringify(data)
  safe(Buffer.byteLength(content)<=64*1024*1024)
  fs.writeFileSync(target,content,{flag:'wx',mode:0o600,flush:true})
  undo.push(()=>{
    fresh(stored(target,64*1024*1024)===content)
    fs.unlinkSync(target)
  })
  fresh(stored(target,64*1024*1024)===content)
}
function withoutKeeperWrites(refs,commit){
  const locks=[]
  try{
    for(const file of new Set(refs.flatMap(ref=>ref.locks))){
      literal(dirname(file),true)
      if(!entry(dirname(file)))continue
      literal(dirname(file))
      const lock=file+'.lock'
      const nonce=randomUUID()
      fs.writeFileSync(lock,nonce,{flag:'wx',mode:0o600})
      locks.push([lock,nonce])
    }
    return commit()
  }finally{
    for(const [lock,nonce] of locks)if(stored(lock)===nonce)fs.unlinkSync(lock)
  }
}

function errorCode(e){
  if(/^MOVE_[A-Z_]+$/.test(e.message))return e.message
  if(['EEXIST','EBUSY','EPERM','EACCES'].includes(e.code))return 'MOVE_LOCKED'
  return e.code==='ENOSPC'?'MOVE_NO_SPACE':'MOVE_FAILED'
}

async function execute(request,api,j,previous){
  const id=randomUUID()
  const unlock=j.claim(id,previous?.id)
  const p={...idle(),id,status:'running',stage:'scan',canCancel:true,backups:previous?.backups||[]}
  const job={pid:process.pid,progress:p,request}
  const cancel=j.cancelFile(id)
  let last=0
  const emit=(force=false)=>{
    const now=Date.now()
    if(!force&&now-last<160)return
    last=now
    if(p.canCancel&&entry(cancel))throw Error('MOVE_CANCELLED')
    j.write(job)
  }
  const stage=(name,cancelable)=>{
    Object.assign(p,{stage:name,current:'',doneBytes:0,doneFiles:0,canCancel:cancelable})
    emit(true)
  }
  const tick=(file,n,done)=>{
    p.current=file
    p.doneBytes+=n
    p.doneFiles+=done
    emit()
  }
  const undo=[]
  let committed=false
  try{
    emit(true)
    // Recompute the reviewed plan at the point of use, before creating a
    // destination or touching a project. Ignore no unsupported input fields.
    const prepared=plan(request,api,tick)
    const {binding,updated,view,refs,dirs,trees,roots}=prepared
    const {moves,totals}=view
    fresh(request.previewId===digest([prepared.seal,request.expiresAt]))
    valid(!view.blockers.length,'MOVE_BLOCKED')
    Object.assign(p,totals,{moves,projects:view.projects,warnings:view.warnings})
    job.originalSettings=digest(binding.raw)
    const copies=new Map(),images=new Map()
    const block=()=>{throw Error('MOVE_STALE')}
    const requireMatch=()=>{
      const now=api.load()
      fresh(now.raw===binding.raw&&now.file===binding.file&&
        digest(api.describe(now.data))===digest(view.before))
      fresh(digest(readRegistry())===prepared.stateHash)
    }
    const moveFolder=(src,dest)=>{
      literal(src)
      literal(dirname(dest))
      const expected=identity(entry(src))
      fresh(!entry(dest))
      fs.renameSync(src,dest)
      undo.push(()=>{
        literal(dirname(src))
        literal(dest)
        fresh(!entry(src)&&identity(entry(dest))===expected)
        fs.renameSync(dest,src)
      })
      fresh(identity(entry(dest))===expected&&!entry(src))
    }
    stage('copy',true)
    let i=0
    for(const m of moves){
      if(!m.from)continue
      let output
      if(m.mode==='copy'){
        output=join(dirname(m.to),'.restart-move-'+id+'-'+m.key)
        literal(dirname(output))
        fresh(!entry(output))
        p.backups.push(output)
        emit(true)
        fs.mkdirSync(output,{mode:0o700})
        copies.set(m.key,output)
      }
      const result=walk(m.from,{content:true,tick,allowLink:m.mode==='rename',roots,block,output})
      fresh(result.metadata===trees[i++].metadata)
      images.set(m.key,result)
    }
    emit(true)
    requireMatch()
    // Stage atomic directory entries. Once a name changes, never silently
    // retry or resume. Preserve a journal and undo in reverse order on errors.
    if(entry(cancel))throw Error('MOVE_CANCELLED')
    stage('references',false)
    for(const [index,m] of moves.entries()){
      const [srcId,parentId,destId]=dirs[index]
      literal(dirname(m.to))
      fresh(identity(entry(dirname(m.to)))===parentId&&identity(entry(m.to))===destId)
      if(!m.from){
        if(!destId){
          fs.mkdirSync(m.to,{mode:0o700})
          const created=identity(entry(m.to))
          undo.push(()=>{fresh(identity(entry(m.to))===created);fs.rmdirSync(m.to)})
        }
        continue
      }
      literal(m.from)
      fresh(identity(entry(m.from))===srcId)
      if(destId){
        literal(m.to)
        fresh(!fs.readdirSync(m.to).length)
        const empty=join(dirname(m.to),'.restart-move-empty-'+id+'-'+m.key)
        p.backups.push(empty)
        emit(true)
        moveFolder(m.to,empty)
      }
      if(m.mode==='rename'){
        moveFolder(m.from,m.to)
      }else{
        const retained=join(dirname(m.from),'.restart-move-source-'+id+'-'+m.key)
        p.backups.push(retained)
        emit(true)
        moveFolder(m.from,retained)
        moveFolder(copies.get(m.key),m.to)
        const source=walk(retained,{tick,block})
        fresh(source.metadata===images.get(m.key).metadata)
      }
    }
    stage('verify',false)
    const verified=new Map()
    for(const m of moves){
      literal(m.to)
      fresh(canonical(m.to)===m.to)
      if(!m.from)continue
      const result=walk(m.to,{content:true,tick,allowLink:m.mode==='rename',roots,block})
      fresh(result.bytes===images.get(m.key).bytes)
      verified.set(m.key,result.metadata)
    }
    emit(true)
    for(const m of moves)if(m.from){
      fresh(!entry(m.from)&&walk(m.to,{tick,allowLink:m.mode==='rename',roots,block}).metadata===verified.get(m.key))
    }
    stage('switch',false)
    await withRegistryLock(async state=>withoutKeeperWrites(refs,()=>{
      requireMatch()
      for(const ref of refs){
        literal(ref.newRoot)
        const latest=keeperSource(ref.id,ref.oldRoot,ref.newRoot)
        fresh(digest(ref)===digest(latest))
        prepareMemory(ref,undo)
      }
      const next=changedRegistry(state,moves,refs)
      if(digest(next)!==digest(state)){
        const copy=structuredClone(state)
        try{saveScope(next)}catch(err){
          // A failed readback may follow an atomic rename. Include the
          // registry in the rollback only if our exact replacement is there.
          if(digest(readRegistry())===digest(next)){
            copy.revision=next.revision
            try{saveScope(copy)}catch{committed=true;throw Error('MOVE_RECOVERY')}
          }
          throw err
        }
        undo.push(()=>{
          fresh(digest(readRegistry())===digest(next))
          copy.revision=next.revision
          saveScope(copy)
        })
      }
      // Same writer and lock as roots_apply. The only authority for this
      // operation is the exact validated roots_move_apply plan.
      try{api.applyBindings(binding.file,binding.raw,updated)}
      catch(e){
        // A readback failure can follow a successful atomic commit. Never
        // unwind a successful cutover or guess if the outcome is unknown.
        let raw
        try{raw=api.load().raw}catch{committed=true;throw Error('MOVE_RECOVERY')}
        if(raw!==binding.raw){committed=true;throw Error('MOVE_RECOVERY')}
        throw e
      }
      committed=true
    }))
    Object.assign(p,{stage:'done',status:'completed',current:'',doneFiles:totals.totalFiles,doneBytes:totals.totalBytes,
      backups:p.backups.filter(f=>entry(f))})
    p.canCancel=false
    j.write(job)
    return p
  }catch(e){
    const code=errorCode(e)
    const canRestart=['scan','copy'].includes(p.stage)
    p.error=code
    p.canCancel=false
    let failed=committed
    if(undo.length&&!committed){
      p.stage='rollback'
      try{emit(true)}catch{}
      for(const revert of undo.reverse())try{revert()}catch{failed=true}
    }
    p.status=failed?'recovery':code==='MOVE_CANCELLED'?'cancelled':'failed'
    p.canResume=!failed&&canRestart&&request.expiresAt>Date.now()&&
      ['MOVE_CANCELLED','MOVE_LOCKED','MOVE_NO_SPACE'].includes(code)
    p.backups=p.backups.filter(f=>entry(f))
    j.write(job)
    throw Error(failed?'MOVE_RECOVERY':code)
  }finally{
    unlock()
  }
}

export async function moveRoots(op,input,api){
  const j=journal()
  if(op==='roots_move_status'){
    fields(input,[])
    return j.read().progress
  }
  if(op==='roots_move_preview'){
    fields(input,keys)
    const {seal,view}=plan(input,api)
    const expiresAt=Date.now()+ttl
    return {...view,expiresAt,previewId:digest([seal,expiresAt])}
  }
  const {progress,request}=j.read()
  if(op==='roots_move_cancel'||op==='roots_move_resume'){
    fields(input,['id','confirm'])
    validId(input.id)
    valid(input.confirm===true&&input.id===progress.id,'MOVE_CONFIRM')
    if(op==='roots_move_cancel'){
      valid(progress.status==='running'&&progress.canCancel,'MOVE_LOCKED')
      fs.writeFileSync(j.cancelFile(input.id),'cancel',{flag:'wx',mode:0o600})
      return {id:input.id,status:'requested'}
    }
    valid(progress.canResume,'MOVE_RECOVERY')
    input=request
  }else{
    valid(op==='roots_move_apply')
    valid(progress.status!=='running','MOVE_BUSY')
    valid(progress.status!=='recovery','MOVE_RECOVERY')
  }
  fields(input,[...keys,'previewId','expiresAt','confirm'])
  valid(input.confirm===true&&typeof input.previewId==='string'&&Number.isSafeInteger(input.expiresAt),'MOVE_CONFIRM')
  fresh(input.expiresAt>Date.now()&&input.expiresAt<=Date.now()+ttl)
  return execute(input,api,j,op==='roots_move_resume'?progress:null)
}
