"""Move the region and ridge together on their existing face surface.

Coordinates are target-local throughout. A shared face-plane displacement
moves both footprints; the profile keeps its signed surface-normal depth.
"""
import json
import numpy as np
from mathutils import Vector
from bpy_extras import view3d_utils as view


def _native_frame(anchors, outline):
    bases = np.asarray([tuple(p) for _uv, p, _n in anchors], dtype=np.float64)
    forward = np.sum([tuple(n) for _uv, _p, n in anchors], axis=0)
    forward /= max(float(np.linalg.norm(forward)), 1.e-12)
    right = bases[-1]-bases[0]
    right -= forward * float(right @ forward)
    if float(np.linalg.norm(right)) < 1.e-10:
        raise ValueError('凸面曲线两端重合，无法确定整体平移方向。')
    right /= np.linalg.norm(right)
    up = np.cross(forward, right)
    up /= max(float(np.linalg.norm(up)), 1.e-12)
    return dict(origin=bases.mean(axis=0).tolist(), right=right.tolist(),
                up=up.tolist(), forward=forward.tolist(),
                eye_distance=max(float(np.linalg.norm(bases[-1]-bases[0])), 1.e-8))


def prepare(h, context):
    """Capture an immutable start pose. Called inside curve_refresh.begin."""
    settings = context.scene.nose_toon_normal_settings
    outline = h.custom_region_outline_object(context.scene)
    profile = h.cheek_profile_object(context.scene)
    if outline is None or profile is None or outline.parent != profile.parent:
        raise ValueError('整体平移需要同一模型上的黄色区域和紫色凸面曲线。')
    anchors = h.ensure_cheek_profile_depth_anchors(profile, settings)
    bilateral = h._face_bilateral
    payload = bilateral.payload(outline.parent)
    frame = payload['frame'] if payload else _native_frame(anchors, outline)
    surface = bilateral._surface(outline.parent, frame)
    points = h.curve_outline_local_points(outline)
    matrix = profile.matrix_local.copy()
    controls = profile.data.splines[0].bezier_points
    handles = [(matrix.to_3x3() @ (p.handle_left-p.co),
                matrix.to_3x3() @ (p.handle_right-p.co),
                p.handle_left_type, p.handle_right_type) for p in controls]
    return dict(outline=outline, profile=profile, target=outline.parent,
                surface=surface, bilateral=payload is not None,
                xy=np.asarray([bilateral._coordinates(surface, p) for p in points]),
                profile_xy=np.asarray([bilateral._coordinates(surface, p) for _uv, p, _n in anchors]),
                anchors=anchors, depths=h.cheek_profile_control_depths(profile, anchors),
                profile_sample_resolution=(len(h.profile_local_samples(profile))-1)//(len(controls)-1)+1,
                handles=handles, delta=(0., 0.),
                reference=Vector(np.mean([tuple(p) for p in points], axis=0)))


def _uv_chart(surface, uv):
    """Exact UV inclusion: do not accept the host sampler's nearest fallback."""
    tri = surface.uvs
    a, b = tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0]
    p = np.asarray(uv)-tri[:, 0]
    det = a[:, 0]*b[:, 1]-a[:, 1]*b[:, 0]
    safe = np.where(np.abs(det)>1.e-15, det, 1.)
    u = (p[:, 0]*b[:, 1]-p[:, 1]*b[:, 0])/safe
    v = (a[:, 0]*p[:, 1]-a[:, 1]*p[:, 0])/safe
    inside = (np.abs(det)>1.e-15)&(u>=-1.e-7)&(v>=-1.e-7)&(u+v<=1.+1.e-7)
    indices = np.flatnonzero(inside)
    if not len(indices):
        raise ValueError('镜像曲线越过有效 UV 表面。')
    return int(surface.charts[indices[0]])


def candidates(h, settings, data, delta):
    """Validate the complete move before changing any object or setting."""
    surface = data['surface']
    xy = data['xy'] + np.asarray(delta)
    pxy = data['profile_xy'] + np.asarray(delta)
    primary = h._face_bilateral._side(surface, xy, pxy)
    if data['bilateral']:
        secondary=h._face_bilateral._side(surface, xy*(-1, 1), pxy*(-1, 1))
        # Preview uses a cubic footprint, which can bow beyond the straight
        # control polygon. Validate that exact mapping before mutating either
        # curve, otherwise a later mirror rejection restores only the outline.
        mapping=h._face_bilateral._anchor_mapping(surface,
            [hit['surface'] for hit in primary['profile']],data['profile_sample_resolution'])
        for _uv,point,_normal in mapping:
            coords=h._face_bilateral._coordinates(surface,point)
            if (surface.hit(coords)['chart']!=primary['chart']
                    or surface.hit(coords*(-1,1))['chart']!=secondary['chart']):
                raise ValueError('凸面曲线的平滑段越过 UV 边界，已保留整组上一次有效位置。')
    elif settings.mirror_u:
        center = float(settings.mirror_u_center)*2.
        mirrored = [[center-u, v] for u, v in primary['region']]
        chart = _uv_chart(surface, mirrored[0])
        if (any(_uv_chart(surface, uv) != chart for uv in mirrored)
                or not surface.covered(mirrored, chart)):
            raise ValueError('镜像区域越过连续 UV 边界。')
        for a, b in zip(primary['profile'][:-1], primary['profile'][1:]):
            for t in np.linspace(0., 1., 13):
                uv = np.asarray(a['uv'])*(1.-t)+np.asarray(b['uv'])*t
                if _uv_chart(surface, (center-uv[0], uv[1])) != chart:
                    raise ValueError('镜像凸面越过连续 UV 边界。')
    return primary


def move_data(h, context, data, delta):
    """Apply an already validated shared footprint translation; return changed."""
    delta = tuple(float(x) for x in delta)
    if np.max(np.abs(np.asarray(delta)-data['delta'])) < 1.e-9:
        return False
    settings = context.scene.nose_toon_normal_settings
    primary = candidates(h, settings, data, delta)
    outline, profile = data['outline'], data['profile']
    inverse = outline.matrix_local.inverted_safe()
    points = outline.data.splines[0].points
    for point, hit in zip(points, primary['outline']):
        point.co = (*(inverse @ Vector(hit['surface'])), 1.)
    if len(points) > len(primary['outline']):
        points[-1].co = points[0].co
    outline.data.update_tag()
    inverse = profile.matrix_local.inverted_safe()
    anchors = []
    for point, hit, depth, old_anchor, handles in zip(
            profile.data.splines[0].bezier_points, primary['profile'], data['depths'],
            data['anchors'], data['handles']):
        normal = Vector(hit['normal']).normalized()
        co = Vector(hit['surface']) + normal*depth
        rotation = old_anchor[2].rotation_difference(normal)
        left, right, left_type, right_type = handles
        point.co = inverse @ co
        # Preserve artist-set handles as transported offsets. AUTO handles
        # continue to use Blender's existing smooth-profile calculation.
        point.handle_left_type = left_type
        point.handle_right_type = right_type
        if left_type not in {'AUTO', 'AUTO_CLAMPED'}:
            point.handle_left = inverse @ (co + rotation @ left)
        if right_type not in {'AUTO', 'AUTO_CLAMPED'}:
            point.handle_right = inverse @ (co + rotation @ right)
        anchors.append([*hit['uv'], *hit['surface'], *normal])
    profile.data.update_tag()
    h.apply_custom_region_to_settings(settings, primary['region'])
    profile[h.CHEEK_PROFILE_DEPTH_ANCHORS_KEY] = json.dumps(dict(
        region=[[round(float(u), 6), round(float(v), 6)] for u, v in primary['region']],
        anchors=anchors), separators=(',', ':'))
    # We already obtained UVs from exact surface intersections. Prevent a
    # second nearest-point solve from selecting an overlapping UV island.
    h.remember_custom_region_curve_signature(context.scene, outline)
    data['delta'] = delta
    return True


def plane_mouse(data, area, region, mouse):
    """Screen ray/face-plane intersection, stable under zoom and object scale."""
    rv3d = area.spaces.active.region_3d
    xy = (mouse[0]-region.x, mouse[1]-region.y)
    inverse = data['target'].matrix_world.inverted_safe()
    origin = inverse @ view.region_2d_to_origin_3d(region, rv3d, xy)
    ray = inverse.to_3x3() @ view.region_2d_to_vector_3d(region, rv3d, xy)
    normal = Vector(data['surface'].forward)
    divisor = ray.dot(normal)
    if abs(divisor) < 1.e-5:
        raise ValueError('当前视角接近平行脸颊，请转向正面后整体平移。')
    return origin + ray * ((data['reference']-origin).dot(normal)/divisor)


def mouse_delta(data, area, region, mouse, start):
    offset = plane_mouse(data, area, region, mouse)-start
    surface = data['surface']
    return (offset.dot(Vector(surface.right))/surface.scale,
            offset.dot(Vector(surface.up))/surface.scale)
