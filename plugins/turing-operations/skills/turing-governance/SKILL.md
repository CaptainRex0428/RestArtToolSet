---
name: turing-governance
description: "资料与文件治理。制定资产分类、受控清单、唯一当前版、历史版本、最小权限和留存规则，提出审计、冲突处理与回退方案。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-operations`。仅在 `status=ready` 且 `items` 含 `turing-governance` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

# 哪一份能用，谁能用，出了问题怎么恢复

先确认资产范围、管理依据、允许查看的字段和责任角色。默认只读，优先核对元数据，未经授权不打开敏感正文。存在多个可能的权威来源时，先记录冲突。

- 建立分类、台账和访问规则时读[受控清单与权限](references/register.md)。
- 评估新版本、历史保留或异常时读[变更、审计与恢复](references/recovery.md)。
- 需要演练时看[两个文件都写着最终版](references/example.md)。

只交付本地清单草案、风险和处置建议，不自动移动、覆盖、删除、恢复、授予或撤销权限，不代签审批、不公开资料。需要逐项核对交付文件和恢复映射时，「交付版本审计」须单独授权。本入口不替代专项审计。
