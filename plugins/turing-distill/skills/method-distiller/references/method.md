# Write a reusable method

Choose only approved files. For a reusable method call distill_preview with projectId, root, action=record, a stable lowercase id, paths and record. Supply record.type=method, title, ordered steps, variants and limits. Each variant needs name, source or implementation, test, result and boundary. A source is an inspected relative path. Include original attribution and applicable rights in the method where relevant.

Use [the comparison protocol](compare.md) for multiple implementations. Keep a method specific enough for a different authorized project to reproduce. A project design decision alone belongs in Keeper.

Show the source lines and all proposed changes. Only after approval call distill_apply with the identical fields, previewId, expiresAt and confirm=true. Never send the result to a knowledge base automatically.

跨项目对照时，先在每个项目核对当前版本、实现和正反例。按包根 README 的 compare 示例运行 node analysis.mjs。只比较获准一起处理的记录。按结果中的序号回到原项目复测，证据不足时保留本地变体。
