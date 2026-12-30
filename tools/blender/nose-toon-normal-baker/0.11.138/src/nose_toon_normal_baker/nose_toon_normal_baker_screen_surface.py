"""Visible screen-to-UV lookup for model-space shadow transport.

The mesh is rasterized only when camera/viewport changes. Sculpt reads this map
on the GPU, so separate packed UV islands share one physical screen trajectory.
No texture readback or image datablock is required by this module.
"""
from __future__ import annotations
import math
import numpy as np
from mathutils import Matrix

_SHADER_CACHE={}
_VERTEX='''
void main(){gl_Position=object_to_clip*vec4(position,1.0);mapped_uv=uv;triangle_id=triangle;}
'''
_FRAGMENT='''
void main(){screen_uv=vec4(mapped_uv,triangle_id+1.0,gl_FragCoord.z);}
'''
# Consumers declare screen_surface_uv as readonly RGBA32F image2D. Validity is
# B>0; alpha stores the nearest surface's [0,1] depth, not a binary validity bit.
LOOKUP_GLSL=r'''
bool screen_surface_lookup(vec2 pixel,out vec2 uv,out int triangle,out float depth){
 ivec2 size=imageSize(screen_surface_uv);ivec2 p=ivec2(floor(pixel));
 uv=vec2(0);triangle=-1;depth=1.0;
 if(any(lessThan(p,ivec2(0)))||any(greaterThanEqual(p,size)))return false;
 vec4 value=imageLoad(screen_surface_uv,p);
 if(value.b<.5)return false;
 uv=value.rg;triangle=int(value.b)-1;depth=value.a;return true;
}
'''

# Optional exact lookup keeps raster-selected visibility, then evaluates that
# triangle at the requested fractional pixel without mixing UV islands.
EXACT_LOOKUP_GLSL=LOOKUP_GLSL.replace('screen_surface_lookup(', 'screen_surface_lookup_nearest(')+r'''
vec4 screen_triangle_record(int index){
 ivec2 size=imageSize(screen_surface_triangles);
 return imageLoad(screen_surface_triangles,ivec2(index%size.x,index/size.x));
}
// Inverse of the fractional lookup: UV barycentrics retain the exact mesh
// position. Do not project the RGBA16F brush-position cache for transport;
// half precision can quantize adjacent normal texels to the same screen point.
// xyz is viewport pixels plus [0,1] depth. Visibility remains the caller's job.
bool screen_surface_project(vec2 uv,int triangle,out vec3 xyz){
 xyz=vec3(0);ivec2 size=imageSize(screen_surface_triangles);int first=triangle*5;
 if(triangle<0||first<0||first+4>=size.x*size.y)return false;
 vec4 a=screen_triangle_record(first),b=screen_triangle_record(first+1),c=screen_triangle_record(first+2);
 vec4 vs=screen_triangle_record(first+3),zs=screen_triangle_record(first+4);
 if(vs.w<.5||min(a.z,min(b.z,c.z))<=1.e-10)return false;
 vec2 ua=vec2(a.w,vs.x),e1=vec2(b.w,vs.y)-ua,e2=vec2(c.w,vs.z)-ua,d=uv-ua;
 float det=e1.x*e2.y-e1.y*e2.x;if(abs(det)<1.e-20)return false;
 float wb=(d.x*e2.y-d.y*e2.x)/det,wc=(e1.x*d.y-e1.y*d.x)/det;
 vec3 weights=vec3(1.-wb-wc,wb,wc)/vec3(a.z,b.z,c.z);
 float denom=dot(weights,vec3(1));if(denom<=1.e-10)return false;weights/=denom;
 xyz=vec3(a.xy*weights.x+b.xy*weights.y+c.xy*weights.z,dot(weights,zs.xyz));
 return xyz.z>=0.&&xyz.z<=1.;
}
bool screen_surface_lookup(vec2 pixel,out vec2 uv,out int triangle,out float depth){
 if(!screen_surface_lookup_nearest(pixel,uv,triangle,depth))return false;
 ivec2 size=imageSize(screen_surface_triangles);int first=triangle*5;
 if(triangle<0||first<0||first+4>=size.x*size.y)return true;
 vec4 a=screen_triangle_record(first),b=screen_triangle_record(first+1),c=screen_triangle_record(first+2);
 vec4 vs=screen_triangle_record(first+3),zs=screen_triangle_record(first+4);
 if(vs.w<.5)return true;
 vec2 e1=b.xy-a.xy,e2=c.xy-a.xy,d=pixel-a.xy;
 float det=e1.x*e2.y-e1.y*e2.x;if(abs(det)<1.e-10)return true;
 float wb=(d.x*e2.y-d.y*e2.x)/det,wc=(e1.x*d.y-e1.y*d.x)/det;
 vec3 weights=vec3(1.-wb-wc,wb,wc);
 // Do not extrapolate the selected front surface beyond its silhouette.
 if(any(lessThan(weights,vec3(-1.e-5))))return true;
 vec3 perspective=weights*vec3(a.z,b.z,c.z);
 float denom=dot(perspective,vec3(1));if(denom<=1.e-10)return true;
 perspective/=denom;
 vec2 exact_uv=vec2(dot(perspective,vec3(a.w,b.w,c.w)),dot(perspective,vs.xyz));
 float exact_depth=dot(weights,zs.xyz);if(exact_depth<0.||exact_depth>1.)return true;
 uv=exact_uv;depth=exact_depth;return true;
}
'''


def projected_triangle_records(clip,uv,screen_size):
 # Five RGBA records per original triangle; invalid/camera-crossing falls back.
 clip=np.asarray(clip,dtype=np.float64);uv=np.asarray(uv,dtype=np.float64)
 w=clip[...,3];valid=(w>1.e-8).all(axis=1);reciprocal=1./np.where(w>1.e-8,w,1.)
 screen=(clip[...,:2]*reciprocal[...,None]*.5+.5)*np.asarray(screen_size)
 records=np.zeros((len(clip),5,4),dtype=np.float32)
 records[:,:3,:2]=screen;records[:,:3,2]=reciprocal;records[:,:3,3]=uv[...,0]
 records[:,3,:3]=uv[...,1];records[:,3,3]=valid
 records[:,4,:3]=clip[...,2]*reciprocal*.5+.5
 return records


def lookup_triangle_numpy(records,triangle,pixels):
 values=np.asarray(records,dtype=np.float64)[np.asarray(triangle)]
 a,b,c=values[:,0],values[:,1],values[:,2];d=np.asarray(pixels)-a[:,:2]
 e1=b[:,:2]-a[:,:2];e2=c[:,:2]-a[:,:2]
 det=e1[:,0]*e2[:,1]-e1[:,1]*e2[:,0];det=np.where(abs(det)>1.e-10,det,1.)
 wb=(d[:,0]*e2[:,1]-d[:,1]*e2[:,0])/det;wc=(e1[:,0]*d[:,1]-e1[:,1]*d[:,0])/det
 weights=np.stack((1-wb-wc,wb,wc),axis=-1)
 perspective=weights*values[:,:3,2];perspective/=np.maximum(perspective.sum(axis=1,keepdims=True),1.e-10)
 uv=np.stack((np.sum(perspective*values[:,:3,3],axis=1),np.sum(perspective*values[:,3,:3],axis=1)),axis=-1)
 depth=np.sum(weights*values[:,4,:3],axis=1)
 valid=(values[:,3,3]>.5)&(weights.min(axis=1)>=-1.e-5)&(depth>=0)&(depth<=1)
 return uv,depth,valid


def project_triangle_numpy(records,triangle,uv):
 """CPU oracle for screen_surface_project; no visibility or UV-island lookup."""
 records=np.asarray(records,dtype=np.float64);triangle=np.asarray(triangle)
 in_range=(triangle>=0)&(triangle<len(records));values=records[np.clip(triangle,0,len(records)-1)]
 uvs=np.stack((values[:,:3,3],values[:,3,:3]),axis=-1)
 e1=uvs[:,1]-uvs[:,0];e2=uvs[:,2]-uvs[:,0];d=np.asarray(uv)-uvs[:,0]
 det=e1[:,0]*e2[:,1]-e1[:,1]*e2[:,0];safe=np.where(abs(det)>1.e-20,det,1.)
 wb=(d[:,0]*e2[:,1]-d[:,1]*e2[:,0])/safe;wc=(e1[:,0]*d[:,1]-e1[:,1]*d[:,0])/safe
 reciprocal=values[:,:3,2]
 weights=np.stack((1-wb-wc,wb,wc),axis=-1)/np.where(reciprocal>1.e-10,reciprocal,1.)
 denominator=weights.sum(axis=1,keepdims=True);weights/=np.where(denominator>1.e-10,denominator,1.)
 xy=np.sum(weights[...,None]*values[:,:3,:2],axis=1);depth=np.sum(weights*values[:,4,:3],axis=1)
 valid=in_range&(values[:,3,3]>.5)&(abs(det)>1.e-20)&(reciprocal.min(axis=1)>1.e-10)&(denominator[:,0]>1.e-10)&(depth>=0)&(depth<=1)
 return np.column_stack((xy,depth)),valid


def _shader(gpu):
 key=id(gpu)
 if key in _SHADER_CACHE:return _SHADER_CACHE[key]
 info=gpu.types.GPUShaderCreateInfo()
 info.vertex_in(0,'VEC3','position');info.vertex_in(1,'VEC2','uv');info.vertex_in(2,'FLOAT','triangle')
 vary=gpu.types.GPUStageInterfaceInfo('nnt_screen_surface')
 vary.smooth('VEC2','mapped_uv');vary.flat('FLOAT','triangle_id')
 info.vertex_out(vary);info.fragment_out(0,'VEC4','screen_uv');info.push_constant('MAT4','object_to_clip')
 info.vertex_source(_VERTEX);info.fragment_source(_FRAGMENT)
 result=gpu.shader.create_from_info(info);_SHADER_CACHE[key]=result;return result


def union_bounds(rectangles):
 """Exact disjoint rectangle union; adjacent equal runs share a dispatch."""
 rectangles=[tuple(map(int,r))for r in rectangles if r[2]>r[0] and r[3]>r[1]]
 if len(rectangles)<2:return rectangles
 edges=sorted({v for r in rectangles for v in (r[1],r[3])})
 output=[];active={}
 for y0,y1 in zip(edges,edges[1:]):
  spans=sorted((x0,x1)for x0,a,x1,b in rectangles if a<=y0 and b>=y1)
  merged=[]
  for x0,x1 in spans:
   if merged and x0<=merged[-1][1]:merged[-1]=(merged[-1][0],max(merged[-1][1],x1))
   else:merged.append((x0,x1))
  next_active={}
  for span in merged:
   if span in active:
    index=active[span];old=output[index];output[index]=(old[0],old[1],old[2],y1)
   else:index=len(output);output.append((span[0],y0,span[1],y1))
   next_active[span]=index
  active=next_active
 return output


def tiled_union_bounds(lo,hi,dimensions,tile):
 """Exact union of outward-snapped UV tiles, without scanning all triangles per row."""
 if len(lo)==0:return []
 # Small footprints are cheaper with the existing sweep. Both paths produce
 # the same disjoint texel coverage; this threshold never changes the brush.
 if len(lo)<256:
  return union_bounds(np.unique(np.concatenate((lo,hi),axis=1),axis=0).tolist())
 columns,rows=((np.asarray(dimensions,dtype=np.int64)+tile-1)//tile).tolist()
 starts=np.asarray(lo,dtype=np.int64)//tile
 ends=(np.asarray(hi,dtype=np.int64)+tile-1)//tile
 difference=np.zeros((rows+1,columns+1),dtype=np.int32)
 np.add.at(difference,(starts[:,1],starts[:,0]),1)
 np.add.at(difference,(starts[:,1],ends[:,0]),-1)
 np.add.at(difference,(ends[:,1],starts[:,0]),-1)
 np.add.at(difference,(ends[:,1],ends[:,0]),1)
 occupied=difference.cumsum(axis=0).cumsum(axis=1)[:rows,:columns]>0
 output=[];active={};width,height=map(int,dimensions)
 for y,row in enumerate(occupied):
  transitions=np.flatnonzero(np.diff(np.concatenate(([False],row,[False]))))
  next_active={};y0=y*tile;y1=min(height,y0+tile)
  for left,right in transitions.reshape(-1,2):
   span=(int(left)*tile,min(width,int(right)*tile))
   if span in active:
    index=active[span];old=output[index];output[index]=(old[0],old[1],old[2],y1)
   else:index=len(output);output.append((span[0],y0,span[1],y1))
   next_active[span]=index
  active=next_active
 return output


def clipped_triangle_uv(clip,uv,center,radius,screen_size):
 """Clip in homogeneous space; UV interpolation remains perspective-correct."""
 size=np.asarray(screen_size,dtype=np.float64);c=np.asarray(center,dtype=np.float64)
 low=(c-radius)/size*2.-1.;high=(c+radius)/size*2.-1.
 vertices=np.concatenate((clip,uv),axis=1)
 # w>0 first keeps camera-plane crossings bounded. Screen rectangle clipping
 # automatically interpolates UV before the perspective divide.
 planes=((np.array((0.,0.,0.,1.)),1.e-8),
         (np.array((1.,0.,0.,-low[0])),0.),(np.array((-1.,0.,0.,high[0])),0.),
         (np.array((0.,1.,0.,-low[1])),0.),(np.array((0.,-1.,0.,high[1])),0.))
 for plane,bias in planes:
  if len(vertices)==0:break
  distance=vertices[:,:4]@plane-bias
  inside=distance>=0
  if inside.all():continue
  if not inside.any():return np.empty((0,2))
  result=[]
  for j in range(len(vertices)):
   k=(j+1)%len(vertices)
   if inside[j]:result.append(vertices[j])
   if inside[j]!=inside[k]:
    a=distance[j]/(distance[j]-distance[k]);result.append(vertices[j]+a*(vertices[k]-vertices[j]))
  vertices=np.asarray(result)
 return vertices[:,4:6]


class ScreenSurfaceMap:
 def __init__(self,surface,gpu_module=None):
  from gpu_extras.batch import batch_for_shader
  self.metadata=surface.metadata if hasattr(surface,'metadata') else surface
  self.gpu=gpu_module if gpu_module is not None else surface.gpu
  self.texture=None;self.depth_texture=None;self.framebuffer=None;self.lookup_texture=None;self.key=None;self.render_count=0
  self.size=(0,0);self.object_to_clip=None;self.screen_lower=None;self.screen_upper=None;self.screen_visible=None
  self._decode_key=None;self._decode_inverse=None
  self._screen_bin_size=64;self._screen_bins=None;self._screen_bin_overflow=np.empty(0,dtype=np.int32)
  # For dense meshes, rebuilding a Python tile list costs more than the
  # vectorized AABB scan it is meant to accelerate (and blocks orbiting).
  # Keep bins for the small/medium meshes where they win; dense meshes use
  # the exact full scan until a future GPU broad phase is available.
  self._screen_bin_triangle_limit=8192
  positions=np.asarray(self.metadata['positions'],np.float32)[self.metadata['vertices']]
  self.triangle_positions=positions
  # Metadata belongs to this immutable surface generation. Avoid converting
  # every UV on every dab before selecting the nearby triangles.
  self.triangle_uv=np.asarray(self.metadata['uv'],dtype=np.float64)
  self.uv_lower=self.triangle_uv.min(axis=1);self.uv_upper=self.triangle_uv.max(axis=1)
  count=len(positions)
  self.shader=_shader(self.gpu)
  self.batch=batch_for_shader(self.shader,'TRIS',{'position':positions.reshape(-1,3),
      'uv':np.asarray(self.metadata['uv'],np.float32).reshape(-1,2),
      'triangle':np.repeat(np.arange(count,dtype=np.float32),3)})

 def update(self,screen_matrix,screen_size,position_decode=None):
  """screen_matrix maps packed position texels; decode removes that packing."""
  size=tuple(max(1,int(v))for v in screen_size)
  matrix=np.asarray(screen_matrix,dtype=np.float64).reshape(4,4)
  if position_decode is not None:
   decode=np.asarray(position_decode,dtype=np.float64).reshape(4,4)
   decode_key=decode.tobytes()
   if decode_key!=self._decode_key:
    self._decode_inverse=np.linalg.inv(decode);self._decode_key=decode_key
   matrix=matrix@self._decode_inverse
  key=(size,matrix.tobytes())
  if key==self.key:return False
  gpu=self.gpu
  if self.texture is None or size!=self.size:
   texture=gpu.types.GPUTexture(size,format='RGBA32F')
   depth=gpu.types.GPUTexture(size,format='DEPTH_COMPONENT32F')
   framebuffer=gpu.types.GPUFrameBuffer(color_slots=(texture,),depth_slot=depth)
  else:texture,depth,framebuffer=self.texture,self.depth_texture,self.framebuffer
  viewport=gpu.state.viewport_get();blend=gpu.state.blend_get();test=gpu.state.depth_test_get();mask=gpu.state.depth_mask_get()
  try:
   with framebuffer.bind():
    gpu.state.viewport_set(0,0,*size);gpu.state.blend_set('NONE');gpu.state.depth_test_set('LESS_EQUAL');gpu.state.depth_mask_set(True)
    framebuffer.clear(color=(0.,0.,0.,1.),depth=1.)
    self.shader.bind();self.shader.uniform_float('object_to_clip',Matrix(matrix.tolist()));self.batch.draw(self.shader)
  finally:
   gpu.state.viewport_set(*viewport);gpu.state.blend_set(blend);gpu.state.depth_test_set(test);gpu.state.depth_mask_set(mask)
  self.texture,self.depth_texture,self.framebuffer=texture,depth,framebuffer
  self.size=size;self.object_to_clip=matrix;self.render_count+=1
  self._project_bounds()
  self._build_screen_bins()
  records=projected_triangle_records(self.clip_positions,self.metadata['uv'],self.size).reshape(-1,4)
  table_width=min(1024,max(1,len(records)));table_height=max(1,math.ceil(len(records)/table_width))
  packed=np.zeros((table_width*table_height,4),np.float32);packed[:len(records)]=records
  self.lookup_texture=gpu.types.GPUTexture((table_width,table_height),format='RGBA32F',data=gpu.types.Buffer('FLOAT',packed.size,packed.reshape(-1)))
  self.key=key
  return True

 def _build_screen_bins(self):
  """Build a conservative screen AABB index for repeated large dabs."""
  if self.screen_lower is None or self.screen_upper is None:return
  if len(self.screen_lower)>self._screen_bin_triangle_limit:
   self._screen_bins=None
   self._screen_bin_overflow=np.empty(0,dtype=np.int32)
   return
  tile=self._screen_bin_size;cols=max(1,math.ceil(self.size[0]/tile));rows=max(1,math.ceil(self.size[1]/tile))
  bins=[[] for _ in range(cols*rows)];overflow=[]
  for index,(low,high,visible) in enumerate(zip(self.screen_lower,self.screen_upper,self.screen_visible)):
   if not visible:continue
   lo=np.maximum(0.,np.where(np.isfinite(low),low,0.));hi=np.minimum(np.asarray(self.size,dtype=np.float64),np.where(np.isfinite(high),high,0.))
   if np.any(hi<=lo):continue
   left,right=int(lo[0]//tile),int(max(0.,(hi[0]-1.e-9))//tile)
   top,bottom=int(lo[1]//tile),int(max(0.,(hi[1]-1.e-9))//tile)
   if right-left+1>cols//2 or bottom-top+1>rows//2:
    overflow.append(index);continue
   for y in range(max(0,top),min(rows-1,bottom)+1):
    for x in range(max(0,left),min(cols-1,right)+1):bins[y*cols+x].append(index)
  self._screen_bins=(cols,rows,[np.asarray(v,dtype=np.int32) for v in bins])
  self._screen_bin_overflow=np.asarray(overflow,dtype=np.int32)

 def _project_bounds(self):
  p=self.triangle_positions.astype(np.float64);m=self.object_to_clip
  clip=p@m[:,:3].T+m[:,3]
  self.clip_positions=clip
  w=clip[...,3];front=w>1.e-8
  xy=(clip[...,:2]/np.where(front,w,1.)[...,None]*.5+.5)*np.asarray(self.size)
  lower=xy.min(axis=1);upper=xy.max(axis=1)
  # Triangles crossing the near plane may project outside corner bounds.
  # Keep them conservatively eligible instead of dropping a visible sliver.
  crossing=front.any(axis=1)&~front.all(axis=1)
  lower[crossing]=(0.,0.);upper[crossing]=self.size
  self.screen_lower=lower;self.screen_upper=upper
  self.screen_visible=front.any(axis=1)

 def brush_triangles(self,center,radius):
  if self.screen_lower is None:return np.empty(0,dtype=np.int32)
  center=np.asarray(center,dtype=np.float64);radius=max(0.,float(radius))+1.5
  candidate=None
  if self._screen_bins is not None:
   cols,rows,bins=self._screen_bins;tile=self._screen_bin_size
   left=max(0,int(math.floor((center[0]-radius)/tile)));right=min(cols-1,int(math.floor((center[0]+radius)/tile)))
   top=max(0,int(math.floor((center[1]-radius)/tile)));bottom=min(rows-1,int(math.floor((center[1]+radius)/tile)))
   if left<=right and top<=bottom:
    parts=[bins[y*cols+x] for y in range(top,bottom+1) for x in range(left,right+1) if len(bins[y*cols+x])]
    if len(self._screen_bin_overflow):parts.append(self._screen_bin_overflow)
    if parts:
     candidate=np.unique(np.concatenate(parts))
     if len(candidate)>=len(self.screen_lower)*.8: candidate=None
  ids=np.arange(len(self.screen_lower),dtype=np.int32) if candidate is None else candidate
  closest=np.maximum(self.screen_lower[ids],np.minimum(center,self.screen_upper[ids]))
  hit=self.screen_visible[ids]&(np.sum((closest-center)**2,axis=1)<=radius*radius)
  return ids[hit].astype(np.int32)

 def brush_uv_bounds(self,center,radius,width,height,padding=2,*,gpu_footprint=False):
  """Disjoint UV broad phase; exact footprint stays in the caller's GPU shader."""
  ids=self.brush_triangles(center,radius)
  if len(ids)==0:return []
  dimensions=np.asarray((width,height),dtype=np.int64)
  # The GPU already tests each texel's exact projected position, circle and
  # visible owner. A conservative whole-triangle UV bound is therefore safe;
  # clipping every thin eyelid triangle in Python only duplicates that work.
  # Vectorize the broad phase and let the resident GPU footprint reject extra
  # texels, preserving visibility and all pixel results.
  if gpu_footprint:
   lows=self.uv_lower[ids].copy();highs=self.uv_upper[ids].copy()
   # A large UV triangle can otherwise turn a small brush into two full-canvas
   # dispatches and a full-canvas dirty ROI. Keep the fast GPU broad phase for
   # ordinary eye triangles, but clip the few expensive partial intersections.
   # Completely contained screen triangles need no clipping: their entire UV
   # footprint is already relevant. Camera-plane crossings stay conservative.
   extent=np.maximum(0.,np.minimum(1.,highs)-np.maximum(0.,lows))*dimensions
   limit=max(65536.,float(width)*float(height)/64.)
   radius=max(0.,float(radius))+1.5;center=np.asarray(center,dtype=np.float64)
   contained=(np.all(self.clip_positions[ids,:,3]>1.e-8,axis=1)
       &np.all(self.screen_lower[ids]>center-radius+1.e-7,axis=1)
       &np.all(self.screen_upper[ids]<center+radius-1.e-7,axis=1))
   expensive=(np.prod(extent,axis=1)>limit)&~contained
   valid=np.ones(len(ids),dtype=bool)
   for index in np.flatnonzero(expensive):
    triangle=ids[index]
    points=clipped_triangle_uv(self.clip_positions[triangle],self.triangle_uv[triangle],center,radius,self.size)
    if len(points)==0:valid[index]=False;continue
    lows[index]=points.min(axis=0);highs[index]=points.max(axis=0)
   lows=lows[valid];highs=highs[valid]
  else:
   radius=max(0.,float(radius))+1.5;center=np.asarray(center,dtype=np.float64)
   contained=(np.all(self.clip_positions[ids,:,3]>1.e-8,axis=1)
       &np.all(self.screen_lower[ids]>center-radius+1.e-7,axis=1)
       &np.all(self.screen_upper[ids]<center+radius-1.e-7,axis=1))
   lows=[self.uv_lower[ids[contained]]];highs=[self.uv_upper[ids[contained]]]
   for triangle in ids[~contained]:
    points=clipped_triangle_uv(self.clip_positions[triangle],self.triangle_uv[triangle],center,radius,self.size)
    if len(points)==0:continue
    lows.append(points.min(axis=0)[None,:]);highs.append(points.max(axis=0)[None,:])
   lows=np.concatenate(lows);highs=np.concatenate(highs)
  lo=np.maximum(0,np.floor(lows*dimensions).astype(np.int64)-padding)
  hi=np.minimum(dimensions,np.ceil(highs*dimensions).astype(np.int64)+padding+1)
  valid=np.all(hi>lo,axis=1);lo=lo[valid];hi=hi[valid]
  # A few extra border texels are cheaper than dozens of tiny dispatches.
  # Snap outward, then union: no covered pixel is removed or processed twice.
  # Dispatching a separate compute rectangle for each thin eyelid UV island
  # costs more than evaluating a few surrounding texels. A 64 texel tile keeps
  # the eye stroke in a handful of coherent GPU launches while the exact
  # triangle/visibility tests still reject every outside texel.
  tile=64 if gpu_footprint else 32
  lo=lo//tile*tile;hi=np.minimum(dimensions,((hi+tile-1)//tile)*tile)
  # Many neighboring triangles have identical tile bounds; removing duplicate
  # rectangles avoids quadratic work in the disjoint-union sweep.
  return tiled_union_bounds(lo,hi,dimensions,tile)

 def close(self):
  self.texture=None;self.depth_texture=None;self.framebuffer=None;self.lookup_texture=None;self.batch=None;self.key=None
  self.metadata=None;self.triangle_positions=None;self.screen_lower=None;self.screen_upper=None;self.clip_positions=None
  self.triangle_uv=None;self.uv_lower=None;self.uv_upper=None;self._decode_key=None;self._decode_inverse=None;self._screen_bins=None;self._screen_bin_overflow=None
