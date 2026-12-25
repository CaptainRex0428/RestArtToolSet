# Build an auditable checklist

Search existing rules using distill_search with projectId, root and query. Compare the scope and acceptance test before choosing an ID. For each new rule select a lowercase stable id, one obligation in text and a check with an observable outcome.

Call distill_preview with action=record, id, paths, projectId, root and record containing type=standard, title and rules. Review the incremental checklist and evidence. Handle collisions with [the conflict procedure](conflict.md).

Only after approval call distill_apply with identical fields, previewId, expiresAt and confirm=true. This adds a project record without changing organizational policy.
