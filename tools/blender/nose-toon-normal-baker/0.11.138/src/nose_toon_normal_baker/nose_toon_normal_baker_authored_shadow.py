"""Resolution-independent presentation of one resident GFN structural solve.

The structural session owns patch selection and nose connectivity. This module
never rebuilds or executes its graph. Display levels evaluate the live normal
canvas at their own texels against the same continuous reference/gate fields.
All signed distances use structural texels, not display-resolution texels.
"""
from __future__ import annotations

import math
import time
from collections import deque

import bpy
import numpy as np

from . import nose_toon_normal_baker_gpu_sdf as sdf
from . import nose_toon_normal_baker_live_compose as compose
from . import nose_toon_normal_baker_gpu_mips as gpu_mips
from . import nose_toon_normal_baker_shadow_baseline as baseline
from . import nose_toon_normal_baker_auxiliary_normal as auxiliary

_SHADERS = {}

_GATE_MASK = r'''
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,image_size)))return;
    vec4 c=texelFetch(classification_texture,p,0);
    bool selected=use_component!=0 ? texelFetch(component_texture,p,0).r>0.5 : c.g>0.5;
    bool final_lit=texelFetch(final_mask,p,0).r>0.5;
    bool enabled=gate_kind==0 ? selected : final_lit;
    imageStore(target_image,p,vec4(enabled?1.0:0.0));
}
'''

_GATE_DISTANCE = r'''
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,image_size)))return;
    float inside=texelFetch(inside_texture,p,0).r;
    float outside=texelFetch(outside_texture,p,0).r;
    float limit=length(vec2(image_size));
    float value=inside>=5.0e19 ? limit : outside>=5.0e19 ? -limit
        : sqrt(max(inside,0.0))-sqrt(max(outside,0.0));
    imageStore(target_image,p,vec4(value));
}
'''

_EVALUATE = compose._SOURCE.split('void main()')[0] + auxiliary.GLSL_SOURCE + r'''
// Valid samples belong to the same UV island as the nearest covered texel.
// Weights are formed after clamping coordinates, never by extrapolating the
// first row/column when a small field is shown at a larger resolution.
ivec2 reference_point(vec2 uv) {
    ivec2 p=clamp(ivec2(uv*vec2(reference_size)),ivec2(0),reference_size-1);
    vec4 entry=texelFetch(owner_texture,p,0);
    // Only presentation samples may borrow a bounded UV gutter. The original
    // structural classification/graph/coverage is never expanded.
    return entry.r<0.5 && entry.a>0.5 ? ivec2(entry.gb) : p;
}
vec4 reference_sample(sampler2D tex,vec2 uv) {
    vec2 p=clamp(uv*vec2(reference_size)-0.5,vec2(0),vec2(reference_size-1));
    ivec2 a=ivec2(floor(p)),b=min(a+1,reference_size-1);
    vec2 f=p-vec2(a);
    float owner=texelFetch(owner_texture,reference_point(uv),0).r;
    vec4 result=vec4(0);float total=0.0;
    for(int y=0;y<2;++y)for(int x=0;x<2;++x){
        ivec2 q=ivec2(x==0?a.x:b.x,y==0?a.y:b.y);
        float weight=(x==0?1.0-f.x:f.x)*(y==0?1.0-f.y:f.y);
        if(owner>0.0 && texelFetch(owner_texture,q,0).r==owner){
            result+=texelFetch(tex,q,0)*weight;total+=weight;
        }
    }
    return total>1.0e-8 ? result/total : texelFetch(tex,reference_point(uv),0);
}
vec3 sample_detail(sampler2D canvas,vec2 uv) {
    vec2 p=clamp(uv*vec2(source_size)-0.5,vec2(0),vec2(source_size-1));
    ivec2 a=ivec2(floor(p)),b=min(a+1,source_size-1);vec2 f=p-vec2(a);
    vec3 v00=safe_normalize(texelFetch(canvas,a,0).rgb*2.0-1.0);
    vec3 v10=safe_normalize(texelFetch(canvas,ivec2(b.x,a.y),0).rgb*2.0-1.0);
    vec3 v01=safe_normalize(texelFetch(canvas,ivec2(a.x,b.y),0).rgb*2.0-1.0);
    vec3 v11=safe_normalize(texelFetch(canvas,b,0).rgb*2.0-1.0);
    return safe_normalize(mix(mix(v00,v10,f.x),mix(v01,v11,f.x),f.y));
}
vec4 spline_weights(float f) {
    float f2=f*f,f3=f2*f;
    return vec4(1.0-3.0*f+3.0*f2-f3,4.0-6.0*f2+3.0*f3,
                1.0+3.0*f+3.0*f2-3.0*f3,f3)/6.0;
}
float structural_sample(vec2 uv) {
    // Define the same continuous contour before sampling any display level.
    // Positive B-spline weights round the reference-grid corners without
    // overshooting same-sign distances or mixing disconnected UV islands.
    vec2 p=clamp(uv*vec2(reference_size)-0.5,vec2(0),vec2(reference_size-1));
    ivec2 base=ivec2(floor(p));
    vec4 wx=spline_weights(fract(p.x)),wy=spline_weights(fract(p.y));
    float owner=texelFetch(owner_texture,reference_point(uv),0).r;
    float result=0.0,total=0.0;
    for(int y=0;y<4;++y)for(int x=0;x<4;++x){
        ivec2 q=clamp(base+ivec2(x-1,y-1),ivec2(0),reference_size-1);
        if(owner>0.0 && texelFetch(owner_texture,q,0).r==owner){
            float weight=wx[x]*wy[y];
            result+=texelFetch(final_gate_texture,q,0).r*weight;total+=weight;
        }
    }
    return total>1.0e-8?result/total:reference_sample(final_gate_texture,uv).r;
}
vec3 groom_rotate(vec3 n,vec4 g) {
    if(length(g.xy)<1.0e-8 || g.w<1.0e-7 || influence<=0.0)return n;
    vec2 d=normalize(g.xy);vec3 axis=vec3(-d.y,d.x,0.0);
    float a=clamp(g.w,0.0,1.0)*influence*1.0471975511965976;
    return safe_normalize(n*cos(a)+cross(axis,n)*sin(a)+axis*dot(axis,n)*(1.0-cos(a)));
}
vec2 lighting_at(sampler2D canvas,vec2 uv,bool use_auxiliary,out vec2 blended_lighting) {
    vec3 detail=sample_detail(canvas,uv);
    detail=safe_normalize(vec3(detail.xy*detail_depth_factor,detail.z));
    if(absolute_canvas!=0)detail=inverse_rnm(reference_sample(inverse_texture,uv).rgb,detail);
    vec4 groom=reference_sample(groom_texture,uv);
    vec3 source=groom_rotate(rnm(reference_sample(source_texture,uv).rgb,detail),groom);
    vec3 convex=groom_rotate(rnm(reference_sample(curve_texture,uv).rgb,detail),groom);
    mat3 frame=mat3(reference_sample(tangent_texture,uv).rgb,
                     reference_sample(bitangent_texture,uv).rgb,
                     reference_sample(normal_texture,uv).rgb);
    vec3 object_source=safe_normalize(frame*source),object_convex=safe_normalize(frame*convex);
    vec2 unblended_lighting=vec2(dot(object_source,light),dot(object_convex,light));
    blended_lighting=unblended_lighting;
    if(use_auxiliary){object_source=aux_blend_normal(object_source,uv);object_convex=aux_blend_normal(object_convex,uv);
        blended_lighting=vec2(dot(object_source,light),dot(object_convex,light));}
    return unblended_lighting;
}
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,image_size)))return;
    vec2 uv=(vec2(p)+0.5)/vec2(image_size);
    float limit=length(vec2(reference_size));
    if(texelFetch(owner_texture,reference_point(uv),0).r<0.5){
        imageStore(target_image,p,evaluation_kind==0 ? vec4(0) : vec4(limit,-2.0,-2.0,0.0));return;
    }
    vec2 current,ignored;
    vec2 unblended=lighting_at(canonical_texture,uv,aux_normal_factor>0.0,current);
    vec2 initial=lighting_at(initial_texture,uv,false,ignored);
    vec2 delta=unblended-initial;
    if(evaluation_kind==0){imageStore(target_image,p,vec4(delta,0.0,1.0));return;}
    // The structural solve already includes coarse paint changes. Only the
    // authored sub-reference residual is added, under identical light/groom.
    // The structural baseline has no auxiliary layer. Subtract only its
    // existing coarse brush delta; subtracting a blended initial/coarse value
    // would cancel the imported normal entirely at 100 percent.
    vec2 residual=delta-reference_sample(delta_reference,uv).rg+(current-unblended);
    // Derivatives are measured at fixed reference texel offsets. Changing the
    // output size cannot change distance units or the shape of the union.
    vec2 h=1.0/vec2(reference_size);
    vec2 dx=(reference_sample(reference_classification,uv+vec2(h.x,0)).ba
            -reference_sample(reference_classification,uv-vec2(h.x,0)).ba)*0.5;
    vec2 dy=(reference_sample(reference_classification,uv+vec2(0,h.y)).ba
            -reference_sample(reference_classification,uv-vec2(0,h.y)).ba)*0.5;
    float source_slope=max(length(vec2(dx.x,dy.x)),0.001);
    float convex_slope=max(length(vec2(dx.y,dy.y)),0.001);
    float selected_gate=reference_sample(patch_gate_texture,uv).r;
    float structural_field=structural_sample(uv);
    float correction=selected_gate<=0.0 ? residual.y/convex_slope : residual.x/source_slope;
    float field=clamp(structural_field-correction,-limit,limit);
    imageStore(target_image,p,vec4(field,current,selected_gate<=0.0?1.0:0.0));
}
'''

_COPY = r'''
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,image_size)))return;
    imageStore(target_image,p,texelFetch(source_texture,p,0));
}
'''

_PUBLISH = r'''
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,image_size)))return;
    vec4 value=texelFetch(evaluation_texture,p,0);
    float field=value.r;
    vec4 result;
    if(output_kind==0)result=vec4(field,field,field,1.0);
    else if(output_kind==1){
        float softness=max(edge_softness,1.0e-6);
        float t=clamp((field+softness)/(2.0*softness),0.0,1.0);
        float gray=1.0-t*t*(3.0-2.0*t);result=vec4(gray,gray,gray,1.0);
    } else if(output_kind==2)result=vec4(field<=0.0?1.0:0.0);
    else result=vec4(value.g>=threshold?1.0:0.0,value.a,value.g,value.b);
    imageStore(target_image,p,result);
}
'''


def _image(name, width, height):
    image=bpy.data.images.new(name,width=width,height=height,alpha=True,float_buffer=True)
    image.colorspace_settings.name='Non-Color'
    image.use_half_precision=False
    return image


def _shader(gpu, name, source, samplers, fmt, constants=()):
    key=(id(gpu),name,fmt)
    result=_SHADERS.get(key)
    if result is None:
        result=sdf._create_shader(gpu,local_group_size=(16,16,1),
            samplers=tuple((i,'FLOAT_2D',n) for i,n in enumerate(samplers)),
            images=((0,fmt,'FLOAT_2D','target_image'),),
            constants=(('IVEC2','image_size'),)+tuple(constants),source=source)
        _SHADERS[key]=result
    return result


def _dispatch(gpu, shader, width, height):
    gpu.compute.dispatch(shader,max(1,math.ceil(width/16)),max(1,math.ceil(height/16)),1)


def _uv_owners(cache, width, height):
    # Encoded neutral normals also occupy empty atlas texels. RGB-derived
    # prepared coverage therefore cannot establish actual UV ownership.
    frames=cache['surface_data'][1]
    covered=np.fromiter((frame is not None for frame in frames),dtype=bool,
                        count=width*height).reshape(height,width)
    labels=np.zeros((height,width),dtype=np.float32)
    label=0
    for y,x in zip(*np.nonzero(covered)):
        if labels[y,x]:continue
        label+=1;labels[y,x]=label;pending=deque(((int(x),int(y)),))
        while pending:
            xx,yy=pending.popleft()
            for nx,ny in ((xx-1,yy),(xx+1,yy),(xx,yy-1),(xx,yy+1)):
                if 0<=nx<width and 0<=ny<height and covered[ny,nx] and not labels[ny,nx]:
                    labels[ny,nx]=label;pending.append((nx,ny))
    return labels.reshape(-1)


def _reference_lookup(cache, width, height, radius=4):
    """Original island labels plus bounded nearest-valid sampling coordinates.

    Preserve labels on covered texels and zero labels on padding. Interpolation
    weights only include original covered samples, so separate UV islands never
    become connected through the new filtering gutter.
    """
    labels=_uv_owners(cache,width,height).reshape(height,width)
    covered=labels>0
    yy,xx=np.indices((height,width),dtype=np.int32)
    owner=np.where(covered,yy*width+xx,-1).astype(np.int32)
    distance=np.where(covered,0,2**29).astype(np.int32)
    for _ in range(int(radius)):
        previous=owner.copy()
        for dy,dx in ((-1,-1),(-1,0),(-1,1),(0,-1),(0,1),(1,-1),(1,0),(1,1)):
            candidate=np.roll(previous,(dy,dx),(0,1))
            if dy<0:candidate[dy:,:]=-1
            elif dy>0:candidate[:dy,:]=-1
            if dx<0:candidate[:,dx:]=-1
            elif dx>0:candidate[:,:dx]=-1
            d=(candidate%width-xx)**2+(candidate//width-yy)**2
            use=(candidate>=0)&(~covered)&(d<=radius*radius)&((d<distance)|((d==distance)&(candidate<owner)))
            owner[use]=candidate[use];distance[use]=d[use]
    lookup=np.zeros((height,width,4),dtype=np.float32)
    lookup[:,:,0]=labels
    valid=owner>=0
    lookup[:,:,1]=np.where(valid,owner%width,xx)
    lookup[:,:,2]=np.where(valid,owner//width,yy)
    lookup[:,:,3]=valid
    return lookup.reshape(-1,4)


class _StructureGates:
    def __init__(self, structure, normal_session, initial_texture):
        self.structure=structure;self.gpu=structure.gpu_module
        self.width=structure.width;self.height=structure.height
        self.reference_size=(self.width,self.height)
        self.owner_texture=sdf._texture(self.gpu,self.width,self.height,'RGBA32F',
            _reference_lookup(structure.cache,self.width,self.height))
        self.sessions=[];self.fields=[];self.images=[];self.last_render=None
        self.initial_texture=initial_texture
        self.delta_texture=sdf._texture(self.gpu,self.width,self.height,'RGBA32F')
        self.delta_revision=None
        for name in ('Patch','Final'):
            image=_image('Nose_Normal_StructureGate_'+name,self.width,self.height)
            self.images.append(image)
            session=sdf.ExactMaskSDFSession(image,np.zeros(self.width*self.height,dtype=np.float32),
                width=self.width,height=self.height,edge_softness=0.0,gpu_module=self.gpu)
            self.sessions.append(session)
            self.fields.append(sdf._texture(self.gpu,self.width,self.height,'R32F'))
        self.mask_shader=_shader(self.gpu,'consistent_gate_mask',_GATE_MASK,
            ('classification_texture','component_texture','final_mask'),'R32F',
            (('INT','gate_kind'),('INT','use_component')))
        self.distance_shader=_shader(self.gpu,'consistent_gate_distance',_GATE_DISTANCE,
            ('inside_texture','outside_texture'),'R32F')
        self.render_count=0;self.dispatch_count=0

    def update(self):
        structure=self.structure
        last_key=getattr(structure,'last_key',None)
        # The last key element is the presentation-only auxiliary layer.
        # Structural connectivity and its gates do not depend on that layer.
        structural_key=last_key[:-1] if isinstance(last_key,tuple) and len(last_key)==9 else last_key
        revision=(int(structure.render_count),repr(structural_key))
        if revision==self.last_render:return False
        component=getattr(structure,'component_session',None)
        component_texture=(component.component_texture if component is not None else structure.mask_texture)
        for kind,(session,field) in enumerate(zip(self.sessions,self.fields)):
            shader=self.mask_shader;shader.bind()
            shader.uniform_int('image_size',self.reference_size)
            shader.uniform_int('gate_kind',kind);shader.uniform_int('use_component',int(component is not None))
            shader.uniform_sampler('classification_texture',structure.classification_texture)
            shader.uniform_sampler('component_texture',component_texture)
            shader.uniform_sampler('final_mask',structure.mask_texture)
            shader.image('target_image',session.mask_texture)
            _dispatch(self.gpu,shader,self.width,self.height)
            # Only the distance passes are needed; no preview or CPU readback.
            session._distance_pass(False,session.inside_distance_texture)
            session._distance_pass(True,session.outside_distance_texture)
            shader=self.distance_shader;shader.bind()
            shader.uniform_int('image_size',self.reference_size)
            shader.uniform_sampler('inside_texture',session.inside_distance_texture)
            shader.uniform_sampler('outside_texture',session.outside_distance_texture)
            shader.image('target_image',field)
            _dispatch(self.gpu,shader,self.width,self.height)
            self.dispatch_count+=6
        self.last_render=revision;self.render_count+=1
        return True

    def close(self):
        for session in self.sessions:session.close()
        self.sessions.clear();self.fields.clear();self.owner_texture=None
        self.initial_texture=self.delta_texture=None
        for image in self.images:
            if image.users==0:bpy.data.images.remove(image)
        self.images.clear();self.structure=None


def close_structure(structure):
    """Call when retiring the owner, after its presentation levels are closed."""
    gates=getattr(structure,'_consistent_shadow_gates',None)
    if gates is not None:
        gates.close();structure._consistent_shadow_gates=None


class PresentationSession:
    def __init__(self,h,context,op,structure,cache,image):
        self.context=context;self.target=context.scene.nose_toon_normal_settings.target_mesh
        self.host=h;self.structure=structure;self.normal_session=op._gpu_session
        self.gpu_module=structure.gpu_module;self.cache=cache;self.image=image
        self.width,self.height=map(int,image.size)
        self.reference_size=(structure.width,structure.height)
        self.source_width=self.normal_session.width;self.source_height=self.normal_session.height
        self.field_image=_image(image.name+'_ConsistentField',self.width,self.height)
        self.display_texture=self.gpu_module.texture.from_image(image)
        self.field_texture=self.gpu_module.texture.from_image(self.field_image)
        self.image['nnt_fragment_field']=self.field_image.name
        self.image['nnt_fragment_field_reference_width']=structure.width
        self.evaluation_texture=sdf._texture(self.gpu_module,self.width,self.height,'RGBA32F')
        self.mask_texture=sdf._texture(self.gpu_module,self.width,self.height,'R32F')
        self.classification_texture=sdf._texture(self.gpu_module,self.width,self.height,'RGBA32F')
        self.render_count=0;self.dispatch_count=0;self.cpu_readback_count=0
        self.completion_readback_count=0;self.closed=False;self.last_key=None;self.static_key=None
        self._interactive_mip=False
        self._last_mip_update_time=0.0
        self._interactive_mip_interval=0.25
        self.edge_softness=float(context.scene.nose_toon_normal_settings.sdf_edge_softness)
        self.threshold=float(structure.threshold);self.light=structure.light
        self.detail_depth_factor=structure.detail_depth_factor
        self.absolute_canvas=structure.absolute_canvas;self.influence=structure.influence
        self.graph_session=None;self.component_session=None;self.groom_key=None
        if getattr(structure,'_consistent_shadow_gates',None) is None:
            structure._consistent_shadow_gates=_StructureGates(
                structure,self.normal_session,baseline.gpu_texture(h,context,op))
        self.gates=structure._consistent_shadow_gates
        samplers=('canonical_texture','source_texture','curve_texture','inverse_texture','groom_texture',
            'tangent_texture','bitangent_texture','normal_texture','reference_classification',
            'patch_gate_texture','final_gate_texture','owner_texture','initial_texture','delta_reference','aux_normal_texture')
        self.evaluate_shader=_shader(self.gpu_module,'consistent_evaluate',_EVALUATE,samplers,'RGBA32F',
            (('IVEC2','reference_size'),('IVEC2','source_size'),('VEC3','light'),
             ('FLOAT','detail_depth_factor'),('INT','absolute_canvas'),('FLOAT','influence'),('INT','evaluation_kind'),('FLOAT','aux_normal_factor')))
        self.publish_shaders={fmt:_shader(self.gpu_module,'consistent_publish',_PUBLISH,
            ('evaluation_texture',),fmt,(('INT','output_kind'),('FLOAT','edge_softness'),('FLOAT','threshold')))
            for fmt in {self.field_texture.format,self.display_texture.format,'R32F','RGBA32F'}}

    def __getattr__(self,name):
        if name in {'source_tangent_texture','curve_tangent_texture','inverse_reference','groom_input',
                    'tangent_texture','bitangent_texture','normal_texture'}:
            return getattr(self.structure,name)
        raise AttributeError(name)

    def _ensure_open(self):
        if self.closed:raise sdf.GPUToonSDFError('Consistent shadow presentation is closed')

    def render_latest(self):
        self._ensure_open();self.gates.update()
        structure=self.structure;shader=self.evaluate_shader;shader.bind()
        auxiliary.bind(shader,self.host,self.context,self.target,self.cache,self.source_width,self.source_height,self.gpu_module)
        textures=(self.normal_session.canonical_texture,structure.source_tangent_texture,
            structure.curve_tangent_texture,structure.inverse_reference,structure.groom_input,
            structure.tangent_texture,structure.bitangent_texture,structure.normal_texture,
            structure.classification_texture,*self.gates.fields,self.gates.owner_texture,
            self.gates.initial_texture,self.gates.delta_texture)
        names=('canonical_texture','source_texture','curve_texture','inverse_texture','groom_texture',
            'tangent_texture','bitangent_texture','normal_texture','reference_classification',
            'patch_gate_texture','final_gate_texture','owner_texture','initial_texture','delta_reference')
        for name,texture in zip(names,textures):shader.uniform_sampler(name,texture)
        shader.uniform_int('image_size',(self.width,self.height))
        shader.uniform_int('reference_size',self.reference_size)
        shader.uniform_int('source_size',(self.normal_session.width,self.normal_session.height))
        shader.uniform_int('absolute_canvas',int(self.absolute_canvas))
        for name,value in (('light',tuple(float(x) for x in self.light)),
            ('detail_depth_factor',self.detail_depth_factor),('influence',self.influence)):
            shader.uniform_float(name,value)
        if self.gates.delta_revision!=self.gates.last_render:
            shader.uniform_int('image_size',self.reference_size)
            shader.uniform_int('evaluation_kind',0)
            # Never bind the delta image as sampler while writing it.
            shader.uniform_sampler('delta_reference',structure.classification_texture)
            shader.image('target_image',self.gates.delta_texture)
            _dispatch(self.gpu_module,shader,*self.reference_size);self.dispatch_count+=1
            self.gates.delta_revision=self.gates.last_render
        shader.uniform_int('image_size',(self.width,self.height))
        shader.uniform_int('evaluation_kind',1)
        shader.uniform_sampler('delta_reference',self.gates.delta_texture)
        shader.image('target_image',self.evaluation_texture)
        _dispatch(self.gpu_module,shader,self.width,self.height);self.dispatch_count+=1
        for kind,texture in enumerate((self.field_texture,self.display_texture,self.mask_texture,self.classification_texture)):
            shader=self.publish_shaders[texture.format];shader.bind()
            shader.uniform_int('image_size',(self.width,self.height));shader.uniform_int('output_kind',kind)
            shader.uniform_float('edge_softness',max(0.0,float(self.edge_softness)))
            shader.uniform_float('threshold',float(self.threshold))
            shader.uniform_sampler('evaluation_texture',self.evaluation_texture)
            shader.image('target_image',texture)
            _dispatch(self.gpu_module,shader,self.width,self.height);self.dispatch_count+=1
        now=time.monotonic()
        refresh_mips=(not self._interactive_mip or
                      now-self._last_mip_update_time>=self._interactive_mip_interval)
        if refresh_mips:
            gpu_mips.update(self,'_field_mips',self.field_texture)
            gpu_mips.update(self,'_display_mips',self.display_texture)
            self._last_mip_update_time=now
        self.render_count+=1
        return True

    def read_preview_rgba(self):
        self._ensure_open();self.cpu_readback_count+=1
        return np.asarray(self.display_texture.read(),dtype=np.float32).reshape(-1)

    def close(self):
        if self.closed:return
        gpu_mips.close(self,'_field_mips')
        gpu_mips.close(self,'_display_mips')
        self.field_texture=self.display_texture=self.evaluation_texture=None
        self.mask_texture=self.classification_texture=None
        self.evaluate_shader=None;self.publish_shaders={};self.closed=True
        # Shared structure/gate resources outlive individual resolution levels.
        self.gates=None;self.structure=None;self.normal_session=None
        if self.field_image is not None and self.field_image.users==0:
            bpy.data.images.remove(self.field_image)
        self.field_image=None
