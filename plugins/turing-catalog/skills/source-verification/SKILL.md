---
name: source-verification
description: "核验原作者、仓库、发布版本和发行文件 SHA-256。区分仅可收藏的链接与可随包安装的发行件。"
---

先用当前 projectId、root 调用 catalog_status 核实项目授权和原记录。拒绝跨项目核验。

按当前问题选读一项。

- [核对原项目与第三方来源](references/upstream.md)
- [GitHub 发行文件与 SHA-256 核验](references/release.md)

仅处理本次请求，默认留在项目内。
