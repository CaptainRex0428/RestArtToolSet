"""Persistent vertex direction/weight, independent from normal paint canvases."""
import hashlib
import math
import time
import bpy
import numpy as np
from bpy.props import BoolProperty, FloatProperty
from bpy_extras import view3d_utils
from mathutils import Vector
from bpy.app.handlers import persistent

DIRECTION = "NoseToon_GroomDirection"
WEIGHT = "NoseToon_GroomWeight"
INDEX = "NoseToon_GroomVertexIndex"
HOST = None
_HANDLE = None
_CURSOR_HANDLE = None
_CURSOR_BATCH = None
_ACTIVE = None
_FIELD_CACHE = {}
# Persistent raster state for live grooming.  A stamp normally changes only a
# small set of source vertices; keep the previous UV field and refresh only
# pixels whose triangle owns one of those vertices.
_FIELD_STATE = {}
_FIELD_PENDING = {}
_VALUE_CACHE = {}
_GUIDE_CACHE = {}
_GUIDE_SHADER = None
_INDEX_CACHE = {}
_UV_MAP_CACHE = {}
_GUIDE_SAMPLE_CACHE = {}
# Geometry is immutable for the duration of a grooming modal session. Keep the
# evaluated vertex arrays across mouse events; directions/weights remain read
# per stamp because those are the values being edited.
_STROKE_GEOMETRY_CACHE = {}
# Signature cache: revision/property reads are cheap; full attribute hashing is
# performed only once for legacy files that predate NoseToon_GroomRevision.
_SIGNATURE_CACHE = {}
_SIGNATURE_EPOCH = {}


def _attrs(obj):
    if obj is None or getattr(obj, "type", None) != "MESH":
        return None, None
    return obj.data.attributes.get(DIRECTION), obj.data.attributes.get(WEIGHT)


def ensure_attributes(obj):
    if obj.data.users > 1:
        # Independent targets must not share the editable vertex field.
        obj.data = obj.data.copy()
    for name, kind in ((DIRECTION,"FLOAT_VECTOR"),(WEIGHT,"FLOAT"),(INDEX,"FLOAT")):
        attr = obj.data.attributes.get(name)
        if attr is None:
            obj.data.attributes.new(name,kind,"POINT")
        elif attr.data_type != kind or attr.domain != "POINT":
            raise ValueError("Invalid grooming attribute: " + name)
    index = obj.data.attributes[INDEX]
    # Vertex IDs do not change per stamp. Check once per mesh/topology instead
    # of dirtying the evaluated mesh with identical values on every mouse move.
    key=(obj.data.as_pointer(),len(obj.data.vertices),index.as_pointer())
    if key not in _INDEX_CACHE:
        expected=np.arange(len(obj.data.vertices),dtype=np.float32)
        actual=np.empty_like(expected)
        index.data.foreach_get("value",actual)
        if not np.array_equal(actual,expected):index.data.foreach_set("value",expected)
        _INDEX_CACHE.clear();_INDEX_CACHE[key]=True
    # Mesh attribute creation can invalidate previous RNA attribute references.
    return obj.data.attributes[DIRECTION], obj.data.attributes[WEIGHT]


def _values(obj):
    d,w = _attrs(obj)
    count = len(obj.data.vertices) if obj is not None else 0
    if d is None or w is None:
        return np.zeros((count,3),dtype=np.float32), np.zeros(count,dtype=np.float32)
    directions = np.empty((count,3),dtype=np.float32)
    weights = np.empty(count,dtype=np.float32)
    d.data.foreach_get("vector",directions.ravel())
    w.data.foreach_get("value",weights)
    return directions,weights


def _set_values(obj, directions, weights):
    d,w = ensure_attributes(obj)
    directions=np.asarray(directions,dtype=np.float32)
    weights=np.asarray(weights,dtype=np.float32)
    key=(int(obj.as_pointer()),int(obj.data.as_pointer()))
    previous=_VALUE_CACHE.get(key)
    if previous is None or previous[0].shape != directions.shape:
        dirty=np.arange(len(weights),dtype=np.int32)
    else:
        dirty=np.flatnonzero(np.any(previous[0] != directions,axis=1) | (previous[1] != weights)).astype(np.int32)
    _VALUE_CACHE[key]=(directions.copy(),weights.copy())
    if len(dirty):
        old=_FIELD_PENDING.get(key)
        if old is None:_FIELD_PENDING[key]=dirty
        elif len(old):_FIELD_PENDING[key]=np.unique(np.concatenate((old,dirty)))
    d.data.foreach_set("vector",directions.ravel())
    w.data.foreach_set("value",weights)
    obj.data.update()
    _invalidate_signature(obj)
    _FIELD_CACHE.clear()
    _GUIDE_CACHE.clear()


def _clear_field_caches():
    _FIELD_CACHE.clear();_FIELD_STATE.clear();_FIELD_PENDING.clear();_VALUE_CACHE.clear()


def _mark_field_dirty(obj, *, full=False):
    if obj is None:return
    key=(int(obj.as_pointer()),int(obj.data.as_pointer()))
    if full:
        _FIELD_PENDING[key]=None
    elif key not in _FIELD_PENDING:
        # An external update did not provide changed vertex IDs.
        _FIELD_PENDING[key]=None


def has_groom(obj, settings=None):
    if settings is not None and float(settings.groom_influence) <= 0.:
        return False
    d,w = _attrs(obj)
    return w is not None and d is not None and any(item.value > 1.e-7 for item in w.data)


def _signature_key(obj):
    if obj is None:
        return None
    data = getattr(obj, "data", None)
    return (int(obj.as_pointer()), int(data.as_pointer()) if data is not None else 0)


def _invalidate_signature(obj=None):
    if obj is None:
        # Keep per-object generations monotonic so an external mesh update
        # cannot reuse the same revision-only signature and stale field cache.
        for key in tuple(_SIGNATURE_EPOCH):
            _SIGNATURE_EPOCH[key] = int(_SIGNATURE_EPOCH[key]) + 1
        _SIGNATURE_CACHE.clear()
        return
    pointer = int(obj.as_pointer())
    _SIGNATURE_EPOCH[pointer] = int(_SIGNATURE_EPOCH.get(pointer, 0)) + 1
    for key in tuple(_SIGNATURE_CACHE):
        if key[0] == pointer:
            _SIGNATURE_CACHE.pop(key, None)


def _cache_revision_signature(obj, key, revision):
    epoch = int(_SIGNATURE_EPOCH.get(key[0], 0))
    value = ("revision", int(revision), epoch)
    _SIGNATURE_CACHE[key] = ("revision", int(revision), epoch, value)
    return value


def signature(obj):
    if obj is None:
        return "none"
    key = _signature_key(obj)
    revision = obj.get("NoseToon_GroomRevision")
    cached = _SIGNATURE_CACHE.get(key)
    # Custom-property revisions are the normal fast path. Reading one RNA
    # property avoids fetching/hash-reading every POINT attribute per refresh.
    if revision is not None:
        revision = int(revision)
        if cached is not None and cached[0] == "revision" and cached[1] == revision:
            return cached[3]
        return _cache_revision_signature(obj, key, revision)
    # Legacy files have no revision property. Hash once, then rely on
    # _set_values(), undo/load and depsgraph invalidation to drop this entry.
    if cached is not None and cached[0] == "hash":
        return cached[1]
    d, w = _values(obj)
    value = hashlib.blake2b(d.tobytes() + w.tobytes(), digest_size=12).hexdigest()
    _SIGNATURE_CACHE[key] = ("hash", value)
    return value


def _uv_mapping(mesh,uv,width,height):
    """Cache triangle ownership/barycentrics; grooming only interpolates values.

    UVs and evaluated triangle vertex/loop IDs define the mapping. Coordinate
    changes do not, while topology, UV editing and modifier UV changes do.
    """
    mesh.calc_loop_triangles()
    count=len(mesh.loop_triangles)
    vertex_ids=np.empty((count,3),dtype=np.int32)
    loop_ids=np.empty((count,3),dtype=np.int32)
    uv_coordinates=np.empty((len(uv.data),2),dtype=np.float32)
    mesh.loop_triangles.foreach_get("vertices",vertex_ids.ravel())
    mesh.loop_triangles.foreach_get("loops",loop_ids.ravel())
    uv.data.foreach_get("uv",uv_coordinates.ravel())
    # Blender UV storage is float32. Read its native buffer without RNA
    # element conversion, then keep the exact previous float64 raster math.
    uv_coordinates=uv_coordinates.astype(np.float64)
    digest=hashlib.blake2b(digest_size=16)
    for values in (vertex_ids,loop_ids,uv_coordinates):digest.update(values.tobytes())
    key=(int(width),int(height),len(mesh.vertices),digest.digest())
    cached=_UV_MAP_CACHE.get(key)
    if cached is not None:return cached
    owners=np.full((height,width,3),-1,dtype=np.int32)
    barycentrics=np.zeros((height,width,3),dtype=np.float64)
    for ids,loops in zip(vertex_ids,loop_ids):
        us=uv_coordinates[loops];a,b,c=us
        den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1])
        if abs(den)<1.e-12:continue
        x0=max(0,int(math.floor(us[:,0].min()*width)));x1=min(width-1,int(math.ceil(us[:,0].max()*width)))
        y0=max(0,int(math.floor(us[:,1].min()*height)));y1=min(height-1,int(math.ceil(us[:,1].max()*height)))
        if x1<x0 or y1<y0:continue
        y,x=np.mgrid[y0:y1+1,x0:x1+1];u=(x+.5)/width;v=(y+.5)/height
        ba=((b[1]-c[1])*(u-c[0])+(c[0]-b[0])*(v-c[1]))/den
        bb=((c[1]-a[1])*(u-c[0])+(a[0]-c[0])*(v-c[1]))/den
        bary=np.stack((ba,bb,1.-ba-bb),axis=-1)
        covered=np.min(bary,axis=-1)>=-1.e-5
        # Preserve raster order: the last covered triangle owns overlapping UV.
        owners[y0:y1+1,x0:x1+1][covered]=ids
        barycentrics[y0:y1+1,x0:x1+1][covered]=bary[covered]
    owners=owners.reshape(-1,3);barycentrics=barycentrics.reshape(-1,3)
    pixels=np.flatnonzero(owners[:,0]>=0)
    cached=(pixels,owners[pixels],barycentrics[pixels])
    if len(_UV_MAP_CACHE)>=2:_UV_MAP_CACHE.clear()
    _UV_MAP_CACHE[key]=cached
    return cached


def _field(obj,width,height):
    """Rasterize evaluated POINT attributes using the host surface raster rules."""
    key=(obj.as_pointer(),obj.data.as_pointer(),width,height,signature(obj))
    if key in _FIELD_CACHE:
        return _FIELD_CACHE[key]
    base=(int(obj.as_pointer()),int(obj.data.as_pointer()),int(width),int(height))
    state=_FIELD_STATE.get(base)
    depsgraph=bpy.context.evaluated_depsgraph_get()
    evaluated=obj.evaluated_get(depsgraph)
    # Reading the evaluated mesh is sufficient when Blender already exposes
    # the required layers. Avoid a full temporary geometry copy each stamp.
    mesh=evaluated.data
    temporary=(mesh.uv_layers.active is None or mesh.attributes.get(DIRECTION) is None or mesh.attributes.get(WEIGHT) is None)
    if temporary:mesh=evaluated.to_mesh(preserve_all_data_layers=True,depsgraph=depsgraph)
    try:
        uv=mesh.uv_layers.active
        da=mesh.attributes.get(DIRECTION); wa=mesh.attributes.get(WEIGHT)
        if uv is None or da is None or wa is None:
            raise ValueError("Evaluated mesh lost the grooming attributes or active UV")
        dv=np.empty((len(mesh.vertices),3),dtype=np.float32); wv=np.empty(len(mesh.vertices),dtype=np.float32)
        da.data.foreach_get("vector",dv.ravel()); wa.data.foreach_get("value",wv)
        # The UV ownership and barycentric raster is independent of grooming
        # direction/weight values. Reuse it at every resolution so changing a
        # guide does not walk every triangle again on the Python side.
        pixels,owners,barycentric=_uv_mapping(mesh,uv,width,height)
        mapping_token=(id(pixels),id(owners),id(barycentric))
        state=_FIELD_STATE.get(base)
        reusable=(state is not None and state[0]==mapping_token and state[1].shape==(height*width,3))
        pending=_FIELD_PENDING.pop((base[0],base[1]),None)
        if reusable and pending is not None and len(pending):
            affected=np.any(np.isin(owners,pending),axis=1)
            if np.any(affected):
                weighted=dv*wv[:,None]
                selected=pixels[affected]
                state[1][selected]=np.einsum("pi,pij->pj",barycentric[affected],weighted[owners[affected]])
                state[2][selected]=np.einsum("pi,pi->p",barycentric[affected],wv[owners[affected]])
            directions,weights=state[1],state[2]
        else:
            directions=np.zeros((height*width,3),dtype=np.float32)
            weights=np.zeros(height*width,dtype=np.float32)
            weighted=dv*wv[:,None]
            directions[pixels]=np.einsum("pi,pij->pj",barycentric,weighted[owners])
            weights[pixels]=np.einsum("pi,pi->p",barycentric,wv[owners])
            _FIELD_STATE[base]=(mapping_token,directions,weights)
    finally:
        if temporary:evaluated.to_mesh_clear()
    result=(directions.reshape(-1,3),np.clip(weights.ravel(),0.,1.))
    if len(_FIELD_CACHE)>3:_FIELD_CACHE.clear()
    _FIELD_CACHE[key]=result
    return result


def apply_to_tangent_normals(obj,surface_data,normals,settings,width,height):
    if not has_groom(obj,settings): return list(normals)
    direction,weight=_field(obj,int(width),int(height))
    output=np.asarray(normals,dtype=np.float64).reshape(-1,3).copy()
    frames=surface_data[1]
    ids=np.asarray([i for i,f in enumerate(frames) if f is not None and weight[i]>1.e-7],dtype=np.int32)
    if not len(ids):return list(normals)
    basis=np.asarray([frames[i][0] for i in ids],dtype=np.float64)
    local=np.einsum("nij,nj->ni",basis,direction[ids]); local[:,2]=0.
    lengths=np.linalg.norm(local,axis=1)
    valid=lengths>1.e-8; ids=ids[valid]; local=local[valid]/lengths[valid,None]
    # Rotate the full edited normal toward the groom direction; angle is
    # bounded and independent of how often the preview happens to refresh.
    axes=np.stack((-local[:,1],local[:,0],np.zeros(len(ids))),axis=1)
    theta=weight[ids]*float(settings.groom_influence)*math.radians(60.)
    n=output[ids]; n=n/np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1.e-8)
    cos=np.cos(theta)[:,None]; sin=np.sin(theta)[:,None]
    rotated=n*cos+np.cross(axes,n)*sin+axes*np.sum(axes*n,axis=1,keepdims=True)*(1.-cos)
    output[ids]=rotated/np.maximum(np.linalg.norm(rotated,axis=1,keepdims=True),1.e-8)
    return [tuple(row) for row in output]


def _changed(context,obj):
    if obj is not None:
        revision = int(obj.get("NoseToon_GroomRevision", 0)) + 1
        obj["NoseToon_GroomRevision"] = revision
        _cache_revision_signature(obj, _signature_key(obj), revision)
    key=(int(obj.as_pointer()),int(obj.data.as_pointer())) if obj is not None else None
    if key is None or key not in _FIELD_PENDING:
        _mark_field_dirty(obj,full=True)
    _FIELD_CACHE.clear()
    _GUIDE_CACHE.clear()
    if HOST is not None:HOST._groom_changed(context,obj)


def _effect_update(settings,context):
    if context and settings.target_mesh:_changed(context,settings.target_mesh)


def _display_update(settings,context):
    _GUIDE_CACHE.clear()
    if HOST:HOST.tag_normal_detail_workspace_redraw()


@persistent
def _undo_refresh(_unused):
    _invalidate_signature()
    _clear_field_caches()
    _GUIDE_CACHE.clear()
    _INDEX_CACHE.clear()
    scene=getattr(bpy.context,"scene",None)
    settings=getattr(scene,"nose_toon_normal_settings",None)
    if settings and settings.target_mesh:_changed(bpy.context,settings.target_mesh)


def _guide_static_geometry(coordinates,normals,extent=None):
    """Geometry-only guide inputs; reusable while a held stroke edits vectors."""
    coordinates=np.asarray(coordinates,dtype=np.float64).reshape(-1,3)
    normal=np.asarray(normals,dtype=np.float64).reshape(-1,3).copy()
    extent=float(np.max(np.ptp(coordinates,axis=0))) if extent is None and len(coordinates) else float(extent or 0.)
    sizes=np.linalg.norm(normal,axis=1);valid=(sizes>1.e-8)&(extent>1.e-12)
    normal/=np.maximum(sizes[:,None],1.e-20)
    starts=coordinates+normal*extent*.0004
    return normal,valid,starts,extent


def _guide_segment_arrays(coordinates,normals,directions=None,weights=None,*,influence=1.,length=.025,_extent=None,_static=None):
    normal,valid,starts,extent=_guide_static_geometry(coordinates,normals,_extent) if _static is None else _static
    rotated=normal.copy()
    if directions is not None and weights is not None:
        direction=np.asarray(directions,dtype=np.float64).reshape(-1,3)
        weight=np.clip(np.asarray(weights,dtype=np.float64).reshape(-1),0.,1.)
        tangent=direction-normal*np.sum(direction*normal,axis=1,keepdims=True)
        tangent_norm=np.linalg.norm(tangent,axis=1);usable=valid&(tangent_norm>1.e-8)
        tangent[usable]/=tangent_norm[usable,None]
        angle=weight[usable]*float(np.clip(influence,0.,1.))*math.radians(60.)
        rotated[usable]=normal[usable]*np.cos(angle)[:,None]+tangent[usable]*np.sin(angle)[:,None]
    ends=starts+rotated*extent*float(length)
    return starts,ends,normal,valid


def all_guide_segments(coordinates, normals, directions=None, weights=None, *, influence=1., length=.025, _extent=None):
    """The shared displayed/pickable segment for every evaluated vertex."""
    starts,ends,normal,valid=_guide_segment_arrays(coordinates,normals,directions,weights,
        influence=influence,length=length,_extent=_extent)
    return np.stack((starts,ends),axis=1),normal,valid


def guide_segments(coordinates, normals, directions=None, weights=None, *, influence=1., length=.025, max_guides=1200, return_metadata=False):
    coordinates=np.asarray(coordinates,dtype=np.float64).reshape(-1,3)
    if not len(coordinates) or max_guides<=0:return np.empty((0,3),dtype=np.float64)
    extent=float(np.max(np.ptp(coordinates,axis=0)))
    if extent<=1.e-12:return np.empty((0,3),dtype=np.float64)
    # Spatial sampling is geometry-only. Reuse it while grooming changes the
    # vectors, and rotate only the displayed subset (picking still uses all).
    key=(len(coordinates),int(max_guides),hashlib.blake2b(coordinates.tobytes(),digest_size=16).digest())
    ids=_GUIDE_SAMPLE_CACHE.get(key)
    if ids is None:
        cells=np.floor((coordinates-coordinates.min(axis=0))/(extent/32.)).astype(np.int64)
        _,ids=np.unique(cells,axis=0,return_index=True);ids=np.sort(ids)
        if len(ids)>max_guides:ids=ids[np.linspace(0,len(ids)-1,int(max_guides),dtype=np.int64)]
        if len(_GUIDE_SAMPLE_CACHE)>=2:_GUIDE_SAMPLE_CACHE.clear()
        _GUIDE_SAMPLE_CACHE[key]=ids
    roots=coordinates[ids]
    ns=np.asarray(normals).reshape(-1,3)[ids]
    ds=np.asarray(directions).reshape(-1,3)[ids] if directions is not None else None
    ws=np.asarray(weights).reshape(-1)[ids] if weights is not None else None
    segments,normal,valid=all_guide_segments(roots,ns,ds,ws,influence=influence,length=length,_extent=extent)
    if not np.any(valid):return np.empty((0,3),dtype=np.float64)
    positions=segments[valid].reshape(-1,3)
    if return_metadata:return positions,np.repeat(roots[valid],2,axis=0),np.repeat(normal[valid],2,axis=0)
    return positions


def _guide_view_visible(context, settings):
    """Keep guides in the target's single-view preview, including after painting."""
    obj=settings.target_mesh
    if obj is None or obj.type!="MESH":return False
    # The editable source is intentionally excluded from the single-view local
    # view; its preview duplicate is the visible depth target. Do not suppress
    # guides merely because the source mesh itself is hidden from that view.
    proxy=HOST.normal_detail_preview_object_for_source(context.scene,obj,role="HEAD")
    if proxy is not None and not proxy.visible_get(view_layer=context.view_layer):return False
    if proxy is None and not obj.visible_get(view_layer=context.view_layer):return False
    record=HOST._normal_detail_paint_sessions.get(HOST._normal_detail_session_key(context.window),{})
    pointers=record.get("paint_area_pointers",())
    if pointers and context.area.as_pointer() not in pointers:return False
    operator=record.get("operator")
    workspace_name=getattr(operator,"_workspace_name",None)
    if workspace_name:
        if context.workspace.name!=workspace_name:return False
    elif _ACTIVE is not None:
        if _ACTIVE._workspace!=context.workspace:return False
    elif context.workspace.name!=HOST.NORMAL_DETAIL_WORKSPACE_NAME:return False
    # The preview material persists when a stroke/session finishes. Scene flags
    # alone are not enough: another target may have its own restored materials.
    proxy=HOST.normal_detail_preview_object_for_source(context.scene,obj,role="HEAD")
    preview=any(slot.material is not None and slot.material.get("nose_normal_single_view",False)
                for target in (obj,proxy) if target is not None for slot in target.material_slots)
    active=bool(context.scene.get("nose_normal_detail_paint_active",False)
                or context.scene.get("nose_normal_groom_active",False))
    return bool(preview or active)


def _guide_shader(gpu):
    global _GUIDE_SHADER
    if _GUIDE_SHADER is not None:return _GUIDE_SHADER
    info = gpu.types.GPUShaderCreateInfo()
    info.vertex_in(0,"VEC3","pos")
    info.vertex_in(1,"VEC3","root")
    info.vertex_in(2,"VEC3","normal")
    info.push_constant("MAT4","mvp")
    info.push_constant("VEC4","eye")
    info.push_constant("VEC4","color")
    interface = gpu.types.GPUStageInterfaceInfo("groom_guide_visibility")
    interface.flat("FLOAT","facing")
    info.vertex_out(interface)
    info.fragment_out(0,"VEC4","fragColor")
    info.vertex_source("""
        void main() {
            gl_Position = mvp * vec4(pos,1.0);
            facing = dot(normal, eye.xyz - root * eye.w);
        }
    """)
    info.fragment_source("""
        void main() {
            if (facing <= 0.0) discard;
            fragColor = color;
        }
    """)
    _GUIDE_SHADER = gpu.shader.create_from_info(info)
    return _GUIDE_SHADER


def _draw():
    context=bpy.context
    if HOST is None or not context.region_data:return
    settings=getattr(context.scene,"nose_toon_normal_settings",None)
    if settings is None or not settings.groom_guides_visible or settings.groom_guide_opacity<=0.:return
    if not _guide_view_visible(context,settings):return
    obj=settings.target_mesh
    import gpu
    from gpu_extras.batch import batch_for_shader
    # Geometry/groom changes invalidate this cache through the dependency
    # graph. View orbit/zoom uses GPU matrices and never rebuilds vertex arrays.
    key=(obj.as_pointer(),obj.data.as_pointer(),context.scene.frame_current,
         float(settings.groom_influence),float(settings.groom_guide_length))
    entry=_GUIDE_CACHE.get(key)
    if entry is None:
        evaluated=obj.evaluated_get(context.evaluated_depsgraph_get())
        mesh=evaluated.data;count=len(mesh.vertices)
        coordinates=np.empty((count,3),dtype=np.float32);normals=np.empty((count,3),dtype=np.float32)
        mesh.vertices.foreach_get("co",coordinates.ravel());mesh.vertices.foreach_get("normal",normals.ravel())
        da=mesh.attributes.get(DIRECTION);wa=mesh.attributes.get(WEIGHT)
        directions=weights=None
        if da is not None and wa is not None:
            directions=np.empty((count,3),dtype=np.float32);weights=np.empty(count,dtype=np.float32)
            da.data.foreach_get("vector",directions.ravel());wa.data.foreach_get("value",weights)
        result=guide_segments(coordinates,normals,directions,weights,
            influence=settings.groom_influence,length=settings.groom_guide_length,return_metadata=True)
        if not isinstance(result,tuple):return
        positions,roots,normals=result
        shader=_guide_shader(gpu)
        batch=batch_for_shader(shader,"LINES",{
            "pos":np.ascontiguousarray(positions,dtype=np.float32),
            "root":np.ascontiguousarray(roots,dtype=np.float32),
            "normal":np.ascontiguousarray(normals,dtype=np.float32)})
        entry=(shader,batch)
        _GUIDE_CACHE.clear();_GUIDE_CACHE[key]=entry
    shader,batch=entry
    blend=gpu.state.blend_get();depth=gpu.state.depth_test_get();mask=gpu.state.depth_mask_get()
    try:
        # Material-preview POST_VIEW depth is not valid for these overlays in
        # perspective views: LESS_EQUAL can reject every guide after orbiting.
        # Draw the explicit guide overlay without that depth buffer, culling
        # rear-facing roots on the GPU so the rear scalp does not show through.
        gpu.state.blend_set("ALPHA");gpu.state.depth_test_set("NONE");gpu.state.depth_mask_set(False)
        rv=context.region_data
        inverse=obj.matrix_world.inverted_safe()
        camera=rv.view_matrix.inverted_safe()
        if rv.is_perspective:
            eye=inverse @ camera.translation
            eye=(*eye,1.)
        else:
            direction=inverse.to_3x3() @ camera.to_3x3().col[2]
            eye=(*direction,0.)
        shader.bind();shader.uniform_float("color",(1.,.3,.06,float(settings.groom_guide_opacity)))
        shader.uniform_float("mvp",rv.perspective_matrix @ obj.matrix_world)
        shader.uniform_float("eye",eye)
        batch.draw(shader)
    finally:
        gpu.state.blend_set(blend);gpu.state.depth_test_set(depth);gpu.state.depth_mask_set(mask)


@persistent
def _depsgraph_refresh(scene,depsgraph):
    settings=getattr(scene,"nose_toon_normal_settings",None)
    obj=getattr(settings,"target_mesh",None)
    if obj is None:return
    for update in depsgraph.updates:
        original=getattr(update.id,"original",update.id)
        if update.is_updated_geometry and (original==obj or original==obj.data):
            _GUIDE_CACHE.clear();_clear_field_caches();_invalidate_signature(obj)
            break


def cursor_feedback(stroke=False, erase=False, changed=False):
    """Mode colour remains red on every grooming state, including erase/miss."""
    label = "GROOM / ERASE" if erase else "GROOM"
    if stroke: label += " / APPLIED" if changed else " / DRAG"
    return (1., .08, .06, 1.), label


def _sync_tip_cursor(op, context):
    # A queued old modal event can arrive just after a Scene switch. Never
    # hide the new Scene's native cursor on behalf of the retired owner.
    try:
        if getattr(op, "_scene", None) is not context.scene:
            return
    except ReferenceError:
        return
    if context.scene.get("nose_normal_groom_active", False):
        return
    settings = context.scene.nose_toon_normal_settings
    paint = context.scene.tool_settings.image_paint
    # The add-on's radius is a *screen-space radius* (not Blender's native
    # Image Paint diameter).  Keep the native cursor hidden for every normal
    # detail mode so a 32 px value cannot render as a 16 px native ring while
    # the custom shadow/groom ring renders as a 32 px radius.  The custom
    # overlay below is now the single source of cursor feedback and sizing.
    if getattr(op, "_tip_native_show_brush", None) is None:
        op._tip_native_show_brush = bool(paint.show_brush)
        context.scene["nose_normal_tip_saved_show_brush"] = bool(paint.show_brush)
    paint.show_brush = False


def _restore_tip_cursor(op):
    saved = getattr(op, "_tip_native_show_brush", None)
    if saved is not None:
        try:
            op._scene.tool_settings.image_paint.show_brush = saved
            if "nose_normal_tip_saved_show_brush" in op._scene:
                del op._scene["nose_normal_tip_saved_show_brush"]
        except (ReferenceError, RuntimeError):
            pass
        op._tip_native_show_brush = None


def tip_outline(shape="CIRCLE", aspect=.5, rotation=0.):
    if shape == "SQUARE":
        a = math.sqrt(.5); points = [(-a,-a),(a,-a),(a,a),(-a,a),(-a,-a)]
    elif shape == "DIAMOND":
        points = [(0.,1.),(1.,0.),(0.,-1.),(-1.,0.),(0.,1.)]
    else:
        points = [(math.cos(i*math.tau/64), math.sin(i*math.tau/64)*(aspect if shape == "ELLIPSE" else 1.)) for i in range(65)]
    c,s = math.cos(rotation),math.sin(rotation)
    return [(x*c-y*s,x*s+y*c,0.) for x,y in points]


def _draw_cursor():
    global _CURSOR_BATCH
    context=bpy.context
    grooming=_ACTIVE is not None
    op=_ACTIVE if grooming else HOST._active_normal_detail_paint_operator(context.window) if HOST and context.window else None
    if op is None:return
    paint=HOST._active_normal_detail_paint_operator(context.window) if HOST and context.window else None
    editor=getattr(HOST,'_curve_edit',None)
    if paint is not None and editor is not None and editor.cursor_suppressed(paint):return
    if grooming:
        if getattr(op,"_waiting_workspace",True) or not op._scene.get("nose_normal_groom_active",False):return
        if context.workspace!=op._workspace:return
    else:
        # Blender's native Image Paint cursor is hidden for the whole modal
        # session (see _sync_tip_cursor), because its ``Brush.size`` is a
        # diameter while this add-on exposes a screen-space radius.  Always
        # draw the same custom cursor for normal, groom and shadow modes.
        if not getattr(op,"_workspace_ready",False) or getattr(op,"_finish_completed",False):return
        if context.workspace.name!=getattr(op,"_workspace_name",None):return
    if context.area is None or context.region is None:return
    if context.area.as_pointer()!=getattr(op,"_cursor_area",None):return
    if context.region.as_pointer()!=getattr(op,"_cursor_region",None):return
    position=getattr(op,"_cursor_position",None)
    if position is None:return
    import gpu
    import blf
    from gpu_extras.batch import batch_for_shader
    settings=context.scene.nose_toon_normal_settings
    tip_key = ("CIRCLE", 1., 0.) if grooming else (
        str(settings.normal_detail_brush_shape), float(settings.normal_detail_brush_aspect),
        float(settings.normal_detail_brush_rotation))
    if _CURSOR_BATCH is None or _CURSOR_BATCH[0] != tip_key:
        shader=gpu.shader.from_builtin("UNIFORM_COLOR")
        _CURSOR_BATCH=(tip_key,shader,batch_for_shader(shader,"LINE_STRIP",{"pos":tip_outline(*tip_key)}))
    _key,shader,batch=_CURSOR_BATCH
    color,label=cursor_feedback(op._stroke,getattr(op,"_cursor_erase",False),getattr(op,"_last_stamp_changed",False)) if grooming else ((.15,1.,.15,1.),"NORMAL")
    settings=context.scene.nose_toon_normal_settings
    if not grooming and str(settings.normal_detail_brush_mode).startswith("SHADOW_"):
        # Keep shadow sculpting visually separate from the red groom ring.
        # Blue remains legible over both the white and purple toon halves.
        color,label=(.12,.48,1.,1.),"SHADOW"
    # All three painting modes use the same screen-pixel radius.  Keeping a
    # separate groom radius made an identical UI value produce a different
    # visible footprint from normal/shadow painting.
    radius=float(settings.normal_detail_brush_radius)
    if grooming and getattr(op,"_radius_adjust_active",False):
        label=f"RADIUS {radius:.0f} px"
    blend=gpu.state.blend_get();depth=gpu.state.depth_test_get();line_width=gpu.state.line_width_get()
    try:
        gpu.state.blend_set("ALPHA");gpu.state.depth_test_set("NONE");gpu.state.line_width_set(2.)
        shader.bind();shader.uniform_float("color",color)
        with gpu.matrix.push_pop():
            gpu.matrix.translate((position[0],position[1],0.))
            gpu.matrix.scale((radius,radius,1.))
            batch.draw(shader)
        hardness = 0. if grooming else float(settings.normal_detail_brush_hardness)
        if 0.01 < hardness < .99:
            shader.uniform_float("color", (*color[:3], .4))
            with gpu.matrix.push_pop():
                gpu.matrix.translate((position[0],position[1],0.))
                gpu.matrix.scale((radius*hardness,radius*hardness,1.))
                batch.draw(shader)
        blf.size(0,13);blf.color(0,*color)
        blf.position(0,min(position[0]+radius+8,context.region.width-175),max(18,position[1]+10),0)
        blf.draw(0,label)
    finally:
        gpu.state.blend_set(blend);gpu.state.depth_test_set(depth);gpu.state.line_width_set(line_width)


def _restore_native_cursor(op):
    saved=getattr(op,"_native_show_brush",None)
    if saved is not None:
        try:op._scene.tool_settings.image_paint.show_brush=saved
        except (ReferenceError,RuntimeError):pass
        op._native_show_brush=None
    try:
        if "nose_normal_groom_saved_show_brush" in op._scene:
            del op._scene["nose_normal_groom_saved_show_brush"]
    except (ReferenceError,RuntimeError):pass


def _reset_stale_groom_state():
    # Blender enables add-ons under RestrictData during normal startup.
    # Defer only scene recovery; registering draw/load handlers is still safe.
    scenes=getattr(bpy.data,"scenes",None)
    if scenes is None:
        if not bpy.app.timers.is_registered(_deferred_stale_groom_reset):
            bpy.app.timers.register(_deferred_stale_groom_reset,first_interval=.1)
        return
    # Modal operators do not survive loading a .blend. A scene saved during
    # grooming must not keep normal painting disabled or its native ring hidden.
    if _ACTIVE is not None:return
    for scene in scenes:
        if scene.get("nose_normal_groom_active",False) or "nose_normal_groom_saved_show_brush" in scene:
            scene.tool_settings.image_paint.show_brush=bool(scene.get("nose_normal_groom_saved_show_brush",True))
            scene["nose_normal_groom_active"]=False
            if "nose_normal_groom_saved_show_brush" in scene:del scene["nose_normal_groom_saved_show_brush"]
        if "nose_normal_tip_saved_show_brush" in scene:
            scene.tool_settings.image_paint.show_brush = bool(scene["nose_normal_tip_saved_show_brush"])
            del scene["nose_normal_tip_saved_show_brush"]


def _deferred_stale_groom_reset():
    if getattr(bpy.data,"scenes",None) is None:return .1
    _reset_stale_groom_state()
    return None


def _cancel_stale_groom_reset():
    if bpy.app.timers.is_registered(_deferred_stale_groom_reset):
        bpy.app.timers.unregister(_deferred_stale_groom_reset)


def _remove_display_handle():
    global _HANDLE,_CURSOR_HANDLE,_CURSOR_BATCH
    for handle in (_HANDLE,_CURSOR_HANDLE):
        if handle is not None:
            try:bpy.types.SpaceView3D.draw_handler_remove(handle,"WINDOW")
            except (ValueError,ReferenceError,RuntimeError):pass
    _HANDLE=None;_CURSOR_HANDLE=None;_CURSOR_BATCH=None


@persistent
def _load_pre(_unused):
    global _ACTIVE
    _cancel_stale_groom_reset()
    # Remove our actual handle while it still belongs to the old file. Merely
    # forgetting the Python capsule can leave a duplicate callback alive.
    _remove_display_handle()
    if _ACTIVE is not None:
        _restore_native_cursor(_ACTIVE)
        # File loading removes modal operators; release our timer while the old
        # window manager still exists, without recomposing the departing file.
        try:
            if getattr(_ACTIVE,"_timer",None) is not None:
                _ACTIVE._wm.event_timer_remove(_ACTIVE._timer)
                _ACTIVE._timer=None
            _ACTIVE._workspace.status_text_set(None)
        except (ReferenceError,RuntimeError):pass
    _ACTIVE=None
    _invalidate_signature()
    _clear_field_caches();_GUIDE_CACHE.clear();_INDEX_CACHE.clear();_UV_MAP_CACHE.clear();_GUIDE_SAMPLE_CACHE.clear()


@persistent
def _load_post(_unused):
    start_display()
    if HOST:HOST.tag_normal_detail_workspace_redraw()


def start_display():
    global _HANDLE,_CURSOR_HANDLE
    _reset_stale_groom_state()
    if _HANDLE is None:_HANDLE=bpy.types.SpaceView3D.draw_handler_add(_draw,(),"WINDOW","POST_VIEW")
    if _CURSOR_HANDLE is None:_CURSOR_HANDLE=bpy.types.SpaceView3D.draw_handler_add(_draw_cursor,(),"WINDOW","POST_PIXEL")
    for handlers,fn in ((bpy.app.handlers.undo_post,_undo_refresh),
                        (bpy.app.handlers.redo_post,_undo_refresh),
                        (bpy.app.handlers.load_pre,_load_pre),
                        (bpy.app.handlers.load_post,_load_post),
                        (bpy.app.handlers.depsgraph_update_post,_depsgraph_refresh)):
        if fn not in handlers:handlers.append(fn)


def shutdown():
    _cancel_stale_groom_reset()
    global _GUIDE_SHADER
    _GUIDE_SHADER = None
    global _ACTIVE
    if _ACTIVE is not None:
        try:_ACTIVE._end(bpy.context)
        except (ReferenceError,RuntimeError):pass
        _ACTIVE=None
    _remove_display_handle()
    for handlers in (bpy.app.handlers.undo_post,bpy.app.handlers.redo_post,
                     bpy.app.handlers.load_pre,bpy.app.handlers.load_post,
                     bpy.app.handlers.depsgraph_update_post):
        for fn in tuple(handlers):
            if fn.__module__==__name__ and fn.__name__ in {"_undo_refresh","_load_pre","_load_post","_depsgraph_refresh"}:
                handlers.remove(fn)
    _clear_field_caches();_GUIDE_CACHE.clear();_INDEX_CACHE.clear();_UV_MAP_CACHE.clear();_GUIDE_SAMPLE_CACHE.clear()


def draw_controls(layout,settings):
    box=layout.box();box.label(text="独立方向梳理")
    active=_ACTIVE is not None
    box.label(text="当前：方向梳理（红圈）" if active else "当前：普通法线笔刷（绿圈）",icon="BRUSH_DATA" if active else "INFO")
    box.prop(settings,"groom_influence",slider=True)
    box.prop(settings,"normal_detail_brush_radius", text="半径（px）")
    box.prop(settings,"groom_brush_strength",slider=True)
    box.prop(settings,"groom_guides_visible")
    box.prop(settings,"groom_guide_opacity",slider=True)
    box.prop(settings,"groom_guide_length")
    if active:
        count=getattr(_ACTIVE,"_last_stamp_count",None)
        if count is not None:box.label(text=("最近采样：更新 %d 个顶点" % count) if count else "未命中可梳理顶点",icon="CHECKMARK" if count else "INFO")
        else:box.label(text="拖动红圈开始梳理方向",icon="INFO")
    row=box.row(align=True)
    # Sidebar buttons must enter the modal brush through invoke, not execute.
    row.operator_context="INVOKE_DEFAULT"
    row.operator("nose_normal.groom_session",text="正在梳理（红圈）" if active else "开始梳理",icon="BRUSH_DATA",depress=active)
    row.operator("nose_normal.finish_groom",text="返回普通笔刷",icon="CHECKMARK")
    box.operator("nose_normal.clear_groom",text="清除梳理权重",icon="TRASH")
    box.label(text="拖动梳理 · Ctrl 擦除 · Ctrl Z 撤销 · Enter 完成")


def _area(context,event):
    for area in context.window.screen.areas:
        if area.type!="VIEW_3D":continue
        # With region overlap enabled the WINDOW also covers the N sidebar.
        # Give visible UI regions their events before treating a click as paint.
        if any(r.type in {"UI","TOOLS","HEADER","TOOL_HEADER","FOOTER","ASSET_SHELF","ASSET_SHELF_HEADER"}
               and r.width>1 and r.height>1
               and r.x<=event.mouse_x<r.x+r.width and r.y<=event.mouse_y<r.y+r.height
               for r in area.regions):
            continue
        region=next((r for r in area.regions if r.type=="WINDOW"),None)
        if region and region.x<=event.mouse_x<region.x+region.width and region.y<=event.mouse_y<region.y+region.height:
            return area,region
    return None,None


def project_vertices(coordinates,world_matrix,perspective_matrix,width,height):
    """Vectorized Blender homogeneous projection; retain only positive clip W."""
    coordinates=np.asarray(coordinates,dtype=np.float64).reshape(-1,3)
    transform=np.asarray(perspective_matrix,dtype=np.float64)@np.asarray(world_matrix,dtype=np.float64)
    clip=coordinates@transform[:,:3].T+transform[:,3]
    front=clip[:,3]>0.
    screen=np.zeros((len(coordinates),2),dtype=np.float64)
    screen[front]=(clip[front,:2]/clip[front,3,None]+1.)*np.asarray((width*.5,height*.5))
    return screen,front


def turn_direction(previous, target, normal, amount):
    """Turn on the tangent plane, including an exact 180-degree reversal.

    Normalizing a linear blend cannot reverse antiparallel vectors with a
    sub-half brush strength. An angular step has no such fixed point.
    """
    normal=Vector(normal).normalized()
    target=Vector(target);target-=normal*target.dot(normal)
    if target.length<1.e-10:return Vector(previous)
    target.normalize()
    old=Vector(previous);old-=normal*old.dot(normal)
    if old.length<1.e-10:return target
    old.normalize()
    sine=normal.dot(old.cross(target));cosine=max(-1.,min(1.,old.dot(target)))
    angle=math.atan2(sine,cosine)
    if cosine<-.999999 and abs(sine)<1.e-7:angle=math.pi
    step=angle*max(0.,min(1.,amount))
    return (old*math.cos(step)+normal.cross(old)*math.sin(step)).normalized()


def swept_brush_distances(screen, previous, current):
    """Distance to the whole mouse segment, not just its final event."""
    start=np.asarray(previous,dtype=np.float64);end=np.asarray(current,dtype=np.float64)
    delta=end-start;den=float(delta@delta)
    t=np.clip((screen-start)@delta/max(den,1.e-20),0.,1.)
    return np.linalg.norm(screen-(start+t[:,None]*delta),axis=1)


def screen_segment_distances(starts, ends, previous, current):
    """Exact 2D guide-to-swept-brush distance, including segment crossings."""
    starts=np.asarray(starts,dtype=np.float64).reshape(-1,2)
    ends=np.asarray(ends,dtype=np.float64).reshape(-1,2)
    previous=np.asarray(previous,dtype=np.float64);current=np.asarray(current,dtype=np.float64)
    delta=ends-starts;den=np.sum(delta*delta,axis=1)
    def point_distance(point):
        t=np.clip(np.sum((point-starts)*delta,axis=1)/np.maximum(den,1.e-20),0.,1.)
        return np.linalg.norm(point-(starts+t[:,None]*delta),axis=1)
    distance=np.minimum.reduce((swept_brush_distances(starts,previous,current),swept_brush_distances(ends,previous,current),point_distance(previous),point_distance(current)))
    brush=current-previous
    cross=lambda a,b:a[...,0]*b[...,1]-a[...,1]*b[...,0]
    divisor=cross(delta,brush);usable=np.abs(divisor)>1.e-12
    offset=previous-starts
    safe=np.where(usable,divisor,1.)
    t=cross(offset,brush)/safe;u=cross(offset,delta)/safe
    crossing=usable&(t>=0.)&(t<=1.)&(u>=0.)&(u<=1.)
    distance[crossing]=0.
    return distance


def guide_brush_selection(root_screen, segment_screen, projected, normals, coordinates, eye, previous, current, radius):
    """Pick visible roots/lines; distances are needed only for selected guides.

    A conservative screen-space broad phase avoids four exact segment-distance
    calculations for every vertex of a dense mesh on every mouse event. Roots
    and both line endpoints are included, so a line crossing the brush remains
    eligible even when its root is outside the circle.
    """
    eye=np.asarray(eye,dtype=np.float64)
    facing=np.sum(np.asarray(normals)*(eye[:3]-np.asarray(coordinates)*eye[3]),axis=1)>0.
    mask=np.asarray(projected,dtype=bool)&facing
    distances=np.full(len(mask),np.inf,dtype=np.float64)
    ids=np.flatnonzero(mask)
    if not len(ids):return mask,distances
    roots=np.asarray(root_screen)[ids]
    segments=np.asarray(segment_screen)[ids]
    previous=np.asarray(previous,dtype=np.float64)
    current=np.asarray(current,dtype=np.float64)
    radius=float(radius)
    # Round outwards at the broad-phase boundary; the original exact <= radius
    # comparison below remains authoritative, including tangent contacts.
    low=np.nextafter(np.minimum(previous,current)-radius,-np.inf)
    high=np.nextafter(np.maximum(previous,current)+radius,np.inf)
    minimum=np.minimum(roots,np.minimum(segments[:,0],segments[:,1]))
    maximum=np.maximum(roots,np.maximum(segments[:,0],segments[:,1]))
    candidates=np.all(maximum>=low,axis=1)&np.all(minimum<=high,axis=1)
    ids=ids[candidates]
    roots=roots[candidates];segments=segments[candidates]
    if len(ids):
        distances[ids]=np.minimum(swept_brush_distances(roots,previous,current),
            screen_segment_distances(segments[:,0,:],segments[:,1,:],previous,current))
    mask &= distances<=radius
    return mask,distances


def surface_drag_direction(world_delta, normal, inverse_linear, normal_matrix, view_direction=None):
    """Project in world space, then store the vector in the object's space.

    Projecting after an inverse nonuniform scale skews the user's screen drag.
    The normal uses inverse transpose while tangent vectors use the inverse.
    """
    world_normal=(normal_matrix@Vector(normal)).normalized()
    raw=np.asarray(world_delta,dtype=np.float64)
    magnitude=float(np.linalg.norm(raw))
    if magnitude==0.:return Vector((0.,0.,0.))
    delta=Vector(raw/magnitude)
    tangent=delta-world_normal*delta.dot(world_normal)
    if tangent.length_squared<1.e-16 and view_direction is not None:
        view=Vector(view_direction).normalized()
        tangent=view-world_normal*view.dot(world_normal)
    if tangent.length_squared==0.:return Vector((0.,0.,0.))
    tangent.normalize()
    local=inverse_linear@tangent
    if local.length_squared>0.:local.normalize()
    return local


def stroke_amount(strength, falloff, travel, radius):
    # Nine screen pixels at the default radius retain the original strength;
    # splitting the same path across more mouse events cannot weaken a stroke.
    exposure=max(float(travel),0.)/max(float(radius)*.15,1.)
    return 1.-(1.-min(1.,max(0.,float(strength))))**(float(falloff)*exposure)


def _screen_drag_directions(region,rv,previous,current,centers,normals,screen,inverse_linear,normal_matrix):
    """Batch Blender's ray/depth-plane projection with two viewport rays.

    A mouse endpoint ray is shared by every candidate. Only its depth-plane
    intersection varies per vertex; repeated Blender matrix inversions inside
    region_2d_to_location_3d were the dominant dense-brush CPU cost.
    """
    centers=np.asarray(centers,dtype=np.float64)
    rays=[]
    for point in (previous,current):
        origin=np.asarray(view3d_utils.region_2d_to_origin_3d(region,rv,point),dtype=np.float64)
        direction=np.asarray(view3d_utils.region_2d_to_vector_3d(region,rv,point),dtype=np.float64)
        if rv.is_perspective:
            plane=np.asarray(rv.view_matrix.inverted().col[2].xyz,dtype=np.float64)
            distance=(centers-origin)@plane/float(direction@plane)
        else:
            distance=(centers-origin)@direction/float(direction@direction)
        rays.append(origin+distance[:,None]*direction)
    delta=rays[1]-rays[0]
    lengths=np.linalg.norm(delta,axis=1)
    delta/=np.maximum(lengths[:,None],1.e-300)
    world_normals=np.asarray(normals,dtype=np.float64)@np.asarray(normal_matrix,dtype=np.float64).T
    world_normals/=np.maximum(np.linalg.norm(world_normals,axis=1,keepdims=True),1.e-300)
    tangent=delta-world_normals*np.sum(delta*world_normals,axis=1,keepdims=True)
    tiny=np.sum(tangent*tangent,axis=1)<1.e-16
    for i in np.flatnonzero(tiny & (lengths>0.)):
        view=np.asarray(view3d_utils.region_2d_to_vector_3d(region,rv,screen[i]),dtype=np.float64)
        tangent[i]=view-world_normals[i]*float(view@world_normals[i])
    tangent[lengths==0.]=0.
    local=tangent@np.asarray(inverse_linear,dtype=np.float64).T
    local/=np.maximum(np.linalg.norm(local,axis=1,keepdims=True),1.e-300)
    return local


def _turn_directions(previous,target,normals,amount):
    """Array form of turn_direction, retaining the 180-degree reversal rule."""
    previous=np.asarray(previous,dtype=np.float64)
    normal=np.asarray(normals,dtype=np.float64).copy()
    normal/=np.maximum(np.linalg.norm(normal,axis=1,keepdims=True),1.e-300)
    target=np.asarray(target,dtype=np.float64).copy()
    target-=normal*np.sum(target*normal,axis=1,keepdims=True)
    target_size=np.linalg.norm(target,axis=1)
    target/=np.maximum(target_size[:,None],1.e-300)
    old=previous-normal*np.sum(previous*normal,axis=1,keepdims=True)
    old_size=np.linalg.norm(old,axis=1)
    old/=np.maximum(old_size[:,None],1.e-300)
    sine=np.sum(normal*np.cross(old,target),axis=1)
    cosine=np.clip(np.sum(old*target,axis=1),-1.,1.)
    angle=np.arctan2(sine,cosine)
    angle[(cosine<-.999999)&(np.abs(sine)<1.e-7)]=math.pi
    step=angle*np.clip(np.asarray(amount,dtype=np.float64),0.,1.)
    result=old*np.cos(step)[:,None]+np.cross(normal,old)*np.sin(step)[:,None]
    result/=np.maximum(np.linalg.norm(result,axis=1,keepdims=True),1.e-300)
    result[old_size<1.e-10]=target[old_size<1.e-10]
    result[target_size<1.e-10]=previous[target_size<1.e-10]
    return result


def _apply_selected(region,rv,previous,current,coordinates,normals,screen,vertex_ids,selected,distances,
                    matrix_world,linear,normal_matrix,directions,weights,radius,strength,travel,erase,
                    *,_source_ids=None,_sources_unique=False):
    ids=np.flatnonzero(selected)
    if not len(ids):return 0
    source_ids=np.rint(vertex_ids[ids]).astype(np.int64) if _source_ids is None else _source_ids[ids]
    valid=(source_ids>=0)&(source_ids<len(weights))
    ids=ids[valid];source_ids=source_ids[valid]
    if not len(ids):return 0
    falloff=np.maximum(.02,(1.-distances[ids]/radius)**2)
    exposure=max(float(travel),0.)/max(float(radius)*.15,1.)
    amounts=1.-(1.-min(1.,max(0.,float(strength))))**(falloff*exposure)
    if erase:
        targets=np.zeros((len(ids),3),dtype=np.float64)
        usable=amounts>1.e-8
    else:
        matrix=np.asarray(matrix_world,dtype=np.float64)
        centers=coordinates[ids]@matrix[:3,:3].T+matrix[:3,3]
        targets=_screen_drag_directions(region,rv,previous,current,centers,normals[ids],screen[ids],linear,normal_matrix)
        usable=(amounts>1.e-8)&(np.sum(targets*targets,axis=1)>0.)
    ids=ids[usable];source_ids=source_ids[usable];targets=targets[usable];amounts=amounts[usable]
    if not len(ids):return 0
    # Mirror/modifier copies may share source IDs. Preserve the original rule:
    # strongest exposed evaluated vertex wins, ties retain first vertex order.
    if _sources_unique:
        # With one evaluated vertex per source there are no competing writes.
        # Keeping input order avoids a radius-dependent sort without changing
        # which vertices are edited or their independently computed values.
        take=slice(None)
    else:
        order=np.lexsort((ids,-amounts,source_ids))
        ordered_sources=source_ids[order]
        keep=np.r_[True,ordered_sources[1:]!=ordered_sources[:-1]]
        take=order[keep]
    indices=source_ids[take];amount=amounts[take]
    if erase:weights[indices]=np.maximum(0.,weights[indices]-amount)
    else:
        target=targets[take]
        turned=_turn_directions(directions[indices],target,normals[ids[take]],amount)
        fresh=weights[indices]<1.e-7;turned[fresh]=target[fresh]
        directions[indices]=turned
        weights[indices]=np.minimum(1.,weights[indices]+amount*(1.-weights[indices]))
    return len(indices)


def stamp(context,obj,area,region,previous,current,radius,strength,erase=False):
    """Pick the same front-facing line segments shown by the guide overlay."""
    rv=area.spaces.active.region_3d
    previous=Vector(previous);current=Vector(current)
    travel=(current-previous).length
    if travel<1.e-6 or radius<=0. or strength<=0.:return 0
    da,wa=ensure_attributes(obj)
    directions,weights=_values(obj)
    depsgraph=context.evaluated_depsgraph_get();evaluated=obj.evaluated_get(depsgraph)
    inverse=obj.matrix_world.inverted();linear=inverse.to_3x3()
    mesh=evaluated.data;indices=mesh.attributes.get(INDEX)
    if indices is None:raise ValueError("Modifier removed grooming vertex IDs")
    count=len(mesh.vertices)
    cache_key=(int(obj.as_pointer()),int(obj.data.as_pointer()),int(count))
    static=_STROKE_GEOMETRY_CACHE.get(cache_key) if _ACTIVE is not None and _ACTIVE._obj is obj else None
    if static is None:
        coordinates=np.empty((count,3),dtype=np.float32);normals=np.empty((count,3),dtype=np.float32)
        vertex_ids=np.empty(count,dtype=np.float32)
        mesh.vertices.foreach_get("co",coordinates.ravel());mesh.vertices.foreach_get("normal",normals.ravel())
        coordinates=coordinates.astype(np.float64);normals=normals.astype(np.float64)
        indices.data.foreach_get("value",vertex_ids)
        source_ids=np.rint(vertex_ids).astype(np.int64)
        valid_sources=source_ids[(source_ids>=0)&(source_ids<len(weights))]
        sources_unique=(len(np.unique(valid_sources))==len(valid_sources))
        static=(coordinates,normals,vertex_ids,_guide_static_geometry(coordinates,normals),source_ids,sources_unique)
        if _ACTIVE is not None and _ACTIVE._obj is obj:_STROKE_GEOMETRY_CACHE[cache_key]=static
    coordinates,normals,vertex_ids,guide_static,source_ids,sources_unique=static
    evaluated_directions=np.zeros((count,3),dtype=np.float32);evaluated_weights=np.zeros(count,dtype=np.float32)
    if mesh.attributes.get(DIRECTION) is not None:mesh.attributes[DIRECTION].data.foreach_get('vector',evaluated_directions.ravel())
    if mesh.attributes.get(WEIGHT) is not None:mesh.attributes[WEIGHT].data.foreach_get('value',evaluated_weights)
    settings=context.scene.nose_toon_normal_settings
    starts,ends,unit_normals,valid=_guide_segment_arrays(coordinates,normals,evaluated_directions,evaluated_weights,
        influence=settings.groom_influence,length=settings.groom_guide_length,_static=guide_static)
    # Root vertices do not move during a held groom stroke.  Re-projecting
    # every vertex for each mouse event is a large CPU cost on dense meshes;
    # retain the projection for the stroke and invalidate it if the view or
    # canvas changes between events.
    projection_key = (
        int(area.as_pointer()), int(region.width), int(region.height),
        tuple(float(value) for row in rv.perspective_matrix for value in row),
        tuple(float(value) for row in obj.matrix_world for value in row),
    )
    projection_cache = getattr(_ACTIVE, "_stroke_root_projection", None) if _ACTIVE is not None else None
    if projection_cache is not None and projection_cache[0] == projection_key:
        screen,front,start_screen,start_front=projection_cache[1:]
    else:
        screen,front=project_vertices(coordinates,obj.matrix_world,rv.perspective_matrix,region.width,region.height)
        start_screen,start_front=project_vertices(starts,obj.matrix_world,rv.perspective_matrix,region.width,region.height)
        if _ACTIVE is not None and _ACTIVE._obj is obj:
            _ACTIVE._stroke_root_projection = (projection_key,screen,front,start_screen,start_front)
    # Only the endpoint moves with the latest evaluated direction/weight.
    # Re-project it on every mouse event; the root and offset start are fixed.
    end_screen,end_front=project_vertices(ends,obj.matrix_world,rv.perspective_matrix,region.width,region.height)
    segment_screen=np.stack((start_screen,end_screen),axis=1)
    camera=rv.view_matrix.inverted_safe()
    eye=(*tuple(inverse@camera.translation),1.) if rv.is_perspective else (*tuple(linear@camera.to_3x3().col[2]),0.)
    selected,distances=guide_brush_selection(screen,segment_screen,
        front&start_front&end_front&valid,unit_normals,coordinates,eye,previous,current,radius)
    normal_matrix=obj.matrix_world.to_3x3().inverted().transposed()
    candidates={}
    def candidate(vertex_id,falloff):
        index=int(round(vertex_ids[vertex_id]))
        if not 0<=index<len(weights):return
        normal=Vector(normals[vertex_id]);center=obj.matrix_world@Vector(coordinates[vertex_id])
        before=view3d_utils.region_2d_to_location_3d(region,rv,previous,center)
        after=view3d_utils.region_2d_to_location_3d(region,rv,current,center)
        view_direction=view3d_utils.region_2d_to_vector_3d(region,rv,Vector(screen[vertex_id]))
        direction=surface_drag_direction(after-before,normal,linear,normal_matrix,view_direction)
        if not erase and direction.length_squared==0.:return
        amount=stroke_amount(strength,falloff,travel,radius)
        if amount>1.e-8 and (index not in candidates or amount>candidates[index][0]):candidates[index]=(amount,direction,normal)
    selected_count=_apply_selected(region,rv,previous,current,coordinates,normals,screen,vertex_ids,selected,distances,
        obj.matrix_world,linear,normal_matrix,directions,weights,radius,strength,travel,erase,
        _source_ids=source_ids,_sources_unique=sources_unique)
    if selected_count:
        _set_values(obj,directions,weights)
        return selected_count
    # A coarse face may contain no root or line in the circle. Center raycasts
    # are solely this fallback, never a prerequisite for selecting visible lines.
    if not candidates:
        def ray(pixel):
            origin=view3d_utils.region_2d_to_origin_3d(region,rv,pixel)
            vector=view3d_utils.region_2d_to_vector_3d(region,rv,pixel)
            return evaluated.ray_cast(inverse@origin,(linear@vector).normalized())
        hit,point,normal,hit_face=ray(current)
        if not hit:hit,point,normal,hit_face=ray((previous+current)*.5)
        if hit and 0<=hit_face<len(mesh.polygons):
            for vertex_id in mesh.polygons[hit_face].vertices:
                # Do not change guides culled by the same overlay-facing rule.
                if np.dot(unit_normals[vertex_id],np.asarray(eye[:3])-coordinates[vertex_id]*eye[3])>0.:candidate(vertex_id,1.)
    for index,(amount,direction,normal) in candidates.items():
        if erase:weights[index]=max(0.,weights[index]-amount);continue
        direction.normalize()
        if weights[index]<1.e-7:directions[index]=direction
        else:directions[index]=turn_direction(directions[index],direction,normal,amount)
        weights[index]=min(1.,weights[index]+amount*(1.-weights[index]))
    if candidates:_set_values(obj,directions,weights)
    return len(candidates)


class NOSE_NORMAL_OT_clear_groom(bpy.types.Operator):
    bl_idname="nose_normal.clear_groom"
    bl_label="清除梳理权重"
    bl_options={"REGISTER","UNDO"}
    def execute(self,context):
        obj=context.scene.nose_toon_normal_settings.target_mesh
        if obj is None:return {"CANCELLED"}
        direction,weight=_values(obj)
        _set_values(obj,direction,np.zeros_like(weight));_changed(context,obj)
        return {"FINISHED"}


class NOSE_NORMAL_OT_finish_groom(bpy.types.Operator):
    bl_idname="nose_normal.finish_groom"
    bl_label="返回普通笔刷"
    def execute(self,context):
        context.scene["nose_normal_groom_active"]=False
        if _ACTIVE is not None:return _ACTIVE._end(context)
        HOST._brush_mode_settings.sync(context.scene.nose_toon_normal_settings)
        return {"FINISHED"}


class NOSE_NORMAL_OT_groom_session(bpy.types.Operator):
    bl_idname="nose_normal.groom_session"
    bl_label="开始梳理"
    bl_description="启用方向梳理：圆圈立即变红；返回普通笔刷后恢复绿色"
    bl_options={"REGISTER","UNDO"}
    def execute(self,context):
        # Also support callers using EXEC_DEFAULT (search/menu/scripts).
        return self.invoke(context,None)
    def invoke(self,context,event):
        global _ACTIVE
        if _ACTIVE is not None:return {"CANCELLED"}
        obj=context.scene.nose_toon_normal_settings.target_mesh
        if obj is None or obj.type!="MESH":return {"CANCELLED"}
        if not context.scene.get("nose_normal_detail_paint_active",False):
            result=bpy.ops.nose_normal.detail_paint_session("INVOKE_DEFAULT")
            if "RUNNING_MODAL" not in result:return {"CANCELLED"}
            obj=context.scene.nose_toon_normal_settings.target_mesh
        paint=HOST._active_normal_detail_paint_operator(context.window)
        if paint is None or getattr(paint,"_gpu_session",None) is None:
            HOST.sync_active_normal_detail_sessions()
        # GPU sessions keep their canonical normal canvas on the device.
        # Switching modes must not read back pixels; pending bounds remain
        # available for the explicit save/export synchronization path.
        ensure_attributes(obj)
        # Attribute creation on a shared mesh changes its identity deliberately;
        # update this session's binding without replacing its normal canvas.
        context.scene[HOST._MULTITARGET_SIGNATURE_KEY]=HOST._multitarget_mesh_signature(obj,context.scene.nose_toon_normal_settings)
        self._obj=obj;self._scene=context.scene;self._workspace=context.workspace
        paint=HOST._active_normal_detail_paint_operator(context.window)
        self._waiting_workspace=paint is not None and (not getattr(paint,"_workspace_ready",False) or context.workspace.name!=getattr(paint,"_workspace_name",context.workspace.name))
        self._workspace_deadline=time.monotonic()+3.
        self._stroke=False;self._previous=None;self._history=[];self._snapshot=None
        self._stroke_root_projection=None
        self._radius_adjust_active=False;self._radius_adjust_pending_release=False
        self._cursor_area=None;self._cursor_region=None;self._cursor_position=None
        # Preserve the last viewport position when activation comes from the
        # sidebar. The red ring is visible immediately, before the next move.
        previous_cursor=getattr(paint,"_last_viewport_cursor",None) if paint is not None else None
        if previous_cursor is not None:
            self._cursor_area,self._cursor_region,self._cursor_position=previous_cursor
        self._cursor_erase=False;self._last_stamp_changed=False;self._last_stamp_count=None
        self._native_show_brush=bool(context.scene.tool_settings.image_paint.show_brush)
        context.scene["nose_normal_groom_saved_show_brush"]=self._native_show_brush
        context.scene.tool_settings.image_paint.show_brush=False
        self._last_refresh=0.;self._timer=context.window_manager.event_timer_add(.1,window=context.window)
        self._wm=context.window_manager
        context.scene["nose_normal_groom_active"]=not self._waiting_workspace
        HOST._brush_mode_settings.sync(context.scene.nose_toon_normal_settings)
        context.workspace.status_text_set("红圈 · 拖动梳理；右键拖动调半径；Ctrl 擦除；Ctrl Z 撤销；Enter / Esc 返回上一绘制模式")
        _ACTIVE=self;start_display();context.window_manager.modal_handler_add(self)
        HOST._single_view._update_display(context.scene.nose_toon_normal_settings,context)
        HOST.tag_normal_detail_workspace_redraw()
        self.report({"INFO"},"方向梳理已启用：红色圆圈，拖动修改方向")
        return {"RUNNING_MODAL"}
    def _end(self,context):
        global _ACTIVE
        self._radius_adjust_active=False;self._radius_adjust_pending_release=False
        self._scene["nose_normal_groom_active"]=False
        HOST._brush_mode_settings.sync(self._scene.nose_toon_normal_settings)
        _restore_native_cursor(self)
        paint=HOST._active_normal_detail_paint_operator(context.window) if HOST and context.window else None
        if paint is not None and self._cursor_position is not None:
            paint._cursor_area=self._cursor_area;paint._cursor_region=self._cursor_region
            paint._cursor_position=self._cursor_position
            paint._last_viewport_cursor=(self._cursor_area,self._cursor_region,self._cursor_position)
        if getattr(self,"_timer",None) is not None:
            self._wm.event_timer_remove(self._timer);self._timer=None
        try:self._workspace.status_text_set(None)
        except ReferenceError:pass
        _ACTIVE=None
        # Evaluated coordinates/normals are only reused while this modal
        # session owns the mesh. Drop them before another target or modifier
        # state can be entered; edited groom attributes never share this cache.
        _STROKE_GEOMETRY_CACHE.clear()
        self._stroke_root_projection=None
        HOST.tag_normal_detail_workspace_redraw()
        if context.scene is self._scene and context.scene.nose_toon_normal_settings.target_mesh is self._obj:
            HOST._single_view._update_display(context.scene.nose_toon_normal_settings,context)
            _changed(context,self._obj)
            HOST.schedule_sdf_preview_refresh(context.scene,interactive=False)
        return {"FINISHED"}
    def modal(self,context,event):
        try:return self._modal(context,event)
        except Exception as exc:
            self.report({"ERROR"},"梳理已安全结束："+str(exc))
            return self._end(context)
    def _modal(self,context,event):
        settings=context.scene.nose_toon_normal_settings
        if _ACTIVE is not self:return {"FINISHED"}
        if context.scene is not self._scene or settings.target_mesh is not self._obj:
            return self._end(context)
        if self._waiting_workspace:
            paint=HOST._active_normal_detail_paint_operator(context.window)
            if paint is None or time.monotonic()>self._workspace_deadline:
                return self._end(context)
            if not getattr(paint,"_workspace_ready",False) or context.workspace.name!=paint._workspace_name:return {"PASS_THROUGH"}
            self._workspace=context.workspace;self._waiting_workspace=False
            self._scene["nose_normal_groom_active"]=True
            HOST._brush_mode_settings.sync(self._scene.nose_toon_normal_settings)
            self._workspace.status_text_set("红圈 · 拖动梳理；右键拖动调半径；Ctrl 擦除；Ctrl Z 撤销；Enter / Esc 返回上一绘制模式")
        if context.workspace is not self._workspace:return self._end(context)
        if not self._scene.get("nose_normal_groom_active",False):return self._end(context)
        if HOST._active_normal_detail_paint_operator(context.window) is None:return self._end(context)
        # Capture the entire radius gesture, including release outside the
        # canvas. It never stamps or enters the normal/groom undo journal.
        if self._radius_adjust_active or self._radius_adjust_pending_release:
            if event.type.startswith("TIMER"):return {"PASS_THROUGH"}
            if event.type=="RIGHTMOUSE" and event.value=="RELEASE":
                self._radius_adjust_active=False;self._radius_adjust_pending_release=False
                HOST.tag_normal_detail_workspace_redraw()
            elif self._radius_adjust_active:
                if event.type in {"MOUSEMOVE","INBETWEEN_MOUSEMOVE"}:
                    x,y=self._radius_adjust_center
                    settings.normal_detail_brush_radius=HOST._detail.radial_brush_radius(
                        self._radius_adjust_start_radius,self._radius_adjust_start_radius,
                        math.hypot(event.mouse_x-x,event.mouse_y-y),minimum=2.,maximum=500.)
                    HOST.tag_normal_detail_workspace_redraw()
                elif event.type=="ESC" and event.value=="PRESS":
                    settings.normal_detail_brush_radius=self._radius_adjust_start_radius
                    self._radius_adjust_active=False;self._radius_adjust_pending_release=True
                    HOST.tag_normal_detail_workspace_redraw()
            return {"RUNNING_MODAL"}
        if event.type=="RIGHTMOUSE":
            area,region=_area(context,event)
            if area is not None:
                if event.value=="PRESS" and not self._stroke:
                    radius=float(settings.normal_detail_brush_radius)
                    self._radius_adjust_active=True
                    self._radius_adjust_start_radius=radius
                    self._radius_adjust_center=(float(event.mouse_x)-radius,float(event.mouse_y))
                    self._cursor_area=area.as_pointer();self._cursor_region=region.as_pointer()
                    self._cursor_position=(event.mouse_x-region.x,event.mouse_y-region.y)
                    self._cursor_erase=False
                    HOST.tag_normal_detail_workspace_redraw()
                return {"RUNNING_MODAL"}
        if event.type in {"ESC","RET","NUMPAD_ENTER"} and event.value=="PRESS":
            if self._stroke and event.type=="ESC" and self._snapshot is not None:
                _set_values(self._obj,*self._snapshot)
            return self._end(context)
        if event.type=="Z" and event.ctrl and event.value=="PRESS":
            if self._history:
                _set_values(self._obj,*self._history.pop());_changed(context,self._obj)
            self._stroke=False;return {"RUNNING_MODAL"}
        area,region=_area(context,event)
        if event.type in {"MOUSEMOVE","INBETWEEN_MOUSEMOVE","LEFTMOUSE"}:
            self._cursor_area=area.as_pointer() if area else None
            self._cursor_region=region.as_pointer() if region else None
            self._cursor_position=(event.mouse_x-region.x,event.mouse_y-region.y) if region else None
            self._cursor_erase=bool(event.ctrl)
            HOST.tag_normal_detail_workspace_redraw()
        elif event.type in {"LEFT_CTRL","RIGHT_CTRL"}:
            self._cursor_erase=bool(event.ctrl)
            HOST.tag_normal_detail_workspace_redraw()
        if event.type=="LEFTMOUSE" and event.value=="PRESS" and area is not None:
            # Re-evaluate geometry between strokes (including modifier edits).
            # Groom vector writes during this stroke do not move its vertices.
            _STROKE_GEOMETRY_CACHE.clear()
            self._stroke=True;self._last_stamp_changed=False;self._last_stamp_count=None;self._stroke_root_projection=None;self._previous=(event.mouse_x-region.x,event.mouse_y-region.y)
            self._snapshot=_values(self._obj);self._history.append(tuple(x.copy() for x in self._snapshot))
            if len(self._history)>24:self._history.pop(0)
            self._area_pointer=area.as_pointer()
            return {"RUNNING_MODAL"}
        if event.type=="LEFTMOUSE" and event.value=="RELEASE" and self._stroke:
            self._stroke=False;self._previous=None;self._stroke_root_projection=None;_changed(context,self._obj)
            HOST.schedule_sdf_preview_refresh(context.scene,interactive=False)
            return {"RUNNING_MODAL"}
        if event.type in {"MOUSEMOVE","INBETWEEN_MOUSEMOVE"} and self._stroke:
            if area is None or area.as_pointer()!=self._area_pointer:
                self._previous=None;return {"RUNNING_MODAL"}
            current=(event.mouse_x-region.x,event.mouse_y-region.y)
            previous=self._previous or current
            pressure=float(getattr(event,"pressure",1.) or 1.) if settings.normal_detail_use_pressure else 1.
            changed=stamp(context,self._obj,area,region,previous,current,float(settings.normal_detail_brush_radius),float(settings.groom_brush_strength)*pressure,bool(event.ctrl))
            self._previous=current;self._last_stamp_changed=bool(changed);self._last_stamp_count=int(changed)
            if changed:
                now=time.monotonic()
                paint=HOST._active_normal_detail_paint_operator(context.window)
                gpu_session=getattr(paint,"_gpu_session",None) if paint is not None else None
                # GPU refresh only marks the newest field dirty; its frame
                # timer composes once. Every input, including the last move
                # before holding still, must be visible without mouse release.
                # Attribute writes happen in the stroke path, but rebuilding
                # all groom/normal caches for every 120 Hz mouse event makes
                # dense meshes hitch.  Coalesce host invalidation to one
                # update per display frame while keeping the final release
                # path authoritative (it always calls _changed below).
                refresh_interval = (1.0 / 60.0) if gpu_session is not None else .1
                if now-self._last_refresh >= refresh_interval:
                    _changed(context,self._obj);self._last_refresh=now
                HOST.tag_normal_detail_workspace_redraw()
            return {"RUNNING_MODAL"}
        return {"PASS_THROUGH"}


CLASSES=(NOSE_NORMAL_OT_clear_groom,NOSE_NORMAL_OT_finish_groom,NOSE_NORMAL_OT_groom_session)


def install(host):
    global HOST
    HOST=host
    # All ordinary normal tools share one mode colour. The dedicated groom
    # overlay draws its own red ring and uses the grooming radius.
    host.NORMAL_DETAIL_BRUSH_CURSOR_COLORS={key:(.15,1.,.15,1.) for key in host.NORMAL_DETAIL_BRUSH_CURSOR_COLORS}
    host.NORMAL_DETAIL_BRUSH_CURSOR_COLORS.update({key:(.12,.48,1.,1.) for key in ("SHADOW_DRAG","SHADOW_EXPAND","SHADOW_CONTRACT","SHADOW_SMOOTH")})
    old_modal=host.NOSE_NORMAL_OT_detail_paint_session.modal
    def normal_modal(self,context,event):
        if not getattr(self,"_finish_completed",False) and _ACTIVE is None:
            _sync_tip_cursor(self,context)
        if event.type in {"MOUSEMOVE","INBETWEEN_MOUSEMOVE","LEFTMOUSE"} and _ACTIVE is None:
            area,region=_area(context,event)
            self._cursor_area=area.as_pointer() if area else None
            self._cursor_region=region.as_pointer() if region else None
            self._cursor_position=(event.mouse_x-region.x,event.mouse_y-region.y) if region else None
            if region is not None:
                self._last_viewport_cursor=(self._cursor_area,self._cursor_region,self._cursor_position)
            if area is not None and (context.scene.tool_settings.image_paint.brush is None or HOST._normal_detail_tip_is_custom(context.scene.nose_toon_normal_settings)):
                # Navigation produces a dense MOUSEMOVE stream even when no
                # brush is active. The Blender viewport is already redrawing
                # the model; throttle only our POST_PIXEL overlay in that
                # idle path. Held strokes keep the 60 Hz feedback cadence.
                now = time.monotonic()
                moving_stroke = bool(getattr(self, '_stroke_active', False) or _ACTIVE is not None)
                interval = 1.0 / 60.0 if moving_stroke else 1.0 / 30.0
                if now - float(getattr(self, '_last_cursor_redraw_time', 0.0)) >= interval:
                    area.tag_redraw()
                    self._last_cursor_redraw_time = now
        return old_modal(self,context,event)
    host.NOSE_NORMAL_OT_detail_paint_session.modal=normal_modal
    old_finish=host.NOSE_NORMAL_OT_detail_paint_session._finish
    def finish_tip(self,context):
        try:
            return old_finish(self,context)
        finally:
            _restore_tip_cursor(self)
    host.NOSE_NORMAL_OT_detail_paint_session._finish=finish_tip
    host.NoseToonNormalSettings.__annotations__.update({
        "groom_influence":FloatProperty(name="梳理法线影响",default=1.,min=0.,max=1.,subtype="FACTOR",update=_effect_update),
        "groom_brush_radius":FloatProperty(name="梳理半径（像素）",default=32.,min=2.,max=500.),
        "groom_brush_strength":FloatProperty(name="梳理强度",default=.35,min=0.,max=1.,subtype="FACTOR"),
        "groom_guides_visible":BoolProperty(name="显示方向短线",default=True,update=_display_update),
        "groom_guide_opacity":FloatProperty(name="方向线不透明度",default=.8,min=0.,max=1.,subtype="FACTOR",update=_display_update),
        "groom_guide_length":FloatProperty(name="方向线长度（相对模型）",default=.025,min=.001,max=.15,update=_display_update),
    })
