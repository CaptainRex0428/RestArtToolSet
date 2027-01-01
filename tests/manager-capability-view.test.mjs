import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {localView} from '../plugins/turing-manager/local.mjs'
import {featureInventory} from '../plugins/turing-manager/pack-state.mjs'
import {readMirror} from '../plugins/turing-manager/hub-reader.mjs'
import {knowledgeManager} from '../plugins/turing-manager/knowledge.mjs'
import {profileFor} from '../plugins/turing-sync/hub-profile.mjs'
import {canonicalKnowledge,contentId} from '../plugins/turing-manager/knowledge-contract.mjs'
import {catalogFile,digest} from '../plugins/turing-manager/tool-store.mjs'
import {fold} from '../plugins/turing-manager/installed.mjs'

const {join}=path
const hash=s=>createHash('sha256').update(s).digest('hex')
function write(file,data){
 fs.mkdirSync(path.dirname(file),{recursive:true})
 fs.writeFileSync(file,typeof data==='string'?data:JSON.stringify(data))
}
function fixture(t){
 const home=fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(),'manager-capabilities-')))
 const codex=join(home,'codex'),sync=join(home,'sync')
 const env={USERPROFILE:home,HOME:home,CODEX_HOME:codex,TURING_KEEPER_HOME:join(home,'keeper'),TURING_SYNC_HOME:sync,
  TOOLS_ROOT:join(home,'tools'),DEV_ROOT:join(home,'dev')}
 const old=Object.keys(env).map(k=>[k,process.env[k]])
 Object.assign(process.env,env)
 t.after(()=>{
  for(const [k,v] of old)if(v===undefined)delete process.env[k];else process.env[k]=v
  fs.rmSync(home,{recursive:true,force:true,maxRetries:3})
 })
 const repo=fileURLToPath(new URL('../',import.meta.url)),source=join(codex,'.tmp/marketplaces/restart-toolset')
 const cache=join(codex,'plugins/cache/restart-toolset')
 const ids=['turing-design','turing-three-d','turing-development','turing-gamer','turing-keeper','turing-catalog','turing-distill']
 const market=JSON.parse(fs.readFileSync(join(repo,'.agents/plugins/marketplace.json')))
 write(join(source,'.agents/plugins/marketplace.json'),{...market,plugins:market.plugins.filter(p=>ids.includes(p.name))})
 write(join(codex,'config.toml'),'[marketplaces.restart-toolset]\nsource_type="git"\nsource="CaptainRex0428/RestArtToolSet"\n'+
  ids.map(id=>'[plugins."'+id+'@restart-toolset"]\nenabled='+(id!=='turing-design')).join('\n'))
 for(const id of ids){
  const dir=join(repo,'plugins',id),{version}=JSON.parse(fs.readFileSync(join(dir,'.codex-plugin/plugin.json')))
  for(const dest of [join(source,'plugins',id),join(cache,id,version)])fs.cpSync(dir,dest,{recursive:true})
 }
 const third=join(codex,'plugins/cache/third/extra/1.0.0')
 write(join(third,'plugin.json'),{name:'extra',version:'1.0.0'})
 write(join(third,'skills/turing-game-dev/SKILL.md'),'NEVER_RETURN_PRIVATE_CONTENT')
 const verified=featureInventory().rows
 assert.equal(verified.filter(r=>r.file).length,ids.length)
 const view=(mode,opts={})=>localView({verified,view:mode,marketOnly:false,...opts})
 return {home,view,verified,sync}
}
function valid(graph){
 const ids=new Set(graph.nodes.map(n=>n.id))
 assert.ok(graph.edges.every(e=>ids.has(e.from)&&ids.has(e.to)))
 assert.ok(!JSON.stringify(graph).includes('NEVER_RETURN'))
}
test('installed packages, pending slots, helpers, references and explicit tool bindings stay distinct',async t=>{
 const {view,verified}=fixture(t)
 let reads=0
 const opts={mirror:()=>{reads++;throw Error('unavailable')}}
 const base=await view('projects',opts)
 assert.ok(!base.nodes.some(n=>n.kind==='reference'))
 const g=await view('plugins',opts)
 valid(g)
 assert.equal(g.truncated,false)
 assert.equal(reads,0)
 const get=(kind,id)=>g.nodes.find(n=>n.kind===kind&&n.identifier===id)
 const children=(n,label)=>g.edges.filter(e=>e.from===n.id&&e.label===label).map(e=>g.nodes.find(x=>x.id===e.to))
 assert.equal(get('plugin','turing-design').state,'disabled')
 assert.equal(get('direction','design').state,'active')
 assert.deepEqual(children(get('direction','design'),'方向技能').map(n=>n.identifier).sort(),['design-double-diamond','design-method-spatial-review','design-stanford-thinking','turing-design'])
 assert.equal(children(get('direction','three-d'),'方向技能').length,6)
 assert.ok(children(get('direction','three-d'),'方向技能').includes(get('skill','toon-sdf-normal-baker')))
 const ta=children(get('direction','unreal'),'方向技能').map(skill=>skill.identifier)
 assert.equal(ta.filter(key=>key.startsWith('turingta-')).length,13)
 assert.ok(ta.includes('turing-unreal')&&ta.includes('turingta-payload'))
 const solutions=children(get('skill','turingta-payload'),'技能参考').filter(n=>n.kind==='solution')
 assert.deepEqual(solutions.map(n=>n.identifier).sort(),['EYE-003','HAIR-001','SKIN-001'])
 const engineSolutions=children(get('skill','turing-engine-development'),'技能参考').filter(n=>n.kind==='solution')
 assert.deepEqual(engineSolutions.map(n=>n.identifier),['UE-MATERIAL-LABEL-PORT-001'])
 const animationSolutions=children(get('skill','turing-animation-rigging'),'技能参考').filter(n=>n.kind==='solution')
 assert.deepEqual(animationSolutions.map(n=>n.identifier),['CRAYON-001'])
 const animationParents=g.edges.filter(e=>e.label==='技能参考'&&e.to===animationSolutions[0].id)
 assert.deepEqual(animationParents.map(e=>e.from),[get('skill','turing-animation-rigging').id])
 assert.deepEqual(g.nodes.filter(n=>n.kind==='solution').map(n=>n.identifier).sort(),
  ['CRAYON-001','EYE-001','EYE-002','EYE-003','HAIR-001','SKIN-001','UE-MATERIAL-LABEL-PORT-001'])
 const owners={'turingta-route':'turingta-lead','turingta-material':'turingta-assets','turingta-payload':'turingta-render','turingta-transfer':'turingta-review'}
 for(const [skill,agent] of Object.entries(owners)){
  const roles=children(get('skill',skill),'技能参考').filter(n=>n.kind==='agent')
  assert.deepEqual(roles.map(n=>n.identifier),[agent])
 }
 assert.ok(!JSON.stringify(g).includes('你只做只读核验'))
 assert.ok(!JSON.stringify(g).includes('float3('))
 assert.deepEqual(children(get('direction','gameplay'),'方向技能').map(n=>n.label),['turing-game-dev'])
 assert.ok(g.nodes.some(n=>n.kind==='script'))
 assert.ok(g.nodes.some(n=>n.kind==='hook'))
 assert.ok(g.nodes.some(n=>n.kind==='mcp'))
 assert.ok(children(get('skill','turing-keeper'),'技能引用').some(n=>n.label==='keeper-design-distill'))
 assert.equal(get('tool','blender').state,'declared')
 assert.equal(g.nodes.filter(n=>n.kind==='skill'&&n.label==='turing-game-dev').length,2)
 const narrow=await view('plugins',{marketOnly:true})
 assert.equal(narrow.nodes.filter(n=>n.kind==='skill'&&n.label==='turing-game-dev').length,1)
 const docs=await view('knowledge',opts)
 valid(docs)
 assert.equal(reads,1)
 assert.equal(docs.knowledgeStatus,'unavailable')
 assert.ok(docs.nodes.some(n=>n.kind==='reference'))
 assert.ok(docs.nodes.some(n=>n.kind==='solution'&&n.identifier==='SKIN-001'))
 assert.equal(docs.nodes.filter(n=>n.kind==='solution'&&n.identifier==='CRAYON-001').length,1)
 assert.ok(docs.nodes.some(n=>n.kind==='script'))
 const row=verified.find(r=>r.id==='turing-three-d')
 const file=join(path.dirname(row.file),'skill-index.json'),index=JSON.parse(fs.readFileSync(file))
 const item=index.skills.find(s=>s.skillId==='three-d-blender-bridge')
 item.files[0].links[0].path=item.files[1].path='../outside.md'
 item.fingerprint=hash(JSON.stringify(item.files))
 write(file,index)
 const tampered=await view('plugins')
 assert.ok(tampered.truncated)
 assert.ok(!tampered.nodes.some(n=>n.identifier===item.skillId))
 write(join(path.dirname(row.file),'solutions/rendering/Skin/SKIN-001/node-01.hlsl'),'wrong')
 const invalid=await view('plugins')
 assert.ok(invalid.truncated)
 assert.deepEqual(invalid.nodes.filter(n=>n.kind==='solution').map(n=>n.identifier),['UE-MATERIAL-LABEL-PORT-001'])
 valid(tampered)
})
test('public mirror projects latest titles only, exact same-project links and approved local Catalog bindings',async t=>{
 const {view,home,sync}=fixture(t)
 const root=fold(join(home,'work'))
 fs.mkdirSync(root)
 const p={projectId:'sample',sidebarId:'s',linked:true,name:'sample',roots:[root],grants:['knowledge','catalog'],items:[],packages:['turing-catalog']}
 const state={schema:1,revision:1,projects:[p],retired:[],protectedRoots:[root],ambiguousRoots:[]}
 const registry=join(sync,'private/state.json')
 write(registry,state)
 const record={id:'paint',kind:'tool',name:'Painter',author:'Example',license:'MIT',purpose:'NEVER_RETURN_PRIVATE_CONTENT',
  features:['draw'],source:'https://github.com/example/painter',version:'manual'}
 write(catalogFile(root,'sample'),{schema:1,revision:1,items:[{record,reviewed:digest(record),bindings:[{pluginId:'turing-three-d',required:false}]}]})
 function entry(projectId,knowledgeId,title,extra={}){
  const entry=canonicalKnowledge({knowledgeId,title,version:1,summary:'NEVER_RETURN_SUMMARY',body:'NEVER_RETURN_BODY',
   section:'知识库',scenario:'基础能力',assetType:'知识与规范',visibility:'public',validation:'verified',level:'reviewed',...extra},new Date(0).toISOString())
  return {id:contentId(projectId,entry),projectId,entry}
 }
 const one=entry('sample','alpha','old')
 const items=[one,entry('sample','alpha','new',{supersedes:one.id,version:2,related:['beta','gamma'],capabilities:['paint']}),
  entry('sample','beta','second'),entry('other','gamma','third',{capabilities:['paint']})].sort((a,b)=>a.id.localeCompare(b.id))
 write(join(sync,'github-v1/hub.json'),{head:'a'.repeat(40),pending:[],checkedAt:1,items})
 const opts={mirror:()=>readMirror('github-v1',{graph:true}),sync:async op=>op==='private_status'?state:{revision:1}}
 assert.equal(opts.mirror().items.length,3)
 assert.ok(!JSON.stringify(opts.mirror()).includes('NEVER_RETURN'))
 const g=await view('knowledge',opts)
 valid(g)
 assert.equal(g.knowledgeStatus,'stale')
 assert.equal(g.nodes.filter(n=>n.kind==='knowledge').length,3)
 assert.ok(!g.nodes.some(n=>n.label==='old'))
 assert.equal(g.edges.filter(e=>e.label==='知识引用').length,1)
 assert.equal(g.edges.filter(e=>e.label==='能力关联').length,1)
 assert.ok((await view('plugins',opts)).edges.some(e=>e.label==='收录工具'))
 const cfg=profileFor(sync,'https://github.com/example/example.github.io.git','','github')
 const changed=profileFor(sync,'https://github.com/example/other.git','','github')
 let current=cfg
 const manager=knowledgeManager(()=>({version:'0.10.1'}),async op=>{
  assert.equal(op,'git_profile')
  const selected=current
  current=changed
  return {configured:true,...selected}
 })
 await assert.rejects(manager.graph(),/STALE/)
 const hidden=await view('plugins',{...opts,sidebarOnly:true,sidebar:{source:'codex',projects:[]},supplied:{projects:[]}})
 assert.ok(!hidden.nodes.some(n=>n.identifier==='paint'))
 write(join(root,'.codex/config.toml'),'[plugins."turing-catalog@restart-toolset"]\nenabled=false\n')
 assert.ok(!(await view('plugins',opts)).nodes.some(n=>n.identifier==='paint'))
 p.grants=[]
 state.revision++
 write(registry,state)
 const denied=await view('knowledge',opts)
 assert.ok(!denied.edges.some(e=>['知识关联','能力关联','收录工具'].includes(e.label)))
 assert.ok(!(await view('plugins',opts)).nodes.some(n=>n.identifier==='paint'))
})

test('Distill metadata requires a selected authorized project and exact capability ID',async t=>{
 const {view,sync,home}=fixture(t)
 const root=fold(join(home,'project'))
 fs.mkdirSync(root)
 const p={projectId:'sample',sidebarId:'s',linked:true,name:'sample',roots:[root],grants:['knowledge','distill'],items:[],packages:['turing-distill']}
 const state={schema:1,revision:1,projects:[p],retired:[],protectedRoots:[root],ambiguousRoots:[]}
 const registry=join(sync,'private/state.json')
 write(registry,state)
 const calls=[]
 const opts={sync:async op=>op==='private_status'?state:{revision:1},distill:async(op,args)=>{
  calls.push([op,args])
  return {projectId:p.projectId,nodes:[{head:true,id:'cap',kind:'skill',label:'Human-readable name',identifier:'brush'}],edges:[]}
 },mirror:async()=>({status:'ready',items:[{projectId:'sample',knowledgeId:'article',title:'Article',version:1,
  section:'知识库',related:[],capabilities:['brush']}]})}
 const first=await view('knowledge',opts)
 assert.equal(calls.length,0)
 assert.ok(!first.edges.some(e=>e.label==='能力关联'))
 const lineage=first.nodes.find(n=>n.identifier==='sample').id
 const loaded=await view('knowledge',{...opts,lineage})
 valid(loaded)
 assert.deepEqual(calls,[['status',{projectId:'sample',root}]])
 assert.equal(loaded.edges.filter(e=>e.label==='能力关联').length,1)
 p.grants=['knowledge']
 state.revision++
 write(registry,state)
 const denied=await view('knowledge',{...opts,lineage})
 assert.equal(calls.length,1)
 assert.ok(!denied.nodes.some(n=>n.identifier==='brush'))
})

test('tampered agent content and unowned files cannot add a role to the plugin view',async t=>{
 const {view,verified}=fixture(t)
 const dir=path.dirname(verified.find(r=>r.id==='turing-three-d').file)
 const role=join(dir,'skills/turingta-route/references/agent-templates/turingta-lead/v1.toml.txt')
 fs.appendFileSync(role,'UNTRUSTED_TEXT')
 const bad=await view('plugins')
 assert.ok(bad.truncated)
 assert.ok(!bad.nodes.some(n=>n.identifier==='turingta-lead'))
 assert.ok(!JSON.stringify(bad).includes('UNTRUSTED_TEXT'))
 assert.equal(bad.nodes.filter(n=>n.kind==='agent'&&n.identifier?.startsWith('turingta-')).length,3)
 const file=join(dir,'skill-index.json'),idx=JSON.parse(fs.readFileSync(file))
 const item=idx.skills.find(x=>x.skillId==='turingta-material')
 const fake=item.files.find(f=>f.template)
 fake.template.name='bogus'
 item.fingerprint=hash(JSON.stringify(item.files))
 write(file,idx)
 const next=await view('plugins')
 assert.ok(next.truncated)
 assert.ok(!next.nodes.some(n=>n.identifier==='bogus'||n.identifier==='turingta-assets'))
})
