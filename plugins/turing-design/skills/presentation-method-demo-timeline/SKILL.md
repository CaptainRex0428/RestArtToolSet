---
name: presentation-method-demo-timeline
description: "演示时间轴。帧数、转场、演示动画和讲解同步。核对教学演示的总帧数、转场、收尾时间和实际显示结果，定位被截断的片段及讲解和演示不一致的位置。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-design`。仅在 `status=ready` 且 `items` 含 `presentation-method-demo-timeline` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 演示帧边界与语义对照

核对教学演示的总帧数、转场、收尾时间和实际显示结果，定位被截断的片段及讲解和演示不一致的位置。

1. 将主要画面轨整理为连续片段，转场和有意停顿单列，叠加字幕沿用所在片段编号。每段事先写出预期呈现的结果键 expected。
2. 在实际渲染版查看每段首帧、最后有效帧、转场两侧和演示结果。把实际观察归成同一套结果键 observed。两边的键必须来自独立记录，不能用讲稿填充观察栏。
3. 调用 demoTimeline。先处理缺口、重叠、收尾不足，再根据错位段比较操作、讲解和屏幕。不得通过缩短必要演示动作掩盖截断。

按[演示时间轴 · 帧数、转场、演示动画和讲解同步](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
