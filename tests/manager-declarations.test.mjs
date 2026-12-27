import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {run} from '../plugins/turing-sync/sync.mjs'
import {localView} from '../plugins/turing-manager/local.mjs'
import {workspaceManager} from '../plugins/turing-manager/workspace.mjs'

function fixture(t){
 const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'manager-links-')))
 const root=path.join(temp,'shared')
 fs.mkdirSync(root)
 const env={HOME:temp,USERPROFILE:temp,CODEX_HOME:path.join(temp,'codex'),TURING_SYNC_HOME:path.join(temp,'sync'),TURING_KEEPER_HOME:path.join(temp,'keeper')}
 const old=Object.entries(env).map(([k])=>[k,process.env[k]])
 Object.assign(process.env,env)
 t.after(()=>{
  for(const [k,v] of old)if(v===undefined)delete process.env[k];else process.env[k]=v
  fs.rmSync(temp,{recursive:true,force:true,maxRetries:3})
 })
 function write(file,text='DO_NOT_EXPORT'){
  const dest=path.join(root,file)
  fs.mkdirSync(path.dirname(dest),{recursive:true})
  fs.writeFileSync(dest,text)
  return dest
 }
 const sync=async(op,args)=>op==='private_status'?run(op):Promise.reject(Error('NOT_AUTHORIZED'))
 const manager=workspaceManager({runtime:()=>({version:'0.6.0'}),cli:async(_,args,o)=>JSON.stringify(await run(args[1],o))})
 const update=async body=>{
  const {revision}=await run('private_status')
  const {ticket}=await manager.run({op:'preview',revision,body})
  return manager.run({op:'apply',ticket,confirm:true})
 }
 const link=async (projectId,dir=root,items=[])=>{
  const sidebarId=crypto.randomUUID()
  manager.receive({schemaVersion:2,projects:[{projectId:sidebarId,projectKind:'local',hostId:'local',label:'Same',path:dir,rootPaths:[dir]}]})
  return update({action:'link',projectId,sidebarId,name:'Same',roots:[dir],packages:['turing-sync'],items})
 }
 const authorize=(projectId,grants=['sync'])=>update({action:'authorize',projectId,grants})
 const view=async (options={})=>{
  if(options.marketOnly===undefined)options={...options,marketOnly:true}
  const data=await localView({verified:[],sync,...options})
  const byId=new Map(data.nodes.map(n=>[n.id,n]))
  const node=id=>data.nodes.find(n=>n.identifier===id)
  const links=id=>data.edges.filter(e=>e.from===node(id).id).map(e=>[byId.get(e.to).label,e.label].join(':'))
  return {data,node,links}
 }
 return {root,temp,write,view,update,link,authorize}
}

test('global inventory keeps all discovered project identities without reading project files',async t=>{
 const {view,root}=fixture(t)
 const first=crypto.randomUUID(),second=crypto.randomUUID()
 const sidebar={source:'codex',projects:[
  {projectId:first,rootPaths:[root],label:'Local One'},
  {projectId:second,rootPaths:[path.dirname(root)],label:'Local Two'}
 ]}
 const global=await view({marketOnly:false,sidebar})
 assert.deepEqual(global.data.nodes.filter(n=>n.kind==='project').map(n=>n.label).sort(),['Local One','Local Two'])
 assert.ok(global.data.nodes.filter(n=>n.kind==='project').every(n=>n.indexable===false&&n.sourceRoots===0))
 assert.equal(global.data.edges.length,0)
 assert.doesNotMatch(JSON.stringify(global.data),/DO_NOT_EXPORT|manager-links-/)
})

test('project IDs sharing a folder can edit independently, without inheriting access',async t=>{
 const {write,link,view,authorize,update}=fixture(t)
 write('.agents/skills/alpha/SKILL.md')
 await link('A')
 await link('B')
 await authorize('A')
 await authorize('B')
 await update({action:'assign',projectId:'B',packages:['turing-sync'],items:['exclude:sync_preview','skill:user-selected']})
 const first=await view()
 assert.notEqual(first.node('A').id,first.node('B').id)
 assert.equal(first.node('A').sharedRoots,1)
 assert.equal(first.node('B').sharedRoots,1)
 assert.ok(first.links('A').includes('alpha:项目发现'))
 assert.ok(!first.links('A').includes('user-selected:单项分配'))
 assert.ok(!first.links('B').includes('alpha:项目发现'))
 await authorize('B')
 const next=await view()
 assert.equal(next.node('B').discovery,'denied')
 assert.ok(next.links('B').includes('user-selected:单项分配'))
 assert.ok(!next.links('B').includes('alpha:项目发现'))
 const stale=await run('private_status')
 await authorize('A',[])
 assert.doesNotMatch(JSON.stringify((await view()).data),/alpha/)
 const reused=await view({sync:async op=>op==='private_status'?stale:null})
 assert.doesNotMatch(JSON.stringify(reused.data),/alpha/)
})

test('local definitions, exact references and configuration are distinct from usage',async t=>{
 const {write,view,link,authorize,root}=fixture(t)
 write('.agents/skills/layout/SKILL.md')
 write('.agents/skills/layout/agents/openai.yaml','interface:\n  display_name: "图文排版"\n  short_description: DO_NOT_EXPORT')
 write('.agents/skills/common/SKILL.md')
 write('.codex/skills/common/SKILL.md')
 write('.codex/agents/draft.toml','[[skills.config]]\npath=".agents/skills/layout"\nenabled=true')
 write('plugins/example/.codex-plugin/plugin.json','{"name":"example"}')
 write('plugins/example/skills/nested/SKILL.md')
 write('AGENTS.md','Use $common, $layout and [nested](plugins/example/skills/nested/SKILL.md). DO_NOT_EXPORT')
 write('.codex/config.toml','[plugins."example@studio"]\nenabled = false\n[mcp_servers.design]\ncommand="DO_NOT_EXPORT"\n[[skills.config]]\npath=".codex/skills/common/SKILL.md"\nenabled = false\n[[skills.config]]\npath="../private/skills/DO_NOT_EXPORT"')
 write('.codex/hooks.json','{"hooks":{"Stop":[{"cmd":"DO_NOT_EXPORT"}]}}')
 write('.mcp.json','{"mcpServers":{"preview":{"env":"DO_NOT_EXPORT"}}}')
 await link('A')
 await authorize('A')
 const {data,node,links}=await view()
 assert.equal(node('A').discovery,'read')
 const list=links('A')
 for(const label of ['layout:项目发现','layout:项目引用','layout:配置启用','nested:项目引用','common:配置停用','example:配置停用','design:项目配置','Stop:项目发现','preview:项目配置','draft:项目发现'])assert.ok(list.includes(label),label)
 assert.equal(list.filter(x=>x==='common:项目发现').length,2)
 assert.equal(data.nodes.filter(n=>n.label==='common'&&n.unresolved).length,1)
 assert.ok(data.edges.filter(e=>e.label==='项目引用'&&data.nodes.some(n=>n.id===e.to&&n.label==='common')).every(e=>data.nodes.find(n=>n.id===e.to).unresolved))
 const layout=data.nodes.find(n=>n.label==='layout')
 assert.equal(layout.displayName,'图文排版')
 assert.ok(data.edges.some(e=>e.from===data.nodes.find(n=>n.label==='draft').id&&e.to===layout.id&&e.label==='项目引用'))
 assert.doesNotMatch(JSON.stringify(data),/DO_NOT_EXPORT|manager-links-|已使用/)
 assert.ok(!JSON.stringify(data).includes(root))
})

test('do not follow links, read nested projects, or infer authorization from sidebar paths',async t=>{
 const {root,temp,write,view,link,authorize}=fixture(t)
 const src=write('.agents/skills/blocked/SKILL.md')
 const child=path.dirname(src)
 const outside=path.join(temp,'outside')
 fs.mkdirSync(outside)
 fs.writeFileSync(path.join(outside,'SKILL.md'),'external')
 fs.symlinkSync(outside,path.join(root,'.agents/skills/linked'),'junction')
 const hard=write('.agents/skills/hard/SKILL.md')
 fs.linkSync(hard,path.join(temp,'hard'))
 write('.codex/skills/safe/SKILL.md')
 const sidebar={source:'codex',projects:[{projectId:crypto.randomUUID(),rootPaths:[root],label:'Same'}]}
 const raw=await view({sidebar})
 assert.equal(raw.data.nodes[0].discovery,'unmapped')
 assert.equal(raw.data.edges.length,0)
 await link('A')
 await authorize('A')
 await link('B',child)
 const {data,links}=await view()
 assert.ok(links('A').includes('safe:项目发现'))
 assert.ok(!data.nodes.some(n=>['blocked','linked','hard'].includes(n.label)))
})

test('host references resolve only with unique evidence and respect source namespaces',async t=>{
 const {write,link,authorize,view}=fixture(t)
 write('../.agents/skills/paint/SKILL.md')
 write('../.agents/skills/paint/agents/openai.yaml','interface:\n  display_name: "上色"\n  short_description: "检查图层和色彩空间。"')
 write('../codex/skills/brush/SKILL.md')
 write('../codex/skills/brush/agents/openai.yaml','interface:\n  short_description: "Bearer never-export"')
 write('../codex/plugins/cache/site/tool/1/.codex-plugin/plugin.json','{"name":"tool","version":"1"}')
 write('../codex/plugins/cache/site/tool/1/skills/brush/SKILL.md')
 write('AGENTS.md','Use $paint, $brush, $tool:brush, $missing-tool. Ignore $HOME, $tmp and $env_var.')
 write('.codex/config.toml','[plugins."sample@a"]\nenabled=true\n[plugins."sample@b"]\nenabled=false\n[[skills.config]]\npath=".agents/skills/none"\n[[skills.config]]\npath=".codex/skills/none"')
 await link('A')
 await authorize('A')
 const {data,node}=await view()
 const direct=data.nodes.filter(n=>data.edges.some(e=>e.from===node('A').id&&e.to===n.id))
 const paint=direct.find(n=>n.label==='paint')
 assert.equal(paint.displayName,'上色')
 assert.equal(paint.shortDescription,'检查图层和色彩空间。')
 assert.ok(direct.some(n=>n.label==='brush'&&n.unresolved))
 assert.ok(direct.some(n=>n.label==='brush'&&n.source.startsWith('tool@site')))
 assert.ok(!direct.some(n=>n.label==='brush'&&n.source==='Codex 技能'))
 assert.equal(direct.filter(n=>n.label==='sample').length,2)
 assert.equal(direct.filter(n=>n.label==='none').length,2)
 assert.ok(direct.some(n=>n.label==='missing-tool'&&n.unresolved))
 assert.doesNotMatch(JSON.stringify(data),/Bearer|never-export|env_var|HOME|"tmp"/)
})

test('only the exact project, root, folder and skill ID join a saved index to a live definition',async t=>{
 const {write,view,link,authorize}=fixture(t)
 write('.agents/skills/demo/SKILL.md')
 write('.codex/skills/demo/SKILL.md')
 await link('A')
 await link('B')
 await authorize('A')
 await authorize('B')
 const index=(await view()).node('A').id
 const sync=async(op,args)=>{
  if(op==='private_status')return run(op)
  if(op==='status')return {revision:3,total:1,items:[{kind:'skill',id:'demo',source:args.query+'/.agents/skills'}]}
  throw Error('NOT_AUTHORIZED')
 }
 const {data,node}=await view({index,sync})
 const demo=data.nodes.filter(n=>n.label==='demo')
 assert.equal(demo.length,4)
 assert.equal(demo.filter(n=>n.sourceProject===node('B').id).length,2)
 const saved=data.edges.find(e=>e.label==='已保存的索引')
 assert.equal(saved.from,index)
 assert.ok(data.edges.some(e=>e.from===index&&e.to===saved.to&&e.label==='项目发现'))
})

test('authorized global declarations connect exact skills, agents, hooks and tools without running them',async t=>{
 const {write,view,link,authorize,root}=fixture(t)
 write('.agents/skills/layout/SKILL.md','See [paint](../paint/SKILL.md) and scripts/example.py, mcp__studio__preview.')
 write('.agents/skills/layout/scripts/example.py')
 write('.agents/skills/paint/SKILL.md')
 write('.codex/agents/editor.md','Use $layout.')
 write('.codex/hooks.json',JSON.stringify({hooks:{Stop:[{hooks:[{command:'node tools/check.mjs'}]}]}}))
 write('.mcp.json',JSON.stringify({mcpServers:{studio:{}}}))
 write('tools/check.mjs')
 const child=path.dirname(write('.agents/skills/unbound-child/SKILL.md'))
 await link('p')
 await authorize('p')
 const sidebar={projects:[{projectId:'hidden',label:'Child',rootPaths:[process.platform==='win32'?child.toUpperCase():child]}]}
 const {data}=await view({marketOnly:false,sidebar})
 const id=label=>data.nodes.find(n=>n.label===label)?.id
 assert.equal(id('unbound-child'),undefined)
 for(const [a,b,label] of [['layout','paint','技能依赖'],['layout','example.py','技能依赖'],
  ['layout','studio','技能依赖'],['editor','layout','项目引用'],['Stop','check.mjs','项目引用']]){
  assert.ok(id(a)&&id(b)&&data.edges.some(e=>e.from===id(a)&&e.to===id(b)&&e.label===label&&e.sources.length),a+' → '+b)
 }
 assert(!JSON.stringify(data).includes(root))
 assert.doesNotMatch(JSON.stringify(data),/DO_NOT_EXPORT/)
 await authorize('p',[])
 assert.equal((await view({marketOnly:false})).data.edges.length,0)
})
