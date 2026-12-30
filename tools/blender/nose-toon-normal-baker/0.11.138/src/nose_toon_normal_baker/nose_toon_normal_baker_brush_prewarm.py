"""Prepare immutable brush resources before accepting the first paint stamp.

Warm dispatches have an empty extent: no canvas, mask or undo data is edited.
The screen atlas is refreshed while idle, after the paint viewport is framed.
"""
import time
from types import SimpleNamespace

from . import nose_toon_normal_baker_normal_surface as normal_surface
from . import nose_toon_normal_baker_screen_surface as screen_surface
from . import nose_toon_normal_baker_undo_tiles as undo_tiles
from . import nose_toon_normal_baker_shadow_sculpt as shadow_sculpt
from . import nose_toon_normal_baker_native_sculpt as native_sculpt
from . import nose_toon_normal_baker_gpu_paint as paint

# Rebuilding the full projected triangle atlas for every intermediate view
# matrix makes middle-mouse orbiting stutter on dense meshes.  The atlas is
# only needed when a dab is submitted, so idle navigation can refresh it at a
# short bounded cadence; apply_stroke still updates synchronously if needed.
VIEW_ATLAS_REFRESH_INTERVAL = 1.0 / 24.0


def prepare(host, context, op):
    session = getattr(op, '_gpu_session', None)
    if session is None or session.closed:
        return False
    started = time.perf_counter()
    # These programs previously compiled when the first undo snapshot was
    # captured/committed, even though they do not depend on the brush position.
    undo_tiles._shaders(session)
    # A snapshot uses the paint copy programs, not the undo tile diff/transfer
    # programs above. Bind both destination formats now so driver specialization
    # cannot be deferred until the first undo capture. Empty extents write no
    # scratch pixels and require no extra full-size snapshot allocation.
    session._copy(session.canonical_texture, session.scratch_texture,
        (0, 0, 0, 0), shader_name='rgba_copy', label='undo_rgba_prewarm')
    session._copy(session.freeze_texture, session.freeze_scratch_texture,
        (0, 0, 0, 0), shader_name='r_copy', label='undo_freeze_prewarm')
    undo_tiles._complete(session)
    # The resolution adapter replaces live_shadow.prewarm; its presentation
    # branch never invokes the original sculpt preparation. Warm explicitly.
    shadow_sculpt.prewarm(host, context, op)
    if host._normal_detail_uses_surface_brush(op, 'RAISE'):
        composition = getattr(op, '_live_compose_session', None)
        surface = getattr(composition, 'canonical_surface', None)
        if surface is None or surface.closed:
            raise RuntimeError('表面绘制参考尚未准备，无法完成画笔预热')
        session._normal_paint_surface = surface
        session._normal_paint_composition = composition
        session._normal_paint_world_matrix = op._obj.matrix_world.copy()
        normal_surface._shaders(session)
        normal_surface._smooth_edge_texture(session, surface)
        atlas = getattr(session, '_normal_screen_surface', None)
        if atlas is None or atlas.metadata is not surface.metadata:
            if atlas is not None:
                atlas.close()
            session._normal_screen_surface = screen_surface.ScreenSurfaceMap(surface, session.gpu_module)
    context.scene['nose_normal_brush_prewarm_ms'] = (time.perf_counter() - started) * 1000.
    context.scene['nose_normal_brush_prewarm_status'] = '画笔 GPU 资源已准备'
    return True


def prepare_view(host, context, op):
    """Warm real shader bindings with zero writable pixels, once per surface."""
    session = getattr(op, '_gpu_session', None)
    if (session is None or session.closed or getattr(op, '_stroke_active', False)
            or not getattr(op, '_workspace_ready', False)):
        return False
    composition = getattr(op, '_live_compose_session', None)
    surface = getattr(composition, 'canonical_surface', None)
    use_surface = (surface is not None and not surface.closed
                   and host._normal_detail_uses_surface_brush(op, 'RAISE'))
    area = getattr(context, 'area', None)
    if area is None or area.type != 'VIEW_3D':
        area = next((a for a in context.screen.areas if a.type == 'VIEW_3D'), None)
    if area is None:
        return False
    region = host._normal_detail_window_region(area)
    if region is None:
        return False
    if use_surface and getattr(session, '_normal_paint_surface', None) is not surface:
        prepare(host, context, op)
    matrix = area.spaces.active.region_3d.perspective_matrix @ op._obj.matrix_world
    changed = False
    packed_matrix = matrix
    decode = getattr(session, 'position_decode_matrix', None)
    if decode is not None:
        packed_matrix = matrix @ decode
    view_key = (tuple(float(v) for row in packed_matrix for v in row),
                int(region.width), int(region.height))
    now = time.monotonic()
    previous_key = getattr(session, '_last_view_prepare_key', None)
    atlas_refresh_allowed = (
        view_key == previous_key
        or now - float(getattr(session, '_last_view_atlas_refresh', 0.0))
        >= VIEW_ATLAS_REFRESH_INTERVAL
        or getattr(op, '_stroke_active', False))
    session._last_view_prepare_key = view_key
    # GFN and advanced tools use the generic kernels even when a geometric
    # normal-surface adapter exists. Program creation alone does not force the
    # driver's first bound dispatch; warm both passes with an empty extent.
    generic_key = (id(session.shaders['brush']), id(session.shaders['resolve']),
                   id(session.display_texture))
    if getattr(session, '_generic_prewarm_dispatch_key', None) != generic_key:
        generic = paint.StrokeCommand(mode='RAISE', center_uv=(.5, .5), radius=32.,
            strength=0., pressure=0., falloff=1., screen_matrix=packed_matrix,
            screen_center=(0., 0.), screen_size=(region.width, region.height), screen_radius=32.)
        paint._dispatch_paint_stamp(session, generic, (0, 0, 0, 0), '_prewarm')
        paint._dispatch_freeze(session, generic, (0, 0, 0, 0))
        undo_tiles._complete(session)
        session._generic_prewarm_dispatch_key = generic_key
        changed = True
    # Sculpt owns a separate atlas because its surface can have a different
    # reference raster size. Prepare it while idle, before the first click.
    shadow = getattr(op, '_live_shadow_sessions', {}).get('full',
        getattr(op, '_live_shadow_session', None))
    state = getattr(session, '_shadow_sculpt_state', None) or {}
    if shadow is not None and state.get('shadow') is not shadow:
        shadow_sculpt.prewarm(host, context, op)
    shadow_atlas = getattr(session, '_shadow_screen_surface', None)
    if shadow_atlas is not None and atlas_refresh_allowed:
        shadow_atlas.update(matrix, (region.width, region.height))
        session._last_view_atlas_refresh = now
    if shadow is not None and getattr(session, '_shadow_prewarm_dispatch_session', None) is not shadow:
        command = paint.StrokeCommand(mode='SHADOW_EXPAND', center_uv=(.5, .5),
            radius=32., strength=0., falloff=1., pressure=0., screen_matrix=packed_matrix,
            screen_center=(0., 0.), screen_size=(region.width, region.height), screen_radius=32.)
        if getattr(session, '_shadow_sculpt_native', False):
            # The legacy stamp also submits copies. All have a zero extent and
            # therefore cannot write; preserve its optional dirty-queue marker.
            pending = getattr(session, '_deferred_display_bounds', None)
            native_sculpt._stamp(session, command, (0, 0, 0, 0))
            if getattr(session, '_defer_display_copy', False):
                session._deferred_display_bounds = pending
        else:
            # Exact-surface _stamp only writes scratch and never commits. An
            # empty extent exits before any texture read or imageStore.
            shadow_sculpt._stamp(session, command, (0, 0, 0, 0))
        undo_tiles._complete(session)
        session._shadow_prewarm_dispatch_session = shadow
        changed = True
    if use_surface:
        atlas = session._normal_screen_surface
        # Exact-surface shadow and normal brushes use the same immutable
        # triangle metadata. Reuse one atlas so a view change rasterizes the
        # mesh once instead of twice.
        if (shadow_atlas is not None
                and getattr(shadow_atlas, 'metadata', None) is getattr(atlas, 'metadata', None)):
            if atlas is not shadow_atlas:
                try:
                    atlas.close()
                except Exception:
                    pass
                session._normal_screen_surface = shadow_atlas
            atlas = shadow_atlas
        if atlas_refresh_allowed:
            atlas.update(matrix, (region.width, region.height))
        if getattr(session, '_normal_prewarm_dispatch_surface', None) is not surface:
            command = SimpleNamespace(strength=0., pressure=0., mode='RAISE',
                screen_center=(0., 0.), screen_radius=32., shape='CIRCLE', hardness=0.,
                aspect=1., rotation=0., falloff=1., mirrored_uv=None,
                shadow_mirrored_screen_center=None)
            for resolve, shader in ((False, normal_surface._shaders(session)['brush']),
                                    (True, normal_surface._shaders(session)['resolve'])):
                normal_surface._bind(session, command, atlas, shader, resolve)
                shader.uniform_int('bounds_origin', (0, 0))
                shader.uniform_int('bounds_extent', (0, 0))
                session._dispatch(shader, (0, 0, 1, 1), 'normal_surface_prewarm')
            undo_tiles._complete(session)
            session._normal_prewarm_dispatch_surface = surface
            changed = True
    context.scene['nose_normal_brush_prewarm_status'] = '画笔 GPU 就绪'
    return changed
