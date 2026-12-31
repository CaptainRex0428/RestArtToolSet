import {encodeHub} from '../plugins/turing-sync/hub-git.mjs'
import {fileURLToPath} from 'node:url'
import secure from 'node:https'
import {Readable} from 'node:stream'
import {EventEmitter} from 'node:events'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import child from 'node:child_process'
import {keeper} from '../plugins/turing-keeper/core.mjs'
import {run} from '../plugins/turing-sync/sync.mjs'
import {branch,profileFor} from '../plugins/turing-sync/hub-profile.mjs'
import {decode,siteEntries} from '../plugins/turing-sync/hub-git.mjs'

const target='git@github.com:example/knowledge.git'
const profile=profileFor('.',target).profile,ref='refs/heads/main'
const https='https://github.com/example/notes.git'
const site='git@github.com:Example/Example.github.io.git'
const siteHTTPS='https://github.com/example/example.github.io.git'
function setup(t) {
  const temp=fs.realpathSync.native(os.tmpdir()),base=fs.mkdtempSync(path.join(temp,'toolset-test-'))
  const env={...process.env}
  Object.assign(process.env,{HOME:base,USERPROFILE:base,CODEX_HOME:path.join(base,'empty')})
  t.after(()=>{
    for(const key of ['HOME','USERPROFILE','CODEX_HOME','TURING_SYNC_HOME','TURING_KEEPER_HOME']) {
      if(env[key]===undefined)delete process.env[key]
      else process.env[key]=env[key]
    }
    assert.equal(path.dirname(base),temp)
    fs.rmSync(base,{recursive:true,force:true,maxRetries:3})
  })
  const spawn=child.spawnSync
  const git=(...args)=>child.execFileSync('git',args,{cwd:base,encoding:'utf8',windowsHide:true,
    env:{...env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(base,'empty.gitconfig'),GIT_ALLOW_PROTOCOL:'file'}}).trim()
  const remote=path.join(base,'one.git'),second=path.join(base,'two.git')
  for(const repo of [remote,second])git('init','-q','--bare','--initial-branch=main','--template=',repo)
  const flags={offline:false,pushes:0,https:false}
  // No command from this test can use the network, even on a URL mismatch.
  t.mock.method(child,'spawnSync',(exe,args,opts)=>{
    if(exe===process.execPath&&path.basename(args[0])==='hub-transport.mjs'){
      exe=args[1]
      args=args.slice(2)
    }
    assert.ok(path.isAbsolute(exe) && /^git(\.exe)?$/i.test(path.basename(exe)))
    if(flags.noGit)assert.fail('website-only refresh attempted a Git subprocess')
    if (args[0]==='--version') return spawn(exe,args,opts)
    flags.record?.push(args[0])
    if(args[0]==='fetch')flags.fetches?.push(args.slice(1))
    if(flags.timeout===args[0])return {status:124}
    if (args.includes(https)) {
      assert.equal(opts.env.GCM_PROVIDER,'generic')
      assert.equal(opts.env.GIT_CONFIG_KEY_2,'credential.useHttpPath')
      assert.equal(opts.env.GIT_CONFIG_VALUE_2,'true')
      flags.https=true
    }
    assert.match(opts.env.GIT_SSH_COMMAND,/StrictHostKeyChecking=yes/)
    if (args[0]==='push') {
      flags.pushes++
      assert.ok(args.includes(target)||args.includes(https)||args.includes(site))
      assert.ok(!args.some(x=>x.startsWith('+') || x.includes('force')))
      if (flags.beforePush) flags.beforePush()
      if (flags.skipWrite) return {status:0,stdout:' \t'+args.at(-1)+'\taccepted\n'}
    }
    if (flags.offline && args[0]==='fetch') return {status:1,stderr:'CREDENTIAL_VALUE'}
    const command=()=>spawn(exe,args.map(x=>x===target||x===site||x===siteHTTPS?remote:x===https?second:x),
      {...opts,env:{...opts.env,GIT_ALLOW_PROTOCOL:'file'}})
    if(args[0]==='push'&&flags.concurrentSameCommit)assert.equal(command().status,0)
    const result=command()
    if(args[0]==='push'&&flags.afterPush)flags.afterPush()
    if(args[0]==='push'&&flags.absent){
      const listed=spawn(exe,['rev-list','--objects','--missing=print',args.at(-1).split(':')[0]],
        {...opts,env:{...opts.env,GIT_ALLOW_PROTOCOL:'file'}})
      assert.equal(listed.status,0)
      assert.ok(listed.stdout.includes('?'+flags.absent),'unrelated media unexpectedly fetched')
    }
    if (result.status && !flags.quiet) console.error(result.stderr)
    return result
  })
  function machine(name,projectId='demo',configure=true) {
    const root=path.join(base,name)
    fs.mkdirSync(root)
    const local=path.join(base,name+'-keeper')
    const exec=(op,args={})=>{
      process.env.TURING_SYNC_HOME=path.join(base,name+'-sync')
      process.env.TURING_KEEPER_HOME=local
      return run('git_'+op,args)
    }
    if(configure)exec('configure',{url:target,confirm:true})
    const call=(op,args={})=>exec(op,{root,projectId,...args})
    const note=(eventId,summary='Approved summary')=>{
      keeper('bind',{root,projectId},local)
      fs.writeFileSync(path.join(root,'test.md'),'INTERNAL_PRIVATE')
      const row={root,eventId,kind:'test',summary,evidence:['test.md']}
      keeper('apply',{...row,...keeper('preview',row,local),confirm:true},local)
    }
    const queue=(plan=call('preview'),args={})=>call('queue',{profile:plan.profile,
      confirm:true,public:true,ids:plan.items.map(r=>r.id),previewId:plan.previewId,...args})
    return {projectId,root,exec,call,note,queue,local,sync:()=>call('run',{profile,confirm:true})}
  }
  const a=machine('one'),b=machine('two')
  const init=()=>a.exec('init',{profile,confirm:true,public:true})
  const inspect=(...args)=>git('--git-dir='+remote,...args)
  return {a,b,init,flags,inspect,base,git,machine}
}

test('Git connectionOnly resolves refs without fetching, mutating a profile or claiming a missing index',t=>{
  const {a,init,flags}=setup(t)
  const quick={connectionOnly:true,expectedProfile:profile}
  assert.throws(()=>a.exec('probe',{connectionOnly:'true'}),/Invalid connectionOnly/)
  flags.record=[]
  const empty=a.exec('probe',quick)
  assert.deepEqual([empty.hub,empty.empty,empty.indexStatus],[false,true,'absent'])
  assert.deepEqual(flags.record,['ls-remote'])
  init()
  flags.record=[]
  for(const args of [quick,{...quick,provider:'github',url:site,branch:'main'}]){
    const row=a.exec('probe',args)
    assert.equal(row.indexStatus,'unchecked')
    assert.equal(row.defaultBranch,'main')
    assert.equal(row.branch,'main')
    assert.equal(row.empty,false)
    assert.ok(!Object.hasOwn(row,'hub'))
  }
  assert.deepEqual(flags.record,['ls-remote','ls-remote'])
  assert.equal(a.exec('profile').profile,profile)
  flags.timeout='fetch'
  assert.throws(()=>a.exec('probe',{connectionOnly:false}),/GIT_FETCH_TIMEOUT/)
  assert.equal(a.exec('probe',quick).indexStatus,'unchecked')
  flags.timeout='ls-remote'
  assert.throws(()=>a.exec('probe',quick),/GIT_PROBE_TIMEOUT/)
  const rm=fs.rmSync
  let suppress=true
  t.mock.method(fs,'rmSync',(dir,options)=>{
    const result=rm(dir,options)
    if(suppress&&path.basename(dir).startsWith('restart-hub-'))throw Object.assign(Error('fixture'),{code:'EPERM'})
    return result
  })
  assert.throws(()=>a.exec('probe',quick),/GIT_PROBE_TIMEOUT/)
  flags.timeout=''
  assert.throws(()=>a.exec('probe',quick),/GIT_CLEANUP/)
  suppress=false
})

test('empty remote initializes only main, no project needed to refresh',t=>{
  const {a,init,inspect}=setup(t)
  assert.equal(a.exec('profile').profile,profile)
  assert.equal(a.exec('probe').empty,true)
  assert.throws(()=>a.exec('init',{profile,confirm:true}))
  const started=init()
  assert.equal(inspect('show','-s','--format=%ae %ce',ref),'toolset@restart.invalid toolset@restart.invalid')
  assert.equal(inspect('rev-list','--count',ref),'1')
  assert.equal(inspect('ls-tree','-r','--name-only',ref),'hub/index.html\nhub/index.json')
  assert.equal(inspect('show',ref+':hub/index.json'),encodeHub([]))
  const page=inspect('show',ref+':hub/index.html')
  assert.match(page,/example/)
  assert.doesNotMatch(page,/__HUB_(OWNER|REPO)__/)
  assert.equal(inspect('for-each-ref','--format=%(refname)'),ref)
  assert.equal(a.exec('probe').hub,true)
  assert.throws(init,/empty/)
  const refresh=a.exec('refresh',{profile,confirm:true})
  assert.equal(refresh.head,started.head)
  assert.equal(refresh.received,0)
  assert.throws(()=>a.exec('refresh',{profile,confirm:true,root:a.root}))
  assert.throws(()=>a.call('preview'))
})

test('public consent, offline retry, two projects with same ID, conflicts and cancellation',t=>{
  const {a,b,init,flags,inspect}=setup(t)
  init()
  a.note('first')
  const plan=a.call('preview')
  assert.throws(()=>a.queue(plan,{public:false}))
  assert.throws(()=>a.queue(plan,{confirm:false}))
  assert.throws(()=>a.queue(plan,{ids:['123']}))
  assert.throws(()=>a.queue(plan,{previewId:'1.expired'}))
  a.note('private','Do not publish')
  assert.throws(()=>a.queue(plan))
  a.queue(a.call('preview'),{ids:[plan.items[0].id]})
  assert.throws(()=>a.queue(plan))
  flags.offline=true
  assert.throws(a.sync,/Git fetch/)
  assert.equal(a.call('status').pending,1)
  flags.offline=false
  assert.equal(a.sync().pushed,1)
  assert.equal(a.sync().pushed,0)
  const raw=inspect('show',ref+':hub/index.json')
  assert.doesNotMatch(raw,/INTERNAL_PRIVATE|Do not publish|workspace|private/)
  assert.throws(()=>decode(raw.replace('Approved','Changed')))
  assert.equal(b.exec('refresh',{profile,confirm:true}).pulled,1)
  b.note('second')
  b.queue()
  const receipt=b.sync()
  assert.equal(receipt.pulled,1)
  assert.equal(receipt.pushed,1)
  assert.equal(b.call('query',{query:'first'}).total,1)
  assert.equal(b.call('query').verified,false)
  a.note('second','Different summary')
  const candidate=a.call('preview').items.find(x=>x.entry.eventId==='second')
  a.queue(a.call('preview'),{ids:[candidate.id]})
  const conflict=a.sync()
  assert.equal(conflict.pushed,0)
  assert.equal(conflict.conflicts,1)
  assert.equal(a.call('query').total,1)
  assert.equal(a.call('cancel',{profile,ids:[candidate.id],confirm:true}).pending,0)
  keeper('pause',{root:a.root},a.local)
  assert.throws(a.sync)
  assert.equal(flags.pushes,3)
})

test('GitHub-only profile, isolated approvals and HTTPS path settings',t=>{
  const {a,init,flags,base}=setup(t)
  init()
  a.note('a')
  const plan=a.call('preview')
  a.queue(plan)
  const configure=(url,keyPath)=>a.exec('configure',{url,keyPath,confirm:true})
  for(const url of ['file:///tmp/a','https://github.com/a/b?x','git@github.com:a/b;pwd',
    'https://user@github.com/a/b','https://example.com/a/b','https://github.com/a/b/extra']) assert.throws(()=>configure(url))
  assert.throws(()=>configure(target,path.join(base,'bad$path')))
  assert.throws(()=>a.exec('configure',{url:https,token:'not-a-credential',confirm:true}))
  const next=configure(https)
  assert.equal(a.call('status').pending,0)
  assert.throws(()=>a.queue(plan))
  assert.throws(a.sync,/profile/)
  assert.equal(a.exec('probe').empty,true)
  assert.ok(flags.https)
  a.exec('init',{profile:next.profile,confirm:true,public:true})
  assert.equal(a.call('run',{profile:next.profile,confirm:true}).pushed,0)
  assert.equal(configure(target).profile,profile)
  assert.equal(a.sync().stale,1)
  assert.equal(a.call('cancel',{profile,confirm:true,ids:a.call('status').pendingIds}).pending,0)
  a.queue()
  assert.equal(a.sync().pushed,1)
})

test('concurrent Git append rejects non-fast-forward and recovers on fresh run',t=>{
  const {a,b,init,flags,inspect}=setup(t)
  init()
  a.note('one')
  b.exec('refresh',{profile,confirm:true})
  b.note('two')
  a.queue()
  b.queue()
  flags.quiet=true
  flags.beforePush=()=>{
    flags.beforePush=null
    b.sync()
    a.exec('profile')
  }
  assert.throws(a.sync,/Git push/)
  assert.equal(a.call('status').pending,1)
  assert.equal(a.sync().pushed,1)
  assert.equal(inspect('rev-list','--count',ref),'3')
  assert.equal(a.call('query').total,2)
})

test('asset publication excludes source, active lock stops a second process and offline errors hide stderr',t=>{
  const {a,init,flags,inspect}=setup(t)
  init()
  a.note('unselected','Keep this local')
  const asset=path.join(a.root,'.agents','skills','brush')
  fs.mkdirSync(asset,{recursive:true})
  fs.writeFileSync(path.join(asset,'SKILL.md'),'version: 1.2\nPRIVATE_MATERIAL')
  const root=a.root
  a.exec('profile')
  const scan=run('preview',{root})
  run('apply',{root,confirm:true,previewId:scan.previewId})
  const plan=a.call('preview',{includeAssets:true})
  const ids=plan.items.filter(row=>row.entry.type==='asset').map(row=>row.id)
  assert.equal(ids.length,1)
  assert.throws(()=>a.queue(plan,{ids}))
  a.queue(plan,{ids,includeAssets:true})
  flags.offline=true
  assert.throws(a.sync,e=>e.message.includes('Git fetch') && !e.message.includes('CREDENTIAL_VALUE'))
  flags.offline=false
  flags.beforePush=()=>{
    const args={root,projectId:'demo',profile,ids,confirm:true}
    const script=new URL('../plugins/turing-sync/sync.mjs',import.meta.url)
    assert.throws(()=>child.execFileSync(process.execPath,[fileURLToPath(script),'git_cancel'],{
      cwd:root,encoding:'utf8',input:JSON.stringify(args),stdio:'pipe',windowsHide:true
    }),e=>e.stderr.includes('EEXIST'))
  }
  assert.equal(a.sync().pushed,1)
  const raw=inspect('show',ref+':hub/index.json')
  assert.doesNotMatch(raw,/PRIVATE_MATERIAL|Keep this local|SKILL.md|workspace-|\.agents/)
  assert.equal(decode(raw)[0].entry.id,'brush')
})

test('unexpected Git trees and credential injection attempts fail closed',t=>{
  const {a,init,inspect,base,git}=setup(t)
  init()
  const payload=path.join(base,'bad')
  fs.writeFileSync(payload,'unrelated')
  const side=inspect('hash-object','-w',payload)
  const remote=path.join(base,'one.git')
  const make=(...args)=>git('--git-dir='+remote,'-c','user.name=Test','-c','user.email=test@example.invalid',...args)
  make('read-tree',ref)
  make('update-index','--add','--cacheinfo','120000,'+side+',hub/index.json')
  const tree=make('write-tree')
  const changed=make('commit-tree',tree,'-p',ref,'-m','bad tree')
  make('update-ref',ref,changed)
  assert.throws(()=>a.exec('refresh',{profile,confirm:true}),/Unexpected Hub/)
  assert.throws(()=>a.exec('refresh',{profile,confirm:true,remote:'ssh://example.invalid'}))
  const key=path.join(base,'demo_key')
  fs.writeFileSync(key,'FAKE_PRIVATE_MATERIAL')
  const configured=a.exec('configure',{url:target,keyPath:key,confirm:true})
  assert.ok(!JSON.stringify(configured).includes('FAKE_PRIVATE_MATERIAL'))
  assert.ok(!fs.readFileSync(path.join(process.env.TURING_SYNC_HOME,'hub-profile.json'),'utf8').includes('FAKE_PRIVATE_MATERIAL'))
  assert.throws(()=>a.exec('configure',{url:https,keyPath:key,confirm:true}))
})

function writeKnowledge(m,patch={}) {
  const root=m.root, projectId=m.projectId
  keeper('bind',{root,projectId},m.local)
  const input={root,knowledgeRequested:true,knowledgeId:'portfolio',title:'作品集叙事',summary:'按任务、选择、结果整理案例。',version:1,
    section:'作品与案例库',scenario:'简历与求职',assetType:'知识与规范',body:'先写目标，再给出修改前后的对比。',
    source:'https://example.org/portfolio',level:'reviewed',visibility:'public',validation:'verified',
    capabilities:['brush'],...patch}
  const {previewId,expiresAt}=keeper('knowledge_preview',input,m.local)
  return keeper('knowledge_apply',{...input,previewId,expiresAt,confirm:true},m.local)
}
const knowledgeScope={includeKnowledge:true}
function approveKnowledge(m) {
  const plan=m.call('preview',knowledgeScope)
  const ids=plan.items.filter(x=>x.entry.type==='knowledge' && x.action==='push').map(x=>x.id)
  return m.queue(plan,{...knowledgeScope,ids})
}

function receiptFields({record,contentId}){
  return {profile,knowledgeId:record.knowledgeId,version:record.version,contentId}
}

test('delivery status requires an exact local version and a current, scoped project readback',t=>{
  const {a,b,init,inspect,flags}=setup(t)
  init()
  const ref1=receiptFields(writeKnowledge(a))
  const hidden=receiptFields(writeKnowledge(a,{knowledgeId:'secret-idea',visibility:'private'}))
  const shared=receiptFields(writeKnowledge(a,{knowledgeId:'for-team',visibility:'shared'}))
  const check=(fields=ref1)=>a.call('status',fields).delivery
  assert.equal(a.call('status').delivery,undefined)
  assert.equal(check().status,'awaiting_approval')
  for(const fields of [hidden,shared]){
    assert.equal(check(fields).status,'local_only')
    assert.equal(check(fields).verified,false)
  }
  const folder=path.join(path.dirname(a.root),'exchange')
  fs.mkdirSync(folder)
  const scope={root:a.root,projectId:a.projectId,folder,includeKnowledge:true}
  const plan=run('exchange_preview',scope)
  const localWrite=run('exchange_apply',{...scope,previewId:plan.previewId,confirm:true,ids:[shared.contentId]})
  assert.equal(localWrite.peerVerified,false)
  assert.equal(localWrite.pushed,1)
  assert.equal(check(shared).verified,false)
  for(const key of Object.keys(ref1)){
    const partial={...ref1}
    delete partial[key]
    assert.throws(()=>check(partial))
  }
  assert.throws(()=>check({...ref1,projectId:'wrong'}))
  assert.throws(()=>check({...ref1,profile:'other'}),/profile/)
  assert.throws(()=>check({...ref1,version:'1'}))
  assert.throws(()=>check({...ref1,contentId:'bad'}))
  approveKnowledge(a)
  assert.equal(check().status,'queued')
  assert.equal(check().pushed,false)
  assert.equal(check().verified,false)
  const result=a.sync()
  assert.equal(result.pushed,1)
  assert.equal(result.head,inspect('rev-parse',ref))
  const proof=check()
  assert.deepEqual(proof,{projectId:'demo',...ref1,status:'pushed',pushed:true,verified:true,
    gitConfirmed:true,branch:"main",onlineSynced:true,targetKind:"remote",onlineReason:"confirmed",onlineHead:result.head,onlineCheckedAt:result.checkedAt,
    head:result.head,checkedAt:result.checkedAt,nextAction:proof.nextAction})
  const args={projectId:a.projectId,root:a.root,...ref1}
  const frames=['initialize','tools/list','tools/call'].map((method,id)=>JSON.stringify({jsonrpc:'2.0',id,method,
    params:method==='tools/call'?{name:'sync_git_status',arguments:args}:{}}))
  const cli=fileURLToPath(new URL('../plugins/turing-sync/sync.mjs',import.meta.url))
  const output=child.execFileSync(process.execPath,[cli,'mcp'],{cwd:a.root,encoding:'utf8',windowsHide:true,input:frames.join('\n')+'\n'})
  const [initResult,tools,lookup]=output.trim().split(/\r?\n/).map(line=>JSON.parse(line).result)
  assert.match(initResult.instructions,/Keeper.*sync_git_status/)
  const tool=tools.tools.find(t=>t.name==='sync_git_status')
  assert.ok(tool.annotations.readOnlyHint&&!tool.annotations.openWorldHint)
  for(const key of Object.keys(args))assert.ok(Object.hasOwn(tool.inputSchema.properties,key))
  assert.deepEqual(JSON.parse(lookup.content[0].text).delivery,proof)
  const refreshTool=tools.tools.find(t=>t.name==='sync_git_refresh')
  for(const key of Object.keys(args))assert.ok(Object.hasOwn(refreshTool.inputSchema.properties,key))
  assert.deepEqual(refreshTool.inputSchema.required,['profile','confirm'])
  const dir=path.dirname(a.exec('profile').mirror)
  const file=path.join(dir,fs.readdirSync(dir).find(x=>/^[a-f0-9]{64}\.json$/.test(x)))
  const original=fs.readFileSync(file,'utf8')
  const legacy=JSON.parse(original)
  delete legacy.gitRecords
  delete legacy.readback.online
  fs.writeFileSync(file,JSON.stringify(legacy))
  assert.ok(check().verified&&!check().onlineSynced)
  legacy.readback.online='0'.repeat(64)
  fs.writeFileSync(file,JSON.stringify(legacy))
  assert.equal(check().onlineSynced,false)
  fs.writeFileSync(file,original)
  for(const patch of [{knowledgeId:'other'},{version:2},{contentId:'0'.repeat(64)}]){
    const wrong=check({...ref1,...patch})
    assert.ok(!wrong.pushed&&!wrong.verified&&!wrong.head)
  }
  const clock=t.mock.method(Date,'now',()=>result.checkedAt+86400001)
  assert.equal(check().status,'pushed')
  assert.equal(check().onlineSynced,true)
  const altered=JSON.parse(fs.readFileSync(file))
  altered.gitRecords[ref1.contentId].head='1'.repeat(40)
  fs.writeFileSync(file,JSON.stringify(altered))
  assert.equal(check().onlineSynced,false)
  clock.mock.restore()
  fs.writeFileSync(file,original)
  assert.equal(check().onlineSynced,true)
  const other=receiptFields(writeKnowledge(a,{knowledgeId:'other'}))
  assert.equal(check(other).status,'awaiting_approval')
  keeper('bind',{root:b.root,projectId:b.projectId},b.local)
  b.exec('refresh',{profile,confirm:true})
  assert.equal(b.call('status',ref1).delivery.verified,false)
  flags.offline=true
  assert.throws(a.sync,/Git fetch/)
  assert.equal(check().status,'pushed')
  flags.offline=false
  assert.equal(a.sync().pushed,0)
  assert.equal(check().status,'pushed')
  assert.equal(check().verified,true)
  assert.equal(check().head,result.head)
  assert.equal(flags.pushes,2)
  keeper('pause',{root:a.root},a.local)
  assert.throws(()=>check())
  keeper('resume',{root:a.root},a.local)
  assert.equal(check().status,'unknown')
  a.sync()
  assert.equal(check().status,'already_present')
  a.exec('configure',{url:https,confirm:true})
  assert.throws(()=>check(),/profile/)
  a.exec('configure',{url:target,confirm:true})
  assert.equal(check().status,'unknown')
  assert.equal(check().onlineSynced,false)
  writeKnowledge(a,{version:2,supersedes:ref1.contentId,visibility:'private'})
  assert.equal(check().status,'conflict')
})

test('Git never acknowledges a false success or retransmits an uncertain knowledge version',t=>{
  const {a,init,flags,inspect}=setup(t)
  init()
  const entry=receiptFields(writeKnowledge(a))
  const status=()=>a.call('status',entry).delivery
  approveKnowledge(a)
  flags.skipWrite=true
  assert.throws(a.sync,/GIT_RECEIPT_UNKNOWN/)
  flags.skipWrite=false
  assert.equal(status().status,'unknown')
  assert.equal(a.sync().unconfirmed,1)
  assert.equal(status().verified,false)
  assert.equal(flags.pushes,2)
  assert.equal(decode(inspect('show',ref+':hub/index.json')).length,0)
  a.call('cancel',{profile,ids:[entry.contentId],confirm:true})
  approveKnowledge(a)
  flags.record=[]
  flags.afterPush=()=>{flags.offline=true}
  assert.equal(a.sync().pushed,1)
  assert.equal(flags.record.at(-1),'push')
  flags.afterPush=null
  flags.offline=false
  assert.equal(status().status,'pushed')
  assert.equal(a.sync().pushed,0)
  assert.equal(status().status,'pushed')
  assert.ok(status().verified&&status().pushed)
  assert.equal(flags.pushes,3)
})

test('Git distinguishes an identical concurrent commit and rechecks the binding after a push',t=>{
  const {a,init,flags}=setup(t)
  init()
  const first=receiptFields(writeKnowledge(a))
  approveKnowledge(a)
  flags.concurrentSameCommit=true
  assert.equal(a.sync().pushed,0)
  flags.concurrentSameCommit=false
  assert.equal(a.call('status',first).delivery.status,'already_present')
  const next=receiptFields(writeKnowledge(a,{version:2,supersedes:first.contentId}))
  approveKnowledge(a)
  flags.afterPush=()=>keeper('pause',{root:a.root},a.local)
  assert.equal(a.sync().warning,'LOCAL_RECEIPT_FAILED')
  assert.throws(()=>a.call('status',next))
  keeper('resume',{root:a.root},a.local)
  assert.equal(a.call('status',next).delivery.status,'unknown')
  assert.equal(a.call('status',first).delivery.status,'conflict')
})

test('knowledge over Git: approved multi-project histories, active versions and local-only views',t=>{
  const {a,b,init,inspect,machine}=setup(t)
  init()
  const v1=writeKnowledge(a)
  writeKnowledge(a,{knowledgeId:'private-idea',visibility:'private',body:'NEVER_SHARE'})
  writeKnowledge(a,{knowledgeId:'shared-idea',visibility:'shared',body:'FOLDER_ONLY'})
  assert.equal(a.call('preview').total,0)
  const first=a.call('preview',knowledgeScope)
  assert.equal(first.total,1)
  assert.throws(()=>a.queue(first))
  assert.throws(()=>a.queue(first,{...knowledgeScope,public:false}))
  approveKnowledge(a)
  assert.equal(a.sync().pushed,1)
  const v2=writeKnowledge(a,{version:2,supersedes:v1.contentId,title:'作品集案例的三个问题'})
  writeKnowledge(a,{knowledgeId:'review',section:'经验库',title:'面试复盘',summary:'记录反馈与改进项。',
    body:'把同一问题的两次回答放在一起比较。',related:['portfolio'],validation:'adopted'})
  approveKnowledge(a)
  assert.equal(a.sync().pushed,2)
  const c=machine('three','demo-two')
  c.exec('refresh',{profile,confirm:true})
  const other=writeKnowledge(c,{title:'方案取舍',section:'工作流库',scenario:'设计与创作'})
  approveKnowledge(c)
  assert.equal(c.sync().pushed,1)
  writeKnowledge(c,{version:2,supersedes:other.contentId,visibility:'private',title:'HIDDEN_LOCAL'})
  assert.equal(c.call('query').total,0)
  assert.equal(c.call('query',{history:true}).total,1)
  keeper('bind',{root:b.root,projectId:b.projectId},b.local)
  assert.equal(b.sync().pulled,3)
  assert.equal(b.call('query').total,2)
  assert.equal(b.call('query',{history:true}).total,3)
  assert.equal(b.call('query',{query:'三个问题'}).items[0].id,v2.contentId)
  assert.equal(b.call('query',{query:'方案取舍'}).total,0)
  assert.equal(keeper('knowledge_query',{root:b.root},b.local).total,0)
  const raw=inspect('show',ref+':hub/index.json')
  assert.doesNotMatch(raw,/NEVER_SHARE|FOLDER_ONLY|HIDDEN_LOCAL/)
  assert.equal(decode(raw).length,4)
})

test('knowledge queue rechecks revisions, pause, private transitions and concurrent same-version conflicts',t=>{
  const {a,b,init,inspect}=setup(t)
  init()
  const v1=writeKnowledge(a)
  approveKnowledge(a)
  keeper('pause',{root:a.root},a.local)
  assert.throws(a.sync)
  keeper('resume',{root:a.root},a.local)
  assert.equal(a.sync().stale,1)
  a.call('cancel',{profile,confirm:true,ids:[v1.contentId]})
  approveKnowledge(a)
  const v2=writeKnowledge(a,{version:2,supersedes:v1.contentId,visibility:'private'})
  assert.equal(a.sync().pushed,0)
  assert.equal(a.call('status').stale,1)
  a.call('cancel',{profile,confirm:true,ids:[v1.contentId]})
  const v3=writeKnowledge(a,{version:3,supersedes:v2.contentId})
  approveKnowledge(a)
  writeKnowledge(a,{version:4,supersedes:v3.contentId,validation:'obsolete',visibility:'private'})
  assert.equal(a.sync().pushed,0)
  assert.equal(inspect('show',ref+':hub/index.json'),encodeHub([]))
  a.call('cancel',{profile,confirm:true,ids:[v3.contentId]})
  writeKnowledge(a,{knowledgeId:'fork'})
  b.exec('refresh',{profile,confirm:true})
  const fork=writeKnowledge(b,{knowledgeId:'fork',title:'Different content'})
  approveKnowledge(a)
  approveKnowledge(b)
  assert.equal(a.sync().pushed,1)
  assert.equal(b.sync().conflicts,1)
  assert.equal(b.call('status',receiptFields(fork)).delivery.status,'conflict')
  assert.equal(b.call('query').total,0)
  const conflict=b.call('preview',knowledgeScope).items[0]
  assert.equal(conflict.action,'conflict')
  b.call('cancel',{profile,confirm:true,ids:b.call('status').pendingIds})
  writeKnowledge(b,{knowledgeId:'fork',version:2,baseEntry:conflict.remote.entry,supersedes:conflict.remote.id})
  approveKnowledge(b)
  assert.equal(b.sync().pushed,1)
  assert.equal(b.call('query').total,1)
})

test('fresh profiles stay offline and cannot implicitly select the legacy destination',t=>{
  const {machine,flags}=setup(t)
  const c=machine('fresh','demo',false)
  assert.deepEqual(c.exec('profile'),{configured:false,branch})
  const file=path.join(process.env.TURING_SYNC_HOME,'hub-profile.json')
  assert.equal(fs.existsSync(file),false)
  for(const op of ['probe','init','refresh'])assert.throws(()=>c.exec(op,op==='probe'?{}:op==='init'?{profile,confirm:true,public:true}:{profile,confirm:true}),/Configure/)
  assert.throws(()=>c.exec('configure',{url:https,confirm:true,expectedProfile:profile}),/changed/)
  assert.equal(c.exec('configure',{url:target,confirm:true,expectedProfile:''}).profile,profile)
  const first=JSON.parse(fs.readFileSync(file))
  assert.ok(first.epoch)
  assert.equal(c.exec('profile').configured,true)
  assert.throws(()=>c.exec('probe',{expectedProfile:'stale'}),/changed/)
  assert.throws(()=>c.exec('configure',{url:https,confirm:true,expectedProfile:''}),/changed/)
  c.exec('configure',{url:target,confirm:true,expectedProfile:profile})
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),first)
  assert.equal(flags.pushes,0)
  assert.equal(flags.https,false)
})

test('legacy implicit approval expires when the same target is first saved explicitly',t=>{
  const {a,init,flags}=setup(t)
  init()
  const file=path.join(process.env.TURING_SYNC_HOME,'hub-profile.json')
  fs.writeFileSync(file,JSON.stringify({url:target}))
  a.note('legacy')
  a.queue()
  assert.equal(a.call('status').stale,0)
  fs.unlinkSync(file)
  assert.throws(a.sync,/Configure/)
  a.exec('configure',{url:target,confirm:true})
  assert.equal(a.sync().stale,1)
  assert.equal(flags.pushes,1)
})

test('an old marketplace address stays inert and can be corrected explicitly',t=>{
  const {a,flags}=setup(t)
  a.exec('profile')
  const file=path.join(process.env.TURING_SYNC_HOME,'hub-profile.json')
  for(const url of ['git@github.com:CaptainRex0428/RestArtToolSet.git','https://github.com/captainrex0428/restarttoolset.GIT']){
    const raw=JSON.stringify({url,epoch:'legacy'})
    fs.writeFileSync(file,raw)
    assert.deepEqual(a.exec('profile'),{configured:false,branch,needsCorrection:true})
    assert.throws(()=>a.exec('probe'),/Configure/)
    assert.throws(()=>a.exec('configure',{url,confirm:true}),/marketplace/)
    assert.equal(fs.readFileSync(file,'utf8'),raw)
    a.exec('configure',{url:https,confirm:true,expectedProfile:''})
    assert.equal(a.exec('profile').url,https)
  }
  assert.equal(flags.pushes,0)
})

function changeFile({inspect,base},name,raw){
  const file=path.join(base,'mock-file')
  fs.writeFileSync(file,raw)
  const blob=inspect('hash-object','-w',file)
  inspect('read-tree',ref)
  inspect('update-index','--add','--cacheinfo','100644,'+blob+','+name)
  const tree=inspect('write-tree')
  const commit=inspect('-c','user.name=Test','-c','user.email=test@example.invalid','commit-tree',tree,'-p',ref,'-m','fixture')
  inspect('update-ref',ref,commit)
  return commit
}

test('Git follows symbolic HEAD, isolates explicitly selected branches and refuses stale approvals',t=>{
  const fixture=setup(t),{a,init,inspect,flags}=fixture
  init()
  const before=changeFile(fixture,'src/app.js','existing website')
  inspect('update-ref','refs/heads/team/review',before)
  inspect('update-ref','refs/heads/codex/knowledge',before)
  const result=a.exec('probe')
  assert.deepEqual(result.branchNames,['main','team/review'])
  assert.equal(result.defaultBranch,'main')
  a.note('first')
  a.queue()
  inspect('symbolic-ref','HEAD','refs/heads/team/review')
  assert.throws(a.sync,/GIT_BRANCH_CHANGED/)
  assert.equal(flags.pushes,1)
  assert.equal(a.exec('probe').defaultBranch,'team/review')
  assert.throws(()=>a.exec('configure',{url:target,defaultBranch:'main',confirm:true}),/GIT_BRANCH_CHANGED/)
  a.exec('configure',{url:target,defaultBranch:'team/review',confirm:true})
  assert.equal(a.call('status').stale,1)
  for(const branch of ['fake','HEAD','--all','codex/knowledge','gh-pages','../unsafe','a.lock','a:b']){
    assert.throws(()=>a.exec('configure',{url:target,branch,confirm:true}),/GIT_BRANCH/)
  }
  const chosen=a.exec('configure',{url:target,branch:'main',confirm:true})
  assert.notEqual(chosen.profile,profile)
  assert.equal(chosen.defaultBranch,'team/review')
  assert.equal(a.call('status').pending,0)
  a.queue()
  assert.equal(a.call('run',{profile:chosen.profile,confirm:true}).pushed,1)
  assert.equal(inspect('show','main:src/app.js'),'existing website')
  assert.equal(inspect('rev-parse','team/review'),before)
  assert.equal(inspect('diff','--name-only',before,'main'),'hub/index.json')
})

test('personal site refresh is strict anonymous HTTPS, replaces native records and preserves the last valid mirror',async t=>{
  const {a,flags}=setup(t)
  const config=url=>a.exec('configure',{url,confirm:true})
  const projectId='captainrex-hub'
  const {digest,envelope}=await import('../plugins/turing-sync/exchange.mjs')
  a.note('entry')
  const entry=a.call('preview').items[0].entry
  const item={id:digest(envelope(projectId,entry)),projectId,entry}
  let statusCode=200,type='application/json; charset=utf-8',body=JSON.stringify({schema:1,items:[item]})
  t.mock.method(secure,'get',(url,options,cb)=>{
    assert.equal(url,'https://example.github.io/hub/index.json')
    assert.equal(options.rejectUnauthorized,true)
    assert.equal(options.agent,false)
    assert.deepEqual(Object.keys(options.headers),['Accept','Cache-Control'])
    const stream=Readable.from([Buffer.from(body)])
    queueMicrotask(()=>cb(Object.assign(stream,{statusCode,headers:{'content-type':type}})))
    return new EventEmitter()
  })
  flags.noGit=true
  for(const url of [site,siteHTTPS]){
    const {profile,siteUrl,mirror}=config(url)
    assert.equal(siteUrl,'https://example.github.io/hub/')
    const refresh=()=>a.exec('refresh',{profile,confirm:true})
    body=JSON.stringify({schema:1,items:[item]})
    assert.equal((await refresh()).received,1)
    const previous=fs.readFileSync(mirror,'utf8')
    statusCode=302
    await assert.rejects(refresh(),/GIT_SITE_RESPONSE/)
    statusCode=200
    type='text/html'
    await assert.rejects(refresh(),/GIT_SITE_RESPONSE/)
    type='application/json'
    body='{}'
    await assert.rejects(refresh(),/GIT_INDEX_INVALID/)
    body='x'.repeat(4194305)
    await assert.rejects(refresh(),/GIT_SITE_SIZE/)
    assert.equal(fs.readFileSync(mirror,'utf8'),previous)
    body='{"schema":1,"items":[]}'
    assert.equal((await refresh()).removed,1)
    assert.deepEqual(JSON.parse(fs.readFileSync(mirror)).items,[])
  }
})

test('Pages only fetches trees and the selected index blob, preserves unrelated files and history',t=>{
  const fixture=setup(t),{a,init,inspect,flags}=fixture
  init()
  inspect('config','uploadpack.allowFilter','true')
  const selected=a.exec('configure',{url:site,branch:'main',confirm:true})
  const file='public/hub/entries.json'
  changeFile(fixture,'assets/untouched.bin','unrelated asset')
  const before=changeFile(fixture,file,'{"schema":1,"items":[]}')
  flags.absent=inspect('rev-parse','main:assets/untouched.bin')
  flags.fetches=[]
  const index=inspect('rev-parse','main:'+file)
  a.note('first')
  a.queue()
  assert.equal(a.call('run',{profile:selected.profile,confirm:true}).pushed,1)
  assert.deepEqual(flags.fetches.map(args=>args.at(-1)),[ref,index])
  assert.ok(flags.fetches[0].includes('--filter=blob:none'))
  assert.equal(inspect('diff','--name-only',before,'main'),file)
  assert.equal(inspect('rev-parse','main^'),before)
  assert.equal(inspect('show','main:assets/untouched.bin'),'unrelated asset')
  assert.equal(decode(inspect('show','main:'+file)).length,1)
})

test('personal site writes only the existing incremental file and never mixes an explicit alternate branch with Pages',async t=>{
  const fixture=setup(t),{a,init,inspect,flags,machine}=fixture
  init()
  const select=branch=>a.exec('configure',{url:site,branch,confirm:true})
  const selected=select('main')
  assert.equal(selected.siteUrl,'https://example.github.io/hub/')
  const run=()=>a.call('run',{profile:selected.profile,confirm:true})
  a.note('first')
  a.queue()
  assert.throws(run,/GIT_HUB_MISSING/)
  const before=changeFile(fixture,'public/hub/entries.json','{"schema":1,"items":[]}')
  inspect('update-ref','refs/heads/other',before)
  assert.equal(run().pushed,1)
  const file='public/hub/entries.json'
  assert.equal(inspect('diff','--name-only',before,'main'),file)
  const data=inspect('show','main:'+file)
  assert.equal(decode(data).length,1)
  let gets=0
  t.mock.method(secure,'get',(url,options,cb)=>{
    gets++
    queueMicrotask(()=>cb(Object.assign(Readable.from([Buffer.from(data)]),{statusCode:200,headers:{'content-type':'application/json'}})))
    return new EventEmitter()
  })
  assert.equal((await a.exec('refresh',{profile:selected.profile,confirm:true})).received,1)
  const other=select('other')
  assert.equal(other.siteUrl,'')
  assert.equal(a.exec('refresh',{profile:other.profile,confirm:true}).received,0)
  a.queue()
  assert.throws(()=>a.call('run',{profile:other.profile,confirm:true}),/GIT_SITE_READ_ONLY/)
  assert.equal(gets,1)
  const c=machine('reserved','captainrex-hub')
  c.exec('configure',{url:site,defaultBranch:'main',confirm:true})
  c.note('reserved')
  c.queue()
  assert.throws(()=>c.call('run',{profile:c.exec('profile').profile,confirm:true}),/GIT_RESERVED_PROJECT/)
  assert.equal(flags.pushes,2)
})

test('site-specific publication rejects incompatible sources, tags and mismatched predecessor IDs',()=>{
  const row=(fields={})=>({projectId:'demo',id:'a'.repeat(64),entry:{type:'knowledge',title:'Demo',summary:'Summary',body:'Body',source:'docs/method.md',knowledgeId:'demo',version:1,...fields}})
  for(const source of ['docs/.env','docs/info.key','note:draft','docs/key.pem','https://example.org/"test"']){
    assert.throws(()=>siteEntries([row({source})]),/GIT_SITE_CONTENT/)
  }
  assert.throws(()=>siteEntries([row({body:'Source/Renderer/Private/Frame.cpp'})]),/GIT_SITE_CONTENT/)
  assert.throws(()=>siteEntries([row({body:'示例 <img> 标签'})]),/GIT_SITE_CONTENT/)
  assert.throws(()=>siteEntries([row(),row({version:2,supersedes:'b'.repeat(64)})]),/GIT_SITE_CONTENT/)
  assert.throws(()=>siteEntries([row({type:'note',evidence:['docs/private/paper.md']})]),/GIT_SITE_CONTENT/)
  siteEntries([row(),row({version:2,supersedes:'a'.repeat(64)})])
})
test('an intervening remote deletion cannot recreate the selected branch',t=>{
  const {a,init,inspect,flags}=setup(t)
  init()
  a.note('test')
  a.queue()
  flags.quiet=true
  flags.beforePush=()=>inspect('update-ref','-d',ref)
  assert.throws(a.sync,/Git push/)
  assert.equal(inspect('for-each-ref','--format=%(refname)'),'')
})

test('Pages push finishes on branch acknowledgement, survives time and never checks deployment',async t=>{
  const fixture=setup(t),{a,init,inspect,flags}=fixture
  init()
  const selected=a.exec('configure',{url:site,branch:'main',confirm:true})
  const pathName='public/hub/entries.json'
  let data='{"schema":1,"items":[]}',code=200,gets=0
  changeFile(fixture,pathName,data)
  const entry={...receiptFields(writeKnowledge(a)),profile:selected.profile}
  const hidden={...receiptFields(writeKnowledge(a,{knowledgeId:'private',visibility:'private'})),profile:selected.profile}
  const status=()=>a.call('status',entry).delivery
  const refresh=()=>a.call('refresh',{...entry,confirm:true})
  t.mock.method(secure,'get',(url,options,cb)=>{
    assert.equal(url,'https://example.github.io/hub/index.json')
    gets++
    queueMicrotask(()=>cb(Object.assign(Readable.from([Buffer.from(data)]),{statusCode:code,headers:{'content-type':'application/json'}})))
    return new EventEmitter()
  })
  approveKnowledge(a)
  a.call('run',{profile:entry.profile,confirm:true})
  assert.ok(status().verified&&status().onlineSynced)
  assert.equal(status().onlineReason,'confirmed')
  assert.throws(()=>a.call('refresh',{...hidden,confirm:true}))
  assert.throws(()=>a.call('refresh',{...entry,version:2,confirm:true}))
  assert.throws(()=>a.call('refresh',{profile:entry.profile,confirm:true}))
  assert.equal(gets,0)
  assert.equal((await refresh()).delivery.onlineSynced,true)
  data=inspect('show','main:'+pathName)
  await a.exec('refresh',{profile:entry.profile,confirm:true})
  assert.equal(status().onlineSynced,true)
  const online=(await refresh()).delivery
  assert.equal(online.targetKind,'site')
  assert.equal(online.onlineSynced,true)
  assert.equal(online.onlineHead,inspect('rev-parse','main'))
  assert.deepEqual(status(),online)
  const second={...receiptFields(writeKnowledge(a,{knowledgeId:'second'})),profile:selected.profile}
  approveKnowledge(a)
  a.call('run',{profile:entry.profile,confirm:true})
  assert.equal(status().onlineSynced,true)
  assert.equal(a.call('status',second).delivery.onlineSynced,true)
  data=inspect('show','main:'+pathName)
  assert.equal((await a.call('refresh',{...second,confirm:true})).delivery.onlineSynced,true)
  assert.equal(status().gitConfirmed,true)
  code=503
  await assert.rejects(refresh(),/GIT_SITE_RESPONSE/)
  assert.equal(status().onlineSynced,true)
  assert.equal(a.call('status',second).delivery.onlineSynced,true)
  code=200
  const pending=refresh()
  keeper('pause',{root:a.root},a.local)
  await assert.rejects(pending)
  keeper('resume',{root:a.root},a.local)
  assert.equal(status().onlineSynced,false)
  assert.equal(a.call('status',second).delivery.onlineSynced,false)
  assert.equal(flags.pushes,3)
})
