"""Recognizable brush-effect outlines, independent of Blender and GPU APIs.

``glyph(key)`` returns immutable polylines in normalized [0, 1] coordinates,
with Y pointing upward. Render every polyline with the same stroke width
(about 1.6 px at 32 px); open ends and joins should be round. There are no
filled regions or embedded text. A repeated first point closes an outline.
The 0.10 margin leaves room for antialiasing and selection borders.
"""
from math import cos, sin, pi, hypot
from types import MappingProxyType


def _arrow(start, end, head=.13):
    dx,dy=end[0]-start[0],end[1]-start[1]
    length=hypot(dx,dy);dx,dy=dx/length,dy/length
    back=(end[0]-dx*head,end[1]-dy*head)
    return ((start,end),((back[0]-dy*head*.70,back[1]+dx*head*.70),end,
                         (back[0]+dy*head*.70,back[1]-dx*head*.70)))


def _arc(center, radius, start, end, steps=12):
    return tuple((center[0]+radius*cos((start+(end-start)*i/steps)*pi/180.),
                  center[1]+radius*sin((start+(end-start)*i/steps)*pi/180.))
                 for i in range(steps+1))


def _rect(x0,y0,x1,y1):
    return ((x0,y0),(x1,y0),(x1,y1),(x0,y1),(x0,y0))


def _curve(points):
    """Sample a cubic Bezier into a compact smooth polyline."""
    a,b,c,d=points
    return tuple(tuple((1-t)**3*a[j]+3*(1-t)**2*t*b[j]+3*(1-t)*t*t*c[j]+t**3*d[j]
                       for j in range(2)) for t in (i/12. for i in range(13)))


_GLYPHS = {
    # Surface silhouette and motion arrow occupy distinct bands.
    'RAISE': (((.12,.24),(.25,.24),(.34,.32),(.41,.44),(.50,.49),(.59,.44),(.66,.32),(.75,.24),(.88,.24)),)
             + _arrow((.50,.60),(.50,.88)),
    'LOWER': (((.12,.73),(.25,.73),(.34,.65),(.41,.53),(.50,.48),(.59,.53),(.66,.65),(.75,.73),(.88,.73)),)
             + _arrow((.50,.38),(.50,.11)),
    'SMOOTH': (((.12,.74),(.23,.86),(.36,.63),(.49,.85),(.62,.67),(.75,.78),(.88,.74)),
               ((.12,.24),(.88,.24))) + _arrow((.50,.59),(.50,.38),.10),
    # Texture-style smear: a short bump becomes a trailing directional stroke.
    'SMEAR': (_curve(((.13,.67),(.26,.85),(.45,.85),(.57,.67))),
              _curve(((.13,.38),(.38,.63),(.63,.25),(.86,.48))))
             + _arrow((.35,.20),(.87,.20),.10),
    # Broad relaxation: three irregular regions settle onto one smooth arc.
    'RELAX': (((.11,.76),(.24,.62),(.37,.81),(.51,.61),(.66,.80),(.88,.67)),
              _curve(((.11,.23),(.32,.39),(.66,.39),(.89,.23))))
             + _arrow((.26,.57),(.26,.39),.075)
             + _arrow((.74,.57),(.74,.39),.075),
    # Peak/trough amplitude, distinct from adding a new bump or cutting a groove.
    'AMPLIFY': (((.11,.48),(.25,.48),(.37,.78),(.50,.48),(.63,.18),(.75,.48),(.89,.48)),)
               + _arrow((.18,.67),(.18,.88),.08)
               + _arrow((.82,.32),(.82,.11),.08),
    'ATTENUATE': (((.11,.48),(.26,.48),(.38,.58),(.50,.48),(.62,.38),(.74,.48),(.89,.48)),)
                 + _arrow((.25,.88),(.25,.64),.09)
                 + _arrow((.75,.11),(.75,.32),.09),
    # Swirl bends a pair of interior structure lines around a circular gesture.
    'TWIST': (_arc((.50,.50),.36,-55,220,18),
              ((.13,.50),(.22,.25),(.42,.32)),
              _curve(((.37,.27),(.75,.34),(.24,.66),(.63,.73)))),
    # Continuous sloping plane anchored at the start of the stroke.
    'PLANE': (((.12,.20),(.61,.37),(.87,.66),(.38,.49),(.12,.20)),
              ((.38,.49),(.61,.37)),_arc((.18,.25),.055,0,360,10))
             + _arrow((.43,.63),(.72,.83),.11),
    'RESTORE': (_arc((.50,.49),.32,-48,229,17),
                ((.16,.52),(.29,.25),(.44,.38))),
    'DRAG': (((.12,.18),(.32,.18),(.41,.27),(.47,.38)),)
            + _arrow((.30,.41),(.82,.83),.18),
    'FLATTEN': (((.12,.24),(.88,.24)),((.27,.39),(.73,.39)))
               + _arrow((.50,.87),(.50,.53)),
    'PINCH': (((.50,.18),(.50,.82)),)
             + _arrow((.11,.50),(.38,.50),.11)
             + _arrow((.89,.50),(.62,.50),.11),
    'EXPAND': (((.50,.25),(.50,.75)),)
              + _arrow((.38,.50),(.11,.50),.11)
              + _arrow((.62,.50),(.89,.50),.11),
    'RIDGE': (((.12,.23),(.31,.23),(.50,.82),(.69,.23),(.88,.23)),
              ((.50,.30),(.50,.56))),
    'GROOVE': (((.12,.78),(.31,.78),(.50,.19),(.69,.78),(.88,.78)),
               ((.50,.43),(.50,.66))),
    'TILT': (((.12,.18),(.88,.18)),((.45,.18),(.45,.65)),
             _arc((.45,.37),.36,88,25,8))
            + _arrow((.45,.18),(.81,.62),.13)
            + (((.75,.69),(.78,.52),(.63,.54)),),
    'MATCH_NORMAL': (((.12,.19),(.43,.19)),((.60,.19),(.89,.19)))
                    + _arrow((.25,.29),(.37,.73),.12)
                    + _arrow((.68,.29),(.80,.73),.12)
                    + _arrow((.44,.84),(.63,.84),.08),
    'TOON_PUSH': (((.49,.12),(.49,.33),(.58,.47),(.43,.62),(.49,.88)),
                  ((.14,.22),(.31,.22)),((.14,.36),(.30,.36)),
                  ((.14,.65),(.27,.65)),((.14,.79),(.31,.79)))
                 + _arrow((.64,.51),(.91,.51),.10),
    'CLONE': (_rect(.12,.12,.59,.59),_rect(.40,.40,.87,.87)),
    'EDGE_SOFTEN': (_curve(((.16,.84),(.16,.35),(.26,.17),(.84,.17))),
                    _curve(((.39,.84),(.39,.50),(.50,.40),(.84,.40)))),
    'EDGE_SHARPEN': (((.16,.84),(.16,.17),(.84,.17)),
                     ((.40,.84),(.40,.40),(.84,.40))),
    'FREEZE_MASK': (_rect(.22,.13,.78,.57),_arc((.50,.57),.19,0,180,12),
                    ((.50,.40),(.50,.28))),
    'GROOM': (((.16,.27),(.16,.53),(.62,.53)),
              ((.29,.53),(.29,.27)),((.42,.53),(.42,.27)),((.55,.53),(.55,.27)))
             + _arrow((.23,.78),(.88,.78),.13),
    'SOFT_SHAPE': (_curve(((.11,.27),(.28,.27),(.25,.62),(.50,.62)))
                   + _curve(((.50,.62),(.75,.62),(.72,.27),(.89,.27)))[1:],
                    _curve(((.14,.13),(.35,.31),(.65,.31),(.86,.13)))),
    'FINE_DETAIL': (((.18,.14),(.24,.41),(.70,.87),(.86,.71),(.40,.25),(.18,.14)),
                    ((.24,.41),(.40,.25)),((.60,.77),(.76,.61))),
    'SOFT_REPAIR': tuple(_curve(((.13,y),(.38,y+.15),(.58,y-.15),(.87,y)))
                         for y in (.25,.50,.75)),
    'DIRECTION_PUSH': _arrow((.13,.22),(.65,.43),.12)
                      + _arrow((.21,.43),(.73,.64),.12)
                      + _arrow((.29,.64),(.81,.85),.12),
}
_GLYPHS.update({
    # Semantic category glyphs for the bottom shelf.
    'PAGE_COMMON': (_arc((.42,.48),.24,0,330,18),) + _arrow((.47,.24),(.84,.78),.10),
    'PAGE_TEXTURE': (_arc((.30,.35),.16,0,360,14), _arc((.68,.65),.16,0,360,14), ((.39,.48),(.61,.52))),
    'PAGE_SHAPE': (((.12,.27),(.28,.27),(.50,.78),(.72,.27),(.88,.27)), ((.50,.34),(.50,.60))),
    'PAGE_DIRECTION': _arrow((.12,.25),(.82,.73),.11) + _arrow((.27,.72),(.86,.25),.11),
    'PAGE_TOON': (((.12,.28),(.30,.48),(.50,.72),(.70,.48),(.88,.28)), ((.18,.18),(.82,.18))),
    'PAGE_PROTECT': (_rect(.22,.35,.78,.82), _arc((.50,.36),.20,0,180,12), ((.50,.35),(.50,.20))),
    'PAGE_PRESETS': (_rect(.18,.20,.76,.72), _rect(.30,.34,.88,.86), ((.29,.72),(.29,.30)),),
    'CAT_BASIC': (_arc((.50,.50),.29,0,360,20),) + _arrow((.18,.20),(.79,.80),.10),
    'CAT_ERASE': (((.17,.76),(.50,.20),(.83,.76),(.17,.76)), ((.29,.51),(.71,.51))),
    'CAT_PIXEL': (_rect(.18,.18,.43,.43), _rect(.57,.57,.82,.82), ((.43,.43),(.57,.57))),
    'CAT_UTILITIES': (_rect(.17,.22,.58,.63), _rect(.42,.43,.83,.84)) + _arrow((.30,.76),(.70,.28),.09),
})
_GLYPHS.update({
    'TIP_CIRCLE': (_arc((.5,.5),.34,0,360,32),),
    'TIP_ELLIPSE': (tuple((.5+.38*cos(i*pi/16),.5+.22*sin(i*pi/16)) for i in range(33)),),
    'TIP_SQUARE': (_rect(.18,.18,.82,.82),),
    'TIP_DIAMOND': (((.5,.10),(.9,.5),(.5,.9),(.1,.5),(.5,.10)),),
    'TIP_SOFT': (_arc((.5,.5),.12,0,360,20),)
        + tuple(_arc((.5,.5),.30,a,a+34,4) for a in range(0,360,60)),
    'TIP_HARD': (_arc((.5,.5),.34,0,360,32), _arc((.5,.5),.27,0,360,28)),
    'CLEAR_FREEZE': (_rect(.22,.16,.78,.58), _arc((.5,.60),.20,0.,180.), ((.70,.60),(.70,.72),(.82,.82))),
    'SYMMETRY': (((.5,.12),(.5,.88)),((.38,.22),(.15,.50),(.38,.78)),((.62,.22),(.85,.50),(.62,.78))),
    'RANGE_ALL': (_rect(.15,.15,.85,.85),((.28,.28),(.72,.72)),((.28,.72),(.72,.28))),
    'RANGE_REGION': (_rect(.13,.13,.87,.87),((.28,.34),(.35,.69),(.66,.74),(.77,.44),(.53,.23),(.28,.34))),
    'GUIDES': _arrow((.20,.18),(.36,.78),.10)+_arrow((.47,.18),(.60,.82),.10)+_arrow((.74,.18),(.85,.72),.10),
})
# Lightweight fallback glyphs remain available if a bundled thumbnail is missing.
_GLYPHS.update({
 'TEX_PAINT_SOFT': (_curve(((.12,.22),(.25,.85),(.62,.14),(.88,.75))),_arc((.5,.5),.34,0,120,9)),
 'TEX_PAINT_SOFT_PRESSURE': (_curve(((.12,.2),(.24,.86),(.55,.22),(.88,.74))),)+_arrow((.75,.13),(.75,.42),.09),
 'TEX_PAINT_HARD': (((.12,.2),(.33,.78),(.57,.32),(.88,.74)),),
 'TEX_PAINT_HARD_PRESSURE': (((.12,.2),(.33,.78),(.57,.32),(.88,.74)),)+_arrow((.76,.12),(.76,.4),.08),
 'TEX_AIRBRUSH': tuple(_arc((x,y),.025,0,360,6) for x,y in ((.2,.3),(.4,.65),(.3,.8),(.6,.5),(.75,.72),(.83,.4),(.52,.22))),
 'TEX_BLUR': tuple(_curve(((.14,y),(.3,y+.2),(.7,y-.2),(.86,y))) for y in (.25,.5,.75)),
 'TEX_SMEAR': (_curve(((.13,.25),(.33,.82),(.55,.13),(.84,.65))),)+_arrow((.18,.12),(.84,.12),.08),
 'TEX_ERASE_HARD': (((.15,.4),(.52,.83),(.85,.5),(.44,.14),(.15,.4)),((.3,.25),(.64,.65))),
 'TEX_ERASE_HARD_PRESSURE': (((.15,.4),(.52,.83),(.85,.5),(.44,.14),(.15,.4)),)+_arrow((.85,.12),(.85,.34),.06),
 'TEX_ERASE_SOFT': (_curve(((.13,.3),(.3,.75),(.7,.75),(.87,.3))),((.22,.18),(.35,.18)),((.45,.18),(.55,.18)),((.65,.18),(.78,.18))),
 'TEX_PAINT_PIXEL': (((.15,.18),(.15,.4),(.35,.4),(.35,.6),(.55,.6),(.55,.82),(.78,.82)),),
 'TEX_ERASE_PIXEL': (_rect(.15,.15,.35,.35),_rect(.36,.36,.56,.56),_rect(.57,.57,.77,.77),((.2,.8),(.8,.2))),
 'TEX_CLONE': (_rect(.12,.12,.57,.57),_rect(.43,.43,.88,.88),((.65,.64),(.77,.76))),
 'TEX_FILL': (((.14,.55),(.52,.86),(.83,.53),(.44,.19),(.14,.55)),((.44,.19),(.88,.19))),
 'TEX_MASK': (_rect(.18,.16,.82,.7),_arc((.5,.7),.16,0,180,10),((.5,.45),(.5,.31))),
})
# Semantic category aliases used by the sidebar and section headers.  These
# replace the old solid colour tiles with compact line symbols.
_GLYPHS.update({
    'paint': (_arc((.5,.5),.30,0,360,24),) + _arrow((.5,.18),(.5,.80),.12),
    'groom': (((.15,.30),(.15,.62),(.65,.62)), ((.29,.62),(.29,.30)),
              ((.43,.62),(.43,.30)), ((.57,.62),(.57,.30))) + _arrow((.22,.82),(.86,.82),.13),
    'shape': (((.16,.22),(.50,.80),(.84,.22),(.16,.22)),) + _arrow((.50,.25),(.50,.62),.10),
    'direction': _arrow((.14,.22),(.84,.76),.13) + (_arc((.52,.47),.25,15,190,12),),
    'toon': (((.12,.25),(.30,.25),(.42,.72),(.58,.28),(.72,.75),(.88,.75)),
             ((.13,.14),(.87,.14))),
    'protect': (_rect(.22,.18,.78,.58), _arc((.50,.58),.18,0,180,12), ((.50,.42),(.50,.28))),
    'preview': (_rect(.13,.21,.87,.79), ((.25,.51),(.42,.68),(.57,.50),(.69,.62),(.80,.39)),
                _arc((.50,.50),.10,0,360,14)),
    'export': (_rect(.18,.14,.82,.44),) + _arrow((.50,.82),(.50,.34),.14) + (((.34,.64),(.50,.82),(.66,.64)),),
})
_GLYPHS['PAINT_HEIGHT'] = _GLYPHS['TEX_PAINT_HARD']
_GLYPHS['FILL'] = _GLYPHS['TEX_FILL']
# Hatching denotes the dark side; arrows show boundary motion, rather than
# height displacement. Smoothing keeps the same shadow edge with less jitter.
_shadow_edge = _curve(((.47,.13),(.72,.37),(.27,.62),(.50,.87)))
_shadow_hatch = (((.15,.23),(.35,.23)),((.15,.37),(.38,.37)),
                 ((.15,.64),(.32,.64)),((.15,.78),(.35,.78)))
_GLYPHS.update({
    'SHADOW_DRAG': (_shadow_edge,) + _shadow_hatch + _arrow((.61,.50),(.89,.50),.10),
    'SHADOW_EXPAND': (_shadow_edge,) + _shadow_hatch
        + _arrow((.59,.31),(.88,.31),.09) + _arrow((.60,.70),(.88,.70),.09),
    'SHADOW_CONTRACT': (_shadow_edge,) + _shadow_hatch
        + _arrow((.90,.31),(.60,.31),.09) + _arrow((.90,.70),(.61,.70),.09),
    'SHADOW_SMOOTH': (((.16,.13),(.24,.29),(.13,.44),(.24,.59),(.15,.76),(.22,.87)),
                      _curve(((.78,.13),(.93,.38),(.66,.62),(.80,.87))))
        + _arrow((.35,.50),(.60,.50),.09),
})
_GLYPHS['shadow'] = _GLYPHS['SHADOW_DRAG']
_GLYPHS['PAGE_SHADOW'] = _GLYPHS['SHADOW_DRAG']
# Keep callers from accidentally changing shared icon geometry.
GLYPHS = MappingProxyType(_GLYPHS)
KEYS = tuple(_GLYPHS)
CAPTIONS = MappingProxyType({
    'SHADOW_DRAG':'推拉边界','SHADOW_EXPAND':'扩张阴影',
    'SHADOW_CONTRACT':'收缩阴影','SHADOW_SMOOTH':'顺滑边界','PAGE_SHADOW':'阴影塑形',
    'PAGE_COMMON':'常用','PAGE_TEXTURE':'纹理笔刷','PAGE_SHAPE':'塑形','PAGE_DIRECTION':'方向',
    'PAGE_TOON':'明暗','PAGE_PROTECT':'保护','PAGE_PRESETS':'预设',
    'CAT_BASIC':'基础','CAT_ERASE':'擦除','CAT_PIXEL':'像素','CAT_UTILITIES':'工具',
    'TIP_CIRCLE':'圆形','TIP_ELLIPSE':'椭圆','TIP_SQUARE':'方形','TIP_DIAMOND':'菱形',
    'TIP_SOFT':'软边','TIP_HARD':'硬边',
    'RANGE_ALL':'全部表面','RANGE_REGION':'黄色区域','CLEAR_FREEZE':'解除冻结','SYMMETRY':'镜像绘制','GUIDES':'显示引导线',
    'RAISE':'凸起','LOWER':'凹陷','SMOOTH':'平滑','RESTORE':'恢复','DRAG':'拖拽',
    'SMEAR':'涂抹','RELAX':'宽域柔化','AMPLIFY':'起伏增强','ATTENUATE':'起伏减弱',
    'TWIST':'旋转纹理','PLANE':'连续斜面',
    'FLATTEN':'压平','PINCH':'收紧','EXPAND':'扩张','RIDGE':'凸脊','GROOVE':'凹槽',
    'TILT':'定向倾斜','MATCH_NORMAL':'法线匹配','TOON_PUSH':'明暗推移','CLONE':'克隆',
    'EDGE_SOFTEN':'边缘柔化','EDGE_SHARPEN':'边缘锐化','FREEZE_MASK':'冻结蒙版',
    'GROOM':'方向梳理','SOFT_SHAPE':'柔和塑形','FINE_DETAIL':'细节刻画',
    'SOFT_REPAIR':'柔化修复','DIRECTION_PUSH':'方向推移',
})
DESCRIPTIONS = MappingProxyType({
    'SHADOW_DRAG':'蓝圈沿拖动方向推动当前灯光下的黑白分界，反推并写入法线；Ctrl 反向，Shift 临时顺滑。',
    'SHADOW_EXPAND':'扩大画笔范围内的黑色阴影，实时调整法线；Ctrl 改为收缩，Shift 临时顺滑。',
    'SHADOW_CONTRACT':'收缩画笔范围内的黑色阴影，实时调整法线；Ctrl 改为扩张，Shift 临时顺滑。',
    'SHADOW_SMOOTH':'顺滑当前灯光下零碎的阴影边界；保留二次元明暗分界，通过法线写入变化。',
    'TIP_CIRCLE':'圆形笔头：四周等距，适合常规绘制。',
    'TIP_ELLIPSE':'椭圆笔头：窄长印记，可在画笔选项里调整比例和旋转。',
    'TIP_SQUARE':'方形笔头：方正轮廓，可旋转，适合平面形状。',
    'TIP_DIAMOND':'菱形笔头：尖角轮廓，可旋转，适合带方向的尖锐形状。',
    'TIP_SOFT':'硬度设为0：从中心向边缘渐变。仅改硬度，保留工具和其他参数。',
    'TIP_HARD':'硬度设为1：笔头内部保持强度，在轮廓处截止。仅改硬度。',

    'RANGE_ALL':'法线笔刷可绘制整个模型的有效 UV 表面；不限制独立梳理。',
    'RANGE_REGION':'法线笔刷仅绘制黄色封闭区域；需先建立有效区域，不限制独立梳理。',
    'CLEAR_FREEZE':'解除全部冻结保护；已有法线笔画保留，可用 Ctrl Z 撤销。',
    'SYMMETRY':'切换法线绘制的左右镜像；不改变独立梳理方向。',
    'GUIDES':'显示或隐藏方向引导线；隐藏后梳理数据仍然保留。',
    'SMEAR': '沿拖动方向逐步涂抹已有凹凸，延展和混合笔画；空白处无明显变化。',
    'RELAX': '在较宽邻域内柔化已有起伏，整理零碎的法线过渡；遵守冻结蒙版。',
    'AMPLIFY': '放大已有局部高度差，加强法线起伏；实际明暗变化取决于光照。',
    'ATTENUATE': '减小已有局部高度差，减弱过强的法线起伏；保留局部基准高度。',
    'TWIST': '按住左右拖动，围绕落笔点旋转已有凹凸纹理；左右方向相反，空白处无明显变化，不改变梳理方向。',
    'PLANE': '按住沿目标方向拖动，向以落笔点为基准的连续斜面靠拢，整理大片法线朝向。',
'RAISE': '抬高笔画区域的凹凸高度，形成向外凸起的法线效果。', 'LOWER': '降低笔画区域的凹凸高度，形成向内凹陷的法线效果。', 'SMOOTH': '逐步柔化已有凹凸和笔画接缝；空白处无明显变化。', 'RESTORE': '逐步清除局部凹凸笔画，恢复中性高度；保留梳理方向。', 'DRAG': '按住拖动已有凹凸结构；适合调整笔画位置。', 'FLATTEN': '向取样高度逐步压平；Ctrl + 左键设置取样点。', 'PINCH': '向笔刷中心收拢已有凹凸结构，使局部结构更窄。', 'EXPAND': '向笔刷外侧展开已有凹凸结构，使局部结构更宽。', 'RIDGE': '拖出连续凸起笔画；用半径和衰减调整脊线宽度。', 'GROOVE': '拖出连续凹陷笔画；用半径和衰减调整凹槽宽度。', 'TILT': '按住拖动，沿笔画方向增加局部法线倾斜；保留梳理方向。', 'MATCH_NORMAL': '匹配取样处的局部凹凸倾斜；Ctrl + 左键设置取样点。', 'TOON_PUSH': '沿拖动方向增强法线倾斜，从而影响明暗边界。', 'CLONE': '复制取样处的凹凸笔画；Ctrl + 左键设置来源，再拖动绘制。', 'EDGE_SOFTEN': '混合邻近高度，柔化已有凹凸的过渡。', 'EDGE_SHARPEN': '增强局部高度差，使已有凹凸边缘更鲜明。', 'FREEZE_MASK': '绘制法线笔刷的保护区；Ctrl + 左键擦除冻结。', 'GROOM': '红圈沿拖动方向梳理引导线并影响法线；Ctrl + 左键擦除梳理权重。', 'SOFT_SHAPE': '凸起参数预设：大半径、低强度；保留全局凹凸深度。', 'FINE_DETAIL': '凸脊参数预设：小半径、集中衰减；保留全局凹凸深度。', 'SOFT_REPAIR': '平滑参数预设：柔化已有笔画；保留全局凹凸深度。', 'DIRECTION_PUSH': '倾斜参数预设：沿拖动方向调整法线；保留梳理方向与全局深度。'})


def glyph(key):
    """Return an immutable glyph; unknown keys raise KeyError explicitly."""
    return GLYPHS[key]
