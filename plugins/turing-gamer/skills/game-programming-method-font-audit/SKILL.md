---
name: game-programming-method-font-audit
description: "Godot 中文字体。界面缺字、动态文本、后备字体和导出包方框。编辑器正常而导出包出现方框，或动态文案换字后缺字时，逐控件排查。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-gamer`。仅在 `status=ready` 且 `items` 含 `game-programming-method-font-audit` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 核对 Godot 中文界面的字体链

编辑器正常而导出包出现方框，或动态文案换字后缺字时，逐控件排查。

1. 在问题控件上确认实际生效的首个字体，未设置才向下查找。局部覆盖缺字时只沿它声明的后备字体查找。
2. 分别触发本地化、数值和运行时拼接文本。按 Unicode 码点去重并记录每个缺字。
3. 对同一构建的实际界面复测，记录导出端确认显示的字符集合，检查裁切与组合字形。

按[Godot 中文字体 · 界面缺字、动态文本、后备字体和导出包方框](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
