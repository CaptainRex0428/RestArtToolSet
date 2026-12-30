"""Persist the original normal authoring plane across save/reopen sessions.

Only session startup, explicit save/export, finish and canvas resize touch these
packed images. Stamps and mouse-up previews never hash or read back the canvas.
A content fingerprint rejects stale baselines after external image replacement.
"""
from __future__ import annotations

import hashlib
import uuid
import bpy
import numpy as np

IMAGE_KEY = 'nose_normal_paint_baseline_image'
CANONICAL_KEY = 'nose_normal_paint_baseline_canonical_digest'
BASE_KEY = 'nose_normal_paint_baseline_digest'
SCHEMA_KEY = 'nose_normal_paint_baseline_schema'
SCHEMA = 1


def pixels(image):
    values = np.empty(int(image.size[0]) * int(image.size[1]) * 4, np.float32)
    image.pixels.foreach_get(values)
    return values


def digest(values):
    data = np.ascontiguousarray(values, dtype=np.float32).reshape(-1)
    return hashlib.blake2b(memoryview(data).cast('B'), digest_size=20).hexdigest()


def valid_baseline(image, canonical=None):
    """Return its validated packed sidecar, or None for old/changed canvases."""
    if image is None or image.get(SCHEMA_KEY) != SCHEMA:
        return None
    name = image.get(IMAGE_KEY, '')
    sidecar = bpy.data.images.get(name) if isinstance(name, str) else None
    if sidecar is None or tuple(sidecar.size) != tuple(image.size):
        return None
    values = pixels(image) if canonical is None else canonical
    if digest(values) != image.get(CANONICAL_KEY, ''):
        return None
    return sidecar


def restore(session, canonical=None):
    """Restore base only; preserve canonical/display pixels exactly."""
    image = session.image
    sidecar = valid_baseline(image, canonical)
    if sidecar is None:
        session._paint_baseline_restored = False
        return False
    values = pixels(sidecar)
    if not np.isfinite(values).all() or digest(values) != sidecar.get(BASE_KEY, ''):
        session._paint_baseline_restored = False
        return False
    from . import nose_toon_normal_baker_gpu_paint as paint
    session.base_texture = paint._texture(session.gpu_module, session.width,
                                         session.height, 'RGBA32F', values)
    session._paint_baseline_restored = True
    return True


def _retire_if_unreferenced(name):
    if not name:
        return
    previous = bpy.data.images.get(name)
    if (previous is None or previous.get(SCHEMA_KEY) != SCHEMA
            or not previous.get(BASE_KEY, '')):
        return
    if any(image.get(IMAGE_KEY, '') == name for image in bpy.data.images):
        return
    bpy.data.images.remove(previous)


def store_values(image, baseline, canonical):
    """Pack a lossless float sidecar and atomically publish its fingerprint."""
    width, height = map(int, image.size[:])
    baseline = np.ascontiguousarray(baseline, dtype=np.float32).reshape(-1)
    if baseline.size != width * height * 4 or not np.isfinite(baseline).all():
        raise ValueError('Normal paint baseline dimensions or values are invalid')
    base_digest = digest(baseline)
    old_name = image.get(IMAGE_KEY, '')
    sidecar = bpy.data.images.get(old_name) if isinstance(old_name, str) else None
    if (sidecar is None or tuple(sidecar.size) != (width, height)
            or sidecar.get(BASE_KEY, '') != base_digest):
        sidecar = bpy.data.images.new('.NoseNormal_PaintBase_' + uuid.uuid4().hex[:12],
                                     width=width, height=height, alpha=True,
                                     float_buffer=True)
        try:
            sidecar.alpha_mode = 'CHANNEL_PACKED'
            sidecar.colorspace_settings.name = 'Non-Color'
            sidecar.use_fake_user = True
            sidecar.pixels.foreach_set(baseline)
            sidecar.update()
            sidecar.pack()
            sidecar[BASE_KEY] = base_digest
            sidecar[SCHEMA_KEY] = SCHEMA
        except Exception:
            bpy.data.images.remove(sidecar)
            raise
    image[IMAGE_KEY] = sidecar.name
    image[CANONICAL_KEY] = digest(canonical)
    image[SCHEMA_KEY] = SCHEMA
    if old_name != sidecar.name:
        _retire_if_unreferenced(old_name)
    return sidecar


def persist(session, canonical=None, *, force=False):
    """Checkpoint current base (including undo/replace-canonical changes)."""
    if session is None or session.closed:
        return False
    if not (force or getattr(session, '_paint_baseline_restored', False)
            or getattr(session, '_normal_paint_surface', None) is not None):
        return False
    if canonical is None:
        canonical = np.asarray(session.canonical_texture.read(), dtype=np.float32)
    baseline = np.asarray(session.base_texture.read(), dtype=np.float32)
    store_values(session.image, baseline, canonical)
    session._paint_baseline_restored = True
    return True


def transfer_resize(previous, staged, source_rgba, resized_rgba, resample):
    """Move a valid authoring plane through the same canvas resampling path."""
    sidecar = valid_baseline(previous, source_rgba)
    if sidecar is None:
        return False
    baseline = pixels(sidecar)
    if digest(baseline) != sidecar.get(BASE_KEY, ''):
        return False
    width, height = map(int, previous.size[:])
    new_width, new_height = map(int, staged.size[:])
    resized = resample(baseline, width, height, new_width, new_height)
    store_values(staged, resized, resized_rgba)
    return True
