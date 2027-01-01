# 演示时间轴的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function demoTimeline(fps,total,tail,scenes) {
  if (!Number.isFinite(fps) || fps<=0 || !Number.isSafeInteger(total) || total<=0 ||
      !Number.isSafeInteger(tail) || tail<0 || !scenes.length) throw Error('Invalid timing')
  let end=0
  const findings=[]
  scenes.forEach(({start,stop,expected,observed},i)=>{
    if (![start,stop].every(Number.isSafeInteger) || start<0 || stop<=start ||
        typeof expected!=='string' || !expected.trim()) throw Error('Invalid scene')
    if (start!==end) findings.push([i,start<end ? 'overlap' : 'gap'])
    if (stop>total) findings.push([i,'cut'])
    if (typeof observed!=='string' || !observed.trim()) findings.push([i,'unseen'])
    else if (observed!==expected) findings.push([i,'meaning'])
    end=Math.max(stop,end)
  })
  const minimum=end+tail
  if (!Number.isSafeInteger(minimum)) throw Error('Frame overflow')
  const missing=Math.max(0,minimum-total)
  return {minimum,seconds:total/fps,missing,ending:total>=end ? [end,total] : null,
    findings,ready:missing===0 && !findings.length}
}

const scene={start:0,stop:750,expected:'result',observed:'result'}
assert.equal(demoTimeline(30,762,12,[scene]).ready,true)
assert.equal(demoTimeline(30,540,12,[scene]).missing,222)
assert.deepEqual(demoTimeline(30,762,12,[{...scene,observed:'other'}]).findings,[[0,'meaning']])
assert.equal(demoTimeline(30,762,12,[{...scene,observed:null}]).ready,false)
assert.throws(()=>demoTimeline(0,762,12,[scene]))
```
