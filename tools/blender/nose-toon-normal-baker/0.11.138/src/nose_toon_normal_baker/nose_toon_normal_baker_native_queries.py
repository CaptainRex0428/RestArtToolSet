"""Accelerate profile surface queries without changing their interpolation."""
import hashlib
from contextlib import contextmanager
from functools import wraps
import numpy as np
from mathutils import Vector

_CACHE = {}
REFERENCES = {}
_BATCH = None


@contextmanager
def mesh_read_batch():
    """Reuse immutable mesh reads only within one synchronous curve solve."""
    global _BATCH
    owner=_BATCH is None
    if owner:_BATCH={}
    try:yield
    finally:
        if owner:_BATCH=None


def batched_reads(function):
    @wraps(function)
    def wrapped(*args,**kwargs):
        with mesh_read_batch():return function(*args,**kwargs)
    return wrapped


def mesh_read(kind,mesh,reader):
    if _BATCH is None:return reader()
    key=(kind,int(mesh.as_pointer()))
    if key not in _BATCH:_BATCH[key]=reader()
    return _BATCH[key]


def triangle_uvs(mesh):
    return mesh_read('triangle_uvs',mesh,lambda:_triangle_uvs(mesh))


def _triangle_uvs(mesh):
    layer = mesh.uv_layers.active
    if layer is None:
        raise ValueError('Active mesh has no UV map.')
    mesh.calc_loop_triangles()
    loop_ids = np.empty((len(mesh.loop_triangles), 3), dtype=np.int32)
    mesh.loop_triangles.foreach_get('loops', loop_ids.reshape(-1))
    uv = np.empty((len(mesh.loops), 2), dtype=np.float32)
    layer.data.foreach_get('uv', uv.reshape(-1))
    digest = hashlib.blake2b(digest_size=16)
    digest.update(loop_ids.tobytes()); digest.update(uv.tobytes())
    key = (int(mesh.as_pointer()), digest.digest())
    cached = _CACHE.get(key)
    if cached is None:
        corners = uv[loop_ids].astype(np.float64)
        centers = ((corners[:,0].astype(np.float32) + corners[:,1].astype(np.float32)) + corners[:,2].astype(np.float32)) * np.float32(1./3.)
        cached = (corners, corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0], centers)
        _CACHE.clear()
        _CACHE[key] = cached
    return cached


def install(host):
    original = host.mesh_local_surface_at_uv
    REFERENCES['mesh_local_surface_at_uv'] = original
    def surface(mesh, uv_point):
        corners, ab, ac, centers = triangle_uvs(mesh)
        if len(corners) == 0:
            return original(mesh, uv_point)
        # Match the old float32 mathutils target and double scalar dot order.
        target = Vector((float(uv_point[0]), float(uv_point[1])))
        delta = np.asarray(tuple(target), dtype=np.float64) - corners[:, 0]
        dot = lambda a, b: a[:, 0] * b[:, 0] + a[:, 1] * b[:, 1]
        d00, d01, d11 = dot(ab, ab), dot(ab, ac), dot(ac, ac)
        d20, d21 = dot(delta, ab), dot(delta, ac)
        denom = d00 * d11 - d01 * d01
        valid = abs(denom) > 1.e-12
        divisor = np.where(valid, denom, 1.)
        v = (d11*d20 - d01*d21) / divisor
        w = (d00*d21 - d01*d20) / divisor
        u = 1.-v-w
        # Preserve triangle order, the legacy epsilon, and mathutils arithmetic.
        candidates = np.flatnonzero(valid & (u >= -1.e-4) & (v >= -1.e-4) & (w >= -1.e-4))
        layer = mesh.uv_layers.active
        for index in candidates:
            tri = mesh.loop_triangles[int(index)]
            loops = list(tri.loops)
            uvs = [layer.data[i].uv.copy() for i in loops]
            weights = host.point_in_uv_triangle(target, *uvs)
            if weights is None:
                continue
            positions = [mesh.vertices[i].co.copy() for i in tri.vertices]
            point = sum((p*weight for p,weight in zip(positions,weights)), Vector())
            normal = sum((mesh.loops[i].normal.copy()*weight for i,weight in zip(loops,weights)), Vector())
            if normal.length <= 1.e-8:
                normal = tri.normal.copy()
            return point, normal.normalized()
        # Locate the nearest centroid in bulk, then use legacy mathutils on a
        # conservative near-tie set to retain its exact tie-breaking order.
        offset = centers - np.asarray(tuple(target), dtype=np.float32)
        distances = np.sum(offset.astype(np.float64)**2, axis=1)
        minimum = float(np.min(distances))
        candidates = np.flatnonzero(distances <= minimum + max(1.e-12, minimum*1.e-5))
        best = None
        best_distance = None
        for index in candidates:
            tri = mesh.loop_triangles[int(index)]
            uvs = [layer.data[i].uv.copy() for i in tri.loops]
            center = (uvs[0]+uvs[1]+uvs[2])/3.
            distance = (center-target).length_squared
            if best_distance is None or distance < best_distance:
                positions = [mesh.vertices[i].co.copy() for i in tri.vertices]
                best = (sum(positions,Vector())/3.,tri.normal.copy())
                best_distance = distance
        point, normal = best
        return point, normal.normalized() if normal.length > 1.e-8 else Vector((0.,0.,1.))
    host.mesh_local_surface_at_uv = surface
