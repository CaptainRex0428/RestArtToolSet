"""Non-destructive evaluated snapshots for modifier-generated paint surfaces."""
import hashlib
import json
import uuid
import bpy
import numpy as np
from . import nose_toon_normal_baker_paint_uv as paint_uv

OWNED_KEY = 'nose_normal_paint_target_owned'
SOURCE_KEY = 'nose_normal_paint_source_object'
SOURCE_MESH_KEY = 'nose_normal_paint_source_mesh'
SOURCE_POINTER_KEY = 'nose_normal_paint_source_pointer'
SOURCE_LIBRARY_KEY = 'nose_normal_paint_source_library'
FINGERPRINT_KEY = 'nose_normal_paint_source_fingerprint'
VERSION = 2
AUTHORED_UV_KEY = 'nose_normal_paint_preserve_authored_uv'


def _array_digest(digest, collection, property_name, width, dtype):
    values = np.empty(len(collection)*width, dtype=dtype)
    if len(values):
        collection.foreach_get(property_name, values)
    digest.update(property_name.encode('ascii'))
    digest.update(str(values.shape).encode('ascii'))
    digest.update(values.tobytes())


def geometry_fingerprint(obj, mesh):
    """Hash actual evaluated geometry/UV/normals, including modifier effects."""
    digest = hashlib.sha256()
    _array_digest(digest, mesh.vertices, 'co', 3, np.float32)
    _array_digest(digest, mesh.loops, 'vertex_index', 1, np.int32)
    _array_digest(digest, mesh.polygons, 'loop_start', 1, np.int32)
    _array_digest(digest, mesh.polygons, 'loop_total', 1, np.int32)
    _array_digest(digest, mesh.polygons, 'material_index', 1, np.int32)
    _array_digest(digest, mesh.polygons, 'use_smooth', 1, np.bool_)
    _array_digest(digest, mesh.corner_normals, 'vector', 3, np.float32)
    for layer in mesh.uv_layers:
        digest.update(layer.name.encode('utf8'))
        _array_digest(digest, layer.data, 'uv', 2, np.float32)
        digest.update(bytes((int(layer.active_render),)))
    digest.update((mesh.uv_layers.active.name if mesh.uv_layers.active else '').encode('utf8'))
    digest.update(np.asarray(obj.matrix_world, dtype=np.float64).tobytes())
    digest.update(json.dumps([(m.name_full, m.library.filepath if m.library else '') if m else None
                              for m in mesh.materials], ensure_ascii=False).encode('utf8'))
    # Classification changes must not reuse a snapshot with obsolete saved
    # material/adaptation state even when evaluated geometry is identical.
    digest.update(json.dumps({key: obj.get(key) for key in
        ('nose_normal_preview_materials', 'nose_normal_gfn_adapted')},
        sort_keys=True, ensure_ascii=False).encode('utf8'))
    digest.update(str(VERSION).encode('ascii'))
    return digest.hexdigest()


def source_object(obj):
    """Resolve a managed target back to its original, without modifying either."""
    if obj is None or not obj.get(OWNED_KEY):
        return obj
    candidate = bpy.data.objects.get(obj.get(SOURCE_KEY, ''))
    if candidate is None or candidate is obj or candidate.type != 'MESH':
        return obj
    library = candidate.library.filepath if candidate.library else ''
    return candidate if library == obj.get(SOURCE_LIBRARY_KEY, '') else obj



def probe_vertex_identity(context, obj):
    """Prove evaluated points retain distinct source identities, then remove probes.

    A count match or rounded interpolated scalar ID is not sufficient. A second
    nonlinear per-point checksum rejects blended IDs that happen to be integers.
    Probes live only for this evaluation and are removed on every exit path.
    """
    count = len(obj.data.vertices)
    if not any(modifier.show_viewport for modifier in obj.modifiers):
        return {'safe': True, 'reason': 'NO_MODIFIERS', 'vertices': count}
    if count >= 2 ** 24:
        return {'safe': False, 'reason': 'FLOAT_ID_PRECISION', 'vertices': count}
    names = []
    evaluated = None
    try:
        suffix = uuid.uuid4().hex
        for tag, kind in (('ID', 'FLOAT'), ('Check', 'FLOAT_VECTOR')):
            attr = obj.data.attributes.new('NNT_IdentityProbe_' + tag + '_' + suffix, kind, 'POINT')
            names.append(attr.name)
        source_ids = np.arange(count, dtype=np.float32)
        # A deterministic random vector avoids accidental ID interpolation such
        # as the midpoint of vertices 0 and 2 masquerading as source vertex 1.
        check = np.random.default_rng(372091).uniform(-1., 1., (count, 3)).astype(np.float32)
        obj.data.attributes[names[0]].data.foreach_set('value', source_ids)
        obj.data.attributes[names[1]].data.foreach_set('vector', check.reshape(-1))
        obj.data.update()
        context.view_layer.update()
        depsgraph = context.evaluated_depsgraph_get()
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
        if len(mesh.vertices) != count:
            return {'safe': False, 'reason': 'VERTEX_COUNT_CHANGED', 'vertices': count,
                    'evaluated_vertices': len(mesh.vertices)}
        id_attr, check_attr = (mesh.attributes.get(name) for name in names)
        if (id_attr is None or check_attr is None or id_attr.domain != 'POINT'
                or check_attr.domain != 'POINT' or id_attr.data_type != 'FLOAT'
                or check_attr.data_type != 'FLOAT_VECTOR'):
            return {'safe': False, 'reason': 'IDENTITY_ATTRIBUTES_REMOVED', 'vertices': count}
        ids = np.empty(count, dtype=np.float32)
        actual = np.empty((count, 3), dtype=np.float32)
        id_attr.data.foreach_get('value', ids)
        check_attr.data.foreach_get('vector', actual.reshape(-1))
        valid = (np.isfinite(ids).all() and np.all(ids == np.floor(ids))
                 and np.all(ids >= 0) and np.all(ids < count))
        mapping = ids.astype(np.int64) if valid else None
        valid = bool(valid and np.array_equal(np.sort(mapping), np.arange(count))
                     and np.array_equal(actual, check[mapping]))
        return {'safe': valid, 'reason': 'ONE_TO_ONE' if valid else 'INTERPOLATED_OR_DUPLICATE_IDS',
                'vertices': count, 'evaluated_vertices': len(mesh.vertices)}
    finally:
        if evaluated is not None:
            evaluated.to_mesh_clear()
        for name in names:
            attribute = obj.data.attributes.get(name)
            if attribute is not None:
                obj.data.attributes.remove(attribute)
        if names:
            obj.data.update()
            context.view_layer.update()


def _subdivision_paint_uv(context, obj, reference_mesh):
    """Inherit broad paint islands from a temporary cage, preserving source data.

    Only UV values are returned. Geometry, corner normals and authored UV layers
    of the final snapshot always come from the original evaluated object.
    """
    visible = [modifier for modifier in obj.modifiers if modifier.show_viewport]
    if not visible or any(modifier.type != 'SUBSURF' for modifier in visible):
        return None
    temporary = None
    temporary_mesh = None
    evaluated = None
    try:
        temporary = obj.copy()
        temporary_mesh = obj.data.copy()
        temporary.data = temporary_mesh
        temporary.name = 'NNT_PaintUVCage_' + uuid.uuid4().hex
        context.scene.collection.objects.link(temporary)
        states = [(modifier, modifier.show_viewport) for modifier in temporary.modifiers]
        for modifier, _enabled in states:
            modifier.show_viewport = False
        context.view_layer.update()
        result = paint_uv.ensure_paint_uv(context, temporary)
        for modifier, enabled in states:
            modifier.show_viewport = enabled
            if enabled:
                # Linear interpolation keeps island edges coincident and avoids
                # UV smoothing overlaps at cage seams. Authored UV is NOT copied.
                modifier.uv_smooth = 'NONE'
        context.view_layer.update()
        depsgraph = context.evaluated_depsgraph_get()
        evaluated = temporary.evaluated_get(depsgraph)
        candidate = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
        for attr, prop, width, dtype in (
                ('loops', 'vertex_index', 1, np.int32),
                ('polygons', 'loop_start', 1, np.int32),
                ('polygons', 'loop_total', 1, np.int32)):
            source_collection = getattr(reference_mesh, attr)
            candidate_collection = getattr(candidate, attr)
            if len(source_collection) != len(candidate_collection):
                return None
            first = np.empty(len(source_collection)*width, dtype=dtype)
            second = np.empty_like(first)
            source_collection.foreach_get(prop, first)
            candidate_collection.foreach_get(prop, second)
            if not np.array_equal(first, second):
                return None
        if len(candidate.vertices) != len(reference_mesh.vertices):
            return None
        first = np.empty(len(reference_mesh.vertices)*3, dtype=np.float32)
        second = np.empty_like(first)
        reference_mesh.vertices.foreach_get('co', first)
        candidate.vertices.foreach_get('co', second)
        tolerance = 8 * np.finfo(np.float32).eps * max(1., float(np.max(np.abs(first))))
        if not np.allclose(first, second, rtol=0., atol=tolerance):
            return None
        layer = candidate.uv_layers.get(result['name'])
        if layer is None or not paint_uv.inspect_uv(candidate, layer)['valid']:
            return None
        values = np.empty(len(candidate.loops)*2, dtype=np.float32)
        layer.data.foreach_get('uv', values)
        return values
    except (RuntimeError, ValueError):
        # The ordinary evaluated-mesh repair remains available for cages that
        # cannot produce a valid inherited atlas. Never accept invalid UVs.
        return None
    finally:
        if evaluated is not None:
            evaluated.to_mesh_clear()
        if temporary is not None:
            bpy.data.objects.remove(temporary, do_unlink=True)
        if temporary_mesh is not None and temporary_mesh.users == 0:
            bpy.data.meshes.remove(temporary_mesh)
        context.view_layer.update()


def prepare_target(context, obj, *, preserve_authored_uv=False):
    """Return the original, or a validated standalone modifier-result snapshot.

    Native GFN atlases deliberately collapse non-face UVs; their authored UV is
    also the coordinate system for source normals and nose profile masks. Never
    repair/repack it as if it were an arbitrary mesh paint UV.

    Source objects, meshes, materials, modifier stacks and visibility are never
    changed. Existing matching snapshots retain their independent paint UV.
    """
    if obj is None or obj.type != 'MESH':
        raise ValueError('请选择网格作为绘制目标。')
    obj = source_object(obj)
    if not any(modifier.show_viewport for modifier in obj.modifiers):
        return obj
    if obj.mode == 'EDIT':
        obj.update_from_editmode()
    identity = probe_vertex_identity(context, obj)
    depsgraph = context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    try:
        state = paint_uv.inspect_uv(mesh)
        if (state['valid'] or preserve_authored_uv) and identity['safe']:
            return obj
        if not mesh.polygons:
            raise ValueError('修改器结果没有可绘制的面。')
        fingerprint = geometry_fingerprint(obj, mesh)
        source_library = obj.library.filepath if obj.library else ''
        for candidate in context.scene.objects:
            if (candidate.type == 'MESH' and candidate.get(OWNED_KEY) == VERSION
                    and candidate.get(SOURCE_KEY) == obj.name
                    and candidate.get(SOURCE_LIBRARY_KEY, '') == source_library
                    and candidate.get(SOURCE_MESH_KEY) == obj.data.name
                    and candidate.get(FINGERPRINT_KEY) == fingerprint
                    and not candidate.modifiers
                    and bool(candidate.get(AUTHORED_UV_KEY, False)) == bool(preserve_authored_uv)
                    and (preserve_authored_uv or paint_uv.inspect_uv(candidate.data)['valid'])):
                return candidate
        snapshot_mesh = None
        snapshot = None
        try:
            snapshot_mesh = bpy.data.meshes.new_from_object(evaluated,
                preserve_all_data_layers=True, depsgraph=depsgraph)
            snapshot_mesh.name = obj.data.name + '_NormalPaint'
            snapshot = bpy.data.objects.new(obj.name + '_NormalPaint', snapshot_mesh)
            context.scene.collection.objects.link(snapshot)
            snapshot.matrix_world = obj.matrix_world.copy()
            snapshot.hide_render = True
            snapshot[OWNED_KEY] = VERSION
            snapshot[SOURCE_KEY] = obj.name
            snapshot[SOURCE_MESH_KEY] = obj.data.name
            snapshot[SOURCE_LIBRARY_KEY] = source_library
            snapshot[SOURCE_POINTER_KEY] = str(obj.as_pointer())
            snapshot[FINGERPRINT_KEY] = fingerprint
            snapshot[AUTHORED_UV_KEY] = bool(preserve_authored_uv)
            snapshot['nose_normal_paint_source_uv_issue'] = state['reason']
            snapshot['nose_normal_paint_source_identity_issue'] = identity['reason']
            # Only copy classification/material-restore state. Authored GFN
            # materials stay native; adapted models must stay adapted.
            for key in ('nose_normal_preview_materials', 'nose_normal_gfn_adapted'):
                if key in obj:
                    snapshot[key] = obj[key]
            context.view_layer.update()
            if preserve_authored_uv:
                if snapshot.data.uv_layers.active is None:
                    raise RuntimeError('原生 GFN 模型缺少材质所需的 UV。')
                snapshot['nose_normal_paint_uv'] = snapshot.data.uv_layers.active.name
            else:
                inherited_uv = None
                if not state['valid']:
                    inherited_uv = _subdivision_paint_uv(context, obj, snapshot_mesh)
                if inherited_uv is not None:
                    active = snapshot_mesh.uv_layers.active
                    render = next((layer.name for layer in snapshot_mesh.uv_layers
                                   if layer.active_render), '')
                    snapshot[paint_uv.ORIGINAL_KEY] = active.name if active else ''
                    snapshot[paint_uv.ORIGINAL_RENDER_KEY] = render
                    layer = snapshot_mesh.uv_layers.new(name=paint_uv.PAINT_UV, do_init=False)
                    layer.data.foreach_set('uv', inherited_uv)
                    snapshot_mesh.uv_layers.active = layer
                    if render:
                        snapshot_mesh.uv_layers[render].active_render = True
                    snapshot['nose_normal_paint_subdivision_uv'] = 1
                result = paint_uv.ensure_paint_uv(context, snapshot)
                snapshot['nose_normal_paint_uv'] = result['name']
                if not paint_uv.inspect_uv(snapshot.data)['valid']:
                    raise RuntimeError('修改器绘制副本的UV检查失败。')
            return snapshot
        except Exception:
            # Only remove the resources created by this exact invocation.
            if snapshot is not None:
                bpy.data.objects.remove(snapshot, do_unlink=True)
            if snapshot_mesh is not None and snapshot_mesh.users == 0:
                bpy.data.meshes.remove(snapshot_mesh)
            raise
    finally:
        evaluated.to_mesh_clear()
