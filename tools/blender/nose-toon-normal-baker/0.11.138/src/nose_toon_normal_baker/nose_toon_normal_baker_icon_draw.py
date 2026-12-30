"""Shared antialiased glyph renderer for viewport cards and Blender previews."""
import math
import numpy as np
from . import nose_toon_normal_baker_brush_icons as glyphs

_SHADER=None
_BATCHES={}

def pixels(key,size,color):
    # Distance-field coverage creates a transparent, antialiased sidebar icon.
    y,x=np.mgrid[0:size,0:size];x=(x+.5)/size;y=(y+.5)/size
    distance=np.full((size,size),10.,dtype=np.float64)
    for path in glyphs.glyph(key):
        for a,b in zip(path,path[1:]):
            dx,dy=b[0]-a[0],b[1]-a[1];den=dx*dx+dy*dy
            t=np.clip(((x-a[0])*dx+(y-a[1])*dy)/max(den,1.e-12),0.,1.)
            d=np.hypot(x-a[0]-t*dx,y-a[1]-t*dy)
            distance=np.minimum(distance,d)
    result=np.empty((size,size,4),dtype=np.float32);result[:,:,:3]=color[:3]
    result[:,:,3]=np.clip((.030-distance)*size+.5,0.,1.)
    # Blender preview pixels use premultiplied alpha.
    result[:,:,:3] *= result[:,:,3,None]
    return result.ravel().tolist()

def draw(key,rect,color):
    import gpu
    from gpu_extras.batch import batch_for_shader
    global _SHADER
    if _SHADER is None:_SHADER=gpu.shader.from_builtin('UNIFORM_COLOR')
    cache_key=(key,tuple(rect));batch=_BATCHES.get(cache_key)
    if batch is None:
        x,y,w,h=rect;radius=min(w,h)*.027;vertices=[]
        for path in glyphs.glyph(key):
            points=[(x+px*w,y+py*h) for px,py in path]
            for a,b in zip(points,points[1:]):
                dx,dy=b[0]-a[0],b[1]-a[1];length=math.hypot(dx,dy)
                if length<1.e-9:continue
                nx,ny=-dy/length*radius,dx/length*radius
                q=((a[0]+nx,a[1]+ny),(a[0]-nx,a[1]-ny),(b[0]-nx,b[1]-ny),(b[0]+nx,b[1]+ny))
                vertices.extend((q[0],q[1],q[2],q[0],q[2],q[3]))
            for p in points:
                ring=[(p[0]+radius*math.cos(i*math.tau/8),p[1]+radius*math.sin(i*math.tau/8)) for i in range(8)]
                for i in range(8):vertices.extend((p,ring[i],ring[(i+1)%8]))
        if not vertices:return
        batch=batch_for_shader(_SHADER,'TRIS',{'pos':vertices})
        if len(_BATCHES)>160:_BATCHES.clear()
        _BATCHES[cache_key]=batch
    _SHADER.bind();_SHADER.uniform_float('color',color);batch.draw(_SHADER)

def shutdown():
    global _SHADER
    _SHADER=None;_BATCHES.clear()
