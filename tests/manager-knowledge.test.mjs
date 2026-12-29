import vm from 'node:vm'
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {knowledgeManager,inspectAddress} from '../plugins/turing-manager/knowledge.mjs'
import {dedicatedKey,standardPath} from '../plugins/turing-manager/knowledge-keys.mjs'
import {hubAddress} from '../plugins/turing-manager/hub-address.mjs'

const source=name=>fileURLToPath(new URL('../plugins/'+name,import.meta.url))
const ssh={provider:'gitlab',url:'ssh://git@lab.example.org:2222/group/sub/notes.git'}
const dav={provider:'webdav',url:'https://dav.example.org/files/me@example.org/项目 资料/',credentialRef:'TEAM'}
function isolate(t,version='0.10.0'){
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-fixture-')))
 const home=path.join(root,'home'),tmp=path.join(root,'temp')
 fs.mkdirSync(home)
 fs.mkdirSync(tmp)
 const vars={HOME:home,USERPROFILE:home,CODEX_HOME:path.join(root,'codex'),TURING_SYNC_HOME:path.join(home,'sync'),
  TMPDIR:tmp,TEMP:tmp,TMP:tmp,GIT_TERMINAL_PROMPT:'0',GIT_ALLOW_PROTOCOL:'file'}
 const old=Object.keys(vars).map(k=>[k,process.env[k]])
 Object.assign(process.env,vars)
 t.after(()=>{
  for(const [k,v] of old)if(v===undefined)delete process.env[k];else process.env[k]=v
  fs.rmSync(root,{recursive:true,force:true,maxRetries:3})
 })
 const sync=source('turing-sync/sync.mjs')
 assert.ok(fs.statSync(sync).isFile())
 const mock=(op,data)=>{
  assert.ok(['git_profile','git_configure'].includes(op)||op==='git_probe'&&data.provider==='local'&&data.url===path.join(home,'fixture'))
  return JSON.parse(execFileSync(process.execPath,[sync,op],{input:JSON.stringify(data),cwd:home,encoding:'utf8',windowsHide:true}))
 }
 const manager=knowledgeManager(()=>({version}),mock)
 return {home,tmp,manager}
}
test('Manager and Sync share address parsing, convert HTTPS and isolate authentication services',()=>{
 assert.deepEqual(fs.readFileSync(source('turing-manager/hub-address.mjs')),fs.readFileSync(source('turing-sync/hub-address.mjs')))
 assert.equal(inspectAddress({provider:'github',url:'https://github.com/owner/notes',convert:true}).url,'git@github.com:owner/notes.git')
 assert.equal(inspectAddress({provider:'gitlab',url:'https://lab.example.org:8443/g/s/r',convert:true}).url,'git@lab.example.org:g/s/r.git')
 const bare='ssh://user@host.example.org:2222/srv/git/notes'
 assert.equal(inspectAddress({provider:'ssh',url:bare}).url,bare)
 assert.equal(inspectAddress(ssh).settings,'https://lab.example.org/-/user_settings/ssh_keys')
 assert.equal(inspectAddress({provider:'ssh',url:'user@code.example.org:g/r'}).settings,undefined)
 assert.equal(inspectAddress({...ssh,url:'git@gitlab.com:org/sub/project'}).knownHosts,'')
 assert.equal(inspectAddress(dav).target,inspectAddress({...dav,url:encodeURI(dav.url)+'hub.json'}).target)
 for(const url of ['http://dav.example.org/path','https://user:password@dav.example.org/path','https://dav.example.org/foo?key=abc','https://dav.example.org/%2e%2e/']){
  assert.throws(()=>inspectAddress({...dav,url}),/DAV_TARGET/)
 }
 assert.throws(()=>inspectAddress({...dav,credentialRef:'bad-alias'}),/DAV_TARGET/)
})

test('approved OpenSSH key is local, verified, host and port bound and never overwritten',async t=>{
 const {home,tmp,manager}=isolate(t)
 const addr=hubAddress(ssh.url,ssh.provider),file=standardPath(addr)
 const args={...ssh,auth:'generate',revision:''}
 const first=await manager.preview(args)
 assert.equal(fs.existsSync(file),false)
 assert.equal(first.view.auth,'generate')
 const result=await manager.save(first.plan)
 assert.match(result.pair.publicKey,/^ssh-ed25519 /)
 assert.equal((await manager.status()).configured,false)
 assert.deepEqual(dedicatedKey(addr),result.pair)
 assert.deepEqual(fs.readdirSync(tmp),[])
 assert.equal(dedicatedKey({...addr,port:22}),null)
 assert.equal(dedicatedKey({...addr,host:'other.example.org'}),null)
 await assert.rejects(manager.save(first.plan),/STALE/)
 const save=await manager.preview({...args,auth:'dedicated'})
 assert.equal(save.view.fingerprint,result.pair.fingerprint)
 await manager.save(save.plan)
 const status=await manager.status()
 assert.equal(status.dedicated,true)
 assert.equal(status.url,ssh.url)
 assert.doesNotMatch(JSON.stringify([status,first.view,save.view,result]),/id_ed25519|PRIVATE KEY|keyPath/)
 const change={...args,auth:'file',revision:status.revision,keyPath:file,url:'git@other.example.org:group/repo.git'}
 await assert.rejects(manager.preview(change),/KNOWLEDGE_KEY/)
 await assert.rejects(manager.preview({...change,auth:'keep',keyPath:undefined}),/KNOWLEDGE_KEY/)
 const publicFile=file+'.pub'
 fs.writeFileSync(publicFile,'INVALID')
 assert.throws(()=>dedicatedKey(addr),/KNOWLEDGE_KEY_UNSAFE/)
 assert.throws(()=>dedicatedKey(addr,true),/STALE/)
 assert.equal(fs.readFileSync(publicFile,'utf8'),'INVALID')
 assert.equal(fs.existsSync(path.join(home,'.ssh/id_ed25519')),false)
})
test('unsafe directories and partial key pairs are rejected without writes',t=>{
 const {home}=isolate(t)
 const a=hubAddress(ssh.url,ssh.provider)
 fs.mkdirSync(path.join(home,'.git'))
 assert.throws(()=>dedicatedKey(a,true),/KNOWLEDGE_KEY_UNSAFE/)
 fs.rmdirSync(path.join(home,'.git'))
 const dir=path.dirname(standardPath(a))
 fs.mkdirSync(dir,{recursive:true})
 const marker=path.join(dir,'id_ed25519.pub')
 fs.writeFileSync(marker,'unrelated')
 assert.throws(()=>dedicatedKey(a),/KNOWLEDGE_KEY_UNSAFE/)
 assert.throws(()=>dedicatedKey(a,true),/STALE/)
 assert.equal(fs.readFileSync(marker,'utf8'),'unrelated')
})
test('WebDAV uses a credential alias and real local Sync configuration without contacting a server',async t=>{
 const {manager}=isolate(t)
 const args={...dav,revision:'',auth:'default'}
 const draft=await manager.preview(args)
 assert.match(draft.view.url,/me%40example.org\/.*%20.*\/hub.json$/)
 assert.equal(draft.view.branch,'WebDAV')
 assert.deepEqual(await manager.save(draft.plan),{saved:true})
 const status=await manager.status()
 assert.equal(status.provider,'webdav')
 assert.equal(status.credentialRef,'TEAM')
 assert.match(status.revision,/^webdav-/)
 assert.doesNotMatch(JSON.stringify(status),/PASSWORD|USER|keyPath|mirror/)
 await assert.rejects(manager.save(draft.plan),/STALE/)
})
test('candidate probe cannot save, forwards only approved fields, and redacts diagnostics',async()=>{
 let error=''
 const mock=(op,args)=>{
  if(op==='git_profile')return {configured:false,branch:'codex/knowledge'}
  assert.equal(op,'git_probe')
  assert.deepEqual(args,{provider:'webdav',url:inspectAddress(dav).url,expectedProfile:'',credentialRef:'TEAM'})
  if(error)throw Error(error)
  return {hub:false,empty:true,profile:'webdav-'+'a'.repeat(64),internal:'PRIVATE_DETAIL'}
 }
 const manager=knowledgeManager(()=>({version:'0.8.0'}),mock)
 const probe=()=>manager.probe('',{...dav,auth:'default'})
 assert.deepEqual(await probe(),{hub:false,empty:true})
 for(error of ['DAV_AUTH','DAV_NETWORK','DAV_DIRECTORY','DAV_FORMAT'])await assert.rejects(probe(),{message:error})
 error='PRIVATE_DETAIL'
 await assert.rejects(probe(),/KNOWLEDGE_TEST/)
})


test('legacy SSH users must select a key before testing or fetching',async()=>{
 const profile='github-v1'
 const manager=knowledgeManager(()=>({version:'0.8.0'}),async op=>{
  assert.equal(op,'git_profile')
  return {configured:true,url:'git@github.com:example/notes.git',profile,keyPath:'',branch:'codex/knowledge'}
 })
 assert.equal((await manager.status()).needsKey,true)
 await assert.rejects(manager.probe(profile),/KNOWLEDGE_MISSING/)
 await assert.rejects(manager.mirror(profile),/KNOWLEDGE_MISSING/)
})

test('address hints are offline and ambiguous HTTPS never selects a protocol',()=>{
 const suggest=vm.runInNewContext(fs.readFileSync(source('turing-manager/knowledge.js'),'utf8')+';suggestKnowledgeProvider',{})
 for(const [url,kind] of [
  ['https://kb.example.org/',''],['https://dav.example.org/hub.json',''],['https://github.com.example.org/team/notes',''],
  ['https://github.com/example/manual.git','github'],['git@gitlab.com:user/manual.git','gitlab'],
  ['ssh://git@host.invalid/team/repo.git','ssh'],['sftp://me@files.invalid/hub/','sftp'],
  ['/mnt/nas/Hub','local'],['D:\\Hub','local'],['\\\\nas\\docs\\hub','smb']
 ])assert.equal(suggest(url),kind)
})
test('Manager tests only the selected local folder and saves after a separate approval',async t=>{
 const {home,manager}=isolate(t,'0.9.0')
 const url=path.join(home,'fixture')
 fs.mkdirSync(url)
 const args={provider:'local',url,revision:'',auth:'default'}
 assert.deepEqual(await manager.probe('',args),{hub:false,empty:true})
 const preview=await manager.preview(args)
 assert.equal(preview.view.branch,'Local')
 assert.equal((await manager.status()).configured,false)
 await manager.save(preview.plan)
 assert.deepEqual(fs.readdirSync(url),[])
 const saved=await manager.status()
 assert.equal(saved.url,url)
 assert.match(saved.revision,/^local-/)
 await assert.rejects(manager.save(preview.plan),/STALE/)
 await assert.rejects(manager.preview({...args,revision:saved.revision,credentialRef:'TEAM'}),/KNOWLEDGE_URL/)
})
test('SFTP, UNC and compatible endpoints save without touching remote services or leaking SSH paths',async t=>{
 const {home,manager}=isolate(t,'0.9.0')
 const keyPath=path.join(home,'mock-key')
 fs.writeFileSync(keyPath,'FAKE')
 const endpoint={provider:'api',url:'https://notes.invalid/content/',auth:'default'}
 assert.equal(inspectAddress(endpoint).url,endpoint.url)
 assert.match(inspectAddress({...endpoint,credentialRef:'TEAM'}).target,/^RestArtToolSet\/API\/TEAM\//)
 const rows=[endpoint,{...endpoint,credentialRef:'TEAM'},
   {provider:'sftp',url:'sftp://me@host.invalid:2222/team/docs/',auth:'file',keyPath}]
 if(process.platform==='win32')rows.push({provider:'smb',url:'\\\\nas.invalid\\team\\knowledge',auth:'default'})
 for(const args of rows){
  const {revision}=await manager.status()
  const {view,plan}=await manager.preview({...args,revision})
  assert.equal(view.url,args.url)
  await manager.save(plan)
  const status=await manager.status()
  assert.equal(status.provider,args.provider)
  assert.equal(status.credentialRef,args.credentialRef||'')
  assert.equal(status.hasKey,!!args.keyPath)
  assert.doesNotMatch(JSON.stringify([status,view]),/mock-key|keyPath|FAKE/)
 }
})
test('Sync 0.8 does not receive new branch, folder or API commands',async ()=>{
 const manager=knowledgeManager(()=>({version:'0.8.3'}),async op=>{
  assert.equal(op,'git_profile')
  return {configured:false}
 })
 await assert.rejects(manager.preview({...ssh,revision:'',auth:'generate'}),/KNOWLEDGE_UPDATE/)
 const args={provider:'api',auth:'default',url:'https://kb.invalid/index',revision:''}
 await assert.rejects(manager.preview(args),/KNOWLEDGE_UPDATE/)
 await assert.rejects(manager.probe('',args),/KNOWLEDGE_UPDATE/)
})

test('Git branch discovery scopes selections to one saved target and never infers a new branch',async()=>{
 assert.deepEqual(fs.readFileSync(source('turing-manager/hub-branch.mjs')),fs.readFileSync(source('turing-sync/hub-branch.mjs')))
 const url='https://github.com/owner/owner.github.io.git',provider='github'
 const profile='github-'+'1'.repeat(64),nextProfile='github-'+'2'.repeat(64)
 const args={url,provider,auth:'default',revision:profile}
 const selected='work/验证'
 let current={configured:true,url,provider,profile,keyPath:'',branch:'HEAD',defaultBranch:'trunk',siteUrl:'https://owner.github.io/hub/'}
 let primary='trunk',removed=false,calls=0
 const service=knowledgeManager(()=>({version:'0.10.0'}),async(op,input)=>{
  if(op==='git_profile')return current
  if(op==='git_refresh')return {branch:current.branch,resolvedBranch:selected,received:3}
  calls++
  if(op==='git_probe')return {profile,branch:input.branch||primary,defaultBranch:primary,
    branches:2,branchNames:[primary,selected],hub:true,empty:false,keyPath:'redacted'}
  assert.equal(op,'git_configure')
  assert.equal(input.expectedProfile,current.profile)
  assert.equal(input.confirm,true)
  if(removed)throw Error('GIT_BRANCH')
  current={...current,branch:input.branch||'HEAD',profile:nextProfile,defaultBranch:primary,
   siteUrl:input.branch&&input.branch!==primary?'':'https://owner.github.io/hub/'}
  return current
 })
 assert.equal((await service.status()).onlineUrl,'https://owner.github.io/hub/')
 const choose={...args,branch:selected}
 await assert.rejects(service.preview(choose),/GIT_BRANCH/)
 for(const branch of ['HEAD','bad..branch','refs/end.lock','-o','x//y','\n','<img>'])
  await assert.rejects(service.probe(profile,{...args,branch}),/GIT_BRANCH/)
 await assert.rejects(service.preview({...dav,revision:profile,auth:'default',branch:selected}),/GIT_BRANCH/)
 assert.equal(calls,0)
 const reading=await service.probe(profile,args)
 assert.deepEqual(reading,{branch:'trunk',defaultBranch:'trunk',branches:2,branchNames:['trunk',selected],hub:true,empty:false})
 await assert.rejects(service.preview({...choose,url:'https://github.com/owner/other'}),/GIT_BRANCH/)
 await assert.rejects(service.preview({...choose,branch:'other'}),/GIT_BRANCH/)
 assert.deepEqual((await service.preview(args)).view.changes,[])
 assert.equal((await service.preview(choose)).plan.next.defaultBranch,'trunk')
 const other={...args,url:'https://github.com/owner/other.git'}
 await service.probe(profile,other)
 assert.equal((await service.preview(other)).plan.next.defaultBranch,'trunk')
 primary='stable'
 await service.probe(profile,args)
 const drift=await service.preview(args)
 assert.equal(drift.plan.next.defaultBranch,primary)
 assert.deepEqual(drift.view.changes,['profile'])
 assert.equal(drift.view.recheck,true)
 const approval=await service.preview(choose)
 assert.equal(approval.view.branch,selected)
 removed=true
 await assert.rejects(service.save(approval.plan),/GIT_BRANCH/)
 assert.equal((await service.status()).branch,'HEAD')
 removed=false
 await service.probe(profile,choose)
 await service.save((await service.preview(choose)).plan)
 assert.equal((await service.status()).onlineUrl,'')
 await assert.rejects(service.online(nextProfile),/KNOWLEDGE_URL/)
 assert.deepEqual(await service.mirror(nextProfile),{received:3,resolvedBranch:selected})
 await assert.rejects(service.save(approval.plan),/STALE/)
})

test('a published site follows HEAD without a key, while an explicitly pinned branch is rechecked before opening',async()=>{
 const profile='github-'+'3'.repeat(64),siteUrl='https://owner.github.io/hub/'
 const base={configured:true,url:'git@github.com:owner/owner.github.io.git',profile,provider:'github',branch:'HEAD',defaultBranch:'trunk',siteUrl,keyPath:''}
 let current=base,primary='trunk',checks=0
 const service=knowledgeManager(()=>({version:'0.10.0'}),async(op,input)=>{
  if(op==='git_profile')return current
  if(op==='git_refresh')return {branch:'HEAD',resolvedBranch:'',received:4}
  assert.equal(op,'git_probe')
  assert.deepEqual(input,{expectedProfile:profile})
  checks++
  return {profile,hub:true,empty:false,branches:2,branchNames:['trunk','preview'],branch:'trunk',defaultBranch:primary}
 })
 assert.deepEqual(await service.mirror(profile),{received:4,resolvedBranch:''})
 assert.deepEqual(await service.online(profile),{onlineUrl:siteUrl})
 assert.equal(checks,0)
 current={...base,branch:'trunk',url:'https://github.com/owner/owner.github.io.git'}
 assert.deepEqual(await service.online(profile),{onlineUrl:siteUrl})
 primary='preview'
 await assert.rejects(service.online(profile),/GIT_BRANCH_CHANGED/)
 assert.equal(checks,2)
 current={...current,branch:'preview'}
 await assert.rejects(service.online(profile),/KNOWLEDGE_URL/)
})
