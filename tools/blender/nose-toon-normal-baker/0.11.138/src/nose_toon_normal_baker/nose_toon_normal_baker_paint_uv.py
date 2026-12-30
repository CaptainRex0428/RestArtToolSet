"""Create a dedicated, non-overlapping paint UV once when entering a session.

The authored UV layer is retained byte-for-byte. No stroke-path dependency.
"""
import math
import bpy
from array import array

PAINT_UV = 'NoseNormal_PaintUV'
ORIGINAL_KEY = 'nose_normal_paint_original_uv'
ORIGINAL_RENDER_KEY = 'nose_normal_paint_original_render_uv'
PAINT_KEY = 'nose_normal_paint_uv'


def _cross(a, b, c):
    return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])


def _intersection_area(first, second):
    """Convex clipping: shared vertices/edges have zero intersection area."""
    polygon = list(first)
    sign = 1.0 if _cross(*second) > 0 else -1.0
    for a, b in zip(second, second[1:]+second[:1]):
        output = []
        if not polygon:
            return 0.0
        previous = polygon[-1]
        previous_d = sign * _cross(a, b, previous)
        for current in polygon:
            current_d = sign * _cross(a, b, current)
            if (current_d >= 0) != (previous_d >= 0):
                ratio = previous_d / (previous_d-current_d)
                output.append((previous[0]+ratio*(current[0]-previous[0]),
                               previous[1]+ratio*(current[1]-previous[1])))
            if current_d >= 0:
                output.append(current)
            previous, previous_d = current, current_d
        polygon = output
    return abs(sum(a[0]*b[1]-a[1]*b[0]
                   for a, b in zip(polygon, polygon[1:]+polygon[:1]))) * .5


def inspect_uv(mesh, layer=None, *, all_overlaps=False):
    """Exact triangle overlap after AABB spatial-bin broad phase."""
    layer = layer or mesh.uv_layers.active
    if layer is None:
        return {'valid': False, 'reason': 'missing_uv', 'degenerate': 0, 'overlap': None}
    if not mesh.polygons or not mesh.loops:
        return {'valid': False, 'reason': 'empty_mesh', 'degenerate': 0, 'overlap': None}
    mesh.calc_loop_triangles()
    triangles = []
    degenerate = 0
    outside = False
    for tri in mesh.loop_triangles:
        uv = tuple(tuple(float(x) for x in layer.data[index].uv) for index in tri.loops)
        if any(not math.isfinite(x) for point in uv for x in point):
            return {'valid': False, 'reason': 'nonfinite_uv', 'degenerate': 0, 'overlap': None}
        outside |= any(x < -1.e-6 or x > 1.+1.e-6 for point in uv for x in point)
        area = abs(_cross(*uv))*.5
        if area <= 1.e-12:
            # Degenerate geometry cannot be made paintable by unwrapping.
            vertices = [mesh.vertices[i].co for i in tri.vertices]
            if (vertices[1]-vertices[0]).cross(vertices[2]-vertices[0]).length_squared > 1.e-24:
                degenerate += 1
            continue
        bounds = (min(p[0] for p in uv), min(p[1] for p in uv),
                  max(p[0] for p in uv), max(p[1] for p in uv))
        triangles.append((uv, bounds, area, int(tri.index)))
    if degenerate or outside:
        return {'valid': False, 'reason': 'degenerate_uv' if degenerate else 'outside_unit_square',
                'degenerate': degenerate, 'overlap': None}
    bins = {}
    overlaps = []
    resolution = min(128, max(8, int(math.sqrt(max(1, len(triangles))))))
    for index, (uv, bounds, area, triangle_id) in enumerate(triangles):
        x0, y0, x1, y1 = (max(0, min(resolution-1, int(value*resolution))) for value in bounds)
        candidates = set()
        for y in range(y0, y1+1):
            for x in range(x0, x1+1):
                candidates.update(bins.get((x, y), ()))
        for other_index in candidates:
            other_uv, other_bounds, other_area, other_id = triangles[other_index]
            if (min(bounds[2], other_bounds[2]) <= max(bounds[0], other_bounds[0])
                    or min(bounds[3], other_bounds[3]) <= max(bounds[1], other_bounds[1])):
                continue
            overlap = _intersection_area(uv, other_uv)
            if overlap > max(1.e-12, min(area, other_area)*1.e-7):
                result = {'valid': False, 'reason': 'overlapping_uv', 'degenerate': 0,
                          'overlap': [other_id, triangle_id], 'overlap_area': overlap}
                if not all_overlaps:
                    return result
                overlaps.append([other_id, triangle_id])
        for y in range(y0, y1+1):
            for x in range(x0, x1+1):
                bins.setdefault((x, y), []).append(index)
    if overlaps:
        result['overlaps'] = overlaps
        return result
    return {'valid': True, 'reason': 'valid', 'degenerate': 0, 'overlap': None}


def _repair_collapsed_polygons(mesh, layer):
    """Unwrap only collapsed authored polygons in the copied helper layer."""
    polygons = set()
    for tri in mesh.loop_triangles:
        uv = tuple(tuple(layer.data[index].uv) for index in tri.loops)
        longest=max((a[0]-b[0])**2+(a[1]-b[1])**2 for a,b in zip(uv,uv[1:]+uv[:1]))
        # Nearly collinear authored UVs can collapse under float32 packing
        # even if their original absolute area just clears inspect_uv's limit.
        if abs(_cross(*uv)) > max(2.e-12,longest*1.e-5):
            continue
        a,b,c = (mesh.vertices[index].co for index in tri.vertices)
        if (b-a).cross(c-a).length_squared > 1.e-24:
            polygons.add(tri.polygon_index)
    for number,index in enumerate(sorted(polygons)):
        polygon=mesh.polygons[index]
        points=[mesh.vertices[i].co.copy() for i in polygon.vertices]
        origin=points[0]
        tangent=max((point-origin for point in points), key=lambda v:v.length_squared).normalized()
        normal=max((tangent.cross(point-origin) for point in points),key=lambda v:v.length_squared).normalized()
        up=normal.cross(tangent)
        extent=max((point-origin).length for point in points)
        # Separate these repaired faces from their old collapsed island. They
        # will be packed normally; no geometry or authored UV is modified.
        for loop,point in zip(polygon.loop_indices,points):
            delta=point-origin
            layer.data[loop].uv=(delta.dot(tangent)/extent*.02+10.+number,
                                 delta.dot(up)/extent*.02+10.)


def ensure_paint_uv(context, obj):
    if obj is None or obj.type != 'MESH' or not obj.data.polygons:
        raise ValueError('请选择包含面的网格作为绘制目标。')
    if obj.mode == 'EDIT':
        obj.update_from_editmode()
    mesh = obj.data
    current = mesh.uv_layers.active
    check = inspect_uv(mesh, current)
    if check['valid']:
        return {'name': current.name, 'created': False, 'reason': 'valid',
                'original_uv': obj.get(ORIGINAL_KEY, current.name),
                'original_render_uv': obj.get(ORIGINAL_RENDER_KEY, next((u.name for u in mesh.uv_layers if u.active_render), current.name))}
    old_mesh = mesh
    old_active_name = current.name if current else ''
    old_render_name = next((u.name for u in mesh.uv_layers if u.active_render), old_active_name)
    old_properties = {key: obj.get(key) for key in (ORIGINAL_KEY, ORIGINAL_RENDER_KEY, PAINT_KEY)}
    view_layer = context.view_layer
    view_layer.update()
    if obj.name not in view_layer.objects:
        raise ValueError('目标不在当前视图层中，请先启用目标所在集合。')
    active = view_layer.objects.active
    selected = tuple(context.selected_objects)
    old_mode = active.mode if active is not None else 'OBJECT'
    old_hidden = obj.hide_get(view_layer=view_layer)
    flags = (obj.hide_viewport, obj.hide_render, obj.hide_select)
    target_selected = obj.select_get(view_layer=view_layer)
    space = getattr(context, 'space_data', None)
    isolated = space is not None and space.type == 'VIEW_3D' and space.local_view is not None
    local_member = obj.local_view_get(space) if isolated else False
    created_layer = None
    created_name = None
    copied = False
    selection = None
    success = False
    try:
        if active is not None and active.mode != 'OBJECT':
            bpy.ops.object.mode_set(mode='OBJECT')
        if mesh.users > 1:
            mesh = mesh.copy()
            obj.data = mesh
            copied = True
        selection = tuple(tuple(item.select for item in collection)
                          for collection in (mesh.vertices, mesh.edges, mesh.polygons))
        for other in selected:
            other.select_set(False)
        obj.hide_viewport = False
        obj.hide_render = False
        obj.hide_select = False
        obj.hide_set(False, view_layer=view_layer)
        if isolated:
            obj.local_view_set(space, True)
        obj.select_set(True)
        view_layer.objects.active = obj
        created_layer = mesh.uv_layers.new(name=PAINT_UV, do_init=False)
        created_name = created_layer.name
        mesh.uv_layers.active = created_layer
        if old_render_name in mesh.uv_layers:
            mesh.uv_layers[old_render_name].active_render = True
        else:
            created_layer.active_render = True
        view_layer.update()
        verified = {'valid': False}
        if old_active_name in mesh.uv_layers and check['reason'] in ('overlapping_uv', 'outside_unit_square', 'degenerate_uv'):
            # Joined FBX heads often keep excellent continuous face UVs while
            # eyes, lashes and teeth overlap in that same atlas. Repack copies
            # of their existing islands first: projecting the entire head again
            # can split a cheek and make valid anatomical guides impossible.
            # This changes ONLY the new helper layer. The exact overlap check
            # below still rejects self-overlapping islands before falling back.
            values = array('f', [0.]) * (len(mesh.loops)*2)
            mesh.uv_layers[old_active_name].data.foreach_get('uv', values)
            created_layer.data.foreach_set('uv', values)
            if check['reason']=='degenerate_uv':
                _repair_collapsed_polygons(mesh,created_layer)
            with context.temp_override(object=obj, active_object=obj,
                    selected_objects=[obj], selected_editable_objects=[obj]):
                bpy.ops.object.mode_set(mode='EDIT')
                bpy.ops.mesh.select_all(action='SELECT')
                bpy.ops.uv.select_all(action='SELECT')
                bpy.ops.uv.pack_islands(udim_source='ACTIVE_UDIM', rotate=True,
                    scale=True, merge_overlap=False, margin_method='FRACTION', margin=.003,
                    rotate_method='CARDINAL', shape_method='AABB')
                bpy.ops.object.mode_set(mode='OBJECT')
            created_layer = mesh.uv_layers[created_name]
            verified = inspect_uv(mesh, created_layer)
        if not verified['valid']:
            with context.temp_override(object=obj, active_object=obj,
                    selected_objects=[obj], selected_editable_objects=[obj]):
                bpy.ops.object.mode_set(mode='EDIT')
                bpy.ops.mesh.select_all(action='SELECT')
                result = bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=.02,
                    area_weight=0., correct_aspect=False, scale_to_bounds=True)
                bpy.ops.object.mode_set(mode='OBJECT')
            if 'FINISHED' not in result:
                raise RuntimeError('无法为目标生成独立绘制UV。')
            created_layer = mesh.uv_layers[created_name]
            verified = inspect_uv(mesh, created_layer)
        if not verified['valid'] and verified['reason'] == 'overlapping_uv':
            # Keep large continuous projection islands. Only faces involved in
            # true intersections become separate islands before repacking.
            details = inspect_uv(mesh, created_layer, all_overlaps=True)
            conflicts = {mesh.loop_triangles[index].polygon_index
                         for pair in details.get('overlaps', ()) for index in pair}
            for number, polygon_index in enumerate(sorted(conflicts)):
                offset_x = .01317 * (number+1)
                offset_y = .01711 * (number+1)
                for loop_index in mesh.polygons[polygon_index].loop_indices:
                    created_layer.data[loop_index].uv.x += offset_x
                    created_layer.data[loop_index].uv.y += offset_y
            with context.temp_override(object=obj, active_object=obj,
                    selected_objects=[obj], selected_editable_objects=[obj]):
                bpy.ops.object.mode_set(mode='EDIT')
                bpy.ops.mesh.select_all(action='SELECT')
                bpy.ops.uv.select_all(action='SELECT')
                bpy.ops.uv.pack_islands(udim_source='ACTIVE_UDIM', rotate=True,
                    scale=True, merge_overlap=False, margin_method='FRACTION', margin=.003,
                    rotate_method='CARDINAL', shape_method='AABB')
                bpy.ops.object.mode_set(mode='OBJECT')
            created_layer = mesh.uv_layers[created_name]
            verified = inspect_uv(mesh, created_layer)
        for angle in (45, 30, 20, 10, 1):
            if verified['valid']:
                break
            # A remaining self-intersection may need a different projection.
            # Try broader groups first rather than fragmenting every face.
            with context.temp_override(object=obj, active_object=obj,
                    selected_objects=[obj], selected_editable_objects=[obj]):
                bpy.ops.object.mode_set(mode='EDIT')
                bpy.ops.mesh.select_all(action='SELECT')
                bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=.01,
                    area_weight=0., correct_aspect=False, scale_to_bounds=True)
                bpy.ops.object.mode_set(mode='OBJECT')
            created_layer = mesh.uv_layers[created_name]
            verified = inspect_uv(mesh, created_layer)
        if not verified['valid']:
            # Coincident modifier-generated faces can share the same projection
            # even at a one-degree limit. Pack each face independently without
            # changing source topology, UV layers, materials or corner normals.
            with context.temp_override(object=obj, active_object=obj,
                    selected_objects=[obj], selected_editable_objects=[obj]):
                bpy.ops.object.mode_set(mode='EDIT')
                bpy.ops.mesh.select_all(action='SELECT')
                bpy.ops.uv.lightmap_pack(PREF_CONTEXT='ALL_FACES',
                    PREF_PACK_IN_ONE=True, PREF_NEW_UVLAYER=False,
                    PREF_BOX_DIV=12, PREF_MARGIN_DIV=.1)
                bpy.ops.object.mode_set(mode='OBJECT')
            created_layer = mesh.uv_layers[created_name]
            verified = inspect_uv(mesh, created_layer)
        if not verified['valid']:
            raise RuntimeError('绘制UV检查失败：'+repr(verified))
        obj[ORIGINAL_KEY] = old_properties[ORIGINAL_KEY] if old_properties[ORIGINAL_KEY] is not None else old_active_name
        obj[ORIGINAL_RENDER_KEY] = old_properties[ORIGINAL_RENDER_KEY] if old_properties[ORIGINAL_RENDER_KEY] is not None else old_render_name
        obj[PAINT_KEY] = created_layer.name
        success = True
        return {'name': created_layer.name, 'created': True, 'reason': check['reason'],
                'original_uv': obj[ORIGINAL_KEY], 'original_render_uv': obj[ORIGINAL_RENDER_KEY]}
    finally:
        if obj.mode != 'OBJECT':
            try:
                bpy.ops.object.mode_set(mode='OBJECT')
            except RuntimeError:
                pass
        if selection is not None:
            for collection, values in zip((mesh.vertices, mesh.edges, mesh.polygons), selection):
                for item, value in zip(collection, values):
                    item.select = value
        if not success:
            if copied:
                obj.data = old_mesh
                if mesh.users == 0:
                    bpy.data.meshes.remove(mesh)
                mesh = old_mesh
            elif created_name is not None:
                failed_layer = mesh.uv_layers.get(created_name)
                if failed_layer is not None:
                    mesh.uv_layers.remove(failed_layer)
                if old_active_name in mesh.uv_layers:
                    mesh.uv_layers.active = mesh.uv_layers[old_active_name]
                if old_render_name in mesh.uv_layers:
                    mesh.uv_layers[old_render_name].active_render = True
            for key, value in old_properties.items():
                if value is None:
                    obj.pop(key, None)
                else:
                    obj[key] = value
        for other in tuple(context.selected_objects):
            other.select_set(False)
        for other in selected:
            other.select_set(True)
        obj.select_set(target_selected, view_layer=view_layer)
        if isolated:
            obj.local_view_set(space, local_member)
        obj.hide_set(old_hidden, view_layer=view_layer)
        obj.hide_viewport, obj.hide_render, obj.hide_select = flags
        view_layer.objects.active = active
        view_layer.update()
        if active is not None and old_mode != 'OBJECT':
            try:
                bpy.ops.object.mode_set(mode=old_mode)
            except RuntimeError:
                pass
