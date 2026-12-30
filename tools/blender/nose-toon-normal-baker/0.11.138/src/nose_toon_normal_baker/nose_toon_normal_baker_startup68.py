"""Equivalent bulk packing for full-resolution startup normal fields."""
import numpy as np

REFERENCES = {}
_FRAME_CACHE = {}
_FRAME_CACHE_LIMIT = 256 * 1024 * 1024


def frame_table(frames):
    """Compact, bounded mapping shared by CPU normals and GPU frame upload."""
    key = id(frames)
    cached = _FRAME_CACHE.get(key)
    if cached is None or cached[0] is not frames or len(cached[1]) != len(frames):
        # Surface texels share their triangle's immutable frame. Pack each
        # frame once rather than converting millions of repeated 3x3 tuples.
        unique = [((0., 0., 0.),) * 3]
        lookup = {}
        ids = np.zeros(len(frames), dtype=np.int32)
        for index, frame_set in enumerate(frames):
            if frame_set is None:
                continue
            frame = frame_set[0]
            token = id(frame)
            entry = lookup.get(token)
            if entry is None:
                entry = len(unique)
                lookup[token] = entry
                unique.append(frame)
            ids[index] = entry
        table = np.asarray(unique, dtype=np.float32)
        cached = (frames, ids, table)
        retained_bytes = ids.nbytes + table.nbytes + len(frames) * 8
        while _FRAME_CACHE and (len(_FRAME_CACHE) >= 4 or
                sum(v[1].nbytes + v[2].nbytes + len(v[0]) * 8
                    for v in _FRAME_CACHE.values()) + retained_bytes > _FRAME_CACHE_LIMIT):
            _FRAME_CACHE.pop(next(iter(_FRAME_CACHE)))
        if retained_bytes <= _FRAME_CACHE_LIMIT:
            _FRAME_CACHE[key] = cached
    _, ids, table = cached
    return ids, table


def frame_rgba(frames):
    ids, table = frame_table(frames)
    result = np.zeros((len(frames), 3, 4), dtype=np.float32)
    for first in range(0, len(frames), 262144):
        last = min(first + 262144, len(frames))
        part = ids[first:last]
        result[first:last, :, :3] = table[part]
        result[first:last, :, 3] = (part != 0)[:, None]
    return result


def tangent_to_object_array(vectors, frames):
    if len(vectors) != len(frames):
        raise ValueError('vectors and frames must have the same length.')
    if not len(vectors):
        return np.empty((0, 3), dtype=np.float32)
    ids, table = frame_table(frames)
    values = np.asarray(vectors, dtype=np.float32)
    # Match the established float32 multiply/add/normalization order exactly.
    result = np.empty_like(values)
    for first in range(0, len(values), 262144):
        last = min(first + 262144, len(values))
        axes = table[ids[first:last]]
        v = values[first:last]
        chunk = (axes[:, 0] * v[:, 0, None] + axes[:, 1] * v[:, 1, None]) + axes[:, 2] * v[:, 2, None]
        squared = (chunk[:, 0] * chunk[:, 0] + chunk[:, 1] * chunk[:, 1]) + chunk[:, 2] * chunk[:, 2]
        lengths = np.sqrt(squared)
        valid = (ids[first:last] != 0) & (np.sqrt(squared.astype(np.float64)) > 1.e-8)
        chunk[valid] *= (np.float32(1.) / lengths[valid])[:, None]
        chunk[~valid] = (0., 0., 1.)
        result[first:last] = chunk
    return result


def tangent_to_object(vectors, frames):
    return tangent_to_object_array(vectors, frames).tolist()


def install(host):
    if getattr(host, '_startup68_installed', False):
        return
    REFERENCES['tangent_to_object'] = host.tangent_vectors_to_object
    # Universal CPU preview can be exercised as a standalone module in the
    # validation harness, so expose the ndarray path through the host rather
    # than relying on a package-relative import.
    host._tangent_vectors_to_object_array = tangent_to_object_array
    REFERENCES['tangent_field'] = host._normal_detail_tangent_field
    host.tangent_vectors_to_object = tangent_to_object
    previous_field = host._normal_detail_tangent_field

    def tangent_field(settings, obj, surface_data, width, height):
        image = host.bpy.data.images.get(host.NORMAL_DETAIL_NORMAL_IMAGE_NAME)
        if image is None:
            return previous_field(settings, obj, surface_data, width, height)
        decoded, alpha = host._normal_detail_sampled_normal_values(image, int(width), int(height))
        scaled = host._normal_detail_scale_normals(decoded, host._normal_detail_depth_factor(settings, image))
        # ndarray.tolist performs the same scalar conversion in C, avoiding
        # 12 million Python generator iterations on a 2048-square canvas.
        normals = list(map(tuple, np.asarray(scaled).tolist()))
        dimension = max((float(value) for value in obj.dimensions), default=1.)
        amplitude = host._detail.detail_height_amplitude(dimension, settings.normal_detail_depth)
        heights = ((np.asarray(alpha, dtype=np.float64) - .5) * 2. * amplitude).tolist()
        owners = getattr(surface_data, 'owners', None)
        covered = ((owners >= 0).tolist() if owners is not None
                   else [frame is not None for frame in surface_data[1]])
        if str(image.get(host.NORMAL_DETAIL_SURFACE_TRANSFORM_KEY, '')) == 'GFN_SOURCE_TANGENT':
            base = host._legacy_source_tangent.get((obj.as_pointer(), width, height))
            if base is not None:
                # Preserve the legacy inverse RNM for absolute GFN canvases.
                b = np.asarray(base, dtype=np.float64)
                b /= np.maximum(np.linalg.norm(b, axis=1, keepdims=True), 1.e-8)
                n = np.asarray(normals, dtype=np.float64)
                t = b.copy()
                t[:, 2] += 1.
                u = t * np.sum(t * n, axis=1, keepdims=True) / np.maximum(t[:, 2:3], 1.e-8) - n
                d = u * np.asarray((-1., -1., 1.))
                d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1.e-8)
                normals = list(map(tuple, d.tolist()))
        return normals, heights, covered

    host._normal_detail_tangent_field = tangent_field
    host._startup68_installed = True
