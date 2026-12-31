---
name: turingta-ui
description: "核对控件规格、状态绑定、绘制与命中。适用于平面和透视界面，不负责图像生成或风格选择。"
---

先用 `turing_pack_resolve` 核对当前 projectId、root 和 `pluginId=turing-three-d`。仅在 status 为 ready 且 items 中包含本技能时继续。遵守当前项目权限，只读取本任务所需资料。涉及其他技能时单独核对授权。

按问题定位第一处差异，记录输入、预期、观测证据、限制和恢复方式。跨项目引用前核对版本、空间、贴图与渲染路径。

- [操作步骤与验收](references/process.md)
- [用反投影校验透视控件命中](references/turingta-perspective-hit.md) · turingta-perspective-hit
- [把界面设计拆成可验证的控件规格](references/turingta-ui-handoff.md) · turingta-ui-handoff

- [验收记录表](references/acceptance.md)
