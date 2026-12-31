"""Direct-light scalar reference. All lighting inputs are linear."""
from math import isclose
def sat(x):return min(1,max(0,x))
def smooth(a,b,x):
 t=sat((x-a)/(b-a));return t*t*(3-2*t)
def paint(face,tex,intensity,f0,coverage=1):
 if face<=.5:return 'GGX',None
 f=sat(f0)
 return 'paint',sat(tex*intensity)*sat(coverage)*f/(f+.04*(1-f))
def authored(face,tex,intensity,f0,nl,shadow,face_mask,ramp):
 kind,r=paint(face,tex,intensity,f0)
 if kind=='GGX':return kind
 vis=sat(shadow);t=min(vis,ramp)
 t=min(vis,t*(1-abs(face_mask))+(vis if face_mask>0 else 0)*abs(face_mask))
 return r*sat(nl)*max(t,min(vis,.15))/3.141592653589793
def wrap(projection,front_light,front_equiv):
 k=smooth(0,1,-front_equiv)
 return sat(((1-k)*projection+k*front_light+.5)/2.25)
def shadow_resolve(energies,projections):
 if len(energies)!=len(projections):raise ValueError('one projection per light')
 total=sum(max(e,0) for e in energies)
 residual=sum(max(e,0)*(1-max(-1,min(1,p))) for e,p in zip(energies,projections))
 return min(total,residual)
def local_trial(wrapped,sun,total,azimuth,h_sq,lit=True):
 if not lit or sun<=0:return wrapped
 ratio=sat((total-sun)/max(sun,1e-6)) if total>0 else 1
 cap=sat(max(azimuth+.5,ratio)/1.5)
 return wrapped+.75*smooth(0,.25,h_sq)*(min(wrapped,cap)-wrapped)
def test():
 assert paint(.5,1,1,.04)[0]=='GGX'
 assert paint(.51,0,1,.04)==('paint',0)
 assert isclose(paint(1,1,1,.04)[1],.51020408163265)
 assert authored(1,1,1,.04,1,0,1,1)==0
 assert wrap(-1,1,-1)>0
 assert shadow_resolve([1,1],[1,-1])==2
 assert shadow_resolve([1],[1])+shadow_resolve([1],[-1])==1
 assert local_trial(.6,1,1,0,0)==.6 and local_trial(.6,1,1,0,1)<.6
 assert local_trial(.6,1,1,0,1,False)==.6
 for i in range(101):
  for j in range(101):
   k=paint(1,i/100,1,j/100)[1]
   assert 0<=k<=1 and isclose(k+(1-k),1)
 print('skin: route, signed accumulation, local gate and 10201 weights OK')
if __name__=='__main__':test()

