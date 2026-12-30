"""Immutable authored-normal baseline stored losslessly inside the blend file.

This is separate from GPU paint's mutable per-stroke/base textures. A baseline
is captured only from a freshly baked GFN source, or reconstructed as a neutral
detail canvas. Existing edited canvases are never treated as an original.
"""
from __future__ import annotations

import base64
import hashlib
import uuid
import zlib

import bpy
import numpy as np

from . import nose_toon_normal_baker_gpu_sdf as sdf

KEY = 'nnt_shadow_original_baseline'
TRANSFORM_KEY = 'nose_normal_detail_surface_transform'
_PREFIX = '.NNT_ShadowBaseline_'
_TEXT_LINE_WIDTH = 128
_READ_CACHE_LIMIT = 64 * 1024 * 1024
_READ_CACHE = None


def _remember(key, raw):
    """Retain at most one 2K baseline; never retain editable Blender data."""
    global _READ_CACHE
    _READ_CACHE = (key, raw) if len(raw) <= _READ_CACHE_LIMIT else None


def capture(image, *, rgba=None, transform=None):
    """Capture a known original source; callers must not pass painted data."""
    existing = bpy.data.texts.get(str(image.get(KEY, '')))
    if existing is not None:
        return existing.name
    width, height = map(int, image.size)
    if rgba is None:
        rgba = np.empty(width * height * 4, dtype=np.float32)
        image.pixels.foreach_get(rgba)
    values = np.ascontiguousarray(rgba, dtype='<f4').reshape(-1)
    if values.size != width * height * 4:
        raise ValueError('Shadow baseline dimensions do not match its pixels')
    raw = values.tobytes()
    packed = base64.b64encode(zlib.compress(raw, level=1)).decode('ascii')
    block = bpy.data.texts.new(_PREFIX + uuid.uuid4().hex)
    try:
        # Blender Text insertion repeatedly grows its current line. A single
        # large base64 line made even a neutral 2K baseline take ~14 seconds
        # to store. Bounded lines keep insertion linear without changing one
        # byte of the compressed float32 payload.
        block.from_string('\n'.join(packed[i:i + _TEXT_LINE_WIDTH]
                                    for i in range(0, len(packed), _TEXT_LINE_WIDTH)))
        block.use_fake_user = True
        block['version'] = 2
        block['width'], block['height'] = width, height
        block['transform'] = transform or str(image.get(TRANSFORM_KEY, 'NEUTRAL'))
        block['sha256'] = hashlib.sha256(raw).hexdigest()
        image[KEY] = block.name
        _remember((2, width, height, str(block['sha256']), block.as_string()), raw)
    except Exception:
        bpy.data.texts.remove(block)
        raise
    return block.name


def read(image):
    block = bpy.data.texts.get(str(image.get(KEY, '')))
    if block is None:
        raise RuntimeError('The immutable shadow baseline is missing')
    version = int(block.get('version', 0))
    if version not in (1, 2):
        raise RuntimeError('Unsupported shadow baseline version')
    width, height = int(block['width']), int(block['height'])
    encoded = block.as_string()
    key = (version, width, height, str(block['sha256']), encoded)
    if _READ_CACHE is not None and _READ_CACHE[0] == key:
        raw = _READ_CACHE[1]
    else:
        if version == 2:
            # Only the format's line separator is accepted; base64 validation
            # still rejects other whitespace or corrupt characters.
            encoded = encoded.replace('\n', '')
        raw = zlib.decompress(base64.b64decode(encoded, validate=True))
        if len(raw) != width * height * 16 or hashlib.sha256(raw).hexdigest() != block['sha256']:
            raise RuntimeError('The saved shadow baseline failed its integrity check')
        # Match the complete text and all integrity metadata on every read.
        # Even same-length Text edits invalidate this cache. Callers receive
        # a copy below and cannot mutate the verified immutable bytes.
        _remember(key, raw)
    return np.frombuffer(raw, dtype='<f4').copy(), width, height


def ensure(h, context, image):
    """Upgrade older canvases once, without reading their edited RGB as base."""
    if bpy.data.texts.get(str(image.get(KEY, ''))) is not None:
        return image
    transform = str(image.get(TRANSFORM_KEY, 'NEUTRAL'))
    width, height = map(int, image.size)
    if transform != 'GFN_SOURCE_TANGENT':
        neutral = np.empty((width * height, 4), dtype=np.float32)
        neutral[:] = (.5, .5, 1., .5)
        capture(image, rgba=neutral, transform=transform)
        return image
    if h is None or context is None:
        raise RuntimeError('Rebuilding the original GFN shadow baseline needs its model context')
    target = context.scene.nose_toon_normal_settings.target_mesh
    if target is None or width != height:
        raise RuntimeError('Cannot rebuild the original GFN shadow baseline for this canvas')
    baked = None
    try:
        baked = h._gfn_adapt.bake_base_tangent_image(
            context, target, width, image.name + '_OriginalBaseline_Staged')
        # bake is wrapped by install, but support isolated module tests too.
        image[KEY] = capture(baked, transform='GFN_SOURCE_TANGENT')
    finally:
        if baked is not None and bpy.data.images.get(baked.name) is baked:
            bpy.data.images.remove(baked)
    return image


def gpu_texture(h, context, op):
    image = ensure(h, context, op._normal_image)
    session = op._gpu_session
    key = (str(image[KEY]), int(session.width), int(session.height))
    if getattr(session, '_shadow_baseline_key', None) == key:
        return session._shadow_baseline_texture
    values, width, height = read(image)
    if (width, height) != (session.width, session.height):
        from . import nose_toon_normal_baker_gpu_paint as paint
        values = paint.resample_normal_rgba(values, width, height, session.width, session.height)
    texture = sdf._texture(session.gpu_module, session.width, session.height, 'RGBA32F', values)
    session._shadow_baseline_texture = texture
    session._shadow_baseline_key = key
    return texture


def install(h):
    if getattr(h, '_shadow_baseline_installed', False):
        return
    original_bake = h._gfn_adapt.bake_base_tangent_image
    original_restore = h._normal_detail_restore_gfn_base
    original_ensure = h.ensure_normal_detail_normal_image
    original_commit = h._commit_staged_normal_detail_normal_image
    original_finish = h._gpu_paint.end_session
    restoration_captures = []

    def bake(*args, **kwargs):
        image = original_bake(*args, **kwargs)
        token = capture(image, transform='GFN_SOURCE_TANGENT')
        if restoration_captures:
            restoration_captures[-1].append(token)
        return image

    def restore(settings, context, target, image):
        previous = str(image.get(TRANSFORM_KEY, ''))
        captures = []
        restoration_captures.append(captures)
        try:
            result = original_restore(settings, context, target, image)
        finally:
            restoration_captures.pop()
        if (previous != 'GFN_SOURCE_TANGENT' and
                result.get(TRANSFORM_KEY, '') == 'GFN_SOURCE_TANGENT' and captures):
            result[KEY] = captures[-1]
        return result

    def ensure_image(*args, **kwargs):
        image = original_ensure(*args, **kwargs)
        if kwargs.get('context') is None and image.get(TRANSFORM_KEY, '') == 'GFN_SOURCE_TANGENT':
            return image
        return ensure(h, kwargs.get('context'), image)

    def commit(staged, previous, rgba):
        if previous is not None and KEY in previous and KEY not in staged:
            staged[KEY] = previous[KEY]
        return original_commit(staged, previous, rgba)

    def finish(session, *args, **kwargs):
        try:
            return original_finish(session, *args, **kwargs)
        finally:
            session._shadow_baseline_texture = None
            session._shadow_baseline_key = None

    h._gfn_adapt.bake_base_tangent_image = bake
    h._normal_detail_restore_gfn_base = restore
    h.ensure_normal_detail_normal_image = ensure_image
    h._commit_staged_normal_detail_normal_image = commit
    h._gpu_paint.end_session = finish
    h._shadow_baseline_installed = True
