"""Single-view display and non-destructive grooming integration.

Opacity is only used by the display material. Canonical paint images never
contain the vertex grooming layer; final preview/export normals do.
"""
import math
import time
import traceback
import bpy
import numpy as np
from . import nose_toon_normal_baker_live_eye as live_eye
from bpy.props import FloatProperty, EnumProperty

HOST = None
INTERACTIVE_SHADOW_INTERVAL = 0.125
INTERACTIVE_COMPOSE_INTERVAL = 1.0 / 30.0
EFFECTIVE_IMAGE = "Nose_Normal_Groom_Effective_Preview"
TAG = "nose_normal_single_view"
LIVE_IMAGE = "Nose_Normal_GPU_Composed_Live"


def _merge_bounds(first, second):
    """Union two half-open image rectangles; None means no pending region."""
    if first is None:
        return tuple(second) if second is not None else None
    if second is None:
        return tuple(first)
    return (min(first[0], second[0]), min(first[1], second[1]),
            max(first[2], second[2]), max(first[3], second[3]))


def _queue_display_bounds(op, dirty):
    """Keep durable save bounds separate from the transient display union.

    ``_single_view_pending_bounds`` survives until canonical synchronization;
    ``_single_view_compose_bounds`` is consumed by the next GPU composite.
    """
    if dirty is None:
        return
    op._single_view_pending_bounds = _merge_bounds(
        getattr(op, "_single_view_pending_bounds", None), dirty)
    op._single_view_compose_bounds = _merge_bounds(
        getattr(op, "_single_view_compose_bounds", None), dirty)



def preview_ready(scene, obj):
    cache = HOST._sdf_preview_cache.get(scene.name)
    image = bpy.data.images.get("Nose_Normal_UE_Toon_SDF_Preview")
    return bool(
        obj is not None
        and scene.get("nose_normal_sdf_preview_active", False)
        and not scene.get(HOST._MULTITARGET_GENERIC_PREVIEW_KEY, False)
        and cache and cache.get("object_name") == obj.name
        and cache.get("target_kind", "FACE") == obj.get("nose_normal_target_kind", "FACE")
        and cache.get("last_result") is not None
        and int(cache.get("width", 0)) == int(scene.nose_toon_normal_settings.shadow_preview_resolution)
        and image is not None and image.has_data
    )


def ensure_preview_cache(context):
    h = HOST
    scene = context.scene
    settings = scene.nose_toon_normal_settings
    obj = settings.target_mesh
    if obj is None:
        raise ValueError("请选择需要编辑的网格模型。")
    h.validate_sdf_preview_light(settings)
    h._legacy_toon.ensure_guides(context, settings, obj)
    cache = h._sdf_preview_cache.get(scene.name)
    if (not cache or cache.get("object_name") != obj.name
            or cache.get("target_kind", "FACE") != obj.get("nose_normal_target_kind", "FACE")
            or int(cache.get("width", 0)) != int(settings.shadow_preview_resolution)):
        # The editable source is outside the display-only local view. Cycles
        # needs it in the calling viewport's selection while rebuilding source.
        space = getattr(context, "space_data", None)
        isolated = space is not None and space.type == "VIEW_3D" and space.local_view is not None
        membership = obj.local_view_get(space) if isolated else False
        try:
            if isolated:
                obj.local_view_set(space, True)
            with context.temp_override(object=obj, active_object=obj,
                    selected_objects=[obj], selected_editable_objects=[obj]):
                h.ensure_sdf_source_cache(context, settings, obj, int(settings.shadow_preview_resolution))
        finally:
            if isolated:
                obj.local_view_set(space, membership)
    scene[h._MULTITARGET_GENERIC_PREVIEW_KEY] = False
    scene["nose_normal_sdf_preview_active"] = True
    settings.shadow_preview_auto_refresh = True



def change_preview_resolution(context, op):
    """Rebuild only display resources; retain the canvas, operator and undo."""
    h = HOST
    scene = context.scene
    settings = scene.nose_toon_normal_settings
    old_cache = h._sdf_preview_cache.get(scene.name)
    if old_cache is None:
        raise RuntimeError("缺少当前预览缓存，未更改绘制会话。")
    previous = int(old_cache['width'])
    requested = int(settings.shadow_preview_resolution)
    op._preview_resolution_rebuilding = True

    def release_display():
        # Image.scale/remove invalidates image-backed GPUTextures. All their
        # owners must be closed BEFORE any source/image at a new size is made.
        for shadow in set(getattr(op, '_live_shadow_sessions', {}).values()):
            live_eye.close(shadow)
        h._live_shadow.close(op, preserve=False)
        h._live_compose.close(getattr(op, '_live_compose_session', None))
        op._live_compose_session = None
        op._live_compose_static = None
        op._live_compose_failed = False
        if hasattr(op._gpu_session, '_shadow_sculpt_state'):
            op._gpu_session._shadow_sculpt_state = None

    def warm_display():
        if not _live_update(context, op):
            raise RuntimeError(scene.get('nose_normal_live_compose_status', 'GPU 法线合成失败'))
        if not h._live_shadow.prewarm(h, context, op):
            raise RuntimeError('GPU 阴影资源准备失败')
        h._live_shadow.update(h, context, op, interactive=False)
        _update_display(settings, context)
        op._single_view_compose_bounds = None
        op._gpu_sdf_preview_pending = False
        op._preview_resolution_blocked = ''
          
    try:
        _sync_pending_normals(op)
        release_display()
        # Use the existing isolated-view aware source setup. In particular do
        # not call the legacy timer's material assignment on the paint target.
        ensure_preview_cache(context)
        cache = h._sdf_preview_cache.get(scene.name)
        # Fast-derived levels already carry their prepared field and result;
        # avoid a synchronous legacy CPU refresh before publishing the GPU
        # session. Exact source rebuilds still use the normal refresh path.
        if not (cache is not None and cache.get('_fast_resampled', False)):
            if not h.refresh_sdf_preview_for_scene(scene, rebuild_patch=True, interactive=False):
                raise RuntimeError('新分辨率阴影初始化失败')
        warm_display()
        scene['nose_normal_preview_resolution_applied'] = requested
        scene['nose_normal_sdf_profile_error'] = ''
        scene['nose_normal_sdf_preview_warning'] = ''
    except Exception as exc:
        # A rejected size must not cancel painting or leave stale references.
        release_display()
        h._sdf_preview_cache[scene.name] = old_cache
        settings.shadow_preview_resolution = str(previous)
        scene['nose_normal_sdf_preview_resolution_dirty'] = False
        try:
            warm_display()
        except Exception as rollback:
            # Keep the canvas and undo journal alive if even the previous
            # display size cannot be allocated. A later dropdown change retries.
            op._preview_resolution_blocked = str(rollback)
            op._gpu_sdf_preview_pending = False
            scene['nose_normal_sdf_profile_error'] = str(rollback)
            scene['nose_normal_live_shadow_status'] = '预览恢复失败；绘制数据已保留，请重新选择阴影分辨率重试'
        scene['nose_normal_sdf_preview_warning_traceback'] = traceback.format_exc()
        raise RuntimeError(f'预览分辨率切换失败，保留 {previous}px 与绘制数据：{exc}') from exc
    finally:
        op._preview_resolution_rebuilding = False
        scene['nose_normal_sdf_preview_active'] = True
        scene['nose_normal_sdf_preview_resolution_switching'] = False
        h.tag_normal_detail_workspace_redraw(context.window)


def _paint_operator(scene):
    for record in HOST._normal_detail_paint_sessions.values():
        op = record.get("operator")
        if op is not None and getattr(op, "_scene", None) is scene and getattr(op, "_gpu_session", None) is not None:
            return op
    return None


def _bind_effective(image):
    for mat in bpy.data.materials:
        if mat.node_tree and mat.get(TAG):
            node = mat.node_tree.nodes.get("NoseNormal_SingleView_EffectiveNormal")
            if node is not None and "Head" in mat.name:
                if node.image is not image:
                    node.image = image
                from . import nose_toon_normal_baker_fragment as fragment
                fragment.decorate_native_color(HOST,mat,bpy.context.scene.nose_toon_normal_settings.target_mesh)


def exact_surface_reference(context,op,cache,size):
    from . import nose_toon_normal_baker_surface_reference as surface_reference
    existing=getattr(op,'_exact_surface_reference',None)
    target=getattr(op,'_session_target',None) or context.scene.nose_toon_normal_settings.target_mesh
    metadata=surface_reference.prepare(context,target,cache)
    if (existing is not None and not existing.closed and existing.metadata is metadata
            and (existing.width,existing.height)==(size,size)):
        return existing
    result=surface_reference.build(HOST,context,target,op._gpu_session.gpu_module,cache,size,size)
    # Existing compose/presentation sessions retain their own reference until
    # they finish switching. Replacing the owner never invalidates rollback.
    op._exact_surface_reference=result
    return result


def _live_update(context, op, bounds=None):
    from . import nose_toon_normal_baker_auxiliary_normal as auxiliary
    h = HOST
    if op is None or op._gpu_session is None or getattr(op, "_live_compose_failed", False):
        return False
    scene = context.scene
    settings = scene.nose_toon_normal_settings
    obj = settings.target_mesh
    cache = h._sdf_preview_cache.get(scene.name)
    if not cache or obj is None:
        return False
    try:
        if obj.get("nose_normal_shadow_atlas_active",False):
            from . import nose_toon_normal_baker_shadow_atlas_apply as atlas
            cache=atlas.reference_cache(h,context,obj,cache,op)
        w, ht = int(cache["width"]), int(cache["height"])
        curve = cache["curve_convex_data"]["tangent_normals"]
        source = h._legacy_source_tangent.get((obj.as_pointer(), w, ht))
        if source is None:
            return False
        if obj.get("nose_normal_shadow_atlas_active",False):
            curve=cache["anatomy_cache"]["corrected_tangent_normals"]
        raw = cache["anatomy_cache"]["source_tangent_normals"]
        # References change only with the source/profile, not ordinary paint.
        static = (id(cache["curve_convex_data"]), id(source), obj.as_pointer(), w, ht, bool(obj.get("nose_normal_shadow_atlas_active",False)))
        groom = (h._groom.signature(obj), float(settings.groom_influence))
        compose = getattr(op, "_live_compose_session", None)
        depth = h._normal_detail_depth_factor(settings, op._normal_image)
        absolute = str(op._normal_image.get(h.NORMAL_DETAIL_SURFACE_TRANSFORM_KEY, "")) == "GFN_SOURCE_TANGENT"
        auxiliary_key=auxiliary.signature(settings)
        if getattr(op,"_live_compose_auxiliary",None)!=auxiliary_key:
            bounds=None
        revision = (int(scene.get("nose_normal_detail_revision", 0)), static, groom, depth, absolute,
                    int(scene.get("nose_normal_detail_clear_revision", 0)), auxiliary_key)
        size = int(settings.shadow_preview_resolution)
        geometry_source=h._universal.is_universal(obj)
        display_surface=exact_surface_reference(context,op,cache,size)
        # Both authored GFN and geometry references are triangle-local tangent
        # fields. Decode each reference tap with its owning frame before
        # interpolation; GFN still keeps its authored source/curve values.
        surface=display_surface
        if (compose is None or getattr(op, "_live_compose_static", None) != static
                or getattr(op, "_live_compose_raw_reference", None) is not raw):
            h._live_compose.close(compose)
            image = h._live_compose.output_image(LIVE_IMAGE, size)
            field = h._live_compose.groom_field(h, obj, cache["surface_data"], w, ht, settings)
            compose = h._live_compose.build(op._gpu_session, image, curve_tangent=curve,
                source_tangent=source, width=w, height=ht, groom_local=field,
                absolute_canvas=str(op._normal_image.get(h.NORMAL_DETAIL_SURFACE_TRANSFORM_KEY, "")) == "GFN_SOURCE_TANGENT",
                depth_factor=depth, influence=settings.groom_influence,
                surface=surface,geometry_source=geometry_source,raw_tangent=raw,display_surface=display_surface,
                aux_binding=(h,context,obj,cache))
            op._live_compose_session = compose
            op._live_compose_static = static
            op._live_compose_raw_reference = raw
            op._live_compose_groom = groom
            h._live_compose.publish_output(image, LIVE_IMAGE)
        else:
            compose.aux_binding=(h,context,obj,cache)
            compose.surface=surface
            compose.display_surface=display_surface
            # Tell the compositor whether this refresh belongs to a held
            # stroke.  Its level-zero output remains immediate, while costly
            # full mip-chain generation is throttled during interaction and
            # flushed on the first non-interactive tick.
            was_interactive = bool(getattr(compose, "interactive", False))
            compose.interactive = _dragging(scene)
            interaction_ended = was_interactive and not compose.interactive
            if compose.absolute_canvas != absolute:
                compose.absolute_canvas = absolute
                bounds = None
            if op._live_compose_groom != groom:
                field = h._live_compose.groom_field(h, obj, cache["surface_data"], w, ht, settings)
                compose.set_groom(field, influence=settings.groom_influence)
                op._live_compose_groom = groom
                bounds = None
            if compose.depth_factor != depth:
                compose.depth_factor = depth
                bounds = None
            if tuple(compose.image.size) != (size, size):
                image = h._live_compose.output_image(LIVE_IMAGE, size)
                compose.retarget_output(image)
                h._live_compose.publish_output(image, LIVE_IMAGE)
            elif (bounds is not None
                  or getattr(op, "_live_compose_revision", None) != revision
                  or interaction_ended):
                compose.update(bounds)
        op._live_compose_revision = revision
        op._live_compose_auxiliary = auxiliary_key
        _bind_effective(compose.display_image)
        scene["nose_normal_live_compose_status"] = "GPU Compute：笔刷 + 法线合成"
        return True
    except Exception as exc:
        # Output allocation/render failure must not discard the previously
        # valid compositor during a dropdown transaction. retarget_output
        # already restored its old image, target and mip chain.
        if getattr(op, '_preview_resolution_rebuilding', False):
            candidate = locals().get('image')
            current = getattr(op, '_live_compose_session', None)
            if (candidate is not None and candidate.name != LIVE_IMAGE
                    and candidate is not getattr(current, 'image', None)
                    and candidate.users == 0):
                bpy.data.images.remove(candidate)
            scene["nose_normal_live_compose_status"] = "实时合成保留原预览：" + str(exc)
            return False
        h._live_compose.close(getattr(op, "_live_compose_session", None))
        op._live_compose_session = None
        op._live_compose_failed = True
        scene["nose_normal_live_compose_status"] = "实时合成回退 CPU：" + str(exc)
        fallback = bpy.data.images.get(EFFECTIVE_IMAGE)
        if fallback is not None:
            _bind_effective(fallback)
        return False


def _shadow_update(context, op, *, force=False):
    h = HOST
    scene = context.scene
    dragging = _dragging(scene)
    interactive = dragging and not force
    now = time.monotonic()
    shadow_deferred = False
    if interactive:
        if scene.nose_toon_normal_settings.single_view_shadow_update == "IDLE":
            shadow_deferred = True
        elif now - float(getattr(op, "_v28_last_interactive_shadow", 0.0)) < INTERACTIVE_SHADOW_INTERVAL:
            shadow_deferred = True
    # Coalesce normal compositing with the modal timer. A mouse move can arrive
    # at 120 Hz; dispatching the live-composite path for every event makes the
    # pointer hitch even though the shadow preview is already throttled.
    pending_compose = getattr(op, "_single_view_compose_bounds", None)
    if pending_compose is not None or force:
        now_compose = time.monotonic()
        last_compose = float(getattr(op, "_single_view_last_compose_time", 0.0))
        if force or now_compose - last_compose >= INTERACTIVE_COMPOSE_INTERVAL:
            if _live_update(context, op, pending_compose):
                op._single_view_compose_bounds = None
                op._single_view_last_compose_time = now_compose
    if shadow_deferred:
        scene["nose_normal_live_shadow_status"] = ("黑白阴影：松开后更新" if scene.nose_toon_normal_settings.single_view_shadow_update == "IDLE" else "黑白阴影：GPU · 连续绘制 8 Hz")
        return False
    result = h._live_shadow.update(h, context, op, interactive=interactive)
    shadow = getattr(op, "_live_shadow_session", None)
    if result and shadow is not None:
        op._v28_last_interactive_shadow = time.monotonic()
        scene["nose_normal_live_shadow_status"] = (
            f"黑白阴影：GPU · 绘制 {shadow.width}px / 8 Hz" if interactive
            else f"黑白阴影：GPU · 完整 {shadow.width}px")
        try:
            live_eye.update(h, context, shadow, shadow.cache)
        except (RuntimeError, ValueError) as exc:
            scene["nose_normal_eye_sync_status"] = "Eyes 同步：" + str(exc)
    return result


def _sync_pending_normals(op):
    bounds = getattr(op, "_single_view_pending_bounds", None)
    if bounds is not None and op._gpu_session is not None:
        x0, y0, x1, y1 = bounds
        rgba = op._gpu_session.readback_roi(bounds, source="canonical")
        HOST.patch_normal_detail_normal_cache_roi(
            op._normal_image, x0, y0, x1-x0, y1-y0, rgba, sync_image=True
        )
        op._single_view_pending_bounds = None
        if getattr(op, "_display_sculpt_mode", False):
            op._scene["nose_normal_shadow_normal_sync_status"] = (
                f"阴影塑形已同步法线（GPU canonical → 法线图，{(x1-x0)*(y1-y0)} 像素）"
            )
        # GPU display flushing has its own dirty bounds; preserve them.
        return True
    return False


def _dragging(scene):
    op = _paint_operator(scene)
    groom = HOST._groom._ACTIVE
    return bool((op is not None and getattr(op, "_stroke_active", False))
                or (groom is not None and getattr(groom, "_stroke", False)))


def groom_active(settings):
    obj = getattr(settings, "target_mesh", None)
    return obj is not None and HOST._groom.has_groom(obj, settings)


def display_opacities(settings, scene=None):
    scene = scene or bpy.context.scene
    sculpt = str(settings.normal_detail_brush_mode).startswith("SHADOW_") and not scene.get("nose_normal_groom_active", False)
    if sculpt:
        return settings.shadow_sculpt_shadow_opacity, settings.shadow_sculpt_normal_opacity
    return settings.shadow_layer_opacity, settings.normal_layer_opacity


def _update_display(settings, context):
    for material in bpy.data.materials:
        if material.node_tree and material.get(TAG):
            nodes = material.node_tree.nodes
            if nodes.get("NoseNormal_ShadowOpacity"):
                nodes["NoseNormal_ShadowOpacity"].inputs[0].default_value = display_opacities(settings, context.scene)[0]
                nodes["NoseNormal_NormalOpacity"].inputs[0].default_value = display_opacities(settings, context.scene)[1]
    from . import nose_toon_normal_baker_fragment as fragment
    target=getattr(settings,"target_mesh",None)
    if target is not None:
        fragment.update(HOST,context)
    HOST.tag_normal_detail_workspace_redraw()


def _bind_eye_shadow_display(material):
    """Refresh the final eye decoder when an existing workspace gains SDF."""
    nodes,links=material.node_tree.nodes,material.node_tree.links
    texture=nodes.get('NoseNormal_SingleView_Shadow')
    shadow=nodes.get('NoseNormal_ShadowOpacity')
    if texture is None or shadow is None:return
    settings=bpy.context.scene.nose_toon_normal_settings
    controls=getattr(bpy.context.scene,'nose_shadow_atlas',None)
    hard=bool(getattr(settings,'target_mesh',None)
        and settings.target_mesh.get('nose_normal_shadow_atlas_active',False)
        and getattr(controls,'shadow_atlas_hard_preview',True)
        and getattr(controls,'shadow_atlas_preview_mode','SDF_SHAPE')=='SDF_SHAPE')
    decoded=texture.outputs['Color']
    if hard:
        threshold=nodes.get('NoseNormal_EyeHardShade')
        if threshold is None:
            threshold=nodes.new('ShaderNodeMath');threshold.name='NoseNormal_EyeHardShade'
            threshold.operation='GREATER_THAN';threshold.inputs[1].default_value=.5
        if not threshold.inputs[0].is_linked or threshold.inputs[0].links[0].from_socket!=decoded:
            links.new(decoded,threshold.inputs[0])
        decoded=threshold.outputs[0]
    if not shadow.inputs[2].is_linked or shadow.inputs[2].links[0].from_socket!=decoded:
        links.new(decoded,shadow.inputs[2])


def _combined_material(material, role, uv_name):
    h = HOST
    settings = bpy.context.scene.nose_toon_normal_settings
    nodes, links = material.node_tree.nodes, material.node_tree.links
    emission = nodes.get("NoseNormal_ComposedPreview_Emission")
    if emission is None:
        return material
    shadow = nodes.get("NoseNormal_ShadowOpacity")
    if shadow is None:
        # Capture the actual normal source before inserting the two display
        # layers. Keep RNM/direct live GPU bindings intact underneath.
        normal_socket = emission.inputs["Color"].links[0].from_socket
        material["single_view_normal_node"] = normal_socket.node.name
        material["single_view_normal_socket"] = normal_socket.name
        texture = nodes.new("ShaderNodeTexImage")
        texture.name = "NoseNormal_SingleView_Shadow"
        texture.interpolation = "Linear"
        h.bind_texture_to_uv_map(material, texture, uv_name, "NoseNormal_SingleView_UV")
        shadow = nodes.new("ShaderNodeMixRGB")
        shadow.name = "NoseNormal_ShadowOpacity"
        shadow.blend_type = "MIX"
        shadow.inputs[1].default_value = (0.18, 0.18, 0.18, 1.0)
        normal = nodes.new("ShaderNodeMixRGB")
        normal.name = "NoseNormal_NormalOpacity"
        normal.blend_type = "MIX"
        effective = nodes.new("ShaderNodeTexImage")
        effective.name = "NoseNormal_SingleView_EffectiveNormal"
        effective.interpolation = "Linear"
        h.bind_texture_to_uv_map(material, effective, uv_name, "NoseNormal_SingleView_UV")
        links.new(texture.outputs["Color"], shadow.inputs[2])
        links.new(shadow.outputs[0], normal.inputs[1])
        links.new(normal_socket, normal.inputs[2])
        links.new(normal.outputs[0], emission.inputs["Color"])
    texture = nodes["NoseNormal_SingleView_Shadow"]
    texture.image = bpy.data.images.get(
        h.EYE_SYNC_PREVIEW_IMAGE_NAME if str(role).upper() == "EYES"
        else "Nose_Normal_UE_Toon_SDF_Preview"
    )
    normal = nodes["NoseNormal_NormalOpacity"]
    effective = nodes["NoseNormal_SingleView_EffectiveNormal"]
    op = _paint_operator(bpy.context.scene)
    compose = getattr(op, "_live_compose_session", None) if op else None
    effective.image = compose.display_image if compose is not None else bpy.data.images.get(EFFECTIVE_IMAGE)
    if str(role).upper() == "HEAD" and effective.image is not None:
        source = effective.outputs["Color"]
    else:
        source = nodes[material["single_view_normal_node"]].outputs[material["single_view_normal_socket"]]
    links.new(source, normal.inputs[2])
    shadow.inputs[0].default_value = display_opacities(settings)[0]
    normal.inputs[0].default_value = display_opacities(settings)[1]
    if str(role).upper() == "EYES":
        # Eye transfer now follows the Head signed field, including backlight.
        # A second RGB fade would dim surviving white eye regions again.
        _bind_eye_shadow_display(material)
    material[TAG] = True
    target=getattr(settings, 'target_mesh', None)
    if str(role).upper() == 'HEAD' and target is not None:
        from . import nose_toon_normal_baker_fragment as fragment
        fragment.decorate_native_color(h, material, target)
    return material


def draw_controls(layout, settings):
    box = layout.box()
    box.label(text="单视图叠加")
    view = box.row(align=True)
    view.operator("nose_normal.frame_detail_target", text="重新聚焦脸部", icon="VIEWZOOM")
    view.operator("nose_normal.zoom_detail_view", text="", icon="ADD").factor = 0.8
    view.operator("nose_normal.zoom_detail_view", text="", icon="REMOVE").factor = 1.25
    sculpt = (str(settings.normal_detail_brush_mode).startswith("SHADOW_")
              and not bpy.context.scene.get("nose_normal_groom_active", False))
    box.prop(settings, "shadow_sculpt_shadow_opacity" if sculpt else "shadow_layer_opacity", slider=True)
    box.prop(settings, "shadow_sculpt_normal_opacity" if sculpt else "normal_layer_opacity", slider=True)
    light = box.box()
    light.label(text="黑白阴影灯光")
    light.prop(settings, "sdf_preview_light_mode", expand=True)
    if settings.sdf_preview_light_mode == "OBJECT":
        light.prop(settings, "shadow_preview_light_object", text="灯光")
    else:
        row = light.row(align=True)
        for axis in "xyz":
            row.prop(settings, "shadow_preview_light_rotation_" + axis, text=axis.upper())
    light.prop(settings, "shadow_preview_invert_light", text="反转光照方向")
    light.operator("nose_normal.sync_detail_preview_view", text="刷新阴影与法线", icon="FILE_REFRESH")
    scene = bpy.context.scene
    if scene.get("nose_normal_detail_paint_active", False):
        if not preview_ready(scene, settings.target_mesh):
            light.label(text="阴影尚未就绪，请刷新", icon="ERROR")
        elif scene.get("nose_normal_sdf_profile_error", ""):
            light.label(text=str(scene["nose_normal_sdf_profile_error"]), icon="ERROR")
    box.prop(settings, "single_view_shadow_update", text="阴影更新")
    status = str(scene.get("nose_normal_live_compose_status", ""))
    if status:
        box.label(text=status, icon="INFO")
    box.label(text=str(scene.get("nose_normal_live_shadow_status", "黑白阴影：等待 GPU 初始化")))
    cost = float(scene.get("nose_normal_shadow_refresh_ms", 0.))
    if cost > 0.:
        box.label(text=f"阴影调度耗时：{cost:.1f} ms")
    HOST._groom.draw_controls(box, settings)


def _write_effective(normals, width, height):
    image = bpy.data.images.get(EFFECTIVE_IMAGE)
    if image is not None and tuple(image.size) != (int(width), int(height)):
        image.scale(int(width), int(height))
    if image is None:
        image = bpy.data.images.new(EFFECTIVE_IMAGE, width=int(width), height=int(height), alpha=True, float_buffer=True)
        image.colorspace_settings.name = "Non-Color"
    rgba = np.ones((int(width) * int(height), 4), dtype=np.float32)
    rgba[:, :3] = np.clip(np.asarray(normals).reshape(-1, 3) * .5 + .5, 0., 1.)
    image.pixels.foreach_set(rgba.ravel())
    image.update()
    return image


def _groom_changed(context, obj):
    h = HOST
    scene = context.scene
    settings = scene.nose_toon_normal_settings
    if obj is not settings.target_mesh:
        return
    scene["nose_normal_detail_revision"] = int(scene.get("nose_normal_detail_revision", 0)) + 1
    live = False
    held = _dragging(scene)
    for op in h._prune_stale_normal_detail_paint_sessions():
        if op._scene is not scene:
            continue
        if op._gpu_session is not None:
            live = True
            # Groom affects the complete composed field, but only the latest
            # revision needs presenting on the next modal tick. Never rebuild
            # the same field both synchronously here and in a settle timer.
            op._single_view_compose_bounds = (0, 0, op._gpu_session.width, op._gpu_session.height)
            op._gpu_sdf_preview_pending = True
            if not held:
                op._service_gpu_sdf_preview(context, force=True)
        if getattr(op, "_gpu_sdf_session", None) is not None:
            op._release_gpu_sdf_session()
    if not live:
        h.schedule_sdf_preview_refresh(scene, rebuild_patch=False, interactive=held)
    h.tag_normal_detail_workspace_redraw()


def install(h):
    global HOST
    HOST = h
    h._groom = getattr(h, "_groom", __import__(__package__ + ".nose_toon_normal_baker_groom", fromlist=["*"]))
    h._groom_changed = _groom_changed
    h.NoseToonNormalSettings.__annotations__.update({
        "single_view_shadow_update": EnumProperty(name="阴影更新", items=(
            ("LIVE", "实时", "笔刷、法线合成与二次元阴影通过 GPU Compute 实时更新"),
            ("IDLE", "停笔", "拖动时显示 GPU 法线，停笔后更新 GPU 二次元阴影")), default="LIVE"),
        "shadow_sculpt_shadow_opacity": FloatProperty(name="黑白阴影不透明度", description="阴影塑形模式独立预览设置，不影响法线导出", default=1., min=0., max=1., subtype="FACTOR", update=_update_display),
        "shadow_sculpt_normal_opacity": FloatProperty(name="法线颜色不透明度", description="阴影塑形模式中法线颜色的可见度；仅影响预览叠加，不改变法线数据", default=.28, min=0., max=1., subtype="FACTOR", update=_update_display),
        "shadow_layer_opacity": FloatProperty(name="黑白阴影不透明度", description="仅调整视图中黑白层的可见程度，不影响阴影计算或导出", default=.85, min=0., max=1., subtype="FACTOR", update=_update_display),
        "normal_direction_display": EnumProperty(name="法线颜色", items=(
            ("WORLD","最终方向","显示参与光照的最终世界法线；RGB 对应 XYZ，颜色随表面朝向变化"),
            ("OBJECT","模型方向","显示最终模型局部法线；物体旋转不改变该显示的颜色"),
            ("TANGENT","切线贴图","检查相对表面的法线贴图；无额外偏转时接近统一紫色")), default="WORLD", update=_update_display),
        "normal_layer_opacity": FloatProperty(name="法线颜色不透明度", description="仅调整视图中的法线颜色，暗部也能观察法线方向", default=.30, min=0., max=1., subtype="FACTOR", update=_update_display),
    })
    old_material = h._normal_detail_preview_material
    def material(image, role, uv_map_name=""):
        return _combined_material(old_material(image, role, uv_map_name), role, uv_map_name)
    h._normal_detail_preview_material = material

    old_clear_runtime=h._multitarget_clear_runtime
    def clear_runtime(scene):
        h._groom._FIELD_CACHE.clear()
        h._legacy_source_tangent.clear()
        return old_clear_runtime(scene)
    h._multitarget_clear_runtime=clear_runtime

    old_signature = h.normal_detail_signature
    def signature(scene):
        settings = scene.nose_toon_normal_settings
        obj = settings.target_mesh
        return old_signature(scene) + (h._groom.signature(obj), float(settings.groom_influence))
    h.normal_detail_signature = signature

    old_tangent = h.apply_normal_detail_to_tangent_normals
    def tangent(settings, obj, base_tangent, surface_data, width, height):
        normals, heights = old_tangent(settings, obj, base_tangent, surface_data, width, height)
        normals = h._groom.apply_to_tangent_normals(obj, surface_data, normals, settings, width, height)
        return normals, heights
    h.apply_normal_detail_to_tangent_normals = tangent

    old_convex = h.apply_normal_detail_to_convex_data
    def convex(settings, obj, convex_data, surface_data, width, height, anatomy_cache=None, encode_pixels=True):
        output = old_convex(settings, obj, convex_data, surface_data, width, height, anatomy_cache, encode_pixels)
        if not h._groom.has_groom(obj, settings):
            return output
        output = dict(output)
        original = output["tangent_normals"]
        base = output.get("detail_source_tangent_normals", output.get("source_tangent_normals", original))
        n = h._groom.apply_to_tangent_normals(obj, surface_data, original, settings, width, height)
        b = h._groom.apply_to_tangent_normals(obj, surface_data, base, settings, width, height)
        on = h.tangent_vectors_to_object(n, surface_data[1])
        ob = h.tangent_vectors_to_object(b, surface_data[1])
        output.update(tangent_normals=n, object_normals=on,
                      detail_source_tangent_normals=b, detail_source_object_normals=ob,
                      pixels=h.encode_normal_vectors(on) if encode_pixels else None,
                      normal_delta_values=np.linalg.norm(np.asarray(on)-np.asarray(ob),axis=1).tolist())
        return output
    h.apply_normal_detail_to_convex_data = convex

    old_images = h.update_normal_detail_workbench_images
    def images(result, settings, width, height, *, interactive=False, base_tangent_normals=None):
        op = _paint_operator(bpy.context.scene)
        if op is not None and _live_update(bpy.context, op):
            # Keep the canonical live texture visible; do not rebuild legacy
            # two-view material/image buffers on each shadow update.
            preview = h.normal_detail_preview_object_for_source(bpy.context.scene, settings.target_mesh)
            if preview is None:
                h.ensure_normal_detail_preview_object(bpy.context.scene, settings.target_mesh,
                    op._live_compose_session.image, role="HEAD")
            h.tag_normal_detail_workspace_redraw()
            return None
        normals = result.composed_normal_values
        if normals is not None and len(normals) == int(width)*int(height):
            _write_effective(normals, width, height)
        return old_images(result, settings, width, height, interactive=interactive, base_tangent_normals=base_tangent_normals)
    h.update_normal_detail_workbench_images = images

    old_refresh = h.refresh_sdf_preview_for_scene
    def refresh(scene, rebuild_patch=False, interactive=False):
        # Live painting never enters the CPU SDF path, including settle timers.
        # Explicit profile rebuilds/export may rebuild static geometry outside a stroke.
        op = _paint_operator(scene)
        if (op is not None and (scene.get('nose_normal_sdf_preview_resolution_switching', False)
                or getattr(op, '_preview_resolution_blocked', ''))
                and not getattr(op, '_preview_resolution_rebuilding', False)):
            return True
        # The Refresh Preview button is an explicit synchronization boundary.
        # Keep this out of ordinary timer refreshes so brush motion never
        # incurs a CPU readback, but never let a shadow sculpt remain preview-
        # only when the user asks for a refresh.
        if (op is not None and rebuild_patch
                and getattr(op, "_runtime_backend", "") == "GPU_COMPUTE"):
            try:
                op._flush_gpu_preview(bpy.context, force=True)
            except Exception as exc:
                scene["nose_normal_shadow_normal_sync_status"] = (
                    "刷新预览时法线同步失败：" + str(exc)
                )
        if op is not None and scene is bpy.context.scene and not rebuild_patch:
            cache = h._sdf_preview_cache.get(scene.name)
            settings = scene.nose_toon_normal_settings
            obj = settings.target_mesh
            if cache and obj is not None:
                levels = [cache]
                profile = h.sdf_profile_signature(scene, settings)
                rebuild_patch = (bool(scene.get("nose_normal_sdf_anatomy_dirty", False))
                    or any(level.get("profile_signature") != profile for level in levels)
                    or (int(cache["width"]) != int(settings.shadow_preview_resolution)
                        and getattr(op, '_consistent_structure', None) is None))
                if not rebuild_patch and not _dragging(scene):
                    layout = h.anatomy_layout_signature(settings, obj)
                    rebuild_patch = any(level.get("anatomy_layout_signature") != layout for level in levels)
        if op is not None and scene is bpy.context.scene and not rebuild_patch:
            if getattr(op, "_single_view_compose_bounds", None) is None:
                _live_update(bpy.context, op)
            try:
                return _shadow_update(bpy.context, op)
            except Exception as exc:
                scene["nose_normal_live_shadow_status"] = "GPU 阴影错误：" + str(exc)
                scene["nose_normal_sdf_profile_error"] = str(exc)
                return False
        if op is not None:
            # Static geometry/profile edits and explicit export are synchronization
            # boundaries, never part of an ordinary brush or settle event.
            _sync_pending_normals(op)
        if scene is bpy.context.scene and scene.get("nose_normal_sdf_preview_active", False):
            ensure_preview_cache(bpy.context)
        started = time.perf_counter()
        result = old_refresh(scene, rebuild_patch=rebuild_patch, interactive=interactive)
        if result and op is not None:
            op._live_compose_revision = None
            shadow = getattr(op, "_live_shadow_session", None)
            if shadow is not None:
                shadow.last_key = None
            op._gpu_sdf_preview_pending = True
        if result:
            scene["nose_normal_shadow_refresh_ms"] = (time.perf_counter()-started)*1000.0
            scene["nose_normal_shadow_completed_at"] = time.monotonic()
        settings = scene.nose_toon_normal_settings
        if result and not scene.get("nose_normal_detail_paint_active", False)  :
            cache = h._sdf_preview_cache.get(scene.name, {})
            level = cache.get("interactive_cache") if interactive else cache
            level = level or cache
            last = level.get("last_result")
            if last is not None:
                images(last, settings, level["width"], level["height"], interactive=interactive,
                       base_tangent_normals=level.get("convex_data", {}).get("curve_tangent_normals"))
        return result
    h.refresh_sdf_preview_for_scene = refresh

    old_settle = h.run_sdf_preview_settle_refresh
    def settle():
        for scene in bpy.data.scenes:
            if _dragging(scene) and scene.get("nose_normal_sdf_preview_light_changed_at", 0.):
                scene["nose_normal_sdf_preview_light_changed_at"] = time.monotonic()
        return old_settle()
    h.run_sdf_preview_settle_refresh = settle

    old_encode = h.normal_detail_should_encode_feedback_pixels
    def encode(settings, interactive=False, detail_paint_active=False):
        if interactive and _paint_operator(bpy.context.scene) is not None:
            return False
        return old_encode(settings, interactive=interactive, detail_paint_active=detail_paint_active)
    h.normal_detail_should_encode_feedback_pixels = encode

    old_sync_view = h.NOSE_NORMAL_OT_sync_detail_preview_view.execute
    def sync_view(self, context):
        try:
            h.sync_active_normal_detail_sessions()
            ensure_preview_cache(context)
            if not h.refresh_sdf_preview_for_scene(context.scene, rebuild_patch=True):
                raise ValueError("阴影初始化失败，请检查灯光与目标网格。")
            context.scene["nose_normal_sdf_profile_error"] = ""
            return old_sync_view(self, context)
        except (RuntimeError, ValueError, ReferenceError) as exc:
            # Context replacement may invalidate RNA between refresh steps.
            # Prune its owner rather than leaving a failing modal in the registry.
            h._prune_stale_normal_detail_paint_sessions()
            scene = getattr(context, "scene", None)
            if h._normal_detail_id_is_live(scene, bpy.data.scenes):
                scene["nose_normal_sdf_profile_error"] = str(exc)
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
    h.NOSE_NORMAL_OT_sync_detail_preview_view.execute = sync_view

    def export(context, settings, obj, *, export_resolution=None, output_dir=None):
        from pathlib import Path
        target=h._multitarget_prepare_target(context,settings)
        if target is not obj:raise ValueError("Target changed before export")
        h.sync_active_normal_detail_sessions()
        h._legacy_toon.ensure_guides(context,settings,obj)
        # Export dimensions are independent of the live canvas ownership key.
        # Keep target validation and the active GPU image at their current size.
        resolution=int(export_resolution if export_resolution is not None else settings.resolution)
        op=_paint_operator(context.scene)
        core=getattr(op,"_consistent_structure",None) if op is not None else None
        low=getattr(core,"cache",None)
        resident=(op is not None and getattr(op,"_session_target",None) is obj
                  and getattr(op,"_scene",None) is context.scene
                  and core is not None and not getattr(core,"closed",True)
                  and isinstance(low,dict) and low.get("object_name")==obj.name)
        if resident:
            # Export the authored resident curve field. A forced CPU rebuild
            # can reinterpret incrementally edited anchors and change the
            # visible normal even though exporting is a read-only operation.
            previous_shape=getattr(op,"_curve_refresh_signature",None)
            if (getattr(op,"_curve_refresh_pending",False)
                    or (previous_shape is not None
                        and previous_shape != h._curve_refresh._shape(context.scene))):
                h._curve_refresh.refresh(context,op,force=True)
            _sync_pending_normals(op)
            if not _live_update(context,op):
                raise RuntimeError("导出前无法同步当前绘制法线。")
            low=op._consistent_structure.cache
        else:
            h.ensure_sdf_source_cache(context,settings,obj,int(settings.shadow_preview_resolution))
            if not h.refresh_sdf_preview_for_scene(context.scene,rebuild_patch=True,interactive=False):
                raise RuntimeError("导出前无法刷新法线预览。")
            low=h._sdf_preview_cache[context.scene.name]
        from . import nose_toon_normal_baker_common_export as common_export
        from . import nose_toon_normal_baker_normal_export as normal_export
        working_uv=obj.data.uv_layers.active.name
        selected_uv=h._uv_workspace.selected_uv_name(
            op if op is not None and getattr(op,'_obj',None) is obj else obj)
        reproject=selected_uv != working_uv
        standard_tangent=(h._universal.is_universal(obj) or bool(obj.get("nose_normal_shadow_atlas_active",False)))
        bake_transform=bool(obj.get("nose_normal_paint_uv") or obj.get("nose_normal_paint_source_object"))
        if reproject:
            from . import nose_toon_normal_baker_uv_export as uv_export
            final=uv_export.reproject_normals(h,context,obj,low,resolution,selected_uv,
                bake_transform=bake_transform)
        else:
            final=common_export.composed_normals(h,context,obj,low,resolution)
            if standard_tangent:
                final=normal_export.to_mesh_tangents(context,obj,final,resolution,resolution,
                    bake_transform=bake_transform)
        rgba=np.ones((resolution*resolution,4),dtype=np.float32)
        rgba[:,:3]=np.asarray(final)*.5+.5
        if settings.flip_green:rgba[:,1]=1.-rgba[:,1]
        folder=Path(bpy.path.abspath(output_dir if output_dir is not None else settings.output_dir));folder.mkdir(parents=True,exist_ok=True)
        def safe(value):return "".join(c if c.isalnum() or c in "-_" else "_" for c in value).strip("_")
        path=folder/f"{safe(settings.sdf_package_name or 'T_Head_Toon')}_{safe(obj.name) or 'Head'}_PaintedNormal.png"
        h._write_normal_detail_rgba_png(path,resolution,resolution,rgba.ravel())
        mesh_file=(normal_export.write_paint_mesh(context,path,obj,uv_name=selected_uv)
                   if standard_tangent or (reproject and bake_transform) else None)
        normal_export.write_metadata(path,obj,flip_green=settings.flip_green,mesh_file=mesh_file,
            tangent_basis="MikkTSpace" if reproject or standard_tangent else "GFN legacy",
            uv_name=selected_uv)
        return path,resolution,resolution
    h._multitarget_export_painted_normal_png=export

    cls = h.NOSE_NORMAL_OT_detail_paint_session
    def initialize(self, context, settings):
        self._gpu_sdf_session = None
        self._gpu_sdf_preview_pending = True
        self._single_view_pending_bounds = None
        self._single_view_compose_bounds = None
        self._single_view_last_compose_time = 0.0
        self._single_view_last_live_preview_time = 0.0
        self._live_compose_session = None
        self._live_shadow_session = None
        self._live_compose_failed = False
        if not _live_update(context, self):
            raise RuntimeError(context.scene.get("nose_normal_live_compose_status",
                "GPU 法线合成初始化未完成"))
        h._live_shadow.prewarm(h, context, self)
        from . import nose_toon_normal_baker_brush_prewarm as brush_prewarm
        brush_prewarm.prepare(h, context, self)
        for shadow in set(getattr(self, "_live_shadow_sessions", {}).values()):
            try:
                live_eye.update(h, context, shadow, shadow.cache)
            except (RuntimeError, ValueError) as exc:
                context.scene["nose_normal_eye_sync_status"] = "Eyes 同步：" + str(exc)
        h._groom.start_display()
        return False
    cls._initialize_gpu_sdf_backend = initialize
    old_schedule = cls._schedule_stroke_preview_refresh
    def schedule(self,context):
        if self._runtime_backend == "GPU_COMPUTE":
            self._gpu_sdf_preview_pending = True
            dirty=getattr(self,"_gpu_dirty_bounds",None)
            if dirty is not None:
                _queue_display_bounds(self, dirty)
            self._gpu_sdf_requested_revision = int(context.scene.get("nose_normal_detail_revision",0))
            self._last_preview_input_at = time.monotonic()
            # The modal TIMER performs one coalesced GPU composite. Do not
            # dispatch an image-sized composite synchronously for every mouse move.
            h.tag_normal_detail_workspace_redraw(context.window)
            return
        return old_schedule(self,context)
    cls._schedule_stroke_preview_refresh = schedule
    def service(self,context,*,force=False):
        if getattr(self, "_preview_resolution_rebuilding", False):
            return False
        if not getattr(self, "_stroke_active", False):
            from . import nose_toon_normal_baker_brush_prewarm as brush_prewarm
            try:
                brush_prewarm.prepare_view(h, context, self)
            except Exception as exc:
                context.scene["nose_normal_brush_prewarm_status"] = "画笔预热失败：" + str(exc)
                raise
        if self._gpu_session is None or (not force and not self._gpu_sdf_preview_pending):
            return False
        started = time.perf_counter()
        try:
            # The live proxy is a small display image, but resampling it on
            # every mouse event still creates visible input hitches. Service
            # it once per modal tick and coalesce all stamps received since
            # the previous tick.
            gpu_session = getattr(self, "_gpu_session", None)
            if (force and gpu_session is not None
                    and getattr(self, "_gpu_sdf_preview_pending", False)
                    and getattr(gpu_session, "live_preview_texture", None) is not None):
                # Single-view display is composed directly from the canonical
                # texture. Keep the legacy proxy resample for the release
                # boundary only; doing it during a held drag adds a full-image
                # synchronization point to every timer tick.
                gpu_session.update_live_preview()
                self._single_view_last_live_preview_time = time.monotonic()
            result = _shadow_update(context, self, force=force)
        except Exception as exc:
            # Do not hide a failed GPU backend behind a blocking CPU fallback.
            context.scene["nose_normal_live_shadow_status"] = "GPU 阴影错误：" + str(exc)
            context.scene["nose_normal_sdf_profile_error"] = str(exc)
            self._gpu_sdf_preview_pending = False
            return False
        # A successful shadow refresh can precede the 30 Hz normal-composite
        # deadline. Keep servicing until that last display ROI is consumed,
        # even when the mouse stops moving while the button remains held.
        self._gpu_sdf_preview_pending = (not bool(result)
            or getattr(self, "_single_view_compose_bounds", None) is not None)
        if result:
            context.scene["nose_normal_sdf_profile_error"] = ""
            context.scene["nose_normal_shadow_refresh_ms"] = (time.perf_counter()-started)*1000.
            context.scene["nose_normal_detail_perf_status"] = "GPU Compute：笔刷 / 法线 / 二次元阴影"
        return result
    cls._service_gpu_sdf_preview = service
    old_release = cls._release_gpu_session
    def release(self, *, sync):
        for shadow in set(getattr(self, "_live_shadow_sessions", {}).values()):
            try:
                live_eye.close(shadow, preserve=sync and shadow is getattr(self, "_live_shadow_session", None))
            except (RuntimeError, ReferenceError, ValueError) as exc:
                self._scene["nose_normal_eye_sync_status"] = "结束时未保留眼部预览：" + str(exc)
            finally:
                live_eye.close(shadow)
        try:
            h._live_shadow.close(self, preserve=sync)
        except (RuntimeError, ReferenceError, ValueError) as exc:
            self._scene["nose_normal_live_shadow_status"] = "结束时未保留阴影预览：" + str(exc)
        finally:
            h._live_shadow.close(self)
        compose = getattr(self, "_live_compose_session", None)
        if compose is not None:
            # Preserve the last displayed result before relinquishing the GPU.
            try:
                rgba = np.asarray(compose.target_texture.read(), dtype=np.float32).reshape(-1)
                compose.image.pixels.foreach_set(rgba)
                compose.image.update()
                if compose.object_texture is not None:
                    object_rgba=np.asarray(compose.object_texture.read(),dtype=np.float32).reshape(-1)
                    compose.object_image.pixels.foreach_set(object_rgba)
                    compose.object_image.update()
            except (RuntimeError, ReferenceError, ValueError) as exc:
                self._scene["nose_normal_live_compose_status"] = "显示缓存结束时未保留：" + str(exc)
            finally:
                h._live_compose.close(compose)
                self._live_compose_session = None
        surface=getattr(self,'_exact_surface_reference',None)
        if surface is not None:
            surface.close();self._exact_surface_reference=None
        return old_release(self, sync=sync)
    cls._release_gpu_session = release

    old_modal = cls._modal_impl
    def modal(self,context,event):
        if context.scene.get("nose_normal_groom_active",False):
            # The normal-paint input handler is suspended while grooming, but
            # its GPU presentation timer still owns the live normal/shadow.
            if event.type == "TIMER" and self._gpu_session is not None:
                self._service_gpu_sdf_preview(context)
            return {"PASS_THROUGH"}
        return old_modal(self,context,event)
    cls._modal_impl = modal


class NOSE_NORMAL_OT_frame_detail_target(bpy.types.Operator):
    bl_idname = "nose_normal.frame_detail_target"
    bl_label = "重新聚焦脸部"
    bl_description = "回到正面，让当前目标占可用视口约 80%，不受其他物体影响"

    def execute(self, context):
        target = context.scene.nose_toon_normal_settings.target_mesh
        area = context.area if context.area and context.area.type == "VIEW_3D" else None
        if area is None:
            areas = [a for a in context.screen.areas if a.type == "VIEW_3D"]
            area = max(areas, key=lambda a: a.width*a.height) if areas else None
        if not HOST.frame_normal_detail_target(context, area, target):
            self.report({"WARNING"}, "请选择有效的脸部模型，并在 3D 视图中取景。")
            return {"CANCELLED"}
        return {"FINISHED"}


class NOSE_NORMAL_OT_zoom_detail_view(bpy.types.Operator):
    bl_idname = "nose_normal.zoom_detail_view"
    bl_label = "缩放法线视图"
    bl_description = "缩放当前法线细修 3D 视图；不改变模型、法线或 SDF 数据"
    factor: FloatProperty(default=0.8, min=0.1, max=10.0)

    def execute(self, context):
        areas = []
        try:
            areas = list(HOST._normal_detail_view3d_areas(context.window))
        except (AttributeError, TypeError, ReferenceError):
            areas = [a for a in getattr(context.screen, "areas", ()) if a.type == "VIEW_3D"]
        factor = max(0.1, min(10.0, float(self.factor)))
        changed = False
        for area in areas:
            try:
                region_3d = area.spaces.active.region_3d
                region_3d.view_distance = max(1.0e-5, min(1.0e6, float(region_3d.view_distance) * factor))
                area.tag_redraw()
                changed = True
            except (AttributeError, ReferenceError, TypeError, ValueError):
                continue
        if not changed:
            self.report({"WARNING"}, "没有找到可缩放的 3D 视图")
            return {"CANCELLED"}
        return {"FINISHED"}


CLASSES=(NOSE_NORMAL_OT_frame_detail_target, NOSE_NORMAL_OT_zoom_detail_view,)
