import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const repo=fileURLToPath(new URL('../',import.meta.url))
const pkg='turing-mcp',projectId='alpha'
const all=['turing-keeper','turing-sync','turing-manager','turing-mcp']
const cfgLine=(id,enabled)=>'[plugins."'+id+'@restart-toolset"]\nenabled = '+enabled+'\n'
const git='[marketplaces.restart-toolset]\nsource_type = "git"\nsource = "https://github.com/CaptainRex0428/RestArtToolSet.git"\nref = "main"\nlast_updated = "2026-12-24T01:00:00Z"\n'
const fixture=(t,installed=all)=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mcp-suite-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}))
  const make=(...parts)=>{const dest=path.join(dir,...parts);fs.mkdirSync(dest,{recursive:true});return dest}
  const codex=make('codex-home'),root=make('sample'),second=make('extra'),home=make('home')
  const env={...process.env,CODEX_HOME:codex,TURING_SYNC_HOME:path.join(home,'sync'),
    TURING_KEEPER_HOME:path.join(home,'keeper'),HOME:home,USERPROFILE:home,GIT_ALLOW_PROTOCOL:'file',
    DEV_ROOT:make('dev'),TOOLS_ROOT:make('tools'),TURING_CATALOG_HOME:make('catalog'),TURING_DISTILL_HOME:make('distill'),TURING_TEMP_ROOT:make('work'),GIT_TERMINAL_PROMPT:'0',HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'}
  const catalog=make('codex-home','.tmp','marketplaces','restart-toolset')
  const entries={}
  fs.cpSync(path.join(repo,'.agents/plugins'),path.join(catalog,'.agents/plugins'),{recursive:true})
  for(const {name:id} of JSON.parse(fs.readFileSync(path.join(catalog,'.agents/plugins/marketplace.json'),'utf8')).plugins){
    const source=path.join(repo,'plugins',id)
    const version=JSON.parse(fs.readFileSync(path.join(source,'.codex-plugin','plugin.json'),'utf8')).version
    fs.cpSync(source,path.join(catalog,'plugins',id),{recursive:true})
    if(!installed.includes(id))continue
    const cache=path.join(codex,'plugins/cache/restart-toolset',id,version)
    fs.cpSync(source,cache,{recursive:true})
    entries[id]=path.join(cache,id.slice(7)+'.mjs')
  }
  function user(disabled=[]){
    let cfg=git+installed.map(id=>cfgLine(id,!disabled.includes(id))).join('')
    for(const r of [root,second])cfg+="[projects.'"+r+"']\ntrust_level = \"trusted\"\n"
    fs.writeFileSync(path.join(codex,'config.toml'),cfg)
  }
  user()
  function native(dir,values){
    fs.mkdirSync(path.join(dir,'.codex'),{recursive:true})
    fs.writeFileSync(path.join(dir,'.codex/config.toml'),Object.entries(values).map(([k,v])=>cfgLine('turing-'+k,v)).join(''))
  }
  function invoke(id,command,data,patch={}){
    const input=typeof data==='string'?data:JSON.stringify(data)
    const out=spawnSync(process.execPath,[entries[id],command],{
      cwd:home,encoding:'utf8',timeout:30000,input,env:{...env,...patch},windowsHide:true})
    assert.equal(out.error,undefined)
    assert.ok([0,1].includes(out.status),String(out.stderr))
    const result=out.status===0?out.stdout:out.stderr
    if(command==='mcp')return result.trim().split('\n').map(v=>JSON.parse(v))
    return JSON.parse(result)
  }
  const sync=(op,o)=>invoke('turing-sync',op,o)
  const keeper=(op,o)=>invoke('turing-keeper',op,o)
  const call=(op,o,patch)=>invoke(pkg,op,o,patch)
  function configure(data){
    const preview=sync('private_preview',data)
    assert.ok(preview.previewId,JSON.stringify(preview))
    const saved=sync('private_apply',{...data,previewId:preview.previewId,confirm:true})
    assert.ok(!saved.error,JSON.stringify(saved))
  }
  const scope={projectId,root}
  const packages=['turing-keeper','turing-sync',pkg]
  const link=(id=projectId,roots=[root])=>configure({action:'link',projectId:id,sidebarId:'side-'+id,name:id,roots,packages,items:[]})
  const grant=(id=projectId,grants=['keeper','sync','mcp','contribution','assets'])=>configure({action:'authorize',projectId:id,grants})
  function init(){
    link()
    grant()
    assert.ok(keeper('bind',scope).bound)
  }
  return {root,second,scope,call,sync,keeper,env,link,grant,configure,packages,init,entries,native,user,codex,invoke}
}

const args={knowledgeRequested:true,knowledgeId:'map',title:'Map labels',summary:'Check text size',body:'Review the new map labels',
  section:'项目库',scenario:'设计与创作',assetType:'知识与规范',version:1}
const asset={id:'fixture-pen',kind:'tool',name:'Pen',path:'$'+'{TOOLS_ROOT}/Pen',
  source:'Local fixture',version:'1.0.0',install:'Use local files',verify:'Check version'}
const approve=({input,preview})=>({...input,previewId:preview.previewId,expiresAt:preview.expiresAt,confirm:true})

test('standalone MCP installs without companions, reports missing packages and exposes eleven read-only routes',t=>{
  const {call,env,scope}=fixture(t,[pkg])
  const info=call('capabilities',{})
  assert.equal(info.packages.find(p=>p.id===pkg).userStatus,'ready')
  assert.equal(info.packages.find(p=>p.id==='turing-keeper').userStatus,'missing')
  assert.ok(!JSON.stringify(info).includes(env.HOME))
  const batch=[{method:'initialize'},{method:'tools/list'},
    {method:'tools/call',params:{name:'turing_capabilities',arguments:{}}},
    {method:'tools/call',params:{name:'turing_apply',arguments:{}}},
    {method:'tools/call',params:{name:'turing_search',arguments:{...scope,sources:['notes'],query:'x'}}}]
  const rpc=call('mcp',batch.map((req,id)=>JSON.stringify({jsonrpc:'2.0',id,...req})).join('\n')+'\n')
  assert.equal(rpc[0].result.serverInfo.version,'0.2.1')
  assert.equal(rpc[1].result.tools.length,11)
  assert.ok(rpc[1].result.tools.every(t=>/[\p{Script=Han}]/u.test(t.description)))
  assert.ok(rpc[1].result.tools.every(t=>t.annotations.readOnlyHint&&!t.annotations.openWorldHint))
  assert.deepEqual(JSON.parse(rpc[2].result.content[0].text),info)
  assert.equal(rpc[3].error.code,-32602)
  assert.equal(rpc[4].result.isError,true)
  for(const op of ['apply','status','install','command','dispatch','shell','asset_apply']){
    assert.equal(call(op,scope).error,'INVALID_INPUT')
  }
  assert.equal(fs.existsSync(env.TURING_SYNC_HOME),false)
  assert.equal(fs.existsSync(env.TURING_KEEPER_HOME),false)
})

test('closed schemas reject unknown fields, projectless reads, expansion, approval or cross-root switches',t=>{
  const {call,scope}=fixture(t)
  for(const [op,data] of [
    ['knowledge_preview',{...args,knowledgeRequested:false}],['knowledge_preview',{...args,knowledgeRequested:undefined}],
    ['knowledge_preview',{...args,visibility:'public'}],['knowledge_preview',{...args,confirm:true}],
    ['distill_preview',{input:{projectId:'other'}}],['distill_preview',{input:{root:scope.root}}],
    ['catalog_preview',{input:{confirm:true}}],['catalog_preview',{input:{management:true}}],
    ['install_preview',{pluginId:'turing-three-d',mode:'auto'}],['install_preview',{pluginId:'turing-three-d',action:'remove'}],
    ['install_preview',{pluginId:'turing-unknown'}],['install_preview',{pluginId:'turing-three-d',confirm:true}],
    ['pack_resolve',{pluginId:'turing-three-d',allRoots:true}],
    ['capabilities',{token:'no'}],['asset_check',{management:true}],['asset_preview',{action:'delete',id:'x'}],
    ['asset_preview',{action:'register',asset:{...asset,cmd:'echo'}}],
    ['search',{sources:['apply'],query:'x'}],['search',{sources:['design'],query:'x',allRoots:true}],
    ['contribution_preview',{destination:'generic',rootIndex:0}],['search',{sources:['knowledge'],query:'x',limit:9}]
  ])assert.equal(call(op,{...scope,...data}).error,'INVALID_INPUT',op)
  assert.equal(call('capabilities',{projectId}).error,'INVALID_INPUT')
  assert.equal(call('asset_check',{}).error,'INVALID_INPUT')
})

const win=process.platform==='win32'
const cli=win?path.join(process.env.LOCALAPPDATA||'','Programs/OpenAI/Codex/bin/codex.exe'):'codex'
const nativeTest=(name,fn)=>test(name,{skip:win?!fs.existsSync(cli):!(process.env.PATH||'').split(path.delimiter).some(d=>fs.existsSync(path.join(d,cli)))},fn)

nativeTest('installed CLI and stdio MCP search a single authorized root, skip partial denials and never apply a draft',t=>{
  const {call,root,scope,init,keeper,grant,packages,configure}=fixture(t)
  const find={...scope,query:'map',sources:['knowledge','notes','design','index']}
  assert.equal(call('search',find).error,'PROJECT_NOT_AUTHORIZED')
  init()
  const report=call('capabilities',scope)
  assert.equal(report.routes?.design,'permitted',JSON.stringify(report))
  fs.writeFileSync(path.join(root,'map.js'),'const text = true')
  const indexed=call('skill_find',{...scope,query:'keeper-design-context',pluginId:'turing-keeper'})
  assert.equal(indexed.items?.[0].entry,'skills/keeper-design-context/SKILL.md',JSON.stringify(indexed))
  assert.equal(indexed.items[0].body,undefined)
  assert.equal(call('install_preview',{...scope,pluginId:'turing-three-d'}).error,'GRANT_REQUIRED')
  assert.equal(call('distill_preview',{...scope,input:{action:'candidate',designRef:{designId:'absent',version:1,contentId:'0'.repeat(64)}}}).error,'STALE_DESIGN')
  const note={...scope,kind:'test',eventId:'map',summary:'Map check',evidence:['map.js']}
  const saved=keeper('preview',note)
  keeper('apply',approve({input:note,preview:saved}))
  const design={...scope,scope:'feature',module:'map',finding:'observation',title:'Map',summary:'Current map design',
    body:'Text is visible',version:1,designId:'labels',citations:[{path:'map.js',line:1}]}
  assert.equal(keeper('design_apply',approve({input:design,preview:keeper('design_preview',design)})).status,'saved')
  const draft=call('knowledge_preview',{...scope,...args})
  assert.equal(draft.applyWith,'keeper_knowledge_apply')
  assert.equal(draft.preview.record.visibility,'private')
  assert.equal(keeper('knowledge_query',scope).total,0)
  assert.equal(keeper('knowledge_apply',approve(draft)).status,'saved')
  const rpc=call('mcp',JSON.stringify({id:1,method:'tools/call',params:{name:'turing_search',
    arguments:{...find,paths:['map.js']}}})+'\n')
  const {results}=JSON.parse(rpc[0].result.content[0].text)
  assert.equal(results.design.items[0].freshness,'current')
  assert.equal(results.notes.items[0].summary,'Map check')
  assert.equal(results.knowledge.items[0].entry.title,'Map labels')
  assert.equal(results.index.status,'ok')
  const newer={...args,version:2,supersedes:draft.preview.contentId,title:'Map update'}
  const another=call('knowledge_preview',{...scope,...newer})
  assert.equal(another.status,'review')
  keeper('pause',scope)
  assert.equal(call('search',find).results.notes.reason,'PAUSED')
  keeper('resume',scope)
  assert.ok(keeper('knowledge_apply',approve(another)).error)
  configure({action:'assign',projectId,packages,items:['exclude:keeper_design_context','exclude:sync_status']})
  grant()
  const partial=call('search',find)
  assert.equal(partial.results.knowledge.status,'ok')
  assert.equal(partial.results.design.reason,'PACKAGE_NOT_ASSIGNED')
  assert.equal(partial.results.index.reason,'PACKAGE_NOT_ASSIGNED')
  grant(projectId,['keeper','sync'])
  assert.equal(call('search',find).error,'PROJECT_NOT_AUTHORIZED')
  configure({action:'assign',projectId,packages:[],items:['mcp:turing_search','mcp:keeper_query']})
  grant(projectId,['keeper','mcp'])
  assert.equal(call('capabilities',scope).error,'PACKAGE_NOT_ASSIGNED')
  const selected=call('search',find).results
  assert.equal(selected.notes.status,'ok')
  assert.equal(selected.knowledge.status,'skipped')
})

nativeTest('native project overrides, cache integrity, version preferences and shared roots are checked on every access',t=>{
  const {root,scope,init,call,entries,native,user,link,grant,configure,packages}=fixture(t)
  init()
  const search={...scope,sources:['notes','index'],query:'test'}
  native(root,{keeper:false})
  assert.equal(call('search',search).results.notes.reason,'DISABLED')
  user(['turing-keeper','turing-mcp'])
  native(root,{keeper:true,mcp:true})
  assert.equal(call('search',search).results.notes.status,'ok')
  native(root,{keeper:true,mcp:false})
  assert.equal(call('search',search).error,'MCP_DISABLED')
  native(root,{keeper:true,mcp:true})
  link('second')
  grant('second')
  assert.equal(call('search',{...search,projectId:'second'}).results.notes.reason,'BIND_REQUIRED')
  assert.equal(call('search',{...search,projectId:'unlinked'}).error,'PROJECT_NOT_AUTHORIZED')
  assert.equal(call('search',{...search,root:path.join(root,'unlinked')}).error,'PROJECT_NOT_AUTHORIZED')
  configure({action:'assign',projectId,packages,items:['version:turing-keeper@0.3.2']})
  grant()
  assert.equal(call('search',search).results.notes.reason,'VERSION_MISMATCH')
  fs.appendFileSync(entries['turing-sync'],'\nthrow Error("This must never run")\n')
  assert.equal(call('search',search).results.index.reason,'UNVERIFIED')
})

nativeTest('project-wide changes require explicit multi-root access, current native grants and the original tools',t=>{
  const {root,second,scope,init,call,link,grant,sync,native}=fixture(t)
  init()
  const file=path.join(root,'.agents/skills/demo/SKILL.md')
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,'Test skill')
  const proposal=call('contribution_preview',{...scope,destination:'generic'})
  assert.equal(proposal.applyWith,'sync_contribution_apply',JSON.stringify(proposal))
  assert.equal(proposal.preview.items.length,1)
  fs.writeFileSync(file,'Changed')
  assert.ok(sync('contribution_apply',approve(proposal)).error)
  const updated=call('contribution_preview',{...scope,destination:'generic'})
  assert.equal(sync('contribution_apply',approve(updated)).status,'saved')
  assert.equal(call('contribution_preview',{...scope,destination:'generic'}).status,'unchanged')
  link(projectId,[root,second])
  grant()
  const all={...scope,destination:'project'}
  assert.equal(call('contribution_preview',all).error,'ALL_ROOTS_REQUIRED')
  native(second,{sync:false})
  assert.equal(call('contribution_preview',{...all,allRoots:true}).error,'DISABLED')
  native(second,{sync:true})
  assert.equal(call('contribution_preview',{...all,allRoots:true}).status,'review')
  grant(projectId,['sync','mcp'])
  assert.equal(call('contribution_preview',{...all,allRoots:true}).error,'GRANT_REQUIRED')
})

nativeTest('asset duplicate checks and reference previews stay inside project grants',t=>{
  const {scope,init,call,sync,link,grant,second}=fixture(t)
  init()
  assert.equal(call('asset_check',{...scope,asset}).duplicate,'none')
  const preview=call('asset_preview',{...scope,asset,action:'register'})
  assert.equal(preview.applyWith,'sync_asset_apply')
  assert.equal(sync('asset_status',{projectId}).assets.length,0)
  assert.equal(sync('asset_apply',approve(preview)).result,'saved')
  const dupe=o=>call('asset_check',{...scope,asset:{...asset,...o}})
  assert.equal(dupe({}).duplicate,'ASSET_DUPLICATE_ID')
  assert.equal(dupe({id:'new'}).duplicate,'ASSET_DUPLICATE_LOCATION')
  assert.equal(dupe({id:'new',path:asset.path+'2'}).duplicate,'ASSET_DUPLICATE_SOURCE')
  const attach=call('asset_preview',{...scope,action:'attach',id:asset.id})
  assert.equal(attach.preview.asset.install,undefined)
  assert.equal(sync('asset_apply',approve(attach)).result,'saved')
  const checked=call('asset_check',scope)
  assert.equal(checked.refs.length,1)
  assert.equal(checked.refs[0].path,undefined)
  link('other',[second])
  grant('other')
  assert.equal(call('asset_preview',{projectId:'other',root:second,action:'attach',id:asset.id}).error,'ASSET_UNAVAILABLE')
  const detach=call('asset_preview',{...scope,action:'detach',id:asset.id})
  grant(projectId,['mcp','sync'])
  assert.ok(sync('asset_apply',approve(detach)).error)
  assert.equal(call('asset_check',scope).error,'GRANT_REQUIRED')
})

nativeTest('an unavailable host CLI and a timed-out companion fail closed without a search response',t=>{
  const {scope,init,entries,call,codex}=fixture(t)
  init()
  const query={...scope,sources:['notes'],query:'map'}
  assert.equal(call('search',query,{LOCALAPPDATA:codex,PATH:'',Path:''}).error,'CODEX_CLI_REQUIRED')
  // A synthetic, identically packaged companion in this isolated fixture only.
  const source=path.join(codex,'.tmp/marketplaces/restart-toolset/plugins/turing-keeper/keeper.mjs')
  for(const p of [entries['turing-keeper'],source]){
    fs.writeFileSync(p,'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,9500)\n')
  }
  assert.equal(call('search',query).error,'TIMEOUT')
})

test('MCP catalog offers three Chinese prompts and retains its stable display name',()=>{
  const card=JSON.parse(fs.readFileSync(path.join(repo,'plugins',pkg,'.codex-plugin/plugin.json'))).interface
  assert.equal(card.displayName,'Turing MCP')
  assert.equal(card.defaultPrompt.length,3)
  for(const prompt of card.defaultPrompt)assert.match(prompt,/^[\p{Script=Han}、。，？]+$/u)
  assert.match(card.defaultPrompt[2],/预览/)
})

nativeTest('a consumer uses the published 3D pack without authoring plugins or an implicit project grant',t=>{
  const pluginId='turing-three-d'
  const {scope,packages,link,grant,call,configure,native,user,invoke}=fixture(t,[...all,pluginId])
  link()
  grant(projectId,['sync','mcp','install'])
  const input={...scope,pluginId,mode:'light',action:'install'}
  const plan=call('install_preview',input)
  assert.equal(plan.applyWith,'manager_install_apply',JSON.stringify([plan,plan.error&&invoke('turing-manager','install_preview',input)]))
  assert.equal(plan.preview.mode,'light')
  assert.deepEqual(plan.input,input)
  assert.ok(plan.preview.tools.every(tool=>tool.action==='skip'))
  if(plan.preview.canApply)assert.equal(invoke('turing-manager','install_apply',approve(plan)).status,'unchanged')
  assert.equal(call('pack_resolve',{...scope,pluginId}).error,'GRANT_REQUIRED')
  configure({action:'assign',projectId,packages:[...packages,pluginId],items:[]})
  grant(projectId,['sync','mcp','packs'])
  const args={...scope,pluginId,query:'材质通道'}
  const result=call('skill_find',args)
  assert.equal(result.items?.[0].skillId,'three-d-material-review',JSON.stringify(result))
  assert.ok(result.items.every(row=>!row.body&&!path.isAbsolute(row.path)))
  assert.equal(call('pack_resolve',{...scope,pluginId}).status,'ready')
  user([pluginId])
  assert.deepEqual(call('skill_find',args).items,[])
  native(scope.root,{'three-d':true})
  assert.deepEqual(call('skill_find',args).items,result.items)
  native(scope.root,{'three-d':false})
  assert.deepEqual(call('skill_find',args).items,[])
})

nativeTest('authoring previews are bound to their original plugin and project, without automatic saves',t=>{
  const authors=['turing-catalog','turing-distill']
  const {scope,packages,link,grant,call,configure,invoke,keeper}=fixture(t,[...all,...authors])
  link()
  configure({action:'assign',projectId,packages:[...packages,...authors],items:[]})
  grant(projectId,['keeper','sync','mcp','catalog','distill'])
  keeper('bind',scope)
  fs.writeFileSync(path.join(scope.root,'doc.md'),'Check visible nodes. Compare the edges.')
  const candidate={kind:'skill',description:'Check directed edges on map',body:'Check visible nodes. Compare the edges.'}
  const record={id:'rule-check',name:'Rule Check',author:'sample',version:'1.2.3',license:'MIT',
    kind:'tool',source:'https://github.com/sample/rules',purpose:'Validate example data.',features:['sample check']}
  for(const [id,input] of [['distill',{action:'candidate',id:'map-check',paths:['doc.md'],candidate}],['catalog',{action:'collect',record}]]){
    const out=call(id+'_preview',{...scope,input})
    assert.equal(out.applyWith,id+'_apply',JSON.stringify([out,out.error&&invoke('turing-'+id,'preview',{...scope,...input})]))
    assert.deepEqual(out.input,{...scope,...input})
    assert.equal(out.requiresExplicitApproval,true)
    assert.ok(!invoke('turing-'+id,'apply',approve(out)).error)
  }
  assert.equal(keeper('knowledge_query',scope).total,0)

  const exact=id=>{
    const result=invoke('turing-distill','search',{...scope,query:id})
    assert.equal(result.total,1,JSON.stringify(result))
    const {version,sha256}=result.items[0]
    return {id,version,sha256}
  }
  const review={scope:'Selected graph projects',tests:['Three sample maps checked.'],candidate:{...exact('map-check'),rootIndex:0}}
  const request={...scope,destination:'generic',review}
  assert.equal(call('contribution_preview',request).error,'GRANT_REQUIRED')
  grant(projectId,['keeper','sync','mcp','catalog','distill','contribution'])
  const proposal=call('contribution_preview',request)
  assert.equal(proposal.applyWith,'sync_contribution_apply',JSON.stringify(proposal))
  assert.match(proposal.preview.review.files[0].content,/Check visible nodes/)
  const saved=invoke('turing-sync','contribution_apply',approve(proposal))
  assert.equal(saved.status,'saved',JSON.stringify(saved))
  const index=invoke('turing-sync','contribution_status',{projectId})
  assert.doesNotMatch(JSON.stringify(index),/Check visible nodes|map-check/)
  assert.equal(index.changes,0)
  const read=()=>invoke('turing-sync','contribution_status',{projectId,proposalId:saved.proposalId})
  assert.deepEqual(read().proposal.review,proposal.preview.review)
  const item={action:'record',id:'map-regression',paths:['doc.md'],citations:[{path:'doc.md',line:1}],
    record:{type:'experience',title:'Graph fix',error:'E_MAP_418',reproduce:'Zoom while filtering.',
      cause:'The filtered list changed.',evidence:'Four rows were expected.',idea:'Use a snapshot.',
      implementation:'Keep the original graph intact.',verification:'Four edges remain.',boundary:'Graphs only.'}}
  const ticket=call('distill_preview',{...scope,input:item})
  assert.equal(ticket.applyWith,'distill_apply',JSON.stringify(ticket))
  assert.equal(invoke('turing-distill','apply',approve(ticket)).status,'applied')
  const knowledge={...scope,...args,section:'经验库',recordRef:exact('map-regression')}
  delete knowledge.body
  assert.equal(call('knowledge_preview',{...knowledge,knowledgeRequested:false}).error,'INVALID_INPUT')
  assert.equal(call('knowledge_preview',{...knowledge,body:'user text'}).error,'INVALID_INPUT')
  const handoff=call('knowledge_preview',knowledge)
  assert.equal(handoff.applyWith,'keeper_knowledge_apply',JSON.stringify(handoff))
  assert.match(handoff.input.source,/^distill:map-regression@1#/)
  assert.match(handoff.input.body,/E_MAP_418/)
  assert.doesNotMatch(handoff.input.body,/doc.md/)
  assert.equal(keeper('knowledge_query',scope).total,0)
  assert.equal(keeper('knowledge_apply',approve(handoff)).status,'saved')
  assert.equal(keeper('knowledge_query',scope).total,1)
  grant(projectId,['keeper','sync','mcp','contribution'])
  assert.equal(read().error,'PROJECT_NOT_AUTHORIZED')
  assert.equal(call('knowledge_preview',knowledge).error,'GRANT_REQUIRED')
})

nativeTest('pending packages never pre-authorize a future skill on this or a sibling project',async t=>{
  const {buildIndex}=await import('../plugins/turing-sync/skill-index.mjs')
  const pluginId='turing-design',skill='turing-writing',grants=['mcp','sync','packs']
  const {scope,second,call,sync,codex,link,grant,configure,packages}=fixture(t,[...all,pluginId,'turing-three-d'])
  const source=path.join(codex,'.tmp/marketplaces/restart-toolset/plugins',pluginId)
  const read=name=>JSON.parse(fs.readFileSync(path.join(source,name),'utf8'))
  const write=(name,v)=>fs.writeFileSync(path.join(source,name),JSON.stringify(v,null,2)+'\n')
  const meta=read('.codex-plugin/plugin.json'),pack=read('pack.json'),requirements=read('requirements.json')
  const assign=id=>configure({action:'assign',projectId:id,packages:[...packages,pluginId,'turing-three-d'],items:[]})
  const find=()=>call('skill_find',{...scope,pluginId,query:skill})
  const resolve=(s=scope)=>call('pack_resolve',{...s,pluginId})
  const features=()=>call('capabilities',{}).packages.find(p=>p.id===pluginId).features
  link()
  link('other',[second])
  for(const id of [projectId,'other']){assign(id);grant(id,grants)}
  const before=resolve()
  assert.equal(before.status,'pending',JSON.stringify(before))
  assert.deepEqual(before.items,[])
  assert.deepEqual(before.skills,[])
  assert.deepEqual(before.pending,pack.slots.map(s=>s.skillId))
  assert.deepEqual(features(),{status:'pending',active:[],pending:before.pending})
  assert.deepEqual(find().items,[])
  assert.ok(sync('private_status',{}).projects.every(p=>p.approvedSkills[pluginId].length===0))
  const request={action:'authorize',projectId,grants}
  const ticket=sync('private_preview',request)
  assert.ok(ticket.previewId)

  // Simulate a reviewed market upgrade, only in the isolated fixture.
  const version='0.1.1'
  write('.codex-plugin/plugin.json',{...meta,version,skills:'./skills/'})
  write('requirements.json',{...requirements,version})
  pack.slots.find(s=>s.skillId===skill).status='active'
  write('pack.json',{...pack,version,skills:[skill]})
  const dir=path.join(source,'skills',skill)
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,'SKILL.md'),'---\nname: '+skill+'\ndescription: Check a sample\n---\nRead the selected sample.\n')
  write('skill-index.json',buildIndex(source))
  fs.cpSync(source,path.join(codex,'plugins/cache/restart-toolset',pluginId,version),{recursive:true})
  assert.equal(features().status,'partial')
  assert.equal(sync('private_apply',{...request,previewId:ticket.previewId,confirm:true}).error,'PRIVATE_STALE_PREVIEW')
  const changed=resolve()
  assert.equal(changed.status,'approval_required',JSON.stringify(changed))
  assert.deepEqual(changed.needsApproval,[skill])
  assert.deepEqual(changed.items,[])
  assert.deepEqual(find().items,[])
  grant(projectId,grants)
  const ready=resolve()
  assert.deepEqual(ready.items,[skill])
  assert.equal(ready.pending.length,3)
  assert.deepEqual(find().items.map(s=>s.skillId),[skill])
  assert.equal(resolve({root:second,projectId:'other'}).status,'approval_required')
  assert.equal(call('pack_resolve',{...scope,pluginId:'turing-three-d'}).skills.length,8)
  grant(projectId,['mcp','sync'])
  assert.equal(resolve().error,'GRANT_REQUIRED')
  assert.deepEqual(find().items,[])
})
