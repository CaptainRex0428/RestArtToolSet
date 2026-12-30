"""Conservative geometric face candidates, independent of object axes and UVs.

This recognizes paired eye contours and a central mouth opening. Disconnected
eyelashes are checked against the surrounding head cross-section rather than
treated as independent tiny faces. Truly ambiguous meshes retain calibration.
All coordinates returned by detect_face are in the supplied mesh's local space.
"""
import itertools
import numpy as np


def frame_from_landmarks(eye_a, eye_b, nose_tip, mouth):
    """Calibrate from four surface picks: eye A, eye B, nose tip, mouth centre.

    Ordering the eyes only changes the horizontal sign. Mouth resolves up and
    nose resolves forward, so neither object axes nor camera orientation matter.
    """
    points = np.asarray((eye_a, eye_b, nose_tip, mouth), dtype=np.float64)
    if points.shape != (4, 3) or not np.isfinite(points).all():
        return dict(success=False, confidence=0., reasons=['FOUR_FINITE_LANDMARKS_REQUIRED'])
    a, b, nose, mouth = points
    distance = float(np.linalg.norm(b-a))
    if distance < 1.e-10:
        return dict(success=False, confidence=0., reasons=['EYE_POINTS_TOO_CLOSE'])
    origin = (a+b)*.5
    right = (b-a)/distance
    up = origin-mouth
    up -= right*np.dot(up, right)
    if np.linalg.norm(up) < distance*.1:
        return dict(success=False, confidence=0., reasons=['MOUTH_MUST_BE_BELOW_EYES'])
    up /= np.linalg.norm(up)
    forward = np.cross(right, up)
    depth = float(np.dot(nose-origin, forward))
    if abs(depth) < distance*.01:
        return dict(success=False, confidence=0., reasons=['NOSE_MUST_PROTRUDE_FROM_FACE_PLANE'])
    if depth < 0:
        forward = -forward
    return dict(success=True, confidence=1., method='ARTIST_FOUR_POINT_CALIBRATION',
        reasons=['ARTIST_CALIBRATED'], landmarks=dict(eye_a=a.tolist(),eye_b=b.tolist(),
        nose_tip=nose.tolist(),mouth=mouth.tolist()), frame=dict(origin=origin.tolist(),
        right=right.tolist(),up=up.tolist(),forward=forward.tolist(),eye_distance=distance))


def boundary_features(positions, polygon_vertices):
    positions = np.asarray(positions, dtype=np.float64)
    counts = {}
    for polygon in polygon_vertices:
        polygon = list(polygon)
        for a, b in zip(polygon, polygon[1:]+polygon[:1]):
            edge = tuple(sorted((int(a), int(b))))
            counts[edge] = counts.get(edge, 0)+1
    adjacency = {}
    for (a, b), count in counts.items():
        if count == 1:
            adjacency.setdefault(a, []).append(b)
            adjacency.setdefault(b, []).append(a)
    seen, features = set(), []
    for first in adjacency:
        if first in seen:
            continue
        stack, indices = [first], []
        while stack:
            index = stack.pop()
            if index in seen:
                continue
            seen.add(index)
            indices.append(index)
            stack.extend(adjacency[index])
        points = positions[indices]
        center = points.mean(axis=0)
        _u, singular, axes = np.linalg.svd(points-center, full_matrices=False)
        if len(singular) < 3:
            continue
        features.append(dict(index=len(features), vertices=indices,
            closed=all(len(adjacency[index]) == 2 for index in indices),
            center=center.tolist(), axes=axes.tolist(),
            radii=(singular/np.sqrt(max(1, len(points)-1))).tolist()))
    return features


def detect_arrays(positions, polygon_vertices):
    """Return success/confidence/reasons, landmarks, frame and boundary evidence.

    Confidence is a rule-based quality score, not a calibrated probability.
    `right` follows stable eye-rim index order; it is not anatomical handedness.
    """
    positions = np.asarray(positions, dtype=np.float64)
    result = dict(success=False, confidence=0., reasons=[], method='OPEN_EYE_MOUTH_GEOMETRY',
                  landmarks=None, frame=None, candidates=[])
    if positions.ndim != 2 or positions.shape[1] != 3 or len(positions) < 12 or not np.isfinite(positions).all():
        result['reasons'].append('INVALID_OR_INSUFFICIENT_GEOMETRY')
        return result
    features = boundary_features(positions, polygon_vertices)
    result['boundary_features'] = features
    eye_rims = [f for f in features if f['closed'] and len(f['vertices']) >= 6
                and f['radii'][0] > 1.e-12
                and .18 <= f['radii'][1]/f['radii'][0] <= .8
                and f['radii'][2]/f['radii'][0] < .25]
    for a, b in itertools.combinations(eye_rims, 2):
        ca, cb = np.asarray(a['center']), np.asarray(b['center'])
        distance = np.linalg.norm(cb-ca)
        if distance < 1.e-12:
            continue
        right = (cb-ca)/distance
        width_a, width_b = 2.8*a['radii'][0], 2.8*b['radii'][0]
        if not (.2 < width_a/distance < .8 and .2 < width_b/distance < .8):
            continue
        ratio = min(width_a, width_b)/max(width_a, width_b)
        if ratio < .7 or min(abs(np.dot(f['axes'][0], right)) for f in (a, b)) < .7:
            continue
        eye_center = (ca+cb)*.5
        mouth_candidates = []
        for mouth in features:
            if mouth in (a, b) or not mouth['closed'] or len(mouth['vertices']) < 6:
                continue
            delta = np.asarray(mouth['center'])-eye_center
            central = abs(np.dot(delta, right))/distance
            vertical = np.linalg.norm(delta-right*np.dot(delta, right))/distance
            size = 2.8*mouth['radii'][0]/distance
            if central < .16 and .35 < vertical < 1.1 and .15 < size < .8:
                mouth_candidates.append(mouth)
        if not mouth_candidates:
            continue
        # Mouth inner/outer rims are one evidence cluster, not rival hypotheses.
        mouth_points = np.asarray([f['center'] for f in mouth_candidates])
        mouth_offsets = mouth_points-mouth_points.mean(axis=0)
        if np.max(np.linalg.norm(mouth_offsets, axis=1)) > distance*.18:
            # A closed mouth may contain separate lip seams, teeth and an
            # inner cavity. Their centres agree in the facial plane but can
            # differ substantially in depth. Check that agreement using the
            # eye planes, independently of the proposed mouth/frame, instead
            # of rejecting a normal layered mouth as multiple mouths.
            plane_a = np.asarray(a['axes'][2])
            plane_b = np.asarray(b['axes'][2])
            plane_b = plane_b if np.dot(plane_a, plane_b) >= 0. else -plane_b
            facial_depth = plane_a+plane_b
            facial_depth -= right*np.dot(facial_depth, right)
            norm = np.linalg.norm(facial_depth)
            if norm < 1.e-8:
                continue
            facial_depth /= norm
            depth_offsets = mouth_offsets@facial_depth
            planar_offsets = mouth_offsets-depth_offsets[:, None]*facial_depth
            if (np.max(np.linalg.norm(planar_offsets, axis=1)) > distance*.18 or
                    np.ptp(depth_offsets) > distance*.5):
                continue
        mouth = mouth_points.mean(axis=0)
        up = eye_center-mouth
        up -= right*np.dot(up, right)
        up /= np.linalg.norm(up)
        forward = np.cross(right, up)
        projected = (positions-eye_center) @ np.column_stack((right, up, forward))
        # Eyelashes/eyebrows often consist of dozens of separate closed cards.
        # Three cards on ONE eye can pass all local eye/mouth/nose rules. A face
        # hypothesis must also fit the surrounding head at eye height. Use a
        # narrow cross-section (not whole-object bounds, which include a torso)
        # and robust extents so sparse accessories cannot set the face width.
        section = projected[np.abs(projected[:, 1]) < distance*.25, 0]
        if len(section) < 12:
            continue
        left_extent, right_extent = np.quantile(section, (.02, .98))
        section_width = float(right_extent-left_extent)
        eye_span_fraction = distance/max(section_width, 1.e-12)
        section_center_offset = abs(float(left_extent+right_extent))*.5/distance
        if not (.27 < eye_span_fraction < .85) or section_center_offset > .28:
            continue
        mouth_height = np.dot(mouth-eye_center, up)
        nose_mask = ((np.abs(projected[:, 0]) < distance*.16) &
                     (projected[:, 1] < distance*.05) &
                     (projected[:, 1] > mouth_height*.85))
        indices = np.flatnonzero(nose_mask)
        if not len(indices):
            continue
        # Resolve the sign using only the eye-to-mouth band. A merged torso or
        # long neck must not move the face frame through a whole-object centre.
        # Exactly one side must contain a plausible central nose protrusion;
        # symmetric/ambiguous geometry is left for artist calibration.
        nose_candidates = []
        for sign in (1., -1.):
            index = indices[np.argmax(projected[indices, 2]*sign)]
            depth = float(projected[index, 2]*sign/distance)
            if .025 < depth < .65:
                nose_candidates.append((int(index), depth, sign))
        if len(nose_candidates) != 1:
            continue
        nose_index, prominence, sign = nose_candidates[0]
        forward *= sign
        # Both eye rim planes must agree with the proposed forward direction.
        plane_alignment = min(abs(np.dot(f['axes'][2], forward)) for f in (a, b))
        if plane_alignment < .45:
            continue
        score = float(min(.88, .65+.12*ratio+.10*plane_alignment))
        result['candidates'].append(dict(confidence=score, eye_rims=[a['index'], b['index']],
            mouth_rims=[f['index'] for f in mouth_candidates], nose_vertex=int(nose_index),
            eye_span_fraction=float(eye_span_fraction),
            section_center_offset=float(section_center_offset),
            nose_prominence=prominence, landmarks={'eye_a':ca.tolist(), 'eye_b':cb.tolist(),
            'mouth':mouth.tolist(), 'nose_tip':positions[nose_index].tolist()},
            frame={'origin':eye_center.tolist(), 'right':right.tolist(), 'up':up.tolist(),
                   'forward':forward.tolist(), 'eye_distance':float(distance)}))
    candidates = sorted(result['candidates'], key=lambda x:x['confidence'], reverse=True)
    if not candidates:
        result['reasons'].append('NO_UNAMBIGUOUS_EYE_MOUTH_NOSE_CONFIGURATION')
        return result
    # A complete eyelid rim and a nearby lash ribbon describe the same eye,
    # not two different faces. Consolidate only when BOTH eye centres and the
    # independently found nose agree, preserving genuine multi-face ambiguity.
    distinct = []
    for candidate in candidates:
        duplicate = False
        for existing in distinct:
            scale = max(candidate['frame']['eye_distance'], existing['frame']['eye_distance'])
            eyes = np.asarray([candidate['landmarks'][k] for k in ('eye_a','eye_b')])
            other = np.asarray([existing['landmarks'][k] for k in ('eye_a','eye_b')])
            eye_error = min(np.max(np.linalg.norm(eyes-other,axis=1)),
                            np.max(np.linalg.norm(eyes-other[::-1],axis=1)))
            nose_error = np.linalg.norm(np.asarray(candidate['landmarks']['nose_tip'])-
                                        existing['landmarks']['nose_tip'])
            mouth_error = np.linalg.norm(np.asarray(candidate['landmarks']['mouth'])-
                                         existing['landmarks']['mouth'])
            if eye_error < scale*.25 and nose_error < scale*.12 and mouth_error < scale*.2:
                duplicate = True
                existing.setdefault('corroborating_eye_rims', []).append(candidate['eye_rims'])
                break
        if not duplicate:
            distinct.append(candidate)
    candidates = distinct
    if len(candidates) > 1 and candidates[0]['confidence']-candidates[1]['confidence'] < .10:
        result['confidence'] = candidates[0]['confidence']
        result['reasons'].append('MULTIPLE_FACE_CONFIGURATIONS_REQUIRE_CALIBRATION')
        return result
    best = candidates[0]
    result.update(success=True, confidence=best['confidence'], landmarks=best['landmarks'], frame=best['frame'])
    result['evidence'] = {key:best[key] for key in ('eye_rims','mouth_rims','nose_vertex','nose_prominence',
        'eye_span_fraction','section_center_offset')}
    result['evidence']['corroborating_eye_rims'] = best.get('corroborating_eye_rims', [])
    result['reasons'] = ['PAIRED_OPEN_EYE_RIMS', 'CENTRAL_MOUTH_CLUSTER', 'CENTRAL_NOSE_PROMINENCE',
                         'GEOMETRIC_CANDIDATE_REQUIRES_ARTIST_REVIEW']
    return result


def detect_face(obj):
    if obj is None or getattr(obj, 'type', None) != 'MESH':
        return dict(success=False, confidence=0., reasons=['MESH_REQUIRED'], landmarks=None, frame=None)
    mesh = obj.data
    positions = np.empty((len(mesh.vertices), 3), dtype=np.float64)
    mesh.vertices.foreach_get('co', positions.ravel())
    polygons = [tuple(p.vertices) for p in mesh.polygons]
    result = detect_arrays(positions, polygons)
    if result.get('success'):
        return result
    # Some authored GFN heads have closed eye sockets and the eye rims are
    # therefore interior edges, so boundary-only detection sees no eye pair.
    # Use semantic vertex groups only as a conservative fallback: remove faces
    # wholly inside named eye/mouth cavities, exposing the authored rims to the
    # same geometry detector. No vertices, groups or polygons are modified.
    groups = getattr(obj, 'vertex_groups', None)
    if groups is None:
        return result
    semantic = {
        group.index for group in groups
        if any(token in group.name.lower() for token in
               ('eye socket', 'eye_socket', 'mouth interior', 'mouth_interior'))
    }
    if not semantic:
        return result
    memberships = {}
    for vertex in mesh.vertices:
        memberships[vertex.index] = {
            item.group for item in vertex.groups if item.weight > .5
        }
    def cavity_face(poly):
        if not poly:
            return False
        common = semantic.copy()
        for index in poly:
            common.intersection_update(memberships[index])
            if not common:
                return False
        return True
    filtered = [poly for poly in polygons if not cavity_face(poly)]
    if len(filtered) == len(polygons):
        return result
    fallback = detect_arrays(positions, filtered)
    if fallback.get('success'):
        fallback['method'] = 'OPEN_EYE_MOUTH_SEMANTIC_CAVITY_FALLBACK'
        fallback['reasons'] = list(fallback.get('reasons', ())) + ['SEMANTIC_CAVITY_GROUPS']
        fallback['semantic_groups'] = [groups[index].name for index in semantic]
        fallback['semantic_removed_polygons'] = len(polygons) - len(filtered)
        return fallback
    return result
