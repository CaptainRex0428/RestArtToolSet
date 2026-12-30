"""UV-independent, landmark-aligned starting normals for a stylized face.

This is an artist-invoked initialization, never an automatic mesh correction.
It returns object-local directions; the painter owns tangent encoding, residual
composition and undo. No mesh, material, image or guide is mutated here.
"""
import json
import numpy as np


def _unit(value):
    value = np.asarray(value, dtype=np.float64)
    length = np.linalg.norm(value, axis=-1, keepdims=True)
    return value / np.maximum(length, 1.e-12)


def _smooth(low, high, value):
    t = np.clip((value-low)/(high-low), 0., 1.)
    return t*t*(3.-2.*t)


def build_front_surface(obj, frame, size=256):
    """Precompute continuous face ownership on shared mesh vertices.

    Horizontal head sections separate the front shell from the rear skull.
    Unlike frontmost-ray tests, a nose or eyelid cannot suddenly occlude the
    middle of a cheek triangle. Shared vertex weights are interpolated on the
    actual surface, independently of UV islands and texture resolution.
    """
    mesh = obj.data
    mesh.calc_loop_triangles()
    up = _unit(frame['up']); forward = _unit(frame['forward'])
    right = _unit(np.cross(up, forward))
    basis = np.column_stack((right, up, forward))
    points = np.asarray([v.co[:] for v in mesh.vertices], dtype=np.float64)
    points = (points-np.asarray(frame['origin'])) @ basis/float(frame['eye_distance'])
    triangles = np.asarray([tri.vertices[:] for tri in mesh.loop_triangles], dtype=np.int32)
    central = points[(np.abs(points[:, 0]) < 1.25) & (points[:, 1] > -.25)]
    top = min(3., float(central[:, 1].max())+.06) if len(central) else 1.4
    levels = np.linspace(-1.9, top, 128)
    rear = np.full(len(levels), np.nan)
    front = np.full(len(levels), np.nan)
    corners = points[triangles]
    a = corners
    b = np.roll(corners, -1, axis=1)
    dy = b[:, :, 1]-a[:, :, 1]
    safe = np.where(abs(dy) > 1.e-12, dy, 1.)
    for i, y in enumerate(levels):
        t = (y-a[:, :, 1])/safe
        cross = a+(b-a)*t[:, :, None]
        valid = (abs(dy) > 1.e-12) & (t >= 0.) & (t <= 1.)
        # Clip each horizontal triangle segment to the anatomical head width.
        # This also includes long triangles crossing the region with both
        # endpoints outside, without using vertex density as a depth proxy.
        pairs = np.array(((0, 1), (1, 2), (2, 0)))
        spans = np.sum((cross[:, pairs[:, 0]]-cross[:, pairs[:, 1]])**2, axis=2)
        spans = np.where(valid[:, pairs[:, 0]] & valid[:, pairs[:, 1]], spans, -1.)
        endpoints = pairs[np.argmax(spans, axis=1)]
        rows = np.arange(len(corners))
        first = cross[rows, endpoints[:, 0]]; second = cross[rows, endpoints[:, 1]]
        ordered = (first[:, 0] <= second[:, 0])[:, None]
        lo = np.where(ordered, first, second); hi = np.where(ordered, second, first)
        use = (valid.sum(axis=1) >= 2) & (lo[:, 0] <= 1.5) & (hi[:, 0] >= -1.5)
        if not np.any(use):
            continue
        lo = lo[use]; hi = hi[use]
        width = np.maximum(hi[:, 0]-lo[:, 0], 1.e-12)
        ta = np.clip((-1.5-lo[:, 0])/width, 0., 1.)
        tb = np.clip((1.5-lo[:, 0])/width, 0., 1.)
        za = lo[:, 2]+(hi[:, 2]-lo[:, 2])*ta
        zb = lo[:, 2]+(hi[:, 2]-lo[:, 2])*tb
        rear[i] = min(float(za.min()), float(zb.min()))
        front[i] = max(float(za.max()), float(zb.max()))
    available = np.isfinite(rear) & np.isfinite(front)
    if not np.any(available):
        raise ValueError('脸部表面无法建立连续头部截面，请检查脸部校准。')
    rear = np.interp(levels, levels[available], rear[available])
    front = np.interp(levels, levels[available], front[available])
    # Smooth the section profile itself, never the generated normal map. The
    # transition remains anatomical and does not change with atlas resolution.
    kernel = np.exp(-.5*((levels[:, None]-levels[None, :])/.16)**2)
    kernel /= kernel.sum(axis=1, keepdims=True)
    surface = dict(section_y=levels, section_rear=kernel@rear,
                   section_front=kernel@front, top=top,
                   triangle_vertices=triangles,
                   method='CONTINUOUS_HEAD_SECTIONS_SHARED_VERTICES')
    surface['vertex_weight'] = _section_weight(points, surface)
    return surface


def _section_weight(coordinates, surface):
    """Continuous coordinate fallback, also used once for mesh vertices."""
    y = coordinates[:, 1]
    rear = np.interp(y, surface['section_y'], surface['section_rear'])
    front = np.interp(y, surface['section_y'], surface['section_front'])
    depth = np.maximum(front-rear, .20)
    # Rear skull stays unchanged. The broad front half includes recessed
    # cheeks/eyelids even when another facial surface overlaps them in XY.
    weight = _smooth(rear+.12*depth, rear+.43*depth, coordinates[:, 2])
    return weight*(1.-_smooth(1.25, 1.5, np.abs(coordinates[:, 0])))


def _front_weight(coordinates, surface, triangle_indices=None, barycentric=None):
    if triangle_indices is None or barycentric is None:
        return _section_weight(coordinates, surface)
    indices = np.asarray(triangle_indices, dtype=np.int64)
    bary = np.asarray(barycentric, dtype=np.float64)
    if indices.shape != (len(coordinates),) or bary.shape != (len(coordinates), 3):
        raise ValueError('脸部表面三角形采样尺寸不一致。')
    triangles = surface['triangle_vertices']
    valid = (indices >= 0) & (indices < len(triangles))
    result = np.zeros(len(coordinates), dtype=np.float64)
    if np.any(valid):
        weights = np.maximum(bary[valid], 0.)
        weights /= np.maximum(weights.sum(axis=1, keepdims=True), 1.e-12)
        corners = surface['vertex_weight'][triangles[indices[valid]]]
        result[valid] = np.sum(corners*weights, axis=1)
    return result


def resolve_face(obj):
    """Read known face calibration or conservatively detect, without writes.

    Source coordinates may not match a generated paint snapshot. Consequently
    only calibration on this exact object is used, never another object's axes.
    """
    if obj is None or obj.get('nose_normal_target_kind', 'FACE') != 'FACE':
        raise ValueError('请先进入“开始法线细修脸部”。')
    from . import nose_toon_normal_baker_face_landmarks as detector
    try:
        points = json.loads(obj.get('nose_normal_face_landmarks_v75', 'null'))
    except (ValueError, TypeError):
        points = None
    if points:
        points = points.get('landmarks', points)
        if all(key in points for key in ('eye_a', 'eye_b', 'nose_tip', 'mouth')):
            result = detector.frame_from_landmarks(*(points[key] for key in
                ('eye_a', 'eye_b', 'nose_tip', 'mouth')))
            if result.get('success'):
                result['front_surface']=build_front_surface(obj,result['frame'])
                return result
    result = detector.detect_face(obj)
    if not result.get('success'):
        raise ValueError('无法可靠识别脸部方向，请结束细修后用“四点校准脸部”标记双眼、鼻尖和嘴部，再进入脸部细修生成。')
    result['front_surface']=build_front_surface(obj,result['frame'])
    return result


def generate(positions, normals, covered, frame, landmarks=None, strength=1.,
             protected=None, front_surface=None, triangle_indices=None, barycentric=None):
    """Return smooth face normals and their influence, in object-local space.

    Arrays are N x 3 positions/reference normals and N covered flags. UV order
    is irrelevant; optional triangle indices/barycentrics interpolate shared
    vertex ownership. `protected` is N weights (1 means locked).
    Use unedited geometric normals as `normals`; the caller preserves authored
    detail/groom/curve residuals when encoding this new base. The broad front
    field removes tiny triangle/nose-normal discontinuities. A cheek-dependent
    horizontal wrap makes side-lit boundaries curve instead of bisecting the
    face vertically. Forehead, jaw and profile transitions are continuous.
    """
    p = np.asarray(positions, dtype=np.float64)
    original = np.asarray(normals, dtype=np.float64)
    valid = np.asarray(covered, dtype=bool)
    if p.ndim != 2 or p.shape[1] != 3 or original.shape != p.shape or valid.shape != p.shape[:1]:
        raise ValueError('脸部基础法线的表面数据尺寸不一致。')
    if not np.isfinite(p[valid]).all() or not np.isfinite(original[valid]).all():
        raise ValueError('脸部表面包含无效坐标或法线。')
    if np.any(np.linalg.norm(original[valid], axis=1) < 1.e-10):
        raise ValueError('脸部表面包含零长度法线。')
    origin = np.asarray(frame['origin'], dtype=np.float64)
    up = _unit(frame['up'])
    forward = np.asarray(frame['forward'], dtype=np.float64)
    forward = _unit(forward-up*np.dot(up, forward))
    right = _unit(np.cross(up, forward))
    scale = float(frame['eye_distance'])
    if (not np.isfinite(scale) or scale <= 1.e-12 or origin.shape != (3,)
            or not np.isfinite(np.concatenate((origin, up, forward))).all()
            or np.linalg.norm(right) < .9):
        raise ValueError('脸部校准坐标无效，请重新校准。')
    basis = np.column_stack((right, up, forward))
    coordinates = (p-origin) @ basis / scale
    x, y, z = coordinates.T
    source = _unit(original)
    source_face = source @ basis
    mouth_y = -.65
    nose_y = -.30
    if landmarks:
        if 'mouth' in landmarks:
            mouth_y = float((np.asarray(landmarks['mouth'])-origin) @ up / scale)
        if 'nose_tip' in landmarks:
            nose_y = float((np.asarray(landmarks['nose_tip'])-origin) @ up / scale)
    mouth_y = float(np.clip(mouth_y, -1.1, -.30))
    nose_y = float(np.clip(nose_y, mouth_y*.9, -.04))
    chin_y = mouth_y - max(.25, abs(mouth_y)*.5)

    # Localize by facial landmarks and continuous head-section ownership.
    # Neck/body fade is separate from the front/rear transition, so neither
    # UV resolution nor small nose/eyelid occluders cut holes in the face.
    weight = np.ones_like(x) if front_surface is not None else (1.-_smooth(.82,1.16,np.abs(x)))
    weight *= _smooth(chin_y-.20, chin_y+.12, y)
    if front_surface is not None:
        # The entire actual forehead stays inside the full-strength region.
        # Its anatomical height can exceed the old 1.4-eye-distance cutoff.
        top=float(front_surface['top'])
        weight *= 1.-_smooth(top,top+.10,y)
        selected=valid&(weight>0.)
        front_weight=np.zeros_like(weight)
        front_weight[selected]=_front_weight(coordinates[selected],front_surface,
            None if triangle_indices is None else np.asarray(triangle_indices)[selected],
            None if barycentric is None else np.asarray(barycentric)[selected])
        weight *= front_weight
    else:
        # Pure-array callers without mesh geometry retain the conservative
        # envelope. Product initialization always supplies its front surface.
        weight *= 1.-_smooth(.95,1.40,y)
        weight *= _smooth(-.60,-.22,z)
        front_core=(1.-_smooth(.72,.95,np.abs(x)))*_smooth(-.18,0.,z)
        orientation=_smooth(-.12,.22,source_face[:,2])
        weight *= front_core+(1.-front_core)*orientation
    weight *= valid
    if protected is not None:
        protection = np.asarray(protected, dtype=np.float64)
        if protection.shape != valid.shape or not np.isfinite(protection).all():
            raise ValueError('保护遮罩尺寸不匹配或包含无效数值。')
        weight *= 1.-np.clip(protection, 0., 1.)
    weight *= float(np.clip(strength, 0., 1.))

    # A broad smooth cheek has small horizontal normals near the centre. Its
    # width increases under the eyes, creating an arc under a side light while
    # remaining left/right symmetric; no light direction is baked into normals.
    cheek = np.exp(-((y-(mouth_y*.43))/.43)**2)
    # Excessive cheek widening can push the side-lit boundary outside a narrow
    # face silhouette, splitting one shadow into disconnected upper/lower bits.
    wrap = .75 + .30*cheek
    horizontal = (x/wrap) * (.18 + .90*(x/wrap)**2)
    vertical = .30*np.tanh((y+.12)*1.25)
    # Keep a softly modelled nose bridge, without restoring noisy individual
    # triangles. This field is continuous across nose-to-cheek boundaries.
    nose = np.exp(-(x/.19)**2-((y-nose_y)/.26)**2)
    horizontal += .10*(x/.19)*nose
    vertical += .045*((y-nose_y)/.26)*nose
    target = _unit(np.column_stack((horizontal, vertical, np.ones(len(p))))) @ basis.T
    result = _unit(source*(1.-weight[:, None]) + target*weight[:, None])
    # Avoid normalizing/rewriting unrelated atlas pixels or protected regions.
    result[weight <= 0.] = original[weight <= 0.]
    changed = weight > 1.e-6
    if np.any(changed):
        angle = np.degrees(np.arccos(np.clip(np.sum(source[changed]*result[changed], axis=1), -1., 1.)))
        maximum, mean = float(angle.max()), float(angle.mean())
    else:
        maximum = mean = 0.
    return dict(normals=result.astype(np.float32), target_normals=target.astype(np.float32), weight=weight.astype(np.float32),
                diagnostics=dict(method='LANDMARK_WRAPPED_FACE_V4_CONTINUOUS_SURFACE',
                    influenced_samples=int(np.count_nonzero(changed)),
                    max_angle_degrees=maximum, mean_angle_degrees=mean,
                    eye_distance=scale, mouth_height=mouth_y))
