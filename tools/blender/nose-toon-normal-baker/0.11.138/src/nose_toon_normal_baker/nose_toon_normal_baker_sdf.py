from __future__ import annotations

import binascii
import heapq
import math
import struct
import zlib
from dataclasses import dataclass
from typing import Iterable, Sequence

try:
    import numpy as _np
except ImportError:
    _np = None


INF = float("inf")


@dataclass(frozen=True)
class SDFUnionSettings:
    attach_radius_ratio: float = 0.0
    union_softness_ratio: float = 0.25
    edge_softness_pixels: float = 1.0
    face_center_x: float = 0.5


@dataclass(frozen=True)
class SDFUnionResult:
    display_field: list[float]
    candidate_field: list[float]
    hard_union_field: list[float]
    display_mask: list[bool]
    candidate_mask: list[bool]
    cleaned_patch_mask: list[bool]
    valid: bool
    patch_visible: bool
    component_count: int
    bridge_pixel_count: int
    attach_radius_pixels: float
    warning: str = ""
    main_mask: list[bool] | None = None
    facing_boundary_mask: list[bool] | None = None
    connection_path_mask: list[bool] | None = None
    anatomy_field_mask: list[bool] | None = None
    main_component_count: int = 0
    patch_connected: bool = False
    ridge_height_values: list[float] | None = None
    normal_delta_values: list[float] | None = None
    raw_patch_mask: list[bool] | None = None
    main_growth_mask: list[bool] | None = None
    patch_growth_mask: list[bool] | None = None
    corridor_mask: list[bool] | None = None
    main_growth_pixel_count: int = 0
    patch_growth_pixel_count: int = 0
    corridor_pixel_count: int = 0
    main_growth_distance: float = 0.0
    patch_growth_distance: float = 0.0
    corridor_channel_count: int = 0
    detail_height_values: list[float] | None = None
    composed_normal_values: list[tuple[float, float, float]] | None = None


@dataclass(frozen=True)
class ShadowSidePatchSelection:
    patch_mask: list[bool]
    active_region_mask: list[bool]
    side: str
    visibility: float
    primary_lit_ratio: float
    mirrored_lit_ratio: float
    left_face_lit_ratio: float = 0.0
    right_face_lit_ratio: float = 0.0
    primary_candidate_count: int = 0
    mirrored_candidate_count: int = 0
    reason: str = ""


def _validate_shape(values: Sequence[object], width: int, height: int) -> None:
    if width <= 0 or height <= 0:
        raise ValueError("width and height must be positive")
    if len(values) != width * height:
        raise ValueError("pixel buffer length does not match width * height")


def resample_rgba_pixels(
    pixels: Sequence,
    source_width: int,
    source_height: int,
    target_width: int,
    target_height: int,
):
    source_width = int(source_width)
    source_height = int(source_height)
    target_width = int(target_width)
    target_height = int(target_height)
    if min(source_width, source_height, target_width, target_height) <= 0:
        raise ValueError("Image dimensions must be positive.")

    source_count = source_width * source_height
    structured = len(pixels) == source_count and (
        not pixels or hasattr(pixels[0], "__len__")
    )
    if structured:
        if any(len(pixel) != 4 for pixel in pixels):
            raise ValueError("Structured RGBA pixels must contain four channels per pixel.")

        def sample(index):
            return pixels[index]
    elif len(pixels) == source_count * 4:
        def sample(index):
            offset = index * 4
            return pixels[offset:offset + 4]
    else:
        raise ValueError("RGBA pixel count does not match the source dimensions.")

    output = []
    for target_y in range(target_height):
        source_y0 = (target_y * source_height) // target_height
        source_y1 = max(source_y0 + 1, ((target_y + 1) * source_height + target_height - 1) // target_height)
        for target_x in range(target_width):
            source_x0 = (target_x * source_width) // target_width
            source_x1 = max(source_x0 + 1, ((target_x + 1) * source_width + target_width - 1) // target_width)
            total = [0.0, 0.0, 0.0, 0.0]
            count = 0
            for source_y in range(source_y0, min(source_height, source_y1)):
                for source_x in range(source_x0, min(source_width, source_x1)):
                    pixel = sample(source_y * source_width + source_x)
                    for channel in range(4):
                        total[channel] += float(pixel[channel])
                    count += 1
            output.append(tuple(value / count for value in total))
    if structured:
        return output
    return [channel for pixel in output for channel in pixel]


def _edt_1d(values: Sequence[float]) -> list[float]:
    count = len(values)
    finite = [index for index, value in enumerate(values) if math.isfinite(value)]
    if not finite:
        return [INF] * count

    sites = [0] * count
    boundaries = [0.0] * (count + 1)
    output = [0.0] * count
    k = 0
    sites[0] = finite[0]
    boundaries[0] = -INF
    boundaries[1] = INF

    for q in finite[1:]:
        while True:
            p = sites[k]
            crossing = ((values[q] + q * q) - (values[p] + p * p)) / (2.0 * (q - p))
            if crossing > boundaries[k] or k == 0:
                break
            k -= 1
        if crossing <= boundaries[k] and k == 0:
            sites[0] = q
            boundaries[1] = INF
            continue
        k += 1
        sites[k] = q
        boundaries[k] = crossing
        boundaries[k + 1] = INF

    k = 0
    for q in range(count):
        while boundaries[k + 1] < q:
            k += 1
        delta = q - sites[k]
        output[q] = delta * delta + values[sites[k]]
    return output


def _edt_1d_with_sites(values: Sequence[float]) -> tuple[list[float], list[int]]:
    count = len(values)
    finite = [index for index, value in enumerate(values) if math.isfinite(value)]
    if not finite:
        return [INF] * count, [-1] * count

    sites = [0] * count
    boundaries = [0.0] * (count + 1)
    output = [0.0] * count
    output_sites = [-1] * count
    k = 0
    sites[0] = finite[0]
    boundaries[0] = -INF
    boundaries[1] = INF

    for q in finite[1:]:
        while True:
            p = sites[k]
            crossing = ((values[q] + q * q) - (values[p] + p * p)) / (2.0 * (q - p))
            if crossing > boundaries[k] or k == 0:
                break
            k -= 1
        if crossing <= boundaries[k] and k == 0:
            sites[0] = q
            boundaries[1] = INF
            continue
        k += 1
        sites[k] = q
        boundaries[k] = crossing
        boundaries[k + 1] = INF

    k = 0
    for q in range(count):
        while boundaries[k + 1] < q:
            k += 1
        site = sites[k]
        delta = q - site
        output[q] = delta * delta + values[site]
        output_sites[q] = site
    return output, output_sites


def _edt_columns_numpy(values):
    values = _np.asarray(values, dtype=_np.float64)
    if values.ndim != 2:
        raise ValueError("Batched EDT input must be a two-dimensional array")
    count, batch = values.shape
    finite = _np.isfinite(values)
    has_finite = finite.any(axis=0)
    output = _np.full((count, batch), _np.inf, dtype=_np.float64)
    if count == 0 or not bool(has_finite.any()):
        return output

    columns = _np.arange(batch, dtype=_np.intp)
    sites = _np.zeros((count, batch), dtype=_np.int32)
    boundaries = _np.full((count + 1, batch), _np.inf, dtype=_np.float64)
    envelope = _np.zeros(batch, dtype=_np.int32)
    first = _np.argmax(finite, axis=0).astype(_np.int32)
    sites[0, has_finite] = first[has_finite]
    boundaries[0, has_finite] = -_np.inf

    for q in range(count):
        active = has_finite & finite[q] & (first != q)
        if not bool(active.any()):
            continue
        while True:
            active_columns = columns[active]
            levels = envelope[active_columns]
            previous_sites = sites[levels, active_columns]
            crossing = (
                (values[q, active_columns] + float(q * q))
                - (values[previous_sites, active_columns] + previous_sites * previous_sites)
            ) / (2.0 * (q - previous_sites))
            pop = (levels > 0) & (crossing <= boundaries[levels, active_columns])
            if not bool(pop.any()):
                break
            envelope[active_columns[pop]] -= 1
        active_columns = columns[active]
        levels = envelope[active_columns]
        previous_sites = sites[levels, active_columns]
        crossing = (
            (values[q, active_columns] + float(q * q))
            - (values[previous_sites, active_columns] + previous_sites * previous_sites)
        ) / (2.0 * (q - previous_sites))
        levels = levels + 1
        envelope[active_columns] = levels
        sites[levels, active_columns] = q
        boundaries[levels, active_columns] = crossing
        boundaries[levels + 1, active_columns] = _np.inf

    envelope.fill(0)
    active_columns = columns[has_finite]
    for q in range(count):
        while True:
            levels = envelope[active_columns]
            advance = boundaries[levels + 1, active_columns] < q
            if not bool(advance.any()):
                break
            envelope[active_columns[advance]] += 1
        levels = envelope[active_columns]
        nearest = sites[levels, active_columns]
        delta = q - nearest
        output[q, active_columns] = (
            delta * delta + values[nearest, active_columns]
        )
    return output


def _squared_distance_to_features(features: Sequence[bool], width: int, height: int) -> list[float]:
    _validate_shape(features, width, height)
    if not any(features):
        return [INF] * (width * height)

    if _np is not None:
        feature_grid = _np.asarray(features, dtype=_np.bool_).reshape(height, width)
        x = _np.arange(width, dtype=_np.int32)
        left = _np.maximum.accumulate(_np.where(feature_grid, x, -width), axis=1)
        right = _np.minimum.accumulate(
            _np.where(feature_grid, x, width * 2)[:, ::-1], axis=1
        )[:, ::-1]
        left_distance = x[None, :] - left
        right_distance = right - x[None, :]
        rows = _np.minimum(left_distance * left_distance, right_distance * right_distance).astype(
            _np.float64
        )
        rows[~feature_grid.any(axis=1), :] = _np.inf
        output = _edt_columns_numpy(rows)
        return output.reshape(-1).tolist()

    rows = [0.0] * (width * height)
    for y in range(height):
        offset = y * width
        row = [0.0 if features[offset + x] else INF for x in range(width)]
        rows[offset:offset + width] = _edt_1d(row)

    output = [0.0] * (width * height)
    for x in range(width):
        column = _edt_1d([rows[y * width + x] for y in range(height)])
        for y, value in enumerate(column):
            output[y * width + x] = value
    return output


def _distance_and_nearest_feature(
    features: Sequence[bool], width: int, height: int
) -> tuple[list[float], list[int]]:
    _validate_shape(features, width, height)
    if not any(features):
        return [INF] * (width * height), [-1] * (width * height)

    rows = [0.0] * (width * height)
    row_sites = [-1] * (width * height)
    for y in range(height):
        offset = y * width
        row = [0.0 if features[offset + x] else INF for x in range(width)]
        distances, sites = _edt_1d_with_sites(row)
        rows[offset:offset + width] = distances
        row_sites[offset:offset + width] = sites

    output = [0.0] * (width * height)
    nearest = [-1] * (width * height)
    for x in range(width):
        distances, y_sites = _edt_1d_with_sites([rows[y * width + x] for y in range(height)])
        for y, value in enumerate(distances):
            index = y * width + x
            source_y = y_sites[y]
            source_x = row_sites[source_y * width + x]
            output[index] = math.sqrt(value)
            nearest[index] = source_y * width + source_x
    return output, nearest


def signed_distance_field(mask: Sequence[bool], width: int, height: int) -> list[float]:
    _validate_shape(mask, width, height)
    inside = [bool(value) for value in mask]
    diagonal = math.hypot(width, height)
    if not any(inside):
        return [diagonal] * (width * height)
    if all(inside):
        return [-diagonal] * (width * height)

    distance_to_inside = _squared_distance_to_features(inside, width, height)
    distance_to_outside = _squared_distance_to_features([not value for value in inside], width, height)
    return [
        math.sqrt(distance_to_inside[index]) - math.sqrt(distance_to_outside[index])
        for index in range(width * height)
    ]


def connected_components(mask: Sequence[bool], width: int, height: int) -> list[list[int]]:
    _validate_shape(mask, width, height)
    visited = bytearray(width * height)
    components: list[list[int]] = []
    for start, enabled in enumerate(mask):
        if not enabled or visited[start]:
            continue
        visited[start] = 1
        stack = [start]
        component = []
        while stack:
            index = stack.pop()
            component.append(index)
            x = index % width
            y = index // width
            for dy in (-1, 0, 1):
                ny = y + dy
                if ny < 0 or ny >= height:
                    continue
                for dx in (-1, 0, 1):
                    if dx == 0 and dy == 0:
                        continue
                    nx = x + dx
                    if nx < 0 or nx >= width:
                        continue
                    neighbor = ny * width + nx
                    if mask[neighbor] and not visited[neighbor]:
                        visited[neighbor] = 1
                        stack.append(neighbor)
        components.append(component)
    return components


def connected_component_count(mask: Sequence[bool], width: int, height: int) -> int:
    return len(connected_components(mask, width, height))


def masks_share_2d_component(
    display_mask: Sequence[bool],
    first_mask: Sequence[bool],
    second_mask: Sequence[bool],
    width: int,
    height: int,
) -> bool:
    _validate_shape(display_mask, width, height)
    _validate_shape(first_mask, width, height)
    _validate_shape(second_mask, width, height)
    for component in connected_components(display_mask, width, height):
        if any(first_mask[index] for index in component) and any(
            second_mask[index] for index in component
        ):
            return True
    return False


def retain_2d_growth_connected_to_source(
    growth_mask: Sequence[bool],
    source_mask: Sequence[bool],
    width: int,
    height: int,
) -> list[bool]:
    _validate_shape(growth_mask, width, height)
    _validate_shape(source_mask, width, height)
    combined = [
        bool(growth) or bool(source)
        for growth, source in zip(growth_mask, source_mask)
    ]
    output = [False] * (width * height)
    for component in connected_components(combined, width, height):
        if not any(source_mask[index] for index in component):
            continue
        for index in component:
            output[index] = bool(growth_mask[index])
    return output


def select_additive_patch_component(
    patch_mask: Sequence[bool],
    main_mask: Sequence[bool],
    width: int,
    height: int,
) -> list[bool]:
    _validate_shape(main_mask, width, height)
    components = connected_components(patch_mask, width, height)
    output = [False] * (width * height)
    if not components:
        return output
    selected = max(
        components,
        key=lambda component: (sum(not main_mask[index] for index in component), len(component)),
    )
    for index in selected:
        output[index] = True
    return output


def select_profile_guided_patch_component(
    patch_mask: Sequence[bool],
    contribution_values: Sequence[float],
    ridge_influence: Sequence[float],
    width: int,
    height: int,
) -> list[bool]:
    _validate_shape(patch_mask, width, height)
    _validate_shape(contribution_values, width, height)
    _validate_shape(ridge_influence, width, height)
    components = connected_components(patch_mask, width, height)
    output = [False] * (width * height)
    if not components:
        return output

    def component_score(component):
        integrated = sum(
            max(0.0, float(contribution_values[index]))
            * (0.1 + 0.9 * max(0.0, min(1.0, float(ridge_influence[index]))))
            for index in component
        )
        ridge_support = sum(
            max(0.0, min(1.0, float(ridge_influence[index])))
            for index in component
        )
        return integrated, ridge_support, len(component)

    selected = max(components, key=component_score)
    for index in selected:
        output[index] = True
    return output


def select_shadow_side_patch_component(
    primary_patch_mask: Sequence[bool],
    mirrored_patch_mask: Sequence[bool],
    main_mask: Sequence[bool],
    primary_region_mask: Sequence[bool],
    mirrored_region_mask: Sequence[bool],
    covered_mask: Sequence[bool],
    width: int,
    height: int,
    *,
    face_center_x: float,
    primary_contribution: Sequence[float] | None = None,
    mirrored_contribution: Sequence[float] | None = None,
    primary_ridge_influence: Sequence[float] | None = None,
    mirrored_ridge_influence: Sequence[float] | None = None,
    face_side_coordinates: Sequence[float] | None = None,
) -> ShadowSidePatchSelection:
    for values in (
        primary_patch_mask,
        mirrored_patch_mask,
        main_mask,
        primary_region_mask,
        mirrored_region_mask,
        covered_mask,
    ):
        _validate_shape(values, width, height)

    pixel_count = width * height
    empty = [False] * pixel_count
    if face_side_coordinates is not None:
        _validate_shape(face_side_coordinates, width, height)

    if _np is not None:
        covered_array = _np.asarray(covered_mask, dtype=_np.bool_)
        main_array = _np.asarray(main_mask, dtype=_np.bool_)
        primary_region_array = _np.asarray(primary_region_mask, dtype=_np.bool_)
        mirrored_region_array = _np.asarray(mirrored_region_mask, dtype=_np.bool_)
        primary_valid = primary_region_array & covered_array
        mirrored_valid = mirrored_region_array & covered_array
        primary_indices = _np.flatnonzero(primary_valid).tolist()
        mirrored_indices = _np.flatnonzero(mirrored_valid).tolist()
        primary_ratio = float(main_array[primary_valid].mean()) if primary_indices else 0.0
        mirrored_ratio = float(main_array[mirrored_valid].mean()) if mirrored_indices else 0.0
        primary_candidate_count = int(_np.count_nonzero(
            _np.asarray(primary_patch_mask, dtype=_np.bool_) & covered_array
        ))
        mirrored_candidate_count = int(_np.count_nonzero(
            _np.asarray(mirrored_patch_mask, dtype=_np.bool_) & covered_array
        ))
        stable_margin = max(1.0, width * 0.05)
        columns = (_np.arange(pixel_count) % width).astype(_np.float32) + 0.5
        left_all_mask = covered_array & (
            columns < float(face_center_x) - stable_margin
        )
        right_all_mask = covered_array & (
            columns > float(face_center_x) + stable_margin
        )
        if face_side_coordinates is not None:
            sides = _np.asarray(face_side_coordinates, dtype=_np.float64)
            finite = _np.isfinite(sides)
            left_all_mask = covered_array & finite & (sides < -.05)
            right_all_mask = covered_array & finite & (sides > .05)
        region_free = ~(primary_region_array | mirrored_region_array)
        left_face_mask = left_all_mask & region_free
        right_face_mask = right_all_mask & region_free
        if _np.count_nonzero(left_face_mask) < _np.count_nonzero(left_all_mask) * 0.5:
            left_face_mask = left_all_mask
        if _np.count_nonzero(right_face_mask) < _np.count_nonzero(right_all_mask) * 0.5:
            right_face_mask = right_all_mask
        left_face_indices = _np.flatnonzero(left_face_mask).tolist()
        right_face_indices = _np.flatnonzero(right_face_mask).tolist()
        left_face_ratio = float(main_array[left_face_mask].mean()) if left_face_indices else 0.0
        right_face_ratio = float(main_array[right_face_mask].mean()) if right_face_indices else 0.0
        main_indices = _np.flatnonzero(main_array & covered_array).tolist()
    else:
        def region_indices(region_mask: Sequence[bool]) -> list[int]:
            return [
                index
                for index, enabled in enumerate(region_mask)
                if enabled and covered_mask[index]
            ]

        def lit_ratio(indices: Sequence[int]) -> float:
            if not indices:
                return 0.0
            return sum(bool(main_mask[index]) for index in indices) / len(indices)

        primary_indices = region_indices(primary_region_mask)
        mirrored_indices = region_indices(mirrored_region_mask)
        primary_ratio = lit_ratio(primary_indices)
        mirrored_ratio = lit_ratio(mirrored_indices)
        primary_candidate_count = sum(
            bool(primary_patch_mask[index]) and bool(covered_mask[index])
            for index in range(pixel_count)
        )
        mirrored_candidate_count = sum(
            bool(mirrored_patch_mask[index]) and bool(covered_mask[index])
            for index in range(pixel_count)
        )
        stable_margin = max(1.0, width * 0.05)
        left_face_all = [
            index
            for index, enabled in enumerate(covered_mask)
            if enabled and ((index % width) + 0.5) < float(face_center_x) - stable_margin
        ]
        right_face_all = [
            index
            for index, enabled in enumerate(covered_mask)
            if enabled and ((index % width) + 0.5) > float(face_center_x) + stable_margin
        ]
        if face_side_coordinates is not None:
            left_face_all = [i for i, enabled in enumerate(covered_mask)
                             if enabled and math.isfinite(face_side_coordinates[i]) and face_side_coordinates[i] < -.05]
            right_face_all = [i for i, enabled in enumerate(covered_mask)
                              if enabled and math.isfinite(face_side_coordinates[i]) and face_side_coordinates[i] > .05]
        left_face_indices = [
            index
            for index in left_face_all
            if not primary_region_mask[index] and not mirrored_region_mask[index]
        ]
        right_face_indices = [
            index
            for index in right_face_all
            if not primary_region_mask[index] and not mirrored_region_mask[index]
        ]
        if len(left_face_indices) < len(left_face_all) * 0.5:
            left_face_indices = left_face_all
        if len(right_face_indices) < len(right_face_all) * 0.5:
            right_face_indices = right_face_all
        left_face_ratio = lit_ratio(left_face_indices)
        right_face_ratio = lit_ratio(right_face_indices)
        main_indices = [
            index
            for index, enabled in enumerate(main_mask)
            if enabled and covered_mask[index]
        ]

    def hidden(reason: str) -> ShadowSidePatchSelection:
        return ShadowSidePatchSelection(
            empty,
            empty,
            "NONE",
            0.0,
            primary_ratio,
            mirrored_ratio,
            left_face_ratio,
            right_face_ratio,
            primary_candidate_count,
            mirrored_candidate_count,
            reason,
        )

    if not primary_indices:
        return hidden("NO_PRIMARY_REGION")
    if not main_indices:
        return hidden("NO_MAIN_LIGHT")
    if not left_face_indices or not right_face_indices:
        return hidden("INCOMPLETE_FACE_COVERAGE")

    primary_center_x = sum(
        (index % width) + 0.5 for index in primary_indices
    ) / len(primary_indices)
    primary_delta = primary_center_x - float(face_center_x)
    if face_side_coordinates is not None:
        finite_sides = [float(face_side_coordinates[i]) for i in primary_indices
                        if math.isfinite(face_side_coordinates[i])]
        primary_delta = sum(finite_sides)/len(finite_sides) if finite_sides else 0.
    if abs(primary_delta) <= 1e-6:
        return hidden("AMBIGUOUS_PRIMARY_SIDE")
    primary_side = 1.0 if primary_delta > 0.0 else -1.0

    global_evidence = left_face_ratio - right_face_ratio
    if abs(global_evidence) <= 0.02:
        return hidden("FRONTAL_LIGHT")

    shadow_side = 1.0 if global_evidence > 0.0 else -1.0
    if primary_side == shadow_side:
        use_primary = True
    elif mirrored_indices:
        use_primary = False
    else:
        return hidden("PRIMARY_ON_LIT_SIDE")

    visibility = _smoothstep(0.02, 0.30, abs(global_evidence))
    raw_patch = primary_patch_mask if use_primary else mirrored_patch_mask
    active_region = primary_region_mask if use_primary else mirrored_region_mask
    contribution = primary_contribution if use_primary else mirrored_contribution
    ridge = primary_ridge_influence if use_primary else mirrored_ridge_influence
    if contribution is not None and ridge is not None:
        selected = select_profile_guided_patch_component(
            raw_patch, contribution, ridge, width, height
        )
    else:
        selected = select_additive_patch_component(raw_patch, main_mask, width, height)
    if not any(selected):
        return hidden("NO_SHADOW_SIDE_CANDIDATE")

    return ShadowSidePatchSelection(
        selected,
        [bool(value) for value in active_region],
        "PRIMARY" if use_primary else "MIRRORED",
        visibility,
        primary_ratio,
        mirrored_ratio,
        left_face_ratio,
        right_face_ratio,
        primary_candidate_count,
        mirrored_candidate_count,
        "GLOBAL_SHADOW_SIDE",
    )


def _prune_detached_bridge_components(
    candidate_field: Sequence[float],
    hard_field: Sequence[float],
    hard_mask: Sequence[bool],
    width: int,
    height: int,
) -> tuple[list[float], list[bool]]:
    _validate_shape(candidate_field, width, height)
    _validate_shape(hard_field, width, height)
    _validate_shape(hard_mask, width, height)
    output_field = [float(value) for value in candidate_field]
    candidate_mask = [value <= 0.0 for value in output_field]
    for component in connected_components(candidate_mask, width, height):
        if any(hard_mask[index] for index in component):
            continue
        for index in component:
            output_field[index] = max(float(hard_field[index]), 1e-6)
            candidate_mask[index] = False
    return output_field, candidate_mask


def _largest_component_mask(mask: Sequence[bool], width: int, height: int) -> list[bool]:
    components = connected_components(mask, width, height)
    output = [False] * (width * height)
    if not components:
        return output
    for index in max(components, key=len):
        output[index] = True
    return output


def _boundary_indices(mask: Sequence[bool], width: int, height: int) -> list[int]:
    boundary = []
    for index, enabled in enumerate(mask):
        if not enabled:
            continue
        x = index % width
        y = index // width
        if x == 0 or x == width - 1 or y == 0 or y == height - 1:
            boundary.append(index)
            continue
        if not (mask[index - 1] and mask[index + 1] and mask[index - width] and mask[index + width]):
            boundary.append(index)
    return boundary


def _smoothstep(edge0: float, edge1: float, value: float) -> float:
    if edge1 <= edge0:
        return 1.0 if value >= edge1 else 0.0
    t = min(max((value - edge0) / (edge1 - edge0), 0.0), 1.0)
    return t * t * (3.0 - 2.0 * t)


def _smooth_min(a: float, b: float, softness: float) -> float:
    if softness <= 1e-8:
        return min(a, b)
    h = min(max(0.5 + 0.5 * (b - a) / softness, 0.0), 1.0)
    return b * (1.0 - h) + a * h - softness * h * (1.0 - h)


def _point_segment_distance(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    dx = bx - ax
    dy = by - ay
    length_squared = dx * dx + dy * dy
    if length_squared <= 1e-12:
        return math.hypot(px - ax, py - ay)
    t = min(max(((px - ax) * dx + (py - ay) * dy) / length_squared, 0.0), 1.0)
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def _nearest_boundary_pair(
    main_mask: Sequence[bool],
    patch_mask: Sequence[bool],
    width: int,
    height: int,
    curve_bbox: tuple[int, int, int, int],
    face_center_x: float,
    main_field: Sequence[float] | None = None,
) -> tuple[tuple[float, float], tuple[float, float]] | None:
    main_boundary = _boundary_indices(main_mask, width, height)
    patch_boundary = _boundary_indices(patch_mask, width, height)
    if not main_boundary or not patch_boundary:
        return None

    x0, _y0, x1, _y1 = curve_bbox
    patch_center = (x0 + x1 - 1) * 0.5
    toward_left = face_center_x <= patch_center
    side_limit = x0 + 1 if toward_left else x1 - 2
    side_boundary = [
        index for index in patch_boundary
        if ((index % width) <= side_limit if toward_left else (index % width) >= side_limit)
    ]
    if side_boundary:
        patch_boundary = side_boundary

    if main_field is None:
        main_field = signed_distance_field(main_mask, width, height)
    patch_index = min(patch_boundary, key=lambda index: main_field[index])
    px = patch_index % width
    py = patch_index // width
    main_index = min(
        main_boundary,
        key=lambda index: (index % width - px) ** 2 + (index // width - py) ** 2,
    )
    return (
        (float(main_index % width), float(main_index // width)),
        (float(px), float(py)),
    )


def _shares_component_with_main(
    candidate_mask: Sequence[bool],
    main_mask: Sequence[bool],
    patch_mask: Sequence[bool],
    width: int,
    height: int,
) -> bool:
    for component in connected_components(candidate_mask, width, height):
        has_main = any(main_mask[index] for index in component)
        has_patch = any(patch_mask[index] for index in component)
        if has_main and has_patch:
            return True
    return False


def _facing_boundary_mask(
    mask,
    width,
    height,
    toward_right,
    minimum_x=None,
    maximum_x=None,
):
    boundary_indices = set(_boundary_indices(mask, width, height))
    facing = [False] * (width * height)
    for y in range(height):
        offset = y * width
        xs = [x for x in range(width) if offset + x in boundary_indices]
        if minimum_x is not None:
            xs = [x for x in xs if x >= minimum_x]
        if maximum_x is not None:
            xs = [x for x in xs if x <= maximum_x]
        if xs:
            x = max(xs) if toward_right else min(xs)
            facing[offset + x] = True
    return facing


def _bilateral_facing_corridor(main_mask, patch_mask, width, height, curve_bbox, face_center_x, tolerance):
    x0, _y0, x1, _y1 = curve_bbox
    patch_center = (x0 + x1 - 1) * 0.5
    main_is_left = face_center_x <= patch_center
    patch_boundary = _boundary_indices(patch_mask, width, height)
    if not patch_boundary:
        empty = [False] * (width * height)
        return empty, empty, empty
    patch_xs = [index % width for index in patch_boundary]
    if main_is_left:
        main_facing = _facing_boundary_mask(
            main_mask,
            width,
            height,
            toward_right=True,
            maximum_x=min(patch_xs) - 1,
        )
    else:
        main_facing = _facing_boundary_mask(
            main_mask,
            width,
            height,
            toward_right=False,
            minimum_x=max(patch_xs) + 1,
        )
    patch_facing = _facing_boundary_mask(patch_mask, width, height, toward_right=not main_is_left)
    main_distances, nearest_main = _distance_and_nearest_feature(main_facing, width, height)
    patch_distances, nearest_patch = _distance_and_nearest_feature(patch_facing, width, height)
    corridor = [False] * (width * height)
    for index in range(width * height):
        main_index = nearest_main[index]
        patch_index = nearest_patch[index]
        if main_index < 0 or patch_index < 0:
            continue
        main_x = main_index % width
        main_y = main_index // width
        patch_x = patch_index % width
        patch_y = patch_index // width
        if (main_is_left and main_x >= patch_x) or (not main_is_left and patch_x >= main_x):
            continue
        x = index % width
        y = index // width
        delta_x = patch_x - main_x
        delta_y = patch_y - main_y
        separation_squared = delta_x * delta_x + delta_y * delta_y
        if separation_squared <= 1e-8:
            continue
        projection = ((x - main_x) * delta_x + (y - main_y) * delta_y) / separation_squared
        if projection < 0.0 or projection > 1.0:
            continue
        separation = math.sqrt(separation_squared)
        if main_distances[index] + patch_distances[index] <= separation + tolerance:
            corridor[index] = True
    return main_facing, patch_facing, corridor


def build_directional_sdf_union(
    main_mask: Sequence[bool],
    patch_mask: Sequence[bool],
    width: int,
    height: int,
    curve_bbox: tuple[int, int, int, int],
    settings: SDFUnionSettings,
) -> SDFUnionResult:
    _validate_shape(main_mask, width, height)
    _validate_shape(patch_mask, width, height)
    main = [bool(value) for value in main_mask]
    cleaned_patch = _largest_component_mask(patch_mask, width, height)
    hard_mask = [base or patch for base, patch in zip(main, cleaned_patch)]
    main_field = signed_distance_field(main, width, height)
    patch_field = signed_distance_field(cleaned_patch, width, height)
    hard_field = [min(base, patch) for base, patch in zip(main_field, patch_field)]

    x0, y0, x1, y1 = curve_bbox
    curve_span = max(1.0, float(max(x1 - x0, y1 - y0)))
    radius = max(0.0, settings.attach_radius_ratio) * curve_span
    union_softness = max(0.0, settings.union_softness_ratio) * curve_span
    main_facing, patch_facing, facing_corridor = _bilateral_facing_corridor(
        main,
        cleaned_patch,
        width,
        height,
        curve_bbox,
        settings.face_center_x,
        max(1.0, union_softness),
    )

    facing_boundary_mask = [left or right for left, right in zip(main_facing, patch_facing)]

    candidate_field = list(hard_field)
    if radius > 1e-8:
        for index, in_corridor in enumerate(facing_corridor):
            if in_corridor:
                expanded_main = main_field[index] - radius
                expanded_patch = patch_field[index] - radius
                candidate_field[index] = min(
                    hard_field[index],
                    _smooth_min(expanded_main, expanded_patch, union_softness),
                )

    candidate_field, candidate_mask = _prune_detached_bridge_components(
        candidate_field, hard_field, hard_mask, width, height
    )
    patch_exists = any(cleaned_patch)
    connected = patch_exists and any(main) and _shares_component_with_main(
        candidate_mask, main, cleaned_patch, width, height
    )
    display_field = candidate_field
    display_mask = candidate_mask
    patch_visible = patch_exists
    component_count = connected_component_count(display_mask, width, height)
    valid = component_count <= max(2, connected_component_count(main, width, height) + 1)
    warning = "" if valid else "SDF union produced an unexpected third lit component."

    bridge_pixels = sum(
        1 for candidate, hard in zip(candidate_mask, hard_mask) if candidate and not hard
    )
    return SDFUnionResult(
        display_field=display_field,
        candidate_field=candidate_field,
        hard_union_field=hard_field,
        display_mask=display_mask,
        candidate_mask=candidate_mask,
        cleaned_patch_mask=cleaned_patch,
        valid=valid,
        patch_visible=patch_visible,
        component_count=component_count,
        bridge_pixel_count=bridge_pixels,
        attach_radius_pixels=radius,
        warning=warning,
        main_mask=main,
        facing_boundary_mask=facing_boundary_mask,
    )


def _upsample_mask(mask, width, height, scale):
    return [
        bool(mask[(y // scale) * width + (x // scale)])
        for y in range(height * scale)
        for x in range(width * scale)
    ]


def _downsample_field(field, width, height, scale):
    high_width = width * scale
    inverse_area = 1.0 / float(scale * scale)
    return [
        sum(
            field[(y * scale + offset_y) * high_width + x * scale + offset_x]
            for offset_y in range(scale)
            for offset_x in range(scale)
        ) * inverse_area / scale
        for y in range(height)
        for x in range(width)
    ]


def _downsample_mask(mask, width, height, scale):
    high_width = width * scale
    return [
        any(
            mask[(y * scale + offset_y) * high_width + x * scale + offset_x]
            for offset_y in range(scale)
            for offset_x in range(scale)
        )
        for y in range(height)
        for x in range(width)
    ]


def _upsample_field_nearest(field, width, height, scale):
    return [
        float(field[(y // scale) * width + (x // scale)]) * scale
        for y in range(height * scale)
        for x in range(width * scale)
    ]


def build_downsampled_directional_sdf_union(
    main_mask: Sequence[bool],
    patch_mask: Sequence[bool],
    width: int,
    height: int,
    curve_bbox: tuple[int, int, int, int],
    settings: SDFUnionSettings,
    scale: int = 2,
) -> SDFUnionResult:
    _validate_shape(main_mask, width, height)
    _validate_shape(patch_mask, width, height)
    scale = max(1, int(scale))
    while scale > 1 and (width % scale != 0 or height % scale != 0):
        scale -= 1
    if scale == 1:
        return build_directional_sdf_union(
            main_mask, patch_mask, width, height, curve_bbox, settings
        )

    low_width = width // scale
    low_height = height // scale
    x0, y0, x1, y1 = curve_bbox
    low_bbox = (
        max(0, x0 // scale),
        max(0, y0 // scale),
        min(low_width, int(math.ceil(x1 / scale))),
        min(low_height, int(math.ceil(y1 / scale))),
    )
    source_span = max(1.0, float(max(x1 - x0, y1 - y0)))
    low_span = max(1.0, float(max(low_bbox[2] - low_bbox[0], low_bbox[3] - low_bbox[1])))
    ratio_scale = source_span / (scale * low_span)
    low_settings = SDFUnionSettings(
        attach_radius_ratio=settings.attach_radius_ratio * ratio_scale,
        union_softness_ratio=settings.union_softness_ratio * ratio_scale,
        edge_softness_pixels=settings.edge_softness_pixels / scale,
        face_center_x=settings.face_center_x / scale,
    )
    low_result = build_directional_sdf_union(
        _downsample_mask(main_mask, low_width, low_height, scale),
        _downsample_mask(patch_mask, low_width, low_height, scale),
        low_width,
        low_height,
        low_bbox,
        low_settings,
    )

    display_field = _upsample_field_nearest(
        low_result.display_field, low_width, low_height, scale
    )
    candidate_field = _upsample_field_nearest(
        low_result.candidate_field, low_width, low_height, scale
    )
    hard_field = _upsample_field_nearest(
        low_result.hard_union_field, low_width, low_height, scale
    )
    main = [bool(value) for value in main_mask]
    for index, enabled in enumerate(main):
        if enabled:
            display_field[index] = min(display_field[index], -0.5)
            candidate_field[index] = min(candidate_field[index], -0.5)
            hard_field[index] = min(hard_field[index], -0.5)

    display_mask = [value <= 0.0 for value in display_field]
    candidate_mask = [value <= 0.0 for value in candidate_field]
    cleaned_patch = _upsample_mask(
        low_result.cleaned_patch_mask, low_width, low_height, scale
    )
    facing_boundary = _upsample_mask(
        low_result.facing_boundary_mask or [False] * (low_width * low_height),
        low_width,
        low_height,
        scale,
    )
    hard_mask = [base or patch for base, patch in zip(main, cleaned_patch)]
    component_count = connected_component_count(display_mask, width, height)
    valid = component_count <= max(2, connected_component_count(main, width, height) + 1)
    warning = "" if valid else "SDF union produced an unexpected third lit component."
    return SDFUnionResult(
        display_field=display_field,
        candidate_field=candidate_field,
        hard_union_field=hard_field,
        display_mask=display_mask,
        candidate_mask=candidate_mask,
        cleaned_patch_mask=cleaned_patch,
        valid=valid,
        patch_visible=any(cleaned_patch),
        component_count=component_count,
        bridge_pixel_count=sum(
            1 for candidate, hard in zip(candidate_mask, hard_mask) if candidate and not hard
        ),
        attach_radius_pixels=low_result.attach_radius_pixels * scale,
        warning=warning,
        main_mask=main,
        facing_boundary_mask=facing_boundary,
    )


def build_supersampled_directional_sdf_union(
    main_mask: Sequence[bool],
    patch_mask: Sequence[bool],
    width: int,
    height: int,
    curve_bbox: tuple[int, int, int, int],
    settings: SDFUnionSettings,
    scale: int = 2,
) -> SDFUnionResult:
    scale = max(1, int(scale))
    if scale == 1:
        return build_directional_sdf_union(
            main_mask, patch_mask, width, height, curve_bbox, settings
        )

    high_width = width * scale
    high_height = height * scale
    high_bbox = tuple(int(value) * scale for value in curve_bbox)
    high_settings = SDFUnionSettings(
        attach_radius_ratio=settings.attach_radius_ratio,
        union_softness_ratio=settings.union_softness_ratio,
        edge_softness_pixels=settings.edge_softness_pixels * scale,
        face_center_x=settings.face_center_x * scale,
    )
    high_result = build_directional_sdf_union(
        _upsample_mask(main_mask, width, height, scale),
        _upsample_mask(patch_mask, width, height, scale),
        high_width,
        high_height,
        high_bbox,
        high_settings,
    )

    display_field = _downsample_field(high_result.display_field, width, height, scale)
    candidate_field = _downsample_field(high_result.candidate_field, width, height, scale)
    hard_field = _downsample_field(high_result.hard_union_field, width, height, scale)
    display_mask = [value <= 0.0 for value in display_field]
    candidate_mask = [value <= 0.0 for value in candidate_field]
    cleaned_patch = _downsample_mask(high_result.cleaned_patch_mask, width, height, scale)
    facing_boundary = _downsample_mask(
        high_result.facing_boundary_mask or [False] * (high_width * high_height),
        width,
        height,
        scale,
    )
    main = [bool(value) for value in main_mask]
    hard_mask = [base or patch for base, patch in zip(main, cleaned_patch)]
    component_count = connected_component_count(display_mask, width, height)
    valid = component_count <= max(2, connected_component_count(main, width, height) + 1)
    warning = "" if valid else "SDF union produced an unexpected third lit component."
    return SDFUnionResult(
        display_field=display_field,
        candidate_field=candidate_field,
        hard_union_field=hard_field,
        display_mask=display_mask,
        candidate_mask=candidate_mask,
        cleaned_patch_mask=cleaned_patch,
        valid=valid,
        patch_visible=any(cleaned_patch),
        component_count=component_count,
        bridge_pixel_count=sum(
            1 for candidate, hard in zip(candidate_mask, hard_mask) if candidate and not hard
        ),
        attach_radius_pixels=high_result.attach_radius_pixels / scale,
        warning=warning,
        main_mask=main,
        facing_boundary_mask=facing_boundary,
    )


@dataclass(frozen=True)
class GeodesicUnionSettings:
    attach_radius: float = 0.0
    attach_strength: float = 1.0
    union_softness: float = 0.0


@dataclass(frozen=True)
class GeodesicUnionResult:
    display_mask: tuple[bool, ...]
    selected_patch_mask: tuple[bool, ...]
    connection_path: tuple[int, ...]
    main_growth_mask: tuple[bool, ...]
    patch_growth_mask: tuple[bool, ...]
    facing_boundary_mask: tuple[bool, ...]
    component_count: int
    rembrandt_component_count: int
    main_growth_node_count: int
    patch_growth_node_count: int
    remaining_gap_distance: float
    main_component_count: int
    total_path_distance: float
    corridor_mask: tuple[bool, ...] | None = None
    corridor_node_count: int = 0
    main_growth_distance: float = 0.0
    patch_growth_distance: float = 0.0
    corridor_channel_count: int = 0
    continuous_field: tuple[float, ...] = ()
    geometric_gap_distance: float = INF
    capture_weight: float = 0.0
    upper_band_active: bool = False
    lower_band_active: bool = False


def _graph_components(mask, adjacency):
    remaining = {index for index, enabled in enumerate(mask) if enabled}
    components = []
    while remaining:
        seed = remaining.pop()
        component = [seed]
        stack = [seed]
        while stack:
            current = stack.pop()
            for neighbor in adjacency[current]:
                neighbor = int(neighbor)
                if neighbor in remaining:
                    remaining.remove(neighbor)
                    component.append(neighbor)
                    stack.append(neighbor)
        components.append(component)
    return components


def _largest_graph_component_mask(mask, adjacency):
    components = _graph_components(mask, adjacency)
    output = [False] * len(mask)
    if components:
        for index in max(components, key=len):
            output[index] = True
    return output


def _retain_growth_connected_to_source(growth_mask, source_mask, adjacency):
    reachable = [False] * len(growth_mask)
    visited = {index for index, enabled in enumerate(source_mask) if enabled}
    stack = list(visited)
    while stack:
        current = stack.pop()
        for neighbor in adjacency[current]:
            neighbor = int(neighbor)
            if neighbor in visited or not growth_mask[neighbor]:
                continue
            visited.add(neighbor)
            reachable[neighbor] = True
            stack.append(neighbor)
    return reachable


def _graph_boundary(mask, adjacency):
    return [
        index
        for index, enabled in enumerate(mask)
        if enabled and any(not mask[int(neighbor)] for neighbor in adjacency[index])
    ]


def _guide_path_cost_scale(weight):
    value = max(0.0, min(1.0, float(weight)))
    if value <= 1.0e-12:
        return INF
    if value < 0.5:
        normalized = value / 0.5
        return 1.0 + (1.0 - normalized) * 3.0
    encouraged = (value - 0.5) / 0.5
    return 1.0 / (1.0 + encouraged)


_GRAPH_EDGE_LENGTH_CACHE = {}
_GRAPH_EDGE_LENGTH_CACHE_LIMIT = 8


def _graph_edge_distance(positions, left, right):
    return math.sqrt(sum(
        (float(positions[left][axis]) - float(positions[right][axis])) ** 2
        for axis in range(3)
    ))


def _graph_edge_lengths(graph):
    key = id(graph)
    cached = _GRAPH_EDGE_LENGTH_CACHE.get(key)
    if cached is not None and cached[0] is graph:
        return cached[1]
    lengths = tuple(
        tuple(
            _graph_edge_distance(graph.positions, left, int(right))
            for right in neighbors
        )
        for left, neighbors in enumerate(graph.adjacency)
    )
    edges = tuple(
        (left, int(right), lengths[left][offset])
        for left, neighbors in enumerate(graph.adjacency)
        for offset, right in enumerate(neighbors)
        if int(right) > left
    )
    _GRAPH_EDGE_LENGTH_CACHE[key] = (graph, lengths, edges)
    while len(_GRAPH_EDGE_LENGTH_CACHE) > _GRAPH_EDGE_LENGTH_CACHE_LIMIT:
        _GRAPH_EDGE_LENGTH_CACHE.pop(next(iter(_GRAPH_EDGE_LENGTH_CACHE)))
    return lengths


def _graph_edges(graph):
    _graph_edge_lengths(graph)
    return _GRAPH_EDGE_LENGTH_CACHE[id(graph)][2]


def prepare_surface_graph_cache(graph):
    _graph_edge_lengths(graph)


def _multi_source_graph_distances(graph, sources, node_costs, *, targets=None):
    count = len(graph.positions)
    distances = [INF] * count
    previous = [-1] * count
    edge_lengths = _graph_edge_lengths(graph)
    remaining = None if targets is None else {
        int(index)
        for index in targets
        if 0 <= int(index) < count and math.isfinite(node_costs[int(index)])
    }
    queue = []
    for source in sources:
        source = int(source)
        if 0 <= source < count and math.isfinite(node_costs[source]):
            distances[source] = 0.0
            heapq.heappush(queue, (0.0, source))
    while queue:
        distance, current = heapq.heappop(queue)
        if distance != distances[current]:
            continue
        if remaining is not None and current in remaining:
            remaining.remove(current)
            if not remaining:
                break
        for offset, neighbor in enumerate(graph.adjacency[current]):
            neighbor = int(neighbor)
            if not math.isfinite(node_costs[neighbor]):
                continue
            edge = max(1.0e-8, edge_lengths[current][offset])
            scale = 0.5 * (node_costs[current] + node_costs[neighbor])
            candidate = distance + edge * scale
            if candidate + 1.0e-12 >= distances[neighbor]:
                continue
            distances[neighbor] = candidate
            previous[neighbor] = current
            heapq.heappush(queue, (candidate, neighbor))
    return distances, previous


def _path_from_previous(previous, sources, goal):
    source_set = set(int(index) for index in sources)
    path = []
    current = int(goal)
    while current >= 0:
        path.append(current)
        if current in source_set:
            break
        current = int(previous[current])
    if not path or path[-1] not in source_set:
        return ()
    path.reverse()
    return tuple(path)


def _shortest_boundary_path(graph, main_boundary, patch_boundary, node_costs):
    distances, previous = _multi_source_graph_distances(graph, main_boundary, node_costs)
    reachable = [index for index in patch_boundary if math.isfinite(distances[index])]
    if not reachable:
        return (), INF
    goal = min(reachable, key=lambda index: distances[index])
    path = _path_from_previous(previous, main_boundary, goal)
    if not path:
        return (), INF
    return path, float(distances[goal])


def _path_cumulative_distances(graph, path, node_costs):
    forward = [0.0] * len(path)
    for index in range(1, len(path)):
        left = path[index - 1]
        right = path[index]
        edge = max(1.0e-8, _graph_edge_distance(graph.positions, left, right))
        forward[index] = forward[index - 1] + edge * 0.5 * (
            node_costs[left] + node_costs[right]
        )
    total = forward[-1] if forward else 0.0
    backward = [total - value for value in forward]
    return forward, backward, total


def _expand_graph_mask(mask, graph, maximum_distance, node_costs, allowed_mask=None):
    maximum = max(0.0, float(maximum_distance))
    if maximum <= 1.0e-12:
        return list(mask)
    sources = [index for index, enabled in enumerate(mask) if enabled]
    distances, _previous = _multi_source_graph_distances(graph, sources, node_costs)
    return [
        bool(enabled)
        or (distance <= maximum and (allowed_mask is None or bool(allowed_mask[index])))
        for index, (enabled, distance) in enumerate(zip(mask, distances))
    ]


def _typical_graph_step(graph, node_costs):
    steps = []
    for left, right, distance in _graph_edges(graph):
        if not math.isfinite(node_costs[left]) or not math.isfinite(node_costs[right]):
            continue
        scale = 0.5 * (node_costs[left] + node_costs[right])
        step = distance * scale
        if math.isfinite(step) and step > 1.0e-12:
            steps.append(step)
    if not steps:
        return 1.0
    steps.sort()
    middle = len(steps) // 2
    if len(steps) % 2:
        return steps[middle]
    return 0.5 * (steps[middle - 1] + steps[middle])


def _boundary_band_data(
    graph,
    main_mask,
    patch_mask,
    main_boundary,
    patch_boundary,
    node_costs,
    softness,
):
    count = len(graph.positions)
    empty = [False] * count
    infinite_distances = [INF] * count
    if not main_boundary or not patch_boundary:
        return (
            empty,
            empty,
            empty,
            (),
            INF,
            infinite_distances,
            infinite_distances,
            0,
        )

    main_boundary_set = set(main_boundary)
    patch_boundary_set = set(patch_boundary)
    gap_costs = list(node_costs)
    for index in range(count):
        if (
            (main_mask[index] and index not in main_boundary_set)
            or (patch_mask[index] and index not in patch_boundary_set)
        ):
            gap_costs[index] = INF

    all_main_distances, all_main_previous = _multi_source_graph_distances(
        graph, main_boundary, gap_costs, targets=patch_boundary
    )
    all_patch_distances, _ = _multi_source_graph_distances(
        graph, patch_boundary, gap_costs, targets=main_boundary
    )
    reachable_patch = [
        index for index in patch_boundary if math.isfinite(all_main_distances[index])
    ]
    if not reachable_patch:
        return (
            empty,
            empty,
            empty,
            (),
            INF,
            infinite_distances,
            infinite_distances,
            0,
        )

    minimum_distance = min(all_main_distances[index] for index in reachable_patch)
    graph_step = _typical_graph_step(graph, gap_costs)
    boundary_slack = max(graph_step * 1.5, max(0.0, float(softness)))
    main_facing_indices = [
        index
        for index in main_boundary
        if all_patch_distances[index] <= minimum_distance + boundary_slack
    ]
    patch_facing_indices = [
        index
        for index in patch_boundary
        if all_main_distances[index] <= minimum_distance + boundary_slack
    ]
    if not main_facing_indices or not patch_facing_indices:
        return (
            empty,
            empty,
            empty,
            (),
            INF,
            infinite_distances,
            infinite_distances,
            0,
        )

    main_distances, _ = _multi_source_graph_distances(
        graph, main_facing_indices, gap_costs
    )
    patch_distances, _ = _multi_source_graph_distances(
        graph, patch_facing_indices, gap_costs
    )
    reachable_facing_patch = [
        index
        for index in patch_facing_indices
        if math.isfinite(main_distances[index])
    ]
    if not reachable_facing_patch:
        return (
            empty,
            empty,
            empty,
            (),
            INF,
            infinite_distances,
            infinite_distances,
            0,
        )

    path_distance = min(main_distances[index] for index in reachable_facing_patch)
    corridor_slack = max(graph_step * 2.0, max(0.0, float(softness)) * 2.0)
    corridor = [
        math.isfinite(main_distances[index])
        and math.isfinite(patch_distances[index])
        and main_distances[index] + patch_distances[index]
        <= path_distance + corridor_slack + 1.0e-12
        for index in range(count)
    ]
    main_facing = [False] * count
    patch_facing = [False] * count
    for index in main_facing_indices:
        main_facing[index] = True
        corridor[index] = True
    for index in patch_facing_indices:
        patch_facing[index] = True
        corridor[index] = True

    corridor_costs = [
        gap_costs[index] if corridor[index] else INF
        for index in range(count)
    ]
    corridor_main_distances, corridor_previous = _multi_source_graph_distances(
        graph, main_facing_indices, corridor_costs
    )
    corridor_patch_distances, _ = _multi_source_graph_distances(
        graph, patch_facing_indices, corridor_costs
    )
    reachable_corridor_patch = [
        index
        for index in patch_facing_indices
        if math.isfinite(corridor_main_distances[index])
    ]
    path = ()
    if reachable_corridor_patch:
        goal = min(
            reachable_corridor_patch,
            key=lambda index: corridor_main_distances[index],
        )
        path = _path_from_previous(corridor_previous, main_facing_indices, goal)
        if path:
            path_distance = float(corridor_main_distances[goal])

    channel_count = 1 if path else 0
    local_minima = []
    for index in reachable_patch:
        neighbors = [
            int(neighbor)
            for neighbor in graph.adjacency[index]
            if int(neighbor) in patch_boundary_set
            and math.isfinite(all_main_distances[int(neighbor)])
        ]
        if not neighbors or all(
            all_main_distances[index] <= all_main_distances[neighbor] + 1.0e-12
            for neighbor in neighbors
        ):
            local_minima.append(index)

    secondary_limit = minimum_distance + max(
        graph_step * 24.0,
        max(0.0, float(softness)) * 8.0,
    )
    separation_distance = max(
        graph_step * 4.0,
        max(0.0, float(softness)) * 3.0,
    )
    route_width = max(
        graph_step * 2.0,
        max(0.0, float(softness)) * 2.0,
    )
    finite_gap = [math.isfinite(cost) for cost in gap_costs]
    for candidate in sorted(local_minima, key=lambda index: all_main_distances[index]):
        if channel_count >= 3 or all_main_distances[candidate] > secondary_limit:
            break
        if corridor[candidate]:
            continue
        existing_sources = [index for index, enabled in enumerate(corridor) if enabled]
        separation, _ = _multi_source_graph_distances(
            graph,
            existing_sources,
            gap_costs,
            targets=(candidate,),
        )
        if separation[candidate] < separation_distance:
            continue
        secondary_path = _path_from_previous(
            all_main_previous,
            main_boundary,
            candidate,
        )
        if not secondary_path:
            continue
        route_seed = [False] * count
        for index in secondary_path:
            route_seed[index] = True
        route_mask = _expand_graph_mask(
            route_seed,
            graph,
            route_width,
            gap_costs,
            allowed_mask=finite_gap,
        )
        route_main = [index for index in main_boundary if route_mask[index]]
        route_patch = [index for index in patch_boundary if route_mask[index]]
        if not route_main or not route_patch:
            continue
        route_costs = [
            gap_costs[index] if route_mask[index] else INF
            for index in range(count)
        ]
        route_main_distances, _ = _multi_source_graph_distances(
            graph,
            route_main,
            route_costs,
        )
        route_patch_distances, _ = _multi_source_graph_distances(
            graph,
            route_patch,
            route_costs,
        )
        for index in range(count):
            if not route_mask[index]:
                continue
            corridor[index] = True
            corridor_main_distances[index] = min(
                corridor_main_distances[index],
                route_main_distances[index],
            )
            corridor_patch_distances[index] = min(
                corridor_patch_distances[index],
                route_patch_distances[index],
            )
        for index in route_main:
            main_facing[index] = True
        for index in route_patch:
            patch_facing[index] = True
        channel_count += 1

    return (
        main_facing,
        patch_facing,
        corridor,
        path,
        path_distance,
        corridor_main_distances,
        corridor_patch_distances,
        channel_count,
    )


def build_geodesic_sdf_union(
    *,
    main_mask,
    patch_mask,
    graph,
    guide_weights,
    settings,
    structural_costs=None,
    node_costs=None,
    compute_components=True,
):
    count = len(graph.positions)
    if not (
        len(main_mask) == count
        and len(patch_mask) == count
        and len(guide_weights) == count
        and len(graph.adjacency) == count
    ):
        raise ValueError("Geodesic union inputs must match the surface graph")
    if structural_costs is None:
        structural_costs = (1.0,) * count
    if len(structural_costs) != count:
        raise ValueError("Structural cost count does not match the surface graph")

    if node_costs is None:
        blocked = set(getattr(graph, "blocked_vertices", ()))
        computed_node_costs = []
        for index, (weight, structure_cost) in enumerate(zip(guide_weights, structural_costs)):
            structure_cost = float(structure_cost)
            scale = _guide_path_cost_scale(weight)
            if index in blocked or structure_cost <= 0.0 or not math.isfinite(structure_cost):
                scale = INF
            elif math.isfinite(scale):
                scale *= max(0.05, structure_cost)
            computed_node_costs.append(scale)
        node_costs = computed_node_costs
    elif len(node_costs) != count:
        raise ValueError("Precomputed node cost count does not match the surface graph")

    full_main = [bool(value) for value in main_mask]
    selected_patch = [bool(value) for value in patch_mask]
    main = [enabled and math.isfinite(node_costs[index]) for index, enabled in enumerate(full_main)]
    path_patch = [
        enabled and math.isfinite(node_costs[index])
        for index, enabled in enumerate(selected_patch)
    ]
    main_boundary = _graph_boundary(main, graph.adjacency) or [
        index for index, enabled in enumerate(main) if enabled
    ]
    patch_boundary = _graph_boundary(path_patch, graph.adjacency) or [
        index for index, enabled in enumerate(path_patch) if enabled
    ]
    (
        main_facing,
        patch_facing,
        corridor,
        path,
        path_distance,
        main_distances,
        patch_distances,
        corridor_channel_count,
    ) = _boundary_band_data(
        graph,
        main,
        path_patch,
        main_boundary,
        patch_boundary,
        node_costs,
        settings.union_softness,
    )
    main_growth = [False] * count
    patch_growth = [False] * count
    radius = max(0.0, float(settings.attach_radius))
    if radius > 1.0e-12 and path:
        for index in range(count):
            if (
                corridor[index]
                and not full_main[index]
                and not selected_patch[index]
            ):
                main_growth[index] = main_distances[index] <= radius + 1.0e-12
                patch_growth[index] = patch_distances[index] <= radius + 1.0e-12

    display = [
        full_main[index]
        or selected_patch[index]
        or main_growth[index]
        or patch_growth[index]
        for index in range(count)
    ]
    if compute_components:
        component_count = len(_graph_components(display, graph.adjacency))
        main_component_count = len(_graph_components(full_main, graph.adjacency))
        rembrandt_component_count = len(_graph_components(selected_patch, graph.adjacency))
    else:
        component_count = 0
        main_component_count = 0
        rembrandt_component_count = 0
    facing = [left or right for left, right in zip(main_facing, patch_facing)]
    return GeodesicUnionResult(
        display_mask=tuple(display),
        selected_patch_mask=tuple(selected_patch),
        connection_path=tuple(path),
        main_growth_mask=tuple(main_growth),
        patch_growth_mask=tuple(patch_growth),
        facing_boundary_mask=tuple(facing),
        component_count=component_count,
        main_component_count=main_component_count,
        rembrandt_component_count=rembrandt_component_count,
        main_growth_node_count=sum(main_growth),
        patch_growth_node_count=sum(patch_growth),
        remaining_gap_distance=max(
            0.0,
            (float(path_distance) if math.isfinite(path_distance) else INF) - 2.0 * radius,
        ),
        total_path_distance=float(path_distance),
        corridor_mask=tuple(corridor),
        corridor_node_count=sum(corridor),
        main_growth_distance=(
            min(radius, float(path_distance))
            if path and math.isfinite(path_distance)
            else 0.0
        ),
        patch_growth_distance=(
            min(radius, float(path_distance))
            if path and math.isfinite(path_distance)
            else 0.0
        ),
        corridor_channel_count=int(corridor_channel_count),
    )


def _smootherstep01(value):
    value = max(0.0, min(1.0, float(value)))
    return value * value * value * (value * (value * 6.0 - 15.0) + 10.0)


def _median(values, default=0.0):
    values = sorted(float(value) for value in values if math.isfinite(float(value)))
    if not values:
        return float(default)
    middle = len(values) // 2
    if len(values) % 2:
        return values[middle]
    return 0.5 * (values[middle - 1] + values[middle])


def _surface_signed_distance(mask, graph, finite_costs):
    lit = [
        index
        for index, enabled in enumerate(mask)
        if enabled and math.isfinite(finite_costs[index])
    ]
    dark = [
        index
        for index, enabled in enumerate(mask)
        if not enabled and math.isfinite(finite_costs[index])
    ]
    if not lit:
        return tuple(1.0 for _ in mask)
    if not dark:
        return tuple(-1.0 for _ in mask)
    distance_to_lit, _ = _multi_source_graph_distances(graph, lit, finite_costs)
    distance_to_dark, _ = _multi_source_graph_distances(graph, dark, finite_costs)
    finite_values = [
        value
        for value in distance_to_lit + distance_to_dark
        if math.isfinite(value)
    ]
    fallback = max(finite_values, default=1.0) + 1.0
    return tuple(
        -float(distance_to_dark[index])
        if enabled and math.isfinite(distance_to_dark[index])
        else -fallback
        if enabled
        else float(distance_to_lit[index])
        if math.isfinite(distance_to_lit[index])
        else fallback
        for index, enabled in enumerate(mask)
    )


def _capture_transverse_axis(graph, main_boundary, patch_boundary):
    main_center = tuple(
        sum(float(graph.positions[index][axis]) for index in main_boundary)
        / max(1, len(main_boundary))
        for axis in range(3)
    )
    patch_center = tuple(
        sum(float(graph.positions[index][axis]) for index in patch_boundary)
        / max(1, len(patch_boundary))
        for axis in range(3)
    )
    separation_axis = max(
        range(3),
        key=lambda axis: abs(patch_center[axis] - main_center[axis]),
    )
    indices = tuple(main_boundary) + tuple(patch_boundary)
    spans = []
    for axis in range(3):
        values = [float(graph.positions[index][axis]) for index in indices]
        spans.append(max(values, default=0.0) - min(values, default=0.0))
    candidates = [axis for axis in range(3) if axis != separation_axis]
    return max(candidates, key=lambda axis: spans[axis]) if candidates else 1


def build_bilateral_capture_union(
    *,
    main_mask,
    patch_mask,
    graph,
    guide_weights,
    settings,
    structural_costs=None,
    node_costs=None,
    compute_components=True,
    compute_continuous_field=True,
):
    count = len(graph.positions)
    if not (
        len(main_mask) == count
        and len(patch_mask) == count
        and len(guide_weights) == count
        and len(graph.adjacency) == count
    ):
        raise ValueError("Bilateral capture inputs must match the surface graph")
    if structural_costs is None:
        structural_costs = (1.0,) * count
    if len(structural_costs) != count:
        raise ValueError("Structural cost count does not match the surface graph")

    blocked = set(getattr(graph, "blocked_vertices", ()))
    if node_costs is None:
        weighted_costs = []
        for index, (weight, structure_cost) in enumerate(
            zip(guide_weights, structural_costs)
        ):
            structure_cost = float(structure_cost)
            guide_scale = _guide_path_cost_scale(weight)
            if (
                index in blocked
                or structure_cost <= 0.0
                or not math.isfinite(structure_cost)
                or not math.isfinite(guide_scale)
            ):
                weighted_costs.append(INF)
            else:
                weighted_costs.append(max(0.05, structure_cost) * guide_scale)
        node_costs = weighted_costs
    elif len(node_costs) != count:
        raise ValueError("Precomputed node cost count does not match the surface graph")
    else:
        node_costs = [float(value) for value in node_costs]

    finite_nodes = [
        index not in blocked and math.isfinite(float(node_costs[index]))
        for index in range(count)
    ]
    geometric_costs = [1.0 if enabled else INF for enabled in finite_nodes]
    full_main = [bool(value) for value in main_mask]
    selected_patch = [bool(value) for value in patch_mask]
    main = [
        enabled and finite_nodes[index]
        for index, enabled in enumerate(full_main)
    ]
    patch = [
        enabled and finite_nodes[index]
        for index, enabled in enumerate(selected_patch)
    ]
    main_boundary = _graph_boundary(main, graph.adjacency) or [
        index for index, enabled in enumerate(main) if enabled
    ]
    patch_boundary = _graph_boundary(patch, graph.adjacency) or [
        index for index, enabled in enumerate(patch) if enabled
    ]

    empty_mask = tuple(False for _ in range(count))
    hard_display = tuple(
        left or right for left, right in zip(full_main, selected_patch)
    )
    if not main_boundary or not patch_boundary:
        component_count = (
            len(_graph_components(hard_display, graph.adjacency))
            if compute_components
            else 0
        )
        return GeodesicUnionResult(
            display_mask=hard_display,
            selected_patch_mask=tuple(selected_patch),
            connection_path=(),
            main_growth_mask=empty_mask,
            patch_growth_mask=empty_mask,
            facing_boundary_mask=empty_mask,
            component_count=component_count,
            rembrandt_component_count=(
                len(_graph_components(selected_patch, graph.adjacency))
                if compute_components
                else 0
            ),
            main_growth_node_count=0,
            patch_growth_node_count=0,
            remaining_gap_distance=INF,
            main_component_count=(
                len(_graph_components(full_main, graph.adjacency))
                if compute_components
                else 0
            ),
            total_path_distance=INF,
            corridor_mask=empty_mask,
            continuous_field=(
                _surface_signed_distance(hard_display, graph, geometric_costs)
                if compute_continuous_field
                else tuple(-1.0 if enabled else 1.0 for enabled in hard_display)
            ),
        )

    main_boundary_set = set(main_boundary)
    patch_boundary_set = set(patch_boundary)
    gap_geometric_costs = list(geometric_costs)
    gap_weighted_costs = list(node_costs)
    for index in range(count):
        if (
            (main[index] and index not in main_boundary_set)
            or (patch[index] and index not in patch_boundary_set)
        ):
            gap_geometric_costs[index] = INF
            gap_weighted_costs[index] = INF

    geometric_main, geometric_previous = _multi_source_graph_distances(
        graph, main_boundary, gap_geometric_costs
    )
    geometric_patch, _ = _multi_source_graph_distances(
        graph, patch_boundary, gap_geometric_costs
    )
    weighted_main, weighted_previous = _multi_source_graph_distances(
        graph, main_boundary, gap_weighted_costs
    )
    weighted_patch, _ = _multi_source_graph_distances(
        graph, patch_boundary, gap_weighted_costs
    )
    reachable_patch = [
        index for index in patch_boundary if math.isfinite(geometric_main[index])
    ]
    geometric_gap = min(
        (geometric_main[index] for index in reachable_patch),
        default=INF,
    )
    weighted_reachable_patch = [
        index for index in patch_boundary if math.isfinite(weighted_main[index])
    ]
    connection_path = ()
    total_path_distance = INF
    if weighted_reachable_patch:
        goal = min(weighted_reachable_patch, key=lambda index: weighted_main[index])
        connection_path = _path_from_previous(
            weighted_previous, main_boundary, goal
        )
        total_path_distance = float(weighted_main[goal])
    elif reachable_patch:
        goal = min(reachable_patch, key=lambda index: geometric_main[index])
        connection_path = _path_from_previous(
            geometric_previous, main_boundary, goal
        )
        total_path_distance = float(geometric_main[goal])

    radius = max(0.0, float(settings.attach_radius))
    strength = max(
        0.0,
        min(2.0, float(getattr(settings, "attach_strength", 1.0))),
    )
    if (
        radius <= 1.0e-12
        or strength <= 1.0e-12
        or not math.isfinite(geometric_gap)
        or geometric_gap >= radius
    ):
        capture_weight = 0.0
    else:
        capture_weight = _smootherstep01((radius - geometric_gap) / radius)

    geometric_step = _typical_graph_step(graph, geometric_costs)
    finite_node_costs = [
        float(value)
        for value in node_costs
        if math.isfinite(float(value))
    ]
    typical_node_cost = max(1.0e-6, _median(finite_node_costs, 1.0))
    candidate_nodes = []
    for index in range(count):
        geometric_sum = geometric_main[index] + geometric_patch[index]
        weighted_sum = weighted_main[index] + weighted_patch[index]
        if (
            finite_nodes[index]
            and not full_main[index]
            and not selected_patch[index]
            and math.isfinite(geometric_sum)
            and math.isfinite(weighted_sum)
            and radius > 1.0e-12
            and geometric_sum < radius
        ):
            candidate_nodes.append(index)
    transverse_axis = _capture_transverse_axis(
        graph, main_boundary, patch_boundary
    )
    boundary_mid = _median(
        graph.positions[index][transverse_axis]
        for index in tuple(main_boundary) + tuple(patch_boundary)
    )
    band_width = max(geometric_step * 2.0, 1.0e-6)
    candidate_bands = {}
    for index in candidate_nodes:
        coordinate = float(graph.positions[index][transverse_axis])
        band = int(math.floor((coordinate - boundary_mid) / band_width))
        candidate_bands.setdefault(band, []).append(index)
    band_best = {
        band: min(
            (
                weighted_main[index] + weighted_patch[index]
                for index in indices
            ),
            default=INF,
        )
        for band, indices in candidate_bands.items()
    }
    corridor_slack = max(
        geometric_step * 8.0,
        max(0.0, float(settings.union_softness)) * 4.0,
        radius * 0.35,
    ) * typical_node_cost
    corridor = [False] * count
    for band, indices in candidate_bands.items():
        best_weighted_sum = band_best[band]
        for index in indices:
            weighted_sum = weighted_main[index] + weighted_patch[index]
            if weighted_sum <= best_weighted_sum + corridor_slack + 1.0e-12:
                corridor[index] = True
    facing_main = [False] * count
    facing_patch = [False] * count
    if capture_weight > 0.0:
        facing_slack = max(
            geometric_step * 2.0,
            float(settings.union_softness),
        )
        for index in main_boundary:
            if geometric_patch[index] <= radius + facing_slack:
                facing_main[index] = True
        for index in patch_boundary:
            if geometric_main[index] <= radius + facing_slack:
                facing_patch[index] = True

    main_growth = [False] * count
    patch_growth = [False] * count
    maximum_reach = 0.0
    softness_reach = max(0.0, float(settings.union_softness)) * 0.5
    for index in candidate_nodes:
        if not corridor[index] or capture_weight <= 0.0:
            continue
        local_gap = geometric_main[index] + geometric_patch[index]
        local_capture = _smootherstep01((radius - local_gap) / radius)
        if strength <= 1.0:
            effective_capture = 1.0 - (
                1.0 - local_capture
            ) ** max(strength, 1.0e-6)
        else:
            effective_capture = local_capture + (
                strength - 1.0
            ) * (1.0 - local_capture)
        half_gap = 0.5 * local_gap
        reach = min(
            half_gap,
            half_gap * effective_capture + softness_reach,
        )
        maximum_reach = max(maximum_reach, reach)
        main_growth[index] = geometric_main[index] <= reach + 1.0e-12
        patch_growth[index] = geometric_patch[index] <= reach + 1.0e-12

    main_growth = _retain_growth_connected_to_source(
        main_growth, full_main, graph.adjacency
    )
    patch_growth = _retain_growth_connected_to_source(
        patch_growth, selected_patch, graph.adjacency
    )

    display = tuple(
        full_main[index]
        or selected_patch[index]
        or main_growth[index]
        or patch_growth[index]
        for index in range(count)
    )
    if compute_components:
        component_count = len(_graph_components(display, graph.adjacency))
        main_component_count = len(
            _graph_components(full_main, graph.adjacency)
        )
        rembrandt_component_count = len(
            _graph_components(selected_patch, graph.adjacency)
        )
    else:
        component_count = 0
        main_component_count = 0
        rembrandt_component_count = 0
    facing = tuple(
        left or right for left, right in zip(facing_main, facing_patch)
    )
    corridor_components = _graph_components(corridor, graph.adjacency)
    upper_band_active = any(
        enabled
        and float(graph.positions[index][transverse_axis])
        > boundary_mid + 0.25 * geometric_step
        for index, enabled in enumerate(corridor)
    )
    lower_band_active = any(
        enabled
        and float(graph.positions[index][transverse_axis])
        < boundary_mid - 0.25 * geometric_step
        for index, enabled in enumerate(corridor)
    )
    remaining_gap = (
        max(0.0, geometric_gap - 2.0 * maximum_reach)
        if math.isfinite(geometric_gap)
        else INF
    )
    return GeodesicUnionResult(
        display_mask=display,
        selected_patch_mask=tuple(selected_patch),
        connection_path=tuple(connection_path),
        main_growth_mask=tuple(main_growth),
        patch_growth_mask=tuple(patch_growth),
        facing_boundary_mask=facing,
        component_count=component_count,
        main_component_count=main_component_count,
        rembrandt_component_count=rembrandt_component_count,
        main_growth_node_count=sum(main_growth),
        patch_growth_node_count=sum(patch_growth),
        remaining_gap_distance=remaining_gap,
        total_path_distance=total_path_distance,
        corridor_mask=tuple(corridor),
        corridor_node_count=sum(corridor),
        main_growth_distance=maximum_reach,
        patch_growth_distance=maximum_reach,
        corridor_channel_count=len(corridor_components),
        continuous_field=(
            _surface_signed_distance(display, graph, geometric_costs)
            if compute_continuous_field
            else tuple(-1.0 if enabled else 1.0 for enabled in display)
        ),
        geometric_gap_distance=float(geometric_gap),
        capture_weight=float(capture_weight),
        upper_band_active=upper_band_active,
        lower_band_active=lower_band_active,
    )

def encode_sdf_field(field: Iterable[float], distance_range: float) -> list[int]:
    if distance_range <= 0.0:
        raise ValueError("distance_range must be positive")
    output = []
    for distance in field:
        normalized = min(max(0.5 + float(distance) / (2.0 * distance_range), 0.0), 1.0)
        output.append(int(round(normalized * 65535.0)))
    return output


def decode_sdf_value(value: int, distance_range: float) -> float:
    if distance_range <= 0.0:
        raise ValueError("distance_range must be positive")
    if int(value) == 32768:
        return 0.0
    return ((int(value) / 65535.0) - 0.5) * 2.0 * distance_range


def preview_values(field: Sequence[float], edge_softness_pixels: float) -> list[float]:
    softness = max(float(edge_softness_pixels), 1e-6)
    return [1.0 - _smoothstep(-softness, softness, value) for value in field]


def profile_edit_overlay_pixels(
    final_values: Sequence[float],
    main_mask: Sequence[bool],
    convex_mask: Sequence[bool],
    tint: Sequence[float] = (1.0, 0.0, 0.83),
    alpha: float = 0.65,
) -> list[tuple[int, int, int, int]]:
    if len(final_values) != len(main_mask) or len(final_values) != len(convex_mask):
        raise ValueError("Profile edit overlay inputs must have matching lengths.")
    if len(tint) != 3:
        raise ValueError("Profile edit overlay tint must contain three channels.")

    blend = max(0.0, min(1.0, float(alpha)))
    tint_rgb = tuple(max(0.0, min(1.0, float(channel))) for channel in tint)
    pixels = []
    for value, main_lit, convex_lit in zip(final_values, main_mask, convex_mask):
        gray = max(0.0, min(1.0, float(value)))
        if convex_lit and not main_lit:
            rgb = tuple(gray * (1.0 - blend) + channel * blend for channel in tint_rgb)
        else:
            rgb = (gray, gray, gray)
        pixels.append(tuple(int(round(channel * 255.0)) for channel in rgb) + (255,))
    return pixels


def pack_sdf_atlas(
    tiles: Sequence[Sequence[int]],
    tile_width: int,
    tile_height: int,
    grid_size: int = 9,
) -> tuple[list[int], int, int]:
    if len(tiles) != grid_size * grid_size:
        raise ValueError("tile count does not match grid_size * grid_size")
    tile_length = tile_width * tile_height
    if any(len(tile) != tile_length for tile in tiles):
        raise ValueError("SDF tile size does not match tile_width * tile_height")
    atlas_width = tile_width * grid_size
    atlas_height = tile_height * grid_size
    atlas = [0] * (atlas_width * atlas_height)
    for tile_index, tile in enumerate(tiles):
        tile_x = tile_index % grid_size
        tile_y = tile_index // grid_size
        for y in range(tile_height):
            source = y * tile_width
            target = (tile_y * tile_height + y) * atlas_width + tile_x * tile_width
            atlas[target:target + tile_width] = tile[source:source + tile_width]
    return atlas, atlas_width, atlas_height


def grid_light_directions(grid_size: int) -> list[tuple[float, float, float]]:
    if grid_size < 2:
        raise ValueError("grid_size must be at least 2")
    directions = []
    denominator = float(grid_size - 1)
    for grid_y in range(grid_size):
        angle_up = grid_y / denominator
        up = math.cos(math.pi * (1.0 - angle_up))
        for grid_x in range(grid_size):
            angle_forward = grid_x / denominator
            forward = math.cos(math.pi * (1.0 - angle_forward))
            planar_squared = forward * forward + up * up
            if planar_squared >= 1.0:
                inverse = 1.0 / math.sqrt(planar_squared)
                right = 0.0
                forward *= inverse
                up *= inverse
            else:
                right = math.sqrt(max(0.0, 1.0 - planar_squared))
            directions.append((right, forward, up))
    return directions


def _png_chunk(chunk_type: bytes, payload: bytes) -> bytes:
    checksum = binascii.crc32(chunk_type)
    checksum = binascii.crc32(payload, checksum) & 0xFFFFFFFF
    return struct.pack(">I", len(payload)) + chunk_type + payload + struct.pack(">I", checksum)


def write_png16_grayscale(path, width: int, height: int, values: Sequence[int]) -> None:
    _validate_shape(values, width, height)
    rows = bytearray()
    for y in range(height):
        rows.append(0)
        offset = y * width
        for x in range(width):
            rows.extend(struct.pack(">H", min(max(int(values[offset + x]), 0), 65535)))
    header = struct.pack(">IIBBBBB", width, height, 16, 0, 0, 0, 0)
    payload = (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", header)
        + _png_chunk(b"IDAT", zlib.compress(bytes(rows), 9))
        + _png_chunk(b"IEND", b"")
    )
    with open(path, "wb") as stream:
        stream.write(payload)


