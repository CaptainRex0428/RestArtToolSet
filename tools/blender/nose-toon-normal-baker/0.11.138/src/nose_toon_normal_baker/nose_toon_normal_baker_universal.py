"""Mesh-owned input normals with the shared GFN toon shading pipeline.

Material recognition selects the source normal basis and export convention only.
Every target uses the same anatomy, curve, SDF union and presentation code.
"""
import json
from functools import lru_cache
import sys
import bpy
import numpy as np

HOST = None


@lru_cache(maxsize=32)
def _saved_material_names(serialized):
    # Cache JSON only, not recognition: live material/node edits remain visible.
    state = json.loads(serialized)
    return tuple(state.get('materials', ()))


def is_universal(obj):
    if obj is None or obj.type != 'MESH':
        return False
    materials = list(obj.data.materials)
    try:
        names = _saved_material_names(obj.get('nose_normal_preview_materials', '{}'))
        materials.extend(bpy.data.materials.get(n) for n in names if n)
    except (ValueError, TypeError):
        pass
    if obj.get('nose_normal_gfn_adapted', False) or any(
            m and m.get('nose_normal_gfn_adapted', False) for m in materials):
        return True
    if HOST is not None:
        return not any(m and HOST.gfn_toon_source_description(m) for m in materials)
    # Recognition is available before install too (target migration imports us).
    from . import gfn_toon_source_description
    return not any(m and gfn_toon_source_description(m) for m in materials)


def _world_light(h, settings, obj):
    local = np.asarray(h.shadow_preview_light(settings, obj), dtype=np.float64)
    if h.sdf_preview_uses_light_object(settings):
        matrix = np.asarray(obj.matrix_world.to_3x3(), dtype=np.float64)
    else:
        matrix = np.asarray(obj.matrix_world.to_quaternion().to_matrix(), dtype=np.float64)
    world = matrix @ local
    return world / max(float(np.linalg.norm(world)), 1.e-12)


def install(host):
    global HOST
    HOST = host
    host._universal = sys.modules[__name__]
    from . import nose_toon_normal_baker_common_guides as guides
    original_guides = host._legacy_toon.ensure_guides

    def ensure_guides(context, settings, obj):
        return guides.ensure_guides(host, context, settings, obj,
                                   native_ensure=original_guides, universal=is_universal(obj))

    host._legacy_toon.ensure_guides = ensure_guides
    original_cache = host.ensure_sdf_source_cache

    def cache(context, settings, obj, resolution, force_rebake=False):
        ensure_guides(context, settings, obj)
        previous = host._sdf_preview_cache.get(context.scene.name)
        target_kind = str(obj.get('nose_normal_target_kind', 'FACE'))
        if previous and previous.get('target_kind', 'FACE') != target_kind:
            host._sdf_preview_cache.pop(context.scene.name, None)
            host._sdf_preview_resolution_levels.pop((context.scene.name, obj.name), None)
            force_rebake = True
        # A hot reload or old in-memory session must not reuse the former
        # N dot L cache, which has no anatomy graph or curve masks.
        if previous and previous.get('universal_geometry'):
            host._sdf_preview_cache.pop(context.scene.name, None)
            force_rebake = True
        result = original_cache(context, settings, obj, resolution, force_rebake)
        result['target_kind'] = target_kind
        result['shadow_algorithm'] = 'GFN_SDF_CURVE'
        result['geometry_source'] = 'MESH' if is_universal(obj) else 'GFN_MATERIAL'
        return result

    host.ensure_sdf_source_cache = cache
    original_bake = host.gfn_toon_source_bake_image
    def source_bake(context, settings, obj, width, height, path):
        if not is_universal(obj):
            return original_bake(context, settings, obj, width, height, path)
        # Engine-package export must use this mesh's source too. Never bake
        # transferred template normals into an arbitrary model's source atlas.
        surface = host.bake_mesh_surface_data(context, obj, width, height)
        values = np.ones((int(width) * int(height), 4), dtype=np.float32)
        values[:, :3] = np.asarray(host.tangent_vectors_to_object(surface[0], surface[1])) * .5 + .5
        name = 'NoseNormal_MeshObjectSource_' + host._multitarget_asset_id(obj)
        image = bpy.data.images.get(name)
        if image is None:
            image = bpy.data.images.new(name, width=int(width), height=int(height), alpha=True, float_buffer=True)
        if image.colorspace_settings.name != 'Non-Color':
            image.colorspace_settings.name = 'Non-Color'
        if tuple(image.size) != (int(width), int(height)):
            image.scale(int(width), int(height))
        image.pixels.foreach_set(values.reshape(-1))
        image.update()
        return image
    host.gfn_toon_source_bake_image = source_bake
    # Keep each mesh's existing canvas, UV ownership and export convention.
    # Shared shadow caches now provide full composed images for both sources.
    original_display = host._normal_detail_display_nodes

    def display_nodes(obj):
        if not is_universal(obj):
            return original_display(obj)
        scene = getattr(bpy.context, 'scene', None)
        op = host._single_view._paint_operator(scene) if scene is not None else None
        live = getattr(op, '_live_compose_session', None) if op is not None else None
        image = getattr(live, 'image', None)
        if image is None:
            image = bpy.data.images.get(host._single_view.EFFECTIVE_IMAGE)
        if image is None:
            return original_display(obj)
        return {'COMPOSED_NORMAL': image,
                'DETAIL_HEIGHT': bpy.data.images.get(host.NORMAL_DETAIL_HEIGHT_PREVIEW_IMAGE_NAME)}

    host._normal_detail_display_nodes = display_nodes
    # Automatic eye discovery is an authored GFN input relationship, not a
    # shadow rule. A generic head must not pick another model's eye object.
    from . import nose_toon_normal_baker_live_eye as eye
    original_eye = eye.update
    def update_eye(h, context, shadow, cache):
        if is_universal(context.scene.nose_toon_normal_settings.target_mesh):
            return False
        return original_eye(h, context, shadow, cache)
    eye.update = update_eye

    from . import nose_toon_normal_baker_fragment as fragment
    fragment.install(host)
