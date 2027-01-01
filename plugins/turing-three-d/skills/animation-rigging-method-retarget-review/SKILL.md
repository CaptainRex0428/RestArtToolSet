---
name: animation-rigging-method-retarget-review
description: "骨骼重定向。动画绑定、蒙皮、滑步和接触漂移。角色能摆出静态姿势，却在播放动作时滑步或变形时使用。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-three-d`。仅在 `status=ready` 且 `items` 含 `animation-rigging-method-retarget-review` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 在目标端复核骨骼重定向和接触漂移

角色能摆出静态姿势，却在播放动作时滑步或变形时使用。

1. 先核对静态朝向、比例和参考姿势，再检查蒙皮权重及关节活动范围。
2. 检查重定向后的根运动和关节映射。在目标端实际播放指定动作，留存时间段与证据编号。
3. 对每只脚分别截取连续着地段。把采样点变换到支撑面坐标系，计算到首个接触点的最大距离。

按[骨骼重定向 · 动画绑定、蒙皮、滑步和接触漂移](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
