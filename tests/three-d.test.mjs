import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {approvedItems,describeFeatures} from '../plugins/turing-sync/pack-state.mjs'
import {fileURLToPath} from 'node:url'
import {inspectGlb} from '../plugins/turing-three-d/skills/three-d-export-check/scripts/check-glb.mjs'
import {buildIndex,matchRefs} from '../plugins/turing-sync/skill-index.mjs'
import {packSelection,skillIds} from '../plugins/turing-sync/project-policy.mjs'

const dir = fileURLToPath(new URL('../plugins/turing-three-d/', import.meta.url))
const script = path.join(dir, 'skills/three-d-export-check/scripts/check-glb.mjs')

test('0.2 keeps its seven helpers and a previous whole-package assignment grants no new TA skill',t=>{
  const id='turing-three-d',version='0.2.1'
  const skills=['turing-three-d','turing-garment','turing-unreal','three-d-blender-bridge','three-d-model-review','three-d-material-review','three-d-export-check']
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'three-d-old-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:4}))
  const write=(file,value)=>{
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,JSON.stringify(value))
  }
  const oldPack=JSON.parse(fs.readFileSync(path.join(dir,'pack.json')))
  for(const slot of oldPack.slots){
    delete slot.methods
    if(!skills.includes(slot.skillId))slot.status='pending'
  }
  write(path.join(root,'pack.json'),{...oldPack,skills,version})
  write(path.join(root,'.codex-plugin/plugin.json'),{name:id,version,skills:'./skills/'})
  write(path.join(root,'skill-index.json'),{schema:1,pluginId:id,version,skills:skills.map(skillId=>({skillId}))})
  for(const key of skills)write(path.join(root,'skills',key,'SKILL.md'),key)
  const old=describeFeatures(root,id,version)
  assert.deepEqual(old.active,skills)
  assert.ok(old.pending.includes('toon-sdf-normal-baker')&&old.pending.includes('turingta-payload'))
  const project={packages:[id],items:[]}
  assert.deepEqual(approvedItems(project,id).sort(),[...skills].sort())
  assert.deepEqual(approvedItems({...project,packages:[],items:['skill:turingta-payload'],approvedSkills:{[id]:['turingta-payload']}},id),['turingta-payload'])
})

// One indexed triangle. Scene graph contains two occurrences of the same mesh.
function fixture(edit = () => {}) {
  const bin = Buffer.alloc(44)
  bin.writeFloatLE(1, 12)
  bin.writeFloatLE(1, 28)
  bin.writeUInt16LE(1, 38)
  bin.writeUInt16LE(2, 40)
  const doc = {
    asset:{version:'2.0'}, scene:0, scenes:[{nodes:[0]}],
    nodes:[{children:[1,2]},{mesh:0},{mesh:0}],
    buffers:[{byteLength:42}],
    bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteLength:6,byteOffset:36}],
    accessors:[
      {type:'VEC3',componentType:5126,count:3,bufferView:0,min:[0,0,0],max:[1,1,0]},
      {type:'SCALAR',componentType:5123,count:3,bufferView:1}
    ],
    meshes:[{primitives:[{attributes:{POSITION:0},indices:1,material:0}]}],
    materials:[{}]
  }
  edit(doc,bin)
  const body = Buffer.from(JSON.stringify(doc))
  const json = Buffer.alloc(Math.ceil(body.length / 4) * 4,32)
  body.copy(json)
  const header = Buffer.alloc(20)
  header.write('glTF')
  header.writeUInt32LE(2,4)
  header.writeUInt32LE(28 + json.length + bin.length,8)
  header.writeUInt32LE(json.length,12)
  header.write('JSON',16)
  const binary = Buffer.alloc(8)
  binary.writeUInt32LE(bin.length)
  binary.write('BIN',4)
  return Buffer.concat([header,json,binary,bin])
}

test('Gamer owns the gameplay method without inheriting a legacy 3D selection', () => {
  const game=buildIndex(path.resolve(dir,'../turing-gamer'))
  assert.deepEqual(game.skills.map(s=>s.skillId),['game-programming-method-font-audit',
    'game-programming-method-web-audio','game-release-method-web-delivery','turing-game-dev'])
  assert.equal(fs.existsSync(path.join(dir,'skills/turing-game-dev')),false)
  const pick=(packages,items)=>packSelection({packages,items},'turing-gamer').items
  assert.deepEqual(pick(['turing-three-d','game-dev'],['skill:turing-game-dev']),[])
  assert.deepEqual(pick([],['skill:turing-gameplay']),['turing-game-dev'])
  assert.ok(!pick(['turing-gamer'],['exclude:turing-game-dev']).includes('turing-game-dev'))
  const entry=fs.readFileSync(path.resolve(dir,'../turing-gamer/skills/turing-game-dev/SKILL.md'),'utf8')
  assert.match(entry,/pluginId=turing-gamer/)
  assert.doesNotMatch(entry,/pluginId=turing-three-d/)
})

test('3D pack provides twenty-five independently selectable skills and only the requested reading path', () => {
  const pack = JSON.parse(fs.readFileSync(path.join(dir,'pack.json'),'utf8'))
  assert.equal(pack.id,'turing-three-d')
  assert.deepEqual(pack.skills,skillIds(pack.id,['animation-rigging-method-retarget-review','materials-textures-method-uv-coverage']).filter(id=>!pack.slots.some(s=>s.skillId===id&&s.status==='pending')))
  assert.deepEqual(pack.tools,['f3d','blender','blender-mcp','crayon-humans'])
  const index = buildIndex(dir)
  assert.equal(index.skills.length,25)
  for (const skill of index.skills) {
    assert.ok(skill.files.length >= 3)
    const files = fs.readdirSync(path.join(dir,'skills',skill.skillId),{
      recursive:true,withFileTypes:true
    }).filter(f => f.isFile())
    assert.equal(files.length,skill.files.length)
  }
  const allowed = p => {
    const selected = packSelection(p,pack.id)
    return skillId => selected.items.includes(skillId)
  }
  const material = 'three-d-material-review'
  const matches = matchRefs(index,'材质通道',allowed({packages:[],items:['skill:'+material]}))
  assert.equal(matches.length,1)
  const [hit] = matches
  assert.equal(hit.path,'skills/'+material+'/references/channels.md')
  assert.equal(hit.entry,'skills/'+material+'/SKILL.md')
  assert.equal(Object.hasOwn(hit,'body'),false)
  const only = index.skills.find(s => s.skillId===material)
  const pair = only.files[0].bytes + hit.bytes
  assert.ok(pair < only.files.reduce((n,f)=>n+f.bytes,0))
  assert.deepEqual(matchRefs(index,'材质通道',allowed({packages:[pack.id],items:['exclude:'+material]})),[])
  assert.deepEqual(matchRefs(index,'材质通道',allowed({packages:['three-d'],items:[]})),[])
  assert.deepEqual(matchRefs(index,'服装',allowed({packages:[],items:['skill:'+material]})),[])
})

test('separate geometry budget and default scene load, indexed and unindexed', () => {
  assert.deepEqual(inspectGlb(fixture(),{maxTriangles:1}),{
    meshes:1,primitiveCount:1,meshTriangles:1,sceneTriangles:2,materials:1,
    images:0,externalResources:0,issues:[]
  })
  assert.deepEqual(inspectGlb(fixture(),{maxTriangles:0}).issues,['OVER_BUDGET'])
  for (const mode of [4,5,6]) {
    const bytes = fixture(doc=>{
      doc.meshes[0].primitives = [{mode,attributes:{POSITION:0}}]
      delete doc.scene
    })
    const report = inspectGlb(bytes)
    assert.equal(report.sceneTriangles,null)
    assert.equal(report.meshTriangles,1)
    assert.deepEqual(report.issues,['NO_DEFAULT_SCENE'])
  }
  assert.deepEqual(inspectGlb(fixture(doc=>{doc.meshes[0].primitives[0].mode=0})).issues,['NO_TRIANGLES'])
})

test('GLB audit marks external or unsupported references without accessing them or returning raw data', () => {
  const bytes = fixture(doc=>{
    doc.images = [{uri:'https://example.invalid/private-test-image.png'},{uri:'data:image/png;base64,AAAA'}]
    doc.extensionsUsed = ['EXT_mesh_gpu_instancing']
  })
  const result = inspectGlb(bytes)
  assert.equal(result.externalResources,1)
  assert.deepEqual(result.issues,['REVIEW_EXTENSIONS','EXTERNAL_RESOURCES'])
  assert.doesNotMatch(JSON.stringify(result),/private-test-image|AAAA|example\.invalid/)
  assert.throws(()=>inspectGlb(fixture(doc=>{doc.extensionsUsed=['KHR_draco_mesh_compression']})),/EXTENSION_UNSUPPORTED/)
  assert.throws(()=>inspectGlb(fixture(doc=>{doc.accessors[0].sparse={}})),/SPARSE_OR_IMPLICIT/)
  assert.throws(()=>inspectGlb(fixture(doc=>{
    doc.buffers.push({byteLength:36,uri:'elsewhere.bin'})
    doc.bufferViews[0].buffer=1
  })),/EXTERNAL_GEOMETRY_UNSUPPORTED/)
})

test('inconsistent geometry, node graphs, and truncated GLBs do not produce pass reports', () => {
  const cases = [
    [d=>{d.buffers[0].byteLength=48}, /BIN_SIZE/],
    [d=>{d.bufferViews[1].byteOffset=40}, /VIEW_BOUNDS/],
    [d=>{d.accessors[0].count=4}, /ACCESSOR_BOUNDS/],
    [d=>{d.accessors[1].count=2}, /TRIANGLE_ARITY/],
    [(_,b)=>b.writeUInt16LE(3,40), /INDEX_OUT_OF_RANGE/],
    [d=>{d.nodes[1].mesh=2}, /MESH_REF/],
    [d=>{d.meshes[0].primitives[0].material=1}, /MATERIAL_REF/],
    [d=>{d.nodes[1].children=[0]}, /NODE_CYCLE/],
    [d=>{d.nodes[1].children=[2]}, /MULTIPLE_PARENTS/],
    [d=>{d.scenes[0].nodes.push(1)}, /SCENE_ROOT/]
  ]
  for (const [edit,error] of cases) assert.throws(()=>inspectGlb(fixture(edit)),error)
  const incomplete = fixture().subarray(0,-1)
  assert.throws(()=>inspectGlb(incomplete),/GLB_LENGTH/)
  const badChunk = fixture()
  badChunk.writeUInt32LE(3,12)
  assert.throws(()=>inspectGlb(badChunk),/CHUNK_SIZE/)
})

test('stream-only GLB CLI returns distinct result codes and rejects file arguments', () => {
  function run(input,...args) {
    const result = spawnSync(process.execPath,[script,...args],{input,encoding:'utf8',timeout:7000,windowsHide:true})
    assert.ifError(result.error)
    return {code:result.status,data:JSON.parse(result.status===2 ? result.stderr : result.stdout)}
  }
  assert.equal(run(fixture()).code,0)
  assert.equal(run(fixture(),'--max-triangles','0').code,1)
  assert.deepEqual(run(Buffer.alloc(16)),{code:2,data:{error:'GLB_MAGIC'}})
  assert.deepEqual(run(fixture(),'unselected.glb'),{code:2,data:{error:'INVALID_ARGUMENTS'}})
  assert.deepEqual(run(fixture(),'--max-triangles','-1'),{code:2,data:{error:'INVALID_ARGUMENTS'}})
})
