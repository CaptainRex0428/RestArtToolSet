"""Transactional, undoable face initialization on the active paint canvas."""
import time
import bpy
import numpy as np
from . import nose_toon_normal_baker_face_initialize as generator
from . import nose_toon_normal_baker_gpu_paint as paint
from . import nose_toon_normal_baker_gpu_sdf as sdf
from . import nose_toon_normal_baker_live_compose as compose
from . import nose_toon_normal_baker_surface_reference as surface
from . import nose_toon_normal_baker_undo as undo

HOST = None
_SHADERS = {}


def active(context):
    op = HOST._active_normal_detail_paint_operator(context.window) if HOST else None
    obj = getattr(op, '_obj', None)
    if (op is None or obj is None or not getattr(op, '_workspace_ready', False)
            or getattr(op, '_finish_completed', False)
            or str(obj.get('nose_normal_target_kind', 'FACE')) != 'FACE'):
        return None
    return op


def _shader(session, exact):
    key = (id(session.gpu_module), exact)
    if key in _SHADERS:
        return _SHADERS[key]
    names = ['canonical_texture', 'generated_texture', 'freeze_texture',
             'source_reference', 'inverse_reference', 'previous_base']
    constants = [('IVEC2', 'image_size'),
                 ('INT', 'stage'), ('INT', 'absolute_canvas'), ('FLOAT', 'depth'),
                 ('INT', 'freeze_enabled')]
    source = compose._SOURCE.split('void main()')[0]
    if exact:
        names += ['surface_geometry', 'surface_triangles', 'surface_reference_owners',
                  'surface_corner_groups', 'surface_source_correction']
        constants += [('IVEC2', 'surface_size'), ('INT', 'surface_table_width'),
                      ('IVEC2', 'surface_reference_size'), ('INT', 'surface_group_table_width'),
                      ('INT', 'surface_correction_width'), ('INT', 'geometry_source')]
        source += surface.GLSL_SOURCE + surface.CORRECTION_GLSL_SOURCE
        obtain = '''ivec2 donor;bool valid=exact_surface(uv,frame,raw,donor);
        base=geometry_source!=0?corrected_surface_normal(uv,surface_source_correction):sample_reference_object(source_reference,uv);
        base=transpose(frame)*base;
        original=transpose(frame)*sample_reference_object(inverse_reference,uv);'''
    else:
        names += ['tangent_texture', 'bitangent_texture', 'normal_texture']
        constants += [('IVEC2', 'reference_size')]
        obtain = '''vec4 tangent=sample_field(tangent_texture,reference_size,uv);
        bool valid=tangent.a>.5;
        frame=mat3(tangent.xyz,sample_field(bitangent_texture,reference_size,uv).xyz,sample_field(normal_texture,reference_size,uv).xyz);
        base=sample_field(source_reference,reference_size,uv).xyz;
        original=sample_field(inverse_reference,reference_size,uv).xyz;
        raw=safe_normalize(frame*base);'''
    source += '''void main(){
        ivec2 p=ivec2(gl_GlobalInvocationID.xy);if(any(greaterThanEqual(p,image_size)))return;
        vec2 uv=(vec2(p)+.5)/vec2(image_size);mat3 frame;vec3 raw,base,original;
        ''' + obtain + '''
        if(stage==0){imageStore(target_image,p,vec4(raw,valid?1.:0.));return;}
        vec4 before=texelFetch(canonical_texture,p,0),target=texelFetch(generated_texture,p,0);
        vec4 untouched=stage==2?texelFetch(previous_base,p,0):before;
        float protection=freeze_enabled!=0?clamp(texelFetch(freeze_texture,p,0).r,0.,1.):0.;
        if(!valid||target.a<=0.||protection>=1.){imageStore(target_image,p,untouched);return;}
        vec3 desired=target.xyz;
        vec3 detail=inverse_rnm(base,safe_normalize(transpose(frame)*desired));
        if(absolute_canvas!=0)detail=rnm(original,detail);
        detail=safe_normalize(vec3(detail.xy/depth,detail.z));
        detail=safe_normalize(mix(detail,before.rgb*2.-1.,protection));
        vec4 result=vec4(detail*.5+.5,before.a);
        if(stage==2&&all(equal(floatBitsToUint(result),floatBitsToUint(before))))result=untouched;
        imageStore(target_image,p,result);
    }'''
    shader = sdf._create_shader(session.gpu_module, local_group_size=(8,8,1),
        samplers=tuple((i,'FLOAT_2D',name) for i,name in enumerate(names)),
        images=((0,'RGBA32F','FLOAT_2D','target_image'),), constants=tuple(constants), source=source)
    _SHADERS[key] = shader
    return shader


def _dispatch(op, shadow, generated, target, stage, depth, exact_reference=None, *, ignore_freeze=False):
    session=op._gpu_session
    exact=getattr(shadow,'surface',None) is not None
    if exact:
        shadow.source_correction.update(shadow.raw_texture,shadow.source_tangent_texture)
    shader=_shader(session,exact);shader.bind()
    for name,texture in (('canonical_texture',session.canonical_texture),
            ('generated_texture',generated),('freeze_texture',session.freeze_texture),
            ('source_reference',shadow.source_tangent_texture),('inverse_reference',shadow.inverse_reference),
            ('previous_base',session.base_texture)):
        shader.uniform_sampler(name,texture)
    if exact:
        (exact_reference or shadow.surface).bind(shader)
        shadow.source_correction.bind(shader,'surface_source_correction')
        shader.uniform_int('geometry_source',int(shadow.geometry_source))
    else:
        for name in ('tangent_texture','bitangent_texture','normal_texture'):
            shader.uniform_sampler(name,getattr(shadow,name))
        shader.uniform_int('reference_size',tuple(getattr(shadow,'reference_size',(shadow.width,shadow.height))))
    shader.uniform_int('image_size',(session.width,session.height))
    shader.uniform_int('stage',stage)
    shader.uniform_int('absolute_canvas',int(shadow.absolute_canvas))
    shader.uniform_int('freeze_enabled',int(op._freeze_enabled and not ignore_freeze))
    shader.uniform_float('depth',depth)
    shader.image('target_image',target)
    session.gpu_module.compute.dispatch(shader,(session.width+7)//8,(session.height+7)//8,1)


def _surface_samples(reference, geometry, start, end, width, height):
    """Use the shader's exact owner and gutter barycentrics, never UV neighbours."""
    data=geometry[start:end];metadata=reference.metadata
    triangles=data[:,0].astype(np.int32)-1;valid=triangles>=0;safe=np.maximum(triangles,0)
    pixels=np.arange(start,end,dtype=np.int64)
    uv=np.column_stack(((pixels%width+.5)/width,(pixels//width+.5)/height)).astype(np.float32)
    triangle_uv=np.asarray(metadata['uv'],dtype=np.float32)[safe]
    a=triangle_uv[:,0];e1=triangle_uv[:,1]-a;e2=triangle_uv[:,2]-a;d=uv-a
    determinant=e1[:,0]*e2[:,1]-e1[:,1]*e2[:,0]
    safe_det=np.where(np.abs(determinant)>1.e-20,determinant,1.)
    w1=(d[:,0]*e2[:,1]-d[:,1]*e2[:,0])/safe_det
    w2=(e1[:,0]*d[:,1]-e1[:,1]*d[:,0])/safe_det
    weights=np.column_stack((1.-w1-w2,w1,w2))
    degenerate=np.abs(determinant)<=1.e-20
    weights[degenerate]=np.column_stack((data[:,1],data[:,2],1.-data[:,1]-data[:,2]))[degenerate]
    gutter=data[:,1]<-.5
    weights[gutter]=np.maximum(weights[gutter],0.)
    weights[gutter]/=np.maximum(np.sum(weights[gutter],axis=1,keepdims=True),1.e-12)
    corners=metadata['positions'][metadata['vertices'][safe]]
    positions=np.sum(corners*weights[:,:,None],axis=1)
    return positions,valid,uv,triangles,weights


def _positions_for_chunk(reference, geometry, start, end, width, height):
    return _surface_samples(reference,geometry,start,end,width,height)[:2]


def _generate_gpu(context, op, resolved):
    """Generate the v0.11.93 ordinary face field without independent eye modes."""
    session=op._gpu_session
    HOST._live_shadow.update(HOST,context,op,interactive=False)
    shadow=getattr(op,'_live_shadow_sessions',{}).get('full',getattr(op,'_live_shadow_session',None))
    if shadow is None:
        raise RuntimeError('请等待脸部阴影预览准备完成后重试')
    exact_reference=None;geometry=None
    try:
        if getattr(shadow,'surface',None) is not None:
            # Keep the same per-texel tangent frame as painting and export.
            exact_reference=surface.build(HOST,context,op._obj,session.gpu_module,
                shadow.structure.cache,session.width,session.height)
            geometry=np.asarray(exact_reference.geometry_texture.read(),dtype=np.float32).reshape(-1,4).copy()
            positions=None
        else:
            positions=np.asarray(op._global_surface_positions,dtype=np.float32).reshape(-1,4)
            if len(positions)!=session.width*session.height:
                raise RuntimeError('脸部表面与绘制画布尺寸不一致，请重新进入细修')
        depth=float(HOST._normal_detail_depth_factor(context.scene.nose_toon_normal_settings,op._normal_image))
        if depth<=1.e-6:
            raise RuntimeError('法线细修深度为零，请先提高深度再生成基础法线')
        texture=paint._texture(session.gpu_module,session.width,session.height,'RGBA32F')
        _dispatch(op,shadow,session.canonical_texture,texture,0,depth,exact_reference)
        values=np.asarray(texture.read(),dtype=np.float32).reshape(-1,4).copy()
        affected=0
        for start in range(0,len(values),65536):
            end=min(start+65536,len(values));chunk=values[start:end]
            if exact_reference is not None:
                points,covered,_uv,triangle_indices,barycentric=_surface_samples(
                    exact_reference,geometry,start,end,session.width,session.height)
            else:
                points=positions[start:end,:3];covered=positions[start:end,3]>.5
                triangle_indices=barycentric=None
            result=generator.generate(points,chunk[:,:3],
                (chunk[:,3]>.5)&covered,resolved['frame'],resolved.get('landmarks'),
                front_surface=resolved.get('front_surface'),
                triangle_indices=triangle_indices,barycentric=barycentric)
            chunk[:,:3]=result['normals'];chunk[:,3]=result['weight']
            affected+=int(np.count_nonzero(chunk[:,3]>0.))
        if not affected:
            raise RuntimeError('没有检测到可初始化的脸部区域，请先校准脸部')
        generated=paint._texture(session.gpu_module,session.width,session.height,'RGBA32F',values.reshape(-1))
        _dispatch(op,shadow,generated,texture,1,depth,exact_reference)
        base=paint._texture(session.gpu_module,session.width,session.height,'RGBA32F')
        _dispatch(op,shadow,generated,base,2,depth,exact_reference)
        # Complete staging before any visible canvas or undo entry is mutated.
        undo.tiles._complete(session)
        return texture,base,{'face_pixels':affected}
    finally:
        if exact_reference is not None:
            exact_reference.close()



def _sample_canvas_numpy(values, uv, width, height):
    """Match the renderer's bilinear canonical sampling, including island edges."""
    values=np.asarray(values).reshape(height*width,-1)
    p=np.clip(uv*np.asarray((width,height))-.5,(0,0),(width-1,height-1))
    a=np.floor(p).astype(np.int32);b=np.minimum(a+1,(width-1,height-1));f=p-a
    lower=values[a[:,1]*width+a[:,0]]*(1.-f[:,:1])+values[a[:,1]*width+b[:,0]]*f[:,:1]
    upper=values[b[:,1]*width+a[:,0]]*(1.-f[:,:1])+values[b[:,1]*width+b[:,0]]*f[:,:1]
    return lower*(1.-f[:,1:])+upper*f[:,1:]


def diagnose(context, op=None, *, max_samples=131072, include_arrays=False,
             evaluation_size=None):
    """Read-only independent verification immediately after initialization.

    Reconstruct source-composed normals in object and world space using the
    CPU surface evaluator, not the inverse-writing shader. Curve and grooming
    contributions intentionally remain separate: this operation replaces the
    foundation beneath them, and must never cancel those editable layers.
    Uncovered and protected samples are reported but excluded from target
    comparison; call before additional paint strokes for meaningful errors.
    evaluation_size defaults to canvas resolution (exact inverse check). Use
    twice that size to expose cross-texel/UV-island interpolation errors, or
    the current shadow size to evaluate exactly its canonical sampling grid.
    """
    op=op or active(context)
    if op is None or getattr(op,'_gpu_session',None) is None:
        raise RuntimeError('验证需要正在运行的 GPU 脸部细修会话')
    session=op._gpu_session
    shadow=getattr(op,'_live_shadow_sessions',{}).get('full',getattr(op,'_live_shadow_session',None))
    if shadow is None or getattr(shadow,'surface',None) is None:
        raise RuntimeError('该诊断需要精确表面预览')
    resolved=generator.resolve_face(op._obj)
    width=int(evaluation_size or session.width);height=int(evaluation_size or session.height)
    ref=surface.build(HOST,context,op._obj,session.gpu_module,shadow.structure.cache,width,height)
    canvas_ref=ref if (width,height)==(session.width,session.height) else ref.resized(session.width,session.height)
    try:
        canvas_geometry=np.asarray(canvas_ref.geometry_texture.read(),dtype=np.float32).reshape(-1,4).copy()
        geometry=np.asarray(ref.geometry_texture.read(),dtype=np.float32).reshape(-1,4).copy()
        canonical=np.asarray(session.canonical_texture.read(),dtype=np.float32).reshape(-1,4).copy()
        freeze=np.asarray(session.freeze_texture.read(),dtype=np.float32).reshape(-1).copy()
        reference=np.asarray(shadow.source_tangent_texture.read(),dtype=np.float32).reshape(-1,4).copy()
        original=np.asarray(shadow.inverse_reference.read(),dtype=np.float32).reshape(-1,4).copy()
        shadow.source_correction.update(shadow.raw_texture,shadow.source_tangent_texture)
        quaternions=np.asarray(shadow.source_correction.texture.read(),dtype=np.float32).reshape(-1,4).copy()
        metadata=ref.metadata;table=metadata['table'].reshape(-1,7,4)
        depth=float(HOST._normal_detail_depth_factor(context.scene.nose_toon_normal_settings,op._normal_image))
        canonical_object=None
        if (width,height)!=(session.width,session.height):
            # The live prepass composes every canvas texel in its own TBN;
            # resolution changes interpolate complete object normals, never
            # frame-dependent RNM residuals against a different source normal.
            canonical_object=np.empty((len(canonical),3),dtype=np.float32)
            for cs in range(0,len(canonical),65536):
                ce=min(cs+65536,len(canonical))
                _,cv,cu,ct,cb=_surface_samples(canvas_ref,canvas_geometry,cs,ce,
                    session.width,session.height)
                cf,cr,_=surface.exact_surface_numpy(metadata,ct,cb,cu)
                if shadow.geometry_source:
                    source_obj=surface.corrected_surface_normals_numpy(metadata,ct,cb,cr,quaternions)
                else:
                    source_obj=surface.sample_reference_object_numpy(reference,cu,ct,metadata,fallback_source=cr)
                inverse_obj=surface.sample_reference_object_numpy(original,cu,ct,metadata,fallback_source=cr)
                source_tan=np.einsum('nij,nj->ni',cf,source_obj)
                inverse_tan=np.einsum('nij,nj->ni',cf,inverse_obj)
                composed=compose.reference_compose(canonical[cs:ce,:3]*2.-1.,source_tan,inverse_tan,
                    depth_factor=depth,absolute_canvas=bool(shadow.absolute_canvas))
                canonical_object[cs:ce]=compose._normalize(np.einsum('ni,nij->nj',composed,cf))
        matrix=np.asarray(op._obj.matrix_world.to_3x3(),dtype=np.float64)
        normal_matrix=np.linalg.inv(matrix).T
        stride=max(1,int(np.ceil(len(geometry)/max(1,int(max_samples)))))
        errors=[];world_errors=[];records=[];array_chunks=[]
        interior_errors=[];gutter_errors=[]
        support_errors={key:[] for key in ('same_triangle','same_chart_only','absent')}
        support_interior_errors={key:[] for key in support_errors}
        canvas_owners=canvas_geometry[:,0].astype(np.int32)-1
        charts=np.asarray(metadata['charts'])
        covered_count=protected_count=0
        for start in range(0,len(geometry),65536):
            end=min(start+65536,len(geometry))
            points,valid,uv,tri,bary=_surface_samples(ref,geometry,start,end,width,height)
            ids=np.arange(start,end,dtype=np.int64);select=(ids%stride==0)&valid
            if not np.any(select):continue
            ids=ids[select];points=points[select];uv=uv[select];tri=tri[select];bary=bary[select]
            is_gutter=geometry[start:end,1][select]<-.5
            # Record how much real canonical coverage this query can use.
            # A sub-texel island may own no canvas tap despite being visible
            # in the finer evaluation raster; keep that separate from valid
            # interpolation and retain every sample in the global report.
            cp=np.clip(uv*np.asarray((session.width,session.height))-.5,
                (0,0),(session.width-1,session.height-1))
            ca=np.floor(cp).astype(np.int32)
            cb=np.minimum(ca+1,(session.width-1,session.height-1));cf=cp-ca
            triangle_weight=np.zeros(len(uv));chart_support=np.zeros(len(uv),dtype=bool)
            for sy,sx in ((0,0),(0,1),(1,0),(1,1)):
                cx=ca[:,0]if sx==0 else cb[:,0];cy=ca[:,1]if sy==0 else cb[:,1]
                owner=canvas_owners[cy*session.width+cx]
                wt=(1.-cf[:,0]if sx==0 else cf[:,0])*(1.-cf[:,1]if sy==0 else cf[:,1])
                triangle_weight+=(owner==tri)*wt
                chart_support|=(owner>=0)&(charts[np.maximum(owner,0)]==charts[tri])
            tap_support=np.where(triangle_weight>1.e-8,0,np.where(chart_support,1,2))
            frames=table[tri,:3,:3].astype(np.float64)
            raw=compose._normalize(np.sum(table[tri,3:6,:3]*bary[:,:,None],axis=1))
            target=generator.generate(points,raw,np.ones(len(ids),dtype=bool),resolved['frame'],
                resolved.get('landmarks'),front_surface=resolved.get('front_surface'),
                triangle_indices=tri,barycentric=bary)
            if shadow.geometry_source:
                source_object=surface.corrected_surface_normals_numpy(metadata,tri,bary,raw,quaternions)
            else:
                source_object=surface.sample_reference_object_numpy(reference,uv,tri,metadata,fallback_source=raw)
            original_object=surface.sample_reference_object_numpy(original,uv,tri,metadata,fallback_source=raw)
            source_tangent=np.einsum('nij,nj->ni',frames,source_object)
            original_tangent=np.einsum('nij,nj->ni',frames,original_object)
            protection=_sample_canvas_numpy(freeze,uv,session.width,session.height)[:,0]
            if canonical_object is None:
                composed=compose.reference_compose(canonical[ids,:3]*2.-1.,source_tangent,original_tangent,
                    depth_factor=depth,absolute_canvas=bool(shadow.absolute_canvas))
                actual=compose._normalize(np.einsum('ni,nij->nj',composed,frames))
            else:
                sample_uv=surface.owned_sample_uv_numpy(metadata,uv,tri,is_gutter,bary)
                actual=surface.sample_object_normal_numpy(canonical_object,canvas_geometry,sample_uv,tri,metadata,
                    width=session.width,height=session.height,fallback=raw)
            expected=compose._normalize(target['normals'])
            selected=target['weight']>1.e-6
            covered_count+=int(selected.sum())
            if op._freeze_enabled:
                protected_count+=int(np.count_nonzero(selected&(protection>1.e-6)))
                selected &= protection<=1.e-6
            if not np.any(selected):continue
            dot=np.clip(np.sum(actual*expected,axis=1),-1.,1.)
            angle=np.degrees(np.arccos(dot))
            world_actual=compose._normalize(actual@normal_matrix.T)
            world_expected=compose._normalize(expected@normal_matrix.T)
            world_angle=np.degrees(np.arccos(np.clip(np.sum(world_actual*world_expected,axis=1),-1.,1.)))
            errors.append(angle[selected]);world_errors.append(world_angle[selected])
            interior_errors.append(angle[selected&(~is_gutter)])
            gutter_errors.append(angle[selected&is_gutter])
            for index,key in enumerate(support_errors):
                support_errors[key].append(angle[selected&(tap_support==index)])
                support_interior_errors[key].append(angle[selected&(~is_gutter)&(tap_support==index)])
            candidates=np.flatnonzero(selected)
            worst=candidates[np.argsort(angle[candidates])[-8:]]
            records.extend(dict(pixel=int(ids[i]),uv=uv[i].tolist(),triangle=int(tri[i]),
                chart=int(metadata['charts'][tri[i]]),weight=float(target['weight'][i]),
                gutter=bool(is_gutter[i]),
                canonical_tap_support=tuple(support_errors)[int(tap_support[i])],
                object_degrees=float(angle[i]),world_degrees=float(world_angle[i]),
                actual=actual[i].tolist(),expected=expected[i].tolist())for i in worst)
            if include_arrays:
                array_chunks.append((ids[selected],actual[selected],expected[selected],angle[selected]))
        e=np.concatenate(errors)if errors else np.empty(0)
        w=np.concatenate(world_errors)if world_errors else np.empty(0)
        def subset_report(chunks):
            values=np.concatenate(chunks) if chunks else np.empty(0)
            return dict(samples=int(len(values)),
                object_max_degrees=float(values.max())if len(values)else None,
                object_p99_degrees=float(np.percentile(values,99))if len(values)else None,
                above_one_degree=int(np.count_nonzero(values>1.)))
        result=dict(samples=int(len(e)),influenced_samples=covered_count,protected_samples=protected_count,
            object_max_degrees=float(e.max())if len(e)else None,
            object_p99_degrees=float(np.percentile(e,99))if len(e)else None,
            world_max_degrees=float(w.max())if len(w)else None,
            above_one_degree=int(np.count_nonzero(e>1.)),
            depth_factor=depth,absolute_canvas=bool(shadow.absolute_canvas),
            evaluation_size=(width,height),canvas_size=(session.width,session.height),
            worst=sorted(records,key=lambda item:item['object_degrees'],reverse=True)[:24])
        result['surface_interior']=subset_report(interior_errors)
        result['padding_gutter']=subset_report(gutter_errors)
        result['canonical_tap_support']={key:subset_report(values)
            for key,values in support_errors.items()}
        result['surface_interior_tap_support']={key:subset_report(values)
            for key,values in support_interior_errors.items()}
        if include_arrays and array_chunks:
            result['arrays']={key:np.concatenate([chunk[i]for chunk in array_chunks])
                for i,key in enumerate(('pixel','actual_object','expected_object','object_degrees'))}
        return result
    finally:
        if canvas_ref is not ref:canvas_ref.close()
        ref.close()


def _refresh(context, op):
    session=op._gpu_session
    bounds=(0,0,session.width,session.height)
    session._copy(session.canonical_texture,session.display_texture,bounds,shader_name='display_copy',label='face_initialize_display')
    session.dirty_bounds=bounds;op._gpu_dirty_bounds=bounds
    context.scene['nose_normal_detail_revision']=int(context.scene.get('nose_normal_detail_revision',0))+1
    HOST._single_view._queue_display_bounds(op,bounds)
    op._gpu_sdf_preview_pending=True;op._active_height_mask_cache=None
    op._service_gpu_sdf_preview(context,force=True)
    op._flush_gpu_preview(context,force=True)
    HOST.tag_normal_detail_workspace_redraw(context.window)


def finish_pending_interaction(context, op):
    """Commit accepted paint before an explicit regeneration command.

    A new button press may follow a release consumed by another window.
    Do not synthesize a final stamp at the button's screen coordinates.
    """
    groom=getattr(HOST._groom, '_ACTIVE', None)
    grooming=bool(groom is not None and getattr(groom, '_stroke', False)
                  and getattr(groom, '_obj', None)==op._obj)
    painting=bool(getattr(op, '_stroke_active', False))
    if not (painting or grooming):
        return
    if grooming:
        HOST._groom._changed(context, groom._obj)
        HOST.schedule_sdf_preview_refresh(context.scene, interactive=False)
    if getattr(op, '_runtime_backend', '')=='GPU_COMPUTE':
        op._service_gpu_sdf_preview(context, force=True)
        op._flush_gpu_preview(context, force=True)
    # Preserve the preceding brush operation as its own undo entry.
    undo._commit(op)
    undo._reset_stroke(op)


def execute(context):
    op=active(context)
    if op is None:
        raise RuntimeError('请先开始脸部法线细修')
    if op._curve_edit_active(context):
        raise RuntimeError('请先结束当前曲线编辑')
    if getattr(op,'_runtime_backend','')!='GPU_COMPUTE' or op._gpu_session is None:
        raise RuntimeError('生成二次元基础法线需要 GPU Compute 绘制会话')
    finish_pending_interaction(context, op)
    started=time.perf_counter();resolved=generator.resolve_face(op._obj)
    staged,base,diagnostics=_generate_gpu(context,op,resolved)
    undo._commit(op);undo._reset_stroke(op);undo._begin(op,'paint')
    journal=undo._journal(op);pending=journal['pending']
    previous=op._gpu_session.canonical_texture,op._gpu_session.base_texture
    try:
        op._gpu_session.canonical_texture=staged;op._gpu_session.base_texture=base
        op._gpu_session.canonical_update_count+=1
        _refresh(context,op)
        journal['changed']=True;undo._commit(op)
    except Exception:
        # Restore ownership independently of refresh/renderer availability.
        # A broken redraw must never leave a failed button's pixels committed.
        op._gpu_session.canonical_texture,op._gpu_session.base_texture=previous
        try:
            _refresh(context,op)
        except Exception:
            pass
        finally:
            undo._release(pending);journal['pending']=None;journal['changed']=False
            undo._status(op,journal)
        raise
    diagnostics['seconds']=time.perf_counter()-started
    context.scene['nose_normal_face_initialize_status']='基础法线已生成 · Ctrl Z 撤销'
    return diagnostics


class NOSE_NORMAL_OT_generate_toon_base(bpy.types.Operator):
    bl_idname='nose_normal.generate_toon_base'
    bl_label='生成二次元基础法线'
    bl_description='根据脸部结构生成柔和的二次元基础法线；替换脸部细修内容，可用 Ctrl Z 完整撤销'
    bl_options={'REGISTER'}

    @classmethod
    def poll(cls, context):
        return active(context) is not None

    def execute(self, context):
        try:
            execute(context)
        except Exception as exc:
            self.report({'ERROR'},str(exc));return {'CANCELLED'}
        self.report({'INFO'},'已生成二次元基础法线，可用 Ctrl Z 撤销')
        return {'FINISHED'}


CLASSES=(NOSE_NORMAL_OT_generate_toon_base,)


def install(host):
    global HOST
    HOST=host
