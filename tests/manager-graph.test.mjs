import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {runInNewContext} from 'node:vm'

const source=readFileSync(new URL('../plugins/turing-manager/graph.js',import.meta.url),'utf8')
const api=source+'\n;({view:managerGraphView,layout:managerGraphLayout,profile:managerGalaxyProfile,color:managerStarColor,fade:managerFadeWeights,bend:managerEdgeOffset,arcs:managerPrepareArcs,stats:managerProjectStats})'
const {view,layout,profile,color,fade,bend,arcs,stats}=runInNewContext(api)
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

const projectId=i=>createHash('sha256').update('managed:sample-'+i).digest('hex').slice(0,24)

test('all 40 styles are reachable through five bounded tiers with stable per-project variation',()=>{
 const reload=runInNewContext(api)
 const all=new Map()
 for(const [tier,counts] of [[0],[1,2,3],[4,6,8],[9,12,19],[20,21,2400]].entries()){
  const variants=new Set()
  for(let i=0;i<160;i++){
   const id=projectId(i),expected=profile(id,counts[0])
   assert.equal(expected.tier,tier)
   assert.ok(Number.isInteger(expected.variant)&&expected.variant>=0&&expected.variant<8)
   assert.equal(expected.number,8*tier+expected.variant+1)
   assert.ok(expected.name&&expected.range)
   variants.add(expected.variant)
   all.set(expected.number,expected.name)
   for(const count of counts)assert.equal(JSON.stringify(reload.profile(id,count)),JSON.stringify(expected))
  }
  assert.equal(variants.size,8)
 }
 assert.equal(all.size,40)
 assert.equal(new Set(all.values()).size,40)
 const guide=readFileSync(new URL('../README.md',import.meta.url),'utf8')
 for(let start=1;start<41;start+=8){
  const sequence=Array.from({length:8},(_,i)=>all.get(start+i)).join('、')
  assert.ok(guide.includes(sequence),sequence)
 }
})

test('project styles and totals survive query, focus, relation and type filters, ordering and repeated layout',()=>{
 const id=projectId(72)
 const nodes=[{kind:'project',id,label:'Focus'},{kind:'project',id:'other',label:'Another'},
  {kind:'plugin',id:'pack',label:'Plugin'},...Array.from({length:9},(_,i)=>({id:'s'+i,kind:'skill',label:'Example'}))]
 const edges=[{from:id,to:'pack',label:'整包分配'},{from:id,to:'pack',label:'单项分配'},
  ...nodes.slice(3).map(({id:to})=>({from:'pack',to,label:'包含组件'})),
  ...nodes.slice(3,6).map(({id:to})=>({from:id,to,label:'已保存的索引'})),
  {from:'other',to:'pack',label:'单项分配'},{from:id,to:'s8',label:'排除操作'}]
 const data={nodes,edges}
 const expected=JSON.stringify(profile(id,4))
 for(const filter of [{},{kind:'project'},{query:'Focus'},{relation:'整包分配'},{center:id},{center:id,hops:2}]){
  const graph=view(data,filter)
  for(let i=0;i<2;i++){
   layout(graph)
   const current=graph.points.find(n=>n.id===id)
   assert.equal(current.system.directCount,4)
   assert.equal(current.system.weight,10)
   assert.equal(JSON.stringify(current.system.profile),expected)
  }
  nodes.reverse()
  edges.reverse()
 }
 assert.equal(stats(data).get('other').directCount,1)
 assert.equal(stats(data).get('other').weight,10)
})

test('direct assignments choose complexity while distinct component totals alone determine size',()=>{
 const nodes=[{kind:'project',id:'one'},{kind:'project',id:'many'},{kind:'plugin',id:'pack'},
  ...Array.from({length:19},(_,i)=>({id:'skill'+i,kind:'skill'}))]
 const edges=[{from:'one',to:'pack',label:'整包分配'},{from:'one',to:'pack',label:'整包分配'},
  {from:'many',to:'pack',label:'单项分配'},...nodes.slice(3).flatMap(n=>[
   {from:'pack',to:n.id,label:'包含组件'},{from:'many',to:n.id,label:'登记引用'}]),
  {from:'one',to:'missing',label:'单项分配'},{from:'one',to:'many',label:'登记引用'},
  {from:'one',to:'skill0',label:'版本要求'},{from:'one',to:'skill1',label:'排除操作'}]
 const graph=view({nodes,edges})
 layout(graph)
 const one=graph.points.find(n=>n.id==='one').system
 const many=graph.points.find(n=>n.id==='many').system
 assert.deepEqual([one.directCount,one.weight,one.profile.tier],[1,20,1])
 assert.deepEqual([many.directCount,many.weight,many.profile.tier],[20,20,4])
 assert.equal(one.r,many.r)
 assert.equal(graph.points.length,nodes.length)
})

test('each resource type shares its deterministic color across every galaxy',()=>{
 const kinds=['project','plugin','skill','agent','tool','mcp','hook','asset','script','template','data']
 const palette=kinds.map(k=>color(k))
 assert.equal(new Set(palette).size,kinds.length)
 for(const value of palette)assert.match(value,/^#[0-9a-f]{6}$/i)
})

test('a selection interrupted by another click or Escape fades from its current weights',()=>{
 const [a,b,c]=data.nodes
 const pairs=map=>Array.from(map,([node,value])=>[node,value])
 const initial=new Map([[a,1]])
 const partial=fade(initial,b,.5)
 assert.deepEqual(pairs(partial),[[a,.5],[b,.5]])
 assert.deepEqual(pairs(initial),[[a,1]])
 assert.deepEqual(pairs(fade(partial,c,0)),pairs(partial))
 assert.deepEqual(pairs(fade(partial,c,.5)),[[a,.25],[b,.25],[c,.5]])
 assert.deepEqual(pairs(fade(partial,a,.5)),[[a,.75],[b,.25]])
 const exit=fade(partial,null,.5)
 assert.deepEqual(pairs(exit),[[a,.25],[b,.25]])
 assert.deepEqual(pairs(fade(exit,null,1)),[])
 assert.deepEqual(pairs(fade(exit,b,1)),[[b,1]])
 assert.deepEqual(pairs(fade(new Map(),a,0)),[])
 let last=0
 for(let i=0;i<=120;i++){
  const weights=fade(initial,b,i/120)
  const next=weights.get(b)||0
  assert.ok(next>=last&&next-last<.013)
  assert.ok([...weights.values()].reduce((sum,n)=>sum+n,0)<=1.000001)
  last=next
 }
})

test('arc bends ignore screen coordinates, stay perpendicular and keep parallel records separate',()=>{
 const graph=view(data)
 layout(graph)
 arcs(graph.lines)
 const [first,second,third]=graph.lines
 assert.notDeepEqual(first.bend,second.bend)
 const {a,b,label}=third
 const before=bend(a,b,label)
 assert.deepEqual(before,bend(b,a,label))
 assert.ok(Math.hypot(...before)>0)
 assert.ok(Math.abs(before[0]*(a.x-b.x)+before[1]*(a.y-b.y)+before[2]*(a.z-b.z))<1e-10)
 for(let i=0;i<=360;i++){
  const angle=i*Math.PI/180
  for(const n of graph.points){
   n.px=n.x*Math.cos(angle)+n.z*Math.sin(angle)
   n.py=n.y
   n.depth=n.z*Math.cos(angle)-n.x*Math.sin(angle)
  }
  assert.deepEqual(bend(a,b,label),before)
 }
 assert.ok(bend(a,{...a,id:'overlap'},label).every(Number.isFinite))
})

test('hover previews links while the sky moves, then restores hairlines without changing the inspector',()=>{
 const noop=()=>{}
 let overlay,stage,points,pose,frame,now=100,curves=0,lines=0
 const selected=[]
 const ctx=new Proxy({
  measureText:()=>({width:40}),
  createRadialGradient:()=>({addColorStop:noop}),
  quadraticCurveTo(){curves++},
  lineTo(){lines++}
 },{get:(o,k)=>o[k]??noop})
 const events={addEventListener:noop,removeEventListener:noop}
 const element=()=>({
  ...events,dataset:{},classList:{add:noop,toggle:noop,remove:noop},
  clientWidth:1200,clientHeight:850,
  getBoundingClientRect:()=>({x:180,y:200,left:180,top:200,right:880,bottom:670,width:700,height:470}),
  getContext:()=>ctx,setAttribute:noop,setPointerCapture:noop,remove:noop,
  append(el){
   if(el.className==='mg-stage')stage=el
   if(el.className==='mg-overlay')overlay=el
  }
 })
 const graph=runInNewContext(source+'\n;managerSky=sky;managerGraph',{
  window:{...events,matchMedia:()=>({...events,matches:false})},
  document:{...events,createElement:element,querySelectorAll:()=>[]},
  performance:{now:()=>now},clearTimeout:noop,setTimeout:noop,
  requestAnimationFrame:cb=>{frame=cb;return 1},cancelAnimationFrame:noop,
  sky:()=>({update(p,projection){points=p;pose=projection},dispose:noop})
 })
 const dispose=graph({host:element(),data,onSelect:id=>selected.push(id),onView:noop})
 function paint(){
  curves=lines=0
  now+=400
  frame(now)
 }
 paint()
 assert.equal(curves,4)
 assert.deepEqual([pose.x,pose.y],[530,435])
 const clock=pose.clock
 const star=points.find(n=>n.id==='a')
 const mouse=()=>({clientX:star.px,clientY:star.py,pointerType:'mouse',pointerId:1,button:0})
 overlay.onpointermove(mouse())
 paint()
 assert.ok(pose.clock>clock)
 assert.deepEqual(selected,[''])
 assert.equal(stage.dataset.lines,'2')
 assert.equal(curves,2)
 assert.ok(lines>20)
 overlay.onpointerdown(mouse())
 overlay.onpointerup(mouse())
 overlay.onpointerleave()
 paint()
 assert.equal(stage.dataset.selected,'true')
 assert.equal(stage.dataset.lines,'0')
 assert.equal(curves,4)
 assert.deepEqual(selected,['','a'])
 dispose()
})


test('project focus traverses one through ten levels without cycling, duplicating or crossing projects',()=>{
 const nodes=[{id:'p',kind:'project'},{id:'q',kind:'project'},{id:'other',kind:'agent',sourceProject:'q'},
  ...Array.from({length:11},(_,i)=>({id:String(i+1),kind:'skill',sourceProject:i?'p':undefined}))]
 const edges=Array.from({length:11},(_,i)=>({from:i?String(i):'p',to:String(i+1),label:i?'依赖':'项目引用'}))
 edges.push({...edges[0]},{from:'p',to:'1',label:'项目发现'},{from:'2',to:'1',label:'依赖'},
  {from:'q',to:'1',label:'项目引用'},{from:'other',to:'1',label:'项目引用'})
 const graph={nodes,edges}
 assert.equal(view(graph,{center:'p',hops:0}).lines.length,2)
 for(let hops=1;hops<=11;hops++){
  const focused=view(graph,{center:'p',hops})
  const depth=Math.min(hops,10)
  assert.equal(focused.points.length,depth+1)
  assert.ok(focused.points.some(n=>n.id===String(depth)))
  assert(!focused.points.some(n=>n.id==='q'||n.id==='other'))
 }
 assert(!view(graph,{center:'2',hops:10}).points.some(n=>n.id==='q'||n.id==='other'))
 assert.equal(stats(graph).get('p').directCount,1)
})

test('resource groups use stable projects, current scope, direct evidence and a separate layer for components',()=>{
 const workbench=readFileSync(new URL('../plugins/turing-manager/workbench.js',import.meta.url),'utf8')
 const {groups,scope}=runInNewContext(source+'\n'+workbench+'\n;({groups:managerResourceGroups,scope:managerLocalScope})')
 const nodes=[
  {id:'p',kind:'project',label:'Twin',identifier:'west',sharedRoots:1},
  {id:'q',kind:'project',label:'Twin',identifier:'east',sharedRoots:1,discovery:'denied'},
  {id:'s',kind:'skill',displayName:'Draft',shortDescription:'Typography',sourceProject:'p'},
  {id:'x',kind:'plugin',market:'restart-toolset'},{id:'y',kind:'skill'},
  {id:'m',kind:'mcp'}
 ]
 const edges=[
  ['p','s','项目发现'],['p','s','项目引用'],['p','x','整包分配'],['x','y','包含组件'],
  ['q','m','配置停用']
 ].map(([from,to,label])=>({from,to,label}))
 const graph=view({nodes,edges})
 const global=scope({nodes,edges},false)
 assert.deepEqual(global.nodes.map(n=>n.id),nodes.map(n=>n.id))
 assert.equal(global.edges.length,edges.length)
 assert.equal(global.nodes.filter(n=>n.kind==='project').length,2)
 assert.equal(groups(graph,1).length,2)
 assert.equal(groups(graph,1,'east')[0].resources[0].status,'配置停用')
 assert.equal(groups(graph,1,'typography')[0].resources[0].status,'项目发现 · 项目引用')
 assert.equal(groups(graph,1,'Draft').length,1)
 assert.equal(groups(graph,1,'west','skill')[0].resources.length,1)
 assert.equal(groups(graph,2,'west','skill')[0].resources.length,2)
 assert.equal(groups(graph,2,'east','skill')[0].resources.length,0)
 const market=groups(view(scope({nodes,edges},true)),2)
 assert.equal(market.length,1)
 assert.deepEqual(Array.from(market[0].resources,x=>x.node.id),['x','y'])
})

test('plugin focus follows declared containment, never a shared project or the label of another skill',()=>{
 const universe={view:'plugins',nodes:['plugin','direction','skill','reference','tool','project','plugin','skill'].map((kind,i)=>({kind,id:String(i),label:'3D'})),
  edges:[[0,1,'包含方向'],[1,2,'方向技能'],[0,2,'包含组件'],[2,3,'技能参考'],[0,4,'声明工具'],[5,0,'整包分配'],[5,6,'整包分配'],[6,7,'包含组件'],[2,7,'技能引用']].map(([a,b,label])=>({from:String(a),to:String(b),label}))}
 const scene=view(universe,{center:'0',hops:5})
 layout(scene)
 assert.equal(scene.points.length,6)
 assert.ok(scene.points.every(p=>p.system.root.id==='0'&&[p.x,p.y,p.z].every(Number.isFinite)))
 assert.equal(scene.lines.length,6)
 const all=view(universe)
 layout(all)
 assert.equal(all.points.find(p=>p.id==='7').system.root.id,'6')
 assert.equal(all.points.find(p=>p.id==='5').owners.size,2)
})

test('knowledge renders package documents without a mirror and retains their source and original skill ID',()=>{
 const workbench=readFileSync(new URL('../plugins/turing-manager/workbench.js',import.meta.url),'utf8')
 const {name,level}=runInNewContext(source+'\n'+workbench+'\n;({name:managerDisplayName,level:managerDetailLevel})')
 const skill={kind:'skill',id:'a',identifier:'three-d-model-review',source:'turing-three-d@restart-toolset · 0.2.0',label:'original'}
 skill.displayName=name(skill)
 assert.equal(skill.displayName,'模型检查')
 assert.equal(name({...skill,source:'elsewhere',displayName:undefined}),undefined)
 assert.equal(name({kind:'direction',identifier:'unreal'}),'TuringTA 技术美术')
 const universe={view:'knowledge',nodes:[skill,{kind:'reference',id:'b',label:'GLB'}],edges:[{from:'a',to:'b',label:'技能参考'}]}
 const scene=view(universe)
 layout(scene)
 assert.ok(scene.points.every(p=>p.system.root.id==='b'))
 assert.equal(view(universe,{query:'模型检查'}).points.length,1)
 assert.equal(view(universe,{query:skill.identifier}).points.length,1)
 assert.deepEqual([level(.6),level(1),level(1,true),level(2)],[0,1,2,3])
 assert.equal(scene.lines[0].a.id,'a')
})

test('knowledge market scope excludes unrelated Hub records even for the same project',()=>{
 const workbench=readFileSync(new URL('../plugins/turing-manager/workbench.js',import.meta.url),'utf8')
 const subset=runInNewContext(source+'\n'+workbench+'\n;managerKnowledgeScope')
 const nodes=['plugin','skill','reference','project','knowledge','knowledge'].map((kind,id)=>({kind,id,market:'restart-toolset'}))
 const edges=[[0,1,'包含组件'],[1,2,'技能参考'],[3,4,'知识关联'],[3,5,'知识关联'],[4,1,'能力关联'],[4,5,'知识引用']].map(([from,to,label])=>({from,to,label}))
 const filtered=subset({nodes,edges})
 assert.deepEqual(filtered.nodes.map(n=>n.id),[0,1,2,3,4])
 assert.equal(filtered.edges.length,4)
})
