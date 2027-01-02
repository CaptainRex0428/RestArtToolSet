# Write a reusable method

Choose only approved files. For a reusable method call distill_preview with projectId, root, action=record, a stable lowercase id, paths and record. Supply record.type=method, title, ordered steps, variants and limits. Each variant needs name, source or implementation, test, result and boundary. A source is an inspected relative path. Include original attribution and applicable rights in the method where relevant.

Use [the comparison protocol](compare.md) for multiple implementations. Keep a method specific enough for a different authorized project to reproduce. A project design decision alone belongs in Keeper.

Show the source lines and all proposed changes. Only after approval call distill_apply with the identical fields, previewId, expiresAt and confirm=true. Never send the result to a knowledge base automatically.

步骤有明确先后时，逐项写入 `record.steps`。核对预览中的 `workflow` 与原文，保存方法时一并登记项目流程。分支、并行或先后不明时，检查 workflowReview，不要为了生成流程而捏造顺序。用户明确要求跳过时才传 `excludeWorkflow:true`。

跨项目对照时，先在每个项目核对当前版本、实现和正反例。按包根 README 的 compare 示例运行 node analysis.mjs。只比较获准一起处理的记录。按结果中的序号回到原项目复测，证据不足时保留本地变体。
