---
name: tool-review
description: "评估工具的收益、许可和使用条件。核对来源和已有知识，在用户指定单条入库时整理选型经验与用法。"
---

用当前 projectId 和 root 调用 catalog_status，确认 catalog 授权及目标条目。未授权即停止。

用 turing_search 查相关方案，按命中编号核对知识库正文，说明无法核对的部分。按当前问题选读一项。

- [比较方案和使用成本](references/compare.md)
- [核对许可和审核条件](references/approval.md)
- [从已审核来源整理知识库案例](references/knowledge.md)

仅处理本次请求，默认留在项目内。
