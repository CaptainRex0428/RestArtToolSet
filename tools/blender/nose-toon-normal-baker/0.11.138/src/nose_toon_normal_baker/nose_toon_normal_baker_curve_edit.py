"""Direct on-canvas region/profile editing without leaving texture paint."""
import math
import traceback
import bpy
import gpu
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
from bpy_extras import view3d_utils as view
from . import nose_toon_normal_baker_curve_refresh as refresh
from . import nose_toon_normal_baker_curve_translate as translate

HOST = None
_GUIDE_LINE_SHADER = None


def state(op):
    value = getattr(op, '_curve_edit_state', None)
    if value is None:
        value = dict(kind=None, drag=None, index=None, capture=False, menu=None, right_pending=None)
        op._curve_edit_state = value
    return value


def source(context, kind):
    return (HOST.custom_region_outline_object(context.scene) if kind == 'REGION'
            else HOST.cheek_profile_object(context.scene))


def available(context, op, kind):
    obj = source(context, kind)
    settings = context.scene.nose_toon_normal_settings
    flag = 'sdf_show_region_curve' if kind == 'REGION' else 'sdf_show_profile_curve'
    try:
        drag=state(op).get('drag')
        preview_visible=bool(drag and drag.get('mode')=='TRANSLATE'
            and obj is not None and obj.name in drag.get('preview_visibility',{}))
        return bool(obj and obj.type == 'CURVE' and obj.parent
                    and obj.parent.type == 'MESH' and obj.data.splines
                    and HOST._paint_target.source_object(obj.parent) == HOST._paint_target.source_object(settings.target_mesh)
                    and getattr(op, '_consistent_structure', None) is not None
                    and obj.data.splines[0].type == ('POLY' if kind == 'REGION' else 'BEZIER')
                    and getattr(settings, flag, True)
                    and (preview_visible or (not obj.hide_get() and not obj.hide_viewport
                    and obj.visible_get())))
    except ReferenceError:
        return False


def handles(context, op, area, region, kind, screen_offset=None):
    if not available(context, op, kind):
        return []
    obj = source(context, kind)
    spline = obj.data.splines[0]
    points = list(spline.bezier_points if spline.type == 'BEZIER' else spline.points)
    if kind == 'REGION' and len(points) > 2 and (Vector(points[0].co[:3])-Vector(points[-1].co[:3])).length < 1e-6:
        points = points[:-1]
    result = []
    for index, point in enumerate(points):
        world = obj.matrix_world @ Vector(point.co[:3])
        screen = view.location_3d_to_region_2d(region, area.spaces.active.region_3d, world)
        if screen is not None:
            if screen_offset is not None:
                screen = screen + Vector(screen_offset)
            result.append(dict(index=index, world=world, screen=screen,
                               editable=kind != 'PROFILE' or 0 < index < len(points)-1))
    return result


def _line(context, kind, area, region, screen_offset=None):
    obj = source(context, kind)
    if kind == 'PROFILE':
        world = [obj.parent.matrix_world @ p for p in HOST.profile_local_samples(obj, resolution=16)]
    else:
        spline = obj.data.splines[0]
        world = [obj.matrix_world @ Vector(p.co[:3]) for p in spline.points]
        if world and (world[0]-world[-1]).length > 1e-6:
            world.append(world[0])
    result = [view.location_3d_to_region_2d(region, area.spaces.active.region_3d, p) for p in world]
    if screen_offset is not None:
        off = Vector(screen_offset)
        result = [p + off if p is not None else None for p in result]
    return result


def _translate_preview_offset(context, op):
    """Return a cheap screen-space preview offset for a pending translation.

    While the whole-curve gesture is in preview we deliberately do not raycast,
    project UVs, rebuild the SDF, or touch curve datablocks.  The guide overlay
    is simply translated in screen space until the confirming click performs
    the one authoritative surface solve.  This keeps MOUSEMOVE O(1), even on
    dense meshes.
    """
    d = state(op).get('drag')
    if not d or d.get('mode') != 'TRANSLATE':
        return None
    current = d.get('preview_mouse')
    origin = d.get('preview_origin')
    if current is None or origin is None:
        return None
    return (float(current[0] - origin[0]), float(current[1] - origin[1]))


def _cache_translation_preview(context, op):
    """Capture four projected guide lines once; keep mouse events mesh-free."""
    d=state(op)['drag'];a=d['area'];r=d['region'];rv=a.spaces.active.region_3d
    data=d['data'];surface=data['surface'];world=data['target'].matrix_world
    d['preview_view_layer']=context.view_layer
    ref=world @ data['reference']
    origin=view.location_3d_to_region_2d(r,rv,ref)
    right=view.location_3d_to_region_2d(r,rv,world @ (data['reference']+Vector(surface.right)*surface.scale))
    up=view.location_3d_to_region_2d(r,rv,world @ (data['reference']+Vector(surface.up)*surface.scale))
    # Map pointer displacement into the face plane, reflect its horizontal
    # component, and project back to this view.  This also works when the
    # model/view is rotated; a raw screen-x negation does not.
    if origin is not None and right is not None and up is not None:
        x=right-origin;y=up-origin;basis=Matrix(((x.x,y.x),(x.y,y.y)))
        d['preview_mirror_matrix']=basis @ Matrix(((-1.,0.),(0.,1.))) @ basis.inverted_safe()
    else:d['preview_mirror_matrix']=Matrix(((-1.,0.),(0.,1.)))
    entries=[(source(context,'REGION'),'REGION',False,(1.,.77,.13,1.)),
             (source(context,'PROFILE'),'PROFILE',False,(.96,.25,.85,1.)),
             (bpy.data.objects.get(HOST.MIRRORED_REGION_OUTLINE_OBJECT_NAME),'REGION',True,(.1,.8,1.,1.)),
             (bpy.data.objects.get(HOST.MIRRORED_CHEEK_PROFILE_OBJECT_NAME),'PROFILE',True,(.1,.8,1.,1.))]
    d['preview_lines']=[];d['preview_handles']={};d['preview_visibility']={}
    for obj,kind,mirrored,color in entries:
        if obj is None or obj.type!='CURVE' or not obj.data.splines or obj.hide_get() or obj.hide_viewport or not obj.visible_get():continue
        spline=obj.data.splines[0]
        if spline.type=='BEZIER':
            points=[obj.parent.matrix_world @ p for p in HOST.profile_local_samples(obj,resolution=16)]
        else:
            points=[obj.matrix_world @ Vector(p.co[:3]) for p in spline.points]
            if spline.use_cyclic_u and points and (points[0]-points[-1]).length>1.e-6:points.append(points[0])
        projected=[view.location_3d_to_region_2d(r,rv,p) for p in points]
        d['preview_lines'].append(dict(points=projected,mirrored=mirrored,color=color))
        if not mirrored:d['preview_handles'][kind]=handles(context,op,a,r,kind)
        d['preview_visibility'][obj.name]=(obj,bool(obj.hide_get()))
    # The green zero-height reference rings belong to the committed region.
    # Keep them out of the placement preview, otherwise their old positions
    # look like a second, unmoving copy of the yellow/cyan boundaries.
    for name in (HOST.ZERO_HEIGHT_RING_OBJECT_NAME,HOST.MIRRORED_ZERO_HEIGHT_RING_OBJECT_NAME):
        obj=bpy.data.objects.get(name)
        if obj is not None and not obj.hide_viewport and not obj.hide_get():
            d['preview_visibility'][obj.name]=(obj,False)
    # Hide only the native objects, once, so their old positions do not remain
    # under the moving overlay. Curve data, settings and shader inputs stay
    # untouched. available() recognizes these temporarily hidden objects.
    for obj,_hidden in d['preview_visibility'].values():obj.hide_set(True,view_layer=d['preview_view_layer'])


def _restore_translation_visibility(op):
    d=state(op).get('drag')
    if d:
        for obj,hidden in d.get('preview_visibility',{}).values():
            try:obj.hide_set(hidden,view_layer=d['preview_view_layer'])
            except (ReferenceError,RuntimeError):pass


def _distance(point, a, b):
    delta = b-a
    t = max(0., min(1., (point-a).dot(delta)/max(delta.length_squared, 1e-12)))
    return (point-a-delta*t).length


def _redraw(context):
    HOST.tag_normal_detail_workspace_redraw(context.window)


def _clear(context, op):
    _restore_translation_visibility(op)
    state(op).update(kind=None, drag=None, index=None, capture=False, menu=None, right_pending=None)
    context.workspace.status_text_set(None)
    _redraw(context)


def _status(context, kind):
    context.workspace.status_text_set(
        '黄色区域：拖动控制点调整边界 · Esc 返回画笔 · 拖动中右键取消 · Ctrl Z 撤销' if kind == 'REGION' else
        '紫色凸面：上下拖动控制点调整深度（端点固定）· Esc 返回画笔 · 拖动中右键取消 · Ctrl Z 撤销')


def _canvas(context, op, event):
    for area in op._paint_areas(context):
        for region in area.regions:
            if (HOST._brush_shelf._visible(context,op,area,region)
                    and region.x<=event.mouse_x<region.x+region.width
                    and region.y<=event.mouse_y<region.y+region.height):
                return area,region
    return None,None


def _pick(context,op,area,region,xy):
    candidates=[]
    scale=float(context.preferences.system.ui_scale)
    for kind in ('PROFILE','REGION'):
        if not available(context,op,kind):continue
        line=_line(context,kind,area,region)
        distance=min((_distance(xy,a,b) for a,b in zip(line,line[1:])
                      if a is not None and b is not None),default=1e9)
        if distance<=9*scale:candidates.append((distance,kind))
    return min(candidates)[1] if candidates else None


def _menu_layout(context,op):
    menu=state(op)['menu']
    if menu is None:return None
    scale=float(context.preferences.system.ui_scale)
    entries=[('EDIT','编辑区域边界' if menu['kind']=='REGION' else '编辑凸面曲线','CURVE_BEZCURVE')]
    entries.append(('TRANSLATE','整体平移 · 黄色区域 + 紫色凸面','TRANSFORM_MOVE'))
    if menu['kind']=='REGION':
        entries.append(('PAINT_REGION','在黄色区域内绘制法线','BRUSH_DATA'))
        if context.scene.nose_toon_normal_settings.normal_detail_mask_mode=='YELLOW_REGION':
            entries.append(('PAINT_ALL','恢复整个模型绘制','MESH_UVSPHERE'))
    entries.append(('LOCK','锁定曲线 / 返回画笔','LOCKED'))
    width=252*scale;row=35*scale;header=36*scale;footer=26*scale
    height=header+footer+row*len(entries)+12*scale
    r=menu['region'];x,y=menu['position']
    x=max(6*scale,min(x,r.width-width-6*scale))
    y=max(6*scale,min(y-height,r.height-height-6*scale))
    items=[dict(id=key,label=label,icon=icon,rect=(x+6*scale,y+height-header-(i+1)*row,width-12*scale,row-2*scale))
           for i,(key,label,icon) in enumerate(entries)]
    return dict(rect=(x,y,width,height),items=items,scale=scale)


def _menu_action(context,op,action,event=None):
    s=state(op);menu=s['menu'];kind=menu['kind']
    _clear(context,op)
    if action=='EDIT':
        if available(context,op,kind):s['kind']=kind;_status(context,kind)
    elif action=='TRANSLATE':
        if not all(available(context,op,k) for k in ('REGION','PROFILE')):
            op.report({'WARNING'},'请显示黄色区域和紫色凸面曲线后再整体平移。')
        else:
            s['kind']=kind
            refresh.begin(context,op,'TRANSLATE')
            data=translate.prepare(HOST,context)
            region=menu['region'];area=menu['area']
            mouse=(event.mouse_x,event.mouse_y) if event is not None else (
                menu['position'][0]+region.x,menu['position'][1]+region.y)
            s['drag']=dict(mode='TRANSLATE',area=area,region=region,scene=context.scene,
                window=context.window,data=data,start=translate.plane_mouse(data,area,region,mouse),
                # Preview is deliberately screen-space only.  Do not project
                # or mutate curves until the confirming click.
                preview_origin=(event.mouse_x,event.mouse_y) if event is not None else mouse,
                preview_mouse=(event.mouse_x,event.mouse_y) if event is not None else mouse,
                await_release=event is not None and event.type=='LEFTMOUSE',invalid=False)
            _cache_translation_preview(context,op)
            _translate_status(context)
    elif action in {'PAINT_REGION','PAINT_ALL'}:
        settings=context.scene.nose_toon_normal_settings
        if context.scene.get('nose_normal_groom_active',False):bpy.ops.nose_normal.finish_groom()
        if str(settings.normal_detail_brush_mode).startswith('SHADOW_'):
            settings.normal_detail_brush_mode=getattr(op,'_curve_last_normal_mode','RAISE')
        HOST._tool_ui.select_category_for_tool(settings,settings.normal_detail_brush_mode)
        settings.normal_detail_mask_mode='YELLOW_REGION' if action=='PAINT_REGION' else 'WHOLE_HEAD'
        HOST._single_view._update_display(settings,context)
    s['capture']=True
    HOST._brush_shelf._break_segment(op,HOST._groom._ACTIVE)
    _redraw(context)


def _menu_event(context,op,event):
    s=state(op);menu=s['menu']
    if (event.type=='WINDOW_DEACTIVATE' or context.scene!=menu['scene']
            or context.window!=menu['window'] or not available(context,op,menu['kind'])):
        s['menu']=None;_redraw(context);return True
    if event.type=='TIMER':return False
    layout=_menu_layout(context,op);r=menu['region']
    xy=(event.mouse_x-r.x,event.mouse_y-r.y)
    hit=next((i for i in layout['items'] if HOST._brush_shelf.contains(i['rect'],*xy)),None)
    if event.type in {'MOUSEMOVE','INBETWEEN_MOUSEMOVE'}:
        menu['hover']=hit['id'] if hit else None;_redraw(context)
    elif event.type in {'ESC','RIGHTMOUSE'} and event.value=='PRESS':
        s['menu']=None;s['capture']=event.type=='RIGHTMOUSE';_redraw(context)
    elif event.type=='LEFTMOUSE' and event.value=='PRESS':
        if hit:_menu_action(context,op,hit['id'],event)
        else:s['menu']=None;s['capture']=True;_redraw(context)
    elif event.value=='PRESS' and event.type in {'UP_ARROW','DOWN_ARROW'}:
        ids=[i['id'] for i in layout['items']];index=ids.index(menu['hover']) if menu.get('hover') in ids else -1
        menu['hover']=ids[(index+(-1 if event.type=='UP_ARROW' else 1))%len(ids)];_redraw(context)
    elif event.value=='PRESS' and event.type in {'RET','NUMPAD_ENTER'}:
        _menu_action(context,op,menu.get('hover') or 'EDIT',event)
        s['capture']=False
    return True


def _right_event(context,op,event,groom):
    s=state(op);pending=s['right_pending']
    if (event.type=='WINDOW_DEACTIVATE' or context.scene!=pending['scene']
            or context.window!=pending['window'] or not available(context,op,pending['kind'])
            or (event.type=='ESC' and event.value=='PRESS')):
        s['right_pending']=None;s['capture']=event.type=='ESC';return True
    if event.type=='TIMER':return False
    if event.type in {'MOUSEMOVE','INBETWEEN_MOUSEMOVE'}:
        distance=math.hypot(event.mouse_x-pending['start'][0],event.mouse_y-pending['start'][1])
        if distance>=6*float(context.preferences.system.ui_scale):
            # Hand the gesture to the original radius owner, from its original
            # press position. Clear pending first: groom owns later releases.
            s['right_pending']=None
            if s['kind']:_clear(context,op)
            owner=groom if groom is not None else op
            radius=pending['radius'];x,y=pending['start']
            owner._radius_adjust_active=True
            owner._radius_adjust_pending_release=False
            owner._cursor_erase=False
            owner._radius_adjust_start_radius=radius
            owner._radius_adjust_start_distance=radius
            owner._radius_adjust_center=(x-radius,y)
            owner._active_paint_area_pointer=pending['area'].as_pointer()
            owner._cursor_area=pending['area'].as_pointer()
            owner._cursor_region=pending['region'].as_pointer()
            owner._cursor_position=(event.mouse_x-pending['region'].x,event.mouse_y-pending['region'].y)
            return False
    elif event.type=='RIGHTMOUSE' and event.value=='RELEASE':
        s['right_pending']=None
        s['menu']=dict(kind=pending['kind'],area=pending['area'],region=pending['region'],
                       position=(event.mouse_x-pending['region'].x,event.mouse_y-pending['region'].y),
                       scene=context.scene,window=context.window,hover=None)
        _redraw(context)
    return True


def _draw_menu(context,op):
    menu=state(op)['menu']
    if menu is None or context.area!=menu['area'] or context.region!=menu['region']:return
    shelf=HOST._brush_shelf;layout=_menu_layout(context,op);scale=layout['scale']
    x,y,w,h=layout['rect'];color=(1.,.77,.13,1.) if menu['kind']=='REGION' else (.96,.25,.85,1.)
    blend=gpu.state.blend_get();gpu.state.blend_set('ALPHA')
    try:
        shelf._panel(layout['rect'],scale)
        shelf._box((x+12*scale,y+h-25*scale,3*scale,12*scale),color,scale)
        shelf._text('伦勃朗 · 区域边界' if menu['kind']=='REGION' else '伦勃朗 · 脸颊凸面',x+24*scale,y+h-24*scale,12*scale,(.92,.94,.98,1.))
        for item in layout['items']:
            bx,by,bw,bh=item['rect']
            if menu.get('hover')==item['id']:shelf._box(item['rect'],(.13,.18,.24,1.),4*scale)
            icon='RAISE' if item['id']=='EDIT' else 'DRAG' if item['id']=='TRANSLATE' else 'RANGE_REGION' if item['id']=='PAINT_REGION' else 'RANGE_ALL' if item['id']=='PAINT_ALL' else 'FREEZE_MASK'
            shelf.icon_draw.draw(icon,(bx+8*scale,by+8*scale,17*scale,17*scale),color)
            shelf._text(item['label'],bx+33*scale,by+11*scale,11*scale,(.88,.91,.95,1.))
        shelf._text('右键拖动调半径 · Esc 关闭菜单',x+13*scale,y+11*scale,9*scale,(.55,.62,.71,1.))
    finally:gpu.state.blend_set(blend)


def cursor_suppressed(op):
    s=state(op)
    return bool(s['kind'] or s['menu'])


def _begin(context, op, event, area, region, handle):
    s = state(op)
    obj = source(context, s['kind'])
    settings = context.scene.nose_toon_normal_settings
    refresh.begin(context, op, s['kind'])
    drag = dict(area=area, region=region, start=(event.mouse_x, event.mouse_y), object=obj,
                scene=context.scene, window=context.window)
    if s['kind'] == 'PROFILE':
        anchors = HOST.ensure_cheek_profile_depth_anchors(obj, settings)
        drag['depths'] = HOST.cheek_profile_control_depths(obj, anchors)
        # Screen-space scale stays stable across zoom and model units.
        p = handle['screen']
        a = view.region_2d_to_location_3d(region, area.spaces.active.region_3d, p, handle['world'])
        b = view.region_2d_to_location_3d(region, area.spaces.active.region_3d, p+Vector((0,1)), handle['world'])
        drag['scale'] = (obj.parent.matrix_world.inverted().to_3x3() @ (b-a)).length
    else:
        mesh = obj.parent.data
        drag['bvh'] = BVHTree.FromPolygons([v.co for v in mesh.vertices], [p.vertices[:] for p in mesh.polygons])
        points = obj.data.splines[0].points
        drag['closed_duplicate'] = len(points)>2 and (Vector(points[0].co[:3])-Vector(points[-1].co[:3])).length<1e-6
        # Keep the grabbed point under the cursor instead of snapping to the click offset.
        drag['offset'] = handle['screen']-Vector((event.mouse_x-region.x, event.mouse_y-region.y))
    s.update(drag=drag, index=handle['index'])
    HOST._brush_shelf._break_segment(op, HOST._groom._ACTIVE)


def _move(context, op, event):
    s = state(op); d = s['drag']; obj = d['object']
    if s['kind'] == 'PROFILE':
        delta = (event.mouse_y-d['start'][1])*d['scale']
        HOST.apply_cheek_profile_depth_delta(obj, context.scene.nose_toon_normal_settings,
                                            [s['index']], d['depths'], delta)
    else:
        region=d['region']; rv3d=d['area'].spaces.active.region_3d
        xy=Vector((event.mouse_x-region.x,event.mouse_y-region.y))+d['offset']
        origin=view.region_2d_to_origin_3d(region,rv3d,xy)
        direction=view.region_2d_to_vector_3d(region,rv3d,xy)
        inverse=obj.parent.matrix_world.inverted()
        ray=(inverse.to_3x3() @ direction).normalized()
        hit, normal, face, distance=d['bvh'].ray_cast(inverse @ origin,ray)
        if hit is None:
            return
        point=obj.matrix_local.inverted() @ hit
        points=obj.data.splines[0].points
        points[s['index']].co=(*point,1.)
        if s['index']==0 and d['closed_duplicate']:
            points[-1].co=points[0].co
        obj.data.update_tag()
    refresh.refresh(context,op)
    _redraw(context)


def _drag_event(context,op,event):
    s=state(op)
    if not s['drag']:
        return False
    if (event.type=='WINDOW_DEACTIVATE' or context.scene!=s['drag']['scene']
            or context.window!=s['drag']['window']
            or not available(context,op,s['kind'])):
        refresh.cancel(context,op)
        _clear(context,op)
        return True
    if event.type in {'MOUSEMOVE','INBETWEEN_MOUSEMOVE'}:
        _move(context,op,event)
    elif event.type=='LEFTMOUSE' and event.value=='RELEASE':
        refresh.commit(context,op);s['drag']=None
        _redraw(context)
    elif event.type in {'ESC','RIGHTMOUSE'} and event.value=='PRESS':
        refresh.cancel(context,op);s['drag']=None;s['capture']=True
        _redraw(context)
    elif event.type=='TIMER':
        refresh.refresh(context,op)
        return False
    # A drag owns pointer/keyboard input, but timer servicing remains enabled.
    return event.type!='TIMER'


def _translate_status(context, invalid=False):
    context.workspace.status_text_set(
        ('当前位置越过表面 / UV 边界，请移回脸部再确认 · ' if invalid else '整体平移预览：确认后更新法线与阴影 · ')
        +'左键确认 · Esc / 右键取消 · Ctrl Z 可撤销')


def _translate_commit(context,op,event):
    """Validate and calculate exactly once at the confirming click."""
    d=state(op)['drag'];data=d['data']
    try:
        delta=translate.mouse_delta(data,d['area'],d['region'],
            (event.mouse_x,event.mouse_y),d['start'])
        # Guides were previewed as a GPU overlay, so there is no temporary
        # curve datablock pose to restore here.  Go directly to the single
        # authoritative surface/UV solve.
        changed=translate.move_data(HOST,context,data,delta)
    except ValueError:
        d['preview_delta']=tuple(data['delta']);d['invalid']=True
        _translate_status(context,True);_redraw(context)
        return False
    # Only a real displacement needs the expensive resident SDF/GPU rebuild.
    # A same-position click still closes the undo interaction, but publishes
    # no new preview and therefore skips the full calculation.
    refresh.commit(context,op,refresh_needed=bool(changed))
    return True


def _translate_event(context,op,event):
    s=state(op);d=s['drag']
    if (event.type=='WINDOW_DEACTIVATE' or context.scene!=d['scene'] or context.window!=d['window']
            or d['area'] not in tuple(context.window.screen.areas)
            or not all(available(context,op,k) for k in ('REGION','PROFILE'))):
        refresh.cancel(context,op);_clear(context,op)
        return True
    if event.type=='TIMER':
        # Whole-curve preview is an overlay-only interaction.  A timer must
        # never rebuild the SDF while the pointer is moving; the confirming
        # click below performs the sole authoritative solve.
        return False
    if event.type=='LEFTMOUSE' and event.value=='RELEASE':
        # The release belonging to choosing the menu item only arms the next
        # click. It must never commit the freshly started translation.
        d['await_release']=False
        return True
    if event.type in {'ESC','RIGHTMOUSE'} and event.value=='PRESS':
        refresh.cancel(context,op);_clear(context,op);s['capture']=event.type=='RIGHTMOUSE'
        return True
    if event.type=='LEFTMOUSE' and event.value=='PRESS' and not d['await_release']:
        # Pointer motion may be coalesced before this press. Commit the click's
        # actual position, or the last valid pose if it lies beyond the face.
        if _translate_commit(context,op,event):
            _clear(context,op);s['capture']=True
        return True
    if event.type in {'MOUSEMOVE','INBETWEEN_MOUSEMOVE'}:
        # O(1) preview: only remember the pointer and redraw the two guide
        # overlays.  Surface projection, UV validation and shader refresh are
        # deferred until the next left-button press.
        d['preview_mouse']=(event.mouse_x,event.mouse_y)
        d['invalid']=False
        _translate_status(context)
        _redraw(context)
    # This mode owns all pointer and keyboard input until confirm/cancel,
    # including middle mouse, toolbar clicks and the groom handler.
    return True


def intercept(context,op,event,groom,previous):
    s=state(op)
    mode=str(context.scene.nose_toon_normal_settings.normal_detail_brush_mode)
    if not mode.startswith('SHADOW_'):op._curve_last_normal_mode=mode
    if s['drag']:
        if s['drag'].get('mode')=='TRANSLATE':return _translate_event(context,op,event)
        return _drag_event(context,op,event)
    if s['menu']:
        return _menu_event(context,op,event)
    if s['right_pending']:
        return _right_event(context,op,event,groom)
    # Radius capture owns release even over a floating toolbar or sidebar.
    # Groom already has the equivalent guard in its modal wrapper.
    if getattr(op,'_radius_adjust_active',False) or getattr(op,'_radius_adjust_pending_release',False):
        return False
    if s['capture'] and event.type in {'LEFTMOUSE','RIGHTMOUSE'}:
        if event.value=='RELEASE':s['capture']=False
        return True
    if s['kind'] and not available(context,op,s['kind']):
        _clear(context,op)
    if previous(context,op,event,groom):
        if event.type=='LEFTMOUSE' and event.value=='PRESS' and s['kind']:
            _clear(context,op)
        return True
    if s['kind'] and event.type=='ESC' and event.value=='PRESS':
        _clear(context,op);return True
    if getattr(op,'_stroke_active',False) or (groom and getattr(groom,'_stroke',False)):
        return False
    if getattr(op,'_radius_adjust_active',False) or getattr(op,'_radius_adjust_pending_release',False):
        return False
    if HOST._uv_workspace._state(op).get('fullscreen'):
        return False
    if event.type not in {'LEFTMOUSE','RIGHTMOUSE'} or event.value not in {'PRESS','DOUBLE_CLICK'}:
        return False
    if event.ctrl or event.alt or event.shift:
        if s['kind']:
            s['capture']=True
            return True
        return False
    area,region=_canvas(context,op,event)
    if area is None:return False
    xy=Vector((event.mouse_x-region.x,event.mouse_y-region.y))
    scale=float(context.preferences.system.ui_scale)
    if event.type=='RIGHTMOUSE':
        kind=_pick(context,op,area,region,xy)
        if kind:
            s['right_pending']=dict(kind=kind,area=area,region=region,
                start=(event.mouse_x,event.mouse_y),radius=float(context.scene.nose_toon_normal_settings.normal_detail_brush_radius),
                scene=context.scene,window=context.window)
            return True
        return False
    # Locked by default: ordinary left-clicks always belong to the brush.
    if not s['kind']:return False
    if s['kind']:
        nearby=sorted(handles(context,op,area,region,s['kind']),key=lambda h:(h['screen']-xy).length)
        if nearby and (nearby[0]['screen']-xy).length<=11*scale:
            if nearby[0]['editable']:_begin(context,op,event,area,region,nearby[0])
            else:s['capture']=True
            return True
    kind=_pick(context,op,area,region,xy)
    if kind:
        s.update(kind=kind,capture=True,index=None)
        _status(context,s['kind']);_redraw(context);return True
    if s['kind']:
        _clear(context,op);s['capture']=True;return True
    return False


def _draw_visible_guides(context, op):
    """Keep editable guides legible at any object scale and viewport zoom."""
    global _GUIDE_LINE_SHADER
    from gpu_extras.batch import batch_for_shader
    if _GUIDE_LINE_SHADER is None:
        _GUIDE_LINE_SHADER = gpu.shader.from_builtin('POLYLINE_UNIFORM_COLOR')
    shader = _GUIDE_LINE_SHADER
    scale = float(context.preferences.system.ui_scale)
    blend = gpu.state.blend_get()
    gpu.state.blend_set('ALPHA')
    try:
        drag=state(op).get('drag')
        translating=bool(drag and drag.get('mode')=='TRANSLATE')
        if translating:
            if context.area!=drag['area'] or context.region!=drag['region']:return
            offset=Vector(_translate_preview_offset(context,op) or (0.,0.))
            entries=[]
            for line in drag.get('preview_lines',()):
                delta=drag['preview_mirror_matrix'] @ offset if line['mirrored'] else offset
                entries.append(([p+delta if p is not None else None for p in line['points']],line['color']))
        else:
            entries=[(_line(context,kind,context.area,context.region),color)
                for kind,color in (('REGION',(1.,.77,.13,1.)),('PROFILE',(.96,.25,.85,1.)))
                if available(context,op,kind)]
        for points,color in entries:
            segments = [(float(p.x), float(p.y), 0.) for a, b in zip(points, points[1:])
                        if a is not None and b is not None for p in (a, b)]
            if not segments:
                continue
            batch = batch_for_shader(shader, 'LINES', {'pos': segments})
            shader.bind()
            shader.uniform_float('viewportSize', (context.region.width, context.region.height))
            # A narrow dark outline makes both colors visible on either side
            # of the black/white shadow; no model geometry is changed.
            for width, rgba in ((4.5*scale, (.025, .025, .03, .85)), (2.5*scale, color)):
                shader.uniform_float('lineWidth', width)
                shader.uniform_float('color', rgba)
                batch.draw(shader)
    finally:
        gpu.state.blend_set(blend)


def draw():
    context=bpy.context
    op=HOST._active_normal_detail_paint_operator(context.window)
    if not op or not HOST._brush_shelf._visible(context,op,context.area,context.region):return
    s=state(op)
    if HOST._uv_workspace._state(op).get('fullscreen'):return
    _draw_visible_guides(context, op)
    if not s['kind']:
        if s['menu']:_draw_menu(context,op)
        return
    shelf=HOST._brush_shelf;scale=float(context.preferences.system.ui_scale)
    blend=gpu.state.blend_get();gpu.state.blend_set('ALPHA')
    try:
        color=(1.,.77,.13,1.) if s['kind']=='REGION' else (.96,.25,.85,1.)
        layout=shelf._layout(context,op,context.region)
        moving=bool(s['drag'] and s['drag'].get('mode')=='TRANSLATE')
        offset = Vector(_translate_preview_offset(context, op) or (0.,0.))
        shown_handles=(s['drag'].get('preview_handles',{}).get(s['kind'],()) if moving else
                       handles(context,op,context.area,context.region,s['kind']))
        for h in shown_handles:
            x,y=h['screen']+offset
            if shelf.hit_test(layout,x,y) is not None:continue
            radius=(7 if s['drag'] and s['index']==h['index'] else 5)*scale
            shelf._box((x-radius-2,y-radius-2,2*radius+4,2*radius+4),(.015,.018,.025,.95),radius+2)
            shelf._box((x-radius,y-radius,2*radius,2*radius),color if h['editable'] else (.45,.47,.52,1.),radius)
            if not h['editable']:shelf._box((x-2*scale,y-scale,4*scale,2*scale),(.1,.1,.12,1.),scale)
        moving=bool(s['drag'] and s['drag'].get('mode')=='TRANSLATE')
        text=('整体平移预览 · 确认后计算  |  左键确认 · Esc / 右键取消' if moving else
              ('区域边界 · 拖动黄点' if s['kind']=='REGION' else '脸颊凸面 · 上下拖动紫点 · 灰点固定')+'  |  Esc 返回画笔')
        shelf._text(text,max(24,context.region.width*.25),context.region.height-64*scale,12*scale,color)
    finally:gpu.state.blend_set(blend)
    if s['menu']:_draw_menu(context,op)


def install(host):
    global HOST
    HOST=host
    shelf=host._brush_shelf
    previous=shelf.intercept
    def safe_intercept(context,op,event,groom=None):
        try:
            return intercept(context,op,event,groom,previous)
        except Exception as exc:
            # Keep a recoverable paint session even if a curve solve fails.
            traceback.print_exc()
            try:refresh.cancel(context,op)
            except Exception:traceback.print_exc()
            _clear(context,op)
            op.report({'ERROR'},'曲线调整失败，已停止本次拖动：'+str(exc))
            return True
    shelf.intercept=safe_intercept
    old_draw=shelf.draw
    def combined_draw():
        old_draw()
        try:draw()
        except (ReferenceError,AttributeError):pass
    shelf.draw=combined_draw
    cls=host.NOSE_NORMAL_OT_detail_paint_session
    old_apply=cls._apply_stroke_event
    def apply(self,context,event,area):
        if state(self)['kind']:return False
        return old_apply(self,context,event,area)
    cls._apply_stroke_event=apply
    old_finish=cls._finish
    def finish(self,context):
        if state(self)['drag']:refresh.cancel(context,self)
        _clear(context,self)
        return old_finish(self,context)
    cls._finish=finish
