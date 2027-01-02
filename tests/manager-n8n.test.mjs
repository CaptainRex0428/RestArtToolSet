import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {webcrypto} from 'node:crypto'
import {handoff,runController} from '../plugins/turing-manager/n8n-panel.mjs'

const workflow={schema:1,id:'demo',title:'Example',status:'verified',version:'1.0.0',trigger:'manual',
 input:'none',output:'draft',source:'local',dependencies:[],
 steps:[{id:'first',name:'Example',detail:'demo',after:[],failure:'retry manually'}]}
const code=handoff(workflow)
const nativeTicket='a'.repeat(64),selection='b'.repeat(64)
const setup=()=>{
 const snapshot={status:'ready',revision:'one',checkedAt:10,items:[{id:'item',body:'[hub:workflow]\n'+JSON.stringify(workflow)}]}
 const calls=[]
 let clock=10000
 const api=runController({
  load:async()=>snapshot,now:()=>clock,projects:()=>[{projectId:'demo',root:'private',number:1,key:'owner'}],
  host:async(scope,r,pin)=>{
   assert.equal(scope.root,'private')
   calls.push(r)
   if(r.action==='targets')return {selection,origin:'https://example.invalid',workflows:[{id:'sample',manual:'v2'},{id:'view',manual:null}]}
   assert.equal(pin,selection)
   if(r.action==='details')return {status:'inspected',workflowId:r.workflowId,versionId:'v2'}
   if(r.action==='preview')return {status:'awaiting_confirmation',workflowId:r.workflowId,executionMode:r.executionMode,versionId:r.versionId,
    ticket:nativeTicket,executed:false,expiresAt:clock+300000}
   assert.equal(r.ticket,nativeTicket)
   if(r.action==='execute'){
    assert.deepEqual(r,{action:'execute',workflowId:'sample',executionMode:'manual',versionId:'v2',ticket:nativeTicket,confirm:true})
    return {status:'started',workflowId:'sample',executionId:'run1'}
   }
   assert.equal(r.action,'status')
   return {status:'success',executionId:'run1',workflowId:'sample'}
  }
 })
 const send=async args=>{
  const result=await api.request(args)
  assert.ok(![nativeTicket,selection,'private'].some(k=>JSON.stringify(result).includes(k)))
  return result
 }
 const choose=(extra={})=>send({action:'targets',project:'owner',code,...extra})
 return {api,send,choose,snapshot,calls,tick:()=>clock+=300001}
}

test('code matches browser bytes and does not accept edits or ambiguous mirrors',async()=>{
 const source=readFileSync(new URL('../plugins/turing-manager/hub.js',import.meta.url),'utf8')
 const shared=source.match(/async function workflowHandoff\(flow\)[\s\S]*?\n\}/)[0]
 const browser=runInNewContext(shared+';workflowHandoff',{TextEncoder,crypto:webcrypto})
 assert.equal(await browser(workflow),code)
 const {send,choose,snapshot,calls}=setup()
 const list=await send({action:'list'})
 assert.equal(list.references[0].code,code)
 await assert.rejects(choose({code:handoff({...workflow,title:'edit'})}),/MATCH/)
 await assert.rejects(choose({project:'other'}),/ACCESS/)
 snapshot.items.push({...snapshot.items[0],id:'other'})
 await assert.rejects(choose(),/MATCH/)
 snapshot.status='stale'
 await assert.rejects(choose(),/MIRROR/)
 assert.equal(calls.length,0)
})

test('manual confirmation is single-use, read-only IDs cannot run and only the original session can check status',async()=>{
 const {send,choose,calls}=setup()
 const {handle}=await choose()
 const preview={action:'preview',handle,workflowId:'sample'}
 await assert.rejects(send({...preview,workflowId:'view'}),/VERSION_CHANGED/)
 for(const injection of [{inputs:{}},{executionMode:'production'},{versionId:'v3'},{root:'path'},{triggerNodeName:'auto'}])
  await assert.rejects(send({...preview,...injection}),/INPUT/)
 assert.equal((await send({...preview,action:'details'})).authorized,true)
 const {approval}=await send(preview)
 const execute={action:'execute',handle,approval,confirm:true}
 const started=await send(execute)
 assert.equal(started.status,'started')
 await assert.rejects(send(execute),/STALE/)
 assert.equal(calls.filter(c=>c.action==='execute').length,1)
 const status={action:'status',handle:started.handle}
 await assert.rejects(setup().send(status),/STALE/)
 assert.equal((await send(status)).status,'success')
})

test('stale, canceled, forged, revoked or expired confirmations never call execute',async()=>{
 for(const change of ['cancel','expired','session','refresh','target','forged','reject']){
  const {send,choose,api,tick,snapshot,calls}=setup()
  const {handle}=await choose()
  const {approval}=await send({action:'preview',handle,workflowId:'sample'})
  if(change==='cancel')await send({action:'cancel'})
  if(change==='expired')tick()
  if(change==='session')api.expire()
  if(change==='refresh')snapshot.checkedAt++
  if(change==='target')snapshot.revision='other'
  const execute={action:'execute',handle,approval:change==='forged'?'fake':approval,confirm:change!=='reject'}
  await assert.rejects(send(execute),/STALE/)
  await assert.rejects(send({...execute,approval,confirm:true}),/STALE/)
  assert.equal(calls.filter(c=>c.action==='execute').length,0)
 }
})
