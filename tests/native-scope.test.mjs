import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {run} from '../plugins/turing-sync/sync.mjs'
import {canonical} from '../plugins/turing-sync/scan.mjs'
import {projectEnabled,projectScope,withinProject,readRegistry} from '../plugins/turing-sync/project-policy.mjs'
import {keeper} from '../plugins/turing-keeper/core.mjs'

const plugins=['keeper','sync']
const input=(projectId,root)=>({projectId,root})
const link=(projectId,...roots)=>({action:'link',projectId,sidebarId:'local-'+projectId,name:'App '+projectId,roots,
  packages:plugins.map(k=>'turing-'+k)})
const authorize=(projectId,...grants)=>({action:'authorize',projectId,grants})
async function save(o){
  const {previewId}=await run('private_preview',o)
  return run('private_apply',{...o,previewId,confirm:true})
}
const status=o=>run('scope_status',o)
const preview=o=>run('scope_preview',o)
const apply=(o,p)=>run('scope_apply',{...o,previewId:p.previewId,expiresAt:p.expiresAt,confirm:true})
const accept=async o=>apply(o,await preview(o))
const strict=enabled=>({action:'strict',enabled})
const project=(root,projectId='A')=>({action:'project',projectId,root})
const rollback=(root,projectId='A')=>({action:'rollback',projectId,root})
const user={user:true}, off={action:'defaultOff'}, restore={action:'restoreDefaults'}
const config=(...names)=>names.map(k=>'[plugins."turing-'+k+'@restart-toolset"]\r\nenabled = true # keep this\r\n').join('\r\n')
const read=f=>fs.readFileSync(f,'utf8')
const fake='model = "demo"\r\n# private contents\r\n'
const userToml=fake+config('manager','keeper','sync')
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'scope-'))
  const make=name=>{
    const p=path.join(dir,name)
    fs.mkdirSync(p,{recursive:true})
    return canonical(p)
  }
  const a=make('A'),b=make('B'),outside=make('outside')
  const env={...process.env}
  process.env.TMPDIR=process.env.TEMP=process.env.TMP=make('tmp')
  process.env.HOME=process.env.USERPROFILE=make('user')
  process.env.DEV_ROOT=make('dev')
  process.env.TOOLS_ROOT=make('tools')
  process.env.TURING_SYNC_HOME=make('data')
  process.env.TURING_KEEPER_HOME=make('notes')
  process.env.CODEX_HOME=make('user/.codex')
  const cfg=path.join(process.env.CODEX_HOME,'config.toml')
  fs.writeFileSync(cfg,userToml)
  const file=path.join(a,'.codex/config.toml')
  const state=path.join(process.env.TURING_SYNC_HOME,'private/state.json')
  t.after(()=>{
    for(const key of ['TURING_SYNC_HOME','TURING_KEEPER_HOME','CODEX_HOME','TMPDIR','TEMP','TMP','HOME','USERPROFILE','DEV_ROOT','TOOLS_ROOT'])
      if(env[key]===undefined)delete process.env[key];else process.env[key]=env[key]
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
  })
  return {dir,make,a,b,outside,cfg,file,state}
}

test('first association activates local allow-list; fresh, hidden, rollback and legacy mode cannot resurrect grants',async t=>{
  const {a,b,make,outside,file,state,cfg,dir}=fixture(t)
  const nested=make('A/sub')
  assert.equal((await status()).strict,false)
  assert.equal(fs.existsSync(state),false)
  assert.equal(run('status',{root:outside}).revision,0)
  const first=await run('private_preview',link('A',a,b))
  assert.ok(first.changes.includes('strict:on'))
  await save(link('A',a,b))
  assert.equal((await status()).strict,true)
  await save(authorize('A',...plugins))
  assert.equal((await status()).projects[0].sync,true)
  assert.equal(keeper('status',input('A',a)).initialized,false)
  const denied=root=>{
    assert.throws(()=>run('preview',{root}),/PROJECT_NOT_AUTHORIZED|outside project/)
    assert.throws(()=>keeper('status',{root}),/PROJECT_NOT_AUTHORIZED/)
  }
  denied(outside)
  denied(nested)
  await save({action:'remove',projectId:'A',mode:'local'})
  const revision=(await status()).revision
  await save({action:'restore',mode:'fresh'})
  await save({action:'rollback',revision})
  assert.equal((await status()).strict,true)
  denied(a)
  denied(b)
  denied(outside)
  await accept(strict(false))
  assert.equal((await status()).strict,false)
  denied(a)
  denied(nested)
  denied(dir)
  assert.equal(run('status',{root:outside}).revision,0)
  assert.throws(()=>run('status',input('A',outside)),/PROJECT_NOT_AUTHORIZED/)
  assert.equal(fs.existsSync(file),false)
  assert.equal(read(cfg),userToml)
})

test('multiple roots require separate approvals; revoke, update and restore exact bytes',async t=>{
  const {a,b,cfg,file,make,state}=fixture(t)
  const existing='\uFEFF'+fake+"[plugins.'turing-keeper@restart-toolset']\r\n enabled = false # user"
  make('A/.codex')
  fs.writeFileSync(file,existing)
  await save(link('A',a,b))
  await save(authorize('A','keeper'))
  const aCmd=project(a), bCmd=project(b)
  const plan=await preview(aCmd)
  assert.deepEqual(plan.before,{keeper:false,sync:null,mcp:null,strict:true})
  assert.deepEqual(plan.after,{keeper:true,sync:false,mcp:false,strict:true})
  assert.equal(read(file),existing)
  assert.equal(plan.file,file)
  await assert.rejects(apply(bCmd,plan),/STALE/)
  const other=await preview(bCmd)
  const stale=await run('private_preview',authorize('A','sync'))
  const result=await apply(aCmd,plan)
  assert.equal(result.revision,3)
  assert.ok(read(file).includes(' enabled = true # user\r\n'))
  assert.ok(read(file).includes('turing-sync@restart-toolset"]\r\nenabled = false\r\n'))
  await assert.rejects(apply(bCmd,other),/STALE/)
  await assert.rejects(run('private_apply',{...authorize('A','sync'),previewId:stale.previewId,confirm:true}),/STALE/)
  await assert.rejects(apply(aCmd,plan),/STALE/)
  assert.equal(fs.existsSync(path.join(b,'.codex')),false)
  const unchanged=await accept(aCmd)
  assert.equal(unchanged.result,'unchanged')
  assert.equal((await status({projectId:'A'})).targets[0].canRollback,true)
  await accept(bCmd)
  const bFile=path.join(b,'.codex/config.toml')
  assert.equal(fs.existsSync(bFile),true)
  await save(authorize('A'))
  assert.throws(()=>keeper('query',input('A',a)),/NOT_AUTHORIZED/)
  const current=await status({projectId:'A'})
  assert.equal(current.projects[0].keeper,false)
  assert.equal(current.targets[0].native.keeper,true)
  await accept(aCmd)
  assert.equal((await status({projectId:'A'})).targets[0].native.keeper,false)
  await accept(rollback(a))
  assert.equal(read(file),existing)
  assert.equal(read(cfg),userToml)
  await save({action:'remove',projectId:'A',mode:'unmanage'})
  assert.deepEqual((await status(user)).orphaned,[{root:b,projectId:'A'}])
  await accept(rollback(b))
  assert.equal(fs.existsSync(bFile),false)
  assert.doesNotMatch(read(state),/private contents|keep this|# user/)
  await assert.rejects(preview(rollback(a)),/PROJECT_LINK_REQUIRED|NO_ROLLBACK/)
})

test('shared or nested roots refuse native overrides; inventory and proposals do not cross the child boundary',async t=>{
  const {a,make}=fixture(t)
  const b=make('A/.agents/skills/demo')
  fs.writeFileSync(path.join(b,'SKILL.md'),'nested test')
  await save(link('A',a))
  await save(authorize('A','keeper','sync','contribution'))
  const review=await preview(project(a))
  const initial=run('preview',input('A',a))
  assert.equal(initial.target.skill,1)
  run('apply',{...input('A',a),confirm:true,previewId:initial.previewId})
  await save(link('B',b))
  await assert.rejects(apply(project(a),review),/SCOPE_OVERLAP/)
  assert.equal(withinProject(a,'A',path.join(b,'SKILL.md')),false)
  assert.equal(withinProject(a,'B',path.join(a,'project.md')),false)
  assert.equal(withinProject(a,'A',path.join(a,'project.md')),true)
  assert.equal(run('status',input('A',a)).total,0)
  assert.equal(run('preview',input('A',a)).total,0)
  assert.equal((await run('contribution_status',{projectId:'A'})).changes,0)
  await assert.rejects(preview(project(b,'B')),/SCOPE_OVERLAP/)
  await save(link('C',a))
  const info=await status({projectId:'A'})
  assert.equal(info.targets[0].blocked,true)
  assert.deepEqual(info.targets[0].projectIds.sort(),['A','B','C'])
  assert.throws(()=>keeper('status',{root:a}),/PROJECT_ID_REQUIRED/)
  assert.throws(()=>keeper('status',input('C',a)),/NOT_AUTHORIZED/)
  assert.equal(keeper('status',input('A',a)).initialized,false)
  await assert.rejects(preview(project(a,'C')),/SCOPE_OVERLAP/)
})

test('per-device defaults need separate approval, Manager enabled and strict policy; preserve edits in other tables',async t=>{
  const {cfg,a,state,make}=fixture(t)
  await assert.rejects(preview(off),/STRICT_REQUIRED/)
  await accept(strict(true))
  for(const raw of [config('keeper','sync'),config('manager','sync'),userToml.replace('true','false'),userToml.replaceAll('true','false')]){
    fs.writeFileSync(cfg,raw)
    await assert.rejects(preview(off),/NOT_INSTALLED/)
    assert.equal(read(cfg),raw)
  }
  fs.writeFileSync(cfg,userToml)
  const p=await preview(off)
  assert.deepEqual(p.after,{strict:true,keeper:false,sync:false,mcp:null})
  assert.equal(read(cfg),userToml)
  await apply(off,p)
  assert.equal(read(cfg).match(/default-off/g).length,2)
  assert.ok(read(cfg).includes(config('manager')))
  assert.equal((await status(user)).user.canRollback,true)
  assert.deepEqual(readRegistry().nativeDefaults.disabled,['turing-keeper','turing-sync'])
  await assert.rejects(preview(strict(false)),/RESTORE_DEFAULTS/)
  await assert.rejects(preview(off),/ALREADY_MANAGED/)
  const folder=make('mirror')
  await save({action:'settings',target:{type:'folder',folder},switches:{projects:true}})
  await save(link('A',a))
  await save({action:'sync'})
  const remote=read(path.join(folder,'restart-settings-v1.json'))
  assert.doesNotMatch(remote,/strict|config\.toml|native|default-off|projectId.*roots/)
  const extra='\r\n[features]\r\nfoo = true\r\n'
  fs.appendFileSync(cfg,extra)
  await accept(restore)
  assert.equal(read(cfg),userToml+extra)
  assert.equal((await status(user)).user.canRollback,false)
  assert.doesNotMatch(read(state),/private contents|keep this|# user/)
})

test('scope previews expire, respect fresh state, ignore unrelated config content and reject arbitrary destinations',async t=>{
  const {a,b,cfg,make,file}=fixture(t)
  make('A/.codex')
  fs.writeFileSync(file,fake)
  await save(link('A',a))
  const p=await preview(project(a))
  const expiry=Date.now()-1000
  await assert.rejects(apply(project(a),{...p,expiresAt:expiry}),/CONFIRM_REQUIRED/)
  await assert.rejects(run('scope_apply',{...project(a),previewId:p.previewId,expiresAt:p.expiresAt,confirm:false}),/CONFIRM_REQUIRED/)
  await assert.rejects(preview({...project(a),file:cfg}),/INVALID_INPUT/)
  await assert.rejects(preview({...strict(true),root:a}),/INVALID_INPUT/)
  await assert.rejects(preview(project(b)),/LINK_REQUIRED/)
  await assert.rejects(preview(project(a,'B')),/LINK_REQUIRED/)
  fs.appendFileSync(file,'# unrelated\n')
  await assert.rejects(apply(project(a),p),/STALE/)
  const old=await preview(project(a))
  await save(authorize('A','keeper'))
  await assert.rejects(apply(project(a),old),/STALE/)
  assert.equal(read(file),fake+'# unrelated\n')
  await accept(project(a))
  fs.appendFileSync(file,'# another edit\n')
  const result=await status({projectId:'A'})
  assert.equal(result.targets[0].reason,'SCOPE_DRIFT')
  await assert.rejects(preview(rollback(a)),/DRIFT/)
  assert.match(read(file),/another edit/)
  const cli=fileURLToPath(new URL('../plugins/turing-sync/sync.mjs',import.meta.url))
  const r=spawnSync(process.execPath,[cli,'scope_status'],{cwd:b,input:JSON.stringify(user),encoding:'utf8'})
  assert.equal(r.status,0,r.stderr)
  assert.doesNotMatch(r.stdout,/private contents|keep this/)
  assert.equal(JSON.parse(r.stdout).user.native.sync,true)
})

test('reject linked config files, path redirection and ambiguous TOML syntax without following links',async t=>{
  const {a,b,make,cfg,file}=fixture(t)
  await save(link('A',a,b))
  make('A/.codex')
  fs.linkSync(cfg,file)
  await assert.rejects(preview(project(a)),/UNSAFE/)
  fs.unlinkSync(file)
  fs.symlinkSync(process.env.CODEX_HOME,path.join(b,'.codex'),process.platform==='win32'?'junction':'dir')
  await assert.rejects(preview(project(b)),/UNSAFE/)
  assert.equal(read(cfg),userToml)
  for(const raw of [
    '[plugins]\n"turing-sync@restart-toolset" = {enabled=true}',
    'plugins."turing-keeper@restart-toolset".enabled = true',
    '[plugins."turing-keeper@restart-toolset"]\nenabled = 123',
    '[plugins."turing-sync@restart-toolset".other]\nenabled = false',
    '[plugins."turing-keeper@restart-toolset"]\n"enabled" = false',
    '[plugins."turing-sync@restart-toolset"]\n# no flag',
    config('keeper','keeper'),
    'example = """\n'+config('keeper')+'"""',
    '["plugins"."turing-sync@restart-toolset"]\nenabled=true',
    '[plugins."turing-\\u0073ync@restart-toolset"]\nenabled=true'
  ]){
    fs.writeFileSync(file,raw)
    await assert.rejects(preview(project(a)),/TOML_CONFLICT/)
    assert.equal(read(file),raw)
  }
})

test('project config requires two valid roots at preview and apply, rollback remains available',async t=>{
  const {a}=fixture(t)
  const tools=process.env.TOOLS_ROOT
  await save(link('A',a))
  await save(authorize('A','keeper','sync'))
  const args=project(a)
  assert.equal(run('roots_status').valid,true)
  const p=await preview(args)
  process.env.TOOLS_ROOT=process.env.DEV_ROOT
  assert.equal(run('roots_status').valid,false)
  await assert.rejects(apply(args,p),/ROOTS_REQUIRED/)
  delete process.env.TOOLS_ROOT
  await assert.rejects(preview(args),/ROOTS_REQUIRED/)
  process.env.TOOLS_ROOT=tools
  await accept(args)
  delete process.env.DEV_ROOT
  await accept(rollback(a))
})

test('Export needs a current project, explicit grant and matching operation even in legacy mode',async t=>{
  const {a,b}=fixture(t)
  const scope=(op,root=a,projectId='A')=>projectScope(root,projectId,'export',undefined,op)
  assert.throws(()=>scope('list'),/PROJECT_NOT_AUTHORIZED/)
  await save(link('A',a))
  await assert.rejects(save(authorize('A','export')),/PACKAGE_NOT_ASSIGNED/)
  await save({action:'assign',projectId:'A',packages:[],items:['mcp:export_list']})
  assert.throws(()=>scope('list'),/PROJECT_NOT_AUTHORIZED/)
  await save(authorize('A','export'))
  assert.equal(scope('list').managed,true)
  assert.throws(()=>scope('list',b),/PROJECT_NOT_AUTHORIZED/)
  assert.throws(()=>scope('list',a,'B'),/PROJECT_NOT_AUTHORIZED/)
  assert.throws(()=>scope('preview'),/PACKAGE_NOT_ASSIGNED/)
  assert.throws(()=>scope('apply'),/PACKAGE_NOT_ASSIGNED/)
  await save({action:'assign',projectId:'A',packages:['turing-export'],items:['exclude:export_apply']})
  assert.throws(()=>scope('list'),/PROJECT_NOT_AUTHORIZED/)
  await save(authorize('A','export'))
  assert.equal(scope('preview').managed,true)
  assert.throws(()=>scope('apply'),/PACKAGE_NOT_ASSIGNED/)
  await save(authorize('A'))
  assert.throws(()=>scope('preview'),/PROJECT_NOT_AUTHORIZED/)
})

test('optional package flags honor local grants, preserve unrelated data and roll back successive edits',async t=>{
  const {a,cfg,file}=fixture(t)
  const program=userToml+config('distill','catalog','export','three-d','gamer')
  fs.writeFileSync(cfg,program)
  const previous=fake+config('catalog')
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,previous)
  await save({...link('A',a),packages:['turing-sync','three-d','game-dev','turing-distill']})
  await save(authorize('A','sync','packs'))
  const first=await accept(project(a))
  assert.equal(first.after['three-d'],true)
  assert.equal(first.after.gamer,false)
  const disabled={id:'turing-three-d',status:'disabled'},ready={...disabled,status:'ready'}
  assert.equal(projectEnabled(disabled,a,'A'),true)
  const baseline=read(file)
  fs.appendFileSync(file,'# manual edit')
  assert.equal(projectEnabled(ready,a,'A'),false)
  fs.writeFileSync(file,baseline)
  assert.equal(first.after.export,false)
  assert.equal(first.after.catalog,false)
  assert.equal(first.after.distill,false)
  assert.equal(read(cfg),program)
  assert.ok(!read(file).includes('turing-writing'))
  await save({action:'assign',projectId:'A',packages:['turing-sync','web','turing-distill','turing-export'],items:[]})
  await save(authorize('A','distill','export'))
  const next=await accept(project(a))
  assert.equal(next.after['three-d'],false)
  assert.equal(projectEnabled(ready,a,'A'),false)
  assert.equal(next.after.web,undefined)
  assert.equal(next.after.development,undefined)
  assert.equal(next.after.export,true)
  assert.equal(next.after.distill,true)
  await accept(rollback(a))
  assert.equal(read(file),previous)
  await accept(off)
  assert.deepEqual(readRegistry().nativeDefaults.disabled,['turing-keeper','turing-sync','turing-distill','turing-catalog','turing-export','turing-three-d','turing-gamer'])
  await accept(restore)
  assert.equal(read(cfg),program)
})
