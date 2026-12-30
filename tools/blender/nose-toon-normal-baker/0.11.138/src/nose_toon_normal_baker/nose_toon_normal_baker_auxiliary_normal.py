"""Cached auxiliary normal reprojection, shared by live preview and export.

Imported tangent normals use the imported UV's smooth Mikk basis. Conversion
happens once per source/UV/geometry change; blending is a cheap GPU parameter.
"""
import numpy as np

_FIELDS = {}
_REVISIONS = {}
_DUMMY = None

GLSL_SOURCE = r'''
vec3 aux_blend_normal(vec3 base_object, vec2 uv) {
    if(aux_normal_factor<=0.0)return base_object;
    ivec2 size=textureSize(aux_normal_texture,0);
    vec2 p=clamp(uv*vec2(size)-.5,vec2(0),vec2(size-1));
    ivec2 a=ivec2(floor(p)),b=min(a+1,size-1);vec2 f=p-vec2(a);
    vec3 total=vec3(0);float coverage=0.;
    for(int y=0;y<2;++y)for(int x=0;x<2;++x){
        vec4 entry=texelFetch(aux_normal_texture,ivec2(x==0?a.x:b.x,y==0?a.y:b.y),0);
        float w=(x==0?1.-f.x:f.x)*(y==0?1.-f.y:f.y)*clamp(entry.a,0.,1.);
        total+=entry.xyz*w;coverage+=w;
    }
    if(coverage<=1.e-8 || length(total)<=1.e-8)return base_object;
    vec3 result=mix(base_object,normalize(total),clamp(aux_normal_factor*coverage,0.,1.));
    return length(result)>1.e-8?normalize(result):base_object;
}
'''


def _image_id(image):
    if image is None:return 0
    try:return int(image.as_pointer())
    except (ReferenceError,AttributeError):return 0


def signature(settings):
    image=getattr(settings,'aux_normal_image',None)
    pointer=_image_id(image)
    if not pointer:return (0,)
    return (pointer,tuple(image.size),str(image.filepath),_REVISIONS.get(pointer,0),
            str(getattr(settings,'aux_normal_uv','')),
            str(getattr(settings,'aux_normal_space','TANGENT')),
            bool(getattr(settings,'aux_normal_flip_y',False)),
            float(getattr(settings,'aux_normal_blend',0.)))


def clear_cache():
    global _DUMMY
    _FIELDS.clear();_DUMMY=None


def invalidate_image(image=None):
    """Call after image.reload/update; Blender has no reliable pixel revision."""
    pointer=_image_id(image)
    if pointer:_REVISIONS[pointer]=_REVISIONS.get(pointer,0)+1
    clear_cache()


def selected_uv_name(h,obj,settings):
    explicit=str(getattr(settings,'aux_normal_uv',''))
    if explicit:
        if obj.data.uv_layers.get(explicit) is None:
            raise ValueError('辅助法线所选 UV 已不存在：'+explicit)
        return explicit
    original=str(obj.get('nose_normal_paint_original_uv',''))
    if original and obj.data.uv_layers.get(original) is not None:return original
    return h.active_uv_map_name(obj)


def _unit(values):
    values=np.asarray(values,dtype=np.float32)
    return values/np.maximum(np.linalg.norm(values,axis=-1,keepdims=True),1.e-12)


def blend_numpy(base,field,factor):
    """Reference lerp; opposite vectors retain base rather than invent an axis."""
    base=np.asarray(base,dtype=np.float32)
    if float(factor)<=0.:return base.copy()
    field=np.asarray(field,dtype=np.float32)
    weight=np.clip(field[...,3:4]*float(factor),0.,1.)
    valid=np.isfinite(field).all(axis=-1,keepdims=True)&(np.linalg.norm(field[...,:3],axis=-1,keepdims=True)>1.e-8)
    weight=np.where(valid,weight,0.)
    mixed=base*(1.-weight)+np.nan_to_num(_unit(field[...,:3]))*weight
    length=np.linalg.norm(mixed,axis=-1,keepdims=True)
    return np.where(length>1.e-8,mixed/np.maximum(length,1.e-8),base).astype(np.float32)


def _source_geometry(context,obj,uv_name,*,tangent_space=True):
    """Unlike export, repeated/overlapping source UV is valid for sampling."""
    import bpy
    depsgraph=context.evaluated_depsgraph_get();evaluated=obj.evaluated_get(depsgraph)
    mesh=evaluated.to_mesh(preserve_all_data_layers=True,depsgraph=depsgraph)
    temporary=None
    try:
        layer=mesh.uv_layers.get(uv_name)
        if layer is None:raise ValueError('模型没有可用于辅助法线的 UV：'+uv_name)
        mesh.calc_loop_triangles();triangles=list(mesh.loop_triangles)
        loops=[i for tri in triangles for i in tri.loops]
        uv=np.asarray([layer.data[i].uv[:] for i in loops],dtype=np.float64).reshape(-1,3,2)
        if not np.isfinite(uv).all():raise ValueError('辅助法线 UV 含有无效坐标。')
        vertices=np.asarray([tuple(t.vertices) for t in triangles],dtype=np.int32)
        if not tangent_space:
            # An object-space map does not depend on a tangent basis; even a
            # collapsed source UV can intentionally sample one chosen normal.
            return uv,None,None,None,vertices
        # Match the external exporter: Mikk uses quad corners as quads. An
        # unconditional triangulation changes their tangent direction and
        # prevented a freshly exported map from round-tripping on GFN.
        # Only n-gons need the same temporary tessellation as normal_export.
        from . import nose_toon_normal_baker_normal_export as normal_export
        mesh.uv_layers.active=layer
        temporary=normal_export._triangulated_tangent_mesh(mesh)
        tangent_mesh=temporary if temporary is not None else mesh
        tangent_mesh.calc_tangents(uvmap=uv_name)
        tangent_loops=list(range(len(loops))) if temporary is not None else loops
        normal=np.asarray([tangent_mesh.loops[i].normal[:] for i in tangent_loops],dtype=np.float32).reshape(-1,3,3)
        tangent=np.asarray([tangent_mesh.loops[i].tangent[:] for i in tangent_loops],dtype=np.float32).reshape(-1,3,3)
        sign=np.asarray([tangent_mesh.loops[i].bitangent_sign for i in tangent_loops],dtype=np.float32).reshape(-1,3)
        return uv,normal,tangent,sign,vertices
    finally:
        if temporary is not None:bpy.data.meshes.remove(temporary)
        evaluated.to_mesh_clear()


def _sample(image,uv):
    """Repeat bilinear RGB data sampling, normalized separately after decoding."""
    height,width=image.shape[:2]
    p=(np.asarray(uv,dtype=np.float64)%1.)*np.asarray((width,height))-.5
    a=np.floor(p).astype(np.int64);f=(p-a).astype(np.float32)
    result=np.zeros((len(uv),4),dtype=np.float32)
    for y in (0,1):
        for x in (0,1):
            weight=(f[:,0] if x else 1.-f[:,0])*(f[:,1] if y else 1.-f[:,1])
            result+=image[(a[:,1]+y)%height,(a[:,0]+x)%width]*weight[:,None]
    return result


def get_field_numpy(h,context,obj,cache,width,height):
    from . import nose_toon_normal_baker_surface_reference as surface
    from . import nose_toon_normal_baker_common_export as common
    settings=context.scene.nose_toon_normal_settings
    image=getattr(settings,'aux_normal_image',None)
    width,height=int(width),int(height)
    if image is None:return np.zeros((width*height,4),dtype=np.float32)
    metadata=surface.prepare(context,obj,cache)
    uv_name=selected_uv_name(h,obj,settings)
    key=(id(metadata),int(obj.as_pointer()),width,height,signature(settings)[:-1],uv_name)
    entry=_FIELDS.get(key)
    if entry is not None:return entry['field']
    if width!=height:raise ValueError('辅助法线融合需要正方形绘制画布。')
    iw,ih=map(int,image.size)
    if iw<1 or ih<1:raise ValueError('辅助法线贴图没有有效像素。')
    pixels=np.empty(iw*ih*4,dtype=np.float32);image.pixels.foreach_get(pixels)
    pixels=pixels.reshape(ih,iw,4)
    tangent_space=str(getattr(settings,'aux_normal_space','TANGENT'))=='TANGENT'
    uv,normals,tangents,signs,vertices=_source_geometry(context,obj,uv_name,tangent_space=tangent_space)
    if (len(uv)!=len(metadata['uv']) or not np.array_equal(vertices,metadata['vertices'])):
        raise ValueError('辅助法线转换时模型拓扑发生变化，请重新进入细修。')
    raster=common._raster_setup(metadata,width)
    field=np.zeros((width*height,4),dtype=np.float32)
    rows=max(1,min(64,131072//width))
    flip=bool(getattr(settings,'aux_normal_flip_y',False))
    for y0 in range(0,height,rows):
        y1=min(y0+rows,height)
        owners,bary,_=common._padded_surface_rows(raster,width,y0,y1)
        covered=owners>=0
        if not covered.any():continue
        tri=owners[covered];weights=bary[covered]
        source_uv=np.sum(uv[tri]*weights[:,:,None],axis=1)
        rgba=_sample(pixels,source_uv);decoded=rgba[:,:3]*2.-1.
        if flip:decoded[:,1]*=-1.
        valid=np.isfinite(rgba).all(axis=1)&(np.linalg.norm(decoded,axis=1)>1.e-8)
        decoded=_unit(np.nan_to_num(decoded))
        if tangent_space:
            n=_unit(np.sum(normals[tri]*weights[:,:,None],axis=1))
            t=np.sum(tangents[tri]*weights[:,:,None],axis=1)
            t=_unit(t-n*np.sum(t*n,axis=1,keepdims=True))
            handed=np.where(np.sum(signs[tri]*weights,axis=1)<0.,-1.,1.)
            b=np.cross(n,t)*handed[:,None]
            decoded=_unit(t*decoded[:,0:1]+b*decoded[:,1:2]+n*decoded[:,2:3])
            valid&=np.linalg.norm(t,axis=1)>1.e-8
        result=np.column_stack((decoded,np.where(valid,np.clip(rgba[:,3],0.,1.),0.))).astype(np.float32)
        result[~np.isfinite(result)]=0.
        field[y0*width:y1*width][covered]=result
    # Keep only the actual per-texel field in this cache. CPU raster padding
    # and GPU raster ownership can differ on tiny islands, so expose coverage
    # independently instead of inferring it from the presentation geometry.
    if len(_FIELDS)>=4:_FIELDS.pop(next(iter(_FIELDS)))
    _FIELDS[key]={'field':field,'metadata':metadata,'gpu':None}
    return field


def _texture(gpu,width,height,values):
    data=np.asarray(values,dtype=np.float32).ravel()
    return gpu.types.GPUTexture((int(width),int(height)),format='RGBA32F',data=gpu.types.Buffer('FLOAT',data.size,data))


def _align_gpu_coverage(h,context,obj,cache,width,height,gpu_module,entry):
    """Match conservative GPU island ownership once when importing the layer.

    A CPU area raster omits subpixel UV islands that the live GPU deliberately
    seeds. Missing those vectors makes an opaque imported normal fade locally.
    This readback belongs to source conversion only; cached strokes/percentage
    updates reuse the completed field without any readback.
    """
    from . import nose_toon_normal_baker_surface_reference as surface
    from . import nose_toon_normal_baker_common_export as common
    metadata=entry['metadata'];settings=context.scene.nose_toon_normal_settings
    op=h._active_normal_detail_paint_operator(context.window)
    session=getattr(op,'_gpu_session',None)
    raster=getattr(session,'_canonical_surface_reference',None)
    owned=False
    if (raster is None or raster.closed or raster.metadata is not metadata
            or (raster.width,raster.height)!=(int(width),int(height))):
        raster=surface.build(h,context,obj,gpu_module,cache,width,height);owned=True
    try:geometry=np.asarray(raster.geometry_texture.read(),dtype=np.float32).reshape(-1,4)
    finally:
        if owned:raster.close()
    image=settings.aux_normal_image;iw,ih=map(int,image.size)
    pixels=np.empty(iw*ih*4,dtype=np.float32);image.pixels.foreach_get(pixels);pixels=pixels.reshape(ih,iw,4)
    tangent_space=str(getattr(settings,'aux_normal_space','TANGENT'))=='TANGENT'
    uv,normals,tangents,signs,_=_source_geometry(context,obj,selected_uv_name(h,obj,settings),tangent_space=tangent_space)
    # CPU export owns its exact area raster and stable padding independently.
    # Never let GPU warm-up change the CPU result for the same saved layer.
    field=np.zeros_like(entry['field']);rows=max(1,min(64,131072//width))
    for y0 in range(0,height,rows):
        y1=min(y0+rows,height);data=geometry[y0*width:y1*width]
        covered=data[:,0]>.5
        if not covered.any():continue
        ids=np.flatnonzero(covered);tri=data[covered,0].astype(np.int32)-1
        point=np.column_stack(((ids%width+.5)/width,(ids//width+y0+.5)/height))
        triangle_uv=np.asarray(metadata['uv'])[tri];a,b,c=triangle_uv[:,0],triangle_uv[:,1],triangle_uv[:,2]
        e1,e2,d=b-a,c-a,point-a;det=e1[:,0]*e2[:,1]-e1[:,1]*e2[:,0]
        w1=(d[:,0]*e2[:,1]-d[:,1]*e2[:,0])/det;w2=(e1[:,0]*d[:,1]-e1[:,1]*d[:,0])/det
        weights=np.column_stack((1.-w1-w2,w1,w2));gutter=data[covered,1]<-.5
        weights[gutter]=np.maximum(weights[gutter],0.);weights[gutter]/=np.maximum(weights[gutter].sum(axis=1,keepdims=True),1.e-12)
        source_uv=np.sum(uv[tri]*weights[:,:,None],axis=1)
        rgba=_sample(pixels,source_uv);decoded=rgba[:,:3]*2.-1.
        if getattr(settings,'aux_normal_flip_y',False):decoded[:,1]*=-1.
        valid=np.isfinite(rgba).all(axis=1)&(np.linalg.norm(decoded,axis=1)>1.e-8)
        decoded=_unit(np.nan_to_num(decoded))
        if tangent_space:
            n=_unit(np.sum(normals[tri]*weights[:,:,None],axis=1))
            t=np.sum(tangents[tri]*weights[:,:,None],axis=1);t=_unit(t-n*np.sum(t*n,axis=1,keepdims=True))
            handed=np.where(np.sum(signs[tri]*weights,axis=1)<0.,-1.,1.);b=np.cross(n,t)*handed[:,None]
            decoded=_unit(t*decoded[:,0:1]+b*decoded[:,1:2]+n*decoded[:,2:3]);valid&=np.linalg.norm(t,axis=1)>1.e-8
        values=np.column_stack((decoded,np.where(valid,np.clip(rgba[:,3],0.,1.),0.))).astype(np.float32)
        values[~np.isfinite(values)]=0.;field[y0*width:y1*width][covered]=values
    entry['gpu_field']=field
    entry['gpu_coverage_aligned']=True


def ensure_field(h,context,obj,cache,width,height,gpu_module):
    field=get_field_numpy(h,context,obj,cache,width,height)
    for entry in _FIELDS.values():
        if entry['field'] is field:
            if entry['gpu'] is None:
                if not entry.get('gpu_coverage_aligned'):
                    _align_gpu_coverage(h,context,obj,cache,width,height,gpu_module,entry)
                entry['gpu']=_texture(gpu_module,width,height,entry['gpu_field'])
            return entry['gpu']
    return _texture(gpu_module,width,height,field)


def bind(shader,h,context,obj,cache,width,height,gpu_module):
    global _DUMMY
    settings=context.scene.nose_toon_normal_settings
    factor=float(getattr(settings,'aux_normal_blend',0.))
    # Once a surface stroke has committed the auxiliary layer into the
    # canonical paint result, the compositor must not apply it a second time.
    # The session flag is deliberately queried here rather than cached in the
    # preview object so authored-shadow and live-composition paths agree.
    try:
        op=h._active_normal_detail_paint_operator(context.window)
        session=getattr(op,'_gpu_session',None) if op is not None else None
        if bool(getattr(session,'_auxiliary_paint_committed',False)):
            factor=0.
    except Exception:
        pass
    if getattr(settings,'aux_normal_image',None) is None or factor<=0.:
        if _DUMMY is None:_DUMMY=_texture(gpu_module,1,1,np.zeros(4,dtype=np.float32))
        texture=_DUMMY;factor=0.
    else:texture=ensure_field(h,context,obj,cache,width,height,gpu_module)
    shader.bind()
    shader.uniform_sampler('aux_normal_texture',texture)
    # Blender may optimize an auxiliary uniform out of a fallback compositor
    # variant whose source has no auxiliary store. Binding that variant should
    # remain valid; the exact/surface variant keeps the uniform and receives
    # the factor normally.
    try:
        shader.uniform_float('aux_normal_factor',factor)
    except (RuntimeError,ValueError):
        pass
