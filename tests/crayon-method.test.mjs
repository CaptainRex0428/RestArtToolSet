import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { contact } from '../plugins/turing-three-d/solutions/animation/Retarget/CRAYON-001/contact.mjs'
import { buildIndex } from '../plugins/turing-sync/skill-index.mjs'
import { matchSolutions } from '../plugins/turing-sync/solutions-index.mjs'
import { portable } from '../plugins/turing-export/portable.mjs'
import { checkContent } from '../plugins/turing-export/archive.mjs'

const dir = new URL('../plugins/turing-three-d/', import.meta.url)
const root = fileURLToPath(dir)
const skillId = 'turing-animation-rigging'
const read = file => readFileSync(new URL(file, dir), 'utf8').replaceAll('\r\n', '\n')

test('one stance measures in-plane motion separately from lift and penetration', () => {
  const result = contact([[0,0,0,0],[0.1,0.003,0.004,-0.002],[0.2,0,0,0.001]])
  assert.ok(Math.abs(result.drift.value - 0.005) < 1e-12)
  assert.equal(result.drift.time, 0.1)
  assert.deepEqual(result.lift, {value:0.001,time:0.2})
  assert.deepEqual(result.depth, {value:0.002,time:0.1})
  assert.deepEqual(contact([[1,4,5,0],[2,4,5,0]]).drift, {value:0,time:1})
  for (const invalid of [[],[[0,0,0,0]],[[1,0,0,0],[1,0,0,0]],[[2,0,0,0],[1,0,0,0]],
    [[0,0,0,0],[1,NaN,0,0]],[[0,0,0,0],[1,0,,0]],[[0,1e308,0,0],[1,-1e308,0,0]]])
    assert.throws(() => contact(invalid))
})

test('the four Crayon checks are discoverable and isolated to the animation grant', () => {
  const row = JSON.parse(read('.codex-plugin/plugin.json'))
  const pack = {id: row.name, version: row.version}
  const get = (grants, q, id, file) => matchSolutions(root, pack, grants, [q], id, file)
  for (const [term, resource] of [['骨骼识别','skeleton.md'],['动作重定向','retarget.md'],['足部接触','contact.md'],['多视角验收','views.md']]) {
    assert.ok(get([skillId], term).some(x => x.solutionId === 'CRAYON-001'))
    const [hit] = get([skillId], term, 'CRAYON-001', resource)
    assert.equal(hit.resource.name, resource)
    assert.equal(hit.resource.text, read('solutions/animation/Retarget/CRAYON-001/' + resource))
    assert.deepEqual(get(['animation-rigging-method-retarget-review'], term, 'CRAYON-001', resource), [])
  }
  assert.throws(() => get([skillId], 'Crayon', 'CRAYON-001', '../contact.mjs'), /INVALID_INPUT/)
})

test('standalone animation keeps its existing guidance and lightweight bilingual references', () => {
  const {pluginId, skills} = buildIndex(root)
  const files = skills.find(x => x.skillId === skillId).files.map(({path}) =>
    ({path, body:read('skills/' + skillId + '/' + path)}))
  const out = portable({name:'animation-example', skills:[{pluginId, skillId, files}]})
  checkContent(out.files)
  const prefix = 'skills/' + skillId + '/references/'
  for (const name of ['bind','example','playback','crayon','crayon-input','crayon-origin'])
    assert.ok(out.files.has(prefix + name + '.md'))
  const keywords = JSON.parse(out.files.get(prefix + 'crayon-keywords.json'))
  assert.equal(keywords['走路'][0], 'walk')
  assert.equal(keywords['挥手'][0], 'rb-m-wave-01')
  for (const ids of Object.values(keywords)) {
    assert.ok(ids.length && ids.every(id => /^[a-z0-9-]+$/.test(id)))
    assert.equal(ids.length, new Set(ids).size)
  }
  assert.ok(![...out.files.keys()].some(p => /(?:moves|clips)\.json$|\.glb$/i.test(p)))
})
