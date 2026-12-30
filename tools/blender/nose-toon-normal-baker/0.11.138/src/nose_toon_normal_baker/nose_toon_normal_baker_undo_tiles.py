"""Lossless GPU undo snapshots, compacted to changed 32 x 32 tiles.

Only one uint flag per canvas tile is read on ordinary commit. Recent history
stays on the GPU; older snapshots can spill losslessly to temporary files when
the GPU history budget is reached, without discarding chronological undo steps.
"""
import math
import gzip
import os
import tempfile
import numpy as np

from . import nose_toon_normal_baker_gpu_paint as paint
from . import nose_toon_normal_baker_gpu_sdf as sdf

TILE_SIZE = 32
_BYTES_PER_PIXEL = 36
_CHANNELS = (("canonical_texture", "RGBA32F", "rgba_copy"),
             ("base_texture", "RGBA32F", "rgba_copy"),
             ("freeze_texture", "R32F", "r_copy"))

_DIFF_SOURCE = """
void main() {
    ivec2 tile = ivec2(gl_WorkGroupID.xy);
    ivec2 start = tile * 32 + ivec2(gl_LocalInvocationID.xy);
    bool changed = false;
    for (int y = 0; y < 2; ++y) {
        for (int x = 0; x < 2; ++x) {
            ivec2 p = start + ivec2(x, y) * 16;
            if (any(greaterThanEqual(p, image_size))) continue;
            changed = changed
                || any(notEqual(floatBitsToUint(texelFetch(old_normal, p, 0)), floatBitsToUint(texelFetch(new_normal, p, 0))))
                || any(notEqual(floatBitsToUint(texelFetch(old_base, p, 0)), floatBitsToUint(texelFetch(new_base, p, 0))))
                || floatBitsToUint(texelFetch(old_freeze, p, 0).r) != floatBitsToUint(texelFetch(new_freeze, p, 0).r);
        }
    }
    if (changed) imageAtomicOr(tile_flags, tile, 1u);
}
"""

_TRANSFER_SOURCE = """
void main() {
    ivec2 atlas_pixel = ivec2(gl_GlobalInvocationID.xy);
    ivec2 atlas_tile = atlas_pixel / 32;
    if (any(greaterThanEqual(atlas_tile, atlas_grid))) return;
    int index = atlas_tile.y * atlas_grid.x + atlas_tile.x;
    if (index >= tile_count) return;
    uint id = uint(round(texelFetch(tile_index, atlas_tile, 0).r));
    ivec2 canvas_tile = ivec2(int(id) % canvas_tiles_x, int(id) / canvas_tiles_x);
    ivec2 canvas_pixel = canvas_tile * 32 + atlas_pixel % 32;
    if (any(greaterThanEqual(canvas_pixel, image_size))) return;
    ivec2 source_pixel = scatter != 0 ? atlas_pixel : canvas_pixel;
    ivec2 target_pixel = scatter != 0 ? canvas_pixel : atlas_pixel;
    imageStore(target_image, target_pixel, texelFetch(source_texture, source_pixel, 0));
}
"""


def _shaders(session):
    cached = getattr(session, "_undo_tile_shaders", None)
    if cached is not None:
        return cached
    diff = sdf._create_shader(session.gpu_module, local_group_size=(16, 16, 1),
        samplers=tuple((i, "FLOAT_2D", name) for i, name in enumerate(
            ("old_normal", "old_base", "old_freeze", "new_normal", "new_base", "new_freeze"))),
        images=((0, "R32UI", "UINT_2D", "tile_flags", {"READ", "WRITE"}),),
        constants=(("IVEC2", "image_size"),), source=_DIFF_SOURCE)
    transfer = {}
    for fmt in ("RGBA32F", "R32F"):
        transfer[fmt] = sdf._create_shader(session.gpu_module, local_group_size=(16, 16, 1),
            samplers=((0, "FLOAT_2D", "source_texture"), (1, "FLOAT_2D", "tile_index")),
            images=((0, fmt, "FLOAT_2D", "target_image"),),
            constants=(("IVEC2", "image_size"), ("IVEC2", "atlas_grid"),
                       ("INT", "tile_count"), ("INT", "canvas_tiles_x"), ("INT", "scatter")),
            source=_TRANSFER_SOURCE)
    session._undo_tile_shaders = (diff, transfer)
    return diff, transfer


def _complete(session):
    """Finish submitted copies before temporary GPU textures lose ownership.

    This reads a one-float command token, never any canvas/atlas pixels.
    Blender can otherwise retire temporary sources while queued atlas writes
    are still in flight when a viewport redraw intervenes.
    """
    state = getattr(session, "_undo_tile_completion", None)
    if state is None:
        shader = sdf._create_shader(session.gpu_module, local_group_size=(1, 1, 1),
            samplers=(), images=((0, "R32F", "FLOAT_2D", "completion_image"),),
            constants=(("FLOAT", "frame_token"),), source=sdf._COMPLETION_FENCE_SOURCE)
        state = (shader, paint._texture(session.gpu_module, 1, 1, "R32F"))
        session._undo_tile_completion = state
    shader, texture = state
    token = (int(getattr(session, "_undo_tile_completion_token", 0)) % 1000000) + 1
    session._undo_tile_completion_token = token
    shader.bind()
    shader.image("completion_image", texture)
    shader.uniform_float("frame_token", float(token))
    session._dispatch(shader, (0, 0, 1, 1), "undo_tiles_complete")
    completed = np.asarray(texture.read(), dtype=np.float32).reshape(-1)
    if completed.size != 1 or float(completed[0]) != float(token):
        raise paint.GPUNormalPaintError("GPU undo snapshot completion failed")


def _live(session):
    return tuple(getattr(session, name) for name, _fmt, _shader in _CHANNELS)


def _validate(session, item):
    session._ensure_open()
    if tuple(item["size"]) != (session.width, session.height):
        raise ValueError("Undo tile snapshot dimensions do not match the canvas")


def _allocate(session, width, height):
    return tuple(paint._texture(session.gpu_module, width, height, fmt)
                 for _name, fmt, _shader in _CHANNELS)


def _capture_completed(item):
    item.pop('_capture_sources', None)
    item.pop('_capture_pending', None)


def finish_capture(session, item):
    """Wait only when an unfinished snapshot is about to lose ownership."""
    if item is not None and item.get('_capture_pending', False):
        _complete(session)
        _capture_completed(item)


def capture(session, *, defer_completion=False):
    """Submit a full snapshot; paint transactions may wait at release instead.

    Blender 4.5+ gpu.compute.dispatch issues TEXTURE_FETCH | SHADER_IMAGE_ACCESS
    barriers after each dispatch (gpu_py_compute.cc), so subsequent paint
    dispatches cannot overwrite a source before these copies consume it. Keep
    sources and destinations alive until compact/read or finish_capture.
    """
    session._ensure_open()
    bounds = (0, 0, session.width, session.height)
    textures = _allocate(session, session.width, session.height)
    sources = _live(session)
    try:
        for source, target, (_name, _fmt, shader) in zip(sources, textures, _CHANNELS):
            session._copy(source, target, bounds, shader_name=shader, label="undo_tiles_capture")
    except Exception:
        # A partially submitted capture is not yet owned by the journal.
        # Keep local source/target references alive through error cleanup.
        _complete(session)
        raise
    item = {"layout": "full", "data": textures, "size": (session.width, session.height),
            "bytes": session.width * session.height * _BYTES_PER_PIXEL, "bounds": bounds}
    if defer_completion:
        item['_capture_pending'] = True
        item['_capture_sources'] = sources
    else:
        _complete(session)
    return item


def _transfer(session, item, sources, targets, *, scatter):
    shaders = _shaders(session)[1]
    columns, rows = item["atlas_grid"]
    # Session dispatch derives groups using the paint shader local size,
    # whereas these transfer shaders always use 16x16 groups.
    scale = paint.LOCAL_GROUP_SIZE
    bounds = (0, 0, columns * 2 * scale, rows * 2 * scale)
    for source, target, (name, fmt, _copy_shader) in zip(sources, targets, _CHANNELS):
        # Bind one writable image at a time, matching the proven canvas copy
        # path and avoiding multiple image bindings surviving viewport draws.
        shader = shaders[fmt]
        shader.bind()
        shader.uniform_sampler("source_texture", source)
        shader.uniform_sampler("tile_index", item["index_texture"])
        shader.image("target_image", target)
        shader.uniform_int("image_size", item["size"])
        shader.uniform_int("atlas_grid", item["atlas_grid"])
        shader.uniform_int("tile_count", len(item["tile_ids"]))
        shader.uniform_int("canvas_tiles_x", item["tile_grid"][0])
        shader.uniform_int("scatter", int(scatter))
        label = "undo_tiles_restore_" if scatter else "undo_tiles_pack_"
        session._dispatch(shader, bounds, label + name)


def compact(session, pending):
    """Return a lossless sparse snapshot, full snapshot, or None for no changes."""
    _validate(session, pending)
    if pending["layout"] != "full":
        raise ValueError("Only a pending full snapshot can be compacted")
    nx = (session.width + TILE_SIZE - 1) // TILE_SIZE
    ny = (session.height + TILE_SIZE - 1) // TILE_SIZE
    flags = paint._texture(session.gpu_module, nx, ny, "R32UI")
    flags.clear(format="UINT", value=(0,))
    shader = _shaders(session)[0]
    shader.bind()
    for name, texture in zip(("old_normal", "old_base", "old_freeze", "new_normal", "new_base", "new_freeze"),
                             tuple(pending["data"]) + _live(session)):
        shader.uniform_sampler(name, texture)
    shader.image("tile_flags", flags)
    shader.uniform_int("image_size", pending["size"])
    # Exactly one 16x16 workgroup examines each 32x32 tile.
    scale = paint.LOCAL_GROUP_SIZE
    session._dispatch(shader, (0, 0, nx * scale, ny * scale), "undo_tiles_diff")
    tile_flags = np.asarray(flags.read(), dtype=np.uint32).reshape(-1)
    # The read above completes the earlier capture and all stroke dispatches.
    # Clear source keepalives before retaining a full snapshot in history.
    _capture_completed(pending)
    ids = tuple(int(i) for i in np.flatnonzero(tile_flags))
    if not ids:
        return None
    if len(ids) == nx * ny:
        return pending
    columns = min(nx, max(1, math.ceil(math.sqrt(len(ids)))))
    rows = math.ceil(len(ids) / columns)
    # Stay inside the original tile grid's maximum texture dimensions.
    if rows > ny:
        columns = math.ceil(len(ids) / ny)
        rows = math.ceil(len(ids) / columns)
    width, height = columns * TILE_SIZE, rows * TILE_SIZE
    byte_size = width * height * _BYTES_PER_PIXEL + columns * rows * 4
    if byte_size >= pending["bytes"]:
        return pending
    indices = np.zeros(columns * rows, dtype=np.uint32)
    indices[:len(ids)] = ids
    # Blender texture uploads accept FLOAT buffers only. Tile IDs are exact
    # integers in R32F (a 131072-square canvas still has only 2**24 tiles).
    if nx * ny > 2**24:
        return pending
    index_texture = paint._texture(session.gpu_module, columns, rows, "R32F", indices)
    xs = tuple(i % nx for i in ids)
    ys = tuple(i // nx for i in ids)
    item = {"layout": "tiles", "data": _allocate(session, width, height),
            "size": pending["size"], "bytes": byte_size, "tile_ids": ids,
            "tile_grid": (nx, ny), "atlas_grid": (columns, rows), "index_texture": index_texture,
            "bounds": (min(xs) * TILE_SIZE, min(ys) * TILE_SIZE,
                       min(session.width, (max(xs) + 1) * TILE_SIZE),
                       min(session.height, (max(ys) + 1) * TILE_SIZE))}
    _transfer(session, item, pending["data"], item["data"], scatter=False)
    _complete(session)
    return item


def capture_like(session, item):
    """Capture current values for the same tiles, for the opposite history stack."""
    _validate(session, item)
    layout = item.get("stored_layout", item["layout"])
    if layout == "full":
        return capture(session)
    opposite = dict(item)
    if item["layout"] == "disk":
        opposite = _resident_metadata(session, item)
    columns, rows = item["atlas_grid"]
    opposite["data"] = _allocate(session, columns * TILE_SIZE, rows * TILE_SIZE)
    _transfer(session, opposite, _live(session), opposite["data"], scatter=False)
    _complete(session)
    return opposite


def restore(session, item):
    """Restore canonical, mutable height base, and freeze into the live textures.

    The caller invalidates display/SDF caches using the returned canvas bounds.
    No history item owns or aliases a live base texture.
    """
    _validate(session, item)
    if item["layout"] == "disk":
        item = _load(session, item)
    if item["layout"] == "full":
        for source, target, (_name, _fmt, shader) in zip(item["data"], _live(session), _CHANNELS):
            session._copy(source, target, item["bounds"], shader_name=shader, label="undo_tiles_restore_full")
    else:
        _transfer(session, item, item["data"], _live(session), scatter=True)
    _complete(session)
    return item["bounds"]


def _resident_metadata(session, item):
    """Rebuild only a spilled entry's addressing data, without pixel IO."""
    resident = dict(item)
    resident['layout'] = resident.pop('stored_layout')
    resident['bytes'] = resident.pop('resident_bytes')
    for key in ('spill_path', 'disk_bytes'):
        resident.pop(key, None)
    if resident['layout'] == 'tiles':
        columns, rows = resident['atlas_grid']
        indices = np.zeros(columns * rows, dtype=np.float32)
        indices[:len(resident['tile_ids'])] = resident['tile_ids']
        resident['index_texture'] = paint._texture(session.gpu_module, columns, rows, 'R32F', indices)
    return resident


def spill(session, item, directory):
    """Move an older snapshot to lossless disk storage, preserving undo depth.

    Call only at a completed operation boundary. Pixels are read from the
    immutable history snapshot, never the live paint canvas. A failed write
    leaves the caller's original GPU snapshot intact.
    """
    _validate(session, item)
    if item['layout'] == 'disk':
        return item
    os.makedirs(directory, exist_ok=True)
    descriptor, path = tempfile.mkstemp(prefix='snapshot_', suffix='.f32.gz', dir=directory)
    os.close(descriptor)
    try:
        with gzip.open(path, 'wb', compresslevel=1) as stream:
            stream.write(b'NOSE_UNDO_FLOAT32_V1\n')
            for texture in item['data']:
                values = np.asarray(texture.read(), dtype=np.float32)
                # Raw float32 bits retain signed zero and NaN payloads. Avoid
                # a second full-canvas bytes allocation while compressing.
                raw = memoryview(np.ascontiguousarray(values)).cast('B')
                for start in range(0, len(raw), 1024 * 1024):
                    stream.write(raw[start:start + 1024 * 1024])
        spilled = {key: value for key, value in item.items()
                   if key not in {'data', 'index_texture'}}
        spilled.update(layout='disk', stored_layout=item['layout'],
                       resident_bytes=item['bytes'], bytes=0,
                       spill_path=path, disk_bytes=os.path.getsize(path))
        return spilled
    except BaseException:
        try:
            os.unlink(path)
        except OSError:
            pass
        raise


def _load(session, item):
    """Materialize one archived snapshot, bounded to its original GPU size."""
    resident = _resident_metadata(session, item)
    width, height = (resident['size'] if resident['layout'] == 'full'
                     else tuple(value * TILE_SIZE for value in resident['atlas_grid']))
    data = []
    with gzip.open(item['spill_path'], 'rb') as stream:
        if stream.readline() != b'NOSE_UNDO_FLOAT32_V1\n':
            raise ValueError('Invalid normal paint undo archive')
        for _name, fmt, _shader in _CHANNELS:
            expected = width * height * (16 if fmt == 'RGBA32F' else 4)
            raw = stream.read(expected)
            if len(raw) != expected:
                raise ValueError('Incomplete normal paint undo archive')
            values = np.frombuffer(raw, dtype=np.float32)
            data.append(paint._texture(session.gpu_module, width, height, fmt, values))
        if stream.read(1):
            raise ValueError('Unexpected data in normal paint undo archive')
    resident['data'] = tuple(data)
    return resident


def release(item):
    """Release a discarded disk entry; GPU entries use normal ownership."""
    path = item.get('spill_path') if item is not None else None
    if path:
        try:
            os.unlink(path)
        except FileNotFoundError:
            pass
