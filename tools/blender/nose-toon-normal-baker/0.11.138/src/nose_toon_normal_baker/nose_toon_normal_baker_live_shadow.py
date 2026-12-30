"""Resident compute-shader toon shadows for the single-view editor.

Only scene topology/profile and independent groom attributes are uploaded from
CPU. Normal painting consumes the canonical GPU texture, classifies shadow-side
patches, runs graph union and exact Euclidean distance transform without readback.
"""
from __future__ import annotations
import math
import time
import types
import sys
import bpy
import numpy as np
from . import nose_toon_normal_baker_gpu_sdf as sdf
from . import nose_toon_normal_baker_live_compose as compose
from . import nose_toon_normal_baker_live_eye as live_eye
SHADERS = {}
TILE_GROUP_SIZE=sdf.TILE_GROUP_SIZE
GPUToonSDFError=sdf.GPUToonSDFError
UNION_MASK_SOURCE = r'''
void main(){ivec2 p=ivec2(gl_GlobalInvocationID.xy);if(any(greaterThanEqual(p,image_size)))return;
 vec4 c=texelFetch(classification_texture,p,0);
 imageStore(mask_image,p,vec4((c.r>0.5 || c.g>0.5)?1.0:0.0));}
'''

EXTRA = r'''vec3 inverse_rnm(vec3 base_value, vec3 composed) {
    vec3 t = safe_normalize(base_value) + vec3(0,0,1);
    return safe_normalize((t * dot(t,composed)/max(t.z,1e-8)-composed)*vec3(-1,-1,1));
}
vec3 groom_rotate(vec3 n, ivec2 p) {
    vec4 g=texelFetch(groom_texture,p,0);
    if(length(g.xy)<1e-8 || g.w<1e-7 || influence<=0.0) return n;
    vec2 d=normalize(g.xy); vec3 axis=vec3(-d.y,d.x,0);
    float a=clamp(g.w,0.0,1.0)*influence*1.0471975511965976;
    return safe_normalize(n*cos(a)+cross(axis,n)*sin(a)+axis*dot(axis,n)*(1.0-cos(a)));
}
'''

def classifier(gpu, write_mask=True):
    key=(id(gpu),'live_classify',bool(write_mask))
    if key in SHADERS:return SHADERS[key]
    source=sdf._CLASSIFY_SOURCE
    source=source.replace('void main()',EXTRA+'\nvoid main()',1)
    source=source.replace('vec3 source_tangent = rnm_blend(',
        'if(absolute_canvas!=0) detail=inverse_rnm(texelFetch(inverse_reference,coordinate,0).rgb,detail);\n    vec3 source_tangent = rnm_blend(')
    source=source.replace('float source_dot =',
        'source_tangent=groom_rotate(source_tangent,coordinate);\n    convex_tangent=groom_rotate(convex_tangent,coordinate);\n    float source_dot =')
    source=source.replace('bool patch_lit = active_region && convex_newly_lit;',
        'bool patch_lit = selected_side >= -1 && (masks.r>0.5 || masks.g>0.5) && convex_newly_lit;')
    source=source.replace('covered ? 1.0 : 0.0','convex_dot')
    if write_mask:
        source=source.replace('if (output_mode != 0) {',
            'if (output_mode != 0) {\n        imageStore(mask_output, coordinate, vec4(main_lit || patch_lit ? 1.0 : 0.0));', 1)
    names=('canonical_texture','source_tangent_texture','curve_tangent_texture','tangent_texture',
           'bitangent_texture','normal_texture','static_mask_texture','dynamic_growth_texture',
           'inverse_reference','groom_texture')
    shader=sdf._create_shader(gpu,local_group_size=(16,16,1),
       samplers=tuple((i,'FLOAT_2D',n) for i,n in enumerate(names)),
       images=((0,'RGBA32F','FLOAT_2D','mask_image'),)+(((1,'R32F','FLOAT_2D','mask_output'),) if write_mask else ()),
       constants=(('IVEC2','image_size'),('IVEC2','source_size'),('VEC3','light'),('FLOAT','threshold'),
                  ('FLOAT','detail_depth_factor'),('INT','selected_side'),('INT','output_mode'),
                  ('INT','use_dynamic_growth'),('IVEC2','structure_size'),('INT','absolute_canvas'),('FLOAT','influence')),
       source=source)
    SHADERS[key]=shader;return shader

SIDE_SOURCE=r'''
void main(){
 float lc=0.0,rc=0.0,ll=0.0,rl=0.0;
 for(int y=0;y<image_size.y;++y)for(int x=0;x<image_size.x;++x){
   ivec2 p=ivec2(x,y);vec4 m=texelFetch(selection_texture,p,0);
   float lit=texelFetch(classification_texture,p,0).r;
   lc+=m.b;rc+=m.a;ll+=m.b*lit;rl+=m.a*lit;
 }
 float evidence=ll/max(lc,1.0)-rl/max(rc,1.0);
 int side=-1;
 if(lc>0.0 && rc>0.0 && abs(evidence)>0.02 && abs(primary_side)>0.5)
   side=((evidence>0.0?1.0:-1.0)==primary_side)?0:1;
 imageStore(side_image,ivec2(0),vec4(float(side),evidence,0,0));
}
'''
INIT_SOURCE=r'''
void main(){
 ivec2 p=ivec2(gl_GlobalInvocationID.xy);if(any(greaterThanEqual(p,image_size)))return;
 int side=int(texelFetch(side_texture,ivec2(0),0).r);
 vec4 m=texelFetch(selection_texture,p,0);vec4 c=texelFetch(classification_texture,p,0);
 bool enabled=c.g>0.5 && ((side==0 && m.r>0.5)||(side==1 && m.g>0.5));
 imageStore(label_image,p,uvec4(enabled?uint(p.y*image_size.x+p.x+1):0u));
 imageStore(score_image,p,vec4(0));
}
'''
SCORE_SOURCE=r'''
ivec2 pos(uint label){uint i=label-1u;return ivec2(int(i%uint(image_size.x)),int(i/uint(image_size.x)));}
void main(){
 int side=int(texelFetch(side_texture,ivec2(0),0).r);
 for(int y=0;y<image_size.y;++y)for(int x=0;x<image_size.x;++x){
  ivec2 p=ivec2(x,y);uint label=texelFetch(label_texture,p,0).r;if(label==0u)continue;
  vec4 c=texelFetch(classification_texture,p,0);vec2 ridge=texelFetch(ridge_texture,p,0).rg;
  float r=clamp(side==0?ridge.r:ridge.g,0.0,1.0);
  vec4 score=imageLoad(score_image,pos(label));score.xyz+=vec3(max(c.a-c.b,0.0)*(0.1+0.9*r),r,1.0);
  imageStore(score_image,pos(label),score);
 }
 vec3 best=vec3(-1);uint chosen=0u;
 for(int y=0;y<image_size.y;++y)for(int x=0;x<image_size.x;++x){
  ivec2 p=ivec2(x,y);vec3 v=imageLoad(score_image,p).xyz;
  if(v.z>0.0 && (v.x>best.x || (v.x==best.x && (v.y>best.y || (v.y==best.y && v.z>best.z))))){
    best=v;chosen=uint(y*image_size.x+x+1);
  }
 }
 imageStore(chosen_image,ivec2(0),uvec4(chosen));
}
'''
OUTPUT_SOURCE=r'''
void main(){ivec2 p=ivec2(gl_GlobalInvocationID.xy);if(any(greaterThanEqual(p,image_size)))return;
 uint label=texelFetch(label_texture,p,0).r;uint chosen=texelFetch(chosen_texture,ivec2(0),0).r;
 bool enabled=label!=0u && (all_components!=0 || label==chosen);imageStore(component_image,p,vec4(enabled?1.0:0.0));
 vec4 c=texelFetch(classification_texture,p,0);c.g=enabled?1.0:0.0;imageStore(filtered_image,p,c);
}
'''

# High-resolution viewport publishing does not need the expensive label
# propagation/score pass.  The classifier already carries the main and patch
# channels; union those channels directly while retaining both channels for
# the compose and signed-field stages.
ALL_OUTPUT_SOURCE=r'''
void main(){ivec2 p=ivec2(gl_GlobalInvocationID.xy);if(any(greaterThanEqual(p,image_size)))return;
 vec4 c=texelFetch(classification_texture,p,0);
 bool enabled=c.r>0.5 || c.g>0.5;
 imageStore(component_image,p,vec4(enabled?1.0:0.0));
 c.g=enabled?1.0:0.0;
 imageStore(filtered_image,p,c);
}
'''

def _selection_masks(prepared,width,height,center):
    covered=np.asarray(prepared['covered'],dtype=bool)
    primary=np.asarray(prepared['primary_region_mask'],dtype=bool)
    mirrored=np.asarray(prepared['mirrored_region_mask'],dtype=bool)
    x=np.arange(width*height)%width+.5; margin=max(1.,width*.05)
    left=covered&(x<center-margin);right=covered&(x>center+margin)
    geometry_side = None
    if prepared.get('face_side_coordinates') is not None:
        from . import nose_toon_normal_baker_face_side as face_side
        left,right,geometry_side=face_side.masks(prepared['face_side_coordinates'],covered,primary)
    free=~(primary|mirrored)
    if np.count_nonzero(left&free)>=np.count_nonzero(left)*.5:left&=free
    if np.count_nonzero(right&free)>=np.count_nonzero(right)*.5:right&=free
    ids=primary&covered
    side=0. if not np.any(ids) else float(np.sign(np.mean(x[ids])-center))
    if geometry_side is not None:side=geometry_side
    return np.stack((primary,mirrored,left,right),axis=1).astype(np.float32),side

class DynamicPatch(sdf.PatchComponentSession):
    def __init__(self,gpu,width,height,prepared,center):
        super().__init__(gpu,width,height,np.zeros(width*height), (0,0,width,height),max(width,height))
        masks,self.primary_side=_selection_masks(prepared,width,height,center)
        self.selection_texture=compose._texture(gpu,width,height,masks)
        ridge=np.zeros((width*height,4),dtype=np.float32)
        ridge[:,0]=prepared['primary_ridge_influence'];ridge[:,1]=prepared['mirrored_ridge_influence']
        self.ridge_texture=compose._texture(gpu,width,height,ridge)
        self.side_texture=sdf._texture(gpu,1,1,'R32F')
        self.score_texture=sdf._texture(gpu,width,height,'RGBA32F')
        self.chosen_texture=sdf._texture(gpu,1,1,'R32UI')
        self.extra={}
        specs={
         'side':((1,1,1),('selection_texture','classification_texture'),((0,'R32F','FLOAT_2D','side_image'),),(('FLOAT','primary_side'),),SIDE_SOURCE),
         'init':((16,16,1),('selection_texture','classification_texture','side_texture'),((0,'R32UI','UINT_2D','label_image'),(1,'RGBA32F','FLOAT_2D','score_image')),(),INIT_SOURCE),
         'score':((1,1,1),('classification_texture','side_texture','ridge_texture','label_texture'),((0,'RGBA32F','FLOAT_2D','score_image',{'READ','WRITE'}),(1,'R32UI','UINT_2D','chosen_image')),(),SCORE_SOURCE),
         'output':((16,16,1),('classification_texture','label_texture','chosen_texture'),((0,'R32F','FLOAT_2D','component_image'),(1,'RGBA32F','FLOAT_2D','filtered_image')),(),OUTPUT_SOURCE),
         'all_output':((16,16,1),('classification_texture',),((0,'R32F','FLOAT_2D','component_image'),(1,'RGBA32F','FLOAT_2D','filtered_image')),(),ALL_OUTPUT_SOURCE)}
        for name,(group,samplers,images,constants,source) in specs.items():
            key=(id(gpu),'patch27',name)
            if key not in SHADERS:
                SHADERS[key]=sdf._create_shader(gpu,local_group_size=group,
                   samplers=tuple((i,'UINT_2D' if n in ('label_texture','chosen_texture') else 'FLOAT_2D',n) for i,n in enumerate(samplers)),
                   images=images,constants=(('IVEC2','image_size'),)+constants+((('INT','all_components'),) if name=='output' else ()),source=source)
            self.extra[name]=SHADERS[key]
    def filter(self,classification_texture,*,write_filtered=False,all_components=False):
        size=(self.width,self.height)
        if all_components:
            shader=self.extra['all_output'];shader.bind();shader.uniform_int('image_size',size)
            shader.uniform_sampler('classification_texture',classification_texture)
            shader.image('component_image',self.component_texture);shader.image('filtered_image',self.filtered_texture)
            self._dispatch_roi(shader)
            return self.filtered_texture if write_filtered else self.component_texture
        shader=self.extra['side'];shader.bind();shader.uniform_int('image_size',size)
        shader.uniform_float('primary_side',self.primary_side)
        shader.uniform_sampler('selection_texture',self.selection_texture);shader.uniform_sampler('classification_texture',classification_texture)
        shader.image('side_image',self.side_texture);self.gpu_module.compute.dispatch(shader,1,1,1)
        shader=self.extra['init'];shader.bind();shader.uniform_int('image_size',size)
        for name,tex in [('selection_texture',self.selection_texture),('classification_texture',classification_texture),('side_texture',self.side_texture)]:shader.uniform_sampler(name,tex)
        shader.image('label_image',self.label_texture);shader.image('score_image',self.score_texture);self._dispatch_roi(shader)
        for _ in range(self.rounds):
            for name in ('hook','compress'):
                shader=self.shaders[name];shader.bind();shader.image('label_image',self.label_texture)
                shader.uniform_int('roi_min',(0,0));shader.uniform_int('roi_size',size);shader.uniform_int('image_size',size);self._dispatch_roi(shader)
        shader=self.extra['score'];shader.bind();shader.uniform_int('image_size',size)
        for name,tex in [('classification_texture',classification_texture),('side_texture',self.side_texture),('ridge_texture',self.ridge_texture),('label_texture',self.label_texture)]:shader.uniform_sampler(name,tex)
        shader.image('score_image',self.score_texture);shader.image('chosen_image',self.chosen_texture);self.gpu_module.compute.dispatch(shader,1,1,1)
        shader=self.extra['output'];shader.bind();shader.uniform_int('image_size',size)
        shader.uniform_int('all_components',int(bool(all_components)))
        for name,tex in [('classification_texture',classification_texture),('label_texture',self.label_texture),('chosen_texture',self.chosen_texture)]:shader.uniform_sampler(name,tex)
        shader.image('component_image',self.component_texture);shader.image('filtered_image',self.filtered_texture);self._dispatch_roi(shader)
        return self.filtered_texture if write_filtered else self.component_texture
    def close(self):
        super().close()
        self.selection_texture=self.ridge_texture=self.side_texture=self.score_texture=self.chosen_texture=None
        self.extra={}

class LiveShadowSession(sdf.DirectNormalSDFSession):
    def bind_fragment_field(self,shader):
        shader.uniform_sampler('classification_texture',self.classification_texture)
        shader.uniform_sampler('coverage_texture',self.tangent_texture)
        shader.uniform_float('threshold',self.threshold)

    def _ensure_fragment_field(self):
        if getattr(self, 'field_texture', None) is not None:return
        name=self.image.name+'_FragmentField'
        image=bpy.data.images.get(name)
        if image is not None and tuple(image.size)!=(self.width,self.height):
            bpy.data.images.remove(image);image=None
        if image is None:
            image=bpy.data.images.new(name,width=self.width,height=self.height,alpha=True,float_buffer=True)
        image.colorspace_settings.name='Non-Color'
        image.use_half_precision=False
        self.field_image=image
        self.field_texture=self.gpu_module.texture.from_image(image)
        key=(id(self.gpu_module),'fragment_field',self.display_texture.format,self.field_texture.format)
        if key not in SHADERS:
            source=sdf._PREVIEW_SOURCE.replace(
                'imageStore(preview_image, coordinate, vec4(value, value, value, 1.0));',
                '''imageStore(preview_image, coordinate, vec4(value, value, value, 1.0));
    // Recover subtexel position from the continuous pre-threshold lighting.
    // Only the original main-light boundary is eligible. Authored structural
    // growth and the selected nose patch retain their exact GFN distance field.
    bool pure_main=abs(field)<4.0;
    for(int dy=-1;dy<=1 && pure_main;++dy)for(int dx=-1;dx<=1;++dx){
        ivec2 q=clamp(coordinate+ivec2(dx,dy),ivec2(0),image_size-ivec2(1));
        vec4 c=texelFetch(classification_texture,q,0);
        bool final_lit=texelFetch(mask_texture,q,0).r>0.5;
        pure_main=pure_main && texelFetch(coverage_texture,q,0).a>0.5 && (final_lit==(c.r>0.5));
    }
    if(pure_main){
        ivec2 lo=max(coordinate-ivec2(1),ivec2(0));
        ivec2 hi=min(coordinate+ivec2(1),image_size-ivec2(1));
        vec2 gradient=vec2(
            texelFetch(classification_texture,ivec2(hi.x,coordinate.y),0).b-texelFetch(classification_texture,ivec2(lo.x,coordinate.y),0).b,
            texelFetch(classification_texture,ivec2(coordinate.x,hi.y),0).b-texelFetch(classification_texture,ivec2(coordinate.x,lo.y),0).b)*0.5;
        float norm=length(gradient);
        if(norm>1.0e-6){
            float refined=clamp((threshold-texelFetch(classification_texture,coordinate,0).b)/norm,-8.0,8.0);
            refined=enabled?min(refined,-1.0e-6):max(refined,1.0e-6);
            field=mix(refined,field,smoothstep(2.0,4.0,abs(field)));
        }
    }
    // Use the continuous normal/light dot product inside a narrow transition
    // band.  The SDF remains the dominant value away from the edge, while the
    // analytic sample removes visible square steps at 1024px and above.
    float analytic=threshold-texelFetch(classification_texture,coordinate,0).b;
    bool analytic_agrees=((analytic<=0.0)==enabled);
    if(analytic_agrees && abs(analytic)<0.12){
        float span=max(4.0,float(image_size.x)*0.004);
        float analytic_field=clamp(analytic*(span/0.12),-span,span);
        field=mix(field,analytic_field,0.72);
    }
    imageStore(field_image, coordinate, vec4(field, field, field, 1.0));''')
            SHADERS[key]=sdf._create_shader(self.gpu_module,local_group_size=(16,16,1),
                samplers=((0,'FLOAT_2D','mask_texture'),(1,'FLOAT_2D','inside_distance_texture'),(2,'FLOAT_2D','outside_distance_texture'),(3,'FLOAT_2D','classification_texture'),(4,'FLOAT_2D','coverage_texture')),
                images=((0,self.display_texture.format,'FLOAT_2D','preview_image'),(1,self.field_texture.format,'FLOAT_2D','field_image')),
                constants=(('IVEC2','image_size'),('FLOAT','edge_softness'),('FLOAT','threshold')),source=source)
        self.field_shader=SHADERS[key]
        # Metadata connects the material without a GPU-to-CPU transfer.
        self.image['nnt_fragment_field']=image.name

    def render_latest(self):
        self._ensure_open()
        self._ensure_fragment_field()
        if (
            self.normal_session is None
            or getattr(self.normal_session, "canonical_texture", None) is None
        ):
            raise GPUToonSDFError("Canonical normal texture is no longer available")
        self.canonical_texture = self.normal_session.canonical_texture
        try:
            # At the selected high-resolution preview the classifier publishes
            # both main and patch channels directly (``_publish_all_components``
            # / output_mode=1).  That path returns before reading
            # ``dynamic_growth_texture`` and therefore does not consume the
            # topology graph result.  Running the graph anyway used to launch
            # up to 512 frontier dispatches on every held-stroke shadow update,
            # which caused the periodic pointer hitch seen on dense meshes.
            # Keep the graph resident for low-resolution structural/sculpt
            # previews where its connected growth is still part of the mask.
            publish_all = bool(getattr(self, "_publish_all_components", False))
            use_graph_growth = self.graph_session is not None and not publish_all
            dynamic_growth = self.mask_texture
            if use_graph_growth:
                dynamic_growth = self.graph_session.render_latest()
            self.bind_extra(self)
            shader = self.classify_shader
            shader.bind()
            shader.uniform_sampler("canonical_texture", self.canonical_texture)
            shader.uniform_sampler(
                "source_tangent_texture",
                self.source_tangent_texture,
            )
            shader.uniform_sampler(
                "curve_tangent_texture",
                self.curve_tangent_texture,
            )
            shader.uniform_sampler("tangent_texture", self.tangent_texture)
            shader.uniform_sampler("bitangent_texture", self.bitangent_texture)
            shader.uniform_sampler("normal_texture", self.normal_texture)
            shader.uniform_sampler("static_mask_texture", self.static_mask_texture)
            shader.uniform_sampler("dynamic_growth_texture", dynamic_growth)
            use_component = self.component_session is not None and not publish_all
            # Classify into the intermediate RGBA texture whenever the high
            # resolution union path is active; it is reduced to the scalar
            # mask by one lightweight compute dispatch below.
            shader.image("mask_image", self.classification_texture if publish_all or self.component_session is not None else self.mask_texture)
            shader.image("mask_output", self.mask_texture)
            shader.uniform_int("image_size", (self.width, self.height))
            shader.uniform_int(
                "source_size",
                (self.source_width, self.source_height),
            )
            shader.uniform_float("light", tuple(float(value) for value in self.light))
            shader.uniform_float("threshold", self.threshold)
            shader.uniform_float(
                "detail_depth_factor",
                self.detail_depth_factor,
            )
            shader.uniform_int("selected_side", self.selected_side)
            # At a high preview resolution each UV island is represented by a
            # separate 2-D component.  Running PatchComponentSession here
            # selects only the largest island, which makes a broad toon region
            # appear as scattered islands (most visible around eyes/mouth).
            # Keep component selection for the sculpt data path, but publish
            # the complete classification for the viewport at 512+ pixels.
            # Keep the main/patch classification, then union all UV components
            # with one lightweight mask dispatch.  Low-resolution sculpting
            # retains the original largest-component path.
            shader.uniform_int("output_mode", 1 if publish_all else int(use_component))
            shader.uniform_int("use_dynamic_growth", int(use_graph_growth))
            shader.uniform_int(
                "structure_size",
                (
                    self.graph_session.width,
                    self.graph_session.height,
                )
                if self.graph_session is not None
                else (self.width, self.height),
            )
            self.gpu_module.compute.dispatch(
                shader,
                max(1, math.ceil(self.width / TILE_GROUP_SIZE)),
                max(1, math.ceil(self.height / TILE_GROUP_SIZE)),
                1,
            )
            self.dispatch_count += 1
            if use_component:
                component_texture = self.component_session.filter(
                    self.classification_texture,
                    all_components=publish_all,
                )
                compose = self.compose_shader
                compose.bind()
                compose.uniform_sampler(
                    "classification_texture", self.classification_texture
                )
                compose.uniform_sampler("component_texture", component_texture)
                compose.uniform_sampler("dynamic_growth_texture", dynamic_growth)
                compose.uniform_sampler(
                    "static_mask_texture", self.static_mask_texture
                )
                compose.image("mask_image", self.mask_texture)
                compose.uniform_int("image_size", (self.width, self.height))
                compose.uniform_int(
                    "structure_size",
                    (
                        self.graph_session.width,
                        self.graph_session.height,
                    )
                    if self.graph_session is not None
                    else (self.width, self.height),
                )
                compose.uniform_int(
                    "use_dynamic_growth", int(self.graph_session is not None)
                )
                self.gpu_module.compute.dispatch(
                    compose,
                    max(1, math.ceil(self.width / TILE_GROUP_SIZE)),
                    max(1, math.ceil(self.height / TILE_GROUP_SIZE)),
                    1,
                )
                self.dispatch_count += 1
        except Exception as exc:
            raise GPUToonSDFError(
                f"GPU direct normal classification failed: {exc}"
            ) from exc
        return sdf.ExactMaskSDFSession.render_latest(self)

    def close(self):
        if getattr(self,'closed',False):return
        graph=getattr(self,'graph_session',None)
        if graph is not None:
            graph.inverse_reference=None;graph.groom_input=None
            # The live classify closure captures its owner; release that cycle.
            graph._classify=None
        self.inverse_reference=None;self.groom_input=None;self.bind_extra=None
        try: live_eye.close(self, preserve=False)
        except Exception: pass
        self.field_texture=None;self.field_shader=None
        super().close()


def graph_data(h, settings, cache, result, light):
    reference = cache.get("last_structural_reference")
    if reference is None:
        structure_cache = cache
        structure_result = result
        width = int(cache.get("width", 0))
        height = int(cache.get("height", 0))
    else:
        structure_result, width, height = reference
        structure_cache = cache.get("interactive_cache") or {}
        width = int(width)
        height = int(height)
    anatomy_cache = structure_cache.get("anatomy_cache") or {}
    curve_data = structure_cache.get("curve_convex_data") or {}
    prepared = structure_cache.get("prepared") or {}
    graph = anatomy_cache.get("graph")
    arrays = anatomy_cache.get("structural_path_arrays")
    surface_data = structure_cache.get("surface_data")
    source_tangent = anatomy_cache.get("corrected_tangent_normals")
    curve_tangent = curve_data.get("tangent_normals")
    count = width * height
    if (
        np is None
        or graph is None
        or arrays is None
        or surface_data is None
        or source_tangent is None
        or curve_tangent is None
        or len(graph.positions) != count
    ):
        return None

    adjacency = tuple(tuple(int(value) for value in row) for row in graph.adjacency)
    max_degree = max((len(row) for row in adjacency), default=0)
    if max_degree <= 0:
        return None
    adjacency_values = np.full((count, max_degree), -1, dtype=np.int32)
    edge_values = np.zeros((count, max_degree), dtype=np.float32)
    edge_lengths = h._sdf._graph_edge_lengths(graph)
    positive_edges = []
    for index, neighbors in enumerate(adjacency):
        if not neighbors:
            continue
        adjacency_values[index, :len(neighbors)] = neighbors
        lengths = np.asarray(edge_lengths[index], dtype=np.float32)
        edge_values[index, :len(neighbors)] = lengths
        positive_edges.extend(float(value) for value in lengths if value > 1.0e-8)

    light_array = np.asarray(light, dtype=np.float32).reshape(3)
    light_length = float(np.linalg.norm(light_array))
    if light_length > 1.0e-8:
        light_array /= light_length
    ndotl = arrays["source"] @ light_array
    guide_scale = np.asarray(arrays["guide_scale"], dtype=np.float32)
    union_guide_scale = np.asarray(
        arrays["union_guide_scale"], dtype=np.float32
    )
    base = np.asarray(arrays["base"], dtype=np.float32)
    roi = np.asarray(arrays["roi"], dtype=np.bool_)
    finite = (
        roi
        & np.isfinite(base)
        & np.isfinite(guide_scale)
        & np.isfinite(union_guide_scale)
    )
    blocked = tuple(int(value) for value in getattr(graph, "blocked_vertices", ()))
    if blocked:
        finite[np.asarray(blocked, dtype=np.int64)] = False
    structural_costs = base + (
        np.abs(ndotl - float(settings.shadow_preview_threshold))
        * 1.5
        * guide_scale
    )
    node_costs = np.full(count, np.inf, dtype=np.float32)
    valid_cost = finite & (structural_costs > 0.0)
    node_costs[valid_cost] = union_guide_scale[valid_cost] * np.maximum(
        0.05, structural_costs[valid_cost]
    )
    graph_static = np.stack(
        (base, guide_scale, union_guide_scale, finite.astype(np.float32)),
        axis=1,
    ).astype(np.float32)

    main = np.asarray(structure_result.main_mask, dtype=np.bool_).reshape(-1)
    patch = np.asarray(
        structure_result.cleaned_patch_mask, dtype=np.bool_
    ).reshape(-1)
    selected_side = str(
        settings.id_data.get("nose_normal_sdf_selected_shadow_side", "NONE")
    ).upper()
    structure_region = (
        prepared["primary_region_mask"]
        if selected_side == "PRIMARY"
        else prepared["mirrored_region_mask"]
    )
    structure_component = h._normal_detail_gpu_sdf_component_data(
        patch,
        structure_region,
        width,
        height,
    )
    main_boundary = h._sdf._graph_boundary(main.tolist(), adjacency) or np.flatnonzero(main).tolist()
    patch_boundary = h._sdf._graph_boundary(patch.tolist(), adjacency) or np.flatnonzero(patch).tolist()
    # Topology exists even if this light currently has no selected patch.
    if not main_boundary: main_boundary = np.flatnonzero(finite).tolist()[:1]
    if not patch_boundary: patch_boundary = np.flatnonzero(finite).tolist()[-1:]
    if not main_boundary or not patch_boundary: return None
    transverse_axis = h._sdf._capture_transverse_axis(
        graph, main_boundary, patch_boundary
    )
    boundary_mid = h._sdf._median(
        graph.positions[index][transverse_axis]
        for index in tuple(main_boundary) + tuple(patch_boundary)
    )
    geometric_costs = [1.0 if enabled else math.inf for enabled in finite]
    geometric_step = h._sdf._typical_graph_step(graph, geometric_costs)
    band_width = max(geometric_step * 2.0, 1.0e-6)
    positions = np.asarray(
        graph.positions, dtype=np.float32
    )[:, transverse_axis]
    position_min = float(np.min(positions[finite]))
    position_max = float(np.max(positions[finite]))
    band_count = 65
    band_offset = band_count // 2
    finite_node_costs = node_costs[np.isfinite(node_costs)]
    typical_node_cost = max(
        1.0e-6,
        float(np.median(finite_node_costs)) if finite_node_costs.size else 1.0,
    )
    curve_span = float(anatomy_cache.get("curve_span_object", 1.0))
    attach_radius = max(0.0, float(settings.sdf_attach_radius)) * curve_span
    union_softness = max(0.0, float(settings.sdf_union_softness)) * curve_span
    corridor_slack = max(
        geometric_step * 8.0,
        union_softness * 4.0,
        attach_radius * 0.35,
    ) * typical_node_cost
    minimum_edge = min(positive_edges, default=max(geometric_step, 1.0e-6))
    distance_iterations = min(
        512,
        max(16, int(math.ceil(attach_radius / minimum_edge)) + 2),
    )
    return {
        "width": width,
        "height": height,
        "source_tangent": source_tangent,
        "curve_tangent": curve_tangent,
        "object_frames": surface_data[1],
        "covered": prepared["covered"],
        "primary_region": prepared["primary_region_mask"],
        "mirrored_region": prepared["mirrored_region_mask"],
        "max_degree": max_degree,
        "adjacency": adjacency_values.reshape(-1),
        "edge_lengths": edge_values.reshape(-1),
        "graph_static": graph_static.reshape(-1),
        "positions": positions.reshape(-1),
        "band_count": band_count,
        "band_offset": band_offset,
        "band_width": band_width,
        "position_min": position_min,
        "position_max": position_max,
        "distance_iterations": distance_iterations,
        "attach_radius": attach_radius,
        "attach_strength": float(settings.sdf_attach_strength),
        "corridor_slack": corridor_slack,
        "softness_reach": union_softness * 0.5,
        "initial_patch": structure_component["initial_patch"],
        "patch_roi": structure_component["patch_roi"],
        "patch_iterations": structure_component["patch_iterations"],
    }


def curve_graph_data(h, settings, cache, result, light):
    """Refresh only the graph fields consumed by an existing curve session.

    Curve edits retain mesh topology, adjacency, band geometry and component
    sessions. Avoid rebuilding those uploads when only ROI/cost scalars and
    reach parameters are about to be applied to the resident graph session.
    The graph owns immutable geometry for its lifetime (matching the SDF edge
    cache), while every call reevaluates ROI, costs, light and curve span.
    """
    reference = cache.get('last_structural_reference')
    if reference is None:
        structure = cache
        width, height = int(cache.get('width', 0)), int(cache.get('height', 0))
    else:
        _result, width, height = reference
        structure = cache.get('interactive_cache') or {}
        width, height = int(width), int(height)
    anatomy = structure.get('anatomy_cache') or {}
    graph = anatomy.get('graph')
    arrays = anatomy.get('structural_path_arrays')
    count = width * height
    if (np is None or graph is None or arrays is None
            or structure.get('surface_data') is None
            or anatomy.get('corrected_tangent_normals') is None
            or (structure.get('curve_convex_data') or {}).get('tangent_normals') is None
            or len(graph.positions) != count):
        return None
    cached = anatomy.get('_curve_graph_edges')
    if cached is None or cached['graph'] is not graph:
        if not any(len(row) for row in graph.adjacency):
            return None
        lengths = h._sdf._graph_edge_lengths(graph)
        edges = h._sdf._graph_edges(graph)
        left = np.fromiter((e[0] for e in edges), dtype=np.int32, count=len(edges))
        right = np.fromiter((e[1] for e in edges), dtype=np.int32, count=len(edges))
        distance = np.fromiter((e[2] for e in edges), dtype=np.float64, count=len(edges))
        # graph_data determines minimum_edge after converting each row to
        # float32 for its upload; retain that exact precision here.
        uploaded = np.fromiter((float(np.float32(v)) for row in lengths for v in row), dtype=np.float64)
        positive = uploaded[uploaded > 1.e-8]
        cached = dict(graph=graph, left=left, right=right, distance=distance,
                      minimum_edge=float(positive.min()) if positive.size else None)
        anatomy['_curve_graph_edges'] = cached

    light_array = np.asarray(light, dtype=np.float32).reshape(3)
    light_length = float(np.linalg.norm(light_array))
    if light_length > 1.e-8:
        light_array /= light_length
    ndotl = arrays['source'] @ light_array
    base = np.asarray(arrays['base'], dtype=np.float32)
    guide_scale = np.asarray(arrays['guide_scale'], dtype=np.float32)
    union_guide_scale = np.asarray(arrays['union_guide_scale'], dtype=np.float32)
    finite = (np.asarray(arrays['roi'], dtype=np.bool_) & np.isfinite(base)
              & np.isfinite(guide_scale) & np.isfinite(union_guide_scale))
    blocked = tuple(int(v) for v in getattr(graph, 'blocked_vertices', ()))
    if blocked:
        finite[np.asarray(blocked, dtype=np.int64)] = False
    if not np.any(finite):
        return None
    structural_costs = base + (np.abs(ndotl - float(settings.shadow_preview_threshold)) * 1.5 * guide_scale)
    node_costs = np.full(count, np.inf, dtype=np.float32)
    valid_cost = finite & (structural_costs > 0.)
    node_costs[valid_cost] = union_guide_scale[valid_cost] * np.maximum(.05, structural_costs[valid_cost])
    finite_costs = node_costs[np.isfinite(node_costs)]
    typical_node_cost = max(1.e-6, float(np.median(finite_costs)) if finite_costs.size else 1.)
    steps = cached['distance'][finite[cached['left']] & finite[cached['right']]]
    steps = steps[np.isfinite(steps) & (steps > 1.e-12)]
    geometric_step = float(np.median(steps)) if steps.size else 1.
    curve_span = float(anatomy.get('curve_span_object', 1.))
    attach_radius = max(0., float(settings.sdf_attach_radius)) * curve_span
    union_softness = max(0., float(settings.sdf_union_softness)) * curve_span
    corridor_slack = max(geometric_step * 8., union_softness * 4., attach_radius * .35) * typical_node_cost
    minimum_edge = cached['minimum_edge']
    if minimum_edge is None:
        minimum_edge = max(geometric_step, 1.e-6)
    return dict(graph_static=np.stack((base, guide_scale, union_guide_scale,
                                      finite.astype(np.float32)), axis=1).astype(np.float32).reshape(-1),
                distance_iterations=min(512, max(16, int(math.ceil(attach_radius / minimum_edge)) + 2)),
                attach_radius=attach_radius, attach_strength=float(settings.sdf_attach_strength),
                corridor_slack=corridor_slack, softness_reach=union_softness * .5)


def _extra_inputs(h,session,cache,obj,settings, *, write_mask=True):
    width,height=session.width,session.height
    source=h._legacy_source_tangent.get((obj.as_pointer(),width,height))
    if source is None:source=cache['anatomy_cache']['source_tangent_normals']
    session.inverse_reference=compose._texture(session.gpu_module,width,height,compose._normal_rgba(source,width,height))
    session.groom_input=compose._texture(session.gpu_module,width,height,compose.groom_field(h,obj,cache['surface_data'],width,height,settings))
    frames=cache['surface_data'][1]
    values=sdf._frame_texture_values(frames,width,height,covered_mask=cache['prepared']['covered'])
    missing=np.asarray([frame is None for frame in frames],dtype=bool)
    for name,value in zip(('tangent_texture','bitangent_texture','normal_texture'),values):
        rgba=np.asarray(value,dtype=np.float32).reshape(-1,4).copy();rgba[missing,:3]=0.
        setattr(session,name,compose._texture(session.gpu_module,width,height,rgba))
    session.classify_shader=classifier(session.gpu_module,write_mask=write_mask)

def _bind_extra(owner,session):
    shader=session.classify_shader;shader.bind();shader.uniform_sampler('inverse_reference',session.inverse_reference);shader.uniform_sampler('groom_texture',session.groom_input);shader.uniform_int('absolute_canvas',int(owner.absolute_canvas));shader.uniform_float('influence',owner.influence)

def build(h,context,op,cache=None,image=None):
    scene=context.scene;settings=scene.nose_toon_normal_settings;obj=settings.target_mesh;cache=cache if cache is not None else h._sdf_preview_cache[scene.name];result=cache['last_result'];prepared=cache['prepared'];width,height=int(cache['width']),int(cache['height']);light=h.shadow_preview_light(settings,obj)
    image=image if image is not None else bpy.data.images.get('Nose_Normal_UE_Toon_SDF_Preview')
    if image is None or tuple(image.size)!=(width,height):raise RuntimeError('Initialize full-resolution shadow cache first')
    # Resampled display levels deliberately skip the topology-sized graph
    # union. Their continuous GPU field still uses the selected resolution;
    # rebuilding the huge adjacency atlas would defeat fast switching and can
    # exceed driver texture limits at 1024/2048.
    other_target = obj.get('nose_normal_target_kind', 'FACE') == 'OTHER'
    graph=None if cache.get('_fast_resampled',False) or other_target else graph_data(h,settings,cache,result,light)
    if graph is None and not cache.get('_fast_resampled',False) and not other_target:
        raise RuntimeError('Legacy surface graph unavailable')
    session=LiveShadowSession(op._gpu_session,image,width=width,height=height,curve_tangent=cache['curve_convex_data']['tangent_normals'],source_tangent=cache['anatomy_cache']['corrected_tangent_normals'],object_frames=cache['surface_data'][1],covered_mask=prepared['covered'],primary_region=prepared['primary_region_mask'],mirrored_region=prepared['mirrored_region_mask'],main_growth=np.zeros(width*height,dtype=np.float32),patch_growth=np.zeros(width*height,dtype=np.float32),initial_main=np.zeros(width*height,dtype=np.float32),adjacency=None,recovery_mask=None,graph_data=graph,component_data={'initial_patch':np.zeros(width*height,dtype=np.float32),'patch_roi':(0,0,width,height),'patch_iterations':max(width,height)},selected_side=str(scene.get('nose_normal_sdf_selected_shadow_side','NONE')),light=light,threshold=float(settings.shadow_preview_threshold),detail_depth_factor=h._normal_detail_depth_factor(settings,op._normal_image),edge_softness=float(settings.sdf_edge_softness),gpu_module=op._gpu_session.gpu_module)
    # Do not collapse disconnected UV islands when publishing a large toon
    # preview.  They are still retained in component_session for sculpting,
    # but the visible shadow uses the full classification mask.
    session._publish_all_components = width >= 512
    # DirectNormalSDFSession does not expose the driver module when its
    # topology graph is intentionally omitted; keep the compute path explicit.
    session.gpu_module = op._gpu_session.gpu_module
    session.absolute_canvas=str(op._normal_image.get(h.NORMAL_DETAIL_SURFACE_TRANSFORM_KEY,''))=='GFN_SOURCE_TANGENT';session.influence=float(settings.groom_influence)
    # Large previews publish the complete classifier union directly and do not
    # need a topology-sized component atlas.  Keeping that atlas out of the
    # switch path avoids a second 1024² allocation; the scalar mask remains
    # fully editable by shadow sculpting.  The component selector is retained
    # for the low-resolution structural path.
    if width < 512:
        session.component_session=DynamicPatch(session.gpu_module,width,height,prepared,float(settings.mirror_u_center)*width)
    else:
        session.component_session=None
    session.bind_extra=types.MethodType(_bind_extra,session);_extra_inputs(h,session,cache,obj,settings)
    g=session.graph_session
    if g is not None:
        gcache=cache if (g.width,g.height)==(width,height) else cache.get('interactive_cache',cache)
        # The graph classifier binds only mask_image. A second image output
        # would write through whatever image unit 1 the previous dispatcher
        # left bound (including the full-resolution normal display).
        _extra_inputs(h,g,gcache,obj,settings,write_mask=False);g.patch_session.close();g.patch_session=DynamicPatch(g.gpu_module,g.width,g.height,gcache['prepared'],float(settings.mirror_u_center)*g.width)
        original=g._classify
        def classify():
            session.bind_extra(g)
            return original()
        g._classify=classify
        session.graph_cache=gcache
    else:
        session.graph_cache=cache
    session.static_key=_static_key(h,cache,obj,settings);session.cache=cache;session.groom_key=None;session.last_key=None;return session

def _static_key(h,cache,obj,settings):return (id(cache),id(cache.get('curve_convex_data')),id(cache.get('anatomy_cache')),id(cache.get('prepared')),obj.as_pointer(),int(cache['width']),int(cache['height']),float(settings.sdf_attach_radius),float(settings.sdf_attach_strength),float(settings.sdf_union_softness),float(settings.mirror_u_center),bool(obj.get('nose_normal_shadow_atlas_active',False)))

INTERACTIVE_IMAGE = "Nose_Normal_GPU_Interactive_Shadow"


def _bind(h,image):
    # The legacy updater also maintains the regular preview material. Single-view
    # head materials have their own texture node; eye textures are separate.
    legacy=bpy.data.materials.get('Nose Normal UE Toon SDF Preview')
    texture=legacy.node_tree.nodes.get('NoseNormal_SDFPreview_Texture') if legacy and legacy.node_tree else None
    if texture is not None and texture.image is not image:
        h.update_sdf_preview_material_image(image)
    for material in bpy.data.materials:
        if not material.node_tree or not material.get('nose_normal_single_view'):
            continue
        node=material.node_tree.nodes.get('NoseNormal_SingleView_Shadow')
        if node is not None and 'Head' in material.name and node.image is not image:
            node.image=image
        if node is not None and 'Head' in material.name:
            from . import nose_toon_normal_baker_fragment as fragment
            fragment.decorate_native_shadow(h,material,bpy.context.scene.nose_toon_normal_settings.target_mesh)


def prewarm(h,context,op):
    """Prepare both resolutions before strokes; CPU work is restricted to here."""
    scene=context.scene;settings=scene.nose_toon_normal_settings;obj=settings.target_mesh
    cache=h._sdf_preview_cache.get(scene.name)
    if cache is None or getattr(op,'_gpu_session',None) is None:return False
    # The selected preview resolution is the only display resolution. Earlier
    # builds kept a second 128px interactive session and temporarily published
    # it while the modal stroke was active. Reuse the selected cache for both
    # handles; the second handle remains a separate GPU session only for API
    # compatibility, and is created at the same width/height as the full one.
    levels={'full':cache,'interactive':cache}
    old=getattr(op,'_live_shadow_sessions',{})
    previous_levels=getattr(op,'_live_shadow_levels',{})
    previous_current=getattr(op,'_live_shadow_session',None)
    sessions={}
    try:
        # Both handles intentionally use the selected full-resolution session.
        # They used to allocate and render two identical 256/512/1024 GPU
        # sessions, doubling texture uploads and shader dispatches on every
        # resolution switch.  Keep the public ``interactive`` key as an alias
        # for compatibility while rendering the resident session only once.
        level=cache
        static=_static_key(h,level,obj,settings)
        existing=old.get('full')
        if existing is not None and not existing.closed and existing.static_key==static:
            full_session=existing
        else:
            width,height=int(level['width']),int(level['height'])
            result=level.get('last_result')
            if result is None or len(result.display_mask)!=width*height:
                level['last_result']=h.sdf_region_masks_for_light(settings,level['source_pixels'],level['patched_pixels'],
                    h.shadow_preview_light(settings,obj),width,height,prepared=level['prepared'],
                    anatomy_cache=level['anatomy_cache'],supersample_scale=1,interactive=True)
            image=bpy.data.images.get('Nose_Normal_UE_Toon_SDF_Preview')
            if image is None:
                image=bpy.data.images.new('Nose_Normal_UE_Toon_SDF_Preview',width=width,height=height,alpha=True,float_buffer=True)
                image.colorspace_settings.name='Non-Color'
            elif tuple(image.size)!=(width,height):image.scale(width,height)
            full_session=build(h,context,op,cache=level,image=image)
        sessions['full']=full_session
        sessions['interactive']=full_session
        op._live_shadow_sessions=sessions
        op._live_shadow_levels=levels
        # Dispatch once for both sizes so shader driver work cannot first occur
        # when the user presses the mouse button.
        _render(h,context,op,full_session,cache)
        # Warm the shadow-sculpt compute program, residual snapshot, screen
        # atlas, and resident base while the workspace is being entered.  The
        # first mouse-down must only dispatch the already resident ROI shader;
        # otherwise driver compilation and a full-canvas copy show up as a
        # visible one-frame hitch.
        from . import nose_toon_normal_baker_shadow_sculpt as shadow_sculpt
        shadow_sculpt.prewarm(h, context, op)
        for previous in set(old.values()):
            if previous not in sessions.values():previous.close()
        op._live_shadow_session=sessions['full'];_bind(h,sessions['full'].image)
        return True
    except Exception:
        for session in set(sessions.values()):
            if session not in old.values():session.close()
        op._live_shadow_sessions=old;op._live_shadow_levels=previous_levels
        op._live_shadow_session=previous_current
        if previous_current is not None and not previous_current.closed:_bind(h,previous_current.image)
        raise


def _render(h,context,op,session,cache,bounds=None):
    from . import nose_toon_normal_baker_auxiliary_normal as auxiliary
    scene=context.scene;settings=scene.nose_toon_normal_settings;obj=settings.target_mesh
    groom_key=(h._groom.signature(obj),float(settings.groom_influence))
    if session.groom_key!=groom_key:
        for target,level in ((session,cache),(session.graph_session,session.graph_cache)):
            if target is None or level is None:
                continue
            target.groom_input=compose._texture(target.gpu_module,target.width,target.height,
                compose.groom_field(h,obj,level['surface_data'],target.width,target.height,settings))
        session.groom_key=groom_key
    light=tuple(float(x) for x in h.shadow_preview_light(settings,obj))
    depth=float(h._normal_detail_depth_factor(settings,op._normal_image))
    absolute=str(op._normal_image.get(h.NORMAL_DETAIL_SURFACE_TRANSFORM_KEY,''))=='GFN_SOURCE_TANGENT'
    key=(int(scene.get('nose_normal_detail_revision',0)),int(scene.get('nose_normal_detail_clear_revision',0)),
         light,depth,absolute,groom_key,float(settings.shadow_preview_threshold),float(settings.sdf_edge_softness),bool(obj.get('nose_normal_shadow_atlas_active',False)),auxiliary.signature(settings))
    if bounds is None and session.last_key==key:return True
    if (bounds is None and isinstance(session.last_key,tuple)
            and len(session.last_key)==len(key) and session.last_key[:-1]==key[:-1]):
        # The auxiliary layer belongs to presentation, not the resident GFN
        # connectivity solve. Propagate its key to the presentation wrapper
        # without re-running the unchanged graph on each percentage step.
        session.last_key=key
        return True
    session.influence=float(settings.groom_influence);session.absolute_canvas=absolute
    for target in (session,session.graph_session):
        if target is None:
            continue
        target.light=light;target.threshold=float(settings.shadow_preview_threshold);target.detail_depth_factor=depth
    session.edge_softness=float(settings.sdf_edge_softness)
    # Resident sessions keep their image-backed texture and compiled shader from prewarm.
    # Rebind only after an explicit CPU image update invalidates the handle.
    if session.display_texture is None or session.shaders is None:
        session.display_texture=session.gpu_module.texture.from_image(session.image)
        session.shaders=sdf._compile_shaders(session.gpu_module,session.display_texture.format)
    session.render_latest();session.last_key=key
    scene['nose_normal_shadow_gpu_readbacks']=session.cpu_readback_count
    return True


def update(h,context,op,bounds=None,*,interactive=False):
    if op is None or getattr(op,'_gpu_session',None) is None:return False
    sessions=getattr(op,'_live_shadow_sessions',None)
    if not sessions:
        if interactive:raise RuntimeError('GPU shadows must be prewarmed before painting')
        if not prewarm(h,context,op):return False
        sessions=op._live_shadow_sessions
    # Preview quality is explicit. Do not silently replace the selected
    # resolution with the fixed 128 px structural cache during a stroke.
    name='full'
    session=sessions[name];cache=op._live_shadow_levels[name]
    settings=context.scene.nose_toon_normal_settings
    requested=int(settings.shadow_preview_resolution)
    # Guard the invariant at the last point before a held-stroke dispatch.
    # A stale session must never be published as the visible shadow.  The
    # resolution-switch transaction normally prewarms this outside a stroke;
    # the explicit error here keeps the modal alive and lets its next timer
    # retry instead of silently showing the old 128px interactive image.
    if int(getattr(session,'width',0)) != requested or int(cache.get('width',0)) != requested:
        if interactive:
            context.scene['nose_normal_shadow_live_resolution'] = requested
            raise RuntimeError('Selected shadow resolution is not resident; waiting for prewarm')
        if not prewarm(h,context,op):return False
        sessions=op._live_shadow_sessions
        session=sessions['full'];cache=op._live_shadow_levels['full']
        if int(getattr(session,'width',0)) != requested:
            return False
    current_full=h._sdf_preview_cache.get(context.scene.name)
    current_cache=current_full
    if current_cache is not None and current_cache is not cache:
        if interactive:raise RuntimeError('Static shadow cache changed; prewarm outside the stroke')
        prewarm(h,context,op);session=op._live_shadow_sessions[name];cache=op._live_shadow_levels[name]
    if session.static_key!=_static_key(h,cache,settings.target_mesh,settings):
        if interactive:raise RuntimeError('Static shadow inputs changed; prewarm outside the stroke')
        prewarm(h,context,op);session=op._live_shadow_sessions[name];cache=op._live_shadow_levels[name]
    _render(h,context,op,session,cache,bounds)
    op._live_shadow_session=session
    _bind(h,session.image)
    context.scene['nose_normal_shadow_live_resolution']=int(session.width)
    return True


def close(op,preserve=False):
    sessions=getattr(op,'_live_shadow_sessions',{})
    current=getattr(op,'_live_shadow_session',None)
    full=sessions.get('full',current)
    if preserve and full is not None and not full.closed:
        # The caller requests one final full update before releasing the session.
        values=full.read_preview_rgba()
        if full.display_texture.format=='RGBA8':values=values/255.
        full.image.pixels.foreach_set(values);full.image.update()
    for session in set(sessions.values())|({current} if current is not None else set()):
        session.close()
    op._live_shadow_sessions={};op._live_shadow_levels={};op._live_shadow_session=None


def install(host):host._live_shadow=sys.modules[__name__]

