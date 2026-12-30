"""SDF shape presentation, with an explicit normal preview and editable delta.

Images are persistent generation resources named by metadata['material'].
Presentation sessions borrow them; they never delete another session's images.
"""
import json
import math
import hashlib
import sys
import bpy
import numpy as np
from .nose_toon_normal_baker_shadow_atlas_material import (
    SAMPLE_PURITY_EPS, DECODED_MONOTONE_FADE, backlight_gate)

SOURCE_KEY='nose_normal_shadow_atlas_source'
ACTIVE_KEY='nose_normal_shadow_atlas_active'
MODE_PROPERTY='shadow_atlas_preview_mode'
MANIFEST_KEY='material'
_CACHE={}
_STAGED={}
CONTINUOUS_CHART_SCHEMA='GEOMETRIC_XY_CONTINUOUS_SHADOW_CHART_V5'
CHART_ATTRIBUTES=('NNT_SDFChartR','NNT_SDFChartL')


def _stage_image(kind,pixels,created):
    pixels=np.ascontiguousarray(pixels,dtype=np.float32)
    if kind in {'MapR','MapL'} and not np.isfinite(pixels).all():
        pixels=pixels.copy();pixels[~np.isfinite(pixels)]=0.
    if pixels.ndim!=3 or pixels.shape[2]!=4:raise ValueError('SDF resource must be H x W x RGBA')
    height,width=pixels.shape[:2]
    digest=hashlib.sha256();digest.update(kind.encode());digest.update(str(pixels.shape).encode());digest.update(memoryview(pixels).cast('B'))
    identity=digest.hexdigest();name='NNT_SDF119_'+kind+'_'+identity[:20]
    image=bpy.data.images.get(name)
    if image is not None and image.get('nnt_sdf119_content_sha256')==identity and tuple(image.size)==(width,height):return image
    image=bpy.data.images.new(name,width=width,height=height,alpha=True,float_buffer=True,is_data=True)
    created.append(image)
    image.colorspace_settings.name='Non-Color';image.alpha_mode='CHANNEL_PACKED';image.use_half_precision=False
    image.file_format='OPEN_EXR';image['nnt_sdf119_resource_kind']=kind;image['nnt_sdf119_content_sha256']=identity
    image.pixels.foreach_set(pixels.reshape(-1));image.update();image.pack()
    return image


def _freeze_snapshot(freeze_mask,shape):
    """Pack the generation-time protection mask once, never during redraw."""
    if freeze_mask is None:return None,0
    mask=np.asarray(freeze_mask,np.float32)
    if mask.shape!=tuple(shape) or not np.isfinite(mask).all():
        raise ValueError('冻结保护图与法线绘制画布不一致。')
    mask=np.clip(mask,0.,1.)
    nonzero=int(np.count_nonzero(mask>0.))
    if not nonzero:return None,0
    rgba=np.ones(mask.shape+(4,),np.float32)
    rgba[:,:,:3]=mask[:,:,None]
    return rgba,nonzero


def stage(payload,baseline_rgba,*,freeze_mask=None,freeze_uv_map=''):
    """Create/reuse immutable images; caller commits metadata transactionally.

    payload contains atlas_rgba, rects_px, frame_channels, angles_deg and
    canonical map_right/map_left RGBA. Maps and baseline store triangle+1 in A.
    """
    staged={'created':[],'images':{},'committed':False}
    _STAGED[id(staged)]=staged
    try:
        for key,kind,pixels in (
            ('source_distance_image','Source',payload['atlas_rgba']),
            ('map_right_image','MapR',payload['map_right']),
            ('map_left_image','MapL',payload['map_left']),
            ('baseline_image','Baseline',baseline_rgba)):
            staged['images'][key]=_stage_image(kind,pixels,staged['created'])
        freeze_rgba,freeze_nonzero=_freeze_snapshot(freeze_mask,np.asarray(baseline_rgba).shape[:2])
        if freeze_rgba is not None:
            staged['images']['freeze_mask_image']=_stage_image('Freeze',freeze_rgba,staged['created'])
        staged['manifest']=dict(kind='SDF_ATLAS_BIDIRECTIONAL',policy='SHARED_POSITIVE_ENDPOINTS',
            **{key:image.name for key,image in staged['images'].items()},
            angles_deg=[float(x) for x in payload['angles_deg']],
            rects_px=[[int(x) for x in rect] for rect in payload['rects_px']],
            frame_channels=[int(x) for x in payload['frame_channels']],
            source_uv_origin='TOP',normal_edit_mode='BASELINE_LIGHTING_DELTA',
            source_sample_convention='ENDPOINT_PIXEL_CENTERS',
            decoding='SPATIAL_RG_BILINEAR_THEN_INVERSE_SMOOTHSTEP',
            initial_transition=payload.get('initial_transition','DISTANCE_MORPH'),
            terminal_transition=payload.get('terminal_transition','DISTANCE_MORPH'),
            freeze_nonzero_pixels=freeze_nonzero,
            freeze_mask_policy='GENERATION_PAINT_UV_SNAPSHOT',freeze_uv_map=str(freeze_uv_map),
            normal_export_limitation='SDF shape shading requires the atlas material; the exported normal alone is an approximation.')
        return staged
    except Exception:
        cleanup(staged);raise


def commit(staged):
    for image in staged['images'].values():
        image.use_fake_user=True
    staged['committed']=True
    _STAGED.pop(id(staged),None)


def rebaseline(staged,rgba):
    if staged.get('committed'):raise ValueError('Cannot replace a committed SDF baseline')
    previous=staged['images']['baseline_image']
    replacement=_stage_image('Baseline',rgba,staged['created'])
    staged['images']['baseline_image']=replacement
    staged['manifest']['baseline_image']=replacement.name
    if replacement is not previous and previous in staged['created'] and not previous.use_fake_user:
        staged['created'].remove(previous);bpy.data.images.remove(previous,do_unlink=True)
    return replacement


def cleanup(staged):
    if not staged:return
    _STAGED.pop(id(staged),None)
    if staged.get('committed'):return
    for image in staged.get('created',()):
        try:
            if not image.use_fake_user:bpy.data.images.remove(image,do_unlink=True)
        except ReferenceError:pass
    staged['created']=[]


def retire_unreferenced(host=None,*,operators=()):
    """Retire only our images outside object metadata and live undo history.

    Raw session records are inspected without pruning/releasing them, so this
    is safe when called by undo._release. Uncommitted staged images are pinned.
    """
    referenced=set()
    keys=('source_distance_image','map_right_image','map_left_image','baseline_image','freeze_mask_image')
    def metadata(raw):
        if isinstance(raw,str):
            try:raw=json.loads(raw)
            except (ValueError,TypeError):return
        if not isinstance(raw,dict):return
        manifest=raw.get(MANIFEST_KEY,{})
        if isinstance(manifest,dict):referenced.update(manifest[k] for k in keys if isinstance(manifest.get(k),str))
    for obj in bpy.data.objects:metadata(obj.get(SOURCE_KEY))
    for staged in _STAGED.values():referenced.update(image.name for image in staged.get('images',{}).values())
    if host is None:host=sys.modules.get(__package__)
    active=list(operators)
    for record in getattr(host,'_normal_detail_paint_sessions',{}).values():
        if isinstance(record,dict) and record.get('live') and record.get('operator') is not None:active.append(record['operator'])
    seen=set()
    for op in active:
        if id(op) in seen:continue
        seen.add(id(op));journal=getattr(op,'_detail_undo_journal',None)
        if not isinstance(journal,dict):continue
        entries=list(journal.get('undo',()))+list(journal.get('redo',()))
        if journal.get('pending') is not None:entries.append(journal['pending'])
        for entry in entries:
            if not isinstance(entry,dict):continue
            state=entry.get('atlas_state',{})
            if isinstance(state,dict):metadata(state.get('properties',{}).get(SOURCE_KEY))
    # Unrelated user material nodes are references too. Our scoped nodes can
    # hold a retired binding after switching to normal preview; those are safe
    # to unlink once their object metadata/history no longer names the image.
    for material in bpy.data.materials:
        if not material.node_tree:continue
        for node in material.node_tree.nodes:
            if node.bl_idname=='ShaderNodeTexImage' and node.image is not None:
                if not (node.name.startswith('NNT_Fragment_SDF119') or node.name.startswith('NNT_Fragment_Surface117Baseline')):
                    referenced.add(node.image.name)
    deleted=[]
    for image in tuple(bpy.data.images):
        if (image.name.startswith('NNT_SDF119_') and image.get('nnt_sdf119_resource_kind') in {'Source','MapR','MapL','Baseline','Freeze'}
                and image.name not in referenced):
            deleted.append(image.name);image.use_fake_user=False;bpy.data.images.remove(image,do_unlink=True)
    if deleted:clear_cache()
    return dict(deleted=deleted,referenced_count=len(referenced))


def clear_cache(owner=None):
    if owner is None:_CACHE.clear()
    else:_CACHE.pop(owner.as_pointer(),None)


def resources(session):
    owner=session.target
    if not owner.get(ACTIVE_KEY,False):return None
    raw=owner.get(SOURCE_KEY,'')
    pointer=owner.as_pointer();cached=_CACHE.get(pointer)
    if cached is None or cached['raw']!=raw:
        try:
            metadata=json.loads(raw);manifest=metadata.get(MANIFEST_KEY)
            if not isinstance(manifest,dict):return None
            metrics=metadata.get('material_source_metrics',{})
            # Old v119 resources contain the detached UV islands that cause
            # the reported cheek/forehead fragments. They remain available
            # for undo, but are never bound to the live SDF preview again.
            chart=manifest.get('continuous_chart')
            continuous=(isinstance(chart,dict) and chart.get('schema')==CONTINUOUS_CHART_SCHEMA)
            cleanup_ready=continuous or (isinstance(metrics,dict)
                           and metrics.get('artifact_filter')=='BOUNDARY_SMALL_COMPONENTS'
                           and metrics.get('detached_component_filter')=='SMALL_VALID_CHART_COMPONENTS'
                           and int(metrics.get('detached_component_threshold',0))>=128)
            cached={'raw':raw,'manifest':manifest,'basis':metadata['alignment']['basis'],
                    'cleanup_ready':cleanup_ready,
                    'continuous_chart_hash':hashlib.sha256(json.dumps(chart,sort_keys=True,separators=(',',':')).encode()).hexdigest() if continuous else None}
        except (ValueError,KeyError,TypeError):return None
        _CACHE[pointer]=cached
    manifest=cached['manifest'];images={}
    for key in ('source_distance_image','map_right_image','map_left_image','baseline_image'):
        image=bpy.data.images.get(manifest.get(key,''))
        if image is None:return None
        images[key]=image
    if manifest.get('freeze_mask_image'):
        image=bpy.data.images.get(manifest['freeze_mask_image'])
        if image is None:return None
        images['freeze_mask_image']=image
    angles=manifest.get('angles_deg',());rects=manifest.get('rects_px',())
    if len(angles)<2 or len(rects)!=len(angles):return None
    return dict(cached,images=images)


def state(session,settings=None):
    resource=resources(session)
    if resource is None:return None
    if not resource.get('cleanup_ready',False):return None
    controls=getattr(session.context.scene,'nose_shadow_atlas',None)
    if getattr(controls,MODE_PROPERTY,'SDF_SHAPE')!='SDF_SHAPE':return None
    basis=resource['basis'];light=session.light
    x=sum(float(light[j])*float(basis[j][0]) for j in range(3))
    z=sum(float(light[j])*float(basis[j][2]) for j in range(3))
    angle=math.degrees(math.atan2(-x,z));absolute=abs(angle)
    if angle<0. and not resource['manifest'].get('mirror',True):return None
    angles=resource['manifest']['angles_deg'];hi=1
    while hi<len(angles)-1 and absolute>float(angles[hi]):hi+=1
    lo=hi-1
    factor=max(0.,min(1.,(absolute-float(angles[lo]))/max(1.e-12,float(angles[hi])-float(angles[lo]))))
    endpoints=(0,len(angles)-1)
    mapping=[int(angle<0. and index not in endpoints) for index in (lo,hi)]
    channels=resource['manifest'].get('frame_channels',[0]*len(angles))
    hard_preview=bool(getattr(controls,'shadow_atlas_hard_preview',True))
    initial_fade=bool(not hard_preview and resource.get('continuous_chart_hash')
        and resource['manifest'].get('initial_transition')==DECODED_MONOTONE_FADE and lo==0)
    terminal_fade=bool(not hard_preview and resource.get('continuous_chart_hash')
        and resource['manifest'].get('terminal_transition')==DECODED_MONOTONE_FADE and hi==len(angles)-1)
    resource.update(angle_deg=angle,side=int(angle<0.),indices=(lo,hi),factor=factor,mapping=mapping,
                    initial_fade=initial_fade,terminal_fade=terminal_fade,endpoint_fade=initial_fade or terminal_fade,
                    channels=[int(channels[index]) for index in (lo,hi)],
                    backlight_gate=backlight_gate(angle))
    return resource


GLSL=('const float NNT_ATLAS_PURITY_EPS = '+format(SAMPLE_PURITY_EPS,'.9f')+';\n')+r'''
// Decode after spatial bilinear interpolation, preserving source key grey.
float atlas_encode(vec2 value) {
    float grey=clamp(value.y,0.,1.);
    if(grey>NNT_ATLAS_PURITY_EPS && grey<1.-NNT_ATLAS_PURITY_EPS)return -sin(asin(clamp(1.-2.*grey,-1.,1.))/3.);
    return (grey>=.5?1.:-1.)*max(abs(value.x),.5);
}
float atlas_final_field_blend(float first,float second,float factor) {
    if(atlas_terminal_fade==0 || factor<=0. || factor>=1.)return mix(first,second,factor);
    float width=max(atlas_edge_softness,1.e-8);
    float grey=mix(smoothstep(-width,width,-first),smoothstep(-width,width,-second),factor);
    float encoded=-sin(asin(clamp(1.-2.*grey,-1.,1.))/3.);
    return -2.*width*encoded;
}
float atlas_backlight_field(float field) {
    // Positive field is the dark side in the native decoder.  Moving toward
    // this floor can only remove a white receiver; it never creates one.
    float dark=max(2.0*atlas_edge_softness,field);
    return mix(field,dark,clamp(atlas_backlight_gate,0.0,1.0));
}
vec2 atlas_source_rg(vec2 uv,vec4 rectangle,int channel) {
    ivec2 size=ivec2(rectangle.zw),origin=ivec2(rectangle.xy);
    vec2 p=clamp(uv*vec2(size-1),vec2(0),vec2(size-1));
    ivec2 a=ivec2(floor(p)),b=min(a+1,size-1);vec2 f=p-vec2(a);
    vec4 result=vec4(0);
    for(int y=0;y<2;++y)for(int x=0;x<2;++x){
        ivec2 q=origin+ivec2(x==0?a.x:b.x,y==0?a.y:b.y);
        float weight=(x==0?1.-f.x:f.x)*(y==0?1.-f.y:f.y);
        result+=texelFetch(atlas_source_texture,q,0)*weight;
    }
    return channel==0?result.rg:result.ba;
}
bool atlas_shape_at(vec2 uv,int triangle,out vec4 field) {
    vec2 p=clamp(uv*vec2(source_size)-.5,vec2(0),vec2(source_size-1));
    ivec2 a=ivec2(floor(p)),b=min(a+1,source_size-1);vec2 f=p-vec2(a);
    float sum0=0.,sum1=0.,total0=0.,total1=0.,owner0=0.,owner1=0.;
    for(int y=0;y<2;++y)for(int x=0;x<2;++x){
        ivec2 q=ivec2(x==0?a.x:b.x,y==0?a.y:b.y);
        float weight=(x==0?1.-f.x:f.x)*(y==0?1.-f.y:f.y);
        vec4 right=texelFetch(atlas_right_texture,q,0),left=texelFetch(atlas_left_texture,q,0);
        vec4 first=atlas_map0==0?right:left,second=atlas_map1==0?right:left;
        if(surface_triangles_compatible(int(first.a)-1,triangle)){
            owner0+=weight;float strength=clamp(first.z,0.,1.);
            if(strength>0.){sum0+=atlas_encode(atlas_source_rg(first.xy,atlas_rect0,atlas_channel0))*weight*strength;total0+=weight*strength;}
        }
        if(surface_triangles_compatible(int(second.a)-1,triangle)){
            owner1+=weight;float strength=clamp(second.z,0.,1.);
            if(strength>0.){sum1+=atlas_encode(atlas_source_rg(second.xy,atlas_rect1,atlas_channel1))*weight*strength;total1+=weight*strength;}
        }
    }
    field=vec4(sum0/max(total0,1.e-8),sum1/max(total1,1.e-8),total0/max(owner0,1.e-8),total1/max(owner1,1.e-8));
    return total0>1.e-8 || total1>1.e-8;
}
'''

BRANCH=r'''
    vec4 atlas_value;
    vec2 owned_uv=any(notEqual(source_size,surface_size))?surface_owned_sample_uv(uv,triangle):uv;
    if(atlas_enabled!=0 && atlas_shape_at(owned_uv,triangle,atlas_value)) {
        vec3 baseline=composed_object_sample(atlas_baseline_texture,owned_uv,triangle,mesh_normal);
        float delta=(current.x-dot(baseline,light))/max(2.*atlas_lighting_halfwidth,1.e-8);
        float fallback=(threshold-current.x)/.025;
        float first=mix(fallback,-2.*atlas_edge_softness*(atlas_value.x+delta),atlas_value.z);
        float second=mix(fallback,-2.*atlas_edge_softness*(atlas_value.y+delta),atlas_value.w);
        float field=atlas_backlight_field(atlas_final_field_blend(first,second,atlas_factor));
        if(atlas_hard_preview!=0) field=field<=0.?-2.*max(atlas_edge_softness,1.e-8):2.*max(atlas_edge_softness,1.e-8);
        imageStore(fragment_gate_image,p,vec4(limit,limit,1,1));
        imageStore(target_image,p,vec4(field,current,0));
        imageStore(presentation_field_image,p,vec4(field,field,1,1));
        return;
    }
'''

SAMPLERS=('atlas_source_texture','atlas_right_texture','atlas_left_texture','atlas_baseline_texture')
CONSTANTS=(('INT','atlas_enabled'),('INT','atlas_terminal_fade'),('INT','atlas_map0'),('INT','atlas_map1'),('INT','atlas_channel0'),('INT','atlas_channel1'),('VEC4','atlas_rect0'),('VEC4','atlas_rect1'),
           ('FLOAT','atlas_factor'),('FLOAT','atlas_edge_softness'),('FLOAT','atlas_lighting_halfwidth'),('FLOAT','atlas_backlight_gate'),('INT','atlas_hard_preview'))


def evaluation_source(source):
    source=source.replace('void main() {',GLSL+'\nvoid main() {',1)
    marker='    vec2 current=lighting_at(uv,frame,mesh_normal);'
    if marker not in source:raise ValueError('SDF material evaluation insertion point is missing')
    # The branch handles covered SDF triangles.  Uncovered receivers continue
    # through lighting_at below; the companion source hook clamps those only
    # in the same smooth backlight interval.
    source=source.replace(marker,marker+BRANCH+'\n    current.x=mix(current.x,threshold-2.0*max(atlas_lighting_halfwidth,0.025),clamp(atlas_backlight_gate,0.0,1.0));',1)
    return source


def bind_evaluation(session,shader):
    current=state(session,session.context.scene.nose_toon_normal_settings)
    fallback=session.composed_source_texture
    images=current['images'] if current is not None else {}
    cache=getattr(session,'_atlas_material_gpu_textures',None)
    if cache is None:cache=session._atlas_material_gpu_textures={}
    for sampler,key in zip(SAMPLERS,('source_distance_image','map_right_image','map_left_image','baseline_image')):
        image=images.get(key)
        if image is None:gpu_texture=fallback
        else:
            cached=cache.get(key)
            if cached is None or cached[0]!=image.name:
                gpu_texture=session.gpu_module.texture.from_image(image)
                cache[key]=(image.name,gpu_texture)
            else:gpu_texture=cached[1]
        shader.uniform_sampler(sampler,gpu_texture)
    shader.uniform_int('atlas_enabled',int(current is not None))
    shader.uniform_int('atlas_terminal_fade',int(current['endpoint_fade']) if current else 0)
    for k in range(2):
        shader.uniform_int('atlas_map'+str(k),current['mapping'][k] if current else 0)
        shader.uniform_int('atlas_channel'+str(k),current['channels'][k] if current else 0)
    rects=current['manifest']['rects_px'] if current else ((0.,0.,1.,1.),)*2
    indices=current['indices'] if current else (0,1)
    for name,index in zip(('atlas_rect0','atlas_rect1'),indices):shader.uniform_float(name,tuple(float(x) for x in rects[index]))
    shader.uniform_float('atlas_factor',current['factor'] if current else 0.)
    shader.uniform_float('atlas_backlight_gate',current.get('backlight_gate',0.) if current else 0.)
    atlas_settings=getattr(session.context.scene,'nose_shadow_atlas',None)
    hard_preview=bool(getattr(atlas_settings,'shadow_atlas_hard_preview',True))
    shader.uniform_int('atlas_hard_preview',int(hard_preview))
    from . import nose_toon_normal_baker_fragment as fragment
    softness=fragment.native_shadow_softness(session.context.scene.nose_toon_normal_settings,session.reference_size[0])
    shader.uniform_float('atlas_edge_softness',softness)
    shader.uniform_float('atlas_lighting_halfwidth',fragment.LIGHTING_FIELD_SCALE*softness)
    session.atlas_material_active=current is not None
    session.atlas_material_angle=current['angle_deg'] if current else None


def baseline_image(session):
    resource=resources(session)
    return resource['images']['baseline_image'] if resource else session.composed_source_image


def _chart_corner_values(points,chart,triangle_mask):
    """Continuous anatomical chart coordinates, independent of all paint UVs.

    The target surface mask is constant for a complete triangle. Coordinates
    at its corners are shared geometrically across paint-chart seams, so a
    triangle without a resident canonical UV texel still receives its SDF.
    """
    origin=np.asarray(chart['origin'],np.float64)
    basis=np.asarray(chart['basis'],np.float64)
    scale=float(chart['scale'])
    if origin.shape!=(3,) or basis.shape!=(3,3) or not np.isfinite(scale) or scale<=1.e-12:
        raise ValueError('连续 SDF 图集的目标脸部坐标无效。')
    coords=(np.asarray(points,np.float64)-origin)@basis/scale
    target=chart['target_profile'];source=chart['source_profile']
    target_y=np.asarray(chart['target_y'],np.float64);source_y=np.asarray(chart['source_y'],np.float64)
    lo,hi=(np.asarray(value,np.float64) for value in chart['bounds_xy'])
    if lo.shape!=(2,) or hi.shape!=(2,) or np.any(hi<=lo):
        raise ValueError('连续 SDF 图集的几何范围无效。')
    if target_y.ndim!=1 or source_y.shape!=target_y.shape or len(target_y)<2 or np.any(np.diff(target_y)<=0):
        raise ValueError('连续 SDF 图集的解剖高度对应无效。')
    displacement=np.array((0.,
        chart['source_anchors']['mouth'][0]-chart['target_anchors']['mouth'][0],
        chart['source_anchors']['nose'][0]-chart['target_anchors']['nose'][0],0.,0.),np.float64)
    if len(displacement)!=len(target_y):
        raise ValueError('连续 SDF 图集缺少完整的眼鼻嘴高度对应。')
    strength=np.repeat(np.asarray(triangle_mask,np.float32),3)
    result=[]
    for mirror in (False,True):
        x=coords[:,0]*(-1. if mirror else 1.)
        ty=coords[:,1]
        sy=np.interp(ty,target_y,source_y)
        tw=np.interp(ty,np.asarray(target['rows']),np.asarray(target['width']))
        sw=np.interp(sy,np.asarray(source['rows']),np.asarray(source['width']))
        blend=np.clip((abs(x)-.5)/np.maximum(tw-.5,.2),0.,1.)
        blend=blend*blend*(3.-2.*blend)
        sx=x*(1.+blend*(sw/np.maximum(tw,.1)-1.))
        sx+=(1.-blend)*np.interp(ty,target_y,displacement)
        uv=np.column_stack(((sx-lo[0])/(hi[0]-lo[0]),(hi[1]-sy)/(hi[1]-lo[1])))
        if not np.isfinite(uv).all():
            raise ValueError('连续 SDF 图集生成了无效的几何取样位置。')
        # Prepared chart padding extends the face boundary. Clamping samples
        # that padding instead of creating a new UV-availability fade seam.
        result.append(np.column_stack((np.clip(uv,0.,1.),strength)).astype(np.float32))
    return result


def _bind_chart_corner_attributes(h,source,session,current):
    chart=current['manifest']['continuous_chart']
    preview=h.normal_detail_preview_object_for_source(session.context.scene,source,role='HEAD')
    if preview is None:
        raise ValueError('连续 SDF 图集缺少当前脸部预览模型。')
    mesh=preview.data;metadata=session.canonical_surface.metadata
    vertices=np.asarray(metadata['vertices'],np.int32)
    positions=np.asarray(metadata['positions'],np.float64)
    if vertices.ndim!=2 or vertices.shape[1]!=3 or len(mesh.loops)!=vertices.size:
        raise ValueError('连续 SDF 图集与当前脸部预览三角形不一致，请重新进入细修。')
    eligible=np.asarray(chart['target_triangle_mask'],bool)
    if eligible.shape!=(len(vertices),):
        raise ValueError('连续 SDF 图集的皮肤三角形范围与预览模型不一致。')
    digest=hashlib.sha256()
    digest.update(str(current.get('continuous_chart_hash') or json.dumps(chart,sort_keys=True,separators=(',',':'))).encode())
    digest.update(memoryview(np.ascontiguousarray(positions)).cast('B'))
    digest.update(memoryview(np.ascontiguousarray(vertices)).cast('B'))
    signature=digest.hexdigest()+':'+str(mesh.as_pointer())+':ANALYTIC_SHELL_FRAGMENT_V1'
    attribute_names=CHART_ATTRIBUTES+('NNT_SDFShellPosition',)
    ready=all(mesh.attributes.get(name) is not None
              and mesh.attributes[name].domain=='CORNER'
              and mesh.attributes[name].data_type=='FLOAT_VECTOR' for name in attribute_names)
    if not ready or mesh.get('nnt_sdf120_chart_attributes')!=signature:
        values=_chart_corner_values(positions[vertices].reshape(-1,3),chart,eligible)
        # Position is linear over a triangle. Evaluate the nonlinear shell
        # continuation at the actual fragment, rather than interpolating a
        # prewarped corner UV over the coarse neck triangles.
        normalized=(positions[vertices].reshape(-1,3)-np.asarray(chart['origin']))@np.asarray(chart['basis'])/float(chart['scale'])
        values.append(normalized.astype(np.float32))
        from . import nose_toon_normal_baker_fragment as fragment
        for name,value in zip(attribute_names,values):
            attribute=mesh.attributes.get(name)
            if attribute is not None and (attribute.domain!='CORNER' or attribute.data_type!='FLOAT_VECTOR'):
                mesh.attributes.remove(attribute)
            fragment._attribute(mesh,name,'FLOAT_VECTOR','CORNER',value)
        mesh['nnt_sdf120_chart_attributes']=signature
        mesh.update()
    return preview


def _continuous_fragment_field(h,material,source,session,current,fallback):
    """Sample the prepared geometric chart at native mesh fragments.

    The SDF shape never queries canonical-map taps or triangle-owner texels.
    An explicitly nonzero generation-time freeze mask has its own paint-UV
    protection layer; a completely unfrozen chart creates no UV dependency.
    Normal editing keeps its separate delta.
    """
    from . import nose_toon_normal_baker_fragment as fragment
    _bind_chart_corner_attributes(h,source,session,current)
    g=fragment.Graph(material);nodes=g.nodes;prefix=fragment.PREFIX+'SDF119'
    images=current['images'];aw,ah=map(int,images['source_distance_image'].size)
    freeze_image=images.get('freeze_mask_image')
    fw,fh=map(int,freeze_image.size) if freeze_image is not None else (0,0)
    # 131 adds the smooth backlight receiver gate; force a graph rebuild when
    # an already-open Blender file still owns a v130 node graph.
    signature=(1310,aw,ah,fw,fh)
    if tuple(material.get('nnt_sdf119_sampler_dimensions',()))!=signature:
        for node in tuple(nodes):
            if node.name.startswith(prefix):nodes.remove(node)
        material['nnt_sdf119_sampler_dimensions']=signature
    before=set(nodes)
    def scalar(op,a,b=None):return g.scalar(op,a,b)
    def clamp(value,maximum):return scalar('MINIMUM',scalar('MAXIMUM',value,0.),float(maximum))
    def set_value(name,value):
        node=nodes.get(prefix+name)
        if node is None:node=g.node('ShaderNodeValue','SDF119'+name)
        if abs(node.outputs[0].default_value-float(value))>1.e-8:node.outputs[0].default_value=float(value)
        return node.outputs[0]
    if nodes.get(prefix+'Field') is None:
        factor=set_value('Factor',0.);softness=set_value('Softness',1.);halfwidth=set_value('LightingHalfwidth',.025)
        back_gate=set_value('BacklightGate',0.)
        terminal_fade=set_value('TerminalFade',0.)
        mouth_y=set_value('ShellMouthY',0.);mouth_z=set_value('ShellMouthZ',0.);center_u=set_value('ShellCenterU',.5)
        shell_position=g.node('ShaderNodeAttribute','SDF119ShellPosition');shell_position.attribute_name='NNT_SDFShellPosition'
        shell_x,shell_y,shell_z=g.split(shell_position.outputs['Vector'])
        def smooth_unit(t):return scalar('MULTIPLY',scalar('MULTIPLY',t,t),scalar('SUBTRACT',3.,scalar('MULTIPLY',2.,t)))
        rear=scalar('SUBTRACT',mouth_z,shell_z)
        def shell_support(depth_start,depth_range):
            rear_offset=scalar('SUBTRACT',rear,depth_start)
            rear_t=clamp(scalar('DIVIDE',rear_offset,depth_range),1.)
            folded_height=scalar('ADD',scalar('SUBTRACT',mouth_y,shell_y),
                scalar('MULTIPLY',.25,scalar('MAXIMUM',rear_offset,0.)))
            height_t=clamp(scalar('DIVIDE',folded_height,.02),1.)
            return scalar('MULTIPLY',smooth_unit(rear_t),smooth_unit(height_t))
        deep=shell_support(.35,.30);shallow=shell_support(.07,.13)
        lower=clamp(scalar('DIVIDE',scalar('SUBTRACT',scalar('SUBTRACT',mouth_y,.25),shell_y),.05),1.)
        shallow=scalar('MULTIPLY',shallow,smooth_unit(lower))
        shell_weight=scalar('ADD',deep,scalar('MULTIPLY',scalar('SUBTRACT',1.,deep),shallow))
        def frontier(x,label,extend=False):
            original_x=x
            width=set_value('Chin'+label+'EdgeSoftness',.025)
            xmin=set_value('Chin'+label+'Min',-.5);xmax=set_value('Chin'+label+'Max',.5)
            def upper_soft(value,edge):
                start=scalar('SUBTRACT',edge,width)
                t=clamp(scalar('DIVIDE',scalar('SUBTRACT',value,start),scalar('MULTIPLY',width,2.)),1.)
                return scalar('ADD',scalar('MINIMUM',value,start),scalar('MULTIPLY',scalar('MULTIPLY',width,2.),
                    scalar('SUBTRACT',t,scalar('MULTIPLY',scalar('MULTIPLY',t,t),.5))))
            x=scalar('MULTIPLY',upper_soft(scalar('MULTIPLY',x,-1.),scalar('MULTIPLY',xmin,-1.)),-1.)
            x=upper_soft(x,xmax)
            coefficients=[set_value('Chin'+label+'C'+str(k),0.) for k in range(5)]
            value=coefficients[-1]
            for coefficient in coefficients[-2::-1]:value=scalar('ADD',scalar('MULTIPLY',value,x),coefficient)
            if extend:
                derivative=scalar('MULTIPLY',coefficients[4],4.)
                for k in (3,2,1):derivative=scalar('ADD',scalar('MULTIPLY',derivative,x),scalar('MULTIPLY',coefficients[k],float(k)))
                value=scalar('ADD',value,scalar('MULTIPLY',derivative,scalar('SUBTRACT',original_x,x)))
            return value
        chin_source_mouth=set_value('ChinSourceMouth',0.);chin_target_mouth=set_value('ChinTargetMouth',0.)
        chin_blend_depth=set_value('ChinBlendDepth',.15);chin_enabled=set_value('ChinEnabled',0.)
        chin_lo_x=set_value('ChinLoX',-1.);chin_width=set_value('ChinWidth',2.)
        chin_hi_y=set_value('ChinHiY',1.);chin_height=set_value('ChinHeight',2.)
        chin_contour_enabled=set_value('ChinContourEnabled',0.)
        chin_rim_margin=set_value('ChinRimMargin',.10)
        chin_depth_slope=set_value('ChinDepthSlope',.5)
        chin_deep_enabled=set_value('ChinDeepContinuation',1.)
        chin_domain_after_shell=set_value('ChinDomainAfterShell',0.)
        chin_source_floor=set_value('ChinSourceFrontierFloor',0.)
        chin_source_margin=set_value('ChinSourceFrontierMargin',.02)
        chin_domain_limit=set_value('ChinDomainMouthLimit',0.)
        chin_domain_clearance=set_value('ChinDomainMouthClearance',.06)
        chin_pixel_scale=set_value('ChinPixelScale',512.)
        chin_target_y=frontier(shell_x,'Target')
        chin_target_z=frontier(shell_x,'TargetDepth')
        chin_height_above=scalar('ADD',scalar('SUBTRACT',shell_y,chin_target_y),
            scalar('MULTIPLY',chin_depth_slope,scalar('SUBTRACT',shell_z,chin_target_z)))
        chin_limited_height=scalar('MAXIMUM',chin_height_above,scalar('ADD',scalar('SUBTRACT',shell_y,chin_target_mouth),chin_domain_clearance))
        chin_height_above=scalar('ADD',chin_height_above,scalar('MULTIPLY',chin_domain_limit,scalar('SUBTRACT',chin_limited_height,chin_height_above)))
        chin_signed_distance=scalar('MULTIPLY',chin_height_above,chin_pixel_scale)
        # The source underside is outside the target front-face domain.
        # Mixing its coordinate back into the observed rim reintroduces a
        # small dark notch before the continuous target contour is reached.
        chin_rim_weight=chin_contour_enabled
        continued_shell_weight=scalar('ADD',shell_weight,scalar('MULTIPLY',chin_contour_enabled,
            scalar('SUBTRACT',scalar('MULTIPLY',deep,chin_deep_enabled),shell_weight)))
        rects=[];channels=[]
        for k in range(2):
            rects.append([set_value('Rect%d%s'%(k,axis),value) for axis,value in zip('XYWH',(0.,0.,1.,1.))])
            channels.append(set_value('Channel'+str(k),0.))
        def source_sample(uv,rectangle,channel,label):
            x,y,_=g.split(uv);rx,ry,rw,rh=rectangle
            x=scalar('MINIMUM',scalar('MAXIMUM',scalar('MULTIPLY',x,scalar('SUBTRACT',rw,1.)),0.),scalar('SUBTRACT',rw,1.))
            y=scalar('MINIMUM',scalar('MAXIMUM',scalar('MULTIPLY',y,scalar('SUBTRACT',rh,1.)),0.),scalar('SUBTRACT',rh,1.))
            a=scalar('FLOOR',x);b=scalar('FLOOR',y);fx=scalar('SUBTRACT',x,a);fy=scalar('SUBTRACT',y,b)
            c=scalar('MINIMUM',scalar('ADD',a,1.),scalar('SUBTRACT',rw,1.));d=scalar('MINIMUM',scalar('ADD',b,1.),scalar('SUBTRACT',rh,1.))
            total=(0.,0.,0.);total_alpha=0.
            for k,(xx,yy,wx,wy) in enumerate(((a,b,scalar('SUBTRACT',1.,fx),scalar('SUBTRACT',1.,fy)),(c,b,fx,scalar('SUBTRACT',1.,fy)),(a,d,scalar('SUBTRACT',1.,fx),fy),(c,d,fx,fy))):
                texture=g.node('ShaderNodeTexImage','SDF119Atlas'+label+str(k));texture.image=images['source_distance_image'];texture.interpolation='Closest';texture.extension='EXTEND'
                coord=g.xyz(scalar('DIVIDE',scalar('ADD',rx,scalar('ADD',xx,.5)),float(aw)),scalar('DIVIDE',scalar('ADD',ry,scalar('ADD',yy,.5)),float(ah)),0.)
                g.put(texture.inputs['Vector'],coord);weight=scalar('MULTIPLY',wx,wy)
                total=g.vector('ADD',total,g.vector('SCALE',texture.outputs['Color'],weight))
                total_alpha=scalar('ADD',total_alpha,scalar('MULTIPLY',texture.outputs['Alpha'],weight))
            red,green,blue=g.split(total)
            distance=scalar('ADD',red,scalar('MULTIPLY',channel,scalar('SUBTRACT',blue,red)))
            grey=clamp(scalar('ADD',green,scalar('MULTIPLY',channel,scalar('SUBTRACT',total_alpha,green))),1.)
            encoded=scalar('MULTIPLY',scalar('SINE',scalar('DIVIDE',scalar('ARCSINE',scalar('SUBTRACT',1.,scalar('MULTIPLY',grey,2.))),3.)),-1.)
            saturated=scalar('MULTIPLY',scalar('SUBTRACT',scalar('MULTIPLY',scalar('GREATER_THAN',grey,.5),2.),1.),scalar('MAXIMUM',scalar('ABSOLUTE',distance),.5))
            interior=scalar('MULTIPLY',scalar('GREATER_THAN',grey,SAMPLE_PURITY_EPS),scalar('LESS_THAN',grey,1.-SAMPLE_PURITY_EPS))
            return scalar('ADD',saturated,scalar('MULTIPLY',interior,scalar('SUBTRACT',encoded,saturated)))
        light=g.node('ShaderNodeCombineXYZ','SDF119Light')
        baseline=nodes[fragment.PREFIX+'Surface117BaselineResult'].outputs['Vector']
        normal=nodes[fragment.PREFIX+'Surface117SourceResult'].outputs['Vector']
        delta=scalar('DIVIDE',g.vector('DOT_PRODUCT',g.vector('SUBTRACT',normal,baseline),light.outputs[0]),scalar('MAXIMUM',scalar('MULTIPLY',halfwidth,2.),1.e-8))
        dark_field=scalar('MULTIPLY',softness,2.)
        fallback_dark=scalar('MAXIMUM',fallback,dark_field)
        fallback_value=scalar('ADD',fallback,scalar('MULTIPLY',back_gate,
            scalar('SUBTRACT',fallback_dark,fallback)))
        fallback_node=g.node('ShaderNodeMath','SDF119Fallback');fallback_node.operation='ADD';g.put(fallback_node.inputs[0],fallback_value);fallback_node.inputs[1].default_value=0.
        protection=0.
        if freeze_image is not None:
            # Four explicit level-zero taps match the paint canvas sampling
            # convention. No owner/coverage map can make an unfrozen hole.
            freeze_uv=g.node('ShaderNodeUVMap','SDF119FreezeUV')
            freeze_uv.uv_map=current['manifest'].get('freeze_uv_map') or h.active_uv_map_name(source)
            u,v,_=g.split(freeze_uv.outputs['UV'])
            x=clamp(scalar('SUBTRACT',scalar('MULTIPLY',u,float(fw)),.5),fw-1)
            y=clamp(scalar('SUBTRACT',scalar('MULTIPLY',v,float(fh)),.5),fh-1)
            ax=scalar('FLOOR',x);ay=scalar('FLOOR',y)
            bx=scalar('MINIMUM',scalar('ADD',ax,1.),float(fw-1));by=scalar('MINIMUM',scalar('ADD',ay,1.),float(fh-1))
            fx=scalar('SUBTRACT',x,ax);fy=scalar('SUBTRACT',y,ay)
            for k,(xx,yy,wx,wy) in enumerate(((ax,ay,scalar('SUBTRACT',1.,fx),scalar('SUBTRACT',1.,fy)),
                    (bx,ay,fx,scalar('SUBTRACT',1.,fy)),(ax,by,scalar('SUBTRACT',1.,fx),fy),(bx,by,fx,fy))):
                texture=g.node('ShaderNodeTexImage','SDF119FreezeTap'+str(k))
                texture.image=freeze_image;texture.interpolation='Closest';texture.extension='EXTEND'
                g.put(texture.inputs['Vector'],g.xyz(scalar('DIVIDE',scalar('ADD',xx,.5),float(fw)),scalar('DIVIDE',scalar('ADD',yy,.5),float(fh)),0.))
                red,_,_=g.split(texture.outputs['Color'])
                protection=scalar('ADD',protection,scalar('MULTIPLY',scalar('MULTIPLY',wx,wy),clamp(red,1.)))
            protection=clamp(protection,1.)
        selected=[]
        for frame in range(2):
            attribute=g.node('ShaderNodeAttribute','SDF119Chart'+str(frame));attribute.attribute_name=CHART_ATTRIBUTES[0]
            raw_u,raw_v,strength=g.split(attribute.outputs['Vector'])
            source_x=scalar('ADD',chin_lo_x,scalar('MULTIPLY',raw_u,chin_width))
            chin_source_y=frontier(source_x,'Source')
            ratio=scalar('DIVIDE',scalar('MAXIMUM',scalar('SUBTRACT',chin_source_mouth,chin_source_y),.05),
                scalar('MAXIMUM',scalar('SUBTRACT',chin_target_mouth,chin_target_y),.05))
            aligned_y=scalar('ADD',chin_source_mouth,scalar('MULTIPLY',scalar('SUBTRACT',shell_y,chin_target_mouth),ratio))
            aligned_v=scalar('DIVIDE',scalar('SUBTRACT',chin_hi_y,aligned_y),chin_height)
            chin_fade=scalar('MULTIPLY',chin_enabled,smooth_unit(clamp(scalar('DIVIDE',
                scalar('SUBTRACT',chin_target_mouth,shell_y),chin_blend_depth),1.)))
            raw_v=scalar('ADD',raw_v,scalar('MULTIPLY',chin_fade,scalar('SUBTRACT',aligned_v,raw_v)))
            chin_rim_y=frontier(source_x,'Rim')
            source_floor=scalar('ADD',scalar('MINIMUM',frontier(source_x,'SourceSafe',extend=True),scalar('SUBTRACT',chin_source_mouth,.04)),chin_source_margin)
            ordinary_rim=scalar('ADD',chin_rim_y,chin_rim_margin)
            inner_rim=scalar('ADD',ordinary_rim,scalar('MULTIPLY',chin_source_floor,scalar('SUBTRACT',scalar('MAXIMUM',ordinary_rim,source_floor),ordinary_rim)))
            inner_rim_v=scalar('DIVIDE',scalar('SUBTRACT',chin_hi_y,inner_rim),chin_height)
            raw_v=scalar('ADD',raw_v,scalar('MULTIPLY',chin_rim_weight,
                scalar('SUBTRACT',scalar('MINIMUM',raw_v,inner_rim_v),raw_v)))
            # Continue the signed field itself. A UV path to the chin crosses
            # authored jaw rims and unrelated lateral padding repeatedly,
            # creating detached white neck strips even with exact positions.
            # One same-atlas endpoint extends that field continuously while
            # preserving every frontal fragment at shell_weight == 0.
            raw_value=source_sample(g.xyz(raw_u,raw_v,0.),rects[frame],channels[frame],str(frame)+'_')
            masked_raw_value=scalar('ADD',raw_value,scalar('MULTIPLY',chin_contour_enabled,
                scalar('SUBTRACT',scalar('MINIMUM',raw_value,chin_signed_distance),raw_value)))
            endpoint=source_sample(g.xyz(center_u,1.,0.),rects[frame],channels[frame],str(frame)+'Shell_')
            legacy_value=scalar('ADD',masked_raw_value,scalar('MULTIPLY',continued_shell_weight,scalar('SUBTRACT',endpoint,masked_raw_value)))
            continued_value=scalar('ADD',raw_value,scalar('MULTIPLY',continued_shell_weight,scalar('SUBTRACT',endpoint,raw_value)))
            # Continue the authored field first, then intersect the geometric
            # face domain. Reducing its positive distance before continuation
            # can turn two independently lit constraints into a dark notch.
            constrained_value=scalar('MINIMUM',continued_value,chin_signed_distance)
            ordered=scalar('MULTIPLY',chin_contour_enabled,chin_domain_after_shell)
            value=scalar('ADD',legacy_value,scalar('MULTIPLY',ordered,scalar('SUBTRACT',constrained_value,legacy_value)))
            field=scalar('MULTIPLY',scalar('ADD',value,delta),scalar('MULTIPLY',softness,-2.))
            field=scalar('ADD',field,scalar('MULTIPLY',back_gate,
                scalar('SUBTRACT',dark_field,field)))
            if freeze_image is not None:strength=scalar('MULTIPLY',strength,scalar('SUBTRACT',1.,protection))
            selected.append(scalar('ADD',fallback_node.outputs[0],scalar('MULTIPLY',clamp(strength,1.),scalar('SUBTRACT',field,fallback_node.outputs[0]))))
        linear=scalar('ADD',selected[0],scalar('MULTIPLY',factor,scalar('SUBTRACT',selected[1],selected[0])))
        def decode_selected(value):
            t=clamp(scalar('SUBTRACT',.5,scalar('DIVIDE',value,
                scalar('MAXIMUM',scalar('MULTIPLY',2.,softness),1.e-8))),1.)
            return smooth_unit(t)
        first_grey=decode_selected(selected[0]);second_grey=decode_selected(selected[1])
        grey=clamp(scalar('ADD',first_grey,scalar('MULTIPLY',factor,scalar('SUBTRACT',second_grey,first_grey))),1.)
        encoded=scalar('MULTIPLY',scalar('SINE',scalar('DIVIDE',scalar('ARCSINE',
            scalar('MINIMUM',scalar('MAXIMUM',scalar('SUBTRACT',1.,scalar('MULTIPLY',2.,grey)),-1.),1.)),3.)),-1.)
        faded=scalar('MULTIPLY',encoded,scalar('MULTIPLY',-2.,softness))
        blend_enabled=scalar('MULTIPLY',terminal_fade,scalar('MULTIPLY',
            scalar('GREATER_THAN',factor,0.),scalar('LESS_THAN',factor,1.)))
        result=g.node('ShaderNodeMath','SDF119Field');result.operation='ADD'
        # A literal 0/1 selection avoids subtracting a large distance from
        # itself, which would quantize the faded gray into visible speckles.
        g.put(result.inputs[0],scalar('MULTIPLY',linear,scalar('SUBTRACT',1.,blend_enabled)))
        g.put(result.inputs[1],scalar('MULTIPLY',faded,blend_enabled))
        for node in set(nodes)-before:
            if not node.name.startswith(prefix):node.name=prefix+'_'+node.name
    for node in nodes:
        if node.name.startswith(prefix+'Atlas') and node.bl_idname=='ShaderNodeTexImage':
            if node.image is not images['source_distance_image']:node.image=images['source_distance_image']
        if node.name.startswith(prefix+'FreezeTap') and node.bl_idname=='ShaderNodeTexImage':
            if node.image is not freeze_image:node.image=freeze_image
    if freeze_image is not None:
        nodes[prefix+'FreezeUV'].uv_map=current['manifest'].get('freeze_uv_map') or h.active_uv_map_name(source)
    for k,index in enumerate(current['indices']):
        nodes[prefix+'Chart'+str(k)].attribute_name=CHART_ATTRIBUTES[current['mapping'][k]]
        for axis,value in zip('XYWH',current['manifest']['rects_px'][index]):set_value('Rect%d%s'%(k,axis),value)
        set_value('Channel'+str(k),float(current['channels'][k])/2.)
    set_value('Factor',current['factor'])
    set_value('BacklightGate',current.get('backlight_gate',0.))
    set_value('TerminalFade',float(current['endpoint_fade']))
    chart=current['manifest']['continuous_chart'];lo,hi=map(np.asarray,chart['bounds_xy'])
    registration=chart.get('chin_registration',{})
    set_value('ChinEnabled',float(bool(registration.get('enabled',False))))
    set_value('ChinContourEnabled',float(bool(registration.get('enabled',False)
        and registration.get('contour',{}).get('enabled',False))))
    set_value('ChinLoX',float(lo[0]));set_value('ChinWidth',float(hi[0]-lo[0]))
    set_value('ChinHiY',float(hi[1]));set_value('ChinHeight',float(hi[1]-lo[1]))
    if registration.get('enabled',False):
        contour=registration.get('contour',{})
        set_value('ChinContourEnabled',float(bool(contour.get('enabled',False))))
        set_value('ChinRimMargin',contour.get('source_rim_margin',.10))
        set_value('ChinDepthSlope',contour.get('depth_slope',.5))
        set_value('ChinDeepContinuation',float(bool(contour.get('deep_continuation',True))))
        set_value('ChinDomainAfterShell',float(bool(contour.get('domain_after_shell',False))))
        set_value('ChinSourceFrontierFloor',float(bool(contour.get('source_frontier_floor',False))))
        set_value('ChinSourceFrontierMargin',contour.get('source_frontier_margin',.02))
        set_value('ChinDomainMouthLimit',float(bool(contour.get('domain_mouth_limit',False))))
        set_value('ChinDomainMouthClearance',contour.get('domain_mouth_clearance',.06))
        set_value('ChinPixelScale',float(current['manifest']['rects_px'][0][3]-1)/float(hi[1]-lo[1]))
        set_value('ChinSourceMouth',registration['source_mouth_y']);set_value('ChinTargetMouth',registration['target_mouth_y'])
        set_value('ChinBlendDepth',registration['mouth_blend_depth'])
        for key,label in (('source','Source'),('source','SourceSafe'),('target','Target'),('target','TargetDepth'),('source_rim','Rim')):
            curve=registration.get(key,registration['source'])
            if 'coefficients' not in curve:curve=registration['source']
            set_value('Chin'+label+'Min',curve['x_min']);set_value('Chin'+label+'Max',curve['x_max'])
            set_value('Chin'+label+'EdgeSoftness',curve.get('edge_softness',.025))
            coefficients=curve.get('z_coefficients',[float(chart['target_anchors']['mouth'][2])-.2,0.,0.,0.,0.]) if label=='TargetDepth' else curve['coefficients']
            for k,value in enumerate(coefficients):set_value('Chin'+label+'C'+str(k),value)
    set_value('ShellMouthY',float(chart['target_anchors']['mouth'][1]));set_value('ShellMouthZ',float(chart['target_anchors']['mouth'][2]))
    set_value('ShellCenterU',float(-lo[0]/(hi[0]-lo[0])))
    softness=fragment.native_shadow_softness(session.context.scene.nose_toon_normal_settings,session.reference_size[0])
    set_value('Softness',softness);set_value('LightingHalfwidth',fragment.LIGHTING_FIELD_SCALE*softness)
    for socket,value in zip(nodes[prefix+'Light'].inputs,session.light):
        if abs(socket.default_value-float(value))>1.e-8:socket.default_value=float(value)
    destination=nodes[prefix+'Fallback'].inputs[0]
    # Keep the graph's backlight-aware fallback link.  Rebinding this socket
    # to the pre-gate field on every refresh would silently restore white eye
    # receivers in an already-open material.
    if not destination.is_linked:g.put(destination,fallback)
    material['nnt_sdf_shape_material']=True
    material['nnt_sdf_shape_sampling']='GEOMETRIC_XY_CORNER_ATTRIBUTES'
    material['nnt_sdf_shape_shell_projection']='ANALYTIC_FRAGMENT_YZ_SIGNED_FIELD_CONTINUATION'
    material['nnt_sdf_chin_projection']='GEOMETRIC_FRONTIER_FRAGMENT_HEIGHT_REGISTRATION'
    material['nnt_sdf_shape_shell_parameters']={'rear_depth_start':.35,'rear_depth_full':.65,
                                               'mouth_margin':0.,'height_transition':.02,'shell_height_slope':.25,
                                               'shallow_rear_depth_start':.07,'shallow_rear_depth_full':.20,
                                               'shallow_mouth_offset':.25,'shallow_height_transition':.05}
    material['nnt_sdf_shape_freeze_protection']=freeze_image is not None
    return nodes[prefix+'Field'].outputs[0]


def fragment_field(h,material,source,session,fallback):
    """Native MaterialOutput route; source atlas is sampled at fragments."""
    current=state(session)
    if current is None:return fallback
    chart=current['manifest'].get('continuous_chart')
    if isinstance(chart,dict) and chart.get('schema')==CONTINUOUS_CHART_SCHEMA:
        return _continuous_fragment_field(h,material,source,session,current,fallback)
    from . import nose_toon_normal_baker_fragment as fragment
    g=fragment.Graph(material);nodes=g.nodes;prefix=fragment.PREFIX+'SDF119'
    images=current['images'];owner=fragment._surface_owner_image(session)
    sw,sh=int(session.source_width),int(session.source_height)
    aw,ah=map(int,images['source_distance_image'].size);ow,oh=map(int,owner.size)
    # 131 adds the smooth backlight receiver gate; force a graph rebuild when
    # an already-open Blender file still owns a v130 node graph.
    signature=(1310,sw,sh,aw,ah,ow,oh)
    if tuple(material.get('nnt_sdf119_sampler_dimensions',()))!=signature:
        # Every node created below is scoped, including intermediate math.
        for node in tuple(nodes):
            if node.name.startswith(prefix):nodes.remove(node)
        material['nnt_sdf119_sampler_dimensions']=signature
    before=set(nodes)
    def scalar(op,a,b=None):return g.scalar(op,a,b)
    def clamp(value,maximum):return scalar('MINIMUM',scalar('MAXIMUM',value,0.),float(maximum))
    def set_value(name,value):
        node=nodes.get(prefix+name)
        if node is None:node=g.node('ShaderNodeValue','SDF119'+name)
        if abs(node.outputs[0].default_value-float(value))>1.e-8:node.outputs[0].default_value=float(value)
        return node.outputs[0]
    if nodes.get(prefix+'Field') is None:
        uv=g.node('ShaderNodeUVMap','SDF119UV');uv.uv_map=h.active_uv_map_name(source)
        u,v,_=g.split(uv.outputs['UV'])
        px=clamp(scalar('SUBTRACT',scalar('MULTIPLY',u,float(sw)),.5),sw-1)
        py=clamp(scalar('SUBTRACT',scalar('MULTIPLY',v,float(sh)),.5),sh-1)
        ax=scalar('FLOOR',px);ay=scalar('FLOOR',py)
        bx=scalar('MINIMUM',scalar('ADD',ax,1.),float(sw-1));by=scalar('MINIMUM',scalar('ADD',ay,1.),float(sh-1))
        fx=scalar('SUBTRACT',px,ax);fy=scalar('SUBTRACT',py,ay)
        factor=set_value('Factor',0.);softness=set_value('Softness',1.);halfwidth=set_value('LightingHalfwidth',.025)
        back_gate=set_value('BacklightGate',0.)
        rects=[];channels=[]
        for k in range(2):
            rects.append([set_value('Rect%d%s'%(k,axis),value) for axis,value in zip('XYWH',(0.,0.,1.,1.))])
            channels.append(set_value('Channel'+str(k),0.))
        def owner_metadata(index,name):
            index=scalar('FLOOR',scalar('ADD',index,.5))
            x=scalar('DIVIDE',scalar('ADD',scalar('MODULO',index,float(ow)),.5),float(ow))
            y=scalar('DIVIDE',scalar('ADD',scalar('FLOOR',scalar('DIVIDE',index,float(ow))),.5),float(oh))
            texture=g.node('ShaderNodeTexImage','SDF119Owner'+name);texture.image=owner;texture.interpolation='Closest';texture.extension='EXTEND'
            g.put(texture.inputs['Vector'],g.xyz(x,y,0.));return g.split(texture.outputs['Color'])
        chart,group,valid=owner_metadata(g.attribute(fragment.TRIANGLE,'Fac'),'Fragment')
        def source_sample(uv,rectangle,channel,label):
            x,y,_=g.split(uv);rx,ry,rw,rh=rectangle
            x=scalar('MINIMUM',scalar('MAXIMUM',scalar('MULTIPLY',x,scalar('SUBTRACT',rw,1.)),0.),scalar('SUBTRACT',rw,1.))
            y=scalar('MINIMUM',scalar('MAXIMUM',scalar('MULTIPLY',y,scalar('SUBTRACT',rh,1.)),0.),scalar('SUBTRACT',rh,1.))
            a=scalar('FLOOR',x);b=scalar('FLOOR',y);fx=scalar('SUBTRACT',x,a);fy=scalar('SUBTRACT',y,b)
            c=scalar('MINIMUM',scalar('ADD',a,1.),scalar('SUBTRACT',rw,1.));d=scalar('MINIMUM',scalar('ADD',b,1.),scalar('SUBTRACT',rh,1.))
            total=(0.,0.,0.);total_alpha=0.
            for k,(xx,yy,wx,wy) in enumerate(((a,b,scalar('SUBTRACT',1.,fx),scalar('SUBTRACT',1.,fy)),(c,b,fx,scalar('SUBTRACT',1.,fy)),(a,d,scalar('SUBTRACT',1.,fx),fy),(c,d,fx,fy))):
                texture=g.node('ShaderNodeTexImage','SDF119Atlas'+label+str(k));texture.image=images['source_distance_image'];texture.interpolation='Closest';texture.extension='EXTEND'
                coord=g.xyz(scalar('DIVIDE',scalar('ADD',rx,scalar('ADD',xx,.5)),float(aw)),scalar('DIVIDE',scalar('ADD',ry,scalar('ADD',yy,.5)),float(ah)),0.)
                g.put(texture.inputs['Vector'],coord)
                weight=scalar('MULTIPLY',wx,wy)
                total=g.vector('ADD',total,g.vector('SCALE',texture.outputs['Color'],weight))
                total_alpha=scalar('ADD',total_alpha,scalar('MULTIPLY',texture.outputs['Alpha'],weight))
            red,green,blue=g.split(total)
            distance=scalar('ADD',red,scalar('MULTIPLY',channel,scalar('SUBTRACT',blue,red)))
            grey=scalar('ADD',green,scalar('MULTIPLY',channel,scalar('SUBTRACT',total_alpha,green)))
            grey=clamp(grey,1.)
            encoded=scalar('MULTIPLY',scalar('SINE',scalar('DIVIDE',scalar('ARCSINE',scalar('SUBTRACT',1.,scalar('MULTIPLY',grey,2.))),3.)),-1.)
            saturated=scalar('MULTIPLY',scalar('SUBTRACT',scalar('MULTIPLY',scalar('GREATER_THAN',grey,.5),2.),1.),scalar('MAXIMUM',scalar('ABSOLUTE',distance),.5))
            interior=scalar('MULTIPLY',scalar('GREATER_THAN',grey,SAMPLE_PURITY_EPS),scalar('LESS_THAN',grey,1.-SAMPLE_PURITY_EPS))
            return scalar('ADD',saturated,scalar('MULTIPLY',interior,scalar('SUBTRACT',encoded,saturated)))
        totals=[0.,0.];sums=[0.,0.];owners=[0.,0.]
        for k,(x,y,wx,wy) in enumerate(((ax,ay,scalar('SUBTRACT',1.,fx),scalar('SUBTRACT',1.,fy)),(bx,ay,fx,scalar('SUBTRACT',1.,fy)),(ax,by,scalar('SUBTRACT',1.,fx),fy),(bx,by,fx,fy))):
            for frame in range(2):
                texture=g.node('ShaderNodeTexImage','SDF119Map%d%d'%(frame,k));texture.image=images['map_right_image'];texture.interpolation='Closest';texture.extension='EXTEND'
                g.put(texture.inputs['Vector'],g.xyz(scalar('DIVIDE',scalar('ADD',x,.5),float(sw)),scalar('DIVIDE',scalar('ADD',y,.5),float(sh)),0.))
                mapped_uv=texture.outputs['Color'];_,_,mapped_valid=g.split(mapped_uv)
                oc,og,ov=owner_metadata(texture.outputs['Alpha'],'Tap%d%d'%(frame,k))
                same_chart=scalar('LESS_THAN',scalar('ABSOLUTE',scalar('SUBTRACT',chart,oc)),.5)
                same_group=scalar('MULTIPLY',scalar('GREATER_THAN',group,0.),scalar('LESS_THAN',scalar('ABSOLUTE',scalar('SUBTRACT',group,og)),.5))
                compatible=scalar('MULTIPLY',scalar('MULTIPLY',valid,ov),scalar('MAXIMUM',same_chart,same_group))
                owner_weight=scalar('MULTIPLY',scalar('MULTIPLY',wx,wy),compatible)
                weight=scalar('MULTIPLY',owner_weight,clamp(mapped_valid,1.))
                value=source_sample(mapped_uv,rects[frame],channels[frame],'%d_%d_'%(frame,k))
                sums[frame]=scalar('ADD',sums[frame],scalar('MULTIPLY',value,weight));totals[frame]=scalar('ADD',totals[frame],weight)
                owners[frame]=scalar('ADD',owners[frame],owner_weight)
        light=g.node('ShaderNodeCombineXYZ','SDF119Light')
        baseline=nodes[fragment.PREFIX+'Surface117BaselineResult'].outputs['Vector']
        normal=nodes[fragment.PREFIX+'Surface117SourceResult'].outputs['Vector']
        delta=scalar('DIVIDE',g.vector('DOT_PRODUCT',g.vector('SUBTRACT',normal,baseline),light.outputs[0]),scalar('MAXIMUM',scalar('MULTIPLY',halfwidth,2.),1.e-8))
        dark_field=scalar('MULTIPLY',softness,2.)
        fallback_dark=scalar('MAXIMUM',fallback,dark_field)
        fallback_value=scalar('ADD',fallback,scalar('MULTIPLY',back_gate,
            scalar('SUBTRACT',fallback_dark,fallback)))
        fallback_node=g.node('ShaderNodeMath','SDF119Fallback');fallback_node.operation='ADD';g.put(fallback_node.inputs[0],fallback_value);fallback_node.inputs[1].default_value=0.
        selected=[]
        for k in range(2):
            value=scalar('DIVIDE',sums[k],scalar('MAXIMUM',totals[k],1.e-8))
            field=scalar('MULTIPLY',scalar('ADD',value,delta),scalar('MULTIPLY',softness,-2.))
            field=scalar('ADD',field,scalar('MULTIPLY',back_gate,
                scalar('SUBTRACT',dark_field,field)))
            strength=scalar('DIVIDE',totals[k],scalar('MAXIMUM',owners[k],1.e-8))
            selected.append(scalar('ADD',fallback_node.outputs[0],scalar('MULTIPLY',strength,scalar('SUBTRACT',field,fallback_node.outputs[0]))))
        result=g.node('ShaderNodeMath','SDF119Field');result.operation='ADD'
        g.put(result.inputs[0],selected[0]);g.put(result.inputs[1],scalar('MULTIPLY',factor,scalar('SUBTRACT',selected[1],selected[0])))
        # Scope intermediate nodes too, so a resolution rebuild retires them.
        for node in set(nodes)-before:
            if not node.name.startswith(prefix):node.name=prefix+'_'+node.name
    uv=nodes[prefix+'UV'];uv.uv_map=h.active_uv_map_name(source)
    for node in nodes:
        if node.name.startswith(prefix+'Atlas') and node.bl_idname=='ShaderNodeTexImage':
            if node.image is not images['source_distance_image']:node.image=images['source_distance_image']
        if node.name.startswith(prefix+'Owner') and node.bl_idname=='ShaderNodeTexImage':
            if node.image is not owner:node.image=owner
    for frame in range(2):
        selected_map=images['map_left_image' if current['mapping'][frame] else 'map_right_image']
        for k in range(4):
            node=nodes[prefix+'Map%d%d'%(frame,k)]
            if node.image is not selected_map:node.image=selected_map
    set_value('Factor',current['factor'])
    set_value('BacklightGate',current.get('backlight_gate',0.))
    for k,index in enumerate(current['indices']):
        for axis,value in zip('XYWH',current['manifest']['rects_px'][index]):set_value('Rect%d%s'%(k,axis),value)
        set_value('Channel'+str(k),float(current['channels'][k])/2.)
    softness=fragment.native_shadow_softness(bpy.context.scene.nose_toon_normal_settings,session.reference_size[0])
    set_value('Softness',softness);set_value('LightingHalfwidth',fragment.LIGHTING_FIELD_SCALE*softness)
    for socket,value in zip(nodes[prefix+'Light'].inputs,session.light):
        if abs(socket.default_value-float(value))>1.e-8:socket.default_value=float(value)
    destination=nodes[prefix+'Fallback'].inputs[0]
    # Keep the graph's backlight-aware fallback link; see the continuous path
    # above.  Only initialize it for a legacy graph with no link at all.
    if not destination.is_linked:g.put(destination,fallback)
    material['nnt_sdf_shape_material']=True
    return nodes[prefix+'Field'].outputs[0]
