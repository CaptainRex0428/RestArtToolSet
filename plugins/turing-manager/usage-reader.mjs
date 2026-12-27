// Shared by the observer and Manager. Reading must never initialize the store.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {privateHome,readRegistry,assigned,knownTool,projectEnabled,featurePackages} from './project-policy.mjs'
import {inventory,fold,text} from './installed.mjs'
import {approvedItems,describeFeatures} from './pack-state.mjs'

const {join}=path
const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false})
const hash=value=>createHash('sha256').update(value).digest('hex')
export const digestUsage=parts=>hash(JSON.stringify(parts))
const requireValue=ok=>{if(!ok)throw Error('USAGE_DENIED')}
const contains=(root,file)=>{
 const part=path.relative(root,file)
 return !path.isAbsolute(part)&&part!=='..'&&!part.startsWith('..'+path.sep)
}
const validId=s=>typeof s==='string'&&/^[\p{L}\p{N}][\p{L}\p{N} _+().-]{0,95}$/u.test(s)&&!/[. ]$|(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA)[\w-]{8,}/i.test(s)
export function usageEnabled(p){
 try{
  if(!p?.linked||!p.epoch||!p.projectId)return false
  const doc=JSON.parse(text(join(privateHome(),'usage-optin.json'),262144))
  return doc.schema===1&&Object.keys(doc).length===2&&Array.isArray(doc.enabled)&&
    doc.enabled.every(r=>Object.keys(r).length===2&&typeof r.projectId==='string'&&typeof r.epoch==='string')&&
    doc.enabled.filter(r=>r.projectId===p.projectId).length===1&&
    doc.enabled.some(r=>r.projectId===p.projectId&&r.epoch===p.epoch)
 }catch{return false}
}
function databaseFile(checkJournals=true){
 const dir=privateHome()
 for(let d=dir;path.dirname(d)!==d;d=path.dirname(d)){
  requireValue(!/^(?:BaiduSync.*|OneDrive.*|Dropbox|iCloud Drive|Google Drive)$/i.test(path.basename(d))&&!stat(join(d,'.git')))
 }
 const file=join(dir,'usage.sqlite')
 const s=stat(file)
 requireValue(!s||s.isFile()&&s.nlink===1&&s.size<=64*1024*1024)
 if(checkJournals)for(const suffix of ['-journal','-wal','-shm'])requireValue(!stat(file+suffix))
 return file
}
export function usageContext(projectId,root,ids){
 const state=readRegistry()
 requireValue(typeof root==='string'&&path.isAbsolute(root)&&!/^[/\\]{2}/.test(root)&&fold(path.resolve(root))===fold(root))
 root=fold(root)
 const p=state?.projects.find(x=>x.projectId===projectId&&x.linked&&x.roots.includes(root))
 requireValue(p&&p.grants.includes('mcp')&&assigned(p,'mcp')&&!state.ambiguousRoots.includes(root)&&
   state.projects.filter(x=>x.roots.includes(root)).length===1&&
   !state.protectedRoots.some(r=>contains(r,privateHome())||contains(privateHome(),r)||r!==root&&(contains(root,r)||contains(r,root))))
 if(!usageEnabled(p))return null
 for(let d=root;path.dirname(d)!==d;d=path.dirname(d))requireValue(fs.lstatSync(d).isDirectory())
 requireValue(fold(fs.realpathSync.native(root))===root)
 // Writers recheck sidecars under the exclusive lock, so an active writer
 // doesn't look like a foreign journal to another waiting observer.
 const file=databaseFile(!ids)
 const rows=inventory(ids??(!stat(file)?['turing-mcp']:undefined)).rows
 const packages=new Map()
 for(const row of rows){
  if(!row.file||!projectEnabled(row,root,projectId,state))continue
  const pin=[...state.preferences.items,...p.items].filter(x=>x.startsWith('version:'+row.id+'@')).at(-1)?.split('@')[1]
  if(!pin||pin==='market'||pin===row.version)packages.set(row.id,row)
 }
 requireValue(packages.has('turing-mcp'))
 return {file,p,root,packages,revision:state.revision,scope:digestUsage([projectId,root,p.epoch])}
}
export function checkUsage(ctx){
 requireValue(readRegistry()?.revision===ctx.revision&&usageEnabled(ctx.p)&&databaseFile()===ctx.file)
}
// Never infer identity from a basename. Resolve one exact local definition or
// a verified installed index, not another project, link, cache or marketplace.
export function usageIdentity(ctx,{kind,pluginId,source,skillId,tool,script}){
 const {packages,p,root}=ctx
 const row=packages.get(pluginId)
 if(kind==='mcp'){
  const role=pluginId.slice(7),prefix=(role==='mcp'?'turing':role)+'_'
  requireValue(source==='restart-toolset'&&row&&skillId===''&&script===''&&knownTool(tool)&&tool.startsWith(prefix)&&
    !/(?:_search|_skill_find|_query)$/.test(tool)&&p.grants.includes(role)&&assigned(p,role,tool.slice(prefix.length)))
  const meta=JSON.parse(text(join(path.dirname(row.file),'.mcp.json'),65536))
  requireValue(Object.hasOwn(meta.mcpServers,'turing_'+role))
  return {version:row.version,fingerprint:row.hash}
 }
 requireValue(validId(skillId)&&tool===''&&(kind==='entry'&&script===''||kind==='script'&&
  /^scripts\/[a-zA-Z0-9][\w.-]{0,95}\.(?:mjs|js|cjs|py|ps1|sh)$/.test(script)))
 let dir
 if(source==='restart-toolset'){
  requireValue(row)
  dir=path.dirname(row.file)
  if(featurePackages.includes(pluginId)){
   requireValue(p.grants.includes('packs')&&approvedItems(p,pluginId).includes(skillId)&&
    describeFeatures(dir,pluginId,row.version).active.includes(skillId))
  }else{
   const role=pluginId.slice(7)
   requireValue(p.grants.includes(role)&&assigned(p,role))
  }
  const index=JSON.parse(text(join(dir,'skill-index.json'),1048576))
  const skill=index.skills.find(item=>item.skillId===skillId)
  requireValue(index.schema===1&&index.version===row.version&&index.pluginId===pluginId&&skill?.entry==='SKILL.md'&&
    skill.files.some(item=>item.path===(script||'SKILL.md')))
  return {version:row.version,fingerprint:row.hash}
 }
 requireValue(pluginId===''&&packages.has('turing-sync')&&p.grants.includes('sync')&&assigned(p,'sync','preview'))
 let plugin=source.match(/^plugins\/([^/]+)\/skills$/)?.[1]
 requireValue(source==='.agents/skills'||source==='.codex/skills'||validId(plugin))
 dir=join(root,source,skillId)
 for(let d=dir;d!==root;d=path.dirname(d)){
  requireValue(d!==path.dirname(d)&&fs.lstatSync(d).isDirectory()&&!stat(join(d,'.git')))
 }
 const actual=fs.realpathSync.native(dir)
 requireValue(fold(actual)===fold(dir))
 skillId=path.basename(actual)
 if(plugin){
  plugin=path.basename(path.dirname(path.dirname(actual)))
  source='plugins/'+plugin+'/skills'
  requireValue(JSON.parse(text(join(root,'plugins',plugin,'.codex-plugin/plugin.json'),65536)).name===plugin)
 }
 const fingerprint=file=>{
  const info=fs.lstatSync(file)
  requireValue(info.isFile()&&info.nlink===1&&info.size<=1048576&&fold(fs.realpathSync.native(file))===fold(file))
  return hash(fs.readFileSync(file))
 }
 const version=fingerprint(join(dir,'SKILL.md'))
 return {version,skillId,source,fingerprint:script?fingerprint(join(dir,script)):version}
}

const empty=status=>({status,items:[],partial:false})
export function readUsage({projectId,root,days=30,limit=500}){
 let db,ctx
 try{
  if(![0,7,30,90].includes(days)||!Number.isInteger(limit)||limit<1||limit>500)return empty('denied')
  ctx=usageContext(projectId,root)
  if(!ctx)return empty('disabled')
  if(!stat(ctx.file)){checkUsage(ctx);return empty('empty')}
  const {DatabaseSync}=process.getBuiltinModule('node:sqlite')
  db=new DatabaseSync(ctx.file,{readOnly:true})
  db.exec('PRAGMA trusted_schema=OFF;PRAGMA query_only=ON;PRAGMA temp_store=MEMORY')
  const now=Date.now()
  const records=db.prepare('SELECT kind,pluginId,source,skillId,version,tool,script,fingerprint,COUNT(*) AS count,'+
   'SUM(outcome=1) AS successCount,SUM(outcome=-1) AS failureCount,SUM(outcome=0) AS unknownCount,MAX(at) AS lastAt '+
   'FROM usage_events WHERE scope=? AND at BETWEEN ? AND ? AND outcome IN (-1,0,1) '+
   'GROUP BY kind,pluginId,source,skillId,version,tool,script,fingerprint ORDER BY lastAt DESC LIMIT 1001')
   .all(ctx.scope,days?now-days*86400000:0,now)
  const items=new Map()
  let partial=records.length>1000
  for(const record of records.slice(0,1000)){
   const {script,fingerprint,...item}=record
   try{
    const live=usageIdentity(ctx,record)
    if(live.version!==item.version||live.fingerprint!==fingerprint){partial=true;continue}
    if(!item.pluginId){item.skillId=live.skillId;item.source=live.source}
   }catch{partial=true;continue}
   const key=JSON.stringify([item.kind,item.pluginId,item.source,item.skillId,item.version,item.tool])
   const prior=items.get(key)
   if(prior)for(const k of ['count','successCount','failureCount','unknownCount'])prior[k]+=item[k]
   else items.set(key,item)
  }
  checkUsage(ctx)
  return {status:items.size?'read':'empty',items:[...items.values()].slice(0,limit),partial:partial||items.size>limit}
 }catch(error){return empty(error.message==='USAGE_DENIED'?'denied':'unavailable')}
 finally{try{db?.close()}catch{/* A failed read never prevents Manager from opening. */}}
}
