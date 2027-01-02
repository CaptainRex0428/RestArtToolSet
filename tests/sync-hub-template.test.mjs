import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext,Script} from 'node:vm'
import {templateRows,projectTemplates} from '../build-workflow-index.mjs'
import {webcrypto,createHash} from 'node:crypto'
import {canonicalKnowledge,contentId} from '../plugins/turing-sync/knowledge-contract.mjs'

const read=name=>readFileSync(new URL('../plugins/turing-sync/template/'+name,import.meta.url),'utf8').replaceAll('\r\n','\n')
const html=read('index.html')
const script=html.split('<script>')[1].split('</script>')[0]
const validator=/\/\/ BEGIN HUB VALIDATOR[\s\S]+?\/\/ END HUB VALIDATOR/
const {library,matches,related,validateHubIndex}=runInNewContext(script.split('// END HUB MODEL')[0]+
 '\n;({library,matches,related,validateHubIndex})',{crypto:webcrypto,TextEncoder})
const row=(projectId,entry)=>({id:contentId(projectId,entry),projectId,entry})
const knowledge=(project,id,extra={})=>row(project,canonicalKnowledge({
 knowledgeId:id,version:1,title:'画面检查',summary:'核对贴图',body:'检查颜色空间',section:'知识库',scenario:'设计与创作',
 assetType:'知识与规范',visibility:'public',level:'reviewed',validation:'verified',...extra
},'2026-01-03T09:00:00.000Z'))
const encode=items=>JSON.stringify({schema:1,items:[...items].sort((a,b)=>a.id.localeCompare(b.id))})

test('Hub template embeds the complete validator and model without external renderers',()=>{
 assert.ok(html.includes('__HUB_OWNER__')&&html.includes('__HUB_REPO__'))
 assert.equal(script.match(validator)[0],read('validate.mjs').match(validator)[0])
 assert.ok(Buffer.byteLength(html)<=4*1024*1024)
 assert.doesNotThrow(()=>new Script(script))
 assert.doesNotMatch(html,/innerHTML|outerHTML|insertAdjacentHTML|document\.write|<script\s+src|<link\s+rel="stylesheet"|sessionStorage|sendBeacon/)
 // Only the legacy draft reader and local workflow library may touch browser storage.
 const panel=script.match(/\/\/ BEGIN HUB WORKFLOW PANEL[\s\S]+?\/\/ END HUB WORKFLOW PANEL/)[0]
 assert.match(panel,/const storage='hub\.workflow\.v1\.'\+original\.id/)
 assert.match(panel,/function writeLibrary\(rows,expected\)\{[^]*?localStorage\.setItem\(libraryKey,text\)/)
 assert.match(panel,/const libraryText=\(\)=>host\?\.store\?host\.store\.read\(\):localStorage\.getItem\(libraryKey\)/)
 assert.ok(panel.includes("'hub.workflow.library.v2'"))
 assert.match(panel,/function restoreDraft\(\)\{[^]*?localStorage\.getItem\(storage\)/)
 assert.equal(html.match(/localStorage/g).length,3)
 assert.match(html,/connect-src 'self'/)
 assert.match(script,/fetch\('\.\/index\.json'.*credentials:'omit'.*redirect:'error'.*mode:'same-origin'/)
 assert.equal(script.match(/\bfetch\(/g).length,1)
})

test('related resolves exact same-project latest IDs and only records incoming links from current versions',async()=>{
 const original=knowledge('studio','A',{related:['old']})
 const revised=knowledge('studio','A',{version:2,supersedes:original.id,related:['B','missing'],capabilities:['demo-skill']})
 const target=knowledge('studio','B',{related:['A']})
 const other=knowledge('lab','A',{related:['B']})
 const old=knowledge('studio','old')
 const items=await validateHubIndex(encode([original,revised,target,other,old,knowledge('lab','missing')]))
 const db=library(items)
 assert.equal(db.rows.length,5)
 assert.equal(db.links,2)
 assert.equal(db.byId.get(original.id).entry.version,1)
 assert.deepEqual(Array.from(db.chains.get('studio/A'),r=>r.id),[revised.id,original.id])
 assert.deepEqual(Array.from(related(db,revised).missing),['missing'])
 assert.deepEqual(Array.from(related(db,revised).incoming,r=>r.id),[target.id])
 assert.equal(related(db,original).outgoing[0].id,old.id)
 assert.equal(related(db,old).incoming.length,0)
 assert.equal(related(db,other).outgoing.length,0)
 assert.equal(matches(db,'studio','颜色 DEMO-skill',[['assetType','知识与规范'],['scenario','设计与创作'],['section','知识库']])[0].id,revised.id)
 assert.equal(matches(db,'lab','demo-skill',[]).length,0)
})

test('empty and mixed Hub indexes preserve notes and assets, malformed updates fail closed',async()=>{
 assert.equal(library(await validateHubIndex(encode([]))).rows.length,0)
 const asset=row('demo',{type:'asset',kind:'skill',id:'glb',version:null,digest:'a'.repeat(64)})
 const note=row('demo',{type:'note',eventId:'abc',kind:'fix',summary:'修复模型',evidence:['docs/test.md']})
 const raw=encode([asset,note])
 const db=library(await validateHubIndex(raw))
 assert.equal(matches(db,'demo','test',[['kind','fix']])[0].id,note.id)
 assert.equal(matches(db,'demo','glb',[['kind','skill']])[0].id,asset.id)
 for(const invalid of [raw+'\n','\ufeff'+raw,raw.replace('修复模型','内容被改动'),encode([asset,asset])])
  await assert.rejects(validateHubIndex(invalid))
 assert.equal(db.rows.length,2)
})

test('local files and streams reject invalid UTF-8 or oversize input before publication',async()=>{
 const source=script.slice(script.indexOf('const max=4*1024*1024'),script.indexOf('async function load(file)'))
 let requests=0
 const readIndex=runInNewContext(source+';readIndex',{TextDecoder,AbortSignal,fetch:async()=>{
  requests++
  return new Response(new Uint8Array(4*1024*1024+1))
 }})
 await assert.rejects(readIndex({size:4*1024*1024+1}),/SIZE/)
 await assert.rejects(readIndex({size:1,arrayBuffer:()=>new Uint8Array([255])}))
 assert.equal(requests,0)
 await assert.rejects(readIndex(),/SIZE/)
 assert.equal(requests,1)
})

// Execute the actual embedded functions, including the same parser as the website.
const helpers=script.slice(script.indexOf('function parsePresentation'),script.indexOf('// BEGIN HUB MODEL'))
const templates=script.slice(script.indexOf('function eyeDemo()'),script.indexOf('function detail(row)'))
function renderFixture(){
 const copied=[]
 const node=(tag,text='',cls='')=>({tag,text,cls,children:[],append(...nodes){this.children.push(...nodes)},
  setAttribute(){},get valueAsNumber(){return Number(this.value)}})
 return runInNewContext(helpers+'\n'+templates+'\n;({parsePresentation,splitBlocks,presentation,drawEye,copied})',
  {node,copied,navigator:{clipboard:{writeText:s=>copied.push(s)}},requestAnimationFrame:()=>1})
}

test('Hub requires an exact known first line and a non-empty body; legacy content remains plain text',()=>{
 const {parsePresentation,presentation}=renderFixture()
 for(const raw of ['plain','[hub:prompt]','[hub:article]\n  ',' [hub:prompt]\nabc','prefix\n[hub:solution]\nabc',
  '[hub:render:unknown]\nabc','[hub:render:eye] \nabc','[hub:Prompt]\nabc']){
  assert.equal(parsePresentation(raw),null)
  assert.equal(presentation(raw).text,raw)
 }
 assert.equal(parsePresentation('[hub:prompt]\r\n测试').body,'测试')
})

test('articles and solutions only construct text, list, heading and code nodes',()=>{
 const {presentation}=renderFixture()
 const raw='## 要点\n### 操作\n- first\n- second\n\n<b>text</b>\n```js\nthrow Error("not run")\n```'
 for(const kind of ['article','solution']){
  const blocks=presentation('[hub:'+kind+']\n'+raw).children
  assert.deepEqual(blocks.map(b=>b.tag),['h2','h3','ul','p','pre'])
  assert.equal(blocks[2].children.length,2)
  assert.equal(blocks[3].text,'<b>text</b>')
  assert.equal(blocks[4].children[0].text,'throw Error("not run")')
 }
})

test('prompt copying is explicit and excludes the marker without trimming or interpreting text',async()=>{
 const {presentation,copied}=renderFixture()
 const body='## literal\n- prompt\n  中文'
 const panel=presentation('[hub:prompt]\n'+body).children[0]
 assert.equal(panel.children[1].text,body)
 assert.equal(copied.length,0)
 await panel.children[0].children[2].onclick()
 assert.deepEqual(copied,[body])
})

test('eye demo resets controls and lights two distinct models using the built-in drawing function',()=>{
 const {presentation,drawEye}=renderFixture()
 const demo=presentation('[hub:render:eye]\n## 光照').children[0]
 const [angle,rough]=demo.children[2].children.map(label=>label.children[1])
 assert.deepEqual([angle.min,angle.max,angle.value,rough.min,rough.max,rough.value],[-70,70,36,.06,.6,.13])
 angle.value=0;rough.value=.4;demo.children[0].children[1].onclick()
 assert.deepEqual([angle.value,rough.value],[36,.13])
 function pixels(curved,light){
  let result
  const ctx={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData:image=>{result=image.data}}
  drawEye({width:60,height:60,getContext:()=>ctx},light,.13,curved)
  return Buffer.from(result)
 }
 assert.notDeepEqual(pixels(false,36),pixels(true,36))
 assert.notDeepEqual(pixels(true,36),pixels(true,-36))
})

test('the four render modes preserve canonical entry identifiers and public index bytes',async()=>{
 const raw=encode(['article','solution','prompt','render:eye'].map((kind,i)=>
  knowledge('demo','record-'+i,{body:'[hub:'+kind+']\n## 说明\n- 示例'})))
 const rows=await validateHubIndex(raw)
 const db=library(rows)
 for(const row of db.rows)renderFixture().presentation(row.entry.body)
 assert.equal(encode(rows),raw)
})

test('workflow references validate a bounded DAG and share one renderer with Manager',async()=>{
 const manager=readFileSync(new URL('../plugins/turing-manager/hub.js',import.meta.url),'utf8').replaceAll('\r\n','\n')
 for(const key of ['CONTRACT','PANEL']){
  const block=manager.match(new RegExp('// BEGIN HUB WORKFLOW '+key+'[\\s\\S]+?// END HUB WORKFLOW '+key))[0]
  assert.ok(script.includes(block))
  if(key==='PANEL'){
   assert.ok(script.includes("presentation(e.body,row.projectId+'|'+row.id)"))
   assert.ok(manager.includes("presentation(r.body,r.projectId+'|'+r.id)"))
   for(const s of [script,manager])assert.ok(s.includes('workflowPanel(parseWorkflow(format.body),node,scope)'))
   assert.doesNotMatch(block,/fetch\(|XMLHttpRequest|WebSocket|location\.hash|location\.href/)
  }
  if(key==='CONTRACT')assert.ok(read('validate.mjs').includes(block))
 }
 const first={id:'pick',name:'读取',detail:'接收条目',after:[],failure:'检查源'}
 const flow={schema:1,id:'rss',title:'示例',version:'1.0.0',status:'reference',trigger:'手动',input:'文章',output:'待审',
  source:'原创',dependencies:['RSS'],steps:[first,{...first,id:'draft',after:['pick']},{...first,id:'check',after:['pick']},
   {...first,id:'join',after:['draft','check']}]}
 const marker='[hub:workflow]\n'
 const {presentation,copied}=renderFixture()
 const panel=presentation(marker+JSON.stringify(flow))
 assert.equal(panel.cls,'hub-flow')
 assert.deepEqual(panel.children.filter(c=>c.cls==='flow-row').map(c=>c.children.length),[1,2,1])
 assert.equal(copied.length,0)
 await panel.children.find(c=>c.cls==='flow-actions').children[0].onclick()
 assert.deepEqual(JSON.parse(copied[0]),flow)
 for(const extra of [{steps:[]},{steps:[first,first]},{steps:[{...first,after:['pick']}]},
  {steps:[{...first,after:['draft']},flow.steps[1]]},{steps:[first,{...first,id:'dup',after:['pick','pick']}]},
  {steps:Array.from({length:33},(_,i)=>({...first,id:'a'+i}))},{id:'../wrong'},{source:'https://example.org'},
  {script:'bad()'},{status:'ok'},{title:'<script>'},{dependencies:['RSS','RSS']}]){
  const raw=marker+JSON.stringify({...flow,...extra})
  assert.equal(presentation(raw).text,raw)
 }
 for(const body of ['{',JSON.stringify(flow).replace('"id":"rss"','"id":"x","id":"rss"')]){
  assert.equal(presentation(marker+body).text,marker+body)
 }
})

const editor=runInNewContext(helpers+'\n'+templates+'\n;({flowLayout,orderWorkflow,readWorkflowFile,workflowText,workflowTemplates,pastedWorkflow})')
const readFlow=data=>editor.readWorkflowFile(JSON.stringify(data))
const portable=value=>JSON.parse(JSON.stringify(value))
const edge=(node,index=0)=>({node,index,type:'main'})
const ports=(...links)=>({main:[links]})
const sample=()=>({
 name:'private flow',credentials:{secret:'private text'},
 nodes:['manualTrigger','set','set','merge','removeDuplicates'].map((type,i)=>({
  type:'n8n-nodes-base.'+type,name:'private'+i,parameters:{value:'private expression'},credentials:{id:'private key'}
 })),
 connections:{private0:ports(edge('private1'),edge('private2')),private1:ports(edge('private3',1)),
  private2:ports(edge('private3')),private3:ports(edge('private4'))}
})

test('workflow import retains only bounded manual DAG topology and ordered merge ports',()=>{
 const source=sample()
 const {flow,n8n}=readFlow(source)
 assert.equal(n8n,true)
 assert.equal(readFlow(flow).n8n,undefined)
 assert.equal(readFlow({...source,schema:1}),null)
 assert.equal(flow.status,'reference')
 assert.doesNotMatch(JSON.stringify(flow),/private|credentials|parameters/)
 assert.deepEqual(portable(flow.steps.map(s=>s.after)),[[],['step1'],['step1'],['step3','step2'],['step4']])
 const invalid=(edit)=>{
  const obj=sample()
  edit(obj.nodes,obj.connections)
  assert.equal(readFlow(obj),null)
 }
 invalid(n=>n[0].type='n8n-nodes-base.httpRequest')
 invalid(n=>n[1].type='n8n-nodes-base.if')
 invalid(n=>n[1].type=n[0].type)
 invalid(n=>n[1].name=n[0].name)
 invalid(n=>n[1].disabled=true)
 invalid(n=>n[1].continueOnFail=true)
 invalid(n=>n[1].onError='continueErrorOutput')
 invalid((n,c)=>delete c.private0)
 invalid((n,c)=>delete c.private2)
 invalid((n,c)=>c.private1.main[0][0].index=0)
 invalid((n,c)=>c.private1.main[0][0].index=2)
 invalid((n,c)=>c.private1.main[0].push(edge('private3',2)))
 invalid((n,c)=>c.private1.main[0].push(edge('private4')))
 invalid((n,c)=>c.private0.main.push([]))
 invalid((n,c)=>c.private0.error=[])
 invalid((n,c)=>c.private4=ports(edge('missing')))
 invalid((n,c)=>c.private4=ports(edge('private3',2)))
 invalid((n,c)=>c.private4=ports(edge('private0')))
 const chain={nodes:[],connections:{}}
 for(let i=0;i<=32;i++){
  chain.nodes.push({...source.nodes[i?1:0],name:'N'+i})
  if(i)chain.connections['N'+(i-1)]=ports(edge('N'+i))
  if(i===31)assert.equal(readFlow(chain).flow.steps.length,32)
 }
 assert.equal(readFlow(chain),null)
})

test('editing preserves the original and portable drafts, rejects cycles and downgrades untrusted badges',()=>{
 const {flow}=readFlow(sample())
 flow.status='verified'
 const original=JSON.stringify(flow)
 const data=structuredClone(flow)
 data.steps.reverse()
 const ordered=editor.orderWorkflow(data)
 assert.equal(ordered.status,'reference')
 assert.equal(ordered.steps[0].id,'step1')
 ordered.steps[0].after.push('step5')
 assert.equal(editor.orderWorkflow(ordered),null)
 const points=editor.flowLayout(flow,false)
 assert.equal(points[1][0],points[2][0])
 assert.notEqual(points[1][1],points[2][1])
 assert.ok(points[3][0]>points[1][0])
 assert.deepEqual(portable(editor.flowLayout(flow,true)[0]),[0,0])
 const file={format:'hub-layout-1',body:original,points,vertical:false}
 const restored=readFlow(file)
 assert.equal(restored.flow.status,'reference')
 assert.deepEqual(portable(restored.points),portable(points))
 assert.equal(JSON.stringify(flow),original)
 assert.equal(editor.readWorkflowFile(editor.workflowText(flow)).flow.status,'reference')
 for(const invalid of [{body:'{}'},{vertical:1},{points:[]},{points:points.map(()=>[20001,0])},
  {points:points.map(()=>['1',0])},{body:original.replace('"schema":','"schema":1,"schema":')}]){
  assert.equal(readFlow({...file,...invalid}),null)
 }
 assert.equal(editor.readWorkflowFile(' '.repeat(1048576)+original),null)
 const css=readFileSync(new URL('../plugins/turing-manager/hub.css',import.meta.url),'utf8').replaceAll('\r\n','\n')
 const styles=css.match(/\/\* BEGIN HUB WORKFLOW \*\/[\s\S]+?\/\* END HUB WORKFLOW \*\//)[0]
 assert.ok(html.includes(styles)&&styles.includes('.wf-viewport'))
})

test('breakpoint changes only redraw the directory while the workflow editor stays mounted',()=>{
 const refresh=script.match(/desk=workbench\(next\.rows,[^\n]+link,reason=>\{[\s\S]+?\n  \}\)/)[0]
 const states=[]
 const ctx={desk:null,page:3,workbench:(_rows,_catalog,_label,_link,cb)=>({draw(){states.push('draw')},refresh:cb}),
  next:{rows:[]},all:{},link:()=>{},browse:()=>states.push('browse'),$:()=>({hidden:false})}
 runInNewContext(refresh,ctx)
 ctx.desk.refresh('resize')
 assert.deepEqual(states,['draw'])
 assert.equal(ctx.page,3)
 ctx.desk.refresh()
 assert.deepEqual(states,['draw','browse'])
 assert.equal(ctx.page,0)
 const manager=read('../../turing-manager/hub.js')
 const redraw=manager.match(/desk=workbench\(db\.rows,[^\n]+link,reason=>\{[\s\S]+?\n  \}\)/)[0]
 Object.assign(ctx,{db:{rows:[]},data:{},title:()=>{},directory:()=>states.push('directory'),page:2})
 runInNewContext(redraw,ctx)
 ctx.desk.refresh('resize')
 assert.equal(ctx.page,2)
 assert.equal(states.at(-1),'draw')
 ctx.desk.refresh()
 assert.equal(states.at(-1),'directory')
 assert.ok(script.includes("compact.onchange=()=>{choices.open=treeOpen=!compact.matches;refresh('resize')}"))
 assert.ok(script.includes("if(!online||['#studio','#new','#library','#templates'].includes(location.hash)||location.hash.startsWith('#templates/'))render()\nif(online)load()"))
})

test('the gallery projects only the public native workflow files with their original digests',()=>{
 const rows=templateRows()
 assert.equal(projectTemplates(),10)
 assert.deepEqual(portable(editor.workflowTemplates),rows)
 assert.equal(new Set(rows.map(t=>t.pluginId)).size,10)
 for(const row of rows){
  assert.deepEqual(Object.keys(row),['pluginId','pluginVersion','skillId','direction','keywords','sha256','flow'])
  const tail=row.pluginId==='turing-mcp'?'skills/turing-mcp/references/workflow-example.json':'workflows/'+row.flow.id+'.json'
  const raw=read('../../'+row.pluginId+'/'+tail)
  assert.equal(createHash('sha256').update(raw).digest('hex'),row.sha256)
  assert.deepEqual(JSON.parse(raw),row.flow)
  assert.deepEqual(portable(editor.pastedWorkflow(JSON.stringify(row.flow)).item),row)
 }
 assert.doesNotMatch(JSON.stringify(rows),/n8n-\d+-|upstream|snapshots|workflow\.library/)
})
test('manual paste accepts only portable V1/V2, preserves branch fields and rejects hidden or executable data',()=>{
 const flow=templateRows()[0].flow
 for(const schema of [1,2]){
  const source={...flow,schema,status:'verified',id:'external',steps:flow.steps.map(({kind,when,ref,...rest})=>schema===1?rest:{...rest,kind,when,ref})}
  const parsed=editor.pastedWorkflow(JSON.stringify(source))
  assert.deepEqual(portable(parsed.source),{...source,status:'reference'})
  assert.equal(parsed.item,undefined)
  for(const extra of [{script:'run()'},{approval:true},{permissions:['admin']},{snapshots:[]},{steps:[]}]){
   assert.equal(editor.pastedWorkflow(JSON.stringify({...source,...extra})),null)
  }
  assert.equal(editor.pastedWorkflow(JSON.stringify(source).replace('{','{"schema":1,')),null)
 }
 for(const raw of ['','{','<script>',JSON.stringify({body:flow,format:'hub-layout-2'}),JSON.stringify({nodes:[],connections:{}})])assert.equal(editor.pastedWorkflow(raw),null)
 assert.doesNotMatch(templates,/clipboard\.read/)
 assert.equal(templates.split("['粘贴 JSON',pasteFlow").length,3)
})
