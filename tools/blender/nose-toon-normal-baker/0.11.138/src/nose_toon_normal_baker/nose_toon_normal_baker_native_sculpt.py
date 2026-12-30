"""Light-constrained shadow sculpting on the resident canonical normal canvas.

The stroke edits the visible lighting field, then finds the closest unit normal
that realizes the new lighting value. Independent grooming is inverted on write
and stays independently editable. No image readback occurs in a brush stamp.
"""
from __future__ import annotations
import math
import numpy as np
from . import nose_toon_normal_baker_gpu_paint as paint
from . import nose_toon_normal_baker_live_compose as compose

MODES = ('SHADOW_DRAG', 'SHADOW_EXPAND', 'SHADOW_CONTRACT', 'SHADOW_SMOOTH')
_CACHE = {}


def clear_shader_cache(gpu_module=None):
    if gpu_module is None:
        _CACHE.clear()
    else:
        _CACHE.pop(id(gpu_module), None)


def prepare(host, context, op, *, stroke_start=False):
    """Bind current light and immutable surface references; call before queuing stamps."""
    session = op._gpu_session
    shadows = getattr(op, '_live_shadow_sessions', {})
    shadow = shadows.get('full', getattr(op, '_live_shadow_session', None))
    # The resident shadow preview is prewarmed when the paint workspace opens.
    # A stroke-start marker must not refresh that full-resolution session on
    # the first mouse press.
    if shadow is None or getattr(shadow, 'closed', True):
        host._live_shadow.update(host, context, op, interactive=bool(shadows))
        shadow = getattr(op, '_live_shadow_sessions', {}).get('full', getattr(op, '_live_shadow_session', None))
    if shadow is None:
        raise RuntimeError('阴影塑形需要已初始化的 GPU 阴影预览')
    settings = context.scene.nose_toon_normal_settings
    universal = hasattr(shadow, 'frame_textures')
    if universal:
        shadow.set_transform(settings.target_mesh)
        # The normal compose session and shadow renderer refresh this independent layer.
        if shadow.groom_texture is None:
            shadow.render(host, context, op)
        refs = [shadow.base_texture, shadow.base_texture, shadow.groom_texture, *shadow.frame_textures]
        light = host._universal._world_light(host, settings, settings.target_mesh)
        absolute = False
    else:
        refs = [shadow.source_tangent_texture, shadow.inverse_reference, shadow.groom_input,
                shadow.tangent_texture, shadow.bitangent_texture, shadow.normal_texture]
        light = host.shadow_preview_light(settings, settings.target_mesh)
        absolute = shadow.absolute_canvas
    session._shadow_sculpt_state = dict(shadow=shadow, refs=refs,
        reference_size=tuple(getattr(shadow, 'reference_size', (shadow.width, shadow.height))),
        field_size=(shadow.width, shadow.height), light=tuple(float(v) for v in light),
        threshold=float(settings.shadow_preview_threshold), absolute=int(absolute),
        depth=max(1.e-5, float(host._normal_detail_depth_factor(settings, op._normal_image))),
        influence=float(settings.groom_influence), native=not universal)
    return True


SOURCE = compose._SOURCE.split('void main()')[0] + paint._TIP_SOURCE + r'''
vec4 ref_sample(sampler2D tex, vec2 uv) {return sample_field(tex,reference_size,uv);}
vec3 rotate_groom(vec3 n,vec4 g,float sign_value) {
 if(length(g.xy)<1.e-8 || g.w<1.e-7 || influence<=0.)return n;
 vec2 d=normalize(g.xy);vec3 axis=vec3(-d.y,d.x,0.);
 float a=clamp(g.w,0.,1.)*influence*1.0471975511965976*sign_value;
 return safe_normalize(n*cos(a)+cross(axis,n)*sin(a)+axis*dot(axis,n)*(1.-cos(a)));
}
vec3 composed_at(vec2 uv) {
 vec3 d=safe_normalize(sample_field(canonical_texture,image_size,uv).rgb*2.-1.);
 d=safe_normalize(vec3(d.xy*depth,d.z));
 if(absolute_canvas!=0)d=inverse_rnm(ref_sample(source_texture,uv).rgb,d);
 return rotate_groom(rnm(ref_sample(base_texture,uv).rgb,d),ref_sample(groom_texture,uv),1.);
}
mat3 frame_at(vec2 uv) {
 return mat3(ref_sample(tangent_texture,uv).rgb,ref_sample(bitangent_texture,uv).rgb,
             ref_sample(normal_texture,uv).rgb);
}
float dot_at(vec2 uv) {return dot(safe_normalize(frame_at(uv)*composed_at(uv)),light);}
float field_at(vec2 uv) {
 // Native GFN field retains structural growth and the selected nose patch.
 // Its signed texel distance is converted to a stable local lighting interval.
 if(native_field!=0){
   ivec2 field_size=textureSize(field_texture,0);
   return -sample_field(field_texture,field_size,uv).r*field_gain;
 }
 return dot_at(uv)-threshold;
}
float allowed_at(vec2 uv) {
 ivec2 p=clamp(ivec2(uv*vec2(image_size)),ivec2(0),image_size-1);
 return texelFetch(mask_texture,p,0).r*(1.-texelFetch(freeze_texture,p,0).r)
        * step(.5,ref_sample(tangent_texture,uv).a);
}
float valid_field(vec2 uv,float fallback) {
 return allowed_at(uv)>.001?field_at(uv):fallback;
}
// Use the neighborhood median for drag transport. This suppresses isolated
// signed-distance samples that otherwise become tiny dark islands while
// preserving the majority contour and its crisp toon transition.
float coherent_drag_field(vec2 uv,float fallback) {
 float values[9];int count=0;
 for(int y=-1;y<=1;++y)for(int x=-1;x<=1;++x){
  vec2 q=uv+vec2(x,y)/vec2(image_size);
  if(allowed_at(q)<=.001)continue;
  values[count++]=field_at(q);
 }
 // Keep a single valid source sample; falling back at count==1 leaves tiny
 // stationary islands at the edge of a dragged shadow.
 if(count<=0)return fallback;
 for(int i=1;i<9;++i){
  if(i>=count)break;float value=values[i];int j=i-1;
  while(j>=0 && values[j]>value){values[j+1]=values[j];j--;}
  values[j+1]=value;
 }
 return values[count/2];
}
vec3 closest_normal(vec3 before,vec3 direction,float target) {
 direction=safe_normalize(direction);target=clamp(target,-.9999,.9999);
 vec3 lateral=before-direction*dot(before,direction);
 if(length(lateral)<1.e-7)lateral=cross(direction,abs(direction.z)<.9?vec3(0,0,1):vec3(0,1,0));
 return safe_normalize(direction*target+normalize(lateral)*sqrt(max(0.,1.-target*target)));
}
void main() {
 ivec2 local=ivec2(gl_GlobalInvocationID.xy);
 if(any(greaterThanEqual(local,bounds_extent)))return;
 ivec2 p=local+bounds_origin;vec2 uv=(vec2(p)+.5)/vec2(image_size);
 vec4 before=texelFetch(canonical_texture,p,0);
 float weight=tip_weight(vec2(p)-center_pixel,radius,falloff);
 if(screen_clip.enabled>.5)weight=min(weight,screen_tip(p,screen_clip.center,screen_clip.radius,falloff));
 weight*=allowed_at(uv);
 if(weight<=0. || amount<=0.){imageStore(scratch_image,p,before);return;}
 float field=field_at(uv),desired=field;
 float step_px=clamp(radius*.10,1.,12.);
 vec2 step_uv=vec2(step_px)/vec2(image_size);
if(mode==0) {
   vec2 delta=(center_pixel-previous_pixel)/vec2(image_size);
   desired=coherent_drag_field(uv-delta*reverse_value,field);
 } else {
   float sum_value=field,denom=1.;
   for(int y=-1;y<=1;++y)for(int x=-1;x<=1;++x) {
     if(x==0 && y==0)continue;
     vec2 q=uv+vec2(x,y)*step_uv;
     if(allowed_at(q)<=.001)continue;
     float f=field_at(q);
     if(mode==1)desired=min(desired,f);
     else if(mode==2)desired=max(desired,f);
     else {sum_value+=f;denom+=1.;}
   }
   if(mode==3)desired=sum_value/denom;
 }
 vec3 local_before=composed_at(uv);mat3 frame=frame_at(uv);
 vec3 world_before=safe_normalize(frame*local_before);
 float old_dot=dot(world_before,light);
 // Limit each stamp, rather than snapping broad regions to a binary mask.
 float field_delta=desired-field;
 if(native_field!=0) {
   vec2 h=1./vec2(reference_size);
   vec2 slope=vec2(dot_at(uv+vec2(h.x,0))-dot_at(uv-vec2(h.x,0)),
                   dot_at(uv+vec2(0,h.y))-dot_at(uv-vec2(0,h.y)))*.5;
   // A signed-distance texel corresponds to the local lighting gradient,
   // avoiding model/UV-resolution-dependent pressure from a fixed gain.
   float gain=clamp(length(slope),.003,.12);
   // The native structural contour can be offset from the raw N dot L
   // contour. Solve the requested signed side against the actual threshold;
   // adding only a relative field delta can never cross that structural gap.
   if(abs(field_delta)>1.e-8) {
     float solved=threshold+desired*(gain/field_gain)-old_dot;
     field_delta=field_delta>0. ? max(0.,solved) : min(0.,solved);
   }
 }
 // Drag uses a bounded per-stamp motion to keep its continuous transport
 // stable.  Expand/contract are morphological operations: at full strength
 // they must reach the requested neighbouring field in this stamp.  The old
 // universal +/-0.24 cap left a dark/bright residual behind even with 100%
 // hardness and strength, requiring repeated passes and producing islands.
 float effective_weight=clamp(amount*weight,0.,1.);
 float max_step=(mode==0)? .24 : .95;
 float delta=clamp(field_delta,-max_step,max_step)*effective_weight;
 if(abs(delta)<1.e-8){imageStore(scratch_image,p,before);return;}
 vec3 world_after=closest_normal(world_before,light,old_dot+delta);
 vec3 target=safe_normalize(inverse(frame)*world_after);
 target=rotate_groom(target,ref_sample(groom_texture,uv),-1.);
 target=inverse_rnm(ref_sample(base_texture,uv).rgb,target);
 if(absolute_canvas!=0)target=rnm(ref_sample(source_texture,uv).rgb,target);
 target=safe_normalize(vec3(target.xy/depth,target.z));
 imageStore(scratch_image,p,vec4(target*.5+.5,before.a));
}
'''


def _shader(session):
    gpu=session.gpu_module;key=id(gpu)
    if key in _CACHE:return _CACHE[key]
    names=('canonical_texture','base_texture','source_texture','groom_texture','tangent_texture',
           'bitangent_texture','normal_texture','mask_texture','freeze_texture','field_texture',
           'position_texture','position_texture_secondary')
    shader=paint._create_compute_shader(gpu,
        samplers=tuple((i,'FLOAT_2D',n) for i,n in enumerate(names)),
        images=((0,'RGBA32F','FLOAT_2D','scratch_image'),),screen_ubo=True,
        constants=(('IVEC2','image_size'),('IVEC2','reference_size'),('IVEC2','bounds_origin'),
            ('IVEC2','bounds_extent'),('VEC2','center_pixel'),('VEC2','previous_pixel'),
            ('VEC3','light'),('FLOAT','radius'),('FLOAT','falloff'),('FLOAT','amount'),
            ('FLOAT','depth'),('FLOAT','influence'),('FLOAT','threshold'),('FLOAT','field_gain'),
            ('FLOAT','reverse_value'),('INT','absolute_canvas'),('INT','native_field'),('INT','mode')),
        source=SOURCE)
    _CACHE[key]=shader;return shader


def _stamp(session,command,bounds):
    state=session._shadow_sculpt_state;shader=_shader(session);shader.bind()
    shadow=state['shadow'];native=state['native'] and getattr(shadow,'field_texture',None) is not None
    textures=[session.canonical_texture,*state['refs'],session.mask_texture,session.freeze_texture,
              shadow.field_texture if native else session.mask_texture]
    names=('canonical_texture','base_texture','source_texture','groom_texture','tangent_texture',
           'bitangent_texture','normal_texture','mask_texture','freeze_texture','field_texture')
    for name,texture in zip(names,textures):shader.uniform_sampler(name,texture)
    paint._bind_screen_clip(shader,session,command)
    shader.image('scratch_image',session.scratch_texture)
    for name,value in [('image_size',(session.width,session.height)),('reference_size',state['reference_size']),
        ('bounds_origin',bounds[:2]),('bounds_extent',paint._extent(bounds)),
        ('absolute_canvas',state['absolute']),('native_field',int(native))]:shader.uniform_int(name,value)
    mode=MODES.index(command.mode)
    if command.shadow_reverse and mode in (1,2):mode=3-mode
    shader.uniform_int('mode',mode)
    for name,value in [('center_pixel',paint._pixel_uv(command.center_uv,session.width,session.height)),
        ('previous_pixel',paint._pixel_uv(command.previous_uv or command.center_uv,session.width,session.height)),
        ('light',state['light']),('radius',command.radius),('falloff',command.falloff),
        ('amount',max(0.,command.strength*command.pressure)),('depth',state['depth']),
        ('influence',state['influence']),('threshold',state['threshold']),('field_gain',.025),
        ('reverse_value',-1. if command.shadow_reverse else 1.)]:shader.uniform_float(name,value)
    session._dispatch(shader,bounds,'shadow_sculpt')
    session._copy(session.scratch_texture,session.canonical_texture,bounds,target_origin=bounds[:2],label='shadow_canonical')
    session._copy(session.canonical_texture,session.base_texture,bounds,target_origin=bounds[:2],label='shadow_rebase')
    if getattr(session,'_defer_display_copy',False):
        session._deferred_display_bounds=paint._merge_bounds(session._deferred_display_bounds,bounds)
    else:
        session._copy(session.canonical_texture,session.display_texture,bounds,target_origin=bounds[:2],shader_name='display_copy',label='shadow_display')


def apply_stroke(session,command):
    if not getattr(session,'_shadow_sculpt_state',None):
        raise paint.GPUNormalPaintError('阴影塑形 GPU 灯光参考尚未准备')
    # Undo retains immutable bases. Allocate once per stroke, never mutate a base
    # referenced by the previous journal entry; subsequent height tools use this baseline.
    # The full-canvas base snapshot is created by shadow_sculpt.prewarm.  Keep
    # a lazy fallback for direct low-level users, but never repeat it merely
    # because a new stroke began.
    base_sync_pending = bool(command.stroke_start or not getattr(session,'_shadow_sculpt_base_ready',False))
    if not getattr(session,'_shadow_sculpt_base_ready',False):
        # GPU sessions already keep base_texture as a synchronized copy of the
        # canonical canvas.  Allocating and copying the entire 2K canvas on the
        # first mouse-down caused the visible one-frame hitch.  Reuse that
        # resident baseline; only the touched ROI is rebased after a stamp.
        base=getattr(session,'base_texture',None)
        if base is None or tuple(getattr(base,'size',(0,0))) != (session.width,session.height):
            base=paint._texture(session.gpu_module,session.width,session.height,'RGBA32F')
            session.base_texture=base
    commands=[paint._primary_advanced_command(command)]
    if command.mirrored_uv is not None:commands.append(paint._mirrored_advanced_command(command))
    dirty=None;counts=[]
    pending=[]
    for item in commands:
        bounds=paint._stamp_bounds(session.width,session.height,item.center_uv,None,item.radius)
        pending.append((item,bounds))
    if base_sync_pending:
        for _item,bounds in pending:
            if bounds is None:continue
            session._copy(session.canonical_texture,session.base_texture,bounds,
                          target_origin=bounds[:2],label='shadow_base_roi')
        base_sync_pending=False
        session._shadow_sculpt_base_ready=True
    for item,bounds in pending:
        if bounds is None:counts.append(0);continue
        _stamp(session,item,bounds);dirty=paint._merge_bounds(dirty,bounds)
        counts.append(math.prod(paint._extent(bounds)))
    session.last_brush_bounds=dirty;session.dirty_bounds=paint._merge_bounds(session.dirty_bounds,dirty)
    return paint.StrokeResult(dirty,counts[0],counts[1] if len(counts)>1 else 0,dirty is not None)


def closest_normal_reference(before,light,target):
    """NumPy oracle for the minimum-angle lighting-constrained unit normal."""
    before=compose._normalize(before);light=compose._normalize(light)
    target=np.clip(np.asarray(target),-.9999,.9999)
    lateral=before-light*np.sum(before*light,axis=-1,keepdims=True)
    fallback=np.cross(light,np.where(np.abs(light[...,2:3])<.9,(0.,0.,1.),(0.,1.,0.)))
    lateral=np.where(np.linalg.norm(lateral,axis=-1,keepdims=True)>1.e-7,lateral,fallback)
    return compose._normalize(light*target[...,None]+compose._normalize(lateral)*np.sqrt(1.-target*target)[...,None])


def debug_field(session, size=512):
    """Explicit diagnostic readback, never called from drawing or painting.

    R is N dot L minus threshold (positive lit), G is the field consumed by
    sculpting (positive lit), B is valid tangent coverage, A is one.
    """
    state=session._shadow_sculpt_state;gpu=session.gpu_module
    names=('canonical_texture','base_texture','source_texture','groom_texture','tangent_texture',
           'bitangent_texture','normal_texture','mask_texture','freeze_texture','field_texture')
    source=SOURCE.split('void main()')[0].replace(paint._TIP_SOURCE,'')+r'''
void main(){ivec2 p=ivec2(gl_GlobalInvocationID.xy);if(any(greaterThanEqual(p,output_size)))return;
 vec2 uv=(vec2(p)+.5)/vec2(output_size);
 imageStore(target_image,p,vec4(dot_at(uv)-threshold,field_at(uv),ref_sample(tangent_texture,uv).a,1.));}
'''
    shader=paint._create_compute_shader(gpu,
        samplers=tuple((i,'FLOAT_2D',n)for i,n in enumerate(names)),
        images=((0,'RGBA32F','FLOAT_2D','target_image'),),
        constants=(('IVEC2','image_size'),('IVEC2','reference_size'),('IVEC2','output_size'),
            ('VEC3','light'),('FLOAT','depth'),('FLOAT','influence'),('FLOAT','threshold'),
            ('FLOAT','field_gain'),('INT','absolute_canvas'),('INT','native_field')),source=source)
    output=paint._texture(gpu,size,size,'RGBA32F');shadow=state['shadow']
    native=state['native'] and getattr(shadow,'field_texture',None)is not None
    textures=[session.canonical_texture,*state['refs'],session.mask_texture,session.freeze_texture,
              shadow.field_texture if native else session.mask_texture]
    shader.bind()
    for n,t in zip(names,textures):shader.uniform_sampler(n,t)
    for n,v in [('image_size',(session.width,session.height)),('reference_size',state['reference_size']),
                ('output_size',(size,size)),('absolute_canvas',state['absolute']),('native_field',int(native))]:shader.uniform_int(n,v)
    for n,v in [('light',state['light']),('depth',state['depth']),('influence',state['influence']),
                ('threshold',state['threshold']),('field_gain',.025)]:shader.uniform_float(n,v)
    shader.image('target_image',output);gpu.compute.dispatch(shader,math.ceil(size/8),math.ceil(size/8),1)
    return np.asarray(output.read(),dtype=np.float32).reshape(size,size,4).copy()
