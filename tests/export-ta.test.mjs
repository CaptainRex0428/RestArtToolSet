import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {catalog,resolveSelection} from '../plugins/turing-export/sources.mjs'
import {archive} from '../plugins/turing-export/archive.mjs'
import {portable} from '../plugins/turing-export/portable.mjs'

const id='turing-three-d'
const file=fileURLToPath(new URL('../plugins/turing-three-d/skill-index.json',import.meta.url))
const index=JSON.parse(readFileSync(file,'utf8'))
const items=index.skills.map(s=>s.skillId)
function select(items){
  const omissions=[],row={id,file,version:index.version}
  const choices=catalog({packs:[{row,items}],omissions})
  return {choices,omissions}
}

test('TA export lists only standalone entries and preserves the scope of every role',()=>{
  const {choices,omissions}=select(items)
  const bound=['turingta-author','turingta-engine','turingta-history','turingta-material','turingta-recovery']
  assert.deepEqual(omissions.map(o=>o.skillId).sort(),bound)
  assert.ok(omissions.every(o=>o.reason==='PROJECT_BOUND'))
  for(const skill of bound){
    assert.throws(()=>resolveSelection(choices,[id+'/'+skill]),/EXPORT_SELECTION_UNAVAILABLE/)
  }
  assert.equal(choices.size,19)
  const keys=[...choices.keys()]
  for(const key of keys){
    const selected=resolveSelection(choices,[key])
    assert.equal(selected.skills.length,1)
    const out=portable({...selected,name:'ta-example'})
    assert.ok(archive(out.files).length>0)
    for(const [path,data] of out.files){
      assert.doesNotMatch(data,/turing_search|turing_pack_resolve|pluginId=turing-/)
      if(path.startsWith('agents/'))assert.match(data,/只读/)
    }
  }
  const all=resolveSelection(choices,keys)
  assert.equal(all.skills.length,16)
  assert.equal(all.agents.length,3)
  const out=portable({...all,name:'ta-example'})
  assert.ok(archive(out.files).length>0)
  assert.match(out.files.get('skills/turingta-payload/references/skin-001.md'),/另行授权的 SKIN-001/)
  assert.ok(!out.files.has('agents/turingta-assets.toml'))
})

test('TA export does not supply other roles or remove custom project checks',()=>{
  const {choices,omissions}=select(['turingta-route'])
  assert.deepEqual(omissions,[])
  assert.deepEqual([...choices.keys()],[id+'/turingta-route',id+'/turingta-route/turingta-lead'])
  const selected=resolveSelection(choices,[id+'/turingta-route'])
  assert.deepEqual(selected.agents,[])
  const entry=selected.skills[0].files.find(f=>f.path==='SKILL.md')
  entry.body=entry.body.replace('当前项目权限','自定义项目权限')
  assert.throws(()=>portable({...selected,name:'ta-example'}),/EXPORT_UNSUPPORTED_DEPENDENCY/)
})
