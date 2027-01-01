---
name: turing-garment
description: "复核服装版型、缝合长度、松量和数字样衣试穿，定位 Marvelous Designer 一类流程中的扭转或穿插。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-three-d`。仅在 `status=ready` 且 `items` 含 `turing-garment` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

- 版型还没有进入模拟，先查[净样、松量和缝合长度](references/pattern.md)。
- 上身才出错，走[虚拟试穿与布料故障定位](references/fit.md)。

报告要区分实测、推算和设计偏好。只用用户选定的尺寸数据，输出避免保留人物身份。

需要换袖走缝时，参照[换袖走缝 · 袖山、毫米换算和原寸打样](references/sleeve-check.md)。可用[可运行的 JavaScript 正反例](references/sleeve-check-examples.md)核对判据。
