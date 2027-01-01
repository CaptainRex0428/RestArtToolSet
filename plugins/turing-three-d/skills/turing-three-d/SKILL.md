---
name: turing-three-d
description: "创建或修改三维模型、制作道具与场景，默认按任务使用随包的 Blender Skills 建模方法。也可制定三维资产制作计划、估算模型和纹理预算。单独的材质、导出或服装问题走相应技能。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-three-d`。仅在 `status=ready` 且 `items` 含 `turing-three-d` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

具体建模任务按[Blender 建模入口与专项索引](references/blender.md)直接读取 `blender-director`、`SKILLS_GUIDE.md`、所选专项与检查单。未预装原生 `blender-skills` 时默认离线读取随包资料，已有可信、启用且版本匹配的原生入口时可复用。用户指定其他软件或拒用时跳过此路径。明确禁用、未授权或来源冲突时停止相关调用，不换源绕过。制作前另核对本机 Blender 与场景权限。

只需计划或预算时，按用途、目标设备、镜头距离与交付格式选读。

- [三维资产制作计划与验收卡](references/brief.md)
- [按画面占比拆分网格、纹理与 LOD 预算](references/budget.md)

先给出可验证的下一步。需要另一项技能时另核其授权，未执行的建模、渲染或引擎测试要写明。
