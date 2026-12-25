'use strict'

// Traverse in either direction for exploration. Keep the recorded direction and label for inspection.
function managerGraphView({nodes,edges},{query='',kind='',relation='',center='',hops=1}={}){
 const index=new Map(nodes.map(n=>[n.id,{...n,links:[]}]))
 const links=[]
 for(const edge of edges){
  if(relation && edge.label!==relation) continue
  const a=index.get(edge.from),b=index.get(edge.to)
  if(!a || !b) continue
  links.push({a,b,label:edge.label})
  a.links.push(b)
  if(a!==b)b.links.push(a)
 }
 const root=index.get(center)
 const near=new Set(root?[root]:[])
 if(root){
  for(const n of root.links) near.add(n)
  if(hops===2) for(const n of new Set(root.links)) for(const next of n.links) near.add(next)
 }
 const term=query.trim().toLowerCase()
 const visible=new Set()
 for(const node of index.values()){
  if(root && !near.has(node)) continue
  if(relation && !node.links.length) continue
  if(kind && kind!==node.kind) continue
  if(term && ![node.label,node.identifier,node.source,node.detail].some(x=>x?.toLowerCase().includes(term))) continue
  visible.add(node)
 }
 const points=[...visible]
 for(const n of points)n.links=[]
 const lines=links.filter(({a,b,label})=>{
  if(!visible.has(a)||!visible.has(b))return false
  a.links.push({node:b,label,out:true})
  if(a!==b)b.links.push({node:a,label,out:false})
  return true
 })
 points.sort((a,b)=>Number(b===root)-Number(a===root)||b.links.length-a.links.length)
 return {points,lines}
}

// A deterministic sunflower distribution in three dimensions. Relax only along
// actual edges, with a tether to each seed so even a dense star stays open.
function managerGraphLayout({points,lines}){
 const count=points.length
 points.forEach((n,i)=>{
  const t=i*2.39996323
  const z=Math.sin(t*1.73)*.66
  const inner=count<80 ? .3 : .03
  const radius=count===2 ? .65 : i===0 ? 0 : inner+(1-inner)*Math.sqrt(i/count)
  const r=radius*Math.sqrt(1-z*z)
  n.x=n.x0=count===2?(i?radius:-radius):r*Math.cos(t)
  n.y=n.y0=count===2?0:r*Math.sin(t)
  n.z=n.z0=radius*z
 })
 for(let k=0;k<6;k++){
  for(const n of points)n.dx=n.dy=n.dz=0
  for(const {a,b} of lines){
   const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z
   a.dx+=x;a.dy+=y;a.dz+=z
   b.dx-=x;b.dy-=y;b.dz-=z
  }
  for(const n of points){
   const f=.19/Math.max(1,n.links.length)
   n.x+=(n.x0-n.x)*.48+n.dx*f
   n.y+=(n.y0-n.y)*.48+n.dy*f
   n.z+=(n.z0-n.z)*.48+n.dz*f
  }
 }
}

function managerGraph({host,data,selected,onSelect,onWorkbench}){
 const palette=new Map([
  ['project',['项目','#ff994b']],['plugin',['插件','#72ccff']],['skill',['技能','#72e3b0']],
  ['agent',['Agent','#bf9fff']],['tool',['工具','#ffd06e']],['mcp',['MCP','#6ce0de']],
  ['hook',['Hook','#ff90b0']],['data',['数据','#99baff']],['template',['模板','#d8ed87']],
  ['script',['脚本','#e0a883']],['asset',['登记工程','#c6d5e5']]
 ])
 const title=k=>palette.get(k)?.[0]||k
 const color=n=>palette.get(n.kind)?.[1]||'#d9dee9'
 const group=k=>'mg-'+(palette.has(k)?k:'other')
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
 if(!data.nodes.length){
  make(panel,'p','sub','当前没有可显示的项目或资源。')
  return ()=>panel.remove()
 }
 const filters=make(panel,'div','mg-filters')
 const search=make(filters,'input')
 search.type='search'
 search.autocomplete='off'
 search.placeholder='搜索名称、编号、来源或说明'
 label(search,search.placeholder)
 search.oninput=refresh
 const project=dropdown(filters,'聚焦项目',()=>{
  if(project.value) focus(project.value,1)
  else clear()
 })
 opt(project,'全部项目','')
 const projects=data.nodes.filter(n=>n.kind==='project')
 for(const n of projects)opt(project,n.label+(n.identifier?' · '+n.identifier:''),n.id)
 project.hidden=!projects.length
 const relation=dropdown(filters,'关系类型',refresh)
 opt(relation,'全部关系','')
 for(const value of new Set(data.edges.map(e=>e.label)))opt(relation,value,value)
 button(filters,'重置',clear)
 const legend=make(panel,'div','mg-legend')
 let kind='',center='',hops=1
 const chips=new Map()
 function chip(k,name){
  const el=button(legend,name,()=>{kind=kind===k?'':k;refresh()})
  if(k){
   const dot=make(el,'span','mg-dot '+group(k),'●')
   dot.setAttribute('aria-hidden','true')
  }
  chips.set(k,el)
 }
 chip('','全部')
 const counts=new Map()
 for(const n of data.nodes)counts.set(n.kind,(counts.get(n.kind)||0)+1)
 for(const [k,num] of counts)chip(k,title(k)+' '+num)
 const scope=make(panel,'div','mg-scope')
 const scopeName=make(scope,'strong')
 const one=button(scope,'一跳',()=>focus(center,1))
 const two=button(scope,'两跳',()=>focus(center,2))
 button(scope,'返回全图',clear)
 const body=make(panel,'div','mg-body')
 const stage=make(body,'div','mg-stage')
 const canvas=make(stage,'canvas')
 canvas.tabIndex=0
 label(canvas,'三维关联网络。方向键旋转，加减键缩放。可在节点列表中选择。')
 let ctx
 try{ctx=canvas.getContext('2d')}catch{}
 if(!ctx) stage.classList.add('mg-list-only')
 const empty=make(stage,'p','mg-empty')
 const stats=make(stage,'small','mg-count')
 stats.setAttribute('role','status')
 const camera=make(stage,'div','mg-camera')
 label(button(camera,'−',()=>zoomBy(.8)),'缩小')
 const ratio=button(camera,'100%',resetCamera)
 label(ratio,'恢复初始视角')
 label(button(camera,'＋',()=>zoomBy(1.25)),'放大')
 const help=make(stage,'small','mg-help','拖动旋转 · 滚轮或双指缩放 · 点选查看关联')
 const info=make(body,'div','mg-info')
 const picker=dropdown(info,'选择节点',()=>select(picker.value))
 const detail=make(info,'div','mg-detail')

 let view,current,hover,frame=0,disposed=false,labels=[]
 let yaw=0,pitch=0,zoom=1
 function clear(){
  center=''
  kind=search.value=relation.value=project.value=''
  refresh()
 }
 function focus(id,distance){
  center=id
  selected=id
  hops=distance
  kind=search.value=relation.value=''
  project.value=projects.some(n=>n.id===id)?id:''
  refresh()
 }
 function refresh(){
  labels=[]
  view=managerGraphView(data,{query:search.value,kind,relation:relation.value,center,hops})
  managerGraphLayout(view)
  const {points,lines}=view
  for(const [k,el] of chips)el.setAttribute('aria-pressed',String(k===kind))
  scope.hidden=!center
  scopeName.textContent='聚焦 · '+(data.nodes.find(n=>n.id===center)?.label||'')
  one.setAttribute('aria-pressed',String(hops===1))
  two.setAttribute('aria-pressed',String(hops===2))
  picker.replaceChildren()
  const list=document.createDocumentFragment()
  for(const n of points)opt(list,title(n.kind)+' · '+n.label,n.id)
  picker.append(list)
  picker.hidden=!points.length
  stats.textContent=points.length+' 个节点 · '+lines.length+' 条关系'
  canvas.hidden=camera.hidden=help.hidden=!ctx||!points.length
  empty.hidden=!canvas.hidden
  empty.textContent=points.length?'浏览器无法绘图。请从列表中选择节点，查看它的关联。':'没找到匹配项。换个关键词或重置筛选试试。'
  resetCamera()
  select(selected)
 }
 function select(id){
  current=view.points.find(n=>n.id===id)||view.points[0]
  info.scrollTop=0
  detail.replaceChildren()
  hover=null
  if(current){
   const node=current
   picker.value=selected=node.id
   onSelect(node.id)
   make(detail,'small','mg-source '+group(node.kind),title(node.kind)+(node.source?' · '+node.source:''))
   make(detail,'h3','',node.label)
   if(node.identifier)make(detail,'small','','编号 · '+node.identifier)
   if(node.detail)make(detail,'p','sub',node.detail)
   const actions=make(detail,'div','mg-actions')
   button(actions,'在工作台查看',()=>onWorkbench(node.id)).className='accent'
   if(center!==node.id)button(actions,'聚焦此项',()=>focus(node.id,1))
   make(detail,'strong','mg-heading',node.links.length?'当前图中的直接关联 · '+node.links.length:'当前图中没有直接关联')
   const links=make(detail,'div','mg-links')
   function more(start){
    for(const {node:other,label:word,out} of node.links.slice(start,start+40)){
     const el=button(links,'',()=>{select(other.id);picker.focus({preventScroll:true})})
     el.className=group(other.kind)
     el.onpointerenter=()=>{hover=other;schedule()}
     el.onpointerleave=()=>{hover=null;schedule()}
     el.onfocus=el.onpointerenter
     el.onblur=el.onpointerleave
     make(el,'small','',(out?'→ ':'← ')+word+' · '+title(other.kind))
     make(el,'span','',other.label)
    }
    if(start+40<node.links.length){
     const next=button(links,'查看更多',()=>{next.remove();more(start+40)})
    }
   }
   more(0)
  }else button(detail,'清除筛选',clear)
  schedule()
 }
 function schedule(){
  if(!disposed && !frame && !document.hidden && ctx && !canvas.hidden)frame=requestAnimationFrame(draw)
 }
 function resetCamera(){yaw=pitch=0;zoom=1;zoomBy(1)}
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
 // Guide rings stay fixed to the viewport. The small axis indicator follows the camera.
 function guides(w,h,sx,cx,sy,cy){
  ctx.save()
  ctx.translate(w/2,h/2)
  const rx=w*.452,ry=h*.444
  ctx.lineWidth=1
  ctx.strokeStyle='#6ce0de21'
  ctx.beginPath()
  ctx.ellipse(0,0,rx,ry,0,0,Math.PI*2)
  ctx.stroke()
  ctx.beginPath()
  for(let i=0;i<96;i++){
   const t=i*Math.PI/48,x=Math.cos(t),y=Math.sin(t),len=i%8?3:8
   ctx.moveTo(x*(rx+3),y*(ry+3))
   ctx.lineTo(x*(rx+3+len),y*(ry+3+len))
  }
  ctx.strokeStyle='#96ddf03d'
  ctx.stroke()
  ctx.setLineDash([3,7])
  ctx.strokeStyle='#84e0ff20'
  for(const r of [.36,.7]){
   ctx.beginPath()
   ctx.ellipse(0,0,rx*r,ry*r,0,0,Math.PI*2)
   ctx.stroke()
  }
  ctx.restore()
  if(w<420)return
  ctx.save()
  ctx.translate(w-47,46)
  ctx.font='11px Consolas,monospace'
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  const axes=[[cx,sx*sy,-sx*cy,'#ff994b','X'],[0,-cy,-sy,'#6ce0de','Y'],[sx,-cx*sy,cx*cy,'#a99cff','Z']]
  for(const [x,y,z,ink,name] of axes.sort((a,b)=>a[2]-b[2])){
   ctx.strokeStyle=ctx.fillStyle=ink
   ctx.globalAlpha=.78+z*.2
   ctx.lineWidth=1.5
   ctx.beginPath()
   ctx.moveTo(0,0)
   ctx.lineTo(x*21,y*21)
   ctx.stroke()
   ctx.beginPath()
   ctx.arc(x*21,y*21,2.3,0,Math.PI*2)
   ctx.fill()
   if(Math.abs(z)<.9)ctx.fillText(name,x*32,y*32)
  }
  ctx.restore()
 }
 function draw(){
  frame=0
  if(disposed||canvas.hidden||document.hidden)return
  const w=canvas.clientWidth,h=canvas.clientHeight
  if(!w||!h)return
  const density=Math.min(window.devicePixelRatio||1,2)
  const width=Math.round(w*density),height=Math.round(h*density)
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
  ctx.setTransform(density,0,0,density,0,0)
  ctx.clearRect(0,0,w,h)
  const {points,lines}=view
  const anchor=hover||current
  const friends=new Set(anchor.links.map(l=>l.node))
  const sx=Math.sin(yaw),cx=Math.cos(yaw),sy=Math.sin(pitch),cy=Math.cos(pitch)
  guides(w,h,sx,cx,sy,cy)
  const size=points.length>600?2.1:points.length>150?3.2:5
  const reach=Math.max(.56,...points.map(n=>Math.hypot(n.x,n.y,n.z)))
  const scale=zoom*.422/reach
  for(const n of points){
   const x=n.x*cx+n.z*sx,z=n.z*cx-n.x*sx
   n.depth=z*cy+n.y*sy
   const perspective=3.6/(3.6-n.depth)
   n.px=w/2+x*scale*perspective*w
   n.py=h/2+(n.y*cy-z*sy)*scale*perspective*h
   n.r=(size+Math.min(size,Math.sqrt(n.links.length)*.85)+(n===anchor?2:0))*perspective
   n.visible=n.px>=0&&n.px<=w&&n.py>=0&&n.py<=h
  }
  // Zoom towards the selected point. Rotation remains around the whole graph at 100%.
  if(zoom>1){
   const dx=(current.px-w/2)*(1-1/zoom),dy=(current.py-h/2)*(1-1/zoom)
   for(const n of points){
    n.px-=dx;n.py-=dy
    n.visible=n.px>=0&&n.px<=w&&n.py>=0&&n.py<=h
   }
  }
  const ordered=points.slice().sort((a,b)=>a.depth-b.depth)
  function edges(active,alpha,stroke){
   ctx.beginPath()
   for(const {a,b} of lines){
    if((a===anchor||b===anchor)!==active)continue
    ctx.moveTo(a.px,a.py)
    ctx.lineTo(b.px,b.py)
   }
   ctx.strokeStyle=stroke
   ctx.lineWidth=active?1.7:1
   ctx.globalAlpha=alpha
   ctx.stroke()
  }
  edges(false,Math.min(.4,96/Math.max(1,lines.length)),'#79bada')
  // Isolate the selected links. Arrowheads retain the recorded direction.
  if(friends.size>100)edges(true,.35,color(anchor))
  else for(const {node:n,out} of anchor.links){
   const a=out?anchor:n,b=out?n:anchor
   const dx=b.px-a.px,dy=b.py-a.py,d=Math.hypot(dx,dy)
   if(d<1)continue
   const gradient=ctx.createLinearGradient(a.px,a.py,b.px,b.py)
   gradient.addColorStop(0,color(a))
   gradient.addColorStop(1,color(b))
   ctx.strokeStyle=gradient
   ctx.beginPath()
   ctx.moveTo(a.px,a.py)
   ctx.lineTo(b.px,b.py)
   ctx.globalAlpha=.12
   ctx.lineWidth=6
   ctx.stroke()
   ctx.globalAlpha=.97
   ctx.lineWidth=1.6
   ctx.stroke()
   if(d>68 && friends.size<=32){
    const x=a.px+dx*.62,y=a.py+dy*.62
    ctx.fillStyle='#f9fbff'
    ctx.beginPath()
    ctx.moveTo(x+dx*4/d,y+dy*4/d)
    ctx.lineTo(x-(dx*4+dy*3)/d,y-(dy*4-dx*3)/d)
    ctx.lineTo(x-(dx*4-dy*3)/d,y-(dy*4+dx*3)/d)
    ctx.fill()
   }
  }
  function dot(n){
   if(!n.visible)return
   const primary=n===anchor||n===current
   const hot=primary||friends.has(n)
   const ink=color(n)
   if(primary||size>=4||(hot&&friends.size<70)){
    const radius=n.r*(primary?4.6:3.4)
    const glow=ctx.createRadialGradient(n.px,n.py,0,n.px,n.py,radius)
    glow.addColorStop(0,ink)
    glow.addColorStop(.3,ink+'75')
    glow.addColorStop(1,ink+'00')
    ctx.globalAlpha=primary ? .95 : hot ? .72 : .4
    ctx.fillStyle=glow
    ctx.fillRect(n.px-radius,n.py-radius,radius*2,radius*2)
   }
   ctx.globalAlpha=hot?1:Math.max(.32,(size<3 ? .55 : .78)+n.depth*.28)
   ctx.beginPath()
   ctx.arc(n.px,n.py,n.r,0,Math.PI*2)
   ctx.fillStyle=ink
   ctx.fill()
   if(size>=4||primary){
    ctx.globalAlpha=hot ? .92 : .58
    ctx.fillStyle='#ffffff'
    ctx.beginPath()
    ctx.arc(n.px,n.py,n.r*.34,0,Math.PI*2)
    ctx.fill()
    ctx.strokeStyle=ink
    ctx.lineWidth=1
    ctx.globalAlpha=hot ? .68 : .26
    ctx.beginPath()
    ctx.arc(n.px,n.py,n.r+3,0,Math.PI*2)
    ctx.stroke()
   }
   if(primary){
    ctx.globalAlpha=1
    ctx.strokeStyle='#fff'
    ctx.lineWidth=1.5
    ctx.beginPath()
    ctx.arc(n.px,n.py,n.r+5,0,Math.PI*2)
    ctx.stroke()
    ctx.strokeStyle=ink
    ctx.lineWidth=2.4
    for(let i=0;i<4;i++){
     const angle=i*Math.PI/2
     ctx.beginPath()
     ctx.arc(n.px,n.py,n.r+10,angle-.38,angle+.38)
     ctx.stroke()
    }
   }
  }
  for(const n of ordered)if(n!==anchor&&n!==current)dot(n)
  if(current!==anchor)dot(current)
  dot(anchor)
  ctx.globalAlpha=1
  ctx.font='13px "Segoe UI","Microsoft YaHei",sans-serif'
  ctx.textBaseline='middle'
  labels=[]
  const boxes=[{x:0,y:0,right:175,bottom:42},{x:w-86,y:0,right:w,bottom:w>=420?86:0},{x:0,y:h-40,right:w,bottom:h}]
  const limit=Math.max(6,Math.min(size<3?12:30,Math.floor(w*h/15500)))
  const candidates=new Set([anchor,current,...friends,...points])
  let measured=0
  for(const n of candidates){
   if(!n.visible)continue
   if(boxes.length>=limit+2||++measured>limit*5)break
   const text=Array.from(n.label)
   const max=w<500?12:20
   const name=text.length>max?text.slice(0,max).join('')+'…':n.label
   const length=ctx.measureText(name).width+12
   if(length>w-12)continue
   const left=Math.min(w-length-5,Math.max(5,n.px-length/2))
   const pad=n.r+((n===anchor||n===current)?15:7)
   const slots=[[left,n.py+pad],[left,n.py-pad-22],[n.px+pad,n.py-11],[n.px-pad-length,n.py-11]]
   // Prefer the far side of each neighbor, away from the highlighted edge.
   if(friends.has(n)){
    if(n.py<anchor.py)slots.reverse()
    if(Math.abs(n.px-anchor.px)>Math.abs(n.py-anchor.py)){
     const preferred=n.px<anchor.px?n.px-pad-length:n.px+pad
     slots.unshift([preferred,n.py-11])
    }
   }
   for(const [x,y] of slots){
    const right=x+length,bottom=y+22
    if(x<4||y<4||right>w-4||bottom>h-4)continue
    if(boxes.some(b=>x<b.right+4&&right>b.x-4&&y<b.bottom+3&&bottom>b.y-3))continue
    if(n!==anchor&&n!==current&&points.length<180&&points.some(p=>p!==n&&p.px+p.r>x&&p.px-p.r<right&&p.py+p.r>y&&p.py-p.r<bottom))continue
    boxes.push({x,y,right,bottom})
    labels.push({x,y,right,bottom,node:n})
    ctx.fillStyle=n===anchor?color(n):'#0e121be8'
    ctx.fillRect(x,y,length,22)
    ctx.fillStyle=color(n)
    ctx.fillRect(x,y,2,22)
    ctx.fillStyle=n===anchor?'#0d0d12':'#ecf1fb'
    ctx.fillText(name,x+6,y+11)
    break
   }
  }
 }
 function hit(e){
  const bounds=canvas.getBoundingClientRect()
  let best,distance=Infinity
  for(const n of view.points){
   if(!n.visible)continue
   const d=Math.hypot(e.clientX-bounds.left-n.px,e.clientY-bounds.top-n.py)
   if(d<=Math.max(e.pointerType==='touch'?20:12,n.r+3)&&d<distance){distance=d;best=n}
  }
  const x=e.clientX-bounds.left,y=e.clientY-bounds.top
  const text=labels.find(box=>x>=box.x&&x<=box.right&&y>=box.y&&y<=box.bottom)
  return text?.node||best
 }
 const pointers=new Map()
 let moved=false
 function gap(){
  const [a,b]=pointers.values()
  return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))
 }
 canvas.onpointerdown=e=>{
  if(e.button!==0)return
  canvas.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
  moved=pointers.size>1
  hover=null
  schedule()
 }
 canvas.onpointermove=e=>{
  const p=pointers.get(e.pointerId)
  if(!p){
   if(pointers.size||e.pointerType==='touch')return
   const target=hit(e)
   if(hover!==target){hover=target;canvas.classList.toggle('mg-hit',!!target);schedule()}
   return
  }
  const dx=e.clientX-p.x,dy=e.clientY-p.y
  if(!moved&&Math.hypot(dx,dy)<4)return
  moved=true
  const before=pointers.size>=2?gap():0
  p.x=e.clientX;p.y=e.clientY
  if(before)zoomBy(gap()/before)
  else rotate(dx*.008,-dy*.008)
 }
 canvas.onpointerup=e=>{
  if(pointers.delete(e.pointerId)&&!moved){
   const n=hit(e)
   if(n)select(n.id)
  }
 }
 canvas.onlostpointercapture=canvas.onpointercancel=e=>pointers.delete(e.pointerId)
 canvas.onpointerleave=()=>{hover=null;canvas.classList.remove('mg-hit');schedule()}
 canvas.addEventListener('wheel',e=>{
  if(e.ctrlKey||e.metaKey)return
  e.preventDefault()
  zoomBy(Math.exp(-Math.sign(e.deltaY)*.115))
 },{passive:false})
 canvas.onkeydown=e=>{
  if(e.ctrlKey||e.metaKey||e.altKey)return
  const keys=new Map([
   ['ArrowLeft',()=>rotate(-.16,0)],['ArrowRight',()=>rotate(.16,0)],
   ['ArrowUp',()=>rotate(0,.16)],['ArrowDown',()=>rotate(0,-.16)],
   ['+',()=>zoomBy(1.2)],['=',()=>zoomBy(1.2)],['-',()=>zoomBy(1/1.2)],['0',resetCamera]
  ])
  if(keys.has(e.key)){e.preventDefault();keys.get(e.key)()}
 }
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(schedule):null
 observer?.observe(canvas)
 window.addEventListener('resize',schedule)
 function visibility(){
  if(document.hidden){cancelAnimationFrame(frame);frame=0;pointers.clear()}
  else schedule()
 }
 document.addEventListener('visibilitychange',visibility)
 refresh()
 return ()=>{
  disposed=true
  cancelAnimationFrame(frame)
  observer?.disconnect()
  window.removeEventListener('resize',schedule)
  document.removeEventListener('visibilitychange',visibility)
  panel.remove()
 }
}
