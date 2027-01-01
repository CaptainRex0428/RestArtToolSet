import test from 'node:test'
import assert from 'node:assert/strict'
import {toolCandidates} from '../plugins/turing-mcp/tool-routing.mjs'
import {tools} from '../plugins/turing-catalog/tool-recipes.mjs'

const scope={root:'fixture',projectId:'example',query:'检查模型法线'}
const task={pluginId:'turing-three-d',pluginVersion:'0.2.1',skillId:'three-d-model-review'}
const record={id:'normal-test',name:'Normal Test',kind:'tool',source:'https://example.org/normal',
  purpose:'校对网格法线',version:'2.0',features:['几何分析']}
const registered={record,state:'associated',bindings:[{pluginId:task.pluginId,required:true}]}
const observed={...record,required:true,projectLinked:true,state:'managed',action:'reuse'}
function run({items=[registered],config={},deny=false,query=scope.query,other=false,extra=[],grants=true,tasks=[task],itemsAllowed=tasks}={}){
  const calls=[]
  const result=toolCandidates({call(key,params){
    assert.equal(params.projectId,scope.projectId)
    assert.equal(params.root,scope.root)
    calls.push(key)
    if(key==='tools'){
      if(deny)throw Error('GRANT_REQUIRED')
      return {projectId:other?'other':scope.projectId,revision:1,builtins:tools,items,next:null}
    }
    assert.equal(key,'tools_install_preview')
    if(!grants)throw Error('GRANT_REQUIRED')
    assert.equal(params.pluginId,task.pluginId)
    return {projectId:scope.projectId,status:'preview',version:task.pluginVersion,pluginId:task.pluginId,
      pluginAction:'reuse',canApply:true,features:{active:[task.skillId]},tools:[{...observed,...config},...extra]}
  }},{...scope,query},tasks,itemsAllowed)
  assert.ok(calls.every(k=>['tools','tools_install_preview'].includes(k)))
  return query===scope.query?result.filter(v=>v.id===record.id):result
}
test('dynamic catalog association needs a matching verified tree, exact project link and required dependencies',()=>{
  const [hit]=run()
  assert.equal(hit.status,'ready')
  assert.equal(hit.source,record.source)
  assert.equal(hit.purpose,record.purpose)
  assert.equal(hit.association,'package')
  assert.equal(hit.skillId,undefined)
  assert.equal(run({config:{state:'missing',action:'download'}})[0].status,'missing')
  for(const config of [{projectLinked:false},{state:'conflict'},{version:'1'},{source:'foreign'},{action:'compare'}]){
    assert.equal(run({config})[0].status,'unknown')
  }
  const missing=run({extra:[{id:'dependency',state:'missing',required:true}]})[0]
  assert.equal(missing.status,'unknown')
  assert.deepEqual(missing.missingDependencies,['dependency'])
})
test('catalog metadata alone cannot confer access, install or verify',()=>{
  assert.deepEqual(run({deny:true}),[])
  assert.deepEqual(run({other:true}),[])
  assert.deepEqual(run({tasks:[],query:'unrelated'}),[])
  assert.equal(run({grants:false})[0].status,'unknown')
  const builtin=run({items:[],tasks:[],query:'检查 ffmpeg'}).find(x=>x.id==='ffmpeg')
  assert.equal(builtin.registration,'builtin')
  assert.equal(builtin.status,'unknown')
  assert.ok(!Object.hasOwn(builtin,'download'))
})

test('a named tool checks its installed state without inventing a skill assignment',()=>{
  const itemsAllowed=[task,{...task,skillId:'material',description:'Use Normal Test for validation.'}]
  const [named]=run({tasks:[],itemsAllowed,query:'Normal Test'})
  assert.equal(named.status,'ready')
  assert.equal(named.skillId,'material')
  assert.equal(named.association,'skill')
  const [shared]=run({tasks:[],itemsAllowed:[task],query:'Normal Test'})
  assert.equal(shared.association,'package')
  assert.equal(shared.skillId,undefined)
})

test('registered operations are bound to each fixed server entry, content and unique name',async()=>{
  const fs=await import('node:fs'),path=await import('node:path')
  const {fileURLToPath}=await import('node:url')
  const {hosts,serverIndex}=await import('../plugins/turing-sync/registry-metadata.mjs')
  const seen=new Set()
  for(const id of hosts){
    const dir=fileURLToPath(new URL('../plugins/'+id+'/',import.meta.url))
    const index=JSON.parse(fs.readFileSync(path.join(dir,'skill-index.json')))
    const ops=index.mcp.operations
    assert.deepEqual(serverIndex(dir,id,ops),index.mcp)
    assert.throws(()=>serverIndex(dir,id,[...ops,ops[0]]))
    assert.notEqual(serverIndex(dir,id,[{...ops[0],purpose:'Changed'},...ops.slice(1)]).fingerprint,index.mcp.fingerprint)
    for(const op of ops){
      assert.equal(seen.has(op.id),false)
      seen.add(op.id)
      assert.deepEqual(Object.keys(op),['id','purpose','fingerprint'])
    }
  }
  assert.ok(seen.has('turing_agent_resolve')&&seen.has('turing_plugin_publish')&&seen.has('sync_skill_find'))
})

test('workflow references never suggest an engine installation',()=>{
 assert(!run({items:[],tasks:[],query:'n8n 工作流参考'}).some(r=>r.id==='zie619-n8n-workflows'))
})
