---
name: tool-discovery
description: "在项目内查找已有工具、插件、模型和工作流，按出处去重，或把新链接收为待审条目。"
---

先用当前项目的 projectId 和实际根目录 root 调用 catalog_status。未绑定、无 catalog 授权或无查询权限时停止。

先查目录和已授权的知识库。用 turing_search 查主题，按命中编号读正文。收录前先判断能否复用，查不到时说明检索范围和缺口。

- [核对出处、检索知识库并查重](references/lookup.md)
- [收录新链接或从项目提取工具](references/collect.md)

用户说“收录这个工具链接”时，先预览这一个来源。让用户核对工具名、出处和待核验项，无需填写 JSON。审核、安装和公开各自需要授权。

检查结果中的 structure 和 directions。只有明确要求提取时才查看指定项目文件。方向匹配不授予安装权限。
