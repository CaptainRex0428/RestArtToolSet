from __future__ import annotations

_previous_generation_shutdown = globals().get(
    "_shutdown_all_normal_detail_paint_sessions"
)
if callable(_previous_generation_shutdown):
    try:
        _previous_generation_shutdown()
    except Exception:
        pass

bl_info = {
    "name": "Nose Toon Normal Baker",
    "author": "OpenAI Codex",
    "version": (0, 11, 138),
    "blender": (4, 5, 0),
    "location": "View3D > Sidebar > Nose Normal",
    "description": "Bake nose-side toon normal patches merged with mesh/custom normals or an existing GFN normal image.",
    "category": "Object",
}

import importlib
import sys
import hashlib
import uuid
import json
import math
import os
import time
from pathlib import Path
from typing import NamedTuple

try:
    import numpy as _np
except ImportError:
    _np = None

import bmesh
import bpy
from bpy_extras import view3d_utils
from bpy.app.handlers import persistent
from mathutils import Euler, Vector
try:
    from mathutils.bvhtree import BVHTree as _NormalDetailBVHTree
except ImportError:
    _NormalDetailBVHTree = None
from mathutils.geometry import interpolate_bezier
from bpy.props import (
    IntProperty,
    BoolProperty,
    EnumProperty,
    FloatProperty,
    PointerProperty,
    StringProperty,
)
from bpy.types import Operator, Panel, PropertyGroup


OWNED_TIMER_REGISTRY_KEY = "nose_toon_normal_baker_owned_timers"
OWNED_CLASS_REGISTRY_KEY = "nose_toon_normal_baker_owned_classes"


def _owned_timer_identity(callback):
    return (
        f"{getattr(callback, '__module__', '')}."
        f"{getattr(callback, '__name__', '')}"
    )


def _owned_timer_registry():
    registry = bpy.app.driver_namespace.get(OWNED_TIMER_REGISTRY_KEY)
    if not isinstance(registry, dict):
        registry = {}
        bpy.app.driver_namespace[OWNED_TIMER_REGISTRY_KEY] = registry
    return registry


def _register_owned_timer(callback, *, first_interval):
    registry = _owned_timer_registry()
    identity = _owned_timer_identity(callback)
    previous = registry.get(identity)
    if previous is not None and previous is not callback:
        if bpy.app.timers.is_registered(previous):
            bpy.app.timers.unregister(previous)
    if not bpy.app.timers.is_registered(callback):
        bpy.app.timers.register(callback, first_interval=first_interval)
    registry[identity] = callback
    return callback


def _unregister_owned_timers():
    registry = bpy.app.driver_namespace.pop(OWNED_TIMER_REGISTRY_KEY, {})
    seen = set()
    for callback in tuple(registry.values()) if isinstance(registry, dict) else ():
        pointer = id(callback)
        if pointer in seen:
            continue
        seen.add(pointer)
        if bpy.app.timers.is_registered(callback):
            bpy.app.timers.unregister(callback)


def _unregister_owned_classes():
    registered = bpy.app.driver_namespace.pop(OWNED_CLASS_REGISTRY_KEY, ())
    for registered_class in reversed(tuple(registered)):
        try:
            bpy.utils.unregister_class(registered_class)
        except (RuntimeError, ValueError):
            pass

try:
    from . import nose_toon_normal_baker_core as _core
    from . import nose_toon_normal_baker_anatomy as _anatomy
    from . import nose_toon_normal_baker_detail_paint as _detail
    from . import nose_toon_normal_baker_eye_sync as _eye_sync
    from . import nose_toon_normal_baker_gpu_paint as _gpu_paint
    from . import nose_toon_normal_baker_gpu_sdf as _gpu_sdf
    from . import nose_toon_normal_baker_mesh as _mesh_bake
    from . import nose_toon_normal_baker_profile as _profile
    from . import nose_toon_normal_baker_sdf as _sdf
    from . import nose_toon_normal_baker_gfn_adapt as _gfn_adapt
except ImportError:
    import nose_toon_normal_baker_core as _core  # type: ignore
    import nose_toon_normal_baker_anatomy as _anatomy  # type: ignore
    import nose_toon_normal_baker_detail_paint as _detail  # type: ignore
    import nose_toon_normal_baker_eye_sync as _eye_sync  # type: ignore
    import nose_toon_normal_baker_gpu_paint as _gpu_paint  # type: ignore
    import nose_toon_normal_baker_gpu_sdf as _gpu_sdf  # type: ignore
    import nose_toon_normal_baker_mesh as _mesh_bake  # type: ignore
    import nose_toon_normal_baker_profile as _profile  # type: ignore
    import nose_toon_normal_baker_sdf as _sdf  # type: ignore
    import nose_toon_normal_baker_gfn_adapt as _gfn_adapt  # type: ignore

_core = importlib.reload(_core)
_anatomy = importlib.reload(_anatomy)
_detail = importlib.reload(_detail)
_eye_sync = importlib.reload(_eye_sync)
_gpu_paint.clear_shader_cache()
# These lazily imported helpers can survive an addon update in sys.modules.
# Reload dependencies first, after the old paint sessions have shut down, so
# a new dispatcher cannot retain an old screen-atlas API or shader cache.
for _surface_module_name in ("nose_toon_normal_baker_screen_surface", "nose_toon_normal_baker_normal_surface"):
    _surface_module = sys.modules.get(__name__ + '.' + _surface_module_name)
    if _surface_module is not None:
        importlib.reload(_surface_module)
_gpu_paint = importlib.reload(_gpu_paint)
_gpu_sdf.clear_shader_cache()
_gpu_sdf = importlib.reload(_gpu_sdf)
_mesh_bake = importlib.reload(_mesh_bake)
_profile = importlib.reload(_profile)
_sdf = importlib.reload(_sdf)
_gfn_adapt = importlib.reload(_gfn_adapt)
BakeSettings = _core.BakeSettings
generate_normal_pixels = _core.generate_normal_pixels
pixels_to_float_buffer = _core.pixels_to_float_buffer
primary_mask_value = _core.primary_mask_value
mirrored_mask_value = _core.mirrored_mask_value
mix_normal = _core.mix_normal
lerp_normal = _core.lerp_normal
blend_normals = _core.blend_normals
normalize = _core.normalize
bake_mesh_base_normal_vectors = _mesh_bake.bake_mesh_base_normal_vectors
bake_mesh_normal_data = _mesh_bake.bake_mesh_normal_data
bake_mesh_surface_data = _mesh_bake.bake_mesh_surface_data
bake_mesh_anatomy_surface_data = _mesh_bake.bake_mesh_anatomy_surface_data
tangent_vectors_to_object = _mesh_bake.tangent_vectors_to_object
tangent_vectors_to_world = _mesh_bake.tangent_vectors_to_world
object_vectors_to_tangent = _mesh_bake.object_vectors_to_tangent
generate_normal_vectors = _core.generate_normal_vectors
encode_normal = _core.encode_normal
additive_toon_shadow_value = _core.additive_toon_shadow_value
rembrandt_patch_side_gate = _core.rembrandt_patch_side_gate


def active_mesh(context):
    obj = context.object
    if obj and obj.type == "MESH":
        return obj
    return None


def mesh_object_poll(_self, obj):
    return obj is not None and obj.type == "MESH"


def light_object_poll(_self, obj):
    return obj is not None and obj.type == "LIGHT"


def bake_target_mesh(context, settings):
    obj = settings.target_mesh
    if obj and obj.type == "MESH":
        return obj
    return active_mesh(context)


def selected_uv_bounds(obj):
    mesh = obj.data
    if obj.mode == "EDIT":
        return selected_uv_bounds_from_edit_mesh(mesh)

    return selected_uv_bounds_from_object_mesh(mesh)


def selected_uv_bounds_from_edit_mesh(mesh):
    bm = bmesh.from_edit_mesh(mesh)
    uv_layer = bm.loops.layers.uv.active
    if uv_layer is None:
        raise ValueError("Active mesh has no UV map.")

    u_values = []
    v_values = []
    selected_faces = [face for face in bm.faces if face.select]

    if selected_faces:
        for face in selected_faces:
            for loop in face.loops:
                uv = loop[uv_layer].uv
                u_values.append(float(uv.x))
                v_values.append(float(uv.y))
    else:
        selected_verts = {vert for vert in bm.verts if vert.select}
        for face in bm.faces:
            for loop in face.loops:
                if loop.vert in selected_verts:
                    uv = loop[uv_layer].uv
                    u_values.append(float(uv.x))
                    v_values.append(float(uv.y))

    if not u_values:
        raise ValueError("Select nose faces or vertices before picking UV bounds.")

    return min(u_values), max(u_values), min(v_values), max(v_values)


def selected_uv_bounds_from_object_mesh(mesh):
    uv_layer = mesh.uv_layers.active
    if uv_layer is None:
        raise ValueError("Active mesh has no UV map.")

    u_values = []
    v_values = []
    for poly in mesh.polygons:
        if not poly.select:
            continue
        for loop_index in poly.loop_indices:
            uv = uv_layer.data[loop_index].uv
            u_values.append(float(uv.x))
            v_values.append(float(uv.y))

    if not u_values:
        selected_vertex_indices = {vertex.index for vertex in mesh.vertices if vertex.select}
        for loop in mesh.loops:
            if loop.vertex_index in selected_vertex_indices:
                uv = uv_layer.data[loop.index].uv
                u_values.append(float(uv.x))
                v_values.append(float(uv.y))

    if not u_values:
        raise ValueError("Select nose faces or vertices before picking UV bounds.")

    return min(u_values), max(u_values), min(v_values), max(v_values)



def selected_uv_samples(obj):
    mesh = obj.data
    if obj.mode == "EDIT":
        return selected_uv_samples_from_edit_mesh(mesh)
    return selected_uv_samples_from_object_mesh(mesh)


def selected_uv_samples_from_edit_mesh(mesh):
    bm = bmesh.from_edit_mesh(mesh)
    uv_layer = bm.loops.layers.uv.active
    if uv_layer is None:
        raise ValueError("Active mesh has no UV map.")

    samples = []
    selected_faces = [face for face in bm.faces if face.select]
    if selected_faces:
        for face in selected_faces:
            for loop in face.loops:
                uv = loop[uv_layer].uv
                samples.append((float(uv.x), float(uv.y), loop.vert.co.copy()))
    else:
        selected_verts = {vert for vert in bm.verts if vert.select}
        for face in bm.faces:
            for loop in face.loops:
                if loop.vert in selected_verts:
                    uv = loop[uv_layer].uv
                    samples.append((float(uv.x), float(uv.y), loop.vert.co.copy()))

    if not samples:
        raise ValueError("Select at least three UV points before picking a closed region.")
    return samples


def selected_uv_samples_from_object_mesh(mesh):
    uv_layer = mesh.uv_layers.active
    if uv_layer is None:
        raise ValueError("Active mesh has no UV map.")

    samples = []
    for poly in mesh.polygons:
        if not poly.select:
            continue
        for loop_index in poly.loop_indices:
            loop = mesh.loops[loop_index]
            uv = uv_layer.data[loop_index].uv
            samples.append((float(uv.x), float(uv.y), mesh.vertices[loop.vertex_index].co.copy()))

    if not samples:
        selected_vertex_indices = {vertex.index for vertex in mesh.vertices if vertex.select}
        for loop in mesh.loops:
            if loop.vertex_index in selected_vertex_indices:
                uv = uv_layer.data[loop.index].uv
                samples.append((float(uv.x), float(uv.y), mesh.vertices[loop.vertex_index].co.copy()))

    if not samples:
        raise ValueError("Select at least three UV points before picking a closed region.")
    return samples


def convex_hull_uv(points):
    unique = sorted({(round(float(u), 6), round(float(v), 6)) for u, v in points})
    if len(unique) < 3:
        raise ValueError("Select at least three different UV points before picking a closed region.")

    def cross(origin, a, b):
        return (a[0] - origin[0]) * (b[1] - origin[1]) - (a[1] - origin[1]) * (b[0] - origin[0])

    lower = []
    for point in unique:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], point) <= 0.0:
            lower.pop()
        lower.append(point)

    upper = []
    for point in reversed(unique):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], point) <= 0.0:
            upper.pop()
        upper.append(point)

    hull = lower[:-1] + upper[:-1]
    if len(hull) < 3:
        raise ValueError("Selected UVs do not form a closed region.")
    return hull


def padded_uv_region(points, padding):
    padding = max(1.0, float(padding))
    center_u = sum(point[0] for point in points) / len(points)
    center_v = sum(point[1] for point in points) / len(points)
    return tuple((center_u + (u - center_u) * padding, center_v + (v - center_v) * padding) for u, v in points)


def selected_uv_region(obj, padding=1.0):
    samples = selected_uv_samples(obj)
    hull = convex_hull_uv((u, v) for u, v, _co in samples)
    return padded_uv_region(hull, padding)


def selected_region_outline_points(obj):
    samples = selected_uv_samples(obj)
    hull = convex_hull_uv((u, v) for u, v, _co in samples)
    outline = []
    for u, v in hull:
        nearest = min(samples, key=lambda sample: (sample[0] - u) * (sample[0] - u) + (sample[1] - v) * (sample[1] - v))
        outline.append(nearest[2].copy())
    return outline

def padded_local_region_points(points, padding):
    padding = max(1.0, float(padding))
    if len(points) < 3 or padding == 1.0:
        return tuple(point.copy() for point in points)
    center = Vector((0.0, 0.0, 0.0))
    for point in points:
        center += point
    center /= len(points)
    return tuple(center + (point - center) * padding for point in points)


def default_rembrandt_curve_uv_region(settings):
    center_u = float(settings.center_u)
    center_v = float(settings.center_v)
    scale_u = max(float(settings.scale_u), 0.001)
    scale_v = max(float(settings.scale_v), 0.001)
    angle = math.radians(float(settings.rotation_degrees))
    cos_a = math.cos(angle)
    sin_a = math.sin(angle)
    points = []
    local_points = [
        (-0.95, 0.62),
        (-0.28, 0.88),
        (0.58, 0.52),
        (0.98, -0.02),
        (0.70, -0.58),
        (0.04, -0.92),
        (-0.66, -0.70),
        (-1.00, -0.14),
    ]
    for local_u, local_v in local_points:
        u = center_u + (local_u * cos_a - local_v * sin_a) * scale_u
        v = center_v + (local_u * sin_a + local_v * cos_a) * scale_v
        points.append((u, v))
    return tuple(points)

def custom_region_to_json(points):
    return json.dumps([[round(float(u), 6), round(float(v), 6)] for u, v in points], separators=(",", ":"))


def custom_region_points(settings):
    raw = getattr(settings, "custom_region_json", "")
    if not getattr(settings, "use_custom_region", False) or not raw:
        return None
    try:
        data = json.loads(raw)
    except (TypeError, ValueError, json.JSONDecodeError):
        return None
    if not isinstance(data, (list, tuple)):
        return None
    points = []
    for item in data:
        if not isinstance(item, (list, tuple)) or len(item) != 2:
            return None
        try:
            point = (float(item[0]), float(item[1]))
        except (TypeError, ValueError, OverflowError):
            return None
        if not all(math.isfinite(value) for value in point):
            return None
        points.append(point)
    return tuple(points) if len(points) >= 3 else None


REGION_OUTLINE_OBJECT_NAME = "Nose_Normal_Picked_Region_Outline"
MIRRORED_REGION_OUTLINE_OBJECT_NAME = "Nose_Normal_Mirrored_Region_Outline"
CHEEK_PROFILE_OBJECT_NAME = "Nose_Normal_Cheek_Convex_Profile"
MIRRORED_CHEEK_PROFILE_OBJECT_NAME = "Nose_Normal_Mirrored_Cheek_Convex_Profile"
ZERO_HEIGHT_RING_OBJECT_NAME = "Nose_Normal_Cheek_Zero_Height_Ring"
MIRRORED_ZERO_HEIGHT_RING_OBJECT_NAME = "Nose_Normal_Mirrored_Cheek_Zero_Height_Ring"
CHEEK_PROFILE_DEPTH_ANCHORS_KEY = "nose_normal_cheek_profile_depth_anchors"
ANATOMY_GUIDE_GROUP_NAME = "NoseToon_AnatomyGuide"
NORMAL_DETAIL_IMAGE_NAME = "Nose_Toon_Normal_Detail_Height"
NORMAL_DETAIL_NORMAL_IMAGE_NAME = "Nose_Toon_Normal_Detail_Normal"
NORMAL_DETAIL_LIVE_PROXY_IMAGE_NAME = "Nose_Toon_Normal_Detail_Live_Preview"
NORMAL_DETAIL_LIVE_PROXY_RESOLUTION = 256
NORMAL_DETAIL_FREEZE_IMAGE_NAME = "Nose_Toon_Normal_Detail_Freeze"
NORMAL_DETAIL_TEXTURE_NODE_NAME = "NoseNormal_DetailHeight_Canvas"
NORMAL_DETAIL_WORKSPACE_NAME = "Nose Toon Single View"
NORMAL_DETAIL_COMPOSED_IMAGE_NAME = "Nose_Toon_Normal_Detail_Composed"
NORMAL_DETAIL_BASE_IMAGE_NAME = "Nose_Toon_Normal_Detail_Base"
NORMAL_DETAIL_HEIGHT_PREVIEW_IMAGE_NAME = "Nose_Toon_Normal_Detail_Height_Preview"
NORMAL_DETAIL_NEUTRAL_NORMAL_IMAGE_NAME = "Nose_Toon_Normal_Detail_Neutral_Normal"
NORMAL_DETAIL_NEUTRAL_HEIGHT_IMAGE_NAME = "Nose_Toon_Normal_Detail_Neutral_Height"
NORMAL_DETAIL_PREVIEW_OBJECT_TAG = "nose_normal_detail_preview_object"
NORMAL_DETAIL_PREVIEW_SOURCE_TAG = "nose_normal_detail_preview_source"
NORMAL_DETAIL_PREVIEW_ROLE_TAG = "nose_normal_detail_preview_role"
NORMAL_DETAIL_REFERENCE_AMPLITUDE_KEY = "nose_normal_detail_reference_amplitude"
NORMAL_DETAIL_REFERENCE_DEPTH_KEY = "nose_normal_detail_reference_depth"
NORMAL_DETAIL_SURFACE_TRANSFORM_KEY = "nose_normal_detail_surface_transform"
NORMAL_DETAIL_BASE_TEXTURE_NODE_NAME = "NoseNormal_LiveBase_Texture"
NORMAL_DETAIL_DIRECT_TEXTURE_NODE_NAME = "NoseNormal_LiveDetail_Texture"
NORMAL_DETAIL_DEPTH_FACTOR_NODE_NAME = "NoseNormal_LiveDetail_DepthFactor"
EYE_SYNC_PREVIEW_IMAGE_NAME = "Nose_Normal_Eye_SDF_Preview"
EYE_SYNC_PREVIEW_MATERIAL_PREFIX = "Nose Normal Eye Sync Preview"
EYE_SYNC_PREVIEW_RASTER_MAX = 256
NORMAL_DETAIL_LAYOUT_VERSION = 3
REGION_CURVE_COLOR = (1.0, 0.90, 0.0, 1.0)
PROFILE_CURVE_COLOR = (1.0, 0.0, 0.83, 1.0)
MIRRORED_CURVE_COLOR = (0.0, 0.90, 1.0, 1.0)
ZERO_HEIGHT_CURVE_COLOR = (0.22, 1.0, 0.08, 1.0)
NORMAL_DETAIL_INTERACTIVE_PREVIEW_INTERVAL = 1.0 / 30.0
NORMAL_DETAIL_GENERAL_INTERACTIVE_INTERVAL = 0.05
NORMAL_DETAIL_GPU_BRUSH_EVENT_INTERVAL = 1.0 / 120.0
NORMAL_DETAIL_CPU_BRUSH_EVENT_INTERVAL = 1.0 / 60.0
NORMAL_DETAIL_BRUSH_EVENT_INTERVAL = NORMAL_DETAIL_CPU_BRUSH_EVENT_INTERVAL
NORMAL_DETAIL_GPU_STAMP_SPACING_FACTOR = 0.16
NORMAL_DETAIL_GPU_SDF_TARGET_HZ = 30.0
NORMAL_DETAIL_GPU_SDF_SCHEDULER_HZ = 31.0
NORMAL_DETAIL_GPU_SDF_INTERVAL = 1.0 / NORMAL_DETAIL_GPU_SDF_SCHEDULER_HZ
NORMAL_DETAIL_HEAD_SAFETY_INTERVAL = 0.5
NORMAL_DETAIL_STROKE_PREVIEW_INTERVAL = 1.0 / 20.0


def _normal_detail_brush_event_interval(runtime_backend):
    if str(runtime_backend).upper() == "GPU_COMPUTE":
        return NORMAL_DETAIL_GPU_BRUSH_EVENT_INTERVAL
    return NORMAL_DETAIL_CPU_BRUSH_EVENT_INTERVAL


def _normal_detail_perf_values(samples, now=None):
    now = time.monotonic() if now is None else float(now)
    recent = [sample for sample in samples if now - float(sample[0]) <= 2.0]
    if not recent:
        return recent, 0.0, 0.0
    durations = sorted(float(sample[1]) for sample in recent)
    percentile_index = max(0, int(math.ceil(len(durations) * 0.95)) - 1)
    elapsed = max(0.0, float(recent[-1][0]) - float(recent[0][0]))
    completed = sum(
        max(1, int(sample[2])) if len(sample) > 2 else 1
        for sample in recent[1:]
    )
    rate = completed / elapsed if elapsed > 1.0e-6 else 0.0
    return recent, rate, durations[percentile_index]


def _normal_detail_stroke_screen_samples(
    previous,
    current,
    *,
    spacing,
    max_samples=32,
):
    current = (float(current[0]), float(current[1]))
    if previous is None:
        return (current,)
    previous = (float(previous[0]), float(previous[1]))
    distance = math.hypot(
        current[0] - previous[0],
        current[1] - previous[1],
    )
    count = max(1, int(math.ceil(distance / max(1.0, float(spacing)))))
    count = min(count, max(1, int(max_samples)))
    return tuple(
        (
            previous[0] + (current[0] - previous[0]) * index / count,
            previous[1] + (current[1] - previous[1]) * index / count,
        )
        for index in range(1, count + 1)
    )


def _normal_detail_surface_stroke_samples(state, current, *, spacing):
    """Carry distance between input events so event rate cannot stack stamps."""
    current = tuple(map(float, current))
    spacing = max(1.0, float(spacing))
    if state is None:
        return (current,), (current, 0.0)
    previous, carried = state
    dx, dy = current[0] - previous[0], current[1] - previous[1]
    distance = math.hypot(dx, dy)
    if distance <= 1.e-10:
        return (), state
    carried = min(max(0.0, float(carried)), spacing)
    first = spacing - carried
    count = max(0, int(math.floor((distance - first + 1.e-9) / spacing)) + 1)
    samples = tuple((previous[0] + dx * (first + i * spacing) / distance,
                     previous[1] + dy * (first + i * spacing) / distance)
                    for i in range(count))
    remainder = max(0.0, carried + distance - count * spacing)
    return samples, (current, remainder)


NORMAL_DETAIL_BRUSH_CURSOR_COLORS = {
    "RAISE": (0.15, 1.0, 0.15, 1.0),
    "LOWER": (1.0, 0.12, 0.04, 1.0),
    "SMOOTH": (1.0, 0.85, 0.05, 1.0),
    "RESTORE": (0.0, 0.9, 1.0, 1.0),
    "DRAG": (1.0, 0.2, 0.75, 1.0),
    "FLATTEN": (0.35, 1.0, 0.65, 1.0),
    "TILT": (0.9, 0.35, 1.0, 1.0),
    "RIDGE": (0.25, 1.0, 0.25, 1.0),
    "GROOVE": (1.0, 0.18, 0.05, 1.0),
    "PINCH": (1.0, 0.55, 0.05, 1.0),
    "EXPAND": (0.1, 0.75, 1.0, 1.0),
    "MATCH_NORMAL": (0.2, 1.0, 0.8, 1.0),
    "EDGE_SOFTEN": (0.65, 0.9, 1.0, 1.0),
    "EDGE_SHARPEN": (1.0, 0.35, 0.1, 1.0),
    "CLONE": (0.75, 0.45, 1.0, 1.0),
    "TOON_PUSH": (1.0, 0.95, 0.0, 1.0),
    "SMEAR": (0.15, 1.0, 0.15, 1.0),
    "RELAX": (0.15, 1.0, 0.15, 1.0),
    "AMPLIFY": (0.15, 1.0, 0.15, 1.0),
    "ATTENUATE": (0.15, 1.0, 0.15, 1.0),
    "TWIST": (0.15, 1.0, 0.15, 1.0),
    "PLANE": (0.15, 1.0, 0.15, 1.0),
    "FREEZE_MASK": (0.0, 1.0, 0.35, 1.0),
}


class NormalDetailWorkbenchRefreshPlan(NamedTuple):
    image_modes: tuple[str, ...]
    update_eyes: bool


def normal_detail_workbench_refresh_plan(settings, interactive=False):
    mode = str(getattr(settings, "normal_detail_preview_mode", "COMPOSED_NORMAL"))
    if mode not in {"COMPOSED_NORMAL", "DETAIL_HEIGHT"}:
        mode = "COMPOSED_NORMAL"
    scene = getattr(bpy.context, "scene", None)
    paint_active = bool(scene is not None and scene.get("nose_normal_detail_paint_active", False))
    return NormalDetailWorkbenchRefreshPlan(
        image_modes=(mode,),
        update_eyes=not bool(interactive),
    )


def normal_detail_should_encode_feedback_pixels(settings, interactive=False, detail_paint_active=False):
    if not bool(interactive):
        return True
    if not bool(detail_paint_active):
        return False
    plan = normal_detail_workbench_refresh_plan(settings, interactive=True)
    return bool(plan.image_modes)

def normal_detail_safe_tool_for_mode(mode):
    return "builtin.brush" if str(mode) == "PAINT_TEXTURE" else "builtin.select_box"


def sanitize_normal_detail_workspace_tools(workspace):
    if workspace is None:
        return False
    for mode in ("OBJECT", "EDIT_MESH", "PAINT_TEXTURE"):
        tool_id = normal_detail_safe_tool_for_mode(mode)
        tool = workspace.tools.from_space_view3d_mode(mode, create=True)
        tool.idname = tool_id
        tool.idname_fallback = tool_id
    return True


def active_uv_map_name(obj):
    mesh = getattr(obj, "data", None)
    uv_layers = getattr(mesh, "uv_layers", None)
    if uv_layers is None:
        return ""
    active = getattr(uv_layers, "active", None)
    return active.name if active is not None else ""


def bind_texture_to_uv_map(material, texture, uv_map_name, node_name):
    if material is None or texture is None or not uv_map_name:
        return False
    node_tree = getattr(material, "node_tree", None)
    if node_tree is None:
        return False
    vector_input = texture.inputs.get("Vector")
    if vector_input is None:
        return False
    nodes = node_tree.nodes
    links = node_tree.links
    uv_node = nodes.get(node_name)
    if uv_node is None:
        uv_node = nodes.new("ShaderNodeUVMap")
        uv_node.name = node_name
        uv_node.label = "Preview UV Map"
    uv_node.uv_map = uv_map_name
    for link in list(vector_input.links):
        links.remove(link)
    links.new(uv_node.outputs["UV"], vector_input)
    return True


def normal_detail_preview_rnm(base_rgba, detail_rgba, depth_factor):
    base = normalize(tuple(float(value) * 2.0 - 1.0 for value in base_rgba[:3]))
    detail = normalize(tuple(float(value) * 2.0 - 1.0 for value in detail_rgba[:3]))
    scaled_detail = normalize(
        (
            detail[0] * max(0.0, float(depth_factor)),
            detail[1] * max(0.0, float(depth_factor)),
            detail[2],
        )
    )
    return _profile.reoriented_normal_blend(base, scaled_detail)


def _normal_detail_live_preview_factor(settings=None, direct_image=None):
    if settings is None:
        scene = getattr(bpy.context, "scene", None)
        settings = getattr(scene, "nose_toon_normal_settings", None)
    direct_image = direct_image or bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    if settings is None or direct_image is None:
        return 1.0
    if bool(direct_image.get("nose_normal_gfn_adapted_base", False)):
        # The imported GFN face is the base of this image, not paint detail.
        # Scaling the whole texture would erase the face when depth is zero.
        return 1.0
    return _normal_detail_depth_factor(settings, direct_image)


def _build_normal_detail_live_preview_nodes(material):
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    nodes.clear()

    def vector_node(name, operation, location):
        node = nodes.new("ShaderNodeVectorMath")
        node.name = name
        node.operation = operation
        node.location = location
        return node

    base_texture = nodes.new("ShaderNodeTexImage")
    base_texture.name = NORMAL_DETAIL_BASE_TEXTURE_NODE_NAME
    base_texture.location = (-1180, 220)
    direct_texture = nodes.new("ShaderNodeTexImage")
    direct_texture.name = NORMAL_DETAIL_DIRECT_TEXTURE_NODE_NAME
    direct_texture.location = (-1180, -260)
    depth_factor = nodes.new("ShaderNodeValue")
    depth_factor.name = NORMAL_DETAIL_DEPTH_FACTOR_NODE_NAME
    depth_factor.location = (-900, -520)

    base_multiply = vector_node("NoseNormal_Base_DecodeMultiply", "MULTIPLY", (-900, 220))
    base_multiply.inputs[1].default_value = (2.0, 2.0, 2.0)
    base_add = vector_node("NoseNormal_Base_DecodeAdd", "ADD", (-700, 220))
    base_add.inputs[1].default_value = (-1.0, -1.0, -1.0)
    base_normalize = vector_node("NoseNormal_Base_Normalize", "NORMALIZE", (-500, 220))

    detail_multiply = vector_node("NoseNormal_Detail_DecodeMultiply", "MULTIPLY", (-900, -180))
    detail_multiply.inputs[1].default_value = (2.0, 2.0, 2.0)
    detail_add = vector_node("NoseNormal_Detail_DecodeAdd", "ADD", (-700, -180))
    detail_add.inputs[1].default_value = (-1.0, -1.0, -1.0)
    detail_normalize = vector_node("NoseNormal_Detail_Normalize", "NORMALIZE", (-500, -180))
    detail_separate = nodes.new("ShaderNodeSeparateXYZ")
    detail_separate.name = "NoseNormal_Detail_Separate"
    detail_separate.location = (-300, -180)
    detail_x = nodes.new("ShaderNodeMath")
    detail_x.name = "NoseNormal_Detail_ScaleX"
    detail_x.operation = "MULTIPLY"
    detail_x.location = (-100, -120)
    detail_y = nodes.new("ShaderNodeMath")
    detail_y.name = "NoseNormal_Detail_ScaleY"
    detail_y.operation = "MULTIPLY"
    detail_y.location = (-100, -220)
    detail_combine = nodes.new("ShaderNodeCombineXYZ")
    detail_combine.name = "NoseNormal_Detail_Combine"
    detail_combine.location = (100, -180)
    scaled_detail = vector_node("NoseNormal_Detail_ScaledNormalize", "NORMALIZE", (300, -180))
    adjusted_detail = vector_node("NoseNormal_RNM_AdjustDetail", "MULTIPLY", (500, -180))
    adjusted_detail.inputs[1].default_value = (-1.0, -1.0, 1.0)

    tangent = vector_node("NoseNormal_RNM_Tangent", "ADD", (-100, 220))
    tangent.inputs[1].default_value = (0.0, 0.0, 1.0)
    tangent_separate = nodes.new("ShaderNodeSeparateXYZ")
    tangent_separate.name = "NoseNormal_RNM_TangentSeparate"
    tangent_separate.location = (100, 300)
    tangent_z = nodes.new("ShaderNodeMath")
    tangent_z.name = "NoseNormal_RNM_TangentZ"
    tangent_z.operation = "MAXIMUM"
    tangent_z.inputs[1].default_value = 1.0e-8
    tangent_z.location = (300, 300)
    dot_product = vector_node("NoseNormal_RNM_Dot", "DOT_PRODUCT", (700, 80))
    scale = nodes.new("ShaderNodeMath")
    scale.name = "NoseNormal_RNM_Scale"
    scale.operation = "DIVIDE"
    scale.location = (900, 100)
    tangent_scale = vector_node("NoseNormal_RNM_TangentScale", "SCALE", (1100, 180))
    subtract = vector_node("NoseNormal_RNM_Subtract", "SUBTRACT", (1300, 100))
    result_normalize = vector_node("NoseNormal_RNM_Normalize", "NORMALIZE", (1500, 100))
    encode_multiply = vector_node("NoseNormal_RNM_EncodeMultiply", "MULTIPLY", (1700, 100))
    encode_multiply.inputs[1].default_value = (0.5, 0.5, 0.5)
    encode_add = vector_node("NoseNormal_RNM_EncodeAdd", "ADD", (1900, 100))
    encode_add.inputs[1].default_value = (0.5, 0.5, 0.5)
    emission = nodes.new("ShaderNodeEmission")
    emission.name = "NoseNormal_ComposedPreview_Emission"
    emission.location = (2110, 100)
    output = nodes.new("ShaderNodeOutputMaterial")
    output.name = "Material Output"
    output.location = (2320, 100)

    links.new(base_texture.outputs["Color"], base_multiply.inputs[0])
    links.new(base_multiply.outputs["Vector"], base_add.inputs[0])
    links.new(base_add.outputs["Vector"], base_normalize.inputs[0])
    links.new(direct_texture.outputs["Color"], detail_multiply.inputs[0])
    links.new(detail_multiply.outputs["Vector"], detail_add.inputs[0])
    links.new(detail_add.outputs["Vector"], detail_normalize.inputs[0])
    links.new(detail_normalize.outputs["Vector"], detail_separate.inputs[0])
    links.new(detail_separate.outputs["X"], detail_x.inputs[0])
    links.new(detail_separate.outputs["Y"], detail_y.inputs[0])
    links.new(depth_factor.outputs[0], detail_x.inputs[1])
    links.new(depth_factor.outputs[0], detail_y.inputs[1])
    links.new(detail_x.outputs[0], detail_combine.inputs["X"])
    links.new(detail_y.outputs[0], detail_combine.inputs["Y"])
    links.new(detail_separate.outputs["Z"], detail_combine.inputs["Z"])
    links.new(detail_combine.outputs[0], scaled_detail.inputs[0])
    links.new(scaled_detail.outputs["Vector"], adjusted_detail.inputs[0])
    links.new(base_normalize.outputs["Vector"], tangent.inputs[0])
    links.new(tangent.outputs["Vector"], tangent_separate.inputs[0])
    links.new(tangent_separate.outputs["Z"], tangent_z.inputs[0])
    links.new(tangent.outputs["Vector"], dot_product.inputs[0])
    links.new(adjusted_detail.outputs["Vector"], dot_product.inputs[1])
    links.new(dot_product.outputs["Value"], scale.inputs[0])
    links.new(tangent_z.outputs[0], scale.inputs[1])
    links.new(tangent.outputs["Vector"], tangent_scale.inputs[0])
    links.new(scale.outputs[0], tangent_scale.inputs["Scale"])
    links.new(tangent_scale.outputs["Vector"], subtract.inputs[0])
    links.new(adjusted_detail.outputs["Vector"], subtract.inputs[1])
    links.new(subtract.outputs["Vector"], result_normalize.inputs[0])
    links.new(result_normalize.outputs["Vector"], encode_multiply.inputs[0])
    links.new(encode_multiply.outputs["Vector"], encode_add.inputs[0])
    links.new(encode_add.outputs["Vector"], emission.inputs["Color"])
    links.new(emission.outputs["Emission"], output.inputs["Surface"])
    material["nose_normal_detail_live_rnm"] = 1


def _normal_detail_preview_material(image, role, uv_map_name=""):
    material_name = f"Nose Normal Detail {role.title()} Preview"
    material = bpy.data.materials.get(material_name)
    if material is None:
        material = bpy.data.materials.new(material_name)
    material.use_nodes = True
    material.diffuse_color = (0.5, 0.5, 1.0, 1.0)
    material[NORMAL_DETAIL_PREVIEW_OBJECT_TAG] = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    direct_image = bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    live_composed = (
        str(role).upper() == "HEAD"
        and image.name == NORMAL_DETAIL_BASE_IMAGE_NAME
        and direct_image is not None
    )
    if live_composed:
        if (
            not bool(material.get("nose_normal_detail_live_rnm", False))
            or nodes.get(NORMAL_DETAIL_BASE_TEXTURE_NODE_NAME) is None
            or nodes.get(NORMAL_DETAIL_DIRECT_TEXTURE_NODE_NAME) is None
        ):
            _build_normal_detail_live_preview_nodes(material)
        base_texture = nodes[NORMAL_DETAIL_BASE_TEXTURE_NODE_NAME]
        direct_texture = nodes[NORMAL_DETAIL_DIRECT_TEXTURE_NODE_NAME]
        base_texture.image = image
        direct_texture.image = direct_image
        base_texture.interpolation = "Linear"
        direct_texture.interpolation = "Linear"
        bind_texture_to_uv_map(
            material,
            base_texture,
            uv_map_name,
            "NoseNormal_LivePreview_UVMap",
        )
        bind_texture_to_uv_map(
            material,
            direct_texture,
            uv_map_name,
            "NoseNormal_LivePreview_UVMap",
        )
        nodes[NORMAL_DETAIL_DEPTH_FACTOR_NODE_NAME].outputs[0].default_value = (
            _normal_detail_live_preview_factor(direct_image=direct_image)
        )
        return material

    texture = nodes.get("NoseNormal_ComposedPreview_Texture")
    emission = nodes.get("NoseNormal_ComposedPreview_Emission")
    output = nodes.get("Material Output")
    if (
        texture is None
        or emission is None
        or output is None
        or bool(material.get("nose_normal_detail_live_rnm", False))
    ):
        nodes.clear()
        material["nose_normal_detail_live_rnm"] = 0
        texture = nodes.new("ShaderNodeTexImage")
        texture.name = "NoseNormal_ComposedPreview_Texture"
        emission = nodes.new("ShaderNodeEmission")
        emission.name = "NoseNormal_ComposedPreview_Emission"
        output = nodes.new("ShaderNodeOutputMaterial")
        output.name = "Material Output"
        links.new(texture.outputs["Color"], emission.inputs["Color"])
        links.new(emission.outputs["Emission"], output.inputs["Surface"])
    texture.image = image
    texture.interpolation = "Linear"
    bind_texture_to_uv_map(material, texture, uv_map_name, "NoseNormal_ComposedPreview_UVMap")
    return material

def normal_detail_preview_objects(scene=None):
    data = getattr(bpy, "data", None)
    data_objects = getattr(data, "objects", None)
    if data_objects is None:
        return ()
    objects = []
    for obj in data_objects:
        if not bool(obj.get(NORMAL_DETAIL_PREVIEW_OBJECT_TAG, False)):
            continue
        if scene is not None and obj.name not in scene.objects:
            continue
        objects.append(obj)
    return tuple(objects)


_normal_detail_preview_lookup = {}


def normal_detail_preview_object_for_source(scene, source_obj, role="HEAD"):
    if scene is None or source_obj is None:
        return None
    role = str(role).upper()
    key = (scene.as_pointer(), source_obj.as_pointer(), role)
    candidate = _normal_detail_preview_lookup.get(key)
    if candidate is not None:
        try:
            if (candidate.name in scene.objects
                    and candidate.get(NORMAL_DETAIL_PREVIEW_OBJECT_TAG, False)
                    and candidate.get(NORMAL_DETAIL_PREVIEW_SOURCE_TAG, "") == source_obj.name
                    and candidate.get(NORMAL_DETAIL_PREVIEW_ROLE_TAG, "") == role):
                return candidate
        except ReferenceError:
            pass
        _normal_detail_preview_lookup.pop(key, None)
    candidate = next((item for item in normal_detail_preview_objects(scene)
        if item.get(NORMAL_DETAIL_PREVIEW_SOURCE_TAG, "") == source_obj.name
        and item.get(NORMAL_DETAIL_PREVIEW_ROLE_TAG, "") == role), None)
    if candidate is not None:
        if len(_normal_detail_preview_lookup) > 32:
            _normal_detail_preview_lookup.clear()
        _normal_detail_preview_lookup[key] = candidate
    return candidate


def remove_normal_detail_preview_objects(scene=None):
    _normal_detail_preview_lookup.clear()
    data = getattr(bpy, "data", None)
    data_objects = getattr(data, "objects", None)
    data_materials = getattr(data, "materials", None)
    data_meshes = getattr(data, "meshes", None)
    if data_objects is None or data_materials is None or data_meshes is None:
        return 0
    removed = 0
    for obj in list(normal_detail_preview_objects(scene)):
        mesh = obj.data if obj.type == "MESH" else None
        data_objects.remove(obj, do_unlink=True)
        if mesh is not None and mesh.users == 0:
            data_meshes.remove(mesh)
        removed += 1
    for material in list(data_materials):
        if bool(material.get(NORMAL_DETAIL_PREVIEW_OBJECT_TAG, False)) and material.users == 0:
            data_materials.remove(material)
    return removed


def _normal_detail_evaluated_preview_mesh(source_obj):
    try:
        depsgraph = bpy.context.evaluated_depsgraph_get()
        evaluated = source_obj.evaluated_get(depsgraph)
        mesh = bpy.data.meshes.new_from_object(
            evaluated,
            preserve_all_data_layers=True,
            depsgraph=depsgraph,
        )
        if mesh is not None and len(mesh.vertices) > 0:
            return mesh
    except (AttributeError, ReferenceError, RuntimeError, TypeError, ValueError):
        pass
    return source_obj.data.copy()


def ensure_normal_detail_preview_object(scene, source_obj, image, *, role="HEAD"):
    if scene is None or source_obj is None or source_obj.type != "MESH" or image is None:
        return None
    role = str(role).upper()
    preview = next(
        (
            candidate
            for candidate in normal_detail_preview_objects(scene)
            if candidate.get(NORMAL_DETAIL_PREVIEW_SOURCE_TAG, "") == source_obj.name
            and candidate.get(NORMAL_DETAIL_PREVIEW_ROLE_TAG, "") == role
        ),
        None,
    )
    needs_static_snapshot = preview is None or not bool(
        preview.get("nose_normal_detail_static_snapshot", False)
    )
    if preview is None:
        preview = source_obj.copy()
        preview.name = f"Nose_Normal_Detail_{role.title()}_Preview"
        scene.collection.objects.link(preview)
        for key in ("nose_normal_preview_materials", "nose_normal_preview_object"):
            if key in preview:
                del preview[key]
        preview[NORMAL_DETAIL_PREVIEW_OBJECT_TAG] = True
        preview[NORMAL_DETAIL_PREVIEW_SOURCE_TAG] = source_obj.name
        preview[NORMAL_DETAIL_PREVIEW_ROLE_TAG] = role
    if needs_static_snapshot:
        old_mesh = preview.data
        preview.data = _normal_detail_evaluated_preview_mesh(source_obj)
        if old_mesh is not source_obj.data and old_mesh.users == 0:
            bpy.data.meshes.remove(old_mesh)
        preview.modifiers.clear()
        preview.constraints.clear()
        preview.parent = None
        preview.animation_data_clear()
        preview["nose_normal_detail_static_snapshot"] = True
    preview.matrix_world = source_obj.matrix_world.copy()
    preview.hide_render = True
    preview.hide_select = True
    preview.show_in_front = False
    preview.display_type = "TEXTURED"
    if hasattr(preview, "show_wire"):
        preview.show_wire = False
    if hasattr(preview, "show_all_edges"):
        preview.show_all_edges = False
    material = _normal_detail_preview_material(image, role, active_uv_map_name(source_obj))
    if len(preview.data.materials) != 1 or preview.data.materials[0] != material:
        preview.data.materials.clear()
        preview.data.materials.append(material)
        for polygon in preview.data.polygons:
            polygon.material_index = 0
    return preview


class NormalDetailHeadSafetyStatus(NamedTuple):
    ok: bool
    reason: str
    preview: object | None


def normal_detail_head_target(context, settings):
    scene = getattr(context, "scene", None)
    if scene is None:
        return None

    def is_named_head_candidate(obj):
        return (
            obj is not None
            and getattr(obj, "type", "MESH") == "MESH"
            and not str(getattr(obj, "name", "")).lower().startswith("eyes")
        )

    try:
        candidate = _anatomy_target(context, settings)
    except AttributeError:
        candidate = None
    try:
        eyes = eye_sync_object(settings, scene)
    except AttributeError:
        eyes = None

    def is_head_candidate(obj):
        return is_named_head_candidate(obj) and obj is not eyes

    return candidate if is_head_candidate(candidate) else None


def normal_detail_head_safety_status(
    scene,
    settings,
    session_target,
    paint_areas=(),
    expected_preview=None,
):
    head = getattr(settings, "target_mesh", None)
    if head is None or getattr(head, "type", None) != "MESH":
        return NormalDetailHeadSafetyStatus(False, "Head target is unavailable", None)
    if session_target is not head:
        return NormalDetailHeadSafetyStatus(False, "Session target is not Head", None)
    if scene is None or head.name not in scene.objects:
        return NormalDetailHeadSafetyStatus(False, "Head is not linked to the scene", None)
    if bool(getattr(head, "hide_viewport", False)):
        return NormalDetailHeadSafetyStatus(False, "Head is hidden", None)
    mesh = getattr(head, "data", None)
    if mesh is None or len(getattr(mesh, "vertices", ())) == 0:
        return NormalDetailHeadSafetyStatus(False, "Head mesh is empty", None)
    preview = expected_preview
    if preview is None:
        preview = normal_detail_preview_object_for_source(scene, head, role="HEAD")
    if preview is None:
        return NormalDetailHeadSafetyStatus(False, "Head preview is missing", None)
    try:
        preview_source = preview.get(NORMAL_DETAIL_PREVIEW_SOURCE_TAG, "")
        preview_role = preview.get(NORMAL_DETAIL_PREVIEW_ROLE_TAG, "")
        preview_name = preview.name
    except ReferenceError:
        return NormalDetailHeadSafetyStatus(False, "Head preview is missing", None)
    if preview_source != head.name or preview_role != "HEAD":
        return NormalDetailHeadSafetyStatus(
            False,
            "Head preview source is invalid",
            preview,
        )
    if preview_name not in scene.objects or bool(getattr(preview, "hide_viewport", False)):
        return NormalDetailHeadSafetyStatus(False, "Head preview is hidden", preview)
    preview_mesh = getattr(preview, "data", None)
    if preview_mesh is None or len(getattr(preview_mesh, "vertices", ())) == 0:
        return NormalDetailHeadSafetyStatus(False, "Head preview mesh is empty", preview)
    areas = tuple(paint_areas or ())
    if areas:
        for label, area, visible_object in (("Combined", areas[0], preview),):
            space = getattr(getattr(area, "spaces", None), "active", None)
            if space is None or getattr(space, "local_view", None) is None:
                return NormalDetailHeadSafetyStatus(
                    False,
                    f"Head is not isolated in the {label} view",
                    preview,
                )
            try:
                visible = bool(visible_object.local_view_get(space))
            except (AttributeError, ReferenceError, RuntimeError):
                visible = False
            if not visible:
                return NormalDetailHeadSafetyStatus(
                    False,
                    f"Head is missing from the {label} Local View",
                    preview,
                )
    return NormalDetailHeadSafetyStatus(True, "Head OK", preview)


_custom_region_uv_triangle_cache = {}
_custom_region_settings_sync_depth = 0


def curve_display_material(name, color, strength=2.0):
    material = bpy.data.materials.get(name)
    if material is None:
        material = bpy.data.materials.new(name)
    material.diffuse_color = tuple(color)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    nodes.clear()
    emission = nodes.new("ShaderNodeEmission")
    emission.inputs["Color"].default_value = tuple(color)
    emission.inputs["Strength"].default_value = max(0.0, float(strength))
    output = nodes.new("ShaderNodeOutputMaterial")
    links.new(emission.outputs["Emission"], output.inputs["Surface"])
    return material


def region_outline_material():
    return curve_display_material("Nose Normal Picked Region Outline", REGION_CURVE_COLOR)


def mirrored_region_outline_material():
    return curve_display_material("Nose Normal Mirrored Region Outline", MIRRORED_CURVE_COLOR)


def clear_region_outline_object(name):
    obj = bpy.data.objects.get(name)
    if obj is None:
        return
    data = obj.data
    bpy.data.objects.remove(obj, do_unlink=True)
    if data is not None and data.users == 0:
        bpy.data.curves.remove(data)


def clear_custom_region_outline(context):
    scene = context.scene if context and context.scene else None
    name = scene.get("nose_normal_region_outline_object", REGION_OUTLINE_OBJECT_NAME) if scene else REGION_OUTLINE_OBJECT_NAME
    clear_region_outline_object(name)
    clear_region_outline_object(MIRRORED_REGION_OUTLINE_OBJECT_NAME)
    if scene and "nose_normal_region_outline_object" in scene:
        del scene["nose_normal_region_outline_object"]
    if scene and "nose_normal_mirrored_region_outline_object" in scene:
        del scene["nose_normal_mirrored_region_outline_object"]


def set_region_outline_points(curve, local_points):
    while curve.splines:
        curve.splines.remove(curve.splines[0])
    spline = curve.splines.new("POLY")
    closed_points = list(local_points) + [local_points[0]]
    spline.points.add(len(closed_points) - 1)
    for index, point in enumerate(closed_points):
        spline.points[index].co = (point.x, point.y, point.z, 1.0)


def link_region_outline_object(context, parent_obj, outline):
    if outline.users_collection:
        return
    collection = context.collection if context and getattr(context, "collection", None) else None
    if collection is None and parent_obj.users_collection:
        collection = parent_obj.users_collection[0]
    if collection is None:
        collection = bpy.context.scene.collection
    collection.objects.link(outline)


def create_or_update_region_outline_object(context, obj, local_points, name, material, editable=True):
    if len(local_points) < 3:
        return None
    outline = bpy.data.objects.get(name)
    if outline is None or outline.type != "CURVE":
        curve = bpy.data.curves.new(name + "Curve", "CURVE")
        outline = bpy.data.objects.new(name, curve)
        link_region_outline_object(context, obj, outline)
    curve = outline.data
    curve.dimensions = "3D"
    curve.resolution_u = 2
    curve.bevel_depth = max(max(obj.dimensions) * 0.0018, 0.0006)
    curve.bevel_resolution = 2
    set_region_outline_points(curve, local_points)
    if not curve.materials:
        curve.materials.append(material)
    else:
        curve.materials[0] = material
    outline.parent = obj
    outline.color = tuple(material.diffuse_color)
    outline.show_in_front = True
    outline.hide_render = True
    outline.hide_select = not editable
    outline["nose_normal_region_curve"] = bool(editable)
    if not editable:
        outline["nose_normal_mirrored_region_curve"] = True
    return outline


def create_or_update_mirrored_region_outline(context, obj, settings, region):
    if _face_bilateral.payload(obj):
        _face_bilateral.update_from_primary(_sys.modules[__name__], context, settings, obj)
        _face_bilateral.draw_references(_sys.modules[__name__], context, settings, obj)
        return bpy.data.objects.get(MIRRORED_REGION_OUTLINE_OBJECT_NAME)
    if settings is None or not getattr(settings, "mirror_u", False) or not region:
        clear_region_outline_object(MIRRORED_REGION_OUTLINE_OBJECT_NAME)
        return None
    mirrored_region = tuple((float(settings.mirror_u_center) * 2.0 - float(u), float(v)) for u, v in region)
    try:
        mirrored_points = local_points_from_uv_region(obj, mirrored_region)
    except ValueError:
        clear_region_outline_object(MIRRORED_REGION_OUTLINE_OBJECT_NAME)
        return None
    outline = create_or_update_region_outline_object(
        context,
        obj,
        mirrored_points,
        MIRRORED_REGION_OUTLINE_OBJECT_NAME,
        mirrored_region_outline_material(),
        editable=False,
    )
    scene = context.scene if context and context.scene else None
    if scene is not None and outline is not None:
        scene["nose_normal_mirrored_region_outline_object"] = outline.name
    if outline is not None:
        outline.hide_viewport = not bool(getattr(settings, "sdf_show_region_curve", True))
    return outline


def create_or_update_custom_region_outline(context, obj, local_points, settings=None, region=None):
    if len(local_points) < 3:
        return None
    clear_custom_region_outline(context)
    outline = create_or_update_region_outline_object(
        context,
        obj,
        local_points,
        REGION_OUTLINE_OBJECT_NAME,
        region_outline_material(),
        editable=True,
    )
    if outline is None:
        return None
    context.scene["nose_normal_region_outline_object"] = outline.name
    remember_custom_region_curve_signature(context.scene, outline)
    if settings is not None and region is not None:
        create_or_update_mirrored_region_outline(context, obj, settings, region)
    ensure_custom_region_curve_live_timer(context.scene)
    return outline
def custom_region_outline_object(scene):
    if scene is None:
        return None
    name = scene.get("nose_normal_region_outline_object", "")
    if name:
        obj = bpy.data.objects.get(name)
        if obj is not None:
            return obj
    return bpy.data.objects.get(REGION_OUTLINE_OBJECT_NAME)


def curve_outline_local_points(outline):
    if outline is None or outline.type != "CURVE" or not outline.data.splines:
        return []
    spline = outline.data.splines[0]
    if spline.type != "POLY":
        return []
    matrix = outline.matrix_local.copy()
    points = [matrix @ Vector((point.co.x, point.co.y, point.co.z)) for point in spline.points]
    if len(points) >= 2 and (points[0] - points[-1]).length <= 1e-5:
        points.pop()
    return points


def curve_outline_signature(outline):
    return tuple((round(point.x, 5), round(point.y, 5), round(point.z, 5)) for point in curve_outline_local_points(outline))


def remember_custom_region_curve_signature(scene, outline):
    if scene is not None and outline is not None:
        scene["nose_normal_region_curve_signature"] = repr(curve_outline_signature(outline))


def closest_point_on_triangle(point, a, b, c):
    ab = b - a
    ac = c - a

    def closest_on_edges():
        # A collapsed triangle is a union of segments (or a single point).
        # Use scalar double products: mathutils vector dot/length products
        # can underflow for very small imported meshes.
        best = a.copy()
        best_distance = float('inf')
        for start, end in ((a, b), (b, c), (c, a)):
            edge = end - start
            length_sq = sum(float(value) * float(value) for value in edge)
            if length_sq > 0.0:
                offset = point - start
                t = sum(float(x) * float(y) for x, y in zip(offset, edge)) / length_sq
                candidate = start + edge * max(0.0, min(1.0, t))
            else:
                candidate = start.copy()
            distance = sum((float(x) - float(y)) ** 2 for x, y in zip(candidate, point))
            if distance < best_distance:
                best, best_distance = candidate, distance
        return best

    # Relative area makes the decision independent of model units.  At this
    # aspect ratio float32 dot products cannot reliably distinguish the
    # face region from its edges; choose the nearest edge instead.
    ab_sq = sum(float(value) * float(value) for value in ab)
    ac_sq = sum(float(value) * float(value) for value in ac)
    edge_scale_sq = max(ab_sq, ac_sq)
    cross = (float(ab.y) * ac.z - float(ab.z) * ac.y,
             float(ab.z) * ac.x - float(ab.x) * ac.z,
             float(ab.x) * ac.y - float(ab.y) * ac.x)
    area_sq = sum(value * value for value in cross)
    if area_sq <= edge_scale_sq * edge_scale_sq * 1.e-12:
        return closest_on_edges()
    ap = point - a
    d1 = ab.dot(ap)
    d2 = ac.dot(ap)
    if d1 <= 0.0 and d2 <= 0.0:
        return a.copy()

    bp = point - b
    d3 = ab.dot(bp)
    d4 = ac.dot(bp)
    if d3 >= 0.0 and d4 <= d3:
        return b.copy()

    vc = d1 * d4 - d3 * d2
    if vc <= 0.0 and d1 >= 0.0 and d3 <= 0.0:
        denominator = d1 - d3
        if denominator <= 0.0:
            return closest_on_edges()
        v = d1 / denominator
        return a + ab * v

    cp = point - c
    d5 = ab.dot(cp)
    d6 = ac.dot(cp)
    if d6 >= 0.0 and d5 <= d6:
        return c.copy()

    vb = d5 * d2 - d1 * d6
    if vb <= 0.0 and d2 >= 0.0 and d6 <= 0.0:
        denominator = d2 - d6
        if denominator <= 0.0:
            return closest_on_edges()
        w = d2 / denominator
        return a + ac * w

    va = d3 * d6 - d5 * d4
    if va <= 0.0 and (d4 - d3) >= 0.0 and (d5 - d6) >= 0.0:
        denominator = (d4 - d3) + (d5 - d6)
        if denominator <= 0.0:
            return closest_on_edges()
        w = (d4 - d3) / denominator
        return b + (c - b) * w

    denominator = va + vb + vc
    if denominator <= 0.0:
        return closest_on_edges()
    denom = 1.0 / denominator
    v = vb * denom
    w = vc * denom
    return a + ab * v + ac * w


def triangle_barycentric(point, a, b, c):
    v0 = b - a
    v1 = c - a
    v2 = point - a
    d00 = v0.dot(v0)
    d01 = v0.dot(v1)
    d11 = v1.dot(v1)
    d20 = v2.dot(v0)
    d21 = v2.dot(v1)
    denom = d00 * d11 - d01 * d01
    if abs(denom) <= 1e-12:
        return 1.0, 0.0, 0.0
    v = (d11 * d20 - d01 * d21) / denom
    w = (d00 * d21 - d01 * d20) / denom
    return 1.0 - v - w, v, w


def mesh_uv_triangles(mesh):
    uv_layer = mesh.uv_layers.active
    if uv_layer is None:
        raise ValueError("Active mesh has no UV map.")
    try:
        mesh.calc_loop_triangles()
    except RuntimeError:
        pass

    key = (mesh.name, uv_layer.name, len(mesh.vertices), len(mesh.loops), len(mesh.polygons))
    cached = _custom_region_uv_triangle_cache.get(key)
    if cached is not None:
        return cached

    triangles = []
    for tri in mesh.loop_triangles:
        if len(tri.vertices) != 3 or len(tri.loops) != 3:
            continue
        coords = [mesh.vertices[index].co.copy() for index in tri.vertices]
        uvs = [uv_layer.data[loop_index].uv.copy() for loop_index in tri.loops]
        triangles.append((coords[0], coords[1], coords[2], uvs[0], uvs[1], uvs[2]))
    if not triangles:
        raise ValueError("Active mesh has no UV triangles to project the picked curve.")
    if len(_custom_region_uv_triangle_cache) > 8:
        _custom_region_uv_triangle_cache.clear()
    _custom_region_uv_triangle_cache[key] = triangles
    return triangles


def point_in_uv_triangle(point, a, b, c):
    px, py = point
    ax, ay = a.x, a.y
    bx, by = b.x, b.y
    cx, cy = c.x, c.y
    v0x = bx - ax
    v0y = by - ay
    v1x = cx - ax
    v1y = cy - ay
    v2x = px - ax
    v2y = py - ay
    dot00 = v0x * v0x + v0y * v0y
    dot01 = v0x * v1x + v0y * v1y
    dot11 = v1x * v1x + v1y * v1y
    dot20 = v2x * v0x + v2y * v0y
    dot21 = v2x * v1x + v2y * v1y
    denom = dot00 * dot11 - dot01 * dot01
    if abs(denom) <= 1e-12:
        return None
    v = (dot11 * dot20 - dot01 * dot21) / denom
    w = (dot00 * dot21 - dot01 * dot20) / denom
    u = 1.0 - v - w
    epsilon = -1e-4
    if u < epsilon or v < epsilon or w < epsilon:
        return None
    return u, v, w


def mesh_local_point_at_uv(mesh, uv_point):
    best = None
    best_distance = None
    target = Vector((float(uv_point[0]), float(uv_point[1])))
    for a, b, c, uv_a, uv_b, uv_c in mesh_uv_triangles(mesh):
        weights = point_in_uv_triangle(target, uv_a, uv_b, uv_c)
        if weights is not None:
            weight_a, weight_b, weight_c = weights
            return a * weight_a + b * weight_b + c * weight_c
        center = (uv_a + uv_b + uv_c) / 3.0
        distance = (center - target).length_squared
        if best_distance is None or distance < best_distance:
            best_distance = distance
            best = (a + b + c) / 3.0
    if best is None:
        raise ValueError("Could not project Rembrandt curve UVs to the mesh surface.")
    return best


def mesh_local_surface_at_uv(mesh, uv_point):
    uv_layer = mesh.uv_layers.active
    if uv_layer is None:
        raise ValueError("Active mesh has no UV map.")
    mesh.calc_loop_triangles()
    target = Vector((float(uv_point[0]), float(uv_point[1])))
    fallback = None
    fallback_distance = None
    for tri in mesh.loop_triangles:
        loop_indices = list(tri.loops)
        vertex_indices = list(tri.vertices)
        positions = [mesh.vertices[index].co.copy() for index in vertex_indices]
        uvs = [uv_layer.data[index].uv.copy() for index in loop_indices]
        weights = point_in_uv_triangle(target, uvs[0], uvs[1], uvs[2])
        if weights is not None:
            point = sum((position * weight for position, weight in zip(positions, weights)), Vector())
            normal = sum(
                (mesh.loops[index].normal.copy() * weight for index, weight in zip(loop_indices, weights)),
                Vector(),
            )
            if normal.length <= 1e-8:
                normal = tri.normal.copy()
            return point, normal.normalized()
        center = (uvs[0] + uvs[1] + uvs[2]) / 3.0
        distance = (center - target).length_squared
        if fallback_distance is None or distance < fallback_distance:
            fallback_distance = distance
            fallback = (sum(positions, Vector()) / 3.0, tri.normal.copy())
    if fallback is None:
        raise ValueError("Could not sample the cheek profile surface from mesh UVs.")
    point, normal = fallback
    return point, normal.normalized() if normal.length > 1e-8 else Vector((0.0, 0.0, 1.0))


def cheek_profile_material(name="Nose Normal Cheek Convex Profile", color=PROFILE_CURVE_COLOR):
    return curve_display_material(name, color)


def cheek_profile_object(scene):
    if scene is not None:
        name = scene.get("nose_normal_cheek_profile_object", "")
        if name and name in bpy.data.objects:
            return bpy.data.objects[name]
    return bpy.data.objects.get(CHEEK_PROFILE_OBJECT_NAME)


def cheek_profile_signature(profile):
    if profile is None or profile.type != "CURVE" or not profile.data.splines:
        return ()
    spline = profile.data.splines[0]
    if spline.type != "BEZIER":
        return ()
    return tuple(
        (
            round(point.co.x, 6), round(point.co.y, 6), round(point.co.z, 6),
            round(point.handle_left.x, 6), round(point.handle_left.y, 6), round(point.handle_left.z, 6),
            round(point.handle_right.x, 6), round(point.handle_right.y, 6), round(point.handle_right.z, 6),
        )
        for point in spline.bezier_points
    )


def horizontal_region_profile_uvs(region, point_count=5):
    center_v = sum(v for _u, v in region) / len(region)
    intersections = []
    for index, start in enumerate(region):
        end = region[(index + 1) % len(region)]
        if (start[1] <= center_v < end[1]) or (end[1] <= center_v < start[1]):
            alpha = (center_v - start[1]) / (end[1] - start[1])
            intersections.append(start[0] + (end[0] - start[0]) * alpha)
    if len(intersections) >= 2:
        min_u, max_u = min(intersections), max(intersections)
    else:
        min_u = min(u for u, _v in region)
        max_u = max(u for u, _v in region)
    return tuple(
        (min_u + (max_u - min_u) * index / max(1, point_count - 1), center_v)
        for index in range(point_count)
    )


def set_bezier_profile_points(curve, local_points):
    while curve.splines:
        curve.splines.remove(curve.splines[0])
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(local_points) - 1)
    for point, local_point in zip(spline.bezier_points, local_points):
        point.co = local_point
        point.handle_left_type = "AUTO"
        point.handle_right_type = "AUTO"
    spline.use_cyclic_u = False


def set_open_polyline_points(curve, local_points, cyclic=False):
    while curve.splines:
        curve.splines.remove(curve.splines[0])
    spline = curve.splines.new("POLY")
    points = list(local_points)
    if cyclic and points:
        points.append(points[0])
    spline.points.add(len(points) - 1)
    for point, local_point in zip(spline.points, points):
        point.co = (*local_point, 1.0)


def create_profile_curve_object(context, obj, local_points):
    clear_region_outline_object(CHEEK_PROFILE_OBJECT_NAME)
    curve = bpy.data.curves.new(CHEEK_PROFILE_OBJECT_NAME + "Curve", "CURVE")
    profile = bpy.data.objects.new(CHEEK_PROFILE_OBJECT_NAME, curve)
    link_region_outline_object(context, obj, profile)
    curve.dimensions = "3D"
    curve.resolution_u = 12
    curve.bevel_depth = max(max(obj.dimensions) * 0.0020, 0.0007)
    curve.bevel_resolution = 3
    set_bezier_profile_points(curve, local_points)
    curve.materials.append(cheek_profile_material())
    profile.parent = obj
    profile.color = tuple(PROFILE_CURVE_COLOR)
    profile.show_in_front = True
    profile.hide_render = True
    profile["nose_normal_cheek_convex_profile"] = True
    context.scene["nose_normal_cheek_profile_object"] = profile.name
    context.scene["nose_normal_cheek_profile_signature"] = repr(cheek_profile_signature(profile))
    return profile


def _decoded_cheek_profile_depth_anchors(profile, settings, check_region=True):
    raw = profile.get(CHEEK_PROFILE_DEPTH_ANCHORS_KEY, "")
    if not raw:
        return None
    try:
        payload = json.loads(raw)
    except (TypeError, ValueError, json.JSONDecodeError):
        return None
    region = custom_region_points(settings)
    expected_region = [
        [round(float(u), 6), round(float(v), 6)]
        for u, v in (region or ())
    ]
    if check_region and payload.get("region") != expected_region:
        return None
    values = payload.get("anchors", ())
    spline = profile.data.splines[0] if profile.data.splines else None
    if spline is None or spline.type != "BEZIER" or len(values) != len(spline.bezier_points):
        return None
    anchors = []
    for value in values:
        if not isinstance(value, list) or len(value) != 8:
            return None
        anchors.append(
            (
                (float(value[0]), float(value[1])),
                Vector((float(value[2]), float(value[3]), float(value[4]))),
                Vector((float(value[5]), float(value[6]), float(value[7]))).normalized(),
            )
        )
    return tuple(anchors)


def cheek_profile_control_depths(profile, anchors):
    matrix = profile.matrix_local.copy()
    points = profile.data.splines[0].bezier_points
    return tuple(
        ((matrix @ point.co) - surface).dot(normal)
        for point, (_uv, surface, normal) in zip(points, anchors)
    )


def _set_cheek_profile_control_depths(profile, anchors, depths):
    inverse = profile.matrix_local.inverted_safe()
    points = profile.data.splines[0].bezier_points
    for point, (_uv, surface, normal), depth in zip(points, anchors, depths):
        point.co = inverse @ (surface + normal * depth)
        point.handle_left_type = "AUTO"
        point.handle_right_type = "AUTO"
    profile.data.update_tag()


def ensure_cheek_profile_depth_anchors(profile, settings):
    anchors = _decoded_cheek_profile_depth_anchors(profile, settings)
    if anchors is not None:
        return anchors
    if profile is None or profile.parent is None or profile.parent.type != "MESH":
        raise ValueError("脸颊凸面剖面没有有效的父级网格。")
    region = custom_region_points(settings)
    if region is None:
        raise ValueError("请先创建封闭的伦勃朗曲线。")
    spline = profile.data.splines[0] if profile.data.splines else None
    if spline is None or spline.type != "BEZIER" or len(spline.bezier_points) < 3:
        raise ValueError("脸颊凸面剖面至少需要三个控制点。")

    if _face_bilateral.payload(profile.parent):
        # Moving a boundary does not move the profile's surface footprint.
        saved = _decoded_cheek_profile_depth_anchors(profile, settings, check_region=False)
        if saved is not None:
            matrix = profile.matrix_local
            scale = float(_face_bilateral.payload(profile.parent)['frame']['eye_distance'])
            offsets = [(matrix @ p.co) - surface for p, (_uv, surface, _normal)
                       in zip(spline.bezier_points, saved)]
            if all((delta-normal*delta.dot(normal)).length <= max(scale*1.e-5,1.e-7)
                   for delta, (_uv, _surface, normal) in zip(offsets, saved)):
                raw = json.loads(profile[CHEEK_PROFILE_DEPTH_ANCHORS_KEY])
                raw['region'] = [[round(float(u),6),round(float(v),6)] for u,v in region]
                profile[CHEEK_PROFILE_DEPTH_ANCHORS_KEY] = json.dumps(raw,separators=(',',':'))
                return saved

    matrix = profile.matrix_local.copy()
    current_depths = []
    current_uvs = []
    previous_uv = None
    for point in spline.bezier_points:
        local_point = matrix @ point.co
        uv = mesh_uv_at_local_point(profile.parent.data, local_point, preferred_uv=previous_uv)
        surface, normal = mesh_local_surface_at_uv(profile.parent.data, uv)
        current_depths.append((local_point - surface).dot(normal))
        current_uvs.append(uv)
        previous_uv = uv

    anchor_uvs = (current_uvs if profile.get('nose_normal_face_guides_v75') else
                  horizontal_region_profile_uvs(region, point_count=len(spline.bezier_points)))
    anchors = []
    payload_anchors = []
    for uv in anchor_uvs:
        surface, normal = mesh_local_surface_at_uv(profile.parent.data, uv)
        anchors.append((uv, surface, normal))
        payload_anchors.append([
            float(uv[0]), float(uv[1]),
            float(surface.x), float(surface.y), float(surface.z),
            float(normal.x), float(normal.y), float(normal.z),
        ])
    current_depths[0] = 0.0
    current_depths[-1] = 0.0
    payload = {
        "region": [[round(float(u), 6), round(float(v), 6)] for u, v in region],
        "anchors": payload_anchors,
    }
    profile["nose_normal_cheek_profile_depth_anchors"] = json.dumps(payload, separators=(",", ":"))
    _set_cheek_profile_control_depths(profile, anchors, current_depths)
    return tuple(anchors)


def apply_cheek_profile_depth_delta(profile, settings, selected_indices, start_depths, delta):
    anchors = ensure_cheek_profile_depth_anchors(profile, settings)
    depths = list(start_depths)
    maximum_world = max(float(value) for value in profile.parent.dimensions) * 0.25
    world_basis = profile.parent.matrix_world.to_3x3()
    for index in selected_indices:
        if 0 < index < len(depths) - 1:
            # Depth and mouse deltas are in target-local units. Imported
            # centimetre meshes must not clamp against metre-sized bounds.
            normal_world_length = (world_basis @ anchors[index][2]).length
            maximum = maximum_world / max(normal_world_length, 1.e-12)
            depths[index] = max(-maximum, min(maximum, float(start_depths[index]) + float(delta)))
    depths[0] = 0.0
    depths[-1] = 0.0
    _set_cheek_profile_control_depths(profile, anchors, depths)
    return tuple(depths)


def constrain_cheek_profile_to_depth_anchors(profile, settings):
    anchors = ensure_cheek_profile_depth_anchors(profile, settings)
    depths = cheek_profile_control_depths(profile, anchors)
    depths = (0.0, *depths[1:-1], 0.0)
    _set_cheek_profile_control_depths(profile, anchors, depths)
    return depths


def profile_local_samples(profile, resolution=12):
    if profile is None or profile.type != "CURVE" or not profile.data.splines:
        return []
    spline = profile.data.splines[0]
    if spline.type != "BEZIER" or len(spline.bezier_points) < 2:
        return []
    matrix = profile.matrix_local.copy()
    samples = []
    points = spline.bezier_points
    for index in range(len(points) - 1):
        start = points[index]
        end = points[index + 1]
        sample_count = max(3, int(resolution))
        segment = []
        for step in range(sample_count):
            t = step / (sample_count - 1)
            inverse = 1.0 - t
            segment.append(
                start.co * (inverse ** 3)
                + start.handle_right * (3.0 * inverse * inverse * t)
                + end.handle_left * (3.0 * inverse * t * t)
                + end.co * (t ** 3)
            )
        if index:
            segment = segment[1:]
        samples.extend(matrix @ point for point in segment)
    first = matrix @ points[0].co
    last = matrix @ points[-1].co
    if samples:
        samples[0] = first
        samples[-1] = last
    return samples


def cheek_profile_sample_data(profile):
    if profile is None or profile.parent is None or profile.parent.type != "MESH":
        return ()
    anchored = _face_bilateral.anchored_sample_data(_sys.modules[__name__], profile)
    if anchored is not None:
        return anchored
    mesh = profile.parent.data
    samples = []
    previous_uv = None
    local_points = profile_local_samples(profile)
    last_index = len(local_points) - 1
    for index, local_point in enumerate(local_points):
        uv = mesh_uv_at_local_point(mesh, local_point, preferred_uv=previous_uv)
        surface, normal = mesh_local_surface_at_uv(mesh, uv)
        signed_height = (local_point - surface).dot(normal)
        if index == 0 or index == last_index:
            signed_height = 0.0
        samples.append((
            float(uv[0]),
            float(uv[1]),
            float(signed_height),
            surface.copy(),
            normal.copy(),
        ))
        previous_uv = uv
    return tuple(samples)


def cheek_profile_samples(profile):
    return tuple(
        (u, v, signed_height)
        for u, v, signed_height, _surface, _normal in cheek_profile_sample_data(profile)
    )


def cheek_profile_lateral_signature(profile, anchors):
    matrix = profile.matrix_local.copy()
    signature = []
    for point, (_uv, surface, normal) in zip(profile.data.splines[0].bezier_points, anchors):
        offset = matrix @ point.co - surface
        tangent = offset - normal * offset.dot(normal)
        signature.extend(round(float(tangent[axis]), 6) for axis in range(3))
    return tuple(signature)


def create_or_update_profile_reference(context, obj, name, local_points, material, cyclic=False, in_front=False):
    reference = bpy.data.objects.get(name)
    if reference is None or reference.type != "CURVE":
        curve = bpy.data.curves.new(name + "Curve", "CURVE")
        reference = bpy.data.objects.new(name, curve)
        link_region_outline_object(context, obj, reference)
    curve = reference.data
    curve.dimensions = "3D"
    curve.resolution_u = 4
    curve.bevel_depth = max(max(obj.dimensions) * 0.0011, 0.0004)
    curve.bevel_resolution = 2
    set_open_polyline_points(curve, local_points, cyclic=cyclic)
    if not curve.materials:
        curve.materials.append(material)
    else:
        curve.materials[0] = material
    reference.parent = obj
    reference.color = tuple(material.diffuse_color)
    reference.show_in_front = True
    reference.hide_select = True
    reference.hide_render = True
    return reference


def update_cheek_profile_references(context, settings, profile=None, samples=None):
    profile = profile or cheek_profile_object(context.scene)
    if profile is None or profile.parent is None or profile.parent.type != "MESH":
        return
    obj = profile.parent
    samples = tuple(samples or cheek_profile_samples(profile))
    region = custom_region_points(settings)
    if region:
        ring_points = [mesh_local_surface_at_uv(obj.data, uv)[0] for uv in region]
        ring = create_or_update_profile_reference(
            context,
            obj,
            ZERO_HEIGHT_RING_OBJECT_NAME,
            ring_points,
            cheek_profile_material("Nose Normal Zero Height Ring", ZERO_HEIGHT_CURVE_COLOR),
            cyclic=True,
            in_front=False,
        )
        ring.hide_viewport = not bool(settings.sdf_show_zero_height_reference)
    if _face_bilateral.payload(obj):
        _face_bilateral.draw_references(_sys.modules[__name__], context, settings, obj)
        return
    if settings.mirror_u and samples:
        mirrored_samples = _profile.mirror_profile_samples(samples, settings.mirror_u_center)
        mirrored_points = []
        for u, v, signed_height in mirrored_samples:
            surface, normal = mesh_local_surface_at_uv(obj.data, (u, v))
            mirrored_points.append(surface + normal * signed_height)
        mirrored_profile = create_or_update_profile_reference(
            context,
            obj,
            MIRRORED_CHEEK_PROFILE_OBJECT_NAME,
            mirrored_points,
            cheek_profile_material("Nose Normal Mirrored Cheek Profile", MIRRORED_CURVE_COLOR),
            in_front=True,
        )
        mirrored_profile.hide_viewport = not bool(getattr(settings, "sdf_show_profile_curve", True))
        if region:
            mirrored_region = tuple((settings.mirror_u_center * 2.0 - u, v) for u, v in region)
            mirrored_ring_points = [mesh_local_surface_at_uv(obj.data, uv)[0] for uv in mirrored_region]
            mirrored_ring = create_or_update_profile_reference(
                context,
                obj,
                MIRRORED_ZERO_HEIGHT_RING_OBJECT_NAME,
                mirrored_ring_points,
                cheek_profile_material("Nose Normal Mirrored Zero Height Ring", ZERO_HEIGHT_CURVE_COLOR),
                cyclic=True,
                in_front=False,
            )
            mirrored_ring.hide_viewport = not bool(getattr(settings, "sdf_show_zero_height_reference", True))
    else:
        clear_region_outline_object(MIRRORED_CHEEK_PROFILE_OBJECT_NAME)
        clear_region_outline_object(MIRRORED_ZERO_HEIGHT_RING_OBJECT_NAME)


def local_points_from_uv_region(obj, region):
    return tuple(mesh_local_point_at_uv(obj.data, point) for point in region)

def mesh_uv_at_local_point(mesh, local_point, preferred_uv=None):
    candidates = []
    for a, b, c, uv_a, uv_b, uv_c in mesh_uv_triangles(mesh):
        closest = closest_point_on_triangle(local_point, a, b, c)
        distance = (closest - local_point).length_squared
        weight_a, weight_b, weight_c = triangle_barycentric(closest, a, b, c)
        u = uv_a.x * weight_a + uv_b.x * weight_b + uv_c.x * weight_c
        v = uv_a.y * weight_a + uv_b.y * weight_b + uv_c.y * weight_c
        candidates.append((float(distance), (float(u), float(v))))
    if not candidates:
        raise ValueError("Could not project the picked curve back to mesh UVs.")
    if mesh.vertices:
        xs = [vertex.co.x for vertex in mesh.vertices]
        ys = [vertex.co.y for vertex in mesh.vertices]
        zs = [vertex.co.z for vertex in mesh.vertices]
        diagonal = math.sqrt((max(xs) - min(xs)) ** 2 + (max(ys) - min(ys)) ** 2 + (max(zs) - min(zs)) ** 2)
    else:
        diagonal = 1.0
    local_tolerance = max(1e-10, (diagonal * 0.005) ** 2)
    return _core.choose_stable_uv_candidate(candidates, preferred_uv=preferred_uv, local_tolerance=local_tolerance)


def uv_region_from_curve_outline(outline, previous_region=None):
    if outline is None or outline.type != "CURVE":
        raise ValueError("Create or pick a region curve first.")
    mesh_obj = outline.parent
    if mesh_obj is None or mesh_obj.type != "MESH":
        raise ValueError("Picked region curve must stay parented to the source mesh.")
    points = curve_outline_local_points(outline)
    if len(points) < 3:
        raise ValueError("Picked region curve needs at least three points.")
    previous_points = tuple(previous_region or ())
    region = []
    for index, point in enumerate(points):
        preferred_uv = previous_points[index] if index < len(previous_points) else None
        region.append(mesh_uv_at_local_point(mesh_obj.data, point, preferred_uv=preferred_uv))
    region = tuple(region)
    unique = {(round(u, 6), round(v, 6)) for u, v in region}
    if len(unique) < 3:
        raise ValueError("Picked region curve collapsed to fewer than three UV points.")
    return region


def apply_custom_region_to_settings(settings, region):
    global _custom_region_settings_sync_depth
    region = tuple((float(u), float(v)) for u, v in region)
    if len(region) < 3:
        raise ValueError("Picked region needs at least three UV points.")
    us = [point[0] for point in region]
    vs = [point[1] for point in region]
    _custom_region_settings_sync_depth += 1
    try:
        settings.custom_region_json = custom_region_to_json(region)
        settings.use_custom_region = True
        settings.center_u = (min(us) + max(us)) * 0.5
        settings.center_v = (min(vs) + max(vs)) * 0.5
        settings.scale_u = max((max(us) - min(us)) * 0.5, 0.001)
        settings.scale_v = max((max(vs) - min(vs)) * 0.5, 0.001)
    finally:
        _custom_region_settings_sync_depth -= 1


def update_custom_region_mirror_outline_for_scene(scene, context=None):
    if context is None:
        with bpy.context.temp_override(scene=scene):
            return update_custom_region_mirror_outline_for_scene(scene, context=bpy.context)
    settings = getattr(scene, "nose_toon_normal_settings", None)
    if settings is None:
        return None
    outline = custom_region_outline_object(scene)
    region = custom_region_points(settings)
    if outline is None or outline.parent is None or outline.parent.type != "MESH" or region is None:
        clear_region_outline_object(MIRRORED_REGION_OUTLINE_OBJECT_NAME)
        return None
    return create_or_update_mirrored_region_outline(context, outline.parent, settings, region)

def sync_custom_region_from_curve(scene, force=False, context=None):
    settings = getattr(scene, "nose_toon_normal_settings", None)
    if settings is None:
        return False
    outline = custom_region_outline_object(scene)
    if outline is None:
        if force:
            raise ValueError("Create a picked region curve first.")
        return False
    if context is not None and getattr(context, "object", None) == outline and outline.mode == "EDIT" and force:
        try:
            bpy.ops.object.mode_set(mode="OBJECT")
        except RuntimeError:
            pass
    signature = curve_outline_signature(outline)
    if len(signature) < 3:
        if force:
            raise ValueError("Picked region curve needs at least three points.")
        return False
    signature_text = repr(signature)
    if not force and scene.get("nose_normal_region_curve_signature", "") == signature_text:
        return False
    previous_region = custom_region_points(settings)
    region = uv_region_from_curve_outline(outline, previous_region=previous_region)
    apply_custom_region_to_settings(settings, region)
    update_custom_region_mirror_outline_for_scene(scene, context=context)
    scene["nose_normal_region_curve_signature"] = repr(curve_outline_signature(outline))
    ensure_shadow_preview_live_timer(scene)
    return True

def output_path(settings):
    folder = bpy.path.abspath(settings.output_dir)
    filename = settings.output_name.strip() or "T_Head_NoseNormal.png"
    if not filename.lower().endswith(".png"):
        filename += ".png"
    return str(Path(folder) / filename)


def decode_normal_pixel(red: float, green: float, blue: float, flip_green: bool = False):
    if flip_green:
        green = 1.0 - green
    return normalize((red * 2.0 - 1.0, green * 2.0 - 1.0, blue * 2.0 - 1.0))


def decoded_base_normals(core_settings, base_pixels, flip_green=False):
    width = int(core_settings.width)
    height = int(core_settings.height)
    expected_length = width * height * 4
    if width <= 0 or height <= 0 or len(base_pixels) < expected_length:
        return None
    normals = []
    for y in range(height):
        row_start = y * width
        for x in range(width):
            index = (row_start + x) * 4
            normals.append(decode_normal_pixel(base_pixels[index], base_pixels[index + 1], base_pixels[index + 2], flip_green))
    return normals

def load_base_image_pixels(settings):
    path = bpy.path.abspath(settings.base_image_path)
    if not path or not os.path.exists(path):
        raise ValueError("Choose an existing Base Normal Image.")

    image = bpy.data.images.load(path, check_existing=True)
    try:
        image.colorspace_settings.name = "Non-Color"
    except (TypeError, ValueError):
        pass
    pixels = list(image.pixels)
    return int(image.size[0]), int(image.size[1]), pixels


def normal_patch_pixels(core_settings, base_pixels, flip_green=False, object_space_patch=False):
    pixels = []
    width = int(core_settings.width)
    height = int(core_settings.height)
    use_spatial_attach = float(getattr(core_settings, "shadow_attach_strength", 0.0)) > 1e-6
    base_normals = decoded_base_normals(core_settings, base_pixels, flip_green) if use_spatial_attach else None
    spatial_weights = _core.shadow_attach_spatial_weights(core_settings, base_normals)
    for y in range(height):
        v = (y + 0.5) / height
        row_start = y * width
        for x in range(width):
            u = (x + 0.5) / width
            pixel_index = row_start + x
            index = pixel_index * 4
            base_pixel = (
                int(round(base_pixels[index] * 255.0)),
                int(round(base_pixels[index + 1] * 255.0)),
                int(round(base_pixels[index + 2] * 255.0)),
                int(round(base_pixels[index + 3] * 255.0)),
            )
            primary_mask = primary_mask_value(u, v, core_settings)
            mirror_mask = mirrored_mask_value(u, v, core_settings)
            mirror_active = mirror_mask > primary_mask
            mask = mirror_mask if mirror_active else primary_mask
            base = base_normals[pixel_index] if base_normals is not None else decode_normal_pixel(base_pixels[index], base_pixels[index + 1], base_pixels[index + 2], flip_green)
            spatial_weight = spatial_weights[pixel_index] if spatial_weights is not None else None
            mirror_x = mirror_active and core_settings.mirror_normal_x
            sample_u = core_settings.mirror_u_center * 2.0 - u if mirror_active else u
            curve_mask = mask
            mask = _core.shadow_attach_region_mask(u, v, core_settings, mask, spatial_weight)
            attach_spatial_weight = spatial_weight if curve_mask > 1e-6 else (1.0 if mask > 1e-6 else spatial_weight)
            if mask <= 1e-5:
                pixels.append(base_pixel)
                continue
            if object_space_patch:
                target = _core.bias_gfn_source_normal(
                    base,
                    core_settings,
                    mirror_x=mirror_x,
                    u=sample_u,
                    v=v,
                    shadow_attach_spatial_weight=attach_spatial_weight,
                )
                amount = _core.shadow_attach_mask_amount(base, core_settings, mask, attach_spatial_weight) if getattr(core_settings, "use_custom_region", False) else mask
                patched = lerp_normal(base, target, amount)
            else:
                detail = mix_normal(
                    mask,
                    core_settings,
                    mirror_x=mirror_x,
                    u=sample_u,
                    v=v,
                    base_normal=base,
                    shadow_attach_spatial_weight=attach_spatial_weight,
                )
                patched = blend_normals(base, detail)
            pixels.append(encode_normal(patched, flip_green=flip_green))
    return pixels


def patch_pixel_bounds(core_settings):
    width = max(1, int(core_settings.width))
    height = max(1, int(core_settings.height))
    if getattr(core_settings, "use_custom_region", False) and getattr(core_settings, "custom_region", None):
        us = [float(point[0]) for point in core_settings.custom_region]
        vs = [float(point[1]) for point in core_settings.custom_region]
        attach_radius = _core._shadow_attach_radius_pixels(core_settings) if getattr(core_settings, "shadow_attach_strength", 0.0) > 1e-6 else 0.0
        attach_softness = _core._shadow_attach_softness_pixels(core_settings, attach_radius) if attach_radius > 0.0 else 0.0
        margin = max(4, int(math.ceil(max(core_settings.scale_u, core_settings.scale_v) * core_settings.feather * max(width, height))), int(math.ceil(attach_radius + attach_softness)))
        bounds = (
            max(0, int(math.floor(min(us) * width)) - margin),
            max(0, int(math.floor(min(vs) * height)) - margin),
            min(width, int(math.ceil(max(us) * width)) + margin),
            min(height, int(math.ceil(max(vs) * height)) + margin),
        )
        if core_settings.mirror_u:
            mirrored_us = [core_settings.mirror_u_center * 2.0 - value for value in us]
            mirror_bounds = (
                max(0, int(math.floor(min(mirrored_us) * width)) - margin),
                bounds[1],
                min(width, int(math.ceil(max(mirrored_us) * width)) + margin),
                bounds[3],
            )
            bounds = union_pixel_bounds(bounds, mirror_bounds, width, height)
        return bounds

    feather = max(0.0, min(float(core_settings.feather), 1.0))
    if core_settings.shape == "ANIME_CHEEK":
        local_u = 1.62 + feather * 0.55
        local_v = 1.50 + feather * 0.55
    elif core_settings.shape == "ELLIPSE":
        local_u = 1.10 + feather * 0.70
        local_v = 1.10 + feather * 0.70
    else:
        local_u = 1.42 + feather * 0.70
        local_v = 1.32 + feather * 0.70

    angle = math.radians(core_settings.rotation_degrees)
    cos_a = abs(math.cos(angle))
    sin_a = abs(math.sin(angle))
    half_u = cos_a * core_settings.scale_u * local_u + sin_a * core_settings.scale_v * local_v
    half_v = sin_a * core_settings.scale_u * local_u + cos_a * core_settings.scale_v * local_v
    margin = 4

    def bounds_for(center_u):
        x0 = max(0, int(math.floor((center_u - half_u) * width)) - margin)
        x1 = min(width, int(math.ceil((center_u + half_u) * width)) + margin)
        y0 = max(0, int(math.floor((core_settings.center_v - half_v) * height)) - margin)
        y1 = min(height, int(math.ceil((core_settings.center_v + half_v) * height)) + margin)
        return (x0, y0, x1, y1)

    bounds = bounds_for(core_settings.center_u)
    if core_settings.mirror_u:
        mirror_center = core_settings.mirror_u_center * 2.0 - core_settings.center_u
        bounds = union_pixel_bounds(bounds, bounds_for(mirror_center), width, height)
    return bounds


def union_pixel_bounds(a, b, width, height):
    if not a:
        return b
    if not b:
        return a
    return (
        max(0, min(int(a[0]), int(b[0]))),
        max(0, min(int(a[1]), int(b[1]))),
        min(width, max(int(a[2]), int(b[2]))),
        min(height, max(int(a[3]), int(b[3]))),
    )


def normal_patch_float_buffer_local(core_settings, base_pixels, previous_bounds=None, previous_pixels=None, flip_green=False, object_space_patch=False):
    width = int(core_settings.width)
    height = int(core_settings.height)
    current_bounds = patch_pixel_bounds(core_settings)
    update_bounds = current_bounds
    if previous_bounds and len(previous_bounds) == 4:
        update_bounds = union_pixel_bounds(current_bounds, previous_bounds, width, height)

    use_previous_pixels = previous_pixels is not None and previous_bounds and len(previous_pixels) == len(base_pixels)
    buffer = list(previous_pixels) if use_previous_pixels else list(base_pixels)
    use_spatial_attach = float(getattr(core_settings, "shadow_attach_strength", 0.0)) > 1e-6
    base_normals = decoded_base_normals(core_settings, base_pixels, flip_green) if use_spatial_attach else None
    spatial_weights = _core.shadow_attach_spatial_weights(core_settings, base_normals)
    x0, y0, x1, y1 = update_bounds
    for y in range(y0, y1):
        v = (y + 0.5) / height
        row_start = y * width
        for x in range(x0, x1):
            u = (x + 0.5) / width
            pixel_index = row_start + x
            index = pixel_index * 4
            if use_previous_pixels:
                buffer[index] = base_pixels[index]
                buffer[index + 1] = base_pixels[index + 1]
                buffer[index + 2] = base_pixels[index + 2]
                buffer[index + 3] = base_pixels[index + 3]
            primary_mask = primary_mask_value(u, v, core_settings)
            mirror_mask = mirrored_mask_value(u, v, core_settings)
            mirror_active = mirror_mask > primary_mask
            mask = mirror_mask if mirror_active else primary_mask
            base = base_normals[pixel_index] if base_normals is not None else decode_normal_pixel(base_pixels[index], base_pixels[index + 1], base_pixels[index + 2], flip_green)
            spatial_weight = spatial_weights[pixel_index] if spatial_weights is not None else None
            mirror_x = mirror_active and core_settings.mirror_normal_x
            sample_u = core_settings.mirror_u_center * 2.0 - u if mirror_active else u
            curve_mask = mask
            mask = _core.shadow_attach_region_mask(u, v, core_settings, mask, spatial_weight)
            attach_spatial_weight = spatial_weight if curve_mask > 1e-6 else (1.0 if mask > 1e-6 else spatial_weight)
            if mask <= 1e-5:
                continue
            if object_space_patch:
                target = _core.bias_gfn_source_normal(
                    base,
                    core_settings,
                    mirror_x=mirror_x,
                    u=sample_u,
                    v=v,
                    shadow_attach_spatial_weight=attach_spatial_weight,
                )
                amount = _core.shadow_attach_mask_amount(base, core_settings, mask, attach_spatial_weight) if getattr(core_settings, "use_custom_region", False) else mask
                patched = lerp_normal(base, target, amount)
            else:
                detail = mix_normal(
                    mask,
                    core_settings,
                    mirror_x=mirror_x,
                    u=sample_u,
                    v=v,
                    base_normal=base,
                    shadow_attach_spatial_weight=attach_spatial_weight,
                )
                patched = blend_normals(base, detail)
            red, green, blue, alpha = encode_normal(patched, flip_green=flip_green)
            buffer[index] = red / 255.0
            buffer[index + 1] = green / 255.0
            buffer[index + 2] = blue / 255.0
            buffer[index + 3] = alpha / 255.0
    return buffer, current_bounds


def image_base_patch_pixels(settings, core_settings, base_pixels):
    flip_green = settings.output_space == "TANGENT" and settings.flip_green
    return normal_patch_pixels(core_settings, base_pixels, flip_green=flip_green)


def patch_direction_x(settings, raw_x):
    mode = getattr(settings, "patch_x_direction", "TOWARD_CENTER")
    if mode == "MANUAL":
        return raw_x

    magnitude = abs(raw_x)
    picked_on_right = settings.center_u >= settings.mirror_u_center
    if mode == "AWAY_CENTER":
        return magnitude if picked_on_right else -magnitude
    return -magnitude if picked_on_right else magnitude


def core_settings_from_ui(settings, width, height, preview_obj=None):
    angle = math.radians(settings.direction_angle)
    raw_x = math.cos(angle) * settings.direction_amount
    custom_region = custom_region_points(settings)
    attach_light = shadow_preview_light(settings, preview_obj, require_valid_object=False)
    return BakeSettings(
        width=width,
        height=height,
        shape=settings.shape,
        center_u=settings.center_u,
        center_v=settings.center_v,
        scale_u=settings.scale_u,
        scale_v=settings.scale_v,
        rotation_degrees=settings.rotation_degrees,
        feather=settings.feather,
        curve_corner_softness=settings.curve_corner_softness,
        strength=settings.strength,
        direction_x=patch_direction_x(settings, raw_x),
        direction_y=math.sin(angle) * settings.direction_amount,
        flip_green=settings.flip_green,
        mirror_u=settings.mirror_u,
        mirror_u_center=settings.mirror_u_center,
        mirror_normal_x=settings.mirror_normal_x,
        patch_normal_mode=settings.patch_normal_mode,
        relief_strength=settings.relief_strength,
        relief_bias=settings.relief_bias,
        shadow_attach_strength=settings.shadow_attach_strength,
        shadow_attach_radius=settings.shadow_attach_radius,
        shadow_attach_softness=settings.shadow_attach_softness,
        shadow_attach_light=attach_light,
        shadow_attach_threshold=settings.shadow_preview_threshold,
        use_custom_region=custom_region is not None,
        custom_region=custom_region,
    )


def effective_shadow_preview_resolution(settings):
    return int(settings.shadow_preview_resolution)


def sdf_preview_supersample_scale(resolution):
    return 2 if int(resolution) <= 256 else 1


def nose_patch_report(settings):
    return {
        "shape": settings.shape,
        "center_u": settings.center_u,
        "center_v": settings.center_v,
        "scale_u": settings.scale_u,
        "scale_v": settings.scale_v,
        "rotation_degrees": settings.rotation_degrees,
        "feather": settings.feather,
        "curve_corner_softness": settings.curve_corner_softness,
        "strength": settings.strength,
        "patch_x_direction": getattr(settings, "patch_x_direction", "TOWARD_CENTER"),
        "direction_angle": settings.direction_angle,
        "direction_amount": settings.direction_amount,
        "patch_normal_mode": settings.patch_normal_mode,
        "relief_strength": settings.relief_strength,
        "relief_bias": settings.relief_bias,
        "mirror_u": settings.mirror_u,
        "mirror_u_center": settings.mirror_u_center,
        "mirror_normal_x": settings.mirror_normal_x,
    }


def material_bake_targets(obj):
    materials = [slot.material for slot in obj.material_slots if slot.material is not None]
    if not materials:
        raise ValueError("Bake target mesh needs a material. Enable Fondant Debug Material first.")
    return materials


def create_debug_bake_image(width, height):
    old_image = bpy.data.images.get("Nose_Debug_Material_Bake")
    if old_image is not None:
        bpy.data.images.remove(old_image)
    image = bpy.data.images.new("Nose_Debug_Material_Bake", width=width, height=height, alpha=True)
    try:
        image.colorspace_settings.name = "Non-Color"
    except (TypeError, ValueError):
        pass
    return image


def attach_bake_image_nodes(materials, image):
    state = []
    for material in materials:
        was_using_nodes = material.use_nodes
        material.use_nodes = True
        nodes = material.node_tree.nodes
        active_node = nodes.active
        selected_nodes = [node for node in nodes if node.select]
        tex_node = nodes.new("ShaderNodeTexImage")
        tex_node.name = "NoseNormal_DebugBakeTarget"
        tex_node.label = "Nose Normal Debug Bake Target"
        tex_node.image = image
        for node in nodes:
            node.select = False
        tex_node.select = True
        nodes.active = tex_node
        state.append((material, tex_node, active_node, selected_nodes, was_using_nodes))
    return state


def restore_bake_image_nodes(state):
    for material, tex_node, active_node, selected_nodes, was_using_nodes in state:
        if material.node_tree is not None:
            for node in material.node_tree.nodes:
                node.select = node in selected_nodes
            if tex_node.name in material.node_tree.nodes:
                material.node_tree.nodes.remove(tex_node)
            material.node_tree.nodes.active = active_node
        material.use_nodes = was_using_nodes


def force_cycles_bake_outputs(materials):
    state = []
    for material in materials:
        if material.node_tree is None:
            continue
        outputs = [node for node in material.node_tree.nodes if node.bl_idname == "ShaderNodeOutputMaterial"]
        output_states = []
        for output in outputs:
            output_states.append((output, getattr(output, "target", None), getattr(output, "is_active_output", None)))
        active_output = next((node for node in outputs if getattr(node, "is_active_output", False)), None)
        if active_output is None and outputs:
            active_output = outputs[0]
        if active_output is not None:
            try:
                active_output.target = "ALL"
            except (AttributeError, TypeError, ValueError):
                pass
            try:
                active_output.is_active_output = True
            except (AttributeError, TypeError, ValueError):
                pass
        state.append(output_states)
    return state


def restore_cycles_bake_outputs(state):
    for output_states in state:
        for output, target, is_active_output in output_states:
            try:
                if target is not None:
                    output.target = target
            except (ReferenceError, AttributeError, TypeError, ValueError):
                pass
            try:
                if is_active_output is not None:
                    output.is_active_output = is_active_output
            except (ReferenceError, AttributeError, TypeError, ValueError):
                pass


def material_output_node(material):
    nodes = material.node_tree.nodes
    for node in nodes:
        if node.bl_idname == "ShaderNodeOutputMaterial" and getattr(node, "is_active_output", False):
            return node
    for node in nodes:
        if node.bl_idname == "ShaderNodeOutputMaterial":
            return node
    return nodes.new("ShaderNodeOutputMaterial")


def gfn_toon_normal_source_socket(material):
    if material.node_tree is None:
        return None
    nodes = material.node_tree.nodes
    for node in nodes:
        if node.bl_idname != "ShaderNodeGroup" or node.node_tree is None:
            continue
        if node.node_tree.name != "GFN: Toon preview":
            continue
        normal_input = node.inputs.get("Normal")
        if normal_input is not None and normal_input.is_linked:
            return normal_input.links[0].from_socket

    for node in nodes:
        if node.bl_idname != "ShaderNodeGroup" or node.node_tree is None:
            continue
        if node.node_tree.name != "GFN: Face Normals v1":
            continue
        normal_output = node.outputs.get("Normal")
        if normal_output is not None:
            return normal_output
    return None


def gfn_toon_source_description(material):
    if material.node_tree is None:
        return None
    for node in material.node_tree.nodes:
        if node.bl_idname != "ShaderNodeGroup" or node.node_tree is None:
            continue
        if node.node_tree.name != "GFN: Toon preview":
            continue
        normal_input = node.inputs.get("Normal")
        if normal_input is not None and normal_input.is_linked:
            link = normal_input.links[0]
            from_group = getattr(getattr(link.from_node, "node_tree", None), "name", "")
            return {
                "material": material.name,
                "toon_node": node.name,
                "source_node": link.from_node.name,
                "source_socket": link.from_socket.name,
                "source_group": from_group,
            }
    return None


def object_materials(obj):
    return [slot.material for slot in obj.material_slots if slot.material is not None]


def object_gfn_toon_source_descriptions(obj):
    descriptions = []
    for material in object_materials(obj):
        description = gfn_toon_source_description(material)
        if description is not None:
            descriptions.append(description)
    return descriptions


def gfn_target_score(obj, explicit_obj, active_obj):
    score = 0
    name = obj.name.lower()
    uv_name = obj.data.uv_layers.active.name.lower() if obj.data.uv_layers.active else ""
    if obj == explicit_obj:
        score += 10000
    if obj == active_obj:
        score += 5000
    if obj.visible_get():
        score += 1000
    if not obj.hide_render:
        score += 500
    if "face" in name or "head" in name:
        score += 3000
    if "face" in uv_name:
        score += 2500
    if "body" in uv_name:
        score += 500
    if "eye" in name or "viewer" in name or "sphere" in name or "side" in name:
        score -= 6000
    if "mask" in name and "face" not in uv_name:
        score -= 1000
    score += min(len(obj.data.polygons), 5000) * 0.01
    return score


def _gfn_toon_candidate_for_object(obj, explicit_obj, active_obj):
    if obj is None or obj.type != "MESH":
        return None
    if len(obj.data.polygons) == 0 or obj.data.uv_layers.active is None:
        return None
    descriptions = object_gfn_toon_source_descriptions(obj)
    if not descriptions:
        return None
    return {
        "object": obj,
        "score": gfn_target_score(obj, explicit_obj, active_obj),
        "source_count": len(descriptions),
        "uv_layer": obj.data.uv_layers.active.name,
        "polygon_count": len(obj.data.polygons),
    }


def gfn_toon_bake_target(context, settings):
    explicit_obj = settings.target_mesh if settings.target_mesh and settings.target_mesh.type == "MESH" else None
    active_obj = active_mesh(context)

    if explicit_obj is not None:
        if "nose_normal_preview_materials" in explicit_obj:
            restore_preview_material_state(context, explicit_obj)
        candidate = _gfn_toon_candidate_for_object(explicit_obj, explicit_obj, active_obj)
        if candidate is None:
            return None, []
        return explicit_obj, [candidate]

    ordered = []
    if active_obj is not None:
        ordered.append(active_obj)
    for obj in context.scene.objects:
        if obj.type == "MESH" and obj not in ordered:
            ordered.append(obj)

    candidates = []
    for obj in ordered:
        candidate = _gfn_toon_candidate_for_object(obj, explicit_obj, active_obj)
        if candidate is not None:
            candidates.append(candidate)

    if not candidates:
        return None, []

    candidates.sort(key=lambda item: item["score"], reverse=True)
    return candidates[0]["object"], candidates

def gfn_candidate_report(candidates):
    return [
        {
            "object": item["object"].name,
            "score": item["score"],
            "source_count": item["source_count"],
            "uv_layer": item["uv_layer"],
            "polygon_count": item["polygon_count"],
        }
        for item in candidates
    ]


def bake_image_stats(image):
    width = int(image.size[0])
    height = int(image.size[1])
    pixels = list(image.pixels)
    left = [0.0, 0.0, 0.0]
    right = [0.0, 0.0, 0.0]
    left_count = 0
    right_count = 0
    nonblack = 0
    for y in range(height):
        for x in range(width):
            index = (y * width + x) * 4
            red = pixels[index]
            green = pixels[index + 1]
            blue = pixels[index + 2]
            if red <= 1e-5 and green <= 1e-5 and blue <= 1e-5:
                continue
            nonblack += 1
            target = left if x < width * 0.5 else right
            target[0] += red
            target[1] += green
            target[2] += blue
            if x < width * 0.5:
                left_count += 1
            else:
                right_count += 1

    left_avg = [value / left_count for value in left] if left_count else [0.0, 0.0, 0.0]
    right_avg = [value / right_count for value in right] if right_count else [0.0, 0.0, 0.0]
    return {
        "width": width,
        "height": height,
        "nonblack_pixels": nonblack,
        "left_pixels": left_count,
        "right_pixels": right_count,
        "left_avg_rgb": left_avg,
        "right_avg_rgb": right_avg,
        "left_right_avg_delta_rgb": [right_avg[i] - left_avg[i] for i in range(3)],
    }


def write_gfn_bake_report(path, report):
    report_path = str(Path(path).with_suffix(".gfn_source_report.json"))
    with open(report_path, "w", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2, ensure_ascii=False)
    return report_path

def attach_gfn_toon_source_outputs(materials):
    state = []
    found_count = 0
    for material in materials:
        was_using_nodes = material.use_nodes
        material.use_nodes = True
        nodes = material.node_tree.nodes
        links = material.node_tree.links
        output = material_output_node(material)
        surface_input = output.inputs.get("Surface")
        original_links = []
        if surface_input is not None:
            original_links = [(link.from_socket, link.to_socket) for link in list(surface_input.links)]
            for link in list(surface_input.links):
                links.remove(link)

        temp_nodes = []
        source_socket = gfn_toon_normal_source_socket(material)
        if source_socket is not None:
            found_count += 1
            normalize_node = nodes.new("ShaderNodeVectorMath")
            normalize_node.name = "NoseNormal_GFNSource_Normalize"
            normalize_node.operation = "NORMALIZE"
            temp_nodes.append(normalize_node)
            links.new(source_socket, normalize_node.inputs[0])

            scale_node = nodes.new("ShaderNodeVectorMath")
            scale_node.name = "NoseNormal_GFNSource_Scale"
            scale_node.operation = "SCALE"
            scale_node.inputs[3].default_value = 0.5
            temp_nodes.append(scale_node)
            links.new(normalize_node.outputs[0], scale_node.inputs[0])

            add_node = nodes.new("ShaderNodeVectorMath")
            add_node.name = "NoseNormal_GFNSource_Encode"
            add_node.operation = "ADD"
            add_node.inputs[1].default_value = (0.5, 0.5, 0.5)
            temp_nodes.append(add_node)
            links.new(scale_node.outputs[0], add_node.inputs[0])

            emission_node = nodes.new("ShaderNodeEmission")
            emission_node.name = "NoseNormal_GFNSource_Emission"
            emission_node.inputs["Strength"].default_value = 1.0
            temp_nodes.append(emission_node)
            links.new(add_node.outputs[0], emission_node.inputs["Color"])
        else:
            emission_node = nodes.new("ShaderNodeEmission")
            emission_node.name = "NoseNormal_GFNSource_NeutralEmission"
            emission_node.inputs["Color"].default_value = (0.5, 0.5, 1.0, 1.0)
            emission_node.inputs["Strength"].default_value = 1.0
            temp_nodes.append(emission_node)

        if surface_input is not None:
            links.new(emission_node.outputs["Emission"], surface_input)
        state.append((material, temp_nodes, original_links, was_using_nodes))
    if found_count == 0:
        restore_gfn_toon_source_outputs(state)
        raise ValueError("No GFN: Toon preview Normal source found. Select the head mesh/material that uses Generated Normals, not the Absolute debug output.")
    return state, found_count


def restore_gfn_toon_source_outputs(state):
    for material, temp_nodes, original_links, was_using_nodes in state:
        if material.node_tree is None:
            continue
        links = material.node_tree.links
        for node in temp_nodes:
            if node.name in material.node_tree.nodes:
                material.node_tree.nodes.remove(node)
        for from_socket, to_socket in original_links:
            if from_socket is not None and to_socket is not None:
                try:
                    links.new(from_socket, to_socket)
                except RuntimeError:
                    pass
        material.use_nodes = was_using_nodes

def bake_debug_material_output(context, obj, width, height, path, bake_type):
    if obj.data.uv_layers.active is None:
        raise ValueError("Bake target mesh has no active UV map.")

    if obj.name not in context.view_layer.objects:
        raise ValueError("目标不在当前视图层中，请先启用目标所在的集合。")

    materials = material_bake_targets(obj)
    image = create_debug_bake_image(width, height)
    node_state = attach_bake_image_nodes(materials, image)
    output_state = force_cycles_bake_outputs(materials)

    scene = context.scene
    view_layer = context.view_layer
    old_engine = scene.render.engine
    old_active = view_layer.objects.active
    old_selected = list(context.selected_objects)
    old_mode = getattr(context.object, "mode", "OBJECT") if context.object else "OBJECT"
    old_use_selected = scene.render.bake.use_selected_to_active
    old_margin = scene.render.bake.margin
    # A target chosen in our dropdown need not be selectable in the invoking
    # viewport: a saved preview workspace may isolate only its display proxy.
    space = getattr(context, "space_data", None)
    isolated = space is not None and space.type == "VIEW_3D" and space.local_view is not None
    old_local_member = obj.local_view_get(space) if isolated else False
    old_hidden = obj.hide_get(view_layer=view_layer)
    old_hide_viewport = obj.hide_viewport
    old_hide_render = obj.hide_render
    old_hide_select = obj.hide_select
    old_target_selected = obj.select_get(view_layer=view_layer)

    try:
        if context.object and context.object.mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        for selected in old_selected:
            selected.select_set(False)
        obj.hide_viewport = False
        obj.hide_render = False
        obj.hide_select = False
        obj.hide_set(False, view_layer=view_layer)
        if isolated:
            obj.local_view_set(space, True)
        obj.select_set(True)
        view_layer.objects.active = obj

        scene.render.engine = "CYCLES"
        scene.render.bake.use_selected_to_active = False
        scene.render.bake.margin = 4

        view_layer.update()
        with context.temp_override(object=obj, active_object=obj,
                selected_objects=[obj], selected_editable_objects=[obj]):
            if bake_type == "DIFFUSE":
                bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, use_clear=True, margin=4)
            else:
                bpy.ops.object.bake(type="EMIT", use_clear=True, margin=4)

        os.makedirs(os.path.dirname(path), exist_ok=True)
        image.filepath_raw = path
        image.file_format = "PNG"
        image.save()
    finally:
        restore_cycles_bake_outputs(output_state)
        restore_bake_image_nodes(node_state)
        scene.render.bake.use_selected_to_active = old_use_selected
        scene.render.bake.margin = old_margin
        scene.render.engine = old_engine
        for selected in context.selected_objects:
            selected.select_set(False)
        for selected in old_selected:
            if selected.name in bpy.data.objects:
                selected.select_set(True)
        obj.select_set(old_target_selected, view_layer=view_layer)
        if isolated:
            obj.local_view_set(space, old_local_member)
        obj.hide_set(old_hidden, view_layer=view_layer)
        obj.hide_viewport = old_hide_viewport
        obj.hide_render = old_hide_render
        obj.hide_select = old_hide_select
        view_layer.objects.active = (
            old_active if old_active and old_active.name in view_layer.objects else None
        )
        if old_active and old_active.name in bpy.data.objects and old_mode != "OBJECT":
            try:
                bpy.ops.object.mode_set(mode=old_mode)
            except RuntimeError:
                pass

    return image


def gfn_toon_source_bake_image(context, settings, obj, width, height, path):
    materials = material_bake_targets(obj)
    state, _found_count = attach_gfn_toon_source_outputs(materials)
    try:
        return bake_debug_material_output(context, obj, width, height, path, "EMIT")
    finally:
        restore_gfn_toon_source_outputs(state)


def sdf_preview_uses_light_object(settings):
    mode = getattr(settings, "sdf_preview_light_mode", None)
    if mode in {"OBJECT", "MANUAL"}:
        return mode == "OBJECT"
    return bool(getattr(settings, "shadow_preview_follow_light", False))


def validate_sdf_preview_light(settings):
    if not sdf_preview_uses_light_object(settings):
        return
    light_obj = getattr(settings, "shadow_preview_light_object", None)
    if light_obj is None or light_obj.type != "LIGHT":
        raise ValueError("灯光对象模式需要指定有效的 Blender 灯光，请选择灯光后点击 Pick Light。")


def shadow_preview_light(settings, preview_obj=None, require_valid_object=True):
    from . import nose_toon_normal_baker_shadow_atlas_light as atlas_light
    light_obj = getattr(settings, "shadow_preview_light_object", None)
    use_light_object = sdf_preview_uses_light_object(settings)
    if use_light_object and (light_obj is None or light_obj.type != "LIGHT"):
        if require_valid_object:
            validate_sdf_preview_light(settings)
        use_light_object = False
    if preview_obj is not None and use_light_object:
        if light_obj.data and light_obj.data.type in {"SUN", "AREA", "SPOT"}:
            world_dir = light_obj.matrix_world.to_quaternion() @ Vector((0.0, 0.0, -1.0))
        else:
            world_dir = Vector(light_obj.matrix_world.translation) - Vector(preview_obj.matrix_world.translation)
        if getattr(settings, "shadow_preview_invert_light", False):
            world_dir = -world_dir
        local_dir = preview_obj.matrix_world.inverted().to_3x3() @ world_dir
        return atlas_light.project_light(settings, preview_obj, normalize((local_dir.x, local_dir.y, local_dir.z)))

    rotation = Euler(
        (
            math.radians(settings.shadow_preview_light_rotation_x),
            math.radians(settings.shadow_preview_light_rotation_y),
            math.radians(settings.shadow_preview_light_rotation_z),
        ),
        "XYZ",
    )
    local_dir = rotation.to_matrix() @ Vector((0.0, 0.0, -1.0))
    if getattr(settings, "shadow_preview_invert_light", False):
        local_dir = -local_dir
    return atlas_light.project_light(settings, preview_obj, normalize((local_dir.x, local_dir.y, local_dir.z)))


def shadow_preview_value(ndotl, threshold, softness):
    if softness <= 1e-6:
        return 1.0 if ndotl >= threshold else 0.0
    return _core.smoothstep(threshold - softness, threshold + softness, ndotl)


def shadow_preview_pixels_for_light(settings, normal_pixels, light):
    threshold = settings.shadow_preview_threshold
    softness = max(settings.shadow_preview_softness, 0.0)
    preview_pixels = []
    for red, green, blue, alpha in normal_pixels:
        if max(red, green, blue) <= 3:
            preview_pixels.append((0, 0, 0, alpha))
            continue
        normal = decode_normal_pixel(red / 255.0, green / 255.0, blue / 255.0, False)
        ndotl = normal[0] * light[0] + normal[1] * light[1] + normal[2] * light[2]
        value = int(round(shadow_preview_value(ndotl, threshold, softness) * 255.0))
        preview_pixels.append((value, value, value, alpha))
    return preview_pixels


def additive_shadow_preview_pixels_for_light(settings, source_pixels, patched_pixels, light, width=None, height=None):
    threshold = settings.shadow_preview_threshold
    softness = max(settings.shadow_preview_softness, 0.0)
    preview_pixels = []
    pixel_count = min(len(source_pixels), len(patched_pixels) * 4) // 4
    if width is None:
        width = max(1, int(round(math.sqrt(pixel_count))))
    if height is None:
        height = max(1, int(math.ceil(pixel_count / max(width, 1))))
    core_settings = core_settings_from_ui(settings, width, height)
    use_spatial_attach = float(getattr(core_settings, "shadow_attach_strength", 0.0)) > 1e-6
    base_normals = decoded_base_normals(core_settings, source_pixels, False) if use_spatial_attach else None
    spatial_weights = _core.shadow_attach_spatial_weights(core_settings, base_normals)
    single_shadow_side = getattr(settings, "shadow_preview_single_patch_side", True)
    for pixel_index in range(pixel_count):
        source_index = pixel_index * 4
        patched_pixel = patched_pixels[pixel_index]
        source_rgb = source_pixels[source_index:source_index + 3]
        if max(source_rgb) <= 0.012 and max(patched_pixel[:3]) <= 3:
            preview_pixels.append((0, 0, 0, patched_pixel[3]))
            continue
        base = base_normals[pixel_index] if base_normals is not None else decode_normal_pixel(source_pixels[source_index], source_pixels[source_index + 1], source_pixels[source_index + 2], False)
        patched = decode_normal_pixel(patched_pixel[0] / 255.0, patched_pixel[1] / 255.0, patched_pixel[2] / 255.0, False)
        u = ((pixel_index % width) + 0.5) / width
        v = ((pixel_index // width) + 0.5) / height
        region_mask = max(primary_mask_value(u, v, core_settings), mirrored_mask_value(u, v, core_settings))
        gate = rembrandt_patch_side_gate(u, settings.mirror_u_center, light[0], single_shadow_side)
        spatial_weight = spatial_weights[pixel_index] if spatial_weights is not None else None
        attach_gate = _core.shadow_attach_region_mask(u, v, core_settings, 0.0, spatial_weight)
        if region_mask <= 1e-6:
            gate = attach_gate
        base_value = _core.toon_shadow_value(base, light, threshold, softness)
        if gate <= 0.0:
            shadow_value = base_value
        else:
            patch_value = _core.toon_shadow_value(patched, light, threshold, softness)
            spatial_weight = spatial_weights[pixel_index] if spatial_weights is not None else None
            shadow_value = _core.small_region_stabilized_toon_shadow_value(
                u,
                v,
                core_settings,
                light,
                threshold=threshold,
                softness=softness,
                base_value=base_value,
                patch_value=patch_value,
                patch_weight=gate,
                base_normal=base,
                shadow_attach_spatial_weight=spatial_weight,
            )
        value = int(round(shadow_value * 255.0))
        preview_pixels.append((value, value, value, patched_pixel[3]))
    return preview_pixels


def gfn_shadow_preview_pixels(settings, core_settings, source_pixels, preview_obj=None):
    patched_pixels = normal_patch_pixels(core_settings, source_pixels, flip_green=False, object_space_patch=True)
    light = shadow_preview_light(settings, preview_obj)
    return additive_shadow_preview_pixels_for_light(settings, source_pixels, patched_pixels, light, core_settings.width, core_settings.height)


def rembrandt_validation_light_set(settings, preview_obj=None):
    return [
        ("Left Local +X", normalize((1.0, 0.0, 0.0))),
        ("Right Local -X", normalize((-1.0, 0.0, 0.0))),
        ("Front Local +Z", normalize((0.0, 0.0, 1.0))),
        ("Current Preview Light", shadow_preview_light(settings, preview_obj, require_valid_object=False)),
    ]


def compose_horizontal_tiles(tile_pixels, width, height):
    if not tile_pixels:
        return []
    atlas = []
    for y in range(height):
        start = y * width
        end = start + width
        for tile in tile_pixels:
            atlas.extend(tile[start:end])
    return atlas


def rembrandt_light_set_output_path(settings):
    path = Path(output_path(settings))
    return str(path.with_name(f"{path.stem}_light_set.png"))


def write_light_set_report(path, report):
    report_path = str(Path(path).with_suffix(".light_set_report.json"))
    with open(report_path, "w", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2, ensure_ascii=False)
    return report_path


def create_or_update_preview_image(width, height, pixels, image_name="Nose_Normal_GFN_Shadow_Preview"):
    image = bpy.data.images.get(image_name)
    if image is not None and (int(image.size[0]) != width or int(image.size[1]) != height):
        bpy.data.images.remove(image)
        image = None
    if image is None:
        image = bpy.data.images.new(image_name, width=width, height=height, alpha=True)
    try:
        image.colorspace_settings.name = "Non-Color"
    except (TypeError, ValueError):
        pass
    image.pixels.foreach_set(pixels_to_float_buffer(pixels))
    image.update()
    return image



def create_or_update_preview_image_from_float_buffer(width, height, buffer, image_name="Nose_Normal_GFN_Shadow_Preview"):
    image = bpy.data.images.get(image_name)
    if image is not None and (int(image.size[0]) != width or int(image.size[1]) != height):
        bpy.data.images.remove(image)
        image = None
    if image is None:
        image = bpy.data.images.new(image_name, width=width, height=height, alpha=True)
    try:
        image.colorspace_settings.name = "Non-Color"
    except (TypeError, ValueError):
        pass
    image.pixels.foreach_set(buffer)
    image.update()
    return image
def preview_control_signature(settings, preview_obj):
    light = shadow_preview_light(settings, preview_obj)
    return [
        round(float(light[0]), 5),
        round(float(light[1]), 5),
        round(float(light[2]), 5),
        round(float(settings.mirror_u_center), 5),
        1.0 if getattr(settings, "shadow_preview_single_patch_side", True) else 0.0,
        round(float(settings.shadow_preview_threshold), 5),
        round(float(settings.shadow_preview_softness), 5),
    ]


def set_float_socket_value(socket, value, epsilon=0.000001):
    if abs(float(socket.default_value) - float(value)) > epsilon:
        socket.default_value = value


def set_preview_material_light_only(material, settings, preview_obj):
    if material.node_tree is None:
        return
    light_node = material.node_tree.nodes.get("NoseNormal_GFNShadowPreview_Light")
    if light_node is None:
        return
    light = shadow_preview_light(settings, preview_obj)
    for index, value in enumerate(light):
        set_float_socket_value(light_node.inputs[index], value)

def set_preview_material_controls(material, settings, preview_obj):
    if material.node_tree is None:
        return
    nodes = material.node_tree.nodes
    ramp_node = nodes.get("NoseNormal_GFNShadowPreview_Ramp")
    mirror_center_node = nodes.get("NoseNormal_GFNShadowPreview_MirrorUCenter")
    single_side_node = nodes.get("NoseNormal_GFNShadowPreview_SinglePatchSide")
    if mirror_center_node is not None:
        set_float_socket_value(mirror_center_node.outputs[0], settings.mirror_u_center)
    if single_side_node is not None:
        set_float_socket_value(single_side_node.outputs[0], 1.0 if getattr(settings, "shadow_preview_single_patch_side", True) else 0.0)
    set_preview_material_light_only(material, settings, preview_obj)
    if ramp_node is not None:
        threshold = max(-1.0, min(1.0, settings.shadow_preview_threshold))
        softness = max(settings.shadow_preview_softness, 0.0)
        center = (threshold + 1.0) * 0.5
        half_softness = softness * 0.5
        lower = max(0.0, min(1.0, center - half_softness))
        upper = max(0.0, min(1.0, center + half_softness))
        if upper <= lower + 0.0001:
            upper = min(1.0, lower + 0.0001)
        ramp = ramp_node.color_ramp
        target_interpolation = "LINEAR" if softness > 1e-6 else "CONSTANT"
        if ramp.interpolation != target_interpolation:
            ramp.interpolation = target_interpolation
        if abs(ramp.elements[0].position - lower) > 0.000001:
            ramp.elements[0].position = lower
        if abs(ramp.elements[1].position - upper) > 0.000001:
            ramp.elements[1].position = upper
        if tuple(ramp.elements[0].color) != (0.0, 0.0, 0.0, 1.0):
            ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
        if tuple(ramp.elements[1].color) != (1.0, 1.0, 1.0, 1.0):
            ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)


def update_shadow_preview_controls_for_scene(scene, force=False):
    settings = getattr(scene, "nose_toon_normal_settings", None)
    if settings is None:
        return False
    obj_name = scene.get("nose_normal_preview_object", "")
    if not obj_name or obj_name not in bpy.data.objects:
        return False
    preview_obj = bpy.data.objects[obj_name]
    material = bpy.data.materials.get("Nose Normal GFN Shadow Preview")
    if material is None:
        return False
    signature = preview_control_signature(settings, preview_obj)
    if not force and list(scene.get("nose_normal_preview_control_signature", [])) == signature:
        return False
    scene["nose_normal_preview_control_signature"] = signature
    set_preview_material_controls(material, settings, preview_obj)
    return True


def run_scheduled_shadow_preview_controls_refresh():
    global _preview_controls_timer_pending
    _preview_controls_timer_pending = False
    for scene in bpy.data.scenes:
        if scene.get("nose_normal_preview_controls_dirty", False):
            scene["nose_normal_preview_controls_dirty"] = False
            update_shadow_preview_controls_for_scene(scene)
    return None


def schedule_shadow_preview_controls_refresh(scene):
    global _preview_controls_timer_pending
    scene["nose_normal_preview_controls_dirty"] = True
    if _preview_controls_timer_pending:
        return
    _preview_controls_timer_pending = True
    try:
        _register_owned_timer(
            run_scheduled_shadow_preview_controls_refresh,
            first_interval=0.03,
        )
    except ValueError:
        _preview_controls_timer_pending = False


@persistent
def nose_normal_preview_depsgraph_handler(scene, _depsgraph):
    settings = getattr(scene, "nose_toon_normal_settings", None)
    if settings is None:
        return
    cache = _sdf_preview_cache.get(scene.name)
    if cache is not None and scene.get("nose_normal_sdf_preview_active", False):
        obj = bpy.data.objects.get(cache.get("object_name", ""))
        if obj is not None:
            guide_signature = anatomy_guide_signature(obj)
            cached_signature = cache.get("anatomy_cache", {}).get("guide_signature")
            if cached_signature != guide_signature:
                scene["nose_normal_sdf_anatomy_dirty"] = True
                cache.get("anatomy_cache", {})["guide_signature"] = guide_signature
                schedule_sdf_preview_refresh(scene, rebuild_patch=True, interactive=True)
    if sdf_preview_uses_light_object(settings) and getattr(settings, "shadow_preview_light_object", None):
        if scene.get("nose_normal_sdf_preview_active", False):
            light_object = settings.shadow_preview_light_object
            signature = tuple(
                round(float(value), 6)
                for row in light_object.matrix_world
                for value in row
            )
            if tuple(scene.get("nose_normal_sdf_light_object_signature", ())) != signature:
                scene["nose_normal_sdf_light_object_signature"] = list(signature)
                schedule_sdf_preview_refresh(scene, rebuild_patch=False, interactive=True)
        else:
            schedule_shadow_preview_controls_refresh(scene)


def preview_material_for_image(image, settings, preview_obj, source_image=None):
    material = bpy.data.materials.get("Nose Normal GFN Shadow Preview")
    if material is None:
        material = bpy.data.materials.new("Nose Normal GFN Shadow Preview")
    material.diffuse_color = (1.0, 1.0, 1.0, 1.0)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    for node in list(nodes):
        nodes.remove(node)

    light_node = nodes.new("ShaderNodeCombineXYZ")
    light_node.name = "NoseNormal_GFNShadowPreview_Light"
    light_node.label = "Preview Light Direction"
    light_node.location = (-430, -260)

    light_normalize = nodes.new("ShaderNodeVectorMath")
    light_normalize.name = "NoseNormal_GFNShadowPreview_NormalizeLight"
    light_normalize.operation = "NORMALIZE"
    light_normalize.location = (-230, -260)
    links.new(light_node.outputs["Vector"], light_normalize.inputs[0])

    texcoord_node = nodes.new("ShaderNodeTexCoord")
    texcoord_node.name = "NoseNormal_GFNShadowPreview_TexCoord"
    texcoord_node.label = "UV For Patch Side Gate"
    texcoord_node.location = (-980, -420)

    uv_split_node = nodes.new("ShaderNodeSeparateXYZ")
    uv_split_node.name = "NoseNormal_GFNShadowPreview_UVSplit"
    uv_split_node.location = (-760, -420)
    links.new(texcoord_node.outputs["UV"], uv_split_node.inputs["Vector"])

    light_split_node = nodes.new("ShaderNodeSeparateXYZ")
    light_split_node.name = "NoseNormal_GFNShadowPreview_LightSplit"
    light_split_node.location = (-20, -300)
    links.new(light_normalize.outputs["Vector"], light_split_node.inputs["Vector"])

    mirror_center_node = nodes.new("ShaderNodeValue")
    mirror_center_node.name = "NoseNormal_GFNShadowPreview_MirrorUCenter"
    mirror_center_node.label = "Mirror U Center"
    mirror_center_node.outputs[0].default_value = settings.mirror_u_center
    mirror_center_node.location = (-760, -560)

    single_side_node = nodes.new("ShaderNodeValue")
    single_side_node.name = "NoseNormal_GFNShadowPreview_SinglePatchSide"
    single_side_node.label = "Single Shadow-Side Patch"
    single_side_node.outputs[0].default_value = 1.0 if getattr(settings, "shadow_preview_single_patch_side", True) else 0.0
    single_side_node.location = (-760, -640)

    def add_math_node(name, operation, location, label=None):
        node = nodes.new("ShaderNodeMath")
        node.name = name
        if label:
            node.label = label
        node.operation = operation
        node.location = location
        return node

    u_gt_center = add_math_node("NoseNormal_GFNShadowPreview_UgtCenter", "GREATER_THAN", (-520, -410))
    links.new(uv_split_node.outputs["X"], u_gt_center.inputs[0])
    links.new(mirror_center_node.outputs[0], u_gt_center.inputs[1])

    center_gt_u = add_math_node("NoseNormal_GFNShadowPreview_CenterGtU", "GREATER_THAN", (-520, -480))
    links.new(mirror_center_node.outputs[0], center_gt_u.inputs[0])
    links.new(uv_split_node.outputs["X"], center_gt_u.inputs[1])

    light_lt_zero = add_math_node("NoseNormal_GFNShadowPreview_LightLtZero", "LESS_THAN", (170, -260))
    links.new(light_split_node.outputs["X"], light_lt_zero.inputs[0])
    light_lt_zero.inputs[1].default_value = 0.0

    light_gt_zero = add_math_node("NoseNormal_GFNShadowPreview_LightGtZero", "GREATER_THAN", (170, -330))
    links.new(light_split_node.outputs["X"], light_gt_zero.inputs[0])
    light_gt_zero.inputs[1].default_value = 0.0

    right_patch_gate = add_math_node("NoseNormal_GFNShadowPreview_RightPatchGate", "MULTIPLY", (390, -350))
    links.new(u_gt_center.outputs[0], right_patch_gate.inputs[0])
    links.new(light_lt_zero.outputs[0], right_patch_gate.inputs[1])

    left_patch_gate = add_math_node("NoseNormal_GFNShadowPreview_LeftPatchGate", "MULTIPLY", (390, -430))
    links.new(center_gt_u.outputs[0], left_patch_gate.inputs[0])
    links.new(light_gt_zero.outputs[0], left_patch_gate.inputs[1])

    raw_side_gate = add_math_node("NoseNormal_GFNShadowPreview_RawPatchSideGate", "MAXIMUM", (600, -390))
    links.new(right_patch_gate.outputs[0], raw_side_gate.inputs[0])
    links.new(left_patch_gate.outputs[0], raw_side_gate.inputs[1])

    light_abs = add_math_node("NoseNormal_GFNShadowPreview_PatchLightAbs", "ABSOLUTE", (390, -270))
    links.new(light_split_node.outputs["X"], light_abs.inputs[0])

    patch_side_fade = nodes.new("ShaderNodeMapRange")
    patch_side_fade.name = "NoseNormal_GFNShadowPreview_PatchSideFade"
    patch_side_fade.label = "Patch Side Fade"
    patch_side_fade.inputs[1].default_value = 0.06
    patch_side_fade.inputs[2].default_value = 0.22
    patch_side_fade.inputs[3].default_value = 0.0
    patch_side_fade.inputs[4].default_value = 1.0
    patch_side_fade.location = (600, -275)
    try:
        patch_side_fade.clamp = True
    except (AttributeError, TypeError):
        pass
    links.new(light_abs.outputs[0], patch_side_fade.inputs[0])

    faded_side_gate = add_math_node("NoseNormal_GFNShadowPreview_FadedPatchSideGate", "MULTIPLY", (810, -390), "Smooth Patch Side Gate")
    links.new(raw_side_gate.outputs[0], faded_side_gate.inputs[0])
    links.new(patch_side_fade.outputs["Result"], faded_side_gate.inputs[1])

    single_side_bypass = add_math_node("NoseNormal_GFNShadowPreview_SinglePatchBypass", "SUBTRACT", (810, -510))
    single_side_bypass.inputs[0].default_value = 1.0
    links.new(single_side_node.outputs[0], single_side_bypass.inputs[1])

    patch_side_gate = add_math_node("NoseNormal_GFNShadowPreview_PatchSideGate", "MAXIMUM", (1020, -440), "Patch Side Gate")
    links.new(faded_side_gate.outputs[0], patch_side_gate.inputs[0])
    links.new(single_side_bypass.outputs[0], patch_side_gate.inputs[1])
    def add_normal_dot_chain(normal_image, label, name_suffix, y_offset):
        tex_node = nodes.new("ShaderNodeTexImage")
        tex_node.name = f"NoseNormal_GFNShadowPreview_{name_suffix}Texture"
        tex_node.label = label
        tex_node.image = normal_image
        tex_node.location = (-980, y_offset)

        scale_node = nodes.new("ShaderNodeVectorMath")
        scale_node.name = f"NoseNormal_GFNShadowPreview_{name_suffix}DecodeScale"
        scale_node.operation = "SCALE"
        scale_node.inputs[3].default_value = 2.0
        scale_node.location = (-750, y_offset)

        add_node = nodes.new("ShaderNodeVectorMath")
        add_node.name = f"NoseNormal_GFNShadowPreview_{name_suffix}DecodeOffset"
        add_node.operation = "ADD"
        add_node.inputs[1].default_value = (-1.0, -1.0, -1.0)
        add_node.location = (-530, y_offset)

        normal_node = nodes.new("ShaderNodeVectorMath")
        normal_node.name = f"NoseNormal_GFNShadowPreview_{name_suffix}NormalizeNormal"
        normal_node.operation = "NORMALIZE"
        normal_node.location = (-310, y_offset)

        dot_node = nodes.new("ShaderNodeVectorMath")
        dot_node.name = f"NoseNormal_GFNShadowPreview_{name_suffix}Dot"
        dot_node.operation = "DOT_PRODUCT"
        dot_node.location = (-80, y_offset)

        links.new(tex_node.outputs["Color"], scale_node.inputs[0])
        links.new(scale_node.outputs["Vector"], add_node.inputs[0])
        links.new(add_node.outputs["Vector"], normal_node.inputs[0])
        links.new(normal_node.outputs["Vector"], dot_node.inputs[0])
        links.new(light_normalize.outputs["Vector"], dot_node.inputs[1])
        return dot_node.outputs["Value"]

    source_dot_output = None
    if source_image is not None:
        source_dot_output = add_normal_dot_chain(source_image, "GFN Source Normal", "Source", 160)
    patched_dot_output = add_normal_dot_chain(image, "GFN + Nose Patched Normal", "Patched", -40)

    dot_output = patched_dot_output
    if source_dot_output is not None:
        patch_times_gate = add_math_node("NoseNormal_GFNShadowPreview_PatchDotTimesGate", "MULTIPLY", (120, -70))
        links.new(patched_dot_output, patch_times_gate.inputs[0])
        links.new(patch_side_gate.outputs[0], patch_times_gate.inputs[1])

        inactive_weight = add_math_node("NoseNormal_GFNShadowPreview_PatchInactiveWeight", "SUBTRACT", (120, -170))
        inactive_weight.inputs[0].default_value = 1.0
        links.new(patch_side_gate.outputs[0], inactive_weight.inputs[1])

        inactive_dot = add_math_node("NoseNormal_GFNShadowPreview_PatchInactiveDot", "MULTIPLY", (330, -170))
        links.new(inactive_weight.outputs[0], inactive_dot.inputs[0])
        inactive_dot.inputs[1].default_value = -1.0

        gated_patch_dot = add_math_node("NoseNormal_GFNShadowPreview_GatedPatchDot", "ADD", (540, -70))
        links.new(patch_times_gate.outputs[0], gated_patch_dot.inputs[0])
        links.new(inactive_dot.outputs[0], gated_patch_dot.inputs[1])

        max_node = add_math_node("NoseNormal_GFNShadowPreview_AdditiveMax", "MAXIMUM", (740, 70), "Max(Source, Shadow-Side Rembrandt Patch)")
        links.new(source_dot_output, max_node.inputs[0])
        links.new(gated_patch_dot.outputs[0], max_node.inputs[1])
        dot_output = max_node.outputs["Value"]

    map_node = nodes.new("ShaderNodeMapRange")
    map_node.name = "NoseNormal_GFNShadowPreview_MapDot"
    map_node.inputs[1].default_value = -1.0
    map_node.inputs[2].default_value = 1.0
    map_node.inputs[3].default_value = 0.0
    map_node.inputs[4].default_value = 1.0
    map_node.location = (330, 70)
    try:
        map_node.clamp = True
    except (AttributeError, TypeError):
        pass

    ramp_node = nodes.new("ShaderNodeValToRGB")
    ramp_node.name = "NoseNormal_GFNShadowPreview_Ramp"
    ramp_node.label = "Preview Threshold"
    ramp_node.location = (540, 70)

    emission_node = nodes.new("ShaderNodeEmission")
    emission_node.name = "NoseNormal_GFNShadowPreview_Emission"
    emission_node.inputs["Strength"].default_value = 1.0
    emission_node.location = (760, 70)
    output_node = nodes.new("ShaderNodeOutputMaterial")
    output_node.location = (970, 70)

    links.new(dot_output, map_node.inputs[0])
    links.new(map_node.outputs["Result"], ramp_node.inputs[0])
    links.new(ramp_node.outputs["Color"], emission_node.inputs["Color"])
    links.new(emission_node.outputs["Emission"], output_node.inputs["Surface"])

    set_preview_material_controls(material, settings, preview_obj)
    return material

def store_preview_material_state(obj):
    if "nose_normal_preview_materials" in obj:
        return
    state = {
        "materials": [material.name if material is not None else "" for material in obj.data.materials],
        "polygon_material_indices": [poly.material_index for poly in obj.data.polygons],
    }
    obj["nose_normal_preview_materials"] = json.dumps(state)
    obj["nose_normal_preview_object"] = obj.name


def assign_preview_material(context, obj, material):
    view_layer = context.view_layer
    old_active = view_layer.objects.active
    old_mode = getattr(context.object, "mode", "OBJECT") if context.object else "OBJECT"
    try:
        if context.object and context.object.mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        store_preview_material_state(obj)
        obj.data.materials.clear()
        obj.data.materials.append(material)
        for poly in obj.data.polygons:
            poly.material_index = 0
        context.scene["nose_normal_preview_object"] = obj.name
    finally:
        if old_active and old_active.name in bpy.data.objects:
            view_layer.objects.active = old_active
        if old_active and old_active.name in bpy.data.objects and old_mode != "OBJECT":
            try:
                bpy.ops.object.mode_set(mode=old_mode)
            except RuntimeError:
                pass


def preview_restore_target(context):
    active = active_mesh(context)
    if active is not None and "nose_normal_preview_materials" in active:
        return active
    name = context.scene.get("nose_normal_preview_object", "")
    if name and name in bpy.data.objects:
        obj = bpy.data.objects[name]
        if obj.type == "MESH" and "nose_normal_preview_materials" in obj:
            return obj
    for obj in context.scene.objects:
        if obj.type == "MESH" and "nose_normal_preview_materials" in obj:
            return obj
    return None


def restore_preview_material_state(context, obj):
    view_layer = context.view_layer
    old_active = view_layer.objects.active
    old_mode = getattr(context.object, "mode", "OBJECT") if context.object else "OBJECT"
    try:
        if context.object and context.object.mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        state = json.loads(obj["nose_normal_preview_materials"])
        obj.data.materials.clear()
        for material_name in state.get("materials", []):
            material = bpy.data.materials.get(material_name)
            if material is not None:
                obj.data.materials.append(material)
        material_count = len(obj.data.materials)
        for poly, material_index in zip(obj.data.polygons, state.get("polygon_material_indices", [])):
            poly.material_index = min(int(material_index), max(0, material_count - 1))
        del obj["nose_normal_preview_materials"]
        if "nose_normal_preview_object" in obj:
            del obj["nose_normal_preview_object"]
        if context.scene.get("nose_normal_preview_object", "") == obj.name:
            del context.scene["nose_normal_preview_object"]
        context.scene["nose_normal_sdf_preview_active"] = False
        _sdf_preview_cache.pop(context.scene.name, None)
        for key in tuple(_sdf_preview_resolution_levels):
            if key[0] == context.scene.name:
                _sdf_preview_resolution_levels.pop(key, None)
    finally:
        if old_active and old_active.name in bpy.data.objects:
            view_layer.objects.active = old_active
        if old_active and old_active.name in bpy.data.objects and old_mode != "OBJECT":
            try:
                bpy.ops.object.mode_set(mode=old_mode)
            except RuntimeError:
                pass


def eye_sync_object(settings, scene):
    head = getattr(settings, "target_mesh", None)
    selected = getattr(settings, "sdf_eye_mesh", None)
    if selected is not None and selected is not head and selected.type == "MESH":
        return selected
    exact = bpy.data.objects.get("Eyes")
    if exact is not None and exact is not head and exact.type == "MESH":
        return exact
    for obj in scene.objects:
        if obj is not head and obj.type == "MESH" and obj.name.lower().startswith("eyes"):
            return obj
    return None


def _eye_mesh_components(mesh):
    adjacency = [[] for _vertex in mesh.vertices]
    for edge in mesh.edges:
        left, right = (int(value) for value in edge.vertices)
        adjacency[left].append(right)
        adjacency[right].append(left)
    remaining = set(range(len(mesh.vertices)))
    components = []
    while remaining:
        start = remaining.pop()
        stack = [start]
        component = [start]
        while stack:
            current = stack.pop()
            for neighbor in adjacency[current]:
                if neighbor in remaining:
                    remaining.remove(neighbor)
                    stack.append(neighbor)
                    component.append(neighbor)
        components.append(tuple(sorted(component)))
    return tuple(sorted(components, key=lambda values: min(values)))


def _eye_vertex_uvs(mesh, layer_name="UV_Extended"):
    layer = mesh.uv_layers.get(layer_name)
    if layer is None:
        raise ValueError("Eyes 缺少不重叠的 UV_Extended，无法同步或导出 Eye SDF。")
    sums = [[0.0, 0.0, 0] for _vertex in mesh.vertices]
    for loop in mesh.loops:
        uv = layer.data[loop.index].uv
        target = sums[int(loop.vertex_index)]
        target[0] += float(uv.x)
        target[1] += float(uv.y)
        target[2] += 1
    if any(value[2] <= 0 for value in sums):
        raise ValueError("UV_Extended 存在没有有效 UV 的 Eyes 顶点。")
    return tuple((value[0] / value[2], value[1] / value[2]) for value in sums)


def _nearest_eye_socket_samples(projected_positions, components, head_surface, sample_count=32):
    covered = tuple(
        index for index, enabled in enumerate(head_surface["covered"]) if enabled
    )
    if not covered:
        raise ValueError("Head 表面缓存为空，无法匹配眼眶边界。")
    head_positions = head_surface["positions"]
    source_points = tuple(
        (float(head_positions[index][0]), float(head_positions[index][2]))
        for index in covered
    )
    targets = []
    ranges = []
    for component in components:
        xs = [float(projected_positions[index][0]) for index in component]
        zs = [float(projected_positions[index][1]) for index in component]
        center_x = 0.5 * (min(xs) + max(xs))
        center_z = 0.5 * (min(zs) + max(zs))
        radius_x = max(1.0e-6, 0.58 * (max(xs) - min(xs)))
        radius_z = max(1.0e-6, 0.58 * (max(zs) - min(zs)))
        start = len(targets)
        targets.extend(
            (
                center_x + math.cos(2.0 * math.pi * sample_index / int(sample_count)) * radius_x,
                center_z + math.sin(2.0 * math.pi * sample_index / int(sample_count)) * radius_z,
            )
            for sample_index in range(int(sample_count))
        )
        ranges.append((start, len(targets)))

    nearest = _eye_sync.nearest_point_indices_2d(source_points, targets)
    return tuple(
        tuple(int(covered[nearest[index]]) for index in range(start, end))
        for start, end in ranges
    )


def ensure_eye_sync_cache(context, settings, head_obj, cache_level):
    eye_obj = eye_sync_object(settings, context.scene)
    if eye_obj is None:
        return None
    width = int(cache_level["width"])
    height = int(cache_level["height"])
    raster_width = min(width, EYE_SYNC_PREVIEW_RASTER_MAX)
    raster_height = min(height, EYE_SYNC_PREVIEW_RASTER_MAX)
    signature = (
        eye_obj.name,
        int(len(eye_obj.data.vertices)),
        int(len(eye_obj.data.polygons)),
        raster_width,
        raster_height,
        head_obj.name,
    )
    current = cache_level.get("eye_sync_cache")
    if current is not None and current.get("signature") == signature:
        return current
    depsgraph = context.evaluated_depsgraph_get()
    evaluated = eye_obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    try:
        components = _eye_mesh_components(mesh)
        if len(components) != 2:
            raise ValueError("Eyes 必须包含两个独立眼球组件。")
        transform = head_obj.matrix_world.inverted() @ eye_obj.matrix_world
        positions = tuple(
            transform @ vertex.co
            for vertex in mesh.vertices
        )
        projected = tuple((float(value.x), float(value.z)) for value in positions)
        vertex_uvs = _eye_vertex_uvs(mesh, "UV_Extended")
        mesh.calc_loop_triangles()
        uv_layer = mesh.uv_layers.get("UV_Extended")
        triangles = tuple(
            tuple(int(value) for value in triangle.vertices)
            for triangle in mesh.loop_triangles
        )
        triangle_uvs = tuple(
            tuple(
                (
                    float(uv_layer.data[loop_index].uv.x),
                    float(uv_layer.data[loop_index].uv.y),
                )
                for loop_index in triangle.loops
            )
            for triangle in mesh.loop_triangles
        )
        sockets = _nearest_eye_socket_samples(
            projected,
            components,
            cache_level["anatomy_cache"]["surface"],
        )
        transfer = _eye_sync.build_eye_sync_cache(
            projected_positions=projected,
            component_vertices=components,
            vertex_uvs=vertex_uvs,
            socket_head_indices=sockets,
            uv_layer_name="UV_Extended",
        )
        raster = _eye_sync.build_eye_uv_raster_map(
            cache=transfer,
            triangles=triangles,
            triangle_uvs=triangle_uvs,
            width=raster_width,
            height=raster_height,
        )
    finally:
        evaluated.to_mesh_clear()
    current = {
        "signature": signature,
        "object_name": eye_obj.name,
        "transfer": transfer,
        "raster": raster,
    }
    cache_level["eye_sync_cache"] = current
    return current


def eye_sdf_field_for_head_result(context, settings, head_obj, cache_level, result):
    eye_cache = ensure_eye_sync_cache(context, settings, head_obj, cache_level)
    if eye_cache is None:
        return None, None
    values = _eye_sync.propagate_head_sdf_to_eyes(
        eye_cache["transfer"], result.display_field
    )
    raster = eye_cache["raster"]
    field = _eye_sync.rasterize_eye_vertex_field(
        raster, values, outside_value=1.0
    )
    target_width = int(cache_level["width"])
    target_height = int(cache_level["height"])
    if int(raster.width) != target_width or int(raster.height) != target_height:
        field = _eye_sync.resample_scalar_field_bilinear(
            field,
            int(raster.width),
            int(raster.height),
            target_width,
            target_height,
        )
    return field, bpy.data.objects.get(eye_cache["object_name"])


def eye_sync_preview_material_for_image(obj, image):
    name = f"{EYE_SYNC_PREVIEW_MATERIAL_PREFIX} - {obj.name}"
    material = bpy.data.materials.get(name)
    if material is None:
        source = obj.data.materials[0] if obj.data.materials else None
        material = source.copy() if source is not None else bpy.data.materials.new(name)
        material.name = name
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    output = next(
        (node for node in nodes if node.type == "OUTPUT_MATERIAL" and node.is_active_output),
        None,
    )
    if output is None:
        output = nodes.new("ShaderNodeOutputMaterial")
    uv_map = nodes.get("NoseNormal_EyeSync_UV") or nodes.new("ShaderNodeUVMap")
    uv_map.name = "NoseNormal_EyeSync_UV"
    uv_map.uv_map = "UV_Extended"
    texture = nodes.get("NoseNormal_EyeSync_Texture") or nodes.new("ShaderNodeTexImage")
    texture.name = "NoseNormal_EyeSync_Texture"
    texture.interpolation = "Linear"
    texture.image = image
    black = nodes.get("NoseNormal_EyeSync_Shadow") or nodes.new("ShaderNodeEmission")
    black.name = "NoseNormal_EyeSync_Shadow"
    black.inputs["Color"].default_value = (0.0, 0.0, 0.0, 1.0)
    white = nodes.get("NoseNormal_EyeSync_Light") or nodes.new("ShaderNodeEmission")
    white.name = "NoseNormal_EyeSync_Light"
    white.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    mix = nodes.get("NoseNormal_EyeSync_Mix") or nodes.new("ShaderNodeMixShader")
    mix.name = "NoseNormal_EyeSync_Mix"
    for socket in (texture.inputs["Vector"], mix.inputs[0], mix.inputs[1], mix.inputs[2], output.inputs["Surface"]):
        for link in list(socket.links):
            links.remove(link)
    links.new(uv_map.outputs["UV"], texture.inputs["Vector"])
    links.new(texture.outputs["Color"], mix.inputs[0])
    links.new(black.outputs["Emission"], mix.inputs[1])
    links.new(white.outputs["Emission"], mix.inputs[2])
    links.new(mix.outputs["Shader"], output.inputs["Surface"])
    return material

def assign_eye_sync_preview_material(context, obj, image):
    material = eye_sync_preview_material_for_image(obj, image)
    store_preview_material_state(obj)
    obj.data.materials.clear()
    obj.data.materials.append(material)
    for polygon in obj.data.polygons:
        polygon.material_index = 0
    obj["nose_normal_eye_sync_preview"] = True
    return material


def restore_all_preview_material_states(context):
    restored = []
    for obj in tuple(context.scene.objects):
        if obj.type == "MESH" and "nose_normal_preview_materials" in obj:
            restore_preview_material_state(context, obj)
            restored.append(obj.name)
        if "nose_normal_eye_sync_preview" in obj:
            del obj["nose_normal_eye_sync_preview"]
    context.scene["nose_normal_sdf_preview_active"] = False
    _sdf_preview_cache.pop(context.scene.name, None)
    for key in tuple(_sdf_preview_resolution_levels):
        if key[0] == context.scene.name:
            _sdf_preview_resolution_levels.pop(key, None)
    return restored


def update_eye_sync_preview(context, settings, head_obj, cache_level, result, width, height):
    scene = context.scene
    if not bool(getattr(settings, "sdf_eye_sync_enabled", True)):
        scene["nose_normal_eye_sync_status"] = "已关闭"
        return None
    field, eye_obj = eye_sdf_field_for_head_result(
        context, settings, head_obj, cache_level, result
    )
    if field is None or eye_obj is None:
        scene["nose_normal_eye_sync_status"] = "未找到 Eyes；Head 预览继续，Eye 图集将跳过。"
        return None
    preview_buffer = sdf_field_preview_float_buffer(
        field, float(settings.sdf_edge_softness)
    )
    if preview_buffer is not None:
        image = create_or_update_preview_image_from_float_buffer(
            width,
            height,
            preview_buffer,
            image_name=EYE_SYNC_PREVIEW_IMAGE_NAME,
        )
    else:
        values = _sdf.preview_values(field, float(settings.sdf_edge_softness))
        pixels = [
            (int(round(value * 255.0)),) * 3 + (255,)
            for value in values
        ]
        image = create_or_update_preview_image(
            width, height, pixels, image_name=EYE_SYNC_PREVIEW_IMAGE_NAME
        )
    assign_eye_sync_preview_material(context, eye_obj, image)
    cache_level["last_eye_field"] = tuple(field)
    scene["nose_normal_eye_sync_status"] = f"{eye_obj.name} | UV_Extended | socket harmonic"
    scene["nose_normal_eye_sync_preview"] = True
    return field

_preview_refresh_timer_pending = False
_preview_controls_timer_pending = False
_preview_live_timer_pending = False
_custom_region_curve_timer_pending = False
_preview_patch_state = {}
_sdf_preview_cache = {}
_sdf_preview_resolution_levels = {}
_sdf_preview_refresh_pending = False
_sdf_preview_settle_timer_pending = False
_sdf_preview_last_interactive_refresh = {}
_sdf_preview_resolution_rebuild_pending = False
_normal_detail_paint_sessions = {}
_normal_detail_height_cache = {}
_normal_detail_normal_cache = {}
_normal_detail_surface_gradient_cache = {}


def _reset_owned_timer_pending_flags():
    global _preview_refresh_timer_pending
    global _preview_controls_timer_pending
    global _preview_live_timer_pending
    global _custom_region_curve_timer_pending
    global _sdf_preview_refresh_pending
    global _sdf_preview_settle_timer_pending
    global _sdf_preview_resolution_rebuild_pending
    _preview_refresh_timer_pending = False
    _preview_controls_timer_pending = False
    _preview_live_timer_pending = False
    _custom_region_curve_timer_pending = False
    _sdf_preview_refresh_pending = False
    _sdf_preview_settle_timer_pending = False
    _sdf_preview_resolution_rebuild_pending = False


def run_custom_region_curve_live_timer():
    global _custom_region_curve_timer_pending
    keep_running = False
    for scene in bpy.data.scenes:
        settings = getattr(scene, "nose_toon_normal_settings", None)
        if settings is None or not getattr(settings, "use_custom_region", False):
            continue
        outline = custom_region_outline_object(scene)
        if outline is not None:
            keep_running = True
            try:
                sync_custom_region_from_curve(scene)
            except ValueError:
                pass
        profile = cheek_profile_object(scene)
        if (
            profile is not None
            and scene.get("nose_normal_sdf_profile_edit_overlay", False)
            and not profile_edit_overlay_active(scene)
        ):
            set_sdf_profile_edit_overlay(scene, False)
    if keep_running:
        return 0.12
    _custom_region_curve_timer_pending = False
    return None


def ensure_custom_region_curve_live_timer(_scene=None):
    global _custom_region_curve_timer_pending
    if _custom_region_curve_timer_pending:
        return
    _custom_region_curve_timer_pending = True
    try:
        _register_owned_timer(run_custom_region_curve_live_timer, first_interval=0.10)
    except ValueError:
        _custom_region_curve_timer_pending = False

def preview_material_texture_image(material, node_name):
    if material is None or material.node_tree is None:
        return None
    node = material.node_tree.nodes.get(node_name)
    if node is None:
        return None
    return getattr(node, "image", None)


def set_preview_material_texture_image(material, node_name, image):
    if material is None or material.node_tree is None:
        return
    node = material.node_tree.nodes.get(node_name)
    if node is not None:
        node.image = image


def refresh_shadow_preview_patch_for_scene(scene):
    settings = getattr(scene, "nose_toon_normal_settings", None)
    if settings is None:
        return False
    obj_name = scene.get("nose_normal_preview_object", "")
    if not obj_name or obj_name not in bpy.data.objects:
        return False
    preview_obj = bpy.data.objects[obj_name]
    material = bpy.data.materials.get("Nose Normal GFN Shadow Preview")
    if material is None:
        return False
    source_image = preview_material_texture_image(material, "NoseNormal_GFNShadowPreview_SourceTexture")
    if source_image is None:
        set_preview_material_controls(material, settings, preview_obj)
        return False

    width = int(source_image.size[0])
    height = int(source_image.size[1])
    if width <= 0 or height <= 0:
        return False

    core_settings = core_settings_from_ui(settings, width, height, preview_obj)
    source_pixels = list(source_image.pixels)
    previous_bounds = scene.get("nose_normal_preview_patch_bounds", None)
    previous_size = scene.get("nose_normal_preview_patch_size", None)
    if previous_size != [width, height]:
        previous_bounds = None
    previous_pixels = None
    previous_patch_image = preview_material_texture_image(material, "NoseNormal_GFNShadowPreview_PatchedTexture")
    if previous_patch_image is not None and previous_bounds and [int(previous_patch_image.size[0]), int(previous_patch_image.size[1])] == [width, height]:
        previous_pixels = list(previous_patch_image.pixels)
    patched_buffer, current_bounds = normal_patch_float_buffer_local(
        core_settings,
        source_pixels,
        previous_bounds=previous_bounds,
        previous_pixels=previous_pixels,
        flip_green=False,
        object_space_patch=True,
    )
    patched_image = create_or_update_preview_image_from_float_buffer(
        width,
        height,
        patched_buffer,
        image_name="Nose_Normal_GFN_Patched_Normal_Preview",
    )
    set_preview_material_texture_image(material, "NoseNormal_GFNShadowPreview_PatchedTexture", patched_image)
    update_shadow_preview_controls_for_scene(scene, force=True)
    scene["nose_normal_preview_patch_bounds"] = [int(value) for value in current_bounds]
    scene["nose_normal_preview_patch_size"] = [width, height]
    scene["nose_normal_preview_dirty"] = False
    remember_applied_preview_patch(scene, settings)
    ensure_shadow_preview_live_timer(scene)
    return True


def run_scheduled_shadow_preview_refresh():
    global _preview_refresh_timer_pending
    
    _preview_refresh_timer_pending = False
    for scene in bpy.data.scenes:
        if scene.get("nose_normal_preview_dirty", False):
            refresh_shadow_preview_patch_for_scene(scene)
    return None


def schedule_shadow_preview_refresh(scene):
    global _preview_refresh_timer_pending
    scene["nose_normal_preview_dirty"] = True
    if _preview_refresh_timer_pending:
        return
    _preview_refresh_timer_pending = True
    try:
        _register_owned_timer(
            run_scheduled_shadow_preview_refresh,
            first_interval=0.08,
        )
    except ValueError:
        
        _preview_refresh_timer_pending = False




def preview_patch_signature(settings):
    return [
        str(settings.shape),
        round(float(settings.center_u), 5),
        round(float(settings.center_v), 5),
        round(float(settings.scale_u), 5),
        round(float(settings.scale_v), 5),
        round(float(settings.rotation_degrees), 5),
        round(float(settings.feather), 5),
        round(float(getattr(settings, "curve_corner_softness", 0.0)), 5),
        round(float(getattr(settings, "shadow_attach_strength", 0.0)), 5),
        round(float(getattr(settings, "shadow_attach_radius", 0.08)), 5),
        round(float(getattr(settings, "shadow_attach_softness", 0.04)), 5),
        round(float(getattr(settings, "shadow_preview_threshold", 0.0)), 5),
        round(float(settings.strength), 5),
        str(settings.patch_x_direction),
        round(float(settings.direction_angle), 5),
        round(float(settings.direction_amount), 5),
        str(settings.patch_normal_mode),
        round(float(settings.relief_strength), 5),
        round(float(settings.relief_bias), 5),
        1.0 if getattr(settings, "use_custom_region", False) else 0.0,
        getattr(settings, "custom_region_json", ""),
        1.0 if settings.mirror_u else 0.0,
        round(float(settings.mirror_u_center), 5),
        1.0 if settings.mirror_normal_x else 0.0,
    ]


def preview_scene_is_active(scene):
    obj_name = scene.get("nose_normal_preview_object", "")
    if not obj_name or obj_name not in bpy.data.objects:
        return False
    material = bpy.data.materials.get("Nose Normal GFN Shadow Preview")
    if material is None or material.node_tree is None:
        return False
    return preview_material_texture_image(material, "NoseNormal_GFNShadowPreview_SourceTexture") is not None


def remember_applied_preview_patch(scene, settings=None):
    if settings is None:
        settings = getattr(scene, "nose_toon_normal_settings", None)
    if settings is None:
        return
    signature = preview_patch_signature(settings)
    _preview_patch_state[scene.name] = {
        "seen": signature,
        "applied": signature,
        "changed_at": time.monotonic(),
    }
    scene["nose_normal_preview_patch_signature"] = repr(signature)


def run_shadow_preview_live_timer():
    global _preview_live_timer_pending
    has_pending_patch_refresh = False
    now = time.monotonic()
    next_interval = 0.05
    for scene in bpy.data.scenes:
        if not preview_scene_is_active(scene):
            continue
        settings = getattr(scene, "nose_toon_normal_settings", None)
        if settings is None or not getattr(settings, "shadow_preview_auto_refresh", True):
            continue
        light_patch_dirty = bool(scene.get("nose_normal_preview_light_patch_dirty", False))
        if light_patch_dirty:
            light_patch_changed_at = float(scene.get("nose_normal_preview_light_patch_changed_at", now))
            if now - light_patch_changed_at >= 0.18:
                if refresh_shadow_preview_patch_for_scene(scene):
                    scene["nose_normal_preview_light_patch_dirty"] = False
                    scene.pop("nose_normal_preview_light_patch_changed_at", None)
                else:
                    has_pending_patch_refresh = True
            else:
                has_pending_patch_refresh = True
                next_interval = 0.03
        signature = preview_patch_signature(settings)
        state = _preview_patch_state.setdefault(
            scene.name,
            {"seen": signature, "applied": signature, "changed_at": now},
        )
        if state.get("seen") != signature:
            state["seen"] = signature
            state["changed_at"] = now
        if state.get("applied") != signature:
            next_interval = 0.03
            if now - float(state.get("changed_at", now)) >= 0.08:
                if refresh_shadow_preview_patch_for_scene(scene):
                    state["applied"] = signature
                    scene["nose_normal_preview_patch_signature"] = repr(signature)
            if state.get("applied") != signature:
                has_pending_patch_refresh = True
    if not has_pending_patch_refresh:
        _preview_live_timer_pending = False
        return None
    return next_interval

def ensure_shadow_preview_live_timer(_scene=None):
    global _preview_live_timer_pending
    if _preview_live_timer_pending:
        return
    _preview_live_timer_pending = True
    try:
        _register_owned_timer(run_shadow_preview_live_timer, first_interval=0.02)
    except ValueError:
        _preview_live_timer_pending = False


def kick_shadow_preview_live_timer(self, context):
    if context is None or getattr(context, "scene", None) is None:
        return
    if _custom_region_settings_sync_depth > 0:
        return
    update_custom_region_mirror_outline_for_scene(context.scene, context=context)
    # Slider and light drags stay on the bounded interactive cache.  The
    # settle timer performs the full-resolution rebuild after the drag stops.
    schedule_sdf_preview_refresh(context.scene, rebuild_patch=True, interactive=True)
    ensure_shadow_preview_live_timer(context.scene)

def sdf_core_settings_from_ui(settings, width, height, preview_obj=None):
    core_settings = core_settings_from_ui(settings, width, height, preview_obj)
    core_settings.shadow_attach_strength = 0.0
    core_settings.shadow_attach_radius = 0.0
    core_settings.shadow_attach_softness = 0.0
    return core_settings


def sdf_profile_signature(scene, settings):
    profile = cheek_profile_object(scene)
    return (
        cheek_profile_signature(profile),
        bool(settings.mirror_u),
        round(float(settings.mirror_u_center), 6),
        str(settings.custom_region_json),
    )


def normal_detail_signature(scene):
    settings = getattr(scene, "nose_toon_normal_settings", None)
    depth = float(getattr(settings, "normal_detail_depth", 3.0))
    return (
        int(scene.get("nose_normal_detail_revision", 0)),
        round(depth, 6),
    )


def anatomy_layout_signature(settings, obj):
    uv_layers = getattr(obj.data, "uv_layers", None)
    active_uv = getattr(uv_layers, "active", None) if uv_layers is not None else None
    active_uv_name = getattr(active_uv, "name", "")
    modifier_signature = tuple(
        (
            modifier.name,
            modifier.type,
            bool(modifier.show_viewport),
            bool(modifier.show_render),
        )
        for modifier in obj.modifiers
    )
    return (
        obj.name,
        str(obj.get("nose_normal_target_kind", "FACE")),
        str(obj.get('nose_normal_face_bilateral_v76', '')),
        obj.data.name,
        len(obj.data.vertices),
        len(obj.data.edges),
        len(obj.data.polygons),
        active_uv_name,
        modifier_signature,
        bool(settings.mirror_u),
        round(float(settings.mirror_u_center), 6),
        str(settings.custom_region_json),
        anatomy_guide_signature(obj),
    )


def ensure_anatomy_guide_group(obj):
    group = obj.vertex_groups.get(ANATOMY_GUIDE_GROUP_NAME)
    if group is not None:
        return group, False
    group = obj.vertex_groups.new(name=ANATOMY_GUIDE_GROUP_NAME)
    if obj.data.vertices:
        group.add([vertex.index for vertex in obj.data.vertices], 0.5, "REPLACE")
    return group, True


def anatomy_guide_signature(obj):
    group = obj.vertex_groups.get(ANATOMY_GUIDE_GROUP_NAME)
    if group is None:
        return (0, 0.0, 0.0)
    values = []
    for vertex in obj.data.vertices:
        value = 0.5
        for assignment in vertex.groups:
            if assignment.group == group.index:
                value = float(assignment.weight)
                break
        values.append(round(value, 5))
    return (
        len(values),
        round(sum(values), 5),
        round(sum((index + 1) * value for index, value in enumerate(values)), 5),
    )


def _sdf_region_masks(settings, width, height):
    bilateral = _face_bilateral.region_masks(settings, width, height)
    if bilateral is not None:
        return bilateral
    core_settings = sdf_core_settings_from_ui(settings, width, height)
    primary = []
    mirrored = []
    for index in range(width * height):
        u = ((index % width) + 0.5) / width
        v = ((index // width) + 0.5) / height
        primary.append(primary_mask_value(u, v, core_settings) > 0.01)
        mirrored.append(mirrored_mask_value(u, v, core_settings) > 0.01)
    return primary, mirrored


def _mask_components_2d(mask, width, height):
    remaining = {index for index, enabled in enumerate(mask) if enabled}
    components = []
    while remaining:
        seed = remaining.pop()
        component = [seed]
        stack = [seed]
        while stack:
            index = stack.pop()
            x = index % width
            y = index // width
            for neighbor in (
                index - 1 if x > 0 else -1,
                index + 1 if x + 1 < width else -1,
                index - width if y > 0 else -1,
                index + width if y + 1 < height else -1,
            ):
                if neighbor in remaining:
                    remaining.remove(neighbor)
                    component.append(neighbor)
                    stack.append(neighbor)
        components.append(component)
    return components


def _surface_dilate(mask, adjacency, steps, blocked):
    output = [bool(value) for value in mask]
    frontier = {index for index, enabled in enumerate(output) if enabled}
    blocked = set(blocked)
    for _ in range(max(0, int(steps))):
        next_frontier = set()
        for index in frontier:
            for neighbor in adjacency[index]:
                neighbor = int(neighbor)
                if neighbor in blocked or output[neighbor]:
                    continue
                output[neighbor] = True
                next_frontier.add(neighbor)
        frontier = next_frontier
        if not frontier:
            break
    return output


def _build_anatomy_roi(primary, mirrored, surface, width, height, face_center_x):
    covered = surface["covered"]
    adjacency = surface["adjacency"]
    blocked = surface["blocked_vertices"]
    region = [
        bool(covered[index]) and (bool(primary[index]) or bool(mirrored[index]))
        for index in range(width * height)
    ]
    active = [index for index, enabled in enumerate(region) if enabled]
    if not active:
        return tuple(region), tuple(False for _ in region), "未找到黄色封闭区域。"
    center_x = sum(index % width for index in active) / len(active)
    center_y = sum(index // width for index in active) / len(active)
    holes = _anatomy.detect_enclosed_surface_holes(covered, width, height)
    components = _mask_components_2d(holes, width, height)
    nearest_hole = ()
    if components:
        nearest_hole = min(
            components,
            key=lambda component: min(
                (index % width - center_x) ** 2 + (index // width - center_y) ** 2
                for index in component
            ),
        )
    hole_set = set(nearest_hole)
    seed = list(region)
    if hole_set:
        for index, enabled in enumerate(covered):
            if not enabled:
                continue
            x = index % width
            y = index // width
            if any(
                neighbor in hole_set
                for neighbor in (
                    index - 1 if x > 0 else -1,
                    index + 1 if x + 1 < width else -1,
                    index - width if y > 0 else -1,
                    index + width if y + 1 < height else -1,
                )
            ):
                seed[index] = True
    xs = [index % width for index in active]
    ys = [index // width for index in active]
    min_x = min(min(xs), int(face_center_x))
    max_x = max(max(xs), int(face_center_x))
    min_y = max(0, min(ys) - max(2, (max(ys) - min(ys)) // 2))
    max_y = min(height - 1, max(ys) + max(4, (max(ys) - min(ys)) * 2))
    for y in range(min_y, max_y + 1):
        for x in range(max(0, min_x), min(width - 1, max_x) + 1):
            index = y * width + x
            if covered[index]:
                seed[index] = True
    roi = _surface_dilate(seed, adjacency, max(2, int(0.025 * min(width, height))), blocked)
    warning = "" if nearest_hole else "未检测到眼眶开口：结构场将仅使用曲率、深度和法线。"
    return tuple(roi), tuple(holes), warning


def _face_anatomy_roi(settings, obj, primary, mirrored, surface, width, height):
    if not _face_bilateral.payload(obj):
        return _build_anatomy_roi(primary, mirrored, surface, width, height,
                                 float(settings.mirror_u_center) * width)
    # Packed UV islands have no meaningful shared horizontal centre. Grow
    # only along the actual surface adjacency from each anatomical cheek.
    region = [bool(covered) and (bool(a) or bool(b))
              for covered, a, b in zip(surface['covered'], primary, mirrored)]
    roi = _surface_dilate(region, surface['adjacency'], max(2, int(.025 * min(width, height))),
                          surface['blocked_vertices'])
    return tuple(roi), (False,) * (width * height), ''


def _nearest_harmonic_control(mask, boundary, width, height, u, v, used):
    center_x = max(0, min(width - 1, int(round(float(u) * (width - 1)))))
    center_y = max(0, min(height - 1, int(round(float(v) * (height - 1)))))
    maximum = max(width, height)
    for radius in range(maximum):
        for y in range(max(0, center_y - radius), min(height - 1, center_y + radius) + 1):
            for x in range(max(0, center_x - radius), min(width - 1, center_x + radius) + 1):
                if radius and abs(x - center_x) != radius and abs(y - center_y) != radius:
                    continue
                index = y * width + x
                if mask[index] and not boundary[index] and index not in used:
                    return index
    raise ValueError("脸颊剖面控制点无法映射到黄色区域内部。")


def _harmonic_controls(mask, width, height, uvs):
    boundary = _profile._boundary_mask(mask, width, height)
    controls = []
    used = set()
    for u, v in uvs:
        index = _nearest_harmonic_control(mask, boundary, width, height, u, v, used)
        controls.append(index)
        used.add(index)
    return tuple(controls)


def build_anatomy_surface_cache(context, settings, obj, source_pixels, width, height, surface_data):
    other_target = obj.get("nose_normal_target_kind", "FACE") == "OTHER"
    ensure_anatomy_guide_group(obj)
    anatomy_surface = bake_mesh_anatomy_surface_data(
        context,
        obj,
        width,
        height,
        ANATOMY_GUIDE_GROUP_NAME,
    )
    graph = _anatomy.SurfaceGraph(
        positions=anatomy_surface["positions"],
        adjacency=anatomy_surface["adjacency"],
        blocked_vertices=frozenset(anatomy_surface["blocked_vertices"]),
    )
    _sdf.prepare_surface_graph_cache(graph)
    if other_target:
        # Generic painting has no face correction region, but still needs the
        # complete surface/normal cache for painting, preview and export.
        primary = mirrored = roi = holes = (False,) * (width * height)
        warning = ""
    else:
        primary, mirrored = _sdf_region_masks(settings, width, height)
        roi, holes, warning = _face_anatomy_roi(
            settings, obj, primary, mirrored, anatomy_surface, width, height,
        )
    source_object = [
        decode_normal_pixel(
            source_pixels[index * 4],
            source_pixels[index * 4 + 1],
            source_pixels[index * 4 + 2],
            False,
        )
        for index in range(width * height)
    ]
    corrected_object = _anatomy.screened_laplacian_smooth_normals(
        source_object,
        anatomy_surface["geom_normals"],
        anatomy_surface["adjacency"],
        roi,
        guide_weights=anatomy_surface["guide_weights"],
        iterations=8,
        screen_strength=0.25,
    )
    _mesh_base, tangent_frames, _uv_jacobians, covered_count = surface_data
    source_tangent = object_vectors_to_tangent(source_object, tangent_frames)
    corrected_tangent = object_vectors_to_tangent(list(corrected_object), tangent_frames)
    corrected_pixels = [
        (
            corrected_object[index][0] * 0.5 + 0.5,
            corrected_object[index][1] * 0.5 + 0.5,
            corrected_object[index][2] * 0.5 + 0.5,
            1.0,
        )
        for index in range(width * height)
    ]
    profile = cheek_profile_object(context.scene)
    if other_target:
        anchors = profile_uvs = profile_uv_signature = ()
        profile_surfaces = profile_normals = ()
        primary_ridge_cache = mirrored_ridge_cache = None
    else:
        anchors = ensure_cheek_profile_depth_anchors(profile, settings)
        if len(anchors) != 5:
            raise ValueError("v0.7.1 脸颊凸面需要五个剖面控制点。")
        profile_sample_data = cheek_profile_sample_data(profile)
        if len(profile_sample_data) < 2:
            raise ValueError("脸颊凸面剖面没有足够的连续 Bézier 采样点。")
        profile_samples = tuple((u, v, height) for u, v, height, _surface, _normal in profile_sample_data)
        profile_surfaces = tuple(surface for _u, _v, _height, surface, _normal in profile_sample_data)
        profile_normals = tuple(normal for _u, _v, _height, _surface, normal in profile_sample_data)
        profile_uvs = tuple((float(u), float(v)) for u, v, _height in profile_samples)
        profile_uv_signature = tuple((round(u, 7), round(v, 7)) for u, v in profile_uvs)
        primary_ridge_cache = _profile.precompute_curve_ridge_field(
            primary, width, height, profile_uvs
        )
        mirrored_ridge_cache = None
        bilateral_samples = _face_bilateral.mirrored_samples(_sys.modules[__name__], profile, settings)
        if settings.mirror_u or bilateral_samples is not None:
            mirrored_uvs = tuple((u, v) for u, v, _depth in bilateral_samples) if bilateral_samples is not None else tuple(
                (2.0 * float(settings.mirror_u_center) - float(u), float(v))
                for u, v in profile_uvs
            )
            mirrored_ridge_cache = _profile.precompute_curve_ridge_field(
                mirrored, width, height, mirrored_uvs
            )
    active_positions = [
        Vector(anatomy_surface["positions"][index])
        for index, enabled in enumerate(primary)
        if enabled and anatomy_surface["covered"][index]
    ]
    if active_positions:
        mins = Vector(tuple(min(value[axis] for value in active_positions) for axis in range(3)))
        maxs = Vector(tuple(max(value[axis] for value in active_positions) for axis in range(3)))
        curve_span = max(1.0e-6, max(maxs[axis] - mins[axis] for axis in range(3)))
    else:
        curve_span = 1.0
    structural_cache = _anatomy.precompute_structural_path_costs(
        corrected_object,
        anatomy_surface["geom_normals"],
        anatomy_surface["adjacency"],
        depth=anatomy_surface["depth"],
        curvature=anatomy_surface["curvature"],
        guide_weights=anatomy_surface["guide_weights"],
    )
    if _np is not None:
        union_guide_scale = _np.fromiter(
            (_sdf._guide_path_cost_scale(weight) for weight in anatomy_surface["guide_weights"]),
            dtype=_np.float32,
            count=width * height,
        )
        if graph.blocked_vertices:
            union_guide_scale[_np.fromiter(graph.blocked_vertices, dtype=_np.int64)] = _np.inf
        structural_arrays = {
            "source": _np.asarray(structural_cache.source_normals, dtype=_np.float32),
            "base": _np.asarray(structural_cache.base_costs, dtype=_np.float32),
            "guide_scale": _np.asarray(structural_cache.guide_scales, dtype=_np.float32),
            "union_guide_scale": union_guide_scale,
            "roi": _np.asarray(roi, dtype=_np.bool_),
        }
    else:
        structural_arrays = None

    return {
        "surface": anatomy_surface,
        "face_side_coordinates": _face_side.coordinates(obj, anatomy_surface['positions']),
        "graph": graph,
        "roi_mask": roi,
        "hole_mask": holes,
        "warning": warning,
        "corrected_object_normals": tuple(corrected_object),
        "corrected_tangent_normals": tuple(corrected_tangent),
        "source_tangent_normals": tuple(source_tangent),
        "corrected_source_pixels": corrected_pixels,
        "primary_region_mask": tuple(primary),
        "mirrored_region_mask": tuple(mirrored),
        "region_mask": tuple(a or b for a, b in zip(primary, mirrored)),
        "anchors": anchors,
        "profile_uv_signature": profile_uv_signature,
        "profile_lateral_signature": () if other_target else cheek_profile_lateral_signature(profile, anchors),
        "profile_surfaces": profile_surfaces,
        "profile_normals": profile_normals,
        "profile_uvs": profile_uvs,
        "primary_ridge_cache": primary_ridge_cache,
        "mirrored_ridge_cache": mirrored_ridge_cache,
        "curve_span_object": float(curve_span),
        "covered_count": int(covered_count),
        "guide_signature": anatomy_guide_signature(obj),
        "structural_path_cache": structural_cache,
        "structural_path_arrays": structural_arrays,
    }


def encode_normal_vectors(vectors):
    if _np is None:
        return [encode_normal(vector, flip_green=False) for vector in vectors]
    values = _np.asarray(vectors, dtype=_np.float32).reshape((-1, 3))
    lengths = _np.linalg.norm(values, axis=1)
    normalized = values / _np.where(lengths > 1.0e-8, lengths, 1.0)[:, None]
    normalized[lengths <= 1.0e-8] = (0.0, 0.0, 1.0)
    encoded = _np.rint(_np.clip(normalized * 0.5 + 0.5, 0.0, 1.0) * 255.0).astype(_np.uint8)
    alpha = _np.full((encoded.shape[0], 1), 255, dtype=_np.uint8)
    return _np.concatenate((encoded, alpha), axis=1).tolist()


def refresh_prepared_sdf_mask_data(prepared, convex_data, width, height):
    if prepared is None or _np is None:
        return None
    pixel_count = int(width) * int(height)
    convex_normals = _np.asarray(convex_data["object_normals"], dtype=_np.float32).reshape((-1, 3))
    if convex_normals.shape[0] != pixel_count:
        raise ValueError("SDF convex normal cache size does not match the requested resolution.")
    lengths = _np.linalg.norm(convex_normals, axis=1)
    convex_normals = convex_normals / _np.where(lengths > 1.0e-8, lengths, 1.0)[:, None]
    convex_normals[lengths <= 1.0e-8] = (0.0, 0.0, 1.0)

    detail_source = convex_data.get("detail_source_object_normals")
    if detail_source is None:
        source_normals = prepared["source_normals"]
    else:
        source_normals = _np.asarray(detail_source, dtype=_np.float32).reshape((-1, 3))
        source_lengths = _np.linalg.norm(source_normals, axis=1)
        source_normals = source_normals / _np.where(
            source_lengths > 1.0e-8, source_lengths, 1.0
        )[:, None]
        source_normals[source_lengths <= 1.0e-8] = (0.0, 0.0, 1.0)

    output = dict(prepared)
    output['face_side_coordinates'] = convex_data.get('face_side_coordinates', prepared.get('face_side_coordinates'))
    output["source_normals"] = source_normals
    output["convex_normals"] = convex_normals
    output["primary_region_mask"] = _np.asarray(
        convex_data.get("primary_region_mask", prepared["primary_region_mask"]),
        dtype=_np.bool_,
    )
    output["mirrored_region_mask"] = _np.asarray(
        convex_data.get("mirrored_region_mask", prepared["mirrored_region_mask"]),
        dtype=_np.bool_,
    )
    output["region_mask"] = output["primary_region_mask"] | output["mirrored_region_mask"]
    output["primary_ridge_influence"] = _np.asarray(
        convex_data.get("primary_ridge_influence", output["primary_region_mask"]),
        dtype=_np.float32,
    )
    output["mirrored_ridge_influence"] = _np.asarray(
        convex_data.get("mirrored_ridge_influence", output["mirrored_region_mask"]),
        dtype=_np.float32,
    )
    output["ridge_height_values"] = _np.asarray(
        convex_data.get("height_field", _np.zeros(pixel_count, dtype=_np.float32)),
        dtype=_np.float32,
    )
    output["normal_delta_values"] = _np.asarray(
        convex_data.get(
            "normal_delta_values",
            _np.linalg.norm(convex_normals - source_normals, axis=1),
        ),
        dtype=_np.float32,
    )
    output["detail_height_values"] = _np.asarray(
        convex_data.get("normal_detail_height", _np.zeros(pixel_count, dtype=_np.float32)),
        dtype=_np.float32,
    )
    composed_tangent_normals = _np.asarray(
        convex_data.get("tangent_normals", convex_normals), dtype=_np.float32
    ).reshape((-1, 3))
    tangent_lengths = _np.linalg.norm(composed_tangent_normals, axis=1)
    composed_tangent_normals = composed_tangent_normals / _np.where(
        tangent_lengths > 1.0e-8, tangent_lengths, 1.0
    )[:, None]
    composed_tangent_normals[tangent_lengths <= 1.0e-8] = (0.0, 0.0, 1.0)
    output["composed_normal_values"] = composed_tangent_normals
    return output

def build_convex_profile_normal_data(
    context,
    settings,
    obj,
    source_pixels,
    width,
    height,
    surface_data=None,
    anatomy_cache=None,
    encode_pixels=True,
):
    if anatomy_cache is None and _face_bilateral.payload(obj):
        if surface_data is None:
            surface_data = bake_mesh_surface_data(context, obj, width, height)
        anatomy_cache = build_anatomy_surface_cache(
            context, settings, obj, source_pixels, width, height, surface_data)
    if obj.get("nose_normal_target_kind", "FACE") == "OTHER":
        if surface_data is None:
            surface_data = bake_mesh_surface_data(context, obj, width, height)
        _mesh_base, tangent_frames, _jacobians, covered_count = surface_data
        if anatomy_cache is None:
            normals = [decode_normal_pixel(*source_pixels[i*4:i*4+3], False)
                       for i in range(width * height)]
            tangents = object_vectors_to_tangent(normals, tangent_frames)
        else:
            normals = anatomy_cache["corrected_object_normals"]
            tangents = anatomy_cache["corrected_tangent_normals"]
        zero = (0.0,) * (width * height)
        region = (False,) * (width * height)
        return {
            "pixels": encode_normal_vectors(normals) if encode_pixels else None,
            "object_normals": normals, "tangent_normals": tangents,
            "height_field": zero, "region_mask": region,
            "primary_region_mask": region, "mirrored_region_mask": region,
            "ridge_influence": zero, "primary_ridge_influence": zero,
            "mirrored_ridge_influence": zero, "normal_delta_values": zero,
            "profile_samples": (), "source_profile_samples": (),
            "target_kind": "OTHER",
            "covered_count": covered_count,
            "surface_covered": [frame is not None for frame in tangent_frames],
        }
    profile = cheek_profile_object(context.scene)
    if profile is None:
        raise ValueError("请先在 Cheek Convex 中创建脸颊凸面剖面。")
    region = custom_region_points(settings)
    if region is None:
        raise ValueError("请先创建并调整封闭的伦勃朗曲线。")
    if anatomy_cache is not None:
        local_samples = tuple(profile_local_samples(profile))
        anchors = anatomy_cache["anchors"]
        lateral_signature = cheek_profile_lateral_signature(profile, anchors)
        cached_uvs = anatomy_cache.get("profile_uvs", ())
        cached_surfaces = anatomy_cache.get("profile_surfaces", ())
        cached_normals = anatomy_cache.get("profile_normals", ())
        can_reuse_mapping = (
            lateral_signature == anatomy_cache.get("profile_lateral_signature")
            and len(local_samples) == len(cached_uvs)
            and len(local_samples) == len(cached_surfaces)
            and len(local_samples) == len(cached_normals)
        )
        if can_reuse_mapping:
            profile_uvs = tuple(cached_uvs)
            profile_heights = tuple(
                float((local_point - surface).dot(normal))
                for local_point, surface, normal in zip(
                    local_samples, cached_surfaces, cached_normals
                )
            )
            if profile_heights:
                profile_heights = (0.0, *profile_heights[1:-1], 0.0)
            profile_samples = tuple(
                (float(uv[0]), float(uv[1]), height)
                for uv, height in zip(profile_uvs, profile_heights)
            )
        else:
            sample_data = cheek_profile_sample_data(profile)
            profile_samples = tuple(
                (u, v, height) for u, v, height, _surface, _normal in sample_data
            )
            profile_uvs = tuple((float(u), float(v)) for u, v, _height in profile_samples)
            profile_heights = tuple(float(height) for _u, _v, height in profile_samples)
            anatomy_cache["profile_surfaces"] = tuple(
                surface for _u, _v, _height, surface, _normal in sample_data
            )
            anatomy_cache["profile_normals"] = tuple(
                normal for _u, _v, _height, _surface, normal in sample_data
            )
            anatomy_cache["profile_lateral_signature"] = lateral_signature
        if len(profile_samples) < 2:
            raise ValueError("脸颊凸面剖面没有足够的连续 Bézier 采样点。")
        bilateral_samples = _face_bilateral.mirrored_samples(_sys.modules[__name__], profile, settings)
        secondary_uvs = None if bilateral_samples is None else tuple((u, v) for u, v, _d in bilateral_samples)
        uv_signature = (tuple((round(u, 7), round(v, 7)) for u, v in profile_uvs),
                        secondary_uvs) if secondary_uvs is not None else tuple((round(u, 7), round(v, 7)) for u, v in profile_uvs)
        if anatomy_cache.get("profile_uv_signature") != uv_signature:
            anatomy_cache["profile_uv_signature"] = uv_signature
            anatomy_cache["profile_uvs"] = profile_uvs
            anatomy_cache["primary_ridge_cache"] = _profile.precompute_curve_ridge_field(
                anatomy_cache["primary_region_mask"], width, height, profile_uvs
            )
            if settings.mirror_u or secondary_uvs is not None:
                mirrored_uvs = secondary_uvs if secondary_uvs is not None else tuple(
                    (2.0 * float(settings.mirror_u_center) - u, v)
                    for u, v in profile_uvs
                )
                anatomy_cache["mirrored_ridge_cache"] = _profile.precompute_curve_ridge_field(
                    anatomy_cache["mirrored_region_mask"], width, height, mirrored_uvs
                )
            else:
                anatomy_cache["mirrored_ridge_cache"] = None

        primary_cache = anatomy_cache["primary_ridge_cache"]
        primary_height = _profile.evaluate_curve_ridge_height_field(
            primary_cache, profile_heights
        )
        height_field = list(primary_height)
        primary_influence = list(primary_cache.influence)
        mirrored_influence = [0.0] * (width * height)
        mirrored_cache = anatomy_cache.get("mirrored_ridge_cache")
        if mirrored_cache is not None:
            mirrored_height = _profile.evaluate_curve_ridge_height_field(
                mirrored_cache, tuple(d for _u, _v, d in bilateral_samples) if bilateral_samples is not None else profile_heights
            )
            height_field = [left + right for left, right in zip(height_field, mirrored_height)]
            mirrored_influence = list(mirrored_cache.influence)
        ridge_influence = [
            max(primary, mirrored)
            for primary, mirrored in zip(primary_influence, mirrored_influence)
        ]
        _mesh_base, tangent_frames, uv_jacobians, covered_count = surface_data
        object_frames = [frame_set[0] if frame_set is not None else None for frame_set in tangent_frames]
        detail_tangent = _profile.height_field_to_tangent_normals(
            height_field,
            anatomy_cache["region_mask"],
            width,
            height,
            uv_jacobians=uv_jacobians,
            tangent_frames=object_frames,
        )
        base_tangent = anatomy_cache["corrected_tangent_normals"]
        convex_tangent = [
            _profile.reoriented_normal_blend(base, detail)
            if anatomy_cache["region_mask"][index]
            else base
            for index, (base, detail) in enumerate(zip(base_tangent, detail_tangent))
        ]
        convex_object = tangent_vectors_to_object(convex_tangent, tangent_frames)
        if _np is not None:
            normal_delta_values = _np.linalg.norm(
                _np.asarray(convex_object, dtype=_np.float32)
                - _np.asarray(anatomy_cache["corrected_object_normals"], dtype=_np.float32),
                axis=1,
            ).tolist()
        else:
            normal_delta_values = [
                math.sqrt(sum((float(convex[axis]) - float(base[axis])) ** 2 for axis in range(3)))
                for base, convex in zip(anatomy_cache["corrected_object_normals"], convex_object)
            ]
        return {
            "pixels": encode_normal_vectors(convex_object) if encode_pixels else None,
            "object_normals": convex_object,
            "tangent_normals": convex_tangent,
            "height_field": height_field,
            "region_mask": anatomy_cache["region_mask"],
            "primary_region_mask": anatomy_cache["primary_region_mask"],
            "mirrored_region_mask": anatomy_cache["mirrored_region_mask"],
            "ridge_influence": ridge_influence,
            "primary_ridge_influence": primary_influence,
            "mirrored_ridge_influence": mirrored_influence,
            "normal_delta_values": normal_delta_values,
            "profile_samples": profile_samples,
            "source_profile_samples": profile_samples,
            "face_side_coordinates": anatomy_cache.get('face_side_coordinates'),
            "covered_count": covered_count,
            "surface_covered": [frame is not None for frame in tangent_frames],
        }
    samples = tuple(cheek_profile_samples(profile))
    if len(samples) < 2:
        raise ValueError("脸颊凸面剖面没有足够的有效采样点。")

    core_settings = sdf_core_settings_from_ui(settings, width, height, obj)
    pixel_count = width * height
    region_mask = [
        max(
            primary_mask_value(((index % width) + 0.5) / width, ((index // width) + 0.5) / height, core_settings),
            mirrored_mask_value(((index % width) + 0.5) / width, ((index // width) + 0.5) / height, core_settings),
        ) > 0.01
        for index in range(pixel_count)
    ]
    profile_samples = samples
    bilateral_samples = _face_bilateral.mirrored_samples(_sys.modules[__name__], profile, settings, samples)
    if bilateral_samples is not None:
        profile_samples += bilateral_samples
    elif settings.mirror_u:
        profile_samples += _profile.mirror_profile_samples(samples, settings.mirror_u_center)

    source_object = [
        decode_normal_pixel(
            source_pixels[index * 4],
            source_pixels[index * 4 + 1],
            source_pixels[index * 4 + 2],
            False,
        )
        for index in range(pixel_count)
    ]
    if surface_data is None:
        surface_data = bake_mesh_surface_data(context, obj, width, height)
    _mesh_base, tangent_frames, uv_jacobians, covered_count = surface_data
    source_tangent = object_vectors_to_tangent(source_object, tangent_frames)
    object_frames = [frame_set[0] if frame_set is not None else None for frame_set in tangent_frames]
    height_field = _profile.build_profile_height_field(
        region_mask,
        width,
        height,
        profile_samples,
    )
    detail_tangent = _profile.height_field_to_tangent_normals(
        height_field,
        region_mask,
        width,
        height,
        uv_jacobians=uv_jacobians,
        tangent_frames=object_frames,
    )
    convex_tangent = [
        _profile.reoriented_normal_blend(base, detail) if region_mask[index] else base
        for index, (base, detail) in enumerate(zip(source_tangent, detail_tangent))
    ]
    convex_object = tangent_vectors_to_object(convex_tangent, tangent_frames)
    return {
        "pixels": encode_normal_vectors(convex_object) if encode_pixels else None,
        "object_normals": convex_object,
        "tangent_normals": convex_tangent,
        "height_field": height_field,
        "region_mask": region_mask,
        "profile_samples": profile_samples,
        "source_profile_samples": samples,
        "covered_count": covered_count,
        "surface_covered": [frame is not None for frame in tangent_frames],
    }


def prepare_sdf_mask_data(settings, source_pixels, patched_pixels, width, height, convex_data=None):
    if _np is None:
        return None
    pixel_count = width * height
    source = _np.asarray(source_pixels, dtype=_np.float32).reshape((-1, 4))
    patched = _np.asarray(patched_pixels, dtype=_np.float32).reshape((-1, 4))
    if source.shape[0] != pixel_count or patched.shape[0] != pixel_count:
        raise ValueError("SDF normal cache size does not match the requested resolution.")

    source_raw = source[:, :3] * 2.0 - 1.0
    patched_raw = patched[:, :3] * (2.0 / 255.0) - 1.0
    source_lengths = _np.linalg.norm(source_raw, axis=1)
    patched_lengths = _np.linalg.norm(patched_raw, axis=1)
    source_normals = source_raw / _np.where(source_lengths > 1e-8, source_lengths, 1.0)[:, None]
    convex_normals = patched_raw / _np.where(patched_lengths > 1e-8, patched_lengths, 1.0)[:, None]
    source_normals[source_lengths <= 1e-8] = (0.0, 0.0, 1.0)
    convex_normals[patched_lengths <= 1e-8] = (0.0, 0.0, 1.0)
    convex_data = convex_data or {}
    detail_source = convex_data.get("detail_source_object_normals")
    if detail_source is not None:
        source_normals = _np.asarray(detail_source, dtype=_np.float32).reshape((-1, 3))
        source_lengths = _np.linalg.norm(source_normals, axis=1)
        source_normals = source_normals / _np.where(
            source_lengths > 1.0e-8, source_lengths, 1.0
        )[:, None]
        source_normals[source_lengths <= 1.0e-8] = (0.0, 0.0, 1.0)
    composed_tangent_normals = _np.asarray(
        convex_data.get("tangent_normals", convex_normals), dtype=_np.float32
    ).reshape((-1, 3))
    tangent_lengths = _np.linalg.norm(composed_tangent_normals, axis=1)
    composed_tangent_normals = composed_tangent_normals / _np.where(
        tangent_lengths > 1.0e-8, tangent_lengths, 1.0
    )[:, None]
    composed_tangent_normals[tangent_lengths <= 1.0e-8] = (0.0, 0.0, 1.0)

    core_settings = sdf_core_settings_from_ui(settings, width, height)
    primary_region_mask = _np.zeros(pixel_count, dtype=_np.bool_) if convex_data.get("target_kind") == "OTHER" else _np.fromiter(
        (
            primary_mask_value(((index % width) + 0.5) / width, ((index // width) + 0.5) / height, core_settings) > 0.01
            for index in range(pixel_count)
        ),
        dtype=_np.bool_,
        count=pixel_count,
    )
    mirrored_region_mask = _np.zeros(pixel_count, dtype=_np.bool_) if convex_data.get("target_kind") == "OTHER" else _np.fromiter(
        (
            mirrored_mask_value(((index % width) + 0.5) / width, ((index // width) + 0.5) / height, core_settings) > 0.01
            for index in range(pixel_count)
        ),
        dtype=_np.bool_,
        count=pixel_count,
    )
    region_mask = primary_region_mask | mirrored_region_mask
    if _face_bilateral.payload(settings.target_mesh):
        primary_region_mask, mirrored_region_mask = (
            _np.asarray(values, dtype=_np.bool_) for values in _sdf_region_masks(settings, width, height))
        region_mask = primary_region_mask | mirrored_region_mask
    primary_ridge_influence = _np.asarray(
        convex_data.get("primary_ridge_influence", primary_region_mask),
        dtype=_np.float32,
    )
    mirrored_ridge_influence = _np.asarray(
        convex_data.get("mirrored_ridge_influence", mirrored_region_mask),
        dtype=_np.float32,
    )
    ridge_height_values = _np.asarray(
        convex_data.get("height_field", _np.zeros(pixel_count, dtype=_np.float32)),
        dtype=_np.float32,
    )
    normal_delta_values = _np.asarray(
        convex_data.get(
            "normal_delta_values",
            _np.linalg.norm(convex_normals - source_normals, axis=1),
        ),
        dtype=_np.float32,
    )
    detail_height_values = _np.asarray(
        convex_data.get("normal_detail_height", _np.zeros(pixel_count, dtype=_np.float32)),
        dtype=_np.float32,
    )
    return {
        "source_normals": source_normals,
        "face_side_coordinates": convex_data.get('face_side_coordinates'),
        "convex_normals": convex_normals,
        # RGB encodes a direction, not UV occupancy. A neutral normal in an
        # empty atlas texel must never become a lit piece of the face.
        "covered": _np.asarray(convex_data["surface_covered"], dtype=_np.bool_)
        if convex_data.get("surface_covered") is not None
        else _np.max(source[:, :3], axis=1) > 0.012,
        "region_mask": region_mask,
        "primary_region_mask": primary_region_mask,
        "mirrored_region_mask": mirrored_region_mask,
        "primary_ridge_influence": primary_ridge_influence,
        "mirrored_ridge_influence": mirrored_ridge_influence,
        "ridge_height_values": ridge_height_values,
        "normal_delta_values": normal_delta_values,
        "detail_height_values": detail_height_values,
        "composed_normal_values": composed_tangent_normals,
    }


def _resample_boolean_mask_nearest(values, source_width, source_height, target_width, target_height):
    if int(source_width) == int(target_width) and int(source_height) == int(target_height):
        return [bool(value) for value in values]
    if _np is not None:
        source = _np.asarray(values, dtype=_np.bool_).reshape((int(source_height), int(source_width)))
        ys = _np.minimum(
            int(source_height) - 1,
            (_np.arange(int(target_height), dtype=_np.int64) * int(source_height)) // int(target_height),
        )
        xs = _np.minimum(
            int(source_width) - 1,
            (_np.arange(int(target_width), dtype=_np.int64) * int(source_width)) // int(target_width),
        )
        return source[ys[:, None], xs[None, :]].reshape(-1).tolist()
    return [
        bool(values[
            min(int(source_height) - 1, y * int(source_height) // int(target_height)) * int(source_width)
            + min(int(source_width) - 1, x * int(source_width) // int(target_width))
        ])
        for y in range(int(target_height))
        for x in range(int(target_width))
    ]


def sdf_region_masks_for_light(
    settings,
    source_pixels,
    patched_pixels,
    light,
    width,
    height,
    prepared=None,
    supersample_scale=2,
    interactive_downsample=1,
    anatomy_cache=None,
    structural_reference=None,
    interactive=False,
    include_detail_buffers=False,
):
    core_settings = sdf_core_settings_from_ui(settings, width, height)
    threshold = float(settings.shadow_preview_threshold)
    softness = max(float(settings.shadow_preview_softness), 0.0)
    bilateral_masks = (_sdf_region_masks(settings, width, height)
                       if prepared is None and _face_bilateral.payload(settings.target_mesh) else None)
    face_side_coordinates = (prepared.get('face_side_coordinates') if prepared is not None
                             else (anatomy_cache or {}).get('face_side_coordinates'))

    if prepared is not None and _np is not None:
        light_vector = _np.asarray(normalize(tuple(float(value) for value in light)), dtype=_np.float64)
        base_dot = prepared["source_normals"] @ light_vector
        convex_dot = prepared["convex_normals"] @ light_vector
        main_values = prepared["covered"] & (base_dot >= threshold)
        convex_lit_values = (convex_dot >= threshold) & (base_dot < threshold)
        convex_contribution = _np.maximum(convex_dot - base_dot, 0.0)
        primary_values = prepared["primary_region_mask"]
        mirrored_values = prepared["mirrored_region_mask"]
        main_mask = main_values.tolist()
        primary_region = primary_values.tolist()
        mirrored_region = mirrored_values.tolist()
        covered_mask = prepared["covered"].tolist()
        primary_patch_mask = (primary_values & convex_lit_values).tolist()
        mirrored_patch_mask = (mirrored_values & convex_lit_values).tolist()
        primary_contribution = (convex_contribution * primary_values).tolist()
        mirrored_contribution = (convex_contribution * mirrored_values).tolist()
        primary_ridge_influence = prepared["primary_ridge_influence"].tolist()
        mirrored_ridge_influence = prepared["mirrored_ridge_influence"].tolist()
    else:
        main_mask = [False] * (width * height)
        primary_patch_mask = [False] * (width * height)
        mirrored_patch_mask = [False] * (width * height)
        primary_region = [False] * (width * height)
        mirrored_region = [False] * (width * height)
        covered_mask = [False] * (width * height)
        primary_contribution = [0.0] * (width * height)
        mirrored_contribution = [0.0] * (width * height)
        primary_ridge_influence = [0.0] * (width * height)
        mirrored_ridge_influence = [0.0] * (width * height)
        for pixel_index in range(width * height):
            source_index = pixel_index * 4
            if max(source_pixels[source_index:source_index + 3]) <= 0.012:
                continue
            covered_mask[pixel_index] = True
            x = pixel_index % width
            y = pixel_index // width
            u = (x + 0.5) / width
            v = (y + 0.5) / height
            base = decode_normal_pixel(
                source_pixels[source_index],
                source_pixels[source_index + 1],
                source_pixels[source_index + 2],
                False,
            )
            patch_pixel = patched_pixels[pixel_index]
            patch = decode_normal_pixel(
                patch_pixel[0] / 255.0,
                patch_pixel[1] / 255.0,
                patch_pixel[2] / 255.0,
                False,
            )
            primary_region[pixel_index] = (bilateral_masks[0][pixel_index] if bilateral_masks is not None
                                           else primary_mask_value(u, v, core_settings) > 0.01)
            mirrored_region[pixel_index] = (bilateral_masks[1][pixel_index] if bilateral_masks is not None
                                            else mirrored_mask_value(u, v, core_settings) > 0.01)
            base_value = sum(float(base[axis]) * float(light[axis]) for axis in range(3))
            patch_value = sum(float(patch[axis]) * float(light[axis]) for axis in range(3))
            main_mask[pixel_index] = base_value >= threshold
            patch_newly_lit = patch_value >= threshold and base_value < threshold
            contribution = max(0.0, patch_value - base_value)
            primary_patch_mask[pixel_index] = primary_region[pixel_index] and patch_newly_lit
            mirrored_patch_mask[pixel_index] = mirrored_region[pixel_index] and patch_newly_lit
            primary_contribution[pixel_index] = contribution if primary_region[pixel_index] else 0.0
            mirrored_contribution[pixel_index] = contribution if mirrored_region[pixel_index] else 0.0
            primary_ridge_influence[pixel_index] = 1.0 if primary_region[pixel_index] else 0.0
            mirrored_ridge_influence[pixel_index] = 1.0 if mirrored_region[pixel_index] else 0.0

    selection = _sdf.select_shadow_side_patch_component(
        primary_patch_mask,
        mirrored_patch_mask,
        main_mask,
        primary_region,
        mirrored_region,
        covered_mask,
        width,
        height,
        face_center_x=float(settings.mirror_u_center) * width,
        primary_contribution=primary_contribution,
        mirrored_contribution=mirrored_contribution,
        primary_ridge_influence=primary_ridge_influence,
        mirrored_ridge_influence=mirrored_ridge_influence,
        face_side_coordinates=face_side_coordinates,
    )
    scene = getattr(settings, "id_data", None)
    if scene is not None:
        scene["nose_normal_sdf_left_face_lit_ratio"] = float(selection.left_face_lit_ratio)
        scene["nose_normal_sdf_right_face_lit_ratio"] = float(selection.right_face_lit_ratio)
        scene["nose_normal_sdf_primary_candidate_count"] = int(selection.primary_candidate_count)
        scene["nose_normal_sdf_mirrored_candidate_count"] = int(selection.mirrored_candidate_count)
        scene["nose_normal_sdf_selected_shadow_side"] = str(selection.side)
        scene["nose_normal_sdf_shadow_side_reason"] = str(selection.reason)
    patch_mask = selection.patch_mask
    active_region = selection.active_region_mask

    if structural_reference is not None:
        structural_result, structural_width, structural_height = structural_reference
        main_growth = _resample_boolean_mask_nearest(
            structural_result.main_growth_mask or (),
            structural_width,
            structural_height,
            width,
            height,
        )
        patch_growth = _resample_boolean_mask_nearest(
            structural_result.patch_growth_mask or (),
            structural_width,
            structural_height,
            width,
            height,
        )
        corridor_mask = _resample_boolean_mask_nearest(
            structural_result.corridor_mask or (),
            structural_width,
            structural_height,
            width,
            height,
        )
        facing_mask = _resample_boolean_mask_nearest(
            structural_result.facing_boundary_mask or (),
            structural_width,
            structural_height,
            width,
            height,
        )
        path_mask = _resample_boolean_mask_nearest(
            structural_result.connection_path_mask or (),
            structural_width,
            structural_height,
            width,
            height,
        )
        selected_patch = [bool(value) for value in patch_mask]
        hard_mask = [
            bool(main) or bool(patch)
            for main, patch in zip(main_mask, selected_patch)
        ]
        main_growth = [
            bool(growth) and not hard_mask[index]
            for index, growth in enumerate(main_growth)
        ]
        patch_growth = [
            bool(growth) and not hard_mask[index]
            for index, growth in enumerate(patch_growth)
        ]
        display_mask = [
            hard_mask[index] or main_growth[index] or patch_growth[index]
            for index in range(width * height)
        ]
        display_field = _sdf.signed_distance_field(display_mask, width, height)
        active_indices = [index for index, enabled in enumerate(active_region) if enabled]
        if active_indices:
            span_x = max(index % width for index in active_indices) - min(index % width for index in active_indices) + 1
            span_y = max(index // width for index in active_indices) - min(index // width for index in active_indices) + 1
            attach_radius_pixels = float(settings.sdf_attach_radius) * max(span_x, span_y)
        else:
            attach_radius_pixels = 0.0
        patch_connected = bool(structural_result.patch_connected and any(selected_patch))
        main_component_count = int(structural_result.main_component_count)
        rembrandt_component_count = 1 if any(selected_patch) else 0
        component_count = main_component_count + (
            0 if not rembrandt_component_count or patch_connected else 1
        )
        return _sdf.SDFUnionResult(
            display_field=display_field,
            candidate_field=display_field,
            hard_union_field=display_field,
            display_mask=display_mask,
            candidate_mask=display_mask,
            cleaned_patch_mask=selected_patch,
            valid=bool(structural_result.valid and rembrandt_component_count <= 1),
            patch_visible=bool(rembrandt_component_count),
            component_count=component_count,
            bridge_pixel_count=sum(
                bool(value) and not hard_mask[index]
                for index, value in enumerate(display_mask)
            ),
            attach_radius_pixels=attach_radius_pixels,
            warning=str(structural_result.warning),
            main_mask=main_mask,
            facing_boundary_mask=facing_mask,
            connection_path_mask=path_mask,
            anatomy_field_mask=None,
            main_component_count=main_component_count,
            patch_connected=patch_connected,
            ridge_height_values=(
                prepared["ridge_height_values"].tolist()
                if include_detail_buffers and prepared is not None and _np is not None
                else None
            ),
            normal_delta_values=(
                prepared["normal_delta_values"].tolist()
                if include_detail_buffers and prepared is not None and _np is not None
                else None
            ),
            raw_patch_mask=list(patch_mask),
            main_growth_mask=main_growth,
            patch_growth_mask=patch_growth,
            corridor_mask=corridor_mask,
            main_growth_pixel_count=sum(main_growth),
            patch_growth_pixel_count=sum(patch_growth),
            corridor_pixel_count=sum(corridor_mask),
            main_growth_distance=float(structural_result.main_growth_distance),
            patch_growth_distance=float(structural_result.patch_growth_distance),
            corridor_channel_count=int(structural_result.corridor_channel_count),
            detail_height_values=(
                prepared["detail_height_values"].tolist()
                if include_detail_buffers and prepared is not None and _np is not None
                else None
            ),
            composed_normal_values=(
                [tuple(float(axis) for axis in vector) for vector in prepared["composed_normal_values"]]
                if include_detail_buffers and prepared is not None and _np is not None
                else None
            ),
        )

    if anatomy_cache is not None:
        surface = anatomy_cache["surface"]
        structural_arrays = anatomy_cache.get("structural_path_arrays")
        if _np is not None and structural_arrays is not None:
            light_array = _np.asarray(light, dtype=_np.float32)
            light_length = float(_np.linalg.norm(light_array))
            if light_length > 1.0e-8:
                light_array = light_array / light_length
            ndotl = structural_arrays["source"] @ light_array
            guide_scale = structural_arrays["guide_scale"]
            finite_guide = _np.isfinite(guide_scale)
            structural_costs = _np.full_like(
                structural_arrays["base"], _np.inf, dtype=_np.float32
            )
            structural_costs[finite_guide] = structural_arrays["base"][finite_guide] + (
                _np.abs(ndotl[finite_guide] - threshold) * 1.5 * guide_scale[finite_guide]
            )
            structural_costs = _np.where(structural_arrays["roi"], structural_costs, _np.inf)
            union_guide_scale = structural_arrays["union_guide_scale"]
            finite_cost = (
                _np.isfinite(structural_costs)
                & _np.isfinite(union_guide_scale)
                & (structural_costs > 0.0)
            )
            node_costs = _np.full_like(structural_costs, _np.inf, dtype=_np.float32)
            node_costs[finite_cost] = (
                union_guide_scale[finite_cost]
                * _np.maximum(0.05, structural_costs[finite_cost])
            )
        else:
            node_costs = None
            structural_costs = _anatomy.structural_path_costs_for_light(
                anatomy_cache["structural_path_cache"], light=light, threshold=threshold
            )
            structural_costs = tuple(
                value if anatomy_cache["roi_mask"][index] else math.inf
                for index, value in enumerate(structural_costs)
            )
        attach_radius = max(0.0, float(getattr(settings, "sdf_attach_radius", 0.0))) * float(
            anatomy_cache.get("curve_span_object", 1.0)
        )
        union_softness = max(0.0, float(getattr(settings, "sdf_union_softness", 0.25))) * float(
            anatomy_cache.get("curve_span_object", 1.0)
        )
        capture = _sdf.build_bilateral_capture_union(
            main_mask=main_mask,
            patch_mask=patch_mask,
            graph=anatomy_cache["graph"],
            guide_weights=surface["guide_weights"],
            structural_costs=structural_costs,
            node_costs=node_costs,
            settings=_sdf.GeodesicUnionSettings(
                attach_radius=attach_radius,
                attach_strength=float(settings.sdf_attach_strength),
                union_softness=union_softness,
            ),
            compute_components=False,
            compute_continuous_field=False,
        )
        scene = getattr(settings, "id_data", None)
        if scene is not None:
            scene["nose_normal_sdf_geometric_gap"] = float(capture.geometric_gap_distance)
            scene["nose_normal_sdf_capture_weight"] = float(capture.capture_weight)
            scene["nose_normal_sdf_upper_band_active"] = bool(capture.upper_band_active)
            scene["nose_normal_sdf_lower_band_active"] = bool(capture.lower_band_active)
        selected_patch = list(capture.selected_patch_mask)
        main_growth = _sdf.retain_2d_growth_connected_to_source(
            capture.main_growth_mask, main_mask, width, height
        )
        patch_growth = _sdf.retain_2d_growth_connected_to_source(
            capture.patch_growth_mask, selected_patch, width, height
        )
        display_mask = [
            bool(main_mask[index])
            or bool(selected_patch[index])
            or main_growth[index]
            or patch_growth[index]
            for index in range(width * height)
        ]
        hard_mask = [
            bool(main) or bool(patch)
            for main, patch in zip(main_mask, selected_patch)
        ]
        path_mask = [False] * (width * height)
        for index in capture.connection_path:
            path_mask[index] = True
        patch_connected = bool(
            any(selected_patch) and float(capture.remaining_gap_distance) <= 1.0e-8
        )
        if interactive:
            main_component_count = 1 if any(main_mask) else 0
            rembrandt_component_count = 1 if any(selected_patch) else 0
            component_count = main_component_count + (
                0 if not any(selected_patch) or patch_connected else rembrandt_component_count
            )
        else:
            component_count = _sdf.connected_component_count(display_mask, width, height)
            main_component_count = _sdf.connected_component_count(main_mask, width, height)
            rembrandt_component_count = _sdf.connected_component_count(
                selected_patch, width, height
            )
            patch_connected = _sdf.masks_share_2d_component(
                display_mask, main_mask, selected_patch, width, height
            )
        allowed_components = max(1, main_component_count) + (
            0 if not any(selected_patch) or patch_connected else 1
        )
        valid = rembrandt_component_count <= 1 and component_count <= allowed_components
        active_indices = [index for index, enabled in enumerate(active_region) if enabled]
        if active_indices:
            span_x = max(index % width for index in active_indices) - min(index % width for index in active_indices) + 1
            span_y = max(index // width for index in active_indices) - min(index // width for index in active_indices) + 1
            attach_radius_pixels = float(settings.sdf_attach_radius) * max(span_x, span_y)
        else:
            attach_radius_pixels = 0.0
        warning = ""
        if not valid:
            warning = "结构引导 Union 产生了第三亮区或多个伦勃朗组件。"
        elif anatomy_cache.get("warning"):
            warning = str(anatomy_cache["warning"])
        display_field = (
            [-1.0 if enabled else 1.0 for enabled in display_mask]
            if interactive
            else _sdf.signed_distance_field(display_mask, width, height)
        )
        return _sdf.SDFUnionResult(
            display_field=display_field,
            candidate_field=display_field,
            hard_union_field=display_field,
            display_mask=display_mask,
            candidate_mask=display_mask,
            cleaned_patch_mask=selected_patch,
            valid=valid,
            patch_visible=any(selected_patch),
            component_count=component_count,
            bridge_pixel_count=sum(
                bool(value) and not hard_mask[index]
                for index, value in enumerate(display_mask)
            ),
            attach_radius_pixels=attach_radius_pixels,
            warning=warning,
            main_mask=main_mask,
            facing_boundary_mask=list(capture.facing_boundary_mask),
            connection_path_mask=path_mask,
            anatomy_field_mask=(None if interactive else list(anatomy_cache["roi_mask"])),
            main_component_count=main_component_count,
            patch_connected=patch_connected,
            ridge_height_values=(
                prepared["ridge_height_values"].tolist()
                if include_detail_buffers and not interactive and prepared is not None and _np is not None
                else None
            ),
            normal_delta_values=(
                prepared["normal_delta_values"].tolist()
                if include_detail_buffers and not interactive and prepared is not None and _np is not None
                else None
            ),
            raw_patch_mask=list(patch_mask),
            main_growth_mask=list(main_growth),
            patch_growth_mask=list(patch_growth),
            corridor_mask=list(capture.corridor_mask or ()),
            main_growth_pixel_count=sum(main_growth),
            patch_growth_pixel_count=sum(patch_growth),
            corridor_pixel_count=int(capture.corridor_node_count),
            main_growth_distance=float(capture.main_growth_distance),
            patch_growth_distance=float(capture.patch_growth_distance),
            corridor_channel_count=int(capture.corridor_channel_count),
            detail_height_values=(
                prepared["detail_height_values"].tolist()
                if include_detail_buffers and prepared is not None and _np is not None
                else None
            ),
            composed_normal_values=(
                [tuple(float(axis) for axis in vector) for vector in prepared["composed_normal_values"]]
                if include_detail_buffers and prepared is not None and _np is not None
                else None
            ),
        )

    active_indices = [index for index, enabled in enumerate(active_region) if enabled]
    if active_indices:
        xs = [index % width for index in active_indices]
        ys = [index // width for index in active_indices]
        curve_bbox = (min(xs), min(ys), max(xs) + 1, max(ys) + 1)
    else:
        curve_bbox = patch_pixel_bounds(core_settings)

    union_settings = _sdf.SDFUnionSettings(
        attach_radius_ratio=max(0.0, float(getattr(settings, "sdf_attach_radius", 0.0))),
        union_softness_ratio=max(0.0, float(getattr(settings, "sdf_union_softness", 0.25))),
        edge_softness_pixels=max(0.0, float(getattr(settings, "sdf_edge_softness", 1.0))),
        face_center_x=float(settings.mirror_u_center) * width,
    )
    union_builder = (
        _sdf.build_downsampled_directional_sdf_union
        if interactive_downsample > 1
        else _sdf.build_supersampled_directional_sdf_union
    )
    return union_builder(
        main_mask,
        patch_mask,
        width,
        height,
        tuple(int(value) for value in curve_bbox),
        union_settings,
        scale=interactive_downsample if interactive_downsample > 1 else supersample_scale,
    )

def sdf_field_preview_float_buffer(field_values, edge_softness):
    if _np is None:
        return None
    field = _np.asarray(field_values, dtype=_np.float32)
    softness = max(float(edge_softness), 1.0e-6)
    blend = _np.clip((field + softness) / (2.0 * softness), 0.0, 1.0)
    values = 1.0 - blend * blend * (3.0 - 2.0 * blend)
    buffer = _np.empty((field.size, 4), dtype=_np.float32)
    buffer[:, 0] = values
    buffer[:, 1] = values
    buffer[:, 2] = values
    buffer[:, 3] = 1.0
    return buffer.reshape(-1)


def sdf_preview_float_buffer(result, edge_softness):
    return sdf_field_preview_float_buffer(result.display_field, edge_softness)


def sdf_preview_pixels(result, edge_softness, width, height, debug_view="FINAL", profile_edit_overlay=False):
    direct_values = None
    direct_pixels = None
    debug_view = str(debug_view or "FINAL")
    if debug_view == "MAIN":
        mask = result.main_mask or [False] * (width * height)
        field = _sdf.signed_distance_field(mask, width, height)
    elif debug_view == "CONVEX":
        field = _sdf.signed_distance_field(result.cleaned_patch_mask, width, height)
    elif debug_view == "RAW_PATCH":
        mask = result.raw_patch_mask or result.cleaned_patch_mask
        field = _sdf.signed_distance_field(mask, width, height)
    elif debug_view == "RIDGE_HEIGHT":
        heights = result.ridge_height_values or [0.0] * (width * height)
        maximum = max((abs(float(value)) for value in heights), default=0.0)
        scale = maximum if maximum > 1.0e-8 else 1.0
        direct_values = [0.5 + 0.5 * max(-1.0, min(1.0, float(value) / scale)) for value in heights]
    elif debug_view == "NORMAL_DELTA":
        deltas = result.normal_delta_values or [0.0] * (width * height)
        maximum = max((float(value) for value in deltas), default=0.0)
        scale = maximum if maximum > 1.0e-8 else 1.0
        direct_values = [max(0.0, min(1.0, float(value) / scale)) for value in deltas]
    elif debug_view == "DETAIL_HEIGHT":
        heights = result.detail_height_values or [0.0] * (width * height)
        maximum = max((abs(float(value)) for value in heights), default=0.0)
        scale = maximum if maximum > 1.0e-8 else 1.0
        direct_values = [
            0.5 + 0.5 * max(-1.0, min(1.0, float(value) / scale))
            for value in heights
        ]
    elif debug_view == "COMPOSED_NORMAL":
        normals = result.composed_normal_values or [(0.0, 0.0, 1.0)] * (width * height)
        direct_pixels = [
            (
                int(round(max(0.0, min(1.0, 0.5 + 0.5 * float(vector[0]))) * 255.0)),
                int(round(max(0.0, min(1.0, 0.5 + 0.5 * float(vector[1]))) * 255.0)),
                int(round(max(0.0, min(1.0, 0.5 + 0.5 * float(vector[2]))) * 255.0)),
                255,
            )
            for vector in normals
        ]
    elif debug_view == "MAIN_GROWTH":
        mask = result.main_growth_mask or [False] * (width * height)
        field = _sdf.signed_distance_field(mask, width, height)
    elif debug_view == "PATCH_GROWTH":
        mask = result.patch_growth_mask or [False] * (width * height)
        field = _sdf.signed_distance_field(mask, width, height)
    elif debug_view == "CORRIDOR":
        mask = result.corridor_mask or [False] * (width * height)
        field = _sdf.signed_distance_field(mask, width, height)
    elif debug_view == "FACING":
        mask = result.facing_boundary_mask or [False] * (width * height)
        field = _sdf.signed_distance_field(mask, width, height)
    elif debug_view == "ANATOMY":
        mask = result.anatomy_field_mask or [False] * (width * height)
        field = _sdf.signed_distance_field(mask, width, height)
    elif debug_view == "PATH":
        mask = result.connection_path_mask or [False] * (width * height)
        field = _sdf.signed_distance_field(mask, width, height)
    else:
        field = result.display_field
    if direct_pixels is not None:
        return direct_pixels
    values = direct_values if direct_values is not None else _sdf.preview_values(field, edge_softness)
    if profile_edit_overlay and debug_view == "FINAL":
        return _sdf.profile_edit_overlay_pixels(
            values,
            result.main_mask or [False] * (width * height),
            result.cleaned_patch_mask or [False] * (width * height),
        )
    return [
        (int(round(value * 255.0)), int(round(value * 255.0)), int(round(value * 255.0)), 255)
        for value in values
    ]


def sdf_preview_material_for_image(image, uv_map_name=""):
    material = bpy.data.materials.get("Nose Normal UE Toon SDF Preview")
    if material is None:
        material = bpy.data.materials.new("Nose Normal UE Toon SDF Preview")
    material.diffuse_color = (1.0, 1.0, 1.0, 1.0)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    for node in list(nodes):
        nodes.remove(node)

    texture = nodes.new("ShaderNodeTexImage")
    texture.name = "NoseNormal_SDFPreview_Texture"
    texture.image = image
    texture.interpolation = "Linear"
    texture.location = (-320, 40)
    emission = nodes.new("ShaderNodeEmission")
    emission.location = (-80, 40)
    output = nodes.new("ShaderNodeOutputMaterial")
    output.location = (160, 40)
    links.new(texture.outputs["Color"], emission.inputs["Color"])
    links.new(emission.outputs["Emission"], output.inputs["Surface"])
    bind_texture_to_uv_map(material, texture, uv_map_name, "NoseNormal_SDFPreview_UVMap")
    return material

def ensure_normal_detail_left_toon_material(context, settings):
    obj = getattr(settings, "target_mesh", None)
    image = bpy.data.images.get("Nose_Normal_UE_Toon_SDF_Preview")
    if obj is None or obj.type != "MESH" or image is None:
        return False
    assign_preview_material(context, obj, sdf_preview_material_for_image(image, active_uv_map_name(obj)))
    return True

def update_sdf_preview_material_image(image):
    material = bpy.data.materials.get("Nose Normal UE Toon SDF Preview")
    if material is None or material.node_tree is None:
        return False
    texture = material.node_tree.nodes.get("NoseNormal_SDFPreview_Texture")
    if texture is None:
        return False
    texture.image = image
    return True


def _normal_detail_image_rgba_values(image):
    width = int(image.size[0])
    height = int(image.size[1])
    if _np is not None:
        rgba = _np.empty(width * height * 4, dtype=_np.float32)
        image.pixels.foreach_get(rgba)
        return rgba
    return list(image.pixels)


def _copy_normal_detail_normal_values(values):
    if _np is not None:
        return _np.asarray(values, dtype=_np.float32).reshape(-1).copy()
    return [float(value) for value in values]


def _store_normal_detail_normal_cache(image, rgba):
    cached_rgba = _copy_normal_detail_normal_values(rgba)
    _normal_detail_normal_cache[image.name] = {
        "size": (int(image.size[0]), int(image.size[1])),
        "pointer": int(image.as_pointer()),
        "rgba": cached_rgba,
        "samples": {},
        "alpha_samples": {},
    }
    return cached_rgba


def invalidate_normal_detail_normal_cache(image=None):
    """Forget direct-normal cache data after an external Image.pixels write.

    Blender Image pixels have no revision counter, so Task 4 must call this or
    patch_normal_detail_normal_cache_roi after a GPU/CPU write outside this module.
    """
    if image is None:
        _normal_detail_normal_cache.clear()
        return
    _normal_detail_normal_cache.pop(image.name, None)


def _normal_detail_cached_rgba_values(image, refresh=False):
    if image is None:
        raise ValueError("Direct normal detail image is not initialized.")
    size = (int(image.size[0]), int(image.size[1]))
    cached = _normal_detail_normal_cache.get(image.name)
    if (
        refresh
        or cached is None
        or tuple(cached.get("size", ())) != size
        or int(cached.get("pointer", 0)) != int(image.as_pointer())
    ):
        return _store_normal_detail_normal_cache(
            image,
            _normal_detail_image_rgba_values(image),
        )
    return cached["rgba"]


def _normal_detail_normal_cache_entry(image, refresh=False):
    _normal_detail_cached_rgba_values(image, refresh=refresh)
    return _normal_detail_normal_cache[image.name]


def _normal_detail_sampled_rgba_values(image, width, height, refresh=False):
    width = int(width)
    height = int(height)
    entry = _normal_detail_normal_cache_entry(image, refresh=refresh)
    key = (width, height)
    samples = entry["samples"]
    if refresh:
        samples.pop(key, None)
    sample = samples.get(key)
    if sample is None:
        source_width, source_height = entry["size"]
        sampled_rgba = _gpu_paint.resample_normal_rgba(
            entry["rgba"], source_width, source_height, width, height
        )
        normals, alpha = _gpu_paint.decode_normal_rgba(sampled_rgba)
        sample = {
            "rgba": _copy_normal_detail_normal_values(sampled_rgba),
            "normals": _copy_normal_detail_normal_values(normals).reshape(-1, 3)
            if _np is not None
            else [tuple(float(component) for component in normal) for normal in normals],
            "alpha": _copy_normal_detail_normal_values(alpha),
        }
        samples[key] = sample
    return sample["rgba"]


def _normal_detail_sampled_normal_values(image, width, height, refresh=False):
    key = (int(width), int(height))
    _normal_detail_sampled_rgba_values(image, key[0], key[1], refresh=refresh)
    sample = _normal_detail_normal_cache[image.name]["samples"][key]
    return sample["normals"], sample["alpha"]


def _normal_detail_sampled_alpha_values(image, width, height, refresh=False):
    width = int(width)
    height = int(height)
    entry = _normal_detail_normal_cache_entry(image, refresh=refresh)
    key = (width, height)
    normal_sample = entry["samples"].get(key)
    if normal_sample is not None:
        return normal_sample["alpha"]
    alpha_samples = entry["alpha_samples"]
    if refresh:
        alpha_samples.pop(key, None)
    sampled = alpha_samples.get(key)
    if sampled is None:
        source_width, source_height = entry["size"]
        source_alpha = (
            _np.asarray(entry["rgba"], dtype=_np.float32).reshape(-1)[3::4]
            if _np is not None
            else [float(value) for value in entry["rgba"][3::4]]
        )
        sampled = _copy_normal_detail_normal_values(
            _resample_normal_detail_height(
                source_alpha, source_width, source_height, width, height
            )
        )
        alpha_samples[key] = sampled
    return sampled


def _normal_detail_target_roi_for_source_roi(
    source_size, target_size, source_start, source_length
):
    source_end = source_start + source_length
    first = None
    last = None
    for target_coordinate in range(target_size):
        source_coordinate = (
            (target_coordinate + 0.5) * source_size / target_size - 0.5
        )
        source_coordinate = max(0.0, min(source_size - 1, source_coordinate))
        lower = int(math.floor(source_coordinate))
        upper = min(lower + 1, source_size - 1)
        if lower < source_end and upper >= source_start:
            if first is None:
                first = target_coordinate
            last = target_coordinate
    if first is None:
        return None
    return first, last - first + 1


def _normal_detail_target_roi_from_source_roi(
    source_width, source_height, target_width, target_height, x, y, width, height
):
    target_x = _normal_detail_target_roi_for_source_roi(
        source_width, target_width, x, width
    )
    target_y = _normal_detail_target_roi_for_source_roi(
        source_height, target_height, y, height
    )
    if target_x is None or target_y is None:
        return None
    return target_x[0], target_y[0], target_x[1], target_y[1]


def _normal_detail_source_axis_bounds(source_size, target_size, start, length):
    first_coordinate = (start + 0.5) * source_size / target_size - 0.5
    last_coordinate = (start + length - 0.5) * source_size / target_size - 0.5
    first_coordinate = max(0.0, min(source_size - 1, first_coordinate))
    last_coordinate = max(0.0, min(source_size - 1, last_coordinate))
    source_start = int(math.floor(first_coordinate))
    source_end = min(int(math.floor(last_coordinate)) + 2, source_size)
    return source_start, source_end


def _normal_detail_cached_source_roi_rgba(entry, x, y, width, height):
    source_width, source_height = entry["size"]
    if _np is not None:
        return entry["rgba"].reshape(source_height, source_width, 4)[
            y:y + height, x:x + width
        ].reshape(-1).copy()
    values = []
    for row in range(height):
        start = ((y + row) * source_width + x) * 4
        values.extend(entry["rgba"][start:start + width * 4])
    return values


def _normal_detail_resample_cached_target_roi(
    entry, target_width, target_height, target_x, target_y, width, height
):
    source_width, source_height = entry["size"]
    source_x, source_x_end = _normal_detail_source_axis_bounds(
        source_width, target_width, target_x, width
    )
    source_y, source_y_end = _normal_detail_source_axis_bounds(
        source_height, target_height, target_y, height
    )
    local_width = source_x_end - source_x
    local_height = source_y_end - source_y
    source = _normal_detail_cached_source_roi_rgba(
        entry, source_x, source_y, local_width, local_height
    )
    normals, _alpha = _gpu_paint.decode_normal_rgba(source)
    if _np is not None:
        # Keep the scalar path's double-precision weights and accumulation
        # order, but process the display ROI in arrays instead of Python pixels.
        sx = _np.clip((_np.arange(target_x, target_x + width, dtype=_np.float64)
                       + 0.5) * source_width / target_width - 0.5, 0, source_width - 1)
        sy = _np.clip((_np.arange(target_y, target_y + height, dtype=_np.float64)
                       + 0.5) * source_height / target_height - 0.5, 0, source_height - 1)
        x0, y0 = _np.floor(sx).astype(_np.int64), _np.floor(sy).astype(_np.int64)
        x1, y1 = _np.minimum(x0 + 1, source_width - 1), _np.minimum(y0 + 1, source_height - 1)
        tx, ty = (sx - x0)[None, :], (sy - y0)[:, None]
        sampled_normals = _np.zeros((height, width, 3), dtype=_np.float64)
        sampled_alpha = _np.zeros((height, width), dtype=_np.float64)
        source_alpha = _np.asarray(source).reshape(-1, 4)[:, 3]
        for xs, ys, weight in ((x0, y0, (1.0-tx)*(1.0-ty)),
                               (x1, y0, tx*(1.0-ty)),
                               (x0, y1, (1.0-tx)*ty), (x1, y1, tx*ty)):
            indices = (ys[:, None]-source_y)*local_width + xs[None, :]-source_x
            sampled_normals += normals[indices].astype(_np.float64) * weight[..., None]
            sampled_alpha += source_alpha[indices].astype(_np.float64) * weight
        lengths = _np.sqrt(_np.sum(sampled_normals * sampled_normals, axis=-1))
        valid = lengths > 1.0e-12
        sampled_normals[valid] /= lengths[valid, None]
        sampled_normals[~valid] = (0.0, 0.0, 1.0)
        rgba = _np.empty((height, width, 4), dtype=_np.float64)
        rgba[..., :3] = sampled_normals * 0.5 + 0.5
        rgba[..., 3] = sampled_alpha
        return rgba.reshape(-1), sampled_normals.reshape(-1, 3), sampled_alpha.reshape(-1)
    rgba = []
    sampled_normals = []
    sampled_alpha = []
    for output_y in range(target_y, target_y + height):
        source_y_coordinate = (output_y + 0.5) * source_height / target_height - 0.5
        source_y_coordinate = max(0.0, min(source_height - 1, source_y_coordinate))
        y0 = int(math.floor(source_y_coordinate))
        y1 = min(y0 + 1, source_height - 1)
        ty = source_y_coordinate - y0
        for output_x in range(target_x, target_x + width):
            source_x_coordinate = (output_x + 0.5) * source_width / target_width - 0.5
            source_x_coordinate = max(0.0, min(source_width - 1, source_x_coordinate))
            x0 = int(math.floor(source_x_coordinate))
            x1 = min(x0 + 1, source_width - 1)
            tx = source_x_coordinate - x0
            indices = (
                (y0 - source_y) * local_width + (x0 - source_x),
                (y0 - source_y) * local_width + (x1 - source_x),
                (y1 - source_y) * local_width + (x0 - source_x),
                (y1 - source_y) * local_width + (x1 - source_x),
            )
            weights = (
                (1.0 - tx) * (1.0 - ty),
                tx * (1.0 - ty),
                (1.0 - tx) * ty,
                tx * ty,
            )
            normal = [
                sum(float(normals[index][axis]) * weight for index, weight in zip(indices, weights))
                for axis in range(3)
            ]
            normal_length = math.sqrt(sum(component * component for component in normal))
            if normal_length <= 1.0e-12:
                normal = (0.0, 0.0, 1.0)
            else:
                normal = tuple(component / normal_length for component in normal)
            alpha = sum(
                float(source[index * 4 + 3]) * weight
                for index, weight in zip(indices, weights)
            )
            rgba.extend((
                normal[0] * 0.5 + 0.5,
                normal[1] * 0.5 + 0.5,
                normal[2] * 0.5 + 0.5,
                alpha,
            ))
            sampled_normals.append(normal)
            sampled_alpha.append(alpha)
    return rgba, sampled_normals, sampled_alpha


def _normal_detail_resample_cached_alpha_roi(
    entry, target_width, target_height, target_x, target_y, width, height
):
    source_width, source_height = entry["size"]
    source_x, source_x_end = _normal_detail_source_axis_bounds(
        source_width, target_width, target_x, width
    )
    source_y, source_y_end = _normal_detail_source_axis_bounds(
        source_height, target_height, target_y, height
    )
    local_width = source_x_end - source_x
    local_height = source_y_end - source_y
    source = _normal_detail_cached_source_roi_rgba(
        entry, source_x, source_y, local_width, local_height
    )
    alpha = []
    for output_y in range(target_y, target_y + height):
        source_y_coordinate = (output_y + 0.5) * source_height / target_height - 0.5
        source_y_coordinate = max(0.0, min(source_height - 1, source_y_coordinate))
        y0 = int(math.floor(source_y_coordinate))
        y1 = min(y0 + 1, source_height - 1)
        ty = source_y_coordinate - y0
        for output_x in range(target_x, target_x + width):
            source_x_coordinate = (output_x + 0.5) * source_width / target_width - 0.5
            source_x_coordinate = max(0.0, min(source_width - 1, source_x_coordinate))
            x0 = int(math.floor(source_x_coordinate))
            x1 = min(x0 + 1, source_width - 1)
            tx = source_x_coordinate - x0
            indices = (
                (y0 - source_y) * local_width + (x0 - source_x),
                (y0 - source_y) * local_width + (x1 - source_x),
                (y1 - source_y) * local_width + (x0 - source_x),
                (y1 - source_y) * local_width + (x1 - source_x),
            )
            weights = (
                (1.0 - tx) * (1.0 - ty),
                tx * (1.0 - ty),
                (1.0 - tx) * ty,
                tx * ty,
            )
            alpha.append(sum(
                float(source[index * 4 + 3]) * weight
                for index, weight in zip(indices, weights)
            ))
    return alpha


def _normal_detail_write_cached_normal_roi(
    sample, target_width, target_x, target_y, width, height, rgba, normals, alpha
):
    for row in range(height):
        for column in range(width):
            source_index = row * width + column
            target_index = (target_y + row) * target_width + target_x + column
            sample["rgba"][target_index * 4:target_index * 4 + 4] = rgba[
                source_index * 4:source_index * 4 + 4
            ]
            sample["normals"][target_index] = normals[source_index]
            sample["alpha"][target_index] = alpha[source_index]


def _normal_detail_write_cached_alpha_roi(
    sample, target_width, target_x, target_y, width, height, alpha
):
    for row in range(height):
        for column in range(width):
            source_index = row * width + column
            target_index = (target_y + row) * target_width + target_x + column
            sample[target_index] = alpha[source_index]
def _write_normal_detail_live_proxy_roi(image, x, y, width, height, rgba):
    """Write a small display proxy rectangle; never upload the export image."""
    proxy_width = int(image.size[0])
    proxy_height = int(image.size[1])
    x, y, width, height = (int(x), int(y), int(width), int(height))
    if (
        width <= 0
        or height <= 0
        or x < 0
        or y < 0
        or x + width > proxy_width
        or y + height > proxy_height
    ):
        raise ValueError("Live normal preview ROI is outside the proxy image.")
    values = _copy_normal_detail_normal_values(rgba)
    if len(values) != width * height * 4:
        raise ValueError("Live normal preview ROI dimensions do not match the patch.")
    row_stride = width * 4
    for row in range(height):
        source_start = row * row_stride
        target_start = ((y + row) * proxy_width + x) * 4
        image.pixels[target_start:target_start + row_stride] = values[
            source_start:source_start + row_stride
        ]
    image.update()


def ensure_normal_detail_live_proxy_image(settings, direct_image):
    """Create a bounded-resolution copy used only while GPU painting is live."""
    if direct_image is None:
        return None
    source_width = int(direct_image.size[0])
    source_height = int(direct_image.size[1])
    proxy_size = min(
        NORMAL_DETAIL_LIVE_PROXY_RESOLUTION,
        source_width,
        source_height,
    )
    proxy_size = max(1, int(proxy_size))
    image = bpy.data.images.get(NORMAL_DETAIL_LIVE_PROXY_IMAGE_NAME)
    if image is not None and tuple(int(value) for value in image.size) != (proxy_size, proxy_size):
        bpy.data.images.remove(image)
        image = None
    if image is None:
        image = bpy.data.images.new(
            NORMAL_DETAIL_LIVE_PROXY_IMAGE_NAME,
            width=proxy_size,
            height=proxy_size,
            alpha=True,
            float_buffer=True,
        )
    _prepare_normal_detail_normal_image(image)
    source = _normal_detail_cached_rgba_values(direct_image, refresh=True)
    pixels = _gpu_paint.resample_normal_rgba(
        source,
        source_width,
        source_height,
        proxy_size,
        proxy_size,
    )
    image.pixels.foreach_set(pixels)
    image.update()
    return image


def update_normal_detail_live_proxy_roi(direct_image, proxy_image, x, y, width, height):
    """Resample just the changed source rectangle into the small display proxy."""
    if direct_image is None or proxy_image is None:
        return False
    entry = _normal_detail_normal_cache_entry(direct_image)
    source_width, source_height = entry["size"]
    target_width = int(proxy_image.size[0])
    target_height = int(proxy_image.size[1])
    target_roi = _normal_detail_target_roi_from_source_roi(
        source_width,
        source_height,
        target_width,
        target_height,
        int(x),
        int(y),
        int(width),
        int(height),
    )
    if target_roi is None:
        return False
    target_x, target_y, target_roi_width, target_roi_height = target_roi
    pixels, _normals, _alpha = _normal_detail_resample_cached_target_roi(
        entry,
        target_width,
        target_height,
        target_x,
        target_y,
        target_roi_width,
        target_roi_height,
    )
    _write_normal_detail_live_proxy_roi(
        proxy_image,
        target_x,
        target_y,
        target_roi_width,
        target_roi_height,
        pixels,
    )
    return True

def patch_normal_detail_normal_cache_roi(image, x, y, width, height, rgba, *, sync_image=False):
    """Patch direct-normal source and target caches after an external synchronized write."""
    entry = _normal_detail_normal_cache_entry(image)
    source_width, source_height = entry["size"]
    x, y, width, height = (int(x), int(y), int(width), int(height))
    if width <= 0 or height <= 0 or x < 0 or y < 0 or x + width > source_width or y + height > source_height:
        raise ValueError("Direct normal cache ROI is outside the image.")
    patch = _copy_normal_detail_normal_values(rgba)
    if len(patch) != width * height * 4:
        raise ValueError("Direct normal cache ROI dimensions do not match the patch.")
    if _np is not None:
        patch = _np.clip(patch, 0.0, 1.0)
        entry["rgba"].reshape(source_height, source_width, 4)[y:y + height, x:x + width] = patch.reshape(height, width, 4)
    else:
        for row in range(height):
            source_start = ((y + row) * source_width + x) * 4
            patch_start = row * width * 4
            entry["rgba"][source_start:source_start + width * 4] = patch[patch_start:patch_start + width * 4]

    source_key = (source_width, source_height)
    source_sample = entry["samples"].get(source_key)
    if source_sample is not None:
        normals, alpha = _gpu_paint.decode_normal_rgba(patch)
        _normal_detail_write_cached_normal_roi(
            source_sample,
            source_width,
            x,
            y,
            width,
            height,
            patch,
            normals,
            alpha,
        )
    source_alpha_sample = entry["alpha_samples"].get(source_key)
    if source_alpha_sample is not None:
        _normal_detail_write_cached_alpha_roi(
            source_alpha_sample,
            source_width,
            x,
            y,
            width,
            height,
            [patch[index * 4 + 3] for index in range(width * height)],
        )

    for target_key, sample in tuple(entry["samples"].items()):
        if target_key == source_key:
            continue
        target_width, target_height = target_key
        target_roi = _normal_detail_target_roi_from_source_roi(
            source_width,
            source_height,
            target_width,
            target_height,
            x,
            y,
            width,
            height,
        )
        if target_roi is None:
            continue
        target_x, target_y, target_roi_width, target_roi_height = target_roi
        sampled_rgba, normals, alpha = _normal_detail_resample_cached_target_roi(
            entry,
            target_width,
            target_height,
            target_x,
            target_y,
            target_roi_width,
            target_roi_height,
        )
        _normal_detail_write_cached_normal_roi(
            sample,
            target_width,
            target_x,
            target_y,
            target_roi_width,
            target_roi_height,
            sampled_rgba,
            normals,
            alpha,
        )

    for target_key, alpha_sample in tuple(entry["alpha_samples"].items()):
        if target_key == source_key:
            continue
        target_width, target_height = target_key
        target_roi = _normal_detail_target_roi_from_source_roi(
            source_width,
            source_height,
            target_width,
            target_height,
            x,
            y,
            width,
            height,
        )
        if target_roi is None:
            continue
        target_x, target_y, target_roi_width, target_roi_height = target_roi
        alpha = _normal_detail_resample_cached_alpha_roi(
            entry,
            target_width,
            target_height,
            target_x,
            target_y,
            target_roi_width,
            target_roi_height,
        )
        _normal_detail_write_cached_alpha_roi(
            alpha_sample,
            target_width,
            target_x,
            target_y,
            target_roi_width,
            target_roi_height,
            alpha,
        )
    # GPU painting normally updates the resident cache only.  At an explicit
    # synchronization boundary, also commit the cache to Blender's Image ID so
    # save/export/material rebinding cannot observe the pre-stroke pixels.
    if sync_image:
        image.pixels.foreach_set(entry["rgba"])
        image.update()

def _set_normal_detail_image_rgba_values(image, rgba):
    expected = int(image.size[0]) * int(image.size[1]) * 4
    if _np is not None:
        values = _np.asarray(rgba, dtype=_np.float32).reshape(-1)
        if values.size != expected:
            raise ValueError("Direct normal RGBA dimensions do not match the image.")
        values = _np.clip(values, 0.0, 1.0)
    else:
        values = [max(0.0, min(1.0, float(value))) for value in rgba]
        if len(values) != expected:
            raise ValueError("Direct normal RGBA dimensions do not match the image.")
    image.pixels.foreach_set(values)
    image.update()
    _store_normal_detail_normal_cache(image, values)


def _prepare_normal_detail_normal_image(image):
    try:
        image.alpha_mode = "CHANNEL_PACKED"
    except (TypeError, ValueError):
        pass
    try:
        if image.colorspace_settings.name != "Non-Color":
            image.colorspace_settings.name = "Non-Color"
    except (TypeError, ValueError):
        pass
    image.use_fake_user = True
    return image


def _configure_normal_detail_normal_image(image):
    image.update()
    image.pack()
    return image


def _normal_detail_prepare_paint_alpha(image):
    """Convert imported opacity alpha to an editable neutral height."""
    if image is None:
        return False
    rgba = _normal_detail_cached_rgba_values(image, refresh=True)
    # A saved authoring session may legitimately have saturated binary height.
    # Do not reinterpret its alpha as imported opacity on re-entry.
    from . import nose_toon_normal_baker_paint_baseline as paint_baseline
    if paint_baseline.valid_baseline(image, rgba) is not None:
        return False
    if _np is not None:
        values = _np.asarray(rgba, dtype=_np.float32).reshape(-1, 4).copy()
        alpha = values[:, 3]
        if _np.all((alpha <= 0.001) | (alpha >= 0.999)):
            values[:, 3] = 0.5
            _set_normal_detail_image_rgba_values(image, values.reshape(-1))
            image["nose_normal_detail_height_alpha_initialized"] = True
            return True
    else:
        values = list(rgba)
        if all(
            float(values[index]) <= 0.001 or float(values[index]) >= 0.999
            for index in range(3, len(values), 4)
        ):
            for index in range(3, len(values), 4):
                values[index] = 0.5
            _set_normal_detail_image_rgba_values(image, values)
            image["nose_normal_detail_height_alpha_initialized"] = True
            return True
    # Intermediate alpha carries existing brush height; retain it.
    image["nose_normal_detail_height_alpha_initialized"] = True
    return False


def _new_normal_detail_normal_image(width, height):
    return _prepare_normal_detail_normal_image(
        bpy.data.images.new(
            NORMAL_DETAIL_NORMAL_IMAGE_NAME,
            width=int(width),
            height=int(height),
            alpha=True,
            float_buffer=True,
        )
    )


def _discard_staged_normal_detail_normal_image(image):
    if image is None:
        return
    _normal_detail_normal_cache.pop(image.name, None)
    try:
        bpy.data.images.remove(image)
    except (ReferenceError, RuntimeError):
        pass


def _stage_normal_detail_normal_image(width, height, rgba, properties):
    existing_image_pointers = {
        int(image.as_pointer()) for image in bpy.data.images
    }
    staged = None
    try:
        staged = _new_normal_detail_normal_image(width, height)
        staged.name = f"{NORMAL_DETAIL_NORMAL_IMAGE_NAME}_Staging"
        _set_normal_detail_image_rgba_values(staged, rgba)
        for key, value in properties.items():
            staged[key] = value
        _configure_normal_detail_normal_image(staged)
    except Exception:
        if staged is not None:
            _discard_staged_normal_detail_normal_image(staged)
        else:
            for candidate in list(bpy.data.images):
                if (
                    int(candidate.as_pointer()) not in existing_image_pointers
                    and candidate.name.startswith(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
                ):
                    _discard_staged_normal_detail_normal_image(candidate)
        raise
    return staged


def _commit_staged_normal_detail_normal_image(staged, previous, rgba):
    staging_name = staged.name
    previous_name = previous.name if previous is not None else ""
    previous_cache = (
        _normal_detail_normal_cache.get(previous_name)
        if previous is not None
        else None
    )
    try:
        if previous is not None:
            previous.name = f"{NORMAL_DETAIL_NORMAL_IMAGE_NAME}_Previous"
        staged.name = NORMAL_DETAIL_NORMAL_IMAGE_NAME
        if staged.name != NORMAL_DETAIL_NORMAL_IMAGE_NAME:
            raise RuntimeError("Blender could not publish the staged direct normal image.")
        _normal_detail_normal_cache.pop(staging_name, None)
        _store_normal_detail_normal_cache(staged, rgba)
        if previous is not None:
            bpy.data.images.remove(previous)
        return staged
    except Exception:
        try:
            if staged.name == NORMAL_DETAIL_NORMAL_IMAGE_NAME:
                staged.name = staging_name
            if previous is not None:
                previous.name = previous_name
        finally:
            _normal_detail_normal_cache.pop(NORMAL_DETAIL_NORMAL_IMAGE_NAME, None)
            _normal_detail_normal_cache.pop(staging_name, None)
            if previous_cache is not None:
                _normal_detail_normal_cache[previous_name] = previous_cache
            _discard_staged_normal_detail_normal_image(staged)
        raise


def _normal_detail_gradient_transform_from_surface_data(
    surface_data,
    width,
    height,
    *,
    object_matrix=None,
):
    width = int(width)
    height = int(height)
    pixel_count = width * height
    tangent_frames = surface_data[1]
    uv_jacobians = surface_data[2]
    if len(tangent_frames) != pixel_count or len(uv_jacobians) != pixel_count:
        raise ValueError("Surface data dimensions do not match the direct normal image.")
    transform = _gpu_paint.identity_gradient_transform(pixel_count)
    covered = (
        _np.zeros(pixel_count, dtype=_np.float32)
        if _np is not None
        else [0.0] * pixel_count
    )
    matrix_cache = {}
    world_basis = object_matrix.to_3x3() if object_matrix is not None else None
    for index, frame_set in enumerate(tangent_frames):
        if frame_set is None:
            continue
        covered[index] = 1.0
        jacobian = uv_jacobians[index]
        frame = frame_set[1] if world_basis is not None else frame_set[0]
        if jacobian is None or frame is None:
            continue
        key = (jacobian, frame)
        matrix = matrix_cache.get(key)
        if matrix is None:
            dp_du, dp_dv = jacobian
            tangent, bitangent, _normal = frame
            if world_basis is not None:
                # The brush height uses world-space object dimensions. UV
                # derivatives must use the same units, including object scale.
                dp_du = tuple(world_basis @ Vector(dp_du))
                dp_dv = tuple(world_basis @ Vector(dp_dv))

            def dot(left, right):
                return sum(float(left[axis]) * float(right[axis]) for axis in range(3))

            g00 = dot(dp_du, dp_du)
            g01 = dot(dp_du, dp_dv)
            g11 = dot(dp_dv, dp_dv)
            determinant = g00 * g11 - g01 * g01
            if abs(determinant) <= 1.0e-12:
                matrix = (1.0, 0.0, 0.0, 1.0)
            else:
                du_tangent = dot(dp_du, tangent)
                dv_tangent = dot(dp_dv, tangent)
                du_bitangent = dot(dp_du, bitangent)
                dv_bitangent = dot(dp_dv, bitangent)
                matrix = (
                    (g11 * du_tangent - g01 * dv_tangent) / determinant,
                    (-g01 * du_tangent + g00 * dv_tangent) / determinant,
                    (g11 * du_bitangent - g01 * dv_bitangent) / determinant,
                    (-g01 * du_bitangent + g00 * dv_bitangent) / determinant,
                )
            matrix_cache[key] = matrix
        start = index * 4
        transform[start:start + 4] = matrix
    return transform, covered


def _normal_detail_surface_cache_key(obj, width, height):
    data = getattr(obj, "data", None)
    return (
        int(obj.as_pointer()),
        int(data.as_pointer()) if data is not None else 0,
        active_uv_map_name(obj),
        int(width),
        int(height),
        tuple(round(float(value), 7) for value in getattr(obj, "dimensions", ())),
        tuple(
            (modifier.name, modifier.type, bool(modifier.show_viewport))
            for modifier in getattr(obj, "modifiers", ())
        ),
    )


def _normal_detail_surface_gradient_data(
    settings,
    width,
    height,
    *,
    context=None,
    surface_data=None,
    allow_identity=True,
):
    width = int(width)
    height = int(height)
    obj = getattr(settings, "target_mesh", None)
    if obj is not None and getattr(obj, "type", None) == "MESH":
        if surface_data is None:
            try:
                surface_data = bake_mesh_surface_data(
                    context or bpy.context,
                    obj,
                    width,
                    height,
                )
            except (AttributeError, RuntimeError, ValueError) as exc:
                if not allow_identity:
                    raise ValueError(
                        f"Surface-aware direct normal conversion is unavailable: {exc}"
                    ) from exc
        if surface_data is not None:
            transform, covered = _normal_detail_gradient_transform_from_surface_data(
                surface_data,
                width,
                height,
                object_matrix=obj.matrix_world,
            )
            return transform, covered, surface_data, "SURFACE_AWARE"
    if not allow_identity:
        raise ValueError(
            "Surface-aware direct normal conversion is deferred until a valid target mesh is available."
        )
    pixel_count = width * height
    return (
        _gpu_paint.identity_gradient_transform(pixel_count),
        _np.ones(pixel_count, dtype=_np.float32)
        if _np is not None
        else [1.0] * pixel_count,
        None,
        "IDENTITY_FALLBACK",
    )


def _normal_detail_default_reference_amplitude(settings):
    obj = getattr(settings, "target_mesh", None)
    max_dimension = max(
        (float(value) for value in getattr(obj, "dimensions", ())),
        default=1.0,
    )
    return max(1.0e-12, _detail.detail_height_amplitude(max_dimension, 1.0))


def _normal_detail_reference_amplitude(image, settings, *, assume_current=True):
    getter = getattr(image, "get", None)
    stored = float(getter(NORMAL_DETAIL_REFERENCE_AMPLITUDE_KEY, 0.0)) if getter else 0.0
    if stored > 1.0e-12:
        return stored
    reference = (
        _normal_detail_amplitude_for_settings(settings)
        if assume_current
        else _normal_detail_default_reference_amplitude(settings)
    )
    if reference <= 1.0e-12:
        reference = _normal_detail_default_reference_amplitude(settings)
    try:
        image[NORMAL_DETAIL_REFERENCE_AMPLITUDE_KEY] = float(reference)
        image[NORMAL_DETAIL_REFERENCE_DEPTH_KEY] = float(
            getattr(settings, "normal_detail_depth", 1.0) if assume_current else 1.0
        )
    except (AttributeError, TypeError):
        pass
    return float(reference)


def _normal_detail_depth_factor(settings, image):
    reference = _normal_detail_reference_amplitude(image, settings)
    desired = _normal_detail_amplitude_for_settings(settings)
    return 0.0 if desired <= 0.0 else desired / max(reference, 1.0e-12)


def _normal_detail_scale_normals(normals, factor):
    factor = max(0.0, float(factor))
    if _np is not None:
        values = _np.asarray(normals, dtype=_np.float32).reshape(-1, 3).copy()
        values[:, :2] *= factor
        lengths = _np.linalg.norm(values, axis=1)
        valid = lengths > 1.0e-12
        values[valid] /= lengths[valid, None]
        values[~valid] = (0.0, 0.0, 1.0)
        return values
    scaled = []
    for normal in normals:
        value = (
            float(normal[0]) * factor,
            float(normal[1]) * factor,
            float(normal[2]),
        )
        scaled.append(normalize(value))
    return scaled


def _normal_detail_amplitude_for_settings(settings):
    obj = getattr(settings, "target_mesh", None)
    max_dimension = max(
        (float(value) for value in getattr(obj, "dimensions", ())),
        default=1.0,
    )
    return _detail.detail_height_amplitude(
        max_dimension,
        getattr(settings, "normal_detail_depth", 1.0),
    )


def _sync_normal_detail_normal_image_from_height(
    settings,
    values,
    width,
    height,
    *,
    context=None,
    surface_data=None,
    gradient_transform=None,
    surface_mask=None,
    allow_identity=True,
):
    width = int(width)
    height = int(height)
    if width <= 0 or height <= 0:
        raise ValueError("Direct normal detail dimensions must be positive.")
    image = bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    migrated = bool(
        image is not None
        and image.get("nose_normal_detail_migrated_from_height", False)
    )
    stored_reference = (
        float(image.get(NORMAL_DETAIL_REFERENCE_AMPLITUDE_KEY, 0.0))
        if image is not None
        else 0.0
    )
    reference_amplitude = (
        stored_reference
        if stored_reference > 1.0e-12
        else _normal_detail_default_reference_amplitude(settings)
    )
    transform_mode = "SURFACE_AWARE"
    if gradient_transform is None or surface_mask is None:
        (
            gradient_transform,
            surface_mask,
            _resolved_surface_data,
            transform_mode,
        ) = _normal_detail_surface_gradient_data(
            settings,
            width,
            height,
            context=context,
            surface_data=surface_data,
            allow_identity=allow_identity,
        )
    rgba = _gpu_paint.height_to_normal_rgba(
        values,
        width,
        height,
        reference_amplitude,
        gradient_transform=gradient_transform,
        surface_mask=surface_mask,
    )
    properties = {
        NORMAL_DETAIL_REFERENCE_AMPLITUDE_KEY: float(reference_amplitude),
        NORMAL_DETAIL_REFERENCE_DEPTH_KEY: 1.0,
        NORMAL_DETAIL_SURFACE_TRANSFORM_KEY: transform_mode,
    }
    if migrated:
        properties["nose_normal_detail_migrated_from_height"] = True
    staged = _stage_normal_detail_normal_image(width, height, rgba, properties)
    if image is not None and tuple(int(value) for value in image.size) == (width, height):
        try:
            _prepare_normal_detail_normal_image(image)
            _set_normal_detail_image_rgba_values(image, rgba)
            image[NORMAL_DETAIL_REFERENCE_AMPLITUDE_KEY] = float(reference_amplitude)
            image[NORMAL_DETAIL_REFERENCE_DEPTH_KEY] = 1.0
            image[NORMAL_DETAIL_SURFACE_TRANSFORM_KEY] = transform_mode
            if migrated:
                image["nose_normal_detail_migrated_from_height"] = True
            _configure_normal_detail_normal_image(image)
        finally:
            _discard_staged_normal_detail_normal_image(staged)
        return image
    return _commit_staged_normal_detail_normal_image(staged, image, rgba)


def _normal_detail_has_gfn_source(target):
    if target is not None and _universal.is_universal(target):
        return False
    if target is None or target.type != "MESH":
        return False
    if any(
        material is not None and bool(material.get(_gfn_adapt.MATERIAL_MARKER, False))
        for material in target.data.materials
    ):
        return True
    if object_gfn_toon_source_descriptions(target):
        return True
    # A saved preview replaces the material slots, while the authored GFN
    # material remains recorded on the object for restoration.
    state_text = target.get("nose_normal_preview_materials")
    if not state_text:
        return False
    try:
        names = json.loads(state_text).get("materials", ())
    except (TypeError, ValueError):
        return False
    return any(
        material is not None and gfn_toon_source_description(material) is not None
        for material in (bpy.data.materials.get(name) for name in names)
    )


def _normal_detail_restore_gfn_base(settings, context, target, image):
    resolution = int(settings.resolution)
    if (
        context is None or target is None or target.type != "MESH"
        or not _normal_detail_has_gfn_source(target)
        or str(image.get(NORMAL_DETAIL_SURFACE_TRANSFORM_KEY, "")) != "NEUTRAL"
        or tuple(int(value) for value in image.size) != (resolution, resolution)
    ):
        return image
    if _np is None:
        raise RuntimeError("NumPy is required to preserve existing normal edits over the GFN base.")
    saved_rgba = _normal_detail_cached_rgba_values(image, refresh=True)
    backup = image.copy()
    backup.name = f"{image.name}_{target.name}_BeforeGFNBase"
    _set_normal_detail_image_rgba_values(backup, saved_rgba)
    backup.use_fake_user = True
    backup.pack()
    baked = None
    try:
        baked = _gfn_adapt.bake_base_tangent_image(
            context, target, resolution, image.name + "_GFNBase_Staged"
        )
        old_rgba = _np.asarray(
            saved_rgba, dtype=_np.float32,
        ).reshape(-1, 4)
        base_rgba = _np.asarray(baked.pixels[:], dtype=_np.float32).reshape(-1, 4)
        base = base_rgba[:, :3] * 2.0 - 1.0
        detail = old_rgba[:, :3] * 2.0 - 1.0
        # Reoriented normal mapping: the existing neutral-based edit becomes a
        # tangent-space detail over the newly recovered authored GFN base.
        t = base.copy()
        t[:, 2] += 1.0
        u = detail * _np.asarray((-1.0, -1.0, 1.0), dtype=_np.float32)
        dot = _np.sum(t * u, axis=1)
        merged = t * (dot / _np.maximum(t[:, 2], 1.0e-5))[:, None] - u
        merged /= _np.maximum(
            _np.linalg.norm(merged, axis=1)[:, None], 1.0e-8
        )
        base_rgba[:, :3] = _np.clip(merged * 0.5 + 0.5, 0.0, 1.0)
        base_rgba[:, 3] = old_rgba[:, 3]
        _set_normal_detail_image_rgba_values(image, base_rgba.reshape(-1))
        image[NORMAL_DETAIL_SURFACE_TRANSFORM_KEY] = "GFN_SOURCE_TANGENT"
        image["nose_normal_gfn_base_recovered"] = True
        image.pack()
        material = target.active_material
        if material is not None and bool(material.get(_gfn_adapt.MATERIAL_MARKER, False)):
            _gfn_adapt.bind_normal_image(
                material, image, target.data.uv_layers.active.name
            )
        return image
    except Exception:
        # Keep the saved neutral canvas and its editable backup if the source
        # bake fails; never silently discard a user's painted normals.
        raise
    finally:
        if baked is not None and bpy.data.images.get(baked.name) is baked:
            bpy.data.images.remove(baked)


def ensure_normal_detail_normal_image(
    settings,
    *,
    context=None,
    surface_data=None,
    defer_if_surface_unavailable=False,
):
    resolution = int(settings.resolution)
    if resolution <= 0:
        raise ValueError("Direct normal detail resolution must be positive.")

    image = bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    if image is not None:
        image = _normal_detail_restore_gfn_base(
            settings, context, getattr(settings, "target_mesh", None), image
        )
        source_width = int(image.size[0])
        source_height = int(image.size[1])
        if (source_width, source_height) == (resolution, resolution):
            _normal_detail_reference_amplitude(image, settings, assume_current=True)
            if (
                image.colorspace_settings.name != "Non-Color"
                or image.alpha_mode != "CHANNEL_PACKED"
            ):
                rgba = _normal_detail_cached_rgba_values(image, refresh=True)
                _prepare_normal_detail_normal_image(image)
                _set_normal_detail_image_rgba_values(image, rgba)
                return _configure_normal_detail_normal_image(image)
            # Looking up an existing canvas must be pixel-stable and cheap.
            # Repacking a generated float image on every ensure call mutates
            # RGB in Blender 5.2 and performs a full 2K/4K image encode.
            _prepare_normal_detail_normal_image(image)
            return image
        source_rgba = _normal_detail_cached_rgba_values(image)
        reference_amplitude = float(
            image.get(
                NORMAL_DETAIL_REFERENCE_AMPLITUDE_KEY,
                _normal_detail_default_reference_amplitude(settings),
            )
        )
        reference_depth = float(image.get(NORMAL_DETAIL_REFERENCE_DEPTH_KEY, 1.0))
        surface_transform = str(
            image.get(NORMAL_DETAIL_SURFACE_TRANSFORM_KEY, "UNKNOWN")
        )
        migrated = bool(
            image.get("nose_normal_detail_migrated_from_height", False)
        )
        resized = _gpu_paint.resample_normal_rgba(
            source_rgba,
            source_width,
            source_height,
            resolution,
            resolution,
        )
        properties = {
            NORMAL_DETAIL_REFERENCE_AMPLITUDE_KEY: reference_amplitude,
            NORMAL_DETAIL_REFERENCE_DEPTH_KEY: reference_depth,
            NORMAL_DETAIL_SURFACE_TRANSFORM_KEY: surface_transform,
        }
        if migrated:
            properties["nose_normal_detail_migrated_from_height"] = True
        staged = _stage_normal_detail_normal_image(
            resolution,
            resolution,
            resized,
            properties,
        )
        from . import nose_toon_normal_baker_paint_baseline as paint_baseline
        previous_baseline_name = image.get(paint_baseline.IMAGE_KEY, '')
        paint_baseline.transfer_resize(image, staged, source_rgba, resized,
                                       _gpu_paint.resample_normal_rgba)
        result = _commit_staged_normal_detail_normal_image(staged, image, resized)
        paint_baseline._retire_if_unreferenced(previous_baseline_name)
        return result

    legacy = bpy.data.images.get(NORMAL_DETAIL_IMAGE_NAME)
    if legacy is not None:
        source_width = int(legacy.size[0])
        source_height = int(legacy.size[1])
        values = _normal_detail_image_height_values(legacy)
        values = _resample_normal_detail_height(
            values,
            source_width,
            source_height,
            resolution,
            resolution,
        )
        image = _sync_normal_detail_normal_image_from_height(
            settings,
            values,
            resolution,
            resolution,
            context=context,
            surface_data=surface_data,
            allow_identity=not defer_if_surface_unavailable,
        )
        image["nose_normal_detail_migrated_from_height"] = True
        image.pack()
        return image

    target = getattr(settings, "target_mesh", None)
    if (
        context is not None
        and target is not None
        and target.type == "MESH"
        and _normal_detail_has_gfn_source(target)
    ):
        image = _gfn_adapt.bake_base_tangent_image(
            context, target, resolution, NORMAL_DETAIL_NORMAL_IMAGE_NAME
        )
        _normal_detail_reference_amplitude(image, settings, assume_current=False)
        image[NORMAL_DETAIL_SURFACE_TRANSFORM_KEY] = "GFN_SOURCE_TANGENT"
        material = target.active_material
        if material is not None and bool(material.get(_gfn_adapt.MATERIAL_MARKER, False)):
            _gfn_adapt.bind_normal_image(
                material, image, target.data.uv_layers.active.name
            )
        return _configure_normal_detail_normal_image(image)

    image = _new_normal_detail_normal_image(resolution, resolution)
    _normal_detail_reference_amplitude(image, settings, assume_current=False)
    image[NORMAL_DETAIL_SURFACE_TRANSFORM_KEY] = "NEUTRAL"
    _set_normal_detail_image_rgba_values(
        image,
        _gpu_paint.neutral_normal_rgba(resolution * resolution),
    )
    return _configure_normal_detail_normal_image(image)


def ensure_normal_detail_height_image(settings):
    image = bpy.data.images.get(NORMAL_DETAIL_IMAGE_NAME)
    if image is not None:
        return image
    resolution = int(settings.resolution)
    image = bpy.data.images.new(
        NORMAL_DETAIL_IMAGE_NAME,
        width=resolution,
        height=resolution,
        alpha=True,
        float_buffer=True,
    )
    try:
        image.colorspace_settings.name = "Non-Color"
    except (TypeError, ValueError):
        pass
    neutral = [_detail.NEUTRAL_HEIGHT, _detail.NEUTRAL_HEIGHT, _detail.NEUTRAL_HEIGHT, 1.0]
    if _np is not None:
        pixels = _np.tile(_np.asarray(neutral, dtype=_np.float32), resolution * resolution)
        image.pixels.foreach_set(pixels)
    else:
        image.pixels.foreach_set(neutral * (resolution * resolution))
    image.use_fake_user = True
    image.pack()
    return image


def _prepare_normal_detail_freeze_image(image):
    try:
        image.alpha_mode = "CHANNEL_PACKED"
    except (TypeError, ValueError):
        pass
    try:
        if image.colorspace_settings.name != "Non-Color":
            image.colorspace_settings.name = "Non-Color"
    except (TypeError, ValueError):
        pass
    image.use_fake_user = True
    return image


def _configure_normal_detail_freeze_image(image):
    image.update()
    image.pack()
    return image


def ensure_normal_detail_freeze_image(settings):
    source_image = bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    if source_image is None:
        source_image = ensure_normal_detail_height_image(settings)
    width = int(source_image.size[0])
    height = int(source_image.size[1])
    image = bpy.data.images.get(NORMAL_DETAIL_FREEZE_IMAGE_NAME)
    if image is not None and tuple(image.size) == (width, height):
        if (
            image.colorspace_settings.name != "Non-Color"
            or image.alpha_mode != "CHANNEL_PACKED"
        ):
            rgba = _normal_detail_image_rgba_values(image)
            _prepare_normal_detail_freeze_image(image)
            image.pixels.foreach_set(rgba)
        else:
            _prepare_normal_detail_freeze_image(image)
        return _configure_normal_detail_freeze_image(image)
    if image is not None:
        bpy.data.images.remove(image)
    image = bpy.data.images.new(
        NORMAL_DETAIL_FREEZE_IMAGE_NAME,
        width=width,
        height=height,
        alpha=True,
        float_buffer=True,
    )
    _prepare_normal_detail_freeze_image(image)
    neutral = [0.0, 0.0, 0.0, 1.0]
    if _np is not None:
        pixels = _np.tile(_np.asarray(neutral, dtype=_np.float32), width * height)
        image.pixels.foreach_set(pixels)
    else:
        image.pixels.foreach_set(neutral * (width * height))
    return _configure_normal_detail_freeze_image(image)


def _resample_normal_detail_height(
    values,
    source_width,
    source_height,
    target_width,
    target_height,
):
    source_width = int(source_width)
    source_height = int(source_height)
    target_width = int(target_width)
    target_height = int(target_height)
    if _np is None:
        return _detail.resample_height_layer(
            values,
            source_width,
            source_height,
            target_width,
            target_height,
        )
    source = _np.asarray(values, dtype=_np.float32).reshape(
        source_height,
        source_width,
    )
    if source_width == target_width and source_height == target_height:
        return source.reshape(-1)
    x = ((_np.arange(target_width, dtype=_np.float32) + 0.5) * source_width / target_width) - 0.5
    y = ((_np.arange(target_height, dtype=_np.float32) + 0.5) * source_height / target_height) - 0.5
    x0 = _np.clip(_np.floor(x).astype(_np.int32), 0, source_width - 1)
    y0 = _np.clip(_np.floor(y).astype(_np.int32), 0, source_height - 1)
    x1 = _np.minimum(x0 + 1, source_width - 1)
    y1 = _np.minimum(y0 + 1, source_height - 1)
    tx = _np.clip(x - x0, 0.0, 1.0)[None, :]
    ty = _np.clip(y - y0, 0.0, 1.0)[:, None]
    top = source[y0[:, None], x0[None, :]] * (1.0 - tx) + source[y0[:, None], x1[None, :]] * tx
    bottom = source[y1[:, None], x0[None, :]] * (1.0 - tx) + source[y1[:, None], x1[None, :]] * tx
    return (top * (1.0 - ty) + bottom * ty).astype(_np.float32, copy=False).reshape(-1)


def normal_detail_image_values(settings, width, height):
    image = bpy.data.images.get(NORMAL_DETAIL_IMAGE_NAME)
    if image is None:
        return None
    source_width = int(image.size[0])
    source_height = int(image.size[1])
    if min(source_width, source_height) <= 0:
        return None
    values = _normal_detail_cached_height_values(image)
    return _resample_normal_detail_height(
        values,
        source_width,
        source_height,
        int(width),
        int(height),
    )

def _normal_detail_tangent_field(
    settings,
    obj,
    surface_data,
    width,
    height,
):
    direct_image = bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    if direct_image is not None:
        decoded_normals, alpha = _normal_detail_sampled_normal_values(
            direct_image,
            int(width),
            int(height),
        )
        scaled_normals = _normal_detail_scale_normals(
            decoded_normals,
            _normal_detail_depth_factor(settings, direct_image),
        )
        detail_tangent = [
            tuple(float(component) for component in normal)
            for normal in scaled_normals
        ]
        max_dimension = max(
            (float(value) for value in obj.dimensions),
            default=1.0,
        )
        amplitude = _detail.detail_height_amplitude(
            max_dimension,
            settings.normal_detail_depth,
        )
        height_field = [
            (float(value) - 0.5) * 2.0 * amplitude
            for value in alpha
        ]
        tangent_frames = surface_data[1]
        covered = [frame_set is not None for frame_set in tangent_frames]
        return detail_tangent, height_field, covered

    values = normal_detail_image_values(settings, width, height)
    if values is None:
        return None, None, None
    signed = _detail.decode_signed_height(values)
    max_dimension = max((float(value) for value in obj.dimensions), default=1.0)
    amplitude = _detail.detail_height_amplitude(
        max_dimension,
        settings.normal_detail_depth,
    )
    height_field = [float(value) * amplitude for value in signed]
    tangent_frames = surface_data[1]
    uv_jacobians = surface_data[2]
    covered = [frame_set is not None for frame_set in tangent_frames]
    object_frames = [
        frame_set[0] if frame_set is not None else None
        for frame_set in tangent_frames
    ]
    detail_tangent = _profile.height_field_to_tangent_normals(
        height_field,
        covered,
        int(width),
        int(height),
        uv_jacobians=uv_jacobians,
        tangent_frames=object_frames,
    )
    return detail_tangent, height_field, covered

def _compose_normal_detail(base_tangent, detail_tangent, covered):
    return [
        _profile.reoriented_normal_blend(base, detail)
        if covered[index]
        else tuple(base)
        for index, (base, detail) in enumerate(zip(base_tangent, detail_tangent))
    ]


def apply_normal_detail_to_tangent_normals(
    settings,
    obj,
    base_tangent,
    surface_data,
    width,
    height,
):
    detail_tangent, height_field, covered = _normal_detail_tangent_field(
        settings,
        obj,
        surface_data,
        width,
        height,
    )
    if detail_tangent is None:
        return list(base_tangent), None
    return _compose_normal_detail(base_tangent, detail_tangent, covered), height_field


def apply_normal_detail_to_convex_data(
    settings,
    obj,
    convex_data,
    surface_data,
    width,
    height,
    anatomy_cache=None,
    encode_pixels=True,
):
    detail_tangent, detail_height, covered = _normal_detail_tangent_field(
        settings,
        obj,
        surface_data,
        width,
        height,
    )
    if detail_tangent is None:
        return convex_data

    curve_tangent = list(convex_data["tangent_normals"])
    tangent_normals = _compose_normal_detail(
        curve_tangent,
        detail_tangent,
        covered,
    )
    source_base_tangent = (
        list(anatomy_cache["corrected_tangent_normals"])
        if anatomy_cache is not None
        else list(convex_data.get("source_tangent_normals", curve_tangent))
    )
    detail_source_tangent = _compose_normal_detail(
        source_base_tangent,
        detail_tangent,
        covered,
    )

    object_normals = tangent_vectors_to_object(tangent_normals, surface_data[1])
    detail_source_object = tangent_vectors_to_object(
        detail_source_tangent,
        surface_data[1],
    )
    output = dict(convex_data)
    output["curve_tangent_normals"] = curve_tangent
    output["tangent_normals"] = tangent_normals
    output["object_normals"] = object_normals
    output["detail_source_tangent_normals"] = detail_source_tangent
    output["detail_source_object_normals"] = detail_source_object
    output["pixels"] = encode_normal_vectors(object_normals) if encode_pixels else None
    output["normal_detail_height"] = detail_height

    if _np is not None:
        output["normal_delta_values"] = _np.linalg.norm(
            _np.asarray(object_normals, dtype=_np.float32)
            - _np.asarray(detail_source_object, dtype=_np.float32),
            axis=1,
        ).tolist()
    else:
        output["normal_delta_values"] = [
            math.sqrt(
                sum(
                    (float(detail[axis]) - float(base[axis])) ** 2
                    for axis in range(3)
                )
            )
            for base, detail in zip(detail_source_object, object_normals)
        ]
    return output

def _sdf_cache_level(context, scene, obj, width, height, source_data, *, surface_data=None):
    settings = scene.nose_toon_normal_settings
    if surface_data is None:
        surface_data = bake_mesh_surface_data(context, obj, width, height)
    anatomy_cache = build_anatomy_surface_cache(
        context,
        settings,
        obj,
        source_data,
        width,
        height,
        surface_data,
    )
    curve_convex_data = build_convex_profile_normal_data(
        context,
        settings,
        obj,
        source_data,
        width,
        height,
        surface_data=surface_data,
        anatomy_cache=anatomy_cache,
    )
    convex_data = apply_normal_detail_to_convex_data(
        settings,
        obj,
        curve_convex_data,
        surface_data,
        width,
        height,
        anatomy_cache=anatomy_cache,
    )
    patched_data = convex_data["pixels"]
    corrected_source = anatomy_cache["corrected_source_pixels"]
    return {
        "object_name": obj.name,
        "width": int(width),
        "height": int(height),
        "source_pixels": source_data,
        "corrected_source_pixels": corrected_source,
        "patched_pixels": patched_data,
        "curve_convex_data": curve_convex_data,
        "convex_data": convex_data,
        "prepared": prepare_sdf_mask_data(
            settings, corrected_source, patched_data, width, height, convex_data=convex_data
        ),
        "surface_data": surface_data,
        "anatomy_cache": anatomy_cache,
        "profile_signature": sdf_profile_signature(scene, settings),
        "detail_signature": normal_detail_signature(scene),
        "anatomy_layout_signature": anatomy_layout_signature(settings, obj),
    }


def sdf_cache_for_source(context, scene, obj, width, height, source_pixels):
    source_data = list(source_pixels)
    cache = _sdf_cache_level(context, scene, obj, width, height, source_data)
    interactive_width = min(128, int(width))
    interactive_height = min(128, int(height))
    if interactive_width < int(width) or interactive_height < int(height):
        interactive_source = _sdf.resample_rgba_pixels(
            source_data,
            int(width),
            int(height),
            interactive_width,
            interactive_height,
        )
        cache["interactive_cache"] = _sdf_cache_level(
            context, scene, obj, interactive_width, interactive_height, interactive_source
        )
    return cache


def _resample_sdf_surface(surface_data, source_width, source_height, width, height):
    """Resize resident UV surface data without evaluating the mesh again."""
    old_base, old_frames, old_jacobians, _covered = surface_data
    sw, sh = int(source_width), int(source_height)
    if _np is None:
        raise RuntimeError('快速阴影分辨率切换需要 NumPy。')
    ix = _np.minimum(sw - 1, _np.maximum(0, ((_np.arange(width) + .5) * sw / width).astype(_np.int32)))
    iy = _np.minimum(sh - 1, _np.maximum(0, ((_np.arange(height) + .5) * sh / height).astype(_np.int32)))
    base = [old_base[int(y) * sw + int(x)] for y in iy for x in ix]
    frames = [old_frames[int(y) * sw + int(x)] for y in iy for x in ix]
    jacobians = [old_jacobians[int(y) * sw + int(x)] for y in iy for x in ix]
    return base, frames, jacobians, sum(1 for frame in frames if frame is not None)


def _resampled_sdf_cache(context, scene, obj, source_cache, width, height):
    """Derive a native SDF level from a resident level in milliseconds-scale CPU work.

    The source normal and UV frames are already baked in ``source_cache``.  A
    resolution selector must not invoke ``gfn_toon_source_bake_image`` again;
    this path preserves the same toon/profile logic while changing only the
    sampling grid.
    """
    width, height = int(width), int(height)
    sw, sh = int(source_cache['width']), int(source_cache['height'])
    if (sw, sh) == (width, height):
        return source_cache
    settings = scene.nose_toon_normal_settings
    source_data = _sdf.resample_rgba_pixels(source_cache['source_pixels'], sw, sh, width, height)
    surface_data = _resample_sdf_surface(source_cache['surface_data'], sw, sh, width, height)
    anatomy_cache = build_anatomy_surface_cache(context, settings, obj, source_data, width, height, surface_data)
    curve_convex_data = build_convex_profile_normal_data(
        context, settings, obj, source_data, width, height,
        surface_data=surface_data, anatomy_cache=anatomy_cache)
    convex_data = apply_normal_detail_to_convex_data(
        settings, obj, curve_convex_data, surface_data, width, height,
        anatomy_cache=anatomy_cache)
    patched_data = convex_data['pixels']
    corrected_source = anatomy_cache['corrected_source_pixels']
    _legacy_source_tangent[(obj.as_pointer(), width, height)] = anatomy_cache['corrected_tangent_normals']
    return {
        'object_name': obj.name, 'width': width, 'height': height,
        '_fast_resampled': True,
        'source_pixels': source_data, 'corrected_source_pixels': corrected_source,
        'patched_pixels': patched_data, 'curve_convex_data': curve_convex_data,
        'convex_data': convex_data,
        'prepared': prepare_sdf_mask_data(settings, corrected_source, patched_data, width, height, convex_data=convex_data),
        'surface_data': surface_data, 'anatomy_cache': anatomy_cache,
        'profile_signature': sdf_profile_signature(scene, settings),
        'detail_signature': normal_detail_signature(scene),
        'anatomy_layout_signature': anatomy_layout_signature(settings, obj),
    }


def _resize_cached_values(values, sw, sh, width, height, *, dtype=None):
    """Nearest-resample cached scalar/vector arrays without Python per-pixel loops."""
    if values is None:
        return None
    arr = _np.asarray(values, dtype=dtype)
    if arr.shape[0] != int(sw) * int(sh):
        return None
    arr = arr.reshape(int(sh), int(sw), *arr.shape[1:])
    ix = _np.minimum(int(sw)-1, _np.maximum(0, ((_np.arange(int(width))+.5)*int(sw)/int(width)).astype(_np.int32)))
    iy = _np.minimum(int(sh)-1, _np.maximum(0, ((_np.arange(int(height))+.5)*int(sh)/int(height)).astype(_np.int32)))
    return arr[iy[:, None], ix[None, :]].reshape(int(width)*int(height), *arr.shape[2:]).copy()


def _resize_cached_values_bilinear(values, sw, sh, width, height, *, dtype=_np.float32):
    """Bilinearly resize resident float fields for high-resolution preview.

    The previous display-only path used nearest samples for tangent frames and
    scalar profile data.  That preserved topology, but it also made a 1024px
    shadow look like a blown-up 512px checkerboard.  This helper is restricted
    to continuous float fields; boolean coverage and region masks still use
    nearest sampling so UV islands never bleed into one another.
    """
    if values is None or _np is None:
        return None
    arr = _np.asarray(values, dtype=dtype)
    if arr.shape[0] != int(sw) * int(sh):
        return None
    arr = arr.reshape(int(sh), int(sw), *arr.shape[1:])
    yy = ((_np.arange(int(height), dtype=_np.float32) + .5) * int(sh) / int(height)) - .5
    xx = ((_np.arange(int(width), dtype=_np.float32) + .5) * int(sw) / int(width)) - .5
    y0 = _np.floor(yy).astype(_np.int32).clip(0, int(sh) - 1); y1 = (y0 + 1).clip(0, int(sh) - 1)
    x0 = _np.floor(xx).astype(_np.int32).clip(0, int(sw) - 1); x1 = (x0 + 1).clip(0, int(sw) - 1)
    wy = (yy - y0).reshape(-1, 1, *([1] * (arr.ndim - 2)))
    wx = (xx - x0).reshape(1, -1, *([1] * (arr.ndim - 2)))
    a = arr[y0[:, None], x0[None, :]]; b = arr[y0[:, None], x1[None, :]]
    c = arr[y1[:, None], x0[None, :]]; d = arr[y1[:, None], x1[None, :]]
    return ((a * (1. - wx) * (1. - wy)) + (b * wx * (1. - wy))
            + (c * (1. - wx) * wy) + (d * wx * wy)).reshape(
                int(width) * int(height), *arr.shape[2:]).copy()


def _resampled_sdf_cache_display_only(context, scene, obj, source_cache, width, height):
    """Instantly resize an already prepared native field for display switching.

    All expensive topology/profile work has already happened in the resident
    cache. The GPU session consumes these resampled arrays and computes the
    selected-size continuous light field immediately; an explicit source
    refresh can still rebuild exact geometry later.
    """
    if _np is None:
        return None
    sw, sh = int(source_cache['width']), int(source_cache['height']); width=int(width); height=int(height)
    if (sw, sh) == (width, height): return source_cache
    source_data = _sdf.resample_rgba_pixels(source_cache['source_pixels'], sw, sh, width, height)
    old_surface = source_cache['surface_data']; base = _resize_cached_values(old_surface[0],sw,sh,width,height,dtype=_np.float32)
    iy = _np.minimum(sh-1, _np.maximum(0, ((_np.arange(height)+.5)*sh/height).astype(_np.int32)))
    ix = _np.minimum(sw-1, _np.maximum(0, ((_np.arange(width)+.5)*sw/width).astype(_np.int32)))
    frames=[old_surface[1][int(y)*sw+int(x)] for y in iy for x in ix]
    jacobians=[old_surface[2][int(y)*sw+int(x)] for y in iy for x in ix]
    surface=( [tuple(float(v) for v in row) for row in base], frames, jacobians, sum(f is not None for f in frames) )
    def resize_dict(src, keys):
        smooth_keys = {'tangent_normals','source_tangent_normals','object_normals',
                       'curve_tangent_normals','normal_delta_values','height_field',
                       'normal_detail_height','primary_ridge_influence','mirrored_ridge_influence'}
        return {key: ((_resize_cached_values_bilinear(src.get(key),sw,sh,width,height)
                       if key in smooth_keys else _resize_cached_values(src.get(key),sw,sh,width,height,dtype=_np.float32))
                      if src.get(key) is not None and not isinstance(src.get(key), (str,bytes)) else src.get(key))
                for key in keys}
    curve=resize_dict(source_cache['curve_convex_data'], ('tangent_normals','source_tangent_normals','object_normals','curve_tangent_normals','pixels','normal_delta_values','height_field','normal_detail_height','primary_region_mask','mirrored_region_mask','primary_ridge_influence','mirrored_ridge_influence'))
    anatomy=dict(source_cache['anatomy_cache'])
    for container, original in ((curve, source_cache['curve_convex_data']),
                                (anatomy, source_cache['anatomy_cache'])):
        container['face_side_coordinates'] = _resize_cached_values(
            original.get('face_side_coordinates'), sw, sh, width, height, dtype=_np.float32)
    for key in ('source_tangent_normals','corrected_tangent_normals'):
        value=_resize_cached_values_bilinear(anatomy.get(key),sw,sh,width,height)
        if value is not None: anatomy[key]=[tuple(float(v) for v in row) for row in value]
    anatomy['corrected_source_pixels']=source_data
    prepared=dict(source_cache['prepared'])
    prepared['face_side_coordinates'] = _resize_cached_values(
        prepared.get('face_side_coordinates'), sw, sh, width, height, dtype=_np.float32)
    for key in ('covered','primary_region_mask','mirrored_region_mask','primary_ridge_influence','mirrored_ridge_influence'):
        value=(_resize_cached_values(prepared.get(key),sw,sh,width,height,dtype=_np.float32)
               if key.endswith('mask') or key=='covered'
               else _resize_cached_values_bilinear(prepared.get(key),sw,sh,width,height))
        if value is not None:
            if key.endswith('mask') or key=='covered':
                prepared[key]=value.astype(bool)
            else:
                prepared[key]=value
    old_result=source_cache.get('last_result')
    result=old_result
    if old_result is not None:
        kwargs={}
        for key in ('display_field','candidate_field','hard_union_field','display_mask','candidate_mask','cleaned_patch_mask','main_mask','facing_boundary_mask','connection_path_mask','anatomy_field_mask','raw_patch_mask','main_growth_mask','patch_growth_mask','corridor_mask','ridge_height_values','normal_delta_values','detail_height_values','composed_normal_values'):
            value=_resize_cached_values(getattr(old_result,key,None),sw,sh,width,height,dtype=_np.float32)
            if value is not None: kwargs[key]=value.astype(bool).tolist() if key.endswith('mask') else [tuple(float(v) for v in row) for row in value] if value.ndim==2 else value.tolist()
        result=_sdf.SDFUnionResult(**{field.name: kwargs.get(field.name,getattr(old_result,field.name)) for field in __import__('dataclasses').fields(old_result)})
    patched_data=_sdf.resample_rgba_pixels(source_cache['patched_pixels'],sw,sh,width,height)
    cache=dict(source_cache, width=width, height=height, source_pixels=source_data, corrected_source_pixels=source_data,
               patched_pixels=patched_data, surface_data=surface, curve_convex_data=curve,
               convex_data=curve, anatomy_cache=anatomy, prepared=prepared, last_result=result,
               _fast_resampled=True)
    _legacy_source_tangent[(obj.as_pointer(),width,height)] = anatomy.get('corrected_tangent_normals',curve.get('tangent_normals'))
    return cache


def _resample_native_sdf_cache(context, scene, obj, source_cache, width, height):
    """Derive a display cache from the resident GFN grid without rebaking.

    The source bake is the expensive part of a resolution change. During an
    active paint session the existing UV raster and tangent frames are a valid
    sampling basis, so resampling them and rebuilding only the light/profile
    arrays keeps the new selected-size field accurate enough for interactive
    preview while avoiding a Cycles/evaluated-mesh bake on every dropdown
    change. A later explicit source refresh can still replace this cache.
    """
    source_width = int(source_cache['width']); source_height = int(source_cache['height'])
    width = int(width); height = int(height)
    if (source_width, source_height) == (width, height):
        return source_cache
    if _np is None:
        return None
    source_pixels = _sdf.resample_rgba_pixels(
        source_cache['source_pixels'], source_width, source_height, width, height)
    old_surface = source_cache.get('surface_data')
    if old_surface is None or len(old_surface) < 3:
        return None
    old_base = _np.asarray(old_surface[0], dtype=_np.float32).reshape(source_height, source_width, 3)
    yy = (_np.arange(height, dtype=_np.float32) + .5) * source_height / height - .5
    xx = (_np.arange(width, dtype=_np.float32) + .5) * source_width / width - .5
    y0 = _np.floor(yy).astype(_np.int32).clip(0, source_height - 1); y1 = (y0 + 1).clip(0, source_height - 1)
    x0 = _np.floor(xx).astype(_np.int32).clip(0, source_width - 1); x1 = (x0 + 1).clip(0, source_width - 1)
    wy = (yy - y0).reshape(-1, 1, 1); wx = (xx - x0).reshape(1, -1, 1)
    a = old_base[y0[:, None], x0[None, :]]; b = old_base[y0[:, None], x1[None, :]]
    c = old_base[y1[:, None], x0[None, :]]; d = old_base[y1[:, None], x1[None, :]]
    base = a * (1. - wx) * (1. - wy) + b * wx * (1. - wy) + c * (1. - wx) * wy + d * wx * wy
    base /= _np.maximum(_np.linalg.norm(base, axis=2, keepdims=True), 1.e-8)
    base = [tuple(float(v) for v in item) for item in base.reshape(-1, 3)]
    old_frames, old_jacobians = old_surface[1], old_surface[2]
    ix = _np.minimum(source_width - 1, _np.maximum(0, ((_np.arange(width) + .5) * source_width / width).astype(_np.int32)))
    iy = _np.minimum(source_height - 1, _np.maximum(0, ((_np.arange(height) + .5) * source_height / height).astype(_np.int32)))
    frames = [old_frames[int(y) * source_width + int(x)] for y in iy for x in ix]
    jacobians = [old_jacobians[int(y) * source_width + int(x)] for y in iy for x in ix]
    surface_data = (base, frames, jacobians, sum(1 for frame in frames if frame is not None))
    cache = _sdf_cache_level(context, scene, obj, width, height, source_pixels, surface_data=surface_data)
    # Resolution changes during a live paint session derive this level from
    # the resident UV raster.  Register its tangent source just like the full
    # bake path; otherwise the first live normal composite after switching can
    # report a generic GPU-composite failure and roll the selector back.
    anatomy = cache.get('anatomy_cache') or {}
    tangent = anatomy.get('corrected_tangent_normals')
    if tangent is not None:
        _legacy_source_tangent[(obj.as_pointer(), width, height)] = tangent
    return cache


def set_sdf_profile_edit_overlay(scene, enabled):
    enabled = bool(enabled)
    if bool(scene.get("nose_normal_sdf_profile_edit_overlay", False)) == enabled:
        return
    scene["nose_normal_sdf_profile_edit_overlay"] = enabled
    if scene.get("nose_normal_sdf_preview_active", False):
        schedule_sdf_preview_refresh(scene, rebuild_patch=False)


def profile_edit_overlay_active(scene):
    if not scene.get("nose_normal_sdf_profile_edit_overlay", False):
        return False
    profile = cheek_profile_object(scene)
    active = getattr(getattr(bpy.context, "view_layer", None), "objects", None)
    active_object = getattr(active, "active", None)
    return profile is not None and active_object == profile and profile.mode == "EDIT"


def _rebuild_sdf_cache_level_anatomy(context, settings, obj, cache_level):
    width = int(cache_level["width"])
    height = int(cache_level["height"])
    anatomy_cache = build_anatomy_surface_cache(
        context,
        settings,
        obj,
        cache_level["source_pixels"],
        width,
        height,
        cache_level["surface_data"],
    )
    cache_level["anatomy_cache"] = anatomy_cache
    cache_level["corrected_source_pixels"] = anatomy_cache["corrected_source_pixels"]
    cache_level["anatomy_layout_signature"] = anatomy_layout_signature(settings, obj)
    cache_level["profile_signature"] = None


def _refresh_sdf_cache_level_profile(
    context, scene, settings, obj, cache_level, signature, encode_pixels=True
):
    width = int(cache_level["width"])
    height = int(cache_level["height"])
    curve_convex_data = build_convex_profile_normal_data(
        context,
        settings,
        obj,
        cache_level["source_pixels"],
        width,
        height,
        surface_data=cache_level["surface_data"],
        anatomy_cache=cache_level["anatomy_cache"],
        encode_pixels=encode_pixels,
    )
    cache_level["curve_convex_data"] = curve_convex_data
    convex_data = apply_normal_detail_to_convex_data(
        settings,
        obj,
        curve_convex_data,
        cache_level["surface_data"],
        width,
        height,
        anatomy_cache=cache_level["anatomy_cache"],
        encode_pixels=encode_pixels,
    )
    if encode_pixels:
        cache_level["patched_pixels"] = convex_data["pixels"]
    else:
        convex_data["pixels"] = cache_level["patched_pixels"]
    cache_level["convex_data"] = convex_data
    cache_level["prepared"] = refresh_prepared_sdf_mask_data(
        cache_level.get("prepared"),
        convex_data,
        width,
        height,
    )
    if cache_level["prepared"] is None:
        cache_level["prepared"] = prepare_sdf_mask_data(
            settings,
            cache_level["corrected_source_pixels"],
            cache_level["patched_pixels"],
            width,
            height,
            convex_data=convex_data,
        )
    cache_level["profile_signature"] = signature
    cache_level["detail_signature"] = normal_detail_signature(scene)


def _refresh_sdf_cache_level_detail(
    scene,
    settings,
    obj,
    cache_level,
    detail_signature,
    encode_pixels=True,
):
    curve_convex_data = cache_level.get("curve_convex_data")
    if curve_convex_data is None:
        cache_level["profile_signature"] = None
        return False
    width = int(cache_level["width"])
    height = int(cache_level["height"])
    convex_data = apply_normal_detail_to_convex_data(
        settings,
        obj,
        curve_convex_data,
        cache_level["surface_data"],
        width,
        height,
        anatomy_cache=cache_level["anatomy_cache"],
        encode_pixels=encode_pixels,
    )
    if encode_pixels:
        cache_level["patched_pixels"] = convex_data["pixels"]
    else:
        convex_data["pixels"] = cache_level["patched_pixels"]
    cache_level["convex_data"] = convex_data
    cache_level["prepared"] = refresh_prepared_sdf_mask_data(
        cache_level.get("prepared"),
        convex_data,
        width,
        height,
    )
    cache_level["detail_signature"] = detail_signature
    return True


def refresh_sdf_preview_for_scene(scene, rebuild_patch=False, interactive=False):
    cache = _sdf_preview_cache.get(scene.name)
    settings = getattr(scene, "nose_toon_normal_settings", None)
    if cache is None or settings is None:
        return False
    obj_name = cache.get("object_name", "")
    if obj_name not in bpy.data.objects:
        return False
    obj = bpy.data.objects[obj_name]
    cache_levels = [cache]
    if cache.get("interactive_cache") is not None:
        cache_levels.append(cache["interactive_cache"])
    layout_signature = anatomy_layout_signature(settings, obj)
    if scene.get("nose_normal_sdf_anatomy_dirty", False) or any(
        level.get("anatomy_layout_signature") != layout_signature for level in cache_levels
    ):
        for level in cache_levels:
            _rebuild_sdf_cache_level_anatomy(bpy.context, settings, obj, level)
        scene["nose_normal_sdf_anatomy_dirty"] = False

    active_cache = cache.get("interactive_cache") if interactive else cache
    if active_cache is None:
        active_cache = cache
    width = int(active_cache["width"])
    height = int(active_cache["height"])
    signature = sdf_profile_signature(scene, settings)
    detail_signature = normal_detail_signature(scene)
    if (rebuild_patch or active_cache.get("profile_signature") != signature) and not active_cache.get("_fast_resampled", False):
        _refresh_sdf_cache_level_profile(
            bpy.context,
            scene,
            settings,
            obj,
            active_cache,
            signature,
            encode_pixels=normal_detail_should_encode_feedback_pixels(settings, interactive=interactive, detail_paint_active=bool(scene.get("nose_normal_detail_paint_active", False))),
        )
    elif active_cache.get("detail_signature") != detail_signature:
        refreshed = _refresh_sdf_cache_level_detail(
            scene,
            settings,
            obj,
            active_cache,
            detail_signature,
            encode_pixels=normal_detail_should_encode_feedback_pixels(settings, interactive=interactive, detail_paint_active=bool(scene.get("nose_normal_detail_paint_active", False))),
        )
        if not refreshed:
            _refresh_sdf_cache_level_profile(
                bpy.context,
                scene,
                settings,
                obj,
                active_cache,
                signature,
                encode_pixels=normal_detail_should_encode_feedback_pixels(settings, interactive=interactive, detail_paint_active=bool(scene.get("nose_normal_detail_paint_active", False))),
            )

    light = shadow_preview_light(settings, obj)
    detail_paint_active = bool(scene.get("nose_normal_detail_paint_active", False))
    workbench_refresh = (
        normal_detail_workbench_refresh_plan(settings, interactive=interactive)
        if detail_paint_active
        else None
    )
    sdf_debug_view = str(getattr(settings, "sdf_debug_view", "FINAL"))
    include_detail_buffers = (
        detail_paint_active
        or sdf_debug_view in {"RIDGE_HEIGHT", "NORMAL_DELTA", "DETAIL_HEIGHT", "COMPOSED_NORMAL"}
    )
    structural_reference = None
    structure_cache = cache.get("interactive_cache")
    if not interactive and width > 256 and structure_cache is not None:
        structure_signature = sdf_profile_signature(scene, settings)
        structure_detail_signature = normal_detail_signature(scene)
        if rebuild_patch or structure_cache.get("profile_signature") != structure_signature:
            _refresh_sdf_cache_level_profile(
                bpy.context,
                scene,
                settings,
                obj,
                structure_cache,
                structure_signature,
                encode_pixels=False,
            )
        elif structure_cache.get("detail_signature") != structure_detail_signature:
            refreshed = _refresh_sdf_cache_level_detail(
                scene,
                settings,
                obj,
                structure_cache,
                structure_detail_signature,
                encode_pixels=False,
            )
            if not refreshed:
                _refresh_sdf_cache_level_profile(
                    bpy.context,
                    scene,
                    settings,
                    obj,
                    structure_cache,
                    structure_signature,
                    encode_pixels=False,
                )
        structural_result = sdf_region_masks_for_light(
            settings,
            structure_cache["source_pixels"],
            structure_cache["patched_pixels"],
            light,
            int(structure_cache["width"]),
            int(structure_cache["height"]),
            prepared=structure_cache.get("prepared"),
            anatomy_cache=structure_cache.get("anatomy_cache"),
            interactive=True,
            include_detail_buffers=False,
        )
        structural_reference = (
            structural_result,
            int(structure_cache["width"]),
            int(structure_cache["height"]),
        )
    cache["last_structural_reference"] = structural_reference
    result = sdf_region_masks_for_light(
        settings,
        active_cache["source_pixels"],
        active_cache["patched_pixels"],
        light,
        width,
        height,
        prepared=active_cache.get("prepared"),
        supersample_scale=1 if interactive else sdf_preview_supersample_scale(width),
        anatomy_cache=active_cache.get("anatomy_cache"),
        structural_reference=structural_reference,
        interactive=interactive,
        include_detail_buffers=include_detail_buffers,
    )
    profile_edit_overlay = profile_edit_overlay_active(scene)
    preview_mode = "FINAL" if detail_paint_active else getattr(settings, "sdf_debug_view", "FINAL")
    preview_buffer = (
        sdf_preview_float_buffer(result, float(settings.sdf_edge_softness))
        if preview_mode == "FINAL" and not profile_edit_overlay
        else None
    )
    if preview_buffer is not None:
        image = create_or_update_preview_image_from_float_buffer(
            width,
            height,
            preview_buffer,
            image_name="Nose_Normal_UE_Toon_SDF_Preview",
        )
    else:
        pixels = sdf_preview_pixels(
            result,
            float(settings.sdf_edge_softness),
            width,
            height,
            preview_mode,
            profile_edit_overlay=profile_edit_overlay,
        )
        image = create_or_update_preview_image(
            width,
            height,
            pixels,
            image_name="Nose_Normal_UE_Toon_SDF_Preview",
        )
    update_sdf_preview_material_image(image)
    eye_warning = ""
    if workbench_refresh is None or workbench_refresh.update_eyes:
        try:
            update_eye_sync_preview(
                bpy.context,
                settings,
                obj,
                active_cache,
                result,
                width,
                height,
            )
        except (RuntimeError, ValueError) as exc:
            eye_warning = f"Eyes 同步跳过：{exc}"
            scene["nose_normal_eye_sync_status"] = eye_warning
    if detail_paint_active:
        update_normal_detail_workbench_images(
            result,
            settings,
            width,
            height,
            interactive=interactive,
            base_tangent_normals=active_cache.get("convex_data", {}).get(
                "curve_tangent_normals"
            ),
        )
    active_cache["last_result"] = result
    cache["last_result"] = result
    cache["last_light"] = tuple(float(value) for value in light)
    scene["nose_normal_sdf_preview_valid"] = bool(result.valid)
    scene["nose_normal_sdf_preview_warning"] = "; ".join(value for value in (result.warning, eye_warning) if value)
    scene["nose_normal_sdf_convex_added_pixels"] = sum(
        bool(convex) and not bool(main)
        for main, convex in zip(result.main_mask or (), result.cleaned_patch_mask or ())
    )
    scene["nose_normal_sdf_main_growth_pixels"] = int(result.main_growth_pixel_count)
    scene["nose_normal_sdf_patch_growth_pixels"] = int(result.patch_growth_pixel_count)
    scene["nose_normal_sdf_corridor_pixels"] = int(result.corridor_pixel_count)
    scene["nose_normal_sdf_corridor_channels"] = int(result.corridor_channel_count)
    scene["nose_normal_detail_toon_revision"] = int(
        scene.get("nose_normal_detail_revision", 0)
    )
    return True


def run_scheduled_sdf_preview_refresh():
    global _sdf_preview_refresh_pending
    _sdf_preview_refresh_pending = False
    for scene in bpy.data.scenes:
        if not scene.get("nose_normal_sdf_preview_dirty", False):
            continue
        rebuild_patch = bool(scene.get("nose_normal_sdf_preview_rebuild_patch", False))
        interactive = bool(scene.get("nose_normal_sdf_preview_interactive", False))
        scene["nose_normal_sdf_preview_dirty"] = False
        scene["nose_normal_sdf_preview_rebuild_patch"] = False
        scene["nose_normal_sdf_preview_interactive"] = False
        started_at = time.perf_counter()
        try:
            refreshed = refresh_sdf_preview_for_scene(
                scene,
                rebuild_patch=rebuild_patch,
                interactive=interactive,
            )
            if refreshed:
                scene["nose_normal_sdf_profile_error"] = ""
                if bool(scene.get("nose_normal_detail_paint_active", False)):
                    scene["nose_normal_detail_last_brush_refresh_ms"] = (
                        time.perf_counter() - started_at
                    ) * 1000.0
        except (RuntimeError, ValueError) as exc:
            scene["nose_normal_sdf_preview_warning"] = str(exc)
            scene["nose_normal_sdf_profile_error"] = str(exc)
    return None


def run_sdf_preview_settle_refresh():
    global _sdf_preview_settle_timer_pending
    remaining = None
    now = time.monotonic()
    for scene in bpy.data.scenes:
        changed_at = float(scene.get("nose_normal_sdf_preview_light_changed_at", 0.0))
        if changed_at <= 0.0:
            continue
        delay = 0.15 - (now - changed_at)
        if delay > 0.0:
            remaining = delay if remaining is None else min(remaining, delay)
            continue
        scene["nose_normal_sdf_preview_light_changed_at"] = 0.0
        if not scene.get("nose_normal_sdf_preview_active", False):
            continue
        if bool(scene.get("nose_normal_detail_paint_active", False)):
            scene["nose_normal_detail_perf_status"] = "停笔后恢复：当前选择精度"
        try:
            refreshed = refresh_sdf_preview_for_scene(scene, rebuild_patch=False, interactive=False)
            if refreshed:
                scene["nose_normal_sdf_profile_error"] = ""
        except (RuntimeError, ValueError) as exc:
            scene["nose_normal_sdf_preview_warning"] = str(exc)
            scene["nose_normal_sdf_profile_error"] = str(exc)
    if remaining is not None:
        return max(0.01, remaining)
    _sdf_preview_settle_timer_pending = False
    return None


def ensure_sdf_preview_settle_timer():
    global _sdf_preview_settle_timer_pending
    if _sdf_preview_settle_timer_pending:
        return
    _sdf_preview_settle_timer_pending = True
    try:
        _register_owned_timer(run_sdf_preview_settle_refresh, first_interval=0.15)
    except ValueError:
        _sdf_preview_settle_timer_pending = False


def schedule_sdf_preview_refresh(scene, rebuild_patch=False, interactive=False):
    global _sdf_preview_refresh_pending
    if not scene.get("nose_normal_sdf_preview_active", False):
        return
    now = time.monotonic()
    if interactive:
        scene["nose_normal_sdf_preview_light_changed_at"] = now
        ensure_sdf_preview_settle_timer()
        last_refresh = float(_sdf_preview_last_interactive_refresh.get(scene.name, 0.0))
        painting_active = bool(scene.get("nose_normal_detail_paint_active", False))
        interval = (
            NORMAL_DETAIL_INTERACTIVE_PREVIEW_INTERVAL
            if painting_active
            else NORMAL_DETAIL_GENERAL_INTERACTIVE_INTERVAL
        )
        if painting_active:
            scene["nose_normal_detail_perf_status"] = "绘制中：快速 128"
        if now - last_refresh < interval:
            scene["nose_normal_sdf_preview_dirty"] = True
            if rebuild_patch:
                scene["nose_normal_sdf_preview_rebuild_patch"] = True
            scene["nose_normal_sdf_preview_interactive"] = True
            return
        _sdf_preview_last_interactive_refresh[scene.name] = now
    scene["nose_normal_sdf_preview_dirty"] = True
    if rebuild_patch:
        scene["nose_normal_sdf_preview_rebuild_patch"] = True
    if interactive:
        scene["nose_normal_sdf_preview_interactive"] = True
    if _sdf_preview_refresh_pending:
        return
    _sdf_preview_refresh_pending = True
    try:
        _register_owned_timer(run_scheduled_sdf_preview_refresh, first_interval=0.01)
    except ValueError:
        _sdf_preview_refresh_pending = False


def run_scheduled_sdf_preview_resolution_rebuild():
    global _sdf_preview_resolution_rebuild_pending
    _sdf_preview_resolution_rebuild_pending = False
    for scene in bpy.data.scenes:
        if not scene.get("nose_normal_sdf_preview_resolution_dirty", False):
            continue
        op = _single_view._paint_operator(scene)
        if op is not None:
            # A quality change is a display transaction, not a paint session
            # restart. Never swap resources under an unfinished stroke.
            if scene is not bpy.context.scene or _single_view._dragging(scene):
                _sdf_preview_resolution_rebuild_pending = True
                return 0.1
            scene["nose_normal_sdf_preview_resolution_dirty"] = False
            try:
                _single_view.change_preview_resolution(bpy.context, op)
            except Exception as exc:
                scene["nose_normal_sdf_preview_warning"] = str(exc)
            finally:
                scene["nose_normal_sdf_preview_resolution_switching"] = False
            continue
        scene["nose_normal_sdf_preview_resolution_dirty"] = False
        if not scene.get("nose_normal_sdf_preview_active", False):
            continue
        settings = getattr(scene, "nose_toon_normal_settings", None)
        if settings is None:
            continue
        obj, _candidates = gfn_toon_bake_target(bpy.context, settings)
        if obj is None:
            scene["nose_normal_sdf_preview_warning"] = "场景中没有找到可用于 SDF 预览的 Head 网格。"
            continue
        try:
            resolution = effective_shadow_preview_resolution(settings)
            ensure_sdf_source_cache(
                bpy.context,
                settings,
                obj,
                resolution,
                force_rebake=True,
            )
            # Rebuilding the source cache restores the target's original
            # materials first.  Keep the preview session active and rebind
            # its material after the new image/cache has been generated;
            # otherwise a resolution change leaves the target on its source
            # material (which commonly appears as a flat white face).
            scene["nose_normal_sdf_preview_active"] = True
            refresh_sdf_preview_for_scene(scene, rebuild_patch=True, interactive=False)
            detail_paint_active = bool(scene.get("nose_normal_detail_paint_active", False))
            if bool(scene.get(_MULTITARGET_GENERIC_PREVIEW_KEY, False)):
                preview_material = _multitarget_generic_material(
                    bpy.context, settings, obj
                )
            else:
                preview_image = bpy.data.images.get(
                    "Nose_Normal_UE_Toon_SDF_Preview"
                )
                preview_material = None
                if preview_image is not None:
                    preview_material = sdf_preview_material_for_image(
                        preview_image, active_uv_map_name(obj)
                    )
            # During active painting the live workbench material must remain
            # attached to the paint target.  Replacing it with the temporary
            # SDF material here is what caused a white face on the next stroke.
            if preview_material is not None and not detail_paint_active:
                assign_preview_material(bpy.context, obj, preview_material)
            scene["nose_normal_sdf_preview_resolution_switching"] = False
            scene["nose_normal_sdf_profile_error"] = ""
        except (OSError, RuntimeError, ValueError) as exc:
            scene["nose_normal_sdf_preview_warning"] = str(exc)
            scene["nose_normal_sdf_profile_error"] = str(exc)
            scene["nose_normal_sdf_preview_resolution_switching"] = False
    return None


def schedule_sdf_preview_resolution_rebuild(scene):
    global _sdf_preview_resolution_rebuild_pending
    if not scene.get("nose_normal_sdf_preview_active", False):
        return
    scene["nose_normal_sdf_preview_resolution_dirty"] = True
    if _sdf_preview_resolution_rebuild_pending:
        return
    _sdf_preview_resolution_rebuild_pending = True
    try:
        _register_owned_timer(
            run_scheduled_sdf_preview_resolution_rebuild,
            first_interval=0.01,
        )
    except ValueError:
        _sdf_preview_resolution_rebuild_pending = False


def update_sdf_preview_resolution(self, context):
    if context is None or getattr(context, "scene", None) is None:
        return
    op = _single_view._paint_operator(context.scene)
    if op is None and not context.scene.get('nose_normal_sdf_preview_active', False):
        # No live display transaction exists before entering the workspace.
        # Setting a switching flag here without scheduling its timer used to
        # block all later normal/groom/undo preview updates indefinitely.
        context.scene['nose_normal_sdf_preview_resolution_switching'] = False
        context.scene['nose_normal_sdf_preview_resolution_dirty'] = False
        return
    if op is not None and getattr(op, '_preview_resolution_rebuilding', False):
        # Rollback restores the previous RNA enum from inside the rebuild
        # timer. Scheduling that same registered timer leaves pending=True
        # after it returns None, permanently suppressing the next user retry.
        return
    # Keep the previous valid preview visible while the new resolution is
    # being baked. Dropping the cache immediately leaves the paint view with
    # no valid source and can show the face as flat white during the rebuild.
    context.scene["nose_normal_sdf_preview_resolution_switching"] = True
    schedule_sdf_preview_resolution_rebuild(context.scene)


def update_sdf_preview_parameter(self, context):
    if context is not None and getattr(context, "scene", None) is not None:
        schedule_sdf_preview_refresh(context.scene, rebuild_patch=False, interactive=True)


def _normal_detail_effective_brush_radius(settings, scene=None):
    scene = scene or getattr(bpy.context, "scene", None)
    fallback = max(1.0, float(settings.normal_detail_brush_radius))
    if scene is None:
        return fallback
    paint = scene.tool_settings.image_paint
    brush = paint.brush
    if brush is None:
        return fallback
    unified = paint.unified_paint_settings
    use_unified = bool(
        getattr(unified, "use_unified_size", getattr(brush, "use_unified_size", False))
    )
    if use_unified:
        return max(1.0, float(unified.size))
    return max(1.0, float(brush.size))


def _set_normal_detail_native_brush_radius(settings, scene=None):
    scene = scene or getattr(bpy.context, "scene", None)
    if scene is None:
        return False
    radius = max(1, min(512, int(round(float(settings.normal_detail_brush_radius)))))
    paint = scene.tool_settings.image_paint
    brush = paint.brush
    # Keep Blender's native size aligned even when no image-paint asset is
    # active.  Older workspaces can have a stale 100+ size here; that value
    # must not overwrite the add-on's session default on the first modal tick.
    if brush is not None:
        brush.size = radius
    paint.unified_paint_settings.size = radius
    scene["nose_normal_detail_native_radius_synced"] = float(radius)
    return brush is not None


def _sync_normal_detail_brush_radius_from_native(settings, scene=None):
    scene = scene or getattr(bpy.context, "scene", None)
    if scene is None:
        return False
    marker = scene.get("nose_normal_detail_native_radius_synced")
    # The first modal event establishes the session baseline from the add-on
    # setting.  This prevents a saved Blender brush size from reversing the
    # explicit 32 px session default.
    if marker is None:
        _set_normal_detail_native_brush_radius(settings, scene)
        return False
    radius = min(512.0, _normal_detail_effective_brush_radius(settings, scene))
    if abs(radius - float(marker)) <= 1.0e-6:
        return False
    if abs(float(settings.normal_detail_brush_radius) - radius) <= 1.0e-6:
        scene["nose_normal_detail_native_radius_synced"] = float(radius)
        return False
    settings.normal_detail_brush_radius = radius
    scene["nose_normal_detail_native_radius_synced"] = float(radius)
    return True


def normal_detail_event_mode(settings, event):
    mode = str(settings.normal_detail_brush_mode)
    return "SHADOW_SMOOTH" if mode.startswith("SHADOW_") and event.shift else mode


def configure_normal_detail_brush(settings):
    _brush_mode_settings.sync(settings)
    scene = bpy.context.scene
    paint = scene.tool_settings.image_paint
    brush = paint.brush
    if brush is None:
        # Blender 5.2 can retain an invalid Essentials tool identifier in a saved
        # workspace. Activating an asset then reports a missing builtin tool and
        # may interrupt the modal session. The add-on processes all strokes itself,
        # so no native brush asset is required for painting to work.
        settings.normal_detail_gpu_status = "Add-on modal brush active (no Essentials brush required)."
        return True
    mode = str(settings.normal_detail_brush_mode)
    brush.image_brush_type = "SOFTEN" if mode == "SMOOTH" else "DRAW"
    if mode == "RAISE":
        brush.color = (1.0, 1.0, 1.0)
    elif mode == "LOWER":
        brush.color = (0.0, 0.0, 0.0)
    else:
        brush.color = (_detail.NEUTRAL_HEIGHT,) * 3
    _set_normal_detail_native_brush_radius(settings, scene)
    cursor_color = NORMAL_DETAIL_BRUSH_CURSOR_COLORS.get(mode, (0.1, 1.0, 0.2, 1.0))
    brush.cursor_color_add = cursor_color
    brush.cursor_color_subtract = cursor_color
    brush.strength = max(0.0, min(1.0, float(settings.normal_detail_brush_strength)))
    brush.use_pressure_strength = bool(settings.normal_detail_use_pressure)
    if hasattr(brush, "curve_preset"):
        brush.curve_preset = "SMOOTH"
    if hasattr(brush, "hardness"):
        brush.hardness = float(settings.normal_detail_brush_hardness)
    return True


def update_normal_detail_brush(self, context):
    if _brush_mode_settings.sync(self):
        return
    if context is None or getattr(context, "scene", None) is None:
        return
    if context.scene.get("nose_normal_detail_paint_active", False):
        # A shadow sculpt stamp is resident in the GPU canonical texture while
        # the live preview is displayed from its proxy.  Commit that ROI at a
        # deliberate mode/parameter boundary so the editable normal image is
        # never left behind when switching away from Shadow Sculpt.  This is
        # intentionally outside the mouse-move path.
        op = _active_normal_detail_paint_operator(context.window)
        if op is not None and getattr(op, "_display_sculpt_mode", False):
            try:
                op._flush_gpu_preview(context, force=True)
            except Exception as exc:
                context.scene["nose_normal_shadow_normal_sync_status"] = (
                    "阴影塑形法线同步失败：" + str(exc)
                )
        configure_normal_detail_brush(self)
        sculpt = str(self.normal_detail_brush_mode).startswith("SHADOW_")
        if op is not None and getattr(op, "_display_sculpt_mode", None) != sculpt:
            op._display_sculpt_mode = sculpt
            if hasattr(_single_view, "display_opacities"):
                _single_view._update_display(self, context)
        if op is not None and hasattr(_groom, "_sync_tip_cursor"):
            _groom._sync_tip_cursor(op, context)
        tag_normal_detail_workspace_redraw(context.window)


def update_normal_detail_live_preview_depth(settings):
    direct_image = bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    if direct_image is None:
        return 0
    factor = _normal_detail_live_preview_factor(settings, direct_image)
    updated = 0
    for material in bpy.data.materials:
        if material.node_tree is None or not bool(
            material.get("nose_normal_detail_live_rnm", False)
        ):
            continue
        node = material.node_tree.nodes.get(NORMAL_DETAIL_DEPTH_FACTOR_NODE_NAME)
        if node is None:
            continue
        node.outputs[0].default_value = float(factor)
        updated += 1
    return updated


def update_normal_detail_depth(self, context):
    if context is None or getattr(context, "scene", None) is None:
        return
    update_normal_detail_live_preview_depth(self)
    tag_normal_detail_workspace_redraw(
        getattr(context, "window", None),
        include_normal=True,
    )
    schedule_sdf_preview_refresh(
        context.scene,
        rebuild_patch=False,
        interactive=True,
    )


def update_normal_detail_preview_mode(self, context):
    if context is None or getattr(context, "scene", None) is None:
        return
    if context.scene.get("nose_normal_detail_paint_active", False):
        configure_normal_detail_workspace_views(context, self)
    schedule_sdf_preview_refresh(context.scene, rebuild_patch=False)


def update_zero_height_reference(self, context):
    if context is None or getattr(context, "scene", None) is None:
        return
    refresh_curve_display_styles(context.scene)


def update_curve_visibility(self, context):
    if context is None or getattr(context, "scene", None) is None:
        return
    refresh_curve_display_styles(context.scene)

def update_shadow_preview_light_only(self, context):
    if context is None or getattr(context, "scene", None) is None:
        return
    scene = context.scene
    if scene.get("nose_normal_sdf_preview_active", False):
        schedule_sdf_preview_refresh(scene, rebuild_patch=False, interactive=True)
        return
    settings = getattr(scene, "nose_toon_normal_settings", None)
    if settings is None:
        return
    obj_name = scene.get("nose_normal_preview_object", "")
    if not obj_name or obj_name not in bpy.data.objects:
        return
    material = bpy.data.materials.get("Nose Normal GFN Shadow Preview")
    if material is None:
        return
    preview_obj = bpy.data.objects[obj_name]
    try:
        set_preview_material_light_only(material, settings, preview_obj)
    except ValueError as exc:
        scene["nose_normal_sdf_preview_warning"] = str(exc)
        return
    scene["nose_normal_sdf_preview_warning"] = ""
    scene["nose_normal_preview_light_patch_dirty"] = True
    scene["nose_normal_preview_light_patch_changed_at"] = time.monotonic()
    ensure_shadow_preview_live_timer(scene)


def update_sdf_preview_light_mode(self, context):
    use_object = getattr(self, "sdf_preview_light_mode", "MANUAL") == "OBJECT"
    if bool(getattr(self, "shadow_preview_follow_light", False)) != use_object:
        self.shadow_preview_follow_light = use_object
    update_shadow_preview_light_only(self, context)


def update_shadow_preview_controls_only(self, context):
    if context is None or getattr(context, "scene", None) is None:
        return
    schedule_shadow_preview_controls_refresh(context.scene)
    settings = getattr(context.scene, "nose_toon_normal_settings", None)
    if settings is not None and getattr(settings, "shadow_attach_strength", 0.0) > 1e-6:
        schedule_shadow_preview_refresh(context.scene)
def update_shadow_preview_attach_only(self, context):
    if context is None or getattr(context, "scene", None) is None:
        return
    scene = context.scene
    schedule_shadow_preview_controls_refresh(scene)
    settings = getattr(scene, "nose_toon_normal_settings", None)
    if settings is not None and getattr(settings, "shadow_preview_auto_refresh", True):
        schedule_shadow_preview_refresh(context.scene)

def mark_shadow_preview_dirty(self, context):
    if context is None or getattr(context, "scene", None) is None:
        return
    settings = getattr(context.scene, "nose_toon_normal_settings", None)
    if settings is None or not getattr(settings, "shadow_preview_auto_refresh", True):
        return
    schedule_shadow_preview_refresh(context.scene)


def update_normal_detail_target(self, context):
    handler = globals().get("_multitarget_target_changed")
    if handler is not None:
        handler(self, context)


class NoseToonNormalSettings(PropertyGroup):
    output_dir: StringProperty(
        name="Output Folder",
        description="输出文件夹。导出的 normal 图、预览图和验证报告都会保存到这里。",
        subtype="DIR_PATH",
        default="//",
    )
    output_name: StringProperty(
        name="File Name",
        description="导出的 normal PNG 文件名；验证图会在这个名字后面追加后缀。",
        default="T_Head_NoseNormal.png",
    )
    resolution: EnumProperty(
        name="Resolution",
        description="正式烘焙输出贴图的分辨率；视口预览分辨率在下方单独设置。",
        items=[
            ("512", "512", "尺寸 512 x 512"),
            ("1024", "1024", "尺寸 1024 x 1024"),
            ("2048", "2048", "输出尺寸 2048 x 2048"),
            ("4096", "4096", "输出尺寸 4096 x 4096"),
        ],
        default="2048",
    )
    shadow_preview_resolution: EnumProperty(
        name="Preview Res",
        description="视口 toon 预览使用的临时烘焙分辨率；不会影响最终导出分辨率。",
        items=[
            ("128", "128", "预览尺寸 128 x 128"),
            ("256", "256", "预览尺寸 256 x 256"),
            ("512", "512", "尺寸 512 x 512"),
            ("1024", "1024", "尺寸 1024 x 1024"),
            ("2048", "2048", "预览尺寸 2048 x 2048"),
            ("4096", "4096", "预览尺寸 4096 x 4096；质量最高，计算量最大"),
        ],
        default="256",
        update=update_sdf_preview_resolution,
    )
    sdf_preview_light_mode: EnumProperty(
        name="预览灯光模式",
        description="选择由 Blender 灯光对象或手动 X/Y/Z 角度驱动 SDF 预览。",
        items=[
            ("OBJECT", "灯光对象", "使用指定 Blender 灯光对象的方向实时更新 SDF 预览。"),
            ("MANUAL", "手动角度", "使用面板中的 X/Y/Z 欧拉角连续调整 SDF 预览光向。"),
        ],
        default="MANUAL",
        update=update_sdf_preview_light_mode,
    )
    sdf_package_name: StringProperty(
        name="Package Name",
        description="UE Toon 导出包的基础名称，用于生成 TransitionNormal、SDFAtlas 和 JSON 文件。",
        default="T_Head_Toon",
    )
    sdf_tile_resolution: EnumProperty(
        name="SDF Tile Resolution",
        description="9×9 图集中每个光向单元的分辨率；128 适合预览和大多数脸部资产。",
        items=[
            ("64", "64", "每个光向单元 64×64，图集总尺寸 576×576。"),
            ("128", "128", "每个光向单元 128×128，图集总尺寸 1152×1152。"),
            ("256", "256", "每个光向单元 256×256，图集总尺寸 2304×2304。"),
        ],
        default="128",
    )
    sdf_attach_radius: FloatProperty(
        name="亮面吸附范围",
        description="以当前曲线包围盒最大尺寸为 1 的连接半径；数值增大时主亮面与伦勃朗亮面之间的黑色间隔单调缩小。",
        default=0.35,
        min=0.0,
        max=8.0,
        precision=3,
        update=update_sdf_preview_parameter,
    )
    sdf_attach_strength: FloatProperty(
        name="吸附力度",
        description="0 关闭吸附；1 时主亮面与伦勃朗各承担一半间隔；2 时更早达到完整平滑连接。",
        default=1.0,
        min=0.0,
        max=2.0,
        precision=3,
        update=update_sdf_preview_parameter,
    )
    sdf_union_softness: FloatProperty(
        name="连接柔和度",
        description="SDF Union 连接走廊的圆润程度，只作用于曲线朝脸中心的一侧。",
        default=0.20,
        min=0.0,
        max=2.0,
        precision=3,
        update=update_sdf_preview_parameter,
    )
    sdf_edge_softness: FloatProperty(
        name="阴影边缘柔和度",
        description="SDF 阴影边界在预览中的像素柔和宽度，不改变曲线形态和连接方向。",
        default=1.0,
        min=0.0,
        max=16.0,
        precision=2,
        update=update_sdf_preview_parameter,
    )
    normal_detail_expanded: BoolProperty(
        name="法线细修",
        description="展开或收起直接绘制在 Head 表面的非破坏高度细修工具。",
        default=True,
    )
    normal_detail_brush_mode: EnumProperty(
        name="笔刷模式",
        description="选择绘制、涂抹、形态、走向、阴影细修或保护工具。",
        items=[
            ("PAINT_HEIGHT", "纹理绘制", "混合到指定的细修高度。"),
            ("FILL", "区域填充", "单击填平有效绘制范围，尊重冻结保护。"),
            ("RAISE", "凸起", "将当前表面法线向外抬高。"),
            ("LOWER", "凹陷", "将当前表面法线向内压低。"),
            ("SMOOTH", "平滑", "柔化已有高度变化。"),
            ("RESTORE", "恢复", "将笔刷区域恢复到中性高度 0.5。"),
            ("DRAG", "\u62d6\u62fd/\u63a8\u79fb", "\u62d6\u52a8\u5df2\u7ecf\u7ed8\u5236\u7684\u51f9\u51f8\u7ed3\u6784\uff0c\u4e0d\u6539\u53d8\u6574\u4f53\u5f3a\u5ea6\u3002"),
            ("FLATTEN", "\u538b\u5e73", "\u628a\u533a\u57df\u9010\u6e10\u538b\u5411\u91c7\u6837\u9ad8\u5ea6\uff1b\u6309\u4f4f Ctrl \u70b9\u51fb\u53ef\u91cd\u65b0\u53d6\u6837\u3002"),
            ("TILT", "\u5b9a\u5411\u503e\u659c", "\u6cbf\u7b14\u5212\u65b9\u5411\u503e\u659c\u6cd5\u7ebf\uff0c\u76f4\u63a5\u63a8\u52a8\u660e\u6697\u5206\u754c\u7ebf\u3002"),
            ("RIDGE", "\u51f8\u810a", "\u4e00\u7b14\u751f\u6210\u8fde\u7eed\u51f8\u810a\uff0c\u9002\u5408\u9f3b\u6881\u548c\u9ad8\u5149\u7ed3\u6784\u3002"),
            ("GROOVE", "\u51f9\u69fd", "\u4e00\u7b14\u751f\u6210\u8fde\u7eed\u51f9\u69fd\uff0c\u9002\u5408\u773c\u7a9d\u548c\u9f3b\u4fa7\u7ed3\u6784\u3002"),
            ("PINCH", "\u6536\u7d27", "\u7f29\u7a84\u5df2\u6709\u51f9\u51f8\u7ed3\u6784\uff0c\u5c3d\u91cf\u4fdd\u6301\u4e2d\u5fc3\u9ad8\u5ea6\u3002"),
            ("EXPAND", "\u6269\u5f20", "\u62d3\u5bbd\u5df2\u6709\u51f9\u51f8\u7ed3\u6784\uff0c\u5c3d\u91cf\u4fdd\u6301\u4e2d\u5fc3\u9ad8\u5ea6\u3002"),
            ("MATCH_NORMAL", "\u6cd5\u7ebf\u5339\u914d", "\u6309\u4f4f Ctrl \u70b9\u51fb\u5438\u53d6\u6cd5\u7ebf\uff0c\u518d\u5c06\u9644\u8fd1\u9010\u6e10\u5339\u914d\u3002"),
            ("EDGE_SOFTEN", "\u8fb9\u7f18\u67d4\u5316", "\u964d\u4f4e\u51f9\u51f8\u8fb9\u7f18\u659c\u7387\uff0c\u4e0d\u6539\u53d8\u6574\u4f53\u4e2d\u5fc3\u9ad8\u5ea6\u3002"),
            ("EDGE_SHARPEN", "\u8fb9\u7f18\u9510\u5316", "\u63d0\u9ad8\u51f9\u51f8\u8fb9\u7f18\u659c\u7387\uff0c\u8ba9 Toon \u9634\u5f71\u8fb9\u754c\u66f4\u5e72\u51c0\u3002"),
            ("CLONE", "\u514b\u9686", "\u6309\u4f4f Ctrl \u70b9\u51fb\u8bbe\u5b9a\u6765\u6e90\uff0c\u518d\u590d\u5236\u9ad8\u5ea6\u4e0e\u6cd5\u7ebf\u53d8\u5316\u3002"),
            ("TOON_PUSH", "\u660e\u6697\u7ebf\u63a8\u79fb", "沿笔划方向加强法线倾斜，从而调整阴影；不自动追踪灯光明暗线。"),
            ('SMEAR', '涂抹', '沿当前笔迹混合并拖开已有细修，适合衔接局部法线变化。'),
            ('RELAX', '宽域柔化', '柔化更大范围的已画起伏，减少零碎细修造成的阴影。'),
            ('AMPLIFY', '起伏增强', '增强已有细修的局部起伏；不保证固定变亮或变暗。'),
            ('ATTENUATE', '起伏减弱', '减弱已有细修起伏，缓和过强的法线偏转。'),
            ('TWIST', '旋转纹理', '按住拖动旋转已有细修纹样；向右和向左拖动方向相反。'),
            ('PLANE', '连续斜面', '从落笔点沿拖动方向铺设连续高度坡面，调整法线走向。'),
            ("FREEZE_MASK", "\u51bb\u7ed3\u8499\u7248", "\u4fdd\u62a4\u533a\u57df\u4e0d\u53d7\u5176\u4ed6\u7b14\u5237\u5f71\u54cd\uff1b\u6309\u4f4f Ctrl \u7ed8\u5236\u53ef\u89e3\u9664\u3002"),
            ("SHADOW_DRAG", "推拉边界", "在当前灯光下沿拖动方向移动阴影分界，反推法线；Ctrl 反向，Shift 顺滑。"),
            ("SHADOW_EXPAND", "扩张阴影", "扩大当前黑色阴影区域并反推法线；Ctrl 改为收缩。"),
            ("SHADOW_CONTRACT", "收缩阴影", "缩小当前黑色阴影区域并反推法线；Ctrl 改为扩张。"),
            ("SHADOW_SMOOTH", "顺滑边界", "整理当前阴影分界的细碎起伏，保留二次元硬边。"),
        ],
        default="RAISE",
        update=update_normal_detail_brush,
    )
    normal_detail_mask_mode: EnumProperty(
        name="绘制范围",
        description="限制笔刷修改自定义区域，或允许修改整个模型的有效 UV 表面。",
        items=[
            ("YELLOW_REGION", "黄色区域", "只允许在黄色封闭曲线与镜像区域内绘制。"),
            ("WHOLE_HEAD", "整个模型", "允许在模型的所有有效 UV 表面上绘制。"),
        ],
        default="WHOLE_HEAD",
    )
    normal_detail_paint_symmetry: EnumProperty(
        name="绘制对称",
        description="对称模式根据模型三维表面寻找另一侧真实 UV；不对称模式只修改当前笔画一侧。",
        items=[
            ("SYMMETRIC", "对称", "同一笔画同步修改脸部另一侧对应表面。"),
            ("ASYMMETRIC", "不对称", "只修改当前命中的脸部表面。"),
        ],
        default="SYMMETRIC",
        update=update_normal_detail_brush,
    )
    normal_detail_undo_steps: IntProperty(
        name="撤销步数", default=128, min=1, max=512, soft_min=32, soft_max=256,
        description="当前细修会话保留的最大操作数；法线、梳理、阴影和保护共用历史。达到内存预算后将旧记录无损转存临时文件，保留撤销步数。",
    )
    normal_detail_undo_memory_mb: IntProperty(
        name="撤销缓存 · MB", default=1024, min=128, max=8192, soft_max=4096,
        description="GPU 撤销与重做的驻留缓存预算；达到预算后将旧记录无损转存临时文件，不因此删掉历史。临时文件在结束细修时清理。",
    )
    normal_detail_brush_radius: FloatProperty(
        name="笔刷半径",
        description="原生 Image Paint 笔刷的屏幕像素半径。",
        default=32.0,
        min=1.0,
        max=512.0,
        update=update_normal_detail_brush,
    )
    normal_detail_brush_strength: FloatProperty(
        name="笔刷强度",
        description="单次笔划趋近目标高度的强度。",
        default=0.25,
        min=0.0,
        max=1.0,
        update=update_normal_detail_brush,
    )
    normal_detail_depth: FloatProperty(
        name="细修凹凸深度",
        description="控制绘制高度转换为法线斜率的幅度；数值越大，凹凸对 Toon 明暗边界的影响越明显。",
        default=3.0,
        min=0.0,
        max=10.0,
        update=update_normal_detail_depth,
    )
    normal_detail_brush_hardness: FloatProperty(
        name="笔头硬度", description="0 为柔和过渡；1 为硬边笔头；不会改变笔刷强度。",
        default=0.0, min=0.0, max=1.0, subtype="FACTOR", update=update_normal_detail_brush,
    )
    normal_detail_brush_shape: EnumProperty(
        name="笔头形状", items=[("CIRCLE", "圆形", "圆形笔头"), ("ELLIPSE", "椭圆", "扁平椭圆笔头"),
        ("SQUARE", "方形", "外接圆内的方形笔头"), ("DIAMOND", "菱形", "四角菱形笔头")],
        default="CIRCLE", update=update_normal_detail_brush,
    )
    normal_detail_brush_aspect: FloatProperty(
        name="扁平比例", description="椭圆短轴与长轴的比例", default=0.5, min=0.1, max=1.0,
        update=update_normal_detail_brush,
    )
    normal_detail_brush_rotation: FloatProperty(
        name="笔头旋转", default=0.0, subtype="ANGLE", soft_min=-math.pi, soft_max=math.pi,
        update=update_normal_detail_brush,
    )
    normal_detail_brush_falloff: FloatProperty(
        name="笔刷衰减",
        description="笔刷中心到边缘的柔和衰减指数。",
        default=1.0,
        min=0.05,
        max=4.0,
        update=update_normal_detail_brush,
    )
    normal_detail_use_pressure: BoolProperty(
        name="启用压感",
        description="使用数位笔压力调节笔刷强度。",
        default=True,
        update=update_normal_detail_brush,
    )
    normal_detail_backend: EnumProperty(
        name="Normal Detail Backend",
        description="Select automatic GPU compute or the legacy CPU normal-detail backend.",
        items=[
            ("AUTO", "Auto", "Use GPU compute when available, otherwise use CPU legacy."),
            ("GPU_COMPUTE", "GPU Compute", "Require the GPU compute normal-paint backend."),
            ("CPU_LEGACY", "CPU Legacy", "Use the existing CPU height-paint backend."),
        ],
        default="AUTO",
    )
    normal_detail_gpu_status: StringProperty(
        name="GPU Status",
        default="Not initialized",
        options={"SKIP_SAVE"},
    )
    normal_detail_preview_mode: EnumProperty(
        name="细修预览",
        description="控制右侧调试视口显示合成切线空间法线或有符号高度层；左侧始终显示最终 Toon。",
        items=[
            ("COMPOSED_NORMAL", "合成法线", "显示进入 N·L 之前的合成切线空间法线。"),
            ("DETAIL_HEIGHT", "高度层", "显示非破坏有符号高度；中灰为未修改。"),
        ],
        default="COMPOSED_NORMAL",
        update=update_normal_detail_preview_mode,
    )
    normal_detail_export_height: BoolProperty(
        name="导出高度层",
        description="额外导出 16 位线性 NormalDetailHeight PNG；关闭时高度层仍保存在 blend 文件中。",
        default=False,
    )
    sdf_show_region_curve: BoolProperty(
        name="显示黄色区域曲线",
        description="显示或隐藏伦勃朗黄色封闭区域曲线；镜像黄色曲线同步跟随。",
        default=True,
        update=update_curve_visibility,
    )
    sdf_show_profile_curve: BoolProperty(
        name="显示紫色凸面曲线",
        description="显示或隐藏脸颊凸面紫色剖面曲线；镜像紫色曲线同步跟随。",
        default=True,
        update=update_curve_visibility,
    )
    sdf_show_zero_height_reference: BoolProperty(
        name="显示零高度参考环",
        description="显示贴合原脸表面的零高度边界，用于判断剖面控制点位于脸外还是脸内。",
        default=True,
        update=update_zero_height_reference,
    )
    sdf_debug_expanded: BoolProperty(
        name="SDF 调试视图",
        description="展开或收起新 SDF 流程的中间结果，便于检查主亮面、凸面亮区和相向边界。",
        default=False,
    )
    sdf_anatomy_expanded: BoolProperty(
        name="人体结构修正",
        description="展开结构引导权重、Weight Paint 与调试入口。",
        default=False,
    )
    sdf_debug_view: EnumProperty(
        name="调试内容",
        description="选择视口中显示的 SDF 计算阶段。",
        items=[
            ("FINAL", "最终结构 Union", "显示最终无损结构引导 SDF Union。"),
            ("MAIN", "原始主亮面", "只显示结构修正后的 GFN 法线产生的主亮面。"),
            ("CONVEX", "原始凸面亮区", "只显示凸面剖面法线产生的伦勃朗亮区。"),
            ("RIDGE_HEIGHT", "紫色脊线高度场", "显示紫色连续 Bézier 脊线与黄色零高度边界共同生成的有符号高度。"),
            ("NORMAL_DELTA", "凸面法线差异", "显示曲线保形凸面法线相对结构修正基础法线的变化量。"),
            ("DETAIL_HEIGHT", "细修高度层", "显示非破坏法线细修层；中灰为未修改。"),
            ("COMPOSED_NORMAL", "合成法线", "显示进入 N·L 之前的最终合成法线。"),
            ("RAW_PATCH", "吸附前原始伦勃朗", "显示进入结构 Union 前、完全位于黄色区域内的伦勃朗亮区。"),
            ("MAIN_GROWTH", "主光面生长", "只显示主光面承担的 50% 连接生长。"),
            ("PATCH_GROWTH", "伦勃朗生长", "只显示伦勃朗承担的 50% 连接生长。"),
            ("CORRIDOR", "结构走廊", "显示绕开眼洞和硬阻挡的完整结构连接走廊。"),
            ("FACING", "相向边界", "显示两块亮区彼此相向、允许吸附的边界段。"),
            ("ANATOMY", "结构场", "显示眼窝、颧骨和鼻侧参与法线连续与路径搜索的区域。"),
            ("PATH", "连接路径", "显示 Head 表面上的最低代价测地连接路径。"),
        ],
        default="FINAL",
        update=update_sdf_preview_parameter,
    )
    shape: EnumProperty(
        name="Shape",
        description="脸颊或伦勃朗 patch 的遮罩形状；最终调效果推荐 Anime Cheek Highlight。",
        items=[
            ("ANIME_CHEEK", "Anime Cheek Highlight", "连续平滑的眼下脸颊法线区域，适合最终二次元脸部阴影。"),
            ("TRIANGLE", "Rembrandt Triangle", "圆润的伦勃朗脸颊三角 patch。"),
            ("HARD_TRIANGLE", "Hard Triangle", "几何硬边三角形，主要用于诊断。"),
            ("ELLIPSE", "Ellipse", "柔和椭圆形鼻侧或脸颊高光遮罩。"),
        ],
        default="TRIANGLE",
        update=kick_shadow_preview_live_timer,
    )
    base_source: EnumProperty(
        name="Base Normal Source",
        description="选择 normal 底图来源：已有 GFN 图片、当前 Mesh 法线或中性蓝 normal。",
        items=[
            ("IMAGE", "Existing Normal Image", "使用已有 Fondant/GFN normal 图片作为底图，只在选中 UV 区域叠加 patch。"),
            ("MESH", "Active Mesh Normals", "先烘焙当前 evaluated mesh/custom normals，再混合 nose patch。"),
            ("NEUTRAL", "Neutral Blue Only", "只在中性蓝 normal 底图上生成程序化 nose patch。"),
        ],
        default="IMAGE",
    )
    target_mesh: PointerProperty(
        name="绘制模型",
        type=bpy.types.Object,
        poll=mesh_object_poll,
        update=update_normal_detail_target,
        description="选择需要法线细修的网格；普通模型使用自身平滑或自定义法线作为基础。",
    )
    sdf_eye_mesh: PointerProperty(
        name="Eye Mesh",
        type=bpy.types.Object,
        poll=mesh_object_poll,
        description="独立眼球网格；为空时自动查找名为 Eyes 的对象。同步使用不重叠的 UV_Extended。",
        update=update_sdf_preview_parameter,
    )
    sdf_eye_sync_enabled: BoolProperty(
        name="同步眼睛阴影",
        description="将 Head 眼眶边界的最终 SDF 连续传播到独立 Eyes 网格。",
        default=True,
        update=update_sdf_preview_parameter,
    )
    base_image_path: StringProperty(
        name="Base Normal Image",
        description="当底图来源为 Existing Normal Image 时读取的 GFN 或 Fondant normal PNG。",
        subtype="FILE_PATH",
        default="//GFN_Head_FaceNormals_UE_Local.png",
    )
    output_space: EnumProperty(
        name="Output Space",
        description="导出 normal 的坐标空间；GFN 或 UE 脸部 toon 通常使用 Object/Local Space。",
        items=[
            ("TANGENT", "Tangent Space", "导出标准切线空间 normal 图。"),
            ("OBJECT", "Object/Local Space (GFN)", "以物体或局部空间 XYZ normal 方向导出 RGB，适合 GFN toon 脸部图。"),
            ("WORLD", "World Space", "以世界空间 XYZ normal 方向导出 RGB。"),
        ],
        default="OBJECT",
    )
    debug_bake_type: EnumProperty(
        name="Debug Bake Type",
        description="Fondant Debug 烘焙时读取的材质输出通道；一般使用 Emission 最安全。",
        items=[
            ("EMIT", "Emission", "烘焙当前调试材质的 Emission 输出。"),
            ("DIFFUSE", "Diffuse Color", "不带灯光地烘焙当前调试材质的 Diffuse Color。"),
        ],
        default="EMIT",
    )
    center_u: FloatProperty(
        name="Center U",
        description="Patch 中心在 UV 空间的 U 坐标；用于左右移动 patch。",
        default=0.5,
        min=-10.0,
        max=10.0,
        precision=4,
        update=kick_shadow_preview_live_timer,
    )
    center_v: FloatProperty(
        name="Center V",
        description="Patch 中心在 UV 空间的 V 坐标；用于上下移动 patch。",
        default=0.5,
        min=-10.0,
        max=10.0,
        precision=4,
        update=kick_shadow_preview_live_timer,
    )
    scale_u: FloatProperty(
        name="Width",
        description="Patch 在 UV 空间中的宽度；数值越大，横向覆盖范围越大。",
        default=0.08,
        min=0.0001,
        max=2.0,
        precision=4,
        update=kick_shadow_preview_live_timer,
    )
    scale_v: FloatProperty(
        name="Height",
        description="Patch 在 UV 空间中的高度；数值越大，纵向覆盖范围越大。",
        default=0.12,
        min=0.0001,
        max=2.0,
        precision=4,
        update=kick_shadow_preview_live_timer,
    )
    uv_padding: FloatProperty(
        name="Pick Padding",
        description="从选中 UV 自动拾取范围时额外放大的比例，用来给 patch 留边。",
        default=1.25,
        min=1.0,
        max=4.0,
        precision=2,
    )
    use_custom_region: BoolProperty(
        name="Use Picked Closed Region",
        description="使用当前选择生成的闭合 UV 区域作为 patch 遮罩，方便美术直接圈选脸颊阴影范围。",
        default=False,
        update=kick_shadow_preview_live_timer,
    )
    custom_region_json: StringProperty(
        name="Picked Region Data",
        description="内部保存的闭合 UV 区域点。通常通过 Pick UV From Selection 自动生成。",
        default="",
        options={"HIDDEN"},
        update=kick_shadow_preview_live_timer,
    )
    mirror_u: BoolProperty(
        name="Mirror U",
        description="沿 UV 垂直轴生成一份镜像 patch，让左右脸可以随光向切换。",
        default=True,
        update=kick_shadow_preview_live_timer,
    )
    mirror_u_center: FloatProperty(
        name="Mirror U Center",
        description="UV 空间中的镜像轴 U 坐标；居中脸部贴图通常保持 0.5。",
        default=0.5,
        min=-10.0,
        max=10.0,
        precision=4,
        update=kick_shadow_preview_live_timer,
    )
    mirror_normal_x: BoolProperty(
        name="Mirror Normal X",
        description="镜像 patch 时翻转红色 X 法线方向，让左右脸法线保持对称。",
        default=True,
        update=kick_shadow_preview_live_timer,
    )
    rotation_degrees: FloatProperty(
        name="Rotation",
        description="在 UV 空间旋转 patch 形状，用来贴合脸颊或鼻侧角度。",
        default=0.0,
        min=-180.0,
        max=180.0,
        update=kick_shadow_preview_live_timer,
    )
    feather: FloatProperty(
        name="Feather",
        description="Patch 边缘的羽化程度；越大过渡越柔和，越小边界越硬。",
        default=0.15,
        min=0.001,
        max=1.0,
        precision=3,
        update=kick_shadow_preview_live_timer,
    )
    curve_corner_softness: FloatProperty(
        name="Curve Corner Softness",
        description="控制曲线拐角的圆润柔和度；0 保留尖角，数值越大角点越圆滑，但不会压掉曲线中段高光。曲线外仍然不影响法线。",
        default=0.0,
        min=0.0,
        max=5.0,
        precision=3,
        update=kick_shadow_preview_live_timer,
    )
    shadow_attach_strength: FloatProperty(
        name="Shadow Attach Strength",
        description="把伦勃朗法线在主阴影边界附近向当前预览光源吸附的强度；0 关闭，数值越大连接越明显。",
        default=0.0,
        min=0.0,
        max=1.0,
        precision=3,
        update=update_shadow_preview_attach_only,
    )
    shadow_attach_radius: FloatProperty(
        name="Shadow Attach Radius",
        description="主阴影边界的吸附范围，单位是曲线区域尺寸倍率；1.0 约等于一个曲线区域的最大尺寸，数值越大连接范围越远。",
        default=0.08,
        min=0.001,
        max=100.0,
        precision=3,
        update=update_shadow_preview_attach_only,
    )
    shadow_attach_softness: FloatProperty(
        name="Shadow Attach Softness",
        description="吸附范围外缘的过渡柔和度；数值越大连接越软。",
        default=0.04,
        min=0.0,
        max=0.5,
        precision=3,
        update=update_shadow_preview_attach_only,
    )
    strength: FloatProperty(
        name="Strength",
        description="Patch 对底图 normal 的影响强度；0 不改变底图，1 应用完整 patch。",
        default=0.65,
        min=0.0,
        max=1.0,
        precision=3,
        update=kick_shadow_preview_live_timer,
    )
    patch_x_direction: EnumProperty(
        name="Patch X Direction",
        description="控制 patch 的 X/红色法线方向：指向脸中心、远离脸中心或使用手动角度。",
        items=[
            ("TOWARD_CENTER", "Toward Face Center", "推荐伦勃朗模式：右脸 patch 指向左，左脸 patch 指向右。"),
            ("MANUAL", "Use Direction Angle", "使用 Direction Angle 指定的原始 X 方向。"),
            ("AWAY_CENTER", "Away From Face Center", "与 Toward Face Center 相反，让 patch 远离脸中心。"),
        ],
        default="TOWARD_CENTER",
        update=kick_shadow_preview_live_timer,
    )
    direction_angle: FloatProperty(
        name="Direction Angle",
        description="手动艺术方向角度，用于 Use Direction Angle 模式和方向偏置参考。",
        default=20.0,
        min=-180.0,
        max=180.0,
        update=kick_shadow_preview_live_timer,
    )
    direction_amount: FloatProperty(
        name="Direction Amount",
        description="法线向 Direction Angle 偏移的量；越大，高光方向感越明显。",
        default=0.65,
        min=0.0,
        max=0.95,
        precision=3,
        update=kick_shadow_preview_live_timer,
    )
    patch_normal_mode: EnumProperty(
        name="Patch Normal Model",
        description="Patch 内部的法线生成模型；Relief Surface 模拟脸颊起伏，Directional Flat 是旧的平面偏置。",
        items=[
            ("RELIEF", "Relief Surface", "用高度场式凹凸法线生成脸颊伦勃朗光。"),
            ("DIRECTIONAL", "Directional Flat", "旧版模式，在遮罩内部使用恒定方向偏置。"),
        ],
        default="RELIEF",
        update=kick_shadow_preview_live_timer,
    )
    relief_strength: FloatProperty(
        name="Relief Strength",
        description="Relief Surface 模式下凹凸高度场变化的强度。",
        default=1.15,
        min=0.0,
        max=3.0,
        precision=3,
        update=kick_shadow_preview_live_timer,
    )
    relief_bias: FloatProperty(
        name="Relief Direction Bias",
        description="Relief Surface 模式下额外推向艺术光方向的比例。",
        default=0.25,
        min=0.0,
        max=1.0,
        precision=3,
        update=kick_shadow_preview_live_timer,
    )
    flip_green: BoolProperty(
        name="Flip Green for Unreal",
        description="导出时翻转绿色 Y 通道，用来匹配 Unreal 常用 normal 方向。",
        default=True,
        update=kick_shadow_preview_live_timer,
    )
    shadow_preview_light_angle: FloatProperty(
        name="Preview Light Angle",
        description="旧版本地预览光角度；当前面板主要使用下方 X/Y/Z 手动旋转。",
        default=-90.0,
        min=-180.0,
        max=180.0,
        update=update_shadow_preview_controls_only,
    )
    shadow_preview_light_rotation_x: FloatProperty(
        name="Preview Light Rot X",
        description="没有跟随 Preview Light 对象时使用的手动预览光 X 旋转。",
        default=90.0,
        min=-360.0,
        max=360.0,
        precision=2,
        update=update_shadow_preview_light_only,
    )
    shadow_preview_light_rotation_y: FloatProperty(
        name="Preview Light Rot Y",
        description="没有跟随 Preview Light 对象时使用的手动预览光 Y 旋转。",
        default=0.0,
        min=-360.0,
        max=360.0,
        precision=2,
        update=update_shadow_preview_light_only,
    )
    shadow_preview_light_rotation_z: FloatProperty(
        name="Preview Light Rot Z",
        description="手动预览光 Z 旋转；常用于左右扫光检查 toon 阴影。",
        default=90.0,
        min=-360.0,
        max=360.0,
        precision=2,
        update=update_shadow_preview_light_only,
    )
    shadow_preview_light_object: PointerProperty(
        name="Preview Light",
        type=bpy.types.Object,
        poll=light_object_poll,
        description="可选的 Blender 灯光对象；开启 Follow 后用它驱动动态 toon 预览。",
        update=update_shadow_preview_light_only,
    )
    shadow_preview_follow_light: BoolProperty(
        name="Follow Preview Light",
        description="使用指定 Preview Light 对象更新预览；关闭后使用手动 X/Y/Z 旋转。",
        default=False,
        update=update_shadow_preview_controls_only,
    )
    shadow_preview_auto_refresh: BoolProperty(
        name="Auto Refresh Patch Params",
        description="修改伦勃朗 patch 参数后，自动刷新当前 GFN 阴影预览。",
        default=True,
    )
    shadow_preview_single_patch_side: BoolProperty(
        name="Single Shadow-Side Patch",
        description="只在预览光相反的阴影侧启用镜像 patch，避免两边脸同时出现高光。",
        default=True,
        update=update_shadow_preview_controls_only,
    )
    shadow_preview_invert_light: BoolProperty(
        name="Invert Preview Light",
        description="反转预览光方向；如果黑白阴影响应在错误一侧，可以打开它。",
        default=False,
        update=update_shadow_preview_controls_only,
    )
    shadow_preview_threshold: FloatProperty(
        name="Preview Threshold",
        description="视口黑白 toon 阴影阈值；数值越高，需要更强受光才会变白。",
        default=0.0,
        min=-1.0,
        max=1.0,
        precision=3,
        update=update_shadow_preview_controls_only,
    )
    shadow_preview_softness: FloatProperty(
        name="Preview Softness",
        description="视口 toon 阴影边缘柔和度；0 或很小的值会得到干净的二次元硬边。",
        default=0.001,
        min=0.0,
        max=0.5,
        precision=3,
        update=update_shadow_preview_controls_only,
    )


class NOSE_NORMAL_OT_set_curve_visibility(Operator):
    bl_idname = "nose_normal.set_curve_visibility"
    bl_label = "Set Curve Visibility"
    bl_description = "Show or hide Rembrandt region and cheek profile curves"
    bl_options = {"REGISTER", "UNDO"}

    curve_group: EnumProperty(
        items=[
            ("REGION", "Region", "Toggle region curves"),
            ("PROFILE", "Profile", "Toggle profile curves"),
            ("ALL", "All", "Toggle both curve groups"),
        ],
        default="ALL",
    )
    visible: BoolProperty(default=True)

    @classmethod
    def description(cls, _context, properties):
        group = getattr(properties, "curve_group", "ALL")
        visible = bool(getattr(properties, "visible", True))
        action = "显示" if visible else "隐藏"
        if group == "REGION":
            return f"{action}黄色封闭区域曲线；镜像黄色曲线会同步跟随。"
        if group == "PROFILE":
            return f"{action}紫色凸面剖面曲线；镜像紫色曲线会同步跟随。"
        return f"{action}黄色封闭区域曲线和紫色凸面剖面曲线；镜像曲线同步跟随，不影响绿色零高度参考环。"

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        if self.curve_group in {"REGION", "ALL"}:
            settings.sdf_show_region_curve = bool(self.visible)
        if self.curve_group in {"PROFILE", "ALL"}:
            settings.sdf_show_profile_curve = bool(self.visible)
        refresh_curve_display_styles(context.scene)
        return {"FINISHED"}

def draw_curve_visibility_controls(layout, settings, compact=False):
    row = layout.row(align=True)
    region_visible = bool(getattr(settings, "sdf_show_region_curve", True))
    profile_visible = bool(getattr(settings, "sdf_show_profile_curve", True))
    op = row.operator(
        "nose_normal.set_curve_visibility",
        text="隐藏黄线" if region_visible else "显示黄线",
        icon="HIDE_OFF" if region_visible else "HIDE_ON",
    )
    op.curve_group = "REGION"
    op.visible = not region_visible
    op = row.operator(
        "nose_normal.set_curve_visibility",
        text="隐藏紫线" if profile_visible else "显示紫线",
        icon="HIDE_OFF" if profile_visible else "HIDE_ON",
    )
    op.curve_group = "PROFILE"
    op.visible = not profile_visible

    row = layout.row(align=True)
    op = row.operator("nose_normal.set_curve_visibility", text="显示全部", icon="HIDE_OFF")
    op.curve_group = "ALL"
    op.visible = True
    op = row.operator("nose_normal.set_curve_visibility", text="隐藏全部", icon="HIDE_ON")
    op.curve_group = "ALL"
    op.visible = False


def mark_normal_detail_curve_edit(context, curve_group):
    scene = getattr(context, "scene", None)
    if scene is None or not scene.get("nose_normal_detail_paint_active", False):
        return
    scene["nose_normal_detail_resume_after_curve_edit"] = True
    scene["nose_normal_detail_curve_edit_group"] = str(curve_group)
    scene["nose_normal_detail_mode_paused"] = True
    try:
        configure_normal_detail_workspace_views(context, scene.nose_toon_normal_settings)
    except (AttributeError, RuntimeError, ValueError) as exc:
        scene["nose_normal_sdf_preview_warning"] = str(exc)
    tag_normal_detail_workspace_redraw(getattr(context, "window", None), include_normal=False)


class NOSE_NORMAL_OT_apply_standard_rembrandt_preset(Operator):
    bl_idname = "nose_normal.apply_standard_rembrandt_preset"
    bl_label = "Apply Standard Rembrandt Preset"
    bl_description = "套用标准的镜像柔和伦勃朗脸颊高光预设，用于左右光向动态预览。"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        settings.shape = "ANIME_CHEEK"
        settings.patch_x_direction = "TOWARD_CENTER"
        settings.mirror_u = True
        settings.mirror_normal_x = True
        settings.rotation_degrees = 0.0
        settings.feather = 0.46
        settings.curve_corner_softness = 0.0
        settings.strength = 0.66
        settings.patch_normal_mode = "RELIEF"
        settings.relief_strength = 0.72
        settings.relief_bias = 0.08
        settings.direction_angle = 0.0
        settings.direction_amount = 0.36
        settings.shadow_preview_single_patch_side = True
        settings.shadow_preview_auto_refresh = True

        near_center = abs(settings.center_u - settings.mirror_u_center) < 0.035
        if near_center:
            settings.center_u = settings.mirror_u_center + 0.105
        settings.center_v = 0.410

        settings.scale_u = 0.070
        settings.scale_v = 0.046
        settings.shadow_preview_light_rotation_x = 90.0
        settings.shadow_preview_light_rotation_y = 0.0
        settings.shadow_preview_light_rotation_z = 90.0
        self.report({"INFO"}, "Applied standard mirrored Rembrandt preset. Bake with GFN Source + Nose Patch.")
        return {"FINISHED"}


class NOSE_NORMAL_OT_create_cheek_convex_profile(Operator):
    bl_idname = "nose_normal.create_cheek_convex_profile"
    bl_label = "Create Cheek Convex Profile"
    bl_description = "在封闭伦勃朗曲线内创建可编辑的横向三维脸颊凸面剖面。"
    bl_options = {"REGISTER", "UNDO"}

    @classmethod
    def poll(cls, context):
        settings = getattr(context.scene, "nose_toon_normal_settings", None)
        return settings is not None and custom_region_points(settings) is not None

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        settings.sdf_show_profile_curve = True
        refresh_curve_display_styles(context.scene)
        region = custom_region_points(settings)
        outline = custom_region_outline_object(context.scene)
        obj = outline.parent if outline is not None and outline.parent is not None else active_mesh(context)
        if obj is None or obj.type != "MESH":
            self.report({"ERROR"}, "请先在目标脸部网格上创建伦勃朗封闭曲线。")
            return {"CANCELLED"}
        try:
            uv_points = horizontal_region_profile_uvs(region, point_count=5)
            surface_samples = [mesh_local_surface_at_uv(obj.data, uv) for uv in uv_points]
            height = max(float(value) for value in obj.dimensions) * 0.015
            height_weights = (0.0, 0.55, 1.0, 0.55, 0.0)
            local_points = [
                surface + normal * (height * weight)
                for (surface, normal), weight in zip(surface_samples, height_weights)
            ]
            profile = create_profile_curve_object(context, obj, local_points)
            ensure_cheek_profile_depth_anchors(profile, settings)
            samples = cheek_profile_samples(profile)
            update_cheek_profile_references(context, settings, profile=profile, samples=samples)
        except (RuntimeError, ValueError) as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}

        try:
            if context.object is not None and context.object.mode != "OBJECT":
                bpy.ops.object.mode_set(mode="OBJECT")
        except RuntimeError:
            pass
        for scene_obj in context.scene.objects:
            scene_obj.select_set(False)
        profile.hide_select = False
        profile.select_set(True)
        context.view_layer.objects.active = profile
        schedule_sdf_preview_refresh(context.scene, rebuild_patch=True)
        ensure_custom_region_curve_live_timer(context.scene)
        self.report({"INFO"}, "已创建脸颊凸面剖面。点击“前后调节脸颊凸面”后用鼠标上下移动调节深度。")
        return {"FINISHED"}


class NOSE_NORMAL_OT_edit_cheek_convex_profile(Operator):
    bl_idname = "nose_normal.edit_cheek_convex_profile"
    bl_label = "Adjust Cheek Convex Depth"
    bl_description = "选择品红剖面控制点后启动前后深度调节；鼠标上下移动只会沿原脸表面法线改变凹凸，不会改变剖面的 UV 形状。"
    bl_options = {"REGISTER", "UNDO"}

    def _prepare(self, context):
        settings = context.scene.nose_toon_normal_settings
        settings.sdf_show_profile_curve = True
        refresh_curve_display_styles(context.scene)
        profile = cheek_profile_object(context.scene)
        if profile is None:
            self.report({"ERROR"}, "请先创建脸颊凸面剖面。")
            return None
        settings.sdf_debug_view = "FINAL"
        try:
            anchors = ensure_cheek_profile_depth_anchors(profile, settings)
            ensure_sdf_profile_edit_preview(context, settings)
        except (OSError, RuntimeError, ValueError) as exc:
            context.scene["nose_normal_sdf_profile_error"] = str(exc)
            self.report({"ERROR"}, str(exc))
            return None
        try:
            if context.object is not None and context.object.mode != "OBJECT":
                bpy.ops.object.mode_set(mode="OBJECT")
        except RuntimeError:
            pass
        for scene_obj in context.scene.objects:
            scene_obj.select_set(False)
        profile.hide_select = False
        profile.select_set(True)
        context.view_layer.objects.active = profile
        try:
            bpy.ops.object.mode_set(mode="EDIT")
        except RuntimeError:
            pass
        set_sdf_profile_edit_overlay(context.scene, True)
        mark_normal_detail_curve_edit(context, "PROFILE")
        schedule_sdf_preview_refresh(context.scene, rebuild_patch=True)
        ensure_custom_region_curve_live_timer(context.scene)
        points = profile.data.splines[0].bezier_points
        selected = [
            index
            for index, point in enumerate(points)
            if point.select_control_point and 0 < index < len(points) - 1
        ]
        if not selected:
            selected = list(range(1, max(1, len(points) - 1)))
        self._profile_name = profile.name
        self._selected_indices = tuple(selected)
        self._start_depths = cheek_profile_control_depths(profile, anchors)
        self._depth_scale = max(float(value) for value in profile.parent.dimensions) * 0.00025
        return profile

    def execute(self, context):
        if self._prepare(context) is None:
            return {"CANCELLED"}
        return {"FINISHED"}

    def invoke(self, context, event):
        if self._prepare(context) is None:
            return {"CANCELLED"}
        self._start_mouse_y = int(event.mouse_y)
        self._last_delta = None
        self._last_preview_time = 0.0
        context.window_manager.modal_handler_add(self)
        context.workspace.status_text_set("鼠标上下移动：沿脸部法线调节前后深度；左键确认，右键取消")
        return {"RUNNING_MODAL"}

    def modal(self, context, event):
        profile = bpy.data.objects.get(getattr(self, "_profile_name", ""))
        if profile is None:
            context.workspace.status_text_set(None)
            return {"CANCELLED"}
        settings = context.scene.nose_toon_normal_settings
        if event.type == "MOUSEMOVE":
            delta = (int(event.mouse_y) - self._start_mouse_y) * self._depth_scale
            if self._last_delta is None or abs(delta - self._last_delta) > 1e-9:
                apply_cheek_profile_depth_delta(
                    profile,
                    settings,
                    self._selected_indices,
                    self._start_depths,
                    delta,
                )
                self._last_delta = delta
                context.scene["nose_normal_cheek_profile_signature"] = repr(
                    cheek_profile_signature(profile)
                )
                schedule_sdf_preview_refresh(
                    context.scene,
                    rebuild_patch=True,
                    interactive=True,
                )
            return {"RUNNING_MODAL"}
        if event.type in {"LEFTMOUSE", "RET", "NUMPAD_ENTER"} and event.value == "PRESS":
            context.workspace.status_text_set(None)
            schedule_sdf_preview_refresh(context.scene, rebuild_patch=True)
            return {"FINISHED"}
        if event.type in {"RIGHTMOUSE", "ESC"}:
            apply_cheek_profile_depth_delta(
                profile,
                settings,
                self._selected_indices,
                self._start_depths,
                0.0,
            )
            context.workspace.status_text_set(None)
            schedule_sdf_preview_refresh(context.scene, rebuild_patch=True)
            return {"CANCELLED"}
        return {"RUNNING_MODAL"}


class NOSE_NORMAL_OT_create_rembrandt_curve(Operator):
    bl_idname = "nose_normal.create_rembrandt_curve"
    bl_label = "Create Rembrandt Curve"
    bl_description = "在当前头部模型上生成一条可编辑的伦勃朗三角闭合曲线；曲线围住的区域会控制阴影 patch 的形状。"
    bl_options = {"REGISTER", "UNDO"}

    @classmethod
    def poll(cls, context):
        return active_mesh(context) is not None

    def execute(self, context):
        obj = active_mesh(context)
        settings = context.scene.nose_toon_normal_settings
        settings.sdf_show_region_curve = True
        refresh_curve_display_styles(context.scene)
        try:
            region = default_rembrandt_curve_uv_region(settings)
            local_points = local_points_from_uv_region(obj, region)
        except ValueError as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}

        apply_custom_region_to_settings(settings, region)
        outline = create_or_update_custom_region_outline(context, obj, local_points, settings=settings, region=region)
        schedule_shadow_preview_refresh(context.scene)
        if outline is None:
            self.report({"ERROR"}, "Could not create Rembrandt curve.")
            return {"CANCELLED"}

        try:
            if context.object is not None and context.object.mode != "OBJECT":
                bpy.ops.object.mode_set(mode="OBJECT")
        except RuntimeError:
            pass
        for scene_obj in context.scene.objects:
            scene_obj.select_set(False)
        outline.select_set(True)
        context.view_layer.objects.active = outline
        try:
            bpy.ops.object.mode_set(mode="EDIT")
        except RuntimeError:
            pass
        ensure_custom_region_curve_live_timer(context.scene)
        self.report({"INFO"}, "Created editable Rembrandt curve. Move its points to shape the patch.")
        return {"FINISHED"}

class NOSE_NORMAL_OT_pick_uv_bounds(Operator):
    bl_idname = "nose_normal.pick_uv_bounds"
    bl_label = "Pick UV From Selection"
    bl_description = "根据当前选中的鼻部面或顶点，自动设置 nose normal 遮罩在 UV 空间中的位置。"
    bl_options = {"REGISTER", "UNDO"}

    @classmethod
    def poll(cls, context):
        return active_mesh(context) is not None

    def execute(self, context):
        obj = active_mesh(context)
        settings = context.scene.nose_toon_normal_settings
        settings.sdf_show_region_curve = True
        refresh_curve_display_styles(context.scene)
        try:
            min_u, max_u, min_v, max_v = selected_uv_bounds(obj)
            region = selected_uv_region(obj, settings.uv_padding)
            outline_points = padded_local_region_points(selected_region_outline_points(obj), settings.uv_padding)
        except ValueError as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}

        center_u = (min_u + max_u) * 0.5
        center_v = (min_v + max_v) * 0.5
        width = max(max_u - min_u, 0.002) * settings.uv_padding
        height = max(max_v - min_v, 0.002) * settings.uv_padding
        apply_custom_region_to_settings(settings, region)
        create_or_update_custom_region_outline(context, obj, outline_points, settings=settings, region=region)
        schedule_shadow_preview_refresh(context.scene)
        if settings.mirror_u:
            mirrored_u = settings.mirror_u_center * 2.0 - center_u
            self.report({"INFO"}, f"Picked closed UV region ({len(region)} pts), U {center_u:.4f}; mirrored U {mirrored_u:.4f}")
            return {"FINISHED"}
        self.report({"INFO"}, f"Picked closed UV region ({len(region)} pts) at ({center_u:.4f}, {center_v:.4f})")
        return {"FINISHED"}


class NOSE_NORMAL_OT_edit_custom_region_curve(Operator):
    bl_idname = "nose_normal.edit_custom_region_curve"
    bl_label = "Edit Picked Curve"
    bl_description = "选中脸上的橙色闭合曲线并进入编辑模式；拖动曲线点可以调整伦勃朗三角区域。"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        settings.sdf_show_region_curve = True
        refresh_curve_display_styles(context.scene)
        outline = custom_region_outline_object(context.scene)
        if outline is None:
            self.report({"ERROR"}, "Pick UV From Selection first to create a region curve.")
            return {"CANCELLED"}
        try:
            if context.object is not None and context.object.mode != "OBJECT":
                bpy.ops.object.mode_set(mode="OBJECT")
        except RuntimeError:
            pass
        for obj in context.scene.objects:
            obj.select_set(False)
        outline.hide_viewport = False
        outline.select_set(True)
        context.view_layer.objects.active = outline
        try:
            bpy.ops.object.mode_set(mode="EDIT")
        except RuntimeError as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
        ensure_custom_region_curve_live_timer(context.scene)
        mark_normal_detail_curve_edit(context, "REGION")
        self.report({"INFO"}, "Editing picked Rembrandt region curve.")
        return {"FINISHED"}


class NOSE_NORMAL_OT_update_custom_region_from_curve(Operator):
    bl_idname = "nose_normal.update_custom_region_from_curve"
    bl_label = "Update From Curve"
    bl_description = "把当前橙色闭合曲线重新投影回 UV 区域，并立即刷新伦勃朗阴影预览和后续烘焙范围。"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        try:
            changed = sync_custom_region_from_curve(context.scene, force=True, context=context)
        except ValueError as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
        ensure_custom_region_curve_live_timer(context.scene)
        if changed:
            self.report({"INFO"}, "Updated picked region from edited curve.")
        else:
            self.report({"INFO"}, "Picked region curve is unchanged.")
        return {"FINISHED"}

class NOSE_NORMAL_OT_clear_custom_region(Operator):
    bl_idname = "nose_normal.clear_custom_region"
    bl_label = "Clear Picked Region"
    bl_description = "清除当前闭合 UV 区域，回到参数化椭圆/三角/脸颊区域。"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        settings.use_custom_region = False
        settings.custom_region_json = ""
        clear_custom_region_outline(context)
        schedule_shadow_preview_refresh(context.scene)
        self.report({"INFO"}, "Cleared picked closed region.")
        return {"FINISHED"}


class NOSE_NORMAL_OT_bake_normal_map(Operator):
    bl_idname = "nose_normal.bake_normal_map"
    bl_label = "Bake Normal Map"
    bl_description = "从已有 normal 图或当前 Mesh 法线生成 normal 底图，并叠加鼻侧 patch。"
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        settings = getattr(context.scene, "nose_toon_normal_settings", None)
        target = getattr(settings, "target_mesh", None) if settings else None
        return active_mesh(context) is not None or (target is not None and target.type == "MESH")

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        obj = bake_target_mesh(context, settings)
        if obj is None:
            self.report({"ERROR"}, "Select an active mesh or choose a Bake Target Mesh.")
            return {"CANCELLED"}
        width = int(settings.resolution)
        height = int(settings.resolution)
        base_image_pixels = None
        if settings.base_source == "IMAGE":
            try:
                width, height, base_image_pixels = load_base_image_pixels(settings)
            except ValueError as exc:
                self.report({"ERROR"}, str(exc))
                return {"CANCELLED"}

        core_settings = core_settings_from_ui(settings, width, height, obj)

        path = output_path(settings)
        os.makedirs(os.path.dirname(path), exist_ok=True)

        base_normals = None
        tangent_frames = None
        covered_count = 0
        if settings.base_source == "MESH":
            was_edit = obj.mode == "EDIT"
            if was_edit:
                bpy.ops.object.mode_set(mode="OBJECT")
            try:
                base_normals, tangent_frames, covered_count = bake_mesh_normal_data(context, obj, width, height)
            except ValueError as exc:
                self.report({"ERROR"}, str(exc))
                return {"CANCELLED"}
            finally:
                if was_edit:
                    bpy.ops.object.mode_set(mode="EDIT")

        if settings.mirror_u and abs(settings.center_u - settings.mirror_u_center) <= max(settings.scale_u * 0.25, 0.001):
            self.report({"WARNING"}, "Mirror U overlaps the original patch. Select only one side or move Mirror U Center.")

        if settings.base_source == "IMAGE":
            pixels = image_base_patch_pixels(settings, core_settings, base_image_pixels)
        else:
            final_vectors = generate_normal_vectors(core_settings, base_normals=base_normals)
            if settings.output_space in {"OBJECT", "WORLD"}:
                if tangent_frames is None:
                    self.report({"ERROR"}, "Object/World Space output requires Base Normal Source = Active Mesh Normals or Existing Normal Image.")
                    return {"CANCELLED"}
                if settings.output_space == "OBJECT":
                    final_vectors = tangent_vectors_to_object(final_vectors, tangent_frames)
                else:
                    final_vectors = tangent_vectors_to_world(final_vectors, tangent_frames)
                pixels = [encode_normal(vector, flip_green=False) for vector in final_vectors]
            else:
                pixels = [encode_normal(vector, flip_green=settings.flip_green) for vector in final_vectors]

        image = bpy.data.images.new("Nose_Toon_Normal_Bake", width=width, height=height, alpha=True)
        try:
            image.colorspace_settings.name = "Non-Color"
        except (TypeError, ValueError):
            pass
        image.pixels.foreach_set(pixels_to_float_buffer(pixels))
        image.filepath_raw = path
        image.file_format = "PNG"
        image.save()
        if settings.base_source == "IMAGE":
            self.report({"INFO"}, f"Baked image-base normal map: {path} ({width}x{height})")
        elif settings.output_space == "WORLD":
            self.report({"INFO"}, f"Baked world-space normal map: {path} ({covered_count} base pixels)")
        elif settings.output_space == "OBJECT":
            self.report({"INFO"}, f"Baked object/local-space normal map: {path} ({covered_count} base pixels)")
        elif settings.base_source == "MESH":
            self.report({"INFO"}, f"Baked merged normal map: {path} ({covered_count} base pixels)")
        else:
            self.report({"INFO"}, f"Baked nose normal map: {path}")
        return {"FINISHED"}


class NOSE_NORMAL_OT_bake_debug_material_map(Operator):
    bl_idname = "nose_normal.bake_debug_material_map"
    bl_label = "Bake Fondant Debug Normals"
    bl_description = "把当前材质输出（例如 Fondant 调试材质或 Final Normals）烘焙到输出 PNG。"
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        settings = getattr(context.scene, "nose_toon_normal_settings", None)
        target = getattr(settings, "target_mesh", None) if settings else None
        return active_mesh(context) is not None or (target is not None and target.type == "MESH")

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        obj = bake_target_mesh(context, settings)
        if obj is None:
            self.report({"ERROR"}, "Select an active mesh or choose a Bake Target Mesh.")
            return {"CANCELLED"}

        width = int(settings.resolution)
        height = int(settings.resolution)
        path = output_path(settings)
        try:
            bake_debug_material_output(context, obj, width, height, path, settings.debug_bake_type)
        except (RuntimeError, ValueError) as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}

        self.report({"INFO"}, f"Baked current debug material output: {path} ({width}x{height})")
        return {"FINISHED"}


class NOSE_NORMAL_OT_bake_gfn_toon_source_normals(Operator):
    bl_idname = "nose_normal.bake_gfn_toon_source_normals"
    bl_label = "Bake GFN Toon Source Normals"
    bl_description = "烘焙连接到 GFN: Toon preview Normal 的有符号 normal 源，避免使用 Absolute 调试输出。"
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        settings = getattr(context.scene, "nose_toon_normal_settings", None)
        target = getattr(settings, "target_mesh", None) if settings else None
        return active_mesh(context) is not None or (target is not None and target.type == "MESH")

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        requested_obj = bake_target_mesh(context, settings)
        obj, candidates = gfn_toon_bake_target(context, settings)
        if obj is None:
            self.report({"ERROR"}, "No mesh with GFN: Toon preview Normal source was found in this scene.")
            return {"CANCELLED"}

        width = int(settings.resolution)
        height = int(settings.resolution)
        path = output_path(settings)
        try:
            materials = material_bake_targets(obj)
            source_descriptions = object_gfn_toon_source_descriptions(obj)
            state, found_count = attach_gfn_toon_source_outputs(materials)
            try:
                image = bake_debug_material_output(context, obj, width, height, path, "EMIT")
            finally:
                restore_gfn_toon_source_outputs(state)
            stats = bake_image_stats(image)
            report = {
                "operator": "nose_normal.bake_gfn_toon_source_normals",
                "addon_version": list(bl_info["version"]),
                "object": obj.name,
                "requested_object": requested_obj.name if requested_obj is not None else "",
                "auto_selected": requested_obj != obj,
                "mesh": obj.data.name,
                "polygon_count": len(obj.data.polygons),
                "uv_layer": obj.data.uv_layers.active.name if obj.data.uv_layers.active else "",
                "output_path": path,
                "candidate_objects": gfn_candidate_report(candidates),
                "sources": source_descriptions,
                "source_count": found_count,
                "stats": stats,
            }
            report_path = write_gfn_bake_report(path, report)
        except (RuntimeError, ValueError) as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}

        red_delta = stats["left_right_avg_delta_rgb"][0]
        if stats["nonblack_pixels"] <= max(16, width * height * 0.01):
            self.report({"ERROR"}, f"GFN source bake is nearly black. Report: {report_path}")
            return {"CANCELLED"}
        selected_note = " auto-selected" if requested_obj != obj else ""
        if abs(red_delta) < 0.05:
            self.report({"WARNING"}, f"GFN source bake looks left/right symmetric; object={obj.name}{selected_note}, R delta={red_delta:.3f}. Report: {report_path}")
        else:
            self.report({"INFO"}, f"Baked GFN Toon source normals from {obj.name}{selected_note}; R delta={red_delta:.3f}. Report: {report_path}")
        return {"FINISHED"}

class NOSE_NORMAL_OT_bake_gfn_toon_source_with_nose_patch(Operator):
    bl_idname = "nose_normal.bake_gfn_toon_source_with_nose_patch"
    bl_label = "Bake GFN Source + Nose Patch"
    bl_description = "先烘焙 GFN toon 源 normal，再把当前鼻侧 patch 混合进同一张 normal 图。"
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        settings = getattr(context.scene, "nose_toon_normal_settings", None)
        target = getattr(settings, "target_mesh", None) if settings else None
        return active_mesh(context) is not None or (target is not None and target.type == "MESH")

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        requested_obj = bake_target_mesh(context, settings)
        obj, candidates = gfn_toon_bake_target(context, settings)
        if obj is None:
            self.report({"ERROR"}, "No mesh with GFN: Toon preview Normal source was found in this scene.")
            return {"CANCELLED"}

        width = int(settings.resolution)
        height = int(settings.resolution)
        core_settings = core_settings_from_ui(settings, width, height, obj)
        path = output_path(settings)
        try:
            materials = material_bake_targets(obj)
            source_descriptions = object_gfn_toon_source_descriptions(obj)
            state, found_count = attach_gfn_toon_source_outputs(materials)
            try:
                image = bake_debug_material_output(context, obj, width, height, path, "EMIT")
            finally:
                restore_gfn_toon_source_outputs(state)

            source_stats = bake_image_stats(image)
            source_pixels = list(image.pixels)
            patched_pixels = normal_patch_pixels(core_settings, source_pixels, flip_green=False, object_space_patch=True)
            image.pixels.foreach_set(pixels_to_float_buffer(patched_pixels))
            image.update()
            image.filepath_raw = path
            image.file_format = "PNG"
            image.save()
            patched_stats = bake_image_stats(image)
            report = {
                "operator": "nose_normal.bake_gfn_toon_source_with_nose_patch",
                "addon_version": list(bl_info["version"]),
                "object": obj.name,
                "requested_object": requested_obj.name if requested_obj is not None else "",
                "auto_selected": requested_obj != obj,
                "mesh": obj.data.name,
                "polygon_count": len(obj.data.polygons),
                "uv_layer": obj.data.uv_layers.active.name if obj.data.uv_layers.active else "",
                "output_path": path,
                "candidate_objects": gfn_candidate_report(candidates),
                "sources": source_descriptions,
                "source_count": found_count,
                "source_stats": source_stats,
                "stats": patched_stats,
                "nose_patch": nose_patch_report(settings),
                "notes": [
                    "Base pixels are the signed normal source connected to GFN: Toon preview Normal.",
                    "The nose patch pulls the signed GFN object/local normal toward the art-directed Rembrandt direction.",
                    "The Output Space dropdown is intentionally ignored by this operator.",
                ],
            }
            report_path = write_gfn_bake_report(path, report)
        except (RuntimeError, ValueError) as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}

        if patched_stats["nonblack_pixels"] <= max(16, width * height * 0.01):
            self.report({"ERROR"}, f"GFN source patch bake is nearly black. Report: {report_path}")
            return {"CANCELLED"}
        selected_note = " auto-selected" if requested_obj != obj else ""
        self.report({"INFO"}, f"Baked GFN source + nose patch from {obj.name}{selected_note}: {path}. Report: {report_path}")
        return {"FINISHED"}

class NOSE_NORMAL_OT_pick_preview_light(Operator):
    bl_idname = "nose_normal.pick_preview_light"
    bl_label = "Pick Selected Light"
    bl_description = "使用当前选中的 Blender 灯光对象驱动视口 toon 阴影预览。"
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        return context.object is not None and context.object.type == "LIGHT"

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        settings.shadow_preview_light_object = context.object
        settings.shadow_preview_follow_light = True
        settings.sdf_preview_light_mode = "OBJECT"
        update_shadow_preview_light_only(settings, context)
        ensure_shadow_preview_live_timer(context.scene)
        self.report({"INFO"}, f"Preview light set to {context.object.name}")
        return {"FINISHED"}

class NOSE_NORMAL_OT_preview_gfn_toon_shadow(Operator):
    bl_idname = "nose_normal.preview_gfn_toon_shadow"
    bl_label = "Preview GFN + Nose Toon Shadow"
    bl_description = "临时显示由 GFN toon normal 加当前鼻侧 patch 生成的黑白 toon 阴影预览。"
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        settings = getattr(context.scene, "nose_toon_normal_settings", None)
        return settings is not None and any(obj.type == "MESH" for obj in context.scene.objects)

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        preview_obj = preview_restore_target(context)
        if preview_obj is not None:
            restore_preview_material_state(context, preview_obj)
        requested_obj = bake_target_mesh(context, settings)
        obj, _candidates = gfn_toon_bake_target(context, settings)
        if obj is None:
            self.report({"ERROR"}, "No mesh with GFN: Toon preview Normal source was found in this scene.")
            return {"CANCELLED"}

        width = effective_shadow_preview_resolution(settings)
        height = width
        core_settings = core_settings_from_ui(settings, width, height, obj)
        temp_dir = bpy.app.tempdir or bpy.path.abspath(settings.output_dir) or bpy.path.abspath("//")
        temp_path = os.path.join(temp_dir, "Nose_Normal_GFN_Shadow_Preview_Source.png")

        try:
            source_image = gfn_toon_source_bake_image(context, settings, obj, width, height, temp_path)
            source_pixels = list(source_image.pixels)
            patched_pixels = normal_patch_pixels(core_settings, source_pixels, flip_green=False, object_space_patch=True)
            preview_pixels = additive_shadow_preview_pixels_for_light(settings, source_pixels, patched_pixels, shadow_preview_light(settings, obj), width, height)
            preview_image = create_or_update_preview_image(
                width,
                height,
                patched_pixels,
                image_name="Nose_Normal_GFN_Patched_Normal_Preview",
            )
            material = preview_material_for_image(preview_image, settings, obj, source_image=source_image)
            assign_preview_material(context, obj, material)
            context.scene["nose_normal_preview_patch_bounds"] = [int(value) for value in patch_pixel_bounds(core_settings)]
            context.scene["nose_normal_preview_patch_size"] = [width, height]
            context.scene["nose_normal_preview_dirty"] = False
            remember_applied_preview_patch(context.scene, settings)
            update_shadow_preview_controls_for_scene(context.scene, force=True)
            ensure_shadow_preview_live_timer(context.scene)
        except (RuntimeError, ValueError) as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}

        valid_pixels = 0
        lit_pixels = 0
        for source_index in range(0, len(source_pixels), 4):
            if max(source_pixels[source_index], source_pixels[source_index + 1], source_pixels[source_index + 2]) <= 0.012:
                continue
            valid_pixels += 1
            preview_index = source_index // 4
            if preview_pixels[preview_index][0] > 127:
                lit_pixels += 1
        lit_percent = (lit_pixels / valid_pixels * 100.0) if valid_pixels else 0.0
        selected_note = " auto-selected" if requested_obj != obj else ""
        self.report({"INFO"}, f"Previewed GFN + nose toon shadow on {obj.name}{selected_note}; lit {lit_percent:.1f}%")
        return {"FINISHED"}



class NOSE_NORMAL_OT_validate_rembrandt_light_set(Operator):
    bl_idname = "nose_normal.validate_rembrandt_light_set"
    bl_label = "Validate Rembrandt Light Set"
    bl_description = "用 GFN normal 和当前伦勃朗 patch 烘焙四格黑白验证图，对比左光、右光、正面光和当前灯光。"
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        settings = getattr(context.scene, "nose_toon_normal_settings", None)
        return settings is not None and any(obj.type == "MESH" for obj in context.scene.objects)

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        requested_obj = bake_target_mesh(context, settings)
        obj, _candidates = gfn_toon_bake_target(context, settings)
        if obj is None:
            self.report({"ERROR"}, "No mesh with GFN: Toon preview Normal source was found in this scene.")
            return {"CANCELLED"}

        width = int(settings.resolution)
        height = int(settings.resolution)
        core_settings = core_settings_from_ui(settings, width, height, obj)
        temp_dir = bpy.app.tempdir or bpy.path.abspath(settings.output_dir) or bpy.path.abspath("//")
        temp_path = os.path.join(temp_dir, "Nose_Normal_Rembrandt_Light_Set_Source.png")
        path = rembrandt_light_set_output_path(settings)

        try:
            source_image = gfn_toon_source_bake_image(context, settings, obj, width, height, temp_path)
            source_pixels = list(source_image.pixels)
            patched_pixels = normal_patch_pixels(core_settings, source_pixels, flip_green=False, object_space_patch=True)
            light_entries = rembrandt_validation_light_set(settings, obj)
            tiles = [additive_shadow_preview_pixels_for_light(settings, source_pixels, patched_pixels, light, width, height) for _label, light in light_entries]
            atlas_pixels = compose_horizontal_tiles(tiles, width, height)
            image = create_or_update_preview_image(
                width * len(tiles),
                height,
                atlas_pixels,
                image_name="Nose_Normal_Rembrandt_Light_Set_Validation",
            )
            image.filepath_raw = path
            image.file_format = "PNG"
            image.save()
            report = {
                "operator": "nose_normal.validate_rembrandt_light_set",
                "addon_version": list(bl_info["version"]),
                "object": obj.name,
                "requested_object": requested_obj.name if requested_obj is not None else "",
                "auto_selected": requested_obj != obj,
                "output_path": path,
                "tile_order": [label for label, _light in light_entries],
                "lights_local": [[float(value) for value in light] for _label, light in light_entries],
                "threshold": settings.shadow_preview_threshold,
                "softness": settings.shadow_preview_softness,
                "source_resolution": [width, height],
                "atlas_resolution": [width * len(tiles), height],
            }
            report_path = write_light_set_report(path, report)
        except (RuntimeError, ValueError) as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}

        selected_note = " auto-selected" if requested_obj != obj else ""
        self.report({"INFO"}, f"Validated Rembrandt light set from {obj.name}{selected_note}: {path}. Report: {report_path}")
        return {"FINISHED"}
def require_sdf_curve(settings, scene=None):
    obj = settings.target_mesh
    if obj is not None and obj.get("nose_normal_target_kind", "FACE") == "OTHER":
        return
    if custom_region_points(settings) is None:
        raise ValueError("请先创建并调整封闭的伦勃朗曲线。")
    if cheek_profile_object(scene or bpy.context.scene) is None:
        raise ValueError("请先创建并调整脸颊凸面剖面。")


def ensure_sdf_source_cache(context, settings, obj, resolution, force_rebake=False):
    global _sdf_preview_resolution_levels
    resolution = int(resolution)
    cache = _sdf_preview_cache.get(context.scene.name)
    if (
        not force_rebake
        and cache is not None
        and cache.get("object_name") == obj.name
        and int(cache.get("width", 0)) == resolution
        and int(cache.get("height", 0)) == resolution
    ):
        return cache

    level_key = (context.scene.name, obj.name)
    levels = _sdf_preview_resolution_levels.get(level_key)
    # A high-resolution request made outside a live paint session must get a
    # native source bake at that resolution. The old path silently promoted
    # a resident 512px cache to 1024/2048 display data, which cannot recover
    # boundaries absent from the low-resolution source. Keep the fast
    # display-only promotion while painting (the GPU canvas is owned by that
    # session), but force a native bake on the first idle high-res switch.
    cached_width = int(cache.get("width", 0)) if isinstance(cache, dict) else 0
    prefer_native_high_res = bool(
        int(resolution) >= 1024
        and cached_width > 0
        and cached_width < 1024
        and not context.scene.get("nose_normal_detail_paint_active", False)
    )
    if (not force_rebake and cache is not None
            and cache.get("object_name") == obj.name
            and cache.get("surface_data") is not None
            and not prefer_native_high_res):
        if levels is None:
            levels = {int(cache.get('width', resolution)): cache}
            _sdf_preview_resolution_levels[level_key] = levels
        if resolution in levels:
            cache = levels[resolution]
        else:
            cache = _resampled_sdf_cache_display_only(context, context.scene, obj, cache, resolution, resolution)
            levels[resolution] = cache
        _sdf_preview_cache[context.scene.name] = cache
        return cache

    # While a live paint operator owns the canonical GPU canvas, a resolution
    # change is display-only. Derive the requested grid from the resident GFN
    # cache instead of synchronously invoking the expensive source bake. This
    # makes the dropdown responsive and keeps the selected-size GPU field
    # available for the next held stroke.
    if (not force_rebake and cache is not None
            and cache.get("object_name") == obj.name
            and context.scene.get("nose_normal_detail_paint_active", False)):
        fast = _resample_native_sdf_cache(
            context, context.scene, obj, cache, int(resolution), int(resolution)
        )
        if fast is not None:
            _sdf_preview_cache[context.scene.name] = fast
            return fast

    restore_obj = (
        None
        if context.scene.get("nose_normal_detail_paint_active", False)
        else preview_restore_target(context)
    )
    if restore_obj is not None:
        restore_preview_material_state(context, restore_obj)
    temp_dir = bpy.app.tempdir or bpy.path.abspath(settings.output_dir) or bpy.path.abspath("//")
    temp_path = os.path.join(temp_dir, f"Nose_Normal_UE_Toon_SDF_Source_{resolution}.png")
    source_image = gfn_toon_source_bake_image(context, settings, obj, resolution, resolution, temp_path)
    cache = sdf_cache_for_source(context, context.scene, obj, resolution, resolution, list(source_image.pixels))
    _sdf_preview_cache[context.scene.name] = cache
    _sdf_preview_resolution_levels[level_key] = {resolution: cache}
    return cache


def ensure_sdf_profile_edit_preview(context, settings):
    require_sdf_curve(settings, context.scene)
    validate_sdf_preview_light(settings)
    obj, _candidates = gfn_toon_bake_target(context, settings)
    if obj is None:
        raise ValueError("场景中没有找到带 GFN: Toon preview Normal 源的网格。")
    resolution = int(settings.shadow_preview_resolution)
    cache = ensure_sdf_source_cache(context, settings, obj, resolution, force_rebake=False)
    context.scene["nose_normal_sdf_preview_active"] = True
    if not refresh_sdf_preview_for_scene(context.scene, rebuild_patch=True):
        raise ValueError("无法刷新 SDF 预览缓存。")
    image = bpy.data.images.get("Nose_Normal_UE_Toon_SDF_Preview")
    if image is None:
        raise ValueError("SDF 预览图像创建失败。")
    material = sdf_preview_material_for_image(image, active_uv_map_name(obj))
    assign_preview_material(context, obj, material)
    context.scene["nose_normal_sdf_profile_error"] = ""
    return obj, resolution, cache


def sdf_results_for_lights(settings, cache, lights):
    return [
        sdf_region_masks_for_light(
            settings,
            cache["source_pixels"],
            cache["patched_pixels"],
            light,
            int(cache["width"]),
            int(cache["height"]),
            prepared=cache.get("prepared"),
            anatomy_cache=cache.get("anatomy_cache"),
        )
        for light in lights
    ]


def eye_sdf_fields_for_results(context, settings, head_obj, cache, results):
    if not bool(getattr(settings, "sdf_eye_sync_enabled", True)):
        return None, None
    eye_obj = eye_sync_object(settings, context.scene)
    if eye_obj is None:
        return None, None
    fields = []
    for result in results:
        field, resolved_eye = eye_sdf_field_for_head_result(
            context, settings, head_obj, cache, result
        )
        if field is None or resolved_eye is None:
            raise ValueError("Eyes 同步缓存创建失败。")
        fields.append(tuple(field))
    return fields, eye_obj

def sdf_invalid_light_indices(results):
    return [index for index, result in enumerate(results) if not result.valid]


def ue_toon_package_paths(settings):
    folder = Path(bpy.path.abspath(settings.output_dir))
    package = settings.sdf_package_name.strip() or "T_Head_Toon"
    for character in '<>:"/\\|?*':
        package = package.replace(character, "_")
    return {
        "folder": folder,
        "package": package,
        "normal": folder / f"{package}_TransitionNormal.png",
        "atlas": folder / f"{package}_SDFAtlas.png",
        "eye_atlas": folder / f"{package}_EyeSDFAtlas.png",
        "json": folder / f"{package}_ToonExport.json",
        "detail_height": folder / f"{package}_NormalDetailHeight.png",
    }


def _bilinear_resample_vector_field(values, source_width, source_height, target_width, target_height):
    if source_width == target_width and source_height == target_height:
        return [tuple(value) for value in values]
    output = []
    for y in range(target_height):
        source_y = ((y + 0.5) * source_height / target_height) - 0.5
        y0 = max(0, min(source_height - 1, int(math.floor(source_y))))
        y1 = min(source_height - 1, y0 + 1)
        ty = max(0.0, min(1.0, source_y - y0))
        for x in range(target_width):
            source_x = ((x + 0.5) * source_width / target_width) - 0.5
            x0 = max(0, min(source_width - 1, int(math.floor(source_x))))
            x1 = min(source_width - 1, x0 + 1)
            tx = max(0.0, min(1.0, source_x - x0))
            top_left = values[y0 * source_width + x0]
            top_right = values[y0 * source_width + x1]
            bottom_left = values[y1 * source_width + x0]
            bottom_right = values[y1 * source_width + x1]
            output.append(tuple(
                (
                    top_left[axis] * (1.0 - tx)
                    + top_right[axis] * tx
                ) * (1.0 - ty)
                + (
                    bottom_left[axis] * (1.0 - tx)
                    + bottom_right[axis] * tx
                ) * ty
                for axis in range(3)
            ))
    return output



def _transition_normal_reference_cache(context, obj, fallback=None):
    """Choose this target's visible normal reference independently of SDF tiles."""
    if obj is None:
        return None
    def valid(cache):
        return (isinstance(cache, dict) and cache.get("object_name") == obj.name
                and int(cache.get("width", 0)) > 0 and int(cache.get("height", 0)) > 0
                and all(key in cache for key in
                        ("curve_convex_data", "anatomy_cache", "surface_data")))
    for record in _normal_detail_paint_sessions.values():
        op = record.get("operator")
        if (op is None or getattr(op, "_scene", None) is not context.scene
                or getattr(op, "_session_target", None) is not obj):
            continue
        core = getattr(op, "_consistent_structure", None)
        cache = getattr(core, "cache", None)
        if core is not None and not getattr(core, "closed", True) and valid(cache):
            return cache
    resident = _sdf_preview_cache.get(context.scene.name)
    if valid(resident):
        return resident
    return fallback if valid(fallback) else None


def save_transition_normal(
    context,
    settings,
    obj,
    path,
    sdf_cache=None,
    *,
    active_sessions_synchronized=False,
):
    if not active_sessions_synchronized:
        sync_active_normal_detail_sessions()
    resolution = int(settings.resolution)
    surface_data = bake_mesh_surface_data(context, obj, resolution, resolution)
    ensure_normal_detail_normal_image(settings, context=context, surface_data=surface_data)
    # The engine SDF tile grid is not the visible normal reference grid. Reuse
    # the current target's composed reference so exporting a 64px SDF package
    # cannot silently change normals authored in the 128px structural editor.
    normal_cache = _transition_normal_reference_cache(context, obj, sdf_cache)
    if normal_cache is None:
        normal_cache = ensure_sdf_source_cache(
            context, settings, obj,
            int(settings.shadow_preview_resolution), force_rebake=False)
    from . import nose_toon_normal_baker_common_export as common_export
    transition = common_export.composed_normals(h=_sys.modules[__name__], context=context,
                                               obj=obj, cache=normal_cache, resolution=resolution)
    standard_tangent = _universal.is_universal(obj) or bool(obj.get("nose_normal_shadow_atlas_active", False))
    if standard_tangent:
        from . import nose_toon_normal_baker_normal_export as normal_export
        transition = normal_export.to_mesh_tangents(
            context, obj, transition, resolution, resolution,
            bake_transform=bool(obj.get("nose_normal_paint_uv") or obj.get("nose_normal_paint_source_object")),
        )
    pixels = [encode_normal(vector, flip_green=settings.flip_green) for vector in transition]
    covered_count = surface_data[3]
    image = bpy.data.images.get("Nose_Normal_UE_Toon_Transition_Normal")
    if image is not None:
        bpy.data.images.remove(image)
    image = bpy.data.images.new(
        "Nose_Normal_UE_Toon_Transition_Normal",
        width=resolution,
        height=resolution,
        alpha=True,
    )
    try:
        image.colorspace_settings.name = "Non-Color"
    except (TypeError, ValueError):
        pass
    image.pixels.foreach_set(pixels_to_float_buffer(pixels))
    image.filepath_raw = str(path)
    image.file_format = "PNG"
    image.save()
    if standard_tangent:
        mesh_file = normal_export.write_paint_mesh(context, path, obj)
        normal_export.write_metadata(path, obj, flip_green=settings.flip_green,
                                    mesh_file=mesh_file, tangent_basis="MikkTSpace")
    return resolution, covered_count


def _normal_detail_compatibility_height_values(width, height, refresh=False):
    direct_image = bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    if direct_image is not None:
        return _normal_detail_sampled_alpha_values(
            direct_image,
            int(width),
            int(height),
            refresh=refresh,
        )

    image = bpy.data.images.get(NORMAL_DETAIL_IMAGE_NAME)
    if image is None:
        return None
    values = _normal_detail_image_height_values(image)
    return _resample_normal_detail_height(
        values,
        int(image.size[0]),
        int(image.size[1]),
        int(width),
        int(height),
    )

def _normal_detail_height_preview_pixels(_settings, width, height):
    values = _normal_detail_compatibility_height_values(width, height)
    if values is None:
        return None
    return [
        (encoded, encoded, encoded, 255)
        for encoded in (
            int(round(max(0.0, min(1.0, float(value))) * 255.0))
            for value in values
        )
    ]


def _normal_detail_export_metadata_state():
    image = (
        bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
        or bpy.data.images.get(NORMAL_DETAIL_IMAGE_NAME)
    )
    return {
        "enabled": image is not None,
        "native_resolution": (
            [int(image.size[0]), int(image.size[1])]
            if image is not None
            else None
        ),
    }

def export_normal_detail_height(
    settings,
    path,
    *,
    active_sessions_synchronized=False,
):
    if not active_sessions_synchronized:
        sync_active_normal_detail_sessions()
    if (
        bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME) is None
        and bpy.data.images.get(NORMAL_DETAIL_IMAGE_NAME) is not None
    ):
        ensure_normal_detail_normal_image(settings, context=bpy.context)
    image = (
        bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
        or bpy.data.images.get(NORMAL_DETAIL_IMAGE_NAME)
    )
    if image is None:
        return None
    width = int(image.size[0])
    height = int(image.size[1])
    values = _normal_detail_compatibility_height_values(
        width,
        height,
        refresh=True,
    )
    _sdf.write_png16_grayscale(path, width, height, values)
    return width, height



def _normal_detail_evaluated_object(obj):
    if obj is None:
        return None
    try:
        depsgraph = bpy.context.evaluated_depsgraph_get()
        return obj.evaluated_get(depsgraph)
    except (AttributeError, ReferenceError, RuntimeError, TypeError):
        return obj


def _normal_detail_uv_polygons(obj, *, use_evaluated=False):
    source = _normal_detail_evaluated_object(obj) if use_evaluated else obj
    mesh = source.data if source is not None else None
    if mesh is None:
        raise ValueError("Head 没有有效网格，无法创建法线细修遮罩。")
    uv_layer = mesh.uv_layers.active
    if uv_layer is None:
        raise ValueError("Head 没有活动 UV，无法创建法线细修遮罩。")
    mesh.calc_loop_triangles()
    return [
        tuple(
            (
                float(uv_layer.data[loop_index].uv.x),
                float(uv_layer.data[loop_index].uv.y),
            )
            for loop_index in triangle.loops
        )
        for triangle in mesh.loop_triangles
    ]


def _normal_detail_uv_islands(obj, *, evaluated=None):
    source = evaluated if evaluated is not None else _normal_detail_evaluated_object(obj)
    mesh = source.data
    uv_layer = mesh.uv_layers.active
    if uv_layer is None:
        raise ValueError("Head needs an active UV map for normal painting.")
    parent = list(range(len(mesh.polygons)))

    def root(index):
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    edge_uses = {}
    for polygon in mesh.polygons:
        loops = tuple(polygon.loop_indices)
        for position, first in enumerate(loops):
            second = loops[(position + 1) % len(loops)]
            vertices = tuple(sorted((
                mesh.loops[first].vertex_index,
                mesh.loops[second].vertex_index,
            )))
            uv_edge = tuple(sorted((
                tuple(round(float(value), 5) for value in uv_layer.data[first].uv),
                tuple(round(float(value), 5) for value in uv_layer.data[second].uv),
            )))
            edge_uses.setdefault((vertices, uv_edge), []).append(polygon.index)
    for polygons in edge_uses.values():
        first = polygons[0]
        for other in polygons[1:]:
            a, b = root(first), root(other)
            if a != b:
                parent[b] = a

    polygon_islands = tuple(root(index) for index in range(len(parent)))
    triangles = {}
    mesh.calc_loop_triangles()
    for triangle in mesh.loop_triangles:
        island = polygon_islands[triangle.polygon_index]
        triangles.setdefault(island, []).append(tuple(
            (float(uv_layer.data[index].uv.x), float(uv_layer.data[index].uv.y))
            for index in triangle.loops
        ))
    return polygon_islands, triangles


def _normal_detail_rasterize_uv_mask(polygons, width, height):
    if _np is None:
        return _detail.rasterize_uv_polygons(polygons, width, height)
    width, height = int(width), int(height)
    mask = _np.zeros((height, width), dtype=_np.bool_)
    for source_polygon in polygons:
        polygon = tuple((float(u), float(v)) for u, v in source_polygon)
        if len(polygon) < 3:
            continue
        first_y = max(0, int(math.floor(min(v for _u, v in polygon) * height - 0.5)))
        last_y = min(height - 1, int(math.ceil(max(v for _u, v in polygon) * height - 0.5)))
        for y in range(first_y, last_y + 1):
            v = (y + 0.5) / height
            intersections = []
            previous_u, previous_v = polygon[-1]
            for current_u, current_v in polygon:
                if (
                    ((previous_v <= v < current_v) or (current_v <= v < previous_v))
                    and abs(current_v - previous_v) > 1.0e-12
                ):
                    factor = (v - previous_v) / (current_v - previous_v)
                    intersections.append(previous_u + (current_u - previous_u) * factor)
                previous_u, previous_v = current_u, current_v
            intersections.sort()
            for pair in range(0, len(intersections) - 1, 2):
                first_x = max(0, int(math.ceil(intersections[pair] * width - 0.5)))
                last_x = min(width - 1, int(math.floor(intersections[pair + 1] * width - 0.5)))
                if last_x >= first_x:
                    mask[y, first_x:last_x + 1] = True
    return mask.reshape(-1)


def _normal_detail_paint_mask_signature(settings):
    mode = str(settings.normal_detail_mask_mode)
    if mode == "WHOLE_HEAD":
        # Whole-head coverage is independent of symmetry and mirror controls.
        return (mode,)
    return (
        mode,
        str(settings.normal_detail_paint_symmetry),
        str(settings.custom_region_json),
        bool(settings.use_custom_region),
        bool(settings.mirror_u),
        round(float(settings.mirror_u_center), 6),
        str(settings.target_mesh.get(_face_bilateral.KEY, '')) if settings.target_mesh else '',
    )


def normal_detail_paint_mask(
    settings, obj, width, height, *,
    hit_polygon_index=None, mirrored_polygon_index=None,
    island_data=None, base_mask=None,
):
    coverage = (
        base_mask if base_mask is not None else _normal_detail_rasterize_uv_mask(
            _normal_detail_uv_polygons(obj, use_evaluated=True),
            width,
            height,
        )
    )
    if settings.normal_detail_mask_mode == "WHOLE_HEAD":
        mask = coverage
    else:
        region = custom_region_points(settings)
        if region is None:
            raise ValueError("黄色区域绘制模式需要有效的封闭伦勃朗曲线。")
        bilateral_regions = _face_bilateral.regions(settings)
        regions = list(bilateral_regions) if bilateral_regions is not None else [tuple(region)]
        if bilateral_regions is None and (settings.mirror_u or settings.normal_detail_paint_symmetry == "SYMMETRIC"):
            center = float(settings.mirror_u_center)
            regions.append(tuple((2.0 * center - u, v) for u, v in region))
        region_mask = _normal_detail_rasterize_uv_mask(regions, width, height)
        mask = (
            _np.asarray(coverage, dtype=_np.bool_) & _np.asarray(region_mask, dtype=_np.bool_)
            if _np is not None else [
                bool(surface) and bool(inside)
                for surface, inside in zip(coverage, region_mask)
            ]
        )
    if hit_polygon_index is None:
        return mask
    polygon_islands, triangles = (
        island_data if island_data is not None else _normal_detail_uv_islands(obj)
    )
    selected = {polygon_islands[int(hit_polygon_index)]}
    if mirrored_polygon_index is not None:
        selected.add(polygon_islands[int(mirrored_polygon_index)])
    island_triangles = [
        triangle for island in selected for triangle in triangles.get(island, ())
    ]
    island_mask = _normal_detail_rasterize_uv_mask(island_triangles, width, height)
    # UV texels shared by another island remain writable. A texture cannot
    # store different normals for the two surfaces: both will display the same
    # edited texel, which is reported in the overlap warning.
    if _np is not None:
        return _np.asarray(mask, dtype=_np.bool_) & _np.asarray(
            island_mask, dtype=_np.bool_
        )
    return [
        bool(allowed) and bool(on_island)
        for allowed, on_island in zip(mask, island_mask)
    ]


def _normal_detail_image_height_values(image):
    width = int(image.size[0])
    height = int(image.size[1])
    if _np is not None:
        pixels = _np.empty(width * height * 4, dtype=_np.float32)
        image.pixels.foreach_get(pixels)
        return pixels[0::4].copy()
    return _detail.rgba_to_height_layer(list(image.pixels), width, height)


def _store_normal_detail_height_cache(image, values):
    size = (int(image.size[0]), int(image.size[1]))
    cached_values = (
        _np.asarray(values, dtype=_np.float32).reshape(-1)
        if _np is not None
        else values
    )
    _normal_detail_height_cache[image.name] = {
        "size": size,
        "values": cached_values,
    }
    return cached_values


def _normal_detail_cached_height_values(image, refresh=False):
    if image is None:
        raise ValueError("法线细修高度图尚未初始化。请重新点击开始法线细修。")
    size = (int(image.size[0]), int(image.size[1]))
    cached = _normal_detail_height_cache.get(image.name)
    if refresh or cached is None or tuple(cached.get("size", ())) != size:
        return _store_normal_detail_height_cache(
            image,
            _normal_detail_image_height_values(image),
        )
    return cached["values"]

def _set_normal_detail_image_height_values(image, values):
    if _np is not None:
        height = _np.clip(_np.asarray(values, dtype=_np.float32).reshape(-1), 0.0, 1.0)
        rgba = _np.empty(height.size * 4, dtype=_np.float32)
        rgba[0::4] = height
        rgba[1::4] = height
        rgba[2::4] = height
        rgba[3::4] = 1.0
    else:
        rgba = _detail.height_layer_to_rgba(values)
    image.pixels.foreach_set(rgba)
    image.update()
    _store_normal_detail_height_cache(image, values)


def _normal_detail_clipped_bounds(bounds, width, height):
    if bounds is None:
        return None
    x0, y0, x1, y1 = (int(value) for value in bounds)
    x0 = max(0, min(width, x0))
    y0 = max(0, min(height, y0))
    x1 = max(x0, min(width, x1))
    y1 = max(y0, min(height, y1))
    return None if x0 >= x1 or y0 >= y1 else (x0, y0, x1, y1)


def _normal_detail_image_height_region(image, bounds):
    width = int(image.size[0])
    height = int(image.size[1])
    clipped = _normal_detail_clipped_bounds(bounds, width, height)
    if clipped is None:
        empty = _np.empty(0, dtype=_np.float32) if _np is not None else []
        return None, empty
    x0, y0, x1, y1 = clipped
    row_width = x1 - x0
    if _np is not None:
        values = _np.empty(row_width * (y1 - y0), dtype=_np.float32)
    else:
        values = [0.0] * (row_width * (y1 - y0))
    for y in range(y0, y1):
        start = (y * width + x0) * 4
        end = (y * width + x1) * 4
        rgba = image.pixels[start:end]
        row = rgba[0::4]
        offset = (y - y0) * row_width
        if _np is not None:
            values[offset:offset + row_width] = row
        else:
            values[offset:offset + row_width] = list(row)
    return clipped, values


def _coalesce_normal_detail_spans(spans, width, height):
    by_row = {}
    for y, x0, x1 in spans:
        y = int(y)
        x0 = max(0, min(width, int(x0)))
        x1 = max(x0, min(width, int(x1)))
        if 0 <= y < height and x0 < x1:
            by_row.setdefault(y, []).append((x0, x1))
    merged = []
    for y, row_spans in by_row.items():
        row_spans.sort()
        start, end = row_spans[0]
        for next_start, next_end in row_spans[1:]:
            if next_start <= end:
                end = max(end, next_end)
            else:
                merged.append((y, start, end))
                start, end = next_start, next_end
        merged.append((y, start, end))
    return merged


def _set_normal_detail_image_height_spans(image, values, spans):
    width = int(image.size[0])
    height = int(image.size[1])
    for y, x0, x1 in _coalesce_normal_detail_spans(spans, width, height):
        rgba = []
        for x in range(x0, x1):
            value = float(values[y * width + x])
            rgba.extend((value, value, value, 1.0))
        start = (y * width + x0) * 4
        end = (y * width + x1) * 4
        image.pixels[start:end] = rgba
    image.update()


def sync_normal_detail_paint_stroke(
    context,
    settings,
    obj,
    image,
    previous_values,
    mask,
    dirty_bounds=None,
):
    width = int(image.size[0])
    height = int(image.size[1])
    previous = (
        _np.asarray(previous_values, dtype=_np.float32).reshape(-1)
        if _np is not None
        else previous_values
    )
    current = previous
    spans = []
    valid_changed = []
    image_changed = False

    if dirty_bounds is None:
        sampled = _normal_detail_image_height_values(image)
        if _np is not None:
            sampled = _np.asarray(sampled, dtype=_np.float32)
            allowed = _np.asarray(mask, dtype=_np.bool_)
            delta = _np.abs(sampled - previous) > 1.0e-7
            image_changed = bool(_np.any(delta))
            valid = delta & allowed
            valid_changed = _np.flatnonzero(valid)
            current[valid] = sampled[valid]
            changed_rows = _np.flatnonzero(delta.reshape(height, width).any(axis=1))
            spans.extend((int(y), 0, width) for y in changed_rows)
        else:
            for index, sampled_value in enumerate(sampled):
                if abs(float(sampled_value) - float(previous[index])) <= 1.0e-7:
                    continue
                image_changed = True
                if mask[index]:
                    current[index] = sampled_value
                    valid_changed.append(index)
            if image_changed:
                spans.extend((y, 0, width) for y in range(height))
    else:
        clipped, sampled = _normal_detail_image_height_region(image, dirty_bounds)
        if clipped is None:
            return previous_values
        x0, y0, x1, y1 = clipped
        row_width = x1 - x0
        if _np is not None:
            sampled = _np.asarray(sampled, dtype=_np.float32).reshape(y1 - y0, row_width)
            current_2d = current.reshape(height, width)
            previous_roi = current_2d[y0:y1, x0:x1]
            allowed_roi = _np.asarray(mask, dtype=_np.bool_).reshape(height, width)[y0:y1, x0:x1]
            delta = _np.abs(sampled - previous_roi) > 1.0e-7
            image_changed = bool(_np.any(delta))
            valid = delta & allowed_roi
            local_y, local_x = _np.nonzero(valid)
            previous_roi[valid] = sampled[valid]
            valid_changed = (local_y + y0) * width + (local_x + x0)
            changed_rows = _np.flatnonzero(delta.any(axis=1))
            spans.extend((int(y + y0), x0, x1) for y in changed_rows)
        else:
            for y in range(y0, y1):
                row_changed = False
                for x in range(x0, x1):
                    region_index = (y - y0) * row_width + (x - x0)
                    index = y * width + x
                    sampled_value = float(sampled[region_index])
                    if abs(sampled_value - float(previous[index])) <= 1.0e-7:
                        continue
                    image_changed = True
                    row_changed = True
                    if mask[index]:
                        current[index] = sampled_value
                        valid_changed.append(index)
                if row_changed:
                    spans.append((y, x0, x1))

    if not image_changed:
        return previous_values

    if settings.mirror_u:
        center = float(settings.mirror_u_center)
        if _np is not None and len(valid_changed):
            indices = _np.asarray(valid_changed, dtype=_np.int64)
            y = indices // width
            x = indices - y * width
            u = (x.astype(_np.float32) + 0.5) / width
            mirror_x = _np.rint((2.0 * center - u) * width - 0.5).astype(_np.int64)
            valid = (mirror_x >= 0) & (mirror_x < width)
            mirror_indices = y[valid] * width + mirror_x[valid]
            source_indices = indices[valid]
            if len(mirror_indices):
                allowed = _np.asarray(mask, dtype=_np.bool_)[mirror_indices]
                mirror_indices = mirror_indices[allowed]
                source_indices = source_indices[allowed]
                current[mirror_indices] = current[source_indices]
                spans.extend(
                    (int(index // width), int(index % width), int(index % width) + 1)
                    for index in mirror_indices
                )
        else:
            for index in valid_changed:
                y, x = divmod(int(index), width)
                u = (x + 0.5) / width
                mirror_x = int(round((2.0 * center - u) * width - 0.5))
                if 0 <= mirror_x < width:
                    mirror_index = y * width + mirror_x
                    if mask[mirror_index]:
                        current[mirror_index] = current[index]
                        spans.append((y, mirror_x, mirror_x + 1))

    _set_normal_detail_image_height_spans(image, current, spans)
    _store_normal_detail_height_cache(image, current)
    if not len(valid_changed):
        return previous_values

    context.scene["nose_normal_detail_revision"] = (
        int(context.scene.get("nose_normal_detail_revision", 0)) + 1
    )
    schedule_sdf_preview_refresh(
        context.scene,
        rebuild_patch=False,
        interactive=True,
    )
    return current

def _set_normal_detail_paint_canvas(context, obj, image):
    material = obj.active_material
    if material is None:
        preview_image = bpy.data.images.get("Nose_Normal_UE_Toon_SDF_Preview")
        if preview_image is not None:
            material = sdf_preview_material_for_image(preview_image, active_uv_map_name(obj))
            assign_preview_material(context, obj, material)
    if material is None:
        material = bpy.data.materials.new("Nose Normal Detail Paint Canvas")
        material.use_nodes = True
        obj.data.materials.append(material)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    texture = nodes.get(NORMAL_DETAIL_TEXTURE_NODE_NAME)
    if texture is None:
        texture = nodes.new("ShaderNodeTexImage")
        texture.name = NORMAL_DETAIL_TEXTURE_NODE_NAME
        texture.label = "Normal Detail Height Canvas"
    texture.image = image
    for node in nodes:
        node.select = False
    texture.select = True
    nodes.active = texture
    paint = context.scene.tool_settings.image_paint
    paint.mode = "IMAGE"
    paint.canvas = image


def _normal_detail_session_key(window):
    return int(window.as_pointer()) if window is not None else 0


def _normal_detail_id_is_live(value, collection):
    if value is None:
        return False
    try:
        return bool(value.as_pointer()) and collection.get(value.name) is value
    except (ReferenceError, RuntimeError):
        return False


def _normal_detail_session_owner_is_live(operator, record=None):
    try:
        scene = getattr(operator, "_scene", None)
        if not _normal_detail_id_is_live(scene, bpy.data.scenes):
            return False
        target = getattr(operator, "_session_target", None)
        if target is None:
            target = getattr(operator, "_obj", None)
        if target is not None and not _normal_detail_id_is_live(target, bpy.data.objects):
            return False
        window = record.get("window") if isinstance(record, dict) else None
        if window is not None:
            pointer = window.as_pointer()
            if window.scene is not scene:
                return False
            manager = getattr(bpy.context, "window_manager", None)
            if not any(candidate.as_pointer() == pointer for candidate in getattr(manager, "windows", ())):
                return False
        return True
    except (ReferenceError, RuntimeError):
        return False


def _discard_stale_normal_detail_session(key, record, *, preserve_images=True):
    # Detach first, so draw callbacks cannot rediscover the retiring session.
    # Never finish against the current Scene as a fallback for its old owner.
    if _normal_detail_paint_sessions.get(key) is record:
        _normal_detail_paint_sessions.pop(key, None)
    if not isinstance(record, dict):
        return
    record["live"] = False
    operator = record.get("operator")
    errors = record.setdefault("cleanup_errors", [])

    def attempt(label, callback):
        try:
            return callback()
        except (ReferenceError, RuntimeError, ValueError) as exc:
            errors.append(label + ": " + str(exc))
            print("Normal detail stale session cleanup:", errors[-1])
            return None

    def remove_timer(owner):
        timer = getattr(owner, "_timer", None)
        if timer is not None:
            try:
                bpy.context.window_manager.event_timer_remove(timer)
            finally:
                owner._timer = None

    try:
        if operator is None:
            return
        operator._normal_detail_session_live = False
        operator._finish_completed = True
        operator._stroke_active = False
        operator._gpu_sdf_preview_pending = False
        operator._detail_undo_journal = None
        operator._brush_shelf_state = None
        session = getattr(operator, "_gpu_session", None)
        if session is not None:
            # Deleting a Scene need not delete its Image IDs. Preserve pending
            # pixels in the original surviving images only; never recreate an
            # old ID in a new file. Failure is reported, not silently discarded.
            if preserve_images:
                for field, is_freeze in (("image", False), ("freeze_image", True)):
                    image = getattr(session, field, None)
                    if not _normal_detail_id_is_live(image, bpy.data.images):
                        continue
                    def preserve(image=image, is_freeze=is_freeze):
                        if is_freeze:
                            values = _gpu_paint.readback_freeze_for_sync(session)
                            _set_normal_detail_image_height_values(image, values)
                        else:
                            values = _gpu_paint.readback_for_export(session=session)
                            _set_normal_detail_image_rgba_values(image, values)
                        image.use_fake_user = True
                        image.pack()
                    attempt("preserve " + field, preserve)
            attempt("paint GPU", lambda: _gpu_paint.end_session(session, sync=False))
            operator._gpu_session = None
        elif preserve_images:
            image = getattr(operator, "_image", None)
            values = getattr(operator, "_previous_values", None)
            if _normal_detail_id_is_live(image, bpy.data.images) and values is not None:
                def preserve_cpu():
                    _set_normal_detail_image_height_values(image, values)
                    image.use_fake_user = True
                    image.pack()
                attempt("CPU image", preserve_cpu)
        shadow_module = globals().get("_live_shadow")
        if shadow_module is not None:
            from . import nose_toon_normal_baker_live_eye as live_eye
            for shadow in set(getattr(operator, "_live_shadow_sessions", {}).values()):
                attempt("eye GPU", lambda shadow=shadow: live_eye.close(shadow, preserve=False))
            attempt("shadow GPU", lambda: shadow_module.close(operator, preserve=False))
        compose_module = globals().get("_live_compose")
        if compose_module is not None:
            attempt("compose GPU", lambda: compose_module.close(getattr(operator, "_live_compose_session", None)))
            operator._live_compose_session = None
        if getattr(operator, "_gpu_sdf_session", None) is not None:
            attempt("SDF GPU", operator._release_gpu_sdf_session)
    except (ReferenceError, RuntimeError) as exc:
        # The modal Operator wrapper itself can already have been destroyed.
        errors.append("operator RNA: " + str(exc))
        print("Normal detail stale session cleanup:", errors[-1])
    finally:
        if operator is not None:
            # Independent cleanup must run even if a GPU/image release failed.
            attempt("modal timer", lambda: remove_timer(operator))
            def clear_owner_references():
                scene = getattr(operator, "_scene", None)
                groom_module = globals().get("_groom")
                groom = getattr(groom_module, "_ACTIVE", None)
                if groom is not None and getattr(groom, "_scene", None) is scene:
                    if _normal_detail_id_is_live(scene, bpy.data.scenes):
                        # Groom saves the already-hidden custom-tip cursor; undo
                        # that layer first, then restore the normal tip below.
                        attempt("groom native cursor", lambda: groom_module._restore_native_cursor(groom))
                    attempt("groom timer", lambda: remove_timer(groom))
                    groom._stroke = False
                    groom_module._ACTIVE = None
                if _normal_detail_id_is_live(scene, bpy.data.scenes):
                    scene["nose_normal_groom_active"] = False
                    restore_cursor = getattr(groom_module, "_restore_tip_cursor", None)
                    if restore_cursor is not None:
                        attempt("native cursor", lambda: restore_cursor(operator))
                    scene["nose_normal_detail_paint_active"] = False
                operator._evaluated_obj = None
                operator._evaluated_inverse = None
                operator._scene = None
                operator._obj = None
                operator._session_target = None
            attempt("owner references", clear_owner_references)


def _prune_stale_normal_detail_paint_sessions():
    operators = []
    seen = set()
    for key, record in tuple(_normal_detail_paint_sessions.items()):
        operator = record.get("operator") if isinstance(record, dict) else None
        live = record.get("live") if isinstance(record, dict) else False
        try:
            operator_live = getattr(operator, "_normal_detail_session_live", False)
        except ReferenceError:
            operator_live = False
        if operator is None or not live or not operator_live or not _normal_detail_session_owner_is_live(operator, record):
            _discard_stale_normal_detail_session(key, record)
            continue
        identity = id(operator)
        if identity in seen:
            _normal_detail_paint_sessions.pop(key, None)
            continue
        seen.add(identity)
        operators.append(operator)
    if not operators:
        shelf = globals().get("_brush_shelf")
        if shelf is not None and shelf._HANDLE is not None:
            # Scene deletion/switching uses stale-session cleanup rather than
            # the regular finish operator. Retire its local UI as well.
            shelf.shutdown()
    return tuple(operators)


def _active_normal_detail_paint_operator(window=None):
    operators = _prune_stale_normal_detail_paint_sessions()
    if window is not None:
        records = (_normal_detail_paint_sessions.get(_normal_detail_session_key(window)),)
        for record in records:
            if isinstance(record, dict):
                return record.get("operator")
        return None
    return operators[0] if operators else None


def _active_gpu_normal_detail_operators():
    for operator in _prune_stale_normal_detail_paint_sessions():
        if (
            getattr(operator, "_runtime_backend", "") == "GPU_COMPUTE"
            and getattr(operator, "_gpu_session", None) is not None
        ):
            yield operator


def _clear_active_gpu_normal_sessions(context):
    operators = _prune_stale_normal_detail_paint_sessions()
    if len(operators) > 1:
        return "CONFLICT"
    outcome = "NONE"
    for operator in operators:
        if (
            getattr(operator, "_runtime_backend", "") != "GPU_COMPUTE"
            or getattr(operator, "_gpu_session", None) is None
        ):
            continue
        try:
            operator._gpu_session.clear_canonical()
        except _gpu_paint.GPUNormalPaintError as exc:
            if operator._handle_gpu_failure(context, exc):
                outcome = "FALLBACK"
                continue
            operator._finish(context)
            return "FAILED"
        operator._gpu_dirty_bounds = (
            0,
            0,
            operator._gpu_session.width,
            operator._gpu_session.height,
        )
        operator._stroke_dirty_bounds = operator._gpu_dirty_bounds
        if operator._normal_image is not None:
            _store_normal_detail_normal_cache(
                operator._normal_image,
                _gpu_paint.neutral_normal_rgba(
                    operator._gpu_session.width * operator._gpu_session.height
                ),
            )
        if outcome == "NONE":
            outcome = "CLEARED"
    return outcome


def _clear_active_gpu_freeze_sessions(context):
    operators = _prune_stale_normal_detail_paint_sessions()
    if len(operators) > 1:
        return "CONFLICT"
    outcome = "NONE"
    for operator in operators:
        if (
            getattr(operator, "_runtime_backend", "") != "GPU_COMPUTE"
            or getattr(operator, "_gpu_session", None) is None
        ):
            continue
        try:
            operator._gpu_session.clear_freeze()
        except _gpu_paint.GPUNormalPaintError as exc:
            if operator._handle_gpu_failure(context, exc):
                outcome = "FALLBACK"
                continue
            operator._finish(context)
            return "FAILED"
        operator._freeze_dirty = True
        operator._freeze_enabled = False
        operator._active_height_mask_cache = None
        if outcome == "NONE":
            outcome = "CLEARED"
    return outcome


def sync_active_normal_detail_sessions():
    synchronized = 0
    for operator in _prune_stale_normal_detail_paint_sessions():
        synchronize = getattr(operator, "_sync_for_persistence", None)
        if synchronize is None:
            if (
                getattr(operator, "_runtime_backend", "") == "GPU_COMPUTE"
                and getattr(operator, "_gpu_session", None) is not None
            ):
                operator._sync_gpu_for_export()
                synchronized += 1
            continue
        if synchronize(pack=True) is not False:
            synchronized += 1
    return synchronized


def sync_active_normal_detail_gpu_sessions():
    return sync_active_normal_detail_sessions()


@persistent
def nose_normal_detail_save_pre_handler(_unused):
    sync_active_normal_detail_sessions()


@persistent
def nose_normal_detail_load_pre_handler(*_unused):
    # The old IDs and GPU context still exist here. Release before Blender
    # invalidates them; load_post pruning is a defensive fallback only.
    for key, record in tuple(_normal_detail_paint_sessions.items()):
        _discard_stale_normal_detail_session(key, record)
    shelf = globals().get("_brush_shelf")
    if shelf is not None:
        shelf.shutdown()
    auxiliary=globals().get('_auxiliary_normal')
    if auxiliary is not None:auxiliary.clear_cache()


@persistent
def nose_normal_detail_load_post_handler(*_unused):
    for key, record in tuple(_normal_detail_paint_sessions.items()):
        _discard_stale_normal_detail_session(key, record, preserve_images=False)
    _normal_detail_surface_gradient_cache.clear()
    if bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME) is not None:
        return
    legacy = bpy.data.images.get(NORMAL_DETAIL_IMAGE_NAME)
    if legacy is None:
        return
    for scene in bpy.data.scenes:
        settings = getattr(scene, "nose_toon_normal_settings", None)
        if settings is None:
            continue
        try:
            ensure_normal_detail_normal_image(
                settings,
                context=bpy.context,
                defer_if_surface_unavailable=True,
            )
        except (AttributeError, RuntimeError, ValueError) as exc:
            message = f"Direct normal migration deferred: {exc}"
            settings.normal_detail_gpu_status = message
            scene["nose_normal_detail_migration_warning"] = message
            continue
        scene.pop("nose_normal_detail_migration_warning", None)
        break


def _remove_handler_by_stable_identity(collection, handler):
    module_name = getattr(handler, "__module__", "")
    function_name = getattr(handler, "__name__", "")
    for existing in tuple(collection):
        if (
            getattr(existing, "__module__", "") == module_name
            and getattr(existing, "__name__", "") == function_name
        ):
            collection.remove(existing)


def _normal_detail_view3d_areas(window):
    if window is None or window.screen is None:
        return []
    return sorted(
        (area for area in window.screen.areas if area.type == "VIEW_3D"),
        key=lambda area: (area.x, area.y),
    )



def _normal_detail_resolve_paint_areas(areas, pointers):
    areas = tuple(area for area in (areas or ()) if getattr(area, "type", "VIEW_3D") == "VIEW_3D")
    if not areas:
        return ()
    pointer_values = tuple(int(value) for value in (pointers or ()))
    by_pointer = {int(area.as_pointer()): area for area in areas}
    resolved = tuple(by_pointer[pointer] for pointer in pointer_values if pointer in by_pointer)
    if resolved:
        return resolved
    return (areas[0],)


def _normal_detail_changed_pixels_near_uv(before_values, after_values, width, height, center_uv, radius):
    if center_uv is None:
        return 0
    width = int(width)
    height = int(height)
    if width <= 0 or height <= 0:
        return 0
    center_x = float(center_uv[0]) * max(1, width - 1)
    center_y = float(center_uv[1]) * max(1, height - 1)
    extent = max(0.5, float(radius))
    x0 = max(0, int(math.floor(center_x - extent)))
    x1 = min(width, int(math.ceil(center_x + extent)) + 1)
    y0 = max(0, int(math.floor(center_y - extent)))
    y1 = min(height, int(math.ceil(center_y + extent)) + 1)
    if x0 >= x1 or y0 >= y1:
        return 0
    if _np is not None:
        before = _np.asarray(before_values, dtype=_np.float32).reshape(height, width)
        after = _np.asarray(after_values, dtype=_np.float32).reshape(height, width)
        delta = _np.abs(after[y0:y1, x0:x1] - before[y0:y1, x0:x1])
        return int(_np.count_nonzero(delta > 1.0e-7))
    count = 0
    for y in range(y0, y1):
        row = y * width
        for x in range(x0, x1):
            index = row + x
            if abs(float(after_values[index]) - float(before_values[index])) > 1.0e-7:
                count += 1
    return count

def _normal_detail_window_region(area):
    return next((region for region in area.regions if region.type == "WINDOW"), None)


def _event_inside_window_region(event, area):
    if area is None:
        return False
    for region in area.regions:
        if region.type == "WINDOW" or region.width <= 0 or region.height <= 0:
            continue
        if (
            region.x <= event.mouse_x < region.x + region.width
            and region.y <= event.mouse_y < region.y + region.height
        ):
            return False
    region = _normal_detail_window_region(area)
    return (
        region is not None
        and region.x <= event.mouse_x < region.x + region.width
        and region.y <= event.mouse_y < region.y + region.height
    )


def _normal_detail_uv_face_triangles(obj):
    mesh = obj.data if obj is not None else None
    uv_layer = mesh.uv_layers.active if mesh is not None else None
    if mesh is None or uv_layer is None:
        return {}
    mesh.calc_loop_triangles()
    result = {}
    for triangle in mesh.loop_triangles:
        coordinates = []
        uvs = []
        for loop_index in triangle.loops:
            loop = mesh.loops[loop_index]
            coordinates.append(Vector(mesh.vertices[loop.vertex_index].co))
            uv = uv_layer.data[loop_index].uv
            uvs.append((float(uv.x), float(uv.y)))
        result.setdefault(int(triangle.polygon_index), []).append(
            (tuple(coordinates), tuple(uvs))
        )
    return result


# ``Object.ray_cast`` is convenient but Blender rebuilds/dispatches through
# the evaluated object wrapper on every call.  Dense meshes expose that CPU
# overhead because a mouse move can issue up to 32 interpolated samples.  A
# session-local BVH keeps the exact evaluated triangle geometry and makes the
# hit test independent of repeated RNA/depsgraph dispatch.  Entries are keyed
# by evaluated mesh pointer and topology; a changed evaluated mesh receives a
# new key automatically.
_NORMAL_DETAIL_BVH_CACHE = {}


def _normal_detail_cached_bvh(evaluated, depsgraph=None):
    if _NormalDetailBVHTree is None or evaluated is None:
        return None
    mesh = getattr(evaluated, "data", None)
    if mesh is None:
        return None
    try:
        mesh_pointer = int(mesh.as_pointer())
        key = (
            mesh_pointer,
            int(len(mesh.vertices)),
            int(len(mesh.polygons)),
        )
    except (AttributeError, RuntimeError, TypeError):
        return None
    cached = _NORMAL_DETAIL_BVH_CACHE.get(key)
    if cached is not None:
        return cached
    if depsgraph is None:
        try:
            depsgraph = bpy.context.evaluated_depsgraph_get()
        except (AttributeError, RuntimeError):
            depsgraph = None
    try:
        bvh = _NormalDetailBVHTree.FromObject(evaluated, depsgraph)
    except (AttributeError, RuntimeError, TypeError, ValueError):
        return None
    cached = bvh
    # Keep only a few recent evaluated meshes; animated/modifier-heavy files
    # can otherwise retain every transient depsgraph mesh for the session.
    if len(_NORMAL_DETAIL_BVH_CACHE) >= 4:
        _NORMAL_DETAIL_BVH_CACHE.pop(next(iter(_NORMAL_DETAIL_BVH_CACHE)))
    _NORMAL_DETAIL_BVH_CACHE[key] = cached
    return cached


def _normal_detail_hit_uv(hit_location, triangles):
    point = Vector(hit_location)
    closest = None
    closest_score = float("inf")
    for coordinates, uvs in triangles:
        a, b, c = coordinates
        edge0 = b - a
        edge1 = c - a
        relative = point - a
        dot00 = edge0.dot(edge0)
        dot01 = edge0.dot(edge1)
        dot11 = edge1.dot(edge1)
        dot20 = relative.dot(edge0)
        dot21 = relative.dot(edge1)
        denominator = dot00 * dot11 - dot01 * dot01
        if abs(denominator) <= 1.0e-12:
            continue
        weight_b = (dot11 * dot20 - dot01 * dot21) / denominator
        weight_c = (dot00 * dot21 - dot01 * dot20) / denominator
        weight_a = 1.0 - weight_b - weight_c
        score = max(-weight_a, -weight_b, -weight_c, 0.0)
        uv = (
            weight_a * uvs[0][0] + weight_b * uvs[1][0] + weight_c * uvs[2][0],
            weight_a * uvs[0][1] + weight_b * uvs[1][1] + weight_c * uvs[2][1],
        )
        if score <= 1.0e-4:
            return uv
        if score < closest_score:
            closest_score = score
            closest = uv
    return closest if closest_score <= 0.05 else None


def _normal_detail_raycast_uv_on_evaluated(
    evaluated,
    inverse,
    origin_world,
    direction_world,
    face_triangles,
    depsgraph=None,
):
    if evaluated is None or inverse is None:
        return None
    origin_local = inverse @ origin_world
    direction_local = inverse.to_3x3() @ direction_world
    if direction_local.length_squared <= 1.0e-12:
        return None
    direction_local.normalize()
    hit = False
    location = None
    polygon_index = -1
    cached = _normal_detail_cached_bvh(evaluated, depsgraph)
    if cached is not None:
        bvh = cached
        try:
            location, _normal, triangle_index, _distance = bvh.ray_cast(
                origin_local,
                direction_local,
                1.0e6,
            )
            hit = triangle_index is not None and int(triangle_index) >= 0
            # BVHTree.FromObject returns the source polygon index (not the
            # loop-triangle ordinal), matching Object.ray_cast semantics.
            if hit:
                polygon_index = int(triangle_index)
            else:
                hit = False
        except (AttributeError, RuntimeError, TypeError, ValueError):
            hit = False
    if not hit:
        # Preserve Blender's native path as a correctness fallback for unusual
        # evaluated meshes (geometry nodes can expose no usable triangle map).
        hit, location, _normal, polygon_index = evaluated.ray_cast(
            origin_local,
            direction_local,
            distance=1.0e6,
        )
    if not hit:
        return None
    uv = _normal_detail_hit_uv(
        location,
        face_triangles.get(int(polygon_index), ()),
    )
    if uv is None:
        return None
    return uv, Vector(location), int(polygon_index)


def _normal_detail_triangle_texel_scale(screen_points, uvs, width, height):
    """Largest local texels/screen-pixel scale; screen clipping enforces the cursor."""
    p0, p1, p2 = screen_points
    sx1, sy1 = float(p1[0] - p0[0]), float(p1[1] - p0[1])
    sx2, sy2 = float(p2[0] - p0[0]), float(p2[1] - p0[1])
    screen_det = sx1 * sy2 - sx2 * sy1
    if abs(screen_det) < 1.0e-8:
        return None
    u0, u1, u2 = uvs
    du1 = (float(u1[0]) - float(u0[0])) * max(1, width - 1)
    dv1 = (float(u1[1]) - float(u0[1])) * max(1, height - 1)
    du2 = (float(u2[0]) - float(u0[0])) * max(1, width - 1)
    dv2 = (float(u2[1]) - float(u0[1])) * max(1, height - 1)
    j00 = (du1 * sy2 - du2 * sy1) / screen_det
    j01 = (du2 * sx1 - du1 * sx2) / screen_det
    j10 = (dv1 * sy2 - dv2 * sy1) / screen_det
    j11 = (dv2 * sx1 - dv1 * sx2) / screen_det
    trace = j00*j00 + j01*j01 + j10*j10 + j11*j11
    det = j00*j11 - j01*j10
    sigma_max_sq = 0.5 * (trace + math.sqrt(max(0.0, trace*trace - 4.0*det*det)))
    if sigma_max_sq <= 1.0e-12:
        return None
    sigma_max = math.sqrt(sigma_max_sq)
    return sigma_max if sigma_max > 1.0e-6 and math.isfinite(sigma_max) else None


def _normal_detail_surface_position_layers(face_triangles, width, height):
    """Rasterize the first two distinct 3D owners for every UV texel.

    Mirrored/overlapping UVs commonly have two surface owners. Keeping both
    layers lets the GPU accept the cursor on either visible surface without a
    full-resolution position-map rebuild when a stroke crosses a UV seam.
    """
    if _np is None:
        raise ValueError("NumPy is required for screen-accurate normal painting.")
    width, height = int(width), int(height)
    primary = _np.zeros((height, width, 4), dtype=_np.float32)
    secondary = _np.zeros_like(primary)
    ambiguity = _np.zeros((height, width), dtype=_np.bool_)
    overflow = _np.zeros_like(ambiguity)
    tolerance = 1.0e-4
    for triangles in face_triangles.values():
        for coordinates, uvs in triangles:
            uv = _np.asarray(uvs, dtype=_np.float64)
            xyz = _np.asarray([tuple(vertex) for vertex in coordinates], dtype=_np.float64)
            denominator = (
                (uv[1, 1] - uv[2, 1]) * (uv[0, 0] - uv[2, 0])
                + (uv[2, 0] - uv[1, 0]) * (uv[0, 1] - uv[2, 1])
            )
            if abs(denominator) <= 1.0e-12:
                continue
            x0 = max(0, int(math.floor(float(_np.min(uv[:, 0])) * width - 0.5)))
            x1 = min(width, int(math.ceil(float(_np.max(uv[:, 0])) * width + 0.5)))
            y0 = max(0, int(math.floor(float(_np.min(uv[:, 1])) * height - 0.5)))
            y1 = min(height, int(math.ceil(float(_np.max(uv[:, 1])) * height + 0.5)))
            if x0 >= x1 or y0 >= y1:
                continue
            py, px = _np.mgrid[y0:y1, x0:x1]
            u = (px + 0.5) / width
            v = (py + 0.5) / height
            a = (
                (uv[1, 1] - uv[2, 1]) * (u - uv[2, 0])
                + (uv[2, 0] - uv[1, 0]) * (v - uv[2, 1])
            ) / denominator
            b = (
                (uv[2, 1] - uv[0, 1]) * (u - uv[2, 0])
                + (uv[0, 0] - uv[2, 0]) * (v - uv[2, 1])
            ) / denominator
            c = 1.0 - a - b
            inside = (a >= -1.0e-6) & (b >= -1.0e-6) & (c >= -1.0e-6)
            if not _np.any(inside):
                continue
            world = a[..., None] * xyz[0] + b[..., None] * xyz[1] + c[..., None] * xyz[2]
            first = primary[y0:y1, x0:x1]
            second = secondary[y0:y1, x0:x1]
            first_present = first[..., 3] > 0.5
            distinct_first = inside & first_present & (
                _np.max(_np.abs(first[..., :3] - world), axis=2) > tolerance
            )
            second_present = second[..., 3] > 0.5
            distinct_second = distinct_first & second_present & (
                _np.max(_np.abs(second[..., :3] - world), axis=2) > tolerance
            )
            fresh_first = inside & ~first_present
            first[fresh_first, :3] = world[fresh_first]
            first[fresh_first, 3] = 1.0
            fresh_second = distinct_first & ~second_present
            second[fresh_second, :3] = world[fresh_second]
            second[fresh_second, 3] = 1.0
            ambiguity[y0:y1, x0:x1] |= distinct_first
            overflow[y0:y1, x0:x1] |= distinct_second
    return primary, secondary, ambiguity, overflow


def _normal_detail_surface_position_map(face_triangles, width, height):
    """Rasterize UV texels to evaluated local-space positions once per session."""
    primary, _secondary, ambiguity, _overflow = _normal_detail_surface_position_layers(
        face_triangles, width, height
    )
    positions = primary.copy()
    positions[ambiguity, 3] = -1.0
    return positions

def _normal_detail_island_surface_position_map(
    face_triangles, polygon_islands, selected_islands, width, height,
    *, base_positions=None, ambiguity=None,
):
    """Map shared UV texels to the island hit by the brush, not another face.

    When the whole-mesh map and its ambiguity mask are supplied, only the
    ambiguous texels are re-rasterized. The former implementation rebuilt a
    complete 2K/4K map on every UV-island change, which made an otherwise
    sub-millisecond GPU stroke stall for roughly a second.
    """
    selected = set(selected_islands)
    active_faces = {
        polygon_index: triangles
        for polygon_index, triangles in face_triangles.items()
        if polygon_islands[int(polygon_index)] in selected
    }
    if _np is None or base_positions is None or ambiguity is None:
        return _normal_detail_surface_position_map(active_faces, width, height)

    width, height = int(width), int(height)
    base = _np.asarray(base_positions, dtype=_np.float32)
    ambiguous = _np.asarray(ambiguity, dtype=_np.bool_)
    if base.shape != (height, width, 4) or ambiguous.shape != (height, width):
        return _normal_detail_surface_position_map(active_faces, width, height)

    positions = base.copy()
    positions[ambiguous, 3] = -1.0
    for triangles in active_faces.values():
        for coordinates, uvs in triangles:
            uv = _np.asarray(uvs, dtype=_np.float64)
            xyz = _np.asarray(coordinates, dtype=_np.float64)
            px = uv[:, 0] * width - 0.5
            py = uv[:, 1] * height - 0.5
            x0 = max(0, int(math.floor(float(_np.min(px)))))
            x1 = min(width, int(math.ceil(float(_np.max(px)))) + 1)
            y0 = max(0, int(math.floor(float(_np.min(py)))))
            y1 = min(height, int(math.ceil(float(_np.max(py)))) + 1)
            if x0 >= x1 or y0 >= y1:
                continue
            local_y, local_x = _np.nonzero(ambiguous[y0:y1, x0:x1])
            if not len(local_x):
                continue
            x = local_x.astype(_np.float64) + x0 + 0.5
            y = local_y.astype(_np.float64) + y0 + 0.5
            denominator = (
                (uv[1, 1] - uv[2, 1]) * (uv[0, 0] - uv[2, 0])
                + (uv[2, 0] - uv[1, 0]) * (uv[0, 1] - uv[2, 1])
            )
            if abs(float(denominator)) <= 1.0e-12:
                continue
            u = x / width
            v = y / height
            a = (
                (uv[1, 1] - uv[2, 1]) * (u - uv[2, 0])
                + (uv[2, 0] - uv[1, 0]) * (v - uv[2, 1])
            ) / denominator
            b = (
                (uv[2, 1] - uv[0, 1]) * (u - uv[2, 0])
                + (uv[0, 0] - uv[2, 0]) * (v - uv[2, 1])
            ) / denominator
            c = 1.0 - a - b
            inside = (a >= -1.0e-6) & (b >= -1.0e-6) & (c >= -1.0e-6)
            if not _np.any(inside):
                continue
            world = (
                a[:, None] * xyz[0]
                + b[:, None] * xyz[1]
                + c[:, None] * xyz[2]
            )
            target_y = local_y[inside] + y0
            target_x = local_x[inside] + x0
            positions[target_y, target_x, :3] = world[inside]
            positions[target_y, target_x, 3] = 1.0
    return positions


def _normal_detail_brush_regions_have_ambiguity(ambiguity, brush_regions):
    """Return whether any conservative brush ROI contains shared UV texels."""
    if _np is None or ambiguity is None or not brush_regions:
        return True
    values = _np.asarray(ambiguity, dtype=_np.bool_)
    if values.ndim != 2:
        return True
    height, width = values.shape
    for center_uv, radius in brush_regions:
        center_x = float(center_uv[0]) * width
        center_y = float(center_uv[1]) * height
        pad = max(0.5, float(radius)) + 2.0
        x0 = max(0, int(math.floor(center_x - pad)))
        x1 = min(width, int(math.ceil(center_x + pad)) + 1)
        y0 = max(0, int(math.floor(center_y - pad)))
        y1 = min(height, int(math.ceil(center_y + pad)) + 1)
        if x0 < x1 and y0 < y1 and bool(_np.any(values[y0:y1, x0:x1])):
            return True
    return False

def _normal_detail_attach_gpu_screen_clip(
    command, area, obj, screen_position, screen_radius, position_decode=None, settings=None
):
    region = _normal_detail_window_region(area)
    if region is None:
        raise ValueError("A 3D viewport window is required for brush clipping.")
    command.screen_matrix = area.spaces.active.region_3d.perspective_matrix @ obj.matrix_world
    if position_decode is not None:
        command.screen_matrix = command.screen_matrix @ position_decode
    command.screen_center = (
        float(screen_position[0]) - float(region.x),
        float(screen_position[1]) - float(region.y),
    )
    command.screen_size = (float(region.width), float(region.height))
    command.screen_radius = float(screen_radius)
    if settings is not None:
        command.hardness = float(settings.normal_detail_brush_hardness)
        command.shape = str(settings.normal_detail_brush_shape)
        command.aspect = float(settings.normal_detail_brush_aspect)
        command.rotation = float(settings.normal_detail_brush_rotation)
        command.target_height = float(settings.normal_detail_paint_value)
        command.pixel_tip = bool(settings.normal_detail_pixel_snap)
    return command


def _normal_detail_tip_parameters(settings):
    return dict(hardness=float(settings.normal_detail_brush_hardness),
                shape=str(settings.normal_detail_brush_shape),
                aspect=float(settings.normal_detail_brush_aspect),
                rotation=float(settings.normal_detail_brush_rotation))


def _normal_detail_uses_surface_brush(op, mode):
    """A viewport stroke spans visible UV charts, including separate eyelids."""
    return (
        mode in _gpu_paint.SURFACE_BRUSH_MODES
        and _universal.is_universal(op._obj)
        and not bool(getattr(getattr(op, '_scene', bpy.context.scene).nose_toon_normal_settings,
                             'normal_detail_pixel_snap', False))
    )


def _normal_detail_shadow_mirror_data(op, mode):
    """Choose a physical symmetry axis once for an imported sculpt session."""
    if not (mode.startswith('SHADOW_') or _normal_detail_uses_surface_brush(op, mode)) or not _universal.is_universal(op._obj):
        return op._mirror_data
    cached = getattr(op, '_shadow_mirror_data', None)
    if cached is None:
        cached = dict(op._mirror_data)
        cached['_lock_selected_axis'] = True
        op._shadow_mirror_data = cached
    return cached


def _normal_detail_shadow_screen_command(op, command, area, mirror_polygon, source_location=None):
    """Track physical stroke samples independently of packed UV coordinates."""
    if (not (command.mode.startswith('SHADOW_') or _normal_detail_uses_surface_brush(op, command.mode))
            or not _universal.is_universal(op._obj) or command.screen_center is None):
        return
    previous=getattr(op,'_shadow_command_screen',None)
    previous_mirror=getattr(op,'_shadow_command_mirror_screen',None)
    if command.stroke_start:previous=previous_mirror=None
    command.shadow_screen_previous=previous or command.screen_center
    mirrored=None
    mirror_data=getattr(op,'_shadow_mirror_data',None)
    if (command.mirrored_uv is not None and source_location is not None
            and mirror_data is not None and len(mirror_data.get('axes',()))==1):
        # Closest-point UV correspondence can wander sideways on a curved
        # nose. Reflect the actual brush hit for its physical screen path;
        # the visible-surface atlas still determines which texels are painted.
        axis=mirror_data['axes'][0]
        point=Vector(source_location)
        point[axis]=2.*mirror_data['center'][axis]-point[axis]
        clip=area.spaces.active.region_3d.perspective_matrix @ (op._obj.matrix_world @ point).to_4d()
        if clip.w>1.e-8:
            mirrored=((clip.x/clip.w*.5+.5)*command.screen_size[0],
                      (clip.y/clip.w*.5+.5)*command.screen_size[1])
    elif command.mirrored_uv is not None and mirror_polygon is not None:
        u,v=map(float,command.mirrored_uv)
        for coordinates,uvs in (op._uv_face_triangles or {}).get(int(mirror_polygon),()):
            a,b,c=uvs
            denominator=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1])
            if abs(denominator)<1.e-14:continue
            wa=((b[1]-c[1])*(u-c[0])+(c[0]-b[0])*(v-c[1]))/denominator
            wb=((c[1]-a[1])*(u-c[0])+(a[0]-c[0])*(v-c[1]))/denominator
            wc=1.-wa-wb
            if min(wa,wb,wc)<-1.e-4:continue
            point=Vector(coordinates[0])*wa+Vector(coordinates[1])*wb+Vector(coordinates[2])*wc
            clip=area.spaces.active.region_3d.perspective_matrix @ (op._obj.matrix_world @ point).to_4d()
            if clip.w>1.e-8:
                mirrored=((clip.x/clip.w*.5+.5)*command.screen_size[0],
                          (clip.y/clip.w*.5+.5)*command.screen_size[1])
            break
    command.shadow_mirrored_screen_center=mirrored
    command.shadow_mirrored_screen_previous=previous_mirror or mirrored
    if mirrored is not None and previous_mirror is not None and previous is not None:
        primary_step=math.hypot(command.screen_center[0]-previous[0],command.screen_center[1]-previous[1])
        mirror_step=math.hypot(mirrored[0]-previous_mirror[0],mirrored[1]-previous_mirror[1])
        # A correspondence discontinuity must start a new transport segment,
        # never pull a remote cheek across hundreds of screen pixels.
        if mirror_step>max(32.,primary_step*4.):
            command.shadow_mirrored_screen_previous=mirrored
    if mirrored is None:
        # A 3D stroke without a visible mirror must not turn into an unclipped
        # UV-space stamp. The primary remains valid and paints normally.
        command.mirrored_uv=None
    op._shadow_command_screen=tuple(command.screen_center)
    op._shadow_command_mirror_screen=mirrored


def _normal_detail_tip_is_custom(settings):
    return settings.normal_detail_brush_shape != "CIRCLE" or settings.normal_detail_brush_hardness > 0.0


def _normal_detail_cpu_screen_mask(
    base_mask, positions, area, obj, screen_position, screen_radius,
    center_uv, texture_radius, mirrored_uv=None, *, settings=None, return_weights=False,
):
    """Clip the full CPU stroke mask to the visible cursor (plus mirror)."""
    region = _normal_detail_window_region(area)
    if region is None or positions is None:
        raise ValueError("The CPU brush needs a mapped 3D viewport.")
    height, width = positions.shape[:2]
    base = _np.asarray(base_mask, dtype=_np.bool_).reshape(height, width)
    output = _np.zeros_like(base, dtype=_np.float32 if return_weights else _np.bool_)
    center_x = float(center_uv[0]) * max(1, width - 1)
    center_y = float(center_uv[1]) * max(1, height - 1)
    pad = max(0.5, float(texture_radius)) + 1.0
    x0 = max(0, int(math.floor(center_x - pad)))
    x1 = min(width, int(math.ceil(center_x + pad)) + 1)
    y0 = max(0, int(math.floor(center_y - pad)))
    y1 = min(height, int(math.ceil(center_y + pad)) + 1)
    if x0 < x1 and y0 < y1:
        patch = positions[y0:y1, x0:x1]
        local = patch[..., :3].reshape(-1, 3)
        matrix = _np.asarray(
            area.spaces.active.region_3d.perspective_matrix @ obj.matrix_world,
            dtype=_np.float64,
        )
        clip = local @ matrix[:, :3].T + matrix[:, 3]
        visible = (patch[..., 3].reshape(-1) > 0.5) & (clip[:, 3] > 1.0e-6)
        pixels = _np.empty((len(local), 2), dtype=_np.float64)
        pixels[:, 0] = (clip[:, 0] / _np.maximum(clip[:, 3], 1.0e-6) * 0.5 + 0.5) * region.width
        pixels[:, 1] = (clip[:, 1] / _np.maximum(clip[:, 3], 1.0e-6) * 0.5 + 0.5) * region.height
        cursor = _np.asarray((
            float(screen_position[0]) - region.x,
            float(screen_position[1]) - region.y,
        ))
        distance_sq = _np.sum((pixels - cursor) ** 2, axis=1)
        limit = max(0.0, float(screen_radius) - 1.0)
        allowed = (visible & (distance_sq <= limit * limit)).reshape(y1-y0, x1-x0)
        if return_weights:
            weights = _detail.brush_tip_weights(
                pixels[:, 0] - cursor[0], pixels[:, 1] - cursor[1], max(0.0, float(screen_radius) - 1.0),
                float(settings.normal_detail_brush_falloff), **_normal_detail_tip_parameters(settings),
            )
            output[y0:y1, x0:x1] = (weights * visible).reshape(y1-y0, x1-x0)
        else:
            output[y0:y1, x0:x1] = base[y0:y1, x0:x1] & allowed
    if mirrored_uv is not None and not return_weights:
        mx = float(mirrored_uv[0]) * max(1, width - 1)
        my = float(mirrored_uv[1]) * max(1, height - 1)
        mx0 = max(0, int(math.floor(mx - pad)))
        mx1 = min(width, int(math.ceil(mx + pad)) + 1)
        my0 = max(0, int(math.floor(my - pad)))
        my1 = min(height, int(math.ceil(my + pad)) + 1)
        if mx0 < mx1 and my0 < my1:
            gy, gx = _np.mgrid[my0:my1, mx0:mx1]
            mirror_circle = (gx-mx)**2 + (gy-my)**2 <= float(texture_radius)**2
            output[my0:my1, mx0:mx1] |= (
                base[my0:my1, mx0:mx1] & mirror_circle
            )
    return output.reshape(-1)

def _normal_detail_projected_brush_radius(area, obj, face_triangles, hit, screen_radius, width, height):
    region = _normal_detail_window_region(area)
    if region is None or obj is None or hit is None:
        return None
    _uv, hit_location, polygon_index = hit
    region_3d = area.spaces.active.region_3d
    for coordinates, uvs in face_triangles.get(int(polygon_index), ()):
        if _normal_detail_hit_uv(hit_location, ((coordinates, uvs),)) is None:
            continue
        projected = [
            view3d_utils.location_3d_to_region_2d(region, region_3d, obj.matrix_world @ vertex)
            for vertex in coordinates
        ]
        if any(point is None for point in projected):
            continue
        scale = _normal_detail_triangle_texel_scale(projected, uvs, width, height)
        if scale is not None:
            return max(0.5, float(screen_radius) * scale)
    return None


def _normal_detail_projected_brush_radius_cached(
    paint, area, hit, screen_radius, width, height,
):
    """Project a brush radius once per polygon during a held stroke.

    The UV raycast can produce many interpolated samples between two mouse
    events.  The projected texel scale is constant for a polygon while the
    view is stationary, so re-projecting all triangle vertices for every
    sample needlessly spends CPU time on dense meshes.  The cache is reset at
    each stroke boundary, preserving exact behavior when the view changes.
    """
    if hit is None:
        return None
    try:
        polygon = int(hit[2])
        radius_key = float(screen_radius)
    except (TypeError, ValueError, IndexError):
        return _normal_detail_projected_brush_radius(
            area, paint._obj, paint._uv_face_triangles or {}, hit,
            screen_radius, width, height,
        )
    # An n-gon may be represented by several UV triangles with different
    # texel scales.  Only cache the common single-triangle case; retaining
    # the exact hit test for n-gons avoids a subtle radius discontinuity.
    triangles = (getattr(paint, "_uv_face_triangles", None) or {}).get(polygon, ())
    if len(triangles) != 1:
        return _normal_detail_projected_brush_radius(
            area, paint._obj, paint._uv_face_triangles or {}, hit,
            screen_radius, width, height,
        )
    cache = getattr(paint, "_stroke_projected_radius_cache", None)
    if cache is None:
        cache = paint._stroke_projected_radius_cache = {}
    # Pressure can vary per sample; retain enough precision to avoid using a
    # radius from a materially different pressure value.
    key = (polygon, round(radius_key, 5), int(area.as_pointer()))
    cached = cache.get(key)
    if cached is not None:
        return cached
    projected = _normal_detail_projected_brush_radius(
        area, paint._obj, paint._uv_face_triangles or {}, hit,
        screen_radius, width, height,
    )
    if projected is not None:
        # Keep the cache bounded for unusual sessions that traverse many
        # polygons in one stroke.
        if len(cache) >= 128:
            cache.pop(next(iter(cache)))
        cache[key] = projected
    return projected


def _normal_detail_screen_hit(
    context,
    area,
    obj,
    face_triangles,
    mouse_x,
    mouse_y,
    evaluated=None,
    inverse=None,
):
    region = _normal_detail_window_region(area)
    if region is None or obj is None:
        return None
    coordinate = (float(mouse_x - region.x), float(mouse_y - region.y))
    if not (0.0 <= coordinate[0] < region.width and 0.0 <= coordinate[1] < region.height):
        return None
    region_3d = area.spaces.active.region_3d
    origin_world = view3d_utils.region_2d_to_origin_3d(region, region_3d, coordinate)
    direction_world = view3d_utils.region_2d_to_vector_3d(region, region_3d, coordinate)
    depsgraph = None
    if evaluated is None:
        depsgraph = context.evaluated_depsgraph_get()
        evaluated = obj.evaluated_get(depsgraph)
    if inverse is None:
        inverse = evaluated.matrix_world.inverted_safe()
    result = _normal_detail_raycast_uv_on_evaluated(
        evaluated,
        inverse,
        origin_world,
        direction_world,
        face_triangles,
        depsgraph=depsgraph,
    )
    if result is not None:
        return result

    preview = normal_detail_preview_object_for_source(
        getattr(context, "scene", None),
        obj,
        role="HEAD",
    )
    if preview is None:
        return None
    try:
        if depsgraph is None:
            depsgraph = context.evaluated_depsgraph_get()
        preview_evaluated = preview.evaluated_get(depsgraph)
        preview_inverse = preview_evaluated.matrix_world.inverted_safe()
    except (AttributeError, RuntimeError, TypeError):
        return None
    return _normal_detail_raycast_uv_on_evaluated(
        preview_evaluated,
        preview_inverse,
        origin_world,
        direction_world,
        face_triangles,
        depsgraph=depsgraph,
    )


def _normal_detail_screen_uv(
    context,
    area,
    obj,
    face_triangles,
    mouse_x,
    mouse_y,
    evaluated=None,
    inverse=None,
):
    result = _normal_detail_screen_hit(
        context,
        area,
        obj,
        face_triangles,
        mouse_x,
        mouse_y,
        evaluated=evaluated,
        inverse=inverse,
    )
    return result[0] if result is not None else None


def _normal_detail_object_mirror_data(evaluated):
    vertices = getattr(getattr(evaluated, "data", None), "vertices", ())
    if not vertices:
        return {"center": (0.0, 0.0, 0.0), "dimensions": (1.0, 1.0, 1.0), "axes": (0, 1)}
    mins = [float("inf"), float("inf"), float("inf")]
    maxs = [float("-inf"), float("-inf"), float("-inf")]
    for vertex in vertices:
        co = vertex.co
        for axis in range(3):
            value = float(co[axis])
            mins[axis] = min(mins[axis], value)
            maxs[axis] = max(maxs[axis], value)
    centers = tuple((mins[axis] + maxs[axis]) * 0.5 for axis in range(3))
    dimensions = tuple(max(maxs[axis] - mins[axis], 1.0e-6) for axis in range(3))
    axes = (0, 1)
    return {"center": centers, "dimensions": dimensions, "axes": axes}


def _normal_detail_object_mirror_plane_x(evaluated):
    return float(_normal_detail_object_mirror_data(evaluated)["center"][0])


def _normal_detail_mirrored_surface_uv(
    evaluated,
    face_triangles,
    hit_location,
    source_uv,
    mirror_data,
    mirror_u_center,
    *,
    return_polygon=False,
):
    fallback = (
        2.0 * float(mirror_u_center) - float(source_uv[0]),
        float(source_uv[1]),
    )
    if evaluated is None or hit_location is None:
        return (None, None) if return_polygon else fallback
    if isinstance(mirror_data, (int, float)):
        mirror_data = {"center": (float(mirror_data), 0.0, 0.0), "dimensions": (1.0, 1.0, 1.0), "axes": (0,)}
    centers = tuple(float(value) for value in mirror_data.get("center", (0.0, 0.0, 0.0)))
    dimensions = tuple(float(value) for value in mirror_data.get("dimensions", (1.0, 1.0, 1.0)))
    axes = tuple(int(axis) for axis in mirror_data.get("axes", (0, 1)))
    mesh_dimensions = tuple(float(value) for value in getattr(evaluated, "dimensions", dimensions))
    search_distance = max(max(mesh_dimensions, default=1.0), max(dimensions, default=1.0), 1.0e-3) * 1.5
    source_location = Vector(hit_location)
    best_uv = None
    best_polygon = None
    best_axis = None
    best_score = float("inf")
    for axis in axes:
        if axis < 0 or axis > 2:
            continue
        mirrored_location = Vector(source_location)
        mirrored_location[axis] = 2.0 * centers[axis] - float(mirrored_location[axis])
        try:
            found, location, _normal, polygon_index = evaluated.closest_point_on_mesh(
                mirrored_location,
                distance=search_distance,
            )
        except (AttributeError, RuntimeError, TypeError):
            continue
        if not found:
            continue
        # A collapsed UV face has no writable texels. Do not let a nearby
        # back-of-head face replace the actual opposite cheek.
        candidate_triangles = tuple(
            (coordinates, uvs)
            for coordinates, uvs in face_triangles.get(int(polygon_index), ())
            if abs((uvs[1][0] - uvs[0][0]) * (uvs[2][1] - uvs[0][1])
                   - (uvs[1][1] - uvs[0][1]) * (uvs[2][0] - uvs[0][0])) > 1.0e-14
        )
        uv = _normal_detail_hit_uv(location, candidate_triangles)
        if uv is None:
            continue
        source_offset = float(source_location[axis]) - centers[axis]
        target_offset = float(location[axis]) - centers[axis]
        axis_extent = max(dimensions[axis], 1.0e-6)
        same_side_penalty = 5.0 if abs(source_offset) > 1.0e-5 and source_offset * target_offset > 0.0 else 0.0
        distance_score = (Vector(location) - mirrored_location).length / max(axis_extent, 1.0e-6)
        # Geometric correspondence wins even close to the center plane.
        # UV island placement must not decide which physical axis to mirror.
        # Keep axis order for matches equal within floating-point tolerance.
        score = same_side_penalty + round(distance_score, 6)
        if score < best_score:
            best_score = score
            best_uv = uv
            best_polygon = int(polygon_index)
            best_axis = axis
    if best_axis is not None and mirror_data.get('_lock_selected_axis', False):
        mirror_data['axes'] = (best_axis,)
    if return_polygon:
        return (best_uv, best_polygon)
    return best_uv if best_uv is not None else fallback

def _normal_detail_dirty_bounds_for_event(
    context,
    event,
    area,
    obj,
    face_triangles,
    width,
    height,
    previous_bounds=None,
):
    if not _event_inside_window_region(event, area):
        return previous_bounds
    settings = context.scene.nose_toon_normal_settings
    radius = max(1.0, float(settings.normal_detail_brush_radius))
    uv = _normal_detail_screen_uv(
        context,
        area,
        obj,
        face_triangles,
        float(event.mouse_x),
        float(event.mouse_y),
    )
    if uv is None:
        return previous_bounds
    region = _normal_detail_window_region(area)
    padding_x = max(2, math.ceil(radius * width / max(1, region.width) * 2.5))
    padding_y = max(2, math.ceil(radius * height / max(1, region.height) * 2.5))
    center_x = float(uv[0]) * width
    center_y = float(uv[1]) * height
    bounds = _normal_detail_clipped_bounds(
        (
            math.floor(center_x) - padding_x,
            math.floor(center_y) - padding_y,
            math.ceil(center_x) + padding_x + 1,
            math.ceil(center_y) + padding_y + 1,
        ),
        width,
        height,
    )
    if bounds is None:
        return previous_bounds
    if previous_bounds is None:
        return bounds
    previous = _normal_detail_clipped_bounds(previous_bounds, width, height)
    if previous is None:
        return bounds
    return (
        min(previous[0], bounds[0]),
        min(previous[1], bounds[1]),
        max(previous[2], bounds[2]),
        max(previous[3], bounds[3]),
    )

def _copy_region_view(source_area, target_area):
    source = source_area.spaces.active.region_3d
    target = target_area.spaces.active.region_3d
    target.view_distance = float(source.view_distance)
    target.view_location = tuple(float(value) for value in source.view_location)
    target.view_rotation = source.view_rotation.copy()
    target.view_perspective = str(source.view_perspective)


def _normal_detail_display_nodes(obj):
    height_preview = bpy.data.images.get(NORMAL_DETAIL_HEIGHT_PREVIEW_IMAGE_NAME)
    if height_preview is None:
        scene = getattr(bpy.context, "scene", None)
        settings = (
            getattr(scene, "nose_toon_normal_settings", None)
            if scene is not None
            else None
        )
        source = (
            bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
            or bpy.data.images.get(NORMAL_DETAIL_IMAGE_NAME)
        )
        if settings is not None and source is not None:
            width = int(source.size[0])
            height = int(source.size[1])
            pixels = _normal_detail_height_preview_pixels(
                settings,
                width,
                height,
            )
            if pixels is not None:
                height_preview = create_or_update_preview_image(
                    width,
                    height,
                    pixels,
                    image_name=NORMAL_DETAIL_HEIGHT_PREVIEW_IMAGE_NAME,
                )
    return {
        "DETAIL_HEIGHT": height_preview,
        "COMPOSED_NORMAL": (
            bpy.data.images.get(NORMAL_DETAIL_BASE_IMAGE_NAME)
            or bpy.data.images.get(NORMAL_DETAIL_COMPOSED_IMAGE_NAME)
        ),
    }


def _set_object_debug_texture(obj, image, node_name, label):
    if obj is None or image is None:
        return False
    try:
        if image.colorspace_settings.name != "Non-Color":
            image.colorspace_settings.name = "Non-Color"
    except (AttributeError, TypeError):
        pass
    configured = False
    for material in obj.data.materials:
        if material is None:
            continue
        material.use_nodes = True
        nodes = material.node_tree.nodes
        texture = nodes.get(node_name)
        if texture is None:
            texture = nodes.new("ShaderNodeTexImage")
            texture.name = node_name
            texture.label = label
        texture.image = image
        texture.interpolation = "Linear"
        texture.extension = "EXTEND"
        for candidate in nodes:
            candidate.select = False
        texture.select = True
        nodes.active = texture
        configured = True
    return configured


def _normal_detail_solid_color_image(name, color):
    image = bpy.data.images.get(name)
    if image is not None and (
        tuple(int(value) for value in image.size) != (1, 1)
        or not bool(getattr(image, "is_float", False))
    ):
        bpy.data.images.remove(image)
        image = None
    if image is None:
        image = bpy.data.images.new(name, width=1, height=1, alpha=True, float_buffer=True)
    image.use_fake_user = True
    try:
        image.colorspace_settings.name = "Non-Color"
    except (AttributeError, TypeError):
        pass
    image.pixels[:] = tuple(float(value) for value in color)
    image.update()
    return image


def normal_detail_neutral_eye_image(mode):
    if str(mode) == "COMPOSED_NORMAL":
        return _normal_detail_solid_color_image(
            NORMAL_DETAIL_NEUTRAL_NORMAL_IMAGE_NAME,
            (0.5, 0.5, 1.0, 1.0),
        )
    return _normal_detail_solid_color_image(
        NORMAL_DETAIL_NEUTRAL_HEIGHT_IMAGE_NAME,
        (0.5, 0.5, 0.5, 1.0),
    )


def _ensure_normal_detail_height_canvas(scene, settings, image=None):
    if image is None:
        image = bpy.data.images.get(NORMAL_DETAIL_IMAGE_NAME)
    if image is None:
        image = ensure_normal_detail_height_image(settings)
    paint = scene.tool_settings.image_paint
    paint.mode = "IMAGE"
    if paint.canvas != image:
        paint.canvas = image
    return image


def configure_normal_detail_debug_texture_nodes(scene, settings, mode):
    mode = str(mode)
    image = _normal_detail_display_nodes(settings.target_mesh).get(mode)
    if image is None:
        return False
    configured = _set_object_debug_texture(
        settings.target_mesh,
        image,
        f"NoseNormal_DetailDebug_{mode}",
        "Composed Tangent Normal" if mode == "COMPOSED_NORMAL" else "Signed Detail Height",
    )
    eye_obj = eye_sync_object(settings, scene)
    if eye_obj is not None:
        _set_object_debug_texture(
            eye_obj,
            normal_detail_neutral_eye_image(mode),
            "NoseNormal_DetailDebug_EyeNeutral",
            "Neutral Eye Debug Value",
        )
    _ensure_normal_detail_height_canvas(scene, settings)
    return configured

def configure_normal_detail_preview_area(
    context,
    area,
    obj,
    *,
    sync_from_area=None,
    reset_front=False,
):
    if area is None or area.type != "VIEW_3D":
        return False
    space = area.spaces.active
    space.shading.type = "MATERIAL"
    space.overlay.show_overlays = False
    region_3d = space.region_3d
    if sync_from_area is not None and sync_from_area != area:
        _copy_region_view(sync_from_area, area)
    elif reset_front:
        region = _normal_detail_window_region(area)
        if region is not None:
            try:
                with context.temp_override(
                    window=context.window,
                    screen=context.window.screen,
                    area=area,
                    region=region,
                ):
                    bpy.ops.view3d.view_axis(type="FRONT", align_active=False)
                    bpy.ops.view3d.view_selected(use_all_regions=False)
            except RuntimeError:
                pass
    region_3d.view_perspective = "ORTHO"
    if hasattr(region_3d, "lock_rotation"):
        region_3d.lock_rotation = True
    return True


def set_normal_detail_local_view_membership(space, view_objects, visible_objects):
    if space is None or getattr(space, "local_view", None) is None:
        return False
    allowed_names = {
        obj.name
        for obj in visible_objects
        if obj is not None
    }
    try:
        for obj in view_objects:
            obj.local_view_set(space, obj.name in allowed_names)
    except (ReferenceError, RuntimeError):
        return False
    return True


def configure_normal_detail_view_isolation(context, area, visible_objects=None):
    if area is None or area.type != "VIEW_3D":
        return False
    region = _normal_detail_window_region(area)
    if region is None:
        return False
    space = area.spaces.active
    enable = visible_objects is not None
    context.view_layer.update()
    view_objects = tuple(obj for obj in context.view_layer.objects if obj is not None)
    previous_selected = tuple(obj for obj in view_objects if obj.select_get())
    previous_active = context.view_layer.objects.active
    allowed = tuple(
        obj
        for obj in (visible_objects or ())
        if obj is not None and obj.name in context.view_layer.objects
    )
    previous_hide_select = tuple((obj, bool(obj.hide_select)) for obj in allowed)
    membership_ready = True
    try:
        with context.temp_override(
            window=context.window,
            screen=context.window.screen,
            area=area,
            region=region,
        ):
            if space.local_view is not None:
                bpy.ops.view3d.localview(frame_selected=False)
            if enable:
                if not allowed:
                    return False
                for obj in view_objects:
                    obj.select_set(False)
                for obj in allowed:
                    obj.hide_select = False
                    obj.select_set(True)
                context.view_layer.objects.active = allowed[0]
                bpy.ops.view3d.localview(frame_selected=False)
                membership_ready = set_normal_detail_local_view_membership(
                    space,
                    view_objects,
                    allowed,
                )
    except RuntimeError:
        return False
    finally:
        for obj in view_objects:
            obj.select_set(False)
        for obj, hide_select in previous_hide_select:
            obj.hide_select = hide_select
        for obj in previous_selected:
            if obj.name in context.view_layer.objects:
                obj.select_set(True)
        if previous_active is not None and previous_active.name in context.view_layer.objects:
            context.view_layer.objects.active = previous_active
    area.tag_redraw()
    return membership_ready and enable == (space.local_view is not None)


def _normal_detail_redraw_allowed(operator, *, force=False):
    """Coalesce paint viewport invalidation to a stable display cadence.

    GPU strokes can arrive at 120 Hz, while a dense mesh may take longer to
    redraw. Invalidating the 3D area for every input event queues overlapping
    high-poly redraws and causes visible frame pacing drops. The compute paint
    texture is still updated at input rate; only presentation is capped to a
    predictable 60 Hz (and can be forced for state changes).
    """
    if operator is None or force:
        return True
    now = time.monotonic()
    interval = 1.0 / 60.0
    previous = float(getattr(operator, "_last_normal_redraw_time", -float("inf")))
    if now - previous < interval:
        return False
    try:
        operator._last_normal_redraw_time = now
    except Exception:
        pass
    return True


def _normal_detail_stroke_area_redraw(operator, area, *, force=False):
    if area is None:
        return False
    if not _normal_detail_redraw_allowed(operator, force=force):
        return False
    try:
        area.tag_redraw()
    except (ReferenceError, RuntimeError):
        return False
    return True


def tag_normal_detail_workspace_redraw(
    window=None,
    *,
    include_normal=True,
    include_toon=True,
):
    if window is not None:
        windows = (window,)
    else:
        manager = getattr(bpy.context, "window_manager", None)
        windows = tuple(manager.windows) if manager is not None else ()
    scoped_area_pointers = set()
    throttled_area_pointers = set()
    for session in _normal_detail_paint_sessions.values():
        if not isinstance(session, dict):
            continue
        keys = ["toon_area_pointer"] if include_toon else []
        if include_normal:
            keys.append("normal_area_pointer")
        operator = session.get("operator")
        is_stroke = bool(include_normal and getattr(operator, "_stroke_active", False))
        for key in keys:
            pointer = session.get(key)
            if pointer:
                pointer = int(pointer)
                scoped_area_pointers.add(pointer)
                if is_stroke and key == "normal_area_pointer":
                    if not _normal_detail_redraw_allowed(operator):
                        throttled_area_pointers.add(pointer)
    for current_window in windows:
        screen = getattr(current_window, "screen", None)
        if screen is None:
            continue
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            try:
                area_pointer = int(area.as_pointer())
            except Exception:
                area_pointer = 0
            if scoped_area_pointers:
                if area_pointer not in scoped_area_pointers:
                    continue
                if area_pointer in throttled_area_pointers:
                    continue
            area.tag_redraw()

def configure_normal_detail_paint_area(
    context,
    area,
    settings,
    mode="COMPOSED_NORMAL",
):
    if area is None or area.type != "VIEW_3D":
        return False
    if mode not in {"COMPOSED_NORMAL", "DETAIL_HEIGHT"}:
        mode = "COMPOSED_NORMAL"
    image = _normal_detail_display_nodes(settings.target_mesh).get(mode)
    if image is None:
        return False
    head_preview = ensure_normal_detail_preview_object(
        context.scene,
        settings.target_mesh,
        image,
        role="HEAD",
    )
    eye_obj = None if _universal.is_universal(settings.target_mesh) else eye_sync_object(settings, context.scene)
    if eye_obj is not None and eye_obj is not settings.target_mesh:
        ensure_normal_detail_preview_object(
            context.scene,
            eye_obj,
            normal_detail_neutral_eye_image(mode),
            role="EYES",
        )
    _ensure_normal_detail_height_canvas(context.scene, settings)
    space = area.spaces.active
    space.overlay.show_overlays = False
    if hasattr(space.overlay, "show_wireframes"):
        space.overlay.show_wireframes = False
    if hasattr(space.overlay, "wireframe_opacity"):
        space.overlay.wireframe_opacity = 0.0
    space.shading.type = "MATERIAL"
    if hasattr(space.shading, "use_scene_lights"):
        space.shading.use_scene_lights = False
    if hasattr(space.shading, "use_scene_world"):
        space.shading.use_scene_world = False
    if hasattr(space.region_3d, "lock_rotation"):
        space.region_3d.lock_rotation = False
    area.tag_redraw()
    return head_preview is not None

def frame_normal_detail_target(context, area, target, coverage=.8, front=True):
    """Fit only the displayed target, in world units, into the usable viewport."""
    if area is None or area.type != "VIEW_3D" or target is None or target.type != "MESH":
        return False
    region = _normal_detail_window_region(area)
    if region is None or min(region.width, region.height) < 16:
        return False
    space = area.spaces.active
    rv = space.region_3d
    preview = normal_detail_preview_object_for_source(context.scene, target, role="HEAD")
    if preview is not None and len(preview.data.vertices):
        displayed = preview
    else:
        displayed = target.evaluated_get(context.evaluated_depsgraph_get())
    corners = [displayed.matrix_world @ Vector(p) for p in displayed.bound_box]
    if not corners or not all(math.isfinite(v) for point in corners for v in point):
        return False
    low = Vector(tuple(min(p[i] for p in corners) for i in range(3)))
    high = Vector(tuple(max(p[i] for p in corners) for i in range(3)))
    extent = max(high - low)
    if extent <= 1.e-9:
        return False
    coverage = max(.3, min(.95, float(coverage)))
    # WINDOW includes overlapping side panels on some Blender layouts. Fit the
    # unobscured rectangle, without subtracting a docked panel a second time.
    left, bottom, right, top = 0., 0., float(region.width), float(region.height)
    for panel in area.regions:
        if panel.type not in {"UI", "TOOLS"} or panel.width <= 1:
            continue
        if panel.type == "UI" and not space.show_region_ui:
            continue
        if panel.type == "TOOLS" and not space.show_region_toolbar:
            continue
        x0, x1 = float(panel.x - region.x), float(panel.x - region.x + panel.width)
        if x1 <= 0 or x0 >= region.width:
            continue
        if panel.type == "TOOLS" and x0 <= 1:
            left = max(left, x1)
        elif panel.type == "UI" and x1 >= region.width - 1:
            right = min(right, x0)
    usable_w, usable_h = max(16., right-left), max(16., top-bottom)
    center = (low + high) * .5
    if front:
        from mathutils import Quaternion
        rv.view_rotation = Quaternion((1., 0., 0.), math.pi * .5)
        rv.view_perspective = "ORTHO"
    rv.view_location = center
    rv.view_distance = max(extent * 2., 1.e-5)
    # Imported centimetre-scale heads must not be clipped by a metre-scale near plane.
    space.clip_start = max(1.e-6, min(.01, extent * .001))
    space.clip_end = max(100., extent * 100., rv.view_distance * 10.)
    target_x, target_y = (left+right)*.5, (bottom+top)*.5
    for _ in range(5):
        rv.update()
        points = [view3d_utils.location_3d_to_region_2d(region, rv, p) for p in corners]
        if any(p is None for p in points):
            rv.view_distance *= 2.
            continue
        min_x, max_x = min(p.x for p in points), max(p.x for p in points)
        min_y, max_y = min(p.y for p in points), max(p.y for p in points)
        ratio = max((max_x-min_x)/usable_w, (max_y-min_y)/usable_h) / coverage
        if not math.isfinite(ratio) or ratio <= 1.e-9:
            return False
        rv.view_distance = max(1.e-5, rv.view_distance * ratio)
        rv.update()
        points = [view3d_utils.location_3d_to_region_2d(region, rv, p) for p in corners]
        if any(p is None for p in points):
            continue
        mid_x = (min(p.x for p in points)+max(p.x for p in points))*.5
        mid_y = (min(p.y for p in points)+max(p.y for p in points))*.5
        view_right = rv.view_rotation @ Vector((1., 0., 0.))
        view_up = rv.view_rotation @ Vector((0., 1., 0.))
        origin = view3d_utils.location_3d_to_region_2d(region, rv, center)
        px = view3d_utils.location_3d_to_region_2d(region, rv, center+view_right*extent)
        py = view3d_utils.location_3d_to_region_2d(region, rv, center+view_up*extent)
        if origin is not None and px is not None and py is not None:
            sx, sy = (px-origin).length/extent, (py-origin).length/extent
            if min(sx, sy) > 1.e-9:
                rv.view_location += view_right*((mid_x-target_x)/sx) + view_up*((mid_y-target_y)/sy)
    rv.update()
    area.tag_redraw()
    return True


def configure_normal_detail_workspace_views(context, settings, sync_source_area=None):
    refresh_curve_display_styles(context.scene)
    window = getattr(context, "window", None)
    areas = _normal_detail_view3d_areas(window)
    if not areas:
        return False
    area = max(areas, key=lambda item: item.width * item.height)
    ensure_normal_detail_left_toon_material(context, settings)
    if not configure_normal_detail_paint_area(context, area, settings, mode="COMPOSED_NORMAL"):
        return False
    guides = (
        custom_region_outline_object(context.scene),
        bpy.data.objects.get(MIRRORED_REGION_OUTLINE_OBJECT_NAME),
        cheek_profile_object(context.scene),
        bpy.data.objects.get(MIRRORED_CHEEK_PROFILE_OBJECT_NAME),
        bpy.data.objects.get(ZERO_HEIGHT_RING_OBJECT_NAME),
        bpy.data.objects.get(MIRRORED_ZERO_HEIGHT_RING_OBJECT_NAME),
    )
    visible = tuple(normal_detail_preview_objects(context.scene)) + tuple(o for o in guides if o is not None)
    if not configure_normal_detail_view_isolation(context, area, visible):
        return False
    if sync_source_area is not None and sync_source_area != area:
        _copy_region_view(sync_source_area, area)
    if _brush_shelf._HANDLE is None:
        area.spaces.active.show_region_ui = True
    session = _normal_detail_paint_sessions.get(_normal_detail_session_key(window))
    if session is not None:
        target = settings.target_mesh
        frame_key = (target.as_pointer(), target.data.as_pointer())
        if session.get("single_view_framed_target") != frame_key:
            if frame_normal_detail_target(context, area, target):
                session["single_view_framed"]=True
                session["single_view_framed_target"] = frame_key
                rv = area.spaces.active.region_3d
                fitted_view = (tuple(rv.view_location), tuple(rv.view_rotation), rv.view_distance)
                def settle_target_frame():
                    try:
                        current = (tuple(rv.view_location), tuple(rv.view_rotation), rv.view_distance)
                        # Opening the sidebar/shelf can finish after workspace setup.
                        # Never overwrite a user's intervening orbit, pan, or zoom.
                        if (current == fitted_view and context.window.workspace.name == NORMAL_DETAIL_WORKSPACE_NAME
                                and context.scene.nose_toon_normal_settings.target_mesh is target):
                            frame_normal_detail_target(context, area, target, front=False)
                    except (ReferenceError, RuntimeError, AttributeError):
                        pass
                    return None
                _register_owned_timer(settle_target_frame, first_interval=.25)
                attempts=[0]
                def focus_single_view_sidebar():
                    # The custom parameter dock owns this session; selecting a
                    # native panel category would reopen the hidden N region.
                    if _brush_shelf._HANDLE is not None:
                        return None
                    attempts[0]+=1
                    try:
                        sidebar=next((r for r in area.regions if r.type=="UI"),None)
                        if sidebar is not None and hasattr(sidebar,"active_panel_category"):
                            sidebar.active_panel_category="Nose Normal"
                            area.tag_redraw()
                    except (TypeError,ValueError,ReferenceError):
                        return .15 if attempts[0]<5 else None
                    return None
                _register_owned_timer(focus_single_view_sidebar,first_interval=.15)
        if (hasattr(area.spaces.active,"show_region_asset_shelf")
                and not area.spaces.active.is_property_readonly("show_region_asset_shelf")):
            with bpy.context.temp_override(area=None,region=None):
                area.spaces.active.show_region_asset_shelf=False
        pointer = int(area.as_pointer())
        session["toon_area_pointer"] = pointer
        session["normal_area_pointer"] = pointer
        session["paint_area_pointers"] = (pointer,)
    tag_normal_detail_workspace_redraw(window)
    return True


def ensure_normal_detail_paint_workspace(context):
    window = getattr(context, "window", None)
    if window is None:
        raise ValueError("法线细修工作台需要可见的 Blender 窗口。")
    scene = context.scene
    current_workspace = window.workspace
    if current_workspace.name != NORMAL_DETAIL_WORKSPACE_NAME:
        scene["nose_normal_detail_previous_workspace"] = current_workspace.name
    workspace = bpy.data.workspaces.get(NORMAL_DETAIL_WORKSPACE_NAME)
    if workspace is None:
        workspaces_before = {item.as_pointer() for item in bpy.data.workspaces}
        try:
            with context.temp_override(window=window):
                bpy.ops.workspace.duplicate()
        except RuntimeError as exc:
            raise ValueError(f"无法创建法线细修工作区：{exc}") from exc
        created = [
            item
            for item in bpy.data.workspaces
            if item.as_pointer() not in workspaces_before
        ]
        if not created:
            raise ValueError("Blender 未返回新建的法线细修工作区。")
        workspace = created[0]
        workspace.name = NORMAL_DETAIL_WORKSPACE_NAME

    sanitize_normal_detail_workspace_tools(workspace)
    if window.workspace != workspace:
        window.workspace = workspace
        return current_workspace, workspace, None, None

    # The source workspace may be Shading with a full-height node editor.
    # Reclaim that large canvas in the duplicate too, so the single face view
    # does not inherit an empty half-window from the old authoring layout.
    screen_area=max((a.width*a.height for a in window.screen.areas),default=1)
    for inherited in tuple(window.screen.areas):
        if inherited.type in {"NODE_EDITOR","IMAGE_EDITOR","TEXT_EDITOR"} and inherited.width*inherited.height>=screen_area*.6:
            inherited.type="VIEW_3D"
    areas = _normal_detail_view3d_areas(window)
    if not areas:
        raise ValueError("单视图工作区需要一个 3D 视图。")
    main = max(areas, key=lambda area: area.width * area.height)
    # Work only on this add-on's duplicated workspace. Join inherited panes,
    # never alter the user's original workspace.
    for extra in tuple(areas):
        if extra == main:
            continue
        source = (main.x + main.width // 2, main.y + main.height // 2)
        target = (extra.x + extra.width // 2, extra.y + extra.height // 2)
        try:
            with context.temp_override(window=window, screen=window.screen, area=main):
                result = bpy.ops.screen.area_join(source_xy=source, target_xy=target)
            if "FINISHED" not in result:
                raise RuntimeError("Blender could not join the inherited viewports")
        except RuntimeError:
            # Non-adjacent areas cannot join. Keep one 3D canvas and use the
            # remaining inherited area as the tool settings editor.
            extra.type = "PROPERTIES"
        areas = _normal_detail_view3d_areas(window)
        main = max(areas, key=lambda area: area.width * area.height)
    workspace["nose_normal_detail_layout_version"] = NORMAL_DETAIL_LAYOUT_VERSION
    return current_workspace, workspace, main, main


def restore_normal_detail_paint_workspace(context):
    window = getattr(context, "window", None)
    if window is None:
        return False
    key = _normal_detail_session_key(window)
    session = _normal_detail_paint_sessions.pop(key, None)
    previous_name = (
        session.get("previous_workspace_name", "")
        if session is not None
        else str(context.scene.get("nose_normal_detail_previous_workspace", ""))
    )
    previous_workspace = bpy.data.workspaces.get(previous_name)
    remove_normal_detail_preview_objects(context.scene)
    if previous_workspace is not None and window.workspace != previous_workspace:
        window.workspace = previous_workspace

    if session is not None:
        view_layer = context.view_layer
        # Removing display proxies can leave empty entries until Blender has
        # synchronized the newly selected workspace's view layer.
        view_layer.update()
        for obj in tuple(view_layer.objects):
            if obj is not None:
                obj.select_set(obj.name in session.get("selected_object_names", ()))
        active_name = session.get("active_object_name", "")
        active = bpy.data.objects.get(active_name)
        if active is not None and active.name in view_layer.objects:
            view_layer.objects.active = active
            previous_mode = session.get("active_object_mode", "OBJECT")
            if active.mode != previous_mode:
                try:
                    bpy.ops.object.mode_set(mode=previous_mode)
                except RuntimeError:
                    pass
    return previous_workspace is not None


def _shutdown_all_normal_detail_paint_sessions():
    _prune_stale_normal_detail_paint_sessions()
    errors = []
    seen = set()
    records = tuple(_normal_detail_paint_sessions.items())
    window_manager = getattr(bpy.context, "window_manager", None)
    available_windows = tuple(getattr(window_manager, "windows", ()))

    for key, record in records:
        if not isinstance(record, dict):
            _normal_detail_paint_sessions.pop(key, None)
            continue
        operator = record.get("operator")
        if operator is None or id(operator) in seen:
            _normal_detail_paint_sessions.pop(key, None)
            continue
        seen.add(id(operator))
        try:
            getattr(operator, "_normal_detail_session_live", None)
        except ReferenceError:
            # A completed Blender Operator may be destroyed before add-on
            # unregister. Its RNA methods and fields cannot be called again.
            scene = record.get("scene")
            if scene is not None:
                try:
                    scene["nose_normal_detail_paint_active"] = False
                except Exception as exc:
                    errors.append((key, exc))
            window = record.get("window")
            previous = bpy.data.workspaces.get(str(record.get("previous_workspace_name", "")))
            if window is not None and previous is not None:
                try:
                    if window.workspace != previous:
                        window.workspace = previous
                except Exception as exc:
                    errors.append((key, exc))
            record["live"] = False
            _normal_detail_paint_sessions.pop(key, None)
            continue
        window = record.get("window")
        if window is None:
            for candidate in available_windows:
                try:
                    if _normal_detail_session_key(candidate) == int(key):
                        window = candidate
                        break
                except (ReferenceError, TypeError, ValueError):
                    continue
        scene = record.get("scene") or getattr(operator, "_scene", None)
        if scene is None:
            scene = getattr(bpy.context, "scene", None)
        finish_attempted = False
        sync_attempted = False
        finish = getattr(operator, "_finish", None)
        try:
            if callable(finish):
                finish_attempted = True
                current_window = getattr(bpy.context, "window", None)
                if window is not None and window != current_window:
                    with bpy.context.temp_override(window=window):
                        finish(bpy.context)
                else:
                    finish(bpy.context)
            else:
                synchronize = getattr(operator, "_sync_for_persistence", None)
                if callable(synchronize):
                    sync_attempted = True
                    synchronize(pack=True)
        except Exception as exc:
            errors.append((key, exc))

        session = getattr(operator, "_gpu_session", None)
        if session is not None:
            release = getattr(operator, "_release_gpu_session", None)
            try:
                sync_release = not finish_attempted and not sync_attempted
                if callable(release):
                    release(sync=sync_release)
                else:
                    _gpu_paint.end_session(session, sync=sync_release)
                    operator._gpu_session = None
            except Exception as exc:
                errors.append((key, exc))
                if not bool(getattr(session, "closed", False)):
                    try:
                        _gpu_paint.end_session(session, sync=False)
                    except Exception as release_exc:
                        errors.append((key, release_exc))
                operator._gpu_session = None

        timer = getattr(operator, "_timer", None)
        if timer is not None:
            try:
                if window_manager is not None:
                    window_manager.event_timer_remove(timer)
            except Exception as exc:
                errors.append((key, exc))
            operator._timer = None

        operator._normal_detail_session_live = False
        record["live"] = False
        if scene is not None:
            try:
                scene["nose_normal_detail_paint_active"] = False
            except Exception as exc:
                errors.append((key, exc))
        previous_name = str(record.get("previous_workspace_name", ""))
        previous_workspace = bpy.data.workspaces.get(previous_name)
        if window is not None and previous_workspace is not None:
            try:
                if window.workspace != previous_workspace:
                    window.workspace = previous_workspace
            except Exception as exc:
                errors.append((key, exc))
        _normal_detail_paint_sessions.pop(key, None)

    _normal_detail_paint_sessions.clear()
    return tuple(errors)


def _normal_detail_active_runtime_backend(scene):
    for record in tuple(_normal_detail_paint_sessions.values()):
        if not isinstance(record, dict) or not bool(record.get("live", False)):
            continue
        operator = record.get("operator")
        if operator is None:
            continue
        operator_scene = getattr(operator, "_scene", None)
        if operator_scene is not None and operator_scene is not scene:
            continue
        return str(
            getattr(operator, "_runtime_backend", record.get("runtime_backend", ""))
        )
    return ""


def update_normal_detail_workbench_images(
    result,
    settings,
    width,
    height,
    *,
    interactive=False,
    base_tangent_normals=None,
):
    plan = normal_detail_workbench_refresh_plan(settings, interactive=interactive)
    scene = bpy.context.scene
    cpu_composed_preview = (
        _normal_detail_active_runtime_backend(scene) == "CPU_LEGACY"
    )
    for mode in plan.image_modes:
        if mode == "COMPOSED_NORMAL":
            normals = (
                result.composed_normal_values
                if cpu_composed_preview
                else (
                    base_tangent_normals
                    if base_tangent_normals is not None
                    else result.composed_normal_values
                )
            ) or [(0.0, 0.0, 1.0)] * (width * height)
            image_name = (
                NORMAL_DETAIL_COMPOSED_IMAGE_NAME
                if cpu_composed_preview
                else NORMAL_DETAIL_BASE_IMAGE_NAME
            )
            pixels = [
                (
                    int(round(max(0.0, min(1.0, 0.5 + 0.5 * float(normal[0]))) * 255.0)),
                    int(round(max(0.0, min(1.0, 0.5 + 0.5 * float(normal[1]))) * 255.0)),
                    int(round(max(0.0, min(1.0, 0.5 + 0.5 * float(normal[2]))) * 255.0)),
                    255,
                )
                for normal in normals
            ]
        else:
            image_name = NORMAL_DETAIL_HEIGHT_PREVIEW_IMAGE_NAME
            pixels = _normal_detail_height_preview_pixels(settings, width, height)
        if pixels is None:
            pixels = sdf_preview_pixels(
                result,
                float(settings.sdf_edge_softness),
                width,
                height,
                mode,
            )
        image = create_or_update_preview_image(
            width,
            height,
            pixels,
            image_name=image_name,
        )
        ensure_normal_detail_preview_object(
            scene,
            settings.target_mesh,
            image,
            role="HEAD",
        )
        eye_obj = eye_sync_object(settings, scene)
        if eye_obj is not None:
            ensure_normal_detail_preview_object(
                scene,
                eye_obj,
                normal_detail_neutral_eye_image(mode),
                role="EYES",
            )
    tag_normal_detail_workspace_redraw(include_normal=bool(plan.image_modes))


def prime_normal_detail_paint_interaction(context, settings, obj, image=None):
    if obj is None:
        return False
    settings.normal_detail_preview_mode = "COMPOSED_NORMAL"
    image = _ensure_normal_detail_height_canvas(context.scene, settings, image)
    ensure_normal_detail_left_toon_material(context, settings)
    _set_normal_detail_paint_canvas(context, obj, image)
    context.scene["nose_normal_detail_first_stroke_ready"] = True
    tag_normal_detail_workspace_redraw(getattr(context, "window", None), include_normal=False)
    return True


class NOSE_NORMAL_OT_sync_detail_preview_view(Operator):
    bl_idname = "nose_normal.sync_detail_preview_view"
    bl_label = "刷新合并视图"
    bl_description = "重新绑定单视图的黑白阴影与法线颜色。"

    def execute(self, context):
        areas = _normal_detail_view3d_areas(context.window)
        if not areas:
            self.report({"ERROR"}, "当前没有法线细修视图。")
            return {"CANCELLED"}
        configure_normal_detail_workspace_views(
            context,
            context.scene.nose_toon_normal_settings,
            sync_source_area=areas[0],
        )
        return {"FINISHED"}

def _normal_detail_gpu_sdf_recovery_mask(settings, cache, result, light):
    width = int(cache.get("width", 0))
    height = int(cache.get("height", 0))
    reference = cache.get("last_structural_reference")
    if reference is None:
        structure_cache = cache
        structure_result = result
        structure_width = width
        structure_height = height
    else:
        structure_result, structure_width, structure_height = reference
        structure_cache = cache.get("interactive_cache") or {}
        structure_width = int(structure_width)
        structure_height = int(structure_height)
    output_count = max(0, width * height)
    empty_output = _np.zeros(output_count, dtype=_np.bool_)
    anatomy_cache = structure_cache.get("anatomy_cache") or {}
    graph = anatomy_cache.get("graph")
    structural_arrays = anatomy_cache.get("structural_path_arrays")
    if (
        _np is None
        or graph is None
        or structural_arrays is None
        or len(graph.positions) != structure_width * structure_height
    ):
        return empty_output

    initial_main = _np.asarray(
        structure_result.main_mask or (), dtype=_np.bool_
    ).reshape(-1)
    initial_patch = _np.asarray(
        structure_result.cleaned_patch_mask or (), dtype=_np.bool_
    ).reshape(-1)
    main_growth = _np.asarray(
        structure_result.main_growth_mask or (), dtype=_np.bool_
    ).reshape(-1)
    patch_growth = _np.asarray(
        structure_result.patch_growth_mask or (), dtype=_np.bool_
    ).reshape(-1)
    structure_count = structure_width * structure_height
    if any(
        values.size != structure_count
        for values in (initial_main, initial_patch, main_growth, patch_growth)
    ):
        return empty_output
    growth = main_growth | patch_growth
    if not _np.any(growth):
        return empty_output

    def boundary_candidates(source):
        candidates = _np.zeros(structure_count, dtype=_np.bool_)
        for index in _np.flatnonzero(source & ~growth):
            candidates[index] = any(
                growth[int(neighbor)] for neighbor in graph.adjacency[int(index)]
            )
        return candidates

    light_array = _np.asarray(light, dtype=_np.float32).reshape(3)
    light_length = float(_np.linalg.norm(light_array))
    if light_length > 1.0e-8:
        light_array /= light_length
    ndotl = structural_arrays["source"] @ light_array
    guide_scale = structural_arrays["guide_scale"]
    finite_guide = _np.isfinite(guide_scale)
    structural_costs = _np.full_like(
        structural_arrays["base"], _np.inf, dtype=_np.float32
    )
    structural_costs[finite_guide] = structural_arrays["base"][finite_guide] + (
        _np.abs(
            ndotl[finite_guide] - float(settings.shadow_preview_threshold)
        )
        * 1.5
        * guide_scale[finite_guide]
    )
    structural_costs = _np.where(
        structural_arrays["roi"], structural_costs, _np.inf
    )
    union_guide_scale = structural_arrays["union_guide_scale"]
    finite_cost = (
        _np.isfinite(structural_costs)
        & _np.isfinite(union_guide_scale)
        & (structural_costs > 0.0)
    )
    node_costs = _np.full_like(structural_costs, _np.inf, dtype=_np.float32)
    node_costs[finite_cost] = union_guide_scale[finite_cost] / _np.maximum(
        0.05, structural_costs[finite_cost]
    )
    union_settings = _sdf.GeodesicUnionSettings(
        attach_radius=max(0.0, float(settings.sdf_attach_radius))
        * float(anatomy_cache.get("curve_span_object", 1.0)),
        attach_strength=float(settings.sdf_attach_strength),
        union_softness=max(0.0, float(settings.sdf_union_softness))
        * float(anatomy_cache.get("curve_span_object", 1.0)),
    )

    recovery = _np.zeros(structure_count, dtype=_np.bool_)
    main_candidates = boundary_candidates(initial_main)
    if _np.any(main_candidates):
        capture = _sdf.build_bilateral_capture_union(
            main_mask=(initial_main & ~main_candidates).tolist(),
            patch_mask=initial_patch.tolist(),
            graph=graph,
            guide_weights=anatomy_cache["surface"]["guide_weights"],
            structural_costs=structural_costs,
            node_costs=node_costs,
            settings=union_settings,
            compute_components=False,
            compute_continuous_field=False,
        )
        recovery |= initial_main & _np.asarray(
            capture.main_growth_mask, dtype=_np.bool_
        )
    patch_candidates = boundary_candidates(initial_patch)
    if _np.any(patch_candidates):
        capture = _sdf.build_bilateral_capture_union(
            main_mask=initial_main.tolist(),
            patch_mask=(initial_patch & ~patch_candidates).tolist(),
            graph=graph,
            guide_weights=anatomy_cache["surface"]["guide_weights"],
            structural_costs=structural_costs,
            node_costs=node_costs,
            settings=union_settings,
            compute_components=False,
            compute_continuous_field=False,
        )
        recovery |= initial_patch & _np.asarray(
            capture.patch_growth_mask, dtype=_np.bool_
        )
    if (structure_width, structure_height) != (width, height):
        recovery = _np.asarray(
            _resample_boolean_mask_nearest(
                recovery,
                structure_width,
                structure_height,
                width,
                height,
            ),
            dtype=_np.bool_,
        )
    return recovery


def _normal_detail_gpu_sdf_graph_data(settings, cache, result, light):
    reference = cache.get("last_structural_reference")
    if reference is None:
        structure_cache = cache
        structure_result = result
        width = int(cache.get("width", 0))
        height = int(cache.get("height", 0))
    else:
        structure_result, width, height = reference
        structure_cache = cache.get("interactive_cache") or {}
        width = int(width)
        height = int(height)
    anatomy_cache = structure_cache.get("anatomy_cache") or {}
    curve_data = structure_cache.get("curve_convex_data") or {}
    prepared = structure_cache.get("prepared") or {}
    graph = anatomy_cache.get("graph")
    arrays = anatomy_cache.get("structural_path_arrays")
    surface_data = structure_cache.get("surface_data")
    source_tangent = anatomy_cache.get("corrected_tangent_normals")
    curve_tangent = curve_data.get("tangent_normals")
    count = width * height
    if (
        _np is None
        or graph is None
        or arrays is None
        or surface_data is None
        or source_tangent is None
        or curve_tangent is None
        or len(graph.positions) != count
    ):
        return None

    adjacency = tuple(tuple(int(value) for value in row) for row in graph.adjacency)
    max_degree = max((len(row) for row in adjacency), default=0)
    if max_degree <= 0:
        return None
    adjacency_values = _np.full((count, max_degree), -1, dtype=_np.int32)
    edge_values = _np.zeros((count, max_degree), dtype=_np.float32)
    edge_lengths = _sdf._graph_edge_lengths(graph)
    positive_edges = []
    for index, neighbors in enumerate(adjacency):
        if not neighbors:
            continue
        adjacency_values[index, :len(neighbors)] = neighbors
        lengths = _np.asarray(edge_lengths[index], dtype=_np.float32)
        edge_values[index, :len(neighbors)] = lengths
        positive_edges.extend(float(value) for value in lengths if value > 1.0e-8)

    light_array = _np.asarray(light, dtype=_np.float32).reshape(3)
    light_length = float(_np.linalg.norm(light_array))
    if light_length > 1.0e-8:
        light_array /= light_length
    ndotl = arrays["source"] @ light_array
    guide_scale = _np.asarray(arrays["guide_scale"], dtype=_np.float32)
    union_guide_scale = _np.asarray(
        arrays["union_guide_scale"], dtype=_np.float32
    )
    base = _np.asarray(arrays["base"], dtype=_np.float32)
    roi = _np.asarray(arrays["roi"], dtype=_np.bool_)
    finite = (
        roi
        & _np.isfinite(base)
        & _np.isfinite(guide_scale)
        & _np.isfinite(union_guide_scale)
    )
    blocked = tuple(int(value) for value in getattr(graph, "blocked_vertices", ()))
    if blocked:
        finite[_np.asarray(blocked, dtype=_np.int64)] = False
    structural_costs = base + (
        _np.abs(ndotl - float(settings.shadow_preview_threshold))
        * 1.5
        * guide_scale
    )
    node_costs = _np.full(count, _np.inf, dtype=_np.float32)
    valid_cost = finite & (structural_costs > 0.0)
    node_costs[valid_cost] = union_guide_scale[valid_cost] / _np.maximum(
        0.05, structural_costs[valid_cost]
    )
    graph_static = _np.stack(
        (base, guide_scale, union_guide_scale, finite.astype(_np.float32)),
        axis=1,
    ).astype(_np.float32)

    main = _np.asarray(structure_result.main_mask, dtype=_np.bool_).reshape(-1)
    patch = _np.asarray(
        structure_result.cleaned_patch_mask, dtype=_np.bool_
    ).reshape(-1)
    selected_side = str(
        settings.id_data.get("nose_normal_sdf_selected_shadow_side", "NONE")
    ).upper()
    structure_region = (
        prepared["primary_region_mask"]
        if selected_side == "PRIMARY"
        else prepared["mirrored_region_mask"]
    )
    structure_component = _normal_detail_gpu_sdf_component_data(
        patch,
        structure_region,
        width,
        height,
    )
    main_boundary = _sdf._graph_boundary(main.tolist(), adjacency) or _np.flatnonzero(main).tolist()
    patch_boundary = _sdf._graph_boundary(patch.tolist(), adjacency) or _np.flatnonzero(patch).tolist()
    if not main_boundary or not patch_boundary:
        return None
    transverse_axis = _sdf._capture_transverse_axis(
        graph, main_boundary, patch_boundary
    )
    boundary_mid = _sdf._median(
        graph.positions[index][transverse_axis]
        for index in tuple(main_boundary) + tuple(patch_boundary)
    )
    geometric_costs = [1.0 if enabled else math.inf for enabled in finite]
    geometric_step = _sdf._typical_graph_step(graph, geometric_costs)
    band_width = max(geometric_step * 2.0, 1.0e-6)
    positions = _np.asarray(
        graph.positions, dtype=_np.float32
    )[:, transverse_axis]
    position_min = float(_np.min(positions[finite]))
    position_max = float(_np.max(positions[finite]))
    band_count = 65
    band_offset = band_count // 2
    finite_node_costs = node_costs[_np.isfinite(node_costs)]
    typical_node_cost = max(
        1.0e-6,
        float(_np.median(finite_node_costs)) if finite_node_costs.size else 1.0,
    )
    curve_span = float(anatomy_cache.get("curve_span_object", 1.0))
    attach_radius = max(0.0, float(settings.sdf_attach_radius)) * curve_span
    union_softness = max(0.0, float(settings.sdf_union_softness)) * curve_span
    corridor_slack = max(
        geometric_step * 8.0,
        union_softness * 4.0,
        attach_radius * 0.35,
    ) * typical_node_cost
    minimum_edge = min(positive_edges, default=max(geometric_step, 1.0e-6))
    distance_iterations = min(
        512,
        max(16, int(math.ceil(attach_radius / minimum_edge)) + 2),
    )
    return {
        "width": width,
        "height": height,
        "source_tangent": source_tangent,
        "curve_tangent": curve_tangent,
        "object_frames": surface_data[1],
        "covered": prepared["covered"],
        "primary_region": prepared["primary_region_mask"],
        "mirrored_region": prepared["mirrored_region_mask"],
        "max_degree": max_degree,
        "adjacency": adjacency_values.reshape(-1),
        "edge_lengths": edge_values.reshape(-1),
        "graph_static": graph_static.reshape(-1),
        "positions": positions.reshape(-1),
        "band_count": band_count,
        "band_offset": band_offset,
        "band_width": band_width,
        "position_min": position_min,
        "position_max": position_max,
        "distance_iterations": distance_iterations,
        "attach_radius": attach_radius,
        "attach_strength": float(settings.sdf_attach_strength),
        "corridor_slack": corridor_slack,
        "softness_reach": union_softness * 0.5,
        "initial_patch": structure_component["initial_patch"],
        "patch_roi": structure_component["patch_roi"],
        "patch_iterations": structure_component["patch_iterations"],
    }


def _normal_detail_gpu_sdf_component_data(
    initial_patch,
    active_region,
    width,
    height,
):
    width = int(width)
    height = int(height)
    patch = _np.asarray(initial_patch, dtype=_np.bool_).reshape(-1)
    region = _np.asarray(active_region, dtype=_np.bool_).reshape(-1)
    if patch.size != width * height or region.size != width * height:
        raise ValueError("GPU SDF component data size mismatch")
    indices = _np.flatnonzero(region | patch)
    if indices.size:
        xs = indices % width
        ys = indices // width
        x0 = max(0, int(_np.min(xs)) - 1)
        y0 = max(0, int(_np.min(ys)) - 1)
        x1 = min(width, int(_np.max(xs)) + 2)
        y1 = min(height, int(_np.max(ys)) + 2)
    else:
        x0, y0, x1, y1 = 0, 0, width, height
    roi_width = max(1, x1 - x0)
    roi_height = max(1, y1 - y0)
    return {
        "initial_patch": patch,
        "patch_roi": (x0, y0, roi_width, roi_height),
        "patch_iterations": min(256, max(roi_width, roi_height)),
    }


def _normal_detail_compose_cpu_delta_roi(base_rgba, detail_rgba, height_values, touched):
    """RNM-compose CPU height changes over the untouched session baseline."""
    base = _np.asarray(base_rgba, dtype=_np.float32).reshape(-1, 4)
    detail = _np.asarray(detail_rgba, dtype=_np.float32).reshape(-1, 4)
    height = _np.asarray(height_values, dtype=_np.float32).reshape(-1)
    active = _np.asarray(touched, dtype=_np.bool_).reshape(-1)
    result = base.copy()
    result[:, 3] = height
    blend = active & (_np.max(_np.abs(detail[:, :2] - 0.5), axis=1) > 1.0e-7)
    if _np.any(blend):
        normal_base = base[blend, :3] * 2.0 - 1.0
        normal_base /= _np.maximum(_np.linalg.norm(normal_base, axis=1)[:, None], 1.0e-8)
        normal_detail = detail[blend, :3] * 2.0 - 1.0
        normal_detail /= _np.maximum(_np.linalg.norm(normal_detail, axis=1)[:, None], 1.0e-8)
        tangent = normal_base + _np.asarray((0.0, 0.0, 1.0), dtype=_np.float32)
        adjusted = normal_detail * _np.asarray((-1.0, -1.0, 1.0), dtype=_np.float32)
        mixed = tangent * (
            _np.sum(tangent * adjusted, axis=1)
            / _np.maximum(tangent[:, 2], 1.0e-5)
        )[:, None] - adjusted
        mixed /= _np.maximum(_np.linalg.norm(mixed, axis=1)[:, None], 1.0e-8)
        result[blend, :3] = mixed * 0.5 + 0.5
    return result.reshape(-1)


class NOSE_NORMAL_OT_detail_paint_session(Operator):
    bl_idname = "nose_normal.detail_paint_session"
    bl_label = "开始法线细修"
    bl_description = "进入统一法线工作台；脸部模式识别五官，其他模式直接绘制模型法线。"
    bl_options = {"REGISTER", "UNDO"}
    target_kind: EnumProperty(name="细修对象", items=(
        ('FACE', '脸部', '识别或校准五官后绘制脸部法线'),
        ('OTHER', '其他', '跳过脸部识别，不创建脸部曲线')),
        default='FACE')

    _timer = None
    _image = None
    _obj = None
    _previous_values = None
    _mask = None
    _mask_signature = None
    _stroke_active = False
    _stroke_pending = False
    _stroke_ready_at = 0.0
    _stroke_dirty_bounds = None
    _uv_face_triangles = None
    _workspace_name = ""
    _workspace_ready = False
    _workspace_deadline = 0.0
    _radius_adjust_active = False
    _radius_adjust_center = (0.0, 0.0)
    _radius_adjust_start_distance = 1.0
    _radius_adjust_start_radius = 32.0
    _image_dirty = False
    _evaluated_obj = None
    _evaluated_inverse = None
    _clear_revision = 0
    _freeze_clear_revision = 0
    _active_paint_area_pointer = 0
    _mirror_data = None
    _freeze_image = None
    _freeze_values = None
    _freeze_dirty = False
    _active_height_mask_cache = None
    _stroke_previous_uv = None
    _stroke_previous_mirrored_uv = None
    _stroke_previous_screen_position = None
    _stroke_origin_uv = None
    _stroke_origin_mirrored_uv = None
    _stroke_reference_values = None
    _tool_sample_uv = None
    _last_stroke_apply_time = 0.0
    _last_preview_schedule_time = 0.0
    _runtime_backend = ""
    _requested_backend = "AUTO"
    _gpu_session = None
    _gpu_sdf_session = None
    _gpu_sdf_preview_pending = False
    _gpu_sdf_requested_revision = 0
    _gpu_sdf_dropped_frames = 0
    _gpu_sdf_render_count = 0
    _last_gpu_sdf_render_time = 0.0
    _gpu_fallback_reason = ""
    _gpu_dirty_bounds = None
    _gpu_fatal_error = False
    _normal_image = None
    _live_preview_image = None
    _direct_cache_dirty = False
    _last_cpu_direct_roi_pixels = 0
    _freeze_enabled = False
    _normal_detail_session_live = False
    _finish_completed = False
    _surface_gradient_transform = None
    _surface_covered_mask = None
    _surface_data = None
    _scene = None
    _session_target = None
    _head_safety_failed = False
    _last_head_safety_check = 0.0
    _gpu_paint_perf_samples = None
    _gpu_sdf_perf_samples = None
    _gpu_last_sample_count = 0
    _session_head_preview = None

    def _record_gpu_perf(self, scene, channel, started, sample_count=1):
        now = time.monotonic()
        attribute = f"_gpu_{channel}_perf_samples"
        samples = list(getattr(self, attribute, None) or ())
        samples.append(
            (
                now,
                (time.perf_counter() - float(started)) * 1000.0,
                max(1, int(sample_count)),
            )
        )
        samples, rate, p95 = _normal_detail_perf_values(samples, now)
        setattr(self, attribute, samples)
        scene[f"nose_normal_detail_gpu_{channel}_hz"] = float(rate)
        scene[f"nose_normal_detail_gpu_{channel}_p95_ms"] = float(p95)
        paint_rate = float(scene.get("nose_normal_detail_gpu_paint_hz", 0.0))
        paint_p95 = float(scene.get("nose_normal_detail_gpu_paint_p95_ms", 0.0))
        sdf_rate = float(scene.get("nose_normal_detail_gpu_sdf_hz", 0.0))
        sdf_p95 = float(scene.get("nose_normal_detail_gpu_sdf_p95_ms", 0.0))
        head_label = "Head OK" if bool(
            scene.get("nose_normal_detail_head_ok", False)
        ) else "Head FAIL"
        scene["nose_normal_detail_perf_status"] = (
            f"GPU Paint {paint_rate:.1f}Hz p95 {paint_p95:.2f}ms | "
            f"GPU SDF {sdf_rate:.1f}Hz p95 {sdf_p95:.2f}ms | {head_label}"
        )

    def _select_runtime_backend(self, settings):
        requested = str(getattr(settings, "normal_detail_backend", "AUTO")).upper()
        self._requested_backend = requested
        backend, reason = _gpu_paint.select_backend(requested)
        self._runtime_backend = backend
        self._gpu_fallback_reason = "" if backend == "GPU_COMPUTE" else str(reason)
        if backend == "GPU_COMPUTE":
            settings.normal_detail_gpu_status = f"GPU Compute: {reason}"
        elif backend == "CPU_LEGACY":
            settings.normal_detail_gpu_status = f"CPU Legacy: {reason}"
        else:
            settings.normal_detail_gpu_status = f"GPU Compute unavailable: {reason}"
        return backend

    def _validate_head_safety(self, context, *, recover=False):
        settings = context.scene.nose_toon_normal_settings
        areas = _normal_detail_view3d_areas(getattr(context, "window", None))
        status = normal_detail_head_safety_status(
            context.scene,
            settings,
            self._session_target,
            areas,
            expected_preview=getattr(self, "_session_head_preview", None),
        )
        if not status.ok and recover:
            settings.target_mesh = self._session_target
            try:
                configure_normal_detail_workspace_views(context, settings)
            except (AttributeError, ReferenceError, RuntimeError, ValueError):
                pass
            areas = _normal_detail_view3d_areas(getattr(context, "window", None))
            status = normal_detail_head_safety_status(
                context.scene,
                settings,
                self._session_target,
                areas,
            )
        context.scene["nose_normal_detail_head_status"] = status.reason
        context.scene["nose_normal_detail_head_ok"] = bool(status.ok)
        if status.ok:
            self._session_head_preview = status.preview
            self._head_safety_failed = False
            return True
        message = f"Head safety stopped painting: {status.reason}"
        context.scene["nose_normal_sdf_preview_warning"] = message
        settings.normal_detail_gpu_status = message
        self._head_safety_failed = True
        return False

    def _validate_head_safety_before_stroke(self, context):
        target = getattr(self, "_session_target", None)
        settings = context.scene.nose_toon_normal_settings
        if target is None:
            return True
        if (
            getattr(settings, "target_mesh", None) is not target
            or getattr(target, "type", None) != "MESH"
            or str(getattr(target, "name", "")).lower().startswith("eyes")
        ):
            return NOSE_NORMAL_OT_detail_paint_session._validate_head_safety(
                self,
                context,
                recover=True,
            )
        now = time.monotonic()
        if (
            now - float(getattr(self, "_last_head_safety_check", -float("inf")))
            < NORMAL_DETAIL_HEAD_SAFETY_INTERVAL
        ):
            return True
        self._last_head_safety_check = now
        return NOSE_NORMAL_OT_detail_paint_session._validate_head_safety(
            self,
            context,
            recover=True,
        )

    def _initialize_cpu_backend(self, settings=None):
        if self._image is None:
            return
        scene = getattr(self, "_scene", None) or getattr(bpy.context, "scene", None)
        settings = settings or getattr(scene, "nose_toon_normal_settings", None)
        source_width = int(self._image.size[0])
        source_height = int(self._image.size[1])
        if self._normal_image is not None:
            width = int(self._normal_image.size[0])
            height = int(self._normal_image.size[1])
        else:
            width = source_width
            height = source_height
        if self._normal_image is not None:
            self._previous_values = _normal_detail_sampled_alpha_values(
                self._normal_image,
                width,
                height,
            ).copy()
        else:
            self._previous_values = _normal_detail_cached_height_values(
                self._image,
                refresh=True,
            )
        if (source_width, source_height) != (width, height):
            self._image.scale(width, height)
        _set_normal_detail_image_height_values(self._image, self._previous_values)

        self._freeze_values = _normal_detail_cached_height_values(
            self._freeze_image,
            refresh=True,
        )
        freeze_width = int(self._freeze_image.size[0])
        freeze_height = int(self._freeze_image.size[1])
        if (freeze_width, freeze_height) != (width, height):
            self._freeze_values = _resample_normal_detail_height(
                self._freeze_values,
                freeze_width,
                freeze_height,
                width,
                height,
            )
            self._freeze_image.scale(width, height)
            _set_normal_detail_image_height_values(
                self._freeze_image,
                self._freeze_values,
            )

        mask_values = _np.asarray(self._mask, dtype=_np.bool_).reshape(-1)
        if mask_values.size != width * height:
            if mask_values.size == source_width * source_height:
                mask_values = _np.asarray(
                    _resample_boolean_mask_nearest(
                        mask_values,
                        source_width,
                        source_height,
                        width,
                        height,
                    ),
                    dtype=_np.bool_,
                )
            elif settings is not None and getattr(settings, "target_mesh", None) is not None:
                mask_values = _np.asarray(
                    normal_detail_paint_mask(
                        settings,
                        settings.target_mesh,
                        width,
                        height,
                    ),
                    dtype=_np.bool_,
                )
            else:
                raise ValueError("Paint mask cannot be aligned to the direct normal image.")
        self._mask = mask_values

        transform = getattr(self, "_surface_gradient_transform", None)
        covered = getattr(self, "_surface_covered_mask", None)
        if (
            transform is None
            or len(transform) != width * height * 4
            or covered is None
            or len(covered) != width * height
        ):
            if settings is None:
                raise ValueError("Surface settings are unavailable for CPU fallback alignment.")
            (
                self._surface_gradient_transform,
                self._surface_covered_mask,
                self._surface_data,
                _surface_mode,
            ) = _normal_detail_surface_gradient_data(
                settings,
                width,
                height,
                context=bpy.context,
                surface_data=getattr(self, "_surface_data", None),
                allow_identity=False,
            )
        if self._normal_image is not None and _np is not None:
            self._cpu_base_rgba = _np.asarray(
                _normal_detail_cached_rgba_values(self._normal_image, refresh=True),
                dtype=_np.float32,
            ).copy()
            self._cpu_initial_height = _np.asarray(self._previous_values, dtype=_np.float32).copy()
            self._cpu_delta_height = _np.full(width * height, 0.5, dtype=_np.float32)
            self._cpu_touched_mask = _np.zeros(width * height, dtype=_np.bool_)
        else:
            self._cpu_base_rgba = None
            self._cpu_initial_height = None
            self._cpu_delta_height = None
            self._cpu_touched_mask = None
        self._gpu_session = None
        self._gpu_sdf_session = None
        self._gpu_sdf_preview_pending = False
        self._gpu_sdf_requested_revision = 0
        self._gpu_sdf_dropped_frames = 0
        self._gpu_sdf_render_count = 0
        self._last_gpu_sdf_render_time = -float("inf")
        self._runtime_backend = "CPU_LEGACY"
        self._direct_cache_dirty = False
        self._last_cpu_direct_roi_pixels = 0
        face_triangles = getattr(self, "_uv_face_triangles", None)
        if face_triangles:
            self._cpu_surface_positions = _normal_detail_surface_position_map(
                face_triangles, width, height,
            )

    def _initialize_gpu_backend(self, settings):
        canonical = _normal_detail_cached_rgba_values(self._normal_image, refresh=True)
        self._gpu_session = _gpu_paint.begin_session(
            self._normal_image,
            self._freeze_image,
            self._mask,
            amplitude=_normal_detail_reference_amplitude(
                self._normal_image,
                settings,
            ),
            gradient_transform=getattr(self, "_surface_gradient_transform", None),
            surface_mask=getattr(self, "_surface_covered_mask", None),
        )
        from . import nose_toon_normal_baker_paint_baseline as paint_baseline
        paint_baseline.restore(self._gpu_session, canonical)
        self._runtime_backend = "GPU_COMPUTE"
        self._previous_values = None
        self._freeze_values = None

    def _initialize_gpu_sdf_backend(self, context, settings):
        cache = _sdf_preview_cache.get(context.scene.name)
        if cache is None:
            raise _gpu_sdf.GPUToonSDFError("SDF preview cache is unavailable")
        cache["detail_signature"] = None
        interactive_cache = cache.get("interactive_cache")
        if interactive_cache is not None:
            interactive_cache["detail_signature"] = None
        if not refresh_sdf_preview_for_scene(
            context.scene,
            rebuild_patch=False,
            interactive=False,
        ):
            raise _gpu_sdf.GPUToonSDFError(
                "Direct-normal SDF cache alignment failed"
            )
        cache = _sdf_preview_cache.get(context.scene.name, cache)
        width = int(cache.get("width", 0))
        height = int(cache.get("height", 0))
        if min(width, height) <= 0 or max(width, height) > 1024:
            raise _gpu_sdf.GPUToonSDFError(
                f"GPU SDF resolution {width}x{height} is unsupported"
            )
        result = cache.get("last_result")
        if (
            result is None
            or len(result.display_mask or ()) != width * height
        ):
            if not refresh_sdf_preview_for_scene(
                context.scene,
                rebuild_patch=False,
                interactive=False,
            ):
                raise _gpu_sdf.GPUToonSDFError(
                    "Full-resolution SDF cache refresh failed"
                )
            cache = _sdf_preview_cache.get(context.scene.name, cache)
            result = cache.get("last_result")
        if result is None:
            raise _gpu_sdf.GPUToonSDFError("SDF preview result is unavailable")

        anatomy_cache = cache.get("anatomy_cache") or {}
        curve_data = cache.get("curve_convex_data") or {}
        prepared = cache.get("prepared") or {}
        surface_data = cache.get("surface_data")
        curve_tangent = curve_data.get("tangent_normals")
        source_tangent = anatomy_cache.get("corrected_tangent_normals")
        primary_region = prepared.get("primary_region_mask")
        mirrored_region = prepared.get("mirrored_region_mask")
        if (
            surface_data is None
            or curve_tangent is None
            or source_tangent is None
            or primary_region is None
            or mirrored_region is None
        ):
            raise _gpu_sdf.GPUToonSDFError(
                "SDF cache is missing tangent-frame inputs"
            )
        preview_image = bpy.data.images.get("Nose_Normal_UE_Toon_SDF_Preview")
        if (
            preview_image is None
            or tuple(int(value) for value in preview_image.size) != (width, height)
        ):
            raise _gpu_sdf.GPUToonSDFError(
                "Full-resolution Toon/SDF display image is unavailable"
            )
        zeros = _np.zeros(width * height, dtype=_np.float32)
        light = shadow_preview_light(settings, self._session_target)
        recovery_mask = _normal_detail_gpu_sdf_recovery_mask(
            settings,
            cache,
            result,
            light,
        )
        graph_data = _normal_detail_gpu_sdf_graph_data(
            settings,
            cache,
            result,
            light,
        )
        if graph_data is None:
            raise _gpu_sdf.GPUToonSDFError(
                "GPU SDF structure graph is unavailable"
            )
        selected_side = str(
            context.scene.get("nose_normal_sdf_selected_shadow_side", "NONE")
        ).upper()
        active_region = (
            primary_region
            if selected_side == "PRIMARY"
            else mirrored_region
        )
        component_data = _normal_detail_gpu_sdf_component_data(
            result.cleaned_patch_mask,
            active_region,
            width,
            height,
        )
        self._gpu_sdf_session = _gpu_sdf.begin_session(
            self._gpu_session,
            preview_image,
            width=width,
            height=height,
            curve_tangent=curve_tangent,
            source_tangent=source_tangent,
            object_frames=surface_data[1],
            covered_mask=prepared["covered"],
            primary_region=primary_region,
            mirrored_region=mirrored_region,
            main_growth=result.main_growth_mask or zeros,
            patch_growth=result.patch_growth_mask or zeros,
            initial_main=result.main_mask or zeros,
            recovery_mask=recovery_mask,
            graph_data=graph_data,
            component_data=component_data,
            selected_side=selected_side,
            light=light,
            threshold=float(settings.shadow_preview_threshold),
            detail_depth_factor=_normal_detail_depth_factor(
                settings,
                self._normal_image,
            ),
            edge_softness=float(settings.sdf_edge_softness),
        )
        self._gpu_sdf_preview_pending = True
        self._gpu_sdf_requested_revision = int(
            context.scene.get("nose_normal_detail_revision", 0)
        )

    def _release_gpu_sdf_session(self):
        session = getattr(self, "_gpu_sdf_session", None)
        self._gpu_sdf_session = None
        if session is not None:
            _gpu_sdf.end_session(session)

    def _recover_removed_gpu_session_images(self):
        session = self._gpu_session
        if session is None:
            return
        for field, owner_field, name, prepare in (
            ("image", "_normal_image", NORMAL_DETAIL_NORMAL_IMAGE_NAME, _prepare_normal_detail_normal_image),
            ("freeze_image", "_freeze_image", NORMAL_DETAIL_FREEZE_IMAGE_NAME, _prepare_normal_detail_freeze_image),
        ):
            image = getattr(session, field, None)
            if image is None:
                continue
            try:
                valid = bpy.data.images.get(image.name) is image
            except ReferenceError:
                valid = False
            if valid:
                continue
            replacement = bpy.data.images.get(name)
            dimensions = (int(session.width), int(session.height))
            if replacement is not None and tuple(replacement.size) != dimensions:
                bpy.data.images.remove(replacement)
                replacement = None
            if replacement is None:
                replacement = bpy.data.images.new(
                    name,
                    width=dimensions[0],
                    height=dimensions[1],
                    alpha=True,
                    float_buffer=True,
                )
            prepare(replacement)
            setattr(session, field, replacement)
            setattr(self, owner_field, replacement)
            if field == "image":
                invalidate_normal_detail_normal_cache(replacement)

    def _release_gpu_session(self, *, sync):
        session = self._gpu_session
        if session is not None and sync:
            NOSE_NORMAL_OT_detail_paint_session._recover_removed_gpu_session_images(self)
            from . import nose_toon_normal_baker_paint_baseline as paint_baseline
            paint_baseline.persist(session)
        self._gpu_session = None
        if session is not None:
            _gpu_paint.end_session(session, sync=sync)

    def _sync_gpu_for_export(self):
        session = self._gpu_session
        if session is None or self._normal_image is None:
            return False
        rgba = _gpu_paint.readback_for_export(session=session)
        _set_normal_detail_image_rgba_values(self._normal_image, rgba)
        self._normal_image.use_fake_user = True
        self._normal_image.pack()
        from . import nose_toon_normal_baker_paint_baseline as paint_baseline
        paint_baseline.persist(session, rgba)
        if self._freeze_image is not None:
            freeze = _gpu_paint.readback_freeze_for_sync(session)
            _set_normal_detail_image_height_values(self._freeze_image, freeze)
            self._freeze_image.use_fake_user = True
            self._freeze_image.pack()
        _gpu_paint.rebind_display_texture(session)
        return True

    def _sync_cpu_direct_normal(self, settings, *, pack=False):
        if self._image is None or self._previous_values is None:
            return None
        width = int(self._image.size[0])
        height = int(self._image.size[1])
        direct = self._normal_image
        if direct is None or tuple(int(value) for value in direct.size) != (width, height):
            direct = _sync_normal_detail_normal_image_from_height(
                settings,
                self._previous_values,
                width,
                height,
                gradient_transform=self._surface_gradient_transform,
                surface_mask=self._surface_covered_mask,
            )
            self._stroke_dirty_bounds = None
            self._direct_cache_dirty = False
            self._last_cpu_direct_roi_pixels = width * height
        else:
            dirty = getattr(self, "_stroke_dirty_bounds", None)
            self._last_cpu_direct_roi_pixels = 0
            if dirty is not None:
                source_height = self._previous_values
                delta_height = getattr(self, "_cpu_delta_height", None)
                initial_height = getattr(self, "_cpu_initial_height", None)
                base_rgba = getattr(self, "_cpu_base_rgba", None)
                if delta_height is not None and initial_height is not None:
                    dx0, dy0, dx1, dy1 = dirty
                    current_view = _np.asarray(self._previous_values).reshape(height, width)
                    initial_view = initial_height.reshape(height, width)
                    delta_view = delta_height.reshape(height, width)
                    delta_view[dy0:dy1, dx0:dx1] = (
                        current_view[dy0:dy1, dx0:dx1]
                        - initial_view[dy0:dy1, dx0:dx1] + 0.5
                    )
                    source_height = delta_height
                roi_bounds, resolved = _gpu_paint.height_to_normal_rgba_roi(
                    source_height,
                    width,
                    height,
                    _normal_detail_reference_amplitude(direct, settings),
                    dirty,
                    gradient_transform=self._surface_gradient_transform,
                    surface_mask=self._surface_covered_mask,
                )
                if roi_bounds is not None:
                    x0, y0, x1, y1 = roi_bounds
                    if base_rgba is not None and delta_height is not None:
                        base_patch = base_rgba.reshape(height, width, 4)[y0:y1, x0:x1]
                        current_patch = _np.asarray(self._previous_values).reshape(height, width)[y0:y1, x0:x1]
                        touched_patch = self._cpu_touched_mask.reshape(height, width)[y0:y1, x0:x1]
                        resolved = _normal_detail_compose_cpu_delta_roi(
                            base_patch, resolved, current_patch, touched_patch,
                        )
                    patch_normal_detail_normal_cache_roi(
                        direct,
                        x0,
                        y0,
                        x1 - x0,
                        y1 - y0,
                        resolved,
                    )
                    self._last_cpu_direct_roi_pixels = (x1 - x0) * (y1 - y0)
                    self._direct_cache_dirty = True
                    direct[NORMAL_DETAIL_SURFACE_TRANSFORM_KEY] = "SURFACE_AWARE"
                self._stroke_dirty_bounds = None
        self._normal_image = direct
        if pack and bool(getattr(self, "_direct_cache_dirty", False)):
            cached = _normal_detail_cached_rgba_values(direct)
            _set_normal_detail_image_rgba_values(direct, cached)
            self._direct_cache_dirty = False
        if pack:
            direct.pack()
        return direct

    def _sync_for_persistence(self, *, pack=True):
        if not _normal_detail_session_owner_is_live(self):
            for key, record in tuple(_normal_detail_paint_sessions.items()):
                if isinstance(record, dict) and record.get("operator") is self:
                    _discard_stale_normal_detail_session(key, record)
            return False
        scene = self._scene
        settings = getattr(scene, "nose_toon_normal_settings", None)
        if settings is None:
            raise ValueError("Normal detail settings are unavailable for synchronization.")
        if self._runtime_backend == "GPU_COMPUTE" and self._gpu_session is not None:
            return self._sync_gpu_for_export()
        if self._image is not None and self._previous_values is not None:
            image_dirty = bool(self._image_dirty)
            if image_dirty:
                _set_normal_detail_image_height_values(
                    self._image,
                    self._previous_values,
                )
                self._image_dirty = False
                if getattr(self, "_stroke_dirty_bounds", None) is None:
                    self._stroke_dirty_bounds = (
                        0,
                        0,
                        int(self._image.size[0]),
                        int(self._image.size[1]),
                    )
            self._sync_cpu_direct_normal(settings, pack=pack)
        if (
            self._freeze_image is not None
            and self._freeze_values is not None
            and self._freeze_dirty
        ):
            freeze_values = self._freeze_values
            freeze_width = int(self._freeze_image.size[0])
            freeze_height = int(self._freeze_image.size[1])
            source_width = int(self._image.size[0])
            source_height = int(self._image.size[1])
            if (freeze_width, freeze_height) != (source_width, source_height):
                freeze_values = _resample_normal_detail_height(
                    freeze_values,
                    source_width,
                    source_height,
                    freeze_width,
                    freeze_height,
                )
            _set_normal_detail_image_height_values(
                self._freeze_image,
                freeze_values,
            )
            self._freeze_dirty = False
        if pack:
            for image in (self._image, self._normal_image, self._freeze_image):
                if image is not None:
                    image.use_fake_user = True
                    image.pack()
        return True

    def _gpu_stroke_command(
        self,
        *,
        mode,
        uv,
        mirrored_uv,
        radius,
        strength,
        falloff,
        pressure,
        mirror_u_center,
        thaw,
        stroke_start,
    ):
        if mode.startswith("SHADOW_"):
            from . import nose_toon_normal_baker_shadow_sculpt as shadow_sculpt
            shadow_sculpt.prepare(_sys.modules[__name__], bpy.context, self, stroke_start=stroke_start)
        if _normal_detail_uses_surface_brush(self, mode):
            composition = getattr(self, '_live_compose_session', None)
            surface = getattr(composition, 'canonical_surface', None)
            if surface is None or surface.closed:
                raise _gpu_paint.GPUNormalPaintError('表面绘制参考尚未准备，请重新进入法线细修。')
            self._gpu_session._normal_paint_surface = surface
            self._gpu_session._normal_paint_composition = composition
            self._gpu_session._normal_paint_world_matrix = self._obj.matrix_world.copy()
        sample_uv = self._tool_sample_uv or self._stroke_origin_uv
        mirrored_sample_uv = None
        if mirrored_uv is not None and sample_uv is not None:
            mirrored_sample_uv = (
                2.0 * float(mirror_u_center) - float(sample_uv[0]),
                float(sample_uv[1]),
            )
        return _gpu_paint.StrokeCommand(
            mode=mode,
            center_uv=tuple(float(value) for value in uv),
            mirrored_uv=mirrored_uv,
            radius=radius,
            strength=strength,
            falloff=falloff,
            pressure=pressure,
            previous_uv=self._stroke_previous_uv,
            mirrored_previous_uv=self._stroke_previous_mirrored_uv,
            stroke_origin_uv=self._stroke_origin_uv,
            mirrored_stroke_origin_uv=self._stroke_origin_mirrored_uv,
            sample_uv=sample_uv,
            mirrored_sample_uv=mirrored_sample_uv,
            thaw=thaw,
            shadow_reverse=bool(thaw),
            stroke_start=stroke_start,
        )

    def _flush_gpu_preview(self, context, *, force=False):
        # Shadow sculpt owns its dirty rectangle in the shadow session too.
        # Recover it if an intermediate live-preview tick consumed the main
        # marker before the explicit synchronization boundary. The durable
        # single-view queue is checked first: a timer may have already consumed
        # ``_gpu_dirty_bounds`` while the stroke is still held, but the queue
        # retains the union of every shadow stamp until release/export.
        _flush_settings = getattr(
            getattr(context, "scene", None), "nose_toon_normal_settings", None
        )
        _flush_shadow = bool(
            getattr(self, "_display_sculpt_mode", False)
            or str(getattr(_flush_settings, "normal_detail_brush_mode", "")).startswith("SHADOW_")
        )
        if _flush_shadow:
            _pending_bounds = getattr(self, "_single_view_pending_bounds", None)
            if _pending_bounds is not None:
                self._gpu_dirty_bounds = self._merged_bounds(
                    self._gpu_dirty_bounds, _pending_bounds
                )
            if self._gpu_dirty_bounds is None:
                session_bounds = getattr(self._gpu_session, "last_brush_bounds", None)
                if session_bounds is None:
                    session_bounds = getattr(self._gpu_session, "dirty_bounds", None)
                if session_bounds is not None:
                    self._gpu_dirty_bounds = tuple(session_bounds)
        if (
            self._runtime_backend != "GPU_COMPUTE"
            or self._gpu_session is None
            or self._normal_image is None
            or self._gpu_dirty_bounds is None
        ):
            return False
        if not force:
            now = time.monotonic()
            if now - self._last_preview_schedule_time < NORMAL_DETAIL_STROKE_PREVIEW_INTERVAL:
                return False
        live_image = getattr(self, "_live_preview_image", None)
        settings = getattr(getattr(context, "scene", None), "nose_toon_normal_settings", None)
        shadow_live = bool(
            getattr(self, "_display_sculpt_mode", False)
            or str(getattr(settings, "normal_detail_brush_mode", "")).startswith("SHADOW_")
        )
        # During a held stroke the live proxy is enough and avoids CPU readback.
        # At an explicit boundary (stroke release, mode switch, refresh, or
        # session finish), force the canonical GPU ROI into _normal_image so
        # the editable/exported normal is the same data the shadow preview used.
        if (
            not force
            and live_image is not None
            and getattr(self._gpu_session, "live_preview_texture", None) is not None
            and not shadow_live
        ):
            # Ordinary green normal painting stays on the zero-readback GPU
            # path. Shadow sculpt uses the canonical ROI as the source of the
            # visible normal field, so it deliberately falls through below;
            # the ROI readback is throttled by the existing preview interval.
            tag_normal_detail_workspace_redraw(
                getattr(context, "window", None),
                include_normal=True,
                include_toon=True,
            )
            return True
        x0, y0, x1, y1 = self._gpu_dirty_bounds
        rgba = self._gpu_session.readback_roi(
            (x0, y0, x1, y1),
            source="canonical",
        )
        patch_normal_detail_normal_cache_roi(
            self._normal_image,
            x0,
            y0,
            x1 - x0,
            y1 - y0,
            rgba,
            sync_image=bool(force),
        )
        if getattr(self, "_display_sculpt_mode", False):
            context.scene["nose_normal_shadow_normal_sync_status"] = (
                f"阴影塑形已同步法线（GPU canonical → 法线图，{(x1-x0)*(y1-y0)} 像素）"
            )
        # At the final ordinary paint boundary the resident LiveCompose GPU
        # texture is already the displayed result and _finish immediately
        # restores the direct image. Avoid resampling the same ROI into the
        # temporary proxy; shadow sculpt still needs this update while active.
        compose_resident = (
            getattr(self, "_live_compose_session", None) is not None
            and not getattr(self._live_compose_session, "closed", False)
            and not getattr(self, "_live_compose_failed", False)
        )
        skip_proxy_sync = bool(force and compose_resident and not shadow_live)
        if live_image is not None and not skip_proxy_sync:
            update_normal_detail_live_proxy_roi(
                self._normal_image,
                live_image,
                x0,
                y0,
                x1 - x0,
                y1 - y0,
            )
        if not force and shadow_live:
            # Keep the canonical ROI dirty for the release boundary while the
            # low-resolution normal proxy receives immediate visual feedback.
            tag_normal_detail_workspace_redraw(
                getattr(context, "window", None), include_normal=True, include_toon=True
            )
            return True
        self._gpu_dirty_bounds = None
        if hasattr(self._gpu_session, "last_brush_bounds"):
            self._gpu_session.last_brush_bounds = None
        if getattr(self, "_display_sculpt_mode", False) and hasattr(self._gpu_session, "dirty_bounds"):
            self._gpu_session.dirty_bounds = None
        # The canonical ROI is now resident in the formal Image as well; do
        # not make the explicit-refresh path read the same pixels a second
        # time through single-view's durable pending queue.
        if hasattr(self, "_single_view_pending_bounds"):
            self._single_view_pending_bounds = None
        try:
            display_image = live_image or self._normal_image
            session_target = getattr(self, "_session_target", None)
            _multitarget_update_live_normal_display(
                context,
                display_image,
                session_target,
            )
            _normal_detail_bind_live_preview_image(
                context,
                session_target,
                display_image,
            )
        except (AttributeError, RuntimeError, TypeError, ValueError):
            pass
        tag_normal_detail_workspace_redraw(
            getattr(context, "window", None), include_normal=True, include_toon=True
        )
        return True

    def _restore_live_preview_image(self, context):
        proxy = getattr(self, "_live_preview_image", None)
        if proxy is None:
            return
        direct = getattr(self, "_normal_image", None)
        target = getattr(self, "_session_target", None)
        if direct is not None and target is not None:
            _multitarget_update_live_normal_display(context, direct, target)
            _normal_detail_bind_live_preview_image(context, target, direct)
        if bpy.data.images.get(proxy.name) is proxy:
            bpy.data.images.remove(proxy)
        self._live_preview_image = None

    def _handle_gpu_failure(self, context, exc):
        reason = f"GPU compute backend failed: {exc}"
        self._gpu_fallback_reason = reason
        settings = context.scene.nose_toon_normal_settings
        try:
            self._release_gpu_sdf_session()
        except Exception as sdf_release_exc:
            reason = f"{reason}; SDF release failed: {sdf_release_exc}"
            self._gpu_fallback_reason = reason
        failed_session = self._gpu_session
        if failed_session is not None:
            transform = getattr(failed_session, "gradient_transform_values", None)
            covered = getattr(failed_session, "surface_mask_values", None)
            if transform is not None and covered is not None:
                self._surface_gradient_transform = transform.copy()
                self._surface_covered_mask = covered.copy()
        stroke_reference_values = None
        preserve_stroke_reference = (
            self._requested_backend == "AUTO"
            and self._gpu_session is not None
            and getattr(self, "_stroke_origin_uv", None) is not None
            and str(getattr(settings, "normal_detail_brush_mode", ""))
            in _detail.ADVANCED_BRUSH_MODES
        )
        if preserve_stroke_reference:
            try:
                reference_rgba = _gpu_paint.readback_stroke_reference(
                    self._gpu_session
                )
                if _np is not None:
                    stroke_reference_values = _np.asarray(
                        reference_rgba,
                        dtype=_np.float32,
                    ).reshape(-1, 4)[:, 3].copy()
                else:
                    stroke_reference_values = [
                        float(reference_rgba[index])
                        for index in range(3, len(reference_rgba), 4)
                    ]
            except Exception as reference_exc:
                reason = f"{reason}; stroke reference readback failed: {reference_exc}"
                self._gpu_fallback_reason = reason
        try:
            self._sync_gpu_for_export()
        except Exception as sync_exc:
            reason = f"{reason}; synchronization failed: {sync_exc}"
            self._gpu_fallback_reason = reason
        try:
            self._release_gpu_session(sync=False)
        except Exception:
            self._gpu_session = None
        try:
            NOSE_NORMAL_OT_detail_paint_session._restore_live_preview_image(self, context)
        except Exception as preview_exc:
            reason = f"{reason}; live preview cleanup failed: {preview_exc}"
            self._gpu_fallback_reason = reason
        if self._requested_backend == "AUTO":
            self._runtime_backend = "CPU_LEGACY"
            self._initialize_cpu_backend()
            if stroke_reference_values is not None:
                self._stroke_reference_values = stroke_reference_values
            settings.normal_detail_gpu_status = f"CPU Legacy fallback: {reason}"
            self._gpu_fatal_error = False
            if hasattr(context.scene, "get"):
                schedule_sdf_preview_refresh(
                    context.scene,
                    rebuild_patch=False,
                    interactive=True,
                )
            return True
        settings.normal_detail_gpu_status = f"GPU Compute stopped: {reason}"
        self._runtime_backend = "ERROR"
        self._gpu_fatal_error = True
        return False

    def _cancel_invoke(self, context, key, exc):
        context.scene["nose_normal_detail_paint_active"] = False
        self._normal_detail_session_live = False
        try:
            self._release_gpu_sdf_session()
        except Exception:
            self._gpu_sdf_session = None
        try:
            self._release_gpu_session(sync=False)
        except Exception:
            self._gpu_session = None
        try:
            NOSE_NORMAL_OT_detail_paint_session._restore_live_preview_image(self, context)
        except Exception:
            self._live_preview_image = None
        if self._timer is not None:
            try:
                context.window_manager.event_timer_remove(self._timer)
            except (AttributeError, ReferenceError, RuntimeError):
                pass
            self._timer = None
        record = _normal_detail_paint_sessions.get(key)
        if isinstance(record, dict) and record.get("operator") is self:
            record["operator"] = None
        restore_error = None
        try:
            restore_normal_detail_paint_workspace(context)
        except Exception as cleanup_exc:
            restore_error = cleanup_exc
        finally:
            _normal_detail_paint_sessions.pop(key, None)
        self._stroke_active = False
        self._stroke_pending = False
        self._workspace_ready = False
        self._evaluated_obj = None
        self._evaluated_inverse = None
        self._cpu_surface_positions = None
        self._global_surface_positions = None
        self._global_secondary_surface_positions = None
        self._surface_position_two_layer_safe = False
        self._gpu_island_mask_texture_cache = {}
        self._gpu_island_position_texture_cache = {}
        self._cpu_island_position_cache = {}
        self._active_position_island_key = None
        self._cpu_base_rgba = None
        self._cpu_initial_height = None
        self._cpu_delta_height = None
        self._cpu_touched_mask = None
        message = str(exc)
        if restore_error is not None:
            message = f"{message}; 工作区恢复失败：{restore_error}"
        self.report({"ERROR"}, message)
        return {"CANCELLED"}

    @staticmethod
    def _merged_bounds(first, second):
        if first is None:

            return second
        if second is None:
            return first
        return (
            min(first[0], second[0]),
            min(first[1], second[1]),
            max(first[2], second[2]),
            max(first[3], second[3]),
        )
    def invoke(self, context, _event):
        self._finish_completed = False
        # BVH entries belong to this paint session's evaluated geometry.  Drop
        # any transient meshes left by an earlier session before first hit.
        _NORMAL_DETAIL_BVH_CACHE.clear()
        scene = context.scene
        settings = scene.nose_toon_normal_settings
        # Always show the complete v0.11.2 brush palette when a paint session opens.
        # Users can collapse the section again after choosing a tool.
        settings.normal_detail_expanded = True
        if _prune_stale_normal_detail_paint_sessions():
            message = "已有法线细修会话正在运行，请先结束当前会话。"
            settings.normal_detail_gpu_status = message
            self.report({"ERROR"}, message)
            return {"CANCELLED"}
        # Each new painting workspace starts with its editable Rembrandt
        # inputs visible. Artists can hide them again within the session.
        settings.sdf_show_region_curve = True
        settings.sdf_show_profile_curve = True
        # Start each new session at a predictable screen-space brush size,
        # including files that saved a much larger radius in an older version.
        scene.pop("nose_normal_detail_native_radius_synced", None)
        settings.normal_detail_brush_radius = 32.0
        settings.groom_brush_radius = 32.0
        self._active_height_mask_cache = None
        self._mask_base = None
        self._active_island_key = None
        self._island_mask_cache = {}
        self._gpu_island_mask_texture_cache = {}
        self._gpu_island_position_texture_cache = {}
        self._cpu_island_position_cache = {}
        self._active_position_island_key = None
        self._uv_island_data = None
        self._surface_position_ambiguity = None
        self._global_surface_positions = None
        self._global_secondary_surface_positions = None
        self._surface_position_two_layer_safe = False
        self._using_global_surface_positions = False
        settings.normal_detail_preview_mode = "COMPOSED_NORMAL"
        self._radius_adjust_active = False
        self._radius_adjust_center = (0.0, 0.0)
        self._radius_adjust_start_distance = 1.0
        self._radius_adjust_start_radius = float(settings.normal_detail_brush_radius)
        self._image_dirty = False
        self._active_paint_area_pointer = 0
        self._freeze_image = None
        self._freeze_values = None
        self._freeze_dirty = False
        self._stroke_previous_uv = None
        self._stroke_previous_mirrored_uv = None
        self._stroke_previous_screen_position = None
        self._stroke_origin_uv = None
        self._stroke_origin_mirrored_uv = None
        self._stroke_reference_values = None
        self._tool_sample_uv = None
        self._last_stroke_apply_time = 0.0
        self._last_preview_schedule_time = 0.0
        self._mirror_data = None
        self._shadow_mirror_data = None
        self._runtime_backend = ""
        self._requested_backend = str(settings.normal_detail_backend).upper()
        self._gpu_session = None
        self._gpu_sdf_session = None
        self._gpu_fallback_reason = ""
        self._gpu_dirty_bounds = None
        self._gpu_fatal_error = False
        self._normal_image = None
        self._live_preview_image = None
        self._direct_cache_dirty = False
        self._last_cpu_direct_roi_pixels = 0
        self._freeze_enabled = False
        self._surface_gradient_transform = None
        self._surface_covered_mask = None
        self._surface_data = None
        self._cpu_surface_positions = None
        self._global_surface_positions = None
        self._global_secondary_surface_positions = None
        self._surface_position_two_layer_safe = False
        self._gpu_island_mask_texture_cache = {}
        self._gpu_island_position_texture_cache = {}
        self._cpu_island_position_cache = {}
        self._active_position_island_key = None
        self._cpu_base_rgba = None
        self._cpu_initial_height = None
        self._cpu_delta_height = None
        self._cpu_touched_mask = None
        self._scene = scene
        self._session_target = None
        self._head_safety_failed = False
        self._last_head_safety_check = -float("inf")
        self._gpu_paint_perf_samples = []
        self._gpu_sdf_perf_samples = []
        self._gpu_last_sample_count = 0
        self._session_head_preview = None
        scene["nose_normal_detail_gpu_paint_hz"] = 0.0
        scene["nose_normal_detail_gpu_paint_p95_ms"] = 0.0
        scene["nose_normal_detail_gpu_sdf_hz"] = 0.0
        scene["nose_normal_detail_gpu_sdf_p95_ms"] = 0.0
        scene["nose_normal_detail_head_ok"] = False

        try:
            obj = normal_detail_head_target(context, settings)
        except (RuntimeError, ValueError) as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
        if obj is None:
            self.report({"ERROR"}, scene.get(_MULTITARGET_STATUS_KEY, "请选择有效的脸部网格。"))
            return {"CANCELLED"}

        try:
            if not _face_setup.prepare_start(context, obj, self.target_kind):
                return {'CANCELLED'}
        except (ValueError, RuntimeError) as exc:
            self.report({'ERROR'}, str(exc))
            return {'CANCELLED'}
        self._session_target = obj
        settings.target_mesh = obj
        backend = self._select_runtime_backend(settings)
        if backend == "ERROR":
            self.report({"ERROR"}, settings.normal_detail_gpu_status)
            scene["nose_normal_detail_paint_active"] = False
            return {"CANCELLED"}
        active = context.view_layer.objects.active
        key = _normal_detail_session_key(context.window)
        scene["nose_normal_detail_previous_workspace"] = context.window.workspace.name
        _normal_detail_paint_sessions[key] = {
            "previous_workspace_name": context.window.workspace.name,
            "active_object_name": active.name if active is not None else "",
            "active_object_mode": active.mode if active is not None else "OBJECT",
            "selected_object_names": tuple(selected.name for selected in context.selected_objects),
            "operator": self,
            "runtime_backend": backend,
            "target_object_name": obj.name,
            "live": True,
            "window": context.window,
            "scene": scene,
        }
        self._normal_detail_session_live = True

        try:
            # Saved scene flags/images do not contain the runtime SDF cache.
            # Rebuild it after reopen/reload, even if the preview was active.
            if not _single_view.preview_ready(scene, obj):
                preview_result = bpy.ops.nose_normal.preview_sdf_toon_shadow()
                if "FINISHED" not in preview_result:
                    raise ValueError("无法启动 SDF Toon 预览。")

            image = ensure_normal_detail_height_image(settings)
            surface_width = int(
                getattr(settings, "resolution", int(image.size[0]))
            )
            surface_height = int(
                getattr(settings, "resolution", int(image.size[1]))
            )
            (
                self._surface_gradient_transform,
                self._surface_covered_mask,
                surface_data,
                _surface_mode,
            ) = _normal_detail_surface_gradient_data(
                settings,
                surface_width,
                surface_height,
                context=context,
                allow_identity=False,
            )
            self._surface_data = surface_data
            normal_image = ensure_normal_detail_normal_image(
                settings,
                context=context,
                surface_data=surface_data,
            )
            freeze_image = ensure_normal_detail_freeze_image(settings)
            self._image = image
            self._normal_image = normal_image
            self._freeze_image = freeze_image
            preview_image = bpy.data.images.get("Nose_Normal_UE_Toon_SDF_Preview")
            if preview_image is not None:
                material = sdf_preview_material_for_image(preview_image, active_uv_map_name(obj))
                assign_preview_material(context, obj, material)
            if not prime_normal_detail_paint_interaction(context, settings, obj, image):
                raise ValueError("无法初始化法线细修画布。")
            # Material/canvas setup may re-create the direct image. Normalize
            # opaque import alpha only after that setup, before GPU/CPU snapshots.
            _normal_detail_prepare_paint_alpha(self._normal_image)
            for selected in context.selected_objects:
                selected.select_set(False)
            obj.select_set(True)
            context.view_layer.objects.active = obj
            # Enter Texture Paint only after the dedicated workspace has been
            # selected and its stale saved tool has been sanitized.
            self._mask = normal_detail_paint_mask(
                settings,
                obj,
                int(normal_image.size[0]),
                int(normal_image.size[1]),
            )
            self._mask_signature = _normal_detail_paint_mask_signature(settings)
            self._freeze_dirty = False
            if _np is not None:
                self._mask = _np.asarray(self._mask, dtype=_np.bool_)
            self._mask_base = self._mask
            self._active_island_key = None
            self._island_mask_cache = {}
            self._freeze_enabled = True
            if backend == "GPU_COMPUTE":
                try:
                    self._initialize_gpu_backend(settings)
                    self._initialize_gpu_sdf_backend(context, settings)
                    self._live_preview_image = ensure_normal_detail_live_proxy_image(
                        settings,
                        self._normal_image,
                    )
                    self._gpu_session.bind_live_preview_image(
                        self._live_preview_image
                    )
                except Exception as exc:
                    try:
                        self._release_gpu_sdf_session()
                    except Exception:
                        self._gpu_sdf_session = None
                    if self._requested_backend != "AUTO":
                        raise ValueError(f"GPU Compute 初始化失败：{exc}") from exc
                    try:
                        self._release_gpu_session(sync=False)
                    except Exception:
                        self._gpu_session = None
                    self._gpu_fallback_reason = str(exc)
                    self._live_preview_image = None
                    self._runtime_backend = "CPU_LEGACY"
                    settings.normal_detail_gpu_status = f"CPU Legacy fallback: {exc}"
                    self._initialize_cpu_backend()
            else:
                self._initialize_cpu_backend()
            evaluated = obj.evaluated_get(context.evaluated_depsgraph_get())
            self._evaluated_obj = evaluated
            self._evaluated_inverse = evaluated.matrix_world.inverted_safe()
            self._uv_face_triangles = _normal_detail_uv_face_triangles(evaluated)
            self._uv_island_data = _normal_detail_uv_islands(obj, evaluated=evaluated)
            (
                surface_positions,
                secondary_surface_positions,
                surface_ambiguity,
                surface_owner_overflow,
            ) = _normal_detail_surface_position_layers(
                self._uv_face_triangles,
                int(self._normal_image.size[0]),
                int(self._normal_image.size[1]),
            )
            self._surface_position_ambiguity = surface_ambiguity
            ambiguity_count = int(_np.count_nonzero(surface_ambiguity))
            overflow_count = int(_np.count_nonzero(surface_owner_overflow))
            # Triangulated UV boundaries can create a tiny third-owner fringe
            # from half-texel raster overlap. It is safe to use the two real
            # surface layers when that fringe stays below one percent.
            self._surface_position_two_layer_safe = overflow_count <= max(
                64, int(ambiguity_count * 0.01)
            )
            has_secondary_positions = bool(
                _np.any(secondary_surface_positions[..., 3] > 0.5)
            )
            self._global_surface_positions = surface_positions
            self._global_secondary_surface_positions = (
                secondary_surface_positions if has_secondary_positions else None
            )
            self._using_global_surface_positions = True
            if self._runtime_backend == "GPU_COMPUTE":
                self._gpu_session.set_surface_positions(
                    surface_positions,
                    self._global_secondary_surface_positions
                    if self._surface_position_two_layer_safe else None,
                )
                self._gpu_island_mask_texture_cache = {
                    ("__GLOBAL__",): self._gpu_session.mask_texture
                }
                self._gpu_island_position_texture_cache = {
                    ("__GLOBAL__",): (
                        self._gpu_session.position_texture,
                        getattr(self._gpu_session, "position_texture_secondary", None),
                        self._gpu_session.position_decode_matrix,
                    )
                }
                self._cpu_surface_positions = None
            else:
                self._cpu_surface_positions = surface_positions
            self._active_position_island_key = ("__GLOBAL__",)
            self._mirror_data = _normal_detail_object_mirror_data(evaluated)
            if not self._uv_face_triangles:
                raise ValueError("Head 需要有效的活动 UV，才能进行表面法线细修。")
            self._stroke_dirty_bounds = None
            _previous_workspace, workspace, left_area, _right_area = (
                ensure_normal_detail_paint_workspace(context)
            )
        except Exception as exc:
            return self._cancel_invoke(context, key, exc)

        try:
            self._image = image
            self._normal_image = normal_image
            self._obj = obj
            session_record = _normal_detail_paint_sessions.get(key)
            if isinstance(session_record, dict):
                session_record["runtime_backend"] = self._runtime_backend
            self._workspace_name = workspace.name
            self._workspace_ready = left_area is not None
            self._workspace_deadline = time.monotonic() + 2.0
            self._freeze_clear_revision = int(
                scene.get("nose_normal_detail_freeze_clear_revision", 0)
            )
            self._clear_revision = int(
                scene.get("nose_normal_detail_clear_revision", 0)
            )
            scene["nose_normal_detail_paint_active"] = True
            cache = _sdf_preview_cache.get(scene.name, {})
            result = cache.get("last_result")
            if result is not None:
                update_normal_detail_workbench_images(
                    result,
                    settings,
                    int(cache.get("width", settings.shadow_preview_resolution)),
                    int(cache.get("height", settings.shadow_preview_resolution)),
                    base_tangent_normals=cache.get("convex_data", {}).get(
                        "curve_tangent_normals"
                    ),
                )
                _normal_detail_display_nodes(obj)
            if self._workspace_ready:
                if obj.mode != "OBJECT":
                    bpy.ops.object.mode_set(mode="OBJECT")
                bpy.ops.object.mode_set(mode="TEXTURE_PAINT")
                if not configure_normal_detail_brush(settings):
                    raise ValueError("The add-on brush could not be initialized.")
                configure_normal_detail_workspace_views(context, settings)
                if self._live_preview_image is not None:
                    _multitarget_update_live_normal_display(
                        context, self._live_preview_image, obj
                    )
                    _normal_detail_bind_live_preview_image(
                        context, obj, self._live_preview_image
                    )
                    if self._gpu_session is not None:
                        self._gpu_session.bind_live_preview_image(
                            self._live_preview_image
                        )
                if not self._validate_head_safety(context, recover=True):
                    raise ValueError(
                        context.scene["nose_normal_sdf_preview_warning"]
                    )
            if self._runtime_backend == "GPU_COMPUTE":
                self._service_gpu_sdf_preview(context, force=True)
            else:
                schedule_sdf_preview_refresh(
                    scene,
                    rebuild_patch=False,
                    interactive=True,
                )
            # Fragment previews sample the painted GPU image directly. Give
            # their bounded 60 Hz presenter enough timer opportunities without
            # the old 31 Hz scheduler halving its effective refresh cadence.
            timer_interval = (
                (1.0 / 120.0 if _universal.is_universal(settings.target_mesh)
                 else NORMAL_DETAIL_GPU_SDF_INTERVAL)
                if self._runtime_backend == "GPU_COMPUTE"
                else 0.05
            )
            self._timer = context.window_manager.event_timer_add(
                timer_interval,
                window=context.window,
            )
            context.window_manager.modal_handler_add(self)
        except Exception as exc:
            return self._cancel_invoke(context, key, exc)
        return {"RUNNING_MODAL"}
    def _paint_areas(self, context):
        session = _normal_detail_paint_sessions.get(
            _normal_detail_session_key(context.window),
            {},
        )
        pointers = tuple(int(value) for value in session.get("paint_area_pointers", ()))
        areas = _normal_detail_view3d_areas(context.window)
        paint_areas = _normal_detail_resolve_paint_areas(areas, pointers)
        if not pointers and paint_areas:
            session["paint_area_pointers"] = tuple(int(area.as_pointer()) for area in paint_areas)
        return paint_areas

    def _paint_area_for_event(self, context, event):
        paint_area = next(
            (
                area
                for area in self._paint_areas(context)
                if _event_inside_window_region(event, area)
            ),
            None,
        )
        if paint_area is not None:
            return paint_area
        # The right duplicate is deliberately read-only. Make that visible
        # instead of silently dropping a stroke from its viewport.
        if any(
            _event_inside_window_region(event, area)
            for area in _normal_detail_view3d_areas(context.window)
        ):
            context.scene["nose_normal_detail_brush_status"] = (
                "Right normal pane is preview-only. Paint in the left Toon pane."
            )
        return None


    def _paint_area_from_pointer(self, context, pointer):
        return next(
            (
                paint_area
                for paint_area in self._paint_areas(context)
                if int(paint_area.as_pointer()) == int(pointer)
            ),
            None,
        )

    @staticmethod
    def _curve_edit_active(context):
        active = getattr(context.view_layer.objects, "active", None)
        return bool(
            active is not None
            and active.type == "CURVE"
            and active.mode == "EDIT"
            and active.name in {REGION_OUTLINE_OBJECT_NAME, CHEEK_PROFILE_OBJECT_NAME}
        )
    def _refresh_mask(self, settings):
        signature = _normal_detail_paint_mask_signature(settings)
        current_signature = self._mask_signature
        if signature == current_signature:
            return
        if (
            signature == ("WHOLE_HEAD",)
            and current_signature
            and current_signature[0] == "WHOLE_HEAD"
        ):
            # Accept the pre-v0.11.21 expanded signature without rebuilding.
            self._mask_signature = signature
            return
        mask_image = (
            self._normal_image
            if self._runtime_backend == "GPU_COMPUTE" and self._normal_image is not None
            else self._image
        )
        mask = normal_detail_paint_mask(
            settings,
            self._obj,
            int(mask_image.size[0]),
            int(mask_image.size[1]),
        )
        self._mask = _np.asarray(mask, dtype=_np.bool_) if _np is not None else mask
        self._mask_base = self._mask
        self._active_island_key = None
        self._island_mask_cache = {}
        # ``np.any(mask)`` on a 2K/4K canvas is surprisingly expensive when
        # performed for every mouse event.  Keep the result alongside the
        # island mask cache; mask contents only change when the mask
        # signature/island is rebuilt (or a freeze mask is edited).
        self._island_paintable_cache = {}
        self._gpu_island_mask_texture_cache = {}
        if self._runtime_backend == "GPU_COMPUTE" and self._gpu_session is not None:
            self._gpu_session.update_mask(self._mask)
            mask_texture = getattr(self._gpu_session, "mask_texture", None)
            if mask_texture is not None:
                self._gpu_island_mask_texture_cache[("__GLOBAL__",)] = mask_texture
        self._mask_signature = signature
        self._active_height_mask_cache = None

    def _set_brush_islands(
        self, settings, polygon_index, mirrored_polygon_index=None,
        *, brush_regions=None, screen_surface=False,
    ):
        # Keep screen-space clipping exact while avoiding complete 2K/4K
        # texture rebuilds on every polygon transition. The whole-head map is
        # valid unless this brush actually touches shared UV texels.
        ambiguity = getattr(self, "_surface_position_ambiguity", None)
        use_global_positions = screen_surface or (
            bool(brush_regions)
            and ambiguity is not None
            and (
                (
                    self._runtime_backend == "GPU_COMPUTE"
                    and bool(getattr(self, "_surface_position_two_layer_safe", False))
                )
                or not _normal_detail_brush_regions_have_ambiguity(
                    ambiguity, brush_regions
                )
            )
        )
        islands = self._uv_island_data
        if islands is None:
            islands = _normal_detail_uv_islands(
                self._obj, evaluated=self._evaluated_obj
            )
            self._uv_island_data = islands
        polygon_islands = islands[0]
        if use_global_positions:
            key = ("__GLOBAL__",)
            mask = self._mask_base
        else:
            key = tuple(sorted({
                polygon_islands[int(index)] for index in
                (polygon_index, mirrored_polygon_index) if index is not None
            }))
            cache = self._island_mask_cache
            mask = cache.get(key)
            if mask is None:
                width = int(
                    self._normal_image.size[0]
                    if self._normal_image is not None else self._image.size[0]
                )
                height = int(
                    self._normal_image.size[1]
                    if self._normal_image is not None else self._image.size[1]
                )
                mask = normal_detail_paint_mask(
                    settings, self._obj, width, height,
                    hit_polygon_index=polygon_index,
                    mirrored_polygon_index=mirrored_polygon_index,
                    island_data=islands,
                    base_mask=self._mask_base,
                )
                if _np is not None:
                    mask = _np.asarray(mask, dtype=_np.bool_)
                if len(cache) >= 4:
                    cache.pop(next(iter(cache)))
                cache[key] = mask

        mask_changed = key != self._active_island_key
        self._mask = mask
        self._active_island_key = key
        paintable_cache = getattr(self, "_island_paintable_cache", None)
        if paintable_cache is None:
            paintable_cache = self._island_paintable_cache = {}
        if key not in paintable_cache:
            paintable_cache[key] = (
                bool(_np.any(mask)) if _np is not None else any(mask)
            )
        self._active_island_paintable = bool(paintable_cache[key])
        self._active_height_mask_cache = None
        if not self._active_island_paintable:
            scene = getattr(self, "_scene", None)
            if scene is not None:
                scene["nose_normal_detail_brush_status"] = (
                    "笔刷命中的 UV 岛没有可写纹素；请检查活动 UV。"
                )
            return False

        if (
            mask_changed
            and self._runtime_backend == "GPU_COMPUTE"
            and self._gpu_session is not None
        ):
            gpu_masks = getattr(self, "_gpu_island_mask_texture_cache", None)
            if gpu_masks is None:
                gpu_masks = {}
                self._gpu_island_mask_texture_cache = gpu_masks
            cached_texture = gpu_masks.get(key)
            if cached_texture is None:
                self._gpu_session.update_mask(mask)
                cached_texture = getattr(self._gpu_session, "mask_texture", None)
                if len(gpu_masks) >= 4:
                    for stale_key in tuple(gpu_masks):
                        if stale_key != ("__GLOBAL__",):
                            gpu_masks.pop(stale_key)
                            break
                if cached_texture is not None:
                    gpu_masks[key] = cached_texture
            else:
                self._gpu_session.mask_texture = cached_texture

        # A precise map is needed only where UV ownership is ambiguous. The
        # primary visible island owns screen clipping; mirrored UV stamps are
        # deliberately handled by their paired mask and UV centre.
        active_position_key = getattr(self, "_active_position_island_key", None)
        if use_global_positions:
            position_key = ("__GLOBAL__",)
            if position_key != active_position_key:
                if (
                    self._runtime_backend == "GPU_COMPUTE"
                    and self._gpu_session is not None
                ):
                    gpu_positions = getattr(
                        self, "_gpu_island_position_texture_cache", None
                    ) or {}
                    self._gpu_island_position_texture_cache = gpu_positions
                    cached = gpu_positions.get(position_key)
                    if cached is None:
                        positions = getattr(self, "_global_surface_positions", None)
                        if positions is not None:
                            self._gpu_session.set_surface_positions(
                                positions,
                                getattr(self, "_global_secondary_surface_positions", None)
                                if bool(getattr(self, "_surface_position_two_layer_safe", False))
                                else None,
                            )
                            texture = getattr(
                                self._gpu_session, "position_texture", None
                            )
                            secondary_texture = getattr(
                                self._gpu_session, "position_texture_secondary", None
                            )
                            decode = getattr(
                                self._gpu_session, "position_decode_matrix", None
                            )
                            if texture is not None:
                                gpu_positions[position_key] = (
                                    texture, secondary_texture, decode
                                )
                    else:
                        (
                            self._gpu_session.position_texture,
                            self._gpu_session.position_texture_secondary,
                            self._gpu_session.position_decode_matrix,
                        ) = cached
                else:
                    self._cpu_surface_positions = getattr(
                        self, "_global_surface_positions", None
                    )
                self._active_position_island_key = position_key
            self._using_global_surface_positions = True
        else:
            position_key = (polygon_islands[int(polygon_index)],)
            if position_key != active_position_key:
                width = int(
                    self._normal_image.size[0]
                    if self._normal_image is not None else self._image.size[0]
                )
                height = int(
                    self._normal_image.size[1]
                    if self._normal_image is not None else self._image.size[1]
                )
                if (
                    self._runtime_backend == "GPU_COMPUTE"
                    and self._gpu_session is not None
                ):
                    gpu_positions = getattr(
                        self, "_gpu_island_position_texture_cache", None
                    )
                    if gpu_positions is None:
                        gpu_positions = {}
                        self._gpu_island_position_texture_cache = gpu_positions
                    cached = gpu_positions.get(position_key)
                    if cached is None:
                        positions = _normal_detail_island_surface_position_map(
                            self._uv_face_triangles, polygon_islands,
                            position_key, width, height,
                            base_positions=getattr(
                                self, "_global_surface_positions", None
                            ),
                            ambiguity=ambiguity,
                        )
                        self._gpu_session.set_surface_positions(positions)
                        position_texture = getattr(
                            self._gpu_session, "position_texture", None
                        )
                        position_decode_matrix = getattr(
                            self._gpu_session, "position_decode_matrix", None
                        )
                        cached = (
                            (
                                position_texture,
                                getattr(self._gpu_session, "position_texture_secondary", None),
                                position_decode_matrix,
                            )
                            if position_texture is not None else None
                        )
                        limit = 3 if max(width, height) <= 2048 else 2
                        if len(gpu_positions) >= limit:
                            gpu_positions.pop(next(iter(gpu_positions)))
                        if cached is not None:
                            gpu_positions[position_key] = cached
                    else:
                        (
                            self._gpu_session.position_texture,
                            self._gpu_session.position_texture_secondary,
                            self._gpu_session.position_decode_matrix,
                        ) = cached
                else:
                    cpu_positions = getattr(
                        self, "_cpu_island_position_cache", None
                    )
                    if cpu_positions is None:
                        cpu_positions = {}
                        self._cpu_island_position_cache = cpu_positions
                    positions = cpu_positions.get(position_key)
                    if positions is None:
                        positions = _normal_detail_island_surface_position_map(
                            self._uv_face_triangles, polygon_islands,
                            position_key, width, height,
                            base_positions=getattr(
                                self, "_global_surface_positions", None
                            ),
                            ambiguity=ambiguity,
                        )
                        if len(cpu_positions) >= 2:
                            cpu_positions.pop(next(iter(cpu_positions)))
                        cpu_positions[position_key] = positions
                    self._cpu_surface_positions = positions
                self._active_position_island_key = position_key
                self._using_global_surface_positions = False
        return True
    def _active_height_mask(self):
        if self._freeze_values is None or not bool(getattr(self, "_freeze_enabled", False)):
            return _np.asarray(self._mask, dtype=_np.float32) if _np is not None else self._mask
        if self._active_height_mask_cache is None:
            if _np is not None:
                self._active_height_mask_cache = (
                    _np.asarray(self._mask, dtype=_np.float32)
                    * (1.0 - _np.clip(_np.asarray(self._freeze_values, dtype=_np.float32), 0.0, 1.0))
                )
            else:
                self._active_height_mask_cache = [
                    float(mask_value) * (1.0 - max(0.0, min(1.0, float(freeze_value))))
                    for mask_value, freeze_value in zip(self._mask, self._freeze_values)
                ]
        return self._active_height_mask_cache
    @staticmethod
    def _set_symmetry_status(scene, symmetric, mirrored_uv, mirror_pixels):
        scene["nose_normal_detail_last_mirror_pixels"] = int(max(0, mirror_pixels))
        if not symmetric:
            scene["nose_normal_detail_symmetry_status"] = "未启用对称"
        elif mirrored_uv is None:
            scene["nose_normal_detail_symmetry_status"] = "对称失败：未找到对侧表面"
        elif mirror_pixels <= 0:
            scene["nose_normal_detail_symmetry_status"] = "对称未写入：遮罩或 UV 可能阻挡"
        else:
            scene["nose_normal_detail_symmetry_status"] = f"本次对称影响像素：{int(mirror_pixels)}"

    def _schedule_stroke_preview_refresh(self, context):
        if self._runtime_backend == "GPU_COMPUTE":
            if bool(getattr(self, "_gpu_sdf_preview_pending", False)):
                self._gpu_sdf_dropped_frames = int(
                    getattr(self, "_gpu_sdf_dropped_frames", 0)
                ) + 1
            self._gpu_sdf_preview_pending = True
            self._gpu_sdf_requested_revision = int(
                context.scene.get("nose_normal_detail_revision", 0)
            )
            context.scene["nose_normal_detail_perf_status"] = "GPU Paint 120Hz / GPU SDF 30Hz"
            return
        now = time.monotonic()
        if now - self._last_preview_schedule_time < NORMAL_DETAIL_STROKE_PREVIEW_INTERVAL:
            context.scene["nose_normal_detail_perf_status"] = "绘制中：快速 128"
            return
        self._last_preview_schedule_time = now
        settings = context.scene.nose_toon_normal_settings
        if self._runtime_backend == "GPU_COMPUTE":
            try:
                self._flush_gpu_preview(context, force=True)
            except _gpu_paint.GPUNormalPaintError as exc:
                if not self._handle_gpu_failure(context, exc):
                    return
        if self._runtime_backend == "CPU_LEGACY":
            self._sync_cpu_direct_normal(settings)
        schedule_sdf_preview_refresh(
            context.scene,
            rebuild_patch=False,
            interactive=True,
        )

    def _service_gpu_sdf_preview(self, context, *, force=False):
        if self._runtime_backend != "GPU_COMPUTE" or self._gpu_sdf_session is None:
            return False
        if not force and not bool(getattr(self, "_gpu_sdf_preview_pending", False)):
            return False
        now = time.monotonic()
        previous_render_time = float(
            getattr(self, "_last_gpu_sdf_render_time", -float("inf"))
        )
        if (
            not force
            and now - previous_render_time < NORMAL_DETAIL_GPU_SDF_INTERVAL
        ):
            return False
        started = time.perf_counter()
        try:
            rendered = bool(self._gpu_sdf_session.render_latest())
        except Exception as exc:
            self._handle_gpu_failure(context, exc)
            return False
        if not rendered:
            return False
        if force or not math.isfinite(previous_render_time):
            self._last_gpu_sdf_render_time = now
        else:
            completed_intervals = max(
                1,
                int(
                    (now - previous_render_time)
                    / NORMAL_DETAIL_GPU_SDF_INTERVAL
                ),
            )
            self._last_gpu_sdf_render_time = (
                previous_render_time
                + completed_intervals * NORMAL_DETAIL_GPU_SDF_INTERVAL
            )
        self._gpu_sdf_preview_pending = False
        self._gpu_sdf_render_count = int(getattr(self, "_gpu_sdf_render_count", 0)) + 1
        NOSE_NORMAL_OT_detail_paint_session._record_gpu_perf(
            self, context.scene, "sdf", started
        )
        context.scene["nose_normal_detail_toon_revision"] = int(
            getattr(self, "_gpu_sdf_requested_revision", 0)
        )
        context.scene["nose_normal_detail_perf_status"] = "GPU Paint 120Hz / GPU SDF 30Hz"
        tag_normal_detail_workspace_redraw(
            context.window,
            include_normal=False,
            include_toon=True,
        )
        return True

    def _apply_advanced_stroke_event(self, context, event, area):
        if area is None or self._image is None or not _event_inside_window_region(event, area):
            return False
        hit = _normal_detail_screen_hit(
            context,
            area,
            self._obj,
            self._uv_face_triangles or {},
            float(event.mouse_x),
            float(event.mouse_y),
            evaluated=self._evaluated_obj,
            inverse=self._evaluated_inverse,
        )
        if hit is None:
            context.scene["nose_normal_detail_brush_status"] = "未命中 Head 表面"
            self._set_symmetry_status(context.scene, symmetric=False, mirrored_uv=None, mirror_pixels=0)
            return False
        uv, hit_location, polygon_index = hit
        settings = context.scene.nose_toon_normal_settings
        mode = str(settings.normal_detail_brush_mode)
        symmetric = settings.normal_detail_paint_symmetry == "SYMMETRIC"
        mirrored_uv, mirrored_polygon_index = (
            _normal_detail_mirrored_surface_uv(
                self._evaluated_obj,
                self._uv_face_triangles or {},
                hit_location,
                uv,
                self._mirror_data,
                float(settings.mirror_u_center),
                return_polygon=True,
            )
            if symmetric
            else (None, None)
        )
        self._refresh_mask(settings)
        if not self._set_brush_islands(settings, polygon_index, mirrored_polygon_index):
            return False
        width = int(self._image.size[0])
        height = int(self._image.size[1])
        region = _normal_detail_window_region(area)
        if region is None:
            return False
        screen_radius = _normal_detail_effective_brush_radius(settings, context.scene)
        screen_radius = _texture_brushes.pressure_radius(settings,event,screen_radius)
        radius = _normal_detail_projected_brush_radius(
            area, self._obj, self._uv_face_triangles or {}, hit,
            screen_radius, width, height,
        )
        if radius is None:
            context.scene["nose_normal_detail_brush_status"] = "Cannot project brush onto this UV face."
            return False
        pressure = 1.0
        if settings.normal_detail_use_pressure:
            pressure = max(0.0, min(1.0, float(getattr(event, "pressure", 1.0))))
            if pressure <= 1.0e-4:
                pressure = 1.0

        if mode in {"FLATTEN", "MATCH_NORMAL", "CLONE"} and event.ctrl:
            self._tool_sample_uv = tuple(float(value) for value in uv)
            context.scene["nose_normal_detail_sample_status"] = mode
            tag_normal_detail_workspace_redraw(context.window)
            return False

        if self._stroke_origin_uv is None:
            self._stroke_origin_uv = tuple(float(value) for value in uv)
            self._stroke_origin_screen = (float(event.mouse_x), float(event.mouse_y))
            self._stroke_origin_mirrored_uv = mirrored_uv
            self._stroke_previous_uv = None
            self._stroke_previous_mirrored_uv = None
            self._stroke_reference_values = (
                self._previous_values.copy()
                if hasattr(self._previous_values, "copy")
                else tuple(self._previous_values)
            )

        custom_tip = _normal_detail_tip_is_custom(settings) and not settings.normal_detail_pixel_snap
        if settings.normal_detail_pixel_snap:
            uv = _texture_brushes.snap_uv(uv,width,height)
            mirrored_uv = _texture_brushes.snap_uv(mirrored_uv,width,height)
        cursor_mask = _normal_detail_cpu_screen_mask(
            self._mask, getattr(self, "_cpu_surface_positions", None), area, self._obj,
            (event.mouse_x, event.mouse_y), screen_radius, uv, radius,
            mirrored_uv if symmetric else None, settings=settings, return_weights=custom_tip,
        )
        tip_weights = cursor_mask if custom_tip else None
        if custom_tip:
            cursor_mask = self._mask
        bounds = None
        changed_count = 0
        mirror_changed_count = 0
        centers = [(uv, self._stroke_previous_uv, self._stroke_origin_uv)]
        if symmetric and mirrored_uv is not None:
            centers.append((
                mirrored_uv,
                self._stroke_previous_mirrored_uv,
                self._stroke_origin_mirrored_uv,
            ))

        if mode == "FREEZE_MASK":
            if self._freeze_values is None:
                return False
            values = self._freeze_values
            for center_index, (center, _previous, _origin) in enumerate(centers):
                values, changed_bounds, changed = _detail.apply_freeze_mask_roi(
                    values,
                    width,
                    height,
                    center,
                    radius,
                    float(settings.normal_detail_brush_strength) * float(getattr(self, "_texture_strength_scale", 1.0)),
                    float(settings.normal_detail_brush_falloff),
                    base_mask=cursor_mask if center_index == 0 else self._mask,
                    pressure=pressure,
                    thaw=bool(event.ctrl),
                    weight_override=tip_weights if center_index == 0 else None,
                    **_normal_detail_tip_parameters(settings),
                )
                bounds = self._merged_bounds(bounds, changed_bounds)
                changed_count += int(changed)
                if center_index > 0:
                    mirror_changed_count += int(changed)
            self._set_symmetry_status(context.scene, symmetric, mirrored_uv, mirror_changed_count)
            self._freeze_values = values
            self._stroke_previous_uv = tuple(float(value) for value in uv)
            self._stroke_previous_mirrored_uv = mirrored_uv
            if not changed_count:
                context.scene["nose_normal_detail_brush_status"] = "笔刷没有写入：遮罩、冻结或强度可能阻挡"
                return False
            _store_normal_detail_height_cache(self._freeze_image, values)
            self._freeze_dirty = True
            self._active_height_mask_cache = None
            tag_normal_detail_workspace_redraw(context.window)
            return True

        active_mask = self._active_height_mask()
        cursor_mask = (
            _np.asarray(cursor_mask, dtype=_np.float32).reshape(-1)
            * _np.asarray(active_mask, dtype=_np.float32).reshape(-1)
        )
        before_values = _np.asarray(self._previous_values, dtype=_np.float32).copy()

        values = self._previous_values
        sample_uv = self._tool_sample_uv or self._stroke_origin_uv
        for center_index, (center, previous, origin) in enumerate(centers):
            current_sample = sample_uv
            if mirrored_uv is not None and center == mirrored_uv and sample_uv is not None:
                current_sample = (
                    2.0 * float(settings.mirror_u_center) - float(sample_uv[0]),
                    float(sample_uv[1]),
                )
            values, changed_bounds, changed = _detail.apply_advanced_brush_roi(
                values,
                width,
                height,
                center,
                radius,
                float(settings.normal_detail_brush_strength) * float(getattr(self, "_texture_strength_scale", 1.0)),
                float(settings.normal_detail_brush_falloff),
                mode,
                mask=cursor_mask if center_index == 0 else active_mask,
                pressure=pressure,
                previous_uv=previous,
                stroke_origin_uv=origin,
                sample_uv=current_sample,
                reference_values=self._stroke_reference_values,
                sampling_mask=active_mask,
                weight_override=tip_weights if center_index == 0 else None,
                **_normal_detail_tip_parameters(settings),
                twist_angle=(
                    (-1.0 if center_index else 1.0)
                    * max(-math.pi, min(math.pi,
                        (float(event.mouse_x) - self._stroke_origin_screen[0])
                        / max(1.0, float(screen_radius))))
                    if mode == "TWIST" else None
                ),
            )
            bounds = self._merged_bounds(bounds, changed_bounds)
            changed_count += int(changed)
            if center_index > 0:
                mirror_changed_count += int(changed)
        self._set_symmetry_status(context.scene, symmetric, mirrored_uv, mirror_changed_count)
        self._previous_values = values
        if getattr(self, "_cpu_touched_mask", None) is not None:
            self._cpu_touched_mask |= (
                _np.abs(_np.asarray(values).reshape(-1) - before_values) > 1.0e-7
            )
        self._stroke_previous_uv = tuple(float(value) for value in uv)
        self._stroke_previous_mirrored_uv = mirrored_uv
        if not changed_count:
            context.scene["nose_normal_detail_brush_status"] = "笔刷没有写入：遮罩、冻结或强度可能阻挡"
            return False
        context.scene["nose_normal_detail_brush_status"] = f"本次写入像素：{int(changed_count)}"
        _store_normal_detail_height_cache(self._image, values)
        self._image_dirty = True
        self._stroke_dirty_bounds = self._merged_bounds(self._stroke_dirty_bounds, bounds)
        context.scene["nose_normal_detail_revision"] = (
            int(context.scene.get("nose_normal_detail_revision", 0)) + 1
        )
        self._schedule_stroke_preview_refresh(context)
        _normal_detail_stroke_area_redraw(self, area)
        return True

    def _apply_gpu_stroke_event(self, context, event, area):
        self._gpu_last_sample_count = 0
        if (
            area is None
            or self._normal_image is None
            or self._gpu_session is None
            or not _event_inside_window_region(event, area)
        ):
            return False
        settings = context.scene.nose_toon_normal_settings
        screen_radius = _normal_detail_effective_brush_radius(
            settings,
            context.scene,
        )
        screen_radius = _texture_brushes.pressure_radius(settings,event,screen_radius)
        screen_position = (float(event.mouse_x), float(event.mouse_y))
        mode = normal_detail_event_mode(settings, event)
        if _normal_detail_uses_surface_brush(self, mode):
            sampler = (getattr(self, '_surface_stroke_sampler', None)
                       if self._stroke_origin_uv is not None else None)
            screen_samples, self._surface_stroke_sampler = _normal_detail_surface_stroke_samples(
                sampler, screen_position,
                spacing=max(1.0, screen_radius * NORMAL_DETAIL_GPU_STAMP_SPACING_FACTOR),
            )
            if not screen_samples:
                return False
            return NOSE_NORMAL_OT_detail_paint_session._apply_gpu_stroke_samples(
                self, context, event, area, screen_samples, screen_radius,
            )
        screen_samples = _normal_detail_stroke_screen_samples(
            getattr(self, "_stroke_previous_screen_position", None),
            screen_position,
            spacing=max(
                1.0,
                screen_radius * NORMAL_DETAIL_GPU_STAMP_SPACING_FACTOR,
            ),
        )
        if len(screen_samples) > 1:
            return NOSE_NORMAL_OT_detail_paint_session._apply_gpu_stroke_samples(
                self,
                context,
                event,
                area,
                screen_samples,
                screen_radius,
            )
        hit = _normal_detail_screen_hit(
            context,
            area,
            self._obj,
            self._uv_face_triangles or {},
            float(event.mouse_x),
            float(event.mouse_y),
            evaluated=self._evaluated_obj,
            inverse=self._evaluated_inverse,
        )
        if hit is None:
            context.scene["nose_normal_detail_brush_status"] = "未命中 Head 表面"
            self._set_symmetry_status(
                context.scene,
                symmetric=False,
                mirrored_uv=None,
                mirror_pixels=0,
            )
            return False

        uv, hit_location, polygon_index = hit
        self._stroke_previous_screen_position = screen_position
        mode = normal_detail_event_mode(settings, event)
        symmetric = settings.normal_detail_paint_symmetry == "SYMMETRIC"
        mirrored_uv, mirrored_polygon_index = (
            _normal_detail_mirrored_surface_uv(
                self._evaluated_obj,
                self._uv_face_triangles or {},
                hit_location,
                uv,
                _normal_detail_shadow_mirror_data(self, mode),
                float(settings.mirror_u_center),
                return_polygon=True,
            )
            if symmetric
            else (None, None)
        )
        width = int(self._normal_image.size[0])
        height = int(self._normal_image.size[1])
        radius = _normal_detail_projected_brush_radius_cached(
            self, area, hit, screen_radius, width, height,
        )
        if radius is None:
            context.scene["nose_normal_detail_brush_status"] = "Cannot project brush onto this UV face."
            return False
        if settings.normal_detail_pixel_snap:
            uv = _texture_brushes.snap_uv(uv,width,height)
            mirrored_uv = _texture_brushes.snap_uv(mirrored_uv,width,height)
        brush_regions = [(uv, radius)]
        if mirrored_uv is not None:
            brush_regions.append((mirrored_uv, radius))
        try:
            self._refresh_mask(settings)
            if not self._set_brush_islands(
                settings,
                polygon_index,
                mirrored_polygon_index,
                brush_regions=tuple(brush_regions),
                screen_surface=(mode.startswith('SHADOW_') and _universal.is_universal(self._obj)) or _normal_detail_uses_surface_brush(self, mode),
            ):
                return False
        except _gpu_paint.GPUNormalPaintError as exc:
            self._handle_gpu_failure(context, exc)
            return False
        pressure = 1.0
        if settings.normal_detail_use_pressure:
            pressure = max(
                0.0,
                min(1.0, float(getattr(event, "pressure", 1.0))),
            )
            if pressure <= 1.0e-4:
                pressure = 1.0

        if mode in {"FLATTEN", "MATCH_NORMAL", "CLONE"} and event.ctrl:
            self._tool_sample_uv = tuple(float(value) for value in uv)
            context.scene["nose_normal_detail_sample_status"] = mode
            tag_normal_detail_workspace_redraw(context.window)
            return False

        stroke_start = self._stroke_origin_uv is None
        if stroke_start:
            self._stroke_origin_uv = tuple(float(value) for value in uv)
            self._stroke_origin_screen = (float(event.mouse_x), float(event.mouse_y))
            self._stroke_origin_mirrored_uv = mirrored_uv
            self._stroke_previous_uv = None
            self._stroke_previous_mirrored_uv = None

        command = self._gpu_stroke_command(
            mode=mode,
            uv=uv,
            mirrored_uv=mirrored_uv,
            radius=radius,
            strength=float(settings.normal_detail_brush_strength) * float(getattr(self, "_texture_strength_scale", 1.0)),
            falloff=float(settings.normal_detail_brush_falloff),
            pressure=pressure,
            mirror_u_center=float(settings.mirror_u_center),
            thaw=bool(event.ctrl),
            stroke_start=stroke_start,
        )
        if mode == "TWIST":
            command.twist_angle = max(-math.pi, min(math.pi,
                (screen_position[0] - self._stroke_origin_screen[0])
                / max(1.0, float(screen_radius))))
        _normal_detail_attach_gpu_screen_clip(
            command, area, self._obj, screen_position, screen_radius,
            getattr(self._gpu_session, "position_decode_matrix", None), settings=settings,
        )
        _normal_detail_shadow_screen_command(self,command,area,mirrored_polygon_index,hit_location)
        try:
            result = _gpu_paint.apply_stroke(self._gpu_session, command)
        except _gpu_paint.GPUNormalPaintError as exc:
            self._handle_gpu_failure(context, exc)
            return False

        self._gpu_last_sample_count = 1 if result.gpu_dispatched else 0

        self._stroke_previous_uv = tuple(float(value) for value in uv)
        self._stroke_previous_mirrored_uv = mirrored_uv
        self._set_symmetry_status(
            context.scene,
            symmetric,
            mirrored_uv,
            result.estimated_mirrored_pixels,
        )
        if result.dirty_bounds is None:
            context.scene["nose_normal_detail_brush_status"] = (
                "笔刷没有写入：遮罩、冻结或强度可能阻挡"
            )
            return False

        changed_count = int(result.estimated_changed_pixels)
        mirror_count = int(result.estimated_mirrored_pixels)
        context.scene["nose_normal_detail_brush_status"] = (
            f"GPU 本次影响区域：{changed_count + mirror_count} 像素"
        )
        self._stroke_dirty_bounds = self._merged_bounds(
            self._stroke_dirty_bounds,
            result.dirty_bounds,
        )
        if mode == "FREEZE_MASK":
            self._freeze_dirty = True
            self._freeze_enabled = True
            self._active_height_mask_cache = None
            tag_normal_detail_workspace_redraw(context.window)
            return True

        self._gpu_dirty_bounds = self._merged_bounds(
            self._gpu_dirty_bounds,
            result.dirty_bounds,
        )
        context.scene["nose_normal_detail_revision"] = (
            int(context.scene.get("nose_normal_detail_revision", 0)) + 1
        )
        self._schedule_stroke_preview_refresh(context)
        tag_normal_detail_workspace_redraw(
            context.window,
            include_normal=True,
            include_toon=False,
        )
        _normal_detail_stroke_area_redraw(self, area)
        return True

    def _apply_gpu_stroke_samples(
        self,
        context,
        event,
        area,
        screen_samples,
        screen_radius,
    ):
        if (
            area is None
            or self._normal_image is None
            or self._gpu_session is None
        ):
            return False
        settings = context.scene.nose_toon_normal_settings
        region = _normal_detail_window_region(area)
        if region is None:
            return False
        width = int(self._normal_image.size[0])
        height = int(self._normal_image.size[1])
        mode = normal_detail_event_mode(settings, event)
        symmetric = settings.normal_detail_paint_symmetry == "SYMMETRIC"
        sampled_hits = []
        for mouse_x, mouse_y in screen_samples:
            hit = _normal_detail_screen_hit(
                context,
                area,
                self._obj,
                self._uv_face_triangles or {},
                mouse_x,
                mouse_y,
                evaluated=self._evaluated_obj,
                inverse=self._evaluated_inverse,
            )
            if hit is None:
                continue
            uv, hit_location, polygon_index = hit
            mirrored_uv, mirrored_polygon_index = (
                _normal_detail_mirrored_surface_uv(
                    self._evaluated_obj,
                    self._uv_face_triangles or {},
                    hit_location,
                    uv,
                    _normal_detail_shadow_mirror_data(self, mode),
                    float(settings.mirror_u_center),
                    return_polygon=True,
                )
                if symmetric
                else (None, None)
            )
            sampled_hits.append(
                (
                    (mouse_x, mouse_y),
                    tuple(float(value) for value in uv),
                    mirrored_uv,
                    hit,
                    polygon_index,
                    mirrored_polygon_index,
                )
            )
        if not sampled_hits:
            context.scene["nose_normal_detail_brush_status"] = "未命中 Head 表面"
            self._set_symmetry_status(
                context.scene,
                symmetric=False,
                mirrored_uv=None,
                mirror_pixels=0,
            )
            return False

        polygon_islands = self._uv_island_data[0]
        last_polygon, last_mirror_polygon = sampled_hits[-1][4:6]
        active_islands = {
            polygon_islands[int(index)]
            for index in (last_polygon, last_mirror_polygon) if index is not None
        }
        sampled_hits = sampled_hits if ((mode.startswith('SHADOW_') and _universal.is_universal(self._obj)) or _normal_detail_uses_surface_brush(self, mode)) else [
            sample for sample in sampled_hits
            if {
                polygon_islands[int(index)]
                for index in sample[4:6] if index is not None
            } == active_islands
        ]
        projected_hits = []
        for sample in sampled_hits:
            sample_radius = _normal_detail_projected_brush_radius_cached(
                self, area, sample[3], screen_radius, width, height,
            )
            if sample_radius is not None:
                if settings.normal_detail_pixel_snap:
                    sample = (sample[0], _texture_brushes.snap_uv(sample[1],width,height),
                              _texture_brushes.snap_uv(sample[2],width,height), *sample[3:])
                projected_hits.append(sample + (sample_radius,))
        sampled_hits = projected_hits
        if not sampled_hits:
            context.scene["nose_normal_detail_brush_status"] = "Cannot project brush onto this UV face."
            return False
        last_screen, last_uv, last_mirrored_uv, last_hit, _polygon, _mirror_polygon, radius = sampled_hits[-1]
        brush_regions = []
        for _screen, sample_uv, sample_mirror_uv, _hit, _polygon, _mirror_polygon, sample_radius in sampled_hits:
            brush_regions.append((sample_uv, sample_radius))
            if sample_mirror_uv is not None:
                brush_regions.append((sample_mirror_uv, sample_radius))
        try:
            self._refresh_mask(settings)
            if not self._set_brush_islands(
                settings,
                last_polygon,
                last_mirror_polygon,
                brush_regions=tuple(brush_regions),
                screen_surface=(mode.startswith('SHADOW_') and _universal.is_universal(self._obj)) or _normal_detail_uses_surface_brush(self, mode),
            ):
                return False
        except _gpu_paint.GPUNormalPaintError as exc:
            self._handle_gpu_failure(context, exc)
            return False

        pressure = 1.0
        if settings.normal_detail_use_pressure:
            pressure = max(
                0.0,
                min(1.0, float(getattr(event, "pressure", 1.0))),
            )
            if pressure <= 1.0e-4:
                pressure = 1.0
        if mode in {"FLATTEN", "MATCH_NORMAL", "CLONE"} and event.ctrl:
            self._tool_sample_uv = last_uv
            self._stroke_previous_screen_position = last_screen
            context.scene["nose_normal_detail_sample_status"] = mode
            tag_normal_detail_workspace_redraw(
                context.window,
                include_normal=True,
                include_toon=False,
            )
            return False

        stroke_start = self._stroke_origin_uv is None
        if stroke_start:
            self._stroke_origin_uv = sampled_hits[0][1]
            self._stroke_origin_screen = tuple(sampled_hits[0][0])
            self._stroke_origin_mirrored_uv = sampled_hits[0][2]
            self._stroke_previous_uv = None
            self._stroke_previous_mirrored_uv = None

        previous_uv = self._stroke_previous_uv
        mirrored_previous_uv = self._stroke_previous_mirrored_uv
        commands = []
        for index, (
            _screen, uv, mirrored_uv, _hit, _polygon, _mirror_polygon, sample_radius
        ) in enumerate(sampled_hits):
            command = self._gpu_stroke_command(
                mode=mode,
                uv=uv,
                mirrored_uv=mirrored_uv,
                radius=sample_radius,
                strength=float(settings.normal_detail_brush_strength) * float(getattr(self, "_texture_strength_scale", 1.0)),
                falloff=float(settings.normal_detail_brush_falloff),
                pressure=pressure,
                mirror_u_center=float(settings.mirror_u_center),
                thaw=bool(event.ctrl),
                stroke_start=bool(stroke_start and index == 0),
            )
            values = dict(command.__dict__)
            values["previous_uv"] = previous_uv
            if mode == "TWIST":
                values["twist_angle"] = max(-math.pi, min(math.pi,
                    (_screen[0] - self._stroke_origin_screen[0])
                    / max(1.0, float(screen_radius))))
            values["mirrored_previous_uv"] = mirrored_previous_uv
            command = _gpu_paint.StrokeCommand(**values)
            _normal_detail_attach_gpu_screen_clip(
                command, area, self._obj, _screen, screen_radius,
                getattr(self._gpu_session, "position_decode_matrix", None), settings=settings,
            )
            _normal_detail_shadow_screen_command(self,command,area,_mirror_polygon,_hit[1])
            commands.append(command)
            previous_uv = uv
            mirrored_previous_uv = mirrored_uv

        try:
            result = _gpu_paint.apply_stroke_batch(self._gpu_session, commands)
        except _gpu_paint.GPUNormalPaintError as exc:
            self._handle_gpu_failure(context, exc)
            return False
        self._gpu_last_sample_count = (
            len(commands) if result.gpu_dispatched else 0
        )

        self._stroke_previous_uv = last_uv
        self._stroke_previous_mirrored_uv = last_mirrored_uv
        self._stroke_previous_screen_position = last_screen
        self._set_symmetry_status(
            context.scene,
            symmetric,
            last_mirrored_uv,
            result.estimated_mirrored_pixels,
        )
        if result.dirty_bounds is None:
            context.scene["nose_normal_detail_brush_status"] = (
                "笔刷没有写入：遮罩、冻结或强度可能阻挡"
            )
            return False

        changed_count = int(result.estimated_changed_pixels)
        mirror_count = int(result.estimated_mirrored_pixels)
        context.scene["nose_normal_detail_brush_status"] = (
            f"GPU 批量 {len(commands)} stamps，影响区域："
            f"{changed_count + mirror_count} 像素"
        )
        self._stroke_dirty_bounds = self._merged_bounds(
            self._stroke_dirty_bounds,
            result.dirty_bounds,
        )
        if mode == "FREEZE_MASK":
            self._freeze_dirty = True
            self._freeze_enabled = True
            self._active_height_mask_cache = None
            tag_normal_detail_workspace_redraw(
                context.window,
                include_normal=True,
                include_toon=False,
            )
            _normal_detail_stroke_area_redraw(self, area)
            return True

        self._gpu_dirty_bounds = self._merged_bounds(
            self._gpu_dirty_bounds,
            result.dirty_bounds,
        )
        context.scene["nose_normal_detail_revision"] = (
            int(context.scene.get("nose_normal_detail_revision", 0)) + 1
        )
        self._schedule_stroke_preview_refresh(context)
        tag_normal_detail_workspace_redraw(
            context.window,
            include_normal=True,
            include_toon=False,
        )
        _normal_detail_stroke_area_redraw(self, area)
        return True

    def _apply_stroke_event(self, context, event, area):
        settings = context.scene.nose_toon_normal_settings
        if settings.normal_detail_mask_mode == "YELLOW_REGION":
            region_key = (bool(settings.use_custom_region), str(settings.custom_region_json))
            if region_key != getattr(self, "_paint_region_valid_key", None):
                self._paint_region_valid = custom_region_points(settings) is not None
                self._paint_region_valid_key = region_key
            if not self._paint_region_valid:
                context.scene["nose_normal_detail_brush_status"] = "黄色区域无效：请恢复封闭曲线，或选择整个模型。"
                self._stroke_previous_uv = None
                self._stroke_previous_mirrored_uv = None
                self._stroke_previous_screen_position = None
                return False
        if not NOSE_NORMAL_OT_detail_paint_session._validate_head_safety_before_stroke(
            self, context
        ):
            return False
        if settings.normal_detail_brush_mode == "FILL":
            return _texture_brushes.apply_fill(self,context,event,area)
        if self._runtime_backend == "GPU_COMPUTE":
            started = time.perf_counter()
            changed = self._apply_gpu_stroke_event(context, event, area)
            if changed and str(settings.normal_detail_brush_mode).startswith("SHADOW_"):
                # Shadow sculpt writes canonical through its own module. Keep
                # its last ROI on the host session as a durable sync marker.
                shadow_bounds = getattr(self._gpu_session, "last_brush_bounds", None)
                if shadow_bounds is not None:
                    self._gpu_dirty_bounds = self._merged_bounds(
                        self._gpu_dirty_bounds, shadow_bounds
                    )
            if changed:
                NOSE_NORMAL_OT_detail_paint_session._record_gpu_perf(
                    self,
                    context.scene,
                    "paint",
                    started,
                    sample_count=max(1, int(self._gpu_last_sample_count)),
                )
            return changed
        mode = str(context.scene.nose_toon_normal_settings.normal_detail_brush_mode)
        if mode.startswith("SHADOW_"):
            context.scene["nose_normal_detail_brush_status"] = "阴影塑形需要 GPU Compute 后端，请切换后重新进入细修。"
            return False
        if mode in _detail.ADVANCED_BRUSH_MODES or mode == "FREEZE_MASK":
            return self._apply_advanced_stroke_event(context, event, area)

        if area is None or self._image is None or not _event_inside_window_region(event, area):
            return False
        hit = _normal_detail_screen_hit(
            context,
            area,
            self._obj,
            self._uv_face_triangles or {},
            float(event.mouse_x),
            float(event.mouse_y),
            evaluated=self._evaluated_obj,
            inverse=self._evaluated_inverse,
        )
        if hit is None:
            context.scene["nose_normal_detail_brush_status"] = "未命中 Head 表面"
            self._set_symmetry_status(context.scene, symmetric=False, mirrored_uv=None, mirror_pixels=0)
            return False
        uv, hit_location, polygon_index = hit
        settings = context.scene.nose_toon_normal_settings
        symmetric = settings.normal_detail_paint_symmetry == "SYMMETRIC"
        mirrored_uv, mirrored_polygon_index = (
            _normal_detail_mirrored_surface_uv(
                self._evaluated_obj,
                self._uv_face_triangles or {},
                hit_location,
                uv,
                self._mirror_data,
                float(settings.mirror_u_center),
                return_polygon=True,
            )
            if symmetric
            else (None, None)
        )
        self._refresh_mask(settings)
        if not self._set_brush_islands(settings, polygon_index, mirrored_polygon_index):
            return False
        width = int(self._image.size[0])
        height = int(self._image.size[1])
        region = _normal_detail_window_region(area)
        if region is None:
            return False
        screen_radius = _normal_detail_effective_brush_radius(settings, context.scene)
        screen_radius = _texture_brushes.pressure_radius(settings,event,screen_radius)
        radius = _normal_detail_projected_brush_radius(
            area, self._obj, self._uv_face_triangles or {}, hit,
            screen_radius, width, height,
        )
        if radius is None:
            context.scene["nose_normal_detail_brush_status"] = "Cannot project brush onto this UV face."
            return False
        pressure = 1.0
        if settings.normal_detail_use_pressure:
            pressure = max(0.0, min(1.0, float(getattr(event, "pressure", 1.0))))
            if pressure <= 1.0e-4:
                pressure = 1.0
        custom_tip = _normal_detail_tip_is_custom(settings) and not settings.normal_detail_pixel_snap
        if settings.normal_detail_pixel_snap:
            uv = _texture_brushes.snap_uv(uv,width,height)
            mirrored_uv = _texture_brushes.snap_uv(mirrored_uv,width,height)
        active_mask = _normal_detail_cpu_screen_mask(
            self._active_height_mask(), getattr(self, "_cpu_surface_positions", None),
            area, self._obj, (event.mouse_x, event.mouse_y),
            screen_radius, uv, radius, mirrored_uv if symmetric else None,
            settings=settings, return_weights=custom_tip,
        )
        tip_weights = active_mask if custom_tip else None
        if custom_tip or settings.normal_detail_pixel_snap:
            active_mask = self._active_height_mask()
        before_values = (
            self._previous_values.copy()
            if hasattr(self._previous_values, "copy")
            else tuple(self._previous_values)
        )
        values, bounds, changed_count = _detail.apply_brush_stamp_roi(
            self._previous_values,
            width,
            height,
            uv,
            radius,
            float(settings.normal_detail_brush_strength) * float(getattr(self, "_texture_strength_scale", 1.0)),
            float(settings.normal_detail_brush_falloff),
            settings.normal_detail_brush_mode,
            mask=active_mask,
            weight_override=tip_weights,
            target_height=float(settings.normal_detail_paint_value),
            **_normal_detail_tip_parameters(settings),
            pressure=pressure,
            mirror_u=symmetric,
            mirror_u_center=float(settings.mirror_u_center),
            mirrored_uv=mirrored_uv,
        )
        mirror_changed_count = (
            _normal_detail_changed_pixels_near_uv(before_values, values, width, height, mirrored_uv, radius)
            if symmetric and mirrored_uv is not None
            else 0
        )
        self._set_symmetry_status(context.scene, symmetric, mirrored_uv, mirror_changed_count)
        self._previous_values = values
        if getattr(self, "_cpu_touched_mask", None) is not None:
            self._cpu_touched_mask |= (
                _np.abs(_np.asarray(values).reshape(-1) - _np.asarray(before_values).reshape(-1)) > 1.0e-7
            )
        if not changed_count:
            context.scene["nose_normal_detail_brush_status"] = "笔刷没有写入：遮罩、冻结或强度可能阻挡"
            return False
        context.scene["nose_normal_detail_brush_status"] = f"本次写入像素：{int(changed_count)}"
        _store_normal_detail_height_cache(self._image, values)
        self._image_dirty = True
        self._stroke_dirty_bounds = self._merged_bounds(
            self._stroke_dirty_bounds,
            bounds,
        )
        context.scene["nose_normal_detail_revision"] = (
            int(context.scene.get("nose_normal_detail_revision", 0)) + 1
        )
        self._schedule_stroke_preview_refresh(context)
        _normal_detail_stroke_area_redraw(self, area)
        return True
    def modal(self, context, event):
        try:
            return self._modal_impl(context, event)
        except Exception as exc:
            message = f"法线细修会话异常，已安全结束：{exc}"
            try:
                context.scene["nose_normal_sdf_preview_warning"] = message
            except Exception:
                pass
            try:
                self.report({"ERROR"}, message)
            except Exception:
                pass
            return self._finish(context)

    def _modal_impl(self, context, event):
        if bool(getattr(self, "_finish_completed", False)):
            return {"FINISHED"}
        if not self._workspace_ready:
            if event.type != "TIMER":
                return {"PASS_THROUGH"}
            workspace = bpy.data.workspaces.get(self._workspace_name)
            if workspace is not None and context.window.workspace == workspace:
                try:
                    if self._obj.mode != "TEXTURE_PAINT":
                        for selected in context.selected_objects:
                            selected.select_set(False)
                        self._obj.select_set(True)
                        context.view_layer.objects.active = self._obj
                        if self._obj.mode != "OBJECT":
                            bpy.ops.object.mode_set(mode="OBJECT")
                        bpy.ops.object.mode_set(mode="TEXTURE_PAINT")
                    _previous, _workspace, toon_area, _normal_area = (
                        ensure_normal_detail_paint_workspace(context)
                    )
                    if toon_area is None:
                        return {"PASS_THROUGH"}
                    configure_normal_detail_workspace_views(
                        context,
                        context.scene.nose_toon_normal_settings,
                    )
                    self._workspace_ready = True
                    if self._live_preview_image is not None:
                        _multitarget_update_live_normal_display(
                            context, self._live_preview_image, self._session_target
                        )
                        _normal_detail_bind_live_preview_image(
                            context, self._session_target, self._live_preview_image
                        )
                        if self._gpu_session is not None:
                            self._gpu_session.bind_live_preview_image(
                                self._live_preview_image
                            )
                    if not self._validate_head_safety(context, recover=True):
                        return self._finish(context)
                except (RuntimeError, ValueError) as exc:
                    context.scene["nose_normal_sdf_preview_warning"] = str(exc)
                    return self._finish(context)
            elif time.monotonic() >= self._workspace_deadline:
                context.scene["nose_normal_sdf_preview_warning"] = (
                    "Blender 未能在限定时间内切换到法线细修工作区。"
                )
                return self._finish(context)
            return {"PASS_THROUGH"}

        workspace = bpy.data.workspaces.get(self._workspace_name)
        if (
            not context.scene.get("nose_normal_detail_paint_active", False)
            or self._obj is None
            or workspace is None
            or context.window.workspace != workspace
        ):
            return self._finish(context)

        if event.type == "TIMER" and self._runtime_backend == "GPU_COMPUTE":
            rendered_toon = self._service_gpu_sdf_preview(context)
            try:
                # Publishing a GPU shadow is not a persistence boundary.
                # The single-view compose/fragment material already samples
                # the resident textures; forcing a CPU sync here downloads
                # every stamp and rebuilds preview materials during dragging.
                compose = getattr(self, "_live_compose_session", None)
                gpu_display = (compose is not None and not getattr(compose, "closed", False)
                    and not getattr(self, "_live_compose_failed", False))
                self._flush_gpu_preview(context, force=bool(rendered_toon) and not gpu_display)
            except _gpu_paint.GPUNormalPaintError as exc:
                if not self._handle_gpu_failure(context, exc):
                    return self._finish(context)
            if self._gpu_fatal_error:
                return self._finish(context)
        if event.type == "TIMER":
            now = time.monotonic()
            last_check = float(
                getattr(self, "_last_head_safety_check", -float("inf"))
            )
            if (
                getattr(self, "_session_target", None) is not None
                and now - last_check >= NORMAL_DETAIL_HEAD_SAFETY_INTERVAL
            ):
                self._last_head_safety_check = now
                if not self._validate_head_safety(context, recover=True):
                    return self._finish(context)

        clear_revision = int(context.scene.get("nose_normal_detail_clear_revision", 0))
        if clear_revision != self._clear_revision:
            if self._runtime_backend == "CPU_LEGACY" and self._image is not None:
                self._previous_values = _normal_detail_cached_height_values(self._image)
                self._image_dirty = False
                self._stroke_dirty_bounds = None
                self._direct_cache_dirty = False
            self._clear_revision = clear_revision
        freeze_clear_revision = int(context.scene.get("nose_normal_detail_freeze_clear_revision", 0))
        if freeze_clear_revision != self._freeze_clear_revision:
            if self._runtime_backend == "CPU_LEGACY" and self._freeze_image is not None:
                self._freeze_values = _normal_detail_cached_height_values(self._freeze_image)
                self._freeze_dirty = False
            self._freeze_clear_revision = freeze_clear_revision
            self._active_height_mask_cache = None


        if self._curve_edit_active(context):
            self._stroke_active = False
            self._radius_adjust_active = False
            self._active_paint_area_pointer = 0
            return {"PASS_THROUGH"}

        settings = context.scene.nose_toon_normal_settings
        if bool(context.scene.get("nose_normal_detail_resume_after_curve_edit", False)):
            self._stroke_active = False
            self._radius_adjust_active = False
            self._active_paint_area_pointer = 0
            try:
                active = getattr(context.view_layer.objects, "active", None)
                if active is not None and getattr(active, "mode", "OBJECT") != "OBJECT":
                    bpy.ops.object.mode_set(mode="OBJECT")
                for selected in context.selected_objects:
                    selected.select_set(False)
                self._obj.select_set(True)
                context.view_layer.objects.active = self._obj
                if self._obj.mode != "OBJECT":
                    bpy.ops.object.mode_set(mode="OBJECT")
                bpy.ops.object.mode_set(mode="TEXTURE_PAINT")
                _ensure_normal_detail_height_canvas(context.scene, settings, self._image)
                configure_normal_detail_brush(settings)
                context.scene["nose_normal_detail_resume_after_curve_edit"] = False
                context.scene["nose_normal_detail_mode_paused"] = False
                context.scene["nose_normal_detail_first_stroke_ready"] = True
                schedule_sdf_preview_refresh(context.scene, rebuild_patch=True, interactive=True)
            except (RuntimeError, ValueError) as exc:
                context.scene["nose_normal_sdf_preview_warning"] = str(exc)
                return {"PASS_THROUGH"}

        if self._obj.mode != "TEXTURE_PAINT":
            self._stroke_active = False
            self._radius_adjust_active = False
            self._active_paint_area_pointer = 0
            context.scene["nose_normal_detail_mode_paused"] = True
            return {"PASS_THROUGH"}

        if bool(context.scene.get("nose_normal_detail_mode_paused", False)):
            del context.scene["nose_normal_detail_mode_paused"]
            configure_normal_detail_brush(context.scene.nose_toon_normal_settings)

        settings = context.scene.nose_toon_normal_settings
        _ensure_normal_detail_height_canvas(context.scene, settings, self._image)
        if _sync_normal_detail_brush_radius_from_native(settings, context.scene):
            tag_normal_detail_workspace_redraw(context.window)
        paint_area = self._paint_area_for_event(context, event)
        if event.type == "RIGHTMOUSE":
            if event.value == "PRESS" and paint_area is not None:
                radius = _normal_detail_effective_brush_radius(settings, context.scene)
                self._radius_adjust_active = True
                self._active_paint_area_pointer = int(paint_area.as_pointer())
                self._radius_adjust_start_radius = radius
                self._radius_adjust_start_distance = radius
                self._radius_adjust_center = (
                    float(event.mouse_x) - radius,
                    float(event.mouse_y),
                )
                return {"RUNNING_MODAL"}
            if event.value == "RELEASE" and self._radius_adjust_active:
                self._radius_adjust_active = False
                self._active_paint_area_pointer = 0
                return {"RUNNING_MODAL"}
        if self._radius_adjust_active:
            if event.type in {"MOUSEMOVE", "INBETWEEN_MOUSEMOVE"}:
                center_x, center_y = self._radius_adjust_center
                distance = math.hypot(
                    float(event.mouse_x) - center_x,
                    float(event.mouse_y) - center_y,
                )
                settings.normal_detail_brush_radius = _detail.radial_brush_radius(
                    self._radius_adjust_start_radius,
                    self._radius_adjust_start_distance,
                    distance,
                )
                tag_normal_detail_workspace_redraw(context.window)
                return {"RUNNING_MODAL"}
            if event.type == "ESC":
                settings.normal_detail_brush_radius = self._radius_adjust_start_radius
                self._radius_adjust_active = False
                self._active_paint_area_pointer = 0
                return {"RUNNING_MODAL"}
            return {"RUNNING_MODAL"}
        if event.type == "LEFTMOUSE":
            if event.value == "PRESS" and paint_area is not None:
                self._stroke_active = True
                self._active_paint_area_pointer = int(paint_area.as_pointer())
                self._stroke_previous_uv = None
                self._stroke_previous_mirrored_uv = None
                self._stroke_previous_screen_position = None
                self._stroke_origin_uv = None
                self._stroke_origin_mirrored_uv = None
                self._stroke_reference_values = None
                self._stroke_projected_radius_cache = {}
                self._last_stroke_apply_time = 0.0
                self._apply_stroke_event(context, event, paint_area)
                if self._gpu_fatal_error or getattr(self, "_head_safety_failed", False):
                    return self._finish(context)
                return {"RUNNING_MODAL"}
            if event.value == "RELEASE" and self._stroke_active:
                active_area = self._paint_area_from_pointer(
                    context,
                    self._active_paint_area_pointer,
                )
                self._apply_stroke_event(context, event, active_area)
                if self._gpu_fatal_error or getattr(self, "_head_safety_failed", False):
                    return self._finish(context)
                if self._runtime_backend == "GPU_COMPUTE":
                    try:
                        self._service_gpu_sdf_preview(context, force=True)
                        if self._runtime_backend == "GPU_COMPUTE":
                            self._flush_gpu_preview(context, force=True)
                    except _gpu_paint.GPUNormalPaintError as exc:
                        if not self._handle_gpu_failure(context, exc):
                            return self._finish(context)
                self._stroke_previous_uv = None
                self._stroke_previous_mirrored_uv = None
                self._stroke_previous_screen_position = None
                self._stroke_origin_uv = None
                self._stroke_origin_mirrored_uv = None
                self._stroke_reference_values = None
                self._stroke_projected_radius_cache = {}
                self._stroke_active = False
                self._active_paint_area_pointer = 0
                return {"RUNNING_MODAL"}
        if event.type in {"MOUSEMOVE", "INBETWEEN_MOUSEMOVE"} and self._stroke_active:
            active_area = self._paint_area_from_pointer(
                context,
                self._active_paint_area_pointer,
            )
            now = time.monotonic()
            if (
                now - self._last_stroke_apply_time
                < _normal_detail_brush_event_interval(self._runtime_backend)
            ):
                return {"RUNNING_MODAL"}
            self._apply_stroke_event(context, event, active_area)
            self._last_stroke_apply_time = now
            if self._gpu_fatal_error or getattr(self, "_head_safety_failed", False):
                return self._finish(context)
            return {"RUNNING_MODAL"}
        return {"PASS_THROUGH"}

    def _finish(self, context):
        if bool(getattr(self, "_finish_completed", False)):
            return {"FINISHED"}
        self._finish_completed = True
        # Keep the canonical Image owned by this session until the final GPU
        # readback and preview rebind have completed.
        settings = context.scene.nose_toon_normal_settings
        finish_error = None
        gpu_sync_attempted = False

        def remember_error(exc):
            nonlocal finish_error
            if finish_error is None:
                finish_error = exc

        try:
            try:
                if self._runtime_backend == "GPU_COMPUTE" and self._gpu_session is not None:
                    if getattr(self, "_gpu_sdf_session", None) is not None:
                        try:
                            self._service_gpu_sdf_preview(context, force=True)
                        except Exception as exc:
                            remember_error(exc)
                        try:
                            self._release_gpu_sdf_session()
                        except Exception as exc:
                            remember_error(exc)
                    try:
                        self._flush_gpu_preview(context, force=True)
                    except _gpu_paint.GPUNormalPaintError:
                        pass
                    except Exception as exc:
                        remember_error(exc)
                    gpu_sync_attempted = True
                    try:
                        self._release_gpu_session(sync=True)
                    except Exception as exc:
                        remember_error(exc)
                    else:
                        if self._normal_image is not None:
                            invalidate_normal_detail_normal_cache(self._normal_image)
                        if self._freeze_image is not None:
                            _normal_detail_height_cache.pop(self._freeze_image.name, None)
                        settings.normal_detail_gpu_status = "GPU Compute: session synchronized"
                        self._image_dirty = False
                        self._freeze_dirty = False
                else:
                    if self._image is not None and self._image_dirty:
                        _set_normal_detail_image_height_values(
                            self._image,
                            self._previous_values,
                        )
                        self._image_dirty = False
                    if self._previous_values is not None:
                        self._sync_cpu_direct_normal(settings, pack=True)
                    if self._freeze_image is not None and self._freeze_dirty:
                        freeze_values = self._freeze_values
                        freeze_width = int(self._freeze_image.size[0])
                        freeze_height = int(self._freeze_image.size[1])
                        image_width = int(self._image.size[0])
                        image_height = int(self._image.size[1])
                        if (freeze_width, freeze_height) != (image_width, image_height):
                            freeze_values = _resample_normal_detail_height(
                                freeze_values,
                                image_width,
                                image_height,
                                freeze_width,
                                freeze_height,
                            )
                        _set_normal_detail_image_height_values(
                            self._freeze_image,
                            freeze_values,
                        )
                        self._freeze_dirty = False
            except Exception as exc:
                remember_error(exc)

            for image in (self._image, self._normal_image, self._freeze_image):
                if image is None:
                    continue
                try:
                    image.pack()
                except Exception as exc:
                    remember_error(exc)
        finally:
            if getattr(self, "_gpu_sdf_session", None) is not None:
                try:
                    self._release_gpu_sdf_session()
                except Exception as exc:
                    self._gpu_sdf_session = None
                    remember_error(exc)
            if self._gpu_session is not None and not gpu_sync_attempted:
                try:
                    self._release_gpu_session(sync=False)
                except Exception as exc:
                    self._gpu_session = None
                    remember_error(exc)

            try:
                NOSE_NORMAL_OT_detail_paint_session._restore_live_preview_image(self, context)
            except Exception as exc:
                remember_error(exc)
            self._stroke_active = False
            self._radius_adjust_active = False
            self._active_paint_area_pointer = 0
            self._stroke_dirty_bounds = None
            self._gpu_dirty_bounds = None
            self._direct_cache_dirty = False
            self._last_cpu_direct_roi_pixels = 0
            self._evaluated_obj = None
            self._evaluated_inverse = None
            # Release the evaluated-mesh acceleration structure with the
            # session; dense assets can otherwise retain a large BVH until
            # the next paint session starts.
            _NORMAL_DETAIL_BVH_CACHE.clear()
            self._cpu_surface_positions = None
            self._cpu_base_rgba = None
            self._cpu_initial_height = None
            self._cpu_delta_height = None
            self._cpu_touched_mask = None
            timer = self._timer
            self._timer = None
            if timer is not None:
                try:
                    context.window_manager.event_timer_remove(timer)
                except Exception as exc:
                    remember_error(exc)
            self._normal_detail_session_live = False
            context.scene["nose_normal_detail_paint_active"] = False
            try:
                schedule_sdf_preview_refresh(
                    context.scene,
                    rebuild_patch=False,
                    interactive=False,
                )
            except Exception as exc:
                remember_error(exc)
            try:
                restore_normal_detail_paint_workspace(context)
            except Exception as exc:
                remember_error(exc)
            finally:
                for key, record in tuple(_normal_detail_paint_sessions.items()):
                    if isinstance(record, dict) and record.get("operator") is self:
                        _normal_detail_paint_sessions.pop(key, None)

        if finish_error is not None:
            message = f"结束法线细修时同步失败：{finish_error}"
            context.scene["nose_normal_sdf_preview_warning"] = message
            try:
                self.report({"ERROR"}, message)
            except Exception:
                pass
        return {"FINISHED"}

class NOSE_NORMAL_OT_clear_detail_height(Operator):
    bl_idname = "nose_normal.clear_detail_height"
    bl_label = "一键清零"
    bl_description = "将整个法线细修高度层恢复为中性值 0.5。"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        gpu_clear_outcome = _clear_active_gpu_normal_sessions(context)
        if gpu_clear_outcome == "CONFLICT":
            message = "检测到多个法线细修会话，已取消清零以避免部分写入。"
            settings.normal_detail_gpu_status = message
            self.report({"ERROR"}, message)
            return {"CANCELLED"}
        if gpu_clear_outcome == "FAILED":
            self.report({"ERROR"}, "GPU Compute 清零失败，绘制会话已安全结束。")
            return {"CANCELLED"}
        legacy = bpy.data.images.get(NORMAL_DETAIL_IMAGE_NAME)
        direct = bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
        active_gpu_cleared = gpu_clear_outcome == "CLEARED"
        if legacy is not None:
            current = _normal_detail_cached_height_values(legacy)
            neutral = _detail.clear_height_layer(current)
            if _np is not None:
                neutral = _np.asarray(neutral, dtype=_np.float32)
            _set_normal_detail_image_height_values(legacy, neutral)
        if direct is not None and not active_gpu_cleared:
            _set_normal_detail_image_rgba_values(
                direct,
                _gpu_paint.neutral_normal_rgba(
                    int(direct.size[0]) * int(direct.size[1])
                ),
            )
            direct.pack()
        elif direct is None and legacy is not None:
            direct = _sync_normal_detail_normal_image_from_height(
                settings,
                neutral,
                int(legacy.size[0]),
                int(legacy.size[1]),
            )
        elif direct is None:
            direct = ensure_normal_detail_normal_image(settings)
        context.scene["nose_normal_detail_revision"] = (
            int(context.scene.get("nose_normal_detail_revision", 0)) + 1
        )
        context.scene["nose_normal_detail_clear_revision"] = (
            int(context.scene.get("nose_normal_detail_clear_revision", 0)) + 1
        )
        clear_revision = int(context.scene["nose_normal_detail_clear_revision"])
        for operator in _prune_stale_normal_detail_paint_sessions():
            if getattr(operator, "_runtime_backend", "") != "CPU_LEGACY":
                continue
            image = getattr(operator, "_image", None)
            if image is not None:
                operator._previous_values = _normal_detail_cached_height_values(
                    image,
                    refresh=True,
                )
            operator._image_dirty = False
            operator._stroke_dirty_bounds = None
            operator._direct_cache_dirty = False
            operator._last_cpu_direct_roi_pixels = 0
            if _np is not None and direct is not None and getattr(operator, "_cpu_base_rgba", None) is not None:
                operator._cpu_base_rgba = _np.asarray(
                    _normal_detail_cached_rgba_values(direct, refresh=True),
                    dtype=_np.float32,
                ).copy()
                operator._cpu_initial_height = _np.asarray(operator._previous_values, dtype=_np.float32).copy()
                operator._cpu_delta_height.fill(0.5)
                operator._cpu_touched_mask.fill(False)
            operator._stroke_reference_values = None
            operator._stroke_previous_uv = None
            operator._stroke_previous_mirrored_uv = None
            operator._stroke_origin_uv = None
            operator._stroke_origin_mirrored_uv = None
            operator._clear_revision = clear_revision
        schedule_sdf_preview_refresh(
            context.scene,
            rebuild_patch=False,
            interactive=False,
        )
        self.report({"INFO"}, "法线细修高度层已清零。")
        return {"FINISHED"}

class NOSE_NORMAL_OT_clear_detail_freeze(Operator):
    bl_idname = "nose_normal.clear_detail_freeze"
    bl_label = "\u6e05\u9664\u51bb\u7ed3"
    bl_description = "\u6e05\u9664\u5168\u90e8\u51bb\u7ed3\u8499\u7248\uff0c\u4f7f\u6240\u6709\u7ed8\u5236\u533a\u57df\u91cd\u65b0\u53ef\u7f16\u8f91\u3002"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        gpu_clear_outcome = _clear_active_gpu_freeze_sessions(context)
        if gpu_clear_outcome == "CONFLICT":
            message = "检测到多个法线细修会话，已取消冻结清除以避免部分写入。"
            settings.normal_detail_gpu_status = message
            self.report({"ERROR"}, message)
            return {"CANCELLED"}
        if gpu_clear_outcome == "FAILED":
            self.report({"ERROR"}, "GPU Compute 冻结清除失败，绘制会话已安全结束。")
            return {"CANCELLED"}
        image = ensure_normal_detail_freeze_image(settings)
        current = _normal_detail_cached_height_values(image)
        cleared = _np.zeros(len(current), dtype=_np.float32) if _np is not None else [0.0] * len(current)
        active_gpu_cleared = gpu_clear_outcome == "CLEARED"
        if not active_gpu_cleared:
            _set_normal_detail_image_height_values(image, cleared)
        else:
            _store_normal_detail_height_cache(image, cleared)
        context.scene["nose_normal_detail_freeze_clear_revision"] = (
            int(context.scene.get("nose_normal_detail_freeze_clear_revision", 0)) + 1
        )
        freeze_clear_revision = int(
            context.scene["nose_normal_detail_freeze_clear_revision"]
        )
        for operator in _prune_stale_normal_detail_paint_sessions():
            if getattr(operator, "_runtime_backend", "") != "CPU_LEGACY":
                continue
            freeze_image = getattr(operator, "_freeze_image", None)
            if freeze_image is not None:
                operator._freeze_values = _normal_detail_cached_height_values(
                    freeze_image,
                    refresh=True,
                )
            operator._freeze_dirty = False
            operator._freeze_enabled = False
            operator._active_height_mask_cache = None
            operator._freeze_clear_revision = freeze_clear_revision
        tag_normal_detail_workspace_redraw(context.window)
        self.report({"INFO"}, "\u51bb\u7ed3\u8499\u7248\u5df2\u6e05\u9664\u3002")
        return {"FINISHED"}


class NOSE_NORMAL_OT_finish_detail_paint(Operator):
    bl_idname = "nose_normal.finish_detail_paint"
    bl_label = "结束细修"
    bl_description = "结束当前高度细修会话，打包高度层并恢复对象模式。"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        active_operator = _active_normal_detail_paint_operator(
            getattr(context, "window", None)
        )
        if active_operator is not None:
            return active_operator._finish(context)
        context.scene["nose_normal_detail_paint_active"] = False
        obj = context.object
        if obj is not None and obj.mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        image = bpy.data.images.get(NORMAL_DETAIL_IMAGE_NAME)
        if image is not None:
            image.pack()
        direct = bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
        if direct is not None:
            direct.pack()
        schedule_sdf_preview_refresh(context.scene, rebuild_patch=False, interactive=False)
        restore_normal_detail_paint_workspace(context)
        return {"FINISHED"}


def _anatomy_target(context, settings):
    obj = settings.target_mesh
    if obj is not None and obj.type == "MESH":
        return obj
    obj = active_mesh(context)
    if obj is not None:
        return obj
    obj, _candidates = gfn_toon_bake_target(context, settings)
    return obj


def _invalidate_anatomy_cache(scene):
    scene["nose_normal_sdf_anatomy_dirty"] = True
    if scene.get("nose_normal_sdf_preview_active", False):
        schedule_sdf_preview_refresh(scene, rebuild_patch=True, interactive=True)


class NOSE_NORMAL_OT_initialize_anatomy_guide(Operator):
    bl_idname = "nose_normal.initialize_anatomy_guide"
    bl_label = "初始化人体结构权重"
    bl_description = "创建 NoseToon_AnatomyGuide 顶点组；新建时所有顶点使用中性权重 0.5。"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        obj = _anatomy_target(context, settings)
        if obj is None:
            self.report({"ERROR"}, "请选择 Target Head 网格。")
            return {"CANCELLED"}
        _group, created = ensure_anatomy_guide_group(obj)
        _invalidate_anatomy_cache(context.scene)
        self.report({"INFO"}, "已创建中性人体结构权重。" if created else "人体结构权重已存在。")
        return {"FINISHED"}


class NOSE_NORMAL_OT_weight_paint_anatomy_guide(Operator):
    bl_idname = "nose_normal.weight_paint_anatomy_guide"
    bl_label = "进入 Weight Paint"
    bl_description = "进入 NoseToon_AnatomyGuide 权重绘制；0 阻挡连接，0.5 自动，1 加强结构连续并吸引路径。"
    bl_options = {"REGISTER"}

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        obj = _anatomy_target(context, settings)
        if obj is None:
            self.report({"ERROR"}, "请选择 Target Head 网格。")
            return {"CANCELLED"}
        group, _created = ensure_anatomy_guide_group(obj)
        if context.object is not None and context.object.mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        for scene_obj in context.scene.objects:
            scene_obj.select_set(False)
        obj.hide_select = False
        obj.select_set(True)
        context.view_layer.objects.active = obj
        obj.vertex_groups.active_index = group.index
        bpy.ops.object.mode_set(mode="WEIGHT_PAINT")
        return {"FINISHED"}


class NOSE_NORMAL_OT_reset_anatomy_guide(Operator):
    bl_idname = "nose_normal.reset_anatomy_guide"
    bl_label = "恢复中性权重"
    bl_description = "把 NoseToon_AnatomyGuide 全部恢复为 0.5。"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        obj = _anatomy_target(context, settings)
        if obj is None:
            self.report({"ERROR"}, "请选择 Target Head 网格。")
            return {"CANCELLED"}
        group, _created = ensure_anatomy_guide_group(obj)
        if obj.data.vertices:
            group.add([vertex.index for vertex in obj.data.vertices], 0.5, "REPLACE")
        _invalidate_anatomy_cache(context.scene)
        self.report({"INFO"}, "人体结构权重已恢复为 0.5。")
        return {"FINISHED"}


class NOSE_NORMAL_OT_preview_sdf_toon_shadow(Operator):
    bl_idname = "nose_normal.preview_sdf_toon_shadow"
    bl_label = "Preview SDF Toon Shadow"
    bl_description = "使用缓存的 GFN 与 Patch 法线生成真实二维 SDF 阴影预览；转灯时不会重新执行 Cycles 烘焙。"
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        settings = getattr(context.scene, "nose_toon_normal_settings", None)
        return settings is not None and any(obj.type == "MESH" for obj in context.scene.objects)

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        settings.shadow_preview_auto_refresh = True
        settings.sdf_debug_view = "FINAL"
        set_sdf_profile_edit_overlay(context.scene, False)
        try:
            require_sdf_curve(settings)
            validate_sdf_preview_light(settings)
            obj, _candidates = gfn_toon_bake_target(context, settings)
            if obj is None:
                raise ValueError("场景中没有找到带 GFN: Toon preview Normal 源的网格。")
            resolution = int(settings.shadow_preview_resolution)
            cache = ensure_sdf_source_cache(context, settings, obj, resolution, force_rebake=True)
            context.scene["nose_normal_sdf_preview_active"] = True
            if not refresh_sdf_preview_for_scene(context.scene, rebuild_patch=True):
                raise ValueError("无法刷新 SDF 预览缓存。")
            image = bpy.data.images.get("Nose_Normal_UE_Toon_SDF_Preview")
            if image is None:
                raise ValueError("SDF 预览图像创建失败。")
            material = sdf_preview_material_for_image(image, active_uv_map_name(obj))
            assign_preview_material(context, obj, material)
            ensure_custom_region_curve_live_timer(context.scene)
            result = cache.get("last_result")
        except (OSError, RuntimeError, ValueError) as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}

        if result is not None and not result.valid:
            self.report({"WARNING"}, result.warning)
        else:
            self.report({"INFO"}, f"SDF Toon 预览已启用：{obj.name}，{resolution}×{resolution}")
        return {"FINISHED"}


class NOSE_NORMAL_OT_validate_sdf_light_set(Operator):
    bl_idname = "nose_normal.validate_sdf_light_set"
    bl_label = "Validate SDF Light Set"
    bl_description = "验证 17×17 光向集合中没有孤立像素、第三亮区或异常分裂。"
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        settings = getattr(context.scene, "nose_toon_normal_settings", None)
        return settings is not None and any(obj.type == "MESH" for obj in context.scene.objects)

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        try:
            require_sdf_curve(settings)
            obj, _candidates = gfn_toon_bake_target(context, settings)
            if obj is None:
                raise ValueError("场景中没有找到带 GFN: Toon preview Normal 源的网格。")
            resolution = int(settings.sdf_tile_resolution)
            cache = ensure_sdf_source_cache(context, settings, obj, resolution, force_rebake=True)
            lights = _sdf.grid_light_directions(17)
            results = sdf_results_for_lights(settings, cache, lights)
            invalid = sdf_invalid_light_indices(results)
        except (OSError, RuntimeError, ValueError) as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}

        if invalid:
            index = invalid[0]
            grid_x = index % 17
            grid_y = index // 17
            self.report(
                {"ERROR"},
                f"SDF 验证失败：{len(invalid)} 个光向产生了第三亮区或异常分裂；首个位置为 17×17 网格 ({grid_x}, {grid_y})。",
            )
            return {"CANCELLED"}
        self.report({"INFO"}, "SDF 光向验证通过：81 个原始光向和 208 个中点均无第三亮区或异常分裂。")
        return {"FINISHED"}


class NOSE_NORMAL_OT_export_ue_toon_package(Operator):
    bl_idname = "nose_normal.export_ue_toon_package"
    bl_label = "Export UE Toon Package"
    bl_description = "导出切线空间 TransitionNormal、16 位 9×9 SDF 图集和 UE 采样元数据。"
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        settings = getattr(context.scene, "nose_toon_normal_settings", None)
        return settings is not None and any(obj.type == "MESH" for obj in context.scene.objects)

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        try:
            sync_active_normal_detail_sessions()
            require_sdf_curve(settings)
            obj, _candidates = gfn_toon_bake_target(context, settings)
            if obj is None:
                raise ValueError("场景中没有找到带 GFN: Toon preview Normal 源的网格。")
            paths = ue_toon_package_paths(settings)
            paths["folder"].mkdir(parents=True, exist_ok=True)
            tile_resolution = int(settings.sdf_tile_resolution)
            cache = ensure_sdf_source_cache(context, settings, obj, tile_resolution, force_rebake=True)

            validation_lights = _sdf.grid_light_directions(17)
            validation_results = sdf_results_for_lights(settings, cache, validation_lights)
            invalid = sdf_invalid_light_indices(validation_results)
            if invalid:
                index = invalid[0]
                raise ValueError(
                    f"禁止导出：17×17 光向验证有 {len(invalid)} 个第三亮区或异常分裂结果；首个网格为 ({index % 17}, {index // 17})。"
                )

            export_lights = _sdf.grid_light_directions(9)
            export_results = sdf_results_for_lights(settings, cache, export_lights)
            distance_range = max(8.0, tile_resolution * 0.125)
            encoded_tiles = [
                _sdf.encode_sdf_field(result.display_field, distance_range)
                for result in export_results
            ]
            atlas, atlas_width, atlas_height = _sdf.pack_sdf_atlas(
                encoded_tiles,
                tile_resolution,
                tile_resolution,
                9,
            )
            _sdf.write_png16_grayscale(paths["atlas"], atlas_width, atlas_height, atlas)
            eye_fields, eye_obj = eye_sdf_fields_for_results(
                context,
                settings,
                obj,
                cache,
                export_results,
            )
            eye_atlas_resolution = None
            if eye_fields is not None:
                eye_atlas_resolution = _eye_sync.write_eye_sdf_atlas(
                    path=paths["eye_atlas"],
                    fields=eye_fields,
                    tile_width=tile_resolution,
                    tile_height=tile_resolution,
                    grid_size=9,
                    distance_range=distance_range,
                )
            normal_resolution, covered_count = save_transition_normal(
                context,
                settings,
                obj,
                paths["normal"],
                sdf_cache=cache,
                active_sessions_synchronized=True,
            )
            detail_height_resolution = None
            if settings.normal_detail_export_height:
                detail_height_resolution = export_normal_detail_height(
                    settings,
                    paths["detail_height"],
                    active_sessions_synchronized=True,
                )

            region = custom_region_points(settings) or ()
            profile_samples = cache.get("convex_data", {}).get("source_profile_samples", ())
            detail_metadata = _normal_detail_export_metadata_state()
            metadata = {
                "plugin": "Nose Toon Normal Baker",
                "schema_version": 2,
                "union_mode": "bilateral_capture_field_50_50",
                "plugin_version": list(bl_info["version"]),
                "package_name": paths["package"],
                "normal_space": "tangent",
                "transition_normal": paths["normal"].name,
                "sdf_atlas": paths["atlas"].name,
                "atlas_grid": [9, 9],
                "atlas_resolution": [atlas_width, atlas_height],
                "tile_resolution": [tile_resolution, tile_resolution],
                "sdf_encoding": {
                    "format": "linear_grayscale_png16",
                    "boundary": 0.5,
                    "lit_side": "value_below_0.5",
                    "distance_range_pixels": distance_range,
                },
                "light_grid": {
                    "order": "row_major_forward_x_up_y",
                    "direction_components": ["face_right", "face_forward", "face_up"],
                    "directions": [[float(value) for value in light] for light in export_lights],
                    "ue_angle_mapping": "1-acos(dot)/pi",
                    "mirror_side_from_light_cross": True,
                },
                "toon": {
                    "threshold": float(settings.shadow_preview_threshold),
                    "normal_softness": float(settings.shadow_preview_softness),
                    "attach_radius_curve_bbox_ratio": float(settings.sdf_attach_radius),
                    "attach_strength": float(settings.sdf_attach_strength),
                    "union_softness_curve_bbox_ratio": float(settings.sdf_union_softness),
                    "edge_softness_pixels": float(settings.sdf_edge_softness),
                },
                "curve_uv": [[float(u), float(v)] for u, v in region],
                "mirror_u": bool(settings.mirror_u),
                "profile": {
                    "signed_profile_samples": [[float(u), float(v), float(h)] for u, v, h in profile_samples],
                    "zero_height_boundary_uv": [[float(u), float(v)] for u, v in region],
                    "mirror_enabled": bool(settings.mirror_u),
                    "mirror_u_center": float(settings.mirror_u_center),
                    "profile_field_mode": "curve_ridge_c1",
                },
                "anatomy_guidance": {
                    "vertex_group": ANATOMY_GUIDE_GROUP_NAME,
                    "neutral_weight": 0.5,
                    "zero_weight_is_hard_block": True,
                    "surface_mode": "evaluated_head_geodesic",
                    "normal_mode": "screened_laplacian_rnm",
                    "hole_blocking": True,
                    "warning": str(cache.get("anatomy_cache", {}).get("warning", "")),
                },
                "eye_sync": (
                    {
                        "enabled": True,
                        "object": eye_obj.name,
                        "uv_layer": "UV_Extended",
                        "sdf_atlas": paths["eye_atlas"].name,
                        "atlas_resolution": list(eye_atlas_resolution),
                        "mode": "socket_harmonic_propagation",
                    }
                    if eye_atlas_resolution is not None and eye_obj is not None
                    else None
                ),
                "normal_detail_paint": {
                    **detail_metadata,
                    "neutral_value": 0.5,
                    "mask_mode": str(settings.normal_detail_mask_mode),
                    "depth_scale": float(settings.normal_detail_depth),
                    "mirrored": bool(settings.mirror_u),
                    "height_file": paths["detail_height"].name if detail_height_resolution else None,
                },
                "union_growth_split": [0.5, 0.5],
                "radius_unit": "curve_bbox_max_side_ratio",
                "mirror_u_center": float(settings.mirror_u_center),
                "transition_normal_resolution": [normal_resolution, normal_resolution],
                "transition_normal_covered_pixels": int(covered_count),
                "validation_grid": [17, 17],
                "validation_result": "passed",
            }
            with open(paths["json"], "w", encoding="utf-8") as handle:
                json.dump(metadata, handle, indent=2, ensure_ascii=False)
        except (OSError, RuntimeError, ValueError) as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}

        self.report(
            {"INFO"},
            f"UE Toon 包已导出：{paths['normal'].name}、{paths['atlas'].name}"
            + (f"、{paths['eye_atlas'].name}" if eye_atlas_resolution is not None else "")
            + f"、{paths['json'].name}",
        )
        return {"FINISHED"}

class NOSE_NORMAL_OT_restore_preview_materials(Operator):
    bl_idname = "nose_normal.restore_preview_materials"
    bl_label = "Restore Preview Materials"
    bl_description = "恢复应用 GFN toon 阴影预览之前的材质。"
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        return preview_restore_target(context) is not None

    def execute(self, context):
        if preview_restore_target(context) is None:
            self.report({"ERROR"}, "No Nose Normal preview material state was found.")
            return {"CANCELLED"}
        try:
            restored = restore_all_preview_material_states(context)
        except (KeyError, ValueError, TypeError, json.JSONDecodeError) as exc:
            self.report({"ERROR"}, f"Could not restore preview materials: {exc}")
            return {"CANCELLED"}
        self.report({"INFO"}, f"Restored preview materials on {', '.join(restored)}")
        return {"FINISHED"}

NORMAL_DETAIL_TOOL_GROUPS = (
    ("\u57fa\u7840\u5851\u5f62", (
        ("RAISE", "\u51f8\u8d77", "ADD"),
        ("LOWER", "\u51f9\u9677", "REMOVE"),
        ("FLATTEN", "\u538b\u5e73", "SNAP_FACE"),
        ("SMOOTH", "\u5e73\u6ed1", "MOD_SMOOTH"),
        ("RESTORE", "\u6062\u590d", "LOOP_BACK"),
    )),
    ("\u5f62\u6001\u8c03\u6574", (
        ("DRAG", "\u62d6\u62fd/\u63a8\u79fb", "MOUSE_MOVE"),
        ("PINCH", "\u6536\u7d27", "FULLSCREEN_EXIT"),
        ("EXPAND", "\u6269\u5f20", "FULLSCREEN_ENTER"),
        ("RIDGE", "\u51f8\u810a", "MOD_DISPLACE"),
        ("GROOVE", "\u51f9\u69fd", "MOD_WAVE"),
    )),
    ("\u6cd5\u7ebf\u65b9\u5411", (
        ("TILT", "\u5b9a\u5411\u503e\u659c", "ORIENTATION_NORMAL"),
        ("MATCH_NORMAL", "\u6cd5\u7ebf\u5339\u914d", "EYEDROPPER"),
        ("TOON_PUSH", "\u660e\u6697\u7ebf\u63a8\u79fb", "ARROW_LEFTRIGHT"),
    )),
    ("\u8fb9\u7f18\u4fee\u590d", (
        ("EDGE_SOFTEN", "\u8fb9\u7f18\u67d4\u5316", "SMOOTHCURVE"),
        ("EDGE_SHARPEN", "\u8fb9\u7f18\u9510\u5316", "SHARPCURVE"),
        ("CLONE", "\u514b\u9686", "DUPLICATE"),
    )),
    ("阴影边界与涂抹", (
        ('SHADOW_SMOOTH', '顺滑边界', "SMOOTHCURVE"),
        ('SHADOW_DRAG', '推拉边界', "ARROW_LEFTRIGHT"),
        ('SHADOW_EXPAND', '扩张阴影', "ADD"),
        ('SHADOW_CONTRACT', '收缩阴影', "REMOVE"),
        ('SMEAR', '涂抹', "BRUSH_DATA"),
        ('RELAX', '宽域柔化', "BRUSH_DATA"),
        ('AMPLIFY', '起伏增强', "BRUSH_DATA"),
        ('ATTENUATE', '起伏减弱', "BRUSH_DATA"),
        ('TWIST', '旋转纹理', "BRUSH_DATA"),
        ('PLANE', '连续斜面', "BRUSH_DATA"),
    )),
    ("\u4fdd\u62a4", (
        ("FREEZE_MASK", "\u51bb\u7ed3\u8499\u7248", "LOCKED"),
    )),
)

NORMAL_DETAIL_TOOL_HELP = {
    "RAISE": "\u589e\u52a0\u6709\u7b26\u53f7\u9ad8\u5ea6\uff0c\u8ba9\u8868\u9762\u89c6\u89c9\u4e0a\u5411\u5916\u51f8\u3002",
    "LOWER": "\u964d\u4f4e\u6709\u7b26\u53f7\u9ad8\u5ea6\uff0c\u8ba9\u8868\u9762\u89c6\u89c9\u4e0a\u5411\u5185\u51f9\u3002",
    "FLATTEN": "\u628a\u533a\u57df\u538b\u5411\u7b14\u5212\u8d77\u70b9\u6216 Ctrl \u53d6\u6837\u7684\u9ad8\u5ea6\u3002",
    "SMOOTH": "\u67d4\u5316\u9ad8\u5ea6\u566a\u58f0\uff0c\u540c\u65f6\u4fdd\u6301\u6574\u4f53\u5f62\u6001\u3002",
    "RESTORE": "\u628a\u533a\u57df\u9010\u6e10\u6062\u590d\u5230\u4e2d\u6027\u9ad8\u5ea6\u3002",
    "DRAG": "\u79fb\u52a8\u5df2\u6709\u51f9\u51f8\u7ed3\u6784\uff0c\u4e0d\u6539\u53d8\u6574\u4f53\u5f3a\u5ea6\u3002",
    "PINCH": "\u7f29\u7a84\u5df2\u6709\u7ed3\u6784\uff0c\u8ba9\u9ad8\u5149\u6216\u51f9\u69fd\u66f4\u7ec6\u3002",
    "EXPAND": "\u62d3\u5bbd\u5df2\u6709\u7ed3\u6784\uff0c\u8ba9\u9ad8\u5149\u6216\u51f9\u69fd\u66f4\u5706\u6da6\u3002",
    "RIDGE": "\u6cbf\u7b14\u5212\u751f\u6210\u8fde\u7eed\u51f8\u810a\uff0c\u9002\u5408\u9f3b\u6881\u548c\u9aa8\u70b9\u3002",
    "GROOVE": "\u6cbf\u7b14\u5212\u751f\u6210\u8fde\u7eed\u51f9\u69fd\uff0c\u9002\u5408\u773c\u7a9d\u548c\u9f3b\u4fa7\u3002",
    "TILT": "\u6309\u62d6\u52a8\u65b9\u5411\u503e\u659c\u6cd5\u7ebf\uff0c\u76f4\u63a5\u63a8\u52a8\u660e\u6697\u7ebf\u3002",
    "MATCH_NORMAL": "\u628a\u53d6\u6837\u5904\u6cd5\u7ebf\u65b9\u5411\u6e10\u53d8\u5339\u914d\u5230\u76ee\u6807\u533a\u57df\u3002",
    "TOON_PUSH": "\u6cbf\u7b14\u5212\u65b9\u5411\u66f4\u5f3a\u5730\u63a8\u52a8 Toon \u660e\u6697\u8fb9\u754c\u3002",
    "EDGE_SOFTEN": "\u53ea\u67d4\u5316\u51f9\u51f8\u8fb9\u7f18\u659c\u7387\uff0c\u907f\u514d\u6574\u4f53\u7cca\u6389\u3002",
    "EDGE_SHARPEN": "\u6536\u7d27\u51f9\u51f8\u8fb9\u7f18\u659c\u7387\uff0c\u5f97\u5230\u66f4\u6e05\u6670\u8fb9\u754c\u3002",
    "CLONE": "\u4ece\u53d6\u6837\u70b9\u590d\u5236\u5c40\u90e8\u9ad8\u5ea6\u548c\u6cd5\u7ebf\u53d8\u5316\u3002",
    "SMEAR": '沿当前笔迹混合并拖开已有细修，适合衔接局部法线变化。',
    "SHADOW_SMOOTH": '整理阴影分界的细碎起伏，保留主要 SDF 形状。',
    "SHADOW_DRAG": '沿笔划方向移动当前阴影边界，反推法线。',
    "SHADOW_EXPAND": '扩大当前黑色阴影区域并反推法线。',
    "SHADOW_CONTRACT": '缩小当前阴影区域并反推法线。',
    "RELAX": '柔化更大范围的已画起伏，减少零碎细修造成的阴影。',
    "AMPLIFY": '增强已有细修的局部起伏；不保证固定变亮或变暗。',
    "ATTENUATE": '减弱已有细修起伏，缓和过强的法线偏转。',
    "TWIST": '按住拖动旋转已有细修纹样；向右和向左拖动方向相反。',
    "PLANE": '从落笔点沿拖动方向铺设连续高度坡面，调整法线走向。',
    "FREEZE_MASK": "\u7ed8\u5236\u4fdd\u62a4\u533a\uff0c\u5176\u4ed6\u7b14\u5237\u4e0d\u4f1a\u4fee\u6539\u51bb\u7ed3\u50cf\u7d20\u3002",
}


def draw_normal_detail_brush_palette(layout, settings):
    for title, tools in NORMAL_DETAIL_TOOL_GROUPS:
        layout.label(text=title)
        grid = layout.grid_flow(columns=2, even_columns=True, even_rows=True, align=True)
        for mode, label, icon in tools:
            grid.prop_enum(
                settings,
                "normal_detail_brush_mode",
                mode,
                text=label,
                icon=icon,
            )
    active = str(settings.normal_detail_brush_mode)
    layout.separator(factor=0.4)
    layout.label(text=NORMAL_DETAIL_TOOL_HELP.get(active, "\u9009\u62e9\u4e00\u4e2a\u7b14\u5237\u67e5\u770b\u4f5c\u7528\u3002"), icon="INFO")
    if active in {"FLATTEN", "MATCH_NORMAL", "CLONE"}:
        layout.label(text="Ctrl + \u5de6\u952e\uff1a\u8bbe\u7f6e\u53d6\u6837\u6765\u6e90", icon="EYEDROPPER")
    elif active == "FREEZE_MASK":
        layout.label(text="Ctrl + \u5de6\u952e\uff1a\u89e3\u9664\u51bb\u7ed3", icon="UNLOCKED")


def draw_normal_detail_backend_status(layout, settings, scene=None):
    layout.prop(settings, "normal_detail_backend")
    layout.label(
        text=str(getattr(settings, "normal_detail_gpu_status", "Not initialized")),
        icon="INFO",
    )
    if scene is not None:
        perf_status = str(scene.get("nose_normal_detail_perf_status", ""))
        paint_rate = float(scene.get("nose_normal_detail_gpu_paint_hz", 0.0))
        paint_p95 = float(scene.get("nose_normal_detail_gpu_paint_p95_ms", 0.0))
        sdf_rate = float(scene.get("nose_normal_detail_gpu_sdf_hz", 0.0))
        sdf_p95 = float(scene.get("nose_normal_detail_gpu_sdf_p95_ms", 0.0))
        if paint_rate > 0.0 or paint_p95 > 0.0:
            layout.label(
                text=f"GPU Paint {paint_rate:.1f} Hz | p95 {paint_p95:.2f} ms",
                icon="BRUSH_DATA",
            )
        if sdf_rate > 0.0 or sdf_p95 > 0.0:
            layout.label(
                text=f"GPU SDF {sdf_rate:.1f} Hz | p95 {sdf_p95:.2f} ms",
                icon="TIME",
            )
        if perf_status and paint_rate <= 0.0 and sdf_rate <= 0.0:
            layout.label(text=perf_status, icon="TIME")
        head_status = str(scene.get("nose_normal_detail_head_status", ""))
        if head_status:
            layout.label(
                text=head_status,
                icon="CHECKMARK"
                if bool(scene.get("nose_normal_detail_head_ok", False))
                else "ERROR",
            )


class NOSE_NORMAL_PT_panel(Panel):
    bl_label = "Nose Toon Normal Baker"
    bl_idname = "NOSE_NORMAL_PT_panel"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Nose Normal"

    def draw(self, context):
        layout = self.layout
        settings = context.scene.nose_toon_normal_settings
        obj = active_mesh(context)

        layout.label(text="Addon v%s" % ".".join(str(part) for part in bl_info["version"]))

        box = layout.box()
        box.label(text="Target & Region")
        box.prop(settings, "target_mesh", text="Target Head")
        target_status = context.scene.get(_MULTITARGET_STATUS_KEY, "")
        if target_status:
            box.label(text=target_status, icon="INFO")
        box.label(text="Active UV required. Overlapping UV pixels paint together.", icon="UV")
        if settings.target_mesh is None and obj is None:
            box.label(text="Select a head mesh", icon="ERROR")
        row = box.row(align=True)
        row.operator("nose_normal.pick_uv_bounds", text="Pick From Selection", icon="UV")
        row.operator("nose_normal.create_rembrandt_curve", text="Create Curve", icon="CURVE_BEZCURVE")
        region_points = custom_region_points(settings)
        if region_points:
            row = box.row(align=True)
            row.operator("nose_normal.edit_custom_region_curve", text="Edit Curve", icon="EDITMODE_HLT")
            row.operator("nose_normal.update_custom_region_from_curve", text="", icon="FILE_REFRESH")
            row.operator("nose_normal.clear_custom_region", text="", icon="X")
        draw_curve_visibility_controls(box, settings)
        box.prop(settings, "mirror_u")
        if settings.mirror_u:
            box.prop(settings, "mirror_u_center")

        box = layout.box()
        box.label(text="Cheek Convex")
        profile = cheek_profile_object(context.scene)
        if profile is None:
            box.label(text="缺少脸颊凸面剖面，新 SDF 流程不会使用旧凹陷法线。", icon="ERROR")
            box.operator("nose_normal.create_cheek_convex_profile", icon="CURVE_BEZCURVE")
        else:
            box.operator(
                "nose_normal.edit_cheek_convex_profile",
                text="前后调节脸颊凸面",
                icon="MOD_DISPLACE",
            )
            box.prop(settings, "sdf_show_zero_height_reference")
            added_pixels = int(context.scene.get("nose_normal_sdf_convex_added_pixels", 0))
            box.label(text=f"凸面新增亮区：{added_pixels} px")
            if added_pixels == 0:
                box.label(text="未检测到新增亮区：请调整灯光角度或向脸外移动剖面。", icon="INFO")
            profile_error = context.scene.get("nose_normal_sdf_profile_error", "")
            if profile_error:
                box.label(text=profile_error, icon="ERROR")

        box = layout.box()
        row = box.row()
        row.prop(
            settings,
            "sdf_anatomy_expanded",
            icon="TRIA_DOWN" if settings.sdf_anatomy_expanded else "TRIA_RIGHT",
            emboss=False,
        )
        if settings.sdf_anatomy_expanded:
            target = settings.target_mesh or obj
            group = target.vertex_groups.get(ANATOMY_GUIDE_GROUP_NAME) if target is not None else None
            if group is None:
                box.label(text="尚未创建 NoseToon_AnatomyGuide。", icon="INFO")
            else:
                box.label(text="0 阻挡 | 0.5 自动 | 1 加强/吸引")
            row = box.row(align=True)
            row.operator("nose_normal.initialize_anatomy_guide", text="初始化", icon="GROUP_VERTEX")
            row.operator("nose_normal.weight_paint_anatomy_guide", text="Weight Paint", icon="WPAINT_HLT")
            row.operator("nose_normal.reset_anatomy_guide", text="恢复 0.5", icon="LOOP_BACK")

        box = layout.box()
        box.label(text="SDF Preview")
        box.prop(settings, "shadow_preview_resolution")
        box.prop(settings, "sdf_eye_sync_enabled")
        if settings.sdf_eye_sync_enabled:
            box.prop(settings, "sdf_eye_mesh")
            if settings.sdf_eye_mesh is not None and settings.sdf_eye_mesh is settings.target_mesh:
                box.label(text="Eye Mesh matches Head; eye sync is skipped.", icon="INFO")
            eye_status = str(context.scene.get("nose_normal_eye_sync_status", ""))
            if eye_status:
                box.label(
                    text=eye_status,
                    icon="ERROR" if "跳过" in eye_status or "未找到" in eye_status else "CHECKMARK",
                )
        box.prop(settings, "sdf_preview_light_mode", expand=True)
        if settings.sdf_preview_light_mode == "OBJECT":
            box.prop(settings, "shadow_preview_light_object")
            box.operator("nose_normal.pick_preview_light", text="Pick Light", icon="LIGHT")
            light_obj = settings.shadow_preview_light_object
            if light_obj is None or light_obj.type != "LIGHT":
                box.label(text="请选择有效灯光对象，或切换为手动角度。", icon="ERROR")
        else:
            row = box.row(align=True)
            row.prop(settings, "shadow_preview_light_rotation_x", text="X")
            row.prop(settings, "shadow_preview_light_rotation_y", text="Y")
            row.prop(settings, "shadow_preview_light_rotation_z", text="Z")
        box.prop(settings, "shadow_preview_threshold")
        box.prop(settings, "shadow_preview_softness")
        box.prop(settings, "sdf_attach_radius")
        box.prop(settings, "sdf_attach_strength")
        region = custom_region_points(settings)
        if region:
            span_u = max(u for u, _v in region) - min(u for u, _v in region)
            span_v = max(v for _u, v in region) - min(v for _u, v in region)
            radius_pixels = settings.sdf_attach_radius * max(span_u, span_v) * int(settings.shadow_preview_resolution)
            box.label(text=f"单侧生长约 {radius_pixels:.1f} px")
            box.label(text=f"总间隔缩小约 {2.0 * radius_pixels:.1f} px")
        box.label(text=f"主光面新增：{int(context.scene.get('nose_normal_sdf_main_growth_pixels', 0))} px")
        box.label(text=f"伦勃朗新增：{int(context.scene.get('nose_normal_sdf_patch_growth_pixels', 0))} px")
        box.label(text=f"结构吸附通道：{int(context.scene.get('nose_normal_sdf_corridor_channels', 0))}")
        gap = float(context.scene.get("nose_normal_sdf_geometric_gap", math.inf))
        capture_weight = float(context.scene.get("nose_normal_sdf_capture_weight", 0.0))
        gap_label = f"{gap:.4f}" if math.isfinite(gap) else "未捕获"
        box.label(text=f"最近几何间隔：{gap_label} | 当前权重 {capture_weight:.3f}")
        upper = bool(context.scene.get("nose_normal_sdf_upper_band_active", False))
        lower = bool(context.scene.get("nose_normal_sdf_lower_band_active", False))
        box.label(text=f"上通道：{'开启' if upper else '关闭'} | 下通道：{'开启' if lower else '关闭'}")
        box.prop(settings, "sdf_union_softness")
        box.prop(settings, "sdf_edge_softness")
        row = box.row()
        row.prop(settings, "sdf_debug_expanded", icon="TRIA_DOWN" if settings.sdf_debug_expanded else "TRIA_RIGHT", emboss=False)
        if settings.sdf_debug_expanded:
            box.prop(settings, "sdf_debug_view", expand=True)
            left_ratio = float(context.scene.get("nose_normal_sdf_left_face_lit_ratio", 0.0))
            right_ratio = float(context.scene.get("nose_normal_sdf_right_face_lit_ratio", 0.0))
            primary_count = int(context.scene.get("nose_normal_sdf_primary_candidate_count", 0))
            mirrored_count = int(context.scene.get("nose_normal_sdf_mirrored_candidate_count", 0))
            selected_side = str(context.scene.get("nose_normal_sdf_selected_shadow_side", "NONE"))
            reason = str(context.scene.get("nose_normal_sdf_shadow_side_reason", ""))
            box.label(text=f"全脸受光 左 {left_ratio:.3f} | 右 {right_ratio:.3f}")
            box.label(text=f"凸面候选 主 {primary_count} px | 镜像 {mirrored_count} px")
            box.label(text=f"伦勃朗侧：{selected_side} | {reason}")
            if primary_count + mirrored_count == 0:
                box.label(text="当前凸面法线未越过 Toon 阈值", icon="INFO")
        row = box.row(align=True)
        row.operator("nose_normal.preview_sdf_toon_shadow", icon="SHADING_RENDERED")
        row.operator("nose_normal.restore_preview_materials", text="", icon="LOOP_BACK")
        warning = context.scene.get("nose_normal_sdf_preview_warning", "")
        if warning:
            box.label(text=warning, icon="ERROR")

        box = layout.box()
        row = box.row()
        row.prop(
            settings,
            "normal_detail_expanded",
            icon="TRIA_DOWN" if settings.normal_detail_expanded else "TRIA_RIGHT",
            emboss=False,
        )
        paint_operator = _active_normal_detail_paint_operator(context.window)
        row = box.row(align=True)
        row.operator_context = "INVOKE_DEFAULT"
        if paint_operator is not None:
            row.operator("nose_normal.finish_detail_paint", text="结束法线细修", icon="CHECKMARK")
        else:
            row.operator("nose_normal.detail_paint_session", text="开始法线细修脸部", icon="USER").target_kind = 'FACE'
            row.operator("nose_normal.detail_paint_session", text="开始法线细修其他", icon="MESH_DATA").target_kind = 'OTHER'
        if settings.normal_detail_expanded:
            target = settings.target_mesh
            if target is not None and _universal.is_universal(target):
                box.label(text="基础法线：当前模型表面", icon="MESH_DATA")
                if active_uv_map_name(target):
                    box.label(text="绘制 UV：" + active_uv_map_name(target))
                uv_status = str(target.get("nose_normal_paint_uv_status", ""))
                if uv_status:
                    box.label(text=uv_status, icon="INFO")
                if target.get("nose_normal_paint_target_owned", False):
                    box.label(text="修饰器绘制副本：原模型已保留", icon="DUPLICATE")
            box.label(text="法线细修")
            draw_normal_detail_backend_status(box, settings, context.scene)
            draw_curve_visibility_controls(box, settings, compact=True)
            if target is not None and _universal.is_universal(target):
                box.label(text="阴影依据当前模型法线实时计算", icon="INFO")
            else:
                box.prop(settings, "shadow_preview_resolution", text="实时法线分辨率")
                box.label(text="绘制中使用 128 快速反馈，停笔后恢复所选精度", icon="INFO")
            box.label(text="按住右键：向圆心缩小，向外扩大笔刷", icon="MOUSE_RMB")
            draw_normal_detail_brush_palette(box, settings)
            box.prop(settings, "normal_detail_mask_mode", expand=True)
            box.prop(settings, "normal_detail_paint_symmetry", expand=True)
            box.label(text="对称按模型三维表面寻找另一侧，不依赖 UV 对称", icon="INFO")
            if context.scene.get("nose_normal_detail_paint_active", False):
                detail_revision = int(context.scene.get("nose_normal_detail_revision", 0))
                toon_revision = int(context.scene.get("nose_normal_detail_toon_revision", -1))
                if toon_revision >= detail_revision:
                    box.label(text="阴影：已同步当前绘制法线", icon="CHECKMARK")
                else:
                    box.label(text="阴影：正在计算当前笔画", icon="TIME")
                brush_status = str(context.scene.get("nose_normal_detail_brush_status", ""))
                if brush_status:
                    box.label(text=brush_status, icon="BRUSH_DATA")
                symmetry_status = str(context.scene.get("nose_normal_detail_symmetry_status", ""))
                if symmetry_status:
                    box.label(text=symmetry_status, icon="MOD_MIRROR")
                last_ms = float(context.scene.get("nose_normal_detail_last_brush_refresh_ms", -1.0))
                if last_ms >= 0.0:
                    box.label(text=f"上次笔刷刷新耗时：{last_ms:.1f} ms", icon="TIME")
            box.prop(settings, "normal_detail_brush_radius")
            box.prop(settings, "normal_detail_brush_strength")
            box.prop(settings, "normal_detail_depth")
            box.prop(settings, "normal_detail_brush_falloff")
            box.prop(settings, "normal_detail_use_pressure")
            _single_view.draw_controls(box, settings)
            row = box.row(align=True)
            row.operator("nose_normal.clear_detail_height", icon="TRASH")
            row.operator("nose_normal.clear_detail_freeze", icon="UNLOCKED")
            row = box.row(align=True)
            row.operator("nose_normal.sync_detail_preview_view", icon="VIEW_CAMERA")
            box.prop(settings, "normal_detail_export_height")
        else:
            compact = box.row(align=True)
            compact.label(text="17 种笔刷：凸起 / 凹陷 / 平滑 / 拖拽…", icon="BRUSH_DATA")

        box = layout.box()
        box.label(text="Validate & Export")
        box.prop(settings, "output_dir")
        box.prop(settings, "sdf_package_name")
        box.prop(settings, "resolution", text="Normal Resolution")
        box.prop(settings, "sdf_tile_resolution")
        box.prop(settings, "normal_detail_export_height")
        box.prop(settings, "flip_green")
        row = box.row(align=True)
        row.operator("nose_normal.validate_sdf_light_set", icon="CHECKMARK")
        row.operator("nose_normal.export_painted_normal", text="Export Painted Normal PNG", icon="IMAGE_DATA")
        row.operator("nose_normal.export_ue_toon_package", icon="EXPORT")



# v0.11.15: one active target, with separately retained paint assets per head.
_MULTITARGET_SIGNATURE_KEY = "nose_normal_multitarget_signature"
_MULTITARGET_TARGET_NAME_KEY = "nose_normal_multitarget_target_name"
_MULTITARGET_GENERIC_PREVIEW_KEY = "nose_normal_multitarget_generic_preview"
_MULTITARGET_STATUS_KEY = "nose_normal_multitarget_status"
_MULTITARGET_IMAGE_OWNER_KEY = "nose_normal_multitarget_image_owner"
_MULTITARGET_SWITCH_GUARD_KEY = "nose_normal_multitarget_switching"
_MULTITARGET_ASSET_ID_KEY = "nose_normal_paint_asset_id"
_MULTITARGET_ASSET_BASE_KEY = "nose_normal_paint_asset_base"
_MULTITARGET_ASSET_FINGERPRINT_KEY = "nose_normal_paint_asset_fingerprint"
_MULTITARGET_PLUGIN_IMAGE_NAMES = (
    NORMAL_DETAIL_IMAGE_NAME,
    NORMAL_DETAIL_NORMAL_IMAGE_NAME,
    NORMAL_DETAIL_LIVE_PROXY_IMAGE_NAME,
    NORMAL_DETAIL_FREEZE_IMAGE_NAME,
    NORMAL_DETAIL_BASE_IMAGE_NAME,
    NORMAL_DETAIL_COMPOSED_IMAGE_NAME,
    NORMAL_DETAIL_HEIGHT_PREVIEW_IMAGE_NAME,
    "Nose_Normal_UE_Toon_SDF_Preview",
)
_MULTITARGET_GENERIC_MATERIAL_NAME = "Nose Normal Generic Mesh Toon Preview"


def _multitarget_mesh_signature(obj, settings):
    if obj is None or obj.type != "MESH":
        return ""
    mesh = obj.data
    uv_layer = mesh.uv_layers.active
    if uv_layer is None:
        return ""
    universal = _universal.is_universal(obj)
    values = {
        "object": int(obj.as_pointer()),
        "mesh": int(mesh.as_pointer()),
        "uv": uv_layer.name,
        "vertices": len(mesh.vertices),
        "polygons": len(mesh.polygons),
        "loops": len(mesh.loops),
        "uv_loops": len(uv_layer.data),
        "dimensions": tuple(round(float(value), 6) for value in obj.dimensions),
        "modifiers": tuple((modifier.name, modifier.type, bool(modifier.show_viewport)) for modifier in obj.modifiers),
        "resolution": int(settings.resolution),
    }
    if universal:
        # Sum-based UV checksums miss reordered islands and loop mappings. Hash
        # ordered bulk arrays during binding validation, never evaluated meshes.
        # Custom normals are deliberately excluded so reauthoring them retains
        # the user's painted tangent-space detail on unchanged topology/UVs.
        from array import array
        digest = hashlib.sha256()
        for collection, property_name, typecode, components in (
            (uv_layer.data, "uv", "f", 2),
            (mesh.vertices, "co", "f", 3),
            (mesh.loops, "vertex_index", "i", 1),
            (mesh.polygons, "loop_start", "i", 1),
            (mesh.polygons, "loop_total", "i", 1),
        ):
            values_array = array(typecode, [0]) * (len(collection) * components)
            collection.foreach_get(property_name, values_array)
            digest.update(property_name.encode("ascii"))
            digest.update(len(values_array).to_bytes(8, "little"))
            digest.update(values_array.tobytes())
        values["surface_mapping_sha256"] = digest.hexdigest()
        # Old template-transferred canvases remain archived under their old
        # fingerprint. Never reinterpret their pixels on a new UV/basis.
        values["normal_basis"] = "MESH_SURFACE_V33"
    else:
        # Keep existing native GFN canvas fingerprints compatible.
        total_u = total_v = total_square = 0.0
        for uv_data in uv_layer.data:
            u = round(float(uv_data.uv.x), 7)
            v = round(float(uv_data.uv.y), 7)
            total_u += u
            total_v += v
            total_square += u * u + v * v
        values["uv_checksum"] = (round(total_u, 6), round(total_v, 6), round(total_square, 6))
    return json.dumps(values, sort_keys=True, separators=(",", ":"))


def _multitarget_validate_mesh(obj):
    if obj is None:
        return False, "Select a target head mesh."
    if getattr(obj, "type", None) != "MESH":
        return False, "Target must be a mesh object."
    mesh = getattr(obj, "data", None)
    if mesh is None or len(mesh.vertices) == 0 or len(mesh.polygons) == 0:
        return False, "Target mesh is empty."
    if mesh.uv_layers.active is None:
        return False, "Target requires an active UV map before normal painting."
    return True, ""


def _multitarget_clear_runtime(scene):
    _sdf_preview_cache.pop(scene.name, None)
    for key in tuple(_sdf_preview_resolution_levels):
        if key[0] == scene.name:
            _sdf_preview_resolution_levels.pop(key, None)
    _preview_patch_state.pop(scene.name, None)
    _sdf_preview_last_interactive_refresh.pop(scene.name, None)
    _normal_detail_height_cache.clear()
    _normal_detail_normal_cache.clear()
    _normal_detail_surface_gradient_cache.clear()
    for key in (
        "nose_normal_sdf_preview_dirty",
        "nose_normal_sdf_preview_rebuild_patch",
        "nose_normal_sdf_preview_interactive",
        "nose_normal_sdf_preview_active",
        _MULTITARGET_GENERIC_PREVIEW_KEY,
    ):
        if key in scene:
            del scene[key]


def _multitarget_asset_id(obj):
    if obj is None:
        return ""
    value = str(obj.get(_MULTITARGET_ASSET_ID_KEY, ""))
    if value and not any(
        other is not obj and str(other.get(_MULTITARGET_ASSET_ID_KEY, "")) == value
        for other in bpy.data.objects
    ):
        return value
    value = uuid.uuid4().hex
    obj[_MULTITARGET_ASSET_ID_KEY] = value
    return value


def _multitarget_asset_fingerprint(obj, settings, signature=None):
    signature = signature or _multitarget_mesh_signature(obj, settings)
    if not signature:
        return ""
    fields = json.loads(signature)
    # RNA addresses change after loading a .blend; mesh contents and UV do not.
    fields.pop("object", None)
    fields.pop("mesh", None)
    return hashlib.sha256(
        json.dumps(fields, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()[:16]


def _multitarget_archive_images(scene, settings):
    previous = bpy.data.objects.get(str(scene.get(_MULTITARGET_TARGET_NAME_KEY, "")))
    owner = _multitarget_asset_id(previous) if previous is not None else uuid.uuid4().hex
    fingerprint = _multitarget_asset_fingerprint(
        previous, settings, str(scene.get(_MULTITARGET_SIGNATURE_KEY, ""))
    ) if previous is not None else ""
    archived = 0
    for name in _MULTITARGET_PLUGIN_IMAGE_NAMES:
        image = bpy.data.images.get(name)
        if image is None:
            continue
        image[_MULTITARGET_ASSET_ID_KEY] = owner
        image[_MULTITARGET_ASSET_BASE_KEY] = name
        image[_MULTITARGET_ASSET_FINGERPRINT_KEY] = fingerprint
        image.use_fake_user = True
        image.name = f"{name}__{owner[:12]}_{fingerprint[:8]}"
        archived += 1
    return archived


def _multitarget_restore_images(target, settings):
    owner = _multitarget_asset_id(target)
    fingerprint = _multitarget_asset_fingerprint(target, settings)
    restored = 0
    for base_name in _MULTITARGET_PLUGIN_IMAGE_NAMES:
        if base_name == NORMAL_DETAIL_LIVE_PROXY_IMAGE_NAME:
            continue
        matches = [
            image for image in bpy.data.images
            if str(image.get(_MULTITARGET_ASSET_ID_KEY, "")) == owner
            and str(image.get(_MULTITARGET_ASSET_BASE_KEY, "")) == base_name
            and str(image.get(_MULTITARGET_ASSET_FINGERPRINT_KEY, "")) == fingerprint
        ]
        if not matches:
            continue
        image = matches[-1]
        image.name = base_name
        image.use_fake_user = True
        restored += 1
    return restored


def _multitarget_restore_preview_materials(context, except_target=None):
    for obj in tuple(context.scene.objects):
        if obj is except_target or obj.type != "MESH" or "nose_normal_preview_materials" not in obj:
            continue
        try:
            restore_preview_material_state(context, obj)
        except (RuntimeError, ValueError, ReferenceError, KeyError, TypeError):
            pass


def _multitarget_reset_for_target(context, settings, target, reason):
    scene = context.scene
    if bool(scene.get(_MULTITARGET_SWITCH_GUARD_KEY, False)):
        return False
    # A modal GPU session owns the normal image until its final readback. Never
    # remove that datablock from a property callback: the session will otherwise
    # dereference a removed Image while it is finishing.
    if bool(scene.get("nose_normal_detail_paint_active", False)):
        scene[_MULTITARGET_STATUS_KEY] = (
            "Target change queued until the active normal-paint session ends."
        )
        scene["nose_normal_sdf_preview_warning"] = scene[_MULTITARGET_STATUS_KEY]
        return False
    scene[_MULTITARGET_SWITCH_GUARD_KEY] = True
    try:
        _multitarget_restore_preview_materials(context)
        remove_normal_detail_preview_objects(scene)
        _multitarget_clear_runtime(scene)
        _multitarget_archive_images(scene, settings)
        restored = _multitarget_restore_images(target, settings) if target is not None else 0
        generic_material = bpy.data.materials.get(_MULTITARGET_GENERIC_MATERIAL_NAME)
        if generic_material is not None and generic_material.users == 0:
            bpy.data.materials.remove(generic_material)
        if target is not None:
            scene[_MULTITARGET_TARGET_NAME_KEY] = target.name
            scene[_MULTITARGET_SIGNATURE_KEY] = _multitarget_mesh_signature(target, settings)
            scene[_MULTITARGET_STATUS_KEY] = f"{target.name}: {'restored saved canvas' if restored else 'new canvas'} | {active_uv_map_name(target)} | {reason}"
        else:
            scene[_MULTITARGET_TARGET_NAME_KEY] = ""
            scene[_MULTITARGET_SIGNATURE_KEY] = ""
            scene[_MULTITARGET_STATUS_KEY] = "Select a target head mesh."
        return True
    finally:
        if _MULTITARGET_SWITCH_GUARD_KEY in scene:
            del scene[_MULTITARGET_SWITCH_GUARD_KEY]


def _multitarget_target_changed(settings, context):
    scene = getattr(context, "scene", None)
    if scene is None or bool(scene.get(_MULTITARGET_SWITCH_GUARD_KEY, False)):
        return
    target = getattr(settings, "target_mesh", None)
    valid, message = _multitarget_validate_mesh(target)
    if valid:
        signature = _multitarget_mesh_signature(target, settings)
        if (
            str(scene.get(_MULTITARGET_TARGET_NAME_KEY, "")) == str(target.name)
            and str(scene.get(_MULTITARGET_SIGNATURE_KEY, "")) == signature
        ):
            # Blender calls the PointerProperty update when the operator writes
            # the same object back during session setup. Its canvas is still live.
            return
    _multitarget_reset_for_target(context, settings, target if valid else None, "target changed" if valid else message)


def _multitarget_prepare_target(context, settings, *, allow_reset=True):
    if bool(context.scene.get("nose_normal_detail_paint_active", False)) and not any(
        isinstance(record, dict)
        and record.get("scene") is context.scene
        and record.get("operator") is not None
        for record in _normal_detail_paint_sessions.values()
    ):
        # A .blend can persist the scene flag, never the modal operator.
        context.scene["nose_normal_detail_paint_active"] = False
    target = getattr(settings, "target_mesh", None)
    valid, message = _multitarget_validate_mesh(target)
    if not valid:
        context.scene[_MULTITARGET_STATUS_KEY] = message
        context.scene["nose_normal_sdf_preview_warning"] = message
        return None
    signature = _multitarget_mesh_signature(target, settings)
    if str(context.scene.get(_MULTITARGET_SIGNATURE_KEY, "")) != signature:
        if bool(context.scene.get("nose_normal_detail_paint_active", False)):
            message = "Target mesh, UV, modifiers, or resolution changed during painting."
            context.scene[_MULTITARGET_STATUS_KEY] = message
            context.scene["nose_normal_sdf_preview_warning"] = message
            return None
        if allow_reset:
            _multitarget_reset_for_target(context, settings, target, "mesh or UV changed")
        else:
            return None
    return target


def _multitarget_binding_matches(scene, settings, target):
    valid, _message = _multitarget_validate_mesh(target)
    return bool(valid and str(scene.get(_MULTITARGET_SIGNATURE_KEY, "")) == _multitarget_mesh_signature(target, settings))


def _multitarget_mark_images(settings, target):
    signature = _multitarget_mesh_signature(target, settings)
    for name in (NORMAL_DETAIL_IMAGE_NAME, NORMAL_DETAIL_NORMAL_IMAGE_NAME, NORMAL_DETAIL_FREEZE_IMAGE_NAME):
        image = bpy.data.images.get(name)
        if image is not None:
            image[_MULTITARGET_IMAGE_OWNER_KEY] = signature


def _multitarget_generic_preview_needed(settings, target):
    if target is not None and any(
        material is not None and bool(material.get(_gfn_adapt.MATERIAL_MARKER, False))
        for material in target.data.materials
    ):
        return True
    if target is None or not object_gfn_toon_source_descriptions(target):
        return True
    return custom_region_points(settings) is None or cheek_profile_object(getattr(settings, "id_data", None) or bpy.context.scene) is None


def _multitarget_candidate_for_object(obj, explicit_obj, active_obj):
    valid, _message = _multitarget_validate_mesh(obj)
    if not valid:
        return None
    descriptions = object_gfn_toon_source_descriptions(obj)
    return {
        "object": obj,
        "score": gfn_target_score(obj, explicit_obj, active_obj),
        "source_count": len(descriptions),
        "source_mode": "GFN" if descriptions else "GEOMETRY_NORMAL",
        "uv_layer": obj.data.uv_layers.active.name,
        "polygon_count": len(obj.data.polygons),
    }


def gfn_toon_bake_target(context, settings):
    explicit = getattr(settings, "target_mesh", None)
    active = active_mesh(context)
    if explicit is not None:
        candidate = _multitarget_candidate_for_object(explicit, explicit, active)
        return (explicit, [candidate]) if candidate is not None else (None, [])
    ordered = [active] if active is not None else []
    ordered.extend(obj for obj in context.scene.objects if obj.type == "MESH" and obj not in ordered)
    candidates = [candidate for candidate in (_multitarget_candidate_for_object(obj, explicit, active) for obj in ordered) if candidate is not None]
    candidates.sort(key=lambda candidate: candidate["score"], reverse=True)
    return (candidates[0]["object"], candidates) if candidates else (None, [])


def install_gfn_template_on_blank_target(context, target):
    """Give an untextured UV head the GFN shader and its transferred normal base."""
    was_adapted = bool(
        target is not None
        and target.active_material is not None
        and target.active_material.get(_gfn_adapt.MATERIAL_MARKER, False)
    )
    material = _gfn_adapt.install_on_blank_target(
        target,
        preview_restore=lambda: restore_preview_material_state(context, target),
    )
    if material is not None and not was_adapted:
        # A saved generic preview can contain a neutral direct normal image.
        # Its pixels cannot serve as the newly assigned GFN material's base.
        # Preserve old canvases as named backups; the new target needs its
        # own canonical image but unsaved work must remain recoverable.
        for name in (NORMAL_DETAIL_NORMAL_IMAGE_NAME, NORMAL_DETAIL_IMAGE_NAME):
            old_canvas = bpy.data.images.get(name)
            if old_canvas is not None:
                old_canvas.name = f"{name}_BeforeGFN_{target.name}"
                old_canvas.use_fake_user = True
        _normal_detail_normal_cache.clear()
        _normal_detail_height_cache.clear()
    return material


def normal_detail_head_target(context, settings):
    target = getattr(settings, "target_mesh", None)
    if target is None or getattr(target, "type", None) != "MESH":
        context.scene[_MULTITARGET_STATUS_KEY] = "请选择需要细修的网格模型。"
        return None
    if not target.data.vertices or not target.data.polygons:
        context.scene[_MULTITARGET_STATUS_KEY] = "目标网格没有可绘制的表面。"
        return None
    universal = _universal.is_universal(target)
    if _active_normal_detail_paint_operator(context.window) is None:
        # Displayed evaluated guides must map one-to-one to editable vertices.
        # A topology-generating modifier gets an independent evaluated target;
        # authored native GFN materials remain on their original shading path.
        prepared_target = _paint_target.prepare_target(
            context, target, preserve_authored_uv=not universal)
        if prepared_target is not target:
            target = prepared_target
            settings.target_mesh = target
        universal = _universal.is_universal(target)
        if universal:
            uv_result = _paint_uv.ensure_paint_uv(context, target)
            target["nose_normal_paint_uv_status"] = (
                "独立绘制 UV，原 UV 已保留" if target.get(_paint_uv.PAINT_KEY) == uv_result["name"]
                else "使用原有有效 UV"
            )
    target = _multitarget_prepare_target(context, settings)
    if target is None:
        return None
    if universal:
        target["nose_normal_surface_basis"] = "MESH_SURFACE_V33"
        context.scene["nose_normal_sdf_preview_warning"] = ""
        return target
    # Authored GFN heads retain the original v0.11.2 pipeline. Other meshes
    # must never inherit a different head's normals or facial UV regions.
    eye = eye_sync_object(settings, context.scene)
    if target is eye:
        context.scene[_MULTITARGET_STATUS_KEY] = "该对象正在作为眼部同步目标，请先解除眼部同步。"
        return None
    return target


_normal_detail_head_safety_status_legacy = normal_detail_head_safety_status


def _normal_detail_active_live_proxy(scene, target):
    if scene is None or target is None or not scene.get("nose_normal_detail_paint_active", False):
        return None
    for record in _normal_detail_paint_sessions.values():
        if not isinstance(record, dict) or record.get("scene") is not scene:
            continue
        operator = record.get("operator")
        if (
            operator is not None
            and getattr(operator, "_session_target", None) is target
            and getattr(operator, "_runtime_backend", "") == "GPU_COMPUTE"
        ):
            proxy = getattr(operator, "_live_preview_image", None)
            if proxy is not None and bpy.data.images.get(proxy.name) is proxy:
                return proxy
    return None


def _multitarget_recover_head_preview(scene, settings, target):
    if scene is None or target is None:
        return None
    generic = bool(scene.get(_MULTITARGET_GENERIC_PREVIEW_KEY, False))
    if generic:
        image = _normal_detail_active_live_proxy(scene, target)
        image = image or bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    else:
        # The GFN base is a separate anatomical layer. A live detail image
        # must feed the RNM detail input, never replace this base image.
        image = bpy.data.images.get(NORMAL_DETAIL_BASE_IMAGE_NAME)
        if image is None:
            image = _normal_detail_display_nodes_legacy(target).get("COMPOSED_NORMAL")
    if image is None:
        return None
    try:
        preview = ensure_normal_detail_preview_object(scene, target, image, role="HEAD")
        if not generic and image.name == NORMAL_DETAIL_BASE_IMAGE_NAME:
            detail = _normal_detail_active_live_proxy(scene, target)
            detail = detail or bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
            if detail is not None:
                _normal_detail_bind_live_preview_image(bpy.context, target, detail)
        return preview
    except (AttributeError, ReferenceError, RuntimeError, TypeError, ValueError):
        return None


def normal_detail_head_safety_status(scene, settings, session_target, paint_areas=(), expected_preview=None):
    status = _normal_detail_head_safety_status_legacy(scene, settings, session_target, paint_areas, expected_preview)
    if not status.ok and str(status.reason) == "Head preview is missing":
        recovered = _multitarget_recover_head_preview(scene, settings, session_target)
        if recovered is not None:
            status = _normal_detail_head_safety_status_legacy(
                scene, settings, session_target, paint_areas, recovered
            )
    if not status.ok:
        return status
    if not _multitarget_binding_matches(scene, settings, session_target):
        return NormalDetailHeadSafetyStatus(False, "Target mesh, UV, modifiers, or resolution changed", status.preview)
    return status


def _multitarget_generic_material(context, settings, obj, direct_image=None):
    direct = direct_image or ensure_normal_detail_normal_image(settings, context=context)
    _multitarget_mark_images(settings, obj)
    signature = _multitarget_mesh_signature(obj, settings)
    material = bpy.data.materials.get(_MULTITARGET_GENERIC_MATERIAL_NAME)
    if material is None:
        material = bpy.data.materials.new(_MULTITARGET_GENERIC_MATERIAL_NAME)
    material.use_nodes = True
    material.diffuse_color = (1.0, 1.0, 1.0, 1.0)
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    rebuild = material.get(_MULTITARGET_SIGNATURE_KEY, "") != signature or nodes.get("NoseNormal_GenericToon_DirectNormal") is None
    if rebuild:
        nodes.clear()
        texture = nodes.new("ShaderNodeTexImage")
        texture.name = "NoseNormal_GenericToon_DirectNormal"
        texture.location = (-720, 80)
        normal_map = nodes.new("ShaderNodeNormalMap")
        normal_map.name = "NoseNormal_GenericToon_NormalMap"
        normal_map.space = "TANGENT"
        normal_map.location = (-480, 80)
        light = nodes.new("ShaderNodeCombineXYZ")
        light.name = "NoseNormal_GenericToon_WorldLight"
        light.location = (-480, -70)
        dot_node = nodes.new("ShaderNodeVectorMath")
        dot_node.name = "NoseNormal_GenericToon_Dot"
        dot_node.operation = "DOT_PRODUCT"
        dot_node.location = (-260, 80)
        remap = nodes.new("ShaderNodeMapRange")
        remap.name = "NoseNormal_GenericToon_DotToUnit"
        remap.clamp = True
        remap.inputs["From Min"].default_value = -1.0
        remap.inputs["From Max"].default_value = 1.0
        remap.inputs["To Min"].default_value = 0.0
        remap.inputs["To Max"].default_value = 1.0
        ramp = nodes.new("ShaderNodeValToRGB")
        ramp.name = "NoseNormal_GenericToon_Threshold"
        emission = nodes.new("ShaderNodeEmission")
        output = nodes.new("ShaderNodeOutputMaterial")
        links.new(texture.outputs["Color"], normal_map.inputs["Color"])
        links.new(normal_map.outputs["Normal"], dot_node.inputs[0])
        links.new(light.outputs["Vector"], dot_node.inputs[1])
        links.new(dot_node.outputs["Value"], remap.inputs["Value"])
        links.new(remap.outputs["Result"], ramp.inputs["Fac"])
        links.new(ramp.outputs["Color"], emission.inputs["Color"])
        links.new(emission.outputs["Emission"], output.inputs["Surface"])
        material[_MULTITARGET_SIGNATURE_KEY] = signature
    texture = nodes["NoseNormal_GenericToon_DirectNormal"]
    normal_map = nodes["NoseNormal_GenericToon_NormalMap"]
    light = nodes["NoseNormal_GenericToon_WorldLight"]
    ramp = nodes["NoseNormal_GenericToon_Threshold"]
    uv_name = active_uv_map_name(obj)
    texture.image = _normal_detail_active_live_proxy(context.scene, obj) or direct
    texture.interpolation = "Linear"
    normal_map.uv_map = uv_name
    normal_map.inputs["Strength"].default_value = float(_normal_detail_live_preview_factor(settings, direct))
    bind_texture_to_uv_map(material, texture, uv_name, "NoseNormal_GenericToon_UVMap")
    local_light = shadow_preview_light(settings, obj, require_valid_object=False)
    world_light = obj.matrix_world.to_3x3() @ Vector(local_light)
    world_light = normalize((world_light.x, world_light.y, world_light.z))
    light.inputs["X"].default_value = float(world_light[0])
    light.inputs["Y"].default_value = float(world_light[1])
    light.inputs["Z"].default_value = float(world_light[2])
    threshold = max(0.0, min(1.0, (float(settings.shadow_preview_threshold) + 1.0) * 0.5))
    softness = max(0.0001, min(0.49, float(settings.shadow_preview_softness) * 0.5))
    lower = max(0.0, threshold - softness)
    upper = min(1.0, threshold + softness)
    if upper <= lower:
        upper = min(1.0, lower + 0.0001)
    ramp.color_ramp.elements[0].position = lower
    ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    ramp.color_ramp.elements[1].position = upper
    ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    return material


def _multitarget_update_generic_display(context, settings, obj):
    direct = ensure_normal_detail_normal_image(settings, context=context)
    _multitarget_mark_images(settings, obj)
    # The right-side duplicate is display-only.  Feed it the direct normal image
    # itself so a GPU ROI update does not copy a 2K or 4K image every stroke.
    display = _normal_detail_active_live_proxy(context.scene, obj) or direct
    ensure_normal_detail_preview_object(context.scene, obj, display, role="HEAD")
    return direct


_normal_detail_display_nodes_legacy = _normal_detail_display_nodes


def _normal_detail_display_nodes(obj):
    scene = getattr(bpy.context, "scene", None)
    if scene is not None and bool(scene.get(_MULTITARGET_GENERIC_PREVIEW_KEY, False)):
        direct = bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
        if direct is not None:
            values = _normal_detail_display_nodes_legacy(obj)
            values["COMPOSED_NORMAL"] = direct
            return values
    return _normal_detail_display_nodes_legacy(obj)


_ensure_normal_detail_left_toon_material_legacy = ensure_normal_detail_left_toon_material


def ensure_normal_detail_left_toon_material(context, settings):
    obj = _multitarget_prepare_target(context, settings)
    if obj is None:
        return False
    if _multitarget_generic_preview_needed(settings, obj):
        assign_preview_material(context, obj, _multitarget_generic_material(context, settings, obj))
        return True
    return _ensure_normal_detail_left_toon_material_legacy(context, settings)


_update_sdf_preview_material_image_legacy = update_sdf_preview_material_image


def update_sdf_preview_material_image(image):
    return _update_sdf_preview_material_image_legacy(image)


_refresh_sdf_preview_for_scene_legacy = refresh_sdf_preview_for_scene


def refresh_sdf_preview_for_scene(scene, rebuild_patch=False, interactive=False):
    # Old saved preview flags cannot select a different shading algorithm.
    if scene.get(_MULTITARGET_GENERIC_PREVIEW_KEY, False):
        scene[_MULTITARGET_GENERIC_PREVIEW_KEY] = False
    return _refresh_sdf_preview_for_scene_legacy(scene, rebuild_patch=rebuild_patch, interactive=interactive)


def _normal_detail_bind_live_preview_image(context, target, image):
    """Point display-only materials at the low-resolution live proxy or final map."""
    scene = getattr(context, "scene", None)
    if scene is None or target is None or image is None:
        return 0
    preview = normal_detail_preview_object_for_source(scene, target, role="HEAD")
    materials = []
    if preview is not None:
        materials.extend(material for material in preview.data.materials if material is not None)
    generic = bpy.data.materials.get(_MULTITARGET_GENERIC_MATERIAL_NAME)
    if generic is not None:
        materials.append(generic)
    updated = 0
    for material in materials:
        nodes = getattr(getattr(material, "node_tree", None), "nodes", None)
        if nodes is None:
            continue
        for node_name in (
            NORMAL_DETAIL_DIRECT_TEXTURE_NODE_NAME,
            "NoseNormal_ComposedPreview_Texture",
            "NoseNormal_GenericToon_DirectNormal",
        ):
            node = nodes.get(node_name)
            if node is not None and getattr(node, "image", None) is not image:
                node.image = image
                updated += 1
    return updated

def _multitarget_update_live_normal_display(context, direct_image, target=None):
    scene = getattr(context, "scene", None)
    if scene is None or direct_image is None:
        return None
    settings = getattr(scene, "nose_toon_normal_settings", None)
    target = target or getattr(settings, "target_mesh", None)
    if target is None or getattr(target, "type", None) != "MESH":
        return None
    if not bool(scene.get(_MULTITARGET_GENERIC_PREVIEW_KEY, False)):
        base = bpy.data.images.get(NORMAL_DETAIL_BASE_IMAGE_NAME)
        if base is not None:
            preview = normal_detail_preview_object_for_source(scene, target, role="HEAD")
            material = (
                preview.data.materials[0]
                if preview is not None and preview.data.materials else None
            )
            nodes = getattr(getattr(material, "node_tree", None), "nodes", None)
            base_node = (
                nodes.get(NORMAL_DETAIL_BASE_TEXTURE_NODE_NAME)
                if nodes is not None else None
            )
            if (
                material is None
                or not bool(material.get("nose_normal_detail_live_rnm", False))
                or base_node is None
                or base_node.image is not base
            ):
                preview = ensure_normal_detail_preview_object(
                    scene, target, base, role="HEAD"
                )
            _normal_detail_bind_live_preview_image(context, target, direct_image)
            return preview
    # Generic meshes display their direct tangent normal layer alone.
    return ensure_normal_detail_preview_object(
        scene, target, direct_image, role="HEAD"
    )


def _multitarget_generic_paint_preview_active(context):
    scene = getattr(context, "scene", None)
    return scene is not None and bool(scene.get(_MULTITARGET_GENERIC_PREVIEW_KEY, False))


_detail_paint_initialize_gpu_sdf_backend_legacy = NOSE_NORMAL_OT_detail_paint_session._initialize_gpu_sdf_backend
_detail_paint_schedule_stroke_preview_refresh_legacy = NOSE_NORMAL_OT_detail_paint_session._schedule_stroke_preview_refresh
_detail_paint_flush_gpu_preview_legacy = NOSE_NORMAL_OT_detail_paint_session._flush_gpu_preview


def _multitarget_initialize_gpu_sdf_backend(self, context, settings):
    if _multitarget_generic_paint_preview_active(context):
        self._gpu_sdf_session = None
        self._gpu_sdf_preview_pending = False
        context.scene["nose_normal_detail_perf_status"] = "GPU Paint / geometry-normal Toon"
        return False
    return _detail_paint_initialize_gpu_sdf_backend_legacy(self, context, settings)


def _multitarget_schedule_stroke_preview_refresh(self, context):
    if _multitarget_generic_paint_preview_active(context):
        self._gpu_sdf_preview_pending = False
        # The modal GPU timer coalesces live-proxy resampling; do not dispatch
        # an image-sized preview compute for every mouse move.
        self._gpu_sdf_preview_pending = True
        context.scene["nose_normal_detail_perf_status"] = "GPU Paint / geometry-normal Toon"
        return None
    return _detail_paint_schedule_stroke_preview_refresh_legacy(self, context)


def _multitarget_flush_gpu_preview(self, context, *, force=False):
    # The legacy flush patches the ROI proxy and rebinds both display
    # materials. A generic refresh here repacks the entire export image and
    # rescans every UV loop on each stroke, even though nothing else changed.
    return _detail_paint_flush_gpu_preview_legacy(self, context, force=force)


NOSE_NORMAL_OT_detail_paint_session._initialize_gpu_sdf_backend = _multitarget_initialize_gpu_sdf_backend
NOSE_NORMAL_OT_detail_paint_session._schedule_stroke_preview_refresh = _multitarget_schedule_stroke_preview_refresh
NOSE_NORMAL_OT_detail_paint_session._flush_gpu_preview = _multitarget_flush_gpu_preview


def _write_normal_detail_rgba_png(path, width, height, rgba):
    """Write raw Non-Color pixels without Blender's generated-float PNG bug."""
    import struct
    import zlib

    width = int(width)
    height = int(height)
    if _np is not None:
        values = _np.asarray(rgba, dtype=_np.float32).reshape(height, width, 4)
        encoded = _np.rint(_np.clip(values, 0.0, 1.0) * 255.0).astype(_np.uint8)
        scanlines = _np.empty((height, 1 + width * 4), dtype=_np.uint8)
        scanlines[:, 0] = 0
        # Blender pixel rows start at UV V=0; PNG scanlines start at the top.
        scanlines[:, 1:] = encoded[::-1].reshape(height, width * 4)
        payload = scanlines.tobytes()
    else:
        values = list(rgba)
        if len(values) != width * height * 4:
            raise ValueError("Normal export dimensions do not match its RGBA pixels.")
        payload = bytearray()
        row_values = width * 4
        for y in range(height - 1, -1, -1):
            payload.append(0)
            start = y * row_values
            for value in values[start:start + row_values]:
                payload.append(int(max(0.0, min(1.0, float(value))) * 255.0 + 0.5))
        payload = bytes(payload)

    def png_chunk(kind, data):
        checksum = zlib.crc32(kind)
        checksum = zlib.crc32(data, checksum) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", checksum)

    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n"
    png += png_chunk(b"IHDR", header)
    png += png_chunk(b"IDAT", zlib.compress(payload, 6))
    png += png_chunk(b"IEND", b"")
    Path(path).write_bytes(png)


def _multitarget_export_painted_normal_png(context, settings, obj):
    target = _multitarget_prepare_target(context, settings)
    if target is None or target is not obj:
        raise ValueError(context.scene.get(_MULTITARGET_STATUS_KEY, "Target mesh is unavailable."))
    sync_active_normal_detail_sessions()
    # Export the synchronized canonical canvas directly. Calling ensure again
    # can repack/convert an already painted float image in Blender 5.2.
    direct = bpy.data.images.get(NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    if direct is None:
        direct = ensure_normal_detail_normal_image(settings, context=context)
    _multitarget_mark_images(settings, target)
    folder = Path(bpy.path.abspath(settings.output_dir))
    folder.mkdir(parents=True, exist_ok=True)
    label = "".join(char if char.isalnum() or char in ("-", "_") else "_" for char in target.name).strip("_") or "Head"
    package = "".join(char if char.isalnum() or char in ("-", "_") else "_" for char in (settings.sdf_package_name.strip() or "T_Head_Toon")).strip("_") or "T_Head_Toon"
    path = folder / f"{package}_{label}_PaintedNormal.png"
    rgba = _copy_normal_detail_normal_values(_normal_detail_image_rgba_values(direct))
    # Alpha stores editable height/session data in the live image. A normal
    # PNG is an opaque RGB asset, and Unreal optionally needs inverted green.
    if _np is not None:
        rgba[3::4] = 1.0
        if bool(settings.flip_green):
            rgba[1::4] = 1.0 - rgba[1::4]
    else:
        for index in range(0, len(rgba), 4):
            rgba[index + 3] = 1.0
            if bool(settings.flip_green):
                rgba[index + 1] = 1.0 - float(rgba[index + 1])
    _write_normal_detail_rgba_png(path, direct.size[0], direct.size[1], rgba)
    return path, int(direct.size[0]), int(direct.size[1])

class NOSE_NORMAL_OT_preview_sdf_toon_shadow_generic(Operator):
    bl_idname = "nose_normal.preview_sdf_toon_shadow"
    bl_label = "Preview SDF Toon Shadow"
    bl_description = "Preview the active head through the v0.11.2 SDF toon pipeline."
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        settings = getattr(context.scene, "nose_toon_normal_settings", None)
        return settings is not None and (getattr(settings, "target_mesh", None) is not None or any(obj.type == "MESH" for obj in context.scene.objects))

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        target = normal_detail_head_target(context, settings)
        if target is None:
            self.report({"ERROR"}, context.scene.get(_MULTITARGET_STATUS_KEY, "Select a target head mesh."))
            return {"CANCELLED"}
        if _multitarget_generic_preview_needed(settings, target):
            direct = ensure_normal_detail_normal_image(settings, context=context)
            _multitarget_mark_images(settings, target)
            assign_preview_material(context, target, _multitarget_generic_material(context, settings, target, direct))
            context.scene[_MULTITARGET_GENERIC_PREVIEW_KEY] = True
            context.scene["nose_normal_sdf_preview_active"] = True
            _sdf_preview_cache.pop(context.scene.name, None)
            _multitarget_update_generic_display(context, settings, target)
            context.scene[_MULTITARGET_STATUS_KEY] = f"{target.name}: geometry-normal Toon preview | UV {active_uv_map_name(target)}"
            self.report({"INFO"}, "Geometry-normal Toon preview is active.")
            return {"FINISHED"}
        context.scene[_MULTITARGET_GENERIC_PREVIEW_KEY] = False
        return NOSE_NORMAL_OT_preview_sdf_toon_shadow.execute(self, context)


class NOSE_NORMAL_OT_export_painted_normal(Operator):
    bl_idname = "nose_normal.export_painted_normal"
    bl_label = "Export Painted Normal PNG"
    bl_description = "Export the final tangent normal including the independent grooming layer."
    bl_options = {"REGISTER"}

    @classmethod
    def poll(cls, context):
        settings = getattr(context.scene, "nose_toon_normal_settings", None)
        target = getattr(settings, "target_mesh", None) if settings is not None else None
        valid, _message = _multitarget_validate_mesh(target)
        return bool(valid)

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        target = normal_detail_head_target(context, settings)
        if target is None:
            self.report({"ERROR"}, context.scene.get(_MULTITARGET_STATUS_KEY, "Select a target head mesh."))
            return {"CANCELLED"}
        try:
            path, width, height = _multitarget_export_painted_normal_png(context, settings, target)
        except (OSError, RuntimeError, ValueError) as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
        self.report({"INFO"}, f"Painted normal exported: {path} ({width}x{height})")
        return {"FINISHED"}

from . import nose_toon_normal_baker_groom as _groom
from . import nose_toon_normal_baker_legacy_toon as _legacy_toon
from . import nose_toon_normal_baker_live_eye as _live_eye
from . import nose_toon_normal_baker_single_view as _single_view
from . import nose_toon_normal_baker_live_compose as _live_compose
from . import nose_toon_normal_baker_fast_math as _fast_math
from . import nose_toon_normal_baker_perf26 as _perf26
from . import nose_toon_normal_baker_perf27 as _perf27
from . import nose_toon_normal_baker_perf28 as _perf28
from . import nose_toon_normal_baker_live_shadow as _live_shadow
from . import nose_toon_normal_baker_paint_uv as _paint_uv
from . import nose_toon_normal_baker_paint_target as _paint_target
from . import nose_toon_normal_baker_universal as _universal
from . import nose_toon_normal_baker_tool_ui as _tool_ui
from . import nose_toon_normal_baker_brush_mode_settings as _brush_mode_settings
import sys as _sys
_groom.shutdown()
_groom=importlib.reload(_groom)
_legacy_toon=importlib.reload(_legacy_toon)
_live_eye=importlib.reload(_live_eye)
_single_view=importlib.reload(_single_view)
_live_compose=importlib.reload(_live_compose)
_fast_math=importlib.reload(_fast_math)
_perf26=importlib.reload(_perf26)
_perf27=importlib.reload(_perf27)
_perf28=importlib.reload(_perf28)
_live_shadow=importlib.reload(_live_shadow)
_paint_uv=importlib.reload(_paint_uv)
_paint_target=importlib.reload(_paint_target)
_universal=importlib.reload(_universal)
_tool_ui.shutdown()
_tool_ui=importlib.reload(_tool_ui)
_sys.modules[__name__]._groom = _groom
_sys.modules[__name__]._legacy_toon = _legacy_toon
_groom.install(_sys.modules[__name__])
_legacy_toon.install(_sys.modules[__name__])
_live_compose.install(_sys.modules[__name__])
_live_eye.install(_sys.modules[__name__])
_live_shadow.install(_sys.modules[__name__])
_single_view.install(_sys.modules[__name__])
_fast_math.install(_sys.modules[__name__])
_perf26.install(_sys.modules[__name__])
_perf27.install(_sys.modules[__name__])
_perf28.install(_sys.modules[__name__])
_universal.install(_sys.modules[__name__])
_tool_ui.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_brush_presets as _brush_presets
_brush_presets.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_startup as _startup
_startup.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_native_queries as _native_queries
_native_queries.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_startup_projection as _startup_projection
_startup_projection.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_undo as _undo
_undo.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_texture_brushes as _texture_brushes
from . import nose_toon_normal_baker_parameter_panel as _parameter_panel
from . import nose_toon_normal_baker_parameter_input as _parameter_input
_parameter_panel.install(_sys.modules[__name__])
_parameter_input.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_uv_workspace as _uv_workspace
_uv_workspace.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_brush_shelf as _brush_shelf
_brush_shelf.shutdown()
_brush_shelf=importlib.reload(_brush_shelf)
_brush_shelf.install(_sys.modules[__name__])
_texture_brushes.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_startup_pack_math as _startup_pack_math
_startup_pack_math.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_startup_display as _startup_display
_startup_display.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_startup_eye as _startup_eye
_startup_eye.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_resolution as _resolution
_resolution.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_curve_refresh as _curve_refresh
_curve_refresh.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_curve_edit as _curve_edit
_curve_edit.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_startup68 as _startup68
_startup68.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_face_setup as _face_setup
from . import nose_toon_normal_baker_face_bilateral as _face_bilateral
from . import nose_toon_normal_baker_face_side as _face_side
_face_setup.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_face_initialize_apply as _face_initialize_apply
_face_initialize_apply.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_auxiliary_normal as _auxiliary_normal
from . import nose_toon_normal_baker_auxiliary_ui as _auxiliary_ui
_auxiliary_normal = importlib.reload(_auxiliary_normal)
_auxiliary_ui = importlib.reload(_auxiliary_ui)
_auxiliary_normal.clear_cache()
_auxiliary_ui.install(_sys.modules[__name__])
from . import nose_toon_normal_baker_shadow_atlas_apply as _shadow_atlas_apply
from . import nose_toon_normal_baker_shadow_atlas_ui as _shadow_atlas_ui
_shadow_atlas_ui.shutdown()
from . import nose_toon_normal_baker_shadow_atlas_model as _shadow_atlas_model
_shadow_atlas_model = importlib.reload(_shadow_atlas_model)
_shadow_atlas_apply = importlib.reload(_shadow_atlas_apply)
_shadow_atlas_ui = importlib.reload(_shadow_atlas_ui)
_shadow_atlas_apply.install(_sys.modules[__name__])
_shadow_atlas_ui.install(_sys.modules[__name__])

classes = (
    NoseToonNormalSettings,
    NOSE_NORMAL_OT_set_curve_visibility,
    NOSE_NORMAL_OT_apply_standard_rembrandt_preset,
    NOSE_NORMAL_OT_create_cheek_convex_profile,
    NOSE_NORMAL_OT_edit_cheek_convex_profile,
    NOSE_NORMAL_OT_create_rembrandt_curve,
    NOSE_NORMAL_OT_pick_uv_bounds,
    NOSE_NORMAL_OT_edit_custom_region_curve,
    NOSE_NORMAL_OT_update_custom_region_from_curve,
    NOSE_NORMAL_OT_clear_custom_region,
    NOSE_NORMAL_OT_bake_normal_map,
    NOSE_NORMAL_OT_bake_debug_material_map,
    NOSE_NORMAL_OT_bake_gfn_toon_source_normals,
    NOSE_NORMAL_OT_bake_gfn_toon_source_with_nose_patch,
    NOSE_NORMAL_OT_pick_preview_light,
    NOSE_NORMAL_OT_preview_gfn_toon_shadow,
    NOSE_NORMAL_OT_validate_rembrandt_light_set,
    NOSE_NORMAL_OT_initialize_anatomy_guide,
    NOSE_NORMAL_OT_weight_paint_anatomy_guide,
    NOSE_NORMAL_OT_reset_anatomy_guide,
    NOSE_NORMAL_OT_sync_detail_preview_view,
    NOSE_NORMAL_OT_detail_paint_session,
    NOSE_NORMAL_OT_clear_detail_height,
    NOSE_NORMAL_OT_clear_detail_freeze,
    NOSE_NORMAL_OT_finish_detail_paint,
    NOSE_NORMAL_OT_preview_sdf_toon_shadow_generic,
    NOSE_NORMAL_OT_export_painted_normal,
    NOSE_NORMAL_OT_validate_sdf_light_set,
    NOSE_NORMAL_OT_export_ue_toon_package,
    NOSE_NORMAL_OT_restore_preview_materials,
    NOSE_NORMAL_PT_panel,
    *_groom.CLASSES,
    *_single_view.CLASSES,
    *_tool_ui.CLASSES,
    *_brush_presets.CLASSES,
    *_texture_brushes.CLASSES,
    *_parameter_panel.CLASSES,
    *_parameter_input.CLASSES,
    *_uv_workspace.CLASSES,
    *_face_setup.CLASSES,
    *_face_initialize_apply.CLASSES,
    *_auxiliary_ui.CLASSES,
    *_shadow_atlas_ui.CLASSES,
)

_nose_normal_registered_by_this_module = False


def _set_curve_viewport_visible(curve_object, visible):
    if curve_object is None:
        return
    hidden = not bool(visible)
    curve_object.hide_viewport = hidden
    try:
        curve_object.hide_set(hidden)
    except RuntimeError:
        pass


def refresh_curve_display_styles(scene):
    settings = getattr(scene, "nose_toon_normal_settings", None)
    region_visible = True if settings is None else bool(getattr(settings, "sdf_show_region_curve", True))
    profile_visible = True if settings is None else bool(getattr(settings, "sdf_show_profile_curve", True))
    zero_visible = True if settings is None else bool(getattr(settings, "sdf_show_zero_height_reference", True))
    mirror_visible = False if settings is None else bool(getattr(settings, "mirror_u", False) or _face_bilateral.payload(settings.target_mesh))
    entries = (
        (custom_region_outline_object(scene),region_outline_material(),REGION_CURVE_COLOR,0.0018,0.0006,region_visible),
        (bpy.data.objects.get(MIRRORED_REGION_OUTLINE_OBJECT_NAME),mirrored_region_outline_material(),MIRRORED_CURVE_COLOR,0.0018,0.0006,region_visible and mirror_visible),
        (cheek_profile_object(scene),cheek_profile_material(),PROFILE_CURVE_COLOR,0.0020,0.0007,profile_visible),
        (bpy.data.objects.get(MIRRORED_CHEEK_PROFILE_OBJECT_NAME),cheek_profile_material("Nose Normal Mirrored Cheek Profile",MIRRORED_CURVE_COLOR),MIRRORED_CURVE_COLOR,0.0011,0.0004,profile_visible and mirror_visible),
        (bpy.data.objects.get(ZERO_HEIGHT_RING_OBJECT_NAME),cheek_profile_material("Nose Normal Zero Height Ring",ZERO_HEIGHT_CURVE_COLOR),ZERO_HEIGHT_CURVE_COLOR,0.0011,0.0004,zero_visible),
        (bpy.data.objects.get(MIRRORED_ZERO_HEIGHT_RING_OBJECT_NAME),cheek_profile_material("Nose Normal Mirrored Zero Height Ring",ZERO_HEIGHT_CURVE_COLOR),ZERO_HEIGHT_CURVE_COLOR,0.0011,0.0004,zero_visible and mirror_visible),
    )
    for curve_object,material,color,scale,minimum,visible in entries:
        if curve_object is None or curve_object.type != "CURVE":
            continue
        parent = curve_object.parent
        parent_scale = max(parent.dimensions) if parent is not None else 1.0
        # Bevel radius is in the curve's local space; parent dimensions are
        # world-space. Imported centimetre-scale meshes previously multiplied
        # the .01 scale twice, making otherwise visible guides subpixel thin.
        world_scale = max((curve_object.matrix_world.to_3x3().col[i].length for i in range(3)), default=1.0)
        local_radius = parent_scale * scale / max(world_scale, 1.e-12)
        curve_object.data.bevel_depth = max(local_radius, 1.e-8)
        if not curve_object.data.materials:
            curve_object.data.materials.append(material)
        else:
            curve_object.data.materials[0] = material
        curve_object.color = tuple(color)
        curve_object.show_in_front = True
        curve_object.hide_render = True
        _set_curve_viewport_visible(curve_object, visible)

def migrate_sdf_preview_light_mode():
    try:
        scenes = bpy.data.scenes
    except AttributeError:
        return 0.10
    for scene in scenes:
        settings = getattr(scene, "nose_toon_normal_settings", None)
        if settings is None:
            continue
        try:
            already_set = settings.is_property_set("sdf_preview_light_mode")
        except AttributeError:
            already_set = False
        if not already_set:
            try:
                legacy_follow_set = settings.is_property_set("shadow_preview_follow_light")
            except AttributeError:
                legacy_follow_set = False
            legacy_follow = legacy_follow_set and bool(
                getattr(settings, "shadow_preview_follow_light", False)
            )
            settings.sdf_preview_light_mode = "OBJECT" if legacy_follow else "MANUAL"
        if str(getattr(settings, "normal_detail_preview_mode", "COMPOSED_NORMAL")) not in {
            "COMPOSED_NORMAL",
            "DETAIL_HEIGHT",
        }:
            settings.normal_detail_preview_mode = "COMPOSED_NORMAL"
        refresh_curve_display_styles(scene)
    return None


def clear_existing_nose_normal_registration():
    _shadow_atlas_ui.shutdown()
    _face_setup.shutdown()
    _brush_shelf.shutdown()
    _tool_ui.shutdown()
    _groom.shutdown()
    _shutdown_all_normal_detail_paint_sessions()
    _auxiliary_normal.clear_cache()
    _unregister_owned_timers()
    _reset_owned_timer_pending_flags()
    _gpu_paint.clear_shader_cache()
    _custom_region_uv_triangle_cache.clear()
    _preview_patch_state.clear()
    _sdf_preview_cache.clear()
    _sdf_preview_last_interactive_refresh.clear()
    _normal_detail_paint_sessions.clear()
    _normal_detail_height_cache.clear()
    _normal_detail_normal_cache.clear()
    _normal_detail_surface_gradient_cache.clear()
    remove_normal_detail_preview_objects()
    _remove_handler_by_stable_identity(
        bpy.app.handlers.depsgraph_update_post,
        nose_normal_preview_depsgraph_handler,
    )
    _remove_handler_by_stable_identity(
        bpy.app.handlers.save_pre,
        nose_normal_detail_save_pre_handler,
    )
    _remove_handler_by_stable_identity(
        bpy.app.handlers.load_pre,
        nose_normal_detail_load_pre_handler,
    )
    _remove_handler_by_stable_identity(
        bpy.app.handlers.load_post,
        nose_normal_detail_load_post_handler,
    )
    if hasattr(bpy.types.Scene, "nose_toon_normal_settings"):
        del bpy.types.Scene.nose_toon_normal_settings
    _unregister_owned_classes()
    for cls in reversed(classes):
        existing = getattr(bpy.types, cls.__name__, None)
        candidates = (existing, cls) if existing is not cls else (cls,)
        for candidate in candidates:
            if candidate is None:
                continue
            try:
                bpy.utils.unregister_class(candidate)
            except (RuntimeError, ValueError):
                pass


def register():
    global _nose_normal_registered_by_this_module
    clear_existing_nose_normal_registration()
    for cls in classes:
        bpy.utils.register_class(cls)
    bpy.app.driver_namespace[OWNED_CLASS_REGISTRY_KEY] = tuple(classes)
    bpy.types.Scene.nose_toon_normal_settings = PointerProperty(type=NoseToonNormalSettings)
    _shadow_atlas_ui.register_props()
    _remove_handler_by_stable_identity(
        bpy.app.handlers.depsgraph_update_post,
        nose_normal_preview_depsgraph_handler,
    )
    bpy.app.handlers.depsgraph_update_post.append(nose_normal_preview_depsgraph_handler)
    _remove_handler_by_stable_identity(
        bpy.app.handlers.save_pre,
        nose_normal_detail_save_pre_handler,
    )
    bpy.app.handlers.save_pre.append(nose_normal_detail_save_pre_handler)
    _remove_handler_by_stable_identity(
        bpy.app.handlers.load_pre,
        nose_normal_detail_load_pre_handler,
    )
    _remove_handler_by_stable_identity(
        bpy.app.handlers.load_post,
        nose_normal_detail_load_post_handler,
    )
    bpy.app.handlers.load_pre.append(nose_normal_detail_load_pre_handler)
    bpy.app.handlers.load_post.append(nose_normal_detail_load_post_handler)
    _register_owned_timer(migrate_sdf_preview_light_mode, first_interval=0.12)
    _groom.start_display()
    _nose_normal_registered_by_this_module = True


def unregister():
    global _nose_normal_registered_by_this_module
    clear_existing_nose_normal_registration()
    _nose_normal_registered_by_this_module = False
if __name__ == "__main__":
    register()













