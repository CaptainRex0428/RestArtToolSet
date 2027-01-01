import {test} from 'node:test'
import assert from 'node:assert/strict'
import child from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {packageIds,packageName,featurePackages,skillIds,bundleDirections} from '../plugins/turing-sync/project-policy.mjs'
import {checkedIndex} from '../plugins/turing-sync/skill-index.mjs'
import {catalog} from '../plugins/turing-keeper/knowledge-contract.mjs'
import {validateManifest,inspectManifest,compareVersion} from '../plugins/turing-sync/requirements.mjs'
import {run} from '../plugins/turing-sync/sync.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const plugin=name=>path.join(root,'plugins',name)
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const cli=path.join(plugin('turing-sync'),'sync.mjs')
const gitOps=['git_probe','git_init','git_refresh','git_run']
const hash=str=>createHash('sha256').update(str).digest('hex')
const rc='22.13.0-rc.1'

function setup(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'toolset-deps-'))
  const settings=path.join(dir,'store')
  const tools=path.join(dir,'tools')
  fs.mkdirSync(tools)
  const original={...process.env}
  const set=(key,value)=>{
    const originalValue=process.env[key]
    process.env[key]=value
    t.after(()=>{if(originalValue===undefined)delete process.env[key];else process.env[key]=originalValue})
  }
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  set('TOOLS_ROOT',tools)
  set('TURING_SYNC_HOME',settings)
  set('USERPROFILE',dir)
  set('HOME',dir)
  set('GIT_ALLOW_PROTOCOL','file')
  const invoke=(args,input='')=>child.spawnSync(process.execPath,args,{cwd:dir,
    encoding:'utf8',timeout:5000,input,env:{...original,PATH:tools,Path:tools,
      USERPROFILE:dir,HOME:dir,TURING_SYNC_HOME:settings,TURING_KEEPER_HOME:path.join(dir,'keeper'),GIT_ALLOW_PROTOCOL:'file'}})
  return {dir,settings,tools,set,invoke}
}

test('installed packages and stable direction IDs share eight scenarios without advertising future packages',()=>{
  const listed=json(path.join(root,'.agents/plugins/marketplace.json')).plugins.map(x=>x.name).sort()
  assert.equal(packageIds.length,16)
  assert.equal(featurePackages.length,9)
  assert.ok(featurePackages.includes('turing-gamer'))
  assert.equal(new Set(listed).size,listed.length)
  assert.deepEqual(listed,[...packageIds].sort())
  for(const id of ['turing-keeper','turing-manager','turing-mcp','turing-sync'])assert.ok(listed.includes(id))
  const data=json(path.join(plugin('turing-sync'),'catalog.json'))
  assert.equal(data.schema,1)
  assert.deepEqual(data.categories.map(c=>c.name),catalog.scenarios)
  const items=data.categories.flatMap(c=>c.items)
  assert.equal(new Set(items.map(i=>i.id)).size,41)
  assert.equal(items.length,41)
  const directions=items.filter(i=>i.pluginId)
  assert.equal(directions.length,33)
  assert.equal(directions.filter(i=>i.status==='pending').length,7)
  assert.deepEqual(directions.filter(i=>i.status==='available').map(i=>i.id).sort(),['ai-engineering','animation-rigging','audio','automation','career','design','development','education','engine-development','exam','gameplay','garment','governance','image','materials-textures','media','operations','presentation','project','research','sales','three-d','unreal','video','web','writing'])
  assert.deepEqual([...new Set(items.filter(i=>i.status!=='entry').map(i=>i.pluginId||i.id))].sort(),listed)
  for(const row of items.filter(i=>i.status!=='entry')){
    assert.equal(row.pluginId??row.id,packageName(row.id))
    const slot=row.pluginId&&json(path.join(plugin(row.pluginId),'pack.json')).slots?.find(x=>x.id===row.id)
    assert.equal(row.status,slot?.status==='pending'?'pending':'available')
  }
  assert.deepEqual(items.filter(i=>i.status==='entry').map(i=>i.name),['AI Hub'])
  assert.ok(items.every(i=>i.name && i.description && Object.keys(i).sort().join(',')===(i.pluginId?'description,icon,id,name,pluginId,status':'description,icon,id,name,status')))
  const tree=items.map(item=>item.icon+' '+item.name+'='+item.description).join('；')
  assert.equal(hash(tree),'eb0ffde5c3efb6d5c18815cfa3ca1505984de46fb0ebccf91c0b3ffceffaed50')
  const readme=fs.readFileSync(path.join(root,'README.md'),'utf8')
  for (const group of data.categories) {
    const projection=group.items.map(item=>item.icon+' '+item.name+' · '+item.description).join('<br>')
    assert.ok(readme.includes(group.name+' | '+projection))
  }
  const checkers=new Set()
  for (const name of listed) {
    const dir=plugin(name)
    const meta=json(path.join(dir,'.codex-plugin/plugin.json'))
    const doc=validateManifest(json(path.join(dir,'requirements.json')),name,meta.version)
    assert.equal(doc.category,data.categories.find(c=>c.items.some(i=>packageName(i.id)===name)).name)
    assert.deepEqual(doc.requirements[0],{id:'node',kind:'runtime',minVersion:'22.13.0',when:['startup']})
    if (name==='turing-sync') assert.deepEqual(doc.requirements[1],{id:'git',kind:'runtime',minVersion:'2.29.0',when:gitOps})
    else assert.equal(doc.requirements.length,1)
    const index=checkedIndex(dir)
    assert.equal(index.pluginId,name)
    assert.equal(index.version,meta.version)
    if(featurePackages.includes(name)){
      const pack=json(path.join(dir,'pack.json'))
      assert.equal(pack.id,name)
      assert.equal(pack.index,'skill-index.json')
      const helpers=name==='turing-three-d'?['three-d-blender-bridge','three-d-model-review','three-d-material-review','three-d-export-check','toon-sdf-normal-baker','turingta-route','turingta-material','turingta-payload','turingta-lookdev','turingta-shadow','turingta-transfer','turingta-trace','turingta-ui','turingta-vfx','turingta-author','turingta-engine','turingta-history','turingta-recovery']:
        name==='turing-design'?['design-stanford-thinking','design-double-diamond']:[]
      const methods={
        'turing-three-d':['animation-rigging-method-retarget-review','materials-textures-method-uv-coverage'],
        'turing-design':['design-method-spatial-review','image-method-cover-crops','image-method-sprite-audit','presentation-method-demo-timeline'],
        'turing-education':['education-method-learning-diagnosis','education-method-outcome-planning','exam-method-question-boundaries'],
        'turing-development':['ai-engineering-method-stage-approval','development-method-repository-check','web-method-acceptance'],
        'turing-gamer':['game-programming-method-font-audit','game-programming-method-web-audio','game-release-method-web-delivery'],
        'turing-media':['audio-method-game-loops','media-method-claim-review','media-method-evidence-grading','media-method-source-matrix','media-method-spoken-adaptation','video-method-transcript-evidence'],
        'turing-operations':['governance-method-conflict-review','governance-method-release-audit','operations-method-exceptions','project-method-handoff']
      }[name]??[]
      assert.deepEqual(pack.slots.flatMap(s=>s.methods??[]).sort(),methods)
      assert.deepEqual(pack.slots.map(s=>s.id),bundleDirections[name])
      assert.deepEqual([...pack.slots.map(s=>s.skillId),...helpers].sort(),[...skillIds(name)].sort())
      assert.deepEqual([...pack.skills].sort(),[...pack.slots.filter(s=>s.status==='active').map(s=>s.skillId),...helpers,...methods].sort())
      if(!pack.skills.length)assert.ok(!meta.skills&&!fs.existsSync(path.join(dir,'skills')))
      if(name==='turing-gamer')assert.deepEqual(pack.skills,['turing-game-dev',...methods])
      assert.deepEqual(index.skills.map(s=>s.skillId).sort(),[...pack.skills].sort())
    }else checkers.add(hash(fs.readFileSync(path.join(dir,'requirements.mjs'))))
  }
  assert.equal(checkers.size,1)
})

test('missing Git reports actionable CLI and MCP messages before any write, while offline commands still work',t=>{
  const {invoke,settings,dir}=setup(t)
  const input={profile:'github-v1',confirm:true}
  for (const op of gitOps) {
    const response=invoke([cli,op],JSON.stringify(input))
    assert.equal(response.status,1)
    assert.match(JSON.parse(response.stderr).error,/REQUIREMENT_GIT_MISSING.*Manager.*重新检测/)
    assert.equal(fs.existsSync(settings),false)
  }
  const rpc=(id,name,args)=>JSON.stringify({id,method:'tools/call',params:{name,arguments:args}})
  const response=invoke([cli,'mcp'],[rpc(1,'sync_requirements_status',{}),rpc(2,'sync_git_probe',{}),rpc(3,'sync_status',{root:path.join(dir,'tools')})].join('\n')+'\n')
  const results=response.stdout.trim().split('\n').map(s=>JSON.parse(s).result)
  const value=r=>JSON.parse(r.content[0].text)
  assert.equal(value(results[0]).items[1].status,'missing')
  assert.equal(results[1].isError,true)
  assert.match(value(results[1]).error,/REQUIREMENT_GIT_MISSING/)
  assert.equal(results[2].isError,false)
  assert.equal(value(results[2]).total,0)
  const keeper=path.join(plugin('turing-keeper'),'keeper.mjs')
  const check=invoke([keeper,'requirements_status'])
  assert.equal(JSON.parse(check.stdout).ready,true)
  assert.equal(fs.existsSync(settings),false)
})

test('runtime comparison, unknown versions, authorization and connectivity are distinct',t=>{
  const {settings}=setup(t)
  assert.equal(compareVersion('22.9.0','22.13.0'),'outdated')
  assert.equal(compareVersion('22.13.0','22.13.0'),'ready')
  assert.equal(compareVersion('23.0.0','22.13.0'),'ready')
  assert.equal(compareVersion(rc,'22.13.0'),'unknown')
  let version='2.28.9',calls=0,problem=''
  t.mock.method(child,'spawnSync',(exe,args,options)=>{
    if(exe===process.execPath&&path.basename(args[0])==='hub-transport.mjs'){
      exe=args[1]
      args=args.slice(2)
    }
    assert.ok(path.isAbsolute(exe))
    if(args[0]==='--version') {
      assert.equal(options.shell,false)
      return {status:0,stdout:'git version '+version+'\n'}
    }
    calls++
    if(args[0]==='init')return {status:0,stdout:''}
    assert.equal(args[0],'ls-remote')
    return {status:1,stderr:problem+' SENSITIVE_OUTPUT'}
  })
  for(const [v,code] of [['2.28.9',/REQUIREMENT_GIT_OUTDATED/],['nightly',/REQUIREMENT_GIT_UNKNOWN/]]) {
    version=v
    for(const op of gitOps)assert.throws(()=>run(op,{profile:'github-v1',confirm:true}),code)
  }
  assert.equal(calls,0)
  assert.equal(fs.existsSync(settings),false)
  for (const v of ['2.29.0','2.51.0.windows.1','2.39.5 (Apple Git-154)']) {
    version=v
    assert.equal(run('requirements_status').ready,true)
  }
  assert.throws(()=>run('git_probe'),/Configure/)
  assert.equal(calls,0)
  run('git_configure',{url:'https://github.com/example/notes.git',confirm:true})
  for(const [stderr,code] of [['Authentication failed','GIT_AUTH'],['Could not resolve host','GIT_NETWORK'],['something else','GIT_FAILED']]) {
    problem=stderr
    assert.throws(()=>run('git_probe'),e=>e.message.startsWith(code) && !e.message.includes('SENSITIVE_OUTPUT'))
  }
  assert.equal(calls,3) // One ls-remote --symref per failed probe.
})

test('a hypothetical package can verify a plain file without executing any declared instruction',t=>{
  const {tools,dir}=setup(t)
  const item={id:'sample-data',kind:'file',version:'1.0.0',path:'fixture/data.txt',sha256:hash('expected'),when:['review']}
  const doc={schema:1,plugin:'example',version:'1.2.0',requirements:[item],category:'基础能力'}
  const inspect=(sample=doc)=>inspectManifest(sample,'example','1.2.0').items[0].status
  t.mock.method(child,'spawnSync',()=>assert.fail('No executable is needed for a data file'))
  assert.equal(inspect(),'missing')
  const file=path.join(tools,item.path)
  fs.mkdirSync(path.dirname(file))
  fs.writeFileSync(file,'other')
  assert.equal(inspect(),'mismatch')
  fs.writeFileSync(file,'expected')
  assert.equal(inspect(),'ready')
  fs.linkSync(file,path.join(dir,'hard-link'))
  assert.equal(inspect(),'unknown')
  fs.symlinkSync(dir,path.join(tools,'redirect'),process.platform==='win32'?'junction':'dir')
  assert.equal(inspect({...doc,requirements:[{...item,path:'redirect/hard-link'}]}),'unknown')
  for (const patch of [{path:'../outside'},{path:'C:/secret'},{path:'/outside'},{path:'CON/file'},{path:'https://example.org'},
    {command:'ignored'},{url:'https://example.org'},{id:'git'},{version:'current'},{sha256:''},{when:['run --flag']}]) {
    assert.throws(()=>inspect({...doc,requirements:[{...item,...patch}]}),/REQUIREMENTS_INVALID/)
  }
  assert.throws(()=>inspect({...doc,plugin:'wrong'}))
  assert.throws(()=>inspect({...doc,requirements:[item,item]}))
})

test('fresh Sync CLI and MCP return no implicit GitHub location',t=>{
  const {invoke,settings}=setup(t)
  const expected={configured:false,branch:'HEAD'}
  assert.deepEqual(JSON.parse(invoke([cli,'git_profile'],'{}').stdout),expected)
  const request=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'sync_git_profile',arguments:{}}})
  const row=JSON.parse(invoke([cli,'mcp'],request+'\n').stdout).result
  assert.equal(row.isError,false)
  assert.deepEqual(JSON.parse(row.content[0].text),expected)
  const listing=JSON.parse(invoke([cli,'mcp'],JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/list'})+'\n').stdout)
  const probe=listing.result.tools.find(item=>item.name==='sync_git_probe')
  assert.equal(probe.inputSchema.properties.connectionOnly.type,'boolean')
  assert.equal(fs.existsSync(settings),false)
})
