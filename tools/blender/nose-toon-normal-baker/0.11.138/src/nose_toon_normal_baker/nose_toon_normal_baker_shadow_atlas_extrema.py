"""Bounded peripheral phase-extremum cancellation, generation time only.

The merge tree operates on measured target-surface normals, not reference image
pixels or UV adjacency. A cancellation changes no sampled-light binary label.
"""
import numpy as np


def candidates(normals, covered, camera, angles, threshold=0., max_degrees=.5):
    """Return low-persistence exterior basins and their minimum merge levels.

    Four-connected lower/upper-star trees preserve closed interior authored
    highlights. No image edge, name, specific light angle or model is assumed.
    """
    n=np.asarray(normals,np.float64);valid=np.asarray(covered,bool).copy()
    if not valid.size:return []
    h,w=valid.shape;phase=np.rad2deg(np.arctan2(n[:,:,0],n[:,:,2]))
    # Unwrapping a discontinuity would introduce an uncertain connection.
    valid &= np.abs(phase)<175.
    x=np.asarray(camera)[:,:,0]
    extent=np.max(np.where(valid,np.abs(x),0),axis=1)
    side=valid & (np.abs(x)>.76*np.maximum(extent[:,None],1.e-6))
    ids=np.flatnonzero(valid);maximum=max(8,int(len(ids)*.0075));out=[]
    lights=np.deg2rad(np.asarray(angles))
    for sign in (1.,-1.):
        scalar=(phase*sign).ravel();parent=np.full(h*w,-1,np.int32)
        size=np.zeros(h*w,np.int32);members={}
        def root(i):
            while parent[i]!=i:
                parent[i]=parent[parent[i]];i=int(parent[i])
            return i
        for raw in ids[np.argsort(scalar[ids],kind='stable')]:
            p=int(raw);parent[p]=p;size[p]=1;members[p]=[p]
            y,z=divmod(p,w);neighbors=[]
            if y:neighbors.append(p-w)
            if y+1<h:neighbors.append(p+w)
            if z:neighbors.append(p-1)
            if z+1<w:neighbors.append(p+1)
            for q in neighbors:
                if parent[q]<0:continue
                a,b=root(p),root(q)
                if a==b:continue
                if scalar[a]>scalar[b] or (scalar[a]==scalar[b] and a>b):a,b=b,a
                persistence=scalar[p]-scalar[b]
                basin=members.get(b)
                if basin is not None and .01<persistence<=max_degrees and len(basin)>=6:
                    region=np.asarray(basin,np.int32)
                    if np.all(side.ravel()[region]):
                        old=n.reshape(-1,3)[region];level=float(scalar[p]*sign)
                        radius=np.sqrt(np.maximum(0,1-old[:,1]**2))
                        angle=np.deg2rad(level)
                        before=-old[:,0,None]*np.sin(lights)+old[:,2,None]*np.cos(lights)>=threshold
                        after=radius[:,None]*(-np.sin(angle)*np.sin(lights)+np.cos(angle)*np.cos(lights))>=threshold
                        if np.array_equal(before,after):
                            out.append(dict(indices=region,level=level,sign=sign,persistence=float(persistence)))
                parent[b]=a;size[a]+=size[b]
                left=members.pop(a,None);right=members.pop(b,None)
                members[a]=(left+right if left is not None and right is not None and size[a]<=maximum else None)
    return out


def apply_surface(normals, coords, eligible, camera, coverage, lo, hi,
                  basins, angles, threshold=0., protected=None, max_degrees=.5,
                  raster_shape=None, sample_stride=1):
    """Transfer a measured basin through surface positions, never UV neighbors.

    The whole candidate is rejected if its bounded update changes any original
    measured-angle label or intersects a protected surface sample. Depth rejects
    overlapping eyes/rear surfaces. Ny is copied without modification.
    """
    original=np.asarray(normals);out=original.copy();points=np.asarray(coords)
    h,w=coverage.shape
    source_h,source_w=(h,w) if raster_shape is None else raster_shape
    # The caller provides the raster convention explicitly. A decimated graph
    # retains original even-pixel positions, not a newly rasterized small view.
    projected=((points[:,:2]-lo)/(hi-lo)*np.array((source_w-1,-(source_h-1)))
               +np.array((0,source_h-1)))/sample_stride
    pixel=np.rint(projected).astype(np.int32)
    inside=np.all((pixel>=0)&(pixel<np.array((w,h))),axis=1)
    pixel=np.clip(pixel,[0,0],[w-1,h-1]);x,y=pixel.T
    valid=inside & np.asarray(eligible,bool) & coverage[y,x]
    valid &= np.abs(points[:,2]-camera[y,x,2])<.025
    phase=np.rad2deg(np.arctan2(original[:,0],original[:,2]))
    result=phase.copy();r=np.sqrt(np.maximum(0,1-original[:,1]**2))
    lights=np.deg2rad(np.asarray(angles));accepted=0
    for basin in basins:
        region=np.zeros((h,w),bool);region.ravel()[basin['indices']]=True
        # Include bilinear footprint around the measured basin; a rejected
        # protected or ineligible point is never written through a UV neighbor.
        grown=region.copy()
        for dy,dx in ((-1,0),(1,0),(0,-1),(0,1),(-1,-1),(-1,1),(1,-1),(1,1)):
            sy=slice(max(0,-dy),min(h,h-dy));sx=slice(max(0,-dx),min(w,w-dx))
            grown[slice(max(0,dy),min(h,h+dy)),slice(max(0,dx),min(w,w+dx))] |= region[sy,sx]
        s=basin['sign'];level=basin['level']+s*.005
        ids=np.flatnonzero(valid & grown[y,x] & (s*result<s*level))
        if not len(ids):continue
        if protected is not None and np.any(np.asarray(protected)[ids]>.0001):continue
        if np.max(np.abs(level-phase[ids]))>max_degrees:continue
        proposed=np.full(len(ids),level);radians=np.deg2rad(proposed)
        old=original[ids]
        before=-old[:,0,None]*np.sin(lights)+old[:,2,None]*np.cos(lights)>=threshold
        after=r[ids,None]*(-np.sin(radians[:,None])*np.sin(lights)+np.cos(radians[:,None])*np.cos(lights))>=threshold
        if not np.array_equal(before,after):continue
        result[ids]=proposed;accepted+=1
    changed=np.abs(result-phase)>1.e-8;ids=np.flatnonzero(changed)
    radians=np.deg2rad(result[ids]);out[ids,0]=r[ids]*np.sin(radians);out[ids,2]=r[ids]*np.cos(radians)
    return out,dict(basins_detected=len(basins),basins_accepted=accepted,
        corrected_texels=int(len(ids)),max_phase_change_degrees=float(np.max(np.abs(result-phase),initial=0)))


def apply_raster(normals, basins):
    """Reference replay of cancellation; real writes use geometry coordinates."""
    out=np.asarray(normals).copy();flat=out.reshape(-1,3)
    phase=np.rad2deg(np.arctan2(flat[:,0],flat[:,2]))
    for basin in basins:
        ids=basin['indices'];s=basin['sign'];level=basin['level']
        phase[ids]=s*np.maximum(s*phase[ids],s*level)
    radius=np.sqrt(np.maximum(0,1-flat[:,1]**2));radians=np.deg2rad(phase)
    flat[:,0]=radius*np.sin(radians);flat[:,2]=radius*np.cos(radians)
    return out
