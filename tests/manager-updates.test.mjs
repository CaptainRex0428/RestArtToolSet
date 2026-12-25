import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createUpdater} from '../plugins/turing-manager/updates.mjs'
import {inventory,executable} from '../plugins/turing-manager/market.mjs'
import {verifySnapshot} from '../plugins/turing-manager/update-source.mjs'

const {join}=path
const root=fileURLToPath(new URL('../',import.meta.url))
const manager='turing-manager',sync='turing-sync',mcp='turing-mcp'
const installedVersion=JSON.parse(fs.readFileSync(join(root,'plugins',manager,'.codex-plugin/plugin.json'))).version
const nextVersion=installedVersion.replace(/\d+$/,n=>String(Number(n)+1))
const listing='.agents/plugins/marketplace.json'
const meta='.codex-plugin/plugin.json'
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'))
const getVersion=plugin=>read(join(root,'plugins',plugin,meta)).version
const copy=(a,b)=>fs.cpSync(a,b,{recursive:true})
const edit=(file,patch)=>fs.writeFileSync(file,JSON.stringify({...read(file),...patch}))
function fixture(t,upgrade=true){
 const dir=fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(),'manager-update-')))
 const codex=join(dir,'codex'),current=join(codex,'.tmp/marketplaces/restart-toolset')
 const cache=join(codex,'plugins/cache/restart-toolset')
 const remote=join(dir,'remote')
 const env={CODEX_HOME:codex,USERPROFILE:dir,HOME:dir,TURING_SYNC_HOME:join(dir,'sync'),
  GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0',HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'}
 const prev=Object.keys(env).map(k=>[k,process.env[k]])
 Object.assign(process.env,env)
 const jobs=[]
 t.after(()=>{
  jobs.forEach(u=>u.close())
  for(const [k,v] of prev)if(v===undefined)delete process.env[k];else process.env[k]=v
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:4})
 })
 copy(join(root,'.agents/plugins'),join(current,'.agents/plugins'))
 const cfg=join(codex,'config.toml')
 const lines=['[marketplaces.restart-toolset]','source_type = "git"','source = "https://github.com/CaptainRex0428/RestArtToolSet.git"','ref = "main"','last_updated = "2026-12-24T01:00:00Z"']
 for(const {name} of read(join(current,listing)).plugins){
  const source=join(root,'plugins',name)
  copy(source,join(current,'plugins',name))
  if(name===mcp)continue
  copy(source,join(cache,name,read(join(source,meta)).version))
  lines.push('[plugins."'+name+'@restart-toolset"]','enabled = true')
 }
 fs.writeFileSync(cfg,lines.join('\n')+'\n')
 copy(current,remote)
 if(upgrade)for(const f of [meta,'requirements.json'])edit(join(remote,'plugins',manager,f),{version:nextVersion})
 const release={revision:'a'.repeat(64),plugins:read(join(remote,listing)).plugins.map(({name:id})=>{
  const info=read(join(remote,'plugins',id,meta))
  return {id,version:info.version,description:info.interface?.shortDescription??info.description}
 })}
 const stage=async d=>copy(remote,d)
 const updater=options=>{
  const u=createUpdater({read:async()=>release,stage,inspect:async()=>true,...options})
  jobs.push(u)
  return u
 }
 return {dir,codex,current,cache,remote,cfg,release,updater,stage}
}
const enable={intervalHours:6,autoUpdate:true}
test('six hour timer reschedules, stops and cannot resurrect a revoked authorization',async t=>{
 const {updater,release}=fixture(t,false)
 t.mock.timers.enable({apis:['setTimeout']})
 let reads=0
 const u=updater({read:async()=>{reads++;return release}})
 u.start()
 await u.idle()
 const hour=3600000
 t.mock.timers.tick(6*hour-1)
 assert.equal(reads,1)
 t.mock.timers.tick(1)
 await u.idle()
 assert.equal(reads,2)
 u.configure({intervalHours:1,autoUpdate:true})
 t.mock.timers.tick(hour)
 await u.idle()
 assert.equal(reads,3)
 const other=updater()
 other.configure({intervalHours:0,autoUpdate:false})
 assert.throws(()=>u.configure(enable),/STALE/)
 t.mock.timers.tick(24*hour)
 await u.idle()
 assert.equal(reads,3)
 assert.equal(u.status().autoUpdate,false)
})
test('an additional package is new to the market, an existing uninstalled package is not',async t=>{
 const {remote,release,updater}=fixture(t,false)
 const id='turing-extra'
 const pkg=join(remote,'plugins',id)
 const catalog=read(join(remote,listing))
 catalog.plugins.push({...catalog.plugins[0],name:id,source:{source:'local',path:'./plugins/'+id}})
 edit(join(remote,listing),catalog)
 copy(join(remote,'plugins',mcp),pkg)
 edit(join(pkg,meta),{name:id})
 edit(join(pkg,'requirements.json'),{plugin:id})
 release.plugins.push({...release.plugins.find(x=>x.id===mcp),id})
 assert.equal(verifySnapshot(remote,release).length,read(join(root,listing)).plugins.length+1)
 const u=updater()
 u.start()
 const result=await u.idle()
 assert.deepEqual(result.newPlugins.map(r=>[r.id,r.localVersion]),[[mcp,getVersion(mcp)],[id,null]])
 assert.equal(result.updates.length,0)
 assert.equal(result.restart,false)
})
test('checks coalesce, offline state preserves last success, disabling survives restart and manual checks stay read-only',async t=>{
 const {release,updater}=fixture(t)
 let calls=0
 const u=updater({read:async()=>{if(++calls>1)throw Error('NETWORK');return release}})
 assert.equal(u.start().busy,'check')
 u.check()
 const first=await u.idle()
 assert.equal(calls,1)
 assert.equal(first.intervalHours,6)
 assert.equal(first.autoUpdate,false)
 assert.deepEqual(first.updates.map(p=>p.id),[manager])
 assert.deepEqual(first.newPlugins.map(p=>p.id),[mcp])
 u.check()
 const failed=await u.idle()
 assert.equal(failed.lastChecked,first.lastChecked)
 assert.equal(failed.lastError,'NETWORK')
 assert.throws(()=>u.update([manager],first.revision),/STALE/)
 u.configure({intervalHours:0,autoUpdate:false})
 const other=updater()
 assert.equal(other.start().busy,null)
 assert.equal(other.status().lastChecked,first.lastChecked)
 other.check()
 assert.equal((await other.idle()).updates.length,1)
 const timed=updater({timeout:10,read:signal=>new Promise((resolve,reject)=>{
  const delay=setTimeout(resolve,500)
  signal.addEventListener('abort',()=>{clearTimeout(delay);reject(Error())})
 })})
 timed.check()
 assert.equal((await timed.idle()).lastError,'TIMEOUT')
})
test('explicit automatic policy updates installed packages only and retains settings, former cache and market',async t=>{
 const {cfg,current,cache,codex,updater}=fixture(t)
 fs.writeFileSync(join(current,'local.txt'),'keep')
 const original=fs.readFileSync(cfg)
 updater().configure(enable)
 const u=updater()
 u.start()
 const result=await u.idle()
 assert.equal(result.lastError,null)
 assert.equal(result.restart,true)
 assert.equal(result.updates.length,0)
 assert.deepEqual(result.newPlugins.map(r=>r.id),[mcp])
 assert.equal(fs.existsSync(join(cache,mcp)),false)
 assert.ok(fs.existsSync(join(cache,manager,installedVersion)))
 assert.deepEqual(fs.readFileSync(cfg),original)
 const backups=join(codex,'.restart-toolset-backups')
 assert.ok(fs.existsSync(join(backups,fs.readdirSync(backups)[0],'restart-toolset/local.txt')))
})
test('stale version, unrequested ids, changed same-version package, cache drift, managed defaults and interrupted transfers are blocked',async t=>{
 const {updater,cfg,remote,cache,dir}=fixture(t)
 const u=updater()
 u.start()
 const {revision}=await u.idle()
 assert.throws(()=>u.update([manager],'b'.repeat(64)),/STALE/)
 assert.throws(()=>u.update([mcp],revision),/INPUT/)
 assert.throws(()=>u.install([mcp],revision),/INPUT/)
 fs.appendFileSync(join(remote,'plugins',sync,'sync.mjs'),'// drift')
 u.update([manager],revision)
 assert.equal((await u.idle()).lastError,'SOURCE')
 fs.mkdirSync(join(dir,'.turing'))
 fs.writeFileSync(join(dir,'.turing/root-move.lock'),'')
 u.check()
 assert.equal((await u.idle()).blocked,'BUSY')
 fs.unlinkSync(join(dir,'.turing/root-move.lock'))
 const before=fs.readFileSync(cfg,'utf8')
 fs.writeFileSync(cfg,before.replace('enabled = true','enabled = false # restart-toolset default-off'))
 u.check()
 assert.equal((await u.idle()).blocked,'SOURCE')
 fs.writeFileSync(cfg,before)
 fs.appendFileSync(join(cache,manager,installedVersion,'manager.mjs'),'// drift')
 u.check()
 assert.equal((await u.idle()).blocked,'SOURCE')
})
test('policy revocation, shutdown and post-switch verification failure leave the old version usable',async t=>{
 const {updater,stage,cache}=fixture(t)
 for(const action of ['revoke','close','fail']){
  let checks=0
  const u=updater({stage:async d=>{
   await stage(d)
   if(action==='close')u.close()
   if(action==='revoke')updater().configure({...enable,autoUpdate:false})
  },inspect:async()=>{if(++checks===2)throw Error('FAILED')}})
  u.configure(enable)
  u.start()
  assert.equal((await u.idle()).lastError,action==='fail'?'FAILED':'STALE')
  assert.equal(inventory().rows.find(r=>r.id===manager).version,installedVersion)
  assert.ok(!fs.existsSync(join(cache,manager,nextVersion)))
 }
})
test('private project pins and nonlocal entries fail closed',async t=>{
 const {updater,remote,release}=fixture(t)
 release.plugins.find(p=>p.id===sync).version=getVersion(sync).replace(/\d+$/,n=>String(Number(n)+1))
 const dir=join(process.env.TURING_SYNC_HOME,'private')
 fs.mkdirSync(dir,{recursive:true})
 fs.writeFileSync(join(dir,'state.json'),JSON.stringify({schema:1,preferences:{items:[]},projects:[{items:['version:'+sync+'@'+getVersion(sync)]}]}))
 const u=updater()
 u.start()
 assert.equal((await u.idle()).blocked,'PINNED')
 const doc=read(join(remote,listing))
 doc.plugins[0].source.path='../escape'
 edit(join(remote,listing),doc)
 assert.throws(()=>verifySnapshot(remote,release),/SOURCE/)
})
test('a concurrent manager cannot switch while staging and an interrupted journal is never overwritten',async t=>{
 const {updater,codex,release,stage}=fixture(t)
 const other=updater()
 const u=updater({stage:async d=>{
  other.update([manager],release.revision)
  assert.equal((await other.idle()).lastError,'BUSY')
  await stage(d)
 }})
 u.start()
 other.start()
 await Promise.all([u.idle(),other.idle()])
 u.update([manager],release.revision)
 assert.equal((await u.idle()).restart,true)
 const work=join(codex,'.restart-toolset-update')
 fs.mkdirSync(work)
 fs.writeFileSync(join(work,'transaction.json'),'previous')
 other.check()
 assert.equal((await other.idle()).blocked,'RECOVERY')
 assert.equal(fs.readFileSync(join(work,'transaction.json'),'utf8'),'previous')
})
for(const adding of [true,false])test('isolated native Codex reads '+(adding?'the explicitly selected installation':'the switched market and cache'),async t=>{
 const {updater,release}=fixture(t,!adding)
 if(!executable())return t.skip('Codex CLI unavailable')
 const u=updater({inspect:undefined})
 u.start()
 await u.idle()
 if(adding)u.install([mcp],release.revision)
 else u.update([manager],release.revision)
 const result=await u.idle()
 assert.equal(result.lastError,null)
 assert.equal(result.restart,true)
 const r=inventory().rows.find(r=>r.id===(adding?mcp:manager))
 assert.equal(r.status,'ready')
 assert.equal(r.version,adding?getVersion(mcp):nextVersion)
})

for(const mode of ['transient','persistent','revoked','changed','occupied']){
 test('Windows catalog rename verifies the source and target before a single retry · '+mode,
 {skip:process.platform!=='win32'},async t=>{
  const {updater,current,cache,release,codex}=fixture(t)
  const u=updater()
  u.start()
  await u.idle()
  let attempts=0
  const rename=fs.renameSync
  const mock=t.mock.method(fs,'renameSync',(from,to)=>{
   if(from===current&&path.basename(to)==='previous'){
    attempts++
    if(mode==='transient'&&attempts===2)return rename(from,to)
    if(mode==='occupied')queueMicrotask(()=>fs.mkdirSync(to))
    if(mode==='revoked')queueMicrotask(()=>u.close())
    if(mode==='changed')queueMicrotask(()=>fs.appendFileSync(join(current,listing),' '))
    throw Object.assign(Error('directory occupied'),{code:'EPERM'})
   }
   return rename(from,to)
  })
  try{
   u.update([manager],release.revision)
   const result=await u.idle()
   assert.equal(attempts,mode==='transient'||mode==='persistent'?2:1)
   assert.equal(result.restart,mode==='transient')
   assert.equal(result.lastError,mode==='transient'?null:mode==='persistent'?'BUSY':mode==='occupied'?'RECOVERY':'STALE')
   if(mode==='occupied')assert.ok(fs.existsSync(join(codex,'.restart-toolset-update','previous')))
   assert.ok(fs.existsSync(join(cache,manager,installedVersion)))
   assert.equal(read(join(current,'plugins',manager,meta)).version,mode==='transient'?nextVersion:installedVersion)
  }finally{mock.mock.restore()}
 })
}
