---
name: turingta-material
description: "TA 层角色搭建、骨架与装备装配、材质实例和 DCC 往返核验。"
---

先用 `turing_pack_resolve` 核对当前 projectId、root 和 `pluginId=turing-three-d`。仅在 status 为 ready 且 items 中包含本技能时继续。遵守当前项目权限，只读取本任务所需资料。涉及其他技能时单独核对授权。

按问题定位第一处差异，记录输入、预期、观测证据、限制和恢复方式。跨项目引用前核对版本、空间、贴图与渲染路径。

- [操作步骤与验收](references/process.md)
- [TA 角色搭建与跨层交接表](references/assembly-sheet.md) · assembly-sheet
- [TA · 从空白角色到可验收的装配表](references/assembly.md) · assembly
- [SeaSun-SDC-Game · 从角色卡到对局和预览](references/seasun-sdc.md) · seasun-sdc
- [校准跨软件轨迹的坐标与时间](references/turingta-dcc-trajectory.md) · turingta-dcc-trajectory
- [分阶段回读材质实例参数](references/turingta-instance-readback.md) · turingta-instance-readback
- [按参考光向旋转切线空间法线](references/turingta-normal-rotation.md) · turingta-normal-rotation
- [保留材质参数身份与本地化标签](references/turingta-parameter-identity.md) · turingta-parameter-identity

角色渲染方案由 turingta-payload 单独授权。按需用 turing_search 查 EYE-003 蒙皮眼球折射、HAIR-001 发片反射透射、SKIN-001 NPR SDF 脸部阴影。使用 sources=["solutions"]、pluginId=turing-three-d 和单个 solutionId 读正文，resource 指定清单内的附件。

- [验收记录表](references/acceptance.md)
- [TA-Rex 核验要点](references/ta-rex.md) · turingta-assets 为只读复核角色。实际调用须先核对当前授权及角色版本。
