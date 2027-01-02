import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {workflowController} from '../plugins/turing-manager/workflow-dispatch.mjs'

const win=process.platform==='win32'
const cli=win?path.join(process.env.LOCALAPPDATA||'','Programs/OpenAI/Codex/bin/codex.exe'):'codex'
const skip=win?!fs.existsSync(cli):!(process.env.PATH||'').split(path.delimiter).some(d=>fs.existsSync(path.join(d,cli)))
test('Manager never accepts an arbitrary path, leaks a stale response or authorizes execution by reading',async()=>{
 let scopes=[{key:'test',number:1,projectId:'alpha',root:'not-shared'}]
 const {request}=workflowController({sources:()=>scopes,search:async()=>{scopes=[];return {}},host:assert.fail})
 assert.deepEqual(await request({action:'sources'}),{projects:[{key:'test',number:1,projectId:'alpha'}]})
 const page={action:'page',project:'test',offset:0}
 await assert.rejects(request({...page,root:'somewhere'}),/FLOW_INPUT/)
 await assert.rejects(request({...page,project:'other'}),/FLOW_ACCESS/)
 await assert.rejects(request(page),/FLOW_STALE/)
})

test('project workflows travel through Distill, scoped search, registry and Manager without becoming installed flows',{skip},async t=>{
 const repo=fileURLToPath(new URL('../',import.meta.url))
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'workflow-auto-'))
 const before={...process.env}
 t.after(()=>{
  for(const k of Object.keys(process.env))if(!Object.hasOwn(before,k))delete process.env[k]
  Object.assign(process.env,before)
  fs.rmSync(home,{recursive:true,force:true,maxRetries:4})
 })
 const make=s=>{const dir=path.join(home,s);fs.mkdirSync(dir,{recursive:true});return dir}
 const codex=make('codex'),root=make('project'),projectId='alpha',scope={root,projectId}
 Object.assign(process.env,{HOME:home,USERPROFILE:home,CODEX_HOME:codex,TOOLS_ROOT:make('tools'),DEV_ROOT:make('dev'),
  TURING_DISTILL_HOME:make('distill'),TURING_KEEPER_HOME:make('keeper'),TURING_SYNC_HOME:make('sync'),
  TURING_TEMP_ROOT:make('work'),GIT_ALLOW_PROTOCOL:'file',HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'})
 const catalog=make('codex/.tmp/marketplaces/restart-toolset')
 const entries={},packages=['turing-mcp','turing-distill','turing-sync','turing-manager','turing-keeper']
 fs.cpSync(path.join(repo,'.agents/plugins'),path.join(catalog,'.agents/plugins'),{recursive:true})
 let config='[marketplaces.restart-toolset]\nsource_type = "git"\nsource = "https://github.com/CaptainRex0428/RestArtToolSet.git"\nref = "main"\nlast_updated = "2026-12-24T01:00:00Z"\n'
 for(const id of packages){
  const source=path.join(repo,'plugins',id)
  const {version}=JSON.parse(fs.readFileSync(path.join(source,'.codex-plugin/plugin.json'),'utf8'))
  const cache=path.join(codex,'plugins/cache/restart-toolset',id,version)
  fs.cpSync(source,path.join(catalog,'plugins',id),{recursive:true})
  fs.cpSync(source,cache,{recursive:true})
  config+='[plugins."'+id+'@restart-toolset"]\nenabled = true\n'
  entries[id.slice(7)]=path.join(cache,id.slice(7)+'.mjs')
 }
 fs.writeFileSync(path.join(codex,'config.toml'),config+"[projects.'"+root+"']\ntrust_level = \"trusted\"\n")
 function run(name,op,data,fail=false){
  const r=spawnSync(process.execPath,[entries[name],op],{cwd:home,windowsHide:true,encoding:'utf8',input:JSON.stringify(data),timeout:30000})
  assert.equal(r.status,fail?1:0,r.stderr||r.stdout)
  return JSON.parse(fail?r.stderr:r.stdout)
 }
 function configure(data){
  const {previewId}=run('sync','private_preview',data)
  run('sync','private_apply',{...data,previewId,confirm:true})
 }
 configure({action:'link',projectId,sidebarId:'side-alpha',name:'Alpha',roots:[root],packages:packages.filter(id=>id!=='turing-manager'),items:[]})
 configure({action:'authorize',projectId,grants:['mcp','distill']})
 fs.writeFileSync(path.join(root,'doc.md'),'Reproduce the graph issue.')
 const record={type:'experience',title:'Graph fix',error:'E_GRAPH',reproduce:'1. Open graph\n2. Zoom in',
  cause:'Filter changed.',evidence:'Four rows expected.',idea:'Save a snapshot.',
  implementation:'Keep the original graph.',verification:'Four edges remain.',boundary:'Graphs only.'}
 function save(){
  const data={...scope,action:'record',id:'edge-rule',paths:['doc.md'],citations:[{path:'doc.md',line:1}],record,visibility:'private'}
  const {previewId,expiresAt}=run('distill','preview',data)
  const out=run('distill','apply',{...data,previewId,expiresAt,confirm:true})
  assert.ok(out.workflow,JSON.stringify(out))
 }
 save()
 const search=(extra,fail=false)=>run('mcp','search',{...scope,query:'*',sources:['experience'],...extra},fail)
 const row=search({workflowOnly:true}).results.experience.items[0]
 assert.equal(row.workflow.execution,'not-run')
 assert.equal(row.visibility,'private')
 assert.equal(row.json,undefined)
 assert.equal(search({query:'Graph'}).results.experience.items[0].workflow.id,row.workflow.id)
 const {id,version,sha256}=row,select={id,version,sha256}
 const exact=search({select}).items[0]
 assert.equal(exact.body,'[hub:workflow]\n'+exact.json)
 assert.notEqual(exact.workflow.recordRef.sha256,sha256)
 search({select:exact.workflow.recordRef},true)
 search({select,sources:['workflows']},true)
 const registry=run('mcp','search',{...scope,query:'*',registry:{kind:'workflow'}})
 assert.ok(registry.items.some(r=>r.scope==='project-candidate'&&r.id===id),JSON.stringify(registry))
 const {request}=workflowController()
 const {projects}=await request({action:'sources'})
 assert.equal(projects.length,1)
 assert.equal(projects[0].name,'Alpha')
 assert.equal(projects[0].folder,'project')
 assert.ok(!JSON.stringify(projects).includes(home))
 const project=projects[0].key
 const page=await request({action:'page',project,offset:0})
 assert.deepEqual(page.items[0].select,select)
 assert.equal(page.items[0].type,'experience')
 assert.deepEqual(await request({action:'read',project,select}),{json:exact.json})
 const second={...scope,projectId:'beta'}
 configure({action:'link',projectId:second.projectId,sidebarId:'side-beta',name:'Beta',roots:[root],
  packages:['turing-mcp','turing-distill'],items:[]})
 configure({action:'authorize',projectId:second.projectId,grants:['mcp','distill']})
 const shared=(await request({action:'sources'})).projects
 assert.equal(shared.length,2)
 const other=shared.find(p=>p.projectId==='beta').key
 assert.deepEqual((await request({action:'page',project:other,offset:0})).items,[])
 await assert.rejects(request({action:'read',project:other,select}),/FLOW_STALE|FLOW_ACCESS/)
 search({...second,select},true)
 await assert.rejects(request({action:'read',project,select}),/FLOW_ACCESS/)
 const refreshed=shared.find(p=>p.projectId===projectId).key
 assert.deepEqual(await request({action:'read',project:refreshed,select}),{json:exact.json})
 record.title='New graph fix'
 save()
 search({select},true)
 await assert.rejects(request({action:'read',project:refreshed,select}),/FLOW_STALE/)
 configure({action:'authorize',projectId,grants:['mcp']})
 assert.deepEqual((await request({action:'sources'})).projects.map(p=>p.projectId),['beta'])
 await assert.rejects(request({action:'page',project,offset:0}),/FLOW_ACCESS/)
 search({workflowOnly:true},true)
})
