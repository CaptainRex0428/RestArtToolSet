# 空间视线与动线的正反例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。示例使用合成数据，断言通过后仍须用[实际输入](./method.md)复核。

```js
import assert from 'node:assert/strict'

export function spatialReview({points,edges,route,walls,views,version}){
  function point(id){
    const p=points[id]
    if(!Array.isArray(p)||p.length!==2||![...p].every(Number.isFinite))throw Error('coordinate')
    return p
  }
  const cross=([x,y],[u,v],[a,b])=>(u-x)*(b-y)-(v-y)*(a-x)
  const intersects=(a,b,c,d)=>[0,1].every(i=>Math.max(Math.min(a[i],b[i]),Math.min(c[i],d[i]))<=
    Math.min(Math.max(a[i],b[i]),Math.max(c[i],d[i])))&&
    cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0
  if(route.length<2||!views.length)throw Error('scope')
  const travel=route.slice(1).map((to,i)=>{
    const from=route[i],a=point(from),b=point(to)
    const seen=new Set([from])
    for(const id of seen)for(const [u,v] of edges)if(u===id){point(v);seen.add(v)}
    const direct=edges.some(([u,v])=>u===from&&v===to)
    return {from,to,status:direct?'direct':seen.has(to)?'detour':'unreachable',
      distance:direct?Math.hypot(b[0]-a[0],b[1]-a[1]):null}
  })
  const sight=views.map(({at,media,evidence})=>{
    const a=point(at),b=point(media)
    if(!route.includes(at)||a.every((v,i)=>v===b[i]))throw Error('view')
    const blocked=walls.filter(([u,v])=>intersects(a,b,point(u),point(v)))
    const observed=typeof version==='string'&&version.trim()&&evidence?.version===version&&evidence.at===at&&evidence.media===media&&evidence.ref?.trim()
    return {at,media,blocked,status:blocked.length?'inspect':observed?'documented':'pending'}
  })
  return {travel,sight}
}

const d={points:{a:[0,0],b:[4,0],c:[2,-1],d:[2,1]},edges:[['a','b']],route:['a','b'],walls:[],views:[{at:'a',media:'b'}],version:'v1'}
assert.equal(spatialReview(d).travel[0].distance,4)
assert.equal(spatialReview(d).sight[0].status,'pending')
assert.equal(spatialReview({...d,walls:[['c','d']]}).sight[0].status,'inspect')
assert.equal(spatialReview({...d,edges:[['a','c'],['c','b']]}).travel[0].status,'detour')
assert.equal(spatialReview({...d,edges:[]}).travel[0].status,'unreachable')
assert.throws(()=>spatialReview({...d,route:['a','x']}))
assert.equal(spatialReview({...d,version:' ',views:[{at:'a',media:'b',evidence:{version:' ',at:'a',media:'b',ref:'picture'}}]}).sight[0].status,'pending')
```
