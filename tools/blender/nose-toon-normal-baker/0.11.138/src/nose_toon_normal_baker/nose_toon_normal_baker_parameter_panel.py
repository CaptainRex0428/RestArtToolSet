"""Local dark-card parameter panel, sharing the viewport shelves' visual language.

Only the layout is generated here. The input module changes the existing RNA
properties, so every field retains its normal update callback and semantics.
"""
import math
import bpy
from . import nose_toon_normal_baker_icon_draw as icon_draw

HOST = None


class NOSE_NORMAL_OT_parameter_legacy(bpy.types.Operator):
    bl_idname = 'nose_normal.parameter_legacy'
    bl_label = 'GFN 模板与区域'
    bl_description = '展开 GFN 模板专用的区域、剖面与 SDF 设置'

    def execute(self, context):
        return {'FINISHED'}

    def invoke(self, context, event):
        return context.window_manager.invoke_popup(self, width=420)

    def draw(self, context):
        HOST._tool_ui.draw_legacy(self.layout, context, context.scene.nose_toon_normal_settings)


def install(host):
    global HOST
    HOST = host


def preferred_width(width, scale):
    """The same comfortable card width on large views, with a compact lower bound."""
    return min(280.0 * scale, max(224.0 * scale, width * .29), max(1.0, width - 24.0 * scale))


def _get(settings, prop, fallback=None):
    return getattr(settings, prop, fallback)


def _numeric(settings, prop):
    rna = settings.bl_rna.properties.get(prop)
    value = float(getattr(settings, prop))
    lo = float(getattr(rna, 'soft_min', 0.0))
    hi = float(getattr(rna, 'soft_max', 1.0))
    if not math.isfinite(lo) or abs(lo) > 1.e8: lo = -math.pi if getattr(rna, 'subtype', '') == 'ANGLE' else 0.
    if not math.isfinite(hi) or abs(hi) > 1.e8: hi = math.pi if getattr(rna, 'subtype', '') == 'ANGLE' else max(1., abs(value) * 2.)
    if hi <= lo: hi = lo + 1.
    return lo, hi, getattr(rna, 'type', '') == 'INT', getattr(rna, 'subtype', '') == 'ANGLE'


def build_layout(width, height, scale, settings, scene, scroll=0., left=0., bottom=0.):
    """Generate hit rectangles in region coordinates; all scrolling is local."""
    scale = max(.5, float(scale))
    margin, pad, gap = 12. * scale, 12. * scale, 5. * scale
    pw = preferred_width(width, scale)
    px = left + width - pw - margin
    top = height - margin
    max_height = max(80. * scale, height - bottom - margin * 2.)
    inner = pw - pad * 2.
    raw = []
    y = 0.
    grooming = bool(scene.get('nose_normal_groom_active', False))
    mode = str(_get(settings, 'normal_detail_brush_mode', 'RAISE'))
    shadow = not grooming and mode.startswith('SHADOW_')
    target = _get(settings, 'target_mesh')
    universal = target is not None and HOST._universal.is_universal(target)

    def add(kind, label='', h=27., **kw):
        nonlocal y
        item = dict(kind=kind, label=label, rect=(0., y, inner, h * scale), panel='parameters')
        item.update(kw)
        item.setdefault('id', 'PARAM:' + str(item.get('prop') or item.get('op') or len(raw)) + (':' + str(item['value']) if 'value' in item else ''))
        raw.append(item)
        y += h * scale + gap
        return item

    def label(text, color=None, h=19.):
        return add('label', text, h=h, color=color)

    def slider(prop, title, percent=False, **kw):
        if not hasattr(settings, prop): return
        lo, hi, integer, angle = _numeric(settings, prop)
        return add('slider', title, h=33., prop=prop, min=lo, max=hi, step=1 if integer else 0,
                   integer=integer, angle=angle, percent=percent, **kw)

    def toggle(prop, title, **kw):
        if hasattr(settings, prop): return add('toggle', title, prop=prop, **kw)

    def op(identifier, title, **kw):
        return add('op', title, op=identifier, **kw)

    def edit(prop, title, **kw):
        if hasattr(settings, prop): return add('edit', title, prop=prop, title=title, **kw)

    def row(entries, h=27.):
        nonlocal y
        count = len(entries)
        rw = (inner - gap * (count - 1)) / count
        for index, entry in enumerate(entries):
            item = dict(rect=(index * (rw + gap), y, rw, h * scale), panel='parameters')
            item.update(entry)
            item.setdefault('id', 'PARAM:' + str(item.get('prop') or item.get('op') or len(raw)) + ':' + str(item.get('value', item.get('kwargs', {}))))
            raw.append(item)
        y += h * scale + gap

    def enum(prop, title=None, enabled=True, items=None):
        if not hasattr(settings, prop): return
        if title: label(title, h=17.)
        if items is None:
            rna = settings.bl_rna.properties.get(prop)
            items = [(v.identifier, v.name) for v in rna.enum_items]
        entries = [dict(kind='enum', prop=prop, value=ident, label=name, enabled=enabled) for ident, name in items]
        for start in range(0, len(entries), 2): row(entries[start:start + 2])

    def section(prop, title, glyph, color):
        nonlocal y
        y += 5 * scale
        add('section', title, h=29., prop=prop, glyph=glyph, accent=color)
        return bool(_get(settings, prop, False))

    edit('target_mesh', '模型', enabled=False)
    label('脸部细修' if target is not None and target.get('nose_normal_target_kind', 'FACE') == 'FACE' else '其他模型细修')
    row([dict(kind='op', label='结束细修', op='nose_normal.finish_detail_paint', glyph='RESTORE'),
         dict(kind='op', label='聚焦模型', op='nose_normal.frame_detail_target', glyph='RANGE_ALL')], h=29.)
    if target is not None and target.get('nose_normal_target_kind', 'FACE') == 'FACE':
        op('nose_normal.generate_toon_base', '生成二次元基础法线', glyph='MATCH_NORMAL', accent='direction', h=32.)
        op('nose_normal.shadow_atlas_config', '阴影图集生成法线', glyph='PAGE_PRESETS', accent='shadow', h=32.)
    if target is not None and target.get('nose_normal_shadow_atlas_active', False):
        selected = not grooming and mode == 'SHADOW_SMOOTH'
        op('nose_normal.shadow_atlas_smooth_tool',
           '顺滑 SDF 阴影 · 已选中' if selected else '顺滑 SDF 阴影（减少碎块）',
           glyph='SHADOW_SMOOTH', accent='shadow', selected=selected, h=32.)
    if section('tool_ui_auxiliary', '辅助法线融合', 'MATCH_NORMAL', 'direction'):
        auxiliary_image=_get(settings,'aux_normal_image')
        label(auxiliary_image.name if auxiliary_image else '导入一张法线贴图作为辅助层')
        row([dict(kind='op',label='替换贴图' if auxiliary_image else '导入贴图',op='nose_normal.auxiliary_normal_import',glyph='CLONE'),
             dict(kind='op',label='移除',op='nose_normal.auxiliary_normal_clear',glyph='RESTORE',enabled=auxiliary_image is not None)])
        slider('aux_normal_blend','融合百分比',percent=True)
        op('nose_normal.auxiliary_normal_config','UV / 法线空间设置',glyph='PAGE_PRESETS')
        label('0% 插件法线 · 100% 辅助法线')
        if scene.get('nose_normal_auxiliary_error'):label(str(scene['nose_normal_auxiliary_error']),color=(.94,.47,.42,1.))
    row([dict(kind='op', label='法线绘制', op='nose_normal.select_detail_tool', kwargs={'mode': ''}, selected=not grooming and not shadow, glyph='RAISE', mode_tab=True),
         dict(kind='op', label='方向梳理', op='nose_normal.select_detail_tool', kwargs={'mode': 'GROOM'}, selected=grooming, glyph='GROOM', accent='groom', mode_tab=True),
         dict(kind='op', label='阴影塑形', op='nose_normal.select_detail_tool', kwargs={'mode': 'SHADOW_DRAG'}, selected=shadow, glyph='SHADOW_DRAG', accent='shadow', mode_tab=True)], h=52.)
    caption = '方向梳理' if grooming else HOST._texture_brushes.function_caption(settings)
    profile = '右键拖动调半径 · Ctrl 擦除' if grooming else HOST._texture_brushes.profile_caption(settings)
    add('current', caption, h=43., detail=profile, glyph='GROOM' if grooming else {'PAINT_HEIGHT':'RAISE', 'FILL':'PLANE'}.get(mode, mode), accent='groom' if grooming else 'shadow' if shadow else 'paint')
    history = str(scene.get('nose_normal_undo_status', ''))
    label(history.split(' · ', 2)[0] + ' · ' + history.split(' · ', 2)[1] if history else 'Ctrl Z 撤销 · Ctrl Shift Z 重做')
    if grooming or mode != 'FILL':
        # One canonical screen-pixel radius is shared by normal, groom and
        # shadow sculpting. Pixel snapping only snaps the UV sample position;
        # it must not silently switch the brush into a second size unit.
        slider('normal_detail_brush_radius', '半径 · px')
    slider('groom_brush_strength' if grooming else 'normal_detail_brush_strength', '强度', percent=True)
    if grooming:
        slider('groom_influence', '法线影响', percent=True)
    else:
        if mode != 'FILL': slider('normal_detail_brush_hardness', '硬度', percent=True)
        if mode in {'PAINT_HEIGHT','FILL'}: slider('normal_detail_paint_value', '目标高度')
    if grooming:
        count = getattr(HOST._groom._ACTIVE, '_last_stamp_count', None)
        if count is not None: label(('已更新 %d 个顶点' % count) if count else '未命中可梳理顶点')
    elif shadow:
        label('右键调大小 · Ctrl 反向 · Shift 顺滑')
        label('按当前灯光塑形 · 修改写入法线')
    elif mode in {'FLATTEN', 'MATCH_NORMAL', 'CLONE'}: label('Ctrl + 左键取样')
    elif mode == 'FREEZE_MASK': label('涂刷冻结 · Ctrl 擦除')
    elif mode == 'TWIST': label('按住左右拖动旋转')
    else: label('右键拖动调节半径')
    if section('tool_ui_brush_options', '画笔选项', 'PAGE_SHAPE', 'paint'):
        if not grooming:
            if _get(settings, 'normal_detail_brush_shape') == 'ELLIPSE': slider('normal_detail_brush_aspect', '椭圆比例')
            if _get(settings, 'normal_detail_brush_shape') != 'CIRCLE': slider('normal_detail_brush_rotation', '笔头旋转')
            slider('normal_detail_brush_falloff', '边缘衰减')
            if not shadow: slider('normal_detail_depth', '全层凹凸深度')
        toggle('normal_detail_use_pressure', '压感强度')
        if not grooming: toggle('normal_detail_use_pressure_size', '压感半径')
        label('Ctrl Z 撤销 · Ctrl Shift Z 重做')
    if section('tool_ui_protection', '保护与对称', 'FREEZE_MASK', 'protect'):
        row([dict(kind='op', label='解除全部', op='nose_normal.clear_detail_freeze', enabled=not grooming, glyph='RESTORE'),
             dict(kind='op', label='使用说明', op='nose_normal.protection_help', glyph='RANGE_ALL')])
        enum('normal_detail_paint_symmetry', enabled=not grooming)
        valid_region = HOST._tool_ui._region_available(settings)
        row([dict(kind='enum', label='整个模型', prop='normal_detail_mask_mode', value='WHOLE_HEAD', enabled=not grooming),
             dict(kind='enum', label='黄色区域', prop='normal_detail_mask_mode', value='YELLOW_REGION', enabled=not grooming and valid_region)])
        if grooming: label('保护与对称仅影响普通法线画笔')
        elif not valid_region:
            if _get(settings, 'normal_detail_mask_mode') == 'YELLOW_REGION':
                label('当前区域无效，绘制不可用', color=(.94,.47,.42,1.))
            else: label('黄色区域需先配置封闭曲线')
    if section('tool_ui_preview', '预览与灯光', 'RANGE_ALL', 'preview'):
        slider('shadow_sculpt_shadow_opacity' if shadow else 'shadow_layer_opacity', '黑白阴影', percent=True)
        slider('shadow_sculpt_normal_opacity' if shadow else 'normal_layer_opacity', '法线颜色', percent=True)
        enum('normal_direction_display', '法线颜色空间')
        toggle('groom_guides_visible', '显示引导线')
        if _get(settings, 'groom_guides_visible', False):
            slider('groom_guide_length', '引导线长度')
            slider('groom_guide_opacity', '引导线透明度', percent=True)
        enum('sdf_preview_light_mode', '灯光来源')
        if _get(settings, 'sdf_preview_light_mode') == 'OBJECT':
            edit('shadow_preview_light_object', '灯光')
            op('nose_normal.pick_preview_light', '使用选中灯光')
        else:
            for axis in 'xyz': slider('shadow_preview_light_rotation_' + axis, '灯光旋转 · ' + axis.upper())
        toggle('shadow_preview_invert_light', '反转光照')
        slider('shadow_preview_threshold', '明暗阈值')
        slider('shadow_preview_softness', '阴影柔和度')
        enum('shadow_preview_resolution', '阴影预览分辨率')
        op('nose_normal.sync_detail_preview_view', '刷新预览', glyph='RESTORE')
    if section('tool_ui_export', '输出', 'PLANE', 'export'):
        edit('output_dir', '输出目录')
        edit('sdf_package_name', '文件名称')
        rna = settings.bl_rna.properties.get('resolution')
        if rna is not None and rna.type == 'ENUM': enum('resolution', '法线分辨率')
        else: slider('resolution', '法线分辨率')
        toggle('flip_green', '翻转绿色通道')
        toggle('normal_detail_export_height', '同时导出高度')
        op('nose_normal.export_painted_normal', '导出法线 PNG', glyph='PLANE')
        if section('tool_ui_package', '引擎包与光照验证', 'PLANE', 'export'):
            edit('sdf_tile_resolution', '分块分辨率')
            op('nose_normal.validate_sdf_light_set', '验证灯光组')
            op('nose_normal.export_ue_toon_package', '导出引擎包')
    if section('tool_ui_options', '高级', 'PAGE_PRESETS', 'export'):
        edit('normal_detail_undo_steps', '撤销步数')
        edit('normal_detail_undo_memory_mb', '撤销缓存 · MB')
        label('Ctrl+Z 撤销 · Ctrl+Shift+Z 重做')
        history = str(scene.get('nose_normal_undo_status', ''))
        if history: label(history)
        enum('single_view_shadow_update', '阴影更新')
        enum('normal_detail_backend', '绘制后端')
        label(str(_get(settings, 'normal_detail_gpu_status', '尚未初始化')))
        paint_hz = float(scene.get('nose_normal_detail_gpu_paint_hz', 0.))
        paint_ms = float(scene.get('nose_normal_detail_gpu_paint_p95_ms', 0.))
        if paint_hz > 0 or paint_ms > 0: label('GPU %.1f Hz · p95 %.2f ms' % (paint_hz, paint_ms))
        sdf_hz = float(scene.get('nose_normal_detail_gpu_sdf_hz', 0.))
        sdf_ms = float(scene.get('nose_normal_detail_gpu_sdf_p95_ms', 0.))
        if sdf_hz > 0 or sdf_ms > 0: label('SDF %.1f Hz · p95 %.2f ms' % (sdf_hz, sdf_ms))
        status = str(scene.get('nose_normal_detail_perf_status', ''))
        if status and paint_hz <= 0 and sdf_hz <= 0: label(status)
        head_status = str(scene.get('nose_normal_detail_head_status', ''))
        if head_status: label(head_status)
        if universal:
            label('基础法线 · 当前模型表面')
            label('绘制 UV · ' + str(HOST.active_uv_map_name(target)))
            if target.get('nose_normal_paint_target_owned', False): label('修饰器绘制副本 · 原模型已保留')
        op('nose_normal.clear_detail_height', '清空法线绘制', glyph='RESTORE', accent='groom')
        op('nose_normal.clear_groom', '清空方向梳理', glyph='GROOM', accent='groom')
    if section('tool_ui_gfn', '卡通阴影与区域', 'TILT', 'direction'):
        label('统一 GFN 阴影算法')
        if target is not None and target.get('nose_normal_target_kind', 'FACE') == 'FACE':
            op('nose_normal.parameter_legacy', '打开曲线与区域设置', glyph='TILT')
            label('重新识别 / 四点校准：先结束细修')
        else:
            label('其他模式 · 不使用脸部曲线')

    header_h, footer_h = 40. * scale, 24. * scale
    content_h = y - gap
    panel_h = min(max_height, content_h + header_h + footer_h + pad)
    viewport_h = max(1., panel_h - header_h - footer_h - pad)
    scroll_max = max(0., content_h - viewport_h)
    scroll = min(max(float(scroll), 0.), scroll_max)
    py = top - panel_h
    content_top = top - header_h
    content_bottom = py + footer_h + pad
    items = []
    for item in raw:
        ix, iy, iw, ih = item['rect']
        rect = (px + pad + ix, content_top - iy - ih + scroll, iw, ih)
        # Exclude partly visible controls from both drawing and hit-testing. A
        # folded section can therefore never activate a hidden control below it.
        if rect[1] < content_bottom - .01 or rect[1] + ih > content_top + .01: continue
        item['rect'] = rect
        if item['kind'] == 'slider':
            item['rail'] = (rect[0] + 8 * scale, rect[1] + 6 * scale, rect[2] - 16 * scale, 3 * scale)
        item['scroll_max'] = scroll_max
        item['ui_scale'] = scale
        items.append(item)
    background = dict(id='PARAM:BACKGROUND', kind='background', rect=(px, py, pw, panel_h), panel='parameters', scroll_max=scroll_max, ui_scale=scale)
    items.append(background)
    return dict(rect=(px, py, pw, panel_h), items=items, scale=scale,
                scroll=scroll, scroll_max=scroll_max, content_height=content_h,
                viewport=(px + pad, content_bottom, inner, viewport_h),
                header=(px + pad, top - 29. * scale), footer=(px + pad, py + 9. * scale))


def _display(settings, item):
    value = getattr(settings, item.get('prop', ''), None)
    if value is None: return '未选择'
    if item.get('percent'): return str(round(float(value) * 100.)) + '%'
    if item.get('angle'): return ('%.1f°' % math.degrees(float(value)))
    if isinstance(value, bool): return '开启' if value else '关闭'
    if isinstance(value, int) or item.get('integer'): return str(int(value))
    if isinstance(value, float):
        return format(value, '.4g')
    if hasattr(value, 'name'): return value.name
    return str(value) or '未设置'


def draw(shelf, layout, settings, scene, state=None):
    """Render using exactly the shelf's panel, rounded cards and line icons."""
    state = state or {}
    scale = layout['scale']
    white, muted, faint = (.91,.94,.98,1.), (.55,.62,.71,1.), (.31,.37,.44,1.)
    colors = HOST._tool_ui.COLORS
    accent = colors['groom' if bool(scene.get('nose_normal_groom_active', False)) else 'shadow' if str(settings.normal_detail_brush_mode).startswith('SHADOW_') else 'paint']
    shelf._panel(layout['rect'], scale)
    hx, hy = layout['header']
    shelf._box((hx,hy,3*scale,12*scale), (*accent,1.), 1.5*scale)
    shelf._text('绘制参数',hx+10*scale,hy,12*scale,white)
    version='v'+'.'.join(map(str,HOST.bl_info['version']))
    shelf._text(version,layout['rect'][0]+layout['rect'][2]-92*scale,hy+scale,9*scale,muted)
    for item in layout['items']:
        kind=item['kind']
        if kind == 'background': continue
        x,y,w,h=item['rect']
        if kind == 'parameter_toggle':
            shelf._text('›',x+6*scale,y+4*scale,17*scale,muted)
            continue
        enabled=item.get('enabled',True) and not item.get('disabled',False)
        text_color=white if enabled else faint
        hover=state.get('hover') == item['id'] and enabled
        col=colors.get(item.get('accent','paint'),accent)
        if kind=='label':
            shelf._text(item['label'],x+2*scale,y+5*scale,9*scale,item.get('color') or muted,w-4*scale)
            continue
        if kind=='current':
            shelf._box(item['rect'],(.043,.061,.074,1.),6*scale)
            icon_draw.draw(item['glyph'],(x+9*scale,y+12*scale,24*scale,24*scale),(*col,1.))
            shelf._text(item['label'],x+42*scale,y+24*scale,12*scale,white,w-48*scale)
            shelf._text(item['detail'],x+42*scale,y+8*scale,10*scale,muted,w-48*scale)
            continue
        selected = bool(item.get('selected',False))
        if kind in {'enum','toggle','section'}:
            value=getattr(settings,item['prop'],None)
            selected=(value==item.get('value')) if kind=='enum' else bool(value)
        if kind=='section':
            shelf._box(item['rect'],(.047,.060,.079,1.),5*scale)
            icon_draw.draw(item['glyph'],(x+7*scale,y+7*scale,15*scale,15*scale),(*col,1.))
            shelf._text(item['label'],x+29*scale,y+9*scale,11*scale,white,w-50*scale)
            shelf._text('−' if selected else '+',x+w-18*scale,y+7*scale,14*scale,muted)
            continue
        if kind=='slider':
            shelf._box(item['rect'],(.058,.079,.104,1.) if hover else (.041,.054,.073,1.),5*scale)
            shelf._text(item['label'],x+8*scale,y+15*scale,10*scale,text_color,w*.60)
            val=_display(settings,item)
            import blf
            blf.size(0,10*scale)
            tw=blf.dimensions(0,val)[0]
            shelf._text(val,x+w-8*scale-tw,y+15*scale,10*scale,white)
            track=item['rail']
            shelf._box(track,(.105,.134,.163,1.),1.5*scale)
            value=float(getattr(settings,item['prop']))
            f=max(0.,min(1.,(value-item['min'])/max(1.e-12,item['max']-item['min'])))
            if f>0: shelf._box((track[0],track[1],track[2]*f,track[3]),(*accent,.9),1.5*scale)
            continue
        if kind=='edit':
            shelf._box(item['rect'],(.058,.079,.104,1.) if hover else (.041,.054,.073,1.),5*scale)
            shelf._text(item['label'],x+8*scale,y+9*scale,10*scale,muted,w*.4)
            shelf._text(_display(settings,item),x+w*.40,y+9*scale,10*scale,text_color,w*.60-22*scale)
            shelf._text('›',x+w-15*scale,y+7*scale,14*scale,muted)
            continue
        border=tuple(.10+c*.34 for c in col) if selected else (.14,.18,.23) if hover else (.075,.095,.12)
        shelf._box(item['rect'],(*border,1.),5*scale)
        shelf._box((x+scale,y+scale,w-2*scale,h-2*scale),(*tuple(.045+c*.09 for c in col),1.) if selected else (.052,.071,.098,1.) if hover else (.04,.054,.075,1.),4*scale)
        if item.get('mode_tab'):
            icon_draw.draw(item['glyph'],(x+(w-20*scale)*.5,y+h-26*scale,20*scale,20*scale),(*col,1.) if selected else text_color)
            import blf
            blf.size(0,10*scale)
            tw=blf.dimensions(0,item['label'])[0]
            shelf._text(item['label'],x+max(3*scale,(w-tw)*.5),y+8*scale,10*scale,text_color,w-6*scale)
            continue
        offset=8*scale
        if item.get('glyph'):
            icon_draw.draw(item['glyph'],(x+7*scale,y+(h-16*scale)*.5,16*scale,16*scale),(*col,1.) if selected else text_color)
            offset=28*scale
        if kind=='toggle':
            shelf._box((x+w-30*scale,y+(h-12*scale)*.5,22*scale,12*scale),(*col,.75) if selected else (.14,.18,.23,1.),6*scale)
            shelf._box((x+w-(18 if selected else 28)*scale,y+(h-8*scale)*.5,8*scale,8*scale),white if selected else muted,4*scale)
        shelf._text(item['label'],x+offset,y+(h-11*scale)*.5+scale,10*scale,text_color,w-offset-(36*scale if kind=='toggle' else 6*scale))
    fx,fy=layout['footer']
    error=state.get('parameter_error')
    shelf._text(str(error) if error else '拖动调节 · 双击输入 · 滚轮浏览',fx,fy,9*scale,(.94,.47,.42,1.) if error else muted,layout['rect'][2]-28*scale)
    if layout['scroll_max']>0:
        px,py,pw,ph=layout['rect']
        vx,vy,vw,vh=layout['viewport']
        thumb=max(24*scale,vh*vh/layout['content_height'])
        progress=layout['scroll']/layout['scroll_max']
        shelf._box((px+pw-6*scale,vy,2*scale,vh),(.10,.13,.17,1.),scale)
        shelf._box((px+pw-6*scale,vy+(vh-thumb)*(1-progress),2*scale,thumb),(.35,.43,.51,1.),scale)


CLASSES=(NOSE_NORMAL_OT_parameter_legacy,)

