# 内存演练 · 旧请求最后返回

详情页先查 B08，又切到 A17 的第 2 版。第二个请求先成功，显示「雨巷」。此时旧请求无论成功还是失败都不能改写画面。下列示例只验证详情状态，用 Node.js 22.13 或以上版本按 ES 模块运行，不访问网络。

```js
import assert from 'node:assert/strict'

function detail() {
  let epoch = 0
  let view = { phase: 'idle' }
  return {
    read: () => view,
    leave() { epoch++; view = { phase: 'idle' } },
    async open(id, version, load) {
      const ticket = ++epoch
      view = { phase: 'loading' }
      try {
        const row = await load(id, version)
        if (ticket !== epoch) return
        if (row === null) {
          view = { phase: 'done', status: 'missing' }
          return
        }
        if (!row || typeof row.id !== 'string' ||
            !Number.isSafeInteger(row.version) || row.version < 1 ||
            typeof row.title !== 'string' || !row.title.trim()) throw Error('shape')
        view = row.id === id && row.version === version
          ? { phase: 'done', status: 'ready', id, version, title: row.title }
          : { phase: 'done', status: 'conflict' }
      } catch {
        if (ticket === epoch) view = { phase: 'failed' }
      }
    }
  }
}

const page = detail()
const item = { id: 'A17', version: 2, title: '雨巷' }
const show = () => page.open('A17', 2, () => item)
for (const fail of [false, true]) {
  const wait = Promise.withResolvers()
  const old = page.open('B08', 1, () => wait.promise)
  assert.deepEqual(page.read(), { phase: 'loading' })
  await show()
  if (fail) wait.reject(Error('late'))
  else wait.resolve({ id: 'B08', version: 1, title: '街角' })
  await old
  assert.deepEqual(page.read(), { phase: 'done', status: 'ready', ...item })
}
const late = Promise.withResolvers()
const earlier = page.open('B08', 1, () => late.promise)
const newer = page.open('A17', 2, () => Promise.reject(Error('offline')))
assert.deepEqual(page.read(), { phase: 'loading' })
await newer
assert.deepEqual(page.read(), { phase: 'failed' })
late.resolve({ id: 'B08', version: 1, title: '街角' })
await earlier
assert.deepEqual(page.read(), { phase: 'failed' })
await page.open('A17', 2, () => null)
assert.equal(page.read().status, 'missing')
await page.open('A17', 2, () => ({ ...item, version: 1 }))
assert.equal(page.read().status, 'conflict')
await page.open('A17', 2, () => ({}))
assert.equal(page.read().phase, 'failed')
await show()
assert.equal(page.read().status, 'ready')
const pending = show()
page.leave()
await pending
assert.equal(page.read().phase, 'idle')
```

示例中 null 只代表明确查无记录。真实适配器不得把异常转换为 null。每个独立详情区域应有自己的请求序号，避免无关操作互相取消。
