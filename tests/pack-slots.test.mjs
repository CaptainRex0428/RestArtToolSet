import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {featurePackages,skillIds} from '../plugins/turing-sync/project-policy.mjs'
import {describeFeatures} from '../plugins/turing-sync/pack-state.mjs'
import {checkedIndex,buildIndex} from '../plugins/turing-sync/skill-index.mjs'
import {fingerprint} from '../plugins/turing-sync/installed.mjs'

const source=fileURLToPath(new URL('../',import.meta.url))
const pluginId='turing-design',skillId='turing-writing',projectId='private-fixture'
const script='promote-pack-slot.mjs'
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const save=(file,doc)=>fs.writeFileSync(file,JSON.stringify(doc))
const approve=(input,{previewId,expiresAt})=>({...input,previewId,expiresAt,confirm:true})
const method='Compare the heading with the draft. Keep the clearest verb.'

test('nine business packages expose only filled slots and keep Sales separate',()=>{
  const packages=featurePackages
  const ids=[]
  assert.equal(packages.length,9)
  for(const id of packages){
    const dir=join(source,'plugins',id)
    const pack=read(join(dir,'pack.json')),index=checkedIndex(dir)
    assert.deepEqual(pack.slots.map(s=>s.skillId),skillIds(id).filter(k=>k.startsWith('turing-')))
    assert.deepEqual(pack.skills.filter(k=>k.startsWith('turing-')),pack.slots.filter(s=>s.status==='active').map(s=>s.skillId))
    assert.deepEqual(index.skills.map(s=>s.skillId),[...pack.skills].sort())
    ids.push(...pack.slots.map(s=>s.id))
  }
  assert.equal(new Set(ids).size,33)
  assert.deepEqual(skillIds('turing-sales'),['turing-sales'])
  assert.ok(!skillIds('turing-operations').includes('turing-sales'))
})

function fixture(t,pluginId='turing-design',legacyVersion='0.1.0'){
  const base=fs.mkdtempSync(join(os.tmpdir(),'pack-slot-'))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:4}))
  const make=name=>{const p=join(base,name);fs.mkdirSync(p,{recursive:true});return p}
  const home=make('home'),root=make('project'),codex=make('codex'),dev=make('dev')
  const checkout=make('dev/source'),market=make('codex/.tmp/marketplaces/restart-toolset')
  const env={...process.env,HOME:home,USERPROFILE:home,CODEX_HOME:codex,DEV_ROOT:dev,TOOLS_ROOT:make('tools'),
    TURING_TEMP_ROOT:make('temp'),TURING_DISTILL_HOME:make('distill'),TURING_SYNC_HOME:make('sync'),
    TURING_KEEPER_HOME:make('keeper'),GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0',
    HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'}
  const copy=(src,dest)=>fs.cpSync(src,dest,{recursive:true})
  const packages=['turing-sync','turing-distill',pluginId]
  copy(join(source,script),join(checkout,script))
  copy(join(source,'.agents/plugins'),join(market,'.agents/plugins'))
  for(const id of packages)copy(join(source,'plugins',id),join(checkout,'plugins',id))
  const dir=join(checkout,'plugins',pluginId)
  // Keep the maintenance test repeatable after actual skills start shipping.
  const pack=read(join(dir,'pack.json')),meta=read(join(dir,'.codex-plugin/plugin.json'))
  const req=read(join(dir,'requirements.json'))
  if(pluginId==='turing-development'&&legacyVersion==='0.5.0'||pluginId==='turing-three-d'&&legacyVersion==='0.4.0'){
    const added=pluginId==='turing-three-d'?['turing-animation-rigging','turing-materials-textures']:['turing-web','turing-ai-engineering','turing-automation']
    for(const slot of pack.slots.filter(s=>added.includes(s.skillId))){
      fs.rmSync(join(dir,'skills',slot.skillId),{recursive:true})
      slot.status='pending'
      pack.skills=pack.skills.filter(k=>k!==slot.skillId)
    }
    const solutions=join(dir,'solutions-index.json')
    save(solutions,{...read(solutions),version:legacyVersion})
  }else if(pluginId==='turing-design'&&legacyVersion==='0.4.0'||pluginId==='turing-media'||pluginId==='turing-education'||pluginId==='turing-operations'&&legacyVersion!=='0.1.1'){
    for(const slot of pack.slots){
      if(slot.status!=='active'||pluginId!=='turing-design'&&legacyVersion!=='0.2.0'&&slot.skillId===pluginId)continue
      fs.rmSync(join(dir,'skills',slot.skillId),{recursive:true})
      slot.status='pending'
      pack.skills=pack.skills.filter(k=>k!==slot.skillId)
    }
    const added=legacyVersion==='0.4.0'?[]:['governance-method-conflict-review','audio-method-game-loops','education-method-learning-diagnosis','exam-method-question-boundaries']
    for(const name of pack.skills.filter(k=>added.includes(k)))fs.rmSync(join(dir,'skills',name),{recursive:true})
    pack.skills=pack.skills.filter(k=>!added.includes(k))
    for(const slot of pack.slots)if(slot.methods){
      slot.methods=slot.methods.filter(k=>!added.includes(k))
      if(!slot.methods.length)delete slot.methods
    }
  }else{
    if(meta.skills)fs.rmSync(join(dir,'skills'),{recursive:true})
    delete meta.skills
    pack.slots.forEach(s=>{s.status='pending';delete s.methods})
    pack.skills=[]
  }
  if(pluginId!=='turing-three-d')pack.tools=[]
  pack.version=meta.version=req.version=legacyVersion
  save(join(dir,'pack.json'),pack)
  save(join(dir,'.codex-plugin/plugin.json'),meta)
  save(join(dir,'requirements.json'),req)
  save(join(dir,'skill-index.json'),pack.skills.length?buildIndex(dir):{schema:1,pluginId,version:meta.version,skills:[]})
  function install(id){
    const src=join(checkout,'plugins',id),marketPkg=join(market,'plugins',id)
    const {version}=read(join(src,'.codex-plugin/plugin.json'))
    copy(src,marketPkg)
    copy(src,join(codex,'plugins/cache/restart-toolset',id,version))
  }
  packages.forEach(install)
  const cfg='[marketplaces.restart-toolset]\nsource_type = "git"\nsource = "CaptainRex0428/RestArtToolSet"\n'+
    packages.map(id=>'[plugins."'+id+'@restart-toolset"]\nenabled = true\n').join('')
  fs.writeFileSync(join(codex,'config.toml'),cfg)
  function invoke(args,input){
    const out=spawnSync(process.execPath,args,{input:JSON.stringify(input),cwd:home,env,encoding:'utf8',timeout:30000,windowsHide:true})
    assert.equal(out.error,undefined)
    assert.ok([0,1].includes(out.status),out.stderr)
    return JSON.parse(out.status?out.stderr:out.stdout)
  }
  const sync=(op,input)=>invoke([join(checkout,'plugins/turing-sync/sync.mjs'),op],input)
  const distill=(op,input)=>invoke([join(checkout,'plugins/turing-distill/distill.mjs'),op],input)
  const promote=input=>invoke([join(checkout,script)],input)
  function configure(change){
    const preview=sync('private_preview',change)
    assert.ok(preview.previewId,JSON.stringify(preview))
    const result=sync('private_apply',{...change,previewId:preview.previewId,confirm:true})
    assert.ok(!result.error,JSON.stringify(result))
  }
  const grant=(grants=['sync','distill','contribution','packs'])=>configure({action:'authorize',projectId,grants})
  configure({action:'link',projectId,sidebarId:'sidebar',name:'Fixture',roots:[root],packages,items:[]})
  grant()
  const scope={projectId,root},request={...scope,pluginId}
  const resolve=()=>sync('pack_resolve',request)
  const find=()=>sync('skill_find',{...request,query:'headline'})
  fs.writeFileSync(join(root,'note.md'),'Internal notes [source](guide.md)')
  fs.writeFileSync(join(root,'guide.md'),'Evidence [detail](detail.md)')
  fs.writeFileSync(join(root,'detail.md'),'Private original')
  fs.writeFileSync(join(root,'unrelated.md'),'Never included')
  function prepare(id='sample-rule',body=method,destination='generic'){
    const input={...scope,action:'candidate',id,paths:['note.md'],candidate:{kind:'skill',description:'Review a headline',body}}
    const created=distill('apply',approve(input,distill('preview',input)))
    assert.equal(created.status,'applied',JSON.stringify(created))
    const {version,sha256}=distill('search',{...scope,query:id}).items[0]
    const change={projectId,destination,review:{scope:'Only sample titles',tests:['Checked sample'],candidate:{id,version,sha256,rootIndex:0}}}
    const saved=sync('contribution_apply',approve(change,sync('contribution_preview',change)))
    assert.equal(saved.status,'saved',JSON.stringify(saved))
    return {action:'preview',projectId,pluginId,skillId,proposalId:saved.proposalId}
  }
  return {prepare,promote,root,dir,resolve,find,grant,install:()=>install(pluginId),env}
}

test('reviewed Distill proposal becomes a linked skill in source only, then needs fresh authorization',t=>{
  const {prepare,promote,dir,resolve,find,grant,install,root}=fixture(t)
  assert.equal(resolve().status,'pending')
  const input=prepare()
  const before=fingerprint(dir)
  const preview=promote(input)
  assert.equal(preview.status,'review',JSON.stringify(preview))
  assert.equal(preview.verification,'user-supplied')
  assert.equal(fingerprint(dir),before)
  assert.deepEqual(preview.files.map(f=>f.path),['SKILL.md','references/method.md'])
  assert.equal(preview.files[1].content,method+'\n')
  const apply=approve({...input,action:'apply'},preview)
  fs.writeFileSync(join(root,'unrelated.md'),'Edited after preview')
  const result=promote(apply)
  assert.equal(result.status,'applied',JSON.stringify(result))
  assert.equal(result.version,'0.1.1')
  const index=checkedIndex(dir)
  assert.equal(index.skills[0].fingerprint,result.fingerprint)
  assert.equal(index.skills[0].files[0].links[0].path,'references/method.md')
  for(const file of fs.readdirSync(dir,{recursive:true})){
    const p=join(dir,file)
    if(fs.statSync(p).isFile())assert.doesNotMatch(fs.readFileSync(p,'utf8'),/Private original|Internal notes|sample-rule|private-fixture|Checked sample/)
  }
  assert.equal(promote(apply).error,'SLOT_OCCUPIED')
  assert.equal(resolve().status,'pending')
  install()
  assert.equal(resolve().status,'approval_required')
  assert.deepEqual(find().items,[])
  grant()
  assert.deepEqual(resolve().items,[skillId])
  assert.equal(find().items[0].path,'skills/'+skillId+'/references/method.md')
  const next={...prepare('another-rule','Review the contrast.'),skillId:'turing-design'}
  const methodFile=join(dir,'skills',skillId,'references/method.md')
  const original=fs.readFileSync(methodFile)
  fs.appendFileSync(methodFile,'[broken](missing.md)')
  assert.ok(promote(next).error)
  fs.writeFileSync(methodFile,original)
  const ticket=promote(next)
  const updated=promote(approve({...next,action:'apply'},ticket))
  assert.equal(updated.version,'0.1.2',JSON.stringify(updated))
  assert.deepEqual(read(join(dir,'pack.json')).skills,['turing-design',skillId])
  assert.equal(checkedIndex(dir).skills.find(s=>s.skillId===skillId).fingerprint,result.fingerprint)
  install()
  assert.deepEqual(resolve().items,[skillId])
  assert.deepEqual(resolve().needsApproval,['turing-design'])
})

test('foreign paths, private proposals, tampering, stale versions, evidence and revoked permissions fail closed',t=>{
  const {prepare,promote,dir,grant,root,env}=fixture(t)
  assert.equal(promote(prepare('private-rule',method,'project')).error,'REVIEW_REQUIRED')
  const input=prepare(),before=fingerprint(dir)
  const preview=promote(input)
  assert.equal(preview.status,'review',JSON.stringify(preview))
  const apply=approve({...input,action:'apply'},preview)
  for(const delta of [{pluginId:'../turing-sales'},{skillId:'../turing-writing'},{skillId:'turing-sales'},
    {root},{projectId:'other'},{expiresAt:0},{confirm:false},{skillId:'turing-design'}]){
    assert.ok(promote({...apply,...delta}).error,JSON.stringify(delta))
  }
  const busy=join(dir,'..','.promote-'+pluginId)
  fs.mkdirSync(busy)
  assert.equal(promote(apply).error,'EEXIST')
  fs.rmdirSync(busy)
  const alias=join(dir,'alias.md')
  fs.linkSync(join(root,'unrelated.md'),alias)
  assert.ok(promote(input).error)
  fs.unlinkSync(alias)
  const home=join(env.TURING_SYNC_HOME,'private')
  const proposalFile=join(home,fs.readdirSync(home).find(f=>/^work-.*\.json$/.test(f)))
  const raw=fs.readFileSync(proposalFile,'utf8'),tampered=JSON.parse(raw)
  tampered.proposals.at(-1).review.files[0].content+='tampered'
  save(proposalFile,tampered)
  assert.ok(promote(input).error)
  fs.writeFileSync(proposalFile,raw)
  const versionFile=join(dir,'requirements.json'),original=fs.readFileSync(versionFile,'utf8')
  save(versionFile,{...JSON.parse(original),version:'0.1.3'})
  assert.ok(promote(apply).error)
  fs.writeFileSync(versionFile,original)
  const metadata=['pack.json','.codex-plugin/plugin.json','skill-index.json','requirements.json']
    .map(name=>[join(dir,name),fs.readFileSync(join(dir,name),'utf8')])
  for(const [path,data] of metadata)save(path,{...JSON.parse(data),version:'0.1.2'})
  assert.equal(promote(apply).error,'STALE_PREVIEW')
  for(const [path,data] of metadata)fs.writeFileSync(path,data)
  const detail=join(root,'detail.md')
  fs.appendFileSync(detail,' changed')
  assert.ok(promote(apply).error)
  fs.writeFileSync(detail,'Private original')
  const readme=join(dir,'README.md'),backup=fs.readFileSync(readme)
  fs.appendFileSync(readme,' changed')
  assert.equal(promote(apply).error,'STALE_PREVIEW')
  fs.writeFileSync(readme,backup)
  grant(['sync','packs'])
  assert.ok(promote(apply).error)
  grant()
  assert.equal(promote(apply).error,'STALE_PREVIEW')
  assert.equal(fingerprint(dir),before)
})

test('Development 0.1.1 remains readable without inventing a released engine skill',t=>{
  const dir=fs.mkdtempSync(join(os.tmpdir(),'legacy-development-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const id='turing-development',version='0.1.1'
  const doc=read(join(source,'plugins',id,'pack.json'))
  doc.version=version
  doc.slots=doc.slots.filter(s=>s.id!=='engine-development')
  for(const slot of doc.slots){delete slot.methods;slot.status='pending'}
  doc.skills=[]
  fs.mkdirSync(join(dir,'.codex-plugin'))
  save(join(dir,'.codex-plugin/plugin.json'),{name:id,version})
  save(join(dir,'pack.json'),doc)
  save(join(dir,'skill-index.json'),{schema:1,pluginId:id,version,skills:[]})
  const result=describeFeatures(dir,id,version)
  assert.equal(result.status,'pending')
  assert.deepEqual(result.active,[])
  assert.ok(result.pending.includes('turing-engine-development'))
  save(join(dir,'pack.json'),{...doc,version:'0.2.0'})
  assert.throws(()=>describeFeatures(dir,id,'0.2.0',true),/PACK_INVALID/)
})

test('standalone methods can precede the standard entry and each needs fresh project approval',t=>{
  const {prepare,promote,dir,resolve,grant,install}=fixture(t)
  const first='writing-method-headline',other='writing-method-tone'
  for(const id of [first,skillId,other]){
    const input={...prepare(id,'Review '+id+'.'),skillId:id}
    const preview=promote(input)
    assert.equal(preview.status,'review',JSON.stringify(preview))
    const apply=approve({...input,action:'apply'},preview)
    assert.equal(promote(apply).status,'applied')
    assert.equal(promote(apply).error,'SLOT_OCCUPIED')
    install()
    const result=resolve()
    assert.deepEqual(result.needsApproval,[id])
    assert.ok(!result.items.includes(id))
    if(id===first)assert.ok(result.pending.includes(skillId))
    if(id===other)assert.deepEqual(result.items,[skillId,first])
    grant()
    assert.ok(resolve().items.includes(id))
  }
  const pack=read(join(dir,'pack.json'))
  const slot=pack.slots.find(s=>s.skillId===skillId)
  assert.equal(slot.status,'active')
  assert.deepEqual(slot.methods,[first,other])
  assert.deepEqual(resolve().items,[skillId,first,other])
})

test('Operations 0.1.1 grants do not activate the new method on upgrade',t=>{
  const id='turing-operations'
  const {dir,grant,install,resolve}=fixture(t,id,'0.1.1')
  assert.equal(resolve().status,'pending')
  fs.cpSync(join(source,'plugins',id),dir,{recursive:true})
  install()
  assert.equal(resolve().status,'approval_required')
  grant()
  assert.deepEqual(resolve().items,["turing-operations","turing-project","turing-governance","governance-method-conflict-review","governance-method-release-audit","operations-method-exceptions","project-method-handoff"])
  assert.deepEqual(resolve().pending,[])
})

for(const [id,version,count] of [['turing-media','0.2.0',5],['turing-media','0.3.0',6],['turing-sales','0.1.1',0],['turing-career','0.1.1',0],['turing-education','0.2.0',1],
  ['turing-education','0.3.0',2],['turing-operations','0.3.0',4],['turing-education','0.4.0',4],['turing-operations','0.4.0',5],['turing-design','0.4.0',6],['turing-development','0.5.0',5],['turing-three-d','0.4.0',23]]){
  test(id+' requires fresh approval after upgrade from '+version,t=>{
    const {dir,grant,install,resolve}=fixture(t,id,version)
    const previous=read(join(dir,'pack.json')).skills
    assert.equal(previous.length,count)
    assert.deepEqual(resolve().items,previous)
    fs.cpSync(join(source,'plugins',id),dir,{recursive:true})
    install()
    const next=resolve(),current=read(join(dir,'pack.json')).skills
    assert.deepEqual(next.items,previous)
    assert.deepEqual(next.needsApproval,current.filter(k=>!previous.includes(k)))
    if(id==='turing-development')assert.deepEqual(next.needsApproval,['turing-web','turing-ai-engineering','turing-automation'])
    else if(id==='turing-design')assert.deepEqual(next.needsApproval,['turing-design','turing-writing','turing-image','turing-presentation'])
    else if(id==='turing-three-d')assert.deepEqual(next.needsApproval,['turing-animation-rigging','turing-materials-textures'])
    else if(version==='0.4.0')assert.deepEqual(next.needsApproval,id==='turing-education'?['turing-exam','turing-research']:['turing-project','turing-governance'])
    grant()
    assert.deepEqual(resolve().items,current)
  })
}
