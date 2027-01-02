import test from 'node:test'
import assert from 'node:assert/strict'
import {nativeWorkflow} from '../plugins/turing-mcp/workflow-native.mjs'
import {taskSearch} from '../plugins/turing-mcp/task-context.mjs'
import {parseWorkflow} from '../plugins/turing-mcp/workflow-contract.mjs'
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {workflowDetail} from '../plugins/turing-mcp/workflow-search.mjs'

const step=(id,kind,after=[],ref='',when='')=>({id,name:id,kind,after,ref,when,detail:'Manual task',failure:'Stop'})
const flow={schema:2,id:'custom',title:'Custom',status:'checked',version:'1.0.0',trigger:'Manual',
 input:'Brief',output:'Summary',source:'Test',dependencies:[],steps:[
 step('pick','decision'),step('yes','step',['pick'],'','pick:yes'),step('no','step',['pick'],'','pick:no'),
 step('copy','step',['no']),step('join','parallel',['yes','copy']),step('sign','approval',['join']),
 step('review','review',['sign']),step('output','output',['review'])]}
const scope={root:'fixture',projectId:'sample',query:'运行工作流'}
const pluginId='turing-development',skillId='turing-web',pluginVersion='1.2.3',fingerprint='f'.repeat(64)
const skill={skillId,pluginId,pluginVersion,fingerprint,description:'Build',
 agents:[{agentId:'web-check',version:3,description:'Review',sha256:fingerprint}],
 solutions:[{id:'design',title:'Design',features:['layout'],goal:'check',fingerprint,version:'1.0.0'}]}
const indexed={items:[skill],sources:[{kind:'mcp',id:'safe_check',scope:'project',pluginId,pluginVersion,version:pluginVersion,fingerprint}],
 workflowScopes:[{pluginId,version:pluginVersion,status:'ready',items:[skillId]}]}
const access={enabled:()=>true,eligibility:k=>['workflows','knowledge','hub'].includes(k)?'permitted':'denied',
 call(key){
  if(key==='routing_candidates')return structuredClone(indexed)
  if(key==='knowledge')return {next:null,items:[{id:fingerprint,entry:{type:'knowledge',knowledgeId:'intro',version:2,title:'Guide',body:'secret body'}}]}
  if(key==='hub')return {cache:'snapshot',items:[{id:fingerprint,entry:{type:'knowledge',title:'Workflow',body:'[hub:workflow]\n'+JSON.stringify(flow)}}]}
  assert.fail('unexpected operation: '+key)
 }}
function run(answers={},body=flow,host=access){
 const request={action:'run',flow:body,answers:{}}
 let report=nativeWorkflow(host,{...scope,request})
 for(const [id,answer] of Object.entries(answers)){
  request.resume=report.result.resume
  request.answers[id]=answer
  report=nativeWorkflow(host,{...scope,request})
 }
 return report
}

test('decision branches, transitive skips, joins and gates never forge a run',()=>{
 const get=answers=>run(answers).result.steps.map(s=>s.status)
 assert.deepEqual(get(),['waiting',...Array(7).fill('pending')])
 const chosen={pick:'yes',yes:'done'}
 assert.deepEqual(get(chosen),['completed','completed','skipped','skipped','completed','waiting','pending','pending'])
 assert.deepEqual(get({pick:'no',no:'done'}).slice(1,5),['skipped','completed','waiting','pending'])
 assert.equal(run({...chosen,sign:'reject'}).status,'failed')
 assert.equal(run({...chosen,sign:'reject'}).result.steps.at(-1).status,'blocked')
 const done=run({...chosen,sign:'approve',review:'approve'})
 assert.equal(done.status,'completed')
 assert.equal(done.result.executed,false)
 assert.deepEqual(done.result.progress,{total:8,skipped:2,completed:6})
 assert.equal(done.result.steps[1].via,'reported')
 assert.deepEqual(done.result.steps[4].inputs,['yes'])
 assert.throws(()=>run({...chosen,sign:'done'}),/INVALID_INPUT/)
 assert.throws(()=>run({notRegistered:'done'}),/INVALID_INPUT/)
})

test('v1 manual reports, schema parity and read-only Hub discovery',()=>{
 const v1={...flow,schema:1,steps:flow.steps.map(({kind,ref,when,...s})=>s)}
 assert.equal(run({},v1).result.steps[0].reason,'MANUAL_REQUIRED')
 assert.equal(run({pick:'failed'},v1).status,'failed')
 assert.throws(()=>run({},{...flow,status:'reference'}),/WORKFLOW_REFERENCE_ONLY/)
 for(const patch of [{ref:'bad'},{after:['output']},{when:'missing:no'},{command:'whoami'},{kind:'shell'}])
  assert.throws(()=>run({},{...flow,steps:[{...flow.steps[0],...patch}]}),/INVALID_INPUT/)
 const row=taskSearch(access,scope,['hub']).results.hub.items[0]
 assert.deepEqual(row.workflow,{schema:2,id:'custom',version:'1.0.0',stepCount:8,executed:false})
 assert.equal(parseWorkflow(JSON.stringify(flow).replace('"schema":2','"schema":1,"schema":2')),null)
 const contract=s=>readFileSync(new URL('../plugins/'+s,import.meta.url),'utf8').replaceAll('\r\n','\n').match(/\/\/ BEGIN HUB WORKFLOW CONTRACT[\s\S]*?\/\/ END HUB WORKFLOW CONTRACT/)[0]
 assert.equal(contract('turing-mcp/workflow-contract.mjs'),contract('turing-manager/hub-taxonomy.mjs'))
})

test('parallel host handoffs are verified, separate from real local lookups, and fail closed',()=>{
 const body={...flow,steps:[step('worker','agent',[],'web-check'),step('build','skill',[],skillId),
  step('layout','solution'),step('api','mcp',[],'safe_check'),step('guide','knowledge',[],'intro'),
  step('join','output',['worker','build','layout','api','guide'])]}
 const plan=nativeWorkflow(access,{...scope,request:{flow:body,action:'plan'}})
 assert.equal(plan.result.executed,false)
 assert.ok(plan.result.steps.every(s=>s.status==='planned'))
 const {steps,executed}=run({},body).result
 assert.equal(executed,true)
 assert.ok(steps.slice(0,4).every(s=>s.reason==='HOST_REQUIRED'&&s.wave===1))
 assert.match(steps[0].assignment.role,/^turing-web-check-/)
 assert.deepEqual(steps[0].assignment.lookup,{tool:'turing_agent_resolve',args:{pluginId,pluginVersion,skillId,agentId:'web-check',version:3,sha256:fingerprint}})
 assert.equal(steps[1].assignment.lookup.tool,'turing_skill_find')
 assert.equal(steps[2].assignment.lookup.args.solutionId,'design')
 assert.equal(steps[3].assignment.lookup.args.registry.id,'safe_check')
 assert.equal(steps[4].result.contentId,fingerprint)
 assert.ok(!JSON.stringify(steps).includes('secret body'))
 assert.equal(steps[5].status,'pending')
 const revoked=run({},body,{...access,enabled:()=>false})
 assert.equal(revoked.result.steps[0].reason,'NOT_AVAILABLE')
 assert.equal(revoked.result.steps[5].status,'blocked')
 const duplicate=run({},body,{...access,call:key=>key==='routing_candidates'?{...indexed,items:[skill,skill]}:access.call(key)})
 assert.equal(duplicate.result.steps[0].reason,'AMBIGUOUS')
 assert.throws(()=>run({},body,{...access,eligibility:()=> 'GRANT_REQUIRED'}),/GRANT_REQUIRED/)
})

test('resumes bind one reply to the previous workflow, project, access revision, inputs and branch history',()=>{
 const host={...access,workflowRevision:()=> 'initial'}
 const first=run({},flow,host)
 const next={action:'run',flow,answers:{pick:'yes'},resume:first.result.resume}
 const invoke=(request=next,patch={},session=host)=>nativeWorkflow(session,{...scope,...patch,request})
 const yes=invoke()
 const report={...next,answers:{pick:'yes',yes:'done'},resume:yes.result.resume}
 assert.equal(invoke(report).result.steps[5].reason,'APPROVAL_REQUIRED')
 for(const change of [{answers:{pick:'no',yes:'done'}},{answers:{pick:'yes',yes:'done',sign:'approve'}},
  {flow:{...flow,title:'Changed'}},{items:[]},{resume:undefined}]){
  assert.throws(()=>invoke({...report,...change}),/WORKFLOW_STALE/)
 }
 assert.throws(()=>invoke(next,{projectId:'other'}),/WORKFLOW_STALE/)
 assert.throws(()=>invoke(next,{}, {...host,workflowRevision:()=> 'updated'}),/WORKFLOW_STALE/)
})

test('tool handoff needs a live linked package, matching source and all dependencies',()=>{
 const flowWithTool={...flow,steps:[step('tool','tool',[],'brush')]}
 const record={id:'brush',name:'Brush',kind:'tool',version:'1.0.1',source:'fixture',purpose:'Draw',features:[]}
 const linked={...record,projectLinked:true,required:true,state:'managed',action:'reuse'}
 const host={...access,eligibility:k=>k==='tools'?'permitted':access.eligibility(k),
  call(key){
   if(key==='tools')return {projectId:scope.projectId,items:[],builtins:[record],next:null}
   if(key==='tools_install_preview')return {projectId:scope.projectId,pluginId,version:pluginVersion,
    pluginAction:'reuse',features:{active:[skillId]},status:'preview',canApply:true,tools:[linked]}
   return access.call(key)
  }}
 const task=()=>run({},flowWithTool,host).result.steps[0]
 assert.equal(task().assignment.ref,'brush')
 assert.equal(task().reason,'HOST_REQUIRED')
 linked.source='other'
 assert.equal(task().reason,'NOT_AVAILABLE')
 linked.source='fixture'
 linked.projectLinked=false
 assert.equal(task().reason,'NOT_AVAILABLE')
})

test('a signed v2 pack is discoverable by a registered step ID, with no execution during search',t=>{
 const dir=mkdtempSync(join(tmpdir(),'native-pack-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 mkdirSync(join(dir,'workflows'))
 const body={...flow,id:'wf-feature-check',steps:[step('inspect','skill',[],skillId)]}
 const data=JSON.stringify(body)
 const sha256=createHash('sha256').update(data).digest('hex')
 const {id,title,version,status}=body
 const doc={schema:1,pluginId,version:pluginVersion,workflows:[{id,title,version,status,skillId,keywords:['Feature'],sha256}]}
 const put=(name,text)=>writeFileSync(join(dir,'workflows',name+'.json'),text)
 put(id,data)
 put('index',JSON.stringify(doc))
 const host={...access,workflowPackage:()=>({dir,pluginId,version:pluginVersion,skills:[skillId],hash:fingerprint})}
 const report=taskSearch(host,{...scope,query:skillId},['workflows'])
 const [row]=report.results.workflows.items
 assert.equal(row.workflowId,id)
 assert.equal(row.mode,'native')
 assert.equal(row.schema,2)
 assert.equal(row.body,undefined)
 const lookup=()=>workflowDetail(host,{...scope,pluginId,workflowId:id})
 assert.deepEqual(lookup().body,body)
 put(id,data+' ')
 assert.throws(lookup,/WORKFLOW_INDEX_INVALID/)
})
