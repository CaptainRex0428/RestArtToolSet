import {fork} from 'node:child_process'
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {dashboard} from './server.mjs'
import {connectPanel} from './panel-bridge.mjs'
import {confirmLaunchReceipt} from './launch-policy.mjs'

// The MCP transport owns the control channel, not the lifetime of an open page.
// No URL, nonce, thread identifier or snapshot is placed in argv or on disk.
export function independentPanel(workerFile=fileURLToPath(import.meta.url)){
 let child,serial=0
 const waiting=new Map(),bridges=new Set()
 function start(){
  const worker=fork(workerFile,['panel'],{
   // A surviving process must not keep a Windows project directory locked.
   cwd:path.dirname(process.execPath),detached:true,windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],execArgv:[]
  })
  child=worker
  worker.unref()
  function done(){
   if(child===worker)child=null
   for(const item of waiting.values())if(item.worker===worker)item.fail()
  }
  worker.on('error',done)
  worker.once('disconnect',done)
  worker.on('message',({id,value,error})=>{
   const item=waiting.get(id)
   if(item?.worker===worker)item.finish(value,error)
  })
  return worker
 }
 function send(op,input,receipt){
  if(op!=='open'&&!child?.connected)return Promise.resolve(op==='close'?{running:false}:{running:false,sessions:0})
  const worker=child?.connected?child:start()
  return new Promise((resolve,reject)=>{
   const id=++serial
   function finish(value,error){
    if(!waiting.delete(id))return
    clearTimeout(timeout)
    if(error)reject(Error(error))
    else resolve(value)
   }
   const fail=()=>finish(null,'FAILED')
   const timeout=setTimeout(fail,30000)
   waiting.set(id,{worker,fail,finish})
   try{worker.send({op,id,input,receipt},e=>{if(e)fail()})}catch{fail()}
  })
 }
 return {
  async open(input){
   const bridge=await connectPanel(input)
   if(!bridge)return send('open',input)
   bridges.add(bridge)
   return bridge.result
  },
  async status(){
   const state=await send('status')
   for(const bridge of bridges){
    const other=await bridge.status()
    if(!other){bridges.delete(bridge);continue}
    state.running||=other.running
    state.sessions+=other.sessions
   }
   return state
  },
  async close(){
   await Promise.all([...bridges].map(b=>b.close()))
   bridges.clear()
   const result=await send('close')
   if(child?.connected)child.disconnect()
   child=null
   return result
  },
  release(){
   for(const bridge of bridges)bridge.release()
   bridges.clear()
   if(child?.connected)child.disconnect()
   child=null
  }
 }
}

export function panelService(options={}){
 return dashboard({
  onReady:(r,{signal})=>{
   if(Number.isInteger(r.parentPid)&&r.parentPid!==process.pid)return confirmLaunchReceipt(r,{signal})
  },
  ...options
 })
}

export function runPanelWorker(options={}){
 if(!process.send)throw Error('IPC')
 const service=panelService(options)
 process.on('message',async ({id,op,input,receipt})=>{
  let value,error
  try{
   if(op==='open')value=await service.open(input,receipt)
   else if(op==='status')value=service.status()
   else if(op==='close')value=service.close()
   else throw Error('INPUT')
  }catch(e){error=['INPUT','SIDEBAR','BUSY'].includes(e.message)?e.message:'FAILED'}
  if(process.connected)process.send({id,value,error},()=>{})
 })
 // When the parent exits, only the loopback listener keeps the process alive.
 // dashboard closes the listener on timeout, expiry or an explicit close.
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url&&process.argv[2]==='panel')runPanelWorker()
