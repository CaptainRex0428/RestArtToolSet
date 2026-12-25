---
name: three-d-blender-bridge
description: "核对 Blender 本机版本与 MCP 连接状态，在用户指定场景中读取选中网格统计，区分离线检查与交互编辑。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-three-d`。仅在 `status=ready` 且 `items` 含 `three-d-blender-bridge` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

- 先按[Blender 连接与缺项处理](references/connect.md)核准实例和能力范围。
- 用户要求核对已选网格时，再看[求值网格只读统计](references/mesh-report.md)。

只用授权的本地实例和实际暴露的工具。未连接时不要假设在线，也不要自动启动服务、执行项目脚本、安装扩展或保存场景。
