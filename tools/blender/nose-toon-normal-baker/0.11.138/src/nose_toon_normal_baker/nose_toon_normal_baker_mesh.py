from __future__ import annotations

import math

from mathutils import Vector


Normal = tuple[float, float, float]
Frame = tuple[Normal, Normal, Normal]
FrameSet = tuple[Frame, Frame]
Jacobian = tuple[Normal, Normal]


def _normalize(vector: Vector, fallback: tuple[float, float, float]) -> Vector:
    if vector.length <= 1e-8:
        return Vector(fallback)
    return vector.normalized()


def _as_tuple(vector: Vector) -> Normal:
    return (float(vector.x), float(vector.y), float(vector.z))


def _barycentric(
    point: tuple[float, float],
    a: tuple[float, float],
    b: tuple[float, float],
    c: tuple[float, float],
) -> tuple[float, float, float] | None:
    px, py = point
    ax, ay = a
    bx, by = b
    cx, cy = c
    denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    if abs(denom) <= 1e-12:
        return None
    w0 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / denom
    w1 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / denom
    w2 = 1.0 - w0 - w1
    return (w0, w1, w2)


def _triangle_tangent_frame(
    positions: list[Vector],
    uvs: list[tuple[float, float]],
) -> tuple[Vector, Vector, Vector]:
    edge1 = positions[1] - positions[0]
    edge2 = positions[2] - positions[0]
    normal = _normalize(edge1.cross(edge2), (0.0, 0.0, 1.0))

    duv1 = (uvs[1][0] - uvs[0][0], uvs[1][1] - uvs[0][1])
    duv2 = (uvs[2][0] - uvs[0][0], uvs[2][1] - uvs[0][1])
    denom = duv1[0] * duv2[1] - duv1[1] * duv2[0]
    if abs(denom) > 1e-12:
        inv = 1.0 / denom
        tangent = (edge1 * duv2[1] - edge2 * duv1[1]) * inv
        bitangent = (edge2 * duv1[0] - edge1 * duv2[0]) * inv
    else:
        tangent = edge1.copy()
        bitangent = normal.cross(tangent)

    tangent = _normalize(tangent - normal * tangent.dot(normal), (1.0, 0.0, 0.0))
    bitangent = bitangent - normal * bitangent.dot(normal) - tangent * bitangent.dot(tangent)
    bitangent = _normalize(bitangent, tuple(normal.cross(tangent)))
    return tangent, bitangent, normal


def _triangle_uv_jacobian(
    positions: list[Vector],
    uvs: list[tuple[float, float]],
) -> Jacobian:
    edge1 = positions[1] - positions[0]
    edge2 = positions[2] - positions[0]
    du1 = uvs[1][0] - uvs[0][0]
    dv1 = uvs[1][1] - uvs[0][1]
    du2 = uvs[2][0] - uvs[0][0]
    dv2 = uvs[2][1] - uvs[0][1]
    determinant = du1 * dv2 - dv1 * du2
    if abs(determinant) <= 1e-12:
        tangent, bitangent, _normal = _triangle_tangent_frame(positions, uvs)
        return _as_tuple(tangent), _as_tuple(bitangent)
    inverse = 1.0 / determinant
    dp_du = (edge1 * dv2 - edge2 * dv1) * inverse
    dp_dv = (edge2 * du1 - edge1 * du2) * inverse
    return _as_tuple(dp_du), _as_tuple(dp_dv)


def _to_tangent_space(normal: Vector, tangent: Vector, bitangent: Vector, geom_normal: Vector) -> Normal:
    normal = _normalize(normal, tuple(geom_normal))
    return (
        normal.dot(tangent),
        normal.dot(bitangent),
        normal.dot(geom_normal),
    )


def _to_object_frame(tangent: Vector, bitangent: Vector, geom_normal: Vector) -> Frame:
    return (_as_tuple(tangent), _as_tuple(bitangent), _as_tuple(geom_normal))


def _to_world_frame(obj, tangent: Vector, bitangent: Vector, geom_normal: Vector) -> Frame:
    matrix = obj.matrix_world.to_3x3()
    normal_matrix = matrix.inverted().transposed()
    tangent_w = _normalize(matrix @ tangent, (1.0, 0.0, 0.0))
    bitangent_w = _normalize(matrix @ bitangent, (0.0, 1.0, 0.0))
    normal_w = _normalize(normal_matrix @ geom_normal, (0.0, 0.0, 1.0))
    return (_as_tuple(tangent_w), _as_tuple(bitangent_w), _as_tuple(normal_w))


def _interpolate_normal(values: list[Normal], weights: tuple[float, float, float]) -> Normal:
    return (
        values[0][0] * weights[0] + values[1][0] * weights[1] + values[2][0] * weights[2],
        values[0][1] * weights[0] + values[1][1] * weights[1] + values[2][1] * weights[2],
        values[0][2] * weights[0] + values[1][2] * weights[1] + values[2][2] * weights[2],
    )


def bake_mesh_surface_data(context, obj, width: int, height: int) -> tuple[list[Normal], list[FrameSet | None], list[Jacobian | None], int]:
    depsgraph = context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    try:
        uv_layer = mesh.uv_layers.active
        if uv_layer is None:
            raise ValueError("Active mesh has no UV map.")

        mesh.calc_loop_triangles()
        base: list[Normal] = [(0.0, 0.0, 1.0)] * (width * height)
        frames: list[FrameSet | None] = [None] * (width * height)
        uv_jacobians: list[Jacobian | None] = [None] * (width * height)
        covered = [False] * (width * height)

        for tri in mesh.loop_triangles:
            loop_indices = list(tri.loops)
            vert_indices = list(tri.vertices)
            positions = [mesh.vertices[index].co.copy() for index in vert_indices]
            uvs = [
                (float(uv_layer.data[loop_index].uv.x), float(uv_layer.data[loop_index].uv.y))
                for loop_index in loop_indices
            ]
            tangent, bitangent, geom_normal = _triangle_tangent_frame(positions, uvs)
            uv_jacobian = _triangle_uv_jacobian(positions, uvs)
            frame_set = (
                _to_object_frame(tangent, bitangent, geom_normal),
                _to_world_frame(obj, tangent, bitangent, geom_normal),
            )
            loop_normals = [
                _to_tangent_space(mesh.loops[loop_index].normal.copy(), tangent, bitangent, geom_normal)
                for loop_index in loop_indices
            ]

            min_u = max(0.0, min(uv[0] for uv in uvs))
            max_u = min(1.0, max(uv[0] for uv in uvs))
            min_v = max(0.0, min(uv[1] for uv in uvs))
            max_v = min(1.0, max(uv[1] for uv in uvs))
            min_x = max(0, int(math.floor(min_u * width)))
            max_x = min(width - 1, int(math.ceil(max_u * width)))
            min_y = max(0, int(math.floor(min_v * height)))
            max_y = min(height - 1, int(math.ceil(max_v * height)))

            for y in range(min_y, max_y + 1):
                v = (y + 0.5) / height
                for x in range(min_x, max_x + 1):
                    u = (x + 0.5) / width
                    weights = _barycentric((u, v), uvs[0], uvs[1], uvs[2])
                    if weights is None or min(weights) < -1e-5:
                        continue
                    index = y * width + x
                    base[index] = _interpolate_normal(loop_normals, weights)
                    frames[index] = frame_set
                    uv_jacobians[index] = uv_jacobian
                    covered[index] = True

        return base, frames, uv_jacobians, sum(1 for value in covered if value)
    finally:
        evaluated.to_mesh_clear()


def bake_mesh_normal_data(context, obj, width: int, height: int) -> tuple[list[Normal], list[FrameSet | None], int]:
    base, frames, _uv_jacobians, covered_count = bake_mesh_surface_data(context, obj, width, height)
    return base, frames, covered_count


def bake_mesh_base_normal_vectors(context, obj, width: int, height: int) -> tuple[list[Normal], int]:
    base, _frames, covered_count = bake_mesh_normal_data(context, obj, width, height)
    return base, covered_count


def _tangent_vectors_to_frame_space(
    vectors: list[Normal],
    frames: list[FrameSet | None],
    frame_index: int,
) -> list[Normal]:
    if len(vectors) != len(frames):
        raise ValueError("vectors and frames must have the same length.")

    converted: list[Normal] = []
    for vector, frame_set in zip(vectors, frames):
        if frame_set is None:
            converted.append((0.0, 0.0, 1.0))
            continue
        frame = frame_set[frame_index]
        tangent, bitangent, normal = (Vector(frame[0]), Vector(frame[1]), Vector(frame[2]))
        x, y, z = vector
        converted_vector = _normalize(tangent * x + bitangent * y + normal * z, (0.0, 0.0, 1.0))
        converted.append(_as_tuple(converted_vector))
    return converted


def tangent_vectors_to_object(vectors: list[Normal], frames: list[FrameSet | None]) -> list[Normal]:
    return _tangent_vectors_to_frame_space(vectors, frames, 0)


def tangent_vectors_to_world(vectors: list[Normal], frames: list[FrameSet | None]) -> list[Normal]:
    return _tangent_vectors_to_frame_space(vectors, frames, 1)


def object_vectors_to_tangent(vectors: list[Normal], frames: list[FrameSet | None]) -> list[Normal]:
    if len(vectors) != len(frames):
        raise ValueError("vectors and frames must have the same length.")

    converted: list[Normal] = []
    for vector, frame_set in zip(vectors, frames):
        if frame_set is None:
            converted.append((0.0, 0.0, 1.0))
            continue
        tangent, bitangent, normal = (Vector(axis) for axis in frame_set[0])
        source = _normalize(Vector(vector), tuple(normal))
        converted.append(
            _as_tuple(
                _normalize(
                    Vector((source.dot(tangent), source.dot(bitangent), source.dot(normal))),
                    (0.0, 0.0, 1.0),
                )
            )
        )
    return converted


def _mesh_vertex_group_weights(evaluated, mesh, group_name: str) -> list[float]:
    group = evaluated.vertex_groups.get(group_name) if group_name else None
    if group is None:
        return [0.5] * len(mesh.vertices)
    weights = [0.5] * len(mesh.vertices)
    for vertex in mesh.vertices:
        for assignment in vertex.groups:
            if assignment.group == group.index:
                weights[vertex.index] = max(0.0, min(1.0, float(assignment.weight)))
                break
    return weights


def bake_mesh_anatomy_surface_data(
    context,
    obj,
    width: int,
    height: int,
    guide_group_name: str = "NoseToon_AnatomyGuide",
):
    if width <= 0 or height <= 0:
        raise ValueError("width and height must be positive")
    depsgraph = context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    try:
        uv_layer = mesh.uv_layers.active
        if uv_layer is None:
            raise ValueError("Active mesh has no UV map.")
        mesh.calc_loop_triangles()
        triangles = list(mesh.loop_triangles)
        pixel_count = width * height
        positions = [(0.0, 0.0, 0.0)] * pixel_count
        geom_normals = [(0.0, 0.0, 1.0)] * pixel_count
        guide_weights = [0.0] * pixel_count
        curvature = [0.0] * pixel_count
        depth = [0.0] * pixel_count
        covered = [False] * pixel_count
        boundary = [False] * pixel_count
        triangle_ids = [-1] * pixel_count
        vertex_ids = [-1] * pixel_count

        vertex_weights = _mesh_vertex_group_weights(evaluated, mesh, guide_group_name)
        vertex_face_normals = [[] for _vertex in mesh.vertices]
        edge_counts = {}
        triangle_vertices = []
        for triangle in triangles:
            vertices = tuple(int(index) for index in triangle.vertices)
            triangle_vertices.append(vertices)
            face_normal = triangle.normal.copy()
            for vertex_index in vertices:
                vertex_face_normals[vertex_index].append(face_normal)
            for left, right in ((vertices[0], vertices[1]), (vertices[1], vertices[2]), (vertices[2], vertices[0])):
                edge = (left, right) if left < right else (right, left)
                edge_counts[edge] = edge_counts.get(edge, 0) + 1
        boundary_vertices = {
            vertex
            for edge, count in edge_counts.items()
            if count == 1
            for vertex in edge
        }
        vertex_curvature = [0.0] * len(mesh.vertices)
        for vertex in mesh.vertices:
            normal = _normalize(vertex.normal.copy(), (0.0, 0.0, 1.0))
            faces = vertex_face_normals[vertex.index]
            if faces:
                vertex_curvature[vertex.index] = sum(
                    max(0.0, 1.0 - normal.dot(_normalize(face, tuple(normal))))
                    for face in faces
                ) / len(faces)

        for triangle_index, triangle in enumerate(triangles):
            loop_indices = list(triangle.loops)
            vert_indices = list(triangle.vertices)
            triangle_positions = [mesh.vertices[index].co.copy() for index in vert_indices]
            uvs = [
                (float(uv_layer.data[loop_index].uv.x), float(uv_layer.data[loop_index].uv.y))
                for loop_index in loop_indices
            ]
            _tangent, _bitangent, geom_normal = _triangle_tangent_frame(triangle_positions, uvs)
            min_x = max(0, int(math.floor(max(0.0, min(uv[0] for uv in uvs)) * width)))
            max_x = min(width - 1, int(math.ceil(min(1.0, max(uv[0] for uv in uvs)) * width)))
            min_y = max(0, int(math.floor(max(0.0, min(uv[1] for uv in uvs)) * height)))
            max_y = min(height - 1, int(math.ceil(min(1.0, max(uv[1] for uv in uvs)) * height)))
            for y in range(min_y, max_y + 1):
                v = (y + 0.5) / height
                for x in range(min_x, max_x + 1):
                    u = (x + 0.5) / width
                    barycentric = _barycentric((u, v), uvs[0], uvs[1], uvs[2])
                    if barycentric is None or min(barycentric) < -1.0e-5:
                        continue
                    index = y * width + x
                    position = sum(
                        (triangle_positions[axis] * barycentric[axis] for axis in range(3)),
                        Vector((0.0, 0.0, 0.0)),
                    )
                    positions[index] = _as_tuple(position)
                    geom_normals[index] = _as_tuple(geom_normal)
                    guide_weights[index] = sum(
                        vertex_weights[vert_indices[axis]] * barycentric[axis]
                        for axis in range(3)
                    )
                    curvature[index] = sum(
                        vertex_curvature[vert_indices[axis]] * barycentric[axis]
                        for axis in range(3)
                    )
                    depth[index] = float(position.dot(geom_normal))
                    covered[index] = True
                    triangle_ids[index] = triangle_index
                    nearest_axis = max(range(3), key=lambda axis: barycentric[axis])
                    vertex_ids[index] = int(vert_indices[nearest_axis])
                    boundary[index] = any(
                        vert_indices[axis] in boundary_vertices and barycentric[axis] > 0.08
                        for axis in range(3)
                    )

        bounds = [Vector(position) for position, enabled in zip(positions, covered) if enabled]
        if bounds:
            diagonal = max((value - bounds[0]).length for value in bounds)
        else:
            diagonal = 1.0
        neighbor_limit = max(1.0e-6, diagonal * 8.0 / max(1, min(width, height)))
        adjacency = [set() for _index in range(pixel_count)]
        for y in range(height):
            for x in range(width):
                index = y * width + x
                if not covered[index]:
                    continue
                for neighbor in (index + 1 if x + 1 < width else -1, index + width if y + 1 < height else -1):
                    if neighbor < 0 or not covered[neighbor]:
                        continue
                    left_triangle = triangle_ids[index]
                    right_triangle = triangle_ids[neighbor]
                    shares_vertex = bool(
                        set(triangle_vertices[left_triangle]) & set(triangle_vertices[right_triangle])
                    )
                    distance = (Vector(positions[index]) - Vector(positions[neighbor])).length
                    if shares_vertex or distance <= neighbor_limit:
                        adjacency[index].add(neighbor)
                        adjacency[neighbor].add(index)

        seam_buckets = {}
        for index, vertex_index in enumerate(vertex_ids):
            if covered[index] and vertex_index >= 0:
                seam_buckets.setdefault(vertex_index, []).append(index)
        for indices in seam_buckets.values():
            if len(indices) < 2:
                continue
            root = indices[0]
            for index in indices[1:]:
                if (Vector(positions[root]) - Vector(positions[index])).length <= neighbor_limit * 2.0:
                    adjacency[root].add(index)
                    adjacency[index].add(root)

        blocked = tuple(
            index
            for index in range(pixel_count)
            if not covered[index] or guide_weights[index] <= 1.0e-8
        )
        return {
            "positions": tuple(positions),
            "geom_normals": tuple(geom_normals),
            "guide_weights": tuple(float(value) for value in guide_weights),
            "curvature": tuple(float(value) for value in curvature),
            "depth": tuple(float(value) for value in depth),
            "covered": tuple(bool(value) for value in covered),
            "boundary": tuple(bool(value) for value in boundary),
            "triangle_ids": tuple(int(value) for value in triangle_ids),
            "vertex_ids": tuple(int(value) for value in vertex_ids),
            "adjacency": tuple(tuple(sorted(values)) for values in adjacency),
            "blocked_vertices": blocked,
            "topology_signature": (
                len(mesh.vertices),
                len(mesh.edges),
                len(mesh.polygons),
                len(triangles),
                str(uv_layer.name),
            ),
        }
    finally:
        evaluated.to_mesh_clear()
