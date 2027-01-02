import {assigned,featurePackages,packSelection} from './project-policy.mjs'
import {sessionSync} from './workspace-auto.mjs'
import {archiveProject,membership,rootSet} from './project-membership.mjs'
import fs from 'node:fs'
import {randomBytes,createHash} from 'node:crypto'
import path from 'node:path'
const check=(v,code='INPUT')=>{if(!v)throw Error(code)}
const object=v=>v&&typeof v==='object'&&!Array.isArray(v)
const only=(v,names)=>check(object(v)&&Object.keys(v).every(k=>names.includes(k)))
const text=(v,n=100)=>typeof v==='string'&&v.length>0&&v.length<=n&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v)
const opaque=()=>randomBytes(24).toString('hex')
const id=s=>text(s,80)&&/^[a-z0-9][a-z0-9_.-]*$/i.test(s)
const sidebarIdOk=s=>typeof s==='string'&&!!s.trim()&&/^[\p{L}\p{N}_.:@ -]{1,160}$/u.test(s)
const local=s=>text(s,1024)&&path.isAbsolute(s)&&!/^[/\\]{2}/.test(s)&&!s.split(/[\\/]/).includes('..')&&path.parse(s).root!==path.resolve(s)&&(process.platform!=='win32'||/^[a-z]:[\\/]/i.test(s))
const fold=s=>process.platform==='win32'?path.resolve(s).toLowerCase():path.resolve(s)
const list=(a,p,n=128)=>Array.isArray(a)&&a.length<=n&&a.every(p)&&new Set(a).size===a.length
const actions={
 settings:['switches','preferences','target'],link:['projectId','name','sidebarId','roots','packages','items'],
 structure:['projectId','allowReorganize','portable'],assign:['projectId','packages','items'],authorize:['projectId','grants'],remove:['projectId','mode'],
 restore:['mode','projectIds'],sync:['resolutions'],rollback:['revision']
}
const refItem=/^project:ref1([dg])-[a-f0-9]{64}$/
function physical(dir){
 check(local(dir)&&!dir.split(/[\\/]/).includes('.')&&(!/[:]/.test(dir.slice(2)))&&!dir.split(/[\\/]/).some(s=>/[. ]$/.test(s)),'REF_ROOT')
 const base=path.parse(dir).root
 let next=base
 for(const part of path.relative(base,dir).split(path.sep)){
  next=path.join(next,part)
  const stat=fs.lstatSync(next)
  check(stat.isDirectory()&&!stat.isSymbolicLink(),'REF_ROOT')
 }
 check(fold(fs.realpathSync.native(dir))===fold(dir),'REF_ROOT')
}
function origin(root){
 try{
  const git=path.join(root,'.git')
  physical(git)
  const file=path.join(git,'config')
  const info=fs.lstatSync(file)
  if(!info.isFile()||info.nlink!==1||info.size>65536||fold(fs.realpathSync.native(file))!==fold(file))return
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
  let src
  try{
   const real=fs.fstatSync(fd)
   if(!real.isFile()||real.ino!==info.ino||real.dev!==info.dev||real.nlink!==1||real.size!==info.size)return
   const buf=Buffer.alloc(real.size)
   if(fs.readSync(fd,buf,0,buf.length,0)!==buf.length)return
   src=buf.toString('utf8')
  }finally{fs.closeSync(fd)}
  if(/\\\r?\n|[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(src))return
  let section=false,seen=false,url
  for(const raw of src.split(/\r?\n/)){
   const line=raw.trim()
   if(!line||/^[#;]/.test(line))continue
   if(line.startsWith('[')){
    if(/^\[\s*(?:include|url)/i.test(line))return
    section=/^\[remote\s+"origin"\]$/i.test(line)
    if(section&&seen)return
    seen||=section
    continue
   }
   if(section&&/^url\b/i.test(line)){
    if(url)return
    const m=line.match(/^url\s*=\s*(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_][a-z0-9_.-]{0,103})$/i)
    if(!m||/(?:gh[pousr]_|github_pat_|sk-)[\w-]{8,}/i.test(line))return
    const repo=m[2].replace(/\.git$/i,'')
    if(/\.\.|\.git$|\.$/i.test(repo)||repo.length>100)return
    url=(m[1]+'/'+repo).toLowerCase()
   }
  }
  return url
 }catch{return}
}
export function relativeKey(dev,root,paths=path){
 const rel=paths.relative(dev,root)
 check(rel&&!paths.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+paths.sep),'REF_ROOT')
 return rel.split(paths.sep).join('/').normalize('NFC').toLowerCase()
}
function references(dev,root,projectId,kinds){
 try{
  check(local(dev)&&local(root),'REF_ROOT')
  const rel=relativeKey(dev,root)
  physical(dev)
  physical(root)
  const out=[]
  for(const kind of kinds){
   const key=kind==='d'?rel:origin(root)
   if(key)out.push('project:ref1'+kind+'-'+createHash('sha256').update(JSON.stringify(['ref1',projectId,kind,key])).digest('hex'))
  }
  return out
 }catch{throw Error('REF_ROOT')}
}
export const workspaceErrors=['PRIVATE_STRUCTURE_UNSAFE','PRIVATE_STALE_PREVIEW','TEMP_INPUT','TEMP_UNSAFE','TEMP_STALE','ROOTS_REQUIRED','ASSET_UNSAFE','ASSET_INVALID_PATH','ASSET_INVALID_INPUT','ASSET_DUPLICATE_ID','ASSET_DUPLICATE_LOCATION','ASSET_DUPLICATE_SOURCE','ASSET_UNAVAILABLE','ASSET_ALREADY_ATTACHED','AUTO_SCOPE','AUTO_BASE','AUTO_STOP','AUTO_ACTIVE','REF_ROOT','ACCESS','SIDEBAR','PRIVATE','PRIVATE_CREDENTIALS','PRIVATE_AUTH','PRIVATE_CONFLICT','PRIVATE_UNSAFE','PRIVATE_TRANSPORT','PRIVATE_NOT_PRIVATE','PRIVATE_SIZE','PRIVATE_ETAG','PRIVATE_INVALID','PRIVATE_TIMEOUT','PRIVATE_STORAGE','PRIVATE_DRIVER','PRIVATE_OFFLINE']
workspaceErrors.push('SIDEBAR_SAME_ROOTS')
export function projectSnapshot(doc){
 check(object(doc)&&doc.schemaVersion===2&&Array.isArray(doc.projects)&&doc.projects.length<=256,'SIDEBAR')
 const projects=[],ids=new Set()
 for(const p of doc.projects){
  check(object(p)&&text(p.hostId)&&text(p.projectKind,48),'SIDEBAR')
  if(p.projectKind!=='local'||p.hostId!=='local')continue
  check(sidebarIdOk(p.projectId)&&!ids.has(p.projectId)&&text(p.label,200)&&p.label.trim()&&local(p.path),'SIDEBAR')
  check(Array.isArray(p.rootPaths)&&p.rootPaths.length>0&&p.rootPaths.length<=64&&p.rootPaths.every(local),'SIDEBAR')
  const roots=[...new Map([p.path,...p.rootPaths].map(r=>[fold(r),r])).values()]
  check(roots.length<=64,'SIDEBAR')
  ids.add(p.projectId)
  projects.push({projectId:p.projectId,label:p.label,path:p.path,rootPaths:roots,projectKind:'local',hostId:'local'})
 }
 return {schemaVersion:2,projects,skipped:doc.projects.length-projects.length}
}
function validate(body,sidebar){
 check(object(body)&&typeof body.action==='string'&&Object.hasOwn(actions,body.action))
 only(body,['action',...actions[body.action]])
 const {action,projectId,mode}=body
 if(['assign','authorize','remove'].includes(action)||projectId!==undefined)check(id(projectId))
 if(action==='link'){
  const p=sidebar?.projects.find(p=>p.projectId===body.sidebarId)
  check(p&&!p.archived&&text(body.name,160)&&list(body.roots,local,64)&&body.roots.length&&body.roots.every(r=>p.rootPaths.includes(r)),'SIDEBAR')
 }
 if(action==='assign'||action==='link'||body.preferences){
  const pref=body.preferences||body
  if(action==='assign'||pref.packages!==undefined)check(list(pref.packages,id))
  if(action==='assign'||pref.items!==undefined)check(list(pref.items,v=>text(v,140)&&(/^[a-z][a-z0-9_-]*:[a-z0-9_.-]+$/i.test(v)||/^version:turing-[a-z][a-z0-9-]{0,39}@(?:market|\d+\.\d+\.\d+)$/.test(v)),256))
 }
 if(action==='structure')check(id(projectId)&&typeof body.allowReorganize==='boolean'&&typeof body.portable==='boolean')
 if(action==='authorize')check(list(body.grants,v=>['keeper','sync','knowledge','recovery','contribution','assets','mcp','distill','catalog','export','install','packs'].includes(v)))
 if(action==='remove')check(['local','unmanage','everywhere'].includes(mode))
 if(action==='restore'){
  check(['fresh','preferences','selective','full'].includes(mode))
  if(mode==='selective')check(list(body.projectIds,id)&&body.projectIds.length)
  else check(body.projectIds===undefined)
 }
 if(action==='rollback')check(Number.isSafeInteger(body.revision)&&body.revision>=0)
 if(action==='sync'&&body.resolutions!==undefined){
  check(object(body.resolutions)&&Object.entries(body.resolutions).every(([k,v])=>(id(k)||k==='$preferences')&&['local','remote'].includes(v)))
 }
 if(action==='settings'){
  check(Object.keys(body).length>1)
  if(body.switches!==undefined){
   only(body.switches,['preferences','projects','knowledge'])
   check(Object.values(body.switches).every(v=>typeof v==='boolean'))
  }
  if(body.preferences!==undefined){
   only(body.preferences,['theme','language','packages','items'])
   if(body.preferences.theme!==undefined)check(['system','light','dark'].includes(body.preferences.theme))
   if(body.preferences.language!==undefined)check(['zh','en'].includes(body.preferences.language))
  }
  if(body.target!==undefined&&body.target!==null){
   const t=body.target
   only(t,['type','folder','url','region'])
   if(t.type==='folder'){only(t,['type','folder']);check(local(t.folder))}
   else{
    check(['git','webdav','s3'].includes(t.type)&&text(t.url,1024)&&!/[?#@\\\s]/.test(t.url),'PRIVATE_UNSAFE')
    let url
    try{url=new URL(t.url)}catch{throw Error('PRIVATE_UNSAFE')}
    check(url.protocol==='https:'&&!url.username&&!url.password&&!t.folder,'PRIVATE_UNSAFE')
    if(t.type==='s3')check(text(t.region,48)&&/^[a-z0-9-]+$/.test(t.region))
   }
  }
 }
}
export function workspaceManager({runtime,cli,now=Date.now,onChange=()=>{},discover}){
 let sidebar=null,issued=null
 const tickets=new Map(),proposals=new Map()
 async function project(projectId,revision){
  check(id(projectId)&&Number.isSafeInteger(revision))
  const s=await call('private_status')
  check(revision===s.revision,'STALE')
  const p=s.projects.find(x=>x.projectId===projectId)
  check(p?.linked&&p.roots?.length,'ACCESS')
  return p
 }
 function checkContribution(p,op,allRoots){
  check(p.grants.includes('contribution')&&!p.items.includes('exclude:sync_contribution_'+op),'ACCESS')
  check(p.roots.length===1||allRoots===true,'ACCESS')
 }
 function receive(doc){
  const next=projectSnapshot(doc)
  const rows=new Map(doc.projects.map(s=>[s.projectId,s]))
  for(const p of next.projects){
   const source=rows.get(p.projectId)
   if(source.archived===true)p.archived=true
   if(source.fallback===true)p.fallback=true
   if(source.historical===true)p.historical=true
  }
  sidebar={...next,complete:doc.complete===true,skipped:next.skipped+(Number.isSafeInteger(doc.skipped)?doc.skipped:0),at:now(),source:'codex'}
  return next.projects.length
 }
 async function call(cmd,input={}){
  check(['private_status','private_preview','private_apply','recovery_status','recovery_preview','recovery_apply','contribution_status','contribution_preview','contribution_apply','requirements_status','roots_status','pack_resolve'].includes(cmd))
  const tool=runtime('sync')
  check(tool,'SYNC')
  check(/^0\.(?:[6789]|10|11|12|13|14|15|16|17)\.\d+$/.test(tool.version)||/^0\.5\.\d+$/.test(tool.version)&&Number(tool.version.split('.')[2])>=3,'COMPAT')
  const out=JSON.parse(await cli(process.execPath,[tool.file,cmd],input))
  check(object(out)&&!out.error,'PRIVATE')
  return out
 }
 const auto=sessionSync({call,runtime,now})
 async function run(data){
  check(object(data))
  const {op}=data
  if(typeof op==='string'&&op.startsWith('auto')){
   const keys={
    autoStart:['seed','target','revision','preferences','projectIds','direction','interval','lifetime','confirm'],
    autoStop:['session','seed'],autoCheck:['session'],autoCommit:['session','ticket']
   }
   check(Object.hasOwn(keys,op))
   only(data,['op',...keys[op]])
   return auto.run(data)
  }
  if(op==='import'){
   only(data,['op','snapshot'])
   const next=projectSnapshot(data.snapshot)
   sidebar={...next,at:now(),source:'paste'}
   return sidebar
  }
  if(op==='forget'){
   only(data,['op'])
   sidebar=null
   tickets.clear();proposals.clear()
   return {}
  }
  if(op==='sidebar'){
   only(data,['op'])
   return {sidebar}
  }
  if(op==='status'){
   only(data,['op'])
   return membership(await call('private_status'),sidebar)
  }
  if(op==='refreshSidebar'){
   only(data,['op'])
   check(typeof discover==='function','SIDEBAR')
   return {count:receive(discover())}
  }
  if(op==='archive'){
   only(data,['op','projectId','revision','archived'])
   check(id(data.projectId)&&Number.isSafeInteger(data.revision)&&typeof data.archived==='boolean')
   return archiveProject(data)
  }
  if(op==='resolvePack'){
   only(data,['op','projectId','revision','index','pluginId'])
   const {projectId,revision,index,pluginId}=data
   const p=await project(projectId,revision)
   check(Number.isSafeInteger(index)&&index>=0&&index<p.roots.length&&featurePackages.includes(pluginId))
   check(p.grants.includes('packs')&&p.grants.includes('sync')&&assigned(p,'sync','pack_resolve')&&packSelection(p,pluginId).items.length,'ACCESS')
   const result=await call('pack_resolve',{projectId,root:p.roots[index],pluginId})
   check(result.projectId===projectId&&result.pluginId===pluginId,'PROJECT')
   await project(projectId,revision)
   return result
  }
  if(op==='contribution'){
   only(data,['op','projectId','revision','destination','ids','allRoots'])
   const {projectId,revision,destination,ids,allRoots}=data
   const p=await project(projectId,revision)
   checkContribution(p,'preview',allRoots)
   check(['project','company','generic'].includes(destination)&&typeof allRoots==='boolean')
   const input={projectId,destination}
   if(ids!==undefined){
    check(list(ids,x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),4096)&&ids.length)
    input.ids=ids
   }
   const {previewId,expiresAt,...result}=await call('contribution_preview',input)
   check(result.projectId===projectId&&result.destination===destination&&result.localOnly===true&&Array.isArray(result.items),'PROJECT')
   await project(projectId,revision)
   if(!ids||result.status!=='review'||p.items.includes('exclude:sync_contribution_apply'))return result
   check(result.items.length===ids.length&&result.items.every(x=>ids.includes(x.id))&&text(previewId,128)&&Number.isSafeInteger(expiresAt),'PRIVATE')
   for(const [key,item] of proposals)if(item.until<=now())proposals.delete(key)
   if(proposals.size>=24)proposals.delete(proposals.keys().next().value)
   const ticket=opaque(),until=Math.min(now()+300000,expiresAt)
   proposals.set(ticket,{input:structuredClone(input),previewId,expiresAt,until,revision,allRoots})
   return {...result,ticket,until}
  }
  if(op==='contributionApply'){
   only(data,['op','ticket','confirm'])
   const t=proposals.get(data.ticket)
   check(data.confirm===true&&t&&t.until>now(),'STALE')
   proposals.delete(data.ticket)
   const p=await project(t.input.projectId,t.revision)
   checkContribution(p,'apply',t.allRoots)
   return call('contribution_apply',{...t.input,previewId:t.previewId,expiresAt:t.expiresAt,confirm:true})
  }
  if(op==='fingerprint'){
   only(data,['op','projectId','sidebarId','index','revision','kinds','confirm','root'])
   const {projectId,sidebarId,index,revision,kinds}=data
   check(id(projectId)&&Number.isSafeInteger(index)&&index>=0&&list(kinds,k=>['d','g'].includes(k),2)&&kinds.length&&data.confirm===true)
   const state=await call('private_status')
   const p=state.projects.find(s=>s.projectId===projectId)
   check(p&&revision===state.revision,'STALE')
   let roots
   if(sidebarId===undefined){
    check(p.linked&&p.grants.includes('recovery'),'ACCESS')
    roots=p.roots
   }else{
    const s=sidebar?.projects.find(q=>q.projectId===sidebarId)
    check(s&&sidebarIdOk(sidebarId)&&!state.projects.some(q=>q.projectId!==projectId&&q.sidebarId===sidebarId),'SIDEBAR')
    check(kinds.every(k=>p.items.some(x=>refItem.exec(x)?.[1]===k)),'ACCESS')
    roots=s.rootPaths
   }
   check(index<roots.length&&data.root===roots[index],'SIDEBAR')
   const dev=(await call('roots_status')).DEV_ROOT?.effective
   const items=references(dev,roots[index],projectId,kinds)
   if(sidebarId!==undefined)return {results:kinds.map(k=>{
    const item=items.find(x=>refItem.exec(x)[1]===k)
    return {kind:k,status:!item?'missing':p.items.includes(item)?'same':'different'}
   })}
   if(!issued||issued.revision!==revision||issued.projectId!==projectId)issued={revision,projectId,items:new Set()}
   for(const item of items)issued.items.add(item)
   return {items}
  }
  if(op==='search'){
   only(data,['op','projectId','query','index','offset'])
   const {projectId,query,index,offset}=data
   check(id(projectId)&&typeof query==='string'&&query.length<=200&&Number.isSafeInteger(index)&&index>=-1&&Number.isSafeInteger(offset)&&offset>=0)
   const s=await call('private_status')
   const p=s.projects.find(x=>x.projectId===projectId)
   check(p?.roots.length&&p.grants.includes('keeper')&&index<p.roots.length,'ACCESS')
   const tool=runtime('keeper')
   check(tool&&(/^0\.[45]\.\d+$/.test(tool.version)||/^0\.3\.\d+$/.test(tool.version)&&Number(tool.version.split('.')[2])>=2),'COMPAT')
   const root=p.roots[index===-1?(p.availableRootIndexes?.[0]??0):index]
   const body={projectId,root,query,offset,limit:index===-1?1:8}
   if(index===-1)body.allRoots=true
   const reply=JSON.parse(await cli(process.execPath,[tool.file,'knowledge_query'],body))
   check(reply.projectId===projectId,'PROJECT')
   if(index!==-1)return {projectId,roots:[{root,rootIndex:index,status:'ok',result:reply}]}
   check(reply.allRoots===true&&reply.roots.length===p.roots.length&&reply.roots.every(r=>p.roots[r.rootIndex]===r.root&&(!r.result||r.result.projectId===projectId)),'PROJECT')
   return reply
  }
  if(op==='preview'){
   only(data,['op','body','revision','independent'])
   validate(data.body,sidebar)
   const before=await call('private_status')
   check(before.revision===data.revision,'STALE')
   if(data.independent!==undefined)check(data.body.action==='link'&&typeof data.independent==='boolean')
   if(data.body.action==='link'&&!data.body.projectId){
    const key=rootSet(data.body.roots)
    check(data.independent===true||!before.projects.some(p=>p.roots.length&&rootSet(p.roots)===key),'SIDEBAR_SAME_ROOTS')
   }
   for(const item of data.body.items||data.body.preferences?.items||[]){
    if(!refItem.test(item))continue
    const p=before.projects.find(p=>p.projectId===data.body.projectId)
    check(data.body.action==='assign'&&p&&(p.items.includes(item)||(issued?.revision===before.revision&&issued.projectId===p.projectId&&issued.items.has(item)&&p.linked&&p.grants.includes('recovery'))),'ACCESS')
   }
   const result=await call('private_preview',data.body)
   check(Array.isArray(result.conflicts)&&Array.isArray(result.changes),'PRIVATE')
   if(result.conflicts.length||!result.previewId)return result
   const ticket=opaque()
   for(const [k,v] of tickets)if(v.until<=now())tickets.delete(k)
   if(tickets.size>=24)tickets.delete(tickets.keys().next().value)
   const until=Math.min(now()+300000,typeof result.expiresAt==='number'?result.expiresAt:Infinity)
   tickets.set(ticket,{until,body:structuredClone(data.body),previewId:result.previewId,revision:before.revision,snapshot:data.body.action==='link'?sidebar:null})
   return {...result,ticket,until}
  }
  check(op==='apply')
  only(data,['op','ticket','confirm'])
  const item=tickets.get(data.ticket)
  check(item&&data.confirm===true&&item.until>now()&&(!item.snapshot||item.snapshot===sidebar),'STALE')
  tickets.delete(data.ticket)
  check((await call('private_status')).revision===item.revision,'STALE')
  if(!['assign','settings'].includes(item.body.action)||item.body.target!==undefined||item.body.switches!==undefined)auto.invalidate()
  const result=await call('private_apply',{...item.body,previewId:item.previewId,confirm:true})
  tickets.clear();proposals.clear()
  await onChange(result,item.body)
  return item.body.action==='sync'?auto.manual(result):result
 }
 return {receive,run,invalidate:auto.invalidate}
}
