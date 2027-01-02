import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import https from 'node:https'
import {Readable} from 'node:stream'
import {EventEmitter} from 'node:events'
import {offlineHost} from '../plugins/turing-manager/offline-host.mjs'
import {downloadSite,cachedSite} from '../plugins/turing-manager/offline-site.mjs'
import {knowledgeManager} from '../plugins/turing-manager/knowledge.mjs'
import {profileFor} from '../plugins/turing-sync/hub-profile.mjs'

const sha=b=>createHash('sha256').update(b).digest('hex')
const raw='{"schema":1,"items":[]}',head=sha(raw)
const article='/blog/'+encodeURIComponent('中文 标题')+'/index.html'
function bundle(extra={}){
 const entries=Object.entries({'/hub/index.json':raw,'/hub/index.html':'<html><head></head><body>Hub</body></html>',
  [article]:'<html><head></head><body>文章</body></html>','/_astro/theme.css':'body{}',...extra})
  .sort(([a],[b])=>a<b?-1:1)
 const files=entries.map(([path,b])=>({path,size:Buffer.byteLength(b),sha256:sha(b)}))
 const body=gzipSync(Buffer.from(entries.map(([,v])=>v).join('')))
 const data={schema:1,version:sha(JSON.stringify(files)),files,bundle:{size:body.length,sha256:sha(body)}}
 return {body,data}
}
function fixture(t){
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'offline-hub-')))
 const prior={CODEX_HOME:process.env.CODEX_HOME,TURING_SYNC_HOME:process.env.TURING_SYNC_HOME}
 Object.assign(process.env,{CODEX_HOME:root,TURING_SYNC_HOME:root})
 t.after(()=>{
  for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v
  fs.rmSync(root,{force:true,recursive:true,maxRetries:3})
 })
 const target=profileFor(root,'https://github.com/demo/demo.github.io')
 const options={site:target.siteUrl,profile:target.profile,head}
 const state={...bundle(),calls:[],status:200}
 t.mock.method(https,'get',(url,opts,fn)=>{
  assert.ok(opts.rejectUnauthorized&&!opts.agent)
  assert.equal(opts.headers.Authorization,undefined)
  assert.ok(['offline-manifest.json','offline-bundle.bin'].some(name=>url===options.site+name))
  state.calls.push(url)
  const bytes=url.endsWith('.json')?Buffer.from(JSON.stringify(state.data)):state.body
  queueMicrotask(()=>fn(Object.assign(Readable.from([bytes]),{headers:{},statusCode:state.status})))
  return new EventEmitter()
 })
 const download=()=>downloadSite(options,async()=>{})
 const read=()=>cachedSite(options.profile,head)
 return {target,options,root,state,download,read}
}

test('opt-in snapshot updates when only the page changed and retains the last verified copy on failure',async t=>{
 const {state,read,download,options,root}=fixture(t)
 assert.equal(read(),null)
 assert.equal(await download(),'updated')
 const first=read().version
 assert.equal(await download(),'current')
 assert.equal(state.calls.length,3)
 Object.assign(state,bundle({'/_astro/theme.css':'body{margin:0}'}))
 assert.equal(await download(),'updated')
 const second=read().version
 assert.notEqual(second,first)
 assert.equal(cachedSite('github-'+'f'.repeat(64),head),null)
 assert.equal(cachedSite(options.profile,'f'.repeat(64)),null)
 state.status=302
 assert.equal(await download(),'NETWORK')
 state.status=200
 Object.assign(state,bundle({'/hub/index.json':'another'}))
 assert.equal(await download(),'MISMATCH')
 Object.assign(state,bundle({'/_astro/update.js':'throw Error()'}))
 assert.equal(await download(),'SCRIPT')
 Object.assign(state,bundle({'/_astro/theme.css':'x{}'}))
 state.body[0]^=1
 assert.equal(await download(),'INVALID')
 assert.equal(read().version,second)
 const selected=path.join(root,'.restart-toolset-hub',sha(options.profile),head,second+'.dat')
 fs.appendFileSync(selected,'x')
 assert.equal(read(),null)
})

test('reviewed Hub script digests permit download but never authorize different bytes',async t=>{
 const {state,read,download}=fixture(t)
 // A declaration may match the reviewed release while a bundle is stale or altered.
 for(const pin of [
  // RestArt workflow template gallery, audited static build.
  '5bc3accd4b3ac60e425f9f52fa6f40dbe6175836e62019ff110de72cfb42f5e1',
  '31ab5ddd69506040dae753b1a7ca4c89ee2d9c29cfbfb07779cfe34660c5740a',
  '7a449a39e853a6ceecb4be4f2e25defac405419d2131e3f58568ca590d1a8283',
  '5b9df8e86611771f1023e6f0dea0527b59f625e7dc7cc848cf6e465c897543a4',
  '4ecb5362ddfae0dc2007db7824af258070ef8a6f2f4178578b61ebf09e6e8a37',
  // RestArt native workflows, audited static build.
  'e948223fa597eaf57dbc62b15fe35ccfe7b1099ddc7d0224a812a3e859167e12',
  '2407ca3dea9de14b349d1076b8ccb747b73e39a78160fed97187a701a08f143c',
  '4cc46826bae5f033ba71c0539ac67a6429f78af3fc508e8e7efb6d2c88fbef9f',
  'a491bf6b37f138a7b866b1439641088262c980c8add22afe6803c5d28d958a33',
  'e87694cf2e67c9a70f3e27ff5ec6f80a415902b4bc479c7c5236f6d6343b2c3e',
  // Hub n8n handoff, audited static build.
  '8e50f217551083152ec45a998384a281a1c0aaf96563c972575391800564cec1',
  '8f4415a6dc99344df3148cafcccb280124edde2107c039668cca606575818b3b',
  'bd805762d2a50cec3b4a48c9241f2ede7fb6937c6cb1090a373a810a2fcff443',
  '9bb08ae90f6cf082e243ea3f1b9242f7f8e0f5435c7abfa212b8273d8a3a75b6',
  // Hub canvas editor, audited static build.
  '296bc74facaf4849af90130052706c4e490be0f1cc0b3d06fa161e9eed9a8ac5',
  '987fe79160b9836c49a789774c2dff997b2c4a4597483cb51b6554c8b83c8eef',
  'ea2e2b2b2dad27f9f76d3e7c67ee49b2723f2ef8490f20c3243bc1c9b8ac9169',
  '9b9b962aefb5780dcbeddced6e7deac8bd0781d7e01ef8938ef0ac64ba7ff508',
  '8c8d4b4e9b0ca3f93b18643a356130fbaf96ab65bba272c6f1272ec181e74917',
  'e68f714c2a4d42215f756b7b7af78d502aa67a5d364b9b062001d24b4c7705b5',
  'ed9fd71181486566ca174fbaa0b2999f17c61b073072f829f6e7e56ad6bab928',
  'd6835fd1fafcba1e0d311ece32db293c609d985cbb9182110e57f7ba01027811',
  '8c3c753aae7f8c230739859230de5624fd2442fc6082424ae3a50b74e3700889'
 ]){
  Object.assign(state,bundle({'/_astro/workflow.js':'different bytes'}))
  state.data.files.find(row=>row.path.endsWith('.js')).sha256=pin
  state.data.version=sha(JSON.stringify(state.data.files))
  const before=state.calls.length
  assert.equal(await download(),'INVALID')
  assert.equal(state.calls.length,before+2)
  assert.equal(read(),null)
 }
})

// Optional release check against an explicitly selected static build. No live
// configuration or network. Parse and verify the bundle without executing it.
if(process.env.TURING_TEST_HUB_DIST)test('reviewed Hub build opens with every asset verified offline',async t=>{
 const dir=process.env.TURING_TEST_HUB_DIST
 assert.ok(path.isAbsolute(dir)&&!/^[/\\]{2}/.test(dir))
 const {state,options}=fixture(t)
 const load=name=>fs.readFileSync(path.join(dir,'hub',name))
 const index=load('index.json')
 options.head=sha(index)
 state.data=JSON.parse(load('offline-manifest.json'))
 state.body=load('offline-bundle.bin')
 assert.equal(await downloadSite(options,async()=>{}),'updated')
 const site=cachedSite(options.profile,options.head)
 assert.equal(site.version,state.data.version)
 assert.equal(site.assets.size,state.data.files.length)
 assert.deepEqual(site.assets.get('/hub/index.json').body,index)
 for(const {path:name,sha256} of state.data.files)assert.equal(sha(site.assets.get(name).body),sha256)
 assert.equal(await downloadSite(options,async()=>{}),'current')
 assert.equal(state.calls.length,3)
})

test('hostile paths, inflated declarations, redirect HTML and changed targets never publish',async t=>{
 const {state,read,download,options}=fixture(t)
 for(const key of ['/_astro/../a.css','/hub/pages/%2F/index.html','/blog/%5C/index.html','/api',
  '/blog/a?b.png','/blog/a#b.jpg','/blog/%252e%252e/b.jpg','/blog/pass.exe','/blog/file.js']){
  Object.assign(state,bundle({[key]:'x'}))
  assert.equal(await download(),'INVALID',key)
 }
 Object.assign(state,bundle())
 state.data.files[0].size=100000000
 state.data.version=sha(JSON.stringify(state.data.files))
 assert.equal(await download(),'INVALID')
 assert.equal(state.calls.filter(url=>url.endsWith('.bin')).length,0)
 Object.assign(state,bundle({'/hub/index.html':'<head><meta http-equiv=refresh content=x></head>'}))
 assert.equal(await download(),'INVALID')
 Object.assign(state,bundle())
 let count=0
 await assert.rejects(downloadSite(options,async()=>{if(++count===2)throw Error('STALE')}),/STALE/)
 assert.equal(read(),null)
})

test('offline HTTP is isolated, byte-preserving and needs an expiring ticket and independent cookie',async t=>{
 const {download,read,options}=fixture(t)
 await download()
 let time=Date.now()
 const host=offlineHost(()=>time)
 t.after(()=>host.close())
 const site=read(),open=()=>host.open(options.profile,head,site)
 const invite=await open(),origin=new URL(invite).origin
 assert.equal(new URL(invite).hostname,'127.0.0.2')
 const redirect=await fetch(invite,{redirect:'manual'})
 assert.equal(redirect.status,303)
 const cookie=redirect.headers.get('set-cookie').split(';')[0]
 assert.doesNotMatch(cookie,/^tm_/)
 const headers={cookie}
 assert.equal((await fetch(invite)).status,403)
 assert.equal((await fetch(origin+'/hub/',{headers:{cookie:'tm_x=y'}})).status,403)
 for(const [name,item] of site.assets){
  const response=await fetch(origin+name,{headers})
  assert.equal(response.status,200)
  assert.equal(response.headers.get('Cache-Control'),'no-store')
  assert.match(response.headers.get('Content-Security-Policy'),/connect-src 'self'/)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),item.body)
 }
 assert.equal((await fetch(origin+'/hub/index.json',{headers:{'sec-fetch-site':'same-origin','sec-fetch-dest':'empty'}})).status,200)
 assert.equal((await fetch(origin+'/hub/index.json')).status,403)
 assert.equal((await fetch(origin+'/api',{headers})).status,404)
 assert.equal((await fetch(origin+'/hub/',{method:'POST',headers})).status,403)
 assert.equal((await fetch(origin+'/hub/',{headers:{cookie,origin:'http://127.0.0.1'}})).status,403)
 const next=await open()
 assert.equal(new URL(next).origin,origin)
 time+=31000
 assert.equal((await fetch(next)).status,403)
 time+=3600000
 assert.equal((await fetch(origin+'/hub/',{headers})).status,403)
})

test('opening never downloads, refresh requires opt-in and a matching saved site and canonical head',async t=>{
 const {state,target}=fixture(t)
 const host=offlineHost()
 t.after(()=>host.close())
 let current=target
 const manager=knowledgeManager(()=>({version:'0.11.2'}),async op=>{
  if(op==='git_profile')return {configured:true,...current}
  assert.equal(op,'git_refresh')
  return {received:0,branch:'HEAD',resolvedBranch:'main'}
 },host)
 const {localTicket}=await manager.status()
 fs.mkdirSync(path.dirname(target.mirror),{recursive:true})
 const write=hash=>fs.writeFileSync(target.mirror,JSON.stringify({head:hash,pending:[],items:[],checkedAt:Date.now()}))
 write(head)
 await manager.mirror(target.profile)
 assert.equal((await manager.page(localTicket)).offline,'missing')
 assert.equal(state.calls.length,0)
 assert.equal((await manager.mirror(target.profile,true)).offline,'updated')
 assert.ok((await manager.page(localTicket)).siteEntry)
 write('b'.repeat(64))
 assert.equal((await manager.page(localTicket)).siteEntry,undefined)
 current=profileFor(path.dirname(target.mirror),'https://github.com/demo/ordinary')
 await assert.rejects(manager.mirror(current.profile,true),/KNOWLEDGE_URL/)
 await assert.rejects(manager.page(localTicket),/STALE/)
 assert.equal(state.calls.length,2)
})
