"""Vectorized equivalents of legacy detail math; no shadow model changes.

The original callables stay in REFERENCES for numerical regression checks.
"""
import numpy as np

REFERENCES = {}
_FRAME_CACHE = {}


def _normalize64(values, epsilon=1.e-12):
    values = np.asarray(values, dtype=np.float64).copy()
    lengths = np.sqrt(np.sum(values * values, axis=1))
    valid = lengths > epsilon
    values[valid] /= lengths[valid, None]
    values[~valid] = (0., 0., 1.)
    return values


def compose(base_tangent, detail_tangent, covered):
    count = min(len(base_tangent), len(detail_tangent))
    if not count:
        return []
    original = np.asarray(base_tangent[:count], dtype=np.float64)
    base = _normalize64(original)
    detail = _normalize64(detail_tangent[:count])
    tangent = base.copy()
    tangent[:, 2] += 1.
    detail[:, :2] *= -1.
    scale = np.sum(tangent * detail, axis=1) / np.maximum(tangent[:, 2], 1.e-12)
    result = _normalize64(tangent * scale[:, None] - detail)
    active = np.asarray(covered[:count], dtype=bool)
    result[~active] = original[~active]
    return result.tolist()


def tangent_to_object(vectors, frames):
    if len(vectors) != len(frames):
        raise ValueError('vectors and frames must have the same length.')
    if not len(vectors):
        return []
    # Host surface frames are immutable until the surface cache is replaced.
    # Retaining the list prevents Python id reuse; keep a bounded cache.
    key = id(frames)
    cached = _FRAME_CACHE.get(key)
    if cached is None or cached[0] is not frames or len(cached[1]) != len(frames):
        axes = np.asarray([f[0] if f is not None else ((0.,0.,0.),)*3 for f in frames], dtype=np.float32)
        covered = np.asarray([f is not None for f in frames], dtype=bool)
        if len(_FRAME_CACHE) >= 4:
            _FRAME_CACHE.pop(next(iter(_FRAME_CACHE)))
        cached = (frames, axes, covered)
        _FRAME_CACHE[key] = cached
    _, axes, covered = cached
    values = np.asarray(vectors, dtype=np.float32)
    # mathutils Vector stores floats and rounds each vector multiply/add.
    result = (axes[:, 0] * values[:, 0, None] + axes[:, 1] * values[:, 1, None]) + axes[:, 2] * values[:, 2, None]
    length_squared = (result[:, 0] * result[:, 0] + result[:, 1] * result[:, 1]) + result[:, 2] * result[:, 2]
    lengths = np.sqrt(length_squared)
    valid = covered & (np.sqrt(length_squared.astype(np.float64)) > 1.e-8)
    result[valid] *= (np.float32(1.) / lengths[valid])[:, None]
    result[~valid] = (0.,0.,1.)
    return result.tolist()


def _sample_axes(source_size, target_size, start, length):
    coordinate = np.clip((np.arange(start, start + length, dtype=np.float64) + .5) * source_size / target_size - .5, 0., source_size - 1.)
    low = np.floor(coordinate).astype(np.intp)
    return low, np.minimum(low + 1, source_size - 1), coordinate - low


def resample_target_roi(entry, target_width, target_height, target_x, target_y, width, height):
    source_width, source_height = entry['size']
    source = np.asarray(entry['rgba'], dtype=np.float32).reshape(source_height, source_width, 4)
    x0,x1,tx = _sample_axes(source_width,target_width,target_x,width)
    y0,y1,ty = _sample_axes(source_height,target_height,target_y,height)
    # Decode only texels that contribute to output, not the entire bounding box.
    pixels = np.stack((source[y0[:,None],x0],source[y0[:,None],x1],source[y1[:,None],x0],source[y1[:,None],x1]),axis=2)
    normals = pixels[..., :3] * np.float32(2.) - np.float32(1.)
    lengths = np.linalg.norm(normals, axis=-1)
    valid = lengths > 1.e-12
    normals[valid] /= lengths[valid,None]
    normals[~valid] = (0.,0.,1.)
    weights = np.stack(((1.-tx[None,:])*(1.-ty[:,None]),tx[None,:]*(1.-ty[:,None]),(1.-tx[None,:])*ty[:,None],tx[None,:]*ty[:,None]),axis=2)
    weighted = normals.astype(np.float64) * weights[...,None]
    # Match Python sum's left-to-right arithmetic before renormalization.
    mixed = ((weighted[:,:,0] + weighted[:,:,1]) + weighted[:,:,2]) + weighted[:,:,3]
    mixed = _normalize64(mixed.reshape(-1,3))
    alpha_terms = pixels[...,3].astype(np.float64) * weights
    alpha = (((alpha_terms[:,:,0] + alpha_terms[:,:,1]) + alpha_terms[:,:,2]) + alpha_terms[:,:,3]).reshape(-1)
    rgba = np.empty((width*height,4),dtype=np.float64)
    rgba[:,:3] = mixed*.5+.5
    rgba[:,3] = alpha
    return rgba.ravel().tolist(), mixed.tolist(), alpha.tolist()


def install(host):
    for name,replacement in (('_compose_normal_detail',compose),('tangent_vectors_to_object',tangent_to_object),('_normal_detail_resample_cached_target_roi',resample_target_roi)):
        original = getattr(host,name)
        if original is replacement:
            continue
        REFERENCES[name] = original
        setattr(host,name,replacement)

