// Host only. Hooks, search and public MCP tools must never invoke this command.
import os from 'node:os'
import path from 'node:path'
import {session,check,reason,mappedProject} from './access.mjs'
import {fold} from './installed.mjs'
import {projectScope,readRegistry} from './project-policy.mjs'
import {preflight} from './requirements.mjs'
import {runInstance} from './n8n-adapter.mjs'

function authorization({root,projectId}){
 const scope={root,projectId}
 const access=session('search',scope,30000)
 const owner=mappedProject(root,'search')
 check(owner.projectId===projectId&&owner.root===fold(root),'PROJECT_NOT_AUTHORIZED')
 const pluginId='turing-development',skillId='turing-automation'
 const installed=access.workflowPackage(pluginId)
 if(access.eligibility('keeper_status')==='permitted')check(!access.call('keeper_status',scope).paused,'PAUSED')
 const pack=access.call('motion_pack',{...scope,pluginId})
 check(pack.status==='ready'&&pack.items?.includes(skillId)&&pack.conflicts?.length===0,'PACKAGE_NOT_ASSIGNED')
 const {items}=access.call('routing_candidates',scope)
 const skill=items.find(s=>s.pluginId===pluginId&&s.skillId===skillId)
 check(skill?.fingerprint&&skill.pluginVersion===pack.installedVersion&&installed.version===pack.installedVersion,'PACKAGE_NOT_ASSIGNED')
 const epoch=projectScope(owner.root,projectId,'mcp',undefined,'search').epoch
 const revision=readRegistry().revision
 access.finish()
 return {epoch,revision,hash:installed.hash,version:skill.pluginVersion,fingerprint:skill.fingerprint,overlays:pack.overlays}
}
try{
 check(process.argv.length===2)
 preflight('turing-mcp','0.11.0','search')
 const chunks=[]
 let size=0
 for await(const chunk of process.stdin){
  check((size+=chunk.length)<=32768)
  chunks.push(chunk)
 }
 const input=JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/,''))
 const result=await runInstance(input,{
  dir:path.join(os.homedir(),'.turing/toolset'),
  authorize:()=>authorization(input),
  getToken:()=>process.env.TURING_N8N_TOKEN
 })
 console.log(JSON.stringify({action:input.request.action,result}))
}catch(e){
 const error=/^N8N_[A-Z_]{1,48}$/.test(e.message)?e.message:e instanceof SyntaxError?'INVALID_INPUT':reason(e)
 console.error(JSON.stringify({error}))
 process.exitCode=1
}
