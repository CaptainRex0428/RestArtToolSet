import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {workflowController} from '../plugins/turing-manager/workflow-dispatch.mjs'
import {workflowStore,validateArchive} from '../plugins/turing-manager/workflow-store.mjs'
import {handoff} from '../plugins/turing-manager/n8n-panel.mjs'
import {inspectWorkflow} from '../plugins/turing-mcp/workflow-delivery.mjs'

const json=fs.readFileSync(new URL('../plugins/turing-mcp/skills/turing-mcp/references/workflow-example.json',import.meta.url),'utf8')
const flow=JSON.parse(json)
test('Manager verifies the portable v2 handle, bounds and decision references',()=>{
 assert.equal(handoff(flow),inspectWorkflow(json).index.handle)
 assert.match(handoff(flow),/^restart-workflow:v2:/)
 for(const patch of [{kind:'shell'},{ref:'../path'},{when:'not-a-parent:yes'},{when:'check:maybe'},{after:['result']}]){
  const invalid=structuredClone(flow)
  Object.assign(invalid.steps[1],patch)
  assert.notEqual(handoff(invalid),handoff(flow))
  assert.throws(()=>inspectWorkflow(JSON.stringify(invalid)))
 }
})

test('Manager uses a private fixed store, atomic revisions and rejects links, corruption and arbitrary paths',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'workflow-'))
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
 t.mock.method(os,'homedir',()=>home)
 const layout={format:'hub-layout-2',body:JSON.stringify({...flow,status:'reference'}),vertical:false,points:flow.steps.map(()=>[0,0]),category:'demo',tags:[]}
 const row={id:'demo',snapshots:[{rev:'one',time:10,text:JSON.stringify(layout)}]}
 const text=JSON.stringify({format:'restart-workspace-1',rows:[row]})
 const read=()=>workflowStore({action:'read'})
 assert.deepEqual(read(),{text:null,revision:'empty'})
 assert.equal(fs.readdirSync(home).length,0)
 assert.throws(()=>workflowStore({action:'read',path:'elsewhere'}))
 assert.throws(()=>validateArchive(text.replace('hub-layout-2','hub-layout-1')))
 const save={action:'save',revision:'empty',text}
 const {revision}=workflowStore(save)
 assert.deepEqual(read(),{text,revision})
 assert.throws(()=>workflowStore(save),/FLOW_CONFLICT/)
 const file=path.join(home,'.turing','toolset','manager','workflows.json')
 fs.linkSync(file,path.join(home,'alias'))
 assert.throws(read,/FLOW_STORAGE/)
 fs.unlinkSync(path.join(home,'alias'))
 fs.writeFileSync(file,'{}')
 assert.throws(read,/FLOW_STORAGE/)
 assert.throws(()=>workflowStore({...save,revision}),/FLOW_STORAGE/)
 assert.equal(fs.readFileSync(file,'utf8'),'{}')
 fs.renameSync(path.dirname(file),path.join(home,'old'))
 fs.symlinkSync(path.join(home,'old'),path.dirname(file),'junction')
 assert.throws(read,/FLOW_STORAGE/)
})

test('native tickets bind the project, original flow, host checkpoint and current human step',async()=>{
 let time=0,active=true
 const calls=[]
 const {request}=workflowController({now:()=>time,projects:()=>active?[{projectId:'a',key:'scope',number:1,root:'private'}]:[],
  host:async(scope,r)=>{
   calls.push(structuredClone(r))
   const status=r.action==='plan'?'planned':r.answers.check?'completed':'waiting'
   return {status,result:{workflowId:flow.id,version:flow.version,steps:flow.steps.map((s,i)=>({id:s.id,status:i?'pending':status,
    reason:i?'UPSTREAM':'DECISION_REQUIRED'})),actions:[],resume:{digest:'example'}}}
  }})
 const plan={action:'plan',project:'scope',flow:{...flow,status:'reference'}}
 const start=async()=>request({action:'start',handle:(await request(plan)).handle,confirm:true,items:null})
 assert.doesNotMatch(JSON.stringify(await request({action:'projects'})),/private/)
 await assert.rejects(request({...plan,root:'other'}),/FLOW_INPUT/)
 await assert.rejects(request({...plan,query:'other'}),/FLOW_INPUT/)
 await assert.rejects(request({...plan,project:'other'}),/FLOW_ACCESS/)
 let {handle}=await start()
 assert.equal(plan.flow.status,'reference')
 assert.equal(calls.at(-1).flow.status,'checked')
 const reply={action:'reply',step:'check',answer:'yes'}
 await assert.rejects(request({...reply,handle,step:'review',answer:'approve'}),/FLOW_INPUT/)
 await assert.rejects(request({...reply,handle}),/FLOW_STALE/)
 handle=(await start()).handle
 assert.equal((await request({...reply,handle})).status,'completed')
 assert.equal(calls.at(-1).resume.digest,'example')
 await assert.rejects(request({...reply,handle}),/FLOW_STALE/)
 handle=(await start()).handle
 time+=900001
 await assert.rejects(request({...reply,handle}),/FLOW_STALE/)
 handle=(await start()).handle
 active=false
 await assert.rejects(request({...reply,handle}),/FLOW_ACCESS/)
})
