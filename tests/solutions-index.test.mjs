import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {solutionIndex,matchSolutions} from '../plugins/turing-sync/solutions-index.mjs'
import {taskTerms} from '../plugins/turing-mcp/task-context.mjs'

const source=fileURLToPath(new URL('../plugins/turing-three-d/',import.meta.url))
const approved=['turing-three-d']
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'solution-index-'))
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true,maxRetries:3}))
  fs.cpSync(source,dir,{recursive:true})
  const index=solutionIndex(dir)
  const row={id:index.pluginId,version:index.version}
  const file=path.join(dir,'solutions-index.json')
  const eye=path.join(dir,'solutions/rendering/Eye/EYE-001')
  const manifest=path.join(eye,'solution.json')
  const raw=fs.readFileSync(manifest,'utf8')
  const update=patch=>fs.writeFileSync(manifest,JSON.stringify({...JSON.parse(raw),...patch}))
  return {dir,eye,row,file,manifest,raw,update}
}

test('an independent projection preserves alternatives and does not grant sibling access',t=>{
  const {dir,row}=fixture(t)
  for(const query of ['眼睛渲染','眼睛','Eye','EYE-001']){
    const hits=matchSolutions(dir,row,approved,taskTerms(query))
    assert.equal(hits.length,query==='EYE-001'?1:2)
    assert.equal(hits[0].solutionId,'EYE-001')
    assert.ok(hits.every(item=>!item.body&&!item.files&&!item.resource&&item.goal&&item.features.length))
  }
  assert.deepEqual(matchSolutions(dir,row,['turing-garment'],['eye'],'EYE-001'),[])
  assert.throws(()=>matchSolutions(dir,row,approved,[],'EYE-001','../solution.json'),/INVALID_INPUT/)
  assert.throws(()=>matchSolutions(dir,{...row,version:'9.9.9'},approved,['eye']),/SOLUTION_INDEX_INVALID/)
  const [detail]=matchSolutions(dir,row,approved,[],'EYE-002','highlight.mjs')
  assert.equal(detail.resource.sha256,detail.files.find(x=>x.name==='highlight.mjs').sha256)
  assert.match(detail.resource.text,/function highlight/)
  assert.match(detail.body,/高光/)
})

test('every solution needs a matching index and unchanged content, including resources',t=>{
  assert.equal(fs.readFileSync(new URL('../plugins/turing-manager/solutions-index.mjs',import.meta.url),'utf8'),
    fs.readFileSync(new URL('../plugins/turing-sync/solutions-index.mjs',import.meta.url),'utf8'))
  const {dir,eye,file}=fixture(t)
  const index=fs.readFileSync(file)
  fs.unlinkSync(file)
  assert.throws(()=>solutionIndex(dir),/SOLUTION_INDEX_MISSING/)
  solutionIndex(dir,{write:true})
  assert.deepEqual(fs.readFileSync(file),index)
  fs.writeFileSync(file,'{}')
  assert.throws(()=>solutionIndex(dir),/SOLUTION_INDEX_INVALID/)
  fs.writeFileSync(file,index)
  for(const name of ['SOLUTION.md','highlight.mjs']){
    const p=path.join(eye,name)
    const original=fs.readFileSync(p)
    fs.writeFileSync(p,'throw Error("do not execute")')
    assert.throws(()=>solutionIndex(dir),/SOLUTION_INDEX_INVALID/)
    fs.writeFileSync(p,original)
  }
  fs.appendFileSync(path.join(eye,'SOLUTION.md'),'\n[missing](other.md)')
  assert.throws(()=>solutionIndex(dir,{write:true}),/SOLUTION_INDEX_INVALID/)
  assert.deepEqual(fs.readFileSync(file),index)
})

test('invalid manifests, unlisted files, duplicate IDs and hardlinks fail before projection',t=>{
  const {dir,eye,manifest,update,raw}=fixture(t)
  const reject=()=>assert.throws(()=>solutionIndex(dir,{write:true}),/SOLUTION_INDEX_INVALID/)
  for(const patch of [{id:'eye-001'},{object:'Hair'},{domain:'../secret'},{resources:['../bad.mjs']},
    {resources:['SOLUTION.md']},{resources:['missing.mjs']},{resources:[]},{version:0},
    {skillId:'turing-design'},{features:[]},{origin:''},{license:null},{unlisted:1}]){
    update(patch)
    reject()
  }
  fs.writeFileSync(manifest,raw.replace('{','{"id":"EYE-001",'))
  reject()
  fs.writeFileSync(manifest,raw)
  const duplicate=path.join(eye,'../../Hair/EYE-001')
  fs.cpSync(eye,duplicate,{recursive:true})
  fs.writeFileSync(path.join(duplicate,'solution.json'),JSON.stringify({...JSON.parse(raw),object:'Hair'}))
  reject()
  fs.rmSync(duplicate,{recursive:true})
  assert.ok(fs.existsSync(path.join(path.dirname(duplicate),'HAIR-001','solution.json')))
  fs.linkSync(path.join(eye,'highlight.mjs'),path.join(dir,'duplicate.mjs'))
  reject()
})

test('UE material label port is visible only to the engine development skill',()=>{
  const dir=fileURLToPath(new URL('../plugins/turing-development/',import.meta.url))
  const {pluginId:id,version}=solutionIndex(dir)
  const row={id,version},approved=['turing-engine-development']
  const terms=taskTerms('材质参数翻译')
  const solutionId='UE-MATERIAL-LABEL-PORT-001'
  assert.ok(matchSolutions(dir,row,approved,terms).some(item=>item.solutionId===solutionId))
  assert.deepEqual(matchSolutions(dir,row,['turing-web'],terms,solutionId),[])
  const [hit]=matchSolutions(dir,row,approved,terms,solutionId)
  assert.equal(hit.skillId,approved[0])
  assert.deepEqual(hit.files.map(file=>file.name),['SOLUTION.md','solution.json'])
  assert.ok(hit.body.includes('Roughness - 粗糙度'))
})
