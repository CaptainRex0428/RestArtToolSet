---
name: turing-ai-engineering
description: "AI 工程与智能体接入。设计 Agent、Skill、工具、MCP 和 Hook 的职责，实现模型适配、结构化输入输出校验、授权失效处理和离线回归。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-development`。仅在 `status=ready` 且 `items` 含 `turing-ai-engineering` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

# 让一次请求只到一个合适的执行点

先确认任务结果、调用方、获准的数据与工具、允许的副作用。先检查现有实现和注册入口，能满足需求就复用。普通确定性查询可直接用现有代码，不为它强加模型调用。

- 设计责任与调用顺序时看[派发与模型适配](references/dispatch.md)。
- 实现接口时看[离线工具的输入和输出](references/example.md)。
- 接协议或复查失败时看[连接、失效与回归](references/check.md)。

按本机授权实现并测试。计费阶段核对、仓库检查和其他方法另行授权。没有外部服务授权时只用离线替身，不发真实请求、不安装或注册工具、不修改日常配置。

本包启用后，通用开发规范仅供方法参考，不授予项目访问权。专项方法已主导任务或用户明确拒绝时，跳过通用规范。
