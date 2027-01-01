---
name: game-programming-method-web-audio
description: "Godot Web 音频。网页无声、动态音频资源和 Worklet MIME 排错。同一段音频在桌面能播、浏览器无声时，从用户动作到可闻输出分段取证。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-gamer`。仅在 `status=ready` 且 `items` 含 `game-programming-method-web-audio` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 定位 Godot Web 导出后的无声问题

同一段音频在桌面能播、浏览器无声时，从用户动作到可闻输出分段取证。

1. 记录点击前后上下文状态，在真实用户动作中启动或恢复音频。
2. 逐条比对实际请求和导出包，确认动态拼接的资源名、大小写和资源重映射一致。
3. 仅对实际使用 Worklet 的分支检查模块响应，排除错误页与加载失败。用同一浏览器触发目标音效并记录可闻结果。

按[Godot Web 音频 · 网页无声、动态音频资源和 Worklet MIME 排错](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
