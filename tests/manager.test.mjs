import {knowledgeManager} from '../plugins/turing-manager/knowledge.mjs'
import {localView} from '../plugins/turing-manager/local.mjs'
import {runInNewContext} from 'node:vm'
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
 assert.equal(rows[0].serverInfo.version,'0.4.2')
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
 assert.equal((await post('knowledge',{action:'probe',revision:'other',confirm:true},false)).error,'STALE')
 fs.writeFileSync(key,'NOT_A_KEY')
 const pending=await preview(next,active.revision,'file',{keyPath:key})
 assert.doesNotMatch(JSON.stringify(pending),/fake-key|NOT_A_KEY|keyPath/)
 sync('git_configure',{url:'https://github.com/example/other',confirm:true})
 assert.deepEqual(await accept(pending,false),{error:'STALE'})
 const expected=await status()
 assert.notEqual(expected.revision,active.revision)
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
 const manager=knowledgeManager(()=>({version:'0.5.4'}),async(op,args)=>{
  calls.push(op)
  if(op==='git_profile')return {configured:true,profile:revision,keyPath:'',url:'https://github.com/example/notes.git',branch:'codex/knowledge'}
  assert.equal(op,'git_probe')
  assert.deepEqual(args,{expectedProfile:revision})
  if(failed)throw Error('RAW_PRIVATE_ERROR')
  return {profile:revision,empty:false,hub:true,internal:'RAW_DATA'}
 })
 await manager.status()
 assert.deepEqual(calls,['git_profile'])
 assert.deepEqual(await manager.probe(revision),{hub:true,empty:false})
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
 assert.equal(scoped(data,false),data)
 assert.equal(JSON.stringify(data),before)
 assert.equal(scoped({nodes:nodes.slice(1),edges},true).nodes.length,0)
})

test('the graph is Manager home and its settings dropdown keeps the seven configuration pages in order',()=>{
 const html=fs.readFileSync(path.join(pkg('turing-manager'),'index.html'),'utf8')
 const tabs=html.match(/<nav id="tabs"[\s\S]+?<\/nav>/)[0]
 assert.deepEqual([...tabs.matchAll(/data-page="([^"]+)"/g)].map(m=>m[1]),
  ['projects','matrix','roots','knowledge','assets','plugins','settings'])
 assert.match(html,/本地可视化/)
 const localPage=fs.readFileSync(path.join(pkg('turing-manager'),'workbench.js'),'utf8')
 assert.match(localPage,/<h1>项目星图<\/h1>/)
 const commands=fs.readFileSync(path.join(pkg('turing-manager'),'skills/turing-manager/SKILL.md'),'utf8')
 for(const phrase of ['打开项目星图','打开本地可视化','打开 3D 关联网络','打开离线工作台']){
  assert.ok(commands.split('\n').some(line=>line.includes(phrase)&&line.includes('→ page "graph"')))
 }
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
