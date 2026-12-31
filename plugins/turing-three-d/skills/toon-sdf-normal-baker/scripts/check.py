"""Standalone reference checks. No scene, network or file I/O."""
from math import asin, sin, cos, radians, pi, sqrt, isclose

def check(ok, label):
    if not ok:
        raise ValueError(label)

def smooth(x):
    x = min(1., max(0., x))
    return x*x*(3-2*x)

def encode(d, g):
    if 1e-6 < g < 1-1e-6:
        return -sin(asin(1-2*g)/3)
    return (1 if g >= .5 else -1)*max(abs(d), .5)

def decode(f):
    return smooth(f+.5)

def sample_key(angle, uv, mirror):
    check(-180 <= angle <= 180, 'wrap angle first')
    if -180 < angle < 0:
        check(mirror is not None, 'missing geometry correspondence')
        return mirror
    return uv

def best_error(labels):
    # At zero threshold each observation changes only at two angles.
    lights = [radians(a) for a in (0,45,90,135,180)]
    check(len(labels)==len(lights), 'label count')
    cuts = sorted({0.,2*pi} | {(s*pi/2-a)%(2*pi) for a in lights for s in (-1,1)})
    candidates = cuts + [(a+b)/2 for a,b in zip(cuts,cuts[1:])]
    return min(sum((cos(p+a)>=-1e-12) != y for a,y in zip(lights,labels))
               for p in candidates)/len(labels)

def mapped_direction(v, tangent, normal, sign):
    a,b,c = normal
    x,y,z = tangent
    bitangent = (sign*(b*z-c*y), sign*(c*x-a*z), sign*(a*y-b*x))
    local = [sum(e*k for e,k in zip(row,v)) for row in zip(tangent,bitangent,normal)]
    return (-local[0],local[2],local[1])

def run():
    err = max(abs(decode(encode(0,i/1024))-i/1024) for i in range(1025))
    check(err < 1e-10, 'gray inversion')
    gate = smooth((135-90)/90)
    check(decode((1-gate)*encode(3,1)-gate)==1 and (1-gate)*decode(3)==.5, 'gate order')
    uv, other = (.15,.4), (.71,.48)
    check(sample_key(-90,uv,other)==other and sample_key(-180,uv,other)==uv,'endpoint policy')
    try:
        sample_key(-90,uv,None)
    except ValueError as e:
        check('missing geometry' in str(e), 'wrong error')
    else:
        raise ValueError('missing mirror accepted')
    check(best_error([1,1,1,0,0])==0, 'monotone')
    check(isclose(best_error([1,0,1,0,0]),.2), 'inconsistent labels')
    for sign in (-1,1):
        check(mapped_direction((0,1,0),(1,0,0),(0,1,0),sign)==(0,-sign,0),'handedness')
    n = mapped_direction((0,.8,.6),(1,0,0),(0,1,0),1)
    horizontal, cone = n[2], (n[1]+n[2])/sqrt(2)
    check(horizontal>0 and cone<0, 'light model mismatch')
    print('PASS gray max error',err,'gate, mirror, fit, TBN, horizontal vs cone',horizontal,cone)

if __name__ == '__main__':
    run()
