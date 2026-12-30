"""NumPy preparation and sampling for the authored SDF shadow material.

This is a rendering layer; it does not claim that one normal can represent the
whole atlas.  The independently editable/exportable normal layer stays intact.
All arrays and source UVs in this module use a TOP-LEFT origin.

Each source frame stores (signed distance, original gray).  Spatial filtering
happens BEFORE ``encode_sample``.  Its inverse-smoothstep gray encoding makes
every key angle reproduce the original bilinear gray sample, including its
antialiasing, without a discontinuous special case at angular keys.  Between
keys we interpolate signed fields, never the two gray images.
"""
from __future__ import annotations

import math
import time
import numpy as np
from . import nose_toon_normal_baker_shadow_atlas_math as solver


ENCODING = 'SIGNED_DISTANCE_RAW_INVERSE_SMOOTHSTEP_V1_BOUNDARY_ARTIFACT_CLEANUP'
SAMPLE_PURITY_EPS = 1.e-6
DECODED_MONOTONE_FADE = 'DECODED_MONOTONE_FADE'
SHARED_POSITIVE_ENDPOINTS = 'SHARED_POSITIVE_ENDPOINTS'
MIRRORED_ENDPOINTS = 'MIRRORED_ENDPOINTS'


def backlight_gate(angle_deg):
    """Return a smooth 0..1 gate for horizontal back lighting.

    The authored atlas is a front/side shadow reference.  A positive island
    must not remain a white receiver when the light moves behind the head.
    Keep the exact side key unchanged at 90 degrees, then move the signed
    field toward darkness at the shared 180 degree endpoint. This controls
    the boundary, never the brightness of an already decoded lit region.
    """
    angle = abs(float(angle_deg))
    t = float(np.clip((angle - 90.0) / 90.0, 0.0, 1.0))
    return t * t * (3.0 - 2.0 * t)


def decode_field(field):
    """The GPU must use this same smoothstep(-.5, .5, field) decoder."""
    t = np.clip(np.asarray(field, np.float32) + .5, 0., 1.)
    return (t*t*(3.-2.*t)).astype(np.float32)


def inverse_smoothstep(gray):
    """Canonical [-.5,.5] field representing an already final brightness."""
    gray=np.clip(np.asarray(gray,np.float32),0.,1.)
    return (-np.sin(np.arcsin(np.clip(1.-2.*gray,-1.,1.))/3.)).astype(np.float32)


def blend_final_fields(first,second,factor,*,terminal_fade=False):
    """Blend after normal edits and protected/missing-sample fallbacks.

    A near-white initial key and a constant-black final key have no useful
    moving contour. Their qualified intervals blend final brightness, so the
    adjacent shape appears or disappears without fragmenting its support.
    The legacy terminal_fade keyword selects this same endpoint operation.
    """
    first=np.asarray(first,np.float32);second=np.asarray(second,np.float32)
    factor=float(np.clip(factor,0.,1.))
    if factor==0.:return first.copy()
    if factor==1.:return second.copy()
    if terminal_fade:
        return inverse_smoothstep((1.-factor)*decode_field(first)+factor*decode_field(second))
    return np.clip((1.-factor)*first+factor*second,
                   np.minimum(first,second),np.maximum(first,second)).astype(np.float32)


def encode_sample(distance, gray):
    """Encode an already spatially filtered RG sample, not source texels.

    Keeping raw in a separate channel is essential: decoding bilinear samples
    of a pre-encoded grayscale texture would not preserve its gray edges.
    """
    d = np.asarray(distance, np.float32)
    g = np.clip(np.asarray(gray, np.float32), 0., 1.)
    inv = -np.sin(np.arcsin(np.clip(1.-2.*g, -1., 1.))/3.)
    pure = np.where(g >= .5, 1., -1.)*np.maximum(np.abs(d), .5)
    # Float32 bilinear weights need not sum to exactly one. A pure-white
    # sample can become 0.99999994; treating that as an antialias pixel drops
    # its positive distance to .5 and creates speckles between angular keys.
    return np.where((g > SAMPLE_PURITY_EPS) & (g < 1.-SAMPLE_PURITY_EPS), inv, pure).astype(np.float32)


def _shape(size, original):
    h, w = original
    if size is None:
        return h, w
    if np.isscalar(size):
        scale = min(1., float(size)/max(h, w))
        return max(2, int(round(h*scale))), max(2, int(round(w*scale)))
    if len(size) != 2:
        raise ValueError('贴图尺寸必须为最大边长，或 (height, width)。')
    result = tuple(int(v) for v in size)
    if min(result) < 2:
        raise ValueError('贴图尺寸至少为 2 × 2。')
    return result


def _grid(shape):
    h, w = shape
    x = np.linspace(0., 1., w, dtype=np.float32)
    y = np.linspace(0., 1., h, dtype=np.float32)
    return np.stack(np.broadcast_arrays(x[None, :], y[:, None]), axis=-1)


def _resample(image, shape):
    if tuple(image.shape[:2]) == tuple(shape):
        return np.asarray(image, np.float32).copy()
    # Bound temporary coordinate/sample arrays on full-resolution atlases.
    h, w = shape
    out = np.empty((h, w)+image.shape[2:], np.float32)
    x = np.linspace(0., 1., w, dtype=np.float32)
    for y0 in range(0, h, 128):
        ys = np.arange(y0, min(y0+128, h), dtype=np.float32)/(h-1)
        uv = np.stack(np.broadcast_arrays(x[None, :], ys[:, None]), axis=-1)
        out[y0:y0+len(ys)] = solver.sample_image(image, uv)
    return out


def _near_boundary_distance(raw, distance, valid, iterations=4):
    """Repair the source-resolution narrow band lost by coarse jump flooding.

    Both binary edge pixels, every authored gray pixel, and its adjacent pure
    pixels have magnitude .5.  Thus an inverse-smoothstep gray sample tends to
    the SAME ±.5 value as the first pure pixel.  A coarse boundary estimate of
    e.g. three pixels cannot introduce a gray/pure encoding seam there.
    Farther samples use the coarse distance, limited by this short chamfer
    band.  This is preparation only, with no SciPy/runtime dependency.
    """
    labels = raw >= .5
    edge = ((raw > SAMPLE_PURITY_EPS) & (raw < 1.-SAMPLE_PURITY_EPS)) & valid
    diff = (labels[1:] != labels[:-1]) & valid[1:] & valid[:-1]
    edge[1:] |= diff
    edge[:-1] |= diff
    diff = (labels[:, 1:] != labels[:, :-1]) & valid[:, 1:] & valid[:, :-1]
    edge[:, 1:] |= diff
    edge[:, :-1] |= diff
    gray = (raw > SAMPLE_PURITY_EPS) & (raw < 1.-SAMPLE_PURITY_EPS) & valid
    # The first pure sample beside an antialiased gray edge must be ±.5 too.
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dy == dx == 0:
                continue
            yd = slice(max(0, -dy), min(len(raw), len(raw)-dy))
            ys = slice(max(0, dy), min(len(raw), len(raw)+dy))
            xd = slice(max(0, -dx), min(raw.shape[1], raw.shape[1]-dx))
            xs = slice(max(0, dx), min(raw.shape[1], raw.shape[1]+dx))
            edge[yd, xd] |= gray[ys, xs] & valid[yd, xd]
    band = np.where(edge, .5, np.inf).astype(np.float32)
    for _ in range(max(0, int(iterations))):
        old = band.copy()
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1),
                       (-1, -1), (-1, 1), (1, -1), (1, 1)):
            yd = slice(max(0, -dy), min(len(raw), len(raw)-dy))
            ys = slice(max(0, dy), min(len(raw), len(raw)+dy))
            xd = slice(max(0, -dx), min(raw.shape[1], raw.shape[1]-dx))
            xs = slice(max(0, dx), min(raw.shape[1], raw.shape[1]+dx))
            np.minimum(band[yd, xd], old[ys, xs]+math.hypot(dy, dx), out=band[yd, xd])
    magnitude = np.maximum(np.minimum(np.abs(distance), band), .5)
    return (np.where(labels, 1., -1.)*magnitude).astype(np.float32), int(edge.sum())


def _validate(images, angles_deg, valid_mask, tile_size, max_distance_size):
    a = np.asarray(images, np.float32)
    angles = np.asarray(angles_deg, np.float32)
    if a.ndim != 3 or len(a) < 2 or min(a.shape[1:]) < 2:
        raise ValueError('需要至少两张相同尺寸的灰度图。')
    if angles.shape != (len(a),) or not np.isfinite(angles).all() or np.any(np.diff(angles) <= 0):
        raise ValueError('角度必须与图片一一对应并严格递增。')
    if abs(float(angles[0])) > 1.e-5 or abs(float(angles[-1])-180.) > 1.e-5:
        raise ValueError('材质图集需要覆盖 0° 至 180° 两个端点。')
    if not np.isfinite(a).all() or a.min() < 0. or a.max() > 1.:
        raise ValueError('灰度参考值必须是有限的 0 至 1 数值。')
    valid = np.ones(a.shape[1:], bool) if valid_mask is None else np.asarray(valid_mask, bool)
    if valid.shape != a.shape[1:]:
        raise ValueError('原图有效区域尺寸不一致。')
    if int(max_distance_size) < 2:
        raise ValueError('距离分析尺寸至少为 2。')
    return a, angles, valid, _shape(tile_size, a.shape[1:])


def _initial_endpoint_transition(images,valid,continuous_chart):
    """Qualify the first interval from changing face observations only.

    Constant-black neck artwork is a valid static observation and must not
    disqualify a white face endpoint or be rewritten to enable this policy.
    Qualification changes interpolation, never an input key or its distance.
    """
    a=np.asarray(images,np.float32);domain=np.asarray(valid,bool)
    changing=domain&(np.ptp(a,axis=0)>.1)
    count=int(changing.sum());pure=int(np.count_nonzero(changing&(a[0]>=1.-SAMPLE_PURITY_EPS)))
    fraction=float(pure/count) if count else 0.
    applied=bool(continuous_chart and count and fraction>=.995)
    metrics=dict(applied=applied,policy='CHANGING_FACE_NEAR_WHITE_INITIAL_KEY',
        changing_domain_pixels=count,initial_pure_white_pixels=pure,
        initial_pure_white_fraction=fraction,minimum_pure_white_fraction=.995,
        pure_sample_epsilon=SAMPLE_PURITY_EPS,
        retained_static_dark_pixels=int(np.count_nonzero(domain&(a.max(axis=0)<=SAMPLE_PURITY_EPS))),
        reason='QUALIFIED_NEAR_WHITE_FACE' if applied else ('GEOMETRIC_CHART_ONLY' if not continuous_chart else
            'NO_CHANGING_FACE_DOMAIN' if not count else 'INITIAL_KEY_HAS_SIGNIFICANT_SHADOW'))
    return (DECODED_MONOTONE_FADE if applied else 'DISTANCE_MORPH'),metrics


def _remove_boundary_islands(images, valid, factor=4):
    """Remove tiny authored mask islands touching the UV face boundary.

    The supplied atlas contains a few isolated black/white pixels outside the
    continuous face shadow. They are harmless in the source UV preview but
    become detached cheek shadows after mapping. Large regions and interior
    eye/nose regions are retained; only small boundary-touching components are
    replaced by the opposite value before the distance field is built.
    """
    a=np.asarray(images,np.float32).copy();v=np.asarray(valid,bool);h,w=v.shape
    step=max(1,int(factor));hh,ww=h//step,w//step
    vc=v[:hh*step,:ww*step].reshape(hh,step,ww,step).mean((1,3))>.5
    boundary=vc.copy();boundary[1:-1,1:-1] &= (
        vc[:-2,1:-1]&vc[2:,1:-1]&vc[1:-1,:-2]&vc[1:-1,2:])==False
    # The atlas has a second class of artifacts that is not attached to the
    # valid-mask boundary: detached UV islands inside the face chart.  At the
    # source resolution these islands can be thousands of pixels wide, yet
    # they become thin cheek/forehead strips after the model UV is sampled.
    # Work on the same coarse chart used below and remove small components
    # anywhere in the valid chart.  Large authored shadow regions remain.
    detached_threshold=max(128, min(512, int(vc.sum()*.008)))
    stats=[]
    for k in range(a.shape[0]):
        coarse=a[k,:hh*step,:ww*step].reshape(hh,step,ww,step).mean((1,3))>=.5
        seen=np.zeros_like(coarse,bool);remove=np.zeros_like(coarse,bool)
        remove_value=np.full(coarse.shape,np.nan,np.float32)
        threshold=max(48,int(vc.sum()*.06))
        components=[];largest={False:0,True:0}
        for y,x in zip(*np.where(vc)):
            if seen[y,x]:continue
            label=coarse[y,x];stack=[(int(y),int(x))];seen[y,x]=True;component=[];touch=False
            while stack:
                yy,xx=stack.pop();component.append((yy,xx));touch|=bool(boundary[yy,xx])
                for dy,dx in ((1,0),(-1,0),(0,1),(0,-1)):
                    ny,nx=yy+dy,xx+dx
                    if 0<=ny<hh and 0<=nx<ww and vc[ny,nx] and not seen[ny,nx] and coarse[ny,nx]==label:
                        seen[ny,nx]=True;stack.append((ny,nx))
            components.append((bool(label),touch,component))
            largest[bool(label)]=max(largest[bool(label)],len(component))
        for label,touch,component in components:
            # A detached component can be large enough to evade the absolute
            # cutoff while still being only a small fraction of the authored
            # foreground/background region.  This is the source of the long
            # white strips that reappear on the cheek at oblique angles.
            relative_cutoff=max(detached_threshold,int(largest[label]*.03))
            is_detached_small=len(component)<relative_cutoff
            if (touch and len(component)<threshold) or is_detached_small:
                yy,xx=np.asarray(component,np.int32).T;remove[yy,xx]=True
                # Fill the whole removed component with its opposite label.
                # Flipping each source pixel independently leaves a thin
                # antialiased outline around the old island.
                remove_value[yy,xx]=0. if label else 1.
        expanded=np.repeat(np.repeat(remove,step,axis=0),step,axis=1)[:h,:w]
        expanded_value=np.repeat(np.repeat(remove_value,step,axis=0),step,axis=1)[:h,:w]
        if np.any(expanded):
            # Replace black specks with light and white specks with shadow;
            # subsequent SDF distance reconstruction smooths the boundary.
            a[k][expanded]=expanded_value[expanded]
        stats.append(int(remove.sum()))
    # Remove single-pixel antialias remnants around deleted components.  The
    # signed-distance reconstruction below recreates a continuous soft edge;
    # retaining these isolated source gray pixels would turn them into thin
    # detached bands after bilinear UV sampling.
    for k in range(a.shape[0]):
        gray=(a[k]>1.e-4)&(a[k]<1.-1.e-4)&v
        if not np.any(gray):continue
        binary=a[k]>=.5; votes=np.zeros(binary.shape,np.int16)
        for dy in (-1,0,1):
            for dx in (-1,0,1):
                ys=slice(max(0,-dy),min(h,h-dy)); yd=slice(max(0,dy),min(h,h+dy))
                xs=slice(max(0,-dx),min(w,w-dx)); xd=slice(max(0,dx),min(w,w+dx))
                votes[yd,xd]+=binary[ys,xs]
        a[k][gray]=(votes[gray]>=5).astype(np.float32)
    return a,stats


def _build(images, angles_deg, valid_mask, tile_size, max_distance_size,
           narrow_band_iterations, distance_clip, progress, emit, artifact_cleanup=True):
    started = time.perf_counter()
    a, angles, valid, shape = _validate(images, angles_deg, valid_mask, tile_size, max_distance_size)
    filter_factor=2
    if artifact_cleanup:
        a, artifact_components = _remove_boundary_islands(a,valid,factor=filter_factor)
    else:
        # Geometric charts have already been cleaned in visible face space.
        # Running the UV-area filter again deletes authored Rembrandt islands.
        artifact_components = []
    small_shape = _shape(max_distance_size, a.shape[1:])
    small_valid = _resample(valid.astype(np.float32), small_shape) > .5
    tile_valid = _resample(valid.astype(np.float32), shape) > .5
    pixel_scale = max((a.shape[1]-1)/max(small_shape[0]-1, 1),
                      (a.shape[2]-1)/max(small_shape[1]-1, 1))
    edges = []
    for k, image in enumerate(a):
        solver._progress(progress, k/len(a), '准备 SDF 材质 %d / %d' % (k+1, len(a)))
        raw = _resample(image, shape)
        # Resampling owns its output. Snap endpoint roundoff before finding
        # narrow-band seeds, so a numerically pure region cannot invent a
        # distant boundary and collapse its field to a half-pixel distance.
        raw[raw <= SAMPLE_PURITY_EPS] = 0.
        raw[raw >= 1.-SAMPLE_PURITY_EPS] = 1.
        small = _resample(image, small_shape)
        coarse = np.asarray(solver._signed_distance(small >= .5, small_valid), np.float32)
        distance = _resample(coarse, shape)*pixel_scale
        # The correction uses tile pixels; account for a deliberate quality
        # reduction while retaining source-pixel distance units.
        tile_scale = max((a.shape[1]-1)/max(shape[0]-1, 1),
                         (a.shape[2]-1)/max(shape[1]-1, 1))
        distance, edge_count = _near_boundary_distance(
            raw, distance/tile_scale, tile_valid, narrow_band_iterations)
        distance *= tile_scale
        # Even reduced-resolution first pure samples meet the same decoder.
        distance[np.abs(distance) <= .5*tile_scale+1.e-6] = np.sign(distance[np.abs(distance) <= .5*tile_scale+1.e-6])*.5
        if distance_clip is not None:
            if not math.isfinite(float(distance_clip)) or float(distance_clip) < .5:
                raise ValueError('距离截断必须至少为 .5，或使用 None。')
            np.clip(distance, -float(distance_clip), float(distance_clip), out=distance)
        emit(k, distance, raw)
        edges.append(edge_count)
    solver._progress(progress, 1., 'SDF 材质源图已准备')
    return dict(encoding=ENCODING, pure_sample_epsilon=SAMPLE_PURITY_EPS,
                origin='TOP_LEFT', source_shape=list(a.shape[1:]),
                tile_shape=list(shape), frame_count=len(a), distance_shape=list(small_shape),
                source_resolution_preserved=tuple(shape) == tuple(a.shape[1:]),
                key_fidelity='ORIGINAL_BILINEAR_WITH_BOUNDARY_ARTIFACT_CLEANUP' if tuple(shape) == tuple(a.shape[1:]) else 'RESAMPLED_BILINEAR_WITH_BOUNDARY_ARTIFACT_CLEANUP',
                narrow_band_edge_pixels=edges, narrow_band_iterations=int(narrow_band_iterations),
                distance_units='SOURCE_PIXELS', distance_clip=distance_clip,
                artifact_filter='BOUNDARY_SMALL_COMPONENTS' if artifact_cleanup else 'GEOMETRIC_CHART_PREPARED',artifact_components=artifact_components,
                detached_component_filter='SMALL_VALID_CHART_COMPONENTS',
                detached_component_threshold=int(max(128,min(512,int(np.asarray(valid[::filter_factor,::filter_factor]).sum()*.008)))),
                seconds=time.perf_counter()-started)


def prepare_source(images, angles_deg, valid_mask=None, *, max_distance_size=512,
                   tile_size=None, narrow_band_iterations=4, distance_clip=None, progress=None,
                   artifact_cleanup=True,continuous_chart=False):
    """Return test-friendly ``frames[K,H,W,2]`` in (distance, raw) order."""
    a, angles, valid, shape = _validate(images, angles_deg, valid_mask, tile_size, max_distance_size)
    frames = np.empty((len(a),)+shape+(2,), np.float32)
    def emit(k, distance, raw):
        frames[k, :, :, 0] = distance
        frames[k, :, :, 1] = raw
    metrics = _build(a, angles, valid_mask, tile_size, max_distance_size,
                     narrow_band_iterations, distance_clip, progress, emit, artifact_cleanup)
    metrics['frames_bytes'] = int(frames.nbytes)
    initial_transition,initial_metrics=_initial_endpoint_transition(a,valid,continuous_chart)
    metrics['initial_endpoint']=initial_metrics;metrics['initial_transition']=initial_transition
    return dict(frames=frames, angles_deg=angles.copy(), encoding=ENCODING,
                initial_transition=initial_transition,origin='TOP_LEFT', metrics=metrics)


def _layout(frame_count, shape, columns, gutter):
    h, w = shape
    tile_count = (int(frame_count)+1)//2
    columns = int(math.ceil(math.sqrt(tile_count))) if columns is None else int(columns)
    gutter = int(gutter)
    if columns < 1 or gutter < 0:
        raise ValueError('图集列数必须为正，留边不能为负。')
    rows = int(math.ceil(tile_count/columns))
    rects = np.empty((frame_count, 4), np.int32)
    channels = (np.arange(frame_count, dtype=np.int32) % 2)*2
    for k in range(frame_count):
        tile = k//2
        rects[k] = ((tile % columns)*(w+2*gutter)+gutter,
                    (tile//columns)*(h+2*gutter)+gutter, w, h)
    return (rows*(h+2*gutter), columns*(w+2*gutter)), rects, channels


def _write_frame(atlas, rect, channel, distance, raw, gutter):
    x, y, w, h = map(int, rect)
    region = atlas[y-gutter:y+h+gutter, x-gutter:x+w+gutter, channel:channel+2]
    region[gutter:gutter+h, gutter:gutter+w, 0] = distance
    region[gutter:gutter+h, gutter:gutter+w, 1] = raw
    if gutter:
        region[:gutter, gutter:gutter+w] = region[gutter:gutter+1, gutter:gutter+w]
        region[gutter+h:, gutter:gutter+w] = region[gutter+h-1:gutter+h, gutter:gutter+w]
        region[:, :gutter] = region[:, gutter:gutter+1]
        region[:, gutter+w:] = region[:, gutter+w-1:gutter+w]


def pack_source(prepared, *, columns=None, gutter=1):
    """Pack TWO RG frames per RGBA tile, including replicated edge gutters.

    ``rects_px[k]`` is the inner (x,y,width,height), TOP-LEFT origin.
    ``frame_channels[k]`` is 0 for RG or 2 for BA.  Raw stored in alpha is data:
    Blender images must use Non-Color / CHANNEL_PACKED and no premultiplication.
    Sampling should clamp inside a rect; do not allow mip levels to blend tiles.
    """
    frames = np.asarray(prepared['frames'], np.float32)
    shape, rects, channels = _layout(len(frames), frames.shape[1:3], columns, gutter)
    atlas = np.zeros(shape+(4,), np.float32)
    for k, frame in enumerate(frames):
        _write_frame(atlas, rects[k], int(channels[k]), frame[:, :, 0], frame[:, :, 1], int(gutter))
    metrics = dict(prepared.get('metrics', {}), atlas_bytes=int(atlas.nbytes))
    return dict(atlas_rgba=atlas, rects_px=rects, frame_channels=channels,
                atlas_size=(shape[1], shape[0]), angles_deg=np.asarray(prepared['angles_deg']).copy(),
                encoding=ENCODING, origin='TOP_LEFT', gutter=int(gutter),
                endpoint_policy=SHARED_POSITIVE_ENDPOINTS,
                initial_transition=prepared.get('initial_transition','DISTANCE_MORPH'),
                terminal_transition=prepared.get('terminal_transition','DISTANCE_MORPH'),metrics=metrics)


def _continuous_black_endpoint(adjacent_distance, valid, distance_clip=None):
    """Continue a disappearing geometric-chart shape at its own pixel scale.

    A constant black key has no boundary, so its generic image-size distance
    is arbitrary and can consume a whole angular interval in a few degrees.
    Use the previous shape's mirror envelope instead. Its valid-face maximum
    defines one distance translation; padding cannot set that scale. The
    endpoint stays wholly black and symmetric for the shared 180-degree key.
    """
    adjacent=np.asarray(adjacent_distance,np.float32)
    domain=np.asarray(valid,bool)
    envelope=np.maximum(adjacent,adjacent[:,::-1])
    # Geometric charts have a symmetric anatomical domain. Intersecting its
    # mirror preserves that invariant even for a caller's asymmetric mask.
    domain=domain & domain[:,::-1]
    peak=float(np.max(envelope[domain],initial=0.))
    if peak<=0.:
        return None,dict(applied=False,reason='NO_POSITIVE_ADJACENT_FACE_DISTANCE')
    distance=np.minimum(envelope-(peak+.5),-.5).astype(np.float32)
    if distance_clip is not None:
        np.clip(distance,-float(distance_clip),float(distance_clip),out=distance)
    return distance,dict(applied=True,policy='VALID_FACE_MIRROR_ENVELOPE_TRANSLATION',
        valid_face_positive_peak=peak,padding_positive_peak=float(envelope.max()),
        endpoint_distance_min=float(distance.min()),endpoint_distance_max=float(distance.max()),
        endpoint_symmetry_max_delta=float(np.max(abs(distance-distance[:,::-1]))))


def prepare_atlas(images, angles_deg, valid_mask=None, *, max_distance_size=512,
                  tile_size=None, narrow_band_iterations=4, distance_clip=None,
                  columns=None, gutter=1, progress=None, artifact_cleanup=True,
                  continuous_chart=False):
    """Production preparation, writing directly into the packed float atlas.

    This avoids retaining an additional full K×H×W×RG frame stack.  Original
    images are read only.  No image, mesh, session, or normal is modified here.
    """
    a, angles, valid, tile_shape = _validate(images, angles_deg, valid_mask, tile_size, max_distance_size)
    shape, rects, channels = _layout(len(a), tile_shape, columns, gutter)
    atlas = np.zeros(shape+(4,), np.float32)
    previous_distance=None
    initial_transition,initial_metrics=_initial_endpoint_transition(a,valid,continuous_chart)
    terminal_transition='DISTANCE_MORPH'
    endpoint_metrics=dict(applied=False,reason='GEOMETRIC_CHART_ONLY' if not continuous_chart else 'FINAL_KEY_NOT_CONSTANT_BLACK')
    def emit(k, distance, raw):
        nonlocal previous_distance,endpoint_metrics,terminal_transition
        if continuous_chart and k==len(a)-2:
            previous_distance=distance.copy()
        if continuous_chart and k==len(a)-1 and np.max(raw)<=SAMPLE_PURITY_EPS:
            terminal_transition=DECODED_MONOTONE_FADE
            tile_valid=_resample(valid.astype(np.float32),tile_shape)>.5
            replacement,endpoint_metrics=_continuous_black_endpoint(previous_distance,tile_valid,distance_clip)
            if replacement is not None:distance=replacement
        _write_frame(atlas, rects[k], int(channels[k]), distance, raw, int(gutter))
    metrics = _build(a, angles, valid_mask, tile_size, max_distance_size,
                     narrow_band_iterations, distance_clip, progress, emit, artifact_cleanup)
    metrics['atlas_bytes'] = int(atlas.nbytes)
    metrics['constant_black_endpoint']=endpoint_metrics
    metrics['initial_endpoint']=initial_metrics
    metrics['initial_transition']=initial_transition
    metrics['terminal_transition']=terminal_transition
    return dict(atlas_rgba=atlas, rects_px=rects, frame_channels=channels,
                atlas_size=(shape[1], shape[0]), angles_deg=angles.copy(), encoding=ENCODING,
                origin='TOP_LEFT', gutter=int(gutter), endpoint_policy=SHARED_POSITIVE_ENDPOINTS,
                initial_transition=initial_transition,terminal_transition=terminal_transition,metrics=metrics)


def sample_frame(prepared, frame, uv):
    """Bilinear RG source sample; useful to match the GPU independently."""
    if 'frames' in prepared:
        image = prepared['frames'][int(frame)]
    else:
        x, y, w, h = map(int, prepared['rects_px'][int(frame)])
        channel = int(prepared['frame_channels'][int(frame)])
        image = prepared['atlas_rgba'][y:y+h, x:x+w, channel:channel+2]
    return solver.sample_image(image, uv)


def angle_interval(angles_deg, angle_deg):
    """Return lo, hi, t, negative_side, wrapped_angle for one horizontal light."""
    angle = float(angle_deg)
    if not math.isfinite(angle):
        raise ValueError('水平灯光角度必须为有限数值。')
    wrapped = (angle+180.) % 360.-180.
    if wrapped == -180. and angle > 0.:
        wrapped = 180.
    magnitude = abs(wrapped)
    angles = np.asarray(angles_deg, np.float64)
    hi = int(np.clip(np.searchsorted(angles, magnitude, side='right'), 1, len(angles)-1))
    lo = hi-1
    t = float(np.clip((magnitude-angles[lo])/(angles[hi]-angles[lo]), 0., 1.))
    return lo, hi, t, wrapped < 0., wrapped


def sample(prepared, angle_deg, source_uv, mirror_uv=None, *, validity_right=None,
           validity_left=None, endpoint_policy=SHARED_POSITIVE_ENDPOINTS,
           field_offset=0., fallback=np.nan, return_details=False, hard_preview=False):
    """Evaluate authored shading at sourceUV / GEOMETRIC mirrorUV coordinates.

    Positive angle uses source_uv.  Negative angle requires an explicitly
    supplied mirror_uv from reflected FACE GEOMETRY; UV.x reversal is invalid.
    Linear interpolation is bounded and C0.  Always-pure black/white samples
    stay fixed, including their original authored islands.

    For a periodic material, the physical lights 0 and ±180 have one value.
    SHARED_POSITIVE_ENDPOINTS uses source_uv for those two endpoint frames on
    both branches.  This is necessary when authored endpoint artwork is not
    geometrically mirror symmetric; all interior negative keys remain exact.
    MIRRORED_ENDPOINTS instead keeps every mirrored endpoint, with an explicit
    possible jump at 0/180.  No impossible endpoint equality is claimed.
    A finite ``fallback`` is decoded brightness at missing correspondence; it
    replaces each unavailable angular endpoint before field interpolation.
    Details include the continuous measured coverage and both validity masks.
    """
    if endpoint_policy not in (SHARED_POSITIVE_ENDPOINTS, MIRRORED_ENDPOINTS):
        raise ValueError('未知的端点连续策略。')
    right = np.asarray(source_uv, np.float32)
    if right.ndim < 1 or right.shape[-1] != 2:
        raise ValueError('源图 UV 必须以二维坐标结尾。')
    lo, hi, t, negative, wrapped = angle_interval(prepared['angles_deg'], angle_deg)
    if negative and mirror_uv is None:
        raise ValueError('负角需要原模型几何镜像得到的 mirror_uv，不能直接翻转 UV.x。')
    left = right if mirror_uv is None else np.asarray(mirror_uv, np.float32)
    if left.shape != right.shape:
        raise ValueError('source_uv 与 mirror_uv 尺寸不一致。')
    side_uv = left if negative else right
    fields = []
    frame_valid = []
    last = len(prepared['angles_deg'])-1
    for frame in (lo, hi):
        use_right = negative and endpoint_policy == SHARED_POSITIVE_ENDPOINTS and frame in (0, last)
        uv = right if use_right else side_uv
        available = np.isfinite(uv).all(axis=-1) & np.all((uv >= 0.) & (uv <= 1.), axis=-1)
        mask = validity_right if use_right or not negative else validity_left
        if mask is not None:
            available &= np.asarray(mask, bool)
        frame_valid.append(available)
        rg = sample_frame(prepared, frame, np.nan_to_num(uv, nan=0., posinf=1., neginf=0.))
        fields.append(encode_sample(rg[..., 0], rg[..., 1]))
    valid = ((frame_valid[0] | (t == 1.)) & (frame_valid[1] | (t == 0.)))
    coverage = ((1.-t)*frame_valid[0].astype(np.float32)+t*frame_valid[1].astype(np.float32)).astype(np.float32)
    fallback_value = np.asarray(fallback, np.float32)
    # Treat missing correspondence independently at the two angular endpoints.
    # Hard-AND coverage would make -epsilon jump to a normal fallback even
    # though the shared 0-degree right endpoint is measured and valid.
    fallback_field = encode_sample(.5, np.nan_to_num(fallback_value, nan=.5))
    for slot in (0, 1):
        fields[slot] = np.where(frame_valid[slot], fields[slot], fallback_field)
    offset=np.asarray(field_offset,np.float32)
    # Gate each edited endpoint before decoding, as the native field graph
    # does. This order also matters for the optional soft endpoint fade.
    gate=np.float32(backlight_gate(wrapped))
    fields=[(1.-gate)*(value+offset)+gate*np.where(available,-1.,np.minimum(value+offset,-1.))-offset
            for value,available in zip(fields,frame_valid)]
    initial_fade=(not hard_preview and prepared.get('initial_transition')==DECODED_MONOTONE_FADE and lo==0)
    terminal_fade=(not hard_preview and prepared.get('terminal_transition')==DECODED_MONOTONE_FADE and hi==last)
    endpoint_fade=initial_fade or terminal_fade
    if endpoint_fade:
        # Keep ``field`` in the existing pre-offset diagnostic convention;
        # the actual terminal blend sees both fully edited/fallback fields.
        final_field=blend_final_fields(fields[0]+offset,fields[1]+offset,t,terminal_fade=True)
        field=final_field-offset
    else:
        field=blend_final_fields(fields[0],fields[1],t)
        final_field=field+offset
    # Match the native material: apply the gate before the final decoder.
    decoded=(final_field>0.).astype(np.float32) if hard_preview else decode_field(final_field)
    value = np.where(valid | np.isfinite(fallback_value),decoded,fallback_value).astype(np.float32)
    if return_details:
        return dict(brightness=value, field=field, valid=valid, coverage=coverage,
                    frame_valid=tuple(frame_valid), lo=lo, hi=hi, fraction=t,
                    initial_fade=initial_fade,terminal_fade=terminal_fade,endpoint_fade=endpoint_fade,
                    negative_side=negative, wrapped_angle_deg=wrapped, endpoint_policy=endpoint_policy)
    return value


def endpoint_audit(prepared, source_uv, mirror_uv, valid=None):
    """Report incompatible endpoint observations instead of hiding them."""
    right = np.asarray(source_uv, np.float32)
    left = np.asarray(mirror_uv, np.float32)
    use = np.all((right >= 0.) & (right <= 1.), axis=-1) & np.all((left >= 0.) & (left <= 1.), axis=-1)
    if valid is not None:
        use &= np.asarray(valid, bool)
    report = []
    for k in (0, len(prepared['angles_deg'])-1):
        r = sample_frame(prepared, k, np.nan_to_num(right))[..., 1]
        l = sample_frame(prepared, k, np.nan_to_num(left))[..., 1]
        delta = np.abs(r-l)[use]
        report.append(dict(angle_deg=float(prepared['angles_deg'][k]), samples=int(use.sum()),
                           incompatible_samples=int(np.count_nonzero(delta > 1.e-6)),
                           maximum_gray_difference=float(np.max(delta, initial=0.))))
    return report


def memory_estimate(frame_count, source_shape, *, canonical_shape=None, columns=None, gutter=1):
    """Exact resident byte estimates, excluding driver/mipmap/undo overhead."""
    shape, _, _ = _layout(frame_count, tuple(source_shape), columns, gutter)
    pixels = int(np.prod(shape))
    canonical_pixels = 0 if canonical_shape is None else int(np.prod(canonical_shape))
    return dict(source_rg_float32_bytes=int(frame_count*np.prod(source_shape)*2*4),
                packed_atlas_size=[shape[1], shape[0]],
                packed_atlas_rgba32f_bytes=pixels*16,
                packed_atlas_rgba16f_bytes=pixels*8,
                two_mapping_rgba32f_bytes=canonical_pixels*2*16,
                baseline_normal_rgba32f_bytes=canonical_pixels*16,
                excludes=['source input images', 'temporary arrays', 'mipmaps', 'driver overhead', 'undo'])
