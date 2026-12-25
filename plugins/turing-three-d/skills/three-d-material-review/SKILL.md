---
name: three-d-material-review
description: "诊断三维材质的色偏、粗糙度、法线贴图、UV 与 PBR 通道问题，比较 Blender 和目标端表现。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-three-d`。仅在 `status=ready` 且 `items` 含 `three-d-material-review` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

只选与现象相关的一项。

- [PBR 材质通道与色彩空间](references/channels.md)
- [UV 接缝、贴图拉伸与法线方向](references/uv.md)
- [材质对照测试与交接表](references/compare.md)

先固定照明与曝光，再改一个变量。区分贴图文件、着色器连接和目标端设置。
