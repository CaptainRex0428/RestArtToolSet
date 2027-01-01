---
name: governance-method-release-audit
description: "交付版本审计。文件治理、归档恢复和当前版核对。检查同一成品是否存在唯一、可读、摘要匹配的当前版，并为有依据的历史版本生成反向恢复建议。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-operations`。仅在 `status=ready` 且 `items` 含 `governance-method-release-audit` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 只读核对交付版本与恢复映射

检查同一成品是否存在唯一、可读、摘要匹配的当前版，并为有依据的历史版本生成反向恢复建议。

1. 对同一成品确认恰有一行当前版，所有版本键唯一。草稿即使更新时间更晚，也不参与推选。
2. 调用 auditRelease 检查当前版与历史版的读取及摘要状态。云端占位单列待核，不能判成损坏。若历史证明不足或恢复位置被占用，先补证或解决冲突。
3. 每条历史记录分别列出从归档位置回到原位置的恢复方向。不同历史版本可能原本就在同一位置，只能逐一选取，不能据此批量恢复。

按[交付版本审计 · 文件治理、归档恢复和当前版核对](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
