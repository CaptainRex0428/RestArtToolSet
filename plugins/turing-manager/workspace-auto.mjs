import {randomBytes,createHash} from 'node:crypto'
import {isDeepStrictEqual as same} from 'node:util'
import fs from 'node:fs'
import path from 'node:path'

const token=()=>randomBytes(32).toString('hex')
const assert=(ok,error='AUTO_SCOPE')=>{if(!ok)throw Error(error)}
const empty=a=>Array.isArray(a)&&!a.length
const clean=s=>empty(s.hidden)&&empty(s.unmanaged)&&empty(s.tombstones)
const pairs=p=>[p.projectId,p]
const byId=rows=>new Map(rows.map(pairs))
const portable=({projectId,name,packages,items})=>({projectId,name,packages,items})
const protectedItems=p=>p.items.filter(x=>/^(version:|project:ref1|exclude:|mcp:)/i.test(x))
const localOnly=({packages,items,...rest})=>rest
function environment(target,runtime){
 const tool=runtime('sync')
 assert(tool,'COMPAT')
 const h=createHash('sha256')
 h.update(JSON.stringify(tool))
 const keys={folder:[],git:['RTA_PRIVATE_GITHUB_TOKEN'],webdav:['RTA_PRIVATE_DAV_URL','RTA_PRIVATE_DAV_USER','RTA_PRIVATE_DAV_PASSWORD'],s3:['RTA_PRIVATE_S3_URL','AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY','AWS_SESSION_TOKEN']}
 assert(Object.hasOwn(keys,target.type))
 for(const k of ['HOME','USERPROFILE','TURING_SYNC_HOME','CODEX_HOME',...keys[target.type]])h.update(JSON.stringify([k,process.env[k]]))
 if(target.type==='folder'){
  const dir=fs.lstatSync(target.folder,{bigint:true})
  assert(dir.isDirectory()&&!dir.isSymbolicLink())
  h.update(JSON.stringify([fs.realpathSync.native(target.folder),String(dir.dev),String(dir.ino)]))
 }
 const folder=path.dirname(tool.file)
 for(const entry of fs.readdirSync(folder).filter(s=>s.endsWith('.mjs')||s==='catalog.json').sort()){
  const file=path.join(folder,entry)
  assert(fs.lstatSync(file).isFile())
  h.update(entry).update(fs.readFileSync(file))
 }
 return h.digest('hex')
}
function equalRows(rows,other){
 const a=byId(rows),b=byId(other)
 assert(a.size===rows.length&&b.size===other.length&&a.size===b.size&&[...a.keys()].every(id=>b.has(id)))
 return [a,b]
}
function review(session,before,v,restore){
 const {base,remote,opts}=session
 const {next,remoteProjects,remotePreferences,remoteVersion}=v
 assert(v.action==='sync'&&empty(v.conflicts)&&Array.isArray(v.changes)&&typeof v.previewId==='string'&&v.previewId)
 assert(clean(before)&&clean(next)&&!next.pending&&before.remoteVersion===base.remoteVersion)
 assert(same(base.switches,before.switches)&&same(base.target,before.target))
 assert(Number.isSafeInteger(remoteVersion)&&remoteVersion>=base.remoteVersion&&remoteVersion>0)
 assert(v.remoteChanged===(remoteVersion!==base.remoteVersion))
 if(!base.switches.projects){
  // Sync does not surface remote tombstones when project exchange is off.
  // A full restore preview exposes them without applying the restore.
  assert(restore?.action==='restore'&&empty(restore.conflicts)&&empty(restore.next.tombstones))
  for(const key of ['remoteVersion','remotePreferences','remoteProjects','remoteChanged'])assert(same(restore[key],v[key]))
 }
 const projected=structuredClone(before)
 const changes=[]
 const [old,local]=equalRows(base.projects,before.projects)
 const [previous,incoming]=equalRows(remote.projects,remoteProjects)
 function compare(id,source,here,there){
  const up=!same(source,here),down=!same(source,there)
  if(!up&&!down)return source
  assert(up!==down)
  const direction=up?'upload':'download'
  assert(opts.direction==='both'||opts.direction===direction)
  const diff=up?here:there
  assert(same(protectedItems(source),protectedItems(diff)))
  if(id==='$preferences')assert(opts.preferences)
  else assert(opts.projectIds.includes(id)&&source.name===diff.name)
  changes.push(direction+':'+id)
  return diff
 }
 if(base.switches.preferences)projected.preferences=compare('$preferences',base.preferences,before.preferences,remotePreferences)
 else assert(same(base.preferences,before.preferences)&&same(remote.preferences,remotePreferences))
 if(!base.switches.projects)assert(same(previous,incoming)&&same(old,local))
 else{
  equalRows(base.projects,remoteProjects)
  for(const row of projected.projects){
   const id=row.projectId,a=old.get(id),b=local.get(id)
   assert(same(localOnly(a),localOnly(b)))
   const selected=compare(id,portable(a),portable(b),incoming.get(id))
   Object.assign(row,selected)
  }
 }
 assert(same([...changes].sort(),[...v.changes].sort()))
 const uploads=changes.filter(x=>x.startsWith('upload:'))
 const downloads=changes.length-uploads.length
 assert(v.remoteChanged===!!downloads&&before.pending===!!uploads.length)
 // A local edit must be a directly observed settings/assignment revision.
 // Ambiguous intermediate revisions need a new manual baseline.
 if(uploads.length){
  const entry=before.history.at(-1)
  assert(uploads.length===1&&before.revision===base.revision+1&&entry.revision===base.revision)
  assert(entry.action===(uploads[0]==='upload:$preferences'?'settings':'assign'))
 }else assert(same(before,base))
 projected.pending=false
 projected.remoteVersion=remoteVersion+(uploads.length?1:0)
 assert(same(projected,next))
 return changes
}
function options(data,s){
 const {preferences,projectIds,direction,interval,lifetime}=data
 assert(data.confirm===true&&same(data.target,s.target)&&data.revision===s.revision,'AUTO_BASE')
 assert(typeof preferences==='boolean'&&Array.isArray(projectIds)&&new Set(projectIds).size===projectIds.length)
 assert((preferences||projectIds.length)&&(!preferences||s.switches.preferences)&&(!projectIds.length||s.switches.projects))
 assert(['upload','download','both'].includes(direction)&&[1,5,15].includes(interval)&&[10,30,60].includes(lifetime)&&interval<lifetime)
 for(const id of projectIds){
  const row=s.projects.find(p=>p.projectId===id)
  assert(row?.linked&&empty(row.grants))
 }
 return {preferences,projectIds:[...projectIds],direction,interval,lifetime}
}
export function sessionSync({call,runtime,now,identity=t=>environment(t,runtime)}){
 let seed,active
 function invalidate(){seed=null;active=null}
 function manual(result){
  invalidate()
  if(!result.target||result.result!=='saved'||result.pending||!clean(result)||!result.remoteVersion)return result
  const {result:_,...base}=result
  try{
   seed={base:structuredClone(base),id:token(),until:now()+600000,identity:identity(base.target)}
   return {...result,autoSeed:seed.id,seedExpires:seed.until}
  }catch{return result}
 }
 function live(a){
  assert(active===a&&a.until>now(),'AUTO_STOP')
  assert(a.identity===identity(a.base.target),'AUTO_SCOPE')
 }
 async function inspect(a){
  live(a)
  const before=await call('private_status')
  live(a)
  assert(same(before.target,a.base.target)&&same(before.switches,a.base.switches)&&clean(before))
  const restore=before.switches.projects?null:await call('private_preview',{action:'restore',mode:'full'})
  live(a)
  const v=await call('private_preview',{action:'sync'})
  live(a)
  return {before,restore,v}
 }
 const result=a=>({next:a.next,until:a.until,changes:a.last||[],checked:a.checked||null})
 async function run(data){
  if(data.op==='autoStop'){
   if(active&&(data.session===active.id||data.seed===active.startId))invalidate()
   if(seed&&data.seed===seed.id)seed=null
   return {stopped:true}
  }
  if(data.op==='autoStart'){
   assert(!active||active.until<=now(),'AUTO_ACTIVE')
   assert(seed&&seed.id===data.seed&&seed.until>now(),'AUTO_BASE')
   const s=seed
   seed=null
   const opts=options(data,s.base)
   const a=active={...s,startId:s.id,id:token(),opts,until:now()+opts.lifetime*60000}
   try{
    const {before,v,restore}=await inspect(a)
    assert(same(before,s.base)&&!v.remoteChanged&&empty(v.changes)&&!before.pending,'AUTO_BASE')
    a.remote={projects:v.remoteProjects,preferences:v.remotePreferences}
    review(a,before,v,restore)
    a.next=now()+opts.interval*60000
    return {...result(a),session:a.id}
   }catch(e){if(active===a)invalidate();throw e}
  }
  const a=active
  assert(a&&data.session===a.id,'AUTO_STOP')
  try{
   live(a)
   if(data.op==='autoCheck'){
    assert(!a.draft&&now()>=a.next,'AUTO_STOP')
    const {before,v,restore}=await inspect(a)
    const changes=review(a,before,v,restore)
    if(changes.length){
     a.draft={ticket:token(),deadline:Math.min(now()+15000,a.until),changes,previewId:v.previewId,next:v.next}
     return {ticket:a.draft.ticket,changes}
    }
    a.last=[];a.checked=now();a.next=a.checked+a.opts.interval*60000
    return result(a)
   }
   const d=a.draft
   assert(data.op==='autoCommit'&&d&&data.ticket===d.ticket&&d.deadline>now(),'AUTO_STOP')
   a.draft=null
   live(a)
   const saved=await call('private_apply',{action:'sync',previewId:d.previewId,confirm:true})
   live(a)
   const {result:status,history,revision,...rest}=saved
   const {history:_,revision:rev,...expected}=d.next
   assert(status==='saved'&&revision===rev+1&&history.at(-1).action==='sync'&&same(rest,expected))
   a.base={...rest,revision,history}
   if(a.base.switches.preferences)a.remote.preferences=a.base.preferences
   if(a.base.switches.projects)a.remote.projects=a.base.projects.map(portable)
   a.last=d.changes;a.checked=now();a.next=a.checked+a.opts.interval*60000
   return result(a)
  }catch(e){if(active===a)invalidate();throw e}
 }
 return {run,invalidate,manual}
}
