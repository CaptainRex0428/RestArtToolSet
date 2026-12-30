from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Iterable, Literal, Sequence


Shape = Literal["ELLIPSE", "TRIANGLE", "HARD_TRIANGLE", "ANIME_CHEEK"]
PatchNormalMode = Literal["DIRECTIONAL", "RELIEF"]
Normal = tuple[float, float, float]


@dataclass
class BakeSettings:
    width: int = 2048
    height: int = 2048
    shape: Shape = "TRIANGLE"
    center_u: float = 0.5
    center_v: float = 0.5
    scale_u: float = 0.08
    scale_v: float = 0.12
    rotation_degrees: float = 0.0
    feather: float = 0.15
    curve_corner_softness: float = 0.0
    strength: float = 0.6
    direction_x: float = 0.45
    direction_y: float = 0.15
    flip_green: bool = True
    mirror_u: bool = True
    mirror_u_center: float = 0.5
    mirror_normal_x: bool = True
    patch_normal_mode: PatchNormalMode = "DIRECTIONAL"
    relief_strength: float = 1.0
    relief_bias: float = 0.25
    shadow_attach_strength: float = 0.0
    shadow_attach_radius: float = 0.08
    shadow_attach_softness: float = 0.04
    shadow_attach_light: Normal = (0.0, 0.0, 1.0)
    shadow_attach_threshold: float = 0.0
    use_custom_region: bool = False
    custom_region: Sequence[tuple[float, float]] | None = None


def clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def smoothstep(edge0: float, edge1: float, value: float) -> float:
    if edge0 == edge1:
        return 1.0 if value >= edge1 else 0.0
    t = clamp((value - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


def normalize(vector: Normal) -> Normal:
    length = math.sqrt(sum(component * component for component in vector))
    if length <= 1e-8:
        return (0.0, 0.0, 1.0)
    return tuple(component / length for component in vector)  # type: ignore[return-value]


def toon_shadow_value(normal: Normal, light: Normal, threshold: float = 0.0, softness: float = 0.0) -> float:
    normal = normalize(normal)
    light = normalize(light)
    ndotl = normal[0] * light[0] + normal[1] * light[1] + normal[2] * light[2]
    if softness <= 1e-6:
        return 1.0 if ndotl >= threshold else 0.0
    return smoothstep(threshold - softness, threshold + softness, ndotl)


def additive_toon_shadow_value(
    base_normal: Normal,
    patched_normal: Normal,
    light: Normal,
    threshold: float = 0.0,
    softness: float = 0.0,
    patch_weight: float = 1.0,
) -> float:
    # Rembrandt patches should extend the lit region. They must not carve holes
    # out of the original GFN toon shadow when their local normal faces away.
    base_value = toon_shadow_value(base_normal, light, threshold, softness)
    patch_value = toon_shadow_value(patched_normal, light, threshold, softness)
    return base_value + clamp(patch_weight) * max(0.0, patch_value - base_value)


def rembrandt_patch_light_weight(light_x: float) -> float:
    return smoothstep(0.06, 0.22, abs(light_x))


def rembrandt_patch_side_gate(
    u: float,
    mirror_u_center: float,
    light_x: float,
    single_shadow_side: bool = True,
) -> float:
    if not single_shadow_side:
        return 1.0
    if abs(light_x) <= 1e-6:
        return 0.0
    if light_x < 0.0:
        side = 1.0 if u > mirror_u_center else 0.0
    else:
        side = 1.0 if u < mirror_u_center else 0.0
    return side * rembrandt_patch_light_weight(light_x)


def choose_stable_uv_candidate(
    candidates: Sequence[tuple[float, tuple[float, float]]],
    preferred_uv: tuple[float, float] | None = None,
    local_tolerance: float = 0.0,
) -> tuple[float, float]:
    if not candidates:
        raise ValueError("No UV candidates were available.")
    if preferred_uv is None:
        return min(candidates, key=lambda item: item[0])[1]
    best_distance = min(float(distance) for distance, _uv in candidates)
    tolerance = max(float(local_tolerance), 0.0)
    eligible = [item for item in candidates if float(item[0]) <= best_distance + tolerance]
    preferred_u, preferred_v = preferred_uv
    return min(
        eligible,
        key=lambda item: (item[1][0] - preferred_u) * (item[1][0] - preferred_u)
        + (item[1][1] - preferred_v) * (item[1][1] - preferred_v),
    )[1]


def local_uv(u: float, v: float, settings: BakeSettings) -> tuple[float, float]:
    scale_u = max(settings.scale_u, 1e-6)
    scale_v = max(settings.scale_v, 1e-6)
    x = (u - settings.center_u) / scale_u
    y = (v - settings.center_v) / scale_v
    angle = math.radians(settings.rotation_degrees)
    cos_a = math.cos(angle)
    sin_a = math.sin(angle)
    return (x * cos_a + y * sin_a, -x * sin_a + y * cos_a)


def ellipse_mask(u: float, v: float, settings: BakeSettings) -> float:
    x, y = local_uv(u, v, settings)
    radius = math.sqrt(x * x + y * y)
    inner = max(0.0, 1.0 - settings.feather)
    return 1.0 - smoothstep(inner, 1.0, radius)


def _edge_distance(
    point: tuple[float, float],
    start: tuple[float, float],
    end: tuple[float, float],
    clockwise: bool,
) -> float:
    px, py = point
    ax, ay = start
    bx, by = end
    cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
    edge_len = math.hypot(bx - ax, by - ay)
    signed = cross / max(edge_len, 1e-6)
    return -signed if clockwise else signed


def triangle_mask(u: float, v: float, settings: BakeSettings) -> float:
    point = local_uv(u, v, settings)
    vertices = ((0.0, 0.95), (-0.72, -0.75), (0.72, -0.75))
    return polygon_mask(point, vertices, settings.feather)



def _point_segment_distance(point: tuple[float, float], start: tuple[float, float], end: tuple[float, float]) -> float:
    px, py = point
    ax, ay = start
    bx, by = end
    dx = bx - ax
    dy = by - ay
    length_sq = dx * dx + dy * dy
    if length_sq <= 1e-10:
        return math.hypot(px - ax, py - ay)
    t = clamp(((px - ax) * dx + (py - ay) * dy) / length_sq)
    return math.hypot(px - (ax + dx * t), py - (ay + dy * t))


def _point_in_polygon(point: tuple[float, float], vertices: Sequence[tuple[float, float]]) -> bool:
    px, py = point
    inside = False
    count = len(vertices)
    for index in range(count):
        ax, ay = vertices[index]
        bx, by = vertices[(index + 1) % count]
        if (ay > py) != (by > py):
            dy = by - ay
            if abs(dy) <= 1e-10:
                continue
            crossing_x = (bx - ax) * (py - ay) / dy + ax
            if px < crossing_x:
                inside = not inside
    return inside


def uv_region_mask(u: float, v: float, vertices: Sequence[tuple[float, float]], feather: float) -> float:
    if len(vertices) < 3:
        return 0.0
    point = (u, v)
    if not _point_in_polygon(point, vertices):
        return 0.0
    edge_distance = min(
        _point_segment_distance(point, vertices[index], vertices[(index + 1) % len(vertices)])
        for index in range(len(vertices))
    )
    return smoothstep(0.0, max(feather, 1e-5), edge_distance)

def polygon_mask(
    point: tuple[float, float],
    vertices: Sequence[tuple[float, float]],
    feather: float,
) -> float:
    area = 0.0
    for index in range(len(vertices)):
        ax, ay = vertices[index]
        bx, by = vertices[(index + 1) % len(vertices)]
        area += ax * by - bx * ay
    clockwise = area < 0.0

    distances = [
        _edge_distance(point, vertices[index], vertices[(index + 1) % len(vertices)], clockwise)
        for index in range(len(vertices))
    ]
    min_distance = min(distances)
    if min_distance <= 0.0:
        return 0.0
    feather = max(feather, 1e-5)
    return smoothstep(0.0, feather, min_distance)


def rembrandt_triangle_mask(u: float, v: float, settings: BakeSettings) -> float:
    x, y = local_uv(u, v, settings)

    # A readable toon Rembrandt patch should threshold as one rounded, downward
    # cheek triangle. Using a y-dependent width keeps the bottom tip connected
    # instead of breaking into the crescent fragments produced by rim-only masks.
    softness = clamp(settings.feather, 0.08, 0.50)
    top_y = 0.44
    bottom_y = -0.76
    vertical_t = clamp((y - bottom_y) / (top_y - bottom_y))
    half_width = 0.015 + 0.58 * (vertical_t ** 1.50)
    center_x = 0.03 * (1.0 - vertical_t)

    edge = 0.16 + softness * 0.36
    horizontal_edge = (0.08 + softness * 0.20) * (0.42 + 0.58 * vertical_t)
    horizontal = 1.0 - smoothstep(half_width, half_width + horizontal_edge, abs(x - center_x))
    bottom = smoothstep(bottom_y - edge, bottom_y + edge, y)
    top = 1.0 - smoothstep(top_y - edge * 0.65, top_y + edge * 0.65, y)
    triangle = horizontal * bottom * top

    # Slightly round the upper cheek plane so the silhouette feels hand-shaped
    # rather than like a ruler-perfect vector triangle.
    upper_round = 1.0 - smoothstep(
        0.86,
        1.18,
        math.sqrt(((x - 0.02) / 0.70) * ((x - 0.02) / 0.70) + ((y - 0.24) / 0.34) * ((y - 0.24) / 0.34)),
    )
    mask = max(triangle, upper_round * 0.44) * (0.86 + 0.14 * vertical_t)

    return clamp(mask)

def _anime_cheek_profile(x: float, y: float) -> tuple[float, float]:
    start_x, start_y = -0.42, 0.08
    end_x, end_y = 0.30, -0.20
    axis_x = end_x - start_x
    axis_y = end_y - start_y
    axis_len_sq = max(axis_x * axis_x + axis_y * axis_y, 1e-6)
    t = clamp(((x - start_x) * axis_x + (y - start_y) * axis_y) / axis_len_sq)

    # A single curved centerline keeps the thresholded toon highlight continuous.
    bend = 0.035 * math.sin(math.pi * t)
    center_x = start_x + axis_x * t
    center_y = start_y + axis_y * t + bend
    radius_x = 0.300 - 0.035 * t + 0.025 * math.sin(math.pi * t)
    upper_radius_y = 0.280 - 0.025 * t + 0.020 * math.sin(math.pi * t)
    lower_radius_y = 0.880 - 0.160 * t + 0.060 * math.sin(math.pi * t)
    dy = y - center_y
    radius_y = lower_radius_y if dy < 0.0 else upper_radius_y
    q = math.sqrt(((x - center_x) / radius_x) * ((x - center_x) / radius_x) + (dy / radius_y) * (dy / radius_y))
    return t, q


def _anime_cheek_lower_basin(x: float, y: float) -> float:
    bottom_fade = 1.0 - smoothstep(0.86, 1.10, -y)
    dx = (x + 0.02) / 0.44
    dy = (y + 0.48) / 0.60
    return math.exp(-(dx * dx + dy * dy)) * bottom_fade


def anime_cheek_mask(u: float, v: float, settings: BakeSettings) -> float:
    x, y = local_uv(u, v, settings)
    softness = clamp(settings.feather, 0.10, 0.60)
    t, q = _anime_cheek_profile(x, y)

    # One continuous cheek basin. The upper field carries the Rembrandt shape,
    # while the lower basin keeps the face normal changing smoothly down the cheek.
    upper_band = 1.0 - smoothstep(0.60, 1.00 + softness * 0.22, q)
    lower_band = _anime_cheek_lower_basin(x, y) * 0.58
    taper = 0.98 - 0.10 * t + 0.04 * math.sin(math.pi * t)
    return clamp(max(upper_band * taper, lower_band))

def primary_mask_value(u: float, v: float, settings: BakeSettings) -> float:
    if settings.use_custom_region and settings.custom_region:
        return custom_region_mask_value(u, v, settings)
    if settings.shape == "ELLIPSE":
        return ellipse_mask(u, v, settings)
    if settings.shape == "ANIME_CHEEK":
        return anime_cheek_mask(u, v, settings)
    if settings.shape == "HARD_TRIANGLE":
        return triangle_mask(u, v, settings)
    return rembrandt_triangle_mask(u, v, settings)


def mirrored_mask_value(u: float, v: float, settings: BakeSettings) -> float:
    if not settings.mirror_u:
        return 0.0
    mirrored_u = settings.mirror_u_center * 2.0 - u
    return primary_mask_value(mirrored_u, v, settings)


def mask_value(u: float, v: float, settings: BakeSettings) -> float:
    return max(primary_mask_value(u, v, settings), mirrored_mask_value(u, v, settings))


def target_normal(settings: BakeSettings, mirror_x: bool = False) -> Normal:
    x = clamp(settings.direction_x, -0.95, 0.95) * settings.strength
    if mirror_x:
        x = -x
    y = clamp(settings.direction_y, -0.95, 0.95) * settings.strength
    xy_sq = min(0.98, x * x + y * y)
    z = math.sqrt(max(0.0, 1.0 - xy_sq))
    return normalize((x, y, z))


def _gaussian2(x: float, y: float, cx: float, cy: float, sx: float, sy: float) -> float:
    dx = (x - cx) / max(sx, 1e-5)
    dy = (y - cy) / max(sy, 1e-5)
    return math.exp(-(dx * dx + dy * dy))

def _custom_region_enabled(settings: BakeSettings) -> bool:
    return bool(settings.use_custom_region and settings.custom_region and len(settings.custom_region) >= 3)


def _custom_region_frame(settings: BakeSettings) -> tuple[float, float, float, float]:
    if not settings.custom_region:
        return settings.center_u, settings.center_v, max(settings.scale_u, 1e-5), max(settings.scale_v, 1e-5)
    us = [float(point[0]) for point in settings.custom_region]
    vs = [float(point[1]) for point in settings.custom_region]
    center_u = (min(us) + max(us)) * 0.5
    center_v = (min(vs) + max(vs)) * 0.5
    radius_u = max((max(us) - min(us)) * 0.5, max(settings.scale_u, 1e-5), 1e-5)
    radius_v = max((max(vs) - min(vs)) * 0.5, max(settings.scale_v, 1e-5), 1e-5)
    return center_u, center_v, radius_u, radius_v


def custom_region_small_smoothing_weight(settings: BakeSettings) -> float:
    if not _custom_region_enabled(settings):
        return 0.0
    _center_u, _center_v, radius_u, radius_v = _custom_region_frame(settings)
    footprint = max(radius_u * 2.0, radius_v * 2.0)
    return 1.0 - smoothstep(0.085, 0.180, footprint)


def _custom_region_feather(settings: BakeSettings) -> float:
    uv_feather = settings.feather * max(settings.scale_u, settings.scale_v)
    pixel_feather = 1.25 / max(float(max(settings.width, settings.height)), 1.0)
    return max(uv_feather, pixel_feather)


def _custom_region_corner_weight(u: float, v: float, settings: BakeSettings) -> float:
    softness = clamp(float(getattr(settings, "curve_corner_softness", 0.0)), 0.0, 5.0)
    if softness <= 1e-6 or not _custom_region_enabled(settings):
        return 1.0
    vertices = settings.custom_region or ()
    point = (u, v)
    nearest_index, nearest_distance = min(
        ((index, math.hypot(point[0] - vertex[0], point[1] - vertex[1])) for index, vertex in enumerate(vertices)),
        key=lambda item: item[1],
    )
    vertex = vertices[nearest_index]
    prev_vertex = vertices[(nearest_index - 1) % len(vertices)]
    next_vertex = vertices[(nearest_index + 1) % len(vertices)]
    prev_len = math.hypot(vertex[0] - prev_vertex[0], vertex[1] - prev_vertex[1])
    next_len = math.hypot(vertex[0] - next_vertex[0], vertex[1] - next_vertex[1])
    corner_scale = 0.45 * smoothstep(0.0, 1.0, softness) + 0.05 * smoothstep(1.0, 5.0, softness)
    corner_radius = min(prev_len, next_len) * clamp(corner_scale, 0.0, 0.50)
    if corner_radius <= 1e-6:
        return 1.0
    return smoothstep(corner_radius * 0.12, corner_radius, nearest_distance)


def _rounded_custom_region_mask(u: float, v: float, settings: BakeSettings) -> float:
    center_u, center_v, radius_u, radius_v = _custom_region_frame(settings)
    smoothing = custom_region_small_smoothing_weight(settings)
    radius_scale = clamp(1.0 - 0.34 * smoothing, 0.66, 1.0)
    effective_radius_u = max(radius_u * radius_scale, 4.0 / max(float(settings.width), 1.0))
    effective_radius_v = max(radius_v * radius_scale, 3.0 / max(float(settings.height), 1.0))
    local_x = (u - center_u) / max(effective_radius_u, 1e-5)
    local_y = (v - center_v) / max(effective_radius_v, 1e-5)
    distance = math.sqrt(local_x * local_x + local_y * local_y)
    feather = _custom_region_feather(settings)
    relative_softness = clamp(feather / max(max(radius_u, radius_v), 1e-5), 0.12, 0.35)
    return 1.0 - smoothstep(1.0 - relative_softness, 1.0 + relative_softness, distance)


def custom_region_mask_value(u: float, v: float, settings: BakeSettings) -> float:
    if settings.custom_region and not _point_in_polygon((u, v), settings.custom_region):
        return 0.0
    raw_mask = uv_region_mask(u, v, settings.custom_region or (), _custom_region_feather(settings))
    smoothing = custom_region_small_smoothing_weight(settings)
    if smoothing <= 1e-6:
        blended_mask = raw_mask
    else:
        rounded_mask = _rounded_custom_region_mask(u, v, settings)
        blended_mask = raw_mask * (1.0 - smoothing) + rounded_mask * smoothing
    return clamp(blended_mask * _custom_region_corner_weight(u, v, settings))


def _custom_region_horizontal_span(v: float, settings: BakeSettings) -> float:
    vertices = settings.custom_region or ()
    if len(vertices) < 3:
        return 0.0
    intersections: list[float] = []
    for index, start in enumerate(vertices):
        end = vertices[(index + 1) % len(vertices)]
        start_u, start_v = start
        end_u, end_v = end
        if abs(end_v - start_v) <= 1e-9:
            continue
        if v < min(start_v, end_v) or v >= max(start_v, end_v):
            continue
        t = (v - start_v) / (end_v - start_v)
        intersections.append(start_u + (end_u - start_u) * t)
    if len(intersections) < 2:
        return 0.0
    intersections.sort()
    span = 0.0
    for index in range(0, len(intersections) - 1, 2):
        span = max(span, intersections[index + 1] - intersections[index])
    return max(span, 0.0)


def _custom_region_thin_span_weight(v: float, settings: BakeSettings) -> float:
    smoothing = custom_region_small_smoothing_weight(settings)
    if smoothing <= 1e-6:
        return 1.0
    span_px = _custom_region_horizontal_span(v, settings) * max(float(settings.width), 1.0)
    return 1.0 - smoothing + smoothing * smoothstep(3.0, 4.5, span_px)
def _shadow_attach_region_span_pixels(settings: BakeSettings) -> float:
    if _custom_region_enabled(settings):
        _center_u, _center_v, radius_u, radius_v = _custom_region_frame(settings)
        return max(radius_u * 2.0 * max(float(settings.width), 1.0), radius_v * 2.0 * max(float(settings.height), 1.0), 1.0)
    return max(max(float(settings.width), float(settings.height)) * 0.12, 1.0)


def _shadow_attach_radius_pixels(settings: BakeSettings) -> float:
    return max(float(getattr(settings, "shadow_attach_radius", 0.08)), 0.0) * _shadow_attach_region_span_pixels(settings)


def _shadow_attach_softness_pixels(settings: BakeSettings, radius_px: float) -> float:
    softness_px = max(float(getattr(settings, "shadow_attach_softness", 0.04)), 0.0) * _shadow_attach_region_span_pixels(settings)
    return min(softness_px, max(radius_px, 0.0))


def _point_segment_distance_pixels(u: float, v: float, start, end, settings: BakeSettings) -> float:
    dx = (float(end[0]) - float(start[0])) * max(float(settings.width), 1.0)
    dy = (float(end[1]) - float(start[1])) * max(float(settings.height), 1.0)
    px = (u - float(start[0])) * max(float(settings.width), 1.0)
    py = (v - float(start[1])) * max(float(settings.height), 1.0)
    length_sq = dx * dx + dy * dy
    if length_sq <= 1e-12:
        return math.sqrt(px * px + py * py)
    t = clamp((px * dx + py * dy) / length_sq)
    qx = px - dx * t
    qy = py - dy * t
    return math.sqrt(qx * qx + qy * qy)


def _custom_region_distance_pixels(u: float, v: float, settings: BakeSettings) -> float:
    region = tuple(getattr(settings, "custom_region", None) or ())
    if len(region) < 3:
        return float("inf")
    regions = [region]
    if getattr(settings, "mirror_u", False):
        center = float(getattr(settings, "mirror_u_center", 0.5))
        mirrored = tuple((center * 2.0 - float(point[0]), float(point[1])) for point in region)
        light = normalize(getattr(settings, "shadow_attach_light", (0.0, 0.0, 1.0)))
        if abs(light[0]) > 1e-6:
            original_center = sum(float(point[0]) for point in region) / len(region)
            original_is_right = original_center >= center
            want_right = light[0] < 0.0
            regions = [region if original_is_right == want_right else mirrored]
        else:
            regions.append(mirrored)
    distance = float("inf")
    for points in regions:
        for index, start in enumerate(points):
            distance = min(distance, _point_segment_distance_pixels(u, v, start, points[(index + 1) % len(points)], settings))
    return distance

def shadow_attach_union_direction_weight(u: float, v: float, settings: BakeSettings) -> float:
    center_u, center_v, radius_u, radius_v = _custom_region_frame(settings)
    light = normalize(getattr(settings, "shadow_attach_light", (0.0, 0.0, 1.0)))
    dx = (float(u) - center_u) * max(float(settings.width), 1.0)
    dy = (float(v) - center_v) * max(float(settings.height), 1.0)
    if abs(light[0]) >= abs(light[1]) and abs(light[0]) > 1e-6:
        projected = dx * light[0]
        transition = max(radius_u * max(float(settings.width), 1.0) * 0.16, 1.0)
    elif abs(light[1]) > 1e-6:
        projected = dy * light[1]
        transition = max(radius_v * max(float(settings.height), 1.0) * 0.16, 1.0)
    else:
        return 1.0
    return smoothstep(0.0, transition, projected)


def shadow_attach_region_mask(
    u: float,
    v: float,
    settings: BakeSettings,
    mask: float,
    shadow_attach_spatial_weight: float | None,
) -> float:
    base_mask = clamp(mask)
    if (
        not _custom_region_enabled(settings)
        or shadow_attach_spatial_weight is None
        or base_mask > 1e-6
        or float(getattr(settings, "shadow_attach_strength", 0.0)) <= 1e-6
    ):
        return base_mask
    region_weight = shadow_attach_spatial_weight_from_distance(_custom_region_distance_pixels(u, v, settings), settings)
    direction_weight = shadow_attach_union_direction_weight(u, v, settings)
    return clamp(region_weight * direction_weight)

def shadow_attach_spatial_weight_from_distance(distance_px: float, settings: BakeSettings) -> float:
    if not math.isfinite(distance_px):
        return 0.0
    radius_px = _shadow_attach_radius_pixels(settings)
    if radius_px <= 1e-6:
        return 1.0 if distance_px <= 1e-6 else 0.0
    softness_px = _shadow_attach_softness_pixels(settings, radius_px)
    if softness_px <= 1e-6:
        return 1.0 if distance_px <= radius_px else 0.0
    return 1.0 - smoothstep(radius_px - softness_px, radius_px, distance_px)


def shadow_attach_spatial_weights(settings: BakeSettings, base_normals: Sequence[Normal] | None) -> list[float] | None:
    strength = clamp(float(getattr(settings, "shadow_attach_strength", 0.0)), 0.0, 1.0)
    if strength <= 1e-6 or base_normals is None:
        return None
    width = int(settings.width)
    height = int(settings.height)
    expected_count = width * height
    if width <= 0 or height <= 0 or len(base_normals) != expected_count:
        return None
    light = normalize(getattr(settings, "shadow_attach_light", (0.0, 0.0, 1.0)))
    threshold = float(getattr(settings, "shadow_attach_threshold", 0.0))
    lit = [toon_shadow_value(normal, light, threshold, 0.0) >= 0.5 for normal in base_normals]
    boundary = [False] * expected_count
    for y in range(height):
        row = y * width
        for x in range(width):
            index = row + x
            if x > 0 and lit[index] != lit[index - 1]:
                boundary[index] = True
                boundary[index - 1] = True
            if y > 0 and lit[index] != lit[index - width]:
                boundary[index] = True
                boundary[index - width] = True
    if not any(boundary):
        return None

    inf = float(width + height + 8)
    diag = 1.41421356237
    distances = [0.0 if item else inf for item in boundary]
    for y in range(height):
        row = y * width
        for x in range(width):
            index = row + x
            best = distances[index]
            if x > 0:
                best = min(best, distances[index - 1] + 1.0)
            if y > 0:
                best = min(best, distances[index - width] + 1.0)
                if x > 0:
                    best = min(best, distances[index - width - 1] + diag)
                if x + 1 < width:
                    best = min(best, distances[index - width + 1] + diag)
            distances[index] = best
    for y in range(height - 1, -1, -1):
        row = y * width
        for x in range(width - 1, -1, -1):
            index = row + x
            best = distances[index]
            if x + 1 < width:
                best = min(best, distances[index + 1] + 1.0)
            if y + 1 < height:
                best = min(best, distances[index + width] + 1.0)
                if x > 0:
                    best = min(best, distances[index + width - 1] + diag)
                if x + 1 < width:
                    best = min(best, distances[index + width + 1] + diag)
            distances[index] = best
    return [shadow_attach_spatial_weight_from_distance(distance, settings) for distance in distances]


def shadow_attach_weight(
    base_normal: Normal | None,
    settings: BakeSettings,
    mask: float,
    shadow_attach_spatial_weight: float | None = None,
) -> float:
    strength = clamp(float(getattr(settings, "shadow_attach_strength", 0.0)), 0.0, 1.0)
    if strength <= 1e-6 or base_normal is None or mask <= 1e-6:
        return 0.0
    region_weight = smoothstep(0.04, 0.35, mask)
    if shadow_attach_spatial_weight is not None:
        return clamp(strength * clamp(shadow_attach_spatial_weight) * region_weight)
    light = normalize(getattr(settings, "shadow_attach_light", (0.0, 0.0, 1.0)))
    base = normalize(base_normal)
    ndotl = base[0] * light[0] + base[1] * light[1] + base[2] * light[2]
    threshold = float(getattr(settings, "shadow_attach_threshold", 0.0))
    distance = abs(ndotl - threshold)
    radius = max(float(getattr(settings, "shadow_attach_radius", 0.08)), 0.0)
    if radius <= 1e-6:
        boundary_weight = 1.0 if distance <= 1e-6 else 0.0
    else:
        softness = clamp(float(getattr(settings, "shadow_attach_softness", 0.04)), 0.0, radius)
        if softness <= 1e-6:
            boundary_weight = 1.0 if distance <= radius else 0.0
        else:
            boundary_weight = 1.0 - smoothstep(radius - softness, radius, distance)
    return clamp(strength * boundary_weight * region_weight)


def shadow_attach_mask_amount(
    base_normal: Normal | None,
    settings: BakeSettings,
    mask: float,
    shadow_attach_spatial_weight: float | None = None,
) -> float:
    amount = clamp(mask)
    strength = clamp(float(getattr(settings, "shadow_attach_strength", 0.0)), 0.0, 1.0)
    if strength <= 1e-6 or base_normal is None:
        return amount
    if shadow_attach_spatial_weight is not None:
        return clamp(amount * (1.0 - strength) + shadow_attach_weight(base_normal, settings, mask, shadow_attach_spatial_weight))
    return clamp(amount * (1.0 - strength) + shadow_attach_weight(base_normal, settings, mask))


def shadow_attach_target_normal(settings: BakeSettings) -> Normal:
    light = normalize(getattr(settings, "shadow_attach_light", (0.0, 0.0, 1.0)))
    return normalize((clamp(light[0], -0.95, 0.95), clamp(light[1], -0.95, 0.95), max(light[2], 0.25)))


def custom_region_footprint_normal(
    u: float,
    v: float,
    settings: BakeSettings,
    mirror_x: bool = False,
    base_normal: Normal | None = None,
    shadow_attach_spatial_weight: float | None = None,
) -> Normal:
    mask = primary_mask_value(u, v, settings)
    mask = shadow_attach_region_mask(u, v, settings, mask, shadow_attach_spatial_weight)
    if mask <= 1e-6:
        return (0.0, 0.0, 1.0)

    center_u, center_v, radius_u, radius_v = _custom_region_frame(settings)
    local_x = clamp((u - center_u) / radius_u, -1.25, 1.25)
    local_y = clamp((v - center_v) / radius_v, -1.25, 1.25)
    relief_amount = clamp(settings.relief_strength, 0.0, 3.0)
    bias_amount = clamp(settings.relief_bias, 0.0, 1.0)
    direction_x = clamp(settings.direction_x, -0.95, 0.95) * settings.strength
    direction_y = clamp(settings.direction_y, -0.95, 0.95) * settings.strength

    small_region = custom_region_small_smoothing_weight(settings)
    edge_weight = 1.0
    if small_region > 1e-6:
        edge_weight = 1.0 - small_region + small_region * smoothstep(0.24, 1.0, mask)

    footprint_push = (0.95 + 0.25 * bias_amount) * edge_weight
    volume_push = (0.055 + 0.035 * relief_amount) * mask
    x = direction_x * footprint_push - local_x * volume_push
    y = direction_y * (0.70 + 0.30 * mask) * edge_weight - local_y * volume_push * 0.58
    if mirror_x:
        x = -x

    attach = shadow_attach_weight(base_normal, settings, mask, shadow_attach_spatial_weight)
    if attach > 1e-6:
        target = shadow_attach_target_normal(settings)
        amount = attach
        x = x * (1.0 - amount) + target[0] * amount
        y = y * (1.0 - amount) + target[1] * amount
    return normalize((x, y, 1.0))

def small_region_stabilized_toon_shadow_value(
    u: float,
    v: float,
    settings: BakeSettings,
    light: Normal,
    threshold: float = 0.0,
    softness: float = 0.0,
    base_value: float = 0.0,
    patch_value: float = 0.0,
    patch_weight: float = 1.0,
    base_normal: Normal | None = None,
    shadow_attach_spatial_weight: float | None = None,
) -> float:
    weight = clamp(patch_weight)
    base_value = clamp(base_value)
    patch_value = clamp(patch_value)
    if _custom_region_enabled(settings) and not _point_in_polygon((u, v), settings.custom_region or ()) and shadow_attach_spatial_weight is None:
        return base_value
    current_delta = weight * max(0.0, patch_value - base_value)
    current_value = clamp(base_value + current_delta)
    smoothing = custom_region_small_smoothing_weight(settings)
    if smoothing <= 1e-6:
        return current_value

    stable_mask = _rounded_custom_region_mask(u, v, settings) * _custom_region_corner_weight(u, v, settings)
    stable_shape = smoothstep(0.05, 0.58, stable_mask * _custom_region_thin_span_weight(v, settings))
    if base_normal is not None and float(getattr(settings, "shadow_attach_strength", 0.0)) > 1e-6:
        stable_shape *= shadow_attach_mask_amount(base_normal, settings, stable_mask, shadow_attach_spatial_weight)
    stabilizer = smoothstep(0.10, 0.70, smoothing)
    raw_delta = current_delta * stable_shape * (1.0 - stabilizer)

    center_u, center_v, _radius_u, _radius_v = _custom_region_frame(settings)
    center_normal = custom_region_footprint_normal(center_u, center_v, settings, base_normal=base_normal, shadow_attach_spatial_weight=shadow_attach_spatial_weight)
    center_value = toon_shadow_value(center_normal, light, threshold, softness)
    stable_light = max(center_value, rembrandt_patch_light_weight(light[0]))
    stable_delta = weight * stabilizer * stable_shape * max(0.0, stable_light - base_value)

    return clamp(base_value + max(raw_delta, stable_delta))

def relief_height_value(u: float, v: float, settings: BakeSettings) -> float:
    mask = primary_mask_value(u, v, settings)
    if mask <= 1e-6:
        return 0.0

    x, y = local_uv(u, v, settings)
    if settings.shape == "ELLIPSE":
        mound = _gaussian2(x, y, 0.0, 0.0, 0.46, 0.46)
        return mask * mound

    if settings.shape == "ANIME_CHEEK":
        t, q = _anime_cheek_profile(x, y)
        upper_basin = 1.0 - smoothstep(0.0, 1.02, q)
        lower_basin = _anime_cheek_lower_basin(x, y)
        basin = clamp(upper_basin * 0.52 + lower_basin * 0.50)
        shoulder = max(1.0 - smoothstep(0.70, 1.22, q), lower_basin * 0.72)
        length_taper = 0.88 + 0.12 * math.sin(math.pi * t)
        directional_slope = 0.045 * (t - 0.5) * shoulder
        return mask * (-0.82 * basin * length_taper + directional_slope)
    broad_cheek = 0.40 * _gaussian2(x, y, 0.04, -0.05, 0.54, 0.48)
    upper_cheek = 0.17 * _gaussian2(x, y, -0.16, 0.24, 0.42, 0.22)
    lower_tip = 0.13 * _gaussian2(x, y, 0.02, -0.48, 0.26, 0.22)
    nose_side_lift = 0.07 * _gaussian2(x, y, -0.48, -0.04, 0.18, 0.36)
    outer_lift = 0.05 * _gaussian2(x, y, 0.62, 0.02, 0.22, 0.44)
    return mask * (-broad_cheek - upper_cheek - lower_tip + nose_side_lift + outer_lift)


def relief_detail_normal(
    u: float,
    v: float,
    settings: BakeSettings,
    mirror_x: bool = False,
    base_normal: Normal | None = None,
    shadow_attach_spatial_weight: float | None = None,
) -> Normal:
    mask = primary_mask_value(u, v, settings)
    if mask <= 1e-6:
        return (0.0, 0.0, 1.0)
    if _custom_region_enabled(settings):
        return custom_region_footprint_normal(
            u,
            v,
            settings,
            mirror_x=mirror_x,
            base_normal=base_normal,
            shadow_attach_spatial_weight=shadow_attach_spatial_weight,
        )

    eps = 0.018
    du = max(settings.scale_u * eps, 1.0 / max(settings.width, 1))
    dv = max(settings.scale_v * eps, 1.0 / max(settings.height, 1))
    dx = (relief_height_value(u + du, v, settings) - relief_height_value(u - du, v, settings)) / (2.0 * eps)
    dy = (relief_height_value(u, v + dv, settings) - relief_height_value(u, v - dv, settings)) / (2.0 * eps)

    relief_amount = max(0.0, min(settings.relief_strength, 3.0))
    bias_amount = max(0.0, min(settings.relief_bias, 1.0))
    direction_x = clamp(settings.direction_x, -0.95, 0.95) * settings.strength
    direction_y = clamp(settings.direction_y, -0.95, 0.95) * settings.strength

    if settings.shape == "ANIME_CHEEK":
        local_x, local_y = local_uv(u, v, settings)
        _t, q = _anime_cheek_profile(local_x, local_y)
        core = 1.0 - smoothstep(0.0, 0.86, q)
        shoulder = 1.0 - smoothstep(0.70, 1.24, q)
        lower_support = _anime_cheek_lower_basin(local_x, local_y)
        support = 0.35 + 0.65 * max(core, shoulder * mask, lower_support * mask)

        # Anime Cheek is the production Rembrandt patch, so it needs to read as
        # a shallow dent: the two walls tilt inward toward the cheek basin. Keep
        # the art-directed X/Y push only as a light bias so it does not flatten
        # the concave relief back into a single same-direction plane.
        direction_plane = direction_x * bias_amount * 0.70 * (0.70 + 0.30 * mask)
        x = direction_plane - dx * relief_amount * 0.145
        y = direction_y * bias_amount * support - dy * relief_amount * 0.085
        if mirror_x:
            x = -x
        return normalize((x, y, 1.0))

    gradient_scale = 0.12
    x = -dx * relief_amount * gradient_scale
    y = -dy * relief_amount * gradient_scale
    x += direction_x * bias_amount * mask
    y += direction_y * bias_amount * mask
    if mirror_x:
        x = -x
    return normalize((x, y, 1.0))


def mix_normal(
    mask: float,
    settings: BakeSettings,
    mirror_x: bool = False,
    u: float | None = None,
    v: float | None = None,
    base_normal: Normal | None = None,
    shadow_attach_spatial_weight: float | None = None,
) -> Normal:
    if u is not None and v is not None:
        mask = shadow_attach_region_mask(u, v, settings, mask, shadow_attach_spatial_weight)
    if settings.patch_normal_mode == "RELIEF" and u is not None and v is not None:
        detail = relief_detail_normal(
            u,
            v,
            settings,
            mirror_x=mirror_x,
            base_normal=base_normal,
            shadow_attach_spatial_weight=shadow_attach_spatial_weight,
        )
        amount = clamp(mask)
        if _custom_region_enabled(settings):
            amount = shadow_attach_mask_amount(base_normal, settings, mask, shadow_attach_spatial_weight)
        return lerp_normal((0.0, 0.0, 1.0), detail, amount)

    base = (0.0, 0.0, 1.0)
    target = target_normal(settings, mirror_x=mirror_x)
    amount = clamp(mask)
    return normalize(
        (
            base[0] * (1.0 - amount) + target[0] * amount,
            base[1] * (1.0 - amount) + target[1] * amount,
            base[2] * (1.0 - amount) + target[2] * amount,
        )
    )

def bias_gfn_source_normal(
    base: Normal,
    settings: BakeSettings,
    mirror_x: bool = False,
    u: float | None = None,
    v: float | None = None,
    shadow_attach_spatial_weight: float | None = None,
) -> Normal:
    base = normalize(base)
    gfn_delta_scale = 0.75
    if _custom_region_enabled(settings) and u is not None and v is not None and shadow_attach_spatial_weight is not None:
        artist_mask = primary_mask_value(u, v, settings)
        union_mask = shadow_attach_region_mask(u, v, settings, artist_mask, shadow_attach_spatial_weight)
        if union_mask > artist_mask + 1e-6:
            target = shadow_attach_target_normal(settings)
            if mirror_x:
                target = (-target[0], target[1], target[2])
            return target
    if settings.patch_normal_mode == "RELIEF" and u is not None and v is not None:
        detail = relief_detail_normal(
            u,
            v,
            settings,
            mirror_x=mirror_x,
            base_normal=base,
            shadow_attach_spatial_weight=shadow_attach_spatial_weight,
        )
        if settings.shape == "ANIME_CHEEK":
            wall_amount = clamp(abs(detail[0]) * 1.75 + max(0.0, abs(detail[1]) - 0.10) * 0.55)
            return normalize(
                (
                    base[0] + detail[0] * 2.20,
                    base[1] + detail[1] * 0.15,
                    base[2] - wall_amount * 0.14,
                )
            )
        return normalize(
            (
                base[0] + detail[0] * gfn_delta_scale,
                base[1] + detail[1] * gfn_delta_scale,
                base[2] + (detail[2] - 1.0) * 0.35,
            )
        )

    x_delta = clamp(settings.direction_x, -0.95, 0.95) * settings.strength * gfn_delta_scale
    if mirror_x:
        x_delta = -x_delta
    y_delta = clamp(settings.direction_y, -0.95, 0.95) * settings.strength * gfn_delta_scale
    return normalize((base[0] + x_delta, base[1] + y_delta, base[2]))


def lerp_normal(base: Normal, target: Normal, amount: float) -> Normal:
    base = normalize(base)
    target = normalize(target)
    t = clamp(amount)
    return normalize(
        (
            base[0] * (1.0 - t) + target[0] * t,
            base[1] * (1.0 - t) + target[1] * t,
            base[2] * (1.0 - t) + target[2] * t,
        )
    )


def blend_normals(base: Normal, detail: Normal) -> Normal:
    base = normalize(base)
    detail = normalize(detail)
    return normalize((base[0] + detail[0], base[1] + detail[1], base[2] * max(detail[2], 0.0)))


def encode_normal(normal: Normal, flip_green: bool = False) -> tuple[int, int, int, int]:
    x, y, z = normalize(normal)
    red = int(round(clamp(x * 0.5 + 0.5) * 255.0))
    green_value = clamp(y * 0.5 + 0.5)
    if flip_green:
        green_value = 1.0 - green_value
    green = int(round(green_value * 255.0))
    blue = int(round(clamp(z * 0.5 + 0.5) * 255.0))
    return (red, green, blue, 255)


def generate_normal_vectors(settings: BakeSettings, base_normals: Sequence[Normal] | None = None) -> list[Normal]:
    neutral = (0.0, 0.0, 1.0)
    expected_count = settings.width * settings.height
    if base_normals is not None and len(base_normals) != expected_count:
        raise ValueError("base_normals length must match width * height.")

    spatial_weights = shadow_attach_spatial_weights(settings, base_normals)
    vectors: list[Normal] = []
    for y in range(settings.height):
        v = (y + 0.5) / settings.height
        for x in range(settings.width):
            u = (x + 0.5) / settings.width
            primary_mask = primary_mask_value(u, v, settings)
            mirror_mask = mirrored_mask_value(u, v, settings)
            mirror_active = mirror_mask > primary_mask
            mask = mirror_mask if mirror_active else primary_mask
            pixel_index = y * settings.width + x
            base = base_normals[pixel_index] if base_normals is not None else neutral
            spatial_weight = spatial_weights[pixel_index] if spatial_weights is not None else None
            sample_u = settings.mirror_u_center * 2.0 - u if mirror_active else u
            detail = mix_normal(
                mask,
                settings,
                mirror_x=mirror_active and settings.mirror_normal_x,
                u=sample_u,
                v=v,
                base_normal=base,
                shadow_attach_spatial_weight=spatial_weight,
            )
            vectors.append(blend_normals(base, detail))
    return vectors


def generate_normal_pixels(
    settings: BakeSettings,
    base_normals: Sequence[Normal] | None = None,
) -> list[tuple[int, int, int, int]]:
    return [encode_normal(vector, settings.flip_green) for vector in generate_normal_vectors(settings, base_normals)]


def pixels_to_float_buffer(pixels: Iterable[tuple[int, int, int, int]]) -> list[float]:
    buffer: list[float] = []
    for red, green, blue, alpha in pixels:
        buffer.extend((red / 255.0, green / 255.0, blue / 255.0, alpha / 255.0))
    return buffer


