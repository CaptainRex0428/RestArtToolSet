# 精灵帧透明检查的正反例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。示例使用合成数据，断言通过后仍须用[实际输入](./method.md)复核。

```js
import assert from 'node:assert/strict'

export function spriteAudit(frames,tolerance=0,tile=1){
  if(!frames.length||!Number.isFinite(tolerance)||tolerance<0||!Number.isSafeInteger(tile)||tile<1)throw Error('limits')
  return frames.map(({width:w,height:h,rgba,anchor},frame)=>{
    if(![w,h].every(n=>Number.isSafeInteger(n)&&n>0)||rgba.length!==w*h*4||
       !Array.isArray(anchor)||anchor.length!==2||![...anchor].every(Number.isFinite))throw Error('frame')
    let clear=0,soft=0,white=0,l=w,t=h,r=-1,b=-1
    const tones=[[],[]]
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=(y*w+x)*4,[R,G,B,a]=rgba.slice(i,i+4)
      if(![R,G,B,a].every(v=>Number.isInteger(v)&&v>=0&&v<=255))throw Error('byte')
      if(!a){clear++;continue}
      if(a<255)soft++
      l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y)
      const edge=x===0||y===0||x===w-1||y===h-1
      if(edge&&a===255&&Math.max(R,G,B)-Math.min(R,G,B)<=4)tones[(Math.floor(x/tile)+Math.floor(y/tile))%2].push(R)
      if(Math.min(R,G,B)>=240&&((x>0&&!rgba[i-1])||(x+1<w&&!rgba[i+7])||
        (y>0&&!rgba[i-4*w+3])||(y+1<h&&!rgba[i+4*w+3])))white++
    }
    const checker=tones.every(s=>s.length>=2&&s.every(v=>Math.abs(v-s[0])<=4))&&
      tones[0].length+tones[1].length>=.8*(w*h-Math.max(0,w-2)*Math.max(0,h-2))&&Math.abs(tones[0][0]-tones[1][0])>=12
    const drift=Math.hypot(...anchor.map((v,i)=>v-frames[0].anchor[i]))
    return {frame,clear,soft,white,checker,drift,bounds:r<0?null:[l,t,r,b],review:!clear||r<0||checker||white>0||drift>tolerance}
  })
}

const blank=[0,0,0,0],dark=[10,10,10,255],light=[250,250,250,255]
const f={width:2,height:2,anchor:[1,1],rgba:[...blank,...dark,...blank,...blank]}
assert.equal(spriteAudit([f])[0].review,false)
assert.equal(spriteAudit([{...f,rgba:[...light,...dark,...dark,...light]}])[0].checker,true)
assert.equal(spriteAudit([{...f,rgba:[...blank,...light,...blank,...blank]}])[0].white,1)
assert.equal(spriteAudit([f,{...f,anchor:[1,3]}],1)[1].review,true)
assert.equal(spriteAudit([{...f,rgba:Array(16).fill(0)}])[0].bounds,null)
assert.throws(()=>spriteAudit([{...f,rgba:[]}]))
```
