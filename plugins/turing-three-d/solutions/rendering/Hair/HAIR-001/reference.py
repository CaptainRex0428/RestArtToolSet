"""Independent scalar reference, prior to storage quantization."""
def sat(x):return min(1,max(0,x))
def smooth(a,b,x):
 t=sat((x-a)/(b-a));return t*t*(3-2*t)
def lobes(rough,tt=0,area=0):
 r=max(1/255,sat(rough));w=max(1/255,sat(tt)) if tt>0 else r
 return area+r*r,area+w*w/2,area+2*r*r
def view(nv,vl,width):
 w=sat(width)
 return (1-smooth(.3*w,w,abs(nv)))*smooth(0,.5,-vl) if w>0 else 0
def visible(light,trt,scatter,nl,intensity,ao,strength=1,floor=.25):
 a=1-sat(strength)*(1-sat(floor))*(1-sat(ao))
 c=min(1-sat(intensity)*(1-smooth(-.2,.2,nl)),a)
 s=min(1-sat(intensity)*(1-smooth(-.6,.2,nl)),a)
 return light*c+trt*(a-c)+scatter*(s-c)
def scatter_response(scatter,fill,sun,back,front,interior,dark,toggle):
 excess=sat(1-.43*sun/max(scatter*fill,1e-6))
 reduction=min(.4,excess**2/(excess+.05))
 w=smooth(.31,.45,sun/max(sun+fill,1e-6))
 return scatter*(1-toggle*back*front*interior*dark*reduction*w)
def test():
 a=lobes(.2);b=lobes(.2,.32)
 assert a[0]==b[0] and a[2]==b[2] and abs(b[1]-.0512)<1e-8 and abs(a[1]-.02)<1e-8
 assert view(0,-1,0)==view(1,-1,.5)==view(0,1,.5)==0
 assert view(-.25,-1,.5)==view(.25,-1,.5)>0
 assert visible(1,.2,.3,-1,0,0)==.25
 assert visible(1,.2,.3,-1,1,0,1,0)==0
 assert visible(1,.2,.3,-1,1,1)==.2
 assert scatter_response(.9,1,1,1,1,1,1,0)==.9
 assert scatter_response(.9,1,1,1,1,1,1,1)<.9
 for i in range(101):
  for j in range(101):
   x=scatter_response(.9,i/10,j/10,1,1,1,1,1)
   assert .54-1e-8<=x<=.9
 print('hair: lobes, visibility and 10201 lighting pairs OK')
if __name__=='__main__':test()

