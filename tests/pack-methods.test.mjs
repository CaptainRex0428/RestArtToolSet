import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {bundleDirections,skillIds,methodDirection,packSelection,skillTarget} from '../plugins/turing-sync/project-policy.mjs'
import {collect,canonical} from '../plugins/turing-sync/scan.mjs'
import {localView} from '../plugins/turing-manager/local.mjs'
import {activateSkill,approvedItems,describeFeatures,featureInventory,approvalSnapshot} from '../plugins/turing-sync/pack-state.mjs'
import {buildIndex,checkedIndex} from '../plugins/turing-sync/skill-index.mjs'
import {fingerprint} from '../plugins/turing-sync/installed.mjs'
import {packageMenu} from '../plugins/turing-manager/market.mjs'

const id='turing-design'
const methods=Array.from({length:100},(_,i)=>'design-method-study-'+i)
test('100 independent methods keep the existing methods and the standard slot separate',async t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'pack-methods-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}))
  fs.cpSync(fileURLToPath(new URL('../plugins/turing-design/',import.meta.url)),dir,{recursive:true})
  const read=name=>JSON.parse(fs.readFileSync(join(dir,name),'utf8'))
  const save=(name,value)=>fs.writeFileSync(join(dir,name),JSON.stringify(value))
  const pack=read('pack.json'),meta=read('.codex-plugin/plugin.json')
  const before=[...pack.skills]
  for(const key of methods){
    activateSkill(pack,meta,key)
    const folder=join(dir,'skills',key)
    fs.mkdirSync(join(folder,'references'),{recursive:true})
    fs.writeFileSync(join(folder,'SKILL.md'),'---\nname: '+key+'\ndescription: Method '+key+'\n---\n\n[Read](references/method.md)\n')
    fs.writeFileSync(join(folder,'references/method.md'),'Test '+key+'\n')
  }
  const slot=pack.slots.find(s=>s.id==='design')
  assert.equal(slot.status,'pending')
  assert.deepEqual(slot.methods,['design-method-spatial-review',...methods])
  assert.deepEqual(pack.skills,[...before.filter(k=>!methodDirection(id,k)),
    ...[...before.filter(k=>methodDirection(id,k)),...methods].sort()])
  assert.throws(()=>activateSkill(pack,meta,methods[5]),/SLOT_OCCUPIED/)
  assert.throws(()=>activateSkill(pack,meta,'web-method-wrong'),/INVALID_SLOT/)
  save('.codex-plugin/plugin.json',meta)
  save('pack.json',pack)
  save(pack.index,buildIndex(dir))
  const features=describeFeatures(dir,id,pack.version)
  assert.deepEqual(checkedIndex(dir).skills.map(s=>s.skillId),[...pack.skills].sort())
  const [menu]=packageMenu({rows:[{id,version:pack.version,status:'ready',features,hash:fingerprint(dir)}]})
  assert.deepEqual(menu.skills,skillIds(id,pack.skills))
  assert.equal(menu.skills.length,new Set(menu.skills).size)
  const home=fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(),'methods-host-')))
  const env={HOME:home,USERPROFILE:home,CODEX_HOME:join(home,'codex'),TURING_SYNC_HOME:join(home,'sync'),
    TURING_KEEPER_HOME:join(home,'keeper'),DEV_ROOT:join(home,'dev'),TOOLS_ROOT:join(home,'tools')}
  const previous={...process.env}
  t.after(()=>{
    for(const key of Object.keys(env))if(key in previous)process.env[key]=previous[key];else delete process.env[key]
    fs.rmSync(home,{recursive:true,force:true,maxRetries:4})
  })
  Object.assign(process.env,env)
  const market=join(env.CODEX_HOME,'.tmp/marketplaces/restart-toolset')
  fs.cpSync(fileURLToPath(new URL('../.agents/plugins/',import.meta.url)),join(market,'.agents/plugins'),{recursive:true})
  fs.cpSync(dir,join(market,'plugins',id),{recursive:true})
  fs.cpSync(dir,join(env.CODEX_HOME,'plugins/cache/restart-toolset',id,pack.version),{recursive:true})
  fs.writeFileSync(join(env.CODEX_HOME,'config.toml'),[
    '[marketplaces.restart-toolset]','source_type="git"','source="CaptainRex0428/RestArtToolSet"',
    '[plugins."turing-design@restart-toolset"]','enabled=true',''].join('\n'))
  const verified=featureInventory().rows
  assert.equal(verified.find(r=>r.id===id).status,'ready')
  const graph=await localView({verified,view:'plugins'})
  assert.equal(graph.truncated,false)
  const direction=graph.nodes.find(n=>n.kind==='direction'&&n.identifier==='design')
  const last=graph.nodes.find(n=>n.kind==='skill'&&n.identifier===methods.at(-1))
  assert.ok(graph.edges.some(edge=>edge.from===direction.id&&edge.to===last.id&&edge.label==='方向技能'))
  assert.ok(graph.edges.some(edge=>edge.from===last.id&&edge.label==='技能参考'))
  const rows=collect(canonical(market),{}).rows.filter(row=>row.kind==='skill')
  assert.equal(rows.length,pack.skills.length)
  assert.ok(rows.some(row=>row.id===methods.at(-1)))
  const project={packages:[id],items:[],approvedSkills:{[id]:before}}
  assert.deepEqual(approvedItems(project,id),before)
  assert.deepEqual(approvalSnapshot(project)[id],pack.skills)
  assert.deepEqual(approvalSnapshot({packages:[],items:['skill:'+methods.at(-1)]})[id],[methods.at(-1)])
  assert.deepEqual(approvalSnapshot({...project,items:['exclude:'+methods.at(-1)]})[id],
    pack.skills.filter(key=>key!==methods.at(-1)))
  for(const invalid of [[...methods,methods[0]],methods.slice(1),['writing-method-title',...methods],null]){
    slot.methods=invalid
    save('pack.json',pack)
    assert.throws(()=>describeFeatures(dir,id,pack.version),/PACK_INVALID/)
  }
  slot.methods=methods
  pack.skills.push(methods[0])
  save('pack.json',pack)
  assert.throws(()=>describeFeatures(dir,id,pack.version),/PACK_INVALID/)
})

test('single selection, prior approval, package renewal and explicit exclusions stay separate',()=>{
  const [first,other]=methods
  const project={packages:[],items:['skill:'+first],approvedSkills:{[id]:[other]}}
  assert.deepEqual(packSelection(project,id,methods).items,[first])
  assert.deepEqual(approvedItems(project,id),[])
  project.approvedSkills[id].push(first)
  assert.deepEqual(approvedItems(project,id),[first])
  project.packages=['design']
  project.items=[]
  assert.deepEqual(packSelection(project,id,methods).items,['turing-design'])
  assert.deepEqual(approvedItems(project,id),[])
  project.packages=[id]
  assert.deepEqual(approvedItems(project,id),[first,other])
  project.items=['exclude:'+first]
  assert.deepEqual(approvedItems(project,id),[other])
  assert.equal(packSelection(project,id,methods).items.filter(k=>methods.includes(k)).length,99)
  const three='turing-three-d'
  assert.ok(!approvedItems({packages:[three],items:['skill:three-d-method-uv']},three).includes('three-d-method-uv'))
})

test('every direction has a distinct bounded namespace and malformed or cross-package IDs fail closed',()=>{
  for(const [pkg,directions] of Object.entries(bundleDirections))for(const direction of directions){
    const key=direction+'-method-example'
    assert.equal(methodDirection(pkg,key),direction)
    assert.ok(skillTarget(pkg,key))
    for(const other of Object.keys(bundleDirections))if(pkg!==other)assert.equal(skillTarget(other,key),false)
  }
  for(const bad of ['design-method-', 'design-method-.', 'design-method-/bad', 'design-method-abc-', 'design-method-a--b',
    'design-method-bad_name','design-method-a\n','design-method-'+ 'a'.repeat(50), 'image-method-123', 'writing-method-A', null, {}])
    assert.equal(skillTarget(id,bad),false)
})
