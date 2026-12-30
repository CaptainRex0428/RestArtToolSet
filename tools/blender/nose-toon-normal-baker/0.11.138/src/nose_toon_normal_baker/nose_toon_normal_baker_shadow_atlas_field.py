"""Constrained scalar lighting field on the visible anatomical skin chart.

NumPy only. Phase bounds use radians and the face-frame convention
``atan2(Nx, Nz)``. At zero threshold, a monotonic light-to-dark observation is
equivalently a crossing angle ``T = 90 degrees - phase``. Actual observed
intervals remain hard constraints at EVERY original surface sample, including
seams. Constant reference artwork supplies no fitted direction.

The spatial chart optimizes measured samples together, then solves unmeasured
skin to convergence. Endpoint motion is an explicit two-dimensional prior on
first/last-interval regions touching the appropriate external silhouette.
Disconnected interior feature islands do not receive that endpoint prior.
"""
import time
import numpy as np


def _neighbors(mask):
    result=np.zeros_like(mask,dtype=bool)
    result[1:]|=mask[:-1];result[:-1]|=mask[1:]
    result[:,1:]|=mask[:,:-1];result[:,:-1]|=mask[:,1:]
    return result


def _flood(seeds,domain):
    result=np.asarray(seeds,bool)&domain;front=result.copy()
    while np.any(front):
        front=_neighbors(front)&domain&~result
        result|=front
    return result


def _neighbor_sum(values,valid,wx,wy):
    result=np.zeros_like(values,dtype=np.float64)
    result[1:]+=np.where(valid[:-1],values[:-1],0.)*wy
    result[:-1]+=np.where(valid[1:],values[1:],0.)*wy
    result[:,1:]+=np.where(valid[:,:-1],values[:,:-1],0.)*wx
    result[:,:-1]+=np.where(valid[:,1:],values[:,1:],0.)*wx
    return result


def _harmonic(values,domain,pinned,wx,wy,tolerance,max_iterations):
    """Jacobi-preconditioned CG of the Dirichlet graph Laplacian."""
    unknown=domain&~pinned;count=int(np.count_nonzero(unknown))
    if not count:
        return values.copy(),dict(iterations=0,unknown_cells=0,relative_residual=0.,converged=True)
    degree=_neighbor_sum(np.ones_like(values),domain,wx,wy)
    rhs=_neighbor_sum(values,pinned,wx,wy)[unknown]
    def multiply(vector):
        full=np.zeros_like(values);full[unknown]=vector
        return (degree*full-_neighbor_sum(full,unknown,wx,wy))[unknown]
    x=values[unknown].copy();r=rhs-multiply(x);initial=float(np.linalg.norm(r))
    absolute_target=max(1.e-9,initial*tolerance)
    diagonal=np.maximum(degree[unknown],1.e-12)
    z=r/diagonal;p=z.copy();rz=float(np.dot(r,z));iterations=0
    for iteration in range(max_iterations):
        if float(np.linalg.norm(r))<=absolute_target:
            break
        ap=multiply(p);denominator=float(np.dot(p,ap))
        if not np.isfinite(denominator) or denominator<=1.e-24:
            break
        alpha=rz/denominator
        if not np.isfinite(alpha):break
        x+=alpha*p;r-=alpha*ap
        z=r/diagonal;next_rz=float(np.dot(r,z))
        p=z+(next_rz/max(rz,1.e-300))*p;rz=next_rz;iterations=iteration+1
    residual=float(np.linalg.norm(multiply(x)-rhs))
    result=values.copy();result[unknown]=x
    return result,dict(iterations=iterations,unknown_cells=count,
        initial_residual=initial,residual=residual,
        relative_residual=residual/max(initial,1.e-12),
        converged=bool(residual<=absolute_target*1.05))


def _endpoint_prior(field,known,domain,lower,upper,gray,gray_values,
                    lo,hi,wx,wy,tolerance,max_iterations):
    boundary=np.zeros_like(domain);boundary[0]=boundary[-1]=True
    boundary[:,0]=boundary[:,-1]=True
    exterior=_flood(boundary,~domain)
    silhouette=domain&_neighbors(exterior)
    x=np.linspace(lo[0],hi[0],domain.shape[1])[None,:]
    # Detect the exact first/last observed interval from the measured boxes.
    # No uniform image's constant distance is interpreted as motion velocity.
    intervals=np.unique(np.column_stack((lower[known],upper[known])).round(5),axis=0)
    intervals=intervals[(intervals[:,1]-intervals[:,0])>1.e-5]
    if len(intervals)<2:
        return field,dict(regions=[],warning='可识别的首尾观测角区间不足，未使用端点运动先验。')
    first=intervals[np.argmin(intervals[:,0])]
    last=intervals[np.argmax(intervals[:,1])]
    reports=[]
    for name,pair,side in (('first',first,1.),('last',last,-1.)):
        candidate=known&np.isclose(lower,pair[0],atol=2.e-4)&np.isclose(upper,pair[1],atol=2.e-4)
        # Adjacent temporal intervals identify the inner edge. Interior islands
        # with the same labels remain separate unless they reach the exterior.
        if name=='first':
            inner_neighbor=known&np.isclose(lower,pair[1],atol=.005)
            outer_value,inner_value=float(pair[0]),float(pair[1])
        else:
            inner_neighbor=known&np.isclose(upper,pair[0],atol=.005)
            outer_value,inner_value=float(pair[1]),float(pair[0])
        outer=candidate&silhouette&(x*side>0.)
        region=_flood(outer,candidate)
        inner=region&_neighbors(inner_neighbor)
        if not np.any(outer) or not np.any(inner):
            reports.append(dict(name=name,applied=False,candidate_cells=int(candidate.sum()),
                outer_pins=int(outer.sum()),inner_pins=int(inner.sum())))
            continue
        region&=_flood(inner,region);outer&=region;inner&=region
        if not np.any(region):
            reports.append(dict(name=name,applied=False,candidate_cells=int(candidate.sum())))
            continue
        pinned=outer|inner|(gray&region)
        initial=field.copy();initial[outer]=outer_value;initial[inner]=inner_value
        initial[gray&region]=gray_values[gray&region]
        solved,metrics=_harmonic(initial,region,pinned,wx,wy,tolerance,max_iterations)
        if not metrics['converged']:
            reports.append(dict(name=name,applied=False,warning='端点场未收敛，保留输入。',**metrics))
            continue
        field[region]=np.clip(solved[region],min(pair),max(pair))
        reports.append(dict(name=name,applied=True,candidate_cells=int(candidate.sum()),
            connected_region_cells=int(region.sum()),preserved_interior_cells=int(np.count_nonzero(candidate&~region)),
            outer_pins=int(outer.sum()),inner_pins=int(inner.sum()),gray_pins=int(np.count_nonzero(gray&region)),**metrics))
    return field,dict(regions=reports)


def regularize(coords,base_normals_face,fitted_normals_face,reliable_mask,
               lower_phase,upper_phase,source_gray_mask,eligible_mask,bounds,
               *,threshold=0.,vertical_values=None,size=512,smooth_weight=.08,
               endpoint_prior=True,tolerance=1.e-8,max_iterations=6000,
               protected_mask=None,fixed_mask=None):
    """Return ``(normals_face, metrics)`` without mutating any input.

    ``lower_phase`` and ``upper_phase`` are each N radians in the same
    continuous [-pi/2, pi/2] monotonic branch. Only reliable samples require
    finite bounds. ``source_gray_mask`` pins ALL actual source-gray samples to
    their initial fitted direction; callers should include protected edits in
    ``protected_mask`` too. ``bounds`` is (lo_xy, hi_xy), in eye-distance units.

    Eligibility must already exclude hidden/non-skin layers. Nonmonotonic
    measured points must be protected/excluded by the caller; this scalar
    field is deliberately not a general circular lighting reconstruction.
    ``vertical_values`` selects Ny explicitly; the default is zero, producing
    unit horizontal normals independent of light elevation. Fixed/source-gray
    samples retain their phase while using the selected vertical component.
    Zero reliable samples, nonzero thresholds or unsupported phase branches
    return unchanged fitted input with a warning.
    """
    started=time.perf_counter();original=np.asarray(fitted_normals_face)
    result=original.copy();metrics=dict(applied=False,method='CONSTRAINED_CROSSING_FIELD_AND_CONVERGED_HARMONIC',warnings=[])
    def unchanged(message):
        metrics['warnings'].append(message);metrics['seconds']=time.perf_counter()-started
        return result,metrics
    if abs(float(threshold))>1.e-8:
        return unchanged('当前连续场仅支持零明暗阈值，已保留原拟合结果。')
    p=np.asarray(coords,np.float64);base=np.asarray(base_normals_face,np.float64)
    fit=np.asarray(fitted_normals_face,np.float64);n=len(p)
    if p.shape!=(n,3) or base.shape!=p.shape or fit.shape!=p.shape:
        raise ValueError('连续场坐标与法线必须是相同尺寸的 N×3 数组。')
    arrays=[np.asarray(v) for v in (reliable_mask,lower_phase,upper_phase,source_gray_mask,eligible_mask)]
    if any(v.shape!=(n,) for v in arrays):
        raise ValueError('连续场资格、区间和保护数组尺寸不一致。')
    reliable,phase_lo,phase_hi,gray_mask,eligible=arrays
    eligible=eligible.astype(bool)&np.isfinite(p).all(1)&np.isfinite(fit).all(1)
    reliable=reliable.astype(bool)&eligible
    if np.count_nonzero(reliable)<8:
        return unchanged('可靠的单调阴影样本不足，已保留原拟合结果。')
    invalid=(~np.isfinite(phase_lo)|~np.isfinite(phase_hi)|(phase_lo>phase_hi)
             |(phase_lo<-.5*np.pi-1.e-5)|(phase_hi>.5*np.pi+1.e-5))
    if np.any(invalid&reliable):
        return unchanged('观测角区间包含不支持的圆周分支，已保留原拟合结果。')
    lo,hi=np.asarray(bounds[0],np.float64),np.asarray(bounds[1],np.float64)
    if lo.shape!=(2,) or hi.shape!=(2,) or not np.isfinite([lo,hi]).all() or np.any(hi-lo<=1.e-8):
        raise ValueError('连续场的物理范围无效。')
    size=int(size)
    if not 32<=size<=1024:
        raise ValueError('连续场尺寸必须在 32 到 1024 之间。')
    if not np.isfinite(float(smooth_weight)) or not float(smooth_weight)>0 or not 0<float(tolerance)<1:
        raise ValueError('连续场平滑权重或收敛容差无效。')
    protected=np.zeros(n,bool) if protected_mask is None else np.asarray(protected_mask,bool).copy()
    if protected.shape!=(n,):raise ValueError('连续场保护数组尺寸不一致。')
    if fixed_mask is not None:
        fixed=np.asarray(fixed_mask,bool)
        if fixed.shape!=(n,):raise ValueError('连续场固定数组尺寸不一致。')
        protected|=fixed
    protected|=np.asarray(gray_mask,bool)
    in_bounds=np.all(p[:,:2]>=lo,1)&np.all(p[:,:2]<=hi,1)
    eligible&=in_bounds;reliable&=eligible
    if np.count_nonzero(reliable)<8:
        return unchanged('连续场范围内没有足够的可靠样本，已保留原拟合结果。')
    step=(hi-lo)/(size-1);pixel=np.nan_to_num((p[:,:2]-lo)/step,nan=-1.,posinf=-1.,neginf=-1.)
    ij=np.clip(np.rint(pixel).astype(np.int64),0,size-1);flat=ij[:,1]*size+ij[:,0]
    ids=np.flatnonzero(reliable);eligible_ids=np.flatnonzero(eligible)
    transition=90.-np.rad2deg(np.arctan2(fit[:,0],fit[:,2]))
    # A tiny numerical interior margin handles the strict dark side of a
    # binary crossing. It is independent of native shading softness and is
    # much smaller than a texture subpixel's inferred light interval.
    margin=np.minimum(1.e-5,np.maximum(phase_hi[ids]-phase_lo[ids],0.)*.1)
    lower=90.-np.rad2deg(phase_hi[ids]-margin);upper=90.-np.rad2deg(phase_lo[ids]+margin)
    cells=flat[ids];counts=np.bincount(cells,minlength=size*size)
    means=np.bincount(cells,weights=transition[ids],minlength=size*size)/np.maximum(counts,1)
    low=np.full(size*size,-np.inf);high=np.full(size*size,np.inf)
    np.maximum.at(low,cells,lower);np.minimum.at(high,cells,upper)
    conflict=(counts>0)&(low>high)
    low[conflict]=means[conflict];high[conflict]=means[conflict]
    known=(counts>0).reshape(size,size);means=means.reshape(size,size)
    low=low.reshape(size,size);high=high.reshape(size,size)
    observed_low=low.copy();observed_high=high.copy()
    # Domain includes each visible sample's bilinear footprint. It neither
    # bridges rear layers nor takes adjacency from packed UV coordinates.
    domain=np.zeros((size,size),bool)
    a=np.clip(np.floor(pixel[eligible_ids]).astype(int),0,size-1)
    b=np.minimum(a+1,size-1)
    for dx,dy in ((0,0),(1,0),(0,1),(1,1)):
        domain[np.where(dy,b[:,1],a[:,1]),np.where(dx,b[:,0],a[:,0])]=True
    domain|=known
    reachable=_flood(known,domain);unanchored=int(np.count_nonzero(domain&~reachable));domain=reachable
    gray_ids=np.flatnonzero(protected&reliable)
    gray_count=np.bincount(flat[gray_ids],minlength=size*size)
    gray_sum=np.bincount(flat[gray_ids],weights=transition[gray_ids],minlength=size*size)
    gray=(gray_count>0).reshape(size,size);gray_values=(gray_sum/np.maximum(gray_count,1)).reshape(size,size)
    low[gray]=high[gray]=gray_values[gray]
    field=np.where(known,np.clip(means,low,high),0.)
    # Scale both physical-axis Laplacian weights together so smooth_weight has
    # a stable meaning while still respecting the chart aspect ratio.
    wx=1./step[0]**2;wy=1./step[1]**2;scale=(wx+wy)*.5;wx/=scale;wy/=scale
    deg=_neighbor_sum(np.ones_like(field),known,wx,wy)
    checker=np.indices(field.shape).sum(0)%2;last_change=np.inf
    dynamic_iterations=0
    for iteration in range(min(max_iterations,2000)):
        old=field.copy()
        for parity in (0,1):
            proposed=(_neighbor_sum(field,known,wx,wy)+smooth_weight*means)/(deg+smooth_weight)
            proposed=np.clip(proposed,low,high)
            take=known&(checker==parity);field[take]=proposed[take]
        last_change=float(np.max(abs(field[known]-old[known]),initial=0.));dynamic_iterations=iteration+1
        if last_change<1.e-5:break
    endpoint_metrics=dict(regions=[])
    if endpoint_prior:
        field,endpoint_metrics=_endpoint_prior(field,known,domain,observed_low,observed_high,gray,gray_values,
            lo,hi,wx,wy,tolerance,max_iterations)
    if np.any(domain&~known):
        field[domain&~known]=float(np.mean(field[known]))
    field,harmonic=_harmonic(field,domain,known,wx,wy,tolerance,max_iterations)
    if not harmonic['converged']:
        metrics['harmonic']=harmonic
        return unchanged('未知皮肤连续场未达到收敛要求，已保留原拟合结果。')
    q=np.clip(pixel,0,size-1);a=np.floor(q).astype(int);b=np.minimum(a+1,size-1);fraction=q-a
    sampled=np.zeros(n);weight=np.zeros(n)
    for dx,dy,w in ((0,0,(1-fraction[:,0])*(1-fraction[:,1])),(1,0,fraction[:,0]*(1-fraction[:,1])),
                    (0,1,(1-fraction[:,0])*fraction[:,1]),(1,1,fraction[:,0]*fraction[:,1])):
        x=np.where(dx,b[:,0],a[:,0]);y=np.where(dy,b[:,1],a[:,1]);w=w*domain[y,x]
        sampled+=field[y,x]*w;weight+=w
    sampled/=np.maximum(weight,1.e-12)
    sampled[ids]=np.clip(sampled[ids],lower,upper)
    vertical=np.zeros(n,np.float64) if vertical_values is None else np.asarray(vertical_values,np.float64)
    if vertical.shape!=(n,) or not np.isfinite(vertical[eligible]).all():
        raise ValueError('连续场的垂直法线分量无效。')
    changed=eligible&(weight>1.e-8)&~protected
    radius=np.sqrt(np.maximum(0.,1.-np.clip(vertical[changed],-1.,1.)**2))
    angle=np.deg2rad(90.-sampled[changed])
    result[changed,0]=radius*np.sin(angle);result[changed,1]=np.clip(vertical[changed],-1.,1.);result[changed,2]=radius*np.cos(angle)
    # The final per-point projection is essential: a chart cell straddling a
    # measured light boundary cannot share one constant interval on both sides.
    fixed_eligible=protected&eligible
    fixed_angle=np.arctan2(fit[fixed_eligible,0],fit[fixed_eligible,2])
    fixed_y=np.clip(vertical[fixed_eligible],-1.,1.)
    fixed_radius=np.sqrt(np.maximum(0.,1.-fixed_y**2))
    result[fixed_eligible,0]=fixed_radius*np.sin(fixed_angle)
    result[fixed_eligible,1]=fixed_y
    result[fixed_eligible,2]=fixed_radius*np.cos(fixed_angle)
    metrics.update(applied=True,reliable_samples=int(len(ids)),changed_samples=int(changed.sum()),
        gray_or_protected_samples=int(np.count_nonzero(protected&eligible)),chart_size=size,
        known_cells=int(known.sum()),domain_cells=int(domain.sum()),conflicting_cells=int(conflict.sum()),
        unanchored_cells_preserved=unanchored,dynamic_iterations=dynamic_iterations,
        dynamic_final_change_degrees=last_change,endpoint=endpoint_metrics,harmonic=harmonic,
        seconds=time.perf_counter()-started)
    if last_change>=1.e-5:
        metrics['warnings'].append('观测区平滑达到迭代上限；原始观测角区间仍逐点保留。')
    return result,metrics
