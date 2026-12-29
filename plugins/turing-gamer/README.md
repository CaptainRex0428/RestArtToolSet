# Turing Gamer 0.1.0

在 RestArtToolSet 市场点 Turing Gamer 的「＋」。打开 Manager，在「工程配置」选择项目，展开 Gamer，勾选「玩法设计」并保存。核对本机的功能包与 Sync 授权后，新开任务。旧版 3D 的游戏开发技能保留编号 `turing-game-dev`，旧授权不会自动转到 Gamer。

| 方向 | 当前可用内容 |
| --- | --- |
| 游戏策划 | 待蒸馏 |
| 玩法设计 | [玩法原型验收](skills/turing-game-dev/references/loop.md)和 [Godot 输入与碰撞排错](skills/turing-game-dev/references/state.md) |
| 关卡设计 | 待蒸馏 |
| 数值系统 | 待蒸馏 |
| 游戏程序 | 待蒸馏 |
| 游戏 AI | 待蒸馏 |
| 游戏测试 | 待蒸馏 |
| 打包与发行 | 待蒸馏 |

授予访问权限后，用 `sync_pack_resolve` 或 `turing_pack_resolve` 核对项目、目录和 `pluginId=turing-gamer`。只有结果为 `ready` 且 `items` 包含 `turing-game-dev`，才能使用该项目的玩法技能。这个包不附带游戏引擎。

例如让助手为一个跳跃原型列出输入、状态切换和落地判定，再给出可复现的失败条件。实际运行后再记录结果。模型导入和技术美术归 Turing 3D，底层引擎开发归 Turing Development 的 TuringEngineer 方向。
