"""Keep whole-mesh validation off continuous GPU strokes."""
from bpy.app.handlers import persistent

def token(obj, settings):
    if obj is None or obj.type != 'MESH': return None
    mesh=obj.data;uv=mesh.uv_layers.active
    return (obj.as_pointer(),mesh.as_pointer(),uv.as_pointer() if uv else 0,
        uv.name if uv else '',
        len(mesh.vertices),len(mesh.edges),len(mesh.polygons),len(mesh.loops),
        tuple(round(float(v),7) for row in obj.matrix_world for v in row),
        tuple(obj.dimensions),int(settings.resolution),
        tuple((m.name,m.type,m.show_viewport,m.show_render,
               tuple(round(float(v),7) for row in m.matrix for v in row) if hasattr(m,'matrix') else '')
              for m in obj.modifiers))

def install(h):
    # Groom attribute writes trigger geometry depsgraph updates, but they never
    # change the anatomy vertex group. Read its exact signature once while a
    # brush is held and validate again immediately after that stroke ends.
    anatomy_original = h.anatomy_guide_signature
    anatomy_strokes = {}
    anatomy_timer_pending = [False]

    def active_stroke(obj):
        groom = getattr(getattr(h, "_groom", None), "_ACTIVE", None)
        if groom is not None and getattr(groom, "_obj", None) is obj and getattr(groom, "_stroke", False):
            return True
        return any(
            getattr(record.get("operator"), "_session_target", None) is obj
            and getattr(record.get("operator"), "_stroke_active", False)
            for record in h._normal_detail_paint_sessions.values()
        )

    def anatomy_idle_check():
        for key, entry in tuple(anatomy_strokes.items()):
            obj, signature, _shape = entry
            try:
                if active_stroke(obj):
                    continue
                anatomy_strokes.pop(key, None)
                current = anatomy_original(obj)
                if current != signature:
                    for scene in h.bpy.data.scenes:
                        settings = getattr(scene, "nose_toon_normal_settings", None)
                        if getattr(settings, "target_mesh", None) is obj:
                            scene["nose_normal_sdf_anatomy_dirty"] = True
                            cache = h._sdf_preview_cache.get(scene.name)
                            if cache is not None:
                                cache.get("anatomy_cache", {})["guide_signature"] = current
                            h.schedule_sdf_preview_refresh(scene, rebuild_patch=True, interactive=False)
            except (ReferenceError, RuntimeError):
                anatomy_strokes.pop(key, None)
        if anatomy_strokes:
            return 0.05
        anatomy_timer_pending[0] = False
        return None

    def anatomy_signature(obj):
        key = int(obj.as_pointer())
        if not active_stroke(obj):
            # Keep pending entries until idle validation compares old/new data;
            # a release-triggered refresh may run before the timer fires.
            return anatomy_original(obj)
        group = obj.vertex_groups.get(h.ANATOMY_GUIDE_GROUP_NAME)
        shape = (int(obj.data.as_pointer()), len(obj.data.vertices),
                 int(group.index) if group is not None else -1)
        entry = anatomy_strokes.get(key)
        if entry is None or entry[2] != shape:
            entry = (obj, anatomy_original(obj), shape)
            anatomy_strokes[key] = entry
        if not anatomy_timer_pending[0]:
            h._register_owned_timer(anatomy_idle_check, first_interval=0.05)
            anatomy_timer_pending[0] = True
        return entry[1]

    h.anatomy_guide_signature = anatomy_signature
    cls=h.NOSE_NORMAL_OT_detail_paint_session
    old=cls._validate_head_safety
    def safety(self,context,*,recover=False):
        settings=context.scene.nose_toon_normal_settings
        obj=getattr(self,'_session_target',None)
        key=token(obj,settings)
        if (getattr(self,'_stroke_active',False) and settings.target_mesh is obj
                and key is not None and key==getattr(self,'_perf28_safety_key',None)
                and not getattr(self,'_perf28_geometry_dirty',False)):
            status=h._normal_detail_head_safety_status_legacy(context.scene,settings,obj,
                h._normal_detail_view3d_areas(context.window),getattr(self,'_session_head_preview',None))
            if status.ok:return True
        result=old(self,context,recover=recover)
        if result:
            self._perf28_safety_key=token(obj,settings)
            self._perf28_geometry_dirty=False
        return result
    cls._validate_head_safety=safety
    old_handler=h.nose_normal_preview_depsgraph_handler
    @persistent
    def handler(scene,depsgraph):
        settings=getattr(scene,'nose_toon_normal_settings',None)
        obj=getattr(settings,'target_mesh',None)
        if obj is None:return old_handler(scene,depsgraph)
        geometry_changed=False
        light=getattr(settings,'shadow_preview_light_object',None)
        light_changed=False
        for update in depsgraph.updates:
            item=getattr(update.id,'original',update.id)
            if (item is obj or item is obj.data) and (
                    getattr(update,'is_updated_geometry',False) or getattr(update,'is_updated_transform',False)
                    or getattr(update,'is_updated_data',False)):
                geometry_changed=True
            if light is not None and (item is light or item is light.data) and (
                    getattr(update,'is_updated_geometry',False) or getattr(update,'is_updated_transform',False)
                    or getattr(update,'is_updated_data',False)):
                light_changed=True
        if geometry_changed:
            for record in h._normal_detail_paint_sessions.values():
                op=record.get('operator')
                if op is not None and getattr(op,'_scene',None) is scene:op._perf28_geometry_dirty=True
        # Image, UI and preview-material updates cannot change vertex-group
        # anatomy weights; avoid scanning them on every unrelated depsgraph event.
        if geometry_changed or light_changed:return old_handler(scene,depsgraph)
    handler.__name__='nose_normal_preview_depsgraph_handler'
    h.nose_normal_preview_depsgraph_handler=handler
