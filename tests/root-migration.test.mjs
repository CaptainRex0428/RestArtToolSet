import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import os from 'node:os'

const {join}=path
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const sync=fileURLToPath(new URL('../plugins/turing-sync/sync.mjs',import.meta.url))
const win=process.platform==='win32'
const canonical=p=>win?p.toLowerCase():p
const mkdir=p=>{fs.mkdirSync(p,{recursive:true});return p}
function fixture(t){
  const sandbox=fs.mkdtempSync(join(os.tmpdir(),'test-root-move-'))
  t.after(()=>fs.rmSync(sandbox,{recursive:true,force:true}))
  const [home,dev,tools,tmp,cwd,keeper,index]=['home','dev','tools','temp','cwd','keeper','index'].map(k=>mkdir(join(sandbox,k)))
  const env={...process.env}
  for(const key of Object.keys(env))if(/^(?:TOOLS_ROOT|DEV_ROOT|TURING_.*HOME|CODEX_HOME|TMPDIR|TEMP|TMP|HOME|USERPROFILE)$/i.test(key))delete env[key]
  Object.assign(env,{HOME:home,USERPROFILE:home,TMPDIR:tmp,TEMP:tmp,TMP:tmp,CODEX_HOME:join(home,'.codex'),TURING_KEEPER_HOME:keeper,TURING_SYNC_HOME:index})
  const check=spawnSync(process.execPath,['-p',"require('node:os').homedir()"],{encoding:'utf8',cwd,env})
  assert.equal(check.stdout.trim(),home)
  function cli(op,args={},expect,extra=[]){
    const run=spawnSync(process.execPath,[...extra,sync,op],{input:JSON.stringify(args),encoding:'utf8',env,cwd})
    if(expect){assert.equal(run.status,1,run.stdout);assert.match(run.stderr,expect);return}
    assert.equal(run.status,0,run.stderr)
    return JSON.parse(run.stdout)
  }
  const plan=args=>cli('roots_move_preview',args)
  const approval=(args,review=plan(args))=>({...args,previewId:review.previewId,expiresAt:review.expiresAt,confirm:true})
  const bind=()=>cli('roots_move_apply',approval({DEV_ROOT:dev,TOOLS_ROOT:tools}))
  const state=join(index,'private/state.json')
  const prefs=join(home,'.turing/bindings.json')
  const status=()=>cli('roots_move_status')
  const save=o=>cli('private_apply',{...o,previewId:cli('private_preview',o).previewId,confirm:true})
  return {sandbox,home,dev,tools,tmp,cwd,keeper,index,env,cli,plan,approval,bind,status,state,prefs,save}
}
test('new roots require two explicit, separate local locations and a current review',t=>{
  const {sandbox,dev,tools,home,tmp,cwd,env,cli,plan,approval,prefs,status}=fixture(t)
  assert.equal(status().status,'idle')
  cli('roots_move_preview',{DEV_ROOT:dev},/MOVE_BOTH_REQUIRED/)
  const next=join(sandbox,'开发 目录')
  for(const p of [path.parse(dev).root,home,tmp,cwd,join(tmp,'unsafe'),join(dev,'child'),dev,'relative',join(sandbox,'OneDrive')]){
    cli('roots_move_preview',{DEV_ROOT:dev,TOOLS_ROOT:p},/MOVE_|Disallowed|separate/)
  }
  cli('roots_move_preview',{DEV_ROOT:join(sandbox,'missing','sub'),TOOLS_ROOT:tools},/MOVE_UNSAFE/)
  const args={DEV_ROOT:next,TOOLS_ROOT:tools}, a=approval(args)
  assert.ok(!fs.existsSync(next)&&!fs.existsSync(prefs))
  cli('roots_move_apply',{...a,confirm:false},/MOVE_CONFIRM/)
  cli('roots_move_apply',{...a,expiresAt:1},/MOVE_STALE/)
  cli('roots_move_apply',{...a,DEV_ROOT:dev},/MOVE_STALE/)
  assert.ok(!fs.existsSync(prefs))
  env.DEV_ROOT=dev
  cli('roots_move_preview',args,/MOVE_OVERRIDE/)
  delete env.DEV_ROOT
  assert.equal(cli('roots_move_apply',a).status,'completed')
  assert.equal(status().stage,'done')
  assert.equal(cli('roots_status').DEV_ROOT.effective,canonical(next))
  assert.ok(fs.statSync(next).isDirectory())
})

test('moves hidden files, nested projects, empty directories and both roots, preserving unrelated settings',t=>{
  const {sandbox,dev,tools,cli,plan,approval,bind,prefs,status}=fixture(t)
  bind()
  fs.writeFileSync(prefs,JSON.stringify({...JSON.parse(fs.readFileSync(prefs)),extra:'do not disclose'}))
  mkdir(join(dev,'work/.git'))
  mkdir(join(dev,'empty'))
  fs.writeFileSync(join(dev,'work/.git/HEAD'),'ref: refs/heads/main\n')
  const bin=Buffer.alloc(2097161,23)
  fs.writeFileSync(join(tools,'tool.bin'),bin)
  const target={DEV_ROOT:join(sandbox,'work 2'),TOOLS_ROOT:mkdir(join(sandbox,'t2'))}
  cli('roots_preview',{TOOLS_ROOT:target.TOOLS_ROOT},/roots_move_preview/)
  const before=plan(target)
  assert.equal(before.totals.totalFiles,2)
  assert.equal(before.totals.totalBytes,bin.length+21)
  assert.ok(!JSON.stringify(before).includes('do not disclose'))
  assert.deepEqual(before.blockers,[])
  const done=cli('roots_move_apply',approval(target,before))
  assert.equal(done.doneFiles,2)
  assert.equal(done.doneBytes,before.totals.totalBytes)
  assert.equal(status().status,'completed')
  assert.ok(!fs.existsSync(dev)&&!fs.existsSync(tools))
  assert.deepEqual(fs.readFileSync(join(target.TOOLS_ROOT,'tool.bin')),bin)
  assert.equal(fs.readFileSync(join(target.DEV_ROOT,'work/.git/HEAD'),'utf8'),'ref: refs/heads/main\n')
  assert.equal(fs.statSync(join(target.DEV_ROOT,'empty')).isDirectory(),true)
  assert.equal(JSON.parse(fs.readFileSync(prefs)).extra,'do not disclose')
})

test('destination conflicts, overlapping roots, changed source/target and link redirection stop before cutover',t=>{
  const {sandbox,dev,tools,cli,plan,approval,bind}=fixture(t)
  bind()
  fs.writeFileSync(join(dev,'source'),'one')
  const next=mkdir(join(sandbox,'next'))
  const args={DEV_ROOT:next}
  cli('roots_move_preview',{DEV_ROOT:join(dev,'child')},/MOVE_OVERLAP/)
  cli('roots_move_preview',{DEV_ROOT:join(tools,'child')},/MOVE_OVERLAP/)
  const before=approval(args)
  fs.writeFileSync(join(dev,'source'),'two')
  cli('roots_move_apply',before,/MOVE_STALE/)
  const a=approval(args)
  fs.writeFileSync(join(next,'owned'),'keep')
  cli('roots_move_apply',a,/MOVE_STALE/)
  const blocked=plan(args)
  assert.ok(blocked.blockers[0].includes('NOT_EMPTY'))
  cli('roots_move_apply',approval(args,blocked),/MOVE_BLOCKED/)
  const alias=join(sandbox,'alias')
  fs.symlinkSync(next,alias,win?'junction':'dir')
  cli('roots_move_preview',{DEV_ROOT:join(alias,'sub')},/MOVE_UNSAFE/)
  assert.equal(fs.readFileSync(join(next,'owned'),'utf8'),'keep')
  assert.equal(fs.readFileSync(join(dev,'source'),'utf8'),'two')
})

test('managed project references follow the roots, local grants and old approvals do not',t=>{
  const {sandbox,dev,keeper,cli,plan,approval,bind,state,save}=fixture(t)
  bind()
  const root=canonical(mkdir(join(dev,'project')))
  const other=canonical(mkdir(join(sandbox,'outside')))
  const a={action:'link',projectId:'studio',sidebarId:'sidebar-a',name:'Studio',roots:[root,other],packages:['turing-keeper','turing-sync'],items:[]}
  save(a)
  save({action:'authorize',projectId:'studio',grants:['keeper','sync']})
  const info=()=>JSON.parse(fs.readFileSync(state))
  const old=info().projects[0]
  const source=join(keeper,hash(['sidebar','studio',root])+'.json')
  const doc={schema:1,projectId:'studio',revision:2,records:[{eventId:'local-event'}],paused:false,approvalEpoch:'before'}
  fs.writeFileSync(source,JSON.stringify(doc))
  const bad=cli('private_preview',{action:'authorize',projectId:'studio',grants:['keeper']})
  const target={DEV_ROOT:join(sandbox,'dev-new')}
  const dest=canonical(join(target.DEV_ROOT,'project'))
  const review=plan(target)
  assert.deepEqual(review.projects,[{projectId:'studio',from:root,to:dest,memory:true}])
  assert.ok(!JSON.stringify(review).includes('local-event'))
  cli('roots_move_apply',approval(target,review))
  assert.equal(info().projects[0].sidebarId,'sidebar-a')
  assert.deepEqual(info().projects[0].grants,[])
  assert.ok(info().projects[0].roots.includes(dest)&&info().projects[0].roots.includes(other))
  assert.notEqual(info().projects[0].epoch,old.epoch)
  assert.ok(info().protectedRoots.includes(root)&&info().protectedRoots.includes(dest))
  const updated=JSON.parse(fs.readFileSync(join(keeper,hash(['sidebar','studio',dest])+'.json')))
  assert.deepEqual(updated.records,doc.records)
  assert.notEqual(updated.approvalEpoch,doc.approvalEpoch)
  assert.deepEqual(JSON.parse(fs.readFileSync(source)),doc)
  cli('private_apply',{action:'authorize',projectId:'studio',grants:['keeper'],previewId:bad.previewId,confirm:true},/PRIVATE_/)
})

function injected(code){
  return ['--import','data:text/javascript,'+encodeURIComponent("import fs from 'node:fs';import path from 'node:path';\n"+code)]
}

test('a held bindings lock rolls back the directory swap and registry without touching the lock',t=>{
  const {sandbox,dev,cli,save,approval,bind,prefs,state,status}=fixture(t)
  bind()
  const root=canonical(mkdir(join(dev,'project')))
  save({action:'link',projectId:'rollback',sidebarId:'r',name:'Rollback',roots:[root],packages:['turing-keeper'],items:[]})
  save({action:'authorize',projectId:'rollback',grants:['keeper']})
  fs.writeFileSync(join(root,'note'),'mine')
  const old=fs.readFileSync(prefs,'utf8'),target=mkdir(join(sandbox,'empty'))
  const a=approval({DEV_ROOT:target})
  fs.writeFileSync(prefs+'.lock','external owner')
  cli('roots_move_apply',a,/MOVE_LOCKED/)
  assert.equal(status().status,'failed')
  assert.equal(fs.readFileSync(prefs,'utf8'),old)
  assert.equal(fs.readFileSync(join(root,'note'),'utf8'),'mine')
  assert.equal(fs.readFileSync(prefs+'.lock','utf8'),'external owner')
  assert.deepEqual(fs.readdirSync(target),[])
  const project=JSON.parse(fs.readFileSync(state)).projects[0]
  assert.deepEqual(project.grants,['keeper'])
  assert.deepEqual(project.roots,[root])
})

test('renaming a tree preserves an external absolute directory link without following it',t=>{
  const {sandbox,dev,plan,approval,cli,bind}=fixture(t)
  bind()
  const outside=mkdir(join(sandbox,'outside'))
  fs.writeFileSync(join(outside,'untouched'),'hidden')
  const junction=join(dev,'.codex')
  fs.symlinkSync(outside,junction,win?'junction':'dir')
  const args={DEV_ROOT:join(sandbox,'new-root')},view=plan(args)
  assert.equal(view.totals.totalFiles,0)
  assert.deepEqual(view.blockers,[])
  assert.ok(view.warnings.some(w=>w.startsWith('EXTERNAL_LINKS')))
  cli('roots_move_apply',approval(args,view))
  assert.ok(fs.lstatSync(join(args.DEV_ROOT,'.codex')).isSymbolicLink())
  assert.equal(fs.readFileSync(join(outside,'untouched'),'utf8'),'hidden')
})

test('cancellation and resumption revalidate the same review and never write to an unapproved target',t=>{
  const {sandbox,dev,cli,approval,bind,status,home}=fixture(t)
  bind()
  fs.writeFileSync(join(dev,'big.bin'),Buffer.alloc(1048576,0x81))
  const args={DEV_ROOT:join(sandbox,'replacement')}
  const a=approval(args)
  const inject=injected("const rename=fs.renameSync;fs.renameSync=(src,to)=>{rename(src,to);if(!to.endsWith('root-move.json'))return;const {progress}=JSON.parse(fs.readFileSync(to,'utf8'));if(progress.stage==='copy'&&progress.canCancel)fs.writeFileSync(path.join(path.dirname(to),'root-move.'+progress.id+'.cancel'),'cancel')}")
  cli('roots_move_apply',a,/MOVE_CANCELLED/,inject)
  const p=status()
  assert.equal(p.status,'cancelled')
  assert.equal(p.canResume,true)
  assert.ok(!fs.existsSync(args.DEV_ROOT))
  assert.equal(fs.statSync(join(dev,'big.bin')).size,1048576)
  cli('roots_move_resume',{id:p.id,confirm:false},/MOVE_CONFIRM/)
  cli('roots_move_cancel',{id:p.id,confirm:true},/MOVE_LOCKED/)
  const next=cli('roots_move_resume',{id:p.id,confirm:true})
  assert.equal(next.status,'completed')
  assert.equal(next.doneBytes,1048576)
  const journal=JSON.parse(fs.readFileSync(join(home,'.turing/root-move.json')))
  assert.equal(journal.progress.id,next.id)
  assert.notEqual(p.id,next.id)
})

test('cross-device strategy verifies copied bytes and retains a recovery copy',t=>{
  const {sandbox,dev,cli,approval,bind,status}=fixture(t)
  bind()
  const target=mkdir(join(sandbox,'volume'))
  const args={DEV_ROOT:join(target,'dev')}
  const inject=injected("const original=fs.lstatSync; const target="+JSON.stringify(target)+"; fs.lstatSync=(f,...a)=>{const s=original(f,...a);if(s&&typeof f==='string'&& path.relative(target,f)==='')s.dev=typeof s.dev==='bigint'?123456789n:123456789;return s}")
  mkdir(join(dev,'nested'))
  const data=Buffer.alloc(3145749,0xc8)
  fs.writeFileSync(join(dev,'nested/weights.bin'),data)
  const view=cli('roots_move_preview',args,null,inject)
  assert.equal(view.moves[0].mode,'copy')
  cli('roots_move_apply',approval(args,view),null,inject)
  const p=status()
  assert.equal(p.status,'completed')
  assert.equal(p.backups.length,1)
  assert.deepEqual(fs.readFileSync(join(p.backups[0],'nested/weights.bin')),data)
  assert.deepEqual(fs.readFileSync(join(args.DEV_ROOT,'nested/weights.bin')),data)
  assert.ok(!fs.existsSync(dev))
})

test('unapproved flags and unknown commands cannot invoke a move',t=>{
  const {cli}=fixture(t)
  cli('roots_move_preview',{root:'ignored'},/MOVE_INVALID/)
  cli('roots_move_status',{file:'ignored'},/MOVE_INVALID/)
  cli('roots_move_apply',{confirm:true},/MOVE_CONFIRM/)
  cli('roots_move_foo',{},/MOVE_INVALID/)
})

test('the public cancellation CLI checks the live job ID and a second writer never starts',t=>{
  const {sandbox,dev,cli,bind,status,approval}=fixture(t)
  bind()
  fs.writeFileSync(join(dev,'large.bin'),Buffer.alloc(1048576,0x85))
  const a=approval({DEV_ROOT:join(sandbox,'new')})
  const inject=injected("import {spawnSync} from 'node:child_process';const rename=fs.renameSync;fs.renameSync=(src,to)=>{rename(src,to);if(!to.endsWith('root-move.json'))return;const {progress,request}=JSON.parse(fs.readFileSync(to,'utf8'));if(progress.stage!=='copy'||!progress.canCancel)return;const run=(op,args)=>spawnSync(process.execPath,[process.argv[1],op],{input:JSON.stringify(args),encoding:'utf8'});const p=JSON.parse(run('roots_move_status',{}).stdout);if(p.id!==progress.id||p.status!=='running'||!run('roots_move_apply',request).stderr.includes('MOVE_BUSY'))throw Error('poll');const res=run('roots_move_cancel',{id:p.id,confirm:true});if(res.status!==0)throw Error('cancel')}")
  cli('roots_move_apply',a,/MOVE_CANCELLED/,inject)
  assert.equal(status().status,'cancelled')
  assert.equal(fs.statSync(join(dev,'large.bin')).size,1048576)
  assert.ok(!fs.existsSync(a.DEV_ROOT))
})

test('the old settings entry cannot detach even an empty managed directory',t=>{
  const {sandbox,dev,cli,save,bind}=fixture(t)
  bind()
  save({action:'link',projectId:'studio',sidebarId:'local-studio',name:'Studio',roots:[dev],packages:['turing-keeper'],items:[]})
  cli('roots_preview',{DEV_ROOT:mkdir(join(sandbox,'other'))},/roots_move_preview/)
})

test('content corruption during copy rolls the source back and preserves unrelated data',t=>{
  const {sandbox,dev,cli,approval,bind,status,prefs}=fixture(t)
  bind()
  const target=mkdir(join(sandbox,'volume2'))
  const args={DEV_ROOT:join(target,'dev')}
  const doc=fs.readFileSync(prefs)
  fs.writeFileSync(join(dev,'original'),'alpha')
  const inject=injected("const original=fs.lstatSync;const target="+JSON.stringify(target)+";fs.lstatSync=(f,...a)=>{const s=original(f,...a);if(s&&typeof f==='string'&&path.relative(target,f)==='')s.dev=typeof s.dev==='bigint'?123456789n:123456789;return s}; const rename=fs.renameSync;fs.renameSync=(src,dest)=>{rename(src,dest);if(path.basename(dest)==='dev'&&path.relative(path.dirname(dest),target)==='')fs.writeFileSync(path.join(dest,'original'),'omega')}")
  const view=cli('roots_move_preview',args,null,inject)
  cli('roots_move_apply',approval(args,view),/MOVE_STALE/,inject)
  assert.equal(status().status,'failed')
  assert.equal(fs.readFileSync(join(dev,'original'),'utf8'),'alpha')
  assert.deepEqual(fs.readFileSync(prefs),doc)
  assert.ok(!fs.existsSync(args.DEV_ROOT))
})

test('approved roots carry real Keeper evidence and logical assets through native rollback and reauthorization',t=>{
  const {dev,sandbox,env,cwd,save,cli,approval,plan,bind,prefs}=fixture(t)
  bind()
  const projectId='atelier'
  const root=canonical(mkdir(join(dev,'studio')))
  const source={root,projectId}
  fs.writeFileSync(join(root,'notes.md'),'first')
  save({action:'link',projectId,sidebarId:'studio',name:'Studio',roots:[root],packages:['turing-keeper','turing-sync']})
  const grant=()=>save({action:'authorize',projectId,grants:['keeper','sync','assets']})
  grant()
  const keeper=fileURLToPath(new URL('../plugins/turing-keeper/keeper.mjs',import.meta.url))
  function call(op,args,error){
    const r=spawnSync(process.execPath,[keeper,op],{cwd,env,encoding:'utf8',input:JSON.stringify(args)})
    if(error){assert.equal(r.status,1,r.stdout);assert.match(r.stderr,error);return}
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  function approve(prefix,o){
    const {previewId,expiresAt}=cli(prefix+'_preview',o)
    cli(prefix+'_apply',{...o,previewId,expiresAt,confirm:true})
  }
  call('bind',source)
  const record={...source,eventId:'move-example',kind:'test',summary:'Verified sample',evidence:['notes.md']}
  const {previewId,expiresAt}=call('preview',record)
  call('apply',{...record,previewId,expiresAt,confirm:true})
  const asset={id:'studio',kind:'project',path:'${DEV_ROOT}/studio',name:'Studio',source:'Local',version:'1',install:'Open project',verify:'Check notes'}
  approve('asset',{action:'register',projectId,asset})
  approve('asset',{action:'attach',projectId,id:asset.id})
  approve('scope',{action:'project',...source})
  const args={DEV_ROOT:join(sandbox,'moved'),TOOLS_ROOT:join(sandbox,'tools-new')}
  assert.ok(plan(args).blockers.some(code=>code.startsWith('MOVE_ROLLBACK_NATIVE')))
  approve('scope',{action:'rollback',...source})
  const next={root:canonical(join(args.DEV_ROOT,'studio')),projectId}
  const ticket=approval(args)
  fs.writeFileSync(prefs+'.lock','occupied')
  cli('roots_move_apply',ticket,/MOVE_LOCKED/)
  assert.equal(call('query',source).count,1)
  assert.deepEqual(cli('asset_status',{projectId}).assets,[asset])
  fs.unlinkSync(prefs+'.lock')
  cli('roots_move_apply',approval(args))
  assert.equal(cli('roots_status').valid,true)
  call('query',next,/NOT_AUTHORIZED/)
  cli('asset_status',{projectId},/NOT_AUTHORIZED/)
  grant()
  assert.equal(call('query',{...next,query:'Verified sample'}).matches,1)
  assert.equal(fs.readFileSync(join(next.root,'notes.md'),'utf8'),'first')
  assert.deepEqual(cli('asset_status',{projectId}).assets,[asset])
  approve('scope',{action:'project',...next})
  approve('scope',{action:'rollback',...next})
})

if(process.env.TURING_TEST_SECOND_VOLUME)test('opt-in transfer between two physical volumes',t=>{
  const {sandbox,dev,cli,approval,plan,bind}=fixture(t)
  const parent=process.env.TURING_TEST_SECOND_VOLUME
  assert.ok(path.isAbsolute(parent)&&fs.lstatSync(parent).isDirectory())
  assert.notEqual(fs.statSync(parent).dev,fs.statSync(sandbox).dev)
  const scratch=fs.mkdtempSync(join(parent,'fixture-second-'))
  t.after(()=>fs.rmSync(scratch,{recursive:true,force:true}))
  bind()
  const args={DEV_ROOT:join(scratch,'newdev')}
  const data=Buffer.alloc(1048579,0xce)
  fs.writeFileSync(join(dev,'sample.bin'),data)
  const view=plan(args)
  assert.equal(view.moves[0].mode,'copy')
  const result=cli('roots_move_apply',approval(args,view))
  assert.equal(result.status,'completed')
  assert.deepEqual(fs.readFileSync(join(result.backups[0],'sample.bin')),data)
  assert.deepEqual(fs.readFileSync(join(args.DEV_ROOT,'sample.bin')),data)
  assert.equal(cli('roots_status').valid,true)
  assert.equal(fs.existsSync(dev),false)
})

test('running Node may stay inside an initial or unchanged tools binding but cannot be moved',t=>{
  const {dev,tools,sandbox,cli,approval}=fixture(t)
  const node=join(tools,'node.exe')
  fs.writeFileSync(node,'inert fixture')
  const inject=injected('Object.defineProperty(process,"execPath",{value:'+JSON.stringify(node)+'})')
  const review=args=>cli('roots_move_preview',args,null,inject)
  for(const args of [{DEV_ROOT:dev,TOOLS_ROOT:tools},{DEV_ROOT:join(sandbox,'dev-only')},{DEV_ROOT:dev,TOOLS_ROOT:tools}]){
    const p=review(args)
    assert.equal(cli('roots_move_apply',approval(args,p),null,inject).status,'completed')
    assert.equal(cli('roots_status',{},null,inject).valid,true)
  }
  cli('roots_move_preview',{TOOLS_ROOT:join(sandbox,'new-tools')},/MOVE_UNSAFE/,inject)
  assert.equal(fs.readFileSync(node,'utf8'),'inert fixture')
})
