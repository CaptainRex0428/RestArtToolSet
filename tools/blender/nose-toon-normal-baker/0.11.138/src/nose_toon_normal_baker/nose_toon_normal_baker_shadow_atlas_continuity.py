"""Geometry-space continuation of fitted horizontal normals, numpy only.

This chart never samples a reference image or UV. Callers retain responsibility
for exterior-skin, protection and front/back eligibility. XY is expressed in
the same normalized anatomical face frame as the fitted normals.
"""
import numpy as np


def _unit(v, fallback=None):
    v=np.asarray(v,np.float64)
    length=np.linalg.norm(v,axis=-1,keepdims=True)
    if fallback is None:
        fallback=np.zeros_like(v);fallback[...,1]=1.
    return np.where(length>1.e-10,v/np.maximum(length,1.e-10),fallback)


def _nearest_grid(seed,px,py,xs,ys):
    """Jump flooding with physical XY distances and deterministic tie breaks."""
    h,w=seed.shape;best=seed.copy();yy,xx=np.meshgrid(ys,xs,indexing='ij')
    distance=np.where(best>=0,(xx-px[np.maximum(best,0)])**2+(yy-py[np.maximum(best,0)])**2,np.inf)
    step=1 << (max(h,w)-1).bit_length()
    while step>=1:
        old=best.copy()
        for dy,dx in ((-1,-1),(-1,0),(-1,1),(0,-1),(0,1),(1,-1),(1,0),(1,1)):
            sy=dy*step;sx=dx*step
            y0=max(0,sy);y1=min(h,h+sy);x0=max(0,sx);x1=min(w,w+sx)
            if y0>=y1 or x0>=x1:continue
            candidate=old[y0-sy:y1-sy,x0-sx:x1-sx];safe=np.maximum(candidate,0)
            d=(xx[y0:y1,x0:x1]-px[safe])**2+(yy[y0:y1,x0:x1]-py[safe])**2
            prior=distance[y0:y1,x0:x1];current=best[y0:y1,x0:x1]
            take=(candidate>=0)&((d<prior-1.e-15)|((abs(d-prior)<=1.e-15)&((current<0)|(candidate<current))))
            current[take]=candidate[take];prior[take]=d[take]
        step//=2
    return best


def build(coords,fitted_normals,donor_mask,bounds,size=512):
    """Build one reusable face chart; duplicate UV samples do not split seams.

    Bounds is (lo2, hi2), in eye-separation units. Known cells remain fixed;
    interpolation smooths only the continuation outside those cells.
    """
    p=np.asarray(coords,np.float64);n=np.asarray(fitted_normals,np.float64)
    take=np.asarray(donor_mask,bool).copy();lo=np.asarray(bounds[0],np.float64);hi=np.asarray(bounds[1],np.float64)
    if p.ndim!=2 or p.shape[1]!=3 or n.shape!=p.shape or take.shape!=(len(p),):
        raise ValueError('法线延拓数组尺寸不一致')
    if lo.shape!=(2,) or hi.shape!=(2,) or not np.isfinite([lo,hi]).all() or np.any(hi<=lo):
        raise ValueError('法线延拓范围无效')
    size=int(size)
    if size<8 or size>2048:raise ValueError('法线延拓网格尺寸必须在 8 至 2048 之间')
    take &= np.isfinite(p).all(1)&np.isfinite(n).all(1)&(np.linalg.norm(n[:,(0,2)],axis=1)>1.e-8)
    take &= np.all(p[:,:2]>=lo,axis=1)&np.all(p[:,:2]<=hi,axis=1)
    if not np.any(take):
        return dict(valid=False,lo=lo,hi=hi,size=size,donor_count=0)
    p=p[take];direction=_unit(n[take][:,(0,2)])
    step=(hi-lo)/(size-1);ij=np.rint((p[:,:2]-lo)/step).astype(np.int32);flat=ij[:,1]*size+ij[:,0]
    # Deduplicate coincident geometric samples so duplicated UV boundaries do
    # not receive extra weight. Conflicting directions remain separate evidence.
    key=np.round(np.column_stack((p[:,:2],direction)),10)
    _,unique=np.unique(key,axis=0,return_index=True)
    p=p[unique];direction=direction[unique];flat=flat[unique]
    cells,inverse=np.unique(flat,return_inverse=True);count=np.bincount(inverse)
    sums=np.column_stack([np.bincount(inverse,weights=direction[:,k]) for k in range(2)])
    donor_xy=np.column_stack([np.bincount(inverse,weights=p[:,k])/count for k in range(2)])
    # Exact cancellation is ambiguous; select a deterministic real direction,
    # rather than constructing a zero normal or depending on input UV ordering.
    ordering=np.lexsort((direction[:,1],direction[:,0],inverse));ordered=inverse[ordering]
    first=np.r_[True,ordered[1:]!=ordered[:-1]];fallback=direction[ordering[first]]
    donor_direction=_unit(sums,fallback)
    known=np.zeros(size*size,bool);known[cells]=True;known=known.reshape(size,size)
    seed=np.full(size*size,-1,np.int32);seed[cells]=np.arange(len(cells));seed=seed.reshape(size,size)
    xs=np.linspace(lo[0],hi[0],size);ys=np.linspace(lo[1],hi[1],size)
    nearest=_nearest_grid(seed,donor_xy[:,0],donor_xy[:,1],xs,ys)
    field=donor_direction[nearest].copy();nearest_direction=field.copy()
    # Harmonic circular continuation. Respect the physical chart aspect ratio
    # and pin all observed cells, including sharp artist-designed boundaries.
    wx=1./step[0]**2;wy=1./step[1]**2
    relax=~known
    for _ in range(32):
        padded=np.pad(field,((1,1),(1,1),(0,0)),mode='edge')
        total=(padded[1:-1,:-2]+padded[1:-1,2:])*wx+(padded[:-2,1:-1]+padded[2:,1:-1])*wy
        average=total/(2*(wx+wy))
        # Under opposed angular constraints, avoid amplifying numerical noise
        # around a vanishing vector. Fall back to its nearest observed branch.
        length=np.linalg.norm(average,axis=-1)
        smoothed=_unit(average,nearest_direction)
        smoothed[length<.05]=nearest_direction[length<.05]
        field[relax]=smoothed[relax]
    return dict(valid=True,lo=lo,hi=hi,size=size,step=step,
        direction=field.astype(np.float32),nearest=nearest,donor_xy=donor_xy,
        donor_direction=donor_direction.astype(np.float32),known=known,
        donor_count=int(len(p)),donor_cells=int(len(cells)))


def sample(coords,field):
    """Return unit horizontal (x,z), donor distance in face units, validity."""
    p=np.asarray(coords,np.float64)
    if p.ndim!=2 or p.shape[1]!=3:raise ValueError('法线延拓查询坐标必须为 N×3')
    result=np.zeros((len(p),2),np.float32);result[:,1]=1.
    distance=np.full(len(p),np.inf,np.float32);valid=np.zeros(len(p),bool)
    if not field.get('valid'):return result,distance,valid
    lo,hi=field['lo'],field['hi'];size=field['size']
    valid=np.isfinite(p).all(1)&np.all(p[:,:2]>=lo,axis=1)&np.all(p[:,:2]<=hi,axis=1)
    for begin in range(0,len(p),32768):
        end=min(len(p),begin+32768);selected=np.flatnonzero(valid[begin:end])+begin
        if not len(selected):continue
        xy=(p[selected,:2]-lo)/(hi-lo)*(size-1);a=np.floor(xy).astype(int);b=np.minimum(a+1,size-1);f=xy-a
        indices=(field['nearest'][a[:,1],a[:,0]],field['nearest'][a[:,1],b[:,0]],field['nearest'][b[:,1],a[:,0]],field['nearest'][b[:,1],b[:,0]])
        candidates=np.stack(indices,axis=1);dp=field['donor_xy'][candidates]-p[selected,None,:2];d2=np.sum(dp*dp,axis=-1)
        choice=np.argmin(d2,axis=1);nearest=candidates[np.arange(len(selected)),choice]
        distance[selected]=np.sqrt(d2[np.arange(len(selected)),choice])
        values=(field['direction'][a[:,1],a[:,0]],field['direction'][a[:,1],b[:,0]],field['direction'][b[:,1],a[:,0]],field['direction'][b[:,1],b[:,0]])
        v=values[0]*((1-f[:,0])*(1-f[:,1]))[:,None]+values[1]*(f[:,0]*(1-f[:,1]))[:,None]+values[2]*((1-f[:,0])*f[:,1])[:,None]+values[3]*(f[:,0]*f[:,1])[:,None]
        result[selected]=_unit(v,field['donor_direction'][nearest])
    return result,distance,valid


def _box_morphology(mask, radius_x, radius_y, dilate):
    """Binary rectangular morphology with zero exterior, O(chart pixels).

    An integral image avoids a Python loop per kernel element. The rectangular
    structuring element is measured independently on the two physical axes;
    this is deliberately conservative for narrow diagonal strips too.
    """
    rx, ry = int(radius_x), int(radius_y)
    if rx == 0 and ry == 0:
        return mask.copy()
    h, w = mask.shape
    if not dilate and (2*rx+1 > w or 2*ry+1 > h):
        return np.zeros_like(mask, dtype=bool)
    padded = np.pad(mask.astype(np.int32), ((ry, ry), (rx, rx)), constant_values=0)
    integral = np.pad(padded, ((1, 0), (1, 0)), constant_values=0)
    integral = np.cumsum(np.cumsum(integral, axis=0, dtype=np.int32), axis=1, dtype=np.int32)
    kh, kw = 2*ry+1, 2*rx+1
    count = (integral[kh:kh+h, kw:kw+w]-integral[:h, kw:kw+w]
             -integral[kh:kh+h, :w]+integral[:h, :w])
    return count > 0 if dilate else count == kh*kw


def supported_static_donors(coords, static_mask, bounds, size=512,
                            min_thickness=.07, close_radius=.012,
                            min_fraction=.6, sample_mask=None):
    """Return static points supported by a physically broad 2-D static patch.

    This mask is ONLY for continuing normals into unmeasured geometry seams.
    The caller keeps every originally fitted normal, including thin static
    marks rejected here; reliable changing-shadow donors use their own chart.

    Coordinates and bounds use the normalized face frame (one eye separation
    is one unit), exactly as :func:`build`. ``sample_mask`` optionally excludes
    uncovered/non-face placeholders from the cell occupancy denominator.
    Otherwise every finite, in-bounds point counts as an observed sample.

    Scatter static occupancy to one shared geometric chart, close holes with
    physical ``close_radius``, then open with a square whose physical width
    is at least ``min_thickness`` on BOTH axes. Broad caps survive; narrow
    lines cannot become seeds for broad unsupported shadow continuation. No
    anatomical region, image darkness, UV island or input normal is modified.
    """
    p = np.asarray(coords, np.float64)
    static = np.asarray(static_mask, bool).copy()
    lo, hi = np.asarray(bounds[0], np.float64), np.asarray(bounds[1], np.float64)
    if p.ndim != 2 or p.shape[1] != 3 or static.shape != (len(p),):
        raise ValueError('静态阴影支持度数组尺寸不一致')
    if lo.shape != (2,) or hi.shape != (2,) or not np.isfinite([lo, hi]).all() or np.any(hi <= lo):
        raise ValueError('静态阴影支持度范围无效')
    size = int(size)
    if size < 8 or size > 2048:
        raise ValueError('静态阴影支持度网格尺寸必须在 8 至 2048 之间')
    if (not np.isfinite([min_thickness, close_radius, min_fraction]).all()
            or min_thickness <= 0 or close_radius < 0 or not 0 < min_fraction <= 1):
        raise ValueError('静态阴影厚度、闭合半径或占比无效')
    observed = np.isfinite(p).all(axis=1)
    observed &= np.all(p[:, :2] >= lo, axis=1) & np.all(p[:, :2] <= hi, axis=1)
    if sample_mask is not None:
        supplied = np.asarray(sample_mask, bool)
        if supplied.shape != (len(p),):
            raise ValueError('静态阴影观测掩码尺寸不一致')
        observed &= supplied
    static &= observed
    result = np.zeros(len(p), bool)
    if not np.any(static):
        return result
    step = (hi-lo)/(size-1)
    selected = np.flatnonzero(observed)
    pixel = np.rint((p[selected, :2]-lo)/step).astype(np.int32)
    flat = pixel[:, 1]*size+pixel[:, 0]
    count = np.bincount(flat, minlength=size*size)
    static_count = np.bincount(flat, weights=static[selected].astype(np.float64), minlength=size*size)
    supported = ((count > 0) & (static_count >= min_fraction*count)).reshape(size, size)
    # Closing repairs only small scatter/sampling holes. It does not turn a
    # sparse narrow line into a broad region: opening below still requires a
    # genuine 2-D interior at the requested anatomical scale.
    closing = np.ceil(close_radius/step).astype(int)
    if np.any(closing):
        # Preserve a broad patch at the finite chart boundary during closing;
        # opening subsequently retains the usual zero-exterior semantics.
        rx, ry = map(int, closing)
        padded = np.pad(supported, ((ry, ry), (rx, rx)), mode='edge')
        padded = _box_morphology(padded, rx, ry, True)
        padded = _box_morphology(padded, rx, ry, False)
        supported = padded[ry:ry+size, rx:rx+size]
    opening = np.ceil((min_thickness*.5)/step).astype(int)
    rx, ry = map(int, opening)
    supported = _box_morphology(supported, rx, ry, False)
    supported = _box_morphology(supported, rx, ry, True)
    accepted = supported[pixel[:, 1], pixel[:, 0]]
    result[selected] = static[selected] & accepted
    return result
