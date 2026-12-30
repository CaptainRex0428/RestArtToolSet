"""Numpy-only inverse horizontal toon lighting, with no Blender state changes.

Images and image coordinates use TOP-LEFT origin. Face coordinates use viewer
right, up, toward viewer. A positive light angle moves toward viewer LEFT.
The binary observations constrain normals; they are not height maps or normals.
"""
from __future__ import annotations

import re
import numpy as np


class Cancelled(RuntimeError):
    pass


def natural_key(path):
    return [int(p) if p.isdigit() else p.lower() for p in re.split(r"(\d+)", str(path))]


def _progress(callback, fraction, message):
    if callback is not None and callback(float(fraction), message) is False:
        raise Cancelled("阴影图集生成已取消")


def _images(images):
    a = np.asarray(images, dtype=np.float32)
    if a.ndim != 3 or len(a) < 2 or min(a.shape[1:]) < 8:
        raise ValueError("至少需要两张相同尺寸的灰度参考图")
    if not np.isfinite(a).all():
        raise ValueError("参考图包含无效像素")
    if a.min() >= 0 and a.max() <= 1:
        return a
    return np.clip(a, 0, 1)


def sample_image(image, uv):
    """Bilinear sample; image may be H,W or H,W,C. Coordinates [0,1]."""
    a = np.asarray(image)
    p = np.asarray(uv, np.float32)
    h, w = a.shape[:2]
    x = np.clip(p[..., 0], 0, 1) * (w - 1)
    y = np.clip(p[..., 1], 0, 1) * (h - 1)
    x0, y0 = x.astype(np.int32), y.astype(np.int32)
    x1, y1 = np.minimum(x0 + 1, w - 1), np.minimum(y0 + 1, h - 1)
    fx, fy = x - x0, y - y0
    if a.ndim == 3:
        fx, fy = fx[..., None], fy[..., None]
    return ((a[y0, x0] * (1-fx) + a[y0, x1] * fx) * (1-fy)
            + (a[y1, x0] * (1-fx) + a[y1, x1] * fx) * fy).astype(np.float32)


def analyze_reference(images):
    """Find a shared central face silhouette; report heuristic landmarks honestly.

    This deliberately excludes border strips/rectangular UV islands. It is a
    conservative initialization, not a claimed semantic face detector. User
    alignment preview remains essential for a different atlas layout.
    """
    a = _images(images)
    h, w = a.shape[1:]
    # Aggregate instead of allowing the projected face to move in each frame.
    dark = np.min(a, axis=0) < .4
    cx = w // 2
    central = np.mean(dark[:, int(w*.42):int(w*.58)], axis=1)
    candidates = np.flatnonzero((central > .65) & (np.arange(h) > h*.1)
                               & (np.arange(h) < h*.6))
    top = int(candidates[0]) if len(candidates) else int(h*.16)
    full = np.mean(dark, axis=1)
    ends = np.flatnonzero((full > .965) & (np.arange(h) > max(h*.55, top+h*.25)))
    bottom = int(ends[0]) if len(ends) else int(h*.86)
    bottom = max(bottom, top + int(h*.25))
    valid = np.zeros((h, w), bool)
    spans = []
    for y in range(top, bottom):
        row = dark[y]
        if not row[cx]:
            continue
        left_white = np.flatnonzero(~row[:cx])
        right_white = np.flatnonzero(~row[cx:])
        left = int(left_white[-1]+1) if len(left_white) else 0
        right = int(cx+right_white[0]) if len(right_white) else w
        # A rectangular island may touch one side of the face. Its opposite
        # half supplies a conservative envelope rather than swallowing it.
        half = min(cx-left, right-cx, int(w*.48))
        if half > w*.025:
            left, right = cx-half, cx+half
            valid[y, left:right] = True
            spans.append((left, right))
    if not spans or np.count_nonzero(valid) < h*w*.04:
        raise ValueError("无法可靠找到中央脸部轮廓；请使用清晰、同一布局的脸部参考图")
    left = min(s[0] for s in spans)
    right = max(s[1] for s in spans)
    bounds = (left/(w-1), top/(h-1), (right-1)/(w-1), (bottom-1)/(h-1))
    x0, y0, x1, y1 = bounds
    landmarks = {name: (x0+x*(x1-x0), y0+y*(y1-y0)) for name,x,y in
                 (("left_eye", .32, .40), ("right_eye", .68, .40), ("nose", .5, .60))}
    return {"bounds": bounds, "valid_mask": valid, "landmarks": landmarks,
            "landmark_confidence": {k: 0.0 for k in landmarks},
            "confidence": .45, "warnings": ["眼睛和鼻子点为轮廓比例估计，未可靠识别五官；请在叠加预览中校准。"],
            "origin": "TOP_LEFT"}


def map_face_uv(face_uv, analysis, offset=(0, 0), scale=(1, 1), landmark_offsets=None,
                landmarks=None):
    """Map normalized projected face rectangle (Y UP) into reference image.

    Optional three control pairs are {reference:(image u,v), target:(face u,v)}.
    Their residual displacements use inverse-distance interpolation and one
    shared mapping for every frame. Nonpositive scale is rejected.
    """
    uv = np.asarray(face_uv, np.float32)
    scl = np.asarray(scale, np.float32)
    if np.any(scl <= 0) or not np.isfinite(scl).all():
        raise ValueError("对齐缩放必须大于零")
    x0,y0,x1,y1 = analysis["bounds"]
    size = np.asarray((x1-x0, y1-y0), np.float32)
    p = np.column_stack((uv[:,0], 1-uv[:,1]))
    p = (.5 + (p-.5)/scl + np.asarray(offset))*size + (x0,y0)
    if landmarks:
        anchors, residuals = [], []
        for pair in landmarks:
            t = pair["target"]
            base = (.5+(np.array((t[0],1-t[1]))-.5)/scl+offset)*size+(x0,y0)
            anchors.append(base)
            residuals.append(np.asarray(pair["reference"])-base)
        anchors, residuals = np.asarray(anchors), np.asarray(residuals)
    elif landmark_offsets is not None:
        anchors = np.asarray(list(analysis["landmarks"].values()), np.float32)
        residuals = np.asarray(landmark_offsets, np.float32)
    else:
        return p.astype(np.float32)
    weights = 1 / np.maximum(np.sum((p[:,None,:]-anchors[None,:,:])**2, axis=2), 1e-10)
    p += (weights @ residuals) / np.sum(weights,axis=1)[:,None]
    return p.astype(np.float32)


def _signed_distance(mask, valid=None):
    """Approximate Euclidean signed boundary distance, numpy jump flooding.

    Positive means lit. Used solely for interpolation between known crossing
    angles, never used as a substitute for the original light/shadow labels.
    Only a light/dark transition whose BOTH pixels belong to the reference face
    is a shadow boundary. Texture backgrounds, UV islands and face silhouettes
    cannot become additional interpolation events at the temples or jaw.
    """
    m = np.asarray(mask, bool)
    h,w = m.shape
    v = np.ones_like(m) if valid is None else np.asarray(valid,bool)
    if v.shape != m.shape:
        raise ValueError("阴影距离的有效脸部区域尺寸不一致")
    edge = np.zeros_like(m)
    edge[1:] |= (m[1:] != m[:-1]) & v[1:] & v[:-1]
    edge[:-1] |= (m[1:] != m[:-1]) & v[1:] & v[:-1]
    edge[:,1:] |= (m[:,1:] != m[:,:-1]) & v[:,1:] & v[:,:-1]
    edge[:,:-1] |= (m[:,1:] != m[:,:-1]) & v[:,1:] & v[:,:-1]
    if not edge.any():
        # A completely bright/dark face has no internal edge. The image corner
        # may have the opposite background color; never borrow its sign.
        return (max(h,w)*np.where(m,1.,-1.)).astype(np.float32)
    yy,xx = np.indices((h,w), dtype=np.int32)
    by = np.where(edge, yy, -100000)
    bx = np.where(edge, xx, -100000)
    best = np.where(edge, 0, np.inf).astype(np.float32)
    step = 1 << (max(h,w)-1).bit_length()
    while step >= 1:
        oldy, oldx = by.copy(), bx.copy()
        for dy,dx in ((-1,-1),(-1,0),(-1,1),(0,-1),(0,1),(1,-1),(1,0),(1,1)):
            sy,sx = dy*step,dx*step
            if abs(sy)>=h or abs(sx)>=w:
                continue
            yd = slice(max(0,-sy), min(h,h-sy)); ys = slice(max(0,sy), min(h,h+sy))
            xd = slice(max(0,-sx), min(w,w-sx)); xs = slice(max(0,sx), min(w,w+sx))
            cy,cx = oldy[ys,xs],oldx[ys,xs]
            dist = (cy.astype(np.float32)-yy[yd,xd])**2+(cx.astype(np.float32)-xx[yd,xd])**2
            take = (cy>=0)&(dist<best[yd,xd])
            best[yd,xd] = np.where(take,dist,best[yd,xd])
            by[yd,xd] = np.where(take,cy,by[yd,xd])
            bx[yd,xd] = np.where(take,cx,bx[yd,xd])
        step //= 2
    return (np.sqrt(best)+.5)*np.where(m,1.,-1.)


def _coherent_endpoint_fraction(prepared,coords,first,fraction,frame_count):
    fields=prepared.get('endpoint_fraction');support=prepared.get('endpoint_support')
    if fields is None or support is None:return fraction
    result=fraction.copy()
    for slot,interval in enumerate((0,frame_count-2)):
        weight=sample_image(support[slot],coords)
        active=(first==interval)&(weight>1.e-6)
        if np.any(active):
            values=sample_image(fields[slot],coords)/np.maximum(weight,1.e-8)
            result[active]=np.clip(values[active],1.e-5,1.-1.e-5)
    return result


def prepare_reference(images, progress=None, max_distance_size=384, analysis=None):
    """One-time reference preparation; all image samples retain full resolution."""
    a = _images(images)
    analysis = analyze_reference(a) if analysis is None else dict(analysis)
    h,w = a.shape[1:]
    stride = max(1, int(np.ceil(max(h,w)/max_distance_size)))
    valid=np.asarray(analysis['valid_mask'],bool)
    if valid.shape!=(h,w):
        raise ValueError("参考图与有效脸部区域尺寸不一致")
    distance_valid=valid[::stride,::stride]
    distances = []
    for k,im in enumerate(a):
        _progress(progress, k/len(a), "分析阴影边界 %d/%d"%(k+1,len(a)))
        distances.append(_signed_distance(im[::stride,::stride]>=.5,distance_valid))
    analysis["distances"] = np.asarray(distances,np.float32)
    # A uniformly bright/dark endpoint gives no measured boundary velocity.
    # Its constant distance can make a thin exterior strip cross later than
    # the adjacent interior, producing a detached rim between authored angles.
    # Resolve only those peripheral first/last-interval ambiguities: the shadow
    # advances from the outer silhouette inward. Interior isolated eye/nose/
    # cheek features and every measured light/dark label remain unconstrained
    # by this prior. These fields are built once, never during brush events.
    labels=a[:,::stride,::stride]>=.5
    falls=labels[:-1]&~labels[1:]
    reliable=distance_valid & labels[0] & ~labels[-1] & (np.sum(falls,axis=0)==1)
    reliable &= ~np.any(labels[1:]&~labels[:-1],axis=0)
    first=np.argmax(falls,axis=0)
    fraction_fields=np.zeros((2,)+distance_valid.shape,np.float32)
    support_fields=np.zeros_like(fraction_fields)
    if len(a)>=3 and np.any(distance_valid):
        uniform=(bool(np.all(labels[0][distance_valid])),bool(np.all(~labels[-1][distance_valid])))
        for slot,interval in enumerate((0,len(a)-2)):
            if not uniform[slot]:continue
            da=np.abs(distances[interval]);db=np.abs(distances[interval+1])
            fraction=da/np.maximum(da+db,1.e-8)
            eligible=reliable&(first==interval)
            connected=np.zeros_like(eligible);stack=[]
            for row in range(len(distance_valid)):
                ids=np.flatnonzero(distance_valid[row])
                if not len(ids):continue
                x=int(ids[-1] if slot==0 else ids[0])
                if eligible[row,x]:connected[row,x]=True;stack.append((row,x))
            # Trace the actual 2D peripheral component. A small different-
            # interval point at the silhouette must not cut a whole unsupported
            # horizontal stripe across otherwise connected skin. Independent
            # closed eye/nose/cheek islands have no exterior seed and stay out.
            while stack:
                y,x=stack.pop()
                for ny,nx in ((y-1,x),(y+1,x),(y,x-1),(y,x+1)):
                    if (0<=ny<eligible.shape[0] and 0<=nx<eligible.shape[1]
                            and eligible[ny,nx] and not connected[ny,nx]):
                        connected[ny,nx]=True;stack.append((ny,nx))
            for row in range(len(distance_valid)):
                run=np.flatnonzero(connected[row])
                if len(run)<2:continue
                values=fraction[row,run]
                coherent=(np.minimum.accumulate(values) if slot==0
                          else np.maximum.accumulate(values[::-1])[::-1])
                fraction_fields[slot,row,run]=coherent
                support_fields[slot,row,run]=1.
    analysis['endpoint_fraction']=fraction_fields
    analysis['endpoint_support']=support_fields
    analysis['endpoint_coherent_pixels']=int(np.count_nonzero(support_fields))
    analysis["_validated_images_id"] = id(a)
    _progress(progress,1,"阴影边界分析完成")
    return analysis


def shade_normals(normals, angles_deg, threshold=0., softness=0.):
    n = np.asarray(normals,np.float32)
    rad = np.deg2rad(np.asarray(angles_deg,np.float32))
    dot = -n[:,0,None]*np.sin(rad)+n[:,2,None]*np.cos(rad)
    if softness <= 0:
        return (dot>=threshold).astype(np.float32)
    t = np.clip((dot-threshold)/max(2*softness,1e-8)+.5,0,1)
    return t*t*(3-2*t)


def _wrap(a):
    return (a+np.pi)%(2*np.pi)-np.pi


def _fit_angles(observed, angles, preferred, radius, threshold, primary_count=None):
    """Exact binary classification interval lookup; prior chooses within interval.

    For nonzero threshold, horizontal magnitude buckets choose a candidate
    interval; its endpoints are then recomputed using the exact magnitude.
    When primary_count is set, imported observations precede inferred mirror
    observations. Minimize imported mismatches first, mirror mismatches second,
    and angular displacement from the prior last. A mirrored assumption must
    never sacrifice a feasible observation from an actual reference image.
    """
    n,k = observed.shape
    primary_count = k if primary_count is None else int(primary_count)
    if not 1 <= primary_count <= k:
        raise ValueError("主参考约束数量必须在有效观测范围内")
    if k > 62:
        raise ValueError("首版最多支持 31 张参考图（包含另一侧对称约束）")
    bits = observed >= .5
    powers = np.left_shift(np.uint64(1),np.arange(k,dtype=np.uint64))
    codes = np.sum(bits*powers,axis=1,dtype=np.uint64)
    if abs(threshold)<1e-8:
        amp_codes=np.zeros(n,np.int32)
    else:
        # Interval topology changes when two angular events cross. Bucket in
        # half-angle, splitting at EVERY such crossing; radius buckets alone
        # lose feasible intervals close to the lighting threshold.
        critical=np.mod((angles[:,None]-angles[None,:])/2,np.pi).ravel()
        boundaries=np.unique(np.r_[np.linspace(0,np.pi,257),critical])
        halves=np.arccos(np.clip(threshold/np.maximum(radius,1e-12),-1,1))
        amp_codes=np.searchsorted(boundaries,halves,side='right')
    result = preferred.copy()
    for amp_code in np.unique(amp_codes):
        ids = np.flatnonzero(amp_codes==amp_code)
        # Magnitudes too small to cross the threshold have no directional
        # solution. Do not let their bucket suppress nearby feasible points.
        if abs(threshold)>=1e-8:
            ids=ids[radius[ids]>abs(threshold)+1e-8]
            if not len(ids):
                continue
        amp = 1. if abs(threshold)<1e-8 else float(np.mean(radius[ids]))
        if abs(threshold) >= amp:
            continue
        half = np.arccos(np.clip(threshold/amp,-1,1))
        events = np.concatenate(([-np.pi,np.pi],_wrap(-angles-half),_wrap(-angles+half)))
        order = np.argsort(events)
        sorted_events = events[order]
        lo,hi = sorted_events[:-1],sorted_events[1:]
        mids = (lo+hi)/2
        patterns = amp*np.cos(mids[:,None]+angles[None,:]) >= threshold
        unique_codes,inv = np.unique(codes[ids],return_inverse=True)
        targets = (unique_codes[:,None]&powers)!=0
        disagreements = targets[:,None,:]!=patterns[None,:,:]
        secondary_count = k-primary_count
        # Integer lexicographic cost: improving one primary label outweighs
        # every possible secondary improvement. Do not use a soft blend here.
        costs = (np.count_nonzero(disagreements[:,:,:primary_count],axis=2)
                 * (secondary_count+1)
                 + np.count_nonzero(disagreements[:,:,primary_count:],axis=2))
        # Mirrored 0/180 degrees and repeated events create empty intervals.
        # Their endpoint convention must never win over a nonempty interval.
        costs[:, hi-lo<=1e-7] = primary_count*(secondary_count+1)+secondary_count+1
        minima = costs.min(axis=1)
        for group,code in enumerate(unique_codes):
            pts = ids[inv==group]
            allowed = np.flatnonzero(costs[group]==minima[group])
            p = preferred[pts]
            best_delta = np.full(len(pts),np.inf)
            chosen = p.copy()
            for j in allowed:
                # Recompute endpoint event for exact vertical magnitude.
                exact_half = np.arccos(np.clip(threshold/np.maximum(radius[pts],1e-8),-1,1))
                def endpoint(index):
                    if index == 0:return np.full(len(pts),-np.pi)
                    if index == 1:return np.full(len(pts),np.pi)
                    if index < k+2:return _wrap(-angles[index-2]-exact_half)
                    return _wrap(-angles[index-k-2]+exact_half)
                l,u = endpoint(order[j]),endpoint(order[j+1])
                valid = u-l>1e-10
                epsilon=np.minimum(1e-5,np.maximum(u-l,0)*.1)
                # Project each periodic prior onto this interval.
                for shift in (-2*np.pi,0,2*np.pi):
                    q = np.clip(p+shift,l+epsilon,u-epsilon)
                    delta = np.abs(_wrap(q-p))
                    take = valid&(delta<best_delta)
                    chosen = np.where(take,q,chosen)
                    best_delta = np.where(take,delta,best_delta)
            result[pts] = _wrap(chosen)
    return result


def fit_normals(images, angles_deg, image_uv, prior_face, valid=None, mirror=True,
                threshold=0., softness=0., progress=None, prepared=None,
                mirror_uv=None, chunk_size=32768, observed=None):
    """Fit editable normals. No writes occur; callers commit atomically afterwards.

    `mirror_uv` should be provided from mirrored 3D face positions through the
    SAME alignment mapping; otherwise reflection uses reference bounds center.
    Result contains actual per-angle errors, never a claim of perfect recovery.
    """
    if prepared is not None and prepared.get("_validated_images_id")==id(images):
        a=np.asarray(images,np.float32)
    else:
        a = _images(images)
    degrees = np.asarray(angles_deg,np.float64)
    if len(degrees)!=len(a) or not np.isfinite(degrees).all():
        raise ValueError("图片数量与有效灯光角度数量必须相同")
    if len(a)>31 or len(np.unique(degrees))<2:
        raise ValueError("需 2 至 31 张图以及至少两个不同的灯光角度")
    if np.any(np.diff(degrees)<=0) or degrees[0]<0 or degrees[-1]>180:
        raise ValueError("灯光角度需按从小到大排列，范围为 0° 至 180°")
    if not -1 < float(threshold) < 1:
        raise ValueError("明暗阈值必须在 -1 和 1 之间")
    uv = np.asarray(image_uv,np.float32)
    prior = np.asarray(prior_face,np.float32)
    if prior.ndim!=2 or prior.shape[1]!=3 or uv.shape!=(len(prior),2):
        raise ValueError("法线与脸部对应坐标数量不一致")
    if not np.isfinite(prior).all() or not np.isfinite(uv).all():
        raise ValueError("模型法线或对应坐标无效")
    observed_values = None
    if observed is not None:
        observed_values = np.asarray(observed, np.float32)
        if observed_values.shape != (len(prior), len(a)) or not np.isfinite(observed_values).all():
            raise ValueError("预采样的阴影观察值尺寸不一致")
    prior = prior/np.maximum(np.linalg.norm(prior,axis=1,keepdims=True),1e-8)
    prep = prepared if prepared is not None else prepare_reference(a)
    if "distances" not in prep:
        prep = dict(prep)
        prep["distances"] = prepare_reference(a)["distances"]
    active = np.ones(len(prior),bool) if valid is None else np.asarray(valid,bool).copy()
    active &= np.all((uv>=0)&(uv<=1),axis=1)
    active &= sample_image(prep["valid_mask"].astype(np.float32),uv)>.5
    if not active.any():
        raise ValueError("当前模型与参考图没有有效脸部重叠，请先调整对齐")
    mirrored = uv.copy() if mirror_uv is None else np.asarray(mirror_uv,np.float32)
    if mirror_uv is None:
        mirrored[:,0] = prep["bounds"][0]+prep["bounds"][2]-uv[:,0]
    output = prior.copy()
    errors = np.zeros(len(a),np.float64)
    mirrored_errors = np.zeros(len(a),np.float64)
    mismatch = 0; count = 0; unconstrained = 0; mirror_count=0
    observed_mismatch = 0; mirrored_mismatch = 0
    radians = np.deg2rad(degrees)
    light_angles = np.concatenate((radians,-radians)) if mirror else radians
    active_ids = np.flatnonzero(active)
    for start in range(0,len(active_ids),chunk_size):
        _progress(progress,start/max(len(active_ids),1),"拟合脸部法线")
        ids = active_ids[start:start+chunk_size]
        p = prior[ids]; coords=uv[ids]
        # Atlas generation already samples the primary observations once to
        # classify constant/varying pixels. Reuse that buffer here instead of
        # sampling all reference images a second time for the same chunk.
        obs = (observed_values[ids] if observed_values is not None else
               np.column_stack([sample_image(im,coords) for im in a]))
        distances = np.column_stack([sample_image(im,coords) for im in prep["distances"]])
        radius = np.sqrt(np.maximum(0,1-p[:,1]**2))
        preferred = np.arctan2(p[:,0],p[:,2])
        # Smooth boundary-distance interpolation supplies sub-frame crossing
        # angles; exact label intervals below still enforce supplied masks.
        transitions = (obs[:,:-1]>=.5)&(obs[:,1:]<.5)
        num_crossings = transitions.sum(axis=1)
        rises = ((obs[:,:-1]<.5)&(obs[:,1:]>=.5)).sum(axis=1)
        authored_crossing = (num_crossings==1)&(rises==0)
        first = np.argmax(transitions,axis=1)
        row = np.arange(len(ids)); da=np.abs(distances[row,first]); db=np.abs(distances[row,first+1])
        fraction = da/np.maximum(da+db,1e-8)
        fraction = _coherent_endpoint_fraction(prep,coords,first,fraction,len(a))
        crossing = radians[first]+fraction*(radians[first+1]-radians[first])
        half = np.arccos(np.clip(threshold/np.maximum(radius,1e-8),-1,1))
        preferred = np.where(num_crossings==1,half-crossing,preferred)
        unconstrained += int(np.count_nonzero((obs>.5).all(axis=1)|(obs<.5).all(axis=1)))
        if mirror:
            other = np.column_stack([sample_image(im,mirrored[ids]) for im in a])
            mirror_good=np.all((mirrored[ids]>=0)&(mirrored[ids]<=1),axis=1)
            mirror_good &= sample_image(prep["valid_mask"].astype(np.float32),mirrored[ids])>.5
            other_distances=np.column_stack([sample_image(im,mirrored[ids]) for im in prep["distances"]])
            other_transitions=(other[:,:-1]>=.5)&(other[:,1:]<.5)
            other_first=np.argmax(other_transitions,axis=1)
            oda=np.abs(other_distances[row,other_first]);odb=np.abs(other_distances[row,other_first+1])
            other_fraction=_coherent_endpoint_fraction(prep,mirrored[ids],other_first,oda/np.maximum(oda+odb,1e-8),len(a))
            other_crossing=radians[other_first]+other_fraction*(radians[other_first+1]-radians[other_first])
            other_preferred=other_crossing-half
            has_other=(other_transitions.sum(axis=1)==1)&mirror_good
            both=has_other&(num_crossings==1)
            sx=np.sin(preferred)+np.sin(other_preferred)
            sz=np.cos(preferred)+np.cos(other_preferred)
            average=np.arctan2(sx,sz)
            # Comparing obs with other directly is incorrect: they represent
            # opposite light angles. Test the proposed normal in BOTH actual
            # angle systems. Average only when it obeys every observed label;
            # this keeps symmetric feasible input symmetric without sacrificing
            # a unilateral authored cheek highlight to an inferred mirror.
            average_primary = radius[:,None]*np.cos(average[:,None]+radians) >= threshold
            average_secondary = radius[:,None]*np.cos(average[:,None]-radians) >= threshold
            compatible = np.all(average_primary==(obs>=.5),axis=1)
            compatible &= np.all(average_secondary==(other>=.5),axis=1)
            compatible &= both & (~authored_crossing) & (sx*sx+sz*sz>1e-8)
            supplement = (num_crossings!=1)&has_other
            supplement &= np.all((radius[:,None]*np.cos(other_preferred[:,None]+radians)
                                  >= threshold)==(obs>=.5),axis=1)
            preferred = np.where(compatible,average,
                                 np.where(supplement,other_preferred,preferred))
            obs_all = np.concatenate((obs,other),axis=1)
        else:obs_all=obs
        # A monotonic authored sequence already specifies its temporal crossing
        # interval. Preserve the interpolated crossing inside that interval;
        # minimizing inferred mirror error here would snap neighboring samples
        # to different interval ends and cause spikes BETWEEN reference frames.
        # Symmetry only supplements positions missing that authored crossing.
        direct_only = authored_crossing | (~mirror_good) if mirror else np.ones(len(ids),bool)
        angle = preferred.copy()
        if direct_only.any():
            angle[direct_only] = _fit_angles(obs[direct_only],radians,
                preferred[direct_only],radius[direct_only],float(threshold))
        if (~direct_only).any():
            supplement = ~direct_only
            angle[supplement] = _fit_angles(obs_all[supplement],light_angles,
                preferred[supplement],radius[supplement],float(threshold),primary_count=len(a))
        fitted = np.column_stack((radius*np.sin(angle),p[:,1],radius*np.cos(angle)))
        # Exactly vertical normals carry no horizontal directional information.
        fitted[radius<1e-6] = p[radius<1e-6]
        output[ids] = fitted
        actual = shade_normals(fitted,degrees,threshold,softness)
        errors += np.sum(np.abs(actual-obs),axis=0)
        disagreements = np.any((actual>=.5)!=(obs>=.5),axis=1)
        observed_mismatch += int(disagreements.sum())
        if mirror:
            actual_other=shade_normals(fitted,-degrees,threshold,softness)
            mirrored_errors += np.sum(np.abs(actual_other[mirror_good]-other[mirror_good]),axis=0)
            mirror_count+=int(mirror_good.sum())
            mirrored_disagreements = mirror_good & np.any((actual_other>=.5)!=(other>=.5),axis=1)
            mirrored_mismatch += int(mirrored_disagreements.sum())
            disagreements |= mirrored_disagreements
        mismatch += int(disagreements.sum());count += len(ids)
    _progress(progress,1,"法线拟合完成")
    return {"normals":output.astype(np.float32),"valid":active,
            "mean_error":float(errors.sum()/max(count*len(a),1)),
            "per_angle_error":(errors/max(count,1)).tolist(),
            "mirrored_per_angle_error":(mirrored_errors/max(mirror_count,1)).tolist() if mirror else [],
            "conflict_fraction":float(mismatch/max(count,1)),
            "observed_conflict_fraction":float(observed_mismatch/max(count,1)),
            "mirrored_conflict_fraction":float(mirrored_mismatch/max(mirror_count,1)),
            "unconstrained_fraction":float(unconstrained/max(count,1)),
            "valid_count":count,"angles_deg":degrees.tolist(),"warnings":list(prep["warnings"])}


def compare_reference(images, angles_deg, image_uv, normals, valid=None, threshold=0., softness=0.):
    """Return sampled reference/actual/absolute-error arrays in point order N,K."""
    a=_images(images)
    reference=np.column_stack([sample_image(im,image_uv) for im in a])
    actual=shade_normals(normals,angles_deg,threshold,softness)
    difference=np.abs(reference-actual)
    if valid is not None:difference[~np.asarray(valid,bool)]=0
    return {"reference":reference,"actual":actual,"difference":difference}
