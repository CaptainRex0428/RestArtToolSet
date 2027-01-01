import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {taskSearch} from '../plugins/turing-mcp/task-context.mjs'
import {route} from '../plugins/turing-mcp/routing.mjs'
import {registry} from '../plugins/turing-mcp/registry.mjs'
import {readWorkflowIndex} from '../plugins/turing-mcp/workflow-index.mjs'
import {workflowDetail} from '../plugins/turing-mcp/workflow-search.mjs'
import {localResult,validateInput} from '../plugins/turing-mcp/workflow-local.mjs'

const sha=s=>createHash('sha256').update(s).digest('hex')
const pluginId='turing-development',skillId='turing-automation',version='0.7.0',workflowId='wf-rss-review'
const scope={projectId:'wf-test',root:'fixture'}
const query='每天把 RSS 文章去重后生成待审摘要'
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workflow-core-')),folder=path.join(dir,'workflows')
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 const pack={dir,pluginId,version,skills:[skillId],hash:sha('pack')}
 assert.equal(readWorkflowIndex(dir,pack),null)
 fs.mkdirSync(folder)
 const write=(name,data)=>{
  const text=JSON.stringify(data,null,2)+'\n'
  fs.writeFileSync(path.join(folder,name+'.json'),text.replaceAll('\n','\r\n'))
  return sha(text)
 }
 const body={schema:1,id:workflowId,title:'RSS 去重',version:'1.0.1',status:'verified',trigger:'整理',input:'记录',output:'摘要',
  source:'测试样例',dependencies:[],steps:[{id:'start',name:'开始',after:[],detail:'输入',failure:'退出'},{id:'end',name:'处理',after:['start'],detail:'去重',failure:'退出'}]}
 const upstream={schema:1,source:'https://github.com/Zie619/n8n-workflows',current:'1'.repeat(40),historical:'2'.repeat(40),
  items:[{id:'n8n-1122-abcd1234',title:'Telegram Google Sheets',path:'workflows/Telegram/1122 a#.json',keywords:['telegram','表格','消息'],
   nodes:['telegramTrigger','googleSheets'],state:'broken',history:'valid',basis:'historical',flow:['telegramTrigger','googleSheets'],edges:[[0,1],[1,0]]}]}
 const save=()=>write('index',{schema:1,pluginId,version,workflows:[{id:body.id,title:body.title,skillId,version:body.version,status:body.status,
  keywords:['RSS','摘要','文章','生成'],sha256:write(workflowId,body)}],upstream:{skillId,count:upstream.items.length,sha256:write('upstream',upstream)}})
 save()
 const indexed={items:[{pluginId,pluginVersion:version,skillId,description:'订阅源去重',fingerprint:sha('skill'),agents:[],solutions:[]}],
  sources:[],workflowScopes:[{pluginId,version,status:'ready',items:[skillId]}]}
 const access={enabled:()=>true,eligibility:key=>['routing_candidates','workflows'].includes(key)?'permitted':'denied',
  call:key=>{assert.equal(key,'routing_candidates');return indexed},workflowPackage:()=>pack}
 const find=q=>taskSearch(access,{...scope,query:q},['workflows']).results.workflows
 const detail=(id=workflowId)=>workflowDetail(access,{...scope,pluginId,workflowId:id})
 const routing=q=>route(access,{...scope,query:q},{workflows:find(q)})
 return {access,indexed,find,detail,routing,body,upstream,save,write,pack,dir}
}

test('workflow references are scoped, compact and traceable by topic, ID or template number',t=>{
 const {access,indexed,find,detail,routing}=fixture(t)
 const primary=find(query).items[0]
 assert.equal(primary.workflowId,workflowId)
 assert.equal(primary.body,undefined)
 const run=routing(query).tasks[0]
 assert.equal(run.readOnly,true)
 assert.equal(run.hostRun.entry,'workflow-run.mjs')
 assert.equal(run.hostRun.action,'run')
 assert.equal(run.hostRun.executed,false)
 assert.equal(run.hostRun.network,false)
 assert.equal(run.workflows[0].lookup.workflowId,workflowId)
 for(const q of ['n8n 1122','1122','给我一个 Telegram 收到消息后写入表格的参考流程','n8n-1122-abcd1234']){
  const first=find(q).items[0]
  assert.equal(first.workflowId,'n8n-1122-abcd1234',q)
  assert.equal(first.flow,undefined)
  assert.equal(first.path,undefined)
  const row=detail(first.workflowId)
  assert.equal(row.basis,'historical')
  assert.deepEqual(row.edges,[[0,1],[1,0]])
  assert.match(row.historicalURL,/\/2{40}\/workflows\/Telegram\/1122%20a%23\.json$/)
  assert.ok(!routing(q).tasks.some(task=>task.hostRun))
 }
 const n8n=routing('查看我的 n8n 实例工作流').tasks[0]?.hostRun
 assert.equal(n8n?.entry,'n8n-run.mjs')
 assert.deepEqual(n8n.request,{action:'plan'})
 assert.ok(!routing('不要执行 RSS 去重').tasks.some(task=>task.hostRun))
 assert.equal(find('n8n 7788').items.length,0)
 const page=offset=>registry(access,{...scope,query:'*',registry:{kind:'workflow',offset},limit:1})
 assert.equal(page(0).total,2)
 assert.equal(page(0).next,1)
 assert.equal(page(1).next,null)
 assert.notEqual(page(0).items[0].key,page(1).items[0].key)
 indexed.workflowScopes[0].status='conflict'
 assert.equal(find(query).omissions[0].reason,'PACK_CONFLICT')
 assert.throws(()=>detail(),/PACK_CONFLICT/)
 indexed.workflowScopes[0].status='ready'
 indexed.workflowScopes[0].items=[]
 assert.equal(page(0).total,0)
 assert.equal(find(query).items.length,0)
 assert.throws(()=>detail(),/WORKFLOW_UNAVAILABLE/)
 indexed.workflowScopes[0].items=[skillId]
 access.enabled=()=>false
 assert.equal(find(query).items.length,0)
})

test('reject unsigned changes, invalid graph indices, executable fields and source paths',t=>{
 const {pack,dir,upstream,body,save,write}=fixture(t)
 const verify=()=>readWorkflowIndex(dir,pack)
 const bad=()=>assert.throws(verify,/WORKFLOW_INDEX_INVALID/)
 verify()
 write(workflowId,{...body,title:'篡改'})
 bad()
 save()
 const original=structuredClone(upstream.items[0])
 for(const patch of [{path:'workflows/../secret.json'},{path:'https://example.org/a.json'},{edges:[[0,2]]},{edges:[[1,-1]]},
  {basis:'current'},{command:'not allowed'},{nodes:['authorization: SECRET']}]){
  upstream.items[0]={...original,...patch}
  save()
  bad()
 }
 upstream.items[0]=original
 body.steps[0].after=['end']
 save()
 bad()
 body.steps[0].after=[]
 body.steps[0].command='blocked'
 save()
 bad()
})

test('RSS local action is explicit, deterministic, revision preserving and bounded',t=>{
 const {detail}=fixture(t)
 const row=detail(),request={action:'run',pluginId,workflowId,fingerprint:row.fingerprint}
 const item={title:'入门',url:'https://example.org/share?utm_source=x#post',summary:'内容'}
 const items=[item,{...item,url:'https://example.org/share'},{...item,summary:'修订'}]
 const run=(r,q=query)=>localResult(row,{...request,items,...r},q)
 const result=run()
 assert.equal(result.duplicateCount,1)
 assert.equal(result.reviewCount,2)
 assert.equal(result.groups[0].hostname,'example.org')
 assert.equal(result.groups[0].items[0].url,'https://example.org/share')
 assert.equal(result.published,false)
 assert.equal(result.resultId,run({items:items.toReversed()}).resultId)
 assert.equal(run({items:undefined,action:'plan'}).executed,false)
 assert.throws(()=>run({fingerprint:'0'.repeat(64)}),/WORKFLOW_STALE/)
 assert.throws(()=>run({},'只看 RSS 去重流程'),/INVALID_INPUT/)
 assert.throws(()=>run({},'帮我在 n8n 做 RSS 整理'),/INVALID_INPUT/)
 for(const input of [[{...item,url:'file:///tmp/a'}],[{...item,url:'https://example.org?a=1&token=x'}],[{...item,command:'x'}],Array(101).fill(item)]){
  assert.throws(()=>run({items:input}),/INVALID_INPUT/)
 }
 assert.throws(()=>validateInput({query,request:{...request,command:'x'}}),/INVALID_INPUT/)
 const ext=detail('n8n-1122-abcd1234')
 assert.throws(()=>localResult(ext,{...request,fingerprint:ext.fingerprint},query),/WORKFLOW_REFERENCE_ONLY/)
})

test('all nine shipped packs rank linked service nodes before incidental words without executing anything',()=>{
 const packs=new Map(),indexed={items:[],workflowScopes:[],sources:[]}
 const base=path.join(import.meta.dirname,'..','plugins')
 for(const pluginId of fs.readdirSync(base)){
  const dir=path.join(base,pluginId)
  if(!fs.existsSync(path.join(dir,'workflows','index.json')))continue
  const {version,skills}=JSON.parse(fs.readFileSync(path.join(dir,'pack.json'),'utf8'))
  const pack={pluginId,version,skills,dir,hash:sha(pluginId)}
  packs.set(pluginId,pack)
  indexed.workflowScopes.push({pluginId,version,items:skills,status:'ready'})
  for(const skillId of skills)indexed.items.push({pluginId,pluginVersion:version,skillId,
   description:skillId,agents:[],solutions:[],fingerprint:sha(skillId)})
 }
 const access={enabled:()=>true,eligibility:key=>['routing_candidates','workflows'].includes(key)?'permitted':'denied',
  call:key=>{assert.equal(key,'routing_candidates');return indexed},workflowPackage:id=>packs.get(id)}
 const find=query=>taskSearch(access,{...scope,query},['workflows']).results.workflows
 const inspect=item=>workflowDetail(access,{...scope,pluginId:item.pluginId,workflowId:item.workflowId})
 assert.equal(packs.size,9)
 // Ship the real frontmatter into the routing test. A high-frequency phrase
 // in the orchestration skill can otherwise steal a second business task.
 const scopeIds=['turing-operations','turing-development','turing-mcp','turing-sync','turing-keeper']
 const tasks=scopeIds.flatMap(pluginId=>{
  const dir=path.join(base,pluginId)
  const {version,skills}=JSON.parse(fs.readFileSync(path.join(dir,'skill-index.json'),'utf8'))
  return skills.map(({skillId,description,fingerprint})=>({pluginId,pluginVersion:version,skillId,description,fingerprint,agents:[],solutions:[]}))
 })
 const local={...access,call:key=>({...access.call(key),items:tasks,workflowScopes:indexed.workflowScopes.filter(r=>scopeIds.includes(r.pluginId))})}
 const lookup=query=>{
  const request={...scope,query,limit:12}
  const results=taskSearch(local,request,['workflows']).results
  return route(local,request,results)
 }
 const ops=lookup('我们针对于运营 有没有什么研究方法和工作流，帮我整理一下')
 assert.deepEqual(ops.tasks.map(t=>t.skillId),['turing-operations'])
 assert.ok(ops.tasks[0].workflows.some(w=>w.workflowId==='wf-operations-drop'))
 assert.equal(ops.tasks[0].readOnly,true)
 assert.equal(ops.tasks[0].hostRun,undefined)
 for(const q of ['工作流库','给我看下库里都有什么工作流'])assert.deepEqual(lookup(q).tasks,[])
 const count=JSON.parse(fs.readFileSync(path.join(packs.get(pluginId).dir,'workflows/index.json'))).upstream.count
 assert.ok(count>=2061)
 const browse=find('我想查工作流')
 assert.deepEqual(browse.omissions,[])
 assert.ok(browse.total>=count+9)
 for(const topic of ['工作流库','给我看下库里都有什么工作流','有哪些可用工作流','工作流清单']){
  assert.equal(find(topic).total,browse.total,topic)
 }
 assert.equal(find('查一下 UnlistedPlatformXYZ 工作流').total,0)
 assert.deepEqual(find('3D 工作流').items.map(i=>i.workflowId),['wf-glb-roundtrip'])
 const excel=find('Excel 表格工作流')
 assert.ok(excel.total>0)
 for(const hit of excel.items)assert.ok(inspect(hit).nodes.includes('microsoftExcel'))
 for(const topic of ['n8n RSS 订阅','帮我在 n8n 做 RSS 整理']){
  const workflows=find(topic)
  assert.ok(workflows.total>0)
  assert.ok(workflows.items.every(hit=>hit.mode==='reference'&&hit.workflowId.startsWith('n8n-')))
  const routed=route(access,{...scope,query:topic},{workflows})
  assert.ok(!routed.tasks.some(task=>task.hostRun))
 }
 assert.ok(browse.items.every(r=>r.workflowId.startsWith('wf-')))
 const telegram='Telegram 收到消息后，怎么写进表格？'
 const mail='给我一个自动化工作流，把每天的邮件摘要同步到 Notion'
 for(const [topic,from,to] of [[telegram,'telegramTrigger','googleSheets'],[mail,'gmail','notion']]){
  const workflows=find(topic)
  const hit=workflows.items[0]
  assert.equal(hit.mode,'reference')
  assert.equal(hit.status,'reference')
  assert.deepEqual(hit.nodeMatch,{from,to,hops:1})
  const row=inspect(hit)
  assert.ok(row.edges.some(([a,b])=>row.flow[a]===from&&row.flow[b]===to))
  const routed=route(access,{...scope,query:topic},{workflows})
  assert.equal(routed.status,'ready')
  assert.equal(routed.tasks[0].skillId,skillId)
  assert.equal(routed.tasks[0].readOnly,true)
  assert.equal(routed.tasks[0].hostRun,undefined)
 }
 assert.equal(find(mail).total,4)
 const rssRows=find(query).items
 assert.equal(rssRows[0].workflowId,'wf-rss-review')
 assert.ok(inspect(rssRows[1]).nodes.some(n=>/^rss/i.test(n)))
 const image=find('用 ComfyUI 批量出图怎么设计工作流')
 assert.deepEqual(image.items.map(i=>i.workflowId),['wf-comfyui-batch'])
 const id=find('n8n 1122').items[0].workflowId
 assert.match(id,/^n8n-1122-/)
 for(const input of ['1122',id])assert.deepEqual(find(input).items.map(i=>i.workflowId),[id])
 const first=registry(access,{...scope,query:'*',registry:{kind:'workflow'},limit:8})
 assert.equal(first.total,browse.total)
 assert.equal(first.next,8)
 const last=registry(access,{...scope,query:'*',registry:{kind:'workflow',offset:first.total-1},limit:8})
 assert.equal(last.items.length,1)
 assert.equal(last.next,null)
 indexed.workflowScopes.find(p=>p.pluginId===pluginId).items=[]
 assert.equal(find('1122').total,0)
 assert.equal(find(telegram).total,0)
 assert.throws(()=>inspect(rssRows[0]),/WORKFLOW_UNAVAILABLE/)
})
