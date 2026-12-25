---
name: three-d-model-review
description: "复核三维网格拓扑、可变形结构、法线、枢轴、比例和多级细节的交付质量。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-three-d`。仅在 `status=ready` 且 `items` 含 `three-d-model-review` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

刚导入先看[模型比例、世界变换和枢轴](references/transform.md)。变形、破面或减面问题看[网格拓扑、法线和 LOD](references/topology.md)。给出可定位到对象或部件的缺陷与复测方法，优先使用副本。
