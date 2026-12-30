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
from . import nose_toon_normal_baker_surface_reference as surface_reference
from . import nose_toon_normal_baker_native_sculpt as native_sculpt
from . import nose_toon_normal_baker_screen_surface as screen_surface
from . import nose_toon_normal_baker_normal_surface as normal_surface

MODES = ('SHADOW_DRAG', 'SHADOW_EXPAND', 'SHADOW_CONTRACT', 'SHADOW_SMOOTH')
_CACHE = {}


def clear_shader_cache(gpu_module=None):
    native_sculpt.clear_shader_cache(gpu_module)
    if gpu_module is None:
        _CACHE.clear()
    else:
        _CACHE.pop(id(gpu_module), None)
        _CACHE.pop(('residual_copy',id(gpu_module)),None)
        _CACHE.pop(('field_cache',id(gpu_module)),None)


def prepare(host, context, op, *, stroke_start=False):
    """Bind current light and immutable surface references; call before queuing stamps."""
    session = op._gpu_session
    shadows = getattr(op, '_live_shadow_sessions', {})
    shadow = shadows.get('full', getattr(op, '_live_shadow_session', None))
    # The live shadow session is prepared when the paint workspace opens.  A
    # stroke-start flag only marks the beginning of an edit transaction; it
    # must not rebuild the full-resolution preview on the first mouse press.
    if shadow is None or getattr(shadow, 'closed', True):
        host._live_shadow.update(host, context, op, interactive=bool(shadows))
        shadow = getattr(op, '_live_shadow_sessions', {}).get('full', getattr(op, '_live_shadow_session', None))
    if shadow is None:
        raise RuntimeError('阴影塑形需要已初始化的 GPU 阴影预览')
    settings = context.scene.nose_toon_normal_settings
    if getattr(shadow,'surface',None) is None:
        # Authored GFN keeps its v71 canvas, amplitude and sculpt semantics.
        # Only imported geometry uses the exact-surface input adapter below.
        session._shadow_sculpt_native=True
        return native_sculpt.prepare(host,context,op,stroke_start=False)
    session._shadow_sculpt_native=False
    if getattr(session,'_shadow_structural_residual',None) is None:
        residual=getattr(shadow,'sculpt_residual_texture',None)
        if residual is not None:
            frozen=_freeze_residual(session,residual)
            session._shadow_structural_residual=frozen
        else:
            session._shadow_structural_residual=None
    if not hasattr(shadow,'evaluation_texture'):
        raise RuntimeError('阴影塑形需要统一的精确表面阴影预览，请重新进入法线细修。')
    shadow.source_correction.update(shadow.raw_texture,shadow.source_tangent_texture)
    shadow.curve_correction.update(shadow.raw_texture,shadow.curve_tangent_texture)
    light=host.shadow_preview_light(settings,settings.target_mesh)
    # Canonical RGB is encoded in its owning triangle's TBN. The presentation
    # raster may be a different size and is not an ownership map for writes.
    canonical_surface=getattr(shadow,'canonical_surface',None)
    if canonical_surface is None or getattr(canonical_surface,'closed',True):
        canonical_surface=compose.canonical_surface_reference(session,shadow.surface)
    # Recover view-projection from each packed brush matrix without letting
    # object scale or the normalized position-cache extent alter depth limits.
    from mathutils import Matrix
    decode=getattr(session,'position_decode_matrix',None)
    metric_object=getattr(op,'_obj',None) or getattr(settings,'target_mesh',None)
    world=metric_object.matrix_world if metric_object is not None else Matrix.Identity(4)
    local_to_world=world if decode is None else world@decode
    metric_key=tuple(float(value) for row in local_to_world for value in row)
    if getattr(session,'_shadow_metric_inverse_key',None)!=metric_key:
        session._shadow_metric_inverse=local_to_world.inverted_safe()
        session._shadow_metric_inverse_key=metric_key
    session._shadow_sculpt_state = dict(shadow=shadow,surface=canonical_surface,
        metric_inverse=session._shadow_metric_inverse,metric_world=world.copy(),
        inverse_reference=shadow.inverse_reference,
        reference_size=tuple(getattr(shadow, 'reference_size', (shadow.width, shadow.height))),
        field_size=(shadow.width, shadow.height), light=tuple(float(v) for v in light),
        threshold=float(settings.shadow_preview_threshold), absolute=int(shadow.absolute_canvas),
        depth=max(1.e-5, float(host._normal_detail_depth_factor(settings, op._normal_image))),
        influence=float(settings.groom_influence), native=True)
    return True


def prewarm(host, context, op):
    """Move first-stroke GPU work to workspace initialization.

    Shadow strokes used to compile their compute shader, freeze the structural
    residual and copy the complete canonical canvas into a new base texture on
    the first mouse press.  All of those operations are independent of the
    cursor position, so doing them here keeps the first visible stamp at the
    same latency as subsequent stamps.  Failure is deliberately propagated to
    the normal backend fallback path; no paint data is changed by this helper.
    """
    session = getattr(op, '_gpu_session', None)
    if session is None or getattr(session, 'closed', True):
        return False
    prepare(host, context, op, stroke_start=False)
    # Compile the mode-specific shader while Blender is still entering the
    # workspace instead of inside _stamp on the first click.  GFN's native
    # path has a different shader interface and must warm its own program;
    # compiling the exact-surface shader for it would only move the hitch.
    if getattr(session, '_shadow_sculpt_native', False):
        native_sculpt._shader(session)
    else:
        _shader(session)
        normal_surface._permission_donor_texture(session, _paint_surface(session))
        _physical_attachment_distance(session)
        _ensure_field_cache(session)
    # The screen-space shadow path creates its UV/visibility atlas lazily.
    # Allocate it now when an exact surface is available; update() still
    # receives the current view matrix for each stroke.
    state = getattr(session, '_shadow_sculpt_state', None) or {}
    shadow = state.get('shadow')
    if (getattr(session, '_shadow_screen_surface', None) is None
            and shadow is not None and getattr(shadow, 'surface', None) is not None):
        session._shadow_screen_surface = screen_surface.ScreenSurfaceMap(
            state['surface'], session.gpu_module)
    # Keep the base allocation resident, but defer its synchronization to the
    # first stroke's ROI.  A full-canvas copy here would merely move the hitch
    # from mouse-down to workspace entry and would become stale if a normal
    # brush edits the canvas before the first shadow stroke.
    if getattr(session, 'base_texture', None) is None:
        session.base_texture = paint._texture(
            session.gpu_module, session.width, session.height, 'RGBA32F')
    session._shadow_sculpt_base_ready = False
    return True


SOURCE = compose._SOURCE.split('void main()')[0] + paint._TIP_SOURCE + r'''
vec4 ref_sample(sampler2D tex, vec2 uv) {return sample_field(tex,reference_size,uv);}
vec3 canvas_reference_at(vec2 uv) {
 return safe_normalize(sample_field(canvas_reference_texture,reference_size,uv).rgb);
}
vec3 canvas_detail_at(vec2 uv) {
 vec3 detail=safe_normalize(sample_field(canonical_texture,image_size,uv).rgb*2.-1.);
 // Preserve the established v71 absolute-canvas amplitude convention.
 detail=safe_normalize(vec3(detail.xy*depth,detail.z));
 return absolute_canvas!=0?inverse_rnm(canvas_reference_at(uv),detail):detail;
}
vec3 encode_canvas_detail(vec3 detail,vec2 uv) {
 if(absolute_canvas!=0)detail=rnm(canvas_reference_at(uv),detail);
 return safe_normalize(vec3(detail.xy/depth,detail.z));
}
vec3 rotate_groom(vec3 n,vec4 g,float sign_value) {
 if(length(g.xy)<1.e-8 || g.w<1.e-7 || influence<=0.)return n;
 vec2 d=normalize(g.xy);vec3 axis=vec3(-d.y,d.x,0.);
 float a=clamp(g.w,0.,1.)*influence*1.0471975511965976*sign_value;
 return safe_normalize(n*cos(a)+cross(axis,n)*sin(a)+axis*dot(axis,n)*(1.-cos(a)));
}
vec3 composed_at(vec2 uv) {
 vec3 d=canvas_detail_at(uv);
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
 // Broad UV rectangles contain many pixels outside the screen brush. Reject
 // those before reading mask/freeze/tangent textures; the old ordering paid
 // for all of those reads even though the result was immediately `before`.
 if(weight<=0. || amount<=0.){imageStore(scratch_image,p,before);return;}
 weight*=allowed_at(uv);
 if(weight<=0.){imageStore(scratch_image,p,before);return;}
 float field=field_at(uv),desired=field;
 float step_px=clamp(radius*.10,1.,12.);
 vec2 step_uv=vec2(step_px)/vec2(image_size);
 if(mode==0) {
   vec2 delta=(center_pixel-previous_pixel)/vec2(image_size);
   desired=valid_field(uv-delta*reverse_value,field);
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
 target=encode_canvas_detail(target,uv);
 imageStore(scratch_image,p,vec4(target*.5+.5,before.a));
}
'''

# The geometry brush uses the same exact surface, continuous correction and
# patch decision as its live preview. Native GFN delegates to its v71 module.
BASELINE_ORACLE_SOURCE=SOURCE
_EXACT_BASIS = r'''
mat3 frame_at(vec2 uv) {
 mat3 frame;vec3 n;ivec2 donor;exact_surface(uv,frame,n,donor);return frame;
}
vec4 groom_at(vec2 uv) {
 vec4 groom=sample_reference_vector(groom_texture,uv);
 groom.xyz=transpose(frame_at(uv))*groom.xyz;return groom;
}
void surface_state_branches_at(vec2 uv,out mat3 frame,out vec3 base,out vec4 groom,out vec3 local_result,
                              out vec3 source,out vec3 curve,out vec3 detail,out bool patch_active) {
 frame=frame_at(uv);
 source=geometry_source!=0?corrected_surface_normal(uv,surface_source_correction):sample_reference_object(source_reference,uv);
 curve=geometry_source!=0?corrected_surface_normal(uv,surface_curve_correction):sample_reference_object(curve_reference,uv);
 source=transpose(frame)*source;curve=transpose(frame)*curve;
 detail=canvas_detail_at(uv);groom=groom_at(uv);
 vec3 source_result=rotate_groom(rnm(source,detail),groom,1.);
 vec3 curve_result=rotate_groom(rnm(curve,detail),groom,1.);
 vec4 field=sample_field(field_texture,textureSize(field_texture,0),uv);
 patch_active=field.a>.5;
 bool use_curve=patch_active && dot(frame*curve_result,light)>dot(frame*source_result,light);
 base=use_curve?curve:source;local_result=use_curve?curve_result:source_result;
}
void surface_state_at(vec2 uv,out mat3 frame,out vec3 base,out vec4 groom,out vec3 local_result) {
 vec3 source,curve,detail;bool patch_active;
 surface_state_branches_at(uv,frame,base,groom,local_result,source,curve,detail,patch_active);
}
vec3 base_at(vec2 uv) {
 mat3 frame;vec3 base,result;vec4 groom;surface_state_at(uv,frame,base,groom,result);return base;
}
vec3 composed_at(vec2 uv) {
 mat3 frame;vec3 base,result;vec4 groom;surface_state_at(uv,frame,base,groom,result);return result;
}
vec3 canonical_from_world(vec3 desired,vec2 uv) {
 mat3 frame;vec3 base,result;vec4 groom;surface_state_at(uv,frame,base,groom,result);
 vec3 target=safe_normalize(transpose(frame)*desired);
 target=rotate_groom(target,groom,-1.);
 target=inverse_rnm(base,target);
 return encode_canvas_detail(target,uv);
}
float surface_valid_at(vec2 uv) {
 ivec2 p=clamp(ivec2(uv*vec2(surface_size)),ivec2(0),surface_size-1);
 vec4 value=texelFetch(surface_geometry,p,0);
 return value.x>.5?1.:0.;
}
'''
_before=SOURCE.index('vec3 composed_at(vec2 uv) {')
_after=SOURCE.index('float dot_at(vec2 uv)',_before)
SOURCE=SOURCE[:_before]+_EXACT_BASIS+SOURCE[_after:]
SOURCE=surface_reference.GLSL_SOURCE+surface_reference.CORRECTION_GLSL_SOURCE+SOURCE
# The reader and writer share the canonical owner raster. Bilinear filtering
# encoded tangent vectors across different frames is never a valid normal mix.
SOURCE=SOURCE.replace('vec3 canvas_reference_at(vec2 uv) {',
    compose._CANONICAL_SOURCE.replace('canonical_geometry','surface_geometry')
    +'\nvec3 canvas_reference_at(vec2 uv) {',1)
SOURCE=SOURCE.replace('vec3 detail=safe_normalize(sample_field(canonical_texture,image_size,uv).rgb*2.-1.);',
    '''mat3 cf;vec3 cn;ivec2 cd;int ct;exact_surface(uv,cf,cn,cd,ct);
 vec2 canonical_point=clamp(uv*vec2(image_size)-.5,vec2(0),vec2(image_size-1));
 ivec2 canonical_pixel=ivec2(round(canonical_point));
 bool centered=dot(abs(canonical_point-vec2(canonical_pixel)),vec2(1))<1.e-5;
 // PRECOMPOSE reads every canonical texel directly, including owned gutter.
 // Projection selects the screen footprint/donor permissions, not a different
 // stored starting normal. Re-reading the boundary donor here would overwrite
 // a darker painted gutter with a brighter value during an expand stroke.
 vec3 detail=(centered && ct>=0 && int(texelFetch(surface_geometry,canonical_pixel,0).x)-1==ct)
     ? safe_normalize(texelFetch(canonical_texture,canonical_pixel,0).rgb*2.-1.)
     : canonical_detail_at(canonical_texture,image_size,uv,ct);''')
SOURCE=SOURCE.replace('return safe_normalize(sample_field(canvas_reference_texture,reference_size,uv).rgb);',
 'mat3 frame;vec3 normal;ivec2 donor;exact_surface(uv,frame,normal,donor);return transpose(frame)*sample_reference_object(canvas_reference_texture,uv);')
SOURCE=SOURCE.replace('step(.5,ref_sample(tangent_texture,uv).a)','surface_valid_at(uv)')
_WRITABLE = normal_surface.PERMISSION_DONOR_GLSL + r'''
bool sculpt_smooth_neighbors(int first,int second) {
 if(first<0||second<0)return false;
 if(first==second)return true;
 ivec2 size=imageSize(surface_smooth_edges);
 ivec3 neighbors=ivec3(imageLoad(surface_smooth_edges,ivec2(first%size.x,first/size.x)).xyz)-ivec3(1);
 return any(equal(neighbors,ivec3(second)));
}
vec2 sculpt_owned_uv(vec2 uv,int triangle) {
 ivec2 p=clamp(ivec2(uv*vec2(surface_size)),ivec2(0),surface_size-1);
 if(triangle<0||texelFetch(surface_geometry,p,0).y>=-.5)return uv;
 vec2 a=vec2(surface_record(triangle,0).w,surface_record(triangle,1).w);
 vec2 b=vec2(surface_record(triangle,2).w,surface_record(triangle,3).w);
 vec2 c=vec2(surface_record(triangle,4).w,surface_record(triangle,5).w);
 vec2 ab=b-a,bc=c-b,ca=a-c;
 vec2 qa=a+ab*clamp(dot(uv-a,ab)/max(dot(ab,ab),1.e-20),0.,1.);
 vec2 qb=b+bc*clamp(dot(uv-b,bc)/max(dot(bc,bc),1.e-20),0.,1.);
 vec2 qc=c+ca*clamp(dot(uv-c,ca)/max(dot(ca,ca),1.e-20),0.,1.);
 vec2 nearest=dot(uv-qa,uv-qa)<dot(uv-qb,uv-qb)?qa:qb;
 return dot(uv-qc,uv-qc)<dot(uv-nearest,uv-nearest)?qc:nearest;
}
float allowed_at(vec2 uv) {
 ivec2 p=clamp(ivec2(uv*vec2(image_size)),ivec2(0),image_size-1),donor=p;
 vec4 geometry=texelFetch(surface_geometry,p,0);int owner=int(geometry.x)-1;
 if(owner<0)return 0.;
 // A displayable gutter inherits the real boundary's selection/freeze state;
 // leaving it at the initial normal creates an immutable bright seam.
 if(geometry.y<-.5){
  // Conservative raster seeds extend .75px before the 2px gutter, so the
  // outermost padded texel can be three texels from interior coverage. Search
  // around its true boundary position, never around the padded texel itself.
  vec2 boundary=sculpt_owned_uv(uv,owner)*vec2(image_size);
  ivec2 center=clamp(ivec2(floor(boundary)),ivec2(0),image_size-1);
  float best=1.e30;
  for(int y=-2;y<=2;++y)for(int x=-2;x<=2;++x){
   ivec2 q=center+ivec2(x,y);
   if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,image_size)))continue;
   vec4 entry=texelFetch(surface_geometry,q,0);int other=int(entry.x)-1;
   if(entry.y<-.5||!sculpt_smooth_neighbors(owner,other))continue;
   vec2 delta=vec2(q)+.5-boundary;
   float distance=dot(delta,delta)+(other==owner?0.:25.);
   if(distance<best){best=distance;donor=q;}
  }
  if(best>1.e29 && !permission_fallback_donor(owner,donor))return 0.;
 }
 return clamp(texelFetch(mask_texture,donor,0).r,0.,1.)
     *(1.-clamp(texelFetch(freeze_texture,donor,0).r,0.,1.))
     *(all(equal(donor,p))?1.:(1.-clamp(texelFetch(freeze_texture,p,0).r,0.,1.)));
}
'''
_allowed_start=SOURCE.index('float allowed_at(vec2 uv) {')
_allowed_end=SOURCE.index('float valid_field',_allowed_start)
SOURCE=SOURCE[:_allowed_start]+_WRITABLE+'\n'+SOURCE[_allowed_end:]
SOURCE=SOURCE.replace('target=rotate_groom(target,ref_sample(groom_texture,uv),-1.);','target=rotate_groom(target,groom_at(uv),-1.);')
SOURCE=SOURCE.replace('target=inverse_rnm(ref_sample(base_texture,uv).rgb,target);','target=inverse_rnm(base_at(uv),target);')
SOURCE=SOURCE.replace('''vec3 target=safe_normalize(inverse(frame)*world_after);
 target=rotate_groom(target,groom_at(uv),-1.);
 target=inverse_rnm(base_at(uv),target);
 target=encode_canvas_detail(target,uv);''','vec3 target=canonical_from_world(world_after,uv);')

# Generic geometry transport uses the current canonical canvas for BOTH the
# source and destination. A presentation SDF can be one queued stamp behind;
# repeatedly combining that stale absolute target with fresh normals creates
# oscillating strips at high strength. Keep the GFN structural bridge as a
# frozen lighting residual, so its shape participates without stale SDF gain.
_TRANSPORT = r'''
int sculpt_surface_owner_at(vec2 uv) {
 ivec2 p=clamp(ivec2(uv*vec2(surface_size)),ivec2(0),surface_size-1);
 vec4 data=texelFetch(surface_geometry,p,0);
 return data.x<.5?-1:int(data.x)-1;
}
bool same_surface_chart(vec2 first,vec2 second) {
 int first_owner=sculpt_surface_owner_at(first),second_owner=sculpt_surface_owner_at(second);
 return first_owner>=0 && second_owner>=0
     && surface_triangle_surface_group(first_owner)==surface_triangle_surface_group(second_owner);
}
float sculpt_sample_field(ivec2 p,vec2 uv) {
 float tag=shadow_sample_metric.proximity.y;
 if(tag>0.){
  vec2 cached=imageLoad(sculpt_field_cache,p).xy;
  if(cached.y==tag)return cached.x;
 }
 return field_at(uv);
}
float current_field_sample(vec2 origin,vec2 query,float fallback) {
 if(any(lessThan(query,vec2(0)))||any(greaterThan(query,vec2(1))))return fallback;
 vec2 point=clamp(query*vec2(image_size)-.5,vec2(0),vec2(image_size-1));
 ivec2 a=ivec2(floor(point)),b=min(a+1,image_size-1);vec2 fraction=point-vec2(a);
 float result=0.,total=0.;
 for(int y=0;y<2;++y)for(int x=0;x<2;++x){
  ivec2 p=ivec2(x==0?a.x:b.x,y==0?a.y:b.y);vec2 uv=(vec2(p)+.5)/vec2(image_size);
  if(!same_surface_chart(origin,uv)||surface_valid_at(uv)<.5)continue;
  float weight=(x==0?1.-fraction.x:fraction.x)*(y==0?1.-fraction.y:fraction.y);
  result+=sculpt_sample_field(p,uv)*weight;total+=weight;
 }
 return total>1.e-8?result/total:fallback;
}
vec4 raw_screen_position_at(ivec2 p) {
 vec2 uv=(vec2(p)+.5)/vec2(image_size);
 ivec2 surface_pixel=clamp(ivec2(uv*vec2(surface_size)),ivec2(0),surface_size-1);
 vec4 geometry=texelFetch(surface_geometry,surface_pixel,0);vec3 exact_position;
 if(geometry.x>.5 && screen_surface_project(sculpt_owned_uv(uv,int(geometry.x)-1),int(geometry.x)-1,exact_position))return vec4(exact_position,1.);
 vec4 position=texelFetch(position_texture,p,0);
 vec4 clip=screen_clip.matrix*vec4(position.xyz,1.);
 return vec4((clip.xy/max(clip.w,1.e-8)*.5+.5)*screen_clip.size,clip.z/max(clip.w,1.e-8)*.5+.5,position.a);
}
bool screen_point_visible(vec4 point,int owner,bool same_owner) {
 vec2 uv;int triangle;float depth;
 if(point.w<.5||!screen_surface_lookup(point.xy,uv,triangle,depth))return false;
 if(same_owner){if(owner!=triangle)return false;}
 else if(surface_triangle_chart(owner)!=surface_triangle_chart(triangle)
         && !sculpt_smooth_neighbors(owner,triangle))return false;
 return abs(point.z-depth)<1.e-5;
}
bool sculpt_inside_triangle(vec2 uv,int triangle) {
 vec2 a=vec2(surface_record(triangle,0).w,surface_record(triangle,1).w);
 vec2 b=vec2(surface_record(triangle,2).w,surface_record(triangle,3).w);
 vec2 c=vec2(surface_record(triangle,4).w,surface_record(triangle,5).w);
 vec2 ab=b-a,ac=c-a,d=uv-a;float determinant=ab.x*ac.y-ab.y*ac.x;
 if(abs(determinant)<1.e-20)return false;
 vec2 weights=vec2(d.x*ac.y-d.y*ac.x,ab.x*d.y-ab.y*d.x)/determinant;
 return min(weights.x,weights.y)>=-1.e-6&&weights.x+weights.y<=1.000001;
}
float sculpt_brush_weight(vec2 pixel) {
 float radius=max(0.,screen_clip.radius-1.);
 float weight=tip_weight(pixel-screen_clip.center,radius,falloff);
 if(mirror_enabled!=0)weight=max(weight,tip_weight(pixel-mirror_screen_center,radius,falloff));
 return weight;
}
// A visible eye slit can sample a texel whose centre lies behind an eyelid.
// Test the texel's finite bilinear support, retaining exact owner and depth.
// This never grants permission to an unrelated or completely hidden layer.
vec4 supported_screen_position_at(ivec2 p) {
 vec4 center=raw_screen_position_at(p);
 int owner=int(texelFetch(surface_geometry,p,0).x)-1;
 if(owner<0)return vec4(center.xyz,0.);
 if(screen_point_visible(center,owner,false))return center;
 vec2 uv=(vec2(p)+.5)/vec2(image_size);vec4 best=vec4(center.xyz,0.);float distance=1.e30;
 for(int y=-1;y<=1;++y)for(int x=-1;x<=1;++x){
  if(x==0&&y==0)continue;
  vec2 query=uv+vec2(x,y)*.875/vec2(image_size);vec3 projected;
  if(!sculpt_inside_triangle(query,owner)||!screen_surface_project(query,owner,projected))continue;
  vec2 visible_uv;int visible;float depth;
  if(!screen_surface_lookup(projected.xy,visible_uv,visible,depth)||visible!=owner
     ||abs(projected.z-depth)>=1.e-5
     ||any(greaterThanEqual(abs(visible_uv*vec2(image_size)-(vec2(p)+.5)),vec2(1.)))
     ||sculpt_brush_weight(projected.xy)<=0.)continue;
  float squared=dot(projected.xy-center.xy,projected.xy-center.xy);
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
 float extent=screen_clip.radius*(int(screen_clip.tip.x)==1?max(1.,screen_clip.tip.z):1.);
 for(int mirrored=0;mirrored<2;++mirrored){
  if(mirrored!=0&&mirror_enabled==0)break;
  vec2 brush_center=mirrored==0?screen_clip.center:mirror_screen_center;
  vec2 clipped_low=max(vec2(0),max(low,brush_center-vec2(extent)));
  vec2 clipped_high=min(vec2(screen_size)-vec2(1),min(high,brush_center+vec2(extent)));
  if(any(greaterThan(clipped_low,clipped_high)))continue;
  ivec2 first=ivec2(floor(clipped_low)),last=ivec2(floor(clipped_high));
  for(int y=first.y;y<=last.y;++y)for(int x=first.x;x<=last.x;++x){
   vec2 pixel=vec2(x,y)+.5;
   if(tip_weight(pixel-brush_center,max(0.,screen_clip.radius-1.),falloff)<=0.)continue;
   vec2 visible_uv;int visible;float depth;
   if(!screen_surface_lookup(pixel,visible_uv,visible,depth)||visible!=owner
      ||any(greaterThanEqual(abs(visible_uv*vec2(image_size)-(vec2(p)+.5)),vec2(1.)))
      ||!sculpt_inside_triangle(visible_uv,owner))continue;
   vec3 projected;
   if(!screen_surface_project(visible_uv,owner,projected)||abs(projected.z-depth)>=1.e-5)continue;
   return vec4(projected,1.);
  }
 }
 return best;
}
// Only the current destination is cached. Transport's neighbouring texels
// cannot overwrite it, and repeated morphology taps reuse the same witness.
ivec2 sculpt_screen_pixel=ivec2(-1);
vec4 sculpt_screen_position=vec4(0);
bool sculpt_screen_ready=false;
vec4 screen_position_at(ivec2 p) {
 if(sculpt_screen_ready&&all(equal(p,sculpt_screen_pixel)))return sculpt_screen_position;
 return raw_screen_position_at(p);
}
float exact_screen_tip(ivec2 p,vec2 center,float r,float exponent) {
 vec4 point=screen_position_at(p);
 if(point.a<.5)return screen_tip(p,center,r,exponent);
 return tip_weight(point.xy-center,max(0.,r-1.),exponent);
}
bool screen_visible_at(ivec2 p) {
 if(screen_clip.enabled<.5)return true;
 if(sculpt_screen_ready&&all(equal(p,sculpt_screen_pixel)))return sculpt_screen_position.w>.5;
 vec4 projected=screen_position_at(p);vec2 uv;int triangle;float depth;
 if(projected.w<.5||!screen_surface_lookup(projected.xy,uv,triangle,depth))return false;
 int owner=int(texelFetch(surface_geometry,p,0).x)-1;
 if(surface_triangle_chart(owner)!=surface_triangle_chart(triangle)
    && !sculpt_smooth_neighbors(owner,triangle))return false;
 // Match normal painting's visibility tolerance. A .001 depth allowance can
 // reach the hidden eye/head layers in a long orthographic clip range.
 return abs(projected.z-depth)<1.e-5;
}
float sculpt_clip_reciprocal(vec2 pixel,int triangle) {
 if(triangle<0)return 0.;
 vec4 a=screen_triangle_record(triangle*5),b=screen_triangle_record(triangle*5+1),c=screen_triangle_record(triangle*5+2);
 vec2 ab=b.xy-a.xy,ac=c.xy-a.xy,d=pixel-a.xy;
 float determinant=ab.x*ac.y-ab.y*ac.x;
 if(abs(determinant)<1.e-10)return 0.;
 float wb=(d.x*ac.y-d.y*ac.x)/determinant,wc=(ab.x*d.y-ab.y*d.x)/determinant;
 // Reciprocal clip W is affine in screen barycentrics, unlike clip W.
 return max(0.,dot(vec3(1.-wb-wc,wb,wc),vec3(a.z,b.z,c.z)));
}
bool morphology_sample(ivec2 p,vec2 uv,ivec2 offset,float step_uv_px,float fallback,out float value) {
 vec2 source_uv;
 vec4 destination;float source_depth=0.;vec2 source_pixel=vec2(0);
 if(screen_clip.enabled>.5){
  destination=screen_position_at(p);int visible;
  float spacing=clamp(screen_clip.radius*.10,1.,12.);
  source_pixel=destination.xy+vec2(offset)*spacing;
  if(destination.w<.5 || !screen_surface_lookup(source_pixel,source_uv,visible,source_depth))return false;
 }else source_uv=uv+vec2(offset)*step_uv_px/vec2(image_size);
 if(any(lessThan(source_uv,vec2(0)))||any(greaterThanEqual(source_uv,vec2(1))))return false;
 if(allowed_at(source_uv)<=.001)return false;
 if(!same_surface_chart(uv,source_uv)){
  // Packed UV editing keeps its original surface-group isolation. In 3D a
  // detached eyebrow must also be able to borrow the adjacent visible face's
  // lighting: an entirely lit three-triangle brow has no dark seed of its own.
  if(screen_clip.enabled<.5)return false;
  // Compare depth separation in screen-pixel equivalents. Pure view-projection
  // removes distortion from object units, nonuniform scale and position-cache
  // encoding. A small physical attachment allowance also keeps a floating
  // eyebrow attached to its face while the artist zooms into that same gap.
  vec3 ndc=vec3(destination.xy/screen_clip.size*2.-1.,destination.z*2.-1.);
  // Subtract the row vectors before squaring. Expanding the square cancels
  // nearly equal values around 1 in distant perspective views and can round
  // the depth gradient to zero even for an ordinary visible facial layer.
  vec3 gradient_x=shadow_sample_metric.row_x.xyz-ndc.x*shadow_sample_metric.row_w.xyz;
  vec3 gradient_y=shadow_sample_metric.row_y.xyz-ndc.y*shadow_sample_metric.row_w.xyz;
  vec3 gradient_z=shadow_sample_metric.row_z.xyz-ndc.z*shadow_sample_metric.row_w.xyz;
  vec3 squared=vec3(dot(gradient_x,gradient_x),dot(gradient_y,gradient_y),dot(gradient_z,gradient_z));
  float pixel_metric=max(squared.x*screen_clip.size.x*screen_clip.size.x,
                         squared.y*screen_clip.size.y*screen_clip.size.y);
  float depth_per_pixel=sqrt(squared.z/max(pixel_metric,1.e-20));
  int owner=int(texelFetch(surface_geometry,p,0).x)-1;
  float reciprocal_w=sculpt_clip_reciprocal(destination.xy,owner);
  float attachment_depth=.5*sqrt(squared.z)*reciprocal_w*shadow_sample_metric.proximity.x;
  float tolerance=max(2.e-7,max(attachment_depth,2.*length(source_pixel-destination.xy)*depth_per_pixel));
  if(abs(source_depth-destination.z)>tolerance)return false;
 }
 value=current_field_sample(source_uv,source_uv,fallback);return true;
}
// Validate and sample the very same screen source once. The previous pair
// independently projected the destination and performed the identical lookup.
bool transported_field_at(ivec2 p,vec2 uv,float fallback,vec2 screen_delta,out float value) {
 value=fallback;
 if(screen_clip.enabled<.5){
  vec2 delta=(center_pixel-previous_pixel)/vec2(image_size);
  value=current_field_sample(uv,uv-delta*reverse_value,fallback);return true;
 }
 if(dot(screen_delta,screen_delta)<1.e-10)return true;
 vec4 projected=screen_position_at(p);vec2 source_uv;int triangle;float source_depth;
 if(projected.w<.5)return false;
 vec2 source_pixel=projected.xy-screen_delta*reverse_value;
 if(!screen_surface_lookup(source_pixel,source_uv,triangle,source_depth)
    ||surface_valid_at(source_uv)<=.5)return false;
 // Transport follows the source chart across packed UV seams. No destination
// fallback is inserted for an invalid source in the median.
 value=current_field_sample(source_uv,source_uv,fallback);return true;
}
// Median filtering the transported field removes isolated stale/invalid
// samples without blurring the entire toon boundary. The majority contour
// wins, so a drag pushes one connected edge instead of leaving small islands.
float coherent_drag_field(ivec2 p,vec2 uv,float fallback,vec2 screen_delta) {
 float values[9];int count=0;
 for(int y=-1;y<=1;++y)for(int x=-1;x<=1;++x){
  ivec2 q=p+ivec2(x,y);
  if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,image_size)))continue;
  vec2 q_uv=(vec2(q)+.5)/vec2(image_size);
  if(allowed_at(q_uv)<=.001 || surface_valid_at(q_uv)<.5)continue;
  float transported;
  if(!transported_field_at(q,q_uv,fallback,screen_delta,transported))continue;
  values[count++]=transported;
 }
 // A lone valid source is still better than the destination fallback: the
 // latter leaves a one-texel stationary island along the brush silhouette.
 if(count<=0)return fallback;
 for(int i=1;i<9;++i){
  if(i>=count)break;float value=values[i];int j=i-1;
  while(j>=0 && values[j]>value){values[j+1]=values[j];j--;}
  values[j+1]=value;
 }
 return values[count/2];
}
vec3 closest_unit_dot(vec3 before,vec3 direction,float target) {
 direction=safe_normalize(direction);target=clamp(target,-1.,1.);
 // Avoid subtracting nearly parallel vectors: the cancellation can put the
 // closest single-cap candidate outside its own cap in float32.
 vec3 lateral=cross(direction,cross(before,direction));
 if(length(lateral)<1.e-7)lateral=cross(direction,abs(direction.z)<.9?vec3(0,0,1):vec3(0,1,0));
 return safe_normalize(direction*target+normalize(lateral)*sqrt(max(0.,1.-target*target)));
}
void accept_dual_candidate(vec3 candidate,vec3 before,vec3 first,vec3 second,float target,
                           inout vec3 best,inout float score) {
 if(max(dot(candidate,first),dot(candidate,second))>target+2.e-6)return;
 float candidate_score=dot(candidate,before);
 if(candidate_score>score){best=candidate;score=candidate_score;}
}
// RNM and grooming are rotations on the detail sphere. A patch is the max
// of two linear lighting constraints there, so solving only its currently
// brighter branch can alternate branches instead of moving the shadow.
vec3 closest_dual_upper(vec3 before,vec3 first,vec3 second,float requested) {
 first=safe_normalize(first);second=safe_normalize(second);before=safe_normalize(before);
 vec3 sum=first+second;float length_sum=length(sum);
 vec3 cross_value=cross(first,second);float cross_length=length(cross_value);
 vec3 bisector=length_sum>1.e-7?sum/length_sum:vec3(0);
 // Float32 can round a near-antipodal pair's leading components to exactly
 // opposite values. Its naive sum then loses the small bisector component
 // that makes BOTH lighting dots equal. The cross-product form retains it.
 if(length_sum<.5&&cross_length>1.e-7)bisector=safe_normalize(cross(cross_value,first-second));
 vec3 best=length_sum>1.e-7?-bisector:closest_unit_dot(before,first,0.);
 float minimum=max(dot(first,best),dot(second,best));
 float target=clamp(max(requested,minimum),-1.,1.);
 float score=dot(best,before);
 if(max(dot(before,first),dot(before,second))<=target+2.e-6)return before;
 accept_dual_candidate(closest_unit_dot(before,first,target),before,first,second,target,best,score);
 accept_dual_candidate(closest_unit_dot(before,second,target),before,first,second,target,best,score);
 if(cross_length>1.e-7&&length_sum>1.e-7){
  float coefficient=.5*(dot(first,bisector)+dot(second,bisector));
  vec3 center=bisector*(target/max(coefficient,1.e-12));
  float remaining=1.-dot(center,center);
  if(remaining>=-2.e-6){
   vec3 side=cross_value/cross_length*sqrt(max(0.,remaining));
   accept_dual_candidate(safe_normalize(center+side),before,first,second,target,best,score);
   accept_dual_candidate(safe_normalize(center-side),before,first,second,target,best,score);
  }
 }
 return best;
}
'''
_start=SOURCE.index('float field_at(vec2 uv) {');_end=SOURCE.index('bool permission_fallback_donor',_start)
SOURCE=SOURCE[:_start]+'''float structural_residual_at(vec2 uv) {
 ivec2 size=imageSize(structural_residual);vec2 point=clamp(uv*vec2(size)-.5,vec2(0),vec2(size-1));
 ivec2 a=ivec2(floor(point)),b=min(a+1,size-1);vec2 f=point-vec2(a);
 return mix(mix(imageLoad(structural_residual,a).r,imageLoad(structural_residual,ivec2(b.x,a.y)).r,f.x),
            mix(imageLoad(structural_residual,ivec2(a.x,b.y)).r,imageLoad(structural_residual,b).r,f.x),f.y);
}
float field_at(vec2 uv) {return dot_at(uv)-threshold+structural_residual_at(uv);}
'''+SOURCE[_end:]
_TRANSPORT=screen_surface.EXACT_LOOKUP_GLSL+_TRANSPORT
SOURCE=SOURCE.replace('void main() {',_TRANSPORT+'\nvoid main() {',1)
SOURCE=SOURCE.replace('vec4 before=texelFetch(canonical_texture,p,0);',
 '''vec4 before=texelFetch(canonical_texture,p,0);
 float writable=allowed_at(uv);
 if(writable==0.){imageStore(scratch_image,p,before);return;}
 if(screen_clip.enabled>.5){sculpt_screen_pixel=p;sculpt_screen_position=supported_screen_position_at(p);sculpt_screen_ready=true;}''',1)
SOURCE=SOURCE.replace('weight*=allowed_at(uv);','weight*=writable;',1)
SOURCE=SOURCE.replace('vec2 delta=(center_pixel-previous_pixel)/vec2(image_size);\n   desired=valid_field(uv-delta*reverse_value,field);',
 '''desired=coherent_drag_field(p,uv,field,active_screen_delta);''')
SOURCE=SOURCE.replace('if(allowed_at(q)<=.001)continue;\n     float f=field_at(q);',
 'if(allowed_at(q)<=.001 || !same_surface_chart(uv,q))continue;\n     float f=current_field_sample(uv,q,field);')
SOURCE=SOURCE.replace('''vec2 q=uv+vec2(x,y)*step_uv;
     if(allowed_at(q)<=.001 || !same_surface_chart(uv,q))continue;
     float f=current_field_sample(uv,q,field);''',
 '''float f;
     if(!morphology_sample(p,uv,ivec2(x,y),step_px,field,f))continue;''')
_start=SOURCE.index(' if(native_field!=0) {',SOURCE.index('float field_delta=desired-field;'))
# Only remove the native SDF conversion. The shared stroke-weight and step
# limit declarations below it are also required by the exact-surface shader.
_end=SOURCE.index(' // Drag uses a bounded per-stamp motion',_start)
SOURCE=SOURCE[:_start]+SOURCE[_end:]
# Reuse the destination frame, selected base and grooming for the inverse
# solve. Four transported source taps stay independent and unchanged.
SOURCE=SOURCE.replace(' float field=field_at(uv),desired=field;',
 ' mat3 frame;vec3 selected_base,local_before,source_base,curve_base,detail_before;vec4 selected_groom;bool patch_active;surface_state_branches_at(uv,frame,selected_base,selected_groom,local_before,source_base,curve_base,detail_before,patch_active);\n vec3 world_before=safe_normalize(frame*local_before);float old_dot=dot(world_before,light);\n float field=old_dot-threshold+structural_residual_at(uv),desired=field;')
SOURCE=SOURCE.replace(' vec3 local_before=composed_at(uv);mat3 frame=frame_at(uv);\n vec3 world_before=safe_normalize(frame*local_before);\n float old_dot=dot(world_before,light);','')
SOURCE=SOURCE.replace('vec3 target=canonical_from_world(world_after,uv);',
 '''vec3 target=safe_normalize(transpose(frame)*world_after);target=rotate_groom(target,selected_groom,-1.);target=inverse_rnm(selected_base,target);
 if(mode==2 || (mode==1&&patch_active)){
  vec3 local_light=rotate_groom(safe_normalize(transpose(frame)*light),selected_groom,-1.);
  vec3 source_light=inverse_rnm(source_base,local_light);
  // Contract makes the main light reach the old selected target. If the
  // structural patch subsequently closes, the main light still preserves
  // the requested brighter result; no material/gate rule is frozen or altered.
  if(mode==2)target=closest_unit_dot(detail_before,source_light,old_dot+delta);
  else target=closest_dual_upper(detail_before,source_light,inverse_rnm(curve_base,local_light),old_dot+delta);
 }
 target=encode_canvas_detail(target,uv);''')
SOURCE=SOURCE.replace('if(screen_clip.enabled>.5)weight=min(weight,screen_tip(p,screen_clip.center,screen_clip.radius,falloff));',
 '''vec2 active_screen_delta=stroke_screen_delta;
 if(screen_clip.enabled>.5){
  weight=exact_screen_tip(p,screen_clip.center,screen_clip.radius,falloff);
  if(mirror_enabled!=0){
   float mirrored=exact_screen_tip(p,mirror_screen_center,screen_clip.radius,falloff);
   vec2 projected=screen_position_at(p).xy;
   vec2 separation=screen_clip.center-mirror_screen_center;float spacing=length(separation);
   if(spacing<1.e-6){active_screen_delta=(stroke_screen_delta+mirror_screen_delta)*.5;}
   else{
    vec2 axis=separation/spacing;float side=dot(projected-(screen_clip.center+mirror_screen_center)*.5,axis);
    float overlap=max(0.,screen_clip.radius-spacing*.5);
    float blend=overlap>1.e-5?smoothstep(-overlap,overlap,side):(side>=0.?1.:0.);
    if(mirrored<=0.)blend=1.;else if(weight<=0.)blend=0.;
    active_screen_delta=mix(mirror_screen_delta,stroke_screen_delta,blend);
    // Symmetric opposite velocities must not backtrace across their shared
    // centre: that exchanges the two fields every stamp and creates stripes.
    float movement=dot(active_screen_delta*reverse_value,axis);
    float origin_side=side-movement;
    if(side*origin_side<0.)active_screen_delta+=(side-movement)*reverse_value*axis;
   }
   weight=max(weight,mirrored);
  }
  if(!screen_visible_at(p))weight=0.;
 }
 // The screen footprint is exact. Pixels outside it can skip gutter donor,
 // mask/freeze and morphology work while retaining the original value.
 if(weight<=0. || amount<=0.){imageStore(scratch_image,p,before);return;}
''')

_NAMES=('canonical_texture','groom_texture','mask_texture','freeze_texture','field_texture',
        'canvas_reference_texture','position_texture','position_texture_secondary',
        'surface_geometry','surface_triangles','surface_reference_owners',
        'source_reference','curve_reference','surface_corner_groups',
        'surface_source_correction','surface_curve_correction')
_SURFACE_CONSTANTS=(('IVEC2','surface_size'),('INT','surface_table_width'),
        ('IVEC2','surface_reference_size'),('INT','surface_group_table_width'),
        ('INT','surface_correction_width'),('INT','geometry_source'))


def _freeze_residual(session,source):
    gpu=session.gpu_module;key=('residual_copy',id(gpu))
    shader=_CACHE.get(key)
    if shader is None:
        info=gpu.types.GPUShaderCreateInfo();info.local_group_size(8,8,1)
        info.sampler(0,'FLOAT_2D','source_texture')
        info.image(0,'R32F','FLOAT_2D','residual_image',qualifiers={'WRITE'})
        info.compute_source('void main(){ivec2 p=ivec2(gl_GlobalInvocationID.xy);if(any(greaterThanEqual(p,imageSize(residual_image))))return;imageStore(residual_image,p,texelFetch(source_texture,p,0));}')
        shader=gpu.shader.create_from_info(info);_CACHE[key]=shader
    texture=getattr(session,'_shadow_structural_residual',None)
    if texture is None or (texture.width,texture.height)!=(source.width,source.height):
        texture=paint._texture(gpu,source.width,source.height,'R32F')
    shader.bind();shader.uniform_sampler('source_texture',source);shader.image('residual_image',texture)
    gpu.compute.dispatch(shader,math.ceil(source.width/8),math.ceil(source.height/8),1)
    return texture


def _residual_texture(session):
    texture=getattr(session,'_shadow_structural_residual',None)
    if texture is None:
        texture=getattr(session,'_shadow_zero_residual',None)
        if texture is None:
            gpu=session.gpu_module
            texture=gpu.types.GPUTexture((1,1),format='R32F',data=gpu.types.Buffer('FLOAT',1,np.zeros(1,np.float32)))
            session._shadow_zero_residual=texture
    return texture


def _paint_surface(session):
    state=session._shadow_sculpt_state
    surface=state.get('surface')
    if surface is None or getattr(surface,'closed',True):
        shadow=state['shadow'];surface=getattr(shadow,'canonical_surface',None)
        if surface is None or getattr(surface,'closed',True):
            surface=compose.canonical_surface_reference(session,shadow.surface)
        state['surface']=surface
    return surface


def _bind_exact(shader,session):
    state=session._shadow_sculpt_state;shadow=state['shadow']
    surface=_paint_surface(session)
    permission_donors=normal_surface._permission_donor_texture(session,surface)
    direct=bool(getattr(shadow,'target',{}).get('nose_normal_shadow_atlas_active',False))
    shader.bind()
    for name,texture in (('canonical_texture',session.canonical_texture),
            ('groom_texture',shadow.groom_input),('mask_texture',session.mask_texture),
            ('freeze_texture',session.freeze_texture),('field_texture',shadow.evaluation_texture),
            ('canvas_reference_texture',state['inverse_reference']),
            ('source_reference',shadow.source_tangent_texture),('curve_reference',shadow.source_tangent_texture if direct else shadow.curve_tangent_texture)):
        shader.uniform_sampler(name,texture)
    surface.bind(shader)
    shader.image('surface_permission_donors',permission_donors)
    shader.image('surface_smooth_edges',normal_surface._smooth_edge_texture(session,surface))
    shadow.source_correction.bind(shader,'surface_source_correction')
    (shadow.source_correction if direct else shadow.curve_correction).bind(shader,'surface_curve_correction')
    shader.uniform_int('geometry_source',int(shadow.geometry_source))
    shader.image('structural_residual',_residual_texture(session))


def _shader(session):
    gpu=session.gpu_module;key=id(gpu)
    if key in _CACHE:return _CACHE[key]
    names=_NAMES
    constants=(('IVEC2','image_size'),('IVEC2','reference_size'),('IVEC2','bounds_origin'),
            ('IVEC2','bounds_extent'),('VEC2','center_pixel'),('VEC2','previous_pixel'),
            ('VEC2','stroke_screen_delta'),('VEC2','mirror_screen_center'),('VEC2','mirror_screen_delta'),('INT','mirror_enabled'),
            ('VEC3','light'),('FLOAT','radius'),('FLOAT','falloff'),('FLOAT','amount'),
            ('FLOAT','depth'),('FLOAT','influence'),('FLOAT','threshold'),('FLOAT','field_gain'),
            ('FLOAT','reverse_value'),('INT','absolute_canvas'),('INT','native_field'),('INT','mode'))+_SURFACE_CONSTANTS
    info=gpu.types.GPUShaderCreateInfo();info.local_group_size(paint.LOCAL_GROUP_SIZE,paint.LOCAL_GROUP_SIZE,1)
    info.typedef_source('struct ScreenClipData { mat4 matrix; vec2 center; vec2 size; float radius; float enabled; float pixel_tip; float padding; vec4 tip; };\nstruct ShadowSampleMetric { vec4 row_x; vec4 row_y; vec4 row_z; vec4 row_w; vec4 proximity; };')
    info.uniform_buf(0,'ScreenClipData','screen_clip')
    info.uniform_buf(1,'ShadowSampleMetric','shadow_sample_metric')
    for i,name in enumerate(names):info.sampler(i,'FLOAT_2D',name)
    info.image(0,'RGBA32F','FLOAT_2D','scratch_image',qualifiers={'WRITE'})
    info.image(1,'RGBA32F','FLOAT_2D','screen_surface_uv',qualifiers={'READ'})
    info.image(3,'RGBA32F','FLOAT_2D','screen_surface_triangles',qualifiers={'READ'})
    info.image(2,'R32F','FLOAT_2D','structural_residual',qualifiers={'READ'})
    info.image(4,'RGBA32F','FLOAT_2D','surface_smooth_edges',qualifiers={'READ'})
    info.image(5,'R32UI','UINT_2D','surface_permission_donors',qualifiers={'READ'})
    info.image(6,'RG32F','FLOAT_2D','sculpt_field_cache',qualifiers={'READ'})
    for kind,name in constants:info.push_constant(kind,name)
    info.compute_source(_runtime_shader_source(gpu));shader=gpu.shader.create_from_info(info)
    _CACHE[key]=shader;return shader


def _runtime_shader_source(gpu,source=None):
    """Keep nested exact-surface sampling out of the driver's code explosion.

    NVIDIA's OpenGL compiler otherwise aggressively inlines/unrolls the 3x3
    transport median and its nested bilinear surface queries. These hints keep
    the identical sample/filter instructions as loops and subroutines; they do
    not change the field, brush footprint or number of texture samples.
    Restrict vendor pragmas to the backend that implements them. Other vendors
    and backends keep the original source, including one-pixel canvas behavior.
    """
    source=SOURCE if source is None else source
    try:
        platform=gpu.platform
        nvidia_gl=('NVIDIA' in str(platform.vendor_get()).upper()
                   and str(platform.backend_type_get()).upper()=='OPENGL')
    except (AttributeError,RuntimeError):
        nvidia_gl=False
    if nvidia_gl:
        return '#pragma optionNV(unroll none)\n#pragma optionNV(inline none)\n'+source
    return source


def _field_cache_shader(session):
    gpu=session.gpu_module;key=('field_cache',id(gpu))
    if key in _CACHE:return _CACHE[key]
    names=tuple(name for name in _NAMES if name not in ('position_texture','position_texture_secondary'))
    source=SOURCE.split('void main()')[0].replace(paint._TIP_SOURCE,'').replace(_TRANSPORT,'')+r'''
void main(){
 ivec2 local=ivec2(gl_GlobalInvocationID.xy);
 if(any(greaterThanEqual(local,bounds_extent)))return;
 ivec2 p=bounds_origin+local;
 if(cache_tag==0.){imageStore(target_cache,p,vec4(0));return;}
 vec2 uv=(vec2(p)+.5)/vec2(image_size);
 float value=surface_valid_at(uv)<.5?0.:field_at(uv);
 imageStore(target_cache,p,vec4(value,cache_tag,0.,0.));
}
'''
    info=gpu.types.GPUShaderCreateInfo();info.local_group_size(paint.LOCAL_GROUP_SIZE,paint.LOCAL_GROUP_SIZE,1)
    for i,name in enumerate(names):info.sampler(i,'FLOAT_2D',name)
    info.image(0,'RG32F','FLOAT_2D','target_cache',qualifiers={'WRITE'})
    info.image(2,'R32F','FLOAT_2D','structural_residual',qualifiers={'READ'})
    info.image(4,'RGBA32F','FLOAT_2D','surface_smooth_edges',qualifiers={'READ'})
    info.image(5,'R32UI','UINT_2D','surface_permission_donors',qualifiers={'READ'})
    for kind,name in (('IVEC2','image_size'),('IVEC2','reference_size'),
            ('IVEC2','bounds_origin'),('IVEC2','bounds_extent'),('FLOAT','cache_tag'),
            ('VEC3','light'),('FLOAT','depth'),('FLOAT','influence'),('FLOAT','threshold'),
            ('FLOAT','field_gain'),('INT','absolute_canvas'),('INT','native_field'))+_SURFACE_CONSTANTS:info.push_constant(kind,name)
    info.compute_source(_runtime_shader_source(gpu,source));shader=gpu.shader.create_from_info(info)
    _CACHE[key]=shader;return shader


def _run_field_cache(session,texture,tag,rectangles):
    shader=_field_cache_shader(session);_bind_exact(shader,session)
    state=session._shadow_sculpt_state
    shader.image('target_cache',texture)
    shader.uniform_int('image_size',(session.width,session.height))
    shader.uniform_int('absolute_canvas',state['absolute'])
    for name,value in (('cache_tag',float(tag)),('light',state['light']),
            ('depth',state['depth']),('influence',state['influence']),('threshold',state['threshold'])):
        shader.uniform_float(name,value)
    for bounds in rectangles:
        shader.uniform_int('bounds_origin',bounds[:2]);shader.uniform_int('bounds_extent',paint._extent(bounds))
        session._dispatch(shader,bounds,'shadow_field_cache')


def _ensure_field_cache(session):
    size=(int(session.width),int(session.height))
    if getattr(session,'_shadow_field_cache_size',None)!=size or getattr(session,'_shadow_field_cache_texture',None) is None:
        texture=session.gpu_module.types.GPUTexture(size,format='RG32F')
        _run_field_cache(session,texture,0,[(0,0,*size)])
        session._shadow_field_cache_texture=texture;session._shadow_field_cache_size=size
        session._shadow_field_cache_epoch=0;session._shadow_field_cache_active_tag=0
    return session._shadow_field_cache_texture


def _prepare_field_cache(session,commands,atlas,rectangles):
    session._shadow_field_cache_active_tag=0
    primary=commands[0]
    if primary.mode not in MODES or float(primary.screen_radius)<80.:
        return False
    destination_area=sum(math.prod(paint._extent(bounds))for bounds in rectangles)
    if destination_area<16384:return False
    source=[]
    for command in commands:
        radius=float(command.screen_radius);center=tuple(float(v)for v in command.screen_center)
        halo=math.sqrt(2.)*min(12.,max(1.,radius*.1))+2.
        if command.mode=='SHADOW_DRAG':
            previous=getattr(command,'shadow_screen_previous',None)
            if previous is None:continue
            delta=(center[0]-float(previous[0]),center[1]-float(previous[1]))
            if delta[0]*delta[0]+delta[1]*delta[1]<1.e-10:continue
            reverse=-1. if command.shadow_reverse else 1.
            center=(center[0]-delta[0]*reverse,center[1]-delta[1]*reverse)
            # UV neighbours can project farther on a very thin triangle. They
            # remain exact through the tag-miss fallback instead of forcing a
            # full-atlas cache for an exceptional projection.
            halo=20.
        source.extend(normal_surface._brush_uv_bounds(atlas,center,radius+halo,session.width,session.height))
    source=screen_surface.union_bounds(source)
    if not source:return False
    area=sum(math.prod(paint._extent(bounds))for bounds in source)
    if area>4*destination_area:return False
    # Coalesce inexpensive gaps, while retaining an epoch tag so any tap not
    # covered by this conservative ROI recomputes the original exact field.
    envelope=(min(r[0] for r in source),min(r[1] for r in source),max(r[2] for r in source),max(r[3] for r in source))
    if len(source)>1 and math.prod(paint._extent(envelope))<=area*1.5:
        source=[envelope]
    texture=_ensure_field_cache(session)
    epoch=int(getattr(session,'_shadow_field_cache_epoch',0))+1
    if epoch>=16777216:
        _run_field_cache(session,texture,0,[(0,0,session.width,session.height)]);epoch=1
    _run_field_cache(session,texture,epoch,source)
    session._shadow_field_cache_epoch=epoch;session._shadow_field_cache_active_tag=epoch
    return True


def _coalesce_large_roi(rectangles, width, height, radius):
    """Reduce dispatch count for large brushes without changing covered pixels.

    Screen/visibility tests in the compute shader copy the canonical value for
    every texel outside the actual brush.  Therefore outward snapping to a
    coarser tile is an exact superset operation: gaps do extra no-op work but
    cannot change the canvas.  Only accept it when the extra texels are cheaper
    than thousands of tiny dispatches.
    """
    # Small shadow brushes can fragment across many UV islands too. The
    # compute shader already writes the untouched canonical value for pixels
    # outside the exact screen tip, so a conservative snapped superset is
    # result-preserving and avoids one dispatch/copy per island.
    if len(rectangles) < 12:
        return rectangles
    dimensions=(int(width),int(height));
    area=sum((int(r[2])-int(r[0]))*(int(r[3])-int(r[1])) for r in rectangles)
    if area<=0:return rectangles
    tile=64 if float(radius) < 80. else 256
    snapped=[]
    for x,y,xx,yy in rectangles:
        sx=max(0,(int(x)//tile)*tile); sy=max(0,(int(y)//tile)*tile)
        ex=min(dimensions[0],((int(xx)+tile-1)//tile)*tile)
        ey=min(dimensions[1],((int(yy)+tile-1)//tile)*tile)
        if ex>sx and ey>sy:snapped.append((sx,sy,ex,ey))
    merged=screen_surface.union_bounds(snapped)
    merged_area=sum((r[2]-r[0])*(r[3]-r[1]) for r in merged)
    # A coarse launch is worthwhile when it removes at least half of the
    # dispatches and does not inflate the exact ROI beyond 4x. The shader
    # still rejects every gap pixel, so this only trades idle arithmetic for
    # dispatch overhead on fragmented UV layouts.
    if len(merged)*2<=len(rectangles) and merged_area<=area*4:
        return merged
    return rectangles


def _physical_attachment_distance(session):
    """One-percent world extent, computed once per geometry/object transform."""
    state=session._shadow_sculpt_state;metadata=_paint_surface(session).metadata
    world=state.get('metric_world')
    world_values=np.eye(4,dtype=np.float64) if world is None else np.asarray(world,dtype=np.float64)
    key=(id(metadata),tuple(world_values.reshape(-1)))
    if getattr(session,'_shadow_attachment_key',None)!=key:
        extent=metadata.get('_shadow_attachment_local_extent')
        if extent is None:
            positions=np.asarray(metadata['positions'],dtype=np.float64).reshape(-1,3)
            extent=np.ptp(positions,axis=0) if len(positions) else np.zeros(3)
            metadata['_shadow_attachment_local_extent']=extent
        axes=world_values[:3,:3]*np.asarray(extent)[None,:]
        session._shadow_attachment_distance=.01*float(np.sqrt(np.sum(axes*axes,axis=0)).max())
        session._shadow_attachment_key=key
    return session._shadow_attachment_distance


def _bind_sample_metric(shader,session,command):
    """Camera-space depth per pixel, cached across stamps in an unchanged view."""
    from mathutils import Matrix
    matrix=getattr(command,'screen_matrix',None)
    matrix=Matrix.Identity(4) if matrix is None else matrix
    inverse=session._shadow_sculpt_state.get('metric_inverse')
    # Low-level GPU callers have no Blender object transform; their packed
    # matrix still includes the optional normalized position-cache decode.
    if inverse is None:
        decode=getattr(session,'position_decode_matrix',None)
        if decode is not None:
            decode_key=tuple(float(value) for row in decode for value in row)
            if getattr(session,'_shadow_metric_decode_key',None)!=decode_key:
                session._shadow_metric_decode_inverse=decode.inverted_safe()
                session._shadow_metric_decode_key=decode_key
            inverse=session._shadow_metric_decode_inverse
    attachment_distance=_physical_attachment_distance(session)
    cache_tag=float(getattr(session,'_shadow_field_cache_active_tag',0))
    key=(tuple(float(value) for row in matrix for value in row),
         None if inverse is None else tuple(float(value) for row in inverse for value in row),attachment_distance,cache_tag)
    if getattr(session,'_shadow_sample_metric_key',None)!=key:
        view_projection=matrix if inverse is None else matrix@inverse
        packed=np.concatenate((np.asarray(view_projection,dtype=np.float32).reshape(-1),
                               np.asarray((attachment_distance,cache_tag,0.,0.),dtype=np.float32)))
        gpu=session.gpu_module;buffer=gpu.types.Buffer('FLOAT',20,packed)
        metric=getattr(session,'_shadow_sample_metric_ubo',None)
        if metric is None:session._shadow_sample_metric_ubo=gpu.types.GPUUniformBuf(buffer)
        else:metric.update(buffer)
        session._shadow_sample_metric_key=key
    shader.uniform_block('shadow_sample_metric',session._shadow_sample_metric_ubo)


def _bind_stamp(session,command):
    cache_texture=_ensure_field_cache(session)
    state=session._shadow_sculpt_state;shader=_shader(session);shader.bind()
    shadow=state['shadow'];native=state['native'] and getattr(shadow,'field_texture',None) is not None
    _bind_exact(shader,session)
    paint._bind_screen_clip(shader,session,command)
    _bind_sample_metric(shader,session,command)
    shader.image('scratch_image',session.scratch_texture)
    shader.image('sculpt_field_cache',cache_texture)
    atlas=getattr(session,'_shadow_screen_surface',None)
    shader.image('screen_surface_uv',atlas.texture if atlas is not None and atlas.texture is not None else session.canonical_texture)
    shader.image('screen_surface_triangles',atlas.lookup_texture if atlas is not None and atlas.lookup_texture is not None else session.canonical_texture)
    for name,value in [('image_size',(session.width,session.height)),
        ('absolute_canvas',state['absolute'])]:shader.uniform_int(name,value)
    mode=MODES.index(command.mode)
    if command.shadow_reverse and mode in (1,2):mode=3-mode
    shader.uniform_int('mode',mode)
    shader.uniform_int('mirror_enabled',int(state.get('mirror_enabled',False)))
    for name,value in [('center_pixel',paint._pixel_uv(command.center_uv,session.width,session.height)),
        ('previous_pixel',paint._pixel_uv(command.previous_uv or command.center_uv,session.width,session.height)),
        ('stroke_screen_delta',state.get('screen_delta',(0.,0.))),
        ('mirror_screen_center',state.get('mirror_center',(0.,0.))),('mirror_screen_delta',state.get('mirror_delta',(0.,0.))),
        ('light',state['light']),('radius',command.radius),('falloff',command.falloff),
        ('amount',max(0.,command.strength*command.pressure)),('depth',state['depth']),
        ('influence',state['influence']),('threshold',state['threshold']),
        ('reverse_value',-1. if command.shadow_reverse else 1.)]:shader.uniform_float(name,value)
    return shader


def _stamp_rectangles(session,command,rectangles):
    if not rectangles:return
    shader=_bind_stamp(session,command)
    for bounds in rectangles:
        shader.uniform_int('bounds_origin',bounds[:2]);shader.uniform_int('bounds_extent',paint._extent(bounds))
        session._dispatch(shader,bounds,'shadow_sculpt')


def _stamp(session,command,bounds):
    # Preserve the single-rectangle interface used by the idle prewarm path.
    _stamp_rectangles(session,command,(bounds,))


def _commit_stamp(session,bounds):
    session._copy(session.scratch_texture,session.canonical_texture,bounds,target_origin=bounds[:2],label='shadow_canonical')
    session._copy(session.canonical_texture,session.base_texture,bounds,target_origin=bounds[:2],label='shadow_rebase')
    if getattr(session,'_defer_display_copy',False):
        session._deferred_display_bounds=paint._merge_bounds(session._deferred_display_bounds,bounds)
    else:
        session._copy(session.canonical_texture,session.display_texture,bounds,target_origin=bounds[:2],shader_name='display_copy',label='shadow_display')


def _apply_stroke_impl(session,command):
    if getattr(session,'_shadow_sculpt_native',False):
        return native_sculpt.apply_stroke(session,command)
    if not getattr(session,'_shadow_sculpt_state',None):
        raise paint.GPUNormalPaintError('阴影塑形 GPU 灯光参考尚未准备')
    # Undo retains immutable bases. Allocate once per stroke, never mutate a base
    # referenced by the previous journal entry; subsequent height tools use this baseline.
    # ``prewarm`` owns the full-canvas snapshot.  If it was not possible (for
    # example a caller created a low-level session directly), retain the lazy
    # fallback, but do not duplicate the snapshot for every stroke start.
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
        # The base is synchronized below for the actual stamp ROI.  Keeping
        # this flag false until then also handles a normal-paint edit made
        # after workspace prewarm without copying the whole canvas again.
    session._shadow_field_cache_active_tag=0
    commands=[paint._primary_advanced_command(command)]
    if command.mirrored_uv is not None:
        mirrored=paint._mirrored_advanced_command(command)
        if getattr(command,'shadow_mirrored_screen_center',None) is not None:
            mirrored.screen_matrix=command.screen_matrix;mirrored.screen_size=command.screen_size
            mirrored.screen_radius=command.screen_radius
            mirrored.screen_center=command.shadow_mirrored_screen_center
            mirrored.shadow_screen_previous=getattr(command,'shadow_mirrored_screen_previous',None)
        commands.append(mirrored)
    dirty=None;counts=[]
    state=session._shadow_sculpt_state
    state['mirror_enabled']=False
    atlas=getattr(session,'_shadow_screen_surface',None)
    surface=_paint_surface(session)
    if (atlas is None or getattr(atlas,'metadata',None) is not surface.metadata) and paint._batch_screen_state(command):
        if atlas is not None:atlas.close()
        atlas=screen_surface.ScreenSurfaceMap(surface,session.gpu_module)
        session._shadow_screen_surface=atlas
    screen_commands=all(paint._batch_screen_state(item)for item in commands)
    def screen_delta(item):
        previous=getattr(item,'shadow_screen_previous',None)
        current=getattr(item,'screen_center',None)
        return (0.,0.) if previous is None or current is None else (float(current[0])-previous[0],float(current[1])-previous[1])
    if screen_commands:
        primary=commands[0]
        atlas.update(primary.screen_matrix,primary.screen_size,getattr(session,'position_decode_matrix',None))
        state['screen_delta']=screen_delta(primary)
        rectangles=[]
        for item in commands:
            # Use the GPU-footprint broad phase for large screen brushes.  It
            # clips only UV triangles whose conservative AABB would span a
            # large part of the atlas, while retaining the exact screen-space
            # visibility test in the compute shader.  This keeps the result
            # identical but prevents one large UV island from expanding every
            # stamp into a full-canvas dispatch.
            region=atlas.brush_uv_bounds(item.screen_center,item.screen_radius,
                                         session.width,session.height,
                                         gpu_footprint=True)
            counts.append(sum(math.prod(paint._extent(bounds))for bounds in region))
            rectangles.extend(region)
        if len(commands)>1:
            state['mirror_enabled']=True;state['mirror_center']=tuple(commands[1].screen_center)
            state['mirror_delta']=screen_delta(commands[1])
        rectangles=screen_surface.union_bounds(rectangles)
        rectangles=_coalesce_large_roi(rectangles,session.width,session.height,primary.screen_radius)
        if base_sync_pending:
            for bounds in rectangles:
                session._copy(session.canonical_texture,session.base_texture,bounds,
                              target_origin=bounds[:2],label='shadow_base_roi')
            base_sync_pending=False
            session._shadow_sculpt_base_ready=True
        # One shader chooses the stronger of overlapping mirrored brush tips.
        # Both sides and every chart read the same pre-stamp canonical image.
        _prepare_field_cache(session,commands,atlas,rectangles)
        _stamp_rectangles(session,primary,rectangles)
        for bounds in rectangles:
            _commit_stamp(session,bounds);dirty=paint._merge_bounds(dirty,bounds)
    else:
        pending=[]
        for item in commands:
            state['screen_delta']=screen_delta(item)
            if paint._batch_screen_state(item):
                atlas.update(item.screen_matrix,item.screen_size,getattr(session,'position_decode_matrix',None))
                rectangles=atlas.brush_uv_bounds(item.screen_center,item.screen_radius,
                                                 session.width,session.height,
                                                 gpu_footprint=True)
            else:
                bounds=paint._stamp_bounds(session.width,session.height,item.center_uv,None,item.radius)
                rectangles=[] if bounds is None else [bounds]
            rectangles=_coalesce_large_roi(rectangles,session.width,session.height,item.screen_radius)
            pending.append((item,rectangles))
        if base_sync_pending:
            for _item,rectangles in pending:
                for bounds in rectangles:
                    session._copy(session.canonical_texture,session.base_texture,bounds,
                                  target_origin=bounds[:2],label='shadow_base_roi')
            base_sync_pending=False
            session._shadow_sculpt_base_ready=True
        for item,rectangles in pending:
            _stamp_rectangles(session,item,rectangles)
            for bounds in rectangles:
                _commit_stamp(session,bounds);dirty=paint._merge_bounds(dirty,bounds)
            counts.append(sum(math.prod(paint._extent(bounds))for bounds in rectangles))
    current=getattr(command,'screen_center',None)
    session._shadow_sculpt_previous_screen=None if current is None else tuple(current)
    session.last_brush_bounds=dirty;session.dirty_bounds=paint._merge_bounds(session.dirty_bounds,dirty)
    session._shadow_field_cache_active_tag=0
    return paint.StrokeResult(dirty,counts[0],counts[1] if len(counts)>1 else 0,dirty is not None)


def apply_stroke(session, command):
    """Apply one shadow dab while coalescing the presentation copy.

    Canonical and rebase copies remain per exact ROI, but the display texture
    only needs the union of those ROIs.  Deferring that third copy removes a
    dispatch and a synchronization point for every UV island without changing
    the edited canvas or its undo data.
    """
    already_deferred = bool(getattr(session, '_defer_display_copy', False))
    previous_bounds = getattr(session, '_deferred_display_bounds', None)
    if already_deferred:
        return _apply_stroke_impl(session, command)
    session._defer_display_copy = True
    session._deferred_display_bounds = None
    try:
        result = _apply_stroke_impl(session, command)
        display_bounds = getattr(session, '_deferred_display_bounds', None)
    finally:
        session._defer_display_copy = False
        session._deferred_display_bounds = previous_bounds
    if display_bounds is not None:
        session._copy(session.canonical_texture, session.display_texture,
                      display_bounds, target_origin=display_bounds[:2],
                      shader_name='display_copy', label='shadow_display_batch')
    return result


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
    if getattr(session,'_shadow_sculpt_native',False):
        return native_sculpt.debug_field(session,size)
    state=session._shadow_sculpt_state;gpu=session.gpu_module
    names=tuple(name for name in _NAMES if name not in ('position_texture','position_texture_secondary'))
    source=SOURCE.split('void main()')[0].replace(paint._TIP_SOURCE,'').replace(_TRANSPORT,'')+r'''
void main(){ivec2 p=ivec2(gl_GlobalInvocationID.xy);if(any(greaterThanEqual(p,output_size)))return;
 vec2 uv=(vec2(p)+.5)/vec2(output_size);
 imageStore(target_image,p,vec4(dot_at(uv)-threshold,field_at(uv),surface_valid_at(uv),1.));}
'''
    info=gpu.types.GPUShaderCreateInfo();info.local_group_size(8,8,1)
    for i,name in enumerate(names):info.sampler(i,'FLOAT_2D',name)
    info.image(0,'RGBA32F','FLOAT_2D','target_image',qualifiers={'WRITE'})
    info.image(2,'R32F','FLOAT_2D','structural_residual',qualifiers={'READ'})
    info.image(4,'RGBA32F','FLOAT_2D','surface_smooth_edges',qualifiers={'READ'})
    info.image(5,'R32UI','UINT_2D','surface_permission_donors',qualifiers={'READ'})
    for kind,name in (('IVEC2','image_size'),('IVEC2','reference_size'),('IVEC2','output_size'),
            ('VEC3','light'),('FLOAT','depth'),('FLOAT','influence'),('FLOAT','threshold'),
            ('FLOAT','field_gain'),('INT','absolute_canvas'),('INT','native_field'))+_SURFACE_CONSTANTS:info.push_constant(kind,name)
    info.compute_source(source);shader=gpu.shader.create_from_info(info)
    output=paint._texture(gpu,size,size,'RGBA32F');shadow=state['shadow']
    native=state['native'] and getattr(shadow,'field_texture',None)is not None
    shader.bind()
    _bind_exact(shader,session)
    for n,v in [('image_size',(session.width,session.height)),
                ('output_size',(size,size)),('absolute_canvas',state['absolute'])]:shader.uniform_int(n,v)
    for n,v in [('light',state['light']),('depth',state['depth']),('influence',state['influence']),
                ('threshold',state['threshold'])]:shader.uniform_float(n,v)
    shader.image('target_image',output);gpu.compute.dispatch(shader,math.ceil(size/8),math.ceil(size/8),1)
    return np.asarray(output.read(),dtype=np.float32).reshape(size,size,4).copy()
