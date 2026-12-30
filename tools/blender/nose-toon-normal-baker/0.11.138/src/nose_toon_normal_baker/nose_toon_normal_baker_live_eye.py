"""GPU eye socket harmonic transfer, UV rasterization and preview.

Only topology/UV/harmonic weights are prepared on CPU. Runtime eye values are
computed from the current Head distance textures with no GPU readback.
"""
import math
import numpy as np
import bpy
import sys
from . import nose_toon_normal_baker_gpu_sdf as sdf

_CACHE = {}
_VERTEX = r'''
float head_field(int index) {
    ivec2 p=ivec2(index % head_size.x,index / head_size.x);
    if(presentation_field!=0) {
        vec3 field=texelFetch(field_tex,p,0).rgb;
        return presentation_field==2?field.y/max(field.z,1.e-8):field.x;
    }
    float a=texelFetch(inside_tex,p,0).r, b=texelFetch(outside_tex,p,0).r;
    if(a>=5e19)return length(vec2(head_size));
    if(b>=5e19)return -length(vec2(head_size));
    return sqrt(max(a,0.0))-sqrt(max(b,0.0));
}
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,vertex_size)))return;
    int vertex=p.y*vertex_size.x+p.x;
    float value=1.0;
    if(vertex<vertex_count) {
        float sum_value=0.0, total=0.0;
        for(int k=0;k<socket_count;++k) {
            int index=vertex*socket_count+k;
            vec2 sample_value=texelFetch(weights_tex,ivec2(index % weights_width,index / weights_width),0).rg;
            if(sample_value.y>0.0) {
                sum_value += sample_value.y*head_field(int(sample_value.x));
                total += sample_value.y;
            }
        }
        if(total>0.0)value=sum_value;
    }
    imageStore(vertex_out,p,vec4(value));
}
'''
_RASTER = r'''
float vertex_value(int i) {return texelFetch(vertex_tex,ivec2(i % vertex_width,i / vertex_width),0).r;}
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,raster_size)))return;
    vec4 indices=texelFetch(indices_tex,p,0), weights=texelFetch(bary_tex,p,0);
    float value=1.0;
    if(indices.w>0.5)value=weights.x*vertex_value(int(indices.x))+weights.y*vertex_value(int(indices.y))+weights.z*vertex_value(int(indices.z));
    imageStore(raster_out,p,vec4(value));
}
'''
_PREVIEW = r'''
void main() {
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,target_size)))return;
    vec2 pos=clamp((vec2(p)+0.5)*vec2(raster_size)/vec2(target_size)-0.5,vec2(0),vec2(raster_size-1));
    ivec2 a=ivec2(floor(pos)),b=min(a+1,raster_size-1); vec2 f=pos-vec2(a);
    float top=texelFetch(raster_tex,a,0).r*(1.0-f.x)+texelFetch(raster_tex,ivec2(b.x,a.y),0).r*f.x;
    float bottom=texelFetch(raster_tex,ivec2(a.x,b.y),0).r*(1.0-f.x)+texelFetch(raster_tex,b,0).r*f.x;
    float value=top*(1.0-f.y)+bottom*f.y;
    float softness=max(edge_softness,1e-6),blend_value=clamp((value+softness)/(2.0*softness),0.0,1.0);
    float gray=1.0-blend_value*blend_value*(3.0-2.0*blend_value);
    imageStore(field_out,p,vec4(value));
    imageStore(display_out,p,vec4(gray,gray,gray,1.0));
}
'''


def _shaders(gpu,format):
    key=(id(gpu),format)
    if key in _CACHE:return _CACHE[key]
    def create(source,samplers,images,constants):
        return sdf._create_shader(gpu,local_group_size=(16,16,1),source=source,
            samplers=tuple((i,'FLOAT_2D',name) for i,name in enumerate(samplers)),
            images=tuple((i,fmt,'FLOAT_2D',name) for i,(fmt,name) in enumerate(images)),constants=constants)
    vertex=create(_VERTEX,('inside_tex','outside_tex','weights_tex','field_tex'),(('R32F','vertex_out'),),
        (('IVEC2','head_size'),('IVEC2','vertex_size'),('INT','vertex_count'),('INT','socket_count'),('INT','weights_width'),('INT','presentation_field')))
    raster=create(_RASTER,('vertex_tex','indices_tex','bary_tex'),(('R32F','raster_out'),),
        (('IVEC2','raster_size'),('INT','vertex_width')))
    preview=create(_PREVIEW,('raster_tex',),((format,'display_out'),('R32F','field_out')),
        (('IVEC2','target_size'),('IVEC2','raster_size'),('FLOAT','edge_softness')))
    _CACHE[key]=(vertex,raster,preview)
    return _CACHE[key]


class EyeSession:
    def __init__(self,gpu,image,transfer,raster):
        self.gpu=gpu;self.image=image;self.closed=False;self.dispatch_count=0;self.cpu_readback_count=0
        self.width,self.height=map(int,image.size)
        self.raster_width,self.raster_height=int(raster.width),int(raster.height)
        self.vertex_count=int(transfer.vertex_count)
        self.vertex_width=min(1024,max(1,self.vertex_count));self.vertex_height=max(1,math.ceil(self.vertex_count/self.vertex_width))
        self.socket_count=max(len(c.socket_head_indices) for c in transfer.components)
        count=self.vertex_count*self.socket_count;self.weights_width=min(1024,max(1,count));weights_height=max(1,math.ceil(count/self.weights_width))
        weights=np.zeros((self.weights_width*weights_height,4),dtype=np.float32)
        for component in transfer.components:
            for vertex,row in zip(component.vertices,component.harmonic_weights):
                start=int(vertex)*self.socket_count;end=start+len(row)
                weights[start:end,0]=component.socket_head_indices;weights[start:end,1]=row
        self.weights=sdf._texture(gpu,self.weights_width,weights_height,'RGBA32F',weights)
        indices=np.zeros((self.raster_width*self.raster_height,4),dtype=np.float32);bary=indices.copy()
        for pixel,v0,v1,v2,w0,w1,w2 in raster.samples:
            indices[pixel]=(v0,v1,v2,1.);bary[pixel]=(w0,w1,w2,0.)
        self.indices=sdf._texture(gpu,self.raster_width,self.raster_height,'RGBA32F',indices)
        self.bary=sdf._texture(gpu,self.raster_width,self.raster_height,'RGBA32F',bary)
        self.vertices=sdf._texture(gpu,self.vertex_width,self.vertex_height,'R32F')
        self.raster=sdf._texture(gpu,self.raster_width,self.raster_height,'R32F')
        self.field_texture=sdf._texture(gpu,self.width,self.height,'R32F')
        self.display_texture=gpu.texture.from_image(image)
        self.shaders=_shaders(gpu,self.display_texture.format)

    def render(self,head,softness):
        if self.closed:raise RuntimeError('Eye GPU session is closed')
        self.display_texture=self.gpu.texture.from_image(self.image)
        self.shaders=_shaders(self.gpu,self.display_texture.format)
        v,r,p=self.shaders
        # The current Head presenter publishes a continuous signed field;
        # legacy squared-distance textures are no longer exposed by it.
        # Transfer that authoritative field, including its backlight boundary.
        field=getattr(head,'field_texture',None)
        mode=(2 if getattr(head,'field_image',{}).get('nnt_coverage_field_v80',False) else 1) if field is not None else 0
        v.bind()
        v.uniform_sampler('inside_tex',field if mode else head.inside_distance_texture)
        v.uniform_sampler('outside_tex',field if mode else head.outside_distance_texture)
        v.uniform_sampler('field_tex',field if mode else head.inside_distance_texture)
        v.uniform_int('presentation_field',mode)
        v.uniform_sampler('weights_tex',self.weights);v.image('vertex_out',self.vertices)
        v.uniform_int('head_size',(head.width,head.height));v.uniform_int('vertex_size',(self.vertex_width,self.vertex_height))
        v.uniform_int('vertex_count',self.vertex_count);v.uniform_int('socket_count',self.socket_count);v.uniform_int('weights_width',self.weights_width)
        self.gpu.compute.dispatch(v,math.ceil(self.vertex_width/16),math.ceil(self.vertex_height/16),1)
        r.bind();r.uniform_sampler('vertex_tex',self.vertices);r.uniform_sampler('indices_tex',self.indices);r.uniform_sampler('bary_tex',self.bary)
        r.image('raster_out',self.raster);r.uniform_int('raster_size',(self.raster_width,self.raster_height));r.uniform_int('vertex_width',self.vertex_width)
        self.gpu.compute.dispatch(r,math.ceil(self.raster_width/16),math.ceil(self.raster_height/16),1)
        p.bind();p.uniform_sampler('raster_tex',self.raster);p.image('display_out',self.display_texture);p.image('field_out',self.field_texture)
        p.uniform_int('target_size',(self.width,self.height));p.uniform_int('raster_size',(self.raster_width,self.raster_height));p.uniform_float('edge_softness',max(0.,float(softness)))
        self.gpu.compute.dispatch(p,math.ceil(self.width/16),math.ceil(self.height/16),1)
        self.dispatch_count+=3

    def close(self,preserve=False):
        if self.closed:return
        if preserve:
            values=np.asarray(self.display_texture.read(),dtype=np.float32).reshape(-1)
            if self.display_texture.format=='RGBA8': values/=255.
            self.image.pixels.foreach_set(values);self.image.update();self.cpu_readback_count+=1
        for name in ('weights','indices','bary','vertices','raster','field_texture','display_texture'):
            setattr(self,name,None)
        self.closed=True


def _key(eye,head,cache):
    return (eye.as_pointer(),eye.data.as_pointer(),len(eye.data.vertices),len(eye.data.polygons),
        tuple(v for row in eye.matrix_world for v in row),tuple(v for row in head.matrix_world for v in row),
        id(cache),int(cache['width']),int(cache['height']))


def _update(host,context,shadow_session,cache):
    scene=context.scene;settings=scene.nose_toon_normal_settings;head=settings.target_mesh
    if not settings.sdf_eye_sync_enabled:
        close(shadow_session);scene['nose_normal_eye_sync_status']='已关闭';return False
    eye=host.eye_sync_object(settings,scene)
    if eye is None:
        close(shadow_session);scene['nose_normal_eye_sync_status']='未找到 Eyes；Head 预览继续';return False
    key=_key(eye,head,cache);session=getattr(shadow_session,'_live_eye_session',None)
    if getattr(shadow_session,'_live_eye_failed_key',None)==key:return True
    if session is None or session.key!=key:
        close(shadow_session)
        # Reuse content-verified CPU maps when only the GPU session changed.
        if not getattr(host,'_eye_content_cache_reuse',False):
            cache.pop('eye_sync_cache',None)
        eye_cache=host.ensure_eye_sync_cache(context,settings,head,cache)
        size=(int(cache['width']),int(cache['height']))
        image_name=host.EYE_SYNC_PREVIEW_IMAGE_NAME+'_'+str(size[0])+'x'+str(size[1])
        image=bpy.data.images.get(image_name)
        if image is None:image=bpy.data.images.new(image_name,width=size[0],height=size[1],alpha=True,float_buffer=True)
        elif tuple(image.size)!=size:image.scale(*size)
        image.colorspace_settings.name='Non-Color'
        session=EyeSession(shadow_session.gpu_module,image,eye_cache['transfer'],eye_cache['raster']);session.key=key;session.last_render_key=None
        shadow_session._live_eye_session=session
        host.assign_eye_sync_preview_material(context,eye,image)
    render_key=(int(shadow_session.render_count),float(settings.sdf_edge_softness))
    if session.last_render_key==render_key:
        _bind(host,context,eye,session.image)
        return True
    session.render(shadow_session,settings.sdf_edge_softness)
    session.last_render_key=render_key
    _bind(host,context,eye,session.image)
    scene['nose_normal_eye_sync_status']=eye.name+' | GPU socket harmonic '+str(session.width)+'x'+str(session.height)
    scene['nose_normal_eye_gpu_readbacks']=0
    return True


def update(host,context,shadow_session,cache):
    try:
        return _update(host,context,shadow_session,cache)
    except Exception as exc:
        close(shadow_session)
        settings=context.scene.nose_toon_normal_settings
        eye=host.eye_sync_object(settings,context.scene)
        if eye is not None:
            shadow_session._live_eye_failed_key=_key(eye,settings.target_mesh,cache)
        context.scene['nose_normal_eye_sync_status']='Eyes GPU 同步跳过：'+str(exc)
        return False


def close(shadow_session,preserve=False):
    session=getattr(shadow_session,'_live_eye_session',None)
    if session is not None:session.close(preserve=preserve)
    shadow_session._live_eye_session=None



def install(host):
    host._live_eye = sys.modules[__name__]




def _bind(host,context,eye,image):
    bound=False
    preview=host.normal_detail_preview_object_for_source(context.scene,eye,role='EYES')
    # The painting workspace displays a separate Eyes preview mesh while the
    # original Eyes receiver is hidden. Keep both material bindings current.
    for receiver in (eye,preview):
        if receiver is None:continue
        for material in receiver.data.materials:
            if material is None or material.node_tree is None:continue
            for name in ('NoseNormal_EyeSync_Texture','NoseNormal_SingleView_Shadow'):
                node=material.node_tree.nodes.get(name)
                if node is not None:
                    if node.image is not image:node.image=image
                    bound=True
            host._single_view._bind_eye_shadow_display(material)
    if not bound:host.assign_eye_sync_preview_material(context,eye,image)
