"""Equivalent bulk surface rasterization with content-verified bounded reuse.

Keep triangle order, UV coverage epsilon and mathutils frame construction from
mesh.py. Only independent texel arithmetic and matrix assignment use NumPy.
"""
import math
import hashlib
import functools
import numpy as np
from mathutils import Vector
from . import nose_toon_normal_baker_mesh as mesh_math


_SURFACE_CACHE = {}
_SURFACE_CACHE_LIMIT = 2
_POSITION_CACHE = {}
_MASK_CACHE = {}

def _surface_cache_key(obj, mesh, width, height):
    """Hash evaluated geometry in bulk, including topology and split normals.

    An RNA pointer/count key misses same-count edits, animation and modifier
    parameter changes. Reading the compact evaluated mesh is cheap compared
    with rasterizing millions of texels and is safe across session reentry.
    """
    digest = hashlib.blake2b(digest_size=20)
    fields = ((mesh.vertices, "co", 3, np.float32),
              (mesh.loops, "normal", 3, np.float32),
              (mesh.loop_triangles, "vertices", 3, np.int32),
              (mesh.loop_triangles, "loops", 3, np.int32),
              (mesh.uv_layers.active.data, "uv", 2, np.float32))
    for collection, field, stride, dtype in fields:
        data = np.empty(len(collection) * stride, dtype=dtype)
        collection.foreach_get(field, data)
        digest.update(data.tobytes())
    digest.update(np.asarray(obj.matrix_world, dtype=np.float64).tobytes())
    return (int(obj.as_pointer()), int(width), int(height), digest.digest())

def clear_surface_cache():
    """Drop startup raster caches after mesh edits or target changes."""
    _SURFACE_CACHE.clear()
    _POSITION_CACHE.clear()
    _MASK_CACHE.clear()


class SurfaceData(tuple):
    """Public legacy tuple plus per-call triangle ownership for bulk consumers."""
    def __new__(cls, values, owners, frames, jacobians):
        result = super().__new__(cls, values)
        result.owners = owners.reshape(-1)
        result.triangle_frames = frames
        result.triangle_jacobians = jacobians
        return result


def bake_mesh_surface_data(context, obj, width, height, *, _gradient_only=False):
    depsgraph = context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    try:
        uv_layer = mesh.uv_layers.active
        if uv_layer is None:
            raise ValueError('Active mesh has no UV map.')
        mesh.calc_loop_triangles()
        key = _surface_cache_key(obj, mesh, width, height) + (bool(_gradient_only),)
        cached = _SURFACE_CACHE.get(key)
        if cached is not None:
            return cached
        base = None if _gradient_only else np.zeros((height, width, 3), dtype=np.float64)
        if base is not None:
            base[:, :, 2] = 1.0
        owners = np.full((height, width), -1, dtype=np.int32)
        triangle_frames = []
        triangle_jacobians = []
        for tri in mesh.loop_triangles:
            loops = list(tri.loops)
            positions = [mesh.vertices[i].co.copy() for i in tri.vertices]
            uvs = [(float(uv_layer.data[i].uv.x), float(uv_layer.data[i].uv.y)) for i in loops]
            tangent, bitangent, geom_normal = mesh_math._triangle_tangent_frame(positions, uvs)
            jacobian = mesh_math._triangle_uv_jacobian(positions, uvs)
            frame_set = (mesh_math._to_object_frame(tangent, bitangent, geom_normal),
                         mesh_math._to_world_frame(obj, tangent, bitangent, geom_normal))
            normals = None if _gradient_only else np.asarray([
                mesh_math._to_tangent_space(mesh.loops[i].normal.copy(), tangent, bitangent, geom_normal)
                for i in loops], dtype=np.float64)
            owner = len(triangle_frames)
            triangle_frames.append(frame_set)
            triangle_jacobians.append(jacobian)
            min_x = max(0, int(math.floor(max(0.0, min(uv[0] for uv in uvs)) * width)))
            max_x = min(width - 1, int(math.ceil(min(1.0, max(uv[0] for uv in uvs)) * width)))
            min_y = max(0, int(math.floor(max(0.0, min(uv[1] for uv in uvs)) * height)))
            max_y = min(height - 1, int(math.ceil(min(1.0, max(uv[1] for uv in uvs)) * height)))
            if min_x > max_x or min_y > max_y:
                continue
            (ax, ay), (bx, by), (cx, cy) = uvs
            denominator = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(denominator) <= 1e-12:
                continue
            # Bound temporary arrays for large islands while preserving exact
            # ascending triangle overwrite order and pixel-center arithmetic.
            xs = (np.arange(min_x, max_x + 1, dtype=np.float64) + 0.5) / width
            for y0 in range(min_y, max_y + 1, 128):
                y1 = min(y0 + 128, max_y + 1)
                ys = (np.arange(y0, y1, dtype=np.float64) + 0.5) / height
                w0 = ((by - cy) * (xs[None, :] - cx) + (cx - bx) * (ys[:, None] - cy)) / denominator
                w1 = ((cy - ay) * (xs[None, :] - cx) + (ax - cx) * (ys[:, None] - cy)) / denominator
                w2 = 1.0 - w0 - w1
                inside = (w0 >= -1e-5) & (w1 >= -1e-5) & (w2 >= -1e-5)
                if base is not None:
                    values = (normals[0] * w0[..., None] + normals[1] * w1[..., None]
                              + normals[2] * w2[..., None])
                    base[y0:y1, min_x:max_x + 1][inside] = values[inside]
                owners[y0:y1, min_x:max_x + 1][inside] = owner
        # Match the historical public return types. Frame/Jacobian tuples are
        # shared per triangle, as in the scalar implementation.
        indices = owners.reshape(-1).tolist()
        frames = [triangle_frames[i] if i >= 0 else None for i in indices]
        jacobians = [triangle_jacobians[i] if i >= 0 else None for i in indices]
        normals = []
        if base is not None:
            flat = base.reshape(-1, 3)
            for first in range(0, len(flat), 65536):
                normals.extend(map(tuple, flat[first:first + 65536].tolist()))
        result = SurfaceData((normals, frames, jacobians, int(np.count_nonzero(owners >= 0))),
                             owners, triangle_frames, triangle_jacobians)
        # A full 4K public raster contains millions of Python triples. Never
        # retain it just for startup reuse. Compact 2K conversion is bounded.
        limit = 2048 * 2048 if _gradient_only else 512 * 512
        if width * height <= limit:
            _SURFACE_CACHE[key] = result
            while len(_SURFACE_CACHE) > _SURFACE_CACHE_LIMIT:
                _SURFACE_CACHE.pop(next(iter(_SURFACE_CACHE)))
        return result
    finally:
        evaluated.to_mesh_clear()


def gradient_transform(surface_data, width, height, *, object_matrix=None):
    count = int(width) * int(height)
    frames, jacobians = surface_data[1:3]
    if len(frames) != count or len(jacobians) != count:
        raise ValueError('Surface data dimensions do not match the direct normal image.')
    if isinstance(surface_data, SurfaceData) and len(surface_data.owners) == count:
        # Compute one matrix per triangle; scatter via the owner atlas. The
        # first identity row handles uncovered pixels without Python scanning.
        unique_frames = [None] + surface_data.triangle_frames
        unique_jacobians = [None] + surface_data.triangle_jacobians
        unique = ([], unique_frames, unique_jacobians, 0)
        table, _ = gradient_transform(unique, len(unique_frames), 1, object_matrix=object_matrix)
        owners = surface_data.owners
        return (table.reshape(-1, 4)[owners + 1].reshape(-1),
                (owners >= 0).astype(np.float32))
    covered = np.fromiter((f is not None for f in frames), dtype=np.float32, count=count)
    world_basis = object_matrix.to_3x3() if object_matrix is not None else None
    # Frame sets and Jacobians are immutable per triangle. Identity avoids
    # hashing their full tuple tree millions of times; no key outlives this call.
    keys = {}
    table = [(1.0, 0.0, 0.0, 1.0)]
    ids = np.zeros(count, dtype=np.int32)
    for index, (frame_set, jacobian) in enumerate(zip(frames, jacobians)):
        if frame_set is None or jacobian is None:
            continue
        frame = frame_set[1] if world_basis is not None else frame_set[0]
        if frame is None:
            continue
        key = (id(jacobian), id(frame))
        entry = keys.get(key)
        if entry is None:
            dp_du, dp_dv = jacobian
            tangent, bitangent, _normal = frame
            if world_basis is not None:
                dp_du = tuple(world_basis @ Vector(dp_du))
                dp_dv = tuple(world_basis @ Vector(dp_dv))
            def dot(left, right):
                return sum(float(left[a]) * float(right[a]) for a in range(3))
            g00, g01, g11 = dot(dp_du, dp_du), dot(dp_du, dp_dv), dot(dp_dv, dp_dv)
            determinant = g00 * g11 - g01 * g01
            if abs(determinant) <= 1e-12:
                matrix = (1.0, 0.0, 0.0, 1.0)
            else:
                du_tangent, dv_tangent = dot(dp_du, tangent), dot(dp_dv, tangent)
                du_bitangent, dv_bitangent = dot(dp_du, bitangent), dot(dp_dv, bitangent)
                matrix = ((g11 * du_tangent - g01 * dv_tangent) / determinant,
                          (-g01 * du_tangent + g00 * dv_tangent) / determinant,
                          (g11 * du_bitangent - g01 * dv_bitangent) / determinant,
                          (-g01 * du_bitangent + g00 * dv_bitangent) / determinant)
            entry = len(table)
            table.append(matrix)
            keys[key] = entry
        ids[index] = entry
    return np.asarray(table, dtype=np.float32)[ids].reshape(-1), covered


_GRAY_RGBA = tuple((value, value, value, 255) for value in range(256))


def encode_height_preview(values):
    if values is None:
        return None
    values = np.asarray(values, dtype=np.float64)
    # Python min(1.0, NaN) returns 1.0; preserve that historical edge case too.
    clipped = np.clip(np.nan_to_num(values, nan=1.0, posinf=1.0, neginf=0.0), 0.0, 1.0)
    encoded = np.rint(clipped * 255.0).astype(np.uint8).reshape(-1)
    return [_GRAY_RGBA[index] for index in encoded.tolist()]


def _install_atlas_reuse(host):
    """Reuse identical setup atlases without retaining editable RNA objects."""
    positions = host._normal_detail_surface_position_layers
    masks = host._normal_detail_rasterize_uv_mask
    def position_layers(face_triangles, width, height):
        if int(width) * int(height) > 2048 * 2048:
            return positions(face_triangles, width, height)
        # Preserve dict/triangle order: overlap ownership depends on it.
        coordinates, uvs = [], []
        for triangles in face_triangles.values():
            for xyz, uv in triangles:
                coordinates.extend(tuple(v) for v in xyz)
                uvs.extend(uv)
        digest = hashlib.blake2b(digest_size=20)
        digest.update(np.asarray(coordinates, dtype=np.float64).tobytes())
        digest.update(np.asarray(uvs, dtype=np.float64).tobytes())
        key = (int(width), int(height), digest.digest())
        if key not in _POSITION_CACHE:
            result = positions(face_triangles, width, height)
            _POSITION_CACHE.clear()
            _POSITION_CACHE[key] = result
        return _POSITION_CACHE[key]
    def raster_mask(polygons, width, height):
        polygons = tuple(tuple((float(u), float(v)) for u, v in p) for p in polygons)
        key = (int(width), int(height), polygons)
        if key not in _MASK_CACHE:
            result = masks(polygons, width, height)
            _MASK_CACHE.clear()
            _MASK_CACHE[key] = result.copy()
        # Callers may combine masks in-place; protect the cached coverage.
        return _MASK_CACHE[key].copy()
    host._normal_detail_surface_position_layers = position_layers
    host._normal_detail_rasterize_uv_mask = raster_mask


def install(host):
    clear_surface_cache()
    from . import nose_toon_normal_baker_startup_anatomy
    nose_toon_normal_baker_startup_anatomy.install(host)
    old_shutdown = host._shutdown_all_normal_detail_paint_sessions
    old_load = host.nose_normal_detail_load_post_handler
    @functools.wraps(old_shutdown)
    def shutdown(*args, **kwargs):
        try:
            return old_shutdown(*args, **kwargs)
        finally:
            clear_surface_cache()
    @functools.wraps(old_load)
    def load_post(*args, **kwargs):
        clear_surface_cache()
        return old_load(*args, **kwargs)
    # wraps preserves persistent marker and handler stable identity.
    host._shutdown_all_normal_detail_paint_sessions = shutdown
    host.nose_normal_detail_load_post_handler = load_post
    previous_pixel_buffer = host.pixels_to_float_buffer
    def pixel_buffer(pixels):
        if isinstance(pixels, (list, tuple, np.ndarray)):
            # Blender foreach_set accepts a contiguous float32 buffer. Keep
            # the same double-precision /255 operation before the RNA cast.
            values = np.asarray(pixels, dtype=np.float64).reshape(-1) / 255.
            return values.astype(np.float32)
        return previous_pixel_buffer(pixels)
    host.pixels_to_float_buffer = pixel_buffer
    host.bake_mesh_surface_data = bake_mesh_surface_data
    host._startup_surface_cache_clear = clear_surface_cache
    _install_atlas_reuse(host)
    previous_gradient_data = host._normal_detail_surface_gradient_data
    def gradient_data(settings, width, height, *, context=None, surface_data=None, allow_identity=True):
        obj = getattr(settings, "target_mesh", None)
        if surface_data is None and obj is not None and getattr(obj, "type", None) == "MESH":
            try:
                surface_data = bake_mesh_surface_data(context or host.bpy.context, obj,
                    int(width), int(height), _gradient_only=True)
            except (AttributeError, RuntimeError, ValueError):
                # Keep the legacy fallback/error handling contract.
                return previous_gradient_data(settings, width, height, context=context,
                    surface_data=None, allow_identity=allow_identity)
        return previous_gradient_data(settings, width, height, context=context,
            surface_data=surface_data, allow_identity=allow_identity)
    host._normal_detail_surface_gradient_data = gradient_data
    host._mesh_bake.bake_mesh_surface_data = bake_mesh_surface_data
    host._normal_detail_gradient_transform_from_surface_data = gradient_transform

    def height_preview(settings, width, height):
        return encode_height_preview(host._normal_detail_compatibility_height_values(width, height))
    host._normal_detail_height_preview_pixels = height_preview
