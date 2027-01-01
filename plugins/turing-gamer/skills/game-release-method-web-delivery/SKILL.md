---
name: game-release-method-web-delivery
description: "Web 游戏交付。ZIP 包体积与路径、压缩上限和展开限额。Godot 网页导出、浏览器验收和 Three.js 合同依赖。需要决定是否导出网页版本、是否附带 Three.js 以及哪些运行记录可以验收时使用。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-gamer`。仅在 `status=ready` 且 `items` 含 `game-release-method-web-delivery` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 按合同核对 Web 游戏交付

需要决定是否导出网页版本、是否附带 Three.js 以及哪些运行记录可以验收时使用。

1. 未约定目标时保留待确认。明确禁用时结束网页交付检查。标准 Web 包按当前导出清单核对入口、启动脚本、引擎和游戏数据。
2. 在目标托管环境启动相同构建，记录首帧、交互、重新载入与失败请求。
3. 只有合同另行指定 Three.js 时才核对依赖文件、内容身份、实际加载和对应渲染调用。

按[Web 游戏交付 · Godot 网页导出、浏览器验收和 Three.js 合同依赖](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。

交付压缩包时，另查[ZIP 包体积与路径](references/archive.md)和[可运行的正反例](references/archive-examples.md)。
