# 游戏音频循环检查的正反例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。示例使用合成数据，断言通过后仍须用[实际输入](./method.md)复核。

```js
import assert from 'node:assert/strict'

export function loopAudit({channels,hz,quiet,seconds,jump,event,version,rights,play}){
  if(typeof event!=='string'||!event.trim()||typeof version!=='string'||!version.trim()||!channels.length||!Number.isSafeInteger(hz)||hz<1||
    ![quiet,seconds,jump].every(x=>Number.isFinite(x)&&x>=0)||quiet>=1)throw Error('parameters')
  const levels=channels.map(values=>{
    const n=values.length
    if(n<2||n!==channels[0].length||![...values].every(Number.isFinite))throw Error('samples')
    let a=0,b=0,peaks=0
    while(a<n&&Math.abs(values[a])<=quiet)a++
    while(b<n&&Math.abs(values[n-b-1])<=quiet)b++
    for(const sample of values)if(Math.abs(sample)>=1)peaks++
    return {lead:a/hz,tail:b/hz,silent:a===n,peaks,seam:Math.abs(values[0]-values[n-1])}
  })
  const defects=levels.some(c=>c.silent||c.peaks||Math.max(c.lead,c.tail)>seconds||c.seam>jump)
  const approved=rights?.version===version&&Array.isArray(rights.events)&&rights.events.includes(event)&&rights.permitted===true
  const replay=play?.version===version&&play.event===event&&Number.isInteger(play.loops)&&play.loops>=2&&play.record?.trim()
  return {levels,status:!approved?'hold':defects?'repair':!replay?'pending':play.clean===true?'pass':play.clean===false?'repair':'pending'}
}

const d={channels:[[.3,.5,.3]],hz:10,quiet:.01,seconds:.05,jump:.1,event:'walk',version:'a',rights:{version:'a',events:['walk'],permitted:true},play:{version:'a',event:'walk',loops:3,record:'fixture',clean:true}}
assert.equal(loopAudit(d).status,'pass')
const result=loopAudit({...d,channels:[...d.channels,[0,1,.8]]})
assert.equal(result.status,'repair')
assert.equal(result.levels[1].lead,.1)
assert.equal(result.levels[1].peaks,1)
assert.equal(result.levels[1].seam,.8)
assert.equal(loopAudit({...d,play:null}).status,'pending')
assert.equal(loopAudit({...d,event:'run'}).status,'hold')
assert.throws(()=>loopAudit({...d,channels:[[NaN,0]]}))
assert.throws(()=>loopAudit({...d,version:' '}))
```
