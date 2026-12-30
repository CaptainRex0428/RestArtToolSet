"""GPU-only live tangent normal composition; CPU SDF remains authoritative.

build() uploads static low-resolution references once; update() consumes the
current canonical paint texture without CPU readback. Display opacity belongs
in the material and is deliberately absent here.
"""
from __future__ import annotations
import math
import time
import bpy
import numpy as np
from . import nose_toon_normal_baker_gpu_mips as gpu_mips
from . import nose_toon_normal_baker_surface_reference as surface_reference
from . import nose_toon_normal_baker_auxiliary_normal as auxiliary

_SHADER_CACHE = {}
OBJECT_IMAGE_NAME = 'Nose_Normal_Live_Object_Display'


def _object_output(width, height):
    image=bpy.data.images.new(OBJECT_IMAGE_NAME+'_Pending',width=int(width),height=int(height),alpha=True,float_buffer=True)
    image.colorspace_settings.name='Non-Color';image.use_half_precision=False
    image.alpha_mode='CHANNEL_PACKED'
    image['nnt_normal_space']='OBJECT'
    return image


def output_image(name, size):
    """Allocate empty GPU output; never resample a CPU preview to overwrite it."""
    image = bpy.data.images.get(name)
    if image is not None and tuple(image.size) == (size, size):
        return image
    image = bpy.data.images.new(name + '_Pending', width=size, height=size,
                                alpha=True, float_buffer=True)
    image.colorspace_settings.name = 'Non-Color'
    return image


def publish_output(image, name):
    """Commit a successfully rendered replacement, including UV/editor users."""
    previous = bpy.data.images.get(name)
    if previous is image:
        return
    if previous is not None:
        previous.name = name + '_Retired'
        previous.user_remap(image)
    image.name = name
    if previous is not None and previous.users == 0:
        bpy.data.images.remove(previous)


_SOURCE = r'''
vec3 safe_normalize(vec3 v) {
    float n = length(v);
    return n > 1e-8 ? v / n : vec3(0.0, 0.0, 1.0);
}
vec4 sample_field(sampler2D tex, ivec2 size, vec2 uv) {
    vec2 p = clamp(uv * vec2(size) - 0.5, vec2(0.0), vec2(size - 1));
    ivec2 a = ivec2(floor(p));
    ivec2 b = min(a + 1, size - 1);
    vec2 f = p - vec2(a);
    return mix(mix(texelFetch(tex, a, 0), texelFetch(tex, ivec2(b.x,a.y),0), f.x),
               mix(texelFetch(tex, ivec2(a.x,b.y),0), texelFetch(tex,b,0), f.x), f.y);
}
vec3 rnm(vec3 base_value, vec3 detail_value) {
    vec3 b = safe_normalize(base_value), d = safe_normalize(detail_value);
    vec3 t = b + vec3(0.0,0.0,1.0);
    vec3 u = d * vec3(-1.0,-1.0,1.0);
    return safe_normalize(t * (dot(t,u) / max(t.z,1e-8)) - u);
}
vec3 inverse_rnm(vec3 base_value, vec3 composed) {
    vec3 t = safe_normalize(base_value) + vec3(0.0,0.0,1.0);
    return safe_normalize((t * (dot(t,composed) / max(t.z,1e-8)) - composed)
                          * vec3(-1.0,-1.0,1.0));
}
void main() {
    ivec2 p = ivec2(gl_GlobalInvocationID.xy) + roi_origin;
    if (any(greaterThanEqual(p,roi_end)) || any(greaterThanEqual(p,target_size))) return;
    vec2 uv = (vec2(p) + 0.5) / vec2(target_size);
    vec3 detail = safe_normalize(sample_field(canonical_texture,source_size,uv).rgb * 2.0 - 1.0);
    detail = safe_normalize(vec3(detail.xy * depth_factor,detail.z));
    if (absolute_canvas != 0)
        detail = inverse_rnm(sample_field(source_reference,reference_size,uv).rgb, detail);
    vec3 result = rnm(sample_field(curve_reference,reference_size,uv).rgb, detail);
    vec4 groom = sample_field(groom_texture,reference_size,uv);
    float direction_length = length(groom.xy);
    if (direction_length > 1e-8 && groom.w > 1e-7 && influence > 0.0) {
        vec2 direction = groom.xy / direction_length;
        vec3 axis = vec3(-direction.y,direction.x,0.0);
        float angle = clamp(groom.w,0.0,1.0) * influence * 1.0471975511965976;
        float c = cos(angle), s = sin(angle);
        result = safe_normalize(result*c + cross(axis,result)*s + axis*dot(axis,result)*(1.0-c));
    }
    imageStore(target_image,p,vec4(result*0.5+0.5,1.0));
}
'''

_CANONICAL_SOURCE = r'''
// Canonical RGB belongs to its owning triangle's tangent frame. Interpolate
// only taps with that same owner; averaging unrelated TBN coordinates creates
// false directions even when their object-space normals were continuous.
vec3 canonical_detail_at(sampler2D canvas,ivec2 canvas_size,vec2 uv,int triangle) {
    if(triangle<0)return vec3(0,0,1);
    int chart=surface_triangle_chart(triangle);
    // Gutter ownership matters even when the display and canonical rasters
    // have the same dimensions.  A same-size gutter still lies outside the
    // triangle and must be projected to its boundary before sampling;
    // otherwise its padded texels can form a false tangent-space step.
    ivec2 surface_p=clamp(ivec2(uv*vec2(surface_size)),ivec2(0),surface_size-1);
    if(texelFetch(surface_geometry,surface_p,0).y<-.5 || any(notEqual(canvas_size,surface_size)))
        uv=surface_owned_sample_uv(uv,triangle);
    vec2 p=clamp(uv*vec2(canvas_size)-.5,vec2(0),vec2(canvas_size-1));
    ivec2 a=ivec2(floor(p)),b=min(a+1,canvas_size-1);vec2 f=p-vec2(a);
    bool centered=dot(abs(p-round(p)),vec2(1))<1.e-5;
    // A same-size canvas normally has the same ownership raster, but a
    // resized/retargeted surface can differ by one texel at a UV island edge.
    // Require the canonical owner to match before taking the fast 1:1 path;
    // otherwise the owner-filtered path below prevents a neighboring island
    // from contributing the wrong tangent-space vector.
    if(centered && int(texelFetch(canonical_geometry,ivec2(round(p)),0).r)-1==triangle)
        return safe_normalize(texelFetch(canvas,ivec2(round(p)),0).rgb*2.-1.);
    vec3 sum=vec3(0),nearest=vec3(.5,.5,1),surface_nearest=vec3(.5,.5,1);
    float total=0.,distance=1.e30,surface_distance=1.e30;
    for(int y=0;y<2;++y)for(int x=0;x<2;++x){
        ivec2 q=ivec2(x==0?a.x:b.x,y==0?a.y:b.y);
        // Ownership is rasterized at the canvas size, never at the selected
        // preview size. A resolution switch cannot change which TBN a pixel uses.
        int other=int(texelFetch(canonical_geometry,q,0).r)-1;
        if(other<0 || surface_triangle_chart(other)!=chart)continue;
        vec3 value=texelFetch(canvas,q,0).rgb;
        float d=dot(vec2(q)-p,vec2(q)-p);
        if(d<surface_distance){
            surface_distance=d;surface_nearest=value;
        }
        if(other==triangle && d<distance){distance=d;nearest=value;}
        if(other!=triangle)continue;
        float weight=(x==0?1.-f.x:f.x)*(y==0?1.-f.y:f.y);
        sum+=value*weight;total+=weight;
    }
    // A sub-texel triangle may have no owned tap. Prefer its own nearest
    // raster texel; only then borrow a connected-chart texel. This keeps a
    // padded UV gutter from silently selecting the opposite side of a smooth
    // seam when the two islands have different texel densities.
    if(total>1.e-8)return safe_normalize(sum/total*2.-1.);
    return safe_normalize((distance<1.e29?nearest:surface_nearest)*2.-1.);
}
'''

_SURFACE_SOURCE = (_SOURCE.split('void main()')[0] + surface_reference.GLSL_SOURCE
                   + surface_reference.CORRECTION_GLSL_SOURCE + _CANONICAL_SOURCE) + r'''
vec3 transport_normal(vec3 a,vec3 b,vec3 v) {
    a=safe_normalize(a);b=safe_normalize(b);
    vec3 k=cross(a,b);float c=clamp(dot(a,b),-1.0,1.0);
    if(c>-.99999)return safe_normalize(v+cross(k,v)+cross(k,cross(k,v))/(1.0+c));
    vec3 axis=safe_normalize(cross(a,abs(a.x)<.8?vec3(1,0,0):vec3(0,1,0)));
    return safe_normalize(2.0*axis*dot(axis,v)-v);
}
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy)+roi_origin;
    if(any(greaterThanEqual(p,roi_end))||any(greaterThanEqual(p,target_size)))return;
    vec2 uv=(vec2(p)+.5)/vec2(target_size);
    mat3 frame;vec3 mesh_normal;ivec2 donor;int triangle;
    if(!exact_surface(uv,frame,mesh_normal,donor,triangle)){
        imageStore(target_image,p,vec4(.5,.5,1,1));return;
    }
    vec3 curve=sample_reference_object(curve_reference,uv);
    if(geometry_source!=0)curve=corrected_surface_normal(uv,surface_curve_correction);
    vec3 detail=canonical_detail_at(canonical_texture,source_size,uv,triangle);
    detail=safe_normalize(vec3(detail.xy*depth_factor,detail.z));
    if(absolute_canvas!=0)detail=inverse_rnm(transpose(frame)*sample_reference_object(source_reference,uv),detail);
    vec3 result=rnm(transpose(frame)*curve,detail);
    vec4 groom=sample_reference_vector(groom_texture,uv);
    groom.xyz=transpose(frame)*groom.xyz;
    if(length(groom.xy)>1.e-8&&groom.w>1.e-7&&influence>0.){
        vec2 d=normalize(groom.xy);vec3 axis=vec3(-d.y,d.x,0);
        float a=clamp(groom.w,0.,1.)*influence*1.0471975511965976;
        result=safe_normalize(result*cos(a)+cross(axis,result)*sin(a)+axis*dot(axis,result)*(1.-cos(a)));
    }
    imageStore(target_image,p,vec4(result*.5+.5,1));
}
'''

_AUX_SURFACE_SOURCE = r'''
// Converted auxiliary texels are already object-space vectors. At a different
// display resolution retain only the current UV chart's canonical taps; packed
// neighbouring islands must never bleed a different face direction into it.
vec3 aux_blend_surface(vec3 base_object,vec2 uv,int triangle) {
    if(aux_normal_factor<=0. || triangle<0)return base_object;
    uv=surface_owned_sample_uv(uv,triangle);
    ivec2 size=textureSize(aux_normal_texture,0);
    vec2 p=clamp(uv*vec2(size)-.5,vec2(0),vec2(size-1));
    ivec2 a=ivec2(floor(p)),b=min(a+1,size-1);vec2 f=p-vec2(a);
    vec3 total=vec3(0);float coverage=0.,weights=0.;
    for(int y=0;y<2;++y)for(int x=0;x<2;++x){
        ivec2 q=ivec2(x==0?a.x:b.x,y==0?a.y:b.y);
        int owner=int(texelFetch(canonical_geometry,q,0).r)-1;
        if(!surface_triangles_compatible(owner,triangle))continue;
        vec4 entry=texelFetch(aux_normal_texture,q,0);
        float w=(x==0?1.-f.x:f.x)*(y==0?1.-f.y:f.y);
        weights+=w;w*=clamp(entry.a,0.,1.);coverage+=w;total+=entry.xyz*w;
    }
    if(weights<=1.e-8 || coverage<=1.e-8){
        ivec2 center=ivec2(round(p));float nearest=1.e30;
        for(int y=-2;y<=2;++y)for(int x=-2;x<=2;++x){
            ivec2 q=center+ivec2(x,y);
            if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,size)))continue;
            int owner=int(texelFetch(canonical_geometry,q,0).r)-1;
            if(!surface_triangles_compatible(owner,triangle))continue;
            float distance=dot(vec2(q)-p,vec2(q)-p);
            if(distance<nearest){vec4 entry=texelFetch(aux_normal_texture,q,0);nearest=distance;
                coverage=clamp(entry.a,0.,1.);total=entry.xyz*coverage;weights=1.;}
        }
    }
    if(coverage<=1.e-8 || length(total)<=1.e-8)return base_object;
    vec3 result=mix(base_object,normalize(total),clamp(aux_normal_factor*coverage/max(weights,1.e-8),0.,1.));
    return length(result)>1.e-8?normalize(result):base_object;
}
'''

def _normalize(values):
    values=np.asarray(values,dtype=np.float64)
    lengths=np.linalg.norm(values,axis=-1,keepdims=True)
    return np.where(lengths>1e-8, values/np.maximum(lengths,1e-8), (0.,0.,1.))

def reference_compose(canonical, curve, source, *, depth_factor=1., absolute_canvas=False,
                      groom_local=None, influence=1.):
    """Pure NumPy oracle; all input normal vectors are decoded tangent vectors.

    groom_local is (..., 4): tangent direction XYZ and independent weight.
    The caller samples fields at matching pixel locations before this function.
    """
    detail=_normalize(canonical).copy()
    detail[...,:2]*=float(depth_factor)
    detail=_normalize(detail)
    if absolute_canvas:
        t=_normalize(source)+(0.,0.,1.)
        detail=_normalize((t*np.sum(t*detail,axis=-1,keepdims=True)/np.maximum(t[...,2:3],1e-8)-detail)*(-1.,-1.,1.))
    t=_normalize(curve)+(0.,0.,1.)
    u=detail*(-1.,-1.,1.)
    result=_normalize(t*np.sum(t*u,axis=-1,keepdims=True)/np.maximum(t[...,2:3],1e-8)-u)
    if groom_local is not None:
        field=np.asarray(groom_local,dtype=np.float64)
        length=np.linalg.norm(field[...,:2],axis=-1)
        xy=field[...,:2]/np.maximum(length[...,None],1e-8)
        axis=np.stack((-xy[...,1],xy[...,0],np.zeros_like(length)),axis=-1)
        angle=np.clip(field[...,3],0.,1.)*float(influence)*math.pi/3.
        angle=np.where((length>1e-8)&(field[...,3]>1e-7),angle,0.)
        c=np.cos(angle)[...,None];s=np.sin(angle)[...,None]
        result=_normalize(result*c+np.cross(axis,result)*s+axis*np.sum(axis*result,axis=-1,keepdims=True)*(1.-c))
    return result

# Frames are immutable within a preview cache. Keep a small strong-reference
# cache so object id reuse cannot serve a different model's tangent basis.
_GROOM_FRAME_CACHE = {}
_GROOM_FIELD_CACHE = {}


def clear_groom_cache():
    _GROOM_FRAME_CACHE.clear()
    _GROOM_FIELD_CACHE.clear()


def _groom_frames(frames):
    key = id(frames)
    cached = _GROOM_FRAME_CACHE.get(key)
    if cached is not None and cached[0] is frames:
        return cached[1:]
    ids = np.fromiter((i for i, frame in enumerate(frames) if frame is not None), dtype=np.int32)
    # Per-pixel frames share their triangle's matrix. Convert each matrix once.
    lookup = {}
    matrices = []
    mapping = np.empty(len(ids), dtype=np.int32)
    for j, i in enumerate(ids):
        matrix = frames[i][0]
        token = id(matrix)
        index = lookup.get(token)
        if index is None:
            index = len(matrices)
            lookup[token] = index
            matrices.append(matrix)
        mapping[j] = index
    packed = np.asarray(matrices, dtype=np.float32).reshape(-1, 3, 3)
    basis = packed[mapping]
    if len(_GROOM_FRAME_CACHE) >= 4:
        _GROOM_FRAME_CACHE.clear()
    _GROOM_FRAME_CACHE[key] = (frames, ids, basis)
    return ids, basis


def groom_field(host,obj,surface_data,width,height,settings):
    """Reuse static frames and the exact field across compose/shadow consumers."""
    width, height = int(width), int(height)
    frames = surface_data[1]
    slot = (obj.as_pointer(), obj.data.as_pointer(), width, height, id(frames))
    revision = (host._groom.signature(obj), float(settings.groom_influence) > 0.)
    cached = _GROOM_FIELD_CACHE.get(slot)
    if cached is not None and cached[0] is frames and cached[1] == revision:
        return cached[2]
    output = np.zeros((width * height, 4), dtype=np.float32)
    if host._groom.has_groom(obj,settings):
        direction,weight=host._groom._field(obj,width,height)
        ids, basis = _groom_frames(frames)
        valid = np.asarray(weight)[ids] > 1.e-7
        selected = ids[valid]
        if len(selected):
            local = np.einsum('nij,nj->ni',basis[valid],np.asarray(direction)[selected])
            local[:,2] = 0.
            output[selected,:3] = local
            output[selected,3] = np.asarray(weight)[selected]
    if len(_GROOM_FIELD_CACHE) >= 6 and slot not in _GROOM_FIELD_CACHE:
        _GROOM_FIELD_CACHE.clear()
    _GROOM_FIELD_CACHE[slot] = (frames, revision, output)
    return output

def _texture(gpu,width,height,values):
    values=np.ascontiguousarray(values,dtype=np.float32).reshape(-1)
    data=gpu.types.Buffer('FLOAT',values.size,values)
    return gpu.types.GPUTexture((int(width),int(height)),format='RGBA32F',data=data)

def _normal_rgba(values,width,height):
    output=np.ones((int(width)*int(height),4),dtype=np.float32)
    output[:,:3]=np.asarray(values,dtype=np.float32).reshape(-1,3)
    return output

def _shader(gpu,format,exact=False,object_display=False,object_format=None):
    key=(id(gpu),format,bool(exact),bool(object_display),object_format)
    if key in _SHADER_CACHE:return _SHADER_CACHE[key]
    info=gpu.types.GPUShaderCreateInfo();info.local_group_size(16,16,1)
    for slot,name in enumerate(('canonical_texture','curve_reference','source_reference','groom_texture')):
        info.sampler(slot,'FLOAT_2D',name)
    if exact or object_display:
        for slot,name in enumerate(('surface_geometry','surface_triangles','surface_reference_owners'),4):
            info.sampler(slot,'FLOAT_2D',name)
        for kind,name in (('IVEC2','surface_size'),('INT','surface_table_width'),('IVEC2','surface_reference_size')):
            info.push_constant(kind,name)
    if exact:
        for slot,name in enumerate(('surface_curve_correction','surface_corner_groups','canonical_geometry'),7):
            info.sampler(slot,'FLOAT_2D',name)
        for kind,name in (('INT','geometry_source'),('INT','surface_group_table_width'),('INT','surface_correction_width')):
            info.push_constant(kind,name)
    info.sampler(10,'FLOAT_2D','aux_normal_texture')
    info.push_constant('FLOAT','aux_normal_factor')
    info.image(0,format,'FLOAT_2D','target_image',qualifiers={'WRITE'})
    for kind,name in (('IVEC2','source_size'),('IVEC2','target_size'),('IVEC2','reference_size'),
                      ('IVEC2','roi_origin'),('IVEC2','roi_end'),('INT','absolute_canvas'),
                      ('FLOAT','depth_factor'),('FLOAT','influence')):
        info.push_constant(kind,name)
    source=_SURFACE_SOURCE if exact else _SOURCE
    if object_display:
        info.image(1,object_format or format,'FLOAT_2D','object_image',qualifiers={'WRITE'})
        if exact:
            source=source.replace('imageStore(target_image,p,vec4(.5,.5,1,1));return;',
                'imageStore(target_image,p,vec4(.5,.5,1,1));imageStore(object_image,p,vec4(0));return;')
        else:
            source=source.replace('void main() {',surface_reference.GLSL_SOURCE+'\nvoid main() {',1)
    # Blend decoded object vectors only after all painted/groomed composition.
    # Keeping this outside _SOURCE's shared prefix avoids injecting uniforms
    # into unrelated shaders that reuse the basic RNM helpers.
    source=source.replace('void main()',auxiliary.GLSL_SOURCE+(_AUX_SURFACE_SOURCE if exact else '')+'\nvoid main()',1)
    if exact:
        # Before the first paint stroke the imported layer is presentation
        # only.  The surface paint path rebases it into canonical/base and
        # marks the session committed; auxiliary.bind then supplies factor 0
        # so this post-composition path is disabled for all later strokes.
        if object_display:
            # The object preview must contain the same auxiliary blend as the
            # tangent target.  Keep its store after the blend; writing it in
            # the object_display setup above would capture the pre-auxiliary
            # result and make the viewport disagree with shadows/export.
            replacement=('    vec3 composed_object=safe_normalize(frame*result);\n'
                '    if(aux_normal_factor>0.)composed_object=aux_blend_surface(composed_object,uv,triangle);\n'
                '    result=safe_normalize(transpose(frame)*composed_object);\n'
                '    imageStore(target_image,p,vec4(result*.5+.5,1));\n'
                '    imageStore(object_image,p,vec4(composed_object*.5+.5,1));')
        else:
            replacement=('    vec3 composed_object=safe_normalize(frame*result);\n'
                '    if(aux_normal_factor>0.)composed_object=aux_blend_surface(composed_object,uv,triangle);\n'
                '    result=safe_normalize(transpose(frame)*composed_object);\n'
                '    imageStore(target_image,p,vec4(result*.5+.5,1));')
        source=source.replace('    imageStore(target_image,p,vec4(result*.5+.5,1));',replacement,1)
    elif object_display:
        source=source.replace('    imageStore(target_image,p,vec4(result*0.5+0.5,1.0));',
            '    if(aux_normal_factor>0.){mat3 af;vec3 an;ivec2 ad;if(exact_surface(uv,af,an,ad))result=safe_normalize(transpose(af)*aux_blend_normal(safe_normalize(af*result),uv));}\n    imageStore(target_image,p,vec4(result*0.5+0.5,1.0));\n    mat3 display_frame;vec3 display_normal;ivec2 display_donor;bool display_valid=exact_surface(uv,display_frame,display_normal,display_donor);imageStore(object_image,p,display_valid?vec4(safe_normalize(display_frame*result)*.5+.5,1):vec4(0));',1)
    else:
        # Standalone compositor tests have no geometric frame; the auxiliary
        # binding is disabled there, while keeping its uniforms resident.
        source=source.replace('    imageStore(target_image,p,vec4(result*0.5+0.5,1.0));',
            '    result=aux_blend_normal(result,uv);\n    imageStore(target_image,p,vec4(result*0.5+0.5,1.0));',1)
    info.compute_source(source)
    shader=gpu.shader.create_from_info(info);_SHADER_CACHE[key]=shader
    return shader

def canonical_surface_reference(normal_session, surface):
    """Share one canvas-size owner raster across compose and preview levels."""
    width,height=int(normal_session.width),int(normal_session.height)
    existing=getattr(normal_session,'_canonical_surface_reference',None)
    if (existing is not None and not existing.closed and existing.metadata is surface.metadata
            and (existing.width,existing.height)==(width,height)):
        return existing
    result=surface if (surface.width,surface.height)==(width,height) else surface.resized(width,height)
    # ``resized`` allocates a complete geometry/gutter raster.  Mark those
    # owned copies so a later resolution switch can release the old one; the
    # original interactive surface remains owned by normal_surface.py and is
    # deliberately never closed here.
    if result is not surface:
        result._live_compose_owned=True
    if (existing is not None and existing is not result
            and getattr(existing,'_live_compose_owned',False)
            and not getattr(existing,'closed',False)):
        existing.close()
    normal_session._canonical_surface_reference=result
    return result


class LiveComposeSession:
    def __init__(self,normal_session,image,*,curve_tangent,source_tangent,width,height,
                 groom_local=None,absolute_canvas=False,depth_factor=1.,influence=1.,surface=None,geometry_source=False,raw_tangent=None,display_surface=None,aux_binding=None):
        self.aux_binding=aux_binding
        self.gpu=normal_session.gpu_module;self.normal_session=normal_session;self.image=image
        self.reference_size=(int(width),int(height));self.absolute_canvas=bool(absolute_canvas)
        self.depth_factor=float(depth_factor);self.influence=float(influence);self.closed=False
        # Mip generation walks every level and creates a framebuffer per
        # level.  On a large atlas doing this on every interactive compose
        # causes periodic driver stalls.  Level zero is current immediately;
        # interactive updates refresh mips on a short cadence and the next
        # non-interactive update flushes them before the final display.
        self.interactive=False
        self._last_mip_update_time=0.0
        self._interactive_mip_interval=0.10
        self.surface=surface;self.display_surface=display_surface or surface;self.geometry_source=bool(geometry_source)
        # Keep the UV/object preview at canonical canvas resolution whenever
        # exact surface transport is active. The low-res shadow target remains
        # unchanged; downsampling the object field made narrow UV islands turn
        # into false seams even though their canonical normals were continuous.
        object_size=(normal_session.width,normal_session.height) if surface is not None else image.size[:]
        self.object_image=(_object_output(*object_size) if self.display_surface is not None else None)
        self.object_texture=(self.gpu.texture.from_image(self.object_image) if self.object_image is not None else None)
        self._object_dummy=(self.gpu.types.GPUTexture(object_size,format=self.object_texture.format)
                            if self.object_texture is not None and surface is not None else None)
        self.canonical_surface=(canonical_surface_reference(normal_session,surface) if surface is not None else None)
        self.curve_texture=_texture(self.gpu,width,height,_normal_rgba(curve_tangent,width,height))
        self.source_texture=_texture(self.gpu,width,height,_normal_rgba(source_tangent,width,height))
        # Raw geometric reference carries the anatomy smoothing correction
        # into the exact surface. source_texture remains available for diagnostics.
        self.raw_texture=(_texture(self.gpu,width,height,_normal_rgba(
            raw_tangent if raw_tangent is not None else source_tangent,width,height))
            if surface is not None else None)
        self.correction=(surface_reference.CorrectionField(surface,self.raw_texture,self.curve_texture)
                         if surface is not None else None)
        self.set_groom(groom_local)
        self.target_texture=self.gpu.texture.from_image(image)
        try:
            self.shader=_shader(self.gpu,self.target_texture.format,self.surface is not None,self.object_texture is not None,
                                self.object_texture.format if self.object_texture is not None else None)
            self.update()
        except Exception:
            self.close();raise
        if self.object_image is not None:publish_output(self.object_image,OBJECT_IMAGE_NAME)

    def set_groom(self,field,influence=None):
        if influence is not None:self.influence=float(influence)
        width,height=self.reference_size
        if field is None:field=np.zeros((width*height,4),dtype=np.float32)
        self.groom_texture=_texture(self.gpu,width,height,field)

    @property
    def display_image(self):
        return self.object_image if self.object_image is not None else self.image

    def retarget_output(self, image):
        """Swap both images only after the new GPU composition succeeds."""
        previous=(self.image,self.target_texture,getattr(self,'_target_mips',None),
                  self.object_image,self.object_texture,getattr(self,'_object_mips',None),
                  getattr(self,'_object_dummy',None))
        pending=None
        # Keep explicit references to newly allocated GPU handles so a failed
        # resolution switch can release them before restoring the old target.
        # Blender's GPUTexture objects do not expose a public close() method;
        # dropping the Python references is the release operation.
        new_target_texture=None;new_object_texture=None;new_object_dummy=None
        try:
            # Allocate before replacing live handles, so allocation failure is
            # as reversible as a shader/dispatch failure during resolution switches.
            object_size=(self.normal_session.width,self.normal_session.height) if self.surface is not None else image.size[:]
            pending=_object_output(*object_size) if self.display_surface is not None else None
            new_target_texture=self.gpu.texture.from_image(image)
            new_object_texture=self.gpu.texture.from_image(pending) if pending is not None else None
            new_object_dummy=(self.gpu.types.GPUTexture(object_size,format=new_object_texture.format)
                              if new_object_texture is not None and self.surface is not None else None)
            self.image=image;self.target_texture=new_target_texture;self._target_mips=None
            self.object_image=pending;self.object_texture=new_object_texture;self._object_mips=None
            self._object_dummy=new_object_dummy
            # A retarget is a release/resolution operation.  Always build the
            # complete mip chain for the new texture even if the previous
            # compose was marked interactive.
            previous_interactive=self.interactive
            self.interactive=False
            try:
                self.update()
            finally:
                self.interactive=previous_interactive
        except Exception:
            if getattr(self,'_target_mips',None) is not previous[2]:gpu_mips.close(self,'_target_mips')
            if getattr(self,'_object_mips',None) is not previous[5]:gpu_mips.close(self,'_object_mips')
            if self.object_image is pending:self.object_texture=None
            if pending is not None and pending.users==0:bpy.data.images.remove(pending)
            (self.image,self.target_texture,self._target_mips,self.object_image,self.object_texture,
             self._object_mips,self._object_dummy)=previous
            # Release any replacement handles that are no longer reachable
            # from the session after rollback.
            new_target_texture=None;new_object_texture=None;new_object_dummy=None
            raise
        for chain in (previous[2],previous[5]):
            if chain is not None:chain.close()
        # Drop the previous GPU handles after the successful swap.  Keeping
        # them alive through the next resolution change caused VRAM growth in
        # long interactive sessions, even though the old mip chains were
        # already closed above.
        previous=(None, None, None, None, None, None, None)
        if self.object_image is not None:publish_output(self.object_image,OBJECT_IMAGE_NAME)

    def update(self,bounds=None):
        if self.closed:return False
        session=self.normal_session
        if getattr(session,'canonical_texture',None) is None:return False
        width,height=(int(x) for x in self.image.size[:])
        # The display image is GPU-owned for the whole held stroke. Recreating
        # an image-backed GPUTexture on every timer tick adds allocation and
        # driver synchronization cost that becomes visible with dense preview
        # meshes. CPU writes are only made at release/close, so keep the
        # resident texture until the session is rebuilt.
        if self.target_texture is None:
            self.target_texture=self.gpu.texture.from_image(self.image)
        shader=_shader(self.gpu,self.target_texture.format,self.surface is not None,self.object_texture is not None,
                       self.object_texture.format if self.object_texture is not None else None)
        if bounds is None:bounds=(0,0,width,height)
        else:
            sx=width/float(session.width);sy=height/float(session.height)
            bounds=(max(0,math.floor(bounds[0]*sx)-1),max(0,math.floor(bounds[1]*sy)-1),
                    min(width,math.ceil(bounds[2]*sx)+1),min(height,math.ceil(bounds[3]*sy)+1))
        x0,y0,x1,y1=bounds
        if x1<=x0 or y1<=y0:return False
        if self.correction is not None:
            if self.correction.surface is not self.surface:
                if (self.correction.surface.metadata is self.surface.metadata
                        and self.correction.width == self.surface.table_width):
                    # A resolution switch changes only the geometry raster.
                    # Keep the compact rotations, release the old large raster.
                    self.surface.ensure_correction_tables()
                    self.correction.surface = self.surface
                else:
                    replacement = surface_reference.CorrectionField(
                        self.surface,self.raw_texture,self.curve_texture)
                    self.correction.close()
                    self.correction = replacement
            # Curves replace their reference texture in place during dragging.
            # Rebuild this compact GPU field only when that texture changes.
            self.correction.update(self.raw_texture,self.curve_texture)
        if self.surface is not None:
            self.canonical_surface=canonical_surface_reference(session,self.surface)
        shader.bind()
        if self.surface is not None:
            self.surface.bind(shader);shader.uniform_int('geometry_source',int(self.geometry_source))
            shader.uniform_sampler('canonical_geometry',self.canonical_surface.geometry_texture)
            self.correction.bind(shader)
        elif self.display_surface is not None:
            self.display_surface.bind(shader)
        shader.uniform_sampler('canonical_texture',session.canonical_texture)
        shader.uniform_sampler('curve_reference',self.curve_texture)
        shader.uniform_sampler('source_reference',self.source_texture)
        shader.uniform_sampler('groom_texture',self.groom_texture)
        if self.aux_binding is not None:
            auxiliary.bind(shader,*self.aux_binding,int(session.width),int(session.height),self.gpu)
        else:
            shader.uniform_sampler('aux_normal_texture',self.source_texture)
            shader.uniform_float('aux_normal_factor',0.)
        shader.image('target_image',self.target_texture)
        if self.object_texture is not None:shader.image('object_image',self.object_texture)
        shader.uniform_int('source_size',(int(session.width),int(session.height)))
        shader.uniform_int('target_size',(width,height))
        if self.surface is None:shader.uniform_int('reference_size',self.reference_size)
        shader.uniform_int('roi_origin',(x0,y0));shader.uniform_int('roi_end',(x1,y1))
        shader.uniform_int('absolute_canvas',int(self.absolute_canvas))
        shader.uniform_float('depth_factor',self.depth_factor);shader.uniform_float('influence',self.influence)
        self.gpu.compute.dispatch(shader,math.ceil((x1-x0)/16),math.ceil((y1-y0)/16),1)
        # The object preview uses the canonical canvas and a separate dispatch.
        # It intentionally shares the selected surface references but never
        # reuses the low-resolution target dimensions. Binding the same output
        # image to both write slots is safe here: the shader's second store is
        # the object-space value and is the final value for this preview texel.
        if self.object_texture is not None and self.surface is not None:
            ow,oh=(int(session.width),int(session.height))
            ox0=max(0,math.floor(x0*ow/max(1,width))-1);oy0=max(0,math.floor(y0*oh/max(1,height))-1)
            ox1=min(ow,math.ceil(x1*ow/max(1,width))+1);oy1=min(oh,math.ceil(y1*oh/max(1,height))+1)
            if ox1>ox0 and oy1>oy0:
                shader.image('target_image',self._object_dummy)
                shader.image('object_image',self.object_texture)
                # The UV/object preview is rendered at canonical resolution.
                # Rebind the geometry raster at that same resolution for this
                # dispatch; using the low-resolution interactive raster here
                # can classify both sides of a narrow UV seam as one triangle
                # and produce a one-pixel normal flip.
                shader.uniform_sampler('surface_geometry',self.canonical_surface.geometry_texture)
                shader.uniform_int('surface_size',(ow,oh))
                shader.uniform_int('target_size',(ow,oh));shader.uniform_int('roi_origin',(ox0,oy0));shader.uniform_int('roi_end',(ox1,oy1))
                self.gpu.compute.dispatch(shader,math.ceil((ox1-ox0)/16),math.ceil((oy1-oy0)/16),1)
        now=time.monotonic()
        refresh_mips=(not self.interactive or
                      now-float(self._last_mip_update_time)>=self._interactive_mip_interval)
        if refresh_mips:
            gpu_mips.update(self, '_target_mips', self.target_texture)
            if self.object_texture is not None:
                gpu_mips.update(self,'_object_mips',self.object_texture)
            self._last_mip_update_time=now
        return True

    def close(self):
        gpu_mips.close(self, '_target_mips')
        gpu_mips.close(self, '_object_mips')
        object_image=self.object_image;self.object_texture=None;self.object_image=None
        self._object_dummy=None
        if object_image is not None and object_image.users==0:bpy.data.images.remove(object_image)
        self.closed=True
        self.aux_binding=None
        self.normal_session=None;self.image=None;self.target_texture=None
        self.curve_texture=None;self.source_texture=None;self.groom_texture=None;self.shader=None
        if self.correction is not None:self.correction.close()
        self.correction=None
        self.surface=None;self.display_surface=None;self.canonical_surface=None;self.raw_texture=None

def build(normal_session,image,**kwargs):
    return LiveComposeSession(normal_session,image,**kwargs)

def update(session,bounds=None):
    return session.update(bounds) if session is not None else False

def close(session):
    if session is not None:session.close()
    clear_groom_cache()

def install(host):
    """Optional convenience binding; lifecycle remains owned by single_view."""
    import sys
    host._live_compose=sys.modules[__name__]
