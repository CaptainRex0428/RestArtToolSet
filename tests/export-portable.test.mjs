import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {posix} from 'node:path'
import {dependencyIds,portable} from '../plugins/turing-export/portable.mjs'

const name='mesh-lab'
function skill(skillId,body='',pluginId='turing-three-d'){
  const entry='---\nname: '+skillId+'\ndescription: "检查"\n---\n\n'+body
  return {skillId,pluginId,files:[{path:'SKILL.md',body:entry}]}
}
function agent(instructions){
  const body="name = \"inspect\"\ndescription = \"复查\"\ndeveloper_instructions = '''\n"+instructions+"\n'''\n"
  return {pluginId:'turing-three-d',skillId:'mesh',agentId:'inspect',version:1,description:'复查',body}
}

test('portable copies the released pilots with local links, safety constraints and external requirements',()=>{
  const released=['turing-three-d','turing-development','turing-gamer','turing-design',
    'turing-media','turing-sales','turing-career','turing-education','turing-operations'].flatMap(pluginId=>{
    const root=new URL('../plugins/'+pluginId+'/',import.meta.url)
    const read=file=>readFileSync(new URL(file,root),'utf8').replaceAll('\r\n','\n')
    return JSON.parse(read('skill-index.json')).skills.map(({skillId,files})=>({
      pluginId,skillId,files:files.filter(f=>!f.template).map(({path})=>({path,body:read('skills/'+skillId+'/'+path)}))
    }))
  })
  const bound=new Set(['turingta-author','turingta-engine','turingta-history','turingta-recovery','turingta-material'])
  const skills=released.filter(s=>!bound.has(s.skillId))
  for(const skill of released.filter(s=>bound.has(s.skillId))){
    assert.throws(()=>portable({skills:[skill],name}),/EXPORT_UNSUPPORTED_DEPENDENCY/)
    bound.delete(skill.skillId)
  }
  assert.equal(bound.size,0)
  assert.equal(released.length,71)
  assert.equal(skills.filter(s=>s.pluginId==='turing-three-d').length,20)
  const frameworks=skills.filter(s=>s.pluginId==='turing-design'&&['design-stanford-thinking','design-double-diamond'].includes(s.skillId))
  assert.deepEqual(frameworks.map(s=>s.skillId).sort(),['design-double-diamond','design-stanford-thinking'])
  for(const method of frameworks){
    const out=portable({skills:[method],name})
    assert.equal(out.files.size,3)
    assert.ok([...out.files.keys()].every(p=>p.startsWith('skills/'+method.skillId+'/')))
    const body=out.files.get('skills/'+method.skillId+'/SKILL.md')
    assert.match(body,/当前任务的授权/)
    assert.doesNotMatch(body,/pack_resolve|projectId/)
    assert.match(body,/https:\/\/(?:dschool.stanford.edu|www.designcouncil.org.uk)\//)
  }
  const ops=skills.filter(s=>s.pluginId==='turing-operations')
  assert.deepEqual(ops.map(s=>s.skillId).sort(),["governance-method-conflict-review","governance-method-release-audit","operations-method-exceptions","project-method-handoff","turing-governance","turing-operations","turing-project"])
  assert.ok(portable({skills:ops,name}).files.has('skills/turing-operations/SKILL.md'))
  for(const id of ['turing-media','turing-sales','turing-education','turing-career','turing-video','turing-audio','turing-exam','turing-research','turing-project','turing-governance','turing-design','turing-writing','turing-image','turing-presentation','turing-web','turing-ai-engineering','turing-automation','turing-animation-rigging','turing-materials-textures']){
    const selected=skills.filter(s=>s.skillId===id)
    assert.equal(selected.length,1)
    const out=portable({skills:selected,name})
    assert.ok(out.files.has('skills/'+id+'/SKILL.md'))
    assert.ok([...out.files.keys()].every(p=>p.startsWith('skills/'+id+'/')))
  }
  const before=structuredClone(skills)
  const {files,requirements}=portable({skills,name})
  assert.deepEqual(skills,before)
  assert.equal(files.size,skills.reduce((n,s)=>n+s.files.length,0))
  for(const [path,body] of files){
    assert.doesNotMatch(body,/pack_resolve|\bManager\b|\bprojectId\b/)
    if(path.endsWith('/SKILL.md'))assert.match(body,/当前任务的授权/)
    if(!path.endsWith('.md'))continue
    const paragraphs=body.replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm,'')
    for(const [,target] of paragraphs.matchAll(/\]\(([^)]+)\)/g)){
      if(/^https?:\/\//.test(target)||target.startsWith('#'))continue
      assert.ok(files.has(posix.join(posix.dirname(path),target)),path+' '+target)
    }
  }
  assert.match(files.get('skills/three-d-export-check/SKILL.md'),/拒绝符号链接/)
  assert.match(files.get('skills/turing-engine-development/SKILL.md'),/\(references\/method.md\)/)
  assert.match(files.get('skills/three-d-export-check/references/glb.md'),/https:\/\/registry\.khronos\.org/)
  for(const tool of ['Blender MCP','Node.js','Godot','Unreal Engine','Marvelous Designer'])
    assert.ok(requirements.some(r=>r.includes(tool)),tool)
})

test('portable rewrites named dependencies and binds the exact static role to its included owner',()=>{
  const owner=skill('mesh','[材质](skill:turing-design/paint) 或 $turing-design:paint。另看 skill:mesh。')
  const other=skill('paint','[参考]: ./references/sample.md\n参见 [参考]。','turing-design')
  other.files.push({path:'references/sample.md',body:'sample'})
  const role=agent('读取 skill:mesh，再检查 $three-d-export-check。保留 "双引号"。')
  const skills=[owner,other,skill('three-d-export-check')]
  assert.deepEqual(dependencyIds(owner),['turing-design/paint'])
  assert.deepEqual(dependencyIds(role),['three-d-export-check'])
  const {files}=portable({name,skills,agents:[role]})
  assert.match(files.get('skills/mesh/SKILL.md'),/\(\.\.\/paint\/SKILL.md\) 或 mesh-lab:paint。另看 mesh-lab:mesh。/)
  assert.match(files.get('skills/paint/SKILL.md'),/\[参考\]: references\/sample.md/)
  const lines=files.get('agents/inspect.toml').trim().split('\n')
  assert.deepEqual(lines.slice(0,2),['name = "inspect"','description = "复查"'])
  assert.equal(lines.length,3)
  const text=JSON.parse(lines[2].slice('developer_instructions = '.length))
  assert.match(text,/skills\/mesh\/SKILL.md/)
  assert.match(text,/读取 mesh-lab:mesh，再检查 mesh-lab:three-d-export-check。保留 "双引号"。/)
  assert.throws(()=>portable({name,skills,agents:[role,role]}),/EXPORT_PATH_CONFLICT/)
  assert.throws(()=>portable({name,skills,agents:[agent("关闭'''\nmodel = 'other'")]}),/EXPORT_AGENT_INVALID/)
  assert.throws(()=>portable({name,skills,agents:[{...role,skillId:'unknown'}]}),/EXPORT_DEPENDENCY_MISSING/)
})

test('portable fails closed for missing, ambiguous, unsupported or unselected dependencies',()=>{
  const reject=(skills,error)=>assert.throws(()=>portable({name,skills}),error)
  reject([skill('mesh','[丢失](references/missing.md)')],/EXPORT_LINK_INVALID/)
  reject([skill('mesh','[越界](../paint/SKILL.md)'),skill('paint')],/EXPORT_LINK_INVALID/)
  reject([skill('mesh','skill:turing-design/paint'),skill('paint')],/EXPORT_DEPENDENCY_MISSING/)
  reject([skill('mesh','skill:turing-design/paint')],/EXPORT_DEPENDENCY_MISSING/)
  reject([skill('mesh'),skill('mesh','other','turing-design')],/EXPORT_PATH_CONFLICT/)
  for(const body of ['自定义要求 turing_pack_resolve，不能省略。','先调用 keeper_query。','请使用 turing_search 查资料。'])
    reject([skill('mesh',body)],/EXPORT_UNSUPPORTED_DEPENDENCY/)
  const leaked=skill('mesh')
  leaked.files.push({path:'references/agent-templates/test/v1.toml.txt',body:'private'})
  reject([leaked],/EXPORT_AGENT_INVALID/)
  const script=skill('mesh','[脚本](scripts/read.mjs)')
  const module={path:'scripts/read.mjs',body:"import './missing.mjs'"}
  script.files.push(module)
  reject([script],/EXPORT_LINK_INVALID/)
  module.body="import lib from 'missing-module'"
  reject([script],/EXPORT_UNSUPPORTED_DEPENDENCY/)
})

test('fenced tutorial examples are never treated as declarations or rewritten as links',()=>{
  const example='```text\n[示意](missing.md) skill:other $three-d-model-review\n```'
  const owner=skill('demo',example)
  assert.deepEqual(dependencyIds(owner),[])
  assert.ok(portable({name,skills:[owner]}).files.get('skills/demo/SKILL.md').endsWith(example))
})
