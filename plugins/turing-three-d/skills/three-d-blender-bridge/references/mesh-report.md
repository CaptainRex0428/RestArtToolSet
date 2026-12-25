# 读取已选网格

仅在用户授权 Blender 脚本执行且已核对选区时使用[选中网格统计脚本](../scripts/selected_mesh_report.py)。代码在 Blender 自带 Python 中运行。无法执行脚本时，可用已开放的只读摘要工具核对能取得的字段，其余标为未检查。

1. 在对象模式选择 1 到 64 个目标网格。检查父级和当前帧。多选中其他对象会被略过。
2. 运行包内脚本，读取输出中以 `TURING_MESH_REPORT ` 开头的一行。脚本不接收路径，不打开文件，不修改选区，不保存场景。
3. 按 `selectionIndex` 对照本次选区顺序。`worldExtent` 为当前帧世界轴对齐包围盒沿 XYZ 的跨度，单位为 Blender 场景单位。`sceneScale` 和 `unitSystem` 只作换算依据。旋转后的跨度可能大于局部尺寸。
4. `triangles` 按求值后的网格三角化结果计数。UV 层数和材质槽数不能证明贴图可用。场景实例、几何节点未实现的实例、渲染时专用修改器及目标端二次拆分应另测。

出现 `BLENDER_REQUIRED` 表示不在 Blender Python 内。出现 `NO_SELECTED_MESH` 或 `OBJECT_MODE_REQUIRED` 时核对选区或模式，无需重复安装。处理大型网格前先以单件副本估算占用。
