"""Vectorized equivalents of static anatomy startup math."""
import numpy as np


def _normalize(values):
    a = np.asarray(values, dtype=np.float64).reshape(-1, 3)
    length = np.sqrt(np.sum(a * a, axis=1))
    good = length > 1.e-12
    result = a / np.where(good, length, 1.)[:, None]
    result[~good] = (0., 0., 1.)
    return result


def _guide(weights):
    w = np.clip(np.nan_to_num(np.asarray(weights, dtype=np.float64), nan=1.), 0., 1.)
    blocked = w <= 1.e-12
    strength = 2. * w
    scale = np.where(w < .5, 4. - 6. * w, 1. / np.maximum(2. * w, 1.e-12))
    strength[blocked] = 0.
    scale[blocked] = np.inf
    return blocked, strength, scale


def _edges(adjacency, count, allowed=None):
    # Build once, keeping the exact original neighbor order and duplicates.
    rows, cols = [], []
    for index, neighbors in enumerate(adjacency):
        if allowed is not None and not allowed[index]:
            continue
        for neighbor in neighbors:
            neighbor = int(neighbor)
            if 0 <= neighbor < count and (allowed is None or allowed[neighbor]):
                rows.append(index); cols.append(neighbor)
    row = np.asarray(rows, dtype=np.int64)
    col = np.asarray(cols, dtype=np.int64)
    return row, col, np.bincount(row, minlength=count).astype(np.float64)


def smooth(source_normals, geometry_normals, adjacency, roi_mask, *,
           guide_weights=None, iterations=12, screen_strength=.25):
    count = len(source_normals)
    if not (len(geometry_normals) == len(adjacency) == len(roi_mask) == count):
        raise ValueError('normal smoothing inputs must have matching lengths')
    if guide_weights is None: guide_weights = (.5,) * count
    if len(guide_weights) != count:
        raise ValueError('guide weight count does not match the normal field')
    source = _normalize(source_normals); geometry = _normalize(geometry_normals)
    blocked, strength, _ = _guide(guide_weights)
    allowed = np.asarray(roi_mask, dtype=bool) & ~blocked
    rows, cols, degree = _edges(adjacency, count, allowed)
    active = allowed & (degree > 0)
    screen = max(0., min(1., float(screen_strength)))
    blend = np.minimum(.92, (1. - screen) * .55 * strength)[active, None]
    current = source.copy()
    for _ in range(max(0, int(iterations))):
        total = np.zeros((count, 3), dtype=np.float64)
        np.add.at(total, rows, current[cols])
        average = total[active] * (1. / degree[active, None])
        guided = _normalize(average * .8 + geometry[active] * .2)
        updated = source.copy()
        updated[active] = _normalize(source[active] * (1. - blend) + guided * blend)
        current = updated
    return tuple(map(tuple, current.tolist()))


def precompute(source_normals, geometry_normals, adjacency, *, depth, curvature, guide_weights):
    from .nose_toon_normal_baker_anatomy import StructuralPathCostCache
    count = len(source_normals)
    if not (len(geometry_normals) == len(adjacency) == len(depth)
            == len(curvature) == len(guide_weights) == count):
        raise ValueError('structural path inputs must have matching lengths')
    source = _normalize(source_normals); geometry = _normalize(geometry_normals)
    depths = np.asarray(depth, dtype=np.float64)
    curve = np.fmax(0., np.asarray(curvature, dtype=np.float64))
    finite = depths[np.isfinite(depths)]
    depth_scale = max(1.e-12, (float(np.max(finite)) - float(np.min(finite))) * .08 if len(finite) else 1.)
    curve_scale = max(1.e-12, float(np.max(curve)) if len(curve) else 0.)
    blocked, _, scales = _guide(guide_weights)
    rows, cols, degree = _edges(adjacency, count)
    normal_edge = np.fmax(0., 1. - np.sum(source[rows] * source[cols], axis=1))
    geometry_edge = np.fmax(0., 1. - np.sum(geometry[rows] * geometry[cols], axis=1))
    depth_edge = np.abs(depths[rows] - depths[cols])
    denominator = np.maximum(degree, 1.)
    normal_change = np.bincount(rows, weights=normal_edge, minlength=count) / denominator
    geometry_change = np.bincount(rows, weights=geometry_edge, minlength=count) / denominator
    depth_change = np.bincount(rows, weights=depth_edge, minlength=count) / (denominator * depth_scale)
    base = (1. + normal_change * 2. + geometry_change + np.fmin(4., depth_change) * 1.25 + curve / curve_scale * .75)
    base = np.fmax(.05, base * scales); base[blocked] = np.inf
    return StructuralPathCostCache(tuple(map(tuple, source.tolist())), tuple(base.tolist()), tuple(scales.tolist()))


def install(host):
    host._anatomy.screened_laplacian_smooth_normals = smooth
    host._anatomy.precompute_structural_path_costs = precompute
