# Turing Design · 设计与创作

在插件市场点「＋」安装本包，再到 Manager 给项目选方向。安装不会更改项目文件或安装配套软件。

## 先判断哪件事还没想清楚

- 需要了解使用者的真实困难、验证某个操作或快速做 Demo，选[斯坦福设计思维](skills/design-stanford-thinking/SKILL.md)。
- 需要界定问题、比较方案、规划项目与交付，选[双钻设计模型](skills/design-double-diamond/SKILL.md)。
- 两者都需要时，先用双钻明确当前决策，在有疑问的地方做用户观察和原型测试，结论写回同一份计划。

在 Manager 的工程配置中按项目选择技能并授权。旧版预选不会自动启用新增方法。两项都无需配套软件。每个技能的示例与模板可独立使用，知识库文章供延伸阅读。

| 技能或方向 | 标准入口 ID |
| --- | --- |
| 斯坦福设计思维 | `design-stanford-thinking` |
| 双钻设计模型 | `design-double-diamond` |
| 视觉设计 | `turing-design` |
| 写作 | `turing-writing` |
| 图像处理 | `turing-image` |
| 演示文稿 | `turing-presentation` |

标准入口仍标为 pending 时，已收录的独立方法可以单独分配。请在 Manager 中按项目逐项授权。

## 0.3.0 的使用场景

- [封面裁切](skills/image-method-cover-crops/references/method.md)。为同一张图安排多种取景比例，缩小后再看主体是否完整、标题是否清楚。
- [演示时间轴](skills/presentation-method-demo-timeline/references/method.md)。对照讲解逐帧检查演示，找出转场遮挡、结尾截断或画面与讲解不符的位置。

## 0.4.0 的检查方法

- [精灵帧透明检查](skills/image-method-sprite-audit/references/method.md)。棋盘格可能已经画进了图片。逐帧核对 RGBA 透明通道，把边缘发白或锚点漂移的帧挑出来复看。
- [空间视线与动线](skills/design-method-spatial-review/references/method.md)。沿参观路线逐站检查能否走通、能否看清展项，再用现场照片或截图核实可能的遮挡。
