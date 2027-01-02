import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {workspaceManager} from '../plugins/turing-manager/workspace.mjs'
import {discoverCodexProjects,mergeCodexSnapshots} from '../plugins/turing-manager/codex-projects.mjs'
import {parseNative,projectScope,assigned} from '../plugins/turing-sync/project-policy.mjs'
import {privateSettings} from '../plugins/turing-sync/private-settings.mjs'

function fixture(t){
 const before={...process.env},dir=fs.mkdtempSync(path.join(os.tmpdir(),'manager-membership-'))
 const make=name=>{const p=path.join(dir,name);fs.mkdirSync(p);return p}
 process.env.TURING_SYNC_HOME=make('sync')
 process.env.TURING_KEEPER_HOME=make('keeper')
 const home=process.env.CODEX_HOME=make('codex')
 t.after(()=>{
  for(const name of ['TURING_SYNC_HOME','TURING_KEEPER_HOME','CODEX_HOME'])
   if(before[name])process.env[name]=before[name];else delete process.env[name]
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
 })
 const a=make('a'),b=make('b'),c=make('c')
 const save=async body=>{
  const {previewId}=await privateSettings('private_preview',body)
  return privateSettings('private_apply',{...body,previewId,confirm:true})
 }
 const row=(projectId,...roots)=>({projectId,rootPaths:roots,path:roots[0],label:'Same',hostId:'local',projectKind:'local'})
 const link=(projectId,...roots)=>save({action:'link',projectId,sidebarId:'old-'+projectId,name:'Same',roots,packages:['turing-mcp'],items:['exclude:turing_asset_check']})
 const create=(version='0.10.1')=>workspaceManager({runtime:()=>({version,file:'sync.mjs'}),
  cli:async(_exe,[,op],data)=>JSON.stringify(await privateSettings(op,data)),
  discover:()=>discoverCodexProjects({home})})
 const ws=create()
 return {home,a,b,c,ws,save,row,link,create}
}

test('project membership accepts the shipped Sync and known versions only',async t=>{
 const {create}=fixture(t)
 const sync=JSON.parse(fs.readFileSync(new URL('../plugins/turing-sync/requirements.json',import.meta.url),'utf8'))
 for(const version of new Set(['0.5.3','0.10.1','0.11.0','0.12.1','0.13.2','0.14.9','0.15.0','0.16.0',sync.version])){
  const {state}=await create(version).run({op:'status'})
  assert.deepEqual(state.projects,[])
 }
 for(const version of ['0.5.2','0.18.0','0.12.0-rc'])await assert.rejects(create(version).run({op:'status'}),/COMPAT/)
})

test('Codex hook state is independent from plugin flags and unsafe TOML still conflicts',()=>{
 const events=['post_tool_use','user_prompt_submit','subagent_start','session_start','interrupt','stop']
 const header=event=>'[hooks.state."turing-manager@restart-toolset:hooks/hooks.json:'+event+':0:0"]'
 const raw='[plugins."turing-manager@restart-toolset"]\r\nenabled = true\r\n'+events.map(e=>header(e)+'\r\nenabled = false').join('\r\n')
 const parsed=parseNative(raw)
 assert.equal(parsed.manager,true)
 assert.equal(parsed.lines.join('\n'),raw)
 assert.deepEqual(Object.keys(parsed.rows),['manager'])
 for(const bad of ['[plugins]','["plugins"."turing-manager@restart-toolset"]',header('post_tool_use').replace('hooks.state','plugins.state'),
    header('fake'),header('stop').replace('hooks.json','../hooks.json'),header('stop').replace(':0:0',':0'),header('stop').replace('stop','\\u0073top')]){
  assert.throws(()=>parseNative(raw+'\n'+bad+'\nenabled = false'),/SCOPE_TOML_CONFLICT/)
 }
})

test('a single complete root-set match suggests relink and never silently switches IDs or grants',async t=>{
 const {a,b,c,ws,save,row,link}=fixture(t)
 await link('A',a,b)
 await link('B',a,b,c)
 await save({action:'authorize',projectId:'A',grants:['mcp']})
 ws.receive({schemaVersion:2,complete:true,projects:[row('current',b,a),row('old-B',a,b,c)]})
 const {state,sidebar}=await ws.run({op:'status'})
 assert.deepEqual(sidebar.projects[0].sameRoots,['A'])
 assert.equal(sidebar.projects[0].relinkId,'A')
 assert.equal(state.projects[0].relinkId,'current')
 assert.equal(state.projects[0].sidebarStatus,'active')
 const body={action:'link',sidebarId:'current',roots:[b,a],name:'Same'}
 const op={op:'preview',revision:state.revision,body}
 await assert.rejects(ws.run(op),/SIDEBAR_SAME_ROOTS/)
 const independent=await ws.run({...op,independent:true})
 assert.equal(independent.next.projects.length,3)
 assert.deepEqual(independent.next.projects[2].grants,[])
 const {ticket}=await ws.run({...op,body:{...body,projectId:'A'}})
 const result=await ws.run({op:'apply',ticket,confirm:true})
 const p=result.projects[0],root=p.roots[0]
 assert.equal(result.projects.length,2)
 assert.equal(p.sidebarId,'current')
 assert.deepEqual(p.packages,['turing-mcp'])
 assert.deepEqual(p.items,['exclude:turing_asset_check'])
 assert.deepEqual(p.grants,[])
 await save({action:'authorize',projectId:'A',grants:['mcp']})
 assert.equal(projectScope(root,'A','mcp',undefined,'search').projectId,'A')
 for(const wrong of ['B','old-A','current',undefined])assert.throws(()=>projectScope(root,wrong,'mcp',undefined,'search'),/PROJECT_NOT_AUTHORIZED/)
 assert.throws(()=>projectScope(root,'A','mcp',undefined,'asset_check'),/PACKAGE_NOT_ASSIGNED/)
})

test('live Codex IDs take priority over stale SQLite rows and replaced roots',async t=>{
 const {a,b,c,ws,row,link}=fixture(t)
 await link('A',a,b)
 await link('B',a,b,c)
 const db={schemaVersion:2,complete:true,projects:[row('old-A',a,b),row('old-B',a,b,c),row('live',c)]}
 ws.receive(mergeCodexSnapshots(db,{schemaVersion:2,projects:[row('live',b,a)]}))
 const {state,sidebar}=await ws.run({op:'status'})
 assert.deepEqual(sidebar.projects[0].rootPaths,[b,a])
 assert.equal(sidebar.projects[0].relinkId,'A')
 assert.equal(state.projects[0].relinkId,'live')
 assert.deepEqual(state.projects.map(p=>p.sidebarStatus),['active','absent'])
})

test('missing, partial, manually pasted or ambiguous project lists do not imply an archive or a unique mapping',async t=>{
 const {a,b,ws,row,link}=fixture(t)
 await link('A',a)
 await link('B',a)
 await link('C',b)
 const snapshot={schemaVersion:2,complete:true,projects:[row('new',a)]}
 ws.receive(snapshot)
 let {state,sidebar}=await ws.run({op:'status'})
 assert.deepEqual(sidebar.projects[0].sameRoots,['A','B'])
 assert.equal(sidebar.projects[0].relinkId,undefined)
 assert.deepEqual(state.projects.map(p=>p.sidebarStatus),['unknown','unknown','absent'])
 ws.receive({...snapshot,skipped:1})
 assert.equal((await ws.run({op:'status'})).state.projects[2].sidebarStatus,'unknown')
 await ws.run({op:'import',snapshot})
 assert.equal((await ws.run({op:'status'})).state.projects[2].sidebarStatus,'unknown')
 ws.receive({...snapshot,projects:[row('alt1',b),row('alt2',b)]})
 assert.equal((await ws.run({op:'status'})).state.projects[2].relinkId,undefined)
 await ws.run({op:'refreshSidebar'})
 assert.ok((await ws.run({op:'status'})).state.projects.every(p=>p.sidebarStatus==='unknown'))
})

test('explicit project archive metadata is recognized and local view preferences never alter Sync state',async t=>{
 const {a,home,ws,save,link,create}=fixture(t)
 await link('A',a)
 const {revision}=await save({action:'authorize',projectId:'A',grants:['mcp']})
 const db=new DatabaseSync(path.join(home,'state_1.sqlite'))
 db.exec('CREATE TABLE projects(id TEXT,name TEXT,position INTEGER,archived INTEGER); CREATE TABLE project_roots(project_id TEXT,path TEXT,position INTEGER)')
 db.exec("INSERT INTO projects VALUES('old-A','test',0,1)")
 db.prepare('INSERT INTO project_roots VALUES(?,?,0)').run('old-A',a)
 ws.receive(mergeCodexSnapshots(discoverCodexProjects({home})))
 assert.equal((await ws.run({op:'status'})).state.projects[0].sidebarStatus,'archived')
 db.exec('UPDATE projects SET archived=0')
 db.close()
 await ws.run({op:'refreshSidebar'})
 assert.equal((await ws.run({op:'status'})).state.projects[0].sidebarStatus,'active')
 const state=path.join(process.env.TURING_SYNC_HOME,'private','state.json')
 const before=fs.readFileSync(state)
 const hide={op:'archive',revision,projectId:'A',archived:true}
 await assert.rejects(ws.run({...hide,revision:revision-1}),/STALE/)
 await assert.rejects(ws.run({...hide,projectId:'B'}),/STALE/)
 await ws.run(hide)
 assert.equal((await create().run({op:'status'})).state.projects[0].localArchived,true)
 await ws.run({...hide,archived:false})
 assert.equal((await ws.run({op:'status'})).state.projects[0].localArchived,false)
 assert.deepEqual(fs.readFileSync(state),before)
})

test('project publication checkboxes round-trip both operations and preserve explicit exclusions',async t=>{
 const ui=fs.readFileSync(new URL('../plugins/turing-manager/workspace.js',import.meta.url),'utf8')
 const code=ui.slice(ui.indexOf(' function publicationChoices('),ui.indexOf(' function readAssignment('))
 const {a,save}=fixture(t)
 const items={value:'mcp:keeper_query'},projectId='pub',packages=['turing-mcp','turing-sync','turing-keeper']
 let saved=(await save({action:'link',projectId,sidebarId:'pub',name:'Pub',roots:[a],packages,items:[items.value]})).projects[0]
 const persist=async()=>{saved=(await save({action:'assign',projectId,packages,items:items.value.split('\n')})).projects[0]}
 const boxes=['knowledge','plugin'].map(value=>({value,checked:false}))
 const elements={wsItems:items,wsBody:{querySelectorAll:()=>boxes},'wsPublish-knowledge':{},'wsPublish-plugin':{}}
 const {render,set}=Function('$','selected','page','caption','value',code+'\nreturn {render:publicationChoices,set:updatePublication}')(k=>elements[k],()=>saved,'projects',s=>s,k=>elements[k].value)
 assert.match(render(saved),/知识库发布.*插件库发布/)
 for(const box of boxes){
  box.checked=true
  set(box)
  assert.match(elements['wsPublish-'+box.value].textContent,/待保存/)
  await persist()
  for(const p of ['mcp','sync'])assert.equal(assigned(saved,p,box.value+'_publish'),box.checked)
  for(const p of ['turing','sync'])assert.ok(saved.items.includes('mcp:'+p+'_'+box.value+'_publish'))
  set()
  assert.equal(elements['wsPublish-'+box.value].textContent,'已配置')
  assert.match(render(saved),/checked/)
  box.checked=false
  set(box)
  assert.equal(items.value,'mcp:keeper_query')
  await persist()
  for(const p of ['mcp','sync'])assert.equal(assigned(saved,p,box.value+'_publish'),box.checked)
 }
 items.value+='\nexclude:sync_plugin_publish'
 set()
 assert.ok(boxes[1].disabled)
 boxes[1].checked=true
 set(boxes[1])
 assert.equal(items.value,'mcp:keeper_query\nexclude:sync_plugin_publish')
})

test('Development method has no project checkbox, and sibling edits preserve old choices',()=>{
 const ui=fs.readFileSync(new URL('../plugins/turing-manager/workspace.js',import.meta.url),'utf8')
 const code=ui.slice(ui.indexOf(' const packOn='),ui.indexOf(' function updateGroup('))+
  ui.slice(ui.indexOf(' function readAssignment('),ui.indexOf(' const destinations='))
 const id='turing-development',engine='turing-engine-development'
 const pack={id,name:'Development',status:'ready',feature:true,skills:[id,engine],features:{active:[id,engine],pending:[]}}
 const body={querySelector:()=>({dataset:{whole:'false'},querySelectorAll:()=>[{value:engine,checked:true}]}),querySelectorAll:()=>[]}
 const render=new Function('packs','$','p',`const values=()=>[],value=()=>'',skillTitles={},esc=x=>x,caption=x=>x,page='projects',selected=()=>p,refItem=/^ref:/
 ${code}
 return [packEditor(p,packs[0]),readAssignment()]`)
 for(const p of [{items:[],packages:['development']},{items:['skill:'+id],packages:[]},{items:['exclude:'+id],packages:[]}]){
  const [html,saved]=render([pack],()=>body,p)
  assert.equal(html.match(/name="wsSkill"/g).length,1)
  assert.match(html,/value="turing-engine-development"/)
  assert.deepEqual(saved,{packages:p.packages,items:[...p.items,'skill:'+engine]})
 }
})
