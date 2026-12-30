"""Export the same composed tangent normal field sampled by the live editor.

Only the sampling grid changes with export dimensions. Authored curve/source,
canonical brush normals, depth and grooming use the live compositor's formula.
"""
import bpy
import numpy as np
from . import nose_toon_normal_baker_live_compose as compose
from . import nose_toon_normal_baker_surface_reference as surface_reference
from . import nose_toon_normal_baker_auxiliary_normal as auxiliary


def _sample_rows(field, width, height, output_size, y0, y1):
    """Exact clamped bilinear sample_field convention from the GPU compositor."""
    values = np.asarray(field, dtype=np.float32).reshape(height, width, -1)
    output_width,output_height = ((output_size,output_size) if np.isscalar(output_size) else output_size)
    uvx = (np.arange(output_width, dtype=np.float32) + np.float32(.5)) / np.float32(output_width)
    uvy = (np.arange(y0, y1, dtype=np.float32) + np.float32(.5)) / np.float32(output_height)
    x = np.clip(uvx * np.float32(width) - np.float32(.5), 0., float(width - 1))
    y = np.clip(uvy * np.float32(height) - np.float32(.5), 0., float(height - 1))
    ax = np.floor(x).astype(np.intp); bx = np.minimum(ax + 1, width - 1)
    ay = np.floor(y).astype(np.intp); by = np.minimum(ay + 1, height - 1)
    fx = (x - ax.astype(np.float32))[None, :, None]
    fy = (y - ay.astype(np.float32))[:, None, None]
    top = values[ay[:, None], ax] * (1. - fx) + values[ay[:, None], bx] * fx
    bottom = values[by[:, None], ax] * (1. - fx) + values[by[:, None], bx] * fx
    return top * (1. - fy) + bottom * fy


def _rasterized_vertices(uv, width, height):
    """Match the UV GPU vertex shader and 8-bit subpixel raster coordinates."""
    clip = np.asarray(uv, dtype=np.float32) * np.float32(2.) - np.float32(1.)
    viewport = (clip * np.float32(.5) + np.float32(.5)) * np.asarray((width,height),dtype=np.float32)
    return np.rint(viewport.astype(np.float64) * 256.).astype(np.int64)


def _top_left_coverage(vertices, xs, ys):
    """Integer edge ownership; adjacent triangles never own the same edge."""
    v=np.asarray(vertices,dtype=np.int64)
    e1,e2=v[1]-v[0],v[2]-v[0]
    area=e1[0]*e2[1]-e1[1]*e2[0]
    result=np.ones(np.broadcast_shapes(np.shape(xs),np.shape(ys)),dtype=bool)
    if area==0:
        result[:]=False
        return result
    if area<0:v=v[[0,2,1]]
    x=np.asarray(xs,dtype=np.int64)*256+128
    y=np.asarray(ys,dtype=np.int64)*256+128
    for a,b in ((v[0],v[1]),(v[1],v[2]),(v[2],v[0])):
        dx,dy=b-a
        edge=dx*(y-a[1])-dy*(x-a[0])
        inclusive=dy<0 or (dy==0 and dx>0)
        result &= (edge>0) | ((edge==0)&inclusive)
    return result


def _raster_setup(metadata, resolution):
    uv = np.asarray(metadata['uv'], dtype=np.float64)
    vertices = _rasterized_vertices(uv,resolution,resolution)
    lower = np.maximum(np.floor(vertices.min(axis=1)/256.-.5),0).astype(np.int64)
    upper = np.minimum(np.ceil(vertices.max(axis=1)/256.-.5),resolution-1).astype(np.int64)
    return uv, lower, upper, vertices


def _surface_rows(raster, resolution, y0, y1, *, conservative=False, return_seed=False):
    """Bounded CPU raster with the live GPU's subpixel edge ownership."""
    uv, lower, upper, vertices = raster
    owners = np.full((y1-y0, resolution), -1, dtype=np.int32)
    bary = np.zeros((y1-y0, resolution, 3), dtype=np.float64)
    candidates = np.flatnonzero((lower[:,1] < y1) & (upper[:,1] >= y0)
                               & (upper[:,0] >= lower[:,0]) & (upper[:,1] >= lower[:,1]))
    for triangle in candidates:
        (ax,ay),(bx,by),(cx,cy) = uv[triangle]
        denominator = (by-cy)*(ax-cx)+(cx-bx)*(ay-cy)
        if abs(denominator) <= 1.e-12:
            continue
        x0,x1 = int(lower[triangle,0]),int(upper[triangle,0])+1
        start,end = max(y0,int(lower[triangle,1])),min(y1,int(upper[triangle,1])+1)
        xs=(np.arange(x0,x1,dtype=np.float64)+.5)/resolution
        ys=(np.arange(start,end,dtype=np.float64)+.5)/resolution
        a=((by-cy)*(xs[None,:]-cx)+(cx-bx)*(ys[:,None]-cy))/denominator
        b=((cy-ay)*(xs[None,:]-cx)+(ax-cx)*(ys[:,None]-cy))/denominator
        c=1.-a-b
        covered=_top_left_coverage(vertices[triangle],
            np.arange(x0,x1)[None,:],np.arange(start,end)[:,None])
        owners[start-y0:end-y0,x0:x1][covered]=triangle
        bary[start-y0:end-y0,x0:x1][covered]=np.stack((a,b,c),axis=-1)[covered]
    seeds=np.zeros(owners.shape,dtype=bool)
    if conservative:
        # Match surface_reference._SEED_FRAGMENT before growing the gutter.
        # Ordinary raster alone loses thin UV islands and picks another
        # island's padding even when the live GPU has an exact owner.
        points=np.asarray(uv,dtype=np.float32)*np.float32(resolution)
        lo=np.floor(points.min(axis=1)-1.25).astype(int)
        hi=np.ceil(points.max(axis=1)+.25).astype(int)
        best=np.full(owners.shape,np.float32(.5625)+np.finfo(np.float32).eps,np.float32)
        real=owners>=0
        candidates=np.flatnonzero((lo[:,1]<y1)&(hi[:,1]>=y0)&(hi[:,0]>=0)&(lo[:,0]<resolution))
        for triangle in candidates:
            a,b,c=points[triangle];e1=b-a;e2=c-a
            determinant=e1[0]*e2[1]-e1[1]*e2[0]
            if abs(float(determinant))<=1.e-20:continue
            x0,x1=max(0,int(lo[triangle,0])),min(resolution,int(hi[triangle,0])+1)
            start,end=max(y0,int(lo[triangle,1])),min(y1,int(hi[triangle,1])+1)
            if x1<=x0 or end<=start:continue
            yy,xx=np.mgrid[start:end,x0:x1];q=np.stack((xx+.5,yy+.5),axis=-1).astype(np.float32)
            d=q-a;w1=(d[:,:,0]*e2[1]-d[:,:,1]*e2[0])/determinant
            w2=(e1[0]*d[:,:,1]-e1[1]*d[:,:,0])/determinant
            distance=np.full(q.shape[:2],np.inf,np.float32)
            for first,last in ((a,b),(b,c),(c,a)):
                edge=last-first
                t=np.clip(np.sum((q-first)*edge,axis=-1)/max(float(np.dot(edge,edge)),1.e-20),0.,1.)
                delta=q-(first+edge*t[:,:,None]);distance=np.minimum(distance,np.sum(delta*delta,axis=-1))
            inside=(w1>=0)&(w2>=0)&(w1+w2<=1);distance[inside]=0.
            rows=slice(start-y0,end-y0);columns=slice(x0,x1)
            target=owners[rows,columns];minimum=best[rows,columns]
            use=(~real[rows,columns])&(distance<=.5625)&(distance<minimum)
            target[use]=triangle;minimum[use]=distance[use];seeds[rows,columns][use]=True
            weights=np.maximum(np.stack((1.-w1-w2,w1,w2),axis=-1),0.)
            weights/=np.maximum(weights.sum(axis=-1,keepdims=True),1.e-12)
            bary[rows,columns][use]=weights[use]
    xs=(np.arange(resolution,dtype=np.float64)+.5)/resolution
    ys=(np.arange(y0,y1,dtype=np.float64)+.5)/resolution
    x,y=np.meshgrid(xs,ys)
    result=(owners.reshape(-1),bary.reshape(-1,3),np.stack((x,y),axis=-1).reshape(-1,2))
    return (*result,seeds.reshape(-1)) if return_seed else result


def _padded_surface_rows(raster, resolution, y0, y1, *, return_gutter=False, conservative=False):
    """Match the live geometry's two-pixel, nearest genuine surface gutter."""
    start,end=max(0,y0-2),min(resolution,y1+2)
    result=_surface_rows(raster,resolution,start,end,conservative=conservative,return_seed=conservative)
    owner,bary,uv=result[:3]
    seeds=result[3].reshape(end-start,resolution) if conservative else np.zeros((end-start,resolution),bool)
    owner=owner.reshape(end-start,resolution)
    first,last=y0-start,y1-start
    output=owner[first:last].copy()
    original=output.copy()
    best=np.full(output.shape,5,dtype=np.int8)
    for dy in range(-2,3):
        for dx in range(-2,3):
            distance=dx*dx+dy*dy
            if distance==0 or distance>4:
                continue
            begin_y=max(0,-(first+dy));end_y=min(y1-y0,end-start-first-dy)
            begin_x=max(0,-dx);end_x=min(resolution,resolution-dx)
            if begin_y>=end_y or begin_x>=end_x:
                continue
            candidate=owner[first+begin_y+dy:first+end_y+dy,begin_x+dx:end_x+dx]
            target=output[begin_y:end_y,begin_x:end_x]
            minimum=best[begin_y:end_y,begin_x:end_x]
            use=(original[begin_y:end_y,begin_x:end_x]<0)&(candidate>=0)&(distance<minimum)
            target[use]=candidate[use];minimum[use]=distance
    bary=bary.reshape(end-start,resolution,3)[first:last].copy().reshape(-1,3)
    uv=uv.reshape(end-start,resolution,2)[first:last].reshape(-1,2)
    padded=((original.reshape(-1)<0)&(output.reshape(-1)>=0))|seeds[first:last].reshape(-1)
    if padded.any():
        triangle_uv=raster[0][output.reshape(-1)[padded]]
        a,b,c=triangle_uv[:,0],triangle_uv[:,1],triangle_uv[:,2]
        e1,e2,d=b-a,c-a,uv[padded]-a
        determinant=e1[:,0]*e2[:,1]-e1[:,1]*e2[:,0]
        w1=(d[:,0]*e2[:,1]-d[:,1]*e2[:,0])/determinant
        w2=(e1[:,0]*d[:,1]-e1[:,1]*d[:,0])/determinant
        weights=np.maximum(np.stack((1.-w1-w2,w1,w2),axis=-1),0.)
        bary[padded]=weights/np.maximum(weights.sum(axis=1,keepdims=True),1.e-12)
    result=(output.reshape(-1),bary,uv)
    return (*result,padded) if return_gutter else result


def _shortest_arc(source, target, values):
    """Rotate an exact surface normal by the reference curve's object-space edit."""
    source=compose._normalize(source);target=compose._normalize(target)
    values=compose._normalize(values)
    axis=np.cross(source,target)
    cosine=np.clip(np.sum(source*target,axis=-1),-1.,1.)
    rotated=(values+np.cross(axis,values)
             +np.cross(axis,np.cross(axis,values))/np.maximum(1.+cosine[:,None],1.e-8))
    opposite=cosine <= -.99999
    if opposite.any():
        a=source[opposite]
        reference=np.where((np.abs(a[:,0])<.8)[:,None],(1.,0.,0.),(0.,1.,0.))
        turn=compose._normalize(np.cross(a,reference))
        original=values[opposite]
        rotated[opposite]=2.*turn*np.sum(turn*original,axis=1,keepdims=True)-original
    return compose._normalize(rotated)


def composed_normals(h, context, obj, cache, resolution):
    """Return decoded Nx3 normals; caller synchronizes pending GPU strokes first."""
    # Authored GFN uses the same owner-aware reference sampling as the live
    # compositor. mesh_source below selects geometric correction only for
    # universal meshes; GFN source, curve and canvas meanings stay authored.
    resolution = int(resolution)
    if resolution < 1:
        raise ValueError('法线导出分辨率必须为正整数。')
    if obj is None or cache.get('object_name') != obj.name:
        raise ValueError('法线导出的预览缓存与目标模型不匹配。')
    settings = context.scene.nose_toon_normal_settings
    if obj.get('nose_normal_shadow_atlas_active',False):
        from . import nose_toon_normal_baker_shadow_atlas_apply as atlas
        cache=atlas.reference_cache(h,context,obj,cache)
    active=h._active_normal_detail_paint_operator(context.window) if context.window else None
    if active is None:
        # A model may be exported after finishing, changing the selected model,
        # or reopening the file. Scene controls can still describe another
        # model; use this export owner's saved non-destructive layer. Never
        # replace live settings while a paint session is editing them.
        from . import nose_toon_normal_baker_auxiliary_ui as auxiliary_ui
        auxiliary_ui._load(settings,obj)
    image = bpy.data.images.get(h.NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    if image is None:
        image = h.ensure_normal_detail_normal_image(settings, context=context)
    sw, sh = map(int, image.size)
    canonical = np.empty(sw * sh * 4, dtype=np.float32)
    image.pixels.foreach_get(canonical)
    width, height = int(cache['width']), int(cache['height'])
    curve = np.asarray(cache['curve_convex_data']['tangent_normals'], dtype=np.float32)
    source = h._legacy_source_tangent.get((obj.as_pointer(), width, height))
    if source is None:
        source = cache['anatomy_cache']['source_tangent_normals']
    source = np.asarray(source, dtype=np.float32)
    if obj.get("nose_normal_shadow_atlas_active",False):
        curve=np.asarray(cache["anatomy_cache"]["corrected_tangent_normals"],dtype=np.float32)
    raw = np.asarray(cache['anatomy_cache']['source_tangent_normals'], dtype=np.float32)
    groom = compose.groom_field(h, obj, cache['surface_data'], width, height, settings)
    depth = h._normal_detail_depth_factor(settings, image)
    absolute = str(image.get(h.NORMAL_DETAIL_SURFACE_TRANSFORM_KEY, '')) == 'GFN_SOURCE_TANGENT'
    influence = float(settings.groom_influence)
    metadata = surface_reference.prepare(context, obj, cache)
    raster = _raster_setup(metadata, resolution)
    direct_canvas=(sw==resolution and sh==resolution)
    if not direct_canvas:
        return _resampled_composed_normals(h,context,obj,cache,metadata,sw,sh,resolution)
    # Match live_compose even when an engine caller supplies an unmarked
    # sdf_cache_for_source level instead of the resident wrapper cache.
    mesh_source = bool(h._universal.is_universal(obj))
    correction = (surface_reference.correction_quaternions_numpy(metadata, raw, curve)
                  if mesh_source else None)
    # Once the active paint session rebases the auxiliary map into canonical
    # RGB, the saved object owns that result. Do not blend the same layer a
    # second time during a later export or when reopening the file.
    aux_factor=(float(getattr(settings,'aux_normal_blend',0.))
                if getattr(settings,'aux_normal_image',None) is not None
                and not bool(obj.get('nose_normal_auxiliary_baked',False)) else 0.)
    aux_field=(auxiliary.get_field_numpy(h,context,obj,cache,resolution,resolution)
               if aux_factor>0. else None)
    output = np.empty((resolution, resolution, 3), dtype=np.float32)
    # Limit temporary vector arrays for 4K/8K exports instead of allocating
    # multiple complete double-precision normal atlases simultaneously.
    rows = max(1, min(64, 131072 // resolution))
    for y0 in range(0, resolution, rows):
        y1 = min(y0 + rows, resolution)
        triangle, barycentric, uv = _padded_surface_rows(raster, resolution, y0, y1,
            conservative=bool(obj.get("nose_normal_shadow_atlas_active",False)))
        frames, exact, _donors = surface_reference.exact_surface_numpy(
            metadata, triangle, barycentric, uv)
        detail=canonical.reshape(sh,sw,4)[y0:y1,:,:3].reshape(-1,3)*2.-1.
        source_object = surface_reference.sample_reference_object_numpy(
            source, uv, triangle, metadata, fallback_source=exact)
        if mesh_source:
            curve_object = surface_reference.corrected_surface_normals_numpy(
                metadata, triangle, barycentric, exact, correction)
        else:
            curve_object = surface_reference.sample_reference_object_numpy(
                curve, uv, triangle, metadata, fallback_source=exact)
        source_rows = np.einsum('nij,nj->ni', frames, source_object)
        curve_rows = np.einsum('nij,nj->ni', frames, curve_object)
        groom_rows = surface_reference.sample_reference_vector_numpy(groom, uv, triangle, metadata)
        groom_rows[:,:3] = np.einsum('nij,nj->ni', frames, groom_rows[:,:3])
        result = compose.reference_compose(
            detail.reshape(-1,3), curve_rows, source_rows, depth_factor=depth,
            absolute_canvas=absolute, groom_local=groom_rows if influence > 0. else None,
            influence=influence)
        if aux_field is not None:
            imported_object=aux_field[y0*resolution:y1*resolution]
            # The cached auxiliary field is object-space.  The composed result
            # is tangent-space, so transport imported vectors through the
            # owning triangle frame before blending; mixing RGB spaces directly
            # creates large CPU/export versus GPU preview disagreements.
            imported=np.einsum('nij,nj->ni',frames,imported_object[:,:3])
            imported=np.column_stack((imported,imported_object[:,3]))
            result=auxiliary.blend_numpy(result,imported,aux_factor)
        result[triangle < 0] = (0.,0.,1.)
        output[y0:y1] = result.reshape(y1-y0,resolution,3)
    return output.reshape(-1, 3)


def _resampled_composed_normals(h,context,obj,cache,metadata,sw,sh,resolution):
    """Compose at canvas centres, then resample vectors in object space.

    This is the CPU counterpart to the live canonical object-normal prepass.
    Source/curve/groom/depth/absolute semantics use the unchanged exact-size
    compositor above; only the resulting complete normal is interpolated.
    """
    if sw!=sh:
        raise ValueError('Canonical normal canvas must be square for exact UV export.')
    canonical_tangent=composed_normals(h,context,obj,cache,sw)
    canonical_geometry=np.zeros((sw*sh,1),dtype=np.float32)
    canonical_object=np.zeros((sw*sh,3),dtype=np.float32)
    canonical_raster=_raster_setup(metadata,sw)
    rows=max(1,min(64,131072//sw))
    for y0 in range(0,sh,rows):
        y1=min(y0+rows,sh)
        triangle,bary,uv=_padded_surface_rows(canonical_raster,sw,y0,y1,
            conservative=bool(obj.get("nose_normal_shadow_atlas_active",False)))
        frames,_,_=surface_reference.exact_surface_numpy(metadata,triangle,bary,uv)
        canonical_geometry[y0*sw:y1*sw,0]=triangle+1
        canonical_object[y0*sw:y1*sw]=np.einsum('ni,nij->nj',
            canonical_tangent[y0*sw:y1*sw],frames)
    raster=_raster_setup(metadata,resolution)
    output=np.empty((resolution*resolution,3),dtype=np.float32)
    rows=max(1,min(64,131072//resolution))
    for y0 in range(0,resolution,rows):
        y1=min(y0+rows,resolution)
        triangle,bary,uv,gutter=_padded_surface_rows(
            raster,resolution,y0,y1,return_gutter=True,
            conservative=bool(obj.get("nose_normal_shadow_atlas_active",False)))
        frames,raw,_=surface_reference.exact_surface_numpy(metadata,triangle,bary,uv)
        # Padded rows already carry clamped surface barycentrics. Reconstruct
        # their owned UV before querying the differently sized normal canvas;
        # a small output gutter may otherwise be far outside canvas coverage.
        sample_uv=surface_reference.owned_sample_uv_numpy(
            metadata,uv,triangle,gutter,bary)
        object_normal=surface_reference.sample_object_normal_numpy(
            canonical_object,canonical_geometry,sample_uv,triangle,metadata,
            width=sw,height=sh,fallback=raw)
        result=np.einsum('nij,nj->ni',frames,object_normal)
        result[triangle<0]=(0.,0.,1.)
        output[y0*resolution:y1*resolution]=result
    return output


def _native_composed_normals(h, context, obj, cache, resolution):
    """Return decoded Nx3 normals; caller synchronizes pending GPU strokes first."""
    resolution = int(resolution)
    if resolution < 1:
        raise ValueError('法线导出分辨率必须为正整数。')
    if obj is None or cache.get('object_name') != obj.name:
        raise ValueError('法线导出的预览缓存与目标模型不匹配。')
    settings = context.scene.nose_toon_normal_settings
    image = bpy.data.images.get(h.NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    if image is None:
        image = h.ensure_normal_detail_normal_image(settings, context=context)
    sw, sh = map(int, image.size)
    canonical = np.empty(sw * sh * 4, dtype=np.float32)
    image.pixels.foreach_get(canonical)
    width, height = int(cache['width']), int(cache['height'])
    curve = np.asarray(cache['curve_convex_data']['tangent_normals'], dtype=np.float32)
    source = h._legacy_source_tangent.get((obj.as_pointer(), width, height))
    if source is None:
        source = cache['anatomy_cache']['source_tangent_normals']
    source = np.asarray(source, dtype=np.float32)
    if obj.get("nose_normal_shadow_atlas_active",False):
        curve=np.asarray(cache["anatomy_cache"]["corrected_tangent_normals"],dtype=np.float32)
    groom = compose.groom_field(h, obj, cache['surface_data'], width, height, settings)
    depth = h._normal_detail_depth_factor(settings, image)
    absolute = str(image.get(h.NORMAL_DETAIL_SURFACE_TRANSFORM_KEY, '')) == 'GFN_SOURCE_TANGENT'
    influence = float(settings.groom_influence)
    output = np.empty((resolution, resolution, 3), dtype=np.float32)
    # Limit temporary vector arrays for 4K/8K exports instead of allocating
    # multiple complete double-precision normal atlases simultaneously.
    rows = max(1, min(64, 131072 // resolution))
    for y0 in range(0, resolution, rows):
        y1 = min(y0 + rows, resolution)
        detail = _sample_rows(canonical, sw, sh, resolution, y0, y1)[..., :3] * 2. - 1.
        curve_rows = _sample_rows(curve, width, height, resolution, y0, y1)
        source_rows = _sample_rows(source, width, height, resolution, y0, y1)
        groom_rows = _sample_rows(groom, width, height, resolution, y0, y1)
        output[y0:y1] = compose.reference_compose(
            detail, curve_rows, source_rows, depth_factor=depth,
            absolute_canvas=absolute, groom_local=groom_rows if influence > 0. else None,
            influence=influence)
    return output.reshape(-1, 3)
