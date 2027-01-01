import {createHash} from 'node:crypto'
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
  assert.equal(choices.size,23)
  for(const skill of ['turing-animation-rigging','turing-materials-textures']){
    assert.ok(choices.has(id+'/'+skill))
    const one=resolveSelection(choices,[id+'/'+skill])
    assert.deepEqual(one.skills.map(x=>x.skillId),[skill])
    assert.equal(one.agents.length,0)
  }
  const model=portable({...resolveSelection(choices,[id+'/'+id]),name:'model-example'})
  const prefix='skills/'+id+'/'
  const entry=model.files.get(prefix+'SKILL.md')
  assert.match(entry,/blender-skills/)
  assert.match(entry,/references\/blender\.md/)
  const guide=model.files.get(prefix+'references/blender.md')
  assert.match(guide,/1\.3\.0/)
  assert.match(guide,/904f095d8f36a6e72adaebb08d07f884a074743d/)
  assert.ok([...model.files.keys()].every(p=>p.startsWith(prefix)&&/^(?:SKILL\.md|references\/(?:[a-z0-9-]+\.md|LICENSE\.txt|blender-(?:modeling|production|worlds|style|shared|meta)\.json))$/.test(p.slice(prefix.length))))
  const digest=value=>createHash('sha256').update(value).digest('hex')
  const rows=new Map()
  for(const group of ['modeling','production','style','worlds','shared','meta']){
    const source=JSON.parse(model.files.get(prefix+'references/blender-'+group+'.json'))
    for(const [key,value] of Object.entries(source)){
      assert.ok(!rows.has(key)&&typeof value==='string'&&value.length)
      rows.set(key,value)
    }
  }
  assert.equal(rows.size,271)
  for(const [key,expected] of [
    ['version.json','da371b4c01cc172a437509a743e457a1d6158842af6556bc0550d27ff02e0367'],
    ['SKILLS_GUIDE.md','def3230d222d7aa99d9a180a06858e965598206c115bd2faa23489ce19178ff5'],
    ['.claude/skills/references/mcp-tools.md','9564fe32da236c07f5ba002a5a3d0457858704ca1c718117d2df8f44eccdfc84']
  ])assert.equal(digest(rows.get(key)),expected)
  assert.equal(digest(model.files.get(prefix+'references/LICENSE.txt')),'693a17a74eacc8ad849d248356fba7fab357b0bef5c94f783029033ab2d950d7')
  for(const [count,hash] of [[94,'25e4dffad7b4b2f622345370527492351474e9cd56046696f5d5af478bc215b0'],[175,'3af128b0afb16aab63dd8913ae218d6eca152b9cd373fd7da2321a7e9cb501f4']]){
    const keys=[...rows.keys()].filter(key=>key.startsWith('.claude/skills/')&&key.endsWith('/SKILL.md')===(count===94)).sort()
    assert.equal(keys.length,count)
    assert.equal(digest(keys.map(key=>key+'\0'+digest(rows.get(key))+'\n').join('')),hash)
    assert.ok(guide.includes(hash))
  }
  assert.ok(archive(model.files).length>0)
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
  assert.equal(all.skills.length,20)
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
