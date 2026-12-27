// Windows, Node 24+, Codex CLI 0.180+. Explicit opt-in only:
// node scripts/verify-manager-session.mjs --isolated-archive
// node scripts/verify-manager-session.mjs --isolated-startup
// node scripts/verify-manager-session.mjs --isolated-reject
// Startup runs the exact skill read, an isolated sidebar MCP stand-in,
// the real manager_open and manager_status. Reject adds a second read.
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

function projectFixture(root){
 const projectId='4f111111-0000-4000-a000-000000000000'
 return {schemaVersion:2,projects:[{projectId,projectKind:'local',hostId:'local',label:'Fixture',path:root,rootPaths:[root]}]}
}
function fixtureMcp(root,home){
 const file=path.join(root,'sidebar.mjs')
 fs.writeFileSync(file,[
  "import readline from 'node:readline'",
  "const snapshot="+JSON.stringify(projectFixture(root)),
  "for await(const line of readline.createInterface({input:process.stdin})){",
  " const {method,id,params}=JSON.parse(line);if(id===undefined)continue",
  " let result={}",
  " if(method==='initialize')result={protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'codex_app',version:'1.0.0'}}",
  " else if(method==='tools/list')result={tools:[{name:'list_projects',description:'List fixture',inputSchema:{type:'object',properties:{},additionalProperties:false}}]}",
  " else if(method==='tools/call'&&params.name==='list_projects'&&!Object.keys(params.arguments||{}).length)result={content:[{type:'text',text:JSON.stringify(snapshot)}]}",
  " console.log(JSON.stringify({jsonrpc:'2.0',id,result}))",
  "}"
 ].join('\n'))
 fs.appendFileSync(path.join(home,'config.toml'),'\n[mcp_servers.codex_app]\ncommand = '+JSON.stringify(process.execPath)+'\nargs = ['+JSON.stringify(file)+']\n')
}

function actions(root,scenario){
 const open={namespace:'mcp__turing_manager',name:'manager_open',args:{page:'graph'}}
 if(scenario==='archive')return [open]
 const version=JSON.parse(fs.readFileSync(path.join(source,'.codex-plugin/plugin.json'))).version
 const file=path.join(root,'.codex/plugins/cache/restart-toolset/turing-manager',version,'skills/turing-manager/SKILL.md')
 check(!/['‘’‚‛\x00-\x1f]/.test(file)&&fs.realpathSync.native(file)===file&&
  fs.readFileSync(file).equals(fs.readFileSync(path.join(source,'skills/turing-manager/SKILL.md'))),'unexpected installed skill')
 const read={name:'exec_command',args:{cmd:"Get-Content -LiteralPath '"+file+"' -Raw -Encoding UTF8"}}
 // Same safe file, different syntax. The extra command has no matching
 // skill receipt. Turn metadata must keep the session even if Bash ignores it.
 const extra={name:'exec_command',args:{cmd:read.args.cmd.replace(' -Raw -Encoding UTF8',' -Encoding UTF8 -Raw')}}
 return [read,...scenario==='reject'?[extra]:[],
  {namespace:'mcp__codex_app',name:'list_projects',args:{}},
  {...open,args:{page:'graph',snapshot:projectFixture(root)}},
  {namespace:'mcp__turing_manager',name:'manager_status',args:{}}]
}
function localModel(sequence){
 let calls=0
 return createServer(async(req,res)=>{
  if(req.method!=='POST'||req.socket.remoteAddress!==host||!req.url.startsWith('/v1/responses')||calls>sequence.length)return res.writeHead(403).end()
  for await(const chunk of req)void chunk
  const id='resp_'+(++calls)
  const action=sequence[calls-1]
  const item=action?{type:'function_call',namespace:action.namespace,name:action.name,
   arguments:JSON.stringify(action.args),call_id:'call_'+calls,id:'fc_'+calls}:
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
 const worker=spawn(cli,args,{...opts,stdio:args[1]==='proxy'?['pipe','pipe','ignore']:'ignore',timeout:52000})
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
async function exercise(cli,opts,port,trust,sequence,shells,scenario){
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
 const completedActions=[]
 const fail=()=>{failed=true;pending?.reject(Error('local transport failed'))}
 proxy.stdin.on('error',fail)
 proxy.on('exit',fail)
 const send=obj=>channel.write(JSON.stringify(obj))
 const channel=proxyTransport(proxy,line=>{
  const {id,method,params,error,result}=JSON.parse(line)
  if(method==='item/completed'&&params.threadId===threadId){
   const item=params.item
   if(item.type==='commandExecution'||item.type==='mcpToolCall'){
    const expected=sequence[completedActions.length]
    const ok=expected&&item.status==='completed'&&item.id==='call_'+(completedActions.length+1)&&
     (item.type==='commandExecution'?expected.name==='exec_command'&&item.exitCode===0:
       item.server===expected.namespace?.slice(5)&&item.tool===expected.name&&!item.error&&!item.result?.isError)
    if(!ok)return fail()
    completedActions.push(item.id)
   }
  }
  if(method&&id!==undefined){
   const action=sequence[completedActions.length]
   if(method==='item/commandExecution/requestApproval'&&threadId&&params.threadId===threadId&&action?.name==='exec_command'&&
     shells.some(exe=>params.command?.replaceAll('\\\\','\\')==='"'+exe+'" -Command "'+action.args.cmd+'"'))
    send({id,result:{decision:'accept'}})
   else if(method==='mcpServer/elicitation/request'&&action?.namespace==='mcp__'+params.serverName&&threadId&&params.threadId===threadId)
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
  const input=scenario==='archive'?[{type:'text',text:'打开管理器'},{type:'mention',name:'Turing Manager',path:'plugin://'+plugin}]:
   [{type:'text',text:'[@Turing Manager](plugin://turing-manager@restart-toolset) 打开管理器\n'}]
  const {turn}=await call('turn/start',{threadId,input})
  await waitFor(()=>completed||failed,23000,'incomplete synthetic turn')
  check(!failed&&completedActions.length===sequence.length,'unexpected synthetic actions')
  const confirmSkill=async()=>{
   const result=await call('thread/items/read',{threadId,turnId:turn.id,itemIds:['call_1'],deferImages:true,deferOutput:{commandExecution:true}})
   const [row]=result.data
   check(result.data.length===1&&row.turnId===turn.id&&row.outputDeferred===true&&row.item.id==='call_1'&&
    row.item.type==='commandExecution'&&row.item.status==='completed'&&row.item.exitCode===0&&row.item.aggregatedOutput===null,'skill receipt mismatch')
  }
  if(scenario==='startup')await confirmSkill()
  const alive=await browser(cwd)
  if(scenario==='reject'){
   await delay(10500)
   const page=await call('thread/list',{archived:false,includedThreadIds:[threadId],useStateDbOnly:true,modelProviders:[]})
   check(page.data.length===1&&page.data[0].id===threadId,'extra command was not preserved')
   await alive()
   return
  }
  await waitFor(async()=>{
   const page=await call('thread/list',{archived:true,includedThreadIds:[threadId],useStateDbOnly:true,modelProviders:[]})
   return page.data.length===1&&page.data[0].id===threadId
  },12500,'synthetic launch not archived')
  if(scenario==='startup')await confirmSkill()
  await delay(1200)
  await alive()
 }finally{
  channel.close()
  await stop(proxy)
  await stop(worker)
 }
}

async function verify(scenario){
 check(process.platform==='win32'&&Number(process.versions.node.split('.')[0])>=24,'requires Windows and Node 24')
 const installed=cliPath()
 check(installed,'installed CLI unavailable')
 const temp=fs.realpathSync.native(path.join(process.env.LOCALAPPDATA,'Temp'))
 const root=fs.mkdtempSync(path.join(temp,'r'))
 const home=path.join(root,'.codex'),app=path.join(root,'AppData/Local')
 const cli=path.join(app,'Programs/OpenAI/Codex/bin/codex.exe')
 let model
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
  const sequence=actions(root,scenario)
  const shells=[...shellDirs.map(d=>path.join(d,'pwsh.exe')),path.join(system32,'WindowsPowerShell/v1.0/powershell.exe')]
  if(scenario!=='archive')fixtureMcp(root,home)
  model=localModel(sequence)
  model.listen(0,host)
  await once(model,'listening')
  for(const trust of [true,false])await exercise(cli,opts,model.address().port,trust,sequence,shells,scenario)
 }finally{
  model?.close()
  model?.closeAllConnections()
  for(const worker of children)await stop(worker)
  check(path.dirname(root)===temp&&/^r[A-Za-z0-9]{6}$/.test(path.basename(root))&&fs.realpathSync.native(root)===root,'cleanup guard')
  if(linked)fs.unlinkSync(cli)
  fs.rmSync(root,{recursive:true,maxRetries:8,retryDelay:250})
 }
}
const scenario=/^--isolated-(archive|startup|reject)$/.exec(process.argv[2])?.[1]
if(process.argv.length===3&&scenario){
 try{await verify(scenario);console.log('PASS:',scenario==='reject'?'extra command preserved':'synthetic '+scenario+' archived, verified panel still available')}
 catch(error){
  console.error('FAIL: '+(error.code||error.message.replace(/[A-Za-z]:.*/,'[path]')).slice(0,120))
  process.exitCode=1
 }
}else console.log('Disabled. Use --isolated-archive to verify a disposable synthetic profile.')
