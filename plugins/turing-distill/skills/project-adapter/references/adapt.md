# Review shared entries and rollback

For local adaptation select exact identical Skill or Agent entries. Use distill_inspect and check triggers and closure. In distill_preview pass projectId, root, action=adapt, a stable id and paths. Old entries keep their names and point to one reviewed master. Generated files remain in this project. For an installed pack use [the binding contract](overlay.md).

For a revision use action=update with the same id and the new body or overlay. Review every change before calling distill_apply with the same fields, previewId, expiresAt and confirm=true. Exercise both original callers and inspect distill_status. For one-step undo use a new preview with action=rollback and the last change id. Stop on a stale file or permission change.
