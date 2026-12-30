"""Session-local UV canvas. GPU textures remain authoritative during painting.

The secondary editor is restored on exit. UV strokes use the same compute
commands, protection mask and undo journal as the three-dimensional canvas.
"""
import math
import time
from types import SimpleNamespace
import bpy
import numpy as np
from bpy.props import EnumProperty, StringProperty

HOST = None
_HANDLER = None
_SHADER = None
_EDITORS = {}
_CHECKER = None
UV_SELECTION_KEY = 'nose_normal_preview_uv_name'


def uv_choices(paint):
    obj = getattr(paint, '_obj', paint)
    return [(layer.name, 'UV%d · %s' % (index, layer.name))
            for index, layer in enumerate(obj.data.uv_layers)]


def selected_uv_name(paint):
    """A display/export choice, never the active working canvas ownership."""
    obj = getattr(paint, '_obj', paint)
    layers = obj.data.uv_layers
    if not layers:
        return ''
    saved = obj.get(UV_SELECTION_KEY, '')
    if layers.get(saved) is not None:
        return saved
    # Generated helper UVs are selectable, but not an authored UV1 default.
    helper = str(obj.get('nose_normal_paint_uv', ''))
    # Snapshot targets also store an authored, preserved UV in PAINT_KEY.
    # Only an actual helper created by paint_uv/paint_target is excluded.
    generated = (not bool(obj.get('nose_normal_paint_preserve_authored_uv', False))
                 and (helper == 'NoseNormal_PaintUV' or helper.startswith('NoseNormal_PaintUV.'))
                 and ('nose_normal_paint_original_uv' in obj
                      or bool(obj.get('nose_normal_paint_subdivision_uv', False))))
    helper = helper if generated else ''
    from . import nose_toon_normal_baker_face_uv_recovery as recovery
    helpers = set(recovery.backup_names(obj))
    if helper:
        helpers.add(helper)
    authored = [layer for layer in layers if layer.name not in helpers]
    candidates = authored or list(layers)
    return candidates[min(1, len(candidates)-1)].name


def select_uv(context, paint, name):
    if paint._obj.data.uv_layers.get(name) is None:
        raise ValueError('所选 UV 已不存在，请重新选择。')
    _end(context, paint)
    paint._obj[UV_SELECTION_KEY] = name
    state = _state(paint)
    state['uv_menu'] = False
    state['preview_click'] = None
    # The display UV can differ from the active (paint-owner) UV.  Drop only
    # the lightweight reprojection cursor here; the mesh/grid is rebuilt on
    # demand and remains cached while the artist paints.
    state.pop('uv_reprojector', None)
    state.pop('uv_reproject_key', None)
    _redraw(context)


def _uv_label(paint, name):
    return next((label for key, label in uv_choices(paint) if key == name), '无 UV')


def uv_menu_layout(surface, paint):
    scale = surface['scale']; ox, oy = surface.get('origin', (0., 0.))
    width = min(210.*scale, max(85.*scale, surface['width']*.45))
    button = (ox+surface['width']-width-12.*scale, oy+5.*scale, width, 26.*scale)
    choices = uv_choices(paint)
    row_h = min(28.*scale, max(15.*scale, (surface['height']-65.*scale)/max(1,len(choices))))
    menu_w = min(surface['width']-24.*scale, max(width, 240.*scale))
    left = ox+surface['width']-12.*scale-menu_w
    bottom = button[1]+button[3]+5.*scale
    rows = [(name,label,(left,bottom+(len(choices)-1-i)*row_h,menu_w,row_h))
            for i,(name,label) in enumerate(choices)]
    return button, rows


def _state(paint):
    value = getattr(paint, '_uv_workspace_state', None)
    if value is None:
        value = dict(fullscreen=False, stroke=False, previous=None, error='', zoom=1., pan=(0., 0.))
        paint._uv_workspace_state = value
    return value


def layout(width, height, scale=1., fullscreen=False, state=None, origin=(0., 0.)):
    state = state or {}
    margin = 22. * scale
    size = max(16., min(width - margin * 2, height - 94. * scale))
    size *= float(state.get('zoom', 1.)) if fullscreen else 1.
    pan = state.get('pan', (0., 0.)) if fullscreen else (0., 0.)
    ox, oy = origin
    rect = (ox+(width - size) * .5 + pan[0], oy+(height - size) * .5 - 7 * scale + pan[1], size, size)
    return dict(rect=rect, title=(ox+12 * scale, oy+height - 25 * scale),
                close=(ox+width - 114 * scale, oy+height - 36 * scale, 102 * scale, 26 * scale),
                fullscreen=fullscreen, width=width, height=height, scale=scale, origin=origin)


def _contains(rect, x, y):
    a, b, w, h = rect
    return a <= x <= a + w and b <= y <= b + h


def sync(context, paint):
    global _HANDLER
    if not getattr(paint, '_workspace_ready', False) or getattr(paint, '_finish_completed', False):
        return
    if context.workspace.name != getattr(paint, '_workspace_name', ''):
        return
    state = _state(paint)
    if not state.get('editor_attempted'):
        state['editor_attempted'] = True
        candidates = [a for a in context.screen.areas if a.type == 'PROPERTIES']
        if candidates:
            area = min(candidates, key=lambda a: (a.y, -a.x))
            _EDITORS[area.as_pointer()] = (area, area.type, area.ui_type)
            area.type = 'IMAGE_EDITOR'
            area.spaces.active.show_region_ui = False
            area.spaces.active.show_region_toolbar = False
            state['editor'] = area.as_pointer()
        else:
            state['inset'] = True
    if _HANDLER is None:
        _HANDLER = bpy.types.SpaceImageEditor.draw_handler_add(draw_editor, (), 'WINDOW', 'POST_PIXEL')


def shutdown():
    global _HANDLER, _SHADER, _CHECKER
    if _HANDLER is not None:
        try:
            bpy.types.SpaceImageEditor.draw_handler_remove(_HANDLER, 'WINDOW')
        except (ValueError, ReferenceError):
            pass
        _HANDLER = None
    for area, kind, ui_type in list(_EDITORS.values()):
        try:
            if area.type == 'IMAGE_EDITOR':
                area.type = kind
                area.ui_type = ui_type
        except (ReferenceError, RuntimeError):
            pass
    _EDITORS.clear()
    _SHADER = None
    _CHECKER = None


def _shader():
    global _SHADER
    if _SHADER is not None:
        return _SHADER
    import gpu
    info = gpu.types.GPUShaderCreateInfo()
    info.vertex_in(0, 'VEC2', 'uv')
    for i, name in enumerate(('frameT', 'frameB', 'frameN'), 1):
        info.vertex_in(i, 'VEC3', name)
    for i, name in enumerate(('baseNormal', 'mikkTangent'), 4):
        info.vertex_in(i, 'VEC3', name)
    info.vertex_in(6, 'VEC2', 'weights')
    info.vertex_in(7, 'VEC2', 'displayUV')
    vary = gpu.types.GPUStageInterfaceInfo('nnt_uv_preview_vary')
    vary.smooth('VEC2', 'texCoord')
    vary.smooth('VEC2', 'canvasPosition')
    for name in ('tangent', 'bitangent', 'normal'):
        vary.smooth('VEC3', name)
    for name in ('smoothNormal', 'smoothTangent'):
        vary.smooth('VEC3', name)
    vary.smooth('VEC2', 'frameWeights')
    info.vertex_out(vary)
    # Pack the normal transform's three columns and the object-space light
    # into three vec4s. A separate vec4 light exceeded the portable 128-byte
    # push-constant budget (144 bytes after alignment on Blender's GPU API).
    for name in ('normalLightX', 'normalLightY', 'normalLightZ'):
        info.push_constant('VEC4', name)
    info.push_constant('VEC4', 'canvas')
    info.push_constant('VEC4', 'clipRect')
    info.push_constant('VEC4', 'displaySettings')
    info.push_constant('VEC4', 'lightSettings')
    info.push_constant('VEC2', 'viewSize')
    info.sampler(0, 'FLOAT_2D', 'normalTexture')
    info.sampler(1, 'FLOAT_2D', 'shadowTexture')
    info.sampler(2, 'FLOAT_2D', 'sourceTexture')
    info.sampler(3, 'FLOAT_2D', 'gateTexture')
    info.fragment_out(0, 'VEC4', 'fragColor')
    info.vertex_source('''
void main(){texCoord=uv;tangent=frameT;bitangent=frameB;normal=frameN;
smoothNormal=baseNormal;smoothTangent=mikkTangent;frameWeights=weights;
canvasPosition=canvas.xy+displayUV*canvas.zw;
gl_Position=vec4(canvasPosition/viewSize*2.-1.,0.,1.);}
''')
    info.fragment_source('''
float shadowField(vec2 uv){
ivec2 sz=textureSize(shadowTexture,0);
vec2 p=clamp(uv*vec2(sz)-.5,vec2(0.),vec2(sz-1));
ivec2 a=ivec2(floor(p)),b=min(a+1,sz-1);vec2 f=p-vec2(a);
vec4 c00=texelFetch(shadowTexture,a,0),c10=texelFetch(shadowTexture,ivec2(b.x,a.y),0);
vec4 c01=texelFetch(shadowTexture,ivec2(a.x,b.y),0),c11=texelFetch(shadowTexture,b,0);
vec4 sampled=mix(mix(c00,c10,f.x),mix(c01,c11,f.x),f.y);
return lightSettings.w>2.5?sampled.g/max(sampled.b,1.e-8):sampled.r;}
float surfaceField(vec2 uv,float fallback){
vec4 gate=texture(gateTexture,uv);
if(gate.b<=1.e-8)return fallback;
vec2 gates=(gate.rg-vec2(lightSettings.x)*(1.-gate.b))/max(gate.b,1.e-8);
vec3 source=normalize(texture(sourceTexture,uv).xyz);
vec3 curve=normalize(texture(normalTexture,uv).xyz);
vec3 light=vec3(normalLightX.w,normalLightY.w,normalLightZ.w);
float mainLight=dot(source,light),curveLight=dot(curve,light);
float margin=(gates.x<=0.&&curveLight>mainLight?curveLight:mainLight)-lightSettings.y;
float field=-margin/.025;
return gates.y<0.?min(field,gates.y):field;}
void main(){
if(any(lessThan(canvasPosition,clipRect.xy))||any(greaterThan(canvasPosition,clipRect.zw)))discard;
vec4 sampledNormal=texture(normalTexture,texCoord);
vec3 n=displaySettings.w>1.5?normalize(sampledNormal.xyz):normalize((displaySettings.w>.5?sampledNormal.xyz/max(sampledNormal.a,1.e-8):sampledNormal.xyz)*2.-1.);
vec3 baseN=normalize(smoothNormal);
vec3 objectN=displaySettings.w>.5?n:normalize(tangent*n.x+bitangent*n.y+normal*n.z);
vec3 worldN=normalize(mat3(normalLightX.xyz,normalLightY.xyz,normalLightZ.xyz)*objectN);
// Match the 3D material's main/selected-patch/bridge union. Universal faces
// read canonical normals directly; preview resolution samples only the gates.
float field=lightSettings.w>1.5?shadowField(texCoord):texture(shadowTexture,texCoord).r;
if(lightSettings.w>3.5)field=surfaceField(texCoord,field);
float shade=field;
if(lightSettings.w>1.5){
 float edge=max(lightSettings.z,1e-5);
 shade=1.-smoothstep(-edge,edge,field);}
vec3 mt=normalize(smoothTangent-baseN*dot(smoothTangent,baseN));
vec3 mb=normalize(cross(baseN,mt))*(frameWeights.x<0.?-1.:1.);
vec3 encoded=normalize(vec3(dot(objectN,mt),dot(objectN,mb),dot(objectN,baseN)))*.5+.5;
if(displaySettings.z<.5) encoded=worldN*.5+.5;
else if(displaySettings.z<1.5) encoded=objectN*.5+.5;
vec3 base=mix(vec3(.5),vec3(shade),displaySettings.x);
fragColor=vec4(mix(base,encoded,displaySettings.y),1.);
}
''')
    _SHADER = gpu.shader.create_from_info(info)
    return _SHADER


def _batch(context, paint, uv_name=None):
    state = _state(paint)
    # Grooming is already in the composed texture, so UV geometry is static
    # for the paint session and has no groom attribute to upload/rebuild.
    working_name = paint._obj.data.uv_layers.active.name
    uv_name = uv_name or selected_uv_name(paint)
    key = (working_name, uv_name)
    batches = state.setdefault('uv_batches', {})
    if key in batches:
        return batches[key]
    from gpu_extras.batch import batch_for_shader
    from . import nose_toon_normal_baker_mesh as mesh_math
    obj = paint._obj
    depsgraph = context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    try:
        mesh.calc_loop_triangles()
        uv_layer = mesh.uv_layers.get(working_name)
        display_layer = mesh.uv_layers.get(uv_name)
        if uv_layer is None:
            raise ValueError('目标模型没有可绘制的 UV。')
        if display_layer is None:
            raise ValueError('所选预览 UV 已不存在。')
        mikk = True
        try:
            mesh.calc_tangents(uvmap=display_layer.name)
        except RuntimeError:
            mikk = False
        data = dict(uv=[], displayUV=[], frameT=[], frameB=[], frameN=[], baseNormal=[], mikkTangent=[], weights=[])
        for tri in mesh.loop_triangles:
            uvs = [uv_layer.data[i].uv.copy() for i in tri.loops]
            positions = [mesh.vertices[i].co.copy() for i in tri.vertices]
            frame = mesh_math._triangle_tangent_frame(positions, uvs)
            data['uv'].extend(tuple(u) for u in uvs)
            display_uvs = [display_layer.data[i].uv.copy() for i in tri.loops]
            data['displayUV'].extend(tuple(u) for u in display_uvs)
            display_frame = mesh_math._triangle_tangent_frame(positions, display_uvs)
            for name, axis in zip(('frameT', 'frameB', 'frameN'), frame):
                data[name].extend([tuple(axis)] * 3)
            for loop_index, vertex_index in zip(tri.loops, tri.vertices):
                loop = mesh.loops[loop_index]
                smooth = loop.normal.copy()
                mt = loop.tangent.copy() if mikk else (display_frame[0]-smooth*display_frame[0].dot(smooth)).normalized()
                sign = float(loop.bitangent_sign) if mikk else (1. if display_frame[1].dot(smooth.cross(mt)) >= 0. else -1.)
                data['baseNormal'].append(tuple(smooth))
                data['mikkTangent'].append(tuple(mt))
                data['weights'].append((sign, 0.))
        batches[key] = batch_for_shader(_shader(), 'TRIS', data)
        return batches[key]
    finally:
        evaluated.to_mesh_clear()


def _uv_reprojector(context, paint, display_name):
    """Return a cached display-UV -> active-UV triangle lookup.

    GPU paint textures are owned by the active UV.  The UV workspace may show
    any authored UV set, so a click in that display must be mapped back to the
    corresponding active-UV triangle before dispatching a dab.  A small
    uniform spatial grid makes this O(1) for normal strokes instead of
    scanning every triangle on every mouse move.
    """
    working = paint._obj.data.uv_layers.active.name
    if not display_name or display_name == working:
        return None
    state = _state(paint)
    key = (working, display_name, int(paint._obj.data.as_pointer()))
    cached = state.get('uv_reprojector')
    if cached is not None and state.get('uv_reproject_key') == key:
        return cached
    from . import nose_toon_normal_baker_mesh as mesh_math
    depsgraph = context.evaluated_depsgraph_get()
    evaluated = paint._obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    try:
        mesh.calc_loop_triangles()
        work_layer = mesh.uv_layers.get(working)
        display_layer = mesh.uv_layers.get(display_name)
        if work_layer is None or display_layer is None:
            return None
        # Keep a compact tuple per triangle.  UVs are plain floats after
        # leaving Blender's mesh, so this survives to_mesh_clear safely.
        triangles = []
        bins = {}
        grid = 64
        for tri_index, tri in enumerate(mesh.loop_triangles):
            d = [display_layer.data[i].uv for i in tri.loops]
            w = [work_layer.data[i].uv for i in tri.loops]
            d0, d1, d2 = tuple(d[0]), tuple(d[1]), tuple(d[2])
            w0, w1, w2 = tuple(w[0]), tuple(w[1]), tuple(w[2])
            min_x = max(0, min(grid - 1, int(math.floor(min(d0[0], d1[0], d2[0]) * grid))))
            max_x = max(0, min(grid - 1, int(math.floor(max(d0[0], d1[0], d2[0]) * grid))))
            min_y = max(0, min(grid - 1, int(math.floor(min(d0[1], d1[1], d2[1]) * grid))))
            max_y = max(0, min(grid - 1, int(math.floor(max(d0[1], d1[1], d2[1]) * grid))))
            # Triangles outside the visible 0..1 canvas do not need bins.
            if max(d0[0], d1[0], d2[0]) < 0. or min(d0[0], d1[0], d2[0]) > 1. \
                    or max(d0[1], d1[1], d2[1]) < 0. or min(d0[1], d1[1], d2[1]) > 1.:
                continue
            record = (d0, d1, d2, w0, w1, w2)
            index = len(triangles)
            triangles.append(record)
            for gy in range(min_y, max_y + 1):
                for gx in range(min_x, max_x + 1):
                    bins.setdefault(gy * grid + gx, []).append(index)
        result = dict(grid=grid, triangles=triangles, bins=bins, last=None)
        state['uv_reprojector'] = result
        state['uv_reproject_key'] = key
        return result
    finally:
        evaluated.to_mesh_clear()


def _barycentric_uv(point, a, b, c):
    px, py = point
    ax, ay = a; bx, by = b; cx, cy = c
    den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    if abs(den) < 1.e-12:
        return None
    u = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den
    v = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den
    w = 1. - u - v
    if min(u, v, w) < -1.e-5:
        return None
    return u, v, w


def _reproject_uv(context, paint, display_name, point):
    """Map a displayed UV point onto the active paint UV."""
    reproj = _uv_reprojector(context, paint, display_name)
    if reproj is None:
        return point
    grid = reproj['grid']
    gx = max(0, min(grid - 1, int(point[0] * grid)))
    gy = max(0, min(grid - 1, int(point[1] * grid)))
    candidates = reproj['bins'].get(gy * grid + gx, ())
    # A stroke normally advances within one triangle; checking it first keeps
    # the common case to a handful of arithmetic operations.
    last = reproj.get('last')
    order = ([last] if last is not None else []) + [i for i in candidates if i != last]
    for index in order:
        if index is None or index < 0 or index >= len(reproj['triangles']):
            continue
        d0, d1, d2, w0, w1, w2 = reproj['triangles'][index]
        bary = _barycentric_uv(point, d0, d1, d2)
        if bary is not None:
            u, v, w = bary
            reproj['last'] = index
            return (u*w0[0] + v*w1[0] + w*w2[0],
                    u*w0[1] + v*w1[1] + w*w2[1])
    # UV island boundaries can place a point exactly on a grid line.  Probe
    # the eight neighboring cells before declaring the click outside geometry.
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dx == 0 and dy == 0:
                continue
            cell = (gy + dy) * grid + (gx + dx)
            for index in reproj['bins'].get(cell, ()):
                d0, d1, d2, w0, w1, w2 = reproj['triangles'][index]
                bary = _barycentric_uv(point, d0, d1, d2)
                if bary is not None:
                    u, v, w = bary
                    reproj['last'] = index
                    return (u*w0[0] + v*w1[0] + w*w2[0],
                            u*w0[1] + v*w1[1] + w*w2[1])
    return None


def draw(context, paint, surface):
    global _CHECKER
    import gpu
    previous_blend = gpu.state.blend_get()
    shelf = HOST._brush_shelf
    s = context.scene.nose_toon_normal_settings
    scale = surface['scale']
    ox, oy = surface.get('origin', (0., 0.))
    shelf._box((ox, oy, surface['width'], surface['height']), (.024, .030, .036, 1.), 6*scale)
    x, y, w, h = surface['rect']
    shelf._panel((x - 2, y - 2, w + 4, h + 4), scale)
    # One cached batch, instead of 256 draw calls on every redraw.
    from gpu_extras.batch import batch_for_shader
    if _CHECKER is None:
        shader = gpu.shader.from_builtin('SMOOTH_COLOR')
        points, colors = [], []
        for row in range(16):
            for col in range(16):
                c = .065 if (row + col) % 2 else .085
                for dx, dy in ((0, 0), (1, 0), (1, 1), (0, 0), (1, 1), (0, 1)):
                    points.append(((col + dx) / 16., (row + dy) / 16.))
                    colors.append((c, c, c, 1.))
        _CHECKER = shader, batch_for_shader(shader, 'TRIS', {'pos': points, 'color': colors})
    with gpu.matrix.push_pop():
        gpu.matrix.translate((x, y, 0))
        gpu.matrix.scale((w, h, 1))
        _CHECKER[0].bind()
        _CHECKER[1].draw(_CHECKER[0])
    try:
        compose = getattr(paint, '_live_compose_session', None)
        session = getattr(paint, '_gpu_session', None)
        if session is None or compose is None or compose.closed or compose.target_texture is None:
            raise ValueError('法线预览正在初始化…')
        shader = _shader()
        shader.bind()
        shader.uniform_float('viewSize', (context.region.width, context.region.height))
        shader.uniform_float('canvas', surface['rect'])
        # Region-local fragment clipping avoids altering Blender's global
        # scissor enable state (the GPU API provides no corresponding getter).
        shader.uniform_float('clipRect', (max(x, ox), max(y, oy),
            min(x+w, ox+surface['width']), min(y+h, oy+surface['height'])))
        # The object transform does not change while the artist orbits the
        # viewport. Cache the inverse-transpose used by the preview shader so
        # POST_PIXEL redraws do not repeat a matrix inversion at navigation
        # rate; invalidate naturally when the transform changes.
        transform_key = tuple(float(v) for row in paint._obj.matrix_world for v in row)
        state = _state(paint)
        if state.get('normal_matrix_key') != transform_key:
            state['normal_matrix_key'] = transform_key
            state['normal_matrix'] = paint._obj.matrix_world.to_3x3().inverted_safe().transposed()
        normal_matrix = state['normal_matrix']
        object_texture=getattr(compose,'object_texture',None)
        shadow = getattr(paint, '_live_shadow_session', None)
        if shadow is None or getattr(shadow, 'closed', True):
            raise ValueError('GFN 阴影预览正在初始化…')
        normal_texture = object_texture if object_texture is not None else compose.target_texture
        field = getattr(shadow, 'field_texture', None)
        texture = field if field is not None else shadow.display_texture
        packed_field = bool(field is not None and getattr(shadow, 'field_image', None) is not None
                           and shadow.field_image.get('nnt_coverage_field_v80'))
        shadow_mode = 3. if packed_field else (2. if field is not None else 1.)
        surface_shading = bool(getattr(shadow, 'geometry_source', False)
            and getattr(shadow, 'normal_session', None) is session
            and getattr(shadow, 'composed_source_image', None) is not None
            and getattr(shadow, 'composed_source_texture', None) is not None
            and getattr(shadow, 'composed_curve_texture', None) is not None
            and getattr(shadow, 'fragment_gate_texture', None) is not None
            and getattr(shadow, 'render_count', 0) > 0)
        if surface_shading:
            normal_texture = shadow.composed_curve_texture
            shadow_mode = 4.
        shader.uniform_float('displaySettings', (*HOST._single_view.display_opacities(s, context.scene),
            {'WORLD': 0., 'OBJECT': 1., 'TANGENT': 2.}.get(s.normal_direction_display, 0.),
            2. if surface_shading else float(object_texture is not None)))
        reference_width = float(shadow.image.get('nnt_fragment_field_reference_width', shadow.width))
        softness = max(float(s.sdf_edge_softness), 1.25 * reference_width / 1024.0)
        shader.uniform_sampler('normalTexture', normal_texture)
        shader.uniform_sampler('shadowTexture', texture)
        shader.uniform_sampler('sourceTexture', shadow.composed_source_texture if surface_shading else normal_texture)
        shader.uniform_sampler('gateTexture', shadow.fragment_gate_texture if surface_shading else texture)
        # GLSL mat3 accepts columns; preserve Blender's inverse-transpose
        # transform exactly, and use each unused w for one light component.
        for column,name in enumerate(('normalLightX','normalLightY','normalLightZ')):
            shader.uniform_float(name, (*tuple(normal_matrix[row][column] for row in range(3)),
                                         float(shadow.light[column])))
        limit = math.hypot(*shadow.reference_size) if surface_shading else 0.
        shader.uniform_float('lightSettings', (limit, float(shadow.threshold), softness, shadow_mode))
        gpu.state.blend_set('ALPHA')
        # Both the dock preview and the full canvas show the UV selected in
        # the lower-right menu.  The active UV remains the GPU paint owner;
        # _stamp() reprojects clicks back to it when these differ.
        display_uv = selected_uv_name(paint)
        _batch(context, paint, display_uv).draw(shader)
        _state(paint)['error'] = ''
    except Exception as exc:
        _state(paint)['error'] = str(exc)
        shelf._text(str(exc), x + 8 * scale, y + h * .5, 11 * scale, (.9, .64, .35, 1.), w - 16 * scale)
    finally:
        gpu.state.blend_set(previous_blend)
    shelf._text('UV · 法线与阴影', *surface['title'], 12 * scale, (.83, .89, .94, 1.))
    if surface['fullscreen']:
        shelf._box(surface['close'], (.07, .11, .13, 1.), 4 * scale)
        a, b, _, _ = surface['close']
        shelf._text('返回 3D  Esc', a + 8 * scale, b + 8 * scale, 10 * scale, (.8, .88, .94, 1.))
        hint = '工作 UV 绘制 · Ctrl Z 撤销 · 滚轮缩放 / 中键平移'
    else:
        hint = '双击展开绘制 · 右键导出法线'
    button, rows = uv_menu_layout(surface, paint)
    shelf._text(hint, ox+12 * scale, oy+12 * scale, 10 * scale, (.5, .61, .69, 1.), max(0.,button[0]-ox-22*scale))
    name = selected_uv_name(paint)
    shelf._box(button, (.075, .105, .12, 1.), 4*scale)
    label = ('绘制 ' if surface['fullscreen'] else '')+_uv_label(paint,name)
    shelf._text(label, button[0]+8*scale, button[1]+8*scale, 10*scale, (.82,.9,.94,1.), button[2]-27*scale)
    if not surface['fullscreen']:
        shelf._text('▴', button[0]+button[2]-18*scale, button[1]+8*scale, 10*scale, (.6,.78,.85,1.))
        if _state(paint).get('uv_menu'):
            for key, label, box in rows:
                shelf._box(box, (.07,.19,.20,1.) if key==name else (.055,.07,.085,1.), 2*scale)
                shelf._text(('✓ ' if key==name else '  ')+label,box[0]+7*scale,box[1]+8*scale,
                            10*scale,(.82,.93,.95,1.),box[2]-14*scale)
    event = _state(paint).get('last_event')
    editor=getattr(HOST,'_curve_edit',None)
    if surface['fullscreen'] and event is not None and not (editor and editor.cursor_suppressed(paint)):
        px, py = event.mouse_x-context.region.x, event.mouse_y-context.region.y
        if _contains(surface['rect'],px,py) and HOST._brush_shelf._event_hit(context,paint,event)[0] is None:
            radius = HOST._texture_brushes.pressure_radius(s,event,s.normal_detail_brush_radius)
            shader = gpu.shader.from_builtin('UNIFORM_COLOR')
            points = [(px+radius*math.cos(i*math.tau/64),py+radius*math.sin(i*math.tau/64)) for i in range(65)]
            shader.bind();shader.uniform_float('color',(.08,.48,1.,.95) if str(s.normal_detail_brush_mode).startswith('SHADOW_') else (.2,1.,.56,.95))
            batch_for_shader(shader,'LINE_STRIP',{'pos':points}).draw(shader)


def draw_editor():
    context = bpy.context
    if context.area is None or context.area.as_pointer() not in _EDITORS:
        return
    paint = HOST._active_normal_detail_paint_operator(context.window)
    if paint is None:
        return
    scale = float(context.preferences.system.ui_scale)
    draw(context, paint, layout(context.region.width, context.region.height, scale))


def draw_viewport(context, paint):
    state = _state(paint)
    if state.get('fullscreen'):
        draw(context, paint, canvas_layout(context, paint))
    elif state.get('inset'):
        draw(context, paint, _inset(context.region, float(context.preferences.system.ui_scale)))


def _inset(region, scale):
    width = min(280.*scale, region.width*.32)
    height = min(width+54.*scale, region.height*.42)
    return layout(width, height, scale, origin=(region.width-width-12*scale, 12*scale))


def canvas_layout(context, paint, area=None, region=None):
    area = area or context.area
    region = region or context.region
    if area is None or area.type != 'VIEW_3D':
        area = next(iter(paint._paint_areas(context)),None)
    if region is None and area is not None:
        region = HOST._normal_detail_window_region(area)
    if region is None:
        raise RuntimeError('UV 工作区的绘制区域已关闭。')
    scale = float(context.preferences.system.ui_scale)
    top = HOST._brush_shelf._canvas_top(area, region)
    surface = layout(region.width, top, scale, True, _state(paint))
    surface['title'] = (72*scale, top-25*scale)
    surface['close'] = (max(220*scale, region.width*.5-65*scale), top-36*scale, 130*scale, 26*scale)
    return surface


def _redraw(context):
    for area in context.screen.areas:
        area.tag_redraw()


def _end(context, paint):
    state = _state(paint)
    if state.get('stroke'):
        state['stroke'] = False
        state['previous'] = None
        HOST._undo._commit(paint)
        HOST._undo._reset_stroke(paint)
        paint._active_island_key = None
        paint._service_gpu_sdf_preview(context, force=True)
        paint._flush_gpu_preview(context, force=True)
    _redraw(context)


def _stamp(context, paint, event, surface, x, y):
    state = _state(paint)
    rect = surface['rect']
    if not _contains(rect, x, y):
        paint._stroke_previous_uv = None
        state['previous'] = None
        return False
    session = getattr(paint, '_gpu_session', None)
    if session is None:
        state['error'] = 'UV 绘制需要 GPU Compute 后端。'
        return False
    s = context.scene.nose_toon_normal_settings
    display_uv = ((x - rect[0]) / rect[2], (y - rect[1]) / rect[3])
    display_name = selected_uv_name(paint)
    # The fullscreen canvas follows the selected UV for presentation, while
    # the GPU texture remains owned by the active working UV.  Reproject each
    # cursor point through the cached triangle map before dispatching paint.
    uv = _reproject_uv(context, paint, display_name, display_uv)
    if uv is None:
        state['error'] = '所选 UV 此处没有对应的可绘制面。'
        return False
    mode = HOST.normal_detail_event_mode(s, event)
    if mode == 'FILL' and state.get('fill_done'):
        return False
    if event.ctrl and mode in {'FLATTEN', 'MATCH_NORMAL', 'CLONE'}:
        paint._tool_sample_uv = uv
        return False
    radius = HOST._texture_brushes.pressure_radius(s, event, float(s.normal_detail_brush_radius)) * session.width / rect[2]
    if s.normal_detail_pixel_snap:
        radius = float(s.normal_detail_pixel_radius)
        uv = HOST._texture_brushes.snap_uv(uv, session.width, session.height)
    mirror = None
    if s.normal_detail_paint_symmetry == 'SYMMETRIC':
        mirror_display = (2. * float(s.mirror_u_center) - display_uv[0], display_uv[1])
        mirror = _reproject_uv(context, paint, display_name, mirror_display)
    paint._refresh_mask(s)
    # Reuse a cached device mask. Never upload the whole mask per UV dab.
    if paint._active_island_key != ('__UV__',):
        texture = paint._gpu_island_mask_texture_cache.get(('__GLOBAL__',))
        if texture is None:
            session.update_mask(paint._mask_base)
            texture = session.mask_texture
            paint._gpu_island_mask_texture_cache[('__GLOBAL__',)] = texture
        session.mask_texture = texture
        paint._active_island_key = ('__UV__',)
        paint._mask = paint._mask_base
    start = paint._stroke_origin_uv is None
    if start:
        paint._stroke_origin_uv = uv
        paint._stroke_origin_mirrored_uv = mirror
        paint._stroke_origin_screen = (x, y)
    pressure = max(0., min(1., float(getattr(event, 'pressure', 1.)))) if s.normal_detail_use_pressure else 1.
    if pressure <= 1.e-4:
        pressure = 1.
    command = paint._gpu_stroke_command(mode=mode, uv=uv, mirrored_uv=mirror, radius=radius,
        strength=float(s.normal_detail_brush_strength) * float(state.get('strength_scale', 1.)), falloff=float(s.normal_detail_brush_falloff),
        pressure=pressure, mirror_u_center=float(s.mirror_u_center), thaw=bool(event.ctrl), stroke_start=start)
    command.hardness = float(s.normal_detail_brush_hardness)
    command.shape = str(s.normal_detail_brush_shape)
    command.aspect = float(s.normal_detail_brush_aspect)
    command.rotation = float(s.normal_detail_brush_rotation)
    command.target_height = float(s.normal_detail_paint_value)
    command.pixel_tip = bool(s.normal_detail_pixel_snap)
    if mode == 'TWIST':
        command.twist_angle = max(-math.pi, min(math.pi, (x - paint._stroke_origin_screen[0]) / max(1., s.normal_detail_brush_radius)))
    previous = paint._stroke_previous_uv
    count = 1 if previous is None or mode == 'FILL' else max(1, min(96, math.ceil(math.hypot(
        (uv[0]-previous[0])*session.width, (uv[1]-previous[1])*session.height) / max(1., radius*.22))))
    if count > 1:
        commands = []
        last, last_mirror = previous, paint._stroke_previous_mirrored_uv
        for index in range(1, count+1):
            fraction = index/count
            center = (previous[0]+(uv[0]-previous[0])*fraction, previous[1]+(uv[1]-previous[1])*fraction)
            center_mirror = None
            if mirror is not None:
                if last_mirror is None:
                    center_mirror = mirror
                else:
                    center_mirror = (last_mirror[0]+(mirror[0]-last_mirror[0])*fraction,
                                     last_mirror[1]+(mirror[1]-last_mirror[1])*fraction)
            values = dict(command.__dict__, center_uv=center, mirrored_uv=center_mirror,
                          previous_uv=last, mirrored_previous_uv=last_mirror, stroke_start=False)
            commands.append(HOST._gpu_paint.StrokeCommand(**values))
            last, last_mirror = center, center_mirror
        result = HOST._gpu_paint.apply_stroke_batch(session, commands)
    else:
        result = HOST._gpu_paint.apply_stroke(session, command)
    paint._stroke_previous_uv = uv
    paint._stroke_previous_mirrored_uv = mirror
    if result.dirty_bounds is None:
        return False
    if mode == 'FILL':
        state['fill_done'] = True
    HOST._undo._journal(paint)['changed'] = True
    paint._stroke_dirty_bounds = paint._merged_bounds(paint._stroke_dirty_bounds, result.dirty_bounds)
    paint._gpu_dirty_bounds = paint._merged_bounds(paint._gpu_dirty_bounds, result.dirty_bounds)
    if mode == 'FREEZE_MASK':
        paint._freeze_dirty = True
        paint._freeze_enabled = True
        paint._active_height_mask_cache = None
    HOST._single_view._queue_display_bounds(paint, result.dirty_bounds)
    context.scene['nose_normal_detail_revision'] = int(context.scene.get('nose_normal_detail_revision', 0)) + 1
    paint._schedule_stroke_preview_refresh(context)
    _redraw(context)
    return True


def intercept(context, paint, event, groom=None):
    if not getattr(paint, '_workspace_ready', False) or context.workspace.name != getattr(paint, '_workspace_name', ''):
        return False
    sync(context, paint)
    state = _state(paint)
    fullscreen = state.get('fullscreen', False)
    if state.get('uv_menu') and event.type == 'ESC' and event.value == 'PRESS':
        state['uv_menu'] = False
        _redraw(context)
        return True
    adjusting = state.get('radius_adjust')
    if adjusting is not None:
        if event.type.startswith('TIMER'):
            return False
        s = context.scene.nose_toon_normal_settings
        if event.type == 'RIGHTMOUSE' and event.value == 'RELEASE':
            state['radius_adjust'] = None
        elif event.type == 'ESC' and event.value == 'PRESS':
            s.normal_detail_brush_radius = adjusting['radius']
            adjusting['cancelled'] = True
        elif event.type in {'MOUSEMOVE', 'INBETWEEN_MOUSEMOVE'} and not adjusting.get('cancelled'):
            cx, cy = adjusting['center']
            s.normal_detail_brush_radius = HOST._detail.radial_brush_radius(
                adjusting['radius'], adjusting['radius'], math.hypot(event.mouse_x-cx, event.mouse_y-cy))
        _redraw(context)
        return True
    if event.type == 'TIMER':
        previous = state.get('last_event')
        s = context.scene.nose_toon_normal_settings
        if fullscreen and state.get('stroke') and previous is not None and HOST._texture_brushes.timed_airbrush(s):
            now = time.monotonic()
            dt = now - state.get('spray_time', now)
            if dt >= .02:
                state['spray_time'] = now
                area = next((a for a in context.screen.areas if a.as_pointer() == state.get('stroke_area')), None)
                region = next((r for r in area.regions if r.type == 'WINDOW'), None) if area else None
                if region is not None and HOST._brush_shelf._event_hit(context, paint, previous)[0] is None:
                    surface = canvas_layout(context, paint, area, region)
                    state['strength_scale'] = (1. - math.exp(-s.normal_detail_brush_strength * min(dt, .1) * 8.)) / max(s.normal_detail_brush_strength, 1.e-8)
                    try:
                        _stamp(context, paint, previous, surface, previous.mouse_x-region.x, previous.mouse_y-region.y)
                    finally:
                        state['strength_scale'] = 1.
        return False
    area = next((a for a in context.screen.areas if a.x <= event.mouse_x < a.x + a.width and a.y <= event.mouse_y < a.y + a.height), None)
    region = next((r for r in area.regions if r.type == 'WINDOW' and r.x <= event.mouse_x < r.x + r.width and r.y <= event.mouse_y < r.y + r.height), None) if area else None
    preview = bool(area and area.as_pointer() in _EDITORS)
    canvas = bool(fullscreen and area and area.type == 'VIEW_3D')
    inset = None
    if region and area.type == 'VIEW_3D' and state.get('inset') and not fullscreen:
        inset = _inset(region, float(context.preferences.system.ui_scale))
        ox, oy = inset['origin']
        preview = _contains((ox, oy, inset['width'], inset['height']), event.mouse_x-region.x, event.mouse_y-region.y)
    if fullscreen and event.type == 'ESC' and event.value == 'PRESS':
        _end(context, paint)
        state['fullscreen'] = False
        _redraw(context)
        return True
    if state.get('stroke') and event.type == 'LEFTMOUSE' and event.value == 'RELEASE':
        _end(context, paint)
        return True
    if not region or not (preview or canvas):
        return bool(state.get('stroke')) and event.type in {'MOUSEMOVE', 'INBETWEEN_MOUSEMOVE'}
    # Existing dock controls retain priority above the full UV canvas.
    if canvas and not state.get('stroke') and HOST._brush_shelf._event_hit(context, paint, event)[0] is not None:
        return False
    surface = inset if inset is not None else canvas_layout(context, paint, area, region) if canvas else layout(region.width, region.height, float(context.preferences.system.ui_scale))
    x, y = event.mouse_x - region.x, event.mouse_y - region.y
    button, rows = uv_menu_layout(surface, paint)
    if preview and not surface['fullscreen']:
        if event.type == 'LEFTMOUSE' and event.value in {'PRESS','DOUBLE_CLICK'} and _contains(button,x,y):
            state['uv_menu'] = not state.get('uv_menu',False)
            state['preview_click'] = None
            _redraw(context)
            return True
        if state.get('uv_menu'):
            if event.type == 'LEFTMOUSE' and event.value == 'PRESS':
                chosen = next((key for key,label,box in rows if _contains(box,x,y)),None)
                if chosen is not None:
                    select_uv(context,paint,chosen)
                else:
                    state['uv_menu'] = False
                    _redraw(context)
                return True
            if event.type == 'RIGHTMOUSE' and event.value == 'PRESS':
                state['uv_menu'] = False
                _redraw(context)
                return True
            return event.type in {'LEFTMOUSE','RIGHTMOUSE','MOUSEMOVE','INBETWEEN_MOUSEMOVE','WHEELUPMOUSE','WHEELDOWNMOUSE'}
    if canvas and _contains(button,x,y):
        return event.type in {'LEFTMOUSE','RIGHTMOUSE','MOUSEMOVE','INBETWEEN_MOUSEMOVE'}
    if event.type in {'MOUSEMOVE', 'INBETWEEN_MOUSEMOVE', 'LEFTMOUSE'}:
        state['last_event'] = SimpleNamespace(mouse_x=event.mouse_x, mouse_y=event.mouse_y,
            ctrl=event.ctrl, shift=event.shift, pressure=float(getattr(event, 'pressure', 1.)))
    if event.type == 'RIGHTMOUSE':
        if event.value == 'PRESS':
            if canvas and _contains(surface['rect'], x, y):
                if not state.get('stroke'):
                    radius = float(context.scene.nose_toon_normal_settings.normal_detail_brush_radius)
                    state['radius_adjust'] = dict(radius=radius, center=(event.mouse_x-radius, event.mouse_y))
                    state['last_event'] = SimpleNamespace(mouse_x=event.mouse_x, mouse_y=event.mouse_y,
                        ctrl=False, shift=False, pressure=1.)
                return True
            _end(context, paint)
            with context.temp_override(area=area, region=region):
                bpy.ops.wm.call_menu(name='NOSE_NORMAL_MT_uv_export')
        return True
    double_click = event.type == 'LEFTMOUSE' and event.value == 'DOUBLE_CLICK'
    if preview and event.type == 'LEFTMOUSE' and event.value == 'PRESS':
        previous_click = state.get('preview_click')
        now = time.monotonic()
        double_click = bool(previous_click and now-previous_click[0] < .4 and math.hypot(x-previous_click[1], y-previous_click[2]) < 8.)
        state['preview_click'] = None if double_click else (now, x, y)
    if double_click:
        _end(context, paint)
        if preview:
            if getattr(paint, '_gpu_session', None) is None or paint._runtime_backend != 'GPU_COMPUTE':
                paint.report({'WARNING'}, 'UV 绘制需要 GPU Compute 后端，请在高级设置中启用后重新进入细修。')
                return True
            state['fullscreen'] = True
            state['uv_menu'] = False
            state['zoom'] = 1.
            state['pan'] = (0., 0.)
            if context.scene.get('nose_normal_groom_active', False):
                # UV supports normal texels; grooming remains a surface-vector tool.
                bpy.ops.nose_normal.finish_groom('EXEC_DEFAULT')
                paint.report({'INFO'}, 'UV 空间已切换为法线绘制；引导线梳理在 3D 视图中使用。')
        _redraw(context)
        return True
    if canvas and event.type == 'LEFTMOUSE' and event.value == 'PRESS':
        if _contains(surface['close'], x, y):
            state['fullscreen'] = False
            _redraw(context)
            return True
        if _contains(surface['rect'], x, y):
            if context.scene.get('nose_normal_groom_active', False):
                bpy.ops.nose_normal.finish_groom('EXEC_DEFAULT')
                paint.report({'INFO'}, 'UV 画布绘制法线；梳理引导线请返回 3D。')
            HOST._undo._reset_stroke(paint)
            HOST._undo._begin(paint, 'paint')
            state['stroke'] = True
            state['fill_done'] = False
            state['stroke_area'] = area.as_pointer()
            state['spray_time'] = time.monotonic()
            _stamp(context, paint, event, surface, x, y)
        return True
    if canvas and event.type in {'MOUSEMOVE', 'INBETWEEN_MOUSEMOVE'} and state.get('stroke'):
        if HOST._brush_shelf._event_hit(context, paint, event)[0] is not None:
            paint._stroke_previous_uv = None
        elif not HOST._texture_brushes.timed_airbrush(context.scene.nose_toon_normal_settings):
            _stamp(context, paint, event, surface, x, y)
        return True
    if (canvas or preview) and event.type == 'Z' and event.value == 'PRESS' and event.ctrl:
        _end(context, paint)
        HOST._undo._step(paint, context, redo=bool(event.shift))
        return True
    if canvas and event.type in {'WHEELUPMOUSE', 'WHEELDOWNMOUSE'}:
        state['zoom'] = max(.25, min(8., state['zoom'] * (1.12 if event.type == 'WHEELUPMOUSE' else 1. / 1.12)))
        _redraw(context)
        return True
    if canvas and event.type == 'MIDDLEMOUSE':
        state['pan_start'] = (x, y, state['pan']) if event.value == 'PRESS' else None
        return True
    if canvas and event.type in {'MOUSEMOVE', 'INBETWEEN_MOUSEMOVE'} and state.get('pan_start'):
        a, b, origin = state['pan_start']
        state['pan'] = (origin[0] + x - a, origin[1] + y - b)
        _redraw(context)
        return True
    return event.type in {'LEFTMOUSE', 'MOUSEMOVE', 'INBETWEEN_MOUSEMOVE', 'MIDDLEMOUSE', 'WHEELUPMOUSE', 'WHEELDOWNMOUSE'}


class NOSE_NORMAL_OT_uv_export(bpy.types.Operator):
    bl_idname = 'nose_normal.uv_export'
    bl_label = '导出法线贴图'
    bl_description = '导出包含法线笔画与引导线梳理的最终切线空间法线'
    resolution: EnumProperty(name='导出分辨率', items=[(str(v), f'{v} × {v}', '') for v in (512, 1024, 2048, 4096)], default='2048')
    directory: StringProperty(name='输出文件夹', subtype='DIR_PATH')

    def invoke(self, context, event):
        s = context.scene.nose_toon_normal_settings
        self.directory = s.output_dir
        current = str(s.resolution)
        self.resolution = current if current in {'512', '1024', '2048', '4096'} else '2048'
        return context.window_manager.invoke_props_dialog(self, width=360)

    def draw(self, context):
        self.layout.prop(self, 'resolution')
        self.layout.prop(self, 'directory')
        paint = HOST._active_normal_detail_paint_operator(context.window)
        if paint is not None:
            self.layout.label(text='导出 '+_uv_label(paint,selected_uv_name(paint)), icon='GROUP_UVS')
        self.layout.label(text='最终切线法线 · 包含梳理效果', icon='NORMALS_FACE')

    def execute(self, context):
        s = context.scene.nose_toon_normal_settings
        try:
            path, width, height = HOST._multitarget_export_painted_normal_png(context, s, s.target_mesh,
                export_resolution=int(self.resolution), output_dir=self.directory)
            self.report({'INFO'}, f'已导出 {width} × {height}：{path}')
            return {'FINISHED'}
        except Exception as exc:
            self.report({'ERROR'}, str(exc))
            return {'CANCELLED'}


class NOSE_NORMAL_MT_uv_export(bpy.types.Menu):
    bl_idname = 'NOSE_NORMAL_MT_uv_export'
    bl_label = 'UV 法线预览'

    def draw(self, context):
        self.layout.operator('nose_normal.uv_export', text='导出法线贴图…', icon='EXPORT')


CLASSES = (NOSE_NORMAL_OT_uv_export, NOSE_NORMAL_MT_uv_export)


def install(host):
    global HOST
    HOST = host

