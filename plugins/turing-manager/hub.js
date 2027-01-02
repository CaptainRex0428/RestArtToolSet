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
function workflowReader(flow,node,pending=()=>false){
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
 const raw=workflowText(flow)
 const details=node('details'),pre=node('pre',raw)
 details.append(node('summary','查看参考 JSON'),pre)
 const actions=node('div','','flow-actions'),status=node('span')
 status.setAttribute('role','status')
 const copy=node('button','复制 JSON'),save=node('button','下载 JSON')
 copy.type=save.type='button'
 copy.onclick=async()=>{
  if(pending()){status.textContent='请先应用表单里的修改。';return}
  try{await navigator.clipboard.writeText(raw);status.textContent='已复制'}
  catch{details.open=true;status.textContent='请选中下方文本手动复制'}
 }
 save.onclick=()=>{
  if(pending()){status.textContent='请先应用表单里的修改。';return}
  const link=node('a')
  link.href=URL.createObjectURL(new Blob([raw],{type:'application/json'}))
  link.download=flow.id+'.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
 }
 actions.append(copy,save,status)
 root.append(node('p','改动留在本机。页面不会上传或运行流程。Hub JSON 不含布局，不能直接导入 n8n。','flow-note'),actions,details)
 return root
}
// Import topology only. Never echo node names, parameters, credentials or expressions.
function flowFromN8n(raw){
 const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
 if(!record(raw)||!Array.isArray(raw.nodes)||!raw.nodes.length||raw.nodes.length>32||!record(raw.connections))return null
 const types=new Map([
  ['n8n-nodes-base.manualTrigger',['手动开始','由操作人启动流程。','确认启动条件。']],
  ['n8n-nodes-base.set',['设置字段','指定要保留或修改的字段。','核对字段名和类型。']],
  ['n8n-nodes-base.merge',['合并数据','汇总不同分支的数据。','检查各分支的输入和合并规则。']],
  ['n8n-nodes-base.removeDuplicates',['去重','按指定规则识别重复记录。','核对去重条件。']]
 ])
 const nodes=new Map(),queue=[]
 for(const n of raw.nodes){
  if(!record(n)||!types.has(n.type)||typeof n.name!=='string'||!n.name.trim()||nodes.has(n.name)||n.disabled||
     n.onError&&n.onError!=='stopWorkflow'||n.continueOnFail)return null
  const item={type:n.type,parents:[],children:[]}
  if(n.type==='n8n-nodes-base.manualTrigger')queue.push(item)
  nodes.set(n.name,item)
 }
 if(queue.length!==1)return null
 for(const [name,ports] of Object.entries(raw.connections)){
  const from=nodes.get(name)
  if(!from||!record(ports)||Object.keys(ports).length!==1||!Array.isArray(ports.main)||ports.main.length!==1||
     !Array.isArray(ports.main[0])||ports.main[0].length>=nodes.size)return null
  for(const edge of ports.main[0]){
   if(!record(edge)||edge.type!=='main'||!Number.isInteger(edge.index)||edge.index<0)return null
   const to=nodes.get(edge.node)
   if(!to||to===queue[0]||edge.index>=(to.type==='n8n-nodes-base.merge'?32:1)||to.parents[edge.index]||from.children.includes(to))return null
   from.children.push(to)
   to.parents[edge.index]=from
  }
 }
 for(const item of nodes.values()){
  const count=item.parents.length
  if(item===queue[0])continue
  if((item.type==='n8n-nodes-base.merge'?count<2:count!==1)||Object.keys(item.parents).length!==count)return null
 }
 const steps=[]
 for(const item of queue){
  const [name,detail,failure]=types.get(item.type)
  const num=steps.length+1
  item.id='step'+num
  steps.push({id:item.id,name:name+' '+num,detail,failure,after:item.parents.map(p=>p.id)})
  for(const child of item.children)if(child.parents.every(p=>p.id))queue.push(child)
 }
 // Every node must be reachable from the single trigger, with all parents resolved.
 if(steps.length!==nodes.size)return null
 return parseWorkflow(JSON.stringify({schema:1,id:'n8n-import',title:'从 n8n 导入的流程',version:'1.0.0',status:'reference',
  trigger:'手动开始',input:'待填写',output:'待填写',source:'n8n 文件，仅保留节点类型和连线',dependencies:[],steps}))
}

// Keep the portable format free of editor state. Only the local draft envelope
// carries coordinates. Never trust an imported validation badge.
function workflowText(flow){
 const pretty=JSON.stringify(flow,null,2)
 return pretty.length<=5985?pretty:JSON.stringify(flow)
}
function orderWorkflow(data){
 const pending=new Set(data.steps),done=new Set(),steps=[]
 if(pending.size!==data.steps.length)return null
 while(pending.size){
  const step=[...pending].find(s=>s.after.every(k=>done.has(k)))
  if(!step)return null
  pending.delete(step)
  steps.push(step)
  done.add(step.id)
 }
 return parseWorkflow(JSON.stringify({...data,steps,status:'reference'}))
}
function readWorkflowFile(text){
 if(typeof text!=='string'||text.length>1048576)return null
 try{
  const obj=JSON.parse(text)
  if(obj?.format==='hub-layout-1'){
   const flow=parseWorkflow(obj.body),points=obj.points
   if(!flow||typeof obj.vertical!=='boolean'||!Array.isArray(points)||points.length!==flow.steps.length||
      !points.every(p=>Array.isArray(p)&&p.length===2&&p.every(n=>Number.isFinite(n)&&Math.abs(n)<=20000)))return null
   return {flow:{...flow,status:'reference'},points,vertical:obj.vertical}
  }
  const hub=parseWorkflow(text)
  if(hub)return {flow:{...hub,status:'reference'}}
  const flow=obj&&!Object.hasOwn(obj,'schema')?flowFromN8n(obj):null
  return flow?{flow,n8n:true}:null
 }catch{return null}
}
function flowLayout(flow,vertical){
 const levels=new Map(),counts=[],placed=[]
 for(const s of flow.steps){
  const level=Math.max(0,...s.after.map(id=>levels.get(id)+1))
  levels.set(s.id,level)
  counts[level]=(counts[level]||0)+1
 }
 return flow.steps.map(s=>{
  const level=levels.get(s.id),index=placed[level]||0
  placed[level]=index+1
  const offset=index-(counts[level]-1)/2
  return vertical?[offset*190,level*124]:[level*242,offset*160]
 })
}

// This fixed sample is independent of the editable graph. No draft data enters it.
function rssReviewExample(){
 return {
   "name": "RSS 双来源样本 · 批内去重待审",
   "nodes": [
     {
       "id": "1484ccbf-721f-4f10-81c7-52af24d3d450",
       "name": "手动开始",
       "type": "n8n-nodes-base.manualTrigger",
       "typeVersion": 1,
       "position": [
         0,
         220
       ],
       "parameters": {}
     },
     {
       "id": "1484ccbf-721f-4f10-81c7-52af24d3d451",
       "name": "来源 A · 样本 1",
       "type": "n8n-nodes-base.set",
       "typeVersion": 3.4,
       "position": [
         260,
         0
       ],
       "parameters": {
         "mode": "raw",
         "jsonOutput": "{\n  \"title\": \"材质参数对照\",\n  \"url\": \"https://a.example.invalid/materials\",\n  \"summary\": \"核对粗糙度与反射的差异。\",\n  \"published\": \"2026-01-10\",\n  \"status\": \"pending-review\"\n}",
         "options": {}
       }
     },
     {
       "id": "1484ccbf-721f-4f10-81c7-52af24d3d452",
       "name": "来源 A · 重复样本",
       "type": "n8n-nodes-base.set",
       "typeVersion": 3.4,
       "position": [
         260,
         220
       ],
       "parameters": {
         "mode": "raw",
         "jsonOutput": "{\n  \"title\": \"材质参数对照\",\n  \"url\": \"https://a.example.invalid/materials\",\n  \"summary\": \"核对粗糙度与反射的差异。\",\n  \"published\": \"2026-01-10\",\n  \"status\": \"pending-review\"\n}",
         "options": {}
       }
     },
     {
       "id": "1484ccbf-721f-4f10-81c7-52af24d3d453",
       "name": "来源 B · 样本 2",
       "type": "n8n-nodes-base.set",
       "typeVersion": 3.4,
       "position": [
         260,
         440
       ],
       "parameters": {
         "mode": "raw",
         "jsonOutput": "{\n  \"title\": \"角色动作检查\",\n  \"url\": \"https://b.example.invalid/motion\",\n  \"summary\": \"检查脚步接触和重心移动。\",\n  \"published\": \"2026-01-11\",\n  \"status\": \"pending-review\"\n}",
         "options": {}
       }
     },
     {
       "id": "1484ccbf-721f-4f10-81c7-52af24d3d454",
       "name": "合并三条样本",
       "type": "n8n-nodes-base.merge",
       "typeVersion": 3.2,
       "position": [
         540,
         220
       ],
       "parameters": {
         "mode": "append",
         "numberInputs": 3
       }
     },
     {
       "id": "1484ccbf-721f-4f10-81c7-52af24d3d455",
       "name": "按全部字段去重 · 待审",
       "type": "n8n-nodes-base.removeDuplicates",
       "typeVersion": 2,
       "position": [
         840,
         220
       ],
       "parameters": {
         "operation": "removeDuplicateInputItems",
         "compare": "allFields",
         "options": {}
       }
     }
   ],
   "connections": {
     "手动开始": {
       "main": [
         [
           {
             "node": "来源 A · 样本 1",
             "type": "main",
             "index": 0
           },
           {
             "node": "来源 A · 重复样本",
             "type": "main",
             "index": 0
           },
           {
             "node": "来源 B · 样本 2",
             "type": "main",
             "index": 0
           }
         ]
       ]
     },
     "来源 A · 样本 1": {
       "main": [
         [
           {
             "node": "合并三条样本",
             "type": "main",
             "index": 0
           }
         ]
       ]
     },
     "来源 A · 重复样本": {
       "main": [
         [
           {
             "node": "合并三条样本",
             "type": "main",
             "index": 1
           }
         ]
       ]
     },
     "来源 B · 样本 2": {
       "main": [
         [
           {
             "node": "合并三条样本",
             "type": "main",
             "index": 2
           }
         ]
       ]
     },
     "合并三条样本": {
       "main": [
         [
           {
             "node": "按全部字段去重 · 待审",
             "type": "main",
             "index": 0
           }
         ]
       ]
     }
   },
   "active": false,
   "settings": {
     "executionOrder": "v1",
     "saveManualExecutions": true,
     "saveDataSuccessExecution": "all",
     "saveDataErrorExecution": "none",
     "saveExecutionProgress": false
   }
 }
}
async function workflowHandoff(flow){
 const data=[flow.schema,flow.id,flow.title,flow.status,flow.version,flow.trigger,flow.input,flow.output,
  flow.source,flow.dependencies,flow.steps.map(s=>[s.id,s.name,s.detail,s.after,s.failure])]
 const bytes=new TextEncoder().encode(JSON.stringify(data))
 const hash=await globalThis.crypto.subtle.digest('SHA-256',bytes)
 return 'hub-n8n:v1:'+flow.id+':'+flow.version+':'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}

function workflowPanel(original,node,scope){
 const root=node('section','','hub-flow')
 if(!root.replaceChildren)return workflowReader(original,node)
 root.setAttribute('aria-label',original.title)
 const box=cls=>node('div','',cls)
 const button=(label,action,cls='')=>{
  const b=node('button',label,cls)
  b.type='button'
  b.onclick=action
  return b
 }
 const svg=(tag,attrs={})=>{
  const el=document.createElementNS('http://www.w3.org/2000/svg',tag)
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v)
  return el
 }
 const icons={
  input:'M13 2 4 14h7l-1 8 10-13h-8z',
  output:'M4 4h16v16H4z M8 12l3 3 5-6',
  branch:'M4 12h4c5 0 3-7 8-7h4m-4-3 4 3-4 3M7 12c6 0 4 7 9 7h4m-4-3 4 3-4 3',
  merge:'M4 5h3c5 0 3 7 9 7h5m-4-4 4 4-4 4M4 19h3c5 0 3-7 9-7',
  check:'M12 2 3 6v5q0 7 9 11 9-4 9-11V6zM8 12l3 3 5-6',
  edit:'M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4',
  search:'M17 10a7 7 0 1 0 0 .1M15 15l6 6',
  step:'M4 5h16v14H4zM8 10l2 2-2 2m5 0h3',
  fit:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M8 8h8v8H8z',
  expand:'M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6M4 4l6 6m10 10-6-6M4 20l6-6M20 4l-6 6',
  close:'M5 5l14 14M5 19 19 5',
  undo:'M9 4 3 10l6 6M4 10h10q6 0 6 6v3',
  redo:'M15 4l6 6-6 6M20 10H10q-6 0-6 6v3',
  minus:'M4 12h16',plus:'M4 12h16M12 4v16'
 }
 function icon(key){
  const el=svg('svg',{viewBox:'0 0 24 24','aria-hidden':'true',class:'wf-icon'})
  el.append(svg('path',{d:icons[key]}))
  return el
 }
 function tool(key,title,fn){
  const el=button('',fn,'wf-tool')
  el.title=title
  el.setAttribute('aria-label',title)
  el.append(icon(key))
  return el
 }
 const shell=box('wf-shell'),top=box('wf-bar'),tools=box('wf-bar wf-tools')
 const read=box('wf-read'),modal=node('dialog','','wf-dialog')
 const viewport=box('wf-viewport'),scene=box('wf-scene'),wires=svg('svg',{class:'wf-wires',width:1,height:1})
 const info=box('wf-info'),notice=box('wf-notice'),inspect=box('wf-inspect'),meter=box('wf-bar wf-meter')
 const percent=button('',()=>zoom(1)),status=box('wf-status')
 percent.title='原始大小'
 shell.tabIndex=-1
 viewport.tabIndex=0
 viewport.setAttribute('aria-label','工作流画布，方向键平移，加减键缩放')
 notice.setAttribute('role','status')
 const say=s=>{notice.textContent=s}
 const undo=[],redo=[],cards=new Map()
 const pack=()=>JSON.stringify({format:'hub-layout-1',body:JSON.stringify(flow),points,vertical})
 let eligible=true,flow=original,points=[],vertical=false,selected='',from='',editing=false,changed=false,saved='',dirty=false
 let z=1,x=0,y=0,drag=null,manual=false
 const idKey=(scope||location.pathname)+'|'+JSON.stringify(original)
 let hash=0
 for(let i=0;i<idKey.length;i++)hash=(Math.imul(hash,31)+idKey.charCodeAt(i))>>>0
 const storage='hub.workflow.v1.'+original.id+'.'+hash.toString(36)+'.'+(scope||location.pathname)
 const current=()=>flow.steps.find(s=>s.id===selected)
 const confirmDiscard=()=>!dirty||confirm('这次填写的内容还没应用。要放弃这些改动吗？')
 const snapshot=()=>({flow,points,vertical,changed,manual,selected,eligible})
 function restore(state){
  ;({flow,points,vertical,changed,manual,selected,eligible}=state)
  from=''
  render()
 }
 function history(back,next){
  if(!back.length||!confirmDiscard())return
  next.push(snapshot())
  restore(back.pop())
  fit()
 }
 function update(data,coords,focus=selected,direction=vertical){
  const next=orderWorkflow(data)
  if(!next){
   say('请检查必填项、版本号和前置关系。Hub JSON 最多 5985 个字符。每项内容请写在一行内，避开网址、英文双引号、尖括号和反斜杠。')
   return false
  }
  undo.push(snapshot())
  if(undo.length>60)undo.shift()
  redo.length=0
  const byId=coords&&new Map(data.steps.map((s,i)=>[s.id,coords[i]]))
  restore({flow:next,points:byId?next.steps.map(s=>byId.get(s.id)):flowLayout(next,direction),
    vertical:direction,changed:true,manual:true,selected:focus,eligible:eligible&&data===flow})
  return true
 }
 function transform(){
  scene.style.transform='translate('+x+'px,'+y+'px) scale('+z+')'
  viewport.style.backgroundPosition=x+'px '+y+'px'
  const grid=20*(z<.5?z*4:z)
  viewport.style.backgroundSize=grid+'px '+grid+'px'
  percent.textContent=Math.round(z*100)+'%'
 }
 const width=174,height=88
 function fit(){
  const w=viewport.clientWidth,h=viewport.clientHeight
  if(w<=32||h<=32||!points.length)return
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1])
  const left=Math.min(...xs),right=Math.max(...xs)+width,top=Math.min(...ys),bottom=Math.max(...ys)+height
  z=Math.min(modal.open?1.35:1,(w-32)/(right-left),(h-32)/(bottom-top))
  x=(w-(left+right)*z)/2
  y=(h-(top+bottom)*z)/2
  transform()
 }
 function zoom(next,cx=viewport.clientWidth/2,cy=viewport.clientHeight/2){
  const scale=Math.min(3,Math.max(.01,next))
  x=cx-(cx-x)*scale/z
  y=cy-(cy-y)*scale/z
  z=scale
  transform()
 }
 function center(i){
  z=Math.max(.85,z)
  x=viewport.clientWidth/2-(points[i][0]+width/2)*z
  y=viewport.clientHeight/2-(points[i][1]+height/2)*z
  transform()
 }
 function resize(){
  if(!viewport.clientWidth)return
  const narrow=viewport.clientWidth<640
  if(!manual&&vertical!==narrow){
   vertical=narrow
   points=flowLayout(flow,vertical)
   draw()
  }
  fit()
 }
 const resizeObserver=new ResizeObserver(resize)
 resizeObserver.observe(viewport)
 function fullscreen(){
  if(modal.open){
   modal.close()
   root.prepend(shell)
  }else{
   modal.append(shell)
   modal.showModal()
  }
  bar()
  resize()
  shell.focus({preventScroll:true})
 }
 modal.oncancel=e=>{e.preventDefault();fullscreen()}
 meter.append(tool('minus','缩小',()=>zoom(z/1.2)),percent,tool('plus','放大',()=>zoom(z*1.2)),tool('fit','适应画布',fit))
 scene.append(wires)
 viewport.append(scene)
 shell.append(top,tools,viewport,meter,notice,inspect)
 root.append(shell,modal,read)

 function drawEdges(coords){
  const pos=new Map(flow.steps.map((s,i)=>[s.id,coords[i]]))
  wires.replaceChildren()
  for(const s of flow.steps)for(const parent of s.after){
   const [a,b]=pos.get(parent),[c,d]=pos.get(s.id)
   const x1=a+(vertical?width/2:width),x2=c+(vertical?width/2:0)
   const y1=b+(vertical?height:height/2),y2=d+(vertical?0:height/2)
   const span=Math.max(38,(vertical?y2-y1:x2-x1)*.55)
   const dx=vertical?0:span,dy=vertical?span:0
   const path='M'+x1+' '+y1+' C'+[x1+dx,y1+dy,x2-dx,y2-dy,x2,y2].join(' ')
   const arrow=vertical?'m-5 -14 5 6 5 -6':'m-14 -5 6 5 -6 5'
   const active=selected===s.id||selected===parent
   const line=svg('path',{d:path+arrow,class:active?'wf-active':''})
   wires.append(line)
   if(editing){
    const hit=svg('path',{d:path,class:'wf-hit'})
    const title=svg('title')
    title.textContent='断开连线'
    hit.append(title)
    hit.onclick=()=>disconnect(parent,s.id)
    wires.append(hit)
   }
  }
 }
 function disconnect(parent,id){
  if(!confirmDiscard())return
  const data=structuredClone(flow)
  const step=data.steps.find(s=>s.id===id)
  step.after=step.after.filter(k=>k!==parent)
  if(update(data,points,id))say('已断开连线。可撤销。')
 }
 function connect(id,parent=from){
  if(!confirmDiscard())return
  if(!parent){say('先点上一步的输出端，再点这一步的输入端。');return}
  if(parent===id){say('不能连接到自己。');return}
  const data=structuredClone(flow)
  const target=data.steps.find(s=>s.id===id)
  if(target.after.includes(parent)){say('这两个步骤已经连上了。');return}
  target.after.push(parent)
  if(!update(data,points,id))say('这条连线会形成循环，或超出 Hub JSON 长度限制。')
 }
 function select(id){
  if(from){connect(id);return}
  if(!confirmDiscard())return
  selected=id
  draw()
  inspector()
  bar()
  cards.get(id).firstChild.focus({preventScroll:true})
  reveal()
 }
 function reveal(){
  if(!inspect.hidden&&inspect.getBoundingClientRect().bottom>Math.min(innerHeight,modal.open?modal.getBoundingClientRect().bottom:innerHeight))
   inspect.scrollIntoView({block:'nearest'})
 }
 function startWire(id){
  if(!confirmDiscard())return
  from=from===id?'':id
  selected=id
  draw()
  inspector()
  bar()
  cards.get(id).querySelector('.wf-out').focus({preventScroll:true})
 }
 function draw(){
  cards.clear()
  scene.classList.toggle('wf-vertical',vertical)
  scene.replaceChildren(wires)
  drawEdges(points)
  flow.steps.forEach((s,i)=>{
   const count=flow.steps.filter(t=>t.after.includes(s.id)).length
   const key=!s.after.length?'input':!count?'output':s.after.length>1?'merge':count>1?'branch':
    /检[查验]|核对|审|去重|验证|测试/.test(s.name)?'check':/改写|撰写|编辑|写入/.test(s.name)?'edit':/读取|提取|搜/.test(s.name)?'search':'step'
   const role=!s.after.length?'起点':!count?'终点':s.after.length>1?'汇合':count>1?'分支':'步骤'
   const card=box('wf-node'+(selected===s.id?' wf-selected':'')+(from===s.id?' wf-linking':''))
   card.dataset.id=s.id
   card.style.transform='translate('+points[i][0]+'px,'+points[i][1]+'px)'
   const main=button('',()=>select(s.id),'wf-face')
   main.title=s.name+' · '+s.detail
   main.setAttribute('aria-pressed',String(selected===s.id))
   main.append(icon(key),node('small',String(i+1).padStart(2,'0')+'  /  '+role),node('strong',s.name))
   main.onfocus=()=>{
    const bounds=card.getBoundingClientRect(),v=viewport.getBoundingClientRect()
    if(bounds.left<v.left||bounds.right>v.right||bounds.top<v.top||bounds.bottom>v.bottom)center(i)
   }
   main.onkeydown=e=>{
    if(!editing||!e.altKey||!directions[e.key])return
    e.preventDefault()
    if(!confirmDiscard())return
    const next=points.slice()
    next[i]=next[i].map((n,j)=>move(n+directions[e.key][j]*12))
    update(flow,next,s.id)
    cards.get(s.id).firstChild.focus({preventScroll:true})
   }
   card.append(main)
   for(const input of [true,false]){
    if(!editing&&!(input?s.after.length:count))continue
    const cls='wf-port '+(input?'wf-in':'wf-out')
    const port=editing?button('',()=>input?connect(s.id):startWire(s.id),cls):node('span','',cls)
    port.title=(input?'连到':'从这里连线')+' · '+s.name
    port.setAttribute('aria-label',port.title)
    card.append(port)
   }
   cards.set(s.id,card)
   scene.append(card)
  })
 }
 const directions={ArrowRight:[1,0],ArrowLeft:[-1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}
 const move=v=>Math.max(-20000,Math.min(20000,Math.round(v)))
 viewport.onwheel=e=>{
  if(!e.ctrlKey&&!modal.open)return
  e.preventDefault()
  const rect=viewport.getBoundingClientRect()
  zoom(z*Math.exp(-e.deltaY*.0015),e.clientX-rect.left,e.clientY-rect.top)
 }
 viewport.onpointerdown=e=>{
  if(drag||e.button!==0||e.target.closest('.wf-in,.wf-hit'))return
  const el=e.target.closest('.wf-node')
  const port=e.target.closest('.wf-out')
  if(editing&&port){
   const r=port.getBoundingClientRect(),v=viewport.getBoundingClientRect()
   const a=(r.left+r.width/2-v.left-x)/z,b=(r.top+r.height/2-v.top-y)/z
   drag={pointer:e.pointerId,wire:el.dataset.id,px:e.clientX,py:e.clientY,a,b}
   return
  }
  const index=editing&&el&&!from?flow.steps.findIndex(s=>s.id===el.dataset.id):-1
  drag={pointer:e.pointerId,index,el,px:e.clientX,py:e.clientY,x,y}
 }
 viewport.onpointermove=e=>{
  if(!drag||drag.pointer!==e.pointerId)return
  const dx=e.clientX-drag.px,dy=e.clientY-drag.py
  if(!drag.active&&Math.hypot(dx,dy)<5)return
  if(!drag.active){
   if(drag.index>=0&&!confirmDiscard()){drag=null;return}
   viewport.setPointerCapture(e.pointerId)
   drag.active=true
  }
  if(drag.wire){
   const {a,b}=drag,v=viewport.getBoundingClientRect()
   const tx=(e.clientX-v.left-x)/z,ty=(e.clientY-v.top-y)/z
   const u=vertical?0:48,t=vertical?48:0
   if(!drag.preview){
    drag.preview=svg('path',{class:'wf-active','stroke-dasharray':'5 4','pointer-events':'none'})
    wires.append(drag.preview)
   }
   drag.preview.setAttribute('d','M'+a+' '+b+' C'+[a+u,b+t,tx-u,ty-t,tx,ty].join(' '))
  }else if(drag.index===-1){
   x=drag.x+dx;y=drag.y+dy;transform()
  }else{
   const i=drag.index
   const [a,b]=points[i],next=points.slice()
   next[i]=[move(a+dx/z),move(b+dy/z)]
   drag.el.style.transform='translate('+next[i][0]+'px,'+next[i][1]+'px)'
   drawEdges(next)
   drag.coords=next
  }
 }
 viewport.onpointerup=e=>{
  if(!drag||drag.pointer!==e.pointerId)return
  if(drag.preview){
   drag.preview.remove()
   const dest=document.elementFromPoint(e.clientX,e.clientY)?.closest('.wf-node')
   if(dest&&scene.contains(dest))connect(dest.dataset.id,drag.wire)
  }
  if(drag.coords)update(flow,drag.coords,drag.el.dataset.id)
  drag=null
 }
 viewport.onpointercancel=viewport.onlostpointercapture=()=>{
  drag?.preview?.remove()
  if(drag?.coords)draw()
  drag=null
 }
 shell.onkeydown=e=>{
  if(e.target.matches('input,textarea,select'))return
  if(e.key==='Escape'&&from){
   e.preventDefault()
   from=''
   draw()
   bar()
  }
  if(editing&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
   e.preventDefault()
   if(e.shiftKey)history(redo,undo)
   else history(undo,redo)
  }
  if(!viewport.contains(e.target)&&e.target!==shell)return
  if(directions[e.key]&&!e.altKey){
   e.preventDefault()
   const [a,b]=directions[e.key]
   x+=a*30;y+=b*30;transform()
  }
  if(e.key==='+'||e.key==='=')zoom(z*1.2)
  if(e.key==='-')zoom(z/1.2)
  if(e.key==='0')fit()
 }

 function inspector(){
  dirty=false
  inspect.replaceChildren()
  const s=current()
  inspect.hidden=!s&&!(editing&&selected==='@')
  if(inspect.hidden)return
  if(!editing){
   inspect.append(node('strong',s.name),node('p',s.detail),node('div','异常处理 · '+s.failure,'flow-error'))
   return
  }
  const form=node('form','','wf-form')
  const fields=s?{name:'步骤名称',detail:'操作说明',failure:'异常处理'}:
   {title:'流程名称',version:'版本号',trigger:'触发条件',input:'输入',output:'输出',source:'来源',dependencies:'所需资源（每行一项）'}
  for(const [key,title] of Object.entries(fields)){
   const label=node('label',title)
   const input=node(['detail','failure','dependencies'].includes(key)?'textarea':'input')
   input.name=key
   input.required=key!=='dependencies'
   input.maxLength=5985
   input.value=key==='dependencies'?flow.dependencies.join('\n'):(s||flow)[key]
   if(key==='version'){
    input.pattern='[0-9]+[.][0-9]+[.][0-9]+'
    input.title='例如 1.0.0'
   }
   label.append(input)
   form.append(label)
  }
  if(s){
   const list=node('fieldset')
   list.append(node('legend','前置步骤'))
   const blocked=new Set([s.id])
   for(const step of flow.steps){
    if(step.after.some(k=>blocked.has(k)))blocked.add(step.id)
    if(blocked.has(step.id))continue
    const l=node('label'),check=node('input')
    check.type='checkbox'
    check.name='after'
    check.value=step.id
    check.checked=s.after.includes(step.id)
    l.append(check,node('span',step.name))
    list.append(l)
   }
   if(list.childElementCount===1)list.append(node('span','没有可选的前置步骤'))
   form.append(list)
  }
  const controls=box('wf-bar')
  const submit=button('应用修改',null,'wf-primary')
  submit.type='submit'
  controls.append(submit,button('取消',()=>{selected='';render()}))
  if(s){
   const remove=button('删除步骤',()=>{
    if(!confirm('删除「'+s.name+'」和它的全部连线？'))return
    const data=structuredClone(flow)
    data.steps=data.steps.filter(t=>t.id!==s.id)
    for(const t of data.steps)t.after=t.after.filter(id=>id!==s.id)
    update(data,points.filter((p,i)=>flow.steps[i].id!==s.id),'')
   },'wf-remove')
   remove.disabled=flow.steps.length===1
   controls.append(remove)
  }
  const feedback=node('span','','wf-feedback')
  feedback.setAttribute('role','status')
  controls.append(feedback)
  form.append(controls)
  form.oninput=()=>{dirty=true;feedback.textContent='还未应用'}
  form.onsubmit=e=>{
   e.preventDefault()
   const values=new FormData(form)
   const data=structuredClone(flow)
   const dest=s?data.steps.find(t=>t.id===s.id):data
   for(const key of Object.keys(fields))dest[key]=values.get(key).trim()
   if(s){
    const ids=values.getAll('after')
    dest.after=s.after.filter(id=>ids.includes(id)).concat(ids.filter(id=>!s.after.includes(id)))
   }else dest.dependencies=dest.dependencies.split(/\r?\n/).map(t=>t.trim()).filter(Boolean)
   if(update(data,points)){
    say('已应用修改。要保留改动，请保存草稿或导出文件。')
   }else feedback.textContent=notice.textContent
  }
  inspect.append(form)
 }
 function add(){
  if(!confirmDiscard())return
  let i=flow.steps.length+1
  while(flow.steps.some(s=>s.id==='step'+i))i++
  const id='step'+i
  const parent=current()||flow.steps.at(-1)
  const data=structuredClone(flow)
  data.steps.push({id,name:'新步骤',detail:'填写操作说明',failure:'填写处理办法',after:[parent.id]})
  const [a,b]=points[flow.steps.indexOf(parent)]
  let cx=a+(vertical?0:242),cy=b+(vertical?124:0)
  while(points.some(([px,py])=>Math.abs(cx-px)<width+16&&Math.abs(cy-py)<height+16)){
   if(vertical)cx+=190
   else cy+=124
  }
  if(update(data,cx>20000||cy>20000?null:[...points,[cx,cy]],id)){
   center(flow.steps.length-1)
   inspect.querySelector('input').select()
   reveal()
  }
 }
 function load(text,local){
  const state=readWorkflowFile(text)
  if(!state){say('请检查文件格式。只支持 Hub JSON、草稿和部分 n8n 流程，详见编辑与导入说明。');return}
  if(state.n8n&&!confirm('只提取节点类型和连线，不保留原名称、参数或凭据，也不会运行流程。继续导入吗？'))return
  if(!confirmDiscard()||changed&&pack()!==saved&&!confirm('当前改动还没保存。要替换当前流程吗？'))return
  if(!update(state.flow,state.points,'',state.vertical??(viewport.clientWidth<640)))return
  if(local)saved=pack()
  bar()
  fit()
  say(local?'已恢复本机草稿。':'已导入参考方案。请核对步骤和连线。')
 }
 const file=node('input')
 file.type='file'
 file.accept='.json,application/json'
 file.hidden=true
 file.onchange=async()=>{
  const selectedFile=file.files[0]
  file.value=''
  if(!selectedFile)return
  if(selectedFile.size>1048576){say('请选择不超过 1 MB 的 JSON 文件。');return}
  try{
   const text=await selectedFile.text()
   if(editing)load(text,false)
  }catch{say('无法读取文件，请检查文件内容。')}
 }
 function saveDraft(){
  if(dirty){say('请先应用表单里的修改。');return}
  try{
   const existing=localStorage.getItem(storage)
   if(existing&&existing!==saved&&existing!==pack()&&!confirm('本机已有一份草稿。要覆盖它吗？'))return
   localStorage.setItem(storage,pack())
   saved=pack()
   bar()
   shell.focus({preventScroll:true})
   say('草稿和布局已保存在当前浏览器。')
  }catch{say('浏览器无法保存草稿，请导出草稿文件。')}
 }
 function restoreDraft(){
  let text
  try{text=localStorage.getItem(storage)}catch{say('浏览器无法读取草稿。');return}
  if(text)load(text,true)
  else say('当前浏览器里还没有这份流程的草稿。')
 }
 function exportDraft(){
  if(dirty){say('请先应用表单里的修改。');return}
  const link=node('a')
  link.href=URL.createObjectURL(new Blob([pack()],{type:'application/json'}))
  link.download=flow.id+'.draft.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
 }
 function reset(){
  if(!confirm('还原为原版流程和布局？已保存的本机草稿会保留。'))return
  undo.push(snapshot())
  if(undo.length>60)undo.shift()
  redo.length=0
  const narrow=viewport.clientWidth<640
  restore({flow:original,points:flowLayout(original,narrow),vertical:narrow,changed:false,manual:false,eligible:true,selected:''})
  fit()
 }

 const transfer=node('dialog','','wf-transfer')
 transfer.setAttribute('aria-label','交给 n8n')
 shell.append(transfer)
 transfer.onkeydown=e=>e.stopPropagation()
 function transferPanel(){
  const heading=box('wf-transfer-heading'),message=box('wf-feedback')
  heading.append(node('strong','交给 n8n'),tool('close','关闭交接面板',()=>transfer.close()))
  message.setAttribute('role','status')
  transfer.replaceChildren(heading)
  const intro=node('p',original.title+' · v'+original.version,'wf-source')
  const fallback=node('textarea','','wf-copytext')
  fallback.hidden=true
  fallback.readOnly=true
  fallback.setAttribute('aria-label','手动复制内容')
  async function copyText(text,feedback){
   fallback.hidden=true
   try{
    await navigator.clipboard.writeText(text)
    message.textContent=feedback
   }catch{
    message.textContent='请手动复制下方选中的内容。'
    fallback.value=text
    fallback.hidden=false
    fallback.select()
    fallback.scrollIntoView({block:'nearest'})
   }
  }
  const panel=box('wf-transfer-part')
  if(!eligible||dirty){
   panel.append(node('strong','当前是草稿'),node('p','草稿和导入的文件只供参考。要交接原版，请先保存需要的修改，再还原原版。'))
  }else{
   const code=node('input','','wf-code')
   code.readOnly=true
   code.setAttribute('aria-label','原版交接码')
   code.onclick=()=>code.select()
   const copy=button('复制交接码',()=>copyText(code.value,'已复制交接码，请粘贴到 Manager。'),'wf-primary')
   copy.disabled=true
   const line=box('wf-transfer-line')
   line.append(code,copy)
   panel.append(intro,node('strong','在 Manager 中核对流程'),line,
    node('p','在 Manager 的「知识库 → n8n 工作流」粘贴交接码，选择本机已授权的流程，核对版本后再确认运行。交接码只用于核对原版，不能授权运行。'))
   workflowHandoff(original).then(value=>{
    code.value=value
    copy.disabled=false
   }).catch(()=>{
    line.replaceChildren(node('p','当前浏览器无法计算交接码。请用支持 SHA-256 的浏览器打开 HTTPS 页面或本机预览。'))
   })
  }
  transfer.append(panel)
  const local=box('wf-transfer-part')
  const open=node('a','打开本机 n8n ↗','wf-open')
  open.href='http://localhost:5678/'
  open.target='_blank'
  open.rel='noopener noreferrer'
  open.referrerPolicy='no-referrer'
  const row=box('wf-transfer-line')
  row.append(open)
  if(eligible&&!dirty&&original.id==='wf-rss-editorial'){
   const raw=JSON.stringify(rssReviewExample(),null,2)
   const download=button('下载示例',()=>{
    const link=node('a')
    link.href=URL.createObjectURL(new Blob([raw],{type:'application/json'}))
    link.download='rss-review.n8n.json'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),1000)
   })
   local.append(node('strong','在 n8n 中试用固定示例'),
    node('p','示例用 6 个节点、7 条连线处理 3 条内置样本，去重后剩 2 条。它不联网、不读取 RSS，也不执行正文里的 4 个步骤。'),
    node('p','复制后粘贴到 n8n 空白画布，或下载后从工作流菜单导入 JSON 文件。检查节点后手动执行。'),
    node('p','为方便核对结果，这份演示文件开启了手动执行和成功执行记录。只复制节点时，请在 n8n 中核对保存设置。','wf-hint'))
   row.prepend(button('复制示例',()=>copyText(raw,'已复制示例。请在空白 n8n 画布上粘贴。')),download)
  }
  local.append(row,node('p','请先启动本机 n8n。链接会在新标签页打开默认地址 localhost:5678，不传送画布内容。','wf-hint'))
  transfer.append(local,message,fallback)
  transfer.showModal()
 }

 function bar(){
  shell.classList.toggle('wf-editing',editing)
  top.replaceChildren()
  const total=flow.steps.reduce((n,s)=>n+s.after.length,0)
  status.textContent=changed?pack()===saved?'草稿已保存':'草稿未保存':
   {reference:'参考方案',checked:'已检查结构',verified:'已验证运行'}[flow.status]
  info.replaceChildren(status,node('span',flow.steps.length+' 步 · '+total+' 条连线'))
  const edit=button(editing?'结束编辑':'编辑流程',()=>{
   if(!confirmDiscard())return
   editing=!editing
   from=''
   if(!current())selected=''
   render()
   if(editing){
    if(current())reveal()
    else if(viewport.getBoundingClientRect().bottom>innerHeight)shell.scrollIntoView({block:'start'})
   }
  },'wf-edit wf-primary')
  edit.prepend(icon(editing?'check':'edit'))
  const handoff=button('交给 n8n',transferPanel,'wf-handoff')
  top.append(info,handoff,edit,tool(modal.open?'close':'expand',modal.open?'退出大图':'放大工作区',fullscreen))
  tools.replaceChildren()
  if(editing){
   const back=tool('undo','撤销',()=>history(undo,redo))
   const again=tool('redo','重做',()=>history(redo,undo))
   const addStep=button('添加步骤',add)
   addStep.prepend(icon('plus'))
   addStep.disabled=flow.steps.length>=32
   back.disabled=!undo.length
   again.disabled=!redo.length
   tools.append(addStep,button('流程设置',()=>{if(confirmDiscard()){selected='@';from='';render();reveal()}}),
    back,again,button('自动布局',()=>{
     if(confirmDiscard()&&update(flow,null,selected,viewport.clientWidth<640))fit()
    }),button('保存草稿',saveDraft),button('恢复草稿',restoreDraft),button('导入 JSON',()=>file.click()),
    file,button('导出草稿',exportDraft),button('还原原版',reset))
  }
  say(from?'点目标步骤完成连线，按 Esc 取消。':editing?'拖动步骤可调整位置。从输出端拖到下一步即可连线，点线可断开。':'点步骤看说明，拖动画布平移。')
 }
 function render(){
  const active=shell.contains(document.activeElement)||drag?.active
  bar()
  draw()
  inspector()
  const reader=workflowReader(flow,node,()=>dirty)
  const hint=node('details')
  hint.append(node('summary','编辑与导入说明'),
   node('p','选中步骤后，用 Alt + 方向键移动，用 Ctrl + Z 或 ⌘ + Z 撤销。每份流程只保留一份本机草稿。要换浏览器或端口，请先导出草稿，保留节点位置。'),
   node('p','可导入 Hub JSON、草稿和部分 n8n 文件，限 1 MB、32 步。n8n 流程须由一个手动触发器启动，其余节点只支持设置字段、合并和去重。导入时只保留节点类型和连线，舍弃原名称、参数和凭据。'))
  read.replaceChildren(hint,...reader.childNodes)
  if(changed)read.prepend(node('strong',flow.title))
  if(active&&!shell.contains(document.activeElement))shell.focus({preventScroll:true})
 }
 points=flowLayout(flow,vertical)
 render()
 return root
}
// END HUB WORKFLOW PANEL
function presentation(body,scope){
 const format=parsePresentation(body)
 if(format?.kind==='workflow')return workflowPanel(parseWorkflow(format.body),node,scope)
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
 if(r.body)article.append(presentation(r.body,r.projectId+'|'+r.id))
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
