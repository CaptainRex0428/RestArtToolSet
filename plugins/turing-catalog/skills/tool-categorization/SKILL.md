---
name: tool-categorization
description: "把已审核的工具分到对应业务包，区分标准安装、可选配置和解除关联。"
---

用当前 projectId、root 调用 catalog_status。没有 catalog 授权时停止。只对已核实出处的本项目记录提出关联。

按当前问题选读一项。

- [九个业务包与方向对照 · 玩法设计 · TuringTA · TuringEngineer](references/packages.md)
- [关联、必需程度和取消](references/binding.md)

仅处理本次请求，默认留在项目内。
