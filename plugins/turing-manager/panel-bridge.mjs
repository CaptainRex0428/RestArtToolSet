// Only the exact UserPromptSubmit hook may prewarm this short-lived worker.
// The pending launch ledger stores proofs, never either side's random secret.
import net from 'node:net'
import path from 'node:path'
import {fork} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {randomBytes,createHash} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import * as policy from './launch-policy.mjs'

const host='127.0.0.1'
const secret=()=>randomBytes(32).toString('hex')
const digest=value=>createHash('sha256').update(value).digest('hex')
const valid=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const check=value=>{if(!value)throw Error('STALE')}
function channel(socket){
 const inbox=[]
 let partial='',pending,ended=false
 const stop=()=>{
  ended=true
  socket.destroy()
  pending?.(null)
 }
 socket.on('error',stop).on('end',stop).on('close',stop)
 socket.setEncoding('utf8')
 socket.on('data',data=>{
  try{
   partial+=data
   check(partial.length<=1100000)
   let n
   while((n=partial.indexOf('\n'))>=0){
    const msg=JSON.parse(partial.slice(0,n))
    partial=partial.slice(n+1)
    check(msg&&typeof msg==='object'&&inbox.length<4)
    if(pending)pending(msg)
    else inbox.push(msg)
   }
  }catch{stop()}
 })
 function read(timeout=2500){
  if(inbox.length)return Promise.resolve(inbox.shift())
  if(ended||pending)return Promise.resolve(null)
  return new Promise(resolve=>{
   const timer=timeout?setTimeout(stop,timeout):null
   pending=value=>{clearTimeout(timer);pending=null;resolve(value)}
  })
 }
 function send(msg){
  if(ended)return false
  socket.write(JSON.stringify(msg)+'\n')
  return true
 }
 return {read,send,stop}
}

export function startLaunchBridge(sid){
 if(!valid(sid))return
 const worker=fork(fileURLToPath(import.meta.url),['listen'],{
  cwd:path.dirname(process.execPath),detached:true,windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],execArgv:[]
 })
 worker.on('error',()=>{})
 worker.send({sid},()=>{if(worker.connected)worker.disconnect()})
 worker.unref()
}

// The control channel never starts a dashboard until manager_open asks for one.
export async function listenForPanel(sid,api=policy,makeService){
 check(valid(sid))
 const nonce=secret()
 let used=false
 const server=net.createServer(socket=>{
  if(used||socket.remoteAddress!==host)return socket.destroy()
  const wire=channel(socket)
  async function handle(){
   const hello=await wire.read()
   check(!used&&valid(hello?.key)&&digest(hello.key)===api.getBrokerClaim(sid))
   used=true
   clearTimeout(timer)
   server.close()
   wire.send({nonce})
   const request=await wire.read()
   check(request?.receipt&&/^[0-9a-f]{32}$/.test(request.receipt.token))
   const make=makeService||(await import('./panel-process.mjs')).panelService
   const service=make()
   const commands=async()=>{
    while(true){
     const msg=await wire.read(0)
     if(!msg)return
     if(msg.op==='status')wire.send({status:service.status()})
     else if(msg.op==='close'){
      wire.send({closed:service.close()})
      socket.end()
      return
     }else return wire.stop()
    }
   }
   check(wire.send({queued:true}))
   // No snapshot or project identity crosses this socket before PostToolUse
   // has matched this request to this exact candidate in the host.
   const accepted=await api.waitLaunchAccepted(sid,request.receipt).catch(()=>false)
   let input={page:'graph'}
   if(wire.send({accepted})&&accepted){
    const msg=await wire.read()
    if(msg?.op==='close'){wire.send({closed:service.close()});socket.end();return}
    if(msg?.input?.page==='graph')input=msg.input
   }
   await service.open(input,accepted?request.receipt:null)
   socket.unref()
   await commands()
  }
  handle().catch(()=>wire.stop())
 })
 server.maxConnections=6
 const timer=setTimeout(()=>server.close(),120000)
 server.once('close',()=>clearTimeout(timer))
 server.on('error',()=>{clearTimeout(timer);server.close()})
 server.listen(0,host,()=>{
  try{check(api.setBroker(sid,server.address().port,digest(nonce)))}
  catch{clearTimeout(timer);server.close()}
 })
 return server
}

export async function connectPanel(input,api=policy){
 if(input?.page!=='graph'||Object.keys(input).some(k=>!['page','currentId','snapshot'].includes(k)))return
 let wire
 try{
  let record=api.getBroker()
  if(!record)return
  const sid=record.sid
  for(let n=0;n<20&&!record.port;n++){
   await delay(50)
   record=api.getBroker()
   check(record?.sid===sid)
  }
  check(valid(sid)&&valid(record.proof)&&Number.isInteger(record.port)&&record.port>0&&record.port<=65535)
  const key=secret()
  check(api.claimBroker(sid,digest(key)))
  const socket=net.createConnection({host,port:record.port})
  wire=channel(socket)
  wire.send({key})
  const proof=await wire.read()
  check(valid(proof?.nonce)&&digest(proof.nonce)===record.proof)
  const receipt=api.createLaunchReceipt(sid)
  check(receipt&&wire.send({receipt}))
  check((await wire.read())?.queued===true)
  const ready=wire.read(20000).then(reply=>{
   if(reply?.accepted)wire.send({input})
   return reply
  })
  async function control(op){
   await ready
   if(!wire.send({op}))return null
   const msg=await wire.read(10000)
   return msg?.[op==='close'?'closed':'status']||null
  }
  return {
   result:{opened:true,page:'graph',queued:true,launchToken:receipt.token,
    message:'Browser launch queued. Page load and eligibility are verified separately.'},
   close:()=>control('close'),status:()=>control('status'),release:wire.stop
  }
 }catch{wire?.stop()}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url&&process.argv[2]==='listen'&&process.send){
 process.once('message',async({sid})=>{
  try{
   const state=await policy.launchCapabilities()
   if(state.archive&&state.delete)await listenForPanel(sid)
  }catch{/* Missing trust or an unavailable host uses ordinary manager_open. */}
 })
}
