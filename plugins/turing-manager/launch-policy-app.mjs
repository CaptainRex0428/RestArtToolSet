// Only use the local Codex app-server transport. Never inspect transcripts,
// reach across profiles or execute a CLI resolved from a project or PATH.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawn} from 'node:child_process'
import readline from 'node:readline'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {proxyTransport} from './launch-policy-proxy.mjs'

const kinds=['cli','vscode','exec','appServer','subAgent','subAgentReview','subAgentCompact','subAgentThreadSpawn','subAgentOther','unknown']
const check=value=>{if(!value)throw Error('PRESERVE')}
const empty=page=>check(page?.data?.length===0&&page.nextCursor===null)
const one=page=>{check(page?.data?.length===1&&page.nextCursor===null);return page.data[0]}
const same=(a,b)=>path.relative(a,b)===''
const profile=()=>process.env.CODEX_HOME||path.join(os.homedir(),'.codex')
export const hashLaunch=text=>createHash('sha256').update(text).digest('hex')
export const skillFile=fileURLToPath(new URL('./skills/turing-manager/SKILL.md',import.meta.url))
const plugin='turing-manager@restart-toolset'
const mention=item=>item.type==='mention'&&['Turing Manager','turing-manager'].includes(item.name)&&item.path==='plugin://'+plugin||
 item.type==='skill'&&item.name==='turing-manager'&&path.isAbsolute(item.path)&&same(item.path,skillFile)
export function launchPrompt(text){
 if(typeof text!=='string')return false
 const command=text.trim()
 if(command==='打开管理器')return true
 const prefix=command.match(/^\[(@Turing Manager|@turing-manager|\$turing-manager)\]\(([^)\r\n]+)\)\s*打开管理器$/)
 return !!prefix&&mention({type:prefix[1][0]==='@'?'mention':'skill',name:prefix[1].slice(1),path:prefix[2]})
}
export function cliPath(){
 const home=os.homedir()
 const candidates=process.platform==='win32'?[path.join(home,'AppData/Local/Programs/OpenAI/Codex/bin/codex.exe'),
  ...[process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean).map(d=>path.join(d,'OpenAI/Codex/bin/codex.exe'))]:
  ['/Applications/Codex.app/Contents/Resources/codex','/usr/local/bin/codex','/usr/bin/codex','/opt/homebrew/bin/codex',path.join(home,'.local/bin/codex')]
 for(const file of candidates)try{
  const s=fs.lstatSync(file)
  const resolved=fs.realpathSync.native(file)
  const standalone=process.platform==='win32'&&/^\d+\.\d+\.\d+-(?:x86_64|aarch64)-pc-windows-msvc\\bin\\codex\.exe$/i.test(
   path.relative(path.join(home,'.codex/packages/standalone/releases'),resolved))
  if(path.isAbsolute(file)&&!/^[/\\]{2}/.test(file)&&s.isFile()&&(same(resolved,file)||standalone)&&path.isAbsolute(profile())&&!/^[\\/]{2}/.test(profile())&&
    same(fs.realpathSync.native(profile()),profile()))return resolved
 }catch{}
}
export async function withServer(run){
 const file=cliPath()
 check(file)
 const env={CODEX_HOME:profile()}
 for(const key of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','SystemRoot','WINDIR','ProgramData','LANG']){
  if(process.env[key])env[key]=process.env[key]
 }
 // Choose the transport before the first request. If a local host exists,
 // never open a second writer, even when the handshake or a request fails.
 const dir=path.join(profile(),'app-server-control')
 const stat=fs.lstatSync(dir,{throwIfNoEntry:false})
 if(stat)check(stat.isDirectory()&&same(dir,fs.realpathSync.native(dir)))
 const proxy=stat&&fs.readdirSync(dir).includes('app-server-control.sock')
 const child=spawn(file,proxy?['app-server','proxy']:['app-server','-c','analytics.enabled=false','-c','check_for_update_on_startup=false'],{
  cwd:path.dirname(file),env,stdio:['pipe','pipe','ignore'],windowsHide:true,shell:false})
 let next=0,pending,stale=false
 const stop=()=>{stale=true;pending?.reject(Error('PRESERVE'))}
 child.on('error',stop).on('exit',stop)
 child.stdin.on('error',stop)
 child.stdout.on('error',stop)
 const receive=line=>{
  try{
   check(line.length<1048576)
   const message=JSON.parse(line)
   if(message.method){
    if(['thread/started','thread/queue/changed','turn/started','thread/goal/updated','thread/attachment/updated','thread/unarchived'].includes(message.method))stop()
    return
   }
   check(pending&&pending.id===message.id&&!message.error&&message.result)
   pending.resolve(message.result)
  }catch{stop()}
 }
 const lines=proxy?proxyTransport(child,receive,stop):readline.createInterface({input:child.stdout,crlfDelay:Infinity}).on('line',receive)
 const write=text=>proxy?lines.write(text):child.stdin.write(text+'\n')
 const timer=setTimeout(stop,22000)
 const call=(method,params)=>new Promise((resolve,reject)=>{
  check(!stale)
  pending={id:++next,resolve,reject}
  write(JSON.stringify({jsonrpc:'2.0',id:next,method,params}))
 })
 try{
  const init=await call('initialize',{clientInfo:{name:'turing_manager',version:'1.0.0'},capabilities:{experimentalApi:true}})
  // Older servers can silently ignore experimental list filters.
  // A shared host uses the first local client's name as its prefix.
  const version=init.userAgent?.match(/^[A-Za-z0-9._-]+\/0\.(\d+)\.\d+ /)
  check(same(init.codexHome,profile())&&version&&Number(version[1])>=180)
  write('{"method":"initialized"}')
  return await run(call,proxy?'local':'independent')
 }finally{
  clearTimeout(timer)
  lines.close()
  child.stdin.end()
  if(child.exitCode===null)setTimeout(()=>{if(child.exitCode===null)child.kill()},1500).unref()
 }
}

export async function trustedHooks(call){
 const {data}=await call('hooks/list',{cwds:[]})
 check(data?.length===1&&data[0].errors.length===0)
 const rows=data[0].hooks.filter(h=>h.pluginId===plugin)
 for(const name of ['sessionStart','userPromptSubmit','postToolUse','subagentStart','interrupt','stop']){
  const hooks=rows.filter(h=>h.eventName===name),hook=hooks[0]
  check(hooks.length===1&&hook.source==='plugin'&&hook.enabled===true&&hook.handlerType==='command'&&
   ['trusted','managed'].includes(hook.trustStatus)&&!hook.async&&
   hook.matcher===(name==='postToolUse'?'^(Bash|mcp__codex_app__list_projects|mcp__turing_manager__manager_(open|status))$':null))
 }
}
// Summary views can omit tools entirely. Every tool must still have a
// one-to-one match in the turn's metadata and a successful, ordered hook.
function checkMetadata(page,candidate,items){
 const {turnId,callId,skillId,projectsId,statusId}=candidate
 check(Array.isArray(page?.data)&&page.nextCursor===null)
 if(page.unavailableTurnIds)check(page.unavailableTurnIds.length===0)
 const expected=[
  skillId&&[skillId,'command'],
  projectsId&&[projectsId,'list_projects'],
  [callId,'manager_open'],
  statusId&&[statusId,'manager_status']
 ].filter(Boolean)
 check(expected.every(([id])=>typeof id==='string'&&id)&&new Set(expected.map(([id])=>id)).size===expected.length)
 function verify(record,kind){
  if(record.status!=null)check(record.status==='completed')
  check(!record.error&&!record.isError&&!record.is_error)
  if(kind==='command'){
   check(['command','commandExecution'].includes(record.type))
   if(record.exitCode!==undefined)check(record.exitCode===0)
   return
  }
  check(record.type==='mcpToolCall'&&record.tool===kind)
  if(kind==='list_projects'){
   check(record.server==='codex_app'&&(record.pluginId==null||record.pluginId==='codex-app-tools@openai-bundled'))
  }else check(record.server==='turing_manager'&&record.pluginId===plugin)
  if(kind!=='manager_open'&&record.arguments!==undefined){
   const args=record.arguments
   check(args&&typeof args==='object'&&!Array.isArray(args)&&!Object.keys(args).length)
  }
 }
 let index=0
 for(const {record,turnId:id,sourceItemId} of page.data){
  check(id===turnId)
  if(['reasoning','commentary'].includes(record.type))continue
  const [key,kind]=expected[index++]
  check(sourceItemId===key)
  verify(record,kind)
 }
 check(index===expected.length)
 let last=-1
 for(const item of items){
  if(['userMessage','reasoning','agentMessage'].includes(item.type))continue
  const i=expected.findIndex(([id,kind])=>item.id===id||item.id===undefined&&item.tool===kind)
  check(i>last)
  last=i
  verify(item,expected[i][1])
 }
}
function checkInput(items){
 check(Array.isArray(items)&&items.filter(i=>i.type==='userMessage').length===1)
 for(const item of items){
  if(item.type==='userMessage'){
   const inputs=item.content.filter(x=>x.type==='text'),input=inputs[0]
   check(inputs.length===1&&item.content.length<=2&&item.content.every(i=>i===input||mention(i))&&launchPrompt(input.text)&&
    Array.isArray(input.text_elements)&&input.text_elements.length===0)
  }
 }
}
export async function inspectLaunch(call,candidate,archived=false,prior){
 const {threadId,turnId,start,cwd}=candidate
 const turns=itemsView=>call('thread/turns/list',{threadId,limit:2,itemsView,deferImages:true})
 const header=async expected=>{
  const page=await turns('notLoaded'),turn=one(page)
  check(turn.itemsView==='notLoaded'&&turn.items.length===0&&turn.id===turnId&&turn.status==='completed'&&
   !turn.error&&(!turn.rootTurnId||turn.rootTurnId===turnId)&&Number.isSafeInteger(turn.completedAt)&&
   Number.isSafeInteger(turn.startedAt)&&turn.startedAt*1000>=start-5000&&turn.completedAt>=turn.startedAt)
  check(typeof page.itemsRevision==='string'&&page.itemsRevision&&(!expected||page.itemsRevision===expected))
  return page.itemsRevision
 }
 const revision=await header(prior)
 await trustedHooks(call)
 const list=(archived,filter)=>call('thread/list',{archived,limit:1,sourceKinds:kinds,modelProviders:[],useStateDbOnly:true,...filter})
 const only={includedThreadIds:[threadId]}
 const thread=one(await list(archived,only))
 check(thread.id===threadId&&thread.sessionId===threadId&&thread.ephemeral===false&&
  ['cli','vscode','appServer'].includes(thread.source)&&!thread.threadSource&&!thread.parentThreadId&&!thread.forkedFromId&&
  !thread.agentNickname&&!thread.agentRole&&['notLoaded','idle'].includes(thread.status?.type)&&
  Number.isSafeInteger(thread.createdAt)&&Math.abs(thread.createdAt*1000-start)<=15000&&hashLaunch(thread.cwd)===cwd)
 empty(await list(!archived,only))
 for(const flag of [false,true]){
  empty(await list(flag,{ancestorThreadId:threadId}))
  empty(await list(flag,{attachedToThreadId:threadId}))
 }
 // The server refuses queue and goal reads for already archived threads.
 // This branch is reachable only after we archived this exact revision.
 if(!archived){
  check((await call('thread/goal/get',{threadId})).goal===null)
  empty(await call('thread/queue/list',{threadId,limit:1}))
 }
 empty(await call('thread/attachment/list',{threadId,limit:1}))
 await header(revision)
 const summary=await turns('summary'),turn=one(summary)
 check(summary.itemsRevision===revision&&turn.id===turnId&&turn.itemsView==='summary'&&turn.status==='completed')
 checkInput(turn.items)
 const metadata=turn.metadata??await call('thread/metadata/list',{threadId,turnId,limit:128})
 if(!turn.metadata)check(Array.isArray(metadata.unavailableTurnIds))
 checkMetadata(metadata,candidate,turn.items)
 if(candidate.skillId){
  // Only after the hook and metadata identify the same installed skill read.
  // Request one command's completion, never a transcript or its output.
  const result=await call('thread/items/read',{threadId,turnId,itemIds:[candidate.skillId],
   deferImages:true,deferOutput:{commandExecution:true}})
  check(result?.data?.length===1&&!result.nextCursor)
  const {item,outputDeferred,turnId:sourceTurn}=result.data[0]
  check(sourceTurn===turnId&&outputDeferred===true)
  check(item?.type==='commandExecution'&&item.id===candidate.skillId&&item.status==='completed'&&
   item.exitCode===0&&item.aggregatedOutput==null)
 }
 return header(revision)
}

// No current app-server method combines a revision guard with the mutation.
// Recheck both the hook lease and the server immediately before each action.
export async function settleLaunch(call,candidate,live,delay){
 let status='kept'
 try{
  check(candidate.mode==='archive'||candidate.mode==='delete'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(candidate.revision))
  check(live())
  const revision=await inspectLaunch(call,candidate)
  await delay(5000)
  check(live())
  await inspectLaunch(call,candidate,false,revision)
  check(live())
  status='unconfirmed'
  await call('thread/archive',{threadId:candidate.threadId})
  status='archived'
  if(candidate.mode==='delete'){
   await delay(2000)
   check(live())
   await inspectLaunch(call,candidate,true,revision)
   check(live())
   status='unconfirmed'
   await call('thread/delete',{threadId:candidate.threadId})
   status='deleted'
  }
 }catch{/* A lost reply is never retried or interpreted as success. */}
 return status
}
