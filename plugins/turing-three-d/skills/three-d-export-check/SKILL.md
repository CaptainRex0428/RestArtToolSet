---
name: three-d-export-check
description: "核查 GLB 容器、依赖、三角形预算和导出前后的资产差异，安排 FBX、GLB 等交换格式的回导验证。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-three-d`。仅在 `status=ready` 且 `items` 含 `three-d-export-check` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

- 对明确指定的 GLB，选[离线检查 GLB 与面数预算](references/glb.md)。
- 对 FBX 或需要确认实际可用性的导出，选[回导与目标端验收](references/roundtrip.md)。

只能处理获准目录内明确选中的文件，拒绝符号链接、硬链接与嵌套的其他项目。不要运行资产内代码或访问外部资源。
