import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {listenForPanel,connectPanel} from '../plugins/turing-manager/panel-bridge.mjs'

async function fixture(t,{badServer=false,badClient=false}={}){
 const sid='1'.repeat(64)
 let decide,record,claim
 const accepted=new Promise(resolve=>{decide=resolve})
 const calls=[]
 const api={
  getBroker:()=>claim?null:record,
  setBroker:(key,port,proof)=>{
   assert.equal(key,sid)
   record={sid,port,proof:badServer?'b'.repeat(64):proof}
   return true
  },
  getBrokerClaim:()=>badClient?'c'.repeat(64):claim,
  claimBroker:(key,value)=>{claim=value;return key===sid},
  createLaunchReceipt:()=>({token:'d'.repeat(32)}),
  waitLaunchAccepted:()=>accepted
 }
 const service={
  open:async(input,receipt)=>{calls.push({input,receipt})},
  status:()=>({running:true,sessions:calls.length}),
  close:()=>({running:false})
 }
 const server=await listenForPanel(sid,api,()=>service)
 if(!server.listening)await once(server,'listening')
 t.after(()=>{decide(false);if(server.listening)server.close()})
 const input={page:'graph',snapshot:{private:'LOCAL_ONLY'}}
 const client=await connectPanel(input,api)
 t.after(()=>client?.release())
 return {client,calls,decide,record,input,api}
}

test('authenticated manager bridge waits for verified PostToolUse before sending the snapshot',async t=>{
 const {client,calls,decide,record,input,api}=await fixture(t)
 assert.equal(client.result.queued,true)
 assert.doesNotMatch(JSON.stringify(client.result),/LOCAL_ONLY|127\.0\.0\.1/)
 assert.equal(await connectPanel(input,api),undefined)
 assert.deepEqual(calls,[])
 assert.deepEqual(Object.keys(record),['sid','port','proof'])
 decide(true)
 assert.deepEqual(await client.status(),{running:true,sessions:1})
 assert.deepEqual(calls,[{input,receipt:{token:client.result.launchToken}}])
 assert.deepEqual(await client.close(),{running:false})
})

test('unmatched bridge never receives the snapshot or a cleanup receipt',async t=>{
 const {client,calls,decide}=await fixture(t)
 decide(false)
 assert.deepEqual(await client.status(),{running:true,sessions:1})
 assert.deepEqual(calls,[{input:{page:'graph'},receipt:null}])
 await client.close()
})

test('both peers must prove control of the same single-use candidate',async t=>{
 for(const bad of [{badClient:true},{badServer:true}]){
  const {client,calls}=await fixture(t,bad)
  assert.equal(client,undefined)
  assert.deepEqual(calls,[])
 }
 assert.equal(await connectPanel({page:'plugins'},{getBroker:()=>assert.fail()}),undefined)
 assert.equal(await connectPanel({page:'graph'},{getBroker:()=>null}),undefined)
})
