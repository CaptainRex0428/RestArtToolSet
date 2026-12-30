"""Screen-continuous normal strokes on disjoint visible UV charts.

The immutable screen atlas supplies exact projected triangle positions. Brush
dispatches cover its disjoint UV rectangles; resolve accumulates the analytic
stamp differential instead of differentiating visibility-clipped heights.
Smoothing reads a completed scratch snapshot, never a neighbor being written.
"""
from __future__ import annotations

import math
import inspect
from functools import lru_cache
import numpy as np
from types import SimpleNamespace
from . import nose_toon_normal_baker_screen_surface as screen_surface
from . import nose_toon_normal_baker_surface_reference as surface_reference
from . import nose_toon_normal_baker_auxiliary_normal as auxiliary

_SHADERS = {}


def smooth_edge_neighbors(metadata):
    vertices = np.asarray(metadata['vertices'])
    positions = np.asarray(metadata['positions'], dtype=np.float64)
    neighbors = np.zeros((len(vertices), 4), dtype=np.float32)
    if not len(vertices):
        return neighbors
    corners = np.asarray(metadata['table']).reshape(-1, 7, 4)[:, 3:6, :3]
    scale = max(float(np.ptp(positions, axis=0).max()), 1.e-12)
    keys = np.round((positions-positions.min(axis=0))/(scale*1.e-7)).astype(np.int64)
    _, vertex_keys = np.unique(keys, axis=0, return_inverse=True)
    first = np.tile(np.asarray((0, 1, 2)), len(vertices))
    second = np.tile(np.asarray((1, 2, 0)), len(vertices))
    triangles = np.repeat(np.arange(len(vertices)), 3)
    slots = np.tile(np.arange(3), len(vertices))
    a = vertex_keys[vertices[triangles, first]]
    b = vertex_keys[vertices[triangles, second]]
    swapped = b < a
    low = np.minimum(a, b)
    high = np.maximum(a, b)
    first, second = np.where(swapped, second, first), np.where(swapped, first, second)
    valid = np.flatnonzero(low != high)
    order = valid[np.lexsort((high[valid], low[valid]))]
    if not len(order):
        return neighbors
    starts = np.r_[0, np.flatnonzero((np.diff(low[order]) != 0) | (np.diff(high[order]) != 0)) + 1]
    counts = np.diff(np.r_[starts, len(order)])
    pair_start = starts[counts == 2]
    left, right = order[pair_start], order[pair_start+1]
    ta, tb = triangles[left], triangles[right]
    # Use the same float32 dot accumulation as the scalar implementation.
    d0 = np.einsum('ij,ij->i', corners[ta, first[left]], corners[tb, first[right]])
    d1 = np.einsum('ij,ij->i', corners[ta, second[left]], corners[tb, second[right]])
    good = (ta != tb) & (d0 >= .966) & (d1 >= .966)
    left, right, ta, tb = left[good], right[good], ta[good], tb[good]
    neighbors[ta, slots[left]] = tb+1
    neighbors[tb, slots[right]] = ta+1
    return neighbors


def _smooth_edge_texture(session,surface):
 if getattr(session,'_normal_smooth_edge_metadata',None) is not surface.metadata:
  values=smooth_edge_neighbors(surface.metadata)
  session._normal_smooth_edge_texture=surface_reference._packed_texture(session.gpu_module,values,surface.table_width)
  session._normal_smooth_edge_metadata=surface.metadata
 return session._normal_smooth_edge_texture


def _smoothing_screen_margin(atlas,width,height):
 """Conservative projected one-UV-texel halo, cached until the view changes.

 The derivative numerator of a perspective projection is linear over a UV
 triangle. Its vertex maximum and minimum clip W bound the entire triangle,
 including a one-texel extrapolation. This keeps remote-island scratch reads
 initialized even on low-resolution canvases or strongly stretched UVs.
 """
 key=(atlas.key,width,height)
 if getattr(atlas,'_normal_smoothing_margin_key',None)==key:
  return atlas._normal_smoothing_margin
 clip=np.asarray(atlas.clip_positions,dtype=np.float64)
 uv=np.asarray(atlas.metadata['uv'],dtype=np.float64)
 e1=uv[:,1]-uv[:,0];e2=uv[:,2]-uv[:,0]
 det=e1[:,0]*e2[:,1]-e1[:,1]*e2[:,0]
 valid=(np.abs(det)>1.e-20)&(clip[...,3].min(axis=1)>1.e-10)
 margin=2.
 if np.any(valid):
  c=clip[valid];e1=e1[valid];e2=e2[valid];det=det[valid]
  d1=c[:,1]-c[:,0];d2=c[:,2]-c[:,0]
  du=(d1*e2[:,1,None]-d2*e1[:,1,None])/det[:,None]/width
  dv=(d2*e1[:,0,None]-d1*e2[:,0,None])/det[:,None]/height
  w=c[...,3];minimum=w.min(axis=1)-np.abs(du[:,3])-np.abs(dv[:,3])
  if np.any(minimum<=1.e-10):margin=float(max(atlas.size))
  else:
   scale=np.asarray(atlas.size,dtype=np.float64)*.5
   nu=du[:,None,:2]*w[...,None]-c[...,:2]*du[:,None,3,None]
   nv=dv[:,None,:2]*w[...,None]-c[...,:2]*dv[:,None,3,None]
   # A diagonal step also changes each derivative numerator linearly.
   cross=du[:,:2]*dv[:,3,None]-dv[:,:2]*du[:,3,None]
   u=(np.abs(nu).max(axis=1)+np.abs(cross))*scale/minimum[:,None]**2
   v=(np.abs(nv).max(axis=1)+np.abs(cross))*scale/minimum[:,None]**2
   margin=max(2.,float(np.max(np.linalg.norm(u,axis=1)+np.linalg.norm(v,axis=1)))+2.)
 margin=min(margin,float(max(atlas.size))*2.)
 atlas._normal_smoothing_margin_key=key;atlas._normal_smoothing_margin=margin
 return margin


@lru_cache(maxsize=8)
def _supports_gpu_footprint(method):
 """An older atlas may survive a reload; its exact CPU bounds remain valid."""
 parameters=inspect.signature(method).parameters
 return ('gpu_footprint' in parameters or any(
     p.kind==inspect.Parameter.VAR_KEYWORD for p in parameters.values()))


def _brush_uv_bounds(atlas,center,radius,width,height):
 # Select the API before invoking it: never catch a TypeError from inside the
 # actual bounds implementation, which would hide an unrelated painting bug.
 if _supports_gpu_footprint(type(atlas).brush_uv_bounds):
  return atlas.brush_uv_bounds(center,radius,width,height,padding=2,gpu_footprint=True)
 return atlas.brush_uv_bounds(center,radius,width,height,padding=2)

# Both brush engines use a canonical-resolution, same-owner covered donor.
# This table is built once on the GPU; a narrow triangle can have its only
# covered texel arbitrarily far from the visible tip or the UV incenter.
PERMISSION_DONOR_GLSL = r'''
bool permission_fallback_donor(int owner,out ivec2 donor) {
 ivec2 size=imageSize(surface_permission_donors);
 uint index=imageLoad(surface_permission_donors,ivec2(owner%size.x,owner/size.x)).r;
 if(index==0xffffffffu)return false;
 donor=ivec2(int(index)%image_size.x,int(index)/image_size.x);
 vec4 geometry=texelFetch(surface_geometry,donor,0);
 return int(geometry.x)-1==owner && geometry.y>=-.5;
}
'''

_PERMISSION_DONOR_SOURCE = r'''
void main() {
 ivec2 p=ivec2(gl_GlobalInvocationID.xy),output_size=imageSize(surface_permission_donors);
 if(initialize!=0){
  if(all(lessThan(p,output_size)))imageStore(surface_permission_donors,p,uvec4(0xffffffffu));
  return;
 }
 ivec2 size=textureSize(surface_geometry,0);
 if(any(greaterThanEqual(p,size)))return;
 vec4 geometry=texelFetch(surface_geometry,p,0);int owner=int(geometry.x)-1;
 if(owner<0 || geometry.y<-.5 || texelFetch(surface_mask,p,0).r<=0.)return;
 imageAtomicMin(surface_permission_donors,ivec2(owner%output_size.x,owner/output_size.x),uint(p.y*size.x+p.x));
}
'''


def _permission_donor_texture(session,surface):
 key=(id(surface.geometry_texture),id(session.surface_mask_texture))
 if getattr(session,'_surface_permission_donor_key',None)==key:
  return session._surface_permission_donor_texture
 gpu=session.gpu_module;shader_key=(id(gpu),'permission_donor')
 shader=_SHADERS.get(shader_key)
 if shader is None:
  info=gpu.types.GPUShaderCreateInfo();info.local_group_size(16,16,1)
  info.sampler(0,'FLOAT_2D','surface_geometry');info.sampler(1,'FLOAT_2D','surface_mask')
  info.image(0,'R32UI','UINT_2D','surface_permission_donors',qualifiers={'READ','WRITE'})
  info.push_constant('INT','initialize')
  info.compute_source(_PERMISSION_DONOR_SOURCE);shader=gpu.shader.create_from_info(info)
  _SHADERS[shader_key]=shader
 width=surface.table_width;height=max(1,math.ceil(len(surface.metadata['donors'])/width))
 texture=gpu.types.GPUTexture((width,height),format='R32UI')
 shader.bind();shader.uniform_sampler('surface_geometry',surface.geometry_texture)
 shader.uniform_sampler('surface_mask',session.surface_mask_texture);shader.image('surface_permission_donors',texture)
 shader.uniform_int('initialize',1);gpu.compute.dispatch(shader,math.ceil(width/16),math.ceil(height/16),1)
 shader.uniform_int('initialize',0)
 gpu.compute.dispatch(shader,math.ceil(surface.width/16),math.ceil(surface.height/16),1)
 session._surface_permission_donor_texture=texture;session._surface_permission_donor_key=key
 return texture


_COMMON = screen_surface.EXACT_LOOKUP_GLSL + PERMISSION_DONOR_GLSL + r'''
vec4 record_at(int triangle,int offset) {
 int i=triangle*7+offset;
 return texelFetch(surface_triangles,ivec2(i%table_width,i/table_width),0);
}
int triangle_at(ivec2 p) {
 if(any(lessThan(p,ivec2(0)))||any(greaterThanEqual(p,image_size)))return -1;
 return int(texelFetch(surface_geometry,p,0).x)-1;
}
bool same_chart(ivec2 p,int triangle) {
 int other=triangle_at(p);
 return other>=0 && triangle>=0 && texelFetch(surface_mask,p,0).r>.0
     && int(record_at(other,6).x)==int(record_at(triangle,6).x);
}
bool smooth_neighbors(int a,int b) {
 if(a<0||b<0)return false;
 if(a==b)return true;
 ivec3 links=ivec3(texelFetch(surface_smooth_edges,ivec2(a%table_width,a/table_width),0).xyz)-ivec3(1);
 return any(equal(links,ivec3(b)));
}
vec2 surface_uv_at(ivec2 p,int triangle);
float writable_weight(ivec2 p) {
 ivec2 donor=p;vec4 geometry=texelFetch(surface_geometry,p,0);
 if(texelFetch(surface_mask,p,0).r<=0.) {
  if(geometry.y>=-1.)return 0.;
  int triangle=int(geometry.x)-1;float best=1.e30;
  // Conservative coverage plus padding can put the outer gutter three texels
  // from real coverage. Find permissions at its physical boundary, preserving
  // the same-owner preference and both donor and destination freeze masks.
  vec2 boundary=surface_uv_at(p,triangle)*vec2(image_size);
  ivec2 center=clamp(ivec2(floor(boundary)),ivec2(0),image_size-1);
  for(int y=-2;y<=2;++y)for(int x=-2;x<=2;++x){
   ivec2 q=center+ivec2(x,y);int other=triangle_at(q);
   if(other<0||texelFetch(surface_mask,q,0).r<=0.||!smooth_neighbors(triangle,other))continue;
   vec2 delta=vec2(q)+.5-boundary;
   float d=dot(delta,delta);if(other!=triangle)d+=25.;
   if(d<best){best=d;donor=q;}
  }
  if(best>1.e29 && !permission_fallback_donor(triangle,donor))return 0.;
 }
 return clamp(texelFetch(mask_texture,donor,0).r,0.,1.)
     *(1.-clamp(texelFetch(freeze_texture,donor,0).r,0.,1.))
     *(all(equal(donor,p))?1.:(1.-clamp(texelFetch(freeze_texture,p,0).r,0.,1.)));
}
vec2 surface_uv_at(ivec2 p,int triangle) {
 vec2 uv=(vec2(p)+.5)/vec2(image_size);
 if(texelFetch(surface_geometry,p,0).y>=-1.)return uv;
 // Gutter texels have triangle ownership but lie outside its UV polygon.
 // Extrapolating that polygon's plane creates false depth differences against
 // a curved adjacent face and leaves the gutter unpainted. Evaluate the
 // closest real edge instead; the encoded texel still uses its owner's TBN.
 vec2 a=vec2(record_at(triangle,0).w,record_at(triangle,1).w);
 vec2 b=vec2(record_at(triangle,2).w,record_at(triangle,3).w);
 vec2 c=vec2(record_at(triangle,4).w,record_at(triangle,5).w);
 vec2 e1=b-a,e2=c-a,d=uv-a;float det=e1.x*e2.y-e1.y*e2.x;
 if(abs(det)<1.e-20)return uv;
 float wb=(d.x*e2.y-d.y*e2.x)/det,wc=(e1.x*d.y-e1.y*d.x)/det;
 // Snap texels within roughly two atlas samples of a shared edge to the
 // geometric edge. UV islands often have different texel densities; without
 // this tiny snap the two sides evaluate a steep brush falloff at different
 // screen points and produce a one-pixel normal spike despite identical
 // world-space geometry. The snap is only used for the edge transport and
 // preserves hard custom normals because neighbor admission is separate.
 float edge_epsilon=2./float(max(image_size.x,image_size.y));
 if(wb>=edge_epsilon&&wc>=edge_epsilon&&1.-wb-wc>=edge_epsilon)return uv;
 if(wb>=0.&&wc>=0.&&wb+wc<=1. && min(wb,min(wc,1.-wb-wc))>=0.){
  float wa=1.-wb-wc;float minimum=min(wa,min(wb,wc));
  if(minimum>=edge_epsilon)return uv;
 }
 vec2 ab=a+e1*clamp(dot(uv-a,e1)/max(dot(e1,e1),1.e-20),0.,1.);
 vec2 bc=c-b;bc=b+bc*clamp(dot(uv-b,bc)/max(dot(bc,bc),1.e-20),0.,1.);
 vec2 ca=a-c;ca=c+ca*clamp(dot(uv-c,ca)/max(dot(ca,ca),1.e-20),0.,1.);
 vec2 closest=dot(uv-ab,uv-ab)<dot(uv-bc,uv-bc)?ab:bc;
 return dot(uv-ca,uv-ca)<dot(uv-closest,uv-closest)?ca:closest;
}
bool projected_at(ivec2 p,out vec3 point) {
 int triangle=triangle_at(p);
 return triangle>=0 && screen_surface_project(surface_uv_at(p,triangle),triangle,point);
}
bool visible_at(vec3 point,int owner) {
 vec2 uv;int triangle;float depth;
 if(!screen_surface_lookup(point.xy,uv,triangle,depth))return false;
 // A fixed depth epsilon alone is unsafe in orthographic views with a long
 // clip range: even the back of the head can be within .001 of the front.
 // UV islands can meet on a smooth geometric edge. A neighboring island is
 // valid there too; an unrelated overlapping/back surface is never admitted.
 if(int(record_at(owner,6).x)!=int(record_at(triangle,6).x)
    && !smooth_neighbors(owner,triangle))return false;
 return abs(point.z-depth)<1.e-5;
}
float brush_weight(vec2 delta);
bool normal_inside_triangle(vec2 uv,int triangle) {
 vec2 a=vec2(record_at(triangle,0).w,record_at(triangle,1).w);
 vec2 b=vec2(record_at(triangle,2).w,record_at(triangle,3).w);
 vec2 c=vec2(record_at(triangle,4).w,record_at(triangle,5).w);
 vec2 ab=b-a,ac=c-a,d=uv-a;float determinant=ab.x*ac.y-ab.y*ac.x;
 if(abs(determinant)<1.e-20)return false;
 vec2 weights=vec2(d.x*ac.y-d.y*ac.x,ab.x*d.y-ab.y*d.x)/determinant;
 return min(weights.x,weights.y)>=-1.e-6&&weights.x+weights.y<=1.000001;
}
// A visible eye slit can sample a texel whose centre lies behind an eyelid.
// Test the texel's finite bilinear support, retaining exact owner and depth.
// This never grants permission to an unrelated or completely hidden layer.
vec4 normal_supported_position_at(ivec2 p) {
 vec3 raw=vec3(0);bool projected_ok=projected_at(p,raw);
 if(!projected_ok)return vec4(0);
 vec4 projected_center=vec4(raw,projected_ok?1.:0.);
 int owner=int(texelFetch(surface_geometry,p,0).x)-1;
 if(owner<0)return vec4(projected_center.xyz,0.);
 if(projected_center.w>.5&&visible_at(projected_center.xyz,owner))return projected_center;
 vec2 uv=(vec2(p)+.5)/vec2(image_size);vec4 best=vec4(projected_center.xyz,0.);float distance=1.e30;
 for(int y=-1;y<=1;++y)for(int x=-1;x<=1;++x){
  if(x==0&&y==0)continue;
  vec2 query=uv+vec2(x,y)*.875/vec2(image_size);vec3 projected;
  if(!normal_inside_triangle(query,owner)||!screen_surface_project(query,owner,projected))continue;
  vec2 visible_uv;int visible;float depth;
  if(!screen_surface_lookup(projected.xy,visible_uv,visible,depth)||visible!=owner
     ||abs(projected.z-depth)>=1.e-5
     ||any(greaterThanEqual(abs(visible_uv*vec2(image_size)-(vec2(p)+.5)),vec2(1.))))continue;
  if(brush_weight(projected.xy-center)<=0.
     &&(has_mirror==0||brush_weight(projected.xy-mirror_center)<=0.))continue;
  float squared=dot(projected.xy-projected_center.xy,projected.xy-projected_center.xy);
  if(squared<distance){best=vec4(projected,1.);distance=squared;}
 }
 if(best.w>.5)return best;
 // Sparse UV probes can jump across a one-screen-pixel eye slit. Inspect
 // actual raster samples in the projected tent support when they all miss.
 // Intersect each brush separately (including symmetry), never scan the
 // potentially large empty rectangle between mirrored brush centres.
 vec2 low=vec2(1.e30),high=vec2(-1.e30);
 for(int y=-1;y<=1;y+=2)for(int x=-1;x<=1;x+=2){
  vec3 projected;
  if(!screen_surface_project(uv+vec2(x,y)/vec2(image_size),owner,projected))return best;
  low=min(low,projected.xy);high=max(high,projected.xy);
 }
 ivec2 screen_size=imageSize(screen_surface_uv);
 float brush_extent=radius*(int(tip.x)==1?max(1.,tip.z):1.);
 for(int mirrored=0;mirrored<2;++mirrored){
  if(mirrored!=0&&has_mirror==0)break;
  vec2 brush_center=mirrored==0?center:mirror_center;
  vec2 clipped_low=max(vec2(0),max(low,brush_center-vec2(brush_extent)));
  vec2 clipped_high=min(vec2(screen_size)-vec2(1),min(high,brush_center+vec2(brush_extent)));
  if(any(greaterThan(clipped_low,clipped_high)))continue;
  ivec2 first=ivec2(floor(clipped_low)),last=ivec2(floor(clipped_high));
  for(int y=first.y;y<=last.y;++y)for(int x=first.x;x<=last.x;++x){
   vec2 pixel=vec2(x,y)+.5;
   if(brush_weight(pixel-brush_center)<=0.)continue;
   vec2 visible_uv;int visible;float depth;
   if(!screen_surface_lookup(pixel,visible_uv,visible,depth)||visible!=owner
      ||any(greaterThanEqual(abs(visible_uv*vec2(image_size)-(vec2(p)+.5)),vec2(1.)))
      ||!normal_inside_triangle(visible_uv,owner))continue;
   vec3 projected;
   if(!screen_surface_project(visible_uv,owner,projected)||abs(projected.z-depth)>=1.e-5)continue;
   return vec4(projected,1.);
  }
 }
 return best;
}

ivec2 normal_support_pixel=ivec2(-1);
vec4 normal_support_position=vec4(0);
bool normal_support_ready=false;
bool supported_projected_at(ivec2 p,out vec3 point) {
 if(!normal_support_ready||any(notEqual(normal_support_pixel,p))){
  normal_support_position=normal_supported_position_at(p);
  normal_support_pixel=p;normal_support_ready=true;
 }
 point=normal_support_position.xyz;return normal_support_position.w>.5;
}

bool smoothing_tap(ivec2 p,int triangle,ivec2 offset,out ivec2 q,out int other) {
 // Project the UV-texel stencil into the visible surface before looking up
 // its donor. At an island boundary the donor lives elsewhere in the atlas.
 vec2 uv;int visible;float depth;q=ivec2(0);other=-1;
 vec3 point;
 if(!screen_surface_project((vec2(p+offset)+.5)/vec2(image_size),triangle,point))return false;
 if(!screen_surface_lookup(point.xy,uv,visible,depth)
    ||!smooth_neighbors(triangle,visible))return false;
 q=ivec2(floor(uv*vec2(image_size)));other=triangle_at(q);
 if(other<0
    ||!smooth_neighbors(visible,other)||!smooth_neighbors(triangle,other))return false;
 vec3 projected;
 return projected_at(q,projected)&&visible_at(projected,other);
}
float brush_weight(vec2 delta) {
 float c=cos(tip.w),s=sin(tip.w);
 vec2 p=vec2(c*delta.x+s*delta.y,-s*delta.x+c*delta.y);
 int shape=int(tip.x);float d=length(p);
 if(shape==1)d=length(vec2(p.x,p.y/max(.1,tip.z)));
 if(shape==2)d=max(abs(p.x),abs(p.y))*1.4142135623730951;
 if(shape==3)d=abs(p.x)+abs(p.y);
 float r=max(0.,radius-1.);
 if(r<=0.)return 0.;
 if(tip.y>=1.)return d<r?1.:0.;
 float t=clamp((1.-d/r)/max(1.e-6,1.-tip.y),0.,1.);
 return pow(t*t*(3.-2.*t),max(.05,falloff));
}
float footprint_at(ivec2 p) {
 vec3 point;
 if(!supported_projected_at(p,point))return 0.;
 float w=brush_weight(point.xy-center);
 if(has_mirror!=0)w=max(w,brush_weight(point.xy-mirror_center));
 return w;
}
'''

_BRUSH = r'''
void main() {
 ivec2 local=ivec2(gl_GlobalInvocationID.xy);
 if(any(greaterThanEqual(local,bounds_extent)))return;
 ivec2 p=bounds_origin+local;
 vec4 before=texelFetch(canonical_texture,p,0);
 float allowed=writable_weight(p);
 if(allowed<=0.){before.a=clamp(before.a,0.,1.);imageStore(scratch_image,p,before);return;}
 float weight=footprint_at(p)*allowed;
 float blend=clamp(amount*weight,0.,1.);
 float desired=before.a;
 if(blend>0.) {
  if(mode==0)desired+=.5*amount*weight;
  else if(mode==1)desired-=.5*amount*weight;
  else if(mode==3)desired=mix(desired,.5,blend);
  else if(mode==2) {
   int triangle=triangle_at(p);float total=0.,count=0.;
   for(int y=-1;y<=1;++y)for(int x=-1;x<=1;++x){
    ivec2 q;int other;if(!smoothing_tap(p,triangle,ivec2(x,y),q,other))continue;
    float allowed=writable_weight(q);
    total+=texelFetch(canonical_texture,q,0).a*allowed;count+=allowed;
   }
   if(count>1.e-8)desired=mix(desired,total/count,blend);
  }
 }
 before.a=clamp(desired,0.,1.);
 imageStore(scratch_image,p,before);
}
'''

_COMPOSE_PREFIX = r'''
#define surface_size image_size
#define surface_table_width table_width
#define surface_reference_size ivec2(author_plane.reference.xy)
#define surface_group_table_width table_width
#define surface_correction_width int(author_plane.reference.z)
vec3 safe_normalize(vec3 v){return length(v)>1.e-8?normalize(v):vec3(0,0,1);}
''' + surface_reference.GLSL_SOURCE + surface_reference.CORRECTION_GLSL_SOURCE + auxiliary.GLSL_SOURCE

_RESOLVE = r'''
vec2 weight_gradient(vec2 delta) {
 float c=cos(tip.w),s=sin(tip.w),r=max(0.,radius-1.);
 if(r<=0.)return vec2(0);
 vec2 p=vec2(c*delta.x+s*delta.y,-s*delta.x+c*delta.y);
 int shape=int(tip.x);float d=length(p);vec2 direction=d>1.e-10?p/d:vec2(0);
 if(shape==1){float a=max(.1,tip.z);d=length(vec2(p.x,p.y/a));direction=d>1.e-10?vec2(p.x,p.y/(a*a))/d:vec2(0);}
 if(shape==2){d=max(abs(p.x),abs(p.y))*1.4142135623730951;direction=abs(p.x)>abs(p.y)?vec2(sign(p.x),0):vec2(0,sign(p.y));direction*=1.4142135623730951;}
 if(shape==3){d=abs(p.x)+abs(p.y);direction=sign(p);}
 if(tip.y>=1.) {
  // A hard edge has no analytic derivative; integrate it across one pixel.
  return vec2(brush_weight(delta+vec2(.5,0))-brush_weight(delta-vec2(.5,0)),
              brush_weight(delta+vec2(0,.5))-brush_weight(delta-vec2(0,.5)));
 }
 float t=(1.-d/r)/max(1.e-6,1.-tip.y);
 if(t<=0.||t>=1.)return vec2(0);
 float smooth_value=t*t*(3.-2.*t),exponent=max(.05,falloff);
 float slope=-exponent*pow(max(smooth_value,1.e-20),exponent-1.)*6.*t*(1.-t)/(r*(1.-tip.y));
 return vec2(c*direction.x-s*direction.y,s*direction.x+c*direction.y)*slope;
}
bool projection_jacobian(ivec2 p,int triangle,vec2 point,out vec2 du,out vec2 dv) {
 vec4 a=screen_triangle_record(triangle*5),b=screen_triangle_record(triangle*5+1),c=screen_triangle_record(triangle*5+2);
 vec4 vs=screen_triangle_record(triangle*5+3);
 vec2 ua=vec2(a.w,vs.x),e1=vec2(b.w,vs.y)-ua,e2=vec2(c.w,vs.z)-ua;
 float det=e1.x*e2.y-e1.y*e2.x;du=vec2(0);dv=vec2(0);
 if(abs(det)<1.e-20||min(a.z,min(b.z,c.z))<=1.e-10)return false;
 vec2 d=(vec2(p)+.5)/vec2(image_size)-ua;
 float wb=(d.x*e2.y-d.y*e2.x)/det,wc=(e1.x*d.y-e1.y*d.x)/det;
 vec3 inv_recip=1./vec3(a.z,b.z,c.z);
 float denominator=dot(vec3(1.-wb-wc,wb,wc),inv_recip);
 if(denominator<=1.e-10)return false;
 vec3 wu=vec3(e1.y-e2.y,e2.y,-e1.y)/det*inv_recip;
 vec3 wv=vec3(e2.x-e1.x,-e2.x,e1.x)/det*inv_recip;
 du=(wu.x*(a.xy-point)+wu.y*(b.xy-point)+wu.z*(c.xy-point))/denominator;
 dv=(wv.x*(a.xy-point)+wv.y*(b.xy-point)+wv.z*(c.xy-point))/denominator;
 return true;
}
float clip_w_at(ivec2 p,int triangle) {
 vec4 a=screen_triangle_record(triangle*5),b=screen_triangle_record(triangle*5+1),c=screen_triangle_record(triangle*5+2);
 vec4 vs=screen_triangle_record(triangle*5+3);
 vec2 ua=vec2(a.w,vs.x),e1=vec2(b.w,vs.y)-ua,e2=vec2(c.w,vs.z)-ua;
 vec2 d=surface_uv_at(p,triangle)-ua;float det=e1.x*e2.y-e1.y*e2.x;
 if(abs(det)<1.e-20)return 1.;
 float wb=(d.x*e2.y-d.y*e2.x)/det,wc=(e1.x*d.y-e1.y*d.x)/det;
 return dot(vec3(1.-wb-wc,wb,wc),1./vec3(a.z,b.z,c.z));
}
vec3 author_gradient(ivec2 p,int triangle,vec2 point,vec2 gradient) {
 mat4 m=author_plane.world_to_clip;
 vec3 row_x=vec3(m[0][0],m[1][0],m[2][0]);
 vec3 row_y=vec3(m[0][1],m[1][1],m[2][1]);
 vec3 row_w=vec3(m[0][3],m[1][3],m[2][3]);
 vec2 ndc=point/author_plane.size.xy*2.-1.;
 float w=max(1.e-10,clip_w_at(p,triangle));
 vec3 dx=(row_x-ndc.x*row_w)*(.5*author_plane.size.x/w);
 vec3 dy=(row_y-ndc.y*row_w)*(.5*author_plane.size.y/w);
 return dx*gradient.x+dy*gradient.y;
}
vec3 inverse_detail(vec3 base,vec3 composed) {
 if(base.z<-.99999)return composed*vec3(1,-1,-1);
 vec3 t=base+vec3(0,0,1);
 return normalize((t*(dot(t,composed)/max(t.z,1.e-8))-composed)*vec3(-1,-1,1));
}
vec3 compose_detail(vec3 base,vec3 detail) {
 if(base.z<-.99999)return detail*vec3(1,-1,-1);
 vec3 t=base+vec3(0,0,1),u=detail*vec3(-1,-1,1);
 return normalize(t*(dot(t,u)/max(t.z,1.e-8))-u);
}
vec3 rotate_detail_vector(vec3 base,vec3 value,bool inverse) {
 if(base.z<-.99999)return value*vec3(1,-1,-1);
 vec3 t=base+vec3(0,0,1);
 if(inverse)return (t*(dot(t,value)/max(t.z,1.e-8))-value)*vec3(-1,-1,1);
 vec3 u=value*vec3(-1,-1,1);return t*(dot(t,u)/max(t.z,1.e-8))-u;
}
mat3 triangle_frame(int triangle) {
 return mat3(record_at(triangle,0).xyz,record_at(triangle,1).xyz,record_at(triangle,2).xyz);
}
vec3 compose_groom(vec3 n,vec4 groom,float direction) {
 if(length(groom.xy)<1.e-8||groom.w<1.e-7||author_plane.settings.w<=0.)return n;
 vec2 d=normalize(groom.xy);vec3 axis=vec3(-d.y,d.x,0.);
 float a=clamp(groom.w,0.,1.)*author_plane.settings.w*1.0471975511965976*direction;
 return normalize(n*cos(a)+cross(axis,n)*sin(a)+axis*dot(axis,n)*(1.-cos(a)));
}
void compose_references(ivec2 p,int triangle,out vec3 source,out vec3 curve,out vec4 groom) {
 vec2 uv=(vec2(p)+.5)/vec2(image_size);mat3 frame=triangle_frame(triangle);
 source=transpose(frame)*sample_reference_object(source_reference,uv);
 vec3 object_curve=sample_reference_object(curve_reference,uv);
 if(author_plane.size.z>.5)object_curve=corrected_surface_normal(uv,surface_curve_correction);
 curve=transpose(frame)*object_curve;
 groom=sample_reference_vector(groom_texture,uv);groom.xyz=transpose(frame)*groom.xyz;
}
vec3 decoded_canvas(vec3 encoded,vec3 source,vec3 curve,vec4 groom) {
 vec3 detail=normalize(encoded*2.-1.);
 if(author_plane.settings.x<.5)return detail;
 detail=normalize(vec3(detail.xy*author_plane.settings.z,detail.z));
 if(author_plane.settings.y>.5)detail=inverse_detail(normalize(source),detail);
 return compose_groom(compose_detail(normalize(curve),detail),groom,1.);
}
vec2 detail_slope(ivec2 p,out vec3 base) {
 base=normalize(texelFetch(base_texture,p,0).rgb*2.-1.);
 vec3 previous=inverse_detail(base,normalize(texelFetch(scratch_texture,p,0).rgb*2.-1.));
 return -previous.xy/max(previous.z,1.e-5);
}
vec3 world_slope_at(ivec2 p,int triangle,out vec3 base_world,vec3 source,vec3 curve,vec4 groom) {
 mat3 frame=triangle_frame(triangle);
 mat3 normal_to_world=transpose(mat3(author_plane.world_to_object));
 base_world=normalize(normal_to_world*frame*decoded_canvas(texelFetch(base_texture,p,0).rgb,source,curve,groom));
 vec3 current_world=normalize(normal_to_world*frame*decoded_canvas(texelFetch(scratch_texture,p,0).rgb,source,curve,groom));
 return base_world-current_world/max(dot(base_world,current_world),1.e-5);
}
void stroke_references(ivec2 p,int triangle,out vec3 source,out vec3 curve,out vec4 groom) {
 source=vec3(0,0,1);curve=source;groom=vec4(0);
 if(author_plane.settings.x>.5)compose_references(p,triangle,source,curve,groom);
}
vec3 world_slope_at(ivec2 p,int triangle,out vec3 base_world) {
 vec3 source,curve;vec4 groom;stroke_references(p,triangle,source,curve,groom);
 return world_slope_at(p,triangle,base_world,source,curve,groom);
}
vec3 encode_world_normal(ivec2 p,int triangle,vec3 normal_world,vec3 source,vec3 curve,vec4 groom) {
 vec3 local=normalize(transpose(triangle_frame(triangle))*transpose(mat3(author_plane.object_to_world))*normal_world);
 if(author_plane.settings.x<.5)return local;
 local=compose_groom(local,groom,-1.);local=inverse_detail(normalize(curve),local);
 if(author_plane.settings.y>.5)local=compose_detail(normalize(source),local);
 return normalize(vec3(local.xy/max(1.e-5,author_plane.settings.z),local.z));
}
vec4 auxiliary_at(vec2 uv) {
 ivec2 size=textureSize(aux_normal_texture,0);
 if(any(lessThanEqual(size,ivec2(0))))return vec4(0);
 ivec2 p=clamp(ivec2(floor(uv*vec2(size))),ivec2(0),size-1);
 return texelFetch(aux_normal_texture,p,0);
}
vec3 auxiliary_blend_object(vec3 base,vec2 uv) {
 if(aux_normal_factor<=0.)return safe_normalize(base);
 vec4 field=auxiliary_at(uv);float coverage=clamp(field.a,0.,1.);
 if(coverage<=1.e-8||length(field.xyz)<=1.e-8)return safe_normalize(base);
 vec3 aux=safe_normalize(field.xyz);float f=clamp(aux_normal_factor*coverage,0.,1.);
 return safe_normalize(base*(1.-f)+aux*f);
}
void main() {
 ivec2 local=ivec2(gl_GlobalInvocationID.xy);
 if(any(greaterThanEqual(local,bounds_extent)))return;
 ivec2 p=bounds_origin+local;
 int triangle=triangle_at(p);
 if(triangle<0)return;
 // Rebase the current canvas to the imported object-space field once, before
 // the first stroke. This keeps all subsequent brush modes on one canonical
 // GPU base and avoids applying the auxiliary layer twice in live compose.
 if(mode==4) {
  vec2 uv=surface_uv_at(p,triangle);
  vec3 source,curve;vec4 groom;stroke_references(p,triangle,source,curve,groom);
  mat3 frame=triangle_frame(triangle);
  mat3 normal_to_world=transpose(mat3(author_plane.world_to_object));
  vec3 base_world=normalize(normal_to_world*frame*decoded_canvas(texelFetch(scratch_texture,p,0).rgb,source,curve,groom));
  mat3 world_to_object=transpose(mat3(author_plane.object_to_world));
  vec3 object_result=auxiliary_blend_object(normalize(world_to_object*base_world),uv);
  vec3 encoded=encode_world_normal(p,triangle,normalize(normal_to_world*object_result),source,curve,groom);
  imageStore(canonical_image,p,vec4(encoded*.5+.5,texelFetch(scratch_texture,p,0).a));
  imageStore(display_image,p,vec4(encoded*.5+.5,texelFetch(scratch_texture,p,0).a));return;
 }
 float allowed=writable_weight(p);if(allowed<=0.)return;
 float footprint=footprint_at(p);
 // Raise/lower/restore never read another texel's updated height. Their old
 // brush pass changed alpha only, while this pass uses RGB at this same p.
 // Preserve the original alpha arithmetic and commit both results once.
 float result_height=texelFetch(scratch_texture,p,0).a;
 if(mode==0||mode==1||mode==3){
  float weight=footprint*allowed,blend=clamp(amount*weight,0.,1.);
  if(blend>0.){
   if(mode==0)result_height+=.5*amount*weight;
   else if(mode==1)result_height-=.5*amount*weight;
   else result_height=mix(result_height,.5,blend);
  }
  result_height=clamp(result_height,0.,1.);
 }
 if(mode==2||mode==3){
  if(footprint<=0.)return;
  float blend=clamp(amount*footprint*allowed,0.,1.);
  vec3 source,curve;vec4 groom;stroke_references(p,triangle,source,curve,groom);
  vec3 base_world;vec3 slope=world_slope_at(p,triangle,base_world,source,curve,groom);
  if(mode==3)slope*=1.-blend;
  else {
   // Average the painted differential in world space, matching raise/lower
   // even under nonuniform object scale and different triangle tangent frames.
   vec3 total=vec3(0);float count=0.;
   for(int y=-1;y<=1;++y)for(int x=-1;x<=1;++x){
    ivec2 q;int other;if(!smoothing_tap(p,triangle,ivec2(x,y),q,other))continue;
    float weight=writable_weight(q);
    vec3 qb;vec3 qs=world_slope_at(q,other,qb);
    total+=qs*weight;count+=weight;
   }
   if(count>1.e-8){
    vec3 target=total/count;target-=base_world*dot(base_world,target);
    slope=mix(slope,target,blend);
   }
  }
  vec4 result=vec4(encode_world_normal(p,triangle,normalize(base_world-slope),source,curve,groom)*.5+.5,result_height);
  imageStore(canonical_image,p,result);imageStore(display_image,p,result);return;
 }
 if(mode==0||mode==1){
  // Visibility determines where a stroke is committed, never the derivative
  // of that stroke. Differentiating clipped heights creates a false cliff at
  // every eye-fold occlusion edge, even within one continuous UV chart.
  if(footprint<=0.)return;
  vec4 before=texelFetch(scratch_texture,p,0),initial=texelFetch(base_texture,p,0);
  vec3 point;
  if(!supported_projected_at(p,point))return;
  vec2 delta=point.xy-center;
  if(has_mirror!=0&&brush_weight(point.xy-mirror_center)>brush_weight(delta))delta=point.xy-mirror_center;
  vec2 gradient=weight_gradient(delta);
  vec3 source,curve;vec4 groom;stroke_references(p,triangle,source,curve,groom);
  vec3 base_world;vec3 slope=world_slope_at(p,triangle,base_world,source,curve,groom);
  vec3 addition=author_gradient(p,triangle,point.xy,gradient)
      *(1.-1./float(max(image_size.x,image_size.y)))*amplitude*amount*allowed*(mode==0?1.:-1.)
      *author_plane.settings.z;
  // The authoring plane is the generated/painted base normal, not the flat
  // geometric eyelash or eyelid triangle. Equal screen gradients therefore
  // have equal physical direction across surfaces with the same authored normal.
  addition-=base_world*dot(base_world,addition);slope+=addition;
  vec3 normal_world=normalize(base_world-slope);
  vec3 normal=encode_world_normal(p,triangle,normal_world,source,curve,groom);
  imageStore(canonical_image,p,vec4(normal*.5+.5,result_height));
  imageStore(display_image,p,vec4(normal*.5+.5,result_height));
  return;
 }
}
'''

def available(session, command):
 surface=getattr(session,'_normal_paint_surface',None)
 return bool(surface is not None and not surface.closed
             and (surface.width,surface.height)==(session.width,session.height)
             and not command.pixel_tip and command.screen_matrix is not None
             and command.screen_center is not None and command.screen_size is not None
             and command.screen_radius is not None)


def _shaders(session):
 from . import nose_toon_normal_baker_gpu_paint as paint
 gpu=session.gpu_module;key=(id(gpu),session.display_texture.format)
 if key in _SHADERS:return _SHADERS[key]
 result={}
 for resolve in (False,True):
  info=gpu.types.GPUShaderCreateInfo();info.local_group_size(paint.LOCAL_GROUP_SIZE,paint.LOCAL_GROUP_SIZE,1)
  names=['surface_geometry','surface_triangles','surface_mask','mask_texture','freeze_texture','surface_smooth_edges']
  names+=['scratch_texture','base_texture','gradient_texture'] if resolve else ['canonical_texture']
  if resolve:names+=['surface_reference_owners','source_reference','curve_reference','groom_texture','surface_corner_groups','surface_curve_correction','aux_normal_texture']
  for slot,name in enumerate(names):info.sampler(slot,'FLOAT_2D',name)
  info.image(0,'RGBA32F','FLOAT_2D','screen_surface_uv',qualifiers={'READ'})
  info.image(1,'RGBA32F','FLOAT_2D','screen_surface_triangles',qualifiers={'READ'})
  info.image(4,'R32UI','UINT_2D','surface_permission_donors',qualifiers={'READ'})
  if resolve:
   info.typedef_source('struct AuthorPlaneData { mat4 world_to_clip; mat4 object_to_world; mat4 world_to_object; vec4 size; vec4 reference; vec4 settings; };')
   info.uniform_buf(2,'AuthorPlaneData','author_plane')
   info.image(2,'RGBA32F','FLOAT_2D','canonical_image',qualifiers={'WRITE'})
   info.image(3,session.display_texture.format,'FLOAT_2D','display_image',qualifiers={'WRITE'})
  else:info.image(2,'RGBA32F','FLOAT_2D','scratch_image',qualifiers={'WRITE'})
  constants=[('IVEC2','image_size'),('IVEC2','bounds_origin'),('IVEC2','bounds_extent'),
    ('INT','table_width'),('VEC2','center'),('VEC2','mirror_center'),('INT','has_mirror'),
    ('FLOAT','radius'),('VEC4','tip'),('FLOAT','falloff')]
  constants+= [('FLOAT','amount'),('INT','mode')]
  if resolve:constants.extend([('FLOAT','amplitude'),('FLOAT','aux_normal_factor')])
  for kind,name in constants:info.push_constant(kind,name)
  info.compute_source(_COMMON+(_COMPOSE_PREFIX+_RESOLVE if resolve else _BRUSH))
  result['resolve' if resolve else 'brush']=gpu.shader.create_from_info(info)
 _SHADERS[key]=result;return result


def _bind(session,command,atlas,shader,resolve):
 surface=session._normal_paint_surface
 permission_donors=_permission_donor_texture(session,surface);shader.bind()
 shader.image('surface_permission_donors',permission_donors)
 textures={'surface_geometry':surface.geometry_texture,'surface_triangles':surface.triangle_texture,
   'surface_mask':session.surface_mask_texture,'mask_texture':session.mask_texture,'freeze_texture':session.freeze_texture,
   'surface_smooth_edges':_smooth_edge_texture(session,surface)}
 direct_height=resolve and command.mode in ('RAISE','LOWER','RESTORE')
 textures.update({'scratch_texture':session.canonical_texture if direct_height else session.scratch_texture,'base_texture':session.base_texture,
   'gradient_texture':session.gradient_transform_texture} if resolve else
   {'canonical_texture':session.canonical_texture,'freeze_texture':session.freeze_texture})
 for name,value in textures.items():shader.uniform_sampler(name,value)
 shader.image('screen_surface_uv',atlas.texture);shader.image('screen_surface_triangles',atlas.lookup_texture)
 if resolve:
  shader.image('canonical_image',session.canonical_texture);shader.image('display_image',session.display_texture)
  shader.uniform_float('amplitude',session.amplitude)
  world=np.asarray(getattr(session,'_normal_paint_world_matrix',np.eye(4)),dtype=np.float64).reshape(4,4)
  composition=getattr(session,'_normal_paint_composition',None)
  active=composition is not None and not composition.closed and composition.surface is not None
  if active:
   correction=composition.correction;correction.update(composition.raw_texture,composition.curve_texture)
   extra={'surface_reference_owners':surface.owner_texture,'source_reference':composition.source_texture,
     'curve_reference':composition.curve_texture,'groom_texture':composition.groom_texture,
     'surface_corner_groups':correction.surface.corner_groups_texture,'surface_curve_correction':correction.texture}
   reference=(*surface.reference_size,correction.width,0.)
   settings=(1.,float(composition.absolute_canvas),max(1.e-5,composition.depth_factor),composition.influence)
   geometry=float(composition.geometry_source)
  else:
   extra={name:surface.geometry_texture for name in ('surface_reference_owners','source_reference','curve_reference',
     'groom_texture','surface_corner_groups','surface_curve_correction')}
   reference=(session.width,session.height,surface.table_width,0.);settings=(0.,0.,1.,0.);geometry=0.
  for name,value in extra.items():shader.uniform_sampler(name,value)
  aux_texture=getattr(session,'_auxiliary_texture',None)
  aux_factor=float(getattr(session,'_auxiliary_factor',0.)) if aux_texture is not None else 0.
  if aux_texture is None:
   aux_texture=getattr(session,'_normal_surface_aux_dummy',None)
   if aux_texture is None:
    aux_texture=session.gpu_module.types.GPUTexture((1,1),format='RGBA32F',data=session.gpu_module.types.Buffer('FLOAT',4,[0.,0.,1.,0.]))
    session._normal_surface_aux_dummy=aux_texture
  shader.uniform_sampler('aux_normal_texture',aux_texture)
  shader.uniform_float('aux_normal_factor',aux_factor if resolve else 0.)
  # These transforms and composition settings are invariant throughout an
  # ordinary stroke. Keep the resident UBO until an actual input changes.
  key=(atlas.key,world.tobytes(),geometry,reference,settings)
  ubo=getattr(session,'_normal_author_plane_ubo',None)
  if ubo is None or key!=getattr(session,'_normal_author_plane_key',None):
   inverse=np.linalg.inv(world)
   packed=np.concatenate(((atlas.object_to_clip@inverse).T.reshape(-1),world.T.reshape(-1),inverse.T.reshape(-1),
       np.asarray((*atlas.size,geometry,0.)),np.asarray(reference),np.asarray(settings))).astype(np.float32)
   buffer=session.gpu_module.types.Buffer('FLOAT',packed.size,packed)
   if ubo is None:
    ubo=session.gpu_module.types.GPUUniformBuf(buffer);session._normal_author_plane_ubo=ubo
   else:ubo.update(buffer)
   session._normal_author_plane_key=key
  shader.uniform_block('author_plane',ubo)
 else:
  shader.image('scratch_image',session.scratch_texture)
 shader.uniform_float('amount',max(0.,command.strength)*max(0.,command.pressure))
 shader.uniform_int('mode',{'RAISE':0,'LOWER':1,'SMOOTH':2,'RESTORE':3,'AUXILIARY':4}[command.mode])
 shader.uniform_int('image_size',(session.width,session.height));shader.uniform_int('table_width',surface.table_width)
 shader.uniform_float('center',command.screen_center)
 mirror=command.shadow_mirrored_screen_center if command.mirrored_uv is not None else None
 shader.uniform_float('mirror_center',command.screen_center if mirror is None else mirror)
 shader.uniform_int('has_mirror',int(mirror is not None));shader.uniform_float('radius',command.screen_radius)
 shader.uniform_float('tip',(float(('CIRCLE','ELLIPSE','SQUARE','DIAMOND').index(command.shape)),
   min(1.,max(0.,command.hardness)),min(1.,max(.1,command.aspect)),command.rotation))
 shader.uniform_float('falloff',max(.05,command.falloff))


def bake_auxiliary_base(session, texture=None, factor=None):
 from . import nose_toon_normal_baker_gpu_paint as paint
 """Blend the imported object-space normal into the current GPU canvas."""
 if getattr(session,'_auxiliary_paint_committed',False):return False
 texture=texture if texture is not None else getattr(session,'_auxiliary_texture',None)
 factor=float(getattr(session,'_auxiliary_factor',0.) if factor is None else factor)
 surface=getattr(session,'_normal_paint_surface',None);composition=getattr(session,'_normal_paint_composition',None)
 if texture is None or factor<=0. or surface is None or getattr(surface,'closed',False):return False
 if composition is None or getattr(composition,'closed',False):return False
 atlas=getattr(session,'_normal_screen_surface',None)
 if atlas is None or atlas.metadata is not surface.metadata:
  if atlas is not None:atlas.close()
  atlas=screen_surface.ScreenSurfaceMap(surface,session.gpu_module);session._normal_screen_surface=atlas
 cmd=SimpleNamespace(strength=1.,pressure=1.,mode='AUXILIARY',screen_center=(0.,0.),screen_radius=1.,shape='CIRCLE',hardness=0.,aspect=1.,rotation=0.,falloff=1.,shadow_mirrored_screen_center=None,mirrored_uv=None)
 shader=_shaders(session)['resolve'];_bind(session,cmd,atlas,shader,True)
 full=(0,0,int(session.width),int(session.height))
 shader.uniform_int('bounds_origin',(0,0));shader.uniform_int('bounds_extent',(int(session.width),int(session.height)))
 session._copy(session.canonical_texture,session.scratch_texture,full,label='auxiliary_normal_source')
 session._dispatch(shader,full,'auxiliary_normal_rebase')
 session._copy(session.canonical_texture,session.base_texture,full,label='auxiliary_normal_base')
 session._copy(session.canonical_texture,session.display_texture,full,shader_name='display_copy',label='auxiliary_normal_display')
 session._auxiliary_paint_committed=True;session._auxiliary_baked_factor=factor
 owner=getattr(session,'_auxiliary_owner_object',None)
 if owner is not None:
  try: owner['nose_normal_auxiliary_baked']=True
  except Exception: pass
 session.dirty_bounds=paint._merge_bounds(session.dirty_bounds,full)
 return True
def apply_stroke(session,command):
 from . import nose_toon_normal_baker_gpu_paint as paint
 surface=session._normal_paint_surface
 atlas=getattr(session,'_normal_screen_surface',None)
 if atlas is None or type(atlas) is not screen_surface.ScreenSurfaceMap or atlas.metadata is not surface.metadata:
  if atlas is not None:atlas.close()
  atlas=screen_surface.ScreenSurfaceMap(surface,session.gpu_module);session._normal_screen_surface=atlas
 atlas.update(command.screen_matrix,command.screen_size,session.position_decode_matrix)
 # The auxiliary rebase uses the same screen-space surface atlas as the
 # stroke.  Build/update that atlas first; otherwise the first imported-layer
 # stroke could try to bind an unrendered (None) screen texture and terminate
 # the modal session.  The rebase remains one-time and only happens before
 # the first actual brush operation.
 if (getattr(session,'_auxiliary_paint_enabled',False)
     and not getattr(session,'_auxiliary_paint_committed',False)
     and command.strength>0. and command.pressure>0.):
  bake_auxiliary_base(session)
 if command.strength<=0. or command.pressure<=0.:
  return paint.StrokeResult(dirty_bounds=None,estimated_changed_pixels=0,estimated_mirrored_pixels=0,gpu_dispatched=False)
 rectangles=_brush_uv_bounds(atlas,command.screen_center,command.screen_radius,session.width,session.height)
 mirror=command.shadow_mirrored_screen_center if command.mirrored_uv is not None else None
 mirrored_pixels=0
 if mirror is not None:
  mirrored_rectangles=_brush_uv_bounds(atlas,mirror,command.screen_radius,session.width,session.height)
  mirrored_pixels=sum(math.prod(paint._extent(b))for b in mirrored_rectangles)
  rectangles+=mirrored_rectangles
 rectangles=screen_surface.union_bounds(rectangles)
 # Cross-island smoothing reads an immutable scratch snapshot. Its 3x3 surface
 # stencil can reach another island outside the brush, so gather the expanded
 # screen footprint before resolving ANY island. UV padding includes rounding.
 brush_rectangles=rectangles
 if command.mode=='SMOOTH':
  read_radius=command.screen_radius+_smoothing_screen_margin(atlas,session.width,session.height)
  brush_rectangles=_brush_uv_bounds(atlas,command.screen_center,read_radius,session.width,session.height)
  if mirror is not None:
   brush_rectangles+=_brush_uv_bounds(atlas,mirror,read_radius,session.width,session.height)
 direct_height=command.mode in ('RAISE','LOWER','RESTORE')
 if not direct_height:
  brush_rectangles=screen_surface.union_bounds([(max(0,x-1),max(0,y-1),min(session.width,xx+1),min(session.height,yy+1))
     for x,y,xx,yy in brush_rectangles])
 shaders=_shaders(session)
 phases=((True,rectangles),) if direct_height else ((False,brush_rectangles),(True,rectangles))
 for resolve,regions in phases:
  shader=shaders['resolve' if resolve else 'brush'];_bind(session,command,atlas,shader,resolve)
  for bounds in regions:
   shader.uniform_int('bounds_origin',bounds[:2]);shader.uniform_int('bounds_extent',paint._extent(bounds))
   session._dispatch(shader,bounds,'normal_surface_resolve' if resolve else 'normal_surface_brush')
 dirty=None
 for bounds in rectangles:dirty=paint._merge_bounds(dirty,bounds)
 session.last_brush_bounds=dirty;session.dirty_bounds=paint._merge_bounds(session.dirty_bounds,dirty)
 session._normal_surface_rectangles=rectangles
 return paint.StrokeResult(dirty_bounds=dirty,estimated_changed_pixels=sum(math.prod(paint._extent(b))for b in rectangles),
   estimated_mirrored_pixels=mirrored_pixels,gpu_dispatched=bool(rectangles))


def close(session):
 atlas=getattr(session,'_normal_screen_surface',None)
 if atlas is not None:atlas.close()
 session._normal_screen_surface=None;session._normal_paint_surface=None
 session._normal_author_plane_ubo=None;session._normal_paint_world_matrix=None
 session._normal_author_plane_key=None
 session._normal_paint_composition=None
 session._normal_smooth_edge_texture=None;session._normal_smooth_edge_metadata=None
 session._surface_permission_donor_texture=None;session._surface_permission_donor_key=None
 session._shadow_field_cache_texture=None;session._shadow_field_cache_size=None
 session._shadow_field_cache_active_tag=0


def clear_shader_cache(gpu_module=None):
 for key in list(_SHADERS):
  if gpu_module is None or key[0]==id(gpu_module):_SHADERS.pop(key)
