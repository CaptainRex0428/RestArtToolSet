'use strict'
// The offline reader shares the Sync template’s text parser and local renderers.
function parsePresentation(value) {
  if (typeof value!=='string') return null
  const match = /^\[hub:(prompt|article|solution|workflow|render:eye)\]\r?\n/.exec(value)
  if (!match) return null
  const body = value.slice(match[0].length)
  if (!body.trim() || (match[1]==='workflow'&&!parseWorkflow(body))) return null
  return {kind:match[1].split(':')[0], body}
}

// BEGIN HUB WORKFLOW CONTRACT
function parseWorkflow(text) {
  if(typeof text!=='string'||text.length>5985||/\\|:\/\/|www\.|[<>\u202a-\u202e\u2066-\u2069]/i.test(text))return null
  let flow
  try{flow=JSON.parse(text)}catch{return null}
  const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
    Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k))
  const plain=s=>typeof s==='string'&&s.length>0&&s.trim()===s&&!/[\x00-\x1f\x7f]/.test(s)
  const id=s=>plain(s)&&/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(s)
  const unique=a=>Array.isArray(a)&&a.every(plain)&&new Set(a).size===a.length
  const fields=['title','version','status','trigger','input','output','source']
  if(!exact(flow,['schema','id',...fields,'dependencies','steps'])||flow.schema!==1||
    !id(flow.id)||!fields.every(k=>plain(flow[k]))||!/^\d+\.\d+\.\d+$/.test(flow.version)||
    !['reference','checked','verified'].includes(flow.status)||!unique(flow.dependencies)||
    !Array.isArray(flow.steps)||!flow.steps.length||flow.steps.length>32)return null
  // Escapes are outside the portable body grammar. Count keys before JSON.parse hides duplicates.
  if((text.match(/"[^"]*"\s*:?/g)||[]).filter(s=>s.endsWith(':')).length!==11+5*flow.steps.length)return null
  const seen=new Set()
  for(const step of flow.steps){
    if(!exact(step,['id','name','detail','after','failure'])||!id(step.id)||seen.has(step.id)||
      ![step.name,step.detail,step.failure].every(plain)||!unique(step.after)||!step.after.every(k=>seen.has(k)))return null
    seen.add(step.id)
  }
  return flow
}
// END HUB WORKFLOW CONTRACT
function splitBlocks(body) {
  const blocks = []
  let lines = [], code = false
  function flush() {
    if (lines.length) blocks.push({type:code?'code':'p',text:lines.join('\n')})
    lines = []
  }
  for (const line of body.split(/\r?\n/)) {
    if (code) {
      if (line.trim() === '```') { flush(); code = false }
      else lines.push(line)
      continue
    }
    const heading = /^(#{2,3}) +(.+)/.exec(line)
    if (/^```[\w.+-]*\s*$/.test(line)) { flush(); code = true }
    else if (heading) {
      flush()
      blocks.push({type:heading[1].length===2?'h2':'h3',text:heading[2]})
    } else if (line.startsWith('- ')) {
      flush()
      if (blocks.at(-1)?.type !== 'ul') blocks.push({type:'ul',items:[]})
      blocks.at(-1).items.push(line.slice(2))
    } else if (!line.trim()) flush()
    else lines.push(line)
  }
  flush()
  return blocks
}

// The same procedural iris is shared by both methods. Only the specular term differs.
// Coordinates are orthographic, view direction +Z. Angles in degrees, roughness 0.06..0.6.
function drawEye(canvas, angle, roughness, curved) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width, h = canvas.height, image = ctx.createImageData(w,h)
  const data = image.data, phi = angle*Math.PI/180
  const lx = .92*Math.sin(phi), ly = -.392, lz = .92*Math.cos(phi)
  const length = Math.hypot(lx,ly,lz+1)
  const exp = 2/(roughness*roughness)
  for (let j=0; j<h; j++) for (let i=0; i<w; i++) {
    const x = (2*i-w)/(.86*h), y = (2*j-h)/(.86*h)
    const r = Math.sqrt(x*x+y*y)
    if (r>=1) continue
    const z = Math.sqrt(1-r*r), a = Math.atan2(y,x)
    const diffuse = .26+.74*Math.max(0,x*lx+y*ly+z*lz)
    const nh = Math.max(0,(x*lx+y*ly+z*(lz+1))/length)
    const spec = curved ? 1.35*Math.pow(nh,exp)
      : 1.35*Math.exp(-((x+.245)**2+(y+.295)**2)/(roughness*roughness))
    const ring = r/.735
    let R = 158, G = 149, B = 144
    if (ring<1) {
      const veins = .5+.21*Math.sin(93*a+8*r)+.16*Math.sin(201*a-6*Math.sin(3*a+r*4))+.13*Math.cos(317*a+12*r)
      const pigment = (.25+veins)*Math.min(1,(1-ring)*7)*Math.min(1,Math.max(0,ring-.32)*12)
      const warm = Math.exp(-((ring-.49)**2)/.014)
      R = 9+(62+108*warm)*pigment
      G = 14+(128-20*warm)*pigment
      B = 20+(143-75*warm)*pigment
      if (ring<.32) { R=3; G=5; B=8 }
    }
    const edge = .2+.8*Math.sqrt(z)
    const k = 4*(j*w+i)
    data[k]=R*diffuse*edge+244*spec
    data[k+1]=G*diffuse*edge+250*spec
    data[k+2]=B*diffuse*edge+255*spec
    data[k+3]=Math.min(255,(1-r)*h*110)
  }
  ctx.putImageData(image,0,0)
}

function eyeDemo(){
 const demo=node('div','','eyes'),bar=node('div','','row'),reset=node('button','重置')
 bar.append(node('h2','眼睛高光对比'),reset)
 const pair=node('div','','pair'),controls=node('div','','pair settings')
 function panel(id,label){
  const figure=node('figure'),canvas=node('canvas'),caption=node('figcaption')
  canvas.width=canvas.height=288
  canvas.setAttribute('role','img')
  canvas.setAttribute('aria-label',id+' · '+label)
  caption.append(node('span',id),label)
  figure.append(canvas,caption)
  pair.append(figure)
  return canvas
 }
 const fixed=panel('EYE-001','固定光斑'),curved=panel('EYE-002','球面高光')
 function slider(id,title,min,max,step,initial,unit){
  const label=node('label',title),input=node('input'),value=node('output')
  Object.assign(input,{type:'range',id,min,max,step,value:initial})
  label.htmlFor=id
  value.setAttribute('for',id)
  function update(){
   value.textContent=input.valueAsNumber.toFixed(step<1?2:0)+unit
   input.setAttribute('aria-valuetext',value.textContent)
  }
  input.oninput=()=>{update();schedule()}
  label.append(value,input)
  controls.append(label)
  return {read:()=>input.valueAsNumber,reset:()=>{input.value=initial;update()}}
 }
 let frame
 function schedule(){
  if(frame)return
  frame=requestAnimationFrame(()=>{
   frame=0
   if(!demo.isConnected)return
   drawEye(fixed,angle.read(),roughness.read(),false)
   drawEye(curved,angle.read(),roughness.read(),true)
  })
 }
 const angle=slider('eyeAngle','光源角度',-70,70,1,36,'°')
 const roughness=slider('eyeRoughness','粗糙度',.06,.6,.01,.13,'')
 reset.onclick=()=>{angle.reset();roughness.reset();schedule()}
 demo.append(bar,pair,controls,node('p','改变光源角度，观察两种高光的位置。调大粗糙度，高光范围会变宽。','muted'))
 reset.onclick()
 return demo
}
function promptPanel(body){
 const panel=node('div','','prompt'),bar=node('div','','row'),copy=node('button','复制提示词')
 const text=node('p',body),feedback=node('span')
 feedback.setAttribute('role','status')
 copy.onclick=async()=>{
  try{
   await navigator.clipboard.writeText(body)
   feedback.textContent='已复制'
  }catch{
   if(!panel.isConnected)return
   const range=document.createRange()
   range.selectNodeContents(text)
   const selection=window.getSelection()
   selection.removeAllRanges()
   selection.addRange(range)
   feedback.textContent='已选中，请手动复制'
  }
 }
 bar.append(node('strong','提示词'),feedback,copy)
 panel.append(bar,text)
 return panel
}
// BEGIN HUB WORKFLOW PANEL
function workflowPanel(flow,node){
 const root=node('section','','hub-flow')
 root.setAttribute('aria-label',flow.title)
 const states={reference:'参考方案',checked:'已检查结构',verified:'已验证运行'}
 const meta=node('div','','flow-meta')
 meta.append(node('b',states[flow.status]),node('span','v'+flow.version),node('span',flow.steps.length+' 步'))
 const facts=node('dl')
 for(const [key,value] of [['触发条件',flow.trigger],['输入',flow.input],['输出',flow.output],
    ['所需资源',flow.dependencies.join('、')||'无'],['来源',flow.source]])facts.append(node('dt',key),node('dd',value))
 root.append(meta,facts)
 const positions=new Map(),levels=[]
 flow.steps.forEach((step,i)=>{
  const depth=Math.max(0,...step.after.map(k=>positions.get(k).depth+1))
  const label=String(i+1).padStart(2,'0')+' '+step.name
  positions.set(step.id,{depth,label})
  const card=node('div','','flow-card')
  const parents=step.after.map(k=>positions.get(k).label)
  card.append(node('small',parents.length?'前置步骤 · '+parents.join('、'):'起点'),
    node('strong',label),node('p',step.detail),node('div','异常处理 · '+step.failure,'flow-error'))
  ;(levels[depth]??=[]).push(card)
 })
 for(const [i,cards] of levels.entries()){
  const row=node('div','','flow-row')
  row.append(...cards)
  root.append(node('div',(i?'↓　':'')+'第 '+(i+1)+' 层'+(cards.length>1?'　可并行':''),'flow-level'),row)
 }
 const raw=JSON.stringify(flow,null,2)
 const details=node('details'),pre=node('pre',raw)
 details.append(node('summary','查看参考 JSON'),pre)
 const actions=node('div','','flow-actions'),status=node('span')
 status.setAttribute('role','status')
 const copy=node('button','复制 JSON'),save=node('button','下载 JSON')
 copy.type=save.type='button'
 copy.onclick=async()=>{
  try{await navigator.clipboard.writeText(raw);status.textContent='已复制'}
  catch{details.open=true;status.textContent='请选中下方文本手动复制'}
 }
 save.onclick=()=>{
  const link=node('a')
  link.href=URL.createObjectURL(new Blob([raw],{type:'application/json'}))
  link.download=flow.id+'.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
 }
 actions.append(copy,save,status)
 root.append(node('p','可下载这份 JSON 作为改写底稿。页面不会执行流程，文件也不能直接导入 n8n。','flow-note'),actions,details)
 return root
}
// END HUB WORKFLOW PANEL
function presentation(body){
 const format=parsePresentation(body)
 if(format?.kind==='workflow')return workflowPanel(parseWorkflow(format.body),node)
 if(!format)return node('p',body,'body')
 const article=node('div','','prose')
 if(format.kind==='prompt'){
  article.append(promptPanel(format.body))
  return article
 }
 if(format.kind==='render')article.append(eyeDemo())
 for(const block of splitBlocks(format.body)){
  if(block.type==='ul'){
   const list=node('ul')
   for(const item of block.items)list.append(node('li',item))
   article.append(list)
  }else if(block.type==='code'){
   const pre=node('pre')
   pre.append(node('code',block.text))
   article.append(pre)
  }else article.append(node(block.type,block.text))
 }
 return article
}

// BEGIN LOCAL CATALOG
const names={workflow:'工作流',prompt:'提示词',article:'文章',solution:'解决方案',render:'交互演示',knowledge:'知识条目',note:'项目记录',asset:'资产'}
const notes={decision:'决策',progress:'进展',fix:'修复',test:'测试',blocker:'阻碍'}
const title=r=>r.type==='note'?(notes[r.kind]||'记录')+' · '+r.summary:r.title
const form=r=>parsePresentation(r.body||'')?.kind||r.type
const key=(r,id=r.knowledgeId)=>r.projectId+'/'+id
const normalize=value=>value.normalize('NFKC').toLowerCase()
function catalog(items){
 const found=new Map(),chains=new Map(),rows=[],incoming=new Map(),search=new Map()
 for(const r of items){
  found.set(r.id,r)
  if(r.type!=='knowledge'){rows.push(r);continue}
  if(!chains.has(key(r)))chains.set(key(r),[])
  chains.get(key(r)).push(r)
 }
 for(const chain of chains.values()){
  chain.sort((a,b)=>b.version-a.version)
  const r=chain[0]
  rows.push(r)
  for(const ref of r.related){
   const dest=key(r,ref)
   if(!incoming.has(dest))incoming.set(dest,[])
   incoming.get(dest).push(r)
  }
 }
 rows.sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||'')||title(a).localeCompare(title(b),'zh-CN'))
 for(const r of rows)search.set(r.id,normalize([title(r),r.projectId,r.knowledgeId,r.id,r.summary,r.body,r.section,
   r.scenario,r.assetType,names[form(r)],...r.capabilities,...r.related].join(' ')))
 return {found,chains,rows,incoming,search}
}
function matches(db,filters,keyword){
 const terms=normalize(keyword.trim()).split(/\s+/)
 return db.rows.filter(r=>Object.entries(filters).every(([k,v])=>!v||(db.dimension?db.dimension(r,k):k==='form'?form(r):r[k])===v)&&
  terms.every(t=>db.search.get(r.id).includes(t)))
}
// END LOCAL CATALOG

const $=id=>document.getElementById(id)
const node=(tag,text='',cls='')=>{const el=document.createElement(tag);el.className=cls;el.textContent=text;return el}
// BEGIN HUB DIRECTORY
function workbench(rows,catalog,label,href,refresh){
 const meta=new Map(catalog.entries.map(e=>[e.id,e]))
 const byKey=new Map(),edges=new Map(),active=new Map(),saved=new Set(),expanded=new Set()
 let mode='知识工作台',axis='方向',branch=[],recent=[]
 const data=r=>r.entry||r
 const idOf=(r,id=data(r).knowledgeId)=>r.projectId+'/'+id
 for(const r of rows)if(data(r).type==='knowledge')byKey.set(idOf(r),r)
 const current=r=>data(r).type==='knowledge'?byKey.get(idOf(r))||r:r
 function connect(a,b){
  if(!edges.has(a.id))edges.set(a.id,new Set())
  edges.get(a.id).add(b)
 }
 for(const r of rows)for(const ref of data(r).related||[]){
  const other=byKey.get(idOf(r,ref))
  if(other){connect(r,other);connect(other,r)}
 }
 function trail(r){
  const m=meta.get(r.id)
  return [...new Set((axis==='项目'?[m.project,m.topic,m.series]:axis==='类型'?[m.section,m.assetType,m.format]:[m.scenario,m.topic,m.series]).filter(Boolean))]
 }
 const paths=['M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z','M17 17l5 5M18 10A8 8 0 1 1 2 10a8 8 0 0 1 16 0','M6 3h12v18l-6-4-6 4z','M3 12a9 9 0 1 0 3-7L3 8M3 3v5h5M12 7v5l4 2','M6 18l6-12 6 12H6M9 5a3 3 0 1 0 6 0 3 3 0 0 0-6 0M3 18a3 3 0 1 0 6 0 3 3 0 0 0-6 0M15 18a3 3 0 1 0 6 0 3 3 0 0 0-6 0']
 const groups=new Map()
 const compact=matchMedia('(max-width:820px)')
 let treeOpen=!compact.matches
 const choices=$('choices')
 choices.open=!compact.matches
 compact.onchange=()=>{choices.open=treeOpen=!compact.matches;refresh()}
 const select=path=>{branch=path;if(compact.matches)treeOpen=false;refresh()}
 for(const t of catalog.tags){
  if(!groups.has(t.group))groups.set(t.group,[])
  groups.get(t.group).push(t)
 }
 function button(text,pressed,action){
  const b=node('button',text)
  b.type='button'
  b.setAttribute('aria-pressed',String(pressed))
  b.onclick=action
  return b
 }
 function reset(){active.clear();branch=[];mode='知识工作台'}
 function filter(list){
  const subset=list.filter(r=>{
   if(mode==='我的收藏'&&!saved.has(r.id)||mode==='最近阅读'&&!recent.includes(r.id)||mode==='关联网络'&&!edges.has(r.id))return false
   if(!branch.every((v,i)=>trail(r)[i]===v))return false
   const tags=meta.get(r.id).tags
   return [...active.values()].every(group=>!group.size||tags.some(t=>group.has(t)))
  })
  if(mode==='最近阅读')subset.sort((a,b)=>recent.indexOf(a.id)-recent.indexOf(b.id))
  return subset
 }
 function draw(){
  const host=$('directory'),offset=host.scrollTop,treeOffset=host.querySelector('.tree')?.scrollTop||0
  const tools=node('div','','tools')
  for(const name of ['知识工作台','搜索资料','我的收藏','最近阅读','关联网络']){
   tools.append(button(name,mode===name,()=>{
    mode=name
    if(compact.matches)treeOpen=false
    refresh()
    if(name==='搜索资料')$('search').focus()
   }))
  }
  Array.from(tools.children).forEach((btn,i)=>{
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
   const line=document.createElementNS(svg.namespaceURI,'path')
   line.setAttribute('d',paths[i])
   svg.setAttribute('viewBox','0 0 24 24')
   svg.setAttribute('aria-hidden','true')
   svg.append(line);btn.prepend(svg)
  })
  const tabs=node('div','','switches')
  for(const name of ['方向','项目','类型'])tabs.append(button(name,name===axis,()=>{axis=name;branch=[];refresh()}))
  const tree=node('div','','tree')
  tree.append(button('全部条目 · '+rows.length,!branch.length,()=>select([])))
  function level(parent,list,path){
   const buckets=new Map()
   for(const row of list){
    const title=trail(row)[path.length]
    if(!title){
     const a=node('a',label(row))
     a.href=href(row);parent.append(a)
     continue
    }
    if(!buckets.has(title))buckets.set(title,[])
    buckets.get(title).push(row)
   }
   for(const [name,items] of buckets){
    const next=[...path,name],key=JSON.stringify([axis,...next]),open=expanded.has(key)
    const outline=node('div','','outline')
    const b=button(open?'▾':'▸',open,()=>{
     if(open)expanded.delete(key);else expanded.add(key)
     refresh()
    })
    b.className='twisty';b.setAttribute('aria-label',(open?'收起':'展开')+name)
    b.setAttribute('aria-expanded',String(open))
    outline.append(b,button(name+' · '+items.length,JSON.stringify(next)===JSON.stringify(branch),()=>select(next)))
    parent.append(outline)
    if(open){
     const child=node('div')
     level(child,items,next);parent.append(child)
    }
   }
  }
  level(tree,rows,[])
  const pane=node('details')
  pane.open=treeOpen
  pane.ontoggle=()=>{if(pane.isConnected)treeOpen=pane.open}
  pane.append(node('summary','知识库目录'+(compact.matches?' · '+(branch.at(-1)||axis):'')),tabs,tree)
  host.replaceChildren(tools,pane)
  const count=Array.from(choices.querySelectorAll('select')).filter(s=>s.value).length
  choices.querySelector('summary').textContent='筛选'+(count?' · 已选 '+count+' 项':'')
  host.scrollTop=offset
  tree.scrollTop=treeOffset
  const tags=$('tagGroups')
  tags.replaceChildren()
  const visible=new Set(rows.flatMap(r=>meta.get(r.id).tags))
  for(const [group,options] of groups){
   const choices=options.filter(t=>visible.has(t.id))
   if(!choices.length)continue
   const line=node('div'),picked=active.get(group)||new Set()
   line.append(node('b',group))
   for(const t of choices)line.append(button(t.label,picked.has(t.id),()=>{
    if(picked.has(t.id))picked.delete(t.id);else picked.add(t.id)
    active.set(group,picked);refresh()
   }))
   tags.append(line)
  }
  $('facets').hidden=!tags.childElementCount
  const n=[...active.values()].reduce((n,g)=>n+g.size,0)
  $('facetLabel').textContent='标签筛选'+(n?' · 已选 '+n+' 项':'')+'（同组任选，不同组需同时满足）'
  $('viewNote').textContent=mode==='我的收藏'||mode==='最近阅读'?'收藏和阅读记录只保留在当前页面，关闭或刷新后会清空。':mode==='关联网络'?'点击条目下方的链接，沿着引用关系继续阅读。':''
  return {name:[mode,...branch].join(' / '),dirty:!!(n||branch.length||mode!=='知识工作台')}
 }
 function mark(r,host){
  const m=meta.get(r.id)
  if(!m)return
  const bits=[m.topic,m.series,m.author,...m.tags]
  host.append(node('small',[...new Set(bits.filter(Boolean))].join(' · '),'pathline'))
 }
 function read(r,host){
  const row=current(r),id=row.id,m=meta.get(id)
  recent=[id,...recent.filter(x=>x!==id)].slice(0,100)
  const star=button('',false,()=>{
   if(saved.has(id))saved.delete(id);else saved.add(id)
   update()
  })
  function update(){
   star.textContent=saved.has(id)?'★ 已收藏':'☆ 收藏'
   star.setAttribute('aria-pressed',String(saved.has(id)))
  }
  update();host.append(star)
  if(id===r.id){
   mark(row,host)
   if(m.sourceVersion)host.append(node('p','来源版本 '+m.sourceVersion))
   if(m.evidence)host.append(node('p','验证依据 '+m.evidence))
  }
  const headings=host.querySelectorAll('h2,h3')
  if(headings.length>1){
   const chapters=node('details')
   chapters.append(node('summary','本篇章节'))
   for(const h of headings)chapters.append(button(h.textContent,false,()=>h.scrollIntoView()))
   host.prepend(chapters)
  }
 }
 function graph(r){
  if(mode!=='关联网络')return []
  const links=node('div','','edgeList')
  for(const other of edges.get(r.id)||[]){
   const a=node('a','↳ '+label(other))
   a.href=href(other);links.append(a)
  }
  return [links]
 }
 function index(map){
  for(const [id,m] of meta){
   const text=[m.topic,m.series,m.project,m.author,m.format,m.section,m.assetType,m.scenario,...m.tags].join(' ')
   const aliases=m.tags.includes('Unreal Engine')?' UE 虚幻引擎 '+m.tags.filter(t=>/^UE /.test(t)).map(t=>t.replace(' ','')).join(' '):''
   map.set(id,map.get(id)+' '+(text+aliases).normalize('NFKC').toLowerCase())
  }
 }
 const projectName=r=>meta.get(current(r).id)?.project||r.projectId
 function dimension(r,k){
  if(k==='project'||k==='projectFilter')return projectName(r)
  return meta.get(r.id)?.[k==='form'?'format':k]??data(r)[k]
 }
 return {filter,draw,reset,read,mark,graph,index,projectName,dimension}
}
// END HUB DIRECTORY
const ticket=location.hash.slice(1).split('/')[0]
const root='#'+ticket,link=r=>root+'/'+r.id
const defaults={section:'全部板块',project:'全部项目',form:'全部形式',scenario:'所有场景',assetType:'所有资产类型'}
const size=12
let db,desk,page=0,position=0
function configure(){
 for(const [id,label] of Object.entries(defaults)){
  const select=$(id),old=select.value
  const values=new Set(db.rows.map(r=>desk.dimension(r,id)).filter(Boolean))
  select.replaceChildren(new Option(label,''))
  for(const v of Array.from(values).sort())select.add(new Option(v,v))
  if(values.has(old))select.value=old
  select.onchange=()=>{page=0;directory()}
 }
}
function label(r){
 const tag=node('span',desk.dimension(r,'form')||names[form(r)],'tag is-'+form(r))
 return tag
}
function item(r){
 const a=node('a','','entry')
 a.href=link(r)
 const box=node('div','','desc')
 const version=r.version?'v'+r.version:''
 const top=node('div','','row')
 top.append(label(r),node('span',r.section),node('time',r.createdAt?.slice(0,10)))
 box.append(top,node('h2',title(r)))
 if(r.type!=='note')box.append(node('p',r.summary))
 box.append(node('small',[desk.projectName(r),r.scenario,r.knowledgeId,version].filter(Boolean).join('   /   ')))
 const arrow=node('span','→','arrow')
 arrow.setAttribute('aria-hidden','true')
 desk.mark(r,box)
 a.append(box,arrow)
 return a
}
function directory(){
 $('library').hidden=false
 $('reading').hidden=true
 $('article').replaceChildren()
 $('meta').replaceChildren()
 document.title='本地知识库'
 const view=desk.draw()
 $('stats').textContent=new Set(db.rows.map(desk.projectName)).size+' 个项目 · '+db.rows.length+' 条当前记录 · '+(db.found.size-db.rows.length)+' 个历史版本'
 const filters={section:$('section').value,project:$('project').value,scenario:$('scenario').value,form:$('form').value,assetType:$('assetType').value}
 const result=desk.filter(matches(db,filters,$('search').value))
 $('clear').hidden=!view.dirty&&!$('search').value&&!Object.values(filters).some(Boolean)
 $('heading').textContent=view.name
 $('count').textContent=result.length+' 条'
 const pages=Math.ceil(result.length/size)
 page=Math.max(0,Math.min(page,pages-1))
 const list=$('list')
 list.replaceChildren(...result.slice(page*size,(page+1)*size).flatMap(r=>[item(r),...desk.graph(r)]))
 if(!result.length)list.append(node('p','没找到匹配的条目。请试试其他关键词，或清空筛选。','muted'))
 $('pager').hidden=pages<2
 $('prev').disabled=!page
 $('next').disabled=page+1>=pages
 $('page').textContent=(page+1)+' / '+pages
}
function detail(r){
 $('reading').hidden=false
 $('library').hidden=true
 const article=$('article'),meta=$('meta'),versions=$('versions')
 $('back').href=root
 article.replaceChildren()
 meta.replaceChildren()
 versions.replaceChildren()
 versions.hidden=true
 if(!r){
  article.append(node('h1','未找到这个版本'),node('p','本机镜像中没有这条记录。请返回目录，重新查找。'))
  return
 }
 const head=title(r)
 document.title=head.slice(0,80)+' · 本地知识库'
 const tags=node('div','','row')
 tags.append(label(r),node('span',r.section))
 article.append(tags,node('h1',head))
 if(r.type!=='note')article.append(node('p',r.summary,'lead'))
 if(r.body)article.append(presentation(r.body))
 function field(name,value){
  if(value)meta.append(node('h3',name),node('div',value))
 }
 field('所属项目',desk.projectName(r))
 field('知识编号',r.knowledgeId)
 field('使用场景',r.scenario)
 field('资产类型',r.assetType)
 field('记录时间',r.createdAt?new Date(r.createdAt).toLocaleString('zh-CN'):'')
 if(r.type==='knowledge'){
  const chain=db.chains.get(key(r))
  versions.hidden=false
  for(const [i,v] of chain.entries())versions.add(new Option('v'+v.version+(i?' · 历史版本':' · 最新版'),v.id,false,v===r))
  versions.onchange=()=>location.hash=root+'/'+versions.value
  if(!r.body||!parsePresentation(r.body)&&r.projectId==='captainrex-hub'||r.body.includes('请在本站原文中查看完整内容。')){
   article.append(node('p','本机只保存了这条记录的索引信息。阅读原文请到知识库的来源站点。','hint'))
  }
  field('关联能力',r.capabilities.join('、'))
  function anchor(other){
   const a=node('a',other.title)
   a.href=link(other)
   return a
  }
  if(r.related.length){
   meta.append(node('h3','本版引用'))
   for(const ref of r.related){
    const other=db.chains.get(key(r,ref))?.[0]
    meta.append(other?anchor(other):node('div',ref+' · 本机未收录'))
   }
  }
  const refs=db.incoming.get(key(r))
  if(refs){
   meta.append(node('h3','引用此条目的内容'))
   for(const ref of refs)meta.append(anchor(ref))
  }
 }
 const details=node('details')
 details.append(node('summary','内容指纹'),node('code',r.id))
 meta.append(details)
 desk.read(r,article)
}
function route(){
 if(!db)return
 const hash=location.hash
 if(hash!==root){
  if(!$('library').hidden)position=window.scrollY
  detail(hash.startsWith(root+'/')?db.found.get(hash.slice(root.length+1)):null)
  window.scrollTo(0,0)
 }else{
  directory()
  window.scrollTo(0,position)
 }
}
function message(s){
 $('notice').textContent=s
 $('notice').hidden=!s
}
function reset(){
 $('search').value=''
 for(const k of Object.keys(defaults))$(k).value=''
 desk.reset();page=0;directory()
}
const messages={
 SESSION:'管理器会话已结束。请从 Manager 重新打开本地知识库。',
 STALE:'已保存的知识库发生变化。请从 Manager 重新打开。',
 KNOWLEDGE_READ:'本机镜像无法通过校验。请回到 Manager 核对目标，再刷新本机镜像。',
 BUSY:'管理器正在处理其他操作。请稍后重新读取本机镜像。'
}
async function load(){
 if(ticket==='error'){message('无法读取知识库配置。请确认 Sync 插件已安装并启用，再从 Manager 重新打开。');$('reload').disabled=true;return}
 if(ticket==='missing'){message('还没有配置知识库。请在 Manager 的知识库设置中保存地址，再刷新本机镜像。');$('reload').disabled=true;return}
 $('reload').disabled=true
 message('正在读取本机镜像…')
 db=null
 $('reading').hidden=$('library').hidden=true
 $('article').replaceChildren()
 $('meta').replaceChildren()
 $('list').replaceChildren()
 $('stamp').textContent=''
 document.title='本地知识库'
 try{
  if(!/^[0-9a-f]{32}$/.test(ticket))throw Error('SESSION')
  const response=await fetch('api',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
    headers:{'Content-Type':'application/json','X-Manager':'1'},signal:AbortSignal.timeout(30000),
    body:JSON.stringify({op:'knowledge',data:{action:'page',ticket}})})
  if(response.status===403||response.status===404)throw Error('SESSION')
  const data=await response.json()
  if(!response.ok)throw Error(data.error)
  if(location.hash===root&&typeof data.siteEntry==='string'&&/^http:\/\/127\.0\.0\.2:\d{1,5}\/open\/[a-f0-9]{48}$/.test(data.siteEntry)){
   location.replace(data.siteEntry)
   return
  }
  if(data.status==='missing'){message('本机还没有镜像。请在 Manager 的知识库设置中点击「刷新本机镜像」，再回到这里点击「重新读取」。');return}
  $('stamp').textContent=data.checkedAt?'镜像核对时间 '+new Date(data.checkedAt).toLocaleString('zh-CN',{hour12:false}):'核对时间未知'
  if(!data.items.length){message('本机镜像里还没有条目。');return}
  const fallback=data.offline==='missing'?'当前索引没有匹配的离线网页，已打开简版。可在知识库设置中勾选「同时下载离线网页」并刷新。':
   data.offline==='unavailable'?'本机网页服务暂不可用，已打开简版。':''
  message(fallback+(data.status==='stale'?'这份镜像的时间未确认或已过期。需要最新内容时，请在 Manager 刷新本机镜像。':''))
  db=catalog(data.items)
  desk=workbench(db.rows,data.catalog,title,link,()=>{page=0;directory()})
  db.dimension=desk.dimension
  desk.index(db.search)
  configure()
  route()
 }catch(e){
  db=null
  $('reading').hidden=$('library').hidden=true
  message(messages[e.message]||'无法读取本机镜像。请确认 Manager 仍在运行，再重新打开知识库。')
 }finally{$('reload').disabled=false}
}
history.scrollRestoration='manual'
$('search').oninput=()=>{page=0;directory()}
$('clear').onclick=reset
$('reload').onclick=load
for(const [id,d] of [['prev',-1],['next',1]])$(id).onclick=()=>{page+=d;directory();window.scrollTo(0,0)}
addEventListener('keydown',e=>{
 if(e.key==='/'&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!$('library').hidden&&e.target!==$('search')){
  e.preventDefault();$('search').focus()
 }
})
addEventListener('hashchange',route)
load()
