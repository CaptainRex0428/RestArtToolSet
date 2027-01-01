# Turing Development · 工程与开发

在插件市场安装并启用 Development 后，写代码、修错、重构或审查代码时，Codex 可以直接选用[通用开发规范](skills/turing-development/SKILL.md)。无需绑定项目或逐项勾选。规范只提供方法，不授予项目访问权。它参考 [Ponytail v5.4.0](skills/turing-development/references/origin.md)，不安装原版脚本或命令。

若已启用并信任 Turing MCP 的提交提示钩子，匹配的开发任务还会收到一条固定提醒。专门技能优先。已有 Ponytail 时只用一份。可在本次请求中说「跳过通用开发规范」。要全局停用，在插件设置中关闭 Development，这也会停用本包的引擎技能。

| 方向 | 标准入口 ID |
| --- | --- |
| 通用开发规范 | `turing-development` |
| Web 开发 | `turing-web` |
| AI Engineering | `turing-ai-engineering` |
| 自动化 | `turing-automation` |
| TuringEngineer 引擎开发 | `turing-engine-development` |

标准入口仍标为 pending 时，已收录的独立方法可以单独分配。请在 Manager 中按项目逐项授权。

## UE 材质参数翻译

在 Manager 为项目启用 TuringEngineer 引擎开发。需要移植时，查看[接入步骤](skills/turing-engine-development/references/method.md)和[独立方案 UE-MATERIAL-LABEL-PORT-001](solutions/engineering/MaterialParameter/UE-MATERIAL-LABEL-PORT-001/SOLUTION.md)。

在参数的 Translation 中填入「粗糙度」，实例显示为 `Roughness - 粗糙度`。编译和运行时继续使用 `Roughness`。独立示例验证了标签和键的传递，目标工程仍需完成编译、界面、持久化与 cook 验证。

## 0.4.0 的使用场景

- [工程接入自检](skills/turing-development/references/environment-evidence.md)。换机或首次接入时，分开核对登记、安装和运行证据。只有目录还不能确认工具可用。
