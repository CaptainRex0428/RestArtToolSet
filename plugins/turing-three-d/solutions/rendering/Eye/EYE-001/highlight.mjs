// Eye-local position: +x right, +y down. Returns an unclipped highlight weight.
export function highlight(x,y,width,cx=-0.245,cy=-0.295){
  if(![x,y,width,cx,cy].every(Number.isFinite)||width<0.06||width>0.6)throw RangeError('eye parameters')
  if(x*x+y*y>=1)return 0
  const d2=(x-cx)**2+(y-cy)**2
  return 1.35*Math.exp(-d2/(width*width))
}
