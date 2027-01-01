---
name: turing-animation-rigging
description: "制作三维骨架绑定和可编辑动画。设置关节轴、刚性附件与软蒙皮，制作关键姿势，验证根运动、接触、循环和目标端播放。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-three-d`。仅在 `status=ready` 且 `items` 含 `turing-animation-rigging` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

# 先让一个关节正确运动

明确角色或道具的动作、单位、坐标、交付格式和播放端。先做一个能暴露错误的关节测试，再扩展整段动作。保留原件，在获准的副本上制作。

- 建骨、放枢轴和分配权重时看[绑定与诊断姿势](references/bind.md)。
- 制作动作和交片时看[帧区间、接触与实播](references/playback.md)。
- 验证测量逻辑时看[铰链臂采样演练](references/example.md)。

动作迁移、技术美术工具和专项导出检查各自核权，不自动调用。组合交付只核对获准材料中共同出现的版本、部件与姿态。发现冲突先隔离相关部分。没有模型、设备或权限时只给可执行方案和待验项，不把数值演练写成真实播放。
