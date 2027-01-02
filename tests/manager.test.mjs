import {knowledgeManager} from '../plugins/turing-manager/knowledge.mjs'
import {localView} from '../plugins/turing-manager/local.mjs'
import {runInNewContext} from 'node:vm'
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {fileURLToPath,pathToFileURL} from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {dashboard} from '../plugins/turing-manager/server.mjs'
import {independentPanel} from '../plugins/turing-manager/panel-process.mjs'
import {trustedHooks} from '../plugins/turing-manager/launch-policy-app.mjs'
import {readLaunchSettings} from '../plugins/turing-manager/launch-settings.mjs'
import {inventory,enabled} from '../plugins/turing-manager/installed.mjs'
import {runtime} from '../plugins/turing-manager/market.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const list=JSON.parse(fs.readFileSync(path.join(root,'.agents/plugins/marketplace.json'))).plugins
const pkg=name=>path.join(root,'plugins',name)
const agent='restart-toolset'
const graphSource=fs.readFileSync(path.join(pkg('turing-manager'),'graph.js'),'utf8')
const {scoped,stats,view,layout}=runInNewContext(graphSource+'\n'+fs.readFileSync(path.join(pkg('turing-manager'),'workbench.js'),'utf8')+
 '\n;({scoped:managerLocalScope,stats:managerProjectStats,view:managerGraphView,layout:managerGraphLayout})')
function isolate(t,install=true){
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'toolset-manager-')))
 const codex=path.join(dir,'codex'),repo=path.join(codex,'.tmp/marketplaces',agent)
 const home=path.join(dir,'home')
 fs.mkdirSync(home)
 const temp=path.join(dir,'temp')
 fs.mkdirSync(temp)
 const vars={TEMP:temp,TMP:temp,TMPDIR:temp,HOME:home,USERPROFILE:home,CODEX_HOME:codex,TURING_SYNC_HOME:path.join(dir,'sync'),TURING_KEEPER_HOME:path.join(dir,'keeper'),TURING_CATALOG_HOME:path.join(dir,'catalog'),TURING_DISTILL_HOME:path.join(dir,'distill'),TURING_TEMP_ROOT:'',DEV_ROOT:'',TOOLS_ROOT:'',GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0'}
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
async function fixture(t,input={},updaterFactory=offlineUpdates,onReady=null,receipt=null){
 let time=Date.now(),entry
 const openedFolders=[]
 const d=dashboard({now:()=>time,updaterFactory,onReady,openFolder:async dir=>{openedFolders.push(dir);return true},openBrowser:async url=>{entry=url;return true}})
 t.after(()=>d.close())
 const result=await d.open(input,receipt)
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
 assert.equal(rows[0].serverInfo.version,'0.21.0')
 assert.ok(rows[1].tools.find(tool=>tool.name==='manager_open').inputSchema.properties.page.enum.includes('hub'))
 assert.equal(rows[1].tools.length,9)
 assert.deepEqual(rows[1].tools.slice(-2).map(t=>t.name),['manager_install_preview','manager_install_apply'])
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
 assert.equal((await d.open({})).page,'graph')
 for(const page of ['workbench','graph','matrix'])assert.equal((await d.open({page})).page,page)
 assert.equal(d.status().sessions,1)
 advance(3600001)
 assert.equal(d.status().sessions,0)
 assert.equal((await fetch(url,{headers})).status,403)
})
test('cache drift or a different marketplace refuses execution',t=>{
 const {codex,cache}=isolate(t)
 assert.ok(enabled('sync'))
 assert.deepEqual(inventory().rows.filter(r=>r.status==='ready').map(r=>r.id).sort(),list.map(p=>p.name).sort())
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
 assert.equal(reports.length,list.length)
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

test('local views work without Sync, omit private contents and update from bounded host metadata',async t=>{
 const {dir,codex,home}=isolate(t,false)
 const file=(name,body='NEVER_EXPORT')=>{
  fs.mkdirSync(path.dirname(name),{recursive:true})
  fs.writeFileSync(name,body)
 }
 const label='Example',projectId=randomUUID(),base=path.join(dir,'private-workspace')
 file(path.join(base,'.agents/skills/unapproved/SKILL.md'))
 const side={label,projectKind:'local',hostId:'local',projectId,path:base,rootPaths:[base]}
 file(path.join(codex,'config.toml'),'[plugins."sample@studio"]\nenabled = false\n[mcp_servers.editor]\ncommand="NEVER_EXPORT"\n')
 file(path.join(codex,'hooks.json'),JSON.stringify({hooks:{Example:[{command:'NEVER_EXPORT'}]}}))
 file(path.join(home,'.agents/skills/painting/SKILL.md'))
 file(path.join(codex,'agents/artist.toml'))
 const plugin=path.join(codex,'plugins/cache/studio/sample')
 for(const version of ['1.0.0','2.0.0']){
  file(path.join(plugin,version,'.codex-plugin/plugin.json'),JSON.stringify({name:'sample',version,skills:base}))
  file(path.join(plugin,version,'skills/layout/SKILL.md'))
 }
 fs.symlinkSync(path.join(base,'.agents/skills/unapproved'),path.join(home,'.agents/skills/linked'),'junction')
 fs.linkSync(path.join(codex,'agents/artist.toml'),path.join(codex,'agents/hard.toml'))
 const {post,d}=await fixture(t,{page:'workbench',snapshot:{schemaVersion:2,projects:[side]},currentId:projectId})
 await d.open({page:'graph'})
 const before=await post('local')
 assert.equal(before.sync,false)
 assert.equal(before.nodes.find(n=>n.id===before.focus).label,label)
 assert.equal(before.nodes.filter(n=>n.label==='layout').length,2)
 assert.match(before.nodes.find(n=>n.label==='sample').detail,/配置已关闭.*1\.0\.0.*2\.0\.0/)
 assert.equal(before.edges.length,2)
 for(const n of ['editor','painting','Example'])assert.ok(before.nodes.some(x=>x.label===n))
 assert.doesNotMatch(JSON.stringify(before),/NEVER_EXPORT|unapproved|linked|private-workspace|artist|hard\.toml/)
 await post('local',{root:base},false)
 await post('local',{index:'../'},false)
 fs.unlinkSync(path.join(codex,'agents/hard.toml'))
 fs.unlinkSync(path.join(home,'.agents/skills/painting/SKILL.md'))
 file(path.join(codex,'skills/huge/SKILL.md'),'x'.repeat(1048577))
 const after=await post('local')
 assert.equal(after.truncated,true)
 assert.ok(after.nodes.some(n=>n.label==='artist'))
 assert.doesNotMatch(JSON.stringify(after),/painting|NEVER_EXPORT|huge/)
 assert.deepEqual(fs.readdirSync(base),['.agents'])
})
test('only a linked and granted project can request its own saved index, refresh drops revoked data',async t=>{
 const {dir,cache}=isolate(t)
 const project=path.join(dir,'managed'),other=path.join(dir,'other')
 const definition=path.join(project,'.agents/skills/project-only/SKILL.md')
 fs.mkdirSync(path.dirname(definition),{recursive:true})
 fs.writeFileSync(definition,'# NEVER_EXPORT')
 fs.mkdirSync(other)
 const snapshot={schemaVersion:2,projects:[project,other].map(p=>({projectId:randomUUID(),label:'Shared',hostId:'local',projectKind:'local',path:p,rootPaths:[p]}))}
 const {post,manual}=await fixture(t,{page:'graph',snapshot})
 const projectId='art-project'
 await manual({action:'link',projectId,sidebarId:snapshot.projects[0].projectId,name:'Shared',roots:[project],packages:['turing-sync'],items:[]})
 const bare=await post('local')
 assert.equal(bare.nodes.filter(n=>n.kind==='project').length,2)
 const index=bare.nodes.find(n=>n.identifier===projectId).id
 assert.equal((await post('local',{index})).index,'')
 await manual({action:'authorize',projectId,grants:['sync']})
 const syncEntry=path.join(cache['turing-sync'],'sync.mjs')
 assert.ok(fs.statSync(syncEntry).isFile())
 const cmd=(op,body)=>JSON.parse(execFileSync(process.execPath,[syncEntry,op],{input:JSON.stringify(body),encoding:'utf8'}))
 const scope={root:project,projectId}
 const {previewId}=cmd('preview',scope)
 cmd('apply',{...scope,previewId,confirm:true})
 fs.unlinkSync(definition)
 const visible=await post('local',{index})
 assert.equal(visible.index,index)
 const own=scoped(visible,true)
 const projected=own.nodes.find(n=>n.id===index)
 assert.equal(projected.indexable,false)
 const totals=stats(visible).get(index)
 assert.equal(totals.directCount,2)
 assert.equal(projected.directCount,totals.directCount)
 assert.equal(projected.weight,totals.weight)
 assert.doesNotMatch(JSON.stringify(own),/project-only|NEVER_EXPORT/)
 assert.ok(own.nodes.some(n=>n.market===agent&&n.label==='turing-sync'))
 assert.ok(own.edges.some(e=>e.from===index&&e.label==='整包分配'))
 assert.equal(own.nodes.filter(n=>n.kind==='project').length,1)
 assert.equal(own.index,'')
 assert.equal(own.indexNote,'')
 assert.ok(!own.nodes.some(n=>n.label==='project-only'))
 assert.ok(visible.nodes.some(n=>n.label==='project-only'))
 assert.ok(visible.edges.some(e=>e.from===index&&e.label==='已保存的索引'))
 assert.doesNotMatch(JSON.stringify(visible),/NEVER_EXPORT|workspace-0|\.agents\/skills/)
 await manual({action:'authorize',projectId,grants:[]})
 const revoked=await post('local',{index})
 assert.equal(revoked.index,'')
 assert.equal(stats(revoked).get(index).directCount,0)
 assert.equal(stats(revoked).get(index).weight,0)
 assert.ok(!scoped(revoked,true).nodes.some(n=>n.id===index))
 assert.ok(!revoked.edges.some(e=>e.from===index))
 assert.ok(!revoked.nodes.some(n=>n.label==='project-only'))
})

test('local index pages stay inside the requested workspace and never mix revisions or stale grants',async t=>{
 const {dir}=isolate(t,false)
 const root=path.join(dir,'example')
 const p={linked:true,projectId:'fixture',name:'Fixture',roots:[root],packages:['turing-sync'],items:[],grants:['sync','assets']}
 const logs=[]
 const source='workspace-0/example'
 const items=['codex/skills','personal/skills','workspace-1/example/.agents/skills',source+'/projects/foreign/.agents/skills',source+'-2/.agents/skills'].map((source,i)=>({id:'external-'+i,kind:'skill',source,refs:[source]}))
 for(let i=0;i<350;i++)items.push({kind:'skill',id:'local-'+i,source:source+'/.agents/skills',refs:['never-export']})
 let changing=false,revoke=false
 const sync=async (op,args,timeout)=>{
  if(op==='private_status')return {revision:revoke&&logs.length?2:1,projects:[p]}
  if(op==='asset_status')return {revision:1,assets:[{kind:'tool',name:'Test',id:'ref',version:'v1'}],references:[{id:'ref',projectIds:['fixture']}]}
  assert.equal(op,'status')
  assert.equal(args.root,root)
  assert.equal(args.projectId,p.projectId)
  assert.equal(args.query,source)
  assert.equal(args.limit,100)
  assert.ok(timeout>0&&timeout<=4000)
  logs.push(args.offset)
  return {revision:changing&&args.offset?2:1,total:items.length,items:items.slice(args.offset,args.offset+100)}
 }
 const load=index=>localView({verified:[],sync,index})
 const view=await load(),index=view.nodes.find(n=>n.kind==='project').id
 assert.deepEqual(logs,[])
 assert.ok(view.edges.some(e=>e.label==='登记引用'))
 const read=await load(index)
 assert.deepEqual(logs,[0,100,200,300])
 assert.equal(read.nodes.filter(n=>n.kind==='skill').length,350)
 assert.doesNotMatch(JSON.stringify(read),/external-|never-export/)
 assert.equal(read.truncated,false)
 changing=true
 assert.ok(!(await load(index)).nodes.some(n=>n.kind==='skill'))
 changing=false
 for(let i=0;i<200;i++)items.push({kind:'skill',id:'more-'+i,source:source+'/.agents/skills'})
 const bounded=await load(index)
 assert.equal(bounded.truncated,true)
 assert.equal(bounded.nodes.filter(n=>n.kind==='skill').length,495)
 logs.length=0
 revoke=true
 const stale=await load(index)
 assert.equal(stale.sync,false)
 assert.ok(!stale.nodes.some(n=>n.kind==='skill'))
 logs.length=0
 revoke=false
 p.items=['exclude:sync_status']
 assert.equal((await load(index)).index,'')
 assert.deepEqual(logs,[])
})

test('standalone local Hub is read-only, avoids updater and requires its own session ticket',async t=>{
 const {cache}=isolate(t)
 let invite,clock=Date.now()
 const d=dashboard({now:()=>clock,updaterFactory:()=>assert.fail('Hub must not start the updater'),openBrowser:async url=>{invite=url;return true}})
 t.after(()=>d.close())
 const launch=async()=>{
  const result=await d.open({page:'hub'})
  assert.equal(result.candidates,0)
  assert.doesNotMatch(JSON.stringify(result),/127\.0\.0\.1|https?:|[a-f0-9]{32}/)
  const redirect=await fetch(invite,{redirect:'manual'})
  assert.equal(redirect.status,303)
  const target=new URL(redirect.headers.get('location'),invite)
  const cookie=redirect.headers.get('set-cookie').split(';')[0]
  const headers={cookie,origin:target.origin,'sec-fetch-site':'same-origin','content-type':'application/json','x-manager':'1'}
  const ticket=target.hash.slice(1)
  const post=(op='knowledge',data={action:'page',ticket},extra={})=>fetch(new URL('api',target),
   {headers:{...headers,...extra},method:'POST',body:JSON.stringify({op,data})})
  return {target,ticket,headers,post}
 }
 assert.equal((await launch()).ticket,'missing')
 const syncEntry=path.join(cache['turing-sync'],'sync.mjs')
 assert.ok(fs.statSync(syncEntry).isFile())
 const configure=url=>JSON.parse(execFileSync(process.execPath,[syncEntry,'git_configure'],
  {input:JSON.stringify({url,confirm:true}),windowsHide:true}))
 const config=configure('https://github.com/example/handbook')
 const a=await launch(),b=await launch()
 assert.match(a.target.href,/\/hub\.html#[a-f0-9]{32}$/)
 assert.notEqual(a.ticket,b.ticket)
 assert.equal((await fetch(a.target)).status,403)
 for(const [file,mime] of [['hub.html','text/html'],['hub.css','text/css'],['hub.js','text/javascript']]){
  const response=await fetch(new URL(file,a.target),{headers:a.headers})
  assert.equal(response.status,200)
  assert.equal(response.headers.get('cache-control'),'no-store')
  assert.ok(response.headers.get('content-type').startsWith(mime))
  assert.match(response.headers.get('content-security-policy'),/default-src 'none'/)
 }
 assert.equal((await fetch(new URL('app.js',a.target),{headers:a.headers})).status,403)
 assert.equal((await a.post('knowledge',{action:'mirror',confirm:true})).status,403)
 assert.equal((await a.post('updates',{action:'check'})).status,403)
 for(const file of ['workflow.html','workflow.js'])assert.equal((await fetch(new URL(file,a.target),{headers:a.headers})).status,403)
 assert.equal((await a.post('workflow',{action:'projects'})).status,403)
 assert.equal((await a.post('workflowStore',{action:'read'})).status,403)
 assert.equal((await a.post('n8n',{action:'list'})).status,403)
 assert.equal((await a.post('knowledge',{action:'page',ticket:b.ticket})).status,422)
 assert.equal((await a.post('knowledge',{action:'page',ticket:a.ticket,url:'other'})).status,422)
 assert.equal((await a.post(undefined,undefined,{origin:'https://example.invalid'})).status,403)
 assert.equal((await (await a.post()).json()).status,'missing')
 fs.mkdirSync(path.dirname(config.mirror),{recursive:true})
 fs.writeFileSync(config.mirror,JSON.stringify({head:'1'.repeat(40),pending:[],items:[],checkedAt:Date.now()}))
 assert.equal((await (await a.post()).json()).status,'empty')
 configure('https://github.com/example/other')
 assert.equal((await (await a.post()).json()).error,'STALE')
 clock+=3600001
 assert.equal((await b.post()).status,403)
})

test('knowledge editor previews, binds and verifies saved Sync targets without binding an engineering root',async t=>{
 const {dir,cache,codex}=isolate(t)
 const {post,advance}=await fixture(t,{page:'knowledge'})
 const status=()=>post('knowledge',{action:'status'})
 const preview=(url,revision='',auth='default',args={},ok=true)=>post('preview',{type:'knowledge',args:{url,revision,auth,...args}},ok)
 const accept=(v,ok=true)=>post('confirm',{ticket:v.ticket,confirm:true},ok)
 const file=path.join(dir,'sync','hub-profile.json')
 const config=path.join(codex,'config.toml')
 const original=fs.readFileSync(config,'utf8')
 const repo='https://github.com/example/handbook'
 const next='git@github.com:example/notes.git'
 const key=path.join(dir,'fake-key')
 const syncEntry=path.join(cache['turing-sync'],'sync.mjs')
 assert.ok(fs.existsSync(syncEntry))
 const sync=(op,args={})=>JSON.parse(execFileSync(process.execPath,[syncEntry,op],{input:JSON.stringify(args)}))
 assert.equal((await status()).configured,false)
 assert.equal((await post('knowledge',{action:'probe',revision:'',confirm:true},false)).error,'STALE')
 assert.equal((await post('knowledge',{action:'probe',revision:''},false)).error,'INPUT')
 for(const invalid of ['https://credential@github.com/a/b','https://gitlab.com/a/b','https://github.com/example/notes?secret=1','file:///tmp/data','https://github.com/example/notes#token','git@github.com:example/notes/tags']){
  assert.deepEqual(await preview(invalid,'','default',{},false),{error:'KNOWLEDGE_URL'})
 }
 assert.deepEqual(await preview('git@github.com:CaptainRex0428/RestArtToolSet.git','','default',{},false),{error:'KNOWLEDGE_MARKET'})
 assert.deepEqual(await preview(repo,'','file',{keyPath:key},false),{error:'KNOWLEDGE_KEY'})
 assert.deepEqual(await preview(next,'','file',{keyPath:'relative/file'},false),{error:'KNOWLEDGE_KEY'})
 assert.deepEqual(await preview(repo,'','default',{secret:'dummy'},false),{error:'INPUT'})
 const first=await preview(repo)
 assert.equal(first.view.url,repo+'.git')
 await post('knowledge',{action:'cancel',ticket:first.ticket})
 assert.deepEqual(await accept(first,false),{error:'STALE'})
 const expiring=await preview(repo)
 advance(120001)
 assert.deepEqual(await accept(expiring,false),{error:'STALE'})
 assert.equal(fs.existsSync(file),false)
 const ready=await preview(repo)
 assert.deepEqual(await accept(ready),{saved:true})
 assert.deepEqual(await accept(ready,false),{error:'STALE'})
 const active=await status()
 assert.equal(active.url,repo+'.git')
 assert.equal(active.revision,sync('git_profile').profile)
 assert.equal(active.onlineUrl,'')
 assert.equal((await post('knowledge',{action:'page',ticket:active.localTicket})).status,'missing')
 assert.equal((await post('knowledge',{action:'online',revision:active.revision},false)).error,'KNOWLEDGE_URL')
 assert.equal((await post('knowledge',{action:'browse',revision:active.revision})).status,'missing')
 for(const action of ['browse','online']){
  assert.equal((await post('knowledge',{action,revision:active.revision,url:repo},false)).error,'INPUT')
  assert.equal((await post('knowledge',{action,revision:'other'},false)).error,'STALE')
 }
 assert.equal((await post('knowledge',{action:'probe',revision:'other',confirm:true},false)).error,'STALE')
 fs.writeFileSync(key,'NOT_A_KEY')
 const pending=await preview(next,active.revision,'file',{keyPath:key})
 assert.doesNotMatch(JSON.stringify(pending),/fake-key|NOT_A_KEY|keyPath/)
 sync('git_configure',{url:'https://github.com/example/Example.github.io',confirm:true})
 assert.deepEqual(await accept(pending,false),{error:'STALE'})
 const expected=await status()
 assert.notEqual(expected.revision,active.revision)
 assert.equal((await post('knowledge',{action:'online',revision:expected.revision})).onlineUrl,'https://example.github.io/hub/')
 await accept(await preview(next,expected.revision,'file',{keyPath:key}))
 const ssh=await status()
 assert.equal(ssh.hasKey,true)
 assert.doesNotMatch(JSON.stringify(ssh),/fake-key|NOT_A_KEY|keyPath|mirror/)
 await accept(await preview('git@github.com:example/studio',ssh.revision,'keep'))
 assert.equal(sync('git_profile').keyPath,key)
 assert.equal(fs.readFileSync(config,'utf8'),original)
 assert.deepEqual(fs.readdirSync(path.dirname(file)),['hub-profile.json'])
})

test('knowledge settings block missing, managed and pre-0.5.4 Sync before asking for a target',async t=>{
 isolate(t,false)
 const {post}=await fixture(t,{page:'knowledge'})
 assert.deepEqual(await post('knowledge',{action:'status'}),{blocked:'SYNC'})
 for(const [tool,blocked] of [[undefined,'SYNC'],[{version:'0.5.3'},'UPGRADE'],[{version:'0.5.4',managed:true},'MANAGED']]){
  const manager=knowledgeManager(()=>tool,()=>assert.fail('blocked Sync must never be called'))
  assert.deepEqual(await manager.status(),{blocked})
  await assert.rejects(manager.probe(''),/STALE/)
  await assert.rejects(manager.preview({url:'https://github.com/example/notes',auth:'default',revision:''}),/STALE/)
 }
})

test('explicit read-only connectivity check pins a saved profile and hides raw results',async()=>{
 const revision='github-'+'1'.repeat(64)
 const calls=[]
 let failed=false
 const manager=knowledgeManager(()=>({version:'0.11.2'}),async(op,args)=>{
  calls.push(op)
  if(op==='git_profile')return {configured:true,profile:revision,keyPath:'',url:'https://github.com/example/notes.git',branch:'HEAD'}
  assert.equal(op,'git_probe')
  assert.deepEqual(args,{expectedProfile:revision,connectionOnly:true})
  if(failed)throw Error('RAW_PRIVATE_ERROR')
  return {profile:revision,empty:false,indexStatus:'unchecked',branches:1,branchNames:['master'],defaultBranch:'master',branch:'master',internal:'RAW_DATA'}
 })
 await manager.status()
 assert.deepEqual(calls,['git_profile'])
 assert.deepEqual(await manager.probe(revision),{empty:false,indexStatus:'unchecked',branches:1,branchNames:['master'],defaultBranch:'master',branch:'master'})
 assert.deepEqual(calls,['git_profile','git_profile','git_probe','git_profile'])
 failed=true
 await assert.rejects(manager.probe(revision),{message:'KNOWLEDGE_TEST'})
})

test('local views restrict ownership to exact market, containment and direct package assignments',()=>{
 const nodes=[
  {id:'ours',kind:'plugin',market:agent,label:'turing-keeper'},
  {id:'other',kind:'plugin',market:'other',label:'turing-keeper'},
  {id:'alias',kind:'plugin',source:agent,label:'turing-keeper'},
  {id:'a',kind:'hook',label:'UserPromptSubmit'},{id:'b',kind:'hook',label:'UserPromptSubmit'},
  ...['p','q','r','s','t','u'].map(id=>({kind:'project',label:'Demo',id}))
 ]
 const edges=[
  {from:'ours',to:'a',label:'包含组件'},{from:'other',to:'b',label:'包含组件'},
  {from:'p',to:'ours',label:'整包分配'},{from:'q',to:'ours',label:'单项分配'},
  {from:'p',to:'other',label:'整包分配'},{from:'r',to:'other',label:'整包分配'},
  {from:'p',to:'b',label:'登记引用'},{from:'s',to:'ours',label:'版本要求'},
  {from:'t',to:'alias',label:'单项分配'},{from:'u',to:'ours',label:'排除操作'}
 ]
 const data={nodes,edges,focus:'r',index:'r',indexNote:'local only'}
 const before=JSON.stringify(data)
 const own=scoped(data,true)
 assert.deepEqual(own.nodes.map(n=>n.id),['ours','a','p','q'])
 assert.deepEqual(own.edges,[edges[0],edges[2],edges[3]])
 for(const [id,direct,weight] of [['p',3,4],['q',1,2]]){
  const project=own.nodes.find(n=>n.id===id)
  assert.equal(project.directCount,direct)
  assert.equal(project.weight,weight)
  assert.equal(project.indexable,false)
  assert.equal(view(own).points.find(n=>n.id===id).directCount,direct)
 }
 const next=scoped({...data,edges:edges.slice(0,4)},true)
 assert.equal(stats(next).get('p').directCount,1)
 assert.equal(stats(next).get('p').weight,2)
 assert.doesNotMatch(JSON.stringify(own),/local only|other/)
 const global=scoped(data,false)
 assert.equal(global.nodes.filter(n=>n.kind==='project').length,6)
 assert.equal(global.edges.length,edges.length)
 assert.equal(global.index,'')
 assert.equal(JSON.stringify(data),before)
 assert.equal(scoped({nodes:nodes.slice(1),edges},true).nodes.length,0)
})

test('the graph is Manager home and its settings dropdown keeps the eight configuration pages in order',()=>{
 const html=fs.readFileSync(path.join(pkg('turing-manager'),'index.html'),'utf8')
 const tabs=html.match(/<nav id="tabs"[\s\S]+?<\/nav>/)[0]
 assert.deepEqual([...tabs.matchAll(/data-page="([^"]+)"/g)].map(m=>m[1]),
  ['projects','matrix','roots','knowledge','assets','plugins','settings','launch'])
 assert.match(html,/本地可视化/)
 const localPage=fs.readFileSync(path.join(pkg('turing-manager'),'workbench.js'),'utf8')
 assert.ok(localPage.includes("<h1>'+tabs[mode]+'星图</h1>"))
 assert.ok(localPage.includes("const tabs={projects:'项目',plugins:'插件',knowledge:'知识'}"))
 assert.ok(localPage.includes("let mode='projects'"))
 const commands=fs.readFileSync(path.join(pkg('turing-manager'),'skills/turing-manager/SKILL.md'),'utf8')
 for(const phrase of ['打开项目星图','打开本地可视化','打开 3D 关联网络','打开离线工作台']){
  assert.ok(commands.split('\n').some(line=>line.includes(phrase)&&line.includes('→ page "graph"')))
 }
 assert.match(commands,/list_projects/)
 assert.match(fs.readFileSync(path.join(pkg('turing-manager'),'manager.mjs'),'utf8'),/自动读取本机 Codex 项目注册表/)
 assert.match(html,/id="settingsToggle" aria-expanded="false" aria-controls="tabs"/)
 assert.match(tabs,/ hidden>/)
 assert.doesNotMatch(tabs,/离线工作台/)
})

test('sidebar-only projects remain independent with 24 cached plugins and 49 containment links',async t=>{
 const {codex,home}=isolate(t,false)
 function write(file,content=''){
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,content)
 }
 const counts=[20,7,3,2,2,2,...Array(13).fill(1),...Array(5).fill(0)]
 let skills=0
 for(const [i,count] of counts.entries()){
  const name='example-'+i
  const dir=path.join(codex,'plugins/cache',i<4?agent:'demo',name,'1.0.0')
  write(path.join(dir,'.codex-plugin/plugin.json'),JSON.stringify({name,version:'1.0.0'}))
  for(let j=0;j<count;j++){
   if(i===1&&j<3){
    if(!j)write(path.join(dir,'hooks/hooks.json'),JSON.stringify({hooks:{Start:[{}],Prompt:[{}],Stop:[{}]}}))
   }else if(i>=1&&i<=8&&j===count-1){
    write(path.join(dir,'.mcp.json'),JSON.stringify({mcpServers:{local:{}}}))
   }else write(path.join(dir,'skills','skill-'+(++skills),'SKILL.md'))
  }
 }
 while(skills<70)write(path.join(home,'.agents','skills','skill-'+(++skills),'SKILL.md'))
 const sidebar={source:'codex',projects:['Alpha','Beta'].map(label=>({label,projectId:randomUUID(),rootPaths:[]}))}
 const data=await localView({sidebar,verified:[]})
 assert.equal(data.nodes.length,107)
 assert.equal(data.edges.length,49)
 assert.ok(data.edges.every(e=>e.label==='包含组件'))
 assert.equal(data.nodes.filter(n=>n.kind==='plugin').length,24)
 const graph=view(data)
 layout(graph)
 const projects=graph.points.filter(n=>n.kind==='project')
 assert.equal(projects.length,2)
 for(const p of projects){
  assert.match(p.id,/^[0-9a-f]{24}$/)
  assert.equal(p.system.root,p)
  assert.equal(p.system.profile.tier,0)
  assert.ok(p.system.r>0)
  assert.equal(p.system.directCount,0)
  assert.equal(p.system.weight,0)
  assert.equal(p.links.length,0)
 }
 assert.equal(scoped(data,true).nodes.filter(n=>n.kind==='project').length,0)
})

test('Distill lineage is opt-in for one authorized directory and keeps only bounded metadata',async t=>{
 const {dir}=isolate(t,false)
 const p={projectId:'alpha',name:'Alpha',roots:[dir,path.join(dir,'other')],linked:true,grants:['distill','packs'],packages:['turing-distill','web','garment'],items:['exclude:turing-image','exclude:turing-unreal']}
 const q={...p,name:'Beta',projectId:'beta',grants:[]}
 const verified=[{id:'turing-distill',status:'ready',version:'0.1.0'},
  {id:'turing-development',status:'ready',features:{status:'pending',active:[],pending:['turing-web']}},
  {id:'turing-three-d',status:'ready',version:'0.1.0',features:{status:'active',active:['turing-garment','turing-unreal'],pending:[]}}]
 let reads=0,revision=1,calls=0,changed=false
 const sync=async op=>{
  if(op==='private_status')return {projects:[p,q],revision:changed?++revision:revision}
  throw Error('ACCESS')
 }
 const distill=async(op,input)=>{
  calls++;assert.equal(op,'status');assert.equal(input.projectId,p.projectId)
  assert.equal(input.root,p.roots[reads])
  return {projectId:'alpha',nodes:[
   {id:'cap',kind:'skill',label:'Review',detail:'Demo',head:true,body:'PRIVATE_BODY'},
   {id:'method',kind:'data',label:'Graph',detail:'/private/dir'},
   {id:'bad',kind:'unknown',label:'PRIVATE_LABEL'}
  ],edges:[{from:'cap',to:'method',label:'提炼方法'},{from:'cap',to:'method',label:'PRIVATE_EDGE'}]}
 }
 const show=(lineage,rootIndex=0)=>localView({verified,sync,distill,lineage,rootIndex})
 const initial=await show()
 assert.equal(calls,0)
 const alpha=initial.nodes.find(n=>n.label==='Alpha'),beta=initial.nodes.find(n=>n.label==='Beta')
 assert.equal(alpha.sourceRoots,2)
 assert.equal(beta.sourceRoots,0)
 assert(!initial.nodes.some(n=>n.kind==='skill'&&['turing-web','turing-image'].includes(n.label)))
 assert(initial.nodes.some(n=>n.kind==='skill'&&n.label==='turing-garment'))
 assert(!initial.nodes.some(n=>n.kind==='plugin'&&n.label==='turing-development'))
 assert(initial.edges.some(e=>e.label==='排除技能'))
 await show(beta.id);await show(alpha.id,2)
 assert.equal(calls,0)
 const first=await show(alpha.id)
 assert.equal(first.lineage,alpha.id)
 assert.equal(first.edges.filter(e=>e.label==='项目能力').length,1)
 assert(first.edges.some(e=>e.label==='提炼方法'))
 assert.doesNotMatch(JSON.stringify(first),/PRIVATE_|private\/dir/)
 assert.equal(scoped(first,true).nodes.some(n=>n.sourceProject),false)
 reads=1
 const second=await show(alpha.id,1)
 const skillId=d=>d.nodes.find(x=>x.label==='Review').id
 assert.notEqual(skillId(first),skillId(second))
 changed=true
 assert.equal((await show(alpha.id,1)).lineage,'')
 assert.equal(calls,3)
 changed=false
 p.items.push('exclude:distill_status')
 assert.equal((await show(alpha.id)).lineage,'')
 assert.equal(calls,3)
})

test('Manager resolves assigned overlays and saves selected local proposals with single-use approvals',async t=>{
 const {workspaceManager}=await import('../plugins/turing-manager/workspace.mjs')
 const {dir}=isolate(t,false),projectId='alpha',pluginId='turing-development'
 const p={projectId,linked:true,grants:['contribution','sync','packs'],items:['skill:turing-web'],packages:['turing-sync'],roots:[dir,path.join(dir,'b')]}
 const state={revision:12,projects:[p]}
 let now=1000,count=0
 const ids=['a'.repeat(64)]
 const cli=async(_,[,op],input)=>{
  if(op==='private_status')return JSON.stringify(state)
  if(op==='pack_resolve'){
   assert.deepEqual(input,{projectId,pluginId,root:p.roots[1]})
   return JSON.stringify({projectId,pluginId,skills:[{skillId:'turing-web'}]})
  }
  if(op==='contribution_preview'){
   assert.equal(input.allRoots,undefined)
   return JSON.stringify({projectId,destination:'project',localOnly:true,items:ids.map(id=>({id})),status:'review',previewId:'opaque',expiresAt:now+400000})
  }
  assert.equal(op,'contribution_apply')
  assert.deepEqual(input,{projectId,ids,destination:'project',previewId:'opaque',expiresAt:now+400000,confirm:true})
  count++
  return JSON.stringify({status:'saved'})
 }
 const {run}=workspaceManager({runtime:()=>({version:'0.6.0',file:'sync.mjs'}),cli,now:()=>now})
 const resolve={op:'resolvePack',projectId,revision:12,index:1,pluginId}
 assert.equal((await run(resolve)).skills[0].skillId,'turing-web')
 await assert.rejects(run({...resolve,root:dir}),/INPUT/)
 await assert.rejects(run({...resolve,pluginId:'turing-three-d'}),/ACCESS/)
 const input={op:'contribution',projectId,revision:12,destination:'project',allRoots:true}
 await assert.rejects(run({...input,allRoots:false}),/ACCESS/)
 assert.equal((await run(input)).ticket,undefined)
 const prepare=async()=>({op:'contributionApply',ticket:(await run({...input,ids})).ticket,confirm:true})
 const once=await prepare()
 await assert.rejects(run({...once,op:'apply'}),/STALE/)
 assert.equal((await run(once)).status,'saved')
 await assert.rejects(run(once),/STALE/)
 const stale=await prepare()
 now+=300001
 await assert.rejects(run(stale),/STALE/)
 const revoked=await prepare()
 p.grants=[]
 await assert.rejects(run(revoked),/ACCESS/)
 await assert.rejects(run(resolve),/ACCESS/)
 assert.equal(count,1)
})

function managedPackageFixture(t){
 const base=isolate(t)
 const {dir,home,codex,cache}=base
 const create=key=>{const d=path.join(dir,key);fs.mkdirSync(d);return d}
 Object.assign(process.env,{DEV_ROOT:create('development'),TOOLS_ROOT:create('tools')})
 const projectId='gallery',pluginId='turing-three-d',project=create('sample'),extra=create('extra')
 const sideId=randomUUID()
 fs.appendFileSync(path.join(codex,'config.toml'),"\n[projects.'"+project+"']\ntrust_level = \"trusted\"\n")
 const call=(plugin,op,data)=>{
  const file=path.join(cache['turing-'+plugin],plugin+'.mjs')
  const input=JSON.stringify(data)
  try{return JSON.parse(execFileSync(process.execPath,[file,op],{cwd:home,input,encoding:'utf8',windowsHide:true,stdio:'pipe',timeout:40000}))}
  catch(e){
   const line=e.stderr?.trim().split(/\r?\n/).reverse().find(value=>value.trim().startsWith('{'))
   if(line)return JSON.parse(line)
   throw e
  }
 }
 const save=body=>{
  const preview=call('sync','private_preview',body)
  assert.ok(preview.previewId,preview.error)
  const result=call('sync','private_apply',{...body,previewId:preview.previewId,confirm:true})
  assert.ok(!result.error,result.error)
  return result
 }
 const packages=['turing-sync','turing-mcp','turing-distill','turing-catalog',pluginId]
 const grants=['sync','mcp','distill','catalog','packs','install']
 save({action:'link',projectId,sidebarId:sideId,name:'Gallery',roots:[project,extra],packages,items:['exclude:three-d-model-review']})
 const state=save({action:'authorize',projectId,grants})
 const scope={projectId,root:project}
 return {...base,projectId,pluginId,project,extra,scope,sideId,state,call,save,grants,packages}
}
test('Career installs without tools while pending directions stay out of the project graph',async t=>{
 const {projectId,scope,save,call,grants,codex}=managedPackageFixture(t)
 const pluginId='turing-career'
 const assigned=save({action:'assign',projectId,packages:['turing-sync',pluginId],items:[]})
 assert.deepEqual(assigned.projects[0].grants,[])
 const state=save({action:'authorize',projectId,grants:grants.filter(x=>['sync','install'].includes(x))})
 const {post}=await fixture(t,{page:'projects'})
 const {packs}=await post('summary')
 const features=packs.filter(p=>p.feature)
 assert.equal(features.length,9)
 assert.equal(features.filter(p=>p.features.status==='pending').length,0)
 assert.equal(features.flatMap(p=>p.features.pending).length,7)
 assert.equal(features.flatMap(p=>p.features.active).length,71)
 assert.deepEqual(features.find(p=>p.id==='turing-operations').features.active,["turing-operations","turing-project","turing-governance","governance-method-conflict-review","governance-method-release-audit","operations-method-exceptions","project-method-handoff"])
 assert.deepEqual(features.find(p=>p.id==='turing-development').features.active,['turing-development','turing-web','turing-ai-engineering','turing-automation','turing-engine-development','ai-engineering-method-stage-approval','development-method-repository-check','web-method-acceptance'])
 const three=features.find(p=>p.id==='turing-three-d').features
 assert.equal(three.active.length,25)
 assert.ok(!three.active.includes('turing-game-dev'))
 assert.deepEqual(features.find(p=>p.id==='turing-gamer').features.active,['turing-game-dev',...['game-programming-method-font-audit','game-programming-method-web-audio','game-release-method-web-delivery']])
 const design=features.find(p=>p.id==='turing-design')
 assert.equal(design.status,'ready')
 assert.deepEqual(design.features.active,['turing-design','turing-writing','turing-image','turing-presentation',
   'design-stanford-thinking','design-double-diamond',
   'design-method-spatial-review','image-method-cover-crops','image-method-sprite-audit','presentation-method-demo-timeline'])
 assert.deepEqual(features.find(p=>p.id==='turing-media').features.active,
   ['turing-media','turing-video','turing-audio','audio-method-game-loops','media-method-claim-review','media-method-evidence-grading','media-method-source-matrix','media-method-spoken-adaptation','video-method-transcript-evidence'])
 const career=features.find(p=>p.id===pluginId)
 assert.deepEqual(features.find(p=>p.id==='turing-sales').features.active,['turing-sales'])
 assert.deepEqual(career.features.active,[pluginId])
 assert.deepEqual(features.find(p=>p.id==='turing-education').features.active,['turing-education','turing-exam','turing-research','education-method-learning-diagnosis','education-method-outcome-planning','exam-method-question-boundaries'])
 const scopeView={projectId,index:0,revision:state.revision}
 const preview=await post('packages',{...scopeView,op:'preview',kind:'install',input:{pluginId,mode:'full'}})
 assert.equal(preview.mode,'full')
 assert.equal(preview.pluginAction,'reuse')
 assert.doesNotMatch(preview.warnings.join(' '),/待蒸馏/)
 assert.deepEqual(preview.tools,[])
 assert.equal((await post('packages',{op:'confirm',ticket:preview.ticket,confirm:true})).status,'unchanged')
 assert.deepEqual(call('sync','private_status',{}).projects[0].grants,state.projects[0].grants)
 const graph=await post('local',{})
 const slots=features.flatMap(p=>p.features.pending)
 assert(!graph.nodes.some(n=>n.kind==='skill'&&slots.includes(n.label)))
 assert.equal((await post('workspace',{op:'resolvePack',...scopeView,pluginId},false)).error,'ACCESS')
 const file=path.join(codex,'config.toml')
 fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('[plugins."turing-career@restart-toolset"]\nenabled = true',''))
 const missing=(await post('summary')).packs.find(p=>p.id===pluginId)
 assert.equal(missing.status,'missing')
 assert.deepEqual(missing.features,career.features)
 const plan=call('manager','install_preview',{...scope,pluginId,mode:'standard'})
 assert.equal(plan.pluginAction,'install')
 assert.equal(plan.mode,'standard')
 assert.deepEqual(plan.tools,[])
})

function recordSample({scope,call,project}){
 fs.writeFileSync(path.join(project,'notes.md'),'Method: compare before and after.\n')
 const draft={...scope,action:'candidate',id:'map-check',paths:['notes.md'],candidate:{kind:'skill',description:'检查地图筛选后是否丢失有向边',body:'对照筛选前后的节点清单，检查每条保留边的起点、终点和方向。列出缺失的边。'}}
 const plan=call('distill','preview',draft)
 assert.ok(plan.previewId,plan.error)
 const result=call('distill','apply',{...draft,previewId:plan.previewId,expiresAt:plan.expiresAt,confirm:true})
 assert.ok(!result.error,result.error)
}
test('Manager reads scoped real Distill and Sync metadata and rejects changed installation previews',async t=>{
 const f=managedPackageFixture(t)
 const {projectId,pluginId,state,call,scope,save,grants}=f
 const {post,advance,headers}=await fixture(t,{page:'projects'})
 // The synchronous CLI checks below can outlive the test server's idle socket.
 headers.connection='close'
 const {packs}=await post('summary')
 assert.equal(packs.some(p=>p.id==='turing-manager'),false)
 const three=packs.find(p=>p.id===pluginId)
 assert.equal(three.features.active.length,25)
 assert.deepEqual(three.features.pending,[])
 assert.ok(['turing-animation-rigging','turing-materials-textures'].every(id=>three.features.active.includes(id)))
 assert.deepEqual([...three.skills].sort(),[...three.features.active,...three.features.pending].sort())
 assert.equal(packs.filter(p=>p.feature).length,list.filter(p=>!['turing-manager','turing-mcp','turing-sync','turing-keeper','turing-catalog','turing-distill','turing-export'].includes(p.name)).length)
 const revision=state.revision
 const src={projectId,index:0,revision}
 const request=(data,ok)=>post('packages',data,ok)
 const lookup={...src,op:'find',kind:'sync',input:{query:'材质通道'}}
 assert((await request(lookup)).items.some(x=>x.skillId==='three-d-material-review'&&x.path.endsWith('channels.md')))
 const resolved=await post('workspace',{op:'resolvePack',...src,pluginId})
 assert.equal(resolved.status,'ready')
 assert(!resolved.items.includes('three-d-model-review'))
 recordSample(f)
 const graph=await post('local',{})
 const project=graph.nodes.find(n=>n.kind==='project'&&n.identifier===projectId)
 const own=scoped(graph,true)
 const assignmentIds=own.edges.filter(e=>e.from===project.id&&e.label==='单项分配').map(e=>e.to)
 const links=own.nodes.filter(n=>assignmentIds.includes(n.id))
 assert.deepEqual(links.map(n=>n.label).sort(),three.features.active.filter(s=>s!=='three-d-model-review').sort())
 assert(links.some(n=>n.label==='toon-sdf-normal-baker'))
 assert.equal(links.filter(n=>n.label.startsWith('turingta-')).length,13)
 assert(links.every(n=>n.kind==='skill'&&!['three-d-model-review','turing-game-dev'].includes(n.label)))
 assert(own.nodes.some(n=>n.label==='keeper-design-distill'&&n.purpose==='记录项目设计决策'))
 assert(own.nodes.some(n=>n.label==='keeper-design-context'&&n.purpose==='回顾项目设计依据'))
 assert(own.nodes.some(n=>n.label==='turing-distill'&&n.purpose==='提炼可复用能力'))
 assert.equal(project.sourceRoots,2)
 const lineage=await post('local',{lineage:project.id,rootIndex:0})
 assert(lineage.edges.some(e=>e.from===project.id&&e.label==='项目能力'))
 assert.doesNotMatch(JSON.stringify(lineage),/Method: compare|对照筛选前后/)
 const preview={op:'preview',kind:'install',...src,input:{pluginId,mode:'light'}}
 const confirm=ticket=>({op:'confirm',ticket,confirm:true})
 await request({...preview,input:{...preview.input,root:f.extra}},false)
 await request({...preview,index:2},false)
 const standard=await request({...preview,input:{pluginId,mode:'standard'}})
 assert.equal(standard.tools.find(t=>t.id==='f3d').required,true)
 const temp=await request(preview)
 assert.equal(temp.pluginAction,'reuse')
 assert.equal(temp.canApply,true)
 assert.equal(temp.previewId,undefined)
 assert(temp.tools.every(t=>t.action==='skip'))
 await request({op:'cancel',ticket:temp.ticket})
 assert.equal((await request(confirm(temp.ticket),false)).error,'STALE')
 const empty=await request(preview)
 assert.equal((await request(confirm(empty.ticket))).status,'unchanged')
 await request(confirm(empty.ticket),false)
 const stale=await request(preview)
 advance(300001)
 await request(confirm(stale.ticket),false)
 const blocked=await request({...preview,input:{pluginId,action:'detach'}})
 assert.equal(blocked.canApply,false)
 assert.equal(blocked.ticket,undefined)
 const input={...scope,pluginId,mode:'light'}
 const cli=call('manager','install_preview',input)
 assert.equal(cli.canApply,true)
 const payload={...input,previewId:cli.previewId,expiresAt:cli.expiresAt,confirm:true}
 const rpc=body=>call('manager','mcp',{jsonrpc:'2.0',method:'tools/call',id:1,params:{name:'manager_install_apply',arguments:body}}).result
 assert.equal(rpc({...payload,confirm:false}).isError,true)
 assert.equal(JSON.parse(rpc(payload).content[0].text).status,'unchanged')
 assert.equal(call('manager','install_preview',{...input,pluginId:'web'}).error,'INPUT')
 assert.equal(call('manager','install_preview',{...input,url:'not allowed'}).error,'INPUT')
 const token=await request(preview)
 save({action:'authorize',projectId,grants:grants.filter(g=>!['install','distill','catalog'].includes(g))})
 assert.equal((await request(confirm(token.ticket),false)).error,'STALE')
 assert.equal(call('manager','install_preview',input).error,'PROJECT_NOT_AUTHORIZED')
 assert.equal((await post('local',{lineage:project.id})).lineage,'')
 assert.deepEqual(fs.readdirSync(process.env.TOOLS_ROOT),[])
})

test('All shows none, partial and full without turning a partial legacy assignment into a whole pack',()=>{
 const source=fs.readFileSync(path.join(pkg('turing-manager'),'workspace.js'),'utf8')
 const logic=source.slice(source.indexOf(' function updateGroup('),source.indexOf(' function assignment('))
 const update=runInNewContext(logic+'\nupdateGroup')
 const members=[{checked:false},{checked:true},{checked:false}]
 const all={},count={}
 const group={dataset:{whole:'false'},querySelector:q=>q==='[data-count]'?count:all,querySelectorAll:()=>members}
 update(group)
 assert.equal(all.indeterminate,true)
 assert.equal(count.textContent,'1/3')
 assert.equal(group.dataset.whole,'false')
 for(const target of [true,false,true]){
  all.checked=target
  update(group,all)
  assert(members.every(x=>x.checked===target))
  assert.equal(group.dataset.whole,String(target))
  assert.equal(all.indeterminate,false)
 }
 members[0].checked=false
 update(group,members[0])
 assert.equal(count.textContent,'2/3')
 assert.equal(all.indeterminate,true)
 assert.equal(group.dataset.whole,'true')
})

test('plugin temporary folder stays local, rejects projects and rechecks every open, reset and save',async t=>{
 const {home,dir}=isolate(t)
 const root=path.join(dir,'project'),custom=path.join(dir,'插件 临时 [A]'),next=path.join(dir,'next')
 for(const d of [root,custom,path.join(root,'.git')])fs.mkdirSync(d)
 const temp=process.env.TEMP,tmp=process.env.TMP,bindings=path.join(home,'.turing','bindings.json')
 const {post,openedFolders,advance}=await fixture(t,{page:'roots'})
 const status=()=>post('temp',{action:'status'})
 const preview=(value,ok=true)=>post('temp',{action:'preview',path:value},ok)
 const apply=(ticket,ok=true)=>post('temp',{action:'apply',ticket,confirm:true},ok)
 const initial=await status()
 assert.equal(initial.TURING_TEMP_ROOT.source,'default')
 assert.equal(initial.openTicket,null)
 assert.equal((await preview(path.join(root,'temp'),false)).error,'TEMP_UNSAFE')
 assert.equal((await preview(path.join(dir,'OneDrive'),false)).error,'TEMP_UNSAFE')
 assert.equal((await preview('../other',false)).error,'TEMP_INPUT')
 const future=await preview(next)
 assert.equal(future.after.exists,false)
 assert(!fs.existsSync(next))
 await post('temp',{action:'discard',ticket:future.ticket})
 assert.equal((await apply(future.ticket,false)).error,'TEMP_STALE')
 assert.equal(fs.existsSync(bindings),false)
 const expired=await preview(custom)
 advance(300001)
 assert.equal((await apply(expired.ticket,false)).error,'TEMP_STALE')
 const proposal=await preview(custom)
 assert.equal(proposal.previewId,undefined)
 assert.equal(proposal.after.TURING_TEMP_ROOT.effective,custom)
 await post('temp',{action:'apply',ticket:proposal.ticket,confirm:true,path:next},false)
 assert.equal((await apply(proposal.ticket)).result,'saved')
 await apply(proposal.ticket,false)
 const other=await fixture(t,{page:'roots'})
 const opened=await other.post('temp',{action:'status'})
 assert.equal(opened.TURING_TEMP_ROOT.source,'file')
 assert.equal(opened.TURING_TEMP_ROOT.effective,custom)
 await post('temp',{action:'open',ticket:opened.openTicket},false)
 const active=await status()
 await post('temp',{action:'open',ticket:active.openTicket,path:root},false)
 await post('temp',{action:'open',ticket:active.openTicket})
 assert.deepEqual(openedFolders,[custom])
 fs.mkdirSync(path.join(custom,'.git'))
 await post('temp',{action:'open',ticket:active.openTicket},false)
 assert.equal((await status()).valid,false)
 const reset=await preview(null)
 assert.equal(reset.after.TURING_TEMP_ROOT.source,'default')
 await apply(reset.ticket)
 assert.equal((await status()).TURING_TEMP_ROOT.effective,initial.TURING_TEMP_ROOT.effective)
 assert(!Object.hasOwn(JSON.parse(fs.readFileSync(bindings,'utf8')),'TURING_TEMP_ROOT'))
 assert.equal(process.env.TEMP,temp)
 assert.equal(process.env.TMP,tmp)
 assert.equal(fs.existsSync(path.join(custom,'.git')),true)
})

test('usage opt-in is reviewed, local and revocable; static links never count as observations',async t=>{
 const {projectId,project,extra,cache,save}=managedPackageFixture(t)
 const {post}=await fixture(t,{page:'graph'})
 const preview=enabled=>post('preview',{type:'usage',args:{projectId,enabled}})
 const confirm=({ticket},ok=true)=>post('confirm',{ticket,confirm:true},ok)
 const graph=days=>post('local',{days,marketOnly:false})
 const events=g=>g.edges.filter(e=>e.records)
 const file=path.join(process.env.TURING_SYNC_HOME,'private','usage-optin.json')
 const first=await preview(true)
 assert.equal(fs.existsSync(file),false)
 assert.equal(first.view.roots.length,2)
 await confirm(first)
 await confirm(first,false)
 assert(!fs.readFileSync(file,'utf8').includes(project))
 const skill='.agents/skills/paint/SKILL.md'
 for(const dir of [project,extra]){
  fs.mkdirSync(path.dirname(path.join(dir,skill)),{recursive:true})
  fs.writeFileSync(path.join(dir,skill),'NEVER_EXPORT')
 }
 const before=await graph(7)
 assert.equal(events(before).length,0)
 assert(before.edges.some(e=>e.label==='授权可用'))
 const event={hook_event_name:'PostToolUse',cwd:project,tool_use_id:'a',turn_id:'b',
  tool_name:'Read',tool_input:{file_path:path.join(project,skill)},tool_response:{exit_code:0}}
 const observerEntry=path.join(cache['turing-mcp'],'observe.mjs')
 assert.ok(fs.statSync(observerEntry).isFile())
 const observe=(payload=event)=>execFileSync(process.execPath,[observerEntry],
  {input:JSON.stringify(payload),stdio:'pipe',cwd:project})
 observe();observe()
 const after=await graph(30)
 const rows=events(after)
 assert.equal(rows.length,1)
 assert.equal(rows[0].label,'读取入口')
 assert.equal(rows[0].records[0].count,1)
 assert.equal(rows[0].records[0].directory,'目录 1')
 assert.equal(after.nodes.filter(n=>n.label==='paint').length,2)
 assert(!JSON.stringify(after).includes(project))
 assert.doesNotMatch(JSON.stringify(after),/NEVER_EXPORT/)
 // A user-default off switch must not shadow a valid project override.
 const cfg=path.join(process.env.CODEX_HOME,'config.toml')
 const flags=['turing-sync','turing-mcp','turing-three-d'].map(id=>'[plugins."'+id+'@restart-toolset"]\nenabled = true')
 const raw=fs.readFileSync(cfg,'utf8')
 fs.writeFileSync(cfg,flags.reduce((s,f)=>s.replace(f,f.replace('true','false')),raw))
 fs.mkdirSync(path.join(project,'.codex'),{recursive:true})
 fs.writeFileSync(path.join(project,'.codex/config.toml'),flags.join('\n'))
 const another={...event,tool_use_id:'b',tool_input:{file_path:path.join(cache['turing-three-d'],'skills/three-d-export-check/SKILL.md')}}
 observe(another)
 const overridden=await graph(90)
 assert.equal(overridden.sync,false)
 assert.equal(overridden.nodes.find(n=>n.identifier===projectId).observer,'ready')
 assert.equal(events(overridden).length,2)
 assert(events(overridden).some(e=>overridden.nodes.find(n=>n.id===e.to).label==='three-d-export-check'))
 fs.writeFileSync(cfg,raw)
 await post('local',{days:1},false)
 await confirm(await preview(false))
 assert.equal(events(await graph(90)).length,0)
 const stale=await preview(true)
 save({action:'authorize',projectId,grants:['sync']})
 await confirm(stale,false)
 await post('preview',{type:'usage',args:{projectId,enabled:true}},false)
 assert.equal(events(await graph(0)).length,0)
})

test('every Manager hook shown as required must be enabled and trusted',async()=>{
 const app=fs.readFileSync(path.join(pkg('turing-manager'),'app.js'),'utf8')
 const names=Object.keys(JSON.parse(fs.readFileSync(path.join(pkg('turing-manager'),'hooks/hooks.json'))).hooks)
 assert.equal(names.length,6)
 assert.ok(names.every(name=>app.includes("'"+name+"'")))
 const hooks=names.map(name=>({pluginId:'turing-manager@restart-toolset',eventName:name[0].toLowerCase()+name.slice(1),
  source:'plugin',handlerType:'command',enabled:true,trustStatus:'trusted',matcher:name==='PostToolUse'?'^(Bash|mcp__codex_app__list_projects|mcp__turing_manager__manager_(open|status))$':null}))
 const check=list=>trustedHooks(async()=>({data:[{errors:[],hooks:list}]}))
 await check(hooks)
 for(const row of hooks){
  await assert.rejects(check(hooks.filter(x=>x!==row)))
  await assert.rejects(check(hooks.map(x=>x===row?{...x,enabled:false}:x)))
  await assert.rejects(check(hooks.map(x=>x===row?{...x,trustStatus:'untrusted'}:x)))
 }
})

test('launch notices distinguish the default control channel from an independent writer',()=>{
 const app=fs.readFileSync(path.join(pkg('turing-manager'),'app.js'),'utf8')
 const note=runInNewContext(app.slice(app.indexOf('function launchHostNote('),app.indexOf('async function launchSettings('))+';launchHostNote')
 assert.match(note('independent'),/仍占用会话写入权.*保留会话/)
 assert.match(note('local'),/已连接 Codex 默认本机控制通道/)
 assert.match(note('unknown'),/未能确认本机控制通道/)
 assert.equal(note('untrusted'),note('unknown'))
})

test('launch preferences are local, revision-bound and require separate irreversible consent',async t=>{
 const {home,codex}=isolate(t,false)
 const a=await fixture(t),b=await fixture(t)
 const file=path.join(home,'.turing/toolset/manager/launch.json')
 const preview=async (client,mode)=>client.post('preview',{type:'launch',args:{mode,revision:(await client.post('launch')).revision}})
 const confirm=(client,{ticket},consent=false,ok=true)=>client.post('confirm',{ticket,confirm:true,...consent?{confirmDelete:true}:{}},ok)
 assert.deepEqual(readLaunchSettings(),{mode:'archive',revision:'default',valid:true})
 assert.deepEqual(await a.post('launch'),{...readLaunchSettings(),archive:false,delete:false,reason:'missingCli',host:'unknown'})
 const first=await preview(a,'delete')
 assert.equal(fs.existsSync(file),false)
 await confirm(a,first,false,false)
 await confirm(a,first,true,false)
 const stale=await preview(b,'delete')
 const preferred=await preview(a,'keep')
 await confirm(a,preferred)
 await confirm(b,stale,true,false)
 assert.equal((await b.post('launch')).mode,'keep')
 const pending=await preview(a,'delete')
 a.advance(120001)
 await confirm(a,pending,true,false)
 const next=await preview(a,'delete')
 await confirm(a,next,true)
 assert.equal(readLaunchSettings().mode,'delete')
 await confirm(a,next,true,false)
 const rev=readLaunchSettings().revision
 await confirm(b,await preview(b,'archive'))
 assert.notEqual(readLaunchSettings().revision,rev)
 assert.equal(readLaunchSettings().mode,'archive')
 assert.equal(fs.existsSync(codex),false)
 fs.writeFileSync(file,'{"mode":"delete"}')
 assert.deepEqual(readLaunchSettings(),{mode:'keep',revision:'invalid',valid:false})
 await a.post('preview',{type:'launch',args:{mode:'delete',revision:'invalid'}},false)
 assert.equal(fs.readFileSync(file,'utf8'),'{"mode":"delete"}')
})

test('launch receipt requires an authenticated graph document, successful first render and one ready signal',async t=>{
 isolate(t,false)
 let signal
 const receipts=[],ready=(r,ctx)=>{signal=ctx.signal;receipts.push(r)},receipt={token:randomUUID()}
 const a=await fixture(t,{page:'graph'},offlineUpdates,ready,receipt)
 await a.post('pageReady',{},false)
 await a.post('summary')
 await a.post('local',{})
 await a.post('pageReady',{},false)
 assert.equal((await fetch(a.url,{headers:a.headers})).status,200)
 await a.post('summary')
 await a.post('pageReady',{},false)
 await a.post('local',{})
 await a.post('pageReady',{receipt},false)
 assert.equal(receipts.length,0)
 await a.post('pageReady',{})
 assert.deepEqual(receipts,[receipt])
 assert.equal(signal.aborted,false)
 await a.post('pageReady',{},false)
 a.d.close()
 assert.equal(signal.aborted,true)
 const b=await fixture(t,{page:'plugins'},offlineUpdates,ready,receipt)
 await fetch(b.url,{headers:b.headers})
 await b.post('summary')
 await b.post('local',{})
 await b.post('pageReady',{})
 assert.equal(receipts.length,1)
 const expired=await fixture(t,{page:'graph'},offlineUpdates,ready,receipt)
 expired.advance(120001)
 assert.equal((await fetch(expired.url,{headers:expired.headers})).status,403)
})

test('independent dashboard survives MCP release, closes explicitly and stops on expiry',async t=>{
 const {dir}=isolate(t,false)
 const worker=path.join(dir,'worker.mjs')
 const ipc=pathToFileURL(path.join(pkg('turing-manager'),'panel-process.mjs')).href
 const pathFile=path.join(dir,'panel-url'),clock=path.join(dir,'clock')
 fs.writeFileSync(clock,'0')
 fs.writeFileSync(worker,[
  "import fs from 'node:fs'",
  'import {runPanelWorker} from '+JSON.stringify(ipc),
  offlineUpdates.toString(),
  'runPanelWorker({pruneEvery:50,now:()=>Number(fs.readFileSync('+JSON.stringify(clock)+',"utf8")),updaterFactory:offlineUpdates,openBrowser:url=>{fs.writeFileSync('+JSON.stringify(pathFile)+',url);return true}})'
 ].join('\n'))
 const service=independentPanel(worker)
 const open=async ()=>{
  const result=await service.open({page:'plugins'})
  assert.equal(result.opened,true)
  assert.doesNotMatch(JSON.stringify(result),/127\.0\.0\.1|launchToken/)
  const entry=fs.readFileSync(pathFile,'utf8')
  const res=await fetch(entry,{redirect:'manual'})
  return {url:new URL(res.headers.get('location'),entry),headers:{cookie:res.headers.get('set-cookie').split(';')[0]}}
 }
 try{
  const a=await open()
  assert.deepEqual(await service.status(),{running:true,sessions:1})
  assert.deepEqual(await service.close(),{running:false})
  await assert.rejects(fetch(a.url,{headers:a.headers}))
  // Run the real MCP stdin loop in a separate process. EOF must leave its
  // detached worker serving the one-use page after the MCP process has exited.
  const mcpFile=pathToFileURL(path.join(pkg('turing-manager'),'manager.mjs')).href
  const driver=[
   'import {mcp} from '+JSON.stringify(mcpFile),
   'import {independentPanel} from '+JSON.stringify(ipc),
   'await mcp(independentPanel('+JSON.stringify(worker)+'))'
  ].join('\n')
  const input=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'manager_open',arguments:{page:'plugins'}}})+'\n'
  const reply=execFileSync(process.execPath,['--input-type=module','-e',driver],{cwd:dir,input,encoding:'utf8',timeout:10000,windowsHide:true})
  assert.equal(JSON.parse(JSON.parse(reply).result.content[0].text).opened,true)
  assert.doesNotMatch(reply,/127\.0\.0\.1|launchToken/)
  const entry=fs.readFileSync(pathFile,'utf8')
  const res=await fetch(entry,{redirect:'manual'})
  const b={url:new URL(res.headers.get('location'),entry),headers:{cookie:res.headers.get('set-cookie').split(';')[0]}}
  assert.equal((await fetch(b.url,{headers:b.headers})).status,200)
  fs.writeFileSync(clock,'3600001')
  for(let i=0;i<60;i++){
   try{await fetch(b.url,{headers:b.headers})}catch{return}
   await new Promise(resolve=>setTimeout(resolve,50))
  }
  assert.fail('listener did not expire')
 }finally{await service.close()}
})
