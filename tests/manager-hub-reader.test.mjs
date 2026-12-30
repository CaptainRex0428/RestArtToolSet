import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {knowledgeManager} from '../plugins/turing-manager/knowledge.mjs'
import {canonicalKnowledge,contentId} from '../plugins/turing-keeper/knowledge-contract.mjs'
import {profileFor} from '../plugins/turing-sync/hub-profile.mjs'
import {decode} from '../plugins/turing-sync/hub-git.mjs'

function fixture(t){
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'manager-reader-')))
 const before=process.env.TURING_SYNC_HOME
 process.env.TURING_SYNC_HOME=dir
 t.after(()=>{
  if(before===undefined)delete process.env.TURING_SYNC_HOME
  else process.env.TURING_SYNC_HOME=before
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
 })
 const config=(url,provider='github',credentialRef='')=>({configured:true,...profileFor(dir,url,'',provider,credentialRef)})
 const first=config('git@github.com:Example/example.github.io')
 const state={current:first,calls:0}
 const manager=knowledgeManager(()=>({version:'0.10.1'}),async(op,args)=>{
  assert.equal(op,'git_profile')
  assert.deepEqual(args,{})
  state.calls++
  return {...state.current,mirror:path.join(dir,'untrusted')}
 })
 const write=(items,extra={})=>{
  fs.mkdirSync(path.dirname(first.mirror),{recursive:true})
  const data={head:'1'.repeat(40),pending:[],items:[...items].sort((a,b)=>a.id<b.id?-1:1),checkedAt:Date.now(),...extra}
  fs.writeFileSync(first.mirror,JSON.stringify(data))
  return data
 }
 return {dir,config,first,state,manager,write,read:()=>manager.browse(first.profile)}
}
const row=(entry,projectId='project')=>({id:contentId(projectId,entry),projectId,entry})
const base=canonicalKnowledge({knowledgeId:'example',version:1,title:'Original',summary:'Reference',
 body:'<b>text</b>',source:'https://example.org/report',level:'reviewed',visibility:'public',validation:'verified',
 section:'项目库',scenario:'工程与开发',assetType:'知识与规范'},new Date(0).toISOString())
const note={type:'note',eventId:'fix',kind:'fix',summary:'Fixed',evidence:['docs/readme.md']}

test('local Hub compiles every public version without evidence and rejects cross-project chains and stale tickets',async t=>{
 const {manager,write,state,config,first}=fixture(t)
 const {localTicket}=await manager.status()
 assert.match(localTicket,/^[a-f0-9]{32}$/)
 assert.equal((await manager.status()).localTicket,localTicket)
 const page=()=>manager.page(localTicket)
 assert.equal((await page()).status,'missing')
 const asset={type:'asset',kind:'skill',id:'safe',version:'v2',digest:'b'.repeat(64)}
 const current={...base,version:2,body:'[hub:article]\n'+'x'.repeat(5986),supersedes:row(base).id,related:['demo'],capabilities:['design']}
 write([row(base),row(current),row(note),row(asset),row(base,'other')])
 const result=await page()
 assert.equal(result.status,'ready')
 assert.equal(result.items.length,5)
 assert.deepEqual(result.items.find(i=>i.version===2),{
  id:row(current).id,projectId:'project',type:'knowledge',title:current.title,summary:current.summary,body:current.body,
  version:2,section:current.section,scenario:current.scenario,assetType:current.assetType,knowledgeId:'example',
  related:['demo'],capabilities:['design'],supersedes:current.supersedes,createdAt:current.createdAt,
  validation:'verified',level:'reviewed',kind:''
 })
 assert.equal(result.items.find(i=>i.type==='note').kind,'fix')
 assert.equal(result.items.find(i=>i.type==='asset').kind,'skill')
 assert.doesNotMatch(JSON.stringify(result),/example\.org|readme\.md|evidence|known_hosts|keyPath|hub\.json|digest|source|visibility/)
 assert.equal((await manager.browse(first.profile)).items.length,4)
 assert.equal((await manager.graph()).items.length,2)
 write([row(current)],{checkedAt:1})
 assert.equal((await page()).status,'stale')
 write([row(base),row({...current,supersedes:'1'.repeat(64)})])
 await assert.rejects(page(),/KNOWLEDGE_READ/)
 write([row(base,'other'),row({...current,supersedes:row(base,'other').id})])
 await assert.rejects(page(),/KNOWLEDGE_READ/)
 write([row({...base,visibility:'private'})])
 await assert.rejects(page(),/KNOWLEDGE_READ/)
 write([])
 assert.equal((await page()).status,'empty')
 state.current=config('https://github.com/example/other')
 await assert.rejects(page(),/STALE/)
 state.current=first
 await assert.rejects(page(),/STALE/)
 assert.notEqual((await manager.status()).localTicket,localTicket)
})

test('only the exact saved personal GitHub repository yields an online Hub URL',async t=>{
 const {config,state,manager,first}=fixture(t)
 for(const target of [first,config('https://github.com/EXAMPLE/example.GitHub.io.git')]){
  state.current=target
  assert.equal((await manager.status()).onlineUrl,'https://example.github.io/hub/')
  assert.deepEqual(await manager.online(target.profile),{onlineUrl:'https://example.github.io/hub/'})
 }
 for(const target of [config('https://github.com/example/other.github.io'),config('https://github.com/example/example.github.io.example'),
  config('https://gitlab.com/example/example.github.io','gitlab'),config('https://files.invalid/hub/','webdav','TEAM')]){
  state.current=target
  assert.equal((await manager.status()).onlineUrl,'')
  await assert.rejects(manager.online(target.profile),/KNOWLEDGE_URL/)
  await assert.rejects(manager.online(first.profile),/STALE/)
 }
 state.current={configured:false}
 await assert.rejects(manager.browse(''),/STALE/)
 await assert.rejects(manager.online(''),/STALE/)
})

test('public mirror is offline, latest per project, stale-aware and projects only display fields',async t=>{
 const {dir,first,state,config,manager,write,read}=fixture(t)
 assert.deepEqual(fs.readFileSync(new URL('../plugins/turing-keeper/knowledge-contract.mjs',import.meta.url)),
  fs.readFileSync(new URL('../plugins/turing-manager/knowledge-contract.mjs',import.meta.url)))
 assert.equal((await read()).status,'missing')
 assert.deepEqual(fs.readdirSync(dir),[])
 write([])
 assert.equal((await read()).status,'empty')
 const updated={...base,version:2,title:'Current',supersedes:row(base).id}
 const items=[row(base),row(updated),row(base,'other'),row(note),row({type:'asset',kind:'skill',id:'safe',version:null,digest:'a'.repeat(64)})]
 const data=write(items)
 assert.equal(decode(JSON.stringify({schema:1,items:data.items})).length,5)
 const original=fs.readFileSync(first.mirror)
 const result=await read()
 assert.equal(result.status,'ready')
 assert.equal(result.items.length,4)
 assert.equal(result.items.find(x=>x.type==='knowledge'&&x.projectId==='project').title,'Current')
 assert.equal(result.items.find(x=>x.projectId==='other').title,'Original')
 assert.doesNotMatch(JSON.stringify(result),/example\.org|readme\.md|evidence|known_hosts|keyPath|hub\.json/)
 assert.deepEqual(fs.readFileSync(first.mirror),original)
 write(items,{checkedAt:Date.now()-86400001})
 assert.equal((await read()).status,'stale')
 state.current=config('https://github.com/example/other')
 await assert.rejects(read(),/STALE/)
 assert.equal((await manager.browse(state.current.profile)).status,'missing')
 let calls=0
 const changing=knowledgeManager(()=>({version:'0.10.1'}),async()=>++calls===1?first:state.current)
 await assert.rejects(changing.browse(first.profile),/STALE/)
})

test('foreign receipts, private entries, tampering, links and malformed snapshots fail closed',async t=>{
 const {dir,first,write,read}=fixture(t)
 for(const entries of [[row({...base,visibility:'private'})],[row({...base,visibility:'shared'})],
  [row(base),row({...base,title:'Conflict'})],[{...row(base),id:'0'.repeat(64)}],
  [row({...note,summary:'password: demo'})],[row({...note,evidence:['../escape']})],
  [row({...note,hidden:'discard'})],[row(base),row(base)]]){
  write(entries)
  await assert.rejects(read(),/KNOWLEDGE_READ/)
 }
 for(const extra of [{projectId:'private'},{pending:['x']},{head:'bad'},{items:Array(5001).fill({})}]){
  write([],extra)
  await assert.rejects(read(),/KNOWLEDGE_READ/)
 }
 for(const bad of ['null','INVALID_JSON','x'.repeat(5*1024*1024)]){
  fs.writeFileSync(first.mirror,bad)
  await assert.rejects(read(),/KNOWLEDGE_READ/)
 }
 write([row(base)])
 const outsider=path.join(dir,'outside')
 fs.linkSync(first.mirror,outsider)
 await assert.rejects(read(),/KNOWLEDGE_READ/)
 fs.unlinkSync(outsider)
 const link=path.dirname(first.mirror)
 fs.renameSync(link,outsider)
 fs.symlinkSync(outsider,link,process.platform==='win32'?'junction':'dir')
 await assert.rejects(read(),/KNOWLEDGE_READ/)
})
