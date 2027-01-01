---
name: media-method-claim-review
description: "事实审查。成稿核查、事实核验和版本复审。独立核对成稿事实、证据、用途授权和实物版本。识别过期回执与尚未检查的成品，列出逐项解除条件。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-media`。仅在 `status=ready` 且 `items` 含 `media-method-claim-review` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 逐条审查事实与成品版本

独立核对成稿事实、证据、用途授权和实物版本。识别过期回执与尚未检查的成品，列出逐项解除条件。

1. 每条事实登记编号、稿内位置、依据位置、适用日和可用范围。数值核对统计口径，政策核对生效时间，原话返回原段落，作品核对展示权限。用独立的当前证据交叉检查，冲突留给责任方裁决。
2. 在 reviewClaims 中传入本次版本 version、事实核对记录对应的版本 reviewed 及已实际打开的成品版本 inspected。首次审阅时，完成对应步骤后再填键。没有打开实物时将 inspected 留空。
3. 对每项核对 anchor、checked、current、permitted 和 conflict。证据缺失要补定位，失效要换当前依据，授权缺失要撤下或取证，冲突要得到可追溯的裁决。任一问题尚存就暂停交接。

按[事实审查 · 成稿核查、事实核验和版本复审](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
