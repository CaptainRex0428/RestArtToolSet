import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const source=readFileSync(new URL('../plugins/turing-manager/graph.js',import.meta.url),'utf8')
const {view,layout}=runInNewContext(source+'\n;({view:managerGraphView,layout:managerGraphLayout})')
const data={
 nodes:[
  {id:'a',kind:'project',label:'Example'},
  {id:'b',kind:'plugin',source:'Source B',label:'Demo'},
  {id:'c',kind:'skill',detail:'Details',label:'Demo'},
  {id:'d',kind:'agent',label:'<sample>'},
  {id:'e',kind:'project',label:'Solo',identifier:'test-id'}
 ],
 edges:[
  {from:'a',to:'b',label:'整包分配'},
  {from:'a',to:'b',label:'版本要求'},
  {from:'b',to:'c',label:'包含组件'},
  {from:'d',to:'c',label:'登记引用'},
  {from:'e',to:'missing',label:'登记引用'}
 ]
}
const ids=v=>Array.from(v.points,n=>n.id).sort().join('')

test('graph preserves parallel records, endpoints and directions without changing the snapshot',()=>{
 const snapshot=JSON.stringify(data)
 const graph=view(data)
 assert.equal(ids(graph),'abcde')
 assert.equal(graph.lines.length,4)
 const node=graph.points.find(n=>n.id==='b')
 assert.deepEqual(Array.from(node.links,l=>[l.node.id,l.out,l.label]),[
  ['a',false,'整包分配'],['a',false,'版本要求'],['c',true,'包含组件']
 ])
 layout(graph)
 assert.equal(JSON.stringify(data),snapshot)
})

test('focus can cross incoming and outgoing edges, and never connects an isolated point',()=>{
 assert.equal(ids(view(data,{center:'a'})),'ab')
 assert.equal(ids(view(data,{center:'a',hops:2})),'abc')
 assert.equal(ids(view(data,{center:'b',hops:2})),'abcd')
 assert.equal(ids(view(data,{center:'e',hops:2})),'e')
 assert.equal(ids(view(data,{center:'b',hops:2,relation:'版本要求'})),'ab')
 assert.equal(view(data,{relation:'整包分配'}).lines.length,1)
})

test('search inspects literal local fields and category filters preserve only induced edges',()=>{
 assert.equal(ids(view(data,{query:' demo '})),'bc')
 assert.equal(ids(view(data,{query:'<sample>'})),'d')
 assert.equal(ids(view(data,{query:'source b'})),'b')
 assert.equal(ids(view(data,{query:'details'})),'c')
 assert.equal(ids(view(data,{query:'TEST-id'})),'e')
 assert.equal(ids(view(data,{query:'demo',kind:'skill'})),'c')
 assert.equal(ids(view(data,{query:'unmatched'})),'')
 assert.equal(view(data,{kind:'project'}).lines.length,0)
})

test('3D layout is finite and deterministic from empty through full capacity',()=>{
 for(const count of [0,1,2,4,2400]){
  const nodes=Array.from({length:count},(_,i)=>({id:String(i),kind:'skill',label:'Example '+i}))
  const edges=count===2400?Array.from({length:6400},(_,i)=>({from:'0',to:String(i%2399+1),label:'包含组件'})):[]
  const graph=view({nodes,edges})
  layout(graph)
  const xyz=()=>Array.from(graph.points,n=>[n.x,n.y,n.z])
  const before=xyz()
  assert.equal(before.length,count)
  assert.ok(before.flat().every(Number.isFinite))
  if(count>2)assert.ok(new Set(before.map(p=>p[2])).size>2)
  layout(graph)
  assert.deepEqual(xyz(),before)
 }
})
