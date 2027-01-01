---
name: operations-method-exceptions
description: "流程例外。操作规程、异常恢复和复工条件。把常规步骤、权限要求和故障处理写成可检查的顺序表。出现例外时定位第一个停止点及复工所需证据。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-operations`。仅在 `status=ready` 且 `items` 含 `operations-method-exceptions` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 标准流程的例外处理与复工条件

把常规步骤、权限要求和故障处理写成可检查的顺序表。出现例外时定位第一个停止点及复工所需证据。

1. 为每一步确认输入证据仍有效。将当前范围内核实过的凭据编号放进 available。不要放真实凭据。缺少必要证据时停止并交给对应责任角色补齐。
2. risk 只接受 routine 或 controlled。后者要求与本次目标、版本、操作和时效完全匹配的批准。将核实结果写为 approved，不能沿用上一次的布尔值。
3. 按序运行 exceptionPlan。遇到规则未覆盖的情况，记录 exception 并升级。若前一步已执行但结果不确定，标记 unknown，先查状态，绝不重复提交。已完成步骤用 done 和可查回执 receipt 同时证明。

按[流程例外 · 操作规程、异常恢复和复工条件](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
