import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { keeper } from '../plugins/turing-keeper/core.mjs'
import { privateSettings } from '../plugins/turing-sync/private-settings.mjs'
import {run as sync} from '../plugins/turing-sync/sync.mjs'

const source=fileURLToPath(new URL('../plugins/turing-keeper/',import.meta.url))
const projectId='gallery'
const finding={
  designId:'map-labels',module:'map',scope:'feature',finding:'observation',version:1,
  title:'Map labels',summary:'The map uses place labels.',body:'The UI preserves text alternatives.',
  citations:[{path:'map.js',line:2}]
}
const approved=(data,{expiresAt,previewId})=>({...data,previewId,expiresAt,confirm:true})
const configure=async data=>{
  const {previewId}=await privateSettings('private_preview',data)
  return privateSettings('private_apply',{...data,previewId,confirm:true})
}
const link=(projectId,...roots)=>configure({action:'link',projectId,sidebarId:'slot-'+projectId,
  name:projectId,packages:['turing-keeper'],items:[],roots})
const grant=(id=projectId,grants=['keeper'])=>configure({action:'authorize',projectId:id,grants})

async function fixture(t,managed=true){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'keeper-design-'))
  const env={...process.env}
  const root=path.join(dir,'Sample A')
  const base=path.join(dir,'keeper')
  const local=path.join(root,'map.js')
  fs.mkdirSync(root)
  fs.writeFileSync(local,'// private fixture content\nconst label=true\n')
  process.env.TURING_SYNC_HOME=path.join(dir,'sync')
  process.env.TURING_KEEPER_HOME=base
  t.after(()=>{
    for(const k of ['TURING_SYNC_HOME','TURING_KEEPER_HOME']){
      if(k in env)process.env[k]=env[k]
      else delete process.env[k]
    }
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
  })
  const run=(action,data={})=>keeper(action,{root,projectId,...data})
  const preview=(data=finding)=>run('design_preview',data)
  const save=data=>run('design_apply',approved(data,preview(data)))
  const read=(args={designId:finding.designId})=>run('design_context',args)
  if(managed){
    await link(projectId,root)
    await grant()
  }
  return {dir,root,local,base,run,preview,save,read}
}

test('private project notes never enter a prior queue, exchange, design, knowledge or a different binding',async t=>{
  const {root,dir,run}=await fixture(t,false)
  const peer=path.join(dir,'Other')
  const folder=path.join(dir,'Exchange')
  for(const target of [peer,folder])fs.mkdirSync(target)
  const scope={root,projectId},options={...scope,includeAssets:true,includeKnowledge:true}
  run('bind')
  run('bind',{root:peer,projectId:'other'})
  const proof={eventId:'approved',kind:'test',summary:'Approved fixture',evidence:['map.js']}
  run('apply',approved(proof,run('preview',proof)))
  // Configure a disposable profile only. No fetch, publish, probe or Git run.
  sync('git_configure',{url:'https://github.com/example/isolated-fixture.git',confirm:true})
  const plan=sync('git_preview',options)
  const ids=plan.items.map(row=>row.id)
  assert.equal(ids.length,1)
  sync('git_queue',{...options,ids,confirm:true,public:true,profile:plan.profile,previewId:plan.previewId})
  const note={eventId:'private-sketch',kind:'note',summary:'LOCAL_ONLY_SKETCH',evidence:['map.js']}
  run('apply',approved(note,run('preview',note)))
  assert.equal(run('query',{query:note.summary}).matches,1)
  assert.equal(run('query',{root:peer,projectId:'other',query:note.summary}).matches,0)
  assert.equal(run('knowledge_query',{history:true}).total,0)
  assert.deepEqual(sync('git_status',scope).pendingIds,ids)
  for(const filter of [scope,options]){
    for(const result of [sync('exchange_preview',{...filter,folder}),sync('git_preview',filter)]){
      assert.deepEqual(result.items.map(row=>row.entry.eventId),[proof.eventId])
      assert.ok(!JSON.stringify(result).includes(note.summary))
    }
  }
  const exchange=sync('exchange_preview',{...options,folder})
  assert.equal(sync('exchange_apply',{...options,folder,previewId:exchange.previewId,ids,confirm:true}).pushed,1)
  for(const name of fs.readdirSync(folder,{recursive:true})){
    const file=path.join(folder,name)
    if(fs.statSync(file).isFile())assert.doesNotMatch(fs.readFileSync(file,'utf8'),/private-sketch|LOCAL_ONLY_SKETCH/)
  }
  await link(projectId,root)
  await grant()
  assert.equal(run('design_context',{query:note.summary}).total,0)
  assert.equal(run('query',{query:note.summary}).matches,1)
})

test('the same finding across two roots or sessions yields one suggestion, without bypassing exclusions',async t=>{
  const {root,dir,run}=await fixture(t,false)
  const peer=path.join(dir,'Peer')
  fs.mkdirSync(peer)
  fs.writeFileSync(path.join(peer,'map.js'),'true')
  await link(projectId,root,peer)
  await grant()
  run('bind')
  run('bind',{root:peer})
  const args={eventId:'turn-01',candidates:[{kind:'method',original:true,reusable:true,validation:'verified',
    summary:'将原始索引与屏幕坐标分开缓存，避免拖动图层改变数据来源',verification:'验证三个缩放档位和反向滚动全部通过',
    reuse:'另一套跨设备绘图项目同样依赖原始索引',evidence:['map.js']}]}
  assert.equal(run('finish',args).suggest,true)
  assert.equal(run('finish',{...args,eventId:'turn-02',root:peer}).suggest,false)
  await configure({action:'assign',projectId,packages:['turing-keeper'],items:['exclude:keeper_finish']})
  await grant()
  assert.throws(()=>run('finish',args),/PACKAGE_NOT_ASSIGNED/)
})

test('design uses an explicit authorized root, an active binding and both operation permissions',async t=>{
  const {root,run,preview,read}=await fixture(t,false)
  run('bind')
  assert.throws(()=>preview(),/authorized sidebar/)
  assert.throws(()=>read(),/authorized sidebar/)
  await link(projectId,root)
  assert.throws(()=>read(),/NOT_AUTHORIZED/)
  const status=await grant()
  assert.equal(status.switches.knowledge,false)
  assert.throws(()=>read({projectId:undefined,module:'map'}),/authorized sidebar/)
  assert.throws(()=>read({projectId:'other',module:'map'}))
  assert.throws(()=>read({module:'map',allRoots:true}))
  const original=approved(finding,preview())
  await grant(projectId,[])
  assert.throws(()=>run('design_apply',original),/NOT_AUTHORIZED/)
  await grant()
  assert.throws(()=>run('design_apply',original),/approval/)
  run('pause')
  assert.throws(()=>read(),/paused/)
  assert.throws(()=>preview(),/paused/)
  run('resume')
  for(const denied of ['knowledge_query','design_context','knowledge_preview','design_preview','knowledge_apply','design_apply']){
    await configure({action:'assign',projectId,packages:['turing-keeper'],items:['exclude:keeper_'+denied]})
    await grant()
    if(denied.endsWith('query')||denied==='design_context'){
      assert.throws(()=>read(),/PACKAGE_NOT_ASSIGNED/)
      assert.throws(()=>preview(),/PACKAGE_NOT_ASSIGNED/)
    }else if(denied.endsWith('preview'))assert.throws(()=>preview(),/PACKAGE_NOT_ASSIGNED/)
    else assert.throws(()=>run('design_apply',approved(finding,preview())),/PACKAGE_NOT_ASSIGNED/)
  }
  await configure({action:'assign',projectId,packages:[],items:['mcp:keeper_design_context','mcp:keeper_knowledge_query']})
  await grant()
  assert.equal(read().status,'gap')
  assert.throws(()=>preview(),/PACKAGE_NOT_ASSIGNED/)
})

test('a design draft checks scope, cited lines and byte changes, never persisting source or sharing via knowledge',async t=>{
  const {root,base,local,run,preview,read}=await fixture(t)
  const state=()=>{
    const files=fs.existsSync(base)?fs.readdirSync(base):[]
    return files.length?fs.readFileSync(path.join(base,files[0]),'utf8'):null
  }
  const before=state()
  assert.equal(before,null)
  const p=preview()
  assert.equal(p.previous,null)
  assert.equal(p.item.visibility,'private')
  assert.equal(state(),before)
  assert.equal(read().status,'gap')
  for(const patch of [
    {body:'token=example'}, {summary:'me@example.test'}, {module:'../other'}, {visibility:'public'},
    {citations:[]}, {citations:[...finding.citations,...finding.citations]},
    {finding:'decision'}, {finding:'retired',citations:[]}, {decisionConfirmed:true},
    {scope:'all'}, {projectId:'different'}, {transcript:'no'}, {module:'session'}, {version:3}
  ])assert.throws(()=>preview({...finding,...patch}))
  const ok=approved(finding,p)
  for(const patch of [{confirm:false},{body:'changed'},{expiresAt:1},{scope:'files'},{module:'other'},
    {citations:[{path:'map.js',line:1}]},{finding:'decision',decisionConfirmed:true}]){
    assert.throws(()=>run('design_apply',{...ok,...patch}))
  }
  const original=fs.statSync(local)
  fs.writeFileSync(local,'// private fixture content\nconst label=null\n')
  fs.utimesSync(local,original.atime,original.mtime)
  assert.equal(fs.statSync(local).size,original.size)
  assert.throws(()=>run('design_apply',ok),/approval/)
  assert.equal(state(),before)
  const current=approved(finding,preview())
  const saved=run('design_apply',current)
  assert.equal(saved.status,'saved')
  assert.equal(run('design_apply',current).status,'unchanged')
  assert.equal(run('knowledge_query',{history:true}).total,0)
  assert.equal(run('query').count,0)
  assert.deepEqual(fs.readdirSync(root),['map.js'])
  for(const text of [state(),JSON.stringify(saved)]){
    assert.ok(!text.includes('private fixture content'))
    assert.ok(!text.includes(root))
  }
  const event={kind:'test',eventId:'event',summary:'Fixture',evidence:['map.js']}
  run('apply',approved(event,run('preview',event)))
  const idea={knowledgeRequested:true,knowledgeId:finding.designId,version:1,section:'灵感库',scenario:'设计与创作',
    assetType:'知识与规范',title:'A note',summary:'Private',body:'Independent note'}
  run('knowledge_apply',approved(idea,run('knowledge_preview',idea)))
  assert.deepEqual(read().items[0].contentId,saved.contentId)
  assert.equal(run('knowledge_query').total,1)
})

test('project and file sampling produce scoped context with explicit verification, conflicts, history and retirement',async t=>{
  const {root,local,preview,save,read}=await fixture(t)
  fs.writeFileSync(path.join(root,'spec.md'),'Initial decision')
  const decision={...finding,finding:'decision',decisionConfirmed:true,scope:'project',
    citations:[...finding.citations,{path:'spec.md',line:1}]}
  const a=save(decision)
  assert.equal(read({query:'labels',module:'map'}).items[0].freshness,'unchecked')
  assert.equal(read({query:'dialog'}).status,'gap')
  assert.equal(read({paths:['other.md']}).status,'gap')
  assert.equal(read({paths:['map.js']}).items[0].usableDecision,false)
  const refs={paths:['map.js','spec.md']}
  assert.equal(read(refs).items[0].usableDecision,true)
  assert.throws(()=>read({}))
  assert.throws(()=>read({query:'map',history:true}))
  assert.throws(()=>read({module:'map',limit:9}))
  fs.writeFileSync(local,'// changed\nconst label=false')
  fs.unlinkSync(path.join(root,'spec.md'))
  const bad=read(refs).items[0]
  assert.equal(bad.usableDecision,false)
  assert.equal(bad.freshness,'stale')
  assert.deepEqual(bad.citations.map(c=>c.check),['changed','unavailable'])
  const b={...finding,finding:'conflict',scope:'files',version:2,supersedes:a.contentId,summary:'Evidence diverged.'}
  assert.equal(preview(b).previous.contentId,a.contentId)
  assert.throws(()=>preview({...b,supersedes:'a'.repeat(64)}))
  const saved=save(b)
  assert.equal(read().total,1)
  assert.equal(read(refs).items[0].finding,'conflict')
  assert.equal(read(refs).items[0].usableDecision,false)
  const history={designId:finding.designId,history:true,limit:1}
  assert.equal(read(history).next,1)
  assert.equal(read({...history,offset:1}).items[0].freshness,'historical')
  save({...b,version:3,supersedes:saved.contentId,finding:'retired',citations:[]})
  assert.equal(read().status,'gap')
  assert.equal(read(history).total,3)
  assert.equal(read(history).items[0].freshness,'historical')
})

test('evidence rejects escapes, aliases, nested projects and unreviewed or sensitive files',async t=>{
  const {dir,root,preview,run}=await fixture(t)
  const outside=path.join(dir,'outside.md')
  fs.writeFileSync(outside,'do not read')
  fs.linkSync(outside,path.join(root,'alias.md'))
  fs.symlinkSync(dir,path.join(root,'back'),process.platform==='win32'?'junction':'dir')
  fs.writeFileSync(path.join(root,'binary.md'),Buffer.from([1,0,2]))
  fs.writeFileSync(path.join(root,'large.md'),'x'.repeat(1024*1024+1))
  fs.writeFileSync(path.join(root,'session.json'),'sensitive metadata')
  const nested=path.join(root,'nested')
  fs.mkdirSync(nested)
  fs.writeFileSync(path.join(nested,'source.js'),'const b=1')
  await link('child',nested)
  for(const file of [
    '.env','.git/config','.codex/config.toml','../outside.md',outside,'binary.md',
    'alias.md','large.md','session.json','back/outside.md','missing.md','nested/source.js'
  ])assert.throws(()=>preview({...finding,citations:[{path:file,line:1}]}))
  assert.throws(()=>preview({...finding,citations:[{path:'map.js',line:3}]}))
  assert.throws(()=>run('preview',{kind:'test',eventId:'no',summary:'Must fail',evidence:['nested/source.js']}))
})

test('shared roots, multi-root and revocation keep private design versions isolated',async t=>{
  const {dir,root,run,save,read}=await fixture(t)
  const second=path.join(dir,'OtherRoot')
  fs.mkdirSync(second)
  await link(projectId,root,second)
  await grant()
  run('bind',{root:second})
  save(finding)
  await link('other',root)
  await grant('other')
  run('bind',{projectId:'other'})
  assert.equal(read().total,1)
  assert.equal(read({root:second,module:'map'}).total,0)
  assert.equal(read({projectId:'other',module:'map'}).total,0)
  assert.throws(()=>read({projectId:undefined,module:'map'}),/PROJECT_ID_REQUIRED/)
  await configure({action:'remove',projectId,mode:'unmanage'})
  assert.throws(()=>read(),/NOT_AUTHORIZED/)
  assert.equal(read({projectId:'other',module:'map'}).total,0)
})

test('cold cache, three discoverable skills, CLI and stdio MCP run without another package on the search path',async t=>{
  const {dir,root}=await fixture(t)
  const cache=path.join(dir,'isolated keeper')
  fs.cpSync(source,cache,{recursive:true})
  const manifest=JSON.parse(fs.readFileSync(path.join(cache,'.codex-plugin','plugin.json'),'utf8'))
  const skills=path.join(cache,manifest.skills)
  for(const name of ['turing-keeper','keeper-design-distill','keeper-design-context']){
    assert.ok(fs.readFileSync(path.join(skills,name,'SKILL.md'),'utf8').replaceAll('\r\n','\n').includes('name: '+name+'\n'))
  }
  const spec=JSON.parse(fs.readFileSync(path.join(cache,'.mcp.json'),'utf8')).mcpServers.turing_keeper
  assert.deepEqual(spec.args,['./keeper.mjs','mcp'])
  const entryFile=path.join(cache,spec.args[0])
  assert.ok(fs.statSync(entryFile).isFile())
  function send(action,input){
    const child=spawnSync(process.execPath,[entryFile,action],
      {cwd:dir,timeout:9000,encoding:'utf8',input})
    assert.equal(child.status,0,child.stderr)
    return child.stdout.trim().split('\n').map(s=>JSON.parse(s))
  }
  const args={root,projectId}
  const [notice]=send('hook',JSON.stringify({hook_event_name:'UserPromptSubmit',cwd:root}))
  assert.match(notice.hookSpecificOutput.additionalContext,/keeper_design_context/)
  const [p]=send('design_preview',JSON.stringify({...args,...finding}))
  const invoke=(name,data)=>({method:'tools/call',params:{name:'keeper_design_'+name,arguments:{...args,...data}}})
  const batch=[{method:'tools/list'},invoke('preview',finding),invoke('apply',approved(finding,p)),
    invoke('context',{paths:['map.js']}),invoke('context',{query:'map',projectId:'other'})]
  const responses=send('mcp',batch.map((req,id)=>JSON.stringify({jsonrpc:'2.0',id,...req})).join('\n')+'\n')
  const tools=responses[0].result.tools.filter(x=>x.name.startsWith('keeper_design_'))
  assert.deepEqual(tools.map(x=>x.annotations.readOnlyHint),[true,false,true])
  for(const tool of tools){
    assert.ok(tool.inputSchema.required.includes('projectId'))
    for(const k of tool.inputSchema.required)assert.ok(tool.inputSchema.properties[k])
  }
  const reply=i=>JSON.parse(responses[i].result.content[0].text)
  assert.equal(reply(1).status,'preview')
  assert.equal(reply(2).status,'saved')
  assert.equal(reply(3).items[0].freshness,'current')
  assert.equal(reply(3).items[0].usableDecision,false)
  assert.equal(responses[4].result.isError,true)
  const [viaCli]=send('design_context',JSON.stringify({...args,query:'map'}))
  assert.equal(viaCli.items[0].contentId,p.contentId)
})
