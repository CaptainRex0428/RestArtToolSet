---
name: project-method-handoff
description: "项目交接。基线差异、交接清单和失效证据。对照上次基线和当前检查结果，找出改变、缺失、验证失效及新增项，形成接手人可复查的最小交接。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-operations`。仅在 `status=ready` 且 `items` 含 `project-method-handoff` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 依据证据差异生成交接清单

对照上次基线和当前检查结果，找出改变、缺失、验证失效及新增项，形成接手人可复查的最小交接。

1. 为每项记录当前内容标识 digest、核验所对应的标识 tested、结果 passed 和证据位置 ref。标识须随内容实质改变，不能只比修改时间。注明接手角色 owner 及下一操作 next。
2. 运行 handoffDiff，区分新增、内容变化、证据变化、失去跟踪和待复核。当前表未出现的旧项只表示缺失，不推断已删除或完成。旧验收与当前标识不符时要求重验。
3. 按缺失和待核项优先排列。接手人应能通过定位键重现核验，不必收到完整聊天或历史草稿。没有变化且证据仍有效的对象只记数量。

按[项目交接 · 基线差异、交接清单和失效证据](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
