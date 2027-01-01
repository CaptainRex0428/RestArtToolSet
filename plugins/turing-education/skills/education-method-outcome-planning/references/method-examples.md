# 课程目标与课时安排的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function planOutcomes(budget, goals, events) {
  const text = s => typeof s === 'string' && s.trim().length > 0
  const ids = rows => new Set(rows.map(r => r.id))
  if (!Number.isSafeInteger(budget) || budget < 1 || !goals.length ||
      goals.some(g => !text(g.id) || !text(g.action)) || ids(goals).size !== goals.length ||
      ids(events).size !== events.length) throw Error('Invalid plan or duplicate id')
  let total = 0
  const allowed = ids(goals)
  for (const e of events) {
    if (!text(e.id) || !['teach','practice','assess','feedback','break'].includes(e.kind) ||
        !Number.isSafeInteger(e.minutes) || e.minutes < 1 || !Array.isArray(e.goals) ||
        (e.kind !== 'break' && !e.goals.length) || e.goals.some(id => !allowed.has(id)))
      throw Error('Invalid event')
    total += e.minutes
  }
  if (!Number.isSafeInteger(total)) throw Error('Time overflow')
  const gaps = []
  const coverage = goals.map(g => {
    const practice = [], assessment = []
    for (const e of events.filter(e => e.goals.includes(g.id))) {
      if (e.kind === 'practice') practice.push(e.id)
      if (e.kind === 'assess' && practice.length && text(e.evidence)) assessment.push(e.id)
    }
    if (!text(g.criterion)) gaps.push([g.id,'criterion'])
    if (!practice.length) gaps.push([g.id,'practice'])
    if (!assessment.length) gaps.push([g.id,'assessment'])
    return {id:g.id, practice, assessment}
  })
  return {order:events.map(e=>e.id),coverage,total,remaining:budget-total,gaps,ready:total<=budget && !gaps.length}
}

const goals = ['a','b'].map(id=>({id,action:'compare',criterion:'two differences'}))
const p = {id:'p',kind:'practice',goals:['a','b'],minutes:10}
const q = {...p,id:'q',kind:'assess',minutes:5,evidence:'marked sketch'}
assert.equal(planOutcomes(15,goals,[p,q]).ready,true)
assert.equal(planOutcomes(14,goals,[p,q]).remaining,-1)
assert.equal(planOutcomes(15,goals,[q,p]).gaps.length,2)
assert.equal(planOutcomes(15,goals,[p,{...q,evidence:''}]).ready,false)
assert.throws(()=>planOutcomes(15,goals,[p,p]))
```
