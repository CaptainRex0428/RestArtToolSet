"""Direct curve edits: resident-reference refresh and chronological undo.

Only the 128px structural reference changes. Source normals, mesh adjacency,
paint canvases, grooming and the immutable authored baseline remain resident.
"""
import time
import json
import numpy as np
import bpy
from mathutils import Matrix, Vector
from . import nose_toon_normal_baker_gpu_sdf as sdf
from . import nose_toon_normal_baker_live_compose as compose
from . import nose_toon_normal_baker_native_queries as queries

HOST = None
INTERVAL = 1.0 / 30.0
_SETTINGS = ('custom_region_json', 'use_custom_region', 'center_u', 'center_v', 'scale_u', 'scale_v')


def install(host):
    global HOST
    HOST = host
    previous = host.refresh_sdf_preview_for_scene
    def scene_refresh(scene, rebuild_patch=False, interactive=False):
        op=host._single_view._paint_operator(scene)
        if op is not None and getattr(op,'_curve_refresh_interaction',False) and scene is bpy.context.scene:
            refresh(bpy.context,op)
            return True
        return previous(scene,rebuild_patch=rebuild_patch,interactive=interactive)
    host.refresh_sdf_preview_for_scene=scene_refresh


def _objects(scene):
    return tuple(o for o in (HOST.custom_region_outline_object(scene), HOST.cheek_profile_object(scene)) if o is not None)


def _mapping_snapshot(op):
    cache=HOST._sdf_preview_cache.get(op._scene.name)
    target=op._scene.nose_toon_normal_settings.target_mesh
    if cache is None or target is None:return None
    anatomy=cache.get('anatomy_cache',{})
    keys=('profile_uvs','profile_surfaces','profile_normals')
    if not all(anatomy.get(k) is not None for k in keys):return None
    return dict(target=int(target.as_pointer()),mesh=int(target.data.as_pointer()),
        size=(int(cache['width']),int(cache['height'])),
        anchors=tuple((tuple(uv),tuple(point),tuple(normal)) for uv,point,normal in anatomy.get('anchors',())),
        lateral=anatomy.get('profile_lateral_signature'),
        **{key:tuple(tuple(float(v) for v in row) for row in anatomy[key]) for key in keys})


def _restore_mapping(context,op,cache):
    saved=getattr(op,'_curve_restore_mapping',None)
    if not saved:return
    target=context.scene.nose_toon_normal_settings.target_mesh
    if (target is None or int(target.as_pointer())!=saved['target']
            or int(target.data.as_pointer())!=saved['mesh']
            or (int(cache['width']),int(cache['height']))!=tuple(saved['size'])):
        raise RuntimeError('曲线撤销的模型或结构尺寸已改变，无法恢复原表面映射。')
    anatomy=cache['anatomy_cache']
    anatomy['anchors']=tuple((tuple(uv),Vector(point),Vector(normal)) for uv,point,normal in saved['anchors'])
    anatomy['profile_uvs']=saved['profile_uvs']
    anatomy['profile_surfaces']=tuple(Vector(p) for p in saved['profile_surfaces'])
    anatomy['profile_normals']=tuple(Vector(n) for n in saved['profile_normals'])
    anatomy['profile_lateral_signature']=saved['lateral']
    # Region/ridge caches describe the just-undone pose. Rebuild them using
    # the exact saved footprint instead of projecting a raised curve again.
    anatomy['profile_uv_signature']=None


def capture(op):
    settings = op._scene.nose_toon_normal_settings
    objects = []
    for obj in _objects(op._scene):
        splines = []
        for spline in obj.data.splines:
            if spline.type == 'BEZIER':
                points = tuple((tuple(p.co), tuple(p.handle_left), tuple(p.handle_right),
                                p.handle_left_type, p.handle_right_type) for p in spline.bezier_points)
            else:
                points = tuple(tuple(p.co) for p in spline.points)
            splines.append(dict(type=spline.type,cyclic=bool(spline.use_cyclic_u),points=points))
        objects.append(dict(name=obj.name, matrix=tuple(tuple(row) for row in obj.matrix_basis),
                            splines=tuple(splines), anchors=obj.get(HOST.CHEEK_PROFILE_DEPTH_ANCHORS_KEY)))
    data = dict(objects=objects, settings={k:getattr(settings,k) for k in _SETTINGS},
                bilateral=settings.target_mesh.get(HOST._face_bilateral.KEY) if settings.target_mesh else None,
                region_signature=op._scene.get('nose_normal_region_curve_signature', ''),
                anatomy_mapping=_mapping_snapshot(op))
    return {'kind':'curve', 'data':data, 'bytes':len(repr(data).encode('utf8'))}


def _shape(scene):
    return tuple((obj.name, tuple(tuple(row) for row in obj.matrix_basis),
                  tuple((s.type,bool(s.use_cyclic_u),
                         tuple((tuple(p.co),tuple(p.handle_left),tuple(p.handle_right)) for p in s.bezier_points)
                         if s.type=='BEZIER' else tuple(tuple(p.co) for p in s.points))
                        for s in obj.data.splines)) for obj in _objects(scene))


def begin(context, op, group):
    HOST._undo._commit(op)
    HOST._undo._reset_stroke(op)
    HOST._undo._begin(op, 'curve')
    op._curve_refresh_owner = (context.scene,context.window,context.view_layer)
    op._curve_refresh_group = str(group)
    op._curve_refresh_interaction = True
    op._curve_refresh_signature = _shape(context.scene)
    op._curve_refresh_last_time = 0.0
    op._curve_refresh_pending = False


def _region_masks(settings,width,height):
    """Reject outside pixels in bulk; preserve the existing inside mask math."""
    from dataclasses import replace
    h=HOST;core=h.sdf_core_settings_from_ui(settings,width,height)
    pair=h._face_bilateral.regions(settings)
    if pair is None and not (core.use_custom_region and core.custom_region):
        return h._sdf_region_masks(settings,width,height)
    index=np.arange(width*height);u=(index%width+.5)/width;v=(index//width+.5)/height
    def mask(region,uu):
        region=tuple(region);inside=np.zeros(width*height,dtype=bool)
        for (ax,ay),(bx,by) in zip(region,region[1:]+region[:1]):
            if abs(by-ay)>1.e-10:
                inside^=((ay>v)!=(by>v)) & (uu<((bx-ax)*(v-ay)/(by-ay)+ax))
        current=replace(core,custom_region=region,use_custom_region=True)
        result=np.zeros(width*height,dtype=bool)
        for i in np.flatnonzero(inside):
            result[i]=h.primary_mask_value(float(uu[i]),float(v[i]),current)>.01
        return tuple(result.tolist())
    if pair is not None:return mask(pair[0],u),mask(pair[1],u)
    return (mask(core.custom_region,u),mask(core.custom_region,core.mirror_u_center*2.-u)
            if core.mirror_u else (False,)*(width*height))


def _region_inputs(context, cache, layout_signature=None):
    h=HOST;settings=context.scene.nose_toon_normal_settings
    width,height=int(cache['width']),int(cache['height'])
    anatomy=cache['anatomy_cache'];surface=anatomy['surface']
    primary,mirrored=_region_masks(settings,width,height)
    roi,holes,warning=h._face_anatomy_roi(settings,settings.target_mesh,primary,mirrored,surface,width,height)
    anatomy.update(primary_region_mask=tuple(primary),mirrored_region_mask=tuple(mirrored),
                   region_mask=tuple(a or b for a,b in zip(primary,mirrored)),
                   roi_mask=roi,hole_mask=holes,warning=warning)
    anatomy['structural_path_arrays']['roi']=np.asarray(roi,dtype=bool)
    profile=h.cheek_profile_object(context.scene)
    # Moving the yellow region changes the mask, but must not teleport the
    # artist's purple profile to a newly selected UV crossing. Re-anchor the
    # existing control points at their current surface locations and preserve
    # their signed depths; the profile remains visually continuous.
    # Whole-group translation supplies a new, validated surface footprint and
    # the matching region signature. Keep those anchors (also on undo/redo)
    # rather than projecting raised controls and changing their signed depth.
    anchors = h._decoded_cheek_profile_depth_anchors(profile,settings) if profile is not None else None
    if anchors is None and h._face_bilateral.payload(settings.target_mesh):
        anchors=h.ensure_cheek_profile_depth_anchors(profile,settings)
    if anchors is None and profile is not None and profile.data.splines and profile.data.splines[0].type == 'BEZIER':
        spline = profile.data.splines[0]
        matrix = profile.matrix_local.copy()
        previous_anchors = tuple(anatomy.get('anchors') or ())
        values = []
        anchors = []
        for index, point in enumerate(spline.bezier_points):
            local = matrix @ point.co
            preferred = previous_anchors[index][0] if index < len(previous_anchors) else None
            uv = h.mesh_uv_at_local_point(profile.parent.data, local, preferred_uv=preferred)
            surface_point, normal = h.mesh_local_surface_at_uv(profile.parent.data, uv)
            anchors.append((uv, surface_point, normal))
            values.append([float(uv[0]), float(uv[1]), float(surface_point.x),
                           float(surface_point.y), float(surface_point.z),
                           float(normal.x), float(normal.y), float(normal.z)])
        region_points = HOST.custom_region_points(settings) or ()
        profile[h.CHEEK_PROFILE_DEPTH_ANCHORS_KEY] = json.dumps({
            'region': [[round(float(u), 6), round(float(v), 6)] for u, v in region_points],
            'anchors': values,
        }, separators=(',', ':'))
    if anchors is None:
        anchors=h.ensure_cheek_profile_depth_anchors(profile,settings)
    if tuple(anatomy.get('anchors') or ()) != tuple(anchors):
        # Moving controls together with their anchors keeps the lateral-offset
        # signature unchanged. The old sampled UV/surface mapping is still
        # invalid: otherwise the displayed curve moves but its ridge stays put.
        anatomy['profile_lateral_signature']=None
        anatomy['profile_uvs']=()
        anatomy['profile_surfaces']=()
        anatomy['profile_normals']=()
    anatomy['anchors']=tuple(anchors)
    # The new boundary changes the ridge solve even if lateral UV samples did
    # not move. Force the existing helper to regenerate only those small maps.
    anatomy['profile_uv_signature']=None
    positions=np.asarray(surface['positions'],dtype=np.float32)
    active=np.asarray(primary,dtype=bool)&np.asarray(surface['covered'],dtype=bool)
    anatomy['curve_span_object']=(max(1.e-6,float(np.max(np.ptp(positions[active],axis=0)))) if np.any(active) else 1.)
    cache['anatomy_layout_signature']=(layout_signature if layout_signature is not None
        else h.anatomy_layout_signature(settings,settings.target_mesh))


def _patch_inputs(patch, prepared, width, height, center, gpu):
    if patch is None:return
    masks,patch.primary_side=HOST._live_shadow._selection_masks(prepared,width,height,center)
    patch.selection_texture=compose._texture(gpu,width,height,masks)
    ridge=np.zeros((width*height,4),dtype=np.float32)
    ridge[:,0]=prepared['primary_ridge_influence'];ridge[:,1]=prepared['mirrored_ridge_influence']
    patch.ridge_texture=compose._texture(gpu,width,height,ridge)


def _update_resident(context, op, cache, region_changed):
    h=HOST;scene=context.scene;settings=scene.nose_toon_normal_settings;obj=settings.target_mesh
    core=getattr(op,'_consistent_structure',None)
    if core is None or core.closed or core.cache is not cache:
        raise RuntimeError('曲线编辑需要已准备好的统一绘制预览')
    width,height=core.width,core.height;gpu=core.gpu_module
    prepared=cache['prepared'];curve=cache['curve_convex_data']['tangent_normals']
    curve_texture=compose._texture(gpu,width,height,compose._normal_rgba(curve,width,height))
    core.curve_tangent_texture=curve_texture
    graph=core.graph_session
    if graph is not None:graph.curve_tangent_texture=curve_texture
    if region_changed:
        zeros=np.zeros(width*height,dtype=np.float32)
        mask=compose._texture(gpu,width,height,sdf._static_mask_texture_values(
            prepared['primary_region_mask'],prepared['mirrored_region_mask'],zeros,zeros,width,height))
        core.static_mask_texture=mask
        if graph is not None:
            graph.region_texture=mask
            # Geometry/adjacency textures stay resident. Only ROI/cost scalars
            # and region-dependent reach are updated from the cached graph.
            data=h._live_shadow.curve_graph_data(h,settings,cache,cache['last_result'],h.shadow_preview_light(settings,obj))
            if data is None:raise RuntimeError('曲线结构参考数据不可用')
            graph.graph_static_texture=compose._texture(gpu,width,height,data['graph_static'])
            for name in ('distance_iterations','attach_radius','attach_strength','corridor_slack','softness_reach'):
                setattr(graph,name,data[name])
    center=float(settings.mirror_u_center)*width
    _patch_inputs(core.component_session,prepared,width,height,center,gpu)
    if graph is not None:_patch_inputs(graph.patch_session,prepared,width,height,center,gpu)
    key=h._live_shadow._static_key(h,cache,obj,settings)
    core.static_key=key;core.last_key=None
    op._consistent_structure_key=key
    shadow=getattr(op,'_live_shadow_session',None)
    if shadow is not None:
        shadow.static_key=(key,shadow.width);shadow.last_key=None
    compositor=getattr(op,'_live_compose_session',None)
    if compositor is not None:
        compositor.curve_texture=curve_texture
        source=h._legacy_source_tangent[(obj.as_pointer(),width,height)]
        op._live_compose_static=(id(cache['curve_convex_data']),id(source),obj.as_pointer(),width,height)
        op._live_compose_revision=None
    op._gpu_session._shadow_sculpt_state=None
    op._active_height_mask_cache=None
    if not h._single_view._live_update(context,op):
        raise RuntimeError(scene.get('nose_normal_live_compose_status','法线合成刷新失败'))
    if not h._live_shadow.update(h,context,op,interactive=False):
        raise RuntimeError('曲线阴影刷新失败')


@queries.batched_reads
def refresh(context, op, force=False):
    if getattr(op,'_curve_refresh_busy',False):return False
    signature=_shape(context.scene)
    if signature==getattr(op,'_curve_refresh_signature',None):
        op._curve_refresh_pending=False
        return False
    op._curve_refresh_pending=True
    now=time.monotonic()
    if not force and now-float(getattr(op,'_curve_refresh_last_time',0.))<INTERVAL:return False
    h=HOST;scene=context.scene;settings=scene.nose_toon_normal_settings
    cache=h._sdf_preview_cache.get(scene.name)
    if cache is None or 'graph' not in cache.get('anatomy_cache', {}):
        raise RuntimeError('区域曲线编辑仅适用于已建立 GFN 区域的模型')
    if max(int(cache['width']),int(cache['height']))>128:
        raise RuntimeError('曲线实时编辑需要常驻 128 像素结构参考')
    op._curve_refresh_busy=True
    try:
        old_region=str(settings.custom_region_json)
        h.sync_custom_region_from_curve(scene,context=context)
        region_changed=old_region!=str(settings.custom_region_json)
        region_changed |= h._face_bilateral.update_from_primary(h,context,settings,settings.target_mesh)
        # Undo restores settings before refresh, so also compare cache layout.
        layout_signature=h.anatomy_layout_signature(settings,settings.target_mesh)
        region_changed |= cache.get('anatomy_layout_signature')!=layout_signature
        if region_changed:
            _region_inputs(context,cache,layout_signature)
            if (getattr(op,'_curve_refresh_group',None)=='TRANSLATE'
                    and not h._face_bilateral.payload(settings.target_mesh)):
                # Translation publishes exact UVs/signature, so the regular
                # curve-to-UV sync skips its native mirrored-outline update.
                h.update_custom_region_mirror_outline_for_scene(scene,context=context)
        _restore_mapping(context,op,cache)
        data=h.build_convex_profile_normal_data(context,settings,settings.target_mesh,
            cache['source_pixels'],int(cache['width']),int(cache['height']),
            surface_data=cache['surface_data'],anatomy_cache=cache['anatomy_cache'],encode_pixels=False)
        data['pixels']=cache['patched_pixels']
        cache['curve_convex_data']=data;cache['convex_data']=data
        cache['prepared']=h.refresh_prepared_sdf_mask_data(cache['prepared'],data,cache['width'],cache['height'])
        cache['profile_signature']=h.sdf_profile_signature(scene,settings)
        cache['detail_signature']=h.normal_detail_signature(scene)
        _update_resident(context,op,cache,region_changed)
        h.update_cheek_profile_references(context,settings,samples=data.get('source_profile_samples'))
        h.remember_applied_preview_patch(scene,settings)
        scene['nose_normal_sdf_preview_dirty']=False
        scene['nose_normal_sdf_preview_rebuild_patch']=False
        scene['nose_normal_sdf_anatomy_dirty']=False
        op._curve_refresh_signature=_shape(scene)
        op._curve_refresh_pending=False
        op._curve_refresh_last_time=time.monotonic()
        scene['nose_normal_curve_refresh_ms']=(op._curve_refresh_last_time-now)*1000.
        scene['nose_normal_curve_refresh_count']=int(scene.get('nose_normal_curve_refresh_count',0))+1
        journal=h._undo._journal(op)
        if (journal.get('pending') or {}).get('kind')=='curve':journal['changed']=True
        h.tag_normal_detail_workspace_redraw(context.window)
        return True
    finally:
        op._curve_refresh_busy=False


def restore(context, op, snapshot):
    h=HOST;scene=context.scene;settings=scene.nose_toon_normal_settings
    data=snapshot['data']
    target=settings.target_mesh
    if target is not None and 'bilateral' in data:
        key=h._face_bilateral.KEY
        if data['bilateral'] is None:
            if key in target:del target[key]
        else:target[key]=data['bilateral']
    h._custom_region_settings_sync_depth+=1
    try:
        for name,value in data['settings'].items():setattr(settings,name,value)
    finally:h._custom_region_settings_sync_depth-=1
    for saved in data['objects']:
        obj=bpy.data.objects.get(saved['name'])
        if obj is None or len(obj.data.splines)!=len(saved['splines']):
            raise RuntimeError('曲线结构已改变，无法恢复这一步')
        obj.matrix_basis=Matrix(saved['matrix'])
        for spline,stored in zip(obj.data.splines,saved['splines']):
            points=stored['points']
            target=spline.bezier_points if spline.type=='BEZIER' else spline.points
            if spline.type!=stored['type'] or len(target)!=len(points):raise RuntimeError('曲线控制点结构已改变')
            spline.use_cyclic_u=stored['cyclic']
            if spline.type=='BEZIER':
                for point,(co,left,right,left_type,right_type) in zip(target,points):
                    point.handle_left_type=left_type;point.handle_right_type=right_type
                    point.co=co;point.handle_left=left;point.handle_right=right
            else:
                for point,co in zip(target,points):point.co=co
        key=h.CHEEK_PROFILE_DEPTH_ANCHORS_KEY
        if saved['anchors'] is None:
            if key in obj:del obj[key]
        else:obj[key]=saved['anchors']
        obj.data.update_tag()
    scene['nose_normal_region_curve_signature']=data['region_signature']
    h.update_custom_region_mirror_outline_for_scene(scene,context=context)
    op._curve_refresh_signature=None
    op._curve_restore_mapping=data.get('anatomy_mapping')
    try:
        refresh(context,op,force=True)
    finally:
        op._curve_restore_mapping=None


def commit(context, op, *, refresh_needed=True):
    # Translation preview is overlay-only.  If the confirming click lands at
    # the original/invalid position there is no changed curve to publish; do
    # not force a full resident SDF/GPU rebuild for that no-op.
    if refresh_needed:
        refresh(context,op,force=True)
    journal=HOST._undo._journal(op)
    pending=journal.get('pending')
    if pending is not None and pending.get('kind')=='curve':
        journal['changed']=pending['data']!=capture(op)['data']
    HOST._undo._commit(op)
    op._curve_refresh_pending=False
    op._curve_refresh_interaction=False
    op._curve_refresh_owner=None


def cancel(context, op):
    owner=getattr(op,'_curve_refresh_owner',None)
    if owner is not None:
        scene,window,view_layer=owner
        # Focus/scene changes must restore the scene that began the gesture,
        # never copy its saved settings into the newly active scene.
        if bpy.data.scenes.get(scene.name) != scene:
            raise RuntimeError('原曲线场景已关闭，无法恢复本次移动。')
        if (context.scene != scene or context.window != window
                or context.view_layer != view_layer):
            with bpy.context.temp_override(window=window,scene=scene,view_layer=view_layer):
                return _cancel_in_context(bpy.context,op)
    return _cancel_in_context(context,op)


def _cancel_in_context(context, op):
    journal=HOST._undo._journal(op);pending=journal.get('pending')
    if pending is not None and pending.get('kind')=='curve':
        # Overlay-only translation never touched scene/UV/normal data. There
        # is nothing to reconstruct when cancelling before a valid commit.
        if not (getattr(op,'_curve_refresh_group',None)=='TRANSLATE'
                and _shape(context.scene)==getattr(op,'_curve_refresh_signature',None)
                and not journal.get('changed',False)):
            restore(context,op,pending)
        journal['pending']=None;journal['changed']=False
        HOST._undo._status(op,journal)
    op._curve_refresh_pending=False
    op._curve_refresh_interaction=False
    op._curve_refresh_owner=None
