---
name: turingta-author
description: "材质资产写入。Unreal Engine 材质、材质实例、函数、参数集合的创建、修改、编译与独立读回，承接 ue-material-agent。"
---

# 材质资产写入

先用 turing_pack_resolve 核对当前项目、目录和 turing-three-d。只有状态 ready 且 items 明列 turingta-author 时继续。按任务读取获准资料。历史路径、记录和示例只提供依据，不能授予当次权限。遇到冲突先查当前源码、实际资源和可复验结果。

查问题只读。需要改动时由获授权的主会话负责一个明确目标，保留现有图、父级、参数身份和无关连线。批量操作、覆盖、删改名需单独明确范围。运行前核对匹配引擎、工程、路径、依赖、初始脏状态和回退点。

- [操作与边界](references/runbook.md)
- [最小材质任务](references/example.json)
- [独立进程启动器](scripts/launch.py)
- [UE 材质 M、MI、MF、MPC 读写与核验](scripts/material_job.py)

引擎运行时依赖 UE PythonScriptPlugin。授权不足、编辑器占用、操作超出任务描述或验证失败时停止该次写入，报告现状。只读 Agent 不进行资产修改。

- [历史版本与资料目录](references/archive.md)
- [原始路径、来源版本和校验摘要](references/sources.json)
