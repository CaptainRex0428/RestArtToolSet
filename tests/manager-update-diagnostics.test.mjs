import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import {join} from 'node:path'
import child from 'node:child_process'
import {syncBuiltinESMExports} from 'node:module'
import {promisify} from 'node:util'
import {createUpdater} from '../plugins/turing-manager/updates.mjs'

// Capture the fake runner only in this import, with no real Git or HTTP.
async function fixture(t){
 const dir=fs.mkdtempSync(join(os.tmpdir(),'manager-diagnostics-'))
 const env={CODEX_HOME:dir,HOME:dir,USERPROFILE:dir,PATH:dir,TURING_SYNC_HOME:join(dir,'sync'),
  HTTPS_PROXY:'http://invalid.invalid',GIT_SSL_NO_VERIFY:'0',GIT_CONFIG_COUNT:'1'}
 const previous=Object.keys(env).map(k=>[k,process.env[k]])
 Object.assign(process.env,env)
 t.after(()=>{
  for(const [k,v] of previous)if(v===undefined)delete process.env[k];else process.env[k]=v
  fs.rmSync(dir,{recursive:true,force:true})
 })
 fs.writeFileSync(join(dir,process.platform==='win32'?'git.exe':'git'),'')
 const revision='f'.repeat(40),name='turing-manager'
 const fake={dir,revision,clones:[],errors:[],proxy:'http://127.0.0.1:1234'}
 const original=child.execFile
 child.execFile=()=>assert.fail('unexpected child process')
 child.execFile[promisify.custom]=async(exe,args,opts)=>{
  if(args[0]==='config')return {stdout:fake.proxy}
  if(args.includes('clone')){
   fake.clones.push({args,...opts})
   const error=fake.errors.shift()
   if(error)throw Object.assign(Error('private diagnostics'),{code:128,stderr:error})
   return {stdout:''}
  }
  if(args.includes('rev-parse'))return {stdout:revision}
  if(args.includes('ls-tree'))return {stdout:'100644 blob '+revision+' 10\tfile\0'}
  if(args.includes('show')){
   if(fake.missing)throw Object.assign(Error(),{code:128,stderr:"path 'item' does not exist in 'HEAD'"})
   const listing={name:'restart-toolset',plugins:[{name,source:{source:'local',path:'./plugins/'+name},
    policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'}}]}
   return {stdout:JSON.stringify(args.at(-1).endsWith('marketplace.json')?listing:{name,version:'1.0.0'})}
  }
  throw Error('unexpected git command')
 }
 syncBuiltinESMExports()
 try{
  const source=await import('../plugins/turing-manager/update-source.mjs?fixture='+encodeURIComponent(dir))
  return {...source,fake}
 }finally{
  child.execFile=original
  syncBuiltinESMExports()
 }
}

test('only a transient check retries, with a fresh directory and the same deadline and origin',async t=>{
 const {discover,checkout,fake}=await fixture(t)
 const signal=AbortSignal.timeout(30000)
 await assert.rejects(discover(AbortSignal.abort()),{message:'TIMEOUT'})
 assert.equal(fake.clones.length,0)
 fake.errors.push('OpenSSL SSL_connect: SSL_ERROR_SYSCALL')
 assert.equal((await discover(signal)).revision,fake.revision)
 assert.equal(fake.clones.length,2)
 assert.notEqual(fake.clones[0].cwd,fake.clones[1].cwd)
 for(const call of fake.clones){
  assert.equal(call.signal,signal)
  assert.equal(fs.existsSync(call.cwd),false)
  assert.equal(call.args.at(-2),'https://github.com/CaptainRex0428/RestArtToolSet.git')
  assert.equal(call.env.GIT_ALLOW_PROTOCOL,'https')
  assert.equal(call.env.HTTPS_PROXY,fake.proxy)
  assert.equal(call.env.GIT_SSL_NO_VERIFY,undefined)
  assert.equal(call.env.GIT_CONFIG_COUNT,undefined)
 }
 fake.errors.push('connection reset','connection reset','connection reset')
 await assert.rejects(discover(signal),{message:'NETWORK'})
 assert.equal(fake.clones.length,4)
 await assert.rejects(checkout(join(fake.dir,'main'),fake.revision,signal,false),{message:'NETWORK'})
 assert.equal(fake.clones.length,5)
})

test('fixed error codes only, no retry for certificate, access, source or local failures',async t=>{
 const {discover,fake}=await fixture(t)
 fake.proxy='http://user@127.0.0.1:1234'
 for(const [detail,message] of [
  ['SSL certificate problem: unable to get local issuer certificate','TLS'],
  ['requested URL returned error: 403','REMOTE'],
  ['No space left on device','STORAGE'],
  ['Remote branch main not found','SOURCE'],
  ['Operation timed out','TIMEOUT'],
  ['unrecognized private detail','FAILED']
 ]){
  fake.errors.push(detail)
  const count=fake.clones.length
  await assert.rejects(discover(),{message})
  assert.equal(fake.clones.length,count+1)
  assert.equal(fake.clones.at(-1).env.HTTPS_PROXY,undefined)
 }
 fake.missing=true
 await assert.rejects(discover(),{message:'SOURCE'})
 process.env.PATH=''
 await assert.rejects(discover(),{message:'GIT'})
})

test('a failed check keeps the last good release, and prevents stale writes',async t=>{
 const {discover,fake}=await fixture(t)
 let time=100,storage=false
 const updater=createUpdater({now:()=>++time,read:signal=>{
  if(storage)throw Object.assign(Error('sensitive local path'),{code:'EACCES'})
  return discover(signal)
 }})
 t.after(()=>updater.close())
 updater.check()
 const first=await updater.idle()
 assert.equal(first.revision,fake.revision)
 assert.equal(first.lastError,null)
 for(const expected of ['NETWORK','STORAGE']){
  storage=expected==='STORAGE'
  if(!storage)fake.errors.push('early EOF','connection reset')
  updater.check()
  const last=await updater.idle()
  assert.equal(last.lastError,expected)
  assert.equal(last.lastChecked,first.lastChecked)
  assert.ok(last.checkedAt>first.checkedAt)
  assert.equal(last.revision,first.revision)
  assert.deepEqual(last.newPlugins,first.newPlugins)
  assert.deepEqual(last.updates,first.updates)
  assert.throws(()=>updater.update([],last.revision),/STALE/)
 }
})
