"""Pointer interaction for the viewport parameter panel.

The shelf owns event routing. This module changes existing RNA properties and
invokes existing operators; it never handles painting or normal data.
"""
import math
import bpy
from bpy.props import StringProperty

HOST = None
KINDS = {'slider', 'toggle', 'enum', 'op', 'section', 'edit', 'background'}
POINTER = {'LEFTMOUSE', 'RIGHTMOUSE', 'MIDDLEMOUSE', 'MOUSEMOVE',
           'INBETWEEN_MOUSEMOVE', 'WHEELUPMOUSE', 'WHEELDOWNMOUSE'}


def install(host):
    global HOST
    HOST = host


def _redraw(context):
    HOST.tag_normal_detail_workspace_redraw(context.window)


def _settings(context):
    return context.scene.nose_toon_normal_settings


def _state(paint):
    return HOST._brush_shelf._state(paint)


def _property(settings, prop):
    return settings.bl_rna.properties.get(prop)


def _allowed(settings, prop):
    return bool(prop and _property(settings, prop) is not None
                and prop != 'rna_type' and not settings.is_property_readonly(prop))


class NOSE_NORMAL_OT_parameter_edit(bpy.types.Operator):
    bl_idname = 'nose_normal.parameter_edit'
    bl_label = '精确调整参数'
    bl_description = '精确输入数值、路径或选择对象'
    prop: StringProperty(options={'SKIP_SAVE'})
    title: StringProperty(options={'SKIP_SAVE'})

    @classmethod
    def description(cls, context, properties):
        return '精确输入数值、路径或选择对象；修改即时生效'

    def invoke(self, context, event):
        if self.prop == 'target_mesh' and HOST._active_normal_detail_paint_operator(context.window) is not None:
            self.report({'INFO'}, '请结束细修后再切换模型')
            return {'CANCELLED'}
        if not _allowed(_settings(context), self.prop):
            self.report({'WARNING'}, '此参数当前不可编辑')
            return {'CANCELLED'}
        return context.window_manager.invoke_popup(self, width=340)

    def draw(self, context):
        layout = self.layout
        settings = _settings(context)
        if not _allowed(settings, self.prop):
            layout.label(text='当前绘制会话已结束')
            return
        layout.label(text=self.title or '精确调整')
        layout.prop(settings, 'aux_normal_percentage' if self.prop=='aux_normal_blend' else self.prop, text='')
        layout.label(text='修改即时生效 · 点击外部关闭', icon='INFO')

    def execute(self, context):
        return {'FINISHED'}


def _handoff_to_native(state):
    # Native popups/file selectors own the rest of the mouse gesture. They can
    # consume its release, so retaining a shelf capture would lock future input
    # after the popup closes. The initiating press is already consumed here.
    state['capture'] = None
    state['parameter_drag'] = None


def release_transient(state):
    """Release UI pointer ownership without reverting applied values/positions."""
    state['capture'] = None
    state['parameter_drag'] = None
    state['dock_drag'] = None
    state['hover'] = None


def _popup(context, item, area, region, state):
    _handoff_to_native(state)
    with context.temp_override(area=area, region=region):
        bpy.ops.nose_normal.parameter_edit('INVOKE_DEFAULT',
            prop=item['prop'], title=item.get('title', item.get('label', '精确调整')))


def _slider_value(settings, item, x):
    rna = _property(settings, item['prop'])
    low = float(item.get('min', rna.soft_min))
    high = float(item.get('max', rna.soft_max))
    left, _bottom, width, _height = item.get('rail', item['rect'])
    fraction = min(1., max(0., (x - left) / max(1., width)))
    value = low + fraction * (high - low)
    step = float(item.get('step', 0.))
    if step > 0.:value = low + round((value - low) / step) * step
    value = min(high, max(low, value))
    value = min(float(rna.hard_max), max(float(rna.hard_min), value))
    if not math.isfinite(value):raise ValueError('无效参数值')
    return int(round(value)) if rna.type == 'INT' else value


def _set_slider(context, drag, event):
    settings = _settings(context)
    item = drag['item']
    x = float(event.mouse_x) - drag['region_x']
    if getattr(event, 'shift', False):
        # Slow movement around the value at mouse-down, without changing the
        # allowed parameter range or jumping when the pointer leaves the panel.
        x = drag['start_x'] + (x - drag['start_x']) * .1
    value = _slider_value(settings, item, x)
    if getattr(settings, item['prop']) != value:setattr(settings, item['prop'], value)


def _finish_auxiliary_drag(context,paint,drag):
    if drag and drag['item'].get('prop','').startswith('aux_normal_'):
        HOST._auxiliary_ui.commit(context,paint)


def _dispatch(context, item, area, region, state):
    settings = _settings(context)
    kind = item['kind']
    if kind in {'toggle', 'section'}:
        setattr(settings, item['prop'], not getattr(settings, item['prop']))
    elif kind == 'enum':
        setattr(settings, item['prop'], item['value'])
    elif kind == 'edit':
        _popup(context, item, area, region, state)
    elif kind == 'op':
        namespace, name = item['op'].split('.', 1)
        if namespace != 'nose_normal':raise ValueError('不支持的工具命令')
        # Any existing operator may invoke a confirmation, popup, file selector
        # or another modal tool. Release ownership before calling it, including
        # the immediate FINISHED/CANCELLED paths.
        _handoff_to_native(state)
        with context.temp_override(area=area, region=region):
            return getattr(getattr(bpy.ops, namespace), name)(
                item.get('execution', 'INVOKE_DEFAULT'), **item.get('kwargs', {}))


def intercept(context, paint, event, item=None, area=None, region=None, groom=None):
    """Consume parameter gestures before painting, including captured drags.

    Call before the shelf's ordinary pointer filter/capture. ``item`` is the
    current hit-test result and contains panel='parameters' for this panel.
    Existing strokes entering the panel are still finalized on mouse release.
    """
    state = _state(paint)
    if event.type == 'WINDOW_DEACTIVATE':
        _finish_auxiliary_drag(context,paint,state.get('parameter_drag'))
        release_transient(state)
        _redraw(context)
        return False
    drag = state.get('parameter_drag')
    if event.type == 'LEFTMOUSE' and event.value in {'PRESS', 'DOUBLE_CLICK'}:
        # A new press proves the previous gesture ended, even when another
        # window/popup consumed its release. Keep the last applied value.
        # A double-click on the same slider still opens precise input.
        same_slider = bool(drag and item and item.get('kind') == 'slider'
                           and item.get('prop') == drag['item'].get('prop')
                           and area == drag['area'] and region == drag['region'])
        if drag and (event.value == 'PRESS' or not same_slider):
            _finish_auxiliary_drag(context,paint,drag)
            state['parameter_drag'] = None
            drag = None
        if state.get('capture') == 'LEFTMOUSE':
            state['capture'] = None
    if drag:
        # Preview synchronization runs on the painting session's timer. A
        # parameter drag owns input, but must not pause live preview updates.
        if event.type == 'TIMER':return False
        try:
            if event.type in {'ESC', 'RIGHTMOUSE'} and event.value == 'PRESS':
                setattr(_settings(context), drag['item']['prop'], drag['original'])
                _finish_auxiliary_drag(context,paint,drag)
                state['parameter_drag'] = None
                # Swallow the matching release even outside the panel.
                state['capture'] = 'RIGHTMOUSE' if event.type == 'RIGHTMOUSE' else 'LEFTMOUSE'
            elif event.type in {'MOUSEMOVE', 'INBETWEEN_MOUSEMOVE'}:
                _set_slider(context, drag, event)
            elif event.type == 'LEFTMOUSE' and event.value == 'RELEASE':
                _finish_auxiliary_drag(context,paint,drag)
                state['parameter_drag'] = None
            elif event.type == 'LEFTMOUSE' and event.value == 'DOUBLE_CLICK':
                _finish_auxiliary_drag(context,paint,drag)
                state['parameter_drag'] = None
                _popup(context, drag['item'], drag['area'], drag['region'], state)
        except (AttributeError, ReferenceError, RuntimeError, ValueError, TypeError) as exc:
            _finish_auxiliary_drag(context,paint,drag)
            state['parameter_drag'] = None
            state['parameter_error'] = str(exc)
        _redraw(context)
        return True
    if item is None or item.get('panel') != 'parameters':return False
    if event.type not in POINTER:return False
    if state.get('capture'):return False  # Existing shelf gesture owns release.
    drawing = bool(getattr(paint, '_stroke_active', False)
                   or (groom is not None and getattr(groom, '_stroke', False)))
    if drawing:
        regenerate = (item.get('kind') == 'op' and item.get('op') == 'nose_normal.generate_toon_base'
                      and event.type == 'LEFTMOUSE' and event.value in {'PRESS', 'DOUBLE_CLICK'}
                      and item.get('enabled', True) and not item.get('disabled'))
        if regenerate:
            try:
                HOST._face_initialize_apply.finish_pending_interaction(context, paint)
            except Exception as exc:
                state['parameter_error'] = '生成前无法结算当前笔画：' + str(exc)
                _redraw(context)
                return True
        else:
            HOST._brush_shelf._break_segment(paint, groom)
            # Let the stroke owner commit. Its sample hit-test blocks panel pixels.
            return not (event.type == 'LEFTMOUSE' and event.value == 'RELEASE')
    try:
        if event.type in {'WHEELUPMOUSE', 'WHEELDOWNMOUSE'}:
            delta = 44. * float(item.get('ui_scale', 1.))
            delta *= -1 if event.type == 'WHEELUPMOUSE' else 1
            state['parameter_scroll'] = min(float(item.get('scroll_max', 0.)),
                max(0., float(state.get('parameter_scroll', 0.)) + delta))
        elif event.type == 'LEFTMOUSE' and event.value == 'DOUBLE_CLICK' and item['kind'] == 'slider':
            if item.get('enabled', True) and not item.get('disabled') and item['kind'] == 'slider':
                _popup(context, item, area, region, state)
        elif ((event.type in {'LEFTMOUSE', 'MIDDLEMOUSE', 'RIGHTMOUSE'} and event.value == 'PRESS')
              or (event.type == 'LEFTMOUSE' and event.value == 'DOUBLE_CLICK')):
            state['parameter_error'] = ''
            state['capture'] = event.type
            if event.type == 'LEFTMOUSE' and item.get('enabled', True) and not item.get('disabled'):
                if item['kind'] == 'slider':
                    settings = _settings(context)
                    drag = {'item': dict(item), 'original': getattr(settings, item['prop']),
                            'start_x': float(event.mouse_x)-region.x, 'region_x': region.x,
                            'area': area, 'region': region}
                    state['capture'] = None
                    state['parameter_drag'] = drag
                    _set_slider(context, drag, event)
                else:_dispatch(context, item, area, region, state)
    except (AttributeError, ReferenceError, RuntimeError, ValueError, TypeError) as exc:
        state['parameter_drag'] = None
        state['parameter_error'] = str(exc)
    _redraw(context)
    return True


CLASSES = (NOSE_NORMAL_OT_parameter_edit,)
