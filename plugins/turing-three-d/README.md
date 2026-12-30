# Turing 3D 0.2.1

在 RestArtToolSet 市场安装 3D，打开 Manager 的「工程配置」选择项目。点 3D 标题计数旁的 **All** 可以全选或全部取消。只需要一两项时，展开列表逐项勾选。保存分配后，给这个项目授予功能包和 Sync 权限，允许 `sync_pack_resolve` 核对分配结果。技能会核对项目和目录，遇到项目暂停、版本冲突或权限缺失时会停下。

动画与绑定、材质与贴图这两个方向仍待蒸馏，已有的材质复核技能可以单独选用。玩法设计已迁入 Turing Gamer。需要继续用游戏原型或 Godot 排错时，请在市场单独安装 Gamer，在项目中分配「玩法设计」并重新授权。

## 内置眼睛渲染方案

给角色的眼睛加高光时，先看光斑需不需要移动。要固定在画师指定的位置，用 [EYE-001 固定光斑](solutions/rendering/Eye/EYE-001/SOLUTION.md)。要让光斑跟随视角和灯光移动，用 [EYE-002 球面高光](solutions/rendering/Eye/EYE-002/SOLUTION.md)。两套实现均独立收录，按 `turing-three-d` 的项目分配检索。

## 按任务选入口

| 任务 | 技能 | 最小可验证结果 |
| --- | --- | --- |
| 制作三维资产 | `turing-three-d` | 目标尺寸、资源预算、检查顺序 |
| 数字样衣 | `turing-garment` | 按刀眼分段的净长差或试穿对照 |
| TuringTA 技术美术（Unreal） | `turing-unreal` | 单件导入结果或固定机位耗时对照 |
| Blender 桥接 | `three-d-blender-bridge` | 连接范围与选中网格求值统计 |
| 网格复核 | `three-d-model-review` | 比例、枢轴、拓扑与轮廓偏差 |
| 材质复核 | `three-d-material-review` | 异常通道与固定条件下的对照结果 |
| 导出验收 | `three-d-export-check` | GLB 结构报告或目标端回导差异 |

模型表面过亮时，可以先查「材质通道」。获得检索权限后，`turing_skill_find` 或 `sync_skill_find` 会返回匹配文件的相对路径。先读材质入口和通道表，遇到接缝问题再读 UV 排查。查询不会启用未分配的技能。

## 有哪些工具

使用这些方法只需 3D 和已授权的 Sync。也可通过 Turing MCP 统一调用，无需安装 Distill 或 Catalog。轻量安装包含技能和离线检查脚本。

预览模型时可选 F3D，核对场景时可选 Blender。交互操作另需可用且已授权的 Blender MCP 连接。哪些工具可以安装或复用，以 Manager 当次预览为准。未连接时可以离线检查文件，真实场景仍需另行验收。

- [Blender 选区检查](skills/three-d-blender-bridge/references/mesh-report.md)使用 Blender 自带 Python，只统计当前选中网格。
- [GLB 结构检查](skills/three-d-export-check/references/glb.md)仅使用 Node.js 22.13 或以上版本和内置模块。按用户指定的二进制流检查网格定义与默认场景，外部资源只计数。可用[回导检查表](skills/three-d-export-check/references/roundtrip.md)继续定位目标端差异。

两份脚本只在选定任务中使用。索引和安装不会执行它们。检查报告默认只留在当前项目，只有用户明确要求时才走知识库预览。
