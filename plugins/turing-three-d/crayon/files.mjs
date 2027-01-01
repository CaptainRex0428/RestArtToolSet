import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export const check = (condition, code) => { if (!condition) throw Object.assign(new Error(code), { code }) }

export function directory(root) {
  check(typeof root === 'string' && path.isAbsolute(root) && !/^[\\/]{2}/.test(root), 'CRAYON_INVALID_ROOT')
  const abs = path.resolve(root)
  check(fs.lstatSync(abs).isDirectory() && !path.relative(abs, fs.realpathSync.native(abs)), 'CRAYON_LINKED_DIRECTORY')
  return abs
}

function parts(name) {
  check(typeof name === 'string' && name.length <= 900, 'CRAYON_INVALID_PATH')
  const xs = name.split(/[\\/]/)
  for (const x of xs) {
    check(x && !/^[. ]|[. ]$|[:*?"<>|\x00-\x1f]|^(?:con|prn|aux|nul|(?:com|lpt)[\d¹²³])(?:\.|$)/i.test(x), 'CRAYON_INVALID_PATH')
  }
  return xs
}

export function readLocal(root, name, limit = 192 * 1024 * 1024) {
  const xs = parts(name), last = xs.pop()
  for (const x of xs) root = directory(path.join(root, x))
  const file = path.join(root, last), prior = fs.lstatSync(file)
  check(prior.isFile() && prior.nlink === 1 && prior.size > 0 && prior.size <= limit &&
    !path.relative(file, fs.realpathSync.native(file)), 'CRAYON_INVALID_FILE')
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const current = fs.fstatSync(fd)
    check(prior.ino === current.ino && prior.dev === current.dev && prior.size === current.size, 'CRAYON_CHANGED_FILE')
    const bytes = Buffer.allocUnsafe(current.size)
    let n = 0
    while (n < bytes.length) {
      const got = fs.readSync(fd, bytes, n, bytes.length - n)
      check(got > 0, 'CRAYON_CHANGED_FILE')
      n += got
    }
    check(current.mtimeMs === fs.fstatSync(fd).mtimeMs, 'CRAYON_CHANGED_FILE')
    return bytes
  } finally { fs.closeSync(fd) }
}

export const siteAsset = (toolRoot, name) => readLocal(toolRoot, 'site/' + name)

export function outputDir(root, name, create = false) {
  const xs = parts(name)
  for (const [i, x] of xs.entries()) {
    root = path.join(root, x)
    const exists = fs.lstatSync(root, { throwIfNoEntry: false })
    if (!exists && !create) break
    check(!exists || i !== xs.length - 1, 'CRAYON_OUTPUT_EXISTS')
    if (!exists) fs.mkdirSync(root, { mode: 0o700 })
    directory(root)
  }
  return root
}

export function saveNew(dest, name, bytes) {
  check(['CREDITS.md', 'review.jpg', 'character.glb', 'report.json'].includes(name), 'CRAYON_INVALID_OUTPUT_NAME')
  fs.writeFileSync(path.join(directory(dest), name), bytes, { flag: 'wx', mode: 0o600 })
  const sha256 = digest(bytes)
  check(sha256 === digest(readLocal(dest, name, bytes.length)), 'CRAYON_WRITE_MISMATCH')
  return { name, bytes: bytes.length, sha256 }
}
