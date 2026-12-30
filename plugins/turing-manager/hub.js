'use strict'
// The offline reader shares the Sync template’s text parser and local renderers.
function parsePresentation(value) {
  if (typeof value!=='string') return null
  const match = /^\[hub:(prompt|article|solution|render:eye)\]\r?\n/.exec(value)
  if (!match) return null
  const body = value.slice(match[0].length)
  if (!body.trim()) return null
  return {kind:match[1].split(':')[0], body}
}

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
function presentation(body){
 const format=parsePresentation(body)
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
const names={prompt:'提示词',article:'文章',solution:'解决方案',render:'交互演示',knowledge:'知识条目',note:'项目记录',asset:'资产'}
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
 return db.rows.filter(r=>Object.entries(filters).every(([k,v])=>!v||(k==='form'?form(r):r[k])===v)&&
  terms.every(t=>db.search.get(r.id).includes(t)))
}
// END LOCAL CATALOG

const $=id=>document.getElementById(id)
const node=(tag,text='',cls='')=>{const el=document.createElement(tag);el.className=cls;el.textContent=text;return el}
const ticket=location.hash.slice(1).split('/')[0]
const root='#'+ticket,link=r=>root+'/'+r.id
const defaults={project:'全部项目',form:'全部形式',scenario:'所有场景',assetType:'所有资产类型'}
const size=12
let db,section='',page=0,position=0
function configure(){
 for(const [id,label] of Object.entries(defaults)){
  const select=$(id),old=select.value
  const values=new Set(db.rows.map(r=>id==='form'?form(r):id==='project'?r.projectId:r[id]).filter(Boolean))
  select.replaceChildren(new Option(label,''))
  for(const v of Array.from(values).sort())select.add(new Option(id==='form'?names[v]:v,v))
  if(values.has(old))select.value=old
  select.onchange=()=>{page=0;directory()}
 }
}
function sections(){
 const counts=new Map([['',0]])
 for(const r of db.rows){
  if($('project').value&&r.projectId!==$('project').value)continue
  counts.set('',counts.get('')+1)
  if(r.section)counts.set(r.section,(counts.get(r.section)||0)+1)
 }
 if(!counts.has(section))section=''
 $('sections').replaceChildren()
 for(const [name,n] of counts){
  const b=node('button',name||'全部条目')
  b.append(node('span',n))
  b.setAttribute('aria-pressed',String(name===section))
  b.onclick=()=>{section=name;page=0;directory();$('sections').querySelector('[aria-pressed=true]').focus({preventScroll:true})}
  $('sections').append(b)
 }
 $('stats').textContent=new Set(db.rows.map(r=>r.projectId)).size+' 个项目 · '+db.rows.length+' 条当前记录 · '+(db.found.size-db.rows.length)+' 个历史版本'
}
function label(r){
 const tag=node('span',names[form(r)],'tag is-'+form(r))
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
 box.append(node('small',[r.projectId,r.scenario,r.knowledgeId,version].filter(Boolean).join('   /   ')))
 const arrow=node('span','→','arrow')
 arrow.setAttribute('aria-hidden','true')
 a.append(box,arrow)
 return a
}
function directory(){
 $('library').hidden=false
 $('reading').hidden=true
 $('article').replaceChildren()
 $('meta').replaceChildren()
 document.title='本地知识库'
 sections()
 const filters={section,projectId:$('project').value,scenario:$('scenario').value,form:$('form').value,assetType:$('assetType').value}
 const result=matches(db,filters,$('search').value)
 $('clear').hidden=!$('search').value&&!Object.values(filters).some(Boolean)
 $('heading').textContent=section||'全部条目'
 $('count').textContent=result.length+' 条'
 const pages=Math.ceil(result.length/size)
 page=Math.max(0,Math.min(page,pages-1))
 const list=$('list')
 list.replaceChildren(...result.slice(page*size,(page+1)*size).map(item))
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
 field('所属项目',r.projectId)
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
 section='';page=0;directory()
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
