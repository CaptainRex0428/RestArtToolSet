# Web 游戏交付的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function webDelivery({mode,build,required,files,run,three}){
  if(mode==='disabled')return 'disabled'
  if(!['godot','three'].includes(mode)||!build||!Array.isArray(required)||!Array.isArray(files))return 'pending'
  const valid=f=>f&&f.build===build&&Number.isSafeInteger(f.bytes)&&f.bytes>0&&f.verified===true
  if(!['entry','script','engine','data'].every(r=>required.includes(r)))return 'pending'
  for(const name of required){
    const hits=files.filter(f=>f.name===name)
    if(!name||hits.length!==1||!valid(hits[0]))return 'fail'
  }
  if(mode==='three'&&(!valid(three)||three.identity!=='three'||!three.version?.trim()||three.contentChecked!==true))return 'fail'
  if(run?.build!==build||!run.browser?.trim()||!run.evidence?.trim())return 'pending'
  const checks=[run.frame,run.input,run.reload,run.requestsOK]
  if(mode==='three')checks.push(run.loadedVersion?.trim()?run.loadedVersion===three.version:null,run.renderObserved)
  return checks.includes(false)?'fail':checks.every(v=>v===true)?'pass':'pending'
}

const required=['entry','script','engine','data']
const file={build:'a',verified:true,bytes:50}
const d={mode:'godot',build:'a',required,files:required.map(name=>({...file,name})),run:{build:'a',browser:'target',evidence:'run1',frame:true,input:true,reload:true,requestsOK:true}}
assert.equal(webDelivery(d),'pass')
assert.equal(webDelivery({mode:'disabled'}),'disabled')
assert.equal(webDelivery({...d,run:null}),'pending')
const q={...d,mode:'three',three:{...file,identity:'three',version:'v1',contentChecked:true},run:{...d.run,loadedVersion:'v1',renderObserved:true}}
assert.equal(webDelivery(q),'pass')
assert.equal(webDelivery({...q,three:{...q.three,bytes:0}}),'fail')
assert.equal(webDelivery({...q,run:d.run}),'pending')
assert.equal(webDelivery({...q,run:{...q.run,renderObserved:false}}),'fail')
```
