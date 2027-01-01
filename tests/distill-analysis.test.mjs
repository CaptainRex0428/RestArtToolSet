import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {tmpdir} from 'node:os'

const script=fileURLToPath(new URL('../plugins/turing-distill/analysis.mjs',import.meta.url))
function run(request,status=0){
  const child=spawnSync(process.execPath,[script],{cwd:tmpdir(),encoding:'utf8',windowsHide:true,
    env:{SystemRoot:process.env.SystemRoot},input:typeof request==='string'?request:JSON.stringify(request)})
  assert.equal(child.stderr,'')
  assert.equal(child.status,status)
  const result=JSON.parse(child.stdout)
  if(status)assert.deepEqual(result,{status:'invalid-input'})
  else{
    assert.equal(result.localOnly,true)
    assert.equal(result.verified,false)
  }
  return result
}

const sha256='e66eb55e1c71c8be2f4a608d8202badba826db475452f48bcfd17e0ed6740c6a'
const ref=line=>({line,sha256})
const selected=['alpha','beta'].map(project=>({project,id:'icon',version:1,sha256}))
function sample(){
  return {action:'compare',selected,records:selected.map(row=>({...row,
    steps:['dimensions','crc','inflate'],trigger:'png',input:'pair',output:'validation',
    boundary:'static',license:'internal',dependencies:['node22'],permissions:['read'],effects:[],
    implementation:ref(13),positive:ref(61),negative:ref(62)}))}
}
test('PNG method example preserves independent evidence pointers and ordered steps',()=>{
  const text=readFileSync(new URL('../plugins/turing-distill/skills/method-distiller/references/icons.md',import.meta.url),'utf8').replaceAll('\r\n','\n')
  assert.equal(createHash('sha256').update(text).digest('hex'),sha256)
  assert.match(text.split('\n')[12],/function checkIcons/)
  const input=sample()
  const equal=run(input)
  assert.equal(equal.status,'review-equivalence')
  assert.equal(equal.merge,false)
  assert.deepEqual(equal.variants[1].refs.negative,ref(62))
  Object.assign(input.records[1],{steps:['dimensions','decode','inflate'],trigger:'export',
    dependencies:['node24'],permissions:['write'],license:'unknown',effects:['disk']})
  const result=run(input)
  assert.equal(result.status,'keep-variants')
  assert.deepEqual(result.commonSteps,[[1,1],[3,3]])
  for(const key of ['trigger','dependencies','permissions','license','effects','steps'])
    assert.deepEqual(result.differences[key],[[1],[2]])
  assert.doesNotMatch(JSON.stringify(result),/alpha|beta|dimensions|decode|node24/)
  input.records[1].steps=['unrelated']
  assert.deepEqual(run(input).commonSteps,[])
})
test('incomplete proof, wrong project or stale selection cannot qualify',()=>{
  const input=sample()
  delete input.records[0].implementation
  delete input.records[0].negative
  input.records[1].negative=ref(61)
  const result=run(input)
  assert.equal(result.status,'missing-evidence')
  assert.deepEqual(result.variants.map(v=>v.missing),[['implementation','negative'],['distinct-negative']])
  for(const change of [{project:'alpha'},{version:2},{sha256:'f'.repeat(64)},{authorized:true}]){
    const altered=sample()
    Object.assign(altered.records[1],change)
    run(altered,1)
  }
  run({...input,selected:[]},1)
})
test('group bilingual incident evidence by cause and fix, retain boundaries without copying secrets',()=>{
  const markdown=['## someone@example.invalid','- **现象**：C:\\private\\x','- 根因：unit','- 修法：scale','- 边界：TOKEN=sample',
    '## case','- Symptom. other','- Cause. unit','- Fix. scale','- Scope. only local',
    '~~~','现象：ignore','~~~','## partial','现象：broken','根因：unit','修法：scale'].join('\r\n')
  const input={action:'experience',selected:true,markdown}
  const result=run(input)
  assert.deepEqual(result.groups,[[{symptom:2,cause:3,fix:4,boundary:5},{symptom:7,cause:8,fix:9,boundary:10}]])
  assert.deepEqual(result.incomplete[0].missing,['boundary'])
  assert.doesNotMatch(JSON.stringify(result),/sample|private|unit|scale|someone|TOKEN/)
  run({...input,selected:false},1)
  run({...input,path:'example'},1)
  run('not-json PRIVATE',1)
  run(' '.repeat(1048577),1)
})
test('plan is all-or-nothing and pinned to active per-project grants',()=>{
  const scope=['compose','inspect'].map(id=>({project:'alpha',id,version:1,sha256}))
  const input={action:'plan',selected:scope,
    assignments:scope.map(r=>({...r,active:true,expiresAt:Date.now()+60000,grants:['read']})),
    records:scope.map((r,i)=>({...r,requires:i?[]:['inspect'],conflicts:[],permissions:['read']}))}
  assert.deepEqual(run(input).order,[2,1])
  function blocked(alter,reason){
    const changed=structuredClone(input)
    alter(changed)
    const result=run(changed)
    assert.deepEqual(result.order,[])
    assert.equal(result.issues[0].reason,reason)
  }
  for(const change of [{project:'other'},{version:2},{sha256:'a'.repeat(64)},{active:false},{expiresAt:1},{grants:[]}]){
    blocked(i=>Object.assign(i.assignments[0],change),'denied')
  }
  blocked(i=>i.assignments.pop(),'denied')
  blocked(i=>i.records[1].requires.push('compose'),'cycle')
  blocked(i=>i.records[1].requires.push('external'),'missing-dependency')
  blocked(i=>i.records[1].conflicts.push('compose'),'conflict')
})

test('standalone headings, multiline bodies and incomplete sections remain distinguishable',()=>{
  const inspect=markdown=>run({action:'experience',selected:true,markdown})
  const result=inspect(['## entry','### 现象','line one','line two','### 根因','unit','**修法**','scale','边界。local',
    '## second','- Symptom — mismatch','- Cause — unit','- Fix — scale','- Limits. other',
    '## third','- 现象　different','- 根因　unit','- 修法　scale','- 边界　third',
    '## fourth','**现象**','**根因**','**修法**','**边界**','## 自由格式','需求：x','判断：y'].join('\n'))
  assert.equal(result.groups.length,1)
  assert.equal(result.groups[0].length,3)
  assert.deepEqual(result.incomplete[0].missing,['symptom','cause','fix','boundary'])
  assert.deepEqual(result.skipped,[25])
  assert.equal(inspect('需求：x\n判断：y').status,'unrecognized')
})

test('bold field separators, root cause and annotated fixes preserve LF citations without guessing prose',()=>{
  const inspect=markdown=>run({action:'experience',selected:true,markdown})
  const result=inspect(['## English','- **Symptom** — mismatch','- **Root cause** — unit','- **Fix** — scale','- **Scope** — local',
    '## 中文\r**现象** 差异','**根因** unit','**修法（说明）**：scale','**边界** 本机',
    '## 中文','**现象** 差异','**根因** unit','**修法**（说明）scale','**边界** 本机',
    '## 调查','**现象** 错误','**判断** 假设','**修法** 待测','**边界** 本机'].join('\n'))
  assert.equal(result.groups.length,1)
  assert.equal(result.groups[0].length,3)
  assert.deepEqual(result.groups[0][1],{symptom:6,cause:7,fix:8,boundary:9})
  assert.deepEqual(result.incomplete[0].missing,['cause'])
  assert.equal(inspect('Root cause analysis is pending\n现象 很多\n判断：猜测').status,'unrecognized')
  run({action:'experience',selected:true,markdown:'\r'.repeat(20000)},1)
})

test('only close skipped sections at a peer heading, higher heading or EOF',()=>{
  const markdown=['## A','### 说明','说明正文','### 现象','error','### 根因','unit',
    '### 修法','convert','### 边界','local','## B','### Notes','text',
    '## C','### Cases','#### Detail','- Symptom. error','- Cause. unit','- Fix. convert','- Scope. local',
    '## D','### More','# Section','- Symptom. partial','## E','### Tail'].join('\n')
  const result=run({action:'experience',selected:true,markdown})
  assert.deepEqual(result.skipped,[12,22,26])
  assert.equal(result.groups[0].length,2)
  assert.deepEqual(result.incomplete[0].lines,{symptom:25})
})
