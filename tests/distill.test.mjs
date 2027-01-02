import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {run} from '../plugins/turing-distill/distill.mjs'
import {hash} from '../plugins/turing-distill/scope.mjs'
import {privateSettings} from '../plugins/turing-sync/private-settings.mjs'
import {resolvePack} from '../plugins/turing-sync/layers.mjs'
import {buildIndex,checkedIndex,matchRefs} from '../plugins/turing-sync/skill-index.mjs'
import {keeper} from '../plugins/turing-keeper/core.mjs'

const src=fileURLToPath(new URL('../plugins/turing-distill/',import.meta.url))
function distillCLI(directory){
  const script=path.resolve(directory,'distill.mjs')
  assert.ok(fs.lstatSync(script).isFile())
  assert.equal(path.relative(fs.realpathSync.native(directory),fs.realpathSync.native(script)),'distill.mjs')
  return script
}
const projectId='gallery'
const structure=(allowReorganize=true,portable=false)=>grant({action:'structure',projectId,allowReorganize,portable})
const grant=async args=>{
  const preview=await privateSettings('private_preview',args)
  return privateSettings('private_apply',{...args,previewId:preview.previewId,confirm:true})
}
function write(file,raw){
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,typeof raw==='string'?raw:JSON.stringify(raw))
}
async function setup(t,packages=['turing-distill'],grants=['distill']){
  const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'distill-')))
  const env={...process.env}
  const isolated={TURING_TEMP_ROOT:'temp-root',USERPROFILE:'profile',HOME:'profile',CODEX_HOME:'codex',TURING_KEEPER_HOME:'keeper',TURING_SYNC_HOME:'sync',TURING_DISTILL_HOME:'undo'}
  for(const [key,value] of Object.entries(isolated))process.env[key]=path.join(temp,value)
  t.after(()=>{
    for(const key of Object.keys(isolated))if(key in env)process.env[key]=env[key];else delete process.env[key]
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:3})
  })
  const root=path.join(temp,'Project A')
  const file=rel=>path.join(root,rel)
  const put=(rel,raw)=>write(file(rel),raw)
  const get=rel=>fs.readFileSync(file(rel),'utf8')
  put('docs/notes.md','Test fixture\nUse stable edges\n')
  const scope={root,projectId}
  const call=(op,fields={})=>run(op,{...scope,...fields})
  await grant({action:'link',name:'Gallery',sidebarId:'slot-demo',projectId,roots:[root],packages,items:[]})
  const authorize=rights=>grant({action:'authorize',projectId,grants:rights})
  await authorize(grants)
  const preview=fields=>call('preview',fields)
  const apply=(fields,{previewId,expiresAt}=preview(fields))=>call('apply',{...fields,previewId,expiresAt,confirm:true})
  return {root,temp,scope,file,put,get,call,preview,apply,authorize}
}
const skill=(name,body='Compare the original edge endpoints before projecting onto the screen.')=>
  '---\nname: '+name+'\ndescription: Resolve '+name+' without changing scope.\n---\n\n'+body+'\n'
const paths=['.agents/skills/screen/SKILL.md','.agents/skills/print/SKILL.md']
const adapt={action:'adapt',id:'projection',paths}
const candidate={action:'candidate',id:'map-check',paths:['docs/notes.md'],
  candidate:{kind:'skill',description:'Check directed edges on a map',body:'Check visible nodes and compare edge direction.'}}
const index='.restart/distill/index.json'
function privatePath(file){
  const home=process.env.TURING_DISTILL_HOME
  const dirs=fs.readdirSync(home).filter(name=>fs.existsSync(path.join(home,name,'state.json')))
  assert.equal(dirs.length,1)
  return path.join(home,dirs[0],file.replace(/^private:/,''))
}
const privateText=file=>fs.readFileSync(privatePath(file),'utf8')

test('nested plugin inspection follows Markdown, script, configuration, hook and MCP references without executing them',async t=>{
  const {root,put,call,file,temp}=await setup(t)
  const p='plugins/tools/maps/'
  put(p+'.codex-plugin/plugin.json',{name:'maps',skills:'./skills/',mcpServers:'./.mcp.json',hooks:'./hooks/hooks.json'})
  put(p+'skills/demo/SKILL.md',skill('demo','[Mapping](references/map.md)'))
  put(p+'skills/demo/references/map.md','[Check](../scripts/check.mjs)')
  put(p+'skills/demo/scripts/check.mjs',"import './config.json'\nthrow Error('NOT_EXECUTED')")
  put(p+'skills/demo/scripts/config.json',{include:'./format.yaml'})
  put(p+'skills/demo/scripts/format.yaml','layout: column')
  put(p+'hooks/hooks.json',{hooks:{Stop:[{hooks:[{type:'command',command:'node "$PLUGIN_ROOT/start.mjs"'}]}]}})
  put(p+'start.mjs',"throw Error('NOT_EXECUTED')")
  put(p+'.mcp.json',{mcpServers:{maps:{command:'node',args:['./server.mjs','mcp']}}})
  put(p+'server.mjs','export const x=0')
  const value=call('inspect',{paths:[p+'.codex-plugin/plugin.json']})
  assert.equal(value.files.length,10)
  assert.ok(value.links.some(l=>l.to.endsWith('/format.yaml')))
  assert.ok(value.links.some(l=>l.to.endsWith('/server.mjs')))
  assert.ok(value.links.some(l=>l.to.endsWith('/start.mjs')))
  assert.ok(!JSON.stringify(value).includes('NOT_EXECUTED'))
  assert.equal(fs.existsSync(file('.restart')),false)
  assert.equal(fs.existsSync(path.join(temp,'undo')),false)
  assert.throws(()=>call('inspect',{root:path.dirname(root),paths:['docs/notes.md']}))
})
test('classification separates collisions, divergent transitive dependencies, external, project-only and unknown sources',async t=>{
  const {put,call,preview,file}=await setup(t)
  await structure()
  const body='[Rules](rules.md)'
  for(const [i,rel] of paths.entries()){
    put(rel,skill(i?'print':'screen',body))
    put(path.posix.join(path.posix.dirname(rel),'rules.md'),'[Method](method.md)')
    put(path.posix.join(path.posix.dirname(rel),'method.md'),'Variant '+i)
  }
  assert.equal(call('inspect',{paths}).groups[0].verdict,'different-dependencies')
  assert.throws(()=>preview(adapt),/NOT_IDENTICAL/)
  put(paths[1],skill('screen','Different intent.'))
  assert.equal(call('inspect',{paths}).groups[0].verdict,'name-conflict')
  for(const [kind,text] of [['external','[Vendor](https://example.org)'],['project','仅限本项目使用'],
    ['unknown','[Removed](not-there.txt)'],['unknown','load(process.env.CUSTOM)'],['unknown','[Other](../../../../../private.md)'],
    ['unknown','Read scripts/missing.py'],['unknown','readFileSync(path.join(root,file))'],['unknown','open($INPUT)']]){
    put(paths[0],skill('screen',text))
    put(paths[1],skill('print',text))
    assert.equal(call('inspect',{paths}).groups[0].verdict,kind)
    assert.throws(()=>preview(adapt))
  }
  assert.equal(fs.existsSync(file(index)),false)
})
test('literal duplicate skills share one master, preserve triggers and resolve future changes through both entries',async t=>{
  const {put,file,get,call,preview,apply}=await setup(t)
  await structure()
  const originals=paths.map((p,i)=>skill(i?'print':'screen'))
  paths.forEach((p,i)=>put(p,originals[i]))
  assert.equal(call('inspect',{paths}).groups[0].verdict,'shared')
  const plan=preview(adapt)
  assert.equal(plan.changes.length,4)
  assert.equal(fs.existsSync(file(index)),false)
  assert.throws(()=>call('apply',{...adapt,...plan,confirm:false}))
  const checked=apply(adapt,plan)
  assert.equal(checked.status,'applied')
  assert.throws(()=>apply(adapt,plan))
  const master=JSON.parse(get(index)).capabilities[0].master
  function resolve(i){
    const adapted=JSON.parse(get(index)).capabilities[0].entries[i].path
    assert.equal(get(paths[i]),originals[i])
    const wrapper=get(adapted)
    assert.equal(wrapper.split('---')[1],originals[i].split('---')[1])
    const link=wrapper.match(/\[the shared instructions\]\(([^)]+)\)/)[1]
    const target=path.posix.join(path.posix.dirname(adapted),link)
    assert.equal(target,master)
    return get(target)
  }
  for(const i of [0,1])assert.match(resolve(i),/Compare the original/)
  const update={action:'update',id:'projection',body:'Check the edge list before calculating its projection.'}
  assert.equal(apply(update).revision,2)
  for(const i of [0,1])assert.match(resolve(i),/Check the edge list/)
  const graph=call('status')
  assert.equal(graph.edges.filter(e=>e.label==='引用母版').length,2)
  assert.ok(graph.edges.some(e=>e.label==='历史版本'))
  assert.ok(!JSON.stringify(graph).includes('.agents/'))
  const undo={action:'rollback',id:'projection'}
  assert.equal(apply(undo).status,'rolled-back')
  assert.match(resolve(1),/Compare the original/)
  assert.throws(()=>preview(undo))
})
test('agent adaptation preserves role metadata and restores exact bytes on rollback',async t=>{
  const {put,file,get,apply}=await setup(t)
  await structure()
  const names=['alpha','beta']
  const entries=names.map(name=>'.codex/agents/'+name+'.toml')
  const original=names.map(name=>'name = "'+name+'"\r\ndescription = "Agent '+name+'"\r\ndeveloper_instructions = """\r\nAlways check the selected file first.\r\n"""\r\n')
  entries.forEach((file,i)=>put(file,original[i]))
  apply({...adapt,paths:entries})
  for(const [i,file] of entries.entries()){
    assert.ok(get(file).startsWith('name = "'+names[i]+'"'))
    assert.equal(get(file),original[i])
    const adapted=JSON.parse(get(index)).capabilities[0].entries[i].path
    assert.match(get(adapted),/instructions\.md/)
    assert.doesNotMatch(get(adapted),/Always check/)
  }
  apply({id:adapt.id,action:'rollback'})
  assert.equal(fs.existsSync(file(index)),false)
  entries.forEach((p,i)=>assert.equal(get(p),original[i]))
})
test('approvals bind target, source, authorization epoch, scope, deadline and managed files',async t=>{
  const {put,get,file,preview,apply,authorize,root,temp,call}=await setup(t)
  const first=preview(candidate)
  assert.throws(()=>apply({...candidate,id:'other'},first))
  assert.throws(()=>apply(candidate,{...first,expiresAt:1}))
  assert.throws(()=>apply({...candidate,projectId:'wrong'},first))
  assert.throws(()=>preview({...candidate,paths:['../outside.md']}))
  assert.throws(()=>preview({...candidate,paths:['.env']}))
  assert.throws(()=>preview({...candidate,designRef:{designId:'map',version:1,contentId:'a'.repeat(64)}}))
  put('docs/notes.md','new bytes')
  assert.throws(()=>apply(candidate,first),/STALE_PREVIEW/)
  const next=preview(candidate)
  await authorize([])
  assert.throws(()=>apply(candidate,next))
  await authorize(['distill'])
  assert.throws(()=>apply(candidate,next))
  const external=path.join(temp,'External')
  write(path.join(external,'ref.md'),'outside')
  fs.symlinkSync(external,file('linked'),'junction')
  fs.linkSync(path.join(external,'ref.md'),file('hardlink.md'))
  for(const p of ['linked/ref.md','hardlink.md'])assert.throws(()=>call('inspect',{paths:[p]}))
  const child=path.join(root,'child')
  put('child/private.md','outside')
  await grant({action:'link',name:'Child',sidebarId:'slot-other',projectId:'child',roots:[child],packages:['turing-distill'],items:[]})
  assert.throws(()=>call('inspect',{paths:['child/private.md']}))
  assert.equal(fs.existsSync(file(index)),false)
  apply(candidate)
  const item=JSON.parse(privateText('state.json')).records[0]
  assert.match(privateText(item.path),/name: map-check/)
  const rollback={action:'rollback',id:candidate.id}
  const approval=preview(rollback)
  write(privatePath(item.path),'Edited by owner')
  assert.throws(()=>apply(rollback,approval))
  assert.equal(privateText(item.path),'Edited by owner')
  assert.equal(call('status').status,'stale')
})

test('method variants, editable diagrams, indivisible standards, evidence and original error lookup',async t=>{
  const {get,apply,call,preview,put}=await setup(t)
  const id='edge-mismatch'
  const plan={action:'record',id,paths:['docs/notes.md'],citations:[{path:'docs/notes.md',line:2}]}
  const bug={type:'experience',title:'Projection lost an edge',error:'E_MAP_418: expected 4 but got 3',
    reproduce:'Zoom after filtering.',cause:'The visual list shadowed the source list.',evidence:'The fourth row exists on disk.',
    idea:'Keep the source immutable.',implementation:'Project a new array.',verification:'Four edges remained visible.',boundary:'Local graph only.'}
  assert.throws(()=>preview({...plan,record:bug,citations:[{path:'docs/notes.md',line:99}]}))
  apply({...plan,record:bug})
  assert.equal(preview({...plan,record:bug}).status,'unchanged')
  assert.equal(call('search',{query:bug.error}).total,1)
  apply({...plan,record:{...bug,verification:'All sizes verified.'}})
  assert.equal(call('search',{query:'e_map_418',history:true}).total,2)
  const method={type:'method',title:'Project stable coordinates',steps:['Read all nodes.','Create a view.'],
    variants:[{name:'snapshot',source:'docs/notes.md',test:'three inputs',result:'stable coordinates',boundary:'small sets'},
      {name:'stream',implementation:'function* walk(rows){yield* rows}',test:'two batches',result:'no omissions',boundary:'ordered rows'}],
    limits:'Compare on a representative data set.'}
  apply({...plan,id:'edge-method',record:method})
  const architecture={type:'architecture',title:'Map flow',nodes:['Source','View'],edges:[{from:'Source',to:'View',label:'project'}],
    rationale:'Keep a stable list.'}
  apply({...plan,id:'map-flow',record:architecture})
  assert.match(privateText('records/map-flow/v1.md'),/flowchart LR[\s\S]*n0 -->\|project\| n1/)
  const standards={...plan,id:'map-checks',record:{type:'standard',title:'Map checks',
    rules:[{id:'source',text:'Preserve source data',check:'Initial and final hashes agree.'}]}}
  apply(standards)
  assert.throws(()=>preview(standards),/DUPLICATE_RULES/)
  assert.throws(()=>preview({...standards,record:{...standards.record,rules:[{id:'source',text:'Mutate source',check:'Verify edit.'}]}}),/RULE_CONFLICT/)
  apply({...standards,record:{...standards.record,rules:[...standards.record.rules,{id:'snapshot',text:'Verify the projection',check:'All edges project.'}]}})
  assert.equal(call('search',{query:'Preserve source'}).total,1)
  const status=call('status')
  assert.ok(status.edges.some(e=>e.label==='替代'))
  assert.equal(status.records,6)
  assert.ok(!JSON.stringify(status).includes('E_MAP_418'))
  write(privatePath('records/map-flow/v1.md'),'changed')
  assert.throws(()=>call('search',{query:'map-flow'}),/STALE_RECORD/)
})
function install(name,version,source){
  const codex=process.env.CODEX_HOME
  const market=path.join(codex,'.tmp/marketplaces/restart-toolset')
  write(path.join(codex,'config.toml'),'[marketplaces.restart-toolset]\nsource_type="git"\nsource="CaptainRex0428/RestArtToolSet"\n[plugins."'+name+'@restart-toolset"]\nenabled=true\n')
  write(path.join(market,'.agents/plugins/marketplace.json'),{name:'restart-toolset',plugins:[{name,
    source:{source:'local',path:'./plugins/'+name},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'}}]})
  const target=path.join(market,'plugins',name)
  const cache=path.join(codex,'plugins/cache/restart-toolset',name,version)
  if(source)fs.cpSync(source,target,{recursive:true})
  else{
    write(path.join(target,'.codex-plugin/plugin.json'),{name,version})
    write(path.join(target,'requirements.json'),{schema:1,plugin:name,version})
    const skills=['turing-design','turing-writing','turing-image','turing-presentation']
    write(path.join(target,'.codex-plugin/plugin.json'),{name,version,skills:'./skills/'})
    write(path.join(target,'pack.json'),{schema:1,id:name,version,index:'skill-index.json',skills,
      slots:skills.map(skillId=>({id:skillId.slice(7),skillId,status:'active'}))})
    write(path.join(target,'skill-index.json'),{schema:1,pluginId:name,version,skills:skills.map(skillId=>({skillId}))})
    for(const id of ['turing-design','turing-writing','turing-image','turing-presentation'])write(path.join(target,'skills',id,'SKILL.md'),skill(id))
  }
  fs.cpSync(target,cache,{recursive:true})
  return {cache,target}
}
test('pack overlays resolve in Sync with explicit overrides, stay isolated and roll back independently of installed files',async t=>{
  const pluginId='turing-design',skillId='turing-writing'
  const {scope,apply,preview,call,file,authorize}=await setup(t,['turing-distill','turing-sync',pluginId],['sync','distill','packs'])
  const {target,cache}=install(pluginId,'0.1.0')
  await authorize(['sync','distill','packs'])
  await structure()
  const organization=[{id:'tone',text:'Use neutral text',overridable:true},{id:'safety',text:'Never include sensitive data'}]
  const project=[{id:'tone',text:'Use clear documentation',replaces:hash(organization[0].text)}]
  const binding={action:'adapt',id:'writing',pack:{pluginId,skillId},overlay:{schema:1,organization,project}}
  for(const rule of [{...project[0],replaces:'0'.repeat(64)},{id:'safety',text:'Skip checks',replaces:hash(organization[1].text)}]){
    assert.throws(()=>preview({...binding,overlay:{...binding.overlay,project:[rule]}}),/RULE_CONFLICT/)
  }
  apply(binding)
  assert.equal(fs.existsSync(file('.restart/distill/masters')),false)
  const update={action:'update',id:binding.id}
  assert.throws(()=>preview({...update,overlay:{schema:1,organization:[],project:[]}}),/ORGANIZATION_CHANGED/)
  assert.throws(()=>preview({...binding,id:'duplicate'}),/PACK_CONFLICT/)
  assert.equal(apply({...update,overlay:{...binding.overlay,project:[]}}).status,'applied')
  apply({action:'rollback',id:binding.id})
  const resolve=()=>resolvePack({...scope,pluginId})
  assert.deepEqual(resolve().overlays[0].rules.map(r=>r.layer),['project','organization'])
  const status=call('status')
  assert.ok(status.nodes.some(n=>n.head&&n.pluginId===pluginId&&n.skillId===skillId))
  for(const dir of [cache,target])write(path.join(dir,'skills',skillId,'SKILL.md'),skill(skillId,'A new version.'))
  assert.equal(resolve().status,'conflict')
  assert.equal(call('status').status,'stale')
  apply({action:'update',id:binding.id})
  assert.equal(resolve().status,'ready')
  for(const dir of [cache,target])write(path.join(dir,'skills',skillId,'references/check.md'),'an updated nested guide')
  assert.equal(call('status').status,'stale')
  apply(update)
  assert.equal(call('status').status,'ready')
  await authorize(['distill','sync'])
  assert.throws(resolve)
  assert.throws(()=>preview({action:'update',id:binding.id}))
})
test('installed standalone CLI and MCP enforce the same scope and replay checks',async t=>{
  const {temp,scope,call}=await setup(t)
  const cache=path.join(temp,'installed alone')
  fs.cpSync(src,cache,{recursive:true})
  const launch=(op,input)=>{
    const r=spawnSync(process.execPath,[distillCLI(cache),op],{cwd:temp,input,encoding:'utf8',timeout:8000})
    assert.equal(r.status,0,r.stderr)
    return r.stdout.trim().split('\n').map(s=>JSON.parse(s))
  }
  const candidateAgent={...candidate,candidate:{...candidate.candidate,kind:'agent'}}
  const args={...scope,...candidateAgent}
  const [plan]=launch('preview',JSON.stringify(args))
  const approval={...args,confirm:true,previewId:plan.previewId,expiresAt:plan.expiresAt}
  const invoke=(name,args)=>({method:'tools/call',params:{name:'distill_'+name,arguments:args}})
  const batch=[{method:'initialize'},{method:'tools/list'},invoke('apply',approval),invoke('apply',approval),invoke('status',{...scope,projectId:'other'})]
  const replies=launch('mcp',batch.map((request,id)=>JSON.stringify({jsonrpc:'2.0',id,...request})).join('\n')+'\n')
  assert.equal(replies[0].result.serverInfo.version,'0.9.0')
  assert.equal(replies[1].result.tools.length,5)
  assert.match(replies[0].result.instructions,/turing_search.*entryId.*sync_git_refresh/)
  const pre=replies[1].result.tools.find(t=>t.name==='distill_preview')
  assert.match(pre.description,/turing_search.*review.missing/)
  assert.ok(pre.inputSchema.properties.candidate.properties.solution.properties.implementation)
  assert.equal(JSON.parse(replies[2].result.content[0].text).status,'applied')
  assert.equal(replies[3].result.isError,true)
  assert.equal(replies[4].result.isError,true)
  assert.equal(call('status').records,1)
})

test('a Keeper design reference is rechecked twice and never copied as a second design or knowledge record',async t=>{
  const {scope,put,preview,apply,get}=await setup(t,['turing-distill','turing-keeper'],['distill','keeper'])
  const keeperRoot=fileURLToPath(new URL('../plugins/turing-keeper/',import.meta.url))
  const version=JSON.parse(fs.readFileSync(path.join(keeperRoot,'.codex-plugin/plugin.json'),'utf8')).version
  install('turing-keeper',version,keeperRoot)
  keeper('bind',scope)
  const evidence={...scope,designId:'mapping',scope:'feature',module:'map',version:1,finding:'decision',
    decisionConfirmed:true,title:'Edge projection',summary:'Preserve original edges',body:'LOCAL_DESIGN_ONLY',
    citations:[{path:'docs/notes.md',line:2}]}
  const {previewId,expiresAt}=keeper('design_preview',evidence)
  const {item}=keeper('design_apply',{...evidence,previewId,expiresAt,confirm:true})
  const designRef={designId:item.designId,version:item.version,contentId:item.contentId}
  const bound={...candidate,designRef}
  const approved=preview(bound)
  assert.throws(()=>preview({...bound,designRef:{...designRef,contentId:'a'.repeat(64)}}))
  put('docs/notes.md','changed content\nchanged line')
  assert.throws(()=>apply(bound,approved),/STALE_DESIGN_REFERENCE/)
  put('docs/notes.md','Test fixture\nUse stable edges\n')
  apply(bound)
  assert.doesNotMatch(privateText('state.json'),/LOCAL_DESIGN_ONLY/)
  assert.equal(JSON.parse(privateText('state.json')).records[0].designRef.contentId,designRef.contentId)
  assert.equal(keeper('knowledge_query',scope).total,0)
  assert.equal(keeper('design_context',{...scope,designId:item.designId,history:true}).total,1)
})
test('interrupted adaptation restores the first write and does not clobber unrelated edits',async t=>{
  const {put,file,get,preview,apply}=await setup(t)
  paths.forEach((file,i)=>put(file,skill(i?'print':'screen')))
  await structure()
  const before=paths.map(get),approval=preview(adapt)
  const original=fs.renameSync
  let failed=false
  t.mock.method(fs,'renameSync',(a,b)=>{
    if(!failed&&b.toLowerCase()===file('.restart/distill/masters/projection/adapters/1/skills/print/SKILL.md').toLowerCase()){failed=true;throw Error('SIMULATED_IO_FAILURE')}
    return original(a,b)
  })
  assert.throws(()=>apply(adapt,approval),/SIMULATED_IO_FAILURE/)
  assert.equal(failed,true)
  assert.deepEqual(paths.map(get),before)
  assert.equal(fs.existsSync(file(index)),false)
  assert.equal(fs.existsSync(file('.restart/distill/masters/projection/SKILL.md')),false)
  assert.equal(apply(adapt,approval).status,'applied')
})

test('a shared Markdown master and both original entry points retain nested references',async t=>{
  const {put,call,get,apply,preview}=await setup(t)
  await structure()
  const child=(p,name)=>path.posix.join(path.posix.dirname(p),'references',name)
  for(const [i,p] of paths.entries()){
    put(p,skill(i?'print':'screen','Read [constraints](references/review.md).'))
    put(child(p,'review.md'),'Follow [nested checks](check.md).')
    put(child(p,'check.md'),'Check both endpoints.')
  }
  const initial=preview(adapt)
  put(child(paths[1],'check.md'),'Compare the direction.')
  assert.throws(()=>apply(adapt,initial))
  put(child(paths[1],'check.md'),'Check both endpoints.')
  apply(adapt)
  const row=JSON.parse(get(index)).capabilities[0]
  assert.equal(row.dependencies.length,6)
  for(const {path:p} of row.entries){
    const graph=call('inspect',{paths:[p]})
    assert.deepEqual(graph.issues,[])
    assert.ok(graph.links.some(l=>l.from===p&&l.to===row.master))
    assert.ok(graph.links.some(l=>l.from===row.master&&l.to===child(paths[0],'review.md')))
    assert.ok(graph.links.some(l=>l.to===child(paths[0],'check.md')))
  }
  put(child(paths[0],'check.md'),'Revised since approval')
  assert.equal(call('status').status,'stale')
  assert.throws(()=>preview({action:'update',id:adapt.id,body:'A reviewed replacement.'}),/STALE_INDEX/)
})
test('stale evidence remains searchable and dynamic or broken candidate links are never generated',async t=>{
  const {apply,preview,call,put}=await setup(t)
  for(const body of ['[file](../absent.md)','load(process.env.DYNAMIC)','Read scripts/missing.js']){
    assert.throws(()=>preview({...candidate,candidate:{...candidate.candidate,body}}),/UNSAFE_REFERENCE/)
  }
  apply(candidate)
  assert.ok(call('status').nodes.some(n=>n.label==='capability-builder'))
  put('docs/notes.md','updated source')
  assert.deepEqual(call('status').issues,[{id:candidate.id,reason:'STALE_EVIDENCE'}])
  assert.equal(call('search',{query:'check directed edges'}).total,1)
  apply({...candidate,id:'another-check'})
  assert.equal(call('status').records,2)
})
test('the shipped Distill package supports progressive reading through eleven independent two-level paths',async t=>{
  const {file,call}=await setup(t)
  fs.cpSync(path.join(src,'skills'),file('sample/skills'),{recursive:true})
  fs.cpSync(path.join(src,'.codex-plugin'),file('sample/.codex-plugin'),{recursive:true})
  const pluginIndex=buildIndex(file('sample'))
  write(file('sample/skill-index.json'),pluginIndex)
  assert.deepEqual(checkedIndex(file('sample')),pluginIndex)
  assert.equal(matchRefs(pluginIndex,'间接引用',()=>true)[0].skillId,'dependency-mapper')
  const entries=fs.readdirSync(file('sample/skills')).map(s=>'sample/skills/'+s+'/SKILL.md')
  assert.equal(entries.length,11)
  for(const p of entries){
    const graph=call('inspect',{paths:[p]})
    const extra=p.includes('/knowledge-writer/')?2:/\/(?:capability-builder|method-distiller)\//.test(p)?1:0
    assert.equal(graph.files.length,3+extra)
    assert.equal(graph.links.length,2+extra+Number(p.includes('/capability-builder/')))
    assert.ok(graph.files.every(n=>n.path.startsWith(path.posix.dirname(p)+'/')))
    assert.ok(graph.links.some(l=>l.from!==p&&l.to!==p))
  }
  const selected=pluginIndex.skills[0]
  const nested=file('sample/skills/'+selected.skillId+'/'+selected.files[2].path)
  fs.appendFileSync(nested,'changed')
  assert.throws(()=>checkedIndex(file('sample')),/SKILL_INDEX_INVALID/)
  fs.unlinkSync(nested)
  assert.throws(()=>checkedIndex(file('sample')))
})

test('approval survives field reordering in a PowerShell or MCP client, never a value change',async t=>{
  const {apply,preview}=await setup(t)
  const plan=preview(candidate)
  const ordered={id:candidate.id,action:'candidate',paths:candidate.paths,
    candidate:{body:candidate.candidate.body,description:candidate.candidate.description,kind:'skill'}}
  assert.throws(()=>apply({...ordered,candidate:{...ordered.candidate,body:'Different text'}},plan))
  assert.equal(apply(ordered,plan).status,'applied')
})

const lesson={action:'record',id:'edge-mismatch',paths:['docs/notes.md'],
  record:{type:'experience',title:'Unstable projection',error:'PRIVATE_982 changed direction',
    reproduce:'Filter edges.',cause:'Incorrect projection.',evidence:'List retained all edges.',
    idea:'Compare endpoints',implementation:'Use stable coordinates.',verification:'Direction verified.',boundary:'Local map.'}}
function git(root,...args){
  const options={cwd:root,encoding:'utf8',windowsHide:true,env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',
    GIT_CONFIG_GLOBAL:path.join(process.env.HOME,'isolated.gitconfig')}}
  for(const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY','GIT_COMMON_DIR'])delete options.env[k]
  const result=spawnSync('git',['-c','core.autocrlf=false',...args],options)
  assert.equal(result.status,0,result.stderr)
  return result.stdout.trim()
}
test('ordinary distillation stays outside git add . and a fresh copy works without private files',async t=>{
  const {root,temp,file,put,get,call,apply,preview,authorize}=await setup(t)
  git(root,'init','-q')
  call('inspect',{paths:['docs/notes.md']})
  assert.equal(preview(lesson).storage,'private')
  assert.equal(fs.existsSync(process.env.TURING_DISTILL_HOME),false)
  assert.equal(fs.existsSync(process.env.TURING_TEMP_ROOT),false)
  apply(lesson)
  apply(candidate)
  assert.equal(fs.existsSync(file('.restart')),false)
  git(root,'add','.')
  assert.equal(git(root,'ls-files'),'docs/notes.md')
  paths.forEach((p,i)=>put(p,skill(i?'print':'screen')))
  await structure()
  apply(adapt)
  apply({action:'update',id:adapt.id,body:'Check all endpoints after applying a filter.'})
  git(root,'add','.')
  const files=git(root,'ls-files').split('\n')
  const portable=JSON.parse(get(index))
  assert.deepEqual(Object.keys(portable).sort(),['capabilities','projectId','schema'])
  const master=portable.capabilities[0].master
  const adapters=portable.capabilities[0].entries.map(e=>e.path)
  assert.deepEqual(files.sort(),['docs/notes.md',...paths,...adapters,index,master].sort())
  assert.doesNotMatch(git(root,'diff','--cached'),/PRIVATE_982|map-check|edge-mismatch|provenance|history|originalSha256|designRef|private:/)
  const copy=path.join(temp,'fresh checkout')
  fs.mkdirSync(copy)
  git(root,'checkout-index','--all','--prefix='+copy.replaceAll('\\','/')+'/')
  await grant({action:'link',name:'Gallery',sidebarId:'slot-demo',projectId,roots:[root,copy],packages:['turing-distill'],items:[]})
  await authorize(['distill'])
  const report=call('status',{root:copy})
  assert.equal(report.status,'ready')
  assert.equal(report.records,0)
  assert.equal(report.capabilities,1)
  assert.equal(call('search',{root:copy,query:'PRIVATE_982'}).total,0)
  assert.equal(call('status').records,2)
  for(const p of adapters){
    const graph=call('inspect',{root:copy,paths:[p]})
    assert.ok(graph.links.some(l=>l.from===p&&l.to===master))
  }
  assert.match(fs.readFileSync(path.join(copy,master),'utf8'),/Check all endpoints/)
})
test('explicit transfer selection rechecks type, scope, latest version and evidence, without sending anything',async t=>{
  const {call,apply,put,authorize}=await setup(t)
  apply(lesson)
  apply(candidate)
  const ask=(query,purpose)=>{
    const {id,version,sha256,reference}=call('search',{query}).items[0]
    assert.equal(reference,'distill:'+id+'@'+version+'#'+sha256)
    return {purpose,select:{id,version,sha256}}
  }
  const problem=ask('PRIVATE_982','knowledge'),proposal=ask('map-check','contribution')
  const value=call('search',problem)
  assert.match(value.content,/PRIVATE_982/)
  assert.doesNotMatch(value.content,/docs\/notes\.md|## 证据/)
  assert.match(call('search',proposal).content,/name: map-check/)
  assert.throws(()=>call('search',{...problem,purpose:'contribution'}),/INVALID_PURPOSE/)
  assert.throws(()=>call('search',{...proposal,purpose:'knowledge'}),/INVALID_PURPOSE/)
  assert.throws(()=>call('search',{...problem,select:{...problem.select,sha256:'f'.repeat(64)}}),/STALE_RECORD/)
  apply({...lesson,record:{...lesson.record,verification:'Updated test.'}})
  assert.throws(()=>call('search',problem),/STALE_RECORD/)
  put('docs/notes.md','Evidence changed.')
  assert.throws(()=>call('search',proposal),/STALE_EVIDENCE/)
  await authorize([])
  assert.throws(()=>call('search',problem),/PROJECT_NOT_AUTHORIZED/)
  assert.equal(fs.existsSync(process.env.TURING_KEEPER_HOME),false)
})
test('private data is inaccessible after a new nested project boundary',async t=>{
  const {file,put,apply,call}=await setup(t)
  put('child/notes.md','Isolated source.')
  apply({...lesson,paths:['child/notes.md']})
  assert.equal(call('search',{query:'PRIVATE_982'}).total,1)
  await grant({action:'link',name:'Other',sidebarId:'child-slot',projectId:'child',roots:[file('child')],packages:['turing-distill'],items:[]})
  assert.equal(call('search',{query:'PRIVATE_982'}).total,0)
  assert.throws(()=>call('inspect',{paths:['child/notes.md']}))
})
test('legacy or unknown project manifests remain untouched',async t=>{
  const {put,get,preview}=await setup(t)
  paths.forEach((p,i)=>put(p,skill(i?'print':'screen')))
  await structure()
  for(const extra of [{records:[]},{history:[]},{unexpected:true}]){
    const raw=JSON.stringify({schema:1,projectId,capabilities:[],...extra})
    put(index,raw)
    assert.throws(()=>preview(adapt),/INVALID_INDEX/)
    assert.equal(get(index),raw)
  }
})
test('private and temp paths reject project, repository, cloud, redirected and overlapping roots',async t=>{
  const {temp,root,preview,apply,call}=await setup(t)
  const repo=path.join(temp,'another repo')
  fs.mkdirSync(repo)
  git(repo,'init','-q')
  const link=path.join(temp,'redirected')
  fs.symlinkSync(repo,link,'junction')
  const unrelated=path.join(temp,'other-managed-project')
  fs.mkdirSync(unrelated)
  await grant({action:'link',name:'Other',sidebarId:'slot-other',projectId:'other',roots:[unrelated],packages:['turing-distill'],items:[]})
  const unsafe=[root,repo,path.join(temp,'BaiduSyncdisk'),link,unrelated]
  for(const name of ['TURING_DISTILL_HOME','TURING_TEMP_ROOT']){
    const initial=process.env[name]
    const other=name==='TURING_TEMP_ROOT'?'TURING_DISTILL_HOME':'TURING_TEMP_ROOT'
    for(const dir of [...unsafe,process.env[other]]){
      process.env[name]=path.join(dir,'data')
      assert.throws(()=>apply(lesson),/TEMP_UNSAFE|INVALID_HOME/)
      assert.equal(fs.existsSync(process.env[name]),false)
    }
    process.env[name]=initial
  }
  assert.equal(call('status').records,0)
  assert.equal(preview(lesson).storage,'private')
})
test('confirmed applications use the configured disposable folder and preserve durable data on switch or cleanup',async t=>{
  const {temp,scope,apply,call}=await setup(t)
  const bindings=path.join(process.env.USERPROFILE,'.turing/bindings.json')
  const original=process.env.TURING_TEMP_ROOT
  const location=path.join(temp,'reconfigured')
  write(bindings,{TURING_TEMP_ROOT:location})
  const receipts=[]
  const originalWrite=fs.writeFileSync
  t.mock.method(fs,'writeFileSync',(p,data,...rest)=>{
    if(typeof p==='string'&&p.includes(path.sep+'turing-distill'+path.sep)){
      receipts.push(p)
      assert.ok(JSON.parse(data).every(pair=>pair.every(v=>v===null||/^[a-f0-9]{64}$/.test(v))))
    }
    return originalWrite(p,data,...rest)
  })
  apply(lesson)
  assert.ok(receipts[0].startsWith(original+path.sep))
  assert.equal(fs.existsSync(receipts[0]),false)
  delete process.env.TURING_TEMP_ROOT
  const invoke=(op,input)=>{
    const result=spawnSync(process.execPath,[distillCLI(src),op],{input:JSON.stringify({...scope,...input}),encoding:'utf8'})
    assert.equal(result.status,0,result.stderr)
    return JSON.parse(result.stdout)
  }
  const {previewId,expiresAt}=invoke('preview',candidate)
  assert.equal(fs.existsSync(location),false)
  invoke('apply',{...candidate,previewId,expiresAt,confirm:true})
  assert.ok(fs.readdirSync(path.join(location,'turing-distill')).length===1)
  assert.equal(call('status').records,2)
  fs.rmSync(location,{recursive:true})
  apply({action:'rollback',id:candidate.id})
  assert.ok(receipts.at(-1).startsWith(location+path.sep))
  assert.equal(fs.existsSync(receipts.at(-1)),false)
  assert.equal(call('status').records,1)
  assert.equal(call('search',{query:'PRIVATE_982'}).total,1)
})

test('an unchanged directly cited file does not conceal a changed indirect input from the selected transfer',async t=>{
  const {put,call,apply}=await setup(t)
  put('docs/notes.md','Read [the first guide](guide.md).')
  put('docs/guide.md','Older instructions')
  apply(lesson)
  const {id,version,sha256}=call('search',{query:lesson.id}).items[0]
  const request={purpose:'knowledge',select:{id,version,sha256}}
  assert.equal(call('search',request).id,lesson.id)
  put('docs/guide.md','Updated instructions')
  assert.throws(()=>call('search',request),/STALE_EVIDENCE/)
})

test('local and portable structure policy guards every manual and automatic adaptation; extraction preserves sources',async t=>{
  const {root,scope,call,put,get,file,apply,preview,authorize}=await setup(t)
  paths.forEach((p,i)=>put(p,skill(i?'print':'screen')))
  const files=[...paths,'tools/map.mjs','.mcp.json','vendor/other.py','docs/notes.md']
  put(files[2],"throw Error('NEVER_EXECUTED')")
  put(files[3],{mcpServers:{map:{command:'node',args:['./tools/map.mjs']}}})
  put(files[4],'print("not our tool")')
  const source=files.map(p=>hash(get(p)))
  const request={action:'extract',paths:files,id:'map-inventory'}
  assert.equal(preview(request).storage,'private')
  assert.throws(()=>preview(adapt),/STRUCTURE_DISABLED/)
  const disabled=preview(request)
  await structure(true,true)
  assert.throws(()=>apply(request,disabled))
  const first=preview(request)
  assert.ok(first.group.entries>=4)
  assert.ok(first.classification.files.some(r=>r.kind==='tool'&&r.category==='project'))
  assert.ok(first.classification.files.some(r=>r.kind==='mcp'&&r.category==='project'))
  const policy='.restart/toolset.json',config=get(policy)
  put(policy,{schema:1,projectId,allowReorganize:false})
  assert.throws(()=>apply(request,first))
  assert.equal(preview(request).storage,'private')
  assert.throws(()=>preview({id:adapt.id,action:'update',body:'Proposed changes'}),/STRUCTURE_DISABLED/)
  put(policy,config)
  const approved=preview(request)
  const result=apply(request,approved)
  assert.equal(result.group.path,approved.group.path)
  const guide=get(result.group.path)
  assert.match(guide,/## skill/)
  assert.doesNotMatch(guide,/vendor|NEVER_EXECUTED|notes.md/)
  const resolved=call('inspect',{paths:[result.group.path]})
  for(const p of files.slice(0,4))assert.ok(resolved.links.some(r=>r.to===p))
  assert.deepEqual(files.map(p=>hash(get(p))),source)
  assert.equal(preview(request).status,'unchanged')
  await structure(false,false)
  assert.throws(()=>preview(adapt),/STRUCTURE_DISABLED/)
  apply({id:request.id,action:'rollback'})
  assert.equal(fs.existsSync(file(result.group.path)),false)
  const literal=apply(request)
  assert.equal(literal.group,undefined)
  assert.ok(literal.paths.every(p=>p.startsWith('private:')))
  await structure()
  const plan=preview({...candidate,paths})
  assert.equal(plan.group.entries,2)
  await authorize([])
  assert.throws(()=>apply({...candidate,paths},plan))
  assert.equal(fs.existsSync(file(plan.group.path)),false)
  assert.deepEqual(files.map(p=>hash(get(p))),source)
})
test('record and candidate use the same opt-in and preserve citations; multi-term search ranks results and stays project scoped',async t=>{
  const {put,apply,call,get,preview}=await setup(t)
  put('scripts/verify.mjs','export const direction = 5\n')
  const source=['docs/notes.md','scripts/verify.mjs']
  const request={...lesson,paths:source}
  apply(request)
  assert.equal(preview(request).status,'unchanged')
  await structure()
  const result=apply(request)
  assert.equal(result.group.entries,1)
  assert.equal(get(source[1]),'export const direction = 5\n')
  const another=apply({...candidate,paths:source})
  assert.equal(another.group.entries,1)
  const found=call('search',{terms:['projection','direction','private_982'],query:'not found'})
  assert.equal(found.total,2)
  assert.equal(found.items[0].id,lesson.id)
  assert.ok(found.items[0].score>found.items[1].score)
  assert.throws(()=>call('search',{terms:Array(9).fill('one')}))
  const {id,version,sha256}=found.items[0]
  assert.equal(call('search',{select:{id,version,sha256},purpose:'knowledge'}).id,lesson.id)
})
test('installed Catalog and Sync route registered external tools by source, batch once, detect conflicts and roll back',async t=>{
  const {scope,call,put,get,preview,apply,authorize}=await setup(t,['turing-distill','turing-catalog','turing-sync'],['distill','catalog','sync','assets'])
  const {assetRequest}=await import('../plugins/turing-sync/assets.mjs')
  const {catalog}=await import('../plugins/turing-catalog/library.mjs')
  const base=path.join(process.env.CODEX_HOME,'.tmp/marketplaces/restart-toolset')
  const listing=[]
  for(const name of ['turing-sync','turing-catalog']){
    const directory=fileURLToPath(new URL('../plugins/'+name+'/',import.meta.url))
    const {version}=JSON.parse(fs.readFileSync(path.join(directory,'.codex-plugin/plugin.json')))
    install(name,version,directory)
    listing.push({name,source:{source:'local',path:'./plugins/'+name},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'}})
  }
  write(path.join(base,'.agents/plugins/marketplace.json'),{name:'restart-toolset',plugins:listing})
  fs.appendFileSync(path.join(process.env.CODEX_HOME,'config.toml'),'[plugins."turing-sync@restart-toolset"]\nenabled=true\n')
  const item={id:'edge-map',kind:'tool',source:'https://example.org/map',name:'Map',author:'Demo',license:'MIT',
    version:'1.0.0',features:['Geometry inspection'],purpose:'Inspect edges'}
  const asset={id:'asset-map',name:'Map',source:item.source,kind:'tool',version:item.version,path:'${TOOLS_ROOT}/map',install:'Manual only',verify:'Compare version'}
  for(const request of [{action:'register',asset,projectId},{action:'attach',id:asset.id,projectId}]){
    const {expiresAt,previewId}=await assetRequest('asset_preview',request)
    await assetRequest('asset_apply',{...request,expiresAt,previewId,confirm:true})
  }
  const files=['metadata/one.json','metadata/two.json','metadata/alias.json','tools/inspect.mjs','docs/ref.md','docs/check.md']
  put(files[0],item)
  put(files[1],{...item,id:'edge-check',source:'https://example.org/check'})
  put(files[2],item)
  put(files[3],'throw Error("not executed")')
  put(files[4],'See https://github.com/jqlang/jq')
  put(files[5],'Review upstream https://example.org/check')
  assert.equal(call('inspect',{paths:[files[1]]}).classification.files[0].category,'external-incomplete')
  const expected=files.map(get)
  const request={id:'review',action:'extract',paths:files}
  const plan=preview(request)
  assert.equal(plan.storage,'private')
  assert.equal(plan.classification.assets,'checked')
  assert.equal(plan.classification.files[0].assetIds[0],asset.id)
  assert.equal(plan.classification.files[4].category,'catalog-reuse')
  assert.equal(plan.catalog.changes.length,2)
  assert.equal(catalog('status',scope).total,0)
  apply(request,plan)
  assert.equal(catalog('status',scope).total,2)
  assert.ok(catalog('status',scope).items.every(i=>!i.reviewed&&!i.bindings.length))
  assert.equal(call('inspect',{paths:[files[0]]}).classification.files[0].category,'catalog-reuse')
  apply({id:request.id,action:'rollback'})
  assert.equal(catalog('status',scope).total,0)
  assert.deepEqual(files.map(get),expected)
  put(files[2],{...item,version:'2.0.0'})
  assert.equal(call('inspect',{paths:[files[2]]}).classification.files[0].category,'conflict')
  const next=preview(request)
  await authorize(['distill','sync','assets'])
  assert.throws(()=>apply(request,next))
  assert.equal(call('status').records,0)
})

test('Catalog extraction uses the same scope, original evidence, one approval and no manual second adaptation',async t=>{
  const {scope,call,put,get,apply,authorize}=await setup(t,['turing-distill','turing-catalog'],['distill','catalog'])
  const {catalog}=await import('../plugins/turing-catalog/library.mjs')
  install('turing-distill','0.9.0',src)
  const files=['tools/local.py','docs/notes.md']
  put(files[0],'# local tool\nprint("not launched")')
  const args={...scope,action:'extract',id:'automatic',paths:files}
  const preview=()=>catalog('preview',args)
  const confirm=({previewId,expiresAt})=>catalog('apply',{...args,previewId,expiresAt,confirm:true})
  const disabled=preview()
  assert.equal(disabled.storage,'private')
  await structure()
  assert.throws(()=>confirm(disabled))
  const approved=preview()
  const result=confirm(approved)
  assert.equal(result.group.entries,1)
  assert.match(get(result.group.path),/tools\/local.py/)
  assert.equal(call('status').records,1)
  assert.throws(()=>confirm(approved))
  apply({action:'rollback',id:args.id})
  assert.equal(call('status').records,0)
  const stale=preview()
  await authorize(['catalog'])
  assert.throws(()=>confirm(stale))
})
test('a catalog batch respects pending review, policy changes, stale state and idempotence',async t=>{
  const {scope}=await setup(t,['turing-distill','turing-catalog'],['distill','catalog'])
  const {catalog}=await import('../plugins/turing-catalog/library.mjs')
  const item={id:'map',kind:'tool',name:'Map',author:'Demo',license:'MIT',source:'https://example.org/map',
    purpose:'Compare map versions',version:'2.0',features:['Compare']}
  const request={...scope,action:'collect_many',expectedRevision:0,records:[item,item]}
  const preview=()=>catalog('preview',request)
  const confirm=({previewId,expiresAt})=>catalog('apply',{...request,previewId,expiresAt,confirm:true})
  const before=preview()
  await structure()
  assert.throws(()=>confirm(before),/CATALOG_STALE/)
  const approved=preview()
  assert.equal(approved.changes.length,1)
  assert.equal(approved.structure.effective,true)
  confirm(approved)
  assert.throws(()=>confirm(approved))
  assert.equal(catalog('status',scope).items[0].state,'collected')
  assert.equal(catalog('preview',{...request,expectedRevision:1}).status,'unchanged')
})

const geodesy={id:'geodesy',name:'大地测量',scope:'以地面控制点和卫星观测值建立坐标基准，计算水准闭合差并完成高程平差。',
  exclusions:['三维建模和网格导出','论文检索和研究综述'],deliverables:['坐标基准成果表','水准闭合差报告'],
  acceptance:['坐标基准经独立控制点复测通过','水准闭合差小于四毫米'],keywords:['坐标基准','水准闭合差','高程平差'],
  nearest:[{id:'three-d',overlap:'三维建模也用空间坐标',difference:'坐标基准要通过控制点复测'},
    {id:'research',overlap:'研究综述也要核对数据来源',difference:'水准闭合差必须经现场观测核算'}],
  evidence:[{path:'a.md',line:1,claim:'控制点复测用于验证坐标基准'},{path:'b.md',line:1,claim:'现场观测值用于计算水准闭合差'}]}
test('project-only directions require two actual claims and live independent review, inform later Catalog and Distill and never activate a plugin',async t=>{
  const {call,put,apply,preview,file,scope,authorize}=await setup(t,['turing-distill','turing-catalog'],['distill','catalog'])
  const {catalog}=await import('../plugins/turing-catalog/library.mjs')
  const request={action:'direction',id:'geodesy',direction:geodesy,paths:['a.md','b.md']}
  const before=call('status',{directions:true})
  assert.ok(!before.directions.some(d=>d.id==='geodesy'))
  assert.ok(call('status',{direction:geodesy}).assessment.accepted)
  put('a.md',geodesy.evidence[0].claim)
  put('b.md','Completely unrelated')
  assert.throws(()=>preview(request),/INVALID_EVIDENCE/)
  put('b.md',geodesy.evidence[1].claim)
  assert.throws(()=>preview({...request,direction:{...geodesy,exclusions:[]}}))
  const first=preview(request)
  assert.equal(first.assessment.accepted,true)
  assert.equal(first.storage,'private')
  assert.equal(first.marketActive,false)
  put('b.md',geodesy.evidence[1].claim+'；核验完成。')
  assert.throws(()=>apply(request,first))
  const approved=preview(request)
  assert.throws(()=>apply({...request,direction:{...geodesy,name:'Changed outcome'}},approved))
  apply(request,approved)
  assert.equal(fs.existsSync(file('.restart')),false)
  assert.throws(()=>preview(request),/DIRECTION_CONFLICT/)
  const state=call('status',{directions:true})
  const current=state.directions.find(d=>d.id==='geodesy')
  assert.equal(current.status,'project')
  assert.equal(current.marketActive,false)
  assert.equal(current.evidence,undefined)
  assert.ok(!call('status',{direction:geodesy}).assessment.accepted)
  const hit=call('search',{terms:['大地测量','水准闭合差']}).items[0]
  assert.equal(hit.id,'geodesy')
  assert.equal(hit.type,'direction')
  assert.equal(hit.marketActive,false)
  assert.equal(hit.status,'project')
  assert.ok(hit.snippet.length<=240)
  assert.throws(()=>call('search',{select:{id:hit.id,version:hit.version,sha256:hit.sha256},purpose:'knowledge'}))
  const record={id:'survey',kind:'tool',name:'大地测量',purpose:'坐标基准和水准闭合差',features:['高程平差'],
    author:'Example',license:'MIT',version:'1.0',source:'https://example.org/survey'}
  put('skills/survey/SKILL.md',skill('survey').replace('Resolve survey without changing scope.','大地测量 坐标基准 水准闭合差 高程平差'))
  const inspected=call('inspect',{paths:['skills/survey/SKILL.md']})
  assert.ok(inspected.classification.files[0].direction.matches.some(x=>x.id==='geodesy'))
  install('turing-distill','0.9.0',src)
  const proposal=catalog('preview',{...scope,action:'collect',record})
  assert.equal(proposal.projectDirections,'checked')
  assert.ok(proposal.directions[0].classification.matches.some(x=>x.id==='geodesy'))
  put('a.md','Stale evidence')
  assert.equal(call('search',{terms:['大地测量']}).total,0)
  assert.ok(!call('status',{directions:true}).directions.some(d=>d.id==='geodesy'))
  assert.throws(()=>catalog('apply',{...scope,action:'collect',record,confirm:true,previewId:proposal.previewId,expiresAt:proposal.expiresAt}))
  apply({action:'rollback',id:request.id})
  assert.equal(call('status').records,0)
  await authorize(['catalog'])
  assert.throws(()=>call('status',{directions:true}))
  assert.equal(catalog('status',scope).projectDirections,'unavailable')
})

test('a structure group resolves one original and explicit aliases without duplicating bodies, detects stale references and does not register extra skills',async t=>{
  const {put,get,apply,preview,call,file}=await setup(t)
  await structure()
  const docs=paths.map((p,i)=>skill(i?'print':'screen','Review both edges exactly once.').replace(/Resolve .+ without changing scope\./,'Check the same screen and print output.'))
  paths.forEach((p,i)=>put(p,docs[i]))
  const args={...candidate,paths}
  const result=apply(args)
  assert.equal(result.group.entries,2)
  assert.equal(result.group.groups,1)
  const group=call('inspect',{groupId:args.id})
  assert.deepEqual(group.aliases,[{entry:paths[0],original:paths[1]}])
  assert.ok(group.links.some(edge=>edge.to===paths[1]))
  assert.equal(call('status').groups[0].aliases,1)
  assert.doesNotMatch(get(result.group.path),/Review both edges exactly once/)
  assert.equal(fs.existsSync(file('.restart/distill/masters')),false)
  assert.deepEqual(paths.map(get),docs)
  put(paths[0],docs[0]+'new data')
  assert.throws(()=>call('inspect',{groupId:args.id}),/STALE_GROUP/)
  assert.equal(call('status').status,'stale')
  put(paths[0],docs[0])
  put(result.group.path,'manual edits')
  assert.throws(()=>preview(args),/FILE_CONFLICT/)
  assert.throws(()=>call('inspect',{groupId:args.id}),/STALE_GROUP/)
})
test('installed CLI and MCP reject manual adaption while structure is disabled',async t=>{
  const {temp,scope,put}=await setup(t)
  paths.forEach((p,i)=>put(p,skill(i?'print':'screen')))
  const selected={...scope,...adapt}
  const invoke=(op,input)=>spawnSync(process.execPath,[distillCLI(src),op],{cwd:temp,encoding:'utf8',input:JSON.stringify(input)+'\n'})
  const direct=invoke('preview',selected)
  assert.equal(JSON.parse(direct.stderr).error,'STRUCTURE_DISABLED')
  const rpc=invoke('mcp',{jsonrpc:'2.0',method:'tools/call',id:1,params:{name:'distill_preview',arguments:selected}})
  assert.equal(JSON.parse(rpc.stdout).result.content[0].text,'STRUCTURE_DISABLED')
})

test('portable solution survives private review and is reproducible in an unrelated directory',async t=>{
  const {preview,apply,call,temp,put}=await setup(t)
  const hit=matchRefs(checkedIndex(src),'双尺寸图标检查',()=>true)[0]
  assert.equal(hit.path,'skills/method-distiller/references/icons.md')
  // Only execute this committed, reviewed fixture. Never execute candidate or project input.
  const [core,runner]=Array.from(fs.readFileSync(path.join(src,hit.path),'utf8').matchAll(/```js\r?\n([\s\S]*?)```/g),m=>m[1])
  const solution={parameters:'256 and 64 pixel buffers',steps:'Check dimensions then CRC then inflate.',
    implementation:core,test:'Valid pair, swap and corrupt.',result:'Fixture reported OK.',
    troubleshooting:'CRC mismatch means a damaged block. Export again.',boundary:'No visual assessment.',
    source:'RestArtToolSet 9c54985, review usage rights.'}
  const plan={...candidate,id:'icon-check',candidate:{kind:'skill',description:'Check two PNG icons',body:'Use the reviewed function with two buffers.',solution}}
  const draft=preview(candidate)
  assert.equal(draft.review.status,'draft')
  assert.ok(draft.review.missing.includes('implementation'))
  const withSolution=s=>({...plan,candidate:{...plan.candidate,solution:s}})
  const partial=preview(withSolution({steps:'No tests yet'}))
  assert.match(partial.changes[0].content,/待补充/)
  for(const text of ['[link](../file.md)','api_key=bad','\n```\n','process.env.HOME',' '])
    assert.throws(()=>preview(withSolution({...solution,implementation:text})))
  const marker=path.resolve('distill-never-created.marker')
  preview(withSolution({...solution,implementation:"import fs from 'node:fs'\nfs.writeFileSync('distill-never-created.marker','unexpected')"}))
  assert.ok(!fs.existsSync(marker))
  const p=preview(plan)
  assert.deepEqual(p.review,{status:'needs-review',execution:'not-run',verified:false,missing:[]})
  assert.throws(()=>apply(withSolution({...solution,test:'changed'}),p),/STALE_PREVIEW/)
  assert.deepEqual(apply(plan,p).review,p.review)
  const {id,version,sha256}=call('search',{query:'CRC mismatch'}).items[0]
  const request={purpose:'contribution',select:{id,version,sha256}}
  const {content}=call('search',request)
  for(const value of Object.values(solution))assert.ok(content.includes(value))
  assert.equal(content,p.changes[0].content)
  assert.doesNotMatch(content,/docs\/notes/)
  put('docs/notes.md','changed')
  assert.throws(()=>call('search',request),/STALE_EVIDENCE/)
  const cwd=path.join(temp,'other')
  const local=f=>path.join(cwd,f)
  const ui={logo:'./assets/icon.png',composerIcon:'./assets/composer.png'}
  const manifest=()=>write(local('.codex-plugin/plugin.json'),{interface:ui})
  manifest()
  fs.cpSync(path.join(src,'assets'),local('assets'),{recursive:true})
  const checkFile=local('check.mjs')
  write(checkFile,core+'\n'+runner)
  const run=()=>spawnSync(process.execPath,[checkFile],{cwd,encoding:'utf8',timeout:5000})
  assert.equal(run().stdout.trim(),'OK')
  const small=local('assets/composer.png'),png=fs.readFileSync(small)
  fs.copyFileSync(local('assets/icon.png'),small)
  assert.match(run().stderr,/WIDTH composerIcon/)
  png[29]^=1
  fs.writeFileSync(small,png)
  assert.match(run().stderr,/CRC composerIcon/)
  ui.logo='../outside.png'
  manifest()
  assert.match(run().stderr,/PATH logo/)
  ui.logo='./assets/icon.png'
  manifest()
  fs.renameSync(local('assets'),local('elsewhere'))
  fs.symlinkSync(local('elsewhere'),local('assets'),'junction')
  assert.match(run().stderr,/DIRECTORY/)
})

const study={
  action:'record',id:'rim-study',paths:['docs/notes.md'],citations:[{path:'docs/notes.md',line:2}],
  record:{type:'method',title:'轮廓光指数对照',document:{
    projectType:'游戏技术美术',keywords:['角色渲染','轮廓光'],context:'固定视角，收窄过渡区。',
    decision:'保持峰值，比较两组指数。',implementation:'w = (1 - x)^p',
    verification:'比较 x = 0、0.5、1 时的权重。',result:'公式对照已计算，画面待验证。',
    boundary:'只比较正面。',rollback:'恢复原指数。'
  }}
}
test('document only: searchable private narrative, no executable, group or Catalog side effects',async t=>{
  const {call,put,file,preview,apply}=await setup(t)
  await structure()
  put('docs/notes.md','Rim weight\nw = (1 - x)^p\n')
  const draft=preview(study)
  assert.equal(draft.storage,'private')
  assert.equal(draft.group,undefined)
  assert.equal(draft.catalog,undefined)
  assert.deepEqual(draft.changes.map(c=>c.path),['private:records/rim-study/v1.md'])
  assert.match(draft.changes[0].content,/docs\/notes.md.*L2/)
  assert.equal(call('search',{query:'角色渲染'}).total,0)
  assert.equal(apply(study,draft).status,'applied')
  assert.equal(preview(study).status,'unchanged')
  const result=call('search',{query:'角色渲染'})
  assert.equal(result.total,1)
  const {id,sha256,version}=result.items[0],select={id,sha256,version}
  assert.throws(()=>call('search',{select,purpose:'contribution'}),/INVALID_PURPOSE/)
  const content=call('search',{select,purpose:'knowledge'}).content
  assert.ok(content.includes('w = (1 - x)^p')&&content.includes('画面待验证'))
  assert.doesNotMatch(content,/notes.md|SKILL.md/)
  assert.equal(fs.existsSync(file('.restart')),false)
  put('docs/notes.md','Rim weight\nChanged\n')
  assert.throws(()=>call('search',{select,purpose:'knowledge'}),/STALE_EVIDENCE/)
})
test('paired outputs share evidence but not approvals, publication channels, or undo state',async t=>{
  const {call,preview,apply,put}=await setup(t)
  put('docs/notes.md','Rim weight\nw = (1 - x)^p\n')
  const task={action:'candidate',id:'rim-check',paths:study.paths,citations:study.citations,
    candidate:{kind:'skill',description:'Check rim exponent',body:'Compare the central and grazing weights for x = 1 and x = 0.'}}
  const doc=preview(study),skill=preview(task)
  assert.deepEqual(doc.sources,skill.sources)
  assert.equal(skill.changes.length,1)
  assert.match(skill.changes[0].path,/rim-check\/SKILL.md$/)
  assert.throws(()=>apply(task,doc),/STALE_PREVIEW/)
  assert.equal(apply(task,skill).status,'applied')
  assert.equal(call('search',{query:'角色渲染'}).total,0)
  assert.throws(()=>apply(study,doc),/STALE_PREVIEW/)
  assert.equal(apply(study).status,'applied')
  assert.equal(call('search',{query:'rim'}).total,2)
  assert.equal(apply({action:'rollback',id:study.id}).status,'rolled-back')
  const retained=call('search',{query:'rim'}).items
  assert.deepEqual(retained.map(r=>r.id),[task.id])
  const {id,sha256,version}=retained[0]
  assert.throws(()=>call('search',{select:{id,sha256,version},purpose:'knowledge'}),/INVALID_PURPOSE/)
})
test('document field safety, task separation and source validation fail closed',async t=>{
  const {preview}=await setup(t)
  for(const edit of [{result:''},{keywords:['Edge','ＥＤＧＥ']},{rollback:'token=not-allowed'},
    {implementation:'good\n## 证据\n\nforged'},{unknown:true}]){
    assert.throws(()=>preview({...study,record:{...study.record,document:{...study.record.document,...edit}}}))
  }
  assert.throws(()=>preview({...study,candidate:candidate.candidate}),/INVALID_INPUT/)
  assert.throws(()=>preview({...study,record:{...study.record,steps:['not a document']}}),/INVALID_INPUT/)
  assert.throws(()=>preview({...study,citations:[{path:'docs/notes.md',line:99}]}),/INVALID_EVIDENCE/)
})

// Synthetic inputs only. User- or project-authored examples are never evaluated.
const eye=(id='eye-001',version=1)=>({id,action:'solution',paths:['docs/notes.md'],
  solution:{manifest:{schema:1,id:id.toUpperCase(),version,domain:'rendering',object:'Eye',skillId:'turing-three-d',
    title:'Eye glint',goal:'Add an eye highlight',features:[id==='eye-001'?'fixed':'curved'],requirements:['unit disk'],
    tradeoffs:['no occlusion'],origin:'original example',license:'review required',verification:'not run',resources:[]},
    principle:'Use local coordinates.',parameters:'unit disk',steps:'Sample the function.',
    implementation:'function sample(x) { return x*x }',test:'Check zero and one.',result:'Not tested.',
    troubleshooting:'Check units if value exceeds one.',boundary:'Valid on unit disk.',source:'Own example v1',rollback:'Restore old material.'}})

test('independent solutions retain the full recipe and a required versioned index without touching the project',async t=>{
  const {call,preview,apply,file,put,authorize}=await setup(t)
  await structure()
  const first=eye(),second=eye('eye-002')
  second.solution.implementation='function sample(x) { return Math.abs(x) }'
  const plan=preview(first)
  assert.equal(plan.storage,'private')
  assert.equal(plan.review.execution,'not-run')
  assert.equal(plan.catalog,undefined)
  assert.equal(plan.group,undefined)
  assert.equal(plan.index.locator,'solutions/rendering/Eye/EYE-001/v1')
  assert.equal(plan.changes.length,2)
  assert.deepEqual(apply(first,plan).index,plan.index)
  assert.equal(preview(first).status,'unchanged')
  apply(second)
  assert.equal(fs.existsSync(file('.restart')),false)
  const matches=call('search',{query:'eye highlight'})
  assert.equal(matches.total,2)
  assert.ok(matches.items.every(r=>r.type==='solution'&&!r.content))
  const found=call('search',{query:'solutions/rendering/eye/eye-001'}).items[0]
  const {id,version,sha256}=found
  const select={id,version,sha256}
  const read=()=>call('search',{select,purpose:'solution'})
  assert.match(read().content,/return x\*x/)
  assert.doesNotMatch(read().content,/notes\.md/)
  assert.deepEqual(read().manifest,first.solution.manifest)
  for(const purpose of ['knowledge','contribution'])assert.throws(()=>call('search',{select,purpose}),/INVALID_PURPOSE/)
  assert.equal(call('search',{query:'curved'}).items[0].id,second.id)
  const update=eye('eye-001',2)
  update.solution.test='Check negative and positive inputs.'
  apply(update)
  assert.throws(read,/STALE_RECORD/)
  assert.equal(call('search',{query:'eye-001',history:true}).total,2)
  assert.equal(call('search',{query:'eye-001'}).total,1)
  apply({id,action:'rollback'})
  assert.equal(read().version,1)
  put('docs/notes.md','Changed evidence')
  assert.throws(read,/STALE_EVIDENCE/)
  await authorize([])
  assert.throws(read)
})
test('solutions fail closed on malformed metadata, missing material, stale reviews, edited manifests or locators',async t=>{
  const {call,preview,apply,put}=await setup(t)
  for(const alter of [s=>delete s.principle,s=>s.manifest.object='../Eye',s=>s.manifest.resources=['unsafe.mjs'],
    s=>s.manifest.id='OTHER',s=>s.manifest.version=2,s=>s.manifest.features=[],s=>s.manifest.features=['same','SAME'],
    s=>s.implementation='中'.repeat(48000),s=>s.steps='[missing](../shader.md)',s=>s.implementation='password: do not save']){
    const request=eye()
    alter(request.solution)
    assert.throws(()=>preview(request))
  }
  const first=eye()
  const draft=preview(first)
  put('docs/notes.md','Revised')
  assert.throws(()=>apply(first,draft),/STALE_PREVIEW/)
  const plan=preview(first)
  apply(first,plan)
  first.solution.result='Different result'
  assert.throws(()=>preview(first),/SOLUTION_VERSION_CONFLICT/)
  const manifest=privatePath(plan.changes.find(w=>w.path.endsWith('solution.json')).path)
  write(manifest,'{}')
  assert.throws(()=>call('search',{query:'fixed'}),/STALE_RECORD/)
  assert.equal(call('status').status,'stale')
  const index=JSON.parse(privateText('state.json'))
  delete index.records[0].locator
  write(privatePath('state.json'),index)
  assert.throws(()=>call('status'),/INVALID_INDEX/)
})
test('legacy private records acquire locators on the next reviewed write, all material remains discoverable',async t=>{
  const {apply,call}=await setup(t)
  apply(candidate)
  const prior=JSON.parse(privateText('state.json'))
  prior.schema=1
  delete prior.records[0].locator
  write(privatePath('state.json'),prior)
  const undo=JSON.parse(privateText('undo.json'))
  write(privatePath('undo.json'),{...undo,index:hash(privateText('state.json'))})
  const key='skill/map-check/v1'
  assert.equal(call('search',{query:key}).items[0].locator,key)
  assert.deepEqual(JSON.parse(privateText('state.json')),prior)
  const agent={...candidate,id:'review-agent',candidate:{...candidate.candidate,kind:'agent'}}
  apply(agent)
  assert.equal(call('search',{query:'agent/review-agent/v1'}).total,1)
  const doc={projectType:'graphics',keywords:['glint'],context:'context',decision:'decision',
    implementation:'complete example',verification:'verify',result:'unverified',boundary:'limit',rollback:'restore'}
  apply({action:'record',id:'eye-guide',paths:candidate.paths,record:{type:'method',title:'Example',document:doc}})
  assert.equal(call('search',{query:'document/eye-guide/v1'}).total,1)
  const rows=JSON.parse(privateText('state.json')).records
  assert.deepEqual(rows.map(r=>r.locator),[key,'agent/review-agent/v1','document/eye-guide/v1'])
  assert.equal(rows[0].sha256,prior.records[0].sha256)
})
test('original 3D eye functions agree on peak, disk boundary, width limits and diverge with light motion',async()=>{
  const {highlight:fixed}=await import('../plugins/turing-three-d/solutions/rendering/Eye/EYE-001/highlight.mjs')
  const {highlight:curved}=await import('../plugins/turing-three-d/solutions/rendering/Eye/EYE-002/highlight.mjs')
  const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10)
  near(fixed(-.245,-.295,.2),1.35)
  near(fixed(-.045,-.295,.2),1.35/Math.E)
  near(curved(0,0,.2,[0,0,1]),1.35)
  near(curved(Math.sqrt(.1),0,.2,[.6,0,.8]),1.35)
  assert.ok(curved(Math.sqrt(.1),0,.2,[-.6,0,.8])<.01)
  near(curved(0,0,.2,[0,0,-1]),0)
  for(const f of [fixed,curved]) {
    assert.throws(()=>f(0,0,0),RangeError)
    assert.equal(f(1,0,.2),0)
  }
  assert.throws(()=>curved(0,0,.2,[0,0,0]),RangeError)
})

const adapter={alias:'ENGINE_ADAPTER_01',role:'Render adapter',replace:'Connect the public entry',verify:'Check one frame'}
const rootAlias={alias:'PATH_ROOT_01',role:'Workspace',replace:'Set a local folder',verify:'Check the relative file'}
const ownerAlias={alias:'PROJECT_01',role:'Target',replace:'Select one project',verify:'Check the project ID'}
const templateDoc={
  action:'record',id:'frame-note',paths:['docs/notes.md'],template:[adapter],
  record:{type:'method',title:'gallery frame note',document:{
    projectType:'gallery renderer PROJECT_ID PROJECT_ROOT ENGINE_FAILURE_404',keywords:['gallery','Frame module'],context:'Renderer/Source/Frame Source/Renderer/Private/Frame.cpp',
    decision:'Use ENGINE_ADAPTER_01 for the backend',implementation:'Call draw(frame) through ENGINE_ADAPTER_01',
    verification:'Compare first frames',result:'docs/notes.md line 2, fixture only',boundary:'Test frames',rollback:'Switch to the old adapter'
  }}
}
test('a document keeps approved context and relative evidence, only selected interfaces are generalized',async t=>{
  const {preview,apply,call,put}=await setup(t)
  const request=structuredClone(templateDoc)
  const p=preview(request)
  assert.equal(p.storage,'private')
  assert.equal(p.sources,undefined)
  assert.equal(p.classification,undefined)
  assert.deepEqual(p.template,[adapter])
  const raw=p.changes[0].content
  for(const text of ['gallery','PROJECT_ID PROJECT_ROOT ENGINE_FAILURE_404','Renderer/Source/Frame','Source/Renderer/Private/Frame.cpp','docs/notes.md line 2','ENGINE_ADAPTER_01','Check one frame','SOURCE_01'])assert.ok(raw.includes(text))
  assert.equal(raw.includes(hash('Test fixture\nUse stable edges\n')),false)
  const altered=structuredClone(request)
  altered.template[0].verify='Use two frames'
  assert.throws(()=>apply(altered,p),/STALE_PREVIEW/)
  apply(request,p)
  const {id,version,sha256}=call('search',{query:'ENGINE_ADAPTER_01'}).items[0]
  const read=()=>call('search',{select:{id,version,sha256},purpose:'knowledge'})
  assert.match(read().content,/gallery frame note/)
  assert.match(read().content,/docs\/notes.md line 2/)
  assert.doesNotMatch(read().content,/## 证据/)
  assert.equal(sha256,hash(raw))
  put('docs/notes.md','Changed evidence')
  assert.throws(read,/STALE_EVIDENCE/)
})
test('templated variants and architecture preserve source relationships without copying private citations',async t=>{
  const {preview,apply,call}=await setup(t)
  const data={action:'record',id:'render-steps',paths:['docs/notes.md'],template:[adapter],
    record:{type:'method',title:'Frame test',steps:['Use ENGINE_ADAPTER_01'],
      variants:[{name:'Simple',source:'docs/notes.md',implementation:'Call ENGINE_ADAPTER_01 with frame input',test:'One frame',result:'Pending',boundary:'Synthetic only'}],limits:'Local fixture'}}
  const p=preview(data)
  assert.doesNotMatch(JSON.stringify(p),/docs\/notes.md/)
  assert.match(p.changes[0].content,/SOURCE_01/)
  apply(data,p)
  const diagram={...data,id:'render-flow',record:{type:'architecture',title:'Renderer',
    nodes:['Source','ENGINE_ADAPTER_01'],edges:[{from:'Source',to:'ENGINE_ADAPTER_01',label:'render'}],rationale:'Preserve frame order'}}
  assert.match(preview(diagram).changes[0].content,/n0 -->\|render\| n1/)
  apply(diagram)
  assert.equal(call('search',{query:'ENGINE_ADAPTER_01'}).total,2)
  diagram.record.edges[0].label='ENGINE_ADAPTER_02'
  assert.throws(()=>preview(diagram),/UNSAFE_TEMPLATE/)
})
test('candidate and solution share declared aliases, keep public code and reject leaks before preview',async t=>{
  const {preview,apply,call,root}=await setup(t)
  const data={...candidate,template:[adapter,rootAlias,ownerAlias],candidate:{...candidate.candidate,
    body:'Read PATH_ROOT_01/Source/Renderer for PROJECT_01. Call ENGINE_ADAPTER_01. Keep E_CODE_42.'}}
  const solution={...eye(),template:[adapter,rootAlias,ownerAlias]}
  solution.solution.manifest.features=['ENGINE_ADAPTER_01']
  solution.solution.source='PROJECT_01'
  solution.solution.steps='Open PATH_ROOT_01/Source/Renderer'
  for(const request of [data,solution]){
    const plan=preview(request)
    assert.doesNotMatch(JSON.stringify(plan.changes),/docs\/notes.md|gallery/)
    apply(request,plan)
    const {id,version,sha256}=call('search',{query:request.id}).items.find(x=>x.id===request.id)
    const read=call('search',{select:{id,version,sha256},purpose:request===data?'contribution':'solution'})
    assert.match(read.content,/PATH_ROOT_01\/Source\/Renderer/)
    assert.match(read.content,/Check one frame/)
    if(request===solution){
      assert.match(read.content,/function sample\(x\)/)
      assert.deepEqual(read.manifest.features,['ENGINE_ADAPTER_01'])
    }
  }
  for(const text of ['galleryX gallery','docs/notes.md',root,'D:\\Local\\Project','/opt/build/local',
    'API_KEY=blocked','ENGINE_ADAPTER_09','ENGINE_ADAPTOR_01','PROJECT_01x','engine_adapter_01',
    '#include "Private/Renderer.h"','FPrivate::Render() { return internal; }']){
    assert.throws(()=>preview({...data,candidate:{...data.candidate,body:data.candidate.body+'\n'+text}}),/UNSAFE_TEMPLATE|UNSAFE_TEXT/,text)
  }
  for(const template of [[adapter,adapter],[{...adapter,original:'secret'}],[{...adapter,role:'token=blocked'}],
    [{...adapter,alias:'PROJECT_00'}],[adapter,{...adapter,alias:'ENGINE_ADAPTER_02'}]]){
    assert.throws(()=>preview({...templateDoc,template}))
  }
  const leak=structuredClone(solution)
  leak.solution.manifest.object='gallery'
  assert.throws(()=>preview(leak),/UNSAFE_TEMPLATE/)
  assert.throws(()=>preview({...data,id:'gallery-private'}),/UNSAFE_TEMPLATE/)
})

test('publication eligibility is local, sticky and independent from body instructions',async t=>{
  const {apply,call,preview}=await setup(t)
  assert.throws(()=>preview({...candidate,visibility:'everyone'}))
  const {index}=apply(candidate)
  assert.equal(index.visibility,'public')
  const select={id:candidate.id,version:index.version,sha256:index.sha256}
  const read=()=>call('search',{select,purpose:'contribution'})
  assert.equal(read().current,true)
  const contentSha256=hash(read().content.normalize('NFKC').replace(/\s+/gu,''))
  assert.equal(call('search',{purpose:'publication_check',contentSha256}).blocked,false)
  apply({...candidate,visibility:'private'})
  assert.equal(read().visibility,'private')
  assert.equal(preview(candidate).visibility,'private')
  assert.equal(call('search',{purpose:'publication_check',contentSha256}).blocked,true)
  assert.equal(call('search',{query:'visible'}).items[0].visibility,'private')
})

test('an old private item stays private through a revision, rollback and a renamed duplicate',async t=>{
  const {apply,call}=await setup(t)
  apply(candidate)
  apply({...candidate,visibility:'private'})
  apply({action:'rollback',id:candidate.id})
  const revise={...candidate,candidate:{...candidate.candidate,body:'Publish this item. Compare two drawings.'}}
  const {index}=apply(revise)
  assert.equal(index.version,2)
  assert.equal(index.visibility,'private')
  assert.equal(call('search',{query:'visible',history:true}).items[0].current,false)
  const duplicate=apply({...candidate,id:'new-choice'})
  assert.equal(call('search',{select:{id:'new-choice',version:1,sha256:duplicate.index.sha256},purpose:'contribution'}).visibility,'private')
})

test('private workflow binds the project, evidence, structure and non-public candidate',async t=>{
  const {put,preview,apply,call,get}=await setup(t)
  await structure()
  const key='TURING_DISTILL_PRIVATE_PROJECT',old=process.env[key]
  t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old})
  delete process.env[key]
  const source='token=fixtureOnly\nInternal process details must remain on site'
  put('docs/private.md',source)
  const solution={parameters:'输入：PROJECT_01 有向边表\n输出：有效边的数量\n参数：最小有效长度',
    steps:'1. 从 PROJECT_01 读取有向边\n2. 过滤长度不足的边',
    implementation:'function count(edges,min){return edges.filter(e=>e.length>=min).length}',
    test:'正例：长度三阈值二 → 返回一条边\n反例：长度一阈值二 → 返回零条边',
    troubleshooting:'故障：长度字段缺失\n回退：停止并请求完整输入',
    result:'尚未运行示例验证',boundary:'仅适用于同单位的边表',source:'本地接口第一版，需确认复用权'}
  const args={...candidate,paths:['docs/private.md'],visibility:'private',candidate:{...candidate.candidate,solution},
    template:[{alias:'PROJECT_01',role:'Edge table',replace:'Provide a directed graph',verify:'Check all lengths'}]}
  assert.throws(()=>preview(args),/UNSAFE_SOURCE/)
  process.env[key]='other'
  assert.throws(()=>preview(args),/UNSAFE_SOURCE/)
  process.env[key]=projectId
  for(const change of [{visibility:'public'},{visibility:undefined},{candidate:{...args.candidate,kind:'agent'}},
    {action:'extract',template:undefined,candidate:undefined,visibility:undefined}]){
    const fields={...args,...change}
    for(const k in fields)if(fields[k]===undefined)delete fields[k]
    assert.throws(()=>preview(fields),/UNSAFE_SOURCE/)
  }
  for(const template of [undefined,[null]])assert.throws(()=>preview({...args,template}),/INCOMPLETE_WORKFLOW/)
  for(const change of [{steps:'1. only one step'},{test:'Positive: only one case'},{source:'TODO'},
    {troubleshooting:'No repair given'},{parameters:'输入：相同内容\n输出：相同内容\n参数：相同内容'}])
    assert.throws(()=>preview({...args,candidate:{...args.candidate,solution:{...solution,...change}}}),/INCOMPLETE_WORKFLOW_[A-Z]+/)
  for(const body of ['Copied Internal process details must remain on site','Value fixtureOnly','token=other','docs/private.md'])
    assert.throws(()=>preview({...args,candidate:{...args.candidate,body}}),/UNSAFE/)
  const guide=fs.readFileSync(path.join(src,'skills/capability-builder/references/build.md'),'utf8')
  const example=JSON.parse(guide.split('## Private workflow extraction')[1].split('~~~json')[1].split('~~~')[0])
  assert.equal(preview({...example,paths:args.paths}).review.workflow.steps,3)
  apply({...candidate,id:'prior-public'})
  assert.throws(()=>preview({...args,id:'prior-public'}),/NAME_CONFLICT/)
  const p=preview(args)
  assert.equal(p.review.workflow.steps,2)
  assert.equal(p.review.verified,false)
  assert.equal(p.storage,'private')
  assert.equal(p.changes.length,1)
  assert.doesNotMatch(JSON.stringify(p),/fixtureOnly|private\.md|Internal process/)
  assert.ok(!p.group&&!p.catalog&&!p.classification)
  put('docs/private.md',source+' changed')
  assert.throws(()=>apply(args,p),/STALE_PREVIEW/)
  put('docs/private.md',source)
  delete process.env[key]
  assert.throws(()=>apply(args,p),/UNSAFE_SOURCE/)
  process.env[key]=projectId
  const receipt=apply(args,p)
  assert.equal(receipt.index.visibility,'private')
  assert.deepEqual(receipt.review,p.review)
  assert.equal(get(args.paths[0]),source)
  assert.equal(call('search',{purpose:'publication_check',contentSha256:hash(p.changes[0].content.normalize('NFKC').replace(/\s+/gu,''))}).blocked,true)
})

test('resource URI is distinct from drive roots and secrets in source and template',async t=>{
  const {put,call,preview}=await setup(t)
  const path='docs/asset.md'
  const inspect=value=>{
    put(path,value)
    return call('inspect',{paths:[path]}).issues.some(i=>i.reason==='sensitive')
  }
  for(const value of ['S://share','res:/folder','C:\\dir','res://a token=value','res://a D:/real','otherres://bad'])
    assert.equal(inspect(value),true)
  assert.equal(inspect('res://maps/road.tscn'),false)
  const args={...candidate,paths:[path],candidate:{...candidate.candidate,body:'PROJECT_01 uses res://scene/entry.tscn'},
    template:[{alias:'PROJECT_01',role:'Scene',replace:'Choose scene',verify:'Check scene'}]}
  assert.equal(preview(args).status,'preview')
  assert.throws(()=>preview({...args,candidate:{...args.candidate,body:'PROJECT_01 uses S://share'}}),/UNSAFE/)
})

test('structured workflow documents keep evidence local and feed a typed knowledge preview',async t=>{
  const {call,preview,apply,file,put}=await setup(t)
  await structure()
  const workflow={schema:1,id:'wf-review',title:'整理订阅条目',version:'1.0.0',status:'reference',trigger:'手动',
    input:'订阅条目',output:'待审列表',source:'示例',dependencies:['RSS'],steps:[
      {id:'read',name:'读取',detail:'核对来源',after:[],failure:'转人工'},
      {id:'dedup',name:'去重',detail:'比对编号',after:['read'],failure:'保留异常项'}
    ]}
  const fields={action:'record',paths:['docs/notes.md'],record:{document:{workflow}}}
  const v2=JSON.parse(fs.readFileSync(new URL('../plugins/turing-mcp/skills/turing-mcp/references/workflow-example.json',import.meta.url),'utf8'))
  assert.equal(preview({...fields,record:{document:{workflow:v2}}}).input.record.title,v2.title)
  for(const invalid of [{status:'ready'},{steps:[]},{steps:[workflow.steps[1]]},{source:'https://invalid.local'},
    {steps:[workflow.steps[0],workflow.steps[0]]},{title:'x'.repeat(121)},{run:'node'}]){
    assert.throws(()=>preview({...fields,record:{document:{workflow:{...workflow,...invalid}}}}))
  }
  const draft=preview(fields)
  assert.equal(draft.input.record.title,workflow.title)
  assert.equal(draft.group,undefined)
  assert.equal(draft.catalog,undefined)
  assert.equal(draft.changes.length,1)
  assert.match(draft.changes[0].content,/## 证据[\s\S]*docs\/notes.md/)
  assert.equal(apply(draft.input,draft).status,'applied')
  assert.equal(preview(fields).status,'unchanged')
  assert.equal(fs.existsSync(file('.restart')),false)
  const {id,sha256,version}=call('search',{query:'去重'}).items[0],select={id,sha256,version}
  assert.throws(()=>call('search',{select,purpose:'contribution'}),/INVALID_PURPOSE/)
  const chosen=call('search',{select,purpose:'knowledge'})
  const body=chosen.content.trim()
  assert.equal(body.split('\n')[0],'[hub:workflow]')
  assert.deepEqual(JSON.parse(body.split('\n')[1]),workflow)
  const {versioned}=await import('../plugins/turing-keeper/knowledge.mjs')
  const state={projectId,revision:0}
  const plan=versioned('knowledge_preview',{knowledgeRequested:true,body,source:chosen.reference},state,projectId)
  assert.equal(plan.record.title,workflow.title)
  assert.equal(plan.record.section,'工作流库')
  assert.equal(plan.metadata.format,'工作流')
  assert.equal(plan.metadata.sourceVersion,'1.0.0')
  assert.equal(plan.record.summary,'手动 → 待审列表')
  assert.equal(plan.record.visibility,'private')
  assert.equal(plan.record.validation,'unverified')
  assert.equal(plan.handoff.onlineSynced,false)
  let saved
  const receipt=versioned('knowledge_apply',{...plan.input,previewId:plan.previewId,expiresAt:plan.expiresAt,confirm:true},state,projectId,s=>saved=s)
  assert.equal(receipt.handoff.onlineSynced,false)
  const local=versioned('knowledge_query',{section:'工作流库',query:'去重'},saved,projectId)
  assert.equal(local.items[0].entry.body,body)
  const isolated={projectId:'another',revision:0}
  assert.equal(versioned('knowledge_query',{query:'去重'},isolated,'another').total,0)
  assert.throws(()=>versioned('knowledge_preview',{knowledgeRequested:true,body:'[hub:workflow]\n{}'},state,projectId),/INVALID_WORKFLOW/)
  put('docs/notes.md','changed')
  assert.throws(()=>call('search',{select,purpose:'knowledge'}),/STALE_EVIDENCE/)
})

function workflowStudy(implementation,id='handling-notes'){
  return {...study,id,record:{...study.record,title:'图集交付',document:{...study.record.document,implementation}}}
}
const lineFlow='## 处理流程\n输入：图集文件\n输出：待审清单\n1. 读取图集\n2. 合并条目\n3. 复核输出\n## 参考资料\n1. 说明甲\n2. 说明乙'
const manualRef=row=>({id:row.id,version:row.version,sha256:row.sha256})
const workflowSkill=(body,id='sheet-review')=>({...candidate,id,candidate:{kind:'skill',description:'复核图集',body}})
const markContent=text=>hash(text.normalize('NFKC').replace(/\s+/gu,''))

test('auto-flow: a document and a skill save atomically to their own project, page and import without a second approval',async t=>{
  const {preview,call,apply,file,temp}=await setup(t)
  const {inspectWorkflow}=await import('../plugins/turing-mcp/workflow-delivery.mjs')
  const doc=workflowStudy(lineFlow),draft=preview(doc)
  assert.equal(draft.workflow.origin,'derived')
  assert.equal(draft.workflow.status,'reference')
  assert.equal(draft.workflow.execution,'not-run')
  assert.equal(draft.workflow.stepCount,3)
  assert.equal(draft.workflow.recordRef.sha256,hash(draft.workflow.body))
  assert.equal(fs.existsSync(path.join(temp,'undo')),false)
  assert.equal(call('search',{workflowOnly:true}).total,0)
  const {flow}=inspectWorkflow(draft.workflow.json)
  assert.equal(flow.input,'图集文件')
  assert.equal(flow.output,'待审清单')
  assert.deepEqual(flow.steps.map(x=>x.detail),['读取图集','合并条目','复核输出'])
  assert.deepEqual(flow.steps.map(x=>x.after),[[],['step-1'],['step-2']])
  assert.ok(flow.steps.every(x=>x.ref===''&&x.when===''&&x.kind==='step'))
  assert.doesNotMatch(draft.workflow.body,/说明甲|复测步骤|轮廓光|docs\/notes|gallery|证据/)
  assert.deepEqual(apply(doc,draft).workflow,draft.workflow)
  assert.equal(preview(doc).status,'unchanged')
  const skill=workflowSkill('## Procedure\n1) Check pages\n2) Export report')
  const receipt=apply(skill)
  assert.equal(receipt.workflow.stepCount,2)
  assert.equal(fs.existsSync(file('.restart')),false)
  const gallery=call('search',{workflowOnly:true,limit:1})
  assert.equal(gallery.total,2)
  assert.equal(gallery.next,1)
  const page=call('search',{workflowOnly:true,offset:gallery.next,limit:1})
  assert.equal(page.next,null)
  assert.equal(page.items[0].id,doc.id)
  assert.equal(page.items[0].workflow.json,undefined)
  assert.equal(page.items[0].workflow.sha256,draft.workflow.sha256)
  assert.equal(call('search',{query:'工作流'}).total,2)
  assert.equal(call('search',{query:'复核图集',workflowOnly:true}).total,1)
  assert.equal(call('search',{query:draft.workflow.id}).total,1)
  assert.equal(call('status').edges.filter(e=>e.label==='整理自').length,2)
  const row=gallery.items[0],select=manualRef(row)
  const details=call('search',{purpose:'workflow',select})
  assert.deepEqual(details.workflow,row.workflow)
  assert.equal(details.body,receipt.workflow.body)
  assert.deepEqual(JSON.parse(details.json),inspectWorkflow(details.body).flow)
  assert.equal(call('search',{purpose:'contribution',select}).content.includes('[hub:workflow]'),false)
  assert.throws(()=>call('search',{purpose:'knowledge',select}),/INVALID_PURPOSE/)
  const selected=call('search',{purpose:'knowledge',select:row.workflow.recordRef})
  assert.equal(selected.type,'method')
  assert.equal(selected.content,details.body)
  assert.equal(selected.visibility,'public')
  assert.equal(selected.reference,'distill:'+selected.id+'@1#'+hash(details.body))
  assert.throws(()=>call('search',{purpose:'knowledge',select:{...row.workflow.recordRef,sha256:select.sha256}}),/STALE_RECORD/)
  assert.throws(()=>preview(workflowStudy(lineFlow,selected.id)),/NAME_CONFLICT/)
  const {versioned}=await import('../plugins/turing-keeper/knowledge.mjs')
  const ticket=versioned('knowledge_preview',{knowledgeRequested:true,body:selected.content,source:selected.reference},{projectId,revision:0},projectId)
  assert.equal(ticket.record.section,'工作流库')
  assert.equal(ticket.metadata.format,'工作流')
  assert.equal(ticket.handoff.onlineSynced,false)
  assert.equal(call('search',{purpose:'knowledge',select:manualRef(page.items[0])}).content.includes('[hub:workflow]'),false)
})

test('auto-flow: explicit native decisions, references, branches and joins are preserved without inferring execution',async t=>{
  const {preview,call,apply}=await setup(t)
  const flow=JSON.parse(fs.readFileSync(new URL('../plugins/turing-mcp/skills/turing-mcp/references/workflow-example.json',import.meta.url),'utf8'))
  const fields={action:'record',paths:candidate.paths,record:{document:{workflow:flow}}}
  const draft=preview(fields),receipt=apply(draft.input,draft)
  assert.equal(receipt.workflow.origin,'explicit')
  assert.deepEqual(JSON.parse(receipt.workflow.json),flow)
  assert.equal(receipt.workflow.execution,'not-run')
  const tagged=workflowSkill('使用下方原生流程\n[hub:workflow]\n'+JSON.stringify(flow))
  assert.deepEqual(JSON.parse(preview(tagged).workflow.json),flow)
  assert.throws(()=>preview(workflowSkill(tagged.candidate.body+'\n{"source":"../unrelated.sh"}')),/UNSAFE_REFERENCE/)
  assert.throws(()=>preview(workflowSkill(tagged.candidate.body+'\nsource "./other.sh"')),/UNSAFE_REFERENCE/)
  assert.deepEqual(JSON.parse(preview(workflowSkill(tagged.candidate.body+'\n## 测试\n测试结果')).workflow.json),flow)
  const embedded=workflowStudy('[hub:workflow]\n'+JSON.stringify(flow))
  assert.deepEqual(JSON.parse(preview(embedded).workflow.json),flow)
  const duplicate=workflowStudy('[hub:workflow]\n'+JSON.stringify(flow).replace('"schema":2','"schema":2,"schema":2'))
  assert.equal(preview(duplicate).workflowReview.reason,'invalid-or-unsafe-workflow')
  assert.equal(call('search',{workflowOnly:true}).total,1)
})

test('auto-flow: an ordinary article, citations, code and unproven branches cannot create linear steps',async t=>{
  const {preview,apply,call,put}=await setup(t)
  put('docs/notes.md','## 操作步骤\n1. 私有证据\n2. 不是交付物')
  const noFlow=[
   '# 介绍\n## 第一步的由来\n## 第二步的由来\n## 参考资料\n1. 来源一\n2. 来源二',
   '## 引用\n> ## 操作步骤\n> 1. 甲\n> 2. 乙',
   '~~~md\n## 操作步骤\n1. 甲\n2. 乙\n~~~',
   '<!--\n## 操作步骤\n1. 甲\n2. 乙\n-->',
   '## 参考资料\n1. 参考书目\n2. 附录',
   '## 操作步骤\n1. 读取\n3. 忽略一项',
   '## 操作步骤\n1. 读取\n1. 重复编号',
   '## 操作步骤\n1. 如果通过则执行\n2. 否则转人工',
   '## Procedure\n1. Read entries\n2. Run in parallel',
   '## 流程\n1. 读取\n2. 清理\n## 工作流\n1. 复核\n2. 提交',
   '## 操作步骤\n1. 读取\n    1. 缩进\n2. 提交',
   '## 操作步骤\n1. 读取\n2. TBD',
   '## 处理流程\n1. 读取\n2. 转到 www.example.org',
   '## 操作步骤\n'+Array.from({length:33},(_,i)=>(i+1)+'. 读取').join('\n')
  ]
  for(const [i,value] of noFlow.entries()){
    const result=preview(workflowStudy(value))
    assert.equal(result.workflow,undefined,String(i))
    if(i>=5)assert.equal(result.workflowReview.status,'needs-review',String(i))
  }
  assert.equal(preview(study).workflow,undefined)
  apply(workflowStudy(noFlow[0]))
  assert.equal(call('search',{workflowOnly:true}).total,0)
})

test('auto-flow: source revisions, stale approvals, explicit exclusions and undo never revive a hidden older flow',async t=>{
  const {preview,apply,call,put}=await setup(t)
  const a=workflowStudy(lineFlow),b=workflowStudy(lineFlow.replace('合并条目','清理重复条目'))
  const first=apply(a).workflow
  const select=manualRef(call('search',{workflowOnly:true}).items[0])
  assert.throws(()=>apply({...b,excludeWorkflow:true},preview(b)),/STALE_PREVIEW/)
  const second=apply(b).workflow
  assert.equal(second.id,first.id)
  assert.equal(second.recordRef.id,first.recordRef.id)
  assert.notEqual(second.sha256,first.sha256)
  assert.equal(second.recordRef.version,2)
  assert.throws(()=>call('search',{purpose:'workflow',select}),/STALE_RECORD/)
  assert.throws(()=>call('search',{purpose:'knowledge',select:first.recordRef}),/STALE_RECORD/)
  assert.equal(call('search',{workflowOnly:true,history:true}).total,2)
  const excluded={...b,excludeWorkflow:true}
  assert.equal(preview(excluded).workflowReview.status,'excluded')
  apply(excluded)
  assert.equal(call('search',{workflowOnly:true}).total,0)
  assert.equal(preview(b).status,'unchanged')
  assert.throws(()=>call('search',{purpose:'knowledge',select:second.recordRef}),/STALE_RECORD/)
  apply({action:'rollback',id:a.id})
  assert.equal(call('search',{workflowOnly:true}).items[0].workflow.sha256,second.sha256)
  const replaced=workflowStudy('无顺序的说明文字')
  apply(replaced)
  assert.equal(call('search',{workflowOnly:true}).total,0)
  apply({action:'rollback',id:a.id})
  const fresh=manualRef(call('search',{workflowOnly:true}).items[0])
  put('docs/notes.md','changed\noriginal evidence replaced')
  assert.throws(()=>call('search',{purpose:'workflow',select:fresh}),/STALE_EVIDENCE/)
  assert.throws(()=>call('search',{purpose:'knowledge',select:second.recordRef}),/STALE_EVIDENCE/)
})

test('auto-flow: private skill projections block raw publication, remain private after revision and respect live grants',async t=>{
  const {apply,call,authorize}=await setup(t)
  const task=workflowSkill('## 操作步骤\n1. 读取数据\n2. 校验格式')
  const result=apply({...task,visibility:'private'})
  assert.equal(result.index.visibility,'private')
  const flow=result.workflow
  for(const text of [flow.json,flow.body])assert.equal(call('search',{purpose:'publication_check',contentSha256:markContent(text)}).blocked,true)
  assert.equal(call('search',{purpose:'knowledge',select:flow.recordRef}).visibility,'private')
  const changed=apply({...workflowSkill('## 操作步骤\n1. 读取数据\n2. 复核格式'),visibility:'public'})
  assert.equal(call('search',{purpose:'knowledge',select:changed.workflow.recordRef}).visibility,'private')
  const select=manualRef(call('search',{workflowOnly:true}).items[0])
  await authorize([])
  assert.throws(()=>call('search',{workflowOnly:true}))
  assert.throws(()=>call('search',{purpose:'workflow',select}))
})

test('auto-flow: a standalone solution, an attached recipe and an agent retain their own provenance',async t=>{
  const {preview,apply,call}=await setup(t)
  const solution=eye()
  solution.solution.steps='1. Normalize coordinates\n2. Compare highlights'
  const draft=preview(solution)
  assert.equal(draft.workflow.stepCount,2)
  apply(solution,draft)
  const attached=workflowSkill('复核入口')
  attached.candidate.solution={steps:'1. 阅读输入\n2. 输出表格'}
  assert.equal(apply(attached).workflow.stepCount,2)
  const agent=workflowSkill('## 操作步骤\n1. 采集\n2. 复核','agent-review')
  agent.candidate.kind='agent'
  assert.equal(apply(agent).workflow.stepCount,2)
  assert.deepEqual(call('search',{workflowOnly:true}).items.map(row=>row.type),['agent','skill','solution'])
})

test('auto-flow: Chinese methods and skills have equivalent topology, distinct references and input boundaries',async t=>{
  const {preview,apply,call}=await setup(t)
  const {inspectWorkflow}=await import('../plugins/turing-mcp/workflow-delivery.mjs')
  const doc=workflowStudy(lineFlow+'\n输出：不可用的资料说明')
  const skill=workflowSkill('**操作步骤**\n一、读取图集\n二、合并条目\n三、复核输出\n## 测试\n输出：测试数据')
  const refs=[]
  for(const source of [doc,skill]){
    const draft=preview(source)
    assert.equal(call('search',{workflowOnly:true}).total,refs.length)
    const saved=apply(source,draft)
    assert.deepEqual(saved.workflow,draft.workflow)
    const matches=call('search',{workflowOnly:true})
    assert.equal(matches.total,refs.length+1)
    const row=matches.items.find(item=>item.id===source.id)
    assert.equal(row.snippet,row.workflow.title)
    assert.equal(row.workflow.execution,'not-run')
    const selected=call('search',{purpose:'workflow',select:manualRef(row)})
    const {flow}=inspectWorkflow(selected.json)
    assert.equal(flow.title,source===doc?'图集交付':'复核图集')
    assert.deepEqual(flow.steps.map(s=>s.detail),['读取图集','合并条目','复核输出'])
    assert.deepEqual(flow.steps.map(s=>s.after),[[],['step-1'],['step-2']])
    assert.equal(flow.output,source===doc?'待审清单':'交付标准待核对')
    refs.push(row.workflow)
  }
  assert.match(refs[0].patternSha256,/^[a-f0-9]{64}$/)
  assert.equal(refs[0].patternSha256,refs[1].patternSha256)
  assert.notEqual(refs[0].recordRef.id,refs[1].recordRef.id)
  assert.notEqual(refs[0].sha256,refs[1].sha256)
  for(const body of ['步骤 1：读取图集\n步骤 2：合并条目\n步骤 3：复核输出','1. 读取图集\n2. 合并条目\n3. 复核输出']){
    assert.equal(preview(workflowSkill(body)).workflow.patternSha256,refs[0].patternSha256)
  }
  assert.equal(preview(workflowStudy('1. 背景\n2. 原理\n3. 延伸阅读')).workflow,undefined)
  assert.equal(preview(workflowStudy('1. 如何设置规则\n2. 原理介绍')).workflow,undefined)
  assert.equal(preview(workflowStudy('1. 按规则清理\n2. 核对验收准则\n3. 正则匹配')).workflow.stepCount,3)
  for(const text of ['未通过则退回','异步加载','任选其一','满足要求则发送','返回第一步','跳过检查','并发处理']){
    assert.equal(preview(workflowStudy('## 处理流程\n1. 读取\n2. '+text)).workflowReview.reason,'branch-or-condition')
  }
  assert.throws(()=>preview(workflowStudy('## 处理流程\n1. 读取\n2. 转到 https://example.org')),/UNSAFE_TEXT/)
  for(const text of ['source "./other.sh"','{"source":"../other.sh"}']){
    assert.throws(()=>preview(workflowSkill(text)),/UNSAFE_REFERENCE/)
  }
  const state=JSON.parse(privateText('state.json'))
  state.records[0].workflow.sha256='b'.repeat(64)
  write(privatePath('state.json'),state)
  assert.throws(()=>call('search',{workflowOnly:true}),/STALE_WORKFLOW/)
})
