from __future__ import annotations

import math

try:
    import numpy as np
except ImportError:
    np = None

try:
    import gpu as _gpu
except ImportError:
    _gpu = None


MAX_SDF_DIMENSION = 1024
MAX_GRAPH_TEXTURE_DIMENSION = 16384
LINE_GROUP_SIZE = 64
TILE_GROUP_SIZE = 16
_SHADER_CACHE = {}


_INT_COPY_SOURCE = """
void main()
{
    ivec2 coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(coordinate, image_size))) {
        return;
    }
    int value = int(round(texelFetch(source_texture, coordinate, 0).r));
    imageStore(target_image, coordinate, ivec4(value));
}
"""


class GPUToonSDFError(RuntimeError):
    pass


def _gpu_buffer(gpu_module, values, buffer_type="FLOAT"):
    dtype = {
        "FLOAT": np.float32,
        "INT": np.int32,
        "UINT": np.uint32,
    }[buffer_type]
    flat = np.ascontiguousarray(values, dtype=dtype).reshape(-1)
    return gpu_module.types.Buffer(buffer_type, flat.size, flat)


def _texture(gpu_module, width, height, texture_format, values=None):
    data = (
        None
        if values is None
        else _gpu_buffer(gpu_module, values, buffer_type="FLOAT")
    )
    return gpu_module.types.GPUTexture(
        (int(width), int(height)),
        format=texture_format,
        data=data,
    )


def _create_shader(
    gpu_module,
    *,
    local_group_size,
    samplers,
    images,
    constants,
    source,
):
    info = gpu_module.types.GPUShaderCreateInfo()
    info.local_group_size(*local_group_size)
    for slot, texture_type, name in samplers:
        info.sampler(slot, texture_type, name)
    for image_spec in images:
        slot, image_format, texture_type, name = image_spec[:4]
        qualifiers = image_spec[4] if len(image_spec) > 4 else {"WRITE"}
        info.image(slot, image_format, texture_type, name, qualifiers=qualifiers)
    for constant_type, name in constants:
        info.push_constant(constant_type, name)
    info.compute_source(source)
    return gpu_module.shader.create_from_info(info)


def _integer_texture(gpu_module, width, height, values):
    key = (id(gpu_module), "int_copy")
    shader = _SHADER_CACHE.get(key)
    if shader is None:
        shader = _create_shader(
            gpu_module,
            local_group_size=(TILE_GROUP_SIZE, TILE_GROUP_SIZE, 1),
            samplers=((0, "FLOAT_2D", "source_texture"),),
            images=((0, "R32I", "INT_2D", "target_image"),),
            constants=(("IVEC2", "image_size"),),
            source=_INT_COPY_SOURCE,
        )
        _SHADER_CACHE[key] = shader
    source_texture = _texture(
        gpu_module, width, height, "R32F", np.asarray(values, dtype=np.float32)
    )
    target_texture = _texture(gpu_module, width, height, "R32I")
    shader.bind()
    shader.uniform_sampler("source_texture", source_texture)
    shader.image("target_image", target_texture)
    shader.uniform_int("image_size", (int(width), int(height)))
    gpu_module.compute.dispatch(
        shader,
        max(1, math.ceil(int(width) / TILE_GROUP_SIZE)),
        max(1, math.ceil(int(height) / TILE_GROUP_SIZE)),
        1,
    )
    return target_texture, source_texture


def _pack_node_rows(values, node_count, max_degree):
    node_count = int(node_count)
    max_degree = int(max_degree)
    if node_count <= 0 or max_degree <= 0:
        raise ValueError("Graph texture dimensions must be positive")
    nodes_per_row = max(1, MAX_GRAPH_TEXTURE_DIMENSION // max_degree)
    atlas_width = nodes_per_row * max_degree
    atlas_height = int(math.ceil(node_count / nodes_per_row))
    if atlas_height > MAX_GRAPH_TEXTURE_DIMENSION:
        raise ValueError("Graph adjacency atlas exceeds the GPU texture limit")
    source = np.asarray(values).reshape(node_count, max_degree)
    packed = np.zeros(
        (atlas_height * nodes_per_row, max_degree), dtype=source.dtype
    )
    packed[:node_count] = source
    return packed.reshape(-1), atlas_width, atlas_height, nodes_per_row


_ROW_EDT_SOURCE = """
#define MAX_SDF_DIMENSION 1024
#define SDF_INFINITY 1.0e20

void main()
{
    int y = int(gl_GlobalInvocationID.x);
    if (y >= image_size.y) {
        return;
    }
    float distances[MAX_SDF_DIMENSION];
    int last_feature = -MAX_SDF_DIMENSION * 2;
    for (int x = 0; x < image_size.x; ++x) {
        bool enabled = texelFetch(mask_texture, ivec2(x, y), 0).r > 0.5;
        bool feature = invert_mask != 0 ? !enabled : enabled;
        if (feature) {
            last_feature = x;
        }
        float delta = float(x - last_feature);
        distances[x] = last_feature < 0 ? SDF_INFINITY : delta * delta;
    }
    last_feature = MAX_SDF_DIMENSION * 2;
    for (int x = image_size.x - 1; x >= 0; --x) {
        bool enabled = texelFetch(mask_texture, ivec2(x, y), 0).r > 0.5;
        bool feature = invert_mask != 0 ? !enabled : enabled;
        if (feature) {
            last_feature = x;
        }
        if (last_feature < MAX_SDF_DIMENSION) {
            float delta = float(last_feature - x);
            distances[x] = min(distances[x], delta * delta);
        }
        imageStore(row_distance_image, ivec2(x, y), vec4(distances[x]));
    }
}
"""


_COLUMN_EDT_SOURCE = """
#define MAX_SDF_DIMENSION 1024
#define SDF_INFINITY 1.0e20

void main()
{
    int x = int(gl_GlobalInvocationID.x);
    if (x >= image_size.x) {
        return;
    }
    int sites[MAX_SDF_DIMENSION];
    float boundaries[MAX_SDF_DIMENSION + 1];
    int first = -1;
    for (int q = 0; q < image_size.y; ++q) {
        if (texelFetch(row_distance_texture, ivec2(x, q), 0).r < SDF_INFINITY * 0.5) {
            first = q;
            break;
        }
    }
    if (first < 0) {
        for (int y = 0; y < image_size.y; ++y) {
            imageStore(distance_image, ivec2(x, y), vec4(SDF_INFINITY));
        }
        return;
    }

    int k = 0;
    sites[0] = first;
    boundaries[0] = -SDF_INFINITY;
    boundaries[1] = SDF_INFINITY;
    for (int q = first + 1; q < image_size.y; ++q) {
        float q_value = texelFetch(row_distance_texture, ivec2(x, q), 0).r;
        if (q_value >= SDF_INFINITY * 0.5) {
            continue;
        }
        float crossing = 0.0;
        while (true) {
            int p = sites[k];
            float p_value = texelFetch(row_distance_texture, ivec2(x, p), 0).r;
            crossing = (
                q_value + float(q * q) - p_value - float(p * p)
            ) / (2.0 * float(q - p));
            if (crossing > boundaries[k] || k == 0) {
                break;
            }
            --k;
        }
        if (crossing <= boundaries[k] && k == 0) {
            sites[0] = q;
            boundaries[1] = SDF_INFINITY;
            continue;
        }
        ++k;
        sites[k] = q;
        boundaries[k] = crossing;
        boundaries[k + 1] = SDF_INFINITY;
    }

    k = 0;
    for (int q = 0; q < image_size.y; ++q) {
        while (boundaries[k + 1] < float(q)) {
            ++k;
        }
        int site = sites[k];
        float delta = float(q - site);
        float value = texelFetch(
            row_distance_texture,
            ivec2(x, site),
            0
        ).r;
        imageStore(distance_image, ivec2(x, q), vec4(delta * delta + value));
    }
}
"""


_PREVIEW_SOURCE = """
#define SDF_INFINITY 1.0e20

void main()
{
    ivec2 coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(coordinate, image_size))) {
        return;
    }
    float inside_squared = texelFetch(inside_distance_texture, coordinate, 0).r;
    float outside_squared = texelFetch(outside_distance_texture, coordinate, 0).r;
    bool enabled = texelFetch(mask_texture, coordinate, 0).r > 0.5;
    float diagonal = length(vec2(image_size));
    float field;
    if (inside_squared >= SDF_INFINITY * 0.5) {
        field = diagonal;
    }
    else if (outside_squared >= SDF_INFINITY * 0.5) {
        field = -diagonal;
    }
    else {
        field = sqrt(max(inside_squared, 0.0)) - sqrt(max(outside_squared, 0.0));
    }
    float softness = max(edge_softness, 1.0e-6);
    float blend_value = clamp((field + softness) / (2.0 * softness), 0.0, 1.0);
    float value = 1.0 - blend_value * blend_value * (3.0 - 2.0 * blend_value);
    imageStore(preview_image, coordinate, vec4(value, value, value, 1.0));
}
"""


_COMPLETION_FENCE_SOURCE = """
void main()
{
    imageStore(completion_image, ivec2(0), vec4(frame_token));
}
"""


_CLASSIFY_SOURCE = """
vec3 safe_normalize(vec3 value)
{
    float magnitude = length(value);
    return magnitude > 1.0e-8 ? value / magnitude : vec3(0.0, 0.0, 1.0);
}

vec3 decode_detail(ivec2 coordinate)
{
    vec3 value = texelFetch(canonical_texture, coordinate, 0).rgb * 2.0 - 1.0;
    return safe_normalize(value);
}

vec3 sample_detail(vec2 target_coordinate)
{
    vec2 source_coordinate =
        (target_coordinate + vec2(0.5)) * vec2(source_size) / vec2(image_size)
        - vec2(0.5);
    source_coordinate = clamp(
        source_coordinate,
        vec2(0.0),
        vec2(source_size - ivec2(1))
    );
    ivec2 lower = ivec2(floor(source_coordinate));
    ivec2 upper = min(lower + ivec2(1), source_size - ivec2(1));
    vec2 amount = source_coordinate - vec2(lower);
    vec3 top = mix(
        decode_detail(lower),
        decode_detail(ivec2(upper.x, lower.y)),
        amount.x
    );
    vec3 bottom = mix(
        decode_detail(ivec2(lower.x, upper.y)),
        decode_detail(upper),
        amount.x
    );
    return safe_normalize(mix(top, bottom, amount.y));
}

vec3 rnm_blend(vec3 base_value, vec3 detail_value)
{
    vec3 base = safe_normalize(base_value);
    vec3 detail = safe_normalize(detail_value);
    vec3 tangent = vec3(base.xy, base.z + 1.0);
    vec3 adjusted_detail = vec3(-detail.xy, detail.z);
    float tangent_z = max(tangent.z, 1.0e-8);
    float scale = dot(tangent, adjusted_detail) / tangent_z;
    return safe_normalize(
        vec3(
            tangent.x * scale - adjusted_detail.x,
            tangent.y * scale - adjusted_detail.y,
            tangent.z * scale - adjusted_detail.z
        )
    );
}

vec3 tangent_to_object(vec3 value, ivec2 coordinate)
{
    vec3 tangent = texelFetch(tangent_texture, coordinate, 0).rgb;
    vec3 bitangent = texelFetch(bitangent_texture, coordinate, 0).rgb;
    vec3 normal_value = texelFetch(normal_texture, coordinate, 0).rgb;
    return safe_normalize(
        tangent * value.x + bitangent * value.y + normal_value * value.z
    );
}

void main()
{
    ivec2 coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(coordinate, image_size))) {
        return;
    }
    vec4 masks = texelFetch(static_mask_texture, coordinate, 0);
    bool covered = texelFetch(tangent_texture, coordinate, 0).a > 0.5;
    if (!covered) {
        imageStore(mask_image, coordinate, vec4(0.0));
        return;
    }

    vec3 detail = sample_detail(vec2(coordinate));
    detail = safe_normalize(vec3(detail.xy * detail_depth_factor, detail.z));
    vec3 source_tangent = rnm_blend(
        texelFetch(source_tangent_texture, coordinate, 0).rgb,
        detail
    );
    vec3 convex_tangent = rnm_blend(
        texelFetch(curve_tangent_texture, coordinate, 0).rgb,
        detail
    );
    float source_dot = dot(tangent_to_object(source_tangent, coordinate), light);
    float convex_dot = dot(tangent_to_object(convex_tangent, coordinate), light);
    bool main_lit = source_dot >= threshold;
    bool convex_newly_lit = convex_dot >= threshold && source_dot < threshold;
    bool active_region =
        selected_side == 0 ? masks.r > 0.5
        : (selected_side == 1 ? masks.g > 0.5 : false);
    bool patch_lit = active_region && convex_newly_lit;
    // High-resolution viewport mode: publish the complete main/patch
    // classification without structural-growth expansion.  This keeps a
    // signed field (both lit and shadowed pixels) while avoiding the costly
    // UV-component reduction pass; sculpting still uses the component path.
    if (output_mode == 2) {
        imageStore(mask_image, coordinate,
                   vec4(main_lit || patch_lit ? 1.0 : 0.0));
        return;
    }
    if (output_mode != 0) {
        imageStore(
            mask_image,
            coordinate,
            vec4(
                main_lit ? 1.0 : 0.0,
                patch_lit ? 1.0 : 0.0,
                source_dot,
                covered ? 1.0 : 0.0
            )
        );
        return;
    }
    float graph_growth = 0.0;
    if (use_dynamic_growth != 0) {
        ivec2 graph_coordinate = ivec2(
            clamp(
                (vec2(coordinate) + vec2(0.5)) * vec2(structure_size)
                / vec2(image_size),
                vec2(0.0),
                vec2(structure_size - ivec2(1))
            )
        );
        graph_growth = texelFetch(dynamic_growth_texture, graph_coordinate, 0).r;
    }
    bool structural_growth = use_dynamic_growth != 0
        ? graph_growth > 0.5
        : masks.b > 0.5 || (masks.a > 0.5 && !main_lit);
    imageStore(
        mask_image,
        coordinate,
        vec4(main_lit || patch_lit || structural_growth ? 1.0 : 0.0)
    );
}
"""


_GRAPH_INIT_SOURCE = """
#define GRAPH_INFINITY 1.0e20
#define GRAPH_INFINITY_UINT 0xffffffffu

ivec2 node_coordinate(int index)
{
    return ivec2(index % image_size.x, index / image_size.x);
}

ivec2 adjacency_coordinate(int slot, int index)
{
    return ivec2(
        (index % nodes_per_row) * max_degree + slot,
        index / nodes_per_row
    );
}

bool channel_enabled(int index, int channel)
{
    ivec2 coordinate = node_coordinate(index);
    vec4 value = texelFetch(classification_texture, coordinate, 0);
    bool finite_node = texelFetch(graph_static_texture, coordinate, 0).a > 0.5;
    return finite_node && value[channel] > 0.5;
}

bool is_boundary(int index, int channel)
{
    if (!channel_enabled(index, channel)) {
        return false;
    }
    for (int slot = 0; slot < max_degree; ++slot) {
        int neighbor = texelFetch(
            adjacency_texture, adjacency_coordinate(slot, index), 0
        ).r;
        if (neighbor < 0) {
            break;
        }
        if (!channel_enabled(neighbor, channel)) {
            return true;
        }
    }
    return false;
}

void main()
{
    ivec2 coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(coordinate, image_size))) {
        return;
    }
    int index = coordinate.y * image_size.x + coordinate.x;
    vec4 classification = texelFetch(classification_texture, coordinate, 0);
    vec4 graph_value = texelFetch(graph_static_texture, coordinate, 0);
    bool finite_node = graph_value.a > 0.5;
    bool main_boundary = finite_node && is_boundary(index, 0);
    bool patch_boundary = finite_node && is_boundary(index, 1);
    bool blocked_interior =
        (classification.r > 0.5 && !main_boundary)
        || (classification.g > 0.5 && !patch_boundary);
    float geometric_cost = finite_node && !blocked_interior ? 1.0 : GRAPH_INFINITY;
    float structural_cost = graph_value.r
        + abs(classification.b - threshold) * 1.5 * graph_value.g;
    float weighted_cost = finite_node && !blocked_interior
        ? graph_value.b * max(0.05, structural_cost)
        : GRAPH_INFINITY;
    imageStore(
        cost_image,
        coordinate,
        vec4(
            geometric_cost,
            weighted_cost,
            main_boundary ? 1.0 : 0.0,
            patch_boundary ? 1.0 : 0.0
        )
    );
    imageStore(main_geometric_image, coordinate, uvec4(
        main_boundary ? 0u : GRAPH_INFINITY_UINT));
    imageStore(patch_geometric_image, coordinate, uvec4(
        patch_boundary ? 0u : GRAPH_INFINITY_UINT));
    imageStore(main_weighted_image, coordinate, uvec4(
        main_boundary ? 0u : GRAPH_INFINITY_UINT));
    imageStore(patch_weighted_image, coordinate, uvec4(
        patch_boundary ? 0u : GRAPH_INFINITY_UINT));
    uint frontier = (main_boundary ? 1u | 4u : 0u)
        | (patch_boundary ? 2u | 8u : 0u);
    imageStore(frontier_image, coordinate, uvec4(frontier));
}
"""


_GRAPH_FRONTIER_SOURCE = """
#define GRAPH_INFINITY 1.0e20
#define GRAPH_INFINITY_UINT 0xffffffffu
#define GRAPH_MAX_FINITE_UINT 0xfffffffeu

ivec2 node_coordinate(int index)
{
    return ivec2(index % image_size.x, index / image_size.x);
}

ivec2 adjacency_coordinate(int slot, int index)
{
    return ivec2(
        (index % nodes_per_row) * max_degree + slot,
        index / nodes_per_row
    );
}

uint encode_step(float value)
{
    if (value >= GRAPH_INFINITY * 0.5) {
        return GRAPH_INFINITY_UINT;
    }
    return uint(clamp(round(value * fixed_scale), 0.0, 4294967040.0));
}

uint add_step(uint distance_value, uint step_value)
{
    if (distance_value == GRAPH_INFINITY_UINT
        || step_value == GRAPH_INFINITY_UINT
        || distance_value > GRAPH_MAX_FINITE_UINT - step_value) {
        return GRAPH_INFINITY_UINT;
    }
    return distance_value + step_value;
}

void activate_if_lower(
    ivec2 coordinate,
    uint candidate,
    uint channel_bit,
    int channel
)
{
    if (candidate == GRAPH_INFINITY_UINT) {
        return;
    }
    uint previous;
    if (channel == 0) {
        previous = imageAtomicMin(main_geometric_image, coordinate, candidate);
    }
    else if (channel == 1) {
        previous = imageAtomicMin(patch_geometric_image, coordinate, candidate);
    }
    else if (channel == 2) {
        previous = imageAtomicMin(main_weighted_image, coordinate, candidate);
    }
    else {
        previous = imageAtomicMin(patch_weighted_image, coordinate, candidate);
    }
    if (candidate < previous) {
        imageAtomicOr(frontier_image, coordinate, channel_bit);
    }
}

void main()
{
    ivec2 coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(coordinate, image_size))) {
        return;
    }
    uint frontier_mask = imageAtomicExchange(frontier_image, coordinate, 0u);
    if (frontier_mask == 0u) {
        return;
    }
    int index = coordinate.y * image_size.x + coordinate.x;
    vec4 own_cost = texelFetch(cost_texture, coordinate, 0);
    uint main_geometric = imageLoad(main_geometric_image, coordinate).r;
    uint patch_geometric = imageLoad(patch_geometric_image, coordinate).r;
    uint main_weighted = imageLoad(main_weighted_image, coordinate).r;
    uint patch_weighted = imageLoad(patch_weighted_image, coordinate).r;
    for (int slot = 0; slot < max_degree; ++slot) {
        ivec2 atlas_coordinate = adjacency_coordinate(slot, index);
        int neighbor = texelFetch(adjacency_texture, atlas_coordinate, 0).r;
        if (neighbor < 0) {
            break;
        }
        ivec2 neighbor_coordinate = node_coordinate(neighbor);
        vec4 neighbor_cost = texelFetch(cost_texture, neighbor_coordinate, 0);
        float edge_length = texelFetch(
            edge_length_texture, atlas_coordinate, 0
        ).r;
        float geometric_edge = edge_length * 0.5 * (
            own_cost.r + neighbor_cost.r
        );
        float weighted_edge = edge_length * 0.5 * (
            own_cost.g + neighbor_cost.g
        );
        uint geometric_step = encode_step(geometric_edge);
        uint weighted_step = encode_step(weighted_edge);
        if ((frontier_mask & 1u) != 0u) {
            activate_if_lower(
                neighbor_coordinate,
                add_step(main_geometric, geometric_step),
                1u,
                0
            );
        }
        if ((frontier_mask & 2u) != 0u) {
            activate_if_lower(
                neighbor_coordinate,
                add_step(patch_geometric, geometric_step),
                2u,
                1
            );
        }
        if ((frontier_mask & 4u) != 0u) {
            activate_if_lower(
                neighbor_coordinate,
                add_step(main_weighted, weighted_step),
                4u,
                2
            );
        }
        if ((frontier_mask & 8u) != 0u) {
            activate_if_lower(
                neighbor_coordinate,
                add_step(patch_weighted, weighted_step),
                8u,
                3
            );
        }
    }
}
"""


_GRAPH_CLEAR_SOURCE = """
void main()
{
    int index = int(gl_GlobalInvocationID.x);
    if (index >= reduction_count) {
        return;
    }
    imageStore(reduction_image, ivec2(index, 0), uvec4(0xffffffffu));
}
"""


_GRAPH_MEDIAN_SOURCE = """
bool is_boundary(ivec2 coordinate)
{
    vec4 cost = texelFetch(cost_texture, coordinate, 0);
    return cost.b > 0.5 || cost.a > 0.5;
}

ivec2 node_coordinate(int index)
{
    return ivec2(index % image_size.x, index / image_size.x);
}

void main()
{
    if (gl_GlobalInvocationID.x != 0u) {
        return;
    }
    int boundary_count = 0;
    for (int rank = 0; rank < node_count; ++rank) {
        int index = texelFetch(
            position_order_texture, node_coordinate(rank), 0
        ).r;
        if (is_boundary(node_coordinate(index))) {
            ++boundary_count;
        }
    }
    int low_rank = max(0, (boundary_count - 1) / 2);
    int high_rank = max(0, boundary_count / 2);
    int boundary_rank = 0;
    float low_value = position_min;
    float high_value = position_max;
    for (int rank = 0; rank < node_count; ++rank) {
        int index = texelFetch(
            position_order_texture, node_coordinate(rank), 0
        ).r;
        ivec2 coordinate = node_coordinate(index);
        if (!is_boundary(coordinate)) {
            continue;
        }
        float position_value = texelFetch(position_texture, coordinate, 0).r;
        if (boundary_rank == low_rank) {
            low_value = position_value;
        }
        if (boundary_rank == high_rank) {
            high_value = position_value;
            break;
        }
        ++boundary_rank;
    }
    float value = 0.5 * (low_value + high_value);
    imageStore(median_image, ivec2(0, 0), vec4(value));
}
"""


_GRAPH_REDUCE_SOURCE = """
#define GRAPH_INFINITY 1.0e20

float decode_graph_distance(uint value)
{
    return value == 0xffffffffu ? GRAPH_INFINITY : float(value) / fixed_scale;
}

vec4 graph_distance(ivec2 coordinate)
{
    return vec4(
        decode_graph_distance(texelFetch(main_geometric_texture, coordinate, 0).r),
        decode_graph_distance(texelFetch(patch_geometric_texture, coordinate, 0).r),
        decode_graph_distance(texelFetch(main_weighted_texture, coordinate, 0).r),
        decode_graph_distance(texelFetch(patch_weighted_texture, coordinate, 0).r)
    );
}

uint encode_distance(float value)
{
    return uint(clamp(round(value * fixed_scale), 0.0, 4294967040.0));
}

void main()
{
    ivec2 coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(coordinate, image_size))) {
        return;
    }
    vec4 classification = texelFetch(classification_texture, coordinate, 0);
    vec4 cost = texelFetch(cost_texture, coordinate, 0);
    vec4 distance_value = graph_distance(coordinate);
    if (cost.a > 0.5 && distance_value.r < GRAPH_INFINITY * 0.5) {
        imageAtomicMin(
            reduction_image,
            ivec2(0, 0),
            encode_distance(distance_value.r)
        );
    }
    float geometric_sum = distance_value.r + distance_value.g;
    float weighted_sum = distance_value.b + distance_value.a;
    float boundary_mid = texelFetch(median_texture, ivec2(0, 0), 0).r;
    float position_value = texelFetch(position_texture, coordinate, 0).r;
    int band = int(floor((position_value - boundary_mid) / band_width))
        + band_offset;
    bool candidate = classification.r < 0.5
        && classification.g < 0.5
        && geometric_sum < attach_radius
        && weighted_sum < GRAPH_INFINITY * 0.5
        && band >= 0
        && band < band_count;
    if (candidate) {
        imageAtomicMin(
            reduction_image,
            ivec2(band + 1, 0),
            encode_distance(weighted_sum)
        );
    }
}
"""


_GRAPH_GROWTH_SOURCE = """
#define GRAPH_INFINITY 1.0e20

float smootherstep01(float value)
{
    float amount = clamp(value, 0.0, 1.0);
    return amount * amount * amount * (amount * (amount * 6.0 - 15.0) + 10.0);
}

float decode_distance(uint value)
{
    return value == 0xffffffffu ? GRAPH_INFINITY : float(value) / fixed_scale;
}

vec4 graph_distance(ivec2 coordinate)
{
    return vec4(
        decode_distance(texelFetch(main_geometric_texture, coordinate, 0).r),
        decode_distance(texelFetch(patch_geometric_texture, coordinate, 0).r),
        decode_distance(texelFetch(main_weighted_texture, coordinate, 0).r),
        decode_distance(texelFetch(patch_weighted_texture, coordinate, 0).r)
    );
}

void main()
{
    ivec2 coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(coordinate, image_size))) {
        return;
    }
    vec4 classification = texelFetch(classification_texture, coordinate, 0);
    vec4 distance_value = graph_distance(coordinate);
    float boundary_mid = texelFetch(median_texture, ivec2(0, 0), 0).r;
    float position_value = texelFetch(position_texture, coordinate, 0).r;
    int band = int(floor((position_value - boundary_mid) / band_width))
        + band_offset;
    float geometric_gap = decode_distance(
        texelFetch(reduction_texture, ivec2(0, 0), 0).r
    );
    float capture_weight = 0.0;
    if (
        attach_radius > 1.0e-12
        && attach_strength > 1.0e-12
        && geometric_gap < attach_radius
    ) {
        capture_weight = smootherstep01(
            (attach_radius - geometric_gap) / attach_radius
        );
    }
    float geometric_sum = distance_value.r + distance_value.g;
    float weighted_sum = distance_value.b + distance_value.a;
    float band_best = band >= 0 && band < band_count
        ? decode_distance(
            texelFetch(reduction_texture, ivec2(band + 1, 0), 0).r
        )
        : GRAPH_INFINITY;
    bool corridor = classification.r < 0.5
        && classification.g < 0.5
        && geometric_sum < attach_radius
        && weighted_sum <= band_best + corridor_slack
        && capture_weight > 0.0;
    float local_capture = attach_radius > 1.0e-12
        ? smootherstep01((attach_radius - geometric_sum) / attach_radius)
        : 0.0;
    float effective_capture = attach_strength <= 1.0
        ? 1.0 - pow(1.0 - local_capture, max(attach_strength, 1.0e-6))
        : local_capture + (attach_strength - 1.0) * (1.0 - local_capture);
    float half_gap = 0.5 * geometric_sum;
    float reach = min(
        half_gap,
        half_gap * effective_capture + softness_reach
    );
    bool growth = corridor
        && (distance_value.r <= reach || distance_value.g <= reach);
    imageStore(growth_image, coordinate, vec4(growth ? 1.0 : 0.0));
}
"""


_PATCH_LABEL_INIT_SOURCE = """
void main()
{
    ivec2 local_coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(local_coordinate, roi_size))) {
        return;
    }
    ivec2 coordinate = roi_min + local_coordinate;
    bool raw_patch = texelFetch(classification_texture, coordinate, 0).g > 0.5;
    uint label = raw_patch
        ? uint(coordinate.y * image_size.x + coordinate.x + 1)
        : 0u;
    imageStore(label_image, coordinate, uvec4(label));
    imageStore(root_marker_image, coordinate, uvec4(0u));
}
"""


_PATCH_HOOK_SOURCE = """
ivec2 label_coordinate(uint label)
{
    uint index = label - 1u;
    return ivec2(int(index % uint(image_size.x)), int(index / uint(image_size.x)));
}

uint find_root(uint label)
{
    for (int index = 0; index < 128 && label != 0u; ++index) {
        uint parent = imageLoad(label_image, label_coordinate(label)).r;
        if (parent == 0u || parent == label) {
            break;
        }
        label = parent;
    }
    return label;
}

void main()
{
    ivec2 local_coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(local_coordinate, roi_size))) {
        return;
    }
    ivec2 coordinate = roi_min + local_coordinate;
    uint own_label = imageLoad(label_image, coordinate).r;
    if (own_label == 0u) {
        return;
    }
    uint own_root = find_root(own_label);
    for (int dy = -1; dy <= 1; ++dy) {
        for (int dx = -1; dx <= 1; ++dx) {
            if (dx == 0 && dy == 0) {
                continue;
            }
            ivec2 neighbor = coordinate + ivec2(dx, dy);
            if (any(lessThan(neighbor, roi_min))
                || any(greaterThanEqual(neighbor, roi_min + roi_size))) {
                continue;
            }
            uint neighbor_label = imageLoad(label_image, neighbor).r;
            if (neighbor_label == 0u) {
                continue;
            }
            uint neighbor_root = find_root(neighbor_label);
            uint lower = min(own_root, neighbor_root);
            uint upper = max(own_root, neighbor_root);
            if (lower != upper) {
                imageAtomicMin(label_image, label_coordinate(upper), lower);
                own_root = lower;
            }
        }
    }
}
"""


_PATCH_COMPRESS_SOURCE = """
ivec2 label_coordinate(uint label)
{
    uint index = label - 1u;
    return ivec2(int(index % uint(image_size.x)), int(index / uint(image_size.x)));
}

void main()
{
    ivec2 local_coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(local_coordinate, roi_size))) {
        return;
    }
    ivec2 coordinate = roi_min + local_coordinate;
    uint label = imageLoad(label_image, coordinate).r;
    if (label == 0u) {
        return;
    }
    for (int index = 0; index < 128; ++index) {
        uint parent = imageLoad(label_image, label_coordinate(label)).r;
        if (parent == 0u || parent == label) {
            break;
        }
        label = parent;
    }
    imageStore(label_image, coordinate, uvec4(label));
}
"""


_PATCH_MARK_SEEDS_SOURCE = """
ivec2 label_coordinate(uint label)
{
    uint index = label - 1u;
    return ivec2(int(index % uint(image_size.x)), int(index / uint(image_size.x)));
}

void main()
{
    ivec2 local_coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(local_coordinate, roi_size))) {
        return;
    }
    ivec2 coordinate = roi_min + local_coordinate;
    uint label = texelFetch(label_texture, coordinate, 0).r;
    if (label != 0u && texelFetch(seed_texture, coordinate, 0).r > 0.5) {
        imageAtomicOr(root_marker_image, label_coordinate(label), 1u);
    }
}
"""


_PATCH_OUTPUT_SOURCE = """
ivec2 label_coordinate(uint label)
{
    uint index = label - 1u;
    return ivec2(int(index % uint(image_size.x)), int(index / uint(image_size.x)));
}

void main()
{
    ivec2 local_coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(local_coordinate, roi_size))) {
        return;
    }
    ivec2 coordinate = roi_min + local_coordinate;
    uint label = texelFetch(label_texture, coordinate, 0).r;
    bool selected = label != 0u
        && texelFetch(root_marker_texture, label_coordinate(label), 0).r != 0u;
    imageStore(component_image, coordinate, vec4(selected ? 1.0 : 0.0));
}
"""


_PATCH_APPLY_SOURCE = """
void main()
{
    ivec2 coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(coordinate, image_size))) {
        return;
    }
    vec4 classification = texelFetch(classification_texture, coordinate, 0);
    classification.g = texelFetch(component_texture, coordinate, 0).r;
    imageStore(filtered_image, coordinate, classification);
}
"""


_COMPOSE_MASK_SOURCE = """
void main()
{
    ivec2 coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(coordinate, image_size))) {
        return;
    }
    vec4 classification = texelFetch(classification_texture, coordinate, 0);
    vec4 masks = texelFetch(static_mask_texture, coordinate, 0);
    ivec2 graph_coordinate = ivec2(
        clamp(
            (vec2(coordinate) + vec2(0.5)) * vec2(structure_size)
            / vec2(image_size),
            vec2(0.0),
            vec2(structure_size - ivec2(1))
        )
    );
    bool growth = use_dynamic_growth != 0
        ? texelFetch(dynamic_growth_texture, graph_coordinate, 0).r > 0.5
        : masks.b > 0.5 || (masks.a > 0.5 && classification.r <= 0.5);
    bool enabled = classification.r > 0.5
        || texelFetch(component_texture, coordinate, 0).r > 0.5
        || growth;
    imageStore(mask_image, coordinate, vec4(enabled ? 1.0 : 0.0));
}
"""


def _compile_shaders(gpu_module, display_format):
    if display_format not in {"RGBA8", "RGBA16F", "RGBA32F"}:
        raise GPUToonSDFError(
            f"Unsupported Blender image GPU texture format: {display_format}"
        )
    key = (id(gpu_module), display_format)
    shaders = _SHADER_CACHE.get(key)
    if shaders is not None:
        return shaders
    line_constants = (("IVEC2", "image_size"),)
    row = _create_shader(
        gpu_module,
        local_group_size=(LINE_GROUP_SIZE, 1, 1),
        samplers=((0, "FLOAT_2D", "mask_texture"),),
        images=((0, "R32F", "FLOAT_2D", "row_distance_image"),),
        constants=line_constants + (("INT", "invert_mask"),),
        source=_ROW_EDT_SOURCE,
    )
    column = _create_shader(
        gpu_module,
        local_group_size=(LINE_GROUP_SIZE, 1, 1),
        samplers=((0, "FLOAT_2D", "row_distance_texture"),),
        images=((0, "R32F", "FLOAT_2D", "distance_image"),),
        constants=line_constants,
        source=_COLUMN_EDT_SOURCE,
    )
    preview = _create_shader(
        gpu_module,
        local_group_size=(TILE_GROUP_SIZE, TILE_GROUP_SIZE, 1),
        samplers=(
            (0, "FLOAT_2D", "mask_texture"),
            (1, "FLOAT_2D", "inside_distance_texture"),
            (2, "FLOAT_2D", "outside_distance_texture"),
        ),
        images=((0, display_format, "FLOAT_2D", "preview_image"),),
        constants=line_constants + (("FLOAT", "edge_softness"),),
        source=_PREVIEW_SOURCE,
    )
    completion_fence = _create_shader(
        gpu_module,
        local_group_size=(1, 1, 1),
        samplers=(),
        images=((0, "R32F", "FLOAT_2D", "completion_image"),),
        constants=(("FLOAT", "frame_token"),),
        source=_COMPLETION_FENCE_SOURCE,
    )
    shaders = {
        "row": row,
        "column": column,
        "preview": preview,
        "completion_fence": completion_fence,
    }
    _SHADER_CACHE[key] = shaders
    return shaders


def _compile_classify_shader(gpu_module, image_format="R32F"):
    key = (id(gpu_module), "classify", image_format)
    shader = _SHADER_CACHE.get(key)
    if shader is not None:
        return shader
    shader = _create_shader(
        gpu_module,
        local_group_size=(TILE_GROUP_SIZE, TILE_GROUP_SIZE, 1),
        samplers=(
            (0, "FLOAT_2D", "canonical_texture"),
            (1, "FLOAT_2D", "source_tangent_texture"),
            (2, "FLOAT_2D", "curve_tangent_texture"),
            (3, "FLOAT_2D", "tangent_texture"),
            (4, "FLOAT_2D", "bitangent_texture"),
            (5, "FLOAT_2D", "normal_texture"),
            (6, "FLOAT_2D", "static_mask_texture"),
            (7, "FLOAT_2D", "dynamic_growth_texture"),
        ),
        images=((0, image_format, "FLOAT_2D", "mask_image"),),
        constants=(
            ("IVEC2", "image_size"),
            ("IVEC2", "source_size"),
            ("VEC3", "light"),
            ("FLOAT", "threshold"),
            ("FLOAT", "detail_depth_factor"),
            ("INT", "selected_side"),
            ("INT", "output_mode"),
            ("INT", "use_dynamic_growth"),
            ("IVEC2", "structure_size"),
        ),
        source=_CLASSIFY_SOURCE,
    )
    _SHADER_CACHE[key] = shader
    return shader


def _compile_graph_shaders(gpu_module):
    key = (id(gpu_module), "dynamic_graph")
    shaders = _SHADER_CACHE.get(key)
    if shaders is not None:
        return shaders
    tile_size = (TILE_GROUP_SIZE, TILE_GROUP_SIZE, 1)
    common_constants = (
        ("IVEC2", "image_size"),
        ("INT", "max_degree"),
        ("INT", "nodes_per_row"),
    )
    initialize = _create_shader(
        gpu_module,
        local_group_size=tile_size,
        samplers=(
            (0, "FLOAT_2D", "classification_texture"),
            (1, "FLOAT_2D", "graph_static_texture"),
            (2, "INT_2D", "adjacency_texture"),
        ),
        images=(
            (0, "RGBA32F", "FLOAT_2D", "cost_image"),
            (1, "R32UI", "UINT_2D", "main_geometric_image"),
            (2, "R32UI", "UINT_2D", "patch_geometric_image"),
            (3, "R32UI", "UINT_2D", "main_weighted_image"),
            (4, "R32UI", "UINT_2D", "patch_weighted_image"),
            (5, "R32UI", "UINT_2D", "frontier_image"),
        ),
        constants=common_constants + (("FLOAT", "threshold"),),
        source=_GRAPH_INIT_SOURCE,
    )
    frontier = _create_shader(
        gpu_module,
        local_group_size=tile_size,
        samplers=(
            (0, "FLOAT_2D", "cost_texture"),
            (1, "INT_2D", "adjacency_texture"),
            (2, "FLOAT_2D", "edge_length_texture"),
        ),
        images=(
            (0, "R32UI", "UINT_2D", "main_geometric_image", {"READ", "WRITE"}),
            (1, "R32UI", "UINT_2D", "patch_geometric_image", {"READ", "WRITE"}),
            (2, "R32UI", "UINT_2D", "main_weighted_image", {"READ", "WRITE"}),
            (3, "R32UI", "UINT_2D", "patch_weighted_image", {"READ", "WRITE"}),
            (4, "R32UI", "UINT_2D", "frontier_image", {"READ", "WRITE"}),
        ),
        constants=common_constants + (("FLOAT", "fixed_scale"),),
        source=_GRAPH_FRONTIER_SOURCE,
    )
    clear = _create_shader(
        gpu_module,
        local_group_size=(LINE_GROUP_SIZE, 1, 1),
        samplers=(),
        images=((0, "R32UI", "UINT_2D", "reduction_image"),),
        constants=(("INT", "reduction_count"),),
        source=_GRAPH_CLEAR_SOURCE,
    )
    median = _create_shader(
        gpu_module,
        local_group_size=(1, 1, 1),
        samplers=(
            (0, "FLOAT_2D", "cost_texture"),
            (1, "FLOAT_2D", "position_texture"),
            (2, "INT_2D", "position_order_texture"),
        ),
        images=((0, "R32F", "FLOAT_2D", "median_image"),),
        constants=(
            ("IVEC2", "image_size"),
            ("FLOAT", "position_min"),
            ("FLOAT", "position_max"),
            ("INT", "node_count"),
        ),
        source=_GRAPH_MEDIAN_SOURCE,
    )
    reduce = _create_shader(
        gpu_module,
        local_group_size=tile_size,
        samplers=(
            (0, "FLOAT_2D", "classification_texture"),
            (1, "FLOAT_2D", "cost_texture"),
            (2, "FLOAT_2D", "position_texture"),
            (3, "FLOAT_2D", "median_texture"),
            (4, "UINT_2D", "main_geometric_texture"),
            (5, "UINT_2D", "patch_geometric_texture"),
            (6, "UINT_2D", "main_weighted_texture"),
            (7, "UINT_2D", "patch_weighted_texture"),
        ),
        images=(
            (
                0,
                "R32UI",
                "UINT_2D",
                "reduction_image",
                {"READ", "WRITE"},
            ),
        ),
        constants=(
            ("IVEC2", "image_size"),
            ("INT", "band_count"),
            ("INT", "band_offset"),
            ("FLOAT", "attach_radius"),
            ("FLOAT", "band_width"),
            ("FLOAT", "fixed_scale"),
        ),
        source=_GRAPH_REDUCE_SOURCE,
    )
    growth = _create_shader(
        gpu_module,
        local_group_size=tile_size,
        samplers=(
            (0, "FLOAT_2D", "classification_texture"),
            (1, "FLOAT_2D", "position_texture"),
            (2, "FLOAT_2D", "median_texture"),
            (3, "UINT_2D", "reduction_texture"),
            (4, "UINT_2D", "main_geometric_texture"),
            (5, "UINT_2D", "patch_geometric_texture"),
            (6, "UINT_2D", "main_weighted_texture"),
            (7, "UINT_2D", "patch_weighted_texture"),
        ),
        images=((0, "R32F", "FLOAT_2D", "growth_image"),),
        constants=(
            ("IVEC2", "image_size"),
            ("INT", "band_count"),
            ("INT", "band_offset"),
            ("FLOAT", "attach_radius"),
            ("FLOAT", "band_width"),
            ("FLOAT", "attach_strength"),
            ("FLOAT", "corridor_slack"),
            ("FLOAT", "softness_reach"),
            ("FLOAT", "fixed_scale"),
        ),
        source=_GRAPH_GROWTH_SOURCE,
    )
    shaders = {
        "initialize": initialize,
        "frontier": frontier,
        "clear": clear,
        "median": median,
        "reduce": reduce,
        "growth": growth,
    }
    _SHADER_CACHE[key] = shaders
    return shaders


def _compile_patch_component_shaders(gpu_module):
    key = (id(gpu_module), "patch_component")
    shaders = _SHADER_CACHE.get(key)
    if shaders is not None:
        return shaders
    tile_size = (TILE_GROUP_SIZE, TILE_GROUP_SIZE, 1)
    roi_constants = (
        ("IVEC2", "roi_min"),
        ("IVEC2", "roi_size"),
        ("IVEC2", "image_size"),
    )
    initialize = _create_shader(
        gpu_module,
        local_group_size=tile_size,
        samplers=((0, "FLOAT_2D", "classification_texture"),),
        images=(
            (0, "R32UI", "UINT_2D", "label_image"),
            (1, "R32UI", "UINT_2D", "root_marker_image"),
        ),
        constants=roi_constants,
        source=_PATCH_LABEL_INIT_SOURCE,
    )
    hook = _create_shader(
        gpu_module,
        local_group_size=tile_size,
        samplers=(),
        images=((0, "R32UI", "UINT_2D", "label_image", {"READ", "WRITE"}),),
        constants=roi_constants,
        source=_PATCH_HOOK_SOURCE,
    )
    compress = _create_shader(
        gpu_module,
        local_group_size=tile_size,
        samplers=(),
        images=((0, "R32UI", "UINT_2D", "label_image", {"READ", "WRITE"}),),
        constants=roi_constants,
        source=_PATCH_COMPRESS_SOURCE,
    )
    mark_seeds = _create_shader(
        gpu_module,
        local_group_size=tile_size,
        samplers=(
            (0, "UINT_2D", "label_texture"),
            (1, "FLOAT_2D", "seed_texture"),
        ),
        images=((0, "R32UI", "UINT_2D", "root_marker_image", {"READ", "WRITE"}),),
        constants=roi_constants,
        source=_PATCH_MARK_SEEDS_SOURCE,
    )
    output = _create_shader(
        gpu_module,
        local_group_size=tile_size,
        samplers=(
            (0, "UINT_2D", "label_texture"),
            (1, "UINT_2D", "root_marker_texture"),
        ),
        images=((0, "R32F", "FLOAT_2D", "component_image"),),
        constants=roi_constants,
        source=_PATCH_OUTPUT_SOURCE,
    )
    apply = _create_shader(
        gpu_module,
        local_group_size=tile_size,
        samplers=(
            (0, "FLOAT_2D", "classification_texture"),
            (1, "FLOAT_2D", "component_texture"),
        ),
        images=((0, "RGBA32F", "FLOAT_2D", "filtered_image"),),
        constants=(("IVEC2", "image_size"),),
        source=_PATCH_APPLY_SOURCE,
    )
    shaders = {
        "initialize": initialize,
        "hook": hook,
        "compress": compress,
        "mark_seeds": mark_seeds,
        "output": output,
        "apply": apply,
    }
    _SHADER_CACHE[key] = shaders
    return shaders


def _compile_compose_shader(gpu_module):
    key = (id(gpu_module), "compose_mask")
    shader = _SHADER_CACHE.get(key)
    if shader is not None:
        return shader
    shader = _create_shader(
        gpu_module,
        local_group_size=(TILE_GROUP_SIZE, TILE_GROUP_SIZE, 1),
        samplers=(
            (0, "FLOAT_2D", "classification_texture"),
            (1, "FLOAT_2D", "component_texture"),
            (2, "FLOAT_2D", "dynamic_growth_texture"),
            (3, "FLOAT_2D", "static_mask_texture"),
        ),
        images=((0, "R32F", "FLOAT_2D", "mask_image"),),
        constants=(
            ("IVEC2", "image_size"),
            ("IVEC2", "structure_size"),
            ("INT", "use_dynamic_growth"),
        ),
        source=_COMPOSE_MASK_SOURCE,
    )
    _SHADER_CACHE[key] = shader
    return shader


class ExactMaskSDFSession:
    def __init__(
        self,
        image,
        mask,
        *,
        width,
        height,
        edge_softness,
        gpu_module,
    ):
        if np is None:
            raise GPUToonSDFError("NumPy is required for GPU SDF initialization")
        self.gpu_module = gpu_module
        self.image = image
        self.width = int(width)
        self.height = int(height)
        if min(self.width, self.height) <= 0:
            raise ValueError("GPU SDF dimensions must be positive")
        if max(self.width, self.height) > MAX_SDF_DIMENSION:
            raise ValueError(
                f"GPU SDF supports dimensions up to {MAX_SDF_DIMENSION}"
            )
        values = np.asarray(mask, dtype=np.float32).reshape(-1)
        if values.size != self.width * self.height:
            raise ValueError("GPU SDF mask size does not match image dimensions")
        self.edge_softness = max(float(edge_softness), 0.0)
        self.mask_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "R32F",
            values,
        )
        self.row_distance_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "R32F",
        )
        self.inside_distance_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "R32F",
        )
        self.outside_distance_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "R32F",
        )
        self.completion_texture = _texture(gpu_module, 1, 1, "R32F", (0.0,))
        self.display_texture = gpu_module.texture.from_image(image)
        self.shaders = _compile_shaders(gpu_module, self.display_texture.format)
        self.dispatch_count = 0
        self.render_count = 0
        self.cpu_readback_count = 0
        self.completion_readback_count = 0
        self._frame_token = 0.0
        self.closed = False

    def _ensure_open(self):
        if self.closed:
            raise GPUToonSDFError("GPU SDF session is closed")

    def _dispatch_lines(self, shader, count):
        self.gpu_module.compute.dispatch(
            shader,
            max(1, math.ceil(int(count) / LINE_GROUP_SIZE)),
            1,
            1,
        )
        self.dispatch_count += 1

    def _distance_pass(self, invert, target):
        row = self.shaders["row"]
        row.bind()
        row.uniform_sampler("mask_texture", self.mask_texture)
        row.image("row_distance_image", self.row_distance_texture)
        row.uniform_int("image_size", (self.width, self.height))
        row.uniform_int("invert_mask", int(bool(invert)))
        self._dispatch_lines(row, self.height)

        column = self.shaders["column"]
        column.bind()
        column.uniform_sampler(
            "row_distance_texture",
            self.row_distance_texture,
        )
        column.image("distance_image", target)
        column.uniform_int("image_size", (self.width, self.height))
        self._dispatch_lines(column, self.width)

    def render_latest(self):
        self._ensure_open()
        try:
            self._distance_pass(False, self.inside_distance_texture)
            self._distance_pass(True, self.outside_distance_texture)
            # Native live previews optionally retain the unthresholded distance
            # field for screen-fragment reconstruction. Other consumers keep
            # the existing grayscale atlas and its exact output contract.
            preview = getattr(self, "field_shader", None) or self.shaders["preview"]
            preview.bind()
            if getattr(self, "field_texture", None) is not None:
                preview.image("field_image", self.field_texture)
                self.bind_fragment_field(preview)
            preview.uniform_sampler("mask_texture", self.mask_texture)
            preview.uniform_sampler(
                "inside_distance_texture",
                self.inside_distance_texture,
            )
            preview.uniform_sampler(
                "outside_distance_texture",
                self.outside_distance_texture,
            )
            preview.image("preview_image", self.display_texture)
            preview.uniform_int("image_size", (self.width, self.height))
            preview.uniform_float("edge_softness", self.edge_softness)
            self.gpu_module.compute.dispatch(
                preview,
                max(1, math.ceil(self.width / TILE_GROUP_SIZE)),
                max(1, math.ceil(self.height / TILE_GROUP_SIZE)),
                1,
            )
            self.dispatch_count += 1
            self._dispatch_completion_fence()
        except Exception as exc:
            raise GPUToonSDFError(f"GPU SDF dispatch failed: {exc}") from exc
        self.render_count += 1
        return True

    def _dispatch_completion_fence(self):
        self._frame_token += 1.0
        completion_fence = self.shaders["completion_fence"]
        completion_fence.bind()
        completion_fence.image("completion_image", self.completion_texture)
        completion_fence.uniform_float("frame_token", self._frame_token)
        self.gpu_module.compute.dispatch(completion_fence, 1, 1, 1)
        self.dispatch_count += 1

    def synchronize_commands_for_test(self):
        self._ensure_open()
        self._dispatch_completion_fence()
        return self.synchronize_for_test()

    def synchronize_for_test(self):
        """Wait for the submitted frame without transferring the preview image."""
        self._ensure_open()
        self.completion_readback_count += 1
        values = np.asarray(self.completion_texture.read(), dtype=np.float32)
        return float(values.reshape(-1)[0])

    def read_preview_rgba(self):
        self._ensure_open()
        self.cpu_readback_count += 1
        return np.asarray(self.display_texture.read(), dtype=np.float32).reshape(-1)

    def close(self):
        if self.closed:
            return
        self.mask_texture = None
        self.row_distance_texture = None
        self.inside_distance_texture = None
        self.outside_distance_texture = None
        self.completion_texture = None
        self.display_texture = None
        self.shaders = None
        self.closed = True


def _vector_texture_values(vectors, width, height, *, covered=None):
    values = np.zeros((int(width) * int(height), 4), dtype=np.float32)
    source = np.asarray(vectors, dtype=np.float32).reshape((-1, 3))
    if source.shape[0] != values.shape[0]:
        raise ValueError("GPU SDF vector field size does not match image dimensions")
    values[:, :3] = source
    if covered is None:
        values[:, 3] = 1.0
    else:
        coverage = np.asarray(covered, dtype=np.float32).reshape(-1)
        if coverage.size != values.shape[0]:
            raise ValueError("GPU SDF coverage size does not match image dimensions")
        values[:, 3] = coverage
    return values.reshape(-1)


def _frame_texture_values(object_frames, width, height, *, covered_mask=None):
    """Pack each shared triangle frame once, then gather its covered texels."""
    count = int(width) * int(height)
    if len(object_frames) != count:
        raise ValueError("GPU SDF tangent frame size does not match image dimensions")
    # Rasterized texels share the same immutable per-triangle frame. This map
    # is per call: edited/replaced frames are never reused across mesh changes.
    identities = {id(None): 0}
    rows = [((1., 0., 0.), (0., 1., 0.), (0., 0., 1.))]
    indices = np.empty(count, dtype=np.intp)
    for index, frame in enumerate(object_frames):
        key = id(frame)
        row = identities.get(key)
        if row is None:
            axes = frame[0] if len(frame) == 2 and len(frame[0]) == 3 else frame
            row = len(rows)
            rows.append(tuple(tuple(float(value) for value in axis) for axis in axes))
            identities[key] = row
        indices[index] = row
    axes = np.asarray(rows, dtype=np.float32)[indices]
    covered = (indices != 0).astype(np.float32)
    if covered_mask is not None:
        covered = np.asarray(covered_mask, dtype=np.float32).reshape(-1)
        if covered.size != count:
            raise ValueError("GPU SDF coverage size does not match image dimensions")
    packed = np.empty((3, count, 4), dtype=np.float32)
    packed[:, :, :3] = axes.transpose(1, 0, 2)
    packed[:, :, 3] = covered
    return tuple(packed[i].reshape(-1) for i in range(3))


def _static_mask_texture_values(
    primary_region,
    mirrored_region,
    main_growth,
    patch_growth,
    width,
    height,
    *,
    initial_main=None,
    adjacency=None,
    recovery_mask=None,
):
    count = int(width) * int(height)
    values = np.empty((count, 4), dtype=np.float32)
    for channel, source in enumerate((primary_region, mirrored_region)):
        data = np.asarray(source, dtype=np.float32).reshape(-1)
        if data.size != count:
            raise ValueError("GPU SDF static mask size does not match image dimensions")
        values[:, channel] = data
    main_growth_values = np.asarray(main_growth, dtype=np.bool_).reshape(-1)
    patch_growth_values = np.asarray(patch_growth, dtype=np.bool_).reshape(-1)
    if main_growth_values.size != count or patch_growth_values.size != count:
        raise ValueError("GPU SDF growth mask size does not match image dimensions")
    combined_growth = main_growth_values | patch_growth_values
    values[:, 2] = combined_growth.astype(np.float32)
    recovery = np.zeros(count, dtype=np.bool_)
    if recovery_mask is not None:
        recovery = np.asarray(recovery_mask, dtype=np.bool_).reshape(-1)
        if recovery.size != count:
            raise ValueError("GPU SDF recovery mask size does not match image dimensions")
    elif initial_main is not None:
        initial_main_values = np.asarray(initial_main, dtype=np.bool_).reshape(-1)
        if initial_main_values.size != count:
            raise ValueError("GPU SDF initial main mask size does not match image dimensions")
        if adjacency is not None and len(adjacency) == count:
            for index in np.flatnonzero(initial_main_values & ~combined_growth):
                recovery[index] = any(
                    combined_growth[int(neighbor)] for neighbor in adjacency[int(index)]
                )
        else:
            growth_2d = combined_growth.reshape((int(height), int(width)))
            neighbor_growth = np.zeros_like(growth_2d)
            neighbor_growth[1:, :] |= growth_2d[:-1, :]
            neighbor_growth[:-1, :] |= growth_2d[1:, :]
            neighbor_growth[:, 1:] |= growth_2d[:, :-1]
            neighbor_growth[:, :-1] |= growth_2d[:, 1:]
            recovery = initial_main_values & neighbor_growth.reshape(-1)
    values[:, 3] = recovery.astype(np.float32)
    return values.reshape(-1)


class PatchComponentSession:
    def __init__(self, gpu_module, width, height, seed, roi, iterations):
        self.gpu_module = gpu_module
        self.width = int(width)
        self.height = int(height)
        self.roi_min = (int(roi[0]), int(roi[1]))
        self.roi_size = (int(roi[2]), int(roi[3]))
        self.iterations = max(0, int(iterations))
        self.rounds = min(
            16,
            max(4, int(math.ceil(math.log2(max(self.roi_size)))) + 2),
        )
        values = np.asarray(seed, dtype=np.float32).reshape(-1)
        if values.size != self.width * self.height:
            raise ValueError("GPU patch seed size does not match image dimensions")
        self.seed_texture = _texture(
            gpu_module, self.width, self.height, "R32F", values
        )
        self.label_texture = _texture(
            gpu_module, self.width, self.height, "R32UI"
        )
        self.root_marker_texture = _texture(
            gpu_module, self.width, self.height, "R32UI"
        )
        self.component_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "R32F",
            np.zeros(values.size, dtype=np.float32),
        )
        self.filtered_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F"
        )
        self.shaders = _compile_patch_component_shaders(gpu_module)
        self.current_texture = self.component_texture
        self.closed = False

    def _dispatch_roi(self, shader):
        self.gpu_module.compute.dispatch(
            shader,
            max(1, math.ceil(self.roi_size[0] / TILE_GROUP_SIZE)),
            max(1, math.ceil(self.roi_size[1] / TILE_GROUP_SIZE)),
            1,
        )

    def filter(self, classification_texture, *, write_filtered=False):
        if self.closed:
            raise GPUToonSDFError("GPU patch component session is closed")
        initialize = self.shaders["initialize"]
        initialize.bind()
        initialize.uniform_sampler("classification_texture", classification_texture)
        initialize.image("label_image", self.label_texture)
        initialize.image("root_marker_image", self.root_marker_texture)
        initialize.uniform_int("roi_min", self.roi_min)
        initialize.uniform_int("roi_size", self.roi_size)
        initialize.uniform_int("image_size", (self.width, self.height))
        self._dispatch_roi(initialize)
        for _index in range(self.rounds):
            hook = self.shaders["hook"]
            hook.bind()
            hook.image("label_image", self.label_texture)
            hook.uniform_int("roi_min", self.roi_min)
            hook.uniform_int("roi_size", self.roi_size)
            hook.uniform_int("image_size", (self.width, self.height))
            self._dispatch_roi(hook)
            compress = self.shaders["compress"]
            compress.bind()
            compress.image("label_image", self.label_texture)
            compress.uniform_int("roi_min", self.roi_min)
            compress.uniform_int("roi_size", self.roi_size)
            compress.uniform_int("image_size", (self.width, self.height))
            self._dispatch_roi(compress)
        mark_seeds = self.shaders["mark_seeds"]
        mark_seeds.bind()
        mark_seeds.uniform_sampler("label_texture", self.label_texture)
        mark_seeds.uniform_sampler("seed_texture", self.seed_texture)
        mark_seeds.image("root_marker_image", self.root_marker_texture)
        mark_seeds.uniform_int("roi_min", self.roi_min)
        mark_seeds.uniform_int("roi_size", self.roi_size)
        mark_seeds.uniform_int("image_size", (self.width, self.height))
        self._dispatch_roi(mark_seeds)
        output = self.shaders["output"]
        output.bind()
        output.uniform_sampler("label_texture", self.label_texture)
        output.uniform_sampler("root_marker_texture", self.root_marker_texture)
        output.image("component_image", self.component_texture)
        output.uniform_int("roi_min", self.roi_min)
        output.uniform_int("roi_size", self.roi_size)
        output.uniform_int("image_size", (self.width, self.height))
        self._dispatch_roi(output)
        current = self.component_texture
        self.current_texture = current
        if not write_filtered:
            return current
        apply_shader = self.shaders["apply"]
        apply_shader.bind()
        apply_shader.uniform_sampler("classification_texture", classification_texture)
        apply_shader.uniform_sampler("component_texture", current)
        apply_shader.image("filtered_image", self.filtered_texture)
        apply_shader.uniform_int("image_size", (self.width, self.height))
        self.gpu_module.compute.dispatch(
            apply_shader,
            max(1, math.ceil(self.width / TILE_GROUP_SIZE)),
            max(1, math.ceil(self.height / TILE_GROUP_SIZE)),
            1,
        )
        return self.filtered_texture

    def close(self):
        if self.closed:
            return
        self.seed_texture = None
        self.label_texture = None
        self.root_marker_texture = None
        self.component_texture = None
        self.filtered_texture = None
        self.current_texture = None
        self.shaders = None
        self.closed = True


class DynamicGraphUnionSession:
    def __init__(
        self,
        normal_session,
        graph_data,
        *,
        selected_side,
        light,
        threshold,
        detail_depth_factor,
        gpu_module,
    ):
        self.gpu_module = gpu_module
        self.normal_session = normal_session
        self.width = int(graph_data["width"])
        self.height = int(graph_data["height"])
        self.max_degree = int(graph_data["max_degree"])
        self.band_count = int(graph_data["band_count"])
        self.band_offset = int(graph_data["band_offset"])
        self.band_width = float(graph_data["band_width"])
        self.position_min = float(graph_data["position_min"])
        self.position_max = float(graph_data["position_max"])
        self.distance_iterations = int(graph_data["distance_iterations"])
        self.attach_radius = float(graph_data["attach_radius"])
        self.attach_strength = float(graph_data["attach_strength"])
        self.corridor_slack = float(graph_data["corridor_slack"])
        self.softness_reach = float(graph_data["softness_reach"])
        self.fixed_scale = 1000000000.0
        self.selected_side = int(selected_side)
        self.light = tuple(float(value) for value in light)
        self.threshold = float(threshold)
        self.detail_depth_factor = float(detail_depth_factor)
        self.source_width = int(normal_session.width)
        self.source_height = int(normal_session.height)
        count = self.width * self.height
        tangent, bitangent, normal = _frame_texture_values(
            graph_data["object_frames"],
            self.width,
            self.height,
            covered_mask=graph_data["covered"],
        )
        self.source_tangent_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "RGBA32F",
            _vector_texture_values(
                graph_data["source_tangent"], self.width, self.height
            ),
        )
        self.curve_tangent_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "RGBA32F",
            _vector_texture_values(
                graph_data["curve_tangent"], self.width, self.height
            ),
        )
        self.tangent_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F", tangent
        )
        self.bitangent_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F", bitangent
        )
        self.normal_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F", normal
        )
        zeros = np.zeros(count, dtype=np.float32)
        self.region_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "RGBA32F",
            _static_mask_texture_values(
                graph_data["primary_region"],
                graph_data["mirrored_region"],
                zeros,
                zeros,
                self.width,
                self.height,
            ),
        )
        self.classification_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F"
        )
        self.patch_session = PatchComponentSession(
            gpu_module,
            self.width,
            self.height,
            graph_data["initial_patch"],
            graph_data["patch_roi"],
            graph_data["patch_iterations"],
        )
        self.graph_static_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "RGBA32F",
            graph_data["graph_static"],
        )
        adjacency_values, atlas_width, atlas_height, nodes_per_row = (
            _pack_node_rows(
                graph_data["adjacency"], count, self.max_degree
            )
        )
        edge_values, edge_width, edge_height, edge_nodes_per_row = (
            _pack_node_rows(
                graph_data["edge_lengths"], count, self.max_degree
            )
        )
        if (
            edge_width != atlas_width
            or edge_height != atlas_height
            or edge_nodes_per_row != nodes_per_row
        ):
            raise GPUToonSDFError("Graph adjacency atlas layout mismatch")
        self.nodes_per_row = nodes_per_row
        self.adjacency_texture, adjacency_upload = _integer_texture(
            gpu_module,
            atlas_width,
            atlas_height,
            adjacency_values,
        )
        self.edge_length_texture = _texture(
            gpu_module,
            edge_width,
            edge_height,
            "R32F",
            edge_values,
        )
        self.position_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "R32F",
            graph_data["positions"],
        )
        position_order = np.argsort(
            np.asarray(graph_data["positions"], dtype=np.float32).reshape(-1),
            kind="stable",
        )
        self.position_order_texture, position_order_upload = _integer_texture(
            gpu_module,
            self.width,
            self.height,
            position_order,
        )
        self.median_texture = _texture(gpu_module, 1, 1, "R32F")
        self.integer_upload_textures = (adjacency_upload, position_order_upload)
        self.cost_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F"
        )
        self.main_geometric_texture = _texture(
            gpu_module, self.width, self.height, "R32UI"
        )
        self.patch_geometric_texture = _texture(
            gpu_module, self.width, self.height, "R32UI"
        )
        self.main_weighted_texture = _texture(
            gpu_module, self.width, self.height, "R32UI"
        )
        self.patch_weighted_texture = _texture(
            gpu_module, self.width, self.height, "R32UI"
        )
        self.frontier_texture = _texture(
            gpu_module, self.width, self.height, "R32UI"
        )
        self.growth_texture = _texture(
            gpu_module, self.width, self.height, "R32F", zeros
        )
        self.reduction_texture = _texture(
            gpu_module,
            self.band_count + 1,
            1,
            "R32UI",
            np.full(self.band_count + 1, np.uint32(0xFFFFFFFF)),
        )
        self.classify_shader = _compile_classify_shader(gpu_module, "RGBA32F")
        self.shaders = _compile_graph_shaders(gpu_module)
        self.dispatch_count = 0
        self.render_count = 0
        self.closed = False

    def _dispatch_tiles(self, shader):
        self.gpu_module.compute.dispatch(
            shader,
            max(1, math.ceil(self.width / TILE_GROUP_SIZE)),
            max(1, math.ceil(self.height / TILE_GROUP_SIZE)),
            1,
        )
        self.dispatch_count += 1

    def _classify(self):
        shader = self.classify_shader
        shader.bind()
        shader.uniform_sampler(
            "canonical_texture", self.normal_session.canonical_texture
        )
        shader.uniform_sampler(
            "source_tangent_texture", self.source_tangent_texture
        )
        shader.uniform_sampler(
            "curve_tangent_texture", self.curve_tangent_texture
        )
        shader.uniform_sampler("tangent_texture", self.tangent_texture)
        shader.uniform_sampler("bitangent_texture", self.bitangent_texture)
        shader.uniform_sampler("normal_texture", self.normal_texture)
        shader.uniform_sampler("static_mask_texture", self.region_texture)
        shader.uniform_sampler("dynamic_growth_texture", self.growth_texture)
        shader.image("mask_image", self.classification_texture)
        shader.uniform_int("image_size", (self.width, self.height))
        shader.uniform_int("source_size", (self.source_width, self.source_height))
        shader.uniform_float("light", self.light)
        shader.uniform_float("threshold", self.threshold)
        shader.uniform_float("detail_depth_factor", self.detail_depth_factor)
        shader.uniform_int("selected_side", self.selected_side)
        shader.uniform_int("output_mode", 1)
        shader.uniform_int("use_dynamic_growth", 0)
        shader.uniform_int("structure_size", (self.width, self.height))
        self._dispatch_tiles(shader)

    def render_latest(self):
        if self.closed:
            raise GPUToonSDFError("GPU graph session is closed")
        self._classify()
        filtered_classification = self.patch_session.filter(
            self.classification_texture,
            write_filtered=True,
        )
        initialize = self.shaders["initialize"]
        initialize.bind()
        initialize.uniform_sampler(
            "classification_texture", filtered_classification
        )
        initialize.uniform_sampler(
            "graph_static_texture", self.graph_static_texture
        )
        initialize.uniform_sampler("adjacency_texture", self.adjacency_texture)
        initialize.image("cost_image", self.cost_texture)
        initialize.image("main_geometric_image", self.main_geometric_texture)
        initialize.image("patch_geometric_image", self.patch_geometric_texture)
        initialize.image("main_weighted_image", self.main_weighted_texture)
        initialize.image("patch_weighted_image", self.patch_weighted_texture)
        initialize.image("frontier_image", self.frontier_texture)
        initialize.uniform_int("image_size", (self.width, self.height))
        initialize.uniform_int("max_degree", self.max_degree)
        initialize.uniform_int("nodes_per_row", self.nodes_per_row)
        initialize.uniform_float("threshold", self.threshold)
        self._dispatch_tiles(initialize)

        frontier = self.shaders["frontier"]
        for _index in range(self.distance_iterations):
            frontier.bind()
            frontier.uniform_sampler("cost_texture", self.cost_texture)
            frontier.uniform_sampler("adjacency_texture", self.adjacency_texture)
            frontier.uniform_sampler("edge_length_texture", self.edge_length_texture)
            frontier.image("main_geometric_image", self.main_geometric_texture)
            frontier.image("patch_geometric_image", self.patch_geometric_texture)
            frontier.image("main_weighted_image", self.main_weighted_texture)
            frontier.image("patch_weighted_image", self.patch_weighted_texture)
            frontier.image("frontier_image", self.frontier_texture)
            frontier.uniform_int("image_size", (self.width, self.height))
            frontier.uniform_int("max_degree", self.max_degree)
            frontier.uniform_int("nodes_per_row", self.nodes_per_row)
            frontier.uniform_float("fixed_scale", self.fixed_scale)
            self._dispatch_tiles(frontier)

        median = self.shaders["median"]
        median.bind()
        median.uniform_sampler("cost_texture", self.cost_texture)
        median.uniform_sampler("position_texture", self.position_texture)
        median.uniform_sampler(
            "position_order_texture", self.position_order_texture
        )
        median.image("median_image", self.median_texture)
        median.uniform_int("image_size", (self.width, self.height))
        median.uniform_float("position_min", self.position_min)
        median.uniform_float("position_max", self.position_max)
        median.uniform_int("node_count", self.width * self.height)
        self.gpu_module.compute.dispatch(median, 1, 1, 1)
        self.dispatch_count += 1

        clear = self.shaders["clear"]
        clear.bind()
        clear.image("reduction_image", self.reduction_texture)
        clear.uniform_int("reduction_count", self.band_count + 1)
        self.gpu_module.compute.dispatch(
            clear,
            max(1, math.ceil((self.band_count + 1) / LINE_GROUP_SIZE)),
            1,
            1,
        )
        self.dispatch_count += 1

        reduce = self.shaders["reduce"]
        reduce.bind()
        reduce.uniform_sampler(
            "classification_texture", filtered_classification
        )
        reduce.uniform_sampler("cost_texture", self.cost_texture)
        reduce.uniform_sampler("position_texture", self.position_texture)
        reduce.uniform_sampler("median_texture", self.median_texture)
        reduce.uniform_sampler("main_geometric_texture", self.main_geometric_texture)
        reduce.uniform_sampler("patch_geometric_texture", self.patch_geometric_texture)
        reduce.uniform_sampler("main_weighted_texture", self.main_weighted_texture)
        reduce.uniform_sampler("patch_weighted_texture", self.patch_weighted_texture)
        reduce.image("reduction_image", self.reduction_texture)
        reduce.uniform_int("image_size", (self.width, self.height))
        reduce.uniform_int("band_count", self.band_count)
        reduce.uniform_int("band_offset", self.band_offset)
        reduce.uniform_float("attach_radius", self.attach_radius)
        reduce.uniform_float("band_width", self.band_width)
        reduce.uniform_float("fixed_scale", self.fixed_scale)
        self._dispatch_tiles(reduce)

        growth = self.shaders["growth"]
        growth.bind()
        growth.uniform_sampler(
            "classification_texture", filtered_classification
        )
        growth.uniform_sampler("position_texture", self.position_texture)
        growth.uniform_sampler("median_texture", self.median_texture)
        growth.uniform_sampler("reduction_texture", self.reduction_texture)
        growth.uniform_sampler("main_geometric_texture", self.main_geometric_texture)
        growth.uniform_sampler("patch_geometric_texture", self.patch_geometric_texture)
        growth.uniform_sampler("main_weighted_texture", self.main_weighted_texture)
        growth.uniform_sampler("patch_weighted_texture", self.patch_weighted_texture)
        growth.image("growth_image", self.growth_texture)
        growth.uniform_int("image_size", (self.width, self.height))
        growth.uniform_int("band_count", self.band_count)
        growth.uniform_int("band_offset", self.band_offset)
        growth.uniform_float("attach_radius", self.attach_radius)
        growth.uniform_float("band_width", self.band_width)
        growth.uniform_float("attach_strength", self.attach_strength)
        growth.uniform_float("corridor_slack", self.corridor_slack)
        growth.uniform_float("softness_reach", self.softness_reach)
        growth.uniform_float("fixed_scale", self.fixed_scale)
        self._dispatch_tiles(growth)
        self.render_count += 1
        return self.growth_texture

    def read_distances_for_test(self):
        textures = (
            self.main_geometric_texture,
            self.patch_geometric_texture,
            self.main_weighted_texture,
            self.patch_weighted_texture,
        )
        values = []
        for texture in textures:
            encoded = np.asarray(texture.read(), dtype=np.uint32).reshape(-1)
            decoded = encoded.astype(np.float64) / self.fixed_scale
            decoded[encoded == np.uint32(0xFFFFFFFF)] = 1.0e20
            values.append(decoded)
        return np.stack(values, axis=1)

    def close(self):
        if self.closed:
            return
        for name in (
            "source_tangent_texture",
            "curve_tangent_texture",
            "tangent_texture",
            "bitangent_texture",
            "normal_texture",
            "region_texture",
            "classification_texture",
            "graph_static_texture",
            "adjacency_texture",
            "edge_length_texture",
            "position_texture",
            "position_order_texture",
            "median_texture",
            "cost_texture",
            "main_geometric_texture",
            "patch_geometric_texture",
            "main_weighted_texture",
            "patch_weighted_texture",
            "frontier_texture",
            "growth_texture",
            "reduction_texture",
            "integer_upload_textures",
        ):
            setattr(self, name, None)
        self.shaders = None
        self.classify_shader = None
        self.patch_session.close()
        self.patch_session = None
        self.normal_session = None
        self.closed = True


class DirectNormalSDFSession(ExactMaskSDFSession):
    def __init__(
        self,
        normal_session,
        image,
        *,
        width,
        height,
        curve_tangent,
        source_tangent,
        object_frames,
        covered_mask,
        primary_region,
        mirrored_region,
        main_growth,
        patch_growth,
        initial_main,
        adjacency,
        recovery_mask,
        graph_data,
        component_data,
        selected_side,
        light,
        threshold,
        detail_depth_factor,
        edge_softness,
        gpu_module,
    ):
        super().__init__(
            image,
            np.zeros(int(width) * int(height), dtype=np.float32),
            width=width,
            height=height,
            edge_softness=edge_softness,
            gpu_module=gpu_module,
        )
        if normal_session is None or getattr(normal_session, "canonical_texture", None) is None:
            self.close()
            raise ValueError("GPU SDF requires a live canonical normal texture")
        self.normal_session = normal_session
        self.canonical_texture = normal_session.canonical_texture
        self.source_width = int(normal_session.width)
        self.source_height = int(normal_session.height)
        tangent_values, bitangent_values, normal_values = _frame_texture_values(
            object_frames, self.width, self.height, covered_mask=covered_mask
        )
        self.source_tangent_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "RGBA32F",
            _vector_texture_values(source_tangent, self.width, self.height),
        )
        self.curve_tangent_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "RGBA32F",
            _vector_texture_values(curve_tangent, self.width, self.height),
        )
        self.tangent_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F", tangent_values
        )
        self.bitangent_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F", bitangent_values
        )
        self.normal_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F", normal_values
        )
        self.static_mask_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "RGBA32F",
            _static_mask_texture_values(
                primary_region,
                mirrored_region,
                main_growth,
                patch_growth,
                self.width,
                self.height,
                initial_main=initial_main,
                adjacency=adjacency,
                recovery_mask=recovery_mask,
            ),
        )
        side = str(selected_side).upper()
        self.selected_side = 0 if side == "PRIMARY" else 1 if side == "MIRRORED" else -1
        light_values = np.asarray(light, dtype=np.float32).reshape(3)
        magnitude = float(np.linalg.norm(light_values))
        self.light = (
            light_values / magnitude
            if magnitude > 1.0e-8
            else np.asarray((0.0, 0.0, 1.0), dtype=np.float32)
        )
        self.threshold = float(threshold)
        self.detail_depth_factor = max(0.0, float(detail_depth_factor))
        self.component_session = None
        self.classification_texture = None
        self.compose_shader = None
        if component_data is not None:
            self.component_session = PatchComponentSession(
                gpu_module,
                self.width,
                self.height,
                component_data["initial_patch"],
                component_data["patch_roi"],
                component_data["patch_iterations"],
            )
            self.classification_texture = _texture(
                gpu_module, self.width, self.height, "RGBA32F"
            )
            self.classify_shader = _compile_classify_shader(
                gpu_module, "RGBA32F"
            )
            self.compose_shader = _compile_compose_shader(gpu_module)
        else:
            self.classify_shader = _compile_classify_shader(gpu_module)
        self.graph_session = (
            DynamicGraphUnionSession(
                normal_session,
                graph_data,
                selected_side=self.selected_side,
                light=self.light,
                threshold=self.threshold,
                detail_depth_factor=self.detail_depth_factor,
                gpu_module=gpu_module,
            )
            if graph_data is not None
            else None
        )

    def render_latest(self):
        self._ensure_open()
        if (
            self.normal_session is None
            or getattr(self.normal_session, "canonical_texture", None) is None
        ):
            raise GPUToonSDFError("Canonical normal texture is no longer available")
        self.canonical_texture = self.normal_session.canonical_texture
        try:
            dynamic_growth = self.mask_texture
            if self.graph_session is not None:
                dynamic_growth = self.graph_session.render_latest()
            shader = self.classify_shader
            shader.bind()
            shader.uniform_sampler("canonical_texture", self.canonical_texture)
            shader.uniform_sampler(
                "source_tangent_texture",
                self.source_tangent_texture,
            )
            shader.uniform_sampler(
                "curve_tangent_texture",
                self.curve_tangent_texture,
            )
            shader.uniform_sampler("tangent_texture", self.tangent_texture)
            shader.uniform_sampler("bitangent_texture", self.bitangent_texture)
            shader.uniform_sampler("normal_texture", self.normal_texture)
            shader.uniform_sampler("static_mask_texture", self.static_mask_texture)
            shader.uniform_sampler("dynamic_growth_texture", dynamic_growth)
            shader.image(
                "mask_image",
                self.classification_texture
                if self.component_session is not None
                else self.mask_texture,
            )
            shader.uniform_int("image_size", (self.width, self.height))
            shader.uniform_int(
                "source_size",
                (self.source_width, self.source_height),
            )
            shader.uniform_float("light", tuple(float(value) for value in self.light))
            shader.uniform_float("threshold", self.threshold)
            shader.uniform_float(
                "detail_depth_factor",
                self.detail_depth_factor,
            )
            shader.uniform_int("selected_side", self.selected_side)
            shader.uniform_int("output_mode", int(self.component_session is not None))
            shader.uniform_int(
                "use_dynamic_growth", int(self.graph_session is not None)
            )
            shader.uniform_int(
                "structure_size",
                (
                    self.graph_session.width,
                    self.graph_session.height,
                )
                if self.graph_session is not None
                else (self.width, self.height),
            )
            self.gpu_module.compute.dispatch(
                shader,
                max(1, math.ceil(self.width / TILE_GROUP_SIZE)),
                max(1, math.ceil(self.height / TILE_GROUP_SIZE)),
                1,
            )
            self.dispatch_count += 1
            if self.component_session is not None:
                component_texture = self.component_session.filter(
                    self.classification_texture
                )
                compose = self.compose_shader
                compose.bind()
                compose.uniform_sampler(
                    "classification_texture", self.classification_texture
                )
                compose.uniform_sampler("component_texture", component_texture)
                compose.uniform_sampler("dynamic_growth_texture", dynamic_growth)
                compose.uniform_sampler(
                    "static_mask_texture", self.static_mask_texture
                )
                compose.image("mask_image", self.mask_texture)
                compose.uniform_int("image_size", (self.width, self.height))
                compose.uniform_int(
                    "structure_size",
                    (
                        self.graph_session.width,
                        self.graph_session.height,
                    )
                    if self.graph_session is not None
                    else (self.width, self.height),
                )
                compose.uniform_int(
                    "use_dynamic_growth", int(self.graph_session is not None)
                )
                self.gpu_module.compute.dispatch(
                    compose,
                    max(1, math.ceil(self.width / TILE_GROUP_SIZE)),
                    max(1, math.ceil(self.height / TILE_GROUP_SIZE)),
                    1,
                )
                self.dispatch_count += 1
        except Exception as exc:
            raise GPUToonSDFError(
                f"GPU direct normal classification failed: {exc}"
            ) from exc
        return super().render_latest()

    def read_mask(self):
        self._ensure_open()
        self.cpu_readback_count += 1
        return np.asarray(self.mask_texture.read(), dtype=np.float32).reshape(-1)

    def close(self):
        if self.closed:
            return
        self.normal_session = None
        self.canonical_texture = None
        self.source_tangent_texture = None
        self.curve_tangent_texture = None
        self.tangent_texture = None
        self.bitangent_texture = None
        self.normal_texture = None
        self.static_mask_texture = None
        self.classification_texture = None
        self.classify_shader = None
        self.compose_shader = None
        if self.component_session is not None:
            self.component_session.close()
        self.component_session = None
        if self.graph_session is not None:
            self.graph_session.close()
        self.graph_session = None
        super().close()


def begin_mask_session(
    image,
    mask,
    *,
    width,
    height,
    edge_softness,
    gpu_module=None,
):
    gpu_module = _gpu if gpu_module is None else gpu_module
    if gpu_module is None:
        raise GPUToonSDFError("Blender GPU module is unavailable")
    return ExactMaskSDFSession(
        image,
        mask,
        width=width,
        height=height,
        edge_softness=edge_softness,
        gpu_module=gpu_module,
    )


def begin_session(
    normal_session,
    image,
    *,
    width,
    height,
    curve_tangent,
    source_tangent,
    object_frames,
    primary_region,
    mirrored_region,
    main_growth,
    patch_growth,
    selected_side,
    light,
    threshold,
    detail_depth_factor,
    edge_softness,
    covered_mask=None,
    initial_main=None,
    adjacency=None,
    recovery_mask=None,
    graph_data=None,
    component_data=None,
    gpu_module=None,
):
    gpu_module = _gpu if gpu_module is None else gpu_module
    if gpu_module is None:
        raise GPUToonSDFError("Blender GPU module is unavailable")
    return DirectNormalSDFSession(
        normal_session,
        image,
        width=width,
        height=height,
        curve_tangent=curve_tangent,
        source_tangent=source_tangent,
        object_frames=object_frames,
        covered_mask=covered_mask,
        primary_region=primary_region,
        mirrored_region=mirrored_region,
        main_growth=main_growth,
        patch_growth=patch_growth,
        initial_main=initial_main,
        adjacency=adjacency,
        recovery_mask=recovery_mask,
        graph_data=graph_data,
        component_data=component_data,
        selected_side=selected_side,
        light=light,
        threshold=threshold,
        detail_depth_factor=detail_depth_factor,
        edge_softness=edge_softness,
        gpu_module=gpu_module,
    )


def end_session(session):
    if session is not None:
        session.close()


def clear_shader_cache():
    count = len(_SHADER_CACHE)
    _SHADER_CACHE.clear()
    return count
