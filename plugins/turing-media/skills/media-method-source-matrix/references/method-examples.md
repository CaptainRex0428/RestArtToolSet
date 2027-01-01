# 来源矩阵的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function assignSources(records, jobs) {
  const word = s => typeof s === 'string' && !!s.trim()
  if (!jobs.length || !records.length || records.some(r=>!word(r.id)) ||
      new Set(records.map(r=>r.id)).size !== records.length) throw Error('Invalid source set')
  return jobs.map(({channel,purpose,question}) => {
    if (![channel,purpose,question].every(word)) throw Error('Incomplete job')
    const use=[], hold=[], deny=[]
    for (const r of records) {
      const grants = (r.grants ?? []).filter(g=>g.channel===channel && g.purpose===purpose)
      if (r.banned || grants.some(g=>g.allow===false)) {
        deny.push(r.id)
        continue
      }
      const reasons=[]
      if (!word(r.anchor) || r.checked!==true) reasons.push('evidence')
      if (r.current!==true) reasons.push('date')
      if (r.conflict!==false) reasons.push('conflict')
      if (!grants.length || grants.some(g=>g.allow!==true)) reasons.push('permission')
      if (reasons.length) hold.push({id:r.id,reasons})
      else use.push({id:r.id,anchor:r.anchor})
    }
    return {channel,purpose,question,use,hold,deny}
  })
}

const job={channel:'letter',purpose:'body',question:'why'}
const image={id:'I',anchor:'p4',checked:true,current:true,conflict:false,
  grants:[{...job,allow:true},{...job,purpose:'cover',allow:false}]}
const [one,two,three]=assignSources([image],[job,{...job,purpose:'cover'},{...job,channel:'poster'}])
assert.deepEqual(one.use,[{id:'I',anchor:'p4'}])
assert.deepEqual(two.deny,['I'])
assert.deepEqual(three.hold[0].reasons,['permission'])
assert.equal(assignSources([{...image,conflict:true}],[job])[0].use.length,0)
assert.throws(()=>assignSources([image,image],[job]))
```
