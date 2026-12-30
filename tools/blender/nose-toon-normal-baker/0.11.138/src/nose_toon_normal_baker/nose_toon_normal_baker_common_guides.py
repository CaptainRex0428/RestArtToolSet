"""Target-owned guide inputs for the shared GFN shadow pipeline.

This module adapts region/profile inputs only. Shading, smoothing, patch union
and SDF evaluation remain in the original GFN implementation.
"""
import json
import math
from types import SimpleNamespace
import bpy
import numpy as np
from mathutils import Vector

STATE_KEY = 'nose_normal_common_guides_v71'
OWNER_KEY = 'nose_normal_common_guide_owner'
GUIDE_NAMES = (
    'REGION_OUTLINE_OBJECT_NAME', 'MIRRORED_REGION_OUTLINE_OBJECT_NAME',
    'CHEEK_PROFILE_OBJECT_NAME', 'MIRRORED_CHEEK_PROFILE_OBJECT_NAME',
    'ZERO_HEIGHT_RING_OBJECT_NAME', 'MIRRORED_ZERO_HEIGHT_RING_OBJECT_NAME',
)
SCENE_KEYS = (
    'nose_normal_region_outline_object', 'nose_normal_mirrored_region_outline_object',
    'nose_normal_cheek_profile_object',
)
SETTING_NAMES = ('custom_region_json', 'use_custom_region', 'center_u', 'center_v',
                 'scale_u', 'scale_v', 'mirror_u', 'mirror_u_center', 'rotation_degrees')


def _state(obj):
    try:
        return json.loads(obj.get(STATE_KEY, '{}'))
    except (ValueError, TypeError):
        return {}


def _guide_objects(h, scene):
    result = []
    names = [getattr(h, name, '') for name in GUIDE_NAMES]
    names.extend(scene.get(key, '') for key in SCENE_KEYS)
    for name in names:
        value = bpy.data.objects.get(name) if name else None
        if value is not None and value not in result:
            result.append(value)
    return result


def _remember(h, context, settings, obj, *, archive=False):
    state = _state(obj)
    guides = [guide for guide in _guide_objects(h, context.scene) if guide.parent is obj]
    if not guides:
        return
    state['settings'] = {name: getattr(settings, name) for name in SETTING_NAMES}
    roles = dict(state.get('roles', {}))
    visibility = dict(state.get('visibility', {}))
    for guide in guides:
        canonical = next((getattr(h, key) for key in GUIDE_NAMES
                          if getattr(h, key, None) == guide.name), None)
        if canonical is None:
            canonical = next((key for key, value in roles.items() if value == guide.name), guide.name)
        visibility[canonical] = bool(guide.hide_viewport)
        if archive:
            guide.name = canonical + '__' + h._multitarget_asset_id(obj)[:12]
            guide.hide_viewport = True
        roles[canonical] = guide.name
    state['roles'] = roles
    state['visibility'] = visibility
    state['scene_roles'] = {key: next((canonical for canonical, name in roles.items()
                                      if bpy.data.objects.get(name) is value), '')
                            for key in SCENE_KEYS
                            for value in [bpy.data.objects.get(context.scene.get(key, ''))]}
    # Renaming invalidates scene string references; retain the role mapping explicitly.
    for key, constant in zip(SCENE_KEYS, ('REGION_OUTLINE_OBJECT_NAME',
                                          'MIRRORED_REGION_OUTLINE_OBJECT_NAME',
                                          'CHEEK_PROFILE_OBJECT_NAME')):
        canonical = getattr(h, constant, '')
        if canonical in roles:
            state['scene_roles'][key] = canonical
    obj[STATE_KEY] = json.dumps(state, separators=(',', ':'))


def _migrate_unedited_snapshot_defaults(h, context, settings, obj):
    """Recover only the exact v71 foreign-target reset; keep all old curves.

    A default-looking UV region alone is not evidence: both primary curves
    must still equal the generated default, with no manually edited handles.
    Uncertain/transformed targets and existing artist edits are left intact.
    """
    adapter = getattr(h, '_paint_target', None)
    state = _state(obj)
    if (adapter is None or not obj.get(adapter.AUTHORED_UV_KEY, False)
            or obj.get('nose_normal_common_guides_source_inherited_v72')
            or not state.get('settings')):
        return False
    source = adapter.source_object(obj)
    original = _state(source) if source is not obj else {}
    if not original.get('settings') or not np.allclose(np.asarray(obj.matrix_world), np.eye(4), atol=1.e-8, rtol=0.):
        return False
    defaults = SimpleNamespace(**{name: settings.bl_rna.properties[name].default
                                 for name in SETTING_NAMES})
    expected_region = h.default_rembrandt_curve_uv_region(defaults)
    expected_json = h.custom_region_to_json(expected_region)
    actual = state['settings']
    if (actual.get('custom_region_json') != expected_json
            or not actual.get('use_custom_region')
            or original['settings'].get('custom_region_json') in ('', expected_json)):
        return False
    if any(actual.get(name) != getattr(defaults, name)
           for name in ('mirror_u', 'mirror_u_center', 'rotation_degrees')):
        return False
    # Require the source archive to retain both its own region and an outline.
    source_outline = bpy.data.objects.get(original.get('roles', {}).get(h.REGION_OUTLINE_OBJECT_NAME, ''))
    if source_outline is None or source_outline.parent is not source:
        return False
    outline = bpy.data.objects.get(state.get('roles', {}).get(h.REGION_OUTLINE_OBJECT_NAME, ''))
    profile = bpy.data.objects.get(state.get('roles', {}).get(h.CHEEK_PROFILE_OBJECT_NAME, ''))
    if (outline is None or profile is None or outline.parent is not obj or profile.parent is not obj
            or not outline.data.splines or not profile.data.splines):
        return False
    outline_spline, profile_spline = outline.data.splines[0], profile.data.splines[0]
    if (outline_spline.type != 'POLY' or len(outline_spline.points) != 9
            or profile_spline.type != 'BEZIER' or len(profile_spline.bezier_points) != 5
            or any(p.handle_left_type != 'AUTO' or p.handle_right_type != 'AUTO'
                   for p in profile_spline.bezier_points)):
        return False
    # JSON rounding is part of the original generator's region contract.
    region = tuple(tuple(x) for x in json.loads(expected_json))
    expected_outline = list(h.local_points_from_uv_region(obj, region))
    expected_outline.append(expected_outline[0])
    actual_outline = [outline.matrix_local @ Vector(p.co[:3]) for p in outline_spline.points]
    tolerance = max(1.e-8, max(obj.dimensions)*1.e-6)
    if max((a-b).length for a,b in zip(actual_outline, expected_outline)) > tolerance:
        return False
    samples = [h.mesh_local_surface_at_uv(obj.data, uv)
               for uv in h.horizontal_region_profile_uvs(region, point_count=5)]
    initial = [p+n*(max(obj.dimensions)*.015)*w
               for (p,n),w in zip(samples, (0., .55, 1., .55, 0.))]
    depths = []
    previous_uv = None
    for point in initial:
        uv = h.mesh_uv_at_local_point(obj.data, point, preferred_uv=previous_uv)
        surface, normal = h.mesh_local_surface_at_uv(obj.data, uv)
        depths.append((point-surface).dot(normal))
        previous_uv = uv
    depths[0] = depths[-1] = 0.
    expected_profile = [surface+normal*depth for (surface,normal),depth in zip(samples,depths)]
    actual_profile = [profile.matrix_local @ point.co for point in profile_spline.bezier_points]
    if max((a-b).length for a,b in zip(actual_profile,expected_profile)) > tolerance:
        return False
    # Use archived settings rather than overwriting them from a different
    # active target. Rename every old role and retain the full backup mapping.
    backup = json.loads(json.dumps(state))
    for canonical, name in state.get('roles', {}).items():
        curve = bpy.data.objects.get(name)
        if curve is not None and curve.parent is obj:
            curve.name = canonical + '__v71_default_backup_' + h._multitarget_asset_id(obj)[:12]
            backup['roles'][canonical] = curve.name
            curve.hide_viewport = True
    obj['nose_normal_common_guides_v71_default_backup'] = json.dumps(backup, separators=(',', ':'))
    obj.pop(STATE_KEY, None)
    if str(context.scene.get(OWNER_KEY, '')) == h._multitarget_asset_id(obj):
        context.scene.pop(OWNER_KEY, None)
    obj['nose_normal_common_guides_v71_default_recovered'] = True
    return True


def _inherit_source_guides(h, context, settings, obj):
    """Clone authored inputs onto an evaluated copy of the SAME source.

    A modifier snapshot is a different object ID, not a new artistic target.
    Its unchanged authored UV layout keeps region/profile data meaningful.
    Keep the source curves intact and preserve primary control points in world
    space; only the derived mirrored references are rebuilt on the full mesh.
    """
    adapter = getattr(h, '_paint_target', None)
    if (adapter is None or not obj.get(adapter.AUTHORED_UV_KEY, False)
            or _state(obj).get('settings')):
        return False
    source = adapter.source_object(obj)
    if source is obj:
        return False
    candidates = []
    for guide in _guide_objects(h, context.scene):
        owner = guide.parent
        if (owner is not None and owner is not obj
                and adapter.source_object(owner) is source and owner not in candidates):
            candidates.append(owner)
    if not candidates and _state(source).get('settings'):
        candidates.append(source)
    if not candidates:
        return False
    owner = candidates[0]
    # Current scene settings belong to the active guides. Inactive source
    # archives already contain their own settings and must not be overwritten.
    active = any(guide.parent is owner for guide in _guide_objects(h, context.scene))
    if active:
        _remember(h, context, settings, owner, archive=True)
    inherited = _state(owner)
    if not inherited.get('settings'):
        return False
    state = json.loads(json.dumps(inherited))
    roles = {}
    for canonical, name in inherited.get('roles', {}).items():
        original = bpy.data.objects.get(name)
        if original is None or original.parent is not owner:
            continue
        duplicate = original.copy()
        duplicate.data = original.data.copy()
        duplicate.name = canonical + '__' + h._multitarget_asset_id(obj)[:12]
        context.scene.collection.objects.link(duplicate)
        world = original.matrix_world.copy()
        duplicate.parent = obj
        duplicate.matrix_world = world
        duplicate.hide_viewport = bool(inherited.get('visibility', {}).get(canonical, False))
        roles[canonical] = duplicate.name
    state['roles'] = roles
    state['inherited_source'] = source.name
    obj[STATE_KEY] = json.dumps(state, separators=(',', ':'))
    obj['nose_normal_common_guides_source_inherited_v72'] = True
    context.view_layer.update()
    return True


def _activate(h, context, settings, obj):
    scene = context.scene
    current = _guide_objects(h, scene)
    owners = []
    for guide in current:
        owner = guide.parent
        if owner is not None and owner is not obj and owner not in owners:
            owners.append(owner)
    # Snapshot the outgoing target before applying the incoming target's settings.
    for owner in owners:
        _remember(h, context, settings, owner, archive=True)
    switched = bool(owners) or str(scene.get(OWNER_KEY, '')) != h._multitarget_asset_id(obj)
    if owners:
        for key in SCENE_KEYS:
            scene.pop(key, None)
    state = _state(obj)
    restored = False
    if switched and state.get('settings'):
        h._custom_region_settings_sync_depth += 1
        try:
            for name, value in state['settings'].items():
                if name in SETTING_NAMES:
                    setattr(settings, name, value)
        finally:
            h._custom_region_settings_sync_depth -= 1
        restored = True  # Saved user region remains authoritative even if curves were deleted.
        for canonical, name in state.get('roles', {}).items():
            guide = bpy.data.objects.get(name)
            if guide is None or guide.parent is not obj:
                continue
            guide.name = canonical
            guide.hide_viewport = bool(state.get('visibility', {}).get(canonical, False))
            state['roles'][canonical] = guide.name
            restored = True
        for key, canonical in state.get('scene_roles', {}).items():
            name = state.get('roles', {}).get(canonical)
            if name and bpy.data.objects.get(name) is not None:
                scene[key] = name
        obj[STATE_KEY] = json.dumps(state, separators=(',', ':'))
    scene[OWNER_KEY] = h._multitarget_asset_id(obj)
    return switched, bool(owners), restored


def _hull(points):
    points = sorted(set((float(p[0]), float(p[1])) for p in points))
    if len(points) < 3:
        return points
    def cross(a, b, c):
        return (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
    lower, upper = [], []
    for p in points:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(points):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def _area(polygon):
    return abs(sum(a[0]*b[1]-a[1]*b[0]
                   for a, b in zip(polygon, polygon[1:]+polygon[:1]))) * .5


def _clip_to_triangle(polygon, triangle):
    """Clip a convex region against one UV triangle (either UV orientation)."""
    a, b, c = triangle
    orientation = 1. if ((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])) >= 0. else -1.
    output = list(polygon)
    for a, b in zip(triangle, triangle[1:]+triangle[:1]):
        source, output = output, []
        if not source:
            break
        def side(p):
            return orientation*((b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]))
        previous = source[-1]
        previous_side = side(previous)
        for current in source:
            current_side = side(current)
            if (current_side >= 0.) != (previous_side >= 0.):
                t = previous_side / (previous_side-current_side)
                output.append((previous[0]+t*(current[0]-previous[0]),
                               previous[1]+t*(current[1]-previous[1])))
            if current_side >= 0.:
                output.append(tuple(current))
            previous, previous_side = current, current_side
    return output


def _covered_region(region, triangles):
    """Reject convex hulls spanning UV holes/concavities before guide creation."""
    region = list(region)
    area = _area(region)
    if area <= 1.e-14:
        return False
    covered = sum(_area(_clip_to_triangle(region, [tuple(p) for p in tri])) for tri in triangles)
    if abs(covered-area) > max(1.e-13, area*1.e-6):
        return False
    # Overlapping UVs can obscure an area deficit. Independently check the
    # exact horizontal line used for the five profile anchors and its samples.
    center_y = sum(p[1] for p in region)/len(region)
    crossings = []
    for a,b in zip(region, region[1:]+region[:1]):
        if (a[1] <= center_y < b[1]) or (b[1] <= center_y < a[1]):
            crossings.append(a[0]+(center_y-a[1])*(b[0]-a[0])/(b[1]-a[1]))
    if len(crossings) < 2:
        return False
    intervals = []
    for triangle in triangles:
        triangle = [tuple(p) for p in triangle]
        xs = []
        for a,b in zip(triangle, triangle[1:]+triangle[:1]):
            if (a[1] <= center_y < b[1]) or (b[1] <= center_y < a[1]):
                xs.append(a[0]+(center_y-a[1])*(b[0]-a[0])/(b[1]-a[1]))
        if len(xs) >= 2:
            intervals.append((min(xs),max(xs)))
    cursor, end = min(crossings), max(crossings)
    tolerance = max(1.e-10, (end-cursor)*1.e-7)
    for left, right in sorted(intervals):
        if right < cursor:
            continue
        if left > cursor+tolerance:
            return False
        cursor = max(cursor, right)
        if cursor >= end-tolerance:
            return True
    return False


def _grow_covered_region(triangles, group, chosen, centers, distance):
    """Find a useful convex patch without bridging packed UV gutters.

    A cheek can contain a UV hole inside its unconstrained convex hull. Falling
    back to one mesh triangle makes its editable guides almost invisible and
    depends on tessellation density. Grow a covered hull from a few nearby
    seeds instead; bound the number of candidates, not the physical patch size.
    """
    group_uv = np.asarray([triangles[i][1] for i in group])
    low, high = group_uv.min(axis=1), group_uv.max(axis=1)
    def covered(region):
        points = np.asarray(region)
        nearby = np.all(high >= points.min(axis=0), axis=1) & np.all(low <= points.max(axis=0), axis=1)
        return _covered_region(region, group_uv[nearby])
    best, best_area = None, 0.
    for seed in sorted(chosen, key=lambda i: distance[i])[:3]:
        hull = [tuple(p) for p in triangles[seed][1]]
        ordered = sorted(chosen, key=lambda i: float(np.linalg.norm(centers[i]-centers[seed])))
        if len(ordered) > 64:
            ordered = [ordered[i] for i in np.linspace(0, len(ordered)-1, 64, dtype=int)]
        for index in ordered:
            candidate = _hull(hull+[tuple(p) for p in triangles[index][1]])
            if covered(candidate):
                hull = candidate
        # A convex inset stays inside the verified patch and clears UV gutters.
        center = np.mean(hull, axis=0)
        candidate = tuple(tuple(center+(np.asarray(p)-center)*.92) for p in hull)
        area = _area(candidate)
        if area > best_area and covered(candidate):
            best, best_area = candidate, area
    return best


def default_region(obj):
    """Choose a compact region on one actual UV island, never source-head UVs.

    Local X/Z and -Y are only a conventional face placement heuristic. The
    shading algorithm does not depend on that convention, and the generated
    editable guides are still valid for arbitrarily oriented/non-face meshes.
    """
    mesh = obj.data
    uv_layer = mesh.uv_layers.active
    if uv_layer is None:
        raise ValueError('目标模型需要有效的绘制 UV。')
    mesh.calc_loop_triangles()
    if not mesh.loop_triangles:
        raise ValueError('目标模型没有可用于阴影区域的三角面。')
    coords = np.empty((len(mesh.vertices), 3), dtype=np.float64)
    mesh.vertices.foreach_get('co', coords.ravel())
    center = (coords.min(axis=0) + coords.max(axis=0)) * .5
    extent = np.maximum(coords.max(axis=0) - coords.min(axis=0), 1.e-8)
    normalized = (coords-center) / extent
    triangles, centers, areas = [], [], []
    for tri in mesh.loop_triangles:
        uv = np.array([tuple(uv_layer.data[i].uv) for i in tri.loops], dtype=np.float64)
        if not np.isfinite(uv).all():
            continue
        edge_a, edge_b = uv[1]-uv[0], uv[2]-uv[0]
        area = abs(float(edge_a[0]*edge_b[1]-edge_a[1]*edge_b[0])) * .5
        if area <= 1.e-14:
            continue
        triangles.append((tuple(tri.vertices), uv))
        centers.append(normalized[list(tri.vertices)].mean(axis=0))
        areas.append(area)
    if not triangles:
        raise ValueError('目标 UV 全部退化，无法建立阴影区域。')
    # UV edges also include mesh vertex IDs; coincident coordinates on unrelated
    # islands must not merge their regions.
    parent = list(range(len(triangles)))
    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    edges = {}
    for i, (vertices, uv) in enumerate(triangles):
        keys = [(vertices[k], round(float(uv[k, 0]), 7), round(float(uv[k, 1]), 7)) for k in range(3)]
        for k in range(3):
            edge = tuple(sorted((keys[k], keys[(k+1)%3])))
            previous = edges.setdefault(edge, i)
            parent[root(i)] = root(previous)
    groups = {}
    for i in range(len(triangles)):
        groups.setdefault(root(i), []).append(i)
    centers = np.asarray(centers)
    target = np.array((.22, -.28, -.18))
    distance = np.sum(((centers-target)*np.array((1., .7, 1.2)))**2, axis=1)
    # Favor a side/front region, but avoid choosing a tiny eyelash island.
    maximum_area = max(sum(areas[i] for i in ids) for ids in groups.values())
    eligible = [ids for ids in groups.values() if sum(areas[i] for i in ids) >= maximum_area*.025]
    group = min(eligible, key=lambda ids: float(np.min(distance[ids])))
    seed = min(group, key=lambda i: distance[i])
    seed_point = centers[seed]
    chosen = [i for i in group if float(np.linalg.norm(centers[i]-seed_point)) < .18]
    if not chosen:
        chosen = [seed]
    hull = _hull(point for i in chosen for point in triangles[i][1])
    if len(hull) < 3:
        hull = [tuple(point) for point in triangles[seed][1]]
    # Keep the outline inside the chosen patch and away from outer UV gutters.
    center_uv = np.mean(hull, axis=0)
    region = tuple(tuple(center_uv + (np.asarray(point)-center_uv)*.85) for point in hull)
    if not _covered_region(region, [triangles[i][1] for i in group]):
        region = _grow_covered_region(triangles, group, chosen, centers, distance)
        if region is None:
            # Last resort for degenerate/overlapping imported UV layouts.
            seed_uv = triangles[seed][1]
            seed_center = seed_uv.mean(axis=0)
            region = tuple(tuple(seed_center+(point-seed_center)*.75) for point in seed_uv)
    return region


def _repair_legacy_profile_parent_scale(h, context, profile):
    """Migrate only the exact stale-parent-matrix creation bug, retaining backup.

    The two fixed endpoints reveal the bug without guessing from an artist's
    depth: they contain world-scaled anchors instead of local anchors. A later
    parent transform must not hide an exact historical uniform-scale signature.
    Other existing profiles and native GFN are untouched.
    """
    if profile is None or profile.parent is None or not profile.data.splines:
        return False
    spline = profile.data.splines[0]
    if spline.type != 'BEZIER' or len(spline.bezier_points) < 3:
        return False
    try:
        payload = json.loads(profile.get(h.CHEEK_PROFILE_DEPTH_ANCHORS_KEY, ''))
        values = payload['anchors']
        if len(values) != len(spline.bezier_points) or any(len(row) != 8 for row in values):
            return False
    except (ValueError, TypeError, KeyError):
        return False
    obj = profile.parent
    extent = max(max(v.co[k] for v in obj.data.vertices)-min(v.co[k] for v in obj.data.vertices)
                 for k in range(3))
    tolerance = max(1.e-6, extent * 1.e-5)
    endpoints = (0, len(values)-1)
    surfaces = [Vector(values[i][2:5]) for i in endpoints]
    current_points = [profile.matrix_local @ spline.bezier_points[i].co for i in endpoints]
    if any((current-surface).length <= max(tolerance, extent*.25)
           for current, surface in zip(current_points, surfaces)):
        return False
    current_matrix_matches = all((current-obj.matrix_world @ surface).length <= tolerance
                                 for current, surface in zip(current_points, surfaces))
    # Old imported heads commonly had a uniform object scale. That original
    # matrix is not stored after an artist moves/rotates/resizes the parent.
    # Require one positive scalar to explain all six endpoint coordinates,
    # without fitting a translation or independent axes (which could fit edits).
    denominator = sum(surface.length_squared for surface in surfaces)
    historical_scale = (sum(current.dot(surface) for current, surface in zip(current_points, surfaces)) /
                        denominator) if denominator > 1.e-20 else 0.
    historical_scale_matches = (math.isfinite(historical_scale) and historical_scale > 0. and
                                all((current-surface*historical_scale).length <= tolerance
                                    for current, surface in zip(current_points, surfaces)))
    if not (current_matrix_matches or historical_scale_matches):
        return False
    backup = dict(anchors=profile.get(h.CHEEK_PROFILE_DEPTH_ANCHORS_KEY),
                  matrix_basis=[list(row) for row in profile.matrix_basis],
                  points=[dict(co=list(p.co), left=list(p.handle_left), right=list(p.handle_right),
                               left_type=p.handle_left_type, right_type=p.handle_right_type)
                          for p in spline.bezier_points])
    key = 'nose_normal_legacy_profile_scale_backup_v71'
    if not profile.get(key):
        profile[key] = json.dumps(backup, separators=(',', ':'))
    anchors = [(tuple(row[:2]), Vector(row[2:5]), Vector(row[5:8]).normalized()) for row in values]
    depths = [extent*.015*math.sin(math.pi*i/(len(values)-1)) for i in range(len(values))]
    depths[0] = depths[-1] = 0.
    h._set_cheek_profile_control_depths(profile, anchors, depths)
    context.view_layer.update()
    profile['nose_normal_common_profile_scale_repaired'] = True
    return True


def ensure_guides(h, context, settings, obj, *, native_ensure=None, universal=None):
    """Call for ALL targets, including native GFN, before any source-cache build.

    Pass the original legacy ensure_guides as native_ensure. Target switching is
    handled here before delegating native initialization, so authored curves are
    archived/restored rather than lost when visiting a non-GFN target.
    """
    if obj is None:
        return
    if universal is None:
        universal = h._universal.is_universal(obj)
    from . import nose_toon_normal_baker_face_guides as face_guides
    source = h._paint_target.source_object(obj)
    kind = str(obj.get(face_guides.KIND_KEY, source.get(face_guides.KIND_KEY, 'FACE')))
    if kind == 'OTHER':
        _activate(h, context, settings, obj)
        # Keep target-owned artist data archived for returning to FACE mode.
        _remember(h, context, settings, obj, archive=True)
        for key in SCENE_KEYS:
            context.scene.pop(key, None)
        context.scene.pop(OWNER_KEY, None)
        h._custom_region_settings_sync_depth += 1
        try:
            settings.use_custom_region = False
            settings.custom_region_json = ''
            settings.mirror_u = False
        finally:
            h._custom_region_settings_sync_depth -= 1
        return
    _migrate_unedited_snapshot_defaults(h, context, settings, obj)
    inherited = _inherit_source_guides(h, context, settings, obj)
    switched, foreign, restored = _activate(h, context, settings, obj)
    if not universal:
        if foreign and not restored:
            # A new authored GFN target must not inherit the previous target's
            # region coordinates or disabled mirror flag.
            h._custom_region_settings_sync_depth += 1
            try:
                for name in SETTING_NAMES:
                    prop = settings.bl_rna.properties.get(name)
                    if prop is not None:
                        setattr(settings, name, prop.default)
            finally:
                h._custom_region_settings_sync_depth -= 1
        if native_ensure is None:
            raise ValueError('原始 GFN 曲线初始化函数未提供。')
        face_guides.ensure_native_eye_safe_default(h,context,settings,obj)
        native_ensure(context, settings, obj)
        if inherited:
            # Source half-mesh references cannot project mirrored UVs. The
            # evaluated target has both halves and is now the correct surface.
            h.create_or_update_mirrored_region_outline(context, obj, settings,
                                                      h.custom_region_points(settings))
            profile = h.cheek_profile_object(context.scene)
            if profile is not None:
                h.update_cheek_profile_references(context, settings, profile=profile,
                                                  samples=h.cheek_profile_samples(profile))
        _remember(h, context, settings, obj)
        return
    plan = face_guides.prepare(obj)
    if not plan.get('preserve'):
        face_guides.apply(h, context, settings, obj, plan)
    _remember(h, context, settings, obj)
