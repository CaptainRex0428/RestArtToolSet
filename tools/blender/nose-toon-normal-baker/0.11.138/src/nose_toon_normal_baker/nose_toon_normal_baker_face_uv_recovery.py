"""Recover an unused, fragmented helper atlas without altering authored data.

This is deliberately not a paint migration operation. Any evidence of a saved
canvas or edited guides keeps the original mapping intact. A candidate mesh is
committed only after both exact UV validation and anatomical guide placement.
"""
import json
import math
from array import array

import bpy

from . import nose_toon_normal_baker_paint_uv as paint_uv
from . import nose_toon_normal_baker_face_guides as guides

BACKUP_KEY = 'nose_normal_paint_uv_backups_v86'
RECOVERY_KEY = 'nose_normal_face_uv_recovery_v86'
_STATE_KEYS = (
    'nose_normal_face_guides_v75', 'nose_normal_face_guides_backups_v75',
    'nose_normal_face_bilateral_v76', 'nose_normal_common_guides_v71',
    'NoseToon_GroomRevision',
)
_FIELD_NAMES = ('NoseToon_GroomDirection', 'NoseToon_GroomWeight')
_IMAGE_PREFIX = 'Nose_Toon_Normal_Detail_'


def backup_names(obj):
    """Retained helper layers, excluded from the authored-UV default choice."""
    try:
        value = json.loads(obj.get(BACKUP_KEY, '[]'))
        return [name for name in value if isinstance(name, str)] if isinstance(value, list) else []
    except (ValueError, TypeError):
        return []


def _has_editable_state(context, obj):
    # Conservative even for zero-filled fields: their mere presence means a
    # session has owned this mesh and may have undo/persistence data elsewhere.
    if context.scene.get('nose_normal_detail_paint_active', False):
        return True
    if any(key in obj for key in _STATE_KEYS):
        return True
    if any(obj.data.attributes.get(name) is not None for name in _FIELD_NAMES):
        return True
    if any(child.type == 'CURVE' for child in obj.children):
        return True
    owner = str(obj.get('nose_normal_paint_asset_id', ''))
    for image in bpy.data.images:
        image_owner = str(image.get('nose_normal_paint_asset_id', ''))
        if owner and image_owner == owner:
            return True
        # Canonical canvases may have been saved before owner metadata was
        # written. Archived canvases for other targets do not block recovery.
        if (image.name.startswith(_IMAGE_PREFIX) and '__' not in image.name
                and not image.name.startswith(_IMAGE_PREFIX + 'Neutral_')):
            return True
    return False


def _pack(context, obj):
    """Pack only the active candidate layer, restoring selection and visibility."""
    mesh = obj.data
    active = context.view_layer.objects.active
    selected = tuple(context.selected_objects)
    selections = [tuple(item.select for item in items)
                  for items in (mesh.vertices, mesh.edges, mesh.polygons)]
    hidden = (obj.hide_get(), obj.hide_viewport, obj.hide_select)
    try:
        for other in selected:
            other.select_set(False)
        obj.hide_viewport = False
        obj.hide_select = False
        obj.hide_set(False)
        obj.select_set(True)
        context.view_layer.objects.active = obj
        with context.temp_override(object=obj, active_object=obj,
                selected_objects=[obj], selected_editable_objects=[obj]):
            bpy.ops.object.mode_set(mode='EDIT')
            bpy.ops.mesh.select_all(action='SELECT')
            bpy.ops.uv.select_all(action='SELECT')
            bpy.ops.uv.pack_islands(udim_source='ACTIVE_UDIM', rotate=True,
                scale=True, merge_overlap=False, margin_method='FRACTION',
                margin=.003, rotate_method='CARDINAL', shape_method='AABB')
            bpy.ops.object.mode_set(mode='OBJECT')
    finally:
        if obj.mode != 'OBJECT':
            bpy.ops.object.mode_set(mode='OBJECT')
        for items, values in zip((mesh.vertices, mesh.edges, mesh.polygons), selections):
            for item, value in zip(items, values):
                item.select = value
        for other in tuple(context.selected_objects):
            other.select_set(False)
        for other in selected:
            other.select_set(True)
        obj.hide_set(hidden[0])
        obj.hide_viewport, obj.hide_select = hidden[1:]
        context.view_layer.objects.active = active
        context.view_layer.update()


def _new_helper(context, obj, source_name):
    """Retain authored large charts; isolate only actual intersecting polygons."""
    mesh = obj.data
    source = mesh.uv_layers[source_name]
    values = array('f', [0.]) * (len(mesh.loops)*2)
    source.data.foreach_get('uv', values)
    layer = mesh.uv_layers.new(name=paint_uv.PAINT_UV, do_init=False)
    name = layer.name
    layer.data.foreach_set('uv', values)
    mesh.uv_layers.active = layer
    mesh.calc_loop_triangles()
    paint_uv._repair_collapsed_polygons(mesh, layer)
    for attempt in range(3):
        _pack(context, obj)
        layer = mesh.uv_layers[name]
        check = paint_uv.inspect_uv(mesh, layer, all_overlaps=True)
        if check['valid']:
            obj[paint_uv.PAINT_KEY] = name
            return
        if check['reason'] != 'overlapping_uv':
            break
        conflicts = sorted({mesh.loop_triangles[index].polygon_index
            for pair in check.get('overlaps', ()) for index in pair})
        self_crossing = {mesh.loop_triangles[first].polygon_index
            for first, second in check.get('overlaps', ())
            if mesh.loop_triangles[first].polygon_index == mesh.loop_triangles[second].polygon_index}
        # A widespread defective authored atlas needs an explicit new unwrap,
        # not thousands of isolated patches masquerading as a repaired face.
        if not conflicts or len(conflicts) > max(32, len(mesh.polygons)*.10):
            break
        for number, polygon_index in enumerate(conflicts):
            polygon = mesh.polygons[polygon_index]
            for corner, index in enumerate(polygon.loop_indices):
                if polygon_index in self_crossing:
                    # A bow-tie authored polygon cannot be fixed by moving its
                    # island. Give only that polygon a convex loop embedding;
                    # topology and Blender's original triangulation stay intact.
                    angle = 2.*math.pi*corner/polygon.loop_total
                    layer.data[index].uv = (10.+number*2.+.05*math.cos(angle),
                                            10.+.05*math.sin(angle))
                else:
                    layer.data[index].uv.x += 10. + number*2.
                    layer.data[index].uv.y += 10.
    raise ValueError('原脸部 UV 无法安全整理为连续绘制面片，已保留原 UV。')


def recover(context, obj, landmarks=None):
    """Return a validated guide plan, or None when recovery is not safe/applicable.

    Call only after ordinary face placement failed for a UV/surface reason.
    No artist pixels are transferred or discarded. Exceptions during candidate
    construction/validation restore the exact original mesh and UV properties.
    """
    if obj is None or obj.type != 'MESH' or obj.mode != 'OBJECT':
        return None
    mesh = obj.data
    active = mesh.uv_layers.active
    helper_name = str(obj.get(paint_uv.PAINT_KEY, ''))
    source_name = str(obj.get(paint_uv.ORIGINAL_KEY, ''))
    if (active is None or active.name != helper_name or not helper_name
            or source_name == helper_name or mesh.uv_layers.get(source_name) is None
            or len(mesh.uv_layers) >= 8 or _has_editable_state(context, obj)):
        return None
    if obj.get(RECOVERY_KEY):
        return None

    keys = (paint_uv.ORIGINAL_KEY, paint_uv.ORIGINAL_RENDER_KEY,
            paint_uv.PAINT_KEY, BACKUP_KEY, RECOVERY_KEY)
    old_props = {key: obj.get(key) for key in keys}
    old_render = next((layer.name for layer in mesh.uv_layers if layer.active_render), '')
    candidate = mesh.copy()
    committed = False
    try:
        obj.data = candidate
        candidate.uv_layers.active = candidate.uv_layers[source_name]
        context.view_layer.update()
        _new_helper(context, obj, source_name)
        if old_render:
            candidate.uv_layers[old_render].active_render = True
        candidate.update()
        context.view_layer.update()
        check = paint_uv.inspect_uv(candidate)
        if not check['valid']:
            raise ValueError('恢复的脸部绘制 UV 验证失败：' + str(check['reason']))
        plan = guides.prepare(obj, landmarks=landmarks, redetect=True)
        names = backup_names(obj)
        if helper_name not in names:
            names.append(helper_name)
        obj[BACKUP_KEY] = json.dumps(names, ensure_ascii=False)
        obj[RECOVERY_KEY] = json.dumps(dict(source=source_name, previous=helper_name,
            current=candidate.uv_layers.active.name, version=1), ensure_ascii=False)
        committed = True
        return plan
    finally:
        if not committed:
            obj.data = mesh
            for key, value in old_props.items():
                if value is None:
                    obj.pop(key, None)
                else:
                    obj[key] = value
            if candidate.users == 0:
                bpy.data.meshes.remove(candidate)
            context.view_layer.update()
