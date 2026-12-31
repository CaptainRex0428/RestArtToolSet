---
name: turingta-route
description: "把离线资产保留、源码收录和二进制转换交给 turingta-transfer，按 TA 和渲染TA 拆分角色搭建、特效TA 制作与调试、着色排查及跨层复现。"
---

先用 `turing_pack_resolve` 核对当前 projectId、root 和 `pluginId=turing-three-d`。仅在 status 为 ready 且 items 中包含本技能时继续。遵守当前项目权限，只读取本任务所需资料。涉及其他技能时单独核对授权。

按问题定位第一处差异，记录输入、预期、观测证据、限制和恢复方式。跨项目引用前核对版本、空间、贴图与渲染路径。

- [操作步骤与验收](references/process.md)

角色渲染方案由 turingta-payload 单独授权。按需用 turing_search 查 EYE-003 蒙皮眼球折射、HAIR-001 发片反射透射、SKIN-001 NPR SDF 脸部阴影。使用 sources=["solutions"]、pluginId=turing-three-d 和单个 solutionId 读正文，resource 指定清单内的附件。

当任务明确指向 TA-Rex 的原有能力时，由主会话按当前工程单独核对以下入口。查原项目经验用 turingta-history，Toon 与 Substrate 研发用 turingta-engine，材质资产写入用 turingta-author，打包和恢复用 turingta-recovery。未经该工程明确分配的新技能不可调用。

- [验收记录表](references/acceptance.md)
- [TA-Rex 核验要点](references/ta-rex.md) · turingta-lead 为只读复核角色。实际调用须先核对当前授权及角色版本。
