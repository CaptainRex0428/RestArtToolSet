# Turing Development · 工程与开发

在插件市场点「＋」安装本包，再到 Manager 给项目选方向。安装不会更改项目文件或安装配套软件。

| 方向 | 技能 ID |
| --- | --- |
| 软件开发 | `turing-development` |
| Web 开发 | `turing-web` |
| AI Engineering | `turing-ai-engineering` |
| 自动化 | `turing-automation` |
| TuringEngineer 引擎开发 | `turing-engine-development` |

`pack.json` 中的 `pending` 表示内容待蒸馏，暂时无法调用。更新后，只有标为 `active` 且项目已分配、已授权的技能才能通过 RestArtToolSet 调用。

## UE 材质参数翻译

在 Manager 为项目启用 TuringEngineer 引擎开发。需要移植时，查看[接入步骤](skills/turing-engine-development/references/method.md)和[独立方案 UE-MATERIAL-LABEL-PORT-001](solutions/engineering/MaterialParameter/UE-MATERIAL-LABEL-PORT-001/SOLUTION.md)。

在参数的 Translation 中填入「粗糙度」，实例显示为 `Roughness - 粗糙度`。编译和运行时继续使用 `Roughness`。独立示例验证了标签和键的传递，目标工程仍需完成编译、界面、持久化与 cook 验证。
