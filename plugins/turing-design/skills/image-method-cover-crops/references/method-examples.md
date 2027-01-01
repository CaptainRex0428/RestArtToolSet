# 封面裁切的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function coverCrops({width,height,boxes,focus,glyph}, targets) {
  const positive=n=>Number.isFinite(n) && n>0
  if (![width,height,glyph].every(positive) || !Array.isArray(boxes) || boxes.length<2 || !targets.length ||
      focus.length!==2 || !focus.every(Number.isFinite) || focus[0]<0 || focus[0]>width ||
      focus[1]<0 || focus[1]>height) throw Error('Invalid image')
  for (const b of boxes) {
    const [x,y,r,t]=b
    if (b.length!==4 || !b.every(Number.isFinite) || x<0 || y<0 || r<=x || t<=y ||
        r>width || t>height) throw Error('Invalid box')
  }
  return targets.map(({w,h,thumb,margin,minGlyph})=>{
    if (![w,h,thumb,minGlyph].every(positive) || !Number.isFinite(margin) ||
        margin<0 || margin>=0.5 || thumb>w) throw Error('Invalid target')
    const s=Math.min(width/w,height/h), cw=w*s, ch=h*s
    function axis(d,size,max) {
      const lo=Math.max(0,...boxes.map(b=>b[d+2]-size*(1-margin)))
      const hi=Math.min(max-size,...boxes.map(b=>b[d]-size*margin))
      return lo>hi+1e-8 ? null : Math.max(lo,Math.min(hi,focus[d]-size/2))
    }
    const x=axis(0,cw,width), y=axis(1,ch,height), letter=glyph*thumb/cw
    const box=x===null || y===null ? null : [x,y,cw,ch]
    return {w,h,box,letter,status:!box ? 'recompose' : letter<minGlyph ? 'enlarge' : 'inspect'}
  })
}

const src={width:1200,height:800,boxes:[[500,300,700,500],[400,180,800,240]],focus:[600,400],glyph:60}
const size={w:800,h:800,thumb:160,margin:0.1,minGlyph:12}
const rows=coverCrops(src,[size,{...size,w:300},{...size,thumb:100}])
assert.deepEqual(rows[0].box,[200,0,800,800])
assert.deepEqual(rows.map(r=>r.status),['inspect','recompose','enlarge'])
assert.throws(()=>coverCrops(src,[{...size,margin:0.5}]))
assert.throws(()=>coverCrops({...src,boxes:[src.boxes[0]]},[size]))
```
