# Turing Gamer 0.3.0

在 RestArtToolSet 市场点 Turing Gamer 的「＋」。打开 Manager，在「工程配置」选择项目，展开 Gamer，勾选需要的技能并保存。核对本机的功能包与 Sync 授权后，新开任务。旧版 3D 的游戏开发技能保留编号 `turing-game-dev`，旧授权不会自动转到 Gamer。

| 方向 | 当前可用内容 |
| --- | --- |
| 游戏策划 | 待蒸馏 |
| 玩法设计 | [玩法原型验收](skills/turing-game-dev/references/loop.md)和 [Godot 输入与碰撞排错](skills/turing-game-dev/references/state.md) |
| 关卡设计 | 待蒸馏 |
| 数值系统 | 待蒸馏 |
| 游戏程序 | 中文字体与 Web 音频排查 |
| 游戏 AI | 待蒸馏 |
| 游戏测试 | 待蒸馏 |
| 打包与发行 | Web 游戏交付核对 |

授予访问权限后，用 `sync_pack_resolve` 或 `turing_pack_resolve` 核对项目、目录和 `pluginId=turing-gamer`。只有结果为 `ready` 且 `items` 包含 `turing-game-dev`，才能使用该项目的玩法技能。这个包不附带游戏引擎。

例如让助手为一个跳跃原型列出输入、状态切换和落地判定，再给出可复现的失败条件。实际运行后再记录结果。模型导入和技术美术归 Turing 3D，底层引擎开发归 Turing Development 的 TuringEngineer 方向。

## 0.2.0 的使用场景

- [Godot 中文字体](skills/game-programming-method-font-audit/references/method.md)。编辑器显示正常，导出后却出现方框？从出问题的控件查起，再换一组动态文本复测。
- [Godot Web 音频](skills/game-programming-method-web-audio/references/method.md)。桌面能播、网页无声时，从首次交互查到资源收录和模块响应，最后在目标浏览器实播。
- [Web 游戏交付](skills/game-release-method-web-delivery/references/method.md)。先看合同是否需要网页版本，再按清单核对文件和浏览器运行记录。只在合同明确要求时检查 Three.js。
- [玩法单项改动](skills/turing-game-dev/references/gameplay-trial.md)。一次只调一条玩法规则。重放相同输入，检查问题是否改善、原有玩法能否保留。

## 0.3.0 的检查方法

- [ZIP 包体积与路径](skills/game-release-method-web-delivery/references/archive.md)。对照 Web 游戏交付清单查缺件和重名路径，分别核对 ZIP 文件大小与展开后的总字节数。
