import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {dashboard} from '../plugins/turing-manager/server.mjs'
import {inventory,enabled} from '../plugins/turing-manager/installed.mjs'
import {runtime} from '../plugins/turing-manager/market.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const list=JSON.parse(fs.readFileSync(path.join(root,'.agents/plugins/marketplace.json'))).plugins
const pkg=name=>path.join(root,'plugins',name)
const agent='restart-toolset'
function isolate(t,install=true){
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'toolset-manager-')))
 const codex=path.join(dir,'codex'),repo=path.join(codex,'.tmp/marketplaces',agent)
 const home=path.join(dir,'home')
 fs.mkdirSync(home)
 const temp=path.join(dir,'temp')
 fs.mkdirSync(temp)
 const vars={TEMP:temp,TMP:temp,TMPDIR:temp,HOME:home,USERPROFILE:home,CODEX_HOME:codex,TURING_SYNC_HOME:path.join(dir,'sync'),TURING_KEEPER_HOME:path.join(dir,'keeper'),DEV_ROOT:'',TOOLS_ROOT:'',GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0'}
 const previous=Object.entries(vars).map(([k])=>[k,process.env[k]])
 Object.assign(process.env,vars)
 t.after(()=>{
  for(const [k,v] of previous)if(v===undefined)delete process.env[k];else process.env[k]=v
  fs.rmSync(dir,{recursive:true,force:true})
 })
 const cache={}
 if(install){
  fs.cpSync(path.join(root,'.agents/plugins'),path.join(repo,'.agents/plugins'),{recursive:true})
  for(const {name} of list){
   const meta=JSON.parse(fs.readFileSync(path.join(pkg(name),'.codex-plugin/plugin.json')))
   cache[name]=path.join(codex,'plugins/cache',agent,name,meta.version)
   for(const dest of [cache[name],path.join(repo,'plugins',name)])fs.cpSync(pkg(name),dest,{recursive:true})
  }
  const config=['[marketplaces.restart-toolset]','source_type = "git"','source = "https://github.com/CaptainRex0428/RestArtToolSet.git"','ref = "main"',...list.map(({name})=>'[plugins."'+name+'@restart-toolset"]\nenabled = true')].join('\n\n')+'\n'
  fs.writeFileSync(path.join(codex,'config.toml'),config)
 }
 return {dir,codex,cache,home}
}
function offlineUpdates(){
 const status=()=>({busy:null,lastChecked:null,intervalHours:0,autoUpdate:false,updates:[],newPlugins:[],restart:false,revision:null})
 return {start(){},close(){},status}
}
async function fixture(t,input={},updaterFactory=offlineUpdates){
 let time=Date.now(),entry
 const openedFolders=[]
 const d=dashboard({now:()=>time,updaterFactory,openFolder:async dir=>{openedFolders.push(dir);return true},openBrowser:async url=>{entry=url;return true}})
 t.after(()=>d.close())
 const result=await d.open(input)
 assert.equal(result.opened,true)
 assert.doesNotMatch(JSON.stringify(result),/127\.0\.0\.1|https?:|[a-f0-9]{32}/)
 const origin=new URL(entry).origin
 const redirect=await fetch(entry,{redirect:'manual'})
 assert.equal(redirect.status,303)
 const cookie=redirect.headers.get('set-cookie')
 assert.match(cookie,/HttpOnly; SameSite=Strict/)
 const url=origin+redirect.headers.get('location')
 const headers={cookie:cookie.split(';')[0],origin,'sec-fetch-site':'same-origin','content-type':'application/json','x-manager':'1'}
 async function post(op,data,ok=true){
  const res=await fetch(url+'api',{headers,method:'POST',body:JSON.stringify({op,data})})
  const v=await res.json()
  assert.equal(res.ok,ok,JSON.stringify({op,error:v.error}))
  return v
 }
 async function manual(body){
  const {state}=await post('workspace',{op:'status'})
  const view=await post('workspace',{op:'preview',revision:state.revision,body})
  return post('workspace',{op:'apply',confirm:true,ticket:view.ticket})
 }
 return {d,entry,url,headers,post,manual,openedFolders,advance:n=>time+=n}
}
test('MCP runs from a standalone cache without a development root, secrets, network or sibling packages',t=>{
 const {dir,home}=isolate(t,false)
 const installed=path.join(dir,'manager')
 fs.cpSync(pkg('turing-manager'),installed,{recursive:true})
 const rpc=(id,method,params={})=>JSON.stringify({jsonrpc:'2.0',id,method,params})
 const input=[rpc(1,'initialize'),rpc(2,'tools/list'),rpc(3,'tools/call',{name:'manager_status'}),rpc(4,'tools/call',{name:'manager_close',arguments:{confirm:false}})].join('\n')
 const spec=JSON.parse(fs.readFileSync(path.join(installed,'.mcp.json'),'utf8')).mcpServers.turing_manager
 assert.deepEqual(spec.args,['./manager.mjs','mcp'])
 const entryFile=path.join(installed,spec.args[0])
 assert.ok(fs.statSync(entryFile).isFile())
 const rows=execFileSync(process.execPath,[entryFile,'mcp'],{input,encoding:'utf8',cwd:home,windowsHide:true}).trim().split('\n').map(x=>JSON.parse(x).result)
 assert.equal(rows[0].serverInfo.version,'0.1.2')
 assert.equal(rows[1].tools.length,4)
 assert.deepEqual(JSON.parse(rows[2].content[0].text),{running:false,sessions:0})
 assert.ok(rows[3].isError)
 assert.deepEqual(fs.readdirSync(home),[])
})
test('one-time bootstrap, exact browser session, same origin, idle expiry and no installation on open',async t=>{
 const {codex}=isolate(t,false)
 const {d,entry,url,headers,post,advance}=await fixture(t,{page:'plugins'})
 assert.equal((await fetch(entry,{redirect:'manual'})).status,404)
 assert.equal((await fetch(url)).status,403)
 const response=await fetch(url,{headers})
 assert.equal(response.status,200)
 const html=await response.text()
 assert.match(html,/<button data-page="roots">工具与开发目录<\/button>/)
 assert.equal(html.match(/data-page="projects"/g).length,1)
 const privateNav=html.match(/<div id="wsNav"[^>]*>([\s\S]+?)<\/div>/)[1]
 assert.deepEqual([...privateNav.matchAll(/data-page="([^"]+)">([^<]+)/g)].map(m=>m.slice(1)),
  [['settings','私有同步'],['restore','换机与回退']])
 for(const change of [{cookie:''},{origin:'https://example.invalid'},{'sec-fetch-site':'cross-site'},{'x-manager':'0'}]){
  const response=await fetch(url+'api',{headers:{...headers,...change},method:'POST',body:'{}'})
  assert.equal(response.status,403)
 }
 const info=await post('summary')
 assert.equal(info.available,false)
 assert.equal(info.market,'absent')
 assert.equal(fs.existsSync(codex),false)
 await assert.rejects(d.open({page:'external'}),/INPUT/)
 await assert.rejects(d.open({currentId:randomUUID()}),/SIDEBAR/)
 await d.open({page:'matrix'})
 assert.equal(d.status().sessions,1)
 advance(3600001)
 assert.equal(d.status().sessions,0)
 assert.equal((await fetch(url,{headers})).status,403)
})
test('cache drift or a different marketplace refuses execution',t=>{
 const {codex,cache}=isolate(t)
 assert.ok(enabled('sync'))
 assert.equal(inventory().rows.length,4)
 fs.appendFileSync(path.join(cache['turing-sync'],'sync.mjs'),'\n// local change\n')
 assert.equal(runtime('sync'),undefined)
 const config=path.join(codex,'config.toml')
 fs.writeFileSync(config,fs.readFileSync(config,'utf8').replace('CaptainRex0428','Alternate'))
 assert.equal(enabled('keeper'),undefined)
 assert.equal(inventory().market,'unknown')
})
test('an authorized root can opt in, roll back, and restore the user switches while ordinary calls stay off',async t=>{
 const {dir,codex}=isolate(t)
 const project=path.join(dir,'project'),common=path.join(dir,'shared')
 fs.mkdirSync(project);fs.mkdirSync(common)
 const side=(label,roots)=>({label,projectKind:'local',hostId:'local',projectId:randomUUID(),path:roots[0],rootPaths:roots})
 const p=side('Example',[project,common])
 const {post,manual,openedFolders}=await fixture(t,{page:'matrix',snapshot:{schemaVersion:2,projects:[p,side('Other',[common])]},currentId:p.projectId})
 const {reports}=await post('requirements')
 assert.equal(reports.length,4)
 assert.ok(reports.every(r=>r.items.some(x=>x.id==='node')))
 await post('requirements',{file:'bad'},false)
 const projectId='portfolio'
 await manual({action:'link',projectId,sidebarId:p.projectId,name:p.label,roots:p.rootPaths,packages:['turing-keeper','turing-sync'],items:[]})
 await manual({action:'authorize',projectId,grants:['keeper']})
 const matrix=await post('matrix',{projectId,user:true})
 assert.equal(matrix.scope.strict,true)
 assert.equal(matrix.scope.projects[0].keeper,true)
 assert.equal(matrix.scope.projects[0].sync,false)
 assert.equal(matrix.scope.targets[1].blocked,true)
 const roots=matrix.state.projects[0].roots
 await post('preview',{type:'scope',args:{action:'project',root:roots[1],projectId}},false)
 const view=async args=>post('preview',{type:'scope',args})
 const confirm=async(ticket,ok=true)=>post('confirm',{ticket,confirm:true},ok)
 const config=path.join(project,'.codex/config.toml')
 assert.equal((await post('summary')).bound,false)
 await post('preview',{type:'scope',args:{action:'project',root:roots[0],projectId}},false)
 const [DEV_ROOT,TOOLS_ROOT]=['Development','Shared Tools'].map(d=>path.join(dir,d))
 const request=(action,data={},ok=true)=>post('roots',{action,...data},ok)
 const wait=async read=>{
  for(let i=0;i<100;i++){
   const result=await read()
   if(!result.waiting&&!result.pending)return result
   await new Promise(resolve=>setTimeout(resolve,50))
  }
  assert.fail('Timed out')
 }
 await request('preview',{DEV_ROOT,TOOLS_ROOT})
 const preview=await wait(()=>request('poll'))
 assert.ok(preview.ticket)
 assert.equal(preview.view.previewId,undefined)
 assert.equal(fs.existsSync(DEV_ROOT),false)
 await request('apply',{ticket:preview.ticket,confirm:true})
 const result=await wait(()=>request('status'))
 assert.equal(result.job.status,'completed')
 assert.ok(fs.existsSync(DEV_ROOT)&&fs.existsSync(TOOLS_ROOT))
 assert.deepEqual(openedFolders,[])
 const open={key:'TOOLS_ROOT',ticket:result.folders.TOOLS_ROOT.ticket}
 assert.ok(open.ticket)
 await request('open',{...open,path:DEV_ROOT},false)
 await request('open',{...open,key:'DEV_ROOT'},false)
 await request('open',open)
 assert.equal(path.relative(TOOLS_ROOT,result.roots.TOOLS_ROOT.effective),'')
 assert.deepEqual(openedFolders,[result.roots.TOOLS_ROOT.effective])
 process.env.TOOLS_ROOT=common
 try{
  await request('open',open,false)
  const current=await request('status')
  assert.equal(current.roots.TOOLS_ROOT.overridden,true)
  await request('open',{...open,ticket:current.folders.TOOLS_ROOT.ticket})
  assert.deepEqual(openedFolders,[result.roots.TOOLS_ROOT.effective,common])
 }finally{process.env.TOOLS_ROOT=''}
 await request('apply',{ticket:preview.ticket,confirm:true},false)
 assert.equal((await post('summary')).bound,true)
 const change=await view({action:'project',root:roots[0],projectId})
 assert.equal(fs.existsSync(config),false)
 await confirm(change.ticket)
 await confirm(change.ticket,false)
 assert.match(fs.readFileSync(config,'utf8'),/enabled = true/)
 await confirm((await view({action:'rollback',root:roots[0],projectId})).ticket)
 assert.equal(fs.existsSync(config),false)
 const file=path.join(codex,'config.toml'),original=fs.readFileSync(file,'utf8')
 const beforeOff=await request('status')
 await confirm((await view({action:'defaultOff'})).ticket)
 assert.equal((await request('open',{...open,ticket:beforeOff.folders.TOOLS_ROOT.ticket},false)).error,'ACCESS')
 assert.equal((await request('status',{},false)).error,'ACCESS')
 assert.equal(openedFolders.length,2)
 assert.equal(enabled('sync'),undefined)
 assert.equal(enabled('keeper'),undefined)
 assert.equal(runtime('keeper'),undefined)
 assert.equal((await post('matrix',{user:true})).scope.user.canRollback,true)
 const rollback=await view({action:'restoreDefaults'})
 const saved=fs.readFileSync(file,'utf8')
 fs.writeFileSync(file,saved.replace('enabled = false # restart-toolset default-off','enabled = true'))
 await confirm(rollback.ticket,false)
 assert.notEqual(fs.readFileSync(file,'utf8'),saved)
 fs.writeFileSync(file,saved)
 await confirm((await view({action:'restoreDefaults'})).ticket)
 assert.equal(fs.readFileSync(file,'utf8'),original)
 assert.ok(enabled('sync'))
 assert.ok((await request('status')).folders.TOOLS_ROOT.ticket)
})

test('local registration and per-project references remain separate from installation',async t=>{
 const {dir}=isolate(t)
 const projectId='demo'
 const folder=path.join(dir,'demo')
 fs.mkdirSync(folder)
 const p={projectId:randomUUID(),projectKind:'local',hostId:'local',label:'Example',path:folder,rootPaths:[folder]}
 const {post,manual}=await fixture(t,{page:'assets',snapshot:{schemaVersion:2,projects:[p]}})
 const asset={id:'TOOL-IMAGE-001',kind:'tool',name:'Image Studio',path:'${TOOLS_ROOT}/ImageStudio',source:'https://github.com/example/studio',version:'1.0.0',install:'See manual',verify:'Check version'}
 const list=()=>post('assets',{management:true})
 const change=async(action,args,ok=true)=>{
  const v=await post('preview',{type:'asset',args:{management:true,action,...args}},ok)
  if(!ok)return
  return post('confirm',{ticket:v.ticket,confirm:true})
 }
 await change('register',{asset})
 await change('register',{asset},false)
 assert.deepEqual((await list()).references,[{id:asset.id,projectIds:[]}])
 await manual({action:'link',projectId,sidebarId:p.projectId,name:p.label,roots:p.rootPaths,packages:['turing-sync'],items:[]})
 const link={projectId,id:asset.id}
 await change('attach',link,false)
 await manual({action:'authorize',projectId,grants:['assets']})
 await change('attach',link)
 assert.deepEqual((await list()).references,[{id:asset.id,projectIds:[projectId]}])
 await change('detach',link)
 assert.deepEqual((await list()).references,[{id:asset.id,projectIds:[]}])
 assert.deepEqual(fs.readdirSync(folder),[])
})

test('one updater per dashboard, reviewed settings, exact update set, stale isolation and polling expiry',async t=>{
 isolate(t,false)
 const calls=[]
 const revision='b'.repeat(64)
 const state={
  busy:null,revision,intervalHours:6,autoUpdate:false,lastChecked:1500,lastError:null,
  updates:[{id:'turing-manager',installed:'0.1.1',version:'0.1.2'},{id:'turing-mcp',installed:'0.1.1',version:'0.1.2'}],
  newPlugins:[{id:'turing-sample',version:'0.1.0'}]
 }
 const create=({isBusy})=>{
  const status=()=>state
  return {status,start(){calls.push('start')},close(){calls.push('close')},check(){calls.push('check');return state},
   configure(args){assert.equal(isBusy(),false);calls.push('policy');return Object.assign(state,args)},
   update(ids,sha){assert.equal(isBusy(),false);assert.equal(sha,revision);calls.push(ids);return state},
   install(ids,sha){assert.equal(sha,revision);calls.push(ids);return state}}
 }
 const {post,d,advance}=await fixture(t,{page:'plugins'},create)
 await d.open({page:'matrix'})
 assert.deepEqual(calls,['start'])
 const status=()=>post('updates',{action:'status'})
 const preview=(args,ok=true)=>post('preview',{type:'updates',args},ok)
 const apply=(ticket,ok=true)=>post('confirm',{ticket,confirm:true},ok)
 const policy={action:'policy',intervalHours:12,autoUpdate:true}
 await post('updates',policy,false)
 await post('updates',{action:'check',remote:'other'},false)
 await post('preview',{type:'market',args:{action:'upgrade'}},false)
 await post('updates',{action:'check'})
 await preview({...policy,intervalHours:0},false)
 await preview({...policy,intervalHours:13},false)
 await preview({...policy,other:true},false)
 const proposal=await preview(policy)
 assert.equal((await status()).autoUpdate,false)
 await apply(proposal.ticket)
 await apply(proposal.ticket,false)
 assert.equal((await status()).autoUpdate,true)
 const stale=await preview({...policy,autoUpdate:false})
 state.intervalHours=1
 await apply(stale.ticket,false)
 const ids=state.updates.map(x=>x.id)
 const up={action:'updateAll',ids,revision}
 await preview({...up,ids:[ids[0]]},false)
 await preview({...up,ids:[ids[0],ids[0]]},false)
 await preview({...up,revision:'a'.repeat(64)},false)
 const previous=await preview(up)
 state.updates[0].version='0.1.3'
 await apply(previous.ticket,false)
 state.blocked='PINNED'
 await preview(up,false)
 state.blocked=null
 await apply((await preview(up)).ticket)
 state.updates=[]
 await preview({action:'newPlugin',ids:['unknown'],revision},false)
 await apply((await preview({action:'newPlugin',ids:['turing-sample'],revision})).ticket)
 assert.deepEqual(calls,['start','check','policy',ids,['turing-sample']])
 advance(3599000)
 await status()
 advance(1100)
 assert.equal(d.status().sessions,0)
 await d.open({page:'plugins'})
 assert.deepEqual(calls.slice(-2),['close','start'])
 d.close()
 assert.equal(calls.at(-1),'close')
})
