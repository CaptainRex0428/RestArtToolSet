import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import vm from 'node:vm'
import {folderController} from '../plugins/turing-manager/folders.mjs'

function fixture(t){
 const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'manager-folders-')))
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
 const DEV_ROOT=path.join(base,'开发 目录'),TOOLS_ROOT=path.join(base,'工具 [A] & B')
 for(const dir of [DEV_ROOT,TOOLS_ROOT])fs.mkdirSync(dir)
 const state={roots:{valid:true,DEV_ROOT:{effective:DEV_ROOT,source:'file'},
  TOOLS_ROOT:{effective:TOOLS_ROOT,source:'environment',stored:'inactive',overridden:true}},job:{status:'idle'},pending:null}
 const launches=[]
 const request=folderController({request:async data=>{
  assert.deepEqual(data,{action:'status'})
  if(state.error)throw Error(state.error)
  return structuredClone(state)
 }},async dir=>{launches.push(dir);return !state.fail})
 const status=()=>request({action:'status'})
 const open=(ticket,key='TOOLS_ROOT',extra={})=>request({action:'open',key,ticket,...extra})
 return {state,launches,status,open,request,TOOLS_ROOT,DEV_ROOT,base}
}

test('only an effective local directory can be opened from the displayed page',async t=>{
 const {state,launches,status,open,TOOLS_ROOT,DEV_ROOT}=fixture(t)
 const {folders}=await status()
 const {ticket}=folders.TOOLS_ROOT
 assert.ok(ticket)
 assert.deepEqual(launches,[])
 for(const extra of [{path:DEV_ROOT},{command:'other'},{TOOLS_ROOT:DEV_ROOT}])
  await assert.rejects(open(ticket,'TOOLS_ROOT',extra),/INPUT/)
 await assert.rejects(open(ticket,'unexpected'),/INPUT/)
 await assert.rejects(open(ticket,'DEV_ROOT'),/MOVE_STALE/)
 await assert.rejects(open('wrong'),/MOVE_STALE/)
 assert.deepEqual(await open(ticket),{requested:true})
 await open(folders.DEV_ROOT.ticket,'DEV_ROOT')
 assert.deepEqual(launches,[TOOLS_ROOT,DEV_ROOT])
 state.fail=true
 await assert.rejects(open(ticket),/FOLDER_OPEN/)
 await status()
 await assert.rejects(open(ticket),/MOVE_STALE/)
})

test('binding changes, busy jobs, unavailable Sync and invalid pairs never launch',async t=>{
 const {state,launches,status,open,base,TOOLS_ROOT}=fixture(t)
 const {ticket}=(await status()).folders.TOOLS_ROOT
 const root=state.roots.TOOLS_ROOT
 for(const error of ['SYNC','ACCESS']){
  state.error=error
  await assert.rejects(open(ticket),new RegExp(error))
 }
 delete state.error
 const alternate=path.join(base,'replacement')
 fs.mkdirSync(alternate)
 root.effective=alternate
 await assert.rejects(open(ticket),/MOVE_STALE/)
 root.effective=TOOLS_ROOT
 state.job.status='running'
 await assert.rejects(open(ticket),/MOVE_STALE/)
 for(const patch of [{job:{status:'recovery'}},{job:{status:'failed',canResume:true}},
  {job:{status:'idle'},pending:'apply'},{pending:'preview'}]){
  Object.assign(state,patch)
  assert.equal((await status()).folders.TOOLS_ROOT.reason,'busy')
 }
 state.pending=null
 state.roots.valid=false
 assert.equal((await status()).folders.TOOLS_ROOT.ticket,null)
 for(const [p,reason] of [[null,'unbound'],[path.join(base,'missing'),'missing'],['//server/share','invalid'],['relative','invalid'],[path.parse(base).root,'invalid']]){
  root.effective=p
  const {folders}=await status()
  assert.equal(folders.TOOLS_ROOT.reason,reason)
  assert.equal(folders.DEV_ROOT.reason,'incomplete')
  await assert.rejects(open(null),/MOVE_STALE/)
 }
 assert.deepEqual(launches,[])
})

test('the page opens and copies the displayed binding, ignoring unsaved input',async t=>{
 const {request,launches,DEV_ROOT,state}=fixture(t)
 const elements={overview:{},rootDEV_ROOT:{value:'unsaved draft'}}
 const copied=[]
 const create=vm.runInNewContext(fs.readFileSync(new URL('../plugins/turing-manager/moves.js',import.meta.url),'utf8')+'\nrootsPanel',{
  $:id=>elements[id],clearTimeout,navigator:{clipboard:{writeText:v=>copied.push(v)}}
 })
 const panel=create({post:(op,data)=>request(structuredClone(data)),msg:(message,bad)=>{if(bad)assert.fail(message)},
  btn:(op,label,attrs)=>[op,label,attrs].join(' '),esc:String,chip:String})
 await panel.render()
 assert.match(elements.overview.innerHTML,/Tool Root.*TOOLS_ROOT.*Dev Root.*DEV_ROOT/)
 assert.match(elements.overview.innerHTML,/rootTOOLS_ROOT[^>]*readonly/)
 await panel.click('openDevMove')
 await panel.click('copyDevMove')
 assert.deepEqual(copied,[DEV_ROOT])
 assert.deepEqual(launches,[DEV_ROOT])
 assert.doesNotMatch(elements.overview.innerHTML,/previewMove 保存目录设置 disabled/)
 state.roots.DEV_ROOT.source='environment'
 await panel.render()
 assert.match(elements.overview.innerHTML,/previewMove 保存目录设置 disabled/)
 for(const flags of [{available:false},{managed:true}]){
  await panel.render(flags)
  assert.match(elements.overview.innerHTML,/manageSync.*Tool Root.*Dev Root/)
  assert.doesNotMatch(elements.overview.innerHTML,/previewMove/)
  await panel.click('openDevMove')
  state.error=flags.managed?'ACCESS':'SYNC'
  await panel.click('readMove')
  assert.match(elements.overview.innerHTML,flags.managed?/工程权限/:/安装并启用/)
  assert.doesNotMatch(elements.overview.innerHTML,/previewMove/)
  await panel.click('openDevMove')
  delete state.error
  await panel.click('readMove')
  assert.match(elements.overview.innerHTML,/previewMove/)
  assert.doesNotMatch(elements.overview.innerHTML,/manageSync/)
 }
 assert.equal(launches.length,1)
})

test('Manager uses direct action labels without changing confirmation and filter boundaries',()=>{
 const read=file=>fs.readFileSync(new URL('../plugins/turing-manager/'+file,import.meta.url),'utf8')
 for(const file of ['app.js','moves.js','workspace.js','knowledge.js','packages.js','workbench.js'])assert.doesNotMatch(read(file),/预览/,file)
 const body=read('workspace.js')
 const script=body.slice(body.indexOf(" let filter='active'"),body.indexOf(' const selected='))
 const matches=vm.runInNewContext(script+'; (p,f,q)=>{filter=f;query=q;return matchesProject(p)}')
 const p={name:'项目 A',projectId:'AB123',roots:['/work/Design'],sidebarStatus:'active'}
 assert.ok(matches(p,'active','design'))
 assert.ok(matches(p,'all','ab12'))
 assert.ok(!matches(p,'active','zzz'))
 for(const sidebarStatus of ['absent','unknown','archived']){
  const row={...p,sidebarStatus}
  assert.ok(!matches(row,'active',''))
  assert.ok(matches(row,sidebarStatus,''))
  assert.equal(matches(row,'archived',''),sidebarStatus==='archived')
 }
 assert.ok(matches({...p,localArchived:true},'archived',''))
 assert.match(body,/保存授权/)
 assert.match(body,/确认撤销授权/)
 assert.match(body,/api\('apply',\{ticket:r.ticket,confirm:true\}\)/)
})
