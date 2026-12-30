"""Artist-facing shadow reference sequence, alignment and cancellable generation.

Only the apply module writes paint data. This module owns native Blender UI,
file thumbnails and the lifetime of a single staged generation job.
"""
import json
import os
import re
import textwrap
import time

import bpy
import bpy.utils.previews
from bpy.props import (BoolProperty, CollectionProperty, EnumProperty,
                       FloatProperty, FloatVectorProperty, IntProperty,
                       PointerProperty, StringProperty)

HOST = None
_THUMBNAILS = None
_PREVIEWS = {}
_JOBS = []
_METRIC_LABELS = {
    'seconds': '生成耗时（秒）', 'elapsed_seconds': '生成耗时（秒）',
    'elapsed_s': '生成耗时（秒）', 'duration_seconds': '生成耗时（秒）',
    'mean_error': '变化区域·材质软化采样差异', 'mae': '平均亮暗差异',
    'hard_classification_mismatch_fraction': '硬阈值亮暗不一致比例',
    'native_field_softness': '当前材质阴影软化宽度',
    'actual_sample_count': '实际验证采样点',
    'mismatch_fraction': '亮暗不一致比例', 'mismatch_rate': '亮暗不一致比例',
    'conflict_fraction': '综合约束不一致', 'conflict_rate': '综合约束不一致',
    'observed_conflict_fraction': '原图不一致比例',
    'mirrored_conflict_fraction': '对称补全不一致',
    'coverage': '有效脸部覆盖比例', 'valid_pixels': '有效脸部像素',
    'fitted_pixels': '已拟合像素', 'sample_count': '拟合采样数量',
    'peak_memory_mb': '峰值内存（MB）', 'memory_mb': '内存（MB）',
    'frame_count': '参考图片数量', 'mean_agreement': '平均亮暗一致率',
    'face_pixels': '已拟合脸部像素', 'unconstrained_fraction': '缺少明暗变化的像素比例',
    'mapped_skin_pixels': '参考模型对应的皮肤像素',
    'constant_reference_pixels': '缺少亮暗变化的参考像素',
}


def natural_key(path):
    return tuple((0, int(s)) if s.isdigit() else (1, s.casefold())
                 for s in re.split(r'(\d+)', os.path.basename(path)))


def active(context):
    return HOST._active_normal_detail_paint_operator(context.window) if HOST and context.window else None


def settings(context):
    s = context.scene.nose_shadow_atlas
    # v0.11.132 temporarily forced IMAGE_ONLY.  If that migration left a
    # valid reference-model path in an existing scene, restore the intended
    # source-model workflow automatically; a truly pathless scene remains
    # available as IMAGE_ONLY.
    if (getattr(s, 'mapping_mode', None) == 'IMAGE_ONLY'
            and str(getattr(s, 'source_path', '')).strip()
            and os.path.isfile(bpy.path.abspath(s.source_path))):
        try:
            s.mapping_mode = 'SOURCE_MODEL'
        except (AttributeError, TypeError, ValueError):
            pass
    return s


def _invalidate_alignment(self, context):
    """A changed correspondence always requires a fresh, deliberate review."""
    scene = getattr(self, 'id_data', None)
    s = getattr(scene, 'nose_shadow_atlas', None)
    if s is not None:
        s.alignment_confirmed = False


def _preview_mode_changed(self, context):
    if not HOST or context is None:return
    paint=active(context)
    if paint is not None:
        for shadow in getattr(paint,'_live_shadow_sessions',{}).values():shadow.last_key=None
    # Rebuild result thumbnails lazily on the next property change so the
    # display mode can switch between diagnostic grey and hard black/white
    # without rerunning the atlas fit.
    payload = _PREVIEWS.get(_key(context), {})
    result = payload.get('result') if isinstance(payload, dict) else None
    if isinstance(result, dict):
        result['hard_preview'] = bool(getattr(settings(context), 'shadow_atlas_hard_preview', True))
        result.pop('frame_icons', None)
        result['icon'] = _preview_icon(result)
        result['frame_icons'] = _result_frame_icons(context, result, len(settings(context).frames))
    HOST.schedule_sdf_preview_refresh(context.scene,rebuild_patch=False,interactive=True)
    _redraw(context)


def _reference_points(context):
    points = _PREVIEWS.get(_key(context), {}).get('reference_landmarks', {})
    keys = ('left_eye', 'right_eye', 'nose', 'mouth')
    if not isinstance(points, dict) or not all(key in points for key in keys):
        return {}
    return points


def _copy_reference_points(context):
    points = _reference_points(context)
    if not points:
        return False
    s = settings(context)
    for key in ('left_eye', 'right_eye', 'nose', 'mouth'):
        setattr(s, key + '_reference', tuple(points[key]))
    return True


def _manual_reference_changed(self, context):
    if self.manual_reference:
        if not _copy_reference_points(context):
            self.status = '请在参考图中指定左右眼、鼻尖和嘴部位置，再更新对齐预览；当前坐标不是自动识别结果'
    _invalidate_alignment(self, context)


def options(context):
    s = settings(context)
    result = dict(mapping_mode=s.mapping_mode,
                source_path=bpy.path.abspath(s.source_path) if s.source_path else '',
                source_uv=s.source_uv.strip(),
                frames=[dict(path=bpy.path.abspath(f.path), angle_deg=f.angle_deg)
                        for f in s.frames], mirror=s.mirror,
                offset=tuple(s.offset), scale=tuple(s.scale),
                landmark_offsets=[tuple(s.left_eye_offset), tuple(s.right_eye_offset), tuple(s.nose_offset), tuple(s.mouth_offset)])
    if s.mapping_mode == 'IMAGE_ONLY' and s.manual_reference:
        result['manual_reference'] = True
        result['reference_landmarks'] = {key: tuple(getattr(s, key + '_reference'))
                                         for key in ('left_eye', 'right_eye', 'nose', 'mouth')}
    return result


def _file_stamp(path):
    """Replacing source inputs also invalidates a previously reviewed preview."""
    try:
        stat = os.stat(path)
        return [stat.st_size, stat.st_mtime_ns]
    except (OSError, ValueError):
        return None


def _require_source(context):
    s = settings(context)
    if s.mapping_mode != 'SOURCE_MODEL':
        return
    if not s.source_path:
        raise ValueError('请先在图片序列页选择与阴影图集对应的原模型 FBX')
    path = bpy.path.abspath(s.source_path)
    if not os.path.isfile(path):
        raise ValueError('找不到原模型文件，请重新选择 FBX')
    if os.path.splitext(path)[1].lower() != '.fbx':
        raise ValueError('请选择原模型的 FBX 文件')
    if not s.source_uv.strip():
        raise ValueError('请填写阴影图集对应的原模型 UV 名称')


def signature(context):
    op = active(context)
    obj = getattr(op, '_obj', None)
    session = getattr(op, '_gpu_session', None)
    inputs = options(context)
    files = [f['path'] for f in inputs['frames']]
    if inputs['mapping_mode'] == 'SOURCE_MODEL':
        files.append(inputs['source_path'])
    return json.dumps([inputs, [_file_stamp(path) for path in files], obj.name_full if obj else '',
                       getattr(session, 'width', 0), getattr(session, 'height', 0)], sort_keys=True)


def _key(context):
    return context.scene.as_pointer()


def _redraw(context, popup_region=None, window=None):
    window = window or context.window
    if window:
        for area in window.screen.areas:
            area.tag_redraw()
    # Popups live in a temporary region outside screen.areas. Redrawing the
    # 3D area alone leaves their imported file list and button states stale.
    region = popup_region or getattr(context, 'region_popup', None)
    if region is not None:
        try:
            region.tag_refresh_ui()
            region.tag_redraw()
        except (ReferenceError, RuntimeError):
            pass


def _refresh_file_parent(operator):
    window = getattr(operator, '_origin_window', None)
    region = getattr(operator, '_origin_popup', None)
    if window is None:
        return
    def refresh():
        try:
            if any(w == window for w in bpy.context.window_manager.windows):
                _redraw(bpy.context, popup_region=region, window=window)
        except (ReferenceError, RuntimeError):
            pass
        return None
    HOST._register_owned_timer(refresh, first_interval=.08)


def _thumbnail(path):
    global _THUMBNAILS
    if not os.path.isfile(path):
        return 0
    if _THUMBNAILS is None:
        _THUMBNAILS = bpy.utils.previews.new()
    key = os.path.abspath(path)
    if key not in _THUMBNAILS:
        try:
            _THUMBNAILS.load(key, path, 'IMAGE')
        except Exception:
            return 0
    return _THUMBNAILS[key].icon_id


def _preview_icon(payload):
    """Build a small persistent icon once; never read pixels in draw callbacks."""
    name = payload.get('image')
    image = bpy.data.images.get(name) if isinstance(name, str) else name
    if image is None:
        return 0
    import numpy as np
    width, height = tuple(image.size)
    if width < 1 or height < 1:
        return 0
    pixels = np.empty(width * height * image.channels, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(height, width, image.channels)
    ratio = min(1., 512. / max(width, height))
    w, h = max(1, round(width * ratio)), max(1, round(height * ratio))
    sampled = pixels[np.linspace(0, height - 1, h).astype(int)[:, None],
                     np.linspace(0, width - 1, w).astype(int)[None, :]]
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., :min(4, image.channels)] = sampled[..., :4]
    if payload.get('hard_preview', False):
        channels = min(3, image.channels)
        luminance = sampled[..., :channels].mean(axis=2)
        rgba[..., :3] = (luminance[..., None] >= .5).astype(np.float32)
        if image.channels >= 4:
            rgba[..., 3] = sampled[..., 3]
    preview = image.preview_ensure()
    preview.image_size = (w, h)
    preview.image_pixels_float = rgba.ravel()
    return preview.icon_id


def _result_frame_icons(context, payload, count):
    """Split the diagnostic contact sheet once into readable square UI tiles."""
    global _THUMBNAILS
    image = payload.get('image')
    image = bpy.data.images.get(image) if isinstance(image, str) else image
    if image is None or count < 1:
        return []
    import numpy as np
    width, height = tuple(image.size)
    if width % 3 or height % count:
        return []
    pixels = np.empty(width * height * image.channels, np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(height, width, image.channels)
    tile_w, tile_h = width // 3, height // count
    hard_preview = bool(payload.get('hard_preview', False))
    if _THUMBNAILS is None:
        _THUMBNAILS = bpy.utils.previews.new()
    output = []
    for index in range(count):
        row = []
        # Blender image buffers are bottom-up; the sheet's first frame is top.
        y = height - (index + 1) * tile_h
        for column in range(3):
            key = 'atlas-result:%s:%d:%d' % (_key(context), index, column)
            preview = _THUMBNAILS.get(key) or _THUMBNAILS.new(key)
            preview.image_size = (tile_w, tile_h)
            tile = pixels[y:y + tile_h, column * tile_w:(column + 1) * tile_w]
            rgba = np.ones((tile_h, tile_w, 4), np.float32)
            rgba[..., :min(image.channels, 4)] = tile[..., :4]
            # The first two result panels are the reference and exported
            # approximation.  Keep the third red-difference panel continuous
            # so small errors remain visible, while the two shadow panels read
            # as the requested pure black/white toon masks.
            if hard_preview and column < 2:
                channels = min(3, image.channels)
                luminance = tile[..., :channels].mean(axis=2)
                rgba[..., :3] = (luminance[..., None] >= .5).astype(np.float32)
                if image.channels >= 4:
                    rgba[..., 3] = tile[..., 3]
            preview.image_pixels_float = rgba.ravel()
            row.append(preview.icon_id)
        output.append(row)
    return output


class NoseShadowAtlasFrame(bpy.types.PropertyGroup):
    path: StringProperty(name='参考图', subtype='FILE_PATH', update=_invalidate_alignment)
    angle_deg: FloatProperty(name='灯光角度', default=0., min=0., max=180., precision=2, update=_invalidate_alignment)


class NoseShadowAtlasSettings(bpy.types.PropertyGroup):
    shadow_atlas_preview_mode: EnumProperty(name='阴影预览', items=[
        ('SDF_SHAPE', 'SDF 形状优先', '根据水平光向匹配左右 SDF，法线编辑推动阴影边界'),
        ('NORMAL', '法线预览', '只检查可导出法线产生的阴影近似')],
        default='SDF_SHAPE', update=_preview_mode_changed)
    shadow_atlas_hard_preview: BoolProperty(
        name='硬黑白预览',
        description='显示结果时将亮面固定为白色、阴影固定为黑色；不改变连续 SDF 材质与法线数据。',
        default=True,
        update=_preview_mode_changed,
    )
    frames: CollectionProperty(type=NoseShadowAtlasFrame)
    index: IntProperty(default=0, min=0)
    page: EnumProperty(items=[('SEQUENCE', '图片序列', ''), ('ALIGN', '脸部对齐', ''),
                              ('RESULT', '生成结果', '')], default='SEQUENCE')
    mapping_mode: EnumProperty(name='输入方式', items=[
        ('SOURCE_MODEL', '原模型 + 阴影图集', '推荐：按原模型的 UV 对应阴影，并映射到当前脸部'),
        ('IMAGE_ONLY', '仅阴影图集', '兼容旧流程：从图片建立脸部对应关系')],
        default='SOURCE_MODEL', update=_invalidate_alignment)
    # Keep the model path as a plain editable field so the old folder glyph is
    # not shown.  The adjacent text button opens the model picker explicitly.
    source_path: StringProperty(name='原模型 FBX', update=_invalidate_alignment)
    source_uv: StringProperty(name='贴图对应的 UV', default='map1', update=_invalidate_alignment)
    alignment_confirmed: BoolProperty(name='已核对图片与当前脸部的眼鼻、嘴部和脸颊位置', default=False, options={'SKIP_SAVE'})
    show_alignment_advanced: BoolProperty(name='高级对齐微调', default=False)
    manual_reference: BoolProperty(name='手动指定图片对应点', default=False, update=_manual_reference_changed)
    left_eye_reference: FloatVectorProperty(name='图片左眼', size=2, default=(0., 0.), min=0., max=1., precision=3, update=_invalidate_alignment)
    right_eye_reference: FloatVectorProperty(name='图片右眼', size=2, default=(0., 0.), min=0., max=1., precision=3, update=_invalidate_alignment)
    nose_reference: FloatVectorProperty(name='图片鼻部', size=2, default=(0., 0.), min=0., max=1., precision=3, update=_invalidate_alignment)
    mouth_reference: FloatVectorProperty(name='图片嘴部', size=2, default=(0., 0.), min=0., max=1., precision=3, update=_invalidate_alignment)
    mirror: BoolProperty(name='按脸部对称关系补全右侧灯光', default=True, update=_invalidate_alignment)
    offset: FloatVectorProperty(name='整体位置', size=2, default=(0., 0.), soft_min=-.5, soft_max=.5, precision=3, update=_invalidate_alignment)
    scale: FloatVectorProperty(name='整体缩放', size=2, default=(1., 1.), min=.05, soft_max=3., precision=3, update=_invalidate_alignment)
    left_eye_offset: FloatVectorProperty(name='画面左眼对应点', size=2, default=(0., 0.), soft_min=-.3, soft_max=.3, precision=3, update=_invalidate_alignment)
    right_eye_offset: FloatVectorProperty(name='画面右眼对应点', size=2, default=(0., 0.), soft_min=-.3, soft_max=.3, precision=3, update=_invalidate_alignment)
    nose_offset: FloatVectorProperty(name='鼻部对应点', size=2, default=(0., 0.), soft_min=-.3, soft_max=.3, precision=3, update=_invalidate_alignment)
    mouth_offset: FloatVectorProperty(name='嘴部对应点', size=2, default=(0., 0.), soft_min=-.3, soft_max=.3, precision=3, update=_invalidate_alignment)
    # The source-model fields remain visible for the recommended UV-matched
    # workflow; IMAGE_ONLY is still available as a legacy fallback.
    show_alignment_preview: BoolProperty(name='显示对齐预览', default=True)
    alignment_preview_scale: FloatProperty(name='预览缩放', default=10., min=4., max=20., precision=1)
    status: StringProperty(default='选择原模型，并导入与它的 UV 对应的阴影图集')
    progress: FloatProperty(default=0., min=0., max=1., subtype='FACTOR')
    busy: BoolProperty(default=False, options={'SKIP_SAVE'})
    result_index: IntProperty(default=0, min=0, max=30)
    show_angle_errors: BoolProperty(name='全部角度差异', default=False)


class NOSE_NORMAL_UL_shadow_atlas_frames(bpy.types.UIList):
    def draw_item(self, context, layout, data, item, icon, active_data, active_propname, index=0):
        row = layout.row(align=True)
        icon_value = _thumbnail(bpy.path.abspath(item.path))
        row.label(text='%02d  %s' % (index + 1, os.path.basename(item.path)),
                  icon_value=icon_value)
        row.prop(item, 'angle_deg', text='°')


def _lines(layout, text, icon='NONE'):
    for i, line in enumerate(textwrap.wrap(str(text), width=48) or ['']):
        layout.label(text=line, icon=icon if i == 0 else 'NONE')


def smooth_tool_selected(context):
    return (not context.scene.get('nose_normal_groom_active', False)
            and context.scene.nose_toon_normal_settings.normal_detail_brush_mode == 'SHADOW_SMOOTH')


def draw_smooth_tool(layout, context):
    selected = smooth_tool_selected(context)
    row = layout.row(align=True)
    row.operator('nose_normal.shadow_atlas_smooth_tool',
                 text='顺滑 SDF 阴影 · 已选中' if selected else '顺滑 SDF 阴影（减少碎块）',
                 icon='CHECKMARK' if selected else 'MOD_SMOOTH', depress=selected)
    if selected:
        layout.label(text='在模型上拖动以顺滑边界；Ctrl Z 撤销笔划', icon='INFO')


def draw_settings(layout, context):
    s = settings(context)
    layout.label(text='阴影图集 → SDF 材质 + 可绘制法线', icon='NORMALS_FACE')
    layout.prop(s, 'page', expand=True)
    layout.separator()
    body = layout.column()
    body.enabled = not s.busy
    def vector_row(layout, prop, label):
        row = layout.row(align=True)
        row.label(text=label)
        row.prop(s, prop, index=0, text='X')
        row.prop(s, prop, index=1, text='Y')
    if s.page == 'SEQUENCE':
        body.prop(s, 'mapping_mode', expand=True)
        if s.mapping_mode == 'SOURCE_MODEL':
            source = body.box()
            source.label(text='这组阴影图的原模型', icon='MESH_DATA')
            row = source.row(align=True)
            row.prop(s, 'source_path', text='原模型 FBX')
            row.operator_context = 'INVOKE_DEFAULT'
            row.operator('nose_normal.shadow_atlas_source', text='选择参考模型', icon='MESH_DATA')
            source.prop(s, 'source_uv', text='原模型 UV')
            source.label(text='填写阴影贴图所使用的 UV 名称，例如 map1')
            if not s.source_path:
                source.label(text='请先选择参考模型 FBX', icon='INFO')
            elif not os.path.isfile(bpy.path.abspath(s.source_path)):
                source.label(text='参考模型文件不存在，请重新选择', icon='ERROR')
        else:
            body.label(text='仅阴影图集：在脸部对齐页核对图片对应位置', icon='IMAGE_DATA')
        row = body.row(align=True)
        row.operator_context = 'INVOKE_DEFAULT'
        row.operator('nose_normal.shadow_atlas_import', text='导入图集', icon='FILE_FOLDER')
        row.operator('nose_normal.shadow_atlas_frame_action', text='均分 0°—180°', icon='DRIVER_ROTATIONAL_DIFFERENCE').action = 'ANGLES'
        row = body.row()
        row.template_list('NOSE_NORMAL_UL_shadow_atlas_frames', '', s, 'frames', s, 'index', rows=6)
        col = row.column(align=True)
        for action, icon in [('UP', 'TRIA_UP'), ('DOWN', 'TRIA_DOWN'), ('REMOVE', 'X')]:
            col.operator('nose_normal.shadow_atlas_frame_action', text='', icon=icon).action = action
        body.label(text='0° 正面 → 90° 画面左侧 → 180° 背后', icon='LIGHT_SUN')
        body.label(text='均分仅为初始角度，请按制作图集时的实际光照调整')
        body.label(text='白色：亮面  ·  黑色：阴影  ·  灰色：边缘过渡')
        body.prop(s, 'mirror')
        body.label(text='排序：文件名自然顺序；可以调整顺序与每张角度')
        body.label(text='支持 3—31 张相同尺寸的参考图')
        if s.frames:
            frame = s.frames[min(s.index, len(s.frames) - 1)]
            icon = _thumbnail(bpy.path.abspath(frame.path))
            if icon:
                body.template_icon(icon_value=icon, scale=7.)
    elif s.page == 'ALIGN':
        body.label(text=('原模型阴影 → 当前脸部' if s.mapping_mode == 'SOURCE_MODEL'
                         else '阴影参考图 → 当前脸部'), icon='NORMALS_FACE')
        body.label(text='整组图片共用一套脸部对应关系；生成后可继续绘制')
        if s.mapping_mode == 'SOURCE_MODEL':
            body.label(text='原模型：%s · UV：%s' %
                       (os.path.basename(s.source_path) or '未选择', s.source_uv or '未填写'),
                       icon='MESH_DATA')
        controls = body.row(align=True)
        controls.operator('nose_normal.shadow_atlas_preview_control',
                          text=('隐藏预览' if s.show_alignment_preview else '显示预览'),
                          icon=('HIDE_ON' if s.show_alignment_preview else 'HIDE_OFF')).action = 'TOGGLE'
        if s.show_alignment_preview:
            controls.operator('nose_normal.shadow_atlas_preview_control', text='', icon='REMOVE').action = 'ZOOM_OUT'
            controls.prop(s, 'alignment_preview_scale', text='缩放', slider=True)
            controls.operator('nose_normal.shadow_atlas_preview_control', text='', icon='ADD').action = 'ZOOM_IN'
            controls.operator('nose_normal.shadow_atlas_preview_control', text='重置', icon='LOOP_BACK').action = 'RESET'
        payload = _PREVIEWS.get(_key(context), {})
        panels = payload.get('panels', [])
        if not s.show_alignment_preview:
            body.label(text='对齐预览已隐藏；点击“显示预览”恢复', icon='HIDE_ON')
        elif panels and any(panel.get('icon') for panel in panels):
            row = body.row(align=True)
            for index, panel in enumerate(panels):
                col = row.column(align=True)
                col.label(text=panel.get('title') or ('参考图对应位置', '当前脸部')[min(index, 1)])
                if panel.get('icon'):
                    col.template_icon(icon_value=panel['icon'], scale=s.alignment_preview_scale)
        elif payload.get('icon'):
            body.template_icon(icon_value=payload['icon'], scale=s.alignment_preview_scale)
        elif s.frames:
            selected = min(s.index, len(s.frames) - 1)
            frame = s.frames[selected]
            row = body.row(align=True)
            row.operator('nose_normal.shadow_atlas_frame_action', text='', icon='TRIA_LEFT').action = 'REFERENCE_PREV'
            row.label(text='参考图 %d / %d · %s' % (selected + 1, len(s.frames), os.path.basename(frame.path)))
            row.operator('nose_normal.shadow_atlas_frame_action', text='', icon='TRIA_RIGHT').action = 'REFERENCE_NEXT'
            icon = _thumbnail(bpy.path.abspath(frame.path))
            if icon and s.show_alignment_preview:
                body.template_icon(icon_value=icon, scale=s.alignment_preview_scale)
            body.label(text='尚未建立对应关系；图片仅供定位，不代表已对齐', icon='INFO')
        if payload.get('status'):
            _lines(body, payload['status'])
        if payload.get('warning'):
            _lines(body, payload['warning'], 'INFO')
        advanced = body.box()
        advanced.prop(s, 'show_alignment_advanced', icon='TRIA_DOWN' if s.show_alignment_advanced else 'TRIA_RIGHT', emboss=False)
        if s.show_alignment_advanced:
            advanced.label(text='整体位置与缩放')
            vector_row(advanced, 'offset', '位置')
            vector_row(advanced, 'scale', '缩放')
            advanced.label(text='对应点微调 · X 向右 / Y 向下')
            for key, label in (('left_eye', '左眼 · 紫色'), ('right_eye', '右眼 · 青色'),
                               ('nose', '鼻部 · 橙色'), ('mouth', '嘴部 · 绿色')):
                vector_row(advanced, key + '_offset', label)
            if s.mapping_mode == 'IMAGE_ONLY':
                advanced.prop(s, 'manual_reference')
            if s.mapping_mode == 'IMAGE_ONLY' and s.manual_reference:
                advanced.label(text='图片坐标 0—1；原点在左上角。请检查标记位置', icon='INFO')
                copy = advanced.row()
                copy.enabled = bool(_reference_points(context))
                copy.operator('nose_normal.shadow_atlas_frame_action', text='复制当前图片候选点', icon='DUPLICATE').action = 'COPY_ANCHORS'
                if not _reference_points(context):
                    advanced.label(text='未识别对应点：请自行填写四个位置，再更新预览', icon='INFO')
                for key, label in (('left_eye', '图片左眼'), ('right_eye', '图片右眼'),
                                   ('nose', '图片鼻部'), ('mouth', '图片嘴部')):
                    vector_row(advanced, key + '_reference', label)
            advanced.operator('nose_normal.shadow_atlas_frame_action', text='重置脸部微调', icon='LOOP_BACK').action = 'RESET'
        if payload.get('signature') != signature(context):
            body.label(text='设置已改变，请更新对齐预览', icon='FILE_REFRESH')
        body.operator('nose_normal.shadow_atlas_preview', text='更新对齐预览', icon='FILE_REFRESH')
        confirmation = body.column()
        confirmation.enabled = payload.get('signature') == signature(context) and bool(payload.get('alignment_valid'))
        confirmation.prop(s, 'alignment_confirmed')
        if not s.alignment_confirmed:
            body.label(text='预览核对后勾选，才可生成；未对应区域保留原法线', icon='INFO')
    else:
        body.prop(s,'shadow_atlas_preview_mode',expand=True)
        body.prop(s, 'shadow_atlas_hard_preview', text='硬黑白预览')
        body.label(text='SDF：保留图集形状；法线：检查单张贴图近似')
        body.label(text='切换预览不改变法线画布或导出内容')
        draw_smooth_tool(body, context)
        controls = body.row(align=True)
        controls.operator('nose_normal.shadow_atlas_preview_control',
                          text=('隐藏预览' if s.show_alignment_preview else '显示预览'),
                          icon=('HIDE_ON' if s.show_alignment_preview else 'HIDE_OFF')).action = 'TOGGLE'
        if s.show_alignment_preview:
            controls.operator('nose_normal.shadow_atlas_preview_control', text='', icon='REMOVE').action = 'ZOOM_OUT'
            controls.prop(s, 'alignment_preview_scale', text='缩放', slider=True)
            controls.operator('nose_normal.shadow_atlas_preview_control', text='', icon='ADD').action = 'ZOOM_IN'
            controls.operator('nose_normal.shadow_atlas_preview_control', text='重置', icon='LOOP_BACK').action = 'RESET'
        payload = _PREVIEWS.get(_key(context), {})
        result = payload.get('result', {})
        tiles = result.get('frame_icons', [])
        if tiles and s.show_alignment_preview:
            selected = min(s.result_index, len(tiles) - 1)
            row = body.row(align=True)
            row.operator('nose_normal.shadow_atlas_frame_action', text='', icon='TRIA_LEFT').action = 'RESULT_PREV'
            angles = result.get('frame_angles', [])
            row.label(text='第 %d / %d 张 · %.1f°' % (selected + 1, len(tiles), angles[selected]))
            row.operator('nose_normal.shadow_atlas_frame_action', text='', icon='TRIA_RIGHT').action = 'RESULT_NEXT'
            body.operator('nose_normal.shadow_atlas_preview_angle', text='在模型查看此角度', icon='LIGHT_SUN')
            row = body.row(align=True)
            for title, icon in zip(('参考阴影', '导出法线近似', '法线差异 · 红色'), tiles[selected]):
                col = row.column(align=True)
                col.label(text=title)
                col.template_icon(icon_value=icon, scale=s.alignment_preview_scale)
            body.label(text='灰色：脸部之外或未采样区域')
        elif result.get('icon') and s.show_alignment_preview:
            body.template_icon(icon_value=result['icon'], scale=s.alignment_preview_scale)
        if result:
            body.label(text='以下数值只衡量法线近似；SDF 材质请在模型上检查', icon='INFO')
            _lines(body, result.get('status', '已生成；可继续绘制，Ctrl Z 撤销'), 'CHECKMARK')
            for key, value in result.get('metrics', {}).items():
                if isinstance(value, (int, float, str)):
                    title = _METRIC_LABELS.get(key)
                    if title is None and any(ord(c) > 127 for c in key):
                        title = key
                    if title:
                        fraction = key.endswith(('_fraction', '_rate')) or key in {'mean_error', 'mae', 'coverage', 'mean_agreement'}
                        display = ('%.2f%%' % (value * 100.) if fraction else '%.4g' % value) if isinstance(value, float) else str(value)
                        body.label(text='%s：%s' % (title, display))
            per_angle = result.get('metrics', {}).get('per_angle_error', [])
            if per_angle:
                box = body.box()
                box.prop(s, 'show_angle_errors', text='全部角度 · 材质软化采样差异', icon='TRIA_DOWN' if s.show_angle_errors else 'TRIA_RIGHT', emboss=False)
                if s.show_angle_errors:
                    for frame, error in zip(s.frames, per_angle):
                        box.label(text='%.1f°  ·  %.2f%%' % (frame.angle_deg, float(error) * 100.))
            if result.get('warning'):
                _lines(body, result['warning'], 'INFO')
        else:
            _lines(body, '先导入图集并检查对齐，再生成。生成结果实际写入法线，可继续细修与导出。')
        _lines(body, '按脸部水平方向转光；光源上下移动不改变阴影。SDF 材质保留固定亮暗区域，角度之间连续过渡。')
        _lines(body, '前后两个端角共用原图，保证整圈连接。近全白起角的阴影连续淡入，全黑终角的亮区连续淡出；中间角度按距离场过渡。单独导出法线只保留近似，完整 SDF 效果依赖图集材质。')
        paint = active(context)
        obj = getattr(paint, '_obj', None)
        if obj is not None and obj.get('nose_normal_shadow_atlas_active', False):
            try:
                saved = json.loads(obj.get('nose_normal_shadow_atlas_source', '{}'))
            except (ValueError, TypeError):
                saved = {}
            material_metrics=saved.get('material_source_metrics',{})
            continuous=saved.get('material',{}).get('continuous_chart',{}).get('schema') in {
                'GEOMETRIC_XY_CONTINUOUS_SHADOW_CHART_V4', 'GEOMETRIC_XY_CONTINUOUS_SHADOW_CHART_V5'}
            cleanup_ready=continuous or (isinstance(material_metrics,dict)
                           and material_metrics.get('artifact_filter')=='BOUNDARY_SMALL_COMPONENTS'
                           and material_metrics.get('detached_component_filter')=='SMALL_VALID_CHART_COMPONENTS'
                           and int(material_metrics.get('detached_component_threshold',0))>=128)
            if saved.get('light_policy') != 'FACE_HORIZONTAL_ONLY' or not saved.get('material') or not cleanup_ready:
                _lines(body, '当前是旧版图集结果，请使用“原模型 + 阴影图集”重新生成，以启用连续脸部 SDF 材质。', 'ERROR')
            elif continuous:
                _lines(body, '已启用连续脸部图集：额头和脸颊使用同一阴影场，保留主要鼻侧亮面。', 'CHECKMARK')
            else:
                _lines(body, '当前仍是旧版 UV 取样图集。请使用“原模型 + 阴影图集”重新生成，额头和脸颊才会改用连续阴影场。', 'ERROR')
        if obj is not None and obj.get('nose_normal_shadow_atlas_layers_backup'):
            body.operator('nose_normal.shadow_atlas_restore_layers', text='恢复原叠加层', icon='LOOP_BACK')
        # Select the existing surface-aware shadow smoothing brush.  This is a
        # local editable normal operation; it leaves the authored SDF atlas
        # shape untouched and lets the artist remove small boundary fragments
        # only where they are visible.
        body.label(text='先开始法线细修；点击后在模型上拖过碎块区域', icon='INFO')
    layout.separator()
    displayed = _PREVIEWS.get(_key(context), {})
    displayed_status = displayed.get('result', {}).get('status') if s.page == 'RESULT' else displayed.get('status') if s.page == 'ALIGN' else None
    if s.status != displayed_status or s.busy:
        _lines(layout, s.status)
    if s.busy:
        layout.progress(factor=s.progress, type='BAR', text='生成中 · Esc 取消')
    else:
        row = layout.row()
        payload = _PREVIEWS.get(_key(context), {})
        source_ready = (s.mapping_mode != 'SOURCE_MODEL' or
                        (bool(s.source_path) and os.path.isfile(bpy.path.abspath(s.source_path))
                         and bool(s.source_uv.strip())))
        row.enabled = (source_ready and len(s.frames) >= 3 and s.alignment_confirmed
                       and bool(payload.get('alignment_valid'))
                       and payload.get('signature') == signature(context))
        row.operator_context = 'INVOKE_DEFAULT'
        row.operator('nose_normal.shadow_atlas_generate', text='生成 SDF 材质与法线', icon='NORMALS_FACE')
        layout.label(text='生成后切换水平预览光；不拟合上下照明', icon='LIGHT_SUN')
        layout.label(text='图集优先 · 暂停旧叠加效果 · Ctrl Z 可恢复', icon='INFO')


class NOSE_NORMAL_OT_shadow_atlas_config(bpy.types.Operator):
    bl_idname = 'nose_normal.shadow_atlas_config'
    bl_label = '阴影图集材质与法线'
    bl_description = '使用原模型与水平阴影图，生成保留 SDF 形状的材质及可编辑法线'

    @classmethod
    def poll(cls, context):
        return active(context) is not None

    def invoke(self, context, event):
        return context.window_manager.invoke_popup(self, width=620)

    def execute(self, context):
        return {'FINISHED'}

    def draw(self, context):
        draw_settings(self.layout, context)


class NOSE_NORMAL_OT_shadow_atlas_source(bpy.types.Operator):
    bl_idname = 'nose_normal.shadow_atlas_source'
    bl_label = '选择阴影图集对应的原模型'
    bl_description = '选择制作阴影图集时使用的 FBX 原模型'
    filepath: StringProperty(subtype='FILE_PATH')
    filter_glob: StringProperty(default='*.fbx', options={'HIDDEN'})

    @classmethod
    def poll(cls, context):
        return active(context) is not None and not settings(context).busy

    def invoke(self, context, event):
        self._origin_window = context.window
        self._origin_popup = getattr(context, 'region_popup', None)
        self.filepath = settings(context).source_path
        context.window_manager.fileselect_add(self)
        return {'RUNNING_MODAL'}

    def execute(self, context):
        path = bpy.path.abspath(self.filepath)
        if not os.path.isfile(path) or os.path.splitext(path)[1].lower() != '.fbx':
            self.report({'ERROR'}, '请选择有效的原模型 FBX 文件')
            return {'CANCELLED'}
        s = settings(context)
        s.source_path = path
        s.alignment_confirmed = False
        s.status = '已选择原模型；请核对阴影贴图对应的 UV 名称'
        s.page = 'SEQUENCE'
        _PREVIEWS.pop(_key(context), None)
        _refresh_file_parent(self)
        return {'FINISHED'}

    def cancel(self, context):
        _refresh_file_parent(self)


class NOSE_NORMAL_OT_shadow_atlas_import(bpy.types.Operator):
    bl_idname = 'nose_normal.shadow_atlas_import'
    bl_label = '导入阴影图集'
    directory: StringProperty(subtype='DIR_PATH')
    files: CollectionProperty(type=bpy.types.OperatorFileListElement)
    filter_glob: StringProperty(default='*.png;*.jpg;*.jpeg;*.tif;*.tiff;*.tga;*.bmp;*.exr', options={'HIDDEN'})

    @classmethod
    def poll(cls, context):
        return active(context) is not None and not settings(context).busy

    def invoke(self, context, event):
        self._origin_window = context.window
        self._origin_popup = getattr(context, 'region_popup', None)
        context.window_manager.fileselect_add(self)
        return {'RUNNING_MODAL'}

    def execute(self, context):
        paths = sorted({os.path.join(self.directory, f.name) for f in self.files}, key=natural_key)
        if not 3 <= len(paths) <= 31 or not all(os.path.isfile(path) for path in paths):
            self.report({'ERROR'}, '请选择 3 至 31 张有效的阴影图片')
            return {'CANCELLED'}
        s = settings(context)
        s.frames.clear()
        for i, path in enumerate(paths):
            frame = s.frames.add()
            frame.path = path
            frame.angle_deg = i * 180. / (len(paths) - 1)
        s.index = 0
        s.manual_reference = False
        s.offset = (0., 0.)
        s.scale = (1., 1.)
        s.left_eye_offset = s.right_eye_offset = s.nose_offset = s.mouth_offset = (0., 0.)
        s.left_eye_reference = s.right_eye_reference = s.nose_reference = s.mouth_reference = (0., 0.)
        s.alignment_confirmed = False
        s.status = '已导入 %d 张；检查顺序后进入脸部对齐' % len(paths)
        s.page = 'SEQUENCE'
        _PREVIEWS.pop(_key(context), None)
        _refresh_file_parent(self)
        return {'FINISHED'}

    def cancel(self, context):
        _refresh_file_parent(self)


class NOSE_NORMAL_OT_shadow_atlas_preview_control(bpy.types.Operator):
    """Show/hide atlas previews and adjust their UI size without touching data."""
    bl_idname = 'nose_normal.shadow_atlas_preview_control'
    bl_label = '对齐预览显示控制'
    action: EnumProperty(items=[
        ('TOGGLE', '显示/隐藏', ''), ('ZOOM_IN', '放大', ''),
        ('ZOOM_OUT', '缩小', ''), ('RESET', '重置', '')])

    def execute(self, context):
        s = settings(context)
        if self.action == 'TOGGLE':
            s.show_alignment_preview = not s.show_alignment_preview
        elif self.action == 'ZOOM_IN':
            s.alignment_preview_scale = min(20., float(s.alignment_preview_scale) + 1.)
        elif self.action == 'ZOOM_OUT':
            s.alignment_preview_scale = max(4., float(s.alignment_preview_scale) - 1.)
        elif self.action == 'RESET':
            s.show_alignment_preview = True
            s.alignment_preview_scale = 10.
        _redraw(context)
        return {'FINISHED'}


class NOSE_NORMAL_OT_shadow_atlas_frame_action(bpy.types.Operator):
    bl_idname = 'nose_normal.shadow_atlas_frame_action'
    bl_label = '调整阴影图集'
    action: EnumProperty(items=[(k, k, '') for k in ('UP', 'DOWN', 'REMOVE', 'ANGLES', 'RESET', 'COPY_ANCHORS', 'RESULT_PREV', 'RESULT_NEXT', 'REFERENCE_PREV', 'REFERENCE_NEXT')])

    def execute(self, context):
        s = settings(context)
        if s.busy:
            return {'CANCELLED'}
        n = len(s.frames)
        idx = min(s.index, max(0, n - 1))
        if self.action not in {'RESULT_PREV', 'RESULT_NEXT', 'REFERENCE_PREV', 'REFERENCE_NEXT'}:
            s.alignment_confirmed = False
        if self.action in {'REFERENCE_PREV', 'REFERENCE_NEXT'}:
            s.index = max(0, min(max(0, n - 1), idx + (-1 if self.action == 'REFERENCE_PREV' else 1)))
        elif self.action in {'RESULT_PREV', 'RESULT_NEXT'}:
            count = len(_PREVIEWS.get(_key(context), {}).get('result', {}).get('frame_icons', []))
            s.result_index = max(0, min(max(0, count - 1), s.result_index + (-1 if self.action == 'RESULT_PREV' else 1)))
        elif self.action == 'COPY_ANCHORS':
            if not _copy_reference_points(context):
                self.report({'WARNING'}, '请先更新对齐预览，获取图片对应点候选位置')
                return {'CANCELLED'}
        elif self.action == 'RESET':
            s.offset = (0., 0.)
            s.scale = (1., 1.)
            s.left_eye_offset = s.right_eye_offset = s.nose_offset = s.mouth_offset = (0., 0.)
            s.manual_reference = False
        elif self.action == 'ANGLES' and n > 1:
            for i, f in enumerate(s.frames):
                f.angle_deg = i * 180. / (n - 1)
        elif self.action == 'REMOVE' and n:
            s.frames.remove(idx)
            s.index = min(idx, max(0, n - 2))
        elif self.action in {'UP', 'DOWN'} and n:
            new = max(0, min(n - 1, idx + (-1 if self.action == 'UP' else 1)))
            # Angles describe the slots: moving pictures must change their
            # lighting assignment, rather than just reorder labelled pairs.
            angles = [f.angle_deg for f in s.frames]
            s.frames.move(idx, new)
            for f, angle in zip(s.frames, angles):
                f.angle_deg = angle
            s.index = new
        return {'FINISHED'}


class NOSE_NORMAL_OT_shadow_atlas_preview(bpy.types.Operator):
    bl_idname = 'nose_normal.shadow_atlas_preview'
    bl_label = '更新脸部对齐预览'

    def execute(self, context):
        if settings(context).busy:
            return {'CANCELLED'}
        settings(context).alignment_confirmed = False
        _PREVIEWS.pop(_key(context), None)
        try:
            _require_source(context)
            payload = dict(HOST._shadow_atlas_apply.prepare_preview(context, options(context)))
            payload['icon'] = _preview_icon(payload)
            payload['panels'] = [dict(panel, icon=_preview_icon(panel)) for panel in payload.get('panels', [])]
            payload['signature'] = signature(context)
            _PREVIEWS[_key(context)] = payload
            s = settings(context)
            s.status = payload.get('status', '已生成对齐预览；请检查对应位置')
            s.page = 'ALIGN'
        except Exception as exc:
            s = settings(context)
            s.status = '预览失败：' + str(exc)
            s.page = 'ALIGN'
            s.show_alignment_advanced = True
            self.report({'ERROR'}, str(exc))
            return {'CANCELLED'}
        _redraw(context)
        return {'FINISHED'}


class NOSE_NORMAL_OT_shadow_atlas_generate(bpy.types.Operator):
    bl_idname = 'nose_normal.shadow_atlas_generate'
    bl_label = '生成阴影图集法线'
    bl_description = '按当前对齐生成法线；Esc 取消，完成后可 Ctrl Z 撤销'

    @classmethod
    def poll(cls, context):
        return active(context) is not None and not settings(context).busy

    def _start(self, context):
        s = settings(context)
        _require_source(context)
        if len(s.frames) < 3:
            raise ValueError('请至少导入三张同布局的阴影参考图')
        if _PREVIEWS.get(_key(context), {}).get('signature') != signature(context):
            raise ValueError('请先更新并检查脸部对齐预览')
        if not _PREVIEWS.get(_key(context), {}).get('alignment_valid'):
            raise ValueError('图片与当前脸部的对应关系未建立，请检查对齐预览')
        if not s.alignment_confirmed:
            raise ValueError('请先核对图片与当前脸部的眼鼻、嘴部和脸颊位置，并勾选确认')
        self._paint = active(context)
        self._scene = context.scene
        self._wm = context.window_manager
        self._window = context.window
        self._area = context.area
        self._popup_region = getattr(context, 'region_popup', None)
        self._iterator = iter(HOST._shadow_atlas_apply.generate_steps(context, options(context)))
        self._timer = None
        self._next_step_time = 0.
        self._result = None
        self._paint._shadow_atlas_busy = True
        s.busy = True
        s.progress = 0.
        s.status = '准备生成 · Esc 取消'
        self._wm.progress_begin(0, 100)
        if self._area:
            self._area.header_text_set(s.status)
        _JOBS.append(self)

    def _finish(self, context, message=None):
        if getattr(self, '_timer', None) is not None:
            self._wm.event_timer_remove(self._timer)
            self._timer = None
        iterator = getattr(self, '_iterator', None)
        close_error = None
        if iterator is not None:
            close = getattr(iterator, 'close', None)
            try:
                if close:
                    close()
            except Exception as exc:
                close_error = exc
            finally:
                self._iterator = None
                if getattr(self, '_paint', None) is not None:
                    self._paint._shadow_atlas_busy = False
                if getattr(self, '_scene', None) is not None:
                    self._scene.nose_shadow_atlas.busy = False
        if getattr(self, '_paint', None) is not None:
            self._paint._shadow_atlas_busy = False
        if getattr(self, '_scene', None) is not None:
            self._scene.nose_shadow_atlas.busy = False
            if message:
                self._scene.nose_shadow_atlas.status = message
        if self in _JOBS:
            _JOBS.remove(self)
        if getattr(self, '_wm', None) is not None:
            self._wm.progress_end()
        if getattr(self, '_area', None) is not None:
            try:
                self._area.header_text_set(None)
            except ReferenceError:
                pass
        if context:
            _redraw(context, popup_region=getattr(self, '_popup_region', None))
        if close_error is not None:
            raise close_error

    def _step(self, context):
        try:
            progress = next(self._iterator)
        except StopIteration:
            if self._result is None:
                raise RuntimeError('生成流程没有返回已提交结果')
            self._finish(context)
            return {'FINISHED'}
        # The iterator's final result is proof of commit. Record it before any
        # optional progress/thumbnail UI so a redraw failure cannot turn a
        # successful paint transaction into an apparent cancellation.
        if 'result' in progress:
            self._result = dict(progress['result'])
        s = settings(context)
        s.progress = float(progress.get('progress', s.progress))
        s.status = progress.get('message', s.status)
        self._wm.progress_update(s.progress * 100.)
        if self._area:
            self._area.header_text_set('%s · %.0f%% · Esc 取消' % (s.status, s.progress * 100.))
        if 'result' in progress:
            result = self._result
            # Paint data has already committed at this point. Failure to
            # allocate a UI thumbnail must not report a failed transaction.
            try:
                result['hard_preview'] = bool(getattr(s, 'shadow_atlas_hard_preview', True))
                result['icon'] = _preview_icon(result)
                result['frame_icons'] = _result_frame_icons(context, result, len(s.frames))
                result['frame_angles'] = [f.angle_deg for f in s.frames]
                s.result_index = len(s.frames) // 2
            except Exception as exc:
                result['icon'] = 0
                result['warning'] = str(result.get('warning', '')) + '；结果缩略图不可用：' + str(exc)
            _PREVIEWS.setdefault(_key(context), {})['result'] = result
            self._result = result
            s.status = result.get('status', '法线已生成；可继续绘制，Ctrl Z 撤销')
            s.progress = 1.
            s.page = 'RESULT'
        _redraw(context, popup_region=getattr(self, '_popup_region', None))
        if self._result is not None:
            self._finish(context)
            return {'FINISHED'}
        return {'RUNNING_MODAL'}

    def invoke(self, context, event):
        try:
            self._start(context)
            self._timer = context.window_manager.event_timer_add(.025, window=context.window)
            context.window_manager.modal_handler_add(self)
        except Exception as exc:
            return self._failed(context, exc)
        return {'RUNNING_MODAL'}

    def _failed(self, context, exc):
        committed = getattr(self, '_result', None) is not None
        message = ('法线已生成，但显示更新失败：' if committed else '生成未完成：') + str(exc)
        try:
            self._finish(context, message)
        except Exception as cleanup_error:
            message += '；清理提示：' + str(cleanup_error)
        self.report({'WARNING'} if committed else {'ERROR'}, message)
        return {'FINISHED'} if committed else {'CANCELLED'}

    def execute(self, context):
        # Synchronous execution exists for deterministic Blender automation.
        try:
            self._start(context)
            while self._step(context) != {'FINISHED'}:
                pass
            return {'FINISHED'}
        except Exception as exc:
            return self._failed(context, exc)

    def modal(self, context, event):
        if event.type == 'ESC' and event.value == 'PRESS' and self._result is None:
            self._finish(context, '已取消，原法线与绘制会话保持不变')
            return {'CANCELLED'}
        # Blender 5.2's Python Event does not expose a timer pointer. Parent
        # paint timers may also reach this operator; rate-limit work explicitly.
        if event.type == 'TIMER':
            event_timer = getattr(event, 'timer', None)
            if event_timer is not None and event_timer != self._timer:
                return {'RUNNING_MODAL'}
            now = time.monotonic()
            if now < self._next_step_time:
                return {'RUNNING_MODAL'}
            self._next_step_time = now + .025
            try:
                outcome = self._step(context)
                if outcome == {'FINISHED'}:
                    self.report({'INFO'}, settings(context).status)
                return outcome
            except Exception as exc:
                return self._failed(context, exc)
        return {'RUNNING_MODAL'}

    def cancel(self, context):
        self._finish(context, '已取消生成')


class NOSE_NORMAL_OT_shadow_atlas_restore_layers(bpy.types.Operator):
    bl_idname = 'nose_normal.shadow_atlas_restore_layers'
    bl_label = '恢复原叠加层'
    bl_description = '恢复图集生成前的梳理、辅助法线和曲线叠加；可撤销'

    @classmethod
    def poll(cls, context):
        return active(context) is not None and not settings(context).busy

    def execute(self, context):
        try:
            HOST._shadow_atlas_apply.restore_layers(context)
            settings(context).status = '已恢复原叠加层；Ctrl Z 撤销'
        except Exception as exc:
            self.report({'ERROR'}, str(exc))
            return {'CANCELLED'}
        return {'FINISHED'}


class NOSE_NORMAL_OT_shadow_atlas_preview_angle(bpy.types.Operator):
    bl_idname = 'nose_normal.shadow_atlas_preview_angle'
    bl_label = '在模型查看此角度'
    bl_description = '将模型预览光切换到当前结果图片的水平角度，直接检查法线阴影'

    @classmethod
    def poll(cls, context):
        return active(context) is not None and not settings(context).busy

    def execute(self, context):
        s = settings(context)
        result = _PREVIEWS.get(_key(context), {}).get('result', {})
        angles = result.get('frame_angles', [])
        if not angles:
            self.report({'ERROR'}, '请先生成图集法线，再选择结果角度')
            return {'CANCELLED'}
        selected = min(s.result_index, len(angles) - 1)
        try:
            HOST._shadow_atlas_apply.set_preview_angle(context, float(angles[selected]))
            s.status = '模型预览光：水平 %.1f°' % float(angles[selected])
        except Exception as exc:
            self.report({'ERROR'}, str(exc))
            return {'CANCELLED'}
        _redraw(context)
        return {'FINISHED'}


class NOSE_NORMAL_OT_shadow_atlas_smooth_tool(bpy.types.Operator):
    """Select the existing topology-aware shadow-boundary smoothing brush."""

    bl_idname = 'nose_normal.shadow_atlas_smooth_tool'
    bl_label = '顺滑边界（减少碎块）'
    bl_description = (
        '选择阴影边界顺滑笔刷；在模型上拖过碎块区域，'
        '只平滑当前法线阴影边界，不改变 SDF 图集形状'
    )

    @classmethod
    def poll(cls, context):
        return active(context) is not None and not settings(context).busy

    def execute(self, context):
        paint = active(context)
        if paint is None:
            self.report({'ERROR'}, '请先开始法线细修，再使用顺滑边界')
            return {'CANCELLED'}
        s = context.scene.nose_toon_normal_settings
        # A tool selection must preserve the blend currently on screen. The
        # standard selector also handles leaving Groom and validating the GPU
        # backend. Restore the blend after its property callbacks complete.
        shadow_opacity, normal_opacity = HOST._single_view.display_opacities(s, context.scene)
        result = bpy.ops.nose_normal.select_detail_tool('EXEC_DEFAULT', mode='SHADOW_SMOOTH')
        if 'FINISHED' not in result:
            return result
        # Keep the artist's radius/strength.  Only recover from an accidental
        # zero strength so the button cannot appear to do nothing.
        if float(getattr(s, 'normal_detail_brush_strength', 0.0)) <= 1.0e-4:
            s.normal_detail_brush_strength = 0.25
        s.shadow_sculpt_shadow_opacity = shadow_opacity
        s.shadow_sculpt_normal_opacity = normal_opacity
        HOST._single_view._update_display(s, context)
        context.scene['nose_normal_detail_brush_status'] = (
            '已选择顺滑边界：在模型上拖过碎块阴影，保留主要 SDF 形状'
        )
        settings(context).status = (
            '已选择顺滑边界；请在模型上拖过碎块区域（Shift 可快速顺滑）'
        )
        _redraw(context)
        return {'FINISHED'}


CLASSES = (NoseShadowAtlasFrame, NoseShadowAtlasSettings, NOSE_NORMAL_UL_shadow_atlas_frames,
           NOSE_NORMAL_OT_shadow_atlas_config, NOSE_NORMAL_OT_shadow_atlas_source, NOSE_NORMAL_OT_shadow_atlas_import,
           NOSE_NORMAL_OT_shadow_atlas_frame_action, NOSE_NORMAL_OT_shadow_atlas_preview_control,
           NOSE_NORMAL_OT_shadow_atlas_preview,
           NOSE_NORMAL_OT_shadow_atlas_generate, NOSE_NORMAL_OT_shadow_atlas_restore_layers,
           NOSE_NORMAL_OT_shadow_atlas_smooth_tool,
           NOSE_NORMAL_OT_shadow_atlas_preview_angle)


def install(host):
    global HOST
    HOST = host


def register_props():
    bpy.types.Scene.nose_shadow_atlas = PointerProperty(type=NoseShadowAtlasSettings)


def shutdown():
    global _THUMBNAILS
    for job in tuple(_JOBS):
        try:
            job._finish(None, '生成已取消')
        except Exception:
            pass
    if _THUMBNAILS is not None:
        bpy.utils.previews.remove(_THUMBNAILS)
        _THUMBNAILS = None
    _PREVIEWS.clear()
    if hasattr(bpy.types.Scene, 'nose_shadow_atlas'):
        del bpy.types.Scene.nose_shadow_atlas
