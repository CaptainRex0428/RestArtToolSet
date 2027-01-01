# AI 分段计费审批的正反例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。示例使用合成数据，断言通过后仍须用[实际输入](./method.md)复核。

```js
import assert from 'node:assert/strict'

export function stageBudget(job,grant,now){
  const integer=n=>Number.isSafeInteger(n)&&n>=0
  const text=s=>typeof s==='string'&&s.trim()===s&&!!s
  if(job.reusable===true||job.required===false)return {decision:'skip'}
  if(job.required!==true||!text(job.request)||!integer(now))return {decision:'review'}
  if(job.state!=='new'||job.receipt)return {decision:'reconcile'}
  const fields=['project','stage','provider','model','version','currency','request']
  if(!grant||grant.verified!==true||!text(grant.ref)||fields.some(k=>!text(job[k])||job[k]!==grant[k]))return {decision:'approval'}
  if(![grant.start,grant.end].every(integer)||now<grant.start||now>=grant.end)return {decision:'expired'}
  const {units,unitPrice}=job,{limit,spent,reserved,maxUnits,maxPrice}=grant
  if(![units,unitPrice,limit,spent,reserved,maxUnits,maxPrice].every(integer)||!units)return {decision:'review'}
  const estimate=units*unitPrice,remaining=limit-spent-reserved
  if(units>maxUnits||unitPrice>maxPrice||!integer(estimate)||!integer(remaining)||estimate>remaining)return {decision:'over-limit'}
  return {decision:'within-scope',estimate,remaining:remaining-estimate}
}

const job={project:'demo',stage:'sample',model:'mock',version:'v1',provider:'stub',currency:'CNY',request:'one',state:'new',required:true,units:2,unitPrice:5}
const grant={...job,verified:true,ref:'approval',start:0,end:100,limit:15,reserved:2,spent:3,maxUnits:3,maxPrice:5}
assert.equal(stageBudget(job,grant,1).remaining,0)
assert.equal(stageBudget(job,grant,100).decision,'expired')
assert.equal(stageBudget({...job,stage:'batch'},grant,1).decision,'approval')
assert.equal(stageBudget({...job,units:3},grant,1).decision,'over-limit')
assert.equal(stageBudget({...job,state:'unknown'},grant,1).decision,'reconcile')
assert.equal(stageBudget({...job,reusable:true},null,1).decision,'skip')
```
