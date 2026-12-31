---
name: turingta-shadow
description: "核对逐灯投影、几何深度、轮廓阴影和自遮挡的合成。底色与曝光检查使用外观方法。涵盖自投排除、刘海双影和投影外泛。"
---

先用 `turing_pack_resolve` 核对当前 projectId、root 和 `pluginId=turing-three-d`。仅在 status 为 ready 且 items 中包含本技能时继续。遵守当前项目权限，只读取本任务所需资料。涉及其他技能时单独核对授权。

按问题定位第一处差异，记录输入、预期、观测证据、限制和恢复方式。跨项目引用前核对版本、空间、贴图与渲染路径。

- [操作步骤与验收](references/process.md)
- [核对多灯轮廓与几何可见性的合成](references/turingta-rect-double.md) · turingta-rect-double
- [按网格分段配对投影与接收区域](references/turingta-section-pair.md) · turingta-section-pair
- [区分外部遮挡、自阴影与轮廓阴影](references/turingta-shadow-isolation.md) · turingta-shadow-isolation
- [比较网格合并前后的投影效果](references/turingta-slot-shadow.md) · turingta-slot-shadow
- [逐灯投影与自阴影隔离](references/toon-section-shadow.md) · toon-section-shadow

角色渲染方案由 turingta-payload 单独授权。按需用 turing_search 查 EYE-003 蒙皮眼球折射、HAIR-001 发片反射透射、SKIN-001 NPR SDF 脸部阴影。使用 sources=["solutions"]、pluginId=turing-three-d 和单个 solutionId 读正文，resource 指定清单内的附件。

- [验收记录表](references/acceptance.md)
