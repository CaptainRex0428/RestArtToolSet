import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {crc32,deflateRawSync} from 'node:zlib'
import {execFileSync} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {run} from '../plugins/turing-sync/sync.mjs'
import {canonical} from '../plugins/turing-sync/scan.mjs'
import {catalog} from '../plugins/turing-catalog/library.mjs'
import {installer,installPreview} from '../plugins/turing-manager/install.mjs'
import {receipts} from '../plugins/turing-manager/installation-state.mjs'
import {packService} from '../plugins/turing-manager/pack-service.mjs'
import {skillIds,packAccess,packageIds,featurePackages,readRegistry} from '../plugins/turing-manager/project-policy.mjs'
import {materialize} from '../plugins/turing-manager/portable.mjs'
import {tools,builtins} from '../plugins/turing-manager/tool-recipes.mjs'
import {validateRecord} from '../plugins/turing-manager/tool-store.mjs'
const {join}=path
const repo=fileURLToPath(new URL('../',import.meta.url))
const pluginId='turing-three-d',otherPack='turing-design'
const body=Buffer.from('Synthetic, inert file. Do not execute.')
const sha=data=>createHash('sha256').update(data).digest('hex')
const platform=process.platform+'-'+process.arch
const entry='bin/rule-check'
const demo=(overrides={})=>({id:'rule-check',name:'Rule Check',author:'sample',version:'1.2.3',license:'MIT',
  kind:'tool',source:'https://github.com/sample/rules',purpose:'Validate example data.',
  features:['sample check'],releases:[{platform,format:'file',entry,tag:'v1.2.3',asset:'rule-check',sha256:sha(body)}],...overrides})
const write=(file,data)=>{
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data))
}
const save=async input=>{
  const {previewId}=await run('private_preview',input)
  return run('private_apply',{...input,confirm:true,previewId})
}
const approve=(args,{previewId,expiresAt})=>({...args,previewId,expiresAt,confirm:true})
function commit(o,input){
  const args={...o,...input}
  return catalog('apply',approve(args,catalog('preview',args)))
}
async function setup(t,options={}){
  const dir=fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(),'rst-tools-')))
  const mkdir=id=>{const d=join(dir,id);fs.mkdirSync(d);return canonical(d)}
  const home=mkdir('home'),temp=mkdir('scratch'),host=mkdir('host')
  const flags={HOME:home,USERPROFILE:home,CODEX_HOME:mkdir('codex'),TURING_SYNC_HOME:mkdir('sync'),
    TURING_KEEPER_HOME:mkdir('keeper'),TURING_CATALOG_HOME:mkdir('catalog'),DEV_ROOT:mkdir('dev'),
    TOOLS_ROOT:mkdir('tools'),TMP:temp,TEMP:temp,TMPDIR:temp,LOCALAPPDATA:home,PATH:host}
  const before=new Map(Object.keys(flags).map(k=>[k,process.env[k]]))
  t.after(()=>{
    for(const [k,v] of before)if(v===undefined)delete process.env[k];else process.env[k]=v
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
  })
  Object.assign(process.env,flags)
  write(join(host,process.platform==='win32'?'codex.exe':'codex'),'Inert mock. Never run this file.')
  const a={projectId:'alpha',root:mkdir('one')},b={projectId:'beta',root:mkdir('two')}
  for(const {projectId,root} of [a,b]){
    await save({action:'link',projectId,sidebarId:projectId,name:projectId,roots:[root],packages:['turing-sync','turing-catalog']})
    await save({action:'authorize',projectId,grants:['catalog','sync','install']})
  }
  const market=join(flags.CODEX_HOME,'.tmp/marketplaces/restart-toolset'),version=JSON.parse(fs.readFileSync(join(repo,'plugins',pluginId,'pack.json'),'utf8')).version
  const ids=[pluginId,otherPack]
  write(join(market,'.agents/plugins/marketplace.json'),{name:'restart-toolset',plugins:ids.map(name=>({
    name,source:{source:'local',path:'./plugins/'+name},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'}
  }))})
  const config=join(flags.CODEX_HOME,'config.toml')
  write(config,'[marketplaces.restart-toolset]\nsource_type="git"\nsource="https://github.com/CaptainRex0428/RestArtToolSet.git"\nref="main"\n')
  const add=(_exe,id)=>{
    fs.cpSync(join(market,'plugins',id),join(flags.CODEX_HOME,'plugins/cache/restart-toolset',id,version),{recursive:true})
    fs.appendFileSync(config,'\n[plugins."'+id+'@restart-toolset"]\nenabled=true\n')
  }
  for(const id of ids){
    const folder=join(market,'plugins',id)
    write(join(folder,'.codex-plugin/plugin.json'),{name:id,version,skills:'./skills/'})
    write(join(folder,'requirements.json'),{plugin:id,schema:1,version})
    const {skills,slots}=id===pluginId?JSON.parse(fs.readFileSync(join(repo,'plugins',id,'pack.json'),'utf8')):{
      skills:skillIds(id),slots:skillIds(id).filter(key=>key.startsWith('turing-')).map(skillId=>({id:skillId.slice(7),skillId,status:'active'}))}
    write(join(folder,'pack.json'),{schema:1,id,version,skills,slots,tools:id===pluginId?(options.tools??[]):[],index:'skill-index.json'})
    write(join(folder,'skill-index.json'),{schema:1,pluginId:id,version,skills:skills.map(skillId=>({skillId}))})
    for(const skillId of skills)write(join(folder,'skills',skillId,'SKILL.md'),'isolated fixture')
    if(!options.missing)add(null,id)
  }
  const bind=(project,record=demo(),packs=[pluginId])=>{
    commit(project,{action:'collect',record})
    commit(project,{action:'review',id:record.id,verified:true})
    for(const id of packs)commit(project,{action:'attach',pluginId:id,id:record.id,required:!!record.releases})
  }
  const install=async (executor,o)=>executor.apply(approve(o,await executor.preview(o)))
  const toolFile=join(flags.TOOLS_ROOT,'restart-tools/rule-check/1.2.3',entry)
  return {dir,flags,a,b,add,bind,install,toolFile,market}
}

test('Catalog installed projections match Manager and each reviewed recipe has valid metadata',()=>{
  assert.deepEqual(fs.readFileSync(join(repo,'plugins/turing-keeper/knowledge-contract.mjs')),fs.readFileSync(join(repo,'plugins/turing-catalog/knowledge-contract.mjs')))
  for(const f of ['tool-store.mjs','tool-recipes.mjs'])assert.deepEqual(fs.readFileSync(join(repo,'plugins/turing-manager',f)),fs.readFileSync(join(repo,'plugins/turing-catalog',f)))
  for(const tool of tools)assert.equal(validateRecord(tool).id,tool.id)
})
test('collection preserves attribution, reviews, binds and rolls back separately without installation',async t=>{
  const {a,b,toolFile}=await setup(t)
  const args={...a,action:'collect',record:demo()}
  const proposal=catalog('preview',args)
  assert.equal(proposal.installs,false)
  assert.equal(catalog('status',a).total,0)
  const request=approve(args,proposal)
  assert.throws(()=>catalog('apply',{...request,confirm:false}),/STALE/)
  assert.throws(()=>catalog('apply',{...request,expiresAt:Date.now()-1}),/STALE/)
  assert.throws(()=>catalog('apply',{...request,...b}),/STALE/)
  assert.throws(()=>catalog('apply',{...request,record:demo({license:'MIT changed'})}),/STALE/)
  assert.equal(catalog('apply',request).revision,1)
  assert.throws(()=>catalog('apply',request),/STALE/)
  assert.equal(catalog('preview',args).status,'unchanged')
  assert.throws(()=>catalog('preview',{...args,record:demo({id:'other'})}),/DUPLICATE/)
  assert.throws(()=>catalog('preview',{...a,action:'attach',id:'rule-check',pluginId}),/REVIEW/)
  commit(a,{action:'review',id:'rule-check',verified:true})
  commit(a,{action:'attach',id:'rule-check',pluginId,required:true})
  const found=catalog('status',{...a,query:'sample'})
  assert.equal(found.items[0].state,'associated')
  assert.deepEqual(found.items[0].record,demo())
  assert.equal(catalog('status',b).total,0)
  assert.throws(()=>catalog('preview',{...a,action:'retire',id:'rule-check'}),/REFERENCED/)
  commit(a,{action:'detach',id:'rule-check',pluginId})
  commit(a,{action:'retire',id:'rule-check'})
  assert.equal(catalog('status',a).total,0)
  commit(a,{action:'rollback'})
  assert.equal(catalog('status',a).total,1)
  assert(!fs.existsSync(toolFile))
})
test('portable approval cannot be inferred from a reference, wrong release or source, and manual items stay inert',async t=>{
  const {a,bind}=await setup(t)
  const pin=demo().releases[0]
  for(const record of [
    demo({source:'https://example.org/tool'}),demo({source:'file:///bin'}),demo({id:'jq'}),
    demo({install:'run'}),demo({license:'MIT',name:'item\nrecord'}),demo({version:'latest'}),
    ...[{tag:'1.0.1'},{asset:'../x'},{format:'shell'},{entry:'foo/../bin'},{sha256:'wrong'}].map(p=>demo({releases:[{...pin,...p}]}))
  ])assert.throws(()=>catalog('preview',{...a,action:'collect',record}),/CATALOG/)
  const item=demo()
  delete item.releases
  item.source='https://example.org/tools'
  bind(a,item)
  const p=await installPreview({...a,pluginId,mode:'full'})
  assert.equal(p.tools[0].action,'manual')
  assert.equal(p.tools[0].download,undefined)
  assert.throws(()=>catalog('preview',{...a,action:'attach',id:item.id,pluginId,required:true}),/MANUAL/)
})
test('MCP and CLI only see the assigned project and only expose three operations',async t=>{
  const {a,b,bind,flags}=await setup(t)
  bind(a)
  const cli=join(repo,'plugins/turing-catalog/catalog.mjs')
  const command=(op,input)=>execFileSync(process.execPath,[cli,op],{input,encoding:'utf8',cwd:flags.HOME})
  assert.equal(JSON.parse(command('status',JSON.stringify(a))).total,1)
  const calls=[{method:'initialize'},{method:'tools/list'},...([a,b,{...b,root:a.root}].map(args=>({method:'tools/call',params:{name:'catalog_status',arguments:args}})))]
  const out=command('mcp',calls.map((r,i)=>JSON.stringify({...r,id:i+1,jsonrpc:'2.0'})).join('\n')+'\n')
    .trim().split('\n').map(s=>JSON.parse(s).result)
  assert.equal(out[0].serverInfo.version,'0.4.0')
  assert.match(out[0].instructions,/turing_search.*sync_git_refresh.*entryId/)
  assert.ok(out[1].tools[0].annotations.readOnlyHint)
  assert.equal(out[1].tools[0].inputSchema.properties.handoff.properties.knowledgeRequested.const,true)
  assert.deepEqual(out[1].tools.map(t=>t.name),['catalog_status','catalog_preview','catalog_apply'])
  assert.equal(JSON.parse(out[2].content[0].text).total,1)
  assert.equal(JSON.parse(out[3].content[0].text).total,0)
  assert(out[4].isError)
})
test('Catalog handoff checks project, source review, revision, user intent and Keeper scope without writing',async t=>{
  const {a,b}=await setup(t)
  commit(a,{action:'collect',record:demo()})
  const row=()=>catalog('status',a)
  const handoff={knowledgeRequested:true,id:'rule-check',fingerprint:row().items[0].fingerprint,expectedRevision:1,
    knowledgeId:'rule-check-guide',version:1,scenario:'设计与创作',reason:'Repeatable validation',environment:'Node',
    usage:'Run on copies',example:'Two checks passed',lesson:'Reject missing fields',limits:'Does not repair data'}
  const prepare=(patch={},extra={})=>catalog('status',{...a,handoff:{...handoff,...patch},...extra})
  assert.throws(()=>prepare())
  await save({action:'link',projectId:a.projectId,sidebarId:a.projectId,name:a.projectId,roots:[a.root],packages:['turing-sync','turing-catalog','turing-keeper']})
  await save({action:'authorize',projectId:a.projectId,grants:['catalog','keeper','sync']})
  assert.throws(()=>prepare(),/REVIEW/)
  commit(a,{action:'review',id:handoff.id,verified:true})
  assert.throws(()=>prepare(),/STALE/)
  handoff.expectedRevision=row().revision
  const before=row(),result=prepare()
  assert.equal(result.input.source,demo().source)
  assert.equal(result.input.section,'工具库')
  assert.equal(result.transfer,false)
  assert.equal(result.saved,false)
  assert.doesNotMatch(result.input.body,/sha256|releases/)
  for(const patch of [{knowledgeRequested:false},{version:2},{lesson:'口令=hidden'},{fingerprint:'0'.repeat(64)},
    {usage:'line\nbreak'},{visibility:'public'},{confirm:true},{reason:''},{lesson:'C:\\Users\\person\\notes'}])assert.throws(()=>prepare(patch))
  for(const extra of [{query:'abc'},{exportIds:[handoff.id]},{root:b.root},{offset:0}])assert.throws(()=>prepare({},extra))
  assert.deepEqual(row(),before)
  commit(a,{action:'replace',record:demo({purpose:'Revised scope'}),previous:handoff.fingerprint})
  assert.throws(()=>prepare({expectedRevision:row().revision}),/STALE/)
  await save({action:'authorize',projectId:a.projectId,grants:['catalog','sync']})
  assert.throws(()=>prepare())
})
test('fresh native installation and the reviewed tool use one plan, no assignment, rollback keeps the host package',async t=>{
  const {a,add,bind,toolFile}=await setup(t,{missing:true})
  bind(a)
  const order=[]
  const executor=installer({fetch:async()=>{order.push('fetch');return body},add:(exe,id)=>{order.push(id);add(exe,id)}})
  const request={...a,pluginId}
  const plan=await executor.preview(request)
  assert.equal(plan.pluginAction,'install')
  assert.equal(plan.tools[0].action,'download')
  assert.deepEqual(order,[])
  const apply=approve(request,plan)
  await assert.rejects(executor.apply({...apply,mode:'light'}),/STALE/)
  await assert.rejects(executor.apply({...apply,confirm:false}),/STALE/)
  assert.deepEqual(order,[])
  assert.equal((await executor.apply(apply)).status,'applied')
  assert.deepEqual(order,['fetch',pluginId])
  assert.deepEqual(fs.readFileSync(toolFile),body)
  assert.throws(()=>packAccess(a.root,a.projectId,pluginId),/NOT_AUTHORIZED/)
  await assert.rejects(executor.apply(apply),/STALE/)
  assert.equal((await executor.preview(request)).tools[0].action,'reuse')
  const undo={...request,action:'rollback'}
  const reverse=await executor.preview(undo)
  assert.equal(reverse.tools[0].action,'archive')
  assert.equal((await executor.apply(approve(undo,reverse))).quarantined.length,1)
  assert(!fs.existsSync(toolFile))
  assert.equal((await executor.preview(request)).pluginAction,'reuse')
})


test('explicit portable export and adoption preserve provenance and package links but never carry grants or local paths',async t=>{
  const {a,b,bind,install,toolFile}=await setup(t)
  bind(a,demo(),[pluginId,otherPack])
  const {bundle}=catalog('status',{...a,exportIds:['rule-check']})
  assert(!JSON.stringify(bundle).includes(a.root))
  assert.deepEqual(Object.keys(bundle.entries[0]).sort(),['bindings','record'])
  assert.throws(()=>catalog('preview',{...b,action:'adopt',bundle}),/REVIEW/)
  const edited=structuredClone(bundle)
  edited.entries[0].record.author='impostor'
  assert.throws(()=>catalog('preview',{...b,action:'adopt',bundle:edited,verified:true}),/IMPORT/)
  commit(b,{action:'adopt',bundle,verified:true})
  assert.throws(()=>catalog('preview',{...b,action:'adopt',bundle,verified:true}),/DUPLICATE/)
  assert.deepEqual(catalog('status',a).items,catalog('status',b).items)
  assert.throws(()=>packAccess(b.root,b.projectId,pluginId),/NOT_AUTHORIZED/)
  let requests=0
  const executor=installer({fetch:async()=>{requests++;return body}})
  const use=args=>install(executor,args)
  await use({...a,pluginId})
  assert.equal((await use({...a,pluginId})).status,'unchanged')
  await use({...a,pluginId:otherPack})
  await use({...b,pluginId})
  assert.equal(requests,1)
  assert.equal(Object.keys(receipts().links).length,3)
  const result=await use({...a,pluginId,action:'rollback'})
  assert.equal(result.tools[0].action,'detach')
  assert.equal(result.tools[0].owners,3)
  assert.equal(result.quarantined.length,0)
  await use({...b,pluginId,action:'detach'})
  assert.equal(Object.keys(receipts().links).length,1)
  assert.equal((await use({...b,pluginId,action:'rollback'})).tools[0].action,'restore')
  assert.equal(Object.keys(receipts().links).length,2)
  assert.deepEqual(fs.readFileSync(toolFile),body)
})
test('catalog changes invalidate a pending install; new versions need review and revert to the previous reference',async t=>{
  const {a,bind,install,toolFile}=await setup(t)
  bind(a)
  const newer=Buffer.from('new content')
  const version='1.3.0'
  const file=toolFile.replace('1.2.3',version)
  const rec=demo({version,releases:[{...demo().releases[0],tag:'v1.3.0',sha256:sha(newer)}]})
  const executor=installer({fetch:async record=>record.version===version?newer:body})
  const o={...a,pluginId}
  await install(executor,o)
  const stale=approve(o,await executor.preview(o))
  const previous=catalog('status',a).items[0].fingerprint
  commit(a,{action:'replace',previous,record:rec})
  await assert.rejects(executor.apply(stale),/STALE/)
  const current=catalog('status',a).items[0]
  assert.equal(current.reviewed,null)
  assert.deepEqual(current.bindings,[])
  assert.equal((await executor.preview(o)).tools.length,0)
  commit(a,{action:'review',id:rec.id,verified:true})
  commit(a,{action:'attach',id:rec.id,pluginId,required:true})
  await install(executor,o)
  assert.deepEqual(fs.readFileSync(toolFile),body)
  assert.deepEqual(fs.readFileSync(file),newer)
  const undo=await install(executor,{...o,action:'rollback'})
  assert.deepEqual(undo.tools.map(t=>t.action).sort(),['archive','restore'])
  assert.deepEqual(fs.readFileSync(toolFile),body)
  assert(!fs.existsSync(file))
})
test('existing user files never move on rollback, conflicting content, changed files, links and stale plans block installation',async t=>{
  const {a,bind,install,toolFile}=await setup(t)
  bind(a)
  const o={...a,pluginId}
  const executor=installer({fetch:()=>assert.fail('must not fetch')})
  const stale=approve(o,await executor.preview(o))
  write(toolFile,'different')
  await assert.rejects(executor.apply(stale),/STALE/)
  const conflict=await executor.preview(o)
  assert(!conflict.canApply)
  assert.equal(conflict.tools[0].state,'conflict')
  await assert.rejects(executor.apply(approve(o,conflict)),/BLOCKED/)
  assert.equal(fs.readFileSync(toolFile,'utf8'),'different')
  write(toolFile,body)
  const hardlink=toolFile+'-link'
  fs.linkSync(toolFile,hardlink)
  assert.equal((await executor.preview(o)).tools[0].state,'conflict')
  fs.unlinkSync(hardlink)
  assert.equal((await install(executor,o)).tools[0].state,'external')
  const undo=await install(executor,{...o,action:'rollback'})
  assert.equal(undo.quarantined.length,0)
  assert.deepEqual(fs.readFileSync(toolFile),body)
  write(toolFile,'updated by user')
  assert.equal((await executor.preview(o)).tools[0].state,'conflict')
})
test('bad download, hash, expired or busy plan, and host failure leave no active tool or receipt',async t=>{
  const {a,flags,bind,toolFile}=await setup(t,{missing:true})
  bind(a)
  const o={...a,pluginId}
  const executor=installer({fetch:async()=>body,add:()=>{throw Error('failed')}})
  const request=approve(o,await executor.preview(o))
  const busy=join(flags.TURING_SYNC_HOME,'private/install.lock')
  write(busy,'busy')
  await assert.rejects(executor.apply(request),/BUSY/)
  fs.unlinkSync(busy)
  await assert.rejects(executor.apply({...request,expiresAt:0}),/STALE/)
  await assert.rejects(installer({fetch:async()=>{throw Error('offline')}}).apply(request),/DOWNLOAD/)
  await assert.rejects(installer({fetch:async()=>Buffer.from('corrupt')}).apply(request),/VERIFY/)
  await assert.rejects(executor.apply(request),/PACKAGE/)
  assert(!fs.existsSync(toolFile))
  assert.equal(receipts().revision,0)
  const dirs=fs.readdirSync(flags.TOOLS_ROOT)
  assert(!dirs.some(d=>d.startsWith('.restart-stage-')))
  assert(dirs.some(d=>d.startsWith('.restart-retired-')))
})
test('project authorization is checked again before download and after approval, even if revoked during a request',async t=>{
  const {a,flags,bind,toolFile}=await setup(t)
  bind(a)
  const o={...a,pluginId}
  const request=approve(o,await installPreview(o))
  const executor=installer({fetch:async()=>{
    await save({action:'authorize',projectId:a.projectId,grants:['sync']})
    return body
  }})
  await assert.rejects(executor.apply(request),/NOT_AUTHORIZED|STALE/)
  assert(!fs.existsSync(toolFile))
  assert(!fs.readdirSync(flags.TOOLS_ROOT).some(d=>d.startsWith('.restart-stage-')))
  await assert.rejects(executor.apply(request),/NOT_AUTHORIZED/)
  assert.throws(()=>catalog('status',a),/NOT_AUTHORIZED/)
  await save({action:'authorize',projectId:a.projectId,grants:['install']})
  assert.equal((await installPreview(o)).tools.length,0)
})
test('business packages work without Catalog; optional downloads can be skipped, conflicts and disabled versions stay visible',async t=>{
  const {a,flags,install}=await setup(t,{tools:['f3d','blender','blender-mcp','ffmpeg']})
  await save({action:'assign',projectId:a.projectId,packages:['turing-sync'],items:[]})
  await save({action:'authorize',projectId:a.projectId,grants:['install']})
  write(join(flags.TOOLS_ROOT,'blender','4.3','blender.exe'),'inert fixture')
  write(join(flags.TOOLS_ROOT,'ffmpeg','7.0','bin/ffmpeg'),'mock')
  const o={...a,pluginId}
  const win=installer({platform:'win32-x64'})
  const p=await win.preview({...o,mode:'full'})
  assert.equal(p.tools[0].bytes,110967948)
  assert.equal(p.tools[0].action,'download')
  assert.equal(p.tools[1].action,'manual')
  assert.equal(p.tools[1].state,'detected')
  assert.match(p.tools[1].detail,/版本尚未核实/)
  assert.match(p.tools[1].license,/^GPL-3\.0-or-later/)
  assert.equal(p.tools[1].owners,0)
  assert.equal(p.tools[1].download,undefined)
  assert.equal(p.tools[2].action,'manual')
  assert.equal(p.tools[3].state,'detected')
  assert((await win.preview(o)).canApply)
  const linux=installer({platform:'linux-x64'})
  assert(!(await linux.preview(o)).canApply)
  assert.equal((await install(linux,{...o,mode:'light'})).status,'unchanged')
  await save({action:'assign',projectId:a.projectId,packages:['turing-sync',pluginId],items:['version:'+pluginId+'@0.9.0']})
  await save({action:'authorize',projectId:a.projectId,grants:['install']})
  assert(!(await win.preview(o)).canApply)
})
test('optional network failure keeps core installation usable and clearly reports the missing item',async t=>{
  const {a,add,install}=await setup(t,{missing:true,tools:['jq']})
  const executor=installer({platform:'linux-x64',fetch:async()=>{throw Error('offline')},add})
  const out=await install(executor,{...a,pluginId,mode:'full'})
  assert.equal(out.pluginAction,'install')
  assert.equal(out.tools[0].action,'skip')
  assert.equal(out.tools[0].state,'unavailable')
  assert(out.warnings.some(s=>s.includes('jq')))
  assert.equal(receipts().revision,0)
})

function zip(name,options={}){
  const n=Buffer.from(name),local=Buffer.alloc(30),center=Buffer.alloc(46),end=Buffer.alloc(22)
  const compressed=deflateRawSync(body)
  local.writeUInt32LE(0x04034b50)
  local.writeUInt16LE(20,4)
  local.writeUInt16LE(8,8)
  local.writeUInt32LE(options.badCRC?0:crc32(body),14)
  local.writeUInt32LE(compressed.length,18)
  local.writeUInt32LE(body.length,22)
  local.writeUInt16LE(n.length,26)
  center.writeUInt32LE(0x02014b50)
  local.copy(center,6,4,30)
  center.writeUInt32LE(options.link?0xa0000000:0x80000000,38)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1,8)
  end.writeUInt16LE(1,10)
  end.writeUInt32LE(center.length+n.length,12)
  end.writeUInt32LE(local.length+n.length+compressed.length,16)
  return Buffer.concat([local,n,compressed,center,n,end])
}
test('portable ZIPs validate wrapper, checksum, path, file type and selected entry before reuse',async t=>{
  const {dir,a,bind,install,toolFile}=await setup(t)
  const name='release/'+entry
  const bytes=zip(name)
  const pin={...demo().releases[0],format:'zip',asset:'rule-release.zip',sha256:sha(bytes),bytes:bytes.length}
  const first=materialize(join(dir,'staging'),pin,bytes)
  assert.equal(first,materialize(join(dir,'staging2'),pin,bytes))
  for(const [i,bad] of [zip(name,{link:true}),zip(name,{badCRC:true}),zip('../bin/rule-check'),zip('another-file'),
    zip('outer/inner/'+entry),zip('bin/nul'),Buffer.from('broken')].entries()){
    assert.throws(()=>materialize(join(dir,'bad-'+i),{...pin,sha256:sha(bad),bytes:bad.length},bad),/INSTALL_VERIFY/)
  }
  bind(a,demo({releases:[pin]}))
  write(toolFile,body)
  const executor=installer({fetch:async()=>bytes})
  const o={...a,pluginId}
  write(toolFile+'-additional','user settings')
  await assert.rejects(install(executor,o),/CONFLICT/)
  assert.equal(fs.readFileSync(toolFile+'-additional','utf8'),'user settings')
  fs.unlinkSync(toolFile+'-additional')
  assert.equal((await install(executor,o)).tools[0].action,'compare')
  assert.equal((await executor.preview(o)).tools[0].action,'reuse')
  await install(executor,{...o,action:'rollback'})
  assert.deepEqual(fs.readFileSync(toolFile),body)
})
test('folder overlap, root migration and linked destinations cannot redirect installation',async t=>{
  const {a,flags,bind,dir}=await setup(t)
  bind(a)
  const o={...a,pluginId}
  process.env.TOOLS_ROOT=flags.DEV_ROOT
  assert(!(await installPreview(o)).canApply)
  process.env.TOOLS_ROOT=a.root
  assert(!(await installPreview(o)).canApply)
  process.env.TOOLS_ROOT=flags.TOOLS_ROOT
  const lock=join(flags.HOME,'.turing/root-move.lock')
  write(lock,'move')
  await assert.rejects(installPreview(o),/BUSY/)
  fs.unlinkSync(lock)
  fs.symlinkSync(dir,join(flags.TOOLS_ROOT,'restart-tools'),process.platform==='win32'?'junction':'dir')
  assert.equal((await installPreview(o)).tools[0].state,'conflict')
})
test('unknown action, pin mismatch, source shadowing and non-scope requests are rejected',async t=>{
  const {a}=await setup(t)
  assert.throws(()=>catalog('preview',{...a,action:'constructor'}),/CATALOG_INPUT/)
  assert.throws(()=>catalog('preview',{...a,action:'collect',record:demo({source:'https://github.com/jqlang/jq/',releases:undefined})}),/DUPLICATE/)
  assert.throws(()=>catalog('preview',{...a,action:'collect',record:demo({releases:[{...demo().releases[0],tag:'v11.2.3'}]})}),/INPUT/)
  await assert.rejects(installPreview({...a,pluginId,source:'https://example.org'}),/INSTALL_INPUT/)
  await assert.rejects(installPreview({...a,pluginId:'turing-web'}),/NOT_AUTHORIZED/)
})

async function assignBundle(a,packages=[pluginId,otherPack],items=[],grants=['install','catalog','sync']){
  await save({action:'assign',projectId:a.projectId,packages:['turing-sync','turing-catalog',...packages],items})
  await save({action:'authorize',projectId:a.projectId,grants})
  return {...a,mode:'standard',revision:readRegistry().revision}
}

test('project bundle shares one download, commits once, preserves independent owners and rejects stale plans',async t=>{
  const {a,bind,toolFile,install}=await setup(t)
  const args=await assignBundle(a)
  bind(a,demo(),[pluginId,otherPack])
  let count=0
  const api=installer({fetch:async()=>{count++;return body}})
  const plan=await api.bundlePreview(args)
  assert.equal(plan.packages.filter(p=>p.status==='ready').length,2)
  assert.equal(plan.packages.flatMap(p=>p.approved).length,0)
  assert.equal(plan.tools.length,1)
  assert.deepEqual(plan.tools[0].pluginIds.sort(),[pluginId,otherPack].sort())
  const apply=approve(args,plan)
  assert.equal((await api.bundleApply(apply)).status,'applied')
  assert.equal(count,1)
  assert.equal(receipts().revision,1)
  assert.equal(Object.keys(receipts().links).length,2)
  await assert.rejects(api.bundleApply(apply),/STALE/)
  assert.equal((await api.bundleApply(approve(args,await api.bundlePreview(args)))).status,'unchanged')
  await install(api,{...a,pluginId,action:'rollback'})
  assert(fs.existsSync(toolFile))
  await install(api,{...a,pluginId:otherPack,action:'rollback'})
  assert(!fs.existsSync(toolFile))
})
test('bundle limits partial assignments to carrier plugins and respects exclusions and grants',async t=>{
  const {a,bind,add}=await setup(t,{missing:true,tools:['f3d']})
  const calls=[]
  const api=installer({add:(exe,id)=>{calls.push(id);add(exe,id)},fetch:()=>assert.fail()})
  const args=await assignBundle(a,[otherPack],['skill:turing-three-d','exclude:turing-design'])
  bind(a,demo(),[pluginId,otherPack])
  const plan=await api.bundlePreview(args)
  assert.equal(plan.tools.length,0)
  assert.deepEqual(plan.packages.find(p=>p.pluginId===pluginId).selected,['turing-three-d'])
  assert(!plan.packages.find(p=>p.pluginId===otherPack).selected.includes('turing-design'))
  assert.equal((await api.bundleApply(approve(args,plan))).status,'applied')
  assert.deepEqual(calls.sort(),[pluginId,otherPack].sort())
  const none=await assignBundle(a,[])
  assert.equal((await api.bundlePreview(none)).canApply,false)
  const revoked=await assignBundle(a,[pluginId],[],['sync'])
  await assert.rejects(api.bundlePreview(revoked),/NOT_AUTHORIZED/)
})
test('bundle restores tools on partial CLI failure and can subsequently complete the missing plugin',async t=>{
  const {a,bind,add,toolFile}=await setup(t,{missing:true})
  const args=await assignBundle(a)
  bind(a,demo(),[pluginId,otherPack])
  let calls=0
  const api=installer({fetch:async()=>body,add:(exe,id)=>{if(++calls===2)throw Error('reject');add(exe,id)}})
  await assert.rejects(api.bundleApply(approve(args,await api.bundlePreview(args))),/INSTALL_PARTIAL/)
  assert(!fs.existsSync(toolFile))
  assert.equal(receipts().revision,0)
  const retry=await api.bundlePreview(args)
  assert.equal(retry.packages.filter(p=>p.pluginAction==='install').length,1)
  assert.equal((await api.bundleApply(approve(args,retry))).status,'applied')
  assert.equal(calls,3)
})
test('bundle aborts if a project changes during staging',async t=>{
  const {a,bind,toolFile}=await setup(t)
  const args=await assignBundle(a)
  bind(a)
  const api=installer({fetch:async()=>{await assignBundle(a,[otherPack]);return body}})
  await assert.rejects(api.bundleApply(approve(args,await api.bundlePreview(args))),/STALE/)
  assert(!fs.existsSync(toolFile))
  assert.equal(receipts().revision,0)
})
test('a legacy empty Career pack is preserved with no tool, installation or grant',async t=>{
  const {a,market}=await setup(t)
  const id='turing-career',version='0.1.1'
  const listing=join(market,'.agents/plugins/marketplace.json')
  const doc=JSON.parse(fs.readFileSync(listing,'utf8'))
  doc.plugins.push({name:id,source:{source:'local',path:'./plugins/'+id},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'}})
  write(listing,doc)
  const dir=join(market,'plugins',id)
  fs.cpSync(join(repo,'plugins',id),dir,{recursive:true,filter:file=>file!==join(repo,'plugins',id,'skills')})
  for(const name of ['pack.json','.codex-plugin/plugin.json','requirements.json','skill-index.json']){
    const file=join(dir,name),value=JSON.parse(fs.readFileSync(file,'utf8'))
    value.version=version
    if(name==='.codex-plugin/plugin.json')delete value.skills
    if(name==='pack.json'){value.skills=[];value.slots[0].status='pending'}
    if(name==='skill-index.json')value.skills=[]
    write(file,value)
  }
  const args=await assignBundle(a,[id])
  const plan=await installer({add:()=>assert.fail(),fetch:()=>assert.fail()}).bundlePreview(args)
  const row=plan.packages.find(p=>p.pluginId===id)
  assert.equal(row.status,'pending')
  assert.equal(row.pluginAction,'preserve')
  assert.deepEqual(row.selected,[])
  assert.deepEqual(row.approved,[])
  assert.deepEqual(plan.tools,[])
  assert.equal(plan.canApply,false)
})

test('one page ticket covers 15 saved packages across three roots with empty items, including all nine business packs',async t=>{
  const {a,b,market,dir}=await setup(t)
  const third=join(dir,'three')
  fs.mkdirSync(third)
  const roots=[a.root,b.root,canonical(third)]
  const packages=packageIds.filter(id=>id!=='turing-manager')
  assert.equal(packages.length,15)
  const listing=join(market,'.agents/plugins/marketplace.json')
  const doc=JSON.parse(fs.readFileSync(listing,'utf8'))
  for(const name of featurePackages.filter(id=>![pluginId,otherPack].includes(id))){
    fs.cpSync(join(repo,'plugins',name),join(market,'plugins',name),{recursive:true})
    doc.plugins.push({name,source:{source:'local',path:'./plugins/'+name},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'}})
  }
  write(listing,doc)
  const projectId=a.projectId
  await save({action:'link',projectId,sidebarId:projectId,name:projectId,roots,packages,items:[]})
  await save({action:'authorize',projectId,grants:['install']})
  const {revision,projects}=await run('private_status',{})
  const project=projects.find(p=>p.projectId===projectId)
  assert.deepEqual(project.items,[])
  const service=packService({sync:run})
  const req={op:'preview',kind:'bundle',projectId,index:project.roots.indexOf(b.root),revision,input:{mode:'light'}}
  const plan=await service.request(req)
  assert.equal(plan.root,b.root)
  assert.equal(plan.packages.length,9)
  assert(plan.packages.every(p=>p.assigned.length))
  for(const p of plan.packages){
    assert.equal(p.status,'ready',p.pluginId)
    assert.ok(['reuse','install'].includes(p.pluginAction))
    assert.ok(p.selected.length)
    assert.deepEqual(p.selected,p.assigned.filter(k=>p.active.includes(k)))
    assert.deepEqual(p.approved,[])
  }
  assert(plan.canApply&&plan.ticket)
  await assert.rejects(service.request({...req,input:{mode:'light',pluginId}}),/INPUT/)
  const {ticket}=await service.request(req)
  await service.request({op:'cancel',ticket})
  await assert.rejects(service.request({op:'confirm',ticket,confirm:true}),/STALE/)
  const scoped=await service.request({...req,projectId:b.projectId,index:0})
  assert(!scoped.canApply&&!scoped.ticket)
  const next=await service.request(req)
  await save({action:'authorize',projectId,grants:['sync']})
  await assert.rejects(service.request({op:'confirm',ticket:next.ticket,confirm:true}),/STALE/)
})

test('bundle page confirms once, rejects injected paths and handles blocking pins without a ticket',async t=>{
  const {a}=await setup(t)
  const {revision}=await assignBundle(a)
  const request={op:'preview',kind:'bundle',index:0,projectId:a.projectId,revision,input:{mode:'light'}}
  const service=packService({sync:run})
  await assert.rejects(service.request({...request,input:{mode:'light',root:a.root}}),/INPUT/)
  const {ticket}=await service.request(request)
  const confirmation={op:'confirm',ticket,confirm:true}
  assert.equal((await service.request(confirmation)).status,'unchanged')
  await assert.rejects(service.request(confirmation),/STALE/)
  const pinned=await assignBundle(a,[pluginId,otherPack],['version:'+pluginId+'@0.9.0'])
  const blocked=await service.request({...request,revision:pinned.revision})
  assert(!blocked.ticket&&!blocked.canApply)
  assert.equal(blocked.packages.find(p=>p.pluginId===pluginId).status,'blocked')
})
test('bundle skips optional failed downloads and keeps each participant report accurate',async t=>{
  const {a}=await setup(t,{tools:['jq']})
  const args={...await assignBundle(a),mode:'full'}
  const api=installer({platform:'linux-x64',fetch:async()=>{throw Error('offline')}})
  const result=await api.bundleApply(approve(args,await api.bundlePreview(args)))
  assert.equal(result.tools[0].state,'unavailable')
  assert.equal(result.packages.find(p=>p.pluginId===pluginId).tools[0].action,'skip')
  assert.equal(receipts().revision,0)
})

test('Ponytail is discoverable as a reference without a download or package grant',async t=>{
 const {a}=await setup(t)
 const result=catalog('status',{...a,query:'Ponytail'})
 const item=result.builtins.find(x=>x.name==='Ponytail')
 assert.equal(item.kind,'skill')
 assert.equal(item.version,'5.4.0')
 assert.equal(item.license,'MIT')
 assert.equal(item.releases,undefined)
 assert.equal(result.total,0)
})

test('Ponytail attribution leaves current and previous user records readable and preserves tool reservations',async t=>{
 const {a}=await setup(t)
 const source=tools.find(x=>x.name==='Ponytail')
 assert(!builtins.has(source.id))
 const record={...source,id:'ponytail',name:'My local Ponytail'}
 commit(a,{action:'collect',record})
 commit(a,{action:'review',id:record.id,verified:true})
 const view=()=>catalog('status',{...a,query:'ponytail'})
 assert.deepEqual(view().items[0].record,record)
 assert.equal(view().canRollback,true)
 commit(a,{action:'rollback'})
 assert.deepEqual(view().items[0].record,record)
 assert.equal(view().items[0].reviewed,null)
 assert.throws(()=>validateRecord({...record,id:'f3d'}),/CATALOG_RESERVED/)
 assert.throws(()=>validateRecord({...record,source:builtins.get('f3d').source}),/CATALOG_DUPLICATE/)
})

test('Blender Skills is reference-only and existing sources survive case, git suffix and rollback',async t=>{
 const {a}=await setup(t)
 const id='blender-skills-v130'
 const view=(query='blender-skills')=>catalog('status',{...a,query})
 const source=view().builtins.find(r=>r.id===id)
 assert.equal(source.kind,'skill')
 assert.equal(source.version,'1.3.0')
 assert.equal(source.author,'arjun988')
 assert.equal(source.source,'https://github.com/arjun988/blender-skills')
 assert.equal(source.license,'MIT')
 assert.match(source.manual,/904f095d8f36a6e72adaebb08d07f884a074743d/)
 assert.equal(source.releases,undefined)
 assert.equal(builtins.has(id),false)
 const aliases=[source.source,source.source+'.git',source.source+'/',source.source+'.git/',source.source.toUpperCase()+'.GIT/']
 for(const query of [...aliases,'三维建模','Blender 建模'])assert.ok(view(query).builtins.some(x=>x.id===id),query)
 const record={...source,id:'blender-skills',source:'https://github.com/Arjun988/Blender-Skills.git',name:'Saved reference',features:['modeling'],purpose:'Local reference'}
 commit(a,{action:'collect',record})
 const fingerprint=view().items[0].fingerprint
 assert.throws(()=>catalog('preview',{...a,action:'collect',record:source}),/CATALOG_DUPLICATE/)
 commit(a,{action:'review',id:record.id,verified:true})
 for(const q of [...aliases,'blender-skills','三维建模','Blender 建模']){
   const result=view(q)
   assert.ok(!result.builtins.some(r=>r.id===id))
   assert.deepEqual(result.items[0].record,record)
   assert.equal(result.items[0].fingerprint,fingerprint)
 }
 commit(a,{action:'rollback'})
 assert.equal(view().items[0].reviewed,null)
 assert.deepEqual(view().items[0].record,record)
 assert.equal(view().items[0].fingerprint,fingerprint)
})

test('Crayon status tolerates local separator style and one trailing separator only',async t=>{
  const {flags,a}=await setup(t)
  const {crayonStatus}=await import('../plugins/turing-mcp/crayon-source.mjs')
  for(const f of ['crayon-source.mjs'])assert.deepEqual(fs.readFileSync(join(repo,'plugins/turing-mcp',f)),fs.readFileSync(join(repo,'plugins/turing-manager',f)))
  const base=flags.TOOLS_ROOT
  for(const dir of [base,base.replaceAll('\\','/'),base+path.sep]){
    process.env.TOOLS_ROOT=dir
    assert.equal(crayonStatus(a.root).status,'missing',dir)
  }
  const link=join(flags.DEV_ROOT,'junction')
  fs.symlinkSync(base,link,'junction')
  for(const dir of [base+path.sep+'.',base+path.sep+'..',base+path.sep+path.sep,path.parse(base).root,'//invalid/share',link]){
    process.env.TOOLS_ROOT=dir
    assert.equal(crayonStatus(a.root).status,'unverified',dir)
  }
})
test('Crayon is a full mode dependency only for projects explicitly authorized for animation',async t=>{
  const {a,flags}=await setup(t,{tools:['f3d','crayon-humans']})
  const api=installer({fetch:()=>assert.fail()})
  const grants=['install','sync','catalog','packs']
  for(const args of [[[pluginId]],[[pluginId],['exclude:turing-animation-rigging'],grants]]){
    await assignBundle(a,...args)
    const plan=await api.preview({...a,action:'install',pluginId,mode:'full'})
    assert(!plan.tools.some(x=>x.id==='crayon-humans'))
  }
  const args=await assignBundle(a,[],['skill:turing-animation-rigging'],grants)
  assert.deepEqual((await api.preview({...a,action:'install',pluginId,mode:'full'})).tools.map(t=>t.id),['crayon-humans'])
  for(const mode of ['light','standard','full']){
    const plan=await api.bundlePreview({...args,mode})
    assert.deepEqual(plan.tools.map(x=>x.id),['crayon-humans'])
    const [row]=plan.tools
    assert.equal(row.action,mode==='full'?'download':'skip')
    if(mode==='full'){
      assert.equal(row.commit,'ecaa46b1ecac1da9aa24472ba515ad17c90b91c9')
      assert.equal(row.gitTree,'34be0662d46aa4f1f069293b1feb8f4228bb9846')
      assert.equal(row.bytes,297114176)
    }
  }
  assert.deepEqual(fs.readdirSync(flags.TOOLS_ROOT),[])
  write(join(flags.TOOLS_ROOT,'crayon-humans','package.json'),{name:'crayon-humans',version:'0.1.0'})
  const [bad]=(await api.bundlePreview({...args,mode:'full'})).tools
  assert.equal(bad.state,'conflict')
  assert.equal(bad.action,'skip')
})

test('Crayon isolated Git transport stages only a pinned plain tree, reuses and rolls back once',async t=>{
  const {a,dir,flags,install}=await setup(t,{tools:['f3d','crayon-humans']})
  const source=join(repo,'plugins/turing-manager'),fixture=join(dir,'test-only-manager')
  // This temporary copy alone consumes a synthetic repository. Never teach the actual
  // installer a fixture digest, URL, alternate executable or transport override.
  fs.mkdirSync(fixture)
  for(const file of fs.readdirSync(source).filter(f=>f.endsWith('.mjs')))fs.copyFileSync(join(source,file),join(fixture,file))
  const data='{"name":"crayon-humans","version":"0.1.0"}'
  const oid=(type,b)=>createHash('sha1').update(type+' '+b.length+'\0').update(b).digest()
  const blob=oid('blob',data)
  const tree=oid('tree',Buffer.concat([Buffer.from('100644 package.json\0'),blob])).toString('hex')
  const hash=blob.toString('hex'),commit='e'.repeat(40)
  const text=f=>fs.readFileSync(join(fixture,f),'utf8')
  write(join(fixture,'crayon-source.mjs'),text('crayon-source.mjs').replace(/ commit:'.+[\r\n]+ files:.+/,
    ' commit:"'+commit+'",tree:"'+tree+'",files:1,dirs:0,bytes:'+data.length+',maxFile:'+data.length))
  const installerSource=text('crayon-install.mjs')
  assert(installerSource.includes("import {execFile} from 'node:child_process'"))
  const gitImport=installerSource.match(/^import \{gitPath\} from ['"]([^'"]+)['"]$/m)
  assert.equal(gitImport?.[1],'./update-source.mjs')
  const dependency=path.resolve(fixture,gitImport[1])
  assert.ok(fs.lstatSync(dependency).isFile())
  assert.deepEqual(fs.readFileSync(dependency),fs.readFileSync(join(source,'update-source.mjs')))
  assert.equal(typeof (await import(pathToFileURL(dependency))).gitPath,'function')
  const replies={init:'',fetch:'','rev-parse':commit+'\n'+tree+'\n','ls-tree':'100644 blob '+hash+' '+data.length+'\tpackage.json\0',
    'cat-file':hash+' blob '+data.length+'\n'+data+'\n'}
  const mockFile=join(fixture,'git-fixture.mjs')
  const mockSource=[
    'import assert from "node:assert/strict"',
    'export const calls=[], replies='+JSON.stringify(replies),
    'export function execFile(exe,args,options,cb){',
    ' assert.equal(exe,"fixture")',
    ' assert.equal(options.env.GIT_ALLOW_PROTOCOL,"https")',
    ' const op=args.find(a=>Object.hasOwn(replies,a))',
    ' calls.push(op)',
    ' return {stdin:{on(){},end(){cb(null,Buffer.from(replies[op]))}}}',
    '}'
  ].join('\n')
  write(mockFile,mockSource)
  assert.ok(fs.lstatSync(mockFile).isFile())
  assert.equal(path.relative(mockFile,fs.realpathSync.native(mockFile)),'')
  assert.equal(fs.readFileSync(mockFile,'utf8'),mockSource)
  const mockURL=pathToFileURL(mockFile).href
  const {calls}=await import(mockURL)
  write(join(fixture,'crayon-install.mjs'),installerSource.replace("import {execFile} from 'node:child_process'",
    'import {execFile} from '+JSON.stringify(mockURL)).replace(gitImport[0],"const gitPath=()=>'fixture'"))
  const load=name=>import(pathToFileURL(join(fixture,name)))
  const api=(await load('install.mjs')).installer({fetch:()=>assert.fail()})
  const args={...await assignBundle(a,[],['skill:turing-animation-rigging'],['install','sync','catalog','packs']),mode:'full'}
  const plan=await api.bundlePreview(args)
  assert.deepEqual(calls,[])
  assert.equal(plan.tools[0].gitTree,tree)
  assert.equal((await api.bundleApply(approve(args,plan))).status,'applied')
  assert.deepEqual(calls,Object.keys(replies))
  const dest=join(flags.TOOLS_ROOT,'crayon-humans')
  assert.deepEqual(fs.readdirSync(dest),['package.json'])
  assert.equal(fs.readFileSync(join(dest,'package.json'),'utf8'),data)
  const {verifyCrayon:verifyReal}=await import('../plugins/turing-manager/crayon-source.mjs')
  assert.throws(()=>verifyReal(dest),/CRAYON_UNVERIFIED/)
  const next=await api.bundlePreview(args)
  assert.equal(next.tools[0].action,'reuse')
  assert.equal((await api.bundleApply(approve(args,next))).status,'unchanged')
  assert.deepEqual(calls,Object.keys(replies))
  await install(api,{...a,pluginId,action:'rollback'})
  assert(!fs.existsSync(dest))
})

test('n8n references remain searchable and do not create installer reservations',async t=>{
 const {a}=await setup(t)
 const id='zie619-n8n-workflows'
 const view=query=>catalog('status',{...a,query})
 const entry=view('工作流参考').builtins.find(r=>r.id===id)
 assert.equal(entry.kind,'workflow')
 assert.equal(entry.license,'MIT')
 assert(!entry.releases&&!builtins.has(id))
 assert.equal(entry.version,'94007c1445d9258a7da116646b79473e7c7c3282')
 assert.throws(()=>catalog('preview',{...a,action:'collect',id}))
 const prior={...entry,id:'my-flow',name:'Team reference',source:entry.source.toLowerCase()+'.git',features:['team only']}
 commit(a,{action:'collect',record:prior})
 for(const q of ['工作流参考',entry.source,'n8n']){
  const result=view(q)
  assert(!result.builtins.some(r=>r.id===id))
  assert.deepEqual(result.items[0].record,prior)
 }
})
