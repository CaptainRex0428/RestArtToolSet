"""Keep shared GFN toon topology resident while changing display sampling only."""
import bpy
from . import nose_toon_normal_baker_consistent_shadow as continuous

STRUCTURE_SIZE = 128


def install(h):
    shadow = h._live_shadow
    old_source_cache = h.ensure_sdf_source_cache
    old_preview_ready = h._single_view.preview_ready

    def native_paint_owner(scene, obj):
        if obj is None:
            return None
        # The session is registered before its first CPU preview and before
        # the GPU canvas exists. Include this startup phase, otherwise a
        # saved 2048/4096 choice rebuilds a huge graph before prewarm can help.
        for record in h._normal_detail_paint_sessions.values():
            op = record.get('operator')
            if (op is not None and getattr(op, '_scene', None) is scene
                    and getattr(op, '_session_target', None) is obj
                    and record.get('runtime_backend') == 'GPU_COMPUTE'):
                return op
        return None

    def source_cache(context, settings, obj, resolution, force_rebake=False):
        owner = native_paint_owner(context.scene, obj)
        if owner is not None:
            resolution = STRUCTURE_SIZE
            if getattr(owner, '_gpu_session', None) is None:
                force_rebake = False
        cache = old_source_cache(context, settings, obj, resolution, force_rebake=force_rebake)
        if owner is not None:
            # Finishing a session lets idle preview rebuild a larger native
            # cache. The legacy display-only downsample copies that cache's
            # surface graph unchanged. Never feed its 1024px graph and 128px
            # masks into the next session's bilateral capture initialization.
            # Reuse the original coherent structural level when available;
            # otherwise rebuild its small graph from the resident source.
            def coherent(level):
                if not isinstance(level, dict) or level.get('object_name') != obj.name:
                    return False
                if (int(level.get('width', 0)), int(level.get('height', 0))) != (STRUCTURE_SIZE, STRUCTURE_SIZE):
                    return False
                anatomy = level.get('anatomy_cache') or {}
                graph = anatomy.get('graph')
                prepared = level.get('prepared') or {}
                count = STRUCTURE_SIZE * STRUCTURE_SIZE
                return (not level.get('_fast_resampled') and graph is not None
                    and len(graph.positions) == count and len(graph.adjacency) == count
                    and all(len(prepared.get(key, ())) == count
                            for key in ('source_normals', 'convex_normals', 'covered')))
            if not coherent(cache):
                candidate = cache.get('interactive_cache')
                if coherent(candidate):
                    cache = candidate
                else:
                    pixels = h._sdf.resample_rgba_pixels(cache['source_pixels'], int(cache['width']),
                        int(cache['height']), STRUCTURE_SIZE, STRUCTURE_SIZE)
                    cache = h._sdf_cache_level(context, context.scene, obj,
                        STRUCTURE_SIZE, STRUCTURE_SIZE, pixels)
                h._sdf_preview_cache[context.scene.name] = cache
                levels = h._sdf_preview_resolution_levels.setdefault((context.scene.name, obj.name), {})
                levels[STRUCTURE_SIZE] = cache
        return cache

    def preview_ready(scene, obj):
        if native_paint_owner(scene, obj) is None:
            return old_preview_ready(scene, obj)
        cache = h._sdf_preview_cache.get(scene.name)
        image = bpy.data.images.get('Nose_Normal_UE_Toon_SDF_Preview')
        return bool(cache and cache.get('object_name') == obj.name
            and cache.get('target_kind', 'FACE') == obj.get('nose_normal_target_kind', 'FACE')
            and int(cache.get('width', 0)) == STRUCTURE_SIZE
            and cache.get('last_result') is not None
            and scene.get('nose_normal_sdf_preview_active', False)
            and not scene.get(h._MULTITARGET_GENERIC_PREVIEW_KEY, False)
            and image is not None and image.has_data)

    h.ensure_sdf_source_cache = source_cache
    h._single_view.preview_ready = preview_ready
    old_build, old_prewarm, old_update = shadow.build, shadow.prewarm, shadow.update
    old_render, old_close = shadow._render, shadow.close
    old_change = h._single_view.change_preview_resolution

    def native(op, cache):
        return (op is not None and getattr(op, '_gpu_session', None) is not None
                and cache is not None)

    def structure_for(context, op, cache):
        settings = context.scene.nose_toon_normal_settings
        obj = settings.target_mesh
        key = shadow._static_key(h, cache, obj, settings)
        previous = getattr(op, '_consistent_structure', None)
        if previous is not None and not previous.closed and op._consistent_structure_key == key:
            return previous
        if previous is not None:
            h._live_eye.close(previous)
            continuous.close_structure(previous)
            previous.close()
        ref = cache
        if ref.get('_fast_resampled') or int(ref['width']) != STRUCTURE_SIZE:
            candidate = ref.get('interactive_cache')
            if candidate is not None and int(candidate['width']) == STRUCTURE_SIZE and not candidate.get('_fast_resampled'):
                ref = candidate
            else:
                pixels = h._sdf.resample_rgba_pixels(cache['source_pixels'], int(cache['width']),
                    int(cache['height']), STRUCTURE_SIZE, STRUCTURE_SIZE)
                ref = h._sdf_cache_level(context, context.scene, obj, STRUCTURE_SIZE, STRUCTURE_SIZE, pixels)
        h._legacy_source_tangent[(obj.as_pointer(), STRUCTURE_SIZE, STRUCTURE_SIZE)] = ref['anatomy_cache']['corrected_tangent_normals']
        if ref.get('last_result') is None:
            ref['last_result'] = h.sdf_region_masks_for_light(settings, ref['source_pixels'],
                ref['patched_pixels'], h.shadow_preview_light(settings, obj), STRUCTURE_SIZE, STRUCTURE_SIZE,
                prepared=ref['prepared'], anatomy_cache=ref['anatomy_cache'], supersample_scale=1, interactive=True)
        name = 'Nose_Normal_GPU_Structure_128'
        image = bpy.data.images.get(name)
        if image is None:
            image = bpy.data.images.new(name, width=STRUCTURE_SIZE, height=STRUCTURE_SIZE, alpha=True, float_buffer=True)
            image.colorspace_settings.name = 'Non-Color'
        core = old_build(h, context, op, cache=ref, image=image)
        core.cache = ref
        op._consistent_structure = core
        op._consistent_structure_key = key
        return core

    def render(host, context, op, session, cache, bounds=None):
        if not isinstance(session, continuous.PresentationSession):
            return old_render(host, context, op, session, cache, bounds)
        core = session.structure
        # Pass the modal state down to the presentation session so its
        # expensive full mip-chain refresh can be throttled while a brush is
        # held. The release path calls update(..., interactive=False), which
        # forces one complete refresh before the result is published.
        session._interactive_mip = bool(getattr(op, '_shadow_update_interactive', False))
        old_render(host, context, op, core, core.cache, bounds)
        key = (core.last_key, core.render_count, session.width, session.height)
        if bounds is None and session.last_key == key:
            return True
        for name in ('light', 'threshold', 'detail_depth_factor', 'absolute_canvas', 'influence', 'edge_softness'):
            setattr(session, name, getattr(core, name))
        session.render_latest()
        session.last_key = key
        return True

    def prewarm(host, context, op):
        cache = host._sdf_preview_cache.get(context.scene.name)
        if not native(op, cache):
            return old_prewarm(host, context, op)
        size = int(context.scene.nose_toon_normal_settings.shadow_preview_resolution)
        core = structure_for(context, op, cache)
        previous = getattr(op, '_live_shadow_session', None)
        if (isinstance(previous, continuous.PresentationSession) and not previous.closed
                and previous.structure is core and previous.width == size):
            render(host, context, op, previous, cache)
            shadow._bind(host, previous.image)
            return True
        retired = set(getattr(op, '_live_shadow_sessions', {}).values())
        name = 'Nose_Normal_UE_Toon_SDF_Preview'
        image = h._live_compose.output_image(name, size)
        session = None
        try:
            session = continuous.PresentationSession(host, context, op, core, cache, image)
            session.static_key = (op._consistent_structure_key, size)
            render(host, context, op, session, cache)
        except Exception:
            if session is not None:
                session.close()
            if image.name != name and image.users == 0:
                bpy.data.images.remove(image)
            raise
        # The old material remains intact until the new GPU result exists.
        # A switch never CPU-resamples stale display pixels or the paint canvas.
        h._live_compose.publish_output(image, name)
        op._live_shadow_sessions = {'full': session, 'interactive': session}
        op._live_shadow_levels = {'full': cache, 'interactive': cache}
        op._live_shadow_session = session
        shadow._bind(host, session.image)
        for item in retired:
            h._live_eye.close(item)
            item.close()
        # An ended session may have retained its last material-bound field.
        # Once the new material is bound it no longer needs that orphan image.
        for candidate in tuple(bpy.data.images):
            if (candidate is not session.field_image and candidate.users == 0
                    and candidate.name.startswith(name) and '_ConsistentField' in candidate.name):
                bpy.data.images.remove(candidate)
        return True

    def update(host, context, op, bounds=None, *, interactive=False):
        cache = host._sdf_preview_cache.get(context.scene.name)
        if not native(op, cache):
            return old_update(host, context, op, bounds, interactive=interactive)
        size = int(context.scene.nose_toon_normal_settings.shadow_preview_resolution)
        session = getattr(op, '_live_shadow_session', None)
        key = shadow._static_key(host, cache, context.scene.nose_toon_normal_settings.target_mesh,
                                 context.scene.nose_toon_normal_settings)
        if (not isinstance(session, continuous.PresentationSession) or session.closed or session.width != size
                or getattr(op, '_consistent_structure_key', None) != key):
            prewarm(host, context, op)
            session = op._live_shadow_session
        op._shadow_update_interactive = bool(interactive)
        try:
            render(host, context, op, session, cache, bounds)
        finally:
            op._shadow_update_interactive = False
        shadow._bind(host, session.image)
        context.scene['nose_normal_shadow_live_resolution'] = size
        return True

    def close(op, preserve=False):
        try:
            old_close(op, preserve=preserve)
        finally:
            core = getattr(op, '_consistent_structure', None)
            if core is not None:
                h._live_eye.close(core, preserve=preserve)
                continuous.close_structure(core)
                core.close()
                op._consistent_structure = None

    def change(context, op):
        cache = h._sdf_preview_cache.get(context.scene.name)
        if not native(op, cache):
            return old_change(context, op)
        scene = context.scene
        settings = scene.nose_toon_normal_settings
        previous = getattr(op, '_live_shadow_session', None)
        previous_size = previous.width if previous is not None else int(cache['width'])
        op._preview_resolution_rebuilding = True
        try:
            prewarm(h, context, op)
            # The compositor uses the unchanged reference cache and a new
            # output image size. No source rebake, geometry upload or readback.
            op._live_compose_failed = False
            if not h._single_view._live_update(context, op):
                raise RuntimeError('实时法线合成未完成')
            h._single_view._update_display(settings, context)
            op._single_view_compose_bounds = None
            op._gpu_sdf_preview_pending = False
            op._preview_resolution_blocked = ''
            op._gpu_session._shadow_sculpt_state = None
            scene['nose_normal_preview_resolution_applied'] = int(settings.shadow_preview_resolution)
            scene['nose_normal_sdf_profile_error'] = ''
            scene['nose_normal_sdf_preview_warning'] = ''
        except Exception as exc:
            settings.shadow_preview_resolution = str(previous_size)
            try:
                prewarm(h, context, op)
                h._single_view._live_update(context, op)
            except Exception as rollback:
                op._preview_resolution_blocked = str(rollback)
            raise RuntimeError('阴影显示切换失败，保留绘制数据：' + str(exc)) from exc
        finally:
            op._preview_resolution_rebuilding = False
            scene['nose_normal_sdf_preview_resolution_switching'] = False
            scene['nose_normal_sdf_preview_resolution_dirty'] = False
            h.tag_normal_detail_workspace_redraw(context.window)

    shadow._render, shadow.prewarm, shadow.update, shadow.close = render, prewarm, update, close
    h._single_view.change_preview_resolution = change
    old_eye = h._live_eye.update
    def eye(host, context, session, cache):
        if isinstance(session, continuous.PresentationSession):
            return old_eye(host, context, session.structure, session.structure.cache)
        return old_eye(host, context, session, cache)
    h._live_eye.update = eye
    from . import nose_toon_normal_baker_shadow_baseline as baseline
    baseline.install(h)
