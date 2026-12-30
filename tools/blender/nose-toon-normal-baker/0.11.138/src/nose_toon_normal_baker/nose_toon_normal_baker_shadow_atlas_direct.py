"""Image-only atlas correspondence. No source mesh, UV, file or model template.

The detector uses persistent components, temporal shadow contours and isolated
eyelid strokes. Its confidence is evidence quality, not a claim of semantic
recognition of arbitrary artwork. Ambiguous inputs require manual anchors.
"""
import numpy as np

NAMES = ('left_eye', 'right_eye', 'nose', 'mouth')


def _components(mask, minimum=3):
    h,w=mask.shape; seen=np.zeros((h,w),bool); result=[]
    for y,x in zip(*np.where(mask)):
        if seen[y,x]: continue
        stack=[(int(y),int(x))]; seen[y,x]=True; points=[]
        while stack:
            yy,xx=stack.pop(); points.append((yy,xx))
            for a,b in ((yy-1,xx),(yy+1,xx),(yy,xx-1),(yy,xx+1)):
                if 0<=a<h and 0<=b<w and mask[a,b] and not seen[a,b]:
                    seen[a,b]=True; stack.append((a,b))
        if len(points)>=minimum: result.append(np.asarray(points,np.int32))
    return sorted(result,key=len,reverse=True)


def _smooth(a,radius):
    radius=max(1,int(radius))
    return np.convolve(np.pad(a,(radius,radius),mode='edge'),np.ones(2*radius+1)/(2*radius+1),mode='valid')


def analyze(images, options=None):
    options=options or {}
    a=np.asarray(images,np.float32)
    if a.ndim!=3 or len(a)<3 or not np.isfinite(a).all():
        raise ValueError('需要至少三张同布局的有效灰度阴影图')
    original_h,original_w=a.shape[1:]
    step=max(1,int(np.ceil(max(original_h,original_w)/384)))
    pad_h=(-original_h)%step;pad_w=(-original_w)%step
    small=np.pad(a,((0,0),(0,pad_h),(0,pad_w)),mode='edge')
    a=small.reshape(len(a),small.shape[1]//step,step,small.shape[2]//step,step).mean(axis=(2,4)); n,h,w=a.shape
    # The initial front-light image supplies stable disconnected lower-face
    # contour and paired peripheral features; rectangles are rejected by shape.
    initial=_components(a[0]<.3)
    shells=[]
    for c in initial:
        lo=c.min(0); hi=c.max(0); size=hi-lo+1
        fill=len(c)/np.prod(size)
        if size[1]>size[0]*1.6 and size[1]>w*.25 and fill<.8 and lo.min()>0 and hi[0]<h-1 and hi[1]<w-1:
            shells.append(c)
    if not shells:
        raise ValueError('无法从图集识别独立脸部轮廓；请检查图集布局，或使用明确的脸部区域图集')
    shell=max(shells,key=len); slo=shell.min(0); shi=shell.max(0)
    cx=(float(slo[1])+float(shi[1]))*.5
    half=(shi[1]-slo[1])*.5
    # Grow only the component overlapping the initial jaw shell, before later
    # frames can connect unrelated black rectangles to the head.
    seeds=np.zeros((h,w),bool);seeds[tuple(shell.T)]=True
    envelope=seeds.copy(); frame_components=[]; outer_boundaries=[]
    envelope_stop=max(2,int(np.ceil(n*.68)))
    for fi,frame in enumerate(a[1:max(n-1,envelope_stop)],1):
        cs=_components(frame<.3)
        hit=[c for c in cs if np.count_nonzero(seeds[tuple(c.T)])>len(shell)*.6]
        if hit:
            c=max(hit,key=lambda p:np.count_nonzero(seeds[tuple(p.T)]))
            if fi<envelope_stop and len(c)<h*w*.55: envelope[tuple(c.T)]=True
            # A temporal maximum includes thin inconsistent exterior strips.
            # Record the observed shadow-side outer boundary separately, before
            # symmetry and row filling can turn such strips into face evidence.
            outer=np.full(h,-np.inf)
            np.maximum.at(outer,c[:,0],c[:,1])
            outer[outer<=cx+4]=np.nan
            if fi<n-1:outer_boundaries.append(outer)
        frame_components.append(cs)
    mirror_x=np.clip(np.rint(2*cx-np.arange(w)).astype(int),0,w-1)
    envelope |= envelope[:,mirror_x]
    ys,xs=np.where(envelope); top=int(ys.min())
    centre=int(round(cx)); lower=np.flatnonzero(seeds[:,centre])
    if not len(lower):raise ValueError('无法确定脸部下边界')
    bottom=int(lower[0]); height=bottom-top
    if height<h*.15:raise ValueError('图集中脸部有效范围不足')
    rows=np.arange(top,bottom+1); left=[];right=[]
    for y in rows:
        ix=np.flatnonzero(envelope[y])
        if len(ix):
            extent=max(abs(ix[0]-cx),abs(ix[-1]-cx))
        else:extent=half
        left.append(cx-extent);right.append(cx+extent)
    contour_radius=2
    left=_smooth(left,contour_radius);right=_smooth(right,contour_radius)
    # Find slender isolated eyelid strokes. Permanent ear islands are excluded
    # by temporal change and by lateral position relative to the measured shell.
    strokes=[]
    for fi,frame in enumerate(a[1:-1],1):
        for c in _components(frame<.6):
            lo=c.min(0);hi=c.max(0);size=hi-lo+1; y,x=c.mean(0)
            if not (top<y<bottom and abs(x-cx)<half*.55):continue
            if size[1]<size[0]*2.2 or size[1]>half*.65 or len(c)>h*w*.004:continue
            if np.mean(a[0][tuple(c.T)])<.7:continue
            # Extending just below the eyelid bounding box estimates the eye
            # aperture centre; this is labelled moderate-confidence inference.
            score=size[1]/max(size[0],1)*len(c)
            strokes.append((score,float(x),float(hi[0]+size[0]*.35),size.tolist()))
    warnings=[]
    manual=options.get('reference_landmarks',{}) if options.get('manual_reference') else {}
    if not strokes and not manual:
        raise ValueError('图集没有可可靠定位的眼部线索；请提供包含眼部结构的参考图或手动指定对应点')
    if manual:
        ex,ey=np.asarray(manual['left_eye'])*(w-1,h-1);esize=(2,8)
    else:
        _,ex,ey,esize=max(strokes)
    ex=min(ex,2*cx-ex); eyes=((ex,ey),(2*cx-ex,ey))
    # Central shadow boundary protrusions persist over several lighting angles.
    # Their local curvature gives mouth/nose candidates without fixed y ratios.
    xradius=max(8,int((cx-ex)*1.4)); curves=[]
    for frame in a[1:-1]:
        curve=np.full(h,np.nan)
        for y in range(max(top,int(ey+3)),bottom):
            xright=min(w-1,int(cx+xradius))
            if frame[y,xright]>.5:continue
            x=xright
            while x>max(0,int(cx-xradius)) and frame[y,x]<.5:x-=1
            curve[y]=x+1
        good=np.isfinite(curve)
        if np.count_nonzero(good)>height*.2:
            curve=np.interp(np.arange(h),np.flatnonzero(good),curve[good]);curves.append(curve)
    if not curves and not manual:raise ValueError('图集缺少可识别的鼻嘴阴影变化；需要手动对应点')
    if not curves:curves=[np.full(h,cx)]
    curves=np.asarray(curves); radius=max(3,int(height*.045))
    residual=np.asarray([_smooth(c,radius)-c for c in curves])
    # Multi-frame positive evidence; one moving cheek boundary alone does not
    # count as a facial feature. A stable sharp mouth notch is strongest.
    score=np.mean(np.maximum(residual,0),axis=0)
    yindex=np.arange(h);score[(yindex<ey+max(8,esize[0]*2))|(yindex>bottom-radius*2)]=0
    mouth_y=int(np.argmax(score)); mouth_score=float(score[mouth_y])
    nose_score=score.copy();nose_score[yindex>mouth_y-radius*2]=0
    nose_score[yindex<ey+max(8,esize[0]*2)]=0
    nose_y=int(np.argmax(nose_score)); ns=float(nose_score[nose_y])
    if not manual and (mouth_score<.6 or ns<.12 or nose_y>=mouth_y-radius):
        raise ValueError('鼻嘴阴影特征不明确，不能安全自动对齐；请手动指定鼻尖和嘴部对应点')
    landmarks=dict(left_eye=eyes[0],right_eye=eyes[1],nose=(cx,nose_y),mouth=(cx,mouth_y))
    norm=np.array((w-1,h-1),float)
    landmarks={k:(np.asarray(v)/norm).tolist() for k,v in landmarks.items()}
    if manual:landmarks={k:np.asarray(manual[k],float).tolist() for k in NAMES}
    confidence={'left_eye':.62,'right_eye':.55,'nose':float(min(.72,.4+ns*.12)),'mouth':float(min(.82,.55+mouth_score*.06))}
    warnings.append('眼部由可见眼睑线索推断并按轮廓对称补全；鼻嘴由多角度阴影轮廓定位，请在对齐预览中确认。')
    if manual:
        warnings=['本次使用手动指定的图片对应点；脸部轮廓仍来自整组图的共同边界。']
        confidence={k:1.0 for k in NAMES}
    small_mask=np.zeros((h,w),bool)
    for y,l,r in zip(rows,left,right):small_mask[y,max(0,int(np.ceil(l))):min(w,int(np.floor(r))+1)]=True
    # Initial persistent shadow denotes the jaw underside/other UV islands.
    # Excluding it keeps unrelated back/neck pixels out of the fit.
    small_mask &= ~seeds
    # A separate rectangular island can overlap the symmetrised envelope in a
    # packed UV artwork. Persistent dark islands contain no horizontal lighting
    # evidence and must not become forehead/temple marks on the target face.
    small_mask &= ~(np.max(a,axis=0)<.5)
    oy=np.minimum(np.arange(original_h)//step,h-1);ox=np.minimum(np.arange(original_w)//step,w-1)
    mask=small_mask[oy[:,None],ox[None,:]]
    # The anatomical outline was measured on averaged analysis pixels. Its
    # outline uses a five-sample smoothing window. Reserve that window radius
    # in source pixels, plus the bilinear footprint. Packed-island gray fringes
    # and small outline folds inside that uncertainty
    # can look like a valid but completely different temporal crossing. Do not
    # fit or propagate those directions. The caller continues reliable normals
    # over the actual skin, so this does not crop the model or leave a hard rim.
    margin=contour_radius*step+1
    for _ in range(margin):
        padded=np.pad(mask,1,constant_values=False)
        mask=(padded[1:-1,1:-1]&padded[:-2,1:-1]&padded[2:,1:-1]
              &padded[1:-1,:-2]&padded[1:-1,2:])
    # Use the conservative shared interior only where at least three frames
    # independently support an outer boundary. This is an uncertainty mask,
    # not a new correspondence: landmarks and contour coordinates stay fixed.
    # Unsupported rows are unchanged. Interior cheek/eye/nose shading is never
    # used as a silhouette because only the shell-connected outermost edge is
    # considered. Normal continuation fills the excluded target skin later.
    consensus_rows=0; consensus_removed=0
    if len(outer_boundaries)>=3:
        outer=np.asarray(outer_boundaries)
        supported=np.sum(np.isfinite(outer),axis=0)>=3
        consensus_rows=int(np.count_nonzero(supported))
        conservative=np.min(np.where(np.isfinite(outer),outer,np.inf),axis=0)
        columns=np.arange(w)[None,:]
        shared=(~supported[:,None])|((columns<=conservative[:,None])
                    &(columns>=2*cx-conservative[:,None]))
        shared=shared[oy[:,None],ox[None,:]]
        # One analysis sample plus the bilinear footprint around this new edge;
        # do not erode the existing face mask again.
        for _ in range(step+1):
            padded=np.pad(shared,1,constant_values=True)
            shared=(padded[1:-1,1:-1]&padded[:-2,1:-1]&padded[2:,1:-1]
                    &padded[1:-1,:-2]&padded[1:-1,2:])
        shared[~supported[oy],:]=True
        consensus_removed=int(np.count_nonzero(mask&~shared))
        mask &= shared
        if consensus_removed:
            warnings.append('已排除多张参考图外轮廓不一致的窄边界；这些位置使用可靠邻域延续，不作为独立阴影约束。')
    # Above the detected eyes, the head contour opens toward the temples.
    # A newly appearing internal shadow edge can briefly become one frame's
    # outermost dark pixel, leaving small outward teeth in the shared mask.
    # Keep only its inward monotone envelope: remove those uncertain teeth,
    # never invent additional face coverage or change the correspondence.
    upper_excluded=0
    eye_row=int(min(landmarks['left_eye'][1],landmarks['right_eye'][1])*(original_h-1))
    upper_rows=np.flatnonzero(mask[:max(0,min(original_h,eye_row+1))].any(axis=1))
    if len(upper_rows)>1:
        upper_left=[];upper_right=[]
        for row in upper_rows:
            ids=np.flatnonzero(mask[row]);upper_left.append(ids[0]);upper_right.append(ids[-1])
        upper_left=np.maximum.accumulate(np.asarray(upper_left)[::-1])[::-1]
        upper_right=np.minimum.accumulate(np.asarray(upper_right)[::-1])[::-1]
        for row,l,r in zip(upper_rows,upper_left,upper_right):
            upper_excluded+=int(np.count_nonzero(mask[row,:l])+np.count_nonzero(mask[row,r+1:]))
            mask[row,:l]=False;mask[row,r+1:]=False
    return dict(method='IMAGE_TEMPORAL_ANATOMICAL',origin='TOP_LEFT',mask=mask,valid_mask=mask,
        bounds=(float(min(left)/(w-1)),top/(h-1),float(max(right)/(w-1)),bottom/(h-1)),
        landmarks=landmarks,landmark_confidence=confidence,confidence=min(confidence.values()),warnings=warnings,
        contour={'rows':rows/(h-1),'left':np.asarray(left)/(w-1),'right':np.asarray(right)/(w-1),'axis':cx/(w-1)},
        evidence={'eyelid_bounds_size':esize,'mouth_curvature':mouth_score,'nose_curvature':ns,'analysis_shape':(h,w),
                  'boundary_uncertainty_pixels':margin,'consensus_boundary_rows':consensus_rows,
                  'consensus_boundary_excluded_pixels':consensus_removed,
                  'upper_contour_excluded_pixels':upper_excluded})


def prepare(obj,resolved,analysis,options=None):
    options=options or {}
    from . import nose_toon_normal_baker_face_initialize as face
    f=resolved['frame'];up=face._unit(f['up']);forward=face._unit(f['forward'])
    basis=np.column_stack((face._unit(np.cross(up,forward)),up,forward))
    origin=np.asarray(f['origin']);scale=float(f['eye_distance'])
    vertices=np.empty((len(obj.data.vertices),3));obj.data.vertices.foreach_get('co',vertices.ravel())
    coords=(vertices-origin)@basis/scale
    raw=resolved.get('landmarks') or {}
    if any(k not in raw for k in ('eye_a','eye_b','nose_tip','mouth')):raise ValueError('当前模型缺少可靠双眼、鼻尖和嘴部定位')
    lm={k:(np.asarray(raw[k])-origin)@basis/scale for k in ('eye_a','eye_b','nose_tip','mouth')}
    eyes=sorted((lm.pop('eye_a'),lm.pop('eye_b')),key=lambda p:p[0]);lm['left_eye'],lm['right_eye']=eyes
    lm['nose']=lm.pop('nose_tip')
    weights=np.asarray(resolved['front_surface']['vertex_weight'])
    top=float(min(resolved['front_surface']['top'],coords[:,1].max()))
    bottom=max(-1.8,float(lm['mouth'][1])-.65)
    valid=(weights>.5)&(coords[:,1]>=bottom)&(coords[:,1]<=top)
    rows=np.linspace(bottom,top,96);width=np.full(96,np.nan)
    for i,y in enumerate(rows):
        sel=valid&(abs(coords[:,1]-y)<.07)
        if np.count_nonzero(sel)>=3:width[i]=np.quantile(abs(coords[sel,0]),.96)
    good=np.isfinite(width)
    if np.count_nonzero(good)<4:raise ValueError('当前模型的脸部轮廓不足')
    width=_smooth(np.interp(rows,rows[good],width[good]),2)
    anchors={k:np.asarray(analysis['landmarks'][k],float).copy() for k in NAMES}
    if options.get('manual_reference'):
        supplied=options.get('reference_landmarks',{})
        anchors={k:np.asarray(supplied[k],float) for k in NAMES}
    offsets=np.asarray(options.get('landmark_offsets',np.zeros((4,2))),float)
    for i,k in enumerate(NAMES):
        if i<len(offsets):anchors[k]=anchors[k]+offsets[i]
    anchor_values=np.asarray([anchors[k] for k in NAMES])
    align_scale=np.asarray(options.get('scale',(1,1)),float)
    align_offset=np.asarray(options.get('offset',(0,0)),float)
    if anchor_values.shape!=(4,2) or not np.isfinite(anchor_values).all() or np.any(anchor_values<0) or np.any(anchor_values>1):
        raise ValueError('图片对应点必须在图像内，坐标范围为 0 到 1')
    if align_scale.shape!=(2,) or not np.isfinite(align_scale).all() or np.any(align_scale<=0) or align_offset.shape!=(2,) or not np.isfinite(align_offset).all():
        raise ValueError('对齐缩放必须为正数，位置和缩放必须是有效数值')
    if anchors['left_eye'][0]>=anchors['right_eye'][0] or max(anchors['left_eye'][1],anchors['right_eye'][1])>=anchors['nose'][1] or anchors['nose'][1]>=anchors['mouth'][1]:
        raise ValueError('图片对应点顺序不正确：左眼应在右眼左侧，双眼在鼻尖上方，鼻尖在嘴部上方')
    target_y=np.array((bottom,lm['mouth'][1],lm['nose'][1],np.mean([lm['left_eye'][1],lm['right_eye'][1]]),top))
    reference_y=np.array((analysis['bounds'][3],anchors['mouth'][1],anchors['nose'][1],np.mean([anchors['left_eye'][1],anchors['right_eye'][1]]),analysis['bounds'][1]))
    if np.any(np.diff(target_y)<.005) or np.any(np.diff(reference_y)>-.001):raise ValueError('对齐点的上下顺序不可靠，请检查眼睛、鼻尖与嘴部')
    # Limit generation to the connected skin shell around the detected nose.
    # Weld numerical duplicate vertices for eligibility only, never topology.
    obj.data.calc_loop_triangles()
    triangles=np.asarray([t.vertices[:] for t in obj.data.loop_triangles],np.int32)
    _,labels=np.unique(np.rint(coords*1.e6).astype(np.int64),axis=0,return_inverse=True)
    parent=np.arange(int(labels.max())+1)
    def root(i):
        while parent[i]!=i:parent[i]=parent[parent[i]];i=parent[i]
        return i
    for aa,bb,cc in labels[triangles]:
        aa,bb,cc=root(aa),root(bb),root(cc);parent[bb]=aa;parent[cc]=aa
    near=int(np.argmin(np.sum((coords-lm['nose'])**2,axis=1)));owner=root(labels[near])
    owners=np.asarray([root(i) for i in labels]);triangle_mask=np.all(owners[triangles]==owner,axis=1)
    result=dict(method='DIRECT_IMAGE_ANATOMICAL',target_anchors=lm,reference_anchors=anchors,image_anchors={k:v.tolist() for k,v in anchors.items()},landmarks={k:v.tolist() for k,v in anchors.items()},target_triangle_mask=triangle_mask,
        target_profile=dict(rows=rows,width=np.maximum(width,.15),top=top,bottom=bottom,landmarks=lm),
        target_y=target_y,reference_y=reference_y,analysis=analysis,confidence=analysis['confidence'],warnings=list(analysis['warnings']),
        offset=align_offset,scale=align_scale)
    control=np.asarray([lm[k][:2] for k in NAMES])
    desired=np.asarray([anchors[k] for k in NAMES])
    baseline=_base_uv(np.asarray([lm[k] for k in NAMES]),result)
    # Fixed contour controls prevent a manually moved nose from dragging the
    # entire outer face. Four anatomical controls remain exact interpolation.
    outer=np.array([(sign*np.interp(y,rows,width),y) for y in (bottom,(bottom+top)*.5,top) for sign in (-1,1)])
    result['correction_controls']=np.vstack((control,outer))
    result['correction_residuals']=np.vstack((desired-baseline,np.zeros((len(outer),2))))
    return result


def _base_uv(coords,mapping):
    p=np.asarray(coords);profile=mapping['target_profile'];a=mapping['analysis'];contour=a['contour'];lm=mapping['target_anchors'];ref=mapping['reference_anchors']
    y=np.interp(p[:,1],mapping['target_y'],mapping['reference_y'])
    width=np.interp(p[:,1],profile['rows'],profile['width'])
    left=np.interp(y,contour['rows'],contour['left']);right=np.interp(y,contour['rows'],contour['right'])
    center=float(contour['axis']); target_eye=(abs(lm['left_eye'][0])+abs(lm['right_eye'][0]))*.5
    # Landmark-constrained central region and contour-constrained outer region.
    # Both sides are continuous at the eye anchors and reuse one map per atlas.
    halfref=np.where(p[:,0]<0,center-ref['left_eye'][0],ref['right_eye'][0]-center)
    outer=np.where(p[:,0]<0,center-left,right-center)
    absx=abs(p[:,0]);frac=np.maximum(absx-target_eye,0)/np.maximum(width-target_eye,.05)
    delta=np.where(absx<=target_eye,absx/max(target_eye,1.e-5)*halfref,halfref+frac*(outer-halfref))
    x=center+np.sign(p[:,0])*delta
    return np.column_stack((x,y))


def map_points(coords,mapping):
    p=np.asarray(coords);a=mapping['analysis'];profile=mapping['target_profile'];width=np.interp(p[:,1],profile['rows'],profile['width']);absx=abs(p[:,0])
    uv=_base_uv(p,mapping)
    controls=mapping['correction_controls'];residual=mapping['correction_residuals']
    # Chunking avoids an N by control_count allocation on a multi-million-pixel
    # canvas. Inverse squared distance interpolation is exact at each control.
    if np.max(abs(residual))>1.e-12:
        for begin in range(0,len(p),32768):
            q=p[begin:begin+32768,:2]
            d2=np.sum((q[:,None,:]-controls[None,:,:])**2,axis=2)
            weight=1./np.maximum(d2,1.e-14)
            uv[begin:begin+len(q)]+=(weight@residual)/weight.sum(axis=1)[:,None]
    mid=np.array(((a['bounds'][0]+a['bounds'][2])*.5,(a['bounds'][1]+a['bounds'][3])*.5))
    uv=mid+(uv-mid)/mapping['scale']+mapping['offset']
    valid=(p[:,1]>=profile['bottom'])&(p[:,1]<=profile['top'])&(absx<=width*1.025)&np.isfinite(uv).all(axis=1)
    h,w=a['valid_mask'].shape;ix=np.clip(np.rint(uv[:,0]*(w-1)).astype(int),0,w-1);iy=np.clip(np.rint(uv[:,1]*(h-1)).astype(int),0,h-1)
    valid&=a['valid_mask'][iy,ix]&(uv[:,0]>=0)&(uv[:,0]<=1)&(uv[:,1]>=0)&(uv[:,1]<=1)
    uv[~valid]=-1
    return uv.astype(np.float32)
