---
name: media-method-evidence-grading
description: "样本证据分级。运营复盘、方法复用和独立批次。评估平台运营观察能否复用，区分待核材料、实验假设、反例和特定范围内的重复结果。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-media`。仅在 `status=ready` 且 `items` 含 `media-method-evidence-grading` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 按样本证据决定方法适用范围

评估平台运营观察能否复用，区分待核材料、实验假设、反例和特定范围内的重复结果。

1. 每批选择同受众、同统计口径和同观察窗口的对照。记录标识 batch、来源位置 anchor、是否已核 checked、是否仍有效 current、可比 comparable 和相对对照改善值 lift。重复转载和同批切片只算一个独立批次。
2. 使用 gradeEvidence 区分范围外、证据缺失和可比样本。相同批次多次记录只计一次，若数值不同则先查重。保留每个不达标批次，不能只看最好的结果。
3. 未达到批次要求仅作假设。出现反例则缩小适用条件或设计下一轮对照。资料不齐时先补齐，不能凭单个成功样本升级为通用规则。

按[样本证据分级 · 运营复盘、方法复用和独立批次](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
