# Turing Design 0.5.0 · 设计与创作

在插件市场安装本包，再到 Manager 给目标项目逐项授权。从 0.4.0 升级时，原有六项方法的授权不会自动覆盖新增的四个入口。安装不会更改项目文件或安装配套软件。

## 按交付内容选入口

四个示例都用虚构作品展《纸上漫游》。单独做一件事时，只需选对应的入口。

| 入口 | 可以这样问 | 示例 |
| --- | --- | --- |
| 视觉设计 | 按窄屏阅读顺序给作品展详情页做视觉排版。 | [详情页设计稿](skills/turing-design/references/example.md) |
| 写作 | 把展览说明改写成一条保留停止入场时间的短提醒。 | [展览说明与提醒](skills/turing-writing/references/example.md) |
| 图像处理 | 给折页插画做一份分层修图方案。 | [插画制作单](skills/turing-image/references/example.md) |
| 演示文稿 | 做一份带逐页讲稿的两分钟 PPT。 | [四页介绍](skills/turing-presentation/references/example.md) |

四个入口都已授权时，也可以连起来说。比如「先为《纸上漫游》做视觉排版，再润色展览说明，接着修整配图，最后做一份两分钟的 PPT」。

制作文件要有可用的工具和获准使用的素材。条件不足时，可以先拿到制作说明或逐页稿。示例中的插画制作单和讲稿都需要另行制作成文件。

## 先判断哪件事还没想清楚

- 需要了解使用者的真实困难、验证某个操作或快速做 Demo，选[斯坦福设计思维](skills/design-stanford-thinking/SKILL.md)。
- 需要界定问题、比较方案、规划项目与交付，选[双钻设计模型](skills/design-double-diamond/SKILL.md)。
- 两者都需要时，先用双钻明确当前决策，在有疑问的地方做用户观察和原型测试，结论写回同一份计划。

这两项方法都无需配套软件。每个技能的示例与模板可独立使用，知识库文章供延伸阅读。

| 技能或方向 | 标准入口 ID |
| --- | --- |
| 斯坦福设计思维 | `design-stanford-thinking` |
| 双钻设计模型 | `design-double-diamond` |
| 视觉设计 | `turing-design` |
| 写作 | `turing-writing` |
| 图像处理 | `turing-image` |
| 演示文稿 | `turing-presentation` |

下列检查方法可单独授权。只选检查方法，不会开启同方向的主入口。

## 0.3.0 的使用场景

- [封面裁切](skills/image-method-cover-crops/references/method.md)。为同一张图安排多种取景比例，缩小后再看主体是否完整、标题是否清楚。
- [演示时间轴](skills/presentation-method-demo-timeline/references/method.md)。对照讲解逐帧检查演示，找出转场遮挡、结尾截断或画面与讲解不符的位置。

## 0.4.0 的检查方法

- [精灵帧透明检查](skills/image-method-sprite-audit/references/method.md)。棋盘格可能已经画进了图片。逐帧核对 RGBA 透明通道，把边缘发白或锚点漂移的帧挑出来复看。
- [空间视线与动线](skills/design-method-spatial-review/references/method.md)。沿参观路线逐站检查能否走通、能否看清展项，再用现场照片或截图核实可能的遮挡。
