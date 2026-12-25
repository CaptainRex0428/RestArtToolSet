import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {run} from '../plugins/turing-sync/sync.mjs'
import {keeper} from '../plugins/turing-keeper/core.mjs'

const status=()=>run('private_status')
const preview=o=>run('private_preview',o)
const commit=(o,p)=>run('private_apply',{...o,previewId:p.previewId,confirm:true})
const save=async o=>commit(o,await preview(o))
const sync={action:'sync'}
const link=(projectId,...roots)=>({action:'link',sidebarId:'sidebar-'+projectId,name:'Demo '+projectId,projectId,roots,
  packages:['turing-keeper','turing-sync'],items:['skill:example']})
const grant=projectId=>({action:'authorize',projectId,grants:['keeper','sync']})
const restore=mode=>({action:'restore',mode})
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'private-settings-'))
  const make=name=>{const p=path.join(dir,name);fs.mkdirSync(p);return p}
  const a=make('source'),b=make('extra'),folder=make('cloud')
  const env={...process.env}
  const device=n=>{
    process.env.TURING_SYNC_HOME=path.join(dir,n+'-sync')
    process.env.TURING_KEEPER_HOME=path.join(dir,n+'-keeper')
  }
  device('one')
  t.after(()=>{
    for(const k of ['TURING_SYNC_HOME','TURING_KEEPER_HOME'])if(env[k])process.env[k]=env[k];else delete process.env[k]
    fs.rmSync(dir,{force:true,recursive:true,maxRetries:3})
  })
  return {a,b,dir,folder,device,setup:{action:'settings',target:{type:'folder',folder},switches:{projects:true}},
    remote:()=>fs.readFileSync(path.join(folder,'restart-settings-v1.json'),'utf8')}
}

test('project isolation, multi-root membership, exact legacy takeover, stale grants and removal',async t=>{
  const {a,b,folder}=fixture(t)
  const first={root:a,projectId:'A'},other={root:a,projectId:'B'}
  keeper('bind',first)
  const cmd=link('A',b,a)
  const before=await preview(cmd)
  assert.equal((await status()).revision,0)
  await assert.rejects(commit({...cmd,roots:[b]},before),/STALE/)
  const saved=await commit(cmd,before)
  assert.equal((await commit(cmd,before)).result,'already_applied')
  assert.equal(saved.projects[0].roots[0].toLowerCase(),b.toLowerCase())
  assert.throws(()=>keeper('status',first),/AUTHORIZED/)
  assert.throws(()=>run('preview',{root:folder,roots:[a]}),/AUTHORIZED/)
  await save(grant('A'))
  assert.equal(keeper('status',first).bound,true)
  keeper('bind',{root:b,projectId:'A'})
  await save(link('B',a))
  await save(grant('B'))
  assert.throws(()=>keeper('status',{root:a}),/PROJECT_ID_REQUIRED/)
  assert.throws(()=>run('status',{root:a}),/PROJECT_ID_REQUIRED/)
  assert.throws(()=>run('preview',{...other,roots:[b]}),/Workspace/)
  assert.throws(()=>keeper('status',{root:b,projectId:'B'}),/AUTHORIZED/)
  assert.equal(keeper('status',other).bound,false)
  keeper('bind',other)
  keeper('pause',other)
  assert.equal(keeper('status',first).paused,false)
  const stale=run('preview',first)
  await save(grant('A'))
  assert.throws(()=>run('apply',{...first,previewId:stale.previewId,confirm:true}),/mismatch/)
  assert.throws(()=>run('exchange_preview',{...first,folder}),/AUTHORIZED/)
  await save({action:'settings',switches:{knowledge:true}})
  await save({...grant('A'),grants:['keeper','sync','knowledge']})
  assert.equal(run('exchange_preview',{...first,folder}).total,0)
  await save({action:'remove',projectId:'A',mode:'unmanage'})
  assert.throws(()=>keeper('status',first),/AUTHORIZED/)
  assert.throws(()=>run('preview',{root:folder,roots:[a]}),/PROJECT_NOT_AUTHORIZED/)
  assert.throws(()=>run('preview',{root:a}),/PROJECT_ID_REQUIRED/)
  assert.throws(()=>keeper('status',{root:b}),/PROJECT_ID_REQUIRED|AUTHORIZED/)
  assert.equal(keeper('status',other).paused,true)
  assert.deepEqual((await status()).unmanaged,['A'])
})

test('portable settings, four onboarding choices, no leaked machine state or implicit authority',async t=>{
  const {a,b,device,setup,remote,folder}=fixture(t)
  await save({...setup,preferences:{theme:'dark',items:['tool:node']}})
  for(const k of ['A','B'])await save(link(k,a))
  await save(grant('A'))
  await save(sync)
  const raw=remote()
  assert.doesNotMatch(raw,/roots|sidebar|grants|epoch|folder|pending|secret|knowledge/i)
  assert.equal(JSON.parse(raw).projects.length,2)
  for(const mode of ['preferences','selective','full','fresh']){
    device(mode)
    await save(setup)
    const out=await save({...restore(mode),...(mode==='selective'?{projectIds:['A']}:{})})
    assert.equal(out.projects.length,mode==='selective'?1:mode==='full'?2:0)
    assert.equal(out.preferences.theme,mode==='fresh'?'system':'dark')
    assert.ok(out.projects.every(p=>!p.linked && !p.grants.length && !p.roots.length))
    assert.equal((await preview(sync)).remoteVersion,1)
    await save(sync)
    assert.equal(remote(),raw)
    assert.equal((await status()).projects.length,out.projects.length)
  }
  device('full')
  await save(link('A',b))
  assert.throws(()=>keeper('bind',{root:b,projectId:'A'}),/AUTHORIZED/)
  await save(grant('A'))
  keeper('bind',{root:b,projectId:'A'})
  await save({action:'settings',target:null})
  assert.throws(()=>keeper('status',{root:b,projectId:'A'}),/AUTHORIZED/)
  assert.deepEqual(fs.readdirSync(folder),['restart-settings-v1.json'])
})

test('concurrent changes, retry, local hide, tombstones and rollback do not resurrect stale projects',async t=>{
  const {a,device,setup,remote}=fixture(t)
  await save(setup)
  await save(link('A',a))
  await save(sync)
  device('two')
  await save(setup)
  await save(restore('full'))
  const p=await preview(sync)
  const assign=items=>({action:'assign',projectId:'A',packages:['design'],items})
  device('one')
  await save(assign(['agent:one']))
  await save(sync)
  device('two')
  await assert.rejects(commit(sync,p),/STALE/)
  await save(assign(['agent:two']))
  const conflict=await preview(sync)
  assert.deepEqual(conflict.conflicts,['A'])
  await assert.rejects(commit(sync,conflict),/CONFLICT/)
  await save({...sync,resolutions:{A:'remote'}})
  assert.deepEqual((await status()).projects[0].items,['agent:one'])
  const raw=remote()
  const remove=mode=>({action:'remove',projectId:'A',mode})
  await save(remove('local'))
  await save(sync)
  assert.equal((await status()).projects.length,0)
  assert.equal(remote(),raw)
  await save({...restore('selective'),projectIds:['A']})
  const before=(await status()).revision
  await save(remove('everywhere'))
  await save(sync)
  await save({action:'rollback',revision:before})
  assert.deepEqual((await status()).projects,[])
  device('one')
  await save(assign(['agent:old']))
  await save(sync)
  assert.deepEqual((await status()).tombstones,['A'])
  await assert.rejects(preview(link('A',a)),/DELETED_ID/)
  assert.equal(fs.existsSync(a),true)
})

test('private MCP tools, hostile inputs, command isolation and remote anti-regression',async t=>{
  const {setup,a,folder,remote}=fixture(t)
  const cmd=fileURLToPath(new URL('../plugins/turing-sync/sync.mjs',import.meta.url))
  const reply=spawnSync(process.execPath,[cmd,'mcp'],{cwd:a,encoding:'utf8',input:JSON.stringify({id:1,method:'tools/call',params:{name:'sync_private_status',arguments:{}}})+'\n'})
  assert.equal(JSON.parse(JSON.parse(reply.stdout).result.content[0].text).revision,0)
  assert.ok(!fs.existsSync(process.env.TURING_SYNC_HOME))
  await assert.rejects(preview({...setup,preferences:{token:'no'}}))
  await assert.rejects(preview({...link('A',a),name:a}))
  await assert.rejects(preview({...link('A',a),items:['tool:'+a]}))
  await save(setup)
  await assert.rejects(preview(link('bad',folder)),/OVERLAP/)
  await save(sync)
  const raw=JSON.parse(remote())
  const file=path.join(folder,'restart-settings-v1.json')
  fs.writeFileSync(file,JSON.stringify({...raw,grants:['keeper']}))
  await assert.rejects(preview(sync))
  fs.writeFileSync(file,JSON.stringify({...raw,preferences:{...raw.preferences,theme:'dark'}}))
  await assert.rejects(preview(sync),/REGRESSED/)
  assert.equal((await status()).revision,2)
})

test('operation allowlists and exclusions are project-specific, including shared roots',async t=>{
  const {a}=fixture(t)
  const A={root:a,projectId:'A'},B={root:a,projectId:'B'}
  for(const p of [A,B]){
    await save(link(p.projectId,a))
    await save(grant(p.projectId))
    keeper('bind',p)
  }
  await save({action:'assign',projectId:'A',packages:[],items:['mcp:keeper_query','mcp:sync_status']})
  await save(grant('A'))
  assert.equal(keeper('query',A).matches,0)
  assert.equal(run('status',A).revision,0)
  assert.throws(()=>keeper('pause',A),/NOT_ASSIGNED/)
  assert.throws(()=>keeper('knowledge_query',A),/NOT_ASSIGNED/)
  assert.throws(()=>keeper('apply',A),/NOT_ASSIGNED/)
  assert.throws(()=>run('preview',A),/NOT_ASSIGNED/)
  assert.equal(keeper('pause',B).paused,true)
  assert.equal(keeper('query',A).matches,0)
  await save({action:'assign',projectId:'B',packages:['turing-keeper','turing-sync'],items:['exclude:keeper_resume','exclude:sync_apply','mcp:sync_apply']})
  await save(grant('B'))
  assert.equal(keeper('status',B).paused,true)
  assert.throws(()=>keeper('resume',B),/NOT_ASSIGNED/)
  assert.throws(()=>run('apply',{...B,previewId:run('preview',B).previewId,confirm:true}),/NOT_ASSIGNED/)
  await save({action:'remove',projectId:'B',mode:'unmanage'})
  assert.throws(()=>keeper('query',{root:a}),/PROJECT_ID_REQUIRED/)
  assert.deepEqual(fs.readFileSync(new URL('../plugins/turing-keeper/project-policy.mjs',import.meta.url)),
    fs.readFileSync(new URL('../plugins/turing-sync/project-policy.mjs',import.meta.url)))
})

test('disabled project channel cannot consume the merge base or overwrite another device',async t=>{
  const {a,device,setup}=fixture(t)
  await save(setup)
  await save(link('A',a))
  await save(sync)
  device('two')
  await save({...setup,switches:{projects:false}})
  await save({...link('A',a),name:'Local'})
  await save(sync)
  await save({action:'settings',switches:{projects:true}})
  assert.deepEqual((await preview(sync)).conflicts,['A'])
  await save({...sync,resolutions:{A:'remote'}})
  assert.equal((await status()).projects[0].name,'Demo A')
})


test('local recovery and contribution endpoints need fresh project grants and never upload files',async t=>{
  const {a,b,setup,remote}=fixture(t)
  await save(setup)
  await save(link('A',a))
  const projectId='A'
  await assert.rejects(run('recovery_status',{projectId}),/AUTHORIZED/)
  const auth={action:'authorize',projectId,grants:['recovery','contribution']}
  await save(auth)
  const args={projectId,candidateRoot:b,devicePackages:['turing-sync'],deviceItems:[]}
  const plan=await run('recovery_preview',args)
  assert.equal(plan.packages.find(p=>p.id==='turing-keeper').status,'missing')
  const apply=(type,o,p)=>run(type+'_apply',{...o,previewId:p.previewId,expiresAt:p.expiresAt,confirm:true})
  assert.equal((await apply('recovery',args,plan)).status,'planned')
  const sub=path.join(a,'.agents','skills','sample')
  fs.mkdirSync(sub,{recursive:true})
  fs.writeFileSync(path.join(sub,'SKILL.md'),'Never export this text')
  const proposal={projectId,destination:'company'}
  const stale=await run('contribution_preview',proposal)
  assert.equal(stale.items.length,1)
  await save(auth)
  await assert.rejects(apply('contribution',proposal,stale),/STALE/)
  const fresh=await run('contribution_preview',proposal)
  assert.equal((await apply('contribution',proposal,fresh)).status,'saved')
  assert.equal((await run('contribution_status',{projectId})).total,1)
  await save(sync)
  assert.doesNotMatch(remote(),/sample|Never export|candidateRoot|proposal/i)
})

test('project-wide reads group duplicate IDs by authorized evidence root, even with missing folders',async t=>{
  const {a,b}=fixture(t)
  const projectId='demo'
  await save(link(projectId,a,b))
  await save(grant(projectId))
  const idea={knowledgeId:'demo',version:1,section:'灵感库',scenario:'设计与创作',assetType:'知识与规范',
    title:'交互草图',summary:'手绘地图',projectId}
  for(const [root,body] of [[a,'First'],[b,'Second']]){
    keeper('bind',{root,projectId})
    const record={...idea,root,body,knowledgeRequested:true}
    const {expiresAt,previewId}=keeper('knowledge_preview',record)
    keeper('knowledge_apply',{...record,expiresAt,previewId,confirm:true})
  }
  const args={root:a,projectId,allRoots:true}
  const read=()=>keeper('knowledge_query',args).roots
  assert.deepEqual(read().map(r=>r.result.items[0].entry.body),['First','Second'])
  assert.throws(()=>keeper('knowledge_query',{...args,projectId:undefined}))
  assert.throws(()=>keeper('pause',args))
  keeper('pause',{root:b,projectId})
  assert.deepEqual(read().map(r=>r.status),['ok','paused'])
  keeper('resume',{root:b,projectId})
  fs.rmdirSync(a)
  assert.deepEqual(read().map(r=>r.status),['missing','ok'])
  await save({action:'remove',mode:'unmanage',projectId})
  assert.throws(read,/AUTHORIZED/)
})

test('reinstall can start fresh over an active profile and recover later without reviving execution plans',async t=>{
  const {setup,a,remote,folder}=fixture(t)
  const projectId='A',auth={...grant('A'),grants:['keeper','sync','recovery']}
  await save({...setup,preferences:{theme:'dark'}})
  await save(link('A',a))
  await save(auth)
  keeper('bind',{root:a,projectId})
  const old=await run('recovery_preview',{projectId})
  await run('recovery_apply',{projectId,expiresAt:old.expiresAt,previewId:old.previewId,confirm:true})
  await save(sync)
  const raw=remote()
  const previous=(await status()).revision
  fs.renameSync(folder,folder+'-offline')
  const empty=await save(restore('fresh'))
  assert.deepEqual(empty.projects,[])
  assert.equal(empty.pending,false)
  assert.deepEqual(empty.tombstones,[])
  assert.equal(empty.history.at(-1).revision,previous)
  assert.throws(()=>keeper('query',{root:a}),/AUTHORIZED|PROJECT_ID_REQUIRED/)
  fs.renameSync(folder+'-offline',folder)
  assert.equal(remote(),raw)
  const full=await save(restore('full'))
  assert.equal(full.projects[0].linked,false)
  assert.deepEqual(full.projects[0].grants,[])
  await save(link('A',a))
  await save(auth)
  assert.equal(keeper('status',{root:a,projectId}).bound,true)
  assert.equal((await run('recovery_status',{projectId})).plan,null)
  assert.equal(remote(),raw)
})

test('package baselines survive private restore, override preferences and never run installation',async t=>{
  const {a,b,setup,device,remote}=fixture(t)
  const projectId='A'
  await save({...setup,preferences:{packages:['turing-sync'],items:['version:turing-sync@0.5.1']}})
  const cmd={...link(projectId,a),items:['version:turing-keeper@0.3.1','version:turing-sync@0.5.2']}
  for(const extra of ['version:turing-keeper@0.3.2','version:turing-sync@latest','version:design@0.1.1','version:turing-sync@01.2.3'])
    await assert.rejects(preview({...cmd,items:[...cmd.items,extra]}))
  await save(cmd)
  await save(sync)
  assert.match(remote(),/version:turing-keeper@0.3.1/)
  device('two')
  await save(setup)
  await save(restore('full'))
  await save({action:'link',projectId,sidebarId:'other',name:'Demo A',roots:[b]})
  await save({action:'authorize',projectId,grants:['recovery']})
  const deviceVersions={'turing-keeper':'0.3.2','turing-sync':'0.5.2'}
  const report=await run('recovery_status',{projectId,deviceVersions})
  assert.deepEqual(report.packages.map(p=>[p.id,p.status,p.baseline]),[['turing-keeper','mismatch','0.3.1'],['turing-sync','present','0.5.2']])
  assert.deepEqual(report.items,[])
  await assert.rejects(run('recovery_status',{projectId,deviceVersions:{'turing-sync':'latest'}}))
  assert.deepEqual(fs.readdirSync(b),[])
})
