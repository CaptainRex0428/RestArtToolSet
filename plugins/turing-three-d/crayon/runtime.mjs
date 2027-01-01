// Only the authorized host supplies roots and the live access check. No CLI, scripts or URLs.
import path from 'node:path'
import { library, resolveClips, search, stableMoves } from './library.mjs'
import { check, directory, digest, readLocal, outputDir, saveNew } from './files.mjs'
import { withEditor } from './browser.mjs'
import { receive, prepare, fitMotion, captureMotion, bake, nameAnimations, bytesAt } from './editor.mjs'
import { review } from './review.mjs'

const types = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' }
const fields = ['action','person','character','motion','clips','rootMotion','joints']
const validText = (x, max) => typeof x === 'string' && x.length <= max && x.trim().length > 0
const record = o => !!o && typeof o === 'object' && !Array.isArray(o)

function validate(r) {
  check(record(r) && ['search','inspect','preview','export'].includes(r.action), 'CRAYON_INVALID_ACTION')
  const allowed = r.action === 'search' ? ['action','query','offset'] : r.action === 'inspect' ? fields : [...fields, 'output']
  check(Object.keys(r).every(k => allowed.includes(k)), 'CRAYON_INVALID_FIELD')
  if (r.action === 'search') {
    check(r.query === undefined || typeof r.query === 'string' && r.query.length <= 256, 'CRAYON_INVALID_QUERY')
    check(r.offset === undefined || Number.isSafeInteger(r.offset) && r.offset >= 0, 'CRAYON_INVALID_OFFSET')
    return
  }
  if (r.person !== undefined) check(!r.character && validText(r.person, 24) &&
    /^(Athlete|Survivor|Agent|Mechanic)-(male|female)$/.test(r.person), 'CRAYON_INVALID_PERSON')
  if (r.character !== undefined) check(validText(r.character, 900) && /\.(glb|gltf|vrm|fbx)$/i.test(r.character), 'CRAYON_CHARACTER_FORMAT')
  if (r.motion !== undefined) check(validText(r.motion, 900) && /\.(json|bvh|glb|gltf|fbx|mp4|webm|mov|jpe?g|webp|png)$/i.test(r.motion), 'CRAYON_MOTION_FORMAT')
  if (r.rootMotion !== undefined) check(typeof r.rootMotion === 'boolean' && !(r.character && r.rootMotion), 'CRAYON_ROOT_MOTION_UNSUPPORTED')
  if (r.joints !== undefined) check(r.character && record(r.joints) && Object.keys(r.joints).length > 0 &&
    Object.keys(r.joints).length <= 52 && Object.entries(r.joints).every(([key, value]) =>
      /^[a-z][a-z_0-9]{0,32}$/.test(key) && !Object.hasOwn(Object.prototype, key) && validText(value, 200)), 'CRAYON_INVALID_JOINTS')
  if (r.clips !== undefined) check(!r.motion && Array.isArray(r.clips) && r.clips.length > 0 &&
    r.clips.length <= 12 && r.clips.every(id => validText(id, 128)), 'CRAYON_INVALID_CLIPS')
  check(r.motion || r.clips || r.action === 'inspect', 'CRAYON_CLIPS_REQUIRED')
  if (r.action !== 'inspect') check(validText(r.output, 900), 'CRAYON_INVALID_OUTPUT')
}

function json(bytes) {
  try { return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')) }
  catch { throw new Error('CRAYON_INVALID_JSON') }
}

function glb(bytes) {
  check(bytes.length >= 28 && bytes.toString('ascii', 0, 4) === 'glTF' && bytes.readUInt32LE(4) === 2 &&
    bytes.readUInt32LE(8) === bytes.length && bytes.readUInt32LE(16) === 0x4e4f534a, 'CRAYON_INVALID_GLB')
  const end = bytes.readUInt32LE(12) + 20
  check(end <= bytes.length && end % 4 === 0, 'CRAYON_INVALID_GLB')
  return json(bytes.subarray(20, end))
}

function input(root, key, name) {
  const ext = path.extname(name).slice(1).toLowerCase()
  let bytes
  try { bytes = readLocal(root, name, (ext === 'json' ? 8 : 128) * 1024 * 1024) }
  catch (err) {
    if (err.code === 'ENOENT') throw new Error(key === 'character' ? 'CRAYON_CHARACTER_MISSING' : 'CRAYON_MOTION_MISSING')
    if (err.code === 'EACCES' || err.code === 'EPERM') throw new Error('CRAYON_INPUT_UNREADABLE')
    throw err
  }
  check(bytes.toString('ascii', 0, 2) !== 'PK', 'CRAYON_ARCHIVE_UNSUPPORTED')
  if (['glb','vrm','gltf'].includes(ext)) {
    const doc = ext === 'gltf' ? json(bytes) : glb(bytes)
    check(doc.asset?.version === '2.0' && [...(doc.buffers || []), ...(doc.images || [])]
      .every(x => !x.uri || /^data:/i.test(x.uri)), 'CRAYON_EMBED_RESOURCES')
    if (key === 'character') check(doc.skins?.some(s => s.joints?.length) &&
      doc.nodes?.some(n => doc.skins[n.skin] && doc.meshes?.[n.mesh]?.primitives?.some(p =>
        Number.isInteger(p.attributes?.JOINTS_0) && Number.isInteger(p.attributes?.WEIGHTS_0))), 'CRAYON_SKIN_REQUIRED')
  }
  if (ext === 'json') check(json(bytes)?.kind === 'rigged-human-animation', 'CRAYON_MOTION_FORMAT')
  return { key, name: key + '.' + ext, bytes, media: types[ext], sha256: digest(bytes) }
}

const chunk = 384 * 1024
async function collect(page, key, size) {
  check(Number.isSafeInteger(size) && size > 0 && size <= 192 * 1024 * 1024, 'CRAYON_INVALID_SIZE')
  const bytes = Buffer.alloc(size)
  for (let i = 0; i < size; i += chunk) {
    const b = Buffer.from(await page(bytesAt, key, i, i + chunk), 'base64')
    check(b.length === Math.min(chunk, size - i), 'CRAYON_INCOMPLETE_RESULT')
    b.copy(bytes, i)
  }
  return bytes
}

export async function runCrayon({ projectRoot, toolRoot, request, authorize }) {
  const access = async () => check(typeof authorize === 'function' && await authorize() === true, 'CRAYON_NOT_AUTHORIZED')
  await access()
  const root = directory(projectRoot), tool = directory(toolRoot)
  const requestData = structuredClone(request)
  validate(requestData)
  const { action, query = '', offset = 0, clips, person, joints, rootMotion = false } = requestData
  const pkg = json(readLocal(tool, 'package.json', 65536))
  check(pkg.name === 'crayon-humans' && pkg.version === '0.1.0', 'CRAYON_VERSION_MISMATCH')
  const items = library(readLocal(tool, 'site/app.js').toString('utf8'), json(readLocal(tool, 'site/clips.json')), json(readLocal(tool, 'site/moves.json')))
  check(items.size === 2113, 'CRAYON_INCOMPLETE_LIBRARY')
  if (action === 'search') return search(items, query, offset)
  const write = action !== 'inspect'
  const output = requestData.output
  if (write) outputDir(root, output)
  const selected = requestData.motion ? [] : resolveClips(items, clips || ['idle-calm'])
  const inputs = ['character','motion'].filter(key => requestData[key]).map(key => input(root, key, requestData[key]))
  const motion = inputs.find(x => x.key === 'motion')
  const result = await withEditor(tool, async page => {
    for (const { key, name, bytes, media } of inputs) {
      for (let i = 0; i < bytes.length; i += chunk) {
        await page(receive, key, name, media || 'application/octet-stream', bytes.subarray(i, i + chunk).toString('base64'))
      }
    }
    const character = await page(prepare, { person, joints })
    const ids = motion ? await page(motion.media ? captureMotion : fitMotion) : selected.map(x => x.id)
    const baked = await page(bake, ids, rootMotion)
    const moves = stableMoves(baked.moves, motion?.sha256)
    const bytes = await page(nameAnimations, moves.map(c => c.clipName))
    const report = await page(review, moves, character.joints, write)
    check(report.clips.every((clip, i) => clip.name === moves[i].clipName), 'CRAYON_UNSTABLE_CLIP_NAME')
    const binary = await collect(page, 'glb', bytes), doc = glb(binary)
    check(doc.animations?.length === ids.length && doc.skins?.length && doc.meshes?.length &&
      doc.asset?.copyright?.includes('Made with Crayon Humans by Crayon'), 'CRAYON_INCOMPLETE_GLB')
    const jpeg = write ? await collect(page, 'jpeg', report.view.bytes) : null
    if (write) check(jpeg.readUInt16BE() === 0xffd8 && jpeg.readUInt16BE(jpeg.length - 2) === 0xffd9, 'CRAYON_INVALID_REVIEW')
    return { binary, jpeg, report: {
      tool: pkg.name, version: pkg.version, action, character, rootMotionRequested: rootMotion,
      inputs: inputs.map(({ key, sha256 }) => ({ key, sha256 })),
      source: motion ? moves.map(c => ({ ...c, source: 'project' })) : selected,
      ...report, glb: { bytes, sha256: digest(binary), saved: action === 'export' }
    } }
  })
  await access()
  const { report, binary, jpeg } = result
  if (!write) return report
  const credits = readLocal(tool, 'CREDITS.md', 65536)
  try {
    const dest = outputDir(directory(root), output, true)
    const files = [saveNew(dest, 'CREDITS.md', credits), saveNew(dest, 'review.jpg', jpeg)]
    if (action === 'export') files.push(saveNew(dest, 'character.glb', binary))
    // The review receipt is always written last. Never roll back by deleting an unfamiliar file.
    files.push(saveNew(dest, 'report.json', Buffer.from(JSON.stringify(report, null, 2) + '\n')))
    return { ...report, output, files }
  } catch (error) {
    if (error.code?.startsWith('CRAYON_')) throw error
    throw new Error('CRAYON_OUTPUT_INCOMPLETE')
  }
}
