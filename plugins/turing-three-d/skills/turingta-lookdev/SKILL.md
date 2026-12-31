---
name: turingta-lookdev
description: "TA 层验收角色镜头和灯光，渲染TA 层分离材质、光照和显示响应。涵盖远近亮度跳变、无缝扫光和参数图卡。"
---

先用 `turing_pack_resolve` 核对当前 projectId、root 和 `pluginId=turing-three-d`。仅在 status 为 ready 且 items 中包含本技能时继续。遵守当前项目权限，只读取本任务所需资料。涉及其他技能时单独核对授权。

按问题定位第一处差异，记录输入、预期、观测证据、限制和恢复方式。跨项目引用前核对版本、空间、贴图与渲染路径。

- [操作步骤与验收](references/process.md)
- [眼部折射、图案高光与逐灯响应](references/eye.md) · eye
- [发片的散射、背光透射与高光位移](references/hair.md) · hair
- [角色分组、分区投影与多灯能量](references/lighting.md) · lighting
- [面部分界、逆光补光与侧光约束](references/skin.md) · skin
- [分层测量眼部材质的明暗贡献](references/turingta-eye-dark.md) · turingta-eye-dark
- [分离面部明暗分界与逆光补光](references/turingta-face-backlight.md) · turingta-face-backlight
- [检验侧光限制对亮暗次序的影响](references/turingta-face-side-light.md) · turingta-face-side-light
- [分离发丝的直射与环境响应](references/turingta-hair-env.md) · turingta-hair-env
- [按散射模型选择发丝解码方式](references/turingta-hair-model.md) · turingta-hair-model
- [角色实拍与参数手册交付](references/toon-lookdev-evidence.md) · toon-lookdev-evidence
- [角色过曝分层诊断](references/toon-radiometry.md) · toon-radiometry

角色渲染方案由 turingta-payload 单独授权。按需用 turing_search 查 EYE-003 蒙皮眼球折射、HAIR-001 发片反射透射、SKIN-001 NPR SDF 脸部阴影。使用 sources=["solutions"]、pluginId=turing-three-d 和单个 solutionId 读正文，resource 指定清单内的附件。

- [验收记录表](references/acceptance.md)
