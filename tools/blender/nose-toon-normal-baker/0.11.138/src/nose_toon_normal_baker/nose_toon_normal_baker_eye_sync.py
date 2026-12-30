from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence

try:
    import numpy as _np
except ImportError:
    _np = None


_EPSILON = 1.0e-8


def nearest_point_indices_2d(points, targets):
    if not points:
        raise ValueError("Nearest-point source cannot be empty")
    if not targets:
        return ()
    if _np is None:
        return tuple(
            min(
                range(len(points)),
                key=lambda index: (
                    (float(points[index][0]) - float(target[0])) ** 2
                    + (float(points[index][1]) - float(target[1])) ** 2
                ),
            )
            for target in targets
        )

    point_array = _np.asarray(points, dtype=_np.float32)
    target_array = _np.asarray(targets, dtype=_np.float32)
    if point_array.ndim != 2 or point_array.shape[1] != 2:
        raise ValueError("Nearest-point sources must be two-dimensional")
    if target_array.ndim != 2 or target_array.shape[1] != 2:
        raise ValueError("Nearest-point targets must be two-dimensional")

    output = []
    for start in range(0, len(target_array), 8):
        chunk = target_array[start:start + 8]
        delta = point_array[None, :, :] - chunk[:, None, :]
        squared = _np.einsum("tpi,tpi->tp", delta, delta, optimize=True)
        output.extend(int(value) for value in _np.argmin(squared, axis=1))
    return tuple(output)


def resample_scalar_field_bilinear(values, source_width, source_height, target_width, target_height):
    source_width = int(source_width)
    source_height = int(source_height)
    target_width = int(target_width)
    target_height = int(target_height)
    if min(source_width, source_height, target_width, target_height) <= 0:
        raise ValueError("Scalar field dimensions must be positive")
    if len(values) != source_width * source_height:
        raise ValueError("Scalar field size does not match its dimensions")
    if source_width == target_width and source_height == target_height:
        return tuple(float(value) for value in values)

    if _np is not None:
        source = _np.asarray(values, dtype=_np.float32).reshape(source_height, source_width)
        x = _np.clip(
            (_np.arange(target_width, dtype=_np.float32) + 0.5) * source_width / target_width - 0.5,
            0.0,
            source_width - 1.0,
        )
        y = _np.clip(
            (_np.arange(target_height, dtype=_np.float32) + 0.5) * source_height / target_height - 0.5,
            0.0,
            source_height - 1.0,
        )
        x0 = _np.floor(x).astype(_np.intp)
        y0 = _np.floor(y).astype(_np.intp)
        x1 = _np.minimum(x0 + 1, source_width - 1)
        y1 = _np.minimum(y0 + 1, source_height - 1)
        wx = x - x0
        wy = y - y0
        top = source[y0[:, None], x0[None, :]] * (1.0 - wx[None, :])
        top += source[y0[:, None], x1[None, :]] * wx[None, :]
        bottom = source[y1[:, None], x0[None, :]] * (1.0 - wx[None, :])
        bottom += source[y1[:, None], x1[None, :]] * wx[None, :]
        output = top * (1.0 - wy[:, None]) + bottom * wy[:, None]
        return tuple(float(value) for value in output.reshape(-1))

    output = []
    for target_y in range(target_height):
        source_y = min(
            max((target_y + 0.5) * source_height / target_height - 0.5, 0.0),
            source_height - 1.0,
        )
        y0 = int(math.floor(source_y))
        y1 = min(y0 + 1, source_height - 1)
        wy = source_y - y0
        for target_x in range(target_width):
            source_x = min(
                max((target_x + 0.5) * source_width / target_width - 0.5, 0.0),
                source_width - 1.0,
            )
            x0 = int(math.floor(source_x))
            x1 = min(x0 + 1, source_width - 1)
            wx = source_x - x0
            top = float(values[y0 * source_width + x0]) * (1.0 - wx)
            top += float(values[y0 * source_width + x1]) * wx
            bottom = float(values[y1 * source_width + x0]) * (1.0 - wx)
            bottom += float(values[y1 * source_width + x1]) * wx
            output.append(top * (1.0 - wy) + bottom * wy)
    return tuple(output)


@dataclass(frozen=True)
class EyeComponentTransfer:
    vertices: tuple[int, ...]
    socket_head_indices: tuple[int, ...]
    harmonic_weights: tuple[tuple[float, ...], ...]
    projected_center: tuple[float, float]
    projected_radius: tuple[float, float]


@dataclass(frozen=True)
class EyeSyncCache:
    vertex_count: int
    components: tuple[EyeComponentTransfer, ...]
    vertex_uvs: tuple[tuple[float, float], ...]
    uv_bounds: tuple[tuple[float, float, float, float], ...]
    uv_layer_name: str
    weight_build_count: int = 1


def _component_bounds(
    values: Sequence[Sequence[float]],
    indices: Sequence[int],
) -> tuple[float, float, float, float]:
    if not indices:
        raise ValueError("Eye component cannot be empty")
    xs = [float(values[index][0]) for index in indices]
    ys = [float(values[index][1]) for index in indices]
    return min(xs), min(ys), max(xs), max(ys)


def _bounds_overlap(left, right, epsilon=_EPSILON):
    overlap_x = min(left[2], right[2]) - max(left[0], right[0])
    overlap_y = min(left[3], right[3]) - max(left[1], right[1])
    return overlap_x > epsilon and overlap_y > epsilon


def validate_eye_uv_components(
    vertex_uvs: Sequence[Sequence[float]],
    component_vertices: Sequence[Sequence[int]],
    uv_layer_name: str,
) -> tuple[tuple[float, float, float, float], ...]:
    if str(uv_layer_name) != "UV_Extended":
        raise ValueError("Eye sync requires the non-overlapping UV_Extended layer")
    vertex_count = len(vertex_uvs)
    components = tuple(tuple(int(index) for index in values) for values in component_vertices)
    if len(components) != 2:
        raise ValueError("Eye sync requires exactly two eye components")
    for component in components:
        if not component:
            raise ValueError("Eye component cannot be empty")
        if any(index < 0 or index >= vertex_count for index in component):
            raise ValueError("Eye component vertex is outside the UV array")
    bounds = tuple(_component_bounds(vertex_uvs, component) for component in components)
    if _bounds_overlap(bounds[0], bounds[1]):
        raise ValueError("Eye UV components overlap in UV_Extended")
    return bounds


def _normalize_component_positions(projected_positions, vertices):
    xs = [float(projected_positions[index][0]) for index in vertices]
    ys = [float(projected_positions[index][1]) for index in vertices]
    center_x = 0.5 * (min(xs) + max(xs))
    center_y = 0.5 * (min(ys) + max(ys))
    radius_x = max(_EPSILON, 0.5 * (max(xs) - min(xs)))
    radius_y = max(_EPSILON, 0.5 * (max(ys) - min(ys)))
    normalized = tuple(
        (
            (float(projected_positions[index][0]) - center_x) / radius_x,
            (float(projected_positions[index][1]) - center_y) / radius_y,
        )
        for index in vertices
    )
    return (center_x, center_y), (radius_x, radius_y), normalized


def _poisson_weights(x, y, sample_count):
    sample_count = int(sample_count)
    if sample_count <= 0:
        raise ValueError("Eye sync requires at least one socket sample")
    radius = min(0.999, math.sqrt(float(x) * float(x) + float(y) * float(y)))
    if radius <= _EPSILON:
        return tuple(1.0 / sample_count for _ in range(sample_count))
    angle = math.atan2(float(y), float(x))
    weights = []
    numerator = max(_EPSILON, 1.0 - radius * radius)
    for sample_index in range(sample_count):
        sample_angle = 2.0 * math.pi * sample_index / sample_count
        denominator = max(
            _EPSILON,
            1.0 - 2.0 * radius * math.cos(angle - sample_angle) + radius * radius,
        )
        weights.append(numerator / denominator)
    total = sum(weights)
    if total <= _EPSILON:
        return tuple(1.0 / sample_count for _ in range(sample_count))
    return tuple(value / total for value in weights)


def build_eye_sync_cache(
    *,
    projected_positions: Sequence[Sequence[float]],
    component_vertices: Sequence[Sequence[int]],
    vertex_uvs: Sequence[Sequence[float]],
    socket_head_indices: Sequence[Sequence[int]],
    uv_layer_name: str = "UV_Extended",
) -> EyeSyncCache:
    vertex_count = len(projected_positions)
    if len(vertex_uvs) != vertex_count:
        raise ValueError("Eye projected position and UV counts must match")
    components = tuple(tuple(int(index) for index in values) for values in component_vertices)
    socket_indices = tuple(tuple(int(index) for index in values) for values in socket_head_indices)
    if len(components) != len(socket_indices):
        raise ValueError("Each eye component needs a socket sample set")
    bounds = validate_eye_uv_components(vertex_uvs, components, uv_layer_name)
    transfers = []
    for vertices, head_indices in zip(components, socket_indices):
        if not head_indices:
            raise ValueError("Eye component has no Head socket samples")
        center, radius, normalized = _normalize_component_positions(
            projected_positions, vertices
        )
        transfers.append(
            EyeComponentTransfer(
                vertices=vertices,
                socket_head_indices=head_indices,
                harmonic_weights=tuple(
                    _poisson_weights(x, y, len(head_indices))
                    for x, y in normalized
                ),
                projected_center=center,
                projected_radius=radius,
            )
        )
    return EyeSyncCache(
        vertex_count=vertex_count,
        components=tuple(transfers),
        vertex_uvs=tuple(
            (float(value[0]), float(value[1]))
            for value in vertex_uvs
        ),
        uv_bounds=bounds,
        uv_layer_name=str(uv_layer_name),
    )


def propagate_head_sdf_to_eyes(
    cache: EyeSyncCache,
    head_sdf_field: Sequence[float],
) -> tuple[float, ...]:
    values = [1.0] * int(cache.vertex_count)
    head_count = len(head_sdf_field)
    for transfer in cache.components:
        if any(index < 0 or index >= head_count for index in transfer.socket_head_indices):
            raise ValueError("Eye socket sample is outside the Head SDF field")
        boundary_values = tuple(
            float(head_sdf_field[index])
            for index in transfer.socket_head_indices
        )
        for vertex, weights in zip(
            transfer.vertices,
            transfer.harmonic_weights,
        ):
            values[vertex] = sum(
                weight * boundary_value
                for weight, boundary_value in zip(weights, boundary_values)
            )
    return tuple(values)

@dataclass(frozen=True)
class EyeUVRasterMap:
    width: int
    height: int
    vertex_count: int
    samples: tuple[tuple[int, int, int, int, float, float, float], ...]


def _barycentric(point, a, b, c):
    denominator = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
    if abs(denominator) <= _EPSILON:
        return None
    first = ((b[1] - c[1]) * (point[0] - c[0]) + (c[0] - b[0]) * (point[1] - c[1])) / denominator
    second = ((c[1] - a[1]) * (point[0] - c[0]) + (a[0] - c[0]) * (point[1] - c[1])) / denominator
    third = 1.0 - first - second
    if min(first, second, third) < -1.0e-6:
        return None
    return first, second, third


def build_eye_uv_raster_map(*, cache, triangles, width, height, triangle_uvs=None):
    width = int(width)
    height = int(height)
    if width <= 0 or height <= 0:
        raise ValueError("Eye raster dimensions must be positive")
    samples = {}
    triangles = tuple(triangles)
    if triangle_uvs is not None:
        triangle_uvs = tuple(triangle_uvs)
        if len(triangle_uvs) != len(triangles):
            raise ValueError("Eye corner UV data must match the triangle count")
    for triangle_index, triangle in enumerate(triangles):
        if len(triangle) != 3:
            raise ValueError("Eye raster triangles must contain three vertices")
        vertices = tuple(int(index) for index in triangle)
        if any(index < 0 or index >= cache.vertex_count for index in vertices):
            raise ValueError("Eye raster triangle references an invalid vertex")
        uv = (
            tuple((float(value[0]), float(value[1])) for value in triangle_uvs[triangle_index])
            if triangle_uvs is not None
            else tuple(cache.vertex_uvs[index] for index in vertices)
        )
        if len(uv) != 3:
            raise ValueError("Eye raster corner UV data must contain three coordinates")
        min_x = max(0, int(math.floor(min(value[0] for value in uv) * width - 0.5)))
        max_x = min(width - 1, int(math.ceil(max(value[0] for value in uv) * width - 0.5)))
        min_y = max(0, int(math.floor(min(value[1] for value in uv) * height - 0.5)))
        max_y = min(height - 1, int(math.ceil(max(value[1] for value in uv) * height - 0.5)))
        for y in range(min_y, max_y + 1):
            for x in range(min_x, max_x + 1):
                point = ((x + 0.5) / width, (y + 0.5) / height)
                weights = _barycentric(point, uv[0], uv[1], uv[2])
                if weights is None:
                    continue
                pixel = y * width + x
                samples[pixel] = (
                    pixel,
                    vertices[0],
                    vertices[1],
                    vertices[2],
                    float(weights[0]),
                    float(weights[1]),
                    float(weights[2]),
                )
    return EyeUVRasterMap(
        width=width,
        height=height,
        vertex_count=int(cache.vertex_count),
        samples=tuple(samples[index] for index in sorted(samples)),
    )


def rasterize_eye_vertex_field(raster, vertex_values, outside_value=1.0):
    if len(vertex_values) != int(raster.vertex_count):
        raise ValueError("Eye vertex field does not match the raster map")
    output = [float(outside_value)] * (int(raster.width) * int(raster.height))
    for pixel, v0, v1, v2, w0, w1, w2 in raster.samples:
        output[pixel] = (
            w0 * float(vertex_values[v0])
            + w1 * float(vertex_values[v1])
            + w2 * float(vertex_values[v2])
        )
    return tuple(output)


def _load_sdf_module():
    try:
        from . import nose_toon_normal_baker_sdf as sdf_module
    except ImportError:
        import nose_toon_normal_baker_sdf as sdf_module
    return sdf_module


def write_eye_sdf_atlas(*, path, fields, tile_width, tile_height, grid_size=9, distance_range=8.0):
    sdf_module = _load_sdf_module()
    expected = int(grid_size) * int(grid_size)
    if len(fields) != expected:
        raise ValueError(f"Eye SDF atlas requires {expected} fields")
    encoded = [
        sdf_module.encode_sdf_field(field, float(distance_range))
        for field in fields
    ]
    atlas, width, height = sdf_module.pack_sdf_atlas(
        encoded,
        int(tile_width),
        int(tile_height),
        int(grid_size),
    )
    sdf_module.write_png16_grayscale(path, width, height, atlas)
    return width, height