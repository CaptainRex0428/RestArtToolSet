"""Compact, colour coded workspace for normal painting and grooming.

The icon colours are local to this add-on; no global Blender theme is changed.
"""
import bpy
import math
import bpy.utils.previews
from bpy.props import BoolProperty, StringProperty, EnumProperty
from . import nose_toon_normal_baker_brush_presets as brush_presets
from . import nose_toon_normal_baker_icon_draw as icon_draw
from . import nose_toon_normal_baker_brush_icons as brush_icons

HOST = None
_ICONS = None
COLORS = {
    "paint": (0.24, 0.76, 0.56), "groom": (0.94, 0.39, 0.34),
    "shape": (0.38, 0.61, 0.86), "direction": (0.65, 0.54, 0.86),
    "toon": (0.91, 0.61, 0.37), "protect": (0.91, 0.73, 0.34),
    "preview": (0.35, 0.73, 0.77), "export": (0.66, 0.72, 0.80),
    "shadow": (0.12, 0.48, 1.0),
}

COMMON = (("RAISE", "凸起"), ("LOWER", "凹陷"),
          ("SMOOTH", "平滑"), ("SMEAR", "涂抹"),
          ("CLONE", "克隆"), ("RESTORE", "恢复"),
          ("PAINT_HEIGHT", "定高绘制"), ("FILL", "区域填充"))
SHAPE = (("PINCH", "收紧"), ("EXPAND", "扩张"),
         ("RIDGE", "凸脊"), ("GROOVE", "凹槽"),
         ("DRAG", "拖拽"), ("FLATTEN", "压平"))
DIRECTION = (("TILT", "定向倾斜"), ("MATCH_NORMAL", "法线匹配"),
             ("TWIST", "旋转纹理"))
TOON = (("RELAX", "宽域柔化"), ("AMPLIFY", "起伏增强"),
        ("ATTENUATE", "起伏减弱"), ("PLANE", "连续斜面"),
        ("TOON_PUSH", "明暗推移"))
EDGE = (("EDGE_SOFTEN", "边缘柔化"), ("EDGE_SHARPEN", "边缘锐化"))
SHADOW = (("SHADOW_DRAG", "推拉边界"), ("SHADOW_EXPAND", "扩张阴影"),
          ("SHADOW_CONTRACT", "收缩阴影"), ("SHADOW_SMOOTH", "顺滑边界"))


CATEGORY_ITEMS = (
    ("COMMON", "常用", "绘制、涂抹、克隆与恢复"),
    ("TEXTURE", "纹理笔刷", "Blender Texture Paint 全部15类基础笔刷的法线适配"),
    ("SHAPE", "塑形", "拖拽、压平与边缘修复"),
    ("DIRECTION", "方向", "法线倾斜、取样、旋转与梳理"),
    ("TOON", "明暗", "整理已有起伏，观察当前灯光下的阴影"),
    ("PROTECT", "保护", "冻结普通法线画笔的写入区域"),
    ("PRESETS", "预设", "现有画笔的半径、强度与衰减组合"),
    ("SHADOW", "阴影塑形", "直接推动当前灯光下的阴影边界，并调整法线"),
)
CATEGORY_TOOLS = {"SHADOW": SHADOW, "COMMON": COMMON, "SHAPE": SHAPE + EDGE,
                  "DIRECTION": DIRECTION + (("GROOM", "方向梳理"),),
                  "TOON": TOON, "PROTECT": (("FREEZE_MASK", "冻结蒙版"),)}
CATEGORY_COLORS = dict(SHADOW="shadow", COMMON="paint", TEXTURE="preview", SHAPE="shape", DIRECTION="direction",
                       TOON="toon", PROTECT="protect", PRESETS="preview")

# Section headers used to receive a solid colour tile.  Keep the colour as
# the category accent, but put a small line glyph inside it so the icon also
# communicates what the section does when the panel is viewed without text.
# These are deliberately existing, well-tested glyphs from brush_icons.py;
# using those paths keeps the sidebar and viewport shelf visually consistent.
CATEGORY_GLYPHS = {
    "shadow": "SHADOW_DRAG",
    "paint": "RAISE",       # a height/normal stroke
    "groom": "GROOM",       # comb and direction arrow
    "shape": "RIDGE",       # profile being sculpted
    "direction": "TILT",   # directional normal tilt
    "toon": "TOON_PUSH",   # light/shadow boundary push
    "protect": "FREEZE_MASK", # protected region
    "preview": "RANGE_ALL", # preview/output surface
    "export": "PLANE",     # continuous exported normal plane
}


def _region_available(settings):
    """Malformed or disabled saved curves are unavailable, never a draw error."""
    try:
        points = HOST.custom_region_points(settings)
        return bool(points) and all(math.isfinite(float(value)) for point in points for value in point)
    except (TypeError, ValueError, OverflowError, KeyError):
        return False


def texture_brush_description(settings):
    module = getattr(HOST, "_texture_brushes", None)
    if module is None:return None
    active = module.active_brush(settings)
    return next((item for item in module.BRUSHES if item['id']==active), None)


def category_update(settings, context):
    if HOST is not None:
        HOST.tag_normal_detail_workspace_redraw()


def select_category_for_tool(settings, mode):
    current = getattr(settings, "tool_ui_brush_category", "COMMON")
    if mode in dict(CATEGORY_TOOLS.get(current, ())):
        return
    for category, tools in CATEGORY_TOOLS.items():
        if mode in dict(tools):
            settings.tool_ui_brush_category = category
            return


class NOSE_NORMAL_OT_protection_help(bpy.types.Operator):
    bl_idname = "nose_normal.protection_help"
    bl_label = "保护与对称 · 使用说明"
    bl_description = "了解冻结强度、对称绘制和绘制范围的实际作用"

    def execute(self, context):
        return {"FINISHED"}

    def invoke(self, context, event):
        return context.window_manager.invoke_popup(self, width=390)

    def draw(self, context):
        layout = self.layout
        layout.label(text="冻结蒙版", icon="LOCKED")
        for text in (
            "冻结越深，普通法线笔刷的影响越弱。",
            "强度 1 时，笔刷中心可完全冻结。",
            "软边向外衰减；硬边覆盖内保持强度。",
            "反复涂刷会继续加深冻结。",
            "Ctrl + 左键逐渐擦除；解除全部一键清除。",
            "冻结不限制方向梳理，也不隐藏引导线。",
        ): layout.label(text=text)
        layout.separator(factor=.6)
        layout.label(text="对称与范围", icon="MOD_MIRROR")
        for text in (
            "对称：在另一侧三维表面寻找对应位置。",
            "不对称：只处理当前笔画命中的一侧。",
            "重叠 UV 共用纹素，仍可能同时变化。",
            "绘制范围限制普通法线画笔的可写区域。",
            "黄色区域需先配置有效的封闭区域曲线。",
            "这些对称与范围设置不限制方向梳理。",
        ): layout.label(text=text)


def draw_presets(layout, settings, grooming):
    selected = "" if grooming else brush_presets.active_preset(settings)
    grid = layout.grid_flow(columns=2, even_columns=True, even_rows=True, align=True)
    grid.scale_y = 1.15
    for preset in brush_presets.PRESETS:
        button = grid.operator("nose_normal.select_brush_preset", text=preset["label"],
            icon_value=icon(preset["id"]), depress=selected == preset["id"])
        button.preset_id = preset["id"]
    layout.label(text="只调整画笔参数 · 保留全层深度", icon="INFO")


def shutdown():
    global _ICONS
    if _ICONS is not None:
        bpy.utils.previews.remove(_ICONS)
        _ICONS = None


def icon(key):
    global _ICONS
    if _ICONS is None:
        _ICONS = bpy.utils.previews.new()
        # Crisp category icons stay readable in both Blender light/dark
        # themes.  Previously these were solid colour squares, which made
        # unrelated sections look identical at a glance.
        for name, color in COLORS.items():
            preview = _ICONS.new(name)
            size = 32
            glyph = CATEGORY_GLYPHS.get(name)
            pixels = icon_draw.pixels(glyph, size,
                                      tuple(min(1., c * .65 + .35) for c in color)) \
                     if glyph else []
            # Unknown future categories retain a transparent preview rather
            # than silently becoming an ambiguous solid block.
            if not pixels:
                pixels = [v for _ in range(size * size) for v in (*color, 0.)]
            preview.icon_size = (size, size)
            preview.icon_pixels_float = pixels
    if key not in _ICONS:
        preview=_ICONS.new(key)
        category = ('shadow' if key.startswith('SHADOW_') or key == 'shadow' else 'groom' if key in {'GROOM','groom'} else 'protect' if key in {'FREEZE_MASK','protect'}
                    else 'shape' if key == 'shape' else 'direction' if key == 'direction'
                    else 'toon' if key == 'toon' else 'preview' if key == 'preview'
                    else 'export' if key == 'export'
                    else 'toon' if key in dict(TOON) else 'direction' if key in dict(DIRECTION)
                    else 'shape' if key in dict(SHAPE + EDGE) else 'paint')
        color = COLORS[category]
        preview.icon_size=(48,48)
        preview.icon_pixels_float=icon_draw.pixels(key,48,tuple(min(1.,c*.65+.35) for c in color))
    return _ICONS[key].icon_id


def section(layout, settings, prop, title, color):
    box = layout.box()
    row = box.row(align=True)
    expanded = bool(getattr(settings, prop))
    row.prop(settings, prop, text="", icon="TRIA_DOWN" if expanded else "TRIA_RIGHT", emboss=False)
    row.label(text=title, icon_value=icon(color))
    return box.column(align=True) if expanded else None


class NOSE_NORMAL_OT_select_detail_tool(bpy.types.Operator):
    bl_idname = "nose_normal.select_detail_tool"
    bl_label = "选择法线笔刷"
    bl_description = "切换法线绘制、方向梳理或阴影塑形；绿、红、蓝圆圈显示当前模式"
    mode: StringProperty(default="", options={"SKIP_SAVE"})

    @classmethod
    def description(cls, context, properties):
        return brush_icons.DESCRIPTIONS.get(properties.mode, cls.bl_description)

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        if self.mode == "GROOM":
            select_category_for_tool(settings, self.mode)
            if context.scene.get("nose_normal_groom_active", False):
                return {"FINISHED"}
            result = bpy.ops.nose_normal.groom_session("INVOKE_DEFAULT")
            return {"FINISHED"} if "RUNNING_MODAL" in result else result
        mode = self.mode or ("RAISE" if str(settings.normal_detail_brush_mode).startswith("SHADOW_") else "")
        paint = HOST._active_normal_detail_paint_operator(context.window)
        backend = getattr(paint, '_runtime_backend', settings.normal_detail_backend)
        if mode.startswith('SHADOW_') and str(backend) == 'CPU_LEGACY':
            self.report({'WARNING'}, '阴影塑形需要 GPU Compute 绘制后端，请在高级中启用。')
            return {'CANCELLED'}
        if context.scene.get("nose_normal_groom_active", False):
            bpy.ops.nose_normal.finish_groom()
        if mode:
            settings.normal_detail_brush_profile=HOST._texture_brushes.active_profile(settings)
            settings.normal_detail_texture_brush=''
            settings.normal_detail_brush_mode = mode
            select_category_for_tool(settings, mode)
        HOST._single_view._update_display(settings, context)
        HOST.tag_normal_detail_workspace_redraw()
        return {"FINISHED"}


class NOSE_NORMAL_OT_set_brush_tip(bpy.types.Operator):
    bl_idname = "nose_normal.set_brush_tip"
    bl_label = "设置笔头"
    bl_description = "只调整笔头形状或硬度；保留当前工具、半径和强度"
    tip: StringProperty(default="CIRCLE", options={"SKIP_SAVE"})

    @classmethod
    def poll(cls, context):
        return (getattr(getattr(context, "scene", None), "nose_toon_normal_settings", None) is not None
                and not context.scene.get("nose_normal_groom_active", False))

    @classmethod
    def description(cls, context, properties):
        return brush_icons.DESCRIPTIONS.get("TIP_" + properties.tip, cls.bl_description)

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        if self.tip in {"SOFT", "HARD"}:
            settings.normal_detail_brush_hardness = 0.0 if self.tip == "SOFT" else 1.0
        elif self.tip in {"CIRCLE", "ELLIPSE", "SQUARE", "DIAMOND"}:
            settings.normal_detail_brush_shape = self.tip
        else:
            self.report({'WARNING'}, "未知笔头")
            return {'CANCELLED'}
        HOST.tag_normal_detail_workspace_redraw()
        return {'FINISHED'}


def palette(layout, settings, tools, color, grooming=False):
    grid = layout.grid_flow(columns=2, even_columns=True, even_rows=True, align=True)
    grid.scale_y = 1.18
    for mode, label in tools:
        button = grid.operator("nose_normal.select_detail_tool", text=label,
            icon_value=icon(mode), depress=grooming if mode == "GROOM" else (not grooming and settings.normal_detail_brush_mode == mode))
        button.mode = mode


def draw(self, context):
    layout = self.layout
    scene = context.scene
    settings = scene.nose_toon_normal_settings
    target = settings.target_mesh
    active = HOST._active_normal_detail_paint_operator(context.window) is not None
    grooming = bool(scene.get("nose_normal_groom_active", False))
    shadow = not grooming and str(settings.normal_detail_brush_mode).startswith('SHADOW_')
    universal = target is not None and HOST._universal.is_universal(target)
    layout.use_property_split = False
    header = layout.row(align=True)
    header.label(text="法线工作台", icon="NORMALS_FACE")
    version = header.row(); version.alignment = 'RIGHT'
    version.label(text="v" + ".".join(map(str, HOST.bl_info["version"])))
    layout.prop(settings, "target_mesh", text="模型")
    entry = layout.row(align=True); entry.scale_y = 1.35
    entry.operator_context = "INVOKE_DEFAULT"
    if active:
        entry.operator("nose_normal.finish_detail_paint", text="结束细修", icon="CHECKMARK")
    else:
        starts = entry.column(align=True)
        starts.operator("nose_normal.detail_paint_session", text="开始法线细修脸部", icon="USER").target_kind = 'FACE'
        starts.operator("nose_normal.detail_paint_session", text="开始法线细修其他", icon="MESH_DATA").target_kind = 'OTHER'
    entry.operator("nose_normal.frame_detail_target", text="", icon="VIEWZOOM")
    entry.operator("nose_normal.zoom_detail_view", text="", icon="ADD").factor = 0.8
    entry.operator("nose_normal.zoom_detail_view", text="", icon="REMOVE").factor = 1.25
    if active and target is not None and target.get('nose_normal_target_kind', 'FACE') == 'FACE':
        generate = layout.row(align=True); generate.scale_y = 1.2
        generate.operator('nose_normal.generate_toon_base', text='生成二次元基础法线', icon='NORMALS_FACE')
    if active and target is not None and target.get('nose_normal_shadow_atlas_active', False):
        HOST._shadow_atlas_ui.draw_smooth_tool(layout, context)
    auxiliary=layout.box()
    auxiliary.prop(settings,'tool_ui_auxiliary',text='辅助法线融合',icon='TRIA_DOWN' if settings.tool_ui_auxiliary else 'TRIA_RIGHT',emboss=False)
    if settings.tool_ui_auxiliary:HOST._auxiliary_ui.draw_settings(auxiliary,context)
    setup = layout.row(align=True)
    setup.enabled = not active
    setup.operator_context = 'INVOKE_DEFAULT'
    setup.operator('nose_normal.redetect_face', text='重新识别脸部', icon='FILE_REFRESH')
    setup.operator('nose_normal.calibrate_face', text='四点校准', icon='PIVOT_CURSOR').replace = True
    if active:
        layout.label(text='结束细修后可重新识别 / 校准', icon='INFO')
    else:
        layout.label(text='校准：两眼 → 鼻尖 → 嘴中心', icon='INFO')

    modes = layout.row(align=True); modes.scale_y = 1.15
    modes.operator_context = "INVOKE_DEFAULT"
    modes.operator("nose_normal.select_detail_tool", text="法线绘制",
        icon_value=icon("paint"), depress=not grooming and not shadow).mode = ""
    groom_button = modes.row(align=True); groom_button.enabled = active
    groom_button.operator("nose_normal.select_detail_tool", text="方向梳理",
        icon_value=icon("GROOM"), depress=grooming).mode = "GROOM"
    modes.operator("nose_normal.select_detail_tool", text="阴影塑形",
        icon_value=icon("SHADOW_DRAG"), depress=shadow).mode = "SHADOW_DRAG"

    tools = layout.box(); title = tools.row(align=True)
    mode = str(settings.normal_detail_brush_mode)
    label = HOST._texture_brushes.function_caption(settings)
    title.label(text="当前功能", icon_value=icon("groom" if grooming else "shadow" if shadow else "paint"))
    current = title.row(); current.alignment = 'RIGHT'
    current.label(text="方向梳理" if grooming else label, icon_value=icon("GROOM" if grooming else {'PAINT_HEIGHT':'TEX_PAINT_HARD','FILL':'TEX_FILL'}.get(mode,mode)))
    if not grooming:
        profile=HOST._texture_brushes.PROFILE_BY_ID[HOST._texture_brushes.active_profile(settings)]
        tools.label(text="画法 · "+HOST._texture_brushes.profile_caption(settings),icon_value=icon(profile['icon']))
    pixel_brush = False
    radius_field = "normal_detail_brush_radius"
    if grooming or mode!='FILL':
        tools.prop(settings, radius_field, text="半径 · 纹素" if pixel_brush else "半径 · px")
    tools.prop(settings, "groom_brush_strength" if grooming else "normal_detail_brush_strength", text="强度", slider=True)
    if not grooming:
        if mode!='FILL':tools.prop(settings, "normal_detail_brush_hardness", text="硬度", slider=True)
        if mode in {"PAINT_HEIGHT", "FILL"}:
            tools.prop(settings, "normal_detail_paint_value", text="目标高度", slider=True)
    if grooming:
        tools.prop(settings, "groom_influence", text="法线影响", slider=True)
        tools.label(text="红圈 · 右键拖动调半径 / Ctrl 擦除", icon="MOUSE_MOVE")
        count = getattr(HOST._groom._ACTIVE, "_last_stamp_count", None)
        if count is not None:
            tools.label(text=("已更新 %d 个顶点" % count) if count else "未命中可梳理顶点",
                        icon="CHECKMARK" if count else "INFO")
    elif shadow:
        tools.label(text="蓝圈 · 右键调大小 · Ctrl 反向", icon="MOUSE_RMB")
        tools.label(text="Shift 顺滑 · 按当前灯光塑形", icon="LIGHT_SUN")
    elif mode == "FREEZE_MASK":
        tools.label(text="绿圈 · 涂刷冻结 / Ctrl 擦除", icon="LOCKED")
    elif mode in {"FLATTEN", "MATCH_NORMAL", "CLONE"}:
        tools.label(text="绿圈 · Ctrl + 左键取样", icon="EYEDROPPER")
    elif mode == "TWIST":
        tools.label(text="绿圈 · 按住左右拖动旋转", icon="MOUSE_MOVE")
    else:
        tools.label(text="绿圈 · 右键拖动调节半径", icon="MOUSE_RMB")
    row = tools.row(align=True)
    row.prop(settings, "tool_ui_brush_options", text="画笔选项",
             icon="TRIA_DOWN" if settings.tool_ui_brush_options else "TRIA_RIGHT", emboss=False)
    if settings.tool_ui_brush_options:
        if not grooming:
            if settings.normal_detail_brush_shape == "ELLIPSE":
                tools.prop(settings, "normal_detail_brush_aspect", text="椭圆比例", slider=True)
            if settings.normal_detail_brush_shape != "CIRCLE":
                tools.prop(settings, "normal_detail_brush_rotation", text="笔头旋转")
            tools.prop(settings, "normal_detail_brush_falloff", text="边缘衰减")
            if not shadow: tools.prop(settings, "normal_detail_depth", text="全层凹凸深度")
        tools.prop(settings, "normal_detail_use_pressure", text="压感强度")
        if not grooming:
            tools.prop(settings, "normal_detail_use_pressure_size", text="压感半径")
        tools.label(text="Ctrl Z 撤销 · Ctrl Shift Z 重做", icon="LOOP_BACK")

    if active:
        layout.label(text="左侧选功能 · 底部选画法", icon="BRUSH_DATA")

    protection = section(layout, settings, "tool_ui_protection", "保护与对称", "protect")
    if protection is not None:
        heading = protection.row(align=True)
        heading.label(text="普通法线画笔", icon="BRUSH_DATA")
        heading.operator("nose_normal.protection_help", text="", icon="QUESTION", emboss=False)
        controls = protection.row(align=True)
        clear = controls.row(align=True); clear.enabled = not grooming
        clear.operator("nose_normal.clear_detail_freeze", text="解除全部", icon="UNLOCKED")
        normal_controls = protection.column(align=True); normal_controls.enabled = not grooming
        normal_controls.row(align=True).prop(settings, "normal_detail_paint_symmetry", expand=True)
        range_row = normal_controls.row(align=True)
        range_row.prop_enum(settings, "normal_detail_mask_mode", "WHOLE_HEAD", text="整个模型")
        yellow = range_row.row(align=True)
        yellow.enabled = _region_available(settings)
        yellow.prop_enum(settings, "normal_detail_mask_mode", "YELLOW_REGION", text="黄色区域")
        if not yellow.enabled:
            if settings.normal_detail_mask_mode == "YELLOW_REGION":
                warning = normal_controls.column(align=True); warning.alert = True
                warning.label(text="当前区域无效，绘制不可用", icon="ERROR")
                warning.label(text="请修复曲线或选择整个模型")
            else:
                normal_controls.label(text="黄色区域需先配置封闭曲线", icon="INFO")
        if grooming:
            protection.label(text="这些保护设置不限制梳理", icon="INFO")
        elif mode == "FREEZE_MASK":
            protection.label(text="强度 1 可锁定 · 硬度控制边缘", icon="INFO")

    preview = section(layout, settings, "tool_ui_preview", "预览与灯光", "preview")
    if preview is not None:
        preview.prop(settings, "shadow_sculpt_shadow_opacity" if shadow else "shadow_layer_opacity", text="黑白阴影", slider=True)
        preview.prop(settings, "shadow_sculpt_normal_opacity" if shadow else "normal_layer_opacity", text="法线颜色", slider=True)
        if hasattr(settings, "normal_direction_display"):
            preview.prop(settings, "normal_direction_display", text="颜色空间")
            preview.label(text="Mikk 切线方向；中性为紫色" if settings.normal_direction_display == "TANGENT" else "RGB 对应 X / Y / Z 方向", icon="ORIENTATION_NORMAL")
        preview.prop(settings, "groom_guides_visible", text="显示引导线")
        if settings.groom_guides_visible:
            preview.prop(settings, "groom_guide_length", text="线长")
            preview.prop(settings, "groom_guide_opacity", text="线透明度", slider=True)
        preview.separator(factor=.4)
        preview.prop(settings, "sdf_preview_light_mode", text="光照")
        if settings.sdf_preview_light_mode == "OBJECT":
            preview.prop(settings, "shadow_preview_light_object", text="灯光")
            preview.operator("nose_normal.pick_preview_light", text="使用选中灯光", icon="LIGHT")
        else:
            row = preview.row(align=True)
            for axis in "xyz":
                row.prop(settings, "shadow_preview_light_rotation_" + axis, text=axis.upper())
        preview.prop(settings, "shadow_preview_invert_light", text="反转光照")
        preview.prop(settings, "shadow_preview_threshold", text="明暗阈值")
        preview.prop(settings, "shadow_preview_softness", text="阴影柔和度")
        preview.prop(settings, "shadow_preview_resolution", text="阴影预览分辨率")
        preview.operator("nose_normal.sync_detail_preview_view", text="刷新预览", icon="FILE_REFRESH")

    output = section(layout, settings, "tool_ui_export", "输出", "export")
    if output is not None:
        output.prop(settings, "output_dir", text="目录")
        output.prop(settings, "sdf_package_name", text="名称")
        output.prop(settings, "resolution", text="法线分辨率")
        output.prop(settings, "flip_green", text="翻转绿色通道")
        output.prop(settings, "normal_detail_export_height", text="同时导出高度")
        output.operator("nose_normal.export_painted_normal", text="导出法线 PNG", icon_value=icon("export"))
        extra = section(output, settings, "tool_ui_package", "引擎包与光照验证", "export")
        if extra is not None:
            extra.prop(settings, "sdf_tile_resolution")
            extra.operator("nose_normal.validate_sdf_light_set", icon="CHECKMARK")
            extra.operator("nose_normal.export_ue_toon_package", icon="EXPORT")

    options = section(layout, settings, "tool_ui_options", "高级", "export")
    if options is not None:
        options.prop(settings, "single_view_shadow_update", text="阴影更新")
        HOST.draw_normal_detail_backend_status(options, settings, scene)
        if universal:
            options.label(text="基础法线：当前模型表面", icon="MESH_DATA")
            options.label(text="绘制 UV：" + str(HOST.active_uv_map_name(target)))
            if target.get("nose_normal_paint_target_owned", False):
                options.label(text="修饰器绘制副本：原模型已保留", icon="DUPLICATE")
        options.separator(factor=.4)
        options.operator("nose_normal.clear_detail_height", text="清空法线绘制", icon="TRASH")
        options.operator("nose_normal.clear_groom", text="清空方向梳理", icon="TRASH")
    legacy = section(layout, settings, "tool_ui_gfn", "卡通阴影与区域", "direction")
    if legacy is not None:
        legacy.label(text="统一 GFN 阴影算法", icon="INFO")
        draw_legacy(legacy, context, settings)


def install(host):
    global HOST
    HOST = host
    for name, label, default in (
        ("shape", "塑形与修复", False), ("protection", "保护与对称", True),
        ("brush_options", "画笔选项", False),
        ("preview", "预览与灯光", False), ("export", "导出", False),
        ("options", "设置与诊断", False), ("gfn", "GFN 模板与区域", False),
        ("package", "引擎包与光照验证", False),
    ):
        host.NoseToonNormalSettings.__annotations__["tool_ui_" + name] = BoolProperty(name=label, default=default)
    host.NoseToonNormalSettings.__annotations__["tool_ui_brush_category"] = EnumProperty(
        name="画笔分类", description="按用途选择画笔；与底部工具架同步",
        items=CATEGORY_ITEMS, default="COMMON", update=category_update)
    host.NoseToonNormalSettings.__annotations__["tool_ui_texture_category"] = EnumProperty(
        name="纹理笔刷分类", description="按 Blender Texture Paint 的笔刷用途分类",
        items=(("BASIC", "基础", "绘制、喷枪、模糊和涂抹"),
               ("ERASE", "擦除", "清除已绘制的法线细修"),
               ("PIXEL", "像素", "按纹理像素绘制或擦除"),
               ("UTILITIES", "工具", "克隆、填充和保护遮罩")),
        default="BASIC", update=category_update)
    host.NOSE_NORMAL_PT_panel.draw = draw


CLASSES = (NOSE_NORMAL_OT_select_detail_tool, NOSE_NORMAL_OT_protection_help, NOSE_NORMAL_OT_set_brush_tip)


import math

def draw_legacy(layout, context, settings):
    obj = HOST.active_mesh(context)
    box = layout
    row = box.row(align=True)
    row.operator('nose_normal.pick_uv_bounds', text='Pick From Selection', icon='UV')
    row.operator('nose_normal.create_rembrandt_curve', text='Create Curve', icon='CURVE_BEZCURVE')
    region_points = HOST.custom_region_points(settings)
    if region_points:
        row = box.row(align=True)
        row.operator('nose_normal.edit_custom_region_curve', text='Edit Curve', icon='EDITMODE_HLT')
        row.operator('nose_normal.update_custom_region_from_curve', text='', icon='FILE_REFRESH')
        row.operator('nose_normal.clear_custom_region', text='', icon='X')
    HOST.draw_curve_visibility_controls(box, settings)
    box.prop(settings, 'mirror_u')
    if settings.mirror_u:
        box.prop(settings, 'mirror_u_center')
    box = layout.box()
    box.label(text='Cheek Convex')
    profile = HOST.cheek_profile_object(context.scene)
    if profile is None:
        box.label(text='缺少脸颊凸面剖面，新 SDF 流程不会使用旧凹陷法线。', icon='ERROR')
        box.operator('nose_normal.create_cheek_convex_profile', icon='CURVE_BEZCURVE')
    else:
        box.operator('nose_normal.edit_cheek_convex_profile', text='前后调节脸颊凸面', icon='MOD_DISPLACE')
        box.prop(settings, 'sdf_show_zero_height_reference')
        added_pixels = int(context.scene.get('nose_normal_sdf_convex_added_pixels', 0))
        box.label(text=f'凸面新增亮区：{added_pixels} px')
        if added_pixels == 0:
            box.label(text='未检测到新增亮区：请调整灯光角度或向脸外移动剖面。', icon='INFO')
        profile_error = context.scene.get('nose_normal_sdf_profile_error', '')
        if profile_error:
            box.label(text=profile_error, icon='ERROR')
    box = layout.box()
    row = box.row()
    row.prop(settings, 'sdf_anatomy_expanded', icon='TRIA_DOWN' if settings.sdf_anatomy_expanded else 'TRIA_RIGHT', emboss=False)
    if settings.sdf_anatomy_expanded:
        target = settings.target_mesh or obj
        group = target.vertex_groups.get(HOST.ANATOMY_GUIDE_GROUP_NAME) if target is not None else None
        if group is None:
            box.label(text='尚未创建 NoseToon_AnatomyGuide。', icon='INFO')
        else:
            box.label(text='0 阻挡 | 0.5 自动 | 1 加强/吸引')
        row = box.row(align=True)
        row.operator('nose_normal.initialize_anatomy_guide', text='初始化', icon='GROUP_VERTEX')
        row.operator('nose_normal.weight_paint_anatomy_guide', text='Weight Paint', icon='WPAINT_HLT')
        row.operator('nose_normal.reset_anatomy_guide', text='恢复 0.5', icon='LOOP_BACK')
    box = layout.box()
    box.label(text='SDF Preview')
    box.prop(settings, 'sdf_eye_sync_enabled')
    if settings.sdf_eye_sync_enabled:
        box.prop(settings, 'sdf_eye_mesh')
        if settings.sdf_eye_mesh is not None and settings.sdf_eye_mesh is settings.target_mesh:
            box.label(text='Eye Mesh matches Head; eye sync is skipped.', icon='INFO')
        eye_status = str(context.scene.get('nose_normal_eye_sync_status', ''))
        if eye_status:
            box.label(text=eye_status, icon='ERROR' if '跳过' in eye_status or '未找到' in eye_status else 'CHECKMARK')
    box.prop(settings, 'sdf_preview_light_mode', expand=True)
    if settings.sdf_preview_light_mode == 'OBJECT':
        box.prop(settings, 'shadow_preview_light_object')
        box.operator('nose_normal.pick_preview_light', text='Pick Light', icon='LIGHT')
        light_obj = settings.shadow_preview_light_object
        if light_obj is None or light_obj.type != 'LIGHT':
            box.label(text='请选择有效灯光对象，或切换为手动角度。', icon='ERROR')
    else:
        row = box.row(align=True)
        row.prop(settings, 'shadow_preview_light_rotation_x', text='X')
        row.prop(settings, 'shadow_preview_light_rotation_y', text='Y')
        row.prop(settings, 'shadow_preview_light_rotation_z', text='Z')
    box.prop(settings, 'shadow_preview_threshold')
    box.prop(settings, 'shadow_preview_softness')
    box.prop(settings, 'sdf_attach_radius')
    box.prop(settings, 'sdf_attach_strength')
    region = HOST.custom_region_points(settings)
    if region:
        span_u = max((u for u, _v in region)) - min((u for u, _v in region))
        span_v = max((v for _u, v in region)) - min((v for _u, v in region))
        radius_pixels = settings.sdf_attach_radius * max(span_u, span_v) * int(settings.shadow_preview_resolution)
        box.label(text=f'单侧生长约 {radius_pixels:.1f} px')
        box.label(text=f'总间隔缩小约 {2.0 * radius_pixels:.1f} px')
    box.label(text=f"主光面新增：{int(context.scene.get('nose_normal_sdf_main_growth_pixels', 0))} px")
    box.label(text=f"伦勃朗新增：{int(context.scene.get('nose_normal_sdf_patch_growth_pixels', 0))} px")
    box.label(text=f"结构吸附通道：{int(context.scene.get('nose_normal_sdf_corridor_channels', 0))}")
    gap = float(context.scene.get('nose_normal_sdf_geometric_gap', math.inf))
    capture_weight = float(context.scene.get('nose_normal_sdf_capture_weight', 0.0))
    gap_label = f'{gap:.4f}' if math.isfinite(gap) else '未捕获'
    box.label(text=f'最近几何间隔：{gap_label} | 当前权重 {capture_weight:.3f}')
    upper = bool(context.scene.get('nose_normal_sdf_upper_band_active', False))
    lower = bool(context.scene.get('nose_normal_sdf_lower_band_active', False))
    box.label(text=f"上通道：{('开启' if upper else '关闭')} | 下通道：{('开启' if lower else '关闭')}")
    box.prop(settings, 'sdf_union_softness')
    box.prop(settings, 'sdf_edge_softness')
    row = box.row()
    row.prop(settings, 'sdf_debug_expanded', icon='TRIA_DOWN' if settings.sdf_debug_expanded else 'TRIA_RIGHT', emboss=False)
    if settings.sdf_debug_expanded:
        box.prop(settings, 'sdf_debug_view', expand=True)
        left_ratio = float(context.scene.get('nose_normal_sdf_left_face_lit_ratio', 0.0))
        right_ratio = float(context.scene.get('nose_normal_sdf_right_face_lit_ratio', 0.0))
        primary_count = int(context.scene.get('nose_normal_sdf_primary_candidate_count', 0))
        mirrored_count = int(context.scene.get('nose_normal_sdf_mirrored_candidate_count', 0))
        selected_side = str(context.scene.get('nose_normal_sdf_selected_shadow_side', 'NONE'))
        reason = str(context.scene.get('nose_normal_sdf_shadow_side_reason', ''))
        box.label(text=f'全脸受光 左 {left_ratio:.3f} | 右 {right_ratio:.3f}')
        box.label(text=f'凸面候选 主 {primary_count} px | 镜像 {mirrored_count} px')
        box.label(text=f'伦勃朗侧：{selected_side} | {reason}')
        if primary_count + mirrored_count == 0:
            box.label(text='当前凸面法线未越过 Toon 阈值', icon='INFO')
    row = box.row(align=True)
    row.operator('nose_normal.preview_sdf_toon_shadow', icon='SHADING_RENDERED')
    row.operator('nose_normal.restore_preview_materials', text='', icon='LOOP_BACK')
    warning = context.scene.get('nose_normal_sdf_preview_warning', '')
    if warning:
        box.label(text=warning, icon='ERROR')
