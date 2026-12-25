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
    DEV_ROOT:'',TOOLS_ROOT:'',GIT_TERMINAL_PROMPT:'0',HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'}
  const catalog=make('codex-home','.tmp','marketplaces','restart-toolset')
  const entries={}
  fs.cpSync(path.join(repo,'.agents/plugins'),path.join(catalog,'.agents/plugins'),{recursive:true})
  for(const id of all){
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
  return {root,second,scope,call,sync,keeper,env,link,grant,configure,packages,init,entries,native,user,codex}
}

const args={knowledgeId:'map',title:'Map labels',summary:'Check text size',body:'Review the new map labels',
  section:'项目库',scenario:'设计与创作',assetType:'知识与规范',version:1}
const asset={id:'fixture-pen',kind:'tool',name:'Pen',path:'$'+'{TOOLS_ROOT}/Pen',
  source:'Local fixture',version:'1.0.0',install:'Use local files',verify:'Check version'}
const approve=({input,preview})=>({...input,previewId:preview.previewId,expiresAt:preview.expiresAt,confirm:true})

test('standalone MCP installs without companions, reports missing packages and exposes only six read-only routes',t=>{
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
  assert.equal(rpc[0].result.serverInfo.version,'0.1.2')
  assert.equal(rpc[1].result.tools.length,6)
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
    ['knowledge_preview',{...args,visibility:'public'}],['knowledge_preview',{...args,confirm:true}],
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
  const note={...scope,kind:'test',eventId:'map',summary:'Map check',evidence:['map.js']}
  const saved=keeper('preview',note)
  keeper('apply',approve({input:note,preview:saved}))
  const design={...scope,scope:'feature',module:'map',finding:'observation',title:'Map',summary:'Current map design',
    body:'Text is visible',version:1,designId:'labels',citations:[{path:'map.js',line:1}]}
  keeper('design_apply',approve({input:design,preview:keeper('design_preview',design)}))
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
