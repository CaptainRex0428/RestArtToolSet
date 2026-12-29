'use strict'

const managerObserved=new Set(['读取入口','执行脚本','MCP 调用'])
const managerReferences=new Set(['项目引用','登记引用','技能依赖','引用母版','依赖','技能参考','技能引用','知识引用'])
function managerMatchRelation(label,relation){
 return !relation||label===relation||relation==='观测事件'&&managerObserved.has(label)||
  relation==='当前配置'&&!managerObserved.has(label)&&!['历史版本','已保存的索引','经验来源','项目能力','提炼自','提炼方法','项目覆盖','替代'].includes(label)
}
function managerEdgeStyle(edge,target){
 if(managerObserved.has(edge.label)){
  const count=(edge.records||[]).reduce((n,r)=>n+r.count,0)
  return {observed:true,ink:count>=10?'#ffc563':'#40eadf'}
 }
 if(managerReferences.has(edge.label)&&!target.unresolved)return {ink:'#629fff'}
 return {}
}
const managerMembership=new Set([...managerObserved,'授权可用','整包分配','单项分配','已保存的索引','登记引用','项目能力','项目发现','项目引用','配置启用','配置停用','项目配置','收录工具','知识关联'])
const managerHomePitch=.393

// Count against the full local snapshot. Multiple labels on the same target
// contribute once. Only the first hop chooses a shape; a package's contents
// contribute to its owner's area, never to the count of direct assignments.
function managerProjectStats({nodes,edges}){
 const kinds=new Map(nodes.map(n=>[n.id,n.kind]))
 const direct=new Map(),components=new Map(),stats=new Map()
 for(const n of nodes)if(n.kind==='project')direct.set(n.id,new Set())
 for(const {from,to,label} of edges){
  if(!kinds.has(to)||kinds.get(to)==='project')continue
  if(direct.has(from)&&managerMembership.has(label))direct.get(from).add(to)
  if(kinds.get(from)==='plugin'&&label==='包含组件'){
   if(!components.has(from))components.set(from,new Set())
   components.get(from).add(to)
  }
 }
 for(const [id,targets] of direct){
  const members=new Set(targets)
  for(const target of targets)for(const child of components.get(target)||[])members.add(child)
  stats.set(id,{directCount:targets.size,weight:members.size})
 }
 return stats
}

// A project is a boundary. A shared component does not expose its other
// projects, sibling components, or a different project's private records.
function managerDepth(n){return Math.max(1,Math.min(10,Math.trunc(Number(n))||1))}
function managerReach(root,hops){
 const levels=new Map([[root,0]])
 const limit=managerDepth(hops)
 const owner=root.kind==='project'?root.id:root.sourceProject
 for(const [point,level] of levels){
  if(level>=limit)break
  if(level&&point.kind==='project')continue
  for(const {node,label,out} of point.links){
   if(levels.has(node))continue
   if(owner&&(node.sourceProject&&node.sourceProject!==owner||node.kind==='project'&&node.id!==owner))continue
   if(root.core==='plugin'&&root.kind==='plugin'){
    if(node.kind==='plugin'||level&&!out&&node.kind!=='project')continue
    if(out&&!managerContains.has(label))continue
   }
   if(root.kind==='project'){
    if(point===root){
     if(!out||!managerMembership.has(label))continue
    }else if(label==='包含组件'&&!out)continue
    else if(!out&&node.sourceProject!==root.id)continue
   }
   levels.set(node,level+1)
  }
 }
 return levels
}

// Traverse in either direction for exploration. Keep the recorded direction and label for inspection.
function managerGraphView({nodes,edges,view='projects'},{query='',kind='',relation='',center='',hops=1}={}){
 const core=view==='plugins'?'plugin':view==='knowledge'?'knowledge':'project'
 const index=new Map(nodes.map(n=>[n.id,{...n,core,links:[]}]))
 let stats
 for(const n of index.values())if(n.kind==='project'&&(!Number.isInteger(n.directCount)||!Number.isInteger(n.weight))){
  stats??=managerProjectStats({nodes,edges})
  Object.assign(n,stats.get(n.id))
 }
 const links=[],seen=new Set()
 for(const edge of edges){
  const a=index.get(edge.from),b=index.get(edge.to)
  if(!a || !b) continue
  const key=JSON.stringify([a.id,b.id,edge.label])
  if(seen.has(key))continue
  seen.add(key)
  links.push({a,b,label:edge.label,...managerEdgeStyle(edge,b)})
  a.links.push({node:b,label:edge.label,out:true})
  if(a!==b)b.links.push({node:a,label:edge.label,out:false})
 }
 const root=index.get(center)
 const near=root&&managerReach(root,hops)
 const scoped=links.filter(({a,b,label})=>
  managerMatchRelation(label,relation)&&(!root||near.has(a)&&near.has(b)))
 const endpoints=new Set()
 if(relation)for(const {a,b} of scoped){endpoints.add(a);endpoints.add(b)}
 const term=query.trim().toLowerCase()
 const visible=new Set()
 for(const node of index.values()){
  if(root && !near.has(node)) continue
  if(relation && !endpoints.has(node)) continue
  if(kind && kind!==node.kind) continue
  if(term && ![node.label,node.displayName,node.shortDescription,node.identifier,node.source,node.detail,node.purpose].some(x=>x?.toLowerCase().includes(term))) continue
  visible.add(node)
 }
 const points=[...visible]
 for(const n of points)n.links=[]
 const lines=scoped.filter(({a,b,label})=>{
  if(!visible.has(a)||!visible.has(b))return false
  a.links.push({node:b,label,out:true})
  if(a!==b)b.links.push({node:a,label,out:false})
  return true
 })
 points.sort((a,b)=>Number(b===root)-Number(a===root)||b.links.length-a.links.length)
 return {points,lines,core}
}

// Rows select by direct membership. Each row mixes independent geometries.
// Columns: name, geometry, arms/lobes/clumps, winding, radial exponent,
// thickness, nuclear fraction, shape scale, scatter, inclination cosine,
// extinction and colour. All particles are optical, never business records.
const managerGalaxyPresets=[
 [
  ['球状星团','globular',0,0,1.57,.93,.035,.82,.046,.9,.06,1],
  ['疏散星团','open',7,0,.82,.31,.035,.74,.23,.81,.14,2],
  ['椭圆星晕','ellipse',0,0,1.12,.38,.054,.61,.071,.89,.08,4],
  ['薄透镜','lens',0,0,.93,.061,.16,.21,.035,.15,.51,1],
  ['双极星云','bipolar',2,0,.92,.083,.042,.36,.088,.87,.31,0],
  ['气泡星云','shell',1,0,.94,.89,.061,.74,.062,.71,.2,2],
  ['稀疏星环','ring',1,0,.73,.064,.082,.65,.14,.75,.25,3],
  ['碎云星协','irregular',5,0,.96,.24,.057,.84,.146,.85,.13,4]
 ],[
  ['致密星团','globular',0,0,2.22,.86,.051,.94,.024,.73,.14,4],
  ['串珠星协','open',9,0,.89,.14,.051,.85,.106,.84,.25,2],
  ['扁椭圆','ellipse',0,0,1.45,.26,.135,.35,.057,.83,.16,1],
  ['尘带透镜','lens',0,0,.85,.091,.21,.32,.045,.35,.995,0],
  ['沙漏星云','bipolar',2,0,1.1,.048,.071,.53,.047,.92,.41,3],
  ['偏心星环','ring',1,0,1.16,.071,.084,.71,.063,.89,.39,1],
  ['单臂旋涡','spiral',1,5.75,.92,.075,.075,.17,.085,.88,.32,2],
  ['彗尾星云','tidal',1,1.63,1.39,.09,.13,.62,.138,.86,.21,4]
 ],[
  ['宽双臂','spiral',2,3.73,1.04,.05,.091,.21,.087,.85,.39,1],
  ['短棒旋','bar',2,6.88,.99,.065,.065,.33,.061,.89,.21,0],
  ['三臂旋涡','spiral',3,4.61,.91,.064,.092,.21,.059,.91,.32,2],
  ['絮状旋涡','flocculent',4,5.52,.83,.061,.08,7,.093,.82,.45,4],
  ['双层星环','ring',2,0,.97,.055,.064,.77,.067,.68,.25,1],
  ['星团群','irregular',7,0,.84,.16,.099,.82,.099,.73,.19,2],
  ['厚透镜','lens',0,0,.92,.14,.29,.51,.06,.54,.86,1],
  ['潮汐弧','tidal',1,4.65,.79,.089,.081,.72,.082,.89,.32,3]
 ],[
  ['紧双臂','spiral',2,8.42,.85,.044,.083,.15,.048,.93,.32,3],
  ['长棒旋','bar',2,6.12,1.13,.065,.073,.6,.077,.85,.32,2],
  ['四臂旋涡','spiral',4,3.82,.87,.06,.093,.17,.049,.92,.27,4],
  ['碎臂旋涡','flocculent',3,4.63,1.1,.097,.078,5,.074,.89,.41,1],
  ['极环','polar',1,0,.88,.082,.085,.79,.061,.82,.34,2],
  ['潮汐双尾','tidal',2,2.4,.93,.071,.097,.83,.087,.78,.25,0],
  ['双壳星云','shell',2,0,.88,.76,.045,.82,.044,.76,.51,4],
  ['不规则星群','irregular',13,0,.83,.23,.079,.92,.12,.91,.19,3]
 ],[
  ['巨型球状星团','globular',0,0,.89,.99,.061,.98,.081,.74,.11,1],
  ['双环棒旋','bar',2,7.67,.83,.043,.053,.42,.036,.91,.42,2],
  ['五臂旋涡','spiral',5,4.7,.91,.043,.095,.14,.043,.94,.34,4],
  ['六臂旋涡','spiral',6,2.56,1.02,.052,.11,.19,.035,.86,.39,1],
  ['密集絮旋','flocculent',6,6.52,.91,.061,.043,11,.058,.91,.59,3],
  ['交错极环','polar',2,0,.85,.049,.072,.82,.043,.89,.31,1],
  ['潮汐星流','tidal',3,4.2,.99,.076,.072,.75,.063,.92,.27,2],
  ['同心星壳','shell',3,0,1.13,.64,.075,.88,.033,.69,.49,0]
 ]
]
function managerSeed(seed){
 return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
}
function managerGalaxyProfile(id,directCount=0){
 let seed=2166136261
 for(const c of 'galaxy/'+id)seed=Math.imul(seed^c.codePointAt(0),16777619)
 seed=Math.imul(seed^(seed>>>16),0x45d9f3b)>>>0
 const tier=directCount===0?0:directCount<4?1:directCount<9?2:directCount<20?3:4
 const variant=seed%8
 const [name,family,parts,wind,curve,thick,core,scale,scatter,tilt,dust,tone]=managerGalaxyPresets[tier][variant]
 const arms=['spiral','bar','flocculent'].includes(family)?parts:0
 const random=managerSeed(seed)
 const jitter=span=>1+(2*random()-1)*span
 const sign=random()<.5?1:-1
 return {
  seed,family,variant,tier,name,number:tier*8+variant+1,range:['0','1–3','4–8','9–19','20+'][tier],
  arms,knots:parts,wind:wind*jitter(.09)*sign,curve:curve*jitter(.08),
  thick:thick*jitter(.17),core:core*jitter(.14),scale:scale*jitter(.055),
  scatter:scatter*jitter(.14),tilt:Math.min(.985,tilt*jitter(.07)),
  dust:dust*jitter(.07),tone,gain:jitter(.12),spin:sign*jitter(.25),
  // Start dust-lane discs nearly edge-on to the low home camera.
  axis:family==='lens'&&tier===1?.16+random()*.3:random()*Math.PI-.18,
  offset:(random()-.5)*Math.PI
 }
}

// A shared local 3D coordinate system for catalogue stars and diffuse dust.
// The low-discrepancy sequence samples both azimuth and latitude, including
// in sparse systems where each record must still get a distinct position.
function managerOrbit(p,r,j){
 const {family,arms,wind,scale,knots,offset}=p
 const azimuth=j*2.39996323+offset
 const latitude=(j*.324717957+.5)%1*2-1
 const a=Math.cos(azimuth),b=Math.sin(azimuth)
 const i=j%(knots||1)
 if(arms){
  let angle=i*2*Math.PI/arms+wind*(family==='bar'?Math.max(0,r-scale):r)
  if(family==='flocculent')angle+=Math.sin(i*5+r*13)*.22
  if(family==='spiral')angle+=offset
  return [r*Math.cos(angle),r*Math.sin(angle),0]
 }
 if(family==='globular'||family==='ellipse'||family==='shell'){
  if(family==='globular')r*=scale
  if(family==='shell')r=scale*(1-.59*i/knots)+.066*(r-.5)
  const h=r*Math.sqrt(1-latitude*latitude)
  return [h*a,h*b*(family==='ellipse'?scale:1),r*latitude*p.thick]
 }
 if(family==='lens')return [r*a,r*b,0]
 if(family==='ring'){
  const radius=scale*(1-i*.47)+.116*(r-.5)
  const eccentricity=p.tier===1?.31:0
  return [radius*(a+eccentricity),radius*b*Math.sqrt(1-eccentricity**2),0]
 }
 if(family==='polar'){
  if(j%3===0)return [r*a,r*b*.46,0]
  const radius=scale+.17*(r-.5),side=knots===2&&j%2?-1:1
  return [radius*a*.53,radius*b,radius*a*side*.85]
 }
 if(family==='bipolar'){
  const radius=scale*(p.tier===0?Math.sin(Math.PI*r):r**.74)
  return [(i===0?1:-1)*r*.89,radius*a,radius*b]
 }
 if(family==='tidal'){
  const angle=wind*r/(1+i*.46)+i*2*Math.PI/knots+offset
  return [r*Math.cos(angle),r*Math.sin(angle)*(1-i*.18),r*r*.17*Math.sin(i*5+r*5)]
 }
 if(family==='open'&&p.tier===1){
  const x=(2*i/(knots-1)-1)*scale
  return [x+.076*r*a,.29*Math.sin(x*4+offset)+.076*r*b,.19*Math.sin(5*x)]
 }
 const angle=i*2.39996323+offset
 const distance=scale*(.21+.63*Math.abs(Math.cos(i*1.87+offset)))
 const spread=family==='open'?.4:.15
 return [distance*Math.cos(angle)+r*a*spread,distance*Math.sin(angle)+r*b*spread,p.thick*Math.sin(i*7+offset)]
}

// Membership is deliberately bounded: one recorded project assignment,
// optionally followed by one package-component link. Never traverse arbitrary
// neighbours or use names to infer membership. Keep one star per record.
// The rendered level never filters the searchable snapshot or changes edges.
function managerCentral(n,core){
 return n.kind===core||core==='knowledge'&&['reference','script'].includes(n.kind)
}
function managerLayer(n,core){
 if(managerCentral(n,core))return 0
 if(n.kind==='direction'||n.kind==='project')return 1
 return ['reference','script','tool'].includes(n.kind)?3:2
}
function managerDetailLevel(zoom,focused){
 return zoom>=1.9?3:zoom>=1.2?2:focused?2:zoom<.8?0:1
}
const managerContains=new Set(['包含组件','包含方向','方向技能','技能参考','声明工具'])
function managerCluster(points,lines,core){
 const roots=points.filter(n=>managerCentral(n,core))
 const children=new Map()
 for(const {a,b,label} of lines){
  if(!managerContains.has(label)&&!(core==='knowledge'&&label==='能力关联'))continue
  const [parent,child]=core==='knowledge'&&label!=='能力关联'?[b,a]:[a,b]
  if(!children.has(parent))children.set(parent,new Set())
  children.get(parent).add(child)
 }
 for(const root of roots){
  const queue=new Set([root])
  for(const p of queue)for(const child of children.get(p)||[]){
   if(managerCentral(child,core)||queue.has(child))continue
   child.owners.add(root)
   queue.add(child)
  }
  root.weight=queue.size-1
  root.directCount=children.get(root)?.size||0
 }
 // A project or referencing node can sit between systems. Never propagate
 // these incidental links as ownership, nor infer membership from names.
 for(const {a,b,label} of lines)if(a.kind==='project'&&(managerMembership.has(label)||label==='知识关联')){
  if(b.kind===core)a.owners.add(b)
  else for(const owner of b.owners)a.owners.add(owner)
 }
 return roots
}
function managerGraphLayout({points,lines,core='project'},stretchX=1,stretchY=1){
 const classic=core==='project'
 const packs=new Map()
 for(const n of points){
  n.owners=new Set()
  n.system=null
  n.orbit=null
 }
 const projects=classic?points.filter(n=>n.kind===core):managerCluster(points,lines,core)
 if(classic){
 for(const n of points){
  const owner=n.sourceProject&&projects.find(p=>p.id===n.sourceProject)
  if(owner)n.owners.add(owner)
 }
 for(const {a,b,label} of lines){
  if(a.kind==='project'&&b.kind!=='project'&&managerMembership.has(label))b.owners.add(a)
  if(a.kind==='plugin'&&b.kind!=='project'&&label==='包含组件'){
   if(!packs.has(b))packs.set(b,new Set())
   packs.get(b).add(a)
  }
 }
 const direct=new Map(points.filter(n=>n.kind==='plugin').map(n=>[n,[...n.owners]]))
 for(const [n,plugins] of packs)for(const p of plugins)for(const owner of direct.get(p))n.owners.add(owner)
 }
 const islands=new Map()
 const shared=[]
 const loose=[]
 const add=root=>{
  const g={root,members:[],weight:root.weight??0,directCount:root.directCount??0}
  islands.set(root,g)
  return g
 }
 for(const root of projects)add(root)
 for(const n of points){
  if(managerCentral(n,core))continue
  if(n.owners.size===1){
   islands.get(n.owners.values().next().value).members.push(n)
  }else if(n.owners.size){
   shared.push(n)
  }else if(packs.get(n)?.size===1){
   const p=packs.get(n).values().next().value
   if(!p.owners.size)(islands.get(p)||add(p)).members.push(n)
  }
 }
 const groups=[...islands.values()]
 for(const g of groups)if(!managerCentral(g.root,core))g.weight=g.members.length
 groups.sort((a,b)=>Number(managerCentral(b.root,core))-Number(managerCentral(a.root,core))||b.weight-a.weight)
 let total=0
 for(const g of groups){
  g.mass=Math.sqrt(1+g.weight**.76)
  if(!projects.length||managerCentral(g.root,core))total+=g.mass*g.mass
 }
 // The same membership count always gives the same disc area. A smooth
 // upper bound leaves space for companions without clipping the main system.
 const radius=mass=>.9*mass/Math.sqrt(.29*total+.71*mass*mass)
 const golden=2.39996323
 const occupied=[]
 const centres=[]
 // Pack against the initial projection, then keep immutable world positions.
 // In particular, depth must not move a loose package onto a project core.
 const sy=Math.sin(managerHomePitch),cy=Math.cos(managerHomePitch)
 const worldY=(y,z)=>(y+z*sy/stretchY)/cy
 function placeSystem(g,i){
  if(projects.length===1)return [0,0]
  if(projects.length===2)return i?[.46,-.165]:[-.46,.165]
  const r=g.r
  // Measure clearance against the projected ellipses, not grid cells.
  // This lets one galaxy sit behind an adjacent spiral's outer dust.
  const reach=(p,a)=>p.r/Math.hypot(Math.cos(a-p.axis),Math.sin(a-p.axis)/p.tilt)
  const rx=.965-r*.57*Math.hypot(Math.cos(g.axis),g.tilt*Math.sin(g.axis))
  const ry=.918-r*.59*Math.hypot(Math.sin(g.axis),g.tilt*Math.cos(g.axis))
  if(i===0)return [-.085,.045]
  let best=-Infinity,ox=0,oy=0
  for(let j=0;j<246;j++){
   const seed=j+83*i
   const x=((.754877666*seed)%1*2-1)*rx,y=((.569840291*seed)%1*2-1)*ry
   let gap=Infinity
   for(const p of centres){
    const dx=x-p.root.x/stretchX,dy=y-p.root.y/(stretchY*1.14),a=Math.atan2(dy,dx)
    const d=Math.hypot(dx,dy)/Math.max(.48,reach(p,a)+reach(g,a))
    gap=Math.min(gap,d)
   }
   const score=Math.min(.82,gap)-.1*Math.hypot(x,y)
   if(score>best){best=score;ox=x;oy=y}
  }
  return [ox,oy]
 }
 function place(radius,index,main){
  if(main&&groups.length===1)return [0,0]
  const rx=main?1-radius*.74:.975-radius/stretchX
  const ry=main?rx:.84-radius/stretchY
  let best=-Infinity,ox=0,oy=0
  const tries=occupied.length>160?6:93
  for(let j=0;j<tries;j++){
   const seed=index*71+j+1
   let x=((.754877666*seed)%1*2-1)*rx
   let y=((.569840291*seed)%1*2-1)*ry
   if(index===0&&main){x=-.09;y=.045}
   let gap=2
   for(const p of occupied){
    const dx=p.x-x,dy=p.y-y
    gap=Math.min(gap,Math.sqrt(dx*dx+dy*dy)-p.r)
   }
   const score=main?Math.min(gap-radius,.15)-.27*Math.hypot(x,y):gap
   if(score>best){best=score;ox=x;oy=y}
   if(index===0&&main)break
  }
  return [ox,oy]
 }
 function position(p,x,y,z,r){
  p.x=x*stretchX;p.y=y*stretchY;p.z=z
  occupied.push({x,y:y*cy-z*sy/stretchY,r})
 }
 groups.forEach((g,i)=>{
  const primary=managerCentral(g.root,core)
  // Unassigned packages keep their real members but never compete with
  // projects for the centre or the optical particle budget.
  const companion=projects.length>0&&!primary
  const r=companion?Math.min(.21,.069*g.mass):radius(g.mass)*(1-.34/(1+g.weight))
  g.r=r
  g.profile=managerGalaxyProfile(g.root.id,g.directCount)
  g.axis=g.profile.axis
  g.tilt=g.profile.tilt
  g.spin=g.profile.spin
  const [x,y]=primary&&projects.length<=120?placeSystem(g,i):
   groups.length>120?[((i*.754877666+.5)%1-.5)*1.87,((i*.569840291+.5)%1-.5)*1.87]:place(r,i,!companion)
  const z=companion?.52*Math.sin(i*golden):primary&&projects.length<3?-y:
   groups.length===1?0:.76*y+.49*Math.sin(i*golden)
  const py=companion?worldY(y,z):y*1.14
  position(g.root,x,py,z,r*.71)
  if(primary)centres.push(g)
  g.root.system=g
  const count=g.members.length
  g.members.forEach((n,j)=>{
   const radius=.16+((projects.length||groups.length)>=3 ? .62 : .76)*Math.sqrt((j+.67)/count)
   const layer=managerLayer(n,core)
   const distance=classic?radius:[0,.24,.52,.81][layer]+.13*((j*.618)%1)
   const angle=j*golden+g.profile.offset
   const [ou,ov,ow]=classic?managerOrbit(g.profile,distance,j):
    [distance*Math.cos(angle),distance*Math.sin(angle),.09*Math.sin(angle*1.7)]
   const u=r*ou,v=r*ov,w=r*ow
   const ca=Math.cos(g.axis),sa=Math.sin(g.axis)
   const slope=Math.sqrt(1-g.tilt*g.tilt),qy=v*g.tilt-w*slope
   n.system=g
   n.orbit={u,v,w}
   position(n,x+(u*ca-qy*sa)/stretchX,py+(u*sa+qy*ca)/stretchY,z+v*slope+w*g.tilt,.04)
  })
 })
 const seen=new Map()
 for(const n of shared){
  const owners=[...n.owners]
  const key=owners.map(p=>p.id).sort().join('\0')
  const j=seen.get(key)||0
  seen.set(key,j+1)
  const center=axis=>owners.reduce((sum,p)=>sum+p[axis],0)/owners.length
  const a=j*golden,r=Math.min(.29,.112*Math.sqrt(j))
  position(n,center('x')/stretchX+r*Math.cos(a),center('y')/stretchY+r*Math.sin(a),center('z')+Math.sin(a)*.15,.064)
 }
 for(const n of points)if(!n.system&&!n.owners.size)loose.push(n)
 loose.forEach((n,i)=>{
  const j=i+groups.length
  const [x,y]=points.length===1?[0,0]:points.length>320?[((i*.754877666+.5)%1-.5)*1.94,((i*.569840291+.5)%1-.5)*1.94]:place(.04,j,false)
  const z=.37*Math.sin(golden*j)
  position(n,x,worldY(y,z),z,.04)
 })
}

function managerGalaxyParticles(points){
 const stars=[]
 const random=managerSeed(3295)
 for(let i=0;i<2900;i++){
  const bright=random()**6,flare=bright>.948
  const k=.22+bright*.69
  stars.push(2.5*random()-1.25,2.5*random()-1.25,2.5*random()-1.25,flare?9+random()*6:1.45+bright*1.9,
    k*.95,k*.97,k,flare?2:1,0,0,0,0,1,0,1)
 }
 const projects=points.filter(n=>managerCentral(n,n.core||'project'))
 const systems=(projects.length?projects:points.filter(n=>n.system?.root===n&&n.system.weight>0)).map(n=>n.system)
 const weight=g=>g.r*g.r
 const total=systems.reduce((a,g)=>a+weight(g),0)||1
 // Each system has its own repeatable stream, independent of the number
 // and order of preceding systems. Only the sample budget is shared.
 const temperatures=[[1,.43,.31],[1,.74,.46],[.48,.68,1],[.83,.6,1],[1,.66,.69]]
 for(const g of systems){
  const {x,y,z}=g.root
  const count=Math.ceil((systems.length===1?20200:39200)*weight(g)/total)
  const warm=g.root.kind==='project'
  const ca=Math.cos(g.axis),sa=Math.sin(g.axis)
  const p=g.profile
  const {family,tier,scale,thick,dust}=p
  const random=managerSeed(p.seed)
  const scatter=()=>random()+random()+random()-1.5
  const [red,green,blue]=temperatures[p.tone]
  const volume=['globular','ellipse','shell','bipolar'].includes(family)
  const gain=p.gain*(warm?1:.36)*(family==='flocculent'||family==='shell'?1.72:family==='lens'?1.29:1)
  for(let j=0;j<count;j++){
   let r=random()**p.curve
   const bulge=random()<p.core+(family==='irregular'?.026:0)
   const haze=random()<.125
   let width=p.scatter*(.74+random()*.58)
   let extinction=1-dust*.5*(1-Math.sin(35*r+scatter()*.3))
   const ring=family==='bar'&&tier===4&&random()<.45
   if(ring)r=(random()<.5?.52:.86)+scatter()*.048
   if(family==='flocculent'){
    const segment=Math.floor(r*scale)
    r=(segment+.5+scatter()*.43)/scale
    extinction*=.64+.35*Math.cos(segment*13.61+(j%p.arms)*1.66)
   }
   if(family==='tidal'&&tier>1&&random()<.125)r=scale+scatter()*.089
   let [u,v,depth]=managerOrbit(p,r,j)
   if(ring){
    const angle=random()*Math.PI*2
    u=r*Math.cos(angle)
    v=r*Math.sin(angle)
   }else if(p.arms)width+=r*r*(p.arms<=2?.09:.051)
   if(family==='irregular')width*=.55+random()
   if(family==='tidal'&&tier===1)width*=1.25-r
   if(haze)width+=.19
   u+=scatter()*width
   v+=scatter()*width
   depth+=scatter()*(volume?width:thick*(1+r*.58))
   if(bulge){
    const diameter=family==='lens'||family==='spiral'?scale:.18
    u=scatter()*diameter
    v=scatter()*diameter
    depth=scatter()*diameter*1.12
   }
   if(family==='lens'){
    // Attenuate a shallow layer of the disc, including the nuclear region.
    const lane=depth/thick+.24*Math.sin(u*6+v*2)
    extinction=(1-Math.min(.99,dust)*Math.exp(-lane*lane*2.9))*(.83+.17*random())
   }
   const distance=Math.hypot(u,v,depth)
   // Limit glare in the nuclear region. Sparse projects have fewer members
   // competing with the dust, so their distant knots need much less light.
   const nucleus=Math.min(1,(distance*g.r*11)**1.6)
   const white=bulge?.66:Math.exp(-distance*12)
   const contrast=tier===0?.37+.46*Math.exp(-distance*4):1
   const k=(.158+.79*random()**1.73)*extinction*gain*(haze?.64:1)*nucleus*contrast
   const rr=white+(1-white)*red*(1-.33*r)
   const gg=white+(1-white)*(green+r*.073)
   const bb=white+(1-white)*(blue+r*(1-blue)*.87)
   const size=(1.85+random()**1.26*2.99)*Math.min(1.06,.43+g.r*.72)
   stars.push(x,y,z,size,k*rr,k*gg,k*bb,0,u*g.r,v*g.r,depth*g.r,g.spin,ca,sa,g.tilt)
  }
 }
 return new Float32Array(stars)
}

// One WebGL context and one orthographic camera for the distant field, local
// dust, the actual records and the projected relation ribbons. Each vertex
// has a world origin, local coordinates and the orientation of its own disc.
function managerGalaxyGL(sky){
 const gl=sky.getContext('webgl',{alpha:false,antialias:true,depth:true,powerPreference:'low-power'})
 if(!gl)return
 const program=gl.createProgram(),staticBuffer=gl.createBuffer(),dynamicBuffer=gl.createBuffer()
 function release(){
  gl.deleteBuffer(staticBuffer)
  gl.deleteBuffer(dynamicBuffer)
  gl.deleteProgram(program)
  gl.getExtension('WEBGL_lose_context')?.loseContext()
 }
 function shader(type,source){
  const s=gl.createShader(type)
  gl.shaderSource(s,source)
  gl.compileShader(s)
  gl.attachShader(program,s)
  gl.deleteShader(s)
 }
 shader(gl.VERTEX_SHADER,`
  attribute vec4 star;
  attribute vec4 color;
  attribute vec4 orbit;
  attribute vec3 plane;
  uniform float phase;
  uniform mat3 camera;
  uniform vec4 frame;
  uniform vec4 region;
  varying vec4 ray;
  void main(){
   vec2 xy;
   float depth;
   ray=color;
   if(color.a<-.5){
    // The CPU has already projected the two endpoints and interpolated
    // depth along each edge. The strip has a constant on-screen width.
    xy=star.xy*2./frame.xy-1.;
    depth=star.z;
   }else if(color.a>.5&&color.a<2.5){
    vec3 remote=camera*star.xyz;
    xy=remote.xy;
    depth=-3.;
    ray.rgb*=min(1.,frame.x/800.);
   }else{
    float angle=phase*orbit.w;
    vec2 uv=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*orbit.xy;
    float slope=sqrt(max(0.,1.-plane.z*plane.z));
    vec2 ellipse=vec2(uv.x,uv.y*plane.z-orbit.z*slope);
    vec2 p=star.xy+mat2(plane.x,plane.y,-plane.y,plane.x)*ellipse;
    float height=star.z+uv.y*slope+orbit.z*plane.z;
    vec3 view=camera*vec3(p,height);
    xy=(region.xy+view.xy*region.zw)*2./frame.xy-1.;
    depth=view.z;
    if(color.a<.5)ray.rgb*=clamp(1.+.5*depth,.48,1.52)*frame.w;
   }
   gl_Position=vec4(xy.x,-xy.y,-depth*.24,1.);
   gl_PointSize=max(1.,star.w*frame.z);
  }
 `)
 shader(gl.FRAGMENT_SHADER,`
  precision mediump float;
  varying vec4 ray;
  uniform bool solid;
  void main(){
   if(ray.a<-.5){
    // Negative alpha below -1 carries distance along a resting arc.
    if(ray.a<-1.5&&mod(-ray.a-2.,8.)>3.)discard;
    gl_FragColor=vec4(ray.rgb,1.);
    return;
   }
   vec2 v=abs(gl_PointCoord*2.-1.);
   float d=dot(v,v);
   if(d>1.)discard;
   float radiance=exp(-d*4.9);
   if(ray.a>2.5){
    vec2 uv=v*4.;
    float dist=length(uv);
    float core=1.-smoothstep(.17,.97,dist);
    float flare=exp(-min(uv.x,uv.y)*13.)*pow(1.-max(uv.x,uv.y)*.25,2.);
    float power=(core*.73+exp(-dist*.96)*.69+flare*.68)*(1.-smoothstep(3.,4.,dist));
    if(solid&&core<.64)discard;
    vec3 tint=pow(ray.rgb,vec3(1.65));
    vec3 glow=mix(tint,vec3(1.),.8*(1.-smoothstep(.0,.31,dist)));
    gl_FragColor=vec4(glow*power*(ray.a-3.),1.);
    return;
   }
   if(ray.a>1.5){
    float spike=exp(-min(v.x,v.y)*28.)*pow(1.-max(v.x,v.y),1.8);
    radiance=.1*exp(-d*5.)+exp(-d*53.)+spike;
   }
   gl_FragColor=vec4(radiance*ray.rgb,1.);
  }
 `)
 gl.linkProgram(program)
 if(!gl.getProgramParameter(program,gl.LINK_STATUS)){release();return}
 gl.useProgram(program)
 const attrs=['star','color','orbit','plane'].map(k=>gl.getAttribLocation(program,k))
 function bind(buffer){
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
  attrs.forEach((slot,i)=>{
   gl.enableVertexAttribArray(slot)
   gl.vertexAttribPointer(slot,i===3?3:4,gl.FLOAT,false,60,i*16)
  })
 }
 const location=k=>gl.getUniformLocation(program,k)
 const camera=location('camera'),frame=location('frame'),region=location('region')
 const phase=location('phase'),solid=location('solid')
 gl.enable(gl.BLEND)
 gl.enable(gl.DEPTH_TEST)
 gl.depthFunc(gl.LEQUAL)
 gl.blendFunc(gl.ONE,gl.ONE)
 gl.clearColor(0,0,0,1)
 let previous,offset=0,edgeCount=0,vertices=new Float32Array(8192)
 const colors=new Map()
 function vertex(x,y,z,ink,opacity,n,edge=-1){
  if(offset+15>vertices.length){
   const next=new Float32Array(vertices.length*2)
   next.set(vertices)
   vertices=next
  }
  if(!colors.has(ink))colors.set(ink,[1,3,5].map(i=>parseInt(ink.slice(i,i+2),16)/255))
  const rgb=colors.get(ink)
  const g=n?.orbit?n.system:null
  const source=g?g.root:n
  const gain=n?1:opacity
  vertices[offset++]=source?source.x:x
  vertices[offset++]=source?source.y:y
  vertices[offset++]=source?source.z:z
  vertices[offset++]=n?n.r*8:1
  vertices[offset++]=rgb[0]*gain
  vertices[offset++]=rgb[1]*gain
  vertices[offset++]=rgb[2]*gain
  vertices[offset++]=n?3+opacity:edge
  vertices[offset++]=g?n.orbit.u:0
  vertices[offset++]=g?n.orbit.v:0
  vertices[offset++]=g?n.orbit.w:0
  vertices[offset++]=g?g.spin:0
  vertices[offset++]=g?Math.cos(g.axis):1
  vertices[offset++]=g?Math.sin(g.axis):0
  vertices[offset++]=g?g.tilt:1
 }
 return {
  release,vertex,
  finishEdges(){edgeCount=offset/15},
  start(){edgeCount=offset=0},
  draw(particles,{w,h,dpr,matrix,x,y,kx,ky,power,clock}){
   gl.viewport(0,0,sky.width,sky.height)
   gl.depthMask(true)
   gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
   gl.uniform1f(phase,clock)
   gl.uniformMatrix3fv(camera,false,matrix)
   gl.uniform4f(frame,w,h,dpr,power)
   gl.uniform4f(region,x,y,kx,ky)
   bind(dynamicBuffer)
   gl.bufferData(gl.ARRAY_BUFFER,vertices.subarray(0,offset),gl.DYNAMIC_DRAW)
   const stars=offset/15-edgeCount
   // Opaque data-star cores write depth. Transparent dust and diffraction
   // are additive: order independent, depth tested but never hard-edged.
   gl.uniform1i(solid,1)
   gl.colorMask(false,false,false,false)
   gl.drawArrays(gl.POINTS,edgeCount,stars)
   gl.colorMask(true,true,true,true)
   gl.uniform1i(solid,0)
   gl.depthMask(false)
   bind(staticBuffer)
   if(previous!==particles){gl.bufferData(gl.ARRAY_BUFFER,particles,gl.STATIC_DRAW);previous=particles}
   // Dust is transparent scenery. Reserve the crisp core of every data
   // star even when its own cloud rotates in front of it. Data stars and
   // ribbons keep their real relative depth.
   gl.depthRange(.97,1)
   gl.drawArrays(gl.POINTS,0,particles.length/15)
   gl.depthRange(0,1)
   bind(dynamicBuffer)
   if(edgeCount)gl.drawArrays(gl.TRIANGLES,0,edgeCount)
   gl.drawArrays(gl.POINTS,edgeCount,stars)
  }
 }
}

function managerGalaxy2D(sky){
 const ctx=sky.getContext('2d')
 if(!ctx)return
 const shades=['#fff4de','#ff8666','#e780bc','#b190ff','#d5deff']
 return {
  release(){},
  draw(particles,{w,h,dpr,sx,cx,sy,cy,x,y,kx,ky,power,clock}){
   ctx.setTransform(dpr,0,0,dpr,0,0)
   ctx.globalAlpha=1
   ctx.globalCompositeOperation='source-over'
   ctx.fillStyle='#000000'
   ctx.fillRect(0,0,w,h)
   ctx.globalCompositeOperation='lighter'
   const samples=Math.max(1,Math.floor(particles.length/150000))
   for(let base=0;base<particles.length;base+=15*samples){
    // A fixed stride can skip entire arms or one half of a bipolar cloud.
    const i=base+15*Math.floor((base*.618033989%1)*samples)
    if(i>=particles.length)break
    const a=particles[i],b=particles[i+1],c=particles[i+2],far=particles[i+7]
    if(far){
     ctx.fillStyle=shades[4]
     ctx.globalAlpha=particles[i+6]
     const u=(a*cx+c*sx+1)*w*.5,v=(b*cy-(c*cx-a*sx)*sy+1)*h*.5
     ctx.fillRect(u,v,1.2,1.2)
     if(far===2){ctx.fillRect(u-2,v,5,.6);ctx.fillRect(u,v-2,.6,5)}
     continue
    }
    const theta=clock*particles[i+11],cos=Math.cos(theta),sin=Math.sin(theta)
    const u=particles[i+8]*cos-particles[i+9]*sin,v=particles[i+9]*cos+particles[i+8]*sin
    const tilt=particles[i+14],slope=Math.sqrt(1-tilt*tilt),qy=v*tilt-particles[i+10]*slope
    const px=a+u*particles[i+12]-qy*particles[i+13],py=b+u*particles[i+13]+qy*particles[i+12]
    const pz=c+v*slope+particles[i+10]*tilt
    const vx=px*cx+pz*sx,vz=pz*cx-px*sx,vy=py*cy-vz*sy
    const size=particles[i+3]*.61
    const r=particles[i+6]/particles[i+4]
    ctx.fillStyle=shades[r<.4?1:r<.83?2:r<1.17?0:3]
    ctx.globalAlpha=Math.min(1,particles[i+4]*power*(1+.35*(vz*cy+py*sy))*1.46)
    ctx.fillRect(x+vx*kx,y+vy*ky,size,size)
   }
  }
 }
}

function managerSky(stage,redraw){
 let sky,renderer,last,particles,layout
 function lost(e){e.preventDefault();mount(false);redraw()}
 function mount(webgl){
  sky?.removeEventListener('webglcontextlost',lost)
  sky?.remove()
  sky=document.createElement('canvas')
  sky.className='mg-space'
  sky.setAttribute('aria-hidden','true')
  document.body.prepend(sky)
  renderer=null
  if(webgl)try{renderer=managerGalaxyGL(sky)}catch{}
  if(renderer){
   sky.dataset.renderer='webgl'
   stage.dataset.depth='orthographic'
   sky.addEventListener('webglcontextlost',lost)
  }else{
   if(webgl)return mount(false)
   try{renderer=managerGalaxy2D(sky)}catch{}
   sky.dataset.renderer=renderer?'canvas':'none'
  }
 }
 mount(true)
 function update(points,projection){
  if(!renderer)return
  if(last!==points||layout!==projection.layout){
   last=points
   layout=projection.layout
   particles=managerGalaxyParticles(points)
   stage.dataset.particles=String(particles.length/15)
  }
  const w=sky.clientWidth,h=sky.clientHeight
  const dpr=Math.min(window.devicePixelRatio||1,1.5)
  if(sky.width!==Math.round(w*dpr)||sky.height!==Math.round(h*dpr)){
   sky.width=Math.round(w*dpr);sky.height=Math.round(h*dpr)
  }
  renderer.draw(particles,{...projection,w,h,dpr})
 }
 return {get gpu(){return renderer?.vertex?renderer:null},update,dispose(){
  sky.removeEventListener('webglcontextlost',lost)
  renderer?.release()
  sky.remove()
 }}
}

const managerStarPalette=new Map([
 ['project','#ff932d'],['plugin','#4eacff'],['skill','#39e69e'],
 ['agent','#b888ff'],['tool','#ffd64c'],['mcp','#32e5f3'],
 ['hook','#ff639b'],['data','#99baff'],['template','#d8ed87'],
 ['direction','#e99df5'],['reference','#9fc5ff'],['knowledge','#ffd985'],
 ['script','#e0a883'],['asset','#c6d5e5']
])
function managerStarColor(kind){return managerStarPalette.get(kind)||'#d9dee9'}

// Selection is a mixture of neighbours, independent of the camera and the
// orbit clock. Retarget from the last displayed mix, even mid-transition.
function managerFadeWeights(start,target,t){
 const x=Math.max(0,Math.min(1,t)),ease=x*x*(3-2*x)
 const mix=new Map()
 for(const [node,weight] of start){
  const value=weight*(1-ease)
  if(value>.0001)mix.set(node,value)
 }
 if(target&&ease>0)mix.set(target,(mix.get(target)||0)+ease)
 return mix
}

// Fix each arc in world space. Project its displacement with the same
// orthographic matrix as the changing endpoints. Screen-space obstacle
// routing would otherwise flip sides when a star crosses the chord.
function managerEdgeOffset(a,b,label,lane=0){
 const [p,q]=a.id<b.id?[a,b]:[b,a]
 const dx=q.x-p.x,dy=q.y-p.y,dz=q.z-p.z
 const length=Math.hypot(dx,dy,dz)
 const key=p.id+'\0'+q.id+'\0'+(lane?'':label)
 let hash=2166136261
 for(const ch of key)hash=Math.imul(hash^ch.codePointAt(0),16777619)
 const random=managerSeed(hash)
 const x=random()-.5,y=random()-.5,z=random()-.5
 const u=dy*z-dz*y,v=dz*x-dx*z,w=dx*y-dy*x
 const scale=(lane?lane*Math.min(.079,length*.25):Math.min(.086,length*.094))/(Math.hypot(u,v,w)||1)
 return [u*scale,v*scale,w*scale]
}

function managerPrepareArcs(lines){
 const pairs=new Map()
 for(const line of lines){
  const {a,b}=line
  const key=a.id<b.id?a.id+'\0'+b.id:b.id+'\0'+a.id
  if(!pairs.has(key))pairs.set(key,[])
  pairs.get(key).push(line)
 }
 for(const parallel of pairs.values())parallel.forEach((line,i)=>{
  line.bend=managerEdgeOffset(line.a,line.b,line.label,i-(parallel.length-1)*.5)
 })
}

let managerOrbitPaused
function managerGraph({host,data,selected='',onSelect,onView,onProject,onReach,pose,focusProject}){
 const core=data.view==='plugins'?'plugin':data.view==='knowledge'?'knowledge':'project'
 const classic=core==='project'
 const category=classic?'项目':core==='plugin'?'插件':'知识'
 const muted=n=>!classic&&(n.unresolved||['pending','disabled','missing','unavailable'].includes(n.state))
 const color=n=>muted(n)?'#818a9a':managerStarColor(n.kind)
 const make=(parent,tag,cls='',text='')=>{
  const el=document.createElement(tag)
  el.className=cls
  el.textContent=text
  parent.append(el)
  return el
 }
 const label=(el,name)=>el.setAttribute('aria-label',name)
 const button=(parent,text,fn)=>{
  const el=make(parent,'button','',text)
  el.type='button'
  el.onclick=fn
  return el
 }
 const dropdown=(parent,name,fn)=>{
  const el=make(parent,'select')
  label(el,name)
  el.onchange=fn
  return el
 }
 const opt=(parent,text,id)=>{make(parent,'option','',text).value=id}
 const panel=make(host,'div','mg-network')
 const filters=make(panel,'div','mg-filters')
 const project=dropdown(filters,'聚焦'+category,()=>{
  if(project.value&&onProject?.(project.value))return
  if(project.value) focus(project.value,classic?hops:Math.max(hops,3),false)
  else clear()
 })
 opt(project,'全部'+category,'')
 const projects=data.nodes.filter(n=>managerCentral(n,core))
 for(const n of projects)opt(project,(n.displayName||n.label)+(n.identifier&&n.identifier!==n.label?' · '+n.identifier:''),n.id)
 project.hidden=!projects.length
 const relation=dropdown(filters,'关系类型',()=>refresh(true))
 opt(relation,'全部关系','')
 opt(relation,'当前配置','当前配置')
 opt(relation,'观测事件','观测事件')
 for(const value of new Set(data.edges.map(e=>e.label)))opt(relation,value,value)
 button(filters,'重置',()=>{clear();if(classic&&data.sidebarOnly===false)sidebar.click()})
 let kind='',query='',center='',hops=managerDepth(pose?.hops)
 const range=make(filters,'label','mg-depth')
 make(range,'span','','关联层数')
 const slider=make(range,'input')
 Object.assign(slider,{type:'range',min:'1',max:'10',step:'1',value:String(hops)})
 label(slider,'关联层数')
 const value=make(range,'output')
 slider.oninput=()=>setDepth(slider.value)
 function setDepth(next){
  hops=managerDepth(next)
  refresh(true)
 }
 const scope=make(panel,'div','mg-scope')
 const scopeName=make(scope,'strong')

 button(scope,'返回全图',clear)
 const body=make(panel,'div','mg-body')
 const stage=make(body,'div','mg-stage')
 const sky=managerSky(stage,schedule)
 const canvas=make(stage,'canvas','mg-overlay')
 canvas.tabIndex=0
 label(canvas,category+'星图。方向键旋转，加减键缩放。按 Esc 取消选择。也可以从列表选择节点。')
 let ctx
 try{ctx=canvas.getContext('2d')}catch{}
 if(!ctx)stage.classList.add('mg-list-only')
 const empty=make(stage,'p','mg-empty')
 const stats=make(stage,'small','mg-count')
 stats.setAttribute('role','status')
 const camera=make(stage,'div','mg-camera')
 const sidebar=make(camera,'button','mg-sidebar','只看侧栏')
 sidebar.type='button'
 sidebar.hidden=!classic
 sidebar.dataset.local='sidebar'
 sidebar.setAttribute('aria-pressed',String(data.sidebarOnly!==false))
 sidebar.title='按 Codex 侧栏筛选项目，保留全局资源'
 const zoomOut=button(camera,'−',()=>zoomBy(.8))
 label(zoomOut,'缩小')
 const ratio=button(camera,'100%',resetCamera)
 ratio.className='mg-ratio'
 label(ratio,'恢复初始视角')
 const zoomIn=button(camera,'＋',()=>zoomBy(1.25))
 label(zoomIn,'放大')
 const preference=window.matchMedia('(prefers-reduced-motion: reduce)')
 const motion=button(camera,'',()=>{
  managerOrbitPaused=!(managerOrbitPaused??preference.matches)
  schedule()
 })
 motion.className='mg-motion'
 const help=make(stage,'small','mg-help','拖动旋转 · 滚轮或双指缩放 · 点空白处取消选择')
 let view,current,pinned,holdLinks,hover,pointer,hoverLabel,frame=0,disposed=false,labels=[]
 const home=managerHomePitch
 let clock=0,flow=0
 let weights=new Map(),from,fadeStart=0
 let oldLabels=[]
 let yaw=0,pitch=home,zoom=1,previousTime=0,timer=0
 function clear(){
  center=selected=''
  hops=1
  kind=query=relation.value=project.value=''
  refresh()
 }
 function focus(id,distance=hops,highlight=true){
  center=id
  selected=highlight?id:''
  hops=managerDepth(distance)
  kind=query=relation.value=''
  project.value=projects.some(n=>n.id===id)?id:''
  refresh()
 }
 function refresh(keepCamera=false){
  labels=[]
  oldLabels=[]
  preview()
  pinned=undefined
  weights.clear()
  from=current=undefined
  view=managerGraphView(data,{query,kind,relation:relation.value,center,hops})
  const {points,lines}=view
  managerGraphLayout(view)
  stage.dataset.nodes=String(points.length)
  if(!classic)stage.dataset.rendered=points.length?'':'0'
  scope.hidden=!center
  const focused=data.nodes.find(n=>n.id===center)
  scopeName.textContent='聚焦 · '+(focused?.displayName||focused?.label||'')
  slider.value=String(hops)
  value.textContent=hops+' 层'
  slider.setAttribute('aria-valuetext',value.textContent)
  levels=new Map()
  stage.dataset.hops=String(hops)
  const projectCounts=new Map(points.filter(n=>n.kind==='project').map(n=>[n.id,n.system?.weight??n.weight]))
  onView(points.map(n=>n.id),query,kind,lines.map(l=>({from:l.a.id,to:l.b.id,label:l.label})),relation.value,projectCounts,{center,hops,relation:relation.value})
  stats.textContent=points.length+' 个节点 · '+lines.length+' 条关系'
  canvas.hidden=help.hidden=!ctx||!points.length
  zoomOut.hidden=ratio.hidden=zoomIn.hidden=canvas.hidden
  empty.hidden=!canvas.hidden
  empty.textContent=points.length?'无法绘图。请从列表选择节点查看关联。':
   data.nodes.length?'没找到匹配项。请换个关键词或重置筛选。':'当前范围内暂无项目或资源。'
  if(keepCamera!==true)resetCamera()
  else ratio.textContent=Math.round(zoom*100)+'%'
  select(selected)
 }
 function reveal(id){
  center=kind=query=relation.value=project.value=''
  selected=id
  refresh(true)
 }
 let levels=new Map()
 function reach(node){
  if(!levels.has(node)){
   if(levels.size>=12)levels.delete(levels.keys().next().value)
   levels.set(node,managerReach(node,hops))
  }
  return levels.get(node)
 }
 function highlight(next){
  if(next!==current){
   from=weights
   fadeStart=performance.now()
   // Outgoing text remains attached to its moving star until it fades.
   oldLabels=[...oldLabels,...labels].filter(box=>box.alpha>.01)
    .map(box=>({...box,start:box.alpha}))
   // Bound interrupted fades to three screens of the most visible labels.
   if(oldLabels.length>72)oldLabels.sort((a,b)=>b.alpha-a.alpha).length=72
   labels=[]
   current=next
  }
  const near=current&&reach(current)
  stage.dataset.lines=String(near?view.lines.filter(l=>near.has(l.a)&&near.has(l.b)&&
   (near.get(l.a)<hops||near.get(l.b)<hops)).length:0)
  onReach?.(near||new Map())
  schedule()
 }
 function preview(node){
  if(!node)pointer=undefined
  if(hover===node)return
  hover=node
  hoverLabel=node&&labels.find(box=>box.node===node&&inside(box,pointer))
  canvas.classList.toggle('mg-hit',!!hover)
  stage.dataset.hovered=String(!!hover)
  highlight(hover||(holdLinks?pinned:undefined))
 }
 function select(id,keepLinks=true){
  // Mouse clicks pin the inspector and ring, not the hover animation.
  pinned=view.points.find(n=>n.id===id)
  holdLinks=keepLinks
  selected=pinned?.id||''
  stage.dataset.selected=String(!!selected)
  highlight(hover||(holdLinks?pinned:undefined))
  onSelect(selected,pinned&&reach(pinned))
 }
 function filter(term,type){
  query=term||''
  kind=type||''
  refresh()
 }
 function schedule(){
  clearTimeout(timer)
  if(!disposed && !frame && !document.hidden)frame=requestAnimationFrame(draw)
 }
 function resetCamera(){yaw=0;pitch=home;clock=0;flow=0;previousTime=0;zoom=1;zoomBy(1)}
 function zoomBy(factor){
  zoom=Math.min(6,Math.max(.45,zoom*factor))
  ratio.textContent=Math.round(zoom*100)+'%'
  schedule()
 }
 function rotate(dx,dy){
  yaw+=dx
  pitch+=dy
  schedule()
 }
 function draw(now){
  frame=0
  if(disposed||document.hidden)return
  const {points,lines}=view
  const paused=managerOrbitPaused??preference.matches
  const moving=points.length>1||points[0]&&managerCentral(points[0],core)
  const state=!ctx||!moving?'idle':paused?managerOrbitPaused?'paused':'reduced':'running'
  if(stage.dataset.motion!==state){
   stage.dataset.motion=state
   const name=paused?'继续转动星系':'暂停星系转动'
   motion.textContent=paused?'▶':'Ⅱ'
   label(motion,name)
   motion.title=name
   motion.hidden=state==='idle'
   motion.setAttribute('aria-pressed',String(paused))
  }
  if(state==='running'){
   const dt=previousTime?Math.min(70,Math.max(0,now-previousTime)):0
   clock+=dt*.000013
   flow=(flow+dt/(hover?1050:1640))%1
   previousTime=now
  }else previousTime=0
  let enter=1
  if(from){
   const t=preference.matches||!ctx?1:Math.min(1,Math.max(0,(now-fadeStart)/(hover?130:350)))
   enter=t*t*(3-2*t)
   weights=managerFadeWeights(from,current,t)
   if(t>=1){
    from=undefined
    oldLabels=[]
   }
  }
  const status=from?'fading':'stable'
  if(stage.dataset.transition!==status)stage.dataset.transition=status
  if(from)schedule()
  else if(state==='running')timer=setTimeout(schedule,16)
  const w=canvas.clientWidth,h=canvas.clientHeight
  const rect=stage.getBoundingClientRect()
  const ox=rect.left+rect.width/2,oy=rect.top+rect.height/2
  const gpu=sky.gpu
  const mode=ctx?gpu?'webgl':'canvas':'list'
  if(stage.dataset.renderer!==mode)stage.dataset.renderer=mode
  gpu?.start()
  const azimuth=yaw+clock*.62,tilt=pitch+Math.sin(clock*.61)*.18
  const sx=Math.sin(azimuth),cx=Math.cos(azimuth),sy=Math.sin(tilt),cy=Math.cos(tilt)
  const matrix=new Float32Array([cx,sx*sy,-sx*cy,0,cy,sy,sx,-cx*sy,cx*cy])
  if(!w||!h||canvas.hidden){
   sky.update(points,{x:0,y:0,kx:0,ky:0,power:0,clock,matrix,sx,cx,sy,cy})
   return
  }
  const density=Math.min(window.devicePixelRatio||1,2)
  const width=Math.round(w*density),height=Math.round(h*density)
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
  ctx.setTransform(density,0,0,density,0,0)
  ctx.clearRect(0,0,w,h)
  const friends=current&&reach(current)
  const active=new Map()
  const bright=new Map()
  let selection=0
  for(const [root,weight] of weights){
   selection+=weight
   const near=reach(root)
   for(const [n,distance] of near){
    if(n!==root)active.set(n,(active.get(n)||0)+weight/Math.sqrt(distance))
   }
   for(const line of lines){
    const a=near.get(line.a),b=near.get(line.b)
    if(a===undefined||b===undefined||Math.min(a,b)>=hops)continue
    const strength=weight/Math.sqrt(1+Math.min(a,b))*Math.min(1,80/near.size)
    bright.set(line,(bright.get(line)||0)+strength)
   }
  }
  selection=Math.min(1,selection)
  const spanX=Math.max(1,Math.min(rect.width*.455,rect.height*.54)),spanY=spanX
  const layout=rect.width+'/'+rect.height
  if(view.layout!==layout){
   managerGraphLayout(view,rect.width*.45/spanX,rect.height*.415/spanY)
   managerPrepareArcs(lines)
   view.layout=layout
  }
  const size=Math.max(1.2,Math.min(2.7,Math.sqrt(spanX*spanY/points.length)*.108))
  // Orthographic camera: depth affects intensity and occlusion, not scale.
  const level=classic||query||kind||relation.value||!projects.length||center&&!projects.some(p=>p.id===center)?3:managerDetailLevel(zoom,!!center)
  let rendered=0
  for(const [i,n] of points.entries()){
   n.drawn=classic||managerLayer(n,core)<=level||n===pinned||n===current||n.id===center||weights.has(n)||active.has(n)
   if(!n.drawn){n.visible=false;continue}
   rendered++
   let px=n.x,py=n.y,pz=n.z
   if(n.orbit){
    const {root,axis,tilt,spin}=n.system
    const a=clock*spin,c=Math.cos(a),s=Math.sin(a)
    const u=n.orbit.u*c-n.orbit.v*s,v=n.orbit.u*s+n.orbit.v*c
    const slope=Math.sqrt(1-tilt*tilt),qy=v*tilt-n.orbit.w*slope
    px=root.x+u*Math.cos(axis)-qy*Math.sin(axis)
    py=root.y+u*Math.sin(axis)+qy*Math.cos(axis)
    pz=root.z+v*slope+n.orbit.w*tilt
   }
   const x=matrix[0]*px+matrix[3]*py+matrix[6]*pz
   const y=matrix[1]*px+matrix[4]*py+matrix[7]*pz
   n.depth=matrix[2]*px+matrix[5]*py+matrix[8]*pz
   n.px=ox+x*spanX*zoom
   n.py=oy+y*spanY*zoom
   const weight=managerCentral(n,core)?(points.length===1?4:2.95):(n.kind==='plugin'?1.51:1.29)*(.92+.22*Math.sin(i*2.4))
   n.r=size*weight*(1+.9*(weights.get(n)||0)+.38*(active.get(n)||0))*Math.sqrt(zoom)
   n.visible=n.px+n.r>=0&&n.px-n.r<=w&&n.py+n.r>=0&&n.py-n.r<=h
  }
  if(!classic&&stage.dataset.rendered!==String(rendered)){
   stage.dataset.rendered=String(rendered)
   stats.textContent='显示 '+rendered+' / '+points.length+' 个节点 · '+lines.length+' 条关系'
  }
  const power=Math.min(1.13,Math.sqrt(spanX*spanY)/286)*(1-.38*selection)
  const cameraFrame={x:ox,y:oy,sx,cx,sy,cy,matrix,layout,kx:spanX*zoom,ky:spanY*zoom,power,clock}
  const ordered=points.slice().sort((a,b)=>a.depth-b.depth)
  let z1,z2
  function ribbon(x1,y1,x2,y2,width,c1,c2,opacity,start,end){
   if(gpu){
    const x=x2-x1,y=y2-y1,f=width*.5/(Math.hypot(x,y)||1),u=-y*f,v=x*f
    gpu.vertex(x1-u,y1-v,z1,c1,opacity,null,start)
    gpu.vertex(x1+u,y1+v,z1,c1,opacity,null,start)
    gpu.vertex(x2+u,y2+v,z2,c2,opacity,null,end)
    gpu.vertex(x1-u,y1-v,z1,c1,opacity,null,start)
    gpu.vertex(x2+u,y2+v,z2,c2,opacity,null,end)
    gpu.vertex(x2-u,y2-v,z2,c2,opacity,null,end)
   }else{
    ctx.globalAlpha=Math.min(1,opacity)
    ctx.lineWidth=width
    ctx.strokeStyle=c1
    ctx.beginPath()
    ctx.moveTo(x1,y1)
    ctx.lineTo(x2,y2)
    ctx.stroke()
   }
  }
  function arrow(x,y,ux,uy,size,ink,opacity){
   const a=x+ux*size,b=y+uy*size,c=x-ux*size,d=y-uy*size
   const e=uy*size*.78,f=ux*size*.78
   if(gpu){
    gpu.vertex(a,b,z1,ink,opacity)
    gpu.vertex(c-e,d+f,z1,ink,opacity)
    gpu.vertex(c+e,d-f,z1,ink,opacity)
   }else{
    ctx.globalAlpha=Math.min(1,opacity)
    ctx.fillStyle=ink
    ctx.beginPath()
    ctx.moveTo(a,b)
    ctx.lineTo(c-e,d+f)
    ctx.lineTo(c+e,d-f)
    ctx.fill()
   }
  }
  const milestones=[]
  function edge({a,b,bend,observed,ink:tint},strength){
   if(!a.drawn||!b.drawn)return
   const x=b.px-a.px,y=b.py-a.py,d=Math.hypot(x,y)
   const [bx,by,bz]=bend
   const u=(matrix[0]*bx+matrix[3]*by+matrix[6]*bz)*spanX*zoom
   const v=(matrix[1]*bx+matrix[4]*by+matrix[7]*bz)*spanY*zoom
   const z=matrix[2]*bx+matrix[5]*by+matrix[8]*bz
   // The projected chord can shrink to zero and reverse. Fade into the
   // star cores before that singularity instead of reversing the arrow.
   const clear=Math.max(0,d-a.r-b.r)
   if(!clear)return
   const alpha=strength*Math.min(1,clear/10)*(hover?1.16:1)
   const c1=tint||color(a),c2=tint||color(b)
   const degree=Math.max(a.links.length,b.links.length)
   if(!strength){
    // Same quadratic as the flowing arc, with a screen-space dash period.
    const depth=(a.depth+b.depth)*.5+z
    const ink=(classic?Math.min(.44,Math.max(.18,.34+depth*.12)):Math.min(.70,Math.max(.32,.50+depth*.1)))*Math.min(1,clear/10)
      *Math.min(1,Math.sqrt(36/degree))
    if(!gpu){
     ctx.globalAlpha=ink
     ctx.strokeStyle=c1
     ctx.lineWidth=observed?1.4:classic?.68:1
     ctx.setLineDash?.(observed?[]:[3,5])
     ctx.beginPath()
     ctx.moveTo(a.px,a.py)
     ctx.quadraticCurveTo(a.px+x*.5+2*u,a.py+y*.5+2*v,b.px,b.py)
     ctx.stroke()
     ctx.setLineDash?.([])
     return
    }
    // Interpolate distance in the shader, not one quad per dash.
    const count=Math.min(lines.length>1200?4:10,Math.max(2,Math.ceil(Math.sqrt(Math.hypot(u,v)*2))))
    let ax=a.px,ay=a.py,path=0
    z1=a.depth
    for(let i=1;i<=count;i++){
     const t=i/count,h=4*t*(1-t)
     const px=a.px+x*t+u*h,py=a.py+y*t+v*h
     z2=a.depth+(b.depth-a.depth)*t+z*h
     const next=path+Math.hypot(px-ax,py-ay)
     ribbon(ax,ay,px,py,observed?1.55:classic?.78:1.14,i<=count/2?c1:c2,i<count/2?c1:c2,observed?ink*1.4:ink,observed?-1:-2-path,observed?-1:-2-next)
     ax=px;ay=py;z1=z2;path=next
    }
    return
   }
   const steps=degree<90?28:degree<400?12:6
   const width=(w<420?1.55:1.9)+(observed ? .95 : 0)+(hover ? .24 : 0)
   let ax=a.px,ay=a.py
   z1=a.depth
   for(let i=1;i<=steps;i++){
    // t always runs in the recorded from -> to direction. A periodic
    // highlight travels along the arc without shifting its geometry.
    const t=i/steps,h=4*t*(1-t)
    const px=a.px+x*t+u*h,py=a.py+y*t+v*h
    z2=a.depth+(b.depth-a.depth)*t+z*h
    const phase=(i-.5)/steps-flow
    const lag=phase-Math.round(phase)
    const pulse=Math.exp(-lag*lag*(lag>0?420:88))
    const start=i<=steps/2?c1:c2,end=i<steps/2?c1:c2
    if(degree<400)ribbon(ax,ay,px,py,width+4,start,end,alpha*(.065+.17*pulse))
    ribbon(ax,ay,px,py,width,start,end,alpha*(.67+.33*pulse))
    if(pulse>.005)ribbon(ax,ay,px,py,width,'#fff7e7','#fff7e7',alpha*.84*pulse)
    if(i%4===0&&(a===current||b===current))milestones.push([px,py])
    ax=px;ay=py;z1=z2
   }
   const t=.5+.5*(a.r-b.r)/d,h=4*t*(1-t)
   const tx=x+4*u*(1-2*t),ty=y+4*v*(1-2*t)
   const len=Math.hypot(tx,ty)
   if(len>0){
    z1=a.depth+(b.depth-a.depth)*t+z*h
    arrow(a.px+x*t+u*h,a.py+y*t+v*h,tx/len,ty/len,4,'#fff4e2',alpha*Math.min(1,clear/20,len/12))
   }
  }
  if(!gpu)ctx.setLineDash([3,5])
  // Keep sparse focused views legible over the particle disc without
  // adding connectors or changing any recorded direction.
  const idle=!classic&&center&&lines.length<=140?.34*(1-selection):0
  for(const line of lines)if(!bright.has(line))edge(line,idle)
  if(!gpu)ctx.setLineDash([])
  for(const [line,strength] of bright)edge(line,strength)
  gpu?.finishEdges()
  function dot(n){
   if(!n.visible)return
   const ink=color(n)
   const base=Math.min(1,.92+n.depth*.23)*(muted(n)?.48:1)
   const alpha=base*(1-.58*selection)+(weights.get(n)||0)*(1-.42*base)+(active.get(n)||0)*(.91-.42*base)
   if(gpu)gpu.vertex(0,0,0,ink,alpha,n)
   else{
    ctx.globalAlpha=alpha
    const x=n.px,y=n.py,r=n.r*4
    const fill=ctx.createRadialGradient(x,y,0,x,y,r)
    fill.addColorStop(0,'#ffffff')
    fill.addColorStop(.1,ink)
    fill.addColorStop(.19,ink)
    fill.addColorStop(.32,ink+'6a')
    fill.addColorStop(1,ink+'00')
    ctx.fillStyle=fill
    ctx.beginPath()
    ctx.arc(x,y,r,0,Math.PI*2)
    ctx.fill()
   }
  }
  for(const n of ordered)if(n!==current)dot(n)
  if(current)dot(current)
  sky.update(points,cameraFrame)
  ctx.globalAlpha=1
  // The hover ring is independent of the selected stars and their labels.
  function ring(n,selected,alpha){
   if(!n?.visible||alpha<=0)return
   ctx.globalAlpha=Math.min(1,alpha)
   ctx.lineWidth=selected?2:1.2
   ctx.strokeStyle=selected?'#fff5df':color(n)
   ctx.beginPath()
   ctx.arc(n.px,n.py,n.r+4,0,Math.PI*2)
   ctx.stroke()
  }
  for(const [n,weight] of weights)ring(n,true,weight)
  ring(pinned,true,1-(weights.get(pinned)||0))
  ring(hover,false,1-(weights.get(hover)||0))
  ctx.globalAlpha=1
  ctx.textBaseline='middle'
  ctx.font='500 12px "Noto Sans SC", Inter, system-ui, sans-serif'
  const previous=new Map(labels.map(box=>[box.node,box]))
  labels=[]
  function paintLabel({node:n,dx,dy,name,width,alpha,hot}){
   if(!n.visible||alpha<=0)return
   ctx.globalAlpha=alpha
   const x=n.px+dx,y=n.py+dy
   const ex=Math.min(x+width,Math.max(x,n.px)),ey=Math.min(y+22,Math.max(y,n.py))
   const gap=Math.hypot(ex-n.px,ey-n.py)-n.r
   if(gap>9){
    const angle=Math.atan2(ey-n.py,ex-n.px)
    ctx.strokeStyle=color(n)+'95'
    ctx.setLineDash([2,3])
    ctx.lineWidth=1
    ctx.beginPath()
    ctx.moveTo(n.px+Math.cos(angle)*(n.r+3),n.py+Math.sin(angle)*(n.r+3))
    ctx.lineTo(ex,ey)
    ctx.stroke()
    ctx.setLineDash([])
   }
   ctx.fillStyle=hot?color(n):'#090e1ac7'
   ctx.strokeStyle=hot?color(n):color(n)+'6a'
   ctx.lineWidth=1
   ctx.beginPath()
   if(ctx.roundRect)ctx.roundRect(x,y,width,22,5)
   else ctx.rect(x,y,width,22)
   ctx.fill()
   ctx.stroke()
   ctx.fillStyle=hot?'#0a0a0f':muted(n)?'#b1bacb':'#ebebf1'
   ctx.fillText(name,x+7,y+11)
  }
  for(const box of oldLabels){
   box.alpha=box.start*(1-enter)
   paintLabel(box)
  }
  const zones=[stats,camera,help,filters,scope,...document.querySelectorAll('header,.benchHead,#benchFloat,.benchBrowse,#benchDetail,#benchToggle')].filter(el=>el.offsetWidth)
  const boxes=zones.map(el=>el.getBoundingClientRect())
  const limit=current?Math.max(9,Math.min(24,Math.floor(w*h/17500))):Math.max(3,Math.min(10,Math.ceil(w*h/42000)))
  const score=n=>n.links.length+(managerCentral(n,core)?1000:n.kind==='direction'?15:n.kind==='plugin'?2:0)
  const candidates=current?friends.keys():points.slice().sort((a,b)=>score(b)-score(a))
  let checked=0
  for(const n of candidates){
   if(!n.visible)continue
   if(labels.length>=limit||++checked>limit*6)break
   if(!current&&!classic&&!managerCentral(n,core)&&level===1&&!center)continue
   if(!current&&classic&&projects.length&&(n.kind!=='project'||center&&points.length>1))continue
   const text=Array.from((n.displayName||n.label)+(!classic&&n.state==='pending'?' · 待蒸馏':''))
   const max=w<500?(current?17:13):(current?30:22)
   const name=text.length>max?text.slice(0,max).join('')+'…':text.join('')
   const length=ctx.measureText(name).width+14
   if(length>w-12)continue
   const prior=previous.get(n)
   const pad=n.r+(n===current?10:managerCentral(n,core)?Math.min(74,n.system.r*spanY*.52):8)
   const aim=n.px>(friends?.has(n)?current.px:ox)?1:-1
   const anchor=n===current||labels.length<5
   let best=Infinity,chosen
   // Keep a hovered label under the pointer as the highlighted star grows.
   if(n===hoverLabel?.node){
    const x=n.px+hoverLabel.dx,y=n.py+hoverLabel.dy
    const box={x,y,right:x+length,bottom:y+22}
    if(inside(box,pointer)&&x>=0&&y>=0&&box.right<=w&&box.bottom<=h){
     chosen=box
     best=-1
    }
   }
   const offsets=anchor||current?[0,10,20,29,38,50,69,94,117,150,184]:[0,10,24]
   for(const extra of offsets){
    if(extra>best)break
    for(let i=0;i<12;i++){
     const angle=i*Math.PI/6
     const vx=Math.cos(angle)*aim,vy=Math.sin(angle)
     const x=Math.min(w-length-6,Math.max(6,n.px+vx*(pad+length*.5+extra)-length*.5))
     const y=Math.min(h-30,Math.max(7,n.py+vy*(pad+11+extra)-11))
     const right=x+length,bottom=y+22
     if(y<4||bottom>h-4)continue
     if(boxes.some(b=>x<b.right+4&&right>b.x-4&&y<b.bottom+3&&bottom>b.y-3))continue
     const endX=Math.min(right,Math.max(x,n.px)),endY=Math.min(bottom,Math.max(y,n.py))
     const gap=Math.hypot(endX-n.px,endY-n.py)-n.r
     if(gap<4||gap>best||(!current&&managerCentral(n,core)&&gap<pad*.76))continue
     if(points.length<=360&&points.some(p=>{
      if(!p.visible||p===n||current&&p!==current&&!friends.has(p))return false
      const pad=p.r+3
      if(p.px<x-pad||p.px>right+pad||p.py<y-pad||p.py>bottom+pad)return false
      return true
     }))continue
     let cost=gap+Math.abs(vy)*3-vx*aim
     // Prefer the existing anchor while a slow rotation passes through a tie.
     if(prior)cost+=Math.min(20,Math.hypot(x-n.px-prior.dx,y-n.py-prior.dy)*.5)
     for(const [u,v] of milestones)if(u>x-3&&u<right+3&&v>y-3&&v<bottom+3)cost+=19
     if(cost<best){best=cost;chosen={x,y,right,bottom}}
    }
   }
   if(chosen){
    const {x,y}=chosen
    boxes.push(chosen)
    const box={...chosen,node:n,dx:x-n.px,dy:y-n.py,name,width:length,alpha:enter,hot:n===current}
    labels.push(box)
    paintLabel(box)
   }
  }
  ctx.globalAlpha=1
  // Rotation and zoom can move a star out from under a stationary pointer.
  if(pointer)preview(hit(pointer))
 }
 function inside(box,p){
  return p&&p.clientX>=box.x&&p.clientX<=box.right&&p.clientY>=box.y&&p.clientY<=box.bottom
 }
 function hit(e){
  let best,foreground,distance=Infinity
  for(const n of view.points){
   if(!n.visible)continue
   const d=Math.hypot(e.clientX-n.px,e.clientY-n.py)
   if(d<=n.r&&(!foreground||n.depth>foreground.depth))foreground=n
   if(d<=Math.max(e.pointerType==='touch'?20:12,n.r+3)&&d<distance){distance=d;best=n}
  }
  const text=labels.find(box=>inside(box,e))
  return foreground||text?.node||best
 }
 const pointers=new Map()
 let moved=false
 function gap(){
  const [a,b]=pointers.values()
  return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))
 }
 canvas.onpointerdown=e=>{
  if(e.button!==0)return
  canvas.classList.add('mg-pointer')
  canvas.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
  moved=pointers.size>1
  pointer=undefined
 }
 canvas.onpointermove=e=>{
  const p=pointers.get(e.pointerId)
  if(!p){
   if(pointers.size||e.pointerType==='touch')return
   pointer={clientX:e.clientX,clientY:e.clientY,pointerType:e.pointerType}
   preview(hit(e))
   return
  }
  const dx=e.clientX-p.x,dy=e.clientY-p.y
  if(!moved&&Math.hypot(dx,dy)<4)return
  moved=true
  preview()
  const before=pointers.size>=2?gap():0
  p.x=e.clientX;p.y=e.clientY
  if(before)zoomBy(gap()/before)
  else rotate(dx*.008,-dy*.008)
 }
 canvas.onpointerup=e=>{
  if(!pointers.delete(e.pointerId))return
  if(moved)schedule()
  else{
   const n=hit(e)
   if(e.pointerType!=='touch'){
    pointer={clientX:e.clientX,clientY:e.clientY,pointerType:e.pointerType}
    preview(n)
   }
   select(n?.id||'',e.pointerType==='touch')
  }
 }
 canvas.onlostpointercapture=canvas.onpointercancel=e=>{if(pointers.delete(e.pointerId))preview()}
 canvas.onpointerleave=()=>preview()
 canvas.addEventListener('wheel',e=>{
  if(e.ctrlKey||e.metaKey)return
  if(!inside(stage.getBoundingClientRect(),e)&&!hit(e))return
  e.preventDefault()
  zoomBy(Math.exp(-Math.sign(e.deltaY)*.115))
 },{passive:false})
 canvas.onblur=()=>canvas.classList.remove('mg-pointer')
 canvas.onkeydown=e=>{
  canvas.classList.remove('mg-pointer')
  if(e.ctrlKey||e.metaKey||e.altKey)return
  const keys=new Map([
   ['ArrowLeft',()=>rotate(-.16,0)],['ArrowRight',()=>rotate(.16,0)],
   ['ArrowUp',()=>rotate(0,.16)],['ArrowDown',()=>rotate(0,-.16)],
   ['+',()=>zoomBy(1.2)],['=',()=>zoomBy(1.2)],['-',()=>zoomBy(1/1.2)],['0',resetCamera]
  ])
  if(keys.has(e.key)){e.preventDefault();keys.get(e.key)()}
 }
 function escape(e){
  if(e.key!=='Escape'||e.defaultPrevented||(!selected&&!hover))return
  if(e.target.matches?.('input,select:not(#benchPick),textarea')||document.querySelector('dialog[open],#settingsToggle[aria-expanded=true],[role=menu]:not([hidden])'))return
  preview()
  select('')
 }
 document.addEventListener('keydown',escape)
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(schedule):null
 observer?.observe(canvas)
 observer?.observe(stage)
 window.addEventListener('resize',schedule)
 function visibility(){
  previousTime=0
  if(document.hidden){preview();clearTimeout(timer);cancelAnimationFrame(frame);frame=0;pointers.clear()}
  else schedule()
 }
 document.addEventListener('visibilitychange',visibility)
 window.addEventListener('scroll',schedule,{passive:true})
 preference.addEventListener('change',schedule)
 function dispose(){
  disposed=true
  clearTimeout(timer)
  window.removeEventListener('scroll',schedule)
  preference.removeEventListener('change',schedule)
  cancelAnimationFrame(frame)
  observer?.disconnect()
  window.removeEventListener('resize',schedule)
  document.removeEventListener('visibilitychange',visibility)
  document.removeEventListener('keydown',escape)
  sky.dispose()
  panel.remove()
 }
 if(pose){
  ;({yaw,pitch,zoom,clock,flow}=pose)
  if(pose.relation&&(['当前配置','观测事件'].includes(pose.relation)||data.edges.some(e=>e.label===pose.relation)))relation.value=pose.relation
  if(pose.center&&data.nodes.some(n=>n.id===pose.center))center=pose.center
  if(projects.some(n=>n.id===center))project.value=center
 }
 if(focusProject&&projects.some(n=>n.id===focusProject))focus(focusProject,hops,false)
 else refresh(!!pose)
 return Object.assign(dispose,{select,focus,setDepth,filter,clear,reveal,pose:()=>({yaw,pitch,zoom,clock,flow,hops,center,relation:relation.value}),relation(name){
  relation.value=name===relation.value?'':name
  refresh(true)
 }})
}
