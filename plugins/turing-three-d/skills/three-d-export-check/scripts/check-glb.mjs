// Offline triage of ordinary glTF 2.0 mesh declarations. Never open a URI,
// load a plug-in or treat a clean result as a complete glTF validation.
import { pathToFileURL } from 'node:url'

const MiB = 1024 * 1024
const inputLimit = 128 * MiB
function requireGlb(ok, code) {
  if (!ok) throw new Error(code)
}
const uint = value => Number.isSafeInteger(value) && value >= 0
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
function list(value) {
  if (value === undefined) return []
  requireGlb(Array.isArray(value), 'EXPECTED_LIST')
  return value
}
function at(values, index, code) {
  requireGlb(uint(index) && index < values.length && record(values[index]), code)
  return values[index]
}
function unpack(bytes) {
  requireGlb(bytes instanceof Uint8Array && bytes.length <= inputLimit, 'INVALID_INPUT_OR_SIZE')
  const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  requireGlb(input.length >= 20 && input.readUInt32LE(0) === 0x46546c67, 'GLB_MAGIC')
  requireGlb(input.readUInt32LE(4) === 2, 'GLB_VERSION')
  requireGlb(input.readUInt32LE(8) === input.length, 'GLB_LENGTH')
  let doc, bin
  for (let offset = 12, n = 0; offset < input.length; n++) {
    requireGlb(offset + 8 <= input.length, 'CHUNK_HEADER')
    const length = input.readUInt32LE(offset)
    const type = input.readUInt32LE(offset + 4)
    offset += 8
    requireGlb(length % 4 === 0 && offset + length <= input.length, 'CHUNK_SIZE')
    const data = input.subarray(offset, offset + length)
    if (n === 0) {
      requireGlb(type === 0x4e4f534a && length <= 8 * MiB, 'JSON_CHUNK')
      try {
        doc = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(data))
      } catch { throw new Error('INVALID_JSON') }
    } else if (type === 0x004e4942) {
      requireGlb(n === 1 && !bin, 'BIN_ORDER')
      bin = data
    } else requireGlb(type !== 0x4e4f534a, 'JSON_ORDER')
    offset += length
  }
  requireGlb(record(doc) && doc.asset?.version === '2.0', 'ASSET_VERSION')
  return {doc, bin}
}

function countScene(doc, triangles) {
  const nodes = list(doc.nodes)
  const parents = new Set()
  for (const node of nodes) {
    requireGlb(record(node), 'NODE')
    if (node.mesh !== undefined) requireGlb(uint(node.mesh) && node.mesh < triangles.length, 'MESH_REF')
    for (const child of list(node.children)) {
      at(nodes, child, 'NODE_REF')
      requireGlb(!parents.has(child), 'NODE_MULTIPLE_PARENTS')
      parents.add(child)
    }
  }
  const totals = new Map()
  const roots = nodes.map((_, i) => i).filter(i => !parents.has(i))
  const stack = [...roots]
  while (stack.length) {
    const i = stack.pop()
    const node = nodes[i]
    totals.set(i, node.mesh === undefined ? 0 : triangles[node.mesh])
    for (const child of list(node.children)) stack.push(child)
  }
  requireGlb(totals.size === nodes.length, 'NODE_CYCLE')
  // Traverse backwards so individual child sums are ready before their parents.
  for (const id of [...totals.keys()].reverse()) {
    let sum = totals.get(id)
    for (const child of list(nodes[id].children)) sum += totals.get(child)
    requireGlb(Number.isSafeInteger(sum), 'COUNT_OVERFLOW')
    totals.set(id, sum)
  }
  const counts = list(doc.scenes).map(scene => {
    requireGlb(record(scene), 'SCENE')
    const ids = list(scene.nodes)
    requireGlb(new Set(ids).size === ids.length && ids.every(i => !parents.has(i) && totals.has(i)), 'SCENE_ROOT')
    return ids.reduce((sum, i) => sum + totals.get(i), 0)
  })
  if (doc.scene === undefined) return null
  requireGlb(uint(doc.scene) && doc.scene < counts.length, 'SCENE_REF')
  return counts[doc.scene]
}

export function inspectGlb(bytes, {maxTriangles} = {}) {
  requireGlb(maxTriangles === undefined || uint(maxTriangles), 'INVALID_BUDGET')
  const {doc, bin} = unpack(bytes)
  const issues = new Set()
  const extensions = list(doc.extensionsUsed)
  requireGlb(!extensions.some(name => ['KHR_draco_mesh_compression','EXT_meshopt_compression',
    'KHR_meshopt_compression','KHR_mesh_quantization'].includes(name)), 'GEOMETRY_EXTENSION_UNSUPPORTED')
  if (extensions.length || list(doc.extensionsRequired).length) issues.add('REVIEW_EXTENSIONS')
  const buffers = list(doc.buffers)
  const views = list(doc.bufferViews)
  const accessors = list(doc.accessors)
  const images = list(doc.images)
  const materials = list(doc.materials)
  let externalResources = 0
  function address(uri) {
    requireGlb(typeof uri === 'string' && uri.length, 'RESOURCE_URI')
    if (!/^data:/i.test(uri)) externalResources++
  }
  if (bin) requireGlb(buffers.length && buffers[0]?.uri === undefined, 'BIN_DECLARATION')
  buffers.forEach((buffer, index) => {
    requireGlb(record(buffer) && uint(buffer.byteLength) && buffer.byteLength, 'BUFFER_LENGTH')
    if (buffer.uri !== undefined) address(buffer.uri)
    else requireGlb(index === 0 && bin && bin.length >= buffer.byteLength &&
      bin.length - buffer.byteLength <= 3, 'BIN_SIZE')
  })
  for (const view of views) {
    const buffer = at(buffers, view?.buffer, 'BUFFER_REF')
    const start = view.byteOffset ?? 0
    requireGlb(uint(start) && uint(view.byteLength) && view.byteLength &&
      start + view.byteLength <= buffer.byteLength, 'VIEW_BOUNDS')
    if (view.byteStride !== undefined)
      requireGlb(uint(view.byteStride) && view.byteStride >= 4 && view.byteStride <= 252 &&
        view.byteStride % 4 === 0, 'VIEW_STRIDE')
  }
  for (const image of images) {
    requireGlb(record(image) && (image.uri === undefined) !== (image.bufferView === undefined), 'IMAGE_SOURCE')
    if (image.uri !== undefined) address(image.uri)
    else {
      at(views, image.bufferView, 'IMAGE_VIEW')
      requireGlb(typeof image.mimeType === 'string' && image.mimeType.length, 'IMAGE_TYPE')
    }
  }
  if (externalResources) issues.add('EXTERNAL_RESOURCES')

  const indexCache = new Map()
  let examinedIndexBytes = 0
  function geometry(id, position) {
    const a = at(accessors, id, 'ACCESSOR_REF')
    requireGlb(!a.sparse && a.bufferView !== undefined, 'SPARSE_OR_IMPLICIT_UNSUPPORTED')
    const view = at(views, a.bufferView, 'VIEW_REF')
    requireGlb(view.buffer === 0 && bin, 'EXTERNAL_GEOMETRY_UNSUPPORTED')
    const size = position ? 12 : ({5121:1,5123:2,5125:4})[a.componentType]
    requireGlb(position ? a.componentType === 5126 && a.type === 'VEC3' :
      Number.isInteger(a.componentType) && size && a.type === 'SCALAR' && view.byteStride === undefined,
    'GEOMETRY_TYPE')
    const stride = view.byteStride ?? size
    const offset = a.byteOffset ?? 0
    const start = (view.byteOffset ?? 0) + offset
    const alignment = position ? 4 : size
    requireGlb(uint(a.count) && a.count && uint(offset) && offset % alignment === 0 &&
      start % alignment === 0 && stride >= size &&
      offset + (a.count - 1) * stride + size <= view.byteLength, 'ACCESSOR_BOUNDS')
    if (!position && !indexCache.has(id)) {
      // Bound work even if multiple accessors alias the same binary slice.
      examinedIndexBytes += a.count * size
      requireGlb(examinedIndexBytes <= inputLimit, 'INDEX_SCAN_LIMIT')
      let maximum = 0
      for (let i = 0; i < a.count; i++)
        maximum = Math.max(maximum, bin.readUIntLE(start + i * size, size))
      indexCache.set(id, maximum)
    }
    return a.count
  }
  let primitiveCount = 0
  const triangles = list(doc.meshes).map(mesh => {
    const primitives = list(mesh?.primitives)
    requireGlb(primitives.length, 'EMPTY_MESH')
    let total = 0
    for (const primitive of primitives) {
      primitiveCount++
      requireGlb(record(primitive?.attributes), 'PRIMITIVE_ATTRIBUTES')
      const vertices = geometry(primitive.attributes.POSITION, true)
      if (primitive.material !== undefined) at(materials, primitive.material, 'MATERIAL_REF')
      const indexed = primitive.indices !== undefined
      const count = indexed ? geometry(primitive.indices, false) : vertices
      if (indexed) requireGlb(indexCache.get(primitive.indices) < vertices, 'INDEX_OUT_OF_RANGE')
      const mode = primitive.mode ?? 4
      requireGlb(uint(mode) && mode <= 6, 'PRIMITIVE_MODE')
      if (mode === 4) {
        requireGlb(count % 3 === 0, 'TRIANGLE_ARITY')
        total += count / 3
      } else if (mode > 4) {
        requireGlb(count >= 3, 'TRIANGLE_ARITY')
        total += count - 2
      }
    }
    return total
  })
  const meshTriangles = triangles.reduce((sum, n) => sum + n, 0)
  const sceneTriangles = countScene(doc, triangles)
  if (!meshTriangles) issues.add('NO_TRIANGLES')
  if (sceneTriangles === null) issues.add('NO_DEFAULT_SCENE')
  if (sceneTriangles === 0 && meshTriangles) issues.add('EMPTY_DEFAULT_SCENE')
  if (maxTriangles !== undefined && meshTriangles > maxTriangles) issues.add('OVER_BUDGET')
  return {meshes:triangles.length, primitiveCount, meshTriangles, sceneTriangles,
    materials:materials.length, images:images.length, externalResources, issues:[...issues]}
}

async function main(args) {
  requireGlb(!args.length || (args.length === 2 && args[0] === '--max-triangles' &&
    /^\d+$/.test(args[1])), 'INVALID_ARGUMENTS')
  requireGlb(!process.stdin.isTTY, 'BINARY_STDIN_REQUIRED')
  let size = 0
  const chunks = []
  for await (const part of process.stdin) {
    size += part.length
    requireGlb(size <= inputLimit, 'INPUT_TOO_LARGE')
    chunks.push(part)
  }
  return inspectGlb(Buffer.concat(chunks), args.length ? {maxTriangles:Number(args[1])} : {})
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await main(process.argv.slice(2))
    console.log(JSON.stringify(result))
    process.exitCode = result.issues.length ? 1 : 0
  } catch (e) {
    console.error(JSON.stringify({error:/^[A-Z_]+$/.test(e.message) ? e.message : 'INVALID_DATA'}))
    process.exitCode = 2
  }
}
