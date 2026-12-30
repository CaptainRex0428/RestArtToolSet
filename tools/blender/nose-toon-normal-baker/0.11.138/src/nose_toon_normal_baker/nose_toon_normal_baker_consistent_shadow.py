"""Resolution-independent presentation of one resident GFN structural solve.

The structural session owns patch selection and nose connectivity. This module
never rebuilds or executes its graph. Display levels evaluate the live normal
canvas at their own texels against the same continuous reference/gate fields.
Sculpt distances use structural texels, not display-resolution texels. Visible
main/patch softness uses a common lighting metric independent of UV island scale.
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
from . import nose_toon_normal_baker_surface_reference as surface_reference
from . import nose_toon_normal_baker_auxiliary_normal as auxiliary
from . import nose_toon_normal_baker_shadow_atlas_material_gpu as atlas_material

_SHADERS = {}

_GATE_MASK = r'''
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,image_size)))return;
    vec4 c=texelFetch(classification_texture,p,0);
    bool selected=use_component!=0 ? texelFetch(component_texture,p,0).r>0.5 : c.g>0.5;
    vec4 masks=texelFetch(static_mask_texture,p,0);
    bool growth=use_growth!=0 ? texelFetch(growth_texture,p,0).r>0.5
        : masks.b>0.5 || (masks.a>0.5 && c.r<=0.5);
    // Preserve the complete connecting path, including overlaps with main
    // and patch. Removing those overlaps breaks it after precise resampling.
    bool enabled=gate_kind==0 ? selected : growth;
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

_PRECOMPOSE = (compose._SOURCE.split('void main()')[0] + surface_reference.GLSL_SOURCE
    + surface_reference.CORRECTION_GLSL_SOURCE + auxiliary.GLSL_SOURCE + r'''
vec3 rotate_composed_groom(vec3 normal,vec4 groom) {
    if(length(groom.xy)<1.e-8 || groom.w<1.e-7 || influence<=0.)return normal;
    vec2 direction=normalize(groom.xy);vec3 axis=vec3(-direction.y,direction.x,0);
    float angle=clamp(groom.w,0.,1.)*influence*1.0471975511965976;
    return safe_normalize(normal*cos(angle)+cross(axis,normal)*sin(angle)
        +axis*dot(axis,normal)*(1.-cos(angle)));
}
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,image_size)))return;
    vec2 uv=(vec2(p)+.5)/vec2(image_size);
    mat3 frame;vec3 mesh_normal;ivec2 donor;int triangle;
    if(!exact_surface(uv,frame,mesh_normal,donor,triangle)){
        imageStore(target_image,p,vec4(0));imageStore(curve_image,p,vec4(0));return;
    }
    vec3 source=geometry_source!=0?corrected_surface_normal(uv,surface_source_correction):sample_reference_object(source_texture,uv);
    vec3 curve=geometry_source!=0?corrected_surface_normal(uv,surface_curve_correction):sample_reference_object(curve_texture,uv);
    // Exact canonical texel, with its own TBN. Never interpolate an encoded
    // tangent residual before applying depth, inverse RNM and the base normal.
    vec3 detail=safe_normalize(texelFetch(canonical_texture,p,0).rgb*2.-1.);
    detail=safe_normalize(vec3(detail.xy*detail_depth_factor,detail.z));
    if(absolute_canvas!=0)detail=inverse_rnm(transpose(frame)*sample_reference_object(inverse_texture,uv),detail);
    vec4 groom=sample_reference_vector(groom_texture,uv);groom.xyz=transpose(frame)*groom.xyz;
    source=rotate_composed_groom(rnm(transpose(frame)*source,detail),groom);
    curve=rotate_composed_groom(rnm(transpose(frame)*curve,detail),groom);
    imageStore(target_image,p,vec4(aux_blend_normal(safe_normalize(frame*source),uv),float(triangle+1)));
    imageStore(curve_image,p,vec4(aux_blend_normal(safe_normalize(frame*curve),uv),float(triangle+1)));
}
''')

_EVALUATE = (compose._SOURCE.split('void main()')[0] + surface_reference.GLSL_SOURCE + r'''

// Valid samples belong to the same UV island as the nearest covered texel.
// Weights are formed after clamping coordinates, never by extrapolating the
// first row/column when a small field is shown at a larger resolution.
ivec2 reference_point(vec2 uv) {
    mat3 sf;vec3 sn;ivec2 sd;
    if(exact_surface(uv,sf,sn,sd)&&all(greaterThanEqual(sd,ivec2(0))))return sd;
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
    mat3 surface_basis;vec3 n;ivec2 donor;int triangle;
    exact_surface(uv,surface_basis,n,donor,triangle);
    int chart=triangle>=0?surface_triangle_chart(triangle):-1;
    vec4 result=vec4(0);float total=0.0;
    for(int y=0;y<2;++y)for(int x=0;x<2;++x){
        ivec2 q=ivec2(x==0?a.x:b.x,y==0?a.y:b.y);
        float weight=(x==0?1.0-f.x:f.x)*(y==0?1.0-f.y:f.y);
        int other=int(texelFetch(surface_reference_owners,q,0).r);
        if(chart>=0&&surface_triangles_compatible(other,triangle)){
            result+=texelFetch(tex,q,0)*weight;total+=weight;
        }
    }
    return total>1.0e-8 ? result/total : texelFetch(tex,reference_point(uv),0);
}
// Blend only complete object-space normals from one connected UV chart.
// Each input texel has already been composed in its own canonical TBN.
vec3 composed_object_sample(sampler2D tex,vec2 uv,int triangle,vec3 fallback) {
    vec2 p=clamp(uv*vec2(source_size)-.5,vec2(0),vec2(source_size-1));
    ivec2 a=ivec2(floor(p)),b=min(a+1,source_size-1);vec2 f=p-vec2(a);
    vec3 result=vec3(0);float total=0.;
    for(int y=0;y<2;++y)for(int x=0;x<2;++x){
        ivec2 q=ivec2(x==0?a.x:b.x,y==0?a.y:b.y);
        vec4 value=texelFetch(tex,q,0);int other=int(value.a)-1;
        if(!surface_triangles_compatible(other,triangle))continue;
        float weight=(x==0?1.-f.x:f.x)*(y==0?1.-f.y:f.y);
        result+=value.xyz*weight;total+=weight;
    }
    if(total>1.e-8)return safe_normalize(result/total);
    // Sub-texel chart slivers can miss all four bilinear taps. Search only a
    // bounded two-canonical-texel neighbourhood, retaining the same chart.
    // Never borrow a nearby unrelated atlas island to fill a visible face.
    ivec2 center=ivec2(round(p));float closest=1.e30;vec3 nearest=fallback;
    for(int y=-2;y<=2;++y)for(int x=-2;x<=2;++x){
        ivec2 q=center+ivec2(x,y);
        if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,source_size)))continue;
        vec4 value=texelFetch(tex,q,0);int other=int(value.a)-1;
        if(!surface_triangles_compatible(other,triangle))continue;
        float distance=dot(vec2(q)-p,vec2(q)-p);
        if(distance<closest){closest=distance;nearest=value.xyz;}
    }
    return safe_normalize(nearest);
}
vec2 lighting_at(vec2 uv,mat3 frame,vec3 mesh_normal) {
    mat3 sample_frame;vec3 sample_normal;ivec2 donor;int triangle;
    if(!exact_surface(uv,sample_frame,sample_normal,donor,triangle))return vec2(-2);
    if(any(notEqual(source_size,surface_size)))uv=surface_owned_sample_uv(uv,triangle);
    vec3 source=composed_object_sample(object_source_texture,uv,triangle,mesh_normal);
    vec3 curve=composed_object_sample(object_curve_texture,uv,triangle,mesh_normal);
    return vec2(dot(source,light),dot(curve,light));
}
// Use the same composed lighting as the numerator. A structural UV texel
// can span several tiny atlas islands, so its old lighting derivative is not
// a derivative of this surface and can turn a dark interior into grey strips.
bool current_neighbour(vec2 uv,int reference_triangle,out vec2 value) {
    if(any(lessThan(uv,vec2(0)))||any(greaterThanEqual(uv,vec2(1))))return false;
    mat3 frame;vec3 normal;ivec2 donor;int triangle;
    if(!exact_surface(uv,frame,normal,donor,triangle)
        ||!surface_triangles_compatible(triangle,reference_triangle))return false;
    value=lighting_at(uv,frame,normal);
    return true;
}
vec2 current_derivative(vec2 uv,vec2 step,int reference_triangle,vec2 center) {
    vec2 before,after;
    bool a=current_neighbour(uv-step,reference_triangle,before);
    bool b=current_neighbour(uv+step,reference_triangle,after);
    // One-sided differences at an island edge never borrow another island.
    return a&&b ? (after-before)*.5 : a ? center-before : b ? after-center : vec2(0);
}
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,image_size)))return;
    vec2 uv=(vec2(p)+.5)/vec2(image_size);
    imageStore(sculpt_residual_image,p,vec4(0));
    float limit=length(vec2(reference_size));
    // Positive gates are disabled. Keep missing coverage explicit so material
    // filtering can exclude the sentinel instead of enabling a false patch.
    imageStore(fragment_gate_image,p,vec4(limit,limit,0,1));
    mat3 frame;vec3 mesh_normal;ivec2 donor;int triangle;
    if(!exact_surface(uv,frame,mesh_normal,donor,triangle)){
        imageStore(target_image,p,vec4(limit,-2,-2,0));
        imageStore(presentation_field_image,p,vec4(limit,0,0,1));return;
    }
    vec2 current=lighting_at(uv,frame,mesh_normal);
    // The canonical canvas fixes the probe spacing across preview levels.
    // Convert its derivatives back to structural-texel units, preserving the
    // common GFN field/softness and shadow-sculpt conventions.
    vec2 h=1.0/vec2(source_size);
    vec2 scale=vec2(source_size)/vec2(reference_size);
    vec2 dx=current_derivative(uv,vec2(h.x,0),triangle,current)*scale.x;
    vec2 dy=current_derivative(uv,vec2(0,h.y),triangle,current)*scale.y;
    float slope=max(length(vec2(dx.x,dy.x)),.025);
    if(direct_normals!=0 || any(lessThan(donor,ivec2(0)))){
        float field=(threshold-current.x)/slope;
        imageStore(fragment_gate_image,p,vec4(limit,limit,1,1));
        imageStore(target_image,p,vec4(field,current,0));
        imageStore(presentation_field_image,p,vec4(field,(threshold-current.x)/.025,1,1));return;
    }
    float patch_gate=reference_sample(patch_gate_texture,uv).r;
    float margin=current.x-threshold;
    if(patch_gate<=0.0&&current.y>current.x){margin=current.y-threshold;slope=max(length(vec2(dx.y,dy.y)),.025);}
    // Exactly the same three-way union as the common GFN structural mask:
    // main light, selected convex patch, and generated connecting region.
    float bridge=reference_sample(bridge_gate_texture,uv).r;
    imageStore(fragment_gate_image,p,vec4(patch_gate,bridge,1,1));
    float field=-margin/slope;
    if(bridge<0.0)field=min(field,bridge);
    // Sculpting needs its original structural-distance metric above. Visible
    // main/patch softness must instead have one common lighting metric: UV
    // islands can have unrelated scale and orientation on one smooth forehead.
    // Dividing the same margin by each island's UV derivative produced a cap
    // of wider grey shadow on a small crown island. This changes no threshold,
    // patch selection, bridge mask or hard-shadow sign. Keep the authored
    // bridge distance and its original union; only main/patch edge presentation
    // is independent of UV layout. .025 is the existing minimum slope unit.
    float presentation=-margin/.025;
    if(bridge<0.0)presentation=min(presentation,bridge);
    float residual=max(0.0,-field*slope-margin);
    imageStore(sculpt_residual_image,p,vec4(residual));
    imageStore(target_image,p,vec4(clamp(field,-limit,limit),current,patch_gate<=0.0?1.0:0.0));
    imageStore(presentation_field_image,p,vec4(clamp(field,-limit,limit),clamp(presentation,-limit,limit),1,1));
}
''')

_PUBLISH = r'''
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,image_size)))return;
    vec4 value=texelFetch(evaluation_texture,p,0);
    // Evaluation already includes the exact display-resolution surface's
    // bounded, triangle-owned gutter. Pixels beyond that gutter have no UV
    // chart and must remain uncovered. In particular, the structural owner
    // atlas is at a different resolution: its texels and donor coordinates
    // cannot be indexed with this display pixel. Coverage-normalized G/B
    // filtering below excludes every still-invalid sample without borrowing
    // a neighbouring island or a lower-resolution value.
    float field=value.r;
    vec4 result;
    if(output_kind==0){
        // Keep R authoritative for sculpt/readback. G/B are a premultiplied
        // field and coverage pair: linear filtering and mip reduction must
        // never mix the empty-atlas sentinel into a real surface's shadow.
        float covered=value.g>-1.5?1.0:0.0;
        result=vec4(field,covered*field,covered,1.0);
    }
    else if(output_kind==1){
        // Match the material/UV preview's coverage-normalized presentation;
        // raw evaluation.R remains authoritative for sculpting and masks.
        vec4 presentation_sample=texelFetch(presentation_texture,p,0);
        field=presentation_sample.b>0.0?presentation_sample.g/presentation_sample.b:field;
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
    try:
        image.colorspace_settings.name='Non-Color'
        image.use_half_precision=False
    except Exception:
        bpy.data.images.remove(image,do_unlink=True)
        raise
    return image


def _fragment_image(name, width, height, layout):
    """GPU-owned data image: signed vectors and owner IDs are not opacity."""
    image=_image(name,width,height)
    try:
        image.alpha_mode='CHANNEL_PACKED'
        image['nnt_runtime_fragment_image']=True
        image['nnt_fragment_layout']=layout
    except Exception:
        bpy.data.images.remove(image,do_unlink=True)
        raise
    return image


def _shader(gpu, name, source, samplers, fmt, constants=(),extra_images=()):
    key=(id(gpu),name,fmt)
    result=_SHADERS.get(key)
    if result is None:
        result=sdf._create_shader(gpu,local_group_size=(16,16,1),
            samplers=tuple((i,'FLOAT_2D',n) for i,n in enumerate(samplers)),
            images=((0,fmt,'FLOAT_2D','target_image'),)+tuple(extra_images),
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
    def __init__(self, structure):
        self.structure=structure;self.gpu=structure.gpu_module
        self.width=structure.width;self.height=structure.height
        self.reference_size=(self.width,self.height)
        self.owner_texture=sdf._texture(self.gpu,self.width,self.height,'RGBA32F',
            _reference_lookup(structure.cache,self.width,self.height))
        self.sessions=[];self.fields=[];self.images=[];self.last_render=None
        for name in ('Patch','Bridge'):
            image=_image('Nose_Normal_StructureGate_'+name,self.width,self.height)
            self.images.append(image)
            session=sdf.ExactMaskSDFSession(image,np.zeros(self.width*self.height,dtype=np.float32),
                width=self.width,height=self.height,edge_softness=0.0,gpu_module=self.gpu)
            self.sessions.append(session)
            self.fields.append(sdf._texture(self.gpu,self.width,self.height,'R32F'))
        self.mask_shader=_shader(self.gpu,'consistent_gate_mask',_GATE_MASK,
            ('classification_texture','component_texture','static_mask_texture','growth_texture'),'R32F',
            (('INT','gate_kind'),('INT','use_component'),('INT','use_growth')))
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
            graph=getattr(structure,'graph_session',None)
            shader.uniform_int('use_growth',int(graph is not None))
            shader.uniform_sampler('growth_texture',graph.growth_texture if graph is not None else structure.mask_texture)
            shader.uniform_sampler('static_mask_texture',structure.static_mask_texture)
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
        for image in self.images:
            if image.users==0:bpy.data.images.remove(image)
        self.images.clear();self.structure=None


def close_structure(structure):
    """Call when retiring the owner, after its presentation levels are closed."""
    gates=getattr(structure,'_consistent_shadow_gates',None)
    if gates is not None:
        gates.close();structure._consistent_shadow_gates=None


class SurfacePresentationSession:
    def __init__(self,h,context,op,structure,cache,image):
        # A failed __init__ never reaches the caller's session variable. Give
        # close() valid empty slots before the first allocation so the object
        # can retire its own partial images/textures on every failure boundary.
        self.closed=False
        self.image=image
        metadata_keys=('nnt_fragment_field','nnt_fragment_field_reference_width',
                       'nnt_fragment_source','nnt_fragment_curve','nnt_fragment_gates')
        previous_metadata={key:image[key] for key in metadata_keys if key in image}
        for name in ('field_image','composed_source_image','composed_curve_image',
                     'fragment_gate_image','fragment_owner_image','source_correction','curve_correction'):
            setattr(self,name,None)
        try:
            self._initialize(h,context,op,structure,cache,image)
        except Exception:
            try:
                self.close()
            except Exception:
                pass  # Preserve the original allocation/compile diagnostic.
            # Same-size rebuilds may reuse an existing display image. Restore
            # its registrations if this replacement never finished creating.
            try:
                for key in metadata_keys:
                    if key in previous_metadata:image[key]=previous_metadata[key]
                    elif key in image:del image[key]
            except ReferenceError:
                pass
            raise

    def _initialize(self,h,context,op,structure,cache,image):
        self.context=context;self.target=context.scene.nose_toon_normal_settings.target_mesh
        self.host=h;self.structure=structure;self.normal_session=op._gpu_session
        self.gpu_module=structure.gpu_module;self.cache=cache;self.image=image
        self.width,self.height=map(int,image.size)
        self.reference_size=(structure.width,structure.height)
        self.surface=h._single_view.exact_surface_reference(context,op,structure.cache,self.width)
        self.canonical_surface=compose.canonical_surface_reference(self.normal_session,self.surface)
        self.raw_texture=compose._texture(self.gpu_module,structure.width,structure.height,compose._normal_rgba(structure.cache['anatomy_cache']['source_tangent_normals'],structure.width,structure.height))
        self.geometry_source=bool(h._universal.is_universal(context.scene.nose_toon_normal_settings.target_mesh))
        self.source_correction=surface_reference.CorrectionField(self.surface,self.raw_texture,structure.source_tangent_texture)
        self.curve_correction=surface_reference.CorrectionField(self.surface,self.raw_texture,structure.curve_tangent_texture)
        self.source_width=self.normal_session.width;self.source_height=self.normal_session.height
        self.field_image=_image(image.name+'_ConsistentField',self.width,self.height)
        self.field_image['nnt_coverage_field_v80']=True
        self.display_texture=self.gpu_module.texture.from_image(image)
        self.field_texture=self.gpu_module.texture.from_image(self.field_image)
        self.image['nnt_fragment_field']=self.field_image.name
        self.image['nnt_fragment_field_reference_width']=structure.width
        self.evaluation_texture=sdf._texture(self.gpu_module,self.width,self.height,'RGBA32F')
        self.sculpt_residual_texture=sdf._texture(self.gpu_module,self.width,self.height,'R32F')
        self.mask_texture=sdf._texture(self.gpu_module,self.width,self.height,'R32F')
        self.classification_texture=sdf._texture(self.gpu_module,self.width,self.height,'RGBA32F')
        self.render_count=0;self.dispatch_count=0;self.cpu_readback_count=0
        self.completion_readback_count=0;self.closed=False;self.last_key=None;self.static_key=None
        # Mip generation touches every level of every display texture. During
        # a held stroke the level-zero images are already current, so running
        # all chains on every shadow tick creates periodic driver stalls. The
        # resolution wrapper marks interactive renders; release renders force
        # one final refresh.
        self._interactive_mip=False
        self._last_mip_update_time=0.0
        # Shadow ticks are currently ~8 Hz; a 250 ms cadence halves full
        # mip-chain work while keeping minified viewport shading responsive.
        self._interactive_mip_interval=0.25
        self.edge_softness=float(context.scene.nose_toon_normal_settings.sdf_edge_softness)
        self.threshold=float(structure.threshold);self.light=structure.light
        self.detail_depth_factor=structure.detail_depth_factor
        self.absolute_canvas=structure.absolute_canvas;self.influence=structure.influence
        self.graph_session=None;self.component_session=None;self.groom_key=None
        self._atlas_material_gpu_textures={}
        if getattr(structure,'_consistent_shadow_gates',None) is None:
            structure._consistent_shadow_gates=_StructureGates(structure)
        self.gates=structure._consistent_shadow_gates
        # These were already resident canonical-size GPU fields. Back them by
        # Blender images so the viewport material can evaluate main lighting
        # per fragment without compressing its shape into the preview atlas.
        # RGB remains signed object-space XYZ; A remains triangle index + 1.
        self.composed_source_image=_fragment_image(image.name+'_FragmentSource',
            self.source_width,self.source_height,'SIGNED_OBJECT_NORMAL_TRIANGLE_ID')
        self.composed_curve_image=_fragment_image(image.name+'_FragmentCurve',
            self.source_width,self.source_height,'SIGNED_OBJECT_NORMAL_TRIANGLE_ID')
        self.composed_source_texture=self.gpu_module.texture.from_image(self.composed_source_image)
        self.composed_curve_texture=self.gpu_module.texture.from_image(self.composed_curve_image)
        self.fragment_gate_image=_fragment_image(image.name+'_FragmentGates',
            self.width,self.height,'SIGNED_PATCH_BRIDGE_COVERAGE')
        self.fragment_gate_texture=self.gpu_module.texture.from_image(self.fragment_gate_image)
        self.fragment_gate_limit=math.hypot(*self.reference_size)
        self.fragment_gate_image['nnt_fragment_gate_limit']=self.fragment_gate_limit
        self.image['nnt_fragment_source']=self.composed_source_image.name
        self.image['nnt_fragment_curve']=self.composed_curve_image.name
        self.image['nnt_fragment_gates']=self.fragment_gate_image.name
        compose_samplers=('canonical_texture','source_texture','curve_texture','inverse_texture','groom_texture',
            'surface_geometry','surface_triangles','surface_reference_owners',
            'surface_corner_groups','surface_source_correction','surface_curve_correction','aux_normal_texture')
        surface_constants=(('IVEC2','surface_size'),('INT','surface_table_width'),('IVEC2','surface_reference_size'))
        self.precompose_shader=_shader(self.gpu_module,'consistent_precompose',_PRECOMPOSE,compose_samplers,'RGBA32F',
            surface_constants+(('INT','surface_group_table_width'),('INT','surface_correction_width'),
                ('INT','geometry_source'),('FLOAT','detail_depth_factor'),('INT','absolute_canvas'),('FLOAT','influence'),('FLOAT','aux_normal_factor')),
            extra_images=((1,'RGBA32F','FLOAT_2D','curve_image'),))
        samplers=('object_source_texture','object_curve_texture','patch_gate_texture','bridge_gate_texture','owner_texture',
            'surface_geometry','surface_triangles','surface_reference_owners')
        self.evaluate_shader=_shader(self.gpu_module,'consistent_evaluate_fragment_sdf131',atlas_material.evaluation_source(_EVALUATE),samplers+atlas_material.SAMPLERS,'RGBA32F',
            (('IVEC2','reference_size'),('IVEC2','source_size'),('VEC3','light'),('FLOAT','threshold'),('INT','direct_normals'))+surface_constants+atlas_material.CONSTANTS,
            extra_images=((1,'R32F','FLOAT_2D','sculpt_residual_image'),
                          (2,self.field_texture.format,'FLOAT_2D','presentation_field_image'),
                          (3,self.fragment_gate_texture.format,'FLOAT_2D','fragment_gate_image')))
        self.publish_shaders={fmt:_shader(self.gpu_module,'consistent_publish_v87',_PUBLISH,
            ('evaluation_texture','presentation_texture'),fmt,(('INT','output_kind'),('FLOAT','edge_softness'),('FLOAT','threshold')))
            for fmt in {self.field_texture.format,self.display_texture.format,'R32F','RGBA32F'}}

    def __getattr__(self,name):
        if name in {'source_tangent_texture','curve_tangent_texture','inverse_reference','groom_input',
                    'tangent_texture','bitangent_texture','normal_texture'}:
            return getattr(self.structure,name)
        raise AttributeError(name)

    def _ensure_open(self):
        if self.closed:raise sdf.GPUToonSDFError('Consistent shadow presentation is closed')

    def render_latest(self):
        self._ensure_open()
        direct=bool(self.target.get('nose_normal_shadow_atlas_active',False))
        if not direct:self.gates.update()
        structure=self.structure
        self.source_correction.update(self.raw_texture,structure.source_tangent_texture)
        self.curve_correction.update(self.raw_texture,structure.curve_tangent_texture)
        # One canonical-size pass provides both source and authored-curve fields.
        # The display pass only samples complete object normals, independent of
        # preview resolution; structural patch/bridge topology remains unchanged.
        shader=self.precompose_shader;shader.bind()
        auxiliary.bind(shader,self.host,self.context,self.target,self.cache,self.source_width,self.source_height,self.gpu_module)
        self.canonical_surface.bind(shader)
        self.source_correction.bind(shader,'surface_source_correction')
        self.curve_correction.bind(shader,'surface_curve_correction')
        for name,texture in (('canonical_texture',self.normal_session.canonical_texture),
                ('source_texture',structure.source_tangent_texture),('curve_texture',structure.curve_tangent_texture),
                ('inverse_texture',structure.inverse_reference),('groom_texture',structure.groom_input)):
            shader.uniform_sampler(name,texture)
        shader.uniform_int('image_size',(self.source_width,self.source_height))
        shader.uniform_int('geometry_source',int(self.geometry_source))
        shader.uniform_int('absolute_canvas',int(self.absolute_canvas))
        shader.uniform_float('detail_depth_factor',self.detail_depth_factor)
        shader.uniform_float('influence',self.influence)
        shader.image('target_image',self.composed_source_texture)
        shader.image('curve_image',self.composed_curve_texture)
        _dispatch(self.gpu_module,shader,self.source_width,self.source_height);self.dispatch_count+=1
        shader=self.evaluate_shader;shader.bind()
        self.surface.bind(shader)
        textures=(self.composed_source_texture,self.composed_curve_texture,*self.gates.fields,self.gates.owner_texture)
        names=('object_source_texture','object_curve_texture','patch_gate_texture','bridge_gate_texture','owner_texture')
        for name,texture in zip(names,textures):shader.uniform_sampler(name,texture)
        shader.uniform_int('image_size',(self.width,self.height))
        shader.uniform_int('reference_size',self.reference_size)
        shader.uniform_int('source_size',(self.source_width,self.source_height))
        shader.uniform_float('light',tuple(float(x) for x in self.light))
        shader.uniform_float('threshold',float(self.threshold))
        shader.uniform_int('direct_normals',int(direct))
        atlas_material.bind_evaluation(self,shader)
        shader.image('target_image',self.evaluation_texture)
        shader.image('sculpt_residual_image',self.sculpt_residual_texture)
        shader.image('presentation_field_image',self.field_texture)
        shader.image('fragment_gate_image',self.fragment_gate_texture)
        _dispatch(self.gpu_module,shader,self.width,self.height);self.dispatch_count+=1
        # The evaluate pass already writes packed presentation and raw distance
        # together; publishing it again would overwrite the independent metric.
        for kind,texture in enumerate((self.display_texture,self.mask_texture,self.classification_texture),1):
            shader=self.publish_shaders[texture.format];shader.bind()
            shader.uniform_int('image_size',(self.width,self.height));shader.uniform_int('output_kind',kind)
            shader.uniform_float('edge_softness',max(0.0,float(self.edge_softness)))
            shader.uniform_float('threshold',float(self.threshold))
            shader.uniform_sampler('evaluation_texture',self.evaluation_texture)
            shader.uniform_sampler('presentation_texture',self.field_texture)
            shader.image('target_image',texture)
            _dispatch(self.gpu_module,shader,self.width,self.height);self.dispatch_count+=1
        now=time.monotonic()
        refresh_mips=(not self._interactive_mip or
                      now-self._last_mip_update_time>=self._interactive_mip_interval)
        if refresh_mips:
            gpu_mips.update(self,'_field_mips',self.field_texture)
            gpu_mips.update(self,'_display_mips',self.display_texture)
            gpu_mips.update(self,'_composed_source_mips',self.composed_source_texture)
            gpu_mips.update(self,'_composed_curve_mips',self.composed_curve_texture)
            gpu_mips.update(self,'_fragment_gate_mips',self.fragment_gate_texture)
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
        gpu_mips.close(self,'_composed_source_mips')
        gpu_mips.close(self,'_composed_curve_mips')
        gpu_mips.close(self,'_fragment_gate_mips')
        self.field_texture=self.display_texture=self.evaluation_texture=None
        self.mask_texture=self.classification_texture=None
        self.sculpt_residual_texture=None
        self.evaluate_shader=None;self.precompose_shader=None;self.publish_shaders={};self.closed=True
        self.composed_source_texture=self.composed_curve_texture=None
        self.fragment_gate_texture=None
        self._atlas_material_gpu_textures={}
        # Only this session owns these transient images. Release all texture
        # handles first, then clear any material node users as Blender removes
        # them; retained nodes must not keep retired resolution levels alive.
        retired_names={}
        for name in ('composed_source_image','composed_curve_image','fragment_gate_image','fragment_owner_image'):
            owned=getattr(self,name,None)
            if owned is not None:
                try:
                    retired_names[name]=owned.name
                    bpy.data.images.remove(owned,do_unlink=True)
                except ReferenceError:
                    pass  # A file load may already have released its datablock.
            setattr(self,name,None)
        for key,name in (('nnt_fragment_source','composed_source_image'),
                         ('nnt_fragment_curve','composed_curve_image'),
                         ('nnt_fragment_gates','fragment_gate_image')):
            try:
                if key in self.image and self.image[key]==retired_names.get(name):del self.image[key]
            except ReferenceError:
                pass
        # Shared structure/gate resources outlive individual resolution levels.
        self.gates=None;self.structure=None;self.normal_session=None;self.canonical_surface=None
        if self.source_correction is not None:self.source_correction.close()
        if self.curve_correction is not None:self.curve_correction.close()
        self.source_correction=self.curve_correction=None
        self.surface=None;self.raw_texture=None
        if self.field_image is not None and self.field_image.users==0:
            bpy.data.images.remove(self.field_image)
        self.field_image=None


from abc import ABCMeta
from . import nose_toon_normal_baker_authored_shadow as authored


class PresentationSession(metaclass=ABCMeta):
    """Common session type for unchanged authored and exact mesh presentation."""
    def __new__(cls,h,context,op,structure,cache,image):
        target=context.scene.nose_toon_normal_settings.target_mesh
        if not h._universal.is_universal(target) and not target.get('nose_normal_shadow_atlas_active',False):
            return authored.PresentationSession(h,context,op,structure,cache,image)
        return SurfacePresentationSession(h,context,op,structure,cache,image)


PresentationSession.register(SurfacePresentationSession)
PresentationSession.register(authored.PresentationSession)
