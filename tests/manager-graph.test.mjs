import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const source=readFileSync(new URL('../plugins/turing-manager/graph.js',import.meta.url),'utf8')
const api=source+'\n;({view:managerGraphView,layout:managerGraphLayout,profile:managerGalaxyProfile,color:managerStarColor})'
const {view,layout,profile,color}=runInNewContext(api)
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
 assert.equal(ids(view(data,{center:'a',hops:2,relation:'包含组件'})),'bc')
 assert.equal(ids(view(data,{center:'a',hops:2,relation:'登记引用'})),'')
 assert.equal(ids(view(data,{center:'a',hops:1,relation:'包含组件'})),'')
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

test('project galaxies follow bounded directed ownership and keep shared stars unique',()=>{
 const nodes=Object.entries({
  p:'project',q:'project',isolated:'project',pack:'plugin',other:'plugin',loose:'plugin',
  shared:'skill',local:'skill',extra:'tool',unowned:'skill',note:'agent',rule:'mcp',pin:'plugin'
 }).map(([id,kind])=>({id,kind,label:'Same label'}))
 const edges=[
  ['p','pack','整包分配'],['q','pack','单项分配'],['pack','shared','包含组件'],
  ['p','note','已保存的索引'],['p','extra','登记引用'],['q','extra','登记引用'],
  ['q','other','整包分配'],['other','local','包含组件'],['loose','unowned','包含组件'],
  ['p','pin','版本要求'],['p','rule','排除操作']
 ].map(([from,to,label])=>({from,to,label}))
 const graph=view({nodes,edges})
 layout(graph)
 const points=new Map(graph.points.map(n=>[n.id,n]))
 const owners=id=>Array.from(points.get(id).owners,o=>o.id).sort()
 assert.equal(points.size,nodes.length)
 assert.equal(graph.points.length,nodes.length)
 for(const id of ['p','q','isolated'])assert.equal(points.get(id).system.root.id,id)
 assert.notDeepEqual(['x','y','z'].map(k=>points.get('p')[k]),['x','y','z'].map(k=>points.get('q')[k]))
 for(const id of ['pack','shared','extra'])assert.deepEqual(owners(id),['p','q'])
 assert.deepEqual(owners('note'),['p'])
 assert.deepEqual(owners('local'),['q'])
 for(const id of ['loose','unowned','pin','rule'])assert.deepEqual(owners(id),[])
 assert.equal(points.get('unowned').system.root.id,'loose')
 const focus=view({nodes,edges},{center:'p',hops:2})
 assert.deepEqual(Array.from(focus.points,n=>n.id).sort(),['extra','note','p','pack','shared'])
 assert.deepEqual(Array.from(focus.lines,l=>l.label).sort(),['整包分配','包含组件','已保存的索引','登记引用'].sort())
 assert.ok(!focus.lines.some(l=>l.a.id==='p'&&l.b.id==='shared'))
})

test('galaxy size follows distinct assigned resources, including shared components once for each owner',()=>{
 const nodes=Object.entries({zero:'project',one:'project',two:'project',twin:'project',many:'project',
  agent:'agent',pack:'plugin',component:'skill',extra:'tool',pin:'plugin'}).map(([id,kind])=>({id,kind,label:id}))
 const edges=[
  ['one','agent','登记引用'],['one','agent','单项分配'],['zero','pin','版本要求'],
  ['two','pack','整包分配'],['two','pack','单项分配'],['two','component','已保存的索引'],
  ['twin','pack','整包分配'],['pack','component','包含组件'],['pack','component','包含组件'],
  ['many','agent','登记引用'],['many','pack','整包分配'],['many','extra','单项分配']
 ].map(([from,to,label])=>({from,to,label}))
 const graph=view({nodes,edges})
 layout(graph)
 const groups=Object.fromEntries(graph.points.filter(n=>n.kind==='project').map(n=>[n.id,n.system]))
 const {zero,one,two,twin,many}=groups
 assert.deepEqual([zero,one,two,twin,many].map(g=>g.weight),[0,1,2,2,4])
 assert.ok(zero.r>0&&zero.r<one.r&&one.r<two.r&&two.r<many.r)
 assert.equal(two.r,twin.r)
 assert.deepEqual(Array.from(view({nodes,edges},{center:'twin',hops:2}).points,n=>n.id).sort(),['component','pack','twin'])
})

test('40 deterministic galaxy profiles preserve sizing across families, reloads and filtered views',()=>{
 const ids=Array.from({length:40},(_,i)=>String(i+1))
 const projects=ids.map(id=>({kind:'project',label:'Example',id}))
 const nodes=[...projects,{kind:'plugin',label:'Shared',id:'shared'}]
 const edges=ids.map(from=>({from,to:'shared',label:'整包分配'}))
 const graph=view({nodes,edges})
 layout(graph)
 const reload=runInNewContext(api)
 const styles=new Set(),radii=new Set()
 for(const n of graph.points.filter(n=>n.kind==='project')){
  const {family,variant}=n.system.profile
  styles.add(family+'-'+variant)
  assert.ok(Number.isInteger(family)&&family>=0&&family<8)
  assert.ok(Number.isInteger(variant)&&variant>=0&&variant<5)
  assert.equal(n.system.weight,1)
  radii.add(n.system.r)
  const expected=JSON.stringify(n.system.profile)
  assert.equal(JSON.stringify(profile(n.id)),expected)
  assert.equal(JSON.stringify(reload.profile(n.id)),expected)
  for(const options of [{center:n.id,hops:2},{kind:'project'},{query:'Example'}]){
   const filtered=view({nodes,edges},options)
   layout(filtered)
   const current=filtered.points.find(p=>p.id===n.id)
   assert.equal(JSON.stringify(current.system.profile),expected)
  }
 }
 assert.equal(radii.size,1)
 assert.equal(styles.size,40)
 const keys=Array.from({length:1024},(_,i)=>i.toString(16).padStart(24,'0'))
 const samples=keys.map(id=>profile(id))
 assert.equal(new Set(samples.map(p=>p.family+'-'+p.variant)).size,40)
 assert.equal(new Set(samples.map(p=>JSON.stringify(p))).size,keys.length)
})

test('each resource type shares its deterministic color across every galaxy',()=>{
 const kinds=['project','plugin','skill','agent','tool','mcp','hook','asset','script','template','data']
 const palette=kinds.map(k=>color(k))
 assert.equal(new Set(palette).size,kinds.length)
 for(const value of palette)assert.match(value,/^#[0-9a-f]{6}$/i)
})
