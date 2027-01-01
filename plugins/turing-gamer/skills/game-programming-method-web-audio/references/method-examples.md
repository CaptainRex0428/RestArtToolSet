# Godot Web 音频的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function audioAudit(d){
  const failures=[],pending=[]
  function check(name,value){if(value!==true)(value===false?failures:pending).push(name)}
  check('gesture',d.gesture)
  check('context',d.context?d.context==='running':null)
  if(Array.isArray(d.dynamic)&&Array.isArray(d.packed)){
    for(const id of d.dynamic)check('asset '+id,typeof id==='string'&&!!id.trim()&&d.packed.includes(id))
  }else pending.push('asset inventory')
  if(d.worklet===true){
    check('secure',d.secure)
    check('response',Number.isInteger(d.http)?d.http>=200&&d.http<300:null)
    const mime=d.mime?.split(';')[0].trim().toLowerCase()
    check('mime',!mime?null:['application/javascript','text/javascript'].includes(mime)?true:
      ['text/html','application/octet-stream','text/plain'].includes(mime)?false:null)
    check('module',d.loaded)
  }else if(d.worklet!==false)pending.push('audio backend')
  const run=d.run
  check('playback',d.build&&run?.build===d.build&&typeof run.browser==='string'&&run.browser.trim()&&run.triggered===true?run.audible:null)
  return {status:failures.length?'fail':pending.length?'pending':'pass',failures,pending}
}

const d={gesture:true,context:'running',dynamic:['bell'],packed:['bell'],worklet:true,secure:true,http:200,mime:'text/javascript; charset=utf-8',loaded:true,build:'b',run:{browser:'target',triggered:true,build:'b',audible:true}}
assert.equal(audioAudit(d).status,'pass')
assert.equal(audioAudit({...d,run:null}).status,'pending')
assert.deepEqual(audioAudit({...d,packed:[],gesture:false,mime:'text/html'}).failures,['gesture','asset bell','mime'])
assert.equal(audioAudit({...d,worklet:false,mime:null}).status,'pass')
assert.equal(audioAudit({...d,run:{...d.run,browser:'  '}}).status,'pending')
```
