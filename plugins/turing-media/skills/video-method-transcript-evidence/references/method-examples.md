# 字幕时间码的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function transcriptEvidence(duration, spans) {
  if (!Number.isSafeInteger(duration) || duration<1) throw Error('Invalid duration')
  let cursor=0
  const ready=r=>r?.checked===true && r.aligned===true && typeof r.text==='string' && !!r.text.trim()
  const segments=spans.map(({start,end,speech,caption,transcript,conflict},i)=>{
    if (start!==cursor || !Number.isSafeInteger(end) || end<=start || end>duration)
      throw Error('Invalid time range')
    cursor=end
    const row={id:i+1,start,end}
    if (speech===false) return {...row,kind:'silent',quote:null}
    if (speech===true && conflict===false) {
      if (ready(caption)) return {...row,kind:'caption',quote:caption.text}
      if (ready(transcript)) return {...row,kind:'transcript',quote:transcript.text}
    }
    return {...row,kind:'pending',quote:null}
  })
  if (cursor!==duration) throw Error('Incomplete timeline')
  return {segments,hasQuotes:segments.some(r=>r.quote!==null),pending:segments.filter(r=>r.kind==='pending').map(r=>r.id)}
}

const record={text:'test',checked:true,aligned:true}
const clip={start:0,end:800,speech:true,conflict:false,caption:record,transcript:record}
const run=row=>transcriptEvidence(800,[row])
assert.equal(run(clip).segments[0].kind,'caption')
assert.equal(run({...clip,caption:null}).segments[0].kind,'transcript')
assert.equal(run({...clip,speech:false}).hasQuotes,false)
assert.deepEqual(run({...clip,conflict:true}).pending,[1])
assert.throws(()=>run({...clip,start:20}))
```
