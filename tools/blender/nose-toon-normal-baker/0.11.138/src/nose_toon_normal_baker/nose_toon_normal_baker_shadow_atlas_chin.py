"""Geometry-only lower-face registration for continuous authored SDF charts.

A reference underside is not the front of another chin.  Both frontiers use
one normal-turn rule in normalized anatomical coordinates; source pixels and
source chart observations are never edited by this module.
"""
import numpy as np

SCHEMA='GEOMETRIC_CHIN_NORMAL_FRONTIER_REGISTRATION_V1'


def _smooth_unit(value):
    value=np.clip(value,0.,1.)
    return value*value*(3.-2.*value)


def _landmark(geometry,name,index):
    landmarks=geometry['landmarks']
    return np.asarray(landmarks[name] if isinstance(landmarks,dict) else landmarks[index],np.float64)


def _front_grid(geometry,*,resolution=256,lateral_extent=.65):
    coords=np.asarray(geometry['coords'],np.float64)
    triangles=np.asarray(geometry['triangles'],np.int32)
    vertex_weight=np.asarray(geometry.get('vertex_weight',np.ones(len(coords))),np.float64)
    mouth=_landmark(geometry,'mouth',3)
    p=coords[triangles]
    cross=np.cross(p[:,1]-p[:,0],p[:,2]-p[:,0])
    # Normal orientation follows the outward nose neighborhood. Reverse-wound
    # imports obey the same anatomical rule without relying on file winding.
    nose=_landmark(geometry,'nose',2)
    center=p.mean(axis=1)
    near=np.linalg.norm(center-nose,axis=1)
    at=np.argsort(near)[:max(8,min(64,len(near)//100))]
    sign=1. if np.sum(cross[at,2])>=0. else -1.
    cross*=sign
    normal=np.zeros_like(coords)
    for corner in range(3):np.add.at(normal,triangles[:,corner],cross)
    # Positional welding removes normal discontinuities caused only by UV
    # splits. It neither changes geometry nor connects separate mesh parts.
    _,welded=np.unique(np.rint(coords*1.e6).astype(np.int64),axis=0,return_inverse=True)
    merged=np.zeros((int(welded.max())+1,3),np.float64)
    np.add.at(merged,welded,normal)
    normal=merged[welded]
    normal/=np.maximum(np.linalg.norm(normal,axis=1,keepdims=True),1.e-30)
    x=np.linspace(-float(lateral_extent),float(lateral_extent),int(resolution))
    y=np.linspace(mouth[1]-.12,mouth[1]-.85,int(resolution))
    xx,yy=np.meshgrid(x,y)
    z=np.full(xx.shape,-np.inf,np.float64)
    n=np.zeros(xx.shape+(3,),np.float64)
    owner=np.full(xx.shape,-1,np.int32)
    sx=(x[-1]-x[0])/(len(x)-1);sy=(y[0]-y[-1])/(len(y)-1)
    candidate=(cross[:,2]>1.e-10)&(vertex_weight[triangles].mean(axis=1)>.5)
    for index in np.flatnonzero(candidate):
        a,b,c=p[index]
        lo=np.floor((p[index,:,:2].min(axis=0)-[x[0],y[-1]])/[sx,sy]).astype(np.int32)
        hi=np.ceil((p[index,:,:2].max(axis=0)-[x[0],y[-1]])/[sx,sy]).astype(np.int32)
        x0,x1=max(0,int(lo[0])),min(len(x)-1,int(hi[0]))
        y0,y1=max(0,len(y)-1-int(hi[1])),min(len(y)-1,len(y)-1-int(lo[1]))
        if x0>x1 or y0>y1:continue
        u=xx[y0:y1+1,x0:x1+1];v=yy[y0:y1+1,x0:x1+1]
        det=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
        one=((u-a[0])*(c[1]-a[1])-(v-a[1])*(c[0]-a[0]))/det
        two=((b[0]-a[0])*(v-a[1])-(b[1]-a[1])*(u-a[0]))/det
        bary=np.stack((1.-one-two,one,two),axis=-1)
        depth=bary@p[index,:,2]
        target=z[y0:y1+1,x0:x1+1]
        take=(bary.min(axis=-1)>=-1.e-8)&(depth>target)
        target[take]=depth[take]
        n[y0:y1+1,x0:x1+1][take]=(bary@normal[triangles[index]])[take]
        owner[y0:y1+1,x0:x1+1][take]=index
    n/=np.maximum(np.linalg.norm(n,axis=2,keepdims=True),1.e-30)
    return x,y,z,n,owner,mouth


def extract_frontier(geometry,*,normal_turn_degrees=65.,resolution=512,degree=4,
                     minimum_mouth_depth=.19,stability_height=.004):
    """Fit a smooth x-dependent front-to-underside chin frontier.

    Coefficients use increasing powers and x is clamped to the measured
    central interval before evaluation. The native material can reproduce
    this fit with ordinary scalar polynomial nodes at every fragment.
    """
    x,y,z,n,owner,mouth=_front_grid(geometry,resolution=resolution)
    angle=np.degrees(np.arctan2(-n[:,:,1],n[:,:,2]))
    support=(owner>=0)&(z>mouth[2]-.65)&(y[:,None]<mouth[1]-.17)
    crossing=support&(angle>=float(normal_turn_degrees))
    run=max(2,int(np.ceil(float(stability_height)/(y[0]-y[1]))))
    stable=crossing[:len(y)-run+1].copy()
    for offset in range(1,run):stable &= crossing[offset:offset+len(stable)]
    valid=stable.any(axis=0)
    first=stable.argmax(axis=0)
    frontier=y[first]
    valid &= frontier<mouth[1]-float(minimum_mouth_depth)
    # The lower side of an ear may obey the same orientation test. Only the
    # contiguous frontier around the center of the face belongs to the chin.
    columns=np.flatnonzero(valid)
    if len(columns)<max(12,degree+3):raise ValueError('无法从正面皮肤取得连续下颌几何轮廓。')
    # A narrow underside can be occluded for a few x columns while the
    # neighboring turn remains visible. Fit its central measured envelope
    # across those gaps; disconnected ears lie outside this lower center band.
    central=columns[abs(x[columns])<=.5]
    # A rear shell can become visible after the frontal jaw ends and still
    # pass the normal-turn test. Its height may be plausible while its depth
    # jumps. Keep the same continuous three-dimensional central branch.
    measured_y=frontier[central]
    measured_z=z[first[central],central]
    gaps=np.diff(x[central])
    broken=(abs(np.diff(measured_y))>.04+2.*gaps)|(abs(np.diff(measured_z))>.04+2.*gaps)
    branches=np.split(central,np.flatnonzero(broken)+1)
    old_count=len(central)
    central=min(branches,key=lambda branch:(float(np.min(abs(x[branch]))),-len(branch)))
    if len(central)<max(12,degree+3) or np.min(abs(x[central]))>.1:
        raise ValueError('下颌几何轮廓未覆盖面部中心。')
    values=frontier[central]
    # A short spatial median removes raster-scale switches before the
    # low-degree geometric fit. No shadow value participates in either step.
    padded=np.pad(values,4,mode='edge')
    values=np.median(np.stack([padded[k:k+len(values)] for k in range(9)]),axis=0)
    design=np.column_stack([x[central]**k for k in range(degree+1)])
    coeff=np.linalg.lstsq(design,values,rcond=None)[0]
    for _ in range(4):
        residual=design@coeff-values
        scale=max(.003,float(np.median(abs(residual)))*1.4826)
        weights=np.minimum(1.,2.5*scale/np.maximum(abs(residual),1.e-12))
        coeff=np.linalg.lstsq(design*np.sqrt(weights[:,None]),values*np.sqrt(weights),rcond=None)[0]
    fitted=design@coeff
    # Depth belongs to the same observed normal-turn samples as height. It
    # lets native materials distinguish the frontal chin from a rear shell.
    depth_values=z[first[central],central]
    depth_coeff=np.linalg.lstsq(design*np.sqrt(weights[:,None]),depth_values*np.sqrt(weights),rcond=None)[0]
    fitted_depth=design@depth_coeff
    result=dict(coefficients=coeff.tolist(),z_coefficients=depth_coeff.tolist(),x_min=float(x[central[0]]),x_max=float(x[central[-1]]),
        mouth_y=float(mouth[1]),edge_softness=.025,sample_x=x[central].tolist(),sample_y=values.tolist(),
        metrics=dict(normal_turn_degrees=float(normal_turn_degrees),degree=int(degree),
                     samples=int(len(central)),stability_height=float(stability_height),
                     geometric_frontier_branches=int(len(branches)),
                     rejected_other_branch_samples=int(old_count-len(central)),
                     median_fit_error=float(np.median(abs(fitted-values))),
                     maximum_fit_error=float(np.max(abs(fitted-values))),
                     median_depth_fit_error=float(np.median(abs(fitted_depth-depth_values))),
                     maximum_depth_fit_error=float(np.max(abs(fitted_depth-depth_values))),
                     frontier_center_y=float(np.polynomial.polynomial.polyval(0.,coeff)),
                     minimum_measured_depth=float(np.min(mouth[1]-values))))
    return result


def evaluate_frontier(x,frontier):
    values=np.asarray(x,np.float64)
    width=float(frontier.get('edge_softness',.025))
    def upper_soft(value,edge):
        start=float(edge)-width
        t=np.clip((value-start)/(2.*width),0.,1.)
        return np.minimum(value,start)+2.*width*(t-.5*t*t)
    values=-upper_soft(-values,-float(frontier['x_min']))
    values=upper_soft(values,float(frontier['x_max']))
    return np.polynomial.polynomial.polyval(values,np.asarray(frontier['coefficients'],np.float64))


def prepare(source_geometry,target_geometry,mapping=None,*,normal_turn_degrees=65.,mouth_blend_depth=.15):
    """Create a JSON-compatible manifest; all coordinates are anatomical XYZ."""
    source=extract_frontier(source_geometry,normal_turn_degrees=normal_turn_degrees)
    target=extract_frontier(target_geometry,normal_turn_degrees=normal_turn_degrees)
    return dict(schema=SCHEMA,enabled=True,source=source,target=target,
        source_mouth_y=source['mouth_y'],target_mouth_y=target['mouth_y'],
        mouth_blend_depth=float(mouth_blend_depth),
        policy='MATCH_GEOMETRIC_FRONT_UNDERSIDE_TURN_BELOW_MOUTH_KEEP_SOURCE_PIXELS')


def warp_source_y(coords,source_xy,registration):
    """Return the registered source y, matching the native per-fragment rule."""
    c=np.asarray(coords,np.float64);xy=np.asarray(source_xy,np.float64)
    if c.ndim!=2 or c.shape[1]!=3 or xy.shape!=(len(c),2):raise ValueError('下颌配准坐标尺寸无效。')
    result=xy[:,1].copy()
    if not registration or not registration.get('enabled',False):return result
    tm=float(registration['target_mouth_y']);sm=float(registration['source_mouth_y'])
    sc=evaluate_frontier(xy[:,0],registration['source'])
    tc=evaluate_frontier(c[:,0],registration['target'])
    ratio=np.maximum(sm-sc,.05)/np.maximum(tm-tc,.05)
    aligned=sm+(c[:,1]-tm)*ratio
    fade=_smooth_unit((tm-c[:,1])/float(registration['mouth_blend_depth']))
    result=result+fade*(aligned-result)
    contour=registration.get('contour',{})
    rim=registration.get('source_rim',{})
    if contour.get('enabled',False) and rim.get('enabled',False):
        interior=evaluate_frontier(xy[:,0],rim)+float(contour.get('source_rim_margin',.02))
        if contour.get('source_frontier_floor',False):
            # Continue the measured front/underside turn by its tangent at
            # each end. A constant-height extrapolation admits folded dark
            # underside donors immediately outside the measured chin span.
            safe=evaluate_frontier_tangent(xy[:,0],registration['source'])
            safe=np.minimum(safe,sm-.04)+float(contour.get('source_frontier_margin',.02))
            interior=np.maximum(interior,safe)
        result=np.maximum(result,interior)
    return result


def evaluate_frontier_tangent(x,frontier):
    """C1 tangent continuation of the measured curve, with no side refit."""
    values=np.asarray(x,np.float64)
    # Reuse the same smooth coordinate clamp as the native shader.
    coordinate=dict(frontier,coefficients=[0.,1.,0.,0.,0.])
    clipped=evaluate_frontier(values,coordinate)
    coefficients=np.asarray(frontier['coefficients'],np.float64)
    slope=np.polynomial.polynomial.polyval(clipped,np.arange(1,len(coefficients))*coefficients[1:])
    return np.polynomial.polynomial.polyval(clipped,coefficients)+slope*(values-clipped)


def evaluate_frontier_depth(x,frontier):
    """Evaluate depth on the same smooth-clamped normal-turn curve."""
    data=dict(frontier,coefficients=frontier['z_coefficients'])
    return evaluate_frontier(x,data)


def extract_source_rim(image,known,bounds_xy,mouth,*,degree=4):
    """Measure the initial key's actual reliable main white lower boundary.

    This curve only chooses an interior sample of the supplied SDF. It is not
    a paint operation and does not replace any observed source pixel. A dark
    observation shortly below each measured white endpoint must support it.
    """
    from . import nose_toon_normal_baker_shadow_atlas_chart as chart
    a=np.asarray(image,np.float32);known=np.asarray(known,bool)
    if a.ndim!=2 or a.shape!=known.shape:raise ValueError('源下颌明面观测尺寸无效。')
    lo,hi=map(lambda value:np.asarray(value,np.float64),bounds_xy)
    height,width=a.shape;x=np.linspace(lo[0],hi[0],width);y=np.linspace(hi[1],lo[1],height)
    mouth_y=float(np.asarray(mouth)[1])
    white=known&(a>=1.-1.e-6)
    groups=chart._components(white)
    if not groups:raise ValueError('首张 SDF 没有可用的可靠明面下颌轮廓。')
    main=max(groups,key=lambda group:sum(end-start for _,start,end in group))
    connected=np.zeros_like(known)
    for row,start,end in main:connected[row,start:end]=True
    last=height-1-np.argmax(connected[::-1],axis=0)
    valid=connected.any(axis=0)&(y[last]<mouth_y-.15)&(abs(x)<.65)
    dark=known&(a<.01)
    reach=max(1,int(np.ceil(.05/((hi[1]-lo[1])/(height-1)))))
    dark_below=np.zeros(width,bool)
    for offset in range(1,reach+1):dark_below |= dark[np.minimum(last+offset,height-1),np.arange(width)]
    valid &= dark_below
    columns=np.flatnonzero(valid)
    if len(columns)<max(12,degree+3) or np.min(abs(x[columns]))>.1:
        raise ValueError('首张 SDF 缺少由可靠暗面支持的连续下颌明面边界。')
    values=y[last[columns]]
    padded=np.pad(values,4,mode='edge')
    values=np.median(np.stack([padded[k:k+len(values)] for k in range(9)]),axis=0)
    design=np.column_stack([x[columns]**k for k in range(degree+1)])
    coeff=np.linalg.lstsq(design,values,rcond=None)[0]
    for _ in range(5):
        residual=design@coeff-values
        scale=max(.002,float(np.median(abs(residual)))*1.4826)
        weights=np.minimum(1.,2.5*scale/np.maximum(abs(residual),1.e-12))
        coeff=np.linalg.lstsq(design*np.sqrt(weights[:,None]),values*np.sqrt(weights),rcond=None)[0]
    error=abs(design@coeff-values)
    return dict(coefficients=coeff.tolist(),x_min=float(x[columns[0]]),x_max=float(x[columns[-1]]),
        edge_softness=.025,mouth_y=mouth_y,sample_margin=.02,
        sample_x=x[columns].tolist(),sample_y=values.tolist(),
        metrics=dict(policy='ACTUAL_INITIAL_KEY_RELIABLE_MAIN_WHITE_LOWER_RIM_DARK_SUPPORTED',
                     samples=int(len(columns)),median_fit_error=float(np.median(error)),
                     maximum_fit_error=float(np.max(error)),known_source_pixels_changed=0))


def observe_reference_rim(first_image,known,bounds_xy,mouth_y):
    """Return an explicitly qualified reference curve, or disabled metrics.

    The first supplied key must be nearly all white on reliable skin. A
    partially shadowed initial key cannot silently define anatomical support.
    """
    a=np.asarray(first_image,np.float32);known=np.asarray(known,bool)
    metrics=dict(applied=False,policy='OBSERVED_NEAR_WHITE_INITIAL_REFERENCE_RIM',
                 source_pixels_changed=0,required_reliable_white_fraction=.98)
    if a.ndim!=2 or a.shape!=known.shape or not np.any(known):
        metrics['reason']='INVALID_OR_EMPTY_RELIABLE_REFERENCE'
        return dict(enabled=False,metrics=metrics)
    white_fraction=float(np.mean(a[known]>=1.-1.e-6))
    metrics['reliable_white_fraction']=white_fraction
    if white_fraction<.98:
        metrics['reason']='INITIAL_KEY_NOT_NEAR_WHITE'
        return dict(enabled=False,metrics=metrics)
    try:
        result=extract_source_rim(a,known,bounds_xy,np.array((0.,float(mouth_y),0.)))
    except ValueError as error:
        metrics.update(reason='NO_QUALIFIED_OBSERVED_LOWER_RIM',detail=str(error))
        return dict(enabled=False,metrics=metrics)
    metrics.update(result.pop('metrics'))
    metrics.update(applied=True,reason='RELIABLE_WHITE_RIM_WITH_DARK_OBSERVATIONS_BELOW')
    result.update(enabled=True,metrics=metrics)
    return result


def contour_height(coords,registration):
    """Anatomical signed height above the same 3D chin curve as native."""
    c=np.asarray(coords,np.float64)
    if c.ndim!=2 or c.shape[1]!=3:raise ValueError('下颌连续域坐标必须是 N × 3。')
    target=registration['target']
    y=evaluate_frontier(c[:,0],target)
    z=evaluate_frontier_depth(c[:,0],target)
    slope=float(registration.get('contour',{}).get('depth_slope',.5))
    return (c[:,1]-y)+slope*(c[:,2]-z)


def chin_signed_field(coords,registration,pixel_scale):
    """Native-matching continuous chin domain, before deep-shell blending.

    A large positive disabled result is neutral under min(raw, chin_field).
    pixel_scale is (chart_height - 1) / (source_y_high - source_y_low).
    """
    c=np.asarray(coords,np.float64)
    if not registration or not registration.get('contour',{}).get('enabled',False):
        return np.full(len(c),1.e6,np.float32)
    height=contour_height(c,registration)
    contour=registration.get('contour',{})
    if contour.get('domain_mouth_limit',False):
        height=np.maximum(height,c[:,1]-float(registration['target_mouth_y'])
                          +float(contour.get('domain_mouth_clearance',.06)))
    return (height*float(pixel_scale)).astype(np.float32)


def deep_shell_weights(coords,mouth_y,*,mouth_z=0.,rear_depth_start=.35,rear_depth_full=.65,
                       mouth_margin=0.,height_transition=.02,shell_height_slope=.25):
    """Independent original deep support; excludes the legacy shallow branch."""
    c=np.asarray(coords,np.float64)
    if c.ndim!=2 or c.shape[1]!=3:raise ValueError('下颌后壳坐标必须是 N × 3。')
    rear=float(mouth_z)-c[:,2]
    folded=float(mouth_y)-c[:,1]+float(shell_height_slope)*np.maximum(rear-float(rear_depth_start),0.)
    depth=_smooth_unit((rear-float(rear_depth_start))/(float(rear_depth_full)-float(rear_depth_start)))
    height=_smooth_unit((folded-float(mouth_margin))/float(height_transition))
    return (depth*height).astype(np.float32)
