---
name: turing-unreal
description: "TuringTA 处理 Unreal 技术美术任务中的网格导入、碰撞、切线贴图、Shader 成本及运行时性能定位。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-three-d`。仅在 `status=ready` 且 `items` 含 `turing-unreal` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

先确认目标 Unreal 版本、平台和故障最早出现的环节。导入期间看[TuringTA 网格导入、比例、枢轴、碰撞与贴图](references/import.md)，进入关卡后看[材质与 GPU 耗时对照](references/render-cost.md)。不把某个版本的设置当成所有项目的默认值。
