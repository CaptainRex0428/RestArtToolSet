---
name: media-method-source-matrix
description: "来源矩阵。资料分配、渠道用途和素材授权。把已定位的资料分配给多个渠道和用途，区分能使用的条目、需要补证的条目和明确禁止的组合。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-media`。仅在 `status=ready` 且 `items` 含 `media-method-source-matrix` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 按渠道和用途分配资料

把已定位的资料分配给多个渠道和用途，区分能使用的条目、需要补证的条目和明确禁止的组合。

1. 对每项任务写出渠道 channel、用途 purpose 和受众问题 question。即使渠道相同，封面和正文也分别列行。
2. 使用 assignSources 逐一匹配。只认渠道和用途同时吻合的许可。明确拒绝优先。范围不明、证据冲突、缺少位置或过期时挂起。
3. 依据可用编号组合任务，在表外说明每个渠道采用哪种角度和表达形式。无可用项时保留缺口，不借用其他渠道的授权。

按[来源矩阵 · 资料分配、渠道用途和素材授权](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
