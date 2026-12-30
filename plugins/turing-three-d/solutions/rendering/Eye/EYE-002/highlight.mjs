// Eye-local position: +x right, +y down, +z toward the viewer.
function normalize(v){
  if(!Array.isArray(v)||v.length!==3||![...v].every(Number.isFinite))throw TypeError('eye vector')
  const n=Math.hypot(...v)
  if(n<1e-9||!Number.isFinite(n))throw RangeError('eye vector length')
  return v.map(x=>x/n)
}
export function highlight(x,y,width,light,view=[0,0,1]){
  if(![x,y,width].every(Number.isFinite)||width<0.06||width>0.6)throw RangeError('eye parameters')
  const r2=x*x+y*y
  if(r2>=1)return 0
  const l=normalize(light),v=normalize(view)
  const [a,b,c]=l.map((n,i)=>n+v[i]),length=Math.hypot(a,b,c)
  if(length<1e-9)return 0
  const cosine=(x*a+y*b+Math.sqrt(1-r2)*c)/length
  return 1.35*Math.pow(Math.min(1,Math.max(0,cosine)),2/(width*width))
}
