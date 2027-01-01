# 交付版本审计的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function auditRelease(rows) {
  const key=s=>typeof s==='string' && !!s.trim()
  if (!rows.length) throw Error('Missing manifest')
  const groups=new Map(), archives=new Map()
  const location=value=>value.normalize('NFKC').trim()
  for(const r of rows)if(r.state==='history'&&key(r.archive)){
    const index=location(r.archive)
    archives.set(index,(archives.get(index)??0)+1)
  }
  for (const r of rows) {
    if (!key(r.id) || !key(r.version)) throw Error('Invalid identity')
    if (!groups.has(r.id)) groups.set(r.id,[])
    groups.get(r.id).push(r)
  }
  return [...groups].map(([id,list])=>{
    const now=list.filter(r=>r.state==='current'), issues=[], restore=[]
    if (now.length!==1) issues.push('current-count')
    if (new Set(list.map(r=>r.version)).size!==list.length) issues.push('duplicate-version')
    for (const r of list) {
      if (r.state==='draft') continue
      const flag=k=>issues.push(r.version+'-'+k)
      if (r.conflict!==false) flag('target')
      if (r.placeholder) flag('cloud')
      else if (r.readable!==true || !key(r.expected) || r.actual!==r.expected) flag('readback')
      if (r.state==='current') continue
      if (r.state!=='history' || !key(r.proof) || !key(r.original) || !key(r.archive) ||
          location(r.original)===location(r.archive) || archives.get(location(r.archive))!==1) flag('history')
      else restore.push({version:r.version,from:r.archive,to:r.original})
    }
    return {id,current:issues.length ? null : now[0].version,issues,restore:issues.length ? [] : restore}
  })
}

const live={id:'cover',version:'two',state:'current',expected:'d2',actual:'d2',readable:true,conflict:false}
const old={...live,version:'one',state:'history',proof:'receipt',original:'P',archive:'Q'}
const [ok]=auditRelease([live,old,{...live,version:'three',state:'draft'}])
assert.equal(ok.current,'two')
assert.deepEqual(ok.restore,[{version:'one',from:'Q',to:'P'}])
assert.equal(auditRelease([live,{...live,version:'four'}])[0].current,null)
assert.deepEqual(auditRelease([{...live,placeholder:true}])[0].issues,['two-cloud'])
assert.equal(auditRelease([live,{...old,proof:''}])[0].restore.length,0)
assert.throws(()=>auditRelease([]))
assert.equal(auditRelease([{...live,actual:'wrong'}])[0].current,null)
const repeated=auditRelease([live,old,{...live,id:'alt'},{...old,id:'alt',archive:' Ｑ '}])
assert.ok(repeated.length===2&&repeated.every(r=>r.current===null&&!r.restore.length))
```
