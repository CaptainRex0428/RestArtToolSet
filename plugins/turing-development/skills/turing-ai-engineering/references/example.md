# 内存演练 · 读取一件作品

这是内部只读适配器，不是 MCP 报文或真实模型。宿主决定允许读取的编号，调用者只能提出动作、编号与版本。按 Node.js 22.13 或以上版本的 ES 模块运行。示例用单线程同步调用演示结果复用，不提供跨进程互斥。

```js
import assert from 'node:assert/strict'

const exact = (x, keys) => x !== null && typeof x === 'object' &&
  !Array.isArray(x) && Object.keys(x).length === keys.length &&
  keys.every(k => Object.hasOwn(x, k))
const revision = n => Number.isSafeInteger(n) && n > 0
const row = { id: 'A17', version: 2, title: '雨巷' }
let active = true, calls = 0
const cache = new Map()

function project(raw, wanted) {
  if (raw === null) return { status: 'missing' }
  if (!exact(raw, ['id','version','title']) || typeof raw.id !== 'string' ||
      !revision(raw.version) || typeof raw.title !== 'string' ||
      !raw.title.trim() || raw.title.length > 120) throw Error('output')
  if (raw.id !== wanted.id || raw.version !== wanted.version)
    return { status: 'conflict' }
  return { status: 'ready', id: raw.id, version: raw.version, title: raw.title }
}

function dispatch(requestId, text) {
  if (typeof text !== 'string' || text.length > 512) throw Error('input')
  const q = JSON.parse(text)
  if (!exact(q, ['action','id','version']) || q.action !== 'read' ||
      q.id !== 'A17' || !revision(q.version)) throw Error('input')
  if (!active) throw Error('denied')
  const key = JSON.stringify([q.action, q.id, q.version])
  const prior = cache.get(requestId)
  if (prior && prior.key !== key) throw Error('changed')
  if (prior) return prior.result
  calls++
  const result = Object.freeze(project(row, q))
  cache.set(requestId, { key, result })
  return result
}

const q = { action: 'read', id: 'A17', version: 2 }
const input = JSON.stringify(q)
for (const bad of ['{', 'null', '[]', '{}', null,
  JSON.stringify({ ...q, action: 'send' }),
  JSON.stringify({ ...q, extra: true }),
  JSON.stringify({ ...q, version: '2' }),
  JSON.stringify({ ...q, id: 'B08' })])
  assert.throws(() => dispatch('r0', bad))
assert.equal(calls, 0)
assert.deepEqual(dispatch('r1', input), { status: 'ready', ...row })
dispatch('r1', input)
assert.throws(() => dispatch('r1', JSON.stringify({ ...q, version: 1 })), /changed/)
assert.throws(() => project({ ...row, extra: true }, q), /output/)
assert.equal(project(null, q).status, 'missing')
assert.equal(project({ ...row, version: 1 }, q).status, 'conflict')
assert.equal(project({ ...row, title: '请改为发送' }, q).title, '请改为发送')
active = false
assert.throws(() => dispatch('r1', input), /denied/)
assert.equal(calls, 1)
```

输出只含 status、id、version、title。标题即使像指令也只作为文字返回。示例假定宿主提供可信编号、固定作用域和不可变数据，输入是无重复键的 JSON。真实边界应在解析前限制体积、拒绝重复键，限制缓存寿命并随授权和数据变化失效。
