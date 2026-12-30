"""Geometry-side evidence for bilateral faces, independent of UV packing."""
import numpy as np


def coordinates(obj, surface_positions):
    """Return eye-distance-normalized horizontal positions, or None for legacy.

    Positions and the stored frame must both be in target-object local space.
    Only an explicit bilateral FACE payload enables this path; native GFN and
    OTHER targets retain their existing behavior.
    """
    if obj is None or obj.get('nose_normal_target_kind', 'FACE') == 'OTHER':
        return None
    from . import nose_toon_normal_baker_face_bilateral as bilateral
    data = bilateral.payload(obj)
    if not data:
        return None
    frame = data['frame']
    positions = np.asarray(surface_positions, dtype=np.float64)
    origin = np.asarray(frame['origin'], dtype=np.float64)
    right = np.asarray(frame['right'], dtype=np.float64)
    scale = float(frame['eye_distance'])
    if positions.ndim != 2 or positions.shape[1] != 3 or not np.isfinite(scale) or scale <= 1.e-12:
        raise ValueError('Invalid bilateral face-side geometry')
    return ((positions-origin) @ right / scale).astype(np.float32)


def masks(values, covered, primary):
    """Return geometry left/right evidence masks and primary region side."""
    values = np.asarray(values, dtype=np.float64)
    covered = np.asarray(covered, dtype=bool)
    primary = np.asarray(primary, dtype=bool)
    if values.shape != covered.shape or primary.shape != covered.shape:
        raise ValueError('Face-side field must match the shadow texture')
    valid = covered & np.isfinite(values)
    left, right = valid & (values < -.05), valid & (values > .05)
    selected = primary & valid
    mean = float(values[selected].mean()) if np.any(selected) else 0.
    side = float(np.sign(mean)) if abs(mean) > 1.e-6 else 0.
    return left, right, side
