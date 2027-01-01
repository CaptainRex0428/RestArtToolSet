# 换袖走缝的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](sleeve-check.md)取证。

```js
import assert from 'node:assert/strict'

export function sleeveCheck({revision,segments,toleranceMM,printMM,proof}){
  const mm=q=>{
    if(!q||!['mm','cm'].includes(q.unit)||!Number.isFinite(q.n))throw TypeError('length')
    const n=q.n*(q.unit==='cm'?10:1)
    if(!Number.isFinite(n))throw RangeError('length')
    return n
  }
  const length=q=>{const n=mm(q);if(n<=0)throw RangeError('nonpositive');return n}
  if(![toleranceMM,printMM].every(n=>Number.isFinite(n)&&n>=0))throw RangeError('tolerance')
  if(!revision||!Array.isArray(segments)||!segments.length)return {status:'pending'}
  const residuals=[],seen=new Set()
  for(const s of segments){
    if(s.revision!==revision||!s.id||seen.has(s.id))return {status:'pending'}
    seen.add(s.id)
    residuals.push(length(s.cap)-length(s.arm)-mm(s.ease))
  }
  if(residuals.some(n=>Math.abs(n)>toleranceMM))return {status:'fail',residuals}
  if(proof?.revision!==revision||proof.measured!==true||!proof.ruler||!proof.x||!proof.y||!proof.readings)return {status:'pending',residuals}
  const deviations=[length(proof.x)-length(proof.ruler),length(proof.y)-length(proof.ruler)]
  for(const s of segments){
    const read=proof.readings[s.id]
    if(!read?.cap||!read.arm)return {status:'pending',residuals}
    for(const k of ['cap','arm'])deviations.push(length(read[k])-length(s[k]))
    if(Math.abs(length(read.cap)-length(read.arm)-mm(s.ease))>toleranceMM)return {status:'fail',residuals}
  }
  return {status:deviations.some(n=>Math.abs(n)>printMM)?'fail':'pass',residuals,deviations}
}

const mm=n=>({n,unit:'mm'}),cm=n=>({n,unit:'cm'})
const a={id:'front',revision:2,arm:cm(20),cap:mm(203),ease:mm(3)}
const d={revision:2,segments:[a],toleranceMM:1,printMM:.5,proof:{revision:2,measured:true,ruler:cm(10),x:mm(100),y:mm(100),readings:{front:a}}}
assert.equal(sleeveCheck(d).status,'pass')
assert.equal(sleeveCheck({...d,segments:[{...a,cap:cm(21)}]}).status,'fail')
assert.equal(sleeveCheck({...d,proof:{...d.proof,x:mm(97)}}).status,'fail')
assert.equal(sleeveCheck({...d,proof:null}).status,'pending')
assert.throws(()=>sleeveCheck({...d,segments:[{...a,cap:{n:3,unit:'in'}}]}))
```
