"""Compact brush-shape dock and an on-demand Essentials library.

Geometry contains no Blender state. The main shelf owns all pointer capture,
selection and popup lifetime so none of these controls can paint underneath.
"""
import math
from functools import lru_cache

PROFILE_ITEMS = (
    ('SOFT', '柔边', 'TEX_PAINT_SOFT'),
    ('HARD', '硬边', 'TEX_PAINT_HARD'),
    ('SOFT_PRESSURE', '柔边压感', 'TEX_PAINT_SOFT_PRESSURE'),
    ('HARD_PRESSURE', '硬边压感', 'TEX_PAINT_HARD_PRESSURE'),
    ('AIRBRUSH', '喷枪', 'TEX_AIRBRUSH'),
    ('PIXEL', '像素', 'TEX_PAINT_PIXEL'),
)
SHAPES = (('CIRCLE', '圆形'), ('ELLIPSE', '椭圆'), ('SQUARE', '方形'), ('DIAMOND', '菱形'))
LIBRARY_PAGES = (('BASIC', '基础'), ('ERASE', '擦除'), ('PIXEL', '像素'), ('UTILITIES', '功能'))
LIBRARY_ITEMS = {
    'BASIC': (('TEX_PAINT_SOFT', '柔边绘制'), ('TEX_PAINT_SOFT_PRESSURE', '柔边压感'),
              ('TEX_PAINT_HARD', '硬边绘制'), ('TEX_PAINT_HARD_PRESSURE', '硬边压感'),
              ('TEX_AIRBRUSH', '喷枪'), ('TEX_BLUR', '模糊'), ('TEX_SMEAR', '涂抹')),
    'ERASE': (('TEX_ERASE_HARD', '硬边擦除'), ('TEX_ERASE_HARD_PRESSURE', '压感擦除'),
              ('TEX_ERASE_SOFT', '柔边擦除')),
    'PIXEL': (('TEX_PAINT_PIXEL', '像素绘制'), ('TEX_ERASE_PIXEL', '像素擦除')),
    'UTILITIES': (('TEX_CLONE', '克隆'), ('TEX_FILL', '区域填充'), ('TEX_MASK', '保护蒙版')),
}


@lru_cache(maxsize=64)
def bottom_layout(width, height, scale, left=0, collapsed=False):
    """Two compact control rows; keep library access in the header."""
    scale = max(.65, min(2.5, float(scale)))
    if width < 180 or height < 180:
        return None
    if collapsed:
        w=min(190*scale,width-24*scale);h=34*scale
        x=float(left)+(width-w)*.5;y=22*scale
        return dict(rect=(x,y,w,h),header=(x+10*scale,y+4*scale,w-20*scale,h-8*scale),
                    scale=scale,collapsed=True,tabs=[],subtabs=[],buttons=[],tips=[])
    pad = 12 * scale
    gap = 6 * scale
    panel_w = min(760 * scale, width - 24 * scale)
    inner = panel_w - 2 * pad
    columns = 6 if inner >= 480 * scale else 3
    rows = math.ceil(len(PROFILE_ITEMS) / columns)
    header_h, card_h, shape_h, footer_h = 27 * scale, 52 * scale, 24 * scale, 16 * scale
    panel_h = pad * 2 + header_h + rows * card_h + (rows - 1) * gap + 6 * scale + shape_h + footer_h
    if panel_h > height * .46 and scale > .66:
        return bottom_layout(width, height, max(.65, scale * .8), left, collapsed)
    if panel_h > height * .6:
        return None
    x = float(left) + (width - panel_w) * .5
    y = max(10 * scale, min(22 * scale, height * .028))
    header_y = y + panel_h - pad - header_h
    library_w = min(96 * scale, inner * .28)
    buttons = [{'kind': 'library_toggle', 'id': 'BRUSH_LIBRARY', 'label': '笔刷库',
                'rect': (x + panel_w - pad - library_w, header_y + 3 * scale, library_w, 22 * scale)}]
    grid_top = header_y - 2 * scale
    bw = (inner - (columns - 1) * gap) / columns
    for i, (key, label, preview) in enumerate(PROFILE_ITEMS):
        row, col = divmod(i, columns)
        buttons.append({'kind': 'profile', 'id': key, 'label': label, 'preview': preview,
                        'rect': (x + pad + col * (bw + gap), grid_top - (row + 1) * card_h - row * gap, bw, card_h)})
    shapes_y = grid_top - rows * card_h - (rows - 1) * gap - 6 * scale - shape_h
    shape_label_w = 35 * scale
    shape_w = (inner - shape_label_w - gap * 3) / 4
    tips = [{'kind': 'tip', 'id': key, 'label': label,
             'rect': (x + pad + shape_label_w + i * (shape_w + gap), shapes_y, shape_w, shape_h)}
            for i, (key, label) in enumerate(SHAPES)]
    return {'rect': (x, y, panel_w, panel_h), 'header': (x + pad, header_y, inner - library_w - 12 * scale, header_h),
            'status': (x + pad, y + 7 * scale), 'scale': scale, 'buttons': buttons, 'tips': tips,
            'shape_label': (x + pad, shapes_y + 7 * scale), 'subtabs': [], 'tabs': []}


def library_layout(width, height, scale, left=0, bottom=None, category='BASIC'):
    """Library floats immediately above the dock, inside the visible canvas."""
    return _library_layout(float(width), float(height), float(scale), float(left),
                           tuple(bottom['rect']) if bottom else None, str(category))


@lru_cache(maxsize=64)
def _library_layout(width, height, scale, left, bottom_rect, category):
    scale = max(.65, min(2.5, scale))
    if width < 180 or height < 260:
        return None
    pad, gap = 12 * scale, 7 * scale
    panel_w = min(590 * scale, width - 24 * scale)
    inner = panel_w - 2 * pad
    columns = 4 if inner >= 360 * scale else 3 if inner >= 235 * scale else 2
    items = LIBRARY_ITEMS.get(category, LIBRARY_ITEMS['BASIC'])
    rows = math.ceil(len(items) / columns)
    header_h, tabs_h, card_h, footer_h = 29 * scale, 27 * scale, 72 * scale, 23 * scale
    panel_h = pad * 2 + header_h + tabs_h + gap + rows * card_h + (rows - 1) * gap + footer_h
    anchor_y = bottom_rect[1] + bottom_rect[3] + 9 * scale if bottom_rect else 18 * scale
    if anchor_y + panel_h > height - 10 * scale and scale > .66:
        return _library_layout(width, height, max(.65, scale * .8), left, bottom_rect, category)
    # Small viewports may overlap the bottom dock. Hit testing gives this
    # foreground panel priority, and it always retains its close control.
    y = max(8 * scale, min(anchor_y, height - panel_h - 10 * scale))
    if panel_h > height - 16 * scale:
        return None
    anchor_x = bottom_rect[0] + bottom_rect[2]*.5 - panel_w*.5 if bottom_rect else left + (width-panel_w)*.5
    x = max(left+8*scale,min(anchor_x,left+width-panel_w-8*scale))
    header_y = y + panel_h - pad - header_h
    buttons = [{'kind': 'library_toggle', 'id': 'BRUSH_LIBRARY', 'label': '收起',
                'rect': (x + panel_w - pad - 46 * scale, header_y + 3 * scale, 46 * scale, 22 * scale)}]
    tab_w = (inner - 3 * gap) / 4
    subtabs = [{'kind': 'texture_page', 'id': key, 'label': label,
                'rect': (x + pad + i * (tab_w + gap), header_y - tabs_h, tab_w, tabs_h - 3 * scale)}
               for i, (key, label) in enumerate(LIBRARY_PAGES)]
    top = header_y - tabs_h - gap
    bw = (inner - gap * (columns - 1)) / columns
    for i, (key, label) in enumerate(items):
        row, col = divmod(i, columns)
        buttons.append({'kind': 'texture_brush', 'id': key, 'label': label,
                        'rect': (x + pad + col * (bw + gap), top - (row + 1) * card_h - row * gap, bw, card_h)})
    return {'rect': (x, y, panel_w, panel_h), 'header': (x + pad, header_y, inner - 58 * scale, header_h),
            'status': (x + pad, y + 10 * scale), 'scale': scale, 'buttons': buttons, 'subtabs': subtabs,
            'tabs': [], 'tips': [], 'category': category}


def _panel(shelf, layout):
    x, y, w, h = layout['rect']
    s = layout['scale']
    shelf._box((x - s, y - 3 * s, w + 2 * s, h + 5 * s), (.005, .008, .013, .42), 11 * s)
    shelf._box(layout['rect'], (.13, .17, .21, .98), 10 * s)
    shelf._box((x + s, y + s, w - 2 * s, h - 2 * s), (.035, .045, .06, .98), 9 * s)


def _label(shelf, text, rect, scale, color, size=11):
    x, y, w, h = rect
    shelf.blf.size(0, size * scale)
    tw = shelf.blf.dimensions(0, text)[0]
    shelf._text(text, x + max(4 * scale, (w - tw) * .5), y + max(4 * scale, (h - size * scale) * .5),
                size * scale, color, w - 8 * scale)


def _library_button(shelf, item, scale, state):
    hover = state.get('hover') == item['id']
    selected = bool(state.get('library_open'))
    shelf._box(item['rect'], (.11, .20, .23, 1.) if selected else (.095, .13, .16, 1.) if hover else (.067, .09, .12, 1.), 4 * scale)
    _label(shelf, item['label'] + ('  ▴' if selected and item['label'] != '收起' else ''), item['rect'], scale, (.76, .9, .92, 1.))


def draw_bottom(shelf, layout, settings, state, grooming=False):
    if layout is None:
        return
    _panel(shelf, layout)
    s = layout['scale']
    if layout.get('collapsed'):
        x,y,w,h=layout['rect']
        shelf._text('笔刷形态',x+13*s,y+12*s,11*s,(.82,.89,.94,1.),w-40*s)
        return
    mod = shelf.HOST._texture_brushes
    shadow = not grooming and str(settings.normal_detail_brush_mode).startswith('SHADOW_')
    color = shelf.HOST._tool_ui.COLORS['groom' if grooming else 'shadow' if shadow else 'paint']
    white, muted = (.91, .94, .97, 1.), (.54, .62, .7, 1.)
    disabled = grooming or settings.normal_detail_brush_mode == 'FILL'
    active = mod.active_profile(settings)
    hx, hy, hw, hh = layout['header']
    shelf._box((hx, hy + 9 * s, 3 * s, 10 * s), (*color, 1.), s)
    title = '方向梳理 · 独立笔刷' if grooming else mod.function_caption(settings) + '  +  ' + mod.profile_caption(settings)
    if settings.normal_detail_brush_mode == 'FILL' and not grooming:
        title = '区域填充 · 整个有效范围'
    shelf._text(title, hx + 10 * s, hy + 9 * s, 12 * s, white, hw - 10 * s)
    profile_defs = {p['id']: p for p in mod.PROFILES}
    for item in layout['buttons']:
        if item['kind'] == 'library_toggle':
            _library_button(shelf, item, s, state)
            continue
        bx, by, bw, bh = item['rect']
        selected = not disabled and active == item['id']
        hover = not disabled and state.get('hover') == item['id']
        shelf._box(item['rect'], (*tuple(.05+c*.35 for c in color),1.) if selected else (.14, .19, .24, 1.) if hover else (.067, .085, .11, 1.), 5 * s)
        if selected:
            shelf._box((bx + 1 * s, by + 1 * s, bw - 2 * s, bh - 2 * s), (*tuple(.04+c*.13 for c in color),1.), 4 * s)
        icon_size = min(29 * s, bw - 12 * s)
        shelf._texture_preview(item['preview'], (bx + (bw - icon_size) * .5, by + bh - icon_size - 3 * s, icon_size, icon_size), .32 if disabled else 1.)
        _label(shelf, item['label'], (bx, by + 1 * s, bw, 18 * s), s, (.32, .38, .44, 1.) if disabled else white if selected else (.73, .8, .87, 1.), 10)
        if selected:
            shelf._box((bx + bw - 7 * s, by + bh - 7 * s, 3 * s, 3 * s), (*color, 1.), 1.5 * s)
    sx, sy = layout['shape_label']
    shelf._text('笔头', sx, sy, 10 * s, muted)
    for item in layout['tips']:
        bx, by, bw, bh = item['rect']
        selected = not disabled and settings.normal_detail_brush_shape == item['id']
        hover = not disabled and state.get('hover') == item['id']
        shelf._box(item['rect'], (*tuple(.04+c*.18 for c in color),1.) if selected else (.095, .125, .15, 1.) if hover else (.048, .064, .082, 1.), 4 * s)
        glyph_size = min(13 * s, bw * .25)
        text_visible = bw >= 60 * s
        glyph_x = bx + 10 * s if text_visible else bx + (bw - glyph_size) * .5
        shelf.icon_draw.draw('TIP_' + item['id'], (glyph_x, by + (bh - glyph_size) * .5, glyph_size, glyph_size), (.3, .35, .4, 1.) if disabled else (*color, 1.) if selected else muted)
        if text_visible:
            shelf._text(item['label'], bx + 30 * s, by + 7 * s, 10 * s, (.3, .35, .4, 1.) if disabled else white if selected else muted, bw - 35 * s)
    if state.get('hover_description'):
        hint = state['hover_description']
    elif disabled:
        hint = '梳理使用独立参数；选择左侧法线功能后搭配笔刷。' if grooming else '填充作用于整个有效范围，不使用局部笔头。'
    elif state.get('hover') in profile_defs:
        hint = profile_defs[state['hover']]['description']
    elif state.get('hover') in dict(SHAPES):
        hint = '调整笔头轮廓，保留当前法线功能与绘制方式。'
    elif shelf.brush_icons.DESCRIPTIONS.get(state.get('hover')):
        hint = shelf.brush_icons.DESCRIPTIONS[state['hover']]
    else:
        radius = settings.normal_detail_pixel_radius if settings.normal_detail_pixel_snap else settings.normal_detail_brush_radius
        radius = settings.normal_detail_brush_radius
        hint = '半径 %d px  ·  强度 %d%%  ·  硬度 %d%%' % (radius, round(settings.normal_detail_brush_strength * 100), round(settings.normal_detail_brush_hardness * 100))
    shelf._text(hint, *layout['status'], 9 * s, muted, layout['rect'][2] - 24 * s)


def draw_library(shelf, layout, settings, state, grooming=False):
    if layout is None:
        return
    _panel(shelf, layout)
    s = layout['scale']
    white, muted = (.91, .94, .97, 1.), (.54, .62, .7, 1.)
    accent = shelf.HOST._tool_ui.COLORS['preview']
    hx, hy, hw, hh = layout['header']
    shelf._text('笔刷库', hx, hy + 10 * s, 13 * s, white, hw)
    if hw > 220 * s:
        shelf._text('绘制方式与功能预设', hx + 68 * s, hy + 10 * s, 10 * s, muted, hw - 72 * s)
    category = layout['category']
    for item in layout['subtabs']:
        bx, by, bw, bh = item['rect']
        selected = item['id'] == category
        hover = item['id'] == state.get('hover')
        shelf._box(item['rect'], (.1, .18, .2, 1.) if selected else (.09, .115, .145, 1.) if hover else (.055, .072, .09, 1.), 4 * s)
        _label(shelf, item['label'], item['rect'], s, white if selected else muted)
        if selected:
            shelf._box((bx + bw * .28, by, bw * .44, 2 * s), (*accent, 1.), s)
    selected_asset = shelf.HOST._texture_brushes.active_brush(settings) if not grooming else ''
    for item in layout['buttons']:
        if item['kind'] == 'library_toggle':
            _library_button(shelf, item, s, state)
            continue
        bx, by, bw, bh = item['rect']
        disabled = bool(item.get('disabled'))
        selected = item['id'] == selected_asset and not disabled
        hover = item['id'] == state.get('hover') and not disabled
        shelf._box(item['rect'], (.14, .27, .28, 1.) if selected else (.14, .19, .24, 1.) if hover else (.07, .09, .115, 1.), 6 * s)
        if selected:
            shelf._box((bx + s, by + s, bw - 2 * s, bh - 2 * s), (.065, .135, .15, 1.), 5 * s)
        icon_size = min(44 * s, bw - 14 * s)
        shelf._texture_preview(item['id'], (bx + (bw - icon_size) * .5, by + bh - icon_size - 5 * s, icon_size, icon_size), .3 if disabled else 1.)
        _label(shelf, item['label'], (bx, by + 3 * s, bw, 19 * s), s, (.31, .37, .42, 1.) if disabled else white if selected else (.73, .8, .87, 1.))
    hovered = shelf.HOST._texture_brushes.BY_ID.get(state.get('hover'), {})
    hovered_item = next((item for item in layout['buttons'] if item['id'] == state.get('hover')), {})
    hint = hovered_item.get('disabled_reason') or hovered.get('description') or '柔硬、压感、喷枪搭配当前功能；功能预设切换对应操作。'
    shelf._text(hint, *layout['status'], 9 * s, muted, layout['rect'][2] - 24 * s)


def shutdown():
    bottom_layout.cache_clear()
    _library_layout.cache_clear()
