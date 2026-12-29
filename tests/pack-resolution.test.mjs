import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import {buildIndex,checkedIndex,matchRefs} from '../plugins/turing-sync/skill-index.mjs'
import {run} from '../plugins/turing-sync/sync.mjs'
import {hash,canonical} from '../plugins/turing-sync/scan.mjs'
import {inventory} from '../plugins/turing-sync/installed.mjs'
import {installAccess,packAccess,featureIds,packageName,packSelection} from '../plugins/turing-sync/project-policy.mjs'

const pluginId='turing-three-d',skillId='three-d-model-review',projectId='studio'
const legacySkills=['turing-three-d','turing-garment','turing-unreal','turing-game-dev','three-d-blender-bridge','three-d-model-review','three-d-material-review','three-d-export-check']
const write=(dir,file,body)=>{
  const dest=path.join(dir,file)
  fs.mkdirSync(path.dirname(dest),{recursive:true})
  fs.writeFileSync(dest,typeof body==='string'?body:JSON.stringify(body))
  return dest
}
const save=async data=>{
  const result=await run('private_preview',data)
  return run('private_apply',{...data,previewId:result.previewId,confirm:true})
}
const authorize=(...grants)=>save({action:'authorize',projectId,grants})
const assign=(packages,items=[])=>save({action:'assign',projectId,packages,items})
async function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'authorized-pack-'))
  const keys=['HOME','USERPROFILE','CODEX_HOME','TURING_KEEPER_HOME','TURING_SYNC_HOME','DEV_ROOT','TOOLS_ROOT']
  const before=new Map(keys.map(k=>[k,process.env[k]]))
  for(const key of keys){
    process.env[key]=path.join(dir,key)
    fs.mkdirSync(process.env[key])
  }
  t.after(()=>{
    for(const [key,value] of before)if(value===undefined)delete process.env[key];else process.env[key]=value
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
  })
  const mkdir=name=>{fs.mkdirSync(path.join(dir,name));return canonical(path.join(dir,name))}
  const root=mkdir('project'),second=mkdir('another')
  const codex=process.env.CODEX_HOME,market=path.join(codex,'.tmp/marketplaces/restart-toolset')
  const policy={installation:'AVAILABLE',authentication:'ON_INSTALL'}
  const plugin={name:pluginId,source:{source:'local',path:'./plugins/'+pluginId},policy}
  write(codex,'config.toml','[marketplaces.restart-toolset]\nsource_type = "git"\nsource = "https://github.com/CaptainRex0428/RestArtToolSet.git"\nref = "main"\n[plugins."'+pluginId+'@restart-toolset"]\nenabled = true\n')
  write(market,'.agents/plugins/marketplace.json',{name:'restart-toolset',plugins:[plugin]})
  function version(version,body){
    const source=path.join(market,'plugins',pluginId)
    write(source,'.codex-plugin/plugin.json',{name:pluginId,version})
    write(source,'requirements.json',{schema:1,plugin:pluginId,version})
    write(source,'pack.json',{schema:1,id:pluginId,version,skills:legacySkills,extends:[],tools:[]})
    for(const id of legacySkills)write(source,'skills/'+id+'/SKILL.md',id===skillId?body:id)
    const cache=path.join(codex,'plugins/cache/restart-toolset',pluginId,version)
    fs.cpSync(source,cache,{recursive:true})
    return cache
  }
  const cache=version('0.1.0','first')
  await save({action:'link',projectId,sidebarId:'s',name:'Example',roots:[root],packages:['turing-sync','turing-three-d']})
  const resolve=()=>run('pack_resolve',{projectId,root,pluginId})
  return {root,second,version,resolve,cache,source:path.join(market,'plugins',pluginId)}
}
test('a local installation does not grant package access, grants do not follow defaults or shared roots',async t=>{
  const {root,second,resolve}=await fixture(t)
  await authorize('install')
  assert.equal(installAccess(root,projectId,pluginId).projectId,projectId)
  assert.throws(resolve,/NOT_AUTHORIZED/)
  await authorize('packs','sync')
  assert.throws(()=>installAccess(root,projectId,pluginId),/NOT_AUTHORIZED/)
  assert.equal(resolve().items.length,7)
  assert.throws(()=>packAccess(second,projectId,pluginId),/NOT_AUTHORIZED/)
  assert.throws(()=>packAccess(root,projectId,'turing-web'),/NOT_AUTHORIZED|NOT_ASSIGNED/)
  await save({action:'link',projectId:'other',sidebarId:'other',name:'Other',roots:[root],packages:[pluginId]})
  assert.throws(()=>packAccess(root,'other',pluginId),/NOT_AUTHORIZED/)
  await assign(['turing-sync',pluginId],['exclude:'+skillId])
  assert.throws(resolve,/NOT_AUTHORIZED/)
  await authorize('packs','sync')
  assert.deepEqual(resolve().excluded,[skillId])
  assert.equal(resolve().items.includes(skillId),false)
  await assign(['turing-sync'],['skill:'+skillId])
  await authorize('packs','sync')
  assert.deepEqual(resolve().items,[skillId])
  await assign(['turing-sync'],[])
  await assert.rejects(authorize('packs','sync'),/NOT_ASSIGNED/)
  assert.throws(resolve,/NOT_AUTHORIZED/)
})
function adaptation(root,rules,fingerprint=hash('first')){
  const overlay='.restart/distill/overlays/model.json'
  const entry='.agents/skills/local-model/SKILL.md'
  write(root,entry,'local')
  const raw=JSON.stringify({schema:1,...rules})
  const file=write(root,overlay,raw)
  const capability={id:'model',kind:'skill',source:'pack',pluginId,skillId,version:'0.1.0',
    master:'skills/'+skillId+'/SKILL.md',fingerprint,overlay,overlaySha256:hash(raw),
    entries:[{path:entry,sha256:hash('local')}],dependencies:[],provenance:[]}
  write(root,'.restart/distill/index.json',{schema:1,projectId,revision:1,capabilities:[capability]})
  return file
}
test('organization defaults, locked rules, stale local edits and upstream changes remain distinct',async t=>{
  const {root,resolve,version,cache}=await fixture(t)
  await authorize('packs','sync')
  const rules={organization:[{id:'units',text:'meters',overridable:true},{id:'inspect',text:'required'}],
    project:[{id:'units',text:'mm',replaces:hash('meters')},{id:'sample',text:'draft'}]}
  const file=adaptation(root,rules)
  const result=resolve()
  assert.equal(result.status,'ready')
  assert.deepEqual(result.overlays[0].rules.map(v=>v.layer+':'+v.text),['project:mm','organization:required','project:draft'])
  fs.appendFileSync(file,' ')
  assert.equal(resolve().conflicts[0].reason,'PACK_STALE')
  adaptation(root,{...rules,project:[{id:'inspect',text:'optional',replaces:hash('required')}]})
  assert.equal(resolve().conflicts[0].reason,'PACK_CONFLICT')
  assert.deepEqual(resolve().overlays,[])
  adaptation(root,rules)
  const original=fs.readFileSync(file)
  version('0.1.1','first')
  assert.equal(resolve().status,'ready')
  version('0.1.2','changed')
  assert.equal(resolve().conflicts[0].reason,'PACK_VERSION_MISMATCH')
  assert.ok(fs.readFileSync(file).equals(original))
  assert.equal(fs.readFileSync(path.join(cache,'skills',skillId,'SKILL.md'),'utf8'),'first')
  await assign(['turing-sync',pluginId],['version:'+pluginId+'@0.1.0'])
  await authorize('packs','sync')
  assert.throws(resolve,/VERSION_MISMATCH/)
})
test('reverse contributions preserve provenance and reject stale reviews, exposing no source payload',async t=>{
  const {root}=await fixture(t)
  await authorize('packs','sync','contribution')
  const file=adaptation(root,{organization:[],project:[{id:'sample',text:'PRIVATE_DATA'}]})
  write(root,'plugins/package/.codex-plugin/plugin.json',{name:'package'})
  write(root,'plugins/package/skills/one/SKILL.md','PRIVATE_DATA')
  const request={projectId,destination:'generic'}
  const preview=()=>run('contribution_preview',request)
  const initial=await preview()
  assert.equal(initial.items.length,3)
  assert.equal(initial.items.find(x=>x.kind==='overlay').origin.skillId,skillId)
  assert.equal(initial.items.find(x=>x.path.startsWith('.agents')).origin.entrySha256,hash('local'))
  assert.doesNotMatch(JSON.stringify(initial),/PRIVATE_DATA/)
  const apply=({previewId,expiresAt})=>run('contribution_apply',{...request,previewId,expiresAt,confirm:true})
  fs.appendFileSync(file,' ')
  await assert.rejects(apply(initial),/STALE/)
  const changed=await preview()
  assert.equal(changed.items.find(x=>x.kind==='overlay').locallyModified,true)
  await apply(changed)
  assert.equal((await preview()).status,'unchanged')
  fs.appendFileSync(file,' ')
  const next=await preview()
  assert.equal(next.items.length,1)
  assert.equal(next.items[0].change,'modified')
  await authorize('sync')
  await assert.rejects(apply(next),/NOT_AUTHORIZED/)
})

test('all 33 directions map to nine packages, grants never expand to a sibling',()=>{
  assert.equal(featureIds.length,33)
  assert.equal(new Set(featureIds.map(packageName)).size,9)
  for(const slug of featureIds){
    const pack=packageName(slug)
    const one=packSelection({packages:[slug],items:[]},pack)
    const skill=slug==='gameplay'?'turing-game-dev':'turing-'+slug
    assert.deepEqual(one.items,[skill])
    const whole=packSelection({packages:[pack],items:['exclude:'+skill]},pack)
    assert.ok(!whole.items.includes(skill))
  }
  assert.deepEqual(packSelection({packages:['writing','image'],items:[]},'turing-design').items,['turing-writing','turing-image'])
  assert.notEqual(packageName('sales'),packageName('operations'))
})
test('nested topic lookup returns only granted references, hashes nested edits and rejects unsafe or missing links',async t=>{
  const {root,source,cache}=await fixture(t)
  const material='three-d-material-review',dir='skills/'+material+'/'
  for(const id of legacySkills){
    const body='---\nname: '+id+'\ndescription: '+(id===material?'材质检查':'无关方向')+'\n---\n'
    write(source,'skills/'+id+'/SKILL.md',body+(id===material?'[检查步骤](references/inspect.md)':'No links.'))
  }
  const ref='references/layers.md'
  write(source,dir+'references/inspect.md','[材质分层](layers.md)')
  const dest=write(source,dir+ref,'INTERNAL DEMO BODY')
  const sample=buildIndex(source)
  write(source,'skill-index.json',sample)
  fs.cpSync(source,cache,{recursive:true})
  await authorize('sync','packs')
  const query=()=>run('skill_find',{projectId,root,query:'3D 材质分层'})
  const found=query()
  assert.equal(found.items.length,1)
  assert.equal(found.items[0].path,dir+ref)
  assert.equal(found.items[0].label,'材质分层')
  assert.equal(found.items[0].sha256,hash('INTERNAL DEMO BODY'))
  assert.doesNotMatch(JSON.stringify(found),/INTERNAL|SKILL BODY/)
  assert.equal(matchRefs(sample,'3D 材质分层',()=>false).length,0)
  await assign(['turing-sync','garment'])
  await authorize('sync','packs')
  assert.deepEqual(query().items,[])
  await authorize('packs')
  assert.throws(query,/NOT_AUTHORIZED/)
  fs.writeFileSync(dest,'updated')
  const second=buildIndex(source)
  assert.notEqual(second.skills.find(s=>s.skillId===material).fingerprint,found.items[0].fingerprint)
  assert.throws(()=>checkedIndex(source),/SKILL_INDEX_INVALID/)
  for(const bad of ['../../.codex/config.toml','missing.md','file:///outside','/root','x%2Fy']){
    fs.writeFileSync(dest,'[bad]('+bad+')')
    assert.throws(()=>buildIndex(source))
  }
  fs.rmSync(dest)
  fs.linkSync(write(root,'external.md','not a package reference'),dest)
  assert.throws(()=>buildIndex(source),/SKILL_INDEX_INVALID/)
})

test('account-level Manager settings never create a new project assignment',async t=>{
  await fixture(t)
  await assert.rejects(assign(['turing-manager']),/INVALID_INPUT/)
  await assert.rejects(assign([],['plugin:turing-manager']),/INVALID_INPUT/)
  await save({action:'settings',preferences:{packages:['turing-manager']}})
})

test('an unchanged entry cannot conceal dependency drift in a reviewed pack',async t=>{
  const {root,resolve,source,cache}=await fixture(t)
  await authorize('sync','packs','contribution')
  adaptation(root,{organization:[],project:[]})
  const index=path.join(root,'.restart/distill/index.json')
  const doc=JSON.parse(fs.readFileSync(index,'utf8'))
  const current=()=>inventory().rows.find(row=>row.id===pluginId).hash
  doc.capabilities[0].packageFingerprint=current()
  fs.writeFileSync(index,JSON.stringify(doc))
  assert.equal(resolve().status,'ready')
  const options={projectId,destination:'generic'}
  const first=await run('contribution_preview',options)
  for(const dir of [source,cache])write(dir,'skills/'+skillId+'/references/stage.md','changed')
  assert.equal(resolve().conflicts[0].reason,'PACK_VERSION_MISMATCH')
  doc.capabilities[0].packageFingerprint=current()
  fs.writeFileSync(index,JSON.stringify(doc))
  await assert.rejects(run('contribution_apply',{...options,previewId:first.previewId,expiresAt:first.expiresAt,confirm:true}),/STALE/)
  assert.equal(resolve().status,'ready')
})

test('a selected local review includes an actual diff, evidence and original layer, never by default',async t=>{
  const {root}=await fixture(t)
  await authorize('sync','packs','contribution')
  const file=adaptation(root,{organization:[],project:[{id:'sample',text:'old rule'}]})
  const options={projectId,destination:'generic'}
  const preview=o=>run('contribution_preview',{...options,...o})
  const initial=await preview()
  const ids=[initial.items.find(x=>x.kind==='overlay').id]
  const review={scope:'Model team',tests:['Verified three fixture meshes']}
  await assert.rejects(preview({review}),/INVALID_INPUT/)
  const first=await preview({review,ids})
  assert.equal(first.items[0].origin.version,'0.1.0')
  assert.equal(first.review.files[0].baseline,'new')
  assert.equal(first.review.verification,'user-supplied')
  const approval={...options,review,ids,previewId:first.previewId,expiresAt:first.expiresAt,confirm:true}
  await assert.rejects(run('contribution_apply',{...approval,review:{...review,scope:'changed'}}),/STALE/)
  const saved=await run('contribution_apply',approval)
  assert.doesNotMatch(JSON.stringify(await run('contribution_status',{projectId})),/old rule/)
  assert.deepEqual((await run('contribution_status',{projectId,proposalId:saved.proposalId})).proposal.review,first.review)
  fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('old rule','new rule'))
  const next=await preview({review,ids})
  assert.equal(next.review.files[0].baseline,'reviewed')
  assert.match(next.review.files[0].diff.removed[0],/old rule/)
  assert.match(next.review.files[0].diff.added[0],/new rule/)
  fs.writeFileSync(file,'password: SAMPLE_VALUE')
  await assert.rejects(preview({review,ids}),/PRIVATE_UNSAFE/)
})

test('legacy 3D choices, version pins and exclusions cannot enable Gamer or new 3D slots',async t=>{
  const {root,resolve}=await fixture(t)
  const legacy='turing-game-dev',gamer='turing-gamer'
  for(const [packages,items] of [[['game-dev'],[]],[[],['skill:'+legacy]]]){
    await assign(['turing-sync',...packages],[...items,'version:turing-three-d@0.1.0'])
    await assert.rejects(authorize('sync','packs'),/PACKAGE_NOT_ASSIGNED/)
  }
  await assign(['turing-sync',pluginId,'game-dev'],['skill:'+legacy])
  await authorize('sync','packs')
  assert.deepEqual(resolve().items,legacySkills.filter(id=>id!==legacy))
  assert.throws(()=>packAccess(root,projectId,gamer),/PACKAGE_NOT_ASSIGNED/)
  assert.deepEqual(packSelection({packages:[gamer],items:['exclude:'+legacy]},gamer).items.includes(legacy),false)
  assert.deepEqual(packSelection({packages:[],items:['skill:turing-gameplay']},gamer).items,[legacy])
})
