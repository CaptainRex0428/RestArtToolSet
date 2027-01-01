# 工程接入自检的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](environment-evidence.md)取证。

```js
import assert from 'node:assert/strict'

export function environmentEvidence(d){
  const valid=x=>typeof x==='string'&&x.trim().length>0
  if(!valid(d.project)||!valid(d.tool)||d.registered!==true)return 'registration'
  if(d.authorized!==true)return 'authorization'
  if(!valid(d.devRoot)||!valid(d.toolsRoot)||d.bindingChecked!==true)return 'binding'
  if(!valid(d.local)||d.local!==d.upstream||d.upstreamChecked!==true||d.clean!==true)return 'baseline'
  if(d.bridge?.project!==d.project||d.bridge.devRoot!==d.devRoot||d.bridge.verified!==true)return 'bridge'
  if(d.directory===false)return 'restore-preview'
  const r=d.run
  if(d.directory!==true||r?.project!==d.project||r.tool!==d.tool||r.toolsRoot!==d.toolsRoot||
    !valid(r.receipt)||!valid(d.expectedVersion)||r.executed!==true||r.current!==true)return 'pending-runtime'
  if(r.exitCode!==0||r.version!==d.expectedVersion||r.selfTest!==true)return 'runtime-check'
  return 'ready'
}

const common={project:'demo',tool:'checker',toolsRoot:'toolsA'}
const d={...common,registered:true,authorized:true,bindingChecked:true,devRoot:'devA',local:'r1',upstream:'r1',upstreamChecked:true,clean:true,bridge:{project:'demo',devRoot:'devA',verified:true},directory:true,expectedVersion:'1.0',run:{...common,receipt:'run1',executed:true,current:true,exitCode:0,version:'1.0',selfTest:true}}
assert.equal(environmentEvidence(d),'ready')
for(const [patch,expected] of [[{run:null},'pending-runtime'],[{directory:false},'restore-preview'],[{bridge:null},'bridge'],[{upstream:'r2'},'baseline'],[{toolsRoot:''},'binding'],[{run:{...d.run,selfTest:false}},'runtime-check']])assert.equal(environmentEvidence({...d,...patch}),expected)
```
