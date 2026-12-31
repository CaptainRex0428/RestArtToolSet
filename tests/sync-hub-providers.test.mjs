import {encodeHub} from '../plugins/turing-sync/hub-git.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import https from 'node:https'
import {EventEmitter} from 'node:events'
import child from 'node:child_process'
import {keeper} from '../plugins/turing-keeper/core.mjs'
import {run} from '../plugins/turing-sync/sync.mjs'
import {hubAddress,credentialTarget} from '../plugins/turing-sync/hub-address.mjs'
import {davAuth} from '../plugins/turing-sync/hub-dav.mjs'
import {hash} from '../plugins/turing-sync/scan.mjs'

const dav={provider:'webdav',url:'https://dav.invalid:8443/团队 1/user@example.org/',credentialRef:'TEST'}
const url=hubAddress(dav.url,dav.provider).url
const ref='refs/heads/main'
const secret='fixture-only'
function setup(t){
  const temp=fs.realpathSync.native(os.tmpdir()),base=fs.mkdtempSync(path.join(temp,'hub-provider-'))
  const old={...process.env}
  const env={HOME:base,USERPROFILE:base,CODEX_HOME:path.join(base,'empty'),TURING_SYNC_HOME:path.join(base,'sync'),
    TURING_KEEPER_HOME:path.join(base,'keeper'),RTA_HUB_TEST_URL:dav.url,RTA_HUB_TEST_USER:'fixture',RTA_HUB_TEST_PASSWORD:secret}
  Object.assign(process.env,env)
  t.after(()=>{
    for(const k of Object.keys(env))if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k]
    assert.equal(path.dirname(base),temp)
    fs.rmSync(base,{recursive:true,force:true,maxRetries:3})
  })
  const root=path.join(base,'project')
  fs.mkdirSync(root)
  const projectId='demo',file=path.join(env.TURING_SYNC_HOME,'hub-profile.json')
  const exec=(op,args={})=>run('git_'+op,args)
  const call=(op,args={})=>exec(op,{root,projectId,...args})
  function queue(id){
    keeper('bind',{root,projectId},env.TURING_KEEPER_HOME)
    fs.writeFileSync(path.join(root,'test.md'),'private-project-evidence')
    const row={root,eventId:id,kind:'test',summary:'Approved '+id,evidence:['test.md']}
    keeper('apply',{...row,...keeper('preview',row,env.TURING_KEEPER_HOME),confirm:true},env.TURING_KEEPER_HOME)
    const plan=call('preview')
    call('queue',{profile:plan.profile,public:true,confirm:true,previewId:plan.previewId,ids:plan.items.filter(x=>x.action==='push').map(x=>x.id)})
  }
  function knowledge(profile,patch={}){
    const store=env.TURING_KEEPER_HOME
    keeper('bind',{root,projectId},store)
    const input={root,projectId,knowledgeRequested:true,knowledgeId:'choice',title:'设计判断',summary:'采用已核实的方案。',version:1,
      section:'经验库',scenario:'设计与创作',assetType:'知识与规范',body:'先核对目标，再比较选项。',
      level:'reviewed',visibility:'public',validation:'verified',...patch}
    const {previewId,expiresAt}=keeper('knowledge_preview',input,store)
    const {contentId}=keeper('knowledge_apply',{...input,previewId,expiresAt,confirm:true},store)
    return {profile,knowledgeId:input.knowledgeId,version:input.version,contentId}
  }
  return {base,file,exec,call,queue,knowledge}
}

test('Hub normalizes only the declared provider and keeps credential references bound to their destination',()=>{
  assert.equal(url,'https://dav.invalid:8443/%E5%9B%A2%E9%98%9F%201/user%40example.org/hub.json')
  assert.equal(hubAddress(url,'webdav').url,url)
  assert.equal(hubAddress('https://github.com/org/name.GIT').url,'https://github.com/org/name.GIT.git')
  assert.equal(hubAddress('git@gitlab.com:group/sub/name','gitlab').url,'git@gitlab.com:group/sub/name.git')
  assert.equal(hubAddress('https://lab.invalid:8443/group/sub/name','gitlab').port,8443)
  assert.equal(hubAddress('user@dev.invalid:repos/notes.git','ssh').port,22)
  assert.equal(hubAddress('ssh://user@dev.invalid:2222/repos/notes.git','ssh').port,2222)
  for(const remote of ['ssh://user@dev.invalid:2222/srv/git/notes','ssh://user@dev.invalid/notes','user@dev.invalid:notes.git'])
    assert.equal(hubAddress(remote,'ssh').url,remote)
  for(const [provider,bad] of [['gitlab','https://github.com/example/repo'],['ssh','git@gitlab.com:g/p'],
    ['ssh','ssh://-o@dev.invalid/g/p'],['ssh','ssh://user@dev.invalid:65536/g/p'],['ssh','ssh://user@dev.invalid/a/../p'],
    ['ssh','ssh://user@dev.invalid/a/arg;exec'],['gitlab','https://alice@lab.invalid/g/p'],['webdav','https://dav.invalid/user/%2e%2e'],
    ['webdav','https://dav.invalid/data?token=1'],['webdav','https://user:pass@dav.invalid/'],['webdav','http://dav.invalid/'],
    ['webdav','https://127.0.0.1/'],['webdav','https://dav.invalid/%252f']])assert.throws(()=>hubAddress(bad,provider))
  const cfg={url,credentialRef:'TEST'}
  assert.equal(davAuth(cfg,{},target=>{
    assert.equal(target,credentialTarget(dav.url,'TEST'))
    assert.notEqual(target,credentialTarget('https://dav.invalid/other/','TEST'))
    return 'synthetic'
  }),'Basic synthetic')
  assert.throws(()=>davAuth(cfg,{RTA_HUB_TEST_URL:'https://other.invalid/path'},()=>assert.fail()),/DAV_AUTH/)
  assert.throws(()=>davAuth(cfg,{},()=>{throw Error(secret)}),e=>e.message==='DAV_AUTH')
})

function mockDav(t){
  const state={etag:'"version1"',body:null,puts:0,gets:0}
  t.mock.method(child,'spawnSync',()=>assert.fail('no external CLI, Git or credential lookup'))
  t.mock.method(https,'request',(address,{method,headers,rejectUnauthorized,agent},callback)=>{
    assert.equal(address,method==='PROPFIND'?new URL('.',url).href:url)
    assert.ok(rejectUnauthorized&&!agent)
    assert.equal(headers.Authorization,'Basic '+Buffer.from('fixture:'+secret).toString('base64'))
    const req=new EventEmitter()
    req.destroy=e=>{req.emit('error',e);req.emit('close')}
    req.end=body=>queueMicrotask(()=>{
      function send(statusCode,content='',etag,duplicate=false){
        const res=Object.assign(new EventEmitter(),{statusCode,headers:{etag},headersDistinct:{etag:duplicate?[etag,etag]:[etag]},complete:true})
        callback(res)
        res.emit('data',Buffer.from(content))
        res.emit('end')
        req.emit('close')
      }
      if(method==='PROPFIND'){
        assert.equal(headers.Depth,'0')
        return send(state.directory??207,state.xml??'<D:multistatus xmlns:D="DAV:"><D:response><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response></D:multistatus>')
      }
      if(method==='GET'){
        state.gets++
        if(state.code)return send(state.code,secret)
        if(!state.body)return send(404)
        if(headers['If-Match']&&!state.ignored)return send(412)
        return send(200,state.body,state.etag,state.duplicate)
      }
      assert.equal(method,'PUT')
      assert.ok(!body.includes(secret)&&!body.includes('private-project-evidence'))
      if(state.body)assert.equal(headers['If-Match'],state.etag)
      else assert.equal(headers['If-None-Match'],'*')
      state.puts++
      if(state.conflict)return send(412)
      state.body=body
      state.etag='"version'+(state.puts+1)+'"'
      if(state.afterWrite)state.afterWrite()
      if(state.lost)return req.destroy(Error(secret))
      send(state.puts===1?201:204,'',state.etag)
    })
    return req
  })
  return state
}

test('WebDAV candidate, directory, conditional initialization, offline queries and locked project receipts',async t=>{
  const {file,exec,call,queue}=setup(t),state=mockDav(t)
  state.directory=404
  await assert.rejects(exec('probe',{...dav,expectedProfile:''}),/DAV_DIRECTORY/)
  state.directory=403
  await assert.rejects(exec('probe',{...dav,connectionOnly:true,expectedProfile:''}),/DAV_AUTH/)
  state.directory=207
  state.xml='<response><propstat><resourcetype><collection/></resourcetype><status>HTTP/1.1 403 Denied</status></propstat><propstat><status>HTTP/1.1 200 OK</status></propstat></response>'
  await assert.rejects(exec('probe',{...dav,connectionOnly:true,expectedProfile:''}),/DAV_AUTH/)
  delete state.xml
  assert.equal((await exec('probe',{...dav,expectedProfile:'',connectionOnly:true})).empty,true)
  assert.equal(state.puts,0)
  assert.ok(!fs.existsSync(file))
  assert.throws(()=>exec('configure',{...dav,password:secret,confirm:true}))
  const {profile}=exec('configure',{...dav,confirm:true})
  assert.ok(!fs.readFileSync(file,'utf8').includes(secret))
  const approved={profile,confirm:true}
  assert.throws(()=>exec('init',approved))
  await exec('init',{...approved,public:true})
  await assert.rejects(exec('init',{...approved,public:true}),/DAV_CONFLICT/)
  queue('one')
  const first=call('run',approved)
  assert.throws(()=>call('run',approved),/EEXIST/)
  assert.equal((await first).pushed,1)
  assert.equal((await exec('refresh',approved)).received,1)
  assert.equal((await call('run',approved)).pushed,0)
  const reads=state.gets
  const item=call('query',{query:'Approved'}).items[0]
  assert.equal(call('query',{entryId:item.id}).items[0].id,item.id)
  assert.equal(state.gets,reads)
  assert.equal(state.puts,2)
  const change=exec('configure',{...dav,url:'https://dav.invalid/other/',confirm:true})
  assert.notEqual(change.profile,profile)
  assert.equal(call('query').total,0)
  await assert.rejects(exec('probe'),/DAV_AUTH/)
  assert.equal(state.gets,reads)
})

test('WebDAV verifies the exact knowledge version and reconciles a lost acknowledgement without another PUT',async t=>{
  const {exec,call,knowledge}=setup(t),state=mockDav(t)
  const {profile}=exec('configure',{...dav,confirm:true})
  const approved={profile,confirm:true}
  await exec('init',{...approved,public:true})
  function enqueue(ref){
    const {previewId}=call('preview',{includeKnowledge:true})
    call('queue',{...approved,public:true,includeKnowledge:true,previewId,ids:[ref.contentId]})
  }
  const status=ref=>call('status',ref).delivery
  const first=knowledge(profile)
  enqueue(first)
  const result=await call('run',approved)
  const reads=state.gets
  assert.equal(result.head,hash(state.body))
  assert.equal(result.pushed,1)
  const receipt=status(first)
  assert.equal(receipt.status,'pushed')
  assert.equal(receipt.onlineSynced,true)
  assert.ok(receipt.verified&&receipt.pushed)
  assert.equal(receipt.checkedAt,result.checkedAt)
  assert.equal(receipt.head,result.head)
  assert.equal(state.gets,reads)
  const second=knowledge(profile,{version:2,supersedes:first.contentId})
  assert.equal(status(first).status,'conflict')
  assert.equal(status(second).status,'awaiting_approval')
  enqueue(second)
  state.lost=true
  await assert.rejects(call('run',approved),/DAV_NETWORK/)
  assert.equal(status(second).status,'unknown')
  assert.equal(status(second).verified,false)
  const readback=await call('refresh',{...second,confirm:true})
  assert.equal(readback.delivery.onlineSynced,true)
  assert.equal(readback.delivery.status,'unknown')
  assert.equal(readback.pending,1)
  assert.equal(status(second).onlineSynced,true)
  assert.equal(state.puts,3)
  assert.equal((await call('run',approved)).pushed,0)
  assert.equal(state.puts,3)
  assert.equal(status(second).status,'already_present')
  assert.ok(status(second).verified&&!status(second).pushed)
  assert.equal(call('status').pending,0)
})

test('WebDAV does not accept an acknowledgement after the selected Keeper version changed',async t=>{
  const {exec,call,knowledge}=setup(t),state=mockDav(t)
  const {profile}=exec('configure',{...dav,confirm:true})
  const approved={profile,confirm:true}
  await exec('init',{...approved,public:true})
  const first=knowledge(profile)
  const {previewId}=call('preview',{includeKnowledge:true})
  call('queue',{...approved,public:true,includeKnowledge:true,previewId,ids:[first.contentId]})
  let second
  state.afterWrite=()=>{second=knowledge(profile,{version:2,supersedes:first.contentId,visibility:'private',body:'private-project-evidence'})}
  await assert.rejects(call('run',approved),/Changed Hub publication scope/)
  assert.equal(call('status',first).delivery.status,'conflict')
  assert.equal(call('status',second).delivery.status,'local_only')
  assert.equal(state.puts,2)
  assert.ok(!state.body.includes('private-project-evidence'))
})

test('WebDAV refuses invalid ETags, redirects and unsafe updates and keeps uncertain writes queued',async t=>{
  const {exec,call,queue}=setup(t),state=mockDav(t)
  const {profile}=exec('configure',{...dav,confirm:true})
  const ok={profile,confirm:true}
  await exec('init',{...ok,public:true})
  queue('one')
  for(const [key,bad,code] of [['code',302,'DAV_TARGET'],['code',403,'DAV_AUTH'],['duplicate',true,'DAV_CONFLICT'],
    ['etag','W/"weak"','DAV_CONFLICT'],['etag',null,'DAV_CONFLICT'],['body','not json','DAV_FORMAT'],['ignored',true,'DAV_CONFLICT']]){
    const prior=state[key]
    state[key]=bad
    await assert.rejects(call('run',ok),e=>e.message===code)
    state[key]=prior
    assert.equal(state.puts,1)
    assert.equal(call('status').pending,1)
  }
  state.conflict=true
  await assert.rejects(call('run',ok),/DAV_CONFLICT/)
  state.conflict=false
  state.lost=true
  await assert.rejects(call('run',ok),e=>e.message==='DAV_NETWORK')
  assert.equal(call('status').pending,1)
  assert.equal(state.puts,3)
  assert.equal((await call('run',ok)).pushed,0)
  assert.equal(call('status').pending,0)
  assert.equal(state.puts,3)
})

test('offline GitLab and self-hosted SSH use isolated identities, verified hosts and the remote object format',async t=>{
  const {base,exec,call,queue}=setup(t)
  const repo=path.join(base,'fixture.git')
  const local=(...args)=>child.execFileSync('git',args,{encoding:'utf8',windowsHide:true,cwd:base,
    env:{...process.env,GIT_ALLOW_PROTOCOL:'file',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(base,'empty')}}).trim()
  local('init','--quiet','--bare','--initial-branch=main','--template=',repo)
  const spawn=child.spawnSync
  let target='git@gitlab.com:group/team/notes.git',observed=[]
  t.mock.method(child,'spawnSync',(exe,args,opts)=>{
    if(exe===process.execPath&&path.basename(args[0])==='hub-transport.mjs'){
      exe=args[1]
      args=args.slice(2)
    }
    assert.ok(path.isAbsolute(exe)&&/^git(?:\.exe)?$/i.test(path.basename(exe)))
    if(args[0]==='--version')return spawn(exe,args,opts)
    if(['ls-remote','push','fetch'].includes(args[0])){
      assert.ok(args.includes(target))
      const {env}=opts
      assert.equal(env.RTA_HUB_TEST_PASSWORD,undefined)
      assert.equal(env.SSH_AUTH_SOCK,undefined)
      if(target.startsWith('https:')){
        assert.equal(env.GIT_CONFIG_KEY_3,'http.followRedirects')
        assert.equal(env.GIT_CONFIG_VALUE_3,'false')
      }else{
        assert.match(env.GIT_SSH_COMMAND,/-F none .*StrictHostKeyChecking=yes .*IdentityAgent=none .*IdentitiesOnly=yes/)
        assert.ok(env.HUB_SSH_KEY||env.GIT_SSH_COMMAND.includes('IdentityFile=none'))
        observed.push(fs.readFileSync(env.HUB_KNOWN_HOSTS,'utf8'))
      }
    }
    return spawn(exe,args.map(x=>x===target?repo:x),{...opts,env:{...opts.env,GIT_ALLOW_PROTOCOL:'file'}})
  })
  let profile=exec('configure',{url:target,provider:'gitlab',confirm:true}).profile
  assert.equal(exec('probe').empty,true)
  exec('init',{profile,confirm:true,public:true})
  assert.equal(local('--git-dir='+repo,'for-each-ref','--format=%(refname)'),ref)
  queue('first')
  assert.equal(call('run',{profile,confirm:true}).pushed,1)
  assert.ok(observed.every(line=>line.startsWith('gitlab.com ssh-ed25519 ')))
  target='https://lab.invalid:8443/group/team/notes.git'
  assert.equal(exec('probe',{provider:'gitlab',url:target,expectedProfile:profile}).hub,true)
  assert.equal(exec('profile').profile,profile)
  const keyPath=path.join(base,'.ssh/restart-toolset','host-'+hash('gitlab.com:22'),'id_ed25519')
  fs.mkdirSync(path.dirname(keyPath),{recursive:true})
  fs.writeFileSync(keyPath,'fixture')
  target='ssh://git@lab.invalid:2222/team/data/notes.git'
  assert.throws(()=>exec('probe',{provider:'ssh',url:target,keyPath,expectedProfile:profile}),/GIT_HOST_KEY/)
  const cfg=exec('configure',{url:target,provider:'ssh',confirm:true})
  assert.throws(()=>exec('probe'),/GIT_HOST_KEY/)
  fs.writeFileSync(cfg.knownHostsPath,'[lab.invalid]:2222 ssh-ed25519 '+'A'.repeat(64)+'\n')
  assert.equal(exec('probe').hub,true)
  assert.match(observed.at(-1),/^\[lab\.invalid\]:2222 /)
  assert.equal(call('query').total,0)
  profile=cfg.profile
  assert.equal(exec('refresh',{profile,confirm:true}).received,1)
})

test('a populated SHA-256 Git repository stays SHA-256 through fetch, audit and push',t=>{
  const {base,exec,call,queue}=setup(t)
  const repo=path.join(base,'repo.git')
  const git=(args,input)=>child.execFileSync('git',args,{encoding:'utf8',input,windowsHide:true,cwd:base,
    env:{...process.env,GIT_ALLOW_PROTOCOL:'file',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(base,'empty')}}).trim()
  git(['init','-q','--bare','--initial-branch=main','--object-format=sha256','--template=',repo])
  const runGit=(args,input)=>git(['--git-dir='+repo,'-c','user.name=Test','-c','user.email=local@example.invalid',...args],input)
  const blob=runGit(['hash-object','-w','--stdin'],'{"schema":1,"items":[]}')
  const sub=runGit(['mktree'],'100644 blob '+blob+'\tindex.json\n')
  const tree=runGit(['mktree'],'040000 tree '+sub+'\thub\n')
  runGit(['update-ref',ref,runGit(['commit-tree',tree,'-m','fixture'])])
  const target='git@gitlab.com:demo/team/notes.git'
  const spawn=child.spawnSync
  t.mock.method(child,'spawnSync',(exe,args,opts)=>{
    if(exe===process.execPath&&path.basename(args[0])==='hub-transport.mjs'){
      exe=args[1]
      args=args.slice(2)
    }
    assert.ok(path.isAbsolute(exe)&&/^git(?:\.exe)?$/i.test(path.basename(exe)))
    return spawn(exe,args.map(x=>x===target?repo:x),{...opts,env:{...opts.env,GIT_ALLOW_PROTOCOL:'file'}})
  })
  const {profile}=exec('configure',{provider:'gitlab',url:target,confirm:true})
  assert.equal(exec('probe').objectFormat,'sha256')
  exec('refresh',{profile,confirm:true})
  queue('first')
  assert.equal(call('run',{profile,confirm:true}).head.length,64)
  assert.equal(exec('refresh',{profile,confirm:true}).received,1)
  assert.equal(call('query').total,1)
})

test('Git invokes a stand-in SSH transport with the exact server path and port, without ever using the network',t=>{
  const {base,exec,call,queue}=setup(t)
  const repo=path.join(base,'bare'),keyPath=path.join(base,'dedicated'),standin=path.join(base,'fixture.cjs')
  fs.writeFileSync(keyPath,'fixture')
  const target='ssh://service@code.invalid:2222/srv/git/notes'
  child.execFileSync('git',['init','-q','--bare','--initial-branch=main','--template=',repo],{cwd:base,windowsHide:true,
    env:{...process.env,GIT_ALLOW_PROTOCOL:'file',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(base,'empty')}})
  fs.writeFileSync(standin,[
    "const args=process.argv.slice(2),command=args.pop()",
    "if(!['git-upload-pack','git-receive-pack'].some(c=>command===c+\" '/srv/git/notes'\"))process.exit(1)",
    "if(args.pop()!=='service@code.invalid'||args.pop()!=='2222'||args.pop()!=='-p')process.exit(2)",
    "const op=command.startsWith('git-receive-pack')?'receive-pack':'upload-pack'",
    "process.exit(require('node:child_process').spawnSync(process.env.MOCK_GIT,[op,process.env.MOCK_BARE],{stdio:'inherit'}).status??3)"
  ].join('\n'))
  const spawn=child.spawnSync
  let auth=false
  t.mock.method(child,'spawnSync',(exe,args,opts)=>{
    if(exe===process.execPath&&path.basename(args[0])==='hub-transport.mjs'){
      exe=args[1]
      args=args.slice(2)
    }
    assert.ok(path.isAbsolute(exe)&&/^git(?:\.exe)?$/i.test(path.basename(exe)))
    if(args[0]==='--version')return spawn(exe,args,opts)
    const env={...opts.env,GIT_SSH_COMMAND:'"$MOCK_NODE" "$MOCK_SCRIPT"',MOCK_NODE:process.execPath.replaceAll('\\','/'),
      MOCK_SCRIPT:standin.replaceAll('\\','/'),MOCK_GIT:exe,MOCK_BARE:repo}
    if(auth){
      assert.equal(env.GIT_ALLOW_PROTOCOL,'ssh')
      assert.equal(env.HUB_SSH_KEY,keyPath.replaceAll('\\','/'))
    }else assert.equal(env.GIT_ALLOW_PROTOCOL,'none')
    return spawn(exe,args,{...opts,env})
  })
  exec('configure',{url:'git@github.com:example/legacy.git',confirm:true})
  assert.throws(()=>exec('probe'),/GIT_KEY_REQUIRED/)
  auth=true
  const {profile,knownHostsPath}=exec('configure',{provider:'ssh',url:target,keyPath,confirm:true})
  fs.writeFileSync(knownHostsPath,'[code.invalid]:2222 ssh-ed25519 '+'A'.repeat(64)+'\n')
  assert.equal(exec('probe').empty,true)
  exec('init',{profile,confirm:true,public:true})
  queue('first')
  assert.equal(call('run',{profile,confirm:true}).pushed,1)
  assert.equal(exec('refresh',{profile,confirm:true}).received,1)
})

test('dedicated local Hub checks emptiness, exclusive writes, links, isolated grants and verified reads',async t=>{
  const {base,exec,call,queue,file}=setup(t)
  const url=path.join(base,'folder with spaces'),provider='local',candidate={provider,url,expectedProfile:''}
  fs.mkdirSync(url)
  const index=path.join(url,'hub.json'),lock=path.join(url,'.restart-hub.lock')
  for(const bad of [base,path.parse(base).root,url+'/../escape',url+'/con.txt',index,process.env.TURING_SYNC_HOME,process.env.CODEX_HOME])
    assert.throws(()=>hubAddress(bad,provider),/FOLDER_TARGET/)
  assert.ok((await exec('probe',candidate)).empty)
  assert.ok(!fs.existsSync(file))
  const {profile}=exec('configure',{...candidate,confirm:true})
  assert.match(profile,/^local-/)
  const args={profile,confirm:true}
  const init=()=>exec('init',{...args,public:true})
  assert.throws(()=>exec('init',args))
  await assert.rejects(exec('probe',{provider,url:path.join(url,'unknown'),expectedProfile:profile,connectionOnly:true}),/FOLDER_MISSING/)
  await assert.rejects(exec('refresh',args),/HUB_INDEX_MISSING/)
  assert.deepEqual(fs.readdirSync(url),[])
  fs.writeFileSync(path.join(url,'unrelated'),'untouched')
  await assert.rejects(init(),/FOLDER_CONFLICT/)
  assert.ok(!fs.existsSync(index))
  fs.unlinkSync(path.join(url,'unrelated'))
  await init()
  await assert.rejects(init(),/FOLDER_CONFLICT/)
  assert.equal(fs.readFileSync(index,'utf8'),encodeHub([]))
  queue('one')
  fs.mkdirSync(lock)
  await assert.rejects(call('run',args),/FOLDER_CONFLICT/)
  fs.rmdirSync(lock)
  assert.equal((await call('run',args)).pushed,1)
  assert.equal((await exec('refresh',args)).received,1)
  assert.equal(call('query').total,1)
  assert.deepEqual(fs.readdirSync(url),['hub.json'])
  const copy=path.join(base,'copy')
  fs.linkSync(index,copy)
  await assert.rejects(exec('probe'),/FOLDER_TARGET/)
  fs.unlinkSync(copy)
  fs.writeFileSync(index,'{}')
  await assert.rejects(exec('probe'),/FOLDER_FORMAT/)
  const alias=path.join(base,'redirect')
  fs.symlinkSync(url,alias,'junction')
  await assert.rejects(exec('probe',{provider,url:alias,expectedProfile:profile}),/FOLDER_TARGET/)
})

test('UNC is only accepted in the dedicated provider and never opens a share on configure',t=>{
  const {exec}=setup(t),url='\\\\nas.invalid\\share\\notes'
  assert.throws(()=>hubAddress(url,'local'))
  for(const invalid of ['\\\\?\\C:\\data','\\\\nas\\share','\\\\nas\\C$\\Windows',url+'\\..\\bad','\\\\nas@SSL\\DavWWWRoot\\x'])
    assert.throws(()=>hubAddress(invalid,'smb'))
  if(process.platform==='win32')assert.equal(exec('configure',{url,provider:'smb',confirm:true}).url,url)
  else assert.throws(()=>hubAddress(url,'smb'))
})

test('HTTPS API verifies identity anonymously and supports conditional creation, update and readback',async t=>{
  const {exec,call,queue}=setup(t)
  const provider='api',url='https://api.invalid/service/hub',credentialRef='SCOPE'
  const candidate={provider,url,credentialRef,expectedProfile:''}
  const env={RTA_API_SCOPE_URL:url,RTA_API_SCOPE_USER:'tester',RTA_API_SCOPE_PASSWORD:secret}
  const old={...process.env}
  Object.assign(process.env,env)
  t.after(()=>{for(const k of Object.keys(env))if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k]})
  let marker=false,body,puts=0,requests=0,authed=0
  t.mock.method(https,'request',(target,{method,headers,rejectUnauthorized},callback)=>{
    requests++
    assert.equal(target,url)
    assert.ok(rejectUnauthorized)
    const req=new EventEmitter()
    req.end=data=>queueMicrotask(()=>{
      const send=(statusCode,content='')=>{
        const res=Object.assign(new EventEmitter(),{statusCode,headers:{etag:'"v'+puts+'"','x-restart-hub':marker?'1':undefined},complete:true})
        callback(res)
        res.emit('data',Buffer.from(content))
        res.emit('end')
        req.emit('close')
      }
      if(!headers.Authorization)return send(401)
      authed++
      assert.ok(marker)
      if(method==='GET')return headers['If-Match']?send(412):body?send(200,body):send(404)
      assert.equal(method,'PUT')
      if(body)assert.equal(headers['If-Match'],'"v'+puts+'"')
      else assert.equal(headers['If-None-Match'],'*')
      body=data
      send(++puts===1?201:204)
    })
    return req
  })
  assert.notEqual(credentialTarget(url,credentialRef,'api'),credentialTarget(url,credentialRef))
  const {profile}=exec('configure',{...candidate,confirm:true})
  assert.equal(requests,0)
  await assert.rejects(exec('probe'),/API_TARGET/)
  await assert.rejects(exec('refresh',{profile,confirm:true}),/API_TARGET/)
  assert.equal(authed,0)
  marker=true
  assert.ok((await exec('probe',{connectionOnly:true})).empty)
  await assert.rejects(exec('refresh',{profile,confirm:true}),/HUB_INDEX_MISSING/)
  assert.equal(puts,0)
  await exec('init',{profile,confirm:true,public:true})
  queue('api')
  assert.equal((await call('run',{profile,confirm:true})).pushed,1)
  assert.equal(puts,2)
})

test('a local folder readback proves transfer only',async t=>{
  const {base,exec,call,knowledge}=setup(t)
  const url=path.join(base,'folder')
  fs.mkdirSync(url)
  const {profile}=exec('configure',{provider:'local',url,confirm:true})
  await exec('init',{profile,confirm:true,public:true})
  const ref=knowledge(profile)
  const plan=call('preview',{includeKnowledge:true})
  call('queue',{profile,public:true,confirm:true,includeKnowledge:true,previewId:plan.previewId,ids:[ref.contentId]})
  await call('run',{profile,confirm:true})
  const row=call('status',ref).delivery
  assert.equal(row.verified,true)
  assert.equal(row.targetKind,'local')
  assert.equal(row.onlineSynced,false)
  assert.throws(()=>call('refresh',{...ref,confirm:true}),/No online endpoint/)
})
