---
name: turingta-payload
description: "渲染TA 层检查材质数据通路、BSDF、Pass、源码和调试证据。涵盖虹膜穿边、发片逆光发白、脸身高光分流、暗侧重复累加、闭包读写错位。"
---

先用 `turing_pack_resolve` 核对当前 projectId、root 和 `pluginId=turing-three-d`。仅在 status 为 ready 且 items 中包含本技能时继续。遵守当前项目权限，只读取本任务所需资料。涉及其他技能时单独核对授权。

按问题定位第一处差异，记录输入、预期、观测证据、限制和恢复方式。跨项目引用前核对版本、空间、贴图与渲染路径。

- [操作步骤与验收](references/process.md)
- [按渲染路径核对材质特征](references/turingta-consumer-map.md) · turingta-consumer-map
- [跨编译路径核对材质参数](references/turingta-dual-compiler.md) · turingta-dual-compiler
- [追踪材质数据来源与存储成本](references/turingta-legacy-storage.md) · turingta-legacy-storage
- [验证着色载荷的编码与解码](references/turingta-payload-layout.md) · turingta-payload-layout
- [发片背光与发束分层](references/toon-card-lobes.md) · toon-card-lobes
- [眼球动画折射与亮点检查](references/toon-eye-frame.md) · toon-eye-frame
- [多灯脸部分界与补光](references/toon-face-irradiance.md) · toon-face-irradiance
- [脸身镜面分流与能量检查](references/toon-skin-routing.md) · toon-skin-routing
- [Substrate 参数端到端迁移](references/toon-substrate-pin.md) · toon-substrate-pin

角色渲染方案由 turingta-payload 单独授权。按需用 turing_search 查 EYE-003 蒙皮眼球折射、HAIR-001 发片反射透射、SKIN-001 NPR SDF 脸部阴影。使用 sources=["solutions"]、pluginId=turing-three-d 和单个 solutionId 读正文，resource 指定清单内的附件。

- [验收记录表](references/acceptance.md)

- [眼球折射方案的读取步骤](references/eye-003.md)
- [发片反射与透射方案的读取步骤](references/hair-001.md)
- [脸部阴影方案的读取步骤](references/skin-001.md)
- [TA-Rex 核验要点](references/ta-rex.md) · turingta-render 为只读复核角色。实际调用须先核对当前授权及角色版本。
