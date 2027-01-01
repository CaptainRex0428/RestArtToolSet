import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
import {buildIndex} from '../plugins/turing-sync/skill-index.mjs'
import {portable} from '../plugins/turing-export/portable.mjs'

const base=new URL('../plugins/turing-development/',import.meta.url)
const skillId='turing-automation',sample='references/rss-review.n8n.json'
const read=path=>fs.readFileSync(new URL('skills/'+skillId+'/'+path,base),'utf8').replaceAll('\r\n','\n')
const keys=(v,names)=>assert.deepEqual(Object.keys(v).sort(),names.split(' ').sort())
test('RSS example remains a portable automation reference, not a separately registered workflow',()=>{
 const {pluginId,skills}=buildIndex(fileURLToPath(base))
 const {files}=skills.find(s=>s.skillId===skillId)
 const skill={pluginId,skillId,files:files.map(({path})=>({path,body:read(path)}))}
 const output=portable({name:'rss-sample',skills:[skill]})
 assert.equal(output.files.get('skills/'+skillId+'/'+sample),read(sample))
 const doc=JSON.parse(fs.readFileSync(new URL('workflows/index.json',base)))
 assert.ok(doc.workflows.some(x=>x.id==='wf-rss-review'&&x.skillId===skillId))
 assert.ok(doc.workflows.every(x=>!x.id.includes('sample')))
})
test('static graph and fixture check only: manual → three literal objects → append → two pending rows',()=>{
 const raw=read(sample)
 assert.doesNotMatch(raw,/\{\{|credentials|\.parameters|webhook|javascript|functionCode|httpRequest|scheduleTrigger/i)
 const graph=JSON.parse(raw)
 keys(graph,'name nodes connections active settings')
 assert.equal(graph.active,false)
 assert.deepEqual(graph.settings,{executionOrder:'v1',saveManualExecutions:false,saveDataSuccessExecution:'none',
  saveDataErrorExecution:'none',saveExecutionProgress:false})
 const {nodes,connections}=graph
 assert.equal(nodes.length,6)
 assert.equal(new Set(nodes.map(n=>n.name)).size,6)
 assert.equal(new Set(nodes.map(n=>n.id)).size,6)
 for(const n of nodes){
  keys(n,'id name type typeVersion position parameters')
  assert.ok(n.position.length===2&&n.position.every(Number.isInteger))
 }
 assert.deepEqual(nodes.map(n=>[n.type,n.typeVersion]),
  [['manualTrigger',1],['set',3.4],['set',3.4],['set',3.4],['merge',3.2],['removeDuplicates',2]]
   .map(([type,version])=>['n8n-nodes-base.'+type,version]))
 const output=(i,index=0)=>({node:nodes[i].name,type:'main',index})
 assert.deepEqual(connections,{
  [nodes[0].name]:{main:[[output(1),output(2),output(3)]]},
  [nodes[1].name]:{main:[[output(4,0)]]},
  [nodes[2].name]:{main:[[output(4,1)]]},
  [nodes[3].name]:{main:[[output(4,2)]]},
  [nodes[4].name]:{main:[[output(5)]]}
 })
 assert.deepEqual(nodes[0].parameters,{})
 assert.deepEqual(nodes[4].parameters,{mode:'append',numberInputs:3})
 assert.deepEqual(nodes[5].parameters,{operation:'removeDuplicateInputItems',compare:'allFields',options:{}})
 const data=nodes.slice(1,4).map(({parameters:p})=>{
  keys(p,'mode jsonOutput options')
  assert.equal(p.mode,'raw')
  assert.deepEqual(p.options,{})
  assert.ok(p.jsonOutput.startsWith('{'))
  const row=JSON.parse(p.jsonOutput)
  keys(row,'title url summary published status')
  assert.ok(Object.values(row).every(v=>typeof v==='string'&&v.trim()&&!v.startsWith('=')))
  assert.match(row.url,/^https:\/\/[ab]\.example\.invalid\/[a-z]+$/)
  assert.equal(row.status,'pending-review')
  return row
 })
 assert.deepEqual(data[0],data[1])
 const distinct=data.filter((row,i)=>i===data.findIndex(x=>Object.keys(x).every(k=>x[k]===row[k])))
 assert.deepEqual(distinct.map(x=>x.title),['材质参数对照','角色动作检查'])
 assert.deepEqual(distinct.map(x=>new URL(x.url).hostname),['a.example.invalid','b.example.invalid'])
})
