import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {run} from '../plugins/turing-sync/sync.mjs'
import {structurePolicy} from '../plugins/turing-sync/project-structure.mjs'
import {knowledgeManager} from '../plugins/turing-manager/knowledge.mjs'

const id='gallery'
const preview=o=>run('private_preview',o)
const confirm=(o,p)=>run('private_apply',{...o,confirm:true,previewId:p.previewId})
const save=async o=>confirm(o,await preview(o))
const authorize=(...grants)=>save({action:'authorize',projectId:id,grants})
const config=(allowReorganize,portable=false)=>({action:'structure',projectId:id,allowReorganize,portable})
const link=(...roots)=>save({action:'link',projectId:id,sidebarId:'local-gallery',name:'Demo',roots,
  packages:['turing-distill','turing-sync','turing-catalog'],items:['skill:existing']})
const status=async()=> (await run('private_status')).projects[0].structure
function fixture(t){
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'toolset-structure-')))
 const projects=['A','B','share'].map(k=>path.join(dir,k))
 for(const root of projects)fs.mkdirSync(root)
 const prior=process.env.TURING_SYNC_HOME
 const device=n=>{process.env.TURING_SYNC_HOME=path.join(dir,'sync'+n)}
 device(1)
 t.after(()=>{
  if(prior===undefined)delete process.env.TURING_SYNC_HOME
  else process.env.TURING_SYNC_HOME=prior
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
 })
 const [a,b,share]=projects
 return {a,b,share,device,read:()=>structurePolicy(a,id),file:path.join(a,'.restart/toolset.json')}
}
test('only a live device grant enables reorganization; reassignment, replacement and removal revoke it',async t=>{
 const {a,b,file,read}=fixture(t)
 await link(a)
 await assert.rejects(preview(config(true)),/UNSAFE/)
 await authorize('distill')
 assert(!read().effective)
 const before=await preview(config(true))
 assert(!read().effective)
 assert(!fs.existsSync(file))
 await confirm(config(true),before)
 assert(read().effective)
 await authorize('distill','sync')
 assert(read().effective)
 assert(!fs.existsSync(file))
 const stamp=read().stamp
 fs.mkdirSync(path.join(a,'.restart'))
 assert.equal(read().stamp,stamp)
 fs.mkdirSync(path.join(a,'.git'))
 assert(!read().effective)
 await save(config(true))
 assert(read().effective)
 await authorize()
 assert(!read().effective)
 await authorize('catalog')
 assert(!read().effective)
 await save(config(true))
 await link(b)
 await authorize('distill')
 assert(!structurePolicy(b,id).effective)
 assert(!read().effective)
 await save({action:'remove',projectId:id,mode:'unmanage'})
 assert(!structurePolicy(b,id).effective)
 assert.equal((await run('private_status')).projects.length,0)
})
test('portable preference narrows immediately, survives checkout, never exports grants or local state',async t=>{
 const {a,b,device,file,read,share}=fixture(t)
 await link(a,b)
 await authorize('distill')
 const on=config(true,true),off=config(false,true)
 const plan=await preview(on)
 assert.equal(plan.structure.target,0)
 assert.equal(plan.structure.write,true)
 assert(!fs.existsSync(file))
 const saved=await confirm(on,plan)
 assert.deepEqual(saved.projects[0].items,['skill:existing'])
 assert.deepEqual(JSON.parse(fs.readFileSync(file)),{schema:1,projectId:id,allowReorganize:true})
 assert(read().effective&&structurePolicy(b,id).effective)
 const stale=await preview(off)
 fs.appendFileSync(file,' ')
 await assert.rejects(confirm(off,stale),/STALE/)
 await save(config(false))
 assert(!read().effective)
 assert((await status()).detected)
 device(2)
 assert(!read().effective)
 await link(a,b)
 await authorize('distill')
 assert((await status()).detected)
 assert(!read().effective)
 await save(on)
 assert(read().effective)
 device(1)
 await save(off)
 device(2)
 assert.equal(read().reason,'projectOff')
 await assert.rejects(preview(config(true)),/UNSAFE/)
 await save(on)
 fs.unlinkSync(file)
 assert.equal(read().reason,'missing')
 await save(on)
 await save({action:'settings',switches:{projects:true},target:{type:'folder',folder:share}})
 await save({action:'sync'})
 assert.doesNotMatch(fs.readFileSync(path.join(share,'restart-settings-v1.json'),'utf8'),/structurePolicy|allowReorganize|roots|grants/)
})
test('ambiguous roots, malformed fields, conflicting choices and hardlinks do not overwrite evidence',async t=>{
 const {a,b,file,read}=fixture(t)
 await link(a,b)
 await authorize('catalog')
 await save(config(true,true))
 const original=fs.readFileSync(file,'utf8')
 fs.mkdirSync(path.join(b,'.restart'))
 const other=path.join(b,'.restart/toolset.json')
 fs.writeFileSync(other,original.replace('true','false'))
 assert.equal(read().reason,'conflict')
 await assert.rejects(preview(config(true,true)),/UNSAFE/)
 await save(config(false))
 assert.equal(fs.readFileSync(file,'utf8'),original)
 fs.unlinkSync(other)
 fs.linkSync(file,other)
 assert.equal(read().reason,'unsafe')
 await assert.rejects(preview(config(false,true)),/UNSAFE/)
 fs.unlinkSync(other)
 for(const value of [original.replace('gallery','different'),'{',original.replace('{','{"private":true,'),'x'.repeat(4097)]){
  fs.writeFileSync(file,value)
  assert.equal(read().reason,'unsafe')
  await assert.rejects(preview(config(true,true)),/UNSAFE/)
  assert.equal(fs.readFileSync(file,'utf8'),value)
 }
 fs.writeFileSync(file,original)
 await save({action:'link',projectId:'other',sidebarId:'other',name:'Other',roots:[a]})
 assert.equal(read().reason,'unsafe')
})
test('mirror refresh pins saved destination, filters output and never pushes',async()=>{
 const profile='github-'+('a'.repeat(64)),branch='codex/knowledge'
 const calls=[]
 const service=knowledgeManager(()=>({version:'0.7.0'}),async(op,data)=>{
  calls.push(op)
  if(op==='git_profile')return {configured:true,url:'https://github.com/example/handbook',branch,keyPath:'',profile}
  assert.equal(op,'git_refresh')
  assert.deepEqual(data,{profile,confirm:true})
  return {branch,received:7,pulled:3,extra:'private'}
 })
 await assert.rejects(service.mirror('stale'),/STALE/)
 assert.deepEqual(await service.mirror(profile),{received:7})
 assert.deepEqual(calls,['git_profile','git_profile','git_refresh','git_profile'])
})
