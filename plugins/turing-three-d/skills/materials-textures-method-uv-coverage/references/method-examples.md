# UV 覆盖率的验证样例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。全部断言通过时进程正常结束。示例只验证输入与判据，实际结果仍需按[操作步骤](method.md)取证。

```js
import assert from 'node:assert/strict'

export function uvCoverage(triangles){
  const cells=new Map(), fail=()=>{throw new RangeError('invalid UV or audit budget exceeded')}
  if(!Array.isArray(triangles))fail()
  let budget=20000
  for(const tri of triangles){
    if(!Array.isArray(tri)||tri.length!==3)fail()
    for(const p of tri)if(!Array.isArray(p)||p.length!==2||![...p].every(n=>Number.isFinite(n)&&Math.abs(n)<=1e6))fail()
    const [[a,b],[c,d],[e,f]]=tri
    if((c-a)*(f-b)===(d-b)*(e-a))continue
    const xEnd=Math.ceil(Math.max(a,c,e)),yEnd=Math.ceil(Math.max(b,d,f))
    for(let x=Math.floor(Math.min(a,c,e));x<xEnd;x++)for(let y=Math.floor(Math.min(b,d,f));y<yEnd;y++){
      if(--budget<0)fail()
      let poly=tri.map(([u,v])=>[u-x,v-y])
      for(const axis of [0,1])for(const edge of [0,1]){
        const next=[],inside=p=>edge?p[axis]<=1:p[axis]>=0
        for(let i=0;i<poly.length;i++){
          const p=poly[i],q=poly[(i+1)%poly.length]
          if(inside(p))next.push(p)
          if(inside(p)!==inside(q)){
            const t=(edge-p[axis])/(q[axis]-p[axis])
            next.push(p.map((v,k)=>k===axis?edge:v+t*(q[k]-v)))
          }
        }
        poly=next
      }
      if(poly.length<3)continue
      const key=[x,y].join(',')
      if(!cells.has(key))cells.set(key,{x,y,polys:[]})
      cells.get(key).polys.push(poly)
    }
  }
  const result=[]
  for(const {x,y,polys} of cells.values()){
    const cuts=new Set(),edges=[]
    const groups=polys.map(poly=>{
      const lines=[]
      for(let i=0;i<poly.length;i++){
        const [l,h]=poly[i],[r,k]=poly[(i+1)%poly.length]
        cuts.add(l)
        if(l===r)continue
        const at=t=>h+(k-h)*((t-l)/(r-l))
        const line={lo:Math.min(l,r),hi:Math.max(l,r),at}
        if(edges.length>=400)fail()
        for(const other of edges){
          const u=Math.max(line.lo,other.lo),v=Math.min(line.hi,other.hi)
          if(u>=v)continue
          const s=at(u)-other.at(u),t=at(v)-other.at(v)
          if(s*t<0)cuts.add(u+(v-u)*s/(s-t))
        }
        lines.push(line)
        edges.push(line)
      }
      return lines
    })
    const sorted=[...cuts].sort((a,b)=>a-b)
    let area=0
    for(let i=1;i<sorted.length;i++){
      const l=sorted[i-1],r=sorted[i],m=(l+r)/2,intervals=[]
      for(const lines of groups){
        const ys=lines.filter(o=>o.lo<m&&m<o.hi).map(o=>o.at(m))
        if(ys.length>=2)intervals.push([Math.min(...ys),Math.max(...ys)])
      }
      let top=0
      for(const [a,b] of intervals.sort((a,b)=>a[0]-b[0])){
        area+=Math.max(0,b-Math.max(top,a))*(r-l)
        top=Math.max(top,b)
      }
    }
    if(area>0)result.push({x,y,area:Math.min(1,area)})
  }
  return result.sort((a,b)=>a.x-b.x||a.y-b.y)
}

const tri=[[0,0],[1,0],[0,1]]
assert.equal(uvCoverage([tri,tri])[0].area,.5)
assert.equal(uvCoverage([tri,[[0,0],[1,0],[1,1]]])[0].area,.75)
assert.deepEqual(uvCoverage([[[-1,0],[1,0],[-1,1]]]).map(c=>c.area),[.75,.25])
assert.deepEqual(uvCoverage([[[1,1],[2,2],[3,3]]]),[])
assert.throws(()=>uvCoverage([[[NaN,1],[0,0],[1,0]]]),RangeError)
```
