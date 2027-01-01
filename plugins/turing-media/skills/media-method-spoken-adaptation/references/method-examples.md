# 口播时长的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function spokenVariants(rate, required, versions) {
  const text=s=>typeof s==='string' && !!s.trim()
  if (!Number.isFinite(rate) || rate<=0 || !versions.length || !required.every(text) ||
      new Set(versions.map(v=>v.channel)).size!==versions.length) throw Error('Invalid scope')
  const seen=new Set()
  return versions.map(v=>{
    const {channel,audience,opening,limit,pauses,units,measured,claims,allowed}=v
    if (![channel,audience,opening].every(text) || !Number.isFinite(limit) || limit<=0 ||
        !Number.isFinite(pauses) || pauses<0 || !Number.isSafeInteger(units) || units<=0 ||
        !Array.isArray(claims) || !claims.every(text) || !Array.isArray(allowed) ||
        !allowed.every(text) || (measured!=null && (!Number.isFinite(measured) || measured<=pauses)))
      throw Error('Invalid variant')
    const estimate=units/rate+pauses, seconds=measured ?? estimate
    const missing=required.filter(id=>!claims.includes(id))
    const denied=claims.filter(id=>!allowed.includes(id))
    const repeat=seen.has(opening.trim())
    seen.add(opening.trim())
    const over=Math.max(0,seconds-limit)
    const stage=missing.length || denied.length || repeat || over>0 ? 'revise' :
      measured==null ? 'read-aloud' : 'listen'
    return {channel,estimate,seconds,over,budget:Math.max(0,Math.floor((limit-pauses)*rate)),
      missing,denied,repeat,stage}
  })
}

const v={channel:'a',audience:'new',opening:'why',limit:12,pauses:2,units:40,claims:['f'],allowed:['f']}
const run=r=>spokenVariants(4,['f'],[r])[0]
assert.equal(run(v).estimate,12)
assert.equal(run(v).stage,'read-aloud')
assert.equal(run({...v,measured:12}).stage,'listen')
assert.equal(run({...v,measured:13}).over,1)
assert.deepEqual(run({...v,allowed:[]}).denied,['f'])
assert.equal(spokenVariants(4,['f'],[v,{...v,channel:'b'}])[1].repeat,true)
assert.throws(()=>spokenVariants(0,[],[v]))
for(const measured of [1,2])assert.throws(()=>run({...v,measured}))
```
