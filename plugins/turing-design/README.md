# Turing Design · 设计与创作

在插件市场点「＋」安装本包，再到 Manager 给项目选方向。安装不会更改项目文件或安装配套软件。

## 先判断哪件事还没想清楚

- 需要了解使用者的真实困难、验证某个操作或快速做 Demo，选[斯坦福设计思维](skills/design-stanford-thinking/SKILL.md)。
- 需要界定问题、比较方案、规划项目与交付，选[双钻设计模型](skills/design-double-diamond/SKILL.md)。
- 两者都需要时，先用双钻明确当前决策，在有疑问的地方做用户观察和原型测试，结论写回同一份计划。

在 Manager 的工程配置中按项目选择技能并授权。旧版预选不会自动启用新增方法。两项都无需配套软件。每个技能的示例与模板可独立使用，知识库文章供延伸阅读。

| 技能或方向 | 技能 ID |
| --- | --- |
| 斯坦福设计思维 | `design-stanford-thinking` |
| 双钻设计模型 | `design-double-diamond` |
| 视觉设计 | `turing-design` |
| 写作 | `turing-writing` |
| 图像处理 | `turing-image` |
| 演示文稿 | `turing-presentation` |

`pack.json` 中的 `pending` 表示内容待蒸馏，暂时无法调用。更新后，只有标为 `active` 且项目已分配、已授权的技能才能通过 RestArtToolSet 调用。
