import fs from 'node:fs'
import path from 'node:path'
import {privateHome,readRegistry} from './project-policy.mjs'
import {checkedFile,lock,save} from './tool-store.mjs'

const fold=r=>process.platform==='win32'?path.resolve(r).toLowerCase():path.resolve(r)
export const rootSet=roots=>JSON.stringify([...new Set(roots.map(fold))].sort())
const file=()=>path.join(privateHome(),'manager-archive.json')
function archiveList(){
 const list=checkedFile(file(),65536)??{schema:1,projects:[]}
 if(list.schema!==1||!Array.isArray(list.projects)||list.projects.length>512||
    !list.projects.every(s=>typeof s==='string'&&/^[\w.-]{1,80}$/.test(s)))throw Error('STORAGE')
 return new Set(list.projects)
}

// A local display preference only. Never write into the project registry
// or the Codex database, never change grants or the portable settings.
export function archiveProject({projectId,revision,archived}){
 const dir=privateHome()
 if(!fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory())throw Error('STALE')
 const release=lock(path.join(dir,'state.lock'))
 try{
  const state=readRegistry()
  if(!state||state.revision!==revision||!state.projects.some(p=>p.projectId===projectId))throw Error('STALE')
  const current=archiveList()
  if(archived)current.add(projectId)
  else current.delete(projectId)
  save(file(),{schema:1,projects:state.projects.map(p=>p.projectId).filter(id=>current.has(id))})
  return {ok:true}
 }finally{release()}
}

// Equal root sets suggest a relink, never an identity or a grant. A subset
// of a larger workspace cannot identify its parent, even with the same name.
export function membership(state,sidebar){
 const archived=archiveList()
 const complete=sidebar?.complete===true&&!sidebar.skipped
 const byId=new Map((sidebar?.projects??[]).map(p=>[p.projectId,p]))
 const linked=new Set(state.projects.map(p=>p.sidebarId))
 const index=rows=>{
  const map=new Map()
  for(const row of rows){
   const key=rootSet(row.rootPaths??row.roots)
   if(!map.has(key))map.set(key,[])
   map.get(key).push(row)
  }
  return map
 }
 const managed=index(state.projects.filter(p=>p.roots.length))
 const active=s=>s&&!s.archived&&!s.fallback&&!s.historical
 const sides=index([...byId.values()].filter(active))
 const suggestions=new Map(),uncertain=new Set()
 const projects=[...byId.values()].map(s=>{
  const key=rootSet(s.rootPaths)
  const matches=(managed.get(key)??[]).filter(p=>p.sidebarId!==s.projectId)
  const row={...s,sameRoots:matches.map(p=>p.projectId)}
  if(!active(s)||linked.has(s.projectId))return row
  for(const p of matches)uncertain.add(p.projectId)
  const old=matches.length===1&&byId.get(matches[0].sidebarId)
  if(complete&&matches.length===1&&matches[0].linked&&(!old||old.historical&&!old.archived)&&sides.get(key)?.length===1){
   row.relinkId=matches[0].projectId
   suggestions.set(row.relinkId,s.projectId)
  }
  return row
 })
 const rows=state.projects.map(p=>{
  const s=byId.get(p.sidebarId),relinkId=suggestions.get(p.projectId)
  const sidebarStatus=s?.archived?'archived':(active(s)||relinkId)?'active':
    (!s||s.historical)&&complete&&p.sidebarId&&!uncertain.has(p.projectId)?'absent':'unknown'
  return {...p,sidebarStatus,localArchived:archived.has(p.projectId),...(relinkId?{relinkId}:{})}
 })
 return {state:{...state,projects:rows},sidebar:sidebar?{...sidebar,projects}:null}
}
