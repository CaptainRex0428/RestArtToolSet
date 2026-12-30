"""Continuous authored shadow charts in the reference face's geometric XY.

Source UV islands are observations, not the presentation domain.  In
particular, the supplied FBX puts the upper forehead in a constant black UV
island.  A missing observation must extend the face shadow, rather than switch
to an unrelated geometric-normal classifier at that island's boundary.

All returned images and chart UVs have a TOP_LEFT origin.  This module uses
NumPy only and does not write Blender data or alter the source images.
"""
import heapq
import numpy as np
from . import nose_toon_normal_baker_shadow_atlas_model as model
from . import nose_toon_normal_baker_shadow_atlas_math as solver
from . import nose_toon_normal_baker_shadow_atlas_bay as bay


SCHEMA = 'GEOMETRIC_XY_CONTINUOUS_SHADOW_CHART_V5'


def _nearest_indices(known):
    """Bounded-memory nearest valid donor coordinates by jump flooding."""
    known=np.asarray(known,bool);height,width=known.shape
    if not np.any(known):raise ValueError('源模型正面没有可用的多角度 SDF 皮肤观测。')
    yy,xx=np.indices(known.shape,dtype=np.int32)
    by=np.where(known,yy,-100000);bx=np.where(known,xx,-100000)
    best=np.where(known,0.,np.inf).astype(np.float32)
    step=1 << (max(height,width)-1).bit_length()
    while step>=1:
        oldy,oldx=by.copy(),bx.copy()
        for dy,dx in ((-1,-1),(-1,0),(-1,1),(0,-1),(0,1),(1,-1),(1,0),(1,1)):
            sy,sx=dy*step,dx*step
            if abs(sy)>=height or abs(sx)>=width:continue
            yd=slice(max(0,-sy),min(height,height-sy));ys=slice(max(0,sy),min(height,height+sy))
            xd=slice(max(0,-sx),min(width,width-sx));xs=slice(max(0,sx),min(width,width+sx))
            cy,cx=oldy[ys,xs],oldx[ys,xs]
            distance=(cy.astype(np.float32)-yy[yd,xd])**2+(cx.astype(np.float32)-xx[yd,xd])**2
            take=(cy>=0)&(distance<best[yd,xd])
            best[yd,xd]=np.where(take,distance,best[yd,xd])
            by[yd,xd]=np.where(take,cy,by[yd,xd]);bx[yd,xd]=np.where(take,cx,bx[yd,xd])
        step//=2
    return by,bx


def _upper_cap_donors(known):
    """Extend only the upper observation contour connected to the face center.

    A peripheral column can first encounter skin much lower than its neighbor
    because its forehead UV is missing. Using that lower cheek as a vertical
    cap anchor turns a small authored light patch into a long forehead stripe.
    Qualify the contour geometrically, without inspecting any shadow value.
    The missing-area mask still uses each original column's first observation;
    only its donor may borrow the nearest column of the central upper contour.
    """
    known=np.asarray(known,bool);height,width=known.shape
    columns=np.flatnonzero(known.any(axis=0))
    if not len(columns):raise ValueError('源模型没有可用的额头延拓观测。')
    top=np.argmax(known,axis=0)
    nearest=columns[np.abs(np.arange(width)[:,None]-columns[None,:]).argmin(axis=1)]
    cap=np.arange(height)[:,None]<top[nearest][None,:]
    # A two-percent image-height discontinuity separates lower side skin
    # from the central forehead frontier; eight pixels bound tiny charts.
    jump_limit=max(8,int(round(height*.02)))
    splits=np.flatnonzero((np.diff(columns)!=1)|(abs(np.diff(top[columns]))>jump_limit))+1
    segments=np.split(columns,splits)
    center=(width-1)*.5
    central=min(segments,key=lambda segment:(float(np.min(abs(segment-center))),-len(segment)))
    qualified=central[np.abs(np.arange(width)[:,None]-central[None,:]).argmin(axis=1)]
    cap_y=np.broadcast_to(top[qualified][None,:],(height,width))
    cap_x=np.broadcast_to(qualified[None,:],(height,width))
    reanchored=cap&(qualified[None,:]!=nearest[None,:])
    metrics=dict(policy='CENTRAL_CONTINUOUS_UPPER_OBSERVATION_CONTOUR',
        maximum_contour_height_jump_fraction=.02,maximum_contour_height_jump_pixels=jump_limit,
        observation_contour_segments=[[int(segment[0]),int(segment[-1])] for segment in segments],
        qualified_contour_columns=[int(central[0]),int(central[-1])],
        rejected_lower_contour_columns=int(len(columns)-len(central)),
        reanchored_columns=int(np.count_nonzero(qualified!=nearest)),
        reanchored_known_overlap_pixels=int(np.count_nonzero(reanchored&known)))
    return cap,cap_y,cap_x,reanchored,metrics


def _blend_upper_cap_seams(filled, sampled, nearest_y, nearest_x,
                           cap_y, cap_x, cap, reanchored, known=None, *, width=16):
    """Soften the vertical donor switch at an upper-observation cap.

    The cap is a geometric continuation for missing source observations. A
    hard column switch between its central donor and the local nearest donor
    can turn one late SDF key into a visible temple step. Blend only across
    the switch, only on rows actually covered by the cap, and keep the input
    observations untouched.
    """
    result=np.asarray(filled,np.float32).copy()
    cap=np.asarray(cap,bool);height,width_px=cap.shape
    # ``cap`` is true above the observation contour in every column. The
    # actual vertical seam is the subset whose donor column was reanchored
    # to the central qualified contour.
    cap_columns=np.any(np.asarray(reanchored,bool),axis=0)
    transitions=np.flatnonzero(np.diff(cap_columns.astype(np.int8)))+1
    if not len(transitions):
        return result,dict(applied=False,transitions=0,width_pixels=int(width))
    # Sample the already-cleaned donor field. Reading the original source
    # stack here would reintroduce tiny components that cleanup intentionally
    # removed before the seam transition was authored.
    capped=np.asarray(result[:,cap_y,cap_x],np.float32)
    local=np.asarray(result[:,nearest_y,nearest_x],np.float32)
    unknown=np.ones_like(cap,bool) if known is None else ~np.asarray(known,bool)
    changed=0
    for edge in transitions:
        lo=max(0,int(edge)-int(width));hi=min(width_px,int(edge)+int(width))
        if hi<=lo:continue
        q=np.arange(lo,hi,dtype=np.float32)
        t=np.clip((q-(edge-width))/(2.*width),0.,1.)
        t=t*t*(3.-2.*t)
        cap_left=bool(cap_columns[edge-1])
        weight=(1.-t if cap_left else t)[None,None,:]
        active=np.any(cap[:,lo:hi],axis=1)[:,None]
        mixed=capped[:,:,lo:hi]*weight+local[:,:,lo:hi]*(1.-weight)
        before=result[:,:,lo:hi].copy()
        for frame in range(result.shape[0]):
            write=(active & unknown[:,lo:hi]
                   & (abs(capped[frame,:,lo:hi]-local[frame,:,lo:hi])>.1))
            result[frame,:,lo:hi]=np.where(write,mixed[frame],result[frame,:,lo:hi])
        changed+=int(np.count_nonzero(abs(result[:,:,lo:hi]-before)>1.e-6))
    return result,dict(applied=bool(changed),transitions=int(len(transitions)),
                       width_pixels=int(width),changed_pixels=int(changed),
                       policy='UPPER_CAP_LOCAL_NEAREST_DONOR_C1_SEAM_BLEND')


def _components(mask):
    """Eight-connected components represented by horizontal runs, not pixels."""
    parent=[];runs=[];previous=[]
    def root(i):
        while parent[i]!=i:
            parent[i]=parent[parent[i]];i=parent[i]
        return i
    for y,row in enumerate(np.asarray(mask,bool)):
        edges=np.flatnonzero(np.diff(np.r_[False,row,False].astype(np.int8)))
        current=[];first=0
        for start,end in zip(edges[::2],edges[1::2]):
            index=len(parent);parent.append(index)
            start,end=int(start),int(end)
            while first<len(previous) and previous[first][1]<start:first+=1
            at=first
            while at<len(previous) and previous[at][0]<=end:
                other=root(previous[at][2]);own=root(index)
                if own!=other:parent[own]=other
                at+=1
            current.append((start,end,index));runs.append((y,start,end,index))
        previous=current
    groups={}
    for y,start,end,index in runs:groups.setdefault(root(index),[]).append((y,start,end))
    return list(groups.values())


def _clean_projected(images,domain,protected=None):
    """Remove only insignificant geometric specks; retain authored light islands.

    A Rembrandt island is evaluated by its actual visible face area.  Its UV
    allocation, disconnected source island, and distance to the UV tile edge
    do not affect eligibility.  No operation filters the normal map.
    """
    result=np.asarray(images,np.float32).copy();domain=np.asarray(domain,bool)
    protected=np.zeros_like(domain) if protected is None else np.asarray(protected,bool)&domain
    if protected.shape!=domain.shape:raise ValueError('静态图集保留区域尺寸不一致。')
    area=int(domain.sum());small=max(8,int(round(area*.001)))
    boundary=domain.copy()
    interior=np.zeros_like(domain)
    interior[1:-1,1:-1]=(domain[1:-1,1:-1]&domain[:-2,1:-1]&domain[2:,1:-1]
                           &domain[1:-1,:-2]&domain[1:-1,2:])
    boundary &= ~interior
    reports=[]
    for frame,image in enumerate(result):
        labels=image>=.5;removed=np.zeros_like(domain);replacement=np.zeros_like(image)
        report=dict(frame=frame,removed_components=0,removed_pixels=0,retained_significant_light_islands=0,
                    retained_authored_static_components=0)
        for label in (False,True):
            groups=_components(domain & (labels==label))
            sizes=[sum(end-start for _,start,end in group) for group in groups]
            largest=max(sizes,default=0)
            for group,size in zip(groups,sizes):
                touches=any(np.any(boundary[y,start:end]) for y,start,end in group)
                # A substantial detached white region is valid authored
                # Rembrandt lighting.  Boundary remnants have a slightly
                # larger cutoff only when they are secondary components.
                authored_static=any(np.any(protected[y,start:end]) for y,start,end in group)
                discard=(size<small or (touches and size<small*3 and size<largest)) and not authored_static
                if authored_static:report['retained_authored_static_components']+=1
                if discard:
                    for y,start,end in group:removed[y,start:end]=True;replacement[y,start:end]=0. if label else 1.
                    report['removed_components']+=1;report['removed_pixels']+=size
                elif label and size<largest and size>=small:
                    report['retained_significant_light_islands']+=1
        image[removed]=replacement[removed]
        # A removed subpixel island may leave its antialiased apron on the
        # opposite side of the .5 classifier. Retain gray only beside a
        # surviving geometric light/dark boundary, so that apron cannot
        # reappear as a detached translucent fragment after bilinear taps.
        final_labels=image>=.5
        edge=np.zeros_like(domain)
        cross=(final_labels[1:]!=final_labels[:-1])&domain[1:]&domain[:-1]
        edge[1:]|=cross;edge[:-1]|=cross
        cross=(final_labels[:,1:]!=final_labels[:,:-1])&domain[:,1:]&domain[:,:-1]
        edge[:,1:]|=cross;edge[:,:-1]|=cross
        near=edge.copy()
        for dy,dx in ((-1,0),(1,0),(0,-1),(0,1),(-1,-1),(-1,1),(1,-1),(1,1)):
            yd=slice(max(0,-dy),min(len(image),len(image)-dy));ys=slice(max(0,dy),min(len(image),len(image)+dy))
            xd=slice(max(0,-dx),min(image.shape[1],image.shape[1]-dx));xs=slice(max(0,dx),min(image.shape[1],image.shape[1]+dx))
            near[yd,xd]|=edge[ys,xs]
        ghosts=(image>0.)&(image<1.)&domain&~near&~protected
        image[ghosts]=final_labels[ghosts].astype(np.float32)
        report['removed_antialias_ghost_pixels']=int(ghosts.sum())
        reports.append(report)
    return result,dict(policy='VISIBLE_GEOMETRIC_AREA_PRESERVE_SIGNIFICANT_REMBRANDT',
                       minimum_component_face_fraction=.001,minimum_component_pixels=small,
                       frames=reports)


def _join_lower_jaw_extension(images,angles,domain,known,bounds_xy,mouth,*,bridge_width=.03):
    """Join a disappearing jaw island through missing observations only.

    The previous key must already illuminate the whole route. Reliable dark
    source observations remain obstacles. Fill from the route to the lateral
    contour so the result is a solid side band, rather than a thin white loop.
    This preparation edits one late key; the existing distance interpolation,
    final brightness fade, editable normals and shell continuation are intact.
    """
    a=np.asarray(images,np.float32);domain=np.asarray(domain,bool);known=np.asarray(known,bool)
    report=dict(applied=False,policy='UNKNOWN_LOWER_JAW_PREVIOUS_KEY_LIT_OUTER_BAND',
        bridge_width_eye_units=float(bridge_width),maximum_upper_mouth_margin=.15,
        known_observations_changed=0,other_frames_changed=0,joins=[])
    if len(a)<3 or np.max(a[-1][domain],initial=0.)>1.e-6:
        report['reason']='FINAL_KEY_NOT_CONSTANT_BLACK';return a,report
    active=[k for k in range(len(a)-1) if np.any(domain&(a[k]>=.5))]
    if not active or active[-1]<1 or float(angles[active[-1]])<90.:
        report['reason']='NO_LATE_LIT_KEY';return a,report
    key=active[-1];before=a[key].copy();previous=a[key-1]
    height,width=domain.shape;lo,hi=map(np.asarray,bounds_xy)
    x=np.linspace(lo[0],hi[0],width);y=np.linspace(hi[1],lo[1],height)
    sx=float((hi[0]-lo[0])/(width-1));sy=float((hi[1]-lo[1])/(height-1))
    mouth_x,mouth_y=float(mouth[0]),float(mouth[1])
    groups=sorted(_components(domain&(before>=.5)),
        key=lambda group:sum(end-start for _,start,end in group),reverse=True)
    if len(groups)<2:
        report['reason']='NO_DETACHED_LIGHT_ISLAND';return a,report
    main=np.zeros_like(domain)
    for row,start,end in groups[0]:main[row,start:end]=True
    if not np.any(main&(y[:,None]>mouth_y+.15)):
        report['reason']='NO_MAIN_SIDE_LIGHT_BAND';return a,report
    for group in groups[1:]:
        area=sum(end-start for _,start,end in group)
        row_mean=sum(row*(end-start) for row,start,end in group)/area
        col_mean=sum((start+end-1)*.5*(end-start) for _,start,end in group)/area
        if y[int(round(row_mean))]>=mouth_y or abs(x[int(round(col_mean))]-mouth_x)<=.2:continue
        side=-1. if x[int(round(col_mean))]<mouth_x else 1.
        lateral=(x-mouth_x)*side
        region=(y[:,None]<mouth_y+.15)&(y[:,None]>mouth_y-.6)&(lateral[None,:]>.2)&(lateral[None,:]<1.)
        support=domain&region&(previous>=1.-1.e-6)&(~known|(before>=.5))
        chin=np.zeros_like(domain)
        for row,start,end in group:chin[row,start:end]=True
        seed=chin&support;goal=main&support
        if not np.any(seed) or not np.any(goal):continue
        ry,rx=np.where(support);y0,y1=int(ry.min()),int(ry.max())+1;x0,x1=int(rx.min()),int(rx.max())+1
        allow=support[y0:y1,x0:x1];start=seed[y0:y1,x0:x1];target=goal[y0:y1,x0:x1]
        hh,ww=allow.shape;distance=np.full((hh,ww),np.inf);parent=np.full((hh,ww),-1,np.int32)
        heap=[]
        for row,col in zip(*np.where(start)):
            distance[row,col]=0.;heap.append((0.,int(row),int(col)))
        heapq.heapify(heap);end=None
        steps=[(dy,dx,float(np.hypot(dx*sx,dy*sy))) for dy in (-1,0,1) for dx in (-1,0,1) if dy or dx]
        while heap:
            depth,row,col=heapq.heappop(heap)
            if depth>distance[row,col]+1.e-12:continue
            if depth>.5:break
            if target[row,col]:end=(row,col);break
            for dy,dx,cost in steps:
                nr,nc=row+dy,col+dx
                if nr<0 or nc<0 or nr>=hh or nc>=ww or not allow[nr,nc]:continue
                if dy and dx and not (allow[nr,col] and allow[row,nc]):continue
                trial=depth+cost
                if trial<distance[nr,nc]-1.e-12:
                    distance[nr,nc]=trial;parent[nr,nc]=row*ww+col;heapq.heappush(heap,(trial,nr,nc))
        if end is None:continue
        path=[];row,col=end
        while True:
            path.append((row+y0,col+x0));index=parent[row,col]
            if index<0:break
            row,col=divmod(int(index),ww)
        path=np.asarray(path,np.int32);radius=float(bridge_width)*.5;aa=max(sx,sy)
        px=int(np.ceil((radius+aa)/sx));py=int(np.ceil((radius+aa)/sy))
        band_distance=np.full((height,width),np.inf,np.float32)
        for row,col in path:
            ya,yb=max(0,row-py),min(height,row+py+1);xa,xb=max(0,col-px),min(width,col+px+1)
            local=np.hypot((np.arange(ya,yb)[:,None]-row)*sy,(np.arange(xa,xb)[None,:]-col)*sx)
            np.minimum(band_distance[ya:yb,xa:xb],local,out=band_distance[ya:yb,xa:xb])
        t=np.clip((radius+aa-band_distance)/(2.*aa),0.,1.);band=t*t*(3.-2.*t)
        for row in np.unique(path[:,0]):
            cols=path[path[:,0]==row,1]
            if side<0:band[row,:int(cols.max())+1]=1.
            else:band[row,int(cols.min()):]=1.
        # The nearest point of the chin island can be its inward upper tip.
        # Stopping the outer fill there leaves a dark wedge immediately below
        # the new band. Continue to the island's stable exposed jaw contour.
        rows=np.arange(height)
        outer_col=np.argmax(domain if side<0 else domain[:,::-1],axis=1)
        if side>0:outer_col=width-1-outer_col
        exposed=chin[rows,outer_col]&(before[rows,outer_col]>=1.-1.e-6)
        stable_rows=max(2,int(np.ceil(.015/sy)))
        first_row=int(path[-1,0]);last_row=None
        limit=min(height-stable_rows,first_row+int(np.ceil(.12/sy)))
        for row in range(first_row,limit+1):
            if np.all(exposed[row:row+stable_rows]):last_row=row;break
        if last_row is not None:
            for row in range(first_row,last_row+1):
                cols=np.flatnonzero(chin[row]&support[row])
                if not len(cols):continue
                if side<0:band[row,:int(cols.min())+1]=1.
                else:band[row,int(cols.max()):]=1.
        write=support&~known;a[key][write]=np.maximum(a[key][write],band[write])
        report['joins'].append(dict(side=int(side),path_pixels=int(len(path)),
            path_length_eye_units=float(distance[end]),path_known_pixels=int(known[path[:,0],path[:,1]].sum()),
            path_previous_key_minimum_gray=float(previous[path[:,0],path[:,1]].min()),
            outer_chin_join_first_row=first_row,outer_chin_join_last_row=last_row,
            outer_chin_stability_eye_units=.015,
            outer_chin_join_extra_depth_eye_units=float((last_row-first_row)*sy) if last_row is not None else 0.,
            path_xy_endpoints=[[float(x[col]),float(y[row])] for row,col in path[[0,-1]]]))
    delta=a[key]-before;changed=delta>0.;rows,cols=np.where(changed)
    report.update(applied=bool(len(rows)),frame=int(key),angle_deg=float(angles[key]),
        changed_domain_pixels=int(len(rows)),known_observations_changed=int(np.count_nonzero(changed&known)),
        previous_key_support_violations=int(np.count_nonzero(changed&(previous<1.-1.e-6))),
        reason='CONNECTED_UNKNOWN_SIDE_JAW_BAND' if len(rows) else 'NO_SUPPORTED_UNKNOWN_PATH')
    if len(rows):
        report['changed_xy_bounds']=[[float(x[cols].min()),float(y[rows].min())],[float(x[cols].max()),float(y[rows].max())]]
        report['actual_upper_mouth_extension']=float(max(0.,y[rows].max()-mouth_y))
    return a,report


def _continue_chin_front(images,bounds_xy,registration,*,margin=.02):
    """Extend front lighting below the template's geometric underside turn.

    A transferred target has its own continuous chin boundary. The template's
    bottom-facing dark UV observations must not draw a second jagged boundary
    inside that target. Preserve existing light when extending, so a late
    authored jaw island cannot be split by a different vertical sample.
    """
    from . import nose_toon_normal_baker_shadow_atlas_chin as chin
    a=np.asarray(images,np.float32)
    if not registration or not registration.get('enabled',False):
        return a,dict(applied=False,reason='NO_GEOMETRIC_CHIN_REGISTRATION')
    height,width=a.shape[1:];lo,hi=map(np.asarray,bounds_xy)
    x=np.linspace(lo[0],hi[0],width);y=np.linspace(hi[1],lo[1],height)
    mouth=float(registration['source_mouth_y'])
    safe=np.minimum(chin.evaluate_frontier_tangent(x,registration['source']),mouth-.04)+float(margin)
    sy=np.maximum(y[:,None],safe[None,:])
    uv=np.stack(np.broadcast_arrays(np.arange(width)[None,:]/(width-1),(hi[1]-sy)/(hi[1]-lo[1])),axis=-1)
    continued=[]
    for index,image in enumerate(a):
        candidate=np.maximum(image,solver.sample_image(image,uv))
        # A source dark patch is allowed to persist when it is authored over
        # several keys. A single dark sample surrounded by the preceding
        # bright jaw contour is a UV underside leak; extend only that temporal
        # transition. This keeps nose/Rembrandt islands intact.
        if index==0:
            candidate=image.copy()
        else:
            support=a[index-1]>=1.-1.e-6
            candidate=np.where(support,candidate,image)
        continued.append(candidate)
    continued=np.stack(continued)
    changed=np.max(continued-a,axis=0)>1.e-6
    return continued,dict(applied=bool(np.any(changed)),
        policy='SOURCE_FRONT_UNDERSIDE_TANGENT_LIGHT_CONTINUATION_PRESERVE_EXISTING_LIGHT',
        margin_eye_units=float(margin),mouth_clearance_eye_units=.02,
        changed_pixels_per_key=[int(np.count_nonzero(new-old>1.e-6)) for new,old in zip(continued,a)],
        changed_above_mouth=int(np.count_nonzero(changed&(y[:,None]>=mouth))),
        maximum_darkening=float(np.max(a-continued,initial=0.)),
        template_folded_region=changed)


def prepare(images,angles_deg,analysis,*,size=1024,cleanup=True,mapping=None,donor_lateral_limit=.85):
    """Prepare one continuous source-XY atlas for both light directions.

    Returns ``images[K,H,W]``, ``valid_mask[H,W]``, ``bounds_xy=(lo,hi)``
    and audit metrics. ``model.map_chart_points`` consumes the returned chart.
    The existing GPU material can sample these images without a new shader.
    """
    a=np.asarray(images,np.float32);angles=np.asarray(angles_deg,np.float32)
    if a.ndim!=3 or len(a)!=len(angles) or not np.isfinite(a).all():
        raise ValueError('连续 SDF 图集需要同尺寸图像及对应角度。')
    if not analysis.get('_source_model') or 'source' not in analysis:
        raise ValueError('连续 SDF 图集需要源模型表面对应。')
    if np.isscalar(size):height=width=int(size)
    else:height,width=map(int,size)
    if min(height,width)<32 or max(height,width)>2048:
        raise ValueError('连续 SDF 图集尺寸需要在 32 至 2048 之间。')
    donor_lateral_limit=float(donor_lateral_limit)
    if not .5<=donor_lateral_limit<=1.06:
        raise ValueError('源脸部可靠观测的横向范围无效。')
    profile=analysis['source']['profile']
    extent=max(float(np.max(profile['width']))*1.10,.75)
    lo=np.array((-extent,float(profile['bottom'])),np.float64)
    hi=np.array((extent,float(profile['top'])),np.float64)
    x=np.linspace(lo[0],hi[0],width);y=np.linspace(hi[1],lo[1],height)
    xx,yy=np.meshgrid(x,y);xy=np.column_stack((xx.ravel(),yy.ravel()))
    uv=model._sample_source(xy,analysis).reshape(height,width,2)
    geometric_sample=np.all((uv>=0)&(uv<=1),axis=2)
    if mapping is not None:
        residuals=np.asarray(mapping.get('correction_residuals',np.zeros((4,2))),np.float64)
        if np.max(abs(residuals))>1.e-12:
            # Re-express a source chart point in the target anatomical XY
            # before evaluating the same four artist correction weights.
            ty=np.interp(xy[:,1],mapping['source_y'],mapping['target_y'])
            tp,sp=mapping['target_profile'],mapping['source_profile']
            tw=np.interp(ty,tp['rows'],tp['width']);sw=np.interp(xy[:,1],sp['rows'],sp['width'])
            tx=xy[:,0].copy()
            displacement=np.array((0.,mapping['source_anchors']['mouth'][0]-mapping['target_anchors']['mouth'][0],
                mapping['source_anchors']['nose'][0]-mapping['target_anchors']['nose'][0],0.,0.))
            for _ in range(4):
                blend=np.clip((abs(tx)-.5)/np.maximum(tw-.5,.2),0.,1.);blend=blend*blend*(3.-2.*blend)
                tx=(xy[:,0]-(1.-blend)*np.interp(ty,mapping['target_y'],displacement))/(1.+blend*(sw/np.maximum(tw,.1)-1.))
            target_xy=np.column_stack((tx,ty))
            d2=np.sum((target_xy[:,None,:]-mapping['correction_controls'][None,:,:])**2,axis=2)
            weights=1./np.maximum(d2,1.e-14)
            uv+=(weights@residuals/weights.sum(axis=1)[:,None]).reshape(height,width,2)
        bounds=analysis['bounds'];mid=np.array(((bounds[0]+bounds[2])*.5,(bounds[1]+bounds[3])*.5))
        uv=mid+(uv-mid)/mapping['scale']+mapping['offset']
    source_valid=solver.sample_image(analysis['valid_mask'].astype(np.float32),uv)>.99
    source_valid &= geometric_sample & np.all((uv>=0)&(uv<=1),axis=2)
    row_width=np.interp(y,profile['rows'],profile['width'])
    domain=abs(xx)<=row_width[:,None]*1.06
    sampled=np.stack([solver.sample_image(image,uv) for image in a]).astype(np.float32)
    dynamic=np.ptp(sampled,axis=0)>.10
    # Lighting variation determines whether a normal can be recovered, not
    # whether authored shading is valid. Reliable constant-white/black skin
    # remains an observation. Unrelated constant-black forehead UV islands
    # have already been excluded by source geometry/UV topology in analysis.
    # The front-facing skin component also contains ears and folded side
    # shell. Their UV artwork is valid for those surfaces but creates fixed
    # cheek fragments when transferred to another face. Restrict observed
    # donors to the central anatomical chart, then extend that same SDF field
    # over the outer shell; do not use temporal variation as eligibility.
    anatomical_donors=abs(xx)<=row_width[:,None]*donor_lateral_limit
    known=source_valid & domain & anatomical_donors
    from . import nose_toon_normal_baker_shadow_atlas_chin as chin
    source_rim=chin.observe_reference_rim(sampled[0],known,(lo,hi),analysis['source']['landmarks']['mouth'][1])
    authored_static=known & ~dynamic
    if np.count_nonzero(known)<64:raise ValueError('源模型正面缺少足够的水平转光 SDF 观测。')
    donor_y,donor_x=_nearest_indices(known)
    nearest_y,nearest_x=donor_y.copy(),donor_x.copy()
    # Keep all observations and the original missing-area extent. A lower
    # side-face observation cannot serve as the forehead's vertical anchor.
    # One geometric donor field serves every angle, independent of its shade.
    cap,cap_y,cap_x,reanchored,cap_metrics=_upper_cap_donors(known)
    donor_y[cap]=cap_y[cap];donor_x[cap]=cap_x[cap]
    filled=sampled[:,donor_y,donor_x]
    if cleanup:filled,clean_metrics=_clean_projected(filled,domain,protected=authored_static)
    else:clean_metrics=dict(policy='DISABLED')
    # Apply the local seam after binary/component cleanup. Cleanup is allowed
    # to remove tiny source specks, but must not threshold away this intentional
    # gray transition at the temple donor switch.
    filled,cap_seam_metrics=_blend_upper_cap_seams(
        filled,sampled,nearest_y,nearest_x,cap_y,cap_x,cap,reanchored,known)
    filled,jaw_metrics=_join_lower_jaw_extension(filled,angles,domain,known,(lo,hi),analysis['source']['landmarks']['mouth'])
    filled,chin_metrics=_continue_chin_front(filled,(lo,hi),(mapping or {}).get('chin_registration'))
    filled,bay_metrics=bay.complete_unknown_late_lateral_bay(
        filled,known,domain,(lo,hi),analysis['source']['landmarks']['mouth'],angles,_components)
    folded=chin_metrics.pop('template_folded_region',np.zeros_like(domain))
    protected_static=authored_static&~folded
    static_error=np.abs(filled[:,protected_static]-sampled[:,protected_static])
    # Extend the prepared boundary into its padding as well. Bilinear taps
    # just outside the anatomical silhouette cannot borrow a black texture
    # background or reconstruct another small contour.
    dy,dx=_nearest_indices(domain)
    filled[:,~domain]=filled[:,dy[~domain],dx[~domain]]
    return dict(schema=SCHEMA,images=filled,angles_deg=angles.copy(),valid_mask=domain,
                bounds_xy=(lo,hi),source_uv=uv,reliable_mask=known,source_rim=source_rim,
                metrics=dict(schema=SCHEMA,origin='TOP_LEFT',shape=[height,width],
                    reliable_pixels=int(known.sum()),domain_pixels=int(domain.sum()),
                    donor_lateral_limit=donor_lateral_limit,
                    donor_policy='CENTRAL_ANATOMICAL_PROFILE_WITH_CONTINUOUS_OUTER_EXTENSION',
                    peripheral_observations_excluded=int(np.count_nonzero(source_valid&domain&~anatomical_donors)),
                    extended_pixels=int(np.count_nonzero(domain&~known)),
                    upper_extension_pixels=int(np.count_nonzero(cap&domain)),
                    upper_extension_donors=cap_metrics,
                    upper_cap_seam_blend=cap_seam_metrics,
                    reanchored_upper_extension_pixels=int(np.count_nonzero(reanchored&domain)),
                    lower_jaw_connection=jaw_metrics,
                    lower_lateral_bay_completion=bay_metrics,
                    lower_chin_front_continuation=chin_metrics,
                    folded_template_static_observations_extended=int(np.count_nonzero(authored_static&folded)),
                    lower_source_rim=source_rim['metrics'],
                    authored_static_reliable_pixels=int(authored_static.sum()),
                    authored_static_dark_pixels=int(np.count_nonzero(authored_static&(sampled.max(axis=0)<.1))),
                    authored_static_light_pixels=int(np.count_nonzero(authored_static&(sampled.min(axis=0)>.9))),
                    authored_static_max_key_error=float(static_error.max(initial=0.)),
                    authored_static_classification_changes=int(np.count_nonzero((filled[:,protected_static]>=.5)!=(sampled[:,protected_static]>=.5))),
                    extension='ONE_FIXED_GEOMETRIC_DONOR_FIELD_WITH_VERTICAL_FOREHEAD_CONTINUATION',
                    cleanup=clean_metrics,bounds_xy=[lo.tolist(),hi.tolist()]))
