"""Bottom-center viewport brush shelf with modal-owned pointer capture."""
import math
import time
from pathlib import Path
from functools import lru_cache
import bpy
import blf
import gpu
from gpu_extras.batch import batch_for_shader
from . import nose_toon_normal_baker_icon_draw as icon_draw
from . import nose_toon_normal_baker_brush_icons as brush_icons
from . import nose_toon_normal_baker_brush_library as brush_library
from . import nose_toon_normal_baker_parameter_panel as parameter_panel
from . import nose_toon_normal_baker_parameter_input as parameter_input
from . import nose_toon_normal_baker_uv_workspace as uv_workspace
from . import nose_toon_normal_baker_dock_layout as dock_layout

HOST = None
_HANDLE = None
_SHADER = None
_BATCHES = {}
_TEXTURE_PREVIEWS = {}
_TEXTURE_SHADER = None
_TEXTURE_BATCHES = {}
_NATIVE_SIDEBARS = {}
PAGES = (('COMMON','常用','paint'),('SHAPE','塑形','shape'),('DIRECTION','方向','direction'),('TOON','明暗','toon'),('PROTECT','保护','protect'),('PRESETS','预设','preview'))
TEXTURE_PAGES = (('BASIC','基础'),('ERASE','擦除'),('PIXEL','像素'),('UTILITIES','工具'))
TIP_TOOLS = (('SOFT','软边'),('HARD','硬边'),('CIRCLE','圆'),('ELLIPSE','椭圆'),('SQUARE','方'),('DIAMOND','菱形'))
POINTER_EVENTS = {'LEFTMOUSE','RIGHTMOUSE','MIDDLEMOUSE','MOUSEMOVE','INBETWEEN_MOUSEMOVE','WHEELUPMOUSE','WHEELDOWNMOUSE'}


def tools_for(page, texture_category="BASIC"):
    if page == 'TEXTURE':
        return tuple((item['id'],item['label']) for item in HOST._texture_brushes.BRUSHES
                     if item['category']==texture_category)
    ui = HOST._tool_ui
    if page == 'SHADOW': return ui.SHADOW
    return {'COMMON':ui.COMMON,'SHAPE':ui.SHAPE+ui.EDGE,'DIRECTION':ui.DIRECTION+(('GROOM','方向梳理'),),'TOON':ui.TOON,'PROTECT':(('FREEZE_MASK','冻结蒙版'),('CLEAR_FREEZE','解除全部'),('SYMMETRY','对称绘制'),('RANGE_ALL','整个模型'),('RANGE_REGION','黄色区域'),('GUIDES','引导线'))}.get(page, ()) if page != 'PRESETS' else tuple((p['id'],p['label']) for p in presets().PRESETS)


def presets():
    from . import nose_toon_normal_baker_brush_presets
    return nose_toon_normal_baker_brush_presets


@lru_cache(maxsize=64)
def rack_layout(width,height,scale,page,tools,left=0.,collapsed=False,bottom_top=0.):
    """A compact left rack, restricted to one category at a time."""
    scale=min(2.5,max(.65,float(scale)))
    if width<180 or height<210:return None
    available=height-bottom_top-42*scale
    if available<165*scale:return None
    x=left+10*scale
    if collapsed:
        w=40*scale;h=112*scale;y=max(bottom_top+12*scale,(height-h)*.5)
        return dict(rect=(x,y,w,h),header=(x,y,w,h),tabs=[],buttons=[],scale=scale,
            collapsed=True,toggle=dict(kind='rack_toggle',id='FUNCTION_RACK',label='展开工具',rect=(x,y,w,h)))
    w=min(218*scale,width-20*scale);pad=10*scale;gap=5*scale
    title_h=28*scale;tab_h=29*scale;footer_h=18*scale
    pages = () if page == 'SHADOW' else PAGES
    tab_rows = math.ceil(len(pages)/2)
    columns=2;rows=max(1,math.ceil(len(tools)/columns))
    button_h=62*scale
    h=pad*2+title_h+tab_rows*tab_h+8*scale+rows*button_h+(rows-1)*gap+footer_h
    if h>available:
        if scale>.66:return rack_layout(width,height,max(.65,scale*.8),page,tools,left,collapsed,bottom_top)
        button_h=max(31*scale,(available-pad*2-title_h-tab_rows*tab_h-8*scale-(rows-1)*gap-footer_h)/rows)
        h=pad*2+title_h+tab_rows*tab_h+8*scale+rows*button_h+(rows-1)*gap+footer_h
        if h>available+.01:return rack_layout(width,height,scale,page,tools,left,True,bottom_top)
    y=max(bottom_top+12*scale,min((height-h)*.5,height-h-28*scale))
    header=(x+pad,y+h-pad-title_h,w-2*pad,title_h)
    toggle=dict(kind='rack_toggle',id='FUNCTION_RACK',label='收起工具',rect=(x+w-pad-26*scale,header[1],26*scale,title_h))
    tabs=[];inner=w-2*pad;tw=(inner-gap)/2;tabs_top=header[1]
    for i,(key,label,color) in enumerate(pages):
        row,col=divmod(i,2)
        tabs.append(dict(kind='page',id=key,label=label,color=color,rect=(x+pad+col*(tw+gap),tabs_top-(row+1)*tab_h,tw,tab_h-3*scale)))
    grid_top=tabs_top-tab_rows*tab_h-8*scale;buttons=[];bw=(inner-gap)/2
    for i,(key,label) in enumerate(tools):
        row,col=divmod(i,2)
        kind='preset' if page=='PRESETS' else 'action' if key=='CLEAR_FREEZE' else 'setting' if key in {'SYMMETRY','GUIDES','RANGE_ALL','RANGE_REGION'} else 'tool'
        buttons.append(dict(kind=kind,id=key,label=label,rect=(x+pad+col*(bw+gap),grid_top-(row+1)*button_h-row*gap,bw,button_h)))
    return dict(rect=(x,y,w,h),header=header,tabs=tabs,buttons=buttons,toggle=toggle,
                status=(x+pad,y+pad),scale=scale,collapsed=False)


def shelf_layout(width,height,scale,page,tools):
    """Compatibility entry point: the bottom now contains only brush controls."""
    return brush_library.bottom_layout(width,height,scale)


def layout_items(layout):
    if layout is None:return []
    items=[]
    for key in ('items','tabs','subtabs','tips','buttons'):
        items.extend(layout.get(key,()))
    if layout.get('toggle'):items.append(layout['toggle'])
    return items


def contains(rect,x,y):
    a,b,w,h=rect
    return a<=x<=a+w and b<=y<=b+h


def hit_test(layout,x,y):
    if layout is None:return None
    # The expanded library owns its surface, then the function rack and dock.
    surfaces=[layout.get('parameter_panel'),layout.get('library'),layout.get('left_rack'),layout]
    for surface in surfaces:
        if surface is None or not contains(surface.get('hit_rect',surface['rect']),x,y):continue
        for item in layout_items(surface):
            if contains(item['rect'],x,y):return item
        return {'kind':'panel','id':''}
    return None


def _state(op):
    state=getattr(op,'_brush_shelf_state',None)
    if state is None:state={'page':'COMMON','capture':None,'hover':None,'rack_collapsed':None,'library_open':False};op._brush_shelf_state=state
    return state


def _visible(context,op,area,region):
    return bool(op and getattr(op,'_workspace_ready',False) and context.workspace.name==getattr(op,'_workspace_name','') and area and area.type=='VIEW_3D' and region and region.type=='WINDOW' and any(a.as_pointer()==area.as_pointer() for a in op._paint_areas(context)))


def _set_native_sidebar(space,visible):
    # Paint modals own pointer/timer events. Skip the native region animation
    # for this local change so a pending fade cannot keep both panels visible.
    with bpy.context.temp_override(area=None,region=None):
        space.show_region_ui=visible


def _sync_parameter_sidebar(context,op):
    """Hide only this session's native N region; retain its prior local state."""
    if not getattr(op,'_workspace_ready',False) or getattr(op,'_finish_completed',False):return
    if context.workspace.name!=getattr(op,'_workspace_name',''):return
    try:
        for area in op._paint_areas(context):
            if area.type!='VIEW_3D':continue
            space=area.spaces.active;key=space.as_pointer()
            if key not in _NATIVE_SIDEBARS:_NATIVE_SIDEBARS[key]=(space,bool(space.show_region_ui))
            if space.show_region_ui:_set_native_sidebar(space,False);area.tag_redraw()
            if hasattr(space,'show_region_asset_shelf') and space.show_region_asset_shelf:
                with bpy.context.temp_override(area=None,region=None):
                    if not space.is_property_readonly('show_region_asset_shelf'):
                        space.show_region_asset_shelf=False
    except (ReferenceError,AttributeError):pass


def _restore_parameter_sidebars():
    # Do not dereference the SpaceView3D objects retained by the session here.
    # During addon reload/Blender shutdown their Python wrappers can outlive
    # the underlying area; assigning show_region_ui on one then reaches freed
    # Blender memory (the crash log points at this exact operation). Resolve
    # the saved pointer against currently live window areas first.
    saved={int(key):bool(value[1]) for key,value in _NATIVE_SIDEBARS.items()}
    if saved:
        try:
            for window in bpy.context.window_manager.windows:
                screen=getattr(window,'screen',None)
                if screen is None:continue
                for area in screen.areas:
                    for space in area.spaces:
                        try:pointer=int(space.as_pointer())
                        except (ReferenceError,AttributeError,RuntimeError):continue
                        if pointer not in saved:continue
                        try:_set_native_sidebar(space,saved[pointer])
                        except (ReferenceError,AttributeError,RuntimeError):pass
        except (ReferenceError,AttributeError,RuntimeError):
            pass
    _NATIVE_SIDEBARS.clear()


def _canvas_bounds(area,region):
    """Exclude overlapping sidebar/tool regions from the actual paint canvas."""
    left=0.;right=float(region.width)
    for overlay in area.regions:
        if overlay.type not in {'UI','TOOLS'} or overlay.width<=1:continue
        if overlay.type=='UI' and not area.spaces.active.show_region_ui:continue
        if overlay.type=='TOOLS' and not area.spaces.active.show_region_toolbar:continue
        start=max(0.,float(overlay.x-region.x));end=min(float(region.width),float(overlay.x+overlay.width-region.x))
        if end<=start:continue
        if overlay.type=='UI':right=min(right,start)
        else:left=max(left,end)
    return left,max(left,right)


def _canvas_top(area,region):
    """Keep floating controls below Blender's overlapping header regions."""
    top=float(region.height)
    space=area.spaces.active
    for overlay in area.regions:
        if overlay.type not in {'HEADER','TOOL_HEADER'} or overlay.height<=1:continue
        if overlay.type=='HEADER' and not space.show_region_header:continue
        if overlay.type=='TOOL_HEADER' and not space.show_region_tool_header:continue
        start=float(overlay.y-region.y);end=start+overlay.height
        if start>region.height*.5 and start<top and end>0:top=max(0.,start)
    return top


def _canvas_layout(width,height,scale,page,tools,left):
    # Retained for scripts that inspect the layout without a Blender context.
    return brush_library.bottom_layout(width,height,scale,left=left)


def _layout(context,op,region,area=None):
    scale=float(getattr(context.preferences.system,'ui_scale',1.))
    settings=context.scene.nose_toon_normal_settings;state=_state(op)
    page=getattr(settings,'tool_ui_brush_category','COMMON')
    if page not in dict((k,label) for k,label,_c in PAGES):page=state.get('page','COMMON')
    if page not in dict((k,label) for k,label,_c in PAGES):page='COMMON'
    if not context.scene.get('nose_normal_groom_active',False) and str(settings.normal_detail_brush_mode).startswith('SHADOW_'):page='SHADOW'
    state['page']=page
    left,right=_canvas_bounds(area or context.area,region);full_right=right;full_width=right-left
    params_collapsed=state.get('parameters_collapsed')
    if params_collapsed is None:params_collapsed=full_width<850*scale
    # Leave dedicated room for the panel when possible. Very small canvases
    # use an overlay above the bottom dock, with a persistent close control.
    panel_width=parameter_panel.preferred_width(full_width,scale)
    parameter_top=_canvas_top(area or context.area,region)
    reserve_params=panel_width+24*scale if not params_collapsed and full_width-panel_width-24*scale>=230*scale else 0.
    right-=reserve_params;width=right-left
    collapsed=state.get('rack_collapsed')
    if collapsed is None:collapsed=width<700*scale
    # On large canvases, center the dock on the unobstructed model area.
    reserve=238*scale if width>=1000*scale and not collapsed else 0.
    result=brush_library.bottom_layout(width-reserve,parameter_top,scale,left=left+reserve,collapsed=state.get('bottom_collapsed',False))
    if result is None:return None
    result=dict(result);result['canvas_bounds']=(left,right);result['full_canvas_bounds']=(left,full_right)
    disabled=bool(context.scene.get('nose_normal_groom_active',False)) or settings.normal_detail_brush_mode=='FILL'
    for group in ('buttons','tips'):
        result[group]=[dict(item) for item in result.get(group,())]
        for item in result[group]:
            if disabled and item['kind'] in {'profile','tip'}:item['disabled']=True
    # Position each card independently; the shared helper includes edge handles
    # in its bounds, so resize/clamping cannot strand a reopen button offscreen.
    default_bottom_top=result['rect'][1]+result['rect'][3]
    dock_bounds=(left+4*scale,4*scale,right-4*scale,parameter_top-(48 if params_collapsed else 8)*scale)
    result=dock_layout.decorate(result,'bottom',state,dock_bounds)
    bottom_top=result['rect'][1]+result['rect'][3]
    rack=rack_layout(width,parameter_top,scale,page,tools_for(page),left,collapsed,default_bottom_top)
    if rack is not None:
        rack=dict(rack);rack['buttons']=[dict(item) for item in rack['buttons']]
        for item in rack['buttons']:
            key=item['id'];grooming=bool(context.scene.get('nose_normal_groom_active',False))
            if grooming and key in {'CLEAR_FREEZE','SYMMETRY','RANGE_ALL','RANGE_REGION'}:
                item['disabled']=True;item['disabled_reason']='此设置仅作用于法线笔刷；点击任一法线工具后使用。'
            elif key=='RANGE_REGION' and not _region_available(settings):
                item['disabled']=True;item['disabled_reason']='黄色区域未建立：先创建封闭区域，或选择整个模型。'
    rack=dock_layout.decorate(rack,'left',state,dock_bounds)
    result['left_rack']=rack;result['library']=None
    if state.get('library_open'):
        library=brush_library.library_layout(width,parameter_top,scale,left=left,bottom=result,
                      category=getattr(settings,'tool_ui_texture_category','BASIC'))
        if library is not None:
            library=dict(library);library['buttons']=[dict(item) for item in library['buttons']]
            if disabled:
                for item in library['buttons']:
                    if item['kind']=='texture_brush' and item['id'] in HOST._texture_brushes.ASSET_PROFILES:
                        item['disabled']=True
                        item['disabled_reason']='请先选择左侧普通法线功能，再搭配笔刷形态。'
        result['library']=library
        # A popup has temporary priority; avoid two competing panels on a
        # narrow canvas and let dismissing it reveal the rack in place.
        if library is not None and rack is not None:
            a,b,aw,ah=library['rect'];c,d,cw,ch=rack['rect']
            if a<c+cw and a+aw>c and b<d+ch and b+ah>d:result['left_rack']=None
    if params_collapsed:
        pw=88*scale;ph=32*scale;rect=(full_right-pw-12*scale,parameter_top-ph-12*scale,pw,ph)
        toggle=dict(kind='parameter_toggle',id='PARAMETERS',label='绘制参数',rect=rect)
        result['parameter_panel']=dict(rect=rect,items=[toggle],scale=scale,collapsed=True)
    else:
        panel=parameter_panel.build_layout(full_width,parameter_top,scale,settings,context.scene,
             scroll=state.get('parameter_scroll',0.),left=left,bottom=0. if reserve_params else bottom_top+8*scale)
        state['parameter_scroll']=panel['scroll']
        px,py,pw,ph=panel['rect']
        panel['items'].insert(0,dict(kind='parameter_toggle',id='PARAMETERS',label='收起参数',
            rect=(px+pw-30*scale,py+ph-33*scale,22*scale,22*scale)))
        panel['collapsed']=False;result['parameter_panel']=panel
        if not reserve_params:result['left_rack']=None;result['library']=None
    return result


def context_layout(context):
    op=HOST._active_normal_detail_paint_operator(context.window)
    return _layout(context,op,context.region) if _visible(context,op,context.area,context.region) else None


def _event_hit(context,op,event):
    for area in op._paint_areas(context):
        for region in area.regions:
            if not _visible(context,op,area,region):continue
            if region.x<=event.mouse_x<=region.x+region.width and region.y<=event.mouse_y<=region.y+region.height:
                item=hit_test(_layout(context,op,region,area),event.mouse_x-region.x,event.mouse_y-region.y)
                if item is not None:return item,area,region
    return None,None,None


def _break_segment(paint,groom):
    for attr in ('_stroke_previous_uv','_stroke_previous_mirrored_uv','_stroke_previous_screen_position'):
        setattr(paint,attr,None)
    if groom is not None:groom._previous=None


def _region_available(settings):
    return HOST._tool_ui._region_available(settings)


def _dispatch(context,item,area,region,state):
    settings=context.scene.nose_toon_normal_settings
    if item.get('disabled'):return
    if item['kind']=='parameter_toggle':
        current=state.get('parameters_collapsed')
        if current is None:
            a,b=_canvas_bounds(area,region)
            current=b-a<850*float(getattr(context.preferences.system,'ui_scale',1.))
        state['parameters_collapsed']=not current
    elif item['kind']=='dock_toggle':
        if item['dock']=='bottom':
            state['bottom_collapsed']=not item['collapsed']
            if state['bottom_collapsed']:state['library_open']=False
        else:state['rack_collapsed']=not item['collapsed']
    elif item['kind']=='rack_toggle':
        current=state.get('rack_collapsed')
        if current is None:
            op=HOST._active_normal_detail_paint_operator(context.window)
            layout=_layout(context,op,region,area) if op else None
            rack=layout.get('left_rack') if layout else None
            current=bool(rack and rack.get('collapsed'))
        state['rack_collapsed']=not current
    elif item['kind']=='library_toggle':state['library_open']=not state.get('library_open',False)
    elif item['kind']=='profile':
        with context.temp_override(area=area,region=region):bpy.ops.nose_normal.select_brush_profile('EXEC_DEFAULT',profile_id=item['id'])
    elif item['kind']=='page':
        settings.tool_ui_brush_category=item['id'];state['page']=item['id']
    elif item['kind']=='texture_page':settings.tool_ui_texture_category=item['id']
    elif item['kind']=='texture_brush':
        with context.temp_override(area=area,region=region):bpy.ops.nose_normal.select_texture_brush('EXEC_DEFAULT',brush_id=item['id'])
        state['library_open']=False
    elif item['kind']=='tip':
        if not context.scene.get('nose_normal_groom_active',False):
            with context.temp_override(area=area,region=region):bpy.ops.nose_normal.set_brush_tip('EXEC_DEFAULT',tip=item['id'])
    elif item['kind'] in {'tool','preset'}:
        with context.temp_override(area=area,region=region):
            if item['kind']=='preset':
                bpy.ops.nose_normal.select_brush_preset('EXEC_DEFAULT',preset_id=item['id']);settings.tool_ui_brush_category='PRESETS'
            else:bpy.ops.nose_normal.select_detail_tool('EXEC_DEFAULT',mode=item['id'])
    elif item['kind']=='action' and item['id']=='CLEAR_FREEZE':
        with context.temp_override(area=area,region=region):bpy.ops.nose_normal.clear_detail_freeze('EXEC_DEFAULT')
    elif item['kind']=='setting':
        if item['id']=='SYMMETRY':settings.normal_detail_paint_symmetry='ASYMMETRIC' if settings.normal_detail_paint_symmetry=='SYMMETRIC' else 'SYMMETRIC'
        elif item['id']=='GUIDES':settings.groom_guides_visible=not settings.groom_guides_visible
        elif item['id']=='RANGE_ALL':settings.normal_detail_mask_mode='WHOLE_HEAD'
        elif item['id']=='RANGE_REGION' and _region_available(settings):settings.normal_detail_mask_mode='YELLOW_REGION'
    HOST.tag_normal_detail_workspace_redraw(context.window)


def intercept(context,paint,event,groom=None):
    """Capture toolbar gestures before either painting or groom modal sees them."""
    state=_state(paint)
    if event.type=='WINDOW_DEACTIVATE':
        parameter_input.release_transient(state)
        HOST.tag_normal_detail_workspace_redraw(context.window)
        return False
    if event.type=='LEFTMOUSE' and event.value in {'PRESS','DOUBLE_CLICK'}:
        # A fresh press may follow a release consumed outside the window.
        # Finish only UI captures; the stroke owner retains its transaction.
        if state.get('capture')=='LEFTMOUSE':state['capture']=None
        if state.get('dock_drag'):state['dock_drag']=None
    # Route Ctrl+Z before UV/docks/parameter hit tests. Moving the pointer onto
    # a panel or changing tools must never select Blender's separate history.
    if HOST._undo.handle_shortcut(context,paint,event):return True
    # Sidebar synchronization walks every visible area and may trigger layout
    # work.  Pointer move events arrive at the same rate as the brush stream;
    # keep a short watchdog for external UI changes while leaving the hot path
    # free for the paint modal.  Button/keyboard events still synchronize
    # immediately so controls remain responsive.
    now=time.monotonic()
    last=float(state.get('sidebar_sync_time',0.0))
    moving=event.type in {'MOUSEMOVE','INBETWEEN_MOUSEMOVE'}
    if (not moving) or now-last>=0.25:
        _sync_parameter_sidebar(context,paint)
        state['sidebar_sync_time']=now
    if getattr(paint,'_preview_resolution_blocked','') and event.type=='LEFTMOUSE':
        # This runs before UV painting and is shared by the groom modal too.
        # Keep controls and navigation usable so the artist can retry a size.
        item,_,_=_event_hit(context,paint,event)
        over_canvas=any(region.type=='WINDOW'
            and region.x<=event.mouse_x<=region.x+region.width
            and region.y<=event.mouse_y<=region.y+region.height
            for area in paint._paint_areas(context) for region in area.regions)
        if item is None and over_canvas:
            if event.value=='PRESS':
                paint.report({'WARNING'},'GPU 预览恢复失败，绘制数据已保留；请重新选择阴影分辨率重试')
            return True
    if dock_layout.drag_event(state,event):
        HOST.tag_normal_detail_workspace_redraw(context.window)
        return True
    if not (state.get('capture') or state.get('parameter_drag') or (state.get('library_open') and event.type=='ESC')):
        if uv_workspace.intercept(context,paint,event,groom):return True
    # UV airbrush timers are serviced above. Shelf controls have no timed
    # gestures; let the paint owner update its GPU preview without rebuilding
    # the complete floating parameter layout just to hit-test a stationary
    # pointer on every timer tick. Parameter drags also intentionally pass
    # TIMER through to the preview service.
    if event.type=='TIMER':return False
    item,area,region=_event_hit(context,paint,event)
    if parameter_input.intercept(context,paint,event,item,area,region,groom):
        state['hover']=item.get('id') if item else None
        return True
    if event.type=='N' and event.value=='PRESS' and not getattr(paint,'_stroke_active',False) and not (groom and getattr(groom,'_stroke',False)):
        if area is None:
            area=next(iter(paint._paint_areas(context)),None)
            region=next((r for r in area.regions if r.type=='WINDOW'),None) if area else None
        if area is not None and region is not None:
            _dispatch(context,{'kind':'parameter_toggle','id':'PARAMETERS'},area,region,state)
            return True
    if state.get('library_open') and event.type=='ESC' and event.value=='PRESS':
        state['library_open']=False;HOST.tag_normal_detail_workspace_redraw(context.window);return True
    if event.type not in POINTER_EVENTS:return False
    # Capture belongs to the paint session so it survives switching into/out of
    # the independent grooming modal between mouse press and release.
    if state['capture']:
        if event.type==state['capture'] and event.value=='RELEASE':state['capture']=None
        return True
    # The same event was hit-tested before parameter input. No dispatch has
    # occurred on this path, so those coordinates and layout are still valid.
    state['hover']=item.get('id') if item else None
    if item is None:
        if state.get('library_open') and event.type=='LEFTMOUSE' and event.value=='PRESS':
            state['library_open']=False;state['capture']='LEFTMOUSE'
            HOST.tag_normal_detail_workspace_redraw(context.window);return True
        return False
    HOST.tag_normal_detail_workspace_redraw(context.window)
    drawing=bool(getattr(paint,'_stroke_active',False) or (groom and getattr(groom,'_stroke',False)))
    if drawing:
        _break_segment(paint,groom)
        # Let the owner close/commit a real brush stroke on release; its final
        # sample is blocked separately, so the shelf never paints underneath.
        return not(event.type=='LEFTMOUSE' and event.value=='RELEASE')
    if item['kind']=='dock_drag_start' and event.type=='LEFTMOUSE' and event.value in {'PRESS','DOUBLE_CLICK'}:
        layout=_layout(context,paint,region,area)
        surface=layout.get('left_rack') if item['dock']=='left' else layout
        dock_layout.start_drag(state,item,surface,event)
        state['library_open']=False
        return True
    if event.type in {'LEFTMOUSE','RIGHTMOUSE','MIDDLEMOUSE'} and event.value=='PRESS':
        state['capture']=event.type
        if event.type=='LEFTMOUSE':_dispatch(context,item,area,region,state)
    return True


def _box(rect,color,radius=0.):
    global _SHADER
    if _SHADER is None:_SHADER=gpu.shader.from_builtin('UNIFORM_COLOR')
    x,y,w,h=rect;radius=min(float(radius),w*.5,h*.5)
    key=(*tuple(rect),radius)
    batch=_BATCHES.get(key)
    if batch is None:
        if len(_BATCHES)>=384:_BATCHES.clear()
        if radius>0.:
            border=[]
            for cx,cy,start in ((x+w-radius,y+radius,-math.pi/2),(x+w-radius,y+h-radius,0.),(x+radius,y+h-radius,math.pi/2),(x+radius,y+radius,math.pi)):
                border.extend((cx+radius*math.cos(start+i*math.pi/12),cy+radius*math.sin(start+i*math.pi/12)) for i in range(7))
            points=((x+w*.5,y+h*.5),*border,border[0])
        else:points=((x,y),(x+w,y),(x+w,y+h),(x,y+h))
        batch=batch_for_shader(_SHADER,'TRI_FAN',{'pos':points});_BATCHES[key]=batch
    _SHADER.bind();_SHADER.uniform_float('color',color);batch.draw(_SHADER)


def _text(label,x,y,size,color,width=None):
    blf.size(0,size)
    if width is not None:
        while len(label)>1 and blf.dimensions(0,label)[0]>width:label=label[:-2]+'…'
    blf.color(0,*color);blf.position(0,x,y,0);blf.draw(0,label)


def _texture_preview(key, rect, alpha=1.):
    """Load each bundled CC0 thumbnail once; cache GPU textures and quads."""
    global _TEXTURE_SHADER
    if key not in _TEXTURE_PREVIEWS:
        path=Path(__file__).parent/'assets'/'texture_brushes'/(key+'.png')
        img=None
        try:
            img=bpy.data.images.load(str(path),check_existing=False)
            img.name='NoseNormal_BrushPreview_'+key;img.use_fake_user=False
            texture=gpu.texture.from_image(img)
            _TEXTURE_PREVIEWS[key]=(img,texture)
        except (RuntimeError,ValueError,OSError):
            if img is not None and img.users==0:bpy.data.images.remove(img)
            _TEXTURE_PREVIEWS[key]=None
    asset=_TEXTURE_PREVIEWS[key]
    if asset is None:return False
    if _TEXTURE_SHADER is None:_TEXTURE_SHADER=gpu.shader.from_builtin('IMAGE_COLOR')
    batch=_TEXTURE_BATCHES.get(tuple(rect))
    if batch is None:
        x,y,w,h=rect
        batch=batch_for_shader(_TEXTURE_SHADER,'TRI_FAN',{'pos':((x,y),(x+w,y),(x+w,y+h),(x,y+h)),'texCoord':((0,0),(1,0),(1,1),(0,1))})
        if len(_TEXTURE_BATCHES)>64:_TEXTURE_BATCHES.clear()
        _TEXTURE_BATCHES[tuple(rect)]=batch
    _TEXTURE_SHADER.bind();_TEXTURE_SHADER.uniform_sampler('image',asset[1]);_TEXTURE_SHADER.uniform_float('color',(1.,1.,1.,float(alpha)));batch.draw(_TEXTURE_SHADER)
    return True


def _panel(rect,scale):
    x,y,w,h=rect
    _box((x-scale,y-2*scale,w+2*scale,h+3*scale),(.006,.009,.016,.42),10*scale)
    _box(rect,(.12,.15,.19,.97),9*scale)
    _box((x+scale,y+scale,w-2*scale,h-2*scale),(.032,.041,.056,.97),8*scale)


def _draw_rack(layout,settings,state,grooming):
    if layout is None:return
    scale=layout['scale'];white=(.91,.94,.98,1.);muted=(.55,.62,.71,1.)
    colors=HOST._tool_ui.COLORS;active='GROOM' if grooming else settings.normal_detail_brush_mode
    shadow=not grooming and str(active).startswith('SHADOW_')
    accent=colors['shadow' if shadow else 'paint']
    _panel(layout['rect'],scale)
    toggle=layout['toggle'];tx,ty,tw,th=toggle['rect']
    if state.get('hover')=='FUNCTION_RACK':_box(toggle['rect'],(.09,.13,.17,1.),6*scale)
    if layout['collapsed']:
        icon_draw.draw('SHADOW_DRAG' if shadow else 'PAGE_COMMON',(tx+9*scale,ty+th-33*scale,22*scale,22*scale),(*accent,1.))
        _text('工',tx+13*scale,ty+th-52*scale,12*scale,white)
        _text('具',tx+13*scale,ty+th-70*scale,12*scale,white)
        _text('›',tx+16*scale,ty+12*scale,17*scale,muted)
        return
    hx,hy,hw,hh=layout['header']
    _box((hx,hy+9*scale,3*scale,11*scale),(*accent,1.),1.5*scale)
    _text('阴影塑形' if shadow else '法线功能',hx+10*scale,hy+8*scale,12*scale,white,hw-36*scale)
    _text('‹',tx+9*scale,ty+6*scale,18*scale,muted)
    for item in layout['tabs']:
        x,y,w,h=item['rect'];selected=state['page']==item['id'];color=colors[item['color']]
        if selected:_box(item['rect'],(.095,.13,.17,1.),4*scale)
        elif state.get('hover')==item['id']:_box(item['rect'],(.067,.085,.112,1.),4*scale)
        if selected:_box((x,y+4*scale,2*scale,h-8*scale),(*color,1.),scale)
        icon_draw.draw('PAGE_'+item['id'],(x+6*scale,y+6*scale,15*scale,15*scale),(*color,1.) if selected else muted)
        _text(item['label'],x+27*scale,y+7*scale,11*scale,white if selected else muted,w-30*scale)
    selected_preset=presets().active_preset(settings) if state['page']=='PRESETS' and not grooming else ''
    category='shadow' if shadow else dict((k,c)for k,_n,c in PAGES).get(state['page'],'paint')
    for item in layout['buttons']:
        key=item['id'];bx,by,bw,bh=item['rect'];disabled=bool(item.get('disabled'))
        setting_on=(key=='SYMMETRY' and settings.normal_detail_paint_symmetry=='SYMMETRIC') or (key=='GUIDES' and settings.groom_guides_visible) or (key=='RANGE_ALL' and settings.normal_detail_mask_mode=='WHOLE_HEAD') or (key=='RANGE_REGION' and settings.normal_detail_mask_mode=='YELLOW_REGION')
        selected=bool(setting_on if item['kind']=='setting' else key==(selected_preset if item['kind']=='preset' else active)) and not disabled
        color=colors['groom' if key=='GROOM' else 'protect' if item['kind'] in {'setting','action'} or key=='FREEZE_MASK' else category]
        hover=state.get('hover')==key and not disabled
        if disabled:color=(.28,.32,.38)
        _box(item['rect'],(*tuple(c*.58 for c in color),1.) if selected else (.14,.18,.23,1.) if hover else (.075,.095,.12,1.),6*scale)
        _box((bx+scale,by+scale,bw-2*scale,bh-2*scale),(*tuple(.045+c*.09 for c in color),1.) if selected else (.052,.071,.098,1.) if hover else (.04,.054,.075,1.),5*scale)
        icon_size=min(29*scale,bh-26*scale)
        if icon_size>=12*scale:
            icon_draw.draw(key,(bx+(bw-icon_size)*.5,by+bh-icon_size-6*scale,icon_size,icon_size),(*color,1.) if selected else (.30,.35,.42,1.) if disabled else (.72,.79,.88,1.))
        if selected:_box((bx+bw-8*scale,by+bh-8*scale,3*scale,3*scale),(*color,1.),1.5*scale)
        label=item['label']
        if key in {'SYMMETRY','GUIDES'}:label+=' · 开' if setting_on else ' · 关'
        blf.size(0,11*scale);lw=blf.dimensions(0,label)[0]
        _text(label,bx+max(4*scale,(bw-lw)*.5),by+7*scale,11*scale,white if selected or hover else (.32,.37,.44,1.) if disabled else (.70,.77,.86,1.),bw-8*scale)
    sx,sy=layout['status']
    _text('直接推阴影 · 实时调整法线' if shadow else '选择功能 · 下方搭配笔刷',sx,sy,9*scale,muted,layout['rect'][2]-20*scale)


def draw():
    context=bpy.context;blend=None
    try:
        op=HOST._active_normal_detail_paint_operator(context.window)
        if not _visible(context,op,context.area,context.region):return
        layout=_layout(context,op,context.region)
        if layout is None:return
        state=_state(op);settings=context.scene.nose_toon_normal_settings
        state['hover_description']=''
        for surface in (layout.get('library'),layout.get('left_rack'),layout):
            hovered=next((item for item in layout_items(surface) if item['id']==state.get('hover')),None)
            if hovered is not None:
                state['hover_description']=hovered.get('disabled_reason') or brush_icons.DESCRIPTIONS.get(hovered['id'],'')
                break
        grooming=bool(context.scene.get('nose_normal_groom_active',False))
        blend=gpu.state.blend_get();gpu.state.blend_set('ALPHA')
        uv_workspace.draw_viewport(context,op)
        import sys
        shelf=sys.modules[__name__]
        brush_library.draw_bottom(shelf,layout,settings,state,grooming=grooming)
        dock_layout.draw_handles(shelf,layout,state)
        _draw_rack(layout.get('left_rack'),settings,state,grooming)
        dock_layout.draw_handles(shelf,layout.get('left_rack'),state)
        if layout.get('library') is not None:
            brush_library.draw_library(shelf,layout['library'],settings,state,grooming=grooming)
        panel=layout.get('parameter_panel')
        if panel:
            if panel['collapsed']:
                _panel(panel['rect'],panel['scale'])
                px,py,pw,ph=panel['rect']
                _text('参数  ‹',px+13*panel['scale'],py+11*panel['scale'],11*panel['scale'],(.73,.84,.88,1.))
            else:parameter_panel.draw(shelf,panel,settings,context.scene,state)
    except (ReferenceError,AttributeError):return
    finally:
        if blend is not None:gpu.state.blend_set(blend)


def start():
    global _HANDLE
    if _HANDLE is None:_HANDLE=bpy.types.SpaceView3D.draw_handler_add(draw,(),'WINDOW','POST_PIXEL')


def shutdown():
    global _HANDLE,_SHADER,_TEXTURE_SHADER
    _restore_parameter_sidebars()
    uv_workspace.shutdown()
    if _HANDLE is not None:
        try:bpy.types.SpaceView3D.draw_handler_remove(_HANDLE,'WINDOW')
        except (ReferenceError,ValueError):pass
    for asset in tuple(_TEXTURE_PREVIEWS.values()):
        if asset is not None:
            img=asset[0]
            try:
                if bpy.data.images.get(img.name) is img and img.users==0:bpy.data.images.remove(img)
            except ReferenceError:pass
    _TEXTURE_PREVIEWS.clear();_TEXTURE_BATCHES.clear();_TEXTURE_SHADER=None
    _HANDLE=None;_SHADER=None;_BATCHES.clear();rack_layout.cache_clear();brush_library.shutdown();icon_draw.shutdown()


def install(host):
    global HOST
    HOST=host;cls=host.NOSE_NORMAL_OT_detail_paint_session
    old_invoke=cls.invoke
    def invoke(self,context,event):
        result=old_invoke(self,context,event)
        if 'RUNNING_MODAL' in result:
            _sync_parameter_sidebar(context,self)
            start()
            uv_workspace.sync(context,self)
        return result
    cls.invoke=invoke
    old_modal=cls.modal
    def modal(self,context,event):
        if intercept(context,self,event,HOST._groom._ACTIVE):return {'RUNNING_MODAL'}
        result=old_modal(self,context,event)
        if not ({'FINISHED','CANCELLED'} & result):
            # These synchronizers inspect all screen areas and can trigger
            # region changes.  Running them for every high-frequency
            # MOUSEMOVE adds avoidable UI work on top of the GPU stroke.
            # Keep a short watchdog for external sidebar changes while
            # letting pointer events stay on the paint path.
            now=time.monotonic()
            last=float(getattr(self,'_shelf_sync_time',0.0))
            if (event.type not in {'MOUSEMOVE','INBETWEEN_MOUSEMOVE'}
                    or now-last>=0.25):
                _sync_parameter_sidebar(context,self)
                uv_workspace.sync(context,self)
                self._shelf_sync_time=now
        return result
    cls.modal=modal
    old_apply=cls._apply_stroke_event
    def apply(self,context,event,area):
        if uv_workspace._state(self).get('fullscreen'):return False
        item,_area,_region=_event_hit(context,self,event)
        if item is not None:_break_segment(self,HOST._groom._ACTIVE);return False
        return old_apply(self,context,event,area)
    cls._apply_stroke_event=apply
    old_finish=cls._finish
    def finish(self,context):
        try:
            _restore_parameter_sidebars()
            return old_finish(self,context)
        finally:self._brush_shelf_state=None;shutdown()
    cls._finish=finish
    groom_cls=host._groom.NOSE_NORMAL_OT_groom_session
    old_groom=groom_cls._modal
    def groom_modal(self,context,event):
        if getattr(self,'_radius_adjust_active',False) or getattr(self,'_radius_adjust_pending_release',False):
            return old_groom(self,context,event)
        paint=HOST._active_normal_detail_paint_operator(context.window)
        if paint is not None and intercept(context,paint,event,self):
            return {'RUNNING_MODAL'} if HOST._groom._ACTIVE is self else {'FINISHED'}
        return old_groom(self,context,event)
    groom_cls._modal=groom_modal
