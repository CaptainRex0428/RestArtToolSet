"""Convert the painter's geometric triangle frame to the mesh's Mikk tangent frame."""
import json
from pathlib import Path
import numpy as np
import bpy



def _triangulated_tangent_mesh(mesh):
    """MikkTSpace accepts tris/quads. Preserve Blender's exact n-gon tessellation."""
    if all(len(p.vertices) <= 4 for p in mesh.polygons):
        return None
    mesh.calc_loop_triangles()
    triangles = list(mesh.loop_triangles)
    corner_ids = [i for triangle in triangles for i in triangle.loops]
    data = bpy.data.meshes.new('NoseNormal_ExportTangentTemporary')
    try:
        data.from_pydata([v.co[:] for v in mesh.vertices], [], [tuple(t.vertices) for t in triangles])
        data.update()
        uv = data.uv_layers.new(name=mesh.uv_layers.active.name)
        values = np.asarray([mesh.uv_layers.active.data[i].uv[:] for i in corner_ids], dtype=np.float32)
        uv.data.foreach_set('uv', values.reshape(-1))
        for p, t in zip(data.polygons, triangles):
            p.use_smooth = mesh.polygons[t.polygon_index].use_smooth
        data.normals_split_custom_set([mesh.loops[i].normal[:] for i in corner_ids])
        return data
    except Exception:
        bpy.data.meshes.remove(data)
        raise

def to_mesh_tangents(context, obj, normals, width, height, *, bake_transform=False):
    from . import nose_toon_normal_baker_mesh as mesh_math
    from . import nose_toon_normal_baker_common_export as common_export
    width, height = int(width), int(height)
    values = np.asarray(normals, dtype=np.float32).reshape(height, width, 3)
    out = np.zeros_like(values)
    out[..., 2] = 1.0
    covered = np.zeros((height,width),dtype=bool)
    depsgraph = context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    temporary_mesh = None
    try:
        temporary_mesh = _triangulated_tangent_mesh(mesh)
        if temporary_mesh is not None:
            mesh = temporary_mesh
        uv_layer = mesh.uv_layers.active
        original_positions = [v.co.copy() for v in mesh.vertices] if bake_transform else None
        normal_matrix = obj.matrix_world.to_3x3().inverted_safe().transposed()
        if bake_transform:
            transformed_normals = [(normal_matrix @ loop.normal).normalized() for loop in mesh.loops]
            mesh.transform(obj.matrix_world)
            mesh.normals_split_custom_set(transformed_normals)
        mesh.calc_loop_triangles()
        mesh.calc_tangents(uvmap=uv_layer.name)
        for tri in mesh.loop_triangles:
            ids = list(tri.loops)
            positions = [original_positions[i] if original_positions is not None else mesh.vertices[i].co.copy() for i in tri.vertices]
            uv = np.asarray([uv_layer.data[i].uv[:] for i in ids], dtype=np.float64)
            denom = (uv[1,1]-uv[2,1])*(uv[0,0]-uv[2,0]) + (uv[2,0]-uv[1,0])*(uv[0,1]-uv[2,1])
            if abs(denom) < 1e-14:
                continue
            lo = np.maximum(0, np.floor(uv.min(axis=0)*(width,height)).astype(int))
            hi = np.minimum((width-1,height-1), np.ceil(uv.max(axis=0)*(width,height)).astype(int))
            if np.any(hi < lo):
                continue
            ys, xs = np.mgrid[lo[1]:hi[1]+1, lo[0]:hi[0]+1]
            u, v = (xs+.5)/width, (ys+.5)/height
            a = ((uv[1,1]-uv[2,1])*(u-uv[2,0])+(uv[2,0]-uv[1,0])*(v-uv[2,1]))/denom
            b = ((uv[2,1]-uv[0,1])*(u-uv[2,0])+(uv[0,0]-uv[2,0])*(v-uv[2,1]))/denom
            weights = np.stack((a,b,1-a-b),axis=-1)
            hit = common_export._top_left_coverage(
                common_export._rasterized_vertices(uv,width,height),xs,ys)
            if not hit.any():
                continue
            y, x = ys[hit], xs[hit]
            w = weights[hit]
            def unit(a):
                return a/np.maximum(np.linalg.norm(a,axis=-1,keepdims=True),1e-12)
            n = unit(w @ np.asarray([mesh.loops[i].normal[:] for i in ids]))
            t = w @ np.asarray([mesh.loops[i].tangent[:] for i in ids])
            t = unit(t-n*np.sum(t*n,axis=-1,keepdims=True))
            sign = np.where(w @ np.asarray([mesh.loops[i].bitangent_sign for i in ids]) < 0., -1., 1.)
            bitangent = np.cross(n,t)*sign[:,None]
            geom = np.asarray(mesh_math._triangle_tangent_frame(positions,uv),dtype=np.float64)
            object_normals = unit(values[y,x] @ geom)
            if bake_transform:
                object_normals = unit(object_normals @ np.asarray(normal_matrix,dtype=np.float64).T)
            covered[y,x] = True
            out[y,x] = unit(np.stack((np.sum(object_normals*t,axis=-1),
                np.sum(object_normals*bitangent,axis=-1),np.sum(object_normals*n,axis=-1)),axis=-1))
        # Extend edge texels into empty UV margins for linear sampling.
        # Never mix separate surfaces or overwrite a covered pixel.
        for _ in range(4):
            before = covered.copy()
            for dy,dx in ((0,1),(0,-1),(1,0),(-1,0)):
                donor = np.roll(before,(dy,dx),axis=(0,1))
                if dy>0: donor[:dy]=False
                if dy<0: donor[dy:]=False
                if dx>0: donor[:,:dx]=False
                if dx<0: donor[:,dx:]=False
                fill = donor & ~covered
                out[fill] = np.roll(out,(dy,dx),axis=(0,1))[fill]
                covered[fill] = True
        return out.reshape(-1,3)
    finally:
        if temporary_mesh is not None:
            bpy.data.meshes.remove(temporary_mesh)
        evaluated.to_mesh_clear()


def write_metadata(path, obj, *, flip_green=False, mesh_file=None, tangent_basis="MikkTSpace", uv_name=None):
    layers = obj.data.uv_layers
    name = uv_name if uv_name is not None else (layers.active.name if layers.active else "")
    if name and layers.get(name) is None:
        raise ValueError('导出 UV 已不存在：' + name)
    metadata = {
        "object": obj.name, "normal_space": "TANGENT", "tangent_basis": tangent_basis,
        "green_channel": "DirectX" if flip_green else "OpenGL",
        "uv_map": name,
        "uv_channel_index": 0 if mesh_file is not None else (list(layers.keys()).index(name) if name else -1),
        "source_uv_channel_index": list(layers.keys()).index(name) if name else -1,
        "original_uv": str(obj.get("nose_normal_paint_original_uv", "")),
        "paint_uv": layers.active.name if layers.active else "",
        "uv_reprojected": bool(layers.active and name != layers.active.name),
        "mesh_file": str(mesh_file.name) if mesh_file is not None else None,
        "mesh_transform_baked": mesh_file is not None,
        "source_object": str(obj.get("nose_normal_paint_source_object", obj.name)),
        "usage": ("Use the companion OBJ and its first UV channel; the importer may rename the UV map."
                  if mesh_file is not None else "Use the named UV map on the source mesh when sampling the normal texture."),
    }
    Path(path).with_suffix(".json").write_text(json.dumps(metadata,ensure_ascii=False,indent=2),encoding="utf8")


def write_paint_mesh(context, path, obj, *, uv_name=None):
    """Export the matching evaluated topology, corner normals and active UV.

    A repaired UV or evaluated modifier snapshot needs its matching mesh in the
    destination application; an image alone cannot repair the original UV.
    """
    if not obj.get("nose_normal_paint_uv") and not obj.get("nose_normal_paint_source_object"):
        return None
    path = Path(path).with_name(Path(path).stem + "_Mesh.obj")
    depsgraph = context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    try:
        mesh.calc_loop_triangles()
        uv = mesh.uv_layers.get(uv_name) if uv_name is not None else mesh.uv_layers.active
        if uv is None:
            raise ValueError('所选导出 UV 已不存在：' + str(uv_name))
        matrix = obj.matrix_world
        normal_matrix = matrix.to_3x3().inverted_safe().transposed()
        with path.open('w',encoding='utf8',newline='\n') as stream:
            stream.write('# Normal paint mesh. UV: '+uv.name+'\n')
            stream.write('o NormalPaint\n')
            for vertex in mesh.vertices:
                p = matrix @ vertex.co
                stream.write('v %.9g %.9g %.9g\n' % tuple(p))
            for loop in mesh.loops:
                stream.write('vt %.9g %.9g\n' % tuple(uv.data[loop.index].uv))
            for loop in mesh.loops:
                n = (normal_matrix @ loop.normal).normalized()
                stream.write('vn %.9g %.9g %.9g\n' % tuple(n))
            for tri in mesh.loop_triangles:
                indices = list(tri.loops)
                if matrix.to_3x3().determinant() < 0:
                    indices.reverse()
                stream.write('f '+' '.join(f'{mesh.loops[i].vertex_index+1}/{i+1}/{i+1}' for i in indices)+'\n')
        return path
    finally:
        evaluated.to_mesh_clear()
