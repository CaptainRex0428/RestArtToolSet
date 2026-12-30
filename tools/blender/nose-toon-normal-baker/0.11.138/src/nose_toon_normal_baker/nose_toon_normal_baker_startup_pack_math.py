"""Bulk startup frame conversion and graph edge packing.

Float32 intermediates mirror mathutils vectors. Public containers and graph
cache ownership remain the same as the scalar implementations.
"""
import numpy as np

REFERENCES = {}


def _normalize32(values, fallback):
    squared = ((values[:, 0] * values[:, 0] + values[:, 1] * values[:, 1])
               + values[:, 2] * values[:, 2])
    length = np.sqrt(squared)
    good = np.sqrt(squared.astype(np.float64)) > 1.e-8
    result = values * (1. / np.where(good, length, 1.))[:, None]
    result[~good] = np.asarray(fallback, dtype=np.float32)[~good] if np.ndim(fallback) == 2 else fallback
    return result


def object_vectors_to_tangent(vectors, frames):
    if len(vectors) != len(frames):
        raise ValueError('vectors and frames must have the same length.')
    if not len(vectors):
        return []
    # Frame tuples are shared by every covered texel in each UV triangle.
    # Pack each unique object frame once instead of allocating repeated 3x3s.
    lookup = {}
    unique = [((1.,0.,0.),(0.,1.,0.),(0.,0.,1.))]
    ids = np.zeros(len(frames), dtype=np.int32)
    for i, frame_set in enumerate(frames):
        if frame_set is None:
            continue
        key = id(frame_set[0])
        entry = lookup.get(key)
        if entry is None:
            entry = len(unique)
            lookup[key] = entry
            unique.append(frame_set[0])
        ids[i] = entry
    basis = np.asarray(unique, dtype=np.float32)[ids]
    values = np.asarray(vectors, dtype=np.float32).reshape(-1,3)
    if not np.isfinite(values).all() or not np.isfinite(basis).all() or np.max(np.abs(values)) > 1.e15 or np.max(np.abs(basis)) > 1.e15:
        return REFERENCES['object_vectors_to_tangent'](vectors, frames)
    source = _normalize32(values, basis[:,2])
    products = basis * source[:, None, :]
    tangent = (products[:,:,0] + products[:,:,1]) + products[:,:,2]
    result = _normalize32(tangent, (0.,0.,1.))
    result[ids == 0] = (0.,0.,1.)
    return list(map(tuple, result.tolist()))


def install(host):
    REFERENCES['object_vectors_to_tangent'] = host.object_vectors_to_tangent
    host.object_vectors_to_tangent = object_vectors_to_tangent
    host._mesh_bake.object_vectors_to_tangent = object_vectors_to_tangent
    sdf = host._sdf
    REFERENCES['graph_edge_lengths'] = sdf._graph_edge_lengths
    def graph_edge_lengths(graph):
        key = id(graph)
        cached = sdf._GRAPH_EDGE_LENGTH_CACHE.get(key)
        if cached is not None and cached[0] is graph:
            return cached[1]
        counts = np.fromiter((len(n) for n in graph.adjacency), dtype=np.int64, count=len(graph.adjacency))
        rows = np.repeat(np.arange(len(counts), dtype=np.int64), counts)
        cols = np.fromiter((int(right) for neighbors in graph.adjacency for right in neighbors), dtype=np.int64, count=len(rows))
        positions = np.asarray(graph.positions, dtype=np.float64).reshape(-1,3)
        delta = positions[rows] - positions[cols]
        squared = delta * delta
        distances = np.sqrt((squared[:,0] + squared[:,1]) + squared[:,2])
        flat = distances.tolist()
        lengths = []
        first = 0
        for count in counts:
            end = first + int(count)
            lengths.append(tuple(flat[first:end]))
            first = end
        lengths = tuple(lengths)
        edges = tuple((int(left), int(right), distance) for left,right,distance in zip(rows,cols,flat) if right > left)
        sdf._GRAPH_EDGE_LENGTH_CACHE[key] = (graph, lengths, edges)
        while len(sdf._GRAPH_EDGE_LENGTH_CACHE) > sdf._GRAPH_EDGE_LENGTH_CACHE_LIMIT:
            sdf._GRAPH_EDGE_LENGTH_CACHE.pop(next(iter(sdf._GRAPH_EDGE_LENGTH_CACHE)))
        return lengths
    sdf._graph_edge_lengths = graph_edge_lengths


