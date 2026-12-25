import {execFile} from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import {workspaceErrors} from './workspace.mjs'
import {inventory as inspect,fold,text} from './installed.mjs'
const win=process.platform==='win32'
const join=path.join
const plugins=['turing-keeper','turing-sync','turing-mcp']
const origin='CaptainRex0428/RestArtToolSet'
const exact=p=>path.isAbsolute(p)&&fold(fs.realpathSync.native(p))===fold(path.resolve(p))
function executable(){
 const dirs=(process.env.PATH||'').split(path.delimiter)
 if(win&&process.env.LOCALAPPDATA)dirs.unshift(join(process.env.LOCALAPPDATA,'Programs/OpenAI/Codex/bin'))
 for(const d of dirs)try{
  const file=join(d,win?'codex.exe':'codex')
  if(exact(d)&&fold(path.resolve(d))!==fold(process.cwd())&&fs.statSync(file).isFile())return fs.realpathSync.native(file)
 }catch{}
}
function stateFile(){
 return join(process.env.TURING_SYNC_HOME||join(os.homedir(),'.turing/toolset/sync'),'private/state.json')
}
export function inventory(){
 const {market,rows}=inspect()
 const cfg=join(process.env.CODEX_HOME||join(os.homedir(),'.codex'),'config.toml')
 let managed=false
 if(rows[2].status==='ready'&&rows[1].status==='disabled'&&rows.slice(0,2).every(r=>r.marked)){
  try{
   const record=JSON.parse(text(stateFile(),16_000_000)).nativeDefaults
   managed=record.file===fold(path.resolve(cfg))&&[2,3].includes(record.disabled.length)&&rows.slice(0,2).every(r=>record.disabled.includes(r.id))&&record.disabled.every(id=>plugins.includes(id)&&rows.some(r=>r.id===id&&r.marked))
  }catch{}
 }
 return {market,rows,managed}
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
   reject(Error(e.killed?'TIMEOUT':workspaceErrors.includes(key)?key:/^SCOPE_|^PROJECT_|^PACKAGE_/.test(key)?'ACCESS':/^PRIVATE_/.test(key)?'PRIVATE':'FAILED'))
  })
  p.stdin.on('error',()=>{})
  p.stdin.end(input===undefined?'':JSON.stringify(input))
 })
}
export async function cli(file,args,input){
 const name=path.basename(args[0],'.mjs')
 if(file!==process.execPath||!['sync','keeper'].includes(name))throw Error('SOURCE')
 const tool=runtime(name)
 if(!tool||tool.file!==args[0])throw Error('SOURCE')
 if(tool.managed){
  if(!/^(?:scope|private)_(?:status|preview|apply)$/.test(args[1]))throw Error('ACCESS')
  if(args[1]!=='scope_status'){
   const status=JSON.parse(await child(file,[tool.file,'scope_status'],{user:true}))
   if(status.user?.canRollback!==true)throw Error('ACCESS')
  }
 }
 return child(file,args,input)
}
export async function sync(op,data){
 const t=runtime('sync')
 if(!t)throw Error('SYNC')
 return JSON.parse(await cli(process.execPath,[t.file,op],data))
}
export function installPlan(op,ids=[]){
 const info=inventory()
 const exe=executable()
 if(!exe)throw Error('CLI')
 if(!Array.isArray(ids)||new Set(ids).size!==ids.length)throw Error('INPUT')
 if(op==='add'&&info.market==='absent'&&!ids.length)return {exe,info,args:[['plugin','marketplace','add',origin,'--ref','main']]}
 if(info.market!=='verified'||info.managed)throw Error('SOURCE')
 if(op==='upgrade'&&!ids.length)return {exe,info,args:[['plugin','marketplace','upgrade','restart-toolset']]}
 if(op!=='install'||!ids.length||!ids.every(id=>plugins.includes(id)&&info.rows.some(r=>r.id===id&&r.status==='missing')))throw Error('SOURCE')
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
