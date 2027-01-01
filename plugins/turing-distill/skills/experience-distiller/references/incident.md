# Recover or record a fix

Search first with distill_search using projectId, root and query. Narrow to the error code or a stable fragment. Use history=true for older versions. Recheck the cited code before treating a previously successful fix as current.

For a new entry call distill_preview with action=record, stable id, projectId, root, paths, citations and record. Use type=experience and title plus every field in [the incident form](form.md). Show the Markdown, citations and paths.

Only after approval repeat the fields with previewId, expiresAt and confirm=true in distill_apply. No additional Keeper, knowledge or remote write follows.

When the user asks to publish one current public record, use turing_knowledge_publish. Bind projectId, root and the approved profile. For action=preview, put the selected id, version and sha256 in input.recordRef. Include the destination metadata, level and validation in input. Omit body and source. Check the exact record, evidence, approval and destination. If the user requested a preview only, stop there.

For an already approved item, continue without asking again. Send action=apply once with the same scope, profile and input, plus previewId, expiresAt and confirm=true. Only report success for the matching onlineSynced=true receipt. Git ends at successful push. If uncertain, use verify without resending. Reserve turing_knowledge_preview for the legacy local draft workflow.

整理 DEV_EXPERIENCE.md 时，按包根 README 的 experience 示例运行 node analysis.mjs。对照原文行号，分别核实同组故障的边界。未识别的段落单独检查，不能据此判断没有经验。
