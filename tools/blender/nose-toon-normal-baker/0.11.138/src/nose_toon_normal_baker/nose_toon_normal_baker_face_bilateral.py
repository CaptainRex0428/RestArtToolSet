"""Physical bilateral face guides; UV coordinates are independently projected."""
import json
import numpy as np
import bpy
from mathutils import Vector

KEY = 'nose_normal_face_bilateral_v76'
_CACHE = {}
_PROFILE_CACHE = {}


def payload(obj):
    if obj is None or obj.get('nose_normal_target_kind','FACE')=='OTHER':return None
    try:
        value=json.loads(obj.get(KEY,'null'))
        if value and value.get('version')==1 and all(k in value for k in ('frame','primary','secondary')):return value
    except (ValueError,TypeError):pass
    return None


def canonical_frame(frame):
    frame=dict(frame)
    right=np.cross(frame['up'],frame['forward']);right/=max(np.linalg.norm(right),1.e-12)
    frame['right']=right.tolist()
    return frame


def _surface(obj,frame,fresh=False):
    from .nose_toon_normal_baker_face_guides import _Surface
    key=(obj.as_pointer(),obj.data.as_pointer(),len(obj.data.vertices),len(obj.data.polygons),obj.data.uv_layers.active.name,json.dumps(frame,sort_keys=True))
    if fresh or key not in _CACHE:
        if len(_CACHE)>8:_CACHE.clear()
        _CACHE[key]=_Surface(obj,frame)
    return _CACHE[key]


def _coordinates(surface,point):
    delta=np.asarray(point)-surface.origin
    return np.array((delta@surface.right,delta@surface.up))/surface.scale


def _side(surface,xy,profile_xy,initial=False):
    outline=[surface.hit(point)for point in xy]
    chart=outline[0]['chart'];region=[hit['uv']for hit in outline]
    if any(hit['chart']!=chart for hit in outline)or not surface.covered(region,chart):
        raise ValueError('双侧脸颊轮廓跨越 UV 缝或未覆盖表面，无法建立连续区域。')
    profile=[surface.hit(point)for point in profile_xy]
    dense=[a+(b-a)*t for a,b in zip(profile_xy[:-1],profile_xy[1:])for t in np.linspace(0,1,13)]
    # The yellow contour is the influence mask, not a container that must
    # enclose every purple control point. Artists can narrow or offset the
    # affected patch while retaining the ridge footprint: the normal solver
    # already clips the ridge field to this region. Requiring containment here
    # made ordinary boundary edits silently bounce back to the previous shape.
    # A UV chart jump remains invalid because a straight UV ridge segment could
    # otherwise paint an unrelated island across an atlas gap.
    samples=[surface.hit(point)for point in dense]
    if any(hit['chart']!=chart for hit in samples):
        raise ValueError('双侧脸颊剖面越过 UV 岛边界，请调整区域。')
    if initial:
        # Retain the v76 automatic initial layout; freedom applies to the
        # artist's subsequent boundary editing and saved curve migration.
        from .nose_toon_normal_baker_face_guides import _inside
        if any(not _inside(hit['uv'],region)for hit in samples):
            raise ValueError('初始剖面应位于脸颊区域内。')
    return dict(region=region,outline=outline,profile=profile,chart=chart)


def prepare_pair(obj,frame,landmarks):
    frame=canonical_frame(frame);surface=_surface(obj,frame,fresh=True)
    from .nose_toon_normal_baker_face_guides import eye_clearance
    eye_limits=eye_clearance(obj,frame)
    mouth_y=float((np.asarray(landmarks['mouth'])-surface.origin)@surface.up)/surface.scale
    center_y=max(-.58,min(-.25,mouth_y*.56))
    shape=np.array(((-.25,.11),(-.12,.20),(.14,.18),(.25,.08),(.22,-.11),(.05,-.23),(-.12,-.19),(-.23,-.07)))
    for scale in (1.,.85,.70,.58):
        for cx,cy in ((x,center_y+dy)for dy in (0.,-.08,.06)for x in (.47,.56,.38,.63)):
            if eye_limits is not None:
                cy=min(cy,eye_limits['ceiling']-float(shape[:,1].max())*scale)
            contour=shape*scale+(cx,cy)
            xy=[a+(b-a)*t for a,b in zip(contour,np.roll(contour,-1,axis=0))for t in (0.,.25,.5,.75)]
            profile=np.asarray([(cx+x*scale,cy)for x in np.linspace(-.22,.22,5)])
            try:
                primary=_side(surface,xy,profile,initial=True)
                secondary=_side(surface,np.asarray(xy)*(-1,1),profile*(-1,1),initial=True)
                return dict(version=1,frame=frame,primary=primary,secondary=secondary,footprint_scale=scale,migration='NEW_BILATERAL',eye_clearance=eye_limits)
            except ValueError:pass
    raise ValueError('两侧脸颊没有足够连续的绘制 UV 面片；请调整脸部 UV 或重新校准，无法用 UV 水平镜像代替。')


def migrate_existing(obj,frame):
    """Preserve existing local shape/depth when both reflected cheeks are valid."""
    from . import nose_toon_normal_baker_face_guides as guides
    curves=guides._existing(obj)
    outline=next((o for o in curves if o.get('nose_normal_region_curve')),None)
    profile=next((o for o in curves if o.get('nose_normal_cheek_convex_profile')),None)
    if outline is None or profile is None:return None
    frame=canonical_frame(frame);surface=_surface(obj,frame,fresh=True)
    points=[outline.matrix_local@Vector(p.co[:3])for p in outline.data.splines[0].points]
    if len(points)>1 and (points[-1]-points[0]).length<1.e-6:points.pop()
    xy=np.asarray([_coordinates(surface,p)for p in points])
    # Preserve the saved surface footprint of a depth-edited profile. Projecting
    # its raised control points would move the footprint tangentially whenever
    # the local surface normal is oblique to the face-forward ray.
    anchors=json.loads(profile.get('nose_normal_cheek_profile_depth_anchors','{}')).get('anchors',())
    points=[profile.matrix_local@p.co for p in profile.data.splines[0].bezier_points]
    footprint=[];depths=[]
    for index,point in enumerate(points):
        row=anchors[index] if index<len(anchors) and len(anchors[index])==8 else None
        if row is not None:
            base=Vector(row[2:5]);normal=Vector(row[5:8]).normalized()
            offset=point-base;depth=float(offset.dot(normal))
            if (offset-normal*depth).length<=surface.scale*1.e-5:
                footprint.append(_coordinates(surface,base));depths.append(depth);continue
        coords=_coordinates(surface,point);hit=surface.hit(coords)
        footprint.append(coords);depths.append(float((point-Vector(hit['surface'])).dot(Vector(hit['normal']))))
    pxy=np.asarray(footprint)
    if float(xy[:,0].mean())<0:xy*=(-1,1);pxy*=(-1,1)
    primary=_side(surface,xy,pxy);secondary=_side(surface,xy*(-1,1),pxy*(-1,1))
    return dict(version=1,frame=frame,primary=primary,secondary=secondary,depths=depths,footprint_scale=1.,migration='PRESERVED_3D_SHAPE')


def regions(settings):
    value=payload(settings.target_mesh)
    if not value:return None
    # The settings are authoritative for the editable primary contour.
    from . import custom_region_points
    return custom_region_points(settings)or tuple(map(tuple,value['primary']['region'])),tuple(map(tuple,value['secondary']['region']))


def region_masks(settings,width,height):
    result=regions(settings)
    if result is None:return None
    from . import sdf_core_settings_from_ui,primary_mask_value
    from dataclasses import replace
    base=sdf_core_settings_from_ui(settings,width,height)
    masks=[]
    for region in result:
        current=replace(base,custom_region=tuple(region),use_custom_region=True,mirror_u=False)
        masks.append(tuple(primary_mask_value(((i%width)+.5)/width,((i//width)+.5)/height,current)>.01 for i in range(width*height)))
    return tuple(masks)


def _anchor_mapping(surface,bases,resolution):
    """Shared cubic footprint for preview and atomic group-move validation."""
    bases=np.asarray(bases,dtype=np.float64);count=len(bases);mapping=[]
    for segment in range(count-1):
        a,b=bases[segment],bases[segment+1]
        tangent_a=(b-bases[max(0,segment-1)])*.5 if segment else b-a
        tangent_b=(bases[min(count-1,segment+2)]-a)*.5 if segment<count-2 else b-a
        for step in range(1 if segment else 0,resolution):
            t=step/(resolution-1);t2=t*t;t3=t2*t
            base=(2*t3-3*t2+1)*a+(t3-2*t2+t)*tangent_a+(-2*t3+3*t2)*b+(t3-t2)*tangent_b
            hit=surface.hit(_coordinates(surface,base))
            mapping.append((tuple(hit['uv']),Vector(hit['surface']),Vector(hit['normal'])))
    return tuple(mapping)


def anchored_sample_data(h,profile):
    """Keep a raised/indented profile on its saved surface footprint.

    Depth is measured from the fixed target-local surface mapping. Reprojecting
    the raised curve by nearest point can jump to an inner/back UV island when
    the artist indents a cheek, and changes the two sides differently.
    """
    value=payload(profile.parent)if profile is not None else None
    if value is None:return None
    try:
        anchors=json.loads(profile.get(h.CHEEK_PROFILE_DEPTH_ANCHORS_KEY,'{}'))['anchors']
    except (KeyError,ValueError,TypeError):return None
    if not profile.data.splines or profile.data.splines[0].type!='BEZIER':return None
    count=len(profile.data.splines[0].bezier_points)
    if len(anchors)!=count or any(len(row)!=8 for row in anchors):return None
    local_points=h.profile_local_samples(profile)
    if len(local_points)<2:return ()
    # Only anchor surface positions define this mapping, never depth or the
    # raised automatic Bézier handles. All positions share target-local units.
    key=(profile.as_pointer(),profile.parent.data.as_pointer(),
         tuple(tuple(float(x)for x in row)for row in anchors),len(local_points),
         json.dumps(value['frame'],sort_keys=True))
    mapping=_PROFILE_CACHE.get(key)
    if mapping is None:
        surface=_surface(profile.parent,value['frame'])
        bases=np.asarray([row[2:5]for row in anchors],dtype=np.float64)
        resolution=(len(local_points)-1)//(count-1)+1
        mapping=_anchor_mapping(surface,bases,resolution)
        if len(mapping)!=len(local_points):return None
        if len(_PROFILE_CACHE)>64:_PROFILE_CACHE.clear()
        _PROFILE_CACHE[key]=tuple(mapping)
    last=len(local_points)-1
    return tuple((float(uv[0]),float(uv[1]),
                  0. if index in (0,last)else float((point-base).dot(normal)),
                  base.copy(),normal.copy())
                 for index,(point,(uv,base,normal))in enumerate(zip(local_points,mapping)))


def mirrored_sample_data(h,profile,settings,samples=None):
    value=payload(profile.parent)if profile is not None else None
    if value is None:return None
    surface=_surface(profile.parent,value['frame'])
    data=h.cheek_profile_sample_data(profile)
    out=[]
    for u,v,depth,point,normal in data:
        xy=_coordinates(surface,point);xy[0]*=-1
        hit=surface.hit(xy)
        if hit['chart']!=value['secondary']['chart']:
            raise ValueError('对侧剖面越过 UV 缝，已保留上一次有效脸部区域。')
        out.append((float(hit['uv'][0]),float(hit['uv'][1]),float(depth),Vector(hit['surface']),Vector(hit['normal'])))
    return tuple(out)


def mirrored_samples(h,profile,settings,samples=None):
    data=mirrored_sample_data(h,profile,settings,samples)
    return None if data is None else tuple((u,v,d)for u,v,d,_p,_n in data)


def draw_references(h,context,settings,obj):
    value=payload(obj)
    if value is None:return False
    secondary=value['secondary']
    outline=h.create_or_update_region_outline_object(context,obj,[Vector(hit['surface'])for hit in secondary['outline']],
        h.MIRRORED_REGION_OUTLINE_OBJECT_NAME,h.mirrored_region_outline_material(),editable=False)
    context.scene['nose_normal_mirrored_region_outline_object']=outline.name
    outline.hide_viewport=not bool(settings.sdf_show_region_curve)
    profile=h.cheek_profile_object(context.scene)
    data=mirrored_sample_data(h,profile,settings)
    if data:
        reference=h.create_or_update_profile_reference(context,obj,h.MIRRORED_CHEEK_PROFILE_OBJECT_NAME,
            [p+n*d for _u,_v,d,p,n in data],h.cheek_profile_material('Nose Normal Mirrored Cheek Profile',h.MIRRORED_CURVE_COLOR),in_front=True)
        reference.hide_viewport=not bool(settings.sdf_show_profile_curve)
    h.refresh_curve_display_styles(context.scene)
    return True


def _reject_outline_step(h,context,settings,obj,outline,value,error):
    points=value.get('outline_local')or [hit['surface']for hit in value['primary']['outline']]
    inverse=outline.matrix_local.inverted_safe()
    local=[inverse@Vector(point)for point in points]
    spline=outline.data.splines[0]
    # Keep the existing point collection during a drag; the editor retains its
    # grabbed index and duplicate-endpoint convention across rejected steps.
    if len(spline.points)in (len(local),len(local)+1):
        for point,co in zip(spline.points,local):point.co=(*co,1.)
        if len(spline.points)>len(local):spline.points[-1].co=spline.points[0].co
    else:
        h.set_region_outline_points(outline.data,local)
    outline.data.update_tag()
    h.apply_custom_region_to_settings(settings,value['primary']['region'])
    h.remember_custom_region_curve_signature(context.scene,outline)
    secondary=h.create_or_update_region_outline_object(context,obj,
        [Vector(hit['surface'])for hit in value['secondary']['outline']],
        h.MIRRORED_REGION_OUTLINE_OBJECT_NAME,h.mirrored_region_outline_material(),editable=False)
    secondary.hide_viewport=not bool(settings.sdf_show_region_curve)
    context.scene['nose_normal_mirrored_region_outline_object']=secondary.name
    message='此次区域调整越过可用脸颊或 UV 边界，已保留上一步有效轮廓，可继续拖动。'
    changed=context.scene.get('nose_normal_face_guide_edit_status')!=message
    context.scene['nose_normal_face_guide_edit_status']=message
    context.scene['nose_normal_face_guide_edit_reason']=str(error)
    if changed:
        op=h._single_view._paint_operator(context.scene)
        if op is not None:op.report({'WARNING'},message)
    h.refresh_curve_display_styles(context.scene)
    h.tag_normal_detail_workspace_redraw(context.window)
    return False


def update_from_primary(h,context,settings,obj):
    value=payload(obj)
    if value is None:return False
    outline=h.custom_region_outline_object(context.scene)
    if outline is None:return False
    signature=repr(h.curve_outline_signature(outline))
    if value.get('outline_signature')==signature:return False
    surface=_surface(obj,value['frame'])
    local=h.curve_outline_local_points(outline)
    xy=np.asarray([_coordinates(surface,p)for p in local])
    profile=h.cheek_profile_object(context.scene)
    if profile is None or profile.parent is not obj:return False
    anchors=json.loads(profile.get(h.CHEEK_PROFILE_DEPTH_ANCHORS_KEY,'{}')).get('anchors',())
    bases=[]
    for index,control in enumerate(profile.data.splines[0].bezier_points):
        point=profile.matrix_local@control.co
        row=anchors[index]if index<len(anchors)and len(anchors[index])==8 else None
        if row is not None:
            base=Vector(row[2:5]);normal=Vector(row[5:8]).normalized()
            offset=point-base;depth=offset.dot(normal)
            if (offset-normal*depth).length<=surface.scale*1.e-5:point=base
        bases.append(_coordinates(surface,point))
    pxy=np.asarray(bases)
    try:
        primary=_side(surface,xy,pxy);secondary=_side(surface,xy*(-1,1),pxy*(-1,1))
    except ValueError as exc:
        return _reject_outline_step(h,context,settings,obj,outline,value,exc)
    value.update(primary=primary,secondary=secondary,outline_signature=signature,
                 outline_local=[list(point)for point in local])
    previous=obj.get(KEY)
    obj[KEY]=json.dumps(value,separators=(',',':'))
    try:
        draw_references(h,context,settings,obj)
    except ValueError as exc:
        obj[KEY]=previous
        return _reject_outline_step(h,context,settings,obj,outline,json.loads(previous),exc)
    except Exception:
        obj[KEY]=previous
        raise
    h.apply_custom_region_to_settings(settings,primary['region'])
    context.scene['nose_normal_face_guide_edit_status']='双侧脸颊区域已更新'
    context.scene.pop('nose_normal_face_guide_edit_reason',None)
    return True
