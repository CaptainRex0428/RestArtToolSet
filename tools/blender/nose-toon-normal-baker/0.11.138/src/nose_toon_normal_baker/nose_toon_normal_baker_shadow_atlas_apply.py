"""Staged inverse lighting, exact surface writes and one atomic undo transaction.

Reference coordinates are independent of mesh UV. Only the final GPU conversion
uses the paint canvas UV and each owning triangle's tangent frame.
"""
import copy
import json
import math
import os
import time
import bpy
import numpy as np
from . import nose_toon_normal_baker_shadow_atlas_math as solver
from . import nose_toon_normal_baker_shadow_atlas_direct as correspondence
from . import nose_toon_normal_baker_shadow_atlas_continuity as continuity
from . import nose_toon_normal_baker_shadow_atlas_extrema as extrema
from . import nose_toon_normal_baker_shadow_atlas_field as continuous_field
from . import nose_toon_normal_baker_shadow_atlas_light as atlas_light
from . import nose_toon_normal_baker_shadow_atlas_material as atlas_material
from . import nose_toon_normal_baker_shadow_atlas_material_gpu as atlas_material_gpu
from . import nose_toon_normal_baker_face_initialize as face
from . import nose_toon_normal_baker_face_initialize_apply as base
from . import nose_toon_normal_baker_gpu_paint as paint
from . import nose_toon_normal_baker_surface_reference as surface
from . import nose_toon_normal_baker_undo as undo

HOST=None
_CACHE={}
ACTIVE_KEY='nose_normal_shadow_atlas_active'
SOURCE_KEY='nose_normal_shadow_atlas_source'
BACKUP_KEY='nose_normal_shadow_atlas_layers_backup'
KEYS=(ACTIVE_KEY,SOURCE_KEY,BACKUP_KEY)
LIGHT_KEYS=('sdf_preview_light_mode','shadow_preview_follow_light','shadow_preview_invert_light',
            'shadow_preview_light_rotation_x','shadow_preview_light_rotation_y','shadow_preview_light_rotation_z')


def active(context):
    return base.active(context)


def _plain(value):
    if hasattr(value,'to_dict'):return {k:_plain(v) for k,v in value.to_dict().items()}
    if hasattr(value,'to_list'):return value.to_list()
    if isinstance(value,dict):return {k:_plain(v) for k,v in value.items()}
    return copy.deepcopy(value)


def capture_state(op):
    settings=op._scene.nose_toon_normal_settings
    return dict(properties={k:_plain(op._obj.get(k)) for k in KEYS},
                atlas_preview_mode=getattr(op._scene.nose_shadow_atlas,'shadow_atlas_preview_mode','SDF_SHAPE'),
                preview_light={k:getattr(settings,k) for k in LIGHT_KEYS},
                groom=tuple(v.copy() for v in HOST._groom._values(op._obj)),
                auxiliary_blend=float(settings.aux_normal_blend),
                auxiliary_flags=dict(enabled=bool(getattr(op._gpu_session,'_auxiliary_paint_enabled',False)),
                    committed=bool(getattr(op._gpu_session,'_auxiliary_paint_committed',False)),
                    baked_factor=getattr(op._gpu_session,'_auxiliary_baked_factor',None),
                    owner_baked=bool(getattr(op._gpu_session,'_auxiliary_owner_object',None) is not None and op._gpu_session._auxiliary_owner_object.get('nose_normal_auxiliary_baked',False))),
                residual=getattr(op._gpu_session,'_shadow_structural_residual',None))


def state_bytes(state):
    # Include independent CPU layer snapshots in the existing undo memory
    # budget. Nested IDProperty arrays are copied to Python lists for reliable
    # restoration, so count their Python storage rather than GPU texels only.
    import sys
    def size(value):
        if isinstance(value,dict):return sys.getsizeof(value)+sum(size(k)+size(v) for k,v in value.items())
        if isinstance(value,(tuple,list)):return sys.getsizeof(value)+sum(size(v) for v in value)
        if isinstance(value,np.ndarray):return value.nbytes
        return sys.getsizeof(value)
    return size(state['properties'])+sum(v.nbytes for v in state['groom'])


def restore_state(context,op,state):
    atlas_light.clear_cache(op._obj)
    atlas_material_gpu.clear_cache(op._obj)
    for key,value in state['properties'].items():
        if value is None:op._obj.pop(key,None)
        else:op._obj[key]=value
    HOST._groom._set_values(op._obj,*state['groom'])
    from . import nose_toon_normal_baker_auxiliary_ui as auxiliary_ui
    auxiliary_ui._assign(context.scene.nose_toon_normal_settings,{'aux_normal_blend':state['auxiliary_blend']})
    for key,value in state.get('preview_light',{}).items():
        setattr(context.scene.nose_toon_normal_settings,key,value)
    context.scene.nose_shadow_atlas.shadow_atlas_preview_mode=state.get('atlas_preview_mode','SDF_SHAPE')
    session=op._gpu_session;flags=state.get('auxiliary_flags')
    if flags is not None:
        session._auxiliary_paint_enabled=flags['enabled'];session._auxiliary_paint_committed=flags['committed']
        if flags['baked_factor'] is None:
            if hasattr(session,'_auxiliary_baked_factor'):del session._auxiliary_baked_factor
        else:session._auxiliary_baked_factor=flags['baked_factor']
        owner=getattr(session,'_auxiliary_owner_object',None)
        if owner is not None:
            if flags['owner_baked']:owner['nose_normal_auxiliary_baked']=True
            else:owner.pop('nose_normal_auxiliary_baked',None)
    session._shadow_structural_residual=state.get('residual')
    op._live_compose_static=None
    for shadow in getattr(op,'_live_shadow_sessions',{}).values():
        shadow.last_key=None
    from . import nose_toon_normal_baker_auxiliary_ui as auxiliary_ui
    auxiliary_ui._store(context.scene.nose_toon_normal_settings,op._obj)


def reference_cache(host,context,obj,cache,op=None):
    """Use one reference lattice for atlas writing, viewing and export.

    Preview pixel resolution is independent of the resident 128px source
    reference. Reconstructing correction quaternions on a 512px display cache
    changes the authored source and cannot invert the same canonical paint.
    """
    if not obj.get(ACTIVE_KEY,False):return cache
    if op is None and context.window:
        op=host._active_normal_detail_paint_operator(context.window)
    core=getattr(op,'_consistent_structure',None) if getattr(op,'_obj',None)==obj else None
    from . import nose_toon_normal_baker_resolution as resolution
    size=resolution.STRUCTURE_SIZE
    if core is not None and not getattr(core,'closed',False):
        result=core.cache
    elif int(cache['width'])==size and not cache.get('_fast_resampled'):
        result=cache
    else:
        candidate=cache.get('interactive_cache')
        if candidate is not None and int(candidate['width'])==size and not candidate.get('_fast_resampled'):
            result=candidate
        else:
            pixels=host._sdf.resample_rgba_pixels(cache['source_pixels'],int(cache['width']),int(cache['height']),size,size)
            result=host._sdf_cache_level(context,context.scene,obj,size,size,pixels)
    # Match resolution.structure_for when exporting after reopening a file,
    # before a live GPU session has populated its inverse-reference registry.
    key=(obj.as_pointer(),int(result['width']),int(result['height']))
    if key not in host._legacy_source_tangent:
        host._legacy_source_tangent[key]=result['anatomy_cache']['corrected_tangent_normals']
    return result


def _options(options):
    frames=options.get('frames',[])
    if len(frames)<3:raise ValueError('至少导入三张阴影参考图')
    paths=[os.path.abspath(bpy.path.abspath(f['path'])) for f in frames]
    angles=np.asarray([float(f['angle_deg']) for f in frames],np.float32)
    if not np.isfinite(angles).all() or np.any(np.diff(angles)<=0):
        raise ValueError('图片角度必须按顺序递增；可在图片序列中调整角度和排序')
    return paths,angles


def _load(path):
    image=bpy.data.images.load(path,check_existing=False)
    try:
        image.colorspace_settings.name='Non-Color'
        w,h=map(int,image.size)
        data=np.empty(w*h*4,np.float32);image.pixels.foreach_get(data)
        return data.reshape(h,w,4)[::-1,:,:3].mean(axis=2).copy()
    finally:
        bpy.data.images.remove(image)


def _basis(resolved):
    frame=resolved['frame'];up=face._unit(frame['up']);front=face._unit(frame['forward'])
    right=face._unit(np.cross(up,front))
    return np.column_stack((right,up,front)),np.asarray(frame['origin']),float(frame['eye_distance'])


def _model_alignment(obj,resolved):
    basis,origin,scale=_basis(resolved)
    vertices=np.empty(len(obj.data.vertices)*3,np.float32)
    obj.data.vertices.foreach_get('co',vertices)
    coords=(vertices.reshape(-1,3)-origin)@basis/scale
    weights=resolved['front_surface']['vertex_weight']
    valid=(weights>.5)&(coords[:,1]>-1.65)&(coords[:,1]<resolved['front_surface']['top']+.01)
    selected=coords[valid]
    if len(selected)<8:raise ValueError('脸部有效表面不足，请先检查脸部校准')
    lo=np.percentile(selected[:,:2],.5,axis=0);hi=np.percentile(selected[:,:2],99.5,axis=0)
    if np.any(hi-lo<1.e-5):raise ValueError('脸部投影退化，请检查朝向')
    return dict(basis=basis,origin=origin,scale=scale,lo=lo,hi=hi,vertices=coords,valid=valid)


def _mapped(coords,alignment,analysis,options,*,physical_coords=None):
    if alignment['correspondence'].get('_source_model',False):
        from . import nose_toon_normal_baker_shadow_atlas_model as model
        if alignment.get('continuous_chart') is not None:
            return model.map_chart_points(coords,alignment['correspondence'],alignment['continuous_chart'],physical_coords=physical_coords)
        return model.map_points(coords,alignment['correspondence'])
    return correspondence.map_points(coords,alignment['correspondence'])


def _mapping_mode(options):
    mode=options.get('mapping_mode', 'SOURCE_MODEL' if options.get('source_path') else 'IMAGE_ONLY')
    if mode not in ('SOURCE_MODEL','IMAGE_ONLY'):
        raise ValueError('请选择原模型加图集，或仅阴影图集的对应方式')
    return mode


def _reference_steps(context,options):
    op=active(context)
    if op is None:raise ValueError('请先开始脸部法线细修')
    paths,angles=_options(options)
    mode=_mapping_mode(options)
    mapper=correspondence
    model_key=None
    if mode=='SOURCE_MODEL':
        from . import nose_toon_normal_baker_shadow_atlas_model as mapper
        model_key=mapper.cache_key(options)
    key=(tuple((p,os.stat(p).st_mtime_ns,os.stat(p).st_size) for p in paths),
         mode,model_key,
         json.dumps(options.get('reference_landmarks',{}) if options.get('manual_reference') and mode=='IMAGE_ONLY' else {},sort_keys=True))
    if _CACHE.get('key')==key:
        images=_CACHE['images'];analysis=_CACHE['analysis']
        yield {'progress':.18,'message':'已复用阴影图集'}
    else:
        values=[]
        for i,path in enumerate(paths):
            value=_load(path)
            if values and value.shape!=values[0].shape:raise ValueError('图集所有图片必须具有相同尺寸')
            values.append(value)
            yield {'progress':.02+.1*(i+1)/len(paths),'message':'读取参考图 %d / %d'%(i+1,len(paths))}
        images=np.stack(values);del values
        reference_analysis=mapper.analyze(images,options)
        analysis=solver.prepare_reference(images,analysis=reference_analysis)
        _CACHE.clear();_CACHE.update(key=key,images=images,analysis=analysis)
        yield {'progress':.18,'message':'已读取原模型的脸部 UV 与图集约束' if mode=='SOURCE_MODEL' else '图集轮廓与亮暗约束已分析'}
    # The preview and the subsequent generation use the same target mesh and
    # alignment settings. Reuse the expensive face calibration/target profile
    # between those two steps; only the small dictionaries that generation
    # annotates are copied, so the cached arrays remain read-only and exact.
    alignment_options = dict(
        source_path=options.get('source_path', ''),
        source_uv=options.get('source_uv', ''),
        offset=options.get('offset', (0., 0.)),
        scale=options.get('scale', (1., 1.)),
        landmark_offsets=options.get('landmark_offsets', ()),
        manual_reference=bool(options.get('manual_reference', False)),
        reference_landmarks=options.get('reference_landmarks', {}),
    )
    try:
        mesh_key = (op._obj.as_pointer(), op._obj.data.as_pointer(),
                    len(op._obj.data.vertices), len(op._obj.data.polygons))
    except (AttributeError, ReferenceError):
        mesh_key = (id(op._obj), id(getattr(op._obj, 'data', None)), 0, 0)
    alignment_key = (mesh_key, mode, model_key,
                     json.dumps(alignment_options, sort_keys=True, default=str))
    cached_alignment = _CACHE.get('alignment') if _CACHE.get('alignment_key') == alignment_key else None
    if cached_alignment is None:
        resolved=face.resolve_face(op._obj)
        base_alignment=_model_alignment(op._obj,resolved)
        base_mapping=mapper.prepare(op._obj,resolved,analysis,options)
        base_mapping['_source_model']=mode=='SOURCE_MODEL'
        base_alignment['correspondence']=base_mapping
        _CACHE['alignment_key']=alignment_key
        _CACHE['alignment_resolved']=resolved
        _CACHE['alignment']=base_alignment
    else:
        resolved=_CACHE['alignment_resolved']
        base_alignment=cached_alignment
        base_mapping=base_alignment['correspondence']
    alignment=dict(base_alignment)
    mapping=dict(base_mapping)
    if isinstance(base_mapping.get('chin_registration'), dict):
        mapping['chin_registration']=dict(base_mapping['chin_registration'])
    alignment['correspondence']=mapping
    yield {'progress':.20,'message':'已通过原模型表面建立目标脸与参考 UV 的对应' if mode=='SOURCE_MODEL' else '已将图集眼鼻嘴与当前脸部建立统一对应关系'}
    return dict(op=op,paths=paths,angles=angles,images=images,analysis=analysis,
                resolved=resolved,alignment=alignment)


def _image(name,rgb):
    h,w=rgb.shape[:2];image=bpy.data.images.get(name)
    if image is None:image=bpy.data.images.new(name,width=w,height=h,float_buffer=True)
    elif tuple(image.size)!=(w,h):image.scale(w,h)
    rgba=np.ones((h,w,4),np.float32);rgba[:,:,:3]=rgb
    image.colorspace_settings.name='Non-Color'
    image.pixels.foreach_set(rgba[::-1].reshape(-1));image.update()
    return image


def _face_camera(alignment,resolved,size,triangle_mask=None):
    """Actual target triangle coverage for preview, with no reference mesh."""
    profile=alignment['correspondence']['target_profile']
    extent=max(float(np.max(profile['width'])),.7)*1.06
    lo=np.array((-extent,profile['bottom']));hi=np.array((extent,profile['top']))
    v=alignment['vertices'];tri=resolved['front_surface']['triangle_vertices']
    weights=resolved['front_surface']['vertex_weight']
    chosen=weights[tri].mean(axis=1)>.5
    if triangle_mask is not None:chosen &= triangle_mask
    q=(v[:,:2]-lo)/(hi-lo)*np.array((size-1,-(size-1)))+np.array((0,size-1))
    camera=np.zeros((size,size,3),np.float64);depth=np.full((size,size),-np.inf)
    for indices in tri[chosen]:
        points=q[indices];a,b,c=points
        lower=np.maximum(np.floor(points.min(axis=0)).astype(int),0)
        upper=np.minimum(np.ceil(points.max(axis=0)).astype(int),size-1)
        if np.any(lower>upper):continue
        det=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
        if abs(det)<1.e-10:continue
        yy,xx=np.mgrid[lower[1]:upper[1]+1,lower[0]:upper[0]+1]
        one=((xx-a[0])*(c[1]-a[1])-(yy-a[1])*(c[0]-a[0]))/det
        two=((b[0]-a[0])*(yy-a[1])-(b[1]-a[1])*(xx-a[0]))/det
        bary=np.stack((1-one-two,one,two),axis=-1);xyz=bary@v[indices]
        hit=(bary.min(axis=-1)>=-1.e-8)&(xyz[:,:,2]>depth[yy,xx])
        camera[yy[hit],xx[hit]]=xyz[hit];depth[yy[hit],xx[hit]]=xyz[:,:,2][hit]
    return camera,np.isfinite(depth),lo,hi


def _retain_face_map_components(rgba, *, factor=4, keep_ratio=.40):
    """Remove detached UV islands from the runtime SDF correspondence map.

    A source head can contain ears, hair cards and tiny underside UV islands in
    the same canonical paint image.  Treating those islands as SDF surface
    owners creates the small detached shadow fragments seen around the cheeks
    and jaw.  The target face is split into at most a few large UV charts; keep
    only components comparable to the largest chart and leave eyes/mouth holes
    untouched inside those charts.
    """
    value=np.asarray(rgba,np.float32)
    h,w=value.shape[:2]
    valid=value[:,:,2]>.001
    step=max(1,int(factor)); hh=(h//step); ww=(w//step)
    if hh<4 or ww<4:return dict(components=0,kept=0,removed=0)
    coarse=valid[:hh*step,:ww*step].reshape(hh,step,ww,step).any(axis=(1,3))
    seen=np.zeros_like(coarse,bool);components=[]
    for y,x in zip(*np.where(coarse)):
        if seen[y,x]:continue
        stack=[(int(y),int(x))];seen[y,x]=True;ids=[]
        while stack:
            yy,xx=stack.pop();ids.append((yy,xx))
            for dy,dx in ((1,0),(-1,0),(0,1),(0,-1)):
                ny,nx=yy+dy,xx+dx
                if 0<=ny<hh and 0<=nx<ww and coarse[ny,nx] and not seen[ny,nx]:
                    seen[ny,nx]=True;stack.append((ny,nx))
        components.append(ids)
    if len(components)<=1:return dict(components=len(components),kept=len(components),removed=0)
    sizes=sorted((len(c) for c in components),reverse=True);largest=sizes[0]
    cutoff=max(256,int(largest*float(keep_ratio)))
    retained=[c for c in components if len(c)>=cutoff]
    if not retained:retained=[max(components,key=len)]
    keep=np.zeros_like(coarse,bool)
    for component in retained:
        yy,xx=np.asarray(component,np.int32).T;keep[yy,xx]=True
    # Max-pooled coarse components conservatively cover their original texels;
    # clear only complete blocks outside retained face charts.
    remove=(~np.repeat(np.repeat(keep,step,axis=0),step,axis=1))[:h,:w]
    removed=valid&remove
    if np.any(removed):
        value[removed,2]=0.;value[removed,:2]=0.;value[removed,3]=0.
    return dict(components=len(components),kept=len(retained),removed=int(np.count_nonzero(removed)),cutoff=cutoff)


def prepare_preview(context,options):
    steps=_reference_steps(context,options)
    while True:
        try:next(steps)
        except StopIteration as end:prepared=end.value;break
    analysis=prepared['analysis'];alignment=prepared['alignment'];mapping=alignment['correspondence'];size=512
    y,x=np.mgrid[0:size,0:size];grid=np.column_stack((x.ravel(),y.ravel()))/(size-1)
    frame=prepared['images'][len(prepared['images'])//2]
    gray=solver.sample_image(frame,grid).reshape(size,size)
    reference=np.repeat(gray[:,:,None],3,axis=2)
    camera,covered,lo,hi=_face_camera(alignment,prepared['resolved'],size,mapping.get('target_triangle_mask'))
    uv=_mapped(camera.reshape(-1,3),alignment,analysis,options)
    valid=covered.reshape(-1)&np.all((uv>=0)&(uv<=1),axis=1)
    values=solver.sample_image(frame,uv)
    target=np.full((size*size,3),.16,np.float32);target[valid]=values[valid,None];target=target.reshape(size,size,3)
    colors=((1.,.15,.8),(.1,.8,1.),(1.,.6,.1),(.2,1.,.3))
    for key,color in zip(('left_eye','right_eye','nose','mouth'),colors):
        point=mapping['image_anchors'].get(key)
        if point is not None:
            px,py=np.rint(np.asarray(point)*(size-1)).astype(int)
            if 6<=px<size-6 and 6<=py<size-6:
                reference[py-1:py+2,px-6:px+7]=color;reference[py-6:py+7,px-1:px+2]=color
        anchor=mapping['target_anchors'].get(key,mapping['target_anchors'].get('nose_tip') if key=='nose' else None)
        if anchor is not None:
            p=(np.asarray(anchor[:2])-lo)/(hi-lo)
            px,py=np.rint(np.array((p[0],1-p[1]))*(size-1)).astype(int)
            if 6<=px<size-6 and 6<=py<size-6:
                target[py-1:py+2,px-6:px+7]=color;target[py-6:py+7,px-1:px+2]=color
    source_model=bool(mapping.get('_source_model'))
    panels=[dict(title='原模型 UV · 对应位置' if source_model else '参考图 · 识别点',image=_image('NNT_ShadowAtlas_ReferenceFace',reference)),
            dict(title='当前脸 · 对应位置',image=_image('NNT_ShadowAtlas_TargetFace',target))]
    warnings=list(mapping.get('warnings',analysis.get('warnings',[])))
    return dict(image=_image('NNT_ShadowAtlas_Alignment',np.concatenate((reference,target),axis=1)),
        panels=panels,alignment_valid=bool(mapping.get('alignment_valid',True)),
        status=('左：原模型 UV 上的五官位置；右：映射到当前脸部的阴影。请核对鼻部、嘴角和侧脸。' if source_model
                else '左：图集中的对应点；右：当前模型上的阴影形状。五官对齐后再生成法线。'),
        warning='；'.join(warnings),landmarks=mapping['image_anchors'],reference_landmarks=mapping['image_anchors'],
        confidence=float(mapping.get('confidence',0)),method=mapping['method'])


def _comparison_surface(prepared,reference,composed,width,height,size=256,full_surface=False,skin_only=False,return_coverage=False):
    """Raster actual surface triangles into a dense, measured front preview.

    UVs interpolate across each genuine triangle, then sample the committed GPU
    normal texture. No sparse sample splats, inpainting, or nearest-point fills.
    """
    alignment=prepared['alignment'];mapping=alignment['correspondence']
    camera,coverage,lo,hi=_face_camera(alignment,prepared['resolved'],size,
                                     mapping.get('target_triangle_mask'))
    xyz=(np.asarray(reference.metadata['positions'])-alignment['origin'])@alignment['basis']/alignment['scale']
    triangles=np.asarray(reference.metadata['vertices']);triangle_uv=np.asarray(reference.metadata['uv'])
    projected=(xyz[:,:2]-lo)/(hi-lo)*np.array((size-1,-(size-1)))+np.array((0,size-1))
    depth=np.full((size,size),-np.inf);paint_uv=np.zeros((size,size,2),np.float32)
    visible_positions=np.zeros((size,size,3),np.float64)
    visible_bary=np.zeros((size,size,3),np.float64)
    measured=np.zeros((size,size),bool);owning_triangle=np.full((size,size),-1,np.int32)
    skin_triangles=mapping.get('target_triangle_mask') if skin_only else None
    for triangle_index,(indices,uv) in enumerate(zip(triangles,triangle_uv)):
        # Generation-time extrema must use only the eligible skin shell.
        # Diagnostic sampling deliberately retains the visible eye layers.
        if skin_triangles is not None and (triangle_index>=len(skin_triangles) or not skin_triangles[triangle_index]):continue
        points=projected[indices];a,b,c=points
        lower=np.maximum(np.floor(points.min(axis=0)).astype(int),0)
        upper=np.minimum(np.ceil(points.max(axis=0)).astype(int),size-1)
        if np.any(lower>upper):continue
        det=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
        if abs(det)<1.e-10:continue
        yy,xx=np.mgrid[lower[1]:upper[1]+1,lower[0]:upper[0]+1]
        one=((xx-a[0])*(c[1]-a[1])-(yy-a[1])*(c[0]-a[0]))/det
        two=((b[0]-a[0])*(yy-a[1])-(b[1]-a[1])*(xx-a[0]))/det
        bary=np.stack((1-one-two,one,two),axis=-1);positions=bary@xyz[indices]
        hit=bary.min(axis=-1)>=-1.e-8
        # A skin-only raster is a generation aid. Actual result diagnostics
        # must depth-test ALL geometry, including the eye/mouth layers in
        # front of the skin. A skin depth band is not visible-face coverage.
        if skin_only:
            hit &= coverage[yy,xx]
            hit &= np.abs(positions[:,:,2]-camera[yy,xx,2])<.015
        hit &= positions[:,:,2]>depth[yy,xx]
        if not hit.any():continue
        paint_uv[yy[hit],xx[hit]]=(bary@uv)[hit]
        visible_positions[yy[hit],xx[hit]]=positions[hit]
        visible_bary[yy[hit],xx[hit]]=bary[hit]
        depth[yy[hit],xx[hit]]=positions[:,:,2][hit];measured[yy[hit],xx[hit]]=True
        owning_triangle[yy[hit],xx[hit]]=triangle_index
    # Match the owner-aware viewport sampler. Preserve actual mesh directions
    # for chart slivers with no canonical tap rather than hiding those layers.
    fallback=surface.exact_surface_numpy(reference.metadata,owning_triangle.ravel(),
        visible_bary.reshape(-1,3),paint_uv.reshape(-1,2))[1]
    normals=surface.sample_object_normal_numpy(composed,composed[:,3:4],
        paint_uv.reshape(-1,2),owning_triangle.ravel(),reference.metadata,
        width=width,height=height,fallback=fallback)
    normals=(normals@alignment['basis']).reshape(size,size,3)
    length=np.linalg.norm(normals,axis=2)
    normals/=np.maximum(length[:,:,None],1.e-8)
    camera=visible_positions if not skin_only else camera
    image_uv=_mapped(camera.reshape(-1,3),alignment,prepared['analysis'],{}).reshape(size,size,2)
    measured &= np.isfinite(normals).all(axis=2)&(length>.5)
    if full_surface:return normals,measured,camera,lo,hi
    actual_coverage=measured.copy()
    eligibility=mapping.get('target_triangle_mask')
    if eligibility is not None:
        valid_owner=(owning_triangle>=0)&(owning_triangle<len(eligibility))
        measured &= valid_owner & eligibility[np.clip(owning_triangle,0,len(eligibility)-1)]
    measured &= np.all((image_uv>=0)&(image_uv<=1),axis=2)
    measured &= solver.sample_image(prepared['analysis']['valid_mask'].astype(np.float32),image_uv)>.5
    if return_coverage:return normals,image_uv,measured,actual_coverage
    return normals,image_uv,measured


def _comparison_image(prepared,evidence,shadow,reference):
    composed=np.asarray(shadow.composed_source_texture.read(),np.float32).reshape(-1,4)
    actual=composed[evidence['indices'],:3]
    comparison=solver.compare_reference(prepared['images'],prepared['angles'],evidence['image_uv'],
                                        actual@evidence['basis'],threshold=evidence['threshold'],softness=evidence['softness'])
    hard=solver.compare_reference(prepared['images'],prepared['angles'],evidence['image_uv'],
                                  actual@evidence['basis'],threshold=evidence['threshold'],softness=0.)
    evidence['actual_object']=actual.copy();evidence['actual']=comparison['actual']
    evidence['difference']=comparison['difference']
    evidence['actual_hard']=hard['actual'];evidence['hard_difference']=hard['difference']
    evidence['hard_classification_mismatch']=(hard['actual']>=.5)!=(hard['reference']>=.5)
    if 'continued_indices' in evidence:
        evidence['continued_actual_object']=composed[evidence['continued_indices'],:3].copy()
    if 'mirror_uv' in evidence:
        other=solver.compare_reference(prepared['images'],-prepared['angles'],evidence['mirror_uv'],
                                        actual@evidence['basis'],threshold=evidence['threshold'],softness=evidence['softness'])
        evidence['mirrored_valid']=(np.all((evidence['mirror_uv']>=0)&(evidence['mirror_uv']<=1),axis=1)
            &(solver.sample_image(prepared['analysis']['valid_mask'].astype(np.float32),evidence['mirror_uv'])>.5))
        evidence['mirrored_difference']=other['difference']
    size=256
    normals,image_uv,valid,actual_coverage=_comparison_surface(prepared,reference,composed,
                                              evidence['width'],evidence['height'],size,return_coverage=True)
    dense=solver.compare_reference(prepared['images'],prepared['angles'],image_uv.reshape(-1,2),
                                   normals.reshape(-1,3),threshold=evidence['threshold'],softness=evidence['softness'])
    evidence['comparison_measured_pixels']=int(valid.sum())
    evidence['comparison_actual_visible_pixels']=int(actual_coverage.sum())
    evidence['comparison_resolution']=size
    rgb=np.full((size*len(prepared['angles']),size*3,3),.15,np.float32)
    for frame in range(len(prepared['angles'])):
        panel=rgb[frame*size:(frame+1)*size]
        gray=dense['reference'][:,frame].reshape(size,size)
        value=dense['actual'][:,frame].reshape(size,size)
        error=dense['difference'][:,frame].reshape(size,size)
        panel[:,:size][valid]=gray[valid,None]
        panel[:,size:2*size][actual_coverage]=value[actual_coverage,None]
        panel[:,2*size:][valid]=np.column_stack((error[valid],np.zeros(valid.sum()),np.zeros(valid.sum())))
    return _image('NNT_ShadowAtlas_Comparison',rgb)


def set_preview_angle(context,angle,basis=None):
    """Show the fitted horizontal light in the target's anatomical frame."""
    from mathutils import Vector
    op=active(context)
    if op is None:raise ValueError('请先开始脸部法线细修')
    if basis is None:
        raw=op._obj.get(SOURCE_KEY)
        if not raw:raise ValueError('请先生成阴影图集法线')
        basis=json.loads(raw)['alignment']['basis']
    angle=float(angle)
    if not math.isfinite(angle):raise ValueError('灯光角度必须为有限数值')
    radians=math.radians(angle)
    light=np.asarray(basis)@np.array((-math.sin(radians),0.,math.cos(radians)))
    rotation=Vector((0.,0.,-1.)).rotation_difference(Vector(light.tolist())).to_euler('XYZ')
    settings=context.scene.nose_toon_normal_settings
    settings.sdf_preview_light_mode='MANUAL'
    settings.shadow_preview_follow_light=False
    settings.shadow_preview_invert_light=False
    for axis,value in zip('xyz',rotation):
        setattr(settings,'shadow_preview_light_rotation_'+axis,math.degrees(value))
    for shadow in getattr(op,'_live_shadow_sessions',{}).values():shadow.last_key=None
    if context.area:context.area.tag_redraw()


def _commit(context,op,staged,staged_base,metadata,material_staged=None):
    undo._commit(op);undo._reset_stroke(op);undo._begin(op,'atlas')
    journal=undo._journal(op);pending=journal['pending'];session=op._gpu_session
    previous=(session.canonical_texture,session.base_texture)
    try:
        state=pending['atlas_state'];directions,weights=state['groom']
        # Preserve original contributions once. Reset active groom weights so
        # new grooming edits work immediately rather than disabling the tool.
        if BACKUP_KEY not in op._obj:
            backup=dict(groom_directions=directions.reshape(-1).tolist(),
                groom_weights=weights.tolist(),auxiliary_blend=state['auxiliary_blend'])
            residual=state.get('residual')
            if residual is not None:
                backup['residual_size']=[int(residual.width),int(residual.height)]
                backup['residual_values']=np.asarray(residual.read(),np.float32).reshape(-1).tolist()
            op._obj[BACKUP_KEY]=backup
        HOST._groom._set_values(op._obj,directions,np.zeros_like(weights))
        from . import nose_toon_normal_baker_auxiliary_ui as auxiliary_ui
        auxiliary_ui._assign(context.scene.nose_toon_normal_settings,{'aux_normal_blend':0.})
        session._auxiliary_paint_enabled=False
        session._auxiliary_paint_committed=False
        if hasattr(session,'_auxiliary_baked_factor'):del session._auxiliary_baked_factor
        auxiliary_ui._store(context.scene.nose_toon_normal_settings,op._obj)
        op._obj[ACTIVE_KEY]=True;op._obj[SOURCE_KEY]=json.dumps(metadata,ensure_ascii=False)
        atlas_light.clear_cache(op._obj)
        atlas_material_gpu.clear_cache(op._obj)
        context.scene.nose_shadow_atlas.shadow_atlas_preview_mode='SDF_SHAPE'
        set_preview_angle(context,metadata['preview_angle_deg'],metadata['alignment']['basis'])
        session.canonical_texture=staged;session.base_texture=staged_base
        session._shadow_structural_residual=None
        session.canonical_update_count+=1
        op._live_compose_static=None
        base._refresh(context,op)
        if material_staged is not None:
            actual=np.asarray(op._live_shadow_sessions['full'].composed_source_texture.read(),np.float32).reshape(-1,4).copy()
            baseline_image=material_staged['images']['baseline_image']
            owner=np.empty(len(actual)*4,np.float32);baseline_image.pixels.foreach_get(owner)
            actual[:,3]=owner.reshape(-1,4)[:,3]
            atlas_material_gpu.rebaseline(material_staged,actual.reshape(session.height,session.width,4))
            metadata['material']=material_staged['manifest']
            op._obj[SOURCE_KEY]=json.dumps(metadata,ensure_ascii=False)
            atlas_material_gpu.clear_cache(op._obj)
            for shadow in getattr(op,'_live_shadow_sessions',{}).values():shadow.last_key=None
            base._refresh(context,op)
        journal['changed']=True;undo._commit(op)
        if material_staged is not None:atlas_material_gpu.commit(material_staged)
        atlas_material_gpu.retire_unreferenced(HOST,operators=(op,))
    except Exception:
        session.canonical_texture,session.base_texture=previous
        restore_state(context,op,pending['atlas_state'])
        try:base._refresh(context,op)
        except Exception:pass
        undo._release(pending);journal['pending']=None;journal['changed']=False
        undo._status(op,journal)
        raise


def restore_layers(context):
    op=active(context)
    if op is None:raise ValueError('请先开始脸部法线细修')
    saved=_plain(op._obj.get(BACKUP_KEY))
    if not saved:raise ValueError('没有已保存的原叠加层')
    base.finish_pending_interaction(context,op)
    undo._begin(op,'atlas');journal=undo._journal(op);pending=journal['pending']
    try:
        directions=np.asarray(saved['groom_directions'],np.float32).reshape(-1,3)
        weights=np.asarray(saved['groom_weights'],np.float32)
        if len(weights)!=len(op._obj.data.vertices):raise ValueError('模型拓扑已改变，无法恢复原梳理层')
        HOST._groom._set_values(op._obj,directions,weights)
        from . import nose_toon_normal_baker_auxiliary_ui as auxiliary_ui
        auxiliary_ui._assign(context.scene.nose_toon_normal_settings,{'aux_normal_blend':float(saved['auxiliary_blend'])})
        auxiliary_ui._store(context.scene.nose_toon_normal_settings,op._obj)
        op._obj[ACTIVE_KEY]=False
        if 'residual_values' in saved:
            rw,rh=saved['residual_size']
            op._gpu_session._shadow_structural_residual=paint._texture(op._gpu_session.gpu_module,rw,rh,'R32F',np.asarray(saved['residual_values'],np.float32))
        else:op._gpu_session._shadow_structural_residual=None
        op._live_compose_static=None
        base._refresh(context,op);journal['changed']=True;undo._commit(op)
        atlas_material_gpu.retire_unreferenced(HOST,operators=(op,))
    except Exception:
        restore_state(context,op,pending['atlas_state'])
        undo._release(pending);journal['pending']=None;journal['changed']=False
        raise
    return {'status':'原曲线、梳理和辅助法线叠加已恢复，可撤销'}


def generate_steps(context,options):
    """Yield cancellable stages; publish pixels/layers only in the final step."""
    started=time.perf_counter();prepared=yield from _reference_steps(context,options)
    op=prepared['op'];session=op._gpu_session
    if session is None or getattr(op,'_runtime_backend','')!='GPU_COMPUTE':
        raise ValueError('阴影图集生成需要 GPU 绘制会话')
    if op._curve_edit_active(context):raise ValueError('请先结束当前曲线编辑')
    base.finish_pending_interaction(context,op)
    HOST._live_shadow.update(HOST,context,op,interactive=False)
    shadow=op._live_shadow_sessions['full']
    reference=None;temporary_shadow=None;temporary_image=None;material_staged=None
    try:
        if getattr(shadow,'surface',None) is None:
            # Authored GFN uses its legacy display path until atlas commit.
            # Prepare exact source composition privately, without changing the
            # live renderer or object mode if the artist cancels generation.
            from . import nose_toon_normal_baker_consistent_shadow as consistent
            temporary_image=bpy.data.images.new('NNT_ShadowAtlas_Staging',width=shadow.width,height=shadow.height,float_buffer=True)
            temporary_shadow=consistent.SurfacePresentationSession(HOST,context,op,shadow.structure,shadow.cache,temporary_image)
            HOST._live_shadow._render(HOST,context,op,temporary_shadow,shadow.cache)
            shadow=temporary_shadow
        reference=surface.build(HOST,context,op._obj,session.gpu_module,
                                shadow.structure.cache,session.width,session.height)
        geometry=np.asarray(reference.geometry_texture.read(),np.float32).reshape(-1,4).copy()
        depth=float(HOST._normal_detail_depth_factor(context.scene.nose_toon_normal_settings,op._normal_image))
        if depth<=1.e-6:raise ValueError('法线细修深度为零，请先提高深度')
        # The resident composition is retained only for protection/outside.
        # It may contain a previous atlas result: it is not a geometric prior
        # for a new reconstruction, including its vertical component.
        prior=np.asarray(shadow.composed_source_texture.read(),np.float32).reshape(-1,4).copy()
        freeze=np.asarray(session.freeze_texture.read(),np.float32).reshape(-1).copy() if op._freeze_enabled else None
        if len(prior)!=session.width*session.height:raise ValueError('法线预览与绘制画布尺寸不一致')
        # Atlas priority disables old layers globally. Preserve their visible
        # contribution outside the fitted face by rebasing the complete valid
        # surface into the new canvas, including fully protected texels.
        target=prior.copy();target[:,3]=(geometry[:,0]>.5).astype(np.float32)
        diagnostic=[];counts=[];affected=0;constant_pixels=0;mapped_skin_pixels=0
        # Geometry-space coverage is retained only during generation. It is
        # independent of paint UV islands and never runs in brush events.
        skin_coords=np.zeros((len(target),3),np.float32)
        mesh_base=np.zeros((len(target),3),np.float32)
        skin_front=np.zeros(len(target),np.float32)
        skin_eligible=np.zeros(len(target),bool)
        fitted_mask=np.zeros(len(target),bool)
        reliable_mask=np.zeros(len(target),bool)
        phase_lower=np.full(len(target),np.nan,np.float32)
        phase_upper=np.full(len(target),np.nan,np.float32)
        source_gray=np.zeros(len(target),bool)
        # Canonical maps carry the actual owner for seam-aware material taps.
        # Static artwork is included; only normal fitting needs changing labels.
        material_right=np.zeros((len(target),4),np.float32)
        material_left=np.zeros((len(target),4),np.float32)
        yield {'progress':.25,'message':'已建立模型与参考图的公共脸部坐标'}
        alignment=prepared['alignment'];resolved=prepared['resolved'];analysis=prepared['analysis']
        angles=prepared['angles'];images=prepared['images'];settings=context.scene.nose_toon_normal_settings
        continuous_chart=None
        if alignment['correspondence'].get('_source_model',False):
            from . import nose_toon_normal_baker_shadow_atlas_chart as shadow_chart
            continuous_chart=shadow_chart.prepare(images,angles,analysis,
                size=min(2048,max(1024,int(session.width))),mapping=alignment['correspondence'])
            registration=alignment['correspondence']['chin_registration']
            rim=continuous_chart.get('source_rim',{})
            registration['source_rim']=rim
            registration['contour']=dict(enabled=bool(rim.get('enabled',False)),
                source_rim_margin=.02,depth_slope=.5,deep_continuation=True,domain_after_shell=True,domain_mouth_limit=True,
                policy='SOURCE_LIT_RIM_CONTINUATION_TARGET_GEOMETRIC_YZ_CONTOUR')
            alignment['continuous_chart']=continuous_chart
            images=continuous_chart['images']
            # Fit and diagnose the same continuous reference shown by the
            # material. UV islands remain input observations, never output cuts.
            chart_analysis=dict(analysis,valid_mask=continuous_chart['valid_mask'],
                mask=continuous_chart['valid_mask'],bounds=(0.,0.,1.,1.))
            chart_analysis.pop('distances',None)
            analysis=solver.prepare_reference(images,analysis=chart_analysis)
            prepared['images']=images;prepared['analysis']=analysis
        threshold=float(settings.shadow_preview_threshold)
        # Use the material's shared conversion, rather than treating its
        # fixed structural-field softness as a hard N dot L classifier.
        from . import nose_toon_normal_baker_fragment as fragment
        native_reference_width=int(shadow.structure.width)
        native_field_softness=fragment.native_shadow_softness(settings,native_reference_width)
        lighting_softness=fragment.native_lighting_softness(settings,native_reference_width)
        count=len(target)
        # Keep the generator responsive while reducing Python/NumPy dispatch
        # overhead.  64K texels stay well below the resident atlas buffers;
        # the output and fitting math are unchanged.
        chunk_size=65536
        valid_mask_float=analysis['valid_mask'].astype(np.float32)
        target_profile=alignment['correspondence']['target_profile']
        target_rows=target_profile['rows']
        target_width=target_profile['width']
        for start in range(0,count,chunk_size):
            end=min(count,start+chunk_size)
            points,covered,paint_uv,tri,bary=base._surface_samples(reference,geometry,start,end,session.width,session.height)
            geometric_normal=surface.exact_surface_numpy(reference.metadata,tri,bary,paint_uv)[1]
            # Reference angles contain horizontal light information only.
            # Explicitly remove the unobserved vertical response, rather than
            # letting a prior canvas/mesh Ny produce extra forehead light bands.
            geometric_face=geometric_normal@alignment['basis']
            horizontal_length=np.linalg.norm(geometric_face[:,(0,2)],axis=1,keepdims=True)
            horizontal=geometric_face[:,(0,2)]/np.maximum(horizontal_length,1.e-8)
            horizontal=np.where(horizontal_length>1.e-6,horizontal,np.array((0.,1.)))
            geometric_face=np.column_stack((horizontal[:,0],np.zeros(len(horizontal)),horizontal[:,1]))
            geometric_normal=geometric_face@alignment['basis'].T
            mesh_base[start:end]=geometric_normal
            coordinates=(points-alignment['origin'])@alignment['basis']/alignment['scale']
            mapped=_mapped(coordinates,alignment,analysis,options)
            reflected=coordinates.copy();reflected[:,0]*=-1
            mirror_uv=_mapped(reflected,alignment,analysis,options,physical_coords=coordinates)
            front=face._front_weight(coordinates,resolved['front_surface'],tri,bary)
            skin_coords[start:end]=coordinates
            skin_front[start:end]=front
            valid=covered&(front>.5)&np.all((mapped>=0)&(mapped<=1),axis=1)
            skin_eligible[start:end]=covered & (front>.001) & np.all((mapped>=0)&(mapped<=1),axis=1)
            eligibility=alignment['correspondence'].get('target_triangle_mask')
            if eligibility is not None:
                tri_valid=(tri>=0)&(tri<len(eligibility))
                valid &= tri_valid & eligibility[np.clip(tri,0,len(eligibility)-1)]
                skin_eligible[start:end]=covered & tri_valid & eligibility[np.clip(tri,0,len(eligibility)-1)]
                if alignment['correspondence'].get('_source_model',False):
                    from . import nose_toon_normal_baker_shadow_atlas_model as model
                    skin_eligible[start:end] &= model.target_surface_valid(coordinates,alignment['correspondence'])
            for mapping_image,source_uv in ((material_right,mapped),(material_left,mirror_uv)):
                material_valid=(skin_eligible[start:end] & (front>.001)
                    & np.isfinite(source_uv).all(axis=1) & np.all((source_uv>=0)&(source_uv<=1),axis=1))
                material_valid &= solver.sample_image(valid_mask_float,source_uv)>.5
                # A frozen texel retains its existing normal presentation.
                if freeze is not None:material_valid &= freeze[start:end]<1.
                mapping_image[start:end,:2]=source_uv
                # Fade the SDF contribution toward the rear/side shell instead
                # of letting low-confidence edge texels become isolated dark
                # islands. The front face remains at strength 1.
                edge_strength=np.clip((front-.35)/.40,0.,1.)
                # Side-chart UV islands can remain connected to a legitimate
                # authored region and reappear as detached cheek/jaw strips
                # under oblique light. Fade the outer lateral profile to the
                # continuous geometric-normal fallback while keeping the
                # central face SDF boundary unchanged.
                face_width=np.interp(coordinates[:,1],target_rows,target_width)
                lateral=np.abs(coordinates[:,0])/np.maximum(face_width,.15)
                q=np.clip((lateral-.65)/.25,0.,1.)
                edge_strength*=1.-q*q*(3.-2.*q)
                strength=edge_strength*material_valid.astype(np.float32)
                if continuous_chart is not None:
                    # The reliable SDF was extended over the entire face.
                    # Blending a different classifier here creates new zero
                    # contours at the forehead and outer cheek.
                    strength=material_valid.astype(np.float32)
                if freeze is not None:strength*=1.-np.clip(freeze[start:end],0.,1.)
                mapping_image[start:end,2]=strength
                mapping_image[start:end,3]=np.where(covered,tri+1,0)
            # Rebuild the eligible skin from model normals every time. Keeping
            # unknown/static pixels from an earlier painted atlas makes the
            # same model+images depend on its generation history and retains
            # exactly the old forehead phase bands we are replacing.
            reset=skin_eligible[start:end] & (front>.001)
            if freeze is None:
                target[start:end,:3][reset]=geometric_normal[reset]
            else:
                protection=np.clip(freeze[start:end,None],0.,1.)
                rebuilt=geometric_normal*(1.-protection)+prior[start:end,:3]*protection
                length=np.linalg.norm(rebuilt,axis=1,keepdims=True)
                rebuilt=np.where(length>1.e-8,rebuilt/np.maximum(length,1.e-8),prior[start:end,:3])
                reset &= freeze[start:end]<1.
                target[start:end,:3][reset]=rebuilt[reset]
            if freeze is not None:valid &= freeze[start:end]<1.
            valid &= solver.sample_image(valid_mask_float,mapped)>.5
            # Constant artwork does not identify a light-transition direction.
            # Even known skin may contain fixed occlusion/background shading.
            # Do not turn such underdetermined values into arbitrary normals.
            observed=np.column_stack([solver.sample_image(im,mapped) for im in images])
            labels=observed>=.5
            source_gray[start:end]=np.any((observed>.01)&(observed<.99),axis=1)
            varying=np.any(labels,axis=1) & ~np.all(labels,axis=1)
            mapped_skin_pixels+=int(np.count_nonzero(valid))
            if alignment['correspondence'].get('_source_model',False):
                constant_pixels+=int(np.count_nonzero(valid & ~varying))
            valid &= varying
            if not np.any(valid):
                yield {'progress':.25+.58*end/count,'message':'扫描有效脸部区域'}
                continue
            fitted=solver.fit_normals(images,angles,mapped,geometric_normal@alignment['basis'],
                valid=valid,mirror=bool(options.get('mirror',True)),mirror_uv=mirror_uv,
                threshold=threshold,prepared=analysis,observed=observed,
                chunk_size=len(mapped))
            use=fitted['valid'];normals=fitted['normals']@alignment['basis'].T
            if freeze is not None:
                protection=np.clip(freeze[start:end,None],0.,1.)
                blended=normals*(1.-protection)+prior[start:end,:3]*protection
                length=np.linalg.norm(blended,axis=1,keepdims=True)
                normals=np.where(length>1.e-8,blended/np.maximum(length,1.e-8),prior[start:end,:3])
            target[start:end,:3][use]=normals[use]
            fitted_mask[start:end]=use
            reliable_mask[start:end]=use & labels[:,0] & ~labels[:,-1] & ~np.any(labels[:,1:] & ~labels[:,:-1],axis=1)
            crossing=np.argmax(labels[:,:-1]&~labels[:,1:],axis=1)
            half=math.acos(np.clip(threshold,-1.,1.))
            phase_lower[start:end]=half-np.deg2rad(angles[crossing+1])
            phase_upper[start:end]=half-np.deg2rad(angles[crossing])
            affected+=int(np.count_nonzero(use));counts.append(fitted['valid_count'])
            diagnostic.append({k:v for k,v in fitted.items() if k not in ('normals','valid')})
            # Compact independently recomputable validation data. No complete
            # N*K matrices are retained on a high-resolution paint canvas.
            if '_samples' not in prepared:prepared['_samples']=[]
            ids=np.flatnonzero(use)[::max(1,int(np.count_nonzero(use)//256))][:256]
            if len(ids):prepared['_samples'].append(dict(indices=ids+start,image_uv=mapped[ids],mirror_uv=mirror_uv[ids],face=normals[ids]@alignment['basis']))
            yield {'progress':.25+.58*end/count,'message':'拟合法线 %d%%'%(100*end/count)}
        if not affected:raise ValueError('参考图与模型没有有效重叠，请检查脸部对齐预览')
        yield {'progress':.84,'message':'共同求解脸部的连续阴影转向'}
        donors=reliable_mask.copy()
        profile=alignment['correspondence']['target_profile']
        extent=float(np.max(profile['width']))+.4
        continuation_bounds=([-extent,profile['bottom']-.4],[extent,profile['top']+.4])
        static_donor_count=0
        if freeze is not None:donors &= freeze<.01
        field_eligible=skin_eligible & (skin_front>.001)
        if freeze is not None:field_eligible &= freeze<=0.
        field_normals,field_metrics=continuous_field.regularize(skin_coords,
            mesh_base@alignment['basis'],target[:,:3]@alignment['basis'],
            reliable_mask & field_eligible,phase_lower,phase_upper,source_gray & fitted_mask,
            field_eligible,continuation_bounds,threshold=threshold,
            fixed_mask=fitted_mask & ~reliable_mask)
        if field_metrics['applied']:
            target[field_eligible,:3]=field_normals[field_eligible]@alignment['basis'].T
            chart=dict(valid=False)
        else:
            chart=continuity.build(skin_coords[donors],target[donors,:3]@alignment['basis'],
                np.ones(int(np.count_nonzero(donors)),bool),continuation_bounds)
        extended=0;continued_samples=[]
        if field_metrics['applied']:extended=int(np.count_nonzero(field_eligible & ~fitted_mask))
        for start in range(0,count,chunk_size):
            end=min(count,start+chunk_size)
            use=skin_eligible[start:end] & ~fitted_mask[start:end] & (skin_front[start:end]>.001) & (not field_metrics['applied'])
            if freeze is not None:use &= freeze[start:end]<1.
            ids=np.flatnonzero(use)+start
            if len(ids):
                direction,distance,available=continuity.sample(skin_coords[ids],chart)
                # Fit the complete visible band; taper toward remote/unmapped
                # skin and the rear skull rather than cutting at an image edge.
                weight=(1.-face._smooth(.12,.35,distance))*face._smooth(0.,.45,skin_front[ids])
                weight*=available
                old=mesh_base[ids]@alignment['basis']
                a=np.arctan2(old[:,0],old[:,2]);b=np.arctan2(direction[:,0],direction[:,1])
                a+=np.arctan2(np.sin(b-a),np.cos(b-a))*weight
                radius=np.sqrt(np.maximum(0.,1.-np.clip(old[:,1],-1.,1.)**2))
                value=np.column_stack((radius*np.sin(a),old[:,1],radius*np.cos(a)))
                if freeze is not None:
                    protection=np.clip(freeze[ids,None],0.,1.)
                    protected=prior[ids,:3]@alignment['basis']
                    value=value*(1.-protection)+protected*protection
                    length=np.linalg.norm(value,axis=1,keepdims=True)
                    value=np.where(length>1.e-8,value/np.maximum(length,1.e-8),protected)
                changed=weight>1.e-6
                target[ids[changed],:3]=value[changed]@alignment['basis'].T
                extended+=int(np.count_nonzero(changed))
                selected=np.flatnonzero(changed)[::max(1,int(np.count_nonzero(changed)//256))][:256]
                if len(selected):continued_samples.append(dict(indices=ids[selected],coords=skin_coords[ids[selected]].copy(),
                    distance=distance[selected].copy(),weight=weight[selected].copy(),
                    front=skin_front[ids[selected]].copy(),target_object=target[ids[selected],:3].copy()))
            yield {'progress':.84+.045*end/count,'message':'连续衔接侧脸与原法线'}
        yield {'progress':.887,'message':'连续场已完成，准备转换并写入法线'}
        # A tiny interpolation extremum can create a detached shadow between
        # authored light angles. Simplify only bounded peripheral basins on
        # the actual front surface, preserving every observed-angle label.
        composed_target=measured=measured_coverage=camera=corrected=before=None
        if field_metrics['applied']:
            extrema_metrics=dict(applied=False,reason='REPLACED_BY_GLOBAL_CONSTRAINED_FIELD')
        else:
            composed_target=target.copy();composed_target[:,3]=geometry[:,0]
            measured,measured_coverage,camera,lo,hi=_comparison_surface(
                prepared,reference,composed_target,session.width,session.height,640,full_surface=True,skin_only=True)
            basins=extrema.candidates(measured[::2,::2],measured_coverage[::2,::2],
                camera[::2,::2],angles,threshold)
            corrected,extrema_metrics=extrema.apply_surface(target[:,:3]@alignment['basis'],
                skin_coords,skin_eligible & (skin_front>.45),camera[::2,::2],
                measured_coverage[::2,::2],lo,hi,basins,angles,threshold,protected=freeze,
                raster_shape=measured_coverage.shape,sample_stride=2)
            before=target[:,:3]@alignment['basis'];changed=np.any(corrected!=before,axis=1)
            target[changed,:3]=corrected[changed]@alignment['basis'].T
        for record in prepared['_samples']:record['face']=target[record['indices'],:3]@alignment['basis']
        for record in continued_samples:record['target_object']=target[record['indices'],:3].copy()
        # Apply the same lateral profile taper to the generated baseline
        # normals.  Fading only the SDF map still leaves a detached bright
        # strip when the fitted normal itself is used as the material
        # baseline; the outer shell must return to the geometric normal too.
        target_profile=alignment['correspondence']['target_profile']
        face_width=np.interp(skin_coords[:,1],target_profile['rows'],target_profile['width'])
        lateral=np.abs(skin_coords[:,0])/np.maximum(face_width,.15)
        q=np.clip((lateral-.65)/.25,0.,1.)
        lateral_strength=1.-q*q*(3.-2.*q)
        if continuous_chart is not None:lateral_strength[:]=1.
        taper=skin_eligible & (skin_front>.001)
        blended=mesh_base*(1.-lateral_strength[:,None])+target[:,:3]*lateral_strength[:,None]
        length=np.linalg.norm(blended,axis=1,keepdims=True)
        target[taper,:3]=np.where(length[taper]>1.e-8,blended[taper]/np.maximum(length[taper],1.e-8),mesh_base[taper])
        del skin_coords,mesh_base,skin_front,skin_eligible,fitted_mask,reliable_mask,chart
        del field_normals,field_eligible,phase_lower,phase_upper,source_gray
        del composed_target,measured,measured_coverage,camera,corrected,before
        generated=paint._texture(session.gpu_module,session.width,session.height,'RGBA32F',target.reshape(-1))
        staged=paint._texture(session.gpu_module,session.width,session.height,'RGBA32F')
        staged_base=paint._texture(session.gpu_module,session.width,session.height,'RGBA32F')
        # Protection is already applied in object space above. Skipping these
        # writes would discard old groom/aux contributions when layers stop.
        base._dispatch(op,shadow,generated,staged,1,depth,reference,ignore_freeze=True)
        base._dispatch(op,shadow,generated,staged_base,2,depth,reference,ignore_freeze=True)
        undo.tiles._complete(session)
        yield {'progress':.9,'message':'法线已转换到绘制空间，正在准备验证结果'}
        yield {'progress':.91,'message':'准备保留原图形状的双向 SDF 材质'}
        material_payload=atlas_material.prepare_atlas(images,angles,
            valid_mask=analysis['valid_mask'],gutter=2,
            artifact_cleanup=continuous_chart is None,
            continuous_chart=continuous_chart is not None)
        material_payload['map_right']=material_right.reshape(session.height,session.width,4)
        material_payload['map_left']=material_left.reshape(session.height,session.width,4)
        if continuous_chart is None:
            map_component_metrics=dict(
                right=_retain_face_map_components(material_payload['map_right']),
                left=_retain_face_map_components(material_payload['map_left']))
        else:
            map_component_metrics=dict(policy='CONTINUOUS_GEOMETRY_NO_UV_COMPONENT_CROP')
        material_payload['map_component_metrics']=map_component_metrics
        # Commit calibrates this baseline from actual GPU composition before
        # recording the undo transaction, removing conversion roundoff delta.
        baseline=target.copy()
        baseline[:,3]=material_right[:,3]
        material_staged=atlas_material_gpu.stage(material_payload,
            baseline.reshape(session.height,session.width,4),
            freeze_mask=freeze.reshape(session.height,session.width) if freeze is not None else None,
            freeze_uv_map=HOST.active_uv_map_name(op._obj))
        material_staged['manifest']['mirror']=bool(options.get('mirror',True))
        if continuous_chart is not None:
            mapping=alignment['correspondence']
            chart_manifest={key:np.asarray(mapping[key]).tolist() for key in
                ('source_y','target_y','target_triangle_mask')}
            # Visibility/outward masks identify source observations, not the
            # domain of an already continuous display field. Recessed skin,
            # under-jaw folds and rear-facing triangles of the same shell
            # must not reintroduce a different classifier as bright strips.
            chart_manifest['target_triangle_mask']=np.asarray(
                mapping.get('target_shell_mask',mapping['target_triangle_mask'])).tolist()
            chart_manifest['coverage_policy']='NOSE_CONNECTED_SKIN_SHELL_CONTINUOUS_PROJECTION'
            for key in ('source_profile','target_profile'):
                chart_manifest[key]={k:np.asarray(mapping[key][k]).tolist() for k in ('rows','width','bottom','top')}
            for key in ('source_anchors','target_anchors'):
                chart_manifest[key]={k:np.asarray(v).tolist() for k,v in mapping[key].items()}
            chart_manifest.update(schema=continuous_chart['schema'],
                bounds_xy=[np.asarray(v).tolist() for v in continuous_chart['bounds_xy']],
                origin=alignment['origin'].tolist(),basis=alignment['basis'].tolist(),scale=float(alignment['scale']))
            chart_manifest['chin_registration']=mapping['chin_registration']
            continuous_chart['metrics']['chin_registration']={
                'schema':mapping['chin_registration']['schema'],
                'policy':mapping['chin_registration']['policy'],
                'source':mapping['chin_registration']['source']['metrics'],
                'target':mapping['chin_registration']['target']['metrics']}
            material_staged['manifest']['continuous_chart']=chart_manifest
            material_payload['metrics']['continuous_chart']=continuous_chart['metrics']
        material_source_metrics=dict(material_payload['metrics'],map_component_metrics=map_component_metrics)
        del material_payload,material_right,material_left,baseline
        total=max(1,sum(counts))
        metrics={k:float(sum(float(v.get(k,0))*n for v,n in zip(diagnostic,counts))/total)
                 for k in ('mean_error','conflict_fraction','observed_conflict_fraction','mirrored_conflict_fraction','unconstrained_fraction')}
        metrics['face_pixels']=affected
        metrics['mapped_skin_pixels']=mapped_skin_pixels
        metrics['constant_reference_pixels']=constant_pixels
        metrics['supported_static_donors']=static_donor_count
        metrics['continued_skin_pixels']=extended
        metrics['peripheral_extrema']=extrema_metrics
        metrics['continuous_field']=field_metrics
        metrics['per_angle_error']=(sum(np.asarray(v['per_angle_error'])*n for v,n in zip(diagnostic,counts))/total).tolist()
        metrics['fit_mean_error']=metrics['mean_error']
        metrics['fit_per_angle_error']=list(metrics['per_angle_error'])
        # A failed optional readback must not expose the fitter's hard error
        # under the UI label for material-softened actual normal samples.
        metrics.pop('mean_error');metrics.pop('per_angle_error')
        metrics['native_field_softness']=native_field_softness
        metrics['lighting_softness']=lighting_softness
        if options.get('mirror',True):
            metrics['fit_mirrored_per_angle_error']=(sum(np.asarray(v['mirrored_per_angle_error'])*n for v,n in zip(diagnostic,counts))/total).tolist()
        metrics['seconds']=time.perf_counter()-started
        metadata=dict(schema=9 if continuous_chart is not None else 7,material=material_staged['manifest'],material_source_metrics=material_source_metrics,
            light_policy='FACE_HORIZONTAL_ONLY',normal_vertical_policy='ZERO_UNOBSERVED_VERTICAL',
            preview_angle_deg=float(angles[len(angles)//2]),
            mapping_method=alignment['correspondence']['method'],
            mapping_mode=_mapping_mode(options),
            source_model=analysis.get('source_metadata'),
            angle_interpretation='USER_ASSIGNED_HORIZONTAL_DEGREES',
            constant_reference_policy='MATERIAL_PRESERVES_ARTWORK_NORMAL_IS_GEOMETRIC_APPROXIMATION',
            reconstruction_prior='MODEL_MESH_NORMALS_CURRENT_ONLY_OUTSIDE_OR_PROTECTED',
            reference_landmarks=alignment['correspondence']['image_anchors'],
            manual_reference=bool(options.get('manual_reference',False)) and _mapping_mode(options)=='IMAGE_ONLY',
            frames=[dict(path=p,angle_deg=float(a)) for p,a in zip(prepared['paths'],angles)],
            mirror=bool(options.get('mirror',True)),offset=list(options.get('offset',(0,0))),scale=list(options.get('scale',(1,1))),
            landmark_offsets=[list(v) for v in options.get('landmark_offsets',[(0,0)]*4)],
            alignment=dict(basis=alignment['basis'].tolist(),origin=alignment['origin'].tolist(),
                scale=alignment['scale'],lo=alignment['lo'].tolist(),hi=alignment['hi'].tolist(),
                reference_bounds=list(analysis['bounds'])),
            threshold=threshold,diagnostics=dict(
                comparison_model='CANONICAL_NORMAL_SAMPLES_WITH_NATIVE_DIRECT_LIGHTING_SOFTNESS',
                native_reference_width=native_reference_width,native_field_softness=native_field_softness,
                lighting_softness=lighting_softness,hard_classification_reported_separately=True,
                limitations=['Canonical normal samples do not reproduce native viewport occlusion, antialiasing or the no-compatible-tap field fallback.']),
            metrics=metrics,method='SDF_SHAPE_MATERIAL_WITH_EDITABLE_HORIZONTAL_NORMAL')
        samples=prepared['_samples'];indices=np.concatenate([s['indices'] for s in samples])
        image_uv=np.concatenate([s['image_uv'] for s in samples]);sample_face=np.concatenate([s['face'] for s in samples])
        comparison=solver.compare_reference(images,angles,image_uv,sample_face,threshold=threshold,softness=lighting_softness)
        hard_comparison=solver.compare_reference(images,angles,image_uv,sample_face,threshold=threshold,softness=0.)
        # Validation can read these arrays without depending on the fitting
        # objective: indices address the actual canonical composed texture.
        evidence=dict(indices=indices,image_uv=image_uv,target_object=target[indices,:3].copy(),
            target_face=sample_face,mask=target[indices,3].copy(),basis=alignment['basis'].copy(),
            angles_deg=angles.copy(),reference=comparison['reference'],expected=comparison['actual'],expected_hard=hard_comparison['actual'],
            width=session.width,height=session.height,threshold=threshold,softness=lighting_softness,
            native_field_softness=native_field_softness,native_reference_width=native_reference_width)
        if continued_samples:
            for key in continued_samples[0]:evidence['continued_'+key]=np.concatenate([s[key] for s in continued_samples])
        if options.get('mirror',True):evidence['mirror_uv']=np.concatenate([s['mirror_uv'] for s in samples])
        yield {'progress':.96,'message':'准备提交，原叠加层将保存，可使用 Ctrl Z 恢复'}
        warnings=list(analysis.get('warnings',[]))
        warnings.extend(field_metrics.get('warnings',[]))
        if metrics['observed_conflict_fraction']>0:warnings.append('单独导出的法线不能表达全部 SDF 形状；下方差异只衡量法线近似，实际阴影请在 SDF 形状预览中查看。')
        if constant_pixels:
            warnings.append('固定亮暗区域由 SDF 材质保留；其法线使用连续几何近似，冻结区保留当前法线。')
        if metrics['mirrored_conflict_fraction']>0:warnings.append('对称推测与原图不一致时，优先保留原图阴影')
        status='SDF 形状材质与可编辑法线已生成 · %d 个法线像素 · 水平转光 · Ctrl Z 撤销'%affected
        result=dict(image=None,status=status,warning='；'.join(warnings),metrics=metrics)
        _commit(context,op,staged,staged_base,metadata,material_staged)
        # Everything below is optional diagnostics. A readback, thumbnail or
        # UI failure cannot relabel the committed transaction as cancelled.
        try:
            op._shadow_atlas_evidence=evidence
            result['image']=_comparison_image(prepared,evidence,op._live_shadow_sessions['full'],reference)
            metrics['actual_sample_mean_error']=float(np.mean(evidence['difference']))
            metrics['actual_sample_per_angle_error']=np.mean(evidence['difference'],axis=0).tolist()
            metrics['actual_hard_sample_mean_error']=float(np.mean(evidence['hard_difference']))
            metrics['actual_hard_sample_per_angle_error']=np.mean(evidence['hard_difference'],axis=0).tolist()
            metrics['hard_classification_mismatch_fraction']=float(np.mean(evidence['hard_classification_mismatch']))
            metrics['hard_classification_per_angle_mismatch']=np.mean(evidence['hard_classification_mismatch'],axis=0).tolist()
            metrics['actual_sample_count']=int(len(evidence['indices']))
            metrics['mean_error']=metrics['actual_sample_mean_error']
            metrics['per_angle_error']=metrics['actual_sample_per_angle_error']
            if 'mirrored_difference' in evidence:
                selected=evidence['mirrored_valid'];metrics['actual_mirrored_sample_count']=int(np.count_nonzero(selected))
                metrics['actual_mirrored_per_angle_error']=(np.sum(evidence['mirrored_difference'][selected],axis=0)/max(1,metrics['actual_mirrored_sample_count'])).tolist()
            result['status']=status+'；缩略图仅展示导出法线近似：参考／法线阴影／差异；SDF 效果请在模型上查看。'
            metrics['seconds']=time.perf_counter()-started
            context.scene['nose_normal_shadow_atlas_status']=status
            op._obj[SOURCE_KEY]=json.dumps(metadata,ensure_ascii=False)
        except Exception as exc:
            result['warning']+='；法线已提交，对比诊断不可用：'+str(exc)
        yield {'progress':1.,'message':status,'result':result}
    finally:
        atlas_material_gpu.cleanup(material_staged)
        # Closing an iterator on Escape or add-on reload is cleanup only.
        # Resource retirement must not turn an accepted final result into an
        # operator error, or hide the original precommit exception.
        for resource in (reference,temporary_shadow):
            if resource is not None:
                try:resource.close()
                except Exception:pass
        if temporary_image is not None:
            try:
                if temporary_image.name in bpy.data.images:bpy.data.images.remove(temporary_image)
            except (ReferenceError,RuntimeError):pass



def install(host):
    global HOST
    HOST=host
    cls=host.NOSE_NORMAL_OT_detail_paint_session
    old=cls.modal
    def modal(self,context,event):
        if getattr(self,'_shadow_atlas_busy',False):return {'PASS_THROUGH'}
        return old(self,context,event)
    cls.modal=modal
