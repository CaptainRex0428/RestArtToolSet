# 网站本地验收的正反例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。示例使用合成数据，断言通过后仍须用[实际输入](./method.md)复核。

```js
import assert from 'node:assert/strict'

export function sitePlan({build,pages,sizes,checks,records}){
  if(typeof build!=='string'||!build.trim()||![pages,sizes,checks].every(a=>Array.isArray(a)&&a.length))throw Error('scope')
  const tasks=[],seen=new Set()
  for(const {path,expected,budget} of pages)for(const size of sizes)for(const check of checks){
    if(!/^\/(?!\/)/.test(path)||/[\x5c?#%\s]/.test(path)||path.split('/').some(v=>v==='..')||
       !Array.isArray(size)||size.length!==2||![...size].every(n=>Number.isSafeInteger(n)&&n>0)||
       !['layout','interaction','performance'].includes(check))throw Error('invalid scope')
    const key=JSON.stringify([build,path,...size,check])
    if(seen.has(key))throw Error('duplicate')
    seen.add(key)
    const hits=records.filter(r=>r.key===key)
    const row=hits[0]
    let status=hits.length>1?'conflict':'pending',metric
    if(hits.length===1&&row.evidence?.trim()){
      if(check==='layout'&&Number.isFinite(row.overflow)&&row.overflow>=0)status=row.overflow===0?'pass':'fail'
      if(check==='interaction'&&expected?.trim()&&typeof row.observed==='string')status=expected===row.observed?'pass':'fail'
      if(check==='performance'&&Number.isFinite(budget)&&budget>0&&Array.isArray(row.times)&&row.times.length>=3&&
          [...row.times].every(n=>Number.isFinite(n)&&n>0)){
        const t=[...row.times].sort((a,b)=>a-b)
        metric=(t[Math.floor((t.length-1)/2)]+t[Math.floor(t.length/2)])/2
        status=metric<=budget?'pass':'fail'
      }
    }
    tasks.push({key,path,size,check,status,metric})
  }
  return tasks
}

const d={build:'b',pages:[{path:'/home',expected:'open',budget:200}],sizes:[[360,800]],checks:['performance'],records:[]}
const [entry]=sitePlan(d)
assert.equal(entry.status,'pending')
const row={key:entry.key,evidence:'sample',times:[201,210,100]}
assert.equal(sitePlan({...d,records:[row]})[0].status,'fail')
assert.equal(sitePlan({...d,records:[{...row,times:[100,200,300]}]})[0].status,'pass')
assert.equal(sitePlan({...d,checks:['layout','interaction']}).length,2)
assert.throws(()=>sitePlan({...d,pages:[{path:'//other'}]}))
assert.throws(()=>sitePlan({...d,build:' '}))
```
