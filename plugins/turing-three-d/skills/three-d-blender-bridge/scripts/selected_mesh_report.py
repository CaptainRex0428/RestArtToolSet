"""Report selected evaluated meshes in Blender without opening or saving files."""
import json
import math


def summarize(context):
    if context.mode != "OBJECT":
        raise ValueError("OBJECT_MODE_REQUIRED")
    selected = [(i, obj) for i, obj in enumerate(context.selected_objects)
                if obj.type == "MESH"]
    if not selected:
        raise ValueError("NO_SELECTED_MESH")
    if len(selected) > 64:
        raise ValueError("SELECTION_LIMIT")
    graph = context.evaluated_depsgraph_get()
    rows = []
    for index, obj in selected:
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.to_mesh()
        if mesh is None:
            raise ValueError("MESH_UNAVAILABLE")
        try:
            mesh.calc_loop_triangles()
            transform = evaluated.matrix_world
            low, high = [math.inf] * 3, [-math.inf] * 3
            for vertex in mesh.vertices:
                for axis, value in enumerate(transform @ vertex.co):
                    if not math.isfinite(value):
                        raise ValueError("INVALID_COORDINATES")
                    low[axis] = min(low[axis], value)
                    high[axis] = max(high[axis], value)
            rows.append({
                "selectionIndex": index,
                "vertices": len(mesh.vertices),
                "triangles": len(mesh.loop_triangles),
                "uvLayers": len(mesh.uv_layers),
                "materialSlots": len(mesh.materials),
                "worldExtent": [b - a for a, b in zip(low, high)] if mesh.vertices else None,
                "mirrored": transform.to_3x3().determinant() < 0,
            })
        finally:
            evaluated.to_mesh_clear()
    units = context.scene.unit_settings
    return {"frame": context.scene.frame_current, "sceneScale": units.scale_length,
            "unitSystem": units.system, "meshes": rows}


if __name__ == "__main__":
    try:
        import bpy
    except ImportError:
        raise SystemExit("BLENDER_REQUIRED") from None
    print("TURING_MESH_REPORT " + json.dumps(summarize(bpy.context), allow_nan=False))
