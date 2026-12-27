import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {EventEmitter} from 'node:events'
import {proxyTransport} from '../plugins/turing-manager/launch-policy-proxy.mjs'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import {hashLaunch,launchPrompt,settleLaunch} from '../plugins/turing-manager/launch-policy-app.mjs'
import {confirmLaunchReceipt,launchEvent,getBroker,setBroker,claimBroker,createLaunchReceipt} from '../plugins/turing-manager/launch-policy.mjs'

const plugin='turing-manager@restart-toolset'
const graph='^(Bash|mcp__codex_app__list_projects|mcp__turing_manager__manager_(open|status))$'
const dir=fileURLToPath(new URL('../plugins/turing-manager/',import.meta.url))
const mention={type:'mention',name:'Turing Manager',path:'plugin://'+plugin}
const page=data=>({data,nextCursor:null})
function simulator(change=()=>{}){
 const threadId=randomUUID(),turnId=randomUUID(),start=Date.now(),cwd='offline'
 const candidate={threadId,turnId,mode:'archive',callId:'call_a',start,cwd:hashLaunch(cwd)}
 const thread={id:threadId,sessionId:threadId,source:'vscode',status:{type:'notLoaded'},ephemeral:false,cwd,
  createdAt:Math.floor(start/1000),parentThreadId:null,forkedFromId:null,threadSource:null,agentNickname:null,agentRole:null}
 const user={type:'userMessage',content:[{type:'text',text:'打开管理器',text_elements:[]},mention]}
 const metadata=page([{sourceItemId:'call_a',turnId,record:{type:'mcpToolCall',server:'turing_manager',tool:'manager_open',pluginId:plugin}}])
 const history=[],writes=[]
 let archived=false,cancelled=false,step=0
 const call=async(method,args)=>{
  history.push([method,args])
  let result
  if(method==='thread/turns/list'){
   const summary=args.itemsView==='summary'
   const turn={id:turnId,startedAt:Math.floor(start/1000),completedAt:Math.floor(start/1000)+1,status:'completed',
    itemsView:args.itemsView,items:summary?[user,{type:'agentMessage'}]:[],metadata:summary?metadata:null}
   result={...page([turn]),itemsRevision:'current'}
  }else if(method==='thread/items/read'){
   result={data:[{turnId,outputDeferred:true,item:{id:'skill',type:'commandExecution',status:'completed',exitCode:0,aggregatedOutput:null}}]}
  }else if(method==='thread/list'){
   result=page(args.archived===archived&&args.includedThreadIds?.[0]===threadId?[thread]:[])
  }else if(method==='hooks/list'){
   result={data:[{errors:[],hooks:['sessionStart','userPromptSubmit','postToolUse','subagentStart','interrupt','stop'].map(eventName=>({
    pluginId:plugin,eventName,enabled:true,handlerType:'command',source:'plugin',trustStatus:'trusted',matcher:eventName==='postToolUse'?graph:null
   }))}]}
  }else if(method==='thread/queue/list'||method==='thread/attachment/list')result=page([])
  else if(method==='thread/goal/get')result={goal:null}
  else if(method==='thread/archive'||method==='thread/delete'){
   assert.deepEqual(args,{threadId})
   writes.push(method)
   archived=true
   result={}
  }else throw Error('Unexpected API')
  const value=structuredClone(result)
  change(method,args,value,step)
  return value
 }
 const run=async(onDelay=()=>{})=>settleLaunch(call,candidate,()=>!cancelled,async ms=>{
  step++
  if(onDelay(ms,step))cancelled=true
 })
 return {run,history,writes,candidate}
}
test('only one verified current launch, with live trust and a second unchanged check, can be archived',async()=>{
 const fixture=simulator()
 const delays=[]
 assert.equal(await fixture.run(ms=>{delays.push(ms)}),'archived')
 assert.deepEqual(delays,[5000])
 assert.deepEqual(fixture.writes,['thread/archive'])
 assert.equal(fixture.history[0][1].itemsView,'notLoaded')
 assert.equal(fixture.history.at(-2)[1].itemsView,'notLoaded')
 assert.equal(fixture.history.filter(([m,p])=>m==='thread/turns/list'&&p.itemsView==='summary').length,2)
 assert.ok(fixture.history.every(([m,p])=>m!=='thread/read'&&m!=='thread/items/list'&&p.itemsView!=='full'))
 assert.ok(fixture.history.filter(([m])=>m==='thread/list').every(([,p])=>p.useStateDbOnly&&
  (p.includedThreadIds||p.ancestorThreadId||p.attachedToThreadId)))
})
test('native sidebar discovery and an exact installed Manager skill selection are valid launch evidence',async()=>{
 const fixture=simulator((m,p,r)=>{
  if(p.itemsView!=='summary')return
  const turn=r.data[0]
  turn.items[0].content[1]={type:'skill',name:'turing-manager',path:path.join(dir,'skills/turing-manager/SKILL.md')}
  const discover={type:'mcpToolCall',server:'codex_app',tool:'list_projects'}
  turn.metadata.data.unshift({turnId:turn.id,sourceItemId:'sidebar',record:discover})
  turn.items.splice(1,0,discover)
 })
 fixture.candidate.projectsId='sidebar'
 assert.equal(await fixture.run(),'archived')
 assert.deepEqual(fixture.writes,['thread/archive'])
})
function fullStartup(change=()=>{}){
 const f=simulator((m,p,r,step)=>{
  if(p.itemsView==='summary'){
   const turn=r.data[0]
   turn.items[0].content=[{type:'text',text:'[@Turing Manager](plugin://turing-manager@restart-toolset) 打开管理器\n',text_elements:[]}]
   const event=(sourceItemId,record)=>({turnId:turn.id,sourceItemId,record})
   turn.metadata.data.unshift(event('skill',{type:'command'}),
    event('projects',{type:'mcpToolCall',server:'codex_app',tool:'list_projects',pluginId:null}))
   turn.metadata.data.push(event('status',{type:'mcpToolCall',server:'turing_manager',tool:'manager_status',pluginId:plugin}))
  }
  change(m,p,r,step)
 })
 Object.assign(f.candidate,{skillId:'skill',projectsId:'projects',statusId:'status'})
 return f
}
test('the four-action launch checks only the matched command, including after archive before opted-in deletion',async()=>{
 for(const mode of ['archive','delete']){
  const f=fullStartup()
  Object.assign(f.candidate,{mode,revision:randomUUID()})
  assert.equal(await f.run(),mode==='archive'?'archived':'deleted')
  const reads=f.history.filter(([m])=>m==='thread/items/read')
  assert.equal(reads.length,mode==='archive'?2:3)
  for(const [,p] of reads)assert.deepEqual(p,{threadId:f.candidate.threadId,turnId:f.candidate.turnId,
   itemIds:['skill'],deferImages:true,deferOutput:{commandExecution:true}})
  assert.ok(f.history.every(([m,p])=>m!=='thread/read'&&m!=='thread/items/list'&&p.itemsView!=='full'))
 }
})
test('require exact hook-to-metadata correlation before reading any command completion',async()=>{
 for(const alter of [
  rows=>rows.push({...rows[0],sourceItemId:'extra'}),rows=>rows.reverse(),rows=>rows.shift(),rows=>rows.pop(),
  rows=>rows[0].sourceItemId='other',rows=>rows[0].record.type='codeMode',rows=>rows[1].sourceItemId='other',
  rows=>rows[1].record.arguments={path:'other'},rows=>rows[1].record.pluginId='other',
  rows=>rows[3].record.pluginId=null,rows=>rows[3].record.tool='manager_close',rows=>rows[3].record.arguments={other:true},
  rows=>rows[3].record.status='failed',rows=>rows[3].sourceItemId=rows[2].sourceItemId
 ]){
  const f=fullStartup((m,p,r)=>{if(p.itemsView==='summary')alter(r.data[0].metadata.data)})
  assert.equal(await f.run(),'kept')
  assert.ok(!f.history.some(([m])=>m==='thread/items/read'))
  assert.deepEqual(f.writes,[])
 }
 for(const id of ['skillId','projectsId','statusId']){
  const f=fullStartup()
  delete f.candidate[id]
  assert.equal(await f.run(),'kept')
  assert.ok(!f.history.some(([m])=>m==='thread/items/read'))
 }
})
test('missing, failed or inconsistent command proof cannot archive or permanently delete',async()=>{
 for(const alter of [
  r=>r.data=[],r=>r.data.push(r.data[0]),r=>r.data[0].turnId=randomUUID(),r=>r.data[0].outputDeferred=false,
  r=>r.data[0].item.status='failed',r=>r.data[0].item.id='other',r=>r.data[0].item.exitCode=1,
  r=>delete r.data[0].item.exitCode,r=>r.data[0].item.aggregatedOutput='unexpected',r=>r.nextCursor='more'
 ]){
  for(const target of [0,1,2]){
   const f=fullStartup((m,p,r,step)=>{if(m==='thread/items/read'&&step===target)alter(r)})
   Object.assign(f.candidate,{mode:'delete',revision:randomUUID()})
   assert.equal(await f.run(),target===2?'archived':'kept')
   assert.deepEqual(f.writes,target===2?['thread/archive']:[])
  }
 }
})
test('no summary is requested for prior, mismatched, failed or unstable turns',async()=>{
 for(const alter of [r=>r.data.push(r.data[0]),r=>r.data[0].id=randomUUID(),r=>r.data[0].status='failed',
  r=>r.nextCursor='older',r=>r.itemsRevision=null,r=>r.data[0].rootTurnId=randomUUID(),r=>r.data[0].status='inProgress']){
  const f=simulator((m,p,r)=>{if(m==='thread/turns/list')alter(r)})
  assert.equal(await f.run(),'kept')
  assert.equal(f.history.length,1)
  assert.deepEqual(f.writes,[])
 }
})
test('do not process changed messages, attachments, steering, other work or an unverified manager invocation',async()=>{
 for(const alter of [t=>t.items[0].content.push({type:'image'}),t=>t.items.push(t.items[0]),
  t=>t.items[0].content[0].text+=' 并发布',t=>t.items[0].content[1].path='plugin://other',
  t=>t.items[0].content[0].text_elements=[{}],t=>t.metadata.data.push({turnId:t.id,record:{type:'steer'}}),
  t=>t.metadata.data.push({turnId:t.id,record:{type:'attachment'}}),t=>t.metadata.data[0].sourceItemId='wrong',
  t=>t.metadata.data[0].record.pluginId=null,t=>t.metadata.data[0].record.tool='wrong',
  t=>t.metadata.data=[],t=>t.metadata.data[0].record.server='unknown',
  t=>t.metadata.data.push({turnId:t.id,record:{type:'command'}}),
  t=>t.metadata.data.push({turnId:t.id,record:{type:'toolCard',card:{type:'page'}}}),
  t=>t.metadata.data.push({turnId:t.id,record:{type:'codeMode'}}),
  t=>t.items[0].content[1]={type:'skill',name:'turing-manager',path:path.join(dir,'other/SKILL.md')},
  t=>t.metadata.data[0].record.type='agent',t=>t.metadata.data.push(t.metadata.data[0]),
  t=>t.metadata.nextCursor='more',t=>t.items.push({type:'fileChange'})]){
  const f=simulator((m,p,r)=>{if(p.itemsView==='summary')alter(r.data[0])})
  assert.equal(await f.run(),'kept')
  assert.deepEqual(f.writes,[])
 }
})
test('guard rejects archive when thread metadata, descendants, queued messages, trust or cancellation change',async()=>{
 for(const alter of [
  (m,p,r)=>{if(p.ancestorThreadId&&p.archived)r.data.push({})},
  (m,p,r)=>{if(p.attachedToThreadId&&!p.archived)r.data.push({})},
  (m,p,r)=>{if(p.includedThreadIds&&r.data.length)r.data[0].parentThreadId='parent'},
  (m,p,r)=>{if(p.includedThreadIds&&r.data.length)r.data[0].forkedFromId='parent'},
  (m,p,r)=>{if(m==='thread/goal/get')r.goal={}},
  (m,p,r)=>{if(m==='thread/queue/list')r.data.push({})},
  (m,p,r)=>{if(m==='thread/attachment/list')r.data.push({})},
  (m,p,r)=>{if(m==='hooks/list')r.data[0].hooks[2].enabled=false},
  (m,p,r)=>{if(m==='hooks/list')r.data[0].hooks.splice(4,1)},
  (m,p,r)=>{if(m==='hooks/list')r.data[0].hooks[0].trustStatus='modified'},
  (m,p,r)=>{if(m==='thread/turns/list')r.itemsRevision='new'}
 ]){
  const f=simulator((m,p,r,step)=>{if(step)alter(m,p,r)})
  assert.equal(await f.run(),'kept')
  assert.deepEqual(f.writes,[])
 }
 const f=simulator()
 assert.equal(await f.run(()=>true),'kept')
 assert.deepEqual(f.writes,[])
})
test('delete mode must archive first and recheck the same archived launch, with no retry for a lost reply',async()=>{
 for(const [fail,expected] of [['none','deleted'],['revision','archived'],['cancel','archived'],['lost','unconfirmed']]){
  const f=simulator((m,p,r,step)=>{
   if(step===2&&fail==='revision')r.itemsRevision='changed'
   if(m==='thread/delete'&&fail==='lost')throw Error('reply lost')
  })
  f.candidate.mode='delete'
  f.candidate.revision=randomUUID()
  assert.equal(await f.run((ms,step)=>step===2&&fail==='cancel'),expected)
  assert.deepEqual(f.writes,expected==='archived'?['thread/archive']:['thread/archive','thread/delete'])
 }
})
test('invalid modes or missing local confirmation revision cannot archive or delete',async()=>{
 for(const mode of ['keep','delete','unknown']){
  const f=simulator()
  f.candidate.mode=mode
  f.candidate.revision='default'
  assert.equal(await f.run(),'kept')
  assert.deepEqual(f.history,[])
 }
})
test('only the exact launch instruction and the correct Manager tag are recognized',()=>{
 assert.ok(launchPrompt('打开管理器'))
 assert.ok(launchPrompt('[@Turing Manager](plugin://turing-manager@restart-toolset) 打开管理器'))
 assert.ok(launchPrompt('[$turing-manager]('+path.join(dir,'skills/turing-manager/SKILL.md')+') 打开管理器'))
 for(const prompt of ['打开管理器吧','打开管理器\n另外还有一项','打开管理器?','[@Turing Manager](plugin://other) 打开管理器'])
  assert.equal(launchPrompt(prompt),false)
})
test('hook proofs are literal, successful, single-use and bound to this installed skill, status and sidebar',t=>{
 const temp=fs.realpathSync.native(os.tmpdir()),base=fs.mkdtempSync(path.join(temp,'manager-evidence-'))
 const saved={HOME:process.env.HOME,USERPROFILE:process.env.USERPROFILE,CODEX_HOME:process.env.CODEX_HOME}
 t.after(()=>{
  for(const [k,v] of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v
  assert.equal(path.dirname(base),temp)
  fs.rmSync(base,{recursive:true,force:true,maxRetries:3})
 })
 Object.assign(process.env,{USERPROFILE:base,HOME:base,CODEX_HOME:base})
 assert.equal(os.homedir(),base)
 const file=path.join(base,'.turing/toolset/manager/launch-events.sqlite')
 const skill=path.join(dir,'skills/turing-manager/SKILL.md')
 const raw=fs.readFileSync(skill,'utf8')
 const command="Get-Content -LiteralPath '"+skill+"' -Raw -Encoding UTF8"
 const result=value=>({content:[{type:'text',text:JSON.stringify(value)}]})
 function exercise(alter){
  const session_id=randomUUID(),turn_id=randomUUID()
  const emit=(hook_event_name,extra={})=>launchEvent({session_id,turn_id,hook_event_name,cwd:base,...extra})
  emit('SessionStart',{source:'startup'})
  emit('UserPromptSubmit',{prompt:'[@Turing Manager](plugin://turing-manager@restart-toolset) 打开管理器\n'})
  const {sid}=getBroker()
  assert.ok(setBroker(sid,12345,'a'.repeat(64)))
  assert.ok(claimBroker(sid,'b'.repeat(64)))
  const {token}=createLaunchReceipt(sid)
  const actions=[
   {tool_name:'Bash',tool_use_id:'skill',tool_input:{command},tool_response:raw+'\r\n'},
   {tool_name:'mcp__codex_app__list_projects',tool_use_id:'projects',tool_input:{},tool_response:result({projects:[]})},
   {tool_name:'mcp__turing_manager__manager_open',tool_use_id:'open',tool_input:{page:'graph',snapshot:{schemaVersion:2,projects:[]}},
    tool_response:result({opened:true,page:'graph',launchToken:token})},
   {tool_name:'mcp__turing_manager__manager_status',tool_use_id:'status',tool_input:{},tool_response:result({running:true,sessions:0})}
  ]
  alter(actions)
  for(const action of actions)emit('PostToolUse',action)
  emit('Stop')
  const db=new (process.getBuiltinModule('node:sqlite').DatabaseSync)(file,{readOnly:true})
  try{return db.prepare('SELECT stage,skillId,projectsId,statusId FROM launches WHERE sid=?').get(sid)}
  finally{db.close()}
 }
 for(const modify of [()=>{},a=>a[0].tool_response={output:raw,exit_code:0}]){
  assert.deepEqual({...exercise(modify)},{stage:'stopped',skillId:'skill',projectsId:'projects',statusId:'status'})
 }
 for(const modify of [
  a=>a[0].tool_response=raw.slice(0,20),a=>delete a[0].tool_response,
  a=>a[0].tool_response={output:raw,exit_code:1},a=>a[0].tool_response={output:raw,exit_code:0,stderr:'failed'},
  a=>a[0].tool_input.cwd=base,a=>a[1].tool_input.query='other',a=>a[1].tool_response.isError=true,
  a=>a[2].tool_input.snapshot.schemaVersion=1,a=>a[3].tool_input={extra:true},
  a=>a[3].tool_response.isError=true,a=>a[3].tool_response=result({running:false,sessions:0}),
  a=>a[3].tool_response=result({running:true,sessions:-1}),a=>delete a[3].tool_response,
  a=>a.push({...a[3],tool_use_id:'again'}),a=>a[3].tool_use_id='skill',a=>a.unshift(a.pop())
 ])assert.equal(exercise(modify).stage,'blocked')
 // Unrelated shell hooks must never become evidence. The unmatched command
 // in turn metadata independently stops settlement (also tested on the CLI).
 for(const bad of [command+'; Get-Date',command.replace(skill,path.join(base,'SKILL.md')),
  command.replace('LiteralPath','Path'),command.replace(' -Raw',''),command+'\nWrite-Output extra']){
  const row=exercise(a=>a[0].tool_input.command=bad)
  assert.ok(!row.skillId||row.stage==='blocked')
 }
 for(const forbidden of [command,raw,'打开管理器',base])assert.ok(!fs.readFileSync(file).includes(forbidden))
})
test('standalone installed hook correlates trusted events without saving messages, invalidates on new input and ignores stale page receipts',async t=>{
 const temp=fs.realpathSync.native(os.tmpdir()),base=fs.mkdtempSync(path.join(temp,'manager-launch-'))
 t.after(()=>{assert.equal(path.dirname(base),temp);fs.rmSync(base,{recursive:true,force:true,maxRetries:3})})
 const env={...process.env,USERPROFILE:base,HOME:base,CODEX_HOME:base,PLUGIN_ROOT:dir}
 const session_id=randomUUID(),turn_id=randomUUID()
 const hooks=JSON.parse(fs.readFileSync(path.join(dir,'hooks/hooks.json'),'utf8')).hooks
 const policy=(body,extra={})=>{
  const src="import * as p from "+JSON.stringify(new URL('../plugins/turing-manager/launch-policy.mjs',import.meta.url).href)+";console.log(JSON.stringify("+body+"))"
  const child=spawnSync(process.execPath,['--disable-warning=ExperimentalWarning','--input-type=module','-e',src],
   {cwd:base,env:{...env,...extra},timeout:3000,windowsHide:true,encoding:'utf8'})
  assert.equal(child.status,0,child.stderr)
  return JSON.parse(child.stdout)
 }
 const register=()=>{
  const {sid}=policy('p.getBroker()')
  assert.equal(policy("p.setBroker('"+sid+"',12345,'a'.repeat(64))"),true)
  assert.equal(policy("p.setBroker('"+sid+"',12346,'a'.repeat(64))"),false)
  assert.equal(policy("p.claimBroker('"+sid+"','b'.repeat(64))"),true)
  assert.equal(policy("p.claimBroker('"+sid+"','c'.repeat(64))"),false)
  assert.equal(policy("p.getBrokerClaim('"+sid+"')"),'b'.repeat(64))
  assert.equal(policy("p.getBroker()"),null)
  const receipt=policy("p.createLaunchReceipt('"+sid+"')")
  assert.equal(policy("p.createLaunchReceipt('"+sid+"')"),null)
  return receipt
 }
 assert.equal(hooks.PostToolUse[0].matcher,graph)
 const invoke=(hook_event_name,extra={})=>{
  const command=hooks[hook_event_name][0].hooks[0]
  const args=process.platform==='win32'?['--disable-warning=ExperimentalWarning','-e',command.commandWindows.match(/ -e "(.+)"$/)[1]]:
   ['--disable-warning=ExperimentalWarning',path.join(dir,'launch-policy-hook.mjs')]
  const result=spawnSync(process.execPath,args,{input:JSON.stringify({session_id,turn_id,hook_event_name,cwd:base,...extra}),
   env,cwd:base,windowsHide:true,encoding:'utf8',timeout:3000})
  assert.equal(result.status,0)
  assert.equal(result.stdout+result.stderr,'')
 }
 invoke('SessionStart',{source:'startup'})
 invoke('UserPromptSubmit',{prompt:'打开管理器'})
 assert.equal(policy('p.getBroker()',{CODEX_HOME:path.join(base,'other')}),null)
 const receipt=register(),{token}=receipt
 invoke('PostToolUse',{tool_name:'mcp__turing_manager__manager_open',tool_use_id:'call_a',tool_input:{page:'graph'},
  tool_response:{content:[{type:'text',text:JSON.stringify({opened:true,page:'graph',launchToken:token})}]}})
 invoke('Stop',{stop_hook_active:false,last_assistant_message:'PRIVATE_RESULT'})
 const file=path.join(base,'.turing/toolset/manager/launch-events.sqlite')
 const get=()=>{
  const db=new (process.getBuiltinModule('node:sqlite').DatabaseSync)(file,{readOnly:true})
  try{return db.prepare('SELECT stage,token FROM launches').get()}finally{db.close()}
 }
 assert.equal(get().stage,'stopped')
 assert.equal(get().token,hashLaunch(token))
 assert.ok(!fs.readFileSync(file).includes(token))
 const accepted="await p.waitLaunchAccepted('"+receipt.sid+"',"+JSON.stringify(receipt)+")"
 assert.equal(policy(accepted),true)
 assert.equal(policy(accepted),false)
 invoke('UserPromptSubmit',{prompt:'PRIVATE_FOLLOWUP'})
 assert.equal(get().stage,'blocked')
 assert.equal(get().token,null)
 for(const marker of ['打开管理器','PRIVATE_RESULT','PRIVATE_FOLLOWUP',base])assert.ok(!fs.readFileSync(file).includes(marker))
 assert.equal(await confirmLaunchReceipt({parentPid:process.pid,token}),'kept')
 for(const event of ['Interrupt','SubagentStart','Stop']){
  const next=randomUUID()
  invoke('SessionStart',{source:'startup',session_id:next})
  invoke('UserPromptSubmit',{prompt:'打开管理器',session_id:next})
  const {token}=register()
  invoke('PostToolUse',{session_id:next,tool_name:'mcp__turing_manager__manager_open',tool_use_id:'call_a',tool_input:{page:'graph'},
   tool_response:{content:[{type:'text',text:JSON.stringify({opened:true,page:'graph',launchToken:token})}]}})
  if(event==='Stop')fs.writeFileSync(path.join(path.dirname(file),'launch.json'),JSON.stringify({
   schema:1,mode:'archive',revision:randomUUID(),deleteConfirmed:false
  }))
  invoke(event,{session_id:next})
  const db=new (process.getBuiltinModule('node:sqlite').DatabaseSync)(file,{readOnly:true})
  try{assert.equal(db.prepare("SELECT COUNT(*) n FROM launches WHERE stage!='blocked'").get().n,0)}finally{db.close()}
 }
 const other=randomUUID(),wrong=randomUUID()
 invoke('SessionStart',{source:'startup',session_id:other})
 invoke('UserPromptSubmit',{prompt:'打开管理器',session_id:other})
 const ticket=register()
 invoke('SessionStart',{source:'startup',session_id:wrong})
 invoke('UserPromptSubmit',{prompt:'打开管理器',session_id:wrong})
 assert.equal(policy('p.getBroker()'),null)
 invoke('PostToolUse',{session_id:wrong,tool_name:'mcp__turing_manager__manager_open',tool_use_id:'call_a',tool_input:{page:'graph'},
  tool_response:{content:[{type:'text',text:JSON.stringify({opened:true,page:'graph',launchToken:ticket.token})}]}})
 invoke('Stop',{session_id:other})
 assert.equal(policy("await p.waitLaunchAccepted('"+ticket.sid+"',"+JSON.stringify(ticket)+")"),false)
})

test('proxy handles split local frames and rejects bad handshakes or closed transports',()=>{
 for(const valid of [true,false]){
  const sent=[],received=[],stdout=new EventEmitter()
  let failed=false
  const transport=proxyTransport({stdin:{write:chunk=>sent.push(chunk)},stdout},text=>received.push(text),()=>{failed=true})
  transport.write('{"id":1}')
  assert.equal(sent.length,1)
  const key=sent[0].match(/Sec-WebSocket-Key: (.+)\r/)[1]
  const accept=valid?createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64'):'bad'
  const header='HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: websocket\r\nsec-websocket-accept: '+accept+'\r\n\r\n'
  const push=data=>stdout.emit('data',Buffer.from(data))
  push(header.slice(0,23))
  push(header.slice(23))
  assert.equal(failed,!valid)
  assert.equal(sent.length,valid?2:1)
  if(valid){
   assert.deepEqual([...sent[1].subarray(0,2)],[129,136])
   push([129,126,0])
   push([129])
   push('a'.repeat(129))
   push([137,0,129,2,111,107])
   assert.deepEqual(received,['a'.repeat(129),'ok'])
   assert.equal(sent[2][0],138)
   push([136,0])
   assert.equal(failed,true)
  }
  transport.close()
  assert.equal(stdout.listenerCount('data'),0)
 }
})
