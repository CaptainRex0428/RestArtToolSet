"""Adapt the bundled GFN head shading to an untextured UV-mapped head.

The GFN shader's object-coordinate normal generator is specific to its source
head.  A transferred tangent map keeps its authored look while letting the
normal painter operate in the destination mesh's own UV and tangent frame.
"""

import math
import json
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.kdtree import KDTree


ASSET = Path(__file__).with_name("gfn_head_template.blend")
MATERIAL_NAME = "NoseNormal_GFN_Head_Template"
REFERENCE_NAME = "NoseNormal_GFN_ReferenceHead"
IMAGE_NAME = "NoseNormal_GFN_ReferenceObjectNormal"
BASE_ATTRIBUTE = "NoseNormal_GFN_BaseTangent"
MATERIAL_MARKER = "nose_normal_gfn_adapted"


def load_template():
    material = bpy.data.materials.get(MATERIAL_NAME)
    reference = bpy.data.objects.get(REFERENCE_NAME)
    image = bpy.data.images.get(IMAGE_NAME)
    if material is None or reference is None or image is None:
        if not ASSET.is_file():
            raise FileNotFoundError("The bundled GFN head template is missing: " + str(ASSET))
        with bpy.data.libraries.load(str(ASSET), link=False) as (source, loaded):
            if material is None:
                loaded.materials = [MATERIAL_NAME]
            if reference is None:
                loaded.objects = [REFERENCE_NAME]
            if image is None:
                loaded.images = [IMAGE_NAME]
        material = bpy.data.materials.get(MATERIAL_NAME)
        reference = bpy.data.objects.get(REFERENCE_NAME)
        image = bpy.data.images.get(IMAGE_NAME)
    if material is None or reference is None or image is None:
        raise RuntimeError("Could not load the complete bundled GFN template")
    return material, reference, image


def _bounds(mesh):
    coordinates = np.empty((len(mesh.vertices), 3), dtype=np.float32)
    mesh.vertices.foreach_get("co", coordinates.ravel())
    low = coordinates.min(axis=0)
    high = coordinates.max(axis=0)
    return (low + high) * 0.5, np.maximum(high - low, 1e-8)


def _correspondence(reference, destination):
    reference_mesh = reference.data
    source_center, source_size = _bounds(reference_mesh)
    target_center, target_size = _bounds(destination)
    source_positions = np.empty((len(reference_mesh.vertices), 3), dtype=np.float32)
    reference_mesh.vertices.foreach_get("co", source_positions.ravel())
    target_positions = np.empty((len(destination.vertices), 3), dtype=np.float32)
    destination.vertices.foreach_get("co", target_positions.ravel())
    # A saved GFN Head can contain only the source head's positive half before
    # its Mirror modifier. Normalizing that half to its own bounds shifts every
    # feature and corrupts the transferred normals. Use its original coordinates
    # when they already coincide with the bundled full-head reference.
    direct_tree = KDTree(len(reference_mesh.vertices))
    for index, position in enumerate(source_positions):
        direct_tree.insert(Vector(position), index)
    direct_tree.balance()
    sample_step = max(1, len(target_positions) // 128)
    direct_distances = [
        direct_tree.find(Vector(position))[2]
        for position in target_positions[::sample_step]
    ]
    direct_match = (
        bool(direct_distances)
        and float(np.median(direct_distances)) <
        max(float(np.linalg.norm(source_size)) * 0.0005, 1.0e-5)
    )
    tree = KDTree(len(reference_mesh.loops))
    for index, loop in enumerate(reference_mesh.loops):
        position = source_positions[loop.vertex_index]
        key = Vector(position) if direct_match else Vector(
            tuple((position[axis] - source_center[axis]) / source_size[axis] for axis in range(3))
        )
        tree.insert(key, index)
    tree.balance()
    matches = []
    for loop in destination.loops:
        position = target_positions[loop.vertex_index]
        key = Vector(position) if direct_match else Vector(
            tuple((position[axis] - target_center[axis]) / target_size[axis] for axis in range(3))
        )
        _point, source_index, distance = tree.find(key)
        matches.append((source_index, distance))
    return matches


def _transfer_face_attributes(reference, destination, matches):
    for source in reference.data.color_attributes:
        if source.domain != "CORNER":
            continue
        target = destination.color_attributes.get(source.name)
        if target is None:
            target = destination.color_attributes.new(name=source.name, type=source.data_type, domain="CORNER")
        if target.domain != "CORNER":
            continue
        for index, (source_index, _distance) in enumerate(matches):
            target.data[index].color = source.data[source_index].color


def bind_normal_image(material, image, uv_name):
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    texture = nodes.get("NoseNormal_GFN_TemplateNormalTexture")
    if texture is None:
        texture = nodes.get("Image Texture") or nodes.new("ShaderNodeTexImage")
        texture.name = "NoseNormal_GFN_TemplateNormalTexture"
    normal_map = nodes.get("NoseNormal_GFN_TemplateNormalMap")
    if normal_map is None:
        normal_map = nodes.get("Normal Map") or nodes.new("ShaderNodeNormalMap")
        normal_map.name = "NoseNormal_GFN_TemplateNormalMap"
    uv = nodes.get("NoseNormal_GFN_TemplateUV")
    if uv is None:
        uv = nodes.get("UV Map") or nodes.new("ShaderNodeUVMap")
        uv.name = "NoseNormal_GFN_TemplateUV"
    uv.uv_map = uv_name
    texture.image = image
    normal_map.space = "TANGENT"
    normal_map.uv_map = uv_name
    normal_map.inputs["Strength"].default_value = 1.0
    links.new(uv.outputs["UV"], texture.inputs["Vector"])
    links.new(texture.outputs["Color"], normal_map.inputs["Color"])
    toon = next((node for node in nodes if node.type == "GROUP" and node.node_tree and node.node_tree.name.startswith("GFN: Toon preview")), None)
    if toon is None:
        raise RuntimeError("The GFN Toon preview shader input is missing")
    links.new(normal_map.outputs["Normal"], toon.inputs["Normal"])


def install_on_blank_target(target, *, preview_restore=None):
    if target is None or target.type != "MESH" or target.data.uv_layers.active is None:
        return None
    if "nose_normal_preview_materials" in target:
        state = json.loads(target["nose_normal_preview_materials"])
        if any(bpy.data.materials.get(name) is not None for name in state.get("materials", [])):
            return None
        if preview_restore is not None:
            preview_restore()
    current = target.active_material
    if current is not None and bool(current.get(MATERIAL_MARKER, False)):
        return current
    if any(material is not None for material in target.data.materials):
        return None
    template, reference, _reference_image = load_template()
    material = template.copy()
    material.name = "NoseNormal_GFN_" + target.name
    material[MATERIAL_MARKER] = True
    material["nose_normal_gfn_target"] = target.name
    bind_normal_image(material, None, target.data.uv_layers.active.name)
    target.data.materials.clear()
    target.data.materials.append(material)
    matches = _correspondence(reference, target.data)
    _transfer_face_attributes(reference, target.data, matches)
    return material


def _create_tangent_attribute(target, reference, reference_image):
    mesh = target.data
    uv_name = mesh.uv_layers.active.name
    mesh.calc_tangents(uvmap=uv_name)
    ref_mesh = reference.data
    ref_mesh.calc_tangents(uvmap=ref_mesh.uv_layers.active.name)
    matches = _correspondence(reference, mesh)
    attribute = mesh.color_attributes.get(BASE_ATTRIBUTE)
    if attribute is None:
        attribute = mesh.color_attributes.new(name=BASE_ATTRIBUTE, type="FLOAT_COLOR", domain="CORNER")
    width, height = tuple(reference_image.size)
    pixels = np.asarray(reference_image.pixels[:], dtype=np.float32).reshape(height, width, 4)
    source_uv = ref_mesh.uv_layers.active.data
    for index, (source_index, distance) in enumerate(matches):
        source_loop = ref_mesh.loops[source_index]
        target_loop = mesh.loops[index]
        uv = source_uv[source_index].uv
        x = min(width - 1, max(0, int(float(uv.x) * width)))
        y = min(height - 1, max(0, int(float(uv.y) * height)))
        rgb = pixels[y, x, :3]
        styled = Vector((float(rgb[0]) * 2 - 1, float(rgb[1]) * 2 - 1, float(rgb[2]) * 2 - 1))
        source_normal = source_loop.normal.normalized()
        target_normal = target_loop.normal.normalized()
        if styled.length < 1e-5:
            styled = source_normal.copy()
        else:
            styled.normalize()
        transported = source_normal.rotation_difference(target_normal) @ styled
        tangent = target_loop.tangent.normalized()
        bitangent = target_normal.cross(tangent) * float(target_loop.bitangent_sign)
        local = Vector((transported.dot(tangent), transported.dot(bitangent), transported.dot(target_normal)))
        if local.length < 1e-5:
            local = Vector((0.0, 0.0, 1.0))
        else:
            local.normalize()
        # Dissimilar ears/eyelids can map to a different anatomical region;
        # fade toward the destination's geometric normal at those locations.
        fade = max(0.0, min(1.0, (0.16 - distance) / 0.08))
        local = (local * fade + Vector((0.0, 0.0, 1.0)) * (1.0 - fade)).normalized()
        if local.z < 0.05:
            xy = Vector((local.x, local.y))
            if xy.length > 1e-6:
                xy.normalize()
            local = Vector((xy.x * math.sqrt(1.0 - 0.05 ** 2), xy.y * math.sqrt(1.0 - 0.05 ** 2), 0.05))
        attribute.data[index].color = (local.x * 0.5 + 0.5, local.y * 0.5 + 0.5, local.z * 0.5 + 0.5, 1.0)
    return attribute


def bake_base_tangent_image(context, target, resolution, image_name):
    if target.data.uv_layers.active is None:
        raise ValueError("The target mesh needs an active UV map")
    _template, reference, reference_image = load_template()
    attribute = _create_tangent_attribute(target, reference, reference_image)
    scene = context.scene
    view_layer = context.view_layer
    old_engine = scene.render.engine
    old_samples = scene.cycles.samples
    old_active = view_layer.objects.active
    old_selected = tuple(context.selected_objects)
    old_materials = tuple(target.data.materials)
    old_indices = tuple(poly.material_index for poly in target.data.polygons)
    old_clear = scene.render.bake.use_clear
    old_margin = scene.render.bake.margin
    old_mode = old_active.mode if old_active is not None else "OBJECT"
    old_use_selected = scene.render.bake.use_selected_to_active
    space = getattr(context, "space_data", None)
    isolated = space is not None and space.type == "VIEW_3D" and space.local_view is not None
    old_local_member = target.local_view_get(space) if isolated else False
    old_hidden = target.hide_get(view_layer=view_layer)
    old_hide_viewport = target.hide_viewport
    old_hide_render = target.hide_render
    old_hide_select = target.hide_select
    old_target_selected = target.select_get(view_layer=view_layer)
    bake_material = bpy.data.materials.new("NoseNormal_GFN_TangentBake_Temporary")
    bake_material.use_nodes = True
    nodes = bake_material.node_tree.nodes
    nodes.clear()
    links = bake_material.node_tree.links
    source = nodes.new("ShaderNodeAttribute")
    source.attribute_name = attribute.name
    emission = nodes.new("ShaderNodeEmission")
    links.new(source.outputs["Color"], emission.inputs["Color"])
    output = nodes.new("ShaderNodeOutputMaterial")
    links.new(emission.outputs["Emission"], output.inputs["Surface"])
    image = bpy.data.images.new(image_name, width=resolution, height=resolution, alpha=True, float_buffer=True)
    image.colorspace_settings.name = "Non-Color"
    image.alpha_mode = "CHANNEL_PACKED"
    neutral = np.empty((resolution * resolution, 4), dtype=np.float32)
    neutral[:] = (0.5, 0.5, 1.0, 1.0)
    image.pixels.foreach_set(neutral.ravel())
    texture = nodes.new("ShaderNodeTexImage")
    texture.image = image
    nodes.active = texture
    try:
        if old_mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        for obj in old_selected:
            obj.select_set(False)
        target.hide_viewport = False
        target.hide_render = False
        target.hide_select = False
        target.hide_set(False, view_layer=view_layer)
        if isolated:
            target.local_view_set(space, True)
        target.select_set(True)
        view_layer.objects.active = target
        target.data.materials.clear()
        target.data.materials.append(bake_material)
        for poly in target.data.polygons:
            poly.material_index = 0
        scene.render.engine = "CYCLES"
        scene.cycles.samples = 1
        scene.render.bake.use_clear = False
        scene.render.bake.margin = 4
        scene.render.bake.use_selected_to_active = False
        view_layer.update()
        with context.temp_override(object=target, active_object=target,
                selected_objects=[target], selected_editable_objects=[target]):
            result = bpy.ops.object.bake(type="EMIT")
        if "FINISHED" not in result:
            raise RuntimeError("GFN tangent normal bake did not finish")
        image["nose_normal_gfn_adapted_base"] = True
        image["nose_normal_gfn_target"] = target.name
        image.use_fake_user = True
        image.pack()
        return image
    except Exception:
        if bpy.data.images.get(image.name) is image:
            bpy.data.images.remove(image)
        raise
    finally:
        target.data.materials.clear()
        for material in old_materials:
            target.data.materials.append(material)
        for poly, index in zip(target.data.polygons, old_indices):
            poly.material_index = index
        scene.render.engine = old_engine
        scene.cycles.samples = old_samples
        scene.render.bake.use_clear = old_clear
        scene.render.bake.margin = old_margin
        scene.render.bake.use_selected_to_active = old_use_selected
        for obj in tuple(context.selected_objects):
            obj.select_set(False)
        for obj in old_selected:
            obj.select_set(True)
        target.select_set(old_target_selected, view_layer=view_layer)
        if isolated:
            target.local_view_set(space, old_local_member)
        target.hide_set(old_hidden, view_layer=view_layer)
        target.hide_viewport = old_hide_viewport
        target.hide_render = old_hide_render
        target.hide_select = old_hide_select
        view_layer.objects.active = old_active
        if old_mode != "OBJECT" and old_active is not None:
            try:
                bpy.ops.object.mode_set(mode=old_mode)
            except RuntimeError:
                pass
        bpy.data.materials.remove(bake_material)
