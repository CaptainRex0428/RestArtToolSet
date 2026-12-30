from __future__ import annotations

import heapq
import math
from dataclasses import dataclass
from typing import Iterable, Sequence


_EPSILON = 1.0e-12


@dataclass(frozen=True)
class AnatomyGuideWeight:
    hard_blocked: bool
    normal_strength: float
    path_cost_scale: float


@dataclass(frozen=True)
class SurfaceGraph:
    positions: tuple[tuple[float, float, float], ...]
    adjacency: tuple[tuple[int, ...], ...]
    blocked_vertices: frozenset[int]
@dataclass(frozen=True)
class StructuralPathCostCache:
    source_normals: tuple[tuple[float, float, float], ...]
    base_costs: tuple[float, ...]
    guide_scales: tuple[float, ...]




def _normalize(vector: Sequence[float]) -> tuple[float, float, float]:
    length = math.sqrt(sum(float(component) ** 2 for component in vector))
    if length <= _EPSILON:
        return (0.0, 0.0, 1.0)
    return tuple(float(component) / length for component in vector)  # type: ignore[return-value]


def _distance(a: Sequence[float], b: Sequence[float]) -> float:
    return math.sqrt(sum((float(left) - float(right)) ** 2 for left, right in zip(a, b)))


def map_anatomy_guide_weight(weight: float) -> AnatomyGuideWeight:
    value = max(0.0, min(1.0, float(weight)))
    if value <= _EPSILON:
        return AnatomyGuideWeight(True, 0.0, math.inf)
    if value < 0.5:
        normalized = value / 0.5
        return AnatomyGuideWeight(
            False,
            normalized,
            1.0 + (1.0 - normalized) * 3.0,
        )
    encouraged = (value - 0.5) / 0.5
    return AnatomyGuideWeight(
        False,
        1.0 + encouraged,
        1.0 / (1.0 + encouraged),
    )


def build_surface_graph(
    positions: Sequence[Sequence[float]],
    triangles: Sequence[Sequence[int]],
    *,
    corner_uvs: Sequence[Sequence[Sequence[float]]] | None = None,
    blocked_vertices: Iterable[int] = (),
) -> SurfaceGraph:
    del corner_uvs
    vertex_count = len(positions)
    blocked = frozenset(int(index) for index in blocked_vertices)
    if any(index < 0 or index >= vertex_count for index in blocked):
        raise ValueError("blocked vertex index is outside the surface graph")

    neighbors = [set() for _ in range(vertex_count)]
    for triangle in triangles:
        if len(triangle) != 3:
            raise ValueError("surface triangles must contain exactly three vertices")
        indices = tuple(int(index) for index in triangle)
        if any(index < 0 or index >= vertex_count for index in indices):
            raise ValueError("triangle vertex index is outside the surface graph")
        for start, end in ((indices[0], indices[1]), (indices[1], indices[2]), (indices[2], indices[0])):
            if start in blocked or end in blocked:
                continue
            neighbors[start].add(end)
            neighbors[end].add(start)

    return SurfaceGraph(
        positions=tuple(tuple(float(value) for value in position[:3]) for position in positions),
        adjacency=tuple(tuple(sorted(values)) for values in neighbors),
        blocked_vertices=blocked,
    )


def shortest_surface_path(
    graph: SurfaceGraph,
    start: int,
    goal: int,
    *,
    node_costs: Sequence[float] | None = None,
) -> tuple[int, ...]:
    start = int(start)
    goal = int(goal)
    vertex_count = len(graph.positions)
    if not (0 <= start < vertex_count and 0 <= goal < vertex_count):
        raise ValueError("surface path endpoint is outside the graph")
    if start in graph.blocked_vertices or goal in graph.blocked_vertices:
        return ()
    if node_costs is not None and len(node_costs) != vertex_count:
        raise ValueError("node cost count does not match the surface graph")
    if start == goal:
        return (start,)

    distances = [math.inf] * vertex_count
    previous = [-1] * vertex_count
    distances[start] = 0.0
    queue = [(0.0, start)]
    while queue:
        distance, current = heapq.heappop(queue)
        if distance != distances[current]:
            continue
        if current == goal:
            break
        for neighbor in graph.adjacency[current]:
            if neighbor in graph.blocked_vertices:
                continue
            scale = 1.0 if node_costs is None else max(_EPSILON, float(node_costs[neighbor]))
            candidate = distance + max(_EPSILON, _distance(graph.positions[current], graph.positions[neighbor])) * scale
            if candidate + _EPSILON >= distances[neighbor]:
                continue
            distances[neighbor] = candidate
            previous[neighbor] = current
            heapq.heappush(queue, (candidate, neighbor))

    if not math.isfinite(distances[goal]):
        return ()
    path = []
    current = goal
    while current >= 0:
        path.append(current)
        if current == start:
            break
        current = previous[current]
    return tuple(reversed(path)) if path and path[-1] == start else ()


def screened_laplacian_smooth_normals(
    source_normals: Sequence[Sequence[float]],
    geometry_normals: Sequence[Sequence[float]],
    adjacency: Sequence[Sequence[int]],
    roi_mask: Sequence[bool],
    *,
    guide_weights: Sequence[float] | None = None,
    iterations: int = 12,
    screen_strength: float = 0.25,
) -> tuple[tuple[float, float, float], ...]:
    count = len(source_normals)
    if not (
        len(geometry_normals) == count
        and len(adjacency) == count
        and len(roi_mask) == count
    ):
        raise ValueError("normal smoothing inputs must have matching lengths")
    if guide_weights is None:
        guide_weights = (0.5,) * count
    if len(guide_weights) != count:
        raise ValueError("guide weight count does not match the normal field")

    source = tuple(_normalize(normal) for normal in source_normals)
    geometry = tuple(_normalize(normal) for normal in geometry_normals)
    current = list(source)
    screen = max(0.0, min(1.0, float(screen_strength)))
    for _ in range(max(0, int(iterations))):
        updated = list(current)
        for index, enabled in enumerate(roi_mask):
            mapping = map_anatomy_guide_weight(guide_weights[index])
            if not enabled or mapping.hard_blocked:
                updated[index] = source[index]
                continue
            valid_neighbors = [
                neighbor
                for neighbor in adjacency[index]
                if 0 <= int(neighbor) < count
                and roi_mask[int(neighbor)]
                and not map_anatomy_guide_weight(guide_weights[int(neighbor)]).hard_blocked
            ]
            if not valid_neighbors:
                updated[index] = source[index]
                continue
            inverse = 1.0 / len(valid_neighbors)
            neighbor_average = tuple(
                sum(current[int(neighbor)][axis] for neighbor in valid_neighbors) * inverse
                for axis in range(3)
            )
            guided = _normalize(tuple(
                neighbor_average[axis] * 0.8 + geometry[index][axis] * 0.2
                for axis in range(3)
            ))
            blend = min(0.92, (1.0 - screen) * 0.55 * mapping.normal_strength)
            updated[index] = _normalize(tuple(
                source[index][axis] * (1.0 - blend) + guided[axis] * blend
                for axis in range(3)
            ))
        current = updated
    return tuple(current)


def detect_enclosed_surface_holes(
    covered: Sequence[bool],
    width: int,
    height: int,
) -> tuple[bool, ...]:
    if width <= 0 or height <= 0 or len(covered) != width * height:
        raise ValueError("covered mask must match width * height")
    exterior = [False] * len(covered)
    queue = []
    for x in range(width):
        queue.extend((x, (height - 1) * width + x))
    for y in range(height):
        queue.extend((y * width, y * width + width - 1))
    stack = [index for index in queue if not covered[index]]
    for index in stack:
        exterior[index] = True
    while stack:
        index = stack.pop()
        x = index % width
        y = index // width
        for neighbor in (
            index - 1 if x > 0 else -1,
            index + 1 if x + 1 < width else -1,
            index - width if y > 0 else -1,
            index + width if y + 1 < height else -1,
        ):
            if neighbor < 0 or covered[neighbor] or exterior[neighbor]:
                continue
            exterior[neighbor] = True
            stack.append(neighbor)
    return tuple(
        not bool(surface) and not exterior[index]
        for index, surface in enumerate(covered)
    )


def precompute_structural_path_costs(
    source_normals: Sequence[Sequence[float]],
    geometry_normals: Sequence[Sequence[float]],
    adjacency: Sequence[Sequence[int]],
    *,
    depth: Sequence[float],
    curvature: Sequence[float],
    guide_weights: Sequence[float],
) -> StructuralPathCostCache:
    count = len(source_normals)
    if not (
        len(geometry_normals) == count
        and len(adjacency) == count
        and len(depth) == count
        and len(curvature) == count
        and len(guide_weights) == count
    ):
        raise ValueError("structural path inputs must have matching lengths")
    source = tuple(_normalize(normal) for normal in source_normals)
    geometry = tuple(_normalize(normal) for normal in geometry_normals)
    depth_values = [float(value) for value in depth]
    curvature_values = [max(0.0, float(value)) for value in curvature]
    finite_depth = [value for value in depth_values if math.isfinite(value)]
    depth_scale = max(
        _EPSILON,
        (max(finite_depth) - min(finite_depth)) * 0.08 if finite_depth else 1.0,
    )
    curvature_scale = max(_EPSILON, max(curvature_values, default=0.0))
    base_costs = []
    guide_scales = []
    for index in range(count):
        guide = map_anatomy_guide_weight(guide_weights[index])
        if guide.hard_blocked:
            base_costs.append(math.inf)
            guide_scales.append(math.inf)
            continue
        neighbors = [
            int(neighbor)
            for neighbor in adjacency[index]
            if 0 <= int(neighbor) < count
        ]
        if neighbors:
            normal_change = sum(
                max(0.0, 1.0 - sum(
                    source[index][axis] * source[neighbor][axis]
                    for axis in range(3)
                ))
                for neighbor in neighbors
            ) / len(neighbors)
            geometry_change = sum(
                max(0.0, 1.0 - sum(
                    geometry[index][axis] * geometry[neighbor][axis]
                    for axis in range(3)
                ))
                for neighbor in neighbors
            ) / len(neighbors)
            depth_change = sum(
                abs(depth_values[index] - depth_values[neighbor])
                for neighbor in neighbors
            ) / (len(neighbors) * depth_scale)
        else:
            normal_change = 0.0
            geometry_change = 0.0
            depth_change = 0.0
        base = (
            1.0
            + normal_change * 2.0
            + geometry_change
            + min(4.0, depth_change) * 1.25
            + (curvature_values[index] / curvature_scale) * 0.75
        )
        base_costs.append(max(0.05, base * guide.path_cost_scale))
        guide_scales.append(guide.path_cost_scale)
    return StructuralPathCostCache(source, tuple(base_costs), tuple(guide_scales))


def structural_path_costs_for_light(
    cache: StructuralPathCostCache,
    *,
    light: Sequence[float],
    threshold: float,
) -> tuple[float, ...]:
    direction = _normalize(light)
    output = []
    for normal, base, guide_scale in zip(
        cache.source_normals, cache.base_costs, cache.guide_scales
    ):
        if not math.isfinite(base):
            output.append(math.inf)
            continue
        ndotl = sum(normal[axis] * direction[axis] for axis in range(3))
        output.append(base + abs(ndotl - float(threshold)) * 1.5 * guide_scale)
    return tuple(output)


def build_structural_path_costs(
    source_normals: Sequence[Sequence[float]],
    geometry_normals: Sequence[Sequence[float]],
    adjacency: Sequence[Sequence[int]],
    *,
    depth: Sequence[float],
    curvature: Sequence[float],
    guide_weights: Sequence[float],
    light: Sequence[float],
    threshold: float,
) -> tuple[float, ...]:
    count = len(source_normals)
    if not (
        len(geometry_normals) == count
        and len(adjacency) == count
        and len(depth) == count
        and len(curvature) == count
        and len(guide_weights) == count
    ):
        raise ValueError("structural path inputs must have matching lengths")
    source = tuple(_normalize(normal) for normal in source_normals)
    geometry = tuple(_normalize(normal) for normal in geometry_normals)
    direction = _normalize(light)
    depth_values = [float(value) for value in depth]
    curvature_values = [max(0.0, float(value)) for value in curvature]
    finite_depth = [value for value in depth_values if math.isfinite(value)]
    depth_scale = max(
        _EPSILON,
        (max(finite_depth) - min(finite_depth)) * 0.08 if finite_depth else 1.0,
    )
    curvature_scale = max(_EPSILON, max(curvature_values, default=0.0))
    output = []
    for index in range(count):
        guide = map_anatomy_guide_weight(guide_weights[index])
        if guide.hard_blocked:
            output.append(math.inf)
            continue
        neighbors = [
            int(neighbor)
            for neighbor in adjacency[index]
            if 0 <= int(neighbor) < count
        ]
        if neighbors:
            normal_change = sum(
                max(0.0, 1.0 - sum(
                    source[index][axis] * source[neighbor][axis]
                    for axis in range(3)
                ))
                for neighbor in neighbors
            ) / len(neighbors)
            geometry_change = sum(
                max(0.0, 1.0 - sum(
                    geometry[index][axis] * geometry[neighbor][axis]
                    for axis in range(3)
                ))
                for neighbor in neighbors
            ) / len(neighbors)
            depth_change = sum(
                abs(depth_values[index] - depth_values[neighbor])
                for neighbor in neighbors
            ) / (len(neighbors) * depth_scale)
        else:
            normal_change = 0.0
            geometry_change = 0.0
            depth_change = 0.0
        ndotl = sum(source[index][axis] * direction[axis] for axis in range(3))
        threshold_distance = abs(ndotl - float(threshold))
        structure = (
            1.0
            + threshold_distance * 1.5
            + normal_change * 2.0
            + geometry_change
            + min(4.0, depth_change) * 1.25
            + (curvature_values[index] / curvature_scale) * 0.75
        )
        output.append(max(0.05, structure * guide.path_cost_scale))
    return tuple(output)
