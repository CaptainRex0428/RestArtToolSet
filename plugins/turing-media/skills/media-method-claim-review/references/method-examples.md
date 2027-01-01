# 事实审查的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function reviewClaims(version, reviewed, inspected, claims) {
  const known = x => typeof x==='string' && !!x.trim()
  if (!known(version) || !claims.length || new Set(claims.map(c=>c.id)).size!==claims.length)
    throw Error('Version and unique claims required')
  const issues=[]
  if (reviewed!==version) issues.push({kind:'review-version',fix:'review changed claims'})
  if (inspected!==version) issues.push({kind:'unseen-output',fix:'check actual output'})
  for (const c of claims) {
    if (!known(c.id) || !known(c.owner)) throw Error('Missing claim id or owner')
    const flag = (kind,fix)=>issues.push({id:c.id,owner:c.owner,kind,fix})
    if (!known(c.anchor) || c.checked!==true) flag('source','locate primary evidence')
    if (c.current!==true) flag('date','confirm effective date')
    if (c.permitted!==true) flag('rights','clear use or remove')
    if (c.conflict!==false) flag('conflict','obtain documented resolution')
  }
  return {version,issues,stage:issues.length ? 'hold' : 'owner-review'}
}

const claim={id:'n',owner:'editor',anchor:'p8',checked:true,current:true,permitted:true,conflict:false}
const check=c=>reviewClaims('b','b','b',[c])
assert.equal(check(claim).stage,'owner-review')
assert.equal(reviewClaims('b','a','b',[claim]).issues[0].kind,'review-version')
assert.equal(reviewClaims('b','b','a',[claim]).issues[0].kind,'unseen-output')
assert.deepEqual(check({...claim,current:false,permitted:false,conflict:true}).issues.map(i=>i.kind),['date','rights','conflict'])
assert.throws(()=>reviewClaims('b','b','b',[]))
```
