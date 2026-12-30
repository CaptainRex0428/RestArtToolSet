"""Texture Paint Essentials adapted to the editable normal-height layer."""
import math
import time
from types import SimpleNamespace
import bpy
from bpy.props import StringProperty, BoolProperty, FloatProperty
HOST=None


def _brush(key,label,category,mode,hardness=0.,size_pressure=False,strength_pressure=False,description="",strength=1.):
    return dict(id="TEX_"+key,label=label,category=category,description=description,
        values=dict(normal_detail_brush_mode=mode,normal_detail_brush_hardness=hardness,
            normal_detail_brush_shape="CIRCLE",normal_detail_brush_falloff=1.,
            normal_detail_brush_strength=strength,normal_detail_use_pressure=strength_pressure,
            normal_detail_use_pressure_size=size_pressure,normal_detail_pixel_snap="PIXEL" in key))


BRUSHES=(
 _brush("PAINT_SOFT","柔边绘制","BASIC","PAINT_HEIGHT",strength_pressure=True,description="柔边混合到目标高度，压感控制强度"),
 _brush("PAINT_SOFT_PRESSURE","柔边压感","BASIC","PAINT_HEIGHT",size_pressure=True,strength_pressure=True,description="压感同时控制笔头大小和强度"),
 _brush("PAINT_HARD","硬边绘制","BASIC","PAINT_HEIGHT",1.,description="均匀硬边混合到目标高度，不使用压感"),
 _brush("PAINT_HARD_PRESSURE","硬边压感","BASIC","PAINT_HEIGHT",1.,True,description="硬边笔头，压感控制半径"),
 _brush("AIRBRUSH","喷枪","BASIC","PAINT_HEIGHT",strength_pressure=True,strength=.25,description="按住不移动也按时间累积；松手停止，整笔可撤销"),
 _brush("BLUR","模糊","BASIC","SMOOTH",strength_pressure=True,description="柔化已有法线高度细节"),
 _brush("SMEAR","涂抹","BASIC","SMEAR",strength_pressure=True,strength=.6,description="沿拖动方向搬移已有高度细节"),
 _brush("ERASE_HARD","硬边擦除","ERASE","RESTORE",1.,description="硬边擦除细修高度，恢复模型基础法线；不删除梳理"),
 _brush("ERASE_HARD_PRESSURE","压感擦除","ERASE","RESTORE",1.,True,description="按压感改变擦除半径，恢复细修层"),
 _brush("ERASE_SOFT","柔边擦除","ERASE","RESTORE",description="渐进擦除细修高度，不把法线颜色擦成透明"),
 _brush("PAINT_PIXEL","像素绘制","PIXEL","PAINT_HEIGHT",1.,description="吸附贴图纹素中心、硬边写入；大小以纹素计"),
 _brush("ERASE_PIXEL","像素擦除","PIXEL","RESTORE",1.,description="吸附贴图纹素中心、逐纹素硬边恢复细修层"),
 _brush("CLONE","克隆","UTILITIES","CLONE",strength_pressure=True,description="Ctrl + 左键采样，在目标位置复制细修高度"),
 _brush("FILL","区域填充","UTILITIES","FILL",description="单击填充整个有效绘制范围到目标高度，尊重冻结保护；不是按颜色连通的油漆桶"),
 _brush("MASK","保护蒙版","UTILITIES","FREEZE_MASK",strength_pressure=True,strength=.5,description="绘制冻结保护，Ctrl 擦除保护；不修改法线或梳理"),
)
BY_ID={brush['id']:brush for brush in BRUSHES}

# A profile describes how a stroke is applied, never the normal operation.
_PROFILE_ASSETS = (
    ('SOFT','柔边','TEX_PAINT_SOFT'), ('HARD','硬边','TEX_PAINT_HARD'),
    ('SOFT_PRESSURE','柔边压感','TEX_PAINT_SOFT_PRESSURE'),
    ('HARD_PRESSURE','硬边压感','TEX_PAINT_HARD_PRESSURE'),
    ('AIRBRUSH','喷枪','TEX_AIRBRUSH'), ('PIXEL','像素','TEX_PAINT_PIXEL'),
)
PROFILES=tuple(dict(id=key,label=label,icon=asset,
    description={'SOFT':'柔边衰减，笔压控制强度；保留当前法线功能。',
        'HARD':'硬边覆盖，不启用压感；保留当前法线功能。',
        'SOFT_PRESSURE':'柔边衰减，笔压同时控制半径和强度。',
        'HARD_PRESSURE':'硬边覆盖，笔压控制半径。',
        'AIRBRUSH':'按住累积当前功能；方向和搬移工具仍需拖动。',
        'PIXEL':'按贴图纹素定位当前功能，半径以纹素计。'}[key],
    values={k:v for k,v in BY_ID[asset]['values'].items()
            if k not in {'normal_detail_brush_mode','normal_detail_brush_strength','normal_detail_brush_shape'}})
    for key,label,asset in _PROFILE_ASSETS)
PROFILE_BY_ID={p['id']:p for p in PROFILES}
ASSET_PROFILES={asset:key for key,_label,asset in _PROFILE_ASSETS}
ERASE_PROFILES={'TEX_ERASE_SOFT':'SOFT','TEX_ERASE_HARD':'HARD',
    'TEX_ERASE_HARD_PRESSURE':'HARD_PRESSURE','TEX_ERASE_PIXEL':'PIXEL'}
for _asset,_profile in ASSET_PROFILES.items():
    BY_ID[_asset]['description']=PROFILE_BY_ID[_profile]['description']+' 保留当前功能、半径、强度和笔头。'
# Motion operations retain their drag events; a stationary pointer cannot
# provide a direction, clone displacement or anchored twist movement.
MOTION_MODES={'DRAG','SMEAR','TILT','TWIST','PLANE','TOON_PUSH','CLONE','RIDGE','GROOVE'}


def active_profile(settings):
    saved=getattr(settings,'normal_detail_brush_profile','')
    if saved in PROFILE_BY_ID:return saved
    legacy=getattr(settings,'normal_detail_texture_brush','')
    if legacy in ASSET_PROFILES:return ASSET_PROFILES[legacy]
    if legacy in ERASE_PROFILES:return ERASE_PROFILES[legacy]
    if settings.normal_detail_pixel_snap:return 'PIXEL'
    hard=settings.normal_detail_brush_hardness>=.999
    if settings.normal_detail_use_pressure_size:return 'HARD_PRESSURE' if hard else 'SOFT_PRESSURE'
    return 'HARD' if hard else 'SOFT'


def select_profile(settings,key):
    profile=PROFILE_BY_ID[key]
    for prop,value in profile['values'].items():setattr(settings,prop,value)
    settings.normal_detail_brush_profile=key
    settings.normal_detail_texture_brush=''


def function_caption(settings):
    mode=settings.normal_detail_brush_mode
    return {'PAINT_HEIGHT':'定高绘制','FILL':'区域填充'}.get(mode,HOST._tool_ui.brush_icons.CAPTIONS.get(mode,mode))


def profile_caption(settings):
    if settings.normal_detail_brush_mode=='FILL':return '整区填充'
    key=active_profile(settings)
    caption=PROFILE_BY_ID[key]['label']
    if key=='AIRBRUSH' and settings.normal_detail_brush_mode in MOTION_MODES:caption+=' · 拖动'
    return caption


def timed_airbrush(settings):
    return active_profile(settings)=='AIRBRUSH' and settings.normal_detail_brush_mode not in MOTION_MODES | {'FILL'}


def active_brush(settings):
    key=getattr(settings,'normal_detail_texture_brush','')
    brush=BY_ID.get(key)
    return key if brush and (key in ASSET_PROFILES or settings.normal_detail_brush_mode==brush['values']['normal_detail_brush_mode']) else ''


def leave(settings):
    """Explicit full preset replacement; ordinary function changes preserve profiles."""
    settings.normal_detail_texture_brush=''
    settings.normal_detail_brush_profile=''
    settings.normal_detail_pixel_snap=False
    settings.normal_detail_use_pressure_size=False


class NOSE_NORMAL_OT_select_brush_profile(bpy.types.Operator):
    bl_idname='nose_normal.select_brush_profile'
    bl_label='选择笔刷形态'
    profile_id:StringProperty(default='SOFT',options={'SKIP_SAVE'})
    @classmethod
    def poll(cls,context):
        scene=getattr(context,'scene',None)
        s=getattr(scene,'nose_toon_normal_settings',None)
        return s is not None and not scene.get('nose_normal_groom_active',False) and s.normal_detail_brush_mode!='FILL'
    @classmethod
    def description(cls,context,properties):
        return PROFILE_BY_ID.get(properties.profile_id,{}).get('description','选择画法，保留法线功能')
    def execute(self,context):
        if self.profile_id not in PROFILE_BY_ID:return {'CANCELLED'}
        select_profile(context.scene.nose_toon_normal_settings,self.profile_id)
        HOST.tag_normal_detail_workspace_redraw(context.window)
        return {'FINISHED'}


class NOSE_NORMAL_OT_select_texture_brush(bpy.types.Operator):
    bl_idname='nose_normal.select_texture_brush'
    bl_label='选择纹理笔刷'
    brush_id:StringProperty(default='',options={'SKIP_SAVE'})
    @classmethod
    def description(cls,context,properties):
        return BY_ID.get(properties.brush_id,{}).get('description','选择法线细修用纹理笔刷')
    def execute(self,context):
        brush=BY_ID.get(self.brush_id)
        if brush is None:return {'CANCELLED'}
        settings=context.scene.nose_toon_normal_settings
        if self.brush_id in ASSET_PROFILES and (context.scene.get('nose_normal_groom_active',False) or settings.normal_detail_brush_mode=='FILL'):
            self.report({'INFO'},'请先选择左侧的普通法线功能，再搭配笔刷形态')
            return {'CANCELLED'}
        if context.scene.get('nose_normal_groom_active',False):
            bpy.ops.nose_normal.finish_groom()
        if self.brush_id in ASSET_PROFILES:
            select_profile(settings,ASSET_PROFILES[self.brush_id])
        else:
            # Function assets select an operation. Eraser variants explicitly
            # add their advertised edge/pressure profile; other tools keep it.
            settings.normal_detail_brush_profile=active_profile(settings)
            settings.normal_detail_brush_mode=brush['values']['normal_detail_brush_mode']
            if self.brush_id in ERASE_PROFILES:select_profile(settings,ERASE_PROFILES[self.brush_id])
            HOST._tool_ui.select_category_for_tool(settings,settings.normal_detail_brush_mode)
        settings.normal_detail_texture_brush=self.brush_id
        settings.tool_ui_texture_category=brush['category']
        HOST.tag_normal_detail_workspace_redraw(context.window)
        return {'FINISHED'}


def pressure_radius(settings,event,radius):
    if not settings.normal_detail_use_pressure_size:return radius
    pressure=max(.02,min(1.,float(getattr(event,'pressure',1.))))
    return max(1.,float(radius)*pressure)


def snap_uv(uv,width,height):
    if uv is None:return None
    return (round(float(uv[0])*max(1,width-1))/max(1,width-1),round(float(uv[1])*max(1,height-1))/max(1,height-1))


def apply_fill(op,context,event,area):
    if getattr(op,'_texture_fill_done',False) or area is None:return False
    settings=context.scene.nose_toon_normal_settings
    hit=HOST._normal_detail_screen_hit(context,area,op._obj,op._uv_face_triangles or {},event.mouse_x,event.mouse_y,
        evaluated=op._evaluated_obj,inverse=op._evaluated_inverse)
    if hit is None:return False
    op._refresh_mask(settings)
    image=op._normal_image if op._runtime_backend=='GPU_COMPUTE' else op._image
    width,height=map(int,image.size[:]);mask=HOST.normal_detail_paint_mask(settings,op._obj,width,height)
    bounds=(0,0,width,height)
    if op._runtime_backend=='GPU_COMPUTE':
        op._gpu_session.update_mask(mask)
        command=HOST._gpu_paint.StrokeCommand('FILL',hit[0],1.,settings.normal_detail_brush_strength,1.,
            target_height=settings.normal_detail_paint_value)
        result=HOST._gpu_paint.apply_stroke(op._gpu_session,command)
        if not result.gpu_dispatched:return False
        op._gpu_dirty_bounds=op._merged_bounds(op._gpu_dirty_bounds,bounds)
        op._gpu_last_sample_count=1
    else:
        active=HOST._np.asarray(mask,dtype=HOST._np.float32).copy()
        if op._freeze_values is not None:active*=1.-HOST._np.clip(HOST._np.asarray(op._freeze_values,dtype=HOST._np.float32),0.,1.)
        before=HOST._np.asarray(op._previous_values,dtype=HOST._np.float32).copy()
        op._previous_values,_bounds,count=HOST._detail.apply_brush_stamp_roi(op._previous_values,width,height,hit[0],1.,
            settings.normal_detail_brush_strength,1.,'FILL',mask=active,target_height=settings.normal_detail_paint_value)
        if not count:return False
        if getattr(op,'_cpu_touched_mask',None) is not None:
            op._cpu_touched_mask |= HOST._np.abs(HOST._np.asarray(op._previous_values).reshape(-1)-before.reshape(-1))>1.e-7
        HOST._store_normal_detail_height_cache(op._image,op._previous_values);op._image_dirty=True
    # The next local stroke must bind its own island mask, not the fill mask.
    op._active_island_key=None;op._mask_signature=None;op._gpu_island_mask_texture_cache={}
    op._texture_fill_done=True;op._stroke_dirty_bounds=op._merged_bounds(op._stroke_dirty_bounds,bounds)
    context.scene['nose_normal_detail_revision']=int(context.scene.get('nose_normal_detail_revision',0))+1
    op._schedule_stroke_preview_refresh(context);HOST.tag_normal_detail_workspace_redraw(context.window)
    return True


def install(host):
    global HOST
    HOST=host
    host.NoseToonNormalSettings.__annotations__.update({
        'normal_detail_texture_brush':StringProperty(default=''),
        'normal_detail_brush_profile':StringProperty(default=''),
        'normal_detail_use_pressure_size':BoolProperty(name='压感半径',default=False),
        'normal_detail_pixel_snap':BoolProperty(name='纹素吸附',default=False),
        'normal_detail_pixel_radius':FloatProperty(name='像素半径',description='笔头半径，以法线贴图纹素计',default=8.,min=1.,max=128.),
        'normal_detail_paint_value':FloatProperty(name='目标高度',description='0.5为中性；更高凸起、更低凹陷；区域填充会填平现有细节',default=.75,min=0.,max=1.),
    })
    cls=host.NOSE_NORMAL_OT_detail_paint_session
    old_modal=cls._modal_impl
    def modal(self,context,event):
        s=context.scene.nose_toon_normal_settings
        if event.type=='LEFTMOUSE' and event.value=='PRESS':
            self._texture_fill_done=False;self._texture_spray_clock=time.monotonic()
        if event.type in {'MOUSEMOVE','INBETWEEN_MOUSEMOVE','LEFTMOUSE'}:
            self._texture_last_event=SimpleNamespace(type=event.type,value=event.value,mouse_x=event.mouse_x,mouse_y=event.mouse_y,
                ctrl=event.ctrl,shift=event.shift,alt=event.alt,oskey=getattr(event,'oskey',False),pressure=float(getattr(event,'pressure',1.)))
        if (event.type=='TIMER' and timed_airbrush(s) and getattr(self,'_stroke_active',False)
                and not context.scene.get('nose_normal_groom_active',False)):
            now=time.monotonic();dt=now-getattr(self,'_texture_spray_clock',now)
            previous=getattr(self,'_texture_last_event',None)
            if dt>=.02 and previous is not None:
                self._texture_spray_clock=now
                area=self._paint_area_for_event(context,previous)
                # Pause over the dock or sidebar; do not bridge the old stroke.
                hit=host._brush_shelf._event_hit(context,self,previous)[0] if area else True
                region=HOST._normal_detail_window_region(area) if area else None
                in_canvas=False
                if region is not None:
                    left,right=host._brush_shelf._canvas_bounds(area,region)
                    in_canvas=left<=previous.mouse_x-region.x<right
                if area and hit is None and in_canvas:
                    self._texture_strength_scale=(1.-math.exp(-max(0.,s.normal_detail_brush_strength)*min(dt,.1)*8.))/max(s.normal_detail_brush_strength,1.e-8)
                    self._texture_timer_stamp=True
                    try:self._apply_stroke_event(context,previous,area)
                    finally:self._texture_timer_stamp=False;self._texture_strength_scale=1.
        return old_modal(self,context,event)
    cls._modal_impl=modal
    # This outer wrapper runs before dock capture so stationary spray cannot
    # keep using the old face position when the pointer moves over UI.
    old_public_modal=cls.modal
    def capture(self,context,event):
        if event.type in {'MOUSEMOVE','INBETWEEN_MOUSEMOVE','LEFTMOUSE'}:
            self._texture_last_event=SimpleNamespace(type=event.type,value=event.value,mouse_x=event.mouse_x,mouse_y=event.mouse_y,
                ctrl=event.ctrl,shift=event.shift,alt=event.alt,oskey=getattr(event,'oskey',False),pressure=float(getattr(event,'pressure',1.)))
        return old_public_modal(self,context,event)
    cls.modal=capture
    old_apply=cls._apply_stroke_event
    def apply(self,context,event,area):
        s=context.scene.nose_toon_normal_settings
        if timed_airbrush(s) and not getattr(self,'_texture_timer_stamp',False):
            if event.ctrl and s.normal_detail_brush_mode in {'FLATTEN','MATCH_NORMAL','CLONE'}:
                return old_apply(self,context,event,area)
            # Input only places the first dab; all further accumulation is timed.
            if event.type!='LEFTMOUSE' or event.value!='PRESS':return False
            self._texture_strength_scale=(1.-math.exp(-s.normal_detail_brush_strength*.02*8.))/max(s.normal_detail_brush_strength,1.e-8)
            try:return old_apply(self,context,event,area)
            finally:self._texture_strength_scale=1.
        return old_apply(self,context,event,area)
    cls._apply_stroke_event=apply


CLASSES=(NOSE_NORMAL_OT_select_texture_brush,NOSE_NORMAL_OT_select_brush_profile)
