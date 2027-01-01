// Invoked by the host only. Search and prompt hooks never call this adapter.
import {preflight} from './requirements.mjs'
import {session,check,reason} from './access.mjs'
import {workflowDetail} from './workflow-search.mjs'
import {localResult,validateInput} from './workflow-local.mjs'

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
 const row=workflowDetail(access,{...scope,pluginId,workflowId})
 const verify=()=>{
  const pack=access.call('motion_pack',{...scope,pluginId})
  check(pack.status==='ready'&&pack.items.includes(row.skillId)&&pack.installedVersion===row.pluginVersion&&
    Array.isArray(pack.conflicts)&&!pack.conflicts.length,'PACK_CONFLICT')
  return JSON.stringify(pack.overlays)
 }
 const rules=verify()
 const result=localResult(row,request,query)
 check(verify()===rules,'PACK_STALE')
 checkPause()
 access.finish()
 return {projectId,status:'completed',network:false,writes:false,result}
}
try{
 check(process.argv.length===2)
 preflight('turing-mcp','0.10.0','search')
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
