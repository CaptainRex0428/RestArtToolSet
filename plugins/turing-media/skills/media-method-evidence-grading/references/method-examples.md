# 样本证据分级的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function gradeEvidence({scope,metric,delta,batches},rows) {
  const text=s=>typeof s==='string' && !!s.trim()
  if (!text(scope) || !text(metric) || !Number.isFinite(delta) || delta<=0 ||
      !Number.isSafeInteger(batches) || batches<2) throw Error('Invalid comparison rule')
  const values=new Map(), excluded=[], pending=[], counter=[]
  rows.forEach((r,i)=>{
    if (!text(r.scope) || !text(r.metric)) return pending.push(i)
    if (r.scope!==scope || r.metric!==metric) return excluded.push(i)
    if (!text(r.batch) || !text(r.anchor) || r.current!==true || r.checked!==true ||
        r.comparable!==true || !Number.isFinite(r.lift)) return pending.push(i)
    const batch=r.batch.normalize('NFKC').trim()
    if (values.has(batch) && values.get(batch)!==r.lift) return pending.push(i)
    values.set(batch,r.lift)
  })
  for (const [id,lift] of values) if (lift<delta) counter.push(id)
  const count=values.size
  const grade=!count || pending.length ? 'review' : counter.length ? 'counterexample' :
    count<batches ? 'hypothesis' : 'repeated-in-scope'
  return {grade,count,counter,pending,excluded}
}

const rule={scope:'group-a',metric:'finish',delta:2,batches:2}
const a={...rule,batch:'one',anchor:'row1',current:true,checked:true,comparable:true,lift:3}
const b={...a,batch:'two',anchor:'row2'}
assert.equal(gradeEvidence(rule,[a,b]).grade,'repeated-in-scope')
assert.equal(gradeEvidence(rule,[a,a]).grade,'hypothesis')
assert.deepEqual(gradeEvidence(rule,[a,{...b,lift:0}]).counter,['two'])
assert.equal(gradeEvidence(rule,[a,b,{...a,lift:9}]).grade,'review')
assert.throws(()=>gradeEvidence({...rule,batches:1},[a]))
assert.equal(gradeEvidence(rule,[a,{...a,batch:'one '}]).grade,'hypothesis')
```
