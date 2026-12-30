"""Content-verified reuse of CPU eye transfer maps across GPU sessions."""
import hashlib
from functools import wraps
import numpy as np


def _mesh_content(digest, obj, depsgraph):
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    try:
        mesh.calc_loop_triangles()
        digest.update(np.asarray(obj.matrix_world, dtype=np.float64).tobytes())
        digest.update(np.asarray(evaluated.matrix_world, dtype=np.float64).tobytes())
        for collection, field, stride, dtype in (
                (mesh.vertices, 'co', 3, np.float32),
                (mesh.edges, 'vertices', 2, np.int32),
                (mesh.loops, 'vertex_index', 1, np.int32),
                (mesh.loops, 'normal', 3, np.float32),
                (mesh.loop_triangles, 'vertices', 3, np.int32),
                (mesh.loop_triangles, 'loops', 3, np.int32)):
            values = np.empty(len(collection) * stride, dtype=dtype)
            collection.foreach_get(field, values)
            digest.update(np.asarray((len(collection), stride), dtype=np.int64).tobytes())
            digest.update(values.tobytes())
        digest.update(str(mesh.uv_layers.active_index).encode('ascii'))
        for layer in mesh.uv_layers:
            digest.update(layer.name.encode('utf8') + b'\0')
            values = np.empty(len(layer.data) * 2, dtype=np.float32)
            layer.data.foreach_get('uv', values)
            digest.update(values.tobytes())
    finally:
        evaluated.to_mesh_clear()


def content_key(host, context, settings, head, eye, cache):
    """Hash real inputs, including evaluated edits with unchanged element counts.

    Run only when CPU maps are requested at setup/rebuild, never per brush sample.
    Hash the actual Head surface too: the transfer consumes raster positions and
    coverage, which can change while the evaluated mesh itself remains identical.
    Light, softness and grooming are intentionally absent; they change the field
    sent through the fixed transfer map, not the transfer weights or UV raster.
    """
    digest = hashlib.blake2b(digest_size=24)
    depsgraph = context.evaluated_depsgraph_get()
    for obj in (head, eye):
        digest.update(np.asarray((obj.as_pointer(), obj.data.as_pointer()), dtype=np.uint64).tobytes())
        digest.update(obj.name.encode('utf8') + b'\0')
        _mesh_content(digest, obj, depsgraph)
    surface = cache['anatomy_cache']['surface']
    digest.update(np.asarray(surface['positions'], dtype=np.float64).tobytes())
    digest.update(np.asarray(surface['covered'], dtype=np.bool_).tobytes())
    digest.update(np.asarray((int(cache['width']), int(cache['height']),
                             int(host.EYE_SYNC_PREVIEW_RASTER_MAX)), dtype=np.int64).tobytes())
    digest.update(b'UV_Extended\0socket_samples=32\0eye_transfer_v1')
    return digest.digest()


def install(host):
    previous = host.ensure_eye_sync_cache
    @wraps(previous)
    def ensure(context, settings, head, cache):
        eye = host.eye_sync_object(settings, context.scene)
        if eye is None:
            return previous(context, settings, head, cache)
        key = content_key(host, context, settings, head, eye, cache)
        current = cache.get('eye_sync_cache')
        if current is not None and current.get('content_key_v40') == key:
            return current
        # The legacy signature checks only names/counts/resolution. It must not
        # return a stale transfer after same-count geometry, UV or transform edits.
        cache.pop('eye_sync_cache', None)
        result = previous(context, settings, head, cache)
        if result is not None:
            result['content_key_v40'] = key
        return result
    host.ensure_eye_sync_cache = ensure
    host._eye_content_cache_reuse = True
