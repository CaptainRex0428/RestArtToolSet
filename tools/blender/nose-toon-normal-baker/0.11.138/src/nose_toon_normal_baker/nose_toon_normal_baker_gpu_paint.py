from __future__ import annotations

import atexit
import math

try:
    import numpy as np
except ImportError:
    np = None

try:
    import gpu as _gpu
except ImportError:
    _gpu = None

try:
    import bpy as _bpy
except ImportError:
    _bpy = None


NORMAL_IMAGE_NAME = "Nose_Toon_Normal_Detail_Normal"
NEUTRAL_RGBA = (0.5, 0.5, 1.0, 0.5)
BACKENDS = {"AUTO", "GPU_COMPUTE", "CPU_LEGACY"}
MIN_BLENDER_VERSION = (5, 2, 0)


def _capability_status(capabilities, names, label):
    for name in names:
        try:
            query = getattr(capabilities, name, None)
        except Exception as exc:
            return False, f"GPU {label} capability query failed: {exc}"
        if not callable(query):
            continue
        try:
            supported = bool(query())
        except Exception as exc:
            return False, f"GPU {label} capability query failed: {exc}"
        if not supported:
            return False, f"GPU {label} is unavailable"
        return True, ""
    return False, f"GPU {label} capability query is unavailable"


def _runtime_blender_version():
    if _bpy is None:
        return None
    try:
        return tuple(int(part) for part in _bpy.app.version[:3])
    except (AttributeError, TypeError, ValueError):
        return None


def availability_status(gpu_module=None):
    blender_version = _runtime_blender_version()
    if blender_version is None:
        return (
            False,
            "Blender version is unavailable; Blender 5.2 or newer is required "
            "for GPU compute normal painting",
        )
    if blender_version < MIN_BLENDER_VERSION:
        detected = ".".join(str(part) for part in blender_version)
        return (
            False,
            "Blender 5.2 or newer is required for GPU compute normal painting; "
            f"detected {detected}",
        )

    gpu_module = _gpu if gpu_module is None else gpu_module
    if gpu_module is None:
        return False, "GPU module is unavailable"
    try:
        capabilities = getattr(gpu_module, "capabilities", None)
    except Exception as exc:
        return False, f"GPU capabilities are unavailable: {exc}"
    if capabilities is None:
        return False, "GPU capabilities are unavailable"

    available, reason = _capability_status(
        capabilities,
        ("compute_shader_support_get", "compute_shader_support"),
        "compute shader",
    )
    if not available:
        return False, reason
    available, reason = _capability_status(
        capabilities,
        (
            "shader_image_load_store_support_get",
            "image_load_store_support_get",
        ),
        "image load/store",
    )
    if not available:
        return False, reason
    return True, "GPU compute backend available"


def is_available(gpu_module=None):
    return availability_status(gpu_module)[0]


def select_backend(requested, gpu_module=None):
    requested = str(requested).upper()
    if requested not in BACKENDS:
        raise ValueError(f"Unsupported normal paint backend: {requested}")
    if requested == "CPU_LEGACY":
        return "CPU_LEGACY", "CPU legacy backend selected"

    available, reason = availability_status(gpu_module)
    if available:
        return "GPU_COMPUTE", reason
    if requested == "GPU_COMPUTE":
        return "ERROR", reason
    return "CPU_LEGACY", reason


def _positive_size(value, label):
    try:
        size = int(value)
        is_integral = float(value) == size
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError(f"{label} must be a positive integer") from exc
    if size <= 0 or not is_integral:
        raise ValueError(f"{label} must be a positive integer")
    return size


def _flat_values(values, expected_size, label):
    if np is not None:
        try:
            result = np.asarray(values, dtype=np.float32).reshape(-1)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"{label} values are invalid") from exc
        if result.size != expected_size:
            raise ValueError(f"{label} dimensions do not match")
        return result
    try:
        result = [float(value) for value in values]
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} values are invalid") from exc
    if len(result) != expected_size:
        raise ValueError(f"{label} dimensions do not match")
    return result


def _rgba_values(rgba):
    if np is not None:
        try:
            result = np.asarray(rgba, dtype=np.float32).reshape(-1)
        except (TypeError, ValueError) as exc:
            raise ValueError("RGBA values are invalid") from exc
        if result.size == 0 or result.size % 4:
            raise ValueError("RGBA dimensions do not match")
        return result
    try:
        result = [float(value) for value in rgba]
    except (TypeError, ValueError) as exc:
        raise ValueError("RGBA values are invalid") from exc
    if not result or len(result) % 4:
        raise ValueError("RGBA dimensions do not match")
    return result


def neutral_normal_rgba(pixel_count):
    pixel_count = _positive_size(pixel_count, "Pixel count")
    if np is not None:
        return np.tile(np.asarray(NEUTRAL_RGBA, dtype=np.float32), pixel_count)
    return list(NEUTRAL_RGBA) * pixel_count


def identity_gradient_transform(pixel_count):
    pixel_count = _positive_size(pixel_count, "Pixel count")
    if np is not None:
        return np.tile(
            np.asarray((1.0, 0.0, 0.0, 1.0), dtype=np.float32),
            pixel_count,
        )
    return [1.0, 0.0, 0.0, 1.0] * pixel_count


def height_to_normal_rgba(
    values,
    width,
    height,
    amplitude,
    *,
    gradient_transform=None,
    surface_mask=None,
):
    width = _positive_size(width, "Width")
    height = _positive_size(height, "Height")
    source = _flat_values(values, width * height, "Height")
    amplitude = float(amplitude)

    if np is not None:
        alpha = source.reshape(height, width)
        signed = (alpha - 0.5) * 2.0
        covered = (
            np.ones((height, width), dtype=np.bool_)
            if surface_mask is None
            else _flat_values(surface_mask, width * height, "Surface mask")
            .reshape(height, width)
            .astype(np.bool_)
        )
        left_values = np.concatenate((signed[:, :1], signed[:, :-1]), axis=1)
        right_values = np.concatenate((signed[:, 1:], signed[:, -1:]), axis=1)
        down_values = np.concatenate((signed[:1, :], signed[:-1, :]), axis=0)
        up_values = np.concatenate((signed[1:, :], signed[-1:, :]), axis=0)
        left_mask = np.concatenate((covered[:, :1], covered[:, :-1]), axis=1)
        right_mask = np.concatenate((covered[:, 1:], covered[:, -1:]), axis=1)
        down_mask = np.concatenate((covered[:1, :], covered[:-1, :]), axis=0)
        up_mask = np.concatenate((covered[1:, :], covered[-1:, :]), axis=0)
        left = np.where(left_mask, left_values, signed)
        right = np.where(right_mask, right_values, signed)
        down = np.where(down_mask, down_values, signed)
        up = np.where(up_mask, up_values, signed)
        du = (right - left) * (0.5 * (width - 1) * amplitude)
        dv = (up - down) * (0.5 * (height - 1) * amplitude)
        transform = (
            identity_gradient_transform(width * height)
            if gradient_transform is None
            else _flat_values(
                gradient_transform,
                width * height * 4,
                "Gradient transform",
            )
        ).reshape(height, width, 4)
        tangent_du = transform[:, :, 0] * du + transform[:, :, 1] * dv
        tangent_dv = transform[:, :, 2] * du + transform[:, :, 3] * dv
        normals = np.stack(
            (-tangent_du, -tangent_dv, np.ones_like(signed)),
            axis=-1,
        )
        lengths = np.linalg.norm(normals, axis=-1, keepdims=True)
        normals /= np.where(lengths > 1.0e-12, lengths, 1.0)
        normals[~covered] = (0.0, 0.0, 1.0)
        output = np.empty((height, width, 4), dtype=np.float32)
        output[:, :, :3] = normals * 0.5 + 0.5
        output[:, :, 3] = alpha
        return output.reshape(-1)

    signed = [(value - 0.5) * 2.0 for value in source]
    transforms = (
        identity_gradient_transform(width * height)
        if gradient_transform is None
        else _flat_values(
            gradient_transform,
            width * height * 4,
            "Gradient transform",
        )
    )
    covered = (
        [True] * (width * height)
        if surface_mask is None
        else [
            bool(value)
            for value in _flat_values(surface_mask, width * height, "Surface mask")
        ]
    )
    output = []
    for y in range(height):
        for x in range(width):
            index = y * width + x
            center = signed[index]

            def sample(nx, ny):
                if nx < 0 or nx >= width or ny < 0 or ny >= height:
                    return center
                neighbor = ny * width + nx
                return signed[neighbor] if covered[neighbor] else center

            left = sample(x - 1, y)
            right = sample(x + 1, y)
            down = sample(x, y - 1)
            up = sample(x, y + 1)
            du = (right - left) * 0.5 * (width - 1) * amplitude
            dv = (up - down) * 0.5 * (height - 1) * amplitude
            transform_index = index * 4
            tangent_du = (
                transforms[transform_index] * du
                + transforms[transform_index + 1] * dv
            )
            tangent_dv = (
                transforms[transform_index + 2] * du
                + transforms[transform_index + 3] * dv
            )
            normal = (
                (-tangent_du, -tangent_dv, 1.0)
                if covered[index]
                else (0.0, 0.0, 1.0)
            )
            length = math.sqrt(sum(component * component for component in normal))
            nx, ny, nz = (component / length for component in normal)
            output.extend(
                (nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5, source[index])
            )
    return output


def height_to_normal_rgba_roi(
    values,
    width,
    height,
    amplitude,
    bounds,
    *,
    gradient_transform=None,
    surface_mask=None,
):
    """Resolve a changed height ROI plus its one-pixel normal derivative halo."""
    width = _positive_size(width, "Width")
    height = _positive_size(height, "Height")
    amplitude = float(amplitude)

    def validate_count(source_values, expected_size, label):
        if np is not None and isinstance(source_values, np.ndarray):
            count = int(source_values.size)
        else:
            try:
                count = len(source_values)
            except (TypeError, ValueError) as exc:
                raise ValueError(
                    f"{label} values must support indexed ROI access"
                ) from exc
        if count != expected_size:
            raise ValueError(f"{label} dimensions do not match")

    def local_window(
        source_values,
        window_x0,
        window_y0,
        window_x1,
        window_y1,
        components,
        label,
    ):
        validate_count(source_values, width * height * components, label)
        local_width = window_x1 - window_x0
        local_height = window_y1 - window_y0
        local_shape = (
            (local_height, local_width)
            if components == 1
            else (local_height, local_width, components)
        )
        if (
            np is not None
            and isinstance(source_values, np.ndarray)
            and source_values.flags.c_contiguous
        ):
            full_shape = (
                (height, width)
                if components == 1
                else (height, width, components)
            )
            full_view = source_values.reshape(full_shape)
            return full_view[
                window_y0:window_y1,
                window_x0:window_x1,
            ]

        indexed_values = (
            source_values.flat
            if np is not None and isinstance(source_values, np.ndarray)
            else source_values
        )
        local_values = []
        try:
            for row in range(window_y0, window_y1):
                row_start = (row * width + window_x0) * components
                row_end = (row * width + window_x1) * components
                for index in range(row_start, row_end):
                    local_values.append(float(indexed_values[index]))
        except (IndexError, KeyError, TypeError, ValueError) as exc:
            raise ValueError(f"{label} values are invalid") from exc
        if np is not None:
            return np.asarray(local_values, dtype=np.float32).reshape(local_shape)
        return local_values

    validate_count(values, width * height, "Height")
    if surface_mask is not None:
        validate_count(surface_mask, width * height, "Surface mask")
    if gradient_transform is not None:
        validate_count(
            gradient_transform,
            width * height * 4,
            "Gradient transform",
        )
    x0, y0, x1, y1 = (int(value) for value in bounds)
    x0 = max(0, min(width, x0))
    y0 = max(0, min(height, y0))
    x1 = max(0, min(width, x1))
    y1 = max(0, min(height, y1))
    if x0 >= x1 or y0 >= y1:
        empty = np.empty(0, dtype=np.float32) if np is not None else []
        return None, empty
    x0 = max(0, x0 - 1)
    y0 = max(0, y0 - 1)
    x1 = min(width, x1 + 1)
    y1 = min(height, y1 + 1)
    roi_width = x1 - x0
    roi_height = y1 - y0
    sample_x0 = max(0, x0 - 1)
    sample_y0 = max(0, y0 - 1)
    sample_x1 = min(width, x1 + 1)
    sample_y1 = min(height, y1 + 1)
    sample_width = sample_x1 - sample_x0

    if np is not None:
        alpha = np.asarray(
            local_window(
                values,
                sample_x0,
                sample_y0,
                sample_x1,
                sample_y1,
                1,
                "Height",
            ),
            dtype=np.float32,
        )
        signed = (alpha - 0.5) * 2.0
        covered = (
            np.ones(alpha.shape, dtype=np.bool_)
            if surface_mask is None
            else np.asarray(
                local_window(
                    surface_mask,
                    sample_x0,
                    sample_y0,
                    sample_x1,
                    sample_y1,
                    1,
                    "Surface mask",
                )
            ).astype(np.bool_, copy=False)
        )
        xs = np.arange(x0, x1, dtype=np.int64)
        ys = np.arange(y0, y1, dtype=np.int64)
        local_xs = xs - sample_x0
        local_ys = ys - sample_y0
        center = signed[np.ix_(local_ys, local_xs)]
        left_x = np.maximum(xs - 1, 0) - sample_x0
        right_x = np.minimum(xs + 1, width - 1) - sample_x0
        down_y = np.maximum(ys - 1, 0) - sample_y0
        up_y = np.minimum(ys + 1, height - 1) - sample_y0
        left = np.where(
            covered[np.ix_(local_ys, left_x)],
            signed[np.ix_(local_ys, left_x)],
            center,
        )
        right = np.where(
            covered[np.ix_(local_ys, right_x)],
            signed[np.ix_(local_ys, right_x)],
            center,
        )
        down = np.where(
            covered[np.ix_(down_y, local_xs)],
            signed[np.ix_(down_y, local_xs)],
            center,
        )
        up = np.where(
            covered[np.ix_(up_y, local_xs)],
            signed[np.ix_(up_y, local_xs)],
            center,
        )
        du = (right - left) * (0.5 * (width - 1) * amplitude)
        dv = (up - down) * (0.5 * (height - 1) * amplitude)
        transform = (
            identity_gradient_transform(roi_width * roi_height)
            if gradient_transform is None
            else np.asarray(
                local_window(
                    gradient_transform,
                    x0,
                    y0,
                    x1,
                    y1,
                    4,
                    "Gradient transform",
                ),
                dtype=np.float32,
            )
        ).reshape(roi_height, roi_width, 4)
        tangent_du = transform[:, :, 0] * du + transform[:, :, 1] * dv
        tangent_dv = transform[:, :, 2] * du + transform[:, :, 3] * dv
        normals = np.stack(
            (-tangent_du, -tangent_dv, np.ones_like(center)),
            axis=-1,
        )
        lengths = np.linalg.norm(normals, axis=-1, keepdims=True)
        normals /= np.where(lengths > 1.0e-12, lengths, 1.0)
        roi_covered = covered[np.ix_(local_ys, local_xs)]
        normals[~roi_covered] = (0.0, 0.0, 1.0)
        output = np.empty((roi_height, roi_width, 4), dtype=np.float32)
        output[:, :, :3] = normals * 0.5 + 0.5
        output[:, :, 3] = alpha[np.ix_(local_ys, local_xs)]
        return (x0, y0, x1, y1), output.reshape(-1)

    source = local_window(
        values,
        sample_x0,
        sample_y0,
        sample_x1,
        sample_y1,
        1,
        "Height",
    )
    signed = [(value - 0.5) * 2.0 for value in source]
    transforms = (
        identity_gradient_transform(roi_width * roi_height)
        if gradient_transform is None
        else local_window(
            gradient_transform,
            x0,
            y0,
            x1,
            y1,
            4,
            "Gradient transform",
        )
    )
    covered = (
        [True] * len(source)
        if surface_mask is None
        else [
            bool(value)
            for value in local_window(
                surface_mask,
                sample_x0,
                sample_y0,
                sample_x1,
                sample_y1,
                1,
                "Surface mask",
            )
        ]
    )
    output = []
    for y in range(y0, y1):
        for x in range(x0, x1):
            index = (y - sample_y0) * sample_width + (x - sample_x0)
            center = signed[index]

            def sample(nx, ny):
                nx = max(0, min(width - 1, nx))
                ny = max(0, min(height - 1, ny))
                neighbor = (
                    (ny - sample_y0) * sample_width + (nx - sample_x0)
                )
                return signed[neighbor] if covered[neighbor] else center

            du = (
                sample(x + 1, y) - sample(x - 1, y)
            ) * 0.5 * (width - 1) * amplitude
            dv = (
                sample(x, y + 1) - sample(x, y - 1)
            ) * 0.5 * (height - 1) * amplitude
            roi_index = (y - y0) * roi_width + (x - x0)
            transform_index = roi_index * 4
            tangent_du = (
                transforms[transform_index] * du
                + transforms[transform_index + 1] * dv
            )
            tangent_dv = (
                transforms[transform_index + 2] * du
                + transforms[transform_index + 3] * dv
            )
            normal = (
                (-tangent_du, -tangent_dv, 1.0)
                if covered[index]
                else (0.0, 0.0, 1.0)
            )
            length = math.sqrt(sum(component * component for component in normal))
            nx, ny, nz = (component / length for component in normal)
            output.extend(
                (nx * 0.5 + 0.5, ny * 0.5 + 0.5, nz * 0.5 + 0.5, source[index])
            )
    return (x0, y0, x1, y1), output


LOCAL_GROUP_SIZE = 8
MAX_BATCH_STAMPS = 32
BASIC_BRUSH_MODES = {"RAISE", "LOWER", "SMOOTH", "RESTORE", "PAINT_HEIGHT", "FILL"}
ADVANCED_BRUSH_MODES = {
    "DRAG",
    "FLATTEN",
    "TILT",
    "RIDGE",
    "GROOVE",
    "PINCH",
    "EXPAND",
    "MATCH_NORMAL",
    "EDGE_SOFTEN",
    "EDGE_SHARPEN",
    "CLONE",
    "TOON_PUSH",
    "SMEAR", "RELAX", "AMPLIFY", "ATTENUATE", "TWIST", "PLANE",
}
BRUSH_MODE_IDS = {
    "RAISE": 0,
    "LOWER": 1,
    "SMOOTH": 2,
    "RESTORE": 3,
    "RIDGE": 4,
    "GROOVE": 5,
    "FLATTEN": 6,
    "TILT": 7,
    "TOON_PUSH": 8,
    "DRAG": 9,
    "PINCH": 10,
    "EXPAND": 11,
    "MATCH_NORMAL": 12,
    "CLONE": 13,
    "EDGE_SOFTEN": 14,
    "EDGE_SHARPEN": 15,
    "SMEAR": 16, "RELAX": 17, "AMPLIFY": 18, "ATTENUATE": 19,
    "TWIST": 20, "PLANE": 21,
    "PAINT_HEIGHT": 22, "FILL": 23,
}
SHADOW_BRUSH_MODES = {"SHADOW_DRAG", "SHADOW_EXPAND", "SHADOW_CONTRACT", "SHADOW_SMOOTH"}
SURFACE_BRUSH_MODES = {"RAISE", "LOWER", "SMOOTH", "RESTORE"}
BRUSH_MODE_IDS.update({name: 24+i for i,name in enumerate(sorted(SHADOW_BRUSH_MODES))})
ALL_COMPUTE_BRUSH_MODES = set(BRUSH_MODE_IDS) | {"FREEZE_MASK"}
_SHADER_CACHE = {}


def clear_shader_cache(*, gpu_module=None):
    """Release cached shaders after sessions end, while their context is valid.

    Task 4 must call this during add-on unregister or before recreating the GPU
    context, after ending every session owned by that context.
    """
    module_id = None if gpu_module is None else id(gpu_module)
    keys = [
        key
        for key in _SHADER_CACHE
        if module_id is None or key[0] == module_id
    ]
    for key in keys:
        _SHADER_CACHE.pop(key)
    import sys
    sculpt = sys.modules.get(__package__ + ".nose_toon_normal_baker_shadow_sculpt")
    if sculpt is not None:
        sculpt.clear_shader_cache(gpu_module)
    surface = sys.modules.get(__package__ + ".nose_toon_normal_baker_normal_surface")
    if surface is not None:
        surface.clear_shader_cache(gpu_module)
    return len(keys)


atexit.register(clear_shader_cache)


class GPUNormalPaintError(RuntimeError):
    """Focused GPU backend failure that callers can use for CPU fallback."""


class StrokeCommand:
    def __init__(
        self,
        mode,
        center_uv,
        radius,
        strength,
        falloff,
        pressure=1.0,
        mirrored_uv=None,
        mirrored_previous_uv=None,
        mirrored_stroke_origin_uv=None,
        mirrored_sample_uv=None,
        previous_uv=None,
        stroke_origin_uv=None,
        sample_uv=None,
        thaw=False,
        stroke_start=False,
        screen_matrix=None,
        screen_center=None,
        screen_size=None,
        screen_radius=None,
        twist_angle=None,
        hardness=0.,
        shape="CIRCLE",
        aspect=.5,
        rotation=0.,
        target_height=.75,
        pixel_tip=False,
        shadow_reverse=False,
        shadow_screen_previous=None,
        shadow_mirrored_screen_center=None,
        shadow_mirrored_screen_previous=None,
    ):
        self.mode = mode
        self.center_uv = center_uv
        self.radius = radius
        self.strength = strength
        self.falloff = falloff
        self.pressure = pressure
        self.mirrored_uv = mirrored_uv
        self.mirrored_previous_uv = mirrored_previous_uv
        self.mirrored_stroke_origin_uv = mirrored_stroke_origin_uv
        self.mirrored_sample_uv = mirrored_sample_uv
        self.previous_uv = previous_uv
        self.stroke_origin_uv = stroke_origin_uv
        self.sample_uv = sample_uv
        self.thaw = thaw
        self.stroke_start = stroke_start
        self.screen_matrix = screen_matrix
        self.screen_center = screen_center
        self.screen_size = screen_size
        self.screen_radius = screen_radius
        self.twist_angle = twist_angle
        self.hardness = hardness
        self.shape = str(shape).upper()
        self.aspect = aspect
        self.rotation = rotation
        self.target_height = target_height
        self.pixel_tip = bool(pixel_tip)
        self.shadow_reverse = bool(shadow_reverse)
        self.shadow_screen_previous=shadow_screen_previous
        self.shadow_mirrored_screen_center=shadow_mirrored_screen_center
        self.shadow_mirrored_screen_previous=shadow_mirrored_screen_previous


class StrokeResult:
    def __init__(
        self,
        dirty_bounds,
        estimated_changed_pixels,
        estimated_mirrored_pixels,
        gpu_dispatched,
    ):
        self.dirty_bounds = dirty_bounds
        self.estimated_changed_pixels = estimated_changed_pixels
        self.estimated_mirrored_pixels = estimated_mirrored_pixels
        self.gpu_dispatched = gpu_dispatched


_COPY_SOURCE = """
void main()
{
    ivec2 local = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(local, extent))) {
        return;
    }
    vec4 value = texelFetch(source_texture, source_origin + local, 0);
    imageStore(target_image, target_origin + local, value);
}
"""


_PREVIEW_RESAMPLE_SOURCE = """
vec4 source_at(ivec2 coordinate)
{
    return texelFetch(
        source_texture,
        clamp(coordinate, ivec2(0), source_size - ivec2(1)),
        0
    );
}

void main()
{
    ivec2 coordinate = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(coordinate, target_size))) {
        return;
    }
    vec2 source_pixel = (
        (vec2(coordinate) + vec2(0.5)) / vec2(target_size)
    ) * vec2(source_size) - vec2(0.5);
    ivec2 low = ivec2(floor(source_pixel));
    ivec2 high = low + ivec2(1);
    vec2 blend_value = fract(source_pixel);
    vec4 top = mix(
        source_at(low),
        source_at(ivec2(high.x, low.y)),
        blend_value.x
    );
    vec4 bottom = mix(
        source_at(ivec2(low.x, high.y)),
        source_at(high),
        blend_value.x
    );
    imageStore(target_image, coordinate, mix(top, bottom, blend_value.y));
}
"""


_BRUSH_SOURCE = """
bool position_inside_screen(vec4 position)
{
    if (position.a < 0.5) {
        return false;
    }
    vec4 projected = screen_clip.matrix * vec4(position.xyz, 1.0);
    if (projected.w <= 1.0e-6) {
        return false;
    }
    vec2 screen_pixel = (projected.xy / projected.w * 0.5 + 0.5) * screen_clip.size;
    return distance(screen_pixel, screen_clip.center) <= max(0.0, screen_clip.radius - 1.0);
}

bool inside_screen(ivec2 coordinate)
{
    if (screen_clip.enabled < 0.5) {
        return true;
    }
    return position_inside_screen(texelFetch(position_texture, coordinate, 0))
        || position_inside_screen(texelFetch(position_texture_secondary, coordinate, 0));
}

float alpha_at(sampler2D texture_value, ivec2 coordinate)
{
    ivec2 limited = clamp(coordinate, ivec2(0), image_size - ivec2(1));
    return texelFetch(texture_value, limited, 0).a;
}

float sample_alpha(sampler2D texture_value, vec2 coordinate)
{
    vec2 limited = clamp(coordinate, vec2(0.0), vec2(image_size - ivec2(1)));
    ivec2 low = ivec2(floor(limited));
    ivec2 high = min(low + ivec2(1), image_size - ivec2(1));
    vec2 blend_value = limited - vec2(low);
    float top = mix(alpha_at(texture_value, low), alpha_at(texture_value, ivec2(high.x, low.y)), blend_value.x);
    float bottom = mix(alpha_at(texture_value, ivec2(low.x, high.y)), alpha_at(texture_value, high), blend_value.x);
    return mix(top, bottom, blend_value.y);
}

float stamp_weight(vec2 pixel, vec2 stamp_center)
{
    float distance_value = distance(pixel, stamp_center);
    if (radius <= 0.0) {
        return distance_value <= 0.5 ? 1.0 : 0.0;
    }
    float normalized = clamp(1.0 - distance_value / radius, 0.0, 1.0);
    float smooth_value = normalized * normalized * (3.0 - 2.0 * normalized);
    return pow(smooth_value, max(0.05, falloff));
}

float allowed_average(ivec2 coordinate, bool use_mask)
{
    float total = 0.0;
    float count = 0.0;
    for (int offset_y = -1; offset_y <= 1; ++offset_y) {
        for (int offset_x = -1; offset_x <= 1; ++offset_x) {
            ivec2 neighbor = clamp(
                coordinate + ivec2(offset_x, offset_y),
                ivec2(0),
                image_size - ivec2(1)
            );
            float neighbor_mask = clamp(
                texelFetch(mask_texture, neighbor, 0).r,
                0.0,
                1.0
            );
            float neighbor_frozen = clamp(
                texelFetch(freeze_texture, neighbor, 0).r,
                0.0,
                1.0
            );
            bool allowed = !use_mask
                || (neighbor_mask > 0.0 && neighbor_frozen < 1.0);
            if (allowed) {
                total += alpha_at(canonical_texture, neighbor);
                count += 1.0;
            }
        }
    }
    return count > 0.0 ? total / count : alpha_at(canonical_texture, coordinate);
}

float sample_allowed(ivec2 coordinate)
{
    ivec2 limited = clamp(coordinate, ivec2(0), image_size - ivec2(1));
    return clamp(texelFetch(mask_texture, limited, 0).r, 0.0, 1.0)
        * (1.0 - clamp(texelFetch(freeze_texture, limited, 0).r, 0.0, 1.0));
}

float masked_alpha(sampler2D source, vec2 coordinate, float fallback)
{
    vec2 limited = clamp(coordinate, vec2(0), vec2(image_size - ivec2(1)));
    ivec2 low = ivec2(floor(limited));
    vec2 t = limited - vec2(low);
    float total = 0.0;
    float count = 0.0;
    for (int y = 0; y <= 1; ++y) {
        for (int x = 0; x <= 1; ++x) {
            ivec2 p = min(low + ivec2(x, y), image_size - ivec2(1));
            float w = (x == 0 ? 1.0-t.x : t.x) * (y == 0 ? 1.0-t.y : t.y)
                * sample_allowed(p);
            total += alpha_at(source, p) * w;
            count += w;
        }
    }
    return count > 1.e-8 ? total / count : fallback;
}

float wide_masked_mean(sampler2D source, ivec2 coordinate)
{
    int step_value = int(clamp(floor(radius * 0.125 + 0.5), 1.0, 8.0));
    float total = 0.0;
    float count = 0.0;
    for (int y = -2; y <= 2; ++y) {
        for (int x = -2; x <= 2; ++x) {
            ivec2 p = clamp(coordinate + ivec2(x, y) * step_value,
                            ivec2(0), image_size - ivec2(1));
            float w = sample_allowed(p);
            total += alpha_at(source, p) * w;
            count += w;
        }
    }
    return count > 1.e-8 ? total / count : alpha_at(source, coordinate);
}

void main()
{
    ivec2 local = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(local, bounds_extent))) {
        return;
    }
    ivec2 coordinate = bounds_origin + local;
    vec2 pixel = vec2(coordinate);
    float primary_weight = inside_screen(coordinate)
        ? stamp_weight(pixel, center_pixel) : 0.0;
    float mirror_weight = has_mirror != 0 ? stamp_weight(pixel, mirror_pixel) : 0.0;
    float radial_weight = mode == 23 ? 1.0 : max(primary_weight, mirror_weight);
    vec2 active_center = mirror_weight > primary_weight ? mirror_pixel : center_pixel;
    float paint_mask = clamp(texelFetch(mask_texture, coordinate, 0).r, 0.0, 1.0);
    float frozen = clamp(texelFetch(freeze_texture, coordinate, 0).r, 0.0, 1.0);
    float weight = radial_weight * paint_mask * (1.0 - frozen);
    float blend_value = clamp(amount * weight, 0.0, 1.0);
    vec4 before_rgba = texelFetch(canonical_texture, coordinate, 0);
    float before = before_rgba.a;
    float desired = before;
    // Skip neighborhood gathers for pixels outside the brush or fully frozen.
    if (blend_value <= 0.0) {
        imageStore(scratch_image, coordinate, before_rgba);
        return;
    }

    if (mode == 0 || mode == 4) {
        desired = before + 0.5 * amount * weight;
    }
    else if (mode == 1 || mode == 5) {
        desired = before - 0.5 * amount * weight;
    }
    else if (mode == 2) {
        desired = mix(before, allowed_average(coordinate, true), blend_value);
    }
    else if (mode == 3) {
        desired = mix(before, 0.5, blend_value);
    }
    else if (mode == 22 || mode == 23) {
        desired = mix(before, clamp(target_height, 0.0, 1.0), blend_value);
    }
    else if (mode == 6) {
        desired = mix(before, sample_alpha(reference_texture, sample_pixel), blend_value);
    }
    else if (mode == 7 || mode == 8) {
        vec2 anchor = has_previous != 0 ? previous_pixel : origin_pixel;
        vec2 delta = center_pixel - anchor;
        float delta_length = length(delta);
        if (delta_length > 1.0e-5) {
            vec2 direction_value = delta / delta_length;
            float ramp = dot(pixel - active_center, direction_value) / max(1.0, radius);
            float gain = mode == 7 ? 0.24 : 0.34;
            desired = before + gain * amount * weight * ramp;
        }
    }
    else if (mode == 9) {
        vec2 anchor = has_origin != 0 ? origin_pixel : previous_pixel;
        vec2 source_pixel = pixel - (center_pixel - anchor);
        desired = mix(before, sample_alpha(reference_texture, source_pixel), blend_value);
    }
    else if (mode == 10 || mode == 11) {
        vec2 direction_value = pixel - active_center;
        float warp = 0.45 * amount * weight;
        float scale_value = mode == 10 ? 1.0 + warp : max(0.2, 1.0 - warp);
        vec2 source_pixel = active_center + direction_value * scale_value;
        desired = mix(before, sample_alpha(reference_texture, source_pixel), blend_value);
    }
    else if (mode == 12) {
        float gradient_x = 0.5 * (
            sample_alpha(reference_texture, sample_pixel + vec2(1.0, 0.0))
            - sample_alpha(reference_texture, sample_pixel - vec2(1.0, 0.0))
        );
        float gradient_y = 0.5 * (
            sample_alpha(reference_texture, sample_pixel + vec2(0.0, 1.0))
            - sample_alpha(reference_texture, sample_pixel - vec2(0.0, 1.0))
        );
        float center_value = sample_alpha(canonical_texture, active_center);
        float matched = center_value
            + gradient_x * (pixel.x - active_center.x)
            + gradient_y * (pixel.y - active_center.y);
        desired = mix(before, matched, blend_value);
    }
    else if (mode == 13) {
        vec2 clone_offset = sample_pixel - origin_pixel;
        float cloned = sample_alpha(reference_texture, pixel + clone_offset);
        desired = mix(before, cloned, blend_value);
    }
    else if (mode == 14 || mode == 15) {
        float blurred = allowed_average(coordinate, false);
        float edge_value = mode == 14
            ? blurred
            : clamp(before + (before - blurred) * 1.75, 0.0, 1.0);
        desired = mix(before, edge_value, blend_value);
    }

    else if (mode == 16) {
        if (has_previous != 0) {
            vec2 source_pixel = pixel - (center_pixel - previous_pixel);
            desired = mix(before, masked_alpha(canonical_texture, source_pixel, before), blend_value);
        }
    }
    else if (mode == 17) {
        desired = mix(before, wide_masked_mean(canonical_texture, coordinate), blend_value);
    }
    else if (mode == 18 || mode == 19) {
        float mean_value = wide_masked_mean(reference_texture, coordinate);
        float gain = mode == 18 ? 1.8 : 0.25;
        float contrast = mean_value + (alpha_at(reference_texture, coordinate) - mean_value) * gain;
        desired = mix(before, contrast, blend_value);
    }
    else if (mode == 20 && has_origin != 0) {
        float angle = clamp(twist_angle, -3.14159265, 3.14159265);
        float cs = cos(angle);
        float sn = sin(angle);
        vec2 relative = pixel - origin_pixel;
        vec2 source_pixel = origin_pixel + vec2(cs*relative.x + sn*relative.y, -sn*relative.x + cs*relative.y);
        desired = mix(before, masked_alpha(reference_texture, source_pixel, before), blend_value);
    }
    else if (mode == 21 && has_origin != 0) {
        vec2 delta = center_pixel - origin_pixel;
        float delta_length = length(delta);
        if (delta_length > 1.e-5) {
            float anchor = masked_alpha(reference_texture, origin_pixel, 0.5);
            float ramp = dot(pixel - origin_pixel, delta / delta_length) / max(1.0, radius);
            desired = mix(before, anchor + 0.24 * ramp, blend_value);
        }
    }

    before_rgba.a = clamp(desired, 0.0, 1.0);
    imageStore(scratch_image, coordinate, before_rgba);
}
"""



_BATCH_BRUSH_SOURCE = """
bool position_inside_screen(vec4 position, vec2 cursor_center, float cursor_radius)
{
    if (position.a < 0.5) {
        return false;
    }
    vec4 projected = screen_clip.matrix * vec4(position.xyz, 1.0);
    if (projected.w <= 1.0e-6) {
        return false;
    }
    vec2 screen_pixel = (projected.xy / projected.w * 0.5 + 0.5) * screen_clip.size;
    return distance(screen_pixel, cursor_center) <= max(0.0, cursor_radius - 1.0);
}

bool inside_screen(ivec2 coordinate, vec4 screen_data)
{
    if (screen_data.w < 0.5) {
        return true;
    }
    return position_inside_screen(
        texelFetch(position_texture, coordinate, 0),
        screen_data.xy,
        screen_data.z
    ) || position_inside_screen(
        texelFetch(position_texture_secondary, coordinate, 0),
        screen_data.xy,
        screen_data.z
    );
}

float stamp_weight(vec2 pixel, vec2 stamp_center, float stamp_radius, float stamp_falloff)
{
    float distance_value = distance(pixel, stamp_center);
    if (stamp_radius <= 0.0) {
        return distance_value <= 0.5 ? 1.0 : 0.0;
    }
    float normalized = clamp(1.0 - distance_value / stamp_radius, 0.0, 1.0);
    float smooth_value = normalized * normalized * (3.0 - 2.0 * normalized);
    return pow(smooth_value, max(0.05, stamp_falloff));
}

void main()
{
    ivec2 local = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(local, bounds_extent))) {
        return;
    }
    ivec2 coordinate = bounds_origin + local;
    vec2 pixel = vec2(coordinate);
    float accumulated_amount = 0.0;
    for (int index = 0; index < int(batch_data.header.x); ++index) {
        vec4 primary = batch_data.primary[index];
        vec4 mirror_data = batch_data.mirror[index];
        vec4 screen_data = batch_data.screen[index];
        float primary_weight = inside_screen(coordinate, screen_data)
            ? stamp_weight(pixel, primary.xy, primary.z, mirror_data.w)
            : 0.0;
        float mirror_weight = mirror_data.z > 0.5
            ? stamp_weight(pixel, mirror_data.xy, primary.z, mirror_data.w)
            : 0.0;
        accumulated_amount += primary.w * max(primary_weight, mirror_weight);
    }
    float paint_mask = clamp(texelFetch(mask_texture, coordinate, 0).r, 0.0, 1.0);
    float frozen = clamp(texelFetch(freeze_texture, coordinate, 0).r, 0.0, 1.0);
    vec4 before_rgba = texelFetch(canonical_texture, coordinate, 0);
    before_rgba.a = clamp(
        before_rgba.a
        + batch_data.header.y * 0.5 * accumulated_amount * paint_mask * (1.0 - frozen),
        0.0,
        1.0
    );
    imageStore(scratch_image, coordinate, before_rgba);
}
"""

_FREEZE_SOURCE = """

bool position_inside_screen(vec4 position)
{
    if (position.a < 0.5) {
        return false;
    }
    vec4 projected = screen_clip.matrix * vec4(position.xyz, 1.0);
    if (projected.w <= 1.0e-6) {
        return false;
    }
    vec2 screen_pixel = (projected.xy / projected.w * 0.5 + 0.5) * screen_clip.size;
    return distance(screen_pixel, screen_clip.center) <= max(0.0, screen_clip.radius - 1.0);
}

bool inside_screen(ivec2 coordinate)
{
    if (screen_clip.enabled < 0.5) {
        return true;
    }
    return position_inside_screen(texelFetch(position_texture, coordinate, 0))
        || position_inside_screen(texelFetch(position_texture_secondary, coordinate, 0));
}

float stamp_weight(vec2 pixel, vec2 stamp_center)
{
    float distance_value = distance(pixel, stamp_center);
    if (radius <= 0.0) {
        return distance_value <= 0.5 ? 1.0 : 0.0;
    }
    float normalized = clamp(1.0 - distance_value / radius, 0.0, 1.0);
    float smooth_value = normalized * normalized * (3.0 - 2.0 * normalized);
    return pow(smooth_value, max(0.05, falloff));
}

void main()
{
    ivec2 local = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(local, bounds_extent))) {
        return;
    }
    ivec2 coordinate = bounds_origin + local;
    vec2 pixel = vec2(coordinate);
    float paint_mask = clamp(texelFetch(mask_texture, coordinate, 0).r, 0.0, 1.0);
    float primary_blend = clamp(
        amount * (inside_screen(coordinate) ? stamp_weight(pixel, center_pixel) : 0.0) * paint_mask,
        0.0,
        1.0
    );
    float mirror_blend = has_mirror != 0
        ? clamp(amount * stamp_weight(pixel, mirror_pixel) * paint_mask, 0.0, 1.0)
        : 0.0;
    float blend_value = 1.0 - (1.0 - primary_blend) * (1.0 - mirror_blend);
    float before = texelFetch(freeze_texture, coordinate, 0).r;
    float desired = thaw != 0 ? 0.0 : 1.0;
    imageStore(freeze_scratch_image, coordinate, vec4(mix(before, desired, blend_value)));
}
"""


_RESOLVE_SOURCE = """
bool position_inside_screen(vec4 position)
{
    if (position.a < 0.5) {
        return false;
    }
    vec4 projected = screen_clip.matrix * vec4(position.xyz, 1.0);
    if (projected.w <= 1.0e-6) {
        return false;
    }
    vec2 screen_pixel = (projected.xy / projected.w * 0.5 + 0.5) * screen_clip.size;
    return distance(screen_pixel, screen_clip.center) <= max(0.0, screen_clip.radius - 1.0);
}

bool inside_screen(ivec2 coordinate)
{
    if (screen_clip.enabled < 0.5) {
        return true;
    }
    return position_inside_screen(texelFetch(position_texture, coordinate, 0))
        || position_inside_screen(texelFetch(position_texture_secondary, coordinate, 0));
}

float stamp_weight(vec2 pixel, vec2 center)
{
    return radius > 0.0 ? clamp(1.0 - distance(pixel, center) / radius, 0.0, 1.0) : 0.0;
}

bool inside_brush(ivec2 coordinate)
{
    return all(greaterThanEqual(coordinate, brush_origin))
        && all(lessThan(coordinate, brush_origin + brush_extent));
}

float source_alpha(ivec2 coordinate)
{
    return inside_brush(coordinate)
        ? texelFetch(scratch_texture, coordinate, 0).a
        : texelFetch(canonical_texture, coordinate, 0).a;
}

float neighbor_alpha(ivec2 coordinate, float center_alpha)
{
    if (any(lessThan(coordinate, ivec2(0))) || any(greaterThanEqual(coordinate, image_size))) {
        return center_alpha;
    }
    if (texelFetch(surface_mask_texture, coordinate, 0).r <= 0.0) {
        return center_alpha;
    }
    return source_alpha(coordinate);
}

float initial_alpha(ivec2 coordinate, float center_alpha)
{
    if (any(lessThan(coordinate, ivec2(0))) || any(greaterThanEqual(coordinate, image_size))) {
        return center_alpha;
    }
    if (texelFetch(surface_mask_texture, coordinate, 0).r <= 0.0) {
        return center_alpha;
    }
    return texelFetch(base_texture, coordinate, 0).a;
}

void main()
{
    ivec2 local = ivec2(gl_GlobalInvocationID.xy);
    if (any(greaterThanEqual(local, resolve_extent))) {
        return;
    }
    ivec2 coordinate = resolve_origin + local;
    float footprint = max(
        inside_screen(coordinate) ? stamp_weight(vec2(coordinate), center_pixel) : 0.0,
        has_mirror != 0 ? stamp_weight(vec2(coordinate), mirror_pixel) : 0.0
    );
    if (footprint <= 0.0) {
        return;
    }
    float center_alpha = source_alpha(coordinate);
    if (texelFetch(surface_mask_texture, coordinate, 0).r <= 0.0
        || texelFetch(mask_texture, coordinate, 0).r <= 0.0) {
        return;
    }
    vec4 initial = texelFetch(base_texture, coordinate, 0);
    float left = neighbor_alpha(coordinate + ivec2(-1, 0), center_alpha);
    float right = neighbor_alpha(coordinate + ivec2(1, 0), center_alpha);
    float down = neighbor_alpha(coordinate + ivec2(0, -1), center_alpha);
    float up = neighbor_alpha(coordinate + ivec2(0, 1), center_alpha);
    float initial_left = initial_alpha(coordinate + ivec2(-1, 0), initial.a);
    float initial_right = initial_alpha(coordinate + ivec2(1, 0), initial.a);
    float initial_down = initial_alpha(coordinate + ivec2(0, -1), initial.a);
    float initial_up = initial_alpha(coordinate + ivec2(0, 1), initial.a);
    float du = (right - left - initial_right + initial_left) * float(max(0, image_size.x - 1)) * amplitude;
    float dv = (up - down - initial_up + initial_down) * float(max(0, image_size.y - 1)) * amplitude;
    vec4 transform_value = texelFetch(gradient_transform_texture, coordinate, 0);
    float tangent_du = transform_value.r * du + transform_value.g * dv;
    float tangent_dv = transform_value.b * du + transform_value.a * dv;
    vec3 detail_normal = normalize(vec3(-tangent_du, -tangent_dv, 1.0));
    vec3 base_normal = normalize(initial.rgb * 2.0 - 1.0);
    vec3 tangent_value = base_normal + vec3(0.0, 0.0, 1.0);
    vec3 adjusted_detail = detail_normal * vec3(-1.0, -1.0, 1.0);
    vec3 normal_value = normalize(
        tangent_value * dot(tangent_value, adjusted_detail) / max(1.0e-5, tangent_value.z)
        - adjusted_detail
    );
    vec4 resolved = vec4(normal_value * 0.5 + 0.5, center_alpha);
    imageStore(canonical_image, coordinate, resolved);
    imageStore(display_image, coordinate, resolved);
}
"""


_BATCH_RESOLVE_SOURCE = _RESOLVE_SOURCE.replace(
    """bool position_inside_screen(vec4 position)
{
    if (position.a < 0.5) {
        return false;
    }
    vec4 projected = screen_clip.matrix * vec4(position.xyz, 1.0);
    if (projected.w <= 1.0e-6) {
        return false;
    }
    vec2 screen_pixel = (projected.xy / projected.w * 0.5 + 0.5) * screen_clip.size;
    return distance(screen_pixel, screen_clip.center) <= max(0.0, screen_clip.radius - 1.0);
}

bool inside_screen(ivec2 coordinate)
{
    if (screen_clip.enabled < 0.5) {
        return true;
    }
    return position_inside_screen(texelFetch(position_texture, coordinate, 0))
        || position_inside_screen(texelFetch(position_texture_secondary, coordinate, 0));
}
""",
    """bool position_inside_screen(vec4 position, vec2 cursor_center, float cursor_radius)
{
    if (position.a < 0.5) {
        return false;
    }
    vec4 projected = screen_clip.matrix * vec4(position.xyz, 1.0);
    if (projected.w <= 1.0e-6) {
        return false;
    }
    vec2 screen_pixel = (projected.xy / projected.w * 0.5 + 0.5) * screen_clip.size;
    return distance(screen_pixel, cursor_center) <= max(0.0, cursor_radius - 1.0);
}

bool inside_screen(ivec2 coordinate, vec4 screen_data)
{
    if (screen_data.w < 0.5) {
        return true;
    }
    return position_inside_screen(
        texelFetch(position_texture, coordinate, 0),
        screen_data.xy,
        screen_data.z
    ) || position_inside_screen(
        texelFetch(position_texture_secondary, coordinate, 0),
        screen_data.xy,
        screen_data.z
    );
}
""",
).replace(
    """float stamp_weight(vec2 pixel, vec2 center)
{
    return radius > 0.0 ? clamp(1.0 - distance(pixel, center) / radius, 0.0, 1.0) : 0.0;
}
""",
    """float stamp_weight(vec2 pixel, vec2 center, float stamp_radius)
{
    return stamp_radius > 0.0
        ? clamp(1.0 - distance(pixel, center) / stamp_radius, 0.0, 1.0)
        : 0.0;
}

float batch_footprint(ivec2 coordinate)
{
    vec2 pixel = vec2(coordinate);
    float footprint = 0.0;
    for (int index = 0; index < int(batch_data.header.x); ++index) {
        vec4 primary = batch_data.primary[index];
        vec4 mirror_data = batch_data.mirror[index];
        vec4 screen_data = batch_data.screen[index];
        float primary_weight = inside_screen(coordinate, screen_data)
            ? stamp_weight(pixel, primary.xy, primary.z)
            : 0.0;
        float mirror_weight = mirror_data.z > 0.5
            ? stamp_weight(pixel, mirror_data.xy, primary.z)
            : 0.0;
        footprint = max(footprint, max(primary_weight, mirror_weight));
    }
    return footprint;
}
""",
).replace(
    """    float footprint = max(
        inside_screen(coordinate) ? stamp_weight(vec2(coordinate), center_pixel) : 0.0,
        has_mirror != 0 ? stamp_weight(vec2(coordinate), mirror_pixel) : 0.0
    );
""",
    """    float footprint = batch_footprint(coordinate);
""",
)


# Shared UBO footprint parameters keep all stamp variants on the same formula
# without using more push-constant space. Circle/zero hardness stays legacy.
_TIP_SOURCE = """
float tip_distance(vec2 delta) {
    float c=cos(screen_clip.tip.w), s=sin(screen_clip.tip.w);
    vec2 p=vec2(c*delta.x+s*delta.y,-s*delta.x+c*delta.y);
    int shape=int(screen_clip.tip.x);
    if (shape==1) return length(vec2(p.x,p.y/max(.1,screen_clip.tip.z)));
    if (shape==2) return max(abs(p.x),abs(p.y))*1.4142135623730951;
    if (shape==3) return abs(p.x)+abs(p.y);
    return length(delta);
}
float tip_weight(vec2 delta,float r,float exponent) {
    float d=tip_distance(delta);
    if(r<=0.) return d<=.5 ? 1.:0.;
    float hard=clamp(screen_clip.tip.y,0.,1.);
    if(hard>=1.) return d<r ? 1.:0.;
    float t=clamp((1.-d/r)/(1.-hard),0.,1.);
    return pow(t*t*(3.-2.*t),max(.05,exponent));
}
bool shaped_screen() {return screen_clip.enabled>.5 && screen_clip.pixel_tip<.5 && (screen_clip.tip.x>.5 || screen_clip.tip.y>0.);}
float position_tip(vec4 position,vec2 center,float r,float exponent) {
    if(position.a<.5)return 0.;
    vec4 projected=screen_clip.matrix*vec4(position.xyz,1.);
    if(projected.w<=1.e-6)return 0.;
    vec2 pixel=(projected.xy/projected.w*.5+.5)*screen_clip.size;
    return tip_weight(pixel-center,max(0.,r-1.),exponent);
}
float screen_tip(ivec2 coordinate,vec2 center,float r,float exponent) {
    return max(position_tip(texelFetch(position_texture,coordinate,0),center,r,exponent),
               position_tip(texelFetch(position_texture_secondary,coordinate,0),center,r,exponent));
}
"""


def _with_tip(source,batch=False,freeze=False):
    # UV-space fallback and mirror stamps use the same four shapes.
    start=source.index('float stamp_weight(');end=source.index('\n}',start)+2
    if batch:
        replacement='float stamp_weight(vec2 pixel,vec2 stamp_center,float stamp_radius,float stamp_falloff) {return tip_weight(pixel-stamp_center,stamp_radius,stamp_falloff);}'
    else:replacement='float stamp_weight(vec2 pixel,vec2 stamp_center) {return tip_weight(pixel-stamp_center,radius,falloff);}'
    original=source[start:end]
    # Keep the legacy circle formula literally intact on the default branch;
    # GPU reciprocal/FMA reassociation would otherwise perturb default strokes.
    old_body=original[original.index('{')+1:original.rindex('}')]
    replacement=replacement.replace('return tip_weight(', 'if(screen_clip.tip.x>.5 || screen_clip.tip.y>0.) return tip_weight(')
    replacement=replacement[:-1]+old_body+'}'
    source=source[:start]+replacement+source[end:]
    if batch:
        source=source.replace('float primary_weight = inside_screen(coordinate, screen_data)\n            ? stamp_weight(pixel, primary.xy, primary.z, mirror_data.w)\n            : 0.0;',
            'float primary_weight = shaped_screen() && screen_data.w>.5 ? screen_tip(coordinate,screen_data.xy,screen_data.z,mirror_data.w) : (inside_screen(coordinate,screen_data) ? stamp_weight(pixel,primary.xy,primary.z,mirror_data.w) : 0.);')
    elif freeze:
        source=source.replace('(inside_screen(coordinate) ? stamp_weight(pixel, center_pixel) : 0.0)',
            '(shaped_screen() ? screen_tip(coordinate,screen_clip.center,screen_clip.radius,falloff) : (inside_screen(coordinate) ? stamp_weight(pixel,center_pixel) : 0.))')
    else:
        source=source.replace('float primary_weight = inside_screen(coordinate)\n        ? stamp_weight(pixel, center_pixel) : 0.0;',
            'float primary_weight = shaped_screen() ? screen_tip(coordinate,screen_clip.center,screen_clip.radius,falloff) : (inside_screen(coordinate) ? stamp_weight(pixel,center_pixel) : 0.);')
    return _TIP_SOURCE+source


_BRUSH_SOURCE=_with_tip(_BRUSH_SOURCE)
_BATCH_BRUSH_SOURCE=_with_tip(_BATCH_BRUSH_SOURCE,batch=True)
_FREEZE_SOURCE=_with_tip(_FREEZE_SOURCE,freeze=True)

def _create_compute_shader(
    gpu_module, *, samplers, images, constants, source, screen_ubo=False, batch_ubo=False
):
    info = gpu_module.types.GPUShaderCreateInfo()
    typedefs = []
    if screen_ubo:
        typedefs.append(
            "struct ScreenClipData { mat4 matrix; vec2 center; vec2 size; float radius; float enabled; float pixel_tip; float padding; vec4 tip; };"
        )
        info.uniform_buf(0, "ScreenClipData", "screen_clip")
    if batch_ubo:
        typedefs.append(
            "struct BatchBrushData { vec4 header; vec4 primary[32]; vec4 mirror[32]; vec4 screen[32]; };"
        )
        info.uniform_buf(1, "BatchBrushData", "batch_data")
    if typedefs:
        info.typedef_source("\n".join(typedefs))
    info.local_group_size(LOCAL_GROUP_SIZE, LOCAL_GROUP_SIZE, 1)
    for slot, texture_type, name in samplers:
        info.sampler(slot, texture_type, name)
    for slot, image_format, texture_type, name in images:
        info.image(slot, image_format, texture_type, name, qualifiers={"WRITE"})
    for constant in constants:
        if len(constant) == 2:
            constant_type, name = constant
            info.push_constant(constant_type, name)
        else:
            constant_type, name, size = constant
            info.push_constant(constant_type, name, int(size))
    info.compute_source(source)
    return gpu_module.shader.create_from_info(info)


def _compile_shaders(gpu_module, display_format):
    if display_format not in {"RGBA16F", "RGBA32F"}:
        raise GPUNormalPaintError(
            f"Unsupported Blender image GPU texture format: {display_format}"
        )
    copy_constants = (
        ("IVEC2", "source_origin"),
        ("IVEC2", "target_origin"),
        ("IVEC2", "extent"),
    )
    rgba_copy = _create_compute_shader(
        gpu_module,
        samplers=((0, "FLOAT_2D", "source_texture"),),
        images=((0, "RGBA32F", "FLOAT_2D", "target_image"),),
        constants=copy_constants,
        source=_COPY_SOURCE,
    )
    display_copy = _create_compute_shader(
        gpu_module,
        samplers=((0, "FLOAT_2D", "source_texture"),),
        images=((0, display_format, "FLOAT_2D", "target_image"),),
        constants=copy_constants,
        source=_COPY_SOURCE,
    )
    r_copy = _create_compute_shader(
        gpu_module,
        samplers=((0, "FLOAT_2D", "source_texture"),),
        images=((0, "R32F", "FLOAT_2D", "target_image"),),
        constants=copy_constants,
        source=_COPY_SOURCE,
    )
    preview_resample = _create_compute_shader(
        gpu_module,
        samplers=((0, "FLOAT_2D", "source_texture"),),
        images=((0, display_format, "FLOAT_2D", "target_image"),),
        constants=(
            ("IVEC2", "source_size"),
            ("IVEC2", "target_size"),
        ),
        source=_PREVIEW_RESAMPLE_SOURCE,
    )
    brush = _create_compute_shader(
        gpu_module,
        samplers=(
            (0, "FLOAT_2D", "canonical_texture"),
            (1, "FLOAT_2D", "reference_texture"),
            (2, "FLOAT_2D", "mask_texture"),
            (3, "FLOAT_2D", "freeze_texture"),
            (4, "FLOAT_2D", "position_texture"),
            (5, "FLOAT_2D", "position_texture_secondary"),
        ),
        images=((0, "RGBA32F", "FLOAT_2D", "scratch_image"),),
        constants=(
            ("IVEC2", "bounds_origin"),
            ("IVEC2", "bounds_extent"),
            ("IVEC2", "image_size"),
            ("VEC2", "center_pixel"),
            ("VEC2", "mirror_pixel"),
            ("VEC2", "previous_pixel"),
            ("VEC2", "origin_pixel"),
            ("VEC2", "sample_pixel"),
            ("FLOAT", "radius"),
            ("FLOAT", "amount"),
            ("FLOAT", "falloff"),
            ("INT", "mode"),
            ("INT", "has_mirror"),
            ("INT", "has_previous"),
            ("INT", "has_origin"),
            ("FLOAT", "twist_angle"),
            ("FLOAT", "target_height"),
        ),
        source=_BRUSH_SOURCE,
        screen_ubo=True,
    )
    batch_brush = _create_compute_shader(
        gpu_module,
        samplers=(
            (0, "FLOAT_2D", "canonical_texture"),
            (1, "FLOAT_2D", "mask_texture"),
            (2, "FLOAT_2D", "freeze_texture"),
            (3, "FLOAT_2D", "position_texture"),
            (4, "FLOAT_2D", "position_texture_secondary"),
        ),
        images=((0, "RGBA32F", "FLOAT_2D", "scratch_image"),),
        constants=(
            ("IVEC2", "bounds_origin"),
            ("IVEC2", "bounds_extent"),
        ),
        source=_BATCH_BRUSH_SOURCE,
        screen_ubo=True,
        batch_ubo=True,
    )
    freeze = _create_compute_shader(
        gpu_module,
        samplers=(
            (0, "FLOAT_2D", "freeze_texture"),
            (1, "FLOAT_2D", "mask_texture"),
            (2, "FLOAT_2D", "position_texture"),
            (3, "FLOAT_2D", "position_texture_secondary"),
        ),
        images=((0, "R32F", "FLOAT_2D", "freeze_scratch_image"),),
        constants=(
            ("IVEC2", "bounds_origin"),
            ("IVEC2", "bounds_extent"),
            ("VEC2", "center_pixel"),
            ("VEC2", "mirror_pixel"),
            ("FLOAT", "radius"),
            ("FLOAT", "amount"),
            ("FLOAT", "falloff"),
            ("INT", "has_mirror"),
            ("INT", "thaw"),
        ),
        source=_FREEZE_SOURCE,
        screen_ubo=True,
    )
    resolve = _create_compute_shader(
        gpu_module,
        samplers=(
            (0, "FLOAT_2D", "scratch_texture"),
            (1, "FLOAT_2D", "canonical_texture"),
            (2, "FLOAT_2D", "surface_mask_texture"),
            (3, "FLOAT_2D", "gradient_transform_texture"),
            (4, "FLOAT_2D", "base_texture"),
            (5, "FLOAT_2D", "position_texture"),
            (6, "FLOAT_2D", "mask_texture"),
            (7, "FLOAT_2D", "position_texture_secondary"),
        ),
        images=((0, "RGBA32F", "FLOAT_2D", "canonical_image"),
                (1, display_format, "FLOAT_2D", "display_image")),
        constants=(
            ("IVEC2", "brush_origin"),
            ("IVEC2", "brush_extent"),
            ("IVEC2", "resolve_origin"),
            ("IVEC2", "resolve_extent"),
            ("IVEC2", "image_size"),
            ("FLOAT", "amplitude"),
            ("VEC2", "center_pixel"),
            ("VEC2", "mirror_pixel"),
            ("FLOAT", "radius"),
            ("INT", "has_mirror"),
        ),
        source=_RESOLVE_SOURCE,
        screen_ubo=True,
    )
    batch_resolve = _create_compute_shader(
        gpu_module,
        samplers=(
            (0, "FLOAT_2D", "scratch_texture"),
            (1, "FLOAT_2D", "canonical_texture"),
            (2, "FLOAT_2D", "surface_mask_texture"),
            (3, "FLOAT_2D", "gradient_transform_texture"),
            (4, "FLOAT_2D", "base_texture"),
            (5, "FLOAT_2D", "position_texture"),
            (6, "FLOAT_2D", "mask_texture"),
            (7, "FLOAT_2D", "position_texture_secondary"),
        ),
        images=((0, "RGBA32F", "FLOAT_2D", "canonical_image"),
                (1, display_format, "FLOAT_2D", "display_image")),
        constants=(
            ("IVEC2", "brush_origin"),
            ("IVEC2", "brush_extent"),
            ("IVEC2", "resolve_origin"),
            ("IVEC2", "resolve_extent"),
            ("IVEC2", "image_size"),
            ("FLOAT", "amplitude"),
        ),
        source=_BATCH_RESOLVE_SOURCE,
        screen_ubo=True,
        batch_ubo=True,
    )
    return {
        "rgba_copy": rgba_copy,
        "display_copy": display_copy,
        "r_copy": r_copy,
        "preview_resample": preview_resample,
        "brush": brush,
        "batch_brush": batch_brush,
        "batch_resolve": batch_resolve,
        "freeze": freeze,
        "resolve": resolve,
    }


def _image_pixels(image):
    width, height = (int(value) for value in image.size[:])
    values = np.empty(width * height * 4, dtype=np.float32)
    image.pixels.foreach_get(values)
    return width, height, values


def _gpu_buffer(gpu_module, values):
    # Blender accepts the contiguous buffer directly. A 2K RGBA upload
    # previously allocated 16 million Python floats before copying them again.
    flat = np.ascontiguousarray(values, dtype=np.float32).reshape(-1)
    return gpu_module.types.Buffer("FLOAT", flat.size, flat)


def _texture(gpu_module, width, height, texture_format, values=None):
    data = None if values is None else _gpu_buffer(gpu_module, values)
    return gpu_module.types.GPUTexture(
        (int(width), int(height)),
        format=texture_format,
        data=data,
    )


def _buffer_values(buffer):
    return np.asarray(buffer, dtype=np.float32).reshape(-1).copy()


def _groups(bounds):
    width = bounds[2] - bounds[0]
    height = bounds[3] - bounds[1]
    return (
        max(1, math.ceil(width / LOCAL_GROUP_SIZE)),
        max(1, math.ceil(height / LOCAL_GROUP_SIZE)),
        1,
    )


def _extent(bounds):
    return bounds[2] - bounds[0], bounds[3] - bounds[1]


def _pixel_uv(uv, width, height):
    if uv is None:
        return 0.0, 0.0
    return (
        float(uv[0]) * max(1, width - 1),
        float(uv[1]) * max(1, height - 1),
    )


def _single_stamp_bounds(width, height, center_uv, radius):
    center_x, center_y = _pixel_uv(center_uv, width, height)
    padding = max(max(0.0, float(radius)), 0.5) + 1.0
    bounds = (
        max(0, int(math.floor(center_x - padding))),
        max(0, int(math.floor(center_y - padding))),
        min(width, int(math.ceil(center_x + padding)) + 1),
        min(height, int(math.ceil(center_y + padding)) + 1),
    )
    if bounds[0] >= bounds[2] or bounds[1] >= bounds[3]:
        return None
    return bounds


def _stamp_bounds(width, height, center_uv, mirrored_uv, radius):
    bounds = _single_stamp_bounds(width, height, center_uv, radius)
    if mirrored_uv is not None:
        bounds = _merge_bounds(
            bounds,
            _single_stamp_bounds(width, height, mirrored_uv, radius),
        )
    return bounds


def _merge_bounds(first, second):
    if first is None:
        return second
    if second is None:
        return first
    return (
        min(first[0], second[0]),
        min(first[1], second[1]),
        max(first[2], second[2]),
        max(first[3], second[3]),
    )


class GPUNormalPaintSession:
    def __init__(
        self,
        *,
        image,
        freeze_image,
        mask,
        amplitude,
        gpu_module,
        gradient_transform=None,
        surface_mask=None,
    ):
        if np is None:
            raise GPUNormalPaintError("NumPy is required for GPU normal painting")
        self.gpu_module = gpu_module
        self.image = image
        self.freeze_image = freeze_image
        self.amplitude = float(amplitude)
        self.width, self.height, rgba = _image_pixels(image)
        expected_pixels = self.width * self.height
        mask_values = np.asarray(mask, dtype=np.float32).reshape(-1)
        if mask_values.size != expected_pixels:
            raise ValueError("Paint mask dimensions do not match the normal image")
        transform_values = self._validated_resource_values(
            identity_gradient_transform(expected_pixels)
            if gradient_transform is None
            else gradient_transform,
            expected_pixels * 4,
            "Gradient transform",
        )
        surface_values = self._validated_resource_values(
            mask_values if surface_mask is None else surface_mask,
            expected_pixels,
            "Surface mask",
        )
        self.gradient_transform_values = transform_values.copy()
        self.surface_mask_values = surface_values.copy()

        if freeze_image is None:
            freeze_values = np.zeros(expected_pixels, dtype=np.float32)
        else:
            freeze_width, freeze_height, freeze_rgba = _image_pixels(freeze_image)
            if (freeze_width, freeze_height) != (self.width, self.height):
                raise ValueError("Freeze image dimensions do not match the normal image")
            freeze_values = freeze_rgba.reshape(-1, 4)[:, 0]

        self.canonical_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F", rgba
        )
        self.base_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F", rgba
        )
        self.position_texture = None
        self.position_texture_secondary = None
        self.position_decode_matrix = None
        self.scratch_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F"
        )
        self.reference_texture = _texture(
            gpu_module, self.width, self.height, "RGBA32F", rgba
        )
        self.mask_texture = _texture(
            gpu_module, self.width, self.height, "R32F", mask_values
        )
        self.gradient_transform_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "RGBA32F",
            transform_values,
        )
        self.surface_mask_texture = _texture(
            gpu_module,
            self.width,
            self.height,
            "R32F",
            surface_values,
        )
        self.freeze_texture = _texture(
            gpu_module, self.width, self.height, "R32F", freeze_values
        )
        self.freeze_scratch_texture = _texture(
            gpu_module, self.width, self.height, "R32F"
        )
        self.display_texture = gpu_module.texture.from_image(image)
        self.live_preview_image = None
        self.live_preview_texture = None
        self.live_preview_shaders = None
        shader_key = (id(gpu_module), self.display_texture.format)
        shaders = _SHADER_CACHE.get(shader_key)
        if shaders is None:
            shaders = _compile_shaders(gpu_module, self.display_texture.format)
            _SHADER_CACHE[shader_key] = shaders
        self.shaders = shaders
        self._screen_clip_ubo = None
        self._batch_brush_ubo = None

        self.compact_readback_count = 0
        self.full_readback_count = 0
        self.image_sync_count = 0
        self.snapshot_count = 0
        self.mask_update_count = 0
        self.canonical_update_count = 0
        self.freeze_update_count = 0
        self.dispatch_count = 0
        self.last_dispatch_groups = {}
        self.last_brush_bounds = None
        self.last_compact_readback_extent = None
        self.dirty_bounds = None
        self.closed = False

    def _ensure_open(self):
        if self.closed:
            raise GPUNormalPaintError("GPU normal paint session is closed")

    def set_surface_positions(self, positions, secondary_positions=None):
        self._ensure_open()
        values = np.asarray(positions, dtype=np.float32)
        if values.shape != (self.height, self.width, 4):
            raise ValueError("UV surface positions must match the paint image.")
        if not np.all(np.isfinite(values)):
            raise ValueError("UV surface positions must be finite.")
        secondary = None
        if secondary_positions is not None:
            secondary = np.asarray(secondary_positions, dtype=np.float32)
            if secondary.shape != values.shape:
                raise ValueError("Secondary UV surface positions must match the paint image.")
            if not np.all(np.isfinite(secondary)):
                raise ValueError("Secondary UV surface positions must be finite.")
        covered = values[..., 3] > 0.5
        secondary_covered = (
            np.zeros_like(covered)
            if secondary is None else secondary[..., 3] > 0.5
        )
        if not np.any(covered) and not np.any(secondary_covered):
            raise ValueError("The active UV has no paintable surface texels.")
        point_layers = []
        if np.any(covered):
            point_layers.append(values[covered, :3])
        if secondary is not None and np.any(secondary_covered):
            point_layers.append(secondary[secondary_covered, :3])
        points = np.concatenate(point_layers, axis=0)
        minimum = np.min(points, axis=0)
        maximum = np.max(points, axis=0)
        scale = np.maximum(maximum - minimum, 1.0e-7)

        def packed_texture(source):
            packed = source.copy()
            packed[..., :3] = (source[..., :3] - minimum) / scale
            buffer = self.gpu_module.types.Buffer(
                "FLOAT", packed.size, np.ascontiguousarray(packed).reshape(-1)
            )
            return self.gpu_module.types.GPUTexture(
                (self.width, self.height), format="RGBA16F", data=buffer
            )

        from mathutils import Matrix
        self.position_decode_matrix = Matrix((
            (float(scale[0]), 0.0, 0.0, float(minimum[0])),
            (0.0, float(scale[1]), 0.0, float(minimum[1])),
            (0.0, 0.0, float(scale[2]), float(minimum[2])),
            (0.0, 0.0, 0.0, 1.0),
        ))
        try:
            replacement = packed_texture(values)
            secondary_replacement = (
                None if secondary is None else packed_texture(secondary)
            )
        except Exception as exc:
            raise GPUNormalPaintError(f"Could not upload UV surface positions: {exc}") from exc
        self.position_texture = replacement
        self.position_texture_secondary = secondary_replacement


    def bind_live_preview_image(self, image):
        self._ensure_open()
        if image is None:
            self.live_preview_image = None
            self.live_preview_texture = None
            self.live_preview_shaders = None
            return None
        try:
            texture = self.gpu_module.texture.from_image(image)
            shader_key = (id(self.gpu_module), texture.format)
            shaders = _SHADER_CACHE.get(shader_key)
            if shaders is None:
                shaders = _compile_shaders(self.gpu_module, texture.format)
                _SHADER_CACHE[shader_key] = shaders
            self.live_preview_image = image
            self.live_preview_texture = texture
            self.live_preview_shaders = shaders
            self.update_live_preview()
        except GPUNormalPaintError:
            raise
        except Exception as exc:
            raise GPUNormalPaintError(
                f"GPU live preview binding failed: {exc}"
            ) from exc
        return texture

    def update_live_preview(self):
        self._ensure_open()
        texture = self.live_preview_texture
        image = self.live_preview_image
        shaders = self.live_preview_shaders
        if texture is None or image is None or shaders is None:
            return False
        try:
            target_width, target_height = (int(value) for value in image.size[:])
            bounds = (0, 0, target_width, target_height)
            shader = shaders["preview_resample"]
            shader.bind()
            shader.uniform_sampler("source_texture", self.canonical_texture)
            shader.image("target_image", texture)
            shader.uniform_int("source_size", (self.width, self.height))
            shader.uniform_int("target_size", (target_width, target_height))
            self._dispatch(shader, bounds, "preview_resample")
        except Exception as exc:
            raise GPUNormalPaintError(
                f"GPU live preview update failed: {exc}"
            ) from exc
        return True

    def rebind_display_texture(self):
        self._ensure_open()
        try:
            display_texture = self.gpu_module.texture.from_image(self.image)
            shader_key = (id(self.gpu_module), display_texture.format)
            shaders = _SHADER_CACHE.get(shader_key)
            if shaders is None:
                shaders = _compile_shaders(self.gpu_module, display_texture.format)
                _SHADER_CACHE[shader_key] = shaders
            self.display_texture = display_texture
            self.shaders = shaders
            self._copy(
                self.canonical_texture,
                self.display_texture,
                (0, 0, self.width, self.height),
                shader_name="display_copy",
                label="display_rebind",
            )
        except GPUNormalPaintError:
            raise
        except Exception as exc:
            raise GPUNormalPaintError(
                f"GPU display texture rebind failed: {exc}"
            ) from exc
        return self.display_texture

    def _dispatch(self, shader, bounds, label):
        groups = _groups(bounds)
        try:
            self.gpu_module.compute.dispatch(shader, *groups)
        except Exception as exc:
            raise GPUNormalPaintError(
                f"GPU compute dispatch failed for {label}: {exc}"
            ) from exc
        self.dispatch_count += 1
        self.last_dispatch_groups[label] = groups

    def _copy(
        self,
        source,
        target,
        source_bounds,
        *,
        target_origin=(0, 0),
        shader_name="rgba_copy",
        label="copy",
    ):
        try:
            shader = self.shaders[shader_name]
            shader.bind()
            shader.uniform_sampler("source_texture", source)
            shader.image("target_image", target)
            shader.uniform_int("source_origin", source_bounds[:2])
            shader.uniform_int("target_origin", target_origin)
            shader.uniform_int("extent", _extent(source_bounds))
            dispatch_bounds = (0, 0, *_extent(source_bounds))
            self._dispatch(shader, dispatch_bounds, label)
        except GPUNormalPaintError:
            raise
        except Exception as exc:
            raise GPUNormalPaintError(
                f"GPU texture copy failed for {label}: {exc}"
            ) from exc

    def snapshot_stroke_reference(self):
        self._ensure_open()
        full_bounds = (0, 0, self.width, self.height)
        try:
            self._copy(
                self.canonical_texture,
                self.reference_texture,
                full_bounds,
                label="snapshot",
            )
        except Exception as exc:
            raise GPUNormalPaintError(
                f"GPU stroke snapshot failed: {exc}"
            ) from exc
        self.snapshot_count += 1

    def _validated_resource_values(self, values, expected_size, label):
        try:
            flat = np.asarray(values, dtype=np.float32).reshape(-1)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"{label} values are invalid") from exc
        if flat.size != expected_size:
            raise ValueError(f"{label} dimensions do not match the session image")
        if not np.all(np.isfinite(flat)):
            raise ValueError(f"{label} values must be finite")
        return flat

    def update_mask(self, mask):
        self._ensure_open()
        values = self._validated_resource_values(
            mask,
            self.width * self.height,
            "Paint mask",
        )
        try:
            replacement = _texture(
                self.gpu_module,
                self.width,
                self.height,
                "R32F",
                values,
            )
        except Exception as exc:
            raise GPUNormalPaintError(
                f"GPU paint mask update failed: {exc}"
            ) from exc
        self.mask_texture = replacement
        self.mask_update_count += 1

    def replace_canonical(self, rgba):
        self._ensure_open()
        values = self._validated_resource_values(
            rgba,
            self.width * self.height * 4,
            "Canonical RGBA",
        )
        previous = self.canonical_texture
        previous_base = self.base_texture
        full_bounds = (0, 0, self.width, self.height)
        try:
            replacement = _texture(
                self.gpu_module,
                self.width,
                self.height,
                "RGBA32F",
                values,
            )
            replacement_base = _texture(
                self.gpu_module,
                self.width,
                self.height,
                "RGBA32F",
                values,
            )
            self.canonical_texture = replacement
            self.base_texture = replacement_base
            self._copy(
                self.canonical_texture,
                self.display_texture,
                full_bounds,
                shader_name="display_copy",
                label="canonical_update",
            )
        except Exception as exc:
            self.canonical_texture = previous
            self.base_texture = previous_base
            raise GPUNormalPaintError(
                f"GPU canonical update failed: {exc}"
            ) from exc
        self.canonical_update_count += 1
        self.dirty_bounds = _merge_bounds(self.dirty_bounds, full_bounds)

    def clear_canonical(self):
        self.replace_canonical(
            neutral_normal_rgba(self.width * self.height)
        )

    def replace_freeze(self, values):
        self._ensure_open()
        flat = self._validated_resource_values(
            values,
            self.width * self.height,
            "Freeze",
        )
        try:
            replacement = _texture(
                self.gpu_module,
                self.width,
                self.height,
                "R32F",
                flat,
            )
        except Exception as exc:
            raise GPUNormalPaintError(
                f"GPU freeze update failed: {exc}"
            ) from exc
        self.freeze_texture = replacement
        self.freeze_update_count += 1

    def clear_freeze(self):
        self.replace_freeze(
            np.zeros(self.width * self.height, dtype=np.float32)
        )

    def readback_roi(self, bounds, *, source="canonical"):
        self._ensure_open()
        bounds = tuple(int(value) for value in bounds)
        if (
            len(bounds) != 4
            or bounds[0] < 0
            or bounds[1] < 0
            or bounds[2] > self.width
            or bounds[3] > self.height
            or bounds[0] >= bounds[2]
            or bounds[1] >= bounds[3]
        ):
            raise ValueError("Readback bounds are outside the session image")
        roi_width, roi_height = _extent(bounds)
        if source == "canonical":
            source_texture = self.canonical_texture
            texture_format = "RGBA32F"
            shader_name = "rgba_copy"
        elif source == "freeze":
            source_texture = self.freeze_texture
            texture_format = "R32F"
            shader_name = "r_copy"
        else:
            raise ValueError(f"Unsupported compact readback source: {source}")
        try:
            staging = _texture(
                self.gpu_module,
                roi_width,
                roi_height,
                texture_format,
            )
            self._copy(
                source_texture,
                staging,
                bounds,
                shader_name=shader_name,
                label="compact_readback_copy",
            )
            values = _buffer_values(staging.read())
        except GPUNormalPaintError:
            raise
        except Exception as exc:
            raise GPUNormalPaintError(
                f"GPU compact readback failed: {exc}"
            ) from exc
        self.compact_readback_count += 1
        self.last_compact_readback_extent = (roi_width, roi_height)
        return values

    def readback_dirty_roi(self):
        if self.dirty_bounds is None:
            return None, np.empty(0, dtype=np.float32)
        return self.dirty_bounds, self.readback_roi(self.dirty_bounds)


def begin_session(
    normal_image,
    freeze_image,
    mask,
    *,
    amplitude,
    gradient_transform=None,
    surface_mask=None,
    gpu_module=None,
):
    gpu_module = _gpu if gpu_module is None else gpu_module
    if gpu_module is None:
        raise GPUNormalPaintError("GPU module is unavailable")
    try:
        return GPUNormalPaintSession(
            image=normal_image,
            freeze_image=freeze_image,
            mask=mask,
            amplitude=amplitude,
            gpu_module=gpu_module,
            gradient_transform=gradient_transform,
            surface_mask=surface_mask,
        )
    except GPUNormalPaintError:
        raise
    except Exception as exc:
        raise GPUNormalPaintError(
            f"Failed to initialize GPU normal paint session: {exc}"
        ) from exc


def _bind_screen_clip(shader, session, command, *, reuse_buffer=False):
    enabled = (
        session.position_texture is not None
        and not command.pixel_tip
        and command.screen_matrix is not None
        and command.screen_center is not None
        and command.screen_size is not None
        and command.screen_radius is not None
    )
    primary = session.position_texture if enabled else session.mask_texture
    secondary = (
        session.position_texture_secondary
        if enabled and session.position_texture_secondary is not None
        else primary
    )
    shader.uniform_sampler("position_texture", primary)
    shader.uniform_sampler("position_texture_secondary", secondary)
    if reuse_buffer:
        shader.uniform_block("screen_clip", session._screen_clip_ubo)
        return
    if enabled:
        matrix = command.screen_matrix
        center = command.screen_center
        size = command.screen_size
        radius = max(0.0, float(command.screen_radius))
    else:
        from mathutils import Matrix
        matrix = Matrix.Identity(4)
        center = (0.0, 0.0)
        size = (1.0, 1.0)
        radius = 0.0
    packed = np.asarray(
        [matrix[row][column] for column in range(4) for row in range(4)]
        + [float(center[0]), float(center[1]), float(size[0]), float(size[1])]
        + [radius, float(enabled), float(command.pixel_tip), 0.0]
        + [float(("CIRCLE","ELLIPSE","SQUARE","DIAMOND").index(command.shape)),min(1.,max(0.,float(command.hardness))),min(1.,max(.1,float(command.aspect))),float(command.rotation)],
        dtype=np.float32,
    )
    screen_buffer = session.gpu_module.types.Buffer(
        "FLOAT", packed.size, packed
    )
    if getattr(session, "_screen_clip_ubo", None) is None:
        session._screen_clip_ubo = session.gpu_module.types.GPUUniformBuf(
            screen_buffer
        )
    else:
        session._screen_clip_ubo.update(screen_buffer)
    shader.uniform_block("screen_clip", session._screen_clip_ubo)


def _bind_brush_shader(session, command, bounds):
    shader = session.shaders["brush"]
    shader.bind()
    shader.uniform_sampler("canonical_texture", session.canonical_texture)
    shader.uniform_sampler("reference_texture", session.reference_texture)
    shader.uniform_sampler("mask_texture", session.mask_texture)
    shader.uniform_sampler("freeze_texture", session.freeze_texture)
    _bind_screen_clip(shader, session, command)
    shader.image("scratch_image", session.scratch_texture)
    shader.uniform_int("bounds_origin", bounds[:2])
    shader.uniform_int("bounds_extent", _extent(bounds))
    shader.uniform_int("image_size", (session.width, session.height))
    shader.uniform_float(
        "center_pixel", _pixel_uv(command.center_uv, session.width, session.height)
    )
    shader.uniform_float(
        "mirror_pixel", _pixel_uv(command.mirrored_uv, session.width, session.height)
    )
    shader.uniform_float(
        "previous_pixel", _pixel_uv(command.previous_uv, session.width, session.height)
    )
    shader.uniform_float(
        "origin_pixel", _pixel_uv(command.stroke_origin_uv, session.width, session.height)
    )
    sample_uv = command.center_uv if command.sample_uv is None else command.sample_uv
    shader.uniform_float(
        "sample_pixel", _pixel_uv(sample_uv, session.width, session.height)
    )
    shader.uniform_float(
        "radius",
        max(
            0.5 if command.mode in ADVANCED_BRUSH_MODES else 0.0,
            float(command.radius),
        ),
    )
    shader.uniform_float(
        "amount",
        max(0.0, float(command.strength)) * max(0.0, float(command.pressure)),
    )
    shader.uniform_float("falloff", max(0.05, float(command.falloff)))
    shader.uniform_float("target_height", min(1., max(0., float(command.target_height))))
    shader.uniform_int("mode", BRUSH_MODE_IDS[command.mode])
    shader.uniform_int("has_mirror", int(command.mirrored_uv is not None))
    shader.uniform_int("has_previous", int(command.previous_uv is not None))
    shader.uniform_int("has_origin", int(command.stroke_origin_uv is not None))
    angle = command.twist_angle
    if angle is None:
        center = _pixel_uv(command.center_uv, session.width, session.height)
        origin = _pixel_uv(command.stroke_origin_uv, session.width, session.height)
        angle = (center[0] - origin[0]) / max(1.0, float(command.radius))
    shader.uniform_float("twist_angle", max(-math.pi, min(math.pi, float(angle))))
    return shader


def _dispatch_resolve(session, command, bounds, *, brush_bounds=None):
    brush_bounds = bounds if brush_bounds is None else brush_bounds
    shader = session.shaders["resolve"]
    shader.bind()
    shader.uniform_sampler("scratch_texture", session.scratch_texture)
    shader.uniform_sampler("canonical_texture", session.canonical_texture)
    shader.uniform_sampler("surface_mask_texture", session.surface_mask_texture)
    shader.uniform_sampler("mask_texture", session.mask_texture)
    shader.uniform_sampler("base_texture", session.base_texture)
    _bind_screen_clip(shader, session, command, reuse_buffer=True)
    shader.uniform_sampler(
        "gradient_transform_texture",
        session.gradient_transform_texture,
    )
    shader.image("canonical_image", session.canonical_texture)
    shader.image("display_image", session.display_texture)
    shader.uniform_int("brush_origin", brush_bounds[:2])
    shader.uniform_int("brush_extent", _extent(brush_bounds))
    shader.uniform_int("resolve_origin", bounds[:2])
    shader.uniform_int("resolve_extent", _extent(bounds))
    shader.uniform_int("image_size", (session.width, session.height))
    shader.uniform_float("amplitude", session.amplitude)
    shader.uniform_float("center_pixel", _pixel_uv(command.center_uv, session.width, session.height))
    shader.uniform_float("mirror_pixel", _pixel_uv(command.mirrored_uv, session.width, session.height))
    shader.uniform_float(
        "radius",
        max(
            0.5 if command.mode in ADVANCED_BRUSH_MODES else 0.0,
            float(command.radius),
        ),
    )
    shader.uniform_int("has_mirror", int(command.mirrored_uv is not None))
    session._dispatch(shader, bounds, "resolve")



def _dispatch_fused_resolve(session, commands, bounds, screen_reference):
    shader = session.shaders["batch_resolve"]
    shader.bind()
    shader.uniform_sampler("scratch_texture", session.scratch_texture)
    shader.uniform_sampler("canonical_texture", session.canonical_texture)
    shader.uniform_sampler("surface_mask_texture", session.surface_mask_texture)
    shader.uniform_sampler("mask_texture", session.mask_texture)
    shader.uniform_sampler("base_texture", session.base_texture)
    _bind_screen_clip(shader, session, screen_reference, reuse_buffer=True)
    shader.uniform_block("batch_data", session._batch_brush_ubo)
    shader.uniform_sampler(
        "gradient_transform_texture",
        session.gradient_transform_texture,
    )
    shader.image("canonical_image", session.canonical_texture)
    shader.image("display_image", session.display_texture)
    shader.uniform_int("brush_origin", bounds[:2])
    shader.uniform_int("brush_extent", _extent(bounds))
    shader.uniform_int("resolve_origin", bounds[:2])
    shader.uniform_int("resolve_extent", _extent(bounds))
    shader.uniform_int("image_size", (session.width, session.height))
    shader.uniform_float("amplitude", session.amplitude)
    session._dispatch(shader, bounds, "resolve_batch")


def _dispatch_freeze(session, command, bounds):
    shader = session.shaders["freeze"]
    shader.bind()
    shader.uniform_sampler("freeze_texture", session.freeze_texture)
    shader.uniform_sampler("mask_texture", session.mask_texture)
    _bind_screen_clip(shader, session, command)
    shader.image("freeze_scratch_image", session.freeze_scratch_texture)
    shader.uniform_int("bounds_origin", bounds[:2])
    shader.uniform_int("bounds_extent", _extent(bounds))
    shader.uniform_float(
        "center_pixel", _pixel_uv(command.center_uv, session.width, session.height)
    )
    shader.uniform_float(
        "mirror_pixel", _pixel_uv(command.mirrored_uv, session.width, session.height)
    )
    shader.uniform_float("radius", max(0.5, float(command.radius)))
    shader.uniform_float(
        "amount",
        max(0.0, float(command.strength)) * max(0.0, float(command.pressure)),
    )
    shader.uniform_float("falloff", max(0.05, float(command.falloff)))
    shader.uniform_int("has_mirror", int(command.mirrored_uv is not None))
    shader.uniform_int("thaw", int(bool(command.thaw)))
    session._dispatch(shader, bounds, "freeze")
    session._copy(
        session.freeze_scratch_texture,
        session.freeze_texture,
        bounds,
        target_origin=bounds[:2],
        shader_name="r_copy",
        label="freeze_resolve",
    )


def _missing_advanced_state(mode, command):
    missing_direction = (
        mode in {"TILT", "TOON_PUSH", "DRAG"}
        and command.previous_uv is None
        and command.stroke_origin_uv is None
    )
    missing_clone_state = (
        mode == "CLONE"
        and (command.stroke_origin_uv is None or command.sample_uv is None)
    )
    missing_new_state = (
        (mode == "SMEAR" and command.previous_uv is None)
        or (mode in {"TWIST", "PLANE"} and command.stroke_origin_uv is None)
    )
    return missing_direction or missing_clone_state or missing_new_state


def _zero_advanced_direction(mode, command, width, height):
    if mode == "TWIST" and command.twist_angle is not None:
        return abs(float(command.twist_angle)) <= 1.0e-5
    if mode not in {"TILT", "TOON_PUSH", "SMEAR", "TWIST", "PLANE"}:
        return False
    anchor = (
        command.stroke_origin_uv if mode in {"TWIST", "PLANE"}
        else command.previous_uv if command.previous_uv is not None
        else command.stroke_origin_uv
    )
    if anchor is None:
        return False
    center_x, center_y = _pixel_uv(command.center_uv, width, height)
    anchor_x, anchor_y = _pixel_uv(anchor, width, height)
    return math.hypot(center_x - anchor_x, center_y - anchor_y) <= 1.0e-5


def _zero_effective_amount(command):
    return (
        max(0.0, float(command.strength))
        * max(0.0, float(command.pressure))
        <= 0.0
    )


def _mirrored_advanced_command(command):
    values = dict(command.__dict__)
    values.update(
        center_uv=command.mirrored_uv,
        mirrored_uv=None,
        screen_matrix=None,
        screen_center=None,
        screen_size=None,
        screen_radius=None,
        previous_uv=command.mirrored_previous_uv,
        stroke_origin_uv=command.mirrored_stroke_origin_uv,
        sample_uv=command.mirrored_sample_uv,
        twist_angle=None if command.twist_angle is None else -float(command.twist_angle),
        stroke_start=False,
    )
    return StrokeCommand(**values)


def _primary_advanced_command(command):
    values = dict(command.__dict__)
    values.update(mirrored_uv=None, stroke_start=False)
    return StrokeCommand(**values)


def _dispatch_paint_stamp(session, command, bounds, label_suffix=""):
    brush_shader = _bind_brush_shader(session, command, bounds)
    session._dispatch(brush_shader, bounds, f"brush{label_suffix}")
    _dispatch_resolve(session, command, bounds)



def _batch_screen_state(command):
    return bool(
        not command.pixel_tip
        and command.screen_matrix is not None
        and command.screen_center is not None
        and command.screen_size is not None
        and command.screen_radius is not None
    )


def _batch_screen_signature(command):
    if not _batch_screen_state(command):
        return None
    matrix = command.screen_matrix
    return (
        tuple(float(matrix[row][column]) for row in range(4) for column in range(4)),
        tuple(float(value) for value in command.screen_size),
    )


def _can_fuse_basic_strokes(commands):
    if len(commands) < 2:
        return False
    modes = {str(command.mode).upper() for command in commands}
    if len(modes) != 1 or next(iter(modes)) not in {"RAISE", "LOWER"}:
        return False
    signatures = {
        _batch_screen_signature(command)
        for command in commands
        if _batch_screen_state(command)
    }
    tips={(command.shape,float(command.hardness),float(command.aspect),float(command.rotation),command.pixel_tip) for command in commands}
    return len(signatures) <= 1 and len(tips)<=1


def _dispatch_fused_basic_chunk(session, commands):
    commands = tuple(commands)
    if not commands or len(commands) > MAX_BATCH_STAMPS:
        raise ValueError("A fused GPU brush chunk must contain 1..MAX_BATCH_STAMPS commands")
    bounds = None
    primary_values = np.zeros((MAX_BATCH_STAMPS, 4), dtype=np.float32)
    mirror_values = np.zeros((MAX_BATCH_STAMPS, 4), dtype=np.float32)
    screen_values = np.zeros((MAX_BATCH_STAMPS, 4), dtype=np.float32)
    estimated_primary = 0
    estimated_mirror = 0
    screen_reference = commands[0]
    for index, command in enumerate(commands):
        command_bounds = _stamp_bounds(
            session.width,
            session.height,
            command.center_uv,
            command.mirrored_uv,
            command.radius,
        )
        bounds = _merge_bounds(bounds, command_bounds)
        center_x, center_y = _pixel_uv(command.center_uv, session.width, session.height)
        primary_values[index] = (
            center_x,
            center_y,
            max(0.0, float(command.radius)),
            max(0.0, float(command.strength)) * max(0.0, float(command.pressure)),
        )
        mirror_x, mirror_y = _pixel_uv(
            command.mirrored_uv,
            session.width,
            session.height,
        )
        mirror_values[index] = (
            mirror_x,
            mirror_y,
            float(command.mirrored_uv is not None),
            max(0.05, float(command.falloff)),
        )
        if _batch_screen_state(command):
            screen_reference = command
            screen_values[index] = (
                float(command.screen_center[0]),
                float(command.screen_center[1]),
                max(0.0, float(command.screen_radius)),
                1.0,
            )
        if command_bounds is not None:
            primary_bounds = _single_stamp_bounds(
                session.width, session.height, command.center_uv, command.radius
            )
            mirror_bounds = (
                None if command.mirrored_uv is None else _single_stamp_bounds(
                    session.width, session.height, command.mirrored_uv, command.radius
                )
            )
            if primary_bounds is not None:
                estimated_primary += math.prod(_extent(primary_bounds))
            if mirror_bounds is not None:
                estimated_mirror += math.prod(_extent(mirror_bounds))
    if bounds is None:
        return StrokeResult(None, 0, 0, False)

    shader = session.shaders["batch_brush"]
    shader.bind()
    shader.uniform_sampler("canonical_texture", session.canonical_texture)
    shader.uniform_sampler("mask_texture", session.mask_texture)
    shader.uniform_sampler("freeze_texture", session.freeze_texture)
    _bind_screen_clip(shader, session, screen_reference)
    shader.image("scratch_image", session.scratch_texture)
    shader.uniform_int("bounds_origin", bounds[:2])
    shader.uniform_int("bounds_extent", _extent(bounds))
    header = np.asarray((
        float(len(commands)),
        1.0 if str(commands[0].mode).upper() == "RAISE" else -1.0,
        0.0,
        0.0,
    ), dtype=np.float32)
    packed_batch = np.concatenate((
        header,
        primary_values.reshape(-1),
        mirror_values.reshape(-1),
        screen_values.reshape(-1),
    ))
    batch_buffer = session.gpu_module.types.Buffer(
        "FLOAT", packed_batch.size, packed_batch
    )
    if getattr(session, "_batch_brush_ubo", None) is None:
        session._batch_brush_ubo = session.gpu_module.types.GPUUniformBuf(
            batch_buffer
        )
    else:
        session._batch_brush_ubo.update(batch_buffer)
    shader.uniform_block("batch_data", session._batch_brush_ubo)
    session._dispatch(shader, bounds, "brush_batch")

    _dispatch_fused_resolve(
        session,
        commands,
        bounds,
        screen_reference,
    )
    session.last_brush_bounds = bounds
    session.dirty_bounds = _merge_bounds(session.dirty_bounds, bounds)
    return StrokeResult(
        dirty_bounds=bounds,
        estimated_changed_pixels=estimated_primary,
        estimated_mirrored_pixels=estimated_mirror,
        gpu_dispatched=True,
    )


def _apply_fused_basic_batch(session, commands):
    dirty_bounds = None
    changed_pixels = 0
    mirrored_pixels = 0
    gpu_dispatched = False
    session._defer_display_copy = True
    session._deferred_display_bounds = None
    try:
        for start in range(0, len(commands), MAX_BATCH_STAMPS):
            result = _dispatch_fused_basic_chunk(
                session,
                commands[start:start + MAX_BATCH_STAMPS],
            )
            dirty_bounds = _merge_bounds(dirty_bounds, result.dirty_bounds)
            changed_pixels += int(result.estimated_changed_pixels)
            mirrored_pixels += int(result.estimated_mirrored_pixels)
            gpu_dispatched = gpu_dispatched or bool(result.gpu_dispatched)
        display_bounds = session._deferred_display_bounds
    finally:
        session._defer_display_copy = False
        session._deferred_display_bounds = None
    if display_bounds is not None:
        session._copy(
            session.canonical_texture,
            session.display_texture,
            display_bounds,
            target_origin=display_bounds[:2],
            shader_name="display_copy",
            label="display_copy_fused_batch",
        )
    session.last_brush_bounds = dirty_bounds
    return StrokeResult(
        dirty_bounds=dirty_bounds,
        estimated_changed_pixels=changed_pixels,
        estimated_mirrored_pixels=mirrored_pixels,
        gpu_dispatched=gpu_dispatched,
    )


def _finite_command_value(value, label):
    try:
        result = float(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError(f"{label} must be finite") from exc
    if not math.isfinite(result):
        raise ValueError(f"{label} must be finite")


def _validate_command_uv(value, label, *, optional=True):
    if value is None:
        if optional:
            return
        raise ValueError(f"{label} must contain two finite values")
    try:
        coordinates = tuple(value)
    except TypeError as exc:
        raise ValueError(f"{label} must contain two finite values") from exc
    if len(coordinates) != 2:
        raise ValueError(f"{label} must contain two finite values")
    for coordinate in coordinates:
        _finite_command_value(coordinate, label)


def _validate_stroke_command(command):
    if not isinstance(command, StrokeCommand):
        raise TypeError("command must be a StrokeCommand")
    mode = str(command.mode).upper()
    if mode not in ALL_COMPUTE_BRUSH_MODES:
        raise ValueError(f"Unsupported compute brush mode: {mode}")
    _validate_command_uv(command.center_uv, "center_uv", optional=False)
    for attribute in (
        "mirrored_uv",
        "mirrored_previous_uv",
        "mirrored_stroke_origin_uv",
        "mirrored_sample_uv",
        "previous_uv",
        "stroke_origin_uv",
        "sample_uv",
    ):
        _validate_command_uv(getattr(command, attribute), attribute)
    for attribute in ("radius", "strength", "falloff", "pressure", "hardness", "aspect", "rotation", "target_height"):
        _finite_command_value(getattr(command, attribute), attribute)
    if command.shape not in {"CIRCLE","ELLIPSE","SQUARE","DIAMOND"}:raise ValueError("Unsupported brush shape: "+str(command.shape))
    if command.twist_angle is not None:
        _finite_command_value(command.twist_angle, "twist_angle")
    return mode


def _snap_pixel_command(session, command):
    if not command.pixel_tip:
        return command
    def snapped(uv):
        if uv is None:
            return None
        return tuple(math.floor(float(value) * max(1, size - 1) + .5) / max(1, size - 1)
                     for value, size in zip(uv, (session.width, session.height)))
    return StrokeCommand(**{**command.__dict__, "center_uv": snapped(command.center_uv),
        "mirrored_uv": snapped(command.mirrored_uv)})


def apply_stroke(session, command):
    mode = _validate_stroke_command(command)
    session._ensure_open()
    if mode != command.mode:
        command = StrokeCommand(**{**command.__dict__, "mode": mode})
    if mode in SHADOW_BRUSH_MODES:
        from . import nose_toon_normal_baker_shadow_sculpt as shadow_sculpt
        return shadow_sculpt.apply_stroke(session, command)
    if mode in SURFACE_BRUSH_MODES and getattr(session, '_normal_paint_surface', None) is not None:
        from . import nose_toon_normal_baker_normal_surface as normal_surface
        if normal_surface.available(session, command):
            return normal_surface.apply_stroke(session, command)
    if mode == "FILL":
        # The host supplies the desired fill selection in the session mask.
        # Cover its whole extent; fill is independent of cursor and mirror.
        command = StrokeCommand(**{**command.__dict__, "center_uv": (.5, .5),
            "radius": 2. * max(session.width, session.height),
            "mirrored_uv": None, "screen_matrix": None, "pixel_tip": False})
    elif command.pixel_tip:
        command = _snap_pixel_command(session, command)
    snapshot_required = bool(
        command.stroke_start and mode in ADVANCED_BRUSH_MODES
        and mode not in {"SMEAR", "RELAX"}
    )

    primary_missing_state = (
        mode in ADVANCED_BRUSH_MODES
        and (
            _missing_advanced_state(mode, command)
            or _zero_advanced_direction(
                mode,
                command,
                session.width,
                session.height,
            )
        )
    )
    mirrored_command = (
        _mirrored_advanced_command(command)
        if mode in ADVANCED_BRUSH_MODES and command.mirrored_uv is not None
        else None
    )
    mirrored_missing_state = (
        mirrored_command is None
        or _missing_advanced_state(mode, mirrored_command)
        or _zero_advanced_direction(
            mode,
            mirrored_command,
            session.width,
            session.height,
        )
    )
    if _zero_effective_amount(command) or (
        primary_missing_state and mirrored_missing_state
    ):
        if snapshot_required:
            session.snapshot_stroke_reference()
        return StrokeResult(
            dirty_bounds=None,
            estimated_changed_pixels=0,
            estimated_mirrored_pixels=0,
            gpu_dispatched=snapshot_required,
        )

    try:
        if snapshot_required:
            session.snapshot_stroke_reference()
        if mode in ADVANCED_BRUSH_MODES:
            dirty_bounds = None
            primary_pixels = 0
            mirrored_pixels = 0
            if not primary_missing_state:
                primary_command = _primary_advanced_command(command)
                primary_bounds = _stamp_bounds(
                    session.width,
                    session.height,
                    primary_command.center_uv,
                    None,
                    primary_command.radius,
                )
                if primary_bounds is not None:
                    _dispatch_paint_stamp(
                        session,
                        primary_command,
                        primary_bounds,
                    )
                    dirty_bounds = primary_bounds
                    primary_pixels = math.prod(_extent(primary_bounds))
            if mirrored_command is not None and not mirrored_missing_state:
                mirrored_bounds = _stamp_bounds(
                    session.width,
                    session.height,
                    mirrored_command.center_uv,
                    None,
                    mirrored_command.radius,
                )
                if mirrored_bounds is not None:
                    _dispatch_paint_stamp(
                        session,
                        mirrored_command,
                        mirrored_bounds,
                        "_mirrored",
                    )
                    dirty_bounds = _merge_bounds(dirty_bounds, mirrored_bounds)
                    mirrored_pixels = math.prod(_extent(mirrored_bounds))
            session.last_brush_bounds = dirty_bounds
            session.dirty_bounds = _merge_bounds(
                session.dirty_bounds,
                dirty_bounds,
            )
            return StrokeResult(
                dirty_bounds=dirty_bounds,
                estimated_changed_pixels=primary_pixels,
                estimated_mirrored_pixels=mirrored_pixels,
                gpu_dispatched=bool(snapshot_required or dirty_bounds),
            )
        bounds = _stamp_bounds(
            session.width,
            session.height,
            command.center_uv,
            command.mirrored_uv,
            command.radius,
        )
        if bounds is None:
            return StrokeResult(
                dirty_bounds=None,
                estimated_changed_pixels=0,
                estimated_mirrored_pixels=0,
                gpu_dispatched=snapshot_required,
            )
        session.last_brush_bounds = bounds
        if mode == "FREEZE_MASK":
            _dispatch_freeze(session, command, bounds)
        else:
            _dispatch_paint_stamp(session, command, bounds)
        session.dirty_bounds = _merge_bounds(session.dirty_bounds, bounds)
        primary_bounds = _stamp_bounds(
            session.width,
            session.height,
            command.center_uv,
            None,
            command.radius,
        )
        primary_pixels = (
            0
            if primary_bounds is None
            else math.prod(_extent(primary_bounds))
        )
        mirror_pixels = 0
        if command.mirrored_uv is not None:
            mirror_bounds = _stamp_bounds(
                session.width,
                session.height,
                command.mirrored_uv,
                None,
                command.radius,
            )
            if mirror_bounds is not None:
                mirror_pixels = math.prod(_extent(mirror_bounds))
        return StrokeResult(
            dirty_bounds=bounds,
            estimated_changed_pixels=primary_pixels,
            estimated_mirrored_pixels=mirror_pixels,
            gpu_dispatched=True,
        )
    except GPUNormalPaintError:
        raise
    except Exception as exc:
        raise GPUNormalPaintError(
            f"GPU normal brush dispatch failed for {mode}: {exc}"
        ) from exc


def apply_stroke_batch(session, commands):
    commands = tuple(commands)
    session._ensure_open()
    if not commands:
        return StrokeResult(
            dirty_bounds=None,
            estimated_changed_pixels=0,
            estimated_mirrored_pixels=0,
            gpu_dispatched=False,
        )
    if bool(getattr(session, "_defer_display_copy", False)):
        raise GPUNormalPaintError("Nested GPU stroke batches are not supported")
    normalized_commands = []
    for command in commands:
        mode = _validate_stroke_command(command)
        normalized_commands.append(
            command if mode == command.mode else StrokeCommand(
                **{**command.__dict__, "mode": mode}
            )
        )
    commands = tuple(_snap_pixel_command(session, command) for command in normalized_commands)
    surface_batch = False
    if getattr(session, '_normal_paint_surface', None) is not None:
        from . import nose_toon_normal_baker_normal_surface as normal_surface
        surface_batch = any(command.mode in SURFACE_BRUSH_MODES
            and normal_surface.available(session, command) for command in commands)
    if not surface_batch and _can_fuse_basic_strokes(commands):
        try:
            return _apply_fused_basic_batch(session, commands)
        except GPUNormalPaintError:
            raise
        except Exception as exc:
            raise GPUNormalPaintError(
                f"Fused GPU normal brush batch failed: {exc}"
            ) from exc

    dirty_bounds = None
    changed_pixels = 0
    mirrored_pixels = 0
    gpu_dispatched = False
    session._defer_display_copy = True
    session._deferred_display_bounds = None
    try:
        for command in commands:
            result = apply_stroke(session, command)
            dirty_bounds = _merge_bounds(dirty_bounds, result.dirty_bounds)
            changed_pixels += int(result.estimated_changed_pixels)
            mirrored_pixels += int(result.estimated_mirrored_pixels)
            gpu_dispatched = gpu_dispatched or bool(result.gpu_dispatched)
        display_bounds = session._deferred_display_bounds
    finally:
        session._defer_display_copy = False
        session._deferred_display_bounds = None

    if display_bounds is not None:
        session._copy(
            session.canonical_texture,
            session.display_texture,
            display_bounds,
            target_origin=display_bounds[:2],
            shader_name="display_copy",
            label="display_copy_batch",
        )
    session.last_brush_bounds = dirty_bounds
    return StrokeResult(
        dirty_bounds=dirty_bounds,
        estimated_changed_pixels=changed_pixels,
        estimated_mirrored_pixels=mirrored_pixels,
        gpu_dispatched=gpu_dispatched,
    )


def readback_for_export(*, session=None, image=None):
    if (session is None) == (image is None):
        raise ValueError("Provide exactly one of session or image")
    if session is not None:
        session._ensure_open()
        try:
            values = _buffer_values(session.canonical_texture.read())
        except Exception as exc:
            raise GPUNormalPaintError(
                f"GPU export readback failed: {exc}"
            ) from exc
        session.full_readback_count += 1
        return values
    _width, _height, values = _image_pixels(image)
    return values


def readback_stroke_reference(session):
    session._ensure_open()
    try:
        values = _buffer_values(session.reference_texture.read())
    except Exception as exc:
        raise GPUNormalPaintError(
            f"GPU stroke reference readback failed: {exc}"
        ) from exc
    session.full_readback_count += 1
    return values


def readback_freeze_for_sync(session):
    session._ensure_open()
    try:
        values = _buffer_values(session.freeze_texture.read())
    except Exception as exc:
        raise GPUNormalPaintError(
            f"GPU freeze synchronization readback failed: {exc}"
        ) from exc
    session.full_readback_count += 1
    return values


def rebind_display_texture(session):
    return session.rebind_display_texture()


def end_session(session, *, sync=True):
    if session is None or session.closed:
        return
    try:
        if sync:
            rgba = readback_for_export(session=session)
            session.image.pixels.foreach_set(rgba)
            session.image.update()
            if session.freeze_image is not None:
                freeze = readback_freeze_for_sync(session)
                freeze_rgba = np.empty(freeze.size * 4, dtype=np.float32)
                freeze_rgba[0::4] = freeze
                freeze_rgba[1::4] = freeze
                freeze_rgba[2::4] = freeze
                freeze_rgba[3::4] = 1.0
                session.freeze_image.pixels.foreach_set(freeze_rgba)
                session.freeze_image.update()
            session.image_sync_count += 1
    except Exception as exc:
        raise GPUNormalPaintError(
            f"Failed to synchronize GPU normal paint session: {exc}"
        ) from exc
    finally:
        session._shadow_sculpt_state = None
        if (getattr(session, '_normal_paint_surface', None) is not None
                or getattr(session, '_normal_screen_surface', None) is not None):
            from . import nose_toon_normal_baker_normal_surface as normal_surface
            normal_surface.close(session)
        canonical_surface=getattr(session,'_canonical_surface_reference',None)
        if canonical_surface is not None and not canonical_surface.closed:
            canonical_surface.close()
        session._canonical_surface_reference=None
        screen_surface=getattr(session,'_shadow_screen_surface',None)
        if screen_surface is not None:screen_surface.close()
        session._shadow_screen_surface=None
        session._shadow_structural_residual=None
        session._shadow_zero_residual=None
        session._shadow_sculpt_previous_screen=None
        session._shadow_sculpt_base_ready = False
        session.canonical_texture = None
        session.base_texture = None
        session.position_texture = None
        session.position_texture_secondary = None
        session.position_decode_matrix = None
        session.scratch_texture = None
        session.reference_texture = None
        session.mask_texture = None
        session.gradient_transform_texture = None
        session.surface_mask_texture = None
        session.freeze_texture = None
        session.freeze_scratch_texture = None
        session.display_texture = None
        session.live_preview_texture = None
        session.live_preview_image = None
        session.live_preview_shaders = None
        session._screen_clip_ubo = None
        session._batch_brush_ubo = None
        session.shaders = None
        session.gradient_transform_values = None
        session.surface_mask_values = None
        session.closed = True


def decode_normal_rgba(rgba):
    source = _rgba_values(rgba)
    if np is not None:
        pixels = source.reshape(-1, 4)
        normals = pixels[:, :3] * 2.0 - 1.0
        lengths = np.linalg.norm(normals, axis=1)
        valid = lengths > 1.0e-12
        normals[valid] /= lengths[valid, None]
        normals[~valid] = (0.0, 0.0, 1.0)
        return normals.astype(np.float32, copy=False), pixels[:, 3].copy()

    normals = []
    alpha = []
    for index in range(0, len(source), 4):
        normal = [source[index + axis] * 2.0 - 1.0 for axis in range(3)]
        length = math.sqrt(sum(component * component for component in normal))
        if length <= 1.0e-12:
            normal = [0.0, 0.0, 1.0]
        else:
            normal = [component / length for component in normal]
        normals.append(normal)
        alpha.append(source[index + 3])
    return normals, alpha


def resample_normal_rgba(
    rgba,
    source_width,
    source_height,
    target_width,
    target_height,
):
    source_width = _positive_size(source_width, "Source width")
    source_height = _positive_size(source_height, "Source height")
    target_width = _positive_size(target_width, "Target width")
    target_height = _positive_size(target_height, "Target height")
    source = _flat_values(
        rgba,
        source_width * source_height * 4,
        "Source RGBA",
    )
    if np is not None:
        pixels = source.reshape(source_height, source_width, 4)
        sparse = target_width * target_height * 4 < source_width * source_height
        if not sparse:
            normals, alpha = decode_normal_rgba(source)
            normals = normals.reshape(source_height, source_width, 3)
            alpha = alpha.reshape(source_height, source_width)
        x = (
            (np.arange(target_width, dtype=np.float32) + 0.5)
            * source_width
            / target_width
            - 0.5
        )
        y = (
            (np.arange(target_height, dtype=np.float32) + 0.5)
            * source_height
            / target_height
            - 0.5
        )
        x = np.clip(x, 0.0, source_width - 1)
        y = np.clip(y, 0.0, source_height - 1)
        x0 = np.floor(x).astype(np.int64)
        y0 = np.floor(y).astype(np.int64)
        x1 = np.minimum(x0 + 1, source_width - 1)
        y1 = np.minimum(y0 + 1, source_height - 1)
        tx = (x - x0)[None, :, None]
        ty = (y - y0)[:, None, None]
        if sparse:
            # Only four contributing texels per output need normal decoding.
            # Keep the exact original float32 decode and float64 interpolation.
            samples = [pixels[yy[:, None], xx[None, :]] for yy, xx in
                       ((y0, x0), (y0, x1), (y1, x0), (y1, x1))]
            decoded = [decode_normal_rgba(sample.reshape(-1))[0].reshape(target_height, target_width, 3)
                       for sample in samples]
            top = decoded[0] * (1.0 - tx)
            top += decoded[1] * tx
            bottom = decoded[2] * (1.0 - tx)
            bottom += decoded[3] * tx
        else:
            top = normals[y0[:, None], x0[None, :]] * (1.0 - tx)
            top += normals[y0[:, None], x1[None, :]] * tx
            bottom = normals[y1[:, None], x0[None, :]] * (1.0 - tx)
            bottom += normals[y1[:, None], x1[None, :]] * tx
        sampled_normals = top * (1.0 - ty) + bottom * ty
        lengths = np.linalg.norm(sampled_normals, axis=-1, keepdims=True)
        valid = lengths > 1.0e-12
        sampled_normals /= np.where(valid, lengths, 1.0)
        sampled_normals[~valid[:, :, 0]] = (0.0, 0.0, 1.0)

        alpha = pixels[:, :, 3]
        tx_alpha = tx[:, :, 0]
        ty_alpha = ty[:, :, 0]
        alpha_top = alpha[y0[:, None], x0[None, :]] * (1.0 - tx_alpha)
        alpha_top += alpha[y0[:, None], x1[None, :]] * tx_alpha
        alpha_bottom = alpha[y1[:, None], x0[None, :]] * (1.0 - tx_alpha)
        alpha_bottom += alpha[y1[:, None], x1[None, :]] * tx_alpha
        sampled_alpha = alpha_top * (1.0 - ty_alpha) + alpha_bottom * ty_alpha

        output = np.empty((target_height, target_width, 4), dtype=np.float32)
        output[:, :, :3] = sampled_normals * 0.5 + 0.5
        output[:, :, 3] = sampled_alpha
        return output.reshape(-1)

    normals, alpha = decode_normal_rgba(source)
    output = []
    for target_y in range(target_height):
        source_y = (target_y + 0.5) * source_height / target_height - 0.5
        source_y = max(0.0, min(source_height - 1, source_y))
        y0 = int(math.floor(source_y))
        y1 = min(y0 + 1, source_height - 1)
        ty = source_y - y0
        for target_x in range(target_width):
            source_x = (target_x + 0.5) * source_width / target_width - 0.5
            source_x = max(0.0, min(source_width - 1, source_x))
            x0 = int(math.floor(source_x))
            x1 = min(x0 + 1, source_width - 1)
            tx = source_x - x0

            indices = (
                y0 * source_width + x0,
                y0 * source_width + x1,
                y1 * source_width + x0,
                y1 * source_width + x1,
            )
            weights = (
                (1.0 - tx) * (1.0 - ty),
                tx * (1.0 - ty),
                (1.0 - tx) * ty,
                tx * ty,
            )
            normal = [
                sum(normals[index][axis] * weight for index, weight in zip(indices, weights))
                for axis in range(3)
            ]
            length = math.sqrt(sum(component * component for component in normal))
            if length <= 1.0e-12:
                normal = [0.0, 0.0, 1.0]
            else:
                normal = [component / length for component in normal]
            sampled_alpha = sum(
                alpha[index] * weight for index, weight in zip(indices, weights)
            )
            output.extend(
                (
                    normal[0] * 0.5 + 0.5,
                    normal[1] * 0.5 + 0.5,
                    normal[2] * 0.5 + 0.5,
                    sampled_alpha,
                )
            )
    return output

