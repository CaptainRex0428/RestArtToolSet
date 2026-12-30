"""Non-destructive auxiliary normal layer controls and chronological session undo."""
import os
import uuid
import bpy
from bpy.props import BoolProperty, EnumProperty, FloatProperty, PointerProperty, StringProperty
from . import nose_toon_normal_baker_auxiliary_normal as auxiliary

HOST = None
_SUSPEND = 0
PROPS = ('aux_normal_image', 'aux_normal_uv', 'aux_normal_space',
         'aux_normal_flip_y', 'aux_normal_blend')
IMAGE_TOKEN='nose_normal_auxiliary_image_token'


def state(settings):
    return {name: getattr(settings, name) for name in PROPS}


def _active(context):
    return HOST._active_normal_detail_paint_operator(context.window) if HOST and context.window else None


def capture(op):
    return {'kind': 'auxiliary', 'data': state(op._scene.nose_toon_normal_settings), 'bytes': 256}


def _assign(settings, values):
    global _SUSPEND
    _SUSPEND += 1
    try:
        for name, value in values.items():
            setattr(settings, name, value)
    finally:
        _SUSPEND -= 1


def _store(settings, obj):
    if obj is None:return
    source=HOST._paint_target.source_object(obj) if HOST is not None else obj
    if source is not None and source is not obj:_store(settings,source)
    for name in PROPS:
        value=getattr(settings,name)
        if name=='aux_normal_image':
            if value is None:
                if 'nose_normal_auxiliary_image' in obj:del obj['nose_normal_auxiliary_image']
                if IMAGE_TOKEN in obj:del obj[IMAGE_TOKEN]
            else:
                # Blender ID properties cannot contain an Image pointer. The
                # packed datablock remains owned by the scene; persist only
                # its name and resolve it on the next session.
                obj['nose_normal_auxiliary_image']=value.name
                if not value.get(IMAGE_TOKEN):value[IMAGE_TOKEN]=uuid.uuid4().hex
                obj[IMAGE_TOKEN]=value[IMAGE_TOKEN]
                value.use_fake_user=True
            continue
        obj['nose_normal_auxiliary_' + name[len('aux_normal_'):]]=value
    active=_active(bpy.context) if HOST is not None else None
    session=getattr(active,'_gpu_session',None) if active is not None else None
    if getattr(session,'_auxiliary_paint_committed',False):
        obj['nose_normal_auxiliary_baked']=True
    elif settings.aux_normal_image is None or float(settings.aux_normal_blend)<=0.:
        obj.pop('nose_normal_auxiliary_baked',None)


def _load(settings, obj):
    defaults=dict(aux_normal_image=None,aux_normal_uv='',aux_normal_space='TANGENT',
                  aux_normal_flip_y=False,aux_normal_blend=.5)
    if obj is not None:
        source=HOST._paint_target.source_object(obj) if HOST is not None else obj
        if source is not None and source.get('nose_normal_auxiliary_blend') is not None:obj=source
        token=str(obj.get(IMAGE_TOKEN,''))
        image_name=str(obj.get('nose_normal_auxiliary_image',''))
        if token:
            defaults['aux_normal_image']=next((image for image in bpy.data.images if image.get(IMAGE_TOKEN)==token),None)
        if defaults['aux_normal_image'] is None and image_name:
            defaults['aux_normal_image']=bpy.data.images.get(image_name)
        for name in PROPS:
            key='nose_normal_auxiliary_' + name[len('aux_normal_'):]
            if name != 'aux_normal_image' and key in obj:defaults[name]=obj[key]
    _assign(settings,defaults)


def _prepare(context, op):
    settings=context.scene.nose_toon_normal_settings
    if settings.aux_normal_image is None or settings.aux_normal_blend<=0:return
    image=settings.aux_normal_image
    if image.source not in {'FILE','GENERATED'}:
        raise ValueError('辅助法线目前支持单张图片；请使用 PNG、TGA 或 EXR。')
    if min(image.size)<1 or image.channels<3:
        raise ValueError('辅助法线需要有有效 RGB 像素的图片。')
    cache=HOST._sdf_preview_cache.get(context.scene.name)
    if op is not None and cache is not None and op._gpu_session is not None:
        session=op._gpu_session
        # Validate/conversion failures are handled at the UI boundary, never
        # deferred to the paint modal where they would end the workspace.
        texture = auxiliary.ensure_field(HOST,context,op._obj,cache,session.width,session.height,session.gpu_module)
        # Keep the converted object-space field resident on the paint session.
        # Surface strokes use this texture as their authored-normal baseline;
        # live composition still owns presentation until the first stroke.
        session._auxiliary_texture = texture
        session._auxiliary_owner_object = op._obj
        session._auxiliary_factor = float(settings.aux_normal_blend)
        session._auxiliary_paint_enabled = bool(settings.aux_normal_blend > 0.)
        if bool(op._obj.get('nose_normal_auxiliary_baked',False)):
            session._auxiliary_paint_committed=True
            session._auxiliary_paint_enabled=False


def refresh(context, op):
    settings=context.scene.nose_toon_normal_settings
    obj=op._obj if op is not None else settings.target_mesh
    _store(settings,obj)
    if op is not None:
        op._aux_settings_snapshot=state(settings)
        session=op._gpu_session
        if session is not None:
            image=settings.aux_normal_image
            if image is None or float(settings.aux_normal_blend) <= 0.:
                session._auxiliary_texture = None
                session._auxiliary_factor = 0.
                session._auxiliary_paint_enabled = False
            else:
                cache=HOST._sdf_preview_cache.get(context.scene.name)
                if cache is not None:
                    session._auxiliary_texture = auxiliary.ensure_field(
                        HOST,context,op._obj,cache,session.width,session.height,session.gpu_module)
                session._auxiliary_factor = float(settings.aux_normal_blend)
                session._auxiliary_paint_enabled = True
            HOST._single_view._queue_display_bounds(op,(0,0,session.width,session.height))
        op._gpu_sdf_preview_pending=True
    HOST.tag_normal_detail_workspace_redraw(context.window)


def commit(context, op):
    """Finish a percentage/UV gesture as one undoable auxiliary-layer edit."""
    if op is None or HOST is None:
        return
    journal=HOST._undo._journal(op)
    pending=journal.get('pending')
    if pending is not None and pending.get('kind') == 'auxiliary':
        HOST._undo._commit(op)
        op._aux_settings_snapshot=state(context.scene.nose_toon_normal_settings)


def percentage_get(settings):
    return float(settings.aux_normal_blend)*100.


def percentage_set(settings,value):
    settings.aux_normal_blend=max(0.,min(1.,float(value)/100.))


def restore(context, op, item):
    previous=state(context.scene.nose_toon_normal_settings)
    _assign(context.scene.nose_toon_normal_settings,item['data'])
    try:
        _prepare(context,op)
        refresh(context,op)
        op._service_gpu_sdf_preview(context,force=True)
        op._flush_gpu_preview(context,force=True)
    except Exception:
        _assign(context.scene.nose_toon_normal_settings,previous)
        refresh(context,op)
        raise


def _record(context, op, previous):
    if op is None:return
    undo=HOST._undo;journal=undo._journal(op)
    if journal.get('pending',{} ) is None or journal['pending'].get('kind')!='auxiliary':
        undo._commit(op)
        journal['pending']={'kind':'auxiliary','data':previous,'bytes':256}
    journal['changed']=journal['pending']['data']!=state(context.scene.nose_toon_normal_settings)
    drag=HOST._brush_shelf._state(op).get('parameter_drag')
    if not (drag and drag['item'].get('prop') in PROPS):
        undo._commit(op)


def updated(settings, context):
    if _SUSPEND or HOST is None:return
    op=_active(context)
    previous=getattr(op,'_aux_settings_snapshot',None) if op else None
    if previous is None:previous=state(settings)
    try:
        _prepare(context,op)
        _record(context,op,previous)
        refresh(context,op)
        context.scene['nose_normal_auxiliary_error']=''
    except Exception as exc:
        _assign(settings,previous)
        context.scene['nose_normal_auxiliary_error']=str(exc)
        HOST.tag_normal_detail_workspace_redraw(context.window)


def apply(context, values):
    op=_active(context)
    if op is not None:
        if op._curve_edit_active(context):raise ValueError('请先结束当前曲线编辑。')
        HOST._face_initialize_apply.finish_pending_interaction(context,op)
    settings=context.scene.nose_toon_normal_settings;previous=state(settings)
    _assign(settings,values)
    try:
        _prepare(context,op)
        _record(context,op,previous)
        refresh(context,op)
        context.scene['nose_normal_auxiliary_error']=''
    except Exception:
        _assign(settings,previous)
        refresh(context,op)
        raise


class NOSE_NORMAL_OT_auxiliary_normal_import(bpy.types.Operator):
    bl_idname='nose_normal.auxiliary_normal_import'
    bl_label='导入辅助法线'
    bl_description='导入 RGB 法线贴图，与当前法线按百分比融合；可用 Ctrl Z 撤销'
    filepath: StringProperty(subtype='FILE_PATH')
    filter_glob: StringProperty(default='*.png;*.tga;*.exr;*.tif;*.tiff;*.bmp;*.jpg;*.jpeg',options={'HIDDEN'})

    @classmethod
    def poll(cls,context):
        return _active(context) is not None

    def invoke(self,context,event):
        context.window_manager.fileselect_add(self)
        return {'RUNNING_MODAL'}

    def execute(self,context):
        image=None
        try:
            path=bpy.path.abspath(self.filepath)
            if not os.path.isfile(path):raise ValueError('找不到辅助法线图片：'+path)
            # Dedicated image datablock: data colorspace must never change a
            # texture already used by the user's original material.
            image=bpy.data.images.load(path,check_existing=False)
            image.colorspace_settings.name='Non-Color';image.alpha_mode='STRAIGHT'
            if min(image.size)<1 or image.channels<3:raise ValueError('图片没有有效的 RGB 法线数据。')
            image.pack();image.use_fake_user=True
            apply(context,{'aux_normal_image':image})
        except Exception as exc:
            if image is not None:bpy.data.images.remove(image)
            self.report({'ERROR'},str(exc));return {'CANCELLED'}
        self.report({'INFO'},'辅助法线已导入；可调整融合百分比，Ctrl Z 撤销')
        return {'FINISHED'}


class NOSE_NORMAL_OT_auxiliary_normal_clear(bpy.types.Operator):
    bl_idname='nose_normal.auxiliary_normal_clear'
    bl_label='移除辅助法线'
    bl_description='移除辅助层，恢复插件当前法线；不清除绘制内容，可撤销'

    @classmethod
    def poll(cls,context):
        return _active(context) is not None

    def execute(self,context):
        try:apply(context,{'aux_normal_image':None})
        except Exception as exc:
            self.report({'ERROR'},str(exc));return {'CANCELLED'}
        return {'FINISHED'}


class NOSE_NORMAL_OT_auxiliary_normal_config(bpy.types.Operator):
    bl_idname='nose_normal.auxiliary_normal_config'
    bl_label='辅助法线设置'
    bl_description='选择贴图使用的 UV、切线或物体空间以及绿色通道方向'

    @classmethod
    def poll(cls,context):
        return _active(context) is not None

    def invoke(self,context,event):
        return context.window_manager.invoke_popup(self,width=360)

    def execute(self,context):return {'FINISHED'}

    def draw(self,context):
        draw_settings(self.layout,context,advanced=True)


def draw_settings(layout,context,advanced=False):
    settings=context.scene.nose_toon_normal_settings
    if _active(context) is None:
        layout.label(text='开始法线细修后，可导入和融合辅助法线',icon='INFO')
        return
    row=layout.row(align=True);row.operator_context='INVOKE_DEFAULT'
    row.operator('nose_normal.auxiliary_normal_import',text='替换贴图' if settings.aux_normal_image else '导入贴图',icon='FILE_FOLDER')
    clear=row.row(align=True);clear.enabled=settings.aux_normal_image is not None
    clear.operator('nose_normal.auxiliary_normal_clear',text='',icon='X')
    if settings.aux_normal_image:layout.label(text=settings.aux_normal_image.name,icon='IMAGE_DATA')
    layout.prop(settings,'aux_normal_percentage',text='融合',slider=True)
    if advanced:
        op=_active(context);obj=op._obj if op is not None else settings.target_mesh
        if obj is not None:layout.prop_search(settings,'aux_normal_uv',obj.data,'uv_layers',text='贴图 UV')
        layout.label(text='UV 留空：使用模型原始 UV')
        layout.prop(settings,'aux_normal_space',text='法线空间')
        layout.prop(settings,'aux_normal_flip_y',text='翻转绿色通道（DirectX）')
        layout.label(text='普通紫蓝贴图选切线；对象法线选物体空间')
        layout.label(text='0% 插件法线 · 100% 辅助法线')
    else:
        options=layout.row();options.operator_context='INVOKE_DEFAULT'
        options.operator('nose_normal.auxiliary_normal_config',text='UV / 法线空间设置',icon='PREFERENCES')
    error=str(context.scene.get('nose_normal_auxiliary_error',''))
    if error:layout.label(text=error,icon='ERROR')


CLASSES=(NOSE_NORMAL_OT_auxiliary_normal_import,NOSE_NORMAL_OT_auxiliary_normal_clear,
         NOSE_NORMAL_OT_auxiliary_normal_config)


def install(host):
    global HOST
    HOST=host
    props=host.NoseToonNormalSettings.__annotations__
    props['aux_normal_image']=PointerProperty(name='辅助法线',type=bpy.types.Image,update=updated)
    props['aux_normal_uv']=StringProperty(name='贴图 UV',default='',update=updated)
    props['aux_normal_space']=EnumProperty(name='法线空间',items=[('TANGENT','切线空间','常见紫蓝色法线贴图，按所选 UV 转换'),('OBJECT','物体空间','RGB 表示模型局部 XYZ 朝向')],default='TANGENT',update=updated)
    props['aux_normal_flip_y']=BoolProperty(name='翻转绿色通道',default=False,update=updated)
    props['aux_normal_blend']=FloatProperty(name='融合百分比',description='0% 保留插件结果，100% 使用辅助法线；透明像素保留插件结果',default=.5,min=0.,max=1.,subtype='FACTOR',update=updated)
    props['aux_normal_percentage']=FloatProperty(name='融合百分比',description='0% 保留插件结果，100% 使用辅助法线',min=0.,max=100.,subtype='PERCENTAGE',precision=1,get=percentage_get,set=percentage_set)
    props['tool_ui_auxiliary']=BoolProperty(name='辅助法线融合',default=False)
    cls=host.NOSE_NORMAL_OT_detail_paint_session
    previous=cls.invoke
    def invoke(self,context,event):
        settings=context.scene.nose_toon_normal_settings
        _load(settings,settings.target_mesh)
        self._aux_settings_snapshot=state(settings)
        return previous(self,context,event)
    cls.invoke=invoke
