import {execFile} from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import {packErrors} from './pack-service.mjs'
import {workspaceErrors} from './workspace.mjs'
import {packageIds,packageName,featurePackages,directionSkill,skillIds} from './project-policy.mjs'
import {featureInventory as inspect} from './pack-state.mjs'
import {fold,text} from './installed.mjs'
const win=process.platform==='win32'
const join=path.join
const plugins=packageIds.filter(id=>id!=='turing-manager')
const origin='CaptainRex0428/RestArtToolSet'
const exact=p=>path.isAbsolute(p)&&fold(fs.realpathSync.native(p))===fold(path.resolve(p))
export function executable(){
 const dirs=(process.env.PATH||'').split(path.delimiter)
 if(win&&process.env.LOCALAPPDATA)dirs.unshift(join(process.env.LOCALAPPDATA,'Programs/OpenAI/Codex/bin'))
 for(const d of dirs)try{
  const file=join(d,win?'codex.exe':'codex')
  if(exact(d)&&fold(path.resolve(d))!==fold(process.cwd())&&fs.statSync(file).isFile())return fs.realpathSync.native(file)
 }catch{}
}
export function stateFile(){
 return join(process.env.TURING_SYNC_HOME||join(os.homedir(),'.turing/toolset/sync'),'private/state.json')
}
export function inventory(){
 const {market,rows}=inspect()
 const cfg=join(process.env.CODEX_HOME||join(os.homedir(),'.codex'),'config.toml')
 let managed=false
 if(rows[2].status==='ready'&&rows[1].status==='disabled'&&rows.slice(0,2).every(r=>r.marked)){
  try{
   const record=JSON.parse(text(stateFile(),16_000_000)).nativeDefaults
   managed=record.file===fold(path.resolve(cfg))&&record.disabled.length>=2&&record.disabled.length<=plugins.length&&rows.slice(0,2).every(r=>record.disabled.includes(r.id))&&record.disabled.every(id=>plugins.includes(id)&&rows.some(r=>r.id===id&&r.marked))
  }catch{}
 }
 return {market,rows,managed}
}
// Use approved category labels only from the verified, installed Sync.
export function packageMenu({rows}){
 const byId=new Map(),labels=new Map()
 const sync=rows.find(r=>r.id==='turing-sync'&&['ready','disabled'].includes(r.status))
 if(sync)try{
  const {categories}=JSON.parse(text(join(path.dirname(sync.file),'catalog.json'),65536))
  for(const category of categories)for(const entry of category.items){
   const id=packageName(entry.id)
   if(!packageIds.includes(id)||entry.status==='entry'||typeof entry.name!=='string')continue
   const name=entry.name.slice(0,72),description=String(entry.description||'').slice(0,200)
   if(entry.id===id||'turing-'+entry.id===id)byId.set(id,{category:String(category.name).slice(0,48),name,description})
   if(featurePackages.includes(id)&&entry.id!=='game-dev'){
    labels.set(directionSkill(entry.id),{name,description})
    if(['turing-three-d','turing-gamer','turing-development'].includes(id)){
     byId.set(id,{category:String(category.name).slice(0,48),name:{'turing-three-d':'3D','turing-gamer':'Gamer','turing-development':'Development'}[id]})
    }
   }
  }
 }catch{}
 return rows.filter(row=>plugins.includes(row.id)&&row.version&&row.hash&&row.status!=='unverified'&&(!featurePackages.includes(row.id)||row.features)).map(({id,version,status,features})=>({
  id,version,status,feature:featurePackages.includes(id),skills:skillIds(id,features?.active),features,...byId.get(id),
  labels:Object.fromEntries(skillIds(id).filter(k=>labels.has(k)).map(k=>[k,labels.get(k)]))
 }))
}
export function safeInfo(info){
 return {market:info.market,managed:info.managed,rows:info.rows.map(({id,version,status})=>({id,status,version:version||null}))}
}
export function runtime(name){
 const inv=inventory(),row=inv.rows.find(x=>x.id==='turing-'+name)
 if(row?.status==='ready'||(inv.managed&&name==='sync'))return {file:row.file,version:row.version,managed:!row.enabled}
}
export function child(file,args,input,timeout=60000){
 return new Promise((resolve,reject)=>{
  const p=execFile(file,args,{cwd:os.homedir(),env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never'},windowsHide:true,shell:false,encoding:'utf8',timeout,maxBuffer:4_000_000},(e,out,err)=>{
   if(!e)return resolve(out)
   let key=''
   try{key=JSON.parse(err).error.split(/[^A-Z_]/)[0]}catch{}
   reject(Error(e.killed?'TIMEOUT':workspaceErrors.includes(key)||packErrors.includes(key)||key==='HUB_INDEX_MISSING'||/^(?:DAV|GIT|SFTP|FOLDER|API)_[A-Z_]+$/.test(key)?key:/^SCOPE_|^PROJECT_|^PACKAGE_/.test(key)?'ACCESS':/^PRIVATE_/.test(key)?'PRIVATE':'FAILED'))
  })
  p.stdin.on('error',()=>{})
  p.stdin.end(input===undefined?'':JSON.stringify(input))
 })
}
export async function cli(file,args,input,timeout){
 const name=path.basename(args[0],'.mjs')
 if(file!==process.execPath||!['sync','keeper','distill','catalog'].includes(name))throw Error('SOURCE')
 if(name==='catalog'&&(args.length!==2||!['status','preview','apply'].includes(args[1])))throw Error('SOURCE')
 if(name==='distill'&&(args.length!==2||args[1]!=='status'))throw Error('SOURCE')
 const tool=runtime(name)
 if(!tool||tool.file!==args[0])throw Error('SOURCE')
 if(tool.managed){
  if(!/^(?:scope|private)_(?:status|preview|apply)$/.test(args[1]))throw Error('ACCESS')
  if(args[1]!=='scope_status'){
   const status=JSON.parse(await child(file,[tool.file,'scope_status'],{user:true}))
   if(status.user?.canRollback!==true)throw Error('ACCESS')
  }
 }
 return child(file,args,input,timeout)
}
export async function catalogQuery(op,input){
 const t=runtime('catalog')
 if(!t)throw Error('ACCESS')
 return JSON.parse(await cli(process.execPath,[t.file,op],input,15000))
}
export async function distillStatus(op,data,timeout){
 const t=runtime('distill')
 if(!t||op!=='status')throw Error('ACCESS')
 return JSON.parse(await cli(process.execPath,[t.file,op],data,timeout))
}
export async function sync(op,data,timeout){
 const t=runtime('sync')
 if(!t)throw Error('SYNC')
 return JSON.parse(await cli(process.execPath,[t.file,op],data,timeout))
}
export function installPlan(op,ids=[]){
 const info=inventory()
 const exe=executable()
 if(!exe)throw Error('CLI')
 if(!Array.isArray(ids)||new Set(ids).size!==ids.length)throw Error('INPUT')
 if(op==='add'&&info.market==='absent'&&!ids.length)return {exe,info,args:[['plugin','marketplace','add',origin,'--ref','main']]}
 if(info.market!=='verified'||info.managed||info.rows.some(r=>r.marked||r.status==='unverified'))throw Error('SOURCE')
 // Installing a feature bundle only places the plugin on this machine. Its
 // skills remain unavailable until each project grants the bundle in Manager.
 // Keep those two decisions separate so every market card can use the same
 // “＋ 安装” action.
 if(op!=='install'||!ids.length||!ids.every(id=>plugins.includes(id)&&info.rows.some(r=>r.id===id&&r.hash&&r.status==='missing')))throw Error('SOURCE')
 return {exe,info,args:ids.map(id=>['plugin','add',id+'@restart-toolset'])}
}
export async function install(op,ids,before){
 const completed=[]
 for(const [index,args] of before.args.entries()){
  try{
   const plan=installPlan(op,ids.slice(index))
   if(plan.exe!==before.exe||plan.info.market!==before.info.market||plan.info.rows.some((r,i)=>r.hash!==before.info.rows[i].hash||(!completed.includes(r.id)&&r.status!==before.info.rows[i].status)))throw Error('STALE')
   await child(plan.exe,args,undefined,90000)
   const result=inventory()
   if(result.market!=='verified'||op==='install'&&!result.rows.some(r=>r.id===ids[index]&&r.status==='ready'))throw Error('FAILED')
   completed.push(ids[index]||op)
  }catch{return {completed,failed:ids[index]||op}}
 }
 return {completed}
}
