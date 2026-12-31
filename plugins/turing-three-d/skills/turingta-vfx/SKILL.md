---
name: turingta-vfx
description: "TA 层的特效TA。独立设计技能、场景粒子、拖尾与命中特效，规划 Niagara 制作，核对挂接、触发、回收、表现和预算。纯角色装配用 turingta-material，已定位的着色与合成问题转渲染TA。"
---

先用 `turing_pack_resolve` 核对当前 projectId、root 和 `pluginId=turing-three-d`。仅在 status 为 ready 且 items 中包含本技能时继续。遵守当前项目权限，只读取本任务所需资料。涉及其他技能时单独核对授权。

按问题定位第一处差异，记录输入、预期、观测证据、限制和恢复方式。跨项目引用前核对版本、空间、贴图与渲染路径。

- [操作步骤与验收](references/process.md)
- [SeaSun-SDC-Game · 为什么枪口闪光可能少一次或多一次](references/seasun-sdc.md) · seasun-sdc
- [特效制作与验收表](references/sheet.md) · sheet

- [验收记录表](references/acceptance.md)
