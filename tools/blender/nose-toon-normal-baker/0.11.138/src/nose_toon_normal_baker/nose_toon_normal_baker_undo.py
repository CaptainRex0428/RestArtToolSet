"""Session undo shared by normal painting and guide grooming.

GPU canvases are copied device-to-device only at stroke boundaries. No pixel
readback is introduced into the mouse-move path. The journal is bounded by entry
count; older GPU entries spill losslessly when the resident budget is reached.
"""
import numpy as np
import tempfile
from . import nose_toon_normal_baker_undo_tiles as tiles

HOST = None
MAX_ENTRIES = 128
MAX_BYTES = 1024 * 1024 * 1024


def _limits(op, journal):
    scene = getattr(op, '_scene', None)
    settings = getattr(scene, 'nose_toon_normal_settings', None)
    journal['max_entries'] = int(getattr(settings, 'normal_detail_undo_steps', MAX_ENTRIES))
    journal['max_bytes'] = int(getattr(settings, 'normal_detail_undo_memory_mb', MAX_BYTES // (1024*1024))) * 1024*1024


def _status(op, journal):
    scene = getattr(op, '_scene', None)
    if scene is not None:
        scene['nose_normal_undo_status'] = '可撤销 %d · 可重做 %d · %.1f MB' % (
            len(journal['undo']), len(journal['redo']), retained_bytes(journal)/(1024*1024))
        disk_bytes = sum(item.get('tile_snapshot', {}).get('disk_bytes', 0)
                         for key in ('undo', 'redo') for item in journal[key])
        if disk_bytes:
            scene['nose_normal_undo_status'] += ' · 临时缓存 %.1f MB' % (disk_bytes / (1024*1024))
        if journal.get('spill_error'):
            scene['nose_normal_undo_status'] += ' · 缓存转存失败，历史仍保留'


def _journal(op):
    value = getattr(op, "_detail_undo_journal", None)
    if value is None:
        value = {"undo": [], "redo": [], "pending": None, "changed": False}
        op._detail_undo_journal = value
    return value


def _capture(op, kind, template=None):
    if kind == 'auxiliary':
        return HOST._auxiliary_ui.capture(op)
    if kind == "curve":
        from . import nose_toon_normal_baker_curve_refresh as curves
        return curves.capture(op)
    if kind == "groom":
        indices = template.get('indices') if template is not None else None
        values = HOST._groom._values(op._obj)
        arrays = tuple((v if indices is None else v[indices]).copy() for v in values)
        return {"kind": kind, "data": arrays, "indices": indices,
                "bytes": sum(v.nbytes for v in arrays) + (0 if indices is None else indices.nbytes)}
    session = getattr(op, "_gpu_session", None)
    if session is not None and op._runtime_backend == "GPU_COMPUTE":
        reference = template.get('tile_snapshot') if template is not None else None
        snapshot = (tiles.capture_like(session, reference) if reference is not None else
                    tiles.capture(session, defer_completion=(kind == 'paint'
                        and bool(getattr(op, '_stroke_active', False)))))
        # Auxiliary normal rebasing is a one-time change to the resident
        # canonical canvas.  A paint undo restores the pixels, so it must also
        # restore whether the auxiliary layer is still presentation-only;
        # otherwise the restored pre-rebase canvas would incorrectly skip the
        # live auxiliary blend (or redo it a second time).
        auxiliary_committed = bool(getattr(session, '_auxiliary_paint_committed', False))
        auxiliary_enabled = bool(getattr(session, '_auxiliary_paint_enabled', False))
        owner = getattr(session, '_auxiliary_owner_object', None)
        owner_baked = bool(owner is not None and owner.get('nose_normal_auxiliary_baked', False))
        return {"kind": kind, "gpu": session, "tile_snapshot": snapshot,
                "bytes": snapshot['bytes'],
                "freeze_enabled": op._freeze_enabled,
                "auxiliary_committed": auxiliary_committed,
                "auxiliary_enabled": auxiliary_enabled,
                "auxiliary_baked_factor": getattr(session, '_auxiliary_baked_factor', None),
                "auxiliary_owner_baked": owner_baked,
                **(_atlas_capture(op) if kind == "atlas" else {})}
    names = ("_previous_values", "_freeze_values", "_cpu_touched_mask", "_cpu_delta_height", "_cpu_base_rgba", "_cpu_initial_height")
    data = {name: None if getattr(op, name, None) is None else np.asarray(getattr(op, name)).copy() for name in names}
    return {"kind": kind, "data": data, "bytes": sum(v.nbytes for v in data.values() if v is not None), "freeze_enabled": op._freeze_enabled}


def _atlas_capture(op):
    from . import nose_toon_normal_baker_shadow_atlas_apply as atlas
    state=atlas.capture_state(op)
    return {'atlas_state':state, 'atlas_bytes':atlas.state_bytes(state)}


def retained_bytes(journal):
    """Cost of retained history, including each retired GPU base exactly once.

    Normal strokes share the session's current base, which is owned by the
    active canvas and excluded here. A clear action replaces that base; older
    snapshots then own it and must include its RGBA32F allocation. Undo/redo
    swaps current bases, so ownership is evaluated afresh instead of cached.
    Pending capture and temporary restoration copies are not retained history.
    """
    entries = [item for key in ("undo", "redo") for item in journal[key]]
    current_bases = {id(session.base_texture)
                     for item in entries
                     if (session := item.get("gpu")) is not None
                     and not getattr(session, "closed", False)}
    retired = {}
    for item in entries:
        base = item.get("base")
        if base is not None and id(base) not in current_bases:
            retired[id(base)] = max(retired.get(id(base), 0), int(item.get("base_bytes", 0)))
    return sum(item["bytes"] + item.get("atlas_bytes",0) for item in entries) + sum(retired.values())


def _release(item):
    if item is not None and 'tile_snapshot' in item:
        try:
            tiles.finish_capture(item['gpu'], item['tile_snapshot'])
            tiles.release(item['tile_snapshot'])
        except OSError:
            # A locked cache file must not interrupt a completed undo/redo.
            # The owning temporary directory retries cleanup at session end.
            pass


def _clear_stack(journal, key):
    for item in journal[key]:
        _release(item)
    journal[key].clear()


def _close(journal):
    if journal is None:
        return
    for key in ('undo', 'redo'):
        _clear_stack(journal, key)
    _release(journal.get('pending'))
    cache = journal.pop('spill_directory', None)
    if cache is not None:
        cache.cleanup()


def _trim(journal, newest="undo"):
    max_entries = journal.get('max_entries', MAX_ENTRIES)
    max_bytes = journal.get('max_bytes', MAX_BYTES)
    while len(journal["undo"]) + len(journal["redo"]) > max_entries:
        if len(journal["undo"]) + len(journal["redo"]) <= 1:
            break
        stack_name = "undo" if journal["undo"] else "redo"
        other = "redo" if stack_name == "undo" else "undo"
        # Preserve the action just appended by commit/undo/redo, including
        # when its snapshot alone exceeds the budget. Trim the farther end
        # of the opposite stack before discarding this nearest action.
        if stack_name == newest and len(journal[stack_name]) == 1 and journal[other]:
            stack_name = other
        _release(journal[stack_name].pop(0))
    # A GPU cache limit is NOT an undo-count limit. Keep old actions losslessly
    # on disk instead of silently throwing away earlier tools' history.
    # Readback happens only at action boundaries, never on MOUSEMOVE.
    journal.pop('spill_error', None)
    for key in ('undo', 'redo'):
        for item in journal[key]:
            if retained_bytes(journal) <= max_bytes:
                return
            snapshot = item.get('tile_snapshot')
            if snapshot is None or snapshot.get('layout') == 'disk':
                continue
            try:
                if 'spill_directory' not in journal:
                    journal['spill_directory'] = tempfile.TemporaryDirectory(prefix='nose_normal_undo_', ignore_cleanup_errors=True)
                stored = tiles.spill(item['gpu'], snapshot, journal['spill_directory'].name)
                item['tile_snapshot'] = stored
                item['bytes'] = stored['bytes']
            except Exception as exc:
                # Preserve the original GPU snapshot if IO fails. Losing the
                # user's history is worse than temporarily exceeding budget.
                journal['spill_error'] = str(exc)
                return


def _begin(op, kind):
    journal = _journal(op)
    _limits(op, journal)
    if journal["pending"] is None:
        journal["pending"] = _capture(op, kind)
        journal["changed"] = False


def _finish_pending_capture(op):
    journal = getattr(op, '_detail_undo_journal', None)
    pending = journal.get('pending') if journal is not None else None
    if pending is not None and 'tile_snapshot' in pending:
        tiles.finish_capture(pending['gpu'], pending['tile_snapshot'])


def _commit(op):
    journal = _journal(op)
    _limits(op, journal)
    if journal["pending"] is not None and journal["changed"]:
        pending = journal['pending']
        if pending['kind'] == 'groom':
            current = HOST._groom._values(op._obj)
            changed = np.zeros(len(current[1]), dtype=bool)
            for before, after in zip(pending['data'], current):
                difference = before != after
                changed |= difference if difference.ndim == 1 else np.any(difference, axis=1)
            indices = np.flatnonzero(changed).astype(np.int32)
            if not len(indices):
                journal['pending'] = None
                journal['changed'] = False
                _status(op, journal)
                return
            pending['data'] = tuple(v[indices].copy() for v in pending['data'])
            pending['indices'] = indices
            pending['bytes'] = indices.nbytes + sum(v.nbytes for v in pending['data'])
        if 'tile_snapshot' in pending:
            # Compare all three live textures on the device at release. UV,
            # symmetry, protection, full fills and shadow rebasing are covered
            # even when their writes bypass the normal stroke event wrapper.
            # Failure keeps the full lossless snapshot as a safe fallback.
            try:
                compact = tiles.compact(pending['gpu'], pending['tile_snapshot'])
                if compact is None and pending['freeze_enabled'] == op._freeze_enabled and pending['kind'] != 'atlas':
                    journal['pending'] = None
                    journal['changed'] = False
                    _status(op, journal)
                    return
                if compact is not None:
                    pending['tile_snapshot'] = compact
                    pending['bytes'] = compact['bytes']
            except Exception as exc:
                scene = getattr(op, '_scene', None)
                if scene is not None:
                    scene['nose_normal_undo_warning'] = '区块压缩失败，已保留完整撤销：' + str(exc)
        journal["undo"].append(journal["pending"])
        _clear_stack(journal, "redo")
        _trim(journal)
    # A missed/no-op stroke does not call compact. Finish its submitted copy
    # before discarding the pending snapshot; never do this on mouse PRESS.
    _finish_pending_capture(op)
    journal["pending"] = None
    journal["changed"] = False
    _status(op, journal)


def _reset_stroke(op):
    op._stroke_active = False
    op._stroke_pending = False
    op._active_paint_area_pointer = 0
    uv_state = getattr(op, '_uv_workspace_state', None)
    if uv_state is not None:
        uv_state['stroke'] = False
        uv_state['previous'] = None
    for name in ("_stroke_previous_uv", "_stroke_previous_mirrored_uv", "_stroke_previous_screen_position",
                 "_stroke_origin_uv", "_stroke_origin_mirrored_uv", "_stroke_reference_values"):
        setattr(op, name, None)
    active = HOST._groom._ACTIVE
    if active is not None:
        active._stroke = False
        active._previous = None
        active._snapshot = None
        active._history.clear()


def _restore(op, context, item):
    if item['kind'] == 'auxiliary':
        HOST._auxiliary_ui.restore(context, op, item)
        return
    if item["kind"] == "curve":
        from . import nose_toon_normal_baker_curve_refresh as curves
        curves.restore(context, op, item)
        return
    if item["kind"] == "groom":
        values = item['data']
        if item.get('indices') is not None:
            values = tuple(v.copy() for v in HOST._groom._values(op._obj))
            for target, stored in zip(values, item['data']):
                target[item['indices']] = stored
        HOST._groom._set_values(op._obj, *values)
        HOST._groom._changed(context, op._obj)
        HOST.schedule_sdf_preview_refresh(context.scene, interactive=False)
        return
    session = item.get("gpu")
    if session is not None:
        if session is not op._gpu_session:
            raise RuntimeError("The paint canvas changed; this undo entry is no longer valid.")
        bounds = (0, 0, session.width, session.height)
        tiles.restore(session, item['tile_snapshot'])
        # Texture writes alone do not invalidate the toon renderer's last_key.
        # Without a new revision, force=True refreshes normals but shadow.update
        # returns its cached image: only groom undos appear to work on screen.
        context.scene['nose_normal_detail_revision'] = int(context.scene.get('nose_normal_detail_revision', 0)) + 1
        op._freeze_enabled = item.get('freeze_enabled', op._freeze_enabled)
        session._copy(session.canonical_texture, session.display_texture, bounds, shader_name="display_copy", label="undo_display")
        session.dirty_bounds = bounds
        op._gpu_dirty_bounds = bounds
        # Canonical RGB, composited RGB and toon shadows have separate caches.
        HOST._single_view._queue_display_bounds(op, bounds)
        op._gpu_sdf_preview_pending = True
        op._active_height_mask_cache = None
        op._freeze_dirty = True
        # Restore the auxiliary layer state together with the GPU tiles.  This
        # is essential when the first brush stroke triggered the destructive
        # rebase: undo must return to a live, presentation-only imported layer.
        session._auxiliary_paint_committed = bool(item.get('auxiliary_committed', False))
        session._auxiliary_paint_enabled = bool(item.get('auxiliary_enabled', False))
        baked_factor = item.get('auxiliary_baked_factor', None)
        if baked_factor is None:
            if hasattr(session, '_auxiliary_baked_factor'):
                delattr(session, '_auxiliary_baked_factor')
        else:
            session._auxiliary_baked_factor = float(baked_factor)
        owner = getattr(session, '_auxiliary_owner_object', None)
        if owner is not None:
            if bool(item.get('auxiliary_owner_baked', False)):
                owner['nose_normal_auxiliary_baked'] = True
            else:
                owner.pop('nose_normal_auxiliary_baked', None)
        if item.get('kind') == 'atlas':
            from . import nose_toon_normal_baker_shadow_atlas_apply as atlas
            atlas.restore_state(context, op, item['atlas_state'])
        op._service_gpu_sdf_preview(context, force=True)
        op._flush_gpu_preview(context, force=True)
    else:
        for name, value in item["data"].items():
            setattr(op, name, None if value is None else value.copy())
        op._image_dirty = True
        op._freeze_dirty = True
        op._active_height_mask_cache = None
        op._stroke_dirty_bounds = (0, 0, int(op._image.size[0]), int(op._image.size[1]))
        op._sync_cpu_direct_normal(context.scene.nose_toon_normal_settings, pack=False)
        HOST.schedule_sdf_preview_refresh(context.scene, interactive=False)
    op._freeze_enabled = item.get("freeze_enabled", op._freeze_enabled)
    HOST.tag_normal_detail_workspace_redraw(context.window)


def _step(op, context, redo=False):
    _commit(op)
    _reset_stroke(op)
    journal = _journal(op)
    source, destination = ("redo", "undo") if redo else ("undo", "redo")
    if not journal[source]:
        return False
    item = journal[source][-1]
    opposite = _capture(op, item["kind"], template=item)
    try:
        _restore(op, context, item)
    except Exception:
        _release(opposite)
        raise
    journal[source].pop()
    _release(item)
    journal[destination].append(opposite)
    _trim(journal, newest=destination)
    _status(op, journal)
    return True


def _shortcut(event):
    return event.type == "Z" and event.value == "PRESS" and event.ctrl and not getattr(event, "alt", False)


def handle_shortcut(context, op, event):
    """One chronological history, independent of active brush and mouse area."""
    if not _shortcut(event) or not getattr(op, '_workspace_ready', False):
        return False
    if getattr(op, '_finish_completed', False) or op._curve_edit_active(context):
        return False
    try:
        changed = _step(op, context, redo=bool(event.shift))
        op.report({'INFO'}, ('已重做' if event.shift else '已撤销') if changed
                  else ('没有更多可重做的操作' if event.shift else '已回到最早保留的状态'))
    except Exception as exc:
        op.report({'ERROR'}, '撤销失败：' + str(exc))
    return True


def install(host):
    global HOST
    HOST = host
    cls = host.NOSE_NORMAL_OT_detail_paint_session
    old_apply = cls._apply_stroke_event
    def apply(self, context, event, area):
        if area is not None and getattr(self, "_stroke_active", False):
            _begin(self, "paint")
        changed = old_apply(self, context, event, area)
        if changed:
            _journal(self)["changed"] = True
        return changed
    cls._apply_stroke_event = apply

    old_modal = cls._modal_impl
    def modal(self, context, event):
        if handle_shortcut(context, self, event):
            return {"RUNNING_MODAL"}
        result = old_modal(self, context, event)
        if event.type == "LEFTMOUSE" and event.value == "RELEASE":
            _commit(self)
        return result
    cls._modal_impl = modal

    # Failure/fallback can release GPU resources without a normal mouse-up.
    # Complete the pending capture while the session and source owners are live.
    old_release_gpu = cls._release_gpu_session
    def release_gpu(self, *, sync):
        _finish_pending_capture(self)
        return old_release_gpu(self, sync=sync)
    cls._release_gpu_session = release_gpu

    old_finish = cls._finish
    def finish(self, context):
        try:
            _finish_pending_capture(self)
            return old_finish(self, context)
        finally:
            _close(getattr(self, '_detail_undo_journal', None))
            self._detail_undo_journal = None
            context.scene['nose_normal_undo_status'] = ''
    cls._finish = finish

    groom_cls = host._groom.NOSE_NORMAL_OT_groom_session
    old_groom_modal = groom_cls._modal
    def groom_modal(self, context, event):
        if getattr(self, "_radius_adjust_active", False) or getattr(self, "_radius_adjust_pending_release", False):
            return old_groom_modal(self, context, event)
        paint = host._active_normal_detail_paint_operator(context.window)
        area, _region = host._groom._area(context, event)
        if paint is not None and handle_shortcut(context, paint, event):
            return {"RUNNING_MODAL"}
        if paint is not None and event.type == "LEFTMOUSE" and event.value == "PRESS" and area is not None:
            _begin(paint, "groom")
        result = old_groom_modal(self, context, event)
        if paint is not None:
            if event.type in {"MOUSEMOVE", "INBETWEEN_MOUSEMOVE"} and getattr(self, "_last_stamp_changed", False) and getattr(self, "_stroke", False):
                _journal(paint)["changed"] = True
            if event.type == "LEFTMOUSE" and event.value == "RELEASE":
                _commit(paint)
                self._history.clear()
            elif result == {"FINISHED"}:
                if event.type == "ESC":
                    _journal(paint)["pending"] = None
                    _journal(paint)["changed"] = False
                else:
                    _commit(paint)
        return result
    groom_cls._modal = groom_modal

    # Clear buttons alter the same canvas as brushes and need to participate in
    # the journal while a modal session owns GPU data. Preserve their native
    # behavior outside an active session.
    def wrap_clear(operator_class, kind):
        old_execute = operator_class.execute
        def execute(self, context):
            paint = host._active_normal_detail_paint_operator(context.window)
            if paint is None:
                return old_execute(self, context)
            _commit(paint)
            _reset_stroke(paint)
            _begin(paint, kind)
            result = old_execute(self, context)
            _journal(paint)["changed"] = "FINISHED" in result
            _commit(paint)
            return result
        operator_class.execute = execute
    wrap_clear(host.NOSE_NORMAL_OT_clear_detail_height, "paint")
    wrap_clear(host.NOSE_NORMAL_OT_clear_detail_freeze, "paint")
    wrap_clear(host._groom.NOSE_NORMAL_OT_clear_groom, "groom")
