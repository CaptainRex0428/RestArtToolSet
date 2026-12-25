---
name: dependency-resolution
description: "梳理业务包、桌面软件、MCP 和便携工具之间的依赖，识别重复安装和缺失条件。"
---

先用 projectId 和 root 查 catalog_status。未授权即停止，安装预览另查本项目 install 权限。

按当前问题选读一项。

- [按交付任务画依赖图](references/graph.md)
- [复用、冲突与缺项判断](references/reuse.md)

仅处理本次请求，默认留在项目内。
