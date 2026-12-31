import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {entry} from '../plugins/turing-distill/inspect.mjs'
import {safePath,clean} from '../plugins/turing-distill/scope.mjs'
import {run} from '../plugins/turing-distill/distill.mjs'
import {privateSettings} from '../plugins/turing-sync/private-settings.mjs'

async function fixture(t){
  const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'distill-compat-')))
  const env={...process.env}
  const keys=['TURING_TEMP_ROOT','USERPROFILE','HOME','CODEX_HOME','TURING_KEEPER_HOME','TURING_SYNC_HOME','TURING_DISTILL_HOME','TURING_CATALOG_HOME']
  for(const key of keys)process.env[key]=path.join(temp,key)
  t.after(()=>{
    for(const key of keys)if(key in env)process.env[key]=env[key];else delete process.env[key]
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:3})
  })
  const root=path.join(temp,'demo'),projectId='demo'
  fs.mkdirSync(root)
  const grant=async fields=>{
    const input={projectId,...fields}
    const {previewId}=await privateSettings('private_preview',input)
    await privateSettings('private_apply',{...input,previewId,confirm:true})
  }
  await grant({action:'link',name:'Demo',sidebarId:'sample',roots:[root],packages:['turing-distill'],items:[]})
  await grant({action:'authorize',grants:['distill']})
  await grant({action:'structure',allowReorganize:true,portable:false})
  const put=(file,raw)=>{
    const local=path.join(root,file)
    fs.mkdirSync(path.dirname(local),{recursive:true})
    fs.writeFileSync(local,raw)
  }
  const call=(op,input)=>run(op,{root,projectId,...input})
  return {put,call,get:file=>fs.readFileSync(path.join(root,file),'utf8'),root}
}
const skill=(name,body='Validate the selected entry.')=>
  '\uFEFF--- \r\nname: "'+name+'" # original\r\nmetadata:\r\n  name: nested\r\ndescription: >-\r\n  Validate the\r\n  selected entry.\r\n---\r\n'+body
const agent=(name,body='Validate the selected entry.')=>
  '\uFEFFname = "'+name+'"\ndescription = "Validate the selected entry."\ndeveloper_instructions = """\n'+body+'\n"""\n'

test('word endings in task names and paths do not mask standalone credential prefixes',async t=>{
  const {put,call}=await fixture(t)
  for(const name of ['task-card-automation','mask-generation','Desk_Assessment']){
    const file='.agents/skills/'+name+'/SKILL.md'
    assert.equal(safePath(file),file)
    assert.equal(clean(name),name)
    put(file,skill(name))
    const [item]=call('inspect',{paths:[file]}).files
    assert.equal(item.trigger,name.toLowerCase().replaceAll('_','-'))
    assert.deepEqual(item.risks,[])
  }
  const key='sk-'+'x'.repeat(24)
  const file='skills/demo/SKILL.md'
  for(const prefix of ['','proj-','svcacct-']){
    const secret='sk-'+prefix+'x'.repeat(24)
    assert.equal(entry(file,skill(secret)).trigger,'')
    assert.throws(()=>clean('prefix'+secret),/UNSAFE_TEXT/)
    assert.throws(()=>clean('sk-'+'x'.repeat(8)),/UNSAFE_TEXT/)
    for(const separator of ['','demo-','demo_','凭据','9']){
      assert.throws(()=>safePath('skills/'+separator+secret+'/SKILL.md'),/UNSAFE_PATH/)
      assert.throws(()=>clean(separator+secret),/UNSAFE_TEXT/)
    }
  }
  for(const text of ['task-card-automation '+key,'ghp_'+'x'.repeat(12),'github_pat_'+'x'.repeat(12),'Bearer demo','api_key=demo','密码：demo']){
    put(file,skill('demo',text))
    assert.ok(call('inspect',{paths:[file]}).files[0].risks.includes('sensitive'))
  }
})

test('legacy spelling is confined to the import boundary and folded metadata keeps its meaning',()=>{
  const file='skills/Plan_Check/SKILL.md'
  const raw=skill('Plan_Check')
  const parsed=entry(file,raw)
  assert.equal(parsed.trigger,'plan-check')
  assert.equal(parsed.originalTrigger,'Plan_Check')
  assert.equal(parsed.description,'Validate the selected entry.')
  assert.equal(entry(file,raw.replace('>-','|')).description,'Validate the\nselected entry.')
  assert.equal(entry(file,raw.replace('metadata:',"name: 'another'")).trigger,'')
  const protectedName=entry(file,skill('ghp_'+'x'.repeat(12)))
  assert.equal(protectedName.trigger,'')
  assert.equal(protectedName.originalTrigger,undefined)
  for(const bad of ['../outside','0-name','x:y','é','a'.repeat(64)])assert.equal(entry(file,skill(bad)).trigger,'')
})

test('wrapped YAML scalars decode both quoting styles without consuming the next key',()=>{
  const parse=value=>entry('skills/demo/SKILL.md',
    '---\r\nname: demo\r\ndescription: '+value+'\r\nmetadata:\r\n  example: "data"\r\n---\r\nBody').description
  assert.equal(parse("'Check layouts\r\n  where there''s no single\r\n  right answer.'"),"Check layouts where there's no single right answer.")
  assert.equal(parse('"Check the \\"width\\"\n  on mobile." # note'),'Check the "width" on mobile.')
  assert.equal(parse("'Check layouts\n  without a terminator"),'')
  assert.equal(parse('"Check layouts\n  with a mismatch\''),'')
})

test('inspection and adapters keep the original identity without changing source bytes',async t=>{
  const {put,call,get}=await fixture(t)
  for(const [kind,render,locate] of [
    ['skill',skill,id=>'.agents/skills/'+id+'/SKILL.md'],
    ['agent',agent,id=>'.codex/agents/'+id+'.toml']
  ]){
    const names=['Plan_Check','ReviewHelper'],paths=names.map(locate)
    paths.forEach((file,i)=>put(file,render(names[i])))
    const report=call('inspect',{paths})
    assert.deepEqual(report.files.map(n=>n.trigger),['plan-check','reviewhelper'])
    assert.deepEqual(report.files.map(n=>n.originalTrigger),names)
    const input={action:'adapt',paths,id:kind+'-method'}
    assert.throws(()=>call('preview',{...input,id:'Bad_Id'}))
    const {previewId,expiresAt,classification}=call('preview',input)
    assert.deepEqual(classification.files.map(n=>n.originalTrigger),names)
    call('apply',{...input,previewId,expiresAt,confirm:true})
    const {entries}=JSON.parse(get('.restart/distill/index.json')).capabilities.find(c=>c.id===input.id)
    for(const [i,e] of entries.entries()){
      assert.equal(get(paths[i]),render(names[i]))
      assert.equal(e.trigger,report.files[i].trigger)
      assert.ok(!get(e.path).includes(names[i]))
      assert.ok(get(e.path).includes('"'+e.trigger+'"'))
    }
  }
})

test('private extraction preserves the spelling map and is searchable by the canonical trigger',async t=>{
  const {put,call}=await fixture(t)
  const file='.codex/agents/role.toml'
  put(file,agent('Plan_Check'))
  const input={action:'extract',paths:[file],id:'legacy'}
  const {previewId,expiresAt,classification}=call('preview',input)
  assert.equal(classification.files[0].originalTrigger,'Plan_Check')
  call('apply',{...input,previewId,expiresAt,confirm:true})
  const {items}=call('search',{query:'plan-check'})
  assert.notEqual(items[0].visibility,'public')
  const {id,version,sha256}=items[0]
  assert.throws(()=>call('search',{select:{id,version,sha256},purpose:'contribution'}),/INVALID_PURPOSE/)
  assert.match(items[0].snippet,/Plan_Check -> plan-check/)
})

test('normalized collisions require review, and invalid names never collide on an empty string',async t=>{
  const {put,call}=await fixture(t)
  const paths=['.codex/agents/first.toml','.codex/agents/second.toml']
  put(paths[0],agent('plan_check'))
  put(paths[1],agent('plan-check'))
  const report=call('inspect',{paths})
  assert.equal(report.groups[0].verdict,'name-conflict')
  assert.ok(report.classification.files.every(n=>n.category==='conflict'))
  assert.throws(()=>call('preview',{action:'adapt',paths,id:'common'}),/UNSAFE_ENTRY/)
  put(paths[0],agent('bad/name','First'))
  put(paths[1],agent('bad:name','Second'))
  const invalid=call('inspect',{paths})
  assert.equal(invalid.groups.length,0)
  assert.ok(invalid.files.every(n=>n.risks.includes('invalid')))
})

test('workspace hints stay bounded, preserve local precedence and distinguish possible output templates',async t=>{
  const {put,call,root}=await fixture(t)
  const file='.agents/skills/demo/SKILL.md'
  const inspect=body=>{
    put(file,skill('demo',body))
    return call('inspect',{paths:[file]})
  }
  put('.codex/policy.md','Project guidance')
  put('工作区/指南.md','Guidance')
  const report=inspect('Review \x60.codex/policy.md\x60 and \x60工作区/指南.md\x60. Write \x60BATCH_MANIFEST.md\x60 with extension \x60.md\x60.')
  assert.deepEqual(report.links.map(r=>r.to),['.codex/policy.md','工作区/指南.md'])
  assert.ok(report.links.every(r=>r.via==='workspace'))
  assert.deepEqual(report.files[0].risks,['possible-template'])
  assert.deepEqual(inspect('\x60DECISIONS.md\x60').files[0].risks,['possible-template'])
  assert.ok(inspect('[Required](DECISIONS.md)').files[0].risks.includes('unresolved'))
  assert.ok(inspect('[Required](BATCH_MANIFEST.md)').files[0].risks.includes('unresolved'))
  assert.ok(inspect('\x60./.codex/policy.md\x60').files[0].risks.includes('unresolved'))
  put('.agents/skills/demo/.codex/policy.md','Local guidance')
  assert.equal(inspect('\x60.codex/policy.md\x60').links[0].to,'.agents/skills/demo/.codex/policy.md')
  const outside=path.join(root,'..','other')
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside,'outside.md'),'Never read')
  fs.symlinkSync(outside,path.join(root,'other'),'junction')
  const blocked=inspect('\x60other/outside.md\x60')
  assert.deepEqual(blocked.links,[])
  assert.ok(blocked.files[0].risks.includes('unresolved'))
})

test('a skill directory selects only its entry and never scans a sibling, ambiguous location or nested directory',async t=>{
  const {put,call,root}=await fixture(t)
  const file='.codex/agents/role.toml',dir='.agents/skills/check',target=dir+'/SKILL.md'
  const inspect=body=>{
    put(file,agent('check_role',body))
    return call('inspect',{paths:[file]})
  }
  put(dir+'/unrelated.md','Other material')
  const ref='\x60'+dir+'\x60'
  assert.ok(inspect(ref).files[0].risks.includes('unresolved'))
  put(target,skill('check'))
  for(const hint of [ref,'Use '+dir+' now','[Check]('+dir+'/)']){
    const report=inspect(hint)
    assert.deepEqual(report.files.map(n=>n.path),[file,target])
    assert.deepEqual(report.links,[{from:file,to:target,via:'workspace'}])
  }
  put(dir+'/docs/other.md','Other material')
  put(target,skill('check','[Folder](./docs/)'))
  const nested=inspect(ref)
  assert.deepEqual(nested.files.map(n=>n.path),[file,target])
  assert.ok(nested.files[0].risks.includes('unresolved'))
  put('.codex/agents/'+target,skill('check'))
  const ambiguous=inspect(ref)
  assert.ok(ambiguous.files[0].risks.includes('unresolved'))
  assert.deepEqual(ambiguous.links,[])
  const unsafe=inspect('\x60.agents/skills/..\x60')
  assert.ok(unsafe.files[0].risks.includes('unsafe'))
  assert.deepEqual(unsafe.links,[])
  fs.symlinkSync(path.join(root,dir),path.join(root,'.agents/skills/linked'),'junction')
  const linked=inspect('\x60.agents/skills/linked\x60')
  assert.ok(linked.files[0].risks.includes('unresolved'))
  assert.deepEqual(linked.links,[])
})

test('workspace hints do not silently become relative links in a shared master',async t=>{
  const {put,call}=await fixture(t)
  const paths=['skills/one/SKILL.md','skills/two/SKILL.md']
  put('.codex/policy.md','Guidance')
  paths.forEach((p,i)=>put(p,skill(i?'two':'one','Review \x60.codex/policy.md\x60.')))
  assert.equal(call('inspect',{paths}).links.length,2)
  assert.throws(()=>call('preview',{action:'adapt',paths,id:'common'}),/UNSAFE_REFERENCE/)
})
