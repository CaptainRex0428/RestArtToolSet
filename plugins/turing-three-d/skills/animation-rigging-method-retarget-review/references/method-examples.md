# 骨骼重定向的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function retargetAudit(d){
  if(!Number.isFinite(d.limitMM)||d.limitMM<0)throw RangeError('limit')
  for(const stage of ['pose','skin','retarget']){
    if(d[stage]!==true)return {status:d[stage]===false?'fail':'pending',stage}
  }
  const r=d.run
  if(!d.build||!d.clip||!d.target||r?.target!==d.target||r.build!==d.build||r.clip!==d.clip||
     !r.evidence?.trim()||r.played!==true)return {status:'pending',stage:'playback'}
  if(!Array.isArray(r.contacts)||!r.contacts.length||r.complete!==true)return {status:'pending',stage:'contacts'}
  let driftMM=0
  for(const samples of r.contacts){
    if(!Array.isArray(samples)||samples.length<2)return {status:'pending',stage:'sampling'}
    for(const point of samples){
      if(!Array.isArray(point)||point.length!==3||![...point].every(Number.isFinite))throw TypeError('coordinate')
      driftMM=Math.max(driftMM,Math.hypot(...point.map((v,i)=>v-samples[0][i])))
    }
  }
  return {status:driftMM>d.limitMM?'fail':'pass',stage:'drift',driftMM}
}

const meta={build:'a',target:'device',clip:'walk'}
const d={...meta,pose:true,skin:true,retarget:true,limitMM:5,run:{...meta,evidence:'take1',played:true,complete:true,contacts:[[[0,0,0],[3,4,0],[0,0,0]]]}}
assert.equal(retargetAudit(d).status,'pass')
assert.equal(retargetAudit({...d,limitMM:4}).status,'fail')
assert.equal(retargetAudit({...d,skin:false}).stage,'skin')
assert.equal(retargetAudit({...d,run:null}).status,'pending')
assert.equal(retargetAudit({...d,run:{...d.run,target:'editor'}}).status,'pending')
assert.throws(()=>retargetAudit({...d,limitMM:-1}))
```
