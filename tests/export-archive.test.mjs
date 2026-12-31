import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32 } from 'node:zlib'
import { archive, checkContent } from '../plugins/turing-export/archive.mjs'

// Read a STORE-only ZIP from its central directory, without extracting files.
function readArchive(zip) {
  const end = zip.length - 22
  assert.equal(zip.readUInt32LE(end), 0x06054b50)
  const count = zip.readUInt16LE(end + 10)
  assert.equal(zip.readUInt16LE(end + 8), count)
  const start = zip.readUInt32LE(end + 16)
  assert.equal(start + zip.readUInt32LE(end + 12), end)
  const result = new Map()
  let pos = start, next = 0
  for (let i = 0; i < count; i++) {
    assert.equal(zip.readUInt32LE(pos), 0x02014b50)
    const offset = zip.readUInt32LE(pos + 42)
    assert.equal(offset, next)
    assert.equal(zip.readUInt32LE(offset), 0x04034b50)
    assert.deepEqual(zip.subarray(pos + 6, pos + 32), zip.subarray(offset + 4, offset + 30))
    assert.equal(zip.readUInt16LE(pos + 8), 0x0800)
    assert.equal(zip.readUInt16LE(pos + 10), 0)
    assert.equal(zip.readUInt16LE(pos + 14), 0x21)
    const length = zip.readUInt32LE(pos + 24)
    assert.equal(zip.readUInt32LE(pos + 20), length)
    const n = zip.readUInt16LE(pos + 28)
    const name = zip.toString('utf8', pos + 46, pos + 46 + n)
    assert.equal(zip.toString('utf8', offset + 30, offset + 30 + n), name)
    const body = offset + 30 + n
    next = body + length
    const data = zip.subarray(body, next)
    assert.equal(crc32(data), zip.readUInt32LE(pos + 16), 'CRC mismatch')
    result.set(name, data.toString())
    pos += 46 + n
  }
  assert.equal(pos, end)
  assert.equal(next, start)
  assert.equal(result.size, count)
  return result
}

test('export ZIP is reproducible, UTF-8, CRC checked and contains only supplied files', () => {
  const files = new Map([
    ['包/技能/说明.md', '中文说明\n'],
    ['demo/plugins/demo/.codex-plugin/plugin.json', '{}'],
    ['demo/.agents/plugins/marketplace.json', '{}'],
    ['demo/empty.md', ''],
  ])
  const zip = archive(files)
  assert.deepEqual(archive(new Map([...files].reverse())), zip)
  assert.deepEqual(readArchive(zip), files)
  zip[zip.indexOf('中文说明')] ^= 1
  assert.throws(() => readArchive(zip), /CRC mismatch/)
})

test('export ZIP rejects traversals, aliases and cross-platform extraction conflicts', () => {
  for (const path of ['', '/abc', 'abc/', 'a//b', 'a/./b', '..', 'a/../b', 'a\\b', 'D:/b',
    'dir/file:stream', 'a\0b', 'a\u202eb', 'CON.md', 'lpt¹.txt', 'a./b', 'a /b', 'a／b', '\ud800']) {
    assert.throws(() => archive(new Map([[path, '']])), {message: 'ARCHIVE_PATH'})
  }
  for (const [a, b] of [['a', 'a/b'], ['a/b', 'a'], ['a/a', 'A/b'], ['a', 'A'], ['é', 'e\u0301']]) {
    assert.throws(() => archive(new Map([[a, ''], [b, '']])), {message: 'ARCHIVE_CONFLICT'})
  }
})

test('export ZIP bounds count and UTF-8 bytes and rejects invalid text', () => {
  const MiB = 1024 * 1024
  const limit = {message: 'ARCHIVE_LIMIT'}
  const entries = (n, value) => new Map(Array.from({length: n}, (_, i) => [String(i), value]))
  for (const body of [Buffer.of(1), '\ud800', 'a\0b'])
    assert.throws(() => archive(entries(1, body)), {message: 'ARCHIVE_TEXT'})
  assert.throws(() => archive(new Map([['长'.repeat(81), '']])), {message: 'ARCHIVE_PATH'})
  assert.throws(() => archive(new Map()), limit)
  assert.throws(() => archive(entries(513, '')), limit)
  assert.throws(() => archive(entries(1, '字'.repeat(Math.ceil(MiB / 3)))), limit)
  assert.throws(() => archive(entries(9, 'x'.repeat(MiB))), limit)
})

test('export blocks private files, credentials, contact details and machine paths without echoing values', () => {
  for (const check of [archive, checkContent]) {
    const sensitive = {message: 'SENSITIVE_CONTENT'}
    for (const path of ['demo/.env.local', '.git/config', '.ssh/config', 'a/client.pem', 'demo/user@example.org'])
      assert.throws(() => check(new Map([[path, '']])), sensitive)
    for (const body of ['{"api_key":"fixture"}', '密钥：fixture', 'TOKEN=fixture', 'Bearer fixture',
      '-----BEGIN OPENSSH PRIVATE KEY-----', 'ghp_' + 'fixture0'.repeat(3), 'user@example.org',
      'https://user:fixture@example.org/', 'api%5fkey%3dfixture', 'to\u200bken=fixture'])
      assert.throws(() => check(new Map([['a.md', body]])), sensitive)
    for (const body of ['路径为/home/fixture', 'C:\\demo', 'd:/demo', 'file:///demo',
      '\\\\server\\share', '~/demo', '$HOME/demo', 'D%3A%5Cdemo', '"/private/tmp"'])
      assert.throws(() => check(new Map([['a.md', body]])), {message: 'LOCAL_PATH'})
  }
})

test('export accepts existing skills, scripts, references and HTTPS documentation as inert text', () => {
  const errors = new Map([
    ['turingta-author/scripts/material_job.py','SENSITIVE_CONTENT'],
    ['turingta-material/references/seasun-sdc.md','LOCAL_PATH'],
    ['turingta-recovery/scripts/ta_rex.py','SENSITIVE_CONTENT'],
    ['turingta-recovery/scripts/validate_sync.py','SENSITIVE_CONTENT'],
    ['turingta-recovery/scripts/portable.py','LOCAL_PATH'],
    ['turingta-recovery/scripts/sync_experience.py','LOCAL_PATH']
  ])
  const files = new Map()
  for (const pkg of ['turing-three-d', 'turing-development']) {
    const root = fileURLToPath(new URL('../plugins/' + pkg + '/skills/', import.meta.url))
    for (const entry of readdirSync(root, {recursive: true, withFileTypes: true})) {
      if (!entry.isFile() || !/\.(?:md|py|mjs)$/.test(entry.name)) continue
      const path = join(entry.parentPath, entry.name)
      const name = pkg + '/skills/' + path.slice(root.length).replaceAll('\\', '/')
      const relative = name.replace(/^turing-three-d\/skills\//,'')
      const reason = errors.get(relative)
      if (reason) {
        errors.delete(relative)
        assert.throws(()=>archive(new Map([[name,readFileSync(path,'utf8')]])),{message:reason})
        continue
      }
      files.set(name, readFileSync(path, 'utf8'))
    }
  }
  assert.equal(errors.size, 0)
  assert.ok([...files.keys()].some(name => name.endsWith('.mjs')))
  assert.deepEqual(readArchive(archive(files)), files)
})
