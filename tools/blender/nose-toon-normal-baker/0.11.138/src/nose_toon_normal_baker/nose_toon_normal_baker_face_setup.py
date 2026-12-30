"""Explicit face/other entry and four surface-point face calibration."""
import bpy
import blf
import gpu
from bpy.props import BoolProperty, StringProperty
from bpy_extras import view3d_utils
from gpu_extras.batch import batch_for_shader
from mathutils import Vector

HOST = None
KIND_KEY = 'nose_normal_target_kind'
_PICKING = None
POINTS = (('eye_a', '第一只眼睛中心'), ('eye_b', '另一只眼睛中心'),
          ('nose_tip', '鼻尖'), ('mouth', '嘴中心'))


def install(host):
    global HOST
    HOST = host


def _guides():
    from . import nose_toon_normal_baker_face_guides
    return nose_toon_normal_baker_face_guides


def _set_kind(obj, kind):
    obj[KIND_KEY] = kind
    source = HOST._paint_target.source_object(obj)
    if source is not None:
        source[KIND_KEY] = kind


def _prepare_face(context, obj, landmarks=None, redetect=False):
    """Retry only unused legacy helper atlases, keeping all original UV layers."""
    try:
        return _guides().prepare(obj, landmarks=landmarks, redetect=redetect)
    except _guides().FaceRecognitionError:
        raise
    except ValueError:
        from . import nose_toon_normal_baker_face_uv_recovery as recovery
        plan = recovery.recover(context, obj, landmarks=landmarks)
        if plan is None:
            raise
        # The target was bound before face preparation. Bind the new unused UV
        # before applying its curves, so the next preview cannot reset them.
        settings = context.scene.nose_toon_normal_settings
        if settings.target_mesh is obj:
            if HOST._multitarget_prepare_target(context, settings) is not obj:
                raise ValueError('恢复后的脸部绘制 UV 未能绑定到当前目标。')
        obj['nose_normal_paint_uv_status'] = '已恢复连续脸部绘制 UV，原 UV 与旧辅助 UV 已保留'
        return plan


def prepare_start(context, obj, target_kind):
    """Called after paint target / UV preparation, before workspace or GPU work."""
    if _PICKING is not None:
        raise ValueError('请先完成当前四点校准，或按 Esc 取消。')
    settings = context.scene.nose_toon_normal_settings
    if target_kind == 'OTHER':
        _set_kind(obj, 'OTHER')
        from . import nose_toon_normal_baker_common_guides as common
        # Archive the artist's visibility before RNA hide callbacks run.
        common.ensure_guides(HOST, context, settings, obj)
        settings.sdf_show_region_curve = False
        settings.sdf_show_profile_curve = False
        settings.normal_detail_mask_mode = 'WHOLE_HEAD'
        return True
    if not HOST._universal.is_universal(obj):
        # Native GFN contains authored curves and may be a half-head mesh.
        # Its existing anatomy must not be replaced by generic detection.
        _set_kind(obj, 'FACE')
        settings.sdf_show_region_curve = True
        settings.sdf_show_profile_curve = True
        context.scene['nose_normal_face_setup_status'] = 'GFN 原有脸部曲线已保留'
        return True
    try:
        plan = _prepare_face(context, obj)
    except ValueError as exc:
        recognition_failed = isinstance(exc, _guides().FaceRecognitionError)
        context.scene['nose_normal_face_setup_status'] = ('自动识别未通过：' if recognition_failed else '曲线定位未完成：') + str(exc)
        bpy.ops.nose_normal.face_setup_help('INVOKE_DEFAULT', target_name=obj.name,
            start_after=True, message=str(exc), recognition_failed=recognition_failed)
        return False
    _guides().apply(HOST, context, settings, obj, plan, replace=False)
    _set_kind(obj, 'FACE')
    settings.sdf_show_region_curve = True
    settings.sdf_show_profile_curve = True
    context.scene['nose_normal_face_setup_status'] = ('旧版区域已备份，按脸部重新定位'
        if plan.get('legacy_replacement') else '脸部已准备 · 保留已有曲线编辑')
    return True


class NOSE_NORMAL_OT_face_setup_help(bpy.types.Operator):
    bl_idname = 'nose_normal.face_setup_help'
    bl_label = '脸部准备未完成'
    bl_description = '说明自动识别或曲线定位的问题；需要时可主动选择手动校准'
    target_name: StringProperty(options={'HIDDEN'})
    message: StringProperty(options={'HIDDEN'})
    recognition_failed: BoolProperty(default=True, options={'HIDDEN'})
    start_after: BoolProperty(default=False, options={'HIDDEN'})
    replace: BoolProperty(default=False, options={'HIDDEN'})

    def invoke(self, context, event):
        return context.window_manager.invoke_props_dialog(self, width=460, confirm_text='关闭')

    def draw(self, context):
        import textwrap
        layout = self.layout
        layout.label(text='自动识别未通过' if self.recognition_failed else '曲线准备未完成', icon='INFO')
        for line in textwrap.wrap(self.message, width=34):
            layout.label(text=line)
        if self.recognition_failed:
            layout.separator()
            op = layout.operator('nose_normal.calibrate_face', text='手动校准眼睛、鼻尖和嘴部（可选）', icon='CURSOR')
            op.target_name = self.target_name
            op.start_after = self.start_after
            op.replace = self.replace
        else:
            layout.label(text='请先检查上方提示的表面或 UV 问题。')
            layout.label(text='重新点选五官不能修复 UV 岛或退化面。')

    def execute(self, context):
        return {'FINISHED'}


class NOSE_NORMAL_OT_calibrate_face(bpy.types.Operator):
    bl_idname = 'nose_normal.calibrate_face'
    bl_label = '四点校准脸部'
    bl_description = '依次点击两眼中心、鼻尖和嘴中心；完成后备份并重建脸部曲线，Esc 取消'
    bl_options = {'REGISTER', 'UNDO'}
    target_name: StringProperty(options={'HIDDEN'})
    start_after: BoolProperty(default=False, options={'HIDDEN'})
    replace: BoolProperty(default=False, options={'HIDDEN'})

    @classmethod
    def poll(cls, context):
        return HOST is not None and not HOST._active_normal_detail_paint_operator(context.window) and _PICKING is None

    def invoke(self, context, event):
        global _PICKING
        self._handle = None
        self._area = next((a for a in context.screen.areas if a.type == 'VIEW_3D'), None)
        self._obj = bpy.data.objects.get(self.target_name) if self.target_name else None
        if self._obj is None:
            try:
                self._obj = HOST.normal_detail_head_target(context, context.scene.nose_toon_normal_settings)
            except (ValueError, RuntimeError) as exc:
                self.report({'ERROR'}, str(exc))
                return {'CANCELLED'}
        if self._area is None or self._obj is None:
            self.report({'ERROR'}, '请在有三维视图的窗口中选择网格。')
            return {'CANCELLED'}
        self._region = next(r for r in self._area.regions if r.type == 'WINDOW')
        # Saved painting materials can be transparent or depend on a live GPU
        # preview that does not exist yet. Calibration needs visible geometry.
        self._shading = self._area.spaces.active.shading
        self._shading_type = self._shading.type
        self._shading.type = 'SOLID'
        self._previous_mode = context.object.mode if context.object is not None else 'OBJECT'
        if self._previous_mode != 'OBJECT':
            bpy.ops.object.mode_set(mode='OBJECT')
        self._hidden = (bool(self._obj.hide_viewport), bool(self._obj.hide_get()))
        self._obj.hide_viewport = False
        self._obj.hide_set(False)
        self._space = self._area.spaces.active
        self._local_member = self._obj.local_view_get(self._space) if self._space.local_view else None
        if self._local_member is not None:
            self._obj.local_view_set(self._space, True)
        self._points = []
        _PICKING = self
        self._handle = bpy.types.SpaceView3D.draw_handler_add(self._draw, (), 'WINDOW', 'POST_PIXEL')
        context.window_manager.modal_handler_add(self)
        self._prompt()
        return {'RUNNING_MODAL'}

    def _prompt(self):
        self._area.header_text_set('脸部校准 %d/4：点击%s · 中键旋转 · Backspace 上一步 · Esc 取消' % (len(self._points)+1, POINTS[len(self._points)][1]))
        self._area.tag_redraw()

    def _draw(self):
        if bpy.context.area != self._area or bpy.context.region != self._region:
            return
        rv3d = self._area.spaces.active.region_3d
        shader = gpu.shader.from_builtin('UNIFORM_COLOR')
        for index, point in enumerate(self._points):
            screen = view3d_utils.location_3d_to_region_2d(self._region, rv3d, self._obj.matrix_world @ Vector(point))
            if screen is None:
                continue
            x, y = screen
            coords = [(x-7,y),(x+7,y),(x,y-7),(x,y+7)]
            shader.bind(); shader.uniform_float('color', (.2,.8,1.,1.))
            batch_for_shader(shader, 'LINES', {'pos': coords}).draw(shader)
            blf.position(0,x+9,y+5,0); blf.size(0,14)
            blf.color(0,.2,.8,1.,1.); blf.draw(0,str(index+1))
        blf.position(0,24,48,0); blf.size(0,18); blf.color(0,1.,1.,1.,1.)
        blf.draw(0,'校准 %d/4 · 点击%s' % (len(self._points)+1, POINTS[min(len(self._points),3)][1]))

    def _pick(self, context, event):
        x, y = event.mouse_x-self._region.x, event.mouse_y-self._region.y
        if not (0 <= x < self._region.width and 0 <= y < self._region.height):
            return None
        rv3d = self._area.spaces.active.region_3d
        origin = view3d_utils.region_2d_to_origin_3d(self._region, rv3d, (x,y))
        direction = view3d_utils.region_2d_to_vector_3d(self._region, rv3d, (x,y))
        inverse = self._obj.matrix_world.inverted_safe()
        local_origin = inverse @ origin
        local_direction = (inverse.to_3x3() @ direction).normalized()
        hit, location, _normal, _face = self._obj.ray_cast(local_origin, local_direction, depsgraph=context.evaluated_depsgraph_get())
        return list(location) if hit else None

    def _cleanup(self):
        global _PICKING
        if self._handle is not None:
            bpy.types.SpaceView3D.draw_handler_remove(self._handle, 'WINDOW')
            self._handle = None
        if self._area:
            if getattr(self, '_shading', None) is not None:
                self._shading.type = self._shading_type
            if getattr(self, '_hidden', None) is not None:
                self._obj.hide_viewport = self._hidden[0]
                self._obj.hide_set(self._hidden[1])
            if getattr(self, '_local_member', None) is not None:
                self._obj.local_view_set(self._space, self._local_member)
            if getattr(self, '_previous_mode', 'OBJECT') != 'OBJECT':
                try:
                    bpy.ops.object.mode_set(mode=self._previous_mode)
                except RuntimeError:
                    pass
            self._area.header_text_set(None)
            self._area.tag_redraw()
        _PICKING = None

    def cancel(self, context):
        self._cleanup()

    def modal(self, context, event):
        if event.type in {'ESC', 'RIGHTMOUSE'} and event.value == 'PRESS':
            self._cleanup()
            self.report({'INFO'}, '已取消校准，曲线未修改。')
            return {'CANCELLED'}
        if event.type == 'BACK_SPACE' and event.value == 'PRESS':
            if self._points: self._points.pop()
            self._prompt()
            return {'RUNNING_MODAL'}
        if event.type == 'LEFTMOUSE' and event.value == 'PRESS':
            point = self._pick(context, event)
            if point is None:
                self.report({'WARNING'}, '请点击目标模型表面。')
                return {'RUNNING_MODAL'}
            self._points.append(point)
            if len(self._points) < 4:
                self._prompt()
                return {'RUNNING_MODAL'}
            landmarks = {item[0]: point for item, point in zip(POINTS, self._points)}
            landmarks['mode'] = 'MANUAL'
            try:
                plan = _prepare_face(context, self._obj, landmarks=landmarks, redetect=True)
                _guides().apply(HOST, context, context.scene.nose_toon_normal_settings, self._obj, plan, replace=True)
            except (ValueError, RuntimeError) as exc:
                self._points.pop()
                self._prompt()
                self.report({'WARNING'}, str(exc) + '；Backspace 可重选前面的点。')
                return {'RUNNING_MODAL'}
            _set_kind(self._obj, 'FACE')
            context.scene['nose_normal_face_setup_status'] = '四点校准完成'
            self._cleanup()
            if self.start_after:
                bpy.ops.nose_normal.detail_paint_session('INVOKE_DEFAULT', target_kind='FACE')
            self.report({'INFO'}, '脸部校准完成。')
            return {'FINISHED'}
        if event.type == 'LEFTMOUSE':
            return {'RUNNING_MODAL'}
        # View navigation remains available while choosing points.
        return {'PASS_THROUGH'}


class NOSE_NORMAL_OT_redetect_face(bpy.types.Operator):
    bl_idname = 'nose_normal.redetect_face'
    bl_label = '重新识别脸部'
    bl_description = '重新识别五官并重建曲线；现有曲线先备份，识别失败时提供可选手动校准'
    bl_options = {'REGISTER', 'UNDO'}

    @classmethod
    def poll(cls, context):
        return NOSE_NORMAL_OT_calibrate_face.poll(context)

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        try:
            obj = HOST.normal_detail_head_target(context, settings)
            if obj is None: raise ValueError('请选择网格模型。')
            try:
                plan = _prepare_face(context, obj, redetect=True)
            except ValueError as exc:
                return bpy.ops.nose_normal.face_setup_help('INVOKE_DEFAULT', target_name=obj.name,
                    replace=True, message=str(exc), recognition_failed=isinstance(exc, _guides().FaceRecognitionError))
            _guides().apply(HOST, context, settings, obj, plan, replace=True)
            _set_kind(obj, 'FACE')
        except (ValueError, RuntimeError) as exc:
            self.report({'ERROR'}, str(exc))
            return {'CANCELLED'}
        self.report({'INFO'}, '脸部已重新识别，原曲线已备份。')
        return {'FINISHED'}


def shutdown():
    if _PICKING is not None:
        _PICKING._cleanup()


CLASSES = (NOSE_NORMAL_OT_face_setup_help, NOSE_NORMAL_OT_calibrate_face, NOSE_NORMAL_OT_redetect_face)
