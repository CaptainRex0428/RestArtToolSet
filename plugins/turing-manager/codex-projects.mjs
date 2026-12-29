import {projectSnapshot} from './workspace.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'

const absolute=value=>typeof value==='string'&&value.length>0&&path.isAbsolute(value)&&!/^[/\\]{2}/.test(value)&&!value.split(/[\\/]/).includes('..')
const cleanPath=value=>{
 let result=String(value||'').trim()
 if(result.startsWith('\\\\?\\UNC\\'))result='\\\\'+result.slice(8)
 else if(result.startsWith('\\\\?\\'))result=result.slice(4)
 return path.normalize(result)
}
const key=value=>cleanPath(value).toLowerCase()
const stableId=value=>{
 const hex=createHash('sha256').update('codex-project:'+key(value)).digest('hex').slice(0,32)
 return hex.slice(0,8)+'-'+hex.slice(8,12)+'-4'+hex.slice(13,16)+'-a'+hex.slice(17,20)+'-'+hex.slice(20,32)
}
const rootsFor=rows=>[...new Map(rows.map(row=>[key(row),cleanPath(row)])).values()]
const project=(id,name,roots,position=Number.MAX_SAFE_INTEGER)=>{
 const valid=rootsFor(roots.filter(absolute))
 if(!valid.length)return
 const projectId=id
 return {projectId,label:typeof name==='string'&&name.trim()?name.trim():path.basename(valid[0])||valid[0],path:valid[0],rootPaths:valid,projectKind:'local',hostId:'local',position}
}

function stateFiles(home){
 try{
  return fs.readdirSync(home,{withFileTypes:true}).filter(entry=>entry.isFile()&&/^state_\d+\.sqlite$/i.test(entry.name)).map(entry=>{
   const file=path.join(home,entry.name)
   return {file,mtime:fs.statSync(file).mtimeMs}
  }).sort((a,b)=>b.mtime-a.mtime).map(row=>row.file)
 }catch{return []}
}

function fromState(home){
 const files=stateFiles(home)
 for(const file of files){
  let db
  try{
   db=new DatabaseSync(file,{readOnly:true})
   const tables=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row=>row.name))
   if(!tables.has('projects')||!tables.has('project_roots'))continue
   // Only an explicit project flag is evidence of archival. Threads are unrelated.
   const flag=db.prepare('pragma table_info(projects)').all().some(c=>c.name==='archived')?'p.archived':'NULL'
   const rows=db.prepare('SELECT p.id,p.name,p.position,'+flag+' AS archived,r.position AS root_position,r.path FROM projects p LEFT JOIN project_roots r ON r.project_id=p.id ORDER BY p.position,r.position').all()
   const grouped=new Map()
   let complete=file===files[0]
   for(const row of rows){
    if(typeof row.id!=='string'){complete=false;continue}
    const item=grouped.get(row.id)||{id:row.id,name:row.name,position:Number.isSafeInteger(row.position)?row.position:Number.MAX_SAFE_INTEGER,roots:[],archived:row.archived===1}
    if(!absolute(row.path))complete=false
    if(typeof row.path==='string'&&row.path)item.roots.push(row.path)
    grouped.set(row.id,item)
   }
   return {complete,rows:[...grouped.values()].sort((a,b)=>a.position-b.position).flatMap(row=>{
    const item=project(row.id,row.name,row.roots,row.position)
    return item?[{...item,...(row.archived?{archived:true}:{})}]:[]
   })}
  }catch{}
  finally{try{db?.close()}catch{}}
 }
 return {complete:false,rows:[]}
}

function quotedKey(raw){
 const value=raw.trim()
 if(value.startsWith("'")&&value.endsWith("'"))return value.slice(1,-1).replaceAll("''", "'")
 if(value.startsWith('"')&&value.endsWith('"')){
  try{return JSON.parse(value)}catch{return}
 }
}

function fromConfig(home){
 const file=path.join(home,'config.toml')
 let lines
 try{lines=fs.readFileSync(file,'utf8').split(/\r?\n/)}catch{return []}
 const out=[],seen=new Set()
 for(const line of lines){
  const match=line.match(/^\s*\[projects\.(.+)\]\s*(?:#.*)?$/)
  if(!match)continue
  const root=quotedKey(match[1])
  if(!absolute(root))continue
  const normalized=key(root)
  if(seen.has(normalized))continue
  seen.add(normalized)
  out.push(project(stableId(root),path.basename(root),[root],out.length))
 }
 return out.filter(Boolean)
}

export function discoverCodexProjects({home=process.env.CODEX_HOME||process.env.CODEX_HOME_DIR||path.join(process.env.USERPROFILE||process.env.HOME||'', '.codex')}={}){
 if(typeof home!=='string'||!home)return {schemaVersion:2,projects:[]}
 const {rows:fromDatabase,complete}=fromState(home),databaseRoots=new Set(fromDatabase.flatMap(row=>row.rootPaths.map(key)))
 const rows=[...fromDatabase,...fromConfig(home).filter(row=>!row.rootPaths.some(root=>databaseRoots.has(key(root)))).map(row=>({...row,fallback:true}))]
 const byId=new Map()
 let skipped=0
 for(const row of rows){
  // A corrupt entry in the automatic registry must not reject its peers.
  // Validate supplied snapshots strictly before merging with this list.
  try{projectSnapshot({schemaVersion:2,projects:[row]})}catch{skipped++;continue}
  const roots=rootsFor(row.rootPaths)
  const existing=byId.get(row.projectId)
  if(existing){
   existing.rootPaths=rootsFor([...existing.rootPaths,...roots])
   existing.path=existing.rootPaths[0]
   continue
  }
  const copy={...row,path:roots[0],rootPaths:roots}
  byId.set(copy.projectId,copy)
 }
 const projects=[...byId.values()].sort((a,b)=>(a.position??Number.MAX_SAFE_INTEGER)-(b.position??Number.MAX_SAFE_INTEGER)).slice(0,256)
 return {schemaVersion:2,complete,skipped:skipped+byId.size-projects.length,projects:projects.map(({position,...row})=>row)}
}

export function mergeCodexSnapshots(database,supplied){
 // The live host may rotate IDs or remove a root before the previous local
 // SQLite rows disappear. Keep older candidates visible but never union old
 // roots into a live project, or infer permission from either source.
 const live=Boolean(supplied?.projects?.length&&!supplied.skipped&&supplied.complete!==false)
 const snapshots=live?[supplied,database]:[database,supplied]
 const rows=[],seenId=new Map()
 let skipped=0
 for(const snapshot of snapshots){
  if(!snapshot?.projects)continue
  skipped+=snapshot.skipped||0
  for(const row of snapshot.projects){
   if(!row?.projectId||!Array.isArray(row.rootPaths))continue
   const roots=rootsFor([row.path,...row.rootPaths])
   let target=seenId.get(row.projectId)
   if(!target){
    target={...row,path:roots[0],rootPaths:roots,projectKind:'local',hostId:'local',
     ...(live&&snapshot===database&&!row.fallback?{historical:true}:{})}
    rows.push(target)
    seenId.set(target.projectId,target)
   }else{
    if(live&&snapshot===database)continue
    if(!row.fallback)delete target.fallback
    const merged=rootsFor([...target.rootPaths,...roots])
    if(merged.length>64){skipped++;continue}
    target.rootPaths=merged
    target.path=target.rootPaths[0]
   }
  }
 }
 return {schemaVersion:2,complete:live||database?.complete===true,skipped:skipped+Math.max(0,rows.length-256),projects:rows.slice(0,256)}
}
