# 内存演练 · 批量登记离线作品

只在编号未被占用时新增记录。输入为已校验且按编号排重的快照，单个进程用 Map 模拟目标与待查回执。用 Node.js 22.13 或以上版本按 ES 模块运行，不读写磁盘，不创建任务。

```js
import assert from 'node:assert/strict'

const a = { id: 'A17', version: 2, title: '雨巷' }
const b = { id: 'B08', version: 1, title: '街角' }
const c = { id: 'C04', version: 1, title: '河岸' }
const target = new Map(), uncertain = new Set()
const same = (x,y) => x.id === y.id && x.version === y.version && x.title === y.title
function inspect(x) {
  if (uncertain.has(x.id)) return 'verify'
  if (!target.has(x.id)) return 'insert'
  return same(x, target.get(x.id)) ? 'skip' : 'conflict'
}
function plan(rows) {
  const ids = new Set()
  return rows.map(x => {
    if (ids.has(x.id)) throw Error('duplicate')
    ids.add(x.id)
    return Object.freeze({ item: Object.freeze({ ...x }), action: inspect(x) })
  })
}
let allowed = true
function apply(p, fault = 'none') {
  if (!allowed) return 'denied'
  const x = p.item
  const now = inspect(x)
  if (now !== 'insert') return now
  if (p.action !== 'insert') return 'replan'
  if (fault === 'before') return 'not-run'
  target.set(x.id, x)
  if (fault === 'lost') {
    uncertain.add(x.id)
    return 'unknown'
  }
  return 'added'
}

const batch = plan([a,b,c])
assert.equal(target.size, 0)
assert.throws(() => plan([a,a]), /duplicate/)
assert.equal(apply(batch[0]), 'added')
assert.equal(apply(batch[1], 'before'), 'not-run')
assert.equal(apply(batch[2], 'lost'), 'unknown')
assert.deepEqual(plan([a,b,c]).map(p=>p.action), ['skip','insert','verify'])
assert.equal(apply(batch[2]), 'verify')
assert(same(c,target.get(c.id)))
uncertain.delete(c.id)
assert.equal(apply(plan([b])[0]), 'added')
const again = plan([a,b,c]).map(p=>apply(p))
assert.deepEqual(again, ['skip','skip','skip'])
assert.equal(target.size, 3)
assert.equal(inspect({ ...a, title: '异文' }), 'conflict')
assert.equal(inspect({ ...a, version: 3 }), 'conflict')

const [pending] = plan([{ ...a, id: 'D12' }])
allowed = false
assert.equal(apply(pending), 'denied')
allowed = true
target.set('D12', { ...pending.item, title: '另一进程已写入' })
assert.equal(apply(pending), 'conflict')
assert.equal(target.get('D12').title, '另一进程已写入')
```

第一轮确认新增 1 条，另有 1 条确认未执行、1 条结果未知。模拟目标只有本次写入，核对 C04 完整内容后才解除待查状态。补做 B08 后共 3 条，整批重跑新增 0 条。最后单独演示撤权和目标被占，不能用内存复查代替生产环境的原子写入。
