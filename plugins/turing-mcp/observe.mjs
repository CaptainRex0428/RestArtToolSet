// A passive, fail-silent PostToolUse observer. No model-facing hook output.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {mappedProject} from './access.mjs'
import {fold} from './installed.mjs'
import {privateHome} from './project-policy.mjs'
import {usageContext,usageIdentity,digestUsage,checkUsage} from './usage-reader.mjs'

const self=fold(fileURLToPath(new URL('./mcp.mjs',import.meta.url)))
const cache=()=>path.join(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),'plugins/cache/restart-toolset')
const executors={node:/\.(?:mjs|js|cjs)$/,python:/\.py$/,python3:/\.py$/,pwsh:/\.ps1$/,bash:/\.sh$/,sh:/\.sh$/}
const local=s=>typeof s==='string'&&s.length<=1024&&!/^[/\\]{2}|[\x00-\x1f]/.test(s)

// Deliberately parse only a complete, single direct command. A mention, glob,
// search, pipeline, redirect or compound expression cannot identify the tool.
function target(event){
 const input=event.tool_input
 if(event.tool_name==='Read'||event.tool_name==='read_file'){
  const file=input?.file_path??input?.path
  if(local(file)&&fold(path.basename(file))===fold('SKILL.md'))return {file,kind:'entry'}
  return
 }
 if(event.tool_name!=='Bash')return
 const command=input?.command
 if(typeof command!=='string'||command.length>4096||/[\x00-\x1f;&|<>$\x60*?![\]{}]/.test(command))return
 const match=command.trim().match(/^(cat(?: --)?|Get-Content(?: -Raw)?(?: -(?:Literal)?Path)?|node(?:\.exe)?|python3?(?:\.exe)?|pwsh(?:\.exe)? -File|bash|sh|blender(?:\.exe)? (?:--background )?--python) +(?:"([^"]+)"|'([^']+)'|([^\s'"()]+))((?: +[\w.+-]+)*)$/i)
 if(!match)return
 const file=match[2]||match[3]||match[4]
 if(!local(file)||file.includes('%')||file.split(/[\\/]/).includes('..'))return
 const tool=match[1].split(' ')[0].toLowerCase().replace(/\.exe$/,'')
 if(tool==='cat'||tool==='get-content'){
  if(fold(path.basename(file))===fold('SKILL.md')&&(!match[5]||tool==='get-content'&&/^ +-Raw$/i.test(match[5])))return {file,kind:'entry'}
 }else if(executors[tool==='blender'?'python':tool]?.test(fold(file))&&!match[5].includes('--eval'))return {file,kind:'script'}
}
function resolveFile({file,kind},cwd,root){
 const absolute=path.resolve(cwd,file)
 const relative=base=>fold(path.relative(base,absolute).split(path.sep).join('/'))
 const suffix=kind==='entry'?fold('SKILL.md'):'scripts/'
 const localSkill=relative(root).match(/^((?:\.agents|\.codex)\/skills|plugins\/[^/]+\/skills)\/([^/]+)\/(.+)$/)
 const cached=relative(cache()).match(/^(turing-[a-z-]+)\/(\d+\.\d+\.\d+)\/skills\/([^/]+)\/(.+)$/)
 const remainder=localSkill?.[3]||cached?.[4]
 if(!remainder?.startsWith(suffix)||kind==='entry'&&remainder!==suffix)return
 if(!path.isAbsolute(file)&&fold(fs.realpathSync.native(cwd))!==fold(cwd))return
 return {kind,source:localSkill?.[1]||'restart-toolset',pluginId:cached?.[1]||'',skillId:localSkill?.[2]||cached[3],
  script:kind==='script'?remainder:'',tool:'',requestedVersion:cached?.[2]}
}
function outcome(response,kind){
 if(response?.isError===true||response?.is_error===true)return -1
 if(kind!=='mcp'){
  const exit=response?.exit_code??response?.exitCode??response?.metadata?.exit_code
  if(Number.isSafeInteger(exit))return exit===0?1:-1
 }
 // Unified exec can report only stdout. Even a convincing-looking "Exit
 // code" header can be ordinary file content. Do not inspect response text.
 return response?.isError===false||response?.is_error===false?1:0
}
function acquire(lock){
 const wait=new Int32Array(new SharedArrayBuffer(4)),deadline=performance.now()+1200
 for(;;){
  try{return fs.openSync(lock,'wx',0o600)}
  catch(error){
   if(error.code!=='EEXIST'||performance.now()>=deadline)throw error
   Atomics.wait(wait,0,0,12)
  }
 }
}
function observe(e){
 if(e?.hook_event_name!=='PostToolUse'||e.hook_active===true||!local(e.cwd)||!Object.hasOwn(e,'tool_response')||
  ![e.tool_use_id,e.turn_id].every(id=>typeof id==='string'&&id.length>0&&id.length<=256))return
 const rpc=typeof e.tool_name==='string'&&e.tool_name.match(/^mcp__turing_(mcp|sync|distill|catalog|keeper|export)__([a-z_]{2,64})$/)
 const candidate=rpc?null:target(e)
 if(!candidate&&!rpc||rpc&&/(?:_search|_skill_find|_query)$/.test(rpc[2]))return
 if(!fs.existsSync(path.join(privateHome(),'usage-optin.json')))return
 const {projectId,root}=mappedProject(e.cwd)
 const input=e.tool_input
 if(rpc&&(input?.projectId!==projectId||!local(input.root)||fold(input.root)!==root||input.allRoots===true))return
 if(!rpc&&[input?.cwd,input?.workdir].some(dir=>dir!==undefined&&(!local(dir)||fold(dir)!==fold(e.cwd))))return
 const identity=rpc?{kind:'mcp',source:'restart-toolset',pluginId:'turing-'+rpc[1],tool:rpc[2],skillId:'',script:''}:
  resolveFile(candidate,e.cwd,root)
 if(!identity)return
 const {kind,pluginId,tool,script,requestedVersion}=identity
 const ctx=usageContext(projectId,root,['turing-mcp',pluginId||'turing-sync'])
 if(!ctx||fold(ctx.packages.get('turing-mcp').file)!==self)return
 const {version,fingerprint,source=identity.source,skillId=identity.skillId}=usageIdentity(ctx,identity)
 if(requestedVersion&&requestedVersion!==version)return
 const id=digestUsage([ctx.scope,e.turn_id,e.tool_use_id])
 // Serialize the final authorization check and insert with Manager opt-in
 // changes and Sync revocations. Never take over a stale or foreign lock.
 const lock=path.join(privateHome(),'state.lock')
 const handle=acquire(lock)
 let db
 try{
  checkUsage(ctx)
  const {DatabaseSync}=process.getBuiltinModule('node:sqlite')
  if(!fs.existsSync(ctx.file))fs.closeSync(fs.openSync(ctx.file,'wx',0o600))
  db=new DatabaseSync(ctx.file)
  db.exec('PRAGMA trusted_schema=OFF;PRAGMA temp_store=MEMORY;PRAGMA busy_timeout=250;'+
   'CREATE TABLE IF NOT EXISTS usage_events (id TEXT PRIMARY KEY,scope TEXT,at INTEGER,kind TEXT,source TEXT,'+
   'pluginId TEXT,skillId TEXT,version TEXT,tool TEXT,script TEXT,fingerprint TEXT,outcome INTEGER) STRICT;'+
   'CREATE INDEX IF NOT EXISTS usage_scope ON usage_events(scope,at);')
  checkUsage(ctx)
  db.prepare('INSERT OR IGNORE INTO usage_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
   .run(id,ctx.scope,Date.now(),kind,source,pluginId,skillId,version,tool,script,fingerprint,outcome(e.tool_response,kind))
 }finally{
  try{db?.close()}finally{fs.closeSync(handle);fs.unlinkSync(lock)}
 }
}
try{
 const blocks=[]
 let size=0
 for await(const block of process.stdin){
  size+=block.length
  if(size>1048576)break
  blocks.push(block)
 }
 if(size<=1048576)observe(JSON.parse(Buffer.concat(blocks).toString('utf8').replace(/^\uFEFF/,'')))
}catch{/* Never disclose or block the original tool call. */}
