import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runCrayon } from '../plugins/turing-three-d/crayon/runtime.mjs'
import { library, resolveClips, search, stableMoves } from '../plugins/turing-three-d/crayon/library.mjs'
import { directory, outputDir, readLocal, saveNew, siteAsset } from '../plugins/turing-three-d/crayon/files.mjs'
import { nameAnimations } from '../plugins/turing-three-d/crayon/editor.mjs'

const app = "const HOME = Object.fromEntries(Object.entries({ Walks: 'walk walk-slow', 'Foot work': 'step' }));\nconst HIDDEN = new Set('gone'.split(' '))"
const move = id => ({ id, name: id.replaceAll('-', ' '), pack: 'Other', dur: 2.5, src: 'test', loop: 1 })
const starters = { clips: ['walk','walk-slow','step','gone','rb-m-wave-01','jump-2','dance-simple'].map(move) }

function setup(t) {
  const temp = fs.realpathSync.native(os.tmpdir())
  const fixture = fs.mkdtempSync(path.join(temp, 'crayon-fixture-'))
  t.after(() => {
    assert.equal(path.dirname(directory(fixture)), temp)
    assert.ok(path.basename(fixture).startsWith('crayon-fixture-'))
    fs.rmSync(fixture, { recursive: true, maxRetries: 3 })
  })
  const projectRoot = path.join(fixture, 'project'), toolRoot = path.join(fixture, 'tool')
  fs.mkdirSync(projectRoot)
  fs.mkdirSync(path.join(toolRoot, 'site'), { recursive: true })
  fs.writeFileSync(path.join(toolRoot, 'package.json'), JSON.stringify({ name: 'crayon-humans', version: '0.1.0' }))
  fs.writeFileSync(path.join(toolRoot, 'site', 'app.js'), app)
  fs.writeFileSync(path.join(toolRoot, 'site', 'clips.json'), JSON.stringify(starters))
  fs.writeFileSync(path.join(toolRoot, 'site', 'moves.json'), JSON.stringify({ clips: Array.from({ length: 2107 }, (_, n) => move('demo-' + n)) }))
  const run = (request, authorize = async () => true) => runCrayon({ projectRoot, toolRoot, request, authorize })
  return { projectRoot, toolRoot, run }
}

test('Crayon requires a live host check before any path access, even for search', async () => {
  for (const authorize of [undefined, () => false, async () => 'yes']) {
    await assert.rejects(runCrayon({ request: { action: 'search' }, authorize }), /CRAYON_NOT_AUTHORIZED/)
  }
  await assert.rejects(runCrayon({ authorize() { throw new Error('REVOKED') } }), /REVOKED/)
})

test('Crayon reads installed metadata, honors hidden takes and prefers compound Chinese names', async t => {
  const { run, projectRoot, toolRoot } = setup(t)
  const result = await run({ action: 'search', query: '让角色慢走再挥手' })
  assert.equal(result.total, 2113)
  assert.deepEqual(result.items.map(c => c.id), ['walk-slow', 'rb-m-wave-01'])
  assert.equal(result.items[0].pack, 'Walks')
  assert.equal(result.items[0].loop, true)
  assert.equal((await run({ action: 'search', query: 'gone' })).count, 0)
  assert.equal((await run({ action: 'search', query: 'step' })).items[0].pack, 'Foot work')
  assert.equal((await run({ action: 'search', offset: 2100 })).items.length, 13)
  assert.equal((await run({ action: 'search' })).items.length, 40)
  assert.deepEqual(fs.readdirSync(projectRoot), [])
  fs.writeFileSync(path.join(toolRoot, 'site', 'moves.json'), '{"clips":[]}')
  await assert.rejects(run({ action: 'search' }), /CRAYON_INCOMPLETE_LIBRARY/)
  fs.writeFileSync(path.join(toolRoot, 'package.json'), '{"name":"crayon-humans","version":"9"}')
  await assert.rejects(run({ action: 'search' }), /CRAYON_VERSION_MISMATCH/)
})

test('Crayon does not turn missing, ambiguous or duplicate clip IDs into a silent substitution', () => {
  const a = { ...move('a'), name: 'Same' }, b = { ...move('b'), name: 'Same' }
  const items = library(app, starters, { clips: [a, b] })
  assert.equal(search(items, '跳舞').items[0].id, 'dance-simple')
  assert.equal(search(items, '推理').count, 0)
  assert.deepEqual(resolveClips(items, ['慢走','a']).map(c => c.id), ['walk-slow', 'a'])
  assert.throws(() => resolveClips(items, ['Same']), /AMBIGUOUS/)
  assert.throws(() => resolveClips(items, ['walk','走']), /DUPLICATE/)
  assert.throws(() => resolveClips(items, ['gone']), /UNKNOWN/)
  assert.throws(() => library('eval("unexpected")', starters, { clips: [] }), /CRAYON_LIBRARY_LAYOUT/)
})

test('Crayon refuses invalid requests, hidden paths and external assets before browser launch', async t => {
  const { run, projectRoot } = setup(t)
  const base = { action: 'export', output: 'results', clips: ['walk'] }
  fs.writeFileSync(path.join(projectRoot, 'bad.gltf'), JSON.stringify({ asset: { version:'2.0' }, images: [{ uri: 'https://example.invalid/outside.png' }] }))
  fs.writeFileSync(path.join(projectRoot, 'mesh.gltf'), '{"asset":{"version":"2.0"}}')
  fs.writeFileSync(path.join(projectRoot, 'data.json'), '{"notAMove":true}')
  const cases = [
    [{ action: 'search', offset: -1 }, 'INVALID_OFFSET'],
    [{ action: 'search', character: 'hero.glb' }, 'INVALID_FIELD'],
    [{ action: 'inspect', output: 'no' }, 'INVALID_FIELD'],
    [{ ...base, script: 'unused' }, 'INVALID_FIELD'],
    [{ ...base, character: 'source.blend' }, 'CHARACTER_FORMAT'],
    [{ ...base, character: 'absent.glb' }, 'CHARACTER_MISSING'],
    [{ ...base, motion: 'absent.bvh', clips: undefined }, 'MOTION_MISSING'],
    [{ ...base, character: 'bad.gltf' }, 'EMBED_RESOURCES'],
    [{ ...base, character: 'mesh.gltf' }, 'SKIN_REQUIRED'],
    [{ ...base, character: 'hero.glb', rootMotion: true }, 'ROOT_MOTION_UNSUPPORTED'],
    [{ ...base, character: 'hero.glb', person: 'Athlete-male' }, 'INVALID_PERSON'],
    [{ ...base, clips: [] }, 'INVALID_CLIPS'],
    [{ ...base, clips: Array(13).fill('walk') }, 'INVALID_CLIPS'],
    [{ ...base, clips: undefined }, 'CLIPS_REQUIRED'],
    [{ ...base, character: '../secret.glb' }, 'INVALID_PATH'],
    [{ ...base, output: '../away' }, 'INVALID_PATH'],
    [{ ...base, output: '.git/hooks' }, 'INVALID_PATH'],
    [{ ...base, motion: 'x.bvh' }, 'INVALID_CLIPS'],
    [{ ...base, motion: 'data.json', clips: undefined }, 'MOTION_FORMAT']
  ]
  for (const [request, code] of cases) await assert.rejects(run(request), new RegExp('CRAYON_' + code))
  assert.deepEqual(fs.readdirSync(projectRoot).sort(), ['bad.gltf','data.json','mesh.gltf'])
})

test('Crayon writes only new outputs and rejects filesystem aliases, device paths and links', t => {
  const { projectRoot, toolRoot } = setup(t)
  assert.equal(siteAsset(toolRoot, 'app.js').toString(), app)
  for (const bad of ['../archive','existing/../archive','/absolute','A:/drive','\\\\host\\file','hidden/.ssh','NUL.txt','dir.','a:stream','out//x']) {
    assert.throws(() => outputDir(projectRoot, bad, true), /CRAYON_INVALID_PATH/)
  }
  assert.throws(() => siteAsset(toolRoot, '../package.json'), /CRAYON_INVALID_PATH/)
  const dest = outputDir(projectRoot, '检查/动作', true)
  assert.throws(() => saveNew(dest, '../escape.json', Buffer.from('{}')), /CRAYON_INVALID_OUTPUT_NAME/)
  assert.throws(() => outputDir(projectRoot, '检查/动作'), /CRAYON_OUTPUT_EXISTS/)
  const out = saveNew(dest, 'report.json', Buffer.from('{}'))
  assert.equal(out.bytes, 2)
  assert.throws(() => saveNew(dest, 'report.json', Buffer.from('bad')), /EEXIST/)
  assert.equal(readLocal(projectRoot, '检查/动作/report.json').toString(), '{}')
  const junction = path.join(projectRoot, 'redirect')
  fs.symlinkSync(toolRoot, junction, process.platform === 'win32' ? 'junction' : 'dir')
  try {
    assert.throws(() => readLocal(projectRoot, 'redirect/package.json'), /CRAYON_LINKED_DIRECTORY/)
    assert.throws(() => outputDir(projectRoot, 'redirect/out', true), /CRAYON_LINKED_DIRECTORY/)
  } finally { fs.unlinkSync(junction) }
  assert.equal(fs.existsSync(path.join(toolRoot, 'out')), false)
})

test('Crayon preserves human labels but gives engines stable unique names without mutating bone or curve data', () => {
  const moves = ['rb-m-wave-01', 'walk-slow', 'walk_slow', '2'].map((id, i) => ({ id, name: 'Wave, small', loop: i > 0 }))
  const names = stableMoves(moves).map(m => m.clipName)
  assert.deepEqual(names, ['rb_m_wave_01','walk_slow_loop','walk_slow_2_loop','clip_2_loop'])
  const custom = stableMoves(moves, '123456789abcdef')
  assert.equal(custom[0].name, 'Wave, small')
  assert.equal(custom[0].clipName, 'custom_123456789abc_1')
  assert.equal(custom[1].clipName, 'custom_123456789abc_2_loop')
  const json = JSON.stringify({ animations: moves, nodes: [{ name: 'mixamorig:Hips' }] })
  const chunk = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4)), data = Buffer.from([4,0,0,0,66,73,78,0,1,2,3,4])
  const glb = Buffer.concat([Buffer.alloc(20), chunk, data])
  glb.writeUInt32LE(chunk.length, 12)
  const context = { glb }
  assert.throws(() => nameAnimations.call(context, []), /CRAYON_MISSING_CLIP/)
  const n = nameAnimations.call(context, names)
  const out = Buffer.from(context.glb), end = 20 + out.readUInt32LE(12)
  assert.equal(n, out.readUInt32LE(8))
  assert.equal(end % 4, 0)
  assert.deepEqual(out.subarray(end), data)
  const doc = JSON.parse(out.subarray(20, end))
  assert.equal(doc.nodes[0].name, 'mixamorig:Hips')
  assert.deepEqual(doc.animations.map(c => c.name), names)
})
