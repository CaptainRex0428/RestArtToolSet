import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {EventEmitter} from 'node:events'
import {Readable} from 'node:stream'
import {versioned} from '../plugins/turing-keeper/knowledge.mjs'
import {readPage,routable} from '../plugins/turing-keeper/public-page.mjs'
import {collectInput} from '../plugins/turing-catalog/intake.mjs'
import {validateRecord} from '../plugins/turing-catalog/tool-store.mjs'

const state={projectId:'demo',revision:0}
const preview=(input,store=state)=>versioned('knowledge_preview',{knowledgeRequested:true,...input},store,'demo')
test('offline intake preserves body and supplied facts, freezes a private preview and carries edits across versions',()=>{
  const body='# 工程笔记\n作者：小李\n来源版本：v3\n归属项目：工具箱\n验证依据：样例 A\n引用：guide\n测试正文'
  const draft=preview({body,title:'手写标题',summary:'手写摘要',section:'工具库'})
  assert.deepEqual(draft.metadata,{format:'工具',project:'工具箱',author:'小李',sourceVersion:'v3',evidence:'样例 A'})
  const r=draft.record
  assert.equal(r.title,'手写标题')
  assert.equal(r.summary,'手写摘要')
  assert.equal(r.visibility,'private')
  assert.equal(r.validation,'unverified')
  assert.equal(r.body,body)
  assert.deepEqual(r.related,['guide'])
  assert.equal(r.assetType,'工具与模型')
  let stored
  const apply=patch=>versioned('knowledge_apply',{...draft.input,previewId:draft.previewId,expiresAt:draft.expiresAt,
    confirm:true,...patch},state,'demo',s=>stored=s)
  assert.throws(()=>apply({metadata:{author:'改过'}}))
  assert.throws(()=>apply({readPublicSource:true}))
  assert.equal(apply({}).contentId,draft.contentId)
  const next=preview({body:'# 新标题\n新内容',supersedes:draft.contentId},stored)
  assert.equal(next.record.title,r.title)
  assert.equal(next.record.knowledgeId,r.knowledgeId)
  assert.equal(next.record.version,2)
  assert.deepEqual(next.record.related,r.related)
  assert.throws(()=>preview({body,visibility:'public',level:'reviewed'}))
  assert.throws(()=>preview({body,metadata:{author:'token=leak'}}))
})
test('Hub markers and code samples never supply title, summary or invented links',()=>{
  for(const [marker,format] of Object.entries({solution:'方案',prompt:'提示词',article:'文章','render:eye':'交互演示'})){
    const body='[hub:'+marker+']\n# 标题\n正文\n~~~\n引用：wrong\n作者：wrong\n~~~'
    const plan=preview({body})
    assert.equal(plan.metadata.format,format)
    assert.equal(plan.metadata.author,undefined)
    assert.equal(plan.record.title,'标题')
    assert.equal(plan.record.summary,'正文')
    assert.equal(plan.record.body,body)
    assert.deepEqual(plan.record.related,[])
  }
})
test('one anonymous HTTPS request pins the validated address and stops at the bounded head',async()=>{
  let count=0
  const url='https://github.com/demo/tool'
  const resolve=async()=>[{address:'8.8.8.8'}]
  const request=(target,opt,cb)=>{
    count++
    assert.equal(target.href,url)
    assert.equal(opt.agent,false)
    assert.equal(opt.headers.Authorization,undefined)
    opt.lookup('',{},(_,address)=>assert.equal(address,'8.8.8.8'))
    const res=Readable.from([Buffer.from('<head><script><title>ignore</title></script><title>Mesh</title><meta name="author" content="Ada"><meta content="Inspect mesh" name="description"></head>'),Buffer.alloc(200000)])
    res.headers={'content-type':'text/html','content-length':'200200'}
    res.statusCode=200
    cb(res)
    return new EventEmitter()
  }
  const page=await readPage(url,{resolve,request})
  assert.deepEqual(page,{title:'Mesh',description:'Inspect mesh',author:'Ada'})
  const {record}=collectInput({record:{source:url,name:'Keep'}},page)
  validateRecord(record)
  assert.equal(record.name,'Keep')
  assert.equal(record.author,'Ada')
  assert.equal(record.license,'待核验')
  assert.equal(record.version,'待核验')
  for(const source of ['http://host.net','https://user:pass@host.net','https://localhost','https://host.local',
    'https://127.0.0.1','https://[::1]','https://host.net/?token=1','https://host.net:8443','https://host.net/../x']){
    assert.deepEqual(await readPage(source,{resolve,request}),{})
  }
  for(const address of ['0.1.1.1','127.0.0.1','192.168.0.1','172.16.1.1','169.254.169.254','10.1.2.3','100.64.0.2','192.0.2.3','198.51.100.2','203.0.113.2','224.0.0.1','::1']){
    assert.equal(routable(address),false)
    assert.deepEqual(await readPage(url,{resolve:async()=>[{address:'8.8.8.8'},{address}],request}),{})
  }
  assert.equal(count,1)
  const redirect=(_target,_options,cb)=>{
    const res=Readable.from([])
    res.statusCode=302
    res.headers={location:'https://other.net'}
    cb(res)
    return new EventEmitter()
  }
  assert.deepEqual(await readPage(url,{resolve,request:redirect}),{})
})
test('standalone projections do not depend on sibling installations',()=>{
  const read=f=>readFileSync(new URL('../plugins/turing-'+f,import.meta.url))
  assert.deepEqual(read('keeper/intake.mjs'),read('sync/intake.mjs'))
  assert.deepEqual(read('keeper/public-page.mjs'),read('catalog/public-page.mjs'))
})

test('Distill, Keeper and Hub use the same portable workflow contract',()=>{
  const text=name=>readFileSync(new URL('../plugins/turing-'+name,import.meta.url),'utf8').replaceAll('\r\n','\n')
  const contract=text('sync/hub-taxonomy.mjs').match(/\/\/ BEGIN HUB WORKFLOW CONTRACT[\s\S]+?\/\/ END HUB WORKFLOW CONTRACT/)[0]
  for(const name of ['keeper/intake.mjs','sync/intake.mjs','distill/workflow-contract.mjs','mcp/workflow-contract.mjs','manager/hub-taxonomy.mjs'])assert.ok(text(name).includes(contract),name)
})

test('the portable v2 example stays private and rejects invalid branch references at intake',()=>{
 const flow=JSON.parse(readFileSync(new URL('../plugins/turing-mcp/skills/turing-mcp/references/workflow-example.json',import.meta.url),'utf8'))
 const body='[hub:workflow]\n'+JSON.stringify(flow)
 assert.equal(preview({body}).record.section,'工作流库')
 assert.throws(()=>preview({body:body.replace('check:yes','missing:yes')}))
})
