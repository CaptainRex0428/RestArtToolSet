"""Bulk closest-triangle shortlist with the original UV selection arithmetic.

No geometry is retained between calls: sculpting, UV edits and topology changes
are visible immediately, and callers continue to pass their original mesh.
"""
import math
import numpy as np
from . import nose_toon_normal_baker_native_queries as queries

REFERENCES = {}


def _geometry(mesh):
    mesh.calc_loop_triangles()
    positions=np.empty((len(mesh.vertices),3),dtype=np.float32)
    indices=np.empty((len(mesh.loop_triangles),3),dtype=np.int32)
    mesh.vertices.foreach_get('co',positions.reshape(-1))
    mesh.loop_triangles.foreach_get('vertices',indices.reshape(-1))
    return positions,positions[indices].astype(np.float64)


def closest_distances(corners, point):
    """Vectorized Ericson triangle projection; conservative shortlist only."""
    a, b, c = corners[:, 0], corners[:, 1], corners[:, 2]
    ab, ac = b-a, c-a
    ap, bp, cp = point-a, point-b, point-c
    dot = lambda x, y: np.einsum('ij,ij->i', x, y)
    d1, d2 = dot(ab, ap), dot(ac, ap)
    d3, d4 = dot(ab, bp), dot(ac, bp)
    d5, d6 = dot(ab, cp), dot(ac, cp)
    va, vb, vc = d3*d6-d5*d4, d5*d2-d1*d6, d1*d4-d3*d2
    closest = np.empty_like(a)
    pending = np.ones(len(a), dtype=bool)
    def take(mask, values):
        active = pending & mask
        closest[active] = values[active]
        pending[active] = False
    def divide(numerator, denominator):
        return numerator / np.where(denominator != 0., denominator, 1.)
    take((d1 <= 0.) & (d2 <= 0.), a)
    take((d3 >= 0.) & (d4 <= d3), b)
    take((vc <= 0.) & (d1 >= 0.) & (d3 <= 0.), a+ab*divide(d1,d1-d3)[:,None])
    take((d6 >= 0.) & (d5 <= d6), c)
    take((vb <= 0.) & (d2 >= 0.) & (d6 <= 0.), a+ac*divide(d2,d2-d6)[:,None])
    take((va <= 0.) & (d4-d3 >= 0.) & (d5-d6 >= 0.), b+(c-b)*divide(d4-d3,(d4-d3)+(d5-d6))[:,None])
    denominator = va+vb+vc
    take(pending, a+ab*divide(vb,denominator)[:,None]+ac*divide(vc,denominator)[:,None])
    offset = closest-point
    return dot(offset, offset), denominator


def install(host):
    original = host.mesh_uv_at_local_point
    REFERENCES['mesh_uv_at_local_point'] = original
    def project(mesh, local_point, preferred_uv=None):
        layer = mesh.uv_layers.active
        if layer is None:
            return original(mesh, local_point, preferred_uv=preferred_uv)
        positions,corners=queries.mesh_read('projection_geometry',mesh,lambda:_geometry(mesh))
        count = len(corners)
        if count == 0:
            return original(mesh, local_point, preferred_uv=preferred_uv)
        point = np.asarray(tuple(local_point), dtype=np.float64)
        if not np.isfinite(corners).all() or not np.isfinite(point).all():
            return original(mesh, local_point, preferred_uv=preferred_uv)
        extent = positions.max(0).astype(np.float64)-positions.min(0).astype(np.float64)
        diagonal = math.sqrt(float(extent @ extent))
        tolerance = max(1.e-10, (diagonal*.005)**2)
        distances, determinant = closest_distances(corners, point)
        minimum = float(distances.min())
        # Broad-phase only: legacy float32 vectors round intermediates whereas
        # the bulk projection uses doubles. Include a conservative error band,
        # and every ill-conditioned triangle, then rerun the exact old math.
        scale = max(float(np.max(abs(corners))), float(np.max(abs(point))), diagonal, 1.e-15)
        position_error = scale*1.e-4
        band = position_error*(2.*math.sqrt(max(0.,minimum+(tolerance if preferred_uv is not None else 0.)))+position_error)
        limit = minimum + (tolerance if preferred_uv is not None else 0.) + band
        ab,ac = corners[:,1]-corners[:,0], corners[:,2]-corners[:,0]
        edge_product = np.einsum('ij,ij->i',ab,ab)*np.einsum('ij,ij->i',ac,ac)
        shortlist = np.flatnonzero((distances <= limit) | (abs(determinant) <= edge_product*1.e-12))
        candidates = []
        for index in shortlist:
            tri = mesh.loop_triangles[int(index)]
            a,b,c = (mesh.vertices[i].co.copy() for i in tri.vertices)
            uv_a,uv_b,uv_c = (layer.data[i].uv.copy() for i in tri.loops)
            closest = host.closest_point_on_triangle(local_point,a,b,c)
            distance = (closest-local_point).length_squared
            wa,wb,wc = host.triangle_barycentric(closest,a,b,c)
            u = uv_a.x*wa+uv_b.x*wb+uv_c.x*wc
            v = uv_a.y*wa+uv_b.y*wb+uv_c.y*wc
            candidates.append((float(distance),(float(u),float(v))))
        return host._core.choose_stable_uv_candidate(candidates, preferred_uv=preferred_uv, local_tolerance=tolerance)
    host.mesh_uv_at_local_point = project
