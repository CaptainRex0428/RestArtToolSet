from __future__ import annotations

import math

try:
    import numpy as np
except ImportError:
    np = None


NEUTRAL_HEIGHT = 0.5
BRUSH_MODES = {"RAISE", "LOWER", "SMOOTH", "RESTORE", "PAINT_HEIGHT", "FILL"}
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
ALL_BRUSH_MODES = BRUSH_MODES | ADVANCED_BRUSH_MODES | {"FREEZE_MASK"}


def detail_height_amplitude(max_dimension, depth_scale=1.0):
    return max(0.0, float(max_dimension)) * 0.01 * max(0.0, float(depth_scale))


def radial_brush_radius(
    start_radius,
    start_distance,
    current_distance,
    minimum=1.0,
    maximum=512.0,
):
    scale = max(0.0, float(current_distance)) / max(1.0e-6, float(start_distance))
    return max(float(minimum), min(float(maximum), float(start_radius) * scale))


def create_height_layer(width, height):
    width = int(width)
    height = int(height)
    if width <= 0 or height <= 0:
        raise ValueError("Height layer dimensions must be positive")
    return [NEUTRAL_HEIGHT] * (width * height)


def clear_height_layer(values):
    return tuple(NEUTRAL_HEIGHT for _value in values)


def decode_signed_height(values):
    return [(float(value) - NEUTRAL_HEIGHT) * 2.0 for value in values]


def encode_signed_height(values):
    return [
        max(0.0, min(1.0, NEUTRAL_HEIGHT + float(value) * 0.5))
        for value in values
    ]


def rgba_to_height_layer(pixels, width, height):
    pixel_count = int(width) * int(height)
    data = list(pixels)
    if len(data) != pixel_count * 4:
        raise ValueError("RGBA height image dimensions do not match")
    return [float(data[index * 4]) for index in range(pixel_count)]


def height_layer_to_rgba(values):
    output = []
    for value in values:
        encoded = max(0.0, min(1.0, float(value)))
        output.extend((encoded, encoded, encoded, 1.0))
    return output


def _smoothstep(value):
    value = max(0.0, min(1.0, float(value)))
    return value * value * (3.0 - 2.0 * value)


def _brush_centers(center_uv, mirror_u, mirror_u_center, mirrored_uv=None):
    u = float(center_uv[0])
    v = float(center_uv[1])
    centers = [(u, v)]
    if mirror_u:
        mirrored = (
            (float(mirrored_uv[0]), float(mirrored_uv[1]))
            if mirrored_uv is not None
            else (2.0 * float(mirror_u_center) - u, v)
        )
        if math.hypot(mirrored[0] - u, mirrored[1] - v) > 1.0e-8:
            centers.append(mirrored)
    return centers


BRUSH_SHAPES = ('CIRCLE','ELLIPSE','SQUARE','DIAMOND')


def brush_tip_weights(dx,dy,radius,falloff,*,hardness=0.,shape='CIRCLE',aspect=.5,rotation=0.):
    """Outer-circle radius footprint, shared by UV and projected CPU stamps."""
    shape=str(shape).upper()
    if shape not in BRUSH_SHAPES:raise ValueError('Unsupported brush shape: '+shape)
    h=min(1.,max(0.,float(hardness)));a=min(1.,max(.1,float(aspect)))
    c=math.cos(float(rotation));sn=math.sin(float(rotation))
    x=c*dx+sn*dy;y=-sn*dx+c*dy
    if np is None or (np.isscalar(dx) and np.isscalar(dy)):
        d=math.hypot(x,y/a) if shape=='ELLIPSE' else max(abs(x),abs(y))*math.sqrt(2.) if shape=='SQUARE' else abs(x)+abs(y) if shape=='DIAMOND' else math.hypot(dx,dy)
        if radius<=0.:return float(d<=.5)
        if h>=1.:return float(d<float(radius))
        t=max(0.,min(1.,(1.-d/float(radius))/(1.-h)))
        return (t*t*(3.-2.*t))**max(.05,float(falloff))
    d=np.hypot(x,y/a) if shape=='ELLIPSE' else np.maximum(np.abs(x),np.abs(y))*math.sqrt(2.) if shape=='SQUARE' else np.abs(x)+np.abs(y) if shape=='DIAMOND' else np.hypot(dx,dy)
    if radius<=0.:return (d<=.5).astype(np.float32)
    if h>=1.:return (d<float(radius)).astype(np.float32)
    t=np.clip((1.-d/float(radius))/(1.-h),0.,1.)
    return np.power(t*t*(3.-2.*t),max(.05,float(falloff))).astype(np.float32)


def _stamp_weights(width, height, centers, radius, falloff, mask, *, hardness=0.,shape="CIRCLE",aspect=.5,rotation=0.,weight_override=None):
    width = int(width)
    height = int(height)
    radius = max(float(radius), 0.0)
    exponent = max(0.05, float(falloff))
    weights = [0.0] * (width * height)
    for center_index,(center_u, center_v) in enumerate(centers):
        center_x = center_u * max(1, width - 1)
        center_y = center_v * max(1, height - 1)
        min_x = max(0, int(math.floor(center_x - max(radius, 0.5))))
        max_x = min(width - 1, int(math.ceil(center_x + max(radius, 0.5))))
        min_y = max(0, int(math.floor(center_y - max(radius, 0.5))))
        max_y = min(height - 1, int(math.ceil(center_y + max(radius, 0.5))))
        for y in range(min_y, max_y + 1):
            for x in range(min_x, max_x + 1):
                index = y * width + x
                if mask is not None:
                    mask_value = max(0.0, min(1.0, float(mask[index])))
                    if mask_value <= 0.0:
                        continue
                else:
                    mask_value = 1.0
                value = float(weight_override[index]) if weight_override is not None and center_index==0 else brush_tip_weights(x-center_x,y-center_y,radius,falloff,hardness=hardness,shape=shape,aspect=aspect,rotation=rotation)
                weights[index] = max(weights[index], value * mask_value)
    return weights


def _neighbor_average(values, width, height, x, y, mask):
    total = 0.0
    weight = 0.0
    for ny in range(max(0, y - 1), min(height - 1, y + 1) + 1):
        for nx in range(max(0, x - 1), min(width - 1, x + 1) + 1):
            index = ny * width + nx
            if mask is not None and float(mask[index]) <= 0.0:
                continue
            total += float(values[index])
            weight += 1.0
    return total / weight if weight > 0.0 else float(values[y * width + x])


def _sample_bilinear(array, x, y):
    height, width = array.shape
    x = np.clip(x, 0.0, max(0, width - 1))
    y = np.clip(y, 0.0, max(0, height - 1))
    x0 = np.floor(x).astype(np.int64)
    y0 = np.floor(y).astype(np.int64)
    x1 = np.minimum(x0 + 1, width - 1)
    y1 = np.minimum(y0 + 1, height - 1)
    tx = x - x0
    ty = y - y0
    top = array[y0, x0] * (1.0 - tx) + array[y0, x1] * tx
    bottom = array[y1, x0] * (1.0 - tx) + array[y1, x1] * tx
    return top * (1.0 - ty) + bottom * ty


def sample_height_gradient(values, width, height, uv):
    width = int(width)
    height = int(height)
    if np is None:
        x = max(0, min(width - 1, int(round(float(uv[0]) * max(1, width - 1)))))
        y = max(0, min(height - 1, int(round(float(uv[1]) * max(1, height - 1)))))
        source = [float(value) for value in values]
        center = source[y * width + x]
        left = source[y * width + max(0, x - 1)]
        right = source[y * width + min(width - 1, x + 1)]
        down = source[max(0, y - 1) * width + x]
        up = source[min(height - 1, y + 1) * width + x]
        return center, 0.5 * (right - left), 0.5 * (up - down)
    source = np.asarray(values, dtype=np.float32).reshape(height, width)
    x = float(uv[0]) * max(1, width - 1)
    y = float(uv[1]) * max(1, height - 1)
    center = float(_sample_bilinear(source, np.asarray(x), np.asarray(y)))
    gradient_x = 0.5 * float(
        _sample_bilinear(source, np.asarray(x + 1.0), np.asarray(y))
        - _sample_bilinear(source, np.asarray(x - 1.0), np.asarray(y))
    )
    gradient_y = 0.5 * float(
        _sample_bilinear(source, np.asarray(x), np.asarray(y + 1.0))
        - _sample_bilinear(source, np.asarray(x), np.asarray(y - 1.0))
    )
    return center, gradient_x, gradient_y


def _advanced_roi(values, width, height, center_uv, radius, falloff, mask, extra_uvs=(), *,hardness=0.,shape="CIRCLE",aspect=.5,rotation=0.,weight_override=None):
    width = int(width)
    height = int(height)
    target = np.asarray(values, dtype=np.float32).reshape(height, width)
    if not target.flags.writeable:
        target = target.copy()
    radius = max(0.5, float(radius))
    centers = [center_uv, *extra_uvs]
    pixel_centers = [
        (float(uv[0]) * max(1, width - 1), float(uv[1]) * max(1, height - 1))
        for uv in centers
        if uv is not None
    ]
    x0 = max(0, int(math.floor(min(x for x, _y in pixel_centers) - radius - 1.0)))
    x1 = min(width, int(math.ceil(max(x for x, _y in pixel_centers) + radius + 1.0)) + 1)
    y0 = max(0, int(math.floor(min(y for _x, y in pixel_centers) - radius - 1.0)))
    y1 = min(height, int(math.ceil(max(y for _x, y in pixel_centers) + radius + 1.0)) + 1)
    if x0 >= x1 or y0 >= y1:
        return target.reshape(-1), None
    yy, xx = np.ogrid[y0:y1, x0:x1]
    center_x, center_y = pixel_centers[0]
    weights=brush_tip_weights(xx-center_x,yy-center_y,radius,falloff,hardness=hardness,shape=shape,aspect=aspect,rotation=rotation)
    if weight_override is not None:weights=np.asarray(weight_override,dtype=np.float32).reshape(height,width)[y0:y1,x0:x1].copy()
    if mask is not None:
        mask_array = np.asarray(mask, dtype=np.float32).reshape(height, width)
        weights *= np.clip(mask_array[y0:y1, x0:x1], 0.0, 1.0)
    return target.reshape(-1), (
        target, x0, y0, x1, y1, xx, yy, weights, center_x, center_y
    )


def _box_blur_roi(target, x0, y0, x1, y1):
    height, width = target.shape
    expanded = target[
        max(0, y0 - 1):min(height, y1 + 1),
        max(0, x0 - 1):min(width, x1 + 1),
    ]
    pad = (
        (1 if y0 == 0 else 0, 1 if y1 == height else 0),
        (1 if x0 == 0 else 0, 1 if x1 == width else 0),
    )
    padded = np.pad(expanded, pad, mode="edge")
    result = np.zeros((y1 - y0, x1 - x0), dtype=np.float32)
    for offset_y in range(3):
        for offset_x in range(3):
            result += padded[
                offset_y:offset_y + result.shape[0],
                offset_x:offset_x + result.shape[1],
            ]
    return result / 9.0


def _masked_sample_bilinear(array, x, y, mask, fallback):
    """Reweight valid texels; frozen/outside-surface values never leak in."""
    if mask is None:
        return _sample_bilinear(array, x, y)
    height, width = array.shape
    x = np.clip(x, 0.0, width - 1)
    y = np.clip(y, 0.0, height - 1)
    x0 = np.floor(x).astype(np.int64)
    y0 = np.floor(y).astype(np.int64)
    x1, y1 = np.minimum(x0 + 1, width - 1), np.minimum(y0 + 1, height - 1)
    tx, ty = x - x0, y - y0
    total = np.zeros(np.broadcast_shapes(np.shape(x), np.shape(y)), dtype=np.float32)
    count = np.zeros_like(total)
    for px, py, weight in ((x0,y0,(1-tx)*(1-ty)), (x1,y0,tx*(1-ty)),
                           (x0,y1,(1-tx)*ty), (x1,y1,tx*ty)):
        allowed = weight * np.clip(mask[py, px], 0.0, 1.0)
        total += array[py, px] * allowed
        count += allowed
    return np.where(count > 1.e-8, total / np.maximum(count, 1.e-8), fallback)


def _wide_masked_mean(array, xx, yy, radius, mask):
    """Fixed 25 taps keep work bounded independently of texture resolution."""
    step = max(1, min(8, int(math.floor(float(radius) * 0.125 + 0.5))))
    height, width = array.shape
    total = np.zeros(np.broadcast_shapes(xx.shape, yy.shape), dtype=np.float32)
    count = np.zeros_like(total)
    for oy in range(-2, 3):
        for ox in range(-2, 3):
            px = np.clip(xx + ox * step, 0, width - 1)
            py = np.clip(yy + oy * step, 0, height - 1)
            allowed = 1.0 if mask is None else np.clip(mask[py, px], 0.0, 1.0)
            total += array[py, px] * allowed
            count += allowed
    return np.where(count > 1.e-8, total / np.maximum(count, 1.e-8), array[yy, xx])


def apply_advanced_brush_roi(
    values,
    width,
    height,
    center_uv,
    radius,
    strength,
    falloff,
    mode,
    *,
    mask=None,
    pressure=1.0,
    previous_uv=None,
    stroke_origin_uv=None,
    sample_uv=None,
    reference_values=None,
    sampling_mask=None,
    twist_angle=None,
    hardness=0.,
    shape="CIRCLE",
    aspect=.5,
    rotation=0.,
    weight_override=None,
):
    mode = str(mode).upper()
    if mode not in ADVANCED_BRUSH_MODES:
        raise ValueError(f"Unsupported advanced brush mode: {mode}")
    if np is None:
        if mode in {"SMEAR", "RELAX", "AMPLIFY", "ATTENUATE", "TWIST", "PLANE"}:
            raise RuntimeError("These normal brushes require Blender's bundled NumPy")
        fallback = {
            "RIDGE": "RAISE",
            "GROOVE": "LOWER",
            "EDGE_SOFTEN": "SMOOTH",
        }.get(mode, "SMOOTH")
        return apply_brush_stamp_roi(
            values, width, height, center_uv, radius, strength, falloff, fallback,
            mask=mask, pressure=pressure,hardness=hardness,shape=shape,aspect=aspect,rotation=rotation,weight_override=weight_override,
        )

    flat, context = _advanced_roi(
        values, width, height, center_uv, radius, falloff, mask,
        hardness=hardness,shape=shape,aspect=aspect,rotation=rotation,weight_override=weight_override
    )
    if context is None:
        return flat, None, 0
    target, x0, y0, x1, y1, xx, yy, weights, center_x, center_y = context
    roi = target[y0:y1, x0:x1]
    before = roi.copy()
    amount = max(0.0, float(strength)) * max(0.0, float(pressure))
    blend = np.clip(amount * weights, 0.0, 1.0)
    reference = np.asarray(
        reference_values if reference_values is not None else values,
        dtype=np.float32,
    ).reshape(int(height), int(width))
    sample_uv = sample_uv if sample_uv is not None else center_uv
    source_mask = sampling_mask if sampling_mask is not None else mask
    if source_mask is not None:
        source_mask = np.asarray(source_mask, dtype=np.float32).reshape(int(height), int(width))

    if mode in {"RELAX", "AMPLIFY", "ATTENUATE"}:
        source = target if mode == "RELAX" else reference
        mean = _wide_masked_mean(source, xx, yy, radius, source_mask)
        if mode == "RELAX":
            desired = mean
        else:
            gain = 1.8 if mode == "AMPLIFY" else 0.25
            desired = mean + (reference[y0:y1, x0:x1] - mean) * gain
        roi[...] = np.clip(before * (1.0 - blend) + desired * blend, 0.0, 1.0)
    elif mode == "SMEAR":
        if previous_uv is None:
            return flat, None, 0
        dx = (float(center_uv[0]) - float(previous_uv[0])) * max(1, int(width) - 1)
        dy = (float(center_uv[1]) - float(previous_uv[1])) * max(1, int(height) - 1)
        desired = _masked_sample_bilinear(target, xx - dx, yy - dy, source_mask, before)
        roi[...] = before * (1.0 - blend) + desired * blend
    elif mode in {"TWIST", "PLANE"}:
        if stroke_origin_uv is None:
            return flat, None, 0
        ox = float(stroke_origin_uv[0]) * max(1, int(width) - 1)
        oy = float(stroke_origin_uv[1]) * max(1, int(height) - 1)
        dx, dy = center_x - ox, center_y - oy
        if mode == "TWIST" and twist_angle is not None:
            if abs(float(twist_angle)) <= 1.e-5:
                return flat, None, 0
        elif math.hypot(dx, dy) <= 1.e-5:
            return flat, None, 0
        if mode == "TWIST":
            angle = max(-math.pi, min(math.pi, float(twist_angle)
                if twist_angle is not None else dx / max(1.0, float(radius))))
            cs, sn = math.cos(angle), math.sin(angle)
            # Inverse rotation samples the stroke-start field, avoiding drift.
            sx = ox + cs * (xx - ox) + sn * (yy - oy)
            sy = oy - sn * (xx - ox) + cs * (yy - oy)
            desired = _masked_sample_bilinear(reference, sx, sy, source_mask, before)
        else:
            anchor = _masked_sample_bilinear(reference, np.asarray(ox), np.asarray(oy), source_mask, 0.5)
            ramp = ((xx - ox) * dx + (yy - oy) * dy) / math.hypot(dx, dy)
            desired = anchor + 0.24 * ramp / max(1.0, float(radius))
        roi[...] = np.clip(before * (1.0 - blend) + desired * blend, 0.0, 1.0)
    elif mode in {"RIDGE", "GROOVE"}:
        signed = 1.0 if mode == "RIDGE" else -1.0
        roi[...] = np.clip(before + signed * 0.5 * amount * weights, 0.0, 1.0)
    elif mode == "FLATTEN":
        sample_value, _gx, _gy = sample_height_gradient(
            reference.reshape(-1), width, height, sample_uv
        )
        roi[...] = before * (1.0 - blend) + float(sample_value) * blend
    elif mode in {"TILT", "TOON_PUSH"}:
        anchor = previous_uv if previous_uv is not None else stroke_origin_uv
        if anchor is None:
            return flat, None, 0
        dx = (float(center_uv[0]) - float(anchor[0])) * max(1, int(width) - 1)
        dy = (float(center_uv[1]) - float(anchor[1])) * max(1, int(height) - 1)
        length = math.hypot(dx, dy)
        if length <= 1.0e-5:
            return flat, None, 0
        direction_x = dx / length
        direction_y = dy / length
        ramp = (
            (xx - center_x) * direction_x + (yy - center_y) * direction_y
        ) / max(1.0, float(radius))
        gain = 0.24 if mode == "TILT" else 0.34
        roi[...] = np.clip(before + gain * amount * weights * ramp, 0.0, 1.0)
    elif mode in {"DRAG", "PINCH", "EXPAND"}:
        if mode == "DRAG":
            anchor = stroke_origin_uv if stroke_origin_uv is not None else previous_uv
            if anchor is None:
                return flat, None, 0
            dx = (float(center_uv[0]) - float(anchor[0])) * max(1, int(width) - 1)
            dy = (float(center_uv[1]) - float(anchor[1])) * max(1, int(height) - 1)
            source_x = xx - dx
            source_y = yy - dy
        else:
            direction_x = xx - center_x
            direction_y = yy - center_y
            warp = 0.45 * amount * weights
            scale = 1.0 + warp if mode == "PINCH" else np.maximum(0.2, 1.0 - warp)
            source_x = center_x + direction_x * scale
            source_y = center_y + direction_y * scale
        sampled = _sample_bilinear(reference, source_x, source_y)
        roi[...] = before * (1.0 - blend) + sampled * blend
    elif mode in {"MATCH_NORMAL", "CLONE"}:
        if mode == "MATCH_NORMAL":
            _value, gradient_x, gradient_y = sample_height_gradient(
                reference.reshape(-1), width, height, sample_uv
            )
            center_value = float(
                _sample_bilinear(target, np.asarray(center_x), np.asarray(center_y))
            )
            desired = (
                center_value
                + gradient_x * (xx - center_x)
                + gradient_y * (yy - center_y)
            )
        else:
            if stroke_origin_uv is None or sample_uv is None:
                return flat, None, 0
            offset_x = (float(sample_uv[0]) - float(stroke_origin_uv[0])) * max(1, int(width) - 1)
            offset_y = (float(sample_uv[1]) - float(stroke_origin_uv[1])) * max(1, int(height) - 1)
            desired = _sample_bilinear(reference, xx + offset_x, yy + offset_y)
        roi[...] = np.clip(before * (1.0 - blend) + desired * blend, 0.0, 1.0)
    else:
        blurred = _box_blur_roi(target, x0, y0, x1, y1)
        desired = (
            blurred
            if mode == "EDGE_SOFTEN"
            else np.clip(before + (before - blurred) * 1.75, 0.0, 1.0)
        )
        roi[...] = before * (1.0 - blend) + desired * blend

    changed_count = int(np.count_nonzero(np.abs(roi - before) > 1.0e-7))
    return target.reshape(-1), (x0, y0, x1, y1) if changed_count else None, changed_count


def apply_freeze_mask_roi(
    values,
    width,
    height,
    center_uv,
    radius,
    strength,
    falloff,
    *,
    base_mask=None,
    pressure=1.0,
    thaw=False,
    hardness=0.,
    shape="CIRCLE",
    aspect=.5,
    rotation=0.,
    weight_override=None,
):
    if np is None:
        return apply_brush_stamp_roi(
            values, width, height, center_uv, radius, strength, falloff,
            "RESTORE" if thaw else "RAISE",
            mask=base_mask, pressure=pressure,hardness=hardness,shape=shape,aspect=aspect,rotation=rotation,weight_override=weight_override,
        )
    flat, context = _advanced_roi(
        values, width, height, center_uv, radius, falloff, base_mask,
        hardness=hardness,shape=shape,aspect=aspect,rotation=rotation,weight_override=weight_override
    )
    if context is None:
        return flat, None, 0
    target, x0, y0, x1, y1, _xx, _yy, weights, _cx, _cy = context
    roi = target[y0:y1, x0:x1]
    before = roi.copy()
    amount = max(0.0, float(strength)) * max(0.0, float(pressure))
    blend = np.clip(amount * weights, 0.0, 1.0)
    desired = 0.0 if thaw else 1.0
    roi[...] = before * (1.0 - blend) + desired * blend
    changed_count = int(np.count_nonzero(np.abs(roi - before) > 1.0e-7))
    return target.reshape(-1), (x0, y0, x1, y1) if changed_count else None, changed_count


def apply_brush_stamp(
    values,
    width,
    height,
    center_uv,
    radius,
    strength,
    falloff,
    mode,
    *,
    mask=None,
    pressure=1.0,
    mirror_u=False,
    mirror_u_center=0.5,
    mirrored_uv=None,
    hardness=0.,
    shape="CIRCLE",
    aspect=.5,
    rotation=0.,
    weight_override=None,
    target_height=.75,
):
    width = int(width)
    height = int(height)
    source = [float(value) for value in values]
    if len(source) != width * height:
        raise ValueError("Height layer dimensions do not match the brush target")
    if mask is not None and len(mask) != len(source):
        raise ValueError("Brush mask dimensions do not match the height layer")
    mode = str(mode).upper()
    if mode not in BRUSH_MODES:
        raise ValueError(f"Unsupported height brush mode: {mode}")
    amount = max(0.0, float(strength)) * max(0.0, float(pressure))
    centers = _brush_centers(center_uv, mirror_u, mirror_u_center, mirrored_uv)
    weights = ([1.0 if mask is None else max(0., min(1., float(mask[i]))) for i in range(len(source))]
               if mode == "FILL" else _stamp_weights(width, height, centers, radius, falloff, mask,hardness=hardness,shape=shape,aspect=aspect,rotation=rotation,weight_override=weight_override))
    output = list(source)
    for index, weight in enumerate(weights):
        blend = max(0.0, min(1.0, amount * weight))
        if blend <= 0.0:
            continue
        if mode == "RAISE":
            target = source[index] + 0.5 * amount * weight
            output[index] = max(0.0, min(1.0, target))
        elif mode == "LOWER":
            target = source[index] - 0.5 * amount * weight
            output[index] = max(0.0, min(1.0, target))
        elif mode == "RESTORE":
            output[index] = source[index] * (1.0 - blend) + NEUTRAL_HEIGHT * blend
        elif mode in {"PAINT_HEIGHT", "FILL"}:
            output[index] = source[index] * (1.0 - blend) + max(0., min(1., float(target_height))) * blend
        else:
            x = index % width
            y = index // width
            target = _neighbor_average(source, width, height, x, y, mask)
            output[index] = source[index] * (1.0 - blend) + target * blend
    return output


def apply_brush_stamp_roi(
    values,
    width,
    height,
    center_uv,
    radius,
    strength,
    falloff,
    mode,
    *,
    mask=None,
    pressure=1.0,
    mirror_u=False,
    mirror_u_center=0.5,
    mirrored_uv=None,
    hardness=0.,
    shape="CIRCLE",
    aspect=.5,
    rotation=0.,
    weight_override=None,
    target_height=.75,
):
    width = int(width)
    height = int(height)
    if np is None:
        output = apply_brush_stamp(
            values, width, height, center_uv, radius, strength, falloff, mode,
            mask=mask, pressure=pressure, mirror_u=mirror_u,
            mirror_u_center=mirror_u_center, mirrored_uv=mirrored_uv,hardness=hardness,shape=shape,aspect=aspect,rotation=rotation,weight_override=weight_override,target_height=target_height,
        )
        changed = [
            index for index, (before, after) in enumerate(zip(values, output))
            if abs(float(before) - float(after)) > 1.0e-7
        ]
        if not changed:
            return output, None, 0
        xs = [index % width for index in changed]
        ys = [index // width for index in changed]
        bounds = (
            max(0, min(xs) - 1),
            max(0, min(ys) - 1),
            min(width, max(xs) + 2),
            min(height, max(ys) + 2),
        )
        return output, bounds, len(changed)

    array = np.asarray(values, dtype=np.float32).reshape(-1)
    if array.size != width * height:
        raise ValueError("Height layer dimensions do not match the brush target")
    if not array.flags.writeable:
        array = array.copy()
    mode = str(mode).upper()
    if mode not in BRUSH_MODES:
        raise ValueError(f"Unsupported height brush mode: {mode}")
    radius = max(0.0, float(radius))
    extent = max(radius, 0.5)
    centers = _brush_centers(center_uv, mirror_u, mirror_u_center, mirrored_uv)
    pixel_centers = [
        (float(u) * max(1, width - 1), float(v) * max(1, height - 1))
        for u, v in centers
    ]
    x0 = max(0, int(math.floor(min(x for x, _y in pixel_centers) - extent)))
    x1 = min(width, int(math.ceil(max(x for x, _y in pixel_centers) + extent)) + 1)
    y0 = max(0, int(math.floor(min(y for _x, y in pixel_centers) - extent)))
    y1 = min(height, int(math.ceil(max(y for _x, y in pixel_centers) + extent)) + 1)
    if mode == "FILL":
        x0, y0, x1, y1 = 0, 0, width, height
    if x0 >= x1 or y0 >= y1:
        return array, None, 0

    target = array.reshape(height, width)
    roi = target[y0:y1, x0:x1]
    before = roi.copy()
    yy, xx = np.ogrid[y0:y1, x0:x1]
    weights = np.zeros(before.shape, dtype=np.float32)
    exponent = max(0.05, float(falloff))
    for center_index,(center_x,center_y) in enumerate(pixel_centers):
        stamp=brush_tip_weights(xx-center_x,yy-center_y,radius,falloff,hardness=hardness,shape=shape,aspect=aspect,rotation=rotation)
        if weight_override is not None and center_index==0:stamp=np.asarray(weight_override,dtype=np.float32).reshape(height,width)[y0:y1,x0:x1]
        np.maximum(weights, stamp, out=weights)

    if mode == "FILL":
        weights.fill(1.)

    mask_array = None if mask is None else np.asarray(mask, dtype=np.float32).reshape(height, width)
    if mask_array is not None:
        weights *= np.clip(mask_array[y0:y1, x0:x1], 0.0, 1.0)
    amount = max(0.0, float(strength)) * max(0.0, float(pressure))
    blend = np.clip(amount * weights, 0.0, 1.0)
    if mode == "RAISE":
        roi[...] = np.clip(before + 0.5 * amount * weights, 0.0, 1.0)
    elif mode == "LOWER":
        roi[...] = np.clip(before - 0.5 * amount * weights, 0.0, 1.0)
    elif mode == "RESTORE":
        roi[...] = before * (1.0 - blend) + NEUTRAL_HEIGHT * blend
    elif mode in {"PAINT_HEIGHT", "FILL"}:
        roi[...] = before * (1.0 - blend) + max(0., min(1., float(target_height))) * blend
    else:
        expanded = target[max(0, y0 - 1):min(height, y1 + 1), max(0, x0 - 1):min(width, x1 + 1)]
        pad = ((1 if y0 == 0 else 0, 1 if y1 == height else 0),
               (1 if x0 == 0 else 0, 1 if x1 == width else 0))
        padded = np.pad(expanded, pad, mode="edge")
        total = np.zeros(before.shape, dtype=np.float32)
        count = np.zeros(before.shape, dtype=np.float32)
        if mask_array is not None:
            expanded_mask = mask_array[max(0, y0 - 1):min(height, y1 + 1), max(0, x0 - 1):min(width, x1 + 1)]
            padded_mask = np.pad(expanded_mask, pad, mode="edge")
        else:
            padded_mask = None
        for offset_y in range(3):
            for offset_x in range(3):
                neighbor = padded[offset_y:offset_y + before.shape[0], offset_x:offset_x + before.shape[1]]
                if padded_mask is None:
                    total += neighbor
                    count += 1.0
                else:
                    allowed = padded_mask[offset_y:offset_y + before.shape[0], offset_x:offset_x + before.shape[1]] > 0.0
                    total += neighbor * allowed
                    count += allowed
        average = np.divide(total, np.maximum(count, 1.0))
        roi[...] = before * (1.0 - blend) + average * blend

    changed_count = int(np.count_nonzero(np.abs(roi - before) > 1.0e-7))
    return array, (x0, y0, x1, y1) if changed_count else None, changed_count

def resample_height_layer(values, source_width, source_height, target_width, target_height):
    source_width = int(source_width)
    source_height = int(source_height)
    target_width = int(target_width)
    target_height = int(target_height)
    source = [float(value) for value in values]
    if len(source) != source_width * source_height:
        raise ValueError("Source height dimensions do not match")
    if source_width == target_width and source_height == target_height:
        return source
    output = []
    for y in range(target_height):
        source_y = ((y + 0.5) * source_height / target_height) - 0.5
        y0 = max(0, min(source_height - 1, int(math.floor(source_y))))
        y1 = min(source_height - 1, y0 + 1)
        ty = max(0.0, min(1.0, source_y - y0))
        for x in range(target_width):
            source_x = ((x + 0.5) * source_width / target_width) - 0.5
            x0 = max(0, min(source_width - 1, int(math.floor(source_x))))
            x1 = min(source_width - 1, x0 + 1)
            tx = max(0.0, min(1.0, source_x - x0))
            top = source[y0 * source_width + x0] * (1.0 - tx) + source[y0 * source_width + x1] * tx
            bottom = source[y1 * source_width + x0] * (1.0 - tx) + source[y1 * source_width + x1] * tx
            output.append(top * (1.0 - ty) + bottom * ty)
    return output


def rasterize_uv_polygons(polygons, width, height):
    width = int(width)
    height = int(height)
    mask = [False] * (width * height)
    for source_polygon in polygons:
        polygon = tuple((float(u), float(v)) for u, v in source_polygon)
        if len(polygon) < 3:
            continue
        min_y = max(0, int(math.floor(min(v for _u, v in polygon) * height - 0.5)))
        max_y = min(height - 1, int(math.ceil(max(v for _u, v in polygon) * height - 0.5)))
        for y in range(min_y, max_y + 1):
            v = (y + 0.5) / height
            intersections = []
            previous_u, previous_v = polygon[-1]
            for current_u, current_v in polygon:
                crosses = (previous_v <= v < current_v) or (current_v <= v < previous_v)
                if crosses and abs(current_v - previous_v) > 1.0e-12:
                    factor = (v - previous_v) / (current_v - previous_v)
                    intersections.append(previous_u + (current_u - previous_u) * factor)
                previous_u, previous_v = current_u, current_v
            intersections.sort()
            for pair in range(0, len(intersections) - 1, 2):
                start_u = intersections[pair]
                end_u = intersections[pair + 1]
                min_x = max(0, int(math.ceil(start_u * width - 0.5)))
                max_x = min(width - 1, int(math.floor(end_u * width - 0.5)))
                row = y * width
                for x in range(min_x, max_x + 1):
                    mask[row + x] = True
    return mask
