---
name: turing-game-dev
description: "用于玩法设计与原型验证。围绕 Godot 场景职责、输入和碰撞设计可复测的游戏循环与异常测试。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-gamer`。仅在 `status=ready` 且 `items` 含 `turing-game-dev` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

按当前任务选择[玩法最小闭环和验收](references/loop.md)或[Godot 状态切换、输入与碰撞排错](references/state.md)。记录目标引擎和版本。未运行的测试标为待验。

需要玩法单项改动时，参照[玩法单项改动 · 单因复验、保留需求和可玩恢复点](references/gameplay-trial.md)。可用[可运行的 JavaScript 正反例](references/gameplay-trial-examples.md)核对判据。
