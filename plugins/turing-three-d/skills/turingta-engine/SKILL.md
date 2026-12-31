---
name: turingta-engine
description: "引擎着色研发。承接 toon-development 与 ue-substrate，核对 Toon、Substrate、渲染管线、材质编译器与平台移植。"
---

# 引擎着色研发

先用 turing_pack_resolve 核对当前项目、目录和 turing-three-d。只有状态 ready 且 items 明列 turingta-engine 时继续。按任务读取获准资料。历史路径、记录和示例只提供依据，不能授予当次权限。遇到冲突先查当前源码、实际资源和可复验结果。

从当前项目分支确认目标 BSDF、生成 HLSL、闭包布局和 shader permutation，再回读原始约束。先查核心实现与材质资产契约，按任务取用对应章节。

- 先定位问题出现在哪一步，优先复用逐灯投影和合成结果。新增 Pass 或缓冲前必须指出缺失信号、作用域、分辨率、显存和 GPU 成本。
- 旧 SmoothNormal sidecar 与后续 ToonPayload 分属不同阶段。检查双编译器签名、pack/unpack 顺序、精度、合法值和降级路径。多灯要分别记录主方向、可见度和能量，检查有无重复遮蔽。
- 眼球折射、发片透射、NPR SDF 脸部阴影分别在另授 turingta-payload 后查 EYE-003、HAIR-001、SKIN-001。保留身体 GGX、脸部手绘高光和刘海投脸的边界。
- 对照原文使用 turing_skill_find 的 archive=true 和短符号查询，按命中文档逐页取回。区分源码审查、编译、运行采样、视觉验收。历史限制不可推定为当前分支事实。

- [历史版本与资料目录](references/archive.md)
- [原始路径、来源版本和校验摘要](references/sources.json)
