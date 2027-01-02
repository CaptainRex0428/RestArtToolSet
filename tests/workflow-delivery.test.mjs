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

test('guides only describe explicit choices and distinguish joins from approval gates',()=>{
 const {guide}=buildWorkflow(meta,steps)
 const rows=guide.split('\n\n').slice(1)
 assert.equal(rows.length,5)
 assert.equal(rows[0].split('\n')[1],'从这里开始。')
 assert.equal(rows[1].split('\n')[1],'接在 check 之后，当 check 选择“是”时进入。')
 assert.equal(rows[2].split('\n')[1],'接在 check 之后，当 check 选择“否”时进入。')
 assert.match(rows[3],/汇合 group、missing。等待各前置步骤完成或跳过。如果全部跳过，本步也跳过。/)
 assert.match(rows[3],/复核通过后才能继续。拒绝后，依赖本步的步骤不会执行。/)
 assert.equal(rows[4].split('\n')[1],'接在 review 之后。')
 assert.equal(guide.match(/选择“/g)?.length,2)
 const plain=steps.map(step=>({...step,kind:'step',ref:'',when:''}))
 for(const schema of [1,2]){
  const table=schema===1?plain.map(({kind,ref,when,...s})=>s):plain
  const text=buildWorkflow({...meta,schema},table).guide
  assert.doesNotMatch(text,/选择“|当  |审批通过后|复核通过后/)
  assert.match(text,/从这里开始。/)
  assert.match(text,/接在 check 之后。/)
  assert.match(text,/接在 review 之后。/)
 }
 const gate=steps.map(step=>step.kind==='review'?{...step,kind:'approval'}:step)
 assert.match(buildWorkflow(meta,gate).guide,/审批通过后才能继续。拒绝后，依赖本步的步骤不会执行。/)
})

test('a conditional join keeps its actual source separate from the skip rule',()=>{
 const rows=structuredClone(steps)
 rows[3].after.push('check')
 rows[3].when='check:yes'
 const text=buildWorkflow(meta,rows).guide
 assert.match(text,/本步也跳过。当 check 选择“是”时进入。/)
})
