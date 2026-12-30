"""Avoid an unused full-resolution height preview once GPU display is ready.

The composed single view already has a canonical live normal image. The legacy
image selector also built a 2K/4K grayscale height image even though the selected
mode could never show it. Keep the fallback selector for CPU sessions and for
all callers without a ready live GPU compositor.
"""
from functools import wraps


def install(host):
    previous = host._normal_detail_display_nodes

    @wraps(previous)
    def display_nodes(obj):
        scene = getattr(host.bpy.context, 'scene', None)
        settings = getattr(scene, 'nose_toon_normal_settings', None)
        if settings is not None and getattr(settings, 'normal_detail_preview_mode', '') == 'COMPOSED_NORMAL':
            op = host._single_view._paint_operator(scene)
            if (op is not None and getattr(op, '_runtime_backend', '') == 'GPU_COMPUTE'
                    and getattr(op, '_session_target', None) is obj):
                compose = getattr(op, '_live_compose_session', None)
                image = getattr(compose, 'image', None)
                if image is not None and not getattr(compose, 'closed', False):
                    return {
                        'COMPOSED_NORMAL': image,
                        'DETAIL_HEIGHT': host.bpy.data.images.get(host.NORMAL_DETAIL_HEIGHT_PREVIEW_IMAGE_NAME),
                    }
        return previous(obj)

    host._normal_detail_display_nodes = display_nodes
