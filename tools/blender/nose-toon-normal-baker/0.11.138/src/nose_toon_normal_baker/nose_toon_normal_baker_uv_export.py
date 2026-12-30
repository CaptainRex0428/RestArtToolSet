"""Reproject an authored canvas onto a different UV without changing its owner.

The canonical composed normal is interpolated in object space with chart-aware
sampling, then encoded in the destination UV's Mikk tangent basis.
"""
import bpy
import numpy as np


def _unit(values):
    return values / np.maximum(np.linalg.norm(values, axis=-1, keepdims=True), 1.e-12)


def _destination_geometry(context, obj, uv_name, bake_transform):
    """Return triangle-corner target UV and Mikk frames in stable triangle order."""
    depsgraph = context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    temporary = None
    try:
        layer = mesh.uv_layers.get(uv_name)
        if layer is None:
            raise ValueError('所选导出 UV 已不存在：' + uv_name)
        from . import nose_toon_normal_baker_paint_uv as paint_uv
        inspection = paint_uv.inspect_uv(mesh, layer)
        if not inspection['valid']:
            reason = inspection['reason']
            messages = {
                'overlapping_uv': '包含重叠面，同一像素无法同时保存多个面的独立法线。请选择无重叠 UV 或独立绘制 UV',
                'degenerate_uv': '有面积为零的 UV 面，无法完整保存这些面的法线。请展开这些面或选择其他 UV',
                'outside_unit_square': '超出 0–1 范围；当前导出为单张 PNG，不支持 UDIM 或重复平铺。请选择 0–1 内的 UV',
                'nonfinite_uv': '含有无效坐标，请修复 UV 后重试',
                'empty_mesh': '没有可导出的面',
            }
            raise ValueError('无法导出 UV「' + uv_name + '」：' + messages.get(reason, '该 UV 无效'))
        mesh.calc_loop_triangles()
        triangles = list(mesh.loop_triangles)
        corners = [i for triangle in triangles for i in triangle.loops]
        target_uv = np.asarray([layer.data[i].uv[:] for i in corners], dtype=np.float64).reshape(-1, 3, 2)
        # Standard Mikk bases retain quad corners. Only n-gons need the
        # exporter's exact temporary tessellation; always selecting the target
        # UV here also gives that temporary mesh the correct UV channel.
        from . import nose_toon_normal_baker_normal_export as normal_export
        mesh.uv_layers.active = layer
        temporary = normal_export._triangulated_tangent_mesh(mesh)
        tangent_mesh = temporary if temporary is not None else mesh
        tangent_corners = list(range(len(corners))) if temporary is not None else corners
        if bake_transform:
            matrix = obj.matrix_world.to_3x3().inverted_safe().transposed()
            normals = [(matrix @ loop.normal).normalized() for loop in tangent_mesh.loops]
            tangent_mesh.transform(obj.matrix_world)
            tangent_mesh.normals_split_custom_set(normals)
        tangent_mesh.calc_tangents(uvmap=uv_name)
        normal = np.asarray([tangent_mesh.loops[i].normal[:] for i in tangent_corners], dtype=np.float64).reshape(-1, 3, 3)
        tangent = np.asarray([tangent_mesh.loops[i].tangent[:] for i in tangent_corners], dtype=np.float64).reshape(-1, 3, 3)
        sign = np.asarray([tangent_mesh.loops[i].bitangent_sign for i in tangent_corners], dtype=np.float64).reshape(-1, 3)
        if bake_transform and obj.matrix_world.to_3x3().determinant() < 0.:
            # The companion OBJ reverses triangle winding for mirrored objects.
            # Its normals/tangents match this temporary mesh, but Mikk's
            # handedness changes with that winding. Encode against the exported
            # frame so the green channel does not reverse on import.
            sign = -sign
        if not np.all(np.isfinite(target_uv)):
            raise ValueError('所选 UV 包含无效坐标，无法导出。')
        return target_uv, normal, tangent, sign
    finally:
        if temporary is not None:
            bpy.data.meshes.remove(temporary)
        evaluated.to_mesh_clear()


def reproject_normals(host, context, obj, cache, resolution, uv_name, *, bake_transform=False):
    from . import nose_toon_normal_baker_common_export as common
    from . import nose_toon_normal_baker_surface_reference as surface
    resolution = int(resolution)
    image = bpy.data.images.get(host.NORMAL_DETAIL_NORMAL_IMAGE_NAME)
    if image is None:
        image = host.ensure_normal_detail_normal_image(context.scene.nose_toon_normal_settings, context=context)
    width, height = map(int, image.size)
    if width != height:
        raise ValueError('UV 重投影需要正方形绘制画布。')
    # Validate before composing the potentially large canonical canvas. A
    # non-injective target cannot losslessly contain independently painted faces.
    target_uv, corner_normal, corner_tangent, corner_sign = _destination_geometry(context, obj, uv_name, bake_transform)
    metadata = surface.prepare(context, obj, cache)
    authored = common.composed_normals(host, context, obj, cache, width)
    object_field = np.empty((width * height, 3), dtype=np.float32)
    geometry = np.zeros((width * height, 1), dtype=np.int32)
    source_raster = common._raster_setup(metadata, width)
    rows = max(1, min(64, 131072 // width))
    for y0 in range(0, height, rows):
        y1 = min(y0 + rows, height)
        triangle, bary, uv = common._padded_surface_rows(source_raster, width, y0, y1,
            conservative=bool(obj.get('nose_normal_shadow_atlas_active', False)))
        frames, _, _ = surface.exact_surface_numpy(metadata, triangle, bary, uv)
        bounds = slice(y0 * width, y1 * width)
        object_field[bounds] = np.einsum('ni,nij->nj', authored[bounds], frames)
        geometry[bounds, 0] = triangle + 1
    if len(target_uv) != len(metadata['uv']):
        raise ValueError('模型拓扑在导出期间发生变化，请重新进入细修。')
    target_raster = common._raster_setup({'uv': target_uv}, resolution)
    output = np.zeros((resolution * resolution, 3), dtype=np.float32)
    output[:, 2] = 1.
    covered = np.zeros((resolution, resolution), dtype=bool)
    normal_matrix = np.asarray(obj.matrix_world.to_3x3().inverted_safe().transposed(), dtype=np.float64)
    rows = max(1, min(64, 131072 // resolution))
    for y0 in range(0, resolution, rows):
        y1 = min(y0 + rows, resolution)
        triangle, bary, _ = common._surface_rows(target_raster, resolution, y0, y1)
        valid = triangle >= 0
        if not valid.any():
            continue
        tri, weights = triangle[valid], bary[valid]
        source_uv = np.sum(np.asarray(metadata['uv'])[tri] * weights[:, :, None], axis=1)
        _, fallback, _ = surface.exact_surface_numpy(metadata, tri, weights, source_uv)
        normal = surface.sample_object_normal_numpy(object_field, geometry, source_uv, tri, metadata,
            width=width, height=height, fallback=fallback)
        if bake_transform:
            normal = _unit(normal @ normal_matrix.T)
        n = _unit(np.sum(corner_normal[tri] * weights[:, :, None], axis=1))
        t = np.sum(corner_tangent[tri] * weights[:, :, None], axis=1)
        t = _unit(t - n * np.sum(t * n, axis=1, keepdims=True))
        sign = np.where(np.sum(corner_sign[tri] * weights, axis=1) < 0., -1., 1.)
        b = np.cross(n, t) * sign[:, None]
        result = _unit(np.column_stack((np.sum(normal * t, axis=1), np.sum(normal * b, axis=1), np.sum(normal * n, axis=1))))
        output[y0 * resolution:y1 * resolution][valid] = result
        covered[y0:y1] = valid.reshape(y1 - y0, resolution)
    if not covered.any():
        raise ValueError('所选 UV 在 0–1 范围内没有可导出的有效面。')
    # Same four-texel island padding as the existing normal exporter.
    pixels = output.reshape(resolution, resolution, 3)
    for _ in range(4):
        previous = covered.copy()
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            donor = np.roll(previous, (dy, dx), axis=(0, 1))
            if dy > 0: donor[:dy] = False
            if dy < 0: donor[dy:] = False
            if dx > 0: donor[:, :dx] = False
            if dx < 0: donor[:, dx:] = False
            fill = donor & ~covered
            pixels[fill] = np.roll(pixels, (dy, dx), axis=(0, 1))[fill]
            covered[fill] = True
    return output
