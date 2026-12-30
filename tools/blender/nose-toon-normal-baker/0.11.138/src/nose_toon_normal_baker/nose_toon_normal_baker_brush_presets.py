"""Named brush parameter presets; all use existing CPU/compute brush modes.

Depth is intentionally not preset: it controls the entire painted normal layer,
so changing it while selecting a brush would also change existing strokes.
"""
import math

import bpy
from bpy.props import StringProperty

HOST = None
PRESETS = (
    {
        "id": "SOFT_SHAPE", "label": "柔和塑形",
        "description": "凸起预设：大范围、低强度的柔和塑形；凹凸深度保持当前值",
        "values": {"normal_detail_brush_mode": "RAISE", "normal_detail_brush_radius": 72.0,
                   "normal_detail_brush_strength": 0.12, "normal_detail_brush_falloff": 1.4},
    },
    {
        "id": "FINE_DETAIL", "label": "细节刻画",
        "description": "凸脊预设：小范围、集中衰减，适合局部细节；凹凸深度保持当前值",
        "values": {"normal_detail_brush_mode": "RIDGE", "normal_detail_brush_radius": 18.0,
                   "normal_detail_brush_strength": 0.28, "normal_detail_brush_falloff": 2.6},
    },
    {
        "id": "SOFT_REPAIR", "label": "柔化修复",
        "description": "平滑预设：逐步柔化已有笔画的凹凸；空白区域没有变化",
        "values": {"normal_detail_brush_mode": "SMOOTH", "normal_detail_brush_radius": 48.0,
                   "normal_detail_brush_strength": 0.30, "normal_detail_brush_falloff": 1.0},
    },
    {
        "id": "DIRECTION_PUSH", "label": "方向推移",
        "description": "定向倾斜预设：按住拖动，沿笔画方向调整法线倾斜；不修改引导线",
        "values": {"normal_detail_brush_mode": "TILT", "normal_detail_brush_radius": 56.0,
                   "normal_detail_brush_strength": 0.18, "normal_detail_brush_falloff": 1.2},
    },
)
_PRESET_BY_ID = {preset["id"]: preset for preset in PRESETS}
_LIMITS = {"normal_detail_brush_radius": (1.0, 512.0),
           "normal_detail_brush_strength": (0.0, 1.0),
           "normal_detail_brush_falloff": (0.05, 4.0)}


def preset_values(preset_id):
    """Validate before any settings or grooming state are changed."""
    preset = _PRESET_BY_ID.get(preset_id)
    if preset is None:
        raise ValueError("未知画笔预设")
    values = dict(preset["values"])
    for name, value in values.items():
        if name == "normal_detail_brush_mode":
            if value not in {"RAISE", "RIDGE", "SMOOTH", "TILT"}:
                raise ValueError("预设包含不支持的画笔模式")
        elif name not in _LIMITS or not math.isfinite(value) or not _LIMITS[name][0] <= value <= _LIMITS[name][1]:
            raise ValueError("预设参数超出合法范围")
    return values


def active_preset(settings):
    """Derive selection from actual values, rather than a stale saved label."""
    for preset in PRESETS:
        matches = True
        for name, value in preset["values"].items():
            actual = getattr(settings, name, None)
            if isinstance(value, str):
                matches = actual == value
            else:
                matches = isinstance(actual, (int, float)) and math.isclose(actual, value, rel_tol=1.e-6, abs_tol=1.e-6)
            if not matches:
                break
        if matches:
            return preset["id"]
    return ""


class NOSE_NORMAL_OT_select_brush_preset(bpy.types.Operator):
    bl_idname = "nose_normal.select_brush_preset"
    bl_label = "选择画笔预设"
    bl_description = "应用已有画笔的参数组合；保留全局凹凸深度、对称、压感和绘制范围"
    preset_id: StringProperty(default="", options={"SKIP_SAVE"})

    @classmethod
    def poll(cls, context):
        return getattr(getattr(context, "scene", None), "nose_toon_normal_settings", None) is not None

    @classmethod
    def description(cls, context, properties):
        preset = _PRESET_BY_ID.get(properties.preset_id)
        return preset["description"] if preset else cls.bl_description

    def execute(self, context):
        settings = context.scene.nose_toon_normal_settings
        try:
            values = preset_values(self.preset_id)
        except ValueError as error:
            self.report({"WARNING"}, str(error))
            return {"CANCELLED"}
        if context.scene.get("nose_normal_groom_active", False):
            result = bpy.ops.nose_normal.finish_groom()
            if "FINISHED" not in result or context.scene.get("nose_normal_groom_active", False):
                self.report({"WARNING"}, "请先结束当前梳理，再选择画笔预设")
                return {"CANCELLED"}
        if HOST is not None:
            HOST._texture_brushes.leave(settings)
        for name, value in values.items():
            if getattr(settings, name) != value:
                setattr(settings, name, value)
        if HOST is not None:
            HOST.tag_normal_detail_workspace_redraw()
        self.report({"INFO"}, "画笔预设：" + _PRESET_BY_ID[self.preset_id]["label"])
        return {"FINISHED"}


def install(host):
    global HOST
    HOST = host


CLASSES = (NOSE_NORMAL_OT_select_brush_preset,)
