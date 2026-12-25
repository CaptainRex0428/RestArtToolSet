---
name: turing-three-d
description: "制定三维资产制作方案、按使用距离分配模型和纹理预算，安排多阶段交付。单独的材质、导出或服装问题走相应技能。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-three-d`。仅在 `status=ready` 且 `items` 含 `turing-three-d` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

从用途、目标设备、镜头距离与交付格式选一条路径。

- [三维资产制作计划与验收卡](references/brief.md)
- [按画面占比拆分网格、纹理与 LOD 预算](references/budget.md)

先给出可验证的下一步。需要另一项技能时另核其授权，未执行的建模、渲染或引擎测试要写明。
