// Windows, Node 24+, Codex CLI 0.180+. Explicit opt-in only:
// node scripts/verify-manager-session.mjs --isolated-archive
// Uses a fresh disposable profile, a hard link to the installed CLI and a
// loopback synthetic model. Never passes a real thread, user prompt or token.
// The fixture substitutes the browser launcher and updater, limits the worker
// lifetime, and keeps the installed launch policy and CLI discovery intact.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawn,execFileSync} from 'node:child_process'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {cliPath} from '../plugins/turing-manager/launch-policy-app.mjs'
import {proxyTransport} from '../plugins/turing-manager/launch-policy-proxy.mjs'

const check=(ok,reason)=>{if(!ok)throw Error(reason)}
const plugin='turing-manager@restart-toolset'
const host='127.0.0.1'
const source=fileURLToPath(new URL('../plugins/turing-manager',import.meta.url))
const children=new Set()
const waitFor=async(fn,ms,reason)=>{
 const end=Date.now()+ms
 do{
  const result=await fn()
  if(result)return result
  await delay(150)
 }while(Date.now()<end)
 throw Error(reason)
}
function localModel(){
 let calls=0
 return createServer(async(req,res)=>{
  if(req.method!=='POST'||req.socket.remoteAddress!==host||!req.url.startsWith('/v1/responses')||calls>=2)return res.writeHead(403).end()
  for await(const chunk of req)void chunk
  const id='resp_'+(++calls)
  const item=calls===1?{type:'function_call',namespace:'mcp__turing_manager',name:'manager_open',arguments:'{"page":"graph"}',call_id:'call_a',id:'fc_01'}:
   {type:'message',id:'msg_01',role:'assistant',content:[{type:'output_text',text:'OK'}]}
  const emit=(type,value)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...value})+'\n\n')
  res.writeHead(200,{'Content-Type':'text/event-stream'})
  emit('response.created',{response:{id}})
  emit('response.output_item.added',{item})
  emit('response.output_item.done',{item})
  emit('response.completed',{response:{id,status:'completed',output:[item]}})
  res.end()
 })
}
function stageFixture(root){
 const market=path.join(root,'src'),copy=path.join(market,'p')
 fs.mkdirSync(path.join(market,'.agents/plugins'),{recursive:true})
 fs.writeFileSync(path.join(market,'.agents/plugins/marketplace.json'),JSON.stringify({name:'restart-toolset',
  plugins:[{name:'turing-manager',source:{source:'local',path:'./p'},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'},category:'Developer Tools'}]}))
 fs.cpSync(source,copy,{recursive:true,filter:file=>{
  check(!fs.lstatSync(file).isSymbolicLink(),'unexpected plugin link')
  return true
 }})
 const file=path.join(copy,'server.mjs'),code=fs.readFileSync(file,'utf8')
 check(code.includes('openBrowser=launch,')&&code.includes('updaterFactory=createUpdater'),'dashboard interface changed')
 const ticket=JSON.stringify(path.join(root,'open.txt'))
 fs.writeFileSync(file,"import {writeFileSync as recordTicket} from 'node:fs'\nsetTimeout(()=>process.exit(),30000).unref()\n"+
  code.replace('openBrowser=launch,',"openBrowser=url=>{recordTicket("+ticket+",url,{flag:'wx'});return true},")
   .replace('updaterFactory=createUpdater','updaterFactory=()=>({start(){},close(){},status(){return {}}})'))
 return market
}
async function browser(root){
 const file=path.join(root,'open.txt')
 const ticket=await waitFor(()=>fs.existsSync(file)&&fs.readFileSync(file,'utf8'),7000,'no browser ticket')
 check(/^http:\/\/127\.0\.0\.1:\d+\/open\/[a-f0-9]{64}$/.test(ticket),'non-local ticket')
 const origin=new URL(ticket).origin
 const request=(url,opts={})=>fetch(url,{redirect:'manual',signal:AbortSignal.timeout(4000),...opts})
 const response=await request(ticket),location=response.headers.get('location')
 check(response.status===303&&/^\/panel\/[a-f0-9]{24}\/$/.test(location),'invalid panel redirect')
 const url=origin+location,cookie=response.headers.get('set-cookie').split(';')[0]
 const page=async()=>check((await request(url,{headers:{cookie}})).ok,'panel unavailable')
 const api=async op=>{
  const r=await request(url+'api',{method:'POST',headers:{cookie,origin,'Content-Type':'application/json','X-Manager':'1','Sec-Fetch-Site':'same-origin'},
   body:JSON.stringify({op,data:{}})})
  check(r.ok,'panel operation '+op)
  await r.arrayBuffer()
 }
 await page()
 for(const op of ['summary','local','pageReady'])await api(op)
 return async()=>{await page();await api('summary')}
}
function start(cli,args,opts){
 const worker=spawn(cli,args,{...opts,stdio:['pipe','pipe','ignore'],timeout:35000})
 children.add(worker)
 worker.on('error',()=>{}).once('close',()=>children.delete(worker))
 return worker
}
async function stop(worker){
 if(!children.has(worker))return
 const closed=once(worker,'close')
 worker.kill()
 await closed
}
async function exercise(cli,opts,port,trust){
 const {cwd,env:{CODEX_HOME:home}}=opts
 const control=path.join(home,'app-server-control')
 const worker=start(cli,['app-server','--listen','unix://','-c','analytics.enabled=false','-c','check_for_update_on_startup=false',
  '-c','model_provider="localtest"','-c','model_providers.localtest={name="Fixture",base_url="http://127.0.0.1:'+port+'/v1",wire_api="responses",request_max_retries=0,stream_max_retries=0}','-c','model="gpt-5"'],opts)
 await waitFor(()=>worker.exitCode===null&&fs.existsSync(control)&&fs.realpathSync.native(control)===control&&
  fs.readdirSync(control).includes('app-server-control.sock'),5000,'no isolated control socket')
 await delay(600)
 check(worker.exitCode===null,'isolated host stopped')
 const proxy=start(cli,['app-server','proxy'],opts)
 let pending,next=0,completed=false,threadId,failed=false
 const fail=()=>{failed=true;pending?.reject(Error('local transport failed'))}
 proxy.stdin.on('error',fail)
 proxy.on('exit',fail)
 const send=obj=>channel.write(JSON.stringify(obj))
 const channel=proxyTransport(proxy,line=>{
  const {id,method,params,error,result}=JSON.parse(line)
  if(method&&id!==undefined){
   if(method==='mcpServer/elicitation/request'&&params.serverName==='turing_manager'&&threadId&&params.threadId===threadId)
    send({id,result:{action:'accept',content:{}}})
   else send({id,error:{code:-32601,message:'denied'}})
  }else if(method==='turn/completed'&&params.threadId===threadId)completed=params.turn.status==='completed'
  else if(id===pending?.id&&pending){
   if(error)pending.reject(Error('rejected '+pending.name))
   else pending.resolve(result)
  }
 },fail)
 const call=(name,params)=>new Promise((resolve,reject)=>{
  check(!failed,'transport closed')
  pending={id:++next,resolve,reject,name}
  send({id:next,method:name,params})
 })
 try{
  const init=await call('initialize',{clientInfo:{name:'local_test',version:'1'},capabilities:{experimentalApi:true}})
  check(init.codexHome===home,'profile mismatch')
  send({method:'initialized'})
  const hooks=(await call('hooks/list',{cwds:[cwd]})).data[0].hooks.filter(h=>h.pluginId===plugin)
  check(hooks.length===6&&new Set(hooks.map(h=>h.eventName)).size===6,'unexpected hook count '+hooks.length)
  const expected=JSON.parse(fs.readFileSync(path.join(source,'hooks/hooks.json'),'utf8')).hooks
  let config=''
  for(const hook of hooks){
   const event=hook.eventName[0].toUpperCase()+hook.eventName.slice(1)
   const row=expected[event]?.[0]
   check(hook.pluginId===plugin&&hook.source==='plugin'&&hook.handlerType==='command'&&!hook.async&&
    hook.command===row?.hooks[0].commandWindows&&hook.matcher===(row.matcher??null),'unexpected hook command')
   if(trust){
    check(hook.trustStatus==='untrusted','unexpected prior trust')
    config+='\n[hooks.state.'+JSON.stringify(hook.key)+']\ntrusted_hash = '+JSON.stringify(hook.currentHash.split('/')[0])+'\n'
   }else check(hook.trustStatus==='trusted'&&hook.enabled,'missing fixture trust')
  }
  if(trust){fs.appendFileSync(path.join(home,'config.toml'),config);return}
  const {thread}=await call('thread/start',{cwd,modelProvider:'localtest',approvalPolicy:'on-request'})
  check(thread.cwd===cwd&&thread.id&&thread.sessionId===thread.id,'invalid synthetic thread')
  threadId=thread.id
  await call('turn/start',{threadId,input:[{type:'text',text:'打开管理器'},{type:'mention',name:'Turing Manager',path:'plugin://'+plugin}]})
  await waitFor(()=>completed,14000,'incomplete synthetic turn')
  const alive=await browser(cwd)
  await waitFor(async()=>{
   const page=await call('thread/list',{archived:true,includedThreadIds:[threadId],useStateDbOnly:true,modelProviders:[]})
   return page.data.length===1&&page.data[0].id===threadId
  },12500,'synthetic launch not archived')
  await delay(1200)
  await alive()
 }finally{
  channel.close()
  await stop(proxy)
  await stop(worker)
 }
}

async function verify(){
 check(process.platform==='win32'&&Number(process.versions.node.split('.')[0])>=24,'requires Windows and Node 24')
 const installed=cliPath()
 check(installed,'installed CLI unavailable')
 const temp=fs.realpathSync.native(path.join(process.env.LOCALAPPDATA,'Temp'))
 const root=fs.mkdtempSync(path.join(temp,'r'))
 const home=path.join(root,'.codex'),app=path.join(root,'AppData/Local')
 const cli=path.join(app,'Programs/OpenAI/Codex/bin/codex.exe')
 const model=localModel()
 let linked=false
 try{
  check(root===fs.realpathSync.native(root)&&path.dirname(root)===temp&&
   Buffer.byteLength(path.join(home,'app-server-control/app-server-control.sock'))<108,'unsafe temporary profile')
  fs.mkdirSync(home)
  fs.mkdirSync(path.dirname(cli),{recursive:true})
  fs.linkSync(installed,cli)
  linked=true
  const system=process.env.SystemRoot,system32=path.join(system,'System32')
  // The stock PowerShell 5 cold start can exceed the hook timeout. Only
  // admit PowerShell 7 from Program Files or the signed Codex runtime.
  const shellDirs=[path.join(process.env.ProgramFiles,'PowerShell/7'),...process.env.PATH.split(';').filter(d=>
   /^OpenAI\.CodexPrimaryRuntime\.[\w.-]+__3k8sg7r9htsxt\\dependencies\\native\\powershell$/i.test(
    path.relative(path.join(process.env.ProgramFiles,'WindowsApps'),d)))].filter(d=>fs.existsSync(path.join(d,'pwsh.exe')))
  const env={CODEX_HOME:home,USERPROFILE:root,HOME:root,LOCALAPPDATA:app,APPDATA:root,TEMP:root,TMP:root,
   PATHEXT:'.COM;.EXE;.BAT;.CMD',ProgramFiles:process.env.ProgramFiles,PSModulePath:path.join(system32,'WindowsPowerShell/v1.0/Modules'),
   SystemRoot:system,WINDIR:system,ComSpec:path.join(system32,'cmd.exe'),ProgramData:root,
   PATH:[path.dirname(process.execPath),path.dirname(cli),...shellDirs,system32,system,path.join(system32,'WindowsPowerShell/v1.0')].join(';'),
   HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',NO_PROXY:'localhost,127.0.0.1'}
  const opts={env,cwd:root,windowsHide:true}
  const market=stageFixture(root)
  for(const args of [['marketplace','add',market],['add',plugin]])execFileSync(cli,['plugin',...args,'--json'],{...opts,timeout:15000,stdio:'ignore'})
  model.listen(0,host)
  await once(model,'listening')
  for(const trust of [true,false])await exercise(cli,opts,model.address().port,trust)
 }finally{
  model.close()
  model.closeAllConnections()
  for(const worker of children)await stop(worker)
  check(path.dirname(root)===temp&&/^r[A-Za-z0-9]{6}$/.test(path.basename(root))&&fs.realpathSync.native(root)===root,'cleanup guard')
  if(linked)fs.unlinkSync(cli)
  fs.rmSync(root,{recursive:true,maxRetries:8,retryDelay:250})
 }
}
if(process.argv.length===3&&process.argv[2]==='--isolated-archive'){
 try{await verify();console.log('PASS: synthetic launch archived, authenticated panel still available')}
 catch(error){
  console.error('FAIL: '+(error.code||error.message.replace(/[A-Za-z]:.*/,'[path]')).slice(0,120))
  process.exitCode=1
 }
}else console.log('Disabled. Use --isolated-archive to verify a disposable synthetic profile.')
