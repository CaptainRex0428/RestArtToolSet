import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { keeper } from '../plugins/turing-keeper/core.mjs'

const plugin = fileURLToPath(new URL('../plugins/turing-keeper/', import.meta.url))
const entry = join(plugin, 'keeper.mjs')
function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'turing-keeper-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const base = join(temp, 'state')
  const root = join(temp, '示例 workspace')
  const other = join(temp, 'second project')
  for (const dir of [root, other]) {
    mkdirSync(dir)
    writeFileSync(join(dir, 'notes.md'), 'one')
  }
  const run = (action, fields = {}) => keeper(action, { root, ...fields }, base)
  const record = { eventId: 'test-04', kind: 'test', summary: 'Local checks passed', evidence: ['notes.md'] }
  const send = (args, input, env = {}) => {
    const result = spawnSync(process.execPath, args, {
      cwd: other, input, encoding: 'utf8', timeout: 5000,
      env: { ...process.env, TURING_KEEPER_HOME: base, ...env }
    })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  return { base, root, other, run, record, send }
}

test('Keeper: exact project binding, preview, explicit consent, search, deduplication and pause', t => {
  const { base, root, other, run, record } = fixture(t)
  assert.deepEqual(run('status'), { bound: false })
  assert.throws(() => run('preview', record))
  assert.equal(existsSync(base), false)
  run('bind', { projectId: 'A' })
  assert.throws(() => run('bind', { projectId: 'B' }))
  const { previewId, expiresAt } = run('preview', record)
  const apply = { ...record, previewId, expiresAt, confirm: true }
  assert.equal(run('status').count, 0)
  assert.throws(() => run('apply', { ...apply, confirm: false }))
  assert.throws(() => run('apply', { ...apply, summary: 'Different' }))
  assert.throws(() => run('apply', { ...apply, expiresAt: 1 }))
  run('bind', { root: other, projectId: 'A' })
  assert.throws(() => run('apply', { ...apply, root: other }))
  assert.equal(run('apply', apply).status, 'saved')
  assert.equal(run('apply', apply).status, 'unchanged')
  assert.equal(run('preview', record).status, 'unchanged')
  assert.throws(() => run('preview', { ...record, kind: 'fix' }))
  assert.equal(run('query', { query: 'checks' }).matches, 1)
  assert.equal(run('query', { root: other }).count, 0)
  assert.equal(run('pause').paused, true)
  assert.throws(() => run('query'))
  assert.throws(() => run('preview', record))
  assert.equal(run('resume').paused, false)
  assert.equal(run('query').count, 1)
  assert.deepEqual(readdirSync(root), ['notes.md'])
  for (const name of readdirSync(base)) assert.ok(!readFileSync(join(base, name), 'utf8').includes('workspace'))
})

test('Keeper: reject stale evidence, revision changes, missing evidence and sensitive summaries', t => {
  const { run, root, record } = fixture(t)
  run('bind', { projectId: 'T' })
  const approval = () => ({ ...record, ...run('preview', record), confirm: true })
  const old = approval()
  run('pause')
  run('resume')
  assert.throws(() => run('apply', old))
  const changed = approval()
  writeFileSync(join(root, 'notes.md'), 'longer')
  assert.throws(() => run('apply', changed))
  for (const reference of ['../second project/notes.md', '.env', 'missing.md']) {
    assert.throws(() => run('preview', { ...record, evidence: [reference] }))
  }
  for (const summary of ['token=placeholder', 'person@example.test', 'first\nsecond', 'http://example.test']) {
    assert.throws(() => run('preview', { ...record, summary }))
  }
  assert.equal(run('query').count, 0)
})

test('Keeper: standalone CLI, private read-only hooks and stdio MCP handshake', t => {
  const { root, run, send, base } = fixture(t)
  const hook = JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd: root, prompt: 'private-message' })
  assert.equal(send([entry, 'hook'], hook), '')
  assert.ok(!existsSync(base))
  const binding = send([entry, 'bind'], JSON.stringify({ root, projectId: 'Y' }))
  assert.equal(JSON.parse(binding).bound, true)
  const notice = send([entry, 'hook'], hook)
  assert.equal(JSON.parse(notice).hookSpecificOutput.hookEventName, 'UserPromptSubmit')
  assert.ok(!notice.includes('private-message'))
  const manifest = JSON.parse(readFileSync(join(plugin, 'hooks/hooks.json'), 'utf8'))
  const windows = manifest.hooks.UserPromptSubmit[0].hooks[0].commandWindows
  const code = windows.match(/^node -e "(.+)" hook$/)[1]
  const cache = join(base, '插件 cache')
  mkdirSync(cache)
  for (const file of ['core.mjs', 'keeper.mjs']) copyFileSync(join(plugin, file), join(cache, file))
  assert.equal(send(['-e', code, 'hook'], hook, { PLUGIN_ROOT: cache }), notice)
  run('pause')
  assert.equal(send([entry, 'hook'], hook), '')
  const requests = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name: 'keeper_status', arguments: { root } } },
    { id: 4, method: 'tools/call', params: { name: 'keeper_query', arguments: { root } } }
  ]
  const lines = requests.map(r => JSON.stringify({ jsonrpc: '2.0', ...r })).join('\n')
  const replies = send([entry, 'mcp'], lines + '\n').split('\n').map(line => JSON.parse(line))
  assert.equal(replies.length, 4)
  assert.equal(replies[0].result.protocolVersion, '2025-06-18')
  assert.equal(replies[1].result.tools.length, 7)
  assert.equal(JSON.parse(replies[2].result.content[0].text).paused, true)
  assert.equal(replies[3].result.isError, true)
  for (const file of readdirSync(base).filter(x => x.endsWith('.json'))) {
    assert.ok(!readFileSync(join(base, file), 'utf8').includes('private-message'))
  }
})
