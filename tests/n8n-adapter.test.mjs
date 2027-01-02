import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import {once} from 'node:events'
import {runInstance} from '../plugins/turing-mcp/n8n-adapter.mjs'

const token='LOCAL_TEST_TOKEN_ONLY'
const workflowId='allowed',executionId='job17'
const manual={action:'preview',workflowId,executionMode:'manual',versionId:'draft',
 triggerNodeName:'Chat',inputs:{type:'chat',chatInput:'approved sample'}}
const execute=(ticket,data=manual)=>({...data,action:'execute',confirm:true,ticket})
const status=ticket=>({action:'status',workflowId,executionId,ticket})
const fields={
 search_workflows:['query','limit','availableInMCP'],
 get_workflow_details:['workflowId'],
 execute_workflow:['workflowId','executionMode','triggerNodeName','inputs'],
 get_workflow_execution:['workflowId','executionId','includeData']
}
async function fixture(t){
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'n8n-host-')))
 const state={time:10000,revision:1,requests:[],calls:[],start:0,version:'draft',auth:0}
 const server=http.createServer(async(req,res)=>{
  const body=[]
  for await(const c of req)body.push(c)
  const msg=JSON.parse(Buffer.concat(body))
  state.requests.push(msg)
  const send=result=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({jsonrpc:'2.0',id:msg.id,result}))
  if(req.headers.authorization!=='Bearer '+token||req.url!=='/mcp-server/http'||req.method!=='POST')return res.writeHead(403).end()
  if(state.redirect)return res.writeHead(307,{Location:'/other'}).end()
  if(msg.method==='initialize'){
   res.setHeader('Mcp-Session-Id','sample')
   return send({protocolVersion:'2025-06-18',capabilities:{tools:{}}})
  }
  if(req.headers['mcp-session-id']!=='sample'||req.headers['mcp-protocol-version']!=='2025-06-18')return res.writeHead(403).end()
  if(msg.method==='notifications/initialized')return res.writeHead(202).end()
  if(msg.method==='tools/list'){
   const tools=Object.entries(fields).map(([name,names])=>({name,inputSchema:{properties:
    Object.fromEntries(names.filter(k=>!(state.legacy&&k==='executionMode')).map(k=>[k,{}]))}}))
   return send({tools})
  }
  const {name,arguments:args}=msg.params
  state.calls.push(msg.params)
  if(name==='search_workflows'){
   const data=[{id:'other',name:'ignored'},{id:'allowed',name:'Visible',variables:token},{id:'hidden',availableInMCP:false}]
   const rpc={jsonrpc:'2.0',id:msg.id,result:{content:[{type:'text',text:JSON.stringify({data,count:320})}]}}
   res.writeHead(200,{'Content-Type':'text/event-stream'})
   res.write('data: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n')
   res.write('data: '+JSON.stringify(rpc)+'\r\n')
   return res.end('\r\n')
  }
  if(name==='get_workflow_details'){
   if(state.revoke)state.revision++
   return send({structuredContent:{workflow:{id:workflowId,name:'example',active:true,triggerCount:state.triggerCount??1,
    versionId:state.version,publicationStatus:{status:'published',liveVersionId:'live'},nodes:[{secret:token}]}}})
  }
  if(name==='execute_workflow'){
   state.start++
   if(state.disconnect)return res.destroy()
   return send({structuredContent:{status:'started',executionId,secret:token}})
  }
  if(name==='get_workflow_execution'&&args.includeData===false)
   return send({structuredContent:{execution:{workflowId,executionId,id:executionId,status:'success',data:token}}})
  return res.writeHead(400).end()
 })
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>{server.closeAllConnections();server.close();fs.rmSync(dir,{recursive:true,force:true})})
 const scope={projectId:'projectA',root:dir}
 const profile={...scope,endpoint:'http://127.0.0.1:'+server.address().port+'/mcp-server/http',
  workflows:[{id:'allowed',manual:'draft',production:'live'},{id:'hidden'}]}
 const save=()=>fs.writeFileSync(path.join(dir,'n8n.json'),JSON.stringify([profile]))
 save()
 const context={dir,getToken:()=>token,now:()=>state.time,authorize(){state.auth++;return {revision:state.revision}}}
 const run=request=>runInstance({...scope,query:'private task',request},context)
 return {run,state,context,profile,save,dir}
}
test('plan stays offline; search filters allowed IDs and handles SSE; details excludes nodes',async t=>{
 const {run,state}=await fixture(t)
 assert.deepEqual(await run({action:'plan'}),{status:'offline',connected:false,executed:false})
 assert.equal(state.requests.length,0)
 const result=await run({action:'search',searchText:'term'})
 assert.equal(result.partial,true)
 assert.deepEqual(result.items.map(x=>x.workflowId),[workflowId])
 assert.deepEqual(state.calls[0].arguments,{query:'term',limit:200,availableInMCP:true})
 const details=await run({action:'details',workflowId})
 assert.equal(details.liveVersionId,'live')
 assert.doesNotMatch(JSON.stringify([result,details,state.requests]),/LOCAL_TEST_TOKEN_ONLY|private task|projectA/)
})
test('preview binds scope, input, mode and confirmation; single use; status reads metadata only',async t=>{
 const {run,state,dir}=await fixture(t)
 const {ticket}=await run(manual)
 assert.equal(state.start,0)
 const count=state.requests.length
 for(const patch of [{confirm:false},{triggerNodeName:'Other'},{inputs:{type:'chat',chatInput:'changed'}},
  {executionMode:'production',versionId:'live'},{workflowId:'other'}])await assert.rejects(run({...execute(ticket),...patch}))
 await assert.rejects(run(status(ticket)))
 assert.equal(state.requests.length,count)
 const concurrent=await Promise.allSettled([run(execute(ticket)),run(execute(ticket))])
 assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1)
 assert.equal(concurrent.find(x=>x.status==='fulfilled').value.status,'started')
 assert.equal(state.start,1)
 await assert.rejects(run(execute(ticket)),/TICKET_INVALID/)
 await assert.rejects(run({...status(ticket),executionId:'other'}))
 assert.deepEqual(await run(status(ticket)),{workflowId,executionId,status:'success',completed:true})
 const receipts=path.join(dir,'n8n-receipts')
 for(const file of fs.readdirSync(receipts))
  assert.doesNotMatch(fs.readFileSync(path.join(receipts,file),'utf8'),/approved sample|LOCAL_TEST_TOKEN_ONLY/)
})
test('production pins live version; reject stale, revoked, expired and unsupported execution',async t=>{
 const {run,state}=await fixture(t)
 const production={action:'preview',workflowId,executionMode:'production',versionId:'live'}
 const {ticket}=await run(production)
 assert.equal((await run(execute(ticket,production))).status,'started')
 assert.equal(state.calls.at(-1).arguments.executionMode,'production')
 state.legacy=true
 await assert.rejects(run(manual),/UNSUPPORTED/)
 state.legacy=false
 const preview=await run(manual)
 state.version='different'
 await assert.rejects(run(execute(preview.ticket)),/VERSION_CHANGED/)
 state.version='draft'
 state.revoke=true
 await assert.rejects(run(execute(preview.ticket)),/STALE_AUTHORIZATION/)
 state.revoke=false
 await assert.rejects(run(execute(preview.ticket)),/TICKET_INVALID/)
 const fresh=await run(manual)
 state.time+=300000
 await assert.rejects(run(execute(fresh.ticket)),/TICKET_INVALID/)
 assert.equal(state.start,1)
})
test('no retry following uncertain submission or redirect',async t=>{
 const {run,state}=await fixture(t)
 const {ticket}=await run(manual)
 state.disconnect=true
 await assert.rejects(run(execute(ticket)),/UNCERTAIN/)
 await assert.rejects(run(execute(ticket)),/TICKET_INVALID/)
 assert.equal(state.start,1)
 state.redirect=true
 const count=state.requests.length
 await assert.rejects(run(manual))
 assert.equal(state.requests.length,count+1)
})
test('invalid scope, auth, profile, trigger, request and sensitive payloads are rejected',async t=>{
 const {run,state,context,profile,save}=await fixture(t)
 for(const patch of [{workflowId:'other'},{versionId:undefined},{executionMode:undefined},{triggerNodeName:undefined},
  {inputs:{type:'chat',chatInput:'Bearer abc'}},{inputs:{type:'form',formData:{apiKey:'x'}}},
  {inputs:{type:'webhook',webhookData:{headers:{Cookie:'x'}}}},{url:'https://example.invalid'},{confirm:true}])
  await assert.rejects(run({...manual,...patch}))
 const initial=profile.endpoint
 for(const endpoint of ['http://example.invalid/mcp-server/http','https://a@b.invalid/mcp-server/http',initial+'?x=1',initial+'#']){
  profile.endpoint=endpoint;save()
  await assert.rejects(run(manual),/N8N_PROFILE/)
 }
 profile.endpoint=initial;save()
 context.getToken=()=>undefined
 await assert.rejects(run(manual),/TOKEN_REQUIRED/)
 context.authorize=()=>{throw Error('denied')}
 await assert.rejects(run(manual),/denied/)
 assert.equal(state.requests.length,0)
})

test('remote HTTPS only uses the private endpoint; initialized notice and paginated tools are supported',async t=>{
 const {run,profile,save}=await fixture(t)
 profile.endpoint='https://n8n.example.invalid/mcp-server/http'
 save()
 const methods=[]
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(url,profile.endpoint)
  assert.equal(options.redirect,'error')
  assert.equal(options.headers.Authorization,'Bearer '+token)
  const {method,id,params}=JSON.parse(options.body)
  methods.push(method)
  const send=result=>Response.json({jsonrpc:'2.0',id,result})
  if(method==='initialize')return send({protocolVersion:'2025-11-25',capabilities:{tools:{listChanged:false}}})
  if(method==='notifications/initialized')return new Response(null,{status:202})
  if(method==='tools/list'){
   if(!params.cursor)return send({tools:[],nextCursor:'next'})
   return send({tools:[{name:'get_workflow_details',inputSchema:{type:'object',properties:{workflowId:{type:'string'}}}}]})
  }
  return send({structuredContent:{workflow:{id:workflowId,active:false,name:'Example',versionId:'draft'}}})
 })
 const result=await run({action:'details',workflowId})
 assert.equal(result.versionId,'draft')
 assert.deepEqual(methods,['initialize','notifications/initialized','tools/list','tools/list','tools/call'])
})

test('multi-trigger requires explicit trigger; form and webhook preserve only approved inputs',async t=>{
 const {run,state}=await fixture(t)
 state.triggerCount=2
 await assert.rejects(run({action:'preview',workflowId,executionMode:'manual',versionId:'draft'}),/TRIGGER_REQUIRED/)
 for(const inputs of [{type:'form',formData:{title:'sample'}},
  {type:'webhook',webhookData:{method:'POST',query:{kind:'sample'},body:{count:2}}}]){
  const request={...manual,triggerNodeName:'Trigger',inputs}
  const {ticket}=await run(request)
  await run(execute(ticket,request))
  assert.deepEqual(state.calls.at(-1).arguments,{workflowId,executionMode:'manual',triggerNodeName:'Trigger',inputs})
 }
})

test('offline targets never connect or include production versions and a changed selection blocks before HTTP',async t=>{
 const {run,state,context,profile,save}=await fixture(t)
 const options=await run({action:'targets'})
 assert.equal(state.requests.length,0)
 assert.deepEqual(options.workflows,[{id:'allowed',manual:'draft'},{id:'hidden',manual:null}])
 assert.doesNotMatch(JSON.stringify(options),/LOCAL_TEST_TOKEN_ONLY|private task|projectA|production|live/)
 const request={action:'details',workflowId}
 const input={projectId:profile.projectId,root:profile.root,query:'Manager n8n',selection:options.selection,request}
 profile.endpoint='https://changed.example.invalid/mcp-server/http'
 save()
 await assert.rejects(runInstance(input,context),/STALE_AUTHORIZATION/)
 assert.equal(state.requests.length,0)
})
