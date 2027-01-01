# 流程例外的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function exceptionPlan(steps, available) {
  const text=s=>typeof s==='string' && !!s.trim()
  if (!Array.isArray(available) || ![...available].every(text) || !steps.length || new Set(steps.map(s=>s.id)).size!==steps.length ||
      steps.some(s=>!text(s.id) || !text(s.owner) || !Array.isArray(s.keys) ||
        !s.keys.every(text) || !['routine','controlled'].includes(s.risk) ||
        !['new','done','unknown','failed'].includes(s.state))) throw Error('Unclear procedure')
  const facts=new Set(available), completed=[]
  for (const s of steps) {
    const missing=s.keys.filter(k=>!facts.has(k))
    const result=reason=>({id:s.id,owner:s.owner,reason,missing,completed})
    if (s.state==='unknown' || (s.state!=='done' && s.receipt!=null) ||
        (s.state==='done' && (!text(s.receipt) || s.receiptVerified!==true))) return result('reconcile')
    if (s.exception || s.state==='failed') return result('escalate')
    if (missing.length) return result('missing')
    if (s.risk==='controlled' && s.approved!==true) return result('approval')
    if (s.state==='new') return result('ready-for-review')
    completed.push(s.id)
  }
  return {reason:'complete',completed}
}

const before={id:'check',owner:'lead',risk:'routine',keys:[],state:'done',receipt:'r1',receiptVerified:true}
const next={id:'transfer',owner:'reviewer',risk:'controlled',keys:['scope'],state:'new'}
const run=x=>exceptionPlan([before,x],['scope'])
assert.equal(run(next).reason,'approval')
assert.equal(run({...next,approved:true}).reason,'ready-for-review')
assert.equal(run({...next,state:'unknown'}).reason,'reconcile')
assert.equal(run({...next,exception:'changed'}).reason,'escalate')
assert.equal(exceptionPlan([next],[]).reason,'missing')
assert.throws(()=>exceptionPlan([before,before],[]))
assert.equal(run({...next,receipt:'r2'}).reason,'reconcile')
assert.equal(exceptionPlan([{...before,receiptVerified:false}],[]).reason,'reconcile')
assert.throws(()=>exceptionPlan([next],'scope'))
assert.throws(()=>exceptionPlan([next],[' ']))
```
