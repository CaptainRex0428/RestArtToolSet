"""Continuous completion of unobserved lower lateral source-chart bays.

Complete only an extrapolated lower lateral concave bay in the last illuminated
source key. Known observations, other keys, central nose and detached authored
islands are protected. Coordinates and arrays use the continuous chart's
normalized eye-unit XY and TOP_LEFT image convention.
"""
import numpy as np


def _convex_hull_xy(points):
    points = sorted(set(map(tuple, points)))
    if len(points) < 3:
        return np.empty((0, 2), np.float64)

    def cross(o, a, b):
        return ((a[0] - o[0]) * (b[1] - o[1])
                - (a[1] - o[1]) * (b[0] - o[0]))

    lower = []
    for point in points:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], point) <= 0:
            lower.pop()
        lower.append(point)
    upper = []
    for point in reversed(points):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], point) <= 0:
            upper.pop()
        upper.append(point)
    return np.asarray(lower[:-1] + upper[:-1], np.float64)


def complete_unknown_late_lateral_bay(
        images, known, domain, bounds_xy, mouth_xy, angles_deg, components,
        *, upper_seed=.25, upper_write=.20, lower_margin=.60,
        lateral_min=.20, lateral_max=1.0, pure_epsilon=1.e-6):
    """Return a copied source stack and auditable completion metrics.

    ``components(mask)`` is the existing chart run-component routine returning
    lists of (row, start, stop) tuples. The selected key must precede a fully
    dark terminal key. The previous key must already be pure white at every
    newly illuminated pixel, preserving nested late-angle support.
    """
    source = np.asarray(images, np.float32)
    known = np.asarray(known, bool)
    domain = np.asarray(domain, bool)
    angles = np.asarray(angles_deg, np.float64)
    metrics = {
        'policy': 'UNKNOWN_PREVIOUS_WHITE_LATERAL_CONCAVE_BAY_ENVELOPE',
        'enabled': False, 'changed_pixels': 0,
        'upper_seed_mouth_margin': float(upper_seed),
        'upper_write_mouth_margin': float(upper_write),
        'lower_mouth_margin': float(lower_margin),
        'lateral_range': [float(lateral_min), float(lateral_max)],
        'envelope_margin_eye_units': 0.0,
    }
    result = source.copy()
    if (source.ndim != 3 or source.shape[1:] != domain.shape
            or known.shape != domain.shape or len(angles) != len(source)
            or len(source) < 3 or not domain.any()):
        metrics['reason'] = 'UNSUPPORTED_SOURCE_LAYOUT'
        return result, metrics
    if (angles[-1] < 179.999
            or np.any(source[-1][domain] >= .5)):
        metrics['reason'] = 'NO_FULLY_DARK_TERMINAL_KEY'
        return result, metrics
    candidates = [k for k in range(1, len(source) - 1)
                  if angles[k] >= 90. and np.any(source[k][domain] >= .5)]
    if not candidates:
        metrics['reason'] = 'NO_ILLUMINATED_LATE_KEY'
        return result, metrics
    key = candidates[-1]
    groups = sorted(components(domain & (source[key] >= .5)),
                    key=lambda group: sum(b-a for _, a, b in group),
                    reverse=True)
    if not groups:
        metrics['reason'] = 'NO_MAIN_LIGHT_COMPONENT'
        return result, metrics
    main = np.zeros_like(domain)
    protected = np.zeros_like(domain)
    for row, a, b in groups[0]:
        main[row, a:b] = True
    for group in groups[1:]:
        for row, a, b in group:
            protected[row, a:b] = True
    for _ in range(2):
        expanded = protected.copy()
        expanded[1:] |= protected[:-1]
        expanded[:-1] |= protected[1:]
        expanded[:, 1:] |= protected[:, :-1]
        expanded[:, :-1] |= protected[:, 1:]
        protected = expanded
    lo, hi = np.asarray(bounds_xy, np.float64)
    mouth = np.asarray(mouth_xy, np.float64)
    height, width = domain.shape
    x = np.linspace(lo[0], hi[0], width)
    y = np.linspace(hi[1], lo[1], height)
    xx, yy = x[None, :], y[:, None]
    changed = np.zeros_like(domain)
    polygons = []
    for side in (-1, 1):
        lateral = (xx-mouth[0])*side
        seed = (main & (yy < mouth[1]+upper_seed)
                & (yy > mouth[1]-lower_margin)
                & (lateral > lateral_min) & (lateral < lateral_max))
        if np.count_nonzero(seed) < 128:
            continue
        # Row extrema have exactly the same hull as every seed pixel, with
        # only O(image height) points instead of millions of pixel points.
        points = []
        for row in np.flatnonzero(seed.any(axis=1)):
            cols = np.flatnonzero(seed[row])
            points.extend(((float(x[cols[0]]), float(y[row])),
                           (float(x[cols[-1]]), float(y[row]))))
        polygon = _convex_hull_xy(points)
        if len(polygon) < 3:
            continue
        inside = np.ones_like(domain)
        for a, b in zip(polygon, np.roll(polygon, -1, axis=0)):
            edge = b-a
            inside &= (edge[0]*(yy-a[1])-edge[1]*(xx-a[0])) >= -1.e-12
        region = ((yy < mouth[1]+upper_write)
                  & (yy > mouth[1]-lower_margin)
                  & (lateral > lateral_min) & (lateral < lateral_max))
        write = (domain & ~known & ~protected & region & inside
                 & (source[key-1] >= 1.-pure_epsilon)
                 & (source[key] < 1.))
        changed |= write
        polygons.append({'side': int(side),
                         'source_xy_polygon': polygon.tolist(),
                         'seed_pixels': int(seed.sum()),
                         'write_pixels': int(write.sum())})
    result[key][changed] = 1.
    metrics.update({
        'enabled': True, 'key_index': int(key),
        'key_angle_deg': float(angles[key]),
        'previous_key_index': int(key-1),
        'changed_pixels': int(changed.sum()),
        'known_changes': int(np.count_nonzero(changed & known)),
        'previous_support_violations': int(np.count_nonzero(
            changed & (source[key-1] < 1.-pure_epsilon))),
        'central_nose_strip_changes': int(np.count_nonzero(
            changed & (np.abs(xx-mouth[0]) <= lateral_min))),
        'detached_islands_and_2px_apron_changes': int(np.count_nonzero(
            changed & protected)),
        'other_raw_keys_changed': 0,
        'polygons': polygons,
    })
    return result, metrics
