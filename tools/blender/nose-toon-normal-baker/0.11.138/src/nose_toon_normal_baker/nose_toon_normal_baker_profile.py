import math
from dataclasses import dataclass

try:
    import numpy as _np
except ImportError:
    _np = None


_EPSILON = 1.0e-12


def _normalize(vector):
    length = math.sqrt(sum(component * component for component in vector))
    if length <= _EPSILON:
        return (0.0, 0.0, 1.0)
    return tuple(component / length for component in vector)


def _dot(a, b):
    return sum(left * right for left, right in zip(a, b))


def _boundary_mask(region_mask, width, height):
    boundary = [False] * (width * height)
    for y in range(height):
        for x in range(width):
            index = y * width + x
            if not region_mask[index]:
                continue
            for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if nx < 0 or nx >= width or ny < 0 or ny >= height:
                    boundary[index] = True
                    break
                if not region_mask[ny * width + nx]:
                    boundary[index] = True
                    break
    return boundary


@dataclass(frozen=True)
class CurveRidgeFieldCache:
    width: int
    height: int
    point_count: int
    region_mask: tuple[bool, ...]
    boundary_mask: tuple[bool, ...]
    segment_indices: tuple[int, ...]
    segment_alphas: tuple[float, ...]
    ridge_parameters: tuple[float, ...]
    boundary_distances: tuple[float, ...]
    ridge_distances: tuple[float, ...]
    influence: tuple[float, ...]


def _pixel_space_profile_points(profile_uvs, width, height):
    points = tuple(
        (
            float(u) * width - 0.5,
            float(v) * height - 0.5,
        )
        for u, v in profile_uvs
    )
    if len(points) < 2:
        raise ValueError("Curve ridge field requires at least two profile samples")
    return points


def _curve_ridge_mapping_numpy(region, boundary, points, width, height):
    region_array = _np.asarray(region, dtype=_np.bool_).reshape((height, width))
    boundary_array = _np.asarray(boundary, dtype=_np.bool_).reshape((height, width))
    active_yx = _np.argwhere(region_array)
    boundary_yx = _np.argwhere(boundary_array)
    count = width * height
    segment_indices = _np.full(count, -1, dtype=_np.int32)
    segment_alphas = _np.zeros(count, dtype=_np.float32)
    ridge_parameters = _np.zeros(count, dtype=_np.float32)
    boundary_distances = _np.zeros(count, dtype=_np.float32)
    ridge_distances = _np.zeros(count, dtype=_np.float32)
    influence = _np.zeros(count, dtype=_np.float32)
    if active_yx.size == 0 or boundary_yx.size == 0:
        return (
            segment_indices,
            segment_alphas,
            ridge_parameters,
            boundary_distances,
            ridge_distances,
            influence,
        )

    active_xy = active_yx[:, ::-1].astype(_np.float32)
    boundary_xy = boundary_yx[:, ::-1].astype(_np.float32)
    active_indices = active_yx[:, 0] * width + active_yx[:, 1]
    for start in range(0, len(active_xy), 2048):
        chunk = active_xy[start:start + 2048]
        delta = chunk[:, None, :] - boundary_xy[None, :, :]
        distances = _np.sum(delta * delta, axis=2)
        boundary_distances[active_indices[start:start + len(chunk)]] = _np.sqrt(
            _np.min(distances, axis=1)
        )

    point_array = _np.asarray(points, dtype=_np.float32)
    starts = point_array[:-1]
    vectors = point_array[1:] - starts
    lengths_squared = _np.sum(vectors * vectors, axis=1)
    cumulative = _np.concatenate(
        (_np.zeros(1, dtype=_np.float32), _np.cumsum(_np.sqrt(lengths_squared)))
    )
    total_length = max(float(cumulative[-1]), _EPSILON)
    safe_lengths = _np.where(lengths_squared > _EPSILON, lengths_squared, 1.0)
    for start in range(0, len(active_xy), 1024):
        chunk = active_xy[start:start + 1024]
        relative = chunk[:, None, :] - starts[None, :, :]
        alphas = _np.clip(
            _np.sum(relative * vectors[None, :, :], axis=2) / safe_lengths[None, :],
            0.0,
            1.0,
        )
        closest = starts[None, :, :] + alphas[:, :, None] * vectors[None, :, :]
        delta = chunk[:, None, :] - closest
        distances = _np.sum(delta * delta, axis=2)
        nearest = _np.argmin(distances, axis=1)
        rows = _np.arange(len(chunk))
        chosen_alpha = alphas[rows, nearest]
        target = active_indices[start:start + len(chunk)]
        segment_indices[target] = nearest
        segment_alphas[target] = chosen_alpha
        ridge_distances[target] = _np.sqrt(distances[rows, nearest])
        segment_lengths = _np.sqrt(lengths_squared[nearest])
        ridge_parameters[target] = (
            cumulative[nearest] + chosen_alpha * segment_lengths
        ) / total_length

    denominator = boundary_distances + ridge_distances
    active_flat = _np.asarray(region, dtype=_np.bool_)
    t = _np.zeros(count, dtype=_np.float32)
    valid = active_flat & (denominator > _EPSILON)
    t[valid] = boundary_distances[valid] / denominator[valid]
    ridge_pixels = active_flat & (ridge_distances <= 1.0e-6)
    t[ridge_pixels] = 1.0
    t = _np.clip(t, 0.0, 1.0)
    influence = t * t * (3.0 - 2.0 * t)
    influence[_np.asarray(boundary, dtype=_np.bool_)] = 0.0
    influence[~active_flat] = 0.0
    return (
        segment_indices,
        segment_alphas,
        ridge_parameters,
        boundary_distances,
        ridge_distances,
        influence,
    )


def precompute_curve_ridge_field(region_mask, width, height, profile_uvs):
    width = int(width)
    height = int(height)
    if width <= 0 or height <= 0 or len(region_mask) != width * height:
        raise ValueError("Region mask dimensions do not match the curve ridge field")
    region = tuple(bool(value) for value in region_mask)
    boundary = tuple(_boundary_mask(region, width, height))
    points = _pixel_space_profile_points(profile_uvs, width, height)
    if _np is not None:
        arrays = _curve_ridge_mapping_numpy(region, boundary, points, width, height)
        values = tuple(
            tuple(float(value) if array_index >= 1 else int(value) for value in array)
            for array_index, array in enumerate(arrays)
        )
    else:
        count = width * height
        segment_indices = [-1] * count
        segment_alphas = [0.0] * count
        ridge_parameters = [0.0] * count
        boundary_distances = [0.0] * count
        ridge_distances = [0.0] * count
        influence = [0.0] * count
        boundary_points = [(index % width, index // width) for index, value in enumerate(boundary) if value]
        lengths = [math.dist(points[index], points[index + 1]) for index in range(len(points) - 1)]
        cumulative = [0.0]
        for length in lengths:
            cumulative.append(cumulative[-1] + length)
        total_length = max(cumulative[-1], _EPSILON)
        for index, inside in enumerate(region):
            if not inside:
                continue
            x = index % width
            y = index // width
            boundary_distances[index] = min(math.hypot(x - bx, y - by) for bx, by in boundary_points)
            best = (math.inf, 0, 0.0)
            for segment, (start, end) in enumerate(zip(points, points[1:])):
                dx = end[0] - start[0]
                dy = end[1] - start[1]
                length_squared = dx * dx + dy * dy
                alpha = 0.0 if length_squared <= _EPSILON else max(
                    0.0, min(1.0, ((x - start[0]) * dx + (y - start[1]) * dy) / length_squared)
                )
                distance = math.hypot(x - (start[0] + alpha * dx), y - (start[1] + alpha * dy))
                if distance < best[0]:
                    best = (distance, segment, alpha)
            ridge_distances[index], segment_indices[index], segment_alphas[index] = best
            ridge_parameters[index] = (
                cumulative[best[1]] + best[2] * lengths[best[1]]
            ) / total_length
            denominator = boundary_distances[index] + ridge_distances[index]
            t = boundary_distances[index] / denominator if denominator > _EPSILON else 1.0
            influence[index] = t * t * (3.0 - 2.0 * t)
            if boundary[index]:
                influence[index] = 0.0
        values = tuple(tuple(array) for array in (
            segment_indices,
            segment_alphas,
            ridge_parameters,
            boundary_distances,
            ridge_distances,
            influence,
        ))
    return CurveRidgeFieldCache(
        width=width,
        height=height,
        point_count=len(points),
        region_mask=region,
        boundary_mask=boundary,
        segment_indices=values[0],
        segment_alphas=values[1],
        ridge_parameters=values[2],
        boundary_distances=values[3],
        ridge_distances=values[4],
        influence=values[5],
    )


def evaluate_curve_ridge_height_field(cache, profile_heights):
    heights = tuple(float(value) for value in profile_heights)
    if len(heights) != cache.point_count:
        raise ValueError("Profile height count does not match the curve ridge cache")
    output = [0.0] * (cache.width * cache.height)
    for index, segment in enumerate(cache.segment_indices):
        if segment < 0 or not cache.region_mask[index] or cache.boundary_mask[index]:
            continue
        alpha = cache.segment_alphas[index]
        ridge_height = heights[segment] * (1.0 - alpha) + heights[segment + 1] * alpha
        output[index] = ridge_height * cache.influence[index]
    return tuple(output)


def _rasterized_profile_constraints(profile_samples, width, height):
    if not profile_samples:
        return {}

    pixel_samples = [
        (
            max(0.0, min(width - 1.0, float(u) * (width - 1))),
            max(0.0, min(height - 1.0, float(v) * (height - 1))),
            float(signed_height),
        )
        for u, v, signed_height in profile_samples
    ]
    constraints = {}
    segments = zip(pixel_samples, pixel_samples[1:])
    for start, end in segments:
        dx = end[0] - start[0]
        dy = end[1] - start[1]
        steps = max(1, int(math.ceil(max(abs(dx), abs(dy)) * 4.0)))
        for step in range(steps + 1):
            alpha = step / steps
            x = int(round(start[0] + dx * alpha))
            y = int(round(start[1] + dy * alpha))
            value = start[2] + (end[2] - start[2]) * alpha
            constraints[y * width + x] = value

    for x, y, value in pixel_samples:
        constraints[int(round(y)) * width + int(round(x))] = value
    return constraints


def _build_profile_height_field_numpy(region_mask, width, height, profile_samples, iterations):
    region_full = _np.asarray(region_mask, dtype=_np.bool_).reshape((height, width))
    active = _np.argwhere(region_full)
    if active.size == 0:
        return [0.0] * (width * height)

    min_y, min_x = active.min(axis=0)
    max_y, max_x = active.max(axis=0) + 1
    region = region_full[min_y:max_y, min_x:max_x].copy()
    local_height, local_width = region.shape

    neighbor_count = _np.zeros(region.shape, dtype=_np.float64)
    neighbor_count[:, 1:] += region[:, :-1]
    neighbor_count[:, :-1] += region[:, 1:]
    neighbor_count[1:, :] += region[:-1, :]
    neighbor_count[:-1, :] += region[1:, :]
    boundary = region & (neighbor_count < 4.0)
    fixed_mask = boundary.copy()
    fixed_values = _np.zeros(region.shape, dtype=_np.float64)

    for index, value in _rasterized_profile_constraints(profile_samples, width, height).items():
        y, x = divmod(index, width)
        local_x = x - min_x
        local_y = y - min_y
        if (
            0 <= local_x < local_width
            and 0 <= local_y < local_height
            and region[local_y, local_x]
            and not boundary[local_y, local_x]
        ):
            fixed_mask[local_y, local_x] = True
            fixed_values[local_y, local_x] = float(value)

    field = fixed_values.copy()
    unknown = region & ~fixed_mask
    for _ in range(max(0, int(iterations))):
        total = _np.zeros(region.shape, dtype=_np.float64)
        total[:, 1:] += field[:, :-1] * region[:, :-1]
        total[:, :-1] += field[:, 1:] * region[:, 1:]
        total[1:, :] += field[:-1, :] * region[:-1, :]
        total[:-1, :] += field[1:, :] * region[1:, :]
        updated = field.copy()
        updated[unknown] = total[unknown] / _np.maximum(neighbor_count[unknown], 1.0)
        updated[fixed_mask] = fixed_values[fixed_mask]
        delta = float(_np.max(_np.abs(updated[unknown] - field[unknown]))) if _np.any(unknown) else 0.0
        field = updated
        if delta < 1.0e-7:
            break

    field[~region] = 0.0
    field[boundary] = 0.0
    output = _np.zeros((height, width), dtype=_np.float64)
    output[min_y:max_y, min_x:max_x] = field
    return output.ravel().tolist()


def build_profile_height_field(
    region_mask,
    width,
    height,
    profile_samples,
    iterations=320,
):
    if width <= 0 or height <= 0 or len(region_mask) != width * height:
        raise ValueError("Region mask dimensions do not match the requested height field")

    if _np is not None:
        return _build_profile_height_field_numpy(
            region_mask,
            width,
            height,
            profile_samples,
            iterations,
        )

    region = [bool(value) for value in region_mask]
    boundary = _boundary_mask(region, width, height)
    profile_constraints = _rasterized_profile_constraints(profile_samples, width, height)
    fixed = {index: 0.0 for index, value in enumerate(boundary) if value}
    for index, value in profile_constraints.items():
        if region[index] and not boundary[index]:
            fixed[index] = value

    field = [0.0] * (width * height)
    for index, value in fixed.items():
        field[index] = value

    unknown = [
        index
        for index, inside in enumerate(region)
        if inside and index not in fixed
    ]
    for _ in range(max(0, int(iterations))):
        max_delta = 0.0
        for index in unknown:
            x = index % width
            y = index // width
            total = 0.0
            count = 0
            for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= nx < width and 0 <= ny < height:
                    neighbor = ny * width + nx
                    if region[neighbor]:
                        total += field[neighbor]
                        count += 1
            value = total / count if count else 0.0
            max_delta = max(max_delta, abs(value - field[index]))
            field[index] = value
        if max_delta < 1.0e-7:
            break

    for index, inside in enumerate(region):
        if not inside or boundary[index]:
            field[index] = 0.0
    return field


def precompute_five_control_harmonic_basis(
    region_mask,
    width,
    height,
    control_indices,
    iterations=320,
):
    if width <= 0 or height <= 0 or len(region_mask) != width * height:
        raise ValueError("Region mask dimensions do not match the requested harmonic basis")
    controls = tuple(int(index) for index in control_indices)
    if len(controls) != 5:
        raise ValueError("The cheek profile harmonic basis requires exactly five controls")
    if len(set(controls)) != len(controls):
        raise ValueError("Cheek profile controls must map to distinct pixels")

    region = [bool(value) for value in region_mask]
    boundary = _boundary_mask(region, width, height)
    for index in controls:
        if index < 0 or index >= width * height or not region[index] or boundary[index]:
            raise ValueError("Cheek profile controls must be inside the zero-height boundary")

    if _np is not None:
        region_array = _np.asarray(region, dtype=_np.bool_).reshape((height, width))
        boundary_array = _np.asarray(boundary, dtype=_np.bool_).reshape((height, width))
        fixed_mask = boundary_array.copy()
        for index in controls:
            y, x = divmod(index, width)
            fixed_mask[y, x] = True
        unknown = region_array & ~fixed_mask
        neighbor_count = _np.zeros((height, width), dtype=_np.float32)
        neighbor_count[:, 1:] += region_array[:, :-1]
        neighbor_count[:, :-1] += region_array[:, 1:]
        neighbor_count[1:, :] += region_array[:-1, :]
        neighbor_count[:-1, :] += region_array[1:, :]
        basis_fields = []
        for basis_index in range(5):
            field = _np.zeros((height, width), dtype=_np.float32)
            control = controls[basis_index]
            cy, cx = divmod(control, width)
            field[cy, cx] = 1.0
            for _ in range(max(0, int(iterations))):
                total = _np.zeros((height, width), dtype=_np.float32)
                total[:, 1:] += field[:, :-1] * region_array[:, :-1]
                total[:, :-1] += field[:, 1:] * region_array[:, 1:]
                total[1:, :] += field[:-1, :] * region_array[:-1, :]
                total[:-1, :] += field[1:, :] * region_array[1:, :]
                updated = field.copy()
                updated[unknown] = total[unknown] / _np.maximum(neighbor_count[unknown], 1.0)
                updated[boundary_array] = 0.0
                for other_index, other_control in enumerate(controls):
                    oy, ox = divmod(other_control, width)
                    updated[oy, ox] = 1.0 if other_index == basis_index else 0.0
                delta = float(_np.max(_np.abs(updated[unknown] - field[unknown]))) if _np.any(unknown) else 0.0
                field = updated
                if delta < 1.0e-7:
                    break
            field[~region_array] = 0.0
            field[boundary_array] = 0.0
            basis_fields.append(tuple(float(value) for value in field.ravel()))
        return tuple(basis_fields)

    basis_fields = []
    fixed_indices = set(controls)
    fixed_indices.update(index for index, enabled in enumerate(boundary) if enabled)
    unknown = [index for index, enabled in enumerate(region) if enabled and index not in fixed_indices]
    for basis_index in range(5):
        field = [0.0] * (width * height)
        field[controls[basis_index]] = 1.0
        for _ in range(max(0, int(iterations))):
            max_delta = 0.0
            for index in unknown:
                x = index % width
                y = index // width
                neighbors = [
                    ny * width + nx
                    for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
                    if 0 <= nx < width and 0 <= ny < height and region[ny * width + nx]
                ]
                value = sum(field[neighbor] for neighbor in neighbors) / len(neighbors) if neighbors else 0.0
                max_delta = max(max_delta, abs(value - field[index]))
                field[index] = value
            if max_delta < 1.0e-7:
                break
        basis_fields.append(tuple(field))
    return tuple(basis_fields)


def combine_harmonic_basis(basis_fields, control_heights):
    bases = tuple(tuple(float(value) for value in field) for field in basis_fields)
    heights = tuple(float(value) for value in control_heights)
    if len(bases) != 5 or len(heights) != 5:
        raise ValueError("The cheek profile harmonic field requires five bases and five heights")
    if not bases:
        return ()
    field_size = len(bases[0])
    if any(len(field) != field_size for field in bases):
        raise ValueError("Harmonic basis fields must have matching dimensions")
    if _np is not None:
        matrix = _np.asarray(bases, dtype=_np.float32)
        return tuple(float(value) for value in (_np.asarray(heights, dtype=_np.float32) @ matrix))
    return tuple(
        sum(height * bases[basis_index][index] for basis_index, height in enumerate(heights))
        for index in range(field_size)
    )


def mirror_profile_samples(profile_samples, mirror_u_center=0.5):
    center = float(mirror_u_center)
    return tuple(
        (round(2.0 * center - float(u), 12), float(v), float(signed_height))
        for u, v, signed_height in profile_samples
    )


def _height_derivatives(height_field, region_mask, width, height, x, y):
    index = y * width + x
    center = height_field[index]

    def sample(nx, ny):
        if nx < 0 or nx >= width or ny < 0 or ny >= height:
            return center
        neighbor = ny * width + nx
        return height_field[neighbor] if region_mask[neighbor] else center

    du = 0.5 * (sample(x + 1, y) - sample(x - 1, y)) * max(1, width - 1)
    dv = 0.5 * (sample(x, y + 1) - sample(x, y - 1)) * max(1, height - 1)
    return du, dv


def _gradient_in_tangent_space(du, dv, jacobian, frame):
    if jacobian is None or frame is None:
        return du, dv

    dp_du, dp_dv = jacobian
    tangent, bitangent, _normal = frame
    g00 = _dot(dp_du, dp_du)
    g01 = _dot(dp_du, dp_dv)
    g11 = _dot(dp_dv, dp_dv)
    determinant = g00 * g11 - g01 * g01
    if abs(determinant) <= _EPSILON:
        return du, dv

    coefficient_u = (g11 * du - g01 * dv) / determinant
    coefficient_v = (g00 * dv - g01 * du) / determinant
    gradient_object = tuple(
        coefficient_u * dp_du[axis] + coefficient_v * dp_dv[axis]
        for axis in range(3)
    )
    return _dot(gradient_object, tangent), _dot(gradient_object, bitangent)


def height_field_to_tangent_normals(
    height_field,
    region_mask,
    width,
    height,
    uv_jacobians=None,
    tangent_frames=None,
):
    pixel_count = width * height
    if len(height_field) != pixel_count or len(region_mask) != pixel_count:
        raise ValueError("Height field dimensions do not match the requested normal field")
    if uv_jacobians is not None and len(uv_jacobians) != pixel_count:
        raise ValueError("UV Jacobian dimensions do not match the height field")
    if tangent_frames is not None and len(tangent_frames) != pixel_count:
        raise ValueError("Tangent frame dimensions do not match the height field")

    normals = [(0.0, 0.0, 1.0)] * pixel_count
    for y in range(height):
        for x in range(width):
            index = y * width + x
            if not region_mask[index]:
                continue
            du, dv = _height_derivatives(height_field, region_mask, width, height, x, y)
            jacobian = uv_jacobians[index] if uv_jacobians is not None else None
            frame = tangent_frames[index] if tangent_frames is not None else None
            tangent_du, tangent_dv = _gradient_in_tangent_space(du, dv, jacobian, frame)
            normals[index] = _normalize((-tangent_du, -tangent_dv, 1.0))
    return normals


def reoriented_normal_blend(base_normal, detail_normal):
    base = _normalize(base_normal)
    detail = _normalize(detail_normal)
    tangent = (base[0], base[1], base[2] + 1.0)
    adjusted_detail = (-detail[0], -detail[1], detail[2])
    tangent_z = max(tangent[2], _EPSILON)
    scale = _dot(tangent, adjusted_detail) / tangent_z
    return _normalize(
        (
            tangent[0] * scale - adjusted_detail[0],
            tangent[1] * scale - adjusted_detail[1],
            tangent[2] * scale - adjusted_detail[2],
        )
    )
