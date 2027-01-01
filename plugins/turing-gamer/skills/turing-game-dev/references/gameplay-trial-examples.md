# 玩法单项改动的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](gameplay-trial.md)取证。

```js
import assert from 'node:assert/strict'

export function gameplayTrial({before,after,variable,changes,keep,goal,tolerance}){
  if(!Number.isFinite(goal)||!Number.isFinite(tolerance)||tolerance<0)throw RangeError('goal')
  if(!before?.revision||before.restoreTested!==true||before.playable!==true||!before.evidence)return 'baseline-needed'
  if(!variable||!Array.isArray(changes)||changes.length!==1||changes[0]!==variable)return 'isolate'
  if(!after?.revision||before.revision===after.revision||!after.evidence||after.evidence===before.evidence)return 'pending'
  if(!Array.isArray(keep)||!keep.length||keep.some(k=>!k||before.checks?.[k]!==true))return 'baseline-needed'
  if(typeof before.inputs!=='string'||!before.inputs.trim())return 'isolate'
  for(const k of ['scene','seed','inputs'])if(before[k]==null||before[k]===''||before[k]!==after[k])return 'isolate'
  const meets=n=>{
    const distance=Math.abs(n-goal)
    const slack=Number.EPSILON*Math.max(Math.abs(n),Math.abs(goal),tolerance)*2
    return distance<=tolerance||(tolerance>0&&distance-tolerance<=slack)
  }
  if(!Number.isFinite(before.value)||meets(before.value))return 'not-reproduced'
  const checks=[after.playable,after.restart,...keep.map(k=>after.checks?.[k])]
  if(checks.includes(false))return 'restore'
  if(!Number.isFinite(after.value)||checks.some(v=>v!==true))return 'pending'
  return meets(after.value)?'accept':'restore'
}

const before={revision:'r1',scene:'track',seed:0,inputs:'routeA',evidence:'play1',restoreTested:true,playable:true,checks:{jump:true},value:3}
const after={...before,revision:'r2',evidence:'play2',value:5,restart:true}
const d={before,after,goal:5,tolerance:.1,variable:'speed',changes:['speed'],keep:['jump']}
assert.equal(gameplayTrial(d),'accept')
assert.equal(gameplayTrial({...d,changes:['speed','gravity']}),'isolate')
assert.equal(gameplayTrial({...d,after:{...after,checks:{jump:false}}}),'restore')
assert.equal(gameplayTrial({...d,before:{...before,restoreTested:false}}),'baseline-needed')
assert.equal(gameplayTrial({...d,goal:1,after:{...after,value:1.1}}),'accept')
const seq=[1,2]
assert.equal(gameplayTrial({...d,before:{...before,inputs:seq},after:{...after,inputs:seq}}),'isolate')
```
