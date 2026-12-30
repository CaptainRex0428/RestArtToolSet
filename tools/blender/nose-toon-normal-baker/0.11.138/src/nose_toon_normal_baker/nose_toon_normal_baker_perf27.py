"""Small CPU-side guards around the GPU-only v27 drawing path.

Pixel evaluation stays in the compute shaders. These guards avoid repeated RNA
writes/full canvas scans and do not change brush projection or UV semantics.
"""


def install(host):
    cls = host.NOSE_NORMAL_OT_detail_paint_session
    old_canvas = host._ensure_normal_detail_height_canvas
    old_islands = cls._set_brush_islands
    old_flush = cls._flush_gpu_preview

    def ensure_canvas(scene, settings, image=None):
        if image is None:
            return old_canvas(scene, settings, image)
        paint = scene.tool_settings.image_paint
        if paint.mode != "IMAGE":
            paint.mode = "IMAGE"
        if paint.canvas != image:
            paint.canvas = image
        return image

    def set_islands(self, settings, polygon_index, mirrored_polygon_index=None,
                    *, brush_regions=None, screen_surface=False):
        # The common two-layer screen-clipped GPU map covers every polygon.
        # Once selected, neither the full mask nor the position textures change
        # as the cursor crosses polygons. Avoid scanning the 2K/4K mask again.
        if (self._runtime_backend == "GPU_COMPUTE"
                and self._gpu_session is not None
                and brush_regions
                and getattr(self, "_surface_position_ambiguity", None) is not None
                and bool(getattr(self, "_surface_position_two_layer_safe", False))
                and getattr(self, "_active_island_key", None) == ("__GLOBAL__",)
                and getattr(self, "_active_position_island_key", None) == ("__GLOBAL__",)
                and getattr(self, "_perf27_validated_mask", None) is self._mask_base
                and self._mask is self._mask_base):
            return self._active_island_paintable
        result = old_islands(self, settings, polygon_index,
                             mirrored_polygon_index, brush_regions=brush_regions, screen_surface=screen_surface)
        self._perf27_validated_mask = self._mask if result else None
        return result

    def flush(self, context, *, force=False):
        if force:
            # Timer presentation may consume the transient marker. Preserve
            # every stamp via single-view's durable union until release,
            # undo/export or explicit refresh requests persistence.
            pending = getattr(self, "_single_view_pending_bounds", None)
            if pending is not None:
                self._gpu_dirty_bounds = self._merged_bounds(self._gpu_dirty_bounds, pending)
        # A successfully bound composed texture is already visible to Blender.
        # Never read pixels back merely because the older direct proxy is absent.
        compose = getattr(self, "_live_compose_session", None)
        if (self._runtime_backend == "GPU_COMPUTE"
                and self._gpu_session is not None
                and compose is not None and not getattr(compose, "closed", False)
                and not getattr(self, "_live_compose_failed", False)):
            # Both normal painting and shadow sculpt write canonical_texture.
            # The compositor and toon shader read that same resident texture;
            # persisting its CPU Image is only required at explicit boundaries.
            if force:
                return old_flush(self, context, force=force)
            if self._gpu_dirty_bounds is None:
                return False
            # Retain durable persistence/compose bounds before consuming the
            # transient display marker, even if the schedule timer ran first.
            host._single_view._queue_display_bounds(self, self._gpu_dirty_bounds)
            self._gpu_dirty_bounds = None
            host.tag_normal_detail_workspace_redraw(getattr(context, "window", None))
            return True
        return old_flush(self, context, force=force)

    host._ensure_normal_detail_height_canvas = ensure_canvas
    cls._set_brush_islands = set_islands
    cls._flush_gpu_preview = flush
