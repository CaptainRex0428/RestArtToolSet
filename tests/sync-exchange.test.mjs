import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {keeper} from '../plugins/turing-keeper/core.mjs'
import {run} from '../plugins/turing-sync/sync.mjs'
import {hash} from '../plugins/turing-sync/scan.mjs'

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'exchange-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const mkdir = (...parts)=>{
    const p = path.join(dir,...parts)
    fs.mkdirSync(p,{recursive:true})
    return p
  }
  const projectId = 'art-1'
  function machine(name) {
    const home = mkdir('home '+name)
    const root = mkdir('workspace '+name)
    const folder = mkdir('private '+name)
    const env = {HOME:home,USERPROFILE:home,CODEX_HOME:path.join(home,'codex'),TURING_SYNC_HOME:path.join(home,'sync'),TURING_KEEPER_HOME:path.join(home,'keeper')}
    const inHome = fn=>{
      const saved = {...process.env}
      Object.assign(process.env,env)
      try { return fn() } finally {
        for (const key of Object.keys(env)) {
          if (saved[key]===undefined) delete process.env[key]
          else process.env[key]=saved[key]
        }
      }
    }
    const exec = (op,args={})=>inHome(()=>run(op,{root,...args}))
    const call = (op,args={})=>exec('exchange_'+op,{projectId,...(op==='query'?{}:{folder}),...args})
    const local = (op,args={})=>inHome(()=>keeper(op,{root,...args},env.TURING_KEEPER_HOME))
    local('bind',{projectId})
    fs.writeFileSync(path.join(root,'notes.md'),'PRIVATE_BODY')
    const note = (eventId,summary='Tested rendering')=>{
      const record = {eventId,summary,evidence:['notes.md'],kind:'test'}
      const plan = local('preview',record)
      local('apply',{...record,previewId:plan.previewId,expiresAt:plan.expiresAt,confirm:true})
    }
    const transfer = (p=call('preview'),args={})=>call('apply',{previewId:p.previewId,confirm:true,ids:p.items.map(x=>x.id),...args})
    const box = path.join(folder,'restart-sync-v1',hash(projectId))
    return {root,folder,env,exec,call,local,note,transfer,box}
  }
  const a = machine('甲'), b = machine('乙')
  const mirror = (source=a,target=b)=>{
    fs.mkdirSync(target.box,{recursive:true})
    for (const file of fs.readdirSync(source.box)) {
      fs.copyFileSync(path.join(source.box,file),path.join(target.box,file))
    }
  }
  return {a,b,projectId,mirror,dir,mkdir}
}

test('two isolated homes and mirrored folders: reviewed push, pull, offline lookup and no relay',t=>{
  const {a,b,projectId,mirror,mkdir} = fixture(t)
  a.note('A')
  a.note('B','Fixed shading')
  const p = a.call('preview',{limit:1})
  assert.equal(p.total,2)
  assert.equal(p.next,1)
  assert.equal(a.call('preview',{offset:p.next,previewId:p.previewId}).items[0].entry.eventId,'B')
  for (const patch of [{confirm:false},{ids:[]},{ids:['unreviewed']},{ids:[p.items[0].id,p.items[0].id]},{previewId:'1.expired'}]) {
    assert.throws(()=>a.transfer(p,patch))
  }
  assert.deepEqual(fs.readdirSync(a.folder),[])
  assert.equal(a.transfer(p).pushed,1)
  assert.throws(()=>a.transfer(p),/changed/)
  assert.equal(a.call('preview').total,1)
  const raw = fs.readFileSync(path.join(a.box,fs.readdirSync(a.box)[0]),'utf8')
  assert.deepEqual(JSON.parse(raw),{schema:1,projectId,entry:p.items[0].entry})
  assert.doesNotMatch(raw,/PRIVATE_BODY|workspace|home |savedAt/)
  assert.equal(b.call('preview').total,0)
  mirror()
  const pull = b.call('preview')
  assert.equal(pull.items[0].action,'pull')
  assert.equal(b.call('query').total,0)
  assert.equal(b.transfer(pull).pulled,1)
  assert.equal(b.local('query').count,0)
  assert.equal(b.call('query',{query:'rendering'}).verified,false)
  assert.equal(b.call('query',{folder:b.folder}).total,1)
  assert.equal(b.call('preview',{folder:mkdir('different channel')}).total,0)
  const offline = b.folder+'-offline'
  fs.renameSync(b.folder,offline)
  assert.equal(b.call('query').total,1)
  assert.throws(()=>b.call('preview'))
  fs.renameSync(offline,b.folder)
  assert.equal(b.call('preview').total,0)
  b.note('C')
  b.transfer()
  mirror(b,a)
  const both = a.call('preview')
  assert.deepEqual(both.items.map(x=>x.action),['push','pull'])
  assert.deepEqual(a.transfer(both),{projectId,pushed:1,pulled:1})
  assert.equal(a.call('preview').total,0)
  assert.equal(a.call('query').items[0].entry.eventId,'C')
})

test('concurrent duplicate and divergent events, conflict quarantine and stale previews',t=>{
  const {a,b,mirror} = fixture(t)
  a.note('same')
  b.note('same')
  a.note('decision','Use left layout')
  b.note('decision','Use right layout')
  const stale = a.call('preview')
  a.note('new')
  assert.throws(()=>a.transfer(stale),/changed/)
  a.transfer()
  b.transfer()
  const waiting = b.call('preview')
  mirror()
  assert.throws(()=>b.transfer(waiting),/changed/)
  mirror(b,a)
  const plan = b.call('preview')
  assert.equal(plan.conflicts,1)
  assert.equal(plan.items.filter(i=>i.action==='conflict').length,2)
  assert.ok(!plan.items.some(i=>i.entry.eventId==='same'))
  assert.throws(()=>b.transfer(plan),/conflict/)
  assert.equal(b.call('query').total,0)
  b.transfer(plan,{ids:plan.items.filter(i=>i.action==='pull').map(i=>i.id)})
  assert.equal(b.call('query').total,1)
  assert.equal(a.call('preview').conflicts,1)
  b.note('new','Contradict received entry')
  assert.equal(b.call('query').total,0)
  assert.equal(b.call('query',{folder:b.folder}).conflicts,2)
  a.note('blocked','Output=/tmp/sample')
  b.note('blocked','Local change')
  const available = b.call('preview')
  b.transfer(available,{ids:available.items.filter(i=>i.action==='push').map(i=>i.id)})
  mirror(b,a)
  assert.equal(a.call('preview').items.find(i=>i.entry.eventId==='blocked').action,'conflict')
})

test('exchange rejects unsafe paths, invalid records, inactive projects and stale remote state',t=>{
  const {a,b,mirror,mkdir} = fixture(t)
  a.note('a')
  const p = a.call('preview')
  for (const folder of [a.root,mkdir('workspace 甲','public'),a.env.TURING_KEEPER_HOME,'relative']) {
    assert.throws(()=>a.call('preview',{folder}))
  }
  mkdir('public','.git')
  assert.throws(()=>a.call('preview',{folder:mkdir('public','subdir')}),/Git/)
  assert.throws(()=>a.call('query',{projectId:'other'}))
  a.local('pause')
  assert.throws(()=>a.call('query'))
  assert.throws(()=>a.transfer(p))
  a.local('resume')
  assert.throws(()=>a.transfer(p),/changed/)
  a.transfer()
  mirror()
  const plan = b.call('preview')
  const file = path.join(b.box,fs.readdirSync(b.box)[0])
  const raw = fs.readFileSync(file,'utf8')
  fs.writeFileSync(file,raw.replace('Tested','tampered'))
  assert.throws(()=>b.transfer(plan))
  assert.equal(b.call('query').total,0)
  fs.unlinkSync(file)
  fs.symlinkSync(a.folder,file,process.platform==='win32'?'junction':'dir')
  assert.throws(()=>b.call('preview'),/linked/)
  const other = mkdir('symlink')
  fs.symlinkSync(a.folder,path.join(other,'linked'),process.platform==='win32'?'junction':'dir')
  assert.throws(()=>a.call('preview',{folder:path.join(other,'linked')}),/link/)
  const bad = JSON.parse(raw)
  bad.entry.evidence=['../escape']
  const encoded = JSON.stringify(bad)
  fs.writeFileSync(path.join(a.box,hash(encoded)+'.json'),encoded)
  assert.throws(()=>a.call('preview'),/Invalid/)
})

test('partial interruption only requires a fresh review of remaining items',t=>{
  const {a} = fixture(t)
  a.note('first')
  a.note('second')
  const original = fs.renameSync
  let n=0
  const mock = t.mock.method(fs,'renameSync',(...args)=>{
    if (++n===2) throw Error('interrupted')
    return original(...args)
  })
  assert.throws(()=>a.transfer(),/interrupted/)
  mock.mock.restore()
  const remaining = a.call('preview')
  assert.equal(remaining.total,1)
  assert.equal(remaining.items[0].entry.eventId,'second')
  a.transfer(remaining)
  assert.equal(a.call('preview').total,0)
})

test('only opted-in approved project asset metadata, sensitive exclusions, isolated CLI and MCP',t=>{
  const {a,b,mirror,mkdir,projectId} = fixture(t)
  const dir = mkdir('workspace 甲','.agents','skills','brush')
  fs.writeFileSync(path.join(dir,'SKILL.md'),'version: 1.0\nPRIVATE_SOURCE')
  const tools = mkdir('workspace 甲','.codex','tools')
  fs.writeFileSync(path.join(tools,'tools.manifest.json'),JSON.stringify({tools:[{id:'node',command:'PRIVATE'}]}))
  a.note('sensitive','Output =/local/secret')
  a.note('path','路径为/home/user')
  const options = {includeAssets:true}
  assert.equal(a.call('preview',options).total,0)
  const idx = a.exec('preview')
  a.exec('apply',{previewId:idx.previewId,confirm:true})
  assert.equal(a.call('preview').total,0)
  const p = a.call('preview',options)
  assert.equal(p.skipped,2)
  assert.equal(p.total,1)
  assert.equal(p.items[0].entry.id,'brush')
  assert.doesNotMatch(JSON.stringify(p),/PRIVATE|workspace|local\/secret|node/)
  assert.throws(()=>a.transfer(p))
  a.transfer(p,options)
  mirror()
  const empty = b.exec('preview')
  // Receiver needs no local asset definition.
  assert.equal(empty.target.skill,undefined)
  const cli = fileURLToPath(new URL('../plugins/turing-sync/sync.mjs',import.meta.url))
  const exec = (action,input)=>spawnSync(process.execPath,[cli,action],{
    input:JSON.stringify(input)+'\n',encoding:'utf8',cwd:b.root,env:{...process.env,...b.env}
  })
  const args = {root:b.root,projectId,folder:b.folder}
  const resp = exec('mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'sync_exchange_preview',arguments:args}})
  assert.equal(JSON.parse(JSON.parse(resp.stdout).result.content[0].text).total,0)
  const pull = b.call('preview',options)
  assert.equal(pull.items[0].action,'pull')
  b.transfer(pull,options)
  const lookup = exec('exchange_query',{root:b.root,projectId})
  assert.equal(JSON.parse(lookup.stdout).items[0].entry.kind,'skill')
})

test('shared knowledge opt-in, project-bound remote predecessor and private replacement',t=>{
  const {a,b,mirror}=fixture(t)
  const scope={includeKnowledge:true}
  const draft={knowledgeRequested:true,version:1,knowledgeId:'guide',section:'知识库',scenario:'教学与研究',assetType:'来源与参考',
    title:'公开示例',summary:'来源参考',source:'https://example.org/guide'}
  const save=(m,record)=>{
    const p=m.local('knowledge_preview',record)
    return m.local('knowledge_apply',{...record,previewId:p.previewId,expiresAt:p.expiresAt,confirm:true})
  }
  save(a,{...draft,knowledgeId:'secret',title:'PRIVATE_TITLE'})
  const one=save(a,{...draft,level:'reviewed',visibility:'shared'})
  assert.equal(a.call('preview').total,0)
  const plan=a.call('preview',scope)
  assert.equal(plan.total,1)
  assert.doesNotMatch(JSON.stringify(plan),/PRIVATE_TITLE/)
  assert.throws(()=>a.transfer(plan))
  a.transfer(plan,scope)
  mirror()
  assert.equal(b.call('preview').total,0)
  b.transfer(b.call('preview',scope),scope)
  const incoming=b.call('query').items[0]
  assert.equal(incoming.id,one.contentId)
  assert.equal(b.local('knowledge_query').total,0)
  const next={...draft,baseEntry:incoming.entry,supersedes:incoming.id,version:2,level:'reviewed',visibility:'shared'}
  assert.throws(()=>save(b,{...next,supersedes:'f'.repeat(64)}))
  const two=save(b,next)
  b.transfer(b.call('preview',scope),scope)
  mirror(b,a)
  a.transfer(a.call('preview',scope),scope)
  assert.equal(a.call('query').items[0].id,two.contentId)
  save(a,{...draft,version:3,supersedes:two.contentId,baseEntry:two.record})
  assert.equal(a.call('query').total,0)
  assert.equal(a.call('query',{history:true}).total,1)
  assert.equal(a.call('preview',scope).total,0)
})
