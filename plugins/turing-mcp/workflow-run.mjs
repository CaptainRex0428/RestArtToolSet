// Invoked by the host only. Search and prompt hooks never call this adapter.
import {preflight} from './requirements.mjs'
import {session,check,reason} from './access.mjs'
import {workflowDetail} from './workflow-search.mjs'
import {localResult,validateInput} from './workflow-local.mjs'
import {nativeWorkflow,verifyPack} from './workflow-native.mjs'

function invoke(input){
 validateInput(input)
 const {root,projectId,query,request}=input
 const scope={root,projectId}
 const access=session('search',scope)
 const {pluginId,workflowId}=request
 const checkPause=()=>{
  if(access.eligibility('keeper_status')==='permitted')check(!access.call('keeper_status',scope).paused,'PAUSED')
 }
 checkPause()
 let report
 if(request.flow)report=nativeWorkflow(access,input)
 else{
  const row=workflowDetail(access,{...scope,pluginId,workflowId})
  check(row.fingerprint===request.fingerprint,'WORKFLOW_STALE')
  const rules=verifyPack(access,scope,row)
  if(row.mode==='native'||row.mode==='plan'&&request.action==='run'){
   const {action,answers,items,resume}=request
   report=nativeWorkflow(access,{...input,request:{flow:row.body,action,answers,items,resume}})
  }else{
   check(request.answers===undefined&&request.resume===undefined)
   const result=localResult(row,request,query)
   report={status:result.executed?'completed':'planned',result}
  }
  check(verifyPack(access,scope,row)===rules,'PACK_STALE')
 }
 checkPause()
 access.finish()
 return {projectId,network:false,writes:false,...report}
}
try{
 check(process.argv.length===2)
 preflight('turing-mcp','0.11.0','search')
 const chunks=[]
 let size=0
 for await(const chunk of process.stdin){
  check((size+=chunk.length)<=256*1024)
  chunks.push(chunk)
 }
 const input=JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/,''))
 console.log(JSON.stringify(invoke(input)))
}catch(error){
 console.error(JSON.stringify({error:error instanceof SyntaxError?'INVALID_INPUT':reason(error)}))
 process.exitCode=1
}
