# 项目交接的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function handoffDiff(before,after) {
  const text=s=>typeof s==='string' && !!s.trim()
  function index(rows) {
    const m=new Map()
    for (const r of rows) {
      if (!text(r.id) || m.has(r.id) || !text(r.owner) || !text(r.next))
        throw Error('Ambiguous handoff')
      m.set(r.id,r)
    }
    return m
  }
  const a=index(before), b=index(after), changes=[]
  let unchanged=0
  for (const id of new Set([...a.keys(),...b.keys()])) {
    const old=a.get(id), now=b.get(id), row=now ?? old
    const verified=!!now && text(now.digest) && now.tested===now.digest &&
      now.passed===true && text(now.ref)
    const kind=!now ? 'missing' : !old ? 'new' : old.digest!==now.digest ? 'changed' :
      !verified ? 'recheck' : ['tested','passed','ref','owner','next'].some(k=>old[k]!==now[k]) ?
      'record-update' : 'same'
    if (kind==='same') unchanged++
    else changes.push({id,kind,verified,previous:old?.digest ?? null,current:now?.digest ?? null,
      ref:row.ref ?? null,owner:row.owner,next:!now ? 'locate' : verified ? row.next : 'verify'})
  }
  return {unchanged,changes:changes.sort((x,y)=>Number(x.verified)-Number(y.verified))}
}

const base={id:'doc',owner:'author',next:'inspect',digest:'v1',tested:'v1',passed:true,ref:'r1'}
assert.equal(handoffDiff([base],[base]).unchanged,1)
assert.equal(handoffDiff([base],[{...base,digest:'v2'}]).changes[0].verified,false)
assert.equal(handoffDiff([base],[]).changes[0].kind,'missing')
assert.equal(handoffDiff([],[base]).changes[0].kind,'new')
assert.equal(handoffDiff([base],[{...base,ref:null}]).changes[0].next,'verify')
assert.throws(()=>handoffDiff([],[base,base]))
assert.equal(handoffDiff([base],[{...base,tested:'old',passed:true}]).changes[0].kind,'recheck')
```
