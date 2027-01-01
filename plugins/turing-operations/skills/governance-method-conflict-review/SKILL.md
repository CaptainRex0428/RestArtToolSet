---
name: governance-method-conflict-review
description: "多来源冲突复核。找出同标题异文、同文异名和合并遗漏，保留各来源的差异。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-operations`。仅在 `status=ready` 且 `items` 含 `governance-method-conflict-review` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，跳过未授权部分。把证据缺口和已验证的结果分开记录。

# 多来源冲突复核

多份目录、稿件或清单合并时，为每段原文分配固定编号。输入 sources 和汇总结果 merged，均含 id、title、text。每个合并段用 refs 列出对应来源编号。

1. 统一标题的首尾空白、连续空格与全半角。正文只统一换行，不删数字、否定词或标点。
2. 同一标题有多个正文时，保留全部来源标识。核对合并段的来源引用，分别标出未知来源、内容改写、重复引用、漏并和完全无来源的段落。
3. 由内容责任人逐项确认差异。用修订后的独立快照复核，确认每项都有去向，遇到冲突先保留两版。

只列差异，不改原件，不自动决定新版。合并改写需要人工判断，引用齐全也不能证明事实正确。

参照[多来源冲突复核](references/method.md)与[可运行的正反例](references/method-examples.md)核对结果。
