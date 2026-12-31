"""Eye space analytical reference. HLSL row bases, no renderer required."""
import math
def dot(a,b):return sum(x*y for x,y in zip(a,b))
def cross(a,b):return tuple(a[(i+1)%3]*b[(i+2)%3]-a[(i+2)%3]*b[(i+1)%3] for i in range(3))
def unit(a):
 l=math.sqrt(dot(a,a))
 if l<1e-20:raise ValueError('undefined direction')
 return tuple(x/l for x in a)
def frame(dx,dy):
 n=cross(dx,dy)
 if dot(n,n)<=max(1e-30,1e-8*(dot(dx,dx)+dot(dy,dy))**2):return [(0,0,0)]*3
 n=unit(n);t=unit([a+b for a,b in zip(dx,cross(dy,n))])
 return t,cross(n,t),n
def eye(ref,world,v):
 coords=[dot(row,v) for row in world]
 return tuple(dot(row,coords) for row in zip(*ref))
def sat(x):return max(0,min(1,x))
def refract(view,normal,ior):
 eta=1/max(ior,1e-4); c=dot(view,normal); k=1-eta*eta*(1-c*c)
 if k<0:return (0,0,0)
 return tuple(-eta*v+(eta*c-math.sqrt(k))*n for v,n in zip(view,normal))
def project(uv,ray,radius,power,scale):
 if not all(0<=x<=1 for x in uv):raise ValueError('input UV already outside [0,1]')
 d=(1-sat(radius)**max(power,1e-4))*scale
 f=-ray[1];t=sat(4*f);travel=d*t*t*(3-2*t)/max(f,.25)
 delta=(.5*travel*ray[0],-.5*travel*ray[2])
 k=sat(min(.999*((1-u) if a>=0 else u)/max(abs(a),1e-8) for u,a in zip(uv,delta)))
 return tuple(u+k*a for u,a in zip(uv,delta))
def spec(A,shadow,nol,floor,falloff,scale,color):
 return tuple(max(0,a)*sat(shadow)*max(sat(nol),floor)*max(falloff,0)*max(scale,0)*c for a,c in zip(A,color))
def test():
 f=frame((1,0,0),(0,1,0));g=frame((0,1,0),(-1,0,0))
 assert eye(f,g,(0,1,0))==(1,0,0)
 assert eye(f,frame((1,0,0),(1,0,0)),(1,0,0))==(0,0,0)
 uv=(.5,.5);assert project(uv,(1,0,0),0,1,1)==uv
 assert project(uv,(.6,-.8,0),0,1,.4)==(.65,.5)
 assert spec((1,2,3),0,1,.2,1,1,(1,1,1))==(0,0,0)
 assert spec((1,2,3),1,.5,0,1,1,(1,1,1))==(.5,1.,1.5)
 for u in (0,.001,.5,.99,1):
  for i in range(-89,90):
   a=math.radians(i);v=(math.sin(a),math.cos(a),0)
   for n in (.1,1,1.5,1.6):
    q=project((u,1-u),refract(v,(0,1,0),n),0,1,3)
    assert all(0<=x<=1 for x in q)
 print('eye: rotation, limit, grazing, shadow and 3580 UV probes OK')
if __name__=='__main__':test()

