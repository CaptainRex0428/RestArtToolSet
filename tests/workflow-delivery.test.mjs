import test from 'node:test'
import {nativeWorkflow} from '../plugins/turing-mcp/workflow-native.mjs'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {buildWorkflow,inspectWorkflow} from '../plugins/turing-mcp/workflow-delivery.mjs'
import {catalogPresentation} from '../plugins/turing-manager/hub-taxonomy.mjs'
import {checkedIndex} from '../plugins/turing-sync/skill-index.mjs'
import {fileURLToPath} from 'node:url'

const root=new URL('../plugins/turing-mcp/',import.meta.url)
const path='references/workflow-example.json'
const source=readFileSync(new URL('skills/turing-mcp/'+path,root),'utf8')
const {steps,...meta}=JSON.parse(source)

test('node table, installed example, skill index and Hub reader agree byte for byte',()=>{
 const pack=checkedIndex(fileURLToPath(root))
 const example=pack.skills.find(s=>s.skillId==='turing-mcp').files.find(f=>f.path===path)
 const delivery=buildWorkflow(meta,steps)
 assert.equal(delivery.json,source)
 assert.deepEqual(inspectWorkflow('\uFEFF'+delivery.body.replaceAll('\n','\r\n')+'\r\n',delivery.index),delivery)
 assert.deepEqual(inspectWorkflow(source+'\n',delivery.index),delivery)
 assert.equal(delivery.index.sha256,example.sha256)
 assert.equal(delivery.index.handle,'restart-workflow:v2:wf-review-inbox:1.0.0:d4fa25bdd1320c2e663a44713619b673fb2ab45dfa42f0ff6831b012a1b30289')
 assert.equal(catalogPresentation(delivery.body).kind,'workflow')
 assert.deepEqual(inspectWorkflow(delivery.body,delivery.index),delivery)
 assert.deepEqual(inspectWorkflow(source,delivery.index),delivery)
 assert.match(delivery.guide,/check 选择“是”/)
 assert.match(delivery.guide,/汇合 group、missing/)
 assert.ok(!('executed' in delivery||'answers' in delivery||'items' in delivery))
})

test('preserve legacy format, reject duplicate fields, residual runtime state, credentials and stale handoffs',()=>{
 const old=JSON.stringify({...meta,schema:1,steps:steps.map(({kind,ref,when,...step})=>step)})
 const {index}=inspectWorkflow(old)
 assert.equal(inspectWorkflow(old,index).json,old)
 assert.match(index.handle,/^hub-n8n:v1:/)
 assert.throws(()=>inspectWorkflow(source,index),/WORKFLOW_STALE/)
 assert.throws(()=>inspectWorkflow(source.replace('"schema":2','"schema":1,"schema":2')),/INVALID_WORKFLOW/)
 const {index:current}=inspectWorkflow(source)
 for(const field of ['handle','sha256','version','stepCount'])assert.throws(()=>inspectWorkflow(source,{...current,[field]:'changed'}),/WORKFLOW_STALE/)
 for(const patch of [{items:[]},{answers:{}},{resume:{}},{confirm:true},{status:'verified'},
  {title:'token=fixture'},{input:'C:/private/example'},{source:'https://example.org'},{trigger:'Bearer fixture'}])
  assert.throws(()=>buildWorkflow({...meta,...patch},steps),/INVALID_WORKFLOW/)
 for(const patch of [{command:'anything'},{ref:'bad'},{kind:'shell'},{after:['group']},{when:'check:no'}])
  assert.throws(()=>buildWorkflow(meta,[{...steps[0],...patch},...steps.slice(1)]),/INVALID_WORKFLOW/)
 const next=buildWorkflow({...meta,version:'1.0.1'},steps)
 assert.notEqual(next.index.handle,current.handle)
 assert.notEqual(next.index.sha256,current.sha256)
})

test('the shipped example runs both branches and stops on rejection using the offline package adapter',()=>{
 const dir=fileURLToPath(new URL('../turing-development/',root))
 const pluginId='turing-development',skillId='turing-automation'
 const {version}=JSON.parse(readFileSync(new URL('../turing-development/.codex-plugin/plugin.json',root),'utf8'))
 const item={pluginId,skillId,pluginVersion:version,agents:[],solutions:[]}
 let reads=0
 const access={enabled:()=>true,eligibility:k=>k==='workflows'?'permitted':'denied',
  workflowPackage:()=>({dir,pluginId,version,skills:checkedIndex(dir).skills.map(s=>s.skillId),hash:'a'.repeat(64)}),
  call(key){
   if(key==='routing_candidates')return {items:[item],sources:[],workflowScopes:[{pluginId,version,status:'ready',items:[skillId]}]}
   assert.equal(key,'motion_pack')
   reads++
   return {status:'ready',installedVersion:version,items:[skillId],conflicts:[],overlays:[]}
  }}
 function follow(branch,review){
  const flow=inspectWorkflow(source).flow
  const items=Array(2).fill({title:'Sample',url:'https://example.org/story'})
  const request={flow,items,answers:{},action:'run'}
  const run=()=>nativeWorkflow(access,{projectId:'fixture',root:'fixture',query:'运行 RSS 去重',request})
  let report=run()
  const reply=(id,answer)=>{
   assert.ok(report.result.resume.waiting.includes(id))
   request.resume=report.result.resume
   request.answers[id]=answer
   report=run()
  }
  reply('check',branch)
  if(branch==='no')reply('missing','done')
  reply('review',review)
  return report
 }
 const missing=follow('no','approve')
 assert.equal(missing.status,'completed')
 assert.equal(missing.result.steps[1].status,'skipped')
 assert.equal(missing.result.executed,false)
 assert.equal(reads,0)
 const ready=follow('yes','approve')
 assert.equal(ready.result.steps[1].result.duplicateCount,1)
 assert.equal(ready.result.steps[1].result.reviewCount,1)
 assert.equal(ready.result.steps[2].status,'skipped')
 assert.equal(ready.result.steps[4].status,'completed')
 const rejected=follow('yes','reject')
 assert.equal(rejected.status,'failed')
 assert.equal(rejected.result.steps[3].reason,'REJECTED')
 assert.equal(rejected.result.steps[4].status,'blocked')
})
